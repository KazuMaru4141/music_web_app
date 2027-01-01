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
