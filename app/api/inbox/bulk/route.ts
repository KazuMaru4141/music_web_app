import { NextRequest, NextResponse } from 'next/server';
import { POST as albumTankPost } from '@/app/api/album-tank/route';
import {
    checkLinkInboxAuth,
    linkInboxDb,
    type LinkInboxRow,
} from '@/lib/link-inbox/server';
import { TANKS, tankForOrigins, type TankKind } from '@/lib/link-inbox/unified';
import { syncTankedRowsToCheck, type CheckSyncInput } from '@/lib/link-inbox/check-sync';

// POST /api/inbox/bulk { action: 'tank' | 'dismiss', ids: [...] }
// Bulk triage for the unified inbox. Tank routes each row by origin
// (phase 1.5: self-chosen -> PickTank, machine -> CatchTank) and
// delegates to the existing /api/album-tank handler once per Tank,
// marking rows tanked per result; single/EP and errors stay pending
// and are reported per row. Dismiss only touches pending rows.
// Check連携 (phase 3 案A): Tanked albums upsert into checklist_items
// after the Tank add; positions are assigned sequentially per week
// (max position +連番, one insert) and existing judgments are kept.

const MAX_IDS = 200;

export async function POST(req: NextRequest) {
    const denied = checkLinkInboxAuth(req);
    if (denied) return denied;
    try {
        const body = await req.json().catch(() => ({}));
        const action = body?.action;
        const ids: string[] = Array.isArray(body?.ids)
            ? [...new Set<string>(body.ids.filter((x: unknown): x is string => typeof x === 'string'))]
            : [];
        if ((action !== 'tank' && action !== 'dismiss') || ids.length === 0 || ids.length > MAX_IDS) {
            return NextResponse.json(
                { error: `action (tank|dismiss) and ids (1-${MAX_IDS}) required` },
                { status: 400 }
            );
        }

        const { data, error } = await linkInboxDb
            .from('link_inbox')
            .select('*')
            .in('id', ids);
        if (error) throw error;
        const rows = (data || []) as LinkInboxRow[];
        const byId = new Map(rows.map((r) => [r.id, r]));
        const now = new Date().toISOString();

        if (action === 'dismiss') {
            const targets = rows.filter((r) => r.status === 'pending');
            if (targets.length > 0) {
                const { error: updateError } = await linkInboxDb
                    .from('link_inbox')
                    .update({ status: 'dismissed', dismissed_at: now, updated_at: now })
                    .in('id', targets.map((r) => r.id))
                    .eq('status', 'pending');
                if (updateError) throw updateError;
            }
            const dismissedIds = new Set(targets.map((r) => r.id));
            return NextResponse.json({
                dismissed: targets.length,
                results: ids.map((id) => ({
                    id,
                    outcome: dismissedIds.has(id)
                        ? 'dismissed'
                        : byId.has(id)
                          ? 'skipped'
                          : 'not_found',
                })),
            });
        }

        // action === 'tank': group by routed Tank, one delegate
        // call per Tank (at most two).
        const results: any[] = [];
        const checkInputs: CheckSyncInput[] = [];
        const groups: Record<TankKind, { albumIds: string[]; trackIds: string[]; rowBySpotifyId: Map<string, LinkInboxRow> }> = {
            pick: { albumIds: [], trackIds: [], rowBySpotifyId: new Map() },
            catch: { albumIds: [], trackIds: [], rowBySpotifyId: new Map() },
        };
        for (const id of ids) {
            const row = byId.get(id);
            if (!row) {
                results.push({ id, outcome: 'not_found', added: 0 });
                continue;
            }
            const tank = tankForOrigins(row.origin_kinds, row.sources);
            if (row.status === 'tanked') {
                checkInputs.push({ row, added: 0 });
                results.push({ id, outcome: 'already_tanked', added: 0, tank, tank_name: TANKS[tank].name });
                continue;
            }
            if (row.status !== 'pending' || !row.spotify_id ||
                (row.spotify_type !== 'album' && row.spotify_type !== 'track')) {
                results.push({ id, outcome: 'skipped', added: 0, tank, error: '未確定のためTankへ送れません' });
                continue;
            }
            const group = groups[tank];
            group.rowBySpotifyId.set(row.spotify_id, row);
            if (row.spotify_type === 'album') group.albumIds.push(row.spotify_id);
            else group.trackIds.push(row.spotify_id);
        }

        const tankedRowIds: string[] = [];
        let totalAdded = 0;
        const tankSummary: Record<TankKind, { tanked: number; added: number }> = {
            pick: { tanked: 0, added: 0 },
            catch: { tanked: 0, added: 0 },
        };
        for (const tank of ['pick', 'catch'] as TankKind[]) {
            const group = groups[tank];
            if (group.albumIds.length === 0 && group.trackIds.length === 0) continue;
            const tankReq = new NextRequest(new URL('/api/album-tank', req.nextUrl.origin), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ album_ids: group.albumIds, track_ids: group.trackIds, tank }),
            });
            const tankRes = await albumTankPost(tankReq);
            const tankData = await tankRes.json().catch(() => ({}));
            if (tankRes.status === 401) {
                return NextResponse.json({ error: 'DeepDiveに再ログインして' }, { status: 401 });
            }
            if (!tankRes.ok) {
                return NextResponse.json(
                    { error: tankData?.error || `${TANKS[tank].name} failed` },
                    { status: 502 }
                );
            }
            for (const result of tankData.results || []) {
                const spotifyId = result.album_id || result.track_id;
                const row = spotifyId ? group.rowBySpotifyId.get(spotifyId) : undefined;
                if (!row) continue;
                const added = typeof result.added === 'number' ? result.added : 0;
                const isTypeSkip =
                    result.status === 'skipped' &&
                    typeof result.reason === 'string' &&
                    result.reason.startsWith('type is');
                if (result.status === 'error' || isTypeSkip) {
                    results.push({
                        id: row.id,
                        outcome: 'error',
                        added: 0,
                        tank,
                        tank_name: TANKS[tank].name,
                        error: isTypeSkip
                            ? `シングル/EPのためTank対象外です（${result.reason}）`
                            : result.reason || `${TANKS[tank].name} failed`,
                    });
                    continue;
                }
                tankedRowIds.push(row.id);
                checkInputs.push({ row, added });
                totalAdded += added;
                tankSummary[tank].tanked += 1;
                tankSummary[tank].added += added;
                results.push({
                    id: row.id,
                    outcome: 'tanked',
                    added,
                    tank,
                    tank_name: TANKS[tank].name,
                    zero_unrated: row.spotify_type === 'album' && added === 0,
                    already: row.spotify_type === 'track' && added === 0,
                });
            }
        }

        if (tankedRowIds.length > 0) {
            const { error: updateError } = await linkInboxDb
                .from('link_inbox')
                .update({ status: 'tanked', tanked_at: now, updated_at: now })
                .in('id', tankedRowIds)
                .eq('status', 'pending');
            if (updateError) throw updateError;
        }

        const check = await syncTankedRowsToCheck(checkInputs);

        return NextResponse.json({
            tanked: tankedRowIds.length,
            check,
            total_added: totalAdded,
            tanks: {
                pick: { ...tankSummary.pick, tank_name: TANKS.pick.name },
                catch: { ...tankSummary.catch, tank_name: TANKS.catch.name },
            },
            results,
        });
    } catch (error: any) {
        console.error('Inbox bulk failed:', error);
        return NextResponse.json({ error: error?.message || 'bulk failed' }, { status: 500 });
    }
}
