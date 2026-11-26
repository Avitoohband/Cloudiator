-- Cloudiator 2.0 PvE roles. Apply SQL46 after the preceding 2.0 sources.

begin;

-- SQL46: private PvE role state and the immutable activity recipe.
-- Activation is an operator-only update of private.coordinator.pve_roles_from_slot under its
-- existing singleton guard, for a future unopened boundary. NULL stops new profile stamps.
alter table private.coordinator add column if not exists pve_roles_from_slot bigint check(pve_roles_from_slot>=1);
alter table private.boundaries add column if not exists pve_version text
  check(pve_version is null or (pve_version='pve-v1' and rules_version in ('v3','v4')));

create table if not exists private.pve_role_selection (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  revision bigint not null check(revision between 1 and 9007199254740991),
  effective_slot_index bigint not null check(effective_slot_index>=1),
  choice jsonb not null check(jsonb_typeof(choice)='object' and choice ? 'roleId' and octet_length(choice::text)<=1024),
  previous_slot_index bigint check(previous_slot_index>=1 and previous_slot_index<effective_slot_index),
  previous_choice jsonb check(jsonb_typeof(previous_choice)='object' and previous_choice ? 'roleId' and octet_length(previous_choice::text)<=1024),
  check((previous_slot_index is null)=(previous_choice is null))
);
create table if not exists private.pve_role_presets (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  role_id text not null check(role_id in ('tank','summoner','buffer','ranger')),
  preset jsonb not null check(jsonb_typeof(preset)='object' and octet_length(preset::text)<=1024),
  primary key(gladiator_id,role_id)
);
create table if not exists private.pve_role_progress (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  role_id text not null check(role_id in ('tank','summoner','buffer','ranger')),
  xp smallint not null check(xp between 0 and 100),
  primary key(gladiator_id,role_id)
);

do $$
declare table_name text;
begin
  foreach table_name in array array['pve_role_selection','pve_role_presets','pve_role_progress'] loop
    execute format('alter table private.%I enable row level security',table_name);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role',table_name);
    execute format('grant select,insert,update on private.%I to service_role',table_name);
    execute format('drop policy if exists backend_only on private.%I',table_name);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',table_name);
  end loop;
end $$;

create or replace function private.pve_role_level(xp integer) returns integer
language sql immutable security invoker set search_path='' as $$
  select case when xp>=100 then 5 when xp>=60 then 4 when xp>=30 then 3 when xp>=10 then 2 else 1 end
$$;

create or replace function private.pve_valid_role(role jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_typeof(role)='object' and role-array['id','level','ability']='{}'::jsonb
    and role->'level' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb,'5'::jsonb)
    and (case role->>'id'
      when 'tank' then role->>'ability'='stand-firm' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='shield-line')
      when 'summoner' then role->>'ability'='call-ember-spirit' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='call-frost-spirit')
      when 'buffer' then role->>'ability'='rally' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='ward')
      when 'ranger' then role->>'ability'='longshot' or (role->'level' in ('3'::jsonb,'4'::jsonb,'5'::jsonb) and role->>'ability'='split-shot')
      else false end),false)
$$;

create or replace function private.pve_choice_for_slot(gid uuid, target bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when p.effective_slot_index<=target then p.choice
    when p.previous_slot_index<=target then p.previous_choice end
  from private.pve_role_selection p where p.gladiator_id=gid
$$;

create or replace function private.pve_role_for_choice(gid uuid, choice jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when choice->>'roleId' is not null then jsonb_build_object('id',choice->'roleId',
    'ability',choice->'abilityId','level',private.pve_role_level((select xp from private.pve_role_progress progress
      where progress.gladiator_id=gid and progress.role_id=choice->>'roleId'))) end
$$;

-- Resolve only canonical owned rows. Unreserved bag items in a pending build are unavailable.
-- Gear on the current build stays eligible, even when a pending build also references it.
-- Return NULL on any missing/ineligible piece so the caller can fall back as a whole.
create or replace function private.pve_gear(gid uuid, equipment jsonb, at_level integer, rules text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare slot_names constant text[]:=array['weapon','offHand','head','body','feet'];
  uuid_pattern constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  slot_name text; item_id text; item_row jsonb; template_id text; catalog_slot text;
  result jsonb:='{}'::jsonb; seen uuid[]:='{}'::uuid[]; worn jsonb; two_handed boolean:=false;
begin
  if jsonb_typeof(equipment) is distinct from 'object' or not(equipment ?& slot_names)
    or equipment-slot_names<>'{}'::jsonb then return null; end if;
  select b.current_build->'equipment' into worn from public.builds b where b.gladiator_id=gid;
  foreach slot_name in array slot_names loop
    if equipment->slot_name='null'::jsonb then
      result:=result||jsonb_build_object(slot_name,null);
      continue;
    end if;
    item_id:=equipment->>slot_name;
    if jsonb_typeof(equipment->slot_name) is distinct from 'string' or item_id !~ uuid_pattern then return null; end if;
    if item_id::uuid=any(seen) then return null; end if;
    seen:=array_append(seen,item_id::uuid);
    select i.item into item_row from public.item_instances i
      where i.id=item_id::uuid and i.gladiator_id=gid and i.item->>'ownerId'=gid::text and i.item->>'id'=item_id
        and ((i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id))
          or (i.item->'reservation'->>'kind'='equipment' and i.item->'reservation'->>'referenceId'=gid::text
            and worn->>slot_name=item_id));
    if not found or coalesce(item_row->>'catalogVersion','') not in ('v1','v2')
      or item_row->'quantity' is distinct from '1'::jsonb
      or not private.safe_integer(item_row->'tier',1) or coalesce(item_row->>'catalogId','') !~ '^[a-z-]+:[1-9][0-9]*:(common|uncommon|rare|renown)$'
      then return null; end if;
    if (item_row->>'tier')::numeric>at_level or split_part(item_row->>'catalogId',':',2)<>item_row->>'tier' then return null; end if;
    template_id:=split_part(item_row->>'catalogId',':',1);
    if item_row->>'catalogVersion'='v2' then
      if rules is distinct from 'v4' or not private.pve30_item_matches(item_row) then return null; end if;
      select t.slot into catalog_slot from private.pve30_item_templates() t where t.template=template_id;
    else
      catalog_slot:=case
        when template_id in ('sword','axe','spear','bow') then 'weapon'
        when template_id='round-shield' then 'offHand'
        when template_id in ('leather-hood','iron-helmet') then 'head'
        when template_id in ('light-armor','heavy-armor') then 'body'
        when template_id in ('light-boots','heavy-boots') then 'feet'
      end;
    end if;
    if catalog_slot is distinct from slot_name then return null; end if;
    if slot_name='weapon' then
      two_handed:=template_id ~ '(^|-)(bow|pike|spear)$';
    end if;
    if slot_name='offHand' and two_handed then return null; end if;
    result:=result||jsonb_build_object(slot_name,item_row);
  end loop;
  return result;
end $$;

create or replace function private.pve_snapshot(gid uuid, target bigint, at_level integer, worn jsonb, rules text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare choice jsonb; role jsonb; result jsonb; gear jsonb;
begin
  choice:=private.pve_choice_for_slot(gid,target);
  role:=case when at_level>=3 then private.pve_role_for_choice(gid,choice) end;
  if role is not null and not private.pve_valid_role(role) then
    raise exception 'invalid PvE choice' using errcode='22023';
  end if;
  result:=jsonb_build_object('version','pve-v1','role',role);
  if role is null or choice->>'gearMode'<>'custom' then return result; end if;
  gear:=private.pve_gear(gid,choice->'equipment',at_level,rules);
  if gear is null then return result||'{"gearFallback":true}'::jsonb; end if;
  return result||jsonb_build_object('build',(worn-'targetPriority')||jsonb_build_object('equipment',gear,'stance',choice->'stance'));
end $$;

-- Public API naming follows the existing service-only read path. Actor id always comes from verified Edge authentication.
create or replace function public.pve_roles_read(actor_id uuid) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare owner_gid uuid; owner_level integer; state private.pve_role_selection%rowtype; presets jsonb; progress jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id,g.level into owner_gid,owner_level from public.gladiators g where g.owner_id=actor_id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select s.* into state from private.pve_role_selection s where s.gladiator_id=owner_gid;
  select coalesce(jsonb_object_agg(p.role_id,p.preset),'{}'::jsonb) into presets
    from private.pve_role_presets p where p.gladiator_id=owner_gid;
  select jsonb_object_agg(available.role_id,jsonb_build_object('xp',coalesce(p.xp,0),'level',private.pve_role_level(p.xp)))
    into progress from unnest(array['tank','summoner','buffer','ranger']) available(role_id)
    left join private.pve_role_progress p on p.gladiator_id=owner_gid and p.role_id=available.role_id;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('revision',coalesce(state.revision,0),'level',owner_level,
    'roleId',state.choice->'roleId','effectiveSlotIndex',state.effective_slot_index,'presets',presets,'progress',progress));
end $$;

create or replace function public.pve_roles_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare owner_row public.gladiators%rowtype; prior public.operation_receipts%rowtype; state private.pve_role_selection%rowtype;
  required_keys text[]:=array['kind','operationId','expectedRevision','roleId'];
  selected_role text; selected_preset jsonb; old_preset jsonb; choice jsonb; role_level integer;
  now_slot bigint; effective bigint; published bigint; revision bigint; receipt uuid:=gen_random_uuid();
  earlier_slot bigint; earlier_choice jsonb; reply jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock_shared(1600001,1);
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=pve_roles_command.operation_id;
  if found then
    if prior.request is distinct from input then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  if input->>'kind' is distinct from 'save-pve-role' or input->>'operationId' is distinct from operation_id::text
    or not(input ?& required_keys) or not private.safe_integer(input->'expectedRevision') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if input->'roleId' is distinct from 'null'::jsonb then
    selected_role:=input->>'roleId';
    if selected_role is null or selected_role not in ('tank','summoner','buffer','ranger')
      or not coalesce(input->>'gearMode' in ('worn','custom'),false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    required_keys:=required_keys||array['abilityId','gearMode'];
    if input->>'gearMode'='custom' then
      required_keys:=required_keys||array['stance','equipment'];
      if not coalesce(input->>'stance' in ('balanced','offensive','defensive'),false) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    end if;
  end if;
  if not(input ?& required_keys) or input-required_keys<>'{}'::jsonb then return jsonb_build_object('ok',false,'code','invalid'); end if;

  select g.* into owner_row from public.gladiators g where g.owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_slot:=private.planning_now_ms()/4800000;
  if owner_row.processed_slot_index<now_slot then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  effective:=now_slot+1;
  select coalesce(c.published_slot,0) into published from private.coordinator c where c.singleton;
  select s.* into state from private.pve_role_selection s where s.gladiator_id=owner_row.id;
  if (input->>'expectedRevision')::bigint<>coalesce(state.revision,0) then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if state.effective_slot_index>effective then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  choice:=jsonb_build_object('roleId',selected_role);
  if selected_role is not null then
    select private.pve_role_level(p.xp) into role_level from private.pve_role_progress p
      where p.gladiator_id=owner_row.id and p.role_id=selected_role;
    if owner_row.level<3 or not private.pve_valid_role(jsonb_build_object('id',selected_role,
      'level',coalesce(role_level,1),'ability',input->'abilityId')) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    select p.preset into old_preset from private.pve_role_presets p
      where p.gladiator_id=owner_row.id and p.role_id=selected_role;
    selected_preset:=jsonb_build_object('abilityId',input->'abilityId','gearMode',input->'gearMode');
    if input->>'gearMode'='custom' then
      if private.pve_gear(owner_row.id,input->'equipment',owner_row.level::integer,private.active_rules_version()) is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
      selected_preset:=selected_preset||jsonb_build_object('stance',input->'stance','equipment',input->'equipment');
    elsif old_preset ? 'equipment' then
      selected_preset:=selected_preset||jsonb_build_object('stance',old_preset->'stance','equipment',old_preset->'equipment');
    end if;
    choice:=choice||selected_preset;
  end if;
  if choice=coalesce(state.choice,'{"roleId":null}'::jsonb) then return public.pve_roles_read(actor_id); end if;

  -- Two states suffice: another staged choice for the same slot overwrites that choice only.
  -- Moving to a later slot may replace the predecessor once its own slot was published.
  earlier_slot:=state.previous_slot_index; earlier_choice:=state.previous_choice;
  if state.effective_slot_index<effective then
    if earlier_slot>published then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
    earlier_slot:=state.effective_slot_index; earlier_choice:=state.choice;
  end if;
  revision:=coalesce(state.revision,0)+1;
  if revision>9007199254740991 then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if selected_role is not null then
    insert into private.pve_role_presets(gladiator_id,role_id,preset) values(owner_row.id,selected_role,selected_preset)
      on conflict(gladiator_id,role_id) do update set preset=excluded.preset;
  end if;
  insert into private.pve_role_selection(gladiator_id,revision,effective_slot_index,choice,previous_slot_index,previous_choice)
    values(owner_row.id,revision,effective,choice,earlier_slot,earlier_choice) on conflict(gladiator_id) do update
    set revision=excluded.revision,effective_slot_index=excluded.effective_slot_index,choice=excluded.choice,
      previous_slot_index=excluded.previous_slot_index,previous_choice=excluded.previous_choice;
  reply:=public.pve_roles_read(actor_id)||jsonb_build_object('receiptId',receipt);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,owner_row.id,input,sha256(convert_to(input::text,'UTF8')),reply);
  return reply;
end $$;

-- Reconstruct the exact recipe from the accepted roster, retaining SQL43's dungeon mode, Battle plan and potion fields.
-- The accepted assignment and the original activity snapshots are the authorities, including on job retry.
create or replace function private.pve_dungeon_simulation_input(run private.dungeon_runs, starts_ms bigint, rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('kind','dungeon','runId',(run).run_id,'slotIndex',(run).slot_index,'rulesVersion',rules,
    'dungeonId',(run).dungeon_id,'startsAtMs',starts_ms,
    'seats',(select coalesce(jsonb_agg(
      (entry.value-array['healthPotion','pve'])
      ||case when jsonb_typeof(frozen.snapshot->'healthPotion')='object'
        then jsonb_build_object('healthPotion',frozen.snapshot->'healthPotion') else '{}'::jsonb end
      ||case when b.pve_version is not null and jsonb_typeof(frozen.snapshot->'pve')='object'
        then jsonb_build_object('pve',frozen.snapshot->'pve') else '{}'::jsonb end order by entry.n),'[]'::jsonb)
      from jsonb_array_elements((run).assignment->'seats') with ordinality entry(value,n)
      left join private.activity_snapshots frozen on entry.value->>'kind'='human' and frozen.activity_id=(entry.value->>'activityId')::uuid))
    ||case when (run).dungeon_mode='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end
    ||case when (run).assignment ? 'dungeonTargetingVersion'
      then jsonb_build_object('dungeonTargetingVersion',(run).assignment->'dungeonTargetingVersion') else '{}'::jsonb end
    ||case when b.pve_version is not null then jsonb_build_object('pveVersion',b.pve_version) else '{}'::jsonb end
  from (select 1) requested
  left join private.boundaries b on b.slot_index=(run).slot_index and b.rules_version=rules
$$;

revoke all on function private.pve_role_level(integer),private.pve_valid_role(jsonb),private.pve_choice_for_slot(uuid,bigint),
  private.pve_role_for_choice(uuid,jsonb),private.pve_gear(uuid,jsonb,integer,text),private.pve_snapshot(uuid,bigint,integer,jsonb,text),
  private.pve_dungeon_simulation_input(private.dungeon_runs,bigint,text),
  public.pve_roles_read(uuid),public.pve_roles_command(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.pve_role_level(integer),private.pve_valid_role(jsonb),private.pve_choice_for_slot(uuid,bigint),
  private.pve_role_for_choice(uuid,jsonb),private.pve_gear(uuid,jsonb,integer,text),private.pve_snapshot(uuid,bigint,integer,jsonb,text),
  private.pve_dungeon_simulation_input(private.dungeon_runs,bigint,text),
  public.pve_roles_read(uuid),public.pve_roles_command(uuid,uuid,jsonb) to service_role;

-- SQL46: inspect the known PvE extension fields before a legacy log can silently project them away.
create or replace function private.pve_log_has_extension(value jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(value ? 'pveVersion',false)
    or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(value->'participants')='array'
      then value->'participants' else '[]'::jsonb end) p where p ?| array['pveRole','elements'])
    or exists(select 1 from jsonb_array_elements(case when jsonb_typeof(value->'events')='array'
      then value->'events' else '[]'::jsonb end) e
      where e->>'kind'='ability' or e ?| array['pveAbility','elemental','protection'])
$$;

-- A bounded PvE trace is safe to reveal after its role bindings, linked events and HP ledger agree.
-- Keep the existing battle/party DTO projectors authoritative for all shared fields.
create or replace function private.safe_pve_log(value jsonb,frozen_roles jsonb,party boolean) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  p jsonb; e jsonb; info jsonb; frozen jsonb; extension jsonb; projected jsonb;
  extensions jsonb[]:='{}'::jsonb[]; public_events jsonb[]:='{}'::jsonb[]; base_events jsonb[]:='{}'::jsonb[];
  ids text[]:='{}'::text[]; sides integer[]:='{}'::integer[]; roles text[]:='{}'::text[];
  abilities text[]:='{}'::text[]; attack_elements text[]:='{}'::text[]; stances text[]:='{}'::text[];
  maxima numeric[]:='{}'::numeric[]; live_hp numeric[]:='{}'::numeric[]; group_hp numeric[];
  intervals numeric[]:='{}'::numeric[]; casts numeric[]:='{}'::numeric[];
  cast_targets integer[]:='{}'::integer[]; linked_count integer[]:='{}'::integer[];
  sides_hp numeric[]:=array[0::numeric,0::numeric]; sides_max numeric[]:=array[0::numeric,0::numeric];
  unit_count integer; event_count integer; seat_index integer:=0; unit_side integer; event_index integer:=0;
  attacker integer; defender integer; source integer; winner integer; expected_element text;
  elapsed numeric; previous_ms numeric:=0; duration numeric; delta numeric; damage numeric; after_hp numeric;
  last_kind text; last_defender integer; reason text;
begin
  if jsonb_typeof(value) is distinct from 'object' or value->>'pveVersion' is distinct from 'pve-v1'
    or coalesce(value->>'rulesVersion','') not in ('v3','v4') or jsonb_typeof(frozen_roles) is distinct from 'object'
    or jsonb_typeof(value->'events') is distinct from 'array' or jsonb_typeof(value->'participants') is distinct from 'array'
    or jsonb_typeof(value->'finalHp') is distinct from 'array' or octet_length(value::text)>4200000
    or not private.safe_integer(value->'durationMs') then
    raise exception 'invalid PvE log' using errcode='22023';
  end if;
  unit_count:=jsonb_array_length(value->'participants'); event_count:=jsonb_array_length(value->'events');
  duration:=(value->>'durationMs')::numeric;
  if unit_count not between 2 and (case when party then 12 else 2 end)
    or jsonb_array_length(value->'finalHp')<>unit_count or event_count not between 1 and 9520 or duration>120000 then
    raise exception 'invalid PvE log bounds' using errcode='22023';
  end if;

  for p in select * from jsonb_array_elements(value->'participants') loop
    if jsonb_typeof(p) is distinct from 'object' or jsonb_typeof(p->'id') is distinct from 'string'
      or p->>'id'='' or p->>'id'=any(ids) or not private.safe_integer(p->'maxHealth',1)
      or not private.safe_integer(p->'initialHealth',1) or not private.safe_integer(p->'attackIntervalMs',250)
      or (p->>'initialHealth')::numeric>(p->>'maxHealth')::numeric
      or (party and not coalesce(p->'side' in ('0'::jsonb,'1'::jsonb),false)) then
      raise exception 'invalid PvE participant' using errcode='22023';
    end if;
    unit_side:=case when party then (p->>'side')::integer else seat_index end;
    frozen:=frozen_roles->(p->>'id');
    if (unit_side=0 and (not party or p->>'role'='gladiator')) then
      if p->>'gladiatorId' is distinct from p->>'id' or frozen is null
        or p->'pveRole' is distinct from nullif(frozen,'null'::jsonb)
        or (frozen is distinct from 'null'::jsonb and not private.pve_valid_role(frozen)) then
        raise exception 'PvE role differs from frozen selection' using errcode='22023';
      end if;
    elsif p ? 'pveRole' or frozen is not null then
      raise exception 'unexpected PvE role' using errcode='22023';
    end if;
    if p ? 'elements' then
      info:=p->'elements';
      if jsonb_typeof(info) is distinct from 'object' or info-array['attack','resistances']<>'{}'::jsonb
        or (party and p->>'role' in ('bot','hireling')) then
        raise exception 'invalid PvE elements' using errcode='22023';
      end if;
      if info ? 'attack' and (jsonb_typeof(info->'attack') is distinct from 'object'
        or (info->'attack')-array['element','basisPoints']<>'{}'::jsonb
        or coalesce(info->'attack'->>'element','') not in ('ember','frost','storm')
        or not private.safe_integer(info->'attack'->'basisPoints',1)
        or (info->'attack'->>'basisPoints')::numeric>10000) then
        raise exception 'invalid PvE attack profile' using errcode='22023';
      end if;
      if info ? 'resistances' then
        if jsonb_typeof(info->'resistances') is distinct from 'object' then
          raise exception 'invalid PvE resistance profile' using errcode='22023';
        end if;
        if exists(select 1 from jsonb_each(info->'resistances') r
          where r.key not in ('ember','frost','storm') or (r.value<>'-1500'::jsonb and
            (not private.safe_integer(r.value) or case when jsonb_typeof(r.value)='number' then r.value::numeric>3500 else true end))) then
          raise exception 'invalid PvE resistance' using errcode='22023';
        end if;
      end if;
    end if;
    ids:=array_append(ids,p->>'id'); sides:=array_append(sides,unit_side);
    roles:=array_append(roles,p->>'role'); stances:=array_append(stances,p->>'stance');
    abilities:=array_append(abilities,p->'pveRole'->>'ability');
    attack_elements:=array_append(attack_elements,p->'elements'->'attack'->>'element');
    maxima:=array_append(maxima,(p->>'maxHealth')::numeric); live_hp:=array_append(live_hp,(p->>'initialHealth')::numeric);
    intervals:=array_append(intervals,(p->>'attackIntervalMs')::numeric);
    casts:=array_append(casts,null::numeric); cast_targets:=array_append(cast_targets,null::integer); linked_count:=array_append(linked_count,0);
    extensions:=array_append(extensions,private.json_project(p,array['pveRole','elements']));
    seat_index:=seat_index+1;
  end loop;

  group_hp:=live_hp;
  for e in select * from jsonb_array_elements(value->'events') loop
    if jsonb_typeof(e) is distinct from 'object' or e->'sequence' is distinct from to_jsonb(event_index)
      or not private.safe_integer(e->'elapsedMs') then raise exception 'invalid PvE event' using errcode='22023'; end if;
    elapsed:=(e->>'elapsedMs')::numeric;
    if elapsed<previous_ms or elapsed>duration then raise exception 'invalid PvE event time' using errcode='22023'; end if;
    if elapsed>previous_ms then group_hp:=live_hp; end if;
    extension:='{}'::jsonb;
    if e->>'kind'='ability' then
      source:=array_position(ids,e->>'casterId');
      if event_index=event_count-1 or source is null or sides[source]<>0 or group_hp[source]<=0
        or abilities[source] is null or e->>'ability' is distinct from abilities[source]
        or elapsed<2*intervals[source] or mod(elapsed,intervals[source])<>0
        or (casts[source] is not null and elapsed-casts[source]<7000)
        or e-array['kind','sequence','elapsedMs','casterId','ability','targetId']<>'{}'::jsonb then
        raise exception 'invalid PvE cast' using errcode='22023';
      end if;
      defender:=array_position(ids,e->>'targetId');
      if abilities[source] in ('longshot','split-shot') then
        if defender is null or sides[defender]<>1 or group_hp[defender]<=0
          or (abilities[source]='split-shot' and not exists(select 1 from generate_subscripts(ids,1) u(i)
            where sides[u.i]=1 and u.i<>defender and group_hp[u.i]>0)) then
          raise exception 'invalid PvE ranged target' using errcode='22023';
        end if;
      elsif e ? 'targetId' then raise exception 'unexpected PvE cast target' using errcode='22023';
      end if;
      casts[source]:=elapsed; cast_targets[source]:=defender; linked_count[source]:=0;
      public_events:=array_append(public_events,e);
    else
      if event_index=event_count-1 then
        if e->>'kind' is distinct from 'victory' or elapsed<>duration
          or e->>'reason' is distinct from value->>'victoryReason'
          or (party and e->'winnerSide' is distinct from value->'winnerSide')
          or (not party and (e->'winnerId' is distinct from value->'winnerId'
            or e->>'loserId' is distinct from ids[3-array_position(ids,value->>'winnerId')])) then
          raise exception 'invalid PvE victory' using errcode='22023';
        end if;
      elsif e->>'kind'='potion' then
        defender:=array_position(ids,e->>'drinkerId');
        if defender is null or sides[defender]<>0 or last_kind is distinct from 'attack'
          or defender is distinct from last_defender or elapsed<>previous_ms
          or not private.safe_integer(e->'healthBefore',1) or not private.safe_integer(e->'healthAfter',1)
          or (e->>'healthBefore')::numeric is distinct from live_hp[defender]
          or (e->>'healthAfter')::numeric>maxima[defender] then
          raise exception 'invalid PvE drink' using errcode='22023';
        end if;
        live_hp[defender]:=(e->>'healthAfter')::numeric;
      elsif e->>'kind'='attack' then
        attacker:=array_position(ids,e->>'attackerId'); defender:=array_position(ids,e->>'defenderId');
        if attacker is null or defender is null or sides[attacker]=sides[defender]
          or group_hp[attacker]<=0 or group_hp[defender]<=0
          or (not party and e ?| array['sweep','targetReason']) or not private.safe_integer(e->'damage')
          or not private.safe_integer(e->'healthBefore') or not private.safe_integer(e->'healthAfter') then
          raise exception 'invalid PvE attack' using errcode='22023';
        end if;
        damage:=(e->>'damage')::numeric; after_hp:=(e->>'healthAfter')::numeric;
        if (e->>'healthBefore')::numeric is distinct from live_hp[defender]
          or after_hp<>greatest(0,live_hp[defender]-damage) or (e->'hit'='false'::jsonb and
            (damage<>0 or e->'critical'<>'false'::jsonb or e ?| array['elemental','protection']))
          or e->'evade' is distinct from to_jsonb(e->'hit'='false'::jsonb)
          or e->'defend' is distinct from to_jsonb(e->'hit'='true'::jsonb and stances[defender]='defensive')
          or (roles[attacker]='major' and damage>floor(maxima[defender]*0.3)) then
          raise exception 'invalid PvE health transition' using errcode='22023';
        end if;
        expected_element:=attack_elements[attacker];
        if e ? 'pveAbility' then
          info:=e->'pveAbility'; source:=array_position(ids,info->>'sourceId');
          if jsonb_typeof(info) is distinct from 'object' or info-array['sourceId','ability']<>'{}'::jsonb
            or source is null or sides[source]<>sides[attacker] or casts[source] is null
            or abilities[source] is null or info->>'ability' is distinct from abilities[source] then
            raise exception 'invalid linked PvE attack' using errcode='22023';
          end if;
          delta:=elapsed-casts[source];
          case abilities[source]
            when 'rally' then
              if delta not between 0 and 3999 then raise exception 'expired rally' using errcode='22023'; end if;
            when 'longshot','split-shot' then
              if source<>attacker or delta<>0 or linked_count[source]>=(case when abilities[source]='longshot' then 1 else 2 end)
                or ((linked_count[source]=0) is distinct from (defender=cast_targets[source])) then
                raise exception 'invalid linked ranger hit' using errcode='22023';
              end if;
              linked_count[source]:=linked_count[source]+1;
            when 'call-ember-spirit','call-frost-spirit' then
              if source<>attacker or delta<>(linked_count[source]+1)*1000 or linked_count[source]>=2
                or e->'critical' is distinct from 'false'::jsonb then
                raise exception 'invalid linked spirit hit' using errcode='22023';
              end if;
              linked_count[source]:=linked_count[source]+1;
              expected_element:=case when abilities[source]='call-ember-spirit' then 'ember' else 'frost' end;
            else raise exception 'invalid PvE attack ability' using errcode='22023';
          end case;
        end if;
        if e ? 'elemental' then
          info:=e->'elemental';
          if jsonb_typeof(info) is distinct from 'object' or info-array['element','damage']<>'{}'::jsonb
            or e->'hit' is distinct from 'true'::jsonb or expected_element is null
            or info->>'element' is distinct from expected_element or not private.safe_integer(info->'damage')
            or (info->>'damage')::numeric>damage
            or (e->'pveAbility'->>'ability' in ('call-ember-spirit','call-frost-spirit') and info->'damage'<>e->'damage') then
            raise exception 'invalid PvE elemental component' using errcode='22023';
          end if;
        elsif expected_element is not null and e->'hit'='true'::jsonb then
          raise exception 'missing PvE elemental component' using errcode='22023';
        end if;
        if e ? 'protection' then
          info:=e->'protection'; source:=array_position(ids,info->>'sourceId');
          if jsonb_typeof(info) is distinct from 'object' or info-array['sourceId','ability','prevented']<>'{}'::jsonb
            or source is null or sides[source]<>sides[defender] or sides[source]<>0 or casts[source] is null
            or e->'hit' is distinct from 'true'::jsonb or not private.safe_integer(info->'prevented',1)
            or coalesce(info->>'ability','') not in ('stand-firm','shield-line','ward')
            or info->>'ability' is distinct from abilities[source]
            or (abilities[source]='stand-firm' and (source<>defender or elapsed-casts[source]>=2500))
            or (abilities[source]='shield-line' and e->'sweep' is distinct from 'true'::jsonb)
            or elapsed-casts[source]>=4000
            or (roles[attacker]='major' and damage+(info->>'prevented')::numeric>floor(maxima[defender]*0.3)) then
            raise exception 'invalid PvE protection' using errcode='22023';
          end if;
        end if;
        live_hp[defender]:=after_hp; last_defender:=defender;
        extension:=private.json_project(e,array['elemental','pveAbility','protection']);
      else raise exception 'invalid PvE event kind' using errcode='22023';
      end if;
      if e->>'kind'<>'attack' and e ?| array['pveAbility','elemental','protection'] then
        raise exception 'invalid PvE event extension' using errcode='22023';
      end if;
      base_events:=array_append(base_events,(e-array['elemental','pveAbility','protection'])
        ||jsonb_build_object('sequence',cardinality(base_events)));
      public_events:=array_append(public_events,extension);
    end if;
    last_kind:=e->>'kind'; event_index:=event_index+1; previous_ms:=elapsed;
  end loop;

  if value->'finalHp' is distinct from to_jsonb(live_hp) then raise exception 'invalid PvE final health' using errcode='22023'; end if;
  for i in 1..unit_count loop
    sides_hp[sides[i]+1]:=sides_hp[sides[i]+1]+live_hp[i];
    sides_max[sides[i]+1]:=sides_max[sides[i]+1]+maxima[i];
  end loop;
  winner:=case when party and value->'winnerSide' in ('0'::jsonb,'1'::jsonb) then (value->>'winnerSide')::integer+1
    when not party then array_position(ids,value->>'winnerId') end;
  if winner is null or sides_max[1]=0 or sides_max[2]=0 then raise exception 'invalid PvE winner' using errcode='22023'; end if;
  reason:=value->>'victoryReason';
  if (reason='defeat' and (sides_hp[winner]=0 or sides_hp[3-winner]<>0 or value->'tieBreakReason' is distinct from 'null'::jsonb))
    or (reason='health-fraction' and (sides_hp[3-winner]=0 or sides_hp[winner]*sides_max[3-winner]<=sides_hp[3-winner]*sides_max[winner]
      or value->'tieBreakReason' is distinct from 'null'::jsonb))
    or (reason='tie-break' and (sides_hp[1]*sides_max[2]<>sides_hp[2]*sides_max[1] or value->>'tieBreakReason' is distinct from
      (case when sides_hp[1]=0 then 'simultaneous-defeat' else 'equal-health-fraction' end))) then
    raise exception 'inconsistent PvE win reason' using errcode='22023';
  end if;

  begin
    projected:=(value-'pveVersion')||jsonb_build_object('events',base_events,'participants',(
      select jsonb_agg(p0.value-array['pveRole','elements'] order by p0.n)
      from jsonb_array_elements(value->'participants') with ordinality p0(value,n)));
    if party then projected:=private.safe_party_log(projected); else projected:=private.safe_battle_log(projected); end if;
  exception when raise_exception then raise exception 'invalid PvE battle fields' using errcode='22023';
  end;
  return projected||jsonb_build_object('pveVersion','pve-v1','participants',(
    select jsonb_agg(p0.value||extensions[p0.n] order by p0.n)
    from jsonb_array_elements(projected->'participants') with ordinality p0(value,n)), 'events',(
    select jsonb_agg(case when public_events[e0.n]->>'kind'='ability' then public_events[e0.n]
      else projected->'events'->(e0.base_index::integer-1)||public_events[e0.n]||jsonb_build_object('sequence',e0.n-1) end order by e0.n)
    from (select n,count(*) filter(where public_events[n]->>'kind' is distinct from 'ability') over(order by n) as base_index
      from generate_subscripts(public_events,1) u(n)) e0));
end $$;

create or replace function private.pve_dungeon_roles(seats jsonb) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select coalesce(jsonb_object_agg(seat->>'gladiatorId',seat->'pve'->'role'),'{}'::jsonb)
  from jsonb_array_elements(seats) seat where seat->>'kind'='human'
$$;

-- Fight one starts with the frozen roster. Subsequent fights keep exactly the survivors in seat order.
create or replace function private.pve_dungeon_roster_valid(log jsonb,seats jsonb,previous_log jsonb,fight integer,mode text) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare p jsonb; s jsonb; previous jsonb; seat_number integer; party_position integer:=0; remaining numeric;
  previous_seat integer:=-1; enemies_started boolean:=false;
  recovery double precision:=case when mode='challenge' then .175 else .20 end;
begin
  for p in select * from jsonb_array_elements(log->'participants') loop
    if p->>'side'='1' then
      if p->'gladiatorId' is distinct from 'null'::jsonb or p->>'role' is distinct from (case when fight=4 then 'major' else 'monster' end)
        or p->'initialHealth' is distinct from p->'maxHealth' then return false; end if;
      enemies_started:=true;
      continue;
    end if;
    if enemies_started or not private.safe_integer(p->'seat') or (p->>'seat')::numeric not between 0 and 2 then return false; end if;
    seat_number:=(p->>'seat')::integer; s:=seats->seat_number;
    if seat_number<=previous_seat or p->'seat' is distinct from s->'seat'
      or p->>'role' is distinct from (case s->>'kind' when 'human' then 'gladiator' else s->>'kind' end)
      or (s->>'kind' in ('human','bot') and (p->'gladiatorId' is distinct from s->'gladiatorId'
        or p->'id' is distinct from s->'gladiatorId' or p->'name' is distinct from s->'name'))
      or (s->>'kind'='hireling' and (p->>'id' is distinct from 'hired:'||seat_number or p->'gladiatorId' is distinct from 'null'::jsonb)) then
      return false;
    end if;
    if previous_log is null then
      if seat_number<>party_position or p->'initialHealth' is distinct from p->'maxHealth' then return false; end if;
    else
      select prior.val,(previous_log->'finalHp'->>(prior.n::integer-1))::numeric into previous,remaining
        from jsonb_array_elements(previous_log->'participants') with ordinality prior(val,n)
        where prior.val->>'side'='0' and prior.val->'id'=p->'id' and (previous_log->'finalHp'->>(prior.n::integer-1))::numeric>0;
      if not found or (previous-array['initialHealth']) is distinct from (p-array['initialHealth']) then return false; end if;
      if (p->>'initialHealth')::numeric<>least((p->>'maxHealth')::numeric,remaining+floor((p->>'maxHealth')::double precision*recovery)::numeric)
        then return false; end if;
    end if;
    previous_seat:=seat_number; party_position:=party_position+1;
  end loop;
  if previous_log is null then return party_position=jsonb_array_length(seats); end if;
  return party_position=(select count(*) from jsonb_array_elements(previous_log->'participants') with ordinality prior(val,n)
    where prior.val->>'side'='0' and (previous_log->'finalHp'->>(prior.n::integer-1))::numeric>0);
end $$;

-- Verify the private and reveal copies of each expedition fight and the carried HP before accepting a plan.
create or replace function private.pve_expedition_plan_valid(value jsonb,activity public.activities,recipe jsonb,rules text) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare encounters jsonb:=value->'encounters'; stages jsonb:=value->'stages'; encounter jsonb; stage jsonb; bridge jsonb;
  log jsonb; p jsonb; previous jsonb; frozen_roles jsonb; won boolean;
  encounter_count integer; index integer:=0; expected_ms bigint; duration numeric; drinks integer:=0;
  deep boolean:=activity.resolved_kind='deep'; fallen boolean;
  interval_ms bigint:=case when deep then 960000 else 1200000 end;
  expected_fights integer:=case when deep then 4 else 3 end;
  recovery double precision:=case when deep then .15 else .20 end;
begin
  if recipe->'pve'->>'version' is distinct from 'pve-v1' or not (recipe->'pve' ? 'role')
    or coalesce(rules,'') not in ('v3','v4') then return false; end if;
  frozen_roles:=jsonb_build_object(activity.gladiator_id::text,recipe->'pve'->'role');
  encounter_count:=jsonb_array_length(encounters);
  if jsonb_array_length(stages)<>2*encounter_count+2 then return false; end if;
  stage:=stages->0;
  if stage->>'id' is distinct from activity.id::text||':0' or stage->>'kind' is distinct from 'depart'
    or stage->'revealedAtMs' is distinct from to_jsonb(activity.starts_at_ms)
    or stage->'endsAtMs' is distinct from to_jsonb(activity.starts_at_ms+interval_ms) or stage ? 'battleLog' then return false; end if;
  for encounter in select * from jsonb_array_elements(encounters) loop
    index:=index+1; expected_ms:=activity.starts_at_ms+index*interval_ms;
    stage:=stages->(2*index-1); bridge:=stages->(2*index);
    if encounter->'index' is distinct from to_jsonb(index) or encounter->'dependsOn' is distinct from
      (case when index=1 then 'null'::jsonb else to_jsonb(index-1) end)
      or encounter->'revealOffsetMs' is distinct from to_jsonb(index*interval_ms)
      or jsonb_typeof(encounter->'success') is distinct from 'boolean'
      or stage->'battleLog' is distinct from encounter->'battleLog'
      or stage->>'kind' is distinct from 'encounter' or stage->>'id' is distinct from activity.id::text||':'||(2*index-1)
      or stage->'revealedAtMs' is distinct from to_jsonb(expected_ms) then return false; end if;
    log:=private.safe_pve_log(encounter->'battleLog',frozen_roles,false);
    p:=log->'participants'->0; duration:=(log->>'durationMs')::numeric;
    won:=log->>'winnerId'=activity.gladiator_id::text;
    fallen:=deep and log->'finalHp'->0='0'::jsonb;
    if log->>'battleId' is distinct from activity.id::text||':encounter:'||index or log->>'rulesVersion' is distinct from rules
      or p->>'id' is distinct from activity.gladiator_id::text
      or coalesce(log->'participants'->1->>'id','') !~ ('^creature:[a-z][a-z0-9-]*:'||index||'$')
      or log->'participants'->1->'gladiatorId' is distinct from 'null'::jsonb
      or log->'participants'->1->'initialHealth' is distinct from log->'participants'->1->'maxHealth'
      or encounter->'playerStartingHp' is distinct from p->'initialHealth'
      or (index<encounter_count and (not won or fallen)) or encounter->'success' is distinct from to_jsonb(won)
      or (index=encounter_count and (value->'success' is distinct from to_jsonb(won and index=expected_fights)
        or (won and not fallen and index<>expected_fights)))
      or stage->'endsAtMs' is distinct from to_jsonb(expected_ms+duration) then return false; end if;
    if previous is null then
      if p->'initialHealth' is distinct from p->'maxHealth' then return false; end if;
    elsif (p-'initialHealth') is distinct from ((previous->'participants'->0)-'initialHealth')
      or (p->>'initialHealth')::numeric<>least((p->>'maxHealth')::numeric,
        (previous->'finalHp'->>0)::numeric+floor((p->>'maxHealth')::double precision*recovery)::numeric) then return false; end if;
    if bridge->>'id' is distinct from activity.id::text||':'||(2*index)
      or bridge->>'kind' is distinct from (case when won and index=expected_fights then 'travel'
        when not won or fallen then 'return' else 'exploration' end)
      or bridge->'revealedAtMs' is distinct from stage->'endsAtMs' or bridge ? 'battleLog'
      or bridge->'endsAtMs' is distinct from to_jsonb((case when won and not fallen and index<expected_fights then expected_ms+interval_ms else activity.ends_at_ms end))
      then return false; end if;
    if exists(select 1 from jsonb_array_elements(log->'events') e where e->>'kind'='potion'
      and e->'belowPercent' is distinct from recipe->'healthPotion'->'belowPercent') then return false; end if;
    drinks:=drinks+(select count(*) from jsonb_array_elements(log->'events') e where e->>'kind'='potion');
    previous:=log;
  end loop;
  if drinks>coalesce((recipe->'healthPotion'->>'count')::integer,0) then return false; end if;
  stage:=stages->(2*encounter_count+1);
  return stage->>'id' is not distinct from activity.id::text||':'||(2*encounter_count+1)
    and stage->>'kind' is not distinct from 'return' and stage->'revealedAtMs' is not distinct from to_jsonb(activity.ends_at_ms)
    and stage->'endsAtMs' is not distinct from to_jsonb(activity.ends_at_ms) and not (stage ? 'battleLog');
exception when data_exception then return false;
end $$;

-- Called only with the established account guard held and a new settled-slot checkpoint.
create or replace function private.pve_award_role_xp(activity public.activities) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare entry private.activity_snapshots%rowtype; recipe jsonb; role jsonb; role_key text; entry_level numeric;
  plan jsonb; wins jsonb; destination text; minimum_level integer; maximum_level integer;
  earned integer; previous integer; credited integer; next_level integer;
begin
  select * into entry from private.activity_snapshots s where s.activity_id=activity.id;
  if not found or entry.rules_version not in ('v3','v4') or entry.snapshot ? 'botDirective'
    or entry.snapshot->>'gladiatorId' is distinct from activity.gladiator_id::text
    or entry.snapshot->>'activityId' is distinct from activity.id::text
    or entry.snapshot->'choice'->>'kind' is distinct from activity.resolved_kind
    or not private.safe_integer(entry.snapshot->'starting'->'level',3) then return null; end if;
  recipe:=entry.snapshot->'pve'; role:=recipe->'role'; role_key:=role->>'id';
  if recipe->>'version' is distinct from 'pve-v1' or not coalesce(private.pve_valid_role(role),false) then return null; end if;
  entry_level:=(entry.snapshot->'starting'->>'level')::numeric;

  if activity.resolved_kind in ('expedition','deep') then
    if activity.resolved_kind='deep' then
      if entry.rules_version<>'v4' or entry.snapshot->'choice'->'depth' not in ('15','20','25','30') then return null; end if;
      minimum_level:=(entry.snapshot->'choice'->>'depth')::integer;
      destination:='deep-'||minimum_level;
    else
      destination:=entry.snapshot->'choice'->>'expeditionId';
      minimum_level:=private.pve30_expedition_level(destination,entry.rules_version);
    end if;
    select p.plan into plan from private.expedition_plans p where p.activity_id=activity.id;
    if destination is null or minimum_level is null or entry_level<minimum_level
      or plan->>'activityId' is distinct from activity.id::text or plan->>'rulesVersion' is distinct from entry.rules_version
      or plan->>'expeditionId' is distinct from destination then return null; end if;
    if (destination='woodland' and entry_level>8) or (destination='outpost' and entry_level>12) then
      return jsonb_build_object('tooEasy',true);
    end if;
    select count(*) into earned from jsonb_array_elements(plan->'stages') s
      where s->>'kind'='encounter' and s->'battleLog'->>'pveVersion'='pve-v1'
        and s->'battleLog'->>'winnerId'=activity.gladiator_id::text;
  elsif activity.resolved_kind='dungeon' then
    select d.plan,r.dungeon_id into plan,destination
      from private.dungeon_run_members m join private.dungeon_results d on d.run_id=m.run_id
      join private.dungeon_runs r on r.run_id=m.run_id join private.jobs j on j.id=d.simulation_job_id
      where m.activity_id=activity.id and r.slot_index=activity.slot_index and j.input->>'pveVersion'='pve-v1';
    if not found or plan->>'rulesVersion' is distinct from entry.rules_version
      or destination is distinct from entry.snapshot->'choice'->>'dungeonId' then return null; end if;
    minimum_level:=private.pve30_dungeon_level(destination,entry.rules_version);
    if minimum_level is null or entry_level<minimum_level then return null; end if;
    maximum_level:=case destination when 'wolf-den' then 8 when 'raider-stronghold' then 12
      when 'siltgate-cistern' then 21 when 'ashvault-foundry' then 26 when 'skychain-bastion' then 30 end;
    if entry_level>maximum_level then return jsonb_build_object('tooEasy',true); end if;
    select o->'won' into wins from jsonb_array_elements(plan->'outcomes') o where o->>'activityId'=activity.id::text
      and o->>'gladiatorId'=activity.gladiator_id::text;
    select coalesce(sum(case when w='4'::jsonb then 4 else 2 end),0) into earned from jsonb_array_elements(wins) w;
  end if;
  if coalesce(earned,0)=0 then return null; end if;

  select progress.xp into previous from private.pve_role_progress progress
    where progress.gladiator_id=activity.gladiator_id and progress.role_id=role_key for update;
  previous:=coalesce(previous,0); credited:=least(10,earned,100-previous);
  if credited<=0 then return null; end if;
  insert into private.pve_role_progress(gladiator_id,role_id,xp) values(activity.gladiator_id,role_key,previous+credited)
    on conflict(gladiator_id,role_id) do update set xp=excluded.xp;
  next_level:=private.pve_role_level(previous+credited);
  return jsonb_build_object('roleId',role_key,'amount',credited,'level',next_level,
    'leveledUp',next_level>private.pve_role_level(previous));
end $$;

revoke all on function private.pve_log_has_extension(jsonb),private.safe_pve_log(jsonb,jsonb,boolean),private.pve_dungeon_roles(jsonb),
  private.pve_dungeon_roster_valid(jsonb,jsonb,jsonb,integer,text),private.pve_expedition_plan_valid(jsonb,public.activities,jsonb,text),
  private.pve_award_role_xp(public.activities) from public,anon,authenticated;
grant execute on function private.pve_log_has_extension(jsonb),private.safe_pve_log(jsonb,jsonb,boolean),private.pve_dungeon_roles(jsonb),
  private.pve_dungeon_roster_valid(jsonb,jsonb,jsonb,integer,text),private.pve_expedition_plan_valid(jsonb,public.activities,jsonb,text),
  private.pve_award_role_xp(public.activities) to service_role;

-- BEGIN SQL46 RESTATEMENTS
-- SQL43: stamp the feature while opening a boundary.
create or replace function public.advance_boundary(target_slot bigint,coordinator_token uuid) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c private.coordinator%rowtype; b private.boundaries%rowtype; now_ms bigint; wait text; rules text;
begin
  if target_slot is null or coordinator_token is null or target_slot<1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into c from private.coordinator where singleton for update;
  now_ms:=private.planning_now_ms();
  if c.lease_token is distinct from coordinator_token or c.lease_until_ms<=now_ms then return jsonb_build_object('ok',false,'code','conflict'); end if;
  -- Never ahead of database time, never out of chronological order.
  if target_slot>now_ms/4800000 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if c.published_slot is not null and target_slot<=c.published_slot then
    return jsonb_build_object('ok',true,'slotIndex',target_slot,'phase',9,'status','complete','replayed',true);
  end if;
  if c.published_slot is not null and target_slot<>c.published_slot+1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if c.published_slot is null then update private.coordinator set published_slot=target_slot-1,updated_at_ms=now_ms where singleton; end if;
  -- A job whose final lease expired without a further claim must reach operator state before the barriers look.
  perform private.sweep_exhausted_leases(now_ms);
  rules:=private.active_rules_version();
  insert into private.boundaries(slot_index,cutoff_ms,rules_version,opened_at_ms,updated_at_ms,dungeon_targeting_version,pve_version)
    values(target_slot,target_slot*4800000,rules,now_ms,now_ms,
      case when rules in ('v3','v4') and target_slot>=c.dungeon_targeting_from_slot then 1 end,
      case when rules in ('v3','v4') and target_slot>=c.pve_roles_from_slot then 'pve-v1' end) on conflict do nothing;
  select * into b from private.boundaries where slot_index=target_slot for update;
  while b.phase<9 loop
    if exists(select 1 from private.boundary_work w where w.slot_index=target_slot and w.phase=b.phase and w.status='pending') then wait:='extension';
    elsif b.phase=1 then wait:=private.boundary_settle_previous(target_slot);
    elsif b.phase=2 then wait:=private.boundary_close_season(target_slot);
    elsif b.phase=3 then wait:=private.boundary_apply_changes(target_slot);
    elsif b.phase=4 then wait:=private.boundary_recompute(target_slot);
    elsif b.phase=5 then wait:=private.boundary_snapshot(target_slot);
    elsif b.phase=6 then wait:=private.boundary_check_stamina(target_slot);
    elsif b.phase=7 then wait:=private.boundary_pair(target_slot);
    else wait:=private.boundary_start(target_slot);
    end if;
    if wait is not null then
      update private.boundaries set status='waiting',wait_reason=wait,last_error=null,updated_at_ms=now_ms where slot_index=target_slot;
      return jsonb_build_object('ok',true,'slotIndex',target_slot,'phase',b.phase,'status','waiting','wait',wait);
    end if;
    b.phase:=b.phase+1;
    update private.boundaries set phase=b.phase,status=case when b.phase=9 then 'complete' else 'running' end,wait_reason=null,last_error=null,
      updated_at_ms=now_ms,completed_at_ms=case when b.phase=9 then now_ms end where slot_index=target_slot;
  end loop;
  update private.coordinator set published_slot=target_slot,updated_at_ms=now_ms where singleton;
  return jsonb_build_object('ok',true,'slotIndex',target_slot,'phase',9,'status','complete');
end $$;

-- SQL43: freeze the PvE choice after the accepted dated party, keeping the prepared worn build and prices.
create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer; selected_party uuid; party_leader boolean; party_dungeon text; party_mode text; booked private.deep_bookings%rowtype;
begin
  select * into b from private.boundaries where slot_index=target;
  -- A multi-slot coordinator transaction can already hold an account guard from an earlier phase.
  -- Try the slot without waiting. The existing phase barrier retries the freeze on contention.
  if target%3=1 and private.rules_at_least_v2(b.rules_version)
    and not private.lock_dungeon_party_slot(target,false) then return 'extension'; end if;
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
    selected_party:=null;
    booked:=null;
    if bot_directive is null then
      -- Historical authority: latest revision effective by this slot, never the mutable latest-plan row.
      select r.version,r.choice into schedule_version,choice from public.schedule_revisions r where r.gladiator_id=m.gladiator_id
        and r.phase=private.slot_phase(target) and r.effective_slot_index<=target order by r.effective_slot_index desc,r.version desc limit 1;
    else
      -- Bot Arena intent resolves with the same affordability check, outside the human pairing pool.
      schedule_version:=1;
      choice:=jsonb_build_object('kind',case when bot_directive in ('on-call','training') then 'training'
        when bot_directive='arena' then 'arena' else 'rest' end);
    end if;
    if schedule_version is null or prep is null then raise exception 'missing boundary input'; end if;
    if target%3=1 and bot_directive is null and private.rules_at_least_v2(b.rules_version) then
      select p.id,p.leader_gladiator_id=m.gladiator_id,p.dungeon_id,p.dungeon_mode into selected_party,party_leader,party_dungeon,party_mode
      from private.dungeon_party_members consent join private.dungeon_parties p on p.id=consent.party_id
      where consent.slot_index=target and consent.gladiator_id=m.gladiator_id and consent.owner_id=m.owner_id
        and consent.status='accepted' and consent.accepted_at_ms<b.cutoff_ms and p.status='open';
      if found then
        choice:=jsonb_build_object('kind','dungeon','dungeonId',party_dungeon)
          ||case when b.rules_version='v4' then jsonb_build_object('dungeonMode',party_mode) else '{}'::jsonb end;
      elsif b.rules_version='v4' then
        select d.* into booked from private.deep_bookings d where d.owner_id=m.owner_id
          and d.gladiator_id=m.gladiator_id and d.slot_index=target and d.status='planned' and d.created_at_ms<b.cutoff_ms;
        if found then choice:=jsonb_build_object('kind','deep','depth',booked.depth); end if;
      end if;
    end if;
    -- SQL34 B3: the build's health-potion share and the units held, frozen at the cutoff (v3 only, never a bot's).
    potion:=case when bot_directive is null then private.frozen_health_potion(m.gladiator_id,b.rules_version) end;
    -- Task 9b: the fights can drink at most the requested kind's most (an Arena choice on a tournament evening, opted in at the cutoff,
    -- may enter a bracket); the frozen count is min(held, that most), the units set aside below, and a most of 0 freezes nothing.
    if potion is not null then
      most:=case when choice->>'kind'='arena' and private.economy_tournament_slot(target) and g.tournament_opt_in
        then greatest(private.health_potion_most('arena',null),private.health_potion_most('tournament',null))
        else private.health_potion_most(choice->>'kind',null) end;
      potion:=case when most>0 then jsonb_set(potion,'{count}',to_jsonb(least((potion->>'count')::bigint,most))) end;
    end if;
    insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,schedule_version,status)
      values(m.gladiator_id,target,target*4800000,(target+1)*4800000,choice,schedule_version,'preparing') returning id into activity;
    insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version) values(activity,jsonb_build_object(
      'activityId',activity,'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'cutoffMs',b.cutoff_ms,
      'choice',choice,'scheduleVersion',schedule_version,'build',(prep->'snapshot')-'targetPriority','derived',prep->'derived','costs',prep->'costs',
      'trainingPoints',prep->'trainingPoints','starting',jsonb_build_object(
        'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'level',g.level,'xp',g.xp,
        'earnedPoints',g.earned_points,'unspentPoints',g.unspent_points,'league',g.league,'rating',g.rating,
        'peakStrength',g.peak_strength,'tournamentOptIn',g.tournament_opt_in))
      ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
      ||case when b.rules_version='v4' then jsonb_build_object('progressionPolicy','pve30',
        'contentCatalogVersion','v2') else '{}'::jsonb end
      ||case when booked.id is not null then jsonb_build_object('deepBookingId',booked.id,'deepWeekStartMs',booked.week_start_ms) else '{}'::jsonb end
      ||case when selected_party is not null then jsonb_build_object('dungeonPartyId',selected_party,
        'dungeonPartyLeader',party_leader) else '{}'::jsonb end
      ||case when bot_directive is not null then jsonb_build_object('botDirective',bot_directive) else '{}'::jsonb end
      ||case when bot_directive='arena' then jsonb_build_object('botArena',jsonb_build_object('name',g.name,
        'snapshot',prep->'arenaFighter','strengthCents',(prep->>'arenaStrength')::numeric*100)) else '{}'::jsonb end
      ||case when potion is not null then jsonb_build_object('healthPotion',potion) else '{}'::jsonb end
      ||case when b.pve_version='pve-v1' and bot_directive is null and choice->>'kind' in ('expedition','dungeon','deep')
        then jsonb_build_object('pve',private.pve_snapshot(m.gladiator_id,target,g.level::integer,prep->'snapshot',b.rules_version)) else '{}'::jsonb end
       ||case when b.dungeon_targeting_version=1 and bot_directive is null and choice->>'kind'='dungeon' then
         jsonb_build_object('dungeonTargetingVersion',1,'targetPriority',coalesce(prep->'snapshot'->'targetPriority','"lowest-health"'::jsonb))
         else '{}'::jsonb end,
      encode(extensions.gen_random_bytes(32),'hex'),b.rules_version);
    -- Task 9b: the frozen units are set aside for the fights until the activity ends (one row per activity).
    if potion is not null then
      insert into public.potion_set_asides(activity_id,gladiator_id,units) values(activity,m.gladiator_id,(potion->>'count')::integer)
        on conflict (activity_id) do nothing;
    end if;
  end loop;
  return null;
end $$;

-- SQL43: construct grouped dungeon recipes from the accepted human activity snapshots.
create or replace function private.prepare_activity_jobs(activity uuid) returns void language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; s private.activity_snapshots%rowtype; simulation uuid; terminal uuid; reveal uuid;
  seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; entry private.tournament_entries%rowtype;
  t private.tournaments%rowtype; bout private.tournament_bouts%rowtype; first_reveal integer;
  run private.dungeon_runs%rowtype; anchor record; most integer;
begin
  select * into a from public.activities where id=activity;
  select * into s from private.activity_snapshots where activity_id=activity;
  if a.resolved_kind not in ('training','rest','expedition','arena','tournament','dungeon','deep') then raise exception 'unsupported activity executor'; end if;
  -- SQL34 B3 (Task 9b): its kind (and a bracket's rounds) now known, the activity keeps set aside only what its fights may drink, and
  -- nothing when they drink none (a fallback to Rest). Its player cannot act in between: its commands answer processing until the slot
  -- starts.
  most:=private.health_potion_most(a.resolved_kind,(select bracket.rounds from private.tournament_entries bracket_entry
    join private.tournaments bracket on bracket.id=bracket_entry.tournament_id where bracket_entry.activity_id=a.id));
  if most=0 then delete from public.potion_set_asides set_aside where set_aside.activity_id=a.id;
  else update public.potion_set_asides set_aside set units=most where set_aside.activity_id=a.id and set_aside.units>most; end if;
  insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
    values('settlement','settlement:'||a.id,a.slot_index,a.gladiator_id,a.id,
      jsonb_build_object('activityId',a.id,'gladiatorId',a.gladiator_id,'slotIndex',a.slot_index,'resolvedKind',a.resolved_kind,'endsAtMs',a.ends_at_ms),
      s.seed,s.rules_version,a.ends_at_ms) on conflict(dedupe_key) do nothing;
  select id into terminal from private.jobs where dedupe_key='settlement:'||a.id;
  if a.resolved_kind in ('expedition','deep') then
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('simulation','expedition:'||a.id,a.slot_index,a.gladiator_id,a.id,s.snapshot,s.seed,s.rules_version,a.starts_at_ms)
      on conflict(dedupe_key) do nothing;
    select id into simulation from private.jobs where dedupe_key='expedition:'||a.id;
    insert into private.job_dependencies values(terminal,simulation) on conflict do nothing;
  elsif a.resolved_kind='dungeon' then
    if s.snapshot->>'botDirective'='on-call' then
      select r.* into run from private.dungeon_runs r where r.slot_index=a.slot_index
        and r.assignment->'seats' @> jsonb_build_array(jsonb_build_object('kind','bot','activityId',a.id));
    else
      select r.* into run from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
        where m.activity_id=a.id and r.slot_index=a.slot_index;
    end if;
    if not found then raise exception 'ungrouped dungeon entrant'; end if;
    select anchor_activity.id,anchor_activity.gladiator_id,anchor_activity.starts_at_ms,f.rules_version into anchor
      from private.dungeon_run_members m join public.activities anchor_activity on anchor_activity.id=m.activity_id
      join private.activity_snapshots f on f.activity_id=anchor_activity.id
      where m.run_id=run.run_id and m.seat=0 and anchor_activity.slot_index=run.slot_index and anchor_activity.resolved_kind='dungeon';
    if not found then raise exception 'missing dungeon run anchor'; end if;
    -- Any member may be visited first. Phase 8 already holds every member's account lock before this shared FK insert.
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('simulation','dungeon:'||run.run_id,run.slot_index,anchor.gladiator_id,anchor.id,
        private.pve_dungeon_simulation_input(run,anchor.starts_at_ms,anchor.rules_version),
        run.seed,anchor.rules_version,anchor.starts_at_ms) on conflict(dedupe_key) do nothing;
    select id into simulation from private.jobs where dedupe_key='dungeon:'||run.run_id;
    insert into private.job_dependencies values(terminal,simulation) on conflict do nothing;
  elsif a.resolved_kind='arena' then
    -- Bot Arena attendance has only its private terminal. Any opponent and reveal belong to the human's bout.
    if s.snapshot->>'botDirective'='arena' then return; end if;
    -- SQL35 section 3: the activity has a side in each of its bouts (one in v1 and v2, three in a v3 evening), visited in round order.
    -- Each bout gets its own simulation, shared with its other side's activity; a v3 bout's input also names its round, and the worker
    -- allows a human side a drink in round r while its frozen count is at least r (batch-2 ruling R2).
    if not exists(select 1 from private.arena_assignment_sides own_seat where own_seat.activity_id=a.id) then
      raise exception 'unpaired arena entrant';
    end if;
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=a.id order by own_bout.round,own_seat.battle_id loop
      select * into x from private.arena_assignments where battle_id=seat.battle_id;
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('simulation','arena:'||x.battle_id,x.slot_index,(x.assignment->'sides'->0->>'gladiatorId')::uuid,
          (x.assignment->'sides'->0->>'activityId')::uuid,
          jsonb_build_object('kind','arena','battleId',x.battle_id,'slotIndex',x.slot_index,'rulesVersion',s.rules_version,
            'startsAtMs',a.starts_at_ms,'revealAtMs',a.starts_at_ms+3600000,
            -- SQL34 B3: each human side carries its activity snapshot's frozen healthPotion, the key only when there is one.
            'assignment',jsonb_set(x.assignment,'{sides}',(select coalesce(jsonb_agg((potion_seat.value-'healthPotion')||case when jsonb_typeof(potion_snapshot.snapshot->'healthPotion')='object'
              then jsonb_build_object('healthPotion',potion_snapshot.snapshot->'healthPotion') else '{}'::jsonb end order by potion_seat.n),'[]'::jsonb)
              from jsonb_array_elements(x.assignment->'sides') with ordinality potion_seat(value,n)
              left join private.activity_snapshots potion_snapshot on potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid)),
            'names',(select jsonb_agg(g.name order by e.ordinality) from jsonb_array_elements(x.assignment->'sides') with ordinality e(value,ordinality)
              join public.gladiators g on g.id=(e.value->>'gladiatorId')::uuid))
            ||case when s.rules_version in ('v3','v4') then jsonb_build_object('round',x.round) else '{}'::jsonb end,
          x.seed,s.rules_version,a.starts_at_ms)
        on conflict(dedupe_key) do nothing;
    end loop;
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('reveal','arena-reveal:'||a.id,a.slot_index,a.gladiator_id,a.id,jsonb_build_object('activityId',a.id,'ordinal',1),
        s.seed,s.rules_version,a.starts_at_ms+3600000) on conflict(dedupe_key) do nothing;
    select id into reveal from private.jobs where dedupe_key='arena-reveal:'||a.id;
    -- The reveal and the settlement wait for every bout of the activity, and the settlement for the reveal.
    insert into private.job_dependencies(job_id,prerequisite_id)
      select waiting.id,bout_simulation.id from private.arena_assignment_sides own_seat
        join private.jobs bout_simulation on bout_simulation.dedupe_key='arena:'||own_seat.battle_id
        cross join (values(reveal),(terminal)) waiting(id)
      where own_seat.activity_id=a.id
      union all select terminal,reveal
      on conflict do nothing;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,0,a.starts_at_ms,jsonb_build_object(
      'id',a.id::text||':0','kind','staging','revealedAtMs',a.starts_at_ms,'startedAtMs',a.starts_at_ms,'endsAtMs',a.starts_at_ms+3600000,
      'label','Warming up')) on conflict(activity_id,ordinal) do nothing;
  elsif a.resolved_kind='tournament' then
    select * into entry from private.tournament_entries where activity_id=a.id;
    if not found then raise exception 'unbracketed tournament entrant'; end if;
    select * into t from private.tournaments where id=entry.tournament_id;
    if entry.rank=1 then
      for bout in select * from private.tournament_bouts where tournament_id=t.id and not bye order by round,position loop
        insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
          values('simulation','tournament-bout:'||bout.id,t.slot_index,a.gladiator_id,a.id,
            jsonb_build_object('kind','tournament-bout','tournamentId',t.id,'boutId',bout.id),bout.seed,t.rules_version,t.starts_at_ms)
          on conflict(dedupe_key) do nothing;
        insert into private.job_dependencies(job_id,prerequisite_id)
          select child.id,parent.id from private.jobs child
          join jsonb_array_elements_text(bout.parent_bout_ids) pid(value) on true
          join private.jobs parent on parent.dedupe_key='tournament-bout:'||pid.value
          where child.dedupe_key='tournament-bout:'||bout.id
          on conflict do nothing;
        -- Exception 4: the bout's one reveal, due at its stored reveal time, after its bout and its fought parents' reveals.
        insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
          values('reveal','tournament-reveal:'||bout.id,t.slot_index,a.gladiator_id,a.id,
            jsonb_build_object('kind','tournament-reveal','tournamentId',t.id,'boutId',bout.id),s.seed,t.rules_version,bout.reveal_at_ms)
          on conflict(dedupe_key) do nothing;
        insert into private.job_dependencies(job_id,prerequisite_id)
          select r.id,p.id from private.jobs r join private.jobs p on p.dedupe_key='tournament-bout:'||bout.id
          where r.dedupe_key='tournament-reveal:'||bout.id
          union all
          select r.id,p.id from private.jobs r
          join jsonb_array_elements_text(bout.parent_bout_ids) pid(value) on true
          join private.jobs p on p.dedupe_key='tournament-reveal:'||pid.value
          where r.dedupe_key='tournament-reveal:'||bout.id
          on conflict do nothing;
      end loop;
    end if;
    -- Exception 5: this entrant's settlement (and, from rank 1, every entrant's settlement created so far) waits for the
    -- final's bout and its reveal.
    insert into private.job_dependencies(job_id,prerequisite_id)
      select st.id,f.id from private.tournament_entries te join private.jobs st on st.dedupe_key='settlement:'||te.activity_id
      join private.jobs f on f.dedupe_key in ('tournament-bout:'||t.id||':'||t.rounds||':0','tournament-reveal:'||t.id||':'||t.rounds||':0')
      where te.tournament_id=t.id and (entry.rank=1 or te.activity_id=a.id)
      on conflict do nothing;
    -- Staging from the start until the reveal of the entrant's first fought bout: round one, or round two after a bye.
    first_reveal:=case when exists(select 1 from private.tournament_bouts o where o.tournament_id=t.id and o.round=1 and o.bye
      and o.result->>'winnerId'=a.gladiator_id::text) then 1 else 0 end;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,0,a.starts_at_ms,jsonb_build_object(
      'id',a.id::text||':0','kind','staging','revealedAtMs',a.starts_at_ms,'startedAtMs',a.starts_at_ms,
      'endsAtMs',(t.reveal_at_ms->>first_reveal)::bigint,'label','Tournament staging')) on conflict(activity_id,ordinal) do nothing;
  end if;
end $$;

-- SQL42: retain party mode and show bounded role previews and frozen departure roles.
create or replace function public.dungeon_parties_read(actor_id uuid,target_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  now_ms bigint:=private.planning_now_ms();
  next_slot bigint:=private.schedule_effective_slot('afternoon',now_ms);
  current_slot bigint:=now_ms/4800000; actor_gladiator uuid;
  party jsonb; invites jsonb; candidates jsonb; departure jsonb; role_preview boolean;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not private.rules_at_least_v2(private.active_rules_version()) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  role_preview:=private.active_rules_version() in ('v3','v4') and exists(
    select 1 from private.coordinator c where c.singleton and next_slot>=c.pve_roles_from_slot);
  select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'partyId',p.id,'dungeonId',p.dungeon_id,
    'slotIndex',p.slot_index,'version',p.version,'inviterName',leader.name,'createdAtMs',m.invited_at_ms)
    order by m.invited_at_ms desc,m.id desc),'[]'::jsonb)
    into invites
  from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
    join public.gladiators leader on leader.id=p.leader_gladiator_id
  where m.owner_id=actor_id and m.gladiator_id=actor_gladiator and m.slot_index=next_slot
    and m.status='pending' and p.status='open' and (target_id is null or m.id=target_id)
    and private.friends_are_accepted(actor_id,p.leader_owner_id);
  if private.active_rules_version()='v4' then
    select coalesce(jsonb_agg(i.value||jsonb_build_object('dungeonMode',p.dungeon_mode) order by i.n),'[]'::jsonb)
      into invites from jsonb_array_elements(invites) with ordinality i(value,n)
      join private.dungeon_parties p on p.id=(i.value->>'partyId')::uuid;
  end if;
  if target_id is not null then
    if jsonb_array_length(invites)=0 then return jsonb_build_object('ok',false,'code','expired'); end if;
    return jsonb_build_object('ok',true,'value',jsonb_build_object(
      'slotIndex',next_slot,'party',null,'invites',invites,'friends','[]'::jsonb,'departure',null));
  end if;

  select jsonb_build_object('id',p.id,'dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'version',p.version,'members',(
    select jsonb_agg(jsonb_build_object('inviteId',m.id,'gladiatorId',m.gladiator_id,'name',peer.name,
      'status',case when m.gladiator_id=p.leader_gladiator_id then 'leader' else m.status end)
      ||case when role_preview and m.status='accepted' then jsonb_build_object('pveRole',nullif(private.json_project(
        private.pve_role_for_choice(m.gladiator_id,private.pve_choice_for_slot(m.gladiator_id,p.slot_index)),array['id','level']),'{}'::jsonb))
        else '{}'::jsonb end order by (m.gladiator_id=p.leader_gladiator_id) desc,m.invited_at_ms,m.id)
    from private.dungeon_party_members m join public.gladiators peer on peer.id=m.gladiator_id
    where m.party_id=p.id and m.status in ('pending','accepted')
      and not private.friend_pair_blocked(actor_id,m.owner_id)))
    into party
  from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
  where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=next_slot
    and mine.status='accepted' and p.status='open' and not private.friend_pair_blocked(actor_id,p.leader_owner_id);

  if private.active_rules_version()='v4' and party is not null then
    party:=party||(select jsonb_build_object('dungeonMode',p.dungeon_mode) from private.dungeon_parties p where p.id=(party->>'id')::uuid);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',peer.id,'name',peer.name,'level',peer.level)
    order by lower(peer.name),peer.id),'[]'::jsonb) into candidates
  from private.friend_links f join public.gladiators peer
    on peer.owner_id=(case when f.owner_low=actor_id then f.owner_high else f.owner_low end)
  where actor_id in (f.owner_low,f.owner_high) and f.accepted_at is not null
    and private.friend_eligible(peer.id) and not private.friend_pair_blocked(actor_id,peer.owner_id);

  select jsonb_build_object('dungeonId',p.dungeon_id,'slotIndex',p.slot_index,
    'activityId',case when a.status in ('active','completed') and run_member.activity_id is not null then a.id end,
    'status',case
      when a.status in ('active','completed') and run_member.activity_id is not null then
        case when exists(select 1 from jsonb_array_elements(j.input->'pinnedParties'->'groups') pin
          where (pin.value->'activityIds') ? a.id::text) then 'entering' else 'regrouped' end
      when a.status in ('active','completed') or b.status='complete' then 'rest'
      else 'preparing' end)
    ||case when b.status='complete' and a.status in ('active','completed') and run_member.activity_id is not null
      and b.pve_version='pve-v1' then jsonb_build_object('members',(
        select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',entry.value->'gladiatorId','name',entry.value->'name',
          'pveRole',nullif(private.json_project(nullif(frozen.snapshot->'pve'->'role','null'::jsonb),array['id','level']),'{}'::jsonb))
          order by entry.n),'[]'::jsonb)
        from jsonb_array_elements(run.assignment->'seats') with ordinality entry(value,n)
        join private.activity_snapshots frozen on frozen.activity_id=(entry.value->>'activityId')::uuid
        join public.gladiators peer on peer.id=(entry.value->>'gladiatorId')::uuid
        where entry.value->>'kind'='human' and not private.friend_pair_blocked(actor_id,peer.owner_id))) else '{}'::jsonb end
    into departure
  from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
    left join private.boundaries b on b.slot_index=p.slot_index
    left join public.activities a on a.slot_index=p.slot_index and a.gladiator_id=actor_gladiator
    left join private.dungeon_run_members run_member on run_member.activity_id=a.id
    left join private.dungeon_runs run on run.run_id=run_member.run_id
    left join private.jobs j on j.id=run.grouping_job_id
  where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=current_slot
    and mine.status='accepted' and p.status='open';

  if departure is null and party is null then
    select jsonb_build_object('dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'activityId',null,'status','cancelled')
      into departure
    from private.dungeon_party_members mine join private.dungeon_parties p on p.id=mine.party_id
    where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.slot_index=next_slot
      and mine.status='cancelled' and mine.accepted_at_ms is not null and p.status='cancelled'
    order by p.cancelled_at_ms desc,p.id limit 1;
  end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object(
    'slotIndex',next_slot,'party',party,'invites',invites,'friends',candidates,'departure',departure)
    ||case when role_preview then jsonb_build_object('ownPveRole',nullif(private.json_project(
      private.pve_role_for_choice(actor_gladiator,private.pve_choice_for_slot(actor_gladiator,next_slot)),array['id','level']),'{}'::jsonb))
      else '{}'::jsonb end);
end $$;

-- SQL44: count role saves in the shared daily action cap alongside Deep, Homes and season commands.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-home-invitations','set-looks','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;

-- SQL42: reject role extensions on the base duel DTO.
create or replace function private.safe_battle_log(value jsonb) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; participants jsonb:='[]'::jsonb; events jsonb:='[]'::jsonb; p jsonb; e jsonb; k text; projected jsonb;
  ids text[]:='{}'::text[]; maxima numeric[]:='{}'::numeric[]; drinkers text[]:='{}'::text[]; drinker integer; v3 boolean;
begin
  if private.pve_log_has_extension(value) then raise exception 'PvE extension in legacy battle log' using errcode='22023'; end if;
  if jsonb_typeof(value) is distinct from 'object' or jsonb_typeof(value->'participants') is distinct from 'array'
    or jsonb_typeof(value->'events') is distinct from 'array' or jsonb_typeof(value->'finalHp') is distinct from 'array'
    then raise exception 'invalid battle log'; end if;
  if jsonb_array_length(value->'participants')<>2 or jsonb_array_length(value->'finalHp')<>2
    or not private.safe_integer(value->'durationMs') or not private.safe_integer(value->'finalHp'->0) or not private.safe_integer(value->'finalHp'->1)
    then raise exception 'invalid battle log'; end if;
  foreach k in array array['battleId','rulesVersion','winnerId','victoryReason'] loop
    if jsonb_typeof(value->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
  end loop;
  if value->>'victoryReason' not in ('defeat','health-fraction','tie-break')
    or value->'tieBreakReason' is null or value->'tieBreakReason' not in ('null'::jsonb,'"simultaneous-defeat"'::jsonb,'"equal-health-fraction"'::jsonb) then raise exception 'invalid battle log'; end if;
  v3:=value->>'rulesVersion' in ('v3','v4');
  for p in select * from jsonb_array_elements(value->'participants') loop
    foreach k in array array['id','name','stance'] loop
      if jsonb_typeof(p->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
    end loop;
    if p->>'stance' not in ('balanced','offensive','defensive') or p->'classId' is null
      or p->'classId' not in ('null'::jsonb,'"berserker"'::jsonb,'"guardian"'::jsonb,'"duelist"'::jsonb)
      or p->'gladiatorId' is null or jsonb_typeof(p->'gladiatorId') not in ('null','string')
      or jsonb_typeof(p->'attributes') is distinct from 'object' or jsonb_typeof(p->'equipmentSilhouettes') is distinct from 'array'
      then raise exception 'invalid battle log'; end if;
    foreach k in array array['maxHealth','initialHealth','attackIntervalMs','efficiencyBasisPoints'] loop
      if not private.safe_integer(p->k,1) then raise exception 'invalid battle log'; end if;
    end loop;
    foreach k in array array['armor','weaponDamage'] loop
      if jsonb_typeof(p->k) is distinct from 'number' then raise exception 'invalid battle log'; end if;
    end loop;
    -- SQL35 section 2: a v3 participant's Arena aim, a JSON number from 0 to 0.05 (fractional, so never in the positive-integer
    -- whitelist above); a v1 or v2 participant never has the key.
    if v3 then
      if jsonb_typeof(p->'arenaHitBonus') is distinct from 'number' then raise exception 'invalid battle log'; end if;
      if (p->>'arenaHitBonus')::numeric not between 0 and 0.05 then raise exception 'invalid battle log'; end if;
    elsif p ? 'arenaHitBonus' then raise exception 'invalid battle log';
    end if;
    foreach k in array array['strength','agility','vitality','endurance','precision'] loop
      if jsonb_typeof(p->'attributes'->k) is distinct from 'number' then raise exception 'invalid battle log'; end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(p->'equipmentSilhouettes') s where jsonb_typeof(s)<>'string') then raise exception 'invalid battle log'; end if;
    -- SQL34 B3: each participant's id and maximum health, for its potion event.
    ids:=array_append(ids,p->>'id'); maxima:=array_append(maxima,(p->>'maxHealth')::numeric);
    projected:=private.json_project(p,array['id','gladiatorId','name','classId','stance','maxHealth','initialHealth','armor','weaponDamage','attackIntervalMs','efficiencyBasisPoints','equipmentSilhouettes']
      ||case when v3 then array['arenaHitBonus'] else '{}'::text[] end);
    participants:=participants||jsonb_build_array(projected||jsonb_build_object('attributes',private.json_project(p->'attributes',array['strength','agility','vitality','endurance','precision'])));
  end loop;
  for e in select * from jsonb_array_elements(value->'events') loop
    if not private.safe_integer(e->'sequence') or not private.safe_integer(e->'elapsedMs') then raise exception 'invalid battle log'; end if;
    if e->>'kind'='attack' then
      foreach k in array array['attackerId','defenderId'] loop
        if jsonb_typeof(e->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
      end loop;
      foreach k in array array['hit','critical','defend','evade'] loop
        if jsonb_typeof(e->k) is distinct from 'boolean' then raise exception 'invalid battle log'; end if;
      end loop;
      foreach k in array array['damage','healthBefore','healthAfter'] loop
        if not private.safe_integer(e->k) then raise exception 'invalid battle log'; end if;
      end loop;
      projected:=private.json_project(e,array['kind','sequence','elapsedMs','attackerId','defenderId','hit','critical','defend','evade','damage','healthBefore','healthAfter']);
    elsif e->>'kind'='victory' then
      foreach k in array array['winnerId','loserId','reason'] loop
        if jsonb_typeof(e->k) is distinct from 'string' then raise exception 'invalid battle log'; end if;
      end loop;
      projected:=private.json_project(e,array['kind','sequence','elapsedMs','winnerId','loserId','reason']);
    elsif e->>'kind'='potion' then
      -- SQL34 B3: a health-potion drink, exactly these keys: a participant drinks at most once, at a health above 0 and below its
      -- share of its maximum, and heals up to that maximum. Type guards come before the arithmetic.
      if (select array_agg(potion_key order by potion_key collate "C") from jsonb_object_keys(e) potion_key) is distinct from array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence']
        or jsonb_typeof(e->'drinkerId') is distinct from 'string' then raise exception 'invalid battle log'; end if;
      drinker:=array_position(ids,e->>'drinkerId');
      if drinker is null or e->>'drinkerId'=any(drinkers) or not coalesce(e->'belowPercent' in ('25'::jsonb,'40'::jsonb,'60'::jsonb),false)
        or not private.safe_integer(e->'healthBefore',1) or not private.safe_integer(e->'healthAfter',1) then raise exception 'invalid battle log'; end if;
      if (e->>'healthBefore')::numeric*100>=(e->>'belowPercent')::numeric*maxima[drinker]
        or (e->>'healthAfter')::numeric<=(e->>'healthBefore')::numeric or (e->>'healthAfter')::numeric>maxima[drinker] then
        raise exception 'invalid battle log';
      end if;
      drinkers:=array_append(drinkers,e->>'drinkerId');
      projected:=private.json_project(e,array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence']);
    else raise exception 'invalid battle log'; end if;
    events:=events||jsonb_build_array(projected);
  end loop;
  result:=private.json_project(value,array['battleId','rulesVersion','durationMs','winnerId','victoryReason','finalHp','tieBreakReason']);
  return result||jsonb_build_object('participants',participants,'events',events);
end $$;

-- SQL43: reject role extensions on the base party DTO.
create or replace function private.safe_party_log(value jsonb) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  participants jsonb:='[]'::jsonb; events jsonb; p jsonb; e jsonb; k text; projected jsonb;
  ids text[]:='{}'::text[]; sides integer[]:='{}'::integer[]; roles text[]:='{}'::text[];
  duration bigint; elapsed bigint; previous_ms bigint:=0; event_count integer; seq integer:=0;
  attacker integer; defender integer; side integer; party_count integer:=0; hp_index integer:=0;
  participant_keys constant text[]:=array['id','gladiatorId','name','classId','stance','maxHealth','initialHealth',
    'armor','weaponDamage','attackIntervalMs','efficiencyBasisPoints','equipmentSilhouettes','side','role','seat'];
  attribute_keys constant text[]:=array['strength','agility','vitality','endurance','precision'];
  attack_keys constant text[]:=array['kind','sequence','elapsedMs','attackerId','defenderId','hit','critical','defend','evade',
    'damage','healthBefore','healthAfter','sweep','targetReason'];
  victory_keys constant text[]:=array['kind','sequence','elapsedMs','winnerSide','reason'];
  -- SQL34 B3: a health-potion drink's keys (sorted), each party unit's maximum, starting and final health, and the drinkers.
  potion_keys constant text[]:=array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence'];
  maxima numeric[]:='{}'::numeric[]; initials numeric[]:='{}'::numeric[]; finals numeric[]:='{}'::numeric[];
  drinkers text[]:='{}'::text[]; drinker integer; drinks integer:=0; v3 boolean;
  priority_reporters text[]:='{}'::text[]; group_hp numeric[]; live_hp numeric[];
  intervals numeric[]:='{}'::numeric[]; base_damage numeric[]:='{}'::numeric[];
begin
  if private.pve_log_has_extension(value) then raise exception 'PvE extension in legacy party log' using errcode='22023'; end if;
  if jsonb_typeof(value) is distinct from 'object'
    or jsonb_typeof(value->'participants') is distinct from 'array'
    or jsonb_typeof(value->'events') is distinct from 'array'
    or jsonb_typeof(value->'finalHp') is distinct from 'array'
    or octet_length(value::text)>4000000 then
    raise exception 'invalid party log' using errcode='22023';
  end if;
  event_count:=jsonb_array_length(value->'events');
  if jsonb_array_length(value->'participants') not between 2 and 12
    or jsonb_array_length(value->'finalHp')<>jsonb_array_length(value->'participants')
    -- SQL34 B3: 9,361 events besides the drinks and at most one drink for each of at most 6 party units; the exact bound (one
    -- drink a drinker) is checked after the events.
    or event_count not between 1 and 9367
    or not private.safe_integer(value->'durationMs')
    or jsonb_typeof(value->'battleId') is distinct from 'string' or value->>'battleId'=''
    or jsonb_typeof(value->'rulesVersion') is distinct from 'string' or value->>'rulesVersion'=''
    or not coalesce(value->'winnerSide' in ('0'::jsonb,'1'::jsonb),false)
    or coalesce(value->>'victoryReason','') not in ('defeat','health-fraction','tie-break')
    or not coalesce(value->'tieBreakReason' in ('null'::jsonb,'"simultaneous-defeat"'::jsonb,'"equal-health-fraction"'::jsonb),false)
    or ((value->>'victoryReason'='tie-break') is distinct from (value->'tieBreakReason'<>'null'::jsonb)) then
    raise exception 'invalid party log' using errcode='22023';
  end if;
  duration:=(value->>'durationMs')::numeric;
  if duration>120000 then raise exception 'invalid party log' using errcode='22023'; end if;
  v3:=value->>'rulesVersion' in ('v3','v4');

  for p in select * from jsonb_array_elements(value->'participants') loop
    foreach k in array array['id','name','stance','role'] loop
      if jsonb_typeof(p->k) is distinct from 'string' or p->>k='' then
        raise exception 'invalid party log' using errcode='22023';
      end if;
    end loop;
    if p->>'id'=any(ids)
      or p->>'stance' not in ('balanced','offensive','defensive')
      or not coalesce(p->'classId' in ('null'::jsonb,'"berserker"'::jsonb,'"guardian"'::jsonb,'"duelist"'::jsonb),false)
      or coalesce(jsonb_typeof(p->'gladiatorId'),'') not in ('null','string')
      or not coalesce(p->'side' in ('0'::jsonb,'1'::jsonb),false)
      or not coalesce(p->'seat' in ('null'::jsonb,'0'::jsonb,'1'::jsonb,'2'::jsonb),false)
      or (p->'side'='0'::jsonb and p->>'role' not in ('gladiator','bot','hireling'))
      or (p->'side'='1'::jsonb and (p->>'role' not in ('monster','major') or p->'seat'<>'null'::jsonb))
      or (p->>'role'='bot' and (p->'seat'='null'::jsonb or p->>'gladiatorId' is distinct from p->>'id'))
      or jsonb_typeof(p->'attributes') is distinct from 'object'
      or jsonb_typeof(p->'equipmentSilhouettes') is distinct from 'array' then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    foreach k in array array['maxHealth','initialHealth','efficiencyBasisPoints'] loop
      if not private.safe_integer(p->k,1) then raise exception 'invalid party log' using errcode='22023'; end if;
    end loop;
    if not private.safe_integer(p->'attackIntervalMs',250)
      or not private.safe_integer(value->'finalHp'->hp_index) then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    -- SQL34 B3: the final health is bounded by the maximum here, and by the starting health after the events for a unit that
    -- did not drink (a drinker may end above a lower starting health).
    if (p->>'initialHealth')::numeric>(p->>'maxHealth')::numeric
      or (value->'finalHp'->>hp_index)::numeric>(p->>'maxHealth')::numeric then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    foreach k in array array['armor','weaponDamage'] loop
      if jsonb_typeof(p->k) is distinct from 'number' then raise exception 'invalid party log' using errcode='22023'; end if;
    end loop;
    -- SQL35 section 2: a v3 participant's Arena aim, a JSON number from 0 to 0.05 (fractional, so never in the positive-integer
    -- whitelist above); a v1 or v2 participant never has the key.
    if v3 then
      if jsonb_typeof(p->'arenaHitBonus') is distinct from 'number' then raise exception 'invalid party log' using errcode='22023'; end if;
      if (p->>'arenaHitBonus')::numeric not between 0 and 0.05 then raise exception 'invalid party log' using errcode='22023'; end if;
    elsif p ? 'arenaHitBonus' then raise exception 'invalid party log' using errcode='22023';
    end if;
    foreach k in array attribute_keys loop
      if jsonb_typeof(p->'attributes'->k) is distinct from 'number' then raise exception 'invalid party log' using errcode='22023'; end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(p->'equipmentSilhouettes') s where jsonb_typeof(s)<>'string') then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    side:=(p->>'side')::numeric;
    if side=0 then party_count:=party_count+1; end if;
    ids:=array_append(ids,p->>'id'); sides:=array_append(sides,side); roles:=array_append(roles,p->>'role');
    maxima:=array_append(maxima,(p->>'maxHealth')::numeric); initials:=array_append(initials,(p->>'initialHealth')::numeric);
    finals:=array_append(finals,(value->'finalHp'->>hp_index)::numeric);
    intervals:=array_append(intervals,(p->>'attackIntervalMs')::numeric);
    base_damage:=array_append(base_damage,(p->>'weaponDamage')::numeric);
    hp_index:=hp_index+1;
    projected:=private.json_project(p,participant_keys||case when v3 then array['arenaHitBonus'] else '{}'::text[] end)||jsonb_build_object('attributes',private.json_project(p->'attributes',attribute_keys));
    participants:=participants||jsonb_build_array(projected);
  end loop;
  if party_count not between 1 and 6 or cardinality(ids)-party_count not between 1 and 6 then
    raise exception 'invalid party log' using errcode='22023';
  end if;

  live_hp:=initials; group_hp:=initials;
  for e in select * from jsonb_array_elements(value->'events') loop
    if e->'sequence' is distinct from to_jsonb(seq) or not private.safe_integer(e->'elapsedMs') then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    elapsed:=(e->>'elapsedMs')::numeric;
    if elapsed<previous_ms or elapsed>duration then raise exception 'invalid party log' using errcode='22023'; end if;
    if elapsed>previous_ms then group_hp:=live_hp; end if;
    if e ? 'targetReason' and e->>'kind' is distinct from 'attack' then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    if seq=event_count-1 then
      if e->>'kind' is distinct from 'victory' or e->'winnerSide' is distinct from value->'winnerSide'
        or e->'reason' is distinct from value->'victoryReason' or elapsed<>duration then
        raise exception 'invalid party log' using errcode='22023';
      end if;
    elsif e->>'kind'='potion' then
      -- SQL34 B3: a health-potion drink, exactly these keys: a party unit (side 0) drinks at most once, at a health above 0 and below
      -- its share of its maximum, and heals up to that maximum. Type guards come before the arithmetic.
      if (select array_agg(potion_key order by potion_key collate "C") from jsonb_object_keys(e) potion_key) is distinct from potion_keys
        or jsonb_typeof(e->'drinkerId') is distinct from 'string' then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      drinker:=array_position(ids,e->>'drinkerId');
      if drinker is null or sides[drinker]<>0 or e->>'drinkerId'=any(drinkers)
        or not coalesce(e->'belowPercent' in ('25'::jsonb,'40'::jsonb,'60'::jsonb),false)
        or not private.safe_integer(e->'healthBefore',1) or not private.safe_integer(e->'healthAfter',1) then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      if (e->>'healthBefore')::numeric*100>=(e->>'belowPercent')::numeric*maxima[drinker]
        or (e->>'healthAfter')::numeric<=(e->>'healthBefore')::numeric or (e->>'healthAfter')::numeric>maxima[drinker] then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      live_hp[drinker]:=(e->>'healthAfter')::numeric;
      drinkers:=array_append(drinkers,e->>'drinkerId'); drinks:=drinks+1;
    else
      if e->>'kind' is distinct from 'attack'
        or jsonb_typeof(e->'attackerId') is distinct from 'string'
        or jsonb_typeof(e->'defenderId') is distinct from 'string' then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      attacker:=array_position(ids,e->>'attackerId'); defender:=array_position(ids,e->>'defenderId');
      if attacker is null or defender is null or sides[attacker]=sides[defender]
        or (e->'sweep'='true'::jsonb and roles[attacker]<>'major') then
        raise exception 'invalid party log' using errcode='22023';
      end if;
      foreach k in array array['hit','critical','defend','evade','sweep'] loop
        if jsonb_typeof(e->k) is distinct from 'boolean' then raise exception 'invalid party log' using errcode='22023'; end if;
      end loop;
      foreach k in array array['damage','healthBefore','healthAfter'] loop
        if not private.safe_integer(e->k) then raise exception 'invalid party log' using errcode='22023'; end if;
      end loop;
      if e ? 'targetReason' then
        -- Selectors use the health at the start of the timestamp group, including when another attack lands first.
        if not v3 or roles[attacker]<>'gladiator' or group_hp[attacker]<=0 or group_hp[defender]<=0
          or not coalesce(e->'targetReason' in ('"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false)
          or e->>'attackerId'=any(priority_reporters)
          or not exists(select 1 from generate_subscripts(ids,1) u(i) where sides[u.i]=1 and u.i<>defender and group_hp[u.i]>0)
          or exists(select 1 from generate_subscripts(ids,1) u(i) where sides[u.i]=1 and u.i<>defender and group_hp[u.i]>0
            and (case e->>'targetReason' when 'hardest-hitter' then base_damage[u.i]>=base_damage[defender]
              else intervals[u.i]<=intervals[defender] end)) then
          raise exception 'invalid party log' using errcode='22023';
        end if;
        priority_reporters:=array_append(priority_reporters,e->>'attackerId');
      end if;
      live_hp[defender]:=(e->>'healthAfter')::numeric;
    end if;
    previous_ms:=elapsed; seq:=seq+1;
  end loop;
  -- SQL34 B3: at most 9,361 events besides the drinks, and a unit that did not drink ends at or below its starting health.
  if event_count-drinks>9361 then raise exception 'invalid party log' using errcode='22023'; end if;
  for i in 1..cardinality(ids) loop
    if finals[i]>initials[i] and not ids[i]=any(drinkers) then raise exception 'invalid party log' using errcode='22023'; end if;
  end loop;
  -- Aggregate in log order without copying a growing JSONB array for every event.
  select jsonb_agg(private.json_project(entry.val,case when entry.n=event_count then victory_keys
      when entry.val->>'kind'='potion' then potion_keys else attack_keys end) order by entry.n)
    into events from jsonb_array_elements(value->'events') with ordinality entry(val,n);
  return private.json_project(value,array['battleId','rulesVersion','durationMs','winnerSide','victoryReason','finalHp','tieBreakReason'])
    ||jsonb_build_object('participants',participants,'events',events);
end $$;

-- SQL43 dungeon result and reveal route by the immutable PvE job inputs.
create or replace function private.accept_dungeon_result(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare
  j private.jobs%rowtype; run private.dungeon_runs%rowtype; anchor record; frozen_plan jsonb;
  f jsonb; stage jsonb; outcome jsonb; reward jsonb; loot jsonb; log jsonb; ref jsonb;
  next_stage integer:=0; fight_count integer; stage_count integer; fight_ordinal integer:=0; member_count integer;
  stage_ms bigint; start_ms bigint; end_ms bigint; previous_end bigint;
  members_seen text[]:='{}'::text[]; terminals uuid[]; bot_terminals uuid[]; entered jsonb; wins jsonb; prior_job uuid; reveal_job uuid;
  bot_seats jsonb; boss jsonb; entry jsonb; unit jsonb; armor_total double precision; armor_count integer; targeting jsonb;
  frozen_input jsonb; frozen_roles jsonb; previous_log jsonb; pve_enabled boolean; bridge_kind text;
begin
  select * into j from private.jobs where id=job;
  if not found then return false; end if;
  select * into run from private.dungeon_runs r where r.run_id=j.input->>'runId' and r.slot_index=j.slot_index;
  if not found then return false; end if;
  select a.id,a.gladiator_id,a.starts_at_ms,a.ends_at_ms,s.rules_version,s.seed into anchor
    from private.dungeon_run_members m join public.activities a on a.id=m.activity_id
    join private.activity_snapshots s on s.activity_id=a.id
    where m.run_id=run.run_id and m.seat=0 and a.slot_index=run.slot_index and a.resolved_kind='dungeon';
  if not found or j.activity_id is distinct from anchor.id or j.gladiator_id is distinct from anchor.gladiator_id
    or j.rules_version is distinct from anchor.rules_version then return false; end if;

  frozen_input:=private.pve_dungeon_simulation_input(run,anchor.starts_at_ms,anchor.rules_version);
  pve_enabled:=coalesce(frozen_input->>'pveVersion'='pve-v1',false);
  if frozen_input ? 'pveVersion' and not pve_enabled then return false; end if;
  if pve_enabled then frozen_roles:=private.pve_dungeon_roles(frozen_input->'seats'); end if;

  if j.kind='simulation' and j.input->>'kind'='dungeon' then
    targeting:=run.assignment->'dungeonTargetingVersion';
    if (targeting is not null and (targeting<>'1'::jsonb or anchor.rules_version not in ('v3','v4')))
      or exists(select 1 from jsonb_array_elements(run.assignment->'seats') seat
        left join private.activity_snapshots frozen on seat->>'kind'='human' and frozen.activity_id=(seat->>'activityId')::uuid
        where seat->>'kind'='human' and (frozen.activity_id is null
          or frozen.snapshot->'dungeonTargetingVersion' is distinct from targeting
          or seat->'targetPriority' is distinct from frozen.snapshot->'targetPriority')) then return false; end if;
    if j.dedupe_key<>'dungeon:'||run.run_id or j.seed<>run.seed or j.due_at_ms<>anchor.starts_at_ms
      or j.input is distinct from frozen_input
      or jsonb_typeof(result) is distinct from 'object' or result->'runId' is distinct from to_jsonb(run.run_id)
      or result->'rulesVersion' is distinct from to_jsonb(anchor.rules_version)
      or result->'dungeonId' is distinct from to_jsonb(run.dungeon_id) or result->>'catalogVersion' is distinct from
        (case when anchor.rules_version='v4' and private.pve30_dungeon_level(run.dungeon_id,'v4')>=17 then 'v2' else 'v1' end)
      or coalesce(result->>'dungeonMode','standard') is distinct from run.dungeon_mode
      or jsonb_typeof(result->'fights') is distinct from 'array' or jsonb_typeof(result->'stages') is distinct from 'array'
      or jsonb_typeof(result->'outcomes') is distinct from 'array'
      or result ?| array['pve','pveVersion','roleXp'] then return false; end if;
    fight_count:=jsonb_array_length(result->'fights'); stage_count:=jsonb_array_length(result->'stages');
    if fight_count not between 1 and 4 or stage_count not between 4 and 10
      or (pve_enabled and stage_count<>2*fight_count+2) then return false; end if;
    select coalesce(jsonb_agg(s),'[]'::jsonb) into bot_seats from jsonb_array_elements(run.assignment->'seats') s where s->>'kind'='bot';
    for f in select * from jsonb_array_elements(result->'fights') loop
      fight_ordinal:=fight_ordinal+1;
      if f->'ordinal' is distinct from to_jsonb(fight_ordinal)
        or f->>'kind' is distinct from (case when fight_ordinal=4 then 'major' else 'room' end)
        or f->'offsetMs' is distinct from to_jsonb(fight_ordinal*960000)
        or jsonb_typeof(f->'won') is distinct from 'boolean' then return false; end if;
      begin
        if pve_enabled then log:=private.safe_pve_log(f->'log',frozen_roles,true);
        else log:=private.safe_party_log(f->'log'); end if;
      exception when data_exception then return false;
      end;
      if log->>'battleId'<>run.run_id||':fight:'||fight_ordinal or log->>'rulesVersion'<>anchor.rules_version
        or f->'won' is distinct from to_jsonb(log->'winnerSide'='0'::jsonb) then return false; end if;
      if pve_enabled then
        if not private.pve_dungeon_roster_valid(log,frozen_input->'seats',previous_log,fight_ordinal,run.dungeon_mode)
          or (fight_ordinal<fight_count and not (f->'won'='true'::jsonb))
          or (fight_ordinal=fight_count and fight_count<4 and f->'won'='true'::jsonb and exists(
            select 1 from jsonb_array_elements(log->'participants') with ordinality fighter(val,n)
            where fighter.val->>'side'='0' and (log->'finalHp'->>(fighter.n::integer-1))::numeric>0)) then return false; end if;
        previous_log:=log;
      end if;
      if fight_ordinal=4 and result->>'catalogVersion'='v2' and exists (
        select 1 from jsonb_array_elements(log->'events') event
        join jsonb_array_elements(log->'participants') attacker on attacker->'id'=event->'attackerId' and attacker->>'role'='major'
        join jsonb_array_elements(log->'participants') defender on defender->'id'=event->'defenderId'
        where event->>'kind'='attack' and (event->>'damage')::numeric>floor((defender->>'maxHealth')::numeric*.3))
        then return false; end if;
      -- Every visible marker must match the human seat and that seat's immutable plan.
      if exists(select 1 from jsonb_array_elements(log->'events') attack where attack ? 'targetReason'
        and (targeting is null or not exists(select 1 from jsonb_array_elements(run.assignment->'seats') seat
          join jsonb_array_elements(log->'participants') participant on participant->'seat'=seat->'seat'
            and participant->'gladiatorId'=seat->'gladiatorId' and participant->>'role'='gladiator'
            and participant->'id'=seat->'gladiatorId'
          where seat->>'kind'='human' and participant->'id'=attack->'attackerId'
            and seat->'targetPriority'=attack->'targetReason'))) then return false; end if;
      -- A bot starts the first fight and can fall thereafter. Its frozen identity cannot be presented as another role or seat.
      if exists(select 1 from jsonb_array_elements(log->'participants') p
        where p->>'role'='bot' and not exists(select 1 from jsonb_array_elements(bot_seats) s
          where p->'seat'=s->'seat' and p->'gladiatorId'=s->'gladiatorId' and p->'name'=s->'name'))
        or exists(select 1 from jsonb_array_elements(bot_seats) s where
          exists(select 1 from jsonb_array_elements(log->'participants') p where p->>'role'<>'bot'
            and ((p->'side'='0'::jsonb and p->'seat'=s->'seat') or p->'id'=s->'gladiatorId' or p->'gladiatorId'=s->'gladiatorId'))
          or (fight_ordinal=1 and not exists(select 1 from jsonb_array_elements(log->'participants') p
            where p->>'role'='bot' and p->'seat'=s->'seat'))) then return false; end if;
    end loop;
    if pve_enabled and exists(
      select 1 from jsonb_array_elements(frozen_input->'seats') seat
      where seat->>'kind'='human' and (
        (select count(*) from jsonb_array_elements(result->'fights') f0 cross join lateral jsonb_array_elements(f0->'log'->'events') e
          where e->>'kind'='potion' and e->'drinkerId'=seat->'gladiatorId')>coalesce((seat->'healthPotion'->>'count')::integer,0)
        or exists(select 1 from jsonb_array_elements(result->'fights') f0 cross join lateral jsonb_array_elements(f0->'log'->'events') e
          where e->>'kind'='potion' and e->'drinkerId'=seat->'gladiatorId'
            and e->'belowPercent' is distinct from seat->'healthPotion'->'belowPercent'))) then return false; end if;
    -- SQL35 section 2: the entry boss a v3 plan froze before room 1 (DungeonRunPlan.boss), exactly entryArmor, averageArmor, maxHp
    -- and damage; a v2 plan never has one. entryArmor is the party's armor logged in fight 1, by seat, one per seat of the run;
    -- averageArmor the mean of least(35, armor) (RULES_V3.dungeon.armorCap) over those seats, or in Troll Hall over the gladiators'
    -- seats only (its armorSource human-entry-seats), summed in seat order in double precision as the worker computes it; maxHp and
    -- damage are positive safe integers equal to the major's logged maxHealth and weaponDamage in fight 4 when the party reached it.
    -- Type and range guards precede the casts.
    if anchor.rules_version in ('v3','v4') then
      boss:=result->'boss';
      if jsonb_typeof(boss) is distinct from 'object'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(boss) k) is distinct from array['averageArmor','damage','entryArmor','maxHp']
        or jsonb_typeof(boss->'entryArmor') is distinct from 'array' or jsonb_typeof(boss->'averageArmor') is distinct from 'number'
        or not private.safe_integer(boss->'maxHp',1) or not private.safe_integer(boss->'damage',1) then return false; end if;
      select jsonb_agg(p->'armor' order by (p->>'seat')::numeric) into entry
        from jsonb_array_elements(result->'fights'->0->'log'->'participants') p where p->'side'='0'::jsonb;
      if boss->'entryArmor' is distinct from entry or jsonb_array_length(entry) is distinct from jsonb_array_length(run.assignment->'seats')
        or (boss->>'averageArmor')::numeric not between 0 and 35 then return false; end if;
      armor_total:=0; armor_count:=0;
      for unit in select p from jsonb_array_elements(result->'fights'->0->'log'->'participants') p
        where p->'side'='0'::jsonb and (run.dungeon_id in ('wolf-den','raider-stronghold') or p->>'role'='gladiator') order by (p->>'seat')::numeric loop
        armor_total:=armor_total+least(35::numeric,(unit->>'armor')::numeric)::double precision; armor_count:=armor_count+1;
      end loop;
      if armor_count=0 or (boss->>'averageArmor')::double precision<>armor_total/armor_count then return false; end if;
      if fight_count=4 and (not exists(select 1 from jsonb_array_elements(result->'fights'->3->'log'->'participants') p where p->>'role'='major')
        or exists(select 1 from jsonb_array_elements(result->'fights'->3->'log'->'participants') p where p->>'role'='major'
          and (p->'maxHealth' is distinct from boss->'maxHp' or p->'weaponDamage' is distinct from boss->'damage'))) then return false; end if;
    elsif result ? 'boss' then return false;
    end if;

    fight_ordinal:=0; previous_end:=anchor.starts_at_ms;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      if stage->>'id' is distinct from run.run_id||':'||next_stage
        or coalesce(stage->>'kind','') not in ('depart','room','major','exploration','travel','return')
        or jsonb_typeof(stage->'label') is distinct from 'string' or stage->>'label'=''
        or not private.safe_integer(stage->'revealedAtMs') or not private.safe_integer(stage->'startedAtMs')
        or not private.safe_integer(stage->'endsAtMs') then return false; end if;
      stage_ms:=(stage->>'revealedAtMs')::numeric; start_ms:=(stage->>'startedAtMs')::numeric; end_ms:=(stage->>'endsAtMs')::numeric;
      if stage_ms<previous_end or stage_ms>start_ms or start_ms>end_ms or end_ms>anchor.ends_at_ms then return false; end if;
      if next_stage=0 then
        if stage->>'kind'<>'depart' or stage_ms<>anchor.starts_at_ms or start_ms<>anchor.starts_at_ms then return false; end if;
      elsif next_stage=stage_count-1 then
        if stage->>'kind'<>'return' or stage_ms<>anchor.ends_at_ms or start_ms<>anchor.ends_at_ms then return false; end if;
      elsif stage->>'kind'='depart' then return false;
      end if;
      if pve_enabled then
        if stage ? 'battleLog' or (next_stage between 1 and stage_count-2 and
          ((next_stage % 2=1) is distinct from (stage->>'kind' in ('room','major')))) then return false; end if;
        if next_stage=0 and end_ms<>anchor.starts_at_ms+960000 then return false; end if;
        if next_stage between 1 and stage_count-2 and next_stage%2=0 then
          f:=result->'fights'->(fight_ordinal-1);
          bridge_kind:=case when fight_ordinal=4 and f->'won'='true'::jsonb then 'travel'
            when f->'won'='false'::jsonb or not exists(
              select 1 from jsonb_array_elements(f->'log'->'participants') with ordinality fighter(val,n)
              where fighter.val->>'side'='0' and (f->'log'->'finalHp'->>(fighter.n::integer-1))::numeric>0
            ) then 'return' else 'exploration' end;
          if stage->>'kind' is distinct from bridge_kind or stage_ms<>previous_end or start_ms<>stage_ms
            or end_ms<>(case when bridge_kind='exploration' then anchor.starts_at_ms+(fight_ordinal+1)*960000 else anchor.ends_at_ms end)
            then return false; end if;
        end if;
      end if;
      if stage->>'kind' in ('room','major') then
        f:=result->'fights'->fight_ordinal;
        fight_ordinal:=fight_ordinal+1;
        ref:=stage->'fight';
        if f is null or stage->'kind' is distinct from f->'kind'
          or ref->'runId' is distinct from to_jsonb(run.run_id) or ref->'ordinal' is distinct from to_jsonb(fight_ordinal)
          or stage_ms<>anchor.starts_at_ms+fight_ordinal*960000 or start_ms<>stage_ms
          or end_ms<>start_ms+(f->'log'->>'durationMs')::numeric then return false; end if;
      elsif stage ? 'fight' then return false;
      end if;
      previous_end:=end_ms; next_stage:=next_stage+1;
    end loop;
    if fight_ordinal<>fight_count then return false; end if;

    select count(*)::integer,array_agg(st.id order by m.seat) into member_count,terminals
      from private.dungeon_run_members m join public.activities a on a.id=m.activity_id
      left join private.jobs st on st.dedupe_key='settlement:'||a.id and st.kind='settlement'
        and st.activity_id=a.id and st.gladiator_id=a.gladiator_id and st.slot_index=run.slot_index
      where m.run_id=run.run_id and a.slot_index=run.slot_index and a.resolved_kind='dungeon';
    if member_count not between 1 and 3 or jsonb_array_length(result->'outcomes')<>member_count
      or array_position(terminals,null) is not null then return false; end if;
    -- Bots have internal terminals, but the member outcomes and reward checks below remain human-only.
    select coalesce(array_agg(st.id),'{}') into bot_terminals from jsonb_array_elements(bot_seats) s
      left join private.jobs st on st.dedupe_key='settlement:'||(s->>'activityId') and st.kind='settlement'
        and st.activity_id=(s->>'activityId')::uuid and st.gladiator_id=(s->>'gladiatorId')::uuid
        and st.slot_index=run.slot_index and st.due_at_ms=anchor.ends_at_ms;
    if array_position(bot_terminals,null) is not null then return false; end if;
    for outcome in select * from jsonb_array_elements(result->'outcomes') loop
      reward:=outcome->'rewards';
      if jsonb_typeof(outcome->'activityId') is distinct from 'string' or jsonb_typeof(outcome->'gladiatorId') is distinct from 'string'
        or outcome->>'activityId'=any(members_seen)
        or not exists(select 1 from private.dungeon_run_members m join public.activities a on a.id=m.activity_id
          where m.run_id=run.run_id and m.activity_id::text=outcome->>'activityId' and a.gladiator_id::text=outcome->>'gladiatorId')
        or coalesce(outcome->>'result','') not in ('victory','defeat') or jsonb_typeof(outcome->'success') is distinct from 'boolean'
        or jsonb_typeof(outcome->'overLevel') is distinct from 'boolean'
        or outcome->'success' is distinct from to_jsonb(outcome->>'result'='victory')
        or not private.safe_integer(reward->'xp') or not private.safe_integer(reward->'money')
        or jsonb_typeof(reward->'loot') is distinct from 'array' then return false; end if;
      -- Check ordinals against the accepted fight log identities and winners; the executor still owns all reward amounts.
      select coalesce(jsonb_agg(fight.val->'ordinal' order by fight.n),'[]'::jsonb),
        coalesce(jsonb_agg(fight.val->'ordinal' order by fight.n) filter(where fight.val->'won'='true'::jsonb),'[]'::jsonb)
        into entered,wins from jsonb_array_elements(result->'fights') with ordinality fight(val,n)
        where exists(select 1 from jsonb_array_elements(fight.val->'log'->'participants') p
          where p->>'role'='gladiator' and p->'gladiatorId'=outcome->'gladiatorId');
      if outcome->'entered' is distinct from entered or outcome->'won' is distinct from wins
        or outcome->'success' is distinct from to_jsonb(wins @> '[4]'::jsonb) then return false; end if;
      if result->>'catalogVersion'='v2' and private.pve30_dungeon_reward_valid(run.dungeon_id,run.dungeon_mode,
        (select (seat.value->>'level')::bigint from jsonb_array_elements(run.assignment->'seats') seat
          where seat.value->>'activityId'=outcome->>'activityId'),wins,outcome) is not true then return false; end if;
      for loot in select * from jsonb_array_elements(reward->'loot') loop
        if jsonb_typeof(loot->'catalogId') is distinct from 'string' or loot->>'catalogId'=''
          or loot->>'catalogVersion' is distinct from (case when loot->>'catalogId'='salvage' then 'v1' else result->>'catalogVersion' end)
          or loot->>'origin' is distinct from 'expedition' or not private.safe_integer(loot->'quantity',1) then return false; end if;
      end loop;
      members_seen:=array_append(members_seen,outcome->>'activityId');
    end loop;

    insert into private.dungeon_results(run_id,simulation_job_id,plan,created_at_ms)
      values(run.run_id,j.id,result,private.planning_now_ms()) on conflict(run_id) do nothing;
    if not found then return false; end if;
    prior_job:=j.id; next_stage:=0;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('reveal','dungeon-reveal:'||run.run_id||':'||next_stage,run.slot_index,anchor.gladiator_id,anchor.id,
          jsonb_build_object('kind','dungeon-reveal','runId',run.run_id,'ordinal',next_stage),anchor.seed,j.rules_version,
          (stage->>'revealedAtMs')::numeric::bigint) on conflict(dedupe_key) do nothing;
      select id into reveal_job from private.jobs where dedupe_key='dungeon-reveal:'||run.run_id||':'||next_stage;
      insert into private.job_dependencies values(reveal_job,prior_job) on conflict do nothing;
      prior_job:=reveal_job; next_stage:=next_stage+1;
    end loop;
    insert into private.job_dependencies(job_id,prerequisite_id)
      select id,prior_job from unnest(terminals||bot_terminals) t(id) on conflict do nothing;
    return true;

  elsif j.kind='reveal' and j.input->>'kind'='dungeon-reveal' then
    if j.seed<>anchor.seed or not private.safe_integer(j.input->'ordinal')
      or j.due_at_ms>private.planning_now_ms() or not private.dependencies_ready(j.id) then return false; end if;
    if (j.input->>'ordinal')::numeric>9 then return false; end if;
    next_stage:=(j.input->>'ordinal')::numeric;
    if j.dedupe_key<>'dungeon-reveal:'||run.run_id||':'||next_stage then return false; end if;
    select d.plan into frozen_plan from private.dungeon_results d where d.run_id=run.run_id;
    stage:=frozen_plan->'stages'->next_stage;
    if stage is null or j.due_at_ms<>(stage->>'revealedAtMs')::numeric then return false; end if;
    ref:=stage->'fight';
    stage:=private.json_project(stage,array['kind','label','revealedAtMs','startedAtMs','endsAtMs']);
    if ref is not null then
      fight_ordinal:=(ref->>'ordinal')::numeric;
      f:=frozen_plan->'fights'->(fight_ordinal-1);
      begin
        if pve_enabled then log:=private.safe_pve_log(f->'log',frozen_roles,true);
        else log:=private.safe_party_log(f->'log'); end if;
      exception when data_exception then return false;
      end;
      insert into public.dungeon_fights(run_id,ordinal,reveal_at_ms,log)
        values(run.run_id,fight_ordinal,j.due_at_ms,log) on conflict(run_id,ordinal) do nothing;
      stage:=stage||jsonb_build_object('fight',jsonb_build_object('runId',run.run_id,'ordinal',fight_ordinal));
    end if;
    -- Shared reveal: only KEY SHARE on the activity FKs after the reveal job row. Member settlements wait on it.
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage)
      select m.activity_id,next_stage,j.due_at_ms,stage||jsonb_build_object('id',m.activity_id::text||':'||next_stage)
      from private.dungeon_run_members m where m.run_id=run.run_id order by m.seat
      on conflict(activity_id,ordinal) do nothing;
    return true;
  end if;
  return false;
end $$;

-- SQL42: validate the exact private and revealed role logs for expeditions and The Deep.
create or replace function private.accept_job_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; a public.activities%rowtype; p jsonb; stage jsonb; ordinal integer:=0;
  child uuid; previous uuid; terminal uuid; offset_ms bigint; new_content boolean; destination text;
  recipe jsonb; pve_enabled boolean; safe_log jsonb;
begin
  select * into j from private.jobs where id=job;
  select * into a from public.activities where id=j.activity_id;
  if a.resolved_kind='arena' then return private.accept_arena_result(job,result); end if;
  if a.resolved_kind='tournament' then return private.accept_tournament_result(job,result); end if;
  if a.resolved_kind is null or a.resolved_kind not in ('expedition','deep') then return false; end if;
  if a.resolved_kind='deep' and j.rules_version<>'v4' then return false; end if;
  destination:=case when a.resolved_kind='deep' then 'deep-'||(a.requested->>'depth') else a.requested->>'expeditionId' end;
  if a.resolved_kind='expedition' and j.rules_version='v4' and private.pve30_expedition_level(destination,'v4') is null then return false; end if;
  new_content:=j.rules_version='v4' and (a.resolved_kind='deep' or private.pve30_expedition_level(destination,'v4')>=15);
  select s.snapshot into recipe from private.activity_snapshots s where s.activity_id=a.id;
  pve_enabled:=coalesce(recipe ? 'pve',false);
  if pve_enabled and recipe->'pve'->>'version' is distinct from 'pve-v1' then return false; end if;
  if j.kind='simulation' then
    if (pve_enabled and j.input is distinct from recipe) or (not pve_enabled and j.input ? 'pve')
      or jsonb_typeof(result) is distinct from 'object' or result ?| array['pve','pveVersion','roleXp']
      or result->>'activityId' is distinct from a.id::text
      or result->>'rulesVersion' is distinct from j.rules_version or result->>'catalogVersion' is distinct from (case when new_content then 'v2' else 'v1' end)
      or result->>'expeditionId' is distinct from (case when new_content then destination else j.input->'choice'->>'expeditionId' end)
      or (new_content and j.input->'choice' is distinct from a.requested)
      or jsonb_typeof(result->'success') is distinct from 'boolean' or jsonb_typeof(result->'encounters') is distinct from 'array'
      or jsonb_typeof(result->'stages') is distinct from 'array' or jsonb_typeof(result->'rewards') is distinct from 'object'
      or jsonb_typeof(result->'rewards'->'loot') is distinct from 'array'
      or not private.safe_integer(result->'rewards'->'money') or not private.safe_integer(result->'rewards'->'xp')
      then return false; end if;
    if jsonb_array_length(result->'encounters') not between 1 and (case when a.resolved_kind='deep' then 4 else 3 end) or jsonb_array_length(result->'stages') not between (case when a.resolved_kind='deep' then 3 else 4 end) and (case when a.resolved_kind='deep' then 10 else 8 end) then return false; end if;
    if a.resolved_kind<>'deep' and result->'success'='false'::jsonb and result->'rewards'<>'{"money":0,"xp":0,"loot":[]}'::jsonb then return false; end if;
    if new_content and private.pve30_solo_plan_valid(a.id,j.input->'choice',result) is not true then return false; end if;
    -- Validate the entire plan's stage schedule before any write, so invalid results cannot leave partial children.
    offset_ms:=-1;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      if jsonb_typeof(stage) is distinct from 'object' or jsonb_typeof(stage->'label') is distinct from 'string' or jsonb_typeof(stage->'id') is distinct from 'string'
        or coalesce(stage->>'kind','') not in ('depart','travel','exploration','encounter','return')
        or not private.safe_integer(stage->'revealedAtMs') or not private.safe_integer(stage->'startedAtMs') or not private.safe_integer(stage->'endsAtMs') then return false; end if;
      if (stage->>'revealedAtMs')::bigint<a.starts_at_ms or (stage->>'revealedAtMs')::bigint>a.ends_at_ms
        or (stage->>'revealedAtMs')::bigint<offset_ms or stage->'startedAtMs'<>stage->'revealedAtMs'
        or (stage->>'endsAtMs')::bigint<(stage->>'startedAtMs')::bigint or (stage->>'endsAtMs')::bigint>a.ends_at_ms then return false; end if;
      offset_ms:=(stage->>'revealedAtMs')::bigint;
      if not pve_enabled and stage ? 'battleLog' then
        if private.pve_log_has_extension(stage->'battleLog') then return false; end if;
        perform private.safe_battle_log(stage->'battleLog');
      end if;
    end loop;
    if pve_enabled then
      if not private.pve_expedition_plan_valid(result,a,recipe,j.rules_version) then return false; end if;
    elsif exists(select 1 from jsonb_array_elements(result->'encounters') e
      where private.pve_log_has_extension(e->'battleLog')) then return false; end if;
    insert into private.expedition_plans values(a.id,result);
    select id into terminal from private.jobs where dedupe_key='settlement:'||a.id;
    previous:=j.id;
    for stage in select * from jsonb_array_elements(result->'stages') loop
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('reveal','expedition-reveal:'||a.id||':'||ordinal,a.slot_index,a.gladiator_id,a.id,
          jsonb_build_object('activityId',a.id,'ordinal',ordinal),j.seed,j.rules_version,(stage->>'revealedAtMs')::bigint) returning id into child;
      insert into private.job_dependencies values(child,previous),(terminal,child);
      previous:=child;ordinal:=ordinal+1;
    end loop;
    return true;
  elsif j.kind='reveal' then
    if j.due_at_ms>private.planning_now_ms() or not private.dependencies_ready(j.id) then return false; end if;
    select plan into p from private.expedition_plans where activity_id=a.id;
    stage:=p->'stages'->((j.input->>'ordinal')::integer);
    if stage is null then return false; end if;
    if stage ? 'battleLog' then
      if pve_enabled then
        begin
          safe_log:=private.safe_pve_log(stage->'battleLog',jsonb_build_object(a.gladiator_id::text,recipe->'pve'->'role'),false);
        exception when data_exception then return false;
        end;
      else safe_log:=private.safe_battle_log(stage->'battleLog'); end if;
    end if;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,(j.input->>'ordinal')::integer,j.due_at_ms,
      jsonb_build_object('id',stage->'id','kind',stage->'kind','revealedAtMs',stage->'revealedAtMs','startedAtMs',stage->'startedAtMs',
        'endsAtMs',stage->'endsAtMs','label',stage->'label')||case when stage ? 'battleLog' then jsonb_build_object('battleLog',safe_log) else '{}'::jsonb end);
    return true;
  end if;
  return false;
end $$;

-- SQL42: keep the depth summary, inventory and payout, and grant role XP inside the same settlement checkpoint.
create or replace function private.settle_activity_core(activity_id uuid,lease_token uuid,prepared jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; j private.jobs%rowtype; owner uuid; now_ms bigint; receipt uuid:=gen_random_uuid();
  settlement jsonb; operation uuid:=gen_random_uuid(); result_summary jsonb; outcome jsonb; inserted integer; failure text; grant_id text;
  bot_activity boolean; role_xp jsonb;
begin
  if settle_activity_core.activity_id is null or settle_activity_core.lease_token is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select g.owner_id into owner from public.activities x join public.gladiators g on g.id=x.gladiator_id where x.id=settle_activity_core.activity_id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform pg_advisory_xact_lock(hashtextextended(owner::text,0));
  perform 1 from public.gladiators g join public.activities x on x.gladiator_id=g.id where x.id=settle_activity_core.activity_id for update of g;
  perform 1 from public.wallets w join public.activities x on x.gladiator_id=w.gladiator_id where x.id=settle_activity_core.activity_id for update of w;
  perform 1 from public.item_instances i join public.activities x on x.gladiator_id=i.gladiator_id where x.id=settle_activity_core.activity_id order by i.id for update of i;
  perform 1 from private.arena_ratings r join private.arena_assignment_sides s on s.activity_id=settle_activity_core.activity_id
    join private.arena_assignments x on x.battle_id=s.battle_id join public.activities y on y.id=s.activity_id
    where x.kind<>'bot' and r.gladiator_id=y.gladiator_id and r.league=x.league and r.season_index=x.season_index for update of r;
  perform 1 from private.arena_ratings r join private.tournament_entries e on e.activity_id=settle_activity_core.activity_id
    join private.tournaments t on t.id=e.tournament_id
    where r.gladiator_id=e.gladiator_id and r.league=t.league and r.season_index=t.season_index for update of r;
  select * into a from public.activities where id=settle_activity_core.activity_id for update;
  select * into j from private.jobs where dedupe_key='settlement:'||a.id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if j.status='completed' then
    -- A lost response retries with the same token and receives the committed receipt, never a second grant.
    if j.lease_token=settle_activity_core.lease_token then return j.result||jsonb_build_object('newGrants',0,'replayed',true); end if;
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  if j.status<>'leased' or j.lease_token is distinct from settle_activity_core.lease_token or j.lease_until_ms<=now_ms then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  if a.status<>'active' or now_ms<a.ends_at_ms then return jsonb_build_object('ok',false,'code','processing'); end if;
  if not private.dependencies_ready(j.id) or a.slot_index>coalesce((select published_slot from private.coordinator where singleton),-1)
    or exists(select 1 from public.activities earlier where earlier.slot_index<a.slot_index and earlier.status<>'completed') then
    return jsonb_build_object('ok',false,'code','processing'); end if;
  bot_activity:=exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.snapshot ? 'botDirective');
  if not bot_activity and a.resolved_kind in ('arena','tournament')
    and not exists(select 1 from private.settled_slots s where s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index) then
    if a.resolved_kind='arena' then failure:=private.arena_settlement_failure(a.id); else failure:=private.tournament_settlement_failure(a.id); end if;
    if failure is not null then
      -- Fail closed before any grant or checkpoint: neither the frozen nor the live value is used.
      update private.jobs set status='operator',lease_token=null,lease_owner=null,lease_until_ms=null,last_failure=failure where id=j.id;
      update private.job_attempts set finished_at_ms=now_ms,outcome='failed',failure_code=failure where job_attempts.job_id=j.id and attempt=j.attempts;
      return jsonb_build_object('ok',false,'code','operator');
    end if;
  end if;
  insert into private.settled_slots(gladiator_id,slot_index,activity_id,receipt_id,resolved_kind,settled_at_ms)
    values(a.gladiator_id,a.slot_index,a.id,receipt,a.resolved_kind,now_ms) on conflict do nothing;
  get diagnostics inserted=row_count;
  if inserted=0 then
    -- The permanent checkpoint already exists: finish the job with that receipt and grant nothing.
    select s.receipt_id into receipt from private.settled_slots s where s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'newGrants',0,'replayed',true)
      ||case when bot_activity then '{}'::jsonb else jsonb_build_object('receiptId',receipt) end;
  elsif bot_activity then
    -- Keep the permanent activity history for Training caps and recover ordinary Rest. Publish no grant or result.
    if a.resolved_kind='rest' then
      update public.gladiators set stamina_current=stamina_maximum where id=a.gladiator_id;
    end if;
    update public.activities set status='completed',settled_at_ms=now_ms where id=a.id;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'newGrants',0);
  else
    if a.resolved_kind in ('expedition','dungeon','deep') then
      if a.resolved_kind='dungeon' then settlement:=private.dungeon_rewards(a.id,prepared);
      else settlement:=private.expedition_rewards(a.id,prepared); end if;
      if settlement is null then
        -- Raise in a subtransaction at the RPC wrapper: every tentative write/guard rolls back before stale return.
        raise exception 'stale preparation' using errcode='P0002';
      end if;
    else settlement:=private.settle_rewards(a.id); end if;
    if a.resolved_kind='tournament' then
      -- Exception 7: the placement grant's one identity, kept with this activity's receipt; the summary whitelist drops it.
      grant_id:=settlement->'placement'->>'id';
      if grant_id is null then raise exception 'missing placement grant'; end if;
    end if;
    if a.resolved_kind='deep' then
      settlement:=settlement||jsonb_build_object('deep',jsonb_build_object('depth',a.requested->'depth'));
    end if;
    settlement:=private.safe_settlement(settlement);
    result_summary:=settlement||jsonb_build_object('activityId',a.id,'resolvedKind',a.resolved_kind,'receiptId',receipt,'settledAtMs',now_ms);
    if a.resolved_kind in ('expedition','dungeon','deep') then
      role_xp:=private.pve_award_role_xp(a);
      if role_xp ? 'tooEasy' then
        result_summary:=result_summary||jsonb_build_object('roleXpTooEasy',true);
      elsif role_xp is not null then
        result_summary:=result_summary||jsonb_build_object('roleXp',role_xp);
      end if;
      if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id
        and s.snapshot->'pve'->>'version'='pve-v1' and s.snapshot->'pve'->'gearFallback'='true'::jsonb) then
        result_summary:=result_summary||jsonb_build_object('pveGearFallback',true);
      end if;
    end if;
    if a.resolved_kind in ('expedition','arena','tournament','dungeon','deep') then
      -- SQL34 B3: the health potions this activity's fights drank (in its stored logs) leave the bag, after the reward plan's
      -- inventory baseline was checked: from the unreserved stacks outside a pending build still held, never a listed one, never
      -- more than are held, never failing the settlement.
      perform private.consume_health_potions(a.gladiator_id,private.activity_potions_drunk(a.id));
      insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
        values(owner,operation,receipt,a.gladiator_id,jsonb_build_object('kind','activity-settlement','activityId',a.id)
          ||case when grant_id is null then '{}'::jsonb else jsonb_build_object('grantId',grant_id) end,
          extensions.digest(a.id::text,'sha256'),result_summary);
      insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
        values(a.gladiator_id,receipt,(settlement->'rewards'->>'money')::bigint+(settlement->'rewards'->>'overflowMoney')::bigint,
          (settlement->'rewards'->>'renown')::bigint,a.resolved_kind);
    end if;
    update public.activities set status='completed',receipt_id=receipt,summary=result_summary,settled_at_ms=now_ms where id=a.id;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'receiptId',receipt,'newGrants',1,'summary',result_summary);
  end if;
  -- SQL34 B3 (Task 9b): the activity has ended, however its settlement ends (a grant, a checkpoint already written, a bot's): its
  -- set-aside goes, after its drinks were taken above, in this transaction.
  delete from public.potion_set_asides released where released.activity_id=a.id;
  update private.jobs set status='completed',result=outcome,completed_at_ms=now_ms where id=j.id;
  update private.job_attempts set finished_at_ms=now_ms,outcome='completed' where job_attempts.job_id=j.id and attempt=j.attempts;
  return outcome;
end $$;
-- END SQL46 RESTATEMENTS

commit;
