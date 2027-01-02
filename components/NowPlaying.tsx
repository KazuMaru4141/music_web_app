'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import Link from 'next/link';
import { Loader2, Play, Pause, SkipBack, SkipForward, ListPlus, CheckCircle2, User, Disc3, Music, Hash, CalendarDays } from 'lucide-react';
import TrackTankButton from '@/components/TrackTankButton';
import BestRankBadge from '@/components/BestRankBadge';
import NumberFlow from '@number-flow/react';

// Matte Deck: achromatic hardware-deck UI. Single LED accent
// (green, amber secondary) via --md-* tokens in globals.css;
// no jacket-linked palette.

// Album score estimate mirroring updateAlbumScore (lib/supabase.ts),
// for optimistic ring updates; the server value replaces it on response.
const RATING_POINTS: Record<number, number> = { 1: 0, 2: 10, 3: 60, 4: 80, 5: 100, 6: 120 };
function estimateAlbumScore(tracks: any[], totalTracks: number): number | null {
    if (!tracks.length) return null;
    const included = tracks.filter(t => !t.excluded);
    const excludedCount = tracks.length - included.length;
    const points = included.reduce((sum, t) => sum + (RATING_POINTS[t.rating] || 0), 0);
    const ratedCount = included.filter(t => (t.rating || 0) > 0).length;
    const denom = Math.max((totalTracks || tracks.length) - excludedCount, ratedCount);
    return denom > 0 ? Math.round((points * 100) / denom) / 100 : null;
}

// Toast notification component
function Toast({ message, onClose }: { message: string; onClose: () => void }) {
    useEffect(() => {
        const timer = setTimeout(onClose, 2000);
        return () => clearTimeout(timer);
    }, [onClose]);

    return (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 px-4 py-2 rounded-[10px] z-50 animate-fade-in-up text-sm" style={{ background: 'var(--md-surface-strong)', border: `1px solid ${message.includes('★6') || message.includes('TIMELESS') ? 'var(--md-amber)' : 'var(--md-border)'}`, color: message.includes('★6') || message.includes('TIMELESS') ? 'var(--md-amber)' : 'var(--md-text)' }}>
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
// Circular score ring at the jacket's bottom-right corner, with a
// card-colored cutout so it reads as punched out of the artwork.
// Scores have no cap (TIMELESS can exceed 100), so over-100 draws an
// amber second lap on top of the green LED ring.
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
        <div className="absolute -bottom-2 -right-2 w-11 h-11 min-[560px]:w-14 min-[560px]:h-14 rounded-full flex items-center justify-center"
            style={{ background: 'var(--md-surface)', border: '3px solid var(--md-surface)', boxShadow: '0 0 0 1px var(--md-border)' }}
            title={`Album score ${score}`}>
            <svg viewBox="0 0 44 44" className="absolute inset-0 w-full h-full -rotate-90">
                <circle cx="22" cy="22" r="19" fill="none" stroke="var(--md-border)" strokeWidth="2.5" />
                <circle cx="22" cy="22" r="19" fill="none" stroke="var(--md-led)" strokeWidth="2.5" strokeLinecap="round"
                    strokeDasharray={`${C * lap1} ${C}`} />
                {lap2 > 0 && (
                    <circle cx="22" cy="22" r="19" fill="none" stroke="var(--md-amber)" strokeWidth="2.5" strokeLinecap="round"
                        strokeDasharray={`${C * lap2} ${C}`} />
                )}
            </svg>
            <span className="relative font-bold text-[13px] min-[560px]:text-base tabular-nums"
                style={{ color: score >= 100 ? 'var(--md-amber)' : 'var(--md-text)' }}>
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
        <div className="np-progress-inner px-1 py-0.5">
            <div className="relative np-seek rounded-full"><div className="absolute -inset-y-3 inset-x-0" />
                <div
                    className="h-full rounded-full transition-[width] duration-300"
                    style={{ width: `${percent}%`, background: 'var(--md-led)' }}
                />
                {/* 1/3 marker */}
                <div className="absolute top-0 bottom-0 w-px" style={{ left: '33.333%', background: 'var(--md-text-sub)' }} />
                <div className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${percent}%`, background: 'var(--md-text)', border: '1px solid var(--md-border)' }} />
            </div>
            <div className="np-progress-times flex justify-between mt-0.5">
                <span className="text-[11px] font-mono tabular-nums" style={{ color: pastThird ? 'var(--md-led)' : 'var(--md-text-sub)', fontWeight: pastThird ? 700 : 400 }}>{formatTime(displayMs)}</span>
                <span className="text-[11px] font-mono tabular-nums text-[var(--md-text-sub)]">{durationMs > 0 ? formatTime(durationMs) : '--:--'}</span>
            </div>
        </div>
    );
}


// TANK hardware key: tap = Album Tank add (green LED / ALB),
// long-press ~450ms or right-click = Artist Tank add (amber LED / ART).
// Progress bar runs along the button bottom while holding; firing the
// long-press suppresses the click that follows on release.
function TankKey({ alb, art, busy, onAlbum, onArtist }: {
    alb: boolean;
    art: boolean;
    busy: boolean;
    onAlbum: () => void;
    onArtist: () => void;
}) {
    const [pressing, setPressing] = useState(false);
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const firedRef = useRef(false);

    const clearTimer = () => {
        if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
        setPressing(false);
    };
    const onPointerDown = (e: React.PointerEvent) => {
        if (busy || e.button !== 0) return;
        firedRef.current = false;
        setPressing(true);
        timerRef.current = setTimeout(() => {
            firedRef.current = true;
            setPressing(false);
            try { navigator.vibrate?.(15); } catch {}
            onArtist();
        }, 450);
    };
    const onClick = () => {
        if (firedRef.current) { firedRef.current = false; return; }
        if (!busy) onAlbum();
    };
    const onContextMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        clearTimer();
        if (firedRef.current) { firedRef.current = false; return; }
        if (!busy) onArtist();
    };

    return (
        <button
            onPointerDown={onPointerDown}
            onPointerUp={clearTimer}
            onPointerLeave={clearTimer}
            onPointerCancel={clearTimer}
            onClick={onClick}
            onContextMenu={onContextMenu}
            disabled={busy}
            aria-label="Tank（単押し: Album Tank / 長押し・右クリック: Artist Tank）"
            title="TANK: 単押し=Album Tank追加 / 長押し・右クリック=Artist Tank追加"
            className={`md-key relative overflow-hidden flex-1 h-11 flex flex-col items-center justify-center gap-1 text-[11px] tracking-[0.12em] tap-y select-none disabled:opacity-60 ${art ? 'md-key-amber' : alb ? 'md-key-on' : ''}`}
            style={{ WebkitTouchCallout: 'none' }}
        >
            {busy
                ? <Loader2 size={10} className="animate-spin" />
                : (
                    <span className="flex items-center gap-2 text-[8px] tracking-[0.08em]">
                        <span className="flex items-center gap-0.5">
                            <span className={`md-led ${alb ? 'md-led-on' : ''}`} />ALB
                        </span>
                        <span className="flex items-center gap-0.5">
                            <span className={`md-led ${art ? 'md-led-amber' : ''}`} />ART
                        </span>
                    </span>
                )}
            TANK
            {pressing && (
                <span className="md-pressbar absolute bottom-0 left-0 h-[3px]" style={{ background: 'var(--md-amber)' }} />
            )}
        </button>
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
    const currentRowRef = useRef<HTMLDivElement | null>(null);

    const [statsSlot, setStatsSlot] = useState<HTMLElement | null>(null);
    useEffect(() => { setStatsSlot(document.getElementById('np-stats-slot')); }, []);
    // Track-list inline rating accordion (one open at a time)
    const [openTrackId, setOpenTrackId] = useState<string | null>(null);
    // TANK added-this-session state (add-only API: no server state to read)
    const [tankAdded, setTankAdded] = useState<{ alb: boolean; art: boolean }>({ alb: false, art: false });
    const [tankBusy, setTankBusy] = useState(false);
    // Album mute (MUTE key), fetched per album like the old button did
    const [muted, setMuted] = useState(false);
    const [muteBusy, setMuteBusy] = useState(false);
    const mutedRef = useRef(false);
    useEffect(() => { mutedRef.current = muted; }, [muted]);
    useEffect(() => {
        const albumId = track?.album_id;
        setTankAdded({ alb: false, art: false });
        setMuted(false);
        if (!albumId) return;
        let cancelled = false;
        fetch(`/api/mute-album?album_id=${encodeURIComponent(albumId)}`)
            .then((res) => res.json())
            .then((data) => { if (!cancelled) setMuted(!!data.muted); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, [track?.album_id]);

    // Stats period toggle for the pill (today / month), persisted
    const [period, setPeriod] = useState<'today' | 'month'>('today');
    useEffect(() => {
        const saved = localStorage.getItem('np-period');
        if (saved === 'today' || saved === 'month') setPeriod(saved);
    }, []);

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
        const updatedAlbumTracks = currentTrack.album_tracks?.map((t: any) =>
            t.id === currentTrack.id ? { ...t, rating: star } : t
        ) || [];

        const estimated = estimateAlbumScore(updatedAlbumTracks, currentTrack.album_total_tracks || updatedAlbumTracks.length);
        setTrack((prev: any) => prev && prev.id === currentTrack.id ? {
            ...prev,
            rating: star,
            album_tracks: updatedAlbumTracks,
            ...(estimated !== null ? { album_score: estimated } : {})
        } : prev);

        const ratingLabel = star === 6 ? '★6 TIMELESS' : `${star} ★`;
        showToast(`Rated ${ratingLabel}`);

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
            const likeData = await res.json().catch(() => null);
            if (likeData && typeof likeData.album_score === 'number') {
                setTrack((prev: any) => prev && prev.id === currentTrack.id ? { ...prev, album_score: likeData.album_score } : prev);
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
        const prevScore = trackRef.current?.album_score;
        setTrack((prev: any) => {
            if (!prev) return prev;
            const tracks = prev.album_tracks?.map((x: any) => x.id === t.id ? { ...x, excluded: next } : x);
            const estimated = tracks ? estimateAlbumScore(tracks, prev.album_total_tracks || tracks.length) : null;
            return { ...prev, album_tracks: tracks, ...(estimated !== null ? { album_score: estimated } : {}) };
        });
        try {
            const res = await fetch('/api/song-excluded', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ track_id: t.id, album_id: trackRef.current?.album_id, title: t.name, album_title: trackRef.current?.album, artist: trackRef.current?.artist, artist_id: trackRef.current?.artist_id, excluded: next }) });
            if (!res.ok) throw new Error('failed');
            const data = await res.json().catch(() => null);
            if (data && typeof data.album_score === 'number') {
                setTrack((prev: any) => prev ? { ...prev, album_score: data.album_score } : prev);
            }
            showToast(next ? '採点対象外にしたよ' : '採点対象に戻したよ');
        } catch {
            setTrack((prev: any) => prev ? { ...prev, album_tracks: prev.album_tracks?.map((x: any) => x.id === t.id ? { ...x, excluded: t.excluded } : x), album_score: prevScore } : prev);
            showToast('対象外の変更に失敗したよ');
        }
    };

    // Inline rating for any album track (accordion). Optimistic badge +
    // score ring, server album_score replaces the estimate, rollback on
    // failure. Syncs the top rating keys when the target is playing.
    const handleRateTrack = async (t: any, star: number) => {
        const current = trackRef.current;
        if (!current) return;
        try { navigator.vibrate?.(8); } catch {}
        const prevTracks = current.album_tracks;
        const prevScore = current.album_score;
        const prevRating = current.rating || 0;
        const updated = (prevTracks || []).map((x: any) => x.id === t.id ? { ...x, rating: star } : x);
        const estimated = estimateAlbumScore(updated, current.album_total_tracks || updated.length);
        if (t.id === current.id) setRating(star);
        setTrack((prev: any) => prev && prev.album_id === current.album_id ? {
            ...prev,
            album_tracks: updated,
            ...(t.id === prev.id ? { rating: star } : {}),
            ...(estimated !== null ? { album_score: estimated } : {}),
        } : prev);
        try {
            const res = await fetchWithTimeout('/api/player/rate-track', 10000, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    rating: star,
                    track: {
                        id: t.id,
                        name: t.name,
                        uri: t.uri || `spotify:track:${t.id}`,
                        url: `https://open.spotify.com/track/${t.id}`,
                        album_id: current.album_id,
                        album: current.album,
                        album_type: current.album_type,
                        artist: current.artist,
                        artist_id: current.artist_id,
                        release_date: current.release_date,
                        image: current.image,
                    },
                }),
            });
            if (!res.ok) throw new Error(`rate-track failed: ${res.status}`);
            const data = await res.json().catch(() => null);
            if (data && typeof data.album_score === 'number') {
                setTrack((prev: any) => prev && prev.album_id === current.album_id ? { ...prev, album_score: data.album_score } : prev);
            }
            showToast(star === 0 ? '未評価に戻したよ' : star === 6 ? 'Rated ★6 TIMELESS' : `Rated ${star} ★`);
        } catch (e) {
            console.error('Failed to rate track', e);
            if (trackRef.current?.id === current.id && t.id === current.id) setRating(prevRating);
            setTrack((prev: any) => prev && prev.album_id === current.album_id ? {
                ...prev, album_tracks: prevTracks, album_score: prevScore,
                ...(t.id === prev.id ? { rating: prevRating } : {}),
            } : prev);
            showToast('評価の保存に失敗したよ');
        }
    };

    const handlePlayTrack = async (t: any) => {
        try {
            const res = await fetchWithTimeout('/api/player/play-track', 10000, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ uri: t.uri || `spotify:track:${t.id}` }),
            });
            if (!res.ok) throw new Error('play failed');
            showToast('再生するよ');
            setTimeout(fetchFullTrackData, 1200);
        } catch {
            showToast('再生できなかったよ');
        }
    };

    // TANK key: tap = Album Tank add, long-press / right-click = Artist
    // Tank add. Add-only APIs, so LED state is this-session only.
    const handleTankAdd = async (kind: 'alb' | 'art') => {
        const current = trackRef.current;
        if (!current || tankBusy) return;
        setTankBusy(true);
        try {
            const res = await fetch(kind === 'alb' ? '/api/album-tank' : '/api/artist-tank', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(kind === 'alb' ? { album_ids: [current.album_id] } : { artist_ids: [current.artist_id] }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Tank failed');
            const result = (data.results || [])[0];
            if (result?.status === 'added') {
                setTankAdded((prev) => ({ ...prev, [kind]: true }));
                showToast(kind === 'alb' ? 'Album Tankに追加したよ' : 'Artist Tankに追加したよ');
            } else {
                showToast(result?.reason || '追加できる曲がありませんでした');
            }
        } catch (e: any) {
            showToast(`Tankに追加できませんでした: ${e.message}`);
        } finally {
            setTankBusy(false);
        }
    };

    const handleToggleMute = useCallback(async () => {
        const current = trackRef.current;
        if (!current?.album_id) return;
        const next = !mutedRef.current;
        setMuteBusy(true);
        try {
            const res = await fetch('/api/mute-album', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ album_id: current.album_id, album_name: current.album ?? '', muted: next }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Block update failed');
            setMuted(next);
            showToast(next ? 'アルバムをミュートしたよ' : 'ミュートを解除したよ');
        } catch (e: any) {
            showToast(`ブロックの更新ができませんでした: ${e.message}`);
        } finally {
            setMuteBusy(false);
        }
    }, []);


    // Keep refs in sync with state
    useEffect(() => {
        trackRef.current = track;
    }, [track]);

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
    // H LIKE, T PickTank, Q queue, M mute, X excluded, ? help. Alt+1-6 / Alt+S aliases.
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
                }).then(() => showToast('Added to PickTank!')).catch(() => showToast('PickTank追加に失敗したよ'));
            } else if (key === 'm' && trackRef.current?.album_id) {
                e.preventDefault();
                handleToggleMute();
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
                }).then(() => showToast('PickTank再生開始')).catch(() => showToast('再生開始に失敗したよ'));
            } else if (key === '?') {
                e.preventDefault();
                setShowShortcuts((v) => !v);
            } else if (key === 'escape') {
                setShowShortcuts(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [handleRate, handleSaveAlbum, handleToggleMute]);

    if (error === 'Please login') {
        return (
            <div className="md-panel p-6 text-center">
                <p className="text-[var(--md-text-sub)] mb-4">Please login to see player</p>
                <a href="/api/auth/login" className="md-key md-key-on px-6 py-2 font-bold inline-block">
                    Login with Spotify
                </a>
            </div>
        )
    }

    if (loading) {
        return (
            <div aria-label="loading" className="p-3 min-[560px]:p-6 bg-[var(--md-surface)] rounded-[12px] border border-[var(--md-border)] max-w-lg min-[560px]:max-w-5xl mx-auto w-full">
                <div className="flex items-center gap-2 text-[11px] text-[var(--md-text-sub)] tracking-[0.06em]">
                    <Loader2 size={13} strokeWidth={1.5} className="animate-spin text-[var(--md-text-sub)]" /> Syncing Playback
                </div>
                <div className="mt-2 dd-loading-track">
                    <div className="dd-loading-slide" />
                </div>
                <div className="animate-pulse">
                    <div className="mt-3 flex gap-3">
                        <span className="relative h-24 w-24 shrink-0 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface-strong)]">
                            <span className="absolute -bottom-2 -right-2 h-10 w-10 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                        </span>
                        <span className="min-w-0 flex-1 space-y-2 pt-1">
                            <span className="block h-5 w-4/5 rounded bg-[var(--md-surface-strong)]" />
                            <span className="block h-4 w-2/5 rounded bg-[var(--md-surface-strong)]" />
                            <span className="block h-3 w-3/5 rounded bg-[var(--md-surface-strong)]" />
                            <span className="flex gap-1.5 pt-1">
                                <span className="h-5 w-16 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                                <span className="h-5 w-20 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                            </span>
                        </span>
                    </div>
                    <div className="mt-4 flex justify-center gap-3">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <span key={i} className="h-8 w-8 rounded-full bg-[var(--md-surface-strong)]" />
                        ))}
                    </div>
                    <div className="mt-3 flex justify-center gap-2.5">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <span key={i} className="h-12 w-12 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                        ))}
                    </div>
                    <div className="mt-4 h-[3px] rounded-full bg-[var(--md-surface-strong)]" />
                    <div className="mt-4 flex items-center justify-center gap-6">
                        <span className="h-8 w-8 rounded-full bg-[var(--md-surface-strong)]" />
                        <span className="h-16 w-16 rounded-full border border-[var(--md-border)] bg-[var(--md-surface-strong)]" />
                        <span className="h-8 w-8 rounded-full bg-[var(--md-surface-strong)]" />
                    </div>
                    <div className="mt-4 border-t border-[var(--md-border)]">
                        {Array.from({ length: 5 }).map((_, i) => (
                            <div key={i} className="flex items-center gap-3 py-3 border-b border-[var(--md-border)]">
                                <span className="h-3 w-4 rounded bg-[var(--md-surface-strong)]" />
                                <span className="h-3.5 flex-1 max-w-[55%] rounded bg-[var(--md-surface-strong)]" />
                                <span className="ml-auto h-3 w-14 rounded bg-[var(--md-surface-strong)]" />
                            </div>
                        ))}
                    </div>
                    <div className="mt-3 flex items-center gap-4 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-3.5">
                        <span className="h-3.5 w-14 rounded bg-[var(--md-surface-strong)]" />
                        <span className="h-3.5 w-14 rounded bg-[var(--md-surface-strong)]" />
                        <span className="h-3.5 w-20 rounded bg-[var(--md-surface-strong)]" />
                        <span className="ml-auto h-6 w-24 rounded-full bg-[var(--md-surface-strong)]" />
                    </div>
                </div>
            </div>
        );
    }

    if (!track) {
        return (
            <div className="md-panel p-6 flex flex-col items-center justify-center min-h-[400px]">
                <h2 className="text-xl text-[var(--md-text-sub)] font-medium">Not Playing</h2>
                <p className="text-[var(--md-text-sub)]">Start playing music on Spotify to see it here.</p>
            </div>
        );
    }

    // Tablet (Xiaomi Pad Mini) layout: view column / deck column assignment
    const colView = 'min-[560px]:col-start-1';
    const colDeck = 'min-[560px]:col-start-2';
    const gridCols = 'min-[560px]:grid-cols-[minmax(0,1fr)_260px] min-[901px]:grid-cols-[minmax(0,1fr)_320px]';

    // Duration for the progress bar: direct field, or the current track's entry in album_tracks
    const durationMs = track.duration_ms
        ?? track.album_tracks?.find((t: any) => t.id === track.id)?.duration_ms
        ?? 0;

    return (
        <div className={`flex flex-col min-[560px]:grid gap-0 min-[560px]:gap-3 p-2.5 min-[560px]:p-5 bg-[var(--md-surface)] text-[var(--md-text)] rounded-[12px] border border-[var(--md-border)] max-w-lg min-[560px]:max-w-5xl min-[901px]:max-w-6xl mx-auto np-root ${gridCols}`}>
            {/* Toast Notification */}
            {showShortcuts && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setShowShortcuts(false)}>
                    <div className="md-panel p-5 text-sm text-[var(--md-text)]" onClick={(e) => e.stopPropagation()}>
                        <div className="mb-3 font-bold">ショートカット</div>
                        <div className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
                            <span>1〜6</span><span>星付け</span>
                            <span>Space</span><span>再生 / 一時停止</span>
                            <span>← / →</span><span>前 / 次の曲</span>
                            <span>H</span><span>LIKE（アルバム保存）</span>
                            <span>T</span><span>PickTankへ追加</span>
                            <span>Q</span><span>キューへ追加</span>
                            <span>M</span><span>アルバムをミュート</span>
                            <span>X</span><span>採点除外トグル</span>
                            <span>Shift+←/→</span><span>10秒戻し / 送り</span>
                            <span>D / B / A</span><span>発掘 / ベスト / アワード</span>
                            <span>G</span><span>PickTank再生</span>
                            <span>?</span><span>この一覧（Escで閉じる）</span>
                        </div>
                    </div>
                </div>
            )}
            {toast && <Toast message={toast} onClose={closeToast} />}
            <style>{`
                .np-seek { background: var(--md-surface-strong); height: 4px; }
                .np-deck-panel { background: var(--md-bg); border: 1px solid var(--md-border); }
                .np-list-row { border-bottom: 1px solid var(--md-border); position: relative; }
                .np-list-row:last-child { border-bottom: none; }
                .np-list-row.is-playing { background: var(--md-surface-strong); }
                .np-list-row.is-playing::before { content: ""; position: absolute; left: 0; top: 6px; bottom: 6px; width: 3px; border-radius: 0 3px 3px 0; background: var(--md-led); }
                .np-list-scroll { padding-top: 4px; padding-bottom: 4px; }
                .np-jacket { position: relative; border: 1px solid var(--md-border); }
                .track-action-btn { width: 30px; height: 30px; padding: 0; border: 1px solid var(--md-border); background: var(--md-surface); border-radius: 8px; position: relative; color: var(--md-text-sub); display: inline-flex; align-items: center; justify-content: center; font-size: 11px; transition: background-color 0.15s, color 0.15s; }
                .track-action-btn:hover, .track-action-btn:active { background: var(--md-surface-strong); color: var(--md-text); }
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
                    .np-progress-inner .np-seek { flex: 1; order: 2; }
                    .np-progress-times { display: contents; }
                    .np-progress-times span:first-child { order: 1; }
                    .np-progress-times span:last-child { order: 3; }
                    .np-controls { order: 2 !important; margin-top: 0 !important; padding: 0 !important; flex: 1 1 100% !important; }
                    .np-rating { order: 3 !important; flex: 1 1 100% !important; margin-top: 0 !important; padding: 0 !important; }
                    .np-rating-hint { display: none !important; }
                    .np-deck-btns { order: 4 !important; flex: 1 1 100%; margin-top: 0 !important; padding-top: 0 !important; }
                    .np-list { grid-column: 2 !important; grid-row: 1 / span 2 !important; min-height: 0; height: 100%; margin-top: 0 !important; padding-top: 0 !important; border-top: 0 !important; }
                    .np-list-scroll { height: 100% !important; max-height: none !important; }
                    .np-stats { display: none !important; }
                    .np-stats-compact { display: flex; align-items: center; justify-content: center; min-width: 0; overflow: hidden; height: 28px; gap: 10px; font-size: 11px; color: var(--md-text-sub); white-space: nowrap; font-variant-numeric: tabular-nums; }
                    .np-stats-compact span, .np-stats-compact button { display: inline-flex; align-items: center; gap: 3px; }
                    .np-stats-compact button { color: var(--md-led); font-weight: 700; }
                    @media (max-height: 360px) {
                        .np-root { padding: 4px !important; gap: 4px !important; }
                        .np-jacket { width: 64px !important; height: 64px !important; }
                        .np-deck { padding: 4px !important; gap: 4px !important; }
                    }
                    @media (display-mode: browser) { .np-list { padding-right: 28px !important; } }
                    @media (max-width: 760px) { .np-stats-total { display: none !important; } .np-stats-compact { gap: 7px; } }
                }
            `}</style>

            {/* ===== TOP SECTION: Track Info + Stats ===== */}
            <div className={`flex items-start space-x-2.5 np-header ${colView} min-[560px]:row-start-1 min-w-0`}>
                {/* Compact Album Art */}
                <div className="np-jacket w-[72px] h-[72px] min-[560px]:w-36 min-[560px]:h-36 min-[901px]:w-44 min-[901px]:h-44 rounded-[10px] shrink-0">
                    <div className="relative w-full h-full rounded-[10px] overflow-hidden">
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
                    <h2 className="text-lg min-[560px]:text-xl font-bold text-[var(--md-text)] truncate leading-tight">
                        {track.name}
                    </h2>
                    <Link
                        href={`/artists/${track.artist_id}`}
                        className="text-sm min-[560px]:text-base text-[var(--md-text)] hover:text-[var(--md-led)] transition truncate block leading-tight mt-0.5"
                    >
                        {track.artist}
                    </Link>
                    {/* Album row with release year and heart icon */}
                    <div className="flex items-center space-x-2 leading-tight mt-0.5">
                        <div className="flex items-center flex-wrap">
                            <a
                                href={track.album_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-[var(--md-text-sub)] hover:text-[var(--md-led)] transition"
                            >
                                {track.album}
                            </a>
                            {track.release_date && (
                                <span className="text-xs text-[var(--md-text-sub)] ml-1 shrink-0 tabular-nums">
                                    • {track.release_date}
                                </span>
                            )}
                        </div>
                    </div>

                    {/* Badges - achromatic tiny labels */}
                    <div className="flex flex-wrap gap-x-1 gap-y-1 mt-1">
                        <span className="md-label px-2 py-px text-[10px] capitalize">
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
            <div className={`contents min-[560px]:flex min-[560px]:flex-col min-[560px]:gap-3 min-[560px]:np-deck-panel min-[560px]:rounded-[12px] min-[560px]:p-3.5 np-deck ${colDeck} min-[560px]:row-start-1 min-[560px]:row-span-2`}>
            <div className="np-spacer hidden min-[560px]:block min-[560px]:h-40 min-[901px]:h-48" />
            {/* ===== Rating keys (Deck) ===== */}
            <div className="np-rating flex flex-col items-center mt-2.5 min-[560px]:mt-0 py-0 min-[560px]:py-1.5 min-[560px]:order-3 min-[560px]:flex-1 min-[560px]:justify-end">
                <div className="flex w-full max-w-md gap-2">
                    {[1, 2, 3, 4, 5].map((star) => {
                        const selected = rating === star || (star === 5 && rating === 6);
                        const timeless = star === 5 && rating === 6;
                        return (
                            <button
                                key={star}
                                onClick={() => handleRate(star === 5 && rating === 5 ? 6 : star === 5 && rating === 6 ? 5 : star)}
                                aria-pressed={selected}
                                aria-label={timeless ? 'TIMELESS' : `Rate ${star}`}
                                className={`md-key np-rate-key flex-1 h-11 min-[560px]:h-12 text-base min-[560px]:text-lg tabular-nums ${timeless ? 'md-key-amber' : selected ? 'md-key-on' : ''} ${ratingFlash && selected ? 'scale-105' : ''}`}
                            >
                                {timeless ? '5★' : star}
                            </button>
                        );
                    })}
                </div>
                {(rating === 5 || rating === 6) && (
                    <p className="np-rating-hint mt-1 text-[10px] tracking-[0.3em]"
                        style={{ color: rating === 6 ? 'var(--md-amber)' : 'var(--md-text-sub)' }}>
                        {rating === 5 ? 'もう一度 5 をタップで TIMELESS' : 'TIMELESS'}
                    </p>
                )}
            </div>
            {/* ===== Action keys: LIKE / TANK / INT / MUTE ===== */}
            <div className="np-deck-btns mt-2 min-[560px]:mt-auto min-[560px]:order-4 flex w-full max-w-md mx-auto gap-2">
                <button
                    onClick={handleSaveAlbum}
                    aria-pressed={!!track.is_album_saved}
                    title={track.is_album_saved ? 'Remove from Library' : 'Add to Library'}
                    className={`md-key flex-1 h-11 flex flex-col items-center justify-center gap-1 text-[11px] tracking-[0.12em] tap-y ${track.is_album_saved ? 'md-key-on' : ''}`}
                >
                    <span className={`md-led ${track.is_album_saved ? 'md-led-on' : ''}`} />
                    LIKE
                </button>
                <TankKey
                    alb={tankAdded.alb}
                    art={tankAdded.art}
                    busy={tankBusy}
                    onAlbum={() => handleTankAdd('alb')}
                    onArtist={() => handleTankAdd('art')}
                />
                {(() => {
                    const cur = track.album_tracks?.find((t: any) => t.id === track.id);
                    const excluded = !!cur?.excluded;
                    return (
                        <button
                            onClick={() => cur && handleToggleExcluded(cur)}
                            aria-pressed={excluded}
                            title={excluded ? '採点対象に戻す' : 'インタールード等を採点対象外にする'}
                            className={`md-key flex-1 h-11 flex flex-col items-center justify-center gap-1 text-[11px] tracking-[0.12em] tap-y ${excluded ? 'md-key-amber' : ''}`}
                        >
                            <span className={`md-led ${excluded ? 'md-led-amber' : ''}`} />
                            INT
                        </button>
                    );
                })()}
                <button
                    onClick={handleToggleMute}
                    disabled={muteBusy}
                    aria-pressed={muted}
                    title={muted ? 'このアルバムのブロックを解除' : 'このアルバムをブロック（DailyBlendに出さない）'}
                    className={`md-key flex-1 h-11 flex flex-col items-center justify-center gap-1 text-[11px] tracking-[0.12em] tap-y disabled:opacity-50 ${muted ? 'md-key-amber' : ''}`}
                >
                    {muteBusy
                        ? <Loader2 size={10} className="animate-spin" />
                        : <span className={`md-led ${muted ? 'md-led-amber' : ''}`} />}
                    MUTE
                </button>
            </div>
            <p className="hidden min-[560px]:block min-[560px]:order-5 text-center text-[10px] text-[var(--md-text-sub)]">
                TANK: TAP = ALBUM · HOLD = ARTIST
            </p>

            {/* ===== PROGRESS SECTION: Elapsed Time (Deck) ===== */}
            <div className="np-progress mt-2.5 min-[560px]:mt-0 min-[560px]:order-1">
                <TrackProgress
                    trackId={track.id}
                    progressMs={track.progress_ms || 0}
                    durationMs={durationMs}
                    isPlaying={!!track.is_playing}
                />
            </div>

            {/* ===== Transport keys (Deck) ===== */}
            <div className="np-controls mt-2 min-[560px]:mt-0 min-[560px]:order-2">
                <div className="flex w-full max-w-md mx-auto gap-2">
                    <button onClick={() => handleControl('previous')} disabled={controlLoading}
                        className="md-key flex-1 h-10 flex items-center justify-center gap-1.5 text-[11px] tracking-[0.12em] disabled:opacity-40"
                        aria-label="previous">
                        <SkipBack size={14} fill="currentColor" /> PREV
                    </button>
                    <button
                        onClick={() => handleControl(track.is_playing ? 'pause' : 'play')}
                        aria-label={track.is_playing ? 'pause' : 'play'}
                        className={`md-key flex-[1.4] h-10 flex items-center justify-center gap-1.5 text-[11px] tracking-[0.12em] ${track.is_playing ? 'md-key-on' : ''}`}
                    >
                        <span className={`md-led ${track.is_playing ? 'md-led-on' : ''}`} />
                        {track.is_playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
                        {track.is_playing ? 'PAUSE' : 'PLAY'}
                    </button>
                    <button onClick={() => handleControl('next')} disabled={controlLoading}
                        className="md-key flex-1 h-10 flex items-center justify-center gap-1.5 text-[11px] tracking-[0.12em] disabled:opacity-40"
                        aria-label="next">
                        NEXT <SkipForward size={14} fill="currentColor" />
                    </button>
                </div>
            </div>

            </div>

            {/* ===== ALBUM TRACKS: name tap = play, badge tap = inline rating ===== */}
            <div className={`mt-2 min-[560px]:mt-0 pt-2 border-t border-[var(--md-border)] min-[560px]:border-t-0 min-[560px]:pt-0 np-list ${colView} min-[560px]:row-start-2 min-w-0`}>
                {track.album_tracks && track.album_tracks.length > 0 && (
                    <div className="np-list-scroll max-h-[15.5rem] min-[560px]:max-h-[32rem] overflow-y-auto pr-2 custom-scrollbar">
                        {track.album_tracks.map((t: any, index: number) => {
                            const isCurrent = t.id === track.id;
                            const open = openTrackId === t.id;
                            const badge = t.excluded ? 'INT' : t.rating >= 6 ? '5★' : t.rating > 0 ? String(t.rating) : '-';
                            const popRank = (() => {
                                if (t.popularity == null) return -1;
                                const sorted = [...track.album_tracks].filter((x: any) => x.popularity != null).sort((a: any, b: any) => b.popularity - a.popularity);
                                return sorted.findIndex((x: any) => x.id === t.id);
                            })();
                            return (
                            <div key={t.id} ref={isCurrent ? currentRowRef : undefined} className={`np-list-row ${isCurrent ? 'is-playing' : ''}`}>
                                <div className="flex items-center justify-between h-10 pl-3 pr-1">
                                    <button
                                        onClick={() => handlePlayTrack(t)}
                                        className="flex items-center space-x-2 truncate mr-2 text-left min-w-0 flex-1 touch-manipulation"
                                        title={`${t.name} を再生`}
                                    >
                                        <span className="text-xs text-[var(--md-text-sub)] font-mono tabular-nums w-4 shrink-0">{index + 1}</span>
                                        <span className={`text-sm truncate ${t.excluded ? 'text-[var(--md-text-sub)] line-through' : isCurrent ? 'font-medium text-[var(--md-text)]' : 'text-[var(--md-text)]'}`}>
                                            {t.name}
                                        </span>
                                        {popRank >= 0 && popRank < 3 && (
                                            <span className="shrink-0 text-[10px] tabular-nums" style={{ color: 'var(--md-text-sub)', opacity: popRank === 0 ? 1 : 0.65 }}
                                                title={`人気 ${t.popularity}（アルバム内${popRank + 1}位）`}>
                                                ●{t.popularity}
                                            </span>
                                        )}
                                    </button>
                                    <div className="flex items-center gap-1 shrink-0">
                                        <button
                                            onClick={() => handleAddToQueue(t.uri)}
                                            className="track-action-btn touch-manipulation"
                                            style={queuedTracks.has(t.uri) ? { color: 'var(--md-text)', borderColor: 'color-mix(in srgb, var(--md-text) 35%, var(--md-border))' } : undefined}
                                            title={queuedTracks.has(t.uri) ? 'Added!' : 'Add to Queue'}
                                            aria-label="Add to Queue"
                                            disabled={queuedTracks.has(t.uri)}
                                        >
                                            {queuedTracks.has(t.uri) ? <CheckCircle2 size={14} /> : 'Q'}
                                        </button>
                                        <TrackTankButton
                                            key={`tank-${t.id}`}
                                            trackId={t.id}
                                            className="track-action-btn touch-manipulation"
                                        />
                                        <button
                                            onClick={() => setOpenTrackId(open ? null : t.id)}
                                            aria-expanded={open}
                                            aria-label={`${t.name} を評価`}
                                            title="タップで評価"
                                            className={`md-key h-[30px] min-w-[38px] px-1.5 text-[11px] tabular-nums touch-manipulation ${t.excluded ? 'md-badge-rated' : t.rating >= 6 ? 'md-key-amber' : t.rating === 5 ? 'md-key-on' : t.rating > 0 ? 'md-badge-rated' : ''}`}
                                        >
                                            {badge}
                                        </button>
                                    </div>
                                </div>
                                {open && (
                                    <div className="flex gap-1.5 px-3 pb-2 pt-0.5">
                                        {[1, 2, 3, 4, 5].map((star) => {
                                            const selected = t.rating === star || (star === 5 && t.rating === 6);
                                            const timeless = star === 5 && t.rating === 6;
                                            return (
                                                <button
                                                    key={star}
                                                    onClick={() => handleRateTrack(t, star === 5 && t.rating === 5 ? 6 : star === 5 && t.rating === 6 ? 5 : star)}
                                                    aria-pressed={selected}
                                                    className={`md-key flex-1 h-9 text-sm tabular-nums ${timeless ? 'md-key-amber' : selected && star === 5 ? 'md-key-on' : selected ? 'md-badge-rated' : ''}`}
                                                >
                                                    {timeless ? '5★' : star}
                                                </button>
                                            );
                                        })}
                                        <button
                                            onClick={() => handleToggleExcluded(t)}
                                            aria-pressed={!!t.excluded}
                                            className={`md-key flex-1 h-9 text-[11px] tracking-[0.08em] ${t.excluded ? 'md-badge-rated' : ''}`}
                                        >
                                            INT
                                        </button>
                                        <button
                                            onClick={() => handleRateTrack(t, 0)}
                                            disabled={!t.rating}
                                            className="md-key flex-1 h-9 text-[11px] tracking-[0.08em] disabled:opacity-40"
                                        >
                                            CLR
                                        </button>
                                    </div>
                                )}
                            </div>
                            );
                        })}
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

            {/* ===== STATS SECTION: instrument bar ===== */}
            <div className="flex items-center justify-between gap-3 border border-[var(--md-border)] bg-[var(--md-bg)] rounded-[10px] px-3 py-2 mt-2 min-[560px]:mt-0 np-stats min-[560px]:col-span-2 min-[560px]:row-start-3 min-w-0 tabular-nums">
                <div className="flex items-center gap-3 text-[11px] text-[var(--md-text-sub)]">
                    <span className="flex items-center gap-1.5" title="アーティスト再生数">
                        ART <span className="font-bold text-[var(--md-text)] text-sm">{track.stats?.artist || 0}</span>
                    </span>
                    <span className="flex items-center gap-1.5" title="アルバム再生数">
                        ALB <span className="font-bold text-[var(--md-text)] text-sm">{track.stats?.album || 0}</span>
                    </span>
                    <span className="flex items-center gap-1.5" title="曲再生数">
                        TRK <span className="font-bold text-[var(--md-text)] text-sm">{track.stats?.track || 0}</span>
                    </span>
                </div>
                <div className="flex items-center gap-3">
                    <span className="text-[11px] text-[var(--md-text-sub)]" title="通算再生数">
                        #<span className="font-bold text-[var(--md-text)] text-sm">{track.stats?.total || 0}</span>
                    </span>
                    <button
                        onClick={() => { const v = period === 'today' ? 'month' : 'today'; setPeriod(v); localStorage.setItem('np-period', v); }}
                        className="md-key flex items-center gap-1.5 px-2 py-1 !rounded-[8px] whitespace-nowrap shrink-0"
                        title="表示期間を切り替え（今日 / 今月）"
                    >
                        <span className="text-[10px] tracking-[0.08em]">{period === 'today' ? 'TODAY' : 'MONTH'}</span>
                        <span className="font-bold text-sm">{period === 'today' ? (track.stats?.today || 0) : (track.stats?.month ?? track.stats?.today ?? 0)}</span>
                    </button>
                </div>
            </div>
        </div>
    );
}
