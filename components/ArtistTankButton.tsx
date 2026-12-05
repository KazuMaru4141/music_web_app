'use client';

import { useState } from 'react';
import { Mic, Check, Loader2 } from 'lucide-react';

// "go to artist tank" button for the NowPlaying deck.
// Adds the top-3 popular unrated tracks of the given artist to AlbumTank
// via POST /api/artist-tank (>= 1 min, no duplicates, unrated only).
//
// Usage in components/NowPlaying.tsx, next to <AlbumTankButton />:
//   <ArtistTankButton
//     key={`artist-${track.artist_id}`}
//     artistId={track.artist_id}
//     className="(same className as the AlbumTankButton)"
//   />
// The key={artist_id} makes the button reset when the artist changes.
export default function ArtistTankButton({
    artistId,
    className,
}: {
    artistId: string;
    className?: string;
}) {
    const [state, setState] = useState<'idle' | 'busy' | 'done'>('idle');

    const onClick = async () => {
        if (state !== 'idle' || !artistId) return;
        setState('busy');
        try {
            const res = await fetch('/api/artist-tank', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ artist_ids: [artistId] }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'ArtistTank failed');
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
            title="go to artist tank（アーティストの人気上位3曲をAlbumTankへ）"
        >
            {state === 'busy' ? (
                <Loader2 size={18} className="animate-spin" />
            ) : state === 'done' ? (
                <Check size={18} />
            ) : (
                <Mic size={18} />
            )}
        </button>
    );
}
