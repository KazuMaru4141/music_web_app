const API_KEY = process.env.LASTFM_API_KEY!;
const USERNAME = process.env.LASTFM_USERNAME!;
const BASE_URL = 'https://ws.audioscrobbler.com/2.0/';

async function fetchLastFm(method: string, params: Record<string, string> = {}) {
    const url = new URL(BASE_URL);
    url.searchParams.append('method', method);
    url.searchParams.append('api_key', API_KEY);
    url.searchParams.append('user', USERNAME);
    url.searchParams.append('format', 'json');

    for (const [key, value] of Object.entries(params)) {
        url.searchParams.append(key, value);
    }

    const res = await fetch(url.toString());
    return res.json();
}

export async function getUserPlayCounts(artist?: string, album?: string, track?: string) {
    const stats = {
        artist: 0,
        album: 0,
        track: 0,
        today: 0, // Difficult to calculate accurately via simple API without iterating
        month: 0,
        total: 0
    };

    try {
        // JST date boundaries (today 00:00 and this month's 1st 00:00)
        const now = new Date();
        const jstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);

        const jstMidnightShifted = new Date(jstNow);
        jstMidnightShifted.setUTCHours(0, 0, 0, 0);
        const jstMidnightUTC = new Date(jstMidnightShifted.getTime() - 9 * 60 * 60 * 1000);
        const fromTimestamp = Math.floor(jstMidnightUTC.getTime() / 1000).toString();

        const jstMonthStartShifted = new Date(jstNow);
        jstMonthStartShifted.setUTCDate(1);
        jstMonthStartShifted.setUTCHours(0, 0, 0, 0);
        const jstMonthStartUTC = new Date(jstMonthStartShifted.getTime() - 9 * 60 * 60 * 1000);
        const monthFromTimestamp = Math.floor(jstMonthStartUTC.getTime() / 1000).toString();

        // All requests are independent - run them in parallel
        // (sequential awaits here used to add seconds to every track change)
        const [userInfo, artistInfo, albumInfo, trackInfo, recent, recentMonth] = await Promise.all([
            fetchLastFm('user.getinfo'),
            artist ? fetchLastFm('artist.getinfo', { artist, username: USERNAME }) : Promise.resolve(null),
            artist && album ? fetchLastFm('album.getinfo', { artist, album, username: USERNAME }) : Promise.resolve(null),
            artist && track ? fetchLastFm('track.getinfo', { artist, track, username: USERNAME }) : Promise.resolve(null),
            fetchLastFm('user.getrecenttracks', { limit: '200', from: fromTimestamp }),
            fetchLastFm('user.getrecenttracks', { limit: '1', from: monthFromTimestamp }),
        ]);

        stats.total = parseInt(userInfo.user?.playcount || '0');
        if (artistInfo) stats.artist = parseInt(artistInfo.artist?.stats?.userplaycount || '0');
        if (albumInfo) stats.album = parseInt(albumInfo.album?.userplaycount || '0');
        if (trackInfo) stats.track = parseInt(trackInfo.track?.userplaycount || '0');
        stats.today = parseInt(recent.recenttracks?.['@attr']?.total || '0');
        stats.month = parseInt(recentMonth.recenttracks?.['@attr']?.total || '0');

    } catch (e) {
        console.error("LastFM Error:", e);
    }

    return stats;
}

// ============================================================
// Genre via Last.fm artist tags (Spotify genres are often empty)
// ============================================================

const genreCache = new Map<string, string | null>();

// Last.fm tags are folksonomy - filter out non-genre tags
const JUNK_TAGS = new Set([
    'seen live', 'favorites', 'favourite', 'favorite', 'favourites',
    'my favorites', 'awesome', 'beautiful', 'amazing', 'love', 'music',
    'spotify', 'vinyl', 'cd', 'albums i own', 'owned', 'wishlist',
    'female vocalists', 'male vocalists', 'all', 'best of', 'live',
    // Nationality / origin tags are not genres either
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
    const cacheKey = artistName.toLowerCase();
    if (genreCache.has(cacheKey)) return genreCache.get(cacheKey)!;

    let genre: string | null = null;
    try {
        const data = await fetchLastFm('artist.gettoptags', { artist: artistName });
        const tags: { name: string; count: number }[] = data?.toptags?.tag || [];

        for (const tag of tags) {
            const name = (tag.name || '').trim().toLowerCase();
            if (!name) continue;
            if (name === cacheKey) continue; // the artist name itself
            if (JUNK_TAGS.has(name)) continue;
            if (name.includes('seen live')) continue;
            genre = name;
            break;
        }
    } catch (e) {
        console.error("LastFM Genre Error:", e);
    }

    genreCache.set(cacheKey, genre);
    return genre;
}
