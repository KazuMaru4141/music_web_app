'use client';

import { useState, useEffect, useRef } from 'react';
import Image from 'next/image';
import { Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import Chip from '@/components/Chip';

// Period report page: monthly/yearly summary, tops, heatmap,
// weekday / clock / decade charts, new-vs-returning ratio.
// Data: GET /api/reports?type=month&value=YYYY-MM (default: this month).
const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

export default function ReportTab({ type, year, month, onNavigate }: {
    type: 'month' | 'year';
    year: number;
    month: number;
    onNavigate: (tab: 'year' | 'month', year: number, month: number) => void;
}) {
    const now = new Date();
    const jstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const value = type === 'year' ? String(year) : `${year}-${String(month).padStart(2, '0')}`;
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const chipRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
    const [category, setCategory] = useState<'artists' | 'songs' | 'albums'>('artists');

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        fetch(`/api/reports?type=${type}&value=${value}`)
            .then(async (res) => {
                const d = await res.json();
                if (!res.ok) throw new Error(d.error || 'Failed to load');
                return d;
            })
            .then((d) => { if (!cancelled) setData(d); })
            .catch((e) => { if (!cancelled) setError(e.message || 'Failed to load'); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [type, value]);
    const maxWeekday = data ? Math.max(...data.weekday, 1) : 1;
    const maxClock = data ? Math.max(...data.clock, 1) : 1;
    const maxDaily = data ? Math.max(...data.daily.map((d: any) => d.plays), 1) : 1;
    const maxDecade = data ? Math.max(...data.decades.map((d: any) => d.plays), 1) : 1;
    const ratioTotalTracks = data ? data.ratio.newTracks + data.ratio.returningTracks : 0;
    const newPct = ratioTotalTracks > 0 ? Math.round((data.ratio.newTracks / ratioTotalTracks) * 1000) / 10 : 0;
    const monthBars = data && type === 'year'
        ? Array.from({ length: 12 }, (_, i) => {
            const prefix = `${value}-${String(i + 1).padStart(2, '0')}`;
            return { label: `${i + 1}月`, plays: data.daily.filter((d: any) => d.date.startsWith(prefix)).reduce((sum: number, d: any) => sum + d.plays, 0) };
        })
        : [];
    const maxMonthBar = Math.max(...monthBars.map((b) => b.plays), 1);
    const bar = (v: number, max: number, color = 'bg-[var(--md-surface-strong)]') => (
        <div className="flex-1 h-3 rounded-sm bg-[var(--md-surface)] overflow-hidden">
            <div className={`h-full ${color} rounded-sm`} style={{ width: `${(v / max) * 100}%` }} />
        </div>
    );
    const years = Array.from({ length: jstNow.getUTCFullYear() - 2013 + 1 }, (_, i) => jstNow.getUTCFullYear() - i);
    return (
        <div>
            {type === 'year' ? (
                <div className="sticky -top-2 md:-top-8 z-20 -mx-2 md:-mx-8 px-2 md:px-8 pt-4 md:pt-10 pb-2 mb-2 border-b border-[var(--md-border)] bg-[var(--md-bg)]">
                    <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_92%,transparent)]">
                        {years.map((y) => (
                            <Chip key={y} ref={(el) => { if (el) chipRefs.current.set(String(y), el); }} onClick={() => onNavigate('year', y, month)} active={y === year} className="tabular-nums">{y}</Chip>
                        ))}
                    </div>
                </div>
            ) : (
                <div className="sticky -top-2 md:-top-8 z-20 -mx-2 md:-mx-8 px-2 md:px-8 pt-4 md:pt-10 pb-2 mb-2 border-b border-[var(--md-border)] bg-[var(--md-bg)]">
                    <div className="flex items-center gap-2 mb-2">
                        <button onClick={() => onNavigate('month', year - 1, month)} className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[var(--md-text-sub)]"><ChevronLeft size={14} strokeWidth={1.5} /></button>
                        <span className="text-sm font-semibold tabular-nums">{year}年</span>
                        <button onClick={() => onNavigate('month', Math.min(year + 1, jstNow.getUTCFullYear()), month)} className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[var(--md-text-sub)]"><ChevronRight size={14} strokeWidth={1.5} /></button>
                    </div>
                    <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_92%,transparent)]">
                        {Array.from({ length: 12 }, (_, i) => 12 - i).filter((m) => year < jstNow.getUTCFullYear() || m <= jstNow.getUTCMonth() + 1).map((m) => (
                            <Chip key={m} ref={(el) => { if (el) chipRefs.current.set(`${year}-${String(m).padStart(2, '0')}`, el); }} onClick={() => onNavigate('month', year, m)} active={m === month} className="tabular-nums">{m}</Chip>
                        ))}
                    </div>
                </div>
            )}

                {loading ? (
                    <div aria-label="loading" className="mt-4">
                        <div className="flex items-center gap-2 text-xs text-[var(--md-text)] tracking-[0.06em]">
                            <Loader2 size={13} strokeWidth={1.5} className="animate-spin" /> Loading Stats
                        </div>
                        <div className="mt-3 dd-loading-track">
                            <div className="dd-loading-slide" />
                        </div>
                        <div className="animate-pulse mt-4">
                            {Array.from({ length: 5 }).map((_, i) => (
                                <div key={i} className="flex items-center gap-3 py-2.5 border-b border-[var(--md-border)]">
                                    <span className="h-9 w-9 shrink-0 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                                    <span className="h-3 w-2/5 rounded bg-[var(--md-surface-strong)]" />
                                </div>
                            ))}
                        </div>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-[var(--md-amber)]">読み込みに失敗しました: {error}</p>
                ) : data ? (
                    <>
                        <div className="mt-3 grid grid-cols-4 divide-x divide-[var(--md-border)] border-y border-[var(--md-border)]">
                            {[
                                { label: '総再生数', v: data.summary.total.toLocaleString(), sub: data.summary.diffPct !== null ? `${data.summary.diffPct >= 0 ? '+' : ''}${data.summary.diffPct}%` : '', up: (data.summary.diffPct ?? 0) >= 0 },
                                { label: 'アーティスト', v: data.summary.uniqueArtists.toLocaleString(), sub: '', up: true },
                                { label: 'アルバム', v: data.summary.uniqueAlbums.toLocaleString(), sub: '', up: true },
                                { label: '曲', v: data.summary.uniqueTracks.toLocaleString(), sub: '', up: true },
                            ].map((c) => (
                                <div key={c.label} className="px-2 py-2.5 text-center">
                                    <p className="text-[10px] text-[var(--md-text-sub)]">{c.label}</p>
                                    <p className="text-lg font-semibold tabular-nums">{c.v}</p>
                                    {c.sub ? <p className={`text-[10px] tabular-nums ${c.up ? 'text-[var(--md-led)]' : 'text-[var(--md-amber)]'}`}>{c.sub}</p> : null}
                                </div>
                            ))}
                        </div>

                        {type === 'year' && (
                            <>
                                <h2 className="mt-5 text-sm font-bold text-[var(--md-text)]">Monthly Plays</h2>
                                <div className="mt-1">
                                    {monthBars.map((b, mi) => {
                                        const future = year === jstNow.getUTCFullYear() && mi + 1 > jstNow.getUTCMonth() + 1;
                                        const disabled = future || b.plays === 0;
                                        const isCurrent = year === jstNow.getUTCFullYear() && mi + 1 === jstNow.getUTCMonth() + 1;
                                        return (
                                            <button key={b.label} disabled={disabled} onClick={() => onNavigate('month', year, mi + 1)} className={`flex w-full items-center gap-2 py-1 text-left text-xs tabular-nums transition ${disabled ? 'opacity-35' : 'hover:bg-[var(--md-surface-strong)]'}`}>
                                                <span className="w-10 shrink-0 text-[var(--md-text-sub)]">{b.label}</span>
                                                <span className="flex-1 h-3 rounded-sm bg-[var(--md-surface)] overflow-hidden">
                                                    <span className={`block h-full rounded-sm ${b.plays === maxMonthBar && b.plays > 0 ? 'bg-[color-mix(in_srgb,var(--md-amber)_14%,transparent)]' : isCurrent ? 'bg-[var(--md-text)]' : 'bg-[var(--md-surface-strong)]'}`} style={{ width: `${(b.plays / maxMonthBar) * 100}%` }} />
                                                </span>
                                                <span className="w-16 shrink-0 text-right text-[var(--md-text-sub)]">{b.plays.toLocaleString()}</span>
                                                <ChevronRight size={12} className="shrink-0 text-[var(--md-text-sub)]" />
                                            </button>
                                        );
                                    })}
                                </div>
                            </>
                        )}
                        <div className="grid grid-cols-3 gap-0.5 p-0.5 mt-5 rounded-md bg-[var(--md-surface-strong)] border border-[var(--md-border)]">
                            {([['artists', 'Artists'], ['songs', 'Songs'], ['albums', 'Albums']] as const).map(([c, label]) => (
                                <button key={c} onClick={() => setCategory(c)} className={`h-8 text-xs font-medium transition ${category === c ? 'bg-[var(--md-surface)] border border-[var(--md-border)] text-[var(--md-text)] rounded-[5px]' : 'border border-transparent text-[var(--md-text-sub)] hover:text-[var(--md-text)]'}`}>{label}</button>
                            ))}
                        </div>

                        <div className="mt-2">
                            {category === 'artists' && (
                            <section>
                                <h2 className="sr-only">Top Artists</h2>
                                <div className="mt-1">
                                    {data.topArtists.map((a: any, i: number) => (
                                        <div key={i} className="flex items-center gap-2.5 py-2 border-b border-[var(--md-border)] last:border-b-0 text-sm">
                                            <span className={`w-5 shrink-0 text-center text-xs tabular-nums ${i === 0 ? 'text-[var(--md-amber)] font-semibold' : i < 3 ? 'text-[var(--md-text)] font-semibold' : 'text-[var(--md-text-sub)]'}`}>{i + 1}</span>
                                            <span className="relative flex w-9 h-9 rounded-full overflow-hidden shrink-0 items-center justify-center border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-xs font-bold text-[var(--md-text-sub)]">
                                                {a.image ? <Image src={a.image} alt={a.name} fill className="object-cover" /> : a.name.charAt(0)}
                                            </span>
                                            <span className="flex-1 truncate font-bold">{a.name}</span>
                                            <span className="text-[var(--md-text-sub)] text-xs tabular-nums">{a.plays.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                            )}
                            {category === 'songs' && (
                            <section>
                                <h2 className="sr-only">Top Tracks</h2>
                                <div className="mt-1">
                                    {data.topTracks.map((t: any, i: number) => (
                                        <div key={i} className="flex items-center gap-2.5 py-2 border-b border-[var(--md-border)] last:border-b-0 text-sm">
                                            <span className={`w-5 shrink-0 text-center text-xs tabular-nums ${i === 0 ? 'text-[var(--md-amber)] font-semibold' : i < 3 ? 'text-[var(--md-text)] font-semibold' : 'text-[var(--md-text-sub)]'}`}>{i + 1}</span>
                                            <span className="relative w-9 h-9 rounded-md overflow-hidden shrink-0 border border-[var(--md-border)] bg-[var(--md-surface-strong)]">
                                                {t.image ? <Image src={t.image} alt={t.title} fill className="object-cover" /> : null}
                                            </span>
                                            <span className="flex-1 min-w-0">
                                                <span className="block truncate font-bold">{t.title}</span>
                                                <span className="block truncate text-xs text-[var(--md-text-sub)]">{t.artist}</span>
                                            </span>
                                            <span className="text-[var(--md-text-sub)] text-xs tabular-nums">{t.plays.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                            )}
                        </div>

                        {category === 'albums' && (
                        <section className="mt-2">
                            <h2 className="sr-only">Top Albums</h2>
                            <div className="mt-1">
                                {data.topAlbums.map((a: any, i: number) => (
                                    <div key={i} className="flex items-center gap-2.5 py-2 border-b border-[var(--md-border)] last:border-b-0 text-sm">
                                        <span className={`w-5 shrink-0 text-center text-xs tabular-nums ${i === 0 ? 'text-[var(--md-amber)] font-semibold' : i < 3 ? 'text-[var(--md-text)] font-semibold' : 'text-[var(--md-text-sub)]'}`}>{i + 1}</span>
                                        <span className="relative w-10 h-10 rounded-md overflow-hidden shrink-0 border border-[var(--md-border)]">
                                            {a.image ? <Image src={a.image} alt={a.title} fill className="object-cover rounded-[4px]" /> : null}
                                        </span>
                                        <span className="flex-1 min-w-0">
                                            <span className="block truncate font-bold">{a.title}</span>
                                            <span className="block truncate text-xs text-[var(--md-text-sub)]">{a.artist}</span>
                                        </span>
                                        {a.score !== null ? (
                                            <span className="text-[11px] text-[var(--md-amber)] tabular-nums shrink-0">{Number(a.score).toFixed(1)}</span>
                                        ) : null}
                                        <span className="text-[var(--md-text-sub)] text-xs w-8 text-right">{a.plays}</span>
                                    </div>
                                ))}
                            </div>
                        </section>
                        )}

                        {type === 'month' && (
                        <section className="mt-6">
                            <h2 className="text-sm font-bold text-[var(--md-text)]">日別ヒートマップ</h2>
                            {(
                                <div className="mt-2 grid grid-cols-7 gap-1">
                                    {data.daily.map((d: any) => (
                                        <div key={d.date} title={`${d.date}: ${d.plays}`}
                                            className="aspect-square rounded flex items-center justify-center text-[10px] text-[var(--md-text)]"
                                            style={{ backgroundColor: `color-mix(in srgb, var(--md-led) ${Math.round((0.04 + (d.plays / maxDaily) * 0.35) * 100)}%, transparent)` }}>
                                            {parseInt(d.date.slice(8), 10)}
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                        )}

                        <div className="mt-6 grid min-[560px]:grid-cols-2 gap-4">
                            <section>
                                <h2 className="text-sm font-bold text-[var(--md-text)]">曜日別</h2>
                                <div className="mt-1">
                                    {data.weekday.map((v: number, i: number) => (
                                        <div key={i} className="flex items-center gap-2 text-xs">
                                            <span className="w-4 text-[var(--md-text-sub)] shrink-0">{WEEKDAYS[i]}</span>
                                            {bar(v, maxWeekday)}
                                            <span className="w-12 text-right text-[var(--md-text-sub)] shrink-0">{v.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                            <section>
                                <h2 className="text-sm font-bold text-[var(--md-text)]">年代別（カバレッジ {data.decadeCoverage}%）</h2>
                                <div className="mt-1">
                                    {data.decades.map((d: any) => (
                                        <div key={d.decade} className="flex items-center gap-2 text-xs">
                                            <span className="w-10 text-[var(--md-text-sub)] shrink-0">{d.decade}</span>
                                            {bar(d.plays, maxDecade)}
                                            <span className="w-12 text-right text-[var(--md-text-sub)] shrink-0">{d.plays.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        </div>

                        <section className="mt-6">
                            <h2 className="text-sm font-bold text-[var(--md-text)]">Listening Clock</h2>
                            <div className="mt-2 flex items-end gap-[2px] h-20">
                                {data.clock.map((v: number, h: number) => (
                                    <div key={h} className="flex-1 flex flex-col items-center gap-1" title={`${h}時: ${v}`}>
                                        <div className="w-full bg-[var(--md-surface-strong)] rounded-t-sm" style={{ height: `${Math.max((v / maxClock) * 64, v > 0 ? 2 : 0)}px` }} />
                                        <span className="text-[9px] text-[var(--md-text-sub)]">{h % 6 === 0 ? h : ''}</span>
                                    </div>
                                ))}
                            </div>
                        </section>

                        <section className="mt-6 mb-8">
                            <h2 className="text-sm font-bold text-[var(--md-text)]">Music Ratio（初登場の割合）</h2>
                            <div className="mt-2 border-y border-[var(--md-border)] py-2.5 text-sm space-y-1 tabular-nums">
                                <p>曲： 初登場 {data.ratio.newTracks.toLocaleString()} ／ リピート {data.ratio.returningTracks.toLocaleString()}（新規 {newPct}%）</p>
                                <p>アーティスト： 初登場 {data.ratio.newArtists.toLocaleString()} ／ リピート {data.ratio.returningArtists.toLocaleString()}</p>
                            </div>
                        </section>
                    </>
                ) : null}
        </div>
    );
}
