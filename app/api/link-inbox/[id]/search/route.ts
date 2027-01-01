import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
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
        const query =
            (typeof body?.query === 'string' && body.query.trim()) ||
            row.search_query ||
            row.title ||
            '';
        if (!query) {
            return NextResponse.json({ error: '検索クエリがありません' }, { status: 400 });
        }
        const result = await searchCandidates(query, row.candidate_type);
        if ('error' in result) {
            return NextResponse.json({ error: result.error }, { status: result.status });
        }
        const item = await updateLinkInboxRow(id, {
            candidates: result.candidates,
            search_query: query,
        });
        return NextResponse.json({ item, candidates: result.candidates });
    } catch (error: any) {
        console.error('Link inbox search failed:', error);
        return NextResponse.json({ error: error?.message || 'search failed' }, { status: 500 });
    }
}
