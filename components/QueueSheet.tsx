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
        <span className={`inline-flex items-center gap-0.5 shrink-0 ${rating >= 6 ? 'text-[var(--md-amber)]' : rating === 5 ? 'text-[var(--md-led)]' : 'text-[var(--md-text-sub)]'}`}>
            <Star size={11} fill="currentColor" strokeWidth={0} />
            <span className="text-[11px] tabular-nums">{rating >= 6 ? '5★' : rating}</span>
        </span>
    );
}

function Row({ t, index }: { t: QueueTrack; index?: number }) {
    return (
        <div className="flex items-center gap-3 py-2.5 border-b border-[var(--md-border)] last:border-b-0">
            {index != null && (
                <span className="w-5 text-center text-[11px] text-[var(--md-text-sub)] tabular-nums shrink-0">{index}</span>
            )}
            {t.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={t.image} alt="" loading="lazy" className="w-10 h-10 rounded-[4px] border border-[var(--md-border)] object-cover shrink-0" />
            ) : (
                <span className="w-10 h-10 rounded-[4px] border border-[var(--md-border)] bg-[var(--md-surface)] shrink-0" />
            )}
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm text-[var(--md-text)]">{t.name}</span>
                <span className="block truncate text-[11px] text-[var(--md-text-sub)]">{t.artist} · {t.album}</span>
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
                className="md-key flex h-8 items-center gap-1.5 px-3 !rounded-[8px]"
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
                    <div className="relative w-full max-w-xl max-h-[75dvh] flex flex-col rounded-t-2xl border border-[var(--md-border)] border-b-0 bg-[var(--md-surface)] ">
                        <div className="flex items-center gap-2 px-4 h-12 border-b border-[var(--md-border)] shrink-0">
                            <ListMusic size={16} strokeWidth={1.5} className="text-[var(--md-text-sub)]" />
                            <span className="text-sm font-semibold tracking-[0.04em] text-[var(--md-text)]">Queue</span>
                            <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums">{queue.length} tracks</span>
                            <span className="ml-auto flex items-center gap-1">
                                <button type="button" onClick={load} aria-label="再取得" title="再取得"
                                    className="p-2 rounded-md text-[var(--md-text-sub)] hover:text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition">
                                    <RefreshCw size={15} strokeWidth={1.5} className={loading ? 'animate-spin' : ''} />
                                </button>
                                <button type="button" onClick={() => setOpen(false)} aria-label="閉じる" title="閉じる"
                                    className="p-2 rounded-md text-[var(--md-text-sub)] hover:text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition">
                                    <X size={16} strokeWidth={1.5} />
                                </button>
                            </span>
                        </div>
                        <div className="overflow-y-auto px-4 py-2">
                            {loading && !current && queue.length === 0 ? (
                                <p className="py-8 text-center text-sm text-[var(--md-text-sub)]">読み込み中…</p>
                            ) : error ? (
                                <p className="py-8 text-center text-sm text-[var(--md-text-sub)]">{error}</p>
                            ) : !current && queue.length === 0 ? (
                                <p className="py-8 text-center text-sm text-[var(--md-text-sub)]">再生中のキューはありません</p>
                            ) : (
                                <>
                                    {current && (
                                        <>
                                            <p className="pt-2 pb-1 text-[10px] tracking-[0.08em] text-[var(--md-text-sub)]">NOW PLAYING</p>
                                            <Row t={current} />
                                        </>
                                    )}
                                    {queue.length > 0 && (
                                        <>
                                            <p className="pt-3 pb-1 text-[10px] tracking-[0.08em] text-[var(--md-text-sub)]">UP NEXT</p>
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
