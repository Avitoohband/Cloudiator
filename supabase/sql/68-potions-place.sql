-- Patch 2.0.3: the Potions place (idea 184). A switch drinks stamina potions by itself when an activity would rest for stamina.
-- Reapplicable source. Committed M01-M58 are immutable; deploy only the separately generated migration M59
-- (supabase/migrations/*_potions_place.sql), generated from this file and completed by hand.
--
-- Decision. Avi, 2026-12-08: "one place to mange potions for stamina and health, auto consume for both. if stamina consume sholuld
-- remove the message of the 'not enough stamina'." On 2026-12-11 he approved the mockup ("Looks good"): its own Potions section in
-- My gladiator, and a health potion change there counts from the next activity (the battle plan, unchanged here).
-- Design: docs/superpowers/specs/2026-12-11-potions-place-design.md.
--
-- What.
-- 1. public.gladiators.auto_stamina_potions (default off), changed by public.set_auto_stamina_potions (the command
--    set-auto-stamina-potions {enabled}), which follows public.set_tournament_opt_in (32-security-fixes.sql) exactly: the account
--    lock, the receipt replay, the shape, processing while the world is behind, the same value is {ok:true} with no receipt and no
--    charge, and a change spends the shared free-change budget (daily-limit over it).
-- 2. public.activities.stamina_potions_drunk (0-2): how many stamina potions the boundary drank for that activity. The owner reads
--    it (the table's select grant and row policy) for the Results line.
-- 3. private.boundary_rest_and_cost: the rest reason and the stamina cost of one activity, moved verbatim out of
--    private.boundary_check_stamina's chosen and priced CTEs. Phase 6 (restated below, same behaviour) and phase 5 both use it, so a
--    potion is drunk only for an activity that would run with the stamina: never for a Training past its limit, a locked hard
--    mode, a rotation entry refusal, an unready raid, an under-level dungeon or Expedition, or a Deep that fails its checks.
-- 4. private.boundary_stamina_drink: the fewest potions (1, else 2) with least(maximum, stamina + 30 n) >= cost, within the game
--    day's allowance (2, the slot's game day target/3, counted as public.drink_stamina_potion counts it: a row dated that day or
--    later is that day's) and the unreserved units outside a pending build. It takes them from the first stacks by item id (as the
--    manual drink), raises the stamina and writes the day row (the later of its day and the slot's). No receipt: not a command.
-- 5. private.boundary_snapshot restated from 51-hard-mode.sql: it builds the snapshot first, and for a human gladiator with the
--    switch on whose cost is above its stamina it drinks before the snapshot is frozen, so Arena pairing (pairing_input,
--    accept_pairing), the worker's tournament split and the debit (boundary_start) see the stamina after the drink.
-- 6. public.owner_state restated from 58-winter-pass-daily-reward.sql with the key autoStaminaPotions (its grants are kept).
-- 7. private.receipted_command_kinds restated from 64-welcome-gift.sql with set-auto-stamina-potions (the daily action cap).
--
-- Release order: this database change first, then the Edge (game-command) that sends the new command, then the client.
-- Relies on: 34-items.sql (stamina_potion_days, the manual drink), 51-hard-mode.sql and 58-winter-pass-daily-reward.sql (the
-- restated sources), 32-security-fixes.sql (private.charge_free_change). Its replay block is re-committed last by
-- tests/db/economy.test.ts reapplyEconomy().
-- Locks: ALTER TABLE ... ADD COLUMN with a constant default takes ACCESS EXCLUSIVE on public.gladiators and public.activities
-- briefly (no rewrite).

begin;

alter table public.gladiators add column if not exists auto_stamina_potions boolean not null default false;
alter table public.activities add column if not exists stamina_potions_drunk smallint not null default 0
  check (stamina_potions_drunk between 0 and 2);

-- BEGIN SQL68 RESTATEMENTS
-- private.boundary_rest_and_cost: one activity's rest reason (null, 'hard-locked' or a rotation entry reason) and its stamina cost
-- (null where it cannot run), with the kind it resolves to before stamina ('rest' for a v2+ Training past its daily limit). Moved
-- verbatim from private.boundary_check_stamina (50-raids.sql, restated in 51-hard-mode.sql); has_plan is plan_origin's presence.
create or replace function private.boundary_rest_and_cost(req jsonb,snap jsonb,rules text,has_plan boolean,gid uuid,slot bigint)
returns table(kind text,rest_reason text,cost bigint) language sql volatile security invoker set search_path='' as $$
  select c.kind,c.rest_reason,case
      when c.rest_reason is not null then null
      when c.kind='raid' and ((req->'segment'='1'::jsonb and not private.raid_ready(gid,req,slot))
        or (req->'segment'='2'::jsonb and not private.raid_continuing(gid,slot))) then null
      when c.kind='dungeon' and (rules='v4' or snap ? 'dungeonPartyId') and not coalesce(
        (snap->'starting'->>'level')::integer>=private.pve30_dungeon_level(req->>'dungeonId',rules),false)
        then null
      when c.kind='expedition' and rules='v4' and not coalesce(
        (snap->'starting'->>'level')::integer>=private.pve30_expedition_level(req->>'expeditionId','v4'),false)
        then null
      when c.kind='deep' and (rules is distinct from 'v4' or req->'depth' not in ('15','20','25','30')
        or (snap->'starting'->>'level')::integer<(req->>'depth')::integer
        or not exists(select 1 from private.deep_bookings b where b.id=(snap->>'deepBookingId')::uuid and b.status='planned'
          and not exists(select 1 from private.deep_attempts a where a.owner_id=b.owner_id and a.week_start_ms=b.week_start_ms)))
        then null
      when private.rules_at_least_v2(rules) then (snap->'costs'->>c.kind)::numeric::bigint
      when c.kind<>'dungeon' then (snap->'costs'->>c.kind)::bigint end
  from (select case when private.rules_at_least_v2(rules) and req->>'kind'='training'
      and snap->'trainingAllowed'='false'::jsonb then 'rest' else req->>'kind' end as kind,
    case when req ? 'difficulty' and (req->'difficulty' is distinct from '"hard"'::jsonb
        or snap->'hardModeEligible' is distinct from 'true'::jsonb)
        then 'hard-locked'
      when has_plan and req->>'kind' is distinct from 'raid' then private.rotation_entry_reason(req,private.slot_phase(slot),rules,
        (snap->'starting'->>'level')::bigint,(snap->>'deepBookingId')::uuid) end as rest_reason) c
$$;

-- Latest source: 51-hard-mode.sql (private.boundary_check_stamina), unchanged except that its chosen and priced CTEs are the helper.
create or replace function private.boundary_check_stamina(target bigint) returns text language plpgsql security invoker set search_path='' as $$
begin
  -- Reject a malformed immutable v2 snapshot before pricing casts or any activity write. Historical v1 omits this field.
  if exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null and private.rules_at_least_v2(s.rules_version)
      and jsonb_typeof(s.snapshot->'trainingAllowed') is distinct from 'boolean') then
    raise exception 'invalid Training allowance snapshot';
  end if;
  with priced as (
    select a.id,p.kind,a.requested,s.rules_version,p.rest_reason,p.cost,(s.snapshot->'starting'->'stamina'->>'current')::bigint as stamina
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      cross join lateral private.boundary_rest_and_cost(a.requested,s.snapshot,s.rules_version,s.plan_origin is not null,a.gladiator_id,target) p
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), resolved as (
    select p.*,case when p.rest_reason is not null then true
      when (p.kind in ('dungeon','deep','raid') or (p.kind='expedition' and p.rules_version='v4')) and p.cost is null then true
      else p.cost>p.stamina end as fallback from priced p
  )
  update public.activities a set resolved_kind=case when r.fallback then 'rest' else r.kind end,
    fallback=r.fallback,rest_reason=r.rest_reason,stamina_debit=case when r.fallback then 0 else r.cost end,
    dungeon_mode=case when r.kind='dungeon' and not r.fallback and r.rules_version='v4'
      then coalesce(r.requested->>'dungeonMode','standard') end
  from resolved r where r.id=a.id;
  return null;
end $$;

-- private.boundary_stamina_drink(gid, target, cost, stamina, maximum): the stamina potions the boundary of slot target drinks for an
-- activity costing cost when the gladiator has stamina of maximum (0, 1 or 2; see the header, item 4). The caller holds the
-- account lock and the gladiator row.
create or replace function private.boundary_stamina_drink(gid uuid,target bigint,cost bigint,stamina bigint,maximum bigint) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare game_day bigint:=target/3; d public.stamina_potion_days%rowtype; drunk_before integer; units bigint; n integer; left_to_take integer;
  stack record; take integer;
begin
  if cost is null or stamina is null or maximum is null or cost<=stamina or cost>maximum then return 0; end if;
  perform 1 from public.item_instances where gladiator_id=gid order by id for update;
  select * into d from public.stamina_potion_days p where p.gladiator_id=gid for update;
  drunk_before:=case when d.game_day>=game_day then d.drunk else 0 end;
  select coalesce(sum((i.item->>'quantity')::bigint),0) into units from public.item_instances i where i.gladiator_id=gid
    and i.item->>'catalogId'='stamina-potion' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
  n:=case when least(maximum,stamina+30)>=cost then 1 when least(maximum,stamina+60)>=cost then 2 end;
  if n is null or n>2-drunk_before or n>units then return 0; end if;
  left_to_take:=n;
  for stack in select i.id,(i.item->>'quantity')::integer as quantity from public.item_instances i where i.gladiator_id=gid
    and i.item->>'catalogId'='stamina-potion' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id loop
    exit when left_to_take=0;
    take:=least(left_to_take,stack.quantity);
    if take>=stack.quantity then delete from public.item_instances where id=stack.id;
    else update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(stack.quantity-take)) where i.id=stack.id; end if;
    left_to_take:=left_to_take-take;
  end loop;
  update public.gladiators set stamina_current=least(maximum,stamina+30*n) where id=gid;
  insert into public.stamina_potion_days as p(gladiator_id,game_day,drunk) values(gid,game_day,drunk_before+n)
    on conflict (gladiator_id) do update set game_day=greatest(p.game_day,excluded.game_day),drunk=excluded.drunk;
  return n;
end $$;

-- Latest source: 51-hard-mode.sql (private.boundary_snapshot), unchanged except the SQL68 steps marked in it.
create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer; selected_party uuid; party_leader boolean; booking_id uuid; booking_week_start bigint; selected record; plan_origin jsonb; raid_cost bigint; raid_segment integer;
  snap jsonb; drink_cost bigint; drunk integer;
begin
  select * into b from private.boundaries where slot_index=target;
  -- A multi-slot coordinator transaction can already hold an account guard from an earlier phase.
  -- Try the slot without waiting. The existing phase barrier retries the freeze on contention.
  if target%3=1 and private.rules_at_least_v2(b.rules_version)
    and not private.lock_dungeon_party_slot(target,false) then return 'extension'; end if;
  if ((target%3=1 and b.raid_recipe_version=1) or (target%3=2 and exists(select 1 from private.raid_runs r
    where r.content='ironwake-redoubt' and r.start_slot_index=target-1))) and not
    private.lock_dungeon_party_slot(target+case when target%3=1 then 1 else 0 end,false) then return 'extension'; end if;
  for m in select bm.gladiator_id,bm.owner_id from private.boundary_members bm where bm.slot_index=target
    and not exists(select 1 from public.activities a where a.gladiator_id=bm.gladiator_id and a.slot_index=target) order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    select * into g from public.gladiators where id=m.gladiator_id for update;
    select j.* into preparation from private.jobs j where j.dedupe_key='prepare:'||target||':'||m.gladiator_id and j.status='completed';
    prep:=preparation.result;
    if private.rules_at_least_v2(b.rules_version) and (preparation.rules_version is distinct from b.rules_version
      or preparation.slot_index is distinct from target or not private.valid_preparation(preparation.id,prep)) then
      raise exception 'invalid boundary preparation';
    end if;
    select d.directive into bot_directive from private.bot_slot_duty d where d.slot_index=target and d.gladiator_id=m.gladiator_id;
    selected_party:=null; party_leader:=null; booking_id:=null; booking_week_start:=null; plan_origin:=null;
    if bot_directive is null then
      select r.* into selected from private.resolve_schedule_slot(m.gladiator_id,m.owner_id,target,b.rules_version,b.rotations_enabled) r;
      schedule_version:=selected.schedule_version; choice:=selected.choice;
      selected_party:=selected.party_id; party_leader:=selected.party_leader;
      booking_id:=selected.deep_booking_id; booking_week_start:=selected.deep_week_start;
      if b.rotations_enabled then
        plan_origin:=jsonb_build_object('source',selected.source,'revision',selected.source_revision,
          'rotationDay',selected.rotation_day,'baseChoice',selected.base_choice,'dayChoice',selected.day_choice);
      end if;
    else
      -- Bot Arena intent resolves with the same affordability check, outside the human pairing pool.
      schedule_version:=1;
      choice:=jsonb_build_object('kind',case when bot_directive in ('on-call','training') then 'training'
        when bot_directive='arena' then 'arena' else 'rest' end);
    end if;
    if schedule_version is null or choice is null or prep is null then raise exception 'missing boundary input'; end if;
    raid_segment:=case when choice->>'kind'='raid' then (choice->>'segment')::integer end;
    raid_cost:=case raid_segment when 1 then ceil((case when choice->>'content'='ironwake-redoubt' then 60 else 40 end)
      * (1+(prep->'derived'->>'overload')::double precision))::bigint when 2 then 0 end;
    -- SQL34 B3: the build's health-potion share and the units held, frozen at the cutoff (v3 only, never a bot's).
    potion:=case when bot_directive is null and raid_segment is distinct from 2 then private.frozen_health_potion(m.gladiator_id,b.rules_version) end;
    -- Task 9b: the fights can drink at most the requested kind's most (an Arena choice on a tournament evening, opted in at the cutoff,
    -- may enter a bracket); the frozen count is min(held, that most), the units set aside below, and a most of 0 freezes nothing.
    if potion is not null then
      most:=case when raid_segment=1 then case when choice->>'content'='ironwake-redoubt' then 5 else 4 end
        when choice->>'kind'='arena' and private.economy_tournament_slot(target) and g.tournament_opt_in
        then greatest(private.health_potion_most('arena',null),private.health_potion_most('tournament',null))
        else private.health_potion_most(choice->>'kind',null) end;
      potion:=case when most>0 then jsonb_set(potion,'{count}',to_jsonb(least((potion->>'count')::bigint,most))) end;
    end if;
    -- SQL68: the snapshot is built first (without its activity id), so the automatic stamina potion can be decided on it.
    snap:=jsonb_build_object(
      'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'cutoffMs',b.cutoff_ms,
      'choice',choice,'scheduleVersion',schedule_version,'build',(prep->'snapshot')-'targetPriority','derived',prep->'derived','costs',
      (prep->'costs')||case when raid_cost is null then '{}'::jsonb else jsonb_build_object('raid',raid_cost) end,
      'trainingPoints',prep->'trainingPoints','starting',jsonb_build_object(
        'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'level',g.level,'xp',g.xp,
        'earnedPoints',g.earned_points,'unspentPoints',g.unspent_points,'league',g.league,'rating',g.rating,
        'peakStrength',g.peak_strength,'tournamentOptIn',g.tournament_opt_in))
      ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
      ||case when b.rules_version='v4' then jsonb_build_object('progressionPolicy','pve30',
        'contentCatalogVersion','v2') else '{}'::jsonb end
      ||case when choice ? 'difficulty' then jsonb_build_object('hardModeEligible',
        coalesce(choice->'difficulty'='"hard"'::jsonb and b.rules_version='v4' and b.pve_version='pve-v1' and target%3=1
          and private.hard_mode_unlocked(m.gladiator_id,coalesce(choice->>'dungeonId',choice->>'depth')),false)) else '{}'::jsonb end
      ||case when booking_id is not null then jsonb_build_object('deepBookingId',booking_id,'deepWeekStartMs',booking_week_start) else '{}'::jsonb end
      ||case when selected_party is not null then jsonb_build_object('dungeonPartyId',selected_party,
        'dungeonPartyLeader',party_leader) else '{}'::jsonb end
      ||case when bot_directive is not null then jsonb_build_object('botDirective',bot_directive) else '{}'::jsonb end
      ||case when bot_directive='arena' then jsonb_build_object('botArena',jsonb_build_object('name',g.name,
        'snapshot',prep->'arenaFighter','strengthCents',(prep->>'arenaStrength')::numeric*100)) else '{}'::jsonb end
      ||case when potion is not null then jsonb_build_object('healthPotion',potion) else '{}'::jsonb end
      ||case when b.pve_version='pve-v1' and bot_directive is null and (choice->>'kind' in ('expedition','dungeon','deep') or raid_segment=1)
        then jsonb_build_object('pve',private.pve_snapshot(m.gladiator_id,target,g.level::integer,prep->'snapshot',b.rules_version)) else '{}'::jsonb end
       ||case when b.dungeon_targeting_version=1 and bot_directive is null and (choice->>'kind'='dungeon' or raid_segment=1) then
         jsonb_build_object('dungeonTargetingVersion',1,'targetPriority',coalesce(prep->'snapshot'->'targetPriority','"lowest-health"'::jsonb))
         else '{}'::jsonb end;
    -- SQL68 (2.0.3, Avi's Potions place): with the switch on, a human gladiator whose activity would run but for its stamina drinks
    -- the fewest stamina potions (1, else 2) that let it run, before the frozen snapshot is written, so the pairing, the tournament
    -- split and the debit all see the stamina after the drink. The rest reason and cost come from the same helper phase 6 uses.
    drunk:=0;
    if bot_directive is null and g.auto_stamina_potions then
      select p.cost into drink_cost from private.boundary_rest_and_cost(choice,snap,b.rules_version,plan_origin is not null,m.gladiator_id,target) p
        where p.rest_reason is null and p.kind<>'rest';
      if drink_cost>g.stamina_current then
        drunk:=private.boundary_stamina_drink(m.gladiator_id,target,drink_cost,g.stamina_current,g.stamina_maximum);
        if drunk>0 then
          select * into g from public.gladiators where id=m.gladiator_id;
          snap:=jsonb_set(snap,'{starting,stamina,current}',to_jsonb(g.stamina_current));
        end if;
      end if;
    end if;
    insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,schedule_version,status,stamina_potions_drunk)
      values(m.gladiator_id,target,target*4800000,(target+1)*4800000,choice,schedule_version,'preparing',drunk) returning id into activity;
    insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version,plan_origin) values(activity,
      snap||jsonb_build_object('activityId',activity),encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,plan_origin);
    -- Task 9b: the frozen units are set aside for the fights until the activity ends (one row per activity).
    if potion is not null then
      insert into public.potion_set_asides(activity_id,gladiator_id,units) values(activity,m.gladiator_id,(potion->>'count')::integer)
        on conflict (activity_id) do nothing;
    end if;
  end loop;
  return null;
end $$;

-- Latest source: 58-winter-pass-daily-reward.sql (public.owner_state), with the key autoStaminaPotions. Its grants are kept.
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
    else '{}'::jsonb end
  ||jsonb_build_object('autoStaminaPotions',g.auto_stamina_potions) as state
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

-- public.set_auto_stamina_potions: public.set_tournament_opt_in (32-security-fixes.sql) for the command set-auto-stamina-potions.
create or replace function public.set_auto_stamina_potions(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; now_ms bigint;
  receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_auto_stamina_potions.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['enabled','kind','operationId']
    or c->>'kind' is distinct from 'set-auto-stamina-potions' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'enabled') is distinct from 'boolean' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  if g.auto_stamina_potions is not distinct from (c->>'enabled')::boolean then
    return jsonb_build_object('ok',true,'value',jsonb_build_object('enabled',c->'enabled','receivedAtMs',now_ms));
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set auto_stamina_potions=(c->>'enabled')::boolean where id=g.id;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('enabled',c->'enabled','receivedAtMs',now_ms));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;

revoke all on function private.boundary_rest_and_cost(jsonb,jsonb,text,boolean,uuid,bigint) from public,anon,authenticated;
grant execute on function private.boundary_rest_and_cost(jsonb,jsonb,text,boolean,uuid,bigint) to service_role;
revoke all on function private.boundary_stamina_drink(uuid,bigint,bigint,bigint,bigint) from public,anon,authenticated;
grant execute on function private.boundary_stamina_drink(uuid,bigint,bigint,bigint,bigint) to service_role;
revoke all on function public.set_auto_stamina_potions(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.set_auto_stamina_potions(uuid,uuid,jsonb) to service_role;
-- The daily action cap counts the new command (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge function's
-- RECEIPTED_KINDS). Restated from its latest source, 64-welcome-gift.sql, with set-auto-stamina-potions added in its sorted place.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-auto-stamina-potions','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;
-- END SQL68 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
