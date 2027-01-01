import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
    getLinkInboxRow,
    updateLinkInboxRow,
    type LinkInboxCandidate,
} from '@/lib/link-inbox/server';

// POST /api/link-inbox/:id/resolve  { spotify_id, spotify_type }
// Confirm the candidate the user picked. Display metadata is copied
// from the stored candidate when it matches.
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const { id } = await params;
        const body = await req.json().catch(() => ({}));
        const spotifyId = typeof body?.spotify_id === 'string' ? body.spotify_id : '';
        const spotifyType = body?.spotify_type;
        if (!spotifyId || (spotifyType !== 'album' && spotifyType !== 'track')) {
            return NextResponse.json({ error: 'spotify_id / spotify_type (album|track) required' }, { status: 400 });
        }
        const row = await getLinkInboxRow(id);
        if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 });

        const picked = (row.candidates || []).find(
            (c: LinkInboxCandidate) => c.id === spotifyId && c.type === spotifyType
        );
        const item = await updateLinkInboxRow(id, {
            spotify_id: spotifyId,
            spotify_type: spotifyType,
            unsupported_reason: null,
            ...(picked
                ? {
                      title: picked.name,
                      artist_name: picked.artist,
                      image_url: picked.image,
                      release_date: picked.release_date,
                  }
                : {}),
        });
        return NextResponse.json({ item });
    } catch (error: any) {
        console.error('Link inbox resolve failed:', error);
        return NextResponse.json({ error: error?.message || 'resolve failed' }, { status: 500 });
    }
}
