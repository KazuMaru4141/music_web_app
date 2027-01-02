'use client';

import { Suspense, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Loader2, ExternalLink, BarChart3, ChevronRight } from 'lucide-react';
import ReportTab from '@/components/ReportTab';
import ThemeToggle from '@/components/ThemeToggle';

// STATS page: All (library totals / yearly plays / recent) + Year/Month reports.
// Tab and period sync with URL query (?tab=year&year=2023, ?tab=month&year=2026&month=12).
function StatsInner() {
    const router = useRouter();
    const params = useSearchParams();
    const now = new Date();
    const jstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const tabParam = params.get('tab');
    const tab = tabParam === 'year' || tabParam === 'month' ? tabParam : 'all';
    const year = parseInt(params.get('year') || '', 10) || jstNow.getUTCFullYear();
    const month = Math.min(12, Math.max(1, parseInt(params.get('month') || '', 10) || jstNow.getUTCMonth() + 1));
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const navigate = (t: 'all' | 'year' | 'month', y = year, m = month) => {
        const q = t === 'all' ? '' : t === 'year' ? `?tab=year&year=${y}` : `?tab=month&year=${y}&month=${m}`;
        router.push(`/library${q}`, { scroll: false });
    };

    useEffect(() => {
        if (tab !== 'all' || data) { setLoading(false); return; }
        fetch('/api/library')
            .then(async (res) => {
                const d = await res.json();
                if (!res.ok) throw new Error(d.error || 'Failed to load');
                return d;
            })
            .then(setData)
            .catch((e) => setError(e.message || 'Failed to load'))
            .finally(() => setLoading(false));
    }, [tab, data]);

    const fmtTime = (iso: string) => {
        const d = new Date(iso);
        const jst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
        const mm = String(jst.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(jst.getUTCDate()).padStart(2, '0');
        const hh = String(jst.getUTCHours()).padStart(2, '0');
        const mi = String(jst.getUTCMinutes()).padStart(2, '0');
        return `${mm}/${dd} ${hh}:${mi}`;
    };

    const maxYear = data ? Math.max(...data.byYear.map((y: any) => y.plays), 1) : 1;
    const currentYear = jstNow.getUTCFullYear();

    return (
        <main className="min-h-screen bg-[var(--md-bg)] text-[var(--md-text)] p-2 md:p-8">
            <div className="max-w-3xl mx-auto">
                <Link href="/" className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-xs text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition">
                    <ArrowLeft size={14} strokeWidth={1.5} /> Back
                </Link>
                <div className="mt-3 flex items-center gap-2">
                    <h1 className="flex items-center gap-2 text-lg font-black tracking-[0.08em]">
                        <BarChart3 size={18} strokeWidth={1.5} />
                        STATS
                    </h1>
                    <span className="flex-1" />
                    <ThemeToggle />
                </div>
                <div className="grid grid-cols-3 mt-2 border-b border-[var(--md-border)]">
                    {([['all', 'All'], ['year', 'Year'], ['month', 'Month']] as const).map(([t, label]) => (
                        <button key={t} onClick={() => navigate(t)} className={`relative flex min-h-[48px] items-center justify-center text-[11px] tracking-[0.02em] transition ${tab === t ? 'text-[var(--md-text)]' : 'text-[var(--md-text-sub)] hover:text-[var(--md-text)]'}`}>
                            {label}
                            {tab === t && <span className="absolute inset-x-2 bottom-0 h-[2px] bg-[var(--md-text)]" />}
                        </button>
                    ))}
                </div>

                {tab !== 'all' ? (
                    <ReportTab type={tab} year={year} month={month} onNavigate={(t, y, m) => navigate(t, y, m)} />
                ) : loading ? (
                    <div className="flex items-center justify-center py-16 text-[var(--md-text-sub)]">
                        <Loader2 size={20} className="animate-spin mr-2" />
                        <span className="text-sm">読み込み中…</span>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-[var(--md-amber)]">読み込みに失敗しました: {error}</p>
                ) : data ? (
                    <>
                        <div className="mt-3 grid grid-cols-2 divide-x divide-[var(--md-border)] border-y border-[var(--md-border)]">
                            <div className="px-2 py-2.5 text-center">
                                <p className="text-[10px] text-[var(--md-text-sub)]">総再生数</p>
                                <p className="text-xl font-semibold tabular-nums">{data.total.toLocaleString()}</p>
                            </div>
                            <div className="px-2 py-2.5 text-center">
                                <p className="text-[10px] text-[var(--md-text-sub)]">1日平均</p>
                                <p className="text-xl font-semibold tabular-nums">{data.dailyAverage}</p>
                            </div>
                        </div>

                        <h2 className="mt-6 text-sm font-bold text-[var(--md-text)]">Year Plays</h2>
                        <div className="mt-2">
                            {data.byYear.map((y: any) => (
                                <button key={y.year} onClick={() => navigate('year', y.year)} className="flex w-full items-center gap-2 py-1 text-left text-xs tabular-nums hover:bg-[var(--md-surface-strong)] transition">
                                    <span className="w-10 text-[var(--md-text-sub)] shrink-0">{y.year}</span>
                                    <span className="flex-1 h-3 rounded-sm bg-[var(--md-surface)] overflow-hidden">
                                        <span className={`block h-full rounded-sm ${y.plays === maxYear ? 'bg-[color-mix(in_srgb,var(--md-amber)_14%,transparent)]' : y.year === currentYear ? 'bg-[var(--md-text)]' : 'bg-[var(--md-surface-strong)]'}`} style={{ width: `${(y.plays / maxYear) * 100}%` }} />
                                    </span>
                                    <span className="w-16 text-right text-[var(--md-text-sub)] shrink-0">{y.plays.toLocaleString()}</span>
                                    <ChevronRight size={12} className="shrink-0 text-[var(--md-text-sub)]" />
                                </button>
                            ))}
                        </div>

                        <h2 className="mt-6 text-sm font-bold text-[var(--md-text)]">Recent Plays</h2>
                        <div className="mt-1">
                            {data.recent.map((r: any, i: number) => (
                                <div key={i} className="flex items-center gap-3 py-2.5 border-b border-[var(--md-border)] last:border-b-0">
                                    <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums w-20 shrink-0">{fmtTime(r.played_at)}</span>
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-sm font-bold truncate">{r.track_title}</span>
                                        <span className="block text-xs text-[var(--md-text-sub)] truncate">{r.artist_name}『{r.album_title}』</span>
                                    </span>
                                    {r.spotify_track_id ? (
                                        <a href={`https://open.spotify.com/track/${r.spotify_track_id}`} target="_blank" rel="noreferrer" className="text-[var(--md-text-sub)] hover:text-[var(--md-text)] shrink-0">
                                            <ExternalLink size={13} strokeWidth={1.5} />
                                        </a>
                                    ) : null}
                                </div>
                            ))}
                        </div>
                    </>
                ) : null}
            </div>
        </main>
    );
}

export default function LibraryPage() {
    return (
        <Suspense fallback={null}>
            <StatsInner />
        </Suspense>
    );
}
