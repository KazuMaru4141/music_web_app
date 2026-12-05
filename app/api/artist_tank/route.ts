import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// POST /api/artist-tank
// Body: { artist_ids: string[] }
//
// Adds up to the top-3 popular unrated tracks of each artist to AlbumTank.
// The artist version of POST /api/album-tank, with the same picking rules:
//   - only tracks whose album has album_type = 'album' are eligible
//     (singles / EPs / compilations are excluded)
//   - only unrated tracks are eligible (no songs row, or songs.rating = 0)
//   - tracks shorter than 1 minute are excluded
//   - tracks already in AlbumTank are not added again
//   - if fewer than 3 unrated tracks remain, only those are added
//     (rated tracks are never used to fill up to 3)
// Extra rule for artists: Spotify's top tracks can list the same song
// several times (single / album / remaster versions), so picks are
// de-duplicated by normalized track title before slicing to 3.
// Nothing is stamped in the DB: there is no per-artist tank column, and
// new_releases is not touched by this route.
// ---------------------------------------------------------------------------

const ALBUM_TANK_PLAYLIST_ID = '6rLNo5wRAXwDSzyGwQQRsB';
const MIN_DURATION_MS = 60_000;
const TOP_N = 3;
// Artist top tracks are market-dependent; the user listens from Japan.
const MARKET = 'JP';

async function fetchTankTrackIds(): Promise<Set<string>> {
    const ids = new Set<string>();
    let offset = 0;
    const limit = 100;
    for (;;) {
        const res = await spotifyApi.getPlaylistTracks(ALBUM_TANK_PLAYLIST_ID, { limit, offset });
        const items = res.body.items || [];
        for (const item of items) {
            if (item.track?.id) ids.add(item.track.id);
        }
        if (items.length < limit) break;
        offset += limit;
    }
    return ids;
}

async function fetchRatedTrackIds(trackIds: string[]): Promise<Set<string>> {
    if (trackIds.length === 0) return new Set();
    const { data, error } = await supabase
        .from('songs')
        .select('id')
        .in('id', trackIds)
        .gt('rating', 0);
    if (error) throw error;
    return new Set((data || []).map((row: any) => row.id));
}

function normalizeTitle(name: string): string {
    return (name || '').trim().toLowerCase();
}

export async function POST(req: NextRequest) {
    try {
        const { artist_ids } = await req.json();
        if (!Array.isArray(artist_ids) || artist_ids.length === 0) {
            return NextResponse.json({ error: 'artist_ids is required' }, { status: 400 });
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        const tankIds = await fetchTankTrackIds();
        const results: any[] = [];
        let totalAdded = 0;

        for (const artistId of artist_ids) {
            try {
                const topRes = await spotifyApi.getArtistTopTracks(artistId, MARKET);
                const topTracks: any[] = ((topRes.body as any).tracks || []).filter(Boolean);

                const ratedIds = await fetchRatedTrackIds(topTracks.map((t) => t.id));

                const seenTitles = new Set<string>();
                const picked = topTracks
                    .filter((t) => t.album?.album_type === 'album')
                    .filter((t) => t.duration_ms >= MIN_DURATION_MS)
                    .filter((t) => !tankIds.has(t.id))
                    .filter((t) => !ratedIds.has(t.id))
                    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
                    .filter((t) => {
                        const key = normalizeTitle(t.name);
                        if (seenTitles.has(key)) return false;
                        seenTitles.add(key);
                        return true;
                    })
                    .slice(0, TOP_N);

                if (picked.length === 0) {
                    results.push({ artist_id: artistId, status: 'skipped', added: 0, reason: '未再生の追加対象がありません' });
                    continue;
                }

                const uris = picked.map((t) => t.uri);
                await spotifyApi.addTracksToPlaylist(ALBUM_TANK_PLAYLIST_ID, uris);
                picked.forEach((t) => tankIds.add(t.id));
                totalAdded += picked.length;

                results.push({
                    artist_id: artistId,
                    status: 'added',
                    added: picked.length,
                    tracks: picked.map((t) => t.name),
                });
            } catch (e: any) {
                results.push({ artist_id: artistId, status: 'error', added: 0, reason: e.message || 'unknown error' });
            }
        }

        return NextResponse.json({ success: true, total_added: totalAdded, results });
    } catch (error: any) {
        console.error('ArtistTank API Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to add to AlbumTank' }, { status: 500 });
    }
}
