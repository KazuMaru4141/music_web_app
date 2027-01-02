import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { getUserPlayCounts, getArtistGenre } from '@/lib/lastfm';
import { supabase, getTrackRating, getAlbumDisplayRatings, checkIfAlbumSaved, findSongForTrack, getMergedAlbumScore } from '@/lib/supabase';

// Perf measurement build (2026-12-07): pass ?timing=1 to get a `_timing`
// object in the JSON response (and a Server-Timing header) with the
// per-section durations in ms. Without the param, behavior is identical
// to the production route.
// Track popularity per album, cached in-module for an hour so the
// now-playing poll does not hit Spotify's tracks endpoint every time.
const popularityCache = new Map<string, { at: number; map: Record<string, number> }>();
async function getAlbumPopularity(albumId: string, trackIds: string[]): Promise<Record<string, number>> {
    const hit = popularityCache.get(albumId);
    if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit.map;
    const map: Record<string, number> = {};
    for (let i = 0; i < trackIds.length; i += 50) {
        const res = await spotifyApi.getTracks(trackIds.slice(i, i + 50));
        for (const t of res.body.tracks || []) {
            if (t?.id) map[t.id] = t.popularity ?? 0;
        }
    }
    popularityCache.set(albumId, { at: Date.now(), map });
    return map;
}

export async function GET(req: NextRequest) {
    const { searchParams } = new URL(req.url);
    const minimal = searchParams.get('minimal') === 'true';
    const timing = searchParams.get('timing') === '1';

    const marks: Record<string, number> = {};
    const t0 = performance.now();
    const mark = (name: string, start: number) => {
        marks[name] = Math.round(performance.now() - start);
    };
    const timed = async <T>(name: string, p: Promise<T>): Promise<T> => {
        const s = performance.now();
        try {
            return await p;
        } finally {
            mark(name, s);
        }
    };
    const withTiming = (data: any, status = 200) => {
        if (!timing) return NextResponse.json(data, { status });
        marks.total = Math.round(performance.now() - t0);
        const serverTiming = Object.entries(marks)
            .map(([k, v]) => `${k};dur=${v}`)
            .join(', ');
        return NextResponse.json(
            { ...data, _timing: marks },
            { status, headers: { 'Server-Timing': serverTiming } }
        );
    };

    // Server-side token: refreshes automatically from the stored refresh
    // token, regardless of which device / browser is making the request.
    const tToken = performance.now();
    const accessToken = await getValidAccessToken();
    mark('token', tToken);
    if (!accessToken) {
        return withTiming({ is_playing: false, message: 'Not authenticated' }, 401);
    }
    spotifyApi.setAccessToken(accessToken);

    try {
        const tCurrent = performance.now();
        const currentTrack = await spotifyApi.getMyCurrentPlayingTrack();
        mark('current_track', tCurrent);

        if (!currentTrack.body || !currentTrack.body.item) {
            return withTiming({ is_playing: false });
        }

        const item = currentTrack.body.item as SpotifyApi.TrackObjectFull;

        if (minimal) {
            // Current rating / excluded for the HubScreen NOW card.
            // Read-only: unlike the full route this never auto-registers
            // the default ★3, so an unrated track reports rating 0.
            // findSongForTrack also sees a rating stored under another
            // edition's track id. A DB failure degrades to 0 / false
            // instead of failing the poll.
            const stored = await timed('stored_song', findSongForTrack(item).catch((e) => {
                console.error('Failed to look up stored song for minimal now-playing:', e);
                return null;
            }));
            // Stored album score for the HubScreen score ring. Read-only;
            // a missing row or DB failure degrades to null.
            const scoreAlbumId = stored?.canonicalAlbumId || item.album.id;
            const albumScore = await timed('album_score', (async () => {
                const albumTracks = await spotifyApi
                    .getAlbumTracks(item.album.id, { limit: 50 })
                    .then(r => r.body.items || [])
                    .catch(() => []);
                return getMergedAlbumScore(
                    scoreAlbumId,
                    item.artists[0].id,
                    item.album.name,
                    item.album.total_tracks,
                    albumTracks.map(t => t.name)
                );
            })().catch(() => null));
            return withTiming({
                id: item.id,
                name: item.name,
                artist: item.artists[0].name,
                artist_id: item.artists[0].id,
                album_score: albumScore,
                album_total_tracks: item.album.total_tracks,
                album: item.album.name,
                album_id: item.album.id,
                image: item.album.images[0]?.url,
                is_playing: currentTrack.body.is_playing,
                progress_ms: currentTrack.body.progress_ms,
                duration_ms: item.duration_ms,
                rating: stored?.rating ?? 0,
                excluded: stored?.excluded ?? false,
            });
        }

        // --- 並列処理 ---

        // 1. 依存関係のないリクエストを定義
        const artistPromise = timed('spotify_artist', spotifyApi.getArtist(item.artists[0].id)
            .catch(e => { console.error('Spotify Artist Error', e); return null; }));

        const lastFmPromise = timed('play_counts', getUserPlayCounts(item.artists[0].name, item.album.name, item.name)
            .catch(e => { console.error('LastFM Error', e); return null; }));

        const albumTracksPromise = timed('spotify_album_tracks', (async () => {
            // getAlbumTracks defaults to limit=20; page through all tracks
            const first = await spotifyApi.getAlbumTracks(item.album.id, { limit: 50 });
            const items = [...first.body.items];
            while (items.length < first.body.total) {
                const next = await spotifyApi.getAlbumTracks(item.album.id, { limit: 50, offset: items.length });
                if (next.body.items.length === 0) break;
                items.push(...next.body.items);
            }
            return { body: { ...first.body, items } };
        })().catch(e => { console.error('Spotify Album Tracks Error', e); return null; }));

        const isAlbumSavedPromise = timed('saved_check', checkIfAlbumSaved(item.album.id, {
            artistId: item.artists[0].id,
            artistName: item.artists[0].name,
            title: item.album.name,
            totalTracks: item.album.total_tracks,
            releaseDate: item.album.release_date,
        }).catch(e => { console.error('DB Saved Check Error', e); return false; }));

        // 2. 一斉にスタート！
        const tWave1 = performance.now();
        const [
            artistData,
            stats,
            albumRes,
            isAlbumSaved
        ] = await Promise.all([
            artistPromise,
            lastFmPromise,
            albumTracksPromise,
            isAlbumSavedPromise
        ]);
        mark('wave1_all', tWave1);

        // 3. 取得したデータを使って計算
        const genres = artistData?.body?.genres || [];

        // Genre fallback: Spotify often has no genre for niche artists,
        // so fall back to Last.fm artist tags (see lib/lastfm.ts getArtistGenre)
        let genre: string | null = genres.length > 0 ? genres[0] : null;
        if (!genre) {
            const tGenre = performance.now();
            genre = await getArtistGenre(item.artists[0].name).catch((e) => {
                console.error('Last.fm genre fetch failed:', e);
                return null;
            });
            mark('genre_fallback', tGenre);
        }

        const albumTracks = albumRes?.body?.items || [];

        // レーティング取得（Supabaseへのアクセスをまとめる）
        // エラーが発生しても再生画面は表示できるようにする
        // getAlbumDisplayRatings: 版違いでトラックIDが一致しない曲は、
        // 正のアルバム内のタイトル一致で評価を拾う。保存済みスコアも返す。
        const tWave2 = performance.now();
        const [rating, display] = await Promise.all([
            timed('track_rating', getTrackRating(item, albumTracks).catch(e => {
                console.error('Failed to get/save track rating:', e);
                return 3; // Default to 3 if failed (New default)
            })),
            timed('display_ratings', getAlbumDisplayRatings(item.album.id, item.artists[0].id, item.album.name, albumTracks, {
                totalTracks: item.album.total_tracks,
                releaseDate: item.album.release_date,
                artistName: item.artists[0].name,
            }).catch(e => {
                console.error('Failed to get album display ratings:', e);
                return { ratings: {} as Record<string, number>, excluded: {} as Record<string, boolean>, score: null as number | null };
            }))
        ]);
        mark('wave2_all', tWave2);
        const albumRatings = display.ratings;

        // Force update the current track's rating in the album list to match the authoritative rating
        // This fixes the race condition where getAlbumDisplayRatings might return 0 before getTrackRating auto-saves 3
        if (item.id) {
            albumRatings[item.id] = rating;
        }

        const popularity = await timed('popularity', getAlbumPopularity(
            item.album.id,
            albumTracks.map(t => t.id).filter(Boolean)
        ).catch(e => { console.error('Popularity Error', e); return {} as Record<string, number>; }));
        const albumTracksWithRatings = albumTracks.map(t => ({
            id: t.id,
            name: t.name,
            uri: t.uri,
            rating: (albumRatings as Record<string, number>)[t.id] || 0,
            excluded: !!(display.excluded || {})[t.id],
            popularity: popularity[t.id] ?? null
        }));

        // スコア計算
        // DBに保存済みのスコアがあればそれを正とする（版違いの部分一致で
        // 再計算がズレるのを防ぐ）。無い場合だけ従来どおり計算する。
        let albumScore: number;
        if (display.score !== null && display.score !== undefined && Number(display.score) > 0) {
            albumScore = Number(display.score) || 0;
        } else {
            const trackPoints: Record<number, number> = { 1: 0, 2: 10, 3: 60, 4: 80, 5: 100, 6: 120 };
            let totalPoints = 0;
            const included = albumTracksWithRatings.filter(t => !t.excluded);
            included.forEach(t => {
                totalPoints += trackPoints[t.rating] || 0;
            });
            const denom = Math.max((item.album.total_tracks || 0) - (albumTracksWithRatings.length - included.length), included.filter(t => (t.rating || 0) > 0).length);
            albumScore = denom > 0 ? (totalPoints / denom) : 0;
        }

        const trackData = {
            id: item.id,
            name: item.name,
            artist: item.artists[0].name,
            artist_id: item.artists[0].id,
            artist_url: item.artists[0].external_urls.spotify,
            album: item.album.name,
            album_url: item.album.external_urls.spotify,
            album_type: item.album.album_type,
            image: item.album.images[0]?.url,
            uri: item.uri,
            url: item.external_urls.spotify,
            album_id: item.album.id,
            release_date: item.album.release_date,
            duration_ms: item.duration_ms,
            progress_ms: currentTrack.body.progress_ms,
            is_playing: currentTrack.body.is_playing,
            stats: stats,
            rating: rating,
            genre: genre || 'Unknown',
            album_tracks: albumTracksWithRatings,
            album_score: parseFloat(albumScore.toFixed(1)),
            is_album_saved: isAlbumSaved
        };

        return withTiming(trackData);

    } catch (error) {
        console.error("Error fetching current track:", error);
        return withTiming({ is_playing: false, error: 'Failed to fetch' }, 500);
    }
}
