'use client';

import { useEffect, useState } from 'react';
import { Trophy } from 'lucide-react';

// Badge for NowPlaying: shows the playing album's rank in its yearly
// best list, e.g. "2026 Best #12".
//
// The rank comes from the existing GET /api/best?year=... response, so it
// always matches the /best page exactly (same cohort, same order):
//   - cohort year: the selection year of the album's release date.
//     /api/best counts Dec releases into the NEXT year
//     (year Y covers Y-1-12-01 .. Y-11-30), so a December release
//     belongs to cohort Y+1.
//   - only albums on that list (score >= 60, album type) have a rank.
//     Albums not on the list render nothing.
// albumScore is a prop only as a refresh trigger: after the user rates a
// track, the album score (and possibly its rank) changes, so the cohort
// list is re-fetched and the badge re-computed.
//
// Retry: the fetch used to run exactly once per (album, score) change, so
// a single transient failure (network hiccup, cold start, empty response)
// left the badge missing until the score changed. Failures and empty
// lists are now retried with backoff (1.5s -> 3s -> 6s, up to 3 retries).
// A non-empty list that simply does not contain the album is a definitive
// "no badge" answer and is NOT retried.
//
// Edition fallback: Spotify often plays a different edition of an album
// than the one stored in the DB (different album id, same title/artist),
// which made the strict id match miss albums that ARE on the list
// (e.g. Vampire Weekend s/t: playing 5fedTyx..., listed as 7JcfNKX...).
// When the id is not found, fall back to a normalized title + artist
// match within the same year's list.
const RETRY_DELAYS_MS = [1500, 3000, 6000];

function normalizeKey(text: string): string {
    return text
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9faf]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

export default function BestRankBadge({
    albumId,
    releaseDate,
    albumScore,
    albumTitle,
    artistName,
}: {
    albumId: string;
    releaseDate?: string;
    albumScore?: number;
    albumTitle?: string;
    artistName?: string;
}) {
    const [rank, setRank] = useState<{ year: number; rank: number; total: number } | null>(null);
    const [allTimeRank, setAllTimeRank] = useState<number | null>(null);

    const cohortYear = (() => {
        if (!releaseDate) return null;
        const m = /^(\d{4})(?:-(\d{2}))?/.exec(releaseDate);
        if (!m) return null;
        const year = parseInt(m[1], 10);
        const month = m[2] ? parseInt(m[2], 10) : 0;
        return month === 12 ? year + 1 : year;
    })();

    useEffect(() => {
        if (!albumId || !cohortYear) {
            setRank(null);
            return;
        }
        let cancelled = false;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const attempt = async (attemptIndex: number) => {
            let shouldRetry = false;
            try {
                const res = await fetch(`/api/best?year=${cohortYear}`, { cache: 'no-store' });
                if (!res.ok) {
                    shouldRetry = true;
                } else {
                    const data = await res.json();
                    const albums: any[] = data.albums || [];
                    if (albums.length === 0) {
                        // An empty cohort list for a rated album is treated
                        // as a transient failure, not as "no badge".
                        shouldRetry = true;
                    } else {
                        let idx = albums.findIndex((a) => a.id === albumId);
                        if (idx < 0 && albumTitle) {
                            // Different edition playing: match by title (+ artist).
                            const t = normalizeKey(albumTitle);
                            const ar = artistName ? normalizeKey(artistName) : null;
                            idx = albums.findIndex(
                                (a) =>
                                    normalizeKey(a.name || '') === t &&
                                    (!ar || normalizeKey(a.artist || '') === ar)
                            );
                        }
                        if (!cancelled) {
                            setRank(idx >= 0 ? { year: cohortYear, rank: idx + 1, total: albums.length } : null);
                        }
                        return;
                    }
                }
            } catch {
                shouldRetry = true;
            }
            if (shouldRetry && !cancelled && attemptIndex < RETRY_DELAYS_MS.length) {
                timer = setTimeout(() => { void attempt(attemptIndex + 1); }, RETRY_DELAYS_MS[attemptIndex]);
            }
        };

        void attempt(0);
        return () => {
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [albumId, cohortYear, albumScore, albumTitle, artistName]);

    useEffect(() => {
        if (!albumId) { setAllTimeRank(null); return; }
        let cancelled = false;
        (async () => {
            try {
                const res = await fetch('/api/best?year=all', { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                const albums: any[] = data.albums || [];
                let idx = albums.findIndex((a) => a.id === albumId);
                if (idx < 0 && albumTitle) {
                    const t = normalizeKey(albumTitle);
                    const ar = artistName ? normalizeKey(artistName) : null;
                    idx = albums.findIndex((a) => normalizeKey(a.name || '') === t && (!ar || normalizeKey(a.artist || '') === ar));
                }
                if (!cancelled) setAllTimeRank(idx >= 0 && idx < 100 ? idx + 1 : null);
            } catch { /* badge is optional */ }
        })();
        return () => { cancelled = true; };
    }, [albumId, albumScore, albumTitle, artistName]);

    if (!rank && !allTimeRank) return null;

    return (
        <>
            {rank && (
                <span className="md-label px-1.5 py-px whitespace-nowrap text-[10px] tabular-nums inline-flex items-center gap-1">
                    <Trophy size={10} />
                    {rank.year} #{rank.rank}
                </span>
            )}
            {allTimeRank && (
                <span className="px-1.5 py-px text-[10px] rounded-[6px] border whitespace-nowrap tabular-nums inline-flex items-center gap-1" style={{ borderColor: 'var(--md-amber)', color: 'var(--md-amber)', background: 'var(--md-surface)' }}>
                    <Trophy size={10} />
                    All-Time #{allTimeRank}
                </span>
            )}
        </>
    );
}
