'use client';
import { useEffect, useRef, useState } from 'react';

const PLAYLISTS = [
  { name: 'PickTank', id: '6rLNo5wRAXwDSzyGwQQRsB' },
  { name: 'CatchTank', id: '5Cnz7cbqCvN9uvB48wZKr6' },
  { name: 'DailyBlend', id: '3froBa03Iq2n9QrBfcTfgL' },
  { name: 'RecentNotRated', id: '6Vhjo1N45ciwBWorczP9e5' },
  { name: 'RecentFeatured', id: '38oF3oTWsjjL0nTENu7VbL' },
];

type Track = { id: string; name: string; artist: string; album?: string; image?: string };

export default function SidePanels() {
  const [pl, setPl] = useState(PLAYLISTS[0]);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [total, setTotal] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [tankState, setTankState] = useState<Record<string, string>>({});
  const [queueState, setQueueState] = useState<Record<string, string>>({});
  const prevPl = useRef('');
  const [queue, setQueue] = useState<Track[]>([]);
  const [current, setCurrent] = useState<Track | null>(null);

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const d = await (await fetch(`/api/album-tank?limit=100&playlist_id=${pl.id}`, { cache: 'no-store' })).json();
        if (alive) { setTotal(d.total || 0); setTracks((prev) => (prev.length > 100 && prevPl.current === pl.id ? prev : (d.tracks || []))); prevPl.current = pl.id; }
      } catch {}
    };
    void load();
    const iv = setInterval(load, 60000);
    return () => { alive = false; clearInterval(iv); };
  }, [pl]);

  const loadQueue = async () => {
    try {
      const d = await (await fetch('/api/player/queue', { cache: 'no-store' })).json();
      setQueue(d.queue || []); setCurrent(d.currently_playing || null);
    } catch {}
  };
  useEffect(() => {
    void loadQueue();
    const iv = setInterval(loadQueue, 15000);
    return () => clearInterval(iv);
  }, []);

  const loadMore = async () => {
    if (loadingMore || tracks.length >= total) return;
    setLoadingMore(true);
    try {
      const d = await (await fetch(`/api/album-tank?limit=100&offset=${tracks.length}&playlist_id=${pl.id}`, { cache: 'no-store' })).json();
      setTracks((prev) => [...prev, ...(d.tracks || [])]);
    } catch {}
    setLoadingMore(false);
  };

  const play = async (t: Track) => {
    await fetch('/api/player/play-track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: `spotify:track:${t.id}` }) }).catch(() => null);
  };

  const addToTank = async (t: Track) => {
    setTankState((m) => ({ ...m, [t.id]: '…' }));
    try {
      const res = await fetch('/api/album-tank', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track_ids: [t.id] }) });
      const d = await res.json().catch(() => null);
      setTankState((m) => ({ ...m, [t.id]: res.ok ? ((d?.total_added ?? 0) > 0 ? '✓ Tank' : 'Tank済み') : '失敗' }));
    } catch { setTankState((m) => ({ ...m, [t.id]: '失敗' })); }
  };
  const addToQueue = async (t: Track) => {
    setQueueState((m) => ({ ...m, [t.id]: '…' }));
    try {
      const res = await fetch('/api/player/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: `spotify:track:${t.id}` }) });
      const d = await res.json().catch(() => null);
      setQueueState((m) => ({ ...m, [t.id]: res.ok ? (d?.started ? '再生開始' : '✓') : '失敗' }));
      if (res.ok) { setTimeout(loadQueue, 800); setTimeout(() => setQueueState((m) => ({ ...m, [t.id]: '' })), 4000); }
    } catch { setQueueState((m) => ({ ...m, [t.id]: '失敗' })); }
  };
  const row = (t: Track, i: number, highlight = false, tankButton = false, queueButton = false) => (
    <button key={`${t.id}-${i}`} onClick={() => void play(t)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left glass-row ${highlight ? 'bg-[var(--md-surface)]' : ''}`}>
      {t.image ? <img src={t.image} alt="" className="h-9 w-9 shrink-0 rounded" /> : <span className="h-9 w-9 shrink-0 rounded bg-[var(--md-surface)]" />}
      <span className="min-w-0">
        <span className={`block truncate text-sm font-bold ${highlight ? 'text-[var(--md-led)]' : ''}`}>{t.name}</span>
        <span className="block truncate text-xs opacity-60">{t.artist}{t.album ? ` ・ ${t.album}` : ''}</span>
      </span>
      {queueButton && <span role="button" title="キューへ追加" onClick={(e) => { e.stopPropagation(); void addToQueue(t); }} className="ml-auto shrink-0 rounded-full glass-chip px-2 py-1 text-xs font-bold hover:bg-[color-mix(in_srgb,var(--md-led)_10%,var(--md-surface))]">{queueState[t.id] || '+Queue'}</span>}
      {tankButton && <span role="button" title="PickTankへ追加" onClick={(e) => { e.stopPropagation(); void addToTank(t); }} className="ml-auto shrink-0 rounded-full glass-chip px-2 py-1 text-xs font-bold hover:bg-[color-mix(in_srgb,var(--md-amber)_14%,transparent)]">{tankState[t.id] || '+Tank'}</span>}
    </button>
  );

  return (
    <div className="sticky top-2 hidden h-[calc(100vh-5rem)] min-w-0 flex-1 gap-3 xl:flex">
      <style>{`
        .glass-panel { background: color-mix(in srgb, var(--md-text) 3%, transparent); border: 1px solid color-mix(in srgb, var(--md-text) 10%, transparent) !important; box-shadow: none; }
        .glass-chip { background: color-mix(in srgb, var(--md-text) 5%, transparent); border: 1px solid color-mix(in srgb, var(--md-text) 12%, transparent); box-shadow: none; }
        .glass-chip:hover { background: color-mix(in srgb, var(--md-text) 9%, transparent); }
        .glass-row { border-bottom: 1px solid color-mix(in srgb, var(--md-text) 6%, transparent); } .glass-row:last-child { border-bottom: none; } .glass-row:hover { background: color-mix(in srgb, var(--md-text) 5%, transparent); }
      `}</style>
      <section className="flex min-w-0 flex-1 flex-col rounded-2xl glass-panel p-3">
        <div className="mb-2 flex flex-wrap gap-1.5">
          {PLAYLISTS.map((p) => (
            <button key={p.id} onClick={() => setPl(p)} className={`rounded-full px-2.5 py-1 text-xs font-bold ${pl.id === p.id ? 'bg-[color-mix(in_srgb,var(--md-amber)_14%,transparent)] text-[var(--md-text)]' : 'glass-chip'}`}>{p.name}</button>
          ))}
          <span className="ml-auto text-xs opacity-60">{total}曲</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1 custom-scrollbar" onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) void loadMore(); }}>
          {tracks.map((t, i) => row(t, i, false, pl.name !== 'PickTank' && pl.name !== 'CatchTank', true))}
          {tracks.length < total && <button onClick={() => void loadMore()} className="w-full rounded-lg glass-chip py-2 text-sm font-bold">{loadingMore ? '読み込み中…' : `もっと見る（${tracks.length}/${total}）`}</button>}
        </div>
      </section>
      <section className="flex w-72 shrink-0 flex-col rounded-2xl glass-panel p-3">
        <h2 className="mb-2 text-sm font-bold">次に再生</h2>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1 custom-scrollbar">
          {current && row(current, -1, true)}
          {queue.map((t, i) => row(t, i))}
          {!current && queue.length === 0 && <p className="text-sm opacity-60">キューは空だよ</p>}
        </div>
      </section>
    </div>
  );
}
