'use client';
import { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import AlbumTankButton from '@/components/AlbumTankButton';

const FAVORITES = [
    { id: 57424, name: 'The Militia Group' },
    { id: 39166, name: 'Drive-Thru Records' },
    { id: 12328, name: 'Tooth & Nail Records' },
];
const DECADES = [0, 1990, 2000, 2010, 2020];

type Rel = { discogs_id: number; artist: string; title: string; year: number | null;
    spotify_id: string | null; image: string | null; url: string | null; score: number | null };

export default function LabelTab() {
    const [labelId, setLabelId] = useState(FAVORITES[0].id);
    const [decade, setDecade] = useState(2000);
    const [unheardOnly, setUnheardOnly] = useState(false);
    const [spotifyOnly, setSpotifyOnly] = useState(true);
    const [rows, setRows] = useState<Rel[]>([]);
    const [total, setTotal] = useState(0);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [moreLoading, setMoreLoading] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setLoading(true); setError('');
        fetch(`/api/label-dig?label_id=${labelId}&decade=${decade}`)
            .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'failed'); return d; })
            .then((d) => { if (!cancelled) { setRows(d.releases || []); setTotal(d.total || 0); } })
            .catch((e) => { if (!cancelled) setError(e.message); })
            .finally(() => { if (!cancelled) setLoading(false); });
        return () => { cancelled = true; };
    }, [labelId, decade]);

    const shown = rows.filter((r) =>
        (!unheardOnly || !(r.score !== null && r.score >= 60)) &&
        (!spotifyOnly || r.spotify_id));

    return (
        <div>
            <div className="flex flex-wrap gap-1.5 mb-3">
                {FAVORITES.map((f) => (
                    <button key={f.id} onClick={() => setLabelId(f.id)}
                        className={`px-3 py-1.5 rounded-full text-xs font-bold border-2 ${labelId === f.id ? 'bg-white/10 text-white/95 border-white/50' : 'border-white/10 bg-white/[0.04] text-white/55'}`}>
                        {f.name}
                    </button>
                ))}
            </div>
            <div className="space-y-2 mb-4">
                <div className="flex flex-wrap items-center gap-1.5">
                {DECADES.map((d) => (
                    <button key={d} onClick={() => setDecade(d)}
                        className={`px-2.5 py-1 rounded-full text-xs border ${decade === d ? 'bg-white/10 text-white/95 border-white/50' : 'border-white/10 bg-white/[0.04] text-white/55'}`}>
                        {d === 0 ? '全年代' : `${d}s`}
                    </button>
                ))}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                <button onClick={() => setUnheardOnly(!unheardOnly)} className={`rounded-full border px-2.5 py-1 text-[11px] transition ${unheardOnly ? 'border-white/50 bg-white/10 text-white/95' : 'border-white/10 bg-white/[0.04] text-white/55 hover:text-white/80'}`}>未聴のみ</button>
                <button onClick={() => setSpotifyOnly(!spotifyOnly)} className={`rounded-full border px-2.5 py-1 text-[11px] transition ${spotifyOnly ? 'border-white/50 bg-white/10 text-white/95' : 'border-white/10 bg-white/[0.04] text-white/55 hover:text-white/80'}`}>Spotifyで聴ける盤のみ</button>
                </div>
            </div>
            {loading && <div className="flex items-center gap-2 text-gray-300 text-sm"><Loader2 size={16} className="animate-spin" /> Discogsから掘ってるよ…</div>}
            {error && <p className="text-sm text-red-300">{error}</p>}
            {!loading && !error && <p className="text-xs text-gray-400 mb-2">{total}枚中 {shown.length}枚表示（年代順）</p>}
            <div>
                {shown.map((r) => {
                    const listened = r.score !== null && r.score >= 60;
                    return (
                        <div key={r.discogs_id} className={`flex items-center gap-3 py-2.5 border-b border-white/[0.06] last:border-b-0 ${listened ? 'opacity-50' : ''}`}>
                            {r.image ? <img src={r.image} alt="" className="shrink-0 w-11 h-11 rounded-md border border-white/15 object-cover" />
                                : <div className="shrink-0 w-11 h-11 rounded-md border border-white/15 bg-white/10" />}
                            <div className="min-w-0 flex-1">
                                {r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="font-bold truncate block hover:underline">{r.title}</a>
                                    : <span className="font-bold truncate block">{r.title}</span>}
                                <div className="text-sm text-gray-300 truncate">{r.artist}{r.year ? ` ・ ${r.year}` : ''}
                                    {listened && <span className="ml-2 text-xs">★{r.score}</span>}
                                    {!r.spotify_id && <span className="ml-2 text-xs text-gray-500">Spotifyなし</span>}
                                </div>
                            </div>
                            {r.spotify_id && (
                                <AlbumTankButton albumId={r.spotify_id}
                                    className="shrink-0 min-w-8 min-h-8 flex items-center justify-center text-white/45 hover:text-white/85 active:scale-90 transition" />
                            )}
                        </div>
                    );
                })}
            </div>
            {rows.length < total && (
                <button disabled={moreLoading} onClick={async () => {
                    setMoreLoading(true);
                    try {
                        const r = await fetch(`/api/label-dig?label_id=${labelId}&decade=${decade}&offset=${rows.length}`);
                        const d = await r.json();
                        if (!r.ok) throw new Error(d.error || 'failed');
                        setRows((prev) => [...prev, ...(d.releases || [])]);
                    } catch (e: any) { setError(e.message); }
                    setMoreLoading(false);
                }} className="mt-3 px-4 py-2 rounded-full border border-white/10 bg-white/[0.04] text-white/70 text-xs font-bold">
                    {moreLoading ? '読み込み中…' : `もっと見る（${rows.length}/${total}）`}
                </button>
            )}
        </div>
    );
}
