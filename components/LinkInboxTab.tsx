'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ExternalLink, EyeOff, Loader2, Plus, Search, Trash2 } from 'lucide-react';

// Link inbox (DIVE > Inbox > リンク).
// Links shared from X / AOTY / Apple Music / YouTube / Spotify etc.
// Confirmed Spotify rows can go straight to AlbumTank; unresolved rows
// show Spotify candidates (searched one row at a time on view, or via
// 検索し直す). A strict exact artist + album match auto-confirms
// (toast shown); anything else waits for the user to pick a candidate.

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
    const [toast, setToast] = useState<{ message: string; undoId?: string } | null>(null);
    // tanked + dismissed rows still in the table (済みを掃除 target).
    // null = count not loaded yet / failed; the button stays usable.
    const [doneCount, setDoneCount] = useState<number | null>(null);
    const [cleaning, setCleaning] = useState(false);
    const autoSearchedRef = useRef<Set<string>>(new Set());

    const reportCount = useCallback(
        (rows: any[], tanked: Record<string, string>) => {
            onPendingCountChange?.(rows.filter((r) => !tanked[r.id]).length);
        },
        [onPendingCountChange]
    );

    const load = useCallback(() => {
        setLoading(true);
        setError('');
        fetch('/api/link-inbox?status=pending')
            .then(async (res) => {
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to load');
                return data;
            })
            .then((data) => {
                setItems(data.items || []);
                onPendingCountChange?.(data.total ?? (data.items || []).length);
            })
            .catch((e) => setError(e.message || 'Failed to load'))
            .finally(() => setLoading(false));
        fetch('/api/link-inbox/cleanup')
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => {
                if (data && typeof data.total === 'number') setDoneCount(data.total);
            })
            .catch(() => {});
    }, [onPendingCountChange]);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 6000);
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
            for (const row of targets) {
                if (cancelled) break;
                autoSearchedRef.current.add(row.id);
                try {
                    const data = await postJson(`/api/link-inbox/${row.id}/search`, {
                        auto_only: !!(row.candidates && row.candidates.length > 0),
                    });
                    if (cancelled) break;
                    patchItem(row.id, data.item || { candidates: data.candidates });
                    if (data.auto_resolved) {
                        setToast({
                            message: `「${data.item?.title || row.title || 'リンク'}」を自動確定しました`,
                        });
                    }
                } catch {
                    // Leave candidates as-is; 検索し直す stays available.
                    if (!cancelled && !row.candidates) {
                        patchItem(row.id, { candidates: [] });
                    }
                }
            }
        })();
        return () => { cancelled = true; };
    }, [items, patchItem]);

    const onTank = async (row: any) => {
        if (busyId) return;
        setBusyId(row.id);
        try {
            const data = await postJson(`/api/link-inbox/${row.id}/tank`);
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
                      ? 'すでにAlbumTankに入っています'
                      : `AlbumTankに${data.added}曲追加しました`,
            });
        } catch (e: any) {
            alert(`AlbumTankに追加できませんでした: ${e.message}`);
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
        if (!toast?.undoId) return;
        const id = toast.undoId;
        setToast(null);
        setDoneCount((prev) => (prev === null ? prev : Math.max(0, prev - 1)));
        await postJson(`/api/link-inbox/${id}/restore`).catch(() => {});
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

    const renderRow = (row: any) => {
        const confirmed = !!row.spotify_id && (row.spotify_type === 'album' || row.spotify_type === 'track');
        const unsupported = !!row.unsupported_reason;
        const tanked = tankedLabel[row.id];
        const serviceLabel = SERVICE_LABEL[row.source_service || 'other'] || 'リンク';
        return (
            <div key={row.id} className="py-2.5 border-b border-white/[0.06] last:border-b-0">
                <div className="flex items-center gap-3">
                    <span className="relative w-12 h-12 rounded-md overflow-hidden shrink-0 border border-white/15 bg-white/[0.04]">
                        {row.image_url ? (
                            // Jacket hosts vary by source service; plain img
                            // avoids next/image remotePatterns limits.
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={row.image_url} alt="" className="w-full h-full object-cover" />
                        ) : null}
                    </span>
                    <span className="flex-1 min-w-0">
                        <span className="block text-sm font-bold truncate">
                            {row.title || row.search_query || row.source_url || '(タイトルなし)'}
                        </span>
                        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-white/50">
                            <span className="min-w-0 truncate">
                                {row.artist_name ? `${row.artist_name} ・ ` : ''}
                                {serviceLabel}
                                {row.release_date ? (
                                    <span className="tabular-nums"> ・ {String(row.release_date).slice(0, 4)}</span>
                                ) : null}
                            </span>
                            {confirmed && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-white/15 bg-white/[0.04] px-1.5 py-px text-[11px] text-white/60">
                                    {row.spotify_type}
                                </span>
                            )}
                            {unsupported && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-amber-200/25 bg-amber-950/50 px-1.5 py-px text-[11px] text-amber-200/85">
                                    {row.unsupported_reason}
                                </span>
                            )}
                            {tanked && (
                                <span className="shrink-0 whitespace-nowrap rounded-full border border-emerald-200/20 bg-emerald-950/60 px-1.5 py-px text-[11px] text-emerald-200/80">
                                    {tanked}
                                </span>
                            )}
                        </span>
                    </span>
                    <span className="flex items-center gap-1 shrink-0">
                        {row.source_url && (
                            <a
                                href={row.source_url}
                                target="_blank"
                                rel="noreferrer"
                                aria-label="元リンクを開く"
                                className="flex min-h-8 min-w-8 items-center justify-center text-white/45 hover:text-white/85 transition"
                            >
                                <ExternalLink size={14} />
                            </a>
                        )}
                        {confirmed && !tanked && (
                            <button
                                onClick={() => onTank(row)}
                                disabled={busyId !== null}
                                aria-label="AlbumTankへ"
                                title="AlbumTankへ"
                                className="flex min-h-8 min-w-8 items-center justify-center text-white/45 hover:text-white/85 transition disabled:opacity-40"
                            >
                                {busyId === row.id ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                            </button>
                        )}
                        {!tanked && (
                            <button
                                onClick={() => onDismiss(row)}
                                aria-label="スルー"
                                title="スルー"
                                className="flex min-h-8 min-w-8 items-center justify-center text-white/45 hover:text-white/85 transition"
                            >
                                <EyeOff size={14} />
                            </button>
                        )}
                        <button
                            onClick={() => onDelete(row)}
                            disabled={busyId !== null}
                            aria-label="削除"
                            title="削除"
                            className="flex min-h-8 min-w-8 items-center justify-center text-white/45 hover:text-red-300 transition disabled:opacity-40"
                        >
                            {busyId === row.id ? (
                                <Loader2 size={14} className="animate-spin" />
                            ) : (
                                <Trash2 size={14} />
                            )}
                        </button>
                    </span>
                </div>

                {!confirmed && !unsupported && (
                    <div className="mt-2 ml-[60px]">
                        {Array.isArray(row.candidates) && row.candidates.length > 0 && (
                            <div className="space-y-1">
                                {row.candidates.map((c: any) => (
                                    <button
                                        key={`${c.type}:${c.id}`}
                                        onClick={() => onPickCandidate(row, c)}
                                        disabled={busyId !== null}
                                        className="w-full flex items-center gap-2.5 rounded-lg border border-white/[0.08] bg-white/[0.03] px-2 py-1.5 text-left hover:bg-white/[0.07] transition disabled:opacity-40"
                                    >
                                        <span className="relative w-9 h-9 rounded overflow-hidden shrink-0 border border-white/15 bg-white/[0.04]">
                                            {c.image ? (
                                                // eslint-disable-next-line @next/next/no-img-element
                                                <img src={c.image} alt="" className="w-full h-full object-cover" />
                                            ) : null}
                                        </span>
                                        <span className="flex-1 min-w-0">
                                            <span className="block text-sm truncate">{c.name}</span>
                                            <span className="block text-xs text-white/50 truncate">
                                                {c.artist}
                                                {c.release_date ? (
                                                    <span className="tabular-nums"> ・ {String(c.release_date).slice(0, 4)}</span>
                                                ) : null}
                                                <span className="ml-2 text-[11px] text-white/40">{c.type}</span>
                                            </span>
                                        </span>
                                        <span className="text-[11px] text-white/50 shrink-0">選んでTankへ</span>
                                    </button>
                                ))}
                            </div>
                        )}
                        {Array.isArray(row.candidates) && row.candidates.length === 0 && (
                            <p className="text-xs text-white/40">候補が見つかりませんでした</p>
                        )}
                        {!row.candidates && (
                            <p className="text-xs text-white/40 flex items-center gap-1.5">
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
                                className="flex-1 min-w-0 h-8 rounded-full border border-white/10 bg-white/[0.04] px-3 text-xs text-white/80 placeholder:text-white/30 outline-none"
                            />
                            <button
                                onClick={() => onSearch(row)}
                                disabled={busyId !== null}
                                className="flex h-8 shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-[11px] text-white/60 hover:text-white/90 transition disabled:opacity-40"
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

    return (
        <div className="pb-28">
            <div className="max-w-3xl mx-auto">
                <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="min-w-0 text-xs text-white/40">
                        共有されたリンク ／ 候補を選ぶとTankへ
                        {items.length > 0 ? ` ／ ${items.length}件` : ''}
                    </p>
                    <button
                        onClick={onCleanup}
                        disabled={cleaning || doneCount === 0}
                        className="flex h-7 shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] px-2.5 text-[11px] text-white/60 hover:text-white/90 transition disabled:opacity-40"
                    >
                        {cleaning ? (
                            <Loader2 size={12} className="animate-spin" />
                        ) : (
                            <Trash2 size={12} />
                        )}
                        済みを掃除
                        {doneCount !== null && doneCount > 0 && (
                            <span className="tabular-nums text-white/40">{doneCount}</span>
                        )}
                    </button>
                </div>
                {loading ? (
                    <div className="flex items-center justify-center py-16 text-white/50">
                        <Loader2 size={20} className="animate-spin mr-2" />
                        <span className="text-sm">読み込み中…</span>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-red-300">読み込みに失敗しました: {error}</p>
                ) : items.length === 0 ? (
                    <p className="mt-8 text-sm text-white/40">
                        リンクInboxは空です。XやAOTY等から「共有 → DeepDive」で送れます。
                    </p>
                ) : (
                    <div className="mt-2">{items.map(renderRow)}</div>
                )}
            </div>

            {toast && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 rounded-full bg-[#26221e] border border-white/20 shadow-xl">
                    <span className="text-sm">{toast.message}</span>
                    {toast.undoId && (
                        <button onClick={onUndoDismiss} className="text-sm font-bold text-emerald-300 hover:text-emerald-200">
                            元に戻す
                        </button>
                    )}
                </div>
            )}
        </div>
    );
}
