import { normalizeForAutoResolve } from './parse';

// Pure merge / routing logic for the unified inbox (phase 1).
// Kept free of DB and Spotify calls so it can be unit-tested as-is.
// Spec: docs/specs/app-spec.md (Inbox統合) and the design document
// inbox-unification/SPEC.md §2.2-§2.4.

export type OriginKind =
    | 'link'
    | 'persona'
    | 'playlist'
    | 'watch'
    | 'apple'
    | 'playlist_manual';

export const ORIGIN_KINDS: OriginKind[] = [
    'link',
    'playlist_manual',
    'persona',
    'playlist',
    'watch',
    'apple',
];

export function isOriginKind(value: unknown): value is OriginKind {
    return typeof value === 'string' && (ORIGIN_KINDS as string[]).includes(value);
}

/** Kinds that mean "the user chose this themselves" (PickTank side). */
export const SELF_CHOSEN_KINDS: OriginKind[] = ['link', 'playlist_manual'];

export interface InboxSourceEntry {
    kind: OriginKind;
    detail?: string | null;
    week?: string | null;
    at: string;
    reason?: string | null;
    spotlight?: boolean;
    ingest_key?: string | null;
}

export type InboxStatus = 'pending' | 'tanked' | 'dismissed' | 'archived';

export type MergeOutcome =
    | 'created'
    | 'merged'
    | 'already_tanked'
    | 'dismissed_kept'
    | 'restored';

export function mergeOriginKinds(
    existing: readonly string[] | null | undefined,
    incoming: readonly string[]
): OriginKind[] {
    const out: OriginKind[] = [];
    for (const kind of [...(existing || []), ...incoming]) {
        if (isOriginKind(kind) && !out.includes(kind)) out.push(kind);
    }
    return out.length > 0 ? out : ['link'];
}

/**
 * Representative origin (origin_kind): link / playlist_manual promote
 * over machine origins when they merge in later; machine-vs-machine
 * keeps the first origin. Mirrors the Tank routing rule (phase 1.5).
 */
export function representativeOrigin(
    current: string | null | undefined,
    kinds: readonly OriginKind[]
): OriginKind {
    const selfChosen = kinds.find((k) => SELF_CHOSEN_KINDS.includes(k));
    if (selfChosen) return selfChosen;
    if (isOriginKind(current) && kinds.includes(current)) return current;
    return kinds[0] || 'link';
}

export function computePriority(
    kinds: readonly OriginKind[],
    sources: readonly InboxSourceEntry[] | null | undefined
): number {
    let priority = 0;
    if ((sources || []).some((s) => s.spotlight)) priority += 10;
    if (kinds.length > 1) priority += (kinds.length - 1) * 5;
    if (kinds.includes('watch')) priority += 3;
    if (kinds.some((k) => SELF_CHOSEN_KINDS.includes(k))) priority += 2;
    return priority;
}

/** Append a reason line unless it is already recorded verbatim. */
export function appendReason(
    existing: string | null | undefined,
    incoming: string | null | undefined
): string | null {
    const next = (incoming || '').trim();
    if (!next) return existing || null;
    if (!existing) return next;
    if (existing.split('\n').some((line) => line.trim() === next)) return existing;
    return `${existing}\n${next}`;
}

/**
 * Append a source entry. Re-sending the same ingest_key (or the same
 * kind+detail+week without a key) does not grow the history.
 */
export function appendSource(
    existing: readonly InboxSourceEntry[] | null | undefined,
    entry: InboxSourceEntry
): InboxSourceEntry[] {
    const list = [...(existing || [])];
    const duplicate = list.some((s) =>
        entry.ingest_key
            ? s.ingest_key === entry.ingest_key
            : s.kind === entry.kind &&
              (s.detail || null) === (entry.detail || null) &&
              (s.week || null) === (entry.week || null)
    );
    if (!duplicate) list.push(entry);
    return list;
}

/**
 * What an incoming item does to an existing row, by the existing
 * row's status. Dismissed rows only come back for an explicit
 * re-share (link); machine re-ingest and playlist_manual never
 * resurrect them. Archived rows follow archived_from.
 */
export function decideMergeOutcome(
    status: InboxStatus,
    archivedFrom: string | null | undefined,
    incomingKinds: readonly OriginKind[]
): Exclude<MergeOutcome, 'created'> {
    const effective =
        status === 'archived'
            ? archivedFrom === 'tanked'
                ? 'tanked'
                : 'dismissed'
            : status;
    if (effective === 'pending') return 'merged';
    if (effective === 'tanked') return 'already_tanked';
    // dismissed (or archived from dismissed)
    return incomingKinds.includes('link') ? 'restored' : 'dismissed_kept';
}

/**
 * Exact artist + title match between an unresolved row and an
 * incoming/confirmed item, used to merge rows that could not be
 * matched by spotify_id yet. Deliberately strict (same normalization
 * as auto-resolve, edition words kept): ambiguous rows stay separate.
 */
export function isExactArtistTitleMatch(
    a: { artist?: string | null; title?: string | null; searchQuery?: string | null },
    b: { artist?: string | null; title?: string | null }
): boolean {
    const bArtist = normalizeForAutoResolve(b.artist);
    const bTitle = normalizeForAutoResolve(b.title);
    if (!bArtist || !bTitle) return false;
    const aArtist = normalizeForAutoResolve(a.artist);
    const aTitle = normalizeForAutoResolve(a.title);
    if (aArtist && aTitle && aArtist === bArtist && aTitle === bTitle) return true;
    const concat = `${bArtist} ${bTitle}`;
    const aQuery = normalizeForAutoResolve(a.searchQuery);
    return (!!aQuery && aQuery === concat) || (!!aTitle && aTitle === concat);
}


// ---------------------------------------------------------------------------
// Tank routing (phase 1.5): PickTank vs CatchTank, by origin.
// PickTank  = albums the user chose themselves (link / playlist_manual /
//             direct adds). Formerly AlbumTank, same playlist.
// CatchTank = new releases gathered in bulk by machine origins
//             (persona / playlist / watch / apple).
// A merged row goes to PickTank when any of its origins is self-chosen.
// ---------------------------------------------------------------------------

export type TankKind = 'pick' | 'catch';

export const TANKS: Record<TankKind, { name: string; playlistId: string }> = {
    pick: { name: 'PickTank', playlistId: '6rLNo5wRAXwDSzyGwQQRsB' },
    catch: { name: 'CatchTank', playlistId: '5Cnz7cbqCvN9uvB48wZKr6' },
};

export function isTankKind(value: unknown): value is TankKind {
    return value === 'pick' || value === 'catch';
}

export function otherTank(tank: TankKind): TankKind {
    return tank === 'pick' ? 'catch' : 'pick';
}

/**
 * Route a row to a Tank from its origins. origin_kinds is the merged
 * set; sources are consulted too so rows whose origin_kinds predates
 * a merge still route by their full history.
 */
export function tankForOrigins(
    originKinds: readonly string[] | null | undefined,
    sources?: readonly InboxSourceEntry[] | null
): TankKind {
    const kinds = new Set<string>(originKinds || []);
    for (const entry of sources || []) kinds.add(entry.kind);
    return SELF_CHOSEN_KINDS.some((k) => kinds.has(k)) ? 'pick' : 'catch';
}

/**
 * Display name for an origin detail. Early playlist_manual rows stored
 * "Name (spotifyPlaylistId)"; the ID also lives in ingest_key, so the
 * row display shows the name only. Applied at display time so existing
 * rows are fixed without rewriting them, and to every origin kind in
 * case a producer passes the same shape.
 */
export function originDetailName(
    detail: string | null | undefined
): string | null {
    const name = (detail || '')
        .replace(/\s*[(（][A-Za-z0-9]{22}[)）]\s*$/, '')
        .trim();
    return name && !/^[A-Za-z0-9]{22}$/.test(name) ? name : null;
}

/**
 * One-line origin label: detail name + reason, without repeating the
 * name when the reason already contains it (e.g. detail
 * "2026_Power Pop_80" + reason "プレイリスト『2026_Power Pop_80』から取り込み"
 * shows the reason only). Spotify IDs in parentheses are stripped
 * from the reason too.
 */
export function originLineLabel(
    detail: string | null | undefined,
    reason: string | null | undefined
): string | null {
    const name = originDetailName(detail);
    const cleanReason = (reason || '')
        .replace(/\s*[(（][A-Za-z0-9]{22}[)）]/g, '')
        .trim();
    if (name && cleanReason.includes(name)) return cleanReason;
    const parts = [name, cleanReason].filter(Boolean);
    return parts.length > 0 ? parts.join(' ／ ') : null;
}
