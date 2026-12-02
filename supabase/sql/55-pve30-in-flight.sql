-- Patch 2.0.1, the level-30 switch with work in progress (Avi, 2026-12-02: "fix the switch"; docs/ROADMAP.md, 2.0.1). Reapplicable
-- source. Committed M01-M46 are immutable; deploy only the separately generated migration M47 (supabase/migrations/*_pve30_in_flight.sql).
-- Precedent: 42-pve30.sql (M44), which added the switch, the clamp and the v4 progression guard.
--
-- Why. Production runs 2.0 with rules v3 active and v4 retained inactive. Release step 8b runs select private.activate_pve30(), which
-- refused unless no boundary was open AND no Training, expedition, dungeon or Deep activity was still in progress. A slot's activities
-- stay active until the next boundary settles them, and the switch also requires the current slot to be published. On 2026-12-02 each
-- of the last 18 production slots had 3-15 such activities (players plan PvE in every phase; bots train every evening), so the switch
-- could never run. The refusal kept pre-v4 work from settling after the switch, where the v4 guard private.guard_pve30_progression
-- (unchanged) raises 23514 above level 30, at level 30 with XP, above 140 earned points or with more unspent than earned points: the
-- worker settles each job under its own persisted rules version (supabase/functions/_shared/backend/jobs.ts; database.ts settle applies
-- the plan's XP from the current level), so a v3 trip can end at level 31, or at level 30 with XP, and a v3 Training adds its frozen
-- points with no cap. A bot's Training completes without a grant (settle_activity_core), so it only ever blocked the switch.
--
-- Fix, as Avi chose: work already running finishes under its own rules, then is capped at level 30 and 140 points. The installed
-- writers of level, XP and earned points are activate_pve30, apply_pending_build (unspent points only), settle_rewards (Training),
-- expedition_rewards and dungeon_rewards; the v4 role-XP writers (pve_award_role_xp, raid_settlement_result) act only on v4 work.
-- 1. private.activate_pve30(), from 42-pve30.sql: refuses only while a boundary is open (55000, the same message). Everything else is
--    unchanged: v3 active with v4 retained, read committed, the current slot published, the clamp, the free reset, the adjustments.
-- 2. private.settle_rewards(uuid), from 42-pve30.sql: a Training frozen under a version other than v4 and settled while v4 is active
--    credits at most what is left of 140 (greatest(0, 140 - earned)); the result's attributePoints reports the credited points, as
--    before. A v4 Training keeps its level allowance; while v4 is inactive nothing changes.
-- 3. private.expedition_rewards(uuid,jsonb), from 42-pve30.sql, and private.dungeon_rewards(uuid,jsonb), from 51-hard-mode.sql: a plan
--    whose rulesVersion is not v4 (an unversioned plan counts as not v4) settled while v4 is active writes level least(prepared level,
--    30), and XP 0 at level 30, otherwise the prepared XP. Every check is kept (the stale-baseline return, safe integers, the v4
--    capped-progression check, the grant checks); a v4 plan, and every settlement while v4 is inactive, writes exactly as before. The
--    reported XP award is unchanged. Two locals, no new function.
-- Each function's ACL is restated as its last ACL statement states it: activate_pve30 as 42-pve30.sql (the database owner only);
-- settle_rewards as 10-tournament-results.sql, expedition_rewards as 05-expeditions.sql and dungeon_rewards as 24-dungeons.sql (EXECUTE
-- for service_role). Replacing the functions locks no table. No TypeScript change: the worker's prepared progression is still checked,
-- then capped here.
--
-- The restatements sit in the SQL55 replay block, which tests/db/economy.test.ts reapplyEconomy() re-commits after older sources
-- (dungeon_rewards is first defined in 24-dungeons.sql; AGENTS.md, the M34 lesson). Every statement is reapplicable.
begin;

-- BEGIN SQL55 RESTATEMENTS
-- Latest source: 42-pve30.sql (private.activate_pve30). The lock order matches the v3 switch and M43's population/owner guards.
-- Its ACL as 42-pve30.sql states it: the database owner only.
create or replace function private.activate_pve30() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare previous jsonb; response jsonb; activated_ms bigint; published bigint; target_slot bigint;
  record_owner record; lock_owner record; worn record; allocation jsonb; equipment jsonb; new_build jsonb;
  spent bigint; next_level bigint; next_xp bigint; next_earned bigint; max_stamina bigint; bonus_endurance numeric;
  allocation_changed boolean; gear_changed boolean; queue_invalid boolean; cancel_queue boolean; bot boolean;
  adjusted bigint:=0; adjusted_bots bigint:=0;
begin
  select published_slot into published from private.coordinator where singleton for update;
  select result into previous from private.pve30_activation where singleton;
  if found then return previous||jsonb_build_object('replayed',true); end if;
  if current_setting('transaction_isolation')<>'read committed' or private.active_rules_version() is distinct from 'v3'
    or not exists(select 1 from private.rules_versions where version='v4' and not active) then
    raise exception using errcode='55000',message='level-30 activation requires v3, retained v4 and read committed';
  end if;
  perform pg_advisory_xact_lock(1600001,1);
  for lock_owner in select distinct hashtextextended(g.owner_id::text,0) as key from public.gladiators g order by key loop
    perform pg_advisory_xact_lock(lock_owner.key);
  end loop;
  -- SQL55: PvE work still in progress no longer refuses the switch. It settles under its frozen rules version and is then
  -- capped at level 30 and 140 points (private.settle_rewards, expedition_rewards, dungeon_rewards).
  if exists(select from private.boundaries where status<>'complete') then
    raise exception using errcode='55000',message='level-30 activation requires a settled boundary';
  end if;
  activated_ms:=private.planning_now_ms();
  target_slot:=coalesce(published+1,greatest(1,activated_ms/4800000));
  if published is not null and target_slot<=activated_ms/4800000 then
    raise exception using errcode='55000',message='publish the current boundary before activating level 30';
  end if;
  insert into public.attribute_resets(gladiator_id,granted_at_ms)
    select g.id,activated_ms from public.gladiators g where not exists(select 1 from private.bots b where b.gladiator_id=g.id)
    on conflict(gladiator_id) do nothing;
  -- Preserve older training/title history while clamping the spendable budget below.
  insert into public.title_counters as prior_counter(gladiator_id,counter,value)
    select g.id,'trainings',greatest(0,g.earned_points-10) from public.gladiators g
    where not exists (select from private.bots b where b.gladiator_id=g.id)
    on conflict(gladiator_id,counter) do update set value=greatest(prior_counter.value,excluded.value);

  for record_owner in
    select g.*, b.version,b.current_build,b.pending_build from public.gladiators g
    join public.builds b on b.gladiator_id=g.id order by g.id for update of g,b
  loop
    next_level:=least(record_owner.level,30);
    next_xp:=case when next_level=30 then 0 else record_owner.xp end;
    next_earned:=least(record_owner.earned_points,140);
    allocation:=private.pve30_normalize_allocations(record_owner.current_build->'allocations',next_earned);
    select sum(value::bigint) into spent from jsonb_each_text(allocation);
    if spent is null then raise exception using errcode='23514',message='missing level-30 allocation'; end if;
    equipment:=record_owner.current_build->'equipment';
    bonus_endurance:=0;
    for worn in
      select e.key as position,e.value as instance_id,i.item
      from jsonb_each_text(equipment) e left join public.item_instances i
        on i.id=e.value::uuid and i.gladiator_id=record_owner.id where e.value is not null
    loop
      if worn.item is null or worn.item->'reservation'->>'kind' is distinct from 'equipment'
        or worn.item->>'catalogVersion' not in ('v1','v2') then
        raise exception using errcode='55000',message='unexpected equipment at level-30 activation';
      end if;
      if (worn.item->>'tier')::bigint>next_level then
        equipment:=jsonb_set(equipment,array[worn.position],'null'::jsonb);
        update public.item_instances set item=jsonb_set(item,'{reservation}','null'::jsonb) where id=worn.instance_id::uuid;
      else
        bonus_endurance:=bonus_endurance+coalesce((worn.item->'stats'->'attributes'->>'endurance')::numeric,0);
      end if;
    end loop;
    allocation_changed:=allocation is distinct from record_owner.current_build->'allocations';
    gear_changed:=equipment is distinct from record_owner.current_build->'equipment';
    queue_invalid:=record_owner.pending_build is not null and (
      private.pve30_normalize_allocations(record_owner.pending_build->'build'->'allocations',next_earned)
        is distinct from record_owner.pending_build->'build'->'allocations'
      or exists(select from jsonb_each_text(record_owner.pending_build->'build'->'equipment') e
        join public.item_instances i on i.id=e.value::uuid and i.gladiator_id=record_owner.id
        where (i.item->>'tier')::bigint>next_level));
    if (next_level,next_xp,next_earned) is not distinct from (record_owner.level,record_owner.xp,record_owner.earned_points)
      and not allocation_changed and not gear_changed and not queue_invalid then continue; end if;

    cancel_queue:=record_owner.pending_build is not null;
    if cancel_queue then
      update public.reservations set status='refunded' where gladiator_id=record_owner.id and status='held'
        and operation_id=(record_owner.pending_build->>'operationId')::uuid;
      delete from public.pending_build_items where gladiator_id=record_owner.id;
      update public.item_instances set item=jsonb_set(item,'{reservation}','null'::jsonb)
        where gladiator_id=record_owner.id and item->'reservation'->>'kind'='pending-build';
      delete from private.pending_build_preparations where gladiator_id=record_owner.id;
    end if;
    if allocation_changed or gear_changed then
      new_build:=record_owner.current_build||jsonb_build_object(
        'version',record_owner.version+1,'allocations',allocation,'equipment',equipment);
      max_stamina:=floor(90+2*round((5+(allocation->>'endurance')::numeric+bonus_endurance)
        *case when new_build->>'classId'='guardian' then 1.05 else 1 end,2));
    else
      new_build:=record_owner.current_build;
      max_stamina:=record_owner.stamina_maximum;
    end if;
    if cancel_queue or allocation_changed or gear_changed then
      update public.builds set version=version+1,current_build=new_build,pending_build=null where gladiator_id=record_owner.id;
    end if;
    update public.gladiators set level=next_level,xp=next_xp,earned_points=next_earned,unspent_points=next_earned-spent,
      stamina_maximum=max_stamina,stamina_current=least(stamina_current,max_stamina) where id=record_owner.id;
    perform private.project_character(record_owner.id);
    bot:=exists(select from private.bots b where b.gladiator_id=record_owner.id);
    if bot then adjusted_bots:=adjusted_bots+1;
    else
      adjusted:=adjusted+1;
      insert into public.pve30_adjustments(gladiator_id,adjustment)
      values(record_owner.id,jsonb_strip_nulls(jsonb_build_object(
        'oldLevel',case when record_owner.level>30 then record_owner.level end,
        'oldEarned',case when record_owner.earned_points>140 then record_owner.earned_points end,
        'adjustedAllocation',allocation_changed,'removedGear',gear_changed,'canceledBuild',cancel_queue)));
    end if;
  end loop;

  update private.rules_versions set active=false where version='v3';
  update private.rules_versions set active=true where version='v4';
  update public.world_revision_state set revision=revision+1 where singleton;
  response:=jsonb_build_object('ok',true,'version','v4','activationSlot',target_slot,'activatedAtMs',activated_ms,
    'adjusted',adjusted,'adjustedBots',adjusted_bots,'replayed',false);
  insert into private.pve30_activation(singleton,activation_slot,activated_at_ms,result)
    values(true,target_slot,activated_ms,response);
  return response;
end $$;
revoke all on function private.activate_pve30() from public,anon,authenticated,service_role;

-- Latest source: 42-pve30.sql (private.settle_rewards). ACL as 10-tournament-results.sql states it.
create or replace function private.settle_rewards(activity uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; s private.activity_snapshots%rowtype; points bigint := 0; earned bigint; level_at_settlement bigint;
begin
  select * into a from public.activities where id=activity;
  if a.resolved_kind='arena' then return private.arena_rewards(activity); end if;
  if a.resolved_kind='tournament' then return private.tournament_rewards(activity); end if;
  select * into s from private.activity_snapshots where activity_id=activity;
  if a.resolved_kind='training' then
    select earned_points,level into earned,level_at_settlement from public.gladiators where id=a.gladiator_id;
    points := least((s.snapshot->>'trainingPoints')::bigint,case when s.rules_version='v4'
      then greatest(0,private.pve30_training_allowance(level_at_settlement)-earned)
      -- SQL55: a Training frozen before the level-30 switch and settled after it stops at 140 points.
      when private.active_rules_version()='v4' then greatest(0,140-earned) else 1000000000-earned end);
    update public.gladiators set earned_points=earned_points+points,unspent_points=unspent_points+points where id=a.gladiator_id;
  elsif a.resolved_kind='rest' then
    -- Rest restores the current maximum at slot completion; no build change has occurred inside the slot.
    update public.gladiators set stamina_current=stamina_maximum where id=a.gladiator_id;
  else
    raise exception 'unsupported settlement';
  end if;
  -- Training and Rest have no replay; the canonical contract offers no non-replay state yet (Task 10/13 gate).
  return jsonb_build_object('rewards',jsonb_build_object('money',0,'renown',0,'xp',0,'attributePoints',points,'items','[]'::jsonb,'overflowMoney',0),
    'result','completed','success',true,'replayExpiry',jsonb_build_object('state','expired'));
end $$;
revoke all on function private.settle_rewards(uuid) from public,anon,authenticated;
grant execute on function private.settle_rewards(uuid) to service_role;

-- Latest source: 42-pve30.sql (private.expedition_rewards). ACL as 05-expeditions.sql states it.
create or replace function private.expedition_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb;
  next_level bigint; next_xp bigint;
begin
  select * into a from public.activities where id=activity;
  select * into g from public.gladiators where id=a.gladiator_id;
  select plan into p from private.expedition_plans where activity_id=activity;
  if p is null or prepared->'rewards' is distinct from p->'rewards' then raise exception 'invalid expedition preparation'; end if;
  if prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if not private.safe_integer(prepared->'progression'->'level',1) or not private.safe_integer(prepared->'progression'->'xp') then raise exception 'invalid progression'; end if;
  if p->>'rulesVersion'='v4' and prepared->'progression' is distinct from
    private.pve30_apply_xp(g.level,g.xp,(p->'rewards'->>'xp')::bigint) then raise exception 'invalid capped progression'; end if;
  if p->>'catalogVersion'='v2' and (private.pve30_grant_valid(prepared->'grant',p->'rewards'->'loot') is not true
    or exists (
    select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') entry
    where not exists(select 1 from public.item_instances i where i.id=(entry->>'itemId')::uuid
      and i.gladiator_id=g.id and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')))
    then raise exception 'invalid catalog v2 grant'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
  next_level:=(prepared->'progression'->>'level')::bigint;
  next_xp:=(prepared->'progression'->>'xp')::bigint;
  -- SQL55: a trip planned before the level-30 switch (any version but v4) and settled after it stops at level 30 with no XP.
  if p->>'rulesVersion' is distinct from 'v4' and private.active_rules_version()='v4' then
    next_level:=least(next_level,30);
    if next_level=30 then next_xp:=0; end if;
  end if;
  update public.gladiators set level=next_level,xp=next_xp where id=g.id;
  update public.wallets set money=money+(p->'rewards'->>'money')::bigint+(applied->>'overflowMoney')::bigint where gladiator_id=g.id;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'retained') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion','tier',e->'tier','rarity',e->'rarity','quantity',e->'quantity'));
  end loop;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId','salvage','catalogVersion','v1','tier',1,'rarity','common','quantity',e->'quantity'));
  end loop;
  select coalesce(jsonb_agg(entry||jsonb_build_object('catalogVersion','v1')),'[]'::jsonb) into overflow
    from jsonb_array_elements(applied->'overflow') entry;
  return jsonb_build_object('result',case when (p->>'success')::boolean then 'victory' else 'defeat' end,'success',p->'success',
    'rewards',jsonb_build_object('money',p->'rewards'->'money','xp',p->'rewards'->'xp','renown',0,'attributePoints',0,'items',items,'overflowMoney',applied->'overflowMoney','overflow',overflow)||private.json_project(applied,array['overflowSalvage','boundOverflow']),
    'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000 then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000)
      else jsonb_build_object('state','expired') end);
end $$;
revoke all on function private.expedition_rewards(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.expedition_rewards(uuid,jsonb) to service_role;

-- Latest source: 51-hard-mode.sql (private.dungeon_rewards). ACL as 24-dungeons.sql states it.
create or replace function private.dungeon_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb; dungeon jsonb; member_outcome jsonb; expected_rewards jsonb;
  next_level bigint; next_xp bigint;
begin
  select * into a from public.activities where id=activity;
  select * into g from public.gladiators where id=a.gladiator_id;
  -- Only read shared frozen rows. The core already holds this member's account and settlement locks.
  select d.plan,member.outcome,jsonb_build_object('id',r.dungeon_id,'terminalFight',d.plan->'fights'->-1->'ordinal',
      'partyWon',d.plan->'fights'->-1->'won')
      ||case when d.plan->>'rulesVersion'='v4' then jsonb_build_object('dungeonMode',r.dungeon_mode,'challengeFallback',a.dungeon_challenge_fallback)
        else '{}'::jsonb end||private.hard_mode_field(r.assignment->>'difficulty')
    into p,member_outcome,dungeon
    from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
    join private.dungeon_results d using(run_id)
    cross join lateral jsonb_array_elements(d.plan->'outcomes') member(outcome)
    where m.activity_id=a.id and r.slot_index=a.slot_index and r.dungeon_id=a.requested->>'dungeonId'
      and member.outcome->>'activityId'=a.id::text and member.outcome->>'gladiatorId'=a.gladiator_id::text;
  if not found or a.resolved_kind is distinct from 'dungeon' then raise exception 'invalid dungeon preparation'; end if;
  expected_rewards:=private.hard_mode_dungeon_rewards(g.owner_id,a.slot_index,member_outcome);
  if prepared->'rewards' is distinct from expected_rewards then
    -- A concurrently settled boss can claim the week after the worker reads its inventory baseline.
    if member_outcome ? 'hardLoot' and prepared->'rewards' is not distinct from
      jsonb_set(member_outcome->'rewards','{loot}',member_outcome->'hardLoot') then return null; end if;
    raise exception 'invalid dungeon preparation';
  end if;
  if prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if not private.safe_integer(prepared->'progression'->'level',1) or not private.safe_integer(prepared->'progression'->'xp') then raise exception 'invalid progression'; end if;
  if p->>'rulesVersion'='v4' and prepared->'progression' is distinct from
    private.pve30_apply_xp(g.level,g.xp,(member_outcome->'rewards'->>'xp')::bigint) then raise exception 'invalid capped progression'; end if;
  if p->>'catalogVersion'='v2' and (private.pve30_grant_valid(prepared->'grant',expected_rewards->'loot') is not true
    or exists (
    select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') entry
    where not exists(select 1 from public.item_instances i where i.id=(entry->>'itemId')::uuid
      and i.gladiator_id=g.id and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')))
    then raise exception 'invalid catalog v2 grant'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
  if member_outcome ? 'hardLoot' then
    insert into private.hard_mode_dungeon_claims(owner_id,week_start_ms)
      values(g.owner_id,private.pve30_week_start(a.slot_index)) on conflict do nothing;
  end if;
  next_level:=(prepared->'progression'->>'level')::bigint;
  next_xp:=(prepared->'progression'->>'xp')::bigint;
  -- SQL55: a trip planned before the level-30 switch (any version but v4) and settled after it stops at level 30 with no XP.
  if p->>'rulesVersion' is distinct from 'v4' and private.active_rules_version()='v4' then
    next_level:=least(next_level,30);
    if next_level=30 then next_xp:=0; end if;
  end if;
  update public.gladiators set level=next_level,xp=next_xp where id=g.id;
  update public.wallets set money=money+(member_outcome->'rewards'->>'money')::bigint+(applied->>'overflowMoney')::bigint where gladiator_id=g.id;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'retained') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion','tier',e->'tier','rarity',e->'rarity','quantity',e->'quantity'));
  end loop;
  for e in select * from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId','salvage','catalogVersion','v1','tier',1,'rarity','common','quantity',e->'quantity'));
  end loop;
  select coalesce(jsonb_agg(entry||jsonb_build_object('catalogVersion','v1')),'[]'::jsonb) into overflow
    from jsonb_array_elements(applied->'overflow') entry;
  return jsonb_build_object('result',member_outcome->'result','success',member_outcome->'success','dungeon',dungeon,
    'rewards',jsonb_build_object('money',member_outcome->'rewards'->'money','xp',member_outcome->'rewards'->'xp','renown',0,'attributePoints',0,'items',items,'overflowMoney',applied->'overflowMoney','overflow',overflow)||private.json_project(applied,array['overflowSalvage','boundOverflow']),
    'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000 then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000)
      else jsonb_build_object('state','expired') end);
end $$;
revoke all on function private.dungeon_rewards(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.dungeon_rewards(uuid,jsonb) to service_role;
-- END SQL55 RESTATEMENTS

notify pgrst, 'reload schema';
commit;
