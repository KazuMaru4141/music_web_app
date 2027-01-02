-- plays_shadow: parallel-recording table for play events detected by
-- the Android scrobbler. Run in Supabase SQL editor.
-- Each statement can be pasted/run one at a time (phone-friendly).
--
-- Nothing in the app aggregates reads this table; play counts keep
-- coming from the plays table. Rows here exist only to compare the
-- Android-side detection against the Spotify collector before any
-- migration decision. Safe to run before the API route is deployed:
-- no existing code touches this table.

create table if not exists plays_shadow (
  id bigint generated always as identity primary key,
  event_id uuid not null unique,
  started_at timestamptz not null,
  detected_at timestamptz,
  ended_at timestamptz,
  artist_name text not null,
  track_title text not null,
  album_title text,
  artist_key text not null,
  track_key text not null,
  album_key text,
  duration_ms integer,
  played_ms integer,
  max_position_ms integer,
  status text not null check (status in ('completed', 'skipped')),
  confirm_rule text,
  player_package text,
  app_version text,
  clock_skew_ms integer,
  received_at timestamptz not null default now()
);

create index if not exists plays_shadow_started_at_idx
  on plays_shadow (started_at);

create index if not exists plays_shadow_key_time_idx
  on plays_shadow (artist_key, track_key, started_at);

create index if not exists plays_shadow_received_at_idx
  on plays_shadow (received_at);

alter table plays_shadow enable row level security;

-- No policies on purpose: only the server-side service role client
-- (app/api/player/plays-shadow/route.ts) can access this table,
-- same as link_inbox / spotify_tokens.
