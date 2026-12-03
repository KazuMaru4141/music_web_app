'use client';

import { useState } from 'react';
import { Plus, Check, Loader2 } from 'lucide-react';

// "go to album tank" button for the NowPlaying deck.
// Adds the top-3 popular tracks of the given album to AlbumTank
// via POST /api/album-tank (albums only, >= 1 min, no duplicates).
//
// Usage in components/NowPlaying.tsx, next to the heart button:
//   <AlbumTankButton
//     key={track.album_id}
//     albumId={track.album_id}
//     className="(same className as the heart / trophy round button)"
//   />
// The key={album_id} makes the button reset when the album changes.
export default function AlbumTankButton({
    albumId,
    className,
}: {
    albumId: string;
    className?: string;
}) {
    const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');

    const onClick = async () => {
        if (state !== 'idle' || !albumId) return;
        setState('busy');
        try {
            const res = await fetch('/api/album-tank', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ album_ids: [albumId] }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'AlbumTank failed');
            const result = (data.results || [])[0];
            if (result?.status === 'added') {
                setState('done');
            } else {
                setState('idle');
                alert(result?.reason || '追加できる曲がありませんでした');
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
            title="go to album tank（人気上位3曲をAlbumTankへ）"
        >
            {state === 'busy' ? (
                <Loader2 size={18} className="animate-spin" />
            ) : state === 'done' ? (
                <Check size={18} />
            ) : (
                <Plus size={18} />
            )}
        </button>
    );
}
