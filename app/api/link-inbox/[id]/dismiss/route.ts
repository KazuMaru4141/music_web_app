import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
    getLinkInboxRow,
    updateLinkInboxRow,
} from '@/lib/link-inbox/server';

// POST /api/link-inbox/:id/dismiss — スルー (row is kept for dedupe)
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
        const item = await updateLinkInboxRow(id, {
            status: 'dismissed',
            dismissed_at: new Date().toISOString(),
        });
        return NextResponse.json({ item });
    } catch (error: any) {
        console.error('Link inbox dismiss failed:', error);
        return NextResponse.json({ error: error?.message || 'dismiss failed' }, { status: 500 });
    }
}
