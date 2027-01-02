import { NextRequest, NextResponse } from 'next/server';
import { supabase, updateAlbumScore, resolveAlbumId, normalizeTrackTitle } from '@/lib/supabase';

// POST /api/song-excluded { track_id, album_id, title, excluded }
// Marks a track (interlude etc.) as excluded from album score.
// The song may be stored under another edition's track/album id, so
// resolve the canonical album and match by track title when needed.
export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const trackId = String(body?.track_id || '');
    const albumId = String(body?.album_id || '');
    const title = String(body?.title || '');
    if (!trackId || !albumId) {
        return NextResponse.json({ error: 'track_id and album_id required' }, { status: 400 });
    }
    const canonicalId = await resolveAlbumId(albumId, body?.artist_id || null, body?.album_title || null, { trackTitles: title ? [title] : [], artistName: body?.artist || null }).catch(() => albumId);
    let targetId = trackId;
    const { data: byId } = await supabase.from('songs').select('id').eq('id', trackId).single();
    if (!byId && title) {
        const { data: songs } = await supabase.from('songs').select('id, title').eq('album_id', canonicalId);
        const key = normalizeTrackTitle(title);
        const twin = (songs || []).find((s: any) => normalizeTrackTitle(s.title) === key);
        if (twin) targetId = twin.id;
    }
    const { error } = await supabase
        .from('songs')
        .update({ excluded: !!body.excluded })
        .eq('id', targetId);
    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
    const albumScore = await updateAlbumScore(canonicalId);
    return NextResponse.json({ excluded: !!body.excluded, canonical_id: canonicalId, target_id: targetId, found_by_id: !!byId, album_score: albumScore });
}
