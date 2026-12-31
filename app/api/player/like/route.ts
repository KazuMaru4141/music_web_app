import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { saveLikedSong } from '@/lib/supabase';

const PLAYLIST_ID = process.env.SPOTIFY_LIKED_PLAYLIST_ID!;

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const { track, rating } = body;

        if (!track || !Number.isInteger(rating) || rating < 1 || rating > 6) {
            return NextResponse.json({ error: 'Missing track or invalid rating' }, { status: 400 });
        }

        // Authenticate Spotify (needed to add to playlist)
        // Without a token the Supabase save still proceeds; only the
        // playlist addition is skipped.
        const accessToken = await getValidAccessToken();
        if (accessToken) {
            spotifyApi.setAccessToken(accessToken);
        }

        // Fetch album tracks to save all songs from the album
        let albumTracks: any[] = [];
        const albumId = track.album_id || track.album?.id;
        if (albumId && accessToken) {
            try {
                const first = await spotifyApi.getAlbumTracks(albumId, { limit: 50 });
                albumTracks = [...first.body.items];
                while (albumTracks.length < first.body.total) {
                    const next = await spotifyApi.getAlbumTracks(albumId, { limit: 50, offset: albumTracks.length });
                    if (next.body.items.length === 0) break;
                    albumTracks.push(...next.body.items);
                }
            } catch (e) {
                console.error('Failed to fetch album tracks:', e);
            }
        }

        // 1. Save to Supabase (with album tracks)
        const sheetResult = await saveLikedSong(track, rating, albumTracks);

        // 2. Add to Spotify Playlist (Only if specifically added, i.e., new or user requested)
        // The Python logic adds to playlist only if it's a NEW entry in the sheet.
        // My saveLikedSong returns { status: 'added' | 'updated' }

        let spotifyResult = 'skipped';
        if (sheetResult.status === 'added' && accessToken && PLAYLIST_ID) {
            try {
                await spotifyApi.addTracksToPlaylist(PLAYLIST_ID, [track.uri]);
                spotifyResult = 'added';
            } catch (e) {
                console.error("Failed to add to Spotify Playlist", e);
                spotifyResult = 'failed';
            }
        }

        return NextResponse.json({ success: true, sheet: sheetResult.status, spotify: spotifyResult, album_score: (sheetResult as any).albumScore ?? null });

    } catch (error) {
        console.error("Like API Error:", error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
