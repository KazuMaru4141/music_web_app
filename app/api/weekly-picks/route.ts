import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// POST /api/weekly-picks
// Body: { album_ids: string[], playlist_name: string }
//
// Creates a NEW playlist and fills it with up to the top-3 popular unrated
// tracks of each given album (same selection rules as /api/album-tank):
//   - albums only (singles / EPs are skipped)
//   - only unrated tracks are eligible (no songs row, or songs.rating = 0)
//   - tracks shorter than 1 minute are excluded
// Used by the weekly Spotify-playlist import pipeline.
// ---------------------------------------------------------------------------

const MIN_DURATION_MS = 60_000;
const TOP_N = 3;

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
        const { album_ids, playlist_name } = await req.json();
        if (!Array.isArray(album_ids) || album_ids.length === 0) {
            return NextResponse.json({ error: 'album_ids is required' }, { status: 400 });
        }
        if (!playlist_name || typeof playlist_name !== 'string') {
            return NextResponse.json({ error: 'playlist_name is required' }, { status: 400 });
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        const created = await spotifyApi.createPlaylist(playlist_name, {
            description: 'Weekly import: top-3 unrated tracks from albums released this week, picked from Spotify editorial playlists.',
            public: false,
        } as any);
        const playlistId = (created.body as any).id as string;

        const results: any[] = [];
        let totalAdded = 0;
        const pendingUris: string[] = [];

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
                    .filter((t) => !ratedIds.has(t.id))
                    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
                    .slice(0, TOP_N);

                if (picked.length === 0) {
                    results.push({ album_id: albumId, status: 'skipped', added: 0, reason: '未再生の追加対象がありません' });
                    continue;
                }

                pendingUris.push(...picked.map((t) => t.uri));
                totalAdded += picked.length;
                results.push({ album_id: albumId, status: 'added', added: picked.length });
            } catch (e: any) {
                results.push({ album_id: albumId, status: 'error', added: 0, reason: e.message || 'unknown error' });
            }
        }

        for (let i = 0; i < pendingUris.length; i += 100) {
            await spotifyApi.addTracksToPlaylist(playlistId, pendingUris.slice(i, i + 100));
        }

        return NextResponse.json({
            success: true,
            playlist_id: playlistId,
            playlist_url: `https://open.spotify.com/playlist/${playlistId}`,
            total_added: totalAdded,
            results,
        });
    } catch (error: any) {
        console.error('WeeklyPicks API Error:', error);
        return NextResponse.json({ error: error.message || 'Failed to create weekly picks playlist' }, { status: 500 });
    }
}
