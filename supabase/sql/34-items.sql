-- Patch 2.0 (M40): items. Reapplicable on M39 for local iteration (create table if not exists, add column if not exists, drop policy
-- or trigger if exists, create or replace); deploy only the separately generated migration M40, completed from this file (committed
-- M01-M39 are immutable). Local only: M40 is generated after M39, and the hosted push, the game-command, game-info and game-worker
-- deploys and the 2.0 client each wait for Avi's go (the release order goes in the M40 record, docs/operations/migrations.md). Plan
-- docs/superpowers/plans/2026-11-17-2.0-items.md ("Global Constraints") with Avi's decisions of 2026-11-17. Each task appends its
-- section here and its paragraph to this header. Every function is security invoker with an empty search path, and each restated
-- function is copied from its latest source and changed only as its section says (same signature, language, volatility, invoker mode,
-- revokes and grants). No game number, price, fee, limit, reward or rule changes beyond what a section names.
--
-- A1. The daily action cap (Task 4; the S-01 residual of docs/security/2026-11-16-security-fixes.md, "Open item, durable-write budget";
--    Avi, 2026-11-17: "Yes, generous cap"). Every receipted player command wrote one permanent receipt per call with no budget beyond
--    the shared 60 a minute. Now an account may write at most 1,000 receipts of player commands per game day
--    (floor(private.planning_now_ms() / 14,400,000), the free changes' game day):
--    - private.command_days keeps each account's game day and how many it used (1 to 1,000), one row per account, deleted with it (on
--      delete cascade): backend only (row security on, a backend_only policy for service_role as private.free_changes has; SELECT,
--      INSERT and UPDATE for service_role, nothing for any client role). A player table, kept.
--    - private.charge_command_day(actor_id) is private.charge_free_change's upsert (32-security-fixes.sql) with 1,000: it counts one
--      (a new or other game day starts again at 1) and answers true, or answers false at 1,000 and writes nothing.
--    - private.receipted_command_kinds() lists the kinds of the receipted player commands, sorted: every kind the game-command Edge
--      function serves but presence and the two read marks (RECEIPTED_KINDS, backend/commands.ts; tests/db/action-cap.test.ts keeps
--      the two lists equal, so a new receipted command joins both). Immutable SQL.
--    - private.cap_receipted_commands(), a BEFORE INSERT trigger on public.operation_receipts: a receipt whose request kind is in that
--      list is charged to its owner_id; over the budget it raises SQLSTATE CLCAP ('action-limit'), which rolls the whole command back
--      (its receipt, wallet, items, ledger and free-change charge), and every receipted Edge database call answers it as
--      {ok:false, code:'action-limit'} (HTTP 409), shown as "Too many actions today. Try again tomorrow." No player command catches
--      the exception (only create_gladiator catches unique_violation). A receipted refusal (a stale edit-schedule's conflict) counts;
--      a replay of an existing receipt (answered before any insert), a receipt-less command (presence, the read marks, a free change
--      that changes nothing, every refusal written without a receipt) and a system receipt (activity-settlement, market-sale,
--      season-award, economy-cut: kinds outside the list) are never charged. The free changes keep their own 200 a game day
--      (daily-limit); a free change is charged to both budgets.
--    The three functions are security invoker with an empty search path, EXECUTE for service_role only (a guard's grants, as
--    private.guard_receipt's); the trigger fires for any inserting role, the operator's included.
--
-- A2. Game Info document size (Task 1). private.valid_game_info_document(tab, document) is restated from 27-game-info-guides.sql (its
--    latest source; 28-33 do not restate it) with one change: a document may hold 24,000 bytes of document::text on both tabs, the
--    Wiki and Future Updates (from 14,000; the Wiki draft held 13,935 bytes of jsonb text when the plan was written). The 40-entry
--    limit, the 80-character titles, the 4,000-character bodies and every other rule stay. Its owner, language, immutability, invoker
--    mode and empty search path are kept, and its revokes and grants are restated from 26-game-info.sql (EXECUTE for service_role
--    only). The checks of private.game_info_drafts and public.game_info_reads call it, so a draft and its published copy may both hold
--    the larger document; every existing row is within the old limit and stays valid. The game-info Edge function reads a request
--    body of up to 32,768 bytes (GAME_INFO_BODY_LIMIT, backend/game-info.ts: a 24,000-byte document and its envelope); game-command
--    keeps 16,384 (readCommandBody's default, backend/http.ts).
--
-- Lock order: A1 adds no lock of its own: every player command takes its account lock (pg_advisory_xact_lock(hashtextextended(actor_id::
-- text,0))) before it writes its receipt, so the trigger's upsert of that account's one private.command_days row runs under it, last
-- (a buy-listing holds both accounts' locks and charges only the buyer; the seller's market-sale receipt charges nothing). A2 replaces
-- one function and takes no row lock.
begin;

-- A1. The daily action cap.

-- One row per account that has sent a receipted command: the game day it counts and how many it used.
create table if not exists private.command_days (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  game_day bigint not null check (game_day >= 0),
  used integer not null check (used between 1 and 1000)
);
alter table private.command_days enable row level security;
revoke all on private.command_days from public, anon, authenticated, service_role;
grant select, insert, update on private.command_days to service_role;
drop policy if exists backend_only on private.command_days;
create policy backend_only on private.command_days to service_role using (true) with check (true);

-- private.charge_command_day(actor_id): counts one receipted command for the account in the current game day (planning time /
-- 14,400,000, whole days from 0), answering true; with no row, or a row of another game day, the count starts again at 1. At 1,000 it
-- answers false and writes nothing. Its caller (the receipt trigger) runs under the command's account lock.
create or replace function private.charge_command_day(actor_id uuid) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare today bigint:=private.planning_now_ms()/14400000;
begin
  insert into private.command_days as d(owner_id,game_day,used) values(charge_command_day.actor_id,today,1)
    on conflict (owner_id) do update set game_day=excluded.game_day,used=case when d.game_day=excluded.game_day then d.used+1 else 1 end
    where d.game_day<>excluded.game_day or d.used<1000;
  return found;
end $$;
revoke all on function private.charge_command_day(uuid) from public,anon,authenticated;
grant execute on function private.charge_command_day(uuid) to service_role;

-- The receipted player commands' kinds, sorted: RECEIPTED_KINDS (supabase/functions/_shared/backend/commands.ts). A new receipted
-- command is added to both (tests/db/action-cap.test.ts compares them).
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['buy-back','buy-listing','buy-shop','cancel-build','cancel-listing','change-appearance','claim-daily-reward',
    'create-character','create-listing','discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade',
    'queue-build','salvage-item','sell-item','send-feedback','set-tournament-opt-in','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;

-- Before a receipt is written: a player command's receipt is charged to its account, and over the day's 1,000 the command fails whole
-- with SQLSTATE CLCAP (the Edge function's action-limit). Nested IFs: only a listed kind is ever charged.
create or replace function private.cap_receipted_commands() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.request->>'kind' = any(private.receipted_command_kinds()) then
    if not private.charge_command_day(new.owner_id) then
      raise exception 'action-limit' using errcode = 'CLCAP';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.cap_receipted_commands() from public,anon,authenticated;
grant execute on function private.cap_receipted_commands() to service_role;
drop trigger if exists cap_receipted_commands on public.operation_receipts;
create trigger cap_receipted_commands before insert on public.operation_receipts
  for each row execute function private.cap_receipted_commands();

-- A2. Game Info document size.

create or replace function private.valid_game_info_document(tab text, document jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare
  entry jsonb;
  entry_id text;
  seen_ids text[] := array[]::text[];
begin
  if tab is null or tab not in ('wiki', 'future') or jsonb_typeof(document) is distinct from 'object'
    or jsonb_typeof(document->'entries') is distinct from 'array' or octet_length(document::text) > 24000 then
    return false;
  end if;
  if jsonb_array_length(document->'entries') > 40 then return false; end if;
  if document - 'entries' <> '{}'::jsonb then return false; end if;

  for entry in select value from jsonb_array_elements(document->'entries') loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'id') is distinct from 'string'
      or jsonb_typeof(entry->'title') is distinct from 'string'
      or jsonb_typeof(entry->'body') is distinct from 'string' then return false; end if;
    if entry - array['id', 'title', 'body', 'patch', 'video', 'videoLength'] <> '{}'::jsonb
      or char_length(entry->>'title') > 80 or (entry->>'title') !~ '[^[:space:]]'
      or char_length(entry->>'body') > 4000 or (entry->>'body') !~ '[^[:space:]]' then return false; end if;
    if entry ? 'patch' and (tab <> 'future' or jsonb_typeof(entry->'patch') <> 'string'
      or (entry->>'patch') !~ '^(0|[1-9][0-9]{0,2})[.](0|[1-9][0-9]{0,2})([.][1-9][0-9]{0,2})?$') then return false; end if;
    if entry ? 'video' and (tab <> 'wiki' or jsonb_typeof(entry->'video') <> 'string'
      or (entry->>'video') !~ '^https://((www[.])?youtube[.]com/watch[?]v=|youtu[.]be/)[A-Za-z0-9_-]{11}$') then return false; end if;
    if entry ? 'videoLength' and (not (entry ? 'video') or jsonb_typeof(entry->'videoLength') <> 'string'
      or (entry->>'videoLength') !~ '^([0-9]|[1-5][0-9]):[0-5][0-9]$') then return false; end if;
    entry_id := entry->>'id';
    if entry_id !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(entry_id) > 48 or entry_id = any(seen_ids) then
      return false;
    end if;
    seen_ids := array_append(seen_ids, entry_id);
  end loop;
  return true;
end $$;
revoke all on function private.valid_game_info_document(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.valid_game_info_document(text,jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
