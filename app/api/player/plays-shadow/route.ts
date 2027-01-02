import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { normalizeKey } from '@/lib/lastfm';

// POST /api/player/plays-shadow
// Parallel-recording intake for play events detected by the Android
// scrobbler (HubScreen app). Events land in the plays_shadow table
// ONLY: nothing here reads or writes the plays table, so play-count
// aggregates and displays are completely unaffected while the
// Android-side counts are compared against the Spotify collector.
// Design: workspace design doc PLAYS-PARALLEL-DESIGN.md (2027-01-02).
//
// Auth: X-Api-Key must match the HUB_API_KEY environment variable,
// same pattern as rate-by-meta / hub-album. Fail-closed: when the
// variable is unset the route answers 503 and saves nothing.
//
// Body: { sent_at?: string, events: [event, ...] }  (max 100 events)
//   event: { event_id (uuid), started_at, detected_at?, ended_at?,
//            artist, title, album?, duration_ms?, played_ms,
//            max_position_ms?, status: 'completed' | 'skipped',
//            confirm_rule?, player_package?, app_version? }
//
// Responses the Android queue keys on:
//   200 { results: [{ event_id, result, reason? }], server_time }
//       result: 'inserted' | 'duplicate' | 'rejected'
//       Item-level problems are 'rejected' with a reason; the batch
//       as a whole still succeeds. inserted/duplicate/rejected items
//       may all be dropped from the client queue.
//   400 { status: 'bad_request', reason }  whole batch malformed
//   401 { status: 'unauthorized' }         stop, do not retry
//   503 { status: 'not_configured' }       retry later
//   other 5xx                              retry with backoff
//
// Idempotency: event_id is unique in plays_shadow; resends come back
// as 'duplicate'. No Spotify search/resolution happens here - rows
// store metadata plus normalizeKey keys, same normalization as plays,
// so the two tables can be matched on (artist_key, track_key).

export const dynamic = 'force-dynamic';

const MAX_EVENTS_PER_BATCH = 100;
const MAX_BODY_BYTES = 256 * 1024;
const DAILY_CAP = 2000;
const MAX_TEXT_LEN = 512;
const MAX_SHORT_TEXT_LEN = 128;
const MAX_DURATION_MS = 2 * 60 * 60 * 1000;
const PLAYED_OVER_MS = 10 * 1000;
const FUTURE_ALLOW_MS = 10 * 60 * 1000;
const MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
const CLOCK_SKEW_RECORD_MS = 5 * 60 * 1000;
const UUID_RE =
    /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

function checkApiKey(req: NextRequest): 'ok' | 'not_configured' | 'unauthorized' {
    const expected = process.env.HUB_API_KEY;
    if (!expected) return 'not_configured';
    const given = req.headers.get('x-api-key') || '';
    const a = Buffer.from(given);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return 'unauthorized';
    return timingSafeEqual(a, b) ? 'ok' : 'unauthorized';
}

type ItemResult = {
    event_id: string | null;
    result: 'inserted' | 'duplicate' | 'rejected';
    reason?: string;
};

function parseTime(value: unknown): number | null {
    if (typeof value !== 'string' || !value) return null;
    const t = Date.parse(value);
    return Number.isNaN(t) ? null : t;
}

function optText(value: unknown, maxLen: number): string | null | undefined {
    // undefined = invalid, null = absent/empty
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string') return undefined;
    const v = value.trim();
    if (v.length > maxLen) return undefined;
    return v || null;
}

function optInt(value: unknown): number | null | undefined {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
    return value;
}

// Validate one event and build its plays_shadow row.
// Returns { row } or { reason }.
function validateEvent(
    rawEv: unknown,
    now: number,
    clockSkewMs: number | null
): { row: Record<string, unknown> } | { reason: string } {
    if (!rawEv || typeof rawEv !== 'object') return { reason: 'not_an_object' };
    const ev = rawEv as Record<string, unknown>;
    if (typeof ev.event_id !== 'string' || !UUID_RE.test(ev.event_id)) {
        return { reason: 'invalid_event_id' };
    }
    const artist = optText(ev.artist, MAX_TEXT_LEN);
    const title = optText(ev.title, MAX_TEXT_LEN);
    const album = optText(ev.album, MAX_TEXT_LEN);
    if (artist === undefined || title === undefined || album === undefined) {
        return { reason: 'text_too_long' };
    }
    if (!artist || !title) return { reason: 'missing_artist_or_title' };
    if (ev.status !== 'completed' && ev.status !== 'skipped') {
        return { reason: 'invalid_status' };
    }

    const startedAt = parseTime(ev.started_at);
    if (startedAt === null) return { reason: 'invalid_started_at' };
    if (startedAt > now + FUTURE_ALLOW_MS) return { reason: 'started_at_in_future' };
    if (startedAt < now - MAX_AGE_MS) return { reason: 'started_at_too_old' };

    const detectedAt =
        ev.detected_at === undefined || ev.detected_at === null
            ? null
            : parseTime(ev.detected_at);
    if (ev.detected_at != null && detectedAt === null) {
        return { reason: 'invalid_detected_at' };
    }
    const endedAt =
        ev.ended_at === undefined || ev.ended_at === null
            ? null
            : parseTime(ev.ended_at);
    if (ev.ended_at != null && endedAt === null) {
        return { reason: 'invalid_ended_at' };
    }
    if (
        (detectedAt !== null && detectedAt > now + FUTURE_ALLOW_MS) ||
        (endedAt !== null && endedAt > now + FUTURE_ALLOW_MS)
    ) {
        return { reason: 'timestamp_in_future' };
    }

    const durationMs = optInt(ev.duration_ms);
    const playedMs = optInt(ev.played_ms);
    const maxPositionMs = optInt(ev.max_position_ms);
    if (durationMs === undefined || playedMs === undefined || maxPositionMs === undefined) {
        return { reason: 'invalid_ms_value' };
    }
    if (durationMs !== null && (durationMs < 0 || durationMs > MAX_DURATION_MS)) {
        return { reason: 'duration_ms_out_of_range' };
    }
    if (playedMs === null) return { reason: 'missing_played_ms' };
    const playedCap =
        durationMs !== null && durationMs > 0
            ? durationMs + PLAYED_OVER_MS
            : MAX_DURATION_MS + PLAYED_OVER_MS;
    if (playedMs < 0 || playedMs > playedCap) {
        return { reason: 'played_ms_out_of_range' };
    }
    if (
        maxPositionMs !== null &&
        (maxPositionMs < 0 || maxPositionMs > playedCap)
    ) {
        return { reason: 'max_position_ms_out_of_range' };
    }

    const confirmRule = optText(ev.confirm_rule, MAX_SHORT_TEXT_LEN);
    const playerPackage = optText(ev.player_package, MAX_SHORT_TEXT_LEN);
    const appVersion = optText(ev.app_version, MAX_SHORT_TEXT_LEN);
    if (
        confirmRule === undefined ||
        playerPackage === undefined ||
        appVersion === undefined
    ) {
        return { reason: 'text_too_long' };
    }

    return {
        row: {
            event_id: ev.event_id.toLowerCase(),
            started_at: new Date(startedAt).toISOString(),
            detected_at: detectedAt === null ? null : new Date(detectedAt).toISOString(),
            ended_at: endedAt === null ? null : new Date(endedAt).toISOString(),
            artist_name: artist,
            track_title: title,
            album_title: album,
            artist_key: normalizeKey(artist),
            track_key: normalizeKey(title),
            album_key: album ? normalizeKey(album) || null : null,
            duration_ms: durationMs,
            played_ms: playedMs,
            max_position_ms: maxPositionMs,
            status: ev.status,
            confirm_rule: confirmRule,
            player_package: playerPackage,
            app_version: appVersion,
            clock_skew_ms: clockSkewMs,
        },
    };
}

export async function POST(req: NextRequest) {
    const auth = checkApiKey(req);
    if (auth === 'not_configured') {
        return NextResponse.json({ status: 'not_configured' }, { status: 503 });
    }
    if (auth === 'unauthorized') {
        return NextResponse.json({ status: 'unauthorized' }, { status: 401 });
    }

    const raw = await req.text();
    if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
        return NextResponse.json(
            { status: 'bad_request', reason: 'body_too_large' },
            { status: 400 }
        );
    }
    let body: { sent_at?: unknown; events?: unknown };
    try {
        body = JSON.parse(raw);
    } catch {
        return NextResponse.json(
            { status: 'bad_request', reason: 'invalid_json' },
            { status: 400 }
        );
    }
    if (!body || !Array.isArray(body.events) || body.events.length === 0) {
        return NextResponse.json(
            { status: 'bad_request', reason: 'events_required' },
            { status: 400 }
        );
    }
    if (body.events.length > MAX_EVENTS_PER_BATCH) {
        return NextResponse.json(
            { status: 'bad_request', reason: 'too_many_events' },
            { status: 400 }
        );
    }

    const now = Date.now();
    const sentAt = parseTime(body.sent_at);
    const skew = sentAt === null ? null : sentAt - now;
    const clockSkewMs =
        skew !== null && Math.abs(skew) > CLOCK_SKEW_RECORD_MS ? skew : null;

    const results: ItemResult[] = new Array(body.events.length);
    const valid: { index: number; row: Record<string, unknown> }[] = [];
    const seenInBatch = new Set<string>();

    body.events.forEach((ev: unknown, index: number) => {
        const v = validateEvent(ev, now, clockSkewMs);
        if ('reason' in v) {
            const rawId =
                ev && typeof ev === 'object'
                    ? (ev as Record<string, unknown>).event_id
                    : null;
            results[index] = {
                event_id: typeof rawId === 'string' ? rawId : null,
                result: 'rejected',
                reason: v.reason,
            };
            return;
        }
        const id = v.row.event_id as string;
        if (seenInBatch.has(id)) {
            results[index] = { event_id: id, result: 'duplicate' };
            return;
        }
        seenInBatch.add(id);
        valid.push({ index, row: v.row });
    });

    if (valid.length > 0) {
        // Mark already-recorded events as duplicates first so resends
        // do not consume the daily cap.
        const ids = valid.map((v) => v.row.event_id as string);
        const { data: existing, error: existingError } = await supabaseAdmin
            .from('plays_shadow')
            .select('event_id')
            .in('event_id', ids);
        if (existingError) {
            console.error('plays_shadow existing check error:', existingError);
            return NextResponse.json({ status: 'error' }, { status: 500 });
        }
        const existingIds = new Set((existing || []).map((r) => r.event_id));
        const fresh = valid.filter((v) => {
            if (existingIds.has(v.row.event_id as string)) {
                results[v.index] = {
                    event_id: v.row.event_id as string,
                    result: 'duplicate',
                };
                return false;
            }
            return true;
        });

        if (fresh.length > 0) {
            // Sanity cap on rows received per JST day.
            const jstNow = new Date(now + 9 * 60 * 60 * 1000);
            jstNow.setUTCHours(0, 0, 0, 0);
            const todayStartISO = new Date(
                jstNow.getTime() - 9 * 60 * 60 * 1000
            ).toISOString();
            const { count, error: countError } = await supabaseAdmin
                .from('plays_shadow')
                .select('id', { count: 'exact', head: true })
                .gte('received_at', todayStartISO);
            if (countError) {
                console.error('plays_shadow daily count error:', countError);
                return NextResponse.json({ status: 'error' }, { status: 500 });
            }
            const allowance = Math.max(0, DAILY_CAP - (count ?? 0));
            const toInsert = fresh.slice(0, allowance);
            for (const v of fresh.slice(allowance)) {
                results[v.index] = {
                    event_id: v.row.event_id as string,
                    result: 'rejected',
                    reason: 'daily_cap',
                };
            }

            if (toInsert.length > 0) {
                const { data: inserted, error: insertError } = await supabaseAdmin
                    .from('plays_shadow')
                    .upsert(
                        toInsert.map((v) => v.row),
                        { onConflict: 'event_id', ignoreDuplicates: true }
                    )
                    .select('event_id');
                if (insertError) {
                    console.error('plays_shadow insert error:', insertError);
                    return NextResponse.json({ status: 'error' }, { status: 500 });
                }
                const insertedIds = new Set(
                    (inserted || []).map((r) => r.event_id)
                );
                for (const v of toInsert) {
                    const id = v.row.event_id as string;
                    // Not in the returned set = a concurrent insert won
                    // the race; that is still a duplicate, not an error.
                    results[v.index] = {
                        event_id: id,
                        result: insertedIds.has(id) ? 'inserted' : 'duplicate',
                    };
                }
            }
        }
    }

    return NextResponse.json({
        results,
        server_time: new Date(now).toISOString(),
    });
}
