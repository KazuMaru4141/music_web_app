'use client';

import { useState } from 'react';
import { Calendar, GitBranch, Loader2, Tags, Users, X } from 'lucide-react';

// Branch trigger. Pill variant (NowPlaying) opens a mode sheet:
// Similar / Same Year / Same Genre. Icon variant runs Similar directly.
// Seed from props, or from current playback when no seed is given.
export default function SimilarDigButton({
    artistId,
    artistName,
    variant = 'pill',
}: {
    artistId?: string;
    artistName?: string;
    variant?: 'pill' | 'icon';
}) {
    const [busy, setBusy] = useState<string | null>(null);
    const [toast, setToast] = useState<string | null>(null);
    const [sheet, setSheet] = useState(false);

    const run = async (mode: 'similar' | 'year' | 'genre') => {
        if (busy) return;
        setBusy(mode);
        try {
            let seed: any = { artistId, artistName };
            if (!artistId && !artistName) {
                const res = await fetch('/api/player/now-playing');
                const data = await res.json();
                const id = data?.artist_id || data?.track?.artist_id || data?.artistId;
                const name = data?.artist || data?.track?.artist || data?.artistName;
                if (!id && !name) throw new Error('再生中の曲がありません');
                seed = { artistId: id, artistName: name };
                const year = Number(String(data?.release_date || '').slice(0, 4));
                if (year) seed.year = year;
            }
            if (mode === 'year' && !seed.year) throw new Error('発売年が分かりませんでした');
            const url = mode === 'similar' ? '/api/dig/similar' : '/api/dig/branch';
            const res = await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(mode === 'similar' ? seed : { ...seed, mode }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed');
            const label = mode === 'similar' ? 'Similar' : mode === 'year' ? `Same Year ${data.label || ''}` : `Same Genre ${data.label || ''}`;
            setToast(`Branch 更新（${label}）：${data.tracks}曲`);
            setSheet(false);
        } catch (err: any) {
            setToast(err.message || 'Branch に失敗しました');
        } finally {
            setBusy(null);
            setTimeout(() => setToast(null), 3500);
        }
    };

    const modes = [
        { key: 'similar' as const, icon: Users, title: 'Similar', sub: '似たアーティストの未聴盤' },
        { key: 'year' as const, icon: Calendar, title: 'Same Year', sub: '今の盤と同じ年の未聴盤' },
        { key: 'genre' as const, icon: Tags, title: 'Same Genre', sub: '同じタグの未聴盤' },
    ];

    return (
        <>
            {variant === 'icon' ? (
                <span
                    role="button"
                    aria-label="Branch"
                    title="Branch"
                    onClick={(e) => { e.stopPropagation(); e.preventDefault(); run('similar'); }}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] text-[var(--md-text-sub)] hover:text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition"
                >
                    {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <GitBranch size={15} strokeWidth={1.5} />}
                </span>
            ) : (
                <button
                    onClick={() => setSheet(true)}
                    disabled={!!busy}
                    title="Branch"
                    aria-label="Branch"
                    className="md-key flex h-8 items-center gap-1.5 px-3 !rounded-[8px] disabled:opacity-50"
                >
                    {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <GitBranch size={14} strokeWidth={1.5} />}
                    <span className="text-[11px] tracking-[0.04em]">Branch</span>
                </button>
            )}
            {sheet && (
                <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-label="Branchモード選択">
                    <button type="button" aria-label="閉じる" onClick={() => !busy && setSheet(false)} className="absolute inset-0 bg-black/55" />
                    <div className="relative w-full max-w-xl rounded-t-2xl border border-[var(--md-border)] border-b-0 bg-[var(--md-surface)] ">
                        <div className="flex items-center gap-2 px-4 h-12 border-b border-[var(--md-border)]">
                            <GitBranch size={16} strokeWidth={1.5} className="text-[var(--md-text-sub)]" />
                            <span className="text-sm font-semibold tracking-[0.04em] text-[var(--md-text)]">Branch</span>
                            <button type="button" onClick={() => !busy && setSheet(false)} aria-label="閉じる"
                                className="ml-auto p-2 rounded-md text-[var(--md-text-sub)] hover:text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition">
                                <X size={16} strokeWidth={1.5} />
                            </button>
                        </div>
                        <div className="px-2 py-2">
                            {modes.map((m) => (
                                <button key={m.key} type="button" disabled={!!busy} onClick={() => run(m.key)}
                                    className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-left hover:bg-[var(--md-surface)] transition disabled:opacity-50">
                                    {busy === m.key
                                        ? <Loader2 size={18} strokeWidth={1.5} className="animate-spin text-[var(--md-text-sub)] shrink-0" />
                                        : <m.icon size={18} strokeWidth={1.5} className="text-[var(--md-text-sub)] shrink-0" />}
                                    <span className="min-w-0">
                                        <span className="block text-sm text-[var(--md-text)]">{m.title}</span>
                                        <span className="block text-[11px] text-[var(--md-text-sub)]">{m.sub}</span>
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}
            {toast && (
                <span className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] px-4 py-2 text-sm text-[var(--md-text)]  max-w-[90vw] truncate">
                    {toast}
                </span>
            )}
        </>
    );
}
