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
-- B1. Potions in the bag (Task 5; Avi, 2026-11-17: the batch-2 design as drawn). The Healer sells the stamina potion (20 gold) and the
--    health potion (15 gold), both tier 1, common, tradable, origin shop, from level 1 (CATALOG_V1.potions, domain/potions.ts), 10 to a
--    bag slot, and an NPC buys them back for 8 and 6 gold each. Potions stack like salvage, so every path that assumed salvage was the
--    only stack is restated from its latest source:
--    - private.guard_inventory_item (04-inventory-shops.sql; no later source restates it): a row's quantity may change for salvage and
--      the two potions (not only salvage), and a potion row holds a whole 1 to 10. Everything else as before (Task 6 adds the upgrade
--      rule to this copy).
--    - private.apply_inventory_plan (04-inventory-shops.sql; no later source restates it): a stacked entry may target an unreserved,
--      not-pending stack that is salvage (up to 999 in all) or a potion (up to 10 in all), its own catalog id's limit; a retained
--      potion row holds a whole 1 to 10.
--    - private.inventory_command (28-feedback-buyback.sql; 29-33 do not restate it): a buy-shop of a potion is 1 to 10 units (else
--      invalid). The bag's 60 slots count the rows the purchase opens, not its units: SQL counts, under the locks, the room in that
--      potion's open stacks (v1, unreserved, not pending, under 10) and the rows the rest needs (10 a row); a purchase that opens a row
--      the bag does not have is inventory-full, and a top-up that opens none is allowed in a full bag (ruling R10). Its plan (the
--      backend's, planInventoryGrant) must hold exactly the units bought: rows of that potion plus top-ups of that potion's stacks, no
--      overflow money. A sell-item of a potion requires the preparation's unit value 8 (stamina) or 6 (health), SQL34's literals of
--      CATALOG_V1.potions' npcSellValue, else unavailable with no receipt (a constant out of step, as salvage's rules version); like
--      salvage it writes no public.npc_sales row (no buy back). A discard or sale of part of a stack works as for salvage. Gear, salvage
--      and the banner are unchanged.
--    - The titles_on_item and titles_on_item_move triggers (22-titles.sql; no later source restates them) skip both potions as they
--      skip salvage: a potion earns no item first and no item title (public.item_firsts' catalog-id check admits gear ids only).
--    The worker's settlement grant (planInventoryGrant, Task 2) and apply_inventory_plan's baseline (each item id with its quantity)
--    already read a bag holding potion stacks; an expedition's loot never stacks into a potion.
--
-- B2. The stamina drink (Task 5). A stamina potion gives +30 stamina up to the maximum, at most 2 a game day (floor(private.
--    planning_now_ms() / 14,400,000), the action cap's and the free changes' game day: 4 hours, 3 slots), decided wholly in SQL:
--    - public.stamina_potion_days: one row per gladiator that has drunk: the game day of its last drink and how many it drank that day
--      (1 or 2). Row security on; a signed-in player reads its own gladiator's row (owner_read, public.daily_rewards' recipe); the
--      backend reads, inserts and updates it through public.drink_stamina_potion; no client role writes. It goes with the gladiator.
--    - public.drink_stamina_potion(actor_id, operation_id, input): the command drink-stamina-potion, exactly {kind, operationId},
--      shaped like public.claim_daily_reward (33-daily-reward.sql). Each refusal writes nothing; a success writes the receipt, one unit
--      off the first unreserved, not-pending stamina-potion stack by item id (deleted at 0), the stamina and the day row. No ledger row.
--      Backend only (EXECUTE for service_role).
--    - public.owner_state restated from 33-daily-reward.sql (its latest source) with one key, staminaPotions: the drinks of the read's
--      game day (by statement_timestamp(), as dailyReward) and when the next game day starts.
--
-- Lock order: A1 adds no lock of its own: every player command takes its account lock (pg_advisory_xact_lock(hashtextextended(actor_id::
-- text,0))) before it writes its receipt, so the trigger's upsert of that account's one private.command_days row runs under it, last
-- (a buy-listing holds both accounts' locks and charges only the buyer; the seller's market-sale receipt charges nothing). A2 replaces
-- one function and takes no row lock. B1 keeps inventory_command's and apply_inventory_plan's order (the account lock, the gladiator,
-- the wallet, the items by id); the potion room count reads items already locked. B2's drink takes the account lock, reads its
-- receipt, then locks the gladiator row, the items by id and last the gladiator's stamina_potion_days row (claim_daily_reward's order
-- without the wallet, which a drink does not touch).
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

-- B1. Potions in the bag.

-- private.guard_inventory_item: 04-inventory-shops.sql's (no later source restates it), changed only so that a potion's quantity may
-- change as salvage's does, and a potion row holds a whole 1 to 10.
create or replace function private.guard_inventory_item() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='UPDATE' then
    if new.id<>old.id or (new.item-array['ownerId','reservation','quantity'])<>(old.item-array['ownerId','reservation','quantity'])
      or (old.item->>'binding'='bound' and new.gladiator_id<>old.gladiator_id)
      or (old.item->>'catalogId' not in ('salvage','stamina-potion','health-potion') and new.item->'quantity'<>old.item->'quantity') then raise exception 'immutable item'; end if;
  end if;
  if new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion') and new.item->'quantity'<>'1'::jsonb then raise exception 'immutable item'; end if;
  -- SQL34 B1: a potion row holds a whole 1 to 10.
  if new.item->>'catalogId' in ('stamina-potion','health-potion') and (case when jsonb_typeof(new.item->'quantity')='number'
    then (new.item->>'quantity')::numeric not between 1 and 10 or trunc((new.item->>'quantity')::numeric)<>(new.item->>'quantity')::numeric
    else true end) then raise exception 'immutable item'; end if;
  if tg_op='INSERT' or new.gladiator_id<>old.gladiator_id then
    -- All production callers already hold the sorted account/character locks (including future market transfers).
    perform 1 from public.gladiators where id=new.gladiator_id for update;
    if (select count(*) from public.item_instances where gladiator_id=new.gladiator_id)>=60 then raise exception 'inventory full'; end if;
  end if;
  return new;
end $$;

-- private.apply_inventory_plan: 04-inventory-shops.sql's (no later source restates it), changed only so that a stacked entry may target
-- a potion stack (10 in all) as well as a salvage stack (999 in all), and a retained potion row holds a whole 1 to 10.
create or replace function private.apply_inventory_plan(gid uuid, prepared jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; baseline jsonb; plan jsonb:=prepared->'plan'; entry jsonb; row_item jsonb;
  item_id uuid; ids jsonb:='[]'::jsonb; peak numeric; total integer; stack_limit integer;
begin
  select owner_id into g.owner_id from public.gladiators where id=gid;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(g.owner_id::text,0));
  select * into g from public.gladiators where id=gid for update;
  perform 1 from public.wallets where gladiator_id=gid for update;
  perform 1 from public.item_instances where gladiator_id=gid order by id for update;
  select jsonb_build_object('items',coalesce(jsonb_object_agg(id::text,item->'quantity'),'{}'),'peakStrength',g.peak_strength)
    into baseline from public.item_instances where gladiator_id=gid;
  if prepared->'baseline' is distinct from baseline then return null; end if;
  if jsonb_typeof(plan) is distinct from 'object' or jsonb_typeof(plan->'retained') is distinct from 'array'
    or jsonb_typeof(plan->'stacked') is distinct from 'array' or plan->'rejected' is distinct from '[]'::jsonb
    or jsonb_typeof(prepared->'peakStrength') is distinct from 'number'
    or jsonb_typeof(plan->'overflowMoney') is distinct from 'number' then raise exception 'invalid inventory plan'; end if;
  peak:=(prepared->>'peakStrength')::numeric;
  if peak<g.peak_strength or peak>9007199254740991 or trunc(peak*100)<>peak*100
    or (plan->>'overflowMoney')::numeric not between 0 and 9007199254740991
    or trunc((plan->>'overflowMoney')::numeric)<>(plan->>'overflowMoney')::numeric then raise exception 'invalid inventory plan'; end if;
  select count(*) into total from public.item_instances where gladiator_id=gid;
  if total+jsonb_array_length(plan->'retained')>60 then return null; end if;
  -- Check every changed stack before mutation, so reservation changes cannot partially apply a plan. SQL34 B1: a stack is salvage
  -- (999 in all) or a potion (10 in all), each limited by its own catalog id.
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    select item into row_item from public.item_instances where id=(entry->>'itemId')::uuid and gladiator_id=gid;
    if not found or row_item->>'catalogId' not in ('salvage','stamina-potion','health-potion') or row_item->'reservation' is distinct from 'null'::jsonb
      or exists(select 1 from public.pending_build_items where public.pending_build_items.item_id=(entry->>'itemId')::uuid) then return null; end if;
    stack_limit:=case row_item->>'catalogId' when 'salvage' then 999 else 10 end;
    if jsonb_typeof(entry->'quantity') is distinct from 'number' or (entry->>'quantity')::numeric not between 1 and stack_limit
      or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric
      or (row_item->>'quantity')::numeric+(entry->>'quantity')::numeric>stack_limit then raise exception 'invalid inventory plan'; end if;
  end loop;
  -- SQL34 B1: a retained potion row holds a whole 1 to 10.
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    if entry->>'catalogId' in ('stamina-potion','health-potion') and (jsonb_typeof(entry->'quantity') is distinct from 'number'
      or (entry->>'quantity')::numeric not between 1 and 10 or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric)
      then raise exception 'invalid inventory plan'; end if;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    update public.item_instances set item=jsonb_set(item,'{quantity}',to_jsonb((item->>'quantity')::integer+(entry->>'quantity')::integer))
      where id=(entry->>'itemId')::uuid and gladiator_id=gid;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    item_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(item_id,gid,entry||jsonb_build_object('id',item_id,'ownerId',gid,'reservation',null));
    ids:=ids||jsonb_build_array(item_id);
  end loop;
  update public.gladiators set peak_strength=peak where id=gid;
  return jsonb_build_object('itemIds',ids,'overflowMoney',plan->'overflowMoney','overflow',plan->'overflow','peakStrength',peak);
end $$;

-- private.inventory_command: 28-feedback-buyback.sql's (no later source restates it), changed only for the two potions: a purchase of
-- 1 to 10 that counts the rows it opens against the 60 slots and whose plan holds exactly the units bought, a sale at 8 or 6 gold a
-- unit (else unavailable, no receipt) and no buy-back snapshot.
create or replace function private.inventory_command(actor_id uuid, operation_id uuid, input jsonb, kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; w public.wallets%rowtype; item jsonb; offer jsonb; result jsonb; applied jsonb;
  receipt uuid:=gen_random_uuid(); err text; quantity bigint; cost numeric; money_delta bigint:=0; renown_delta bigint:=0;
  remaining bigint; available numeric; target uuid; unit_value numeric;
  prepared_version text; active_version text; sold_ms bigint; potion boolean; room bigint; new_rows bigint;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=inventory_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'quantity') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (c->>'quantity')::numeric not between 1 and 999 or trunc((c->>'quantity')::numeric)<>(c->>'quantity')::numeric
    then return jsonb_build_object('ok',false,'code','invalid'); end if;
  quantity:=(c->>'quantity')::bigint;
  if kind='buy-shop' then
    if (select count(*) from jsonb_object_keys(c))<>5 or not(c ?& array['kind','operationId','catalogId','catalogVersion','quantity'])
      or jsonb_typeof(c->'catalogId') is distinct from 'string' or jsonb_typeof(c->'catalogVersion') is distinct from 'string'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
  elsif kind in ('sell-item','discard-item') then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','itemId','quantity'])
      or jsonb_typeof(c->'itemId') is distinct from 'string' or c->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(c->>'itemId')::uuid;
  else return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if g.processed_slot_index<private.planning_now_ms()/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  if kind='buy-shop' and c->>'catalogId'='banner' then
    offer:=prep->'offer';
    if quantity<>1 or prep->'cosmetic' is distinct from 'true'::jsonb or c->>'catalogVersion'<>'v1'
      or offer->>'catalogId' is distinct from 'banner' or offer->>'catalogVersion' is distinct from 'v1'
      or offer->>'currency' is distinct from 'renown' or jsonb_typeof(offer->'unitPrice') is distinct from 'number' then err:='invalid';
    elsif exists(select 1 from public.owned_cosmetics where gladiator_id=g.id and catalog_id='banner') then err:='conflict';
    else
      cost:=(offer->>'unitPrice')::numeric;
      select w.renown-coalesce(sum(r.renown),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
      if cost not between 1 and 9007199254740991 or trunc(cost)<>cost then err:='invalid';
      elsif cost>available then err:='insufficient-funds';
      else
        insert into public.owned_cosmetics(gladiator_id,catalog_id,catalog_version) values(g.id,'banner','v1');
        renown_delta:=-cost::bigint;
        result:=jsonb_build_object('cosmeticId','banner','catalogVersion','v1','renownDebit',cost,'moneyDebit',0,'bound',true);
      end if;
    end if;
  elsif kind='buy-shop' then
    offer:=prep->'offer';
    -- SQL34 B1: a potion's units fill that potion's open stacks (v1, unreserved, not pending, under 10) first, then rows of 10.
    potion:=c->>'catalogId' in ('stamina-potion','health-potion');
    if potion then
      select coalesce(sum(10-(i.item->>'quantity')::integer),0) into room from public.item_instances i where i.gladiator_id=g.id
        and i.item->>'catalogId'=c->>'catalogId' and i.item->>'catalogVersion'='v1' and i.item->'reservation'='null'::jsonb
        and (i.item->>'quantity')::integer<10 and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
      new_rows:=(greatest(0,quantity-room)+9)/10;
    end if;
    if prep is null or prep='null'::jsonb or jsonb_typeof(offer) is distinct from 'object'
      or offer->>'catalogId' is distinct from c->>'catalogId' or offer->>'catalogVersion' is distinct from c->>'catalogVersion'
      or offer->>'currency' not in ('money','renown') or jsonb_typeof(offer->'unitPrice') is distinct from 'number'
      or jsonb_typeof(offer->'requiredLevel') is distinct from 'number' or (potion and quantity>10) then err:='invalid';
    elsif (offer->>'requiredLevel')::numeric>g.level or (offer->>'unitPrice')::numeric not between 1 and 9007199254740991
      or trunc((offer->>'unitPrice')::numeric)<>(offer->>'unitPrice')::numeric then err:='invalid';
    elsif not potion and (select count(*) from public.item_instances where gladiator_id=g.id)+quantity>60 then err:='inventory-full';
    -- The bag counts the rows a potion purchase opens, not its units: a top-up that opens none fits a full bag (ruling R10).
    elsif potion and new_rows>0 and (select count(*) from public.item_instances where gladiator_id=g.id)+new_rows>60 then err:='inventory-full';
    else
      cost:=(offer->>'unitPrice')::numeric*quantity;
      if cost>9007199254740991 then err:='invalid';
      else
        select (case when offer->>'currency'='money' then w.money else w.renown end)
          -coalesce(sum(case when offer->>'currency'='money' then r.money else r.renown end),0) into available
          from public.reservations r where r.gladiator_id=g.id and r.status='held';
        if cost>available then err:='insufficient-funds'; end if;
      end if;
    end if;
    if err is null then
      -- SQL34 B1: a potion plan holds exactly the units bought, in rows of that potion and top-ups of that potion's own stacks.
      if potion and (jsonb_typeof(prep->'plan'->'retained') is distinct from 'array' or jsonb_typeof(prep->'plan'->'stacked') is distinct from 'array'
        or prep->'plan'->'overflowMoney' is distinct from '0'::jsonb) then err:='invalid';
      elsif potion and (exists(select 1 from jsonb_array_elements(prep->'plan'->'retained') r where r->>'catalogId' is distinct from c->>'catalogId'
          or jsonb_typeof(r->'quantity') is distinct from 'number')
        or exists(select 1 from jsonb_array_elements(prep->'plan'->'stacked') s where jsonb_typeof(s->'quantity') is distinct from 'number'
          or not exists(select 1 from public.item_instances i where i.id::text=s->>'itemId' and i.gladiator_id=g.id and i.item->>'catalogId'=c->>'catalogId'))
        or (select coalesce(sum((r->>'quantity')::numeric),0) from jsonb_array_elements(prep->'plan'->'retained') r)
          +(select coalesce(sum((s->>'quantity')::numeric),0) from jsonb_array_elements(prep->'plan'->'stacked') s)<>quantity) then err:='invalid';
      elsif not potion and (jsonb_array_length(prep->'plan'->'retained')<>quantity or prep->'plan'->'stacked'<>'[]'::jsonb
        or prep->'plan'->'overflowMoney'<>'0'::jsonb) then err:='invalid';
      else
        applied:=private.apply_inventory_plan(g.id,prep);
        if applied is null then err:='conflict';
        else
          if offer->>'currency'='money' then money_delta:=-cost::bigint; else renown_delta:=-cost::bigint; end if;
          result:=jsonb_build_object('itemIds',applied->'itemIds','catalogId',c->'catalogId','catalogVersion',c->'catalogVersion','quantity',quantity,
            'currency',offer->'currency','moneyDebit',-money_delta,'renownDebit',-renown_delta,'bound',offer->>'currency'='renown','peakStrength',applied->'peakStrength');
        end if;
      end if;
    end if;
  else
    select i.item into item from public.item_instances i where i.id=target and i.gladiator_id=g.id;
    if not found then err:='not-found';
    elsif item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items where item_id=target)
      or quantity>(item->>'quantity')::bigint then err:='invalid';
    elsif kind='sell-item' then
      if item->>'origin'='renown' or item->>'binding'<>'tradable' or prep is null or prep='null'::jsonb
        or prep->>'catalogId' is distinct from item->>'catalogId' or prep->>'catalogVersion' is distinct from item->>'catalogVersion'
        or jsonb_typeof(prep->'unitValue') is distinct from 'number' then err:='invalid';
      else
        unit_value:=(prep->>'unitValue')::numeric;
        if item->>'catalogId'='salvage' then
          if prep ? 'rulesVersion' and prep->'rulesVersion' not in ('"v1"'::jsonb,'"v2"'::jsonb) then err:='invalid';
          else
            -- The legacy unstamped preparation carries v1's price. Only committed receipts replay across versions.
            prepared_version:=coalesce(prep->>'rulesVersion','v1');
            -- A separate read after the account guard sees any switch that committed while this sale waited.
            select private.active_rules_version() into active_version;
            if active_version is distinct from prepared_version then
              return jsonb_build_object('ok',false,'code','unavailable');
            elsif unit_value<>(case active_version when 'v1' then 10 when 'v2' then 4 end) then err:='invalid';
            end if;
          end if;
        -- SQL34 B1: a potion sells at CATALOG_V1.potions' npcSellValue, 8 (stamina) or 6 (health); another prepared value is a
        -- constant out of step with this source: unavailable, with no receipt.
        elsif item->>'catalogId' in ('stamina-potion','health-potion') then
          if unit_value<>(case item->>'catalogId' when 'stamina-potion' then 8 else 6 end) then
            return jsonb_build_object('ok',false,'code','unavailable');
          end if;
        end if;
        if err is null then
          cost:=unit_value*quantity;
          if unit_value not between 1 and 9007199254740991 or trunc(unit_value)<>unit_value or cost>9007199254740991
            or w.money::numeric+cost>9007199254740991 then err:='invalid'; else money_delta:=cost::bigint; end if;
        end if;
      end if;
    end if;
    if err is null then
      remaining:=(item->>'quantity')::bigint-quantity;
      if remaining=0 then delete from public.item_instances where id=target;
      else update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(remaining)) where i.id=target; end if;
      result:=jsonb_build_object('itemId',target,'quantity',quantity,'remainingQuantity',remaining);
      if kind='sell-item' then result:=result||jsonb_build_object('moneyCredit',money_delta); end if;
    end if;
  end if;
  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is null and kind<>'discard-item' then
    update public.wallets set money=money+money_delta,renown=renown+renown_delta where gladiator_id=g.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(g.id,receipt,money_delta,renown_delta,case kind when 'buy-shop' then 'shop-purchase' else 'npc-sale' end);
  end if;
  -- M34: a gear sale's snapshot, after its receipt; first the gladiator's sales of earlier game days go (none can be bought back).
  -- SQL34 B1: a potion, like salvage, has no buy back.
  if err is null and kind='sell-item' and item->>'catalogId' not in ('salvage','stamina-potion','health-potion') then
    sold_ms:=private.planning_now_ms();
    delete from public.npc_sales n where n.gladiator_id=g.id and n.sold_at_ms<sold_ms-sold_ms%14400000;
    insert into public.npc_sales(gladiator_id,item_id,item,price,sold_at_ms,sale_receipt_id) values(g.id,target,item,money_delta,sold_ms,receipt);
  end if;
  return result;
end $$;
revoke all on function private.guard_inventory_item(),private.apply_inventory_plan(uuid,jsonb),private.inventory_command(uuid,uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function private.guard_inventory_item(),private.apply_inventory_plan(uuid,jsonb),private.inventory_command(uuid,uuid,jsonb,text)
  to service_role;

-- The ownership history skips both potions as it skips salvage (22-titles.sql's two triggers; only their WHEN changes).
drop trigger if exists titles_on_item on public.item_instances;
create trigger titles_on_item after insert on public.item_instances for each row
  when (new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion')) execute function private.titles_on_item();
drop trigger if exists titles_on_item_move on public.item_instances;
create trigger titles_on_item_move after update of gladiator_id on public.item_instances for each row
  when (old.gladiator_id is distinct from new.gladiator_id and new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion'))
  execute function private.titles_on_item();

-- B2. The stamina drink.

-- One row per gladiator that has drunk a stamina potion, updated in place by each drink: the game day of its last drink and how many it
-- drank that day (1 or 2). It goes with the gladiator (truncated with it in local tests).
create table if not exists public.stamina_potion_days (
  gladiator_id uuid primary key references public.gladiators(id),
  game_day bigint not null check (game_day >= 0),
  drunk smallint not null check (drunk between 1 and 2)
);
alter table public.stamina_potion_days enable row level security;
revoke all on public.stamina_potion_days from public,anon,authenticated,service_role;
grant select on public.stamina_potion_days to authenticated;
grant select,insert,update on public.stamina_potion_days to service_role;
drop policy if exists owner_read on public.stamina_potion_days;
create policy owner_read on public.stamina_potion_days for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- public.drink_stamina_potion(actor_id, operation_id, input): the command drink-stamina-potion, {kind, operationId} and nothing else.
-- In public.claim_daily_reward's order: no actor is unauthenticated; no operation or a command that is not an object is invalid; the
-- account lock; the receipt replay (a replay returns the stored result, another body under the same operation is conflict, both
-- before the shape check); exactly the keys kind and operationId, kind drink-stamina-potion and operationId the call's own (as text),
-- else invalid; the caller's own gladiator for update (not-found without one); processing while the world is behind (the same
-- operation succeeds after catch-up); every item by id and the day row, for update. Today is floor(private.planning_now_ms() /
-- 14,400,000). Two drinks today already is daily-limit; stamina at its maximum is conflict; no unreserved stamina-potion stack outside
-- a pending build (a stack listed on the Marketplace is reserved) is not-found. Every refusal writes nothing. A success writes the
-- receipt (the command as sent and its digest), takes one unit off the first such stack by item id (deleting it at 0), sets the
-- stamina to least(maximum, current + 30) and the day row to (today, the drinks today). No ledger row.
-- Result: {ok:true, receiptId, value:{staminaBefore, staminaAfter, drunkToday, nextGameDayAtMs}}: drunkToday counts this drink,
-- nextGameDayAtMs is when the next game day starts. Backend only (EXECUTE for service_role).
create or replace function public.drink_stamina_potion(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  d public.stamina_potion_days%rowtype; receipt uuid:=gen_random_uuid(); now_ms bigint; today bigint; drunk_today integer;
  stack uuid; units bigint; stamina_after bigint; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=drink_stamina_potion.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'drink-stamina-potion' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  today:=now_ms/14400000;
  select * into d from public.stamina_potion_days p where p.gladiator_id=g.id for update;
  drunk_today:=case when d.game_day=today then d.drunk else 0 end;
  if drunk_today>=2 then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  if g.stamina_current>=g.stamina_maximum then return jsonb_build_object('ok',false,'code','conflict'); end if;
  select i.id,(i.item->>'quantity')::bigint into stack,units from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='stamina-potion' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id limit 1;
  if stack is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  stamina_after:=least(g.stamina_maximum,g.stamina_current+30);
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('staminaBefore',g.stamina_current,
    'staminaAfter',stamina_after,'drunkToday',drunk_today+1,'nextGameDayAtMs',(today+1)*14400000));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if units<=1 then delete from public.item_instances where id=stack;
  else update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(units-1)) where i.id=stack; end if;
  update public.gladiators set stamina_current=stamina_after where id=g.id;
  insert into public.stamina_potion_days(gladiator_id,game_day,drunk) values(g.id,today,drunk_today+1)
    on conflict (gladiator_id) do update set game_day=excluded.game_day,drunk=excluded.drunk;
  return result;
end $$;
revoke all on function public.drink_stamina_potion(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drink_stamina_potion(uuid,uuid,jsonb) to service_role;

-- public.owner_state: 33-daily-reward.sql's view (no later source restates it), with exactly one added key and the join it reads:
--   - staminaPotions, from the gladiator's stamina_potion_days row (left join p) and today, the game day of the read's database time
--     (floor(statement_timestamp() ms / 14,400,000)): {drunkToday: the row's drinks when its game day is today, else 0;
--     nextGameDayAtMs: when the next game day starts}.
-- Every other key is unchanged. create or replace keeps the grants; the WITH clause restates security_invoker.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60,
  'buyBack',coalesce((select jsonb_agg(jsonb_build_object('saleId',x.id,'item',x.item,'price',x.price,'soldAtMs',x.sold_at_ms,
      'expiresAtMs',x.sold_at_ms-x.sold_at_ms%14400000+14400000) order by x.id desc)
    from (select n.id,n.item,n.price,n.sold_at_ms,n.bought_back_at_ms from public.npc_sales n where n.gladiator_id=g.id
      and n.sold_at_ms/14400000=floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 order by n.id desc limit 10) x
    where x.bought_back_at_ms is null),'[]'::jsonb),
  'dailyReward',(select jsonb_build_object('day',case when d.claim_day>=utc.today then d.streak_day when d.claim_day=utc.today-1 then d.streak_day%7+1 else 1 end,
      'missed',coalesce(d.claim_day<utc.today-1,false),'nextDayAtMs',(utc.today+1)*86400000,
      'claimed',case when d.claim_day>=utc.today then (select r.result->'value' from public.operation_receipts r where r.receipt_id=d.receipt_id) end)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/86400000 as today) utc),
  'ownedCosmetics',coalesce((select jsonb_agg(jsonb_build_object('catalogId',c.catalog_id,'catalogVersion',c.catalog_version,'binding',c.binding) order by c.catalog_id) from public.owned_cosmetics c where c.gladiator_id=g.id),'[]'::jsonb),
  'progression',jsonb_build_object('level',g.level,'xp',g.xp,'earnedAttributePoints',g.earned_points,'unspentAttributePoints',g.unspent_points,'league',g.league,'peakStrength',g.peak_strength,'rating',g.rating),
  'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'tournamentOptIn',g.tournament_opt_in,'processedSlotIndex',g.processed_slot_index,
  'staminaPotions',(select jsonb_build_object('drunkToday',case when p.game_day=gd.today then p.drunk else 0 end,'nextGameDayAtMs',(gd.today+1)*14400000)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 as today) gd),
  'currentActivity',case when rest.gladiator_id is null then coalesce((select jsonb_build_object('id',a.id,'kind',coalesce(a.resolved_kind,a.requested->>'kind'),
      'status',case when a.status='completed' then 'completed' when a.status='preparing' then 'queued'
        when extract(epoch from statement_timestamp())*1000<a.ends_at_ms then 'active' else 'processing' end,
      'startsAtMs',a.starts_at_ms,'endsAtMs',a.ends_at_ms,
      'label',case coalesce(a.resolved_kind,a.requested->>'kind') when 'training' then 'Training'
        when 'rest' then case when a.fallback then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'arena' then 'Arena' else 'Tournament' end)
    from public.activities a where a.gladiator_id=g.id order by a.slot_index desc limit 1),
    jsonb_build_object('id',g.id,'kind','orientation','status',case when extract(epoch from statement_timestamp())*1000<g.orientation_end_ms then 'active' else 'processing' end,
      'startsAtMs',g.created_at_ms,'endsAtMs',g.orientation_end_ms,'label','Orientation')) end,
  'restingUntilSlot',case when rest.signalled_at_ms is not null then rest.through_slot+1 end,
  'wornTitle',g.worn_title,
  'titles',coalesce((select jsonb_agg(jsonb_build_object('id',t.title_id,'earnedAtMs',t.earned_at_ms,'activityId',t.activity_id,
      'source',t.source,'detail',t.detail) order by t.earned_at_ms,t.title_id)
    from public.gladiator_titles t where t.gladiator_id=g.id),'[]'::jsonb),
  'titleProgress',coalesce((select jsonb_object_agg(c.counter,c.value) from public.title_counters c where c.gladiator_id=g.id),'{}'::jsonb)
    ||jsonb_build_object('gold-earned',
      coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v2'),0)
      +coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v1'),0)/4,
      'days-in-camp',(floor(extract(epoch from statement_timestamp())*1000)::bigint-g.created_at_ms)/86400000),
  'inbox',jsonb_build_object(
    'unread',(select count(*) from public.game_messages m where not m.hidden and m.published_at_ms>g.created_at_ms
      and (m.recipient_id is null or m.recipient_id=g.owner_id)
      and not exists(select 1 from public.message_reads r where r.owner_id=g.owner_id and r.message_id=m.id)),
    'readIds',coalesce((select jsonb_agg(r.message_id order by r.message_id) from public.message_reads r
      join public.game_messages m on m.id=r.message_id and not m.hidden where r.owner_id=g.owner_id),'[]'::jsonb),
    'sinceMs',g.created_at_ms,
    'newNotifications',(select count(*) from public.activities a where a.gladiator_id=g.id and a.status='completed'
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon') and a.summary is not null and a.settled_at_ms is not null
      and a.settled_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and a.settled_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms))
      +(select count(*) from (select distinct t.source,t.earned_at_ms from public.gladiator_titles t where t.gladiator_id=g.id
        and t.activity_id is null and t.source<>'joined' and t.earned_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms)) n),
    'notificationsSeenMs',greatest(coalesce(nm.seen_ms,0),g.created_at_ms))) as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id;

notify pgrst, 'reload schema';
commit;
