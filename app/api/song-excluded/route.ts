import { NextRequest, NextResponse } from 'next/server';
import { supabase, updateAlbumScore } from '@/lib/supabase';

// POST /api/song-excluded { track_id, album_id, excluded }
// Marks a track (interlude etc.) as excluded from album score.
export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const trackId = String(body?.track_id || '');
    const albumId = String(body?.album_id || '');
    if (!trackId || !albumId) {
        return NextResponse.json({ error: 'track_id and album_id required' }, { status: 400 });
    }
    const { error } = await supabase
        .from('songs')
        .update({ excluded: !!body.excluded })
        .eq('id', trackId);
    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
    await updateAlbumScore(albumId);
    return NextResponse.json({ excluded: !!body.excluded });
}
