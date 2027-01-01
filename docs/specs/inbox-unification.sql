-- Unified inbox phase 1: extend link_inbox with origin tracking.
-- Run in Supabase SQL editor (PC, paste all at once). Re-runnable:
-- every statement is idempotent, so running it twice is harmless.
-- Run this BEFORE opening the phase-1 preview: the new code reads
-- origin_kinds / priority and errors until these columns exist.

-- 0) Pre-check: existing CHECK constraints on link_inbox.status.
--    (The DO block in step 2 replaces them either way; this output
--    is just for the record. Expect 0 rows today.)
select conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.link_inbox'::regclass and contype = 'c';

-- 1) Extension columns.
alter table link_inbox add column if not exists origin_kind text;
alter table link_inbox add column if not exists origin_kinds text[];
alter table link_inbox add column if not exists origin_detail text;
alter table link_inbox add column if not exists origin_week date;
alter table link_inbox add column if not exists reason text;
alter table link_inbox add column if not exists priority int not null default 0;
alter table link_inbox add column if not exists sources jsonb not null default '[]'::jsonb;
alter table link_inbox add column if not exists ingest_key text;
alter table link_inbox add column if not exists checklist_item_id bigint;
alter table link_inbox add column if not exists archived_at timestamptz;
alter table link_inbox add column if not exists archived_from text;

-- 2) Allow status='archived' (logical delete for done rows).
--    Drops any pre-existing status CHECK, then adds the full set.
do $$
declare
  c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.link_inbox'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%status%'
      and conname <> 'link_inbox_status_check'
  loop
    execute format('alter table link_inbox drop constraint %I', c.conname);
  end loop;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.link_inbox'::regclass
      and conname = 'link_inbox_status_check'
  ) then
    alter table link_inbox add constraint link_inbox_status_check
      check (status in ('pending', 'tanked', 'dismissed', 'archived'));
  end if;
end $$;

-- 3) Indexes: origin array containment (GIN), ingest idempotency,
--    week grouping.
create index if not exists link_inbox_origin_kinds_gin_idx
  on link_inbox using gin (origin_kinds);
create index if not exists link_inbox_ingest_key_idx
  on link_inbox (ingest_key);
create index if not exists link_inbox_origin_week_idx
  on link_inbox (origin_week);

-- 4) Backfill existing rows: everything so far came from shared
--    links. origin_detail keeps the source service for display.
update link_inbox
set origin_kind = 'link',
    origin_kinds = array['link'],
    origin_detail = coalesce(origin_detail, source_service),
    priority = 2,
    sources = jsonb_build_array(jsonb_build_object(
      'kind', 'link',
      'detail', source_service,
      'at', created_at
    ))
where origin_kinds is null;

-- 5) Verify (return these two results):
--    a) origin_kinds_null must be 0.
select count(*) as origin_kinds_null
from link_inbox
where origin_kinds is null;

--    b) pending_link should equal the pending count shown in the
--       app before this SQL ran (all existing rows are link origin).
select
  count(*) filter (where status = 'pending') as pending_total,
  count(*) filter (where status = 'pending' and origin_kinds @> array['link']) as pending_link
from link_inbox;
