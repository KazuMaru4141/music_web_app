import { normalizeForAutoResolve } from './parse';
import type { LinkInboxRow } from './server';
import type { InboxSourceEntry } from './unified';

// Check連携 (phase 3, 案A): when an Inbox row is Tanked, upsert it into
// checklist_items so Check stays the "listened / to-listen" record.
// Dismissed rows never reach Check. Existing Check rows keep their
// heard / rating / skip / memo untouched; only tank flags are set.
// Spec: inbox-unification/SPEC.md §7.3.

export interface ChecklistItemRow {
    id: number;
    week: string;
    position: number;
    persona: string | null;
    artist: string | null;
    title: string | null;
    note: string | null;
    spotify_album_id: string | null;
    spotlight: boolean | null;
    heard: boolean | null;
    rating: string | null;
    skip: boolean | null;
    memo: string | null;
    tank: boolean | null;
    tank_added: number | null;
}

export interface CheckSyncInput {
    row: LinkInboxRow;
    /** Tracks actually added to the Tank for this row (0 = already / none). */
    added: number;
}

export interface CheckInsert {
    inboxId: string;
    week: string;
    position: number;
    persona: string;
    artist: string;
    title: string;
    note: string | null;
    spotify_album_id: string;
    spotlight: boolean;
    tank: true;
    tank_added: number;
}

export interface CheckUpdate {
    inboxId: string;
    checklistId: number;
    tank: true;
    /** Only set when this Tank added tracks; never lowers an old count. */
    tank_added?: number;
}

export interface CheckSyncPlan {
    inserts: CheckInsert[];
    updates: CheckUpdate[];
    /** inboxId -> checklistId for rows matched to an existing item. */
    links: Record<string, number>;
    skipped: { inboxId: string; reason: string }[];
}

/**
 * Friday (YYYY-MM-DD, Asia/Tokyo) of the week containing `date`.
 * Checklist weeks are keyed by their Friday; Saturday..Thursday map
 * back to the most recent Friday.
 */
export function fridayWeekFor(date: Date): string {
    const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
    const dow = jst.getUTCDay(); // 0=Sun .. 5=Fri .. 6=Sat (in JST)
    const daysSinceFriday = (dow + 2) % 7;
    jst.setUTCDate(jst.getUTCDate() - daysSinceFriday);
    return jst.toISOString().slice(0, 10);
}

function personaFor(row: LinkInboxRow): string {
    const personaSource = (row.sources || []).find(
        (s: InboxSourceEntry) => s.kind === 'persona' && s.detail
    );
    if (personaSource?.detail) return personaSource.detail;
    if (row.origin_detail) return row.origin_detail;
    switch (row.origin_kind) {
        case 'playlist':
            return '公式プレイリスト';
        case 'playlist_manual':
            return 'プレイリスト取り込み';
        case 'watch':
            return '新譜監視';
        case 'apple':
            return 'Apple';
        case 'persona':
            return 'ペルソナ';
        default:
            return 'リンク';
    }
}

export function weekFor(row: LinkInboxRow, now: Date): string {
    if (row.origin_week && /^\d{4}-\d{2}-\d{2}$/.test(row.origin_week)) {
        return row.origin_week;
    }
    const sourceWeek = (row.sources || []).find(
        (s: InboxSourceEntry) => s.week && /^\d{4}-\d{2}-\d{2}$/.test(s.week)
    )?.week;
    return sourceWeek || fridayWeekFor(now);
}

/**
 * Pure planning step (unit-testable): decide inserts / updates / links
 * without touching the DB. Positions are assigned sequentially per
 * week starting after that week's current maximum, so a bulk Tank
 * never collides on the (week, position) unique constraint.
 */
export function planCheckSync(
    inputs: readonly CheckSyncInput[],
    existing: readonly ChecklistItemRow[],
    maxPositionByWeek: Readonly<Record<string, number>>,
    now: Date = new Date()
): CheckSyncPlan {
    const plan: CheckSyncPlan = { inserts: [], updates: [], links: {}, skipped: [] };
    const nextPosition: Record<string, number> = { ...maxPositionByWeek };
    const claimed = new Set<number>();

    const findExisting = (row: LinkInboxRow, week: string): ChecklistItemRow | undefined => {
        if (row.checklist_item_id) {
            const byId = existing.find((e) => e.id === row.checklist_item_id);
            if (byId) return byId;
        }
        if (row.spotify_id) {
            const bySpotify = existing.filter(
                (e) => e.spotify_album_id === row.spotify_id && !claimed.has(e.id)
            );
            const sameWeek = bySpotify.find((e) => e.week === week);
            if (sameWeek) return sameWeek;
            if (bySpotify.length > 0) return bySpotify[0];
        }
        const artist = normalizeForAutoResolve(row.artist_name);
        const title = normalizeForAutoResolve(row.title);
        if (artist && title) {
            return existing.find(
                (e) =>
                    e.week === week &&
                    !claimed.has(e.id) &&
                    normalizeForAutoResolve(e.artist) === artist &&
                    normalizeForAutoResolve(e.title) === title
            );
        }
        return undefined;
    };

    for (const { row, added } of inputs) {
        if (row.spotify_type !== 'album' || !row.spotify_id) {
            plan.skipped.push({ inboxId: row.id, reason: 'not an album row' });
            continue;
        }
        const week = weekFor(row, now);
        const match = findExisting(row, week);
        if (match) {
            claimed.add(match.id);
            plan.links[row.id] = match.id;
            const update: CheckUpdate = { inboxId: row.id, checklistId: match.id, tank: true };
            if (added > 0 && added > (match.tank_added || 0)) update.tank_added = added;
            plan.updates.push(update);
            continue;
        }
        const position = (nextPosition[week] || 0) + 1;
        nextPosition[week] = position;
        plan.inserts.push({
            inboxId: row.id,
            week,
            position,
            persona: personaFor(row),
            artist: row.artist_name || '',
            title: row.title || '',
            note: row.reason || null,
            spotify_album_id: row.spotify_id,
            spotlight: (row.sources || []).some((s: InboxSourceEntry) => s.spotlight),
            tank: true,
            tank_added: added,
        });
    }
    return plan;
}

