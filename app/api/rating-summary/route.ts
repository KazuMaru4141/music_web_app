import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// GET /api/rating-summary?date=YYYY-MM-DD   (date in Asia/Tokyo; default today)
// Summarizes tracks whose rating was saved that day (songs.saved_at):
// counts per star value and the list of tracks rated 4 or above.
// Note: auto-★3 registrations are included in the ★3 count.
// ---------------------------------------------------------------------------

function jstDateString(d: Date): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Tokyo',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(d);
}

export async function GET(req: NextRequest) {
    try {
        const dateParam = req.nextUrl.searchParams.get('date');
        const date = dateParam && /^\d{4}-\d{2}-\d{2}$/.test(dateParam)
            ? dateParam
            : jstDateString(new Date());

        // JST day boundaries expressed in UTC.
        const start = new Date(`${date}T00:00:00+09:00`).toISOString();
        const end = new Date(new Date(`${date}T00:00:00+09:00`).getTime() + 24 * 60 * 60 * 1000).toISOString();

        const rows: any[] = [];
        let from = 0;
        for (;;) {
            const { data, error } = await supabase
                .from('songs')
                .select('id, title, rating, album_id, saved_at')
                .gte('saved_at', start)
                .lt('saved_at', end)
                .gt('rating', 0)
                .order('saved_at', { ascending: true })
                .range(from, from + 999);
            if (error) throw error;
            rows.push(...(data || []));
            if (!data || data.length < 1000) break;
            from += 1000;
        }

        const counts: Record<string, number> = {};
        for (const r of rows) {
            const key = String(Math.round(Number(r.rating)));
            counts[key] = (counts[key] || 0) + 1;
        }

        const highlights = rows.filter(r => Number(r.rating) >= 4);
        const albumIds = [...new Set(highlights.map(r => r.album_id).filter(Boolean))];
        const albumInfo = new Map<string, { title: string; artist: string }>();
        if (albumIds.length > 0) {
            const { data: albums, error } = await supabase
                .from('albums')
                .select('id, title, artist_id')
                .in('id', albumIds);
            if (error) throw error;
            const artistIds = [...new Set((albums || []).map(a => a.artist_id).filter(Boolean))];
            const artistNames = new Map<string, string>();
            if (artistIds.length > 0) {
                const { data: artists, error: aErr } = await supabase
                    .from('artists')
                    .select('id, name')
                    .in('id', artistIds);
                if (aErr) throw aErr;
                for (const a of artists || []) artistNames.set(a.id, a.name);
            }
            for (const a of albums || []) {
                albumInfo.set(a.id, {
                    title: a.title,
                    artist: a.artist_id ? artistNames.get(a.artist_id) || '' : '',
                });
            }
        }

        return NextResponse.json({
            date,
            total: rows.length,
            counts,
            highlights: highlights.map(r => ({
                rating: Number(r.rating),
                title: r.title,
                album: albumInfo.get(r.album_id)?.title || '',
                artist: albumInfo.get(r.album_id)?.artist || '',
                saved_at: r.saved_at,
            })),
        });
    } catch (error: any) {
        console.error('Rating Summary API Error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to build rating summary' },
            { status: 500 }
        );
    }
}
