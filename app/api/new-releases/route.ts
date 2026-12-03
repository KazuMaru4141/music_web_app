import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// GET /api/new-releases
// Inbox list: watcher detections that have not been dismissed,
// newest release first.
//
// POST /api/new-releases
// Body: { action: 'dismiss',    album_id }
//       { action: 'undo_dismiss', album_id }
//       { action: 'mute_artist', artist_id, artist_name }
// ---------------------------------------------------------------------------

export async function GET() {
    const { data, error } = await supabase
        .from('new_releases')
        .select('*')
        .is('dismissed_at', null)
        .order('release_date', { ascending: false })
        .limit(500);

    if (error) {
        console.error('New releases fetch failed:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const releases = (data || []).map((r: any) => ({
        id: r.album_id,
        artist_id: r.artist_id,
        artist: r.artist_name ?? '',
        name: r.title,
        image: r.image_url ?? null,
        release_date: r.release_date,
        type: r.album_type,
        url: r.url ?? `https://open.spotify.com/album/${r.album_id}`,
        total_tracks: r.total_tracks,
        discovered_at: r.discovered_at,
        in_tank: !!r.added_to_tank_at,
    }));

    return NextResponse.json({ total: releases.length, releases });
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        const { action } = body;

        if (action === 'dismiss' || action === 'undo_dismiss') {
            const { album_id } = body;
            if (!album_id) {
                return NextResponse.json({ error: 'album_id is required' }, { status: 400 });
            }
            const { error } = await supabase
                .from('new_releases')
                .update({ dismissed_at: action === 'dismiss' ? new Date().toISOString() : null })
                .eq('album_id', album_id);
            if (error) throw error;
            return NextResponse.json({ success: true });
        }

        if (action === 'mute_artist') {
            const { artist_id, artist_name } = body;
            if (!artist_id) {
                return NextResponse.json({ error: 'artist_id is required' }, { status: 400 });
            }
            const { error: muteError } = await supabase
                .from('muted_artists')
                .upsert({ artist_id, artist_name: artist_name ?? '' }, { onConflict: 'artist_id' });
            if (muteError) throw muteError;

            // Hide everything currently in the inbox from this artist
            const { error: dismissError } = await supabase
                .from('new_releases')
                .update({ dismissed_at: new Date().toISOString() })
                .eq('artist_id', artist_id)
                .is('dismissed_at', null);
            if (dismissError) throw dismissError;

            return NextResponse.json({ success: true });
        }

        return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
    } catch (error: any) {
        console.error('New Releases API Error:', error);
        return NextResponse.json({ error: error.message || 'Failed' }, { status: 500 });
    }
}
