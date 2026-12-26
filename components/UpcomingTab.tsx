'use client';

import { useEffect, useRef, useState } from 'react';
import { Calendar, Loader2, Star } from 'lucide-react';
import AlbumTankButton from '@/components/AlbumTankButton';

// "これから" tab: upcoming release calendar (next ~45 days).
// Data lives in upcoming_releases, fed by the weekly collector.
// Rows whose Spotify album id is resolved get an AlbumTank button.

type Release = {
    id: number;
    artist_name: string;
    title: string;
    release_date: string;
    source: string | null;
    spotify_album_id: string | null;
    note: string | null;
};

function daysUntil(date: string, today: string): number {
    return Math.round((Date.parse(date) - Date.parse(today)) / 86400000);
}

export default function UpcomingTab() {
    const [releases, setReleases] = useState<Release[] | null>(null);
    const [today, setToday] = useState('');
    const [error, setError] = useState('');
    const [activeDate, setActiveDate] = useState('');
    const [featuredOnly, setFeaturedOnly] = useState(false);
    const sectionRefs = useRef<Map<string, HTMLElement>>(new Map());

    useEffect(() => {
        fetch('/api/upcoming?days=90')
            .then(async (r) => {
                const d = await r.json();
                if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
                setToday(d.today);
                setReleases(d.releases);
            })
            .catch((e) => setError(e.message));
    }, []);

    const groupDates = releases ? [...new Set((featuredOnly ? releases.filter((r) => r.note === '目玉') : releases).map((r) => r.release_date))].join(',') : '';
    useEffect(() => {
        const obs = new IntersectionObserver(
            (es) => { for (const e of es) if (e.isIntersecting) setActiveDate(e.target.id.replace('drops-', '')); },
            { rootMargin: '-80px 0px -70% 0px' }
        );
        sectionRefs.current.forEach((el) => obs.observe(el));
        return () => obs.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [groupDates]);

    if (error) {
        return <p className="text-sm text-red-300 py-8 text-center">読み込みに失敗しました: {error}</p>;
    }
    if (!releases) {
        return (
            <div className="flex items-center justify-center py-16 text-gray-400">
                <Loader2 size={20} className="animate-spin mr-2" />
                <span className="text-sm">読み込み中…</span>
            </div>
        );
    }
    if (releases.length === 0) {
        return <p className="text-sm text-gray-500 py-8 text-center">発売予定はまだ登録されていません。</p>;
    }

    const visible = featuredOnly ? releases.filter((r) => r.note === '目玉') : releases;
    const groups = new Map<string, Release[]>();
    for (const r of visible) {
        const list = groups.get(r.release_date) ?? [];
        list.push(r);
        groups.set(r.release_date, list);
    }


    const jump = (date: string) => {
        sectionRefs.current.get(date)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        setActiveDate(date);
    };
    const weekday = (date: string) => '日月火水木金土'[new Date(date + 'T00:00:00').getDay()];

    return (
        <div className="max-w-3xl mx-auto">
            <div className="flex items-center gap-2 mb-2">
                <p className="text-xs text-gray-500">今後90日の発売予定 ／ {visible.length}枚</p>
                <button onClick={() => setFeaturedOnly(!featuredOnly)} className={`ml-auto shrink-0 rounded-full border px-2.5 py-1 text-[11px] transition ${featuredOnly ? 'border-white/50 bg-white/10 text-white/95' : 'border-white/[0.12] bg-white/[0.04] text-white/50 hover:text-white/80'}`}>注目のみ</button>
            </div>
            <div className="flex gap-1.5 overflow-x-auto py-2 mb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [mask-image:linear-gradient(to_right,black_92%,transparent)]">
                {[...groups.entries()].map(([date, items]) => (
                    <button key={date} onClick={() => jump(date)} className={`h-7 shrink-0 rounded-full border px-2.5 text-[11px] whitespace-nowrap transition ${activeDate === date ? 'border-white/50 bg-white/10 text-white/95' : 'border-white/10 bg-white/[0.04] text-white/50 hover:text-white/80'}`}>
                        {Number(date.slice(5, 7))}/{Number(date.slice(8, 10))}{weekday(date)} <span className={`text-[10px] tabular-nums ${activeDate === date ? 'text-white/65' : 'text-white/35'}`}>{items.length}</span>
                    </button>
                ))}
            </div>
            {[...groups.entries()].map(([date, items]) => {
                const d = daysUntil(date, today);
                const label = d < 0 ? '発売済み' : d === 0 ? '今日発売' : `あと${d}日`;
                return (
                    <section key={date} id={`drops-${date}`} ref={(el) => { if (el) sectionRefs.current.set(date, el); }} className="mb-4 scroll-mt-24">
                        <h2 className="sticky top-0 z-10 flex items-center gap-2 border-b border-white/[0.06] bg-[#171310]/85 py-2 text-sm font-bold text-gray-200 backdrop-blur">
                            <Calendar size={14} strokeWidth={1.5} className="text-white/60" />
                            {date} ({weekday(date)})
                            <span className="ml-auto text-[11px] font-normal text-white/40">{items.length}枚</span>
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${d <= 0 ? 'border border-emerald-200/20 bg-emerald-950/60 text-emerald-200/80' : 'border border-white/[0.12] bg-white/[0.04] text-white/60'}`}>
                                {label}
                            </span>
                        </h2>
                        <div>
                            {items.map((r) => (
                                <div
                                    key={r.id}
                                    className="flex items-center gap-3 py-2.5 border-b border-white/[0.06] last:border-b-0"
                                >
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-sm font-bold truncate">
                                            {r.title}
                                            {r.note === '目玉' && (
                                                <Star size={12} strokeWidth={1.5} className="inline ml-1.5 -mt-0.5 text-amber-200/80" fill="currentColor" fillOpacity={0.35} />
                                            )}
                                        </span>
                                        <span className="block text-xs text-gray-400 truncate">{r.artist_name}</span>
                                    </span>
                                    {r.spotify_album_id && <AlbumTankButton albumId={r.spotify_album_id} />}
                                </div>
                            ))}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}
