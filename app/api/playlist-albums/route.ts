import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// POST /api/playlist-albums
// Body: { playlist_id } or { playlist_url }
//
// TEST / extraction endpoint: reads all tracks of a playlist with the app's
// own Spotify credentials and returns the unique albums (album_type =
// 'album' only). Nothing is written to the DB.
// ---------------------------------------------------------------------------

function parsePlaylistId(body: any): string | null {
    if (body.playlist_id) return String(body.playlist_id);
    if (body.playlist_url) {
        const m = String(body.playlist_url).match(/playlist\/([A-Za-z0-9]+)/);
        if (m) return m[1];
        const u = String(body.playlist_url).match(/spotify:playlist:([A-Za-z0-9]+)/);
        if (u) return u[1];
    }
    return null;
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json().catch(() => ({}));
        const playlistId = parsePlaylistId(body);
        if (!playlistId) {
            return NextResponse.json({ error: 'playlist_id or playlist_url is required' }, { status: 400 });
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        const albums = new Map<string, any>();
        let tracksTotal = 0;
        let offset = 0;
        const limit = 100;
        for (;;) {
            const res = await spotifyApi.getPlaylistTracks(playlistId, { limit, offset });
            const items = res.body.items || [];
            for (const item of items) {
                const track = (item as any).track;
                const album = track?.album;
                if (!album) continue;
                tracksTotal += 1;
                if (album.album_type !== 'album') continue;
                if (!albums.has(album.id)) {
                    albums.set(album.id, {
                        id: album.id,
                        title: album.name,
                        artist: album.artists?.[0]?.name || '',
                        artist_id: album.artists?.[0]?.id || null,
                        release_date: album.release_date || null,
                        total_tracks: album.total_tracks ?? null,
                        image_url: album.images?.[0]?.url ?? null,
                        track_ids: [] as string[],
                    });
                }
                if (track.id) {
                    const entry = albums.get(album.id);
                    if (!entry.track_ids.includes(track.id)) {
                        entry.track_ids.push(track.id);
                    }
                }
            }
            if (items.length < limit) break;
            offset += limit;
        }

        const list = [...albums.values()].sort((a, b) =>
            (a.artist + a.title).localeCompare(b.artist + b.title));
        return NextResponse.json({
            success: true,
            playlist_id: playlistId,
            tracks_total: tracksTotal,
            albums_count: list.length,
            albums: list,
        });
    } catch (error: any) {
        console.error('PlaylistAlbums API Error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to read playlist', status: error.statusCode || undefined },
            { status: 500 },
        );
    }
}
