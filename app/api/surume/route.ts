import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// GET /api/surume?period=all|year - surume radar candidates.
const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export async function GET(req: NextRequest) {
    try {
        const period = req.nextUrl.searchParams.get('period');
        const yearParam = req.nextUrl.searchParams.get('year');
        const year = yearParam && /^\d{4}$/.test(yearParam) ? Number(yearParam) : null;
        const since =
            period === 'year'
                ? new Date(Date.now() - 365 * 24 * 60 * 60 * 1000).toISOString()
                : null;
        const { data, error } = await supabaseAdmin.rpc('surume_candidates', {
            p_limit: 50,
            p_min_plays: period === 'year' ? 10 : 30,
            p_since: since,
            p_year: year,
        });
        if (error) throw error;
        return NextResponse.json({ albums: data ?? [] });
    } catch (e) {
        console.error('surume error:', e);
        return NextResponse.json({ error: 'Failed to load surume candidates' }, { status: 500 });
    }
}
