import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import {
    buildSearchQuery,
    buildXSearchQuery,
    cleanPageTitle,
    cleanYouTubeTitle,
    isAutoResolvableCandidate,
    isXPostUrl,
    parseAppleMusic,
    parseXOEmbedHtml,
    parseYouTube,
    xPostTitle,
    type AutoResolveSource,
    type SourceService,
    type SpotifyType,
} from './parse';

// Server-only helpers for the link inbox.
// link_inbox has RLS enabled with no policies, so only the service role
// client below can read/write it (same pattern as spotify_tokens and
// branch_weekly_history). Never import this file from client components.

export const linkInboxDb = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export interface LinkInboxCandidate {
    id: string;
    type: 'album' | 'track';
    name: string;
    artist: string;
    image: string | null;
    release_date: string | null;
    /** Spotify album_type ('album' | 'single' | 'compilation' | ...).
     *  Absent on candidates stored before auto-resolve existed. */
    album_type?: string | null;
}

export interface LinkInboxRow {
    id: string;
    source_url: string | null;
    title: string | null;
    raw_text: string | null;
    artist_name: string | null;
    image_url: string | null;
    release_date: string | null;
    search_query: string | null;
    candidate_type: 'album' | 'track' | null;
    spotify_id: string | null;
    spotify_type: SpotifyType | null;
    source_service: SourceService | null;
    unsupported_reason: string | null;
    candidates: LinkInboxCandidate[] | null;
    status: 'pending' | 'tanked' | 'dismissed';
    source: string | null;
    created_at: string;
    updated_at: string;
    tanked_at: string | null;
    dismissed_at: string | null;
}

// ---------------------------------------------------------------------------
// Auth guard (minimum viable; see spec §7)
// ---------------------------------------------------------------------------
// The app has no login session of its own: the only cookies are Spotify
// tokens, and the refresh token also lives server-side, so cookie presence
// cannot authenticate same-origin posts. What we can do:
//   - reject cross-origin browser posts (Origin/Referer host mismatch)
//     unless a valid personal bearer token is presented;
//   - when LINK_INBOX_TOKEN is set, require it for source:"extension"
//     posts (phase 2 Chrome extension) and reject wrong bearers.
// Direct non-browser requests without Origin still pass, same as every
// other API route in this app today. That residual risk is documented
// in the spec; the inbox only stores rows, Tank adds need a UI action.

export function checkLinkInboxAuth(
    req: NextRequest,
    source?: string | null
): NextResponse | null {
    const token = process.env.LINK_INBOX_TOKEN;
    const bearer = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    const hasValidBearer = !!token && !!bearer && bearer === token;

    if (bearer && token && !hasValidBearer) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (source === 'extension' && token && !hasValidBearer) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const origin = req.headers.get('origin') || req.headers.get('referer');
    if (origin && !hasValidBearer) {
        try {
            const originHost = new URL(origin).host;
            if (originHost !== req.nextUrl.host) {
                return NextResponse.json({ error: 'Cross-origin request rejected' }, { status: 403 });
            }
        } catch {
            return NextResponse.json({ error: 'Bad Origin' }, { status: 403 });
        }
    }
    return null;
}

// ---------------------------------------------------------------------------
// SSRF-safe external fetch (metadata only; failure must never fail a save)
// ---------------------------------------------------------------------------

const FETCH_TIMEOUT_MS = 4000;
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 512 * 1024;

function isPrivateHost(hostname: string): boolean {
    const host = hostname.toLowerCase();
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return true;
    // IPv4 literal in private / loopback / link-local ranges
    const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
    if (m) {
        const [a, b] = [Number(m[1]), Number(m[2])];
        if (a === 10 || a === 127 || a === 0) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 169 && b === 254) return true;
    }
    // IPv6 loopback / link-local / unique-local literals
    if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
    return false;
}

export async function safeFetchText(url: string): Promise<string | null> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        let parsed: URL;
        try {
            parsed = new URL(current);
        } catch {
            return null;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (isPrivateHost(parsed.hostname)) return null;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
            const res = await fetch(current, {
                redirect: 'manual',
                signal: controller.signal,
                headers: { 'User-Agent': 'DeepDive-LinkInbox/1.0 (personal app)' },
            });
            if (res.status >= 300 && res.status < 400) {
                const location = res.headers.get('location');
                if (!location || hop === MAX_REDIRECTS) return null;
                current = new URL(location, current).toString();
                continue;
            }
            if (!res.ok) return null;
            const text = await res.text();
            return text.slice(0, MAX_BODY_BYTES);
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }
    return null;
}

/** Follow redirects of a short link; returns the final URL or null. */
export async function resolveRedirect(url: string): Promise<string | null> {
    let current = url;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        let parsed: URL;
        try {
            parsed = new URL(current);
        } catch {
            return null;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
        if (isPrivateHost(parsed.hostname)) return null;
        // Never fetch X post pages themselves (spec §0)
        if (/^(www\.)?(x\.com|twitter\.com)$/i.test(parsed.hostname)) return current;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
        try {
            const res = await fetch(current, {
                method: 'GET',
                redirect: 'manual',
                signal: controller.signal,
                headers: { 'User-Agent': 'DeepDive-LinkInbox/1.0 (personal app)' },
            });
            if (res.status >= 300 && res.status < 400) {
                const location = res.headers.get('location');
                if (!location) return current;
                current = new URL(location, current).toString();
                continue;
            }
            return current;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }
    return current;
}

// ---------------------------------------------------------------------------
// Lightweight metadata (phase 1 of the two-stage search; no Spotify calls)
// ---------------------------------------------------------------------------

export interface LinkMetadata {
    title: string | null;
    artist: string | null;
    image: string | null;
    releaseDate: string | null;
    searchQuery: string | null;
    candidateType: 'album' | 'track' | null;
    unsupportedReason: string | null;
}

function metaContent(html: string, property: string): string | null {
    const re = new RegExp(
        `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']*)["']`,
        'i'
    );
    const reAlt = new RegExp(
        `<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${property}["']`,
        'i'
    );
    const m = html.match(re) || html.match(reAlt);
    return m ? decodeHtmlEntities(m[1]) : null;
}

function decodeHtmlEntities(s: string): string {
    return s
        .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&apos;/g, "'");
}

async function fetchOgMetadata(url: string): Promise<Partial<LinkMetadata>> {
    const html = await safeFetchText(url);
    if (!html) return {};
    let title = metaContent(html, 'og:title');
    let artist: string | null = null;
    // Bandcamp and friends embed JSON-LD with byArtist
    const ld = html.match(/"byArtist"\s*:\s*\{\s*"@type"\s*:\s*"MusicGroup"\s*,\s*"name"\s*:\s*"([^"]+)"/);
    if (ld) artist = decodeHtmlEntities(ld[1]);
    if (!title) {
        const t = html.match(/<title[^>]*>([^<]+)<\/title>/i);
        if (t) title = decodeHtmlEntities(t[1]);
    }
    return {
        title: title ? cleanPageTitle(title) : null,
        artist,
        image: metaContent(html, 'og:image'),
    };
}

async function fetchAppleMetadata(url: string): Promise<Partial<LinkMetadata>> {
    const ref = parseAppleMusic(url);
    if (!ref) return {};
    const candidateType: 'album' | 'track' = ref.trackId ? 'track' : 'album';
    const lookupId = ref.trackId || ref.albumId;
    if (lookupId) {
        // iTunes Search API lookup needs no auth. Keep the storefront
        // from the shared URL (/jp/...) so JP-only releases resolve.
        let country = 'JP';
        try {
            const seg = new URL(url).pathname.split('/').filter(Boolean)[0];
            if (seg && /^[a-z]{2}$/i.test(seg)) country = seg.toUpperCase();
        } catch { /* keep default */ }
        const text = await safeFetchText(
            `https://itunes.apple.com/lookup?id=${lookupId}&country=${country}`
        );
        if (text) {
            try {
                const data = JSON.parse(text);
                const item = (data.results || [])[0];
                if (item) {
                    const title = ref.trackId ? item.trackName : item.collectionName;
                    return {
                        title: title || ref.slug,
                        artist: item.artistName || null,
                        image: item.artworkUrl100 || null,
                        releaseDate: item.releaseDate ? String(item.releaseDate).slice(0, 10) : null,
                        candidateType,
                    };
                }
            } catch { /* fall through to og/slug */ }
        }
    }
    const og = await fetchOgMetadata(url);
    return { ...og, title: og.title || ref.slug, candidateType };
}

async function fetchYouTubeMetadata(url: string): Promise<Partial<LinkMetadata>> {
    const ref = parseYouTube(url);
    if (ref?.isPlaylist && !ref.videoId) {
        return { unsupportedReason: 'YouTubeプレイリスト（対象外）' };
    }
    const text = await safeFetchText(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`
    );
    if (text) {
        try {
            const data = JSON.parse(text);
            const query = cleanYouTubeTitle(data.title || '', data.author_name || null);
            return {
                title: data.title || null,
                artist: (data.author_name || '').replace(/\s*-\s*Topic$/i, '') || null,
                image: data.thumbnail_url || null,
                searchQuery: query || null,
                candidateType: 'track',
            };
        } catch { /* fall through */ }
    }
    const og = await fetchOgMetadata(url);
    return {
        ...og,
        searchQuery: og.title ? cleanYouTubeTitle(og.title, og.artist) : null,
        candidateType: 'track',
    };
}

export interface XPostMetadata {
    /** Post body text from the official oEmbed API */
    text: string;
    /** Links inside the post body (t.co cards etc.) */
    urls: string[];
    title: string | null;
    searchQuery: string | null;
}

/**
 * Fetch an X post body via the official oEmbed API. The X app share
 * sheet only sends the post URL (embedded Spotify cards are not
 * included), so this is how the artist/album text is recovered.
 * The post page itself is never fetched. Failure returns null and
 * must never fail a save.
 */
export async function fetchXPostMetadata(url: string): Promise<XPostMetadata | null> {
    if (!isXPostUrl(url)) return null;
    const text = await safeFetchText(
        `https://publish.twitter.com/oembed?url=${encodeURIComponent(url)}&omit_script=true`
    );
    if (!text) return null;
    try {
        const data = JSON.parse(text);
        const content = typeof data?.html === 'string' ? parseXOEmbedHtml(data.html) : null;
        if (!content) return null;
        return {
            text: content.text,
            urls: content.urls,
            title: xPostTitle(content.text),
            searchQuery: buildXSearchQuery(content.text) || null,
        };
    } catch {
        return null;
    }
}

export async function fetchLinkMetadata(
    url: string,
    service: SourceService,
    sharedTitle: string | null
): Promise<LinkMetadata> {
    let meta: Partial<LinkMetadata> = {};
    try {
        if (service === 'apple_music') meta = await fetchAppleMetadata(url);
        else if (service === 'youtube' || service === 'youtube_music') meta = await fetchYouTubeMetadata(url);
        else if (service === 'x') {
            // Official oEmbed body only; the post page itself is never
            // fetched (spec §0). Inner links are resolved by the caller.
            const x = await fetchXPostMetadata(url);
            if (x) meta = { title: x.title, searchQuery: x.searchQuery };
        } else meta = await fetchOgMetadata(url);
    } catch {
        meta = {};
    }
    const title = meta.title || (sharedTitle ? cleanPageTitle(sharedTitle) : null);
    return {
        title,
        artist: meta.artist ?? null,
        image: meta.image ?? null,
        releaseDate: meta.releaseDate ?? null,
        searchQuery:
            meta.searchQuery ||
            buildSearchQuery({ artist: meta.artist, title }) ||
            null,
        candidateType: meta.candidateType ?? null,
        unsupportedReason: meta.unsupportedReason ?? null,
    };
}

// ---------------------------------------------------------------------------
// Spotify candidate search (phase 2; one row at a time, no retries)
// ---------------------------------------------------------------------------

export async function searchCandidates(
    query: string,
    candidateType: 'album' | 'track' | null
): Promise<{ candidates: LinkInboxCandidate[] } | { error: string; status: number }> {
    const accessToken = await getValidAccessToken();
    if (!accessToken) {
        return { error: 'DeepDiveに再ログインして', status: 401 };
    }
    spotifyApi.setAccessToken(accessToken);

    const toAlbum = (a: any): LinkInboxCandidate => ({
        id: a.id,
        type: 'album',
        name: a.name,
        artist: (a.artists || []).map((x: any) => x.name).join(', '),
        image: a.images?.[0]?.url || null,
        release_date: a.release_date || null,
        album_type: a.album_type || null,
    });
    const toTrack = (t: any): LinkInboxCandidate => ({
        id: t.id,
        type: 'track',
        name: t.name,
        artist: (t.artists || []).map((x: any) => x.name).join(', '),
        image: t.album?.images?.[0]?.url || null,
        release_date: t.album?.release_date || null,
        album_type: t.album?.album_type || null,
    });

    try {
        const candidates: LinkInboxCandidate[] = [];
        if (candidateType === 'track') {
            const res = await spotifyApi.searchTracks(query, { limit: 5 });
            candidates.push(...((res.body.tracks?.items || []).map(toTrack)));
            if (candidates.length === 0) {
                const alb = await spotifyApi.searchAlbums(query, { limit: 5 });
                candidates.push(...((alb.body.albums?.items || []).map(toAlbum)));
            }
        } else {
            const res = await spotifyApi.searchAlbums(query, { limit: 5 });
            candidates.push(...((res.body.albums?.items || []).map(toAlbum)));
            if (candidates.length === 0) {
                const trk = await spotifyApi.searchTracks(query, { limit: 5 });
                candidates.push(...((trk.body.tracks?.items || []).map(toTrack)));
            }
        }
        return { candidates: candidates.slice(0, 5) };
    } catch (e: any) {
        // Quota / rate limit: do not retry (spec §0)
        return { error: e?.message || 'Spotify search failed', status: 502 };
    }
}

// ---------------------------------------------------------------------------
// Auto-resolve: strict exact match of the top candidate confirms the
// row without a manual pick (Tank add stays manual). See parse.ts
// isAutoResolvableCandidate for the exact conditions.
// ---------------------------------------------------------------------------

export function pickAutoResolveCandidate(
    source: AutoResolveSource,
    candidates: LinkInboxCandidate[] | null | undefined
): LinkInboxCandidate | null {
    const top = (candidates || [])[0];
    if (!top) return null;
    return isAutoResolvableCandidate(source, {
        name: top.name,
        artist: top.artist,
        type: top.type,
        albumType: top.album_type ?? null,
        releaseDate: top.release_date,
    })
        ? top
        : null;
}

/** Existing row already confirmed to this Spotify id, if any. */
export async function findRowBySpotifyId(
    spotifyId: string,
    excludeId?: string
): Promise<LinkInboxRow | null> {
    const { data, error } = await linkInboxDb
        .from('link_inbox')
        .select('*')
        .eq('spotify_id', spotifyId)
        .limit(5);
    if (error) throw error;
    const rows = (data || []) as LinkInboxRow[];
    return rows.find((r) => r.id !== excludeId) || null;
}

// ---------------------------------------------------------------------------
// Enrich confirmed rows that lack display metadata (direct Spotify links)
// ---------------------------------------------------------------------------

export async function enrichConfirmedRows(rows: LinkInboxRow[]): Promise<LinkInboxRow[]> {
    const missing = rows.filter(
        (r) => r.spotify_id && (r.spotify_type === 'album' || r.spotify_type === 'track') && !r.artist_name
    );
    if (missing.length === 0) return rows;

    const accessToken = await getValidAccessToken();
    if (!accessToken) return rows;
    spotifyApi.setAccessToken(accessToken);

    const byId = new Map<string, Partial<LinkInboxRow>>();
    try {
        const albumIds = missing.filter((r) => r.spotify_type === 'album').map((r) => r.spotify_id!);
        for (let i = 0; i < albumIds.length; i += 20) {
            const res = await spotifyApi.getAlbums(albumIds.slice(i, i + 20));
            for (const a of (res.body as any).albums || []) {
                if (!a) continue;
                byId.set(a.id, {
                    title: a.name,
                    artist_name: (a.artists || []).map((x: any) => x.name).join(', '),
                    image_url: a.images?.[0]?.url || null,
                    release_date: a.release_date || null,
                });
            }
        }
        const trackIds = missing.filter((r) => r.spotify_type === 'track').map((r) => r.spotify_id!);
        for (let i = 0; i < trackIds.length; i += 50) {
            const res = await spotifyApi.getTracks(trackIds.slice(i, i + 50));
            for (const t of (res.body as any).tracks || []) {
                if (!t) continue;
                byId.set(t.id, {
                    title: t.name,
                    artist_name: (t.artists || []).map((x: any) => x.name).join(', '),
                    image_url: t.album?.images?.[0]?.url || null,
                    release_date: t.album?.release_date || null,
                });
            }
        }
    } catch {
        return rows; // quota etc: list still works without jackets
    }

    const enriched = rows.map((r) => {
        const patch = r.spotify_id ? byId.get(r.spotify_id) : undefined;
        return patch ? { ...r, ...patch } : r;
    });
    // Cache back so the next list load needs no Spotify call
    await Promise.all(
        enriched
            .filter((r) => r.spotify_id && byId.has(r.spotify_id))
            .map((r) =>
                linkInboxDb
                    .from('link_inbox')
                    .update({
                        title: r.title,
                        artist_name: r.artist_name,
                        image_url: r.image_url,
                        release_date: r.release_date,
                    })
                    .eq('id', r.id)
            )
    ).catch(() => {});
    return enriched;
}

// ---------------------------------------------------------------------------
// Row helpers for /api/link-inbox/:id/*
// ---------------------------------------------------------------------------

export async function getLinkInboxRow(id: string): Promise<LinkInboxRow | null> {
    const { data, error } = await linkInboxDb
        .from('link_inbox')
        .select('*')
        .eq('id', id)
        .maybeSingle();
    if (error) throw error;
    return (data as LinkInboxRow) || null;
}

export async function updateLinkInboxRow(
    id: string,
    patch: Record<string, unknown>
): Promise<LinkInboxRow> {
    const { data, error } = await linkInboxDb
        .from('link_inbox')
        .update({ ...patch, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('*')
        .single();
    if (error) throw error;
    return data as LinkInboxRow;
}

// Hard delete one row (any status). Returns false when no row matched.
// Unlike dismiss, nothing is kept, so re-sharing the same link later
// creates a fresh pending row.
export async function deleteLinkInboxRow(id: string): Promise<boolean> {
    const { data, error } = await linkInboxDb
        .from('link_inbox')
        .delete()
        .eq('id', id)
        .select('id')
        .maybeSingle();
    if (error) throw error;
    return !!data;
}

export interface DoneLinkInboxCounts {
    tanked: number;
    dismissed: number;
    total: number;
}

// Counts for the 済みを掃除 confirm dialog. Head-only count queries,
// no row fetch (and no Spotify enrichment) needed.
export async function countDoneLinkInboxRows(): Promise<DoneLinkInboxCounts> {
    const countFor = async (status: 'tanked' | 'dismissed'): Promise<number> => {
        const { count, error } = await linkInboxDb
            .from('link_inbox')
            .select('id', { count: 'exact', head: true })
            .eq('status', status);
        if (error) throw error;
        return count ?? 0;
    };
    const [tanked, dismissed] = await Promise.all([countFor('tanked'), countFor('dismissed')]);
    return { tanked, dismissed, total: tanked + dismissed };
}

// Hard-delete every tanked + dismissed row. The status filter is the
// guard: pending rows can never match, so un-triaged links are safe.
export async function cleanupDoneLinkInboxRows(): Promise<number> {
    const { data, error } = await linkInboxDb
        .from('link_inbox')
        .delete()
        .in('status', ['tanked', 'dismissed'])
        .select('id');
    if (error) throw error;
    return (data || []).length;
}
