'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Crown, Info, Loader2, Trophy } from 'lucide-react';
import Chip from '@/components/Chip';
import ThemeToggle from '@/components/ThemeToggle';

type AwardArtist = {
    rank: number;
    artist_id: string;
    name: string;
    image: string | null;
    composite: number;
    score_sum: number;
    album_count: number;
    plays: number;
    rate4: number;
    rate5: number;
    rate6: number;
    legend_tracks: number;
    rated_tracks: number;
    best_album: { title: string; score: number | null } | null;
};

type AwardPeriod = {
    period: number;
    label: string;
    artists: AwardArtist[];
};

function ArtistRow({ a }: { a: AwardArtist }) {
    const isTop = a.rank === 1;
    return (
        <div className="flex items-start gap-3 py-3 border-b border-[var(--md-border)] last:border-b-0">
            <div className={`shrink-0 w-6 text-center text-sm tabular-nums ${isTop ? 'text-[var(--md-amber)] font-semibold' : a.rank <= 3 ? 'text-[var(--md-text)] font-semibold' : 'text-[var(--md-text-sub)]'}`}>
                {a.rank}
            </div>
            {a.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.image} alt={a.name} className="shrink-0 w-12 h-12 rounded-full border border-[var(--md-border)] object-cover" />
            ) : (
                <div className="shrink-0 w-12 h-12 rounded-full border border-[var(--md-border)] bg-[var(--md-surface)] flex items-center justify-center font-bold text-[var(--md-text-sub)]">
                    {a.name.charAt(0)}
                </div>
            )}
            <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-baseline justify-between gap-2">
                    <Link href={`/artists/${a.artist_id}`} className="min-w-0 truncate font-semibold hover:underline">
                        {a.name}
                    </Link>
                    <span className={`shrink-0 text-base font-semibold tabular-nums ${isTop ? 'text-[var(--md-amber)]' : 'text-[var(--md-text)]'}`}>
                        {a.composite.toFixed(1)}
                    </span>
                </div>
                <p className="text-[11px] text-[var(--md-text-sub)] tabular-nums">
                    {a.score_sum.toFixed(1)}点 · {a.plays.toLocaleString()}回 · {a.album_count}枚
                </p>
                <p className="flex items-center gap-1 text-[11px] text-[var(--md-text-sub)] tabular-nums">
                    <span>★4+ {a.rate4.toFixed(1)}% · ★5 {a.rate5.toFixed(1)}%</span>
                    {a.legend_tracks > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[var(--md-amber)]">
                            · <Crown size={11} strokeWidth={1.5} /> {a.legend_tracks}曲
                        </span>
                    )}
                </p>
                {a.best_album && (
                    <p className="text-[11px] text-[var(--md-text-sub)] truncate">
                        代表作: {a.best_album.title}
                        {a.best_album.score != null && ` (${a.best_album.score})`}
                    </p>
                )}
            </div>
        </div>
    );
}

export default function AwardsPage() {
    const router = useRouter();
    const [periods, setPeriods] = useState<AwardPeriod[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [showFormula, setShowFormula] = useState(false);
    const [activeSection, setActiveSection] = useState('');
    const sectionRefs = useRef<Map<number, HTMLElement>>(new Map());
    const chipRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
    useEffect(() => {
        if (!periods) return;
        const obs = new IntersectionObserver(
            (es) => { for (const e of es) if (e.isIntersecting) { const id = e.target.id.replace('awards-', ''); setActiveSection(id); chipRefs.current.get(Number(id))?.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } },
            { rootMargin: '-80px 0px -70% 0px' }
        );
        sectionRefs.current.forEach((el) => obs.observe(el));
        return () => obs.disconnect();
    }, [periods]);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch('/api/awards', { cache: 'no-store' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'failed');
                setPeriods(data.periods || []);
            } catch (e: any) {
                setError(e?.message || '読み込みに失敗しました');
            }
        })();
    }, []);

    return (
        <main className="min-h-screen bg-[var(--md-bg)] text-[var(--md-text)] p-3 md:p-8">
            <div className="mb-3">
                <button
                    onClick={() => {
                        if (typeof window !== 'undefined' && window.history.length > 1) router.back();
                        else router.push('/');
                    }}
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-xs text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition"
                    title="前の画面に戻る"
                >
                    <ArrowLeft size={14} strokeWidth={1.5} /> Back
                </button>
            </div>
            <header className="mb-3">
                <div className="flex items-center gap-2">
                    <h1 className="flex items-center gap-2 text-lg font-black tracking-[0.08em]">
                        <Crown size={18} strokeWidth={1.5} />
                        GOAT
                    </h1>
                    <span className="flex-1" />
                    <ThemeToggle />
                    <Chip tone="soft" className="flex items-center gap-1" onClick={() => setShowFormula(!showFormula)} active={showFormula}>
                        <Info size={13} strokeWidth={1.5} /> Formula
                    </Chip>
                </div>
                {showFormula && (
                    <p className="mt-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-strong)] p-3 text-xs leading-relaxed text-[var(--md-text-sub)]">
                        対象はスコア60点以上のアルバム。総合点 = 合計スコア × 0.5 ＋ ★加重率 × 0.3 ＋ 再生回数 × 0.2（★加重率は★4を1点・★5を2点・★6（TIMELESS）を3点として計算。スコアと再生は年代内の最大値で正規化）
                    </p>
                )}
            </header>
            {periods && periods.length > 0 && (
                <div className="sticky -top-3 md:-top-8 z-20 -mx-3 md:-mx-8 px-3 md:px-8 pt-5 md:pt-10 pb-2 mb-2 border-b border-[var(--md-border)] bg-[var(--md-bg)]">
                    <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_92%,transparent)]">
                    {periods.map((p, idx) => {
                        const active = activeSection ? activeSection === String(p.period) : idx === 0;
                        return (
                            <Chip key={p.period} ref={(el) => { if (el) chipRefs.current.set(p.period, el); }} onClick={() => { sectionRefs.current.get(p.period)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); setActiveSection(String(p.period)); }} active={active}>
                                {p.label === 'オールタイム' ? 'All-Time' : p.label.replace('年代', 's')}
                            </Chip>
                        );
                    })}
                    </div>
                </div>
            )}

            {!periods && !error && (
                <div aria-label="loading">
                    <div className="flex items-center gap-2 text-xs text-[var(--md-text)] tracking-[0.06em]">
                        <Loader2 size={13} strokeWidth={1.5} className="animate-spin" />
                        Compute Rating
                    </div>
                    <div className="mt-3 dd-loading-track">
                        <div className="dd-loading-slide" />
                    </div>
                    <div className="flex gap-1.5 py-2 mt-2">
                        {[72, 56, 56, 56, 56].map((w, i) => (
                            <span key={i} className="h-7 shrink-0 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" style={{ width: w }} />
                        ))}
                    </div>
                    <div className="animate-pulse">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <div key={i} className="flex items-start gap-3 py-3 border-b border-[var(--md-border)]">
                                <span className="w-6 shrink-0" />
                                <span className="h-12 w-12 shrink-0 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                                <span className="min-w-0 flex-1 space-y-2 pt-1">
                                    <span className="block h-3 w-2/5 rounded bg-[var(--md-surface-strong)]" />
                                    <span className="block h-2.5 w-3/5 rounded bg-[var(--md-surface-strong)]" />
                                    <span className="block h-2.5 w-1/2 rounded bg-[var(--md-surface-strong)]" />
                                </span>
                                <span className="h-4 w-10 shrink-0 rounded bg-[var(--md-surface-strong)]" />
                            </div>
                        ))}
                    </div>
                </div>
            )}
            {error && <p className="text-sm text-[var(--md-amber)]">エラー：{error}</p>}

            {periods?.map((p) => (
                <section key={p.period} id={`awards-${p.period}`} ref={(el) => { if (el) sectionRefs.current.set(p.period, el); }} className="mb-8 scroll-mt-16">
                    <h2 className="flex items-center gap-2 border-b border-[var(--md-border)] py-2 text-sm font-bold">
                        <Trophy size={14} strokeWidth={1.5} className="text-[var(--md-text-sub)]" />
                        {p.label === 'オールタイム' ? 'All-Time' : p.label.replace('年代', 's')}
                    </h2>
                    <div>
                        {p.artists.map((a) => (
                            <ArtistRow key={a.artist_id} a={a} />
                        ))}
                        {p.artists.length === 0 && (
                            <p className="text-sm text-[var(--md-text)]">対象アーティストがいません</p>
                        )}
                    </div>
                </section>
            ))}
        </main>
    );
}
