-- Link inbox (リンクInbox) table. Run in Supabase SQL editor.
-- Each statement can be pasted/run one at a time (phone-friendly).

create table link_inbox (
  id uuid primary key default gen_random_uuid(),
  source_url text,
  title text,
  raw_text text,
  artist_name text,
  image_url text,
  release_date text,
  search_query text,
  candidate_type text,
  spotify_id text,
  spotify_type text,
  source_service text,
  unsupported_reason text,
  candidates jsonb,
  status text not null default 'pending',
  source text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  tanked_at timestamptz,
  dismissed_at timestamptz
);

create index link_inbox_status_updated_idx on link_inbox (status, updated_at desc);

create index link_inbox_spotify_id_idx on link_inbox (spotify_id);

create index link_inbox_source_url_idx on link_inbox (source_url);

alter table link_inbox enable row level security;

-- No policies on purpose: only the server-side service role client
-- (lib/link-inbox/server.ts) can access this table, same as
-- spotify_tokens / branch_weekly_history.
