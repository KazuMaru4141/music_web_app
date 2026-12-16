'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Heart, Loader2 } from 'lucide-react';
import AlbumTankButton from '@/components/AlbumTankButton';

// Anniversary digging list (/anniversary).
// Albums from the target year (1997 = 30th anniversary in 2027,
// 2007 = 20th, 2017 = 10th) by artists with at least one hearted album.
// Split into listened (score >= 60) and dig targets (< 60 / unrated),
// each row with an AlbumTank add button. Titles are Spotify-verified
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
        <div className="flex items-center gap-3 p-3 rounded-2xl border bg-white/[0.03] border-white/10">
            {a.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={a.image} alt={a.title} className="shrink-0 w-12 h-12 rounded-lg object-cover" />
            ) : (
                <div className="shrink-0 w-12 h-12 rounded-lg bg-white/10" />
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
                <div className="text-sm text-gray-300 truncate">
                    {a.artist_id ? (
                        <Link href={`/artists/${a.artist_id}`} className="hover:underline">
                            {a.artist}
                        </Link>
                    ) : (
                        a.artist
                    )}
                    {a.release_date && <span className="text-gray-500"> ・ {a.release_date}</span>}
                </div>
                <div className="flex flex-wrap gap-1 mt-1">
                    <span className="px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold">
                        ★ {a.score == null ? '未評価' : a.score.toFixed(1)}
                    </span>
                    {a.is_featured && (
                        <span className="inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold">
                            <Heart size={10} className="fill-current" /> ハート付き
                        </span>
                    )}
                    {a.title_mismatch && (
                        <span
                            className="px-2 py-0.5 rounded-full bg-yellow-400/10 border border-yellow-400/40 text-yellow-200 text-[10px] font-bold"
                            title={`DBタイトル: ${a.db_title}`}
                        >
                            DBタイトル化け
                        </span>
                    )}
                </div>
            </div>
            <AlbumTankButton
                albumId={a.id}
                className="shrink-0 flex items-center justify-center w-10 h-10 rounded-full border-2 bg-white/5 text-gray-300 border-[#f5efe6]/30 hover:text-white transition touch-manipulation active:scale-90"
            />
        </div>
    );
}

export default function AnniversaryPage() {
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
        <main className="min-h-screen bg-[#171310] text-white p-2 md:p-8">
            <div className="flex items-center gap-2 mb-4">
                <Link
                    href="/"
                    className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-xs font-bold hover:bg-white/10 transition"
                >
                    <ArrowLeft size={14} /> 戻る
                </Link>
                <h1 className="text-lg font-black">周年枠</h1>
                <div className="flex gap-1.5 ml-auto">
                    {YEARS.map((y) => (
                        <button
                            key={y}
                            onClick={() => setYear(y)}
                            className={`px-3 py-1.5 rounded-full border-2 text-xs font-bold transition ${
                                year === y
                                    ? 'bg-[#f5efe6] text-[#26221e] border-[#f5efe6]'
                                    : 'border-[#f5efe6]/30 bg-white/5 hover:bg-white/10'
                            }`}
                        >
                            {y}年（{2027 - y}周年）
                        </button>
                    ))}
                </div>
            </div>

            {loading && (
                <div className="flex items-center gap-2 text-gray-300 py-8 justify-center">
                    <Loader2 size={18} className="animate-spin" /> 読み込み中…
                </div>
            )}
            {error && <p className="text-red-300 py-8 text-center">読み込み失敗: {error}</p>}

            {!loading && !error && data && (
                <>
                    <p className="text-sm text-gray-400 mb-4">
                        ハート付きアルバムを持つアーティストの{year}年盤、全{data.total}枚
                    </p>

                    <h2 className="font-black mb-2">掘る対象（{data.dig.length}枚）</h2>
                    <div className="flex flex-col gap-2 mb-6">
                        {data.dig.map((a) => (
                            <AlbumRow key={a.id} a={a} />
                        ))}
                        {data.dig.length === 0 && <p className="text-gray-500 text-sm">なし</p>}
                    </div>

                    <h2 className="font-black mb-2">聴き込み済み・60点以上（{data.listened.length}枚）</h2>
                    <div className="flex flex-col gap-2">
                        {data.listened.map((a) => (
                            <AlbumRow key={a.id} a={a} />
                        ))}
                        {data.listened.length === 0 && <p className="text-gray-500 text-sm">なし</p>}
                    </div>
                </>
            )}
        </main>
    );
}
