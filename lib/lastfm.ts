import { createClient } from '@supabase/supabase-js';

// ============================================================
// Play counts & genre, now served from the self-hosted `plays`
// and `artist_tags` tables (migrated from Last.fm on 2026-12-03/04).
// Function signatures are unchanged from the Last.fm version so
// callers (now-playing route) need no changes.
// ============================================================

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

// ----------------------------------------------------------------
// Key normalization - MUST stay identical to the Python writers
// (export_lastfm_plays.py / collect_recently_played.py):
// NFKD, strip accents, lowercase, drop bracketed segments,
// drop "- <tail>" when the tail is a version marker, keep letters/digits (Unicode).
// ----------------------------------------------------------------
const TAIL_KEYWORDS = [
    'remaster', 'remastered', 'live', 'version', 'edit', 'mix',
    'acoustic', 'demo', 'bonus', 'radio', 'single', 'mono', 'stereo',
];

export function normalizeKey(text: string): string {
    if (!text) return '';
    // Fold Latin accents only; keep other scripts (e.g. Japanese) intact
    let folded = '';
    for (const c of text) {
        if (c.codePointAt(0)! < 0x250) {
            folded += c.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
        } else {
            folded += c;
        }
    }
    let t = folded.toLowerCase();
    t = t.replace(/\([^)]*\)/g, ' ').replace(/\[[^\]]*\]/g, ' ');
    const dash = t.indexOf(' - ');
    if (dash >= 0) {
        const head = t.slice(0, dash);
        const tail = t.slice(dash + 3);
        if (TAIL_KEYWORDS.some((k) => tail.includes(k))) t = head;
    }
    t = t.replace(/[^\p{L}\p{N}]+/gu, ' ');
    return t.replace(/\s+/g, ' ').trim();
}

async function countPlays(build: (q: any) => any): Promise<number> {
    const q = build(
        supabaseAdmin.from('plays').select('id', { count: 'exact', head: true })
    );
    const { count, error } = await q;
    if (error) {
        console.error('plays count error:', error);
        return 0;
    }
    return count ?? 0;
}

export async function getUserPlayCounts(artist?: string, album?: string, track?: string) {
    const stats = { artist: 0, album: 0, track: 0, today: 0, month: 0, total: 0 };

    try {
        // JST date boundaries (today 00:00 and this month's 1st 00:00), as UTC ISO
        const now = new Date();
        const jstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);

        const jstMidnightShifted = new Date(jstNow);
        jstMidnightShifted.setUTCHours(0, 0, 0, 0);
        const todayStartISO = new Date(jstMidnightShifted.getTime() - 9 * 60 * 60 * 1000).toISOString();

        const jstMonthStartShifted = new Date(jstNow);
        jstMonthStartShifted.setUTCDate(1);
        jstMonthStartShifted.setUTCHours(0, 0, 0, 0);
        const monthStartISO = new Date(jstMonthStartShifted.getTime() - 9 * 60 * 60 * 1000).toISOString();

        const artistKey = artist ? normalizeKey(artist) : '';
        const albumKey = artist && album ? normalizeKey(album) : '';
        const trackKey = artist && track ? normalizeKey(track) : '';

        // Fast path: a single RPC that runs all six exact counts inside
        // Postgres (see play_counts.sql). The numbers are identical to
        // the per-count queries below; this only removes round trips.
        const { data, error } = await supabaseAdmin.rpc('play_counts', {
            p_artist_key: artistKey,
            p_album_key: albumKey,
            p_track_key: trackKey,
            p_today_start: todayStartISO,
            p_month_start: monthStartISO,
        });

        if (error) console.error('play_counts rpc error:', error);
        if (!error && data) {
            const row = Array.isArray(data) ? data[0] : data;
            if (row) {
                stats.total = row.total ?? 0;
                stats.artist = row.artist ?? 0;
                stats.album = row.album ?? 0;
                stats.track = row.track ?? 0;
                stats.today = row.today ?? 0;
                stats.month = row.month ?? 0;
                return stats;
            }
        }

        // Fallback: the original six parallel count queries (also used
        // when the play_counts function has not been installed yet).
        const [total, artistCount, albumCount, trackCount, today, month] = await Promise.all([
            countPlays((q) => q),
            artistKey ? countPlays((q) => q.or(`artist_key.eq.${artistKey},artist_key.like.${artistKey} %`)) : Promise.resolve(0),
            artistKey && albumKey
                ? countPlays((q) => q.or(`artist_key.eq.${artistKey},artist_key.like.${artistKey} %`).eq('album_key', albumKey))
                : Promise.resolve(0),
            artistKey && trackKey
                ? countPlays((q) => q.or(`artist_key.eq.${artistKey},artist_key.like.${artistKey} %`).eq('track_key', trackKey))
                : Promise.resolve(0),
            countPlays((q) => q.gte('played_at', todayStartISO)),
            countPlays((q) => q.gte('played_at', monthStartISO)),
        ]);

        stats.total = total;
        stats.artist = artistCount;
        stats.album = albumCount;
        stats.track = trackCount;
        stats.today = today;
        stats.month = month;
    } catch (e) {
        console.error('PlayCounts Error:', e);
    }

    return stats;
}

// ============================================================
// Genre via the artist_tags snapshot (Last.fm top tags,
// captured while Pro was active). Same filtering as before.
// ============================================================

const genreCache = new Map<string, { genre: string | null; at: number }>();
const GENRE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const JUNK_TAGS = new Set([
    'seen live', 'favorites', 'favourite', 'favorite', 'favourites',
    'my favorites', 'awesome', 'beautiful', 'amazing', 'love', 'music',
    'spotify', 'vinyl', 'cd', 'albums i own', 'owned', 'wishlist',
    'female vocalists', 'male vocalists', 'all', 'best of', 'live',
    'american', 'british', 'english', 'swedish', 'german', 'japanese',
    'canadian', 'australian', 'french', 'norwegian', 'danish', 'finnish',
    'icelandic', 'irish', 'scottish', 'welsh', 'korean', 'spanish',
    'italian', 'dutch', 'usa', 'uk', 'sweden', 'denmark', 'norway',
]);

/**
 * Returns one genre-like tag for the artist, or null.
 * Results are cached in memory per artist.
 */
export async function getArtistGenre(artistName: string): Promise<string | null> {
    if (!artistName) return null;
    const artistKey = normalizeKey(artistName);
    if (!artistKey) return null;
    const cached = genreCache.get(artistKey);
    if (cached && Date.now() - cached.at < GENRE_CACHE_TTL_MS) return cached.genre;

    let genre: string | null = null;
    let shouldCache = false;
    try {
        const { data, error } = await supabaseAdmin
            .from('artist_tags')
            .select('tags')
            .eq('artist_key', artistKey)
            .maybeSingle();

        if (error) {
            console.error('Genre query error:', error);
        } else {
            shouldCache = true;
            if (data) {
                const tags: { name: string; count: number }[] = data.tags || [];
                for (const tag of tags) {
                    const name = (tag.name || '').trim().toLowerCase();
                    if (!name) continue;
                    if (normalizeKey(tag.name || '') === artistKey) continue;
                    if (JUNK_TAGS.has(name)) continue;
                    if (name.includes('seen live')) continue;
                    genre = (tag.name || '').trim();
                    break;
                }
            }
        }
    } catch (e) {
        console.error('Genre Error:', e);
    }

    if (shouldCache) {
        if (genreCache.size >= 1000) genreCache.delete(genreCache.keys().next().value!);
        genreCache.set(artistKey, { genre, at: Date.now() });
    }
    return genre;
}
