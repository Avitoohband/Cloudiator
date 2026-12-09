-- Cloudiator 2.0.3, SQL64 (M56): the welcome gift (Avi, 2026-12-09: "we need to release SOS ASAP the starter bundle, which includes
-- potions and things to start with the game for new players"; through the question form "Free welcome gift", "Potions + gold",
-- "Made from today on" and "Welcome card with Claim", and the mockup approved the same day). Design:
-- docs/superpowers/specs/2026-12-09-welcome-gift-design.md.
--
-- What. Every gladiator created at or after 2026-12-09 00:00 UTC (created_at_ms >= 1,796,774,400,000) may claim, once, 3 health
-- potions, 3 stamina potions and 100 gold. Nothing about character creation changes (public.create_gladiator is not restated): the
-- gift is a command, claim-welcome-gift, so gladiators made before this release (from the start time on) claim it too.
-- 1. public.welcome_gifts: one row per gladiator that claimed (owner-read, written only by the claim).
-- 2. public.welcome_gift_state: the caller's own gladiator and its gift status, ready, claimed or none (a security-invoker view the
--    browser reads directly, as it reads public.owner_state, which is not restated).
-- 3. public.claim_welcome_gift(actor_id, operation_id, input): the command, in public.claim_daily_reward's pattern (SQL33).
-- 4. private.receipted_command_kinds() counts claim-welcome-gift for the daily action cap.
-- 5. Two ad codes for the new ads: meta-ad-01 and google-games-01 (private.signup_source_codes, SQL45).
-- The start time appears twice, in the view and in the claim; tests/db/welcome-gift.test.ts pins both at the boundary.
--
-- Reapplicable source. Committed M01-M55 are immutable; deploy only the separately generated migration M56.
-- Relies on: 01-identity.sql (gladiators, wallets, wallet_ledger, operation_receipts, item_instances), 34-items.sql
-- (pending_build_items, private.bag_capacity), 60-potion-stack.sql (private.place_daily_units, the latest source).
-- Locks: creating the table and the view and replacing the function lock nothing that a running command holds; the claim takes the
-- account's advisory lock, then its gladiator, wallet and items for update, as the daily reward does (the gift row is only read:
-- the advisory lock serializes claims, and the backend has no UPDATE on public.welcome_gifts).

begin;

-- 1. Who has claimed.

create table if not exists public.welcome_gifts (
  gladiator_id uuid primary key references public.gladiators(id),
  claimed_at_ms bigint not null check (claimed_at_ms >= 0),
  receipt_id uuid not null unique references public.operation_receipts(receipt_id)
);
alter table public.welcome_gifts enable row level security;
revoke all on public.welcome_gifts from public,anon,authenticated,service_role;
grant select on public.welcome_gifts to authenticated;
grant select,insert on public.welcome_gifts to service_role;
drop policy if exists owner_read on public.welcome_gifts;
create policy owner_read on public.welcome_gifts for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- 2. The gift's state for the signed-in player: one row for the caller's own gladiator, none without one (and none for a visitor).
-- claimed when a welcome_gifts row exists, ready when the gladiator was created at or after the start, else none.

create or replace view public.welcome_gift_state with (security_invoker=true) as
  select g.id as gladiator_id,
    case when exists(select 1 from public.welcome_gifts w where w.gladiator_id=g.id) then 'claimed'
      when g.created_at_ms>=1796774400000 then 'ready' else 'none' end as status
  from public.gladiators g where g.owner_id=(select auth.uid());
revoke all on public.welcome_gift_state from public,anon,authenticated,service_role;
grant select on public.welcome_gift_state to authenticated;

-- 3. The claim.

-- public.claim_welcome_gift(actor_id, operation_id, input): the command claim-welcome-gift, {kind, operationId} and nothing else. In
-- order: no actor is unauthenticated; no operation or a command that is not an object is invalid; the account lock; the receipt
-- replay (a replay returns the stored result, another body under the same operation is conflict, both before the shape check);
-- exactly the keys kind and operationId, kind claim-welcome-gift and operationId the call's own (as text), else invalid; the caller's
-- own gladiator for update (not-found without one); processing while the world is behind; disabled for a gladiator created before
-- the start; the wallet and every item by id for update; redeemed when the gift row exists. The bag check comes
-- before any write: for each potion kind, the room in the stacks private.place_daily_units would fill (catalog v1, no reservation,
-- not in a pending build, under 999); a kind with room for fewer than its 3 units opens one new row; a claim whose new rows do not
-- fit in private.bag_capacity is inventory-full. A wallet the gold would carry past 9,007,199,254,740,991 is invalid. Every refusal
-- writes nothing. A success writes the receipt (the command as sent and its digest), the potions (open stacks by item id, then new
-- rows of the shape a shop potion has), the wallet credit, one ledger row (money 100, reason welcome-gift) and the gift row.
-- Result: {ok:true, receiptId, value:{healthPotions:3, staminaPotions:3, gold:100}}. Backend only (EXECUTE for service_role).
create or replace function public.claim_welcome_gift(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; w public.wallets%rowtype;
  receipt uuid:=gen_random_uuid(); now_ms bigint; new_rows integer:=0; kind text; room bigint; result jsonb;
  start_ms constant bigint:=1796774400000; health constant integer:=3; stamina constant integer:=3; gold constant bigint:=100;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=claim_welcome_gift.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'claim-welcome-gift' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  if g.created_at_ms<start_ms then return jsonb_build_object('ok',false,'code','disabled'); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  -- No row lock: the account's advisory lock above already serializes claims (and the backend has no UPDATE on the table).
  perform 1 from public.welcome_gifts x where x.gladiator_id=g.id;
  if found then return jsonb_build_object('ok',false,'code','redeemed'); end if;
  -- The bag, decided before anything is written: 3 units fit in one new row, so each kind opens at most one.
  foreach kind in array array['health-potion','stamina-potion'] loop
    select coalesce(sum(999-(i.item->>'quantity')::bigint),0) into room from public.item_instances i where i.gladiator_id=g.id
      and i.item->>'catalogId'=kind and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::bigint<999
      and i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
    if room<(case kind when 'health-potion' then health else stamina end) then new_rows:=new_rows+1; end if;
  end loop;
  if new_rows>0 and (select count(*) from public.item_instances i where i.gladiator_id=g.id)+new_rows>private.bag_capacity(g.id) then
    return jsonb_build_object('ok',false,'code','inventory-full');
  end if;
  if w.money::numeric+gold>9007199254740991 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('healthPotions',health,'staminaPotions',stamina,'gold',gold));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  -- The check above guarantees room; a unit left unplaced would mean the two disagree, so the whole claim stops.
  if private.place_daily_units(g.id,'health-potion',health)<>0 or private.place_daily_units(g.id,'stamina-potion',stamina)<>0 then
    raise exception 'welcome gift potions did not fit' using errcode='P0001';
  end if;
  update public.wallets set money=money+gold where gladiator_id=g.id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(g.id,receipt,gold,0,'welcome-gift');
  insert into public.welcome_gifts(gladiator_id,claimed_at_ms,receipt_id) values(g.id,now_ms,receipt);
  return result;
end $$;
revoke all on function public.claim_welcome_gift(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_welcome_gift(uuid,uuid,jsonb) to service_role;

-- 4. The daily action cap counts the new command (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge function's
-- RECEIPTED_KINDS). Restated from its latest source, 50-raids.sql, with claim-welcome-gift added in its sorted place; nothing else
-- changes. Its ACL is restated as 34-items.sql and 36-payments.sql grant it.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;

-- 5. Two more ad codes (Avi, 2026-12-09: Instagram and Android games ads instead of Search; "Together with the gift"): meta-ad-01
-- (Instagram and Meta Audience Network) and google-games-01 (Google Display in Android games). A character made after arriving by
-- /game/p/<code>/ is counted for that ad, as SQL63's codes are. Data only; reapplicable (on conflict do nothing).
insert into private.signup_source_codes(code) values
  ('meta-ad-01'),('google-games-01')
on conflict (code) do nothing;

-- The Data API learns the new view and function (SQL62's practice).
notify pgrst, 'reload schema';

commit;
