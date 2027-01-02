'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Ban, CheckSquare, ExternalLink, EyeOff, ListPlus, Loader2, MoreHorizontal, Play, Plus, Search, Square, Trash2, X } from 'lucide-react';
import { TANKS, originDetailName, originLineLabel, otherTank, tankForOrigins, type TankKind } from '@/lib/link-inbox/unified';

// Unified inbox (DIVE > Inbox). One list for every origin: shared
// links plus machine-ingested rows (persona / playlist / watch /
// apple / playlist_manual), filtered by origin chips. Confirmed
// Spotify rows go to PickTank / CatchTank by origin (phase 1.5);
// unresolved rows show
// Spotify candidates. Candidate search + strict auto-resolve run
// lazily on view, at most 10 rows per view, stopping on quota
// errors; Tank add stays manual.

const ORIGIN_LABEL: Record<string, string> = {
    link: 'リンク',
    persona: 'ペルソナ',
    playlist: 'プレイリスト',
    watch: '監視',
    apple: 'Apple',
    playlist_manual: '手動取り込み',
};
const ORIGIN_FILTERS = ['all', 'link', 'persona', 'playlist', 'watch', 'apple', 'playlist_manual'];

const SERVICE_LABEL: Record<string, string> = {
    spotify: 'Spotify',
    apple_music: 'Apple Musicから変換',
    youtube: 'YouTubeから変換',
    youtube_music: 'YouTube Musicから変換',
    bandcamp: 'Bandcampから変換',
    aoty: 'AOTY',
    x: 'X',
    other: 'リンク',
};

async function postJson(url: string, body?: unknown) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body ?? {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
    return data;
}

export default function LinkInboxTab({
    onPendingCountChange,
}: {
    onPendingCountChange?: (count: number) => void;
}) {
    const [items, setItems] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [busyId, setBusyId] = useState<string | null>(null);
    const [tankedLabel, setTankedLabel] = useState<Record<string, string>>({});
    const [queryInput, setQueryInput] = useState<Record<string, string>>({});
    const [toast, setToast] = useState<{ message: string; undoId?: string; undoIds?: string[] } | null>(null);
    // tanked + dismissed rows still in the table (済みを掃除 target).
    // null = count not loaded yet / failed; the button stays usable.
    const [doneCount, setDoneCount] = useState<number | null>(null);
    const [cleaning, setCleaning] = useState(false);
    const [origin, setOrigin] = useState('all');
    const [originCounts, setOriginCounts] = useState<Record<string, number>>({});
    const [selectMode, setSelectMode] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [bulkBusy, setBulkBusy] = useState(false);
    const autoSearchedRef = useRef<Set<string>>(new Set());
    const [menuRowId, setMenuRowId] = useState<string | null>(null);
    const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressedRef = useRef(false);
    // Playlist manual import sheet (phase 1.5)
    const [importOpen, setImportOpen] = useState(false);
    const [importUrl, setImportUrl] = useState('');
    const [importPreview, setImportPreview] = useState<any | null>(null);
    const [importBusy, setImportBusy] = useState(false);
    const [importError, setImportError] = useState('');

    const reportCount = useCallback(
        (rows: any[], tanked: Record<string, string>) => {
            onPendingCountChange?.(rows.filter((r) => !tanked[r.id]).length);
        },
        [onPendingCountChange]
    );

    const load = useCallback(() => {
        setLoading(true);
        setError('');
        fetch(`/api/link-inbox?status=pending${origin !== 'all' ? `&origin=${origin}` : ''}`)
            .then(async (res) => {
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to load');
                return data;
            })
            .then((data) => {
                setItems(data.items || []);
                setOriginCounts(data.origin_counts || {});
                onPendingCountChange?.(data.origin_counts?.all ?? data.total ?? (data.items || []).length);
            })
            .catch((e) => setError(e.message || 'Failed to load'))
            .finally(() => setLoading(false));
        fetch('/api/link-inbox/cleanup')
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data && typeof data.total === 'number') setDoneCount(data.total);
            })
            .catch(() => {});
    }, [onPendingCountChange, origin]);

    useEffect(() => { load(); }, [load]);

    // Shared playlist link (/share -> /discover?tab=inbox&import=<url>):
    // open the import sheet prefilled and preview right away.
    useEffect(() => {
        const param = new URLSearchParams(window.location.search).get('import');
        if (param) {
            setImportUrl(param);
            setImportOpen(true);
            void runImportPreview(param);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), toast.undoIds?.length ? 15000 : 6000);
        return () => clearTimeout(t);
    }, [toast]);

    const patchItem = useCallback((id: string, patch: any) => {
        setItems((prev) => prev.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    }, []);

    // Unresolved rows are candidate-searched one at a time when the
    // list is shown (quota-friendly). Rows that already carry stored
    // candidates only get the offline auto-resolve check (auto_only,
    // no Spotify call). An exact artist + album match comes back
    // auto-confirmed; Tank add stays manual.
    useEffect(() => {
        const targets = items.filter(
            (r) =>
                !r.spotify_id &&
                !r.unsupported_reason &&
                (!r.candidates || r.candidates.length > 0) &&
                (r.search_query || r.title || r.source_service === 'x') &&
                !autoSearchedRef.current.has(r.id)
        );
        if (targets.length === 0) return;
        let cancelled = false;
        (async () => {
            // At most 10 lazy searches per view; the rest wait for
            // the next time the list is opened.
            for (const row of targets.slice(0, 10)) {
                if (cancelled) break;
                autoSearchedRef.current.add(row.id);
                try {
                    const data = await postJson(`/api/link-inbox/${row.id}/search`, {
                        auto_only: !!(row.candidates && row.candidates.length > 0),
                    });
                    if (cancelled) break;
                    if (data.merged) {
                        // 後追い合体: this row folded into an existing
                        // one; reload to show the surviving row state.
                        load();
                        break;
                    }
                    patchItem(row.id, data.item || { candidates: data.candidates });
                    if (data.auto_resolved) {
                        setToast({
                            message: `「${data.item?.title || row.title || 'リンク'}」を自動確定しました`,
                        });
                    }
                } catch (e: any) {
                    // Quota / rate limit: stop this round entirely
                    // instead of retrying row after row.
                    if (/429|quota|rate/i.test(e?.message || '')) break;
                    if (!cancelled && !row.candidates) {
                        patchItem(row.id, { candidates: [] });
                    }
                }
            }
        })();
        return () => { cancelled = true; };
    }, [items, patchItem, load]);

    const onTank = async (row: any, tankOverride?: TankKind) => {
        if (busyId) return;
        setBusyId(row.id);
        setMenuRowId(null);
        try {
            const data = await postJson(
                `/api/link-inbox/${row.id}/tank`,
                tankOverride ? { tank: tankOverride } : {}
            );
            const tankName = data.tank_name || TANKS[tankForOrigins(row.origin_kinds, row.sources)].name;
            const label = data.zero_unrated
                ? '未再生0曲（追加なし）'
                : data.already
                  ? 'Tank済み'
                  : `Tank済み（${data.added}曲）`;
            setTankedLabel((prev) => {
                const next = { ...prev, [row.id]: label };
                reportCount(items, next);
                return next;
            });
            setDoneCount((prev) => (prev === null ? prev : prev + 1));
            setToast({
                message: data.zero_unrated
                    ? '未再生の追加対象がありませんでした'
                    : data.already
                      ? `すでに${tankName}に入っています`
                      : `${tankName}に${data.added}曲追加しました`,
            });
        } catch (e: any) {
            alert(`Tankに追加できませんでした: ${e.message}`);
        } finally {
            setBusyId(null);
        }
    };

    const onPickCandidate = async (row: any, candidate: any) => {
        if (busyId) return;
        setBusyId(row.id);
        try {
            const data = await postJson(`/api/link-inbox/${row.id}/resolve`, {
                spotify_id: candidate.id,
                spotify_type: candidate.type,
            });
            if (data.merged) {
                setBusyId(null);
                if (data.item?.status === 'pending') {
                    setToast({ message: '既存の行に合体しました' });
                    await onTank(data.item);
                } else {
                    setToast({
                        message:
                            data.item?.status === 'tanked'
                                ? 'すでにTank済みの盤でした'
                                : 'スルー済みの盤でした（復活させません）',
                    });
                }
                load();
                return;
            }
            patchItem(row.id, data.item);
            setBusyId(null);
            await onTank({ ...row, ...data.item });
        } catch (e: any) {
            alert(`確定できませんでした: ${e.message}`);
            setBusyId(null);
        }
    };

    const onSearch = async (row: any) => {
        if (busyId) return;
        setBusyId(row.id);
        try {
            const query = (queryInput[row.id] ?? row.search_query ?? row.title ?? '').trim();
            const data = await postJson(`/api/link-inbox/${row.id}/search`, { query });
            if (data.merged) {
                setToast({ message: '既存の行に合体しました' });
                load();
                return;
            }
            patchItem(
                row.id,
                data.item || { candidates: data.candidates, search_query: query }
            );
            if (data.auto_resolved) {
                setToast({
                    message: `「${data.item?.title || row.title || 'リンク'}」を自動確定しました`,
                });
            } else if ((data.candidates || []).length === 0) {
                setToast({ message: '候補が見つかりませんでした' });
            }
        } catch (e: any) {
            alert(`候補検索に失敗しました: ${e.message}`);
        } finally {
            setBusyId(null);
        }
    };

    const onDismiss = async (row: any) => {
        setItems((prev) => {
            const next = prev.filter((x) => x.id !== row.id);
            reportCount(next, tankedLabel);
            return next;
        });
        setDoneCount((prev) => (prev === null ? prev : prev + 1));
        setToast({ message: `「${row.title || 'リンク'}」をスルーしました`, undoId: row.id });
        try {
            await postJson(`/api/link-inbox/${row.id}/dismiss`);
        } catch {
            load();
        }
    };

    const onUndoDismiss = async () => {
        const ids = toast?.undoIds?.length ? toast.undoIds : toast?.undoId ? [toast.undoId] : [];
        if (ids.length === 0) return;
        setToast(null);
        setDoneCount((prev) => (prev === null ? prev : Math.max(0, prev - ids.length)));
        // Restore is idempotent per row; chunk to avoid a burst of requests.
        for (let i = 0; i < ids.length; i += 20) {
            await Promise.all(
                ids.slice(i, i + 20).map((id) => postJson(`/api/link-inbox/${id}/restore`).catch(() => {}))
            );
        }
        load();
    };

    // Hard delete: the row is gone for good (re-sharing the same link
    // creates a fresh row). Confirm first, no Undo.
    const onDelete = async (row: any) => {
        if (busyId) return;
        const name = row.title || row.search_query || 'このリンク';
        if (!window.confirm(`「${name}」を削除しますか？\n同じリンクを再共有すれば、またInboxに入ります。`)) return;
        setBusyId(row.id);
        try {
            const res = await fetch(`/api/link-inbox/${row.id}`, { method: 'DELETE' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
            const wasTanked = !!tankedLabel[row.id];
            setTankedLabel((prev) => {
                const next = { ...prev };
                delete next[row.id];
                return next;
            });
            setItems((prev) => {
                const next = prev.filter((x) => x.id !== row.id);
                reportCount(next, tankedLabel);
                return next;
            });
            if (wasTanked) {
                setDoneCount((prev) => (prev === null ? prev : Math.max(0, prev - 1)));
            }
            setToast({ message: '削除しました' });
        } catch (e: any) {
            alert(`削除できませんでした: ${e.message}`);
        } finally {
            setBusyId(null);
        }
    };

    // 済み一括掃除: tanked + dismissed rows only. Pending rows are
    // never deleted (server-side status filter).
    const onCleanup = async () => {
        if (cleaning) return;
        const countText = doneCount !== null ? `${doneCount}件` : '';
        if (
            !window.confirm(
                `Tank済み・スルー済みの${countText}をまとめて削除しますか？\nまだ捌いていないリンクは消えません。`
            )
        )
            return;
        setCleaning(true);
        try {
            const data = await postJson('/api/link-inbox/cleanup');
            // Rows tanked during this session are still on screen with a
            // Tank済み badge; they were just deleted, so drop them too.
            setItems((prev) => {
                const next = prev.filter((x) => !tankedLabel[x.id]);
                reportCount(next, tankedLabel);
                return next;
            });
            setTankedLabel({});
            setDoneCount(0);
            setToast({ message: `済み${data.deleted ?? 0}件を削除しました` });
        } catch (e: any) {
            alert(`掃除できませんでした: ${e.message}`);
        } finally {
            setCleaning(false);
        }
    };


    const toggleSelected = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    // Bulk dismiss always confirms first (a group misclick once
    // dismissed 140 rows). `confirmLabel` names the scope, e.g. the
    // week group; selection dismiss confirms with the count only.
    // Individual dismiss stays confirm-free for triage speed.
    const onBulk = async (action: 'tank' | 'dismiss', ids?: string[], confirmLabel?: string) => {
        const targetIds = ids || [...selected];
        if (bulkBusy || targetIds.length === 0) return;
        if (
            action === 'dismiss' &&
            !window.confirm(
                `${confirmLabel ? `${confirmLabel}の` : ''}${targetIds.length}件をスルーしますか？\nスルーした分はトーストの「元に戻す」で戻せます。`
            )
        )
            return;
        setBulkBusy(true);
        try {
            const data = await postJson('/api/inbox/bulk', { action, ids: targetIds });
            if (action === 'tank') {
                const failed = (data.results || []).filter((r: any) => r.outcome === 'error');
                const pick = data.tanks?.pick;
                const catchTank = data.tanks?.catch;
                const breakdown = [
                    pick?.tanked ? `PickTank ${pick.tanked}件` : null,
                    catchTank?.tanked ? `CatchTank ${catchTank.tanked}件` : null,
                ].filter(Boolean).join(' ／ ');
                setToast({
                    message: `Tankへ${data.tanked ?? 0}件（${data.total_added ?? 0}曲）${breakdown ? ` ／ ${breakdown}` : ''}${failed.length ? ` ／ 失敗${failed.length}件` : ''}`,
                });
            } else {
                setToast({
                    message: `${data.dismissed ?? 0}件をスルーしました`,
                    undoIds: targetIds,
                });
            }
            setSelected(new Set());
            setSelectMode(false);
            load();
        } catch (e: any) {
            alert(`一括操作に失敗しました: ${e.message}`);
        } finally {
            setBulkBusy(false);
        }
    };

    const onPlay = async (row: any) => {
        if (!row.spotify_id) return;
        try {
            await postJson('/api/player/control', {
                action: 'play_context',
                context_uri: `spotify:${row.spotify_type}:${row.spotify_id}`,
            });
            setToast({ message: `「${row.title || 'アルバム'}」を再生します` });
        } catch (e: any) {
            alert(`再生できませんでした: ${e.message}`);
        }
    };

    const onMuteArtist = async (row: any) => {
        if (!row.artist_name || busyId) return;
        if (!window.confirm(`${row.artist_name} をミュートしますか？
このアーティストの未処理分はすべてスルーされます。`)) return;
        setBusyId(row.id);
        try {
            const data = await postJson('/api/inbox/mute', {
                artist_name: row.artist_name,
                spotify_id: row.spotify_id,
                spotify_type: row.spotify_type,
            });
            setToast({ message: `${row.artist_name} をミュート（${data.dismissed ?? 0}件スルー）` });
            load();
        } catch (e: any) {
            alert(`ミュートできませんでした: ${e.message}`);
        } finally {
            setBusyId(null);
        }
    };

    const runImportPreview = async (url: string) => {
        if (!url.trim() || importBusy) return;
        setImportBusy(true);
        setImportError('');
        setImportPreview(null);
        try {
            const data = await postJson('/api/inbox/import-playlist', {
                url: url.trim(),
                dry_run: true,
            });
            setImportPreview(data);
        } catch (e: any) {
            setImportError(e.message || 'プレビューに失敗しました');
        } finally {
            setImportBusy(false);
        }
    };

    const onImportConfirm = async () => {
        if (!importPreview?.items?.length || importBusy) return;
        setImportBusy(true);
        setImportError('');
        try {
            const data = await postJson('/api/inbox/import-playlist', {
                playlist_id: importPreview.playlist_id,
                playlist_name: importPreview.playlist_name,
                items: importPreview.items,
            });
            const c = data.counts || {};
            setToast({
                message: `取り込み完了：新規${c.created ?? 0}件${c.merged ? ` ／ 合体${c.merged}件` : ''}${c.dismissed_kept ? ` ／ スルー済み${c.dismissed_kept}件はそのまま` : ''}${c.already_tanked ? ` ／ Tank済み${c.already_tanked}件` : ''}`,
            });
            setImportOpen(false);
            setImportPreview(null);
            setImportUrl('');
            setOrigin('playlist_manual');
            load();
        } catch (e: any) {
            setImportError(e.message || '取り込みに失敗しました');
        } finally {
            setImportBusy(false);
        }
    };

    const openImport = (url = '') => {
        setImportUrl(url);
        setImportPreview(null);
        setImportError('');
        setImportOpen(true);
        if (url) void runImportPreview(url);
    };

    const renderRow = (row: any) => {
        const confirmed = !!row.spotify_id && (row.spotify_type === 'album' || row.spotify_type === 'track');
        const unsupported = !!row.unsupported_reason;
        const tanked = tankedLabel[row.id];
        const serviceLabel = SERVICE_LABEL[row.source_service || 'other'] || 'リンク';
        const kinds: string[] = Array.isArray(row.origin_kinds) && row.origin_kinds.length > 0
            ? row.origin_kinds
            : [row.origin_kind || 'link'];
        const originLine = originLineLabel(kinds.includes('link') ? null : row.origin_detail, row.reason);
        const routedTank = tankForOrigins(row.origin_kinds, row.sources);
        const altTank = otherTank(routedTank);
        const isPlaylistRow = row.spotify_type === 'playlist';
        return (
            <div key={row.id} className="relative py-2.5 border-b border-[var(--md-border)] last:border-b-0">
                <div className="flex flex-wrap items-start gap-x-3 gap-y-1 sm:flex-nowrap sm:items-center">
                    {selectMode && !tanked && (
                        <button
                            onClick={() => toggleSelected(row.id)}
                            aria-label={selected.has(row.id) ? '選択を外す' : '選択する'}
                            className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                        >
                            {selected.has(row.id) ? <CheckSquare size={16} /> : <Square size={16} />}
                        </button>
                    )}
                    <span className="relative w-12 h-12 rounded-md overflow-hidden shrink-0 border border-[var(--md-border)] bg-[var(--md-surface-strong)]">
                        {row.image_url ? (
                            // Jacket hosts vary by source service; plain img
                            // avoids next/image remotePatterns limits.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={row.image_url} alt="" className="w-full h-full object-cover" />
                        ) : null}
                    </span>
                    <span className="min-w-[180px] flex-1">
                        {confirmed ? (
                            <button
                                onClick={() => onPlay(row)}
                                title="タップで再生"
                                className="flex max-w-full items-center gap-1.5 text-left text-sm font-bold hover:text-[var(--md-text)] transition"
                            >
                                <Play size={12} className="shrink-0 text-[var(--md-text-sub)]" />
                                <span className="truncate">
                                    {row.title || row.search_query || row.source_url || '(タイトルなし)'}
                                </span>
                            </button>
                        ) : (
                            <span className="block text-sm font-bold truncate">
                                {row.title || row.search_query || row.source_url || '(タイトルなし)'}
                            </span>
                        )}
                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-[var(--md-text-sub)]">
                            <span className="min-w-0 truncate">
                                {row.artist_name ? `${row.artist_name} ・ ` : ''}
                                {serviceLabel}
                                {row.release_date ? (
                                    <span className="tabular-nums"> ・ {String(row.release_date).slice(0, 4)}</span>
                                ) : null}
                            </span>
                            {kinds.map((kind) => (
                                <span
                                    key={kind}
                                    className="shrink-0 whitespace-nowrap rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-1.5 py-px text-[11px] text-[var(--md-text-sub)]"
                                >
                                    {ORIGIN_LABEL[kind] || kind}
                                </span>
                            ))}
                            {typeof row.priority === 'number' && row.priority >= 10 && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--md-amber)] bg-[color-mix(in_srgb,var(--md-amber)_10%,var(--md-surface))] px-1.5 py-px text-[11px] text-[var(--md-amber)]">
                                    Pick
                                </span>
                            )}
                            {confirmed && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-1.5 py-px text-[11px] text-[var(--md-text-sub)]">
                                    {row.spotify_type}
                                </span>
                            )}
                            {unsupported && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--md-amber)] bg-[color-mix(in_srgb,var(--md-amber)_10%,var(--md-surface))] px-1.5 py-px text-[11px] text-[var(--md-amber)]">
                                    {row.unsupported_reason}
                                </span>
                            )}
                            {tanked && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-[var(--md-led)] bg-[color-mix(in_srgb,var(--md-led)_10%,var(--md-surface))] px-1.5 py-px text-[11px] text-[var(--md-led)]">
                                    {tanked}
                                </span>
                            )}
                        </span>
                        {originLine && (
                            <span className="mt-0.5 line-clamp-2 block text-[11px] leading-snug text-[var(--md-text-sub)]">
                                {originLine}
                            </span>
                        )}
                    </span>
                    <span className="ml-auto flex shrink-0 items-center gap-1">
                        {row.source_url && (
                            <a
                                href={row.source_url}
                                target="_blank"
                                rel="noreferrer"
                                aria-label="元リンクを開く"
                                className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                            >
                                <ExternalLink size={14} />
                            </a>
                        )}
                        {confirmed && !tanked && (
                            <button
                                onClick={() => {
                                    if (longPressedRef.current) {
                                        longPressedRef.current = false;
                                        return;
                                    }
                                    void onTank(row);
                                }}
                                onPointerDown={() => {
                                    longPressedRef.current = false;
                                    longPressRef.current = setTimeout(() => {
                                        longPressedRef.current = true;
                                        setMenuRowId(row.id);
                                    }, 550);
                                }}
                                onPointerUp={() => {
                                    if (longPressRef.current) clearTimeout(longPressRef.current);
                                }}
                                onPointerLeave={() => {
                                    if (longPressRef.current) clearTimeout(longPressRef.current);
                                }}
                                onContextMenu={(e) => e.preventDefault()}
                                disabled={busyId !== null}
                                aria-label={`${TANKS[routedTank].name}へ`}
                                title={`${TANKS[routedTank].name}へ（長押しで振り分け先変更）`}
                                className="flex min-h-8 items-center gap-0.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2 text-[11px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                            >
                                {busyId === row.id ? (
                                    <Loader2 size={14} className="animate-spin" />
                                ) : (
                                    <>
                                        <Plus size={13} />
                                        {routedTank === 'pick' ? 'Pick' : 'Catch'}
                                    </>
                                )}
                            </button>
                        )}
                        {confirmed && !tanked && (
                            <button
                                onClick={() => setMenuRowId(menuRowId === row.id ? null : row.id)}
                                aria-label="その他の操作"
                                title="その他の操作"
                                className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                            >
                                <MoreHorizontal size={14} />
                            </button>
                        )}
                        {!tanked && (
                            <button
                                onClick={() => onDismiss(row)}
                                aria-label="スルー"
                                title="スルー"
                                className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                            >
                                <EyeOff size={14} />
                            </button>
                        )}
                        {!tanked && row.artist_name && (
                            <button
                                onClick={() => onMuteArtist(row)}
                                disabled={busyId !== null}
                                aria-label="アーティストをミュート"
                                title="アーティストをミュート"
                                className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                            >
                                <Ban size={14} />
                            </button>
                        )}
                        <button
                            onClick={() => onDelete(row)}
                            disabled={busyId !== null}
                            aria-label="削除"
                            title="削除"
                            className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-amber)] transition disabled:opacity-40"
                        >
                            {busyId === row.id ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <Trash2 size={14} />
                            )}
                        </button>
                    </span>
                </div>

                {menuRowId === row.id && confirmed && !tanked && (
                    <div className="absolute right-0 top-11 z-30 min-w-44 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-strong)] p-1 shadow-xl">
                        <button
                            onClick={() => void onTank(row, routedTank)}
                            className="block w-full rounded-lg px-3 py-2 text-left text-xs text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition"
                        >
                            {TANKS[routedTank].name}へ追加
                        </button>
                        <button
                            onClick={() => void onTank(row, altTank)}
                            className="block w-full rounded-lg px-3 py-2 text-left text-xs text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition"
                        >
                            別Tankへ追加（{TANKS[altTank].name}）
                        </button>
                        <button
                            onClick={() => setMenuRowId(null)}
                            className="block w-full rounded-lg px-3 py-2 text-left text-xs text-[var(--md-text-sub)] hover:bg-[var(--md-surface-strong)] transition"
                        >
                            閉じる
                        </button>
                    </div>
                )}
                {isPlaylistRow && (
                    <div className="mt-2 sm:ml-[60px]">
                        <button
                            onClick={() => openImport(row.source_url || `https://open.spotify.com/playlist/${row.spotify_id}`)}
                            className="flex h-8 items-center gap-1.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-3 text-[11px] text-[var(--md-text)] hover:text-[var(--md-text)] transition"
                        >
                            <ListPlus size={13} />
                            プレイリストを取り込む
                        </button>
                    </div>
                )}
                {!confirmed && !unsupported && (
                    <div className="mt-2 sm:ml-[60px]">
                        {Array.isArray(row.candidates) && row.candidates.length > 0 && (
                            <div className="space-y-1">
                                {row.candidates.map((c: any) => (
                                    <button
                                        key={`${c.type}:${c.id}`}
                                        onClick={() => onPickCandidate(row, c)}
                                        disabled={busyId !== null}
                                        className="w-full flex items-center gap-2.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2 py-1.5 text-left hover:bg-[var(--md-surface-strong)] transition disabled:opacity-40"
                                    >
                                        <span className="relative w-9 h-9 rounded overflow-hidden shrink-0 border border-[var(--md-border)] bg-[var(--md-surface-strong)]">
                                            {c.image ? (
                                                // eslint-disable-next-line @next/next/no-img-element
                                                <img src={c.image} alt="" className="w-full h-full object-cover" />
                                            ) : null}
                                        </span>
                                        <span className="flex-1 min-w-0">
                                            <span className="block text-sm truncate">{c.name}</span>
                                            <span className="block text-xs text-[var(--md-text-sub)] truncate">
                                                {c.artist}
                                                {c.release_date ? (
                                                    <span className="tabular-nums"> ・ {String(c.release_date).slice(0, 4)}</span>
                                                ) : null}
                                                <span className="ml-2 text-[11px] text-[var(--md-text-sub)]">{c.type}</span>
                                            </span>
                                        </span>
                                        <span className="text-[11px] text-[var(--md-text-sub)] shrink-0">選んでTankへ</span>
                                    </button>
                                ))}
                            </div>
                        )}
                        {Array.isArray(row.candidates) && row.candidates.length === 0 && (
                            <p className="text-xs text-[var(--md-text-sub)]">候補が見つかりませんでした</p>
                        )}
                        {!row.candidates && (
                            <p className="text-xs text-[var(--md-text-sub)] flex items-center gap-1.5">
                                <Loader2 size={12} className="animate-spin" /> 候補を検索中…
                            </p>
                        )}
                        <div className="mt-2 flex items-center gap-2">
                            <input
                                value={queryInput[row.id] ?? row.search_query ?? ''}
                                onChange={(e) =>
                                    setQueryInput((prev) => ({ ...prev, [row.id]: e.target.value }))
                                }
                                placeholder="検索クエリ"
                                className="flex-1 min-w-0 h-8 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-3 text-xs text-[var(--md-text)] placeholder:text-[var(--md-text-sub)] outline-none"
                            />
                            <button
                                onClick={() => onSearch(row)}
                                disabled={busyId !== null}
                                className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2.5 text-[11px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                            >
                                {busyId === row.id ? (
                                    <Loader2 size={12} className="animate-spin" />
                                ) : (
                                    <Search size={12} />
                                )}
                                検索し直す
                            </button>
                        </div>
                    </div>
                )}
            </div>
        );
    };

    // Week groups (origin_week); persona filter subgroups by persona.
    const groups: { key: string; label: string; rows: any[] }[] = [];
    for (const row of items) {
        const week = row.origin_week || null;
        const detail = origin === 'persona' ? originDetailName(row.origin_detail) : null;
        const key = `${week || 'none'}|${detail || ''}`;
        const label = week
            ? `${week}週${detail ? ` ／ ${detail}` : ''}`
            : detail || '週なし（リンク等）';
        const group = groups.find((g) => g.key === key);
        if (group) group.rows.push(row);
        else groups.push({ key, label, rows: [row] });
    }

    return (
        <div className="pb-28">
            <div className="max-w-3xl mx-auto">
                <div className="mt-1 flex flex-wrap items-center gap-2">
                    <p className="w-full text-xs text-[var(--md-text-sub)] sm:w-auto sm:min-w-0 sm:flex-1">
                        候補を選ぶとTankへ
                        {items.length > 0 ? ` ／ ${items.length}件` : ''}
                    </p>
                    <button
                        onClick={() => openImport()}
                        className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2.5 text-[11px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                    >
                        <ListPlus size={12} />
                        プレイリストから取り込む
                    </button>
                    <button
                        onClick={() => {
                            setSelectMode((prev) => !prev);
                            setSelected(new Set());
                        }}
                        className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2.5 text-[11px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                    >
                        <CheckSquare size={12} />
                        {selectMode ? '選択をやめる' : '選択'}
                    </button>
                    <button
                        onClick={onCleanup}
                        disabled={cleaning || doneCount === 0}
                        className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2.5 text-[11px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                    >
                        {cleaning ? (
                            <Loader2 size={12} className="animate-spin" />
                        ) : (
                            <Trash2 size={12} />
                        )}
                        済みを掃除
                        {doneCount !== null && doneCount > 0 && (
                            <span className="tabular-nums text-[var(--md-text-sub)]">{doneCount}</span>
                        )}
                    </button>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    {ORIGIN_FILTERS.map((kind) => (
                        <button
                            key={kind}
                            onClick={() => setOrigin(kind)}
                            className={`flex h-7 items-center gap-1 rounded-full border px-2.5 text-[11px] transition ${
                                origin === kind
                                    ? 'border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[var(--md-text)]'
                                    : 'border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[var(--md-text-sub)] hover:text-[var(--md-text)]'
                            }`}
                        >
                            {kind === 'all' ? '全部' : ORIGIN_LABEL[kind]}
                            <span className="tabular-nums text-[var(--md-text-sub)]">
                                {originCounts[kind] ?? 0}
                            </span>
                        </button>
                    ))}
                </div>
                {selectMode && (
                    <div className="mt-2 flex items-center gap-2">
                        <span className="text-xs text-[var(--md-text-sub)] tabular-nums">{selected.size}件選択中</span>
                        <button
                            onClick={() => onBulk('tank')}
                            disabled={bulkBusy || selected.size === 0}
                            className="flex h-7 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2.5 text-[11px] text-[var(--md-text)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                        >
                            {bulkBusy ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                            まとめてTankへ
                        </button>
                        <button
                            onClick={() => onBulk('dismiss')}
                            disabled={bulkBusy || selected.size === 0}
                            className="flex h-7 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2.5 text-[11px] text-[var(--md-text)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                        >
                            <EyeOff size={12} />
                            まとめてスルー
                        </button>
                    </div>
                )}
                {loading ? (
                    <div className="flex items-center justify-center py-16 text-[var(--md-text-sub)]">
                        <Loader2 size={20} className="animate-spin mr-2" />
                        <span className="text-sm">読み込み中…</span>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-[var(--md-amber)]">読み込みに失敗しました: {error}</p>
                ) : items.length === 0 ? (
                    <p className="mt-8 text-sm text-[var(--md-text-sub)]">
                        {origin === 'all'
                            ? 'Inboxは空です。XやAOTY等から「共有 → DeepDive」で送れます。'
                            : 'この経路の未処理分はありません。'}
                    </p>
                ) : (
                    <div className="mt-2">
                        {groups.map((group) => (
                            <div key={group.key}>
                                <div className="mt-4 flex items-center justify-between gap-2 first:mt-1">
                                    <p className="text-xs font-bold text-[var(--md-text-sub)]">
                                        {group.label}
                                        <span className="ml-1.5 font-normal tabular-nums text-[var(--md-text-sub)]">
                                            {group.rows.length}件
                                        </span>
                                    </p>
                                    <button
                                        onClick={() =>
                                            onBulk(
                                                'dismiss',
                                                group.rows.filter((r) => !tankedLabel[r.id]).map((r) => r.id),
                                                group.label
                                            )
                                        }
                                        disabled={bulkBusy}
                                        className="flex h-6 shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-2 text-[11px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                                    >
                                        <EyeOff size={11} />
                                        このグループをスルー
                                    </button>
                                </div>
                                {group.rows.map(renderRow)}
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {importOpen && (
                <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" role="dialog" aria-label="プレイリストから取り込む">
                    <div className="max-h-[88vh] w-full max-w-lg overflow-y-auto rounded-t-2xl border border-[var(--md-border)] bg-[var(--md-surface)] p-4 pb-6 sm:rounded-2xl">
                        <div className="flex items-center justify-between gap-2">
                            <p className="text-sm font-bold">プレイリストから取り込む</p>
                            <button
                                onClick={() => setImportOpen(false)}
                                aria-label="閉じる"
                                className="flex min-h-8 min-w-8 items-center justify-center text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition"
                            >
                                <X size={16} />
                            </button>
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[var(--md-text-sub)]">
                            Spotifyプレイリストのリンクを貼ると、中身のアルバムを抽出してInboxへ入れます。投入前に内訳を確認できます。
                        </p>
                        <div className="mt-3 flex items-center gap-2">
                            <input
                                value={importUrl}
                                onChange={(e) => {
                                    setImportUrl(e.target.value);
                                    setImportPreview(null);
                                }}
                                placeholder="https://open.spotify.com/playlist/…"
                                className="h-9 min-w-0 flex-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-3 text-xs text-[var(--md-text)] placeholder:text-[var(--md-text-sub)] outline-none"
                            />
                            <button
                                onClick={() => void runImportPreview(importUrl)}
                                disabled={importBusy || !importUrl.trim()}
                                className="flex h-9 shrink-0 items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-3 text-xs text-[var(--md-text)] hover:text-[var(--md-text)] transition disabled:opacity-40"
                            >
                                {importBusy ? <Loader2 size={13} className="animate-spin" /> : <Search size={13} />}
                                プレビュー
                            </button>
                        </div>
                        {importError && <p className="mt-3 text-xs text-[var(--md-amber)]">{importError}</p>}
                        {importPreview?.official_unreadable && (
                            <p className="mt-3 rounded-xl border border-[var(--md-amber)] bg-[color-mix(in_srgb,var(--md-amber)_10%,var(--md-surface))] px-3 py-2.5 text-xs leading-relaxed text-[var(--md-amber)]">
                                {importPreview.message}
                            </p>
                        )}
                        {importPreview && !importPreview.official_unreadable && (
                            <div className="mt-3 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-3 py-2.5 text-xs leading-relaxed text-[var(--md-text)]">
                                <p className="text-sm font-bold text-[var(--md-text)]">{importPreview.playlist_name}</p>
                                <p className="mt-1 tabular-nums">
                                    {importPreview.tracks_total}曲 → {importPreview.albums_total}枚
                                    （新規{importPreview.counts?.new ?? 0}枚 ／ 既知{importPreview.counts?.known ?? 0}枚）
                                </p>
                                <p className="tabular-nums text-[var(--md-text-sub)]">
                                    除外：Tank済み{importPreview.counts?.excluded_tanked ?? 0} ／
                                    スルー済み{importPreview.counts?.excluded_dismissed ?? 0} ／
                                    single・EP・compilation{importPreview.counts?.excluded_non_album ?? 0}
                                    {(importPreview.counts?.truncated ?? 0) > 0
                                        ? ` ／ 上限500枚を超えた${importPreview.counts.truncated}枚`
                                        : ''}
                                </p>
                                <button
                                    onClick={() => void onImportConfirm()}
                                    disabled={importBusy || !(importPreview.items?.length > 0)}
                                    className="mt-3 flex h-9 w-full items-center justify-center gap-1.5 rounded-full border border-[var(--md-led)] bg-[color-mix(in_srgb,var(--md-led)_10%,var(--md-surface))] text-xs font-bold text-[var(--md-led)] hover:bg-[color-mix(in_srgb,var(--md-led)_10%,var(--md-surface))] transition disabled:opacity-40"
                                >
                                    {importBusy ? <Loader2 size={13} className="animate-spin" /> : <ListPlus size={13} />}
                                    {importPreview.items?.length ?? 0}枚をInboxへ入れる
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {toast && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 rounded-full bg-[var(--md-surface-strong)] border border-[var(--md-border)] shadow-xl">
                    <span className="text-sm">{toast.message}</span>
                    {(toast.undoId || toast.undoIds?.length) && (
                        <button onClick={onUndoDismiss} className="text-sm font-bold text-[var(--md-led)] hover:text-[var(--md-led)]">
                            元に戻す
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
