import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// /api/daily-picks
// GET  ?date=YYYY-MM-DD -> that day's morning picks (default: today JST;
//        falls back to the most recent day with picks)
// POST { date?, picks: [{kind, artist_name, title, spotify_album_id?, image_url?}] }
//        -> replaces that day's picks (morning-pick cron writes here)
// ---------------------------------------------------------------------------

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

function jstToday(): string {
    return new Date(Date.now() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export async function GET(req: NextRequest) {
    const date = req.nextUrl.searchParams.get('date') || jstToday();
    let { data, error } = await supabaseAdmin
        .from('daily_picks')
        .select('position, kind, artist_name, title, spotify_album_id, image_url')
        .eq('date', date)
        .order('position', { ascending: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    let usedDate = date;
    if (!data || data.length === 0) {
        const latest = await supabaseAdmin
            .from('daily_picks')
            .select('date')
            .order('date', { ascending: false })
            .limit(1);
        if (latest.data && latest.data.length > 0) {
            usedDate = latest.data[0].date;
            const retry = await supabaseAdmin
                .from('daily_picks')
                .select('position, kind, artist_name, title, spotify_album_id, image_url')
                .eq('date', usedDate)
                .order('position', { ascending: true });
            data = retry.data;
        }
    }
    return NextResponse.json({ date: usedDate, picks: data ?? [] });
}

export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const picks = Array.isArray(body?.picks) ? body.picks : null;
    if (!picks || picks.length === 0) {
        return NextResponse.json({ error: 'picks is required' }, { status: 400 });
    }
    const date = body?.date || jstToday();
    const rows = picks
        .filter((p: any) => p?.artist_name && p?.title)
        .map((p: any, i: number) => ({
            date,
            position: i + 1,
            kind: p.kind === 'relisten' ? 'relisten' : 'new',
            artist_name: String(p.artist_name),
            title: String(p.title),
            spotify_album_id: p.spotify_album_id ? String(p.spotify_album_id) : null,
            image_url: p.image_url ? String(p.image_url) : null,
        }));
    if (rows.length === 0) {
        return NextResponse.json({ error: 'no valid picks' }, { status: 400 });
    }
    await supabaseAdmin.from('daily_picks').delete().eq('date', date);
    const { data, error } = await supabaseAdmin.from('daily_picks').insert(rows).select('id');
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ date, saved: data?.length ?? 0 });
}
