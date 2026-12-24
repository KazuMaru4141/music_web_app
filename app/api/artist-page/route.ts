import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase, getAlbumTrackRatings, normalizeAlbumTitle } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// GET /api/artist-page?id=<spotify artist id>
//
// Everything the artist page needs, in one response:
//   artist      Spotify profile (image / followers / genres)
//   stats       own data: plays total + last played (plays table),
//               rated album count / DB album total / average score /
//               hearts (albums table)
//   top_tracks  Spotify top tracks (10) with own star ratings (display only)
//   discography Spotify albums (album / single / compilation), deduped by
//               title, each with own score / heart / play count
//   about       Last.fm bio summary (English, plain text) + top tags
//   similar     Last.fm similar artists, resolved to Spotify ids/images
//   muted       whether the artist is in muted_artists
// ---------------------------------------------------------------------------

// plays / artist stats are read with the service role (plays is RLS-locked
// to the service role, same pattern as lib/lastfm.ts).
const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

// Key normalization - identical to lib/lastfm.ts and the Python writers:
// NFKD-fold Latin accents, lowercase, drop bracketed segments, drop
// "- <tail>" for version markers, keep letters/digits.
const TAIL_KEYWORDS = [
    'remaster', 'remastered', 'live', 'version', 'edit', 'mix',
    'acoustic', 'demo', 'bonus', 'radio', 'single', 'mono', 'stereo',
];

function normalizeKey(text: string): string {
    if (!text) return '';
    let folded = '';
    for (const c of text) {
        if (c.codePointAt(0)! < 0x250) {
            folded += c.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        } else {
            folded += c;
        }
    }
    let t = folded.toLowerCase();
    t = t.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
    const dash = t.indexOf(' - ');
    if (dash >= 0) {
        const head = t.slice(0, dash);
        const tail = t.slice(dash + 3);
        if (TAIL_KEYWORDS.some((k) => tail.includes(k))) t = head;
    }
    t = t.replace(/[^\p{L}\p{N}]+/gu, ' ');
    return t.replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------------------
// Last.fm (bio / tags / similar). Responses change rarely, so the fetches
// are cached for a week via the Next.js data cache.
// ---------------------------------------------------------------------------
const LASTFM_KEY = process.env.LASTFM_API_KEY;

async function fetchLastFm(method: string, artistName: string, extra: Record<string, string> = {}) {
    if (!LASTFM_KEY) return null;
    const url = new URL('https://ws.audioscrobbler.com/2.0/');
    url.searchParams.set('method', method);
    url.searchParams.set('artist', artistName);
    url.searchParams.set('api_key', LASTFM_KEY);
    url.searchParams.set('format', 'json');
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    const res = await fetch(url.toString(), { next: { revalidate: 604800 } });
    if (!res.ok) return null;
    return res.json();
}

function stripBio(html: string | undefined): string {
    if (!html) return '';
    let text = html.replace(/<[^>]*>/g, '');
    const cut = text.indexOf('Read more on Last.fm');
    if (cut >= 0) text = text.slice(0, cut);
    return text
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const artistId = searchParams.get('id');
    if (!artistId) {
        return NextResponse.json({ error: 'id is required' }, { status: 400 });
    }

    const accessToken = await getValidAccessToken();
    if (!accessToken) {
        return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
    spotifyApi.setAccessToken(accessToken);

    try {
        // --- Spotify: profile + top tracks + discography -------------------
        const artistRes = await spotifyApi.getArtist(artistId);
        const sp = artistRes.body as any;
        const artistName: string = sp.name;

        const topRes = await spotifyApi.getArtistTopTracks(artistId, 'JP').catch(() => null);
        const topRaw: any[] = (topRes?.body as any)?.tracks || [];

        const discoRaw: any[] = [];
        for (let offset = 0; offset < 200; offset += 50) {
            const page = await spotifyApi.getArtistAlbums(artistId, {
                include_groups: 'album,single,compilation',
                limit: 50,
                offset,
                market: 'JP',
            } as any).catch(() => null);
            const items: any[] = (page?.body as any)?.items || [];
            discoRaw.push(...items);
            const total = (page?.body as any)?.total ?? discoRaw.length;
            if (items.length < 50 || discoRaw.length >= total) break;
        }

        // --- Own DB: albums (scores / hearts) --------------------------------
        const { data: dbAlbums } = await supabase
            .from('albums')
            .select('id, score, is_featured')
            .eq('artist_id', artistId);
        const dbById = new Map<string, { score: number | null; is_featured: boolean }>();
        for (const a of dbAlbums || []) dbById.set(a.id, { score: a.score, is_featured: !!a.is_featured });

        const ratedScores = (dbAlbums || [])
            .map((a: any) => a.score)
            .filter((s: any) => typeof s === 'number' && s > 0);
        const stats = {
            rated_albums: ratedScores.length,
            total_albums: (dbAlbums || []).length,
            avg_score: ratedScores.length
                ? Math.round((ratedScores.reduce((x: number, y: number) => x + y, 0) / ratedScores.length) * 10) / 10
                : null,
            hearts: (dbAlbums || []).filter((a: any) => a.is_featured).length,
            total_plays: 0,
            last_played: null as string | null,
        };

        // --- plays: total / last played / per-album counts --------------------
        const artistKey = normalizeKey(artistName);
        const albumPlayCounts = new Map<string, number>();
        if (artistKey) {
            const [countRes, lastRes] = await Promise.all([
                supabaseAdmin.from('plays').select('id', { count: 'exact', head: true }).or(`artist_key.eq.${artistKey},artist_key.like.${artistKey} %`),
                supabaseAdmin.from('plays').select('played_at').or(`artist_key.eq.${artistKey},artist_key.like.${artistKey} %`)
                    .order('played_at', { ascending: false }).limit(1),
            ]);
            stats.total_plays = countRes.count ?? 0;
            stats.last_played = (lastRes.data && lastRes.data[0]?.played_at) || null;

            // Album keys only (small rows), paged; aggregate in memory.
            for (let from = 0; from < 20000; from += 1000) {
                const { data: rows, error } = await supabaseAdmin
                    .from('plays')
                    .select('album_key')
                    .or(`artist_key.eq.${artistKey},artist_key.like.${artistKey} %`)
                    .range(from, from + 999);
                if (error || !rows || rows.length === 0) break;
                for (const r of rows as any[]) {
                    if (r.album_key) albumPlayCounts.set(r.album_key, (albumPlayCounts.get(r.album_key) || 0) + 1);
                }
                if (rows.length < 1000) break;
            }
        }

        // --- Top tracks with own ratings --------------------------------------
        const ratings = await getAlbumTrackRatings(topRaw.map((t) => t.id)).catch(() => ({} as Record<string, number>));
        const top_tracks = topRaw.slice(0, 10).map((t) => ({
            id: t.id,
            name: t.name,
            uri: t.uri,
            album_id: t.album?.id,
            album_name: t.album?.name,
            album_image: t.album?.images?.[0]?.url || null,
            rating: (ratings as Record<string, number>)[t.id] || 0,
        }));

        // --- Discography: dedupe editions by normalized title -----------------
        const byTitle = new Map<string, any>();
        for (const a of discoRaw) {
            const key = normalizeAlbumTitle(a.name);
            const prev = byTitle.get(key);
            if (!prev) {
                byTitle.set(key, a);
            } else if (!dbById.has(prev.id) && dbById.has(a.id)) {
                byTitle.set(key, a); // prefer the edition registered in the DB
            }
        }
        const discography = Array.from(byTitle.values()).map((a) => {
            const db = dbById.get(a.id);
            return {
                id: a.id,
                name: a.name,
                image: a.images?.[0]?.url || null,
                release_date: a.release_date || '',
                total_tracks: a.total_tracks || 0,
                group: a.album_group || a.album_type || 'album',
                score: db && typeof db.score === 'number' ? db.score : null,
                is_featured: db?.is_featured || false,
                plays: albumPlayCounts.get(normalizeKey(a.name)) || 0,
            };
        });

        // --- Muted -------------------------------------------------------------
        const { data: muteRow } = await supabase
            .from('muted_artists')
            .select('artist_id')
            .eq('artist_id', artistId)
            .maybeSingle();

        // --- Last.fm: bio / tags / similar --------------------------------------
        let about: { summary: string; tags: string[] } | null = null;
        let similar: { name: string; id: string | null; image: string | null; match: number }[] = [];
        try {
            const [info, sim] = await Promise.all([
                fetchLastFm('artist.getinfo', artistName),
                fetchLastFm('artist.getsimilar', artistName, { limit: '12' }),
            ]);
            const summary = stripBio(info?.artist?.bio?.summary);
            const tags: string[] = (info?.artist?.tags?.tag || []).map((t: any) => t.name).filter(Boolean);
            if (summary || tags.length) about = { summary, tags };

            const simArtists: any[] = sim?.similarartists?.artist || [];
            similar = await Promise.all(simArtists.map(async (s: any) => {
                let id: string | null = null;
                let image: string | null = null;
                try {
                    const found = await spotifyApi.searchArtists(s.name, { limit: 1 } as any);
                    const hit = (found.body as any)?.artists?.items?.[0];
                    if (hit && normalizeKey(hit.name) === normalizeKey(s.name)) {
                        id = hit.id;
                        image = hit.images?.[0]?.url || null;
                    }
                } catch { /* leave unresolved */ }
                return { name: s.name, id, image, match: parseFloat(s.match || '0') };
            }));
        } catch (e) {
            console.error('Last.fm artist info failed:', e);
        }

        // Spotify often returns no genres; fall back to Last.fm tags for the header chips.
        const genres = (sp.genres && sp.genres.length > 0) ? sp.genres : (about?.tags ?? []).slice(0, 4);

        return NextResponse.json({
            artist: {
                id: sp.id,
                name: sp.name,
                image: sp.images?.[0]?.url || null,
                followers: sp.followers?.total ?? 0,
                genres,
                spotify_url: sp.external_urls?.spotify || `https://open.spotify.com/artist/${sp.id}`,
            },
            stats,
            top_tracks,
            discography,
            about,
            similar,
            muted: !!muteRow,
        });
    } catch (error: any) {
        console.error('Artist page API Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to load artist' }, { status: 500 });
    }
}
