import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// POST /api/player/play-track
// Body: { uri: string }  (a spotify:track:... URI)
//
// Starts playback of a single track on the active device. Used by the
// artist page's top-tracks list (tap a row to play). The control route's
// play_context only takes album / playlist / artist contexts, so single
// tracks go through here with the `uris` form.
// ---------------------------------------------------------------------------

export async function POST(req: NextRequest) {
    try {
        const { uri } = await req.json();
        if (!uri || typeof uri !== 'string' || !uri.startsWith('spotify:track:')) {
            return NextResponse.json({ error: 'track uri is required' }, { status: 400 });
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        const devices = await spotifyApi.getMyDevices().catch(() => null);
        const activeDevice = devices?.body.devices.find((d: any) => d.is_active);
        const deviceId = activeDevice?.id ?? undefined;

        try {
            await spotifyApi.play({ uris: [uri], device_id: deviceId } as any);
        } catch (e: any) {
            console.warn('Play track with deviceId failed, retrying without:', e.message);
            await spotifyApi.play({ uris: [uri] } as any);
        }

        return NextResponse.json({ success: true });
    } catch (error: any) {
        console.error('Play track Error:', error);
        const statusCode = error.statusCode || 500;
        if (statusCode === 404) {
            return NextResponse.json({
                error: 'No active Spotify device found. Please open Spotify on your phone or computer.'
            }, { status: 404 });
        }
        return NextResponse.json({ error: error.message || 'Failed to play track' }, { status: statusCode });
    }
}
