import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

// GET /api/featured-artists
// Names of artists who have at least one hearted (featured) album or an
// album scoring >= 60. Used by the weekly upcoming-release collector to
// decide whose announced albums belong on the release calendar.

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export async function GET() {
    const artistIds = new Set<string>();
    let from = 0;
    for (;;) {
        const { data, error } = await supabaseAdmin
            .from('albums')
            .select('artist_id')
            .or('is_featured.eq.true,score.gte.60')
            .not('artist_id', 'is', null)
            .range(from, from + 999);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        for (const row of data ?? []) if (row.artist_id) artistIds.add(row.artist_id);
        if (!data || data.length < 1000) break;
        from += 1000;
    }

    const names = new Set<string>();
    const ids = [...artistIds];
    for (let i = 0; i < ids.length; i += 100) {
        const { data, error } = await supabaseAdmin
            .from('artists')
            .select('name')
            .in('id', ids.slice(i, i + 100));
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        for (const row of data ?? []) if (row.name) names.add(row.name);
    }

    const { data: muted } = await supabaseAdmin.from('muted_artists').select('artist_name');
    for (const row of muted ?? []) if (row.artist_name) names.delete(row.artist_name);

    return NextResponse.json({ count: names.size, artists: [...names].sort() });
}
