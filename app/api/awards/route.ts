import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// GET /api/awards
//
// Best-artist awards by decade + all-time, computed live from the current
// DB by the artist_award_stats() RPC (see awards_setup.sql):
//   cohort  albums with score >= 60, type = 'album'
//   S       sum of album scores
//   R       weighted high-rating rate (percent): 4-star tracks count 1,
//           5-star tracks count 2, 6-star (legend) tracks count 3,
//           over three times the rated-track count
//   P       plays of the cohort albums
//   composite = S_norm * 0.5 + R * 0.3 + P_norm * 0.2
//   (S and P are normalized to 0-100 within each period by the max value;
//   no minimum-album cutoff - the weighting keeps one-album artists from
//   dominating. Muted artists are excluded.)
//
// This route is only called from the dedicated /awards page, so the
// aggregation cost never touches NowPlaying or other screens. The RPC
// reads plays, so it runs with the service role (same pattern as the
// artist page).
// ---------------------------------------------------------------------------

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

const TOP_N = 10;

type StatRow = {
    artist_id: string;
    artist_name: string | null;
    period: number;
    album_count: number;
    score_sum: number | string;
    rated_tracks: number;
    high_tracks: number;
    five_tracks: number;
    legend_tracks: number;
    play_count: number;
    best_album_title: string | null;
    best_album_score: number | string | null;
};

function periodLabel(period: number): string {
    return period === 0 ? 'オールタイム' : `${period}年代`;
}

export async function GET() {
    try {
        const { data, error } = await supabaseAdmin.rpc('artist_award_stats');
        if (error) throw error;
        const rows = (data || []) as StatRow[];

        const { data: muted } = await supabaseAdmin
            .from('muted_artists')
            .select('artist_id');
        const mutedIds = new Set((muted || []).map((m: any) => m.artist_id));

        // Group by period
        const byPeriod = new Map<number, StatRow[]>();
        for (const r of rows) {
            if (!r.artist_id || mutedIds.has(r.artist_id)) continue;
            const list = byPeriod.get(r.period) || [];
            list.push(r);
            byPeriod.set(r.period, list);
        }

        const periods: any[] = [];
        const imageTargets = new Set<string>();

        for (const [period, list] of byPeriod) {
            const maxS = Math.max(...list.map((r) => Number(r.score_sum) || 0), 0);
            const maxP = Math.max(...list.map((r) => r.play_count || 0), 0);

            const ranked = list
                .map((r) => {
                    const s = Number(r.score_sum) || 0;
                    const p = r.play_count || 0;
                    const rated = r.rated_tracks || 0;
                    const rate4 = rated > 0 ? ((r.high_tracks || 0) / rated) * 100 : 0;
                    const rate5 = rated > 0 ? ((r.five_tracks || 0) / rated) * 100 : 0;
                    // Weighted high-rating rate: 4-star counts 1, 5-star
                    // counts 2, and the 6-star legend tier counts 3.
                    // (high_tracks includes 5/6, five_tracks includes 6, so
                    // each tier boundary adds one step.)
                    //   R = ((n4 x 1) + (n5 x 2) + (n6 x 3)) / (rated x 3) x 100
                    //     = (high + five + legend) / (3 x rated) x 100
                    const rateW =
                        rated > 0
                            ? (((r.high_tracks || 0) + (r.five_tracks || 0) + (r.legend_tracks || 0)) / (3 * rated)) * 100
                            : 0;
                    const rate6 = rated > 0 ? ((r.legend_tracks || 0) / rated) * 100 : 0;
                    const sNorm = maxS > 0 ? (s / maxS) * 100 : 0;
                    const pNorm = maxP > 0 ? (p / maxP) * 100 : 0;
                    const composite = sNorm * 0.5 + rateW * 0.3 + pNorm * 0.2;
                    return {
                        artist_id: r.artist_id,
                        name: r.artist_name || 'Unknown',
                        image: null as string | null,
                        composite: Math.round(composite * 10) / 10,
                        score_sum: Math.round(s * 10) / 10,
                        album_count: r.album_count,
                        plays: p,
                        rate4: Math.round(rate4 * 10) / 10,
                        rate5: Math.round(rate5 * 10) / 10,
                        rate6: Math.round(rate6 * 10) / 10,
                        legend_tracks: r.legend_tracks || 0,
                        rated_tracks: rated,
                        best_album: r.best_album_title
                            ? { title: r.best_album_title, score: Number(r.best_album_score) || null }
                            : null,
                    };
                })
                .sort((a, b) => b.composite - a.composite)
                .slice(0, TOP_N)
                .map((a, i) => ({ rank: i + 1, ...a }));

            ranked.forEach((a) => imageTargets.add(a.artist_id));
            periods.push({ period, label: periodLabel(period), artists: ranked });
        }

        // All-time first, then decades newest -> oldest
        periods.sort((a, b) => {
            if (a.period === 0) return -1;
            if (b.period === 0) return 1;
            return b.period - a.period;
        });

        // Artist images (best effort; missing image just renders initials).
        // spotifyApi needs an access token first (same pattern as the
        // artist page); without it every getArtist call 401s.
        const images = new Map<string, string>();
        const accessToken = await getValidAccessToken().catch(() => null);
        if (accessToken) spotifyApi.setAccessToken(accessToken);
        await Promise.allSettled(
            Array.from(imageTargets).map(async (id) => {
                try {
                    const res: any = await spotifyApi.getArtist(id);
                    const url = res?.body?.images?.[0]?.url;
                    if (url) images.set(id, url);
                } catch {
                    /* ignore */
                }
            })
        );
        for (const p of periods) {
            for (const a of p.artists) {
                a.image = images.get(a.artist_id) || null;
            }
        }

        return NextResponse.json({ periods });
    } catch (e: any) {
        return NextResponse.json({ error: e?.message || 'awards failed' }, { status: 500 });
    }
}
