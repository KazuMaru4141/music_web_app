import { NextRequest, NextResponse } from 'next/server';
import { saveLikedSong, findSongForTrack } from '@/lib/supabase';

// POST /api/player/rate-track { track, rating }
// Rates an arbitrary track (not necessarily the one playing) from the
// NowPlaying track-list accordion. rating is an integer 0-6
// (0 = clear back to unrated, 6 = TIMELESS).
// Plain web endpoint like /api/player/like: no HUB_API_KEY involved,
// the key never reaches the browser.
export async function POST(req: NextRequest) {
    try {
        const body = await req.json().catch(() => null);
        const track = body?.track;
        const rating = body?.rating;
        if (!track?.id || !track?.name || !Number.isInteger(rating) || rating < 0 || rating > 6) {
            return NextResponse.json({ error: 'Missing track or invalid rating' }, { status: 400 });
        }

        if (rating === 0) {
            // Clearing an unregistered track must not create a junk row.
            const existing = await findSongForTrack(track).catch(() => null);
            if (!existing) {
                return NextResponse.json({ success: true, album_score: null, status: 'absent' });
            }
        }

        const result = await saveLikedSong(track, rating);
        return NextResponse.json({
            success: true,
            status: result.status,
            album_score: (result as any).albumScore ?? null,
        });
    } catch (error) {
        console.error('Rate-track API Error:', error);
        return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
    }
}
