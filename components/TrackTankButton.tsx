'use client';

import { useState } from 'react';
import { Plus, Check, Loader2 } from 'lucide-react';

// Per-track "go to album tank" button for the This Album list in
// NowPlaying. Adds exactly this track to AlbumTank via
// POST /api/album-tank { track_ids: [id] } (track mode: explicit
// picks are added as-is, even when already rated; tracks already
// in AlbumTank are skipped server-side and reported back).
export default function TrackTankButton({
    trackId,
    className,
}: {
    trackId: string;
    className?: string;
}) {
    const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');

    const onClick = async () => {
        if (state !== 'idle' || !trackId) return;
        setState('busy');
        try {
            const res = await fetch('/api/album-tank', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ track_ids: [trackId] }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'AlbumTank failed');
            const result = (data.results || [])[0];
            if (result?.status === 'added') {
                setState('done');
            } else {
                setState('idle');
                alert(result?.reason || '追加できませんでした');
            }
        } catch (e: any) {
            setState('idle');
            alert(`AlbumTankに追加できませんでした: ${e.message}`);
        }
    };

    return (
        <button
            onClick={onClick}
            disabled={state === 'busy'}
            className={className}
            title="go to album tank（この曲をAlbumTankへ）"
        >
            {state === 'busy' ? (
                <Loader2 size={16} className="animate-spin" />
            ) : state === 'done' ? (
                <Check size={16} />
            ) : (
                <Plus size={16} />
            )}
        </button>
    );
}
