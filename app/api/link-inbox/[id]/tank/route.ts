import { NextRequest, NextResponse } from 'next/server';
import { POST as albumTankPost } from '@/app/api/album-tank/route';
import {
    checkLinkInboxAuth,
    getLinkInboxRow,
    updateLinkInboxRow,
} from '@/lib/link-inbox/server';

// POST /api/link-inbox/:id/tank
// Hand the confirmed album/track to the existing /api/album-tank rules
// (album: top-3 popular unrated, >=1min, no backfill; track: as-is)
// by invoking that route handler directly, then mark the row tanked.
//
// Outcomes:
//   added > 0                     -> tanked, { added }
//   already in AlbumTank (track)  -> tanked, { added: 0, already: true }
//   no unrated tracks (album)     -> tanked, { added: 0, zero_unrated: true }
//                                    (UI shows 未再生0曲（追加なし）)
//   single/EP skipped by tank API -> stays pending, 422 with reason
//   401 from tank API             -> stays pending, 401 再ログイン案内
export async function POST(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const { id } = await params;
        const row = await getLinkInboxRow(id);
        if (!row) return NextResponse.json({ error: 'not found' }, { status: 404 });
        if (!row.spotify_id || (row.spotify_type !== 'album' && row.spotify_type !== 'track')) {
            return NextResponse.json(
                { error: '未確定のためTankへ送れません' },
                { status: 400 }
            );
        }
        if (row.status === 'tanked') {
            return NextResponse.json({ item: row, added: 0, already: true });
        }

        const payload =
            row.spotify_type === 'album'
                ? { album_ids: [row.spotify_id] }
                : { track_ids: [row.spotify_id] };
        const tankReq = new NextRequest(new URL('/api/album-tank', req.nextUrl.origin), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const tankRes = await albumTankPost(tankReq);
        const data = await tankRes.json().catch(() => ({}));

        if (tankRes.status === 401) {
            return NextResponse.json(
                { error: 'DeepDiveに再ログインして' },
                { status: 401 }
            );
        }
        if (!tankRes.ok) {
            return NextResponse.json(
                { error: data?.error || 'AlbumTank failed' },
                { status: 502 }
            );
        }

        const result = (data.results || [])[0] || {};
        if (result.status === 'error') {
            return NextResponse.json(
                { error: result.reason || 'AlbumTank failed' },
                { status: 502 }
            );
        }
        if (
            result.status === 'skipped' &&
            typeof result.reason === 'string' &&
            result.reason.startsWith('type is')
        ) {
            // single / EP: album mode refuses. Keep pending so the user
            // can dismiss it or re-search; do not silently drop it.
            return NextResponse.json(
                { error: `シングル/EPのためAlbumTank対象外です（${result.reason}）` },
                { status: 422 }
            );
        }

        const added = typeof result.added === 'number' ? result.added : 0;
        const zeroUnrated =
            row.spotify_type === 'album' && result.status === 'skipped' && added === 0;
        const already =
            row.spotify_type === 'track' && result.status === 'skipped' && added === 0;

        const item = await updateLinkInboxRow(id, {
            status: 'tanked',
            tanked_at: new Date().toISOString(),
        });
        return NextResponse.json({ item, added, zero_unrated: zeroUnrated, already });
    } catch (error: any) {
        console.error('Link inbox tank failed:', error);
        return NextResponse.json({ error: error?.message || 'tank failed' }, { status: 500 });
    }
}
