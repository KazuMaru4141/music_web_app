'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Award, Crown, Disc3, Inbox, Library, ListChecks, Play, Star, Trophy } from 'lucide-react';

const NAV_PILL_CLASS =
    'inline-flex shrink-0 items-center gap-1 px-2 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-xs font-bold whitespace-nowrap text-[#f5efe6] hover:bg-white/10 transition [&_svg]:h-3.5 [&_svg]:w-3.5 md:gap-1.5 md:px-3 md:text-sm md:[&_svg]:h-4 md:[&_svg]:w-4';

type AwardArtist = {
    rank: number;
    artist_id: string;
    name: string;
    image: string | null;
    composite: number;
    score_sum: number;
    album_count: number;
    plays: number;
    rate4: number;
    rate5: number;
    rate6: number;
    legend_tracks: number;
    rated_tracks: number;
    best_album: { title: string; score: number | null } | null;
};

type AwardPeriod = {
    period: number;
    label: string;
    artists: AwardArtist[];
};

function Chip({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
    return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/5 border border-white/15 text-[10px] font-bold text-[#f5efe6]/90">
            {icon}
            {children}
        </span>
    );
}

function ArtistRow({ a }: { a: AwardArtist }) {
    const isTop = a.rank === 1;
    return (
        <div
            className={`flex gap-3 p-3 rounded-2xl border ${
                isTop
                    ? 'bg-[#f5efe6]/10 border-[#f5efe6]/40'
                    : 'bg-white/[0.03] border-white/10'
            }`}
        >
            <div
                className={`shrink-0 w-8 text-center font-black ${
                    isTop ? 'text-yellow-400 text-2xl' : 'text-[#f5efe6]/60 text-lg'
                }`}
            >
                {a.rank}
            </div>
            {a.image ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                    src={a.image}
                    alt={a.name}
                    className={`shrink-0 rounded-full object-cover ${isTop ? 'w-16 h-16' : 'w-12 h-12'}`}
                />
            ) : (
                <div
                    className={`shrink-0 rounded-full bg-white/10 flex items-center justify-center font-black text-[#f5efe6]/70 ${
                        isTop ? 'w-16 h-16 text-2xl' : 'w-12 h-12 text-lg'
                    }`}
                >
                    {a.name.charAt(0)}
                </div>
            )}
            <div className="min-w-0 flex-1">
                <div className="flex items-baseline justify-between gap-2">
                    <Link
                        href={`/artists/${a.artist_id}`}
                        className="font-black truncate hover:underline"
                    >
                        {isTop && <Trophy size={14} className="inline mr-1 text-yellow-400" />}
                        {a.name}
                    </Link>
                    <span className={`shrink-0 font-black ${isTop ? 'text-2xl text-yellow-400' : 'text-lg'}`}>
                        {a.composite.toFixed(1)}
                    </span>
                </div>
                <div className="flex flex-wrap gap-1 mt-1.5">
                    <Chip icon={<Star size={10} />}>合計 {a.score_sum.toFixed(1)}点</Chip>
                    <Chip icon={<Play size={10} />}>{a.plays.toLocaleString()}回</Chip>
                    <Chip icon={<Star size={10} />}>★4以上 {a.rate4.toFixed(1)}%</Chip>
                    <Chip icon={<Star size={10} />}>★5 {a.rate5.toFixed(1)}%</Chip>
                    {a.legend_tracks > 0 && (
                        <Chip icon={<Crown size={10} />}>伝説 {a.legend_tracks}曲</Chip>
                    )}
                    <Chip icon={<Disc3 size={10} />}>{a.album_count}枚</Chip>
                </div>
                {a.best_album && (
                    <p className="text-[11px] text-[#f5efe6]/60 mt-1.5 truncate">
                        代表作：{a.best_album.title}
                        {a.best_album.score != null && `（★${a.best_album.score}）`}
                    </p>
                )}
            </div>
        </div>
    );
}

export default function AwardsPage() {
    const router = useRouter();
    const [periods, setPeriods] = useState<AwardPeriod[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        (async () => {
            try {
                const res = await fetch('/api/awards', { cache: 'no-store' });
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'failed');
                setPeriods(data.periods || []);
            } catch (e: any) {
                setError(e?.message || '読み込みに失敗しました');
            }
        })();
    }, []);

    return (
        <main className="min-h-screen bg-[#171310] text-white p-3 md:p-8">
            <div className="mb-3">
                <button
                    onClick={() => {
                        if (typeof window !== 'undefined' && window.history.length > 1) router.back();
                        else router.push('/');
                    }}
                    className={NAV_PILL_CLASS}
                    title="前の画面に戻る"
                >
                    <ArrowLeft size={16} />
                    <span>戻る</span>
                </button>
            </div>
            <nav className="flex flex-nowrap justify-between gap-1.5 mb-4 overflow-x-auto md:justify-end md:gap-2">
                <Link href="/new-releases" className={NAV_PILL_CLASS} title="新譜インボックス">
                    <Inbox size={16} />
                    <span>新譜</span>
                </Link>
                <Link href="/best" className={NAV_PILL_CLASS} title="年間ベスト候補">
                    <Trophy size={16} />
                    <span>ベスト</span>
                </Link>
                <Link href="/awards" className={NAV_PILL_CLASS} title="ベストアーティスト賞">
                    <Award size={16} />
                    <span>アワード</span>
                </Link>
                <Link href="/library" className={NAV_PILL_CLASS} title="Library / レポート">
                    <Library size={16} />
                    <span>レポート</span>
                </Link>
                <Link href="/checklist" className={NAV_PILL_CLASS} title="金曜新譜チェックリスト">
                    <ListChecks size={16} />
                    <span>チェックリスト</span>
                </Link>
            </nav>

            <header className="mb-5">
                <h1 className="text-xl md:text-2xl font-black flex items-center gap-2">
                    <Award className="text-yellow-400" />
                    ベストアーティスト賞
                </h1>
                <p className="text-xs text-[#f5efe6]/60 mt-1">
                    対象はスコア60点以上のアルバム。総合点 = 合計スコア × 0.5 ＋ ★加重率 × 0.3 ＋ 再生回数 × 0.2（★加重率は★4を1点・★5を2点・★6（伝説）を3点として計算。スコアと再生は年代内の最大値で正規化）
                </p>
            </header>

            {!periods && !error && (
                <p className="text-sm text-[#f5efe6]/60">集計中…（全期間の集計は少し時間がかかります）</p>
            )}
            {error && <p className="text-sm text-red-300">エラー：{error}</p>}

            {periods?.map((p) => (
                <section key={p.period} className="mb-8">
                    <h2 className="text-lg font-black mb-2 flex items-center gap-2">
                        <Trophy size={16} className="text-yellow-400" />
                        {p.label}
                    </h2>
                    <div className="flex flex-col gap-2">
                        {p.artists.map((a) => (
                            <ArtistRow key={a.artist_id} a={a} />
                        ))}
                        {p.artists.length === 0 && (
                            <p className="text-sm text-[#f5efe6]/50">対象アーティストがいません</p>
                        )}
                    </div>
                </section>
            ))}
        </main>
    );
}
