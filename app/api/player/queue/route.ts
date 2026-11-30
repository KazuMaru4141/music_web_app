import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

export async function POST(req: NextRequest) {
    try {
        const { uri } = await req.json();

        if (!uri) {
            return NextResponse.json({ error: 'Missing track URI' }, { status: 400 });
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        // Add track to queue
        await spotifyApi.addToQueue(uri);

        return NextResponse.json({ success: true });
    } catch (error: any) {
        console.error('Add to Queue Error:', error);

        const statusCode = error.statusCode || 500;
        const message = error.message || '';

        if (statusCode === 404) {
            return NextResponse.json({
                error: 'No active Spotify device found. Please open Spotify on your phone or computer.'
            }, { status: 404 });
        }

        return NextResponse.json({ error: message || 'Failed to add to queue' }, { status: statusCode });
    }
}
