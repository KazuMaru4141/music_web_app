import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// GET /api/mute-album?album_id=...
//   -> { muted: boolean }
//
// POST /api/mute-album
// Body: { album_id, album_name?, muted: boolean }
//   muted = true  -> upsert the album into muted_albums (block it)
//   muted = false -> delete the row (unblock)
// Muted albums are excluded from every DailyBlend pool by the local
// script (CreateDailyMixedPlaylist v3.1). Unmuting is just deleting
// the row, same as muted_artists.
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
    const albumId = req.nextUrl.searchParams.get('album_id');
    if (!albumId) {
        return NextResponse.json({ error: 'album_id is required' }, { status: 400 });
    }
    const { data, error } = await supabase
        .from('muted_albums')
        .select('album_id')
        .eq('album_id', albumId)
        .maybeSingle();
    if (error) {
        console.error('Mute album fetch failed:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ muted: !!data });
}

export async function POST(req: NextRequest) {
    try {
        const { album_id, album_name, muted } = await req.json();
        if (!album_id || typeof muted !== 'boolean') {
            return NextResponse.json(
                { error: 'album_id and muted (boolean) are required' },
                { status: 400 }
            );
        }

        if (muted) {
            const { error } = await supabase
                .from('muted_albums')
                .upsert(
                    { album_id, album_name: album_name ?? '' },
                    { onConflict: 'album_id' }
                );
            if (error) throw error;
        } else {
            const { error } = await supabase
                .from('muted_albums')
                .delete()
                .eq('album_id', album_id);
            if (error) throw error;
        }

        return NextResponse.json({ success: true, muted });
    } catch (error: any) {
        console.error('Mute album API Error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to update album block' },
            { status: 500 }
        );
    }
}
