import { NextRequest, NextResponse } from 'next/server';
import { isXPostUrl } from '@/lib/link-inbox/parse';
import {
    checkLinkInboxAuth,
    fetchXPostMetadata,
    getLinkInboxRow,
    searchCandidates,
    updateLinkInboxRow,
} from '@/lib/link-inbox/server';

// POST /api/link-inbox/:id/search  { query? }
// Spotify candidate search for one unresolved row (album first, track
// as fallback; track first when the source was a track link).
// Results are stored in candidates. No retries on quota errors.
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
        const result = await searchCandidates(query, row.candidate_type);
        if ('error' in result) {
            return NextResponse.json({ error: result.error }, { status: result.status });
        }
        const item = await updateLinkInboxRow(id, {
            ...patch,
            candidates: result.candidates,
            search_query: query,
        });
        return NextResponse.json({ item, candidates: result.candidates });
    } catch (error: any) {
        console.error('Link inbox search failed:', error);
        return NextResponse.json({ error: error?.message || 'search failed' }, { status: 500 });
    }
}
