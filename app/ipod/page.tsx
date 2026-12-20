'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type Item = { title: string; sub?: string; image?: string | null; id?: string };
type Screen = 'menu' | 'list' | 'cover' | 'now' | 'tracks' | 'rate';

const MENU = ['ベスト', '今日の1枚', 'Now Playing', 'キュー', 'プレイリスト', '設定'];

export default function IpodPage() {
  const [screen, setScreen] = useState<Screen>('now');
  const [menuIdx, setMenuIdx] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [idx, setIdx] = useState(0);
  const [title, setTitle] = useState('Now Playing');
  const [now, setNow] = useState<any>(null);
  const [stars, setStars] = useState(3);
  const [msg, setMsg] = useState('');
  const [dark, setDark] = useState(false);
  const [showMonth, setShowMonth] = useState(false);
  const [clickSound, setClickSound] = useState(true);
  const [dim, setDim] = useState(false);
  const [hold, setHold] = useState(false);
  const [battery, setBattery] = useState<{ level: number; charging: boolean } | null>(null);
  useEffect(() => {
    const nav: any = navigator;
    if (!nav.getBattery) return;
    let batt: any = null;
    const update = () => { if (batt) setBattery({ level: batt.level, charging: batt.charging }); };
    nav.getBattery().then((b: any) => { batt = b; update(); b.addEventListener('levelchange', update); b.addEventListener('chargingchange', update); }).catch(() => {});
    return () => { if (batt) { batt.removeEventListener('levelchange', update); batt.removeEventListener('chargingchange', update); } };
  }, []);
  const idleTimer = useRef<any>(null);
  const poke = () => { setDim(false); if (idleTimer.current) clearTimeout(idleTimer.current); idleTimer.current = setTimeout(() => setDim(true), 9000); };
  useEffect(() => { poke(); const onVis = () => { if (!document.hidden) { setDim(true); requestAnimationFrame(() => setTimeout(() => poke(), 50)); } }; document.addEventListener('visibilitychange', onVis); window.addEventListener('focus', onVis); return () => { if (idleTimer.current) clearTimeout(idleTimer.current); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); }; }, []);
  useEffect(() => { setClickSound(localStorage.getItem('ipod-click') !== '0'); }, []);
  const audioCtxRef = useRef<any>(null);
  const unlockAudio = () => {
    if (!audioCtxRef.current) { const AC = window.AudioContext || (window as any).webkitAudioContext; if (AC) audioCtxRef.current = new AC(); }
    if (audioCtxRef.current?.state === 'suspended') audioCtxRef.current.resume().catch(() => {});
  };
  const triggerTick = () => {
    if (!clickSound) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(8);
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state !== 'running') return;
    const nowT = ctx.currentTime;
    const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1800, nowT);
    osc.frequency.exponentialRampToValueAtTime(600, nowT + 0.012);
    gain.gain.setValueAtTime(0.08, nowT);
    gain.gain.exponentialRampToValueAtTime(0.001, nowT + 0.015);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(nowT); osc.stop(nowT + 0.016);
  };
  const [muted, setMuted] = useState(false);
  const [badges, setBadges] = useState<string[]>([]);
  useEffect(() => {
    if (!now?.album_id) return;
    let cancelled = false;
    (async () => {
      const year = (now.release_date || '').slice(0, 4);
      const out: string[] = [];
      const match = (albums: any[]) => albums.findIndex((a) => a.id === now.album_id || (a.name === now.album && a.artist === now.artist));
      try {
        if (year) { const d = await (await fetch(`/api/best?year=${year}`)).json(); const i = match(d.albums || []); if (i >= 0) out.push(`${year} Best #${i + 1}`); }
        const d2 = await (await fetch('/api/best?year=all')).json(); const j = match(d2.albums || []); if (j >= 0) out.push(`All-Time #${j + 1}`);
      } catch {}
      if (!cancelled) setBadges(out);
    })();
    return () => { cancelled = true; };
  }, [now?.album_id]);
  useEffect(() => { if (now?.album_id) fetch(`/api/mute-album?album_id=${encodeURIComponent(now.album_id)}`).then((r) => r.json()).then((d) => setMuted(!!d.muted)).catch(() => {}); }, [now?.album_id]);
  useEffect(() => { setDark(localStorage.getItem('ipod-dark') === '1'); }, []);
  useEffect(() => { void loadListRef.current('Now Playing'); }, []);
  const [tick, setTick] = useState(0);
  const fetchedAt = useRef(0);
  const saveTimer = useRef<any>(null);
  const wheelRef = useRef<HTMLDivElement>(null);
  const lastAngle = useRef<number | null>(null);
  const accum = useRef(0);

  const buzz = (pattern: number | number[], freq = 1400) => {
    if (!clickSound) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(pattern as any);
    const ctx = audioCtxRef.current;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator(); const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq / 3, t + 0.012);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.015);
    osc.connect(gain); gain.connect(ctx.destination);
    osc.start(t); osc.stop(t + 0.016);
  };
  const loadList = useCallback(async (name: string) => {
    setTitle(name); setIdx(0);
    try {
      if (name === 'ベスト') {
        setItems(Array.from({ length: 67 }, (_, i) => 2026 - i).map((y) => ({ title: `${y} Best`, sub: '', id: String(y) })));
        setScreen('list');
      } else if (name === '今日の1枚') {
        const d = await (await fetch('/api/daily-picks', { cache: 'no-store' })).json();
        setItems((d.picks || []).map((p: any) => ({ title: p.title, sub: p.artist_name, image: p.image_url, id: p.spotify_album_id })));
        setScreen('cover');
      } else if (name === '金曜チェック') {
        const d = await (await fetch('/api/checklist', { cache: 'no-store' })).json();
        setItems((d.items || []).filter((i: any) => !i.heard && !i.skip).slice(0, 50).map((i: any) => ({ title: i.title, sub: i.artist, id: i.spotify_album_id })));
        setScreen('list');
      } else if (name === 'これから') {
        const d = await (await fetch('/api/upcoming', { cache: 'no-store' })).json();
        setItems((d.releases || []).slice(0, 50).map((r: any) => ({ title: r.title, sub: `${r.release_date} ${r.artist_name}`, id: r.spotify_album_id })));
        setScreen('list');
      } else if (name === 'キュー') {
        const d = await (await fetch('/api/player/queue', { cache: 'no-store' })).json();
        const rows = [...(d.currently_playing ? [{ ...d.currently_playing, name: `▶ ${d.currently_playing.name}` }] : []), ...(d.queue || [])];
        setItems(rows.map((t: any) => ({ title: t.name, sub: `${t.artist} ・ ${t.album}`, image: t.image, id: t.id })));
        setScreen('list');
      } else if (name === 'プレイリスト') {
        setItems([
          { title: 'AlbumTank', sub: '曲リストを開く', id: 'tank' },
          { title: 'DailyBlend', sub: '毎日20曲ブレンド', id: '3froBa03Iq2n9QrBfcTfgL' },
          { title: 'RecentNotRated', sub: '直近ハート付き未聴曲', id: '6Vhjo1N45ciwBWorczP9e5' },
          { title: 'RecentFeatured', sub: '直近ハート付き未評価', id: '38oF3oTWsjjL0nTENu7VbL' },
        ]);
        setScreen('list');
      } else if (name === 'AlbumTank') {
        const d = await (await fetch('/api/album-tank?limit=100', { cache: 'no-store' })).json();
        setItems((d.tracks || []).map((t: any) => ({ title: t.name, sub: `${t.artist} ・ ${t.album}`, image: t.image, id: t.id })));
        setScreen('list');
      } else if (name === 'Now Playing') {
        const d = await (await fetch('/api/player/now-playing', { cache: 'no-store' })).json();
        setNow(d); fetchedAt.current = Date.now(); setStars(d.rating || 3); setScreen('now');
      } else {
        setItems([{ title: `白黒切り替え: ${dark ? '黒' : '白'}`, sub: '真ん中で切り替え' }, { title: `カチッ音・バイブ: ${clickSound ? 'ON' : 'OFF'}`, sub: '真ん中で切り替え' }, { title: 'MENUで戻る', sub: '' }]);
        setScreen('list');
      }
    } catch { setMsg('読み込み失敗'); }
  }, [dark]);

  const loadListRef = useRef(loadList);
  loadListRef.current = loadList;
  const move = useCallback((dir: number) => {
    if (screen === 'now') {
      setStars((v) => {
        const nv = Math.min(6, Math.max(1, v + dir));
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(async () => {
          const res = await fetch('/api/player/like', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: now, rating: nv }) }).catch(() => null);
          saveTimer.current = null; if (res && res.ok) { setNow((n: any) => n ? { ...n, rating: nv } : n); setMsg(`★${nv} 保存したよ`); }
        }, 800);
        return nv;
      });
    }
    else if (screen === 'menu') setMenuIdx((v) => Math.min(MENU.length - 1, Math.max(0, v + dir)));
    else if (screen === 'rate') setStars((v) => Math.min(6, Math.max(1, v + dir)));
    else if (screen === 'tracks') setIdx((v) => Math.min((now?.album_tracks?.length || 1) - 1, Math.max(0, v + dir)));
    else setIdx((v) => Math.min(Math.max(items.length - 1, 0), Math.max(0, v + dir)));
  }, [screen, items.length, now]);

  const select = useCallback(async () => {
    if (screen === 'menu') { void loadList(MENU[menuIdx]); return; }
    if (screen === 'now') { setScreen('tracks'); setIdx(0); return; }
    if (screen === 'tracks') { setScreen('rate'); return; }
    if (screen === 'rate') {
      try {
        const res = await fetch('/api/player/like', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: now, rating: stars }) });
        if (res.ok) { setNow((n: any) => n ? { ...n, rating: stars, album_tracks: (n.album_tracks || []).map((t: any) => t.id === n.id ? { ...t, rating: stars } : t) } : n); setMsg(`★${stars} 保存したよ`); } else setMsg('保存失敗');
      } catch { setMsg('保存失敗'); }
      setScreen('now'); return;
    }
    const it = items[idx];
    if (title === 'ベスト' && it?.id) {
      const d = await (await fetch(`/api/best?year=${it.id}`, { cache: 'no-store' })).json();
      setTitle(`${it.id} Best`); setIdx(0);
      setItems((d.albums || []).slice(0, 50).map((a: any) => ({ title: a.name, sub: `${a.artist} ・ ${a.score}`, image: a.image, id: a.id })));
      setScreen('cover');
      return;
    }
    if (title === '設定' && idx === 1) {
      const nc = !clickSound; setClickSound(nc); localStorage.setItem('ipod-click', nc ? '1' : '0');
      setItems([{ title: `白黒切り替え: ${dark ? '黒' : '白'}`, sub: '真ん中で切り替え' }, { title: `カチッ音・バイブ: ${nc ? 'ON' : 'OFF'}`, sub: '真ん中で切り替え' }, { title: 'MENUで戻る', sub: '' }]);
      return;
    }
    if (title === '設定' && idx === 0) {
      const nd = !dark; setDark(nd); localStorage.setItem('ipod-dark', nd ? '1' : '0');
      setItems([{ title: `白黒切り替え: ${nd ? '黒' : '白'}`, sub: '真ん中で切り替え' }, { title: `カチッ音・バイブ: ${clickSound ? 'ON' : 'OFF'}`, sub: '真ん中で切り替え' }, { title: 'MENUで戻る', sub: '' }]);
      return;
    }
    if (it?.id) {
      if (title === 'プレイリスト') {
        const pid = it.id === 'tank' ? '' : `&playlist_id=${it.id}`;
        const d = await (await fetch(`/api/album-tank?limit=100${pid}`, { cache: 'no-store' })).json();
        setTitle(it.title); setIdx(0);
        setItems((d.tracks || []).map((t: any) => ({ title: t.name, sub: `${t.artist} ・ ${t.album}`, image: t.image, id: t.id })));
        setScreen('list');
        return;
      } else if (['AlbumTank', 'DailyBlend', 'RecentNotRated', 'RecentFeatured', 'キュー'].includes(title)) {
        await fetch('/api/player/play-track', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: `spotify:track:${it.id}` }) }).catch(() => {});
      } else {
        await fetch('/api/player/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'play_context', context_uri: `spotify:album:${it.id}` }) }).catch(() => {});
      }
      setMsg(`再生開始: ${it.title}`);
    }
  }, [screen, menuIdx, loadList, items, idx, stars, title, dark]);


  const selectedTrack = () => screen === 'now' ? now : (now?.album_tracks || [])[idx];
  const queueSelected = async () => {
    const t = selectedTrack(); if (!t) return;
    setMsg('キュー追加中…');
    const res = await fetch('/api/player/queue', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ uri: `spotify:track:${t.id}` }) }).catch(() => null);
    setMsg(res && res.ok ? `キュー追加: ${t.name}` : 'キュー追加失敗');
  };
  const tankSelected = async () => {
    if (!now?.album_id) return;
    setMsg('Tank追加中…');
    const res = await fetch('/api/album-tank', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ album_ids: [now.album_id] }) }).catch(() => null);
    let added = 0;
    try { const d = res ? await res.clone().json() : null; added = d?.total_added ?? 0; } catch {}
    setMsg(res && res.ok ? `Tank追加: ${now.album} 人気上位・未採点${added}曲` : 'Tank追加失敗');
  };


  const control = async (action: string) => {
    await fetch('/api/player/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) }).catch(() => null);
    setTimeout(async () => {
      try { const d = await (await fetch('/api/player/now-playing', { cache: 'no-store' })).json(); if (d?.id) { setNow(d); fetchedAt.current = Date.now(); setStars(d.rating || 3); } } catch {}
    }, 600);
  };
  const pressTimer = useRef<any>(null);
  const longPressed = useRef(false);
  const startPress = (action: string) => { longPressed.current = false; pressTimer.current = setTimeout(() => { longPressed.current = true; void control(action); setMsg(action === 'next' ? '次の曲' : '前の曲'); }, 500); };
  const endPress = () => { if (pressTimer.current) clearTimeout(pressTimer.current); };

  const back = useCallback(() => {
    if (screen === 'rate') setScreen('tracks');
    else if (screen === 'tracks') setScreen('now');
    else setScreen('menu');
  }, [screen]);

  const downInfo = useRef<{ ang: number; dist: number; moved: boolean; time: number } | null>(null);
  const onWheelPointer = (e: React.PointerEvent) => {
    const el = wheelRef.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const ang = Math.atan2(dy, dx);
    const dist = Math.hypot(dx, dy) / (r.width / 2);
    if (e.type === 'pointerdown') { unlockAudio(); poke(); if (hold) { buzz(20, 500); return; }
      lastAngle.current = ang; accum.current = 0;
      downInfo.current = { ang, dist, moved: false, time: Date.now() };
      if (dist > 0.55 && Math.abs(Math.abs(ang) - Math.PI) < 0.6) startPress('previous');
      if (dist > 0.55 && Math.abs(ang) < 0.6) startPress('next');
      return;
    }
    if (e.type === 'pointerup' || e.type === 'pointerleave') {
      endPress();
      const d0 = downInfo.current;
      if (e.type === 'pointerup' && d0 && !d0.moved && d0.dist > 0.55 && Date.now() - d0.time < 500) {
        const a = d0.ang;
        if (Math.abs(a + Math.PI / 2) < 0.6) back();
        else if (Math.abs(a - Math.PI / 2) < 0.6) void control(now?.is_playing ? 'pause' : 'play');
        else if (Math.abs(Math.abs(a) - Math.PI) < 0.6) { if (!longPressed.current && (screen === 'tracks' || screen === 'now')) void queueSelected(); }
        else if (Math.abs(a) < 0.6) { if (!longPressed.current && (screen === 'tracks' || screen === 'now')) void tankSelected(); }
      }
      lastAngle.current = null; downInfo.current = null; return;
    }
    if (lastAngle.current === null) return;
    let d = ang - lastAngle.current;
    if (d > Math.PI) d -= Math.PI * 2;
    if (d < -Math.PI) d += Math.PI * 2;
    lastAngle.current = ang;
    accum.current += d;
    if (Math.abs(accum.current) > 0.35) { if (downInfo.current) downInfo.current.moved = true; endPress(); poke(); triggerTick(); move(accum.current > 0 ? 1 : -1); accum.current = 0; }
  };

  useEffect(() => {
    if (!msg || msg.endsWith('…')) return;
    const t = setTimeout(() => setMsg(''), 3000);
    return () => clearTimeout(t);
  }, [msg]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') move(1);
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') move(-1);
      if (e.key === 'Enter') void select();
      if (e.key === 'Escape' || e.key === 'Backspace') back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [move, select, back]);


  useEffect(() => {
    if (screen !== 'now' && screen !== 'tracks') return;
    const poll = async () => {
      try {
        const d = await (await fetch('/api/player/now-playing', { cache: 'no-store' })).json();
        if (d && d.id) { setNow((prev: any) => { if (!saveTimer.current) setStars(d.rating || 3); return d; }); fetchedAt.current = Date.now(); }
      } catch {}
    };
    void poll();
    const iv = setInterval(poll, 5000);
    const onVis = () => { if (!document.hidden) void poll(); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onVis);
    const tv = setInterval(() => setTick((t) => t + 1), 1000);
    return () => { clearInterval(iv); clearInterval(tv); document.removeEventListener('visibilitychange', onVis); window.removeEventListener('focus', onVis); };
  }, [screen]);

  const progressMs = now ? Math.min(now.duration_ms || 0, (now.progress_ms || 0) + (now.is_playing ? Date.now() - fetchedAt.current : 0)) : 0;
  const fmt = (ms: number) => { const sec = Math.floor(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
  void tick;

  return (
    <>
    <style>{`@keyframes ipod-spin { to { transform: rotate(360deg); } } @keyframes ipod-marquee { 0%,15% { transform: translateX(0); } 85%,100% { transform: translateX(calc(-100% + 52vw)); } }`}</style>
    <main onPointerDown={poke} style={{ minHeight: '100dvh', background: '#111', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 8, boxSizing: 'border-box' }}>
      <div style={{ display: 'flex', gap: '2vw', marginBottom: '2vw', width: '97vw' }}>
        {[['🏠', '/'], ['🔍', '/discover'], ['📋', '/discover?tab=checklist'], ['📅', '/discover?tab=upcoming']].map(([label, href]) => (
          <a key={href} href={href} style={{ flex: 1, textAlign: 'center', padding: '2.2vw 0', borderRadius: '999px', background: dark ? '#26262c' : '#e8eaee', color: dark ? '#e8ece8' : '#1c241c', textDecoration: 'none', fontSize: '4vw', fontWeight: 700 }}>{label}</a>
        ))}
      </div>
      <div style={{ width: '97vw', height: 'calc(100dvh - 72px)', display: 'flex', flexDirection: 'column', background: dark ? 'linear-gradient(160deg,#2a2a2e,#0c0c0e)' : 'linear-gradient(160deg,#f4f4f6,#cfd2d8)', borderRadius: 36, padding: 20, boxShadow: '0 24px 60px rgba(0,0,0,.5)' }}>
        <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '2vw', marginBottom: '2vw' }}>
          <span style={{ fontSize: '3.4vw', fontWeight: 800, color: hold ? '#e8862e' : '#8a8f98' }}>HOLD</span>
          <button aria-label="HOLDスイッチ" onClick={() => { unlockAudio(); poke(); buzz(14, 1100); setHold((v) => !v); }} style={{ width: '14vw', height: '6vw', borderRadius: '3vw', border: 'none', background: hold ? '#e8862e' : (dark ? '#33383c' : '#c9ccd4'), position: 'relative', cursor: 'pointer', padding: 0 }}>
            <span style={{ position: 'absolute', top: '0.7vw', left: hold ? '7.5vw' : '0.7vw', width: '5.6vw', height: '4.6vw', borderRadius: '2.3vw', background: '#fdfdfd', transition: 'left 0.15s ease', boxShadow: '0 1px 3px rgba(0,0,0,.4)' }} />
          </button>
        </div>
        <div style={{ background: dark ? '#15181a' : '#e8f0e4', borderRadius: 8, border: `2px solid ${dark ? '#3a3f42' : '#9aa39b'}`, height: '52dvh', flexShrink: 0, overflow: 'hidden', position: 'relative', filter: dim ? 'brightness(0.6)' : 'brightness(1)', transition: dim ? 'filter 1.2s ease' : 'filter 0.8s ease', color: dark ? '#e8ece8' : '#1c241c', fontFamily: 'sans-serif' }}>
          <div style={{ background: dark ? 'linear-gradient(#3a3f42,#22262a)' : 'linear-gradient(#fdfdfd,#c9d2c6)', padding: '6px 10px', fontWeight: 700, fontSize: '4vw', display: 'flex', justifyContent: 'space-between' }}>
            <span>{screen === 'menu' ? 'DeepDive' : title}</span><span>{hold ? '🔒 ' : ''}{battery ? `${battery.charging ? '⚡' : ''}${'▰'.repeat(Math.max(1, Math.round(battery.level * 3)))}${'▱'.repeat(3 - Math.max(1, Math.round(battery.level * 3)))} ${Math.round(battery.level * 100)}%` : '▰▰▰'}</span>
          </div>
          {screen === 'menu' && MENU.map((m, i) => (
            <div key={m} style={{ padding: '2.4vw 4vw', fontSize: '4.8vw', background: i === menuIdx ? 'linear-gradient(#5b8def,#2f5fd0)' : 'transparent', color: i === menuIdx ? '#fff' : (dark ? '#e8ece8' : '#1c241c'), display: 'flex', justifyContent: 'space-between' }}>
              <span>{m}</span><span>›</span>
            </div>
          ))}
          {screen === 'list' && items.slice(Math.max(0, Math.min(idx - 2, items.length - 6)), Math.max(0, Math.min(idx - 2, items.length - 6)) + 6).map((it, k) => {
            const i = Math.max(0, Math.min(idx - 2, items.length - 6)) + k;
            return (
              <div key={i} style={{ padding: '2.8vw 3.5vw', background: i === idx ? 'linear-gradient(#5b8def,#2f5fd0)' : 'transparent', color: i === idx ? '#fff' : (dark ? '#e8ece8' : '#1c241c') }}>
                <div style={{ fontSize: '4.6vw', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.title}</div>
                <div style={{ fontSize: '3.6vw', opacity: .75, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{it.sub}</div>
              </div>
            );
          })}
          {screen === 'cover' && (
            <div style={{ height: 'calc(52dvh - 34px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: '#000', color: '#fff' }}>
              <div style={{ display: 'flex', alignItems: 'center', perspective: 600 }}>
                {[-2, -1, 0, 1, 2].map((o) => {
                  const it = items[idx + o];
                  if (!it) return <div key={o} style={{ width: 56 }} />;
                  const center = o === 0;
                  return (
                    <div key={o} style={{ transform: `rotateY(${o * -38}deg) scale(${center ? 1 : .78})`, margin: '0 -8px', zIndex: 5 - Math.abs(o), textAlign: 'center' }}>
                      {it.image ? <img src={it.image} alt="" style={{ width: center ? '48vw' : '33vw', height: center ? '48vw' : '33vw', objectFit: 'cover', borderRadius: 4, boxShadow: '0 18px 24px rgba(0,0,0,.6)' }} />
                        : <div style={{ width: center ? '48vw' : '33vw', height: center ? '48vw' : '33vw', background: '#333', borderRadius: 4, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 28 }}>♪</div>}
                    </div>
                  );
                })}
              </div>
              <div style={{ marginTop: 18, fontWeight: 700, fontSize: '5vw', padding: '0 3vw', textAlign: 'center' }}>{items[idx]?.title}</div>
              <div style={{ fontSize: 12, opacity: .8 }}>{items[idx]?.sub}</div>
            </div>
          )}
          {screen === 'now' && !now && <div style={{ padding: '8vw 5vw', fontSize: '4.6vw', textAlign: 'center', opacity: .8 }}>再生中の曲がないか、読み込み中だよ<br />Spotifyで再生して少し待ってね</div>}
          {screen === 'now' && now && (
            <div style={{ padding: '4vw', display: 'flex', gap: '4vw' }}>
              {now.image && <img src={now.image} alt="" style={{ width: '30vw', height: '30vw', flexShrink: 0, borderRadius: 6, objectFit: 'cover' }} />}
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 800, fontSize: '5.6vw', whiteSpace: 'nowrap', overflow: 'hidden' }}><span style={{ display: 'inline-block', animation: (now.name || '').length > 18 ? 'ipod-marquee 8s ease-in-out infinite alternate' : undefined }}>{now.name}</span></div>
                <div style={{ fontSize: '4.6vw', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><a href={now.artist_id ? `/artists/${now.artist_id}?from=ipod` : '#'} style={{ color: 'inherit', textDecoration: 'underline', textUnderlineOffset: '0.6vw' }}>{now.artist}</a></div>
                <div style={{ fontSize: '4vw', opacity: .75, whiteSpace: 'nowrap', overflow: 'hidden' }}><span style={{ display: 'inline-block', animation: (now.album || '').length > 24 ? 'ipod-marquee 8s ease-in-out infinite alternate' : undefined }}>{now.album}</span></div>
                <div style={{ fontSize: '3.8vw', opacity: .65, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{[now.release_date, now.genre].filter(Boolean).join(' ・ ')}</div>
                {badges.length > 0 && <div style={{ display: 'flex', gap: '1.2vw', marginTop: '1.5vw', flexWrap: 'nowrap' }}>{badges.map((b) => <span key={b} style={{ fontSize: '3vw', fontWeight: 800, padding: '0.7vw 1.6vw', whiteSpace: 'nowrap', borderRadius: '999px', background: b.startsWith('All-Time') ? 'linear-gradient(#e8c766,#b98a1e)' : '#2f5fd0', color: '#fff' }}>{b}</span>)}</div>}
                <div style={{ marginTop: '3vw', fontSize: '6vw' }}>{'★'.repeat(stars)}{'☆'.repeat(6 - stars)}</div>
              </div>
            </div>
          )}
          {screen === 'now' && now && (
            <div style={{ padding: '2vw 5vw' }}>
              <div style={{ height: '2.2vw', background: '#c8d2c2', borderRadius: '1vw', overflow: 'hidden' }}>
                <div style={{ height: '100%', width: `${now.duration_ms ? (progressMs / now.duration_ms) * 100 : 0}%`, background: 'linear-gradient(#7fae6a,#4e7d3a)' }} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '3.8vw', marginTop: '1.5vw', opacity: .8 }}>
                <span>{fmt(progressMs)}</span><span>-{fmt(Math.max(0, (now.duration_ms || 0) - progressMs))}</span>
              </div>
              {now.stats && <div onClick={() => setShowMonth((v) => !v)} style={{ fontSize: '3.8vw', marginTop: '2vw', opacity: .75, cursor: 'pointer' }}>🏆{now.album_score != null ? Number(now.album_score).toFixed(1) : '-'} ・ 🎵{now.stats.track} ・ 💿{now.stats.album} ・ {showMonth ? `📆${now.stats.month}` : `📅${now.stats.today}`}</div>}
              <div style={{ display: 'flex', gap: '1.5vw', marginTop: '2.5vw' }}>
              <button onClick={async () => { buzz([10, 35, 15], 1600); setMsg('ハート切替中…'); const res = await fetch('/api/player/save-album', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track: now }) }).catch(() => null); const d = res ? await res.json().catch(() => null) : null; if (res && res.ok && d) { setNow((prev: any) => prev ? { ...prev, is_album_saved: d.is_featured } : prev); setMsg(d.is_featured ? `❤️ ${now.album}` : `💔 ${now.album}`); } else setMsg('ハート失敗'); }} style={{ flex: 1, fontSize: '4.5vw', padding: '1.8vw 3vw', borderRadius: '2vw', border: 'none', background: now.is_album_saved ? '#7a2436' : (dark ? '#33383c' : '#d8ddd2'), cursor: 'pointer' }}>{now.is_album_saved ? '❤️' : '🤍'}</button>
              <button onClick={async () => { if (!now?.album_id) return; const next = !muted; buzz(28, 500); setMsg(next ? 'ブロック中…' : 'ブロック解除中…'); const res = await fetch('/api/mute-album', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ album_id: now.album_id, album_name: now.album, muted: next }) }).catch(() => null); if (res && res.ok) { setMuted(next); setMsg(next ? `ブロックした: ${now.album}` : `ブロック解除: ${now.album}`); } else setMsg('ブロック失敗'); }} style={{ flex: 1, fontSize: '4vw', padding: '1.8vw 3vw', borderRadius: '2vw', border: 'none', background: muted ? '#b03a3a' : (dark ? '#33383c' : '#d8ddd2'), color: muted ? '#fff' : 'inherit', cursor: 'pointer' }}>{muted ? '🚫' : '🚫'}</button>
              <button onClick={async () => { if (!now?.artist_id) return; setMsg('ArtistTank追加中…'); const res = await fetch('/api/artist-tank', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ artist_ids: [now.artist_id] }) }).catch(() => null); let added = 0; try { const d = res ? await res.clone().json() : null; added = d?.total_added ?? 0; } catch {} setMsg(res && res.ok ? `ArtistTank: ${now.artist} ${added}曲` : 'ArtistTank失敗'); }} style={{ flex: 1, fontSize: '4.5vw', padding: '1.8vw 3vw', borderRadius: '2vw', border: 'none', background: dark ? '#33383c' : '#d8ddd2', cursor: 'pointer' }}>🎤</button>
              <button onClick={() => void queueSelected()} style={{ flex: 1, fontSize: '4.5vw', padding: '1.8vw 3vw', borderRadius: '2vw', border: 'none', background: dark ? '#33383c' : '#d8ddd2', cursor: 'pointer' }}>⏮</button>
              <button onClick={() => void tankSelected()} style={{ flex: 1, fontSize: '4.5vw', padding: '1.8vw 3vw', borderRadius: '2vw', border: 'none', background: dark ? '#33383c' : '#d8ddd2', cursor: 'pointer' }}>⏭</button>
              <button onClick={() => void loadList('キュー')} style={{ flex: 1, fontSize: '4.5vw', padding: '1.8vw 3vw', borderRadius: '2vw', border: 'none', background: dark ? '#33383c' : '#d8ddd2', cursor: 'pointer' }}>🗒️</button>
              </div>
            </div>
          )}
          {screen === 'tracks' && (now?.album_tracks || []).slice(Math.max(0, Math.min(idx - 2, (now?.album_tracks?.length || 6) - 6)), Math.max(0, Math.min(idx - 2, (now?.album_tracks?.length || 6) - 6)) + 6).map((t: any, k: number) => {
            const i = Math.max(0, Math.min(idx - 2, (now?.album_tracks?.length || 6) - 6)) + k;
            return (
              <div key={t.id} style={{ padding: '2.8vw 3.5vw', fontSize: '4.4vw', background: i === idx ? 'linear-gradient(#5b8def,#2f5fd0)' : 'transparent', color: i === idx ? '#fff' : (dark ? '#e8ece8' : '#1c241c'), display: 'flex', justifyContent: 'space-between' }}>
                <span>{t.id === now.id ? '▶ ' : ''}{i + 1}. {t.name}</span><span>{'★'.repeat(t.rating || 0)}</span>
              </div>
            );
          })}
          {screen === 'tracks' && <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, textAlign: 'center', fontSize: '3.6vw', padding: '2vw 0', background: dark ? 'linear-gradient(#3a3f42,#22262a)' : 'linear-gradient(#fdfdfd,#c9d2c6)', borderTop: '1px solid #9aa39b' }}>⏮キュー ⏭Tank 長押し曲送り 真ん中星評価</div>}
          {screen === 'rate' && (
            <div style={{ height: 'calc(52dvh - 34px)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <div style={{ fontSize: 15, marginBottom: 10 }}>{now?.name}</div>
              <div style={{ fontSize: '14vw', color: '#e8a812' }}>{'★'.repeat(stars)}<span style={{ color: '#bbb' }}>{'★'.repeat(6 - stars)}</span></div>
              <div style={{ fontSize: 13, opacity: .75 }}>ホイールで★1〜6、真ん中で保存</div>
            </div>
          )}
          {msg && <div style={{ position: 'absolute', bottom: '11vw', left: '4vw', right: '4vw', textAlign: 'center', fontSize: '4vw', background: 'rgba(28,36,28,.88)', color: '#fff', borderRadius: '2vw', padding: '2vw', zIndex: 5 }}>{msg.endsWith('…') && <span style={{ display: 'inline-block', width: '4vw', height: '4vw', border: '0.7vw solid rgba(255,255,255,.35)', borderTopColor: '#fff', borderRadius: '50%', marginRight: '2vw', verticalAlign: '-0.8vw', animation: 'ipod-spin 0.8s linear infinite' }} />}{msg}</div>}
        </div>

        <div ref={wheelRef} onPointerDown={onWheelPointer} onPointerMove={onWheelPointer} onPointerUp={onWheelPointer} onPointerLeave={onWheelPointer}
          style={{ width: 'min(72vw, 26dvh)', height: 'min(72vw, 26dvh)', margin: '22px auto 10px', flexShrink: 0, borderRadius: '50%', background: dark ? 'radial-gradient(circle,#3a3a40,#17171a)' : 'radial-gradient(circle,#fdfdfd,#d7dae0)', boxShadow: 'inset 0 2px 8px rgba(0,0,0,.18)', position: 'relative', touchAction: 'none', userSelect: 'none' }}>
          <button style={{ pointerEvents: 'none', position: 'absolute', top: 2, left: '50%', transform: 'translateX(-50%)', background: 'none', border: 'none', fontWeight: 800, color: '#8a8f98', fontSize: '4.6vw', padding: '3vw 5vw' }}>MENU</button>
          <button  aria-label="キュー追加" style={{ pointerEvents: 'none', position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#8a8f98', background: 'none', border: 'none', fontSize: '5vw', padding: '3vw' }}>⏮</button>
          <button  aria-label="Tank追加" style={{ pointerEvents: 'none', position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', color: '#8a8f98', background: 'none', border: 'none', fontSize: '5vw', padding: '3vw' }}>⏭</button>
          <button  aria-label="再生/一時停止" style={{ pointerEvents: 'none', position: 'absolute', bottom: 6, left: '50%', transform: 'translateX(-50%)', color: '#8a8f98', background: 'none', border: 'none', fontSize: '5vw', padding: '3vw' }}>▶❚❚</button>
          <button onClick={() => { poke(); if (hold) { buzz(20, 500); return; } buzz([10, 35, 15], 1600); void select(); }} aria-label="決定"
            style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)', width: '38%', height: '38%', borderRadius: '50%', border: 'none', background: dark ? 'linear-gradient(160deg,#4a4a52,#26262c)' : 'linear-gradient(160deg,#eef0f3,#c9ccd4)', boxShadow: 'inset 0 2px 6px rgba(0,0,0,.2)', cursor: 'pointer' }} />
        </div>
      </div>
    </main>
    </>
  );
}