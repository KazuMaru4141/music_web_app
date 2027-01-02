import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import {
    getAlbumDisplayRatings,
    normalizeAlbumTitle,
    normalizeTrackTitle,
} from '@/lib/supabase';
import { buildSearchQuery, normalizeForAutoResolve } from '@/lib/link-inbox/parse';

// GET /api/player/hub-album?album_id=...&artist_id=...&artist=...
// or  ?artist=...&title=...&album=...&duration_ms=...  (history tracks:
// the album is resolved from MediaSession metadata with the same
// strict filter as rate-by-meta; display-only, so when several
// editions survive, an exact album-name match wins, else the first)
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
    let albumId = searchParams.get('album_id') || '';
    const artistId = searchParams.get('artist_id') || null;
    const artistName = searchParams.get('artist') || null;
    const metaTitle = searchParams.get('title') || '';
    const metaAlbum = searchParams.get('album') || '';
    const metaDuration = Number(searchParams.get('duration_ms')) || null;
    if (!albumId && (!artistName || !metaTitle)) {
        return NextResponse.json(
            { error: 'album_id, or artist + title, is required' },
            { status: 400 }
        );
    }

    const accessToken = await getValidAccessToken().catch(() => null);
    if (!accessToken) {
        return NextResponse.json({ error: 'Not authenticated' }, { status: 502 });
    }
    spotifyApi.setAccessToken(accessToken);

    try {
        if (!albumId) {
            const query = buildSearchQuery({ artist: artistName!, title: metaTitle });
            const res = await spotifyApi.searchTracks(query, { limit: 20 });
            const items = res.body.tracks?.items || [];
            const matches = filterCandidates(items, {
                artist: artistName!,
                title: metaTitle,
                album: metaAlbum,
                durationMs: metaDuration,
            });
            if (matches.length === 0) {
                return NextResponse.json(
                    { status: 'not_found', error: 'アルバムを特定できなかった' },
                    { status: 404 }
                );
            }
            albumId = matches[0].album.id;
        }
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

// Strict metadata filter, mirroring rate-by-meta (kept local so the
// rating route stays untouched). Unlike rating, display may proceed
// with several surviving editions: exact album name first, else the
// first survivor; getAlbumDisplayRatings resolves the canonical
// edition for ratings either way.
const DURATION_TOLERANCE_MS = 2000;

function artistKey(name: string | null | undefined): string {
    return normalizeForAutoResolve(name)
        .split(' ')
        .filter((w) => w !== 'feat' && w !== 'ft' && w !== 'featuring')
        .join(' ');
}

function filterCandidates(
    items: any[],
    meta: { artist: string; title: string; album: string; durationMs: number | null }
): any[] {
    const titleKey = normalizeTrackTitle(meta.title);
    const albumKey = meta.album ? normalizeAlbumTitle(meta.album) : '';
    const input = artistKey(meta.artist);
    const strict = items.filter((t) => {
        if (!t?.id || !t.album?.id) return false;
        if (normalizeTrackTitle(t.name || '') !== titleKey) return false;
        const names = (t.artists || []).map((a: any) => artistKey(a.name));
        if (!names.includes(input) && names.join(' ') !== input) return false;
        if (albumKey && normalizeAlbumTitle(t.album?.name || '') !== albumKey) return false;
        if (
            meta.durationMs !== null &&
            typeof t.duration_ms === 'number' &&
            Math.abs(t.duration_ms - meta.durationMs) > DURATION_TOLERANCE_MS
        ) {
            return false;
        }
        return true;
    });
    if (strict.length <= 1 || !meta.album) return strict;
    const exactAlbum = strict.filter(
        (t) => normalizeForAutoResolve(t.album?.name) === normalizeForAutoResolve(meta.album)
    );
    return exactAlbum.length > 0 ? exactAlbum : strict;
}
