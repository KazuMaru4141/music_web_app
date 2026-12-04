'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ArrowLeft, Loader2, Library, ExternalLink, BarChart3 } from 'lucide-react';

// Library page: recent plays, lifetime totals, yearly graph.
// Data: GET /api/library (plays table + plays_by_month RPC).
export default function LibraryPage() {
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    useEffect(() => {
        fetch('/api/library')
            .then(async (res) => {
                const d = await res.json();
                if (!res.ok) throw new Error(d.error || 'Failed to load');
                return d;
            })
            .then(setData)
            .catch((e) => setError(e.message || 'Failed to load'))
            .finally(() => setLoading(false));
    }, []);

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

    return (
        <main className="min-h-screen bg-[#171310] text-[#f5efe6] p-4 min-[560px]:p-6"
            style={{
                backgroundImage: 'radial-gradient(rgba(245,239,230,0.06) 1.2px, transparent 1.3px)',
                backgroundSize: '18px 18px',
                fontFamily: "'M PLUS Rounded 1c', 'Hiragino Maru Gothic ProN', sans-serif",
            }}>
            <style>{`@import url('https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@500;700;800&display=swap');`}</style>
            <div className="max-w-3xl mx-auto">
                <Link href="/" className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-gray-200 transition">
                    <ArrowLeft size={14} />
                    <span>NowPlaying に戻る</span>
                </Link>

                <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
                    <h1 className="flex items-center gap-2 text-2xl font-bold">
                        <Library size={22} />
                        Library
                    </h1>
                    <Link href="/reports"
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-sm font-bold hover:bg-white/10 transition">
                        <BarChart3 size={14} />
                        <span>レポート</span>
                    </Link>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center py-16 text-gray-400">
                        <Loader2 size={20} className="animate-spin mr-2" />
                        <span className="text-sm">読み込み中…</span>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-red-300">読み込みに失敗しました: {error}</p>
                ) : data ? (
                    <>
                        <div className="mt-4 grid grid-cols-2 gap-2">
                            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                                <p className="text-[11px] text-gray-500">総再生数</p>
                                <p className="text-2xl font-bold">{data.total.toLocaleString()}</p>
                            </div>
                            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                                <p className="text-[11px] text-gray-500">1日平均</p>
                                <p className="text-2xl font-bold">{data.dailyAverage}</p>
                            </div>
                        </div>

                        <h2 className="mt-6 text-sm font-bold text-gray-300">年別の再生数</h2>
                        <div className="mt-2 space-y-1">
                            {data.byYear.map((y: any) => (
                                <div key={y.year} className="flex items-center gap-2 text-xs">
                                    <span className="w-10 text-gray-400 shrink-0">{y.year}</span>
                                    <div className="flex-1 h-4 rounded bg-white/5 overflow-hidden">
                                        <div className="h-full bg-[#f5efe6]/70 rounded" style={{ width: `${(y.plays / maxYear) * 100}%` }} />
                                    </div>
                                    <span className="w-16 text-right text-gray-400 shrink-0">{y.plays.toLocaleString()}</span>
                                </div>
                            ))}
                        </div>

                        <h2 className="mt-6 text-sm font-bold text-gray-300">直近の再生</h2>
                        <div className="mt-2 space-y-1.5">
                            {data.recent.map((r: any, i: number) => (
                                <div key={i} className="flex items-center gap-3 p-2 rounded-xl bg-white/[0.03] border border-white/10">
                                    <span className="text-[11px] text-gray-500 w-20 shrink-0">{fmtTime(r.played_at)}</span>
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-sm font-bold truncate">{r.track_title}</span>
                                        <span className="block text-xs text-gray-400 truncate">{r.artist_name}『{r.album_title}』</span>
                                    </span>
                                    {r.spotify_track_id ? (
                                        <a href={`https://open.spotify.com/track/${r.spotify_track_id}`} target="_blank" rel="noreferrer"
                                            className="text-gray-500 hover:text-gray-200 shrink-0">
                                            <ExternalLink size={13} />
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
