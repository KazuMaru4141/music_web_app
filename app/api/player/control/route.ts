import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

export async function POST(req: NextRequest) {
    try {
        const { action, context_uri, position_ms } = await req.json();

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        // Get active device ID if possible
        const devices = await spotifyApi.getMyDevices();
        const activeDevice = devices.body.devices.find(d => d.is_active);
        const deviceId = activeDevice?.id ?? undefined;

        switch (action) {
            case 'play':
                try {
                    // Try targeting the active device first
                    await spotifyApi.play({ device_id: deviceId });
                } catch (e: any) {
                    console.warn('Play with deviceId failed, attempting generic play...', e.message);
                    // Fallback: Just try play() which resumes on the current session
                    await spotifyApi.play();
                }
                break;
            case 'pause':
                try {
                    await spotifyApi.pause({ device_id: deviceId });
                } catch (e: any) {
                    console.warn('Pause with deviceId failed, attempting generic pause...', e.message);
                    await spotifyApi.pause();
                }
                break;
            case 'play_context':
                // Start playing an album / playlist context (used by the
                // best-candidates page: tap a row -> play that album)
                if (!context_uri) {
                    return NextResponse.json({ error: 'context_uri is required' }, { status: 400 });
                }
                await spotifyApi.play({ context_uri, device_id: deviceId });
                break;
            case 'seek':
                await spotifyApi.seek(Math.max(0, Math.floor(position_ms || 0)), { device_id: deviceId });
                break;
            case 'next':
                await spotifyApi.skipToNext({ device_id: deviceId });
                break;
            case 'previous':
                await spotifyApi.skipToPrevious({ device_id: deviceId });
                break;
            default:
                return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
        }

        return NextResponse.json({ success: true });
    } catch (error: any) {
        console.error('Playback Control Error:', error);
        if (error.body) {
            console.error('Spotify Error Body:', JSON.stringify(error.body, null, 2));
        }

        // Handle Spotify specific error messages
        const message = error.message || '';
        const statusCode = error.statusCode || 500;

        if (statusCode === 403) {
            return NextResponse.json({
                error: 'Spotify action is restricted. 1. Access /api/auth/login to re-authenticate with correct scopes. 2. Ensure your Spotify is NOT in Private Session and a device is active.'
            }, { status: 403 });
        }

        if (statusCode === 404) {
            return NextResponse.json({
                error: 'No active Spotify device found. Please open Spotify on your phone or computer.'
            }, { status: 404 });
        }

        return NextResponse.json({ error: message || 'Failed to control playback' }, { status: statusCode });
    }
}
