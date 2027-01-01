import { NextRequest, NextResponse } from 'next/server';
import {
    checkLinkInboxAuth,
    deleteLinkInboxRow,
} from '@/lib/link-inbox/server';

// DELETE /api/link-inbox/:id — 完全削除 (hard delete; re-sharing the
// same link afterwards creates a fresh row). Unlike dismiss, nothing
// is kept for dedupe.
export async function DELETE(
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> }
) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const { id } = await params;
        const deleted = await deleteLinkInboxRow(id);
        if (!deleted) return NextResponse.json({ error: 'not found' }, { status: 404 });
        return NextResponse.json({ deleted: true, id });
    } catch (error: any) {
        console.error('Link inbox delete failed:', error);
        return NextResponse.json({ error: error?.message || 'delete failed' }, { status: 500 });
    }
}
