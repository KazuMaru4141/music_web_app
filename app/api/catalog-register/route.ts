import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// POST /api/catalog-register { playlist_ids: [...], limit?: number, dry_run?: boolean }
// Registers albums found in the given (old-catalogue) playlists that are not
// yet in the DB. Album type only; compilations, live albums and reissues
// are skipped by title keywords. Existing rows are never touched (no rating,
// heart or score overwrite). Spec: Obsidian 音楽/過去曲DB登録_仕様.md
// ---------------------------------------------------------------------------

const SKIP_TITLE = /\b(live|greatest hits|best of|collection|anthology|remaster(ed)?|deluxe|expanded|anniversary edition|reissue)\b/i;

async function handler(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const playlistIds: string[] = Array.isArray(body?.playlist_ids) ? body.playlist_ids.slice(0, 10) : [];
    const trackIds: string[] = Array.isArray(body?.track_ids) ? body.track_ids.slice(0, 2000) : [];
    const limit = Math.min(200, Math.max(1, body?.limit || 50));
    const dryRun = body?.dry_run === true;
    if (playlistIds.length === 0 && trackIds.length === 0) {
        return NextResponse.json({ error: 'playlist_ids is required' }, { status: 400 });
    }

    const accessToken = await getValidAccessToken().catch(() => null);
    if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    spotifyApi.setAccessToken(accessToken);

    const supabase = createClient(
        (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
        process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );

    // Collect album ids. Official playlists 404 with app credentials,
    // so callers normally send track_ids read via the connector instead.
    const albumIds = new Set<string>();
    for (let i = 0; i < trackIds.length; i += 50) {
        const res = await spotifyApi.getTracks(trackIds.slice(i, i + 50));
        for (const tr of res.body.tracks || []) {
            const alb = (tr as any)?.album;
            if (alb?.id && alb.album_type === 'album') albumIds.add(alb.id);
        }
    }
    for (const pid of playlistIds) {
        let offset = 0;
        while (offset < 200) {
            const res = await spotifyApi.getPlaylistTracks(pid, { limit: 100, offset });
            const items = res.body.items || [];
            for (const it of items) {
                const alb = (it as any)?.track?.album;
                if (alb?.id && alb.album_type === 'album') albumIds.add(alb.id);
            }
            if (items.length < 100) break;
            offset += 100;
        }
    }

    // Which are already registered?
    const ids = Array.from(albumIds);
    const existing = new Set<string>();
    for (let i = 0; i < ids.length; i += 100) {
        const { data } = await supabase.from('albums').select('id').in('id', ids.slice(i, i + 100));
        (data || []).forEach((r: any) => existing.add(r.id));
    }
    const fresh = ids.filter(id => !existing.has(id));

    // Fetch metadata for fresh albums (capped), filter, insert.
    const registered: any[] = [];
    let skippedTitle = 0;
    const now = new Date().toISOString();
    for (let i = 0; i < fresh.length && registered.length < limit; i += 20) {
        const chunk = fresh.slice(i, i + 20);
        const res = await spotifyApi.getAlbums(chunk);
        for (const alb of res.body.albums || []) {
            if (!alb || registered.length >= limit) continue;
            if (alb.album_type !== 'album') continue;
            if (SKIP_TITLE.test(alb.name)) { skippedTitle++; continue; }
            const artist = alb.artists?.[0];
            if (!dryRun) {
                if (artist?.id) {
                    await supabase.from('artists').upsert({
                        id: artist.id, name: artist.name,
                        url: artist.external_urls?.spotify || '', created_at: now,
                    }, { onConflict: 'id', ignoreDuplicates: true });
                }
                let rd = alb.release_date || null;
                if (rd && rd.length === 4) rd += '-01-01';
                else if (rd && rd.length === 7) rd += '-01';
                if (rd && rd.startsWith('0000')) rd = null;
                const { error } = await supabase.from('albums').insert({
                    id: alb.id,
                    artist_id: artist?.id || null,
                    title: alb.name,
                    image_url: alb.images?.[0]?.url || null,
                    url: alb.external_urls?.spotify || `https://open.spotify.com/album/${alb.id}`,
                    release_date: rd,
                    genre: null,
                    type: 'album',
                    total_tracks: alb.total_tracks || null,
                    album_popularity: alb.popularity ?? null,
                    is_featured: false,
                    score: 0,
                    saved_at: now,
                    created_at: now,
                });
                if (error) continue;
            }
            registered.push({ id: alb.id, artist: artist?.name || null, title: alb.name, release_date: alb.release_date });
        }
    }

    return NextResponse.json({
        dry_run: dryRun,
        playlists: playlistIds.length,
        albums_seen: ids.length,
        already_registered: existing.size,
        fresh: fresh.length,
        skipped_title: skippedTitle,
        registered_count: registered.length,
        registered,
    });
}

export async function POST(req: NextRequest) {
    try {
        return await handler(req);
    } catch (e: any) {
        return NextResponse.json(
            { error: e?.message || 'catalog-register failed', status: e?.statusCode ?? null },
            { status: 500 },
        );
    }
}
