'use client';

import { useEffect, useState } from 'react';
import { CalendarDays, Loader2, Star } from 'lucide-react';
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

    const groups = new Map<string, Release[]>();
    for (const r of releases) {
        const list = groups.get(r.release_date) ?? [];
        list.push(r);
        groups.set(r.release_date, list);
    }

    return (
        <div className="max-w-3xl mx-auto">
            <p className="text-xs text-gray-500 mb-4">
                今後90日の発売予定 ／ {releases.length}枚
            </p>
            {[...groups.entries()].map(([date, items]) => {
                const d = daysUntil(date, today);
                const label = d < 0 ? '発売済み' : d === 0 ? '今日発売' : `あと${d}日`;
                return (
                    <section key={date} className="mb-5">
                        <h2 className="flex items-center gap-2 text-sm font-bold text-gray-200 mb-2">
                            <CalendarDays size={15} />
                            {date}
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${d <= 0 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-gray-300'}`}>
                                {label}
                            </span>
                        </h2>
                        <div className="space-y-1.5">
                            {items.map((r) => (
                                <div
                                    key={r.id}
                                    className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.03] border border-white/10"
                                >
                                    <span className="flex-1 min-w-0">
                                        <span className="block text-sm font-bold truncate">
                                            {r.title}
                                            {r.note === '目玉' && (
                                                <Star size={13} className="inline ml-1.5 -mt-0.5 text-amber-300" fill="currentColor" />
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
