'use client';

import { useCallback, useEffect, useState } from 'react';
import { ListMusic, RefreshCw, Star, X } from 'lucide-react';

type QueueTrack = {
    id: string;
    name: string;
    artist: string;
    album: string;
    image: string | null;
    rating: number | null;
};

function Stars({ rating }: { rating: number | null }) {
    if (!rating) return null;
    return (
        <span className="inline-flex items-center gap-0.5 text-amber-200/90 shrink-0">
            <Star size={11} fill="currentColor" strokeWidth={0} />
            <span className="text-[11px] tabular-nums">{rating}</span>
        </span>
    );
}

function Row({ t, index }: { t: QueueTrack; index?: number }) {
    return (
        <div className="flex items-center gap-3 py-2.5 border-b border-white/[0.06] last:border-b-0">
            {index != null && (
                <span className="w-5 text-center text-[11px] text-white/35 tabular-nums shrink-0">{index}</span>
            )}
            {t.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={t.image} alt="" loading="lazy" className="w-10 h-10 rounded-[4px] border border-white/10 object-cover shrink-0" />
            ) : (
                <span className="w-10 h-10 rounded-[4px] border border-white/10 bg-white/[0.04] shrink-0" />
            )}
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-white/90">{t.name}</span>
                <span className="block truncate text-[11px] text-white/45">{t.artist} · {t.album}</span>
            </span>
            <Stars rating={t.rating} />
        </div>
    );
}

export default function QueueSheet() {
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [current, setCurrent] = useState<QueueTrack | null>(null);
    const [queue, setQueue] = useState<QueueTrack[]>([]);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await fetch('/api/player/queue', { cache: 'no-store' });
            if (!res.ok) throw new Error(String(res.status));
            const data = await res.json();
            setCurrent(data.currently_playing ?? null);
            setQueue(Array.isArray(data.queue) ? data.queue : []);
        } catch {
            setError('キューを取得できなかったよ');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        load();
        const prev = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = prev; };
    }, [open, load]);

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                title="Spotifyキュー"
                aria-label="Queue"
                className="flex h-8 items-center gap-1.5 px-3 rounded-md bg-white/[0.04] border border-white/10 text-white/60 hover:text-white/95 hover:border-white/25 transition"
            >
                <ListMusic size={14} strokeWidth={1.5} />
                <span className="text-[11px] tracking-[0.04em]">Queue</span>
            </button>
            {open && (
                <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-label="Spotifyキュー">
                    <button
                        type="button"
                        aria-label="閉じる"
                        onClick={() => setOpen(false)}
                        className="absolute inset-0 bg-black/55"
                    />
                    <div className="relative w-full max-w-xl max-h-[75dvh] flex flex-col rounded-t-2xl border border-white/10 border-b-0 bg-[#1c1714] shadow-2xl">
                        <div className="flex items-center gap-2 px-4 h-12 border-b border-white/[0.06] shrink-0">
                            <ListMusic size={16} strokeWidth={1.5} className="text-white/55" />
                            <span className="text-sm font-semibold tracking-[0.04em] text-white/90">Queue</span>
                            <span className="text-[11px] text-white/40 tabular-nums">{queue.length} tracks</span>
                            <span className="ml-auto flex items-center gap-1">
                                <button type="button" onClick={load} aria-label="再取得" title="再取得"
                                    className="p-2 rounded-md text-white/55 hover:text-white/95 hover:bg-white/[0.05] transition">
                                    <RefreshCw size={15} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} />
                                </button>
                                <button type="button" onClick={() => setOpen(false)} aria-label="閉じる" title="閉じる"
                                    className="p-2 rounded-md text-white/55 hover:text-white/95 hover:bg-white/[0.05] transition">
                                    <X size={16} strokeWidth={1.5} />
                                </button>
                            </span>
                        </div>
                        <div className="overflow-y-auto px-4 py-2">
                            {loading && !current && queue.length === 0 ? (
                                <p className="py-8 text-center text-sm text-white/45">読み込み中…</p>
                            ) : error ? (
                                <p className="py-8 text-center text-sm text-white/45">{error}</p>
                            ) : !current && queue.length === 0 ? (
                                <p className="py-8 text-center text-sm text-white/45">再生中のキューはありません</p>
                            ) : (
                                <>
                                    {current && (
                                        <>
                                            <p className="pt-2 pb-1 text-[10px] tracking-[0.08em] text-white/40">NOW PLAYING</p>
                                            <Row t={current} />
                                        </>
                                    )}
                                    {queue.length > 0 && (
                                        <>
                                            <p className="pt-3 pb-1 text-[10px] tracking-[0.08em] text-white/40">UP NEXT</p>
                                            {queue.map((t, i) => (
                                                <Row key={`${t.id}-${i}`} t={t} index={i + 1} />
                                            ))}
                                        </>
                                    )}
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
