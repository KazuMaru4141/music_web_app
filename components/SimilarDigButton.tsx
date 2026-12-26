'use client';

import { useState } from 'react';
import { Compass, Loader2 } from 'lucide-react';

// Similar Dig trigger. Seed from props, or from current playback when
// no seed is given (NowPlaying entry). Toast-only feedback.
export default function SimilarDigButton({
    artistId,
    artistName,
    variant = 'pill',
}: {
    artistId?: string;
    artistName?: string;
    variant?: 'pill' | 'icon';
}) {
    const [busy, setBusy] = useState(false);
    const [toast, setToast] = useState<string | null>(null);

    const run = async (e: React.MouseEvent) => {
        e.stopPropagation();
        e.preventDefault();
        if (busy) return;
        setBusy(true);
        try {
            let seed: any = { artistId, artistName };
            if (!artistId && !artistName) {
                const res = await fetch('/api/player/now-playing');
                const data = await res.json();
                const id = data?.artist_id || data?.track?.artist_id || data?.artistId;
                const name = data?.artist || data?.track?.artist || data?.artistName;
                if (!id && !name) throw new Error('再生中の曲がありません');
                seed = { artistId: id, artistName: name };
            }
            const res = await fetch('/api/dig/similar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(seed),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || 'Failed');
            setToast(`Similar Dig 更新：${data.tracks}曲（${data.artists}組）`);
        } catch (err: any) {
            setToast(err.message || 'Similar Dig に失敗しました');
        } finally {
            setBusy(false);
            setTimeout(() => setToast(null), 3000);
        }
    };

    return (
        <>
            {variant === 'icon' ? (
                <span
                    role="button"
                    aria-label="Similar Dig"
                    title="Similar Dig"
                    onClick={run}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white/40 hover:text-white/95 hover:bg-white/[0.05] transition"
                >
                    {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Compass size={15} strokeWidth={1.5} />}
                </span>
            ) : (
                <button
                    onClick={run}
                    disabled={busy}
                    title="Similar Dig"
                    aria-label="Similar Dig"
                    className="flex h-8 items-center gap-1.5 px-3 rounded-md bg-white/[0.04] border border-white/10 text-white/60 hover:text-white/95 hover:border-white/25 transition disabled:opacity-50"
                >
                    {busy ? <Loader2 size={14} strokeWidth={1.5} className="animate-spin" /> : <Compass size={14} strokeWidth={1.5} />}
                    <span className="text-[11px] tracking-[0.04em]">Similar Dig</span>
                </button>
            )}
            {toast && (
                <span className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 rounded-full border border-white/15 bg-[#26201b] px-4 py-2 text-sm text-white shadow-lg max-w-[90vw] truncate">
                    {toast}
                </span>
            )}
        </>
    );
}
