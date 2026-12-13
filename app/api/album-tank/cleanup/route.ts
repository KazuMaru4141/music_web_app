import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// POST /api/album-tank/cleanup
// Body: { dry_run?: boolean }  (default true: report only, remove nothing)
//
// Removes tracks from AlbumTank that were played AFTER they were added
// to the playlist (plays.played_at > playlist item added_at). Rated
// re-listen picks added via track mode therefore stay until played
// again. Tracks added within the last 24h are never removed, and one
// run removes at most MAX_REMOVALS tracks. Ghost entries (items with
// no track, e.g. a phantom URI) are removed by position.
//
// Intended to run once a day (cron-job.org POST with {"dry_run": false}).
// ---------------------------------------------------------------------------

const ALBUM_TANK_PLAYLIST_ID = '6rLNo5wRAXwDSzyGwQQRsB';
const MIN_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_REMOVALS = 100;

type TankItem = {
    position: number;
    trackId: string | null;
    name: string;
    artist: string;
    addedAt: string | null;
};

async function fetchTankItems(): Promise<{ items: TankItem[]; snapshotId: string | null }> {
    const items: TankItem[] = [];
    // getPlaylistTracks does not return snapshot_id; fetch it separately
    // (needed for position-based ghost removal).
    const playlistRes = await spotifyApi.getPlaylist(ALBUM_TANK_PLAYLIST_ID);
    let snapshotId: string | null = (playlistRes.body as any).snapshot_id || null;
    let offset = 0;
    const limit = 100;
    for (;;) {
        const res = await spotifyApi.getPlaylistTracks(ALBUM_TANK_PLAYLIST_ID, { limit, offset });
        snapshotId = (res.body as any).snapshot_id || snapshotId;
        const page = res.body.items || [];
        page.forEach((item: any, i: number) => {
            items.push({
                position: offset + i,
                trackId: item.track?.id || null,
                name: item.track?.name || '(ghost)',
                artist: item.track?.artists?.[0]?.name || '',
                addedAt: item.added_at || null,
            });
        });
        if (page.length < limit) break;
        offset += limit;
    }
    return { items, snapshotId };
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

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        const { items, snapshotId } = await fetchTankItems();
        const ghosts = items.filter(it => !it.trackId);
        const real = items.filter(it => it.trackId);
        const lastPlayed = await fetchLastPlayed(real.map(it => it.trackId as string));

        const now = Date.now();
        const candidates = real
            .map(it => ({ ...it, lastPlayedAt: lastPlayed.get(it.trackId as string) || null }))
            .filter(it =>
                it.addedAt &&
                it.lastPlayedAt &&
                new Date(it.lastPlayedAt).getTime() > new Date(it.addedAt).getTime() &&
                now - new Date(it.addedAt).getTime() > MIN_AGE_MS
            )
            .slice(0, MAX_REMOVALS);

        const report = {
            dry_run: dryRun,
            tank_total: items.length,
            ghosts: ghosts.map(g => ({ position: g.position, added_at: g.addedAt })),
            candidates: candidates.map(c => ({
                track_id: c.trackId,
                name: c.name,
                artist: c.artist,
                added_at: c.addedAt,
                last_played_at: c.lastPlayedAt,
            })),
            removed: 0,
            ghosts_removed: 0,
        };

        if (dryRun) {
            return NextResponse.json(report);
        }

        // Ghosts first, by position against the snapshot we just read;
        // URI removals afterwards are position-independent.
        if (ghosts.length > 0 && snapshotId) {
            await (spotifyApi as any).removeTracksFromPlaylistByPosition(
                ALBUM_TANK_PLAYLIST_ID,
                ghosts.map(g => g.position),
                snapshotId
            );
            report.ghosts_removed = ghosts.length;
        }
        for (let i = 0; i < candidates.length; i += 100) {
            const chunk = candidates.slice(i, i + 100);
            await (spotifyApi as any).removeTracksFromPlaylist(
                ALBUM_TANK_PLAYLIST_ID,
                chunk.map(c => ({ uri: `spotify:track:${c.trackId}` }))
            );
            report.removed += chunk.length;
        }

        return NextResponse.json(report);
    } catch (error: any) {
        console.error('AlbumTank Cleanup API Error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to clean up AlbumTank' },
            { status: 500 }
        );
    }
}
