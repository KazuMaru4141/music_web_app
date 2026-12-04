import { createClient } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';

// GET /api/library
// Recent plays + totals + monthly counts for the Library page.
const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export async function GET(_req: NextRequest) {
    try {
        const [recentRes, totalRes, firstRes, monthsRes] = await Promise.all([
            supabaseAdmin
                .from('plays')
                .select('played_at, artist_name, track_title, album_title, spotify_track_id, source')
                .order('played_at', { ascending: false })
                .limit(50),
            supabaseAdmin.from('plays').select('id', { count: 'exact', head: true }),
            supabaseAdmin
                .from('plays')
                .select('played_at')
                .order('played_at', { ascending: true })
                .limit(1),
            supabaseAdmin.rpc('plays_by_month'),
        ]);

        if (recentRes.error) throw recentRes.error;
        if (monthsRes.error) throw monthsRes.error;

        const total = totalRes.count ?? 0;
        const firstPlayedAt = firstRes.data?.[0]?.played_at as string | undefined;

        // Daily average: total plays / days from the first JST play date to today (JST)
        let dailyAverage = 0;
        if (firstPlayedAt && total > 0) {
            const jst = (d: Date) => new Date(d.getTime() + 9 * 60 * 60 * 1000);
            const first = jst(new Date(firstPlayedAt));
            const today = jst(new Date());
            const days =
                Math.floor(
                    (Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()) -
                        Date.UTC(first.getUTCFullYear(), first.getUTCMonth(), first.getUTCDate())) /
                        86400000
                ) + 1;
            dailyAverage = Math.round((total / Math.max(days, 1)) * 10) / 10;
        }

        const byMonth = (monthsRes.data || []).map((m: any) => ({
            month: String(m.month_start).slice(0, 7),
            plays: Number(m.plays),
        }));
        const yearMap = new Map<string, number>();
        byMonth.forEach((m: { month: string; plays: number }) => {
            const y = m.month.slice(0, 4);
            yearMap.set(y, (yearMap.get(y) || 0) + m.plays);
        });
        const byYear = [...yearMap.entries()]
            .map(([year, plays]) => ({ year, plays }))
            .sort((a, b) => a.year.localeCompare(b.year));

        return NextResponse.json({
            total,
            dailyAverage,
            firstPlayedAt: firstPlayedAt || null,
            byMonth,
            byYear,
            recent: recentRes.data || [],
        });
    } catch (e: any) {
        console.error('Library API Error:', e);
        return NextResponse.json({ error: e.message || 'Failed to load library' }, { status: 500 });
    }
}
