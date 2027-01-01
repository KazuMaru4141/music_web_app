import { NextRequest, NextResponse } from 'next/server';
import { buildSearchQuery } from '@/lib/link-inbox/parse';
import {
    checkLinkInboxAuth,
    findRowForIngestItem,
    linkInboxDb,
    mergeSourceIntoRow,
    type IngestItemInput,
} from '@/lib/link-inbox/server';
import {
    appendReason,
    computePriority,
    isOriginKind,
    type InboxSourceEntry,
    type OriginKind,
} from '@/lib/link-inbox/unified';

// POST /api/inbox/ingest — machine producers (persona / playlist /
// watch / apple) bulk-ingest into the unified inbox.
// Body: { origin_kind, origin_week?, items: [...] } (max 200)
// This route never calls Spotify: unresolved items are stored as-is
// and candidate search + auto-resolve happen lazily when the list
// is opened (max 10 per view). Idempotent via ingest_key and the
// merge rules; re-sending a batch never grows rows. Per-item
// outcomes: created / merged / already_tanked / dismissed_kept /
// restored / error.
// Auth: same level as the link inbox (and every other API route).
// If a Bearer token is presented it must match LINK_INBOX_TOKEN;
// presenting none is allowed, because local producers (Saturday
// playlist pipeline, Friday persona cron agent) have no secret
// store to read it from. Producers that can keep a secret (Apple
// GitHub Actions) still send it, so a misconfigured token fails
// loudly instead of silently ingesting.

const INGEST_KINDS: OriginKind[] = ['persona', 'playlist', 'watch', 'apple'];
const MAX_ITEMS = 200;
const SPOTIFY_ID_RE = /^[A-Za-z0-9]{22}$/;

function str(value: unknown, max = 500): string | null {
    return typeof value === 'string' && value.trim()
        ? value.trim().slice(0, max)
        : null;
}

function parseItem(raw: any): IngestItemInput | { error: string } {
    if (!raw || typeof raw !== 'object') return { error: 'item must be an object' };
    const spotifyId = str(raw.spotify_id, 64);
    if (spotifyId && !SPOTIFY_ID_RE.test(spotifyId)) {
        return { error: 'invalid spotify_id' };
    }
    const spotifyType =
        raw.spotify_type === 'track' ? 'track' : raw.spotify_type === 'album' || spotifyId ? 'album' : null;
    const title = str(raw.title);
    const artist = str(raw.artist_name);
    if (!spotifyId && !title && !artist) {
        return { error: 'spotify_id or artist_name/title required' };
    }
    return {
        spotify_id: spotifyId,
        spotify_type: spotifyType,
        album_type: str(raw.album_type, 32),
        artist_name: artist,
        title,
        image_url: str(raw.image_url, 1000),
        release_date: str(raw.release_date, 32),
        source_url: str(raw.source_url, 1000),
        origin_detail: str(raw.origin_detail, 200),
        reason: str(raw.reason, 1000),
        spotlight: raw.spotlight === true,
        ingest_key: str(raw.ingest_key, 300),
        checklist_item_id:
            typeof raw.checklist_item_id === 'number' ? raw.checklist_item_id : null,
        search_query: str(raw.search_query, 300),
    };
}

export async function POST(req: NextRequest) {
    // No 'extension' source: that would require a Bearer whenever
    // LINK_INBOX_TOKEN is set and break token-less local producers.
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const body = await req.json().catch(() => ({}));
        const originKind = body?.origin_kind;
        if (!isOriginKind(originKind) || !INGEST_KINDS.includes(originKind)) {
            return NextResponse.json(
                { error: `origin_kind must be one of ${INGEST_KINDS.join(' / ')}` },
                { status: 400 }
            );
        }
        const originWeek =
            typeof body?.origin_week === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.origin_week)
                ? body.origin_week
                : null;
        const rawItems = Array.isArray(body?.items) ? body.items : null;
        if (!rawItems || rawItems.length === 0 || rawItems.length > MAX_ITEMS) {
            return NextResponse.json(
                { error: `items must be an array of 1-${MAX_ITEMS}` },
                { status: 400 }
            );
        }

        const results: any[] = [];
        const counts: Record<string, number> = {};
        const now = new Date().toISOString();

        // Sequential on purpose: duplicates inside the same batch
        // must merge into the row the earlier item just created.
        for (const raw of rawItems) {
            const parsed = parseItem(raw);
            if ('error' in parsed) {
                results.push({ outcome: 'error', error: parsed.error });
                counts.error = (counts.error || 0) + 1;
                continue;
            }
            const item = parsed;
            try {
                const entry: InboxSourceEntry = {
                    kind: originKind,
                    detail: item.origin_detail || null,
                    week: originWeek,
                    at: now,
                    reason: item.reason || null,
                    spotlight: item.spotlight || undefined,
                    ingest_key: item.ingest_key || null,
                };
                const existing = await findRowForIngestItem(item);
                if (existing) {
                    const { item: merged, outcome } = await mergeSourceIntoRow(existing, entry, {
                        reason: item.reason,
                        originDetail: item.origin_detail,
                        originWeek,
                        checklistItemId: item.checklist_item_id,
                        fillMetadata: {
                            title: item.title,
                            artist_name: item.artist_name,
                            image_url: item.image_url,
                            release_date: item.release_date,
                            source_url: item.source_url,
                        },
                    });
                    // An unresolved existing row matched exactly by a
                    // confirmed incoming item becomes confirmed.
                    let finalRow = merged;
                    if (!merged.spotify_id && item.spotify_id) {
                        const { data, error } = await linkInboxDb
                            .from('link_inbox')
                            .update({
                                spotify_id: item.spotify_id,
                                spotify_type: item.spotify_type || 'album',
                                unsupported_reason: null,
                                updated_at: new Date().toISOString(),
                            })
                            .eq('id', merged.id)
                            .select('*')
                            .single();
                        if (error) throw error;
                        finalRow = data;
                    }
                    results.push({
                        ingest_key: item.ingest_key,
                        spotify_id: item.spotify_id,
                        outcome,
                        id: finalRow.id,
                    });
                    counts[outcome] = (counts[outcome] || 0) + 1;
                    continue;
                }

                const unsupportedReason =
                    item.album_type && item.album_type !== 'album'
                        ? `${item.album_type}（Tank対象外）`
                        : null;
                const sources = [entry];
                const row = {
                    source_url: item.source_url,
                    title: item.title,
                    raw_text: null,
                    artist_name: item.artist_name,
                    image_url: item.image_url,
                    release_date: item.release_date,
                    search_query:
                        item.search_query ||
                        buildSearchQuery({ artist: item.artist_name, title: item.title }) ||
                        null,
                    candidate_type: item.spotify_type === 'track' ? 'track' : 'album',
                    spotify_id: item.spotify_id,
                    spotify_type: item.spotify_id ? item.spotify_type || 'album' : null,
                    source_service: null,
                    unsupported_reason: unsupportedReason,
                    candidates: null,
                    status: 'pending',
                    source: 'ingest',
                    origin_kind: originKind,
                    origin_kinds: [originKind],
                    origin_detail: item.origin_detail,
                    origin_week: originWeek,
                    reason: appendReason(null, item.reason),
                    priority: computePriority([originKind], sources),
                    sources,
                    ingest_key: item.ingest_key,
                    checklist_item_id: item.checklist_item_id,
                };
                const { data, error } = await linkInboxDb
                    .from('link_inbox')
                    .insert(row)
                    .select('*')
                    .single();
                if (error) throw error;
                results.push({
                    ingest_key: item.ingest_key,
                    spotify_id: item.spotify_id,
                    outcome: 'created',
                    id: data.id,
                });
                counts.created = (counts.created || 0) + 1;
            } catch (e: any) {
                results.push({
                    ingest_key: item.ingest_key,
                    spotify_id: item.spotify_id,
                    outcome: 'error',
                    error: e?.message || 'ingest failed',
                });
                counts.error = (counts.error || 0) + 1;
            }
        }

        return NextResponse.json({ counts, results });
    } catch (error: any) {
        console.error('Inbox ingest failed:', error);
        return NextResponse.json(
            { error: error?.message || 'ingest failed' },
            { status: 500 }
        );
    }
}
