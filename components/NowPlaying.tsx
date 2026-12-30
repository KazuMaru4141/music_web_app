'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { Loader2, Play, Pause, SkipBack, SkipForward, ListPlus, CheckCircle2, ChevronsRight, User, Disc3, Music, Hash, CalendarDays, Heart, ArrowLeftRight, Crown, Ban, Flame } from 'lucide-react';
import AlbumTankButton from '@/components/AlbumTankButton';
import TrackTankButton from '@/components/TrackTankButton';
import ArtistTankButton from '@/components/ArtistTankButton';
import MuteAlbumButton from '@/components/MuteAlbumButton';
import BestRankBadge from '@/components/BestRankBadge';
import NumberFlow from '@number-flow/react';

// ---------------------------------------------------------------------------
// Album-art palette extraction (A-dark theme)
// Extracts up to two vibrant colors from the artwork and exposes them as
// --acc-a / --acc-b CSS variables. Falls back to the previous pink/orange.
// ---------------------------------------------------------------------------
const DEFAULT_PALETTE = { a: '#ec4899', b: '#f59e0b' };

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn;
    const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let h = 0;
    if (mx === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    return [h * 60, s, l];
}

function hslToHex(h: number, s: number, l: number): string {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
    return `#${to(r)}${to(g)}${to(b)}`;
}

function normalizeColor(r: number, g: number, b: number): string {
    const [h, s, l] = rgbToHsl(r, g, b);
    const cs = Math.min(0.85, Math.max(0.55, s));
    const cl = Math.min(0.60, Math.max(0.48, l));
    return hslToHex(h, cs, cl);
}

function extractPalette(imageUrl: string): Promise<{ a: string; b: string }> {
    return new Promise((resolve) => {
        const img = new window.Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            try {
                const size = 24;
                const canvas = document.createElement('canvas');
                canvas.width = size; canvas.height = size;
                const ctx = canvas.getContext('2d');
                if (!ctx) { resolve(DEFAULT_PALETTE); return; }
                ctx.drawImage(img, 0, 0, size, size);
                const data = ctx.getImageData(0, 0, size, size).data;
                const bins = new Map<number, { w: number; r: number; g: number; b: number }>();
                for (let i = 0; i < data.length; i += 4) {
                    const r = data[i], g = data[i + 1], b = data[i + 2], alpha = data[i + 3];
                    if (alpha < 200) continue;
                    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
                    if (mx < 25 || mn > 235) continue;
                    const [h, s, l] = rgbToHsl(r, g, b);
                    if (s < 0.25) continue;
                    const wgt = s * (1 - Math.abs(l - 0.55));
                    const bin = Math.floor(h / 15) % 24;
                    const cur = bins.get(bin) || { w: 0, r: 0, g: 0, b: 0 };
                    cur.w += wgt; cur.r += r * wgt; cur.g += g * wgt; cur.b += b * wgt;
                    bins.set(bin, cur);
                }
                if (bins.size === 0) { resolve(DEFAULT_PALETTE); return; }
                const sorted = [...bins.entries()].sort((x, y) => y[1].w - x[1].w);
                const avg = (e: { w: number; r: number; g: number; b: number }) =>
                    normalizeColor(e.r / e.w, e.g / e.w, e.b / e.w);
                const topBin = sorted[0][0];
                const a = avg(sorted[0][1]);
                let b: string | null = null;
                for (const [bin, e] of sorted.slice(1)) {
                    const dist = Math.min(Math.abs(bin - topBin), 24 - Math.abs(bin - topBin));
                    if (dist >= 3) { b = avg(e); break; }
                }
                if (!b) {
                    const [h, s, l] = rgbToHsl(parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16));
                    b = hslToHex(h + 45, Math.min(0.85, Math.max(0.55, s)), Math.min(0.60, Math.max(0.48, l)));
                }
                resolve({ a, b });
            } catch {
                resolve(DEFAULT_PALETTE);
            }
        };
        img.onerror = () => resolve(DEFAULT_PALETTE);
        img.src = imageUrl;
    });
}

// Toast notification component
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
    useEffect(() => {
        const timer = setTimeout(onClose, 2000);
        return () => clearTimeout(timer);
    }, [onClose]);

    return (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-full z-50 animate-fade-in-up" style={{ background: 'rgba(20,20,22,0.92)', backdropFilter: 'blur(8px)', border: `1px solid ${message.includes('★6') || message.includes('TIMELESS') ? 'rgba(212,175,55,0.55)' : 'rgba(255,255,255,0.16)'}`, color: message.includes('★6') || message.includes('TIMELESS') ? '#e3c878' : '#f5f5f4' }}>
            {message}
        </div>
    );
}

// Format milliseconds as m:ss
function formatTime(ms: number) {
    const totalSeconds = Math.max(0, Math.floor(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

// Progress bar with local interpolation between polls.
// Keeps its own tick state so the 500ms updates re-render only this component.
// Circular score ring overlaid on the jacket corner. Scores have no cap
// (star6 can exceed 100), so over-100 draws a gold second lap on top.
function ScoreRing({ score }: { score: number }) {
    const [shown, setShown] = useState(score);
    const prevRef = useRef(score);
    useEffect(() => {
        const from = prevRef.current;
        prevRef.current = score;
        if (from === score) { setShown(score); return; }
        const t0 = performance.now();
        let raf = 0;
        const tick = (t: number) => {
            const k = Math.min(1, (t - t0) / 600);
            setShown(from + (score - from) * (1 - Math.pow(1 - k, 3)));
            if (k < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(raf);
    }, [score]);
    const C = 2 * Math.PI * 19;
    const lap1 = Math.min(100, Math.max(0, shown)) / 100;
    const lap2 = Math.min(20, Math.max(0, shown - 100)) / 100;
    return (
        <div className="absolute -bottom-2 -right-2 w-11 h-11 min-[560px]:w-14 min-[560px]:h-14 rounded-full flex items-center justify-center rotate-2"
            style={{ background: 'rgba(20,16,12,0.82)', backdropFilter: 'blur(8px)', border: '1px solid rgba(255,255,255,0.35)', boxShadow: '0 4px 14px rgba(0,0,0,0.5)' }}
            title={`Album score ${score}`}>
            <svg viewBox="0 0 44 44" className="absolute inset-0 w-full h-full -rotate-90">
                <circle cx="22" cy="22" r="19" fill="none" stroke="rgba(255,255,255,0.15)" strokeWidth="3.5" />
                <circle cx="22" cy="22" r="19" fill="none" stroke="var(--acc-a)" strokeWidth="3.5" strokeLinecap="round"
                    strokeDasharray={`${C * lap1} ${C}`} style={{ filter: 'drop-shadow(0 0 4px var(--acc-a))' }} />
                {lap2 > 0 && (
                    <circle cx="22" cy="22" r="19" fill="none" stroke="#fbbf24" strokeWidth="3.5" strokeLinecap="round"
                        strokeDasharray={`${C * lap2} ${C}`} style={{ filter: 'drop-shadow(0 0 5px #fbbf24)' }} />
                )}
            </svg>
            <span className={`relative font-bold text-[13px] min-[560px]:text-base tabular-nums ${score >= 100 ? 'text-amber-300' : 'text-white'}`}>
                <NumberFlow value={Math.round(score)} format={{ maximumFractionDigits: 0 }}
                    transformTiming={{ duration: 600, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' }}
                    spinTiming={{ duration: 600, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' }}
                    respectMotionPreference />
            </span>
        </div>
    );
}

function TrackProgress({ trackId, progressMs, durationMs, isPlaying }: {
    trackId: string;
    progressMs: number;
    durationMs: number;
    isPlaying: boolean;
}) {
    const [displayMs, setDisplayMs] = useState(progressMs || 0);
    const lastTickRef = useRef(Date.now());

    // Resync to the server value whenever a poll / full fetch delivers one
    useEffect(() => {
        setDisplayMs(progressMs || 0);
        lastTickRef.current = Date.now();
    }, [trackId, progressMs]);

    // Advance locally while playing, based on wall-clock diff (background-tab safe)
    useEffect(() => {
        if (!isPlaying) return;
        lastTickRef.current = Date.now();
        const interval = setInterval(() => {
            const now = Date.now();
            const delta = now - lastTickRef.current;
            lastTickRef.current = now;
            setDisplayMs(prev => {
                const next = prev + delta;
                return durationMs > 0 ? Math.min(next, durationMs) : next;
            });
        }, 500);
        return () => clearInterval(interval);
    }, [isPlaying, durationMs]);

    const percent = durationMs > 0 ? Math.min(100, (displayMs / durationMs) * 100) : 0;
    const pastThird = percent >= 100 / 3;

    return (
        <div className="np-progress-inner px-1 py-1">
            <div className="relative rich-track rounded-full"><div className="absolute -inset-y-3 inset-x-0" />
                <div
                    className={`h-full rounded-full transition-[width] duration-300 acc-bar ${pastThird ? 'acc-bar-hot' : ''}`}
                    style={{ width: `${percent}%` }}
                />
                {/* 1/3 marker */}
                <div className="absolute top-0 bottom-0 w-px bg-white/40" style={{ left: '33.333%' }} />
                <div className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${percent}%`, background: 'var(--acc-a, #fff)' }} />
            </div>
            <div className="np-progress-times flex justify-between mt-1">
                <span className={`text-[11px] font-mono ${pastThird ? 'acc-text font-bold' : 'text-gray-400'}`}>{formatTime(displayMs)}</span>
                <span className="text-[11px] text-gray-500 font-mono">{durationMs > 0 ? formatTime(durationMs) : '--:--'}</span>
            </div>
        </div>
    );
}

export default function NowPlaying() {
    const [track, setTrack] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [controlLoading, setControlLoading] = useState(false);
    const [rating, setRating] = useState(0);
    const [error, setError] = useState('');
    const [queuedTracks, setQueuedTracks] = useState<Set<string>>(new Set());
    const [toast, setToast] = useState<string | null>(null);
    const [autoNext, setAutoNext] = useState(false);
    const currentRowRef = useRef<HTMLDivElement | null>(null);

    // Hand mode for tablet layout (deck column side), persisted
    const [hand, setHand] = useState<'right' | 'left'>('right');
    const [statsSlot, setStatsSlot] = useState<HTMLElement | null>(null);
    useEffect(() => { setStatsSlot(document.getElementById('np-stats-slot')); }, []);
    useEffect(() => {
        const saved = localStorage.getItem('np-hand');
        if (saved === 'left' || saved === 'right') setHand(saved);
    }, []);

    // Stats period toggle for the pill (today / month), persisted
    const [period, setPeriod] = useState<'today' | 'month'>('today');
    useEffect(() => {
        const saved = localStorage.getItem('np-period');
        if (saved === 'today' || saved === 'month') setPeriod(saved);
    }, []);

    // A-dark theme palette (extracted from the current album artwork)
    const [palette, setPalette] = useState(DEFAULT_PALETTE);
    useEffect(() => {
        if (!track?.image) return;
        let cancelled = false;
        extractPalette(track.image).then(p => { if (!cancelled) setPalette(p); });
        return () => { cancelled = true; };
    }, [track?.image]);

    // Track ID to detect song changes
    const lastTrackIdRef = useRef<string | null>(null);

    // Polling guards: in-flight flag, last poll timestamp, full-fetch sequence
    const lastPollAtRef = useRef(0);
    const pollInFlightRef = useRef(false);
    const pollStartedAtRef = useRef(0);
    const hiddenAtRef = useRef(0);
    const fetchSeqRef = useRef(0);
    const lastCollectAtRef = useRef(0);

    // Refs for keyboard shortcut (avoid re-registering listeners on every render)
    const trackRef = useRef<any>(null);
    const autoNextRef = useRef(false);
    const isProcessingRef = useRef(false);
    const [ratingFlash, setRatingFlash] = useState(false);
    const [showShortcuts, setShowShortcuts] = useState(false);

    const showToast = (message: string) => setToast(message);
    const closeToast = useCallback(() => setToast(null), []);

    // Fetch with a hard timeout: a request that hangs (suspended network
    // in a background tab, a stalled connection) must never wedge the
    // polling loop - without this, one stuck request latches the
    // in-flight guard and the display stops following the audio for good.
    const fetchWithTimeout = async (url: string, ms = 10000, init?: RequestInit): Promise<Response> => {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), ms);
        try {
            return await fetch(url, { ...init, signal: ctrl.signal, cache: 'no-store' });
        } finally {
            clearTimeout(timer);
        }
    };

    // App-side plays collection (hybrid collection: this is the real-time
    // half, the GitHub Action collector is the safety net for listening
    // done while the app is closed). Best-effort and throttled to once
    // per 10s; failures are ignored because the Action catches up.
    const collectPlays = async (): Promise<void> => {
        const now = Date.now();
        if (now - lastCollectAtRef.current < 10000) return;
        lastCollectAtRef.current = now;
        try {
            const ctrl = new AbortController();
            const timer = setTimeout(() => ctrl.abort(), 3000);
            try {
                await fetch('/api/plays/collect', {
                    method: 'POST',
                    signal: ctrl.signal,
                    cache: 'no-store',
                });
            } finally {
                clearTimeout(timer);
            }
        } catch {
            // ignore - the Action safety net covers it
        }
    };

    // Collect before a full fetch so the counts already include the
    // just-finished track, but never block the display switch for more
    // than 1.2s on a slow collect.
    const collectPlaysBounded = async (): Promise<void> => {
        await Promise.race([
            collectPlays(),
            new Promise<void>((resolve) => setTimeout(resolve, 1200)),
        ]);
    };

    // Full data fetch (heavy - called only when track changes).
    // Returns the id of the track it actually put on screen, or null when
    // nothing was applied (error, timeout, discarded as stale) - callers
    // that marked a track change as seen use this to un-consume the
    // change and let a later poll retry.
    const fetchFullTrackData = async (): Promise<string | null> => {
        const seq = ++fetchSeqRef.current;
        try {
            // 20s (not the 10s default): this route is heavy and two
            // sessions fetching at once pushed it past 10s on 2026-12-05,
            // aborting the phone's fetch and freezing its display.
            const res = await fetchWithTimeout('/api/player/now-playing', 20000);
            if (res.status === 401) {
                setError('Please login');
                return null;
            }
            if (!res.ok) {
                // Transient API error: keep the current display instead of
                // treating the error body as "nothing playing"
                return null;
            }
            const data = await res.json();
            // A newer fetch has started since this one: discard this stale result
            if (seq !== fetchSeqRef.current) {
                return null;
            }
            if (!data.id) {
                // Nothing playing at all. A paused track still comes with an
                // id (and is_playing: false) - keep it on screen in that case.
                setTrack(null);
                lastTrackIdRef.current = null;
                return null;
            } else {
                setTrack(data);
                setRating(data.rating || 0);
                lastTrackIdRef.current = data.id;
                return data.id;
            }
        } catch (e) {
            console.error(e);
            return null;
        } finally {
            if (seq === fetchSeqRef.current) {
                setLoading(false);
            }
        }
    };

    // Minimal poll (lightweight - called every 15 seconds, and on return to foreground)
    const pollTrack = async (): Promise<string | null | undefined> => {
        if (pollInFlightRef.current) {
            // Safety valve: a poll stuck for over 20s is treated as dead
            // and the latch is released, so polling can never stop forever
            if (Date.now() - pollStartedAtRef.current < 20000) {
                return undefined;
            }
            pollInFlightRef.current = false;
        }
        pollInFlightRef.current = true;
        pollStartedAtRef.current = Date.now();
        lastPollAtRef.current = Date.now();
        try {
            const res = await fetchWithTimeout('/api/player/now-playing?minimal=true');
            if (res.status === 401) {
                setError('Please login');
                return undefined;
            }
            if (!res.ok) {
                return undefined;
            }
            const data = await res.json();
            const prevTrackId = lastTrackIdRef.current;

            if (!data.id) {
                // Nothing playing at all (paused tracks have an id - keep them)
                // Playback just stopped: collect the final track promptly
                if (prevTrackId) void collectPlays();
                setTrack(null);
                lastTrackIdRef.current = null;
                return null;
            }

            // Check if track changed
            if (data.id !== prevTrackId) {
                // Mark as seen BEFORE the heavy full fetch: otherwise the
                // retry polls keep re-detecting the same change and spawn
                // duplicate full fetches that discard each other's results
                // (fetchSeq guard), delaying the UI switch by seconds.
                lastTrackIdRef.current = data.id;
                // Track changed - collect the just-finished play first
                // (bounded wait) so the counts in the full fetch already
                // include it, then fetch full data
                await collectPlaysBounded();
                const appliedId = await fetchFullTrackData();
                if (appliedId !== data.id) {
                    // The full fetch did not put the new track on screen
                    // (timeout / error / discarded). Un-consume the change
                    // so the next poll re-detects it and retries, instead
                    // of the display staying on the old track forever
                    // (the 2026-12-05 09:00 phone freeze).
                    lastTrackIdRef.current = prevTrackId;
                }
            } else if (trackRef.current && trackRef.current.id !== data.id) {
                // Safety net: the change marker says "same track", but the
                // track actually on screen is a different one (an earlier
                // full fetch failed after the change was marked seen).
                // Re-fetch full data so the display resyncs within one
                // poll cycle instead of staying on the old track.
                await fetchFullTrackData();
            } else {
                // Same track - just update playback state (only if the
                // display still shows that track; a provisional next-track
                // display must not receive the old track's progress)
                setTrack((prev: any) => prev && prev.id === data.id ? {
                    ...prev,
                    is_playing: data.is_playing,
                    progress_ms: data.progress_ms,
                    ...(data.shuffle_state !== undefined ? { shuffle_state: data.shuffle_state } : {})
                } : prev);
            }
            return data.id;
        } catch (e) {
            console.error(e);
            return undefined;
        } finally {
            pollInFlightRef.current = false;
        }
    };

    // Poll until the track id actually changes (Spotify propagation lag).
    // Used after next/previous and at the predicted natural end of a track.
    const waitForTrackChange = async (prevId: string | null) => {
        // Spotify's currently-playing view can lag ~10s behind the actual
        // (instant) audio switch, so keep checking for about 12 seconds
        // before falling back to the regular 15s poll.
        for (let i = 0; i < 9; i++) {
            const id = await pollTrack();
            if (id && id !== prevId) {
                return true;
            }
            if (i < 8) await new Promise(r => setTimeout(r, 1200));
        }
        // Detection missed (e.g. polls were starved while backgrounded):
        // force one full fetch so the display resyncs with the audio
        // instead of staying on the old track.
        await fetchFullTrackData();
        return false;
    };

    const handleRate = useCallback(async (star: number) => {
        try { navigator.vibrate?.(8); } catch {}
        // Guard: prevent duplicate execution from rapid key presses
        if (isProcessingRef.current) return;
        isProcessingRef.current = true;

        setRating(star);
        const currentTrack = trackRef.current;
        if (!currentTrack) {
            isProcessingRef.current = false;
            return;
        }

        // Flash effect for visual feedback (especially useful for keyboard shortcuts)
        setRatingFlash(true);
        setTimeout(() => setRatingFlash(false), 300);

        // Optimistic UI update for album tracks and score
        const trackPoints: Record<number, number> = { 1: 0, 2: 10, 3: 60, 4: 80, 5: 100, 6: 120 };
        const updatedAlbumTracks = currentTrack.album_tracks?.map((t: any) =>
            t.id === currentTrack.id ? { ...t, rating: star } : t
        ) || [];

        let totalPoints = 0;
        const includedTracks = updatedAlbumTracks.filter((t: any) => !t.excluded);
        includedTracks.forEach((t: any) => {
            totalPoints += trackPoints[t.rating] || 0;
        });
        const newAlbumScore = includedTracks.length > 0
            ? parseFloat((totalPoints / Math.max(updatedAlbumTracks.length - (updatedAlbumTracks.length - includedTracks.length), includedTracks.length)).toFixed(1))
            : 0;

        setTrack((prev: any) => prev && prev.id === currentTrack.id ? {
            ...prev,
            rating: star,
            album_tracks: updatedAlbumTracks,
            album_score: newAlbumScore
        } : prev);

        const isAutoNext = autoNextRef.current;
        const ratingLabel = star === 6 ? '★6 TIMELESS' : `${star} ★`;
        showToast(isAutoNext ? `Rated ${ratingLabel} — Skipping...` : `Rated ${ratingLabel}`);

        const prevRating = currentTrack.rating || 0;
        const prevAlbumTracks = currentTrack.album_tracks;
        const prevAlbumScore = currentTrack.album_score;
        try {
            const res = await fetchWithTimeout('/api/player/like', 10000, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ track: currentTrack, rating: star })
            });
            if (!res.ok) throw new Error(`like failed: ${res.status}`);

            // Auto-next after rating
            if (isAutoNext) {
                await new Promise(resolve => setTimeout(resolve, 500));
                await handleControl('next');
            }
        } catch (e) {
            console.error("Failed to rate", e);
            // Roll back the optimistic update so the display never shows
            // a rating that was not saved (only if still on the same track)
            if (trackRef.current?.id === currentTrack.id) setRating(prevRating);
            setTrack((prev: any) => prev && prev.id === currentTrack.id ? {
                ...prev,
                rating: prevRating,
                album_tracks: prevAlbumTracks,
                album_score: prevAlbumScore
            } : prev);
            showToast('評価の保存に失敗したよ');
        } finally {
            // Release lock after a short delay to prevent rapid re-triggering
            setTimeout(() => {
                isProcessingRef.current = false;
            }, 500);
        }
    }, []);  // No dependencies - uses refs for latest state

    const handleControl = async (action: 'play' | 'pause' | 'next' | 'previous') => {
        try { navigator.vibrate?.(8); } catch {}
        if (controlLoading) return;
        setControlLoading(true);
        const prevId = lastTrackIdRef.current;

        if (action === 'play' || action === 'pause') {
            setTrack((prev: any) => prev ? { ...prev, is_playing: action === 'play' } : prev);
        }

        try {
            const res = await fetchWithTimeout('/api/player/control', 10000, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action })
            });

            if (!res.ok) {
                const data = await res.json();
                alert(`Playback Error: ${data.error}`);
                fetchFullTrackData();
                return;
            }

            if (action === 'next' || action === 'previous') {
                // Give Spotify a moment to start switching, then poll until
                // the track id actually changes (control stays locked meanwhile)
                await new Promise(r => setTimeout(r, 300));
                await waitForTrackChange(prevId);
            } else {
                setTimeout(fetchFullTrackData, 1000);
            }
        } catch (e) {
            console.error("Control failed", e);
            fetchFullTrackData();
        } finally {
            setControlLoading(false);
        }
    };

    const handleSaveAlbum = useCallback(async () => {
        const currentTrack = trackRef.current;
        if (!currentTrack) return;
        try {
            const res = await fetchWithTimeout('/api/player/save-album', 10000, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ track: currentTrack })
            });
            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.error || 'Failed to save');
            }
            const data = await res.json();
            // Toggle the state based on response
            setTrack((prev: any) => prev ? { ...prev, is_album_saved: data.is_featured } : prev);
            showToast(data.is_featured ? 'Album Saved! ❤️' : 'Album Removed 💔');
        } catch (e: any) {
            console.error("Failed to save album", e);
            alert(`Error: ${e.message}`);
        }
    }, []);  // No dependencies - uses trackRef for latest state

    const handleAddToQueue = async (uri: string) => {
        try {
            const res = await fetchWithTimeout('/api/player/queue', 10000, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uri })
            });
            if (!res.ok) {
                const err = await res.json();
                throw new Error(err.error || 'Failed to add to queue');
            }
            setQueuedTracks(prev => new Set(prev).add(uri));
            showToast('Added to Queue!');
            setTimeout(() => {
                setQueuedTracks(prev => {
                    const newSet = new Set(prev);
                    newSet.delete(uri);
                    return newSet;
                });
            }, 2000);
        } catch (e: any) {
            console.error("Failed to add to queue", e);
            alert(`Error: ${e.message}`);
        }
    };
    const handleToggleExcluded = async (t: any) => {
        const next = !t.excluded;
        setTrack((prev: any) => prev ? { ...prev, album_tracks: prev.album_tracks?.map((x: any) => x.id === t.id ? { ...x, excluded: next } : x) } : prev);
        try {
            const res = await fetch('/api/song-excluded', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track_id: t.id, album_id: trackRef.current?.album_id, title: t.name, album_title: trackRef.current?.album, artist: trackRef.current?.artist, artist_id: trackRef.current?.artist_id, excluded: next }) });
            if (!res.ok) throw new Error('failed');
            showToast(next ? '採点対象外にしたよ' : '採点対象に戻したよ');
        } catch {
            setTrack((prev: any) => prev ? { ...prev, album_tracks: prev.album_tracks?.map((x: any) => x.id === t.id ? { ...x, excluded: t.excluded } : x) } : prev);
            showToast('対象外の変更に失敗したよ');
        }
    };


    // Keep refs in sync with state
    useEffect(() => {
        trackRef.current = track;
    }, [track]);
    useEffect(() => {
        autoNextRef.current = autoNext;
    }, [autoNext]);

    useEffect(() => {
        // Initial full fetch - collect first (bounded) so counts are
        // fresh on open even after listening with the app closed
        void (async () => {
            await collectPlaysBounded();
            fetchFullTrackData();
        })();
        const interval = setInterval(() => {
            // If the timer was throttled / the page was frozen, the gap
            // since the last poll start grows far beyond the 15s cadence.
            pollTrack();
        }, 15000); // Lightweight polling

        // Poll immediately when returning to the foreground (background tabs throttle timers)
        const onVisible = () => {
            if (document.visibilityState === 'hidden') {
                hiddenAtRef.current = Date.now();
                return;
            }
            if (document.visibilityState !== 'visible') return;
            // Away for a while: the track may have changed more than once
            // in the background - resync with a full fetch, not just a poll
            if (hiddenAtRef.current && Date.now() - hiddenAtRef.current > 10000) {
                hiddenAtRef.current = 0;
                void (async () => {
                    await collectPlaysBounded();
                    fetchFullTrackData();
                })();
            } else if (Date.now() - lastPollAtRef.current > 3000) {
                pollTrack();
            }
        };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);

        return () => {
            clearInterval(interval);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, []);

    // Keep the currently playing row visible in the album list
    useEffect(() => {
        currentRowRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, [track?.id]);

    // Predict the natural end of the track and refresh right then,
    // instead of waiting for the next 15s poll.
    useEffect(() => {
        if (!track?.id || !track.is_playing) return;
        const duration = track.duration_ms || 0;
        const progress = track.progress_ms || 0;
        if (duration <= 0) return;
        const remaining = duration - progress;
        if (remaining <= 0) {
            return;
        }
        const prevId = track.id;
        const timer = setTimeout(() => {
            waitForTrackChange(prevId);
        }, remaining + 800);
        return () => clearTimeout(timer);
    }, [track?.id, track?.is_playing, track?.progress_ms, track?.duration_ms]);

    // Keyboard shortcuts: 1-6 rate, Space play/pause, arrows prev/next,
    // H heart, T AlbumTank, Q queue, ? help. Alt+1-6 / Alt+S kept as aliases.
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.target instanceof HTMLElement) {
                if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable) {
                    return;
                }
            }
            if (e.repeat || e.ctrlKey || e.metaKey) return;
            const key = e.key.toLowerCase();
            if (['1', '2', '3', '4', '5', '6'].includes(key)) {
                e.preventDefault();
                handleRate(parseInt(key, 10));
            } else if (key === ' ' && !e.altKey) {
                e.preventDefault();
                handleControl(trackRef.current?.is_playing ? 'pause' : 'play');
            } else if (key === 'arrowright' || key === 'arrowleft') {
                e.preventDefault();
                if (e.shiftKey && trackRef.current) {
                    const delta = key === 'arrowright' ? 10000 : -10000;
                    const pos = Math.max(0, (trackRef.current.progress_ms || 0) + delta);
                    fetchWithTimeout('/api/player/control', 10000, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ action: 'seek', position_ms: pos }),
                    }).catch(() => {});
                } else {
                    handleControl(key === 'arrowright' ? 'next' : 'previous');
                }
            } else if (key === 'h' || (e.altKey && key === 's')) {
                e.preventDefault();
                handleSaveAlbum();
            } else if (key === 'q' && trackRef.current?.uri) {
                e.preventDefault();
                handleAddToQueue(trackRef.current.uri);
            } else if (key === 't' && trackRef.current?.id) {
                e.preventDefault();
                fetchWithTimeout('/api/album-tank', 10000, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ track_ids: [trackRef.current.id] }),
                }).then(() => showToast('Added to AlbumTank!')).catch(() => showToast('AlbumTank追加に失敗したよ'));
            } else if (key === 'r') {
                e.preventDefault();
                setAutoNext((v) => { showToast(v ? 'Rate & Next OFF' : 'Rate & Next ON'); return !v; });
            } else if (key === 'm' && trackRef.current?.album_id) {
                e.preventDefault();
                const t = trackRef.current;
                fetch(`/api/mute-album?album_id=${encodeURIComponent(t.album_id)}`)
                    .then((res) => res.json())
                    .then((data) => fetch('/api/mute-album', {
                        method: 'POST', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ album_id: t.album_id, album_name: t.album ?? '', muted: !data.muted }),
                    }).then(() => showToast(!data.muted ? 'アルバムをミュートしたよ' : 'ミュートを解除したよ')))
                    .catch(() => showToast('ミュート変更に失敗したよ'));
            } else if (key === 'x' && trackRef.current?.id) {
                e.preventDefault();
                const cur = trackRef.current.album_tracks?.find((t: any) => t.id === trackRef.current.id);
                if (cur) handleToggleExcluded(cur);
            } else if (key === 'd') {
                window.location.href = '/discover';
            } else if (key === 'b') {
                window.location.href = '/best';
            } else if (key === 'a') {
                window.location.href = '/awards';
            } else if (key === 'g') {
                e.preventDefault();
                fetchWithTimeout('/api/player/control', 10000, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ action: 'play_context', context_uri: 'spotify:playlist:6rLNo5wRAXwDSzyGwQQRsB' }),
                }).then(() => showToast('AlbumTank再生開始')).catch(() => showToast('再生開始に失敗したよ'));
            } else if (key === '?') {
                e.preventDefault();
                setShowShortcuts((v) => !v);
            } else if (key === 'escape') {
                setShowShortcuts(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleRate, handleSaveAlbum]);

    if (error === 'Please login') {
        return (
            <div className="p-6 bg-gray-900 rounded-xl text-center">
                <p className="text-gray-400 mb-4">Please login to see player</p>
                <a href="/api/auth/login" className="px-6 py-2 bg-green-600 rounded-full text-white font-bold hover:bg-green-500">
                    Login with Spotify
                </a>
            </div>
        )
    }

    if (loading) {
        return (
            <div aria-label="loading" className="p-3 min-[560px]:p-6 bg-[#1c1714] rounded-2xl min-[560px]:rounded-3xl border border-transparent sm:border-white/[0.06] max-w-lg min-[560px]:max-w-5xl mx-auto w-full">
                <div className="flex items-center gap-2 text-[11px] text-white/60 tracking-[0.06em]">
                    <Loader2 size={13} strokeWidth={1.5} className="animate-spin text-white/50" /> Syncing Playback
                </div>
                <div className="mt-2 dd-loading-track">
                    <div className="dd-loading-slide" />
                </div>
                <div className="animate-pulse">
                    <div className="mt-3 flex gap-3">
                        <span className="relative h-24 w-24 shrink-0 rounded-lg border border-white/[0.08] bg-white/[0.05]">
                            <span className="absolute -bottom-2 -right-2 h-10 w-10 rounded-full border border-white/[0.08] bg-white/[0.06]" />
                        </span>
                        <span className="min-w-0 flex-1 space-y-2 pt-1">
                            <span className="block h-5 w-4/5 rounded bg-white/[0.07]" />
                            <span className="block h-4 w-2/5 rounded bg-white/[0.05]" />
                            <span className="block h-3 w-3/5 rounded bg-white/[0.04]" />
                            <span className="flex gap-1.5 pt-1">
                                <span className="h-5 w-16 rounded-full border border-white/[0.07] bg-white/[0.03]" />
                                <span className="h-5 w-20 rounded-full border border-white/[0.07] bg-white/[0.03]" />
                            </span>
                        </span>
                    </div>
                    <div className="mt-4 flex justify-center gap-3">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <span key={i} className="h-8 w-8 rounded-full bg-white/[0.05]" />
                        ))}
                    </div>
                    <div className="mt-3 flex justify-center gap-2.5">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <span key={i} className="h-12 w-12 rounded-full border border-white/[0.07] bg-white/[0.03]" />
                        ))}
                    </div>
                    <div className="mt-4 h-[3px] rounded-full bg-white/[0.08]" />
                    <div className="mt-4 flex items-center justify-center gap-6">
                        <span className="h-8 w-8 rounded-full bg-white/[0.04]" />
                        <span className="h-16 w-16 rounded-full border border-white/[0.08] bg-white/[0.05]" />
                        <span className="h-8 w-8 rounded-full bg-white/[0.04]" />
                    </div>
                    <div className="mt-4 border-t border-white/[0.06]">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <div key={i} className="flex items-center gap-3 py-3 border-b border-white/[0.06]">
                                <span className="h-3 w-4 rounded bg-white/[0.05]" />
                                <span className="h-3.5 flex-1 max-w-[55%] rounded bg-white/[0.06]" />
                                <span className="ml-auto h-3 w-14 rounded bg-white/[0.04]" />
                            </div>
                        ))}
                    </div>
                    <div className="mt-3 flex items-center gap-4 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-3.5">
                        <span className="h-3.5 w-14 rounded bg-white/[0.06]" />
                        <span className="h-3.5 w-14 rounded bg-white/[0.05]" />
                        <span className="h-3.5 w-20 rounded bg-white/[0.04]" />
                        <span className="ml-auto h-6 w-24 rounded-full bg-white/[0.05]" />
                    </div>
                </div>
            </div>
        );
    }

    if (!track) {
        return (
            <div className="p-6 bg-gray-900 rounded-xl flex flex-col items-center justify-center min-h-[400px]">
                <h2 className="text-xl text-gray-500 font-medium">Not Playing</h2>
                <p className="text-gray-600">Start playing music on Spotify to see it here.</p>
            </div>
        );
    }

    // Tablet (Xiaomi Pad Mini) layout: view column / deck column assignment
    const colView = hand === 'right' ? 'min-[560px]:col-start-1' : 'min-[560px]:col-start-2';
    const colDeck = hand === 'right' ? 'min-[560px]:col-start-2' : 'min-[560px]:col-start-1';
    const gridCols = hand === 'right'
        ? 'min-[560px]:grid-cols-[minmax(0,1fr)_260px] min-[901px]:grid-cols-[minmax(0,1fr)_320px]'
        : 'min-[560px]:grid-cols-[260px_minmax(0,1fr)] min-[901px]:grid-cols-[320px_minmax(0,1fr)]';

    // Duration for the progress bar: direct field, or the current track's entry in album_tracks
    const durationMs = track.duration_ms
        ?? track.album_tracks?.find((t: any) => t.id === track.id)?.duration_ms
        ?? 0;

    return (
        <div className={`flex flex-col min-[560px]:grid gap-0 min-[560px]:gap-4 p-3 min-[560px]:p-6 bg-[#171310] rounded-2xl min-[560px]:rounded-3xl border-2 border-transparent sm:border-white/[0.06] shadow-2xl transition-colors duration-700 max-w-lg min-[560px]:max-w-5xl min-[901px]:max-w-6xl mx-auto np-root ${gridCols}`}
            style={{
                backgroundColor: '#171310',
                backgroundImage: `radial-gradient(rgba(245,239,230,0.03) 1.2px, transparent 1.3px), linear-gradient(155deg, ${palette.a}29, transparent 55%), linear-gradient(25deg, ${palette.b}21, transparent 60%)`,
                backgroundSize: '18px 18px, auto, auto',
                fontFamily: "'M PLUS Rounded 1c', 'Hiragino Maru Gothic ProN', sans-serif",
                ['--acc-a' as any]: palette.a,
                ['--acc-b' as any]: palette.b,
            }}>
            {/* Toast Notification */}
            {showShortcuts && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setShowShortcuts(false)}>
                    <div className="rounded-2xl border border-white/15 bg-[#1c1712] p-5 text-sm text-[#f5efe6] shadow-2xl" onClick={(e) => e.stopPropagation()}>
                        <div className="mb-3 font-bold">ショートカット</div>
                        <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                            <span>1〜6</span><span>星付け</span>
                            <span>Space</span><span>再生 / 一時停止</span>
                            <span>← / →</span><span>前 / 次の曲</span>
                            <span>H</span><span>ハート（アルバム保存）</span>
                            <span>T</span><span>AlbumTankへ追加</span>
                            <span>Q</span><span>キューへ追加</span>
                            <span>R</span><span>Rate &amp; Next 切替</span>
                            <span>M</span><span>アルバムをミュート</span>
                            <span>X</span><span>採点除外トグル</span>
                            <span>Shift+←/→</span><span>10秒戻し / 送り</span>
                            <span>D / B / A</span><span>発掘 / ベスト / アワード</span>
                            <span>G</span><span>AlbumTank再生</span>
                            <span>?</span><span>この一覧（Escで閉じる）</span>
                        </div>
                    </div>
                </div>
            )}
            {toast && <Toast message={toast} onClose={closeToast} />}
            <style>{`
                @import url('https://fonts.googleapis.com/css2?family=M+PLUS+Rounded+1c:wght@500;700;800&display=swap');
                .acc-bar { background: var(--acc-a); }
                .acc-bar-hot { background: color-mix(in srgb, var(--acc-a) 82%, #ffffff); }
                .acc-text { color: var(--acc-a); }
                .acc-soft { background: color-mix(in srgb, var(--acc-a) 16%, transparent); color: var(--acc-a); }
                .acc-active { background: color-mix(in srgb, var(--acc-a) 30%, transparent); color: #fff; border: 1px solid color-mix(in srgb, var(--acc-a) 55%, transparent); }
                .acc-overlay { background: color-mix(in srgb, var(--acc-a) 30%, transparent); }
                .acc-border { border-color: var(--acc-a); }
                .acc-hover:hover { color: var(--acc-a); }
                .group:hover .acc-group-hover { color: var(--acc-a); }

                /* Liquid glass trial: deck panel + buttons */
                .glass-deck { background: rgba(255,255,255,0.03); border: 1px solid rgba(255,255,255,0.10) !important; box-shadow: none; }
                .glass-btn { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.12) !important; box-shadow: none; color: #e7e5e4; }
                .glass-btn:hover { background: rgba(255,255,255,0.09); color: #fff; }
                .glass-play { color: rgba(255,255,255,0.92) !important; background: color-mix(in srgb, var(--acc-a) 28%, rgba(255,255,255,0.06)); border: 1px solid rgba(255,255,255,0.14); box-shadow: none; }
                .glass-list-row { background: transparent; border: none; border-bottom: 1px solid rgba(255,255,255,0.06); box-shadow: none; }

                .rich-star { background: linear-gradient(180deg, #fff7cc 0%, #fde047 38%, #f59e0b 78%, #b45309 100%); -webkit-background-clip: text; background-clip: text; color: transparent; filter: drop-shadow(0 2px 3px rgba(0,0,0,0.55)) drop-shadow(0 0 10px rgba(250,204,21,0.55)); }
                .rich-badge { background: linear-gradient(155deg, rgba(255,255,255,0.14), rgba(255,255,255,0.06)); border: 1px solid rgba(255,255,255,0.16); box-shadow: inset 0 1px 0 rgba(255,255,255,0.22); color: rgba(255,255,255,0.78); backdrop-filter: blur(10px) saturate(1.4); -webkit-backdrop-filter: blur(10px) saturate(1.4); }
                .rich-score { background: linear-gradient(155deg, color-mix(in srgb, var(--acc-a) 42%, rgba(255,255,255,0.28)), color-mix(in srgb, var(--acc-a) 18%, transparent)); border: 1px solid color-mix(in srgb, var(--acc-a) 65%, white); box-shadow: inset 0 1px 0 rgba(255,255,255,0.55), 0 3px 10px color-mix(in srgb, var(--acc-a) 35%, transparent); backdrop-filter: blur(10px) saturate(1.6); -webkit-backdrop-filter: blur(10px) saturate(1.6); }
                .rich-track { background: rgba(255,255,255,0.11); border: none; box-shadow: none; height: 4px; }
                .acc-bar { position: relative; }

                .track-action-btn { width: 32px; height: 32px; padding: 0; border: none; background: transparent; border-radius: 50%; position: relative; color: rgba(255,255,255,0.6); display: inline-flex; align-items: center; justify-content: center; transition: background-color 0.15s, color 0.15s; }
                .track-action-btn:hover, .track-action-btn:active { background: rgba(255,255,255,0.12); color: #fff; }
                .track-action-btn.is-excluded { background: rgba(249,115,22,0.85); color: #fff; }
                .np-list-scroll { -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 16px, black calc(100% - 16px), transparent 100%); mask-image: linear-gradient(to bottom, transparent 0%, black 16px, black calc(100% - 16px), transparent 100%); padding-top: 10px; padding-bottom: 10px; }
                .glass-list-row.is-playing { position: relative; background: color-mix(in srgb, var(--acc-a) 12%, transparent); }
                .glass-list-row.is-playing::before { content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 3px; border-radius: 0 3px 3px 0; background: var(--acc-a); }
                .rich-score { color: color-mix(in srgb, var(--acc-a) 55%, white) !important; }

                .np-root { position: relative; box-shadow: inset 0 1px 0 rgba(255,255,255,0.16), 0 18px 44px rgba(0,0,0,0.5); }
                .np-root::before { content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; opacity: 0.035; background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='140' height='140' filter='url(%23n)'/%3E%3C/svg%3E"); }
                .glass-btn:active, .glass-play:active, .track-action-btn:active { transform: scale(0.94); box-shadow: inset 0 2px 6px rgba(0,0,0,0.6), inset 0 1px 0 rgba(255,255,255,0.10); }
                .np-jacket { position: relative; box-shadow: 0 6px 18px rgba(0,0,0,0.4) !important; border: 1px solid rgba(255,255,255,0.16); }
                .np-jacket::after { content: ""; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; background: linear-gradient(125deg, rgba(255,255,255,0.07) 0%, transparent 40%); }

                .glass-list-row:last-child { border-bottom: none; }
                .track-action-btn { align-self: center; }
                .track-action-btn::before { content: ""; position: absolute; inset: -6px 0; }
                .tap-y { position: relative; }
                .tap-y::after { content: ""; position: absolute; inset: -4px 0; }
                .np-stats-compact { display: none; }
                /* Phone landscape only: one-screen compact layout */
                @media (orientation: landscape) and (max-height: 500px) {
                    .np-root { height: 100%; grid-template-columns: 48% 52% !important; grid-template-rows: auto minmax(0,1fr) !important; padding: 8px !important; gap: 8px !important; max-width: none !important; }
                    .np-header { grid-column: 1 !important; grid-row: 1 !important; min-height: 0; }
                    .np-jacket { width: 72px !important; height: 72px !important; }
                    .np-deck { grid-column: 1 !important; grid-row: 2 !important; padding: 8px !important; gap: 8px !important; flex-direction: row !important; flex-wrap: wrap; align-content: flex-start; min-height: 0; }
                    .np-spacer { display: none !important; }
                    .np-progress { order: 1 !important; flex: 1 1 100%; margin-top: 0 !important; }
                    .np-progress-inner { display: flex; align-items: center; gap: 8px; padding: 0 !important; }
                    .np-progress-inner .rich-track { flex: 1; order: 2; }
                    .np-progress-times { display: contents; }
                    .np-progress-times span:first-child { order: 1; }
                    .np-progress-times span:last-child { order: 3; }
                    .np-controls { order: 2 !important; margin-top: 0 !important; padding: 0 !important; flex: 0 0 auto !important; width: auto !important; }
                    .np-controls > div { display: flex; align-items: center; gap: 4px; }
                    .np-controls > div > * + * { margin-left: 0 !important; }
                    .np-controls button[aria-label="previous"], .np-controls button[aria-label="next"] { padding: 6px !important; }
                    .np-controls .glass-play { width: 44px !important; height: 44px !important; }
                    .np-rating { order: 3 !important; flex: 0 0 auto !important; width: auto !important; margin-left: auto !important; min-width: 0; margin-top: 0 !important; padding: 0 !important; justify-content: center; }
                    .np-rating > div { gap: 2px !important; flex-wrap: nowrap !important; align-items: center; }
                    .np-rating > div > * { margin-left: 0 !important; margin-right: 0 !important; }
                    .np-rating > div > * + * { margin-left: 0 !important; }
                    .np-rating svg { width: 26px !important; height: 40px !important; flex: 0 0 30px; padding: 7px 2px; box-sizing: border-box; }
                    .np-star { font-size: 24px !important; line-height: 1; width: 30px !important; flex: 0 0 30px; min-width: 0 !important; height: 40px; padding: 0 !important; display: inline-flex; align-items: center; justify-content: center; }
                    .np-rating-hint { display: none !important; }
                    .np-deck-btns { order: 4 !important; flex: 1 1 100%; flex-direction: row !important; flex-wrap: nowrap !important; justify-content: center; gap: 8px !important; margin-top: 0 !important; padding-top: 0 !important; }
                    .np-deck-btns > div { display: contents !important; }
                    .np-deck-btns button { justify-content: center !important; align-items: center !important; width: 38px !important; max-width: 38px !important; height: 38px !important; min-width: 38px; overflow: hidden; padding: 0 !important; margin: 0 !important; flex: 0 0 38px; position: relative; box-sizing: border-box; }
                    .np-deck-btns .tap-y::after { display: none !important; }
                    .np-deck-btns button svg { margin: 0 auto !important; flex-shrink: 0; }
                    .np-deck-btns button span { display: none !important; }
                    .np-list { grid-column: 2 !important; grid-row: 1 / span 2 !important; min-height: 0; height: 100%; margin-top: 0 !important; padding-top: 0 !important; border-top: 0 !important; }
                    .np-list-scroll { height: 100% !important; max-height: none !important; }
                    .np-list-scroll > div { height: 40px !important; }
                    .np-stats { display: none !important; }
                    .np-stats-compact { display: flex; align-items: center; justify-content: center; min-width: 0; overflow: hidden; height: 28px; align-items: center; gap: 10px; font-size: 11px; color: rgba(255,255,255,0.75); white-space: nowrap; }
                    .np-stats-compact span, .np-stats-compact button { display: inline-flex; align-items: center; gap: 3px; }
                    .np-stats-compact button { color: var(--acc-a); font-weight: 700; }
                    @media (max-height: 360px) {
                        .np-root { padding: 4px !important; gap: 4px !important; }
                        .np-jacket { width: 64px !important; height: 64px !important; }
                        .np-deck { padding: 4px !important; gap: 4px !important; }
                        .np-deck-btns button { width: 34px !important; max-width: 34px !important; height: 34px !important; min-width: 34px; flex-basis: 34px; }
                        .np-controls .glass-play { width: 40px !important; height: 40px !important; }
                        .np-star { height: 36px; }
                    }
                    @media (display-mode: browser) { .np-list { padding-right: 28px !important; } }
                    @media (max-width: 760px) { .np-stats-total { display: none !important; } .np-stats-compact { gap: 7px; } }
                }
            `}</style>

            {/* ===== TOP SECTION: Track Info + Stats ===== */}
            <div className={`flex items-start space-x-3 np-header ${colView} min-[560px]:row-start-1 min-w-0`}>
                {/* Compact Album Art */}
                <div className="np-jacket w-20 h-20 min-[560px]:w-36 min-[560px]:h-36 min-[901px]:w-44 min-[901px]:h-44 bg-white/15 p-[1px] rounded-xl -rotate-2 shrink-0 shadow-[3px_3px_0_rgba(0,0,0,0.65)]">
                    <div className="relative w-full h-full rounded-lg overflow-hidden">
                        <Image
                            src={track.image}
                            alt={track.album}
                            fill
                            className="object-cover"
                        />
                    </div>
                    {track.album_score !== undefined && <ScoreRing score={track.album_score} />}
                </div>

                {/* Track Info */}
                <div className="flex-1 min-w-0">
                    <h2 className="text-lg min-[560px]:text-xl font-bold text-white truncate leading-tight">
                        {track.name}
                    </h2>
                    <Link
                        href={`/artists/${track.artist_id}`}
                        className="text-sm min-[560px]:text-base text-gray-200 acc-hover transition truncate block leading-tight mt-1"
                    >
                        {track.artist}
                    </Link>
                    {/* Album row with release year and heart icon */}
                    <div className="flex items-center space-x-2 leading-tight mt-1">
                        <div className="flex items-center flex-wrap">
                            <a
                                href={track.album_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-gray-300 acc-hover transition"
                            >
                                {track.album}
                            </a>
                            {track.release_date && (
                                <span className="text-xs text-gray-400 ml-1 shrink-0">
                                    • {track.release_date}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Badges - Unified gray/white palette */}
                    <div className="flex flex-wrap gap-x-1 gap-y-1 mt-1">
                        <span className="px-2 py-px rich-badge text-[10px] font-bold rounded-full -rotate-1 capitalize">
                            {(track.genre || 'Pop').split(' ').map((w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ')}
                        </span>
                        <BestRankBadge
                            key={`best-${track.album_id}`}
                            albumId={track.album_id}
                            releaseDate={track.release_date}
                            albumScore={track.album_score}
                            albumTitle={track.album}
                            artistName={track.artist}
                        />
                    </div>
                </div>
            </div>

            {/* ===== DECK COLUMN (tablet): progress -> controls -> rating ===== */}
            {/* Deck column: in 2-column mode it becomes a panel with two
                clusters - progress / transport / stars grouped from
                around the track list's top edge, button rows grouped at
                the bottom (thumb side). The rating section grows
                (flex-1) and its button block is pushed down with mt-auto,
                so the free space lands between the clusters. In 1-column
                mode `contents` keeps the children in the single flow. */}
            <div className={`contents min-[560px]:flex min-[560px]:flex-col min-[560px]:gap-4 min-[560px]:glass-deck min-[560px]:rounded-2xl min-[560px]:p-4 np-deck ${colDeck} min-[560px]:row-start-1 min-[560px]:row-span-2`}>
            {/* Spacer roughly matching the header row height, so the
                distribution starts near the track list's top edge.
                Shrinks when the panel is short (few-track albums). */}
            <div className="np-spacer hidden min-[560px]:block min-[560px]:h-40 min-[901px]:h-48" />
            {/* ===== CENTER SECTION: Rating UI (Deck) ===== */}
            <div className="np-rating flex flex-col items-center mt-4 min-[560px]:mt-0 py-0 min-[560px]:py-2 min-[560px]:order-3 min-[560px]:flex-1">
                <div className="flex items-center justify-center space-x-2 min-[560px]:space-x-3">
                    {[1, 2, 3, 4, 5].map((star) => (
                        <button
                            key={star}
                            onClick={() => handleRate(star === 5 && rating === 5 ? 6 : star === 5 && rating === 6 ? 5 : star)}
                            className={`np-star text-3xl min-[560px]:text-4xl min-[901px]:text-5xl transition-all duration-200 transform hover:scale-110 active:scale-95 ${ratingFlash && rating >= star ? 'scale-125 ' : ''}${rating >= star
                                ? 'rich-star'
                                : 'text-[#57534e] hover:text-[#a89a86]'
                                }`}
                        >
                            ★
                        </button>
                    ))}
                    {rating === 6 && (
                        <Crown size={30} className="text-amber-400 drop-shadow-[0_0_8px_rgba(251,191,36,0.6)]" />
                    )}
                </div>
                {(rating === 5 || rating === 6) && (
                    <p className={rating === 6
                        ? 'np-rating-hint mt-1 text-[10px] tracking-[0.35em] text-amber-400/60'
                        : 'np-rating-hint mt-1 text-[11px] text-amber-400/80'}>
                        {rating === 5 ? 'もう一度 ★5 をタップで TIMELESS（★6）' : 'TIMELESS'}
                    </p>
                )}

            </div>
                {/* Deck buttons in two deliberate rows (mode toggles /
                    actions) so the narrow deck column never wraps with an
                    orphan button. In 1-column mode the row wrappers are
                    `contents` and everything flows as one wrapping row. */}
                <div className="np-deck-btns mt-3 min-[560px]:mt-auto min-[560px]:order-4 min-[560px]:pt-4 flex flex-wrap items-center justify-center gap-2 min-[560px]:flex-col">
                <div className="contents min-[560px]:flex min-[560px]:items-center min-[560px]:justify-center min-[560px]:gap-2">
                    <button
                        onClick={() => setAutoNext(!autoNext)}
                        className={`flex items-center justify-center space-x-1 w-10 min-[560px]:w-auto h-10 min-[560px]:px-3 rounded-full text-xs whitespace-nowrap transition shrink-0 tap-y touch-manipulation ${autoNext
                            ? 'acc-active'
                            : 'glass-btn'
                            }`}
                        title="Rate & Next" aria-label="Rate & Next"
                    >
                        <ChevronsRight size={16} />
                        <span className="hidden min-[560px]:inline">Rate & Next</span>
                    </button>
                    <button
                        onClick={() => { const v = hand === 'right' ? 'left' : 'right'; setHand(v); localStorage.setItem('np-hand', v); }}
                        className="flex items-center gap-1 h-10 px-3 rounded-full text-[11px] glass-btn transition shrink-0 tap-y touch-manipulation"
                        title="操作デッキの左右を切り替え"
                    >
                        <ArrowLeftRight size={12} />
                        <span className="hidden min-[901px]:inline">{hand === 'right' ? '右手' : '左手'}</span>
                    </button>
                </div>
                <div className="contents min-[560px]:flex min-[560px]:items-center min-[560px]:justify-center min-[560px]:gap-2">
                    <button
                        onClick={handleSaveAlbum}
                        className={`flex items-center justify-center w-10 h-10 rounded-full border-2 touch-manipulation tap-y active:scale-90 transition shrink-0 ${track.is_album_saved
                            ? 'acc-active'
                            : 'glass-btn'
                            }`}
                        title={track.is_album_saved ? 'Remove from Library' : 'Add to Library'}
                    >
                        <Heart size={18} fill={track.is_album_saved ? 'currentColor' : 'none'} />
                    </button>
                    <AlbumTankButton
                        key={track.album_id}
                        albumId={track.album_id}
                        className="flex items-center justify-center w-10 h-10 rounded-full border-2 glass-btn touch-manipulation tap-y active:scale-90 transition shrink-0"
                    />
                    <ArtistTankButton
                        key={`artist-${track.artist_id}`}
                        artistId={track.artist_id}
                        className="flex items-center justify-center w-10 h-10 rounded-full border-2 glass-btn touch-manipulation tap-y active:scale-90 transition shrink-0"
                    />
                    <MuteAlbumButton
                        key={`mute-${track.album_id}`}
                        albumId={track.album_id}
                        albumName={track.album}
                        className="flex items-center justify-center w-10 h-10 rounded-full border-2 glass-btn touch-manipulation tap-y active:scale-90 transition shrink-0"
                    />
                </div>
                </div>

            {/* ===== PROGRESS SECTION: Elapsed Time (Deck) ===== */}
            <div className="np-progress mt-4 min-[560px]:mt-0 min-[560px]:order-1">
                <TrackProgress
                    trackId={track.id}
                    progressMs={track.progress_ms || 0}
                    durationMs={durationMs}
                    isPlaying={!!track.is_playing}
                />
            </div>

            {/* ===== BOTTOM SECTION: Centered Playback Controls (Deck) ===== */}
            <div className="np-controls flex items-center justify-center mt-2 min-[560px]:mt-0 p-1 min-[560px]:order-2">
                {/* Playback Controls - Centered */}
                <div className="flex items-center space-x-4">
                    <button onClick={() => handleControl('previous')} disabled={controlLoading} className="p-2.5 text-gray-400 hover:text-white transition disabled:opacity-40 touch-manipulation" aria-label="previous">
                        <SkipBack size={20} fill="currentColor" />
                    </button>
                    <button
                        onClick={() => handleControl(track.is_playing ? 'pause' : 'play')}
                        className="w-12 h-12 flex items-center justify-center glass-play text-[#26221e] rounded-full transition active:scale-95 touch-manipulation"
                    >
                        {track.is_playing ? <Pause size={20} fill="currentColor" /> : <Play size={20} fill="currentColor" />}
                    </button>
                    <button onClick={() => handleControl('next')} disabled={controlLoading} className="p-2.5 text-gray-400 hover:text-white transition disabled:opacity-40 touch-manipulation" aria-label="next">
                        <SkipForward size={20} fill="currentColor" />
                    </button>
                </div>
            </div>

            </div>

            {/* ===== ALBUM TRACKS: This Album (tabs removed; Top Hits /
                 Discography / Related moved to the artist page) ===== */}
            <div className={`mt-3 min-[560px]:mt-0 pt-3 border-t border-white/[0.06] min-[560px]:border-t-0 min-[560px]:pt-0 np-list ${colView} min-[560px]:row-start-2 min-w-0`}>
                {track.album_tracks && track.album_tracks.length > 0 && (
                    <div className="np-list-scroll space-y-1 max-h-[15.5rem] min-[560px]:max-h-[32rem] overflow-y-auto pr-2 custom-scrollbar">
                        {track.album_tracks.map((t: any, index: number) => (
                            <div key={t.id} ref={t.id === track.id ? currentRowRef : undefined} className={`flex items-center justify-between h-11 pl-2 pr-1 py-0 rounded-lg transition glass-list-row ${t.id === track.id ? 'is-playing' : ''}`}>
                                <div className="flex items-center space-x-2 truncate mr-2">
                                    <span className="text-xs text-gray-500 font-mono w-4">{index + 1}</span>
                                    <span className={`text-sm truncate ${t.excluded ? 'text-gray-500 line-through' : t.id === track.id ? 'acc-text font-medium' : 'text-gray-300'}`}>
                                        {t.name}
                                    </span>
                                    {(() => {
                                        if (t.popularity == null) return null;
                                        const sorted = [...track.album_tracks].filter((x: any) => x.popularity != null).sort((a: any, b: any) => b.popularity - a.popularity);
                                        const rank = sorted.findIndex((x: any) => x.id === t.id);
                                        if (rank < 0 || rank >= 3) return null;
                                        return (
                                            <span className="flex items-center shrink-0" style={{ color: '#d97742' }} title={`人気 ${t.popularity}（アルバム内${rank + 1}位）`}>
                                                <Flame size={12} fill="currentColor" fillOpacity={0.35} className={rank === 0 ? '' : 'opacity-60'} />
                                                <span className="text-[10px] font-bold">{t.popularity}</span>
                                            </span>
                                        );
                                    })()}
                                </div>
                                <div className="flex items-center gap-0 shrink-0 self-stretch">
                                    <button
                                        onClick={() => handleAddToQueue(t.uri)}
                                        className={`track-action-btn touch-manipulation active:scale-90 shrink-0 ${queuedTracks.has(t.uri)
                                            ? 'acc-text'
                                            : 'text-gray-300 acc-hover'
                                            }`}
                                        title={queuedTracks.has(t.uri) ? 'Added!' : 'Add to Queue'}
                                        disabled={queuedTracks.has(t.uri)}
                                    >
                                        {queuedTracks.has(t.uri) ? <CheckCircle2 size={16} /> : <ListPlus size={16} />}
                                    </button>
                                    <button
                                        onClick={() => handleToggleExcluded(t)}
                                        className={`track-action-btn touch-manipulation active:scale-90 shrink-0 ${t.excluded ? 'is-excluded' : ''}`}
                                        title={t.excluded ? '採点対象に戻す' : 'インタールード等を採点対象外にする'}
                                    ><Ban size={14} /></button>
                                    <TrackTankButton
                                        key={`tank-${t.id}`}
                                        trackId={t.id}
                                        className="track-action-btn touch-manipulation active:scale-90 shrink-0"
                                    />
                                    {[1, 2, 3, 4, 5].map((star) => (
                                        <span
                                            key={star}
                                            className={`text-[9px] -mr-px ${t.rating >= star ? 'text-yellow-400' : 'text-gray-500'}`}
                                        >
                                            ★
                                        </span>
                                    ))}
                                    {t.rating >= 6 && <Crown size={11} className="text-amber-400 shrink-0" />}
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Compact stats for phone landscape header center */}
            {statsSlot && createPortal(
            <div className="np-stats-compact">
                <span><User size={11} />{track.stats?.artist || 0}</span>
                <span><Disc3 size={11} />{track.stats?.album || 0}</span>
                <span><Music size={11} />{track.stats?.track || 0}</span>
                <span className="np-stats-total"><Hash size={11} />{track.stats?.total || 0}</span>
                <button onClick={() => { const v = period === 'today' ? 'month' : 'today'; setPeriod(v); localStorage.setItem('np-period', v); }} title="表示期間を切り替え（今日 / 今月）">
                    <CalendarDays size={11} />{period === 'today' ? '今日' : '今月'} {period === 'today' ? (track.stats?.today || 0) : (track.stats?.month ?? track.stats?.today ?? 0)}
                </button>
            </div>, statsSlot)}

            {/* ===== STATS SECTION: Playback Counts with Icons ===== */}
            <div className={`flex items-center justify-between bg-black/30 p-3 rounded-lg mt-3 min-[560px]:mt-0 np-stats min-[560px]:col-span-2 min-[560px]:row-start-3 min-w-0`}>
                {/* Left: Scrobble counts (basic info) */}
                <div className="flex items-center space-x-3">
                    <div className="flex items-center space-x-1.5 text-gray-400">
                        <User size={12} className="text-gray-500" />
                        <span className="font-bold text-white text-sm">{track.stats?.artist || 0}</span>
                    </div>
                    <div className="flex items-center space-x-1.5 text-gray-400">
                        <Disc3 size={12} className="text-gray-500" />
                        <span className="font-bold text-white text-sm">{track.stats?.album || 0}</span>
                    </div>
                    <div className="flex items-center space-x-1.5 text-gray-400">
                        <Music size={12} className="text-gray-500" />
                        <span className="font-bold text-white text-sm">{track.stats?.track || 0}</span>
                    </div>
                </div>
                {/* Separator */}
                <div className="w-px h-6 bg-gray-700"></div>
                {/* Right: Total & Today (history) */}
                <div className="flex items-center space-x-4">
                    <div className="flex items-center space-x-1.5">
                        <Hash size={12} className="text-gray-500" />
                        <span className="font-bold text-white text-sm">{track.stats?.total || 0}</span>
                    </div>
                    <button
                        onClick={() => { const v = period === 'today' ? 'month' : 'today'; setPeriod(v); localStorage.setItem('np-period', v); }}
                        className="flex items-center space-x-1.5 acc-soft px-2 py-1 rounded-full touch-manipulation active:scale-95 transition whitespace-nowrap shrink-0"
                        title="表示期間を切り替え（今日 / 今月）"
                    >
                        <CalendarDays size={12} className="acc-text shrink-0" />
                        <span className="text-[10px] font-bold acc-text whitespace-nowrap">{period === 'today' ? '今日' : '今月'}</span>
                        <span className="font-bold acc-text text-sm whitespace-nowrap">{period === 'today' ? (track.stats?.today || 0) : (track.stats?.month ?? track.stats?.today ?? 0)}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
