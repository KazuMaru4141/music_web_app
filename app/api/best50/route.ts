import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import { normalizeKey } from '@/lib/lastfm';
import { getValidAccessToken } from '@/lib/spotify';

// GET /api/best50?year=2026
// Annual-best selection scores: normal score (star3=60) plus star3=55 /
// star3=50 variants, star bonus (star5 rate x5 + star4 rate x2) and
// play bonus (1 pt per 25 plays, cap +3). Selection-only; stored and
// displayed scores stay star3=60.
const PTS: Record<number, Record<number, number>> = {
    60: { 6: 120, 5: 100, 4: 80, 3: 60, 2: 10 },
    55: { 6: 120, 5: 100, 4: 80, 3: 55, 2: 10 },
    50: { 6: 120, 5: 100, 4: 80, 3: 50, 2: 10 },
};
const r2 = (n: number) => Math.round(n * 100) / 100;
// final_* rounds the sum of already-rounded parts, so the displayed
// breakdown adds up exactly; keep that instead of rounding raw sums.

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const parsed = parseInt(searchParams.get('year') || '', 10);
    const year = Number.isFinite(parsed) ? parsed : new Date().getFullYear();
    const from = `${year - 1}-12-01`;
    const to = `${year}-11-30`;

    const { data: albums, error } = await supabase
        .from('albums')
        .select('id, title, total_tracks, score, release_date, type, artist_id, artist_popularity, artists(name)')
        .gte('score', 68)
        .gte('release_date', from)
        .lte('release_date', to)
        .order('score', { ascending: false });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const cands = (albums || []).filter((a: any) => !a.type || String(a.type).toLowerCase() === 'album');
    const ids = cands.map((a: any) => a.id);

    const songsByAlbum = new Map<string, any[]>();
    for (let i = 0; i < ids.length; i += 100) {
        // Page through: 100 albums hold well over Supabase's 1000-row
        // default cap, and a truncated fetch silently drops songs.
        for (let fromRow = 0; ; fromRow += 1000) {
            const { data: songs, error: sErr } = await supabase
                .from('songs')
                .select('album_id, rating, excluded')
                .in('album_id', ids.slice(i, i + 100))
                .order('album_id')
                .range(fromRow, fromRow + 999);
            if (sErr) return NextResponse.json({ error: sErr.message }, { status: 500 });
            for (const s of songs || []) {
                const arr = songsByAlbum.get(s.album_id) || [];
                arr.push(s);
                songsByAlbum.set(s.album_id, arr);
            }
            if (!songs || songs.length < 1000) break;
        }
    }

    // Accent-preserved variant: some Last.fm-era plays rows store keys
    // with accents intact (dina ogon with o-umlaut), which the folded
    // normalizeKey lookup misses. Match both spellings.
    const rawKey = (t: string) =>
        t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').replace(/\s+/g, ' ').trim();

    // Count with retry: a failed count used to read as 0, silently
    // shrinking play bonuses. Fail loudly after 3 attempts instead.
    async function countPlays(build: () => any): Promise<number> {
        for (let attempt = 0; attempt < 3; attempt++) {
            const { count, error } = await build();
            if (!error && count != null) return count;
            await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
        }
        throw new Error('plays count failed');
    }

    async function playCount(a: any): Promise<number> {
        const artist = a.artists?.name ?? '';
        const artistKeys = [...new Set([normalizeKey(artist), rawKey(artist)])].filter(Boolean);
        const albumKeys = [...new Set([normalizeKey(a.title), rawKey(a.title)])].filter(Boolean);
        // One combined key query so a plays row matching both the
        // accent-folded and accent-preserved spelling counts once.
        const orFilter = artistKeys
            .flatMap((ak) => [`artist_key.eq.${ak}`, `artist_key.like.${ak} %`])
            .join(',');
        const counts = await Promise.all([
            countPlays(() =>
                supabase.from('plays').select('id', { count: 'exact', head: true })
                    .eq('spotify_album_id', a.id)),
            artistKeys.length && albumKeys.length
                ? countPlays(() =>
                    supabase.from('plays').select('id', { count: 'exact', head: true })
                        .or(orFilter)
                        .in('album_key', albumKeys)
                        .is('spotify_album_id', null))
                : Promise.resolve(0),
        ]);
        return counts.reduce((sum, c) => sum + c, 0);
    }

    // Artist popularity: DB column first, Spotify batch fetch for the
    // rest. Any failure leaves popularity null (bonus 0), never fatal.
    const popByArtist = new Map<string, number>();
    for (const a of cands) {
        if (a.artist_id && a.artist_popularity != null) popByArtist.set(a.artist_id, Number(a.artist_popularity));
    }
    try {
        const missing = [...new Set(cands.map((a: any) => a.artist_id).filter((id: any) => id && !popByArtist.has(id)))];
        if (missing.length) {
            const token = await getValidAccessToken();
            if (token) {
                for (let i = 0; i < missing.length; i += 50) {
                    const res = await fetch(`https://api.spotify.com/v1/artists?ids=${missing.slice(i, i + 50).join(',')}`, {
                        headers: { Authorization: `Bearer ${token}` },
                    });
                    if (!res.ok) break;
                    const body = await res.json();
                    for (const ar of body.artists || []) {
                        if (ar?.id && Number.isFinite(ar.popularity)) popByArtist.set(ar.id, ar.popularity);
                    }
                }
            }
        }
    } catch { /* popularity stays null */ }

    const rows: any[] = [];
    for (let i = 0; i < cands.length; i += 8) {
        const chunk = cands.slice(i, i + 8);
        const plays = await Promise.all(chunk.map(playCount));
        chunk.forEach((a: any, j: number) => {
            const songs = songsByAlbum.get(a.id) || [];
            const included = songs.filter((s: any) => !s.excluded);
            const excludedCount = songs.length - included.length;
            const denom = Math.max((a.total_tracks || 0) - excludedCount, included.length);
            if (!denom) return;
            const scoreFor = (variant: number) =>
                r2(included.reduce((sum: number, s: any) => sum + (PTS[variant][Math.round(Number(s.rating) || 0)] || 0), 0) / denom);
            const n5 = included.filter((s: any) => Number(s.rating) >= 5).length;
            const n4 = included.filter((s: any) => Number(s.rating) === 4).length;
            const n3 = included.filter((s: any) => Number(s.rating) === 3).length;
            const starBonus = r2((n5 / denom) * 5 + (n4 / denom) * 2);
            const playBonus = r2(Math.min(3, plays[j] / 25));
            const n6 = included.filter((s: any) => Number(s.rating) >= 6).length;
            const n5only = n5 - n6;
            const starBonusV2 = r2((n6 / denom) * 6 + (n5only / denom) * 4);
            const playBonusV2 = r2(Math.min(3, (plays[j] / denom) * 0.4));
            const s60 = scoreFor(60), s55 = scoreFor(55), s50 = scoreFor(50);
            // Popularity bonus (comparison only): favor less-known
            // artists, linear slide capped at +2.0, zero at pop >= 60.
            // Missing/0 popularity never earns the bonus.
            const artistPopularity = a.artist_id && popByArtist.has(a.artist_id)
                ? popByArtist.get(a.artist_id)! : null;
            const popBonus = artistPopularity != null && artistPopularity >= 1 && artistPopularity <= 100
                ? r2(Math.max(0, ((60 - artistPopularity) / 60) * 2.0)) : 0;
            rows.push({
                id: a.id, artist: a.artists?.name ?? '', title: a.title,
                release_date: a.release_date, denom, n3, n4, n5plus: n5,
                plays: plays[j], star_bonus: starBonus, play_bonus: playBonus,
                score_60: s60, score_55: s55, score_50: s50,
                final_60: r2(s60 + starBonus + playBonus),
                final_55: r2(s55 + starBonus + playBonus),
                final_50: r2(s50 + starBonus + playBonus),
                star_bonus_v2: starBonusV2, play_bonus_v2: playBonusV2,
                final_55_v2: r2(s55 + starBonusV2 + playBonusV2),
                final_50_v2: r2(s50 + starBonusV2 + playBonusV2),
                artistPopularity, popBonus,
                final_60_pop: r2(s60 + starBonus + playBonus + popBonus),
                final_55_pop: r2(s55 + starBonus + playBonus + popBonus),
                final_50_pop: r2(s50 + starBonus + playBonus + popBonus),
                final_55_v2_pop: r2(s55 + starBonusV2 + playBonusV2 + popBonus),
                final_50_v2_pop: r2(s50 + starBonusV2 + playBonusV2 + popBonus),
            });
        });
    }

    const ranked = (key: string) => [...rows].sort((x, y) => y[key] - x[key]).slice(0, 80);
    return NextResponse.json({
        year, from, to, candidates: rows.length,
        by_60: ranked('final_60'), by_55: ranked('final_55'), by_50: ranked('final_50'), by_55_v2: ranked('final_55_v2'), by_50_v2: ranked('final_50_v2'), by_55_pop: ranked('final_55_pop'), by_50_pop: ranked('final_50_pop'), by_55_v2_pop: ranked('final_55_v2_pop'), by_50_v2_pop: ranked('final_50_v2_pop'),
    });
}
