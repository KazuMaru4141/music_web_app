import { NextRequest, NextResponse } from 'next/server';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// POST /api/player/queue  { album_id } or { track_id }
// Adds tracks to the Spotify playback queue. For an album, queues up to
// the top 3 popular tracks (>= 1 minute), same selection spirit as
// AlbumTank. Used by the home-screen widget.
// ---------------------------------------------------------------------------

export async function POST(req: NextRequest) {
    const body = await req.json().catch(() => null);
    const albumId = body?.album_id ? String(body.album_id) : null;
    // NowPlaying track rows send { uri: 'spotify:track:<id>' }
    const trackId = body?.track_id ? String(body.track_id)
        : (typeof body?.uri === 'string' ? body.uri.split(':').pop() : null);
    if (!albumId && !trackId) {
        return NextResponse.json({ error: 'album_id or track_id is required' }, { status: 400 });
    }

    const accessToken = await getValidAccessToken().catch(() => null);
    if (!accessToken) {
        return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }
    spotifyApi.setAccessToken(accessToken);

    try {
        const devices = await spotifyApi.getMyDevices();
        const active = devices.body.devices.find((d) => d.is_active);
        const deviceId = active?.id ?? undefined;

        let trackIds: string[] = [];
        if (trackId) {
            trackIds = [trackId];
        } else {
            const album = await spotifyApi.getAlbum(albumId!);
            const ids = album.body.tracks.items.map((t) => t.id).filter(Boolean) as string[];
            const tracks = await spotifyApi.getTracks(ids.slice(0, 50));
            trackIds = tracks.body.tracks
                .filter((t) => t && t.duration_ms >= 60000)
                .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
                .slice(0, 3)
                .map((t) => t.id);
        }

        // No active device (e.g. morning, nothing playing yet): queue
        // endpoint 404s. Fall back to starting playback on any available
        // device with these tracks.
        if (!active) {
            const anyDevice = devices.body.devices.find((d) => d.id);
            if (!anyDevice) {
                return NextResponse.json(
                    { error: '再生デバイスが見つからないよ。Spotifyを開いてから試してね' },
                    { status: 409 }
                );
            }
            const res = await fetch(
                `https://api.spotify.com/v1/me/player/play?device_id=${anyDevice.id}`,
                {
                    method: 'PUT',
                    headers: {
                        Authorization: `Bearer ${accessToken}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify({ uris: trackIds.map((id) => `spotify:track:${id}`) }),
                }
            );
            if (!res.ok) {
                const detail = await res.text().catch(() => '');
                throw new Error(`Spotify play ${res.status}: ${detail.slice(0, 200)}`);
            }
            return NextResponse.json({ success: true, queued: trackIds.length, started: true });
        }

        let queued = 0;
        for (const id of trackIds) {
            // Direct REST call: spotify-web-api-node's addToQueue drops the
            // uri query param in this version ("Missing track URI").
            const params = new URLSearchParams({ uri: `spotify:track:${id}` });
            if (deviceId) params.set('device_id', deviceId);
            const res = await fetch(`https://api.spotify.com/v1/me/player/queue?${params}`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${accessToken}` },
            });
            if (!res.ok) {
                const detail = await res.text().catch(() => '');
                throw new Error(`Spotify queue ${res.status}: ${detail.slice(0, 200)}`);
            }
            queued++;
        }
        return NextResponse.json({ success: true, queued });
    } catch (e: any) {
        return NextResponse.json(
            { error: e?.body?.error?.message || e?.message || 'queue failed' },
            { status: 500 }
        );
    }
}

export async function GET() {
    const accessToken = await getValidAccessToken().catch(() => null);
    if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    const res = await fetch('https://api.spotify.com/v1/me/player/queue', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
    });
    if (!res.ok) return NextResponse.json({ error: `Spotify queue ${res.status}` }, { status: 502 });
    const data = await res.json().catch(() => null);
    const map = (t: any) => t ? {
        id: t.id, name: t.name,
        artist: (t.artists || []).map((a: any) => a.name).join(', '),
        album: t.album?.name ?? '',
        image: t.album?.images?.[0]?.url ?? null,
    } : null;
    return NextResponse.json({
        currently_playing: map(data?.currently_playing),
        queue: (data?.queue || []).map(map).filter(Boolean),
    });
}
