'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Heart, Loader2 } from 'lucide-react';
import AlbumTankButton from '@/components/AlbumTankButton';

// Anniversary digging list (/anniversary).
// Albums from the target year (1997 = 30th anniversary in 2027,
// 2007 = 20th, 2017 = 10th) by artists with at least one hearted album.
// Split into listened (score >= 60) and dig targets (< 60 / unrated),
// each row with an PickTank add button. Titles are Spotify-verified
// by the API; rows whose DB title is corrupted get a badge.

const YEARS = [1997, 2007, 2017];

type Album = {
    id: string;
    title: string;
    db_title: string;
    title_mismatch: boolean;
    artist: string;
    artist_id: string | null;
    score: number | null;
    is_featured: boolean;
    total_tracks: number | null;
    release_date: string | null;
    image: string | null;
    url: string;
};

function AlbumRow({ a }: { a: Album }) {
    return (
        <div className="flex items-center gap-3 py-2.5 border-b border-[var(--md-border)] last:border-b-0">
            {a.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.image} alt={a.title} className="shrink-0 w-12 h-12 rounded-md border border-[var(--md-border)] object-cover" />
            ) : (
                <div className="shrink-0 w-12 h-12 rounded-md border border-[var(--md-border)] bg-[var(--md-surface)]" />
            )}
            <div className="min-w-0 flex-1">
                <a
                    href={a.url}
                    target="_blank"
                    rel="noreferrer"
                    className="font-bold truncate block hover:underline"
                >
                    {a.title}
                </a>
                <div className="text-sm text-[var(--md-text)] truncate">
                    {a.artist_id ? (
                        <Link href={`/artists/${a.artist_id}`} className="hover:underline">
                            {a.artist}
                        </Link>
                    ) : (
                        a.artist
                    )}
                    {a.release_date && <span className="text-[var(--md-text-sub)]"> ・ {a.release_date}</span>}
                </div>
                <div className="flex flex-wrap gap-1 mt-1">
                    <span className="text-[11px] text-[var(--md-text-sub)] tabular-nums">
                        {a.score == null ? '未評価' : a.score.toFixed(1)}
                    </span>
                    {a.is_featured && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] text-[var(--md-text-sub)] tabular-nums">
                            <Heart size={10} className="fill-current" /> ハート付き
                        </span>
                    )}
                    {a.title_mismatch && (
                        <span
                            className="px-2 py-0.5 rounded-full bg-[color-mix(in_srgb,var(--md-amber)_14%,transparent)] border border-[var(--md-amber)] text-[var(--md-amber)] text-[10px] font-bold"
                            title={`DBタイトル: ${a.db_title}`}
                        >
                            DBタイトル化け
                        </span>
                    )}
                </div>
            </div>
            <AlbumTankButton
                albumId={a.id}
                className="shrink-0 flex items-center justify-center min-w-8 min-h-8 text-[var(--md-text-sub)] hover:text-[var(--md-text)] transition touch-manipulation active:scale-90"
            />
        </div>
    );
}

export default function AnniversaryTab() {
    const [year, setYear] = useState(2007);
    const [data, setData] = useState<{ listened: Album[]; dig: Album[]; total: number } | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError(null);
        fetch(`/api/anniversary?year=${year}`)
            .then(async (res) => {
                const json = await res.json().catch(() => ({}));
                if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
                return json;
            })
            .then((json) => {
                if (!cancelled) setData(json);
            })
            .catch((e) => {
                if (!cancelled) setError(e.message);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [year]);

    return (
        <div>
            <div className="mb-4">
                <div className="grid grid-cols-3 gap-1.5">
                    {YEARS.map((y) => (
                        <button
                            key={y}
                            onClick={() => setYear(y)}
                            className={`px-3 py-1.5 rounded-xl border text-xs font-bold leading-tight transition ${
                                year === y
                                    ? 'bg-[var(--md-surface)] text-[var(--md-text)] border-[var(--md-border)]'
                                    : 'border-[var(--md-border)] bg-[var(--md-surface-strong)] text-[var(--md-text-sub)] hover:bg-[var(--md-surface-strong)]'
                            }`}
                        >
                            <span className="block">{y}年</span><span className="block text-[10px] opacity-70">{2027 - y}周年</span>
                        </button>
                    ))}
                </div>
            </div>

            {loading && (
                <div className="flex items-center gap-2 text-[var(--md-text)] py-8 justify-center">
                    <Loader2 size={18} className="animate-spin" /> 読み込み中…
                </div>
            )}
            {error && <p className="text-[var(--md-amber)] py-8 text-center">読み込み失敗: {error}</p>}

            {!loading && !error && data && (
                <>
                    <p className="flex items-center gap-1 text-xs text-[var(--md-text-sub)] mb-4 tabular-nums whitespace-nowrap"><Heart size={12} className="fill-current shrink-0" />ありアーティストの{year}年盤・全{data.total}枚</p>

                    <h2 className="font-black mb-2">掘る対象（{data.dig.length}枚）</h2>
                    <div className="mb-6">
                        {data.dig.map((a) => (
                            <AlbumRow key={a.id} a={a} />
                        ))}
                        {data.dig.length === 0 && <p className="text-[var(--md-text-sub)] text-sm">なし</p>}
                    </div>

                    <h2 className="font-black mb-2">聴き込み済み・60点以上（{data.listened.length}枚）</h2>
                    <div>
                        {data.listened.map((a) => (
                            <AlbumRow key={a.id} a={a} />
                        ))}
                        {data.listened.length === 0 && <p className="text-[var(--md-text-sub)] text-sm">なし</p>}
                    </div>
                </>
            )}
        </div>
    );
}
