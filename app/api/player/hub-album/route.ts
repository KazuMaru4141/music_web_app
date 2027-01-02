import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { getAlbumDisplayRatings } from '@/lib/supabase';

// GET /api/player/hub-album?album_id=...&artist_id=...&artist=...
// HubScreen (Android) album track sheet: track list with the stored
// per-track ratings / excluded flags and the album score. Read-only:
// unlike the full now-playing route this never auto-registers the
// default ★3. Auth: X-Api-Key must match HUB_API_KEY (fail-closed,
// same as rate-by-meta). Queue / Tank adds from the sheet go through
// the existing /api/player/queue and /api/album-tank routes.

export const dynamic = 'force-dynamic';

function checkApiKey(req: NextRequest): 'ok' | 'not_configured' | 'unauthorized' {
    const expected = process.env.HUB_API_KEY;
    if (!expected) return 'not_configured';
    const given = req.headers.get('x-api-key') || '';
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return 'unauthorized';
    return timingSafeEqual(a, b) ? 'ok' : 'unauthorized';
}

export async function GET(req: NextRequest) {
    const auth = checkApiKey(req);
    if (auth === 'not_configured') {
        return NextResponse.json(
            { status: 'not_configured', error: 'HUB_API_KEY is not configured' },
            { status: 503 }
        );
    }
    if (auth !== 'ok') {
        return NextResponse.json({ status: 'unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const albumId = searchParams.get('album_id') || '';
    if (!albumId) {
        return NextResponse.json({ error: 'album_id is required' }, { status: 400 });
    }
    const artistId = searchParams.get('artist_id') || null;
    const artistName = searchParams.get('artist') || null;

    const accessToken = await getValidAccessToken().catch(() => null);
    if (!accessToken) {
        return NextResponse.json({ error: 'Not authenticated' }, { status: 502 });
    }
    spotifyApi.setAccessToken(accessToken);

    try {
        const album = await spotifyApi.getAlbum(albumId);
        const items = [...album.body.tracks.items];
        while (items.length < album.body.tracks.total) {
            const next = await spotifyApi.getAlbumTracks(albumId, {
                limit: 50,
                offset: items.length,
            });
            if (next.body.items.length === 0) break;
            items.push(...next.body.items);
        }

        const display = await getAlbumDisplayRatings(
            albumId,
            artistId || album.body.artists[0]?.id || null,
            album.body.name,
            items.map((t) => ({ id: t.id, name: t.name })),
            {
                totalTracks: album.body.total_tracks,
                releaseDate: album.body.release_date,
                artistName: artistName || album.body.artists[0]?.name || null,
            }
        ).catch(() => ({
            ratings: {} as Record<string, number>,
            excluded: {} as Record<string, boolean>,
            score: null as number | null,
        }));

        return NextResponse.json({
            album: {
                id: album.body.id,
                name: album.body.name,
                artist: album.body.artists[0]?.name || artistName || '',
                image: album.body.images[0]?.url || null,
                score: display.score,
                total_tracks: album.body.total_tracks,
            },
            tracks: items.map((t) => ({
                id: t.id,
                name: t.name,
                track_number: t.track_number,
                disc_number: t.disc_number,
                duration_ms: t.duration_ms,
                rating: display.ratings[t.id] || 0,
                excluded: !!display.excluded[t.id],
            })),
        });
    } catch (e: any) {
        return NextResponse.json(
            { error: e?.body?.error?.message || e?.message || 'hub-album failed' },
            { status: 502 }
        );
    }
}
