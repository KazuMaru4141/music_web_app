'use client';

import { useCallback, useEffect, useMemo, useRef, useState} from 'react';
import { Check, Copy, Minus, SkipForward, ThumbsDown, ThumbsUp, Upload } from 'lucide-react';

// ---------------------------------------------------------------------------
// Friday new-release checklist page.
// Same interactions as the standalone HTML checklist, but the check state
// lives in Supabase (checklist_items), so phone / PC / tablet stay in sync.
// Past weeks stay selectable via the week dropdown.
// ---------------------------------------------------------------------------

type Item = {
id: number;
week: string;
position: number;
persona: string;
artist: string;
title: string;
note: string | null;
spotify_album_id: string | null;
spotlight: boolean;
heard: boolean;
rating: string; // '' | 'good' | 'ok' | 'bad'
skip: boolean;
memo: string;
tank: boolean;
tank_added: number;
};

type WeekInfo = { week: string; total: number; done: number};

const CSS = `
:root{--bg:var(--md-bg);--card:var(--md-surface);--ink:var(--md-text);--ink2:var(--md-text-sub);--line:var(--md-border);--accent:var(--md-led);--accent-soft:color-mix(in srgb,var(--md-led) 12%,transparent);--good:var(--md-led);--good-bg:color-mix(in srgb,var(--md-led) 12%,transparent);--ok:var(--md-amber);--ok-bg:color-mix(in srgb,var(--md-amber) 12%,transparent);--bad:var(--md-amber);--bad-bg:color-mix(in srgb,var(--md-amber) 18%,transparent);--skip:var(--md-text-sub);--skip-bg:var(--md-surface-strong)}
.ck-wrap{max-width:880px;margin:0 auto;padding:20px 14px 80px;background:var(--bg);color:var(--ink);min-height:100vh;font-family:"Hiragino Kaku Gothic ProN","Hiragino Sans","Noto Sans JP",system-ui,sans-serif;line-height:1.55}
.ck-wrap.ck-embedded{min-height:0;padding:0 0 40px;background:transparent}
.ck-kicker{font-size:11px;font-weight:700;letter-spacing:.15em;color:var(--accent)}
.ck-wrap h1{font-size:26px;margin:4px 0 2px}
.ck-sub{font-size:13px;color:var(--ink2)}
.ck-actions{display:flex;flex-wrap:nowrap;gap:6px;margin:10px 0;align-items:center}
.ck-btn{display:inline-flex;align-items:center;gap:4px;height:32px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;padding:0 10px;font-size:12px;font-weight:600;cursor:pointer;font:inherit;white-space:nowrap;flex-shrink:0}
.ck-btn-main{background:color-mix(in srgb, var(--md-text) 8%, transparent);border-color:color-mix(in srgb, var(--md-text) 35%, transparent);color:var(--ink);font-weight:700}
.ck-select{flex:1;min-width:0;height:32px;border:1px solid var(--line);background:var(--card);color:var(--ink);border-radius:999px;padding:0 10px;font-size:12px;font-weight:600}
.ck-stats{margin:8px 0 4px;padding:8px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.ck-progress-row{display:flex;align-items:center;gap:10px;font-size:12px;white-space:nowrap;font-variant-numeric:tabular-nums}
.ck-bar{flex:1;height:4px;border-radius:999px;background:color-mix(in srgb, var(--md-text) 10%, transparent);overflow:hidden}
.ck-bar-fill{height:100%;background:var(--accent);border-radius:999px}
.ck-stat-grid{display:grid;grid-template-columns:repeat(5,1fr);gap:4px;margin-top:6px}
.ck-stat{text-align:center;font-size:10px;color:var(--ink2);white-space:nowrap}
.ck-stat b{display:block;font-size:12px;font-weight:600;color:var(--ink);font-variant-numeric:tabular-nums}
.ck-stat.good b{color:var(--good)}.ck-stat.ok b{color:var(--ok)}.ck-stat.bad b{color:var(--bad)}.ck-stat.skip b{color:var(--skip)}
.ck-filters{display:flex;flex-wrap:nowrap;gap:6px;margin:8px 0 4px}
.ck-fbtn{height:28px;border:1px solid var(--line);background:var(--card);color:var(--ink2);border-radius:999px;padding:0 10px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap}
.ck-fbtn.on{background:var(--accent-soft);color:var(--accent);border-color:var(--accent)}
.ck-wrap h2{font-size:16px;margin:26px 0 8px;padding-bottom:4px;border-bottom:2px solid var(--accent-soft)}
.ck-card{border-bottom:1px solid var(--line);padding:10px 2px;margin:0}
.ck-card.spot{box-shadow:inset 2px 0 0 var(--accent)}
.ck-card.heard{opacity:.82}
.ck-card.skipped{opacity:.6;border-style:dashed}
.ck-title{font-weight:700;font-size:15px}
.ck-badge{display:inline-block;font-size:10px;font-weight:700;color:var(--accent);background:var(--accent-soft);border:1px solid var(--accent);border-radius:999px;padding:0 6px;margin-left:6px;vertical-align:2px}
.ck-note{font-size:13px;color:var(--ink2);margin-top:2px}
.ck-link{font-size:12px;color:var(--accent);font-weight:600}
.ck-row{display:flex;flex-wrap:nowrap;gap:4px;margin-top:8px;align-items:center;overflow-x:auto;scrollbar-width:none}
.ck-row::-webkit-scrollbar{display:none}
.ck-link-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:2px}
.ck-chip{height:28px;border:1px solid var(--line);background:var(--card);color:var(--ink2);border-radius:999px;padding:0 8px;font-size:11px;font-weight:600;cursor:pointer;white-space:nowrap;flex-shrink:0}
.ck-chip.heard.on{background:color-mix(in srgb, var(--md-text) 10%, transparent);color:var(--ink);border-color:color-mix(in srgb, var(--md-text) 45%, transparent)}
.ck-chip.good.on{background:var(--good-bg);color:var(--good);border-color:var(--good)}
.ck-chip.ok.on{background:var(--ok-bg);color:var(--ok);border-color:var(--ok)}
.ck-chip.bad.on{background:var(--bad-bg);color:var(--bad);border-color:var(--bad)}
.ck-chip.skip.on{background:var(--skip-bg);color:var(--skip);border-color:var(--skip)}
.ck-chip.tank{border-color:var(--accent);color:var(--accent);font-weight:700}
.ck-chip.tank.done{background:var(--accent-soft)}
.ck-chip:disabled{opacity:.55}
.ck-memo{width:100%;height:28px;margin-top:6px;border:1px solid color-mix(in srgb, var(--md-text) 10%, transparent);border-radius:6px;background:color-mix(in srgb, var(--md-text) 3%, transparent);color:color-mix(in srgb, var(--md-text) 85%, transparent);padding:0 10px;font-size:12px}
.ck-memo::placeholder{color:color-mix(in srgb, var(--md-text) 30%, transparent)}
.ck-op-row{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:8px}
.ck-icon-btn{display:inline-flex;align-items:center;justify-content:center;width:28px;height:28px;flex-shrink:0;border:1px solid var(--line);background:var(--card);color:color-mix(in srgb, var(--md-text) 45%, transparent);border-radius:8px;cursor:pointer}
.ck-icon-btn:hover{color:color-mix(in srgb, var(--md-text) 80%, transparent)}
.ck-icon-btn.heard.on{background:color-mix(in srgb, var(--md-text) 10%, transparent);color:var(--ink);border-color:color-mix(in srgb, var(--md-text) 45%, transparent)}
.ck-icon-btn.good.on{background:var(--good-bg);color:var(--good);border-color:var(--good)}
.ck-icon-btn.ok.on{background:var(--ok-bg);color:var(--ok);border-color:var(--ok)}
.ck-icon-btn.bad.on{background:var(--bad-bg);color:var(--bad);border-color:var(--bad)}
.ck-icon-btn.skip.on{background:var(--skip-bg);color:var(--skip);border-color:var(--skip)}
.ck-spotify-btn:hover{color:var(--md-led)}
.ck-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(20px);background:var(--ink);color:var(--bg);padding:10px 18px;border-radius:999px;font-size:13px;font-weight:600;opacity:0;pointer-events:none;transition:all.25s;z-index:10}
.ck-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
`;

function fmtWeek(week: string): string {
const [y, m, d] = week.split('-').map(Number);
return `${y}/${m}/${d}`;
}

export default function ChecklistTab({ embedded = false }: { embedded?: boolean }) {
const [weeks, setWeeks] = useState<WeekInfo[]>([]);
const [week, setWeek] = useState<string>('');
const [items, setItems] = useState<Item[]>([]);
const [filter, setFilter] = useState<'all' | 'heard' | 'unheard' | 'skip'>('all');
const [toastMsg, setToastMsg] = useState('');
const [tankBusy, setTankBusy] = useState<number | null>(null);
const toastTimer = useRef<any>(null);
const importRef = useRef<HTMLInputElement>(null);

const toast = useCallback((msg: string) => {
setToastMsg(msg);
if (toastTimer.current) clearTimeout(toastTimer.current);
toastTimer.current = setTimeout(() => setToastMsg(''), 2200);
}, []);

const load = useCallback(async (w?: string) => {
const res = await fetch(w? `/api/checklist?week=${w}`: '/api/checklist');
const data = await res.json();
if (!res.ok) throw new Error(data.error || 'load failed');
setWeeks(data.weeks || []);
setWeek(data.week || '');
setItems(data.items || []);
}, []);

useEffect(() => {
load().catch(() => toast('読み込みに失敗しました'));
}, [load, toast]);

const patch = useCallback(async (item: Item, fields: Partial<Item>) => {
const next = {...item,...fields};
setItems((prev) => prev.map((x) => (x.id === item.id? next: x)));
try {
const res = await fetch('/api/checklist', {
method: 'PATCH',
headers: { 'Content-Type': 'application/json'},
body: JSON.stringify({ id: item.id,...fields}),
});
if (!res.ok) throw new Error('patch failed');
} catch {
setItems((prev) => prev.map((x) => (x.id === item.id? item: x)));
toast('保存に失敗しました');
}
}, [toast]);

const onHeard = (it: Item) => {
const heard =!it.heard;
patch(it, { heard, skip: heard? false: it.skip});
};
const onSkip = (it: Item) => {
const skip =!it.skip;
patch(it, skip? { skip, heard: false, rating: ''}: { skip});
};
const onRate = (it: Item, v: string) => {
const rating = it.rating === v? '': v;
patch(it, rating? { rating, heard: true, skip: false}: { rating});
};

const onTank = async (it: Item) => {
if (!it.spotify_album_id) return;
if (it.tank) { toast('このアルバムはTank追加済みです'); return;}
setTankBusy(it.id);
try {
const res = await fetch('/api/album-tank', {
method: 'POST',
headers: { 'Content-Type': 'application/json'},
body: JSON.stringify({ album_ids: [it.spotify_album_id]}),
});
const data = await res.json().catch(() => null);
if (!res.ok ||!data) { toast('追加できませんでした（アプリ側の応答なし）'); return;}
const result = (data.results || [])[0] || {};
if (result.status === 'added') {
await patch(it, { tank: true, tank_added: result.added || 0});
toast(`Tankに${result.added || 0}曲追加しました`);
} else {
toast('追加なし：' + (result.reason || result.status || '理由不明'));
}
} catch {
toast('追加できませんでした（通信エラー）');
} finally {
setTankBusy(null);
}
};

const personas = useMemo(() => {
const seen: string[] = [];
for (const it of items) if (!seen.includes(it.persona)) seen.push(it.persona);
return seen;
}, [items]);

const visible = useCallback((it: Item) => {
if (filter === 'heard') return (it.heard || it.rating) &&!it.skip;
if (filter === 'unheard') return!it.heard &&!it.rating &&!it.skip;
if (filter === 'skip') return it.skip;
return true;
}, [filter]);

const stats = useMemo(() => {
let heard = 0, good = 0, ok = 0, bad = 0, skip = 0;
for (const it of items) {
if (it.skip) { skip++; continue;}
if (it.heard || it.rating) heard++;
if (it.rating === 'good') good++;
if (it.rating === 'ok') ok++;
if (it.rating === 'bad') bad++;
}
const done = heard + skip;
const pct = items.length? Math.round((done / items.length) * 100): 0;
return { heard, good, ok, bad, skip, done, pct, total: items.length};
}, [items]);

const onCopy = () => {
const g: Record<string, string[]> = { good: [], ok: [], bad: [], heardOnly: [], skip: []};
for (const it of items) {
const line = `- ${it.artist}『${it.title}』[${it.persona}]${it.memo.trim()? `（${it.memo.trim()}）`: ''}`;
if (it.skip) { g.skip.push(line); continue;}
if (!it.heard &&!it.rating) continue;
if (it.rating === 'good') g.good.push(line);
else if (it.rating === 'ok') g.ok.push(line);
else if (it.rating === 'bad') g.bad.push(line);
else g.heardOnly.push(line);
}
const heardTotal = g.good.length + g.ok.length + g.bad.length + g.heardOnly.length;
const total = heardTotal + g.skip.length;
if (!total) { toast('まだ既聴・評価・スキップ済みのアルバムがありません'); return;}
const lines = [``];
if (g.good.length) lines.push('', `■ いい感じ（${g.good.length}）`,...g.good);
if (g.ok.length) lines.push('', `■ まあまあ（${g.ok.length}）`,...g.ok);
if (g.bad.length) lines.push('', `■ いまいち（${g.bad.length}）`,...g.bad);
if (g.heardOnly.length) lines.push('', `■ 既聴・評価なし（${g.heardOnly.length}）`,...g.heardOnly);
if (g.skip.length) lines.push('', `■ スキップ・未配信（${g.skip.length}）`,...g.skip);
navigator.clipboard.writeText(lines.join('\n'))
.then(() => toast(`評価結果（${total}件）をコピーしました`))
.catch(() => toast('コピーに失敗しました'));
};

// Import the state JSON exported by the standalone HTML checklist.
// Keys are positions (1-based) within the week.
const onImportFile = async (f: File) => {
try {
const state = JSON.parse(await f.text());
const byPos = new Map(items.map((it) => [it.position, it]));
let count = 0;
for (const [pos, r] of Object.entries<any>(state)) {
const it = byPos.get(Number(pos));
if (!it ||!r) continue;
await patch(it, {
heard:!!r.heard, rating: r.rating || '', skip:!!r.skip,
memo: r.memo || '', tank:!!r.tank, tank_added: r.tankAdded || 0,
});
count++;
}
toast(count? `${count}件の状態を取り込みました`: '取り込める状態がありませんでした');
} catch {
toast('読み込みに失敗しました');
}
};

return (
<div className={embedded ? "ck-wrap ck-embedded" : "ck-wrap"}>
<style>{CSS}</style>
{!embedded && (<>
<p className="ck-kicker">FRIDAY NEW RELEASES — INTERACTIVE CHECKLIST</p>
<h1>金曜新譜チェックリスト</h1>
<p className="ck-sub">状態はサーバーに保存され、スマホ／PC／タブレットで同期します。過去の週も選べます。</p>
</>)}

<div className="ck-actions">
<select className="ck-select" value={week} onChange={(e) => load(e.target.value).catch(() => toast('読み込みに失敗しました'))}>
{weeks.map((w) => (
<option key={w.week} value={w.week}>{fmtWeek(w.week)}（{w.done}/{w.total}）</option>
))}
</select>
<button className="ck-btn ck-btn-main" onClick={onCopy}><Copy size={13} strokeWidth={1.5} />Copy</button>
<button className="ck-btn" onClick={() => importRef.current?.click()}><Upload size={13} strokeWidth={1.5} />Import</button>
<input ref={importRef} type="file" accept=".json,application/json" style={{ display: 'none'}}
onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportFile(f); e.target.value = '';}} />
</div>

<div className="ck-stats">
<div className="ck-progress-row"><span>Done {stats.done} / {stats.total}（{stats.pct}%）</span><span className="ck-bar"><span className="ck-bar-fill" style={{ display: 'block', width: `${stats.pct}%` }} /></span></div>
<div className="ck-stat-grid">
<div className="ck-stat">Left<b>{stats.total - stats.done}</b></div>
<div className="ck-stat good">Good<b>{stats.good}</b></div>
<div className="ck-stat ok">Fair<b>{stats.ok}</b></div>
<div className="ck-stat bad">Weak<b>{stats.bad}</b></div>
<div className="ck-stat skip">Skip<b>{stats.skip}</b></div>
</div>
</div>

<div className="ck-filters">
{([['all', 'All'], ['heard', 'Played'], ['unheard', 'Left'], ['skip', 'Skip']] as const).map(([f, label]) => (
<button key={f} className={`ck-fbtn${filter === f? ' on': ''}`} onClick={() => setFilter(f)}>{label}</button>
))}
</div>

{personas.map((p) => {
const list = items.filter((it) => it.persona === p && visible(it));
if (!list.length) return null;
return (
<div key={p}>
<h2>{p}</h2>
{list.map((it) => (
<div key={it.id} className={`ck-card${it.spotlight? ' spot': ''}${it.heard &&!it.skip? ' heard': ''}${it.skip? ' skipped': ''}`}>
<div className="ck-title">{it.artist}『{it.title}』{it.spotlight && <span className="ck-badge">Pick</span>}</div>
{it.note && <div className="ck-note">{it.note}</div>}
<div className="ck-op-row">
<div className="flex items-center gap-1">
<button className={`ck-icon-btn heard${it.heard? ' on': ''}`} onClick={() => onHeard(it)} title="既聴" aria-label="既聴"><Check size={15} strokeWidth={1.5} /></button>
<button className={`ck-icon-btn good${it.rating === 'good'? ' on': ''}`} onClick={() => onRate(it, 'good')} title="いい感じ" aria-label="いい感じ"><ThumbsUp size={15} strokeWidth={1.5} /></button>
<button className={`ck-icon-btn ok${it.rating === 'ok'? ' on': ''}`} onClick={() => onRate(it, 'ok')} title="まあまあ" aria-label="まあまあ"><Minus size={15} strokeWidth={1.5} /></button>
<button className={`ck-icon-btn bad${it.rating === 'bad'? ' on': ''}`} onClick={() => onRate(it, 'bad')} title="いまいち" aria-label="いまいち"><ThumbsDown size={15} strokeWidth={1.5} /></button>
<button className={`ck-icon-btn skip${it.skip? ' on': ''}`} onClick={() => onSkip(it)} title="スキップ" aria-label="スキップ"><SkipForward size={15} strokeWidth={1.5} /></button>
</div>
<div className="flex items-center gap-1.5 shrink-0">
<a className="ck-icon-btn ck-spotify-btn" href={it.spotify_album_id? `https://open.spotify.com/album/${it.spotify_album_id}`: `https://open.spotify.com/search/${encodeURIComponent(`${it.artist} ${it.title}`)}`} target="_blank" rel="noopener" title="Spotifyで開く" aria-label="Spotifyで開く"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round"><path d="M4 9c5-1.6 11-1.4 16 1" /><path d="M5 13c4.2-1.3 9.2-1.1 13.5.8" /><path d="M6 16.6c3.4-1 7.4-.9 11 .6" /></svg></a>
{it.spotify_album_id && (
<button className={`ck-chip tank${it.tank? ' done': ''}`} disabled={tankBusy === it.id} onClick={() => onTank(it)}>
{tankBusy === it.id? '追加中…': it.tank? `✓ Tank済み${it.tank_added? `（${it.tank_added}曲）`: ''}`: '+ Tank'}
</button>
)}
</div>
</div>
<input className="ck-memo" placeholder="Note..." defaultValue={it.memo} key={`${it.id}-${it.memo}`}
onBlur={(e) => { if (e.target.value!== it.memo) patch(it, { memo: e.target.value});}} />
</div>
))}
</div>
);
})}
{!items.length && <p className="ck-sub">チェックリストがまだありません。</p>}
<div className={`ck-toast${toastMsg? ' show': ''}`}>{toastMsg}</div>
</div>
);
}
