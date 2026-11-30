import { NextRequest, NextResponse } from 'next/server';
import { saveAlbum } from '@/lib/supabase';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const { track } = body;

        if (!track) {
            return NextResponse.json({ error: 'Missing track info' }, { status: 400 });
        }

        // Authentication logic to get full album
        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        const albumId = track.album_id;

        if (!albumId) {
            return NextResponse.json({ error: 'Missing Album ID' }, { status: 400 });
        }

        const albumData = await spotifyApi.getAlbum(albumId);
        const result = await saveAlbum(albumData.body);

        return NextResponse.json({ success: true, status: result.status, is_featured: result.is_featured });

    } catch (error) {
        console.error("Save Album API Error:", error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
