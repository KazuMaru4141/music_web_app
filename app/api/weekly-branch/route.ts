import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import spotifyApi, { getValidAccessToken } from '@/lib/spotify';
import { supabase } from '@/lib/supabase';
import { normalizeKey } from '@/lib/lastfm';

// ---------------------------------------------------------------------------
// POST /api/weekly-branch
// Body: { dry_run?: boolean }  (default true; only an explicit false runs)
// Header: x-cron-secret (or Authorization: Bearer ...) when CRON_SECRET set.
//
// Weekly Branch: seeds = top 12 artists of the last 30 days (plays + recent
// high ratings + hearted albums). Candidates come from Last.fm
// artist.getsimilar (limit 30 per seed) and are ranked by intersection
// score = sqrt(seedCount) * matchSum * 100, so artists recommended by
// several seeds float up. Known artists (played once / rated / hearted
// album), muted artists, seeds themselves and artists selected in the
// last 90 days are excluded. The top 10 verified on Spotify (2 top tracks
// each) replace the public playlist "Deep Dive: Weekly Branch" and are
// recorded in branch_weekly_history. Email/X drafts are returned in the
// response; sending is the external cron's job. Run Sundays 07:00 JST
// from an external cron; no GitHub Action.
// ---------------------------------------------------------------------------

const PLAYLIST_NAME = 'Deep Dive: Weekly Branch';
const MARKET = 'JP';
const MIN_DURATION_MS = 60_000;
const SEED_COUNT = 12;
const PICK_COUNT = 10;
const VERIFY_LIMIT = 120;
const DAY_MS = 24 * 60 * 60 * 1000;
const LASTFM_KEY = process.env.LASTFM_API_KEY;

// History table has RLS with no policies: service role only.
const supabaseAdmin = process.env.SUPABASE_SERVICE_ROLE_KEY
    ? createClient(
        (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL)!,
        process.env.SUPABASE_SERVICE_ROLE_KEY,
        { auth: { persistSession: false } }
    )
    : supabase;

type Seed = {
    name: string;
    key: string;
    plays30d: number;
    star4: number;
    star5: number;
    hearts: number;
    score: number;
};

type Candidate = {
    name: string;
    key: string;
    via: { seed: string; match: number }[];
    matchSum: number;
    score: number;
};

type Pick = Candidate & {
    spotifyId: string;
    popularity: number | null;
    album: string | null;
    tracks: { id: string; uri: string; name: string }[];
};

// Intersection first: candidates recommended by 2+ seeds outrank single-seed
// ones (a lone match=1.0 would otherwise score 100 and float to the top).
// Within each tier, existing intersection score decides.
function byIntersection(a: Candidate, b: Candidate): number {
    const tier = (c: Candidate) => (c.via.length >= 2 ? 0 : 1);
    return tier(a) - tier(b) || b.score - a.score;
}

function primaryKey(artistKey: string): string {
    // plays.artist_key may glue featured artists on ("a feat b"); the
    // primary artist is the prefix (same rule as play-count matching).
    const k = artistKey || '';
    const idx = k.indexOf(' feat ');
    return idx > 0 ? k.slice(0, idx) : k;
}

async function fetchAll(build: (q: any) => any, table: string, cols: string): Promise<any[]> {
    const rows: any[] = [];
    let from = 0;
    for (;;) {
        const { data, error } = await build(supabase.from(table).select(cols)).range(from, from + 999);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < 1000) break;
        from += 1000;
    }
    return rows;
}

async function fetchSimilar(name: string): Promise<{ name: string; match: number }[]> {
    if (!LASTFM_KEY) return [];
    const url = new URL('https://ws.audioscrobbler.com/2.0/');
    url.searchParams.set('method', 'artist.getsimilar');
    url.searchParams.set('artist', name);
    url.searchParams.set('api_key', LASTFM_KEY);
    url.searchParams.set('format', 'json');
    url.searchParams.set('limit', '30');
    const res = await fetch(url.toString(), { next: { revalidate: 604800 } });
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.similarartists?.artist || [])
        .map((a: any) => ({ name: a.name as string, match: Number(a.match) || 0 }))
        .filter((a: any) => a.name);
}

async function artistNamesById(ids: string[]): Promise<Map<string, string>> {
    const map = new Map<string, string>();
    const uniq = [...new Set(ids.filter(Boolean))];
    for (let i = 0; i < uniq.length; i += 100) {
        const { data, error } = await supabase
            .from('artists').select('id, name').in('id', uniq.slice(i, i + 100));
        if (error) throw error;
        for (const r of data || []) if (r.name) map.set(r.id, r.name);
    }
    return map;
}

async function buildSeeds(now: number, mutedKeys: Set<string>): Promise<Seed[]> {
    const since = new Date(now - 30 * DAY_MS).toISOString();
    const byKey = new Map<string, Seed>();
    const ensure = (name: string): Seed | null => {
        const key = normalizeKey(name);
        if (!key || mutedKeys.has(key)) return null;
        let s = byKey.get(key);
        if (!s) {
            s = { name, key, plays30d: 0, star4: 0, star5: 0, hearts: 0, score: 0 };
            byKey.set(key, s);
        }
        return s;
    };

    // Plays, last 30 days (paged; 1000-row cap)
    const plays = await fetchAll(
        (q) => q.gte('played_at', since), 'plays', 'artist_key, artist_name'
    );
    for (const p of plays) {
        const key = primaryKey(p.artist_key || '');
        if (!key || mutedKeys.has(key)) continue;
        let s = byKey.get(key);
        if (!s) {
            s = { name: p.artist_name || key, key, plays30d: 0, star4: 0, star5: 0, hearts: 0, score: 0 };
            byKey.set(key, s);
        }
        s.plays30d++;
    }

    // Recent high ratings: saved_at in last 30d & rating>=4 (approximation;
    // there is no dedicated rated-at column)
    const rated = await fetchAll(
        (q) => q.gte('rating', 4).gte('saved_at', since).eq('excluded', false),
        'songs', 'album_id, rating'
    );
    const albumIds = [...new Set(rated.map((r) => r.album_id).filter(Boolean))];
    const albumArtist = new Map<string, string>();
    for (let i = 0; i < albumIds.length; i += 100) {
        const { data, error } = await supabase
            .from('albums').select('id, artist_id').in('id', albumIds.slice(i, i + 100));
        if (error) throw error;
        for (const a of data || []) if (a.artist_id) albumArtist.set(a.id, a.artist_id);
    }
    const ratedNames = await artistNamesById([...albumArtist.values()]);
    for (const r of rated) {
        const name = ratedNames.get(albumArtist.get(r.album_id) || '');
        if (!name) continue;
        const s = ensure(name);
        if (!s) continue;
        s.star4++;
        if (r.rating >= 5) s.star5++;
    }

    // Hearted albums
    const hearts = await fetchAll(
        (q) => q.eq('is_featured', true), 'albums', 'artist_id'
    );
    const heartNames = await artistNamesById(hearts.map((h) => h.artist_id));
    for (const h of hearts) {
        const name = heartNames.get(h.artist_id);
        if (!name) continue;
        const s = ensure(name);
        if (s) s.hearts++;
    }

    const seeds = [...byKey.values()]
        .filter((s) => s.plays30d > 0 || s.star4 > 0)
        .map((s) => ({
            ...s,
            score:
                Math.log2(1 + s.plays30d) * 10 +
                Math.min(s.star4, 5) * 8 +
                Math.min(s.star5, 3) * 6 +
                Math.min(s.hearts, 2) * 5,
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, SEED_COUNT);
    return seeds;
}

async function isKnown(c: Candidate, spotifyId: string): Promise<boolean> {
    // Played at least once (primary-artist prefix match on artist_key)
    const { count, error } = await supabase
        .from('plays')
        .select('id', { count: 'exact', head: true })
        .or(`artist_key.eq.${c.key},artist_key.like.${c.key} %`);
    if (!error && (count ?? 0) > 0) return true;

    // Hearted album or rated track, via DB artist rows matching by
    // Spotify id or exact name.
    const artistIds = new Set<string>([spotifyId]);
    const { data: byName } = await supabase
        .from('artists').select('id, name').ilike('name', c.name.trim()).limit(5);
    for (const r of byName || []) {
        if (normalizeKey(r.name || '') === c.key) artistIds.add(r.id);
    }
    const { data: albums } = await supabase
        .from('albums').select('id, is_featured').in('artist_id', [...artistIds]);
    if (!albums || albums.length === 0) return false;
    if (albums.some((a: any) => a.is_featured === true)) return true;
    const ids = albums.map((a: any) => a.id);
    for (let i = 0; i < ids.length; i += 100) {
        const { data: rated } = await supabase
            .from('songs').select('id').in('album_id', ids.slice(i, i + 100))
            .gt('rating', 0).limit(1);
        if (rated && rated.length > 0) return true;
    }
    return false;
}

const VERSION_TAIL = /\b(live|remix|acoustic|demo|karaoke|instrumental)\b/i;

async function verifyCandidate(
    c: Candidate, mutedIds: Set<string>
): Promise<Pick | null> {
    const found = await spotifyApi.searchArtists(c.name, { limit: 5 } as any);
    const items: any[] = (found.body as any)?.artists?.items || [];
    const hit = items.find((a) => normalizeKey(a.name || '') === c.key);
    if (!hit || mutedIds.has(hit.id)) return null;
    if (await isKnown(c, hit.id)) return null;

    const topRes = await spotifyApi.getArtistTopTracks(hit.id, MARKET);
    const top: any[] = ((topRes.body as any).tracks || [])
        .filter(Boolean)
        .filter((t: any) => t.duration_ms >= MIN_DURATION_MS && t.is_playable !== false)
        .sort((a: any, b: any) => {
            const rank = (t: any) =>
                (t.album?.album_type === 'album' ? 0 : 1) +
                (VERSION_TAIL.test(t.name || '') || VERSION_TAIL.test(t.album?.name || '') ? 2 : 0);
            return rank(a) - rank(b) || (b.popularity ?? 0) - (a.popularity ?? 0);
        });
    const tracks: Pick['tracks'] = [];
    const seenTitles = new Set<string>();
    for (const t of top) {
        const titleKey = normalizeKey(t.name || '');
        if (!t.id || seenTitles.has(titleKey)) continue;
        seenTitles.add(titleKey);
        tracks.push({ id: t.id, uri: t.uri, name: t.name });
        if (tracks.length >= 2) break;
    }
    if (tracks.length < 2) return null;
    const album = top.find((t) => t.id === tracks[0].id)?.album?.name ?? null;
    return {
        ...c,
        spotifyId: hit.id,
        popularity: hit.popularity ?? null,
        album,
        tracks,
    };
}

function jstDate(now: number): { iso: string; slash: string } {
    const d = new Date(now + 9 * 60 * 60 * 1000);
    const iso = d.toISOString().slice(0, 10);
    return { iso, slash: iso.replace(/-/g, '/') };
}

function buildDrafts(picks: Pick[], seeds: Seed[], playlistUrl: string | null, slash: string) {
    const urlLine = playlistUrl || '(プレイリストURLは本実行後に確定)';
    const topVia = [...picks]
        .sort((a, b) => b.via.length - a.via.length || b.score - a.score)
        .slice(0, 4);
    const xLines = [
        '⚓ Weekly Branch 今週の未聴ディグ10選',
        ...topVia.map(
            (p) => `・${p.name}（via ${p.via.slice(0, 2).map((v) => v.seed).join(', ')}）`
        ),
        urlLine,
    ];
    let xDraft = xLines.join('\n');
    while (xDraft.length > 200 && topVia.length > 3) {
        topVia.pop();
        xDraft = [
            '⚓ Weekly Branch 今週の未聴ディグ10選',
            ...topVia.map(
                (p) => `・${p.name}（via ${p.via.slice(0, 2).map((v) => v.seed).join(', ')}）`
            ),
            urlLine,
        ].join('\n');
    }

    const list = picks.map((p, i) =>
        [
            `${i + 1}. ${p.name}${p.album ? `『${p.album}』` : ''}` +
                `${p.popularity != null ? ` pop ${p.popularity}` : ''}`,
            `   via: ${p.via.map((v) => v.seed).join(', ')}`,
            `   https://open.spotify.com/artist/${p.spotifyId}`,
        ].join('\n')
    );
    const emailBody = [
        '⚓ Weekly Branch 今週の未聴ディグ10選',
        '',
        urlLine,
        '',
        ...list,
        '',
        '--- X投稿用下書き ---',
        xDraft,
        '',
        `Seed: ${seeds.map((s) => s.name).join(', ')}`,
    ].join('\n');
    return {
        email_subject: `⚓ Weekly Branch (${slash}) - 今週の未聴ディグ10選`,
        email_body: emailBody,
        x_draft: xDraft,
    };
}

export async function POST(req: NextRequest) {
    try {
        const secret = process.env.CRON_SECRET;
        if (secret) {
            const given =
                req.headers.get('x-cron-secret') ||
                (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
            if (given !== secret) {
                return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
            }
        }
        const body = await req.json().catch(() => ({}));
        const dryRun = body.dry_run !== false;
        const now = Date.now();
        const warnings: string[] = [];

        const accessToken = await getValidAccessToken();
        if (!accessToken) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
        spotifyApi.setAccessToken(accessToken);

        const { data: mutedRows } = await supabase
            .from('muted_artists').select('artist_id, artist_name');
        const mutedIds = new Set<string>((mutedRows || []).map((r: any) => r.artist_id).filter(Boolean));
        const mutedKeys = new Set<string>(
            (mutedRows || []).map((r: any) => normalizeKey(r.artist_name || '')).filter(Boolean)
        );

        const seeds = await buildSeeds(now, mutedKeys);
        if (seeds.length === 0) {
            return NextResponse.json({ error: 'Seedが見つかりませんでした', dry_run: dryRun }, { status: 404 });
        }
        const seedKeys = new Set(seeds.map((s) => s.key));

        // Recently selected (90d). Table may not exist yet: warn, don't fail.
        const recentKeys = new Set<string>();
        {
            const since = new Date(now - 90 * DAY_MS).toISOString().slice(0, 10);
            const { data, error } = await supabaseAdmin
                .from('branch_weekly_history')
                .select('artist_key')
                .gte('selected_on', since);
            if (error) {
                warnings.push(`branch_weekly_history取得失敗（90日除外なしで続行）: ${error.message}`);
            } else {
                for (const r of data || []) if (r.artist_key) recentKeys.add(r.artist_key);
            }
        }

        // Intersection scoring over Last.fm similar artists
        const candMap = new Map<string, Candidate>();
        for (const seed of seeds) {
            const similar = await fetchSimilar(seed.name);
            for (const s of similar) {
                const key = normalizeKey(s.name);
                if (!key || seedKeys.has(key) || mutedKeys.has(key) || recentKeys.has(key)) continue;
                let c = candMap.get(key);
                if (!c) {
                    c = { name: s.name, key, via: [], matchSum: 0, score: 0 };
                    candMap.set(key, c);
                }
                if (c.via.some((v) => v.seed === seed.name)) continue;
                c.via.push({ seed: seed.name, match: s.match });
                c.matchSum += s.match;
            }
        }
        const candidates = [...candMap.values()]
            .map((c) => ({
                ...c,
                via: [...c.via].sort((a, b) => b.match - a.match),
                score: Math.sqrt(c.via.length) * c.matchSum * 100,
            }))
            .sort(byIntersection)
            .slice(0, VERIFY_LIMIT);

        // Verify on Spotify in intersection order, concurrency 3, expanding in
        // stages up to VERIFY_LIMIT candidates until 10 picks are found.
        const picks: Pick[] = [];
        let verifiedCount = 0;
        let quotaError: string | null = null;
        for (let i = 0; i < candidates.length && picks.length < PICK_COUNT; i += 3) {
            const batch = candidates.slice(i, i + 3);
            verifiedCount += batch.length;
            const results = await Promise.all(batch.map(async (c) => {
                try {
                    return await verifyCandidate(c, mutedIds);
                } catch (e: any) {
                    const msg = String(e?.message || e);
                    if (/429|quota|rate/i.test(msg) || e?.statusCode === 429) quotaError = msg;
                    return null;
                }
            }));
            for (const r of results) if (r) picks.push(r);
            if (quotaError) break;
        }
        picks.sort(byIntersection);
        const selected = picks.slice(0, PICK_COUNT);
        if (quotaError) warnings.push(`Spotifyクォータ/レート制限の可能性: ${quotaError}`);
        if (selected.length === 0) {
            return NextResponse.json(
                { error: '選出できる候補がありませんでした', dry_run: dryRun, warnings },
                { status: 404 }
            );
        }

        const { iso, slash } = jstDate(now);
        let playlistId: string | null = null;
        let playlistUrl: string | null = null;

        if (!dryRun) {
            const me = await (spotifyApi as any).getMe();
            const userId = (me.body as any).id;
            for (let offset = 0; offset < 500 && !playlistId; offset += 50) {
                const res = await (spotifyApi as any).getUserPlaylists(userId, { limit: 50, offset } as any);
                const items: any[] = (res.body as any).items || [];
                const hit = items.find((p) => p.name === PLAYLIST_NAME && p.owner?.id === userId);
                if (hit) playlistId = hit.id;
                if (items.length < 50) break;
            }
            const description = `${slash}更新｜Seed: ${seeds.map((s) => s.name).join(', ')}`;
            if (!playlistId) {
                const created = await (spotifyApi as any).createPlaylist(PLAYLIST_NAME, {
                    description, public: true,
                } as any);
                playlistId = (created.body as any).id;
            }
            const uris = [...new Set(selected.flatMap((p) => p.tracks.map((t) => t.uri)))];
            await (spotifyApi as any).replaceTracksInPlaylist(playlistId, uris);
            await (spotifyApi as any).changePlaylistDetails(playlistId, {
                description, public: true,
            }).catch(() => null);
            playlistUrl = `https://open.spotify.com/playlist/${playlistId}`;

            const { error: histError } = await supabaseAdmin
                .from('branch_weekly_history')
                .insert(selected.map((p) => ({
                    selected_on: iso,
                    artist_name: p.name,
                    artist_key: p.key,
                    spotify_artist_id: p.spotifyId,
                    via_seeds: p.via,
                    seed_count: p.via.length,
                    score: Math.round(p.score * 100) / 100,
                    popularity: p.popularity,
                    playlist_id: playlistId,
                })));
            if (histError) warnings.push(`履歴保存失敗: ${histError.message}`);
        }

        const drafts = buildDrafts(selected, seeds, playlistUrl, slash);
        return NextResponse.json({
            dry_run: dryRun,
            date: iso,
            seeds: seeds.map((s) => ({
                name: s.name,
                plays30d: s.plays30d,
                star4_30d: s.star4,
                star5_30d: s.star5,
                heart_albums: s.hearts,
                score: Math.round(s.score * 100) / 100,
            })),
            picks: selected.map((p, i) => ({
                rank: i + 1,
                artist: p.name,
                album: p.album,
                popularity: p.popularity,
                via: p.via.map((v) => v.seed),
                seed_count: p.via.length,
                score: Math.round(p.score * 100) / 100,
                artist_url: `https://open.spotify.com/artist/${p.spotifyId}`,
                tracks: p.tracks.map((t) => t.name),
            })),
            candidates_total: candMap.size,
            verified_count: verifiedCount,
            playlist_id: playlistId,
            playlist_url: playlistUrl,
            ...drafts,
            warnings,
        });
    } catch (error: any) {
        console.error('Weekly Branch error:', error);
        return NextResponse.json(
            { error: error.message || 'Weekly Branch failed' },
            { status: 500 }
        );
    }
}
