// Pure parsing helpers for the link inbox (no network, no DB).
// Kept separate from server.ts so the URL rules can be unit-checked
// without a running app. See docs/specs/app-spec.md (リンクInbox).

export type SpotifyType = 'album' | 'track' | 'playlist' | 'artist';
export type SourceService =
    | 'spotify' | 'apple_music' | 'youtube' | 'youtube_music'
    | 'bandcamp' | 'aoty' | 'x' | 'other';

export interface SpotifyRef {
    id: string;
    type: SpotifyType;
}

// ---------------------------------------------------------------------------
// URL extraction from shared title/text/url fields
// ---------------------------------------------------------------------------

const URL_RE = /https?:\/\/[^\s<>"'）】」]+/gi;
// spotify:album:<id> style URIs shared as plain text
const SPOTIFY_URI_RE = /spotify:(album|track|playlist|artist):([A-Za-z0-9]{10,})/gi;

export function extractUrls(...fields: (string | null | undefined)[]): string[] {
    const out: string[] = [];
    for (const field of fields) {
        if (!field) continue;
        for (const m of field.matchAll(URL_RE)) {
            // Trim trailing punctuation that commonly sticks to shared URLs
            const url = m[0].replace(/[.,;:!?]+$/, '');
            if (!out.includes(url)) out.push(url);
        }
        for (const m of field.matchAll(SPOTIFY_URI_RE)) {
            const uri = `spotify:${m[1].toLowerCase()}:${m[2]}`;
            if (!out.includes(uri)) out.push(uri);
        }
    }
    return out;
}

// ---------------------------------------------------------------------------
// Spotify references
// ---------------------------------------------------------------------------

// open.spotify.com[/intl-ja]/album/<id> and spotify:album:<id>
const SPOTIFY_URL_RE =
    /^https?:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(album|track|playlist|artist)\/([A-Za-z0-9]+)/i;
const SPOTIFY_URI_FULL_RE = /^spotify:(album|track|playlist|artist):([A-Za-z0-9]+)$/i;

export function parseSpotifyRef(url: string): SpotifyRef | null {
    const m = url.match(SPOTIFY_URL_RE) || url.match(SPOTIFY_URI_FULL_RE);
    if (!m) return null;
    return { type: m[1].toLowerCase() as SpotifyType, id: m[2] };
}

export function isShortLink(url: string): boolean {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return host === 'spotify.link' || host === 't.co';
    } catch {
        return false;
    }
}

// ---------------------------------------------------------------------------
// Service classification
// ---------------------------------------------------------------------------

export function classifyService(url: string): SourceService {
    if (parseSpotifyRef(url) || url.startsWith('spotify:')) return 'spotify';
    let host = '';
    try {
        host = new URL(url).hostname.toLowerCase();
    } catch {
        return 'other';
    }
    if (host === 'music.apple.com' || host.endsWith('.music.apple.com')) return 'apple_music';
    if (host === 'music.youtube.com') return 'youtube_music';
    if (host === 'youtube.com' || host.endsWith('.youtube.com') || host === 'youtu.be') return 'youtube';
    if (host === 'bandcamp.com' || host.endsWith('.bandcamp.com')) return 'bandcamp';
    if (host === 'albumoftheyear.org' || host.endsWith('.albumoftheyear.org')) return 'aoty';
    if (host === 'x.com' || host.endsWith('.x.com') || host === 'twitter.com' || host.endsWith('.twitter.com')) return 'x';
    if (host === 'spotify.link') return 'spotify';
    return 'other';
}

export function isXPostUrl(url: string): boolean {
    return /^https?:\/\/(www\.)?(x\.com|twitter\.com)\/[^/]+\/status\/\d+/i.test(url);
}

// ---------------------------------------------------------------------------
// Apple Music
// ---------------------------------------------------------------------------

export interface AppleMusicRef {
    /** collection (album) id from the path, when present */
    albumId: string | null;
    /** track id from ?i=, when present */
    trackId: string | null;
    /** slug name from the path (album or song title, hyphenated) */
    slug: string | null;
    kind: 'album' | 'song' | 'artist' | 'playlist' | 'other';
}

export function parseAppleMusic(url: string): AppleMusicRef | null {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return null;
    }
    if (!/(^|\.)music\.apple\.com$/i.test(u.hostname)) return null;
    const parts = u.pathname.split('/').filter(Boolean);
    // /jp/album/<slug>/<id> | /jp/song/<slug>/<id> | /album/<id> ...
    const kindIdx = parts.findIndex((p) => ['album', 'song', 'artist', 'playlist'].includes(p));
    const kind = (kindIdx >= 0 ? parts[kindIdx] : 'other') as AppleMusicRef['kind'];
    const rest = kindIdx >= 0 ? parts.slice(kindIdx + 1) : [];
    const idPart = rest.length > 0 && /^\d+$/.test(rest[rest.length - 1]) ? rest[rest.length - 1] : null;
    const slug = rest.length > 1 ? rest.slice(0, -1).join(' ') : null;
    return {
        albumId: kind === 'album' ? idPart : null,
        trackId: u.searchParams.get('i') || (kind === 'song' ? idPart : null),
        slug: slug ? decodeURIComponent(slug).replace(/-/g, ' ') : null,
        kind,
    };
}

// ---------------------------------------------------------------------------
// YouTube
// ---------------------------------------------------------------------------

export interface YouTubeRef {
    videoId: string | null;
    isPlaylist: boolean;
}

export function parseYouTube(url: string): YouTubeRef | null {
    let u: URL;
    try {
        u = new URL(url);
    } catch {
        return null;
    }
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be') {
        return { videoId: u.pathname.split('/').filter(Boolean)[0] || null, isPlaylist: u.searchParams.has('list') && !u.pathname.split('/').filter(Boolean)[0] };
    }
    if (!(host === 'youtube.com' || host.endsWith('.youtube.com'))) return null;
    if (u.pathname === '/playlist') return { videoId: null, isPlaylist: true };
    const v = u.searchParams.get('v');
    if (v) return { videoId: v, isPlaylist: false };
    const shorts = u.pathname.match(/^\/(?:shorts|live|embed)\/([\w-]+)/);
    if (shorts) return { videoId: shorts[1], isPlaylist: false };
    return { videoId: null, isPlaylist: u.searchParams.has('list') };
}

const YT_NOISE_RE =
    /[\[(【][^\])】]*(official|music video|lyric|audio|mv|pv|visualizer|hd|4k|remaster)[^\])】]*[\])】]/gi;

/**
 * Clean a YouTube video title into a search query.
 * Strips (Official Video) / 【MV】 style noise; when the title has no
 * "artist - title" separator, prepends the channel name (minus - Topic).
 */
export function cleanYouTubeTitle(title: string, channel?: string | null): string {
    let t = (title || '').replace(YT_NOISE_RE, ' ');
    // Bracket-less tails: "Artist「曲名」Official Music Video" etc.
    t = t.replace(/\s*(official\s*)?(music\s*)?(video|mv|pv|lyric video|audio)\s*$/i, '');
    t = t.replace(/\s+/g, ' ').trim().replace(/[-–—|]\s*$/, '').trim();
    const hasSeparator = /\s[-–—]\s/.test(t) || t.includes('「') || t.includes('『');
    if (!hasSeparator && channel) {
        const artist = channel.replace(/\s*-\s*Topic$/i, '').trim();
        if (artist && !t.toLowerCase().includes(artist.toLowerCase())) {
            t = `${artist} ${t}`;
        }
    }
    return t.trim();
}

// ---------------------------------------------------------------------------
// X post oEmbed (official embed API; the post page itself is never fetched)
// ---------------------------------------------------------------------------

export interface XPostContent {
    /** Post body text, lines preserved */
    text: string;
    /** Links inside the post body (t.co etc.), excluding the post itself */
    urls: string[];
}

function decodeEntities(s: string): string {
    return s
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'")
        .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

/**
 * Extract the post body from X oEmbed html:
 * <blockquote class="twitter-tweet"><p lang="ja" dir="ltr">BODY</p>
 * &mdash; name (@handle) <a href=".../status/<id>?ref_src=...">date</a>
 * </blockquote>
 * Only the <p> body is used; the author/date tail is dropped.
 */
export function parseXOEmbedHtml(html: string): XPostContent | null {
    const p = (html || '').match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    if (!p) return null;
    const inner = p[1];
    const urls: string[] = [];
    for (const m of inner.matchAll(/href=["']([^"']+)["']/gi)) {
        const href = decodeEntities(m[1]);
        if (/^https?:\/\//i.test(href) && !urls.includes(href)) urls.push(href);
    }
    const text = decodeEntities(
        inner
            .replace(/<br\s*\/?>/gi, '\n')
            .replace(/<[^>]+>/g, '')
    )
        .split('\n')
        .map((line) => line.trim())
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    if (!text && urls.length === 0) return null;
    return { text, urls };
}

/**
 * Turn an X post body into a Spotify search query. The first line is
 * usually "Artist/Album" or "Artist - Album"; later lines are prose.
 * URLs (t.co cards, pic links) and hashtags are dropped.
 */
export function buildXSearchQuery(text: string): string {
    const firstLine = (text || '')
        .split('\n')
        .map((line) => line.trim())
        .find((line) => line && !/^https?:\/\//i.test(line));
    if (!firstLine) return '';
    return firstLine
        .replace(/https?:\/\/\S+/gi, ' ')
        .replace(/#[^\s#]+/g, ' ')
        .replace(/[/／|｜]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

/** First meaningful line of a post body, for display as the row title. */
export function xPostTitle(text: string): string | null {
    const line = (text || '')
        .split('\n')
        .map((l) => l.trim())
        .find((l) => l && !/^https?:\/\//i.test(l));
    return line ? line.replace(/https?:\/\/\S+/gi, '').replace(/\s+/g, ' ').trim() || null : null;
}

// ---------------------------------------------------------------------------
// Search query building
// ---------------------------------------------------------------------------

/** Strip common page-title suffixes ("... | Album of the Year" etc). */
export function cleanPageTitle(title: string): string {
    let t = (title || '').trim();
    t = t.replace(/\s*[|｜]\s*(Album of the Year|Pitchfork|Bandcamp|Discogs|YouTube|Spotify|Apple Music).*$/i, '');
    // AOTY album pages: "Artist - Album - Reviews - Album of The Year"
    t = t.replace(/\s*[-–—]\s*(Reviews\s*[-–—]\s*)?Album of The Year.*$/i, '');
    t = t.replace(/\s+on\s+(Spotify|Apple Music|Bandcamp|YouTube)$/i, '');
    // AOTY review pages: "Artist - Album" stays as-is (good query already)
    return t.replace(/\s+/g, ' ').trim();
}

export function buildSearchQuery(input: {
    artist?: string | null;
    title?: string | null;
}): string {
    const artist = (input.artist || '').trim();
    const title = cleanPageTitle(input.title || '');
    if (artist && title && !title.toLowerCase().includes(artist.toLowerCase())) {
        return `${artist} ${title}`;
    }
    return title || artist;
}

// ---------------------------------------------------------------------------
// Auto-resolve (厳しい完全一致のときだけ候補選択なしで確定する)
// ---------------------------------------------------------------------------
// Decided 2027-01-01: when the top Spotify candidate matches the shared
// artist + album exactly, confirm it without a manual pick (Tank add
// stays manual). Anything less strict keeps the candidate picker, so a
// same-name album by another artist or a different edition can never
// slip in silently.

export interface AutoResolveSource {
    artist?: string | null;
    title?: string | null;
    searchQuery?: string | null;
    /** Release date / year from the source, when known */
    releaseDate?: string | null;
}

export interface AutoResolveCandidate {
    name: string;
    artist: string;
    type: 'album' | 'track';
    /** Spotify album_type: 'album' | 'single' | 'compilation' | ... */
    albumType?: string | null;
    releaseDate?: string | null;
}

/**
 * Strict normalization for auto-resolve comparison: full/half width,
 * case, Latin accents, punctuation and whitespace are folded, but
 * edition words (Deluxe / Remaster / ...) are KEPT, unlike
 * normalizeAlbumTitle in lib/supabase.ts which strips them. Keeping
 * them is what makes "Album" != "Album (Deluxe Edition)" here.
 */
export function normalizeForAutoResolve(text: string | null | undefined): string {
    if (!text) return '';
    let s = text.normalize('NFKC').toLowerCase();
    // Fold accents for Latin-range characters only; decomposing
    // everything would also split Japanese kana into base + dakuten.
    s = [...s]
        .map((ch) =>
            ch.codePointAt(0)! < 0x250
                ? ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
                : ch
        )
        .join('');
    return s
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

const EDITION_TOKENS = new Set([
    'deluxe', 'remaster', 'remastered', 'anniversary', 'expanded',
    'reissue', 'bonus', 'legacy', 'definitive', 'collectors',
    'special', 'edition', 'version',
]);

function yearOf(date: string | null | undefined): string | null {
    const m = (date || '').match(/\b(19|20)\d{2}\b/);
    return m ? m[0] : null;
}

/** Split "Artist - Album" / "Artist / Album" / "Album, by Artist". */
function splitArtistTitle(text: string): { artist: string; title: string } | null {
    const by = text.match(/^(.+?),\s*by\s+(.+)$/i);
    if (by) return { artist: by[2].trim(), title: by[1].trim() };
    const sep = text.match(/^(.+?)\s+[-–—/／]\s+(.+)$/);
    if (sep) return { artist: sep[1].trim(), title: sep[2].trim() };
    return null;
}

export function isAutoResolvableCandidate(
    source: AutoResolveSource,
    candidate: AutoResolveCandidate
): boolean {
    // Albums only: singles / EPs / compilations stay manual (Tank
    // rejects single/EP anyway). Unknown album_type (candidates stored
    // before this field existed) is not enough to auto-confirm.
    if (candidate.type !== 'album' || candidate.albumType !== 'album') return false;

    const candArtist = normalizeForAutoResolve(candidate.artist);
    const candTitle = normalizeForAutoResolve(candidate.name);
    if (!candArtist || !candTitle) return false;

    // When the source knows the release year, it must match.
    const sourceYear = yearOf(source.releaseDate);
    if (sourceYear && yearOf(candidate.releaseDate) !== sourceYear) return false;

    const srcArtist = normalizeForAutoResolve(source.artist);
    const srcTitle = normalizeForAutoResolve(source.title);
    const srcQuery = normalizeForAutoResolve(source.searchQuery);

    // Edition guard: edition words on the candidate must also be in
    // the source text (exact matching below already implies this, but
    // keep it explicit so a future normalization change cannot quietly
    // start confirming Deluxe/Remaster twins).
    const sourceText = `${srcArtist} ${srcTitle} ${srcQuery}`;
    for (const token of candTitle.split(' ')) {
        if (EDITION_TOKENS.has(token) && !sourceText.split(' ').includes(token)) {
            return false;
        }
    }

    // 1. Separated artist + title (Apple Music / Bandcamp metadata).
    if (srcArtist && srcTitle && srcArtist === candArtist && srcTitle === candTitle) {
        return true;
    }

    // 2. "Artist - Album" style title/query (AOTY og:title etc.).
    for (const text of [source.title, source.searchQuery]) {
        if (!text) continue;
        const split = splitArtistTitle(cleanPageTitle(text));
        if (
            split &&
            normalizeForAutoResolve(split.artist) === candArtist &&
            normalizeForAutoResolve(split.title) === candTitle
        ) {
            return true;
        }
    }

    // 3. Concatenated query (X post first line "Oscar Lindsey/Sunshine"
    //    -> query "Oscar Lindsey Sunshine" == artist + album).
    const concat = `${candArtist} ${candTitle}`;
    if ((srcQuery && srcQuery === concat) || (srcTitle && srcTitle === concat)) {
        return true;
    }

    return false;
}
