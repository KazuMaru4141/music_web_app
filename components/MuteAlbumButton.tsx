'use client';

import { useEffect, useState } from 'react';
import { Ban, Loader2 } from 'lucide-react';

// Album block button for the NowPlaying deck.
// Toggle: mutes / unmutes the current album in the muted_albums table
// via /api/mute-album. Muted albums are excluded from DailyBlend.
// The muted state is fetched on mount, so the button reflects the
// table even after a reload.
//
// Usage in components/NowPlaying.tsx, next to <ArtistTankButton />:
//   <MuteAlbumButton
//     key={`mute-${track.album_id}`}
//     albumId={track.album_id}
//     albumName={track.album}
//     className="(same className as the AlbumTankButton)"
//   />
// The key={album_id} makes the button reset when the album changes.
export default function MuteAlbumButton({
    albumId,
    albumName,
    className,
}: {
    albumId: string;
    albumName?: string;
    className?: string;
}) {
    const [muted, setMuted] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!albumId) return;
        let cancelled = false;
        fetch(`/api/mute-album?album_id=${encodeURIComponent(albumId)}`)
            .then((res) => res.json())
            .then((data) => {
                if (!cancelled) setMuted(!!data.muted);
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [albumId]);

    const onClick = async () => {
        if (busy || !albumId) return;
        const next = !muted;
        setBusy(true);
        try {
            const res = await fetch('/api/mute-album', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    album_id: albumId,
                    album_name: albumName ?? '',
                    muted: next,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || 'Block update failed');
            setMuted(next);
        } catch (e: any) {
            alert(`ブロックの更新ができませんでした: ${e.message}`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <button
            onClick={onClick}
            disabled={busy}
            className={className}
            title={muted ? 'このアルバムのブロックを解除' : 'このアルバムをブロック（DailyBlendに出さない）'}
        >
            {busy ? (
                <Loader2 size={18} className="animate-spin" />
            ) : (
                <Ban size={18} color={muted ? 'var(--md-amber)' : 'currentColor'} />
            )}
        </button>
    );
}
