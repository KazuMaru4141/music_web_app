import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// GET /api/reports?type=month&value=2026-12   (or type=year&value=2026)
// All aggregation is JST-based. Defaults to the current JST month.
const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

const JST = 9 * 60 * 60 * 1000;
const jstParts = (d: Date) => {
    const s = new Date(d.getTime() + JST);
    return {
        y: s.getUTCFullYear(), m: s.getUTCMonth(), day: s.getUTCDate(),
        hour: s.getUTCHours(), dow: s.getUTCDay(),
        date: `${s.getUTCFullYear()}-${String(s.getUTCMonth() + 1).padStart(2, '0')}-${String(s.getUTCDate()).padStart(2, '0')}`,
    };
};

function periodRange(type: string, value: string) {
    let start: Date, end: Date;
    if (type === 'year') {
        const y = parseInt(value, 10);
        start = new Date(Date.UTC(y, 0, 1) - JST);
        end = new Date(Date.UTC(y + 1, 0, 1) - JST);
    } else {
        const [y, m] = value.split('-').map((v) => parseInt(v, 10));
        start = new Date(Date.UTC(y, m - 1, 1) - JST);
        end = new Date(Date.UTC(y, m, 1) - JST);
    }
    // For months, "previous period" should be the previous calendar month,
    // not start-minus-length; recompute properly:
    if (type !== 'year') {
        const [y, m] = value.split('-').map((v) => parseInt(v, 10));
        const ps = new Date(Date.UTC(y, m - 2, 1) - JST);
        return { start, end, prevStart: ps, prevEnd: start };
    }
    const y = parseInt(value, 10);
    return {
        start, end,
        prevStart: new Date(Date.UTC(y - 1, 0, 1) - JST),
        prevEnd: start,
    };
}

async function fetchPeriodRows(start: Date, end: Date) {
    const rows: any[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await supabaseAdmin
            .from('plays')
            .select('played_at, artist_key, artist_name, track_key, track_title, album_key, album_title, spotify_album_id')
            .gte('played_at', start.toISOString())
            .lt('played_at', end.toISOString())
            .order('played_at', { ascending: true })
            .range(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < PAGE) break;
    }
    return rows;
}

async function countBetween(start: Date, end: Date) {
    const { count, error } = await supabaseAdmin
        .from('plays')
        .select('id', { count: 'exact', head: true })
        .gte('played_at', start.toISOString())
        .lt('played_at', end.toISOString());
    if (error) throw error;
    return count ?? 0;
}

export async function GET(req: NextRequest) {
    try {
        const { searchParams } = new URL(req.url);
        const type = searchParams.get('type') === 'year' ? 'year' : 'month';
        const nowJst = jstParts(new Date());
        const value =
            searchParams.get('value') ||
            (type === 'year'
                ? String(nowJst.y)
                : `${nowJst.y}-${String(nowJst.m + 1).padStart(2, '0')}`);

        if (!(type === 'year' ? /^\d{4}$/ : /^\d{4}-(0[1-9]|1[0-2])$/).test(value)) {
            return NextResponse.json({ error: 'Invalid value' }, { status: 400 });
        }
        const { start, end, prevStart, prevEnd } = periodRange(type, value);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            return NextResponse.json({ error: 'Invalid value' }, { status: 400 });
        }
        const [rows, prevTotal, ratioRes] = await Promise.all([
            fetchPeriodRows(start, end),
            countBetween(prevStart, prevEnd),
            supabaseAdmin.rpc('report_ratio', {
                p_start: start.toISOString(),
                p_end: end.toISOString(),
            }),
        ]);
        if (ratioRes.error) throw ratioRes.error;

        // ---- aggregate in JS ----
        const artistMap = new Map<string, { name: string; plays: number }>();
        const albumMap = new Map<string, { artist: string; title: string; plays: number; albumId: string | null; artistKey: string; albumKey: string }>();
        const trackMap = new Map<string, { artist: string; title: string; plays: number; artistKey: string; albumKey: string; albumId: string | null }>();
        const dailyMap = new Map<string, number>();
        const weekday = [0, 0, 0, 0, 0, 0, 0]; // Mon..Sun
        const clock = new Array(24).fill(0);

        for (const r of rows) {
            const a = artistMap.get(r.artist_key) || { name: r.artist_name, plays: 0 };
            a.plays++; artistMap.set(r.artist_key, a);

            const ak = `${r.artist_key}\t${r.album_key || ''}`;
            const al = albumMap.get(ak) || { artist: r.artist_name, title: r.album_title || '', plays: 0, albumId: null, artistKey: r.artist_key, albumKey: r.album_key || '' };
            al.plays++;
            if (!al.albumId && r.spotify_album_id) al.albumId = r.spotify_album_id;
            albumMap.set(ak, al);

            const tk = `${r.artist_key}\t${r.track_key}`;
            const t = trackMap.get(tk) || { artist: r.artist_name, title: r.track_title, plays: 0, artistKey: r.artist_key, albumKey: r.album_key || '', albumId: null };
            t.plays++;
            if (!t.albumId && r.spotify_album_id) t.albumId = r.spotify_album_id;
            trackMap.set(tk, t);

            const p = jstParts(new Date(r.played_at));
            dailyMap.set(p.date, (dailyMap.get(p.date) || 0) + 1);
            weekday[(p.dow + 6) % 7]++;
            clock[p.hour]++;
        }

        // Album info (score / release date / image):
        // 1) exact match by Spotify album id where the play has one
        // 2) normalized-key match via the match_albums RPC for the rest
        type AlbumInfo = { score: number | null; release_date: string | null; image_url: string | null };
        const albumIds = [...new Set([...albumMap.values()].map((a) => a.albumId).filter(Boolean))] as string[];
        const albumInfo = new Map<string, AlbumInfo>();
        for (let i = 0; i < albumIds.length; i += 100) {
            const { data, error } = await supabaseAdmin
                .from('albums')
                .select('id, score, release_date, image_url')
                .in('id', albumIds.slice(i, i + 100));
            if (error) throw error;
            (data || []).forEach((a: any) => albumInfo.set(a.id, { score: a.score, release_date: a.release_date, image_url: a.image_url }));
        }
        // groupInfo is keyed by the album-group key (artist_key + album_key)
        const groupInfo = new Map<string, AlbumInfo>();
        const unresolved: { a: string; b: string }[] = [];
        for (const [gk, g] of albumMap.entries()) {
            const byId = g.albumId ? albumInfo.get(g.albumId) : undefined;
            if (byId) groupInfo.set(gk, byId);
            else unresolved.push({ a: g.artistKey, b: g.albumKey });
        }
        for (let i = 0; i < unresolved.length; i += 500) {
            const { data, error } = await supabaseAdmin.rpc('match_albums', {
                pairs: unresolved.slice(i, i + 500),
            });
            if (error) throw error;
            (data || []).forEach((m: any) => {
                groupInfo.set(`${m.artist_key}\t${m.album_key}`, {
                    score: m.score, release_date: m.release_date, image_url: m.image_url,
                });
            });
        }
        const infoFor = (artistKey: string, albumKey: string, albumId: string | null): AlbumInfo | undefined =>
            (albumId ? albumInfo.get(albumId) : undefined) || groupInfo.get(`${artistKey}\t${albumKey}`);

        const decadeMap = new Map<string, number>();
        let decadeKnownPlays = 0;
        const topAlbums = [...albumMap.values()]
            .sort((x, y) => y.plays - x.plays)
            .slice(0, 10)
            .map((a) => {
                const info = infoFor(a.artistKey, a.albumKey, a.albumId);
                return { artist: a.artist, title: a.title, plays: a.plays, score: info?.score ?? null, image: info?.image_url ?? null };
            });
        for (const a of albumMap.values()) {
            const info = infoFor(a.artistKey, a.albumKey, a.albumId);
            if (info?.release_date) {
                const yr = parseInt(String(info.release_date).slice(0, 4), 10);
                if (!isNaN(yr)) {
                    const label = `${Math.floor(yr / 10) * 10}s`;
                    decadeMap.set(label, (decadeMap.get(label) || 0) + a.plays);
                    decadeKnownPlays += a.plays;
                }
            }
        }
        const decades = [...decadeMap.entries()]
            .map(([decade, plays]) => ({ decade, plays }))
            .sort((x, y) => x.decade.localeCompare(y.decade));

        const daily: { date: string; plays: number }[] = [];
        for (let d = new Date(start); d < end; d = new Date(d.getTime() + 86400000)) {
            const key = jstParts(d).date;
            daily.push({ date: key, plays: dailyMap.get(key) || 0 });
        }

        const topArtistsRaw = [...artistMap.values()].sort((x, y) => y.plays - x.plays).slice(0, 10);
        // Case-insensitive name match: plays may carry e.g. "Children of
        // Bodom" while artists has "Children Of Bodom", so exact .in()
        // missed those rows entirely.
        const normName = (n: string) => n.trim().toLowerCase();
        const artistRowResults = await Promise.all(
            topArtistsRaw.map((a) =>
                supabaseAdmin.from('artists').select('id, name, image_url').ilike('name', a.name.trim()).limit(1)
            )
        );
        const artistRows = artistRowResults.flatMap((r: any) => r.data || []);
        const artistImages = new Map<string, string | null>(
            artistRows.map((r: any) => [normName(r.name), r.image_url])
        );
        // Fallback: artists.image_url is often null; fetch from Spotify by
        // artist id like the awards API does (best effort).
        const missing = artistRows.filter((r: any) => !r.image_url && r.id);
        if (missing.length > 0) {
            const accessToken = await getValidAccessToken().catch(() => null);
            if (accessToken) spotifyApi.setAccessToken(accessToken);
            await Promise.allSettled(missing.map(async (r: any) => {
                try {
                    const res: any = await spotifyApi.getArtist(r.id);
                    const url = res?.body?.images?.[0]?.url;
                    if (url) artistImages.set(normName(r.name), url);
                } catch { /* ignore */ }
            }));
        }
        const topArtists = topArtistsRaw.map((a) => ({ ...a, image: artistImages.get(normName(a.name)) ?? null }));

        const ratioRow = (ratioRes.data || [])[0] || {};
        const distinctTracks = Number(ratioRow.distinct_tracks || 0);
        const returningTracks = Number(ratioRow.returning_tracks || 0);
        const distinctArtists = Number(ratioRow.distinct_artists || 0);
        const returningArtists = Number(ratioRow.returning_artists || 0);

        const total = rows.length;
        return NextResponse.json({
            type, value,
            start: start.toISOString(), end: end.toISOString(),
            summary: {
                total,
                uniqueArtists: artistMap.size,
                uniqueAlbums: albumMap.size,
                uniqueTracks: trackMap.size,
                prevTotal,
                diffPct: prevTotal > 0 ? Math.round(((total - prevTotal) / prevTotal) * 1000) / 10 : null,
            },
            topArtists,
            topAlbums,
            topTracks: [...trackMap.values()]
                .sort((x, y) => y.plays - x.plays)
                .slice(0, 10)
                .map((t) => ({
                    artist: t.artist, title: t.title, plays: t.plays,
                    image: infoFor(t.artistKey, t.albumKey, t.albumId)?.image_url ?? null,
                })),
            daily, weekday, clock,
            decades,
            decadeCoverage: total > 0 ? Math.round((decadeKnownPlays / total) * 1000) / 10 : 0,
            ratio: {
                newTracks: distinctTracks - returningTracks,
                returningTracks,
                newArtists: distinctArtists - returningArtists,
                returningArtists,
            },
        });
    } catch (e: any) {
        console.error('Reports API Error:', e);
        return NextResponse.json({ error: e.message || 'Failed to load report' }, { status: 500 });
    }
}
