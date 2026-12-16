import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// GET /api/audit-titles?offset=0&limit=500
// Read-only audit of low-score (<60) albums: compares DB title / release
// year against Spotify's real metadata and reports mismatches.
// Chunked by offset so each call stays small. No writes.
// ---------------------------------------------------------------------------

function normalizeTitle(s: string): string {
    return (s || '')
        .normalize('NFKD')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

export async function GET(req: NextRequest) {
    const offset = Math.max(0, parseInt(req.nextUrl.searchParams.get('offset') || '0', 10) || 0);
    const limit = Math.min(1000, Math.max(1, parseInt(req.nextUrl.searchParams.get('limit') || '500', 10) || 500));

    const supabase = createClient(
        (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );

    const { data: rows, count, error } = await supabase
        .from('albums')
        .select('id, title, release_date, score', { count: 'exact' })
        .lt('score', 60)
        .order('id', { ascending: true })
        .range(offset, offset + limit - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const accessToken = await getValidAccessToken().catch(() => null);
    if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    spotifyApi.setAccessToken(accessToken);

    const mismatches: any[] = [];
    const missing: string[] = [];
    const list = rows || [];
    for (let i = 0; i < list.length; i += 20) {
        const chunk = list.slice(i, i + 20);
        const res = await spotifyApi.getAlbums(chunk.map((r: any) => r.id));
        const byId = new Map((res.body.albums || []).filter(Boolean).map((a: any) => [a.id, a]));
        for (const r of chunk) {
            const sp = byId.get(r.id);
            if (!sp) { missing.push(r.id); continue; }
            const titleBad = normalizeTitle(r.title) !== normalizeTitle(sp.name);
            const dbYear = r.release_date ? String(r.release_date).slice(0, 4) : null;
            const spYear = sp.release_date ? String(sp.release_date).slice(0, 4) : null;
            const yearBad = !!dbYear && !!spYear && dbYear !== spYear;
            if (titleBad || yearBad) {
                mismatches.push({
                    id: r.id, score: r.score,
                    db_title: r.title, spotify_title: sp.name,
                    db_release_date: r.release_date, spotify_release_date: sp.release_date,
                    artist: sp.artists?.[0]?.name || null,
                });
            }
        }
    }

    return NextResponse.json({
        total_low_score: count, offset, checked: list.length,
        mismatch_count: mismatches.length, missing_count: missing.length,
        mismatches, missing,
    });
}

// POST /api/audit-titles { rows: [{id, db_title, spotify_title,
//   db_release_date, spotify_release_date}] }
// Applies title/date fixes, guarded by the current DB title so rows that
// changed since the audit are left alone.
export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const rows = Array.isArray(body?.rows) ? body.rows.slice(0, 500) : [];
    if (rows.length === 0) return NextResponse.json({ error: 'rows is required' }, { status: 400 });

    const supabase = createClient(
        (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );

    let updated = 0;
    let skipped = 0;
    for (const r of rows) {
        const patch: any = {};
        if (r.spotify_title && normalizeTitle(r.db_title) !== normalizeTitle(r.spotify_title)) {
            patch.title = r.spotify_title;
        }
        if (r.db_release_date && r.spotify_release_date &&
            String(r.spotify_release_date).slice(0, 4) !== '0000' &&
            String(r.db_release_date).slice(0, 4) !== String(r.spotify_release_date).slice(0, 4)) {
            let d = String(r.spotify_release_date);
            if (d.length === 4) d += '-01-01';
            else if (d.length === 7) d += '-01';
            patch.release_date = d;
        }
        if (Object.keys(patch).length === 0) { skipped++; continue; }
        const { data, error } = await supabase
            .from('albums')
            .update(patch)
            .eq('id', r.id)
            .eq('title', r.db_title)
            .select('id');
        if (error) { skipped++; continue; }
        if (data && data.length > 0) updated++; else skipped++;
    }
    return NextResponse.json({ updated, skipped });
}
