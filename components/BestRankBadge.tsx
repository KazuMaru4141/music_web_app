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
export default function BestRankBadge({
    albumId,
    releaseDate,
    albumScore,
}: {
    albumId: string;
    releaseDate?: string;
    albumScore?: number;
}) {
    const [rank, setRank] = useState<{ year: number; rank: number; total: number } | null>(null);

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
        (async () => {
            try {
                const res = await fetch(`/api/best?year=${cohortYear}`, { cache: 'no-store' });
                if (!res.ok) return;
                const data = await res.json();
                const albums: any[] = data.albums || [];
                const idx = albums.findIndex((a) => a.id === albumId);
                if (!cancelled) {
                    setRank(idx >= 0 ? { year: cohortYear, rank: idx + 1, total: albums.length } : null);
                }
            } catch {
                if (!cancelled) setRank(null);
            }
        })();
        return () => { cancelled = true; };
    }, [albumId, cohortYear, albumScore]);

    if (!rank) return null;

    return (
        <span className="px-2 py-0.5 acc-soft text-[10px] rounded-full border border-white/20 font-bold inline-flex items-center gap-1">
            <Trophy size={10} />
            {rank.year} Best #{rank.rank}
        </span>
    );
}
