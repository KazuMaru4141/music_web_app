import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';
import { TANKS, isTankKind, type TankKind } from '@/lib/link-inbox/unified';

// ---------------------------------------------------------------------------
// POST /api/album-tank
// Body: { album_ids: string[] } and/or { track_ids: string[] },
//       tank?: 'pick' | 'catch' (default 'pick')
//
// Album mode: adds up to the top-3 popular unrated tracks of each album
// to the target Tank (PickTank = self-chosen, CatchTank = machine-
// gathered new releases; phase 1.5 routing by origin). Direct adds
// without a tank field land in PickTank, as before.
// Rules:
//   - albums only (singles / EPs are skipped)
//   - only unrated tracks are eligible (no songs row, or songs.rating = 0)
//   - tracks shorter than 1 minute are excluded
//   - tracks already in the target Tank are not added again
// On success, albums that exist in new_releases get added_to_tank_at set.
//
// Track mode (added 2026-12-07): adds the explicitly picked tracks
// as-is. Used by the This Album list in NowPlaying for re-listening,
// so rated tracks are allowed; only the duplicate check applies.
// ---------------------------------------------------------------------------

const PICK_TANK_PLAYLIST_ID = TANKS.pick.playlistId;
const MIN_DURATION_MS = 60_000;
const TOP_N = 3;

// CORS: the user's local Friday checklist page (file://, Origin: null)
// posts here directly. Personal app, adds only to the user's own playlist.
const CORS_HEADERS = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
};

export async function OPTIONS() {
    return new NextResponse(null, { status: 204, headers: CORS_HEADERS });
}

async function fetchTankTrackIds(playlistId: string): Promise<Set<string>> {
    const ids = new Set<string>();
    let offset = 0;
    const limit = 100;
    for (;;) {
        const res = await spotifyApi.getPlaylistTracks(playlistId, { limit, offset });
        const items = res.body.items || [];
        for (const item of items) {
            if (item.track?.id) ids.add(item.track.id);
        }
        if (items.length < limit) break;
        offset += limit;
    }
    return ids;
}

async function fetchAlbumTrackIds(albumId: string): Promise<string[]> {
    const ids: string[] = [];
    let offset = 0;
    const limit = 50;
    for (;;) {
        const res = await spotifyApi.getAlbumTracks(albumId, { limit, offset });
        const items = res.body.items || [];
        for (const t of items) ids.push(t.id);
        if (items.length < limit) break;
        offset += limit;
    }
    return ids;
}

async function fetchRatedTrackIds(albumId: string): Promise<Set<string>> {
    const { data, error } = await supabase
        .from('songs')
        .select('id')
        .eq('album_id', albumId)
        .gt('rating', 0);
    if (error) throw error;
    return new Set((data || []).map((row: any) => row.id));
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const tank: TankKind = isTankKind(body?.tank) ? body.tank : 'pick';
        const tankPlaylistId = TANKS[tank].playlistId;
        const tankName = TANKS[tank].name;
        const album_ids = Array.isArray(body?.album_ids) ? body.album_ids : [];
        const track_ids = Array.isArray(body?.track_ids) ? body.track_ids : [];
        if (album_ids.length === 0 && track_ids.length === 0) {
            return NextResponse.json({ error: 'album_ids or track_ids is required' }, { status: 400, headers: CORS_HEADERS });
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401, headers: CORS_HEADERS });
        }
        spotifyApi.setAccessToken(accessToken);

        const tankIds = await fetchTankTrackIds(tankPlaylistId);
        const results: any[] = [];
        let totalAdded = 0;

        // --- Track mode: explicit picks, added as-is (rated OK) ---
        if (track_ids.length > 0) {
            const fresh = track_ids.filter((id: string) => !tankIds.has(id));
            for (const id of track_ids) {
                if (!fresh.includes(id)) {
                    results.push({ track_id: id, status: 'skipped', added: 0, reason: `すでに${tankName}に入っています` });
                }
            }
            if (fresh.length > 0) {
                try {
                    await spotifyApi.addTracksToPlaylist(
                        tankPlaylistId,
                        fresh.map((id: string) => `spotify:track:${id}`)
                    );
                    for (const id of fresh) {
                        tankIds.add(id);
                        results.push({ track_id: id, status: 'added', added: 1 });
                    }
                    totalAdded += fresh.length;
                } catch (e: any) {
                    for (const id of fresh) {
                        results.push({ track_id: id, status: 'error', added: 0, reason: e.message || 'unknown error' });
                    }
                }
            }
        }

        for (const albumId of album_ids) {
            try {
                const albumRes = await spotifyApi.getAlbum(albumId);
                const album = albumRes.body as any;
                if (album.album_type !== 'album') {
                    results.push({ album_id: albumId, status: 'skipped', added: 0, reason: `type is ${album.album_type}` });
                    continue;
                }

                const trackIds = await fetchAlbumTrackIds(albumId);
                const fullTracks: any[] = [];
                for (let i = 0; i < trackIds.length; i += 50) {
                    const chunk = trackIds.slice(i, i + 50);
                    const res = await spotifyApi.getTracks(chunk);
                    fullTracks.push(...((res.body as any).tracks || []));
                }

                const ratedIds = await fetchRatedTrackIds(albumId);
                const picked = fullTracks
                    .filter((t) => t && t.duration_ms >= MIN_DURATION_MS)
                    .filter((t) => !tankIds.has(t.id))
                    .filter((t) => !ratedIds.has(t.id))
                    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
                    .slice(0, TOP_N);

                if (picked.length === 0) {
                    results.push({ album_id: albumId, status: 'skipped', added: 0, reason: '未再生の追加対象がありません' });
                    continue;
                }

                const uris = picked.map((t) => t.uri);
                await spotifyApi.addTracksToPlaylist(tankPlaylistId, uris);
                picked.forEach((t) => tankIds.add(t.id));
                totalAdded += picked.length;

                // Stamp the inbox row if this album came from the watcher
                await supabase
                    .from('new_releases')
                    .update({ added_to_tank_at: new Date().toISOString() })
                    .eq('album_id', albumId);

                results.push({ album_id: albumId, status: 'added', added: picked.length });
            } catch (e: any) {
                results.push({ album_id: albumId, status: 'error', added: 0, reason: e.message || 'unknown error' });
            }
        }

        return NextResponse.json({ success: true, tank, tank_name: tankName, playlist_id: tankPlaylistId, total_added: totalAdded, results }, { headers: CORS_HEADERS });
    } catch (error: any) {
        console.error('Tank API Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to add to Tank' }, { status: 500, headers: CORS_HEADERS });
    }
}

// GET /api/album-tank?limit=50&offset=0 — list PickTank tracks (iPod screen)
export async function GET(req: NextRequest) {
    const token = await getValidAccessToken();
    if (!token) return NextResponse.json({ error: 'no token' }, { status: 401 });
    spotifyApi.setAccessToken(token);
    const limit = Math.min(100, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 50));
    const offset = Math.max(0, Number(req.nextUrl.searchParams.get('offset')) || 0);
    try {
        const ALLOWED = new Set([PICK_TANK_PLAYLIST_ID, TANKS.catch.playlistId, '3froBa03Iq2n9QrBfcTfgL', '6Vhjo1N45ciwBWorczP9e5', '38oF3oTWsjjL0nTENu7VbL']);
        const pid = req.nextUrl.searchParams.get('playlist_id') || PICK_TANK_PLAYLIST_ID;
        if (!ALLOWED.has(pid)) return NextResponse.json({ error: 'not allowed' }, { status: 400 });
        const res = await spotifyApi.getPlaylistTracks(pid, { limit, offset });
        const tracks = (res.body.items || [])
            .filter((i: any) => i.track?.id)
            .map((i: any) => ({
                id: i.track.id,
                name: i.track.name,
                artist: (i.track.artists || []).map((a: any) => a.name).join(', '),
                album: i.track.album?.name || '',
                image: i.track.album?.images?.[0]?.url || null,
                added_at: i.added_at,
            }));
        return NextResponse.json({ total: res.body.total, tracks });
    } catch (e: any) {
        return NextResponse.json({ error: e?.message || 'failed' }, { status: 500 });
    }
}
