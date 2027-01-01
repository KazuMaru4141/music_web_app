import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
    getLinkInboxRow,
    updateLinkInboxRow,
} from '@/lib/link-inbox/server';

// POST /api/link-inbox/:id/restore — Undo for dismiss (back to pending,
// updated_at bump puts it at the top of the list)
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
            status: 'pending',
            dismissed_at: null,
        });
        return NextResponse.json({ item });
    } catch (error: any) {
        console.error('Link inbox restore failed:', error);
        return NextResponse.json({ error: error?.message || 'restore failed' }, { status: 500 });
    }
}
