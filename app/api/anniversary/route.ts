import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// ---------------------------------------------------------------------------
// GET /api/anniversary?year=2007
//
// Anniversary digging list: albums released in `year` by artists who have
// at least one hearted (featured) album. Split into
//   listened  score >= 60 (already dug in)
//   dig       score < 60 or unrated (the digging targets)
// Muted artists/albums are excluded.
//
// Low-score rows can carry corrupted DB titles (the title audit only
// covered the 60+ cohort), so every album is verified against Spotify:
// the response carries the real Spotify title/artist/image and a
// title_mismatch flag when the DB title differs. Read-only; nothing is
// written back.
// ---------------------------------------------------------------------------

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

type AlbumRow = {
    id: string;
    title: string | null;
    artist_id: string | null;
    score: number | string | null;
    is_featured: boolean | null;
    total_tracks: number | null;
    release_date: string | null;
};

async function fetchAll<T>(
    build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>
): Promise<T[]> {
    const rows: T[] = [];
    const PAGE = 1000;
    for (let from = 0; ; from += PAGE) {
        const { data, error } = await build(from, from + PAGE - 1);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < PAGE) break;
    }
    return rows;
}

function normalizeTitle(s: string): string {
    return s
        .normalize('NFKD')
        .toLowerCase()
        .replace(/\(.*?\)|\[.*?\]/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

export async function GET(req: NextRequest) {
    try {
        const year = Number(req.nextUrl.searchParams.get('year') || '2007');
        if (!Number.isInteger(year) || year < 1900 || year > 2100) {
            return NextResponse.json({ error: 'invalid year' }, { status: 400 });
        }

        // Artists with at least one hearted album.
        const featuredRows = await fetchAll<{ artist_id: string | null }>((from, to) =>
            supabaseAdmin
                .from('albums')
                .select('artist_id')
                .eq('is_featured', true)
                .range(from, to)
        );
        const featuredArtistIds = new Set(
            featuredRows.map((r) => r.artist_id).filter(Boolean) as string[]
        );

        const [{ data: mutedArtists }, { data: mutedAlbums }] = await Promise.all([
            supabaseAdmin.from('muted_artists').select('artist_id'),
            supabaseAdmin.from('muted_albums').select('album_id'),
        ]);
        const mutedArtistIds = new Set((mutedArtists || []).map((r: any) => r.artist_id));
        const mutedAlbumIds = new Set((mutedAlbums || []).map((r: any) => r.album_id));

        // All albums released in the target year, filtered in memory
        // (the featured-artist set is too large for a single .in() list).
        const yearAlbums = await fetchAll<AlbumRow>((from, to) =>
            supabaseAdmin
                .from('albums')
                .select('id,title,artist_id,score,is_featured,total_tracks,release_date')
                .eq('type', 'album')
                .gte('release_date', `${year}-01-01`)
                .lt('release_date', `${year + 1}-01-01`)
                .range(from, to)
        );

        const targets = yearAlbums.filter(
            (a) =>
                a.artist_id &&
                featuredArtistIds.has(a.artist_id) &&
                !mutedArtistIds.has(a.artist_id) &&
                !mutedAlbumIds.has(a.id)
        );

        // Artist names from DB (fallback when Spotify lookup fails).
        const artistIds = [...new Set(targets.map((a) => a.artist_id as string))];
        const artistNames = new Map<string, string>();
        for (let i = 0; i < artistIds.length; i += 100) {
            const { data } = await supabaseAdmin
                .from('artists')
                .select('id,name')
                .in('id', artistIds.slice(i, i + 100));
            for (const r of data || []) artistNames.set(r.id, r.name);
        }

        // Verify titles against Spotify (20 albums per call).
        const spotifyInfo = new Map<
            string,
            { title: string; artist: string; image: string | null; url: string }
        >();
        try {
            const accessToken = await getValidAccessToken();
            if (!accessToken) throw new Error('Not authenticated');
            spotifyApi.setAccessToken(accessToken);
            const ids = targets.map((a) => a.id).filter((id): id is string => !!id);
            for (let i = 0; i < ids.length; i += 20) {
                const res = await spotifyApi.getAlbums(ids.slice(i, i + 20));
                for (const album of res.body.albums || []) {
                    if (!album) continue;
                    spotifyInfo.set(album.id, {
                        title: album.name,
                        artist: album.artists?.[0]?.name || '',
                        image: album.images?.[album.images.length - 1]?.url || null,
                        url: album.external_urls?.spotify || '',
                    });
                }
            }
        } catch (e) {
            // Spotify verification is best-effort; DB data still returns.
            console.error('anniversary: spotify lookup failed', e);
        }

        const albums = targets
            .map((a) => {
                const sp = spotifyInfo.get(a.id);
                const score = a.score == null ? null : Number(a.score);
                return {
                    id: a.id,
                    title: sp?.title || a.title || '',
                    db_title: a.title || '',
                    title_mismatch: sp
                        ? normalizeTitle(sp.title) !== normalizeTitle(a.title || '')
                        : false,
                    artist: sp?.artist || artistNames.get(a.artist_id as string) || '',
                    artist_id: a.artist_id,
                    score,
                    is_featured: a.is_featured === true,
                    total_tracks: a.total_tracks,
                    release_date: a.release_date,
                    image: sp?.image || null,
                    url: sp?.url || `https://open.spotify.com/album/${a.id}`,
                };
            })
            .sort((x, y) => (y.score ?? -1) - (x.score ?? -1));

        return NextResponse.json({
            year,
            total: albums.length,
            listened: albums.filter((a) => (a.score ?? 0) >= 60),
            dig: albums.filter((a) => (a.score ?? 0) < 60),
        });
    } catch (e: any) {
        console.error('anniversary error', e);
        return NextResponse.json({ error: e.message || 'error' }, { status: 500 });
    }
}
