-- Cloudiator 2.0 Schedule rotations. Apply after SQL46 and generate the release migration in integration order.
-- Rollout is off on apply. An operator sets a future unopened morning under the shared rules fence
-- (exclusive lock 1600001,1) and coordinator row lock. Set the optional stop morning under the same
-- guards to end new boundary selection while retaining the saved templates and frozen runs.
begin;

alter table private.coordinator add column if not exists rotations_from_slot bigint
  check (rotations_from_slot between 3 and 1876499843 and rotations_from_slot%3=0);
-- An empty stop date passes: without the leading IS NULL test, `rotations_from_slot is not null` makes the check false (not
-- unknown) on the ordinary row with both dates empty, and the apply failed (observed 2026-11-27, coordinator_check).
alter table private.coordinator add column if not exists rotations_off_from_slot bigint
  check (rotations_off_from_slot is null or (rotations_off_from_slot between 3 and 1876499843 and rotations_off_from_slot%3=0
    and rotations_from_slot is not null and rotations_off_from_slot>rotations_from_slot));
alter table private.boundaries add column if not exists rotations_enabled boolean not null default false
  check (not rotations_enabled or rules_version='v4');
alter table public.schedules add column if not exists rotation_version bigint not null default 0
  check (rotation_version between 0 and 9007199254740991);
-- Named, so SQL51 can replace it (an inline check spanning two columns would be named activities_check1).
alter table public.activities add column if not exists rest_reason text;
alter table public.activities drop constraint if exists activities_rest_reason_check,
  add constraint activities_rest_reason_check
  check (rest_reason is null or (rest_reason in ('level','disabled','lockout') and resolved_kind is not distinct from 'rest'));
alter table private.activity_snapshots add column if not exists plan_origin jsonb
  check (plan_origin is null or jsonb_typeof(plan_origin)='object');

create table if not exists private.schedule_rotations (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  version bigint not null check (version between 1 and 9007199254740991),
  active_days jsonb,
  active_anchor bigint,
  active_version bigint,
  pending_days jsonb,
  pending_anchor bigint,
  pending_effective_slot bigint,
  pending_version bigint,
  saved_days jsonb,
  changes_day bigint not null check (changes_day between 0 and 625499947),
  changes_used smallint not null check (changes_used between 1 and 20),
  check (case when active_days is null then active_anchor is null and active_version is null
    else jsonb_typeof(active_days)='array' and active_anchor is not null and active_anchor between 1 and 625499947
      and active_version is not null and active_version between 1 and version end),
  check (case when pending_effective_slot is null then pending_days is null and pending_anchor is null and pending_version is null
    else pending_effective_slot between 3 and 1876499843 and pending_effective_slot%3=0
      and pending_version is not null and pending_version between 1 and version
      and (case when pending_days is null then pending_anchor is null
        else jsonb_typeof(pending_days)='array' and pending_anchor is not null and pending_anchor between 1 and pending_effective_slot/3 end) end),
  check (saved_days is null or jsonb_typeof(saved_days)='array')
);

create table if not exists private.schedule_day_overrides (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  game_day_index bigint not null check (game_day_index between 0 and 625499947),
  -- Each present phase contains its normalized choice and the version of that exact change.
  pins jsonb not null check (jsonb_typeof(pins)='object' and pins<>'{}'::jsonb
    and (pins-array['morning','afternoon','evening'])='{}'::jsonb),
  primary key (gladiator_id,game_day_index)
);
create index if not exists schedule_day_overrides_expiry_idx on private.schedule_day_overrides(game_day_index,gladiator_id);

alter table private.schedule_rotations enable row level security;
alter table private.schedule_day_overrides enable row level security;
revoke all on private.schedule_rotations,private.schedule_day_overrides from public,anon,authenticated,service_role;
grant select,insert,update on private.schedule_rotations to service_role;
grant select,insert,update,delete on private.schedule_day_overrides to service_role;
drop policy if exists backend_only on private.schedule_rotations;
create policy backend_only on private.schedule_rotations to service_role using (true) with check (true);
drop policy if exists backend_only on private.schedule_day_overrides;
create policy backend_only on private.schedule_day_overrides to service_role using (true) with check (true);

-- Treat the v4 catalog as the retained identifier set. Null means the chosen activity can enter
-- under this rules version and level. Stamina and transient pairing are resolved by the boundary.
create or replace function private.rotation_choice_reason(choice jsonb,phase text,rules text,at_level bigint) returns text
language plpgsql immutable security invoker set search_path='' as $$
declare kind text:=choice->>'kind'; required_level integer;
begin
  if jsonb_typeof(choice) is distinct from 'object' or kind is null then return 'disabled'; end if;
  case kind
    when 'training','rest','arena' then
      if choice-'kind'<>'{}'::jsonb or (kind='arena' and phase<>'evening') then return 'disabled'; end if;
    when 'expedition' then
      if jsonb_typeof(choice->'expeditionId') is distinct from 'string'
        or choice-array['kind','expeditionId']<>'{}'::jsonb then return 'disabled'; end if;
      required_level:=private.pve30_expedition_level(choice->>'expeditionId',rules);
      if required_level is null then return 'disabled'; end if;
    when 'dungeon' then
      if phase<>'afternoon' or rules not in ('v2','v3','v4')
        or jsonb_typeof(choice->'dungeonId') is distinct from 'string'
        or choice-array['kind','dungeonId','dungeonMode']<>'{}'::jsonb then return 'disabled'; end if;
      required_level:=private.pve30_dungeon_level(choice->>'dungeonId',rules);
      if required_level is null or (choice ? 'dungeonMode' and (rules<>'v4'
        or not coalesce((choice->'dungeonMode') in ('"standard"'::jsonb,'"challenge"'::jsonb),false)
        or (choice->>'dungeonMode'='challenge' and required_level<17))) then return 'disabled'; end if;
    when 'deep' then
      if phase<>'afternoon' or rules<>'v4' or choice-array['kind','depth']<>'{}'::jsonb
        or not coalesce((choice->'depth') in ('15'::jsonb,'20'::jsonb,'25'::jsonb,'30'::jsonb),false) then return 'disabled'; end if;
      required_level:=(choice->>'depth')::integer;
    else return 'disabled';
  end case;
  return case when at_level<required_level then 'level' end;
end $$;

-- Deep's own booking and UTC-week attempt are the only ordinary schedule lockout.
create or replace function private.rotation_entry_reason(choice jsonb,phase text,rules text,at_level bigint,booking_id uuid) returns text
language plpgsql stable security invoker set search_path='' as $$
declare reason text:=private.rotation_choice_reason(choice,phase,rules,at_level);
begin
  if reason is not null or choice->>'kind' is distinct from 'deep' then return reason; end if;
  if not exists(select 1 from private.deep_bookings b where b.id=booking_id and b.status='planned'
    and not exists(select 1 from private.deep_attempts a where a.owner_id=b.owner_id and a.week_start_ms=b.week_start_ms))
    then return 'lockout'; end if;
  return null;
end $$;

-- Values for a slot are resolved from committed absolute time, never from how many visits ran.
create or replace function private.rotation_plan_for_slot(plan private.schedule_rotations,target bigint)
returns table(day_plan jsonb,rotation_day integer,version bigint)
language sql immutable security invoker set search_path='' as $$
  with selected as (
    select case when target>=(plan).pending_effective_slot then (plan).pending_days else (plan).active_days end as days,
      case when target>=(plan).pending_effective_slot then (plan).pending_anchor else (plan).active_anchor end as anchor,
      case when target>=(plan).pending_effective_slot then (plan).pending_version else (plan).active_version end as rev
  ), ordinal as (select days,rev,((target/3-anchor)%3)::integer as n from selected where target/3>=anchor)
  select days->n,n+1,rev from ordinal
$$;

-- Shared by the owner preview and boundary. The dated party and Deep are owned by their existing
-- systems. A pending invite does not control a slot. Both bookings keep only their own dates.
create or replace function private.resolve_schedule_slot(gid uuid,owner uuid,target bigint,rules text,use_rotations boolean)
returns table(schedule_version bigint,choice jsonb,base_choice jsonb,day_choice jsonb,source text,source_revision bigint,
  rotation_day integer,party_id uuid,party_leader boolean,deep_booking_id uuid,deep_week_start bigint)
language plpgsql stable security invoker set search_path='' as $$
declare part text:=private.slot_phase(target); plan private.schedule_rotations%rowtype;
  template record; pinned jsonb; booked private.deep_bookings%rowtype; party record;
begin
  select r.version,r.choice into schedule_version,choice from public.schedule_revisions r
    where r.gladiator_id=gid and r.phase=part and r.effective_slot_index<=target
    order by r.effective_slot_index desc,r.version desc limit 1;
  source:='daily'; source_revision:=schedule_version;
  if use_rotations then
    select p.* into plan from private.schedule_rotations p where p.gladiator_id=gid;
    select t.* into template from private.rotation_plan_for_slot(plan,target) t;
    if found then
      rotation_day:=template.rotation_day; choice:=template.day_plan->part;
      source:='rotation'; source_revision:=template.version;
    end if;
    select o.pins->part into pinned from private.schedule_day_overrides o where o.gladiator_id=gid and o.game_day_index=target/3;
  end if;
  base_choice:=choice;
  if pinned is not null then
    day_choice:=pinned->'choice'; choice:=day_choice; source:='override'; source_revision:=(pinned->>'version')::bigint;
  end if;
  if part='afternoon' and private.rules_at_least_v2(rules) then
    select p.id,p.leader_gladiator_id=gid as is_leader,p.dungeon_id,p.dungeon_mode,p.version into party
      from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.slot_index=target and m.gladiator_id=gid and m.owner_id=owner
        and m.status='accepted' and m.accepted_at_ms<target*4800000 and p.status='open';
    if found then
      party_id:=party.id; party_leader:=party.is_leader; source:='party'; source_revision:=party.version;
      choice:=jsonb_build_object('kind','dungeon','dungeonId',party.dungeon_id)
        ||case when rules='v4' then jsonb_build_object('dungeonMode',party.dungeon_mode) else '{}'::jsonb end;
    elsif rules='v4' then
      select d.* into booked from private.deep_bookings d where d.owner_id=owner and d.gladiator_id=gid
        and d.slot_index=target and d.status='planned' and d.created_at_ms<target*4800000;
      if found then
        deep_booking_id:=booked.id; deep_week_start:=booked.week_start_ms; source:='deep'; source_revision:=booked.version;
        choice:=jsonb_build_object('kind','deep','depth',booked.depth);
      end if;
    end if;
  end if;
  return next;
end $$;

create or replace function private.rotation_calendar_value(actor uuid,now_ms bigint) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare g public.gladiators%rowtype; c private.coordinator%rowtype; plan private.schedule_rotations%rowtype;
  v_activity public.activities%rowtype; origin jsonb; historical_party boolean; rules text; v_available boolean; effective boolean;
  now_slot bigint:=now_ms/4800000; today bigint:=now_slot/3; next_morning bigint:=(today+1)*3;
  v_day bigint; v_slot bigint; part text; pattern record; resolved record; slot_status text;
  days jsonb:='[]'::jsonb; slots jsonb; slot_value jsonb; active jsonb; pending jsonb;
begin
  select a.* into g from public.gladiators a where a.owner_id=actor
    and not exists(select 1 from private.bots b where b.gladiator_id=a.id);
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select s.* into c from private.coordinator s where s.singleton;
  select p.* into plan from private.schedule_rotations p where p.gladiator_id=g.id;
  rules:=private.active_rules_version();
  v_available:=coalesce(rules='v4' and c.rotations_from_slot<=next_morning and now_slot<coalesce(c.rotations_off_from_slot,1876499844),false);
  active:=case when not v_available then null when plan.pending_effective_slot<=now_slot then plan.pending_days else plan.active_days end;
  pending:=case when v_available and plan.pending_effective_slot>now_slot
    and plan.pending_effective_slot<coalesce(c.rotations_off_from_slot,1876499844)
    then jsonb_build_object('effectiveSlot',plan.pending_effective_slot,'days',plan.pending_days) end;
  for v_day in select generate_series(today,today+3) loop
    slots:='[]'::jsonb;
    effective:=coalesce(rules='v4' and c.rotations_from_slot<=v_day*3 and v_day*3<coalesce(c.rotations_off_from_slot,1876499844),false);
    select p.* into pattern from private.rotation_plan_for_slot(plan,case when effective then v_day*3 end) p;
    for v_slot in select generate_series(v_day*3,v_day*3+2) loop
      part:=private.slot_phase(v_slot);
      if v_slot>now_slot then
        select r.* into resolved from private.resolve_schedule_slot(g.id,actor,v_slot,rules,effective) r;
        slot_value:=jsonb_build_object('slotIndex',v_slot,'phase',part,'choice',resolved.choice,
          'baseChoice',resolved.base_choice,'dayChoice',resolved.day_choice,'source',resolved.source,'status','future',
          'editable',v_available and effective and c.rotations_off_from_slot is null and g.level>=5 and resolved.source not in ('party','deep'),
          'restReason',case when resolved.choice is not null then private.rotation_entry_reason(resolved.choice,part,rules,g.level,resolved.deep_booking_id) end);
      else
        select a.* into v_activity from public.activities a where a.gladiator_id=g.id and a.slot_index=v_slot;
        select s.plan_origin,s.snapshot ? 'dungeonPartyId' into origin,historical_party
          from private.activity_snapshots s where s.activity_id=v_activity.id;
        slot_status:=case when v_activity.status='preparing' or g.processed_slot_index<v_slot then 'processing'
          when v_slot=now_slot then 'running' else 'ended' end;
        slot_value:=jsonb_build_object('slotIndex',v_slot,'phase',part,'choice',v_activity.requested,
          'baseChoice',case when origin is not null then origin->'baseChoice'
            when v_activity.requested->>'kind' is distinct from 'deep' and not coalesce(historical_party,false) then v_activity.requested end,
          'dayChoice',origin->'dayChoice','source',coalesce(origin->>'source',case when v_activity.requested->>'kind'='deep' then 'deep'
            when historical_party then 'party' else 'daily' end),'status',slot_status,
          'restReason',v_activity.rest_reason,'resolvedKind',v_activity.resolved_kind);
      end if;
      slots:=slots||jsonb_build_array(slot_value);
    end loop;
    days:=days||jsonb_build_array(jsonb_build_object('dayIndex',v_day,'rotationDay',pattern.rotation_day,'slots',slots));
  end loop;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('available',v_available,'unlocked',g.level>=5,
    'version',coalesce(plan.version,0),'dayIndex',today,'nextMorningSlot',next_morning,'active',active,
    'pending',pending,'saved',plan.saved_days,'days',days));
end $$;

-- Consume the existing rolling attempt budget under its own guard. Unlike presence and player
-- mutations, viewing the calendar does not update owner_signals or wake an idle character.
create or replace function public.schedule_rotations_read(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz; oldest timestamptz; attempts integer;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,1));
  at_time:=clock_timestamp();
  delete from private.command_attempts a where a.actor_id=schedule_rotations_read.actor_id and a.attempted_at<=at_time-interval '1 minute';
  select count(*),min(a.attempted_at) into attempts,oldest from private.command_attempts a
    where a.actor_id=schedule_rotations_read.actor_id and not a.is_creation;
  if attempts>=60 then return jsonb_build_object('ok',false,'code','rate-limited',
    'retryAfterMs',greatest(1,ceil(extract(epoch from (oldest+interval '1 minute'-at_time))*1000)::integer)); end if;
  insert into private.command_attempts(actor_id,is_creation,attempted_at) values(actor_id,false,at_time);
  return private.rotation_calendar_value(actor_id,private.planning_now_ms());
end $$;

create or replace function public.rotation_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare kind text:=input->>'kind'; intent text:=input->>'intent'; keys text[]; part text;
  g public.gladiators%rowtype; c private.coordinator%rowtype; plan private.schedule_rotations%rowtype;
  prior public.operation_receipts%rowtype; request_hash bytea; receipt uuid:=gen_random_uuid(); reply jsonb;
  wanted bigint; now_slot bigint; today bigint; next_morning bigint; revised bigint;
  date_pins jsonb; choice jsonb; proposed jsonb; normalized jsonb:='[]'::jsonb; one_day jsonb; previous_template jsonb;
  selected_source text; existing_pin jsonb; unchanged boolean:=false;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' or input->>'operationId' is distinct from operation_id::text
    then return jsonb_build_object('ok',false,'code','invalid'); end if;

  -- A committed reply remains valid after a cutoff, rules switch, or another edit.
  request_hash:=sha256(convert_to(input::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=rotation_command.operation_id;
  if found then
    if prior.request_digest is distinct from request_hash then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  keys:=case kind
    when 'save-rotation' then array['kind','operationId','expectedVersion','effectiveSlot','days']
    when 'set-rotation-enabled' then array['kind','operationId','expectedVersion','effectiveSlot','intent']
    when 'set-day-override' then array['kind','operationId','expectedVersion','slotIndex','choice'] end;
  if keys is null or not input ?& keys or input-keys<>'{}'::jsonb
    or not private.safe_integer(input->'expectedVersion') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='set-day-override' then
    if not private.safe_integer(input->'slotIndex',1) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    wanted:=(input->>'slotIndex')::numeric::bigint;
  else
    if not private.safe_integer(input->'effectiveSlot',1) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    wanted:=(input->>'effectiveSlot')::numeric::bigint;
    if wanted%3<>0 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  end if;
  if wanted>1876499843 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='set-rotation-enabled' and not coalesce(intent in ('pause','keep','restart','cancel-start'),false)
    then return jsonb_build_object('ok',false,'code','invalid'); end if;

  perform pg_advisory_xact_lock_shared(1600001,1);
  if kind='set-day-override' and wanted%3=1 then perform private.lock_dungeon_party_slot(wanted); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=rotation_command.operation_id;
  if found then
    if prior.request_digest is distinct from request_hash then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  select a.* into g from public.gladiators a where a.owner_id=actor_id
    and not exists(select 1 from private.bots b where b.gladiator_id=a.id) for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_slot:=private.planning_now_ms()/4800000; today:=now_slot/3; next_morning:=(today+1)*3;
  if g.processed_slot_index<now_slot then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select s.* into c from private.coordinator s where s.singleton;
  if private.active_rules_version() is distinct from 'v4' or c.rotations_from_slot is null
    or c.rotations_from_slot>next_morning or wanted<c.rotations_from_slot or c.rotations_off_from_slot is not null
    then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if g.level<5 then return jsonb_build_object('ok',false,'code','level-required'); end if;
  select p.* into plan from private.schedule_rotations p where p.gladiator_id=g.id;
  if (input->>'expectedVersion')::numeric::bigint<>coalesce(plan.version,0)
    or wanted<=now_slot or (kind<>'set-day-override' and wanted<>next_morning) then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if wanted/3>today+3 then return jsonb_build_object('ok',false,'code','invalid'); end if;

  if plan.pending_effective_slot<=now_slot then
    if coalesce(c.published_slot,0)<plan.pending_effective_slot then
      return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
    end if;
    plan.active_days:=plan.pending_days;
    plan.active_anchor:=plan.pending_anchor;
    plan.active_version:=case when plan.pending_days is not null then plan.pending_version end;
    plan.pending_days:=null; plan.pending_anchor:=null; plan.pending_effective_slot:=null; plan.pending_version:=null;
  end if;
  revised:=coalesce(plan.version,0)+1;
  if kind='save-rotation' then
    proposed:=input->'days';
    if jsonb_typeof(proposed) is distinct from 'array' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if jsonb_array_length(proposed)<>3 then return jsonb_build_object('ok',false,'code','invalid'); end if;
    previous_template:=coalesce(plan.pending_days,plan.active_days,plan.saved_days);
    for day_number in 0..2 loop
      one_day:=proposed->day_number;
      if jsonb_typeof(one_day) is distinct from 'object' or not one_day ?& array['morning','afternoon','evening']
        or (one_day-array['morning','afternoon','evening'])<>'{}'::jsonb
        then return jsonb_build_object('ok',false,'code','invalid'); end if;
      foreach part in array array['morning','afternoon','evening'] loop
        choice:=one_day->part;
        if choice->>'kind'='dungeon' and choice->>'dungeonMode'='standard' then
          choice:=choice-'dungeonMode'; one_day:=jsonb_set(one_day,array[part],choice);
        end if;
        if choice->>'kind'='deep' or private.rotation_choice_reason(choice,part,'v4',30) is not null
          then return jsonb_build_object('ok',false,'code','invalid'); end if;
        if private.rotation_choice_reason(choice,part,'v4',g.level)='level' and choice is distinct from (previous_template->day_number->part)
          then return jsonb_build_object('ok',false,'code','level-required'); end if;
      end loop;
      normalized:=normalized||jsonb_build_array(one_day);
    end loop;
    unchanged:=normalized=coalesce(plan.pending_days,case when plan.pending_effective_slot is null then plan.active_days end,'null'::jsonb);
    if not unchanged then
      plan.pending_days:=normalized; plan.saved_days:=normalized;
      plan.pending_anchor:=coalesce(plan.active_anchor,plan.pending_anchor,wanted/3);
      plan.pending_effective_slot:=wanted; plan.pending_version:=revised;
    end if;
  elsif kind='set-rotation-enabled' then
    case intent
      when 'pause' then
        if plan.active_days is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
        unchanged:=plan.pending_effective_slot is not null and plan.pending_days is null;
        if not unchanged then
          plan.pending_days:=null; plan.pending_anchor:=null;
          plan.pending_effective_slot:=wanted; plan.pending_version:=revised;
        end if;
      when 'restart' then
        if plan.active_days is not null or plan.saved_days is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
        unchanged:=plan.pending_effective_slot is not null;
        if not unchanged then
          plan.pending_days:=plan.saved_days; plan.pending_anchor:=wanted/3;
          plan.pending_effective_slot:=wanted; plan.pending_version:=revised;
        end if;
      when 'keep','cancel-start' then
        if (intent='keep' and (plan.active_days is null or plan.pending_days is not null))
          or (intent='cancel-start' and (plan.active_days is not null or plan.pending_days is null))
          or plan.pending_effective_slot is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
        plan.pending_days:=null; plan.pending_anchor:=null; plan.pending_effective_slot:=null; plan.pending_version:=null;
    end case;
  else
    part:=private.slot_phase(wanted);
    choice:=nullif(input->'choice','null'::jsonb);
    if choice is not null then
      if choice->>'kind'='dungeon' and choice->>'dungeonMode'='standard' then choice:=choice-'dungeonMode'; end if;
      if choice->>'kind'='deep' or private.rotation_choice_reason(choice,part,'v4',30) is not null
        then return jsonb_build_object('ok',false,'code','invalid'); end if;
    end if;
    select r.source into selected_source from private.resolve_schedule_slot(g.id,actor_id,wanted,'v4',true) r;
    if selected_source in ('party','deep') then return jsonb_build_object('ok',false,'code','conflict'); end if;
    select o.pins into date_pins from private.schedule_day_overrides o where o.gladiator_id=g.id and o.game_day_index=wanted/3;
    existing_pin:=date_pins->part->'choice';
    unchanged:=choice is not distinct from existing_pin;
    if not unchanged and private.rotation_choice_reason(choice,part,'v4',g.level)='level'
      then return jsonb_build_object('ok',false,'code','level-required'); end if;
  end if;

  if unchanged then return jsonb_build_object('ok',true,'value',jsonb_build_object('version',coalesce(plan.version,0),'effectiveSlot',wanted)); end if;
  if revised>9007199254740991 then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if plan.changes_day=today and plan.changes_used>=20 then return jsonb_build_object('ok',false,'code','daily-limit'); end if;

  if kind='set-day-override' then
    -- The last slot of a departed date must be published before its input can disappear.
    if date_pins is null then
      delete from private.schedule_day_overrides o where o.gladiator_id=g.id
        and o.game_day_index<today and o.game_day_index*3+2<=coalesce(c.published_slot,-1);
      if (select count(*) from private.schedule_day_overrides o where o.gladiator_id=g.id)>=4
        then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
    end if;
    date_pins:=coalesce(date_pins,'{}'::jsonb);
    if choice is null then date_pins:=date_pins-part;
    else date_pins:=jsonb_set(date_pins,array[part],jsonb_build_object('choice',choice,'version',revised)); end if;
    if date_pins='{}'::jsonb then
      delete from private.schedule_day_overrides o where o.gladiator_id=g.id and o.game_day_index=wanted/3;
    else
      insert into private.schedule_day_overrides(gladiator_id,game_day_index,pins) values(g.id,wanted/3,date_pins)
        on conflict(gladiator_id,game_day_index) do update set pins=excluded.pins;
    end if;
  end if;

  insert into private.schedule_rotations(gladiator_id,version,active_days,active_anchor,active_version,
    pending_days,pending_anchor,pending_effective_slot,pending_version,saved_days,changes_day,changes_used)
    values(g.id,revised,plan.active_days,plan.active_anchor,plan.active_version,plan.pending_days,plan.pending_anchor,
      plan.pending_effective_slot,plan.pending_version,plan.saved_days,today,case when plan.changes_day=today then plan.changes_used+1 else 1 end)
    on conflict(gladiator_id) do update set version=excluded.version,active_days=excluded.active_days,active_anchor=excluded.active_anchor,
      active_version=excluded.active_version,pending_days=excluded.pending_days,pending_anchor=excluded.pending_anchor,
      pending_effective_slot=excluded.pending_effective_slot,pending_version=excluded.pending_version,saved_days=excluded.saved_days,
      changes_day=excluded.changes_day,changes_used=excluded.changes_used;
  update public.schedules s set rotation_version=revised where s.gladiator_id=g.id;
  reply:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('version',revised,'effectiveSlot',wanted));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,jsonb_build_object('kind',kind,'operationId',operation_id),request_hash,reply);
  return reply;
end $$;

revoke all on function private.rotation_choice_reason(jsonb,text,text,bigint),
  private.rotation_entry_reason(jsonb,text,text,bigint,uuid),
  private.rotation_plan_for_slot(private.schedule_rotations,bigint),private.resolve_schedule_slot(uuid,uuid,bigint,text,boolean),
  private.rotation_calendar_value(uuid,bigint),public.schedule_rotations_read(uuid),public.rotation_command(uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.rotation_choice_reason(jsonb,text,text,bigint),
  private.rotation_entry_reason(jsonb,text,text,bigint,uuid),
  private.rotation_plan_for_slot(private.schedule_rotations,bigint),private.resolve_schedule_slot(uuid,uuid,bigint,text,boolean),
  private.rotation_calendar_value(uuid,bigint),public.schedule_rotations_read(uuid),public.rotation_command(uuid,uuid,jsonb)
  to service_role;

-- BEGIN SQL48 RESTATEMENTS

-- SQL46: capture the rotation rollout fence once per boundary.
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
  insert into private.boundaries(slot_index,cutoff_ms,rules_version,opened_at_ms,updated_at_ms,dungeon_targeting_version,pve_version,rotations_enabled)
    values(target_slot,target_slot*4800000,rules,now_ms,now_ms,
      case when rules in ('v3','v4') and target_slot>=c.dungeon_targeting_from_slot then 1 end,
      case when rules in ('v3','v4') and target_slot>=c.pve_roles_from_slot then 'pve-v1' end,
      coalesce(rules='v4' and target_slot>=c.rotations_from_slot
        and (c.rotations_off_from_slot is null or target_slot<c.rotations_off_from_slot),false)) on conflict do nothing;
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

-- SQL46: freeze the schedule decision while preserving the identical recipe shape.
create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer; selected_party uuid; party_leader boolean; booking_id uuid; booking_week_start bigint; selected record; plan_origin jsonb;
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
    insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version,plan_origin) values(activity,jsonb_build_object(
      'activityId',activity,'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'cutoffMs',b.cutoff_ms,
      'choice',choice,'scheduleVersion',schedule_version,'build',(prep->'snapshot')-'targetPriority','derived',prep->'derived','costs',prep->'costs',
      'trainingPoints',prep->'trainingPoints','starting',jsonb_build_object(
        'stamina',jsonb_build_object('current',g.stamina_current,'maximum',g.stamina_maximum),'level',g.level,'xp',g.xp,
        'earnedPoints',g.earned_points,'unspentPoints',g.unspent_points,'league',g.league,'rating',g.rating,
        'peakStrength',g.peak_strength,'tournamentOptIn',g.tournament_opt_in))
      ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
      ||case when b.rules_version='v4' then jsonb_build_object('progressionPolicy','pve30',
        'contentCatalogVersion','v2') else '{}'::jsonb end
      ||case when booking_id is not null then jsonb_build_object('deepBookingId',booking_id,'deepWeekStartMs',booking_week_start) else '{}'::jsonb end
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
      encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,plan_origin);
    -- Task 9b: the frozen units are set aside for the fights until the activity ends (one row per activity).
    if potion is not null then
      insert into public.potion_set_asides(activity_id,gladiator_id,units) values(activity,m.gladiator_id,(potion->>'count')::integer)
        on conflict (activity_id) do nothing;
    end if;
  end loop;
  return null;
end $$;

-- SQL42: keep all existing stamina and eligibility decisions and expose private rotation entry reasons.
create or replace function private.boundary_check_stamina(target bigint) returns text language plpgsql security invoker set search_path='' as $$
begin
  -- Reject a malformed immutable v2 snapshot before pricing casts or any activity write. Historical v1 omits this field.
  if exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null and private.rules_at_least_v2(s.rules_version)
      and jsonb_typeof(s.snapshot->'trainingAllowed') is distinct from 'boolean') then
    raise exception 'invalid Training allowance snapshot';
  end if;
  with chosen as (
    select a.id,a.requested,s.snapshot,s.rules_version,case when private.rules_at_least_v2(s.rules_version) and a.requested->>'kind'='training'
      and s.snapshot->'trainingAllowed'='false'::jsonb then 'rest' else a.requested->>'kind' end as kind,
      case when s.plan_origin is not null then private.rotation_entry_reason(a.requested,private.slot_phase(target),s.rules_version,
        (s.snapshot->'starting'->>'level')::bigint,(s.snapshot->>'deepBookingId')::uuid) end as rest_reason
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), priced as (
    -- A validated v2 cost can have an integral decimal spelling (40.0). Keep historical v1 pricing unchanged.
    select c.id,c.kind,c.requested,c.rules_version,c.rest_reason,case
      when c.rest_reason is not null then null
      when c.kind='dungeon' and (c.rules_version='v4' or c.snapshot ? 'dungeonPartyId') and not coalesce(
        (c.snapshot->'starting'->>'level')::integer>=private.pve30_dungeon_level(c.requested->>'dungeonId',c.rules_version),false)
        then null
      when c.kind='expedition' and c.rules_version='v4' and not coalesce(
        (c.snapshot->'starting'->>'level')::integer>=private.pve30_expedition_level(c.requested->>'expeditionId','v4'),false)
        then null
      when c.kind='deep' and (c.rules_version is distinct from 'v4' or c.requested->'depth' not in ('15','20','25','30')
        or (c.snapshot->'starting'->>'level')::integer<(c.requested->>'depth')::integer
        or not exists(select 1 from private.deep_bookings b where b.id=(c.snapshot->>'deepBookingId')::uuid and b.status='planned'
          and not exists(select 1 from private.deep_attempts a where a.owner_id=b.owner_id and a.week_start_ms=b.week_start_ms)))
        then null
      when private.rules_at_least_v2(c.rules_version) then (c.snapshot->'costs'->>c.kind)::numeric::bigint
      when c.kind<>'dungeon' then (c.snapshot->'costs'->>c.kind)::bigint end as cost,
      (c.snapshot->'starting'->'stamina'->>'current')::bigint as stamina
    from chosen c
  ), resolved as (
    select p.*,case when p.rest_reason is not null then true
      when (p.kind in ('dungeon','deep') or (p.kind='expedition' and p.rules_version='v4')) and p.cost is null then true
      else p.cost>p.stamina end as fallback from priced p
  )
  update public.activities a set resolved_kind=case when r.fallback then 'rest' else r.kind end,
    fallback=r.fallback,rest_reason=r.rest_reason,stamina_debit=case when r.fallback then 0 else r.cost end,
    dungeon_mode=case when r.kind='dungeon' and not r.fallback and r.rules_version='v4'
      then coalesce(r.requested->>'dungeonMode','standard') end
  from resolved r where r.id=a.id;
  return null;
end $$;

-- SQL43: preserve the legacy schedule CAS and project the separate owner-only rotation revision.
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
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'deep' then 'The Deep' when 'arena' then 'Arena' else 'Tournament' end)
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
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon','deep') and a.summary is not null and a.settled_at_ms is not null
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
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound') or starts_with(e.sku,'skin:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;

-- SQL46: count accepted rotation and override receipts in the existing cap.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;

-- SQL45: put bounded date expiry on the existing hourly cleanup.
create or replace function private.cleanup_tick() returns jsonb language plpgsql security invoker set search_path='' as $$
declare now_ms bigint; v_result jsonb; failure text;
begin
  if not coalesce((select enabled from private.scheduler where singleton),false) then return jsonb_build_object('ok',true,'skipped','disabled'); end if;
  now_ms:=private.planning_now_ms();
  begin
    perform private.purge_signup_sources(500);
    -- Only reap dates strictly before today whose last slot is already published.
    delete from private.schedule_day_overrides o using (
      select p.gladiator_id,p.game_day_index from private.schedule_day_overrides p
      where p.game_day_index<least(now_ms/14400000,
        coalesce((select (c.published_slot+1)/3 from private.coordinator c where c.singleton),0))
      order by p.game_day_index,p.gladiator_id limit 500
    ) expired where o.gladiator_id=expired.gladiator_id and o.game_day_index=expired.game_day_index;
    v_result:=private.cleanup_history(now_ms);
  exception when others then
    -- The whole call rolled back. Keep only the SQLSTATE: raw messages can carry data.
    failure:=sqlstate;
    v_result:=jsonb_build_object('ok',false,'code','cleanup-failed','sqlstate',failure);
  end;
  insert into private.operations_events(at_ms,source,ok,sqlstate,detail)
    values(now_ms,'cleanup',failure is null,failure,case when failure is null then v_result end);
  return v_result;
end $$;

-- END SQL48 RESTATEMENTS

notify pgrst,'reload schema';
commit;
