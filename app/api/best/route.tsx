import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// GET /api/best?year=2026
// Annual-best candidates: albums released in the eligibility window
// (Dec 1 of year-1 .. Nov 30 of year), scored 60+, albums only,
// ordered by score desc.
// Albums table columns (verified against lib/supabase.ts):
//   id / title / image_url / release_date / type / score / artist_id
//   -> artist name lives in the artists table, joined via artist_id
// ---------------------------------------------------------------------------
export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const now = new Date();
    const allTime = searchParams.get('year') === 'all';
    const parsed = parseInt(searchParams.get('year') || '', 10);
    const year = Number.isFinite(parsed) ? parsed : now.getFullYear();

    const from = `${year - 1}-12-01`;
    const to = `${year}-11-30`;

    let query = supabase
        .from('albums')
        .select('*, artists(name)')
        .gte('score', 60)
        .order('score', { ascending: false });
    if (!allTime) {
        query = query.gte('release_date', from).lte('release_date', to);
    } else {
        query = query.limit(100);
    }
    const { data, error } = await query;

    if (error) {
        console.error('Best candidates fetch failed:', error);
        return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const matched = (data || [])
        // Albums only (exclude singles / EPs / compilations when the
        // type column is populated; rows without a type are kept)
        .filter((a: any) => {
            const t = a.type;
            return !t || String(t).toLowerCase() === 'album';
        });
    const total = matched.length;
    // Full list (a Top-100 cap was tried on 2026-12-01 and reverted
    // the same day - albums just outside the Top 100 matter too.
    // A "show more" toggle may come back later if wanted.)
    const albums = matched
        .map((a: any) => ({
            id: a.id,
            name: a.title,
            artist: a.artists?.name ?? '',
            image: a.image_url ?? null,
            score: a.score,
            release_date: a.release_date,
            genre: a.genre ?? null,
            url: a.url ?? `https://open.spotify.com/album/${a.id}`,
        }));

    return NextResponse.json({ year: allTime ? 'all' : year, from, to, total, albums });
}
