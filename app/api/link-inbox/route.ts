import { NextRequest, NextResponse } from 'next/server';
import {
    classifyService,
    extractUrls,
    isShortLink,
    isXPostUrl,
    parseSpotifyRef,
    type SourceService,
    type SpotifyRef,
} from '@/lib/link-inbox/parse';
import {
    checkLinkInboxAuth,
    enrichConfirmedRows,
    fetchLinkMetadata,
    fetchXPostMetadata,
    findRowBySpotifyId,
    linkInboxDb,
    pickAutoResolveCandidate,
    resolveRedirect,
    searchCandidates,
    type LinkInboxCandidate,
    type LinkInboxRow,
    type LinkMetadata,
    type XPostMetadata,
} from '@/lib/link-inbox/server';

// ---------------------------------------------------------------------------
// Link inbox: "後でチェック" links shared from anywhere (X / AOTY /
// Apple Music / YouTube / Spotify / ...) land here and are triaged in
// DIVE > Inbox > リンク. Spec: docs/specs/app-spec.md (リンクInbox).
//
// POST /api/link-inbox  { title?, text?, url?, source? }
//   Saves one row. Spotify links are confirmed immediately. Other
//   services get lightweight metadata (og:title / oEmbed / iTunes
//   lookup), then one Spotify candidate search: when the top
//   candidate matches artist + album exactly (strict, see parse.ts
//   isAutoResolvableCandidate) the row is auto-confirmed, otherwise
//   the candidates are stored for the list UI picker. Search failure
//   never fails the save; the list UI searches again later.
// GET  /api/link-inbox?status=pending
//   Rows newest-updated first, plus total count.
// ---------------------------------------------------------------------------

export async function GET(req: NextRequest) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;

    const status = req.nextUrl.searchParams.get('status') || 'pending';
    if (!['pending', 'tanked', 'dismissed'].includes(status)) {
        return NextResponse.json({ error: 'invalid status' }, { status: 400 });
    }

    const { data, error, count } = await linkInboxDb
        .from('link_inbox')
        .select('*', { count: 'exact' })
        .eq('status', status)
        .order('updated_at', { ascending: false })
        .limit(200);

    if (error) {
        console.error('Link inbox fetch failed:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const rows = await enrichConfirmedRows((data || []) as LinkInboxRow[]);
    return NextResponse.json({ total: count ?? rows.length, items: rows });
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json().catch(() => ({}));
        const title = typeof body?.title === 'string' ? body.title.trim() : '';
        const text = typeof body?.text === 'string' ? body.text.trim() : '';
        const url = typeof body?.url === 'string' ? body.url.trim() : '';
        const source = ['share', 'extension', 'manual'].includes(body?.source)
            ? body.source
            : 'manual';

        const denied = checkLinkInboxAuth(req, source);
        if (denied) return denied;

        if (!title && !text && !url) {
            return NextResponse.json({ error: 'empty' }, { status: 400 });
        }

        const urls = extractUrls(url, text, title);
        if (urls.length === 0 && !title && !text) {
            return NextResponse.json({ error: 'empty' }, { status: 400 });
        }

        // --- Resolve what was shared -------------------------------------
        // Priority: Spotify ref > short link to Spotify > other service
        // link > X post URL alone > plain text.
        let spotifyRef: SpotifyRef | null = null;
        let sourceUrl: string | null = null;
        let service: SourceService = 'other';

        for (const u of urls) {
            const ref = parseSpotifyRef(u);
            if (ref) {
                spotifyRef = ref;
                sourceUrl = u;
                service = 'spotify';
                break;
            }
        }

        if (!spotifyRef) {
            for (const u of urls) {
                if (!isShortLink(u)) continue;
                const resolved = await resolveRedirect(u);
                const ref = resolved ? parseSpotifyRef(resolved) : null;
                if (ref && resolved) {
                    spotifyRef = ref;
                    sourceUrl = resolved;
                    service = 'spotify';
                    break;
                }
                // Unresolved short link: keep it as the source so the
                // row can still be triaged by hand.
                if (!sourceUrl) {
                    sourceUrl = resolved || u;
                    service = classifyService(sourceUrl);
                }
            }
        }

        if (!spotifyRef && !sourceUrl) {
            // Prefer a non-X link (AOTY / Apple Music / ...) over the
            // X post URL that carried it.
            const nonX = urls.find((u) => !isXPostUrl(u));
            const picked = nonX || urls[0] || null;
            if (picked) {
                sourceUrl = picked;
                service = classifyService(picked);
            }
        }

        // --- X post body via official oEmbed ----------------------------
        // The X app share sheet sends only the post URL; embedded
        // Spotify cards are not included. Recover the body text (and
        // any links inside it) through oEmbed. The post page itself
        // is never fetched. Failure just leaves the row unresolved.
        let xPost: XPostMetadata | null = null;
        if (!spotifyRef) {
            const xUrl = urls.find((u) => isXPostUrl(u));
            if (xUrl && (!sourceUrl || isXPostUrl(sourceUrl))) {
                xPost = await fetchXPostMetadata(xUrl);
                if (xPost) {
                    let fallback: { url: string; service: SourceService } | null = null;
                    for (const u of xPost.urls) {
                        const ref = parseSpotifyRef(u);
                        if (ref) {
                            spotifyRef = ref;
                            sourceUrl = u;
                            service = 'spotify';
                            break;
                        }
                        if (!isShortLink(u)) {
                            if (!fallback && !isXPostUrl(u) && classifyService(u) !== 'x') {
                                fallback = { url: u, service: classifyService(u) };
                            }
                            continue;
                        }
                        const resolved = await resolveRedirect(u);
                        const resolvedRef = resolved ? parseSpotifyRef(resolved) : null;
                        if (resolvedRef && resolved) {
                            spotifyRef = resolvedRef;
                            sourceUrl = resolved;
                            service = 'spotify';
                            break;
                        }
                        // pic.twitter.com cards resolve back to x.com; ignore.
                        if (
                            resolved &&
                            !fallback &&
                            classifyService(resolved) !== 'x'
                        ) {
                            fallback = { url: resolved, service: classifyService(resolved) };
                        }
                    }
                    if (!spotifyRef && fallback) {
                        sourceUrl = fallback.url;
                        service = fallback.service;
                    }
                    if (!spotifyRef && !fallback) {
                        sourceUrl = xUrl;
                        service = 'x';
                    }
                }
            }
        }

        // --- Duplicate check ---------------------------------------------
        const dupQuery = linkInboxDb.from('link_inbox').select('*');
        let existing: LinkInboxRow | null = null;
        if (spotifyRef) {
            const { data } = await dupQuery.eq('spotify_id', spotifyRef.id).limit(1);
            existing = (data?.[0] as LinkInboxRow) || null;
        }
        if (!existing && sourceUrl) {
            const { data } = await linkInboxDb
                .from('link_inbox')
                .select('*')
                .eq('source_url', sourceUrl)
                .limit(1);
            existing = (data?.[0] as LinkInboxRow) || null;
        }

        if (existing) {
            if (existing.status === 'dismissed') {
                const { data, error } = await linkInboxDb
                    .from('link_inbox')
                    .update({
                        status: 'pending',
                        dismissed_at: null,
                        updated_at: new Date().toISOString(),
                    })
                    .eq('id', existing.id)
                    .select('*')
                    .single();
                if (error) throw error;
                return NextResponse.json({ item: data, duplicate: true, restored: true });
            }
            return NextResponse.json({ item: existing, duplicate: true });
        }

        // --- Lightweight metadata for non-Spotify links ------------------
        let meta: LinkMetadata | null = null;
        if (!spotifyRef && sourceUrl) {
            meta =
                service === 'x' && xPost
                    ? {
                          title: xPost.title,
                          artist: null,
                          image: null,
                          releaseDate: null,
                          searchQuery: xPost.searchQuery,
                          candidateType: null,
                          unsupportedReason: null,
                      }
                    : await fetchLinkMetadata(sourceUrl, service, title || null);
        }

        const unsupportedReason =
            spotifyRef && (spotifyRef.type === 'playlist' || spotifyRef.type === 'artist')
                ? spotifyRef.type === 'playlist'
                    ? 'プレイリスト（対象外）'
                    : 'アーティスト（対象外）'
                : meta?.unsupportedReason || null;

        // --- One candidate search + strict auto-resolve ------------------
        // Unresolved rows get a single Spotify search here. Only an
        // exact artist + album match (album_type 'album', year match
        // when known, no edition drift) confirms the row; Tank add
        // stays a manual UI action. Any failure (no token, quota,
        // timeout) just saves the row unresolved, as before.
        let candidates: LinkInboxCandidate[] | null = null;
        let autoCandidate: LinkInboxCandidate | null = null;
        const searchQuery = meta?.searchQuery || title || null;
        if (!spotifyRef && !unsupportedReason && searchQuery) {
            try {
                const result = await searchCandidates(
                    searchQuery,
                    meta?.candidateType || null
                );
                if (!('error' in result)) {
                    candidates = result.candidates;
                    autoCandidate = pickAutoResolveCandidate(
                        {
                            artist: meta?.artist || null,
                            title: meta?.title || title || xPost?.title || null,
                            searchQuery,
                            releaseDate: meta?.releaseDate || null,
                        },
                        candidates
                    );
                }
            } catch {
                candidates = null;
                autoCandidate = null;
            }
        }

        if (autoCandidate) {
            // Same duplicate rule as a directly shared Spotify link:
            // never create a second row for a confirmed id.
            const dup = await findRowBySpotifyId(autoCandidate.id);
            if (dup) {
                if (dup.status === 'dismissed') {
                    const { data, error } = await linkInboxDb
                        .from('link_inbox')
                        .update({
                            status: 'pending',
                            dismissed_at: null,
                            updated_at: new Date().toISOString(),
                        })
                        .eq('id', dup.id)
                        .select('*')
                        .single();
                    if (error) throw error;
                    return NextResponse.json({
                        item: data,
                        duplicate: true,
                        restored: true,
                        auto_resolved: true,
                    });
                }
                return NextResponse.json({
                    item: dup,
                    duplicate: true,
                    auto_resolved: true,
                });
            }
        }

        const row = {
            source_url: sourceUrl,
            title: autoCandidate?.name || meta?.title || title || xPost?.title || null,
            raw_text: text || xPost?.text || null,
            artist_name: autoCandidate?.artist || meta?.artist || null,
            image_url: autoCandidate?.image || meta?.image || null,
            release_date: autoCandidate?.release_date || meta?.releaseDate || null,
            search_query: searchQuery,
            candidate_type: meta?.candidateType || null,
            spotify_id: spotifyRef?.id || autoCandidate?.id || null,
            spotify_type: spotifyRef?.type || (autoCandidate ? 'album' : null),
            source_service: service,
            unsupported_reason: unsupportedReason,
            candidates,
            status: 'pending',
            source,
        };

        const { data, error } = await linkInboxDb
            .from('link_inbox')
            .insert(row)
            .select('*')
            .single();
        if (error) throw error;

        return NextResponse.json({
            item: data,
            duplicate: false,
            auto_resolved: !!autoCandidate,
        });
    } catch (error: any) {
        console.error('Link inbox POST failed:', error);
        return NextResponse.json(
            { error: error?.message || 'Failed to save to link inbox' },
            { status: 500 }
        );
    }
}
