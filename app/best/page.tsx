'use client';

import { useState, useEffect } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Trophy, ArrowLeft, Loader2, Download } from 'lucide-react';
import SimilarDigButton from '@/components/SimilarDigButton';
import ThemeToggle from '@/components/ThemeToggle';

// Annual-best candidates page.
// Lists albums scored 60+ released in the eligibility window
// (Dec of year-1 .. Nov of year), ordered by score.
// Tap a row -> start playing that album and return to NowPlaying.
export default function BestPage() {
    const router = useRouter();
    const currentYear = new Date().getFullYear();
    const [year, setYear] = useState(currentYear);
    const [albums, setAlbums] = useState<any[]>([]);
    const [range, setRange] = useState<{ from: string; to: string } | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [openingId, setOpeningId] = useState<string | null>(null);

    // Earliest selectable year. The DB has 60+ albums back to 1967,
    // so the selector goes down to 1960 (years without candidates
    // simply show the empty state).
    const FIRST_YEAR = 1960;
    const years = Array.from({ length: currentYear - FIRST_YEAR + 1 }, (_, i) => currentYear - i);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        setError('');
        fetch(`/api/best?year=${year}`)
            .then(async (res) => {
                const data = await res.json();
                if (!res.ok) throw new Error(data.error || 'Failed to load');
                return data;
            })
            .then((data) => {
                if (cancelled) return;
                setAlbums(data.albums || []);
                setRange({ from: data.from, to: data.to });
            })
            .catch((e) => {
                if (!cancelled) setError(e.message || 'Failed to load');
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [year]);

    // Build the note-ready Markdown (no scores, with Spotify links)
    // and download it as a file.
    const downloadMarkdown = () => {
        if (albums.length === 0) return;
        const line = (a: any) => `[${a.artist}『${a.name}』](${a.url})`;
        const out: string[] = [];
        out.push(`# ${year}年 ベストアルバム`);
        out.push('');
        if (range) out.push(`対象期間: ${range.from} 〜 ${range.to}`);
        out.push('');
        out.push('## Top 10');
        out.push('');
        albums.slice(0, 10).forEach((a, i) => out.push(`${i + 1}. ${line(a)}`));
        out.push('');

        // Genre shelves from the DB genre (first genre wins,
        // albums without a genre go to the last shelf)
        const shelves = new Map<string, any[]>();
        albums.forEach((a) => {
            const g = a.genre ? String(a.genre).split(',')[0].trim() : '';
            const key = g || 'その他';
            if (!shelves.has(key)) shelves.set(key, []);
            shelves.get(key)!.push(a);
        });
        const shelfNames = [...shelves.keys()].sort((x, y) =>
            x === 'その他' ? 1 : y === 'その他' ? -1 : shelves.get(y)!.length - shelves.get(x)!.length);
        out.push('## ジャンル別');
        out.push('');
        shelfNames.forEach((name) => {
            out.push(`### ${name}`);
            out.push('');
            shelves.get(name)!.forEach((a) => out.push(`- ${line(a)}`));
            out.push('');
        });

        out.push('## 全リスト');
        out.push('');
        albums.forEach((a, i) => out.push(`${i + 1}. ${line(a)}`));
        out.push('');

        const blob = new Blob([out.join('\n')], { type: 'text/markdown;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const aEl = document.createElement('a');
        aEl.href = url;
        aEl.download = `best-albums-${year}.md`;
        aEl.click();
        URL.revokeObjectURL(url);
    };

    const openAlbum = async (album: any) => {
        if (openingId) return;
        setOpeningId(album.id);
        try {
            const res = await fetch('/api/player/control', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'play_context', context_uri: `spotify:album:${album.id}` }),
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

    return (
<main className="min-h-screen bg-[var(--md-bg)] text-[var(--md-text)] p-2 md:p-8">
            <div className="max-w-3xl mx-auto">
                <Link href="/" className="inline-flex items-center gap-1 px-2 py-1.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-xs text-[var(--md-text)] hover:bg-[var(--md-surface-strong)] transition">
                    <ArrowLeft size={14} strokeWidth={1.5} /> Back
                </Link>

                <div className="mt-3 flex items-center gap-2">
                    <h1 className="flex items-center gap-2 text-lg font-black tracking-[0.08em]">
                        <Trophy size={18} strokeWidth={1.5} />
                        AOTY
                    </h1>
                    <span className="flex-1" />
                    <ThemeToggle />
                    <select
                        value={year}
                        onChange={(e) => setYear(parseInt(e.target.value, 10))}
                        className="h-8 bg-[var(--md-surface-strong)] border border-[var(--md-border)] rounded-full px-2.5 text-xs text-[var(--md-text)] focus:outline-none shrink-0"
                    >
                        {years.map((y) => (
                            <option key={y} value={y} className="bg-[var(--md-surface)]">{y}年</option>
                        ))}
                    </select>
                    <button
                        onClick={downloadMarkdown}
                        disabled={albums.length === 0}
                        className="flex h-8 items-center gap-1 px-2.5 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)] text-xs text-[var(--md-text)] whitespace-nowrap shrink-0 hover:bg-[var(--md-surface-strong)] transition disabled:opacity-40"
                        title="note用Markdownをダウンロード"
                    >
                        <Download size={13} strokeWidth={1.5} />
                        <span>note</span>
                    </button>
                </div>
                {range && (
                    <p className="mt-1 text-xs text-[var(--md-text-sub)] tabular-nums whitespace-nowrap">
                        {range.from.slice(0, 4)}/{range.from.slice(5, 7)}〜{range.to.slice(0, 4)}/{range.to.slice(5, 7)} · 60点以上{albums.length > 0 ? ` · ${albums.length}枚` : ''}
                    </p>
                )}

                {loading ? (
                    <div className="flex items-center justify-center py-16 text-[var(--md-text-sub)]">
                        <Loader2 size={20} className="animate-spin mr-2" />
                        <span className="text-sm">読み込み中…</span>
                    </div>
                ) : error ? (
                    <p className="mt-8 text-sm text-[var(--md-amber)]">読み込みに失敗しました: {error}</p>
                ) : albums.length === 0 ? (
                    <p className="mt-8 text-sm text-[var(--md-text-sub)]">この期間の候補はまだありません。</p>
                ) : (
                    <div className="mt-3">
                        {albums.map((a, i) => (
                            <button
                                key={a.id}
                                onClick={() => openAlbum(a)}
                                disabled={openingId !== null}
                                className="w-full flex items-center gap-3 py-2.5 border-b border-[var(--md-border)] last:border-b-0 hover:bg-[var(--md-surface-strong)] transition text-left disabled:opacity-60"
                            >
                                <span className={`w-5 text-center text-sm tabular-nums shrink-0 ${i === 0 ? 'text-[var(--md-amber)] font-semibold' : i < 3 ? 'text-[var(--md-text)] font-semibold' : 'text-[var(--md-text-sub)]'}`}>{i + 1}</span>
                                <span className="relative w-12 h-12 rounded-md overflow-hidden shrink-0 border border-[var(--md-border)]">
                                    {a.image ? (
                                        <Image src={a.image} alt={a.name} fill className="object-cover rounded-[4px]" />
                                    ) : null}
                                </span>
                                <span className="flex-1 min-w-0">
                                    <span className="block text-sm font-bold truncate">{a.name}</span>
                                    <span className="flex items-baseline gap-1 text-xs text-[var(--md-text-sub)]"><span className="min-w-0 truncate">{a.artist}</span>{a.release_date ? <span className="shrink-0 text-[11px] text-[var(--md-text-sub)] tabular-nums">· {a.release_date}</span> : null}</span>
                                </span>
                                <span className="flex items-center gap-1 shrink-0 text-sm font-semibold tabular-nums text-[var(--md-text)]">
                                    {Number(a.score).toFixed(2)}
                                </span>
                                <SimilarDigButton artistName={a.artist} variant="icon" />
                                {openingId === a.id && <Loader2 size={14} className="animate-spin shrink-0" />}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </main>
    );
}
