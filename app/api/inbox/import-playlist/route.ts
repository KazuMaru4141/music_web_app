import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { extractUrls, parseSpotifyRef } from '@/lib/link-inbox/parse';
import {
    checkLinkInboxAuth,
    findRowForIngestItem,
    linkInboxDb,
    mergeSourceIntoRow,
    type LinkInboxRow,
} from '@/lib/link-inbox/server';
import {
    classifyExisting,
    extractAlbumsFromTracks,
    validateImportConfirm,
    type ImportAlbumItem,
} from '@/lib/link-inbox/import-playlist';
import {
    appendReason,
    computePriority,
    type InboxSourceEntry,
} from '@/lib/link-inbox/unified';

// POST /api/inbox/import-playlist (phase 1.5, spec §5.4)
// Preview: { url | playlist_id, dry_run: true }
//   -> counts (tracks -> albums, new / known / excluded) plus the
//      extracted album array for the confirm round-trip.
// Confirm: { playlist_id, playlist_name, items: [...] }
//   -> ingest as origin_kind='playlist_manual' (fixed server-side),
//      re-judging merge / exclusion against the DB at confirm time.
//      Spotify is not fetched again at confirm (no double fetch).
// Official (Spotify-owned) playlists whose tracks cannot be read
// return { official_unreadable: true } and nothing is imported;
// the Saturday Import Mirror extraction covers those.

const OFFICIAL_MESSAGE =
    '公式プレイリストのため直接読めません。Import Mirror経由の土曜抽出で拾われます';

function parsePlaylistId(body: any): string | null {
    if (typeof body?.playlist_id === 'string' && body.playlist_id.trim()) {
        return body.playlist_id.trim();
    }
    const text = [body?.url, body?.text].filter((x) => typeof x === 'string').join(' ');
    for (const url of extractUrls(text)) {
        const ref = parseSpotifyRef(url);
        if (ref?.type === 'playlist') return ref.id;
    }
    const m = text.match(/playlist\/([A-Za-z0-9]{22})/);
    return m ? m[1] : null;
}

async function existingBySpotifyId(
    ids: string[]
): Promise<Map<string, LinkInboxRow>> {
    const map = new Map<string, LinkInboxRow>();
    for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await linkInboxDb
            .from('link_inbox')
            .select('*')
            .in('spotify_id', ids.slice(i, i + 200));
        if (error) throw error;
        for (const row of (data || []) as LinkInboxRow[]) {
            if (row.spotify_id && !map.has(row.spotify_id)) map.set(row.spotify_id, row);
        }
    }
    return map;
}

async function preview(playlistId: string) {
    const accessToken = await getValidAccessToken();
    if (!accessToken) {
        return NextResponse.json({ error: 'DeepDiveに再ログインして' }, { status: 401 });
    }
    spotifyApi.setAccessToken(accessToken);

    let playlist: any;
    try {
        const res = await spotifyApi.getPlaylist(playlistId);
        playlist = res.body;
    } catch (e: any) {
        return NextResponse.json(
            { error: e?.message || 'プレイリストを読めませんでした', status: e?.statusCode ?? null },
            { status: e?.statusCode === 404 ? 404 : 502 }
        );
    }
    const isOfficial = playlist?.owner?.id === 'spotify';

    const tracks: any[] = [];
    try {
        let offset = 0;
        for (;;) {
            const res = await spotifyApi.getPlaylistTracks(playlistId, { limit: 100, offset });
            const items = res.body.items || [];
            tracks.push(...items);
            if (items.length < 100) break;
            offset += 100;
        }
    } catch (e: any) {
        if (isOfficial) {
            return NextResponse.json({
                official_unreadable: true,
                playlist_id: playlistId,
                playlist_name: playlist?.name || null,
                message: OFFICIAL_MESSAGE,
            });
        }
        return NextResponse.json(
            { error: e?.message || 'プレイリストの中身を読めませんでした', status: e?.statusCode ?? null },
            { status: 502 }
        );
    }

    const extracted = extractAlbumsFromTracks(tracks);
    const existing = await existingBySpotifyId(extracted.albums.map((a) => a.spotify_id));
    const counts = { new: 0, known: 0, excluded_tanked: 0, excluded_dismissed: 0 };
    const importable: ImportAlbumItem[] = [];
    for (const album of extracted.albums) {
        const state = classifyExisting(existing.get(album.spotify_id));
        if (state === 'new') counts.new += 1;
        else if (state === 'known') counts.known += 1;
        else if (state === 'tanked') counts.excluded_tanked += 1;
        else counts.excluded_dismissed += 1;
        if (state === 'new' || state === 'known') importable.push(album);
    }

    return NextResponse.json({
        playlist_id: playlistId,
        playlist_name: playlist?.name || 'プレイリスト',
        official: isOfficial,
        tracks_total: extracted.tracksTotal,
        albums_total: extracted.albums.length + extracted.truncated,
        counts: {
            ...counts,
            excluded_non_album: extracted.excludedNonAlbum,
            truncated: extracted.truncated,
        },
        items: importable,
    });
}

async function confirm(body: any) {
    const validated = validateImportConfirm(body);
    if ('error' in validated) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    const { playlistId, playlistName, items } = validated;
    const now = new Date().toISOString();
    // Name only: the playlist ID stays in ingest_key, not the display.
    const originDetail = playlistName;
    const reason = `プレイリスト『${playlistName}』から取り込み`;
    const results: any[] = [];
    const counts: Record<string, number> = {};

    // Sequential: duplicates inside the batch merge into the row
    // the earlier item created (validation already dedupes, but
    // state can also change mid-batch).
    for (const item of items) {
        const ingestKey = `playlist_manual:${playlistId}:${item.spotify_id}`;
        const entry: InboxSourceEntry = {
            kind: 'playlist_manual',
            detail: originDetail,
            at: now,
            reason,
            ingest_key: ingestKey,
        };
        try {
            const existing = await findRowForIngestItem({
                spotify_id: item.spotify_id,
                ingest_key: ingestKey,
                artist_name: item.artist_name,
                title: item.title,
            });
            if (existing) {
                const { item: merged, outcome } = await mergeSourceIntoRow(existing, entry, {
                    reason,
                    originDetail,
                    fillMetadata: {
                        title: item.title,
                        artist_name: item.artist_name,
                        image_url: item.image_url,
                        release_date: item.release_date,
                    },
                });
                results.push({ spotify_id: item.spotify_id, outcome, id: merged.id });
                counts[outcome] = (counts[outcome] || 0) + 1;
                continue;
            }
            const sources = [entry];
            const row = {
                source_url: `https://open.spotify.com/album/${item.spotify_id}`,
                title: item.title,
                raw_text: null,
                artist_name: item.artist_name,
                image_url: item.image_url,
                release_date: item.release_date,
                search_query: null,
                candidate_type: 'album',
                spotify_id: item.spotify_id,
                spotify_type: 'album',
                source_service: 'spotify',
                unsupported_reason: null,
                candidates: null,
                status: 'pending',
                source: 'playlist_manual',
                origin_kind: 'playlist_manual' as const,
                origin_kinds: ['playlist_manual' as const],
                origin_detail: originDetail,
                origin_week: null,
                reason: appendReason(null, reason),
                priority: computePriority(['playlist_manual'], sources),
                sources,
                ingest_key: ingestKey,
                checklist_item_id: null,
            };
            const { data, error } = await linkInboxDb
                .from('link_inbox')
                .insert(row)
                .select('*')
                .single();
            if (error) throw error;
            results.push({ spotify_id: item.spotify_id, outcome: 'created', id: data.id });
            counts.created = (counts.created || 0) + 1;
        } catch (e: any) {
            results.push({
                spotify_id: item.spotify_id,
                outcome: 'error',
                error: e?.message || 'import failed',
            });
            counts.error = (counts.error || 0) + 1;
        }
    }
    return NextResponse.json({ playlist_id: playlistId, playlist_name: playlistName, counts, results });
}

export async function POST(req: NextRequest) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const body = await req.json().catch(() => ({}));
        if (body?.dry_run === true || (body?.url && !body?.items)) {
            const playlistId = parsePlaylistId(body);
            if (!playlistId) {
                return NextResponse.json(
                    { error: 'Spotifyプレイリストのリンクを貼ってください' },
                    { status: 400 }
                );
            }
            return await preview(playlistId);
        }
        return await confirm(body);
    } catch (error: any) {
        console.error('Playlist import failed:', error);
        return NextResponse.json(
            { error: error?.message || 'playlist import failed' },
            { status: 500 }
        );
    }
}
