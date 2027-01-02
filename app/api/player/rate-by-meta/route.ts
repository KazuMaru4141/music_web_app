import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import {
    supabase,
    saveLikedSong,
    updateAlbumScore,
    findSongForTrack,
    normalizeAlbumTitle,
    normalizeTrackTitle,
} from '@/lib/supabase';
import { buildSearchQuery, normalizeForAutoResolve } from '@/lib/link-inbox/parse';

// POST /api/player/rate-by-meta
// HubScreen (Android) star rating from MediaSession metadata, which
// carries no Spotify track id. The Android side queues requests and
// sends them FIFO; this route resolves the track, saves through the
// same saveLikedSong path as /api/player/like, and returns the
// previous values so the client can UNDO.
//
// Auth: X-Api-Key must match the HUB_API_KEY environment variable.
// Fail-closed: when the variable is unset the route answers 503 and
// saves nothing (the queue keeps the request and retries later).
//
// Body: { artist, title, album, duration_ms,
//         rating?: 0..6, excluded?: boolean,
//         track_id?: string, request_id?: string }
// - track_id (from now-playing?minimal=true) skips the search.
// - Without it, Spotify search results are filtered strictly
//   (normalized title + artist + album + duration within 2s) and the
//   rating is saved only when exactly one candidate remains.
//   Otherwise 409 { status: 'ambiguous', candidates } and nothing is
//   saved; the client parks it as 要確認 for manual handling.
// - rating 0 means back to unrated (UNDO). An existing row is set to
//   0, which the score calculation treats as unrated (no points, not
//   counted as rated). With no existing row and no excluded flag the
//   save is a no-op, so an UNDO never registers a fresh 0-rated song
//   or album.
// - excluded alone preserves the current rating and only flips the
//   interlude-exclusion flag, registering the song at rating 0 first
//   when it has no row yet so the flag is not lost.
//
// Responses the Android queue keys on:
//   200 { status: 'saved', prev_rating, prev_excluded, ... }
//   401 { status: 'unauthorized' }        stop, do not retry
//   409 { status: 'ambiguous', ... }      park as 要確認
//   422 { status: 'not_found', ... }      park as 要確認
//   503 { status: 'not_configured' }      retry later
//   other 5xx                             retry with backoff

const PLAYLIST_ID = process.env.SPOTIFY_LIKED_PLAYLIST_ID;
const DURATION_TOLERANCE_MS = 2000;

function checkApiKey(req: NextRequest): 'ok' | 'not_configured' | 'unauthorized' {
    const expected = process.env.HUB_API_KEY;
    if (!expected) return 'not_configured';
    const given = req.headers.get('x-api-key') || '';
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return 'unauthorized';
    return timingSafeEqual(a, b) ? 'ok' : 'unauthorized';
}

function candidateSummary(t: any) {
    return {
        id: t.id,
        title: t.name,
        artist: (t.artists || []).map((a: any) => a.name).join(', '),
        album: t.album?.name ?? null,
        album_id: t.album?.id ?? null,
        album_type: t.album?.album_type ?? null,
        release_date: t.album?.release_date ?? null,
        duration_ms: t.duration_ms ?? null,
        url: t.external_urls?.spotify ?? null,
    };
}

/** Artist comparison key: strict normalization, feat. markers dropped. */
function artistKey(name: string | null | undefined): string {
    return normalizeForAutoResolve(name)
        .split(' ')
        .filter((w) => w !== 'feat' && w !== 'ft' && w !== 'featuring')
        .join(' ');
}

function artistMatches(inputArtist: string, candidate: any): boolean {
    const input = artistKey(inputArtist);
    if (!input) return false;
    const names = (candidate.artists || []).map((a: any) => artistKey(a.name));
    // MediaSession may carry the primary artist only, or every artist
    // comma-joined; accept either shape, nothing looser.
    return names.includes(input) || names.join(' ') === input;
}

/**
 * Strict metadata filter over Spotify search results. Returns the
 * surviving candidates; the caller saves only when exactly one is
 * left. When several editions survive the loose album comparison
 * (Deluxe/remaster tails stripped), an exact album-name match (tails
 * kept) may still narrow it to one.
 */
function filterCandidates(
    items: any[],
    meta: { artist: string; title: string; album: string; durationMs: number | null }
): any[] {
    const titleKey = normalizeTrackTitle(meta.title);
    const albumKey = meta.album ? normalizeAlbumTitle(meta.album) : '';
    const strict = items.filter((t) => {
        if (!t?.id || normalizeTrackTitle(t.name || '') !== titleKey) return false;
        if (!artistMatches(meta.artist, t)) return false;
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
    return exactAlbum.length === 1 ? exactAlbum : strict;
}

async function fetchAlbumTracks(albumId: string): Promise<any[]> {
    // Same paging as /api/player/like; failure only means the other
    // album tracks are not registered alongside this rating.
    try {
        const first = await spotifyApi.getAlbumTracks(albumId, { limit: 50 });
        const items = [...first.body.items];
        while (items.length < first.body.total) {
            const next = await spotifyApi.getAlbumTracks(albumId, {
                limit: 50,
                offset: items.length,
            });
            if (next.body.items.length === 0) break;
            items.push(...next.body.items);
        }
        return items;
    } catch (e) {
        console.error('rate-by-meta: failed to fetch album tracks:', e);
        return [];
    }
}

export async function POST(req: NextRequest) {
    const auth = checkApiKey(req);
    if (auth === 'not_configured') {
        return NextResponse.json(
            { status: 'not_configured', error: 'HUB_API_KEY is not configured' },
            { status: 503 }
        );
    }
    if (auth !== 'ok') {
        return NextResponse.json(
            { status: 'unauthorized', error: 'Invalid API key' },
            { status: 401 }
        );
    }

    try {
        const body = await req.json().catch(() => null);
        if (!body || typeof body !== 'object') {
            return NextResponse.json({ status: 'bad_request', error: 'Invalid JSON' }, { status: 400 });
        }
        const artist = typeof body.artist === 'string' ? body.artist.trim() : '';
        const title = typeof body.title === 'string' ? body.title.trim() : '';
        const album = typeof body.album === 'string' ? body.album.trim() : '';
        const durationMs =
            typeof body.duration_ms === 'number' && Number.isFinite(body.duration_ms) && body.duration_ms > 0
                ? Math.round(body.duration_ms)
                : null;
        const trackId = typeof body.track_id === 'string' ? body.track_id.trim() : '';
        const requestId = typeof body.request_id === 'string' ? body.request_id : null;
        const hasRating = body.rating !== undefined;
        const hasExcluded = body.excluded !== undefined;
        const rating = hasRating ? body.rating : undefined;
        const excluded = hasExcluded ? body.excluded : undefined;

        if (hasRating && (!Number.isInteger(rating) || rating < 0 || rating > 6)) {
            return NextResponse.json(
                { status: 'bad_request', error: 'rating must be an integer 0..6' },
                { status: 400 }
            );
        }
        if (hasExcluded && typeof excluded !== 'boolean') {
            return NextResponse.json(
                { status: 'bad_request', error: 'excluded must be a boolean' },
                { status: 400 }
            );
        }
        if (!hasRating && !hasExcluded) {
            return NextResponse.json(
                { status: 'bad_request', error: 'rating or excluded is required' },
                { status: 400 }
            );
        }
        if (trackId && !/^[A-Za-z0-9]{10,}$/.test(trackId)) {
            return NextResponse.json(
                { status: 'bad_request', error: 'Invalid track_id' },
                { status: 400 }
            );
        }
        if (!trackId && (!artist || !title)) {
            return NextResponse.json(
                { status: 'bad_request', error: 'artist and title are required without track_id' },
                { status: 400 }
            );
        }

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            // Not a 401: the Android queue treats 401 as "API key
            // wrong, stop". A missing Spotify login is retryable.
            return NextResponse.json(
                { status: 'spotify_not_authenticated', error: 'Spotify is not authenticated' },
                { status: 502 }
            );
        }
        spotifyApi.setAccessToken(accessToken);

        // --- Resolve the Spotify track ---
        let track: any;
        if (trackId) {
            try {
                const res = await spotifyApi.getTrack(trackId);
                track = res.body;
            } catch (e: any) {
                if (e?.statusCode === 404) {
                    return NextResponse.json(
                        { status: 'not_found', request_id: requestId, candidates: [] },
                        { status: 422 }
                    );
                }
                throw e;
            }
        } else {
            const query = buildSearchQuery({ artist, title });
            const res = await spotifyApi.searchTracks(query, { limit: 20 });
            const items = res.body.tracks?.items || [];
            const matches = filterCandidates(items, { artist, title, album, durationMs });
            if (matches.length !== 1) {
                return NextResponse.json(
                    {
                        status: 'ambiguous',
                        reason: matches.length === 0 ? 'no_exact_match' : 'multiple_exact_matches',
                        request_id: requestId,
                        candidates: (matches.length > 0 ? matches : items.slice(0, 5)).map(candidateSummary),
                    },
                    { status: 409 }
                );
            }
            track = matches[0];
        }

        // --- Previous values (UNDO target), before any write ---
        const albumTracks = track.album?.id ? await fetchAlbumTracks(track.album.id) : [];
        const existing = await findSongForTrack(track, {
            trackTitles: albumTracks.length > 0 ? albumTracks.map((t: any) => t.name) : undefined,
        });
        const prevRating = existing?.rating ?? 0;
        const prevExcluded = existing?.excluded ?? false;

        // --- Save ---
        // rating 0 with no row and no excluded flag is a pure UNDO to
        // unrated: register nothing. Every other shape goes through
        // saveLikedSong; excluded-only saves the current rating back
        // unchanged so the row (and its album) exists for the flag.
        const isUndoToUnregistered = rating === 0 && !existing && !hasExcluded;
        let sheetStatus = 'noop';
        let albumScore: number | null = null;
        if (!isUndoToUnregistered) {
            const ratingToSave = hasRating ? rating : prevRating;
            const sheetResult: any = await saveLikedSong(track, ratingToSave, albumTracks);
            sheetStatus = sheetResult.status;
            albumScore = sheetResult.albumScore ?? null;
        }

        if (hasExcluded) {
            const targetId = existing?.id || track.id;
            const { data: updated, error } = await supabase
                .from('songs')
                .update({ excluded })
                .eq('id', targetId)
                .select('id');
            if (error) throw error;
            if (!updated || updated.length === 0) {
                throw new Error(`excluded update matched no song row (${targetId})`);
            }
            const albumIdForScore = existing?.canonicalAlbumId || track.album?.id;
            if (albumIdForScore) {
                albumScore = (await updateAlbumScore(albumIdForScore)) ?? albumScore;
            }
        }

        // Liked-playlist addition mirrors /api/player/like (new rows
        // only), except rating 0 / excluded-only saves never add.
        let spotifyResult = 'skipped';
        if (sheetStatus === 'added' && hasRating && rating > 0 && PLAYLIST_ID && track.uri) {
            try {
                await spotifyApi.addTracksToPlaylist(PLAYLIST_ID, [track.uri]);
                spotifyResult = 'added';
            } catch (e) {
                console.error('rate-by-meta: failed to add to Spotify playlist', e);
                spotifyResult = 'failed';
            }
        }

        return NextResponse.json({
            status: 'saved',
            request_id: requestId,
            track: {
                id: track.id,
                title: track.name,
                artist: (track.artists || []).map((a: any) => a.name).join(', '),
                album: track.album?.name ?? null,
                album_id: track.album?.id ?? null,
                duration_ms: track.duration_ms ?? null,
                url: track.external_urls?.spotify ?? null,
            },
            rating: hasRating ? rating : prevRating,
            excluded: hasExcluded ? excluded : prevExcluded,
            prev_rating: prevRating,
            prev_excluded: prevExcluded,
            album_score: albumScore,
            sheet: sheetStatus,
            spotify: spotifyResult,
        });
    } catch (error) {
        console.error('rate-by-meta API error:', error);
        return NextResponse.json(
            { status: 'error', error: 'Internal Server Error' },
            { status: 500 }
        );
    }
}
