import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';

// GET /api/label-dig?label_id=57424&decade=2000
// Discogs label releases (albums only), Spotify-verified, DB score attached.
// Requires DISCOGS_TOKEN env var.

const supabaseAdmin = createClient(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
);

function norm(s: string): string {
    return s.normalize('NFKD').toLowerCase().replace(/\(\d+\)/g, ' ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

export async function GET(req: NextRequest) {
    const token = process.env.DISCOGS_TOKEN;
    if (!token) {
        return NextResponse.json({ error: 'DISCOGS_TOKEN が未設定です。Vercelの環境変数に設定してください。', configured: false }, { status: 503 });
    }
    const labelId = req.nextUrl.searchParams.get('label_id');
    const decade = Number(req.nextUrl.searchParams.get('decade') || '0');
    if (!labelId || !/^\d+$/.test(labelId)) {
        return NextResponse.json({ error: 'label_id required' }, { status: 400 });
    }
    try {
        const headers = { Authorization: `Discogs token=${token}`, 'User-Agent': 'DeepDiveMusicApp/1.0' };
        const labelRes = await fetch(`https://api.discogs.com/labels/${labelId}`, { headers, next: { revalidate: 86400 } } as any);
        if (!labelRes.ok) return NextResponse.json({ error: `Discogs label ${labelRes.status}` }, { status: 502 });
        const label = await labelRes.json();

        const seen = new Set<number>();
        const releases: any[] = [];
        let totalPages = 1;
        for (let page = 1; page <= Math.min(totalPages, 40); page++) {
            let r: Response | null = null;
            for (let attempt = 0; attempt < 4; attempt++) {
                r = await fetch(`https://api.discogs.com/labels/${labelId}/releases?page=${page}&per_page=100`, { headers, next: { revalidate: 86400 } } as any);
                if (r.ok) break;
                if (r.status !== 429) break;
                await new Promise((res) => setTimeout(res, 3000 * (attempt + 1)));
            }
            if (!r || !r.ok) throw new Error(`Discogs releases ${r?.status}`);
            const d = await r.json();
            totalPages = d.pagination?.pages || 1;
            for (const rel of d.releases || []) {
                if (seen.has(rel.id)) continue;
                seen.add(rel.id);
                const fmt = String(rel.format || '');
                if (!/album/i.test(fmt) || /comp/i.test(fmt)) continue;
                const artist = String(rel.artist || '').replace(/\s*\(\d+\)\s*$/, '');
                if (!artist || /various/i.test(artist)) continue;
                releases.push({ discogs_id: rel.id, artist, title: rel.title, year: rel.year || null });
            }
            
        }
        const seenKey = new Set<string>();
        const deduped = releases.filter((x) => { const k = norm(x.artist) + '|' + norm(x.title); if (seenKey.has(k)) return false; seenKey.add(k); return true; });
        let filtered = deduped.filter((x) => !decade || (x.year >= decade && x.year < decade + 10));
        filtered.sort((a, b) => (a.year || 9999) - (b.year || 9999));
        const total = filtered.length;
        const offset = Math.max(0, Number(req.nextUrl.searchParams.get('offset') || '0'));
        filtered = filtered.slice(offset, offset + 80);

        const accessToken = await getValidAccessToken();
        if (accessToken) spotifyApi.setAccessToken(accessToken);
        const out: any[] = [];
        for (let i = 0; i < filtered.length; i += 5) {
            const chunk = filtered.slice(i, i + 5);
            const results = await Promise.all(chunk.map(async (rel) => {
                let spotify: any = null;
                if (accessToken) {
                    try {
                        const s = await spotifyApi.searchAlbums(`album:${rel.title} artist:${rel.artist}`, { limit: 3, market: 'JP' } as any);
                        const items = s.body.albums?.items || [];
                        spotify = items.find((a: any) => norm(a.name) === norm(rel.title)) || null;
                    } catch { /* quota etc: leave unverified */ }
                }
                return { ...rel, spotify_id: spotify?.id || null,
                    image: spotify?.images?.[0]?.url || null,
                    url: spotify?.external_urls?.spotify || null, score: null as number | null };
            }));
            out.push(...results);
        }
        const ids = out.map((x) => x.spotify_id).filter(Boolean);
        if (ids.length) {
            const { data } = await supabaseAdmin.from('albums').select('id,score').in('id', ids);
            const scoreMap = new Map((data || []).map((r: any) => [r.id, Number(r.score)]));
            for (const x of out) if (x.spotify_id && scoreMap.has(x.spotify_id)) x.score = scoreMap.get(x.spotify_id);
        }
        return NextResponse.json({ configured: true, label: { id: label.id, name: label.name }, total, releases: out });
    } catch (e: any) {
        return NextResponse.json({ error: e.message || 'label-dig failed' }, { status: 500 });
    }
}
