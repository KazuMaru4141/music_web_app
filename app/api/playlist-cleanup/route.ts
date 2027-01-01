import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';
import { TANKS } from '@/lib/link-inbox/unified';

// POST /api/playlist-cleanup { dry_run?: boolean } (default true)
// Daily cleanup for auto-generated listening playlists
// (DailyBlend / RecentNotRated / RecentFeatured; Tanks excluded).
// Removes tracks that were played after being added (>24h old), or that
// are already in PickTank or CatchTank (phase 1.5: both Tanks count as
// "in Tank", so CatchTank picks do not linger here for a second listen).
// Unheard tracks not in Tank are never removed.
const TARGETS = [
    { name: 'DailyBlend', id: '3froBa03Iq2n9QrBfcTfgL' },
    { name: 'RecentNotRated', id: '6Vhjo1N45ciwBWorczP9e5' },
    { name: 'RecentFeatured', id: '38oF3oTWsjjL0nTENu7VbL' },
];
const MIN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_REMOVALS = 300;

type Item = { trackId: string; name: string; artist: string; addedAt: string | null };

async function fetchItems(playlistId: string): Promise<Item[]> {
    const items: Item[] = [];
    let offset = 0;
    for (;;) {
        const res = await spotifyApi.getPlaylistTracks(playlistId, { limit: 100, offset });
        const page = res.body.items || [];
        for (const item of page as any[]) {
            if (item.track?.id) items.push({
                trackId: item.track.id,
                name: item.track.name || '',
                artist: item.track.artists?.[0]?.name || '',
                addedAt: item.added_at || null,
            });
        }
        if (page.length < 100) break;
        offset += 100;
    }
    return items;
}

async function fetchLastPlayed(trackIds: string[]): Promise<Map<string, string>> {
    const last = new Map<string, string>();
    for (let i = 0; i < trackIds.length; i += 100) {
        const chunk = trackIds.slice(i, i + 100);
        let from = 0;
        for (;;) {
            const { data, error } = await supabase
                .from('plays')
                .select('spotify_track_id, played_at')
                .in('spotify_track_id', chunk)
                .order('played_at', { ascending: false })
                .range(from, from + 999);
            if (error) throw error;
            for (const row of data || []) {
                if (row.spotify_track_id && !last.has(row.spotify_track_id)) {
                    last.set(row.spotify_track_id, row.played_at);
                }
            }
            if (!data || data.length < 1000) break;
            from += 1000;
        }
    }
    return last;
}

export async function POST(req: NextRequest) {
    try {
        const body = await req.json().catch(() => ({}));
        const dryRun = body.dry_run !== false;
        const token = await getValidAccessToken();
        if (!token) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        spotifyApi.setAccessToken(token);

        const tankIds = new Set<string>();
        for (const tank of [TANKS.pick, TANKS.catch]) {
            for (const item of await fetchItems(tank.playlistId)) tankIds.add(item.trackId);
        }
        const now = Date.now();
        const playlists: any[] = [];
        let budget = MAX_REMOVALS;

        for (const target of TARGETS) {
            const items = await fetchItems(target.id);
            const lastPlayed = await fetchLastPlayed(items.map((i) => i.trackId));
            const candidates = items.filter((it) => {
                const oldEnough = !!(it.addedAt && now - new Date(it.addedAt).getTime() > MIN_AGE_MS);
                if (!oldEnough) return false;
                if (tankIds.has(it.trackId)) return true;
                const lp = lastPlayed.get(it.trackId);
                return !!(it.addedAt && lp &&
                    new Date(lp).getTime() > new Date(it.addedAt).getTime() &&
                    now - new Date(it.addedAt).getTime() > MIN_AGE_MS);
            }).slice(0, Math.max(0, budget));
            budget -= candidates.length;
            let removed = 0;
            if (!dryRun) {
                for (let i = 0; i < candidates.length; i += 100) {
                    const chunk = candidates.slice(i, i + 100);
                    await (spotifyApi as any).removeTracksFromPlaylist(
                        target.id, chunk.map((c) => ({ uri: `spotify:track:${c.trackId}` })));
                    removed += chunk.length;
                }
            }
            playlists.push({
                name: target.name, total: items.length,
                candidates: candidates.map((c) => ({ track_id: c.trackId, name: c.name, artist: c.artist, in_tank: tankIds.has(c.trackId) })),
                removed,
            });
        }
        return NextResponse.json({ dry_run: dryRun, playlists, removed: playlists.reduce((a, p) => a + p.removed, 0) });
    } catch (error: any) {
        return NextResponse.json({ error: error.message || 'playlist cleanup failed', status: error.statusCode ?? null }, { status: 500 });
    }
}
