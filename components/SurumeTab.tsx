'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import AlbumTankButton from '@/components/AlbumTankButton';

// Surume radar: played a lot, scored < 60. Mostly pre-app favourites
// whose star ratings never caught up with actual listening.

type Album = {
    id: string;
    title: string;
    artist: string;
    artist_id: string | null;
    score: number | string | null;
    release_date: string | null;
    image_url: string | null;
    url: string;
    plays: number;
    last_played: string | null;
    rated_count: number;
    total_tracks: number | null;
};

export default function SurumeTab() {
    const [albums, setAlbums] = useState<Album[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [period, setPeriod] = useState<'all' | 'year'>('all');
    const [releaseYear, setReleaseYear] = useState<number | null>(null);
    const [retry, setRetry] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setAlbums(null);
        setError(null);
        fetch(`/api/surume?period=${period}${releaseYear ? `&year=${releaseYear}` : ''}`)
            .then(async (res) => {
                if (!res.ok) throw new Error(String(res.status));
                const data = await res.json();
                if (!cancelled) setAlbums(data.albums ?? []);
            })
            .catch(() => {
                if (!cancelled) setError('読み込みに失敗したよ');
            });
        return () => {
            cancelled = true;
        };
    }, [period, releaseYear, retry]);

    if (error)
        return (
            <div className="flex items-center gap-3">
                <p className="text-sm text-gray-300">{error}</p>
                <button
                    onClick={() => setRetry((n) => n + 1)}
                    className="px-2.5 py-1 rounded-full border border-white/20 bg-white/5 text-[11px] font-bold hover:bg-white/10"
                >
                    再試行
                </button>
            </div>
        );
    if (!albums)
        return (
            <div className="flex items-center gap-2 text-sm text-gray-300">
                <Loader2 size={16} className="animate-spin" /> 掘ってる…
            </div>
        );
    if (albums.length === 0) return <p className="text-sm text-gray-300">候補はなかったよ</p>;

    return (
        <div className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
                <p className="flex-1 text-xs text-gray-400">
                    よく聴いてるのにスコア60未満の盤。全曲採点済みは自動で消えるよ。
                </p>
                <select
                    value={releaseYear ?? ''}
                    onChange={(e) => setReleaseYear(e.target.value ? Number(e.target.value) : null)}
                    className="px-2 py-1 rounded-full border border-white/20 bg-white/5 text-[11px] font-bold"
                >
                    <option value="">発売年</option>
                    {Array.from({ length: 2027 - 1960 + 1 }, (_, i) => 2027 - i).map((y) => (
                        <option key={y} value={y} className="text-black">
                            {y}
                        </option>
                    ))}
                </select>
                {(['all', 'year'] as const).map((v) => (
                    <button
                        key={v}
                        onClick={() => setPeriod(v)}
                        className={`px-2.5 py-1 rounded-full border text-[11px] font-bold transition ${
                            period === v
                                ? 'bg-[#f5efe6] text-[#26221e] border-[#f5efe6]'
                                : 'border-white/20 bg-white/5 hover:bg-white/10'
                        }`}
                    >
                        {v === 'all' ? '全期間' : '直近1年'}
                    </button>
                ))}
            </div>
            {albums.map((a) => (
                <div key={a.id} className="flex items-center gap-3 p-3 rounded-2xl border bg-white/[0.03] border-white/10">
                    {a.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.image_url} alt={a.title} className="shrink-0 w-12 h-12 rounded-lg object-cover" />
                    ) : (
                        <div className="shrink-0 w-12 h-12 rounded-lg bg-white/10" />
                    )}
                    <div className="min-w-0 flex-1">
                        <a href={a.url} target="_blank" rel="noreferrer" className="font-bold truncate block hover:underline">
                            {a.title}
                        </a>
                        <div className="text-sm text-gray-300 truncate">
                            {a.artist_id ? (
                                <Link href={`/artists/${a.artist_id}`} className="hover:underline">{a.artist}</Link>
                            ) : (
                                a.artist
                            )}
                            {a.release_date && <span className="text-gray-500"> ・ {a.release_date.slice(0, 4)}</span>}
                        </div>
                        <div className="flex flex-wrap gap-1 mt-1">
                            <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold">
                                ★ {a.score == null ? '未評価' : Number(a.score).toFixed(1)}
                            </span>
                            <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold">
                                {a.plays}回再生
                            </span>
                            {a.total_tracks != null && (
                                <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold">
                                    採点 {a.rated_count}/{a.total_tracks}曲
                                </span>
                            )}
                            {a.last_played && (
                                <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold">
                                    最終 {a.last_played.slice(0, 10)}
                                </span>
                            )}
                        </div>
                    </div>
                    <AlbumTankButton albumId={a.id} />
                </div>
            ))}
        </div>
    );
}
