import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase, normalizeAlbumTitle } from '@/lib/supabase';
import { normalizeKey } from '@/lib/lastfm';

// POST /api/dig/branch { mode: 'year' | 'genre', artistId?, artistName?, year? }
// Branch expansion modes. Similar stays in /api/dig/similar.
//  year : unheard albums from the seed album's release year, 3 layers
//         (1: DB hearted/★4 artists, capped 18 tracks so outer layers
//          always mix in; 2: hearted/★4 artists' discographies outside
//          the DB; 3: Last.fm similar artists' same-year albums)
//  genre: Last.fm top-3 tags of the seed artist -> tag top artists,
//         ranked by tag-match count, unheard albums only.
// Both replace the shared "Branch" playlist (max 30 tracks, 2/album,
// max 2 tracks per artist playlist-wide, same-song dedupe by
// normalized artist+title, seed artist excluded, muted & rated
// excluded). Runs only when the user picks a mode.

const PLAYLIST_NAME = 'Branch';
const MIN_DURATION_MS = 60_000;
const MAX_TRACKS = 30;
const MAX_PER_ARTIST = 2;
const LAYER1_CAP = 18;
const MARKET = 'JP';
const LASTFM_KEY = process.env.LASTFM_API_KEY;

const norm = (s: string) => (s || '').trim().toLowerCase();

async function lastfm(params: Record<string, string>): Promise<any> {
    if (!LASTFM_KEY) return null;
    const url = new URL('https://ws.audioscrobbler.com/2.0/');
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('api_key', LASTFM_KEY);
    url.searchParams.set('format', 'json');
    const res = await fetch(url.toString(), { next: { revalidate: 604800 } });
    if (!res.ok) return null;
    return res.json().catch(() => null);
}

async function resolveArtistId(name: string): Promise<string | null> {
    const { data } = await supabase.from('artists').select('id, name').ilike('name', name.trim()).limit(1);
    if (data?.[0]?.id) return data[0].id;
    try {
        const found = await spotifyApi.searchArtists(name, { limit: 1 } as any);
        const hit = (found.body as any)?.artists?.items?.[0];
        if (hit && norm(hit.name) === norm(name)) return hit.id;
    } catch { /* unresolved */ }
    return null;
}

type Ctx = {
    mutedIds: Set<string>; mutedNames: Set<string>; usedAlbums: Set<string>; uris: string[];
    seedId: string | null; seedNameKey: string;
    artistCounts: Map<string, number>; songKeys: Set<string>;
};

// Album must have zero rated tracks (by id + normalized-title editions).
async function albumUnrated(albumId: string, albumName: string, artistId: string | null): Promise<boolean> {
    const { data } = await supabase.from('songs').select('id').eq('album_id', albumId).gt('rating', 0).limit(1);
    if (data && data.length > 0) return false;
    if (artistId) {
        const { data: same } = await supabase.from('albums').select('id, title').eq('artist_id', artistId);
        const editionIds = (same || [])
            .filter((a: any) => normalizeAlbumTitle(a.title) === normalizeAlbumTitle(albumName))
            .map((a: any) => a.id);
        if (editionIds.length > 0) {
            const { data: ed } = await supabase.from('songs').select('id').in('album_id', editionIds).gt('rating', 0).limit(1);
            if (ed && ed.length > 0) return false;
        }
    }
    return true;
}

// Add up to 2 popular unrated tracks from an album. Returns tracks added.
const LIVE_RE = /\blive\b|live at|live in|live from|christmas|holiday|xmas/i;

async function addAlbumTracks(ctx: Ctx, albumId: string, albumName: string, artistId: string | null, cap: number): Promise<number> {
    if (ctx.uris.length >= cap || ctx.usedAlbums.has(albumId)) return 0;
    if (artistId && ctx.seedId && artistId === ctx.seedId) return 0; // seed artist excluded
    if (LIVE_RE.test(albumName || '')) return 0; // exclude live albums
    if (!(await albumUnrated(albumId, albumName, artistId))) return 0;
    try {
        const res = await spotifyApi.getAlbumTracks(albumId, { limit: 50 } as any);
        const items: any[] = ((res.body as any).items || []).filter((t: any) => t.duration_ms >= MIN_DURATION_MS && t.id && !/\(live/i.test(t.name || ''));
        if (items.length === 0) return 0;
        const full = await spotifyApi.getTracks(items.slice(0, 50).map((t) => t.id));
        const tracks: any[] = ((full.body as any).tracks || []).filter(Boolean)
            .sort((a: any, b: any) => (b.popularity ?? 0) - (a.popularity ?? 0));
        const { data: rated } = await supabase.from('songs').select('id').in('id', tracks.map((t) => t.id)).gt('rating', 0);
        const ratedIds = new Set((rated || []).map((r: any) => r.id));
        let added = 0;
        for (const t of tracks) {
            if (added >= 2 || ctx.uris.length >= cap) break;
            if (ratedIds.has(t.id) || ctx.uris.includes(t.uri)) continue;
            const primary = (t.artists || [])[0] || {};
            if ((ctx.seedId && primary.id === ctx.seedId) || ctx.seedNameKey && normalizeKey(primary.name || '') === ctx.seedNameKey) continue;
            const artistKey = primary.id || normalizeKey(primary.name || '') || artistId || '';
            if ((ctx.artistCounts.get(artistKey) || 0) >= MAX_PER_ARTIST) continue;
            const songKey = `${normalizeKey(primary.name || '')}|${normalizeKey(t.name || '')}`;
            if (ctx.songKeys.has(songKey)) continue;
            ctx.uris.push(t.uri);
            ctx.artistCounts.set(artistKey, (ctx.artistCounts.get(artistKey) || 0) + 1);
            ctx.songKeys.add(songKey);
            added++;
        }
        if (added > 0) ctx.usedAlbums.add(albumId);
        return added;
    } catch { return 0; }
}

async function replaceBranchPlaylist(uris: string[], description: string): Promise<string> {
    const me = await (spotifyApi as any).getMe();
    const userId = (me.body as any).id;
    let playlistId: string | null = null;
    for (let offset = 0; offset < 200 && !playlistId; offset += 50) {
        const res = await (spotifyApi as any).getUserPlaylists(userId, { limit: 50, offset } as any);
        const items: any[] = (res.body as any).items || [];
        const hit = items.find((p) => p.name === PLAYLIST_NAME && p.owner?.id === userId);
        if (hit) playlistId = hit.id;
        if (items.length < 50) break;
    }
    if (!playlistId) {
        const created = await (spotifyApi as any).createPlaylist(PLAYLIST_NAME, { description, public: false } as any);
        playlistId = (created.body as any).id;
    } else {
        await (spotifyApi as any).changePlaylistDetails(playlistId, { description }).catch(() => null);
    }
    await (spotifyApi as any).replaceTracksInPlaylist(playlistId, uris);
    return playlistId as string;
}

// Hearted or ★4+ artists from the DB (artist ids, capped).
async function favoredArtistIds(limit: number): Promise<string[]> {
    const ids = new Set<string>();
    const { data: hearted } = await supabase.from('albums').select('artist_id')
        .eq('is_featured', true).not('artist_id', 'is', null).limit(1000);
    for (const r of hearted || []) if (r.artist_id) ids.add(r.artist_id);
    const { data: high } = await supabase.from('albums').select('artist_id')
        .gte('score', 80).not('artist_id', 'is', null).limit(1000);
    for (const r of high || []) if (r.artist_id) ids.add(r.artist_id);
    return [...ids].slice(0, limit);
}

async function discographySameYear(ctx: Ctx, artistId: string, year: number, cap: number): Promise<number> {
    if (ctx.mutedIds.has(artistId) || (ctx.seedId && artistId === ctx.seedId)) return 0;
    let added = 0;
    try {
        const res = await (spotifyApi as any).getArtistAlbums(artistId, {
            include_groups: 'album', limit: 50, market: MARKET,
        });
        const albums: any[] = ((res.body as any).items || [])
            .filter((a: any) => a.album_type === 'album' && String(a.release_date || '').startsWith(String(year)));
        for (const a of albums) {
            if (ctx.uris.length >= cap) break;
            added += await addAlbumTracks(ctx, a.id, a.name, artistId, cap);
        }
    } catch { /* skip artist */ }
    return added;
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json().catch(() => ({}));
        const mode = body?.mode;
        if (mode !== 'year' && mode !== 'genre') {
            return NextResponse.json({ error: 'mode must be year or genre' }, { status: 400 });
        }
        const accessToken = await getValidAccessToken();
        if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        spotifyApi.setAccessToken(accessToken);

        let seedName = body?.artistName || '';
        const seedId = body?.artistId || null;
        if (!seedName && seedId) {
            const res = await spotifyApi.getArtist(seedId);
            seedName = (res.body as any).name;
        }
        if (!seedName) return NextResponse.json({ error: 'artistId or artistName is required' }, { status: 400 });
        const seedArtistId = seedId || await resolveArtistId(seedName);

        const { data: mutedRows } = await supabase.from('muted_artists').select('artist_id, artist_name');
        const ctx: Ctx = {
            mutedIds: new Set((mutedRows || []).map((r: any) => r.artist_id).filter(Boolean)),
            mutedNames: new Set((mutedRows || []).map((r: any) => norm(r.artist_name || '')).filter(Boolean)),
            usedAlbums: new Set(),
            uris: [],
            seedId: seedArtistId,
            seedNameKey: normalizeKey(seedName),
            artistCounts: new Map(),
            songKeys: new Set(),
        };
        const today = new Date().toISOString().slice(0, 10);
        let label = '';
        let description = '';

        if (mode === 'year') {
            const year = Number(body?.year);
            if (!year || year < 1900 || year > 2100) {
                return NextResponse.json({ error: 'year is required' }, { status: 400 });
            }
            label = `${year}年`;
            const favored = await favoredArtistIds(400);
            const favoredSet = new Set(favored);

            // Layer 1: DB albums of favored artists in that year (capped).
            const { data: dbAlbums } = await supabase.from('albums')
                .select('id, title, artist_id, album_popularity')
                .gte('release_date', `${year}-01-01`).lte('release_date', `${year}-12-31`)
                .eq('type', 'album')
                .order('album_popularity', { ascending: false, nullsFirst: false })
                .limit(300);
            const layer1 = (dbAlbums || []).filter((a: any) => a.artist_id && favoredSet.has(a.artist_id) && !ctx.mutedIds.has(a.artist_id) && a.artist_id !== ctx.seedId);
            for (const a of layer1) {
                if (ctx.uris.length >= LAYER1_CAP) break;
                await addAlbumTracks(ctx, a.id, a.title, a.artist_id, LAYER1_CAP);
            }
            const afterL1 = ctx.uris.length;

            // Layer 2: favored artists' discographies outside the DB.
            for (const artistId of favored.slice(0, 60)) {
                if (ctx.uris.length >= 24) break;
                await discographySameYear(ctx, artistId, year, 24);
            }
            const afterL2 = ctx.uris.length;

            // Layer 3: similar artists' same-year albums.
            const sim = await lastfm({ method: 'artist.getsimilar', artist: seedName, limit: '20' });
            const names: string[] = (sim?.similarartists?.artist || []).map((a: any) => a.name).filter(Boolean)
                .filter((n: string) => norm(n) !== norm(seedName) && !ctx.mutedNames.has(norm(n)));
            for (const name of names) {
                if (ctx.uris.length >= MAX_TRACKS) break;
                const id = await resolveArtistId(name);
                if (id) await discographySameYear(ctx, id, year, MAX_TRACKS);
            }
            // Fill any remaining room from layer 1 leftovers.
            if (ctx.uris.length < MAX_TRACKS) {
                for (const a of layer1) {
                    if (ctx.uris.length >= MAX_TRACKS) break;
                    await addAlbumTracks(ctx, a.id, a.title, a.artist_id, MAX_TRACKS);
                }
            }
            description = `Seed: ${seedName} | Branch Same Year ${year} (DB favored ${afterL1} / discography ${afterL2 - afterL1} / similar ${ctx.uris.length - afterL2}) | ${today}`;
        } else {
            // Genre: seed top-3 tags -> tag top artists, match-count ranked.
            const tagData = await lastfm({ method: 'artist.gettoptags', artist: seedName });
            const tags: string[] = (tagData?.toptags?.tag || []).slice(0, 3).map((t: any) => t.name).filter(Boolean);
            if (tags.length === 0) {
                return NextResponse.json({ error: 'タグが見つかりませんでした', tracks: 0 }, { status: 404 });
            }
            label = tags.join(' / ');
            const counts = new Map<string, number>();
            for (const tag of tags) {
                const data = await lastfm({ method: 'tag.gettopartists', tag, limit: '30' });
                for (const a of data?.topartists?.artist || []) {
                    if (!a.name || norm(a.name) === norm(seedName) || ctx.mutedNames.has(norm(a.name))) continue;
                    counts.set(a.name, (counts.get(a.name) || 0) + 1);
                }
            }
            const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 24);
            for (const [name] of ranked) {
                if (ctx.uris.length >= MAX_TRACKS) break;
                const id = await resolveArtistId(name);
                if (!id || ctx.mutedIds.has(id) || id === ctx.seedId) continue;
                try {
                    const topRes = await spotifyApi.getArtistTopTracks(id, MARKET);
                    const top: any[] = ((topRes.body as any).tracks || []).filter(Boolean)
                        .filter((t: any) => t.album?.album_type === 'album' && t.duration_ms >= MIN_DURATION_MS)
                        .sort((a: any, b: any) => (b.popularity ?? 0) - (a.popularity ?? 0));
                    for (const t of top) {
                        if (ctx.uris.length >= MAX_TRACKS) break;
                        const added = await addAlbumTracks(ctx, t.album.id, t.album.name, id, MAX_TRACKS);
                        if (added > 0) break;
                    }
                } catch { /* skip artist */ }
            }
            description = `Seed: ${seedName} | Branch Same Genre (${label}) / Unrated albums | ${today}`;
        }

        if (ctx.uris.length === 0) {
            return NextResponse.json({ error: '対象曲が見つかりませんでした（プレイリストは変更していません）', tracks: 0 }, { status: 404 });
        }
        const playlistId = await replaceBranchPlaylist(ctx.uris, description);
        return NextResponse.json({
            tracks: ctx.uris.length,
            albums: ctx.usedAlbums.size,
            mode,
            label,
            seed: seedName,
            playlistUrl: `https://open.spotify.com/playlist/${playlistId}`,
        });
    } catch (error: any) {
        console.error('Branch mode error:', error);
        return NextResponse.json({ error: error.message || 'Branch failed' }, { status: 500 });
    }
}
