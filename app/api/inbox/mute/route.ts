import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';
import { checkLinkInboxAuth, linkInboxDb } from '@/lib/link-inbox/server';

// POST /api/inbox/mute { artist_name, spotify_id?, spotify_type? }
// Artist mute carried over from the old 新譜 segment, now for every
// origin: record in muted_artists (artist id resolved from the
// row's album/track when possible) and dismiss that artist's
// pending inbox rows. Dismissed rows stay for dedupe, so machine
// re-ingest will not resurrect them.

export async function POST(req: NextRequest) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const body = await req.json().catch(() => ({}));
        const artistName = typeof body?.artist_name === 'string' ? body.artist_name.trim() : '';
        if (!artistName) {
            return NextResponse.json({ error: 'artist_name required' }, { status: 400 });
        }

        let artistId: string | null =
            typeof body?.artist_id === 'string' && body.artist_id ? body.artist_id : null;
        if (!artistId && typeof body?.spotify_id === 'string' && body.spotify_id) {
            const token = await getValidAccessToken();
            if (token) {
                spotifyApi.setAccessToken(token);
                try {
                    if (body.spotify_type === 'track') {
                        const res = await spotifyApi.getTrack(body.spotify_id);
                        artistId = (res.body as any).artists?.[0]?.id || null;
                    } else {
                        const res = await spotifyApi.getAlbum(body.spotify_id);
                        artistId = (res.body as any).artists?.[0]?.id || null;
                    }
                } catch {
                    artistId = null; // quota etc: dismiss still applies
                }
            }
        }

        if (artistId) {
            const { error } = await supabase
                .from('muted_artists')
                .upsert({ artist_id: artistId, artist_name: artistName }, { onConflict: 'artist_id' });
            if (error) throw error;
        }

        const now = new Date().toISOString();
        const { data, error } = await linkInboxDb
            .from('link_inbox')
            .update({ status: 'dismissed', dismissed_at: now, updated_at: now })
            .eq('artist_name', artistName)
            .eq('status', 'pending')
            .select('id');
        if (error) throw error;

        return NextResponse.json({
            muted: !!artistId,
            artist_id: artistId,
            dismissed: (data || []).length,
        });
    } catch (error: any) {
        console.error('Inbox mute failed:', error);
        return NextResponse.json({ error: error?.message || 'mute failed' }, { status: 500 });
    }
}
