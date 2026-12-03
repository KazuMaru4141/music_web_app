'use client';

import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Inbox, ArrowLeft, Loader2, EyeOff, VolumeX, Plus, Check } from 'lucide-react';

// New Release Inbox.
// Lists albums/singles detected by the watcher (new_releases table,
// not dismissed), newest release first.
// Row tap -> play the album. Actions: add to AlbumTank, dismiss
// (with Undo), mute the artist (never show again).
export default function NewReleasesPage() {
    const router = useRouter();
    const [releases, setReleases] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [openingId, setOpeningId] = useState<string | null>(null);
    const [tankBusyId, setTankBusyId] = useState<string | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [bulkBusy, setBulkBusy] = useState(false);
    const [toast, setToast] = useState<{ message: string; undoAlbumId?: string } | null>(null);

    const todayJst = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Tokyo' });
    const isPreRelease = (r: any) =>
        typeof r.release_date === 'string' && r.release_date.length === 10 && r.release_date > todayJst;

    const load = useCallback(() => {
        setLoading(true);
        setError('');
        fetch('/api/new-releases')
            .then(async (res) => {
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to load');
                return data;
            })
            .then((data) => setReleases(data.releases || []))
            .catch((e) => setError(e.message || 'Failed to load'))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => { load(); }, [load]);

    useEffect(() => {
        if (!toast) return;
        const t = setTimeout(() => setToast(null), 6000);
        return () => clearTimeout(t);
    }, [toast]);

    const openAlbum = async (r: any) => {
        if (openingId) return;
        setOpeningId(r.id);
        try {
            const res = await fetch('/api/player/control', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'play_context', context_uri: `spotify:album:${r.id}` }),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(data.error || 'Playback failed');
            }
            router.push('/');
        } catch (e: any) {
            alert(`再生できませんでした: ${e.message}`);
            setOpeningId(null);
        }
    };

    const addToTank = async (ids: string[]) => {
        const res = await fetch('/api/album-tank', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ album_ids: ids }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'AlbumTank failed');
        return data;
    };

    const onTank = async (r: any) => {
        if (tankBusyId) return;
        setTankBusyId(r.id);
        try {
            const data = await addToTank([r.id]);
            const result = (data.results || [])[0];
            if (result?.status === 'added') {
                setReleases((prev) => prev.map((x) => (x.id === r.id ? { ...x, in_tank: true } : x)));
                setToast({ message: `AlbumTankに${result.added}曲追加しました` });
            } else {
                setToast({ message: result?.reason || '追加できる曲がありませんでした' });
            }
        } catch (e: any) {
            alert(`AlbumTankに追加できませんでした: ${e.message}`);
        } finally {
            setTankBusyId(null);
        }
    };

    const onBulkTank = async () => {
        if (bulkBusy || selected.size === 0) return;
        setBulkBusy(true);
        try {
            const data = await addToTank([...selected]);
            const addedIds = new Set(
                (data.results || []).filter((x: any) => x.status === 'added').map((x: any) => x.album_id)
            );
            setReleases((prev) => prev.map((x) => (addedIds.has(x.id) ? { ...x, in_tank: true } : x)));
            setSelected(new Set());
            setToast({ message: `AlbumTankに合計${data.total_added}曲追加しました` });
        } catch (e: any) {
            alert(`AlbumTankに追加できませんでした: ${e.message}`);
        } finally {
            setBulkBusy(false);
        }
    };

    const onDismiss = async (r: any) => {
        setReleases((prev) => prev.filter((x) => x.id !== r.id));
        setToast({ message: `「${r.name}」を消しました`, undoAlbumId: r.id });
        try {
            await fetch('/api/new-releases', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'dismiss', album_id: r.id }),
            });
        } catch {
            load();
        }
    };

    const onUndoDismiss = async () => {
        if (!toast?.undoAlbumId) return;
        const albumId = toast.undoAlbumId;
        setToast(null);
        await fetch('/api/new-releases', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'undo_dismiss', album_id: albumId }),
        }).catch(() => {});
        load();
    };

    const onMute = async (r: any) => {
        if (!confirm(`「${r.artist}」を今後表示しませんか？（監視からも外れます）`)) return;
        try {
            await fetch('/api/new-releases', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'mute_artist', artist_id: r.artist_id, artist_name: r.artist }),
            });
            setReleases((prev) => prev.filter((x) => x.artist_id !== r.artist_id));
            setToast({ message: `「${r.artist}」をミュートしました` });
        } catch (e: any) {
            alert(`ミュートできませんでした: ${e.message}`);
        }
    };

    const toggleSelected = (id: string) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id); else next.add(id);
            return next;
        });
    };

    const renderRow = (r: any) => (
        <div
            key={r.id}
            onClick={() => openAlbum(r)}
            className="w-full flex items-center gap-3 p-2 rounded-xl bg-white/[0.03] border border-white/10 hover:bg-white/[0.07] active:scale-[0.99] transition text-left cursor-pointer"
        >
            {r.type === 'album' && (
                <input
                    type="checkbox"
                    checked={selected.has(r.id)}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => toggleSelected(r.id)}
                    className="w-4 h-4 shrink-0 accent-emerald-500"
                    title="まとめてTankへ"
                />
            )}
            <span className="relative w-12 h-12 rounded-md overflow-hidden shrink-0 bg-[#f5efe6] p-[2px]">
                {r.image ? <Image src={r.image} alt={r.name} fill className="object-cover rounded-[4px]" /> : null}
            </span>
            <span className="flex-1 min-w-0">
                <span className="block text-sm font-bold truncate">{r.name}</span>
                <span className="block text-xs text-gray-400 truncate">{r.artist}</span>
            </span>
            {isPreRelease(r) && (
                <span className="px-2 py-0.5 rounded-full bg-amber-400 text-[#26221e] text-[11px] font-bold shrink-0">発売前</span>
            )}
            {r.in_tank && (
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[11px] font-bold shrink-0">Tank済み</span>
            )}
            <span className="text-[11px] text-gray-500 shrink-0">{r.release_date}</span>
            <span className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                {r.type === 'album' && !r.in_tank && (
                    <button
                        onClick={() => onTank(r)}
                        disabled={tankBusyId !== null}
                        className="p-1.5 rounded-full border border-white/20 hover:bg-white/10 transition disabled:opacity-40"
                        title="人気上位3曲をAlbumTankへ"
                    >
                        {tankBusyId === r.id ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                    </button>
                )}
                <button
                    onClick={() => onDismiss(r)}
                    className="p-1.5 rounded-full border border-white/20 hover:bg-white/10 transition"
                    title="興味なし"
                >
                    <EyeOff size={14} />
                </button>
                <button
                    onClick={() => onMute(r)}
                    className="p-1.5 rounded-full border border-white/20 hover:bg-white/10 transition"
                    title="このアーティストを今後出さない"
                >
                    <VolumeX size={14} />
                </button>
            </span>
            {openingId === r.id && <Loader2 size={14} className="animate-spin shrink-0" />}
        </div>
    );

    const albums = releases.filter((r) => r.type === 'album');
    const singles = releases.filter((r) => r.type !== 'album');

    return (
        <main className="min-h-screen bg-[#171310] text-[#f5efe6] p-4 min-[560px]:p-6 pb-28"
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
                        <Inbox size={22} />
                        新譜インボックス
                    </h1>
                    {selected.size > 0 && (
                        <button
                            onClick={onBulkTank}
                            disabled={bulkBusy}
                            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full border-2 border-[#f5efe6]/30 bg-white/5 text-sm font-bold hover:bg-white/10 transition disabled:opacity-40"
                        >
                            {bulkBusy ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                            <span>選択した{selected.size}枚をTankへ</span>
                        </button>
                    )}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                    監視が見つけた新譜 ／ 行タップで再生
                    {releases.length > 0 ? ` ／ ${releases.length}件` : ''}
                </p>

                {loading ? (
                    <div className="flex items-center justify-center py-16 text-gray-400">
                        <Loader2 size={20} className="animate-spin mr-2" />
                        <span className="text-sm">読み込み中…</span>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-red-300">読み込みに失敗しました: {error}</p>
                ) : releases.length === 0 ? (
                    <p className="mt-8 text-sm text-gray-500">インボックスは空です。</p>
                ) : (
                    <>
                        {albums.length > 0 && (
                            <>
                                <h2 className="mt-6 mb-2 text-sm font-bold text-gray-300">アルバム（{albums.length}）</h2>
                                <div className="space-y-1.5">{albums.map(renderRow)}</div>
                            </>
                        )}
                        {singles.length > 0 && (
                            <>
                                <h2 className="mt-8 mb-2 text-sm font-bold text-gray-300">シングル・EP（{singles.length}）</h2>
                                <div className="space-y-1.5">{singles.map(renderRow)}</div>
                            </>
                        )}
                    </>
                )}
            </div>

            {toast && (
                <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-3 px-4 py-2.5 rounded-full bg-[#26221e] border border-white/20 shadow-xl">
                    <span className="text-sm">{toast.message}</span>
                    {toast.undoAlbumId && (
                        <button onClick={onUndoDismiss} className="text-sm font-bold text-emerald-300 hover:text-emerald-200">
                            元に戻す
                        </button>
                    )}
                </div>
            )}
        </main>
    );
}
