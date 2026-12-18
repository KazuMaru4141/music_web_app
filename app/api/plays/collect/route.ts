import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getValidAccessToken } from '@/lib/spotify';
import { normalizeKey } from '@/lib/lastfm';

// ---------------------------------------------------------------------------
// POST /api/plays/collect
//
// App-side half of the hybrid play-count collection: fetch Spotify
// recently-played (latest 50) and upsert into the plays table, exactly
// like the GitHub Action collector (collect_recently_played.py) does.
// NowPlaying fires this on track change / app open / playback stop so
// play counts update in real time; the Action remains as the safety net
// for listening done while the app is closed.
//
// Writes are insert-only and idempotent: the unique index on
// (played_at, artist_key, track_key) plus ignoreDuplicates means any
// number of concurrent collectors (app tabs, devices, the Action)
// converge to the same row set. Row shape and key normalization MUST
// stay identical to collect_recently_played.py, otherwise the same play
// would land twice under different keys.
//
// The refresh token is shared with the Action collector, so the
// user-read-recently-played scope is already granted.
//
// Response: { fetched, inserted } - inserted counts rows that were not
// already present (PostgREST returns only actually-inserted rows when
// ignore-duplicates is combined with return=representation).
// ---------------------------------------------------------------------------

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

export async function POST() {
    try {
        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        const res = await fetch(
            'https://api.spotify.com/v1/me/player/recently-played?limit=50',
            { headers: { Authorization: `Bearer ${accessToken}` } }
        );
        if (!res.ok) {
            const body = await res.text();
            console.error('recently-played fetch error:', res.status, body);
            return NextResponse.json(
                { error: `recently-played fetch failed: ${res.status}` },
                { status: 502 }
            );
        }
        const payload = await res.json();
        const items: any[] = payload.items || [];

        const rows = items.map((item: any) => {
            const track = item.track || {};
            const album = track.album || {};
            const artists = (track.artists || [])
                .map((a: any) => a.name || '')
                .join(', ');
            const title = track.name || '';
            return {
                played_at: item.played_at,
                artist_name: artists,
                track_title: title,
                album_title: album.name ?? null,
                album_key: normalizeKey(album.name || ''),
                artist_key: normalizeKey(artists),
                track_key: normalizeKey(title),
                source: 'spotify',
                spotify_track_id: track.id ?? null,
                spotify_album_id: album.id ?? null,
            };
        });

        if (rows.length === 0) {
            return NextResponse.json({ fetched: 0, inserted: 0 });
        }

        const { data, error } = await supabaseAdmin
            .from('plays')
            .upsert(rows, {
                onConflict: 'played_at,artist_key,track_key',
                ignoreDuplicates: true,
            })
            .select('played_at');

        if (error) {
            console.error('plays upsert error:', error);
            return NextResponse.json(
                { error: 'plays upsert failed' },
                { status: 500 }
            );
        }

        return NextResponse.json({
            fetched: rows.length,
            inserted: data?.length ?? 0,
        });
    } catch (e) {
        console.error('plays collect error:', e);
        return NextResponse.json(
            { error: 'plays collect failed' },
            { status: 500 }
        );
    }
}
