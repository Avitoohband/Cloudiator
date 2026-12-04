-- Patch 2.0.2, a Winter pass worth buying and a bigger daily reward (Avi, 2026-12-03; docs/ROADMAP.md, 2.0.2;
-- docs/superpowers/specs/2026-12-03-patch-2-0-2-design.md). Reapplicable source. Committed M01-M49 are immutable; deploy only the
-- separately generated migration M50 (supabase/migrations/*_winter_pass_daily_reward.sql), generated from this whole file.
-- Precedent: 56-christmas-deer.sql (M48), which added the Christmas deer to the Winter pass the same way.
--
-- Part 1 (Task 12), the Winter pass's title and skin. What. The cosmetic ($4.99) track gains two rewards: Winter Supporter, a title,
-- at 1 claimed day, so a buyer has something to show from the first day, and the Frostbell Legionary, the $2.99 Christmas skin, at
-- 14 claimed days. The track now has five rewards (1, 7, 14, 21, 25) and the pass seven; the free track is unchanged. Both follow
-- the pass like its other cosmetic rewards: a refund or a revoked pass takes them off the gladiator and out of the owner read, and a
-- confirmed repurchase gives them back. A Frostbell Legionary bought with PayPal stays the player's (source paypal): claiming it
-- from the pass records the claim and adds no second grant. Nobody earns Winter Supporter by playing.
-- 1. Catalog: entitlement_products_check, from 57-christmas-skins.sql, admits winter-supporter as a season reward; its product row.
-- 2. Rewards: season_pass_milestones_check, from 56-christmas-deer.sql, admits ('cosmetic',1,'winter-supporter') and
--    ('cosmetic',14,'skin:frostbell-legionary'), and the Winter pass gets both milestones. The inserts name no status: on a
--    published pass the milestone guard refuses them (published tracks and milestones are immutable), so the transaction fails
--    instead of shipping a pass without them. Push M50 before publishing.
-- 3. Ownership: entitlements_season_origin_check, from 56-christmas-deer.sql: a Season pass grant is one of the seven rewards, and
--    the six rewards sold nowhere else are Season pass grants only (the Frostbell Legionary is also sold, so a bought one stays
--    paypal); its last three terms are unchanged. entitlements_skin_source_check, from 41-skins.sql, admits the Frostbell
--    Legionary as a Season pass grant.
-- 4. Claims: public.season_pass_command, from 40-season-pass.sql, accepts milestone ids with a colon (the skin's SKU). Claiming
--    the skin while the player already owns it records the claim and inserts no entitlement (one active grant per SKU); claiming
--    Winter Supporter also gives the gladiator the title row (source 'season-pass', the columns private.give_title fills) when it
--    has none, and leaves the worn title as it is. public.season_pass_state, from 40-season-pass.sql, shows a milestone claimed
--    when its track is owned, a claim exists, and its grant is active or the player owns the look.
--
-- Part 2 (Task 10), a bigger daily reward (option A). What. Days 1 to 6 pay their base gold 10, 10, 15, 15, 20, 20 × (1 + level / 10),
-- rounded half up, at the gladiator's level when claiming: (base × (10 + level) + 5) / 10 in whole numbers, exactly as the domain's
-- dailyGold computes it for the card (11, 11, 17, 17, 22, 22 at level 1; 40, 40, 60, 60, 80, 80 at level 30). Never round() on numeric
-- or double: the worker and the database must agree to the coin (AGENTS.md, worker and database parity). Day 7 is a supply chest: 2
-- stamina potions, 1 health potion, 3 salvage and 10 renown, no gold. Each unit joins an open stack of its item, else takes a free bag
-- slot, else is sold at its sell value (stamina 8 and health 6, CATALOG_V1's npcSellValue as private.inventory_command sells them;
-- salvage 10 under rules v1, else 4) and the gold credited with the claim. Daily-reward gold still counts toward no gold-earned title.
-- 5. Placement: private.place_daily_units (new) puts a daily reward's units of one supply (stamina-potion, health-potion or salvage;
--    anything else is 22023) on the gladiator's open stacks of that item in item-id order (catalogVersion v1, below the stack limit,
--    10 for a potion and 999 for salvage, unreserved, not in a pending build), then in new rows of up to a full stack while the bag
--    holds fewer rows than private.bag_capacity, and answers the units it could not place. A new potion row has the shape a shop
--    potion purchase leaves (planInventoryGrant's row, origin shop, through private.apply_inventory_plan, which has no SQL builder);
--    a new salvage row the shape 36-payments.sql's Day 7 salvage had (origin expedition). The caller holds the gladiator's locks.
-- Restatements, each from its latest source with only the Winter pass's title and skin added: gladiator_titles_source_check
-- (45-pioneer.sql) admits the source 'season-pass'; private.title_rules (54-quality-title.sql) has Winter Supporter (measure
-- `season-pass`) after Quality Evaluation Lead; private.award_titles (50-raids.sql) skips the measure `season-pass` as it skips
-- `award` and `pioneer-release`, so play never grants it; public.wear_title (32-security-fixes.sql) answers not-found for a Winter
-- pass title the player no longer owns; private.guard_season_pass (56-christmas-deer.sql) publishes only a complete pass, now
-- seven milestones; private.clear_unowned_season_looks (56-christmas-deer.sql) also takes off an unowned Frostbell Legionary and
-- Winter Supporter; private.revoke_entitlement (56-christmas-deer.sql) clears unowned looks when Winter Supporter is revoked; and
-- the owner read public.owner_state (56-christmas-deer.sql) lists Winter Supporter among owned looks and leaves a 'season-pass'
-- title the owner no longer owns out of titles. Part 2: public.claim_daily_reward (36-payments.sql) pays the gold at the level, places
-- Day 7's 2 stamina potions, then the health potion, then the 3 salvage through private.place_daily_units, sells what did not fit,
-- counts the largest possible Day 7 sale (2 × 8 + 6 + 3 × the salvage value) in its overflow check before anything is written, and
-- answers {day, gold, renown, salvage, salvageSoldFor, staminaPotions, healthPotions, potionsSoldFor, nextDayAtMs} (the units placed;
-- zeros on Days 1 to 6) with one wallet update and one daily-reward ledger row of gold + salvageSoldFor + potionsSoldFor.
-- private.titles_on_ledger's WHEN still does not list daily-reward.
-- Each function's ACL as its last ACL statement states it: season_pass_state and season_pass_command (40-season-pass.sql), title_rules
-- (54-quality-title.sql), award_titles (45-pioneer.sql) and clear_unowned_season_looks (40-season-pass.sql) EXECUTE for service_role
-- only; wear_title (32-security-fixes.sql) and claim_daily_reward (36-payments.sql) revoked from public, anon and authenticated, EXECUTE
-- for service_role; the new place_daily_units likewise (EXECUTE for service_role, run inside the claim); guard_season_pass
-- (40-season-pass.sql) and revoke_entitlement (36-payments.sql) the database owner only. CREATE OR REPLACE VIEW keeps owner_state's
-- grants; as in every earlier owner_state restatement, none is restated (01-identity.sql's grant would drop the service role's later
-- table privileges).
-- Locks: each ALTER TABLE drop/add constraint takes ACCESS EXCLUSIVE on its table (entitlement_products, season_pass_milestones,
-- entitlements, gladiator_titles) while it checks the existing rows; the inserts lock their rows and the milestone inserts the pass
-- row; the view's replacement takes ACCESS EXCLUSIVE on the view; replacing the functions locks no table (a claim locks its own
-- gladiator's wallet, items and streak row, as before). Edge: game-command bundles
-- the commands contract (SEASON_REWARDS), whose claim-season-reward check admits the two new milestone ids, and the titles domain
-- (TITLES_V1), whose wear-title check admits Winter Supporter, so game-command needs a deploy; the season-pass read bundles neither.
-- Part 2 needs no Edge change: the claim's value passes through game-command, and no Edge entrypoint imports the daily-reward domain.
-- Release (M50): push M50 while the Winter pass is a draft (part 1), then deploy game-command and the 2.0.2 client. The client draws
-- the tiles from the domain at the gladiator's level, so M50 goes first: until the client follows, the old card shows the old amounts
-- while a claim pays (and its claimed line shows) the new ones, never the reverse. A 2.0.1 client ignores the three new value keys.
-- Receipts from before M50 have no potion keys; the 2.0.2 client reads them as 0.
--
-- The restatements sit in the SQL58 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after older sources
-- (SQL22-24, SQL32, SQL33, SQL36 and SQL40-57 restate these; AGENTS.md, the M34 lesson). Every statement is reapplicable.
begin;

-- 1. Winter Supporter is a season reward product. Latest source: 57-christmas-skins.sql (entitlement_products_check).
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer',
      'winter-supporter')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch')
    else false end);
insert into private.entitlement_products(sku,product_type) values('winter-supporter','season-reward') on conflict (sku) do nothing;

-- 2. Winter Supporter at 1 claimed day and the Frostbell Legionary at 14 on the cosmetic track. Latest source:
--    56-christmas-deer.sql. A published pass refuses the inserts.
alter table private.season_pass_milestones drop constraint if exists season_pass_milestones_check,
  add constraint season_pass_milestones_check check (milestone_id=reward_sku and (track_id,required_days,reward_sku) in
    (('free',7,'oak-banner'),('free',21,'pine-banner'),('cosmetic',7,'ember-banner'),('cosmetic',21,'ember-hound'),
    ('cosmetic',25,'christmas-deer'),('cosmetic',1,'winter-supporter'),('cosmetic',14,'skin:frostbell-legionary')));
insert into private.season_pass_milestones(season_id,track_id,milestone_id,required_days,reward_sku)
  select season.id,'cosmetic','winter-supporter',1,'winter-supporter' from private.season_passes season
  where season.access_sku='season-pass-winter'
  on conflict do nothing;
insert into private.season_pass_milestones(season_id,track_id,milestone_id,required_days,reward_sku)
  select season.id,'cosmetic','skin:frostbell-legionary',14,'skin:frostbell-legionary' from private.season_passes season
  where season.access_sku='season-pass-winter'
  on conflict do nothing;

-- 3. A Season pass grant of either, and the Frostbell Legionary as a Season pass grant besides PayPal. Latest sources:
--    56-christmas-deer.sql (entitlements_season_origin_check) and 41-skins.sql (entitlements_skin_source_check).
alter table public.entitlements drop constraint if exists entitlements_season_origin_check,
  add constraint entitlements_season_origin_check check (
    (source='season-pass')=(season_claim_id is not null)
    and (source<>'season-pass' or sku in ('oak-banner','pine-banner','winter-supporter','ember-banner','skin:frostbell-legionary',
      'ember-hound','christmas-deer'))
    and (sku not in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter') or source='season-pass')
    and (requires_access_sku is null or source='season-pass')
    and season_access_key=coalesce(requires_access_sku,'')
    and (left(sku,12)<>'season-pass-' or source='paypal'));
alter table public.entitlements drop constraint if exists entitlements_skin_source_check;
alter table public.entitlements add constraint entitlements_skin_source_check
  check (not starts_with(sku,'skin:') or source='paypal' or (source='season-pass' and sku='skin:frostbell-legionary'));

-- 4. Claims. Latest source: 40-season-pass.sql (outside its replay block). ACLs as that file states them.
create or replace function public.season_pass_state(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare season private.season_passes%rowtype; at_time timestamptz:=private.season_pass_now();
  today date; phase text; day_count integer:=0; remaining integer:=0; claimed_today boolean:=false;
  access text; available boolean; catalog public.paid_catalog%rowtype; ready_character boolean;
  reward_metadata jsonb; owner_rewards jsonb; progress jsonb;
begin
  today:=(at_time at time zone 'UTC')::date;
  select candidate.* into season from private.season_passes candidate
    where candidate.status in ('published','hidden') and candidate.starts_at<=at_time order by candidate.starts_at desc limit 1;
  if not found or season.status='hidden' then
    return jsonb_build_object('season',null,'progress',null,'phase','empty','checkoutOpen',false,'remainingDays',0,'utcDay',today);
  end if;
  select catalog_row.* into strict catalog from public.paid_catalog catalog_row where catalog_row.sku=season.access_sku;
  phase:=case when at_time<season.sales_end_at then 'sale' when at_time<season.ends_at then 'active'
    when at_time<season.claims_end_at then 'grace' else 'archived' end;
  available:=phase='sale' and coalesce((select settings.checkout_enabled from public.payment_settings settings where settings.singleton),false);
  if phase in ('sale','active') then remaining:=(season.ends_at at time zone 'UTC')::date-today; end if;
  if actor_id is not null then
    select count(*)::integer,coalesce(bool_or(day_row.utc_day=today),false) into day_count,claimed_today
      from private.season_pass_days day_row where day_row.owner_id=actor_id and day_row.season_id=season.id;
    if claimed_today and remaining>0 then remaining:=remaining-1; end if;
    select coalesce((select entitlement.status from public.entitlements entitlement
      where entitlement.owner_id=actor_id and entitlement.sku=season.access_sku and left(entitlement.sku,12)='season-pass-'
      order by (entitlement.status='active') desc limit 1),'none') into access;
    ready_character:=exists(select 1 from public.gladiators gladiator where gladiator.owner_id=actor_id);
  end if;
  with rewards as (
    select milestone.track_id, milestone.required_days,
      jsonb_build_object('track',milestone.track_id,'milestoneId',milestone.milestone_id,
        'requiredDays',milestone.required_days,'sku',milestone.reward_sku) as metadata,
      access='active' or milestone.track_id='free' as track_owned,
      claim.id is not null as has_claim,
      -- SQL58: a claimed skin the player had already bought has no grant of its own; it counts while the player owns it.
      entitlement.status='active' or private.owns_payment_look(actor_id,milestone.reward_sku) as active_reward
    from private.season_pass_milestones milestone
    left join private.season_pass_reward_claims claim on claim.owner_id=actor_id and claim.season_id=milestone.season_id
      and claim.track_id=milestone.track_id and claim.milestone_id=milestone.milestone_id
    left join public.entitlements entitlement on entitlement.season_claim_id=claim.id
    where milestone.season_id=season.id
  ) select jsonb_agg(metadata order by track_id='cosmetic',required_days),
    jsonb_agg(metadata||jsonb_build_object('claimed',coalesce(has_claim and active_reward and track_owned,false),
      'claimable',coalesce(ready_character and phase in ('sale','active','grace') and track_owned and not has_claim
        and day_count>=required_days,false)) order by track_id='cosmetic',required_days)
    into reward_metadata,owner_rewards from rewards;
  if actor_id is not null then
    progress:=jsonb_build_object('claimedDays',day_count,'claimedToday',claimed_today,'access',access,'rewards',owner_rewards,
      'dayClaimable',ready_character and phase in ('sale','active') and not claimed_today);
  end if;
  return jsonb_build_object('season',jsonb_build_object('id',season.id,'title',season.title,'sku',season.access_sku,
    'startsAt',to_char(season.starts_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'salesEndAt',to_char(season.sales_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'endsAt',to_char(season.ends_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'claimsEndAt',to_char(season.claims_end_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
    'amountMinor',catalog.amount_minor,'currency',catalog.currency,'rewards',reward_metadata),
    'progress',progress,'phase',phase,'checkoutOpen',available,'remainingDays',remaining,'utcDay',today);
end $$;
revoke all on function public.season_pass_state(uuid) from public,anon,authenticated,service_role;
grant execute on function public.season_pass_state(uuid) to service_role;

create or replace function public.season_pass_command(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare command jsonb:=input->'command'; kind text; requested_season uuid; season private.season_passes%rowtype;
  milestone private.season_pass_milestones%rowtype; prior public.operation_receipts%rowtype;
  at_time timestamptz; today date; receipt uuid:=gen_random_uuid(); prior_receipt uuid;
  claim_id uuid; qualifying_access uuid; required_access text; result jsonb; value jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' or input-'command'<>'{}'::jsonb
      or jsonb_typeof(command) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select receipt_row.* into prior from public.operation_receipts receipt_row
    where receipt_row.owner_id=actor_id and receipt_row.operation_id=season_pass_command.operation_id;
  if found then
    if prior.request<>command then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  kind:=command->>'kind';
  if coalesce(kind,'') not in ('claim-season-day','claim-season-reward')
    or (select array_agg(key order by key collate "C") from jsonb_object_keys(command) key) is distinct from
      (case kind when 'claim-season-day' then array['gladiatorId','kind','operationId','seasonId']
        else array['gladiatorId','kind','milestoneId','operationId','seasonId'] end)
    or command->>'operationId' is distinct from operation_id::text
    or coalesce(command->>'seasonId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or coalesce(command->>'gladiatorId','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or (kind='claim-season-reward' and (jsonb_typeof(command->'milestoneId') is distinct from 'string'
      or command->>'milestoneId' collate "C" !~ '^[a-z0-9:-]{1,64}$')) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  requested_season:=(command->>'seasonId')::uuid;
  perform 1 from public.gladiators gladiator where gladiator.owner_id=actor_id
    and gladiator.id=(command->>'gladiatorId')::uuid for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select season_row.* into season from private.season_passes season_row where season_row.id=requested_season and season_row.status<>'draft';
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  at_time:=private.season_pass_now();
  today:=(at_time at time zone 'UTC')::date;
  value:=jsonb_build_object('seasonId',season.id);
  if kind='claim-season-day' then
    select day_row.receipt_id into prior_receipt from private.season_pass_days day_row
      where day_row.owner_id=actor_id and day_row.season_id=season.id and day_row.utc_day=today;
    if not found and (season.status<>'published' or at_time<season.starts_at or at_time>=season.ends_at) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  else
    select milestone_row.* into milestone from private.season_pass_milestones milestone_row
      where milestone_row.season_id=season.id and milestone_row.milestone_id=command->>'milestoneId';
    if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
    select claim.receipt_id into prior_receipt from private.season_pass_reward_claims claim
      where claim.owner_id=actor_id and claim.season_id=season.id and claim.track_id=milestone.track_id
        and claim.milestone_id=milestone.milestone_id;
    if not found then
      if season.status<>'published' or at_time<season.starts_at or at_time>=season.claims_end_at
        or (select count(*) from private.season_pass_days day_row where day_row.owner_id=actor_id
          and day_row.season_id=season.id)<milestone.required_days then return jsonb_build_object('ok',false,'code','invalid'); end if;
      if milestone.track_id='cosmetic' then
        required_access:=season.access_sku;
        select entitlement.id into qualifying_access from public.entitlements entitlement
          where entitlement.owner_id=actor_id and entitlement.sku=required_access and entitlement.status='active' for update;
        if not found then return jsonb_build_object('ok',false,'code','invalid'); end if;
        -- Keep new writes behind the deadline even if this row lock waited.
        at_time:=private.season_pass_now();
        if at_time>=season.claims_end_at then return jsonb_build_object('ok',false,'code','invalid'); end if;
      end if;
    end if;
    value:=value||jsonb_build_object('milestoneId',milestone.milestone_id);
  end if;
  if prior_receipt is not null then
    return (select receipt_row.result from public.operation_receipts receipt_row where receipt_row.receipt_id=prior_receipt);
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',value);
  -- The character was verified under the account lock. The receipt and claim survive a character change.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,command,sha256(convert_to(command::text,'UTF8')),result);
  if kind='claim-season-day' then
    insert into private.season_pass_days(owner_id,season_id,utc_day,claimed_at,receipt_id)
      values(actor_id,season.id,today,at_time,receipt);
  else
    insert into private.season_pass_reward_claims(owner_id,season_id,track_id,milestone_id,reward_sku,access_sku,
      qualifying_entitlement_id,claimed_at,receipt_id) values(actor_id,season.id,milestone.track_id,milestone.milestone_id,
      milestone.reward_sku,required_access,qualifying_access,at_time,receipt) returning id into claim_id;
    -- SQL58: a skin the player already owns (bought with PayPal) is claimed without a second grant.
    if not (starts_with(milestone.reward_sku,'skin:') and exists(select 1 from public.entitlements owned
        where owned.owner_id=actor_id and owned.sku=milestone.reward_sku and owned.status='active')) then
      insert into public.entitlements(owner_id,sku,slot,source,season_claim_id,requires_access_sku,season_access_key,granted_at_ms)
        values(actor_id,milestone.reward_sku,1,'season-pass',claim_id,required_access,coalesce(required_access,''),
          floor(extract(epoch from at_time)*1000)::bigint);
    end if;
    -- SQL58: Winter Supporter is a title. The claiming gladiator holds it once, as private.give_title writes a title row, and
    -- keeps wearing what it wore.
    if milestone.reward_sku='winter-supporter' then
      insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
        values((command->>'gladiatorId')::uuid,'winter-supporter',floor(extract(epoch from at_time)*1000)::bigint,null,'season-pass',null)
        on conflict do nothing;
    end if;
  end if;
  return result;
end $$;
revoke all on function public.season_pass_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.season_pass_command(uuid,uuid,jsonb) to service_role;

-- 5. Day 7's supplies (part 2). New, outside replay: no older source defines it. ACL: EXECUTE for service_role only.
create or replace function private.place_daily_units(gladiator_id uuid, catalog_id text, units integer) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare stack_limit integer; remaining integer:=place_daily_units.units; take integer; stack record; new_id uuid;
begin
  if place_daily_units.catalog_id is null or place_daily_units.catalog_id not in ('stamina-potion','health-potion','salvage')
    or place_daily_units.units is null or place_daily_units.units<0 then
    raise exception 'invalid daily supply' using errcode='22023';
  end if;
  stack_limit:=case place_daily_units.catalog_id when 'salvage' then 999 else 10 end;
  -- The open stacks in item-id order, as loot fills them.
  for stack in select i.id,(i.item->>'quantity')::integer as quantity from public.item_instances i
      where i.gladiator_id=place_daily_units.gladiator_id and i.item->>'catalogId'=place_daily_units.catalog_id
        and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::bigint<stack_limit and i.item->'reservation'='null'::jsonb
        and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)
      order by i.id loop
    exit when remaining=0;
    take:=least(remaining,stack_limit-stack.quantity);
    update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(stack.quantity+take)) where i.id=stack.id;
    remaining:=remaining-take;
  end loop;
  -- Then new rows of up to a full stack while the bag has a free slot.
  while remaining>0 and (select count(*) from public.item_instances i where i.gladiator_id=place_daily_units.gladiator_id)
      <private.bag_capacity(place_daily_units.gladiator_id) loop
    take:=least(remaining,stack_limit);
    new_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(new_id,place_daily_units.gladiator_id,jsonb_build_object(
      'catalogId',place_daily_units.catalog_id,'catalogVersion','v1','tier',1,'rarity','common',
      'stats',jsonb_build_object('damage',0,'armor',0,'weight',0,'intervalMs',0,
        'attributes',jsonb_build_object('strength',0,'agility',0,'vitality',0,'endurance',0,'precision',0)),
      'quantity',take,'origin',case place_daily_units.catalog_id when 'salvage' then 'expedition' else 'shop' end,
      'binding','tradable','id',new_id,'ownerId',place_daily_units.gladiator_id,'reservation',null));
    remaining:=remaining-take;
  end loop;
  return remaining;
end $$;
revoke all on function private.place_daily_units(uuid,text,integer) from public,anon,authenticated;
grant execute on function private.place_daily_units(uuid,text,integer) to service_role;

-- BEGIN SQL58 RESTATEMENTS
-- Latest source: 45-pioneer.sql (gladiator_titles_source_check). A Winter pass claim writes its title with source 'season-pass'.
alter table public.gladiator_titles drop constraint if exists gladiator_titles_source_check;
alter table public.gladiator_titles add constraint gladiator_titles_source_check
  check (source in ('history','result','season','shop','market','sale','joined','award','release','season-pass'));

-- Latest source: 54-quality-title.sql (private.title_rules). TITLES_V1's 41 rules: Winter Supporter (measure `season-pass`) after
-- Quality Evaluation Lead. ACL as that file states it.
create or replace function private.title_rules() returns jsonb language sql immutable security invoker set search_path='' as $$
  select '[
    {"id":"founder","measure":"founder","threshold":1,"tier":null},
    {"id":"pioneer","measure":"pioneer-release","threshold":1,"tier":null},
    {"id":"old-guard","measure":"days-in-camp","threshold":100,"tier":null},
    {"id":"bannerman","measure":"banner","threshold":1,"tier":null},
    {"id":"game-master","measure":"award","threshold":1,"tier":null},
    {"id":"high-ground","measure":"award","threshold":1,"tier":null},
    {"id":"quality-evaluation-lead","measure":"award","threshold":1,"tier":null},
    {"id":"winter-supporter","measure":"season-pass","threshold":1,"tier":null},
    {"id":"wanderer","measure":"expeditions-won","threshold":10,"tier":1},
    {"id":"pathfinder","measure":"expeditions-won","threshold":50,"tier":2},
    {"id":"trailblazer","measure":"expeditions-won","threshold":200,"tier":3},
    {"id":"wolfbane","measure":"woodland-won","threshold":25,"tier":null},
    {"id":"raiders-bane","measure":"outpost-won","threshold":25,"tier":null},
    {"id":"troll-slayer","measure":"mountain-won","threshold":25,"tier":null},
    {"id":"den-breaker","measure":"wolf-den-clears","threshold":1,"tier":null},
    {"id":"warlords-end","measure":"raider-stronghold-clears","threshold":1,"tier":null},
    {"id":"kingslayer","measure":"troll-hall-clears","threshold":1,"tier":null},
    {"id":"dungeoneer","measure":"dungeon-clears","threshold":25,"tier":null},
    {"id":"tiro","measure":"trainings","threshold":10,"tier":1},
    {"id":"disciplined","measure":"trainings","threshold":100,"tier":2},
    {"id":"doctore","measure":"trainings","threshold":400,"tier":3},
    {"id":"bloodied","measure":"arena-wins","threshold":1,"tier":1},
    {"id":"crowd-pleaser","measure":"arena-wins","threshold":25,"tier":2},
    {"id":"lion","measure":"arena-wins","threshold":100,"tier":3},
    {"id":"invictus","measure":"arena-best-streak","threshold":5,"tier":null},
    {"id":"finalist","measure":"tournament-finals","threshold":1,"tier":null},
    {"id":"victor","measure":"tournament-wins","threshold":1,"tier":null},
    {"id":"triumphator","measure":"tournament-wins","threshold":5,"tier":null},
    {"id":"medalist","measure":"season-top-three","threshold":1,"tier":null},
    {"id":"champion","measure":"season-firsts","threshold":1,"tier":null},
    {"id":"thrice-crowned","measure":"season-firsts","threshold":3,"tier":null},
    {"id":"collector","measure":"items-owned","threshold":10,"tier":1},
    {"id":"curator","measure":"items-owned","threshold":40,"tier":2},
    {"id":"antiquarian","measure":"items-owned","threshold":100,"tier":3},
    {"id":"tempered","measure":"tiers-of-one","threshold":3,"tier":null},
    {"id":"connoisseur","measure":"rarities-of-one","threshold":3,"tier":null},
    {"id":"rare-find","measure":"rare-items","threshold":1,"tier":null},
    {"id":"moneyed","measure":"gold-earned","threshold":1000,"tier":1},
    {"id":"patrician","measure":"gold-earned","threshold":4000,"tier":2},
    {"id":"croesus","measure":"gold-earned","threshold":12000,"tier":3},
    {"id":"aerie-rescuer","measure":"prince-tavin-rescued","threshold":1,"tier":null}
  ]'::jsonb
$$;

revoke all on function private.title_rules() from public,anon,authenticated,service_role;
grant execute on function private.title_rules() to service_role;

-- Latest source: 50-raids.sql (private.award_titles). Play never earns the Winter pass title: the evaluator skips the measure
-- `season-pass` as it skips `award` and `pioneer-release`, even if a counter by that name existed. ACL as 45-pioneer.sql states it.
create or replace function private.award_titles(gid uuid, at_ms bigint, activity uuid, source text, detail jsonb) returns integer
language plpgsql security invoker set search_path='' as $$
declare measures jsonb; held boolean; gained text[]; first_title text;
begin
  measures:=private.title_measures(award_titles.gid,award_titles.at_ms);
  if measures is null then return 0; end if;
  held:=exists(select 1 from public.gladiator_titles t where t.gladiator_id=award_titles.gid);
  with granted as (
    insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
      select award_titles.gid,r.rule->>'id',award_titles.at_ms,award_titles.activity,award_titles.source,award_titles.detail
      from jsonb_array_elements(private.title_rules()) with ordinality r(rule,ord)
      where (r.rule->>'measure') not in ('award','pioneer-release','season-pass')
        and (r.rule->>'measure'<>'prince-tavin-rescued' or private.raid_quest_step(award_titles.gid)=4)
        and (measures->>(r.rule->>'measure'))::bigint>=(r.rule->>'threshold')::bigint
      order by r.ord
    on conflict do nothing
    returning title_id
  )
  select coalesce(array_agg(g.title_id),'{}'::text[]) into gained from granted g;
  if not held and cardinality(gained)>0 then
    select r.rule->>'id' into first_title from jsonb_array_elements(private.title_rules()) with ordinality r(rule,ord)
      where r.rule->>'id'=any(gained)
      order by r.rule->>'id'='founder' desc,(r.rule->>'tier')::integer desc nulls last,r.ord
      limit 1;
    update public.gladiators set worn_title=first_title where id=award_titles.gid;
  end if;
  return cardinality(gained);
end $$;
revoke all on function private.award_titles(uuid,bigint,uuid,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.award_titles(uuid,bigint,uuid,text,jsonb) to service_role;

-- Latest source: 32-security-fixes.sql (public.wear_title). A Winter pass title is worn only while owned. ACL as that file states it.
create or replace function public.wear_title(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; wanted text; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=wear_title.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  -- Each term is true or false, never null (a null term would let the OR chain fall through).
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId','titleId']
    or c->>'kind' is distinct from 'wear-title' or c->>'operationId' is distinct from operation_id::text
    or coalesce(jsonb_typeof(c->'titleId') not in ('null','string'),true)
    or coalesce(c->>'titleId' !~ '^[a-z][a-z-]{1,30}$',false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  wanted:=c->>'titleId';
  if wanted is not null and not exists(select 1 from public.gladiator_titles t where t.gladiator_id=g.id and t.title_id=wanted) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  -- SQL58: a Winter pass title is worn only while the player owns it (the pass not refunded or revoked).
  if wanted is not null and exists(select 1 from public.gladiator_titles t where t.gladiator_id=g.id and t.title_id=wanted
      and t.source='season-pass') and not private.owns_payment_look(actor_id,'winter-supporter') then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  now_ms:=private.planning_now_ms();
  -- S-01: the title it already wears (none included) changes nothing: today's value, no receipt and no charge.
  if g.worn_title is not distinct from wanted then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('titleId',wanted,'receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set worn_title=wanted where id=g.id and worn_title is distinct from wanted;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('titleId',wanted,'receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.wear_title(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.wear_title(uuid,uuid,jsonb) to service_role;

-- Latest source: 56-christmas-deer.sql (private.guard_season_pass). A complete pass has seven milestones. ACL as 40-season-pass.sql
-- states it.
create or replace function private.guard_season_pass() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='INSERT' then
    if new.status<>'draft' then raise exception 'create the Season pass as a draft'; end if;
    return new;
  elsif tg_op='DELETE' then
    if old.status<>'draft' then raise exception 'published Season pass definitions are permanent'; end if;
    return old;
  end if;
  if old.status in ('published','hidden') and ((to_jsonb(old)-'status') is distinct from (to_jsonb(new)-'status')
      or (old.status <> new.status and (old.status<>'published' or new.status<>'hidden' or old.claims_end_at>private.season_pass_now()))) then
    raise exception 'published Season pass definitions are immutable';
  end if;
  if old.status='draft' and new.status<>'draft' then
    if new.status<>'published' or (select count(*) from private.season_pass_milestones milestone where milestone.season_id=old.id)<>7 then
      raise exception 'publish a complete Season pass';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.guard_season_pass() from public,anon,authenticated,service_role;

-- Latest source: 56-christmas-deer.sql (private.clear_unowned_season_looks). A worn Frostbell Legionary or Winter Supporter is
-- taken off once it is no longer owned. ACL as 40-season-pass.sql states it.
create or replace function private.clear_unowned_season_looks(owner uuid) returns void
language sql volatile security invoker set search_path='' as $$
  with current_choice as (
    select gladiator.id,
      gladiator.look_banner in ('oak-banner','pine-banner','ember-banner')
        and not private.owns_payment_look($1,gladiator.look_banner) as clear_banner,
      gladiator.look_pet in ('ember-hound','christmas-deer') and not private.owns_payment_look($1,gladiator.look_pet) as clear_pet,
      gladiator.look_skin='frostbell-legionary' and not private.owns_payment_look($1,'skin:frostbell-legionary') as clear_skin,
      gladiator.worn_title='winter-supporter' and not private.owns_payment_look($1,'winter-supporter') as clear_title
    from public.gladiators gladiator where gladiator.owner_id=$1
  ) update public.gladiators gladiator
    set look_banner=case when current_choice.clear_banner then 'none' else gladiator.look_banner end,
      look_pet=case when current_choice.clear_pet then null else gladiator.look_pet end,
      look_skin=case when current_choice.clear_skin then null else gladiator.look_skin end,
      worn_title=case when current_choice.clear_title then null else gladiator.worn_title end
    from current_choice where gladiator.id=current_choice.id
      and (current_choice.clear_banner or current_choice.clear_pet or current_choice.clear_skin or current_choice.clear_title)
$$;
revoke all on function private.clear_unowned_season_looks(uuid) from public,anon,authenticated,service_role;
grant execute on function private.clear_unowned_season_looks(uuid) to service_role;

-- Latest source: 56-christmas-deer.sql (private.revoke_entitlement). Revoking Winter Supporter takes it off. ACL as 36-payments.sql
-- states it.
create or replace function private.revoke_entitlement(entitlement_id uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare account uuid; revoked_sku text;
begin
  select e.owner_id into account from public.entitlements e where e.id=entitlement_id;
  if not found then return; end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  perform 1 from public.gladiators g where g.owner_id=account for no key update;
  update public.entitlements e set status='revoked',revoke_reason='operator',
    revoked_at_ms=greatest(e.granted_at_ms,floor(extract(epoch from clock_timestamp())*1000)::bigint)
    where e.id=entitlement_id and e.status='active' returning e.sku into revoked_sku;
  if revoked_sku='supporter-banner' then
    update public.gladiators g set look_banner='none' where g.owner_id=account and g.look_banner='supporter';
  elsif revoked_sku='camp-dog' then
    update public.gladiators g set look_pet=null where g.owner_id=account and g.look_pet='camp-dog';
  elsif left(revoked_sku,12)='season-pass-'
      or revoked_sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter') then
    perform private.clear_unowned_season_looks(account);
  end if;
end $$;
revoke all on function private.revoke_entitlement(uuid) from public,anon,authenticated,service_role;

-- Latest source: 36-payments.sql (public.claim_daily_reward). Part 2: the gold at the gladiator's level in whole numbers, and Day 7's
-- supply chest placed through private.place_daily_units, what did not fit sold in the same ledger row. ACL as that file states it.
create or replace function public.claim_daily_reward(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; w public.wallets%rowtype;
  d public.daily_rewards%rowtype; receipt uuid:=gen_random_uuid(); now_ms bigint; today bigint; streak integer; pay_gold bigint;
  pay_renown bigint; salvage_value bigint:=0; most_sold bigint:=0; stamina_placed integer:=0; health_placed integer:=0;
  salvage_placed integer:=0; potions_sold_for bigint:=0; salvage_sold_for bigint:=0; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=claim_daily_reward.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'claim-daily-reward' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  select * into d from public.daily_rewards r where r.gladiator_id=g.id for update;
  today:=now_ms/86400000;
  if d.gladiator_id is not null and d.claim_day>=today then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  streak:=case when d.gladiator_id is null or d.claim_day<today-1 then 1 else d.streak_day%7+1 end;
  -- The base gold × (1 + level / 10), rounded half up, in whole numbers (integer division), as the domain's dailyGold.
  pay_gold:=((array[10,10,15,15,20,20,0])[streak]*(10+g.level)+5)/10;
  pay_renown:=case when streak=7 then 10 else 0 end;
  -- Day 7 sells at most every unit: 2 stamina potions at 8, the health potion at 6 and 3 salvage at the active rules' value.
  if streak=7 then
    salvage_value:=case private.active_rules_version() when 'v1' then 10 else 4 end;
    most_sold:=2*8+6+3*salvage_value;
  end if;
  if w.money::numeric+pay_gold+most_sold>9007199254740991 or w.renown::numeric+pay_renown>9007199254740991 then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  -- Day 7's supplies, in this order: each unit on an open stack, else in a free slot, else sold.
  if streak=7 then
    stamina_placed:=2-private.place_daily_units(g.id,'stamina-potion',2);
    health_placed:=1-private.place_daily_units(g.id,'health-potion',1);
    salvage_placed:=3-private.place_daily_units(g.id,'salvage',3);
    potions_sold_for:=(2-stamina_placed)*8+(1-health_placed)*6;
    salvage_sold_for:=(3-salvage_placed)*salvage_value;
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('day',streak,'gold',pay_gold,'renown',pay_renown,
    'salvage',salvage_placed,'salvageSoldFor',salvage_sold_for,'staminaPotions',stamina_placed,'healthPotions',health_placed,
    'potionsSoldFor',potions_sold_for,'nextDayAtMs',(today+1)*86400000));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  update public.wallets set money=money+pay_gold+salvage_sold_for+potions_sold_for,renown=renown+pay_renown where gladiator_id=g.id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
    values(g.id,receipt,pay_gold+salvage_sold_for+potions_sold_for,pay_renown,'daily-reward');
  insert into public.daily_rewards(gladiator_id,claim_day,streak_day,receipt_id) values(g.id,today,streak,receipt)
    on conflict (gladiator_id) do update set claim_day=excluded.claim_day,streak_day=excluded.streak_day,receipt_id=excluded.receipt_id;
  return result;
end $$;
revoke all on function public.claim_daily_reward(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.claim_daily_reward(uuid,uuid,jsonb) to service_role;

-- Latest source: 56-christmas-deer.sql (public.owner_state). Winter Supporter is listed among owned looks, and a 'season-pass'
-- title the owner no longer owns is left out of titles. Its grants are kept.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'rotationVersion',s.rotation_version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60+10*entitled.bag_slots,
  'looks',jsonb_build_object('banner',g.look_banner,'pet',g.look_pet,'owned',entitled.owned,'bagSlotsBought',entitled.bag_slots,
    'skin',case when entitled.owned ? ('skin:'||g.look_skin) then g.look_skin end,'refundedSkin',g.look_skin_refund),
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
  'staminaPotions',(select jsonb_build_object('drunkToday',case when p.game_day>=gd.today then p.drunk else 0 end,'nextGameDayAtMs',(gd.today+1)*14400000)
    from (select floor(extract(epoch from statement_timestamp())*1000)::bigint/14400000 as today) gd),
  -- B3 (Task 9b): the health potions the gladiator's activities set aside for their fights (0 when none).
  'healthPotionsSetAside',coalesce((select sum(sa.units) from public.potion_set_asides sa where sa.gladiator_id=g.id),0),
  -- SQL35 section 6: the free attribute reset (null without a grant), and when the reset build took effect (its slot's start).
  'attributeReset',case when ar.gladiator_id is null then null when ar.used_at_ms is not null then 'used'
    when b.pending_build->'freeReset'='true'::jsonb then 'pending' else 'available' end,
  'attributeResetUsedAtMs',ar.used_slot*4800000,
  'currentActivity',case when rest.gladiator_id is null then coalesce((select jsonb_build_object('id',a.id,'kind',coalesce(a.resolved_kind,a.requested->>'kind'),
      'status',case when a.status='completed' then 'completed' when a.status='preparing' then 'queued'
        when extract(epoch from statement_timestamp())*1000<a.ends_at_ms then 'active' else 'processing' end,
      'startsAtMs',a.starts_at_ms,'endsAtMs',a.ends_at_ms,
      'label',case coalesce(a.resolved_kind,a.requested->>'kind') when 'training' then 'Training'
        when 'rest' then case when a.fallback and a.rest_reason is null then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'deep' then 'The Deep'
        when 'raid' then case when a.requested->>'content'='cinder-aerie' then 'The Cinder Aerie' else 'Raid' end
        when 'arena' then 'Arena' else 'Tournament' end)
      ||case when a.resolved_kind in ('deep','dungeon') and a.requested->>'difficulty'='hard' then '{"difficulty":"hard"}'::jsonb else '{}'::jsonb end
      ||case when a.rest_reason is not null then jsonb_build_object('restReason',a.rest_reason)
      when a.requested->>'kind'='deep' and a.resolved_kind='rest' and a.fallback
        then '{"deepRested":true}'::jsonb else '{}'::jsonb end
    from public.activities a where a.gladiator_id=g.id order by a.slot_index desc limit 1),
    jsonb_build_object('id',g.id,'kind','orientation','status',case when extract(epoch from statement_timestamp())*1000<g.orientation_end_ms then 'active' else 'processing' end,
      'startsAtMs',g.created_at_ms,'endsAtMs',g.orientation_end_ms,'label','Orientation')) end,
  'restingUntilSlot',case when rest.signalled_at_ms is not null then rest.through_slot+1 end,
  'wornTitle',g.worn_title,
  'titles',coalesce((select jsonb_agg(jsonb_build_object('id',t.title_id,'earnedAtMs',t.earned_at_ms,'activityId',t.activity_id,
      'source',t.source,'detail',t.detail) order by t.earned_at_ms,t.title_id)
    from public.gladiator_titles t where t.gladiator_id=g.id and (t.source<>'season-pass' or entitled.owned ? t.title_id)),'[]'::jsonb),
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
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon','deep','raid') and a.summary is not null and a.settled_at_ms is not null
      and a.settled_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and a.settled_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms))
      +(select count(*) from (select distinct t.source,t.earned_at_ms from public.gladiator_titles t where t.gladiator_id=g.id
        and t.activity_id is null and t.source<>'joined' and t.earned_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms)) n),
    'notificationsSeenMs',greatest(coalesce(nm.seen_ms,0),g.created_at_ms))) || coalesce((select jsonb_build_object('progressionCapAdjustment',p.adjustment)
      from public.pve30_adjustments p where p.gladiator_id=g.id),'{}'::jsonb) || case when exists(select 1 from public.world_revision_state r where r.singleton and r.rules_version='v4')
    then '{"rulesVersion":"v4"}'::jsonb else '{}'::jsonb end
  ||case when exists(select 1 from public.world_revision_state release where release.singleton and release.rules_version in ('v3','v4')
    and release.dungeon_targeting_from_slot<=g.processed_slot_index+1) then '{"dungeonTargetingAvailable":true}'::jsonb
    else '{}'::jsonb end as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id
  left join public.attribute_resets ar on ar.gladiator_id=g.id
  cross join lateral (
    select (count(*) filter (where e.sku='bag-slots'))::integer as bag_slots,
      coalesce(jsonb_agg(e.sku order by e.sku collate "C") filter (where (e.sku in
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter')
        or starts_with(e.sku,'skin:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;
-- END SQL58 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
