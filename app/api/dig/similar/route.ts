import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase, normalizeAlbumTitle } from '@/lib/supabase';
import { normalizeKey } from '@/lib/lastfm';

// POST /api/dig/similar { artistId?, artistName? }
// Last.fm similar top 20 -> per artist, popular unrated tracks from an
// album with zero rated tracks (2 per album, max 2 tracks per artist
// playlist-wide, same-song dedupe by normalized artist+title, seed
// artist excluded, 30 total) -> replace the "Branch" playlist.
// Muted artists and rated tracks excluded.

const PLAYLIST_NAME = 'Branch';
const MIN_DURATION_MS = 60_000;
const MAX_TRACKS = 30;
const MAX_PER_ARTIST = 2;
const MARKET = 'JP';
const LASTFM_KEY = process.env.LASTFM_API_KEY;

const norm = (s: string) => (s || '').trim().toLowerCase();

async function fetchSimilar(name: string): Promise<string[]> {
    if (!LASTFM_KEY) return [];
    const url = new URL('https://ws.audioscrobbler.com/2.0/');
    url.searchParams.set('method', 'artist.getsimilar');
    url.searchParams.set('artist', name);
    url.searchParams.set('api_key', LASTFM_KEY);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '20');
    const res = await fetch(url.toString(), { next: { revalidate: 604800 } });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.similarartists?.artist || []).map((a: any) => a.name).filter(Boolean);
}

async function resolveArtistId(name: string): Promise<string | null> {
    const { data } = await supabase.from('artists').select('id, name').ilike('name', name.trim()).limit(1);
    if (data?.[0]?.id) return data[0].id;
    try {
        const found = await spotifyApi.searchArtists(name, { limit: 1 } as any);
        const hit = (found.body as any)?.artists?.items?.[0];
        if (hit && norm(hit.name) === norm(name)) return hit.id;
    } catch { /* unresolved */ }
    return null;
}

export async function POST(req: NextRequest) {
    try {
        const { artistId, artistName } = await req.json();
        if (!artistId && !artistName) {
            return NextResponse.json({ error: 'artistId or artistName is required' }, { status: 400 });
        }
        const accessToken = await getValidAccessToken();
        if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        spotifyApi.setAccessToken(accessToken);

        let seedName = artistName || '';
        if (!seedName && artistId) {
            const res = await spotifyApi.getArtist(artistId);
            seedName = (res.body as any).name;
        }

        const seedNameKey = normalizeKey(seedName);
        const similarNames = (await fetchSimilar(seedName)).filter((n) => normalizeKey(n) !== seedNameKey);
        if (similarNames.length === 0) {
            return NextResponse.json({ error: '類似アーティストが見つかりませんでした', tracks: 0 }, { status: 404 });
        }

        const { data: mutedRows } = await supabase.from('muted_artists').select('artist_id, artist_name');
        const mutedIds = new Set((mutedRows || []).map((r: any) => r.artist_id).filter(Boolean));
        const mutedNames = new Set((mutedRows || []).map((r: any) => norm(r.artist_name || '')).filter(Boolean));

        type Pick = { uri: string; id: string; albumId: string; artist: string; artistId: string; title: string; extra: any[] };
        const picks: Pick[] = [];
        let skipped = 0;

        // Concurrency 3
        const queue = [...similarNames];
        async function worker() {
            while (queue.length > 0) {
                const name = queue.shift()!;
                try {
                    if (mutedNames.has(norm(name))) { skipped++; continue; }
                    const id = await resolveArtistId(name);
                    if (!id || mutedIds.has(id) || (artistId && id === artistId)) { skipped++; continue; }
                    const topRes = await spotifyApi.getArtistTopTracks(id, MARKET);
                    const top: any[] = ((topRes.body as any).tracks || []).filter(Boolean)
                        .filter((t: any) => t.album?.album_type === 'album' && t.duration_ms >= MIN_DURATION_MS)
                        .sort((a: any, b: any) => (b.popularity ?? 0) - (a.popularity ?? 0));
                    if (top.length === 0) { skipped++; continue; }
                    const { data: rated } = await supabase.from('songs').select('id').in('id', top.map((t) => t.id)).gt('rating', 0);
                    const ratedIds = new Set((rated || []).map((r: any) => r.id));
                    const candidates = top.filter((t) => !ratedIds.has(t.id)
                        && !(seedNameKey && normalizeKey(((t.artists || [])[0] || {}).name || '') === seedNameKey)
                        && !(artistId && ((t.artists || [])[0] || {}).id === artistId));
                    // Album must have zero rated tracks (by album id, plus
                    // normalized-title match for other editions).
                    let chosen: any = null;
                    for (const t of candidates) {
                        const { data: albumRated } = await supabase.from('songs').select('id').eq('album_id', t.album.id).gt('rating', 0).limit(1);
                        if (albumRated && albumRated.length > 0) continue;
                        const { data: sameTitle } = await supabase.from('albums').select('id, title').eq('artist_id', id);
                        const editionIds = (sameTitle || [])
                            .filter((a: any) => normalizeAlbumTitle(a.title) === normalizeAlbumTitle(t.album.name))
                            .map((a: any) => a.id);
                        if (editionIds.length > 0) {
                            const { data: edRated } = await supabase.from('songs').select('id').in('album_id', editionIds).gt('rating', 0).limit(1);
                            if (edRated && edRated.length > 0) continue;
                        }
                        chosen = t;
                        break;
                    }
                    if (!chosen) { skipped++; continue; }
                    const extra = candidates.filter((t) => t.album.id === chosen.album.id && t.id !== chosen.id);
                    picks.push({ uri: chosen.uri, id: chosen.id, albumId: chosen.album.id, artist: name, artistId: id, title: chosen.name || '', extra });
                } catch { skipped++; }
            }
        }
        await Promise.all([worker(), worker(), worker()]);

        // Restore similarity order; one pick per artist (normalized),
        // same-song dedupe across picks.
        picks.sort((a, b) => similarNames.indexOf(a.artist) - similarNames.indexOf(b.artist));
        const seenArtists = new Set<string>();
        const songKeys = new Set<string>();
        const artistCounts = new Map<string, number>();
        const uris: string[] = [];
        const keptPicks: Pick[] = [];
        for (const p of picks) {
            if (uris.length >= 20) break;
            const artistKey = p.artistId || normalizeKey(p.artist);
            if (seenArtists.has(artistKey)) continue;
            const songKey = `${normalizeKey(p.artist)}|${normalizeKey(p.title)}`;
            if (songKeys.has(songKey)) continue;
            seenArtists.add(artistKey);
            songKeys.add(songKey);
            artistCounts.set(artistKey, 1);
            uris.push(p.uri);
            keptPicks.push(p);
        }
        // Pass 2: second track from same album (artist cap + song dedupe)
        for (const p of keptPicks) {
            if (uris.length >= MAX_TRACKS) break;
            const artistKey = p.artistId || normalizeKey(p.artist);
            if ((artistCounts.get(artistKey) || 0) >= MAX_PER_ARTIST) continue;
            const isDupSong = (t: any) => songKeys.has(`${normalizeKey(p.artist)}|${normalizeKey(t.name || '')}`);
            let second = p.extra.find((t: any) => !isDupSong(t));
            if (!second) {
                try {
                    const res = await spotifyApi.getAlbumTracks(p.albumId, { limit: 50 } as any);
                    const items: any[] = ((res.body as any).items || [])
                        .filter((t: any) => t.duration_ms >= MIN_DURATION_MS && t.id !== p.id);
                    const { data: rated } = await supabase.from('songs').select('id').in('id', items.map((t) => t.id)).gt('rating', 0);
                    const ratedIds = new Set((rated || []).map((r: any) => r.id));
                    second = items.find((t) => !ratedIds.has(t.id) && !isDupSong(t));
                } catch { /* skip */ }
            }
            if (second && !uris.includes(second.uri)) {
                uris.push(second.uri);
                artistCounts.set(artistKey, (artistCounts.get(artistKey) || 0) + 1);
                songKeys.add(`${normalizeKey(p.artist)}|${normalizeKey(second.name || '')}`);
            }
        }

        if (uris.length === 0) {
            return NextResponse.json({ error: '対象曲が見つかりませんでした（プレイリストは変更していません）', tracks: 0, skipped }, { status: 404 });
        }

        // Find or create playlist
        const me = await (spotifyApi as any).getMe();
        const userId = (me.body as any).id;
        let playlistId: string | null = null;
        for (let offset = 0; offset < 200 && !playlistId; offset += 50) {
            const res = await (spotifyApi as any).getUserPlaylists(userId, { limit: 50, offset } as any);
            const items: any[] = (res.body as any).items || [];
            const hit = items.find((p) => p.name === PLAYLIST_NAME && p.owner?.id === userId);
            if (hit) playlistId = hit.id;
            if (items.length < 50) break;
        }
        const today = new Date().toISOString().slice(0, 10);
        const description = `Seed: ${seedName} | Last.fm Similar Top 20 / Unrated albums (2 per album) / Excl. muted & rated | ${today}`;
        if (!playlistId) {
            const created = await (spotifyApi as any).createPlaylist(PLAYLIST_NAME, { description, public: false } as any);
            playlistId = (created.body as any).id;
        } else {
            await (spotifyApi as any).changePlaylistDetails(playlistId, { description }).catch(() => null);
        }
        await (spotifyApi as any).replaceTracksInPlaylist(playlistId, uris);

        return NextResponse.json({
            tracks: uris.length,
            artists: picks.length,
            skipped,
            seed: seedName,
            playlistUrl: `https://open.spotify.com/playlist/${playlistId}`,
        });
    } catch (error: any) {
        console.error('Branch error:', error);
        return NextResponse.json({ error: error.message || 'Branch failed' }, { status: 500 });
    }
}
