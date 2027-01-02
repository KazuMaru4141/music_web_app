import { createClient } from '@supabase/supabase-js';

const supabaseUrl = process.env.SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseKey);

/**
 * Normalize a Spotify release_date to a full YYYY-MM-DD date (or null).
 * Spotify returns partial dates depending on release_date_precision:
 * "1997" (year) or "1997-06" (month), which Postgres date columns reject.
 */
function normalizeReleaseDate(value: string | null | undefined): string | null {
    if (!value) return null;
    const v = value.trim();
    let full: string | null = null;
    if (/^\d{4}$/.test(v)) full = `${v}-01-01`;
    else if (/^\d{4}-\d{2}$/.test(v)) full = `${v}-01`;
    else if (/^\d{4}-\d{2}-\d{2}$/.test(v)) full = v;
    if (!full) return null;
    const [y, m, d] = full.split('-').map(Number);
    if (y < 1900 || y > 2100) return null;
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    return full;
}

const ALBUM_TAIL_KEYWORDS = [
    'remaster', 'remastered', 'live', 'version', 'edit', 'mix',
    'acoustic', 'demo', 'bonus', 'radio', 'single', 'mono', 'stereo',
    'deluxe',
];

/**
 * Normalize an album / song title for edition matching.
 * Same rules as the duplicate-album merge script: strip accents,
 * bracketed suffixes and " - ...(remaster/deluxe/...)" tails, then
 * keep only letters and numbers.
 */
export function normalizeAlbumTitle(text: string | null | undefined): string {
    if (!text) return '';
    // Fold accents only for Latin-range characters (same as the merge
    // script). Decomposing everything would also split Japanese kana
    // into base + combining dakuten, which the filter below would eat.
    let folded = '';
    for (const ch of String(text)) {
        if ((ch.codePointAt(0) ?? 0) < 0x250) {
            folded += ch.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
        } else {
            folded += ch;
        }
    }
    let t = folded.toLowerCase();
    t = t.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
    const dash = t.indexOf(' - ');
    if (dash >= 0) {
        const tail = t.slice(dash + 3);
        if (ALBUM_TAIL_KEYWORDS.some(k => tail.includes(k))) {
            t = t.slice(0, dash);
        }
    }
    t = t.replace(/[^\p{L}\p{N}]+/gu, ' ');
    return t.replace(/\s+/g, ' ').trim();
}


/**
 * Track identity key: like normalizeAlbumTitle, but bracketed version
 * tags (Acoustic / Demo / Remix ...) are kept, so "Careful Now" and
 * "Careful Now (Acoustic Version)" are different songs. Remaster-type
 * tags are dropped so edition twins still match.
 */
export function normalizeTrackTitle(text: string | null | undefined): string {
    if (!text) return '';
    const base = normalizeAlbumTitle(text);
    const tags: string[] = [];
    for (const m of String(text).matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g)) {
        const tag = normalizeAlbumTitle(m[1] || m[2] || '');
        if (tag && !/remaster|deluxe|explicit|clean/.test(tag)) tags.push(tag);
    }
    // Dash tails carry version tags too ("Grace Kelly - Acoustic"):
    // keep them so the acoustic take is not the standard track.
    // Remaster/deluxe tails stay dropped, matching the bracket rule.
    const dash = String(text).toLowerCase().indexOf(' - ');
    if (dash >= 0) {
        const tail = normalizeAlbumTitle(String(text).slice(dash + 3));
        if (tail && /acoustic|demo|remix|live|version|edit|mix|bonus|radio|single|mono|stereo|instrumental|karaoke/.test(tail)
            && !/remaster|deluxe|explicit|clean/.test(tail)) {
            tags.push(tail);
        }
    }
    return tags.length ? `${base}|${tags.join('|')}` : base;
}

/**
 * Edition redirect (duplicate-album prevention).
 *
 * If albumId itself is not registered yet, but the same artist already
 * has an album whose normalized title matches, decide whether it is
 * the same work released under a different Spotify album id:
 *  - When the incoming tracklist is known, require >= 60% title
 *    overlap with the candidate album's stored songs (same guard as
 *    the merge script; keeps same-title different works apart, e.g.
 *    self-titled albums with disjoint tracklists).
 *  - Otherwise fall back to metadata: total_tracks and release year
 *    must agree when both sides are known.
 * Returns the album id everything should be filed under.
 */
export async function resolveAlbumId(
    albumId: string,
    artistId: string | null | undefined,
    title: string | null | undefined,
    opts?: {
        totalTracks?: number | null;
        releaseDate?: string | null;
        trackTitles?: (string | null | undefined)[];
        artistName?: string | null;
    }
): Promise<string> {
    if (!albumId) return albumId;

    const { data: byId } = await supabase
        .from('albums')
        .select('id')
        .eq('id', albumId)
        .single();
    if (byId) return albumId;

    if (!title) return albumId;
    const key = normalizeAlbumTitle(title);
    if (!key) return albumId;

    // Candidate artist ids: the given id plus every artist row carrying
    // the same name. Spotify has duplicate artist pages for one act, and
    // some save paths only carry the artist name (the app's flattened
    // track objects), so a single id is not enough to find the work.
    const artistIds = new Set<string>();
    if (artistId) artistIds.add(artistId);
    if (opts?.artistName) {
        const { data: sameName } = await supabase
            .from('artists')
            .select('id')
            .eq('name', opts.artistName);
        (sameName || []).forEach(a => artistIds.add(a.id));
    }
    const { data: candidates } = artistIds.size > 0
        ? await supabase
            .from('albums')
            .select('id, title, total_tracks, release_date, is_featured, score')
            .in('artist_id', Array.from(artistIds))
        : { data: [] as any[] };

    let matches = (candidates || []).filter(
        a => a.id !== albumId && normalizeAlbumTitle(a.title || '') === key
    );
    if (matches.length === 0) {
        // Catalog-glitch fallback: Spotify sometimes credits an edition
        // to a wrong artist page (e.g. Copeland's "In Motion" credited
        // to an artist literally named "In Motion"), so the artist-scoped
        // search cannot see the canonical album. Search by exact title
        // across all artists; the overlap/metadata guards below still
        // decide whether a candidate is really the same work.
        const { data: byTitle } = await supabase
            .from('albums')
            .select('id, title, total_tracks, release_date, is_featured, score')
            .ilike('title', title.replace(/[%_\\]/g, '\\$&'));
        matches = (byTitle || []).filter(
            a => a.id !== albumId && normalizeAlbumTitle(a.title || '') === key
        );
        if (matches.length === 0) return albumId;
    }

    // Prefer the featured copy, then the higher scored one.
    matches.sort(
        (a, b) =>
            Number(b.is_featured === true) - Number(a.is_featured === true) ||
            (b.score || 0) - (a.score || 0)
    );

    const incomingTitles = (opts?.trackTitles || [])
        .map(t => normalizeTrackTitle(t))
        .filter(Boolean);

    for (const cand of matches) {
        if (incomingTitles.length > 0) {
            const { data: candSongs } = await supabase
                .from('songs')
                .select('title')
                .eq('album_id', cand.id);
            const candTitles = new Set(
                (candSongs || []).map(s => normalizeTrackTitle(s.title || '')).filter(Boolean)
            );
            if (candTitles.size > 0) {
                const incomingSet = new Set(incomingTitles);
                const shared = [...incomingSet].filter(t => candTitles.has(t)).length;
                const overlap = shared / Math.max(incomingSet.size, candTitles.size);
                if (overlap >= 0.6) return cand.id;
                // Subset path: when only a few titles are known (e.g. a
                // rating save carrying just the current track), overlap
                // can never reach 0.6. If every known title is contained
                // in the candidate and the metadata agrees, accept it.
                const smaller = Math.min(incomingSet.size, candTitles.size);
                const tracksOk =
                    !opts?.totalTracks || !cand.total_tracks || opts.totalTracks === cand.total_tracks;
                const yearOk =
                    !opts?.releaseDate ||
                    !cand.release_date ||
                    String(opts.releaseDate).slice(0, 4) === String(cand.release_date).slice(0, 4);
                if (shared === smaller && tracksOk && yearOk) return cand.id;
                continue;
            }
        }
        const tracksOk =
            !opts?.totalTracks || !cand.total_tracks || opts.totalTracks === cand.total_tracks;
        const yearOk =
            !opts?.releaseDate ||
            !cand.release_date ||
            String(opts.releaseDate).slice(0, 4) === String(cand.release_date).slice(0, 4);
        if (tracksOk && yearOk) return cand.id;
    }
    return albumId;
}

/**
 * Save or update a liked song in the songs table
 * Also saves all album tracks if provided
 */
/**
 * Remove unrated duplicate rows of the same song inside one album
 * (same normalized title, rating 0, not excluded) once a rated row
 * exists. Edition merges can leave a rating-0 row for the playing
 * edition next to the rated canonical twin; left alone it shadows
 * the rating in id-first lookups and can double-count in scoring
 * if it later gets rated too. Best-effort: never fail the save.
 */
async function cleanupDuplicateSongRows(
    albumId: string,
    title: string,
    keepId: string
) {
    try {
        const key = normalizeTrackTitle(title || '');
        if (!albumId || !key) return;
        const { data: rows } = await supabase
            .from('songs')
            .select('id, title, rating, excluded')
            .eq('album_id', albumId);
        const dupIds = (rows || [])
            .filter((r: any) =>
                r.id !== keepId &&
                !r.excluded &&
                (r.rating || 0) === 0 &&
                normalizeTrackTitle(r.title || '') === key)
            .map((r: any) => r.id);
        if (dupIds.length > 0) {
            await supabase.from('songs').delete().in('id', dupIds);
        }
    } catch (e) {
        console.error('Duplicate song cleanup failed:', e);
    }
}

export async function saveLikedSong(
    track: any,
    rating: number,
    albumTracks?: any[],
    opts?: { autoDefault?: boolean }
) {
    rating = Math.max(0, Math.min(6, Math.round(rating) || 0));
    const now = new Date().toISOString();
    const albumData = typeof track.album === 'object' ? track.album : null;
    const albumId = track.album_id || albumData?.id || '';

    // Check if track already exists
    const { data: existing } = await supabase
        .from('songs')
        .select('id, album_id, rating')
        .eq('id', track.id)
        .single();

    if (existing) {
        // Auto-register default must never overwrite a real rating.
        if (opts?.autoDefault && (existing.rating || 0) > 0) {
            return { status: 'kept', rating: existing.rating };
        }
        // Update rating
        const { error } = await supabase
            .from('songs')
            .update({ rating, saved_at: now })
            .eq('id', track.id);

        if (error) throw error;

        // Use the album the song is actually stored under; the incoming
        // album id may belong to a different edition of the same work.
        const storedAlbumId = existing.album_id || albumId;

        // Save album tracks if provided (even on update)
        if (albumTracks && albumTracks.length > 0 && storedAlbumId) {
            const { data: canonSongs } = await supabase
                .from('songs').select('title').eq('album_id', storedAlbumId);
            const canonTitleSet = new Set(
                (canonSongs || []).map((x: any) => normalizeTrackTitle(x.title || '')).filter(Boolean)
            );
            await saveAlbumTracksByTitle(albumTracks, storedAlbumId, canonTitleSet);
        }

        if (rating > 0 && storedAlbumId) {
            await cleanupDuplicateSongRows(storedAlbumId, track.name, track.id);
        }

        // Update album score
        const albumScore = storedAlbumId ? await updateAlbumScore(storedAlbumId) : null;

        return { status: 'updated', albumScore };
    } else {
        // NEW SONG CASE

        // 0. Edition redirect: if this album id is unknown but the same
        //    work is already registered under another edition's id,
        //    file everything under the existing album instead of
        //    creating a duplicate album row.
        const albumName = albumData?.name || track.album;
        // Accept both Spotify's nested shape and the app's flattened
        // track objects (flat artist_id / artist / release_date fields),
        // which the rating (like) path passes. Prefer the track's artist
        // over the album's: Spotify sometimes credits an edition to a
        // wrong artist page at album level (Copeland's "In Motion"
        // credited to an artist named "In Motion") while the track
        // artist stays correct.
        const artistId =
            track.artists?.[0]?.id || track.artist_id || albumData?.artists?.[0]?.id || null;
        const artistName =
            track.artists?.[0]?.name || track.artist || albumData?.artists?.[0]?.name || null;
        const resolvedAlbumId = albumId
            ? await resolveAlbumId(albumId, artistId, albumName, {
                  totalTracks: albumData?.total_tracks ?? null,
                  releaseDate: albumData?.release_date ?? track.release_date ?? null,
                  trackTitles:
                      albumTracks && albumTracks.length > 0
                          ? albumTracks.map((t: any) => t.name)
                          : [track.name],
                  artistName,
              })
            : albumId;
        const redirected = resolvedAlbumId !== albumId;

        let canonTitleSet: Set<string> | null = null;
        if (redirected) {
            const { data: canonSongs } = await supabase
                .from('songs')
                .select('id, title, rating, excluded')
                .eq('album_id', resolvedAlbumId);
            canonTitleSet = new Set(
                (canonSongs || []).map(s => normalizeTrackTitle(s.title || '')).filter(Boolean)
            );
            // The canonical album may already hold this song under the
            // other edition's track id: update that row, do not add a
            // second copy of the song.
            const trackKey = normalizeTrackTitle(track.name || '');
            const twin = trackKey
                ? (canonSongs || []).find(s => normalizeTrackTitle(s.title || '') === trackKey)
                : undefined;
            if (twin) {
                // Auto-register default (★3 on first play) must not
                // downgrade the canonical rating: the playing edition's
                // track id misses the songs lookup, so without this guard
                // every first play of a merged edition overwrote ★5s.
                if (opts?.autoDefault && (twin.rating || 0) > 0) {
                    return { status: 'kept', rating: twin.rating };
                }
                const { error } = await supabase
                    .from('songs')
                    .update({ rating, saved_at: now })
                    .eq('id', twin.id);
                if (error) throw error;

                if (albumTracks && albumTracks.length > 0) {
                    await saveAlbumTracksByTitle(albumTracks, resolvedAlbumId, canonTitleSet);
                }
                if (rating > 0) {
                    await cleanupDuplicateSongRows(resolvedAlbumId, track.name, twin.id);
                }
                const albumScore = await updateAlbumScore(resolvedAlbumId);
                return { status: 'updated', albumScore };
            }
        }

        // 1. First, ensure Album (and Artist) exists to satisfy Foreign Key constraints
        //    (skipped when redirected: the canonical album already exists)
        if (!redirected) {
            if (albumData && albumData.id) {
                await saveAlbumFromTrack(albumData, track);
            } else if (albumId) {
                await saveMinimalAlbum(albumId, albumName, track);
            }
        }

        // 2. Insert new song
        const spotifyUrl = track.url || track.external_urls?.spotify || '';

        const { error } = await supabase
            .from('songs')
            .insert({
                id: track.id,
                album_id: resolvedAlbumId,
                title: track.name,
                url: spotifyUrl,
                rating,
                saved_at: now,
                created_at: now,
            });

        if (error) throw error;
        if (canonTitleSet) {
            const k = normalizeTrackTitle(track.name || '');
            if (k) canonTitleSet.add(k);
        }

        // 3. Save all other album tracks if provided
        if (albumTracks && albumTracks.length > 0 && resolvedAlbumId) {
            let titleSet = canonTitleSet;
            if (!titleSet) {
                const { data: existingSongs } = await supabase
                    .from('songs').select('title').eq('album_id', resolvedAlbumId);
                titleSet = new Set(
                    (existingSongs || []).map((x: any) => normalizeTrackTitle(x.title || '')).filter(Boolean)
                );
            }
            await saveAlbumTracksByTitle(albumTracks, resolvedAlbumId, titleSet);
        }

        if (rating > 0 && resolvedAlbumId) {
            await cleanupDuplicateSongRows(resolvedAlbumId, track.name, track.id);
        }

        // 4. Update album score
        const albumScore = resolvedAlbumId ? await updateAlbumScore(resolvedAlbumId) : null;

        return { status: 'added', albumScore };
    }
}

/**
 * Like saveAlbumTracks, but also skips tracks whose normalized title
 * already exists in the album. Used on the edition-redirect path,
 * where the incoming track ids belong to a different edition and the
 * id-based check alone would duplicate every song by title.
 */
async function saveAlbumTracksByTitle(
    albumTracks: any[],
    albumId: string,
    existingTitles: Set<string>
) {
    const now = new Date().toISOString();

    for (const t of albumTracks) {
        const key = normalizeTrackTitle(t.name || '');
        if (key && existingTitles.has(key)) continue;

        // Check if track already exists
        const { data: existing } = await supabase
            .from('songs')
            .select('id')
            .eq('id', t.id)
            .single();

        if (!existing) {
            // Insert with rating = 0
            await supabase
                .from('songs')
                .insert({
                    id: t.id,
                    album_id: albumId,
                    title: t.name,
                    url: t.external_urls?.spotify || `https://open.spotify.com/track/${t.id}`,
                    rating: 0,
                    saved_at: now,
                    created_at: now,
                });
            if (key) existingTitles.add(key);
        }
    }
}


/**
 * Calculate and update album score based on track ratings
 */
export async function updateAlbumScore(albumId: string): Promise<number | null> {
    const { data: album, error: albumError } = await supabase
        .from('albums')
        .select('total_tracks')
        .eq('id', albumId)
        .single();
    if (albumError || !album) {
        if (albumError) console.error('Album score: album fetch error:', albumError);
        return null;
    }

    const { data: tracks, error: tracksError } = await supabase
        .from('songs')
        .select('rating, excluded')
        .eq('album_id', albumId);
    if (tracksError || !tracks) {
        // Never overwrite a good score with 0 on a transient fetch failure
        console.error('Album score: songs fetch error:', tracksError);
        return null;
    }

    const trackPoints: Record<number, number> = { 1: 0, 2: 10, 3: 60, 4: 80, 5: 100, 6: 120 };
    const included = tracks.filter(t => !t.excluded);
    const excludedCount = tracks.length - included.length;
    let totalPoints = 0;
    included.forEach(t => {
        totalPoints += trackPoints[t.rating] || 0;
    });
    // Denominator per spec: max(total_tracks - excluded, rated count).
    // Registered-but-unrated songs (e.g. bonus tracks merged in from
    // another edition when rating) must not drag the score down.
    const ratedCount = included.filter(t => (t.rating || 0) > 0).length;
    const denominator = Math.max((album.total_tracks || 0) - excludedCount, ratedCount);
    if (denominator <= 0) return null;
    const score = Math.round((totalPoints * 100) / denominator) / 100;

    const { error } = await supabase
        .from('albums')
        .update({ score, saved_at: new Date().toISOString() })
        .eq('id', albumId);

    if (error) {
        console.error('Album score update error:', error);
        return null;
    }
    return score;
}

/**
 * Save album info extracted from a track object
 */
async function saveAlbumFromTrack(album: any, track: any) {
    const now = new Date().toISOString();
    // Prefer the track's artist: album-level attribution can point at a
    // wrong artist page (see resolveAlbumId fallback comment).
    const artist = track.artists?.[0] || album.artists?.[0];


    // Check if album already exists (keep is_featured: the upsert below
    // runs on the rating / auto-register path and must not clear a heart
    // that was set through saveAlbum)
    const { data: existing } = await supabase
        .from('albums')
        .select('id, is_featured')
        .eq('id', album.id)
        .single();

    // Upsert artist first (if exists)
    if (artist) {
        const artistData: any = {
            id: artist.id,
            name: artist.name,
            url: artist.external_urls?.spotify || '',
            created_at: now,
        };

        const { error: artistError } = await supabase
            .from('artists')
            .upsert(artistData, { onConflict: 'id', ignoreDuplicates: true });

        if (artistError) console.error('Artist upsert error:', artistError);
    }

    // Build album data - only include created_at for new records
    const albumData: any = {
        id: album.id,
        artist_id: artist?.id || null,
        title: album.name,
        image_url: album.images?.[0]?.url || null,
        url: album.external_urls?.spotify || '',
        release_date: normalizeReleaseDate(album.release_date),
        genre: null,
        type: album.album_type || album.type || null,
        total_tracks: album.total_tracks || null,
        album_popularity: album.popularity || null,
        is_featured: existing?.is_featured === true,
        saved_at: now,
    };

    if (!existing) {
        albumData.created_at = now;
    } else {
        // Preserve existing values when caller data is incomplete
        for (const k of Object.keys(albumData)) {
            if (albumData[k] === null || albumData[k] === '') delete albumData[k];
        }
        delete albumData.id;
        // Never touch the heart flag on the rating path: a concurrent
        // saveAlbum toggle must not be reverted by a stale read here
        delete albumData.is_featured;
    }

    const { error } = existing
        ? await supabase.from('albums').update(albumData).eq('id', album.id)
        : await supabase.from('albums').insert(albumData);

    if (error) console.error('Album upsert error:', error);
}

/**
 * Save minimal album info when only flattened track data is available
 */
async function saveMinimalAlbum(albumId: string, albumName: string, track: any) {
    const now = new Date().toISOString();

    // Check if album exists
    const { data: existing } = await supabase
        .from('albums')
        .select('id')
        .eq('id', albumId)
        .single();

    if (!existing) {
        const artist = track.artists?.[0];
        const artistName = track.artist || artist?.name;
        const artistId = artist?.id || track.artist_id;

        // Upsert artist if we have the info
        if (artistId && artistName) {
            const { error: artistError } = await supabase
                .from('artists')
                .upsert({
                    id: artistId,
                    name: artistName,
                    url: artist?.external_urls?.spotify || '',
                    created_at: now,
                }, { onConflict: 'id', ignoreDuplicates: true });

            if (artistError) console.error('Artist upsert error:', artistError);
        }

        // Insert album with available info
        const { error } = await supabase
            .from('albums')
            .insert({
                id: albumId,
                artist_id: artistId || null,
                title: albumName,
                image_url: track.image || null,
                url: `https://open.spotify.com/album/${albumId}`,
                release_date: normalizeReleaseDate(track.release_date),
                genre: null,
                // Keep the type when the caller knows it (the app's flat
                // track objects carry album_type); a null type makes the
                // album invisible to the merge script's album grouping.
                type: track.album_type || null,
                total_tracks: null,
                album_popularity: null,
                is_featured: false,
                saved_at: now,
                created_at: now,
            });

        if (error) console.error('Minimal album insert error:', error);
    }
}

/**
 * Record a heart/unheart event in heart_events (history for the
 * "recently featured albums" playlist, which selects by event date
 * instead of release date). albumId must be the albums.id that carries
 * the is_featured flag (the canonical id when the edition redirect
 * fires). Failures are logged only: event recording must never break
 * the heart toggle itself.
 */
async function recordHeartEvent(albumId: string, isFeatured: boolean) {
    try {
        const { error } = await supabase
            .from('heart_events')
            .insert({ album_id: albumId, action: isFeatured ? 'hearted' : 'unhearted' });
        if (error) console.error('heart_events insert error:', error);
    } catch (e) {
        console.error('heart_events insert error:', e);
    }
}

/**
 * Toggle album featured status (heart button clicked)
 */
export async function saveAlbum(album: any) {
    const now = new Date().toISOString();
    const artist = album.artists?.[0];

    // Check current album status
    const { data: existing } = await supabase
        .from('albums')
        .select('is_featured')
        .eq('id', album.id)
        .single();

    const newFeaturedStatus = existing ? !existing.is_featured : true;

    // Edition redirect: if this Spotify album id is not registered yet but
    // the same work already exists under another edition's id, toggle the
    // canonical album's heart instead of creating a duplicate row.
    if (!existing) {
        const resolvedId = await resolveAlbumId(album.id, artist?.id, album.name, {
            totalTracks: album.total_tracks,
            releaseDate: album.release_date,
            trackTitles: album.tracks?.items?.map((t: any) => t.name),
            artistName: artist?.name,
        }).catch(() => album.id);

        if (resolvedId !== album.id) {
            const { data: canonical } = await supabase
                .from('albums')
                .select('is_featured')
                .eq('id', resolvedId)
                .single();

            const toggled = !(canonical?.is_featured === true);
            const { error: updError } = await supabase
                .from('albums')
                .update({ is_featured: toggled, saved_at: now })
                .eq('id', resolvedId);

            if (updError) throw updError;
            await recordHeartEvent(resolvedId, toggled);
            return { status: toggled ? 'featured' : 'unfeatured', is_featured: toggled };
        }
    }

    if (existing) {
        const { error } = await supabase
            .from('albums')
            .update({ is_featured: newFeaturedStatus, saved_at: now })
            .eq('id', album.id);
        if (error) throw error;
        await recordHeartEvent(album.id, newFeaturedStatus);
        return { status: newFeaturedStatus ? 'featured' : 'unfeatured', is_featured: newFeaturedStatus };
    }

    // Upsert artist first (if exists)
    if (artist) {
        const artistData: any = {
            id: artist.id,
            name: artist.name,
            url: artist.external_urls?.spotify || '',
            created_at: now,
        };

        const { error: artistError } = await supabase
            .from('artists')
            .upsert(artistData, { onConflict: 'id', ignoreDuplicates: true });

        if (artistError) console.error('Artist upsert error:', artistError);
    }

    // Build album data - only include created_at for new records
    const albumData: any = {
        id: album.id,
        artist_id: artist?.id || null,
        title: album.name,
        image_url: album.images?.[0]?.url || null,
        url: album.external_urls?.spotify || '',
        release_date: normalizeReleaseDate(album.release_date),
        genre: (album.genres || []).join(', ') || null,
        type: album.album_type || album.type || null,
        total_tracks: album.total_tracks || null,
        album_popularity: album.popularity || null,
        is_featured: newFeaturedStatus,
        saved_at: now,
        created_at: now,
    };

    const { data, error } = await supabase
        .from('albums')
        .upsert(albumData, { onConflict: 'id' })
        .select();

    if (error) throw error;
    await recordHeartEvent(album.id, newFeaturedStatus);
    return { status: newFeaturedStatus ? 'featured' : 'unfeatured', is_featured: newFeaturedStatus };
}

export interface StoredSongForTrack {
    id: string;
    album_id: string | null;
    rating: number;
    excluded: boolean;
    /** Album id everything for this track should be filed under. */
    canonicalAlbumId: string;
}

/**
 * Find the stored song row for a Spotify track, if any.
 *
 * The row may live under another edition's track/album id (merged
 * editions keep whichever track id won), so after an id miss this
 * resolves the canonical album and matches by normalized title within
 * it — the same lookup saveLikedSong and /api/song-excluded perform.
 * Callers that are about to save through saveLikedSong should pass the
 * same album track titles they will hand it, so the edition resolution
 * here lands on the same album the save will use.
 *
 * Returns null when the song is not registered yet. Throws on a DB
 * error so callers that need the previous value (UNDO) can fail
 * instead of guessing; display-only callers should catch.
 */
export async function findSongForTrack(
    track: any,
    opts?: { trackTitles?: (string | null | undefined)[] }
): Promise<StoredSongForTrack | null> {
    const albumData = typeof track.album === 'object' ? track.album : null;
    const albumId = track.album_id || albumData?.id || '';

    const { data: byId, error: byIdError } = await supabase
        .from('songs')
        .select('id, album_id, rating, excluded')
        .eq('id', track.id)
        .maybeSingle();
    if (byIdError) throw byIdError;
    if (byId) {
        return {
            id: byId.id,
            album_id: byId.album_id ?? null,
            rating: byId.rating || 0,
            excluded: byId.excluded === true,
            canonicalAlbumId: byId.album_id || albumId,
        };
    }
    if (!albumId) return null;

    const albumName = albumData?.name || track.album;
    const artistId =
        track.artists?.[0]?.id || track.artist_id || albumData?.artists?.[0]?.id || null;
    const artistName =
        track.artists?.[0]?.name || track.artist || albumData?.artists?.[0]?.name || null;
    const canonicalAlbumId = await resolveAlbumId(albumId, artistId, albumName, {
        totalTracks: albumData?.total_tracks ?? null,
        releaseDate: albumData?.release_date ?? track.release_date ?? null,
        trackTitles: opts?.trackTitles?.length ? opts.trackTitles : [track.name],
        artistName,
    }).catch(() => albumId);

    const { data: songs, error: songsError } = await supabase
        .from('songs')
        .select('id, album_id, rating, excluded, title')
        .eq('album_id', canonicalAlbumId);
    if (songsError) throw songsError;

    const key = normalizeTrackTitle(track.name || '');
    const twin = key
        ? (songs || []).find((s: any) => normalizeTrackTitle(s.title || '') === key)
        : undefined;
    if (!twin) return null;
    return {
        id: twin.id,
        album_id: twin.album_id ?? canonicalAlbumId,
        rating: twin.rating || 0,
        excluded: twin.excluded === true,
        canonicalAlbumId,
    };
}

/**
 * Get the rating for a specific track
 */
export async function getTrackRating(track: any, albumTracks?: any[]): Promise<number> {
    const { data, error } = await supabase
        .from('songs')
        .select('rating')
        .eq('id', track.id)
        .single();

    if (error || !data) {
        // Track not found -> Auto-add with default rating 3. When the
        // canonical edition already rates this song (merged edition,
        // different track id), saveLikedSong keeps that rating and
        // returns it instead of overwriting with the default.
        const res: any = await saveLikedSong(track, 3, albumTracks, { autoDefault: true });
        return res?.rating ?? 3;
    }

    // Rating 0 means unrated -> treat as default 3 and update DB
    if (!data.rating) {
        const res: any = await saveLikedSong(track, 3, albumTracks, { autoDefault: true });
        return res?.rating ?? 3;
    }

    return data.rating;
}

/**
 * Get ratings for multiple tracks at once
 */
export async function getAlbumTrackRatings(trackIds: string[]): Promise<Record<string, number>> {
    const { data, error } = await supabase
        .from('songs')
        .select('id, rating')
        .in('id', trackIds);

    if (error) {
        console.error('Error fetching track ratings:', error);
        return {};
    }

    const result: Record<string, number> = {};
    trackIds.forEach(id => {
        const found = data?.find(row => row.id === id);
        result[id] = found?.rating || 0;
    });

    return result;
}

/**
 * Display data for the now-playing screen: per-track ratings for one album
 * plus the album's stored score.
 *
 * After duplicate editions were merged, the canonical album's songs keep
 * the Spotify track IDs of whichever edition each winning row came from,
 * so a plain ID lookup misses the songs stored under the other edition.
 * This resolves the canonical album first, then matches each playing
 * track by ID, falling back to a normalized-title match within the album.
 * The stored albums.score is returned as the authoritative score.
 */
export async function getAlbumDisplayRatings(
    albumId: string,
    artistId: string | null | undefined,
    albumTitle: string | null | undefined,
    tracks: { id: string; name: string }[],
    opts?: {
        totalTracks?: number | null;
        releaseDate?: string | null;
        artistName?: string | null;
    }
): Promise<{ ratings: Record<string, number>; excluded: Record<string, boolean>; score: number | null }> {
    const ratings: Record<string, number> = {};
    const excluded: Record<string, boolean> = {};
    tracks.forEach(t => { ratings[t.id] = 0; });

    // Optimistic fetch: in the common case the playing edition IS the
    // canonical one, so start the score/songs reads for albumId in
    // parallel with the edition resolution. If resolution lands on a
    // different edition, refetch for that one (rare path). The values
    // returned are identical to the old sequential flow.
    const resolvePromise = resolveAlbumId(albumId, artistId, albumTitle, {
        totalTracks: opts?.totalTracks ?? tracks.length,
        releaseDate: opts?.releaseDate ?? null,
        trackTitles: tracks.map(t => t.name),
        artistName: opts?.artistName ?? null,
    }).catch(() => albumId);

    const fetchFor = (id: string) => Promise.all([
        supabase
            .from('albums')
            .select('score')
            .eq('id', id)
            .single(),
        supabase
            .from('songs')
            .select('id, title, rating, excluded')
            .eq('album_id', id),
    ]);

    const directPromise = fetchFor(albumId);
    const canonicalId = await resolvePromise;

    let albumRow: any;
    let songs: any[] | null;
    if (canonicalId === albumId) {
        const [albumRes, songsRes] = await directPromise;
        albumRow = albumRes.data;
        songs = songsRes.data;
    } else {
        directPromise.catch(() => { /* superseded by the refetch below */ });
        const [albumRes, songsRes] = await fetchFor(canonicalId);
        albumRow = albumRes.data;
        songs = songsRes.data;
    }

    // Ratings can be split across duplicate edition rows of the same
    // work (one row per Spotify edition, each holding some rated
    // songs). Merge the other editions' songs in by title so a track
    // rated under another edition does not show as unrated here, and
    // take the highest stored score among the editions.
    let mergedScore: number | null = (albumRow as any)?.score ?? null;
    let mergedEditions = false;
    try {
        const titleKey = albumTitle ? normalizeAlbumTitle(albumTitle) : '';
        if (titleKey && artistId) {
            const { data: candAlbums } = await supabase
                .from('albums')
                .select('id, title, score')
                .eq('artist_id', artistId);
            const others = (candAlbums || []).filter((a: any) =>
                a.id !== canonicalId &&
                normalizeAlbumTitle(a.title || '') === titleKey);
            if (others.length > 0) {
                const trackKeys = new Set(
                    tracks.map(t => normalizeTrackTitle(t.name)).filter(Boolean));
                const { data: otherSongs } = await supabase
                    .from('songs')
                    .select('id, title, rating, excluded, album_id')
                    .in('album_id', others.map((a: any) => a.id));
                const byAlbum = new Map<string, any[]>();
                for (const row of otherSongs || []) {
                    const list = byAlbum.get(row.album_id) || [];
                    list.push(row);
                    byAlbum.set(row.album_id, list);
                }
                for (const a of others) {
                    const rows = byAlbum.get(a.id) || [];
                    const keys = new Set(rows.map((r: any) =>
                        normalizeTrackTitle(r.title || '')).filter(Boolean));
                    const shared = [...keys].filter(k => trackKeys.has(k)).length;
                    const overlap = shared /
                        Math.max(trackKeys.size, keys.size, 1);
                    if (overlap < 0.6) continue;
                    songs = [...(songs || []), ...rows];
                    mergedEditions = true;
                    if ((a.score || 0) > (mergedScore || 0)) {
                        mergedScore = a.score;
                    }
                }
            }
        }
    } catch (e) {
        console.error('Edition rating merge failed:', e);
    }

    if (songs && songs.length > 0) {
        const byId = new Map<string, number>();
        const excludedTitles = new Set<string>();
        for (const s of songs as any[]) {
            if (s.excluded) { excluded[s.id] = true; excludedTitles.add(normalizeTrackTitle(s.title)); }
        }
        const byTitle = new Map<string, number>();
        for (const s of songs as any[]) {
            byId.set(s.id, s.rating || 0);
            const key = normalizeTrackTitle(s.title);
            const prev = byTitle.get(key);
            if (prev === undefined || (s.rating || 0) > prev) {
                byTitle.set(key, s.rating || 0);
            }
        }
        for (const t of tracks) {
            if (excludedTitles.has(normalizeTrackTitle(t.name))) excluded[t.id] = true;
            // A duplicate row for the playing edition can sit at
            // rating 0 while the canonical twin carries the real
            // rating; the id hit must not shadow the title hit.
            const byIdRating = byId.get(t.id) ?? 0;
            const titleKey = normalizeTrackTitle(t.name);
            const byTitleRating = titleKey ? (byTitle.get(titleKey) ?? 0) : 0;
            ratings[t.id] = Math.max(byIdRating, byTitleRating);
        }
    }

    if (mergedEditions) {
        // Neither edition row's stored score reflects the merged
        // ratings; recompute from the merged per-track ratings.
        const trackPoints: Record<number, number> =
            { 1: 0, 2: 10, 3: 60, 4: 80, 5: 100, 6: 120 };
        const included = tracks.filter(t => !excluded[t.id]);
        const totalPoints = included.reduce(
            (sum, t) => sum + (trackPoints[ratings[t.id]] || 0), 0);
        const excludedCount = tracks.length - included.length;
        const denom = Math.max(
            (opts?.totalTracks || tracks.length) - excludedCount,
            included.filter(t => (ratings[t.id] || 0) > 0).length);
        if (denom > 0) {
            mergedScore = totalPoints / denom;
        }
    }

    return { ratings, excluded, score: mergedScore };
}

/**
 * Album score with ratings merged across duplicate edition rows of
 * the same work (same artist, same normalized title). Songs are
 * deduped by normalized title keeping the highest rating, so split
 * ratings produce the same score the display merge shows. Returns
 * null when no edition row exists.
 */
export async function getMergedAlbumScore(
    albumId: string,
    artistId: string | null | undefined,
    albumTitle: string | null | undefined,
    totalTracks: number | null | undefined,
    trackTitles?: string[]
): Promise<number | null> {
    const titleKey = albumTitle ? normalizeAlbumTitle(albumTitle) : '';
    let albumIds = [albumId];
    if (titleKey && artistId) {
        const { data: candAlbums } = await supabase
            .from('albums')
            .select('id, title')
            .eq('artist_id', artistId);
        const matches = (candAlbums || [])
            .filter((a: any) => normalizeAlbumTitle(a.title || '') === titleKey)
            .map((a: any) => a.id);
        if (matches.length > 0) albumIds = matches;
    }
    const { data: songs, error } = await supabase
        .from('songs')
        .select('title, rating, excluded')
        .in('album_id', albumIds);
    if (error || !songs || songs.length === 0) return null;
    // Restrict to the playing edition's tracklist when known: other
    // editions can carry bonus tracks that would inflate the
    // denominator beyond the playing album's total.
    const titleFilter = trackTitles && trackTitles.length > 0
        ? new Set(trackTitles.map(t => normalizeTrackTitle(t)).filter(Boolean))
        : null;
    const byTitle = new Map<string, { rating: number; excluded: boolean }>();
    for (const row of songs as any[]) {
        const key = normalizeTrackTitle(row.title || '');
        if (!key) continue;
        if (titleFilter && !titleFilter.has(key)) continue;
        const prev = byTitle.get(key);
        byTitle.set(key, {
            rating: Math.max(prev?.rating || 0, row.rating || 0),
            excluded: !!(prev?.excluded || row.excluded),
        });
    }
    const trackPoints: Record<number, number> =
        { 1: 0, 2: 10, 3: 60, 4: 80, 5: 100, 6: 120 };
    const included = [...byTitle.values()].filter(v => !v.excluded);
    const excludedCount = byTitle.size - included.length;
    const totalPoints = included.reduce(
        (sum, v) => sum + (trackPoints[v.rating] || 0), 0);
    const denom = Math.max(
        (totalTracks || byTitle.size) - excludedCount,
        included.filter(v => v.rating > 0).length);
    return denom > 0 ? totalPoints / denom : null;
}

/**
 * Check if an album is featured (saved with heart).
 * When the playing edition's id is not registered, the optional context
 * lets it resolve to the canonical edition so the heart state matches
 * what saveAlbum would toggle.
 */
export async function checkIfAlbumSaved(
    albumId: string,
    ctx?: {
        artistId?: string | null;
        artistName?: string | null;
        title?: string | null;
        totalTracks?: number | null;
        releaseDate?: string | null;
    }
): Promise<boolean> {
    const { data, error } = await supabase
        .from('albums')
        .select('is_featured')
        .eq('id', albumId)
        .single();

    if (!error && data) {
        return data.is_featured === true;
    }

    if ((ctx?.artistId || ctx?.artistName) && ctx?.title) {
        const resolvedId = await resolveAlbumId(albumId, ctx.artistId, ctx.title, {
            totalTracks: ctx.totalTracks,
            releaseDate: ctx.releaseDate,
            artistName: ctx.artistName,
        }).catch(() => albumId);

        if (resolvedId !== albumId) {
            const { data: canonical } = await supabase
                .from('albums')
                .select('is_featured')
                .eq('id', resolvedId)
                .single();
            return canonical?.is_featured === true;
        }
    }

    return false;
}
