-- Patch 2.0.3: bug and fix notices (idea 145). A Game Info editor posts a "Known bug" or "Fixed" line for some hours from Game Info
-- › Notices; every player and visitor sees the newest live one in the camp within 30 seconds, with an X that hides it on that device.
-- Reapplicable source. Committed M01-M57 are immutable; deploy only the separately generated migration M58
-- (supabase/migrations/*_bug_notices.sql), generated from this whole file and 67-level-30-armor.sql and completed by hand.
--
-- Decision. Avi, 2026-12-04: "I want the player to feel involved with the bugs and fixes" (one line at the top about a known bug or a
-- recent fix, with an X, shown for a few hours). Through the question form on 2026-12-11 he chose "You, from an owner tab
-- (Recommended)" and "A: within 30 s, everyone (Recommended)", then "skip questions for now. do recommendations"
-- (docs/superpowers/specs/2026-12-11-bug-fix-notices-design.md).
--
-- What.
-- 1. private.game_notices: kind (bug | fixed), body (1-140 characters, one line), created_at_ms, ends_at_ms, ended_at_ms (End now),
--    created_by (the editor; null after the account's deletion). Backend-only: row security on, service_role selects, inserts and
--    updates it through public.owner_notices alone (private is not in the Data API); no client role has any privilege on it.
-- 2. The live mirror. public.world_revision_state.notices (visitor-readable like the rest of the row) holds the 3 newest notices
--    that were live at the last write, as {id, kind, text, endsAtMs}; a statement-level trigger on private.game_notices rewrites it
--    after every insert, delete, truncate or update of what players see (never created_by alone: an account's deletion sets it null
--    as supabase_auth_admin), after locking the row, so two writers never leave a stale mirror.
-- 3. public.world_revision restated from 21-economy.sql with one last column, notices: the mirror's entries still live at the read
--    (endsAtMs after the statement's time), newest first. A notice that ends between writes leaves the read by itself.
-- 4. public.owner_notices(actor_id, mcp, input), the backend's alone, invoker like every function here. Only a
--    private.game_info_editors account with mcp false; the MCP credential never. Actions:
--    - {tab:'notices', action:'list'}: every live notice newest first, the 10 most recently ended or expired, and postedToday.
--    - {tab:'notices', action:'post', kind, text, hours}: kind bug | fixed, text 1-140 characters after trimming on one line, hours a
--      whole 1-48. At most 20 posts a UTC day across editors (ended ones count), then at most 3 live; an advisory lock serializes
--      the counts and the clock is read after it.
--    - {tab:'notices', action:'end', id}: a live notice ends now, once.
--    Refusals: forbidden; invalid (with reason kind | text | hours for a value); rate-limited with reason daily-cap; conflict with
--    reason live-cap for a 4th live notice; not-found; conflict for an end of a notice no longer live.
--
-- Relies on: 21-economy.sql (public.world_revision, the latest definition; 22-65 do not restate it), 26-game-info.sql
-- (private.game_info_editors). Restates world_revision from SQL21, so its view and ACL are the SQL66 replay block, which
-- tests/db/economy.test.ts reapplyEconomy() re-commits after replaying SQL21 with the view dropped first (PostgreSQL refuses a
-- create or replace view with fewer columns). New table: classed in tests/performance/capacity-model.ts.
-- Locks: ALTER TABLE takes ACCESS EXCLUSIVE on public.world_revision_state briefly (a column with a constant default: no rewrite;
-- its CHECK reads the one row); CREATE OR REPLACE VIEW takes ACCESS EXCLUSIVE on public.world_revision. Both wait for, and briefly
-- hold up, the 30-second reads.

begin;

-- 1. The notices, backend-only.
create table if not exists private.game_notices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('bug','fixed')),
  body text not null check (char_length(body) between 1 and 140 and body ~ '[^[:space:]]'
    and strpos(body,chr(10))=0 and strpos(body,chr(13))=0),
  created_at_ms bigint not null check (created_at_ms>=0),
  ends_at_ms bigint not null,
  ended_at_ms bigint,
  created_by uuid references auth.users(id) on delete set null,
  constraint game_notices_times_check check (ends_at_ms>created_at_ms and (ended_at_ms is null or ended_at_ms>=created_at_ms))
);
create index if not exists game_notices_ends_at_idx on private.game_notices(ends_at_ms);
create index if not exists game_notices_created_at_idx on private.game_notices(created_at_ms);
create index if not exists game_notices_created_by_idx on private.game_notices(created_by);
alter table private.game_notices enable row level security;
revoke all on private.game_notices from public,anon,authenticated,service_role;
grant select,insert,update on private.game_notices to service_role;
drop policy if exists backend_only on private.game_notices;
create policy backend_only on private.game_notices to service_role using (true) with check (true);

-- 2. The live mirror on the revision row, rewritten after every change to the notices.
alter table public.world_revision_state add column if not exists notices jsonb not null default '[]'::jsonb
  constraint world_revision_state_notices_check check (jsonb_typeof(notices)='array');
create or replace function private.mirror_game_notices() returns trigger
language plpgsql security invoker set search_path='' as $$
declare now_ms bigint; live jsonb;
begin
  -- The row first: a second writer waits here, then reads the notices (and the clock) after the first one committed.
  perform 1 from public.world_revision_state r where r.singleton for update;
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  select coalesce(jsonb_agg(jsonb_build_object('id',n.id,'kind',n.kind,'text',n.body,'endsAtMs',n.ends_at_ms)
      order by n.created_at_ms desc,n.id desc),'[]'::jsonb) into live
    from (select g.id,g.kind,g.body,g.ends_at_ms,g.created_at_ms from private.game_notices g
      where g.ended_at_ms is null and g.ends_at_ms>now_ms order by g.created_at_ms desc,g.id desc limit 3) n;
  update public.world_revision_state r set notices=live where r.singleton and r.notices is distinct from live;
  return null;
end $$;
revoke all on function private.mirror_game_notices() from public,anon,authenticated,service_role;
drop trigger if exists mirror_game_notices on private.game_notices;
-- Not on an update of created_by alone: an account's deletion sets it null as supabase_auth_admin, who may not touch the revision row.
create trigger mirror_game_notices after insert or update of kind,body,ends_at_ms,ended_at_ms or delete or truncate on private.game_notices
  for each statement execute function private.mirror_game_notices();

-- BEGIN SQL66 RESTATEMENTS
-- 3. 21-economy.sql's complete invoker read, with only the live notices appended.
create or replace view public.world_revision with(security_invoker=true) as
  select r.revision::text||':'||floor(extract(epoch from statement_timestamp())*1000/4800000)::bigint::text||':'||
    coalesce((select max(reveal_at_ms) from public.visible_events),0)::text as revision,
    floor(extract(epoch from statement_timestamp())*1000)::bigint as server_now_ms,
    floor(extract(epoch from statement_timestamp())*1000/4800000)::bigint as slot_index,
    r.published_slot_index,
    (select p.number from public.patches p order by p.sort_key desc limit 1) as latest_patch,
    r.rules_version,
    coalesce((select jsonb_agg(e.notice order by e.position) from jsonb_array_elements(r.notices) with ordinality e(notice,position)
      where (e.notice->>'endsAtMs')::bigint>floor(extract(epoch from statement_timestamp())*1000)::bigint),'[]'::jsonb) as notices
  from public.world_revision_state r where singleton;
revoke all on public.world_revision from public,anon,authenticated,service_role;
grant select on public.world_revision to anon,authenticated,service_role;
-- END SQL66 RESTATEMENTS

-- 4. The owner Notices tab.
create or replace function private.owner_notice_json(n private.game_notices) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select jsonb_build_object('id',n.id,'kind',n.kind,'text',n.body,'createdAtMs',n.created_at_ms,'endsAtMs',n.ends_at_ms,
    'endedAtMs',n.ended_at_ms)
$$;
revoke all on function private.owner_notice_json(private.game_notices) from public,anon,authenticated;
grant execute on function private.owner_notice_json(private.game_notices) to service_role;

create or replace function public.owner_notices(actor_id uuid, mcp boolean, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  act text; now_ms bigint; hours numeric; body_text text; notice private.game_notices%rowtype;
begin
  -- The caller first: a Game Info editor, never the MCP credential, for every action.
  if mcp is distinct from false or actor_id is null
    or not exists(select 1 from private.game_info_editors e where e.user_id=actor_id) then
    return '{"ok":false,"code":"forbidden"}'::jsonb;
  end if;
  if jsonb_typeof(input) is distinct from 'object' or input->'tab' is distinct from '"notices"'::jsonb
    or jsonb_typeof(input->'action') is distinct from 'string' then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;
  act:=input->>'action';

  if act='list' then
    if input-array['tab','action']<>'{}'::jsonb then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    return jsonb_build_object('ok',true,
      'live',(select coalesce(jsonb_agg(private.owner_notice_json(n) order by n.created_at_ms desc,n.id desc),'[]'::jsonb)
        from private.game_notices n where n.ended_at_ms is null and n.ends_at_ms>now_ms),
      'ended',(select coalesce(jsonb_agg(x.notice order by x.closed desc,x.id desc),'[]'::jsonb)
        from (select private.owner_notice_json(n) as notice,coalesce(n.ended_at_ms,n.ends_at_ms) as closed,n.id
          from private.game_notices n where n.ended_at_ms is not null or n.ends_at_ms<=now_ms
          order by coalesce(n.ended_at_ms,n.ends_at_ms) desc,n.id desc limit 10) x),
      'postedToday',(select count(*) from private.game_notices n where n.created_at_ms>=now_ms/86400000*86400000));
  end if;

  if act='post' then
    if input-array['tab','action','kind','text','hours']<>'{}'::jsonb or not (input ?& array['kind','text','hours'])
      or jsonb_typeof(input->'kind')<>'string' or jsonb_typeof(input->'text')<>'string' or jsonb_typeof(input->'hours')<>'number' then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    if input->>'kind' not in ('bug','fixed') then return '{"ok":false,"code":"invalid","reason":"kind"}'::jsonb; end if;
    body_text:=regexp_replace(input->>'text','^[[:space:]]+|[[:space:]]+$','','g');
    if char_length(body_text) not between 1 and 140 or strpos(body_text,chr(10))>0 or strpos(body_text,chr(13))>0 then
      return '{"ok":false,"code":"invalid","reason":"text"}'::jsonb;
    end if;
    hours:=(input->>'hours')::numeric;
    if hours<>trunc(hours) or hours not between 1 and 48 then return '{"ok":false,"code":"invalid","reason":"hours"}'::jsonb; end if;
    -- One poster at a time counts the day's posts and the live ones: every editor shares the limits. The clock is read after the wait.
    perform pg_advisory_xact_lock(hashtextextended('owner-notices',0));
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    if (select count(*) from private.game_notices n where n.created_at_ms>=now_ms/86400000*86400000)>=20 then
      return '{"ok":false,"code":"rate-limited","reason":"daily-cap"}'::jsonb;
    end if;
    if (select count(*) from private.game_notices n where n.ended_at_ms is null and n.ends_at_ms>now_ms)>=3 then
      return '{"ok":false,"code":"conflict","reason":"live-cap"}'::jsonb;
    end if;
    insert into private.game_notices(kind,body,created_at_ms,ends_at_ms,created_by)
      values(input->>'kind',body_text,now_ms,now_ms+hours::bigint*3600000,actor_id) returning * into notice;
    return jsonb_build_object('ok',true,'notice',private.owner_notice_json(notice));
  end if;

  if act='end' then
    if input-array['tab','action','id']<>'{}'::jsonb or jsonb_typeof(input->'id') is distinct from 'string'
      or input->>'id' collate "C" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    perform pg_advisory_xact_lock(hashtextextended('owner-notices',0));
    select n.* into notice from private.game_notices n where n.id=(input->>'id')::uuid for update;
    if not found then return '{"ok":false,"code":"not-found"}'::jsonb; end if;
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    if notice.ended_at_ms is not null or notice.ends_at_ms<=now_ms then return '{"ok":false,"code":"conflict"}'::jsonb; end if;
    update private.game_notices n set ended_at_ms=now_ms where n.id=notice.id returning n.* into notice;
    return jsonb_build_object('ok',true,'notice',private.owner_notice_json(notice));
  end if;

  return '{"ok":false,"code":"invalid"}'::jsonb;
end $$;
revoke all on function public.owner_notices(uuid,boolean,jsonb) from public,anon,authenticated;
grant execute on function public.owner_notices(uuid,boolean,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
