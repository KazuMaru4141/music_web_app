import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// /api/upcoming
// GET  -> upcoming releases from today (JST) for the next `days` (default 45),
//         date ascending. Also includes releases from the past 7 days so
//         just-released albums stay visible briefly.
// POST -> upsert rows: { rows: [{artist_name, title, release_date,
//         source?, spotify_album_id?, note?}] } (weekly collector writes here)
// ---------------------------------------------------------------------------

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

function jstDate(offsetDays: number): string {
    const now = new Date(Date.now() + 9 * 60 * 60 * 1000 + offsetDays * 24 * 60 * 60 * 1000);
    return now.toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
    const days = Math.min(180, Math.max(1, Number(req.nextUrl.searchParams.get('days')) || 45));
    const { data, error } = await supabaseAdmin
        .from('upcoming_releases')
        .select('id, artist_name, title, release_date, source, spotify_album_id, note')
        .gte('release_date', jstDate(-7))
        .lte('release_date', jstDate(days))
        .order('release_date', { ascending: true })
        .order('artist_name', { ascending: true });
    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ today: jstDate(0), releases: data ?? [] });
}

export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const rows = Array.isArray(body?.rows) ? body.rows : null;
    if (!rows || rows.length === 0) {
        return NextResponse.json({ error: 'rows is required' }, { status: 400 });
    }
    const clean = rows
        .filter((r: any) => r?.artist_name && r?.title && r?.release_date)
        .map((r: any) => ({
            artist_name: String(r.artist_name),
            title: String(r.title),
            release_date: String(r.release_date),
            source: r.source ? String(r.source) : null,
            spotify_album_id: r.spotify_album_id ? String(r.spotify_album_id) : null,
            note: r.note ? String(r.note) : null,
        }));
    if (clean.length === 0) {
        return NextResponse.json({ error: 'no valid rows' }, { status: 400 });
    }
    // TBA -> title confirmed: remove stale TBA rows for same artist+date
    for (const r of clean) {
        if (r.title !== 'TBA') {
            await supabaseAdmin
                .from('upcoming_releases')
                .delete()
                .eq('artist_name', r.artist_name)
                .eq('release_date', r.release_date)
                .eq('title', 'TBA');
        }
    }
    const { data, error } = await supabaseAdmin
        .from('upcoming_releases')
        .upsert(clean, { onConflict: 'artist_name,title,release_date' })
        .select('id');
    if (error) {
        return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json({ upserted: data?.length ?? 0 });
}
