'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
    ArrowLeft, Crown, ExternalLink, Heart, Loader2, Play, User, Volume2, VolumeX,
} from 'lucide-react';
import ArtistTankButton from '@/components/ArtistTankButton';
import SimilarDigButton from '@/components/SimilarDigButton';
import AlbumTankButton from '@/components/AlbumTankButton';
import TrackTankButton from '@/components/TrackTankButton';
import BestRankBadge from '@/components/BestRankBadge';

// Artist page: Spotify profile + own ratings / play data.
// Data comes from GET /api/artist-page?id=... in one response.

type SortMode = 'new' | 'old' | 'score';
type GroupFilter = 'all' | 'album' | 'single' | 'compilation';

const GROUP_LABELS: Record<string, string> = {
    album: 'アルバム',
    single: 'シングル・EP',
    compilation: 'コンピ',
    appears_on: '参加作品',
};

function Stars({ rating }: { rating: number }) {
    return (
        <span className="flex items-center space-x-0.5 shrink-0">
            {[1, 2, 3, 4, 5].map((s) => (
                <span key={s} className={`text-[10px] ${rating >= s ? 'text-yellow-400' : 'text-gray-600'}`}>★</span>
            ))}
            {rating >= 6 && <Crown size={11} className="text-amber-400 shrink-0" />}
        </span>
    );
}

export default function ArtistPage() {
    const params = useParams();
    const router = useRouter();
    const artistId = params?.id as string;

    const [data, setData] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [muted, setMuted] = useState(false);
    const [backHref, setBackHref] = useState('/');
    useEffect(() => { if (new URLSearchParams(window.location.search).get('from') === 'ipod') setBackHref('/ipod'); }, []);
    const [muteBusy, setMuteBusy] = useState(false);
    const [sort, setSort] = useState<SortMode>('new');
    const [group, setGroup] = useState<GroupFilter>('all');
    const [bioOpen, setBioOpen] = useState(false);
    const [playingId, setPlayingId] = useState<string | null>(null);
    const [openingId, setOpeningId] = useState<string | null>(null);
    const [toast, setToast] = useState<string | null>(null);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 2500);
        return () => clearTimeout(t);
    }, [toast]);

    useEffect(() => {
        if (!artistId) return;
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch(`/api/artist-page?id=${encodeURIComponent(artistId)}`);
                if (!res.ok) {
                    const d = await res.json().catch(() => ({}));
                    throw new Error(d.error || 'Failed to load');
                }
                const d = await res.json();
                if (cancelled) return;
                setData(d);
                setMuted(!!d.muted);
            } catch (e: any) {
                if (!cancelled) setError(e.message || '読み込みに失敗しました');
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [artistId]);

    const toggleMute = async () => {
        if (muteBusy || !data) return;
        setMuteBusy(true);
        const next = !muted;
        try {
            const res = await fetch('/api/mute-artist', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ artist_id: artistId, artist_name: data.artist.name, muted: next }),
            });
            if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.error || 'Failed');
            }
            setMuted(next);
            setToast(next ? 'このアーティストをミュートしました' : 'ミュートを解除しました');
        } catch (e: any) {
            alert(`ミュート切替に失敗しました: ${e.message}`);
        } finally {
            setMuteBusy(false);
        }
    };

    const playTrack = async (t: any) => {
        if (playingId) return;
        setPlayingId(t.id);
        try {
            const res = await fetch('/api/player/play-track', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uri: t.uri }),
            });
            if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.error || 'Playback failed');
            }
            setToast(`▶ ${t.name}`);
        } catch (e: any) {
            alert(`再生できませんでした: ${e.message}`);
        } finally {
            setTimeout(() => setPlayingId(null), 800);
        }
    };

    const openAlbum = async (a: any) => {
        if (openingId) return;
        setOpeningId(a.id);
        try {
            const res = await fetch('/api/player/control', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'play_context', context_uri: `spotify:album:${a.id}` }),
            });
            if (!res.ok) {
                const d = await res.json().catch(() => ({}));
                throw new Error(d.error || 'Playback failed');
            }
            router.push(backHref);
        } catch (e: any) {
            alert(`再生できませんでした: ${e.message}`);
            setOpeningId(null);
        }
    };

    const discography = useMemo(() => {
        const all: any[] = data?.discography || [];
        const filtered = group === 'all' ? all : all.filter((a) => a.group === group);
        const sorted = [...filtered];
        if (sort === 'new') sorted.sort((x, y) => (y.release_date || '').localeCompare(x.release_date || ''));
        if (sort === 'old') sorted.sort((x, y) => (x.release_date || '').localeCompare(y.release_date || ''));
        if (sort === 'score') sorted.sort((x, y) => (y.score ?? -1) - (x.score ?? -1));
        return sorted;
    }, [data, group, sort]);

    if (loading) {
        return (
            <main className="min-h-screen bg-[#171310] text-white p-4">
                <div className="max-w-3xl mx-auto" aria-label="loading">
                    <style>{`@keyframes ar-slide{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}`}</style>
                    <div className="flex items-center gap-2 text-xs text-white/60 tracking-[0.06em]">
                        <Loader2 size={13} strokeWidth={1.5} className="animate-spin text-white/50" /> Loading Artist
                    </div>
                    <div className="mt-3 h-[2px] overflow-hidden rounded-full bg-white/[0.08]">
                        <div className="h-full w-1/3 rounded-full bg-amber-200/40" style={{ animation: 'ar-slide 1.6s ease-in-out infinite alternate' }} />
                    </div>
                    <div className="animate-pulse">
                        <div className="mt-4 h-48 rounded-2xl border border-white/[0.06] bg-white/[0.04]" />
                        <div className="mt-3 grid grid-cols-2 min-[560px]:grid-cols-4 border-y border-white/[0.06] divide-x divide-white/[0.06]">
                            {Array.from({ length: 4 }).map((_, i) => (
                                <div key={i} className="px-3 py-3 space-y-2">
                                    <span className="block h-2.5 w-1/2 rounded bg-white/[0.05]" />
                                    <span className="block h-5 w-2/3 rounded bg-white/[0.07]" />
                                </div>
                            ))}
                        </div>
                        <div className="mt-6">
                            {Array.from({ length: 5 }).map((_, i) => (
                                <div key={i} className="flex items-center gap-3 py-3 border-b border-white/[0.06]">
                                    <span className="h-3 w-4 rounded bg-white/[0.05]" />
                                    <span className="h-3.5 w-2/5 rounded bg-white/[0.06]" />
                                    <span className="ml-auto h-3 w-14 rounded bg-white/[0.04]" />
                                </div>
                            ))}
                        </div>
                    </div>
                </div>
            </main>
        );
    }

    if (error || !data) {
        return (
            <main className="min-h-screen bg-[#171310] text-white p-4">
                <div className="max-w-3xl mx-auto text-center py-16">
                    <p className="text-gray-400 mb-4">{error || 'アーティストが見つかりません'}</p>
                    <Link href={backHref} className="text-white/60 underline underline-offset-2">NowPlayingに戻る</Link>
                </div>
            </main>
        );
    }

    const { artist, stats, top_tracks, about, similar } = data;
    const lastPlayed = stats.last_played
        ? new Date(stats.last_played).toLocaleDateString('ja-JP', { year: 'numeric', month: 'numeric', day: 'numeric' })
        : '—';

    return (
        <main className="min-h-screen bg-[#171310] text-white pb-10">
            {toast && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 bg-[#26201b] border border-white/15 text-white px-4 py-2 rounded-full shadow-lg z-50 text-sm max-w-[90vw] truncate">
                    {toast}
                </div>
            )}

            <div className="max-w-3xl mx-auto">
                {/* ===== Header ===== */}
                <div className="relative overflow-hidden">
                    {artist.image && (
                        <Image src={artist.image} alt={artist.name} fill className="object-cover object-top opacity-60" priority />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-b from-black/40 via-[#171310]/55 to-[#171310]" />
                    <div className="relative px-4 pt-4 pb-6">
                        <Link href={backHref} className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border border-white/[0.12] bg-[#171310]/60 text-xs text-white/70 hover:bg-white/[0.08] transition">
                            <ArrowLeft size={12} />
                            <span>Back</span>
                        </Link>
                        <div className="mt-10 min-[560px]:mt-16">
                            <h1 className="text-3xl min-[560px]:text-5xl font-black tracking-tight drop-shadow-lg">{artist.name}</h1>
                            <div className="flex flex-wrap items-center gap-1.5 mt-3">
                                <span className="px-2 py-0.5 bg-white/[0.05] text-white/70 text-[11px] rounded-full border border-white/[0.12] tabular-nums">
                                    フォロワー {artist.followers.toLocaleString('ja-JP')}
                                </span>
                                {(artist.genres || []).slice(0, 4).map((g: string) => (
                                    <span key={g} className="px-2 py-0.5 bg-white/[0.05] text-white/70 text-[11px] rounded-full border border-white/[0.12] tabular-nums capitalize">
                                        {g}
                                    </span>
                                ))}
                            </div>

                            {/* Action buttons */}
                            <div className="flex flex-wrap items-center gap-1.5 mt-4">
                                <a
                                    href={artist.spotify_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    title="Spotifyで開く"
                                    aria-label="Spotifyで開く"
                                    className="flex h-8 items-center space-x-1.5 px-2.5 rounded-full bg-white/[0.05] border border-white/[0.12] text-xs text-white/80 hover:bg-white/[0.09] transition"
                                >
                                    <ExternalLink size={13} />
                                    <span>Spotify</span>
                                </a>
                                <button
                                    onClick={toggleMute}
                                    disabled={muteBusy}
                                    className={`flex h-8 items-center space-x-1.5 px-2.5 rounded-full border text-xs transition disabled:opacity-50 ${muted
                                        ? 'acc-active'
                                        : 'bg-white/[0.05] border-white/[0.12] text-white/80 hover:bg-white/[0.09]'
                                        }`}
                                >
                                    {muteBusy ? <Loader2 size={13} className="animate-spin" /> : muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                                    <span>{muted ? 'ミュート中' : 'ミュート'}</span>
                                </button>
                                <SimilarDigButton artistId={artist.id} artistName={artist.name} />
                                <ArtistTankButton
                                    artistId={artist.id}
                                    className="flex items-center justify-center w-8 h-8 rounded-full border bg-white/[0.05] text-white/60 border-white/[0.12] hover:text-white touch-manipulation active:scale-90 transition shrink-0"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                <div className="px-4">
                    {/* ===== Own stats ===== */}
                    <div className="grid grid-cols-2 min-[560px]:grid-cols-4 mt-2 border-y border-white/[0.06] divide-x divide-white/[0.06] tabular-nums">
                        <div className="px-3 py-2.5">
                            <p className="text-[10px] text-gray-400 uppercase tracking-wider">総再生回数</p>
                            <p className="text-xl font-bold mt-1">{stats.total_plays.toLocaleString('ja-JP')}</p>
                        </div>
                        <div className="px-3 py-2.5">
                            <p className="text-[10px] text-gray-400 uppercase tracking-wider">評価済みアルバム</p>
                            <p className="text-xl font-bold mt-1">
                                {stats.rated_albums}<span className="text-sm text-gray-400"> / {stats.total_albums}</span>
                            </p>
                            {stats.avg_score !== null && (
                                <p className="text-[11px] text-gray-400">平均 ★ {stats.avg_score}</p>
                            )}
                        </div>
                        <div className="px-3 py-2.5">
                            <p className="text-[10px] text-gray-400 uppercase tracking-wider">ハート</p>
                            <p className="text-xl font-bold mt-1 flex items-center space-x-1">
                                <Heart size={15} strokeWidth={1.5} className="text-rose-200/70" />
                                <span>{stats.hearts}</span>
                            </p>
                        </div>
                        <div className="px-3 py-2.5">
                            <p className="text-[10px] text-gray-400 uppercase tracking-wider">最終再生日</p>
                            <p className="text-xl font-bold mt-1">{lastPlayed}</p>
                        </div>
                    </div>

                    {/* ===== Top tracks ===== */}
                    {top_tracks && top_tracks.length > 0 && (
                        <section className="mt-8">
                            <h2 className="text-sm font-bold tracking-[0.04em] text-white/90 mb-2">Top Tracks</h2>
                            <div>
                                {top_tracks.map((t: any, i: number) => (
                                    <div key={t.id} className="flex items-center justify-between py-2 border-b border-white/[0.06] last:border-b-0 hover:bg-white/[0.03] transition">
                                        <button onClick={() => playTrack(t)} className="flex items-center space-x-2 truncate mr-2 text-left flex-1 min-w-0">
                                            <span className={`text-xs tabular-nums w-5 shrink-0 text-center ${i === 0 ? 'text-amber-200/90 font-semibold' : i < 3 ? 'text-white/90 font-semibold' : 'text-white/40'}`}>{i + 1}</span>
                                            <span className="min-w-0">
                                                <span className="text-sm text-gray-200 truncate flex items-center space-x-1.5">
                                                    {playingId === t.id
                                                        ? <Loader2 size={12} className="animate-spin shrink-0" />
                                                        : <Play size={12} className="text-white/45 shrink-0" />}
                                                    <span className="truncate">{t.name}</span>
                                                </span>
                                                <span className="text-[10px] text-gray-500 truncate block">{t.album_name}</span>
                                            </span>
                                        </button>
                                        <div className="flex items-center space-x-2 shrink-0">
                                            <Stars rating={t.rating || 0} />
                                            <TrackTankButton
                                                trackId={t.id}
                                                className="flex items-center justify-center w-7 h-7 rounded-full bg-white/5 border border-white/10 text-gray-300 hover:text-white touch-manipulation active:scale-90 transition"
                                            />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}

                    {/* ===== Discography ===== */}
                    {data.discography && data.discography.length > 0 && (
                        <section className="mt-8">
                            <h2 className="text-sm font-bold tracking-[0.04em] text-white/90 mb-2">Discography</h2>
                            <div className="flex flex-wrap items-center gap-1.5 mb-3">
                                {(['all', 'album', 'single', 'compilation'] as GroupFilter[]).map((g) => (
                                    <button
                                        key={g}
                                        onClick={() => setGroup(g)}
                                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-full border transition ${group === g
                                            ? 'bg-white/10 border-white/45 text-white/95'
                                            : 'bg-white/[0.03] border-white/10 text-white/45 hover:text-white/75'
                                            }`}
                                    >
                                        {g === 'all' ? 'すべて' : GROUP_LABELS[g]}
                                    </button>
                                ))}
                                <span className="w-2" />
                                {([
                                    ['new', '発売日・新しい順'],
                                    ['old', '発売日・古い順'],
                                    ['score', 'スコア順'],
                                ] as [SortMode, string][]).map(([s, label]) => (
                                    <button
                                        key={s}
                                        onClick={() => setSort(s)}
                                        className={`px-2.5 py-1 text-[11px] font-semibold rounded-full border transition ${sort === s
                                            ? 'bg-white/10 border-white/45 text-white/95'
                                            : 'bg-white/[0.03] border-white/10 text-white/45 hover:text-white/75'
                                            }`}
                                    >
                                        {label}
                                    </button>
                                ))}
                            </div>

                            <div className="grid grid-cols-3 min-[560px]:grid-cols-4 gap-3">
                                {discography.map((a: any) => (
                                    <div key={a.id} onClick={() => openAlbum(a)} className="text-left group min-w-0 cursor-pointer">
                                        <div className="relative aspect-square rounded-lg overflow-hidden border border-white/10 bg-white/[0.05]">
                                            {a.image && (
                                                // eslint-disable-next-line @next/next/no-img-element
                                                <img src={a.image} alt={a.name} className="w-full h-full object-cover group-hover:scale-105 transition" loading="lazy" />
                                            )}
                                            {openingId === a.id && (
                                                <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                                                    <Loader2 size={20} className="animate-spin text-white" />
                                                </div>
                                            )}
                                            {a.is_featured && (
                                                <span className="absolute top-1 right-1 text-rose-200/80 drop-shadow">
                                                    <Heart size={14} fill="currentColor" />
                                                </span>
                                            )}
                                            {a.group === 'album' && (
                                                <span
                                                    className="absolute bottom-1 right-1"
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    <AlbumTankButton
                                                        albumId={a.id}
                                                        className="flex items-center justify-center w-7 h-7 rounded-full bg-[#171310]/80 border border-white/20 text-white/80 touch-manipulation active:scale-90 transition"
                                                    />
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[11px] text-gray-200 truncate mt-1" title={a.name}>{a.name}</p>
                                        <p className="text-[10px] text-white/45 truncate tabular-nums">
                                            {(a.release_date || '').slice(0, 4)} · {GROUP_LABELS[a.group] || a.group}
                                            {a.plays > 0 ? ` · ${a.plays}` : ''}
                                        </p>
                                        <div className="flex flex-wrap items-center gap-1 mt-0.5">
                                            {typeof a.score === 'number' && (
                                                <span className="text-[10px] text-amber-200/80 tabular-nums">
                                                    ★ {Number(a.score).toFixed(2)}
                                                </span>
                                            )}
                                            <BestRankBadge albumId={a.id} releaseDate={a.release_date} albumScore={a.score ?? undefined} />
                                        </div>
                                    </div>
                                ))}
                            </div>
                            {discography.length === 0 && (
                                <p className="text-xs text-gray-500">この種別の作品はありません</p>
                            )}
                        </section>
                    )}

                    {/* ===== About (Last.fm) ===== */}
                    {about && (about.summary || (about.tags && about.tags.length > 0)) && (
                        <section className="mt-8">
                            <h2 className="text-sm font-bold tracking-[0.04em] text-white/90 mb-2">About</h2>
                            {about.tags && about.tags.length > 0 && (
                                <div className="flex flex-wrap gap-1.5 mb-2">
                                    {about.tags.slice(0, 8).map((tag: string) => (
                                        <span key={tag} className="px-2 py-0.5 bg-white/[0.03] text-white/60 text-[11px] rounded-full border border-white/10 capitalize">
                                            {tag}
                                        </span>
                                    ))}
                                </div>
                            )}
                            {about.summary && (
                                <>
                                    <p className={`text-xs leading-relaxed text-gray-400 ${bioOpen ? '' : 'line-clamp-3'}`}>
                                        {about.summary}
                                    </p>
                                    <button onClick={() => setBioOpen(!bioOpen)} className="text-[11px] text-white/55 underline underline-offset-2 mt-1">
                                        {bioOpen ? '閉じる' : '続きを読む'}
                                    </button>
                                </>
                            )}
                            <p className="text-[10px] text-gray-600 mt-2">出典: Last.fm</p>
                        </section>
                    )}

                    {/* ===== Similar artists (Last.fm) ===== */}
                    {similar && similar.length > 0 && (
                        <section className="mt-8">
                            <h2 className="text-sm font-bold tracking-[0.04em] text-white/90 mb-2">Similar Artists</h2>
                            <div className="grid grid-cols-4 min-[560px]:grid-cols-6 gap-3">
                                {similar.map((s: any) => {
                                    const inner = (
                                        <>
                                            <div className="relative aspect-square rounded-full overflow-hidden bg-white/[0.04] border border-white/15">
                                                {s.image ? (
                                                    // eslint-disable-next-line @next/next/no-img-element
                                                    <img src={s.image} alt={s.name} className="w-full h-full object-cover" loading="lazy" />
                                                ) : (
                                                    <div className="w-full h-full flex items-center justify-center text-sm font-bold text-white/50">
                                                        {s.name.slice(0, 2)}
                                                    </div>
                                                )}
                                            </div>
                                            <p className="text-[10px] text-gray-300 truncate mt-1 text-center" title={s.name}>{s.name}</p>
                                        </>
                                    );
                                    return s.id ? (
                                        <Link key={s.name} href={`/artists/${s.id}`} className="min-w-0 hover:opacity-80 transition">
                                            {inner}
                                        </Link>
                                    ) : (
                                        <div key={s.name} className="min-w-0 opacity-70">{inner}</div>
                                    );
                                })}
                            </div>
                            <p className="text-[10px] text-gray-600 mt-2">出典: Last.fm</p>
                        </section>
                    )}
                </div>
            </div>
        </main>
    );
}
