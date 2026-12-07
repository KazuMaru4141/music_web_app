import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// GET /api/mute-artist?artist_id=...
//   -> { muted: boolean }
//
// POST /api/mute-artist
// Body: { artist_id, artist_name?, muted: boolean }
//   muted = true  -> upsert the artist into muted_artists (block it)
//   muted = false -> delete the row (unblock)
// Mirrors /api/mute-album. Muted artists are excluded from the DailyBlend
// pools and from the new-releases inbox.
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const artistId = searchParams.get('artist_id');
    if (!artistId) {
        return NextResponse.json({ error: 'artist_id is required' }, { status: 400 });
    }
    const { data, error } = await supabase
        .from('muted_artists')
        .select('artist_id')
        .eq('artist_id', artistId)
        .maybeSingle();
    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ muted: !!data });
}

export async function POST(req: NextRequest) {
    try {
        const { artist_id, artist_name, muted } = await req.json();
        if (!artist_id || typeof muted !== 'boolean') {
            return NextResponse.json(
                { error: 'artist_id and muted (boolean) are required' },
                { status: 400 }
            );
        }

        if (muted) {
            const { error } = await supabase
                .from('muted_artists')
                .upsert(
                    { artist_id, artist_name: artist_name ?? '' },
                    { onConflict: 'artist_id' }
                );
            if (error) throw error;
        } else {
            const { error } = await supabase
                .from('muted_artists')
                .delete()
                .eq('artist_id', artist_id);
            if (error) throw error;
        }

        return NextResponse.json({ success: true, muted });
    } catch (error: any) {
        console.error('Mute artist API Error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to update artist block' },
            { status: 500 }
        );
    }
}
