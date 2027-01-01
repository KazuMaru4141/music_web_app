import { linkInboxDb, type LinkInboxRow } from './server';
import {
    planCheckSync,
    fridayWeekFor,
    weekFor,
    type CheckSyncInput,
    type ChecklistItemRow,
} from './check-sync-plan';

export {
    planCheckSync,
    fridayWeekFor,
    weekFor,
    type CheckSyncInput,
    type CheckSyncPlan,
    type ChecklistItemRow,
} from './check-sync-plan';

// DB application of Check連携 (phase 3 案A). Planning logic lives in
// check-sync-plan.ts (pure, unit-tested).

export interface CheckSyncResult {
    inserted: number;
    updated: number;
    skipped: number;
    /** inboxId -> checklistId (inserted and matched rows). */
    links: Record<string, number>;
    error?: string;
}

/**
 * Apply Check連携 for Tanked rows. Never throws: the Tank add already
 * succeeded, so a Check failure is reported, not fatal. Re-running is
 * idempotent (existing items are matched, judgments preserved).
 */
export async function syncTankedRowsToCheck(
    inputs: readonly CheckSyncInput[]
): Promise<CheckSyncResult> {
    const result: CheckSyncResult = { inserted: 0, updated: 0, skipped: 0, links: {} };
    const albumInputs = inputs.filter(
        (i) => i.row.spotify_type === 'album' && i.row.spotify_id
    );
    result.skipped = inputs.length - albumInputs.length;
    if (albumInputs.length === 0) return result;

    try {
        const now = new Date();
        const weeks = [...new Set(albumInputs.map((i) => weekFor(i.row, now)))];
        const spotifyIds = albumInputs.map((i) => i.row.spotify_id as string);
        const checklistIds = albumInputs
            .map((i) => i.row.checklist_item_id)
            .filter((v): v is number => typeof v === 'number');

        // Existing candidates: same weeks (position + title match),
        // same Spotify album (any week), or already-linked ids.
        const queries = [
            linkInboxDb.from('checklist_items').select('*').in('week', weeks),
            linkInboxDb
                .from('checklist_items')
                .select('*')
                .in('spotify_album_id', spotifyIds),
        ];
        if (checklistIds.length > 0) {
            queries.push(
                linkInboxDb.from('checklist_items').select('*').in('id', checklistIds)
            );
        }
        const existingById = new Map<number, ChecklistItemRow>();
        const maxPositionByWeek: Record<string, number> = {};
        for (const q of queries) {
            const { data, error } = await q;
            if (error) throw error;
            for (const item of (data || []) as ChecklistItemRow[]) {
                existingById.set(item.id, item);
                if (weeks.includes(item.week)) {
                    maxPositionByWeek[item.week] = Math.max(
                        maxPositionByWeek[item.week] || 0,
                        item.position || 0
                    );
                }
            }
        }

        const plan = planCheckSync(
            albumInputs,
            [...existingById.values()],
            maxPositionByWeek,
            now
        );
        result.skipped += plan.skipped.length;
        result.links = { ...plan.links };

        if (plan.inserts.length > 0) {
            const rows = plan.inserts.map(({ inboxId: _inboxId, ...rest }) => rest);
            const { data, error } = await linkInboxDb
                .from('checklist_items')
                .insert(rows)
                .select('id, week, position');
            if (error) throw error;
            const byWeekPosition = new Map<string, number>(
                (data || []).map((d: any) => [`${d.week}:${d.position}`, d.id as number])
            );
            for (const insert of plan.inserts) {
                const id = byWeekPosition.get(`${insert.week}:${insert.position}`);
                if (id) result.links[insert.inboxId] = id;
            }
            result.inserted = (data || []).length;
        }

        for (const update of plan.updates) {
            const patch: Record<string, unknown> = {
                tank: true,
                updated_at: now.toISOString(),
            };
            if (update.tank_added !== undefined) patch.tank_added = update.tank_added;
            const { error } = await linkInboxDb
                .from('checklist_items')
                .update(patch)
                .eq('id', update.checklistId);
            if (error) throw error;
            result.updated += 1;
        }

        // Persist the link back onto the inbox rows that lack it.
        for (const input of albumInputs) {
            const checklistId = result.links[input.row.id];
            if (checklistId && input.row.checklist_item_id !== checklistId) {
                const { error } = await linkInboxDb
                    .from('link_inbox')
                    .update({ checklist_item_id: checklistId })
                    .eq('id', input.row.id);
                if (error) throw error;
            }
        }
        return result;
    } catch (error: any) {
        console.error('Check sync failed:', error);
        return { ...result, error: error?.message || 'check sync failed' };
    }
}
