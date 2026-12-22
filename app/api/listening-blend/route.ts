import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';

// ---------------------------------------------------------------------------
// POST /api/listening-blend
// Body: { dry_run?: boolean }  (default false)
//
// Rebuilds the fixed playlist 「聞き込みブレンド」 with 30 tracks:
//   A. ★4昇格候補 12: rating=4, untouched for 30+ days, max 2/album
//   B. 新譜2周目 10: unrated tracks from albums released in the last
//      60 days that already have a ★4+ track, max 3/album
//   C. 放置★3再判定 8: rating=3, untouched for 180+ days, max 2/album
// Muted albums/artists are excluded. Pools are shuffled together.
// "Untouched" = newer of songs.saved_at and last plays.played_at.
// Run weekly (Mon morning) from an external cron; no GitHub Action.
// ---------------------------------------------------------------------------

const PLAYLIST_NAME = '聞き込みブレンド';
const DESCRIPTION =
    '聞き込み用30曲ブレンド: ★4昇格候補12（30日以上未接触）/ ' +
    '新譜2周目10（直近60日発売で★4以上が付いた盤の未聴曲）/ ' +
    '放置★3再判定8（180日以上未接触）。ミュート除外、毎週月曜未明に置換更新。';
const DAY_MS = 24 * 60 * 60 * 1000;

type Song = { id: string; album_id: string; rating: number; saved_at: string };

function shuffle<T>(arr: T[]): T[] {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

function pickWithAlbumCap(songs: Song[], count: number, cap: number): Song[] {
    const perAlbum = new Map<string, number>();
    const picked: Song[] = [];
    for (const s of shuffle(songs)) {
        if (picked.length >= count) break;
        const n = perAlbum.get(s.album_id) || 0;
        if (n >= cap) continue;
        perAlbum.set(s.album_id, n + 1);
        picked.push(s);
    }
    return picked;
}

async function fetchSongs(filter: (q: any) => any): Promise<Song[]> {
    const rows: Song[] = [];
    let from = 0;
    for (;;) {
        const { data, error } = await filter(
            supabase.from('songs').select('id, album_id, rating, saved_at').eq('excluded', false)
        ).range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
        from += 1000;
    }
    return rows;
}

async function fetchLastPlayed(trackIds: string[]): Promise<Map<string, number>> {
    const last = new Map<string, number>();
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
                    last.set(row.spotify_track_id, new Date(row.played_at).getTime());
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
        const dryRun = body.dry_run === true;
        const now = Date.now();

        const accessToken = await getValidAccessToken();
        if (!accessToken) {
            return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        }
        spotifyApi.setAccessToken(accessToken);

        // Muted albums/artists
        const [{ data: mutedAlbums }, { data: mutedArtists }] = await Promise.all([
            supabase.from('muted_albums').select('album_id'),
            supabase.from('muted_artists').select('artist_id'),
        ]);
        const mutedAlbumIds = new Set((mutedAlbums || []).map(r => r.album_id));
        const mutedArtistIds = new Set((mutedArtists || []).map(r => r.artist_id));

        const notMuted = async (songs: Song[]): Promise<Song[]> => {
            const albumIds = [...new Set(songs.map(s => s.album_id).filter(Boolean))];
            const badAlbums = new Set<string>(mutedAlbumIds);
            for (let i = 0; i < albumIds.length; i += 100) {
                const { data, error } = await supabase
                    .from('albums')
                    .select('id, artist_id')
                    .in('id', albumIds.slice(i, i + 100));
                if (error) throw error;
                for (const a of data || []) {
                    if (a.artist_id && mutedArtistIds.has(a.artist_id)) badAlbums.add(a.id);
                }
            }
            return songs.filter(s => s.album_id && !badAlbums.has(s.album_id));
        };

        const untouchedSince = async (songs: Song[], days: number): Promise<Song[]> => {
            const lastPlayed = await fetchLastPlayed(songs.map(s => s.id));
            const cutoff = now - days * DAY_MS;
            return songs.filter(s => {
                const touched = Math.max(
                    new Date(s.saved_at).getTime(),
                    lastPlayed.get(s.id) || 0
                );
                return touched < cutoff;
            });
        };

        // Pool A: ★4 untouched 30+ days
        const poolAAll = await fetchSongs(q => q.eq('rating', 4));
        const poolA = pickWithAlbumCap(
            await notMuted(await untouchedSince(poolAAll, 30)), 12, 2
        );

        // Pool C: ★3 untouched 180+ days
        const poolCAll = await fetchSongs(q =>
            q.eq('rating', 3).lt('saved_at', new Date(now - 180 * DAY_MS).toISOString())
        );
        const poolC = pickWithAlbumCap(
            await notMuted(await untouchedSince(poolCAll, 180)), 8, 2
        );

        // Pool B: unrated tracks from recent albums with a ★4+ track
        const sinceDate = new Date(now - 60 * DAY_MS).toISOString().slice(0, 10);
        const { data: recentAlbums, error: raErr } = await supabase
            .from('albums')
            .select('id')
            .gte('release_date', sinceDate)
            .eq('type', 'album');
        if (raErr) throw raErr;
        const recentAlbumIds = (recentAlbums || []).map(a => a.id);
        let poolB: Song[] = [];
        if (recentAlbumIds.length > 0) {
            // Chunk .in() lists: a single huge list overflows the request URL.
            const ratedHigh: Song[] = [];
            for (let i = 0; i < recentAlbumIds.length; i += 100) {
                ratedHigh.push(...await fetchSongs(q =>
                    q.gte('rating', 4).in('album_id', recentAlbumIds.slice(i, i + 100))
                ));
            }
            const hotAlbumIds = [...new Set(ratedHigh.map(s => s.album_id))];
            if (hotAlbumIds.length > 0) {
                const unrated: Song[] = [];
                for (let i = 0; i < hotAlbumIds.length; i += 100) {
                    unrated.push(...await fetchSongs(q =>
                        q.eq('rating', 0).in('album_id', hotAlbumIds.slice(i, i + 100))
                    ));
                }
                poolB = pickWithAlbumCap(await notMuted(unrated), 10, 3);
            }
        }

        const selected = shuffle([...poolA, ...poolB, ...poolC]);
        const report = {
            dry_run: dryRun,
            pool_a: poolA.length,
            pool_b: poolB.length,
            pool_c: poolC.length,
            total: selected.length,
            playlist_id: null as string | null,
            playlist_url: null as string | null,
        };
        if (dryRun) return NextResponse.json(report);

        // Find or create the fixed playlist
        let playlistId: string | null = null;
        let offset = 0;
        for (;;) {
            const res = await spotifyApi.getUserPlaylists({ limit: 50, offset });
            const items = res.body.items || [];
            const found = items.find((p: any) => p.name === PLAYLIST_NAME);
            if (found) { playlistId = found.id; break; }
            if (items.length < 50) break;
            offset += 50;
        }
        if (!playlistId) {
            const created = await spotifyApi.createPlaylist(PLAYLIST_NAME, {
                description: DESCRIPTION,
                public: false,
            } as any);
            playlistId = created.body.id;
        }

        await (spotifyApi as any).replaceTracksInPlaylist(
            playlistId,
            selected.map(s => `spotify:track:${s.id}`)
        );
        await (spotifyApi as any).changePlaylistDetails(playlistId, {
            description: DESCRIPTION,
        });

        report.playlist_id = playlistId;
        report.playlist_url = `https://open.spotify.com/playlist/${playlistId}`;
        return NextResponse.json(report);
    } catch (error: any) {
        console.error('Listening Blend API Error:', error);
        return NextResponse.json(
            { error: error.message || 'Failed to build listening blend' },
            { status: 500 }
        );
    }
}
