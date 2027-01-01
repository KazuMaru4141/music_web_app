import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
    cleanupDoneLinkInboxRows,
    countDoneLinkInboxRows,
} from '@/lib/link-inbox/server';

// 済み一括掃除: hard-delete tanked + dismissed rows so they do not
// pile up in the table. Pending rows are never touched (the status
// filter lives in the server helpers).
// GET  /api/link-inbox/cleanup — counts only, for the confirm dialog
// POST /api/link-inbox/cleanup — delete and return how many went

export async function GET(req: NextRequest) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const counts = await countDoneLinkInboxRows();
        return NextResponse.json(counts);
    } catch (error: any) {
        console.error('Link inbox cleanup count failed:', error);
        return NextResponse.json({ error: error?.message || 'count failed' }, { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const deleted = await cleanupDoneLinkInboxRows();
        return NextResponse.json({ deleted });
    } catch (error: any) {
        console.error('Link inbox cleanup failed:', error);
        return NextResponse.json({ error: error?.message || 'cleanup failed' }, { status: 500 });
    }
}
