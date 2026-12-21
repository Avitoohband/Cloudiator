-- Cloudiator 2.0.5, SQL72 (M63, with 73-notice-messages.sql): gifts, a reusable gift card, first used for the frozen day. On
-- 2026-12-20 the production world stopped for about a day (Season 1 could not close; fixed by M62, live 2026-12-21 08:09 UTC). Avi
-- asked for "a compensation gift ... Maybe gold, XP, potions, full stamina for everybody. You name it." and chose through the question
-- form (2026-12-21): "200 gold, 3+3 potions, full stamina (Recommended)", "Claim card, like the welcome gift (Recommended)", "Everyone
-- made before the fix (Recommended)", "14 days, to 4 Jan (Recommended)" and "Reusable gift card (Recommended)": a later gift is one
-- more row here, an operator step at release, with no client or Edge change. Design: docs/superpowers/specs/2026-12-21-gifts-design.md.
--
-- What. Built from 64-welcome-gift.sql, layer for layer.
-- 1. public.gifts: one row per gift (its id, title, message, what it gives, its window and who may claim). The operator writes it
--    (migrations and operator steps, as postgres); the backend only reads it. A signed-in player reads, through its player_read
--    policy, exactly the rows public.open_gifts shows it (see the ruling below); visitors nothing.
-- 2. public.gift_claims: one row per gladiator and gift claimed (owner-read, written only by the claim).
-- 3. public.open_gifts: the signed-in player's open gifts (a security-invoker view, as public.welcome_gift_state): for the caller's
--    own gladiator, every gift open now (opens_at_ms <= now < closes_at_ms), that the gladiator may claim (created_before_ms null, or
--    its created_at_ms before it) and has not claimed, oldest first.
-- 4. public.claim_gift(actor_id, operation_id, input): the command claim-gift, {kind, operationId, giftId}, in
--    public.claim_welcome_gift's order and with its refusals, plus expired outside the window.
-- 5. private.receipted_command_kinds() counts claim-gift for the daily action cap (the SQL72 replay block).
-- 6. The first gift, data only: frozen-day-2026-12 (on conflict do nothing).
--
-- The clock. The claim reads private.planning_now_ms(), the game's clock. A signed-in player may not execute a private function, so
-- the view and the player_read policy compute its exact body inline (floor(extract(epoch from clock_timestamp())*1000)), the database's
-- time, never the device's. Opens is inclusive, closes exclusive, created_before_ms exclusive; tests/db/gifts.test.ts pins the edges.
-- Ruling (21 Dec, Task 3): every public view is security_invoker (the release access matrix refuses any other), so the view reads
-- public.gifts with the player's own privileges: authenticated holds SELECT on it, and row security shows a player only the gifts
-- open now for its own gladiator and not yet claimed, the same rows the view lists. A gift that has not opened, has closed, is for
-- other gladiators or was claimed stays unreadable.
--
-- Reapplicable source. Committed M01-M62 are immutable; deploy only the separately generated migration M63.
-- Relies on: 01-identity.sql (gladiators, wallets, wallet_ledger, operation_receipts, item_instances), 02-build-schedule.sql
-- (private.planning_now_ms), 34-items.sql (pending_build_items, private.bag_capacity), 60-potion-stack.sql (private.place_daily_units,
-- the latest source), 70-weapon-skins-dyes.sql (private.receipted_command_kinds, the latest source, restated in the replay block).
-- New tables: classed in tests/performance/capacity-model.ts; the replay block joins tests/db/economy.test.ts reapplyEconomy().
-- Locks: creating the tables and the view and replacing the functions lock nothing a running command holds. The claim takes the
-- account's advisory lock, then its gladiator, wallet and items for update (claim_welcome_gift's order), and reads the clock after the
-- last of them (AGENTS.md, Postgres concurrency): the window, the world's progress and the claim time are judged after any wait. The
-- gift row is only read (the backend has no UPDATE on public.gifts); the advisory lock serializes one account's claims, and the
-- primary key of public.gift_claims refuses a second claim in any case.

begin;

-- 1. The gifts.

create table if not exists public.gifts (
  id text primary key check (id collate "C" ~ '^[a-z0-9-]{3,48}$'),
  title text not null check (char_length(title) between 1 and 60 and title ~ '[^[:space:]]'),
  message text not null check (char_length(message) between 1 and 400 and message ~ '[^[:space:]]'),
  gold bigint not null check (gold between 0 and 100000),
  health_potions integer not null check (health_potions between 0 and 20),
  stamina_potions integer not null check (stamina_potions between 0 and 20),
  refill_stamina boolean not null,
  opens_at_ms bigint not null check (opens_at_ms>=0),
  closes_at_ms bigint not null,
  created_before_ms bigint check (created_before_ms>=0),
  constraint gifts_window_check check (closes_at_ms>opens_at_ms),
  constraint gifts_gives_check check (gold>0 or health_potions>0 or stamina_potions>0 or refill_stamina)
);
alter table public.gifts enable row level security;

-- 2. Who has claimed which gift.

create table if not exists public.gift_claims (
  gift_id text not null references public.gifts(id),
  gladiator_id uuid not null references public.gladiators(id),
  claimed_at_ms bigint not null check (claimed_at_ms>=0),
  receipt_id uuid not null unique references public.operation_receipts(receipt_id),
  primary key (gift_id,gladiator_id)
);
create index if not exists gift_claims_gladiator_idx on public.gift_claims(gladiator_id);
alter table public.gift_claims enable row level security;
revoke all on public.gift_claims from public,anon,authenticated,service_role;
grant select on public.gift_claims to authenticated;
grant select,insert on public.gift_claims to service_role;
drop policy if exists owner_read on public.gift_claims;
create policy owner_read on public.gift_claims for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- The gifts' grants and read policy come after gift_claims, which the policy reads. The backend reads a gift in the claim; no API role
-- writes one.
revoke all on public.gifts from public,anon,authenticated,service_role;
grant select on public.gifts to authenticated;
grant select on public.gifts to service_role;
drop policy if exists player_read on public.gifts;
create policy player_read on public.gifts for select to authenticated using (
  gifts.opens_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
  and floor(extract(epoch from clock_timestamp())*1000)::bigint<gifts.closes_at_ms
  and exists(select 1 from public.gladiators g where g.owner_id=(select auth.uid())
    and (gifts.created_before_ms is null or g.created_at_ms<gifts.created_before_ms)
    and not exists(select 1 from public.gift_claims c where c.gift_id=gifts.id and c.gladiator_id=g.id)));

-- 3. The signed-in player's open gifts: none without a gladiator (and none for a visitor). The view filters by the caller itself, as
-- public.welcome_gift_state does, rather than rely on the policy alone.

create or replace view public.open_gifts with (security_invoker=true) as
  select x.id as gift_id,x.title,x.message,x.gold,x.health_potions,x.stamina_potions,x.refill_stamina,x.closes_at_ms
  from public.gladiators g
  cross join lateral (select floor(extract(epoch from clock_timestamp())*1000)::bigint as now_ms) t
  join public.gifts x on x.opens_at_ms<=t.now_ms and t.now_ms<x.closes_at_ms
    and (x.created_before_ms is null or g.created_at_ms<x.created_before_ms)
  where g.owner_id=(select auth.uid())
    and not exists(select 1 from public.gift_claims c where c.gift_id=x.id and c.gladiator_id=g.id)
  order by x.opens_at_ms,x.id;
revoke all on public.open_gifts from public,anon,authenticated,service_role;
grant select on public.open_gifts to authenticated;

-- 4. The claim.

-- public.claim_gift(actor_id, operation_id, input): the command claim-gift, {kind, operationId, giftId} and nothing else. In order:
-- no actor is unauthenticated; no operation or a command that is not an object is invalid; the account lock; the receipt replay (a
-- replay returns the stored result, another body under the same operation is conflict, both before the shape check); exactly the
-- keys giftId, kind and operationId, kind claim-gift, operationId the call's own (as text) and giftId a string of the id rule, else
-- invalid; the caller's own gladiator for update (not-found without one); its wallet and every item by id for update; the gift
-- (not-found without one); the clock; processing while the world is behind; expired before the gift opens or from its close on;
-- disabled for a gladiator created at or after created_before_ms; redeemed when the claim row exists. The bag check comes before any
-- write, as the welcome gift's: for each potion kind the gift gives, the room in the stacks private.place_daily_units would fill
-- (catalog v1, no reservation, not in a pending build, under 999); a kind with room for fewer than its units opens one new row (at
-- most 20 units, so one row holds them); a claim whose new rows do not fit in private.bag_capacity is inventory-full. A wallet the gold
-- would carry past 9,007,199,254,740,991 is invalid. Every refusal writes nothing. A success writes the receipt (the command as sent
-- and its digest), each potion kind it gives (open stacks by item id, then new rows of the shape a shop potion has), the gold when it
-- gives any (the wallet credit and one ledger row, reason gift), stamina_current = stamina_maximum when it refills stamina (no write
-- when already full) and the claim row. A gift that gives no potions, no gold or no refill writes nothing for it.
-- Result: {ok:true, receiptId, value:{giftId, gold, healthPotions, staminaPotions, staminaRefilled}}. Backend only (EXECUTE for
-- service_role).
create or replace function public.claim_gift(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; w public.wallets%rowtype;
  f public.gifts%rowtype; receipt uuid:=gen_random_uuid(); now_ms bigint; new_rows integer:=0; kind text; units integer; room bigint;
  result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=claim_gift.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['giftId','kind','operationId']
    or c->>'kind' is distinct from 'claim-gift' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'giftId') is distinct from 'string' or not ((c->>'giftId') collate "C" ~ '^[a-z0-9-]{3,48}$') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  select * into f from public.gifts x where x.id=c->>'giftId';
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  -- The clock after the last lock: a claim that waited is judged at the moment it goes on.
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  if now_ms<f.opens_at_ms or now_ms>=f.closes_at_ms then return jsonb_build_object('ok',false,'code','expired'); end if;
  if f.created_before_ms is not null and g.created_at_ms>=f.created_before_ms then
    return jsonb_build_object('ok',false,'code','disabled');
  end if;
  -- No row lock: the account's advisory lock above already serializes claims (and the backend has no UPDATE on the table).
  perform 1 from public.gift_claims x where x.gift_id=f.id and x.gladiator_id=g.id;
  if found then return jsonb_build_object('ok',false,'code','redeemed'); end if;
  -- The bag, decided before anything is written: at most 20 units fit in one new row, so each kind opens at most one.
  foreach kind in array array['health-potion','stamina-potion'] loop
    units:=case kind when 'health-potion' then f.health_potions else f.stamina_potions end;
    continue when units=0;
    select coalesce(sum(999-(i.item->>'quantity')::bigint),0) into room from public.item_instances i where i.gladiator_id=g.id
      and i.item->>'catalogId'=kind and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::bigint<999
      and i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
    if room<units then new_rows:=new_rows+1; end if;
  end loop;
  if new_rows>0 and (select count(*) from public.item_instances i where i.gladiator_id=g.id)+new_rows>private.bag_capacity(g.id) then
    return jsonb_build_object('ok',false,'code','inventory-full');
  end if;
  if w.money::numeric+f.gold>9007199254740991 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('giftId',f.id,'gold',f.gold,
    'healthPotions',f.health_potions,'staminaPotions',f.stamina_potions,'staminaRefilled',f.refill_stamina));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  -- The check above guarantees room; a unit left unplaced would mean the two disagree, so the whole claim stops.
  if f.health_potions>0 then
    if private.place_daily_units(g.id,'health-potion',f.health_potions)<>0 then
      raise exception 'gift potions did not fit' using errcode='P0001';
    end if;
  end if;
  if f.stamina_potions>0 then
    if private.place_daily_units(g.id,'stamina-potion',f.stamina_potions)<>0 then
      raise exception 'gift potions did not fit' using errcode='P0001';
    end if;
  end if;
  if f.gold>0 then
    update public.wallets set money=money+f.gold where gladiator_id=g.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(g.id,receipt,f.gold,0,'gift');
  end if;
  if f.refill_stamina then
    update public.gladiators set stamina_current=stamina_maximum where id=g.id and stamina_current<stamina_maximum;
  end if;
  insert into public.gift_claims(gift_id,gladiator_id,claimed_at_ms,receipt_id) values(f.id,g.id,now_ms,receipt);
  return result;
end $$;
revoke all on function public.claim_gift(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_gift(uuid,uuid,jsonb) to service_role;

-- BEGIN SQL72 RESTATEMENTS
-- 5. The daily action cap counts the new command (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge function's
-- RECEIPTED_KINDS). Restated from its latest source, 70-weapon-skins-dyes.sql, with claim-gift added in its sorted place; nothing else
-- changes. Its ACL is restated as 34-items.sql and 36-payments.sql grant it.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-dye','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-gift','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-auto-stamina-potions','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','use-dye','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;
-- END SQL72 RESTATEMENTS

-- 6. The first gift (Avi, 2026-12-21): an apology for the frozen day of 20 December, for every gladiator created before
-- 2026-12-21 08:10 UTC (1,797,840,600,000, just after the M62 fix went live at 08:09), open from 2026-12-21 00:00 UTC
-- (1,797,811,200,000) to 2027-01-05 00:00 UTC (1,799,107,200,000, the end of 4 January in Israel). Data only; reapplicable.
insert into public.gifts(id,title,message,gold,health_potions,stamina_potions,refill_stamina,opens_at_ms,closes_at_ms,created_before_ms)
values('frozen-day-2026-12','Sorry for the frozen day',
  'On 20 December the world stood still for a day. It is moving again, and every missed hour was played. Thank you for your patience: here is a gift.',
  200,3,3,true,1797811200000,1799107200000,1797840600000)
on conflict (id) do nothing;

-- The Data API learns the new tables, view and function (SQL62's practice).
notify pgrst, 'reload schema';

commit;
