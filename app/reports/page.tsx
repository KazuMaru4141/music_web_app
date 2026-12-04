'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowLeft, Loader2, BarChart3, ChevronLeft, ChevronRight } from 'lucide-react';

// Period report page: monthly/yearly summary, tops, heatmap,
// weekday / clock / decade charts, new-vs-returning ratio.
// Data: GET /api/reports?type=month&value=YYYY-MM (default: this month).
const WEEKDAYS = ['月', '火', '水', '木', '金', '土', '日'];

export default function ReportsPage() {
    const now = new Date();
    const jstNow = new Date(now.getTime() + 9 * 60 * 60 * 1000);
    const [type, setType] = useState<'month' | 'year'>('month');
    const [value, setValue] = useState(
        `${jstNow.getUTCFullYear()}-${String(jstNow.getUTCMonth() + 1).padStart(2, '0')}`
    );
    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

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

    const shift = (dir: number) => {
        if (type === 'year') {
            setValue(String(parseInt(value, 10) + dir));
        } else {
            const [y, m] = value.split('-').map(Number);
            const d = new Date(Date.UTC(y, m - 1 + dir, 1));
            setValue(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
        }
    };

    const switchType = (t: 'month' | 'year') => {
        if (t === type) return;
        if (t === 'year') setValue(value.slice(0, 4));
        else setValue(`${value.slice(0, 4)}-${String(jstNow.getUTCMonth() + 1).padStart(2, '0')}`);
        setType(t);
    };

    const label = type === 'year' ? `${value}年` : `${value.split('-')[0]}年${parseInt(value.split('-')[1], 10)}月`;
    const maxWeekday = data ? Math.max(...data.weekday, 1) : 1;
    const maxClock = data ? Math.max(...data.clock, 1) : 1;
    const maxDaily = data ? Math.max(...data.daily.map((d: any) => d.plays), 1) : 1;
    const maxDecade = data ? Math.max(...data.decades.map((d: any) => d.plays), 1) : 1;
    const ratioTotalTracks = data ? data.ratio.newTracks + data.ratio.returningTracks : 0;
    const newPct = ratioTotalTracks > 0 ? Math.round((data.ratio.newTracks / ratioTotalTracks) * 1000) / 10 : 0;

    // Year view: aggregate daily into 12 month bars
    const monthBars = data && type === 'year'
        ? Array.from({ length: 12 }, (_, i) => {
            const prefix = `${value}-${String(i + 1).padStart(2, '0')}`;
            return { label: `${i + 1}月`, plays: data.daily.filter((d: any) => d.date.startsWith(prefix)).reduce((s: number, d: any) => s + d.plays, 0) };
        })
        : [];
    const maxMonthBar = Math.max(...monthBars.map((b) => b.plays), 1);

    const bar = (v: number, max: number, color = 'bg-[#f5efe6]/70') => (
        <div className="flex-1 h-4 rounded bg-white/5 overflow-hidden">
            <div className={`h-full ${color} rounded`} style={{ width: `${(v / max) * 100}%` }} />
        </div>
    );

    return (
        <main className="min-h-screen bg-[#171310] text-[#f5efe6] p-4 min-[560px]:p-6"
            style={{
                backgroundImage: 'radial-gradient(rgba(245,239,230,0.06) 1.2px, transparent 1.3px)',
                backgroundSize: '18px 18px',
                fontFamily: "'M PLUS Rounded 1c', 'Hiragino Maru Gothic ProN', sans-serif",
            }}>
            <style>{`@import url('https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@500;700;800&display=swap');`}</style>
            <div className="max-w-3xl mx-auto">
                <Link href="/library" className="inline-flex items-center gap-1 text-sm text-gray-400 hover:text-gray-200 transition">
                    <ArrowLeft size={14} />
                    <span>Library に戻る</span>
                </Link>

                <div className="mt-4 flex items-center justify-between gap-3 flex-wrap">
                    <h1 className="flex items-center gap-2 text-2xl font-bold">
                        <BarChart3 size={22} />
                        レポート
                    </h1>
                    <div className="flex items-center gap-1">
                        {(['month', 'year'] as const).map((t) => (
                            <button key={t} onClick={() => switchType(t)}
                                className={`px-3 py-1.5 rounded-full border-2 text-sm font-bold transition ${type === t ? 'bg-[#f5efe6] text-[#26221e] border-[#f5efe6]' : 'border-[#f5efe6]/30 bg-white/5 hover:bg-white/10'}`}>
                                {t === 'month' ? '月次' : '年次'}
                            </button>
                        ))}
                    </div>
                </div>

                <div className="mt-3 flex items-center justify-center gap-3">
                    <button onClick={() => shift(-1)} className="p-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 hover:bg-white/10 transition"><ChevronLeft size={16} /></button>
                    <span className="text-lg font-bold w-32 text-center">{label}</span>
                    <button onClick={() => shift(1)} className="p-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 hover:bg-white/10 transition"><ChevronRight size={16} /></button>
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
                        <div className="mt-4 grid grid-cols-2 min-[560px]:grid-cols-4 gap-2">
                            {[
                                { label: '総再生数', v: data.summary.total.toLocaleString(), sub: data.summary.diffPct !== null ? `前期間 ${data.summary.diffPct >= 0 ? '+' : ''}${data.summary.diffPct}%` : '' },
                                { label: 'アーティスト', v: data.summary.uniqueArtists.toLocaleString(), sub: '' },
                                { label: 'アルバム', v: data.summary.uniqueAlbums.toLocaleString(), sub: '' },
                                { label: '曲', v: data.summary.uniqueTracks.toLocaleString(), sub: '' },
                            ].map((c) => (
                                <div key={c.label} className="rounded-xl bg-white/[0.03] border border-white/10 p-3">
                                    <p className="text-[11px] text-gray-500">{c.label}</p>
                                    <p className="text-2xl font-bold">{c.v}</p>
                                    {c.sub ? <p className="text-[11px] text-gray-400">{c.sub}</p> : null}
                                </div>
                            ))}
                        </div>

                        <div className="mt-6 grid min-[560px]:grid-cols-2 gap-4">
                            <section>
                                <h2 className="text-sm font-bold text-gray-300">Top Artists</h2>
                                <div className="mt-2 space-y-1">
                                    {data.topArtists.map((a: any, i: number) => (
                                        <div key={i} className="flex items-center gap-2 text-sm">
                                            <span className="w-5 text-right text-gray-500 text-xs">{i + 1}</span>
                                            <span className="relative w-8 h-8 rounded-full overflow-hidden shrink-0 bg-white/5">
                                                {a.image ? <Image src={a.image} alt={a.name} fill className="object-cover" /> : null}
                                            </span>
                                            <span className="flex-1 truncate font-bold">{a.name}</span>
                                            <span className="text-gray-400 text-xs">{a.plays}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                            <section>
                                <h2 className="text-sm font-bold text-gray-300">Top Tracks</h2>
                                <div className="mt-2 space-y-1">
                                    {data.topTracks.map((t: any, i: number) => (
                                        <div key={i} className="flex items-center gap-2 text-sm">
                                            <span className="w-5 text-right text-gray-500 text-xs">{i + 1}</span>
                                            <span className="relative w-8 h-8 rounded overflow-hidden shrink-0 bg-white/5">
                                                {t.image ? <Image src={t.image} alt={t.title} fill className="object-cover" /> : null}
                                            </span>
                                            <span className="flex-1 min-w-0">
                                                <span className="block truncate font-bold">{t.title}</span>
                                                <span className="block truncate text-xs text-gray-400">{t.artist}</span>
                                            </span>
                                            <span className="text-gray-400 text-xs">{t.plays}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        </div>

                        <section className="mt-6">
                            <h2 className="text-sm font-bold text-gray-300">Top Albums</h2>
                            <div className="mt-2 space-y-1">
                                {data.topAlbums.map((a: any, i: number) => (
                                    <div key={i} className="flex items-center gap-2 text-sm">
                                        <span className="w-5 text-right text-gray-500 text-xs">{i + 1}</span>
                                        <span className="relative w-10 h-10 rounded-md overflow-hidden shrink-0 bg-[#f5efe6] p-[2px]">
                                            {a.image ? <Image src={a.image} alt={a.title} fill className="object-cover rounded-[4px]" /> : null}
                                        </span>
                                        <span className="flex-1 min-w-0">
                                            <span className="block truncate font-bold">{a.title}</span>
                                            <span className="block truncate text-xs text-gray-400">{a.artist}</span>
                                        </span>
                                        {a.score !== null ? (
                                            <span className="px-2 py-0.5 rounded-full bg-[#f5efe6] text-[#26221e] text-[11px] font-bold shrink-0">★ {a.score}</span>
                                        ) : null}
                                        <span className="text-gray-400 text-xs w-8 text-right">{a.plays}</span>
                                    </div>
                                ))}
                            </div>
                        </section>

                        <section className="mt-6">
                            <h2 className="text-sm font-bold text-gray-300">{type === 'month' ? '日別ヒートマップ' : '月別'}</h2>
                            {type === 'month' ? (
                                <div className="mt-2 grid grid-cols-7 gap-1">
                                    {data.daily.map((d: any) => (
                                        <div key={d.date} title={`${d.date}: ${d.plays}`}
                                            className="aspect-square rounded flex items-center justify-center text-[10px] text-gray-300"
                                            style={{ backgroundColor: `rgba(245,239,230,${0.04 + (d.plays / maxDaily) * 0.5})` }}>
                                            {parseInt(d.date.slice(8), 10)}
                                        </div>
                                    ))}
                                </div>
                            ) : (
                                <div className="mt-2 space-y-1">
                                    {monthBars.map((b) => (
                                        <div key={b.label} className="flex items-center gap-2 text-xs">
                                            <span className="w-8 text-gray-400 shrink-0">{b.label}</span>
                                            {bar(b.plays, maxMonthBar)}
                                            <span className="w-14 text-right text-gray-400 shrink-0">{b.plays.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>

                        <div className="mt-6 grid min-[560px]:grid-cols-2 gap-4">
                            <section>
                                <h2 className="text-sm font-bold text-gray-300">曜日別</h2>
                                <div className="mt-2 space-y-1">
                                    {data.weekday.map((v: number, i: number) => (
                                        <div key={i} className="flex items-center gap-2 text-xs">
                                            <span className="w-4 text-gray-400 shrink-0">{WEEKDAYS[i]}</span>
                                            {bar(v, maxWeekday)}
                                            <span className="w-12 text-right text-gray-400 shrink-0">{v.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                            <section>
                                <h2 className="text-sm font-bold text-gray-300">年代別（カバレッジ {data.decadeCoverage}%）</h2>
                                <div className="mt-2 space-y-1">
                                    {data.decades.map((d: any) => (
                                        <div key={d.decade} className="flex items-center gap-2 text-xs">
                                            <span className="w-10 text-gray-400 shrink-0">{d.decade}</span>
                                            {bar(d.plays, maxDecade)}
                                            <span className="w-12 text-right text-gray-400 shrink-0">{d.plays.toLocaleString()}</span>
                                        </div>
                                    ))}
                                </div>
                            </section>
                        </div>

                        <section className="mt-6">
                            <h2 className="text-sm font-bold text-gray-300">Listening Clock</h2>
                            <div className="mt-2 flex items-end gap-[2px] h-20">
                                {data.clock.map((v: number, h: number) => (
                                    <div key={h} className="flex-1 flex flex-col items-center gap-1" title={`${h}時: ${v}`}>
                                        <div className="w-full bg-[#f5efe6]/70 rounded-t" style={{ height: `${Math.max((v / maxClock) * 64, v > 0 ? 2 : 0)}px` }} />
                                        <span className="text-[9px] text-gray-500">{h % 6 === 0 ? h : ''}</span>
                                    </div>
                                ))}
                            </div>
                        </section>

                        <section className="mt-6 mb-8">
                            <h2 className="text-sm font-bold text-gray-300">Music Ratio（初登場の割合）</h2>
                            <div className="mt-2 rounded-xl bg-white/[0.03] border border-white/10 p-3 text-sm space-y-1">
                                <p>曲： 初登場 {data.ratio.newTracks.toLocaleString()} ／ リピート {data.ratio.returningTracks.toLocaleString()}（新規 {newPct}%）</p>
                                <p>アーティスト： 初登場 {data.ratio.newArtists.toLocaleString()} ／ リピート {data.ratio.returningArtists.toLocaleString()}</p>
                            </div>
                        </section>
                    </>
                ) : null}
            </div>
        </main>
    );
}
