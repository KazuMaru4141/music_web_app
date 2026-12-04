import { NextRequest, NextResponse } from 'next/server';

// Temporary debug endpoint (track-switch freeze investigation).
// Placement: app/api/debug/log/route.ts
// Receives NowPlaying client events and writes them to the Vercel
// runtime logs as [NPLOG] lines so a freeze can be reconstructed
// afterwards. Remove together with the npLog calls when done.
export async function POST(req: NextRequest) {
    try {
        const body = await req.json();
        console.log('[NPLOG]', JSON.stringify(body));
    } catch {
        console.log('[NPLOG]', 'unparseable body');
    }
    return NextResponse.json({ ok: true });
}
