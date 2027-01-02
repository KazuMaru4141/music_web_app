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
                <p className="text-sm text-[var(--md-text)]">{error}</p>
                <button
                    onClick={() => setRetry((n) => n + 1)}
                    className="px-2.5 py-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface)] text-[11px] font-bold hover:bg-[var(--md-surface)]"
                >
                    再試行
                </button>
            </div>
        );
    if (!albums)
        return (
            <div className="flex items-center gap-2 text-sm text-[var(--md-text)]">
                <Loader2 size={16} className="animate-spin" /> 掘ってる…
            </div>
        );
    if (albums.length === 0) return <p className="text-sm text-[var(--md-text)]">候補はなかったよ</p>;

    return (
        <div className="">
            <div className="flex flex-wrap items-center gap-2 mb-2">
                <p className="w-full text-xs text-[var(--md-text-sub)]">高再生・スコア60未満（全曲採点で自動除外）</p>
                <select
                    value={releaseYear ?? ''}
                    onChange={(e) => setReleaseYear(e.target.value ? Number(e.target.value) : null)}
                    className="px-2 py-1 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[11px] text-[var(--md-text)]"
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
                                ? 'bg-[var(--md-surface)] text-[var(--md-text)] border-[var(--md-border)]'
                                : 'border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[var(--md-text-sub)] hover:bg-[var(--md-surface-strong)]'
                        }`}
                    >
                        {v === 'all' ? '全期間' : '直近1年'}
                    </button>
                ))}
            </div>
            {albums.map((a) => (
                <div key={a.id} className="flex items-center gap-3 py-2.5 border-b border-[var(--md-border)] last:border-b-0">
                    {a.image_url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={a.image_url} alt={a.title} className="shrink-0 w-12 h-12 rounded-md border border-[var(--md-border)] object-cover" />
                    ) : (
                        <div className="shrink-0 w-12 h-12 rounded-md border border-[var(--md-border)] bg-[var(--md-surface)]" />
                    )}
                    <div className="min-w-0 flex-1">
                        <a href={a.url} target="_blank" rel="noreferrer" className="font-bold truncate block hover:underline">
                            {a.title}
                        </a>
                        <div className="text-sm text-[var(--md-text)] truncate">
                            {a.artist_id ? (
                                <Link href={`/artists/${a.artist_id}`} className="hover:underline">{a.artist}</Link>
                            ) : (
                                a.artist
                            )}
                            {a.release_date && <span className="text-[var(--md-text-sub)]"> ・ {a.release_date.slice(0, 4)}</span>}
                        </div>
                        <div className="flex flex-wrap gap-x-2 mt-1">
                            <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums">
                                {a.score == null ? '未評価' : Number(a.score).toFixed(1)}
                            </span>
                            <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums">
                                {a.plays}回再生
                            </span>
                            {a.total_tracks != null && (
                                <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums">
                                    採点 {a.rated_count}/{a.total_tracks}曲
                                </span>
                            )}
                            {a.last_played && (
                                <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums">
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
