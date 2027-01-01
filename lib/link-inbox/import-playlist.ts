// Pure helpers for playlist manual import (phase 1.5): extraction
// summary + confirm-time validation. No DB / Spotify calls, so the
// rules can be unit-tested as-is. Spec: inbox-unification/SPEC.md §5.4.

export const MAX_IMPORT_ALBUMS = 500;
export const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;

export interface ImportAlbumItem {
    spotify_id: string;
    title: string | null;
    artist_name: string | null;
    image_url: string | null;
    release_date: string | null;
    album_type: string;
    total_tracks: number | null;
}

export interface ExtractedPlaylist {
    tracksTotal: number;
    /** Distinct album-type albums, first-seen order, capped. */
    albums: ImportAlbumItem[];
    /** Distinct non-album releases (single / EP / compilation). */
    excludedNonAlbum: number;
    /** Albums dropped by the MAX_IMPORT_ALBUMS cap. */
    truncated: number;
}

/**
 * Fold playlist track items into distinct albums. Only
 * album_type === 'album' is importable; singles / EPs /
 * compilations are counted as excluded (distinct releases).
 */
export function extractAlbumsFromTracks(
    tracks: readonly any[],
    cap: number = MAX_IMPORT_ALBUMS
): ExtractedPlaylist {
    const albums = new Map<string, ImportAlbumItem>();
    const nonAlbum = new Set<string>();
    let tracksTotal = 0;
    for (const item of tracks) {
        const track = item?.track ?? item;
        const album = track?.album;
        if (!track?.id || !album?.id) continue;
        tracksTotal += 1;
        if (album.album_type !== 'album') {
            nonAlbum.add(album.id);
            continue;
        }
        if (!albums.has(album.id)) {
            albums.set(album.id, {
                spotify_id: album.id,
                title: album.name || null,
                artist_name:
                    (album.artists || []).map((a: any) => a.name).filter(Boolean).join(', ') ||
                    null,
                image_url: album.images?.[0]?.url || null,
                release_date: album.release_date || null,
                album_type: 'album',
                total_tracks: album.total_tracks ?? null,
            });
        }
    }
    const all = [...albums.values()];
    return {
        tracksTotal,
        albums: all.slice(0, cap),
        excludedNonAlbum: nonAlbum.size,
        truncated: Math.max(0, all.length - cap),
    };
}

export type ExistingRowState = 'new' | 'known' | 'tanked' | 'dismissed';

/** Classify an extracted album against an existing inbox row. */
export function classifyExisting(
    row: { status: string; archived_from?: string | null } | null | undefined
): ExistingRowState {
    if (!row) return 'new';
    const effective =
        row.status === 'archived'
            ? row.archived_from === 'tanked'
                ? 'tanked'
                : 'dismissed'
            : row.status;
    if (effective === 'tanked') return 'tanked';
    if (effective === 'dismissed') return 'dismissed';
    return 'known';
}

function cleanStr(value: unknown, max: number): string | null {
    return typeof value === 'string' && value.trim()
        ? value.trim().slice(0, max)
        : null;
}

/**
 * Validate the album array the client sends back at confirm time
 * (preview response round-trip, no second Spotify fetch). The
 * origin kind is NOT taken from the client: the route fixes it to
 * playlist_manual so routing cannot be spoofed.
 */
export function validateImportConfirm(body: any):
    | { playlistId: string; playlistName: string; items: ImportAlbumItem[] }
    | { error: string } {
    const playlistId = cleanStr(body?.playlist_id, 64);
    if (!playlistId || !SPOTIFY_ID_RE.test(playlistId)) {
        return { error: 'invalid playlist_id' };
    }
    const playlistName = cleanStr(body?.playlist_name, 200) || 'プレイリスト';
    const rawItems = Array.isArray(body?.items) ? body.items : null;
    if (!rawItems || rawItems.length === 0 || rawItems.length > MAX_IMPORT_ALBUMS) {
        return { error: `items must be an array of 1-${MAX_IMPORT_ALBUMS}` };
    }
    const seen = new Set<string>();
    const items: ImportAlbumItem[] = [];
    for (const raw of rawItems) {
        if (!raw || typeof raw !== 'object') return { error: 'item must be an object' };
        const spotifyId = cleanStr(raw.spotify_id, 64);
        if (!spotifyId || !SPOTIFY_ID_RE.test(spotifyId)) {
            return { error: 'invalid spotify_id' };
        }
        if (seen.has(spotifyId)) continue;
        seen.add(spotifyId);
        const imageUrl = cleanStr(raw.image_url, 1000);
        items.push({
            spotify_id: spotifyId,
            title: cleanStr(raw.title, 500),
            artist_name: cleanStr(raw.artist_name, 500),
            image_url: imageUrl && /^https:\/\//.test(imageUrl) ? imageUrl : null,
            release_date: cleanStr(raw.release_date, 32),
            album_type: 'album',
            total_tracks:
                typeof raw.total_tracks === 'number' && raw.total_tracks >= 0
                    ? Math.floor(raw.total_tracks)
                    : null,
        });
    }
    if (items.length === 0) return { error: 'no valid items' };
    return { playlistId, playlistName, items };
}
