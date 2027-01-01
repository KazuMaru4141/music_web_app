import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
    cleanupDoneLinkInboxRows,
    countDoneLinkInboxRows,
} from '@/lib/link-inbox/server';

// 済み一括掃除: archive tanked + dismissed rows (status='archived',
// logical delete) so machine re-ingest cannot resurrect them.
// Pending rows are never touched; archived rows are not counted.
// GET  /api/link-inbox/cleanup — counts only, for the confirm dialog
// POST /api/link-inbox/cleanup — archive and return how many went
// (response keeps the legacy `deleted` field for the current UI)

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
        const archived = await cleanupDoneLinkInboxRows();
        return NextResponse.json({ deleted: archived, archived });
    } catch (error: any) {
        console.error('Link inbox cleanup failed:', error);
        return NextResponse.json({ error: error?.message || 'cleanup failed' }, { status: 500 });
    }
}
