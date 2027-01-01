import { NextRequest, NextResponse } from 'next/server';
import { isXPostUrl } from '@/lib/link-inbox/parse';
import {
    checkLinkInboxAuth,
    confirmRowWithMerge,
    fetchXPostMetadata,
    getLinkInboxRow,
    pickAutoResolveCandidate,
    searchCandidates,
    updateLinkInboxRow,
    type LinkInboxCandidate,
    type LinkInboxRow,
} from '@/lib/link-inbox/server';

// POST /api/link-inbox/:id/search  { query?, auto_only? }
// Spotify candidate search for one unresolved row (album first, track
// as fallback; track first when the source was a track link).
// Results are stored in candidates. No retries on quota errors.
// When the top candidate matches artist + album exactly (strict,
// see parse.ts isAutoResolvableCandidate) the row is auto-confirmed
// and the response carries auto_resolved: true. Tank stays manual.
// auto_only evaluates already-stored candidates without a Spotify
// call (list-open check for rows searched before auto-resolve, or
// whose share-time search failed); candidates stored before the
// album_type field existed fall through to one fresh search.
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const { id } = await params;
        const body = await req.json().catch(() => ({}));
        const row = await getLinkInboxRow(id);
        if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 });
        if (row.spotify_id) {
            return NextResponse.json({ error: 'already resolved' }, { status: 400 });
        }
        let query =
            (typeof body?.query === 'string' && body.query.trim()) ||
            row.search_query ||
            row.title ||
            '';
        // Rows shared from X before oEmbed support (or when it failed
        // at save time) may only carry the post URL. Recover the body
        // text now so the candidate search has something to work with.
        // Existing title/search_query values are never overwritten.
        const patch: Record<string, unknown> = {};
        if (
            (!query || /^https?:\/\//i.test(query)) &&
            row.source_url &&
            isXPostUrl(row.source_url)
        ) {
            const xPost = await fetchXPostMetadata(row.source_url);
            if (xPost?.searchQuery) {
                query = xPost.searchQuery;
                if (!row.title || /^https?:\/\//i.test(row.title)) {
                    patch.title = xPost.title;
                }
                if (!row.raw_text) patch.raw_text = xPost.text;
            }
        }
        if (!query || /^https?:\/\//i.test(query)) {
            return NextResponse.json({ error: '検索クエリがありません' }, { status: 400 });
        }

        const source = {
            artist: row.artist_name,
            title: (patch.title as string | undefined) || row.title,
            searchQuery: query,
            releaseDate: row.release_date,
        };

        // Confirm + persist when the top candidate is an exact match
        // and no other row already holds that Spotify id (duplicate
        // rows are never created by auto-resolve).
        const tryAutoResolve = async (
            candidates: LinkInboxCandidate[]
        ): Promise<{ item: LinkInboxRow; merged: boolean; outcome: string } | null> => {
            const auto = pickAutoResolveCandidate(source, candidates);
            if (!auto) return null;
            // 後追い合体: if another row already holds this id, merge
            // into it instead of confirming a duplicate.
            const result = await confirmRowWithMerge(
                { ...row, ...patch } as LinkInboxRow,
                auto.id,
                'album',
                {
                    title: auto.name,
                    artist_name: auto.artist,
                    image_url: auto.image,
                    release_date: auto.release_date,
                },
                candidates
            );
            if (!result.merged && (patch.title || patch.raw_text)) {
                const item = await updateLinkInboxRow(id, {
                    ...patch,
                    search_query: query,
                });
                return { item, merged: false, outcome: result.outcome };
            }
            return result;
        };

        // Stored candidates with album_type can be judged offline.
        const stored = row.candidates || [];
        if (
            body?.auto_only &&
            stored.length > 0 &&
            stored[0].album_type !== undefined
        ) {
            const resolved = await tryAutoResolve(stored);
            return NextResponse.json({
                item: resolved?.item || row,
                candidates: stored,
                auto_resolved: !!resolved,
                merged: resolved?.merged || false,
                outcome: resolved?.outcome,
                merged_from: resolved?.merged ? id : undefined,
            });
        }

        const result = await searchCandidates(query, row.candidate_type);
        if ('error' in result) {
            return NextResponse.json({ error: result.error }, { status: result.status });
        }
        const autoResolved = await tryAutoResolve(result.candidates);
        if (autoResolved) {
            return NextResponse.json({
                item: autoResolved.item,
                candidates: result.candidates,
                auto_resolved: true,
                merged: autoResolved.merged,
                outcome: autoResolved.outcome,
                merged_from: autoResolved.merged ? id : undefined,
            });
        }
        const item = await updateLinkInboxRow(id, {
            ...patch,
            candidates: result.candidates,
            search_query: query,
        });
        return NextResponse.json({
            item,
            candidates: result.candidates,
            auto_resolved: false,
        });
    } catch (error: any) {
        console.error('Link inbox search failed:', error);
        return NextResponse.json({ error: error?.message || 'search failed' }, { status: 500 });
    }
}
