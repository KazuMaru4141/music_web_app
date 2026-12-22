import { NextRequest, NextResponse } from 'next/server';
import { supabase } from '@/lib/supabase';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// POST /api/best-relisten { year, from, to, per_album?, dry_run? }
// Annual-best re-listen picks: for albums ranked from..to (score desc,
// eligibility window Dec 1 prev year .. Nov 30), take each album's
// most popular ★3/★4 tracks (default 2) and add them to AlbumTank.
// dry_run defaults to true.
const ALBUM_TANK_PLAYLIST_ID = '6rLNo5wRAXwDSzyGwQQRsB';

export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => ({}));
    const year = Number(body?.year) || new Date().getFullYear();
    const from = Math.max(1, Number(body?.from) || 1);
    const to = Math.max(from, Number(body?.to) || from);
    const perAlbum = Math.max(1, Math.min(5, Number(body?.per_album) || 2));
    const dryRun = body?.dry_run !== false;

    const { data, error } = await supabase
        .from('albums')
        .select('id, title, score, type, artists(name)')
        .gte('score', 60)
        .gte('release_date', `${year - 1}-12-01`)
        .lte('release_date', `${year}-11-30`)
        .order('score', { ascending: false });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const ranked = (data || []).filter((a: any) => !a.type || String(a.type).toLowerCase() === 'album');
    // Snapshot mode: explicit album_ids keep the lineup fixed even as
    // scores move during the re-listen week.
    const albumIds: string[] = Array.isArray(body?.album_ids) ? body.album_ids : [];
    const targets = albumIds.length > 0
        ? albumIds.map(id => ranked.find((a: any) => a.id === id)).filter(Boolean)
        : ranked.slice(from - 1, to);

    const accessToken = await getValidAccessToken();
    if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    spotifyApi.setAccessToken(accessToken);

    // Existing Tank track ids (skip duplicates)
    const tankIds = new Set<string>();
    for (let offset = 0; ; offset += 100) {
        const res = await spotifyApi.getPlaylistTracks(ALBUM_TANK_PLAYLIST_ID, { limit: 100, offset });
        const items = (res.body as any).items || [];
        items.forEach((it: any) => { if (it.track?.id) tankIds.add(it.track.id); });
        if (items.length < 100) break;
    }

    const picks: any[] = [];
    for (let i = 0; i < targets.length; i++) {
        const album: any = targets[i];
        const { data: songs } = await supabase
            .from('songs')
            .select('id, title, rating')
            .eq('album_id', album.id)
            .in('rating', [3, 4])
            .eq('excluded', false);
        const candidates = (songs || []).filter((s: any) => !tankIds.has(s.id));
        if (candidates.length === 0) continue;
        const popularity = new Map<string, number>();
        for (let j = 0; j < candidates.length; j += 50) {
            const chunk = candidates.slice(j, j + 50).map((s: any) => s.id);
            const res = await spotifyApi.getTracks(chunk);
            ((res.body as any).tracks || []).forEach((t: any) => {
                if (t?.id) popularity.set(t.id, t.popularity ?? 0);
            });
        }
        candidates
            .sort((a: any, b: any) => (popularity.get(b.id) ?? 0) - (popularity.get(a.id) ?? 0))
            .slice(0, perAlbum)
            .forEach((s: any) => picks.push({
                rank: from + i,
                album: album.title,
                artist: album.artists?.name ?? '',
                score: album.score,
                track_id: s.id,
                title: s.title,
                rating: s.rating,
                popularity: popularity.get(s.id) ?? 0,
            }));
    }

    let added = 0;
    if (!dryRun && picks.length > 0) {
        await spotifyApi.addTracksToPlaylist(
            ALBUM_TANK_PLAYLIST_ID,
            picks.map(p => `spotify:track:${p.track_id}`)
        );
        added = picks.length;
    }
    return NextResponse.json({ year, from, to, dry_run: dryRun, albums: targets.length, picks, added });
}
