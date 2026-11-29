-- Hard difficulty follows SQL48 rotations, SQL49 crossovers and SQL50 raids.
-- SQL51 restates the shared objects listed before their definitions below.
-- SQL48–50 checked at e9306df. Shared SQL50 definitions are unchanged from f2c183aa.
begin;

do $$
begin
  if to_regclass('private.schedule_rotations') is null or to_regclass('private.cosmetic_events') is null
    or to_regclass('private.raid_bookings') is null then
    raise exception 'Hard mode requires SQL48 rotations, SQL49 crossovers and SQL50 raids';
  end if;
end $$;

alter table private.deep_bookings add column if not exists difficulty text check (difficulty='hard');
grant update (difficulty) on private.deep_bookings to service_role;
-- Null is Normal: the check needs its IS NULL guard, or every Normal raid party is refused (2026-11-29 DB run).
alter table private.dungeon_parties add column if not exists difficulty text;
alter table private.dungeon_parties drop constraint if exists dungeon_parties_difficulty_check,
  add constraint dungeon_parties_difficulty_check
  check (difficulty is null or (difficulty='hard' and dungeon_id not in ('ironwake-redoubt','cinder-aerie')));
alter table public.activities drop constraint if exists activities_rest_reason_check,
  add constraint activities_rest_reason_check check (rest_reason is null or
    (rest_reason in ('level','disabled','lockout','hard-locked') and resolved_kind is not distinct from 'rest'));
alter table private.dungeon_runs drop constraint if exists pve30_dungeon_run_id_check,
  add constraint pve30_dungeon_run_id_check check (dungeon_mode in ('standard','challenge')
    and (not (assignment ? 'difficulty') or assignment->'difficulty'='"hard"'::jsonb)
    and run_id ~ ('^dungeon:'||slot_index||':'||dungeon_id||case when assignment->>'difficulty'='hard' then ':hard' else '' end
      ||case when dungeon_mode='challenge' then ':challenge:' else ':' end||'[1-9][0-9]*$'));

create table if not exists private.hard_mode_unlocks (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  content_key text not null check (content_key in ('15','20','25','30','wolf-den','raider-stronghold','troll-hall',
    'siltgate-cistern','ashvault-foundry','skychain-bastion')),
  primary key (gladiator_id,content_key)
);
create table if not exists private.hard_mode_dungeon_claims (
  owner_id uuid not null references auth.users(id) on delete cascade,
  week_start_ms bigint not null,
  primary key (owner_id,week_start_ms)
);
alter table private.hard_mode_unlocks enable row level security;
alter table private.hard_mode_dungeon_claims enable row level security;
revoke all on private.hard_mode_unlocks,private.hard_mode_dungeon_claims from public,anon,authenticated,service_role;
grant select,insert on private.hard_mode_unlocks,private.hard_mode_dungeon_claims to service_role;
drop policy if exists backend_read on private.hard_mode_unlocks;
drop policy if exists backend_write on private.hard_mode_unlocks;
drop policy if exists backend_read on private.hard_mode_dungeon_claims;
drop policy if exists backend_write on private.hard_mode_dungeon_claims;
create policy backend_read on private.hard_mode_unlocks for select to service_role using (true);
create policy backend_write on private.hard_mode_unlocks for insert to service_role with check (true);
create policy backend_read on private.hard_mode_dungeon_claims for select to service_role using (true);
create policy backend_write on private.hard_mode_dungeon_claims for insert to service_role with check (true);

create or replace function private.hard_mode_content_key(kind text,summary jsonb) returns text
language sql immutable security invoker set search_path='' as $$
  select case when summary->'success'='true' and summary->>'result'='victory' then
    case when kind='deep' and not (summary->'deep' ? 'difficulty') then summary->'deep'->>'depth'
      when kind='dungeon' and not (summary->'dungeon' ? 'difficulty')
        and summary->'dungeon'->'terminalFight'='4' and summary->'dungeon'->'partyWon'='true'
        then summary->'dungeon'->>'id' end end
$$;

create or replace function private.hard_mode_record_clear() returns trigger
language plpgsql volatile security invoker set search_path='' as $$
declare content text;
begin
  if new.status='completed' and old.status is distinct from 'completed'
    and not coalesce(new.requested ? 'difficulty',false) then
    content:=private.hard_mode_content_key(new.resolved_kind,new.summary);
    if content is not null and not exists(select 1 from private.bots b where b.gladiator_id=new.gladiator_id) then
      insert into private.hard_mode_unlocks(gladiator_id,content_key) values(new.gladiator_id,content) on conflict do nothing;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists hard_mode_normal_clear on public.activities;
create trigger hard_mode_normal_clear after update of status on public.activities
for each row when (new.resolved_kind in ('deep','dungeon')) execute function private.hard_mode_record_clear();

-- Backfill only persisted, receipted settlements with individual boss wins. Older, expired evidence may require another Normal win.
insert into private.hard_mode_unlocks(gladiator_id,content_key)
  select a.gladiator_id,win.content from public.activities a
  join private.settled_slots s on s.gladiator_id=a.gladiator_id and s.slot_index=a.slot_index
    and s.activity_id=a.id and s.receipt_id=a.receipt_id
  cross join lateral (select private.hard_mode_content_key(a.resolved_kind,a.summary) as content) win
  where a.status='completed' and a.resolved_kind in ('deep','dungeon') and win.content is not null
    and not coalesce(a.requested ? 'difficulty',false)
    and not exists(select 1 from private.bots b where b.gladiator_id=a.gladiator_id)
  on conflict do nothing;

create or replace function private.hard_mode_field(difficulty text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case when difficulty='hard' then '{"difficulty":"hard"}'::jsonb else '{}'::jsonb end
$$;

create or replace function private.hard_mode_unlocked(gid uuid,content text) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.hard_mode_unlocks u where u.gladiator_id=gid and u.content_key=content)
$$;

create or replace function private.hard_mode_available(gid uuid,content text,target bigint,rules text) returns boolean
language sql stable security invoker set search_path='' as $$
  select coalesce(rules='v4' and target%3=1 and exists(select 1 from private.coordinator c
    where c.singleton and target>=c.pve_roles_from_slot) and private.hard_mode_unlocked(gid,content),false)
$$;

create or replace function private.hard_mode_read(actor uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare g uuid; target bigint; week_ms bigint;
begin
  if actor is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select id into g from public.gladiators where owner_id=actor;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  target:=private.schedule_effective_slot('afternoon',private.planning_now_ms());
  if private.active_rules_version() is distinct from 'v4' or not exists(select 1 from private.coordinator c
    where c.singleton and target>=c.pve_roles_from_slot) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  week_ms:=private.pve30_week_start(target);
  return jsonb_build_object('ok',true,'value',jsonb_build_object(
    'unlockedDepths',coalesce((select jsonb_agg(u.content_key::integer order by u.content_key) from private.hard_mode_unlocks u
      where u.gladiator_id=g and u.content_key in ('15','20','25','30')),'[]'::jsonb),
    'unlockedDungeons',coalesce((select jsonb_agg(u.content_key order by u.content_key) from private.hard_mode_unlocks u
      where u.gladiator_id=g and private.pve30_dungeon_level(u.content_key,'v4') is not null),'[]'::jsonb),
    'dungeonBonusWeekStartMs',(select c.week_start_ms from private.hard_mode_dungeon_claims c where c.owner_id=actor and c.week_start_ms=week_ms)));
end $$;

create or replace function public.hard_mode_read(actor_id uuid) returns jsonb
language sql volatile security invoker set search_path='' as $$
  select private.hard_mode_read(actor_id)
$$;

-- Check the worker's paired alternatives after the existing outcome is matched to the accepted log and eligible seat.
-- STABLE: jsonb_build_object is stable. The FOR loop declares idx itself (lint, 2026-11-29).
create or replace function private.hard_mode_dungeon_loot_valid(outcome jsonb,difficulty jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare normal jsonb:=outcome->'rewards'->'loot'; better jsonb:=outcome->'hardLoot'; changed integer:=0;
  base jsonb; alternative jsonb;
begin
  if difficulty is distinct from '"hard"'::jsonb or outcome->'success' is distinct from 'true'::jsonb
    or outcome->'overLevel' is distinct from 'false'::jsonb then return better is null; end if;
  -- A full Hard clear claims the scheduled week even when its loot roll has no upgrade.
  if better is null then return false; end if;
  if jsonb_typeof(better) is distinct from 'array' or jsonb_typeof(normal) is distinct from 'array' then return false; end if;
  if jsonb_array_length(normal)<>jsonb_array_length(better) then return false; end if;
  for idx in 0..jsonb_array_length(normal)-1 loop
    base:=normal->idx; alternative:=better->idx;
    if base is distinct from alternative then
      changed:=changed+1;
      if changed>1 or idx<>1 or normal->0->>'catalogId' is distinct from 'salvage' or coalesce(base->>'catalogId','') !~ ':common$'
        or alternative is distinct from (base||jsonb_build_object('catalogId',regexp_replace(base->>'catalogId',':common$',':rare')))
        then return false; end if;
    end if;
  end loop;
  return true;
end $$;

create or replace function private.hard_mode_dungeon_rewards(owner uuid,target bigint,outcome jsonb) returns jsonb
language sql stable security invoker set search_path='' as $$
  select case when outcome ? 'hardLoot' and not exists(select 1 from private.hard_mode_dungeon_claims c
    where c.owner_id=owner and c.week_start_ms=private.pve30_week_start(target))
    then jsonb_set(outcome->'rewards','{loot}',outcome->'hardLoot') else outcome->'rewards' end
$$;

revoke all on function private.hard_mode_content_key(text,jsonb),private.hard_mode_record_clear(),private.hard_mode_field(text),
  private.hard_mode_unlocked(uuid,text),private.hard_mode_available(uuid,text,bigint,text),private.hard_mode_read(uuid),
  public.hard_mode_read(uuid),private.hard_mode_dungeon_loot_valid(jsonb,jsonb),private.hard_mode_dungeon_rewards(uuid,bigint,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function private.hard_mode_content_key(text,jsonb),private.hard_mode_field(text),
  private.hard_mode_unlocked(uuid,text),private.hard_mode_available(uuid,text,bigint,text),private.hard_mode_read(uuid),
  public.hard_mode_read(uuid),private.hard_mode_dungeon_loot_valid(jsonb,jsonb),private.hard_mode_dungeon_rewards(uuid,bigint,jsonb)
  to service_role;

-- BEGIN SQL51 RESTATEMENTS
-- Latest source: 42-pve30.sql (public.deep_read).
create or replace function public.deep_read(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare g uuid; target bigint; week_ms bigint; booking jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select id into g from public.gladiators where owner_id=actor_id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if private.active_rules_version()<>'v4' then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  target:=private.schedule_effective_slot('afternoon',private.planning_now_ms());
  week_ms:=private.pve30_week_start(target);
  select jsonb_build_object('depth',b.depth,'slotIndex',b.slot_index,'version',b.version,'status',b.status)||private.hard_mode_field(b.difficulty)
    into booking from private.deep_bookings b where b.owner_id=actor_id and b.gladiator_id=g and b.slot_index=target and b.status<>'cancelled';
  return jsonb_build_object('ok',true,'value',jsonb_build_object('slotIndex',target,'weekStartMs',week_ms,
    'attemptUsed',exists(select 1 from private.deep_attempts a where a.owner_id=actor_id and a.week_start_ms=week_ms),'booking',booking));
end $$;

-- Latest source: 50-raids.sql (public.deep_command).
create or replace function public.deep_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare kind text:=input->>'kind'; target bigint; depth_value integer; expected bigint; now_ms bigint; week_ms bigint;
  g public.gladiators%rowtype; booked private.deep_bookings%rowtype; prior public.operation_receipts%rowtype;
  digest bytea; receipt uuid:=gen_random_uuid(); outcome jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text or kind is null or kind not in ('plan-deep','cancel-deep')
    or input-array['kind','operationId','slotIndex','depth','expectedVersion','difficulty']<>'{}'::jsonb
    or not private.safe_integer(input->'slotIndex',1)
    or (input ? 'expectedVersion' and not private.safe_integer(input->'expectedVersion',1))
    or (kind='plan-deep' and (input->'depth' is null or input->'depth' not in ('15','20','25','30') ))
    or (kind='cancel-deep' and input ?| array['depth','difficulty'])
    or (input ? 'difficulty' and input->'difficulty' is distinct from '"hard"'::jsonb) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  target:=(input->>'slotIndex')::numeric::bigint;
  depth_value:=(input->>'depth')::numeric::integer;
  expected:=(input->>'expectedVersion')::numeric::bigint;
  if target>1876499843 or target%3<>1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  digest:=sha256(convert_to(input::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=deep_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform pg_advisory_xact_lock_shared(1600001,1);
  perform private.lock_dungeon_party_slot(target);
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=deep_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found or exists(select 1 from private.bots b where b.gladiator_id=g.id) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if now_ms>=target*4800000 then return jsonb_build_object('ok',false,'code','afternoon-started'); end if;
  if target is distinct from private.schedule_effective_slot('afternoon',now_ms) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if private.active_rules_version()<>'v4' then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  week_ms:=private.pve30_week_start(target);
  select b.* into booked from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target for update;
  if (booked.status='planned' and expected is distinct from booked.version)
    or (expected is not null and booked.version is distinct from expected) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  if kind='cancel-deep' then
    if booked.status is distinct from 'planned' then return jsonb_build_object('ok',false,'code','not-found'); end if;
    update private.deep_bookings set status='cancelled',version=version+1 where id=booked.id returning * into booked;
  else
    if input ? 'difficulty' and not private.hard_mode_available(g.id,depth_value::text,target,'v4') then
      return jsonb_build_object('ok',false,'code','unavailable'); end if;
    if g.level<depth_value then return jsonb_build_object('ok',false,'code','level-required'); end if;
    if private.raid_slot_conflict(g.id,target,null) or exists(select 1 from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.gladiator_id=g.id and m.slot_index=target and m.status='accepted' and p.status='open') then
      return jsonb_build_object('ok',false,'code','already-in-party');
    end if;
    if exists(select 1 from private.deep_attempts a where a.owner_id=actor_id and a.week_start_ms=week_ms)
      or exists(select 1 from private.deep_bookings b where b.owner_id=actor_id and b.week_start_ms=week_ms
        and b.status='planned' and b.slot_index<>target) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
    insert into private.deep_bookings as b(owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms,difficulty)
      values(actor_id,g.id,target,week_ms,depth_value,now_ms,input->>'difficulty')
      on conflict(owner_id,slot_index) do update
        set depth=excluded.depth,created_at_ms=excluded.created_at_ms,version=b.version+1,status='planned',difficulty=excluded.difficulty
      returning * into booked;
  end if;
  outcome:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('depth',booked.depth,
    'slotIndex',booked.slot_index,'version',booked.version,'status',booked.status)||private.hard_mode_field(booked.difficulty));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,input,digest,outcome);
  return outcome;
end $$;

-- Latest source: 42-pve30.sql (private.pve30_bind_deep).
create or replace function private.pve30_bind_deep(activity uuid,now_ms bigint) returns void
language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; b private.deep_bookings%rowtype; frozen jsonb;
begin
  select * into a from public.activities where id=activity;
  if a.requested->>'kind' is distinct from 'deep' then return; end if;
  select s.snapshot into frozen from private.activity_snapshots s where s.activity_id=a.id and s.rules_version='v4';
  select * into b from private.deep_bookings where id=(frozen->>'deepBookingId')::uuid for update;
  if not found or b.gladiator_id<>a.gladiator_id or b.slot_index<>a.slot_index
    or b.status is distinct from 'planned' or b.depth is distinct from (a.requested->>'depth')::integer
    or b.difficulty is distinct from a.requested->>'difficulty'
    or (b.difficulty='hard' and frozen->'choice' is distinct from a.requested)
    then raise exception 'invalid Deep booking'; end if;
  if a.resolved_kind='deep' then
    insert into private.deep_attempts(owner_id,gladiator_id,week_start_ms,slot_index,depth,activity_id,started_at_ms)
      values(b.owner_id,b.gladiator_id,b.week_start_ms,b.slot_index,b.depth,a.id,now_ms);
    update private.deep_bookings set status='started' where id=b.id;
  elsif a.resolved_kind='rest' and a.fallback then
    update private.deep_bookings set status='rested' where id=b.id;
  else raise exception 'invalid Deep start'; end if;
end $$;

-- Latest source: 50-raids.sql (public.dungeon_party_command).
create or replace function public.dungeon_party_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; keys text[]; id_key text;
  actor_gladiator uuid; target_gladiator uuid; target_owner uuid; expected_version bigint;
  party_id uuid; invite_id uuid; target_slot bigint; dungeon text; minimum_level integer; run_mode text:='standard'; current_rules text; difficulty text;
  party_row private.dungeon_parties%rowtype; invite_row private.dungeon_party_members%rowtype;
  prior public.operation_receipts%rowtype; guard_row record;
  now_ms bigint; day_start timestamptz; digest bytea; receipt uuid:=gen_random_uuid(); result jsonb;
  result_id uuid; result_status text; raid_reason text; raid_choice boolean;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  keys:=case kind
    when 'create-dungeon-party' then array['dungeonId','slotIndex','targetGladiatorId']
    when 'invite-to-dungeon-party' then array['partyId','expectedVersion','targetGladiatorId']
    when 'answer-dungeon-party-invite' then array['inviteId','expectedVersion','decision']
    when 'cancel-dungeon-party-invite' then array['partyId','inviteId','expectedVersion']
    when 'leave-dungeon-party' then array['partyId','expectedVersion']
    when 'cancel-dungeon-party' then array['partyId','expectedVersion']
  end;
  if keys is null or not (input ?& keys) or input-(keys||array['kind','operationId']||case when kind='create-dungeon-party' then array['dungeonMode','difficulty'] else '{}'::text[] end)<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  foreach id_key in array array['partyId','inviteId','targetGladiatorId'] loop
    if input ? id_key and (jsonb_typeof(input->id_key) is distinct from 'string'
      or input->>id_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  end loop;
  if kind='create-dungeon-party' then
    dungeon:=input->>'dungeonId';
    difficulty:=input->>'difficulty';
    if input ? 'difficulty' and input->'difficulty' is distinct from '"hard"'::jsonb then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    run_mode:=coalesce(input->>'dungeonMode','standard');
    if (input ? 'dungeonMode' and jsonb_typeof(input->'dungeonMode') is distinct from 'string')
      or run_mode not in ('standard','challenge') then return jsonb_build_object('ok',false,'code','invalid'); end if;
    minimum_level:=private.dungeon_party_required_level(dungeon);
    if minimum_level is null or jsonb_typeof(input->'slotIndex') is distinct from 'number'
      or input->>'slotIndex' !~ '^[0-9]{1,10}$' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target_slot:=(input->>'slotIndex')::bigint;
    if target_slot not between 1 and 1876499843 or target_slot%3<>1 then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
  else
    if jsonb_typeof(input->'expectedVersion') is distinct from 'number' or input->>'expectedVersion' !~ '^[1-9][0-9]{0,15}$'
      or (kind='answer-dungeon-party-invite' and coalesce(decision,'') not in ('accept','decline')) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    expected_version:=(input->>'expectedVersion')::bigint;
  end if;
  party_id:=(input->>'partyId')::uuid;
  invite_id:=(input->>'inviteId')::uuid;
  target_gladiator:=(input->>'targetGladiatorId')::uuid;
  digest:=sha256(convert_to(input::text,'UTF8'));

  -- A committed result is independent of cutoff, live friendship or the roster's current version.
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=dungeon_party_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if kind<>'create-dungeon-party' then
    if kind='answer-dungeon-party-invite' then
      select m.party_id into party_id from private.dungeon_party_members m
        where m.id=invite_id and m.owner_id=actor_id and m.gladiator_id=actor_gladiator;
    end if;
    select p.slot_index into target_slot from private.dungeon_parties p where p.id=party_id
      and ((kind in ('answer-dungeon-party-invite','leave-dungeon-party') and exists(
        select 1 from private.dungeon_party_members m where m.party_id=p.id and m.owner_id=actor_id and m.gladiator_id=actor_gladiator))
        or (kind not in ('answer-dungeon-party-invite','leave-dungeon-party') and p.leader_owner_id=actor_id and p.leader_gladiator_id=actor_gladiator));
    if not found then return jsonb_build_object('ok',false,'code','expired'); end if;
  end if;

  perform pg_advisory_xact_lock_shared(1600001,1);
  perform private.lock_dungeon_party_slot(target_slot);
  if kind='create-dungeon-party' then
    select p.* into party_row from private.dungeon_parties p
      where p.leader_gladiator_id=actor_gladiator and p.slot_index=target_slot and p.status='open' for update;
  else
    select p.* into party_row from private.dungeon_parties p where p.id=party_id for update;
    dungeon:=party_row.dungeon_id;
    run_mode:=party_row.dungeon_mode;
    difficulty:=party_row.difficulty;
    minimum_level:=private.dungeon_party_required_level(dungeon);
  end if;
  raid_choice:=private.raid_level(dungeon) is not null;
  if dungeon='ironwake-redoubt' then perform private.lock_dungeon_party_slot(target_slot+1); end if;
  for guard_row in select g.owner_id from public.gladiators g
    where g.id in (actor_gladiator,target_gladiator,party_row.leader_gladiator_id) order by g.id
  loop
    perform pg_advisory_xact_lock(hashtextextended(guard_row.owner_id::text,0));
  end loop;
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=dungeon_party_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform 1 from public.gladiators g where g.id in (actor_gladiator,target_gladiator,party_row.leader_gladiator_id) order by g.id for update;
  if invite_id is not null then
    select m.* into invite_row from private.dungeon_party_members m where m.party_id=party_row.id and m.id=invite_id for update;
  elsif target_gladiator is not null and party_row.id is not null then
    select m.* into invite_row from private.dungeon_party_members m
      where m.party_id=party_row.id and m.gladiator_id=target_gladiator and m.status in ('pending','accepted') for update;
  end if;
  now_ms:=private.planning_now_ms();
  if now_ms>=target_slot*4800000 then return jsonb_build_object('ok',false,'code','afternoon-started'); end if;
  if target_slot is distinct from private.schedule_effective_slot('afternoon',now_ms) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  current_rules:=private.active_rules_version();
  if not private.rules_at_least_v2(current_rules) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if current_rules<>'v4' and input ? 'dungeonMode' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (not raid_choice and private.pve30_dungeon_level(dungeon,current_rules) is null)
    or (raid_choice and current_rules<>'v4') or (dungeon='ironwake-redoubt' and run_mode<>'standard')
    or (run_mode='challenge' and (current_rules<>'v4' or minimum_level<17))
    then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if (kind='create-dungeon-party' or (kind='answer-dungeon-party-invite' and decision='accept'))
    and exists(select 1 from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target_slot and b.status='planned')
    then return jsonb_build_object('ok',false,'code','conflict'); end if;
  if raid_choice and (kind in ('create-dungeon-party','invite-to-dungeon-party') or (kind='answer-dungeon-party-invite' and decision='accept'))
    and not private.raid_admission_enabled(target_slot) then return jsonb_build_object('ok',false,'code','disabled'); end if;
  if kind='create-dungeon-party' or (kind='answer-dungeon-party-invite' and decision='accept') then
    if difficulty='hard' and (raid_choice or not private.hard_mode_available(actor_gladiator,dungeon,target_slot,current_rules))
      then return jsonb_build_object('ok',false,'code','unavailable'); end if;
    if private.raid_slot_conflict(actor_gladiator,target_slot,party_row.id)
      or (dungeon='ironwake-redoubt' and private.raid_slot_conflict(actor_gladiator,target_slot+1,party_row.id))
      then return jsonb_build_object('ok',false,'code','already-in-party'); end if;
    if dungeon='ironwake-redoubt' then
      if private.raid_tournament_conflict(actor_gladiator,target_slot) then return jsonb_build_object('ok',false,'code','tournament-conflict'); end if;
      raid_reason:=private.raid_week_refusal(actor_id,target_slot);
      if raid_reason is not null then return jsonb_build_object('ok',false,'code',raid_reason); end if;
    end if;
  end if;
  if not exists(select 1 from public.gladiators g where g.id=actor_gladiator and g.owner_id=actor_id)
    or not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if kind<>'create-dungeon-party' and party_row.status is distinct from 'open' then
    return jsonb_build_object('ok',false,'code','expired');
  end if;

  if kind in ('create-dungeon-party','invite-to-dungeon-party') then
    select g.owner_id into target_owner from public.gladiators g where g.id=target_gladiator;
    if target_owner is null or target_owner=actor_id or not private.dungeon_party_active(target_gladiator,now_ms)
      or not private.friends_are_accepted(actor_id,target_owner) then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
    if not private.dungeon_party_active(actor_gladiator,now_ms) then return jsonb_build_object('ok',false,'code','not-found'); end if;
    if (select g.level from public.gladiators g where g.id=actor_gladiator)<minimum_level then
      return jsonb_build_object('ok',false,'code','level-required');
    end if;
    if (select g.level from public.gladiators g where g.id=target_gladiator)<minimum_level then
      return jsonb_build_object('ok',false,'code','player-unavailable');
    end if;
    if party_row.id is not null and party_row.dungeon_id=dungeon and party_row.dungeon_mode=run_mode and party_row.difficulty is not distinct from difficulty and invite_row.id is not null then
      result_id:=invite_row.id;
      result_status:=invite_row.status;
    else
      if kind='create-dungeon-party' and exists(select 1 from private.dungeon_party_members m
        where m.gladiator_id=actor_gladiator and m.slot_index=target_slot and m.status='accepted') then
        return jsonb_build_object('ok',false,'code','already-in-party');
      end if;
      if (kind='create-dungeon-party' and party_row.id is not null)
        or (kind='invite-to-dungeon-party' and party_row.version is distinct from expected_version)
        or (select count(*) from private.dungeon_party_members m where m.party_id=party_row.id and m.status in ('pending','accepted'))>=3 then
        return jsonb_build_object('ok',false,'code','conflict');
      end if;
      if exists(select 1 from private.dungeon_party_members m
        where m.gladiator_id=target_gladiator and m.slot_index=target_slot and m.status='accepted') then
        return jsonb_build_object('ok',false,'code','player-unavailable');
      end if;
      day_start:=to_timestamp((now_ms-now_ms%14400000)/1000.0);
      if (select count(*) from private.social_send_limits l where l.sender_id=actor_id and l.kind='dungeon-party'
        and l.event='send' and l.created_at>=day_start and l.created_at<day_start+interval '4 hours')>=6
        or (select count(*) from private.dungeon_party_members m where m.owner_id=target_owner
          and m.slot_index=target_slot and m.status='pending')>=10 then
        return jsonb_build_object('ok',false,'code','daily-limit');
      end if;
      if kind='create-dungeon-party' then
        insert into private.dungeon_parties(leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,created_at_ms,dungeon_mode,difficulty)
          values(actor_gladiator,actor_id,dungeon,target_slot,now_ms,run_mode,difficulty) returning id into party_id;
        insert into private.dungeon_party_members(party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms,accepted_at_ms)
          values(party_id,actor_gladiator,actor_id,target_slot,'accepted',now_ms,now_ms);
      else
        update private.dungeon_parties p set version=p.version+1 where p.id=party_row.id;
      end if;
      insert into private.dungeon_party_members(party_id,gladiator_id,owner_id,slot_index,status,invited_at_ms)
        values(party_id,target_gladiator,target_owner,target_slot,'pending',now_ms) returning id into result_id;
      insert into private.social_send_limits(sender_id,recipient_id,kind,created_at)
        values(actor_id,target_owner,'dungeon-party',to_timestamp(now_ms/1000.0));
      result_status:='pending';
    end if;
  else
    if kind in ('answer-dungeon-party-invite','cancel-dungeon-party-invite')
      and (invite_row.status is distinct from 'pending'
        or (kind='answer-dungeon-party-invite' and (invite_row.owner_id is distinct from actor_id
          or not private.friends_are_accepted(actor_id,party_row.leader_owner_id)))) then
      return jsonb_build_object('ok',false,'code','expired');
    end if;
    if party_row.version is distinct from expected_version then return jsonb_build_object('ok',false,'code','conflict'); end if;
    case kind
      when 'answer-dungeon-party-invite' then
        result_id:=invite_row.id;
        if decision='accept' then
          if exists(select 1 from private.dungeon_party_members m
            where m.gladiator_id=actor_gladiator and m.slot_index=target_slot and m.status='accepted') then
            return jsonb_build_object('ok',false,'code','already-in-party');
          end if;
          if (select g.level from public.gladiators g where g.id=actor_gladiator)<minimum_level then
            return jsonb_build_object('ok',false,'code','level-required');
          end if;
          if not private.dungeon_party_active(actor_gladiator,now_ms)
            or not private.dungeon_party_active(party_row.leader_gladiator_id,now_ms)
            or (select g.level from public.gladiators g where g.id=party_row.leader_gladiator_id)<minimum_level
            or not exists(select 1 from private.dungeon_party_members m
              where m.party_id=party_row.id and m.gladiator_id=party_row.leader_gladiator_id and m.status='accepted')
            or exists(select 1 from private.dungeon_party_members m where m.party_id=party_row.id and m.status='accepted'
              and private.friend_pair_blocked(actor_id,m.owner_id)) then
            return jsonb_build_object('ok',false,'code','player-unavailable');
          end if;
          update private.dungeon_party_members m set status='accepted',accepted_at_ms=now_ms where m.id=invite_row.id;
          result_status:='accepted';
        else
          update private.dungeon_party_members m set status='declined',resolved_at_ms=now_ms where m.id=invite_row.id;
          result_status:='closed';
        end if;
      when 'cancel-dungeon-party-invite' then
        update private.dungeon_party_members m set status='withdrawn',resolved_at_ms=now_ms where m.id=invite_row.id;
        result_id:=invite_row.id;
        result_status:='closed';
      when 'leave-dungeon-party' then
        if actor_gladiator=party_row.leader_gladiator_id then return jsonb_build_object('ok',false,'code','conflict'); end if;
        update private.dungeon_party_members m set status='left',resolved_at_ms=now_ms where m.party_id=party_row.id
          and m.gladiator_id=actor_gladiator and m.owner_id=actor_id and m.status='accepted';
        if not found then return jsonb_build_object('ok',false,'code','expired'); end if;
        result_id:=party_row.id;
        result_status:='closed';
      when 'cancel-dungeon-party' then
        perform private.close_dungeon_party(party_row.id,now_ms);
        result_id:=party_row.id;
        result_status:='cancelled';
    end case;
    if kind<>'cancel-dungeon-party' then update private.dungeon_parties p set version=p.version+1 where p.id=party_row.id; end if;
  end if;

  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('id',result_id,'status',result_status)||private.hard_mode_field(difficulty));
  -- The receipt trigger atomically refuses the entire command at the shared action cap.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gladiator,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  return result;
end $$;

-- Latest source: 50-raids.sql (private.resolve_schedule_slot).
create or replace function private.resolve_schedule_slot(gid uuid,owner uuid,target bigint,rules text,use_rotations boolean)
returns table(schedule_version bigint,choice jsonb,base_choice jsonb,day_choice jsonb,source text,source_revision bigint,
  rotation_day integer,party_id uuid,party_leader boolean,deep_booking_id uuid,deep_week_start bigint)
language plpgsql stable security invoker set search_path='' as $$
declare part text:=private.slot_phase(target); plan private.schedule_rotations%rowtype;
  template record; pinned jsonb; booked private.deep_bookings%rowtype; party record; booked_raid record;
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

  -- A started evening is durable, even if new raid admissions are closed. The private date pin and
  -- rotation remain intact beneath the reservation. A forecast can also show an evening still held
  -- by a planned afternoon. An opened evening boundary requires an actual started afternoon.
  if part='evening' then
    select rr.content,rr.mode,coalesce(dp.version,rb.version) as version into booked_raid
      from private.raid_run_members rm join private.raid_runs rr on rr.id=rm.run_id
      join private.raid_bookings rb on rb.id=rr.booking_id left join private.dungeon_parties dp on dp.id=rb.party_id
      where rm.gladiator_id=gid and rr.start_slot_index=target-1 and rr.content='ironwake-redoubt';
    if found then
      choice:=jsonb_build_object('kind','raid','content',booked_raid.content,'mode',booked_raid.mode,'segment',2);
      source:='raid'; source_revision:=booked_raid.version;
      return next;
      return;
    end if;
  end if;
  if rules='v4' and part in ('afternoon','evening') then
    select rb.content,rb.mode,coalesce(dp.version,rb.version) as version into booked_raid
      from private.raid_slot_claims rc join private.raid_bookings rb on rb.id=rc.booking_id
      left join private.boundaries departure on departure.slot_index=rb.slot_index
      left join private.dungeon_parties dp on dp.id=rb.party_id
      where rc.gladiator_id=gid and rc.slot_index=target and rb.status='planned' and rb.created_at_ms<rb.slot_index*4800000
        and (part='afternoon' or not exists(select 1 from private.boundaries opened where opened.slot_index=target))
        and (case when departure.slot_index is not null then departure.raid_recipe_version=1
          else private.raid_admission_enabled(rb.slot_index) end);
    if found then
      choice:=jsonb_build_object('kind','raid','content',booked_raid.content,'mode',booked_raid.mode,
        'segment',case when part='afternoon' then 1 else 2 end);
      source:='raid'; source_revision:=booked_raid.version;
      return next;
      return;
    end if;
  end if;
  if part='afternoon' and private.rules_at_least_v2(rules) then
    select p.id,p.leader_gladiator_id=gid as is_leader,p.dungeon_id,p.dungeon_mode,p.version,p.difficulty into party
      from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.slot_index=target and m.gladiator_id=gid and m.owner_id=owner
        and m.status='accepted' and m.accepted_at_ms<target*4800000 and p.status='open'
        and private.raid_level(p.dungeon_id) is null;
    if found then
      party_id:=party.id; party_leader:=party.is_leader; source:='party'; source_revision:=party.version;
      choice:=jsonb_build_object('kind','dungeon','dungeonId',party.dungeon_id)
        ||case when rules='v4' then jsonb_build_object('dungeonMode',party.dungeon_mode) else '{}'::jsonb end
        ||private.hard_mode_field(party.difficulty);
    elsif rules='v4' then
      select d.* into booked from private.deep_bookings d where d.owner_id=owner and d.gladiator_id=gid
        and d.slot_index=target and d.status='planned' and d.created_at_ms<target*4800000;
      if found then
        deep_booking_id:=booked.id; deep_week_start:=booked.week_start_ms; source:='deep'; source_revision:=booked.version;
        choice:=jsonb_build_object('kind','deep','depth',booked.depth)||private.hard_mode_field(booked.difficulty);
      end if;
    end if;
  end if;
  return next;
end $$;

-- Latest source: 48-rotations.sql (private.rotation_choice_reason).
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
        or choice-array['kind','dungeonId','dungeonMode','difficulty']<>'{}'::jsonb
        or (choice ? 'difficulty' and (rules<>'v4' or choice->'difficulty' is distinct from '"hard"'::jsonb)) then return 'disabled'; end if;
      required_level:=private.pve30_dungeon_level(choice->>'dungeonId',rules);
      if required_level is null or (choice ? 'dungeonMode' and (rules<>'v4'
        or not coalesce((choice->'dungeonMode') in ('"standard"'::jsonb,'"challenge"'::jsonb),false)
        or (choice->>'dungeonMode'='challenge' and required_level<17))) then return 'disabled'; end if;
    when 'deep' then
      if phase<>'afternoon' or rules<>'v4' or choice-array['kind','depth','difficulty']<>'{}'::jsonb
        or (choice ? 'difficulty' and choice->'difficulty' is distinct from '"hard"'::jsonb)
        or not coalesce((choice->'depth') in ('15'::jsonb,'20'::jsonb,'25'::jsonb,'30'::jsonb),false) then return 'disabled'; end if;
      required_level:=(choice->>'depth')::integer;
    else return 'disabled';
  end case;
  return case when at_level<required_level then 'level' end;
end $$;

-- Latest source: 43-strategy.sql (private.planning_command).
create or replace function private.planning_command(actor_id uuid, operation_id uuid, input jsonb, kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; b public.builds%rowtype; s public.schedules%rowtype;
  now_ms bigint; slot bigint; receipt uuid:=gen_random_uuid(); result jsonb; err text; fee bigint; available bigint;
  inventory jsonb; ids jsonb; next_build jsonb; effective bigint; next_version bigint; required_level integer;
  part record; parts jsonb; next_schedule jsonb; target_priority jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=planning_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'expectedVersion') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (c->>'expectedVersion')::numeric not between 1 and 9007199254740991 or trunc((c->>'expectedVersion')::numeric)<>(c->>'expectedVersion')::numeric
    then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms(); slot:=now_ms/4800000;
  -- A transient processing result is not retained: this exact operation may succeed after catch-up.
  if g.processed_slot_index<slot then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into b from public.builds where gladiator_id=g.id for update;
  select * into s from public.schedules where gladiator_id=g.id for update;
  perform 1 from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  if (c->>'expectedVersion')::bigint <> (case when kind in ('edit-schedule','edit-day-schedule') then s.version else b.version end) then err:='conflict';
  elsif kind='edit-schedule' then
    if (select count(*) from jsonb_object_keys(c))<>5 or not(c ?& array['kind','operationId','expectedVersion','phase','choice'])
      or c->>'phase' is null or c->>'phase' not in ('morning','afternoon','evening') or jsonb_typeof(c->'choice') is distinct from 'object' then err:='invalid';
    -- Arena only in the evening (RULES_V1.schedule.arenaPhases).
    elsif c->'choice'->>'kind'='arena' and c->>'phase'<>'evening' then err:='invalid';
    elsif c->'choice'->>'kind' in ('rest','training','arena') and (select count(*) from jsonb_object_keys(c->'choice'))=1 then null;
    elsif c->'choice'->>'kind'='expedition' and (select count(*) from jsonb_object_keys(c->'choice'))=2 and c->'choice' ? 'expeditionId' then
      required_level:=private.pve30_expedition_level(c->'choice'->>'expeditionId',private.active_rules_version());
      if required_level is null or g.level<required_level then err:='invalid'; end if;
    elsif c->'choice'->>'kind'='dungeon' and c->'choice' ? 'dungeonId' and ((c->'choice') - array['kind','dungeonId','dungeonMode','difficulty'])='{}'::jsonb
      and (not (c->'choice' ? 'dungeonMode') or
        (private.active_rules_version()='v4' and c->'choice'->'dungeonMode' in ('"standard"','"challenge"')
          and (c->'choice'->>'dungeonMode'='standard' or private.pve30_dungeon_level(c->'choice'->>'dungeonId','v4')>=17))) then
      required_level:=private.pve30_dungeon_level(c->'choice'->>'dungeonId',private.active_rules_version());
      if c->>'phase'<>'afternoon' or not private.rules_at_least_v2(private.active_rules_version())
        or required_level is null or g.level<required_level then err:='invalid'; end if;
    else err:='invalid'; end if;
    if err is null then
      effective:=private.schedule_effective_slot(c->>'phase',now_ms); next_version:=s.version+1;
      if c->'choice' ? 'difficulty' and (c->'choice'->'difficulty' is distinct from '"hard"'::jsonb
        or not private.hard_mode_available(g.id,c->'choice'->>'dungeonId',effective,private.active_rules_version())) then
        return jsonb_build_object('ok',false,'code','unavailable'); end if;
      update public.schedules set version=next_version,schedule=jsonb_set(schedule,array[c->>'phase'],c->'choice') where gladiator_id=g.id;
      insert into public.schedule_revisions values(g.id,next_version,c->>'phase',c->'choice',now_ms,effective);
      result:=jsonb_build_object('version',next_version,'receivedAtMs',now_ms,'effectiveSlotIndex',effective,'effectiveAtMs',effective*4800000);
    end if;
  elsif kind='edit-day-schedule' then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','expectedVersion','day'])
      or jsonb_typeof(c->'day') is distinct from 'object' then err:='invalid';
    elsif (select count(*) from jsonb_object_keys(c->'day'))<>3 or not(c->'day' ?& array['morning','afternoon','evening']) then err:='invalid';
    else
      -- Each part's choice exactly as edit-schedule checks one; any refused part refuses the whole day.
      for part in select e.key as phase,e.value as choice from jsonb_each(c->'day') e loop
        if jsonb_typeof(part.choice) is distinct from 'object' then err:='invalid';
        elsif part.choice->>'kind'='arena' and part.phase<>'evening' then err:='invalid';
        elsif part.choice->>'kind' in ('rest','training','arena') and (select count(*) from jsonb_object_keys(part.choice))=1 then null;
        elsif part.choice->>'kind'='expedition' and (select count(*) from jsonb_object_keys(part.choice))=2 and part.choice ? 'expeditionId' then
          required_level:=private.pve30_expedition_level(part.choice->>'expeditionId',private.active_rules_version());
          if required_level is null or g.level<required_level then err:='invalid'; end if;
        elsif part.choice->>'kind'='dungeon' and part.choice ? 'dungeonId' and (part.choice-array['kind','dungeonId','dungeonMode','difficulty'])='{}'::jsonb
          and (not (part.choice ? 'dungeonMode') or
            (private.active_rules_version()='v4' and part.choice->'dungeonMode' in ('"standard"','"challenge"')
              and (part.choice->>'dungeonMode'='standard' or private.pve30_dungeon_level(part.choice->>'dungeonId','v4')>=17))) then
          required_level:=private.pve30_dungeon_level(part.choice->>'dungeonId',private.active_rules_version());
          if part.phase<>'afternoon' or not private.rules_at_least_v2(private.active_rules_version())
            or required_level is null or g.level<required_level then err:='invalid'; end if;
        else err:='invalid'; end if;
        if err is null and part.choice ? 'difficulty' and (part.choice->'difficulty' is distinct from '"hard"'::jsonb
          or not private.hard_mode_available(g.id,part.choice->>'dungeonId',private.schedule_effective_slot(part.phase,now_ms),private.active_rules_version()))
          then err:='unavailable'; end if;
      end loop;
      -- A day with no change is invalid (values are compared, not their key order).
      if err is null and not exists(select 1 from jsonb_each(c->'day') e where e.value is distinct from s.schedule->e.key) then err:='invalid'; end if;
    end if;
    if err is null then
      -- One version for the day; a revision, at its own next occurrence, only for each part whose choice changes.
      next_version:=s.version+1; next_schedule:=s.schedule; parts:='{}'::jsonb;
      for part in select p.phase,c->'day'->p.phase as choice from unnest(array['morning','afternoon','evening']) with ordinality p(phase,n) order by p.n loop
        if part.choice is distinct from s.schedule->part.phase then
          effective:=private.schedule_effective_slot(part.phase,now_ms);
          next_schedule:=jsonb_set(next_schedule,array[part.phase],part.choice);
          insert into public.schedule_revisions values(g.id,next_version,part.phase,part.choice,now_ms,effective);
          parts:=parts||jsonb_build_object(part.phase,jsonb_build_object('effectiveSlotIndex',effective,'effectiveAtMs',effective*4800000));
        else
          parts:=parts||jsonb_build_object(part.phase,null);
        end if;
      end loop;
      update public.schedules set version=next_version,schedule=next_schedule where gladiator_id=g.id;
      result:=jsonb_build_object('version',next_version,'receivedAtMs',now_ms,'parts',parts);
    end if;
  elsif kind='queue-build' then
    -- SQL34 B3: an optional health-potion share, one of 0 (never), 25, 40 and 60; any other value is invalid.
    -- SQL35 section 6: an optional freeReset, exactly true (the free attribute reset); any other value is invalid. The reset needs v3
    -- active and the gladiator's grant unused (public.attribute_resets, read under the account lock): without one it is invalid.
    if c-array['kind','operationId','expectedVersion','classId','stance','allocation','equipment','healthPotionBelow','freeReset','targetPriority']<>'{}'::jsonb
      or (c ? 'targetPriority' and not coalesce(c->'targetPriority' in ('"lowest-health"'::jsonb,'"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false))
      or prep is null or prep='null'::jsonb or (c ? 'healthPotionBelow'
      and not coalesce(c->'healthPotionBelow' in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false))
      or (c ? 'freeReset' and c->'freeReset' is distinct from 'true'::jsonb) then err:='invalid';
    elsif c ? 'targetPriority' and (coalesce(private.active_rules_version(),'') not in ('v3','v4')
      or not exists(select 1 from private.coordinator c0 where c0.singleton and c0.dungeon_targeting_from_slot<=slot+1))
      then return jsonb_build_object('ok',false,'code','unavailable');
    elsif c ? 'freeReset' and (coalesce(private.active_rules_version(),'') not in ('v3','v4')
      or not exists(select 1 from public.attribute_resets r where r.gladiator_id=g.id and r.used_at_ms is null)) then err:='invalid';
    elsif private.active_rules_version()='v4' and (prep->'snapshot'->>'rulesVersion' is distinct from 'v4'
      or not private.pve30_allocation_valid(c->'allocation',g.earned_points)) then err:='invalid';
    else
      select coalesce(jsonb_agg(item order by id),'[]'::jsonb) into inventory from public.item_instances where gladiator_id=g.id;
      if prep->'baseline' is distinct from jsonb_build_object('currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
        'earnedPoints',g.earned_points,'level',g.level,'inventory',inventory) then err:='conflict';
      else
        fee:=(prep->>'fee')::bigint;
        select w.money-coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'
          and r.operation_id is distinct from (b.pending_build->>'operationId')::uuid),0) into available from public.wallets w where w.gladiator_id=g.id;
        -- Fixed class and points: the class and every attribute are compared to the CURRENT build (b.current_build), never to the
        -- pending one, so a pending build may still be revised down to the current values (not below) and cancelled.
        -- SQL35 section 6: with the free reset the class is still fixed, but an attribute may go down to 0 (its floor is zero, in a
        -- revision too), and the points together stay within the points earned.
        if c->>'classId' is distinct from b.current_build->>'classId'
          or (not c ? 'freeReset' and exists(select 1 from jsonb_each(b.current_build->'allocations') a
            where jsonb_typeof(c->'allocation'->a.key) is distinct from 'number' or (c->'allocation'->a.key) < a.value))
          or (c ? 'freeReset' and (exists(select 1 from jsonb_each(b.current_build->'allocations') a
              where jsonb_typeof(c->'allocation'->a.key) is distinct from 'number' or (c->'allocation'->a.key) < '0'::jsonb)
            or (select sum(case when jsonb_typeof(c->'allocation'->a.key)='number' then (c->'allocation'->>a.key)::numeric end)
              from jsonb_each(b.current_build->'allocations') a)>g.earned_points
            -- Fix round 1: a reset build takes at least one point back from the CURRENT build, else it would spend the reset for nothing.
            or not exists(select 1 from jsonb_each(b.current_build->'allocations') a where (c->'allocation'->a.key) < a.value))) then err:='invalid';
        -- No build change costs gold any more (it was fee not in (0,100,200)); a null fee is refused too.
        elsif fee is distinct from 0 then err:='invalid';
        elsif available<fee then err:='insufficient-funds'; end if;
      end if;
    end if;
    if err is null then
      next_version:=b.version+1; effective:=slot+1;
      -- SQL34 B3: the build carries the share sent, else the current build's, else 40 (a build without one is 40).
      next_build:=jsonb_build_object('version',next_version,'classId',c->'classId','stance',c->'stance','allocations',c->'allocation','equipment',c->'equipment',
        'healthPotionBelow',coalesce(to_jsonb((c->>'healthPotionBelow')::numeric::integer),case when coalesce(b.current_build->'healthPotionBelow'
          in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false) then b.current_build->'healthPotionBelow' end,'40'::jsonb));
      -- Omitting the option preserves a prior preference even when its editor is unavailable.
      target_priority:=coalesce(c->'targetPriority',b.pending_build->'build'->'targetPriority',b.current_build->'targetPriority');
      if target_priority is not null then next_build:=next_build||jsonb_build_object('targetPriority',target_priority); end if;
      select coalesce(jsonb_agg(value order by value),'[]'::jsonb) into ids from jsonb_each(c->'equipment') where value<>'null'::jsonb;
      update public.reservations r set status='refunded' where r.gladiator_id=g.id and r.operation_id=(b.pending_build->>'operationId')::uuid and r.status='held';
      delete from public.pending_build_items where gladiator_id=g.id;
      update public.item_instances set item=jsonb_set(item,'{reservation}','null') where gladiator_id=g.id and item->'reservation'->>'kind'='pending-build';
      insert into public.reservations(gladiator_id,operation_id,money,status) values(g.id,planning_command.operation_id,fee,'held');
      insert into public.pending_build_items select value::text::uuid,g.id,planning_command.operation_id from jsonb_array_elements_text(ids);
      update public.item_instances set item=jsonb_set(item,'{reservation}',jsonb_build_object('kind','pending-build','referenceId',planning_command.operation_id))
        where gladiator_id=g.id and id in (select item_id from public.pending_build_items where gladiator_id=g.id) and item->'reservation'='null'::jsonb;
      result:=jsonb_build_object('build',next_build,'effectiveSlotIndex',effective,'reservedMoney',fee,'reservedItemIds',ids,'operationId',operation_id)
        -- SQL35 section 6: a free-reset build says so; private.apply_pending_build spends the grant when it takes effect.
        ||case when c ? 'freeReset' then '{"freeReset":true}'::jsonb else '{}'::jsonb end;
      update public.builds set version=next_version,pending_build=result where gladiator_id=g.id;
      insert into private.pending_build_preparations values(g.id,operation_id,prep->'snapshot',(prep->>'staminaMaximum')::bigint,now_ms)
        on conflict(gladiator_id) do update set operation_id=excluded.operation_id,snapshot=excluded.snapshot,stamina_maximum=excluded.stamina_maximum,received_at_ms=excluded.received_at_ms;
    end if;
  elsif kind='cancel-build' then
    if (select count(*) from jsonb_object_keys(c))<>3 then err:='invalid';
    else
      update public.reservations r set status='refunded' where r.gladiator_id=g.id and r.operation_id=(b.pending_build->>'operationId')::uuid and r.status='held';
      delete from public.pending_build_items where gladiator_id=g.id;
      update public.item_instances set item=jsonb_set(item,'{reservation}','null') where gladiator_id=g.id and item->'reservation'->>'kind'='pending-build';
      delete from private.pending_build_preparations where gladiator_id=g.id;
      update public.builds set version=version+1,pending_build=null where gladiator_id=g.id;
      result:=jsonb_build_object('buildVersion',b.version+1);
    end if;
  else err:='invalid'; end if;
  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;

-- Latest source: 50-raids.sql (private.rotation_calendar_value).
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
          'editable',v_available and effective and c.rotations_off_from_slot is null and g.level>=5 and resolved.source not in ('party','deep','raid'),
          'restReason',case when resolved.choice->>'difficulty'='hard' and not private.hard_mode_available(g.id,
            coalesce(resolved.choice->>'dungeonId',resolved.choice->>'depth'),v_slot,rules) then 'hard-locked'
            when resolved.choice is not null and resolved.source<>'raid' then private.rotation_entry_reason(resolved.choice,part,rules,g.level,resolved.deep_booking_id) end);
      else
        select a.* into v_activity from public.activities a where a.gladiator_id=g.id and a.slot_index=v_slot;
        select s.plan_origin,s.snapshot ? 'dungeonPartyId' into origin,historical_party
          from private.activity_snapshots s where s.activity_id=v_activity.id;
        slot_status:=case when v_activity.status='preparing' or g.processed_slot_index<v_slot then 'processing'
          when v_slot=now_slot then 'running' else 'ended' end;
        slot_value:=jsonb_build_object('slotIndex',v_slot,'phase',part,'choice',v_activity.requested,
          'baseChoice',case when origin is not null then origin->'baseChoice'
            when coalesce(v_activity.requested->>'kind','') not in ('deep','raid') and not coalesce(historical_party,false) then v_activity.requested end,
          'dayChoice',origin->'dayChoice','source',coalesce(origin->>'source',case when v_activity.requested->>'kind' in ('deep','raid') then v_activity.requested->>'kind'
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

-- Latest source: 50-raids.sql (public.rotation_command).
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
  if kind='set-day-override' and wanted%3 in (1,2) then perform private.lock_dungeon_party_slot(wanted); end if;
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
        if choice ? 'difficulty' and not private.hard_mode_unlocked(g.id,choice->>'dungeonId') then
          return jsonb_build_object('ok',false,'code','unavailable'); end if;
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
    if selected_source in ('party','deep','raid') then return jsonb_build_object('ok',false,'code','conflict'); end if;
    select o.pins into date_pins from private.schedule_day_overrides o where o.gladiator_id=g.id and o.game_day_index=wanted/3;
    existing_pin:=date_pins->part->'choice';
    unchanged:=choice is not distinct from existing_pin;
    if not unchanged and choice ? 'difficulty' and not private.hard_mode_available(g.id,choice->>'dungeonId',wanted,'v4')
      then return jsonb_build_object('ok',false,'code','unavailable'); end if;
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

-- Latest source: 50-raids.sql (private.boundary_snapshot).
create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer; selected_party uuid; party_leader boolean; booking_id uuid; booking_week_start bigint; selected record; plan_origin jsonb; raid_cost bigint; raid_segment integer;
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
    insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,schedule_version,status)
      values(m.gladiator_id,target,target*4800000,(target+1)*4800000,choice,schedule_version,'preparing') returning id into activity;
    insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version,plan_origin) values(activity,jsonb_build_object(
      'activityId',activity,'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'cutoffMs',b.cutoff_ms,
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

-- Latest source: 50-raids.sql (private.boundary_check_stamina).
create or replace function private.boundary_check_stamina(target bigint) returns text language plpgsql security invoker set search_path='' as $$
begin
  -- Reject a malformed immutable v2 snapshot before pricing casts or any activity write. Historical v1 omits this field.
  if exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null and private.rules_at_least_v2(s.rules_version)
      and jsonb_typeof(s.snapshot->'trainingAllowed') is distinct from 'boolean') then
    raise exception 'invalid Training allowance snapshot';
  end if;
  with chosen as (
    select a.id,a.gladiator_id,a.slot_index,a.requested,s.snapshot,s.rules_version,case when private.rules_at_least_v2(s.rules_version) and a.requested->>'kind'='training'
      and s.snapshot->'trainingAllowed'='false'::jsonb then 'rest' else a.requested->>'kind' end as kind,
      case when a.requested ? 'difficulty' and (a.requested->'difficulty' is distinct from '"hard"'::jsonb
        or s.snapshot->'hardModeEligible' is distinct from 'true'::jsonb)
        then 'hard-locked'
      when s.plan_origin is not null and a.requested->>'kind' is distinct from 'raid' then private.rotation_entry_reason(a.requested,private.slot_phase(target),s.rules_version,
        (s.snapshot->'starting'->>'level')::bigint,(s.snapshot->>'deepBookingId')::uuid) end as rest_reason
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), priced as (
    -- A validated v2 cost can have an integral decimal spelling (40.0). Keep historical v1 pricing unchanged.
    select c.id,c.kind,c.requested,c.rules_version,c.rest_reason,case
      when c.rest_reason is not null then null
      when c.kind='raid' and ((c.requested->'segment'='1'::jsonb and not private.raid_ready(c.gladiator_id,c.requested,c.slot_index))
        or (c.requested->'segment'='2'::jsonb and not private.raid_continuing(c.gladiator_id,c.slot_index))) then null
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

-- Latest source: 43-strategy.sql (private.grouping_input).
create or replace function private.grouping_input(target bigint,dungeon text,rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with scope as (select split_part(dungeon,':',1) as destination,
    case when split_part(dungeon,':',2)='challenge' or split_part(dungeon,':',3)='challenge' then 'challenge' else 'standard' end as mode,
    nullif(split_part(dungeon,':',2),'')='hard' as hard),
  eligible as (
    select a.id as activity_id,a.gladiator_id,g.name,s.snapshot
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      join public.gladiators g on g.id=a.gladiator_id cross join scope sc
    where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=sc.destination and s.rules_version=rules and coalesce(a.dungeon_mode,'standard')=sc.mode
      and coalesce(s.snapshot->'choice'->>'difficulty'='hard',false)=coalesce(sc.hard,false)
  ), pinned as (
    select array_agg(e.activity_id order by e.activity_id) as activity_ids,
      (array_agg(e.activity_id order by e.activity_id) filter(where e.snapshot->'dungeonPartyLeader'='true'::jsonb))[1] as leader_activity_id
    from eligible e where e.snapshot ? 'dungeonPartyId'
    group by e.snapshot->>'dungeonPartyId' having count(*) between 2 and 3
  ), pins as (
    select jsonb_agg(jsonb_build_object('activityIds',p.activity_ids,'leaderActivityId',p.leader_activity_id)
      order by p.activity_ids[1]) as groups from pinned p
  )
  select jsonb_build_object('kind','dungeon-grouping','slotIndex',target,'dungeonId',split_part(dungeon,':',1),'rulesVersion',rules,
    'entrants',(select coalesce(jsonb_agg(jsonb_build_object('gladiatorId',e.gladiator_id,'activityId',e.activity_id,'name',e.name,
      'level',e.snapshot->'starting'->'level','build',e.snapshot->'build')
      ||case when e.snapshot ? 'dungeonTargetingVersion' then jsonb_build_object('targetPriority',e.snapshot->'targetPriority')
        else '{}'::jsonb end order by e.gladiator_id),'[]'::jsonb) from eligible e))
    ||case when exists(select 1 from private.boundaries b where b.slot_index=target and b.rules_version=rules
      and b.dungeon_targeting_version=1) then '{"dungeonTargetingVersion":1}'::jsonb else '{}'::jsonb end
    ||private.hard_mode_field(case when split_part(dungeon,':',2)='hard' then 'hard' end)
    ||case when split_part(dungeon,':',2)='challenge' or split_part(dungeon,':',3)='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end
    ||case when pins.groups is not null then jsonb_build_object('pinnedParties',jsonb_build_object('version',1,'groups',pins.groups))
      else '{}'::jsonb end
  from pins
$$;

-- Latest source: 42-pve30.sql (private.boundary_pair).
create or replace function private.boundary_pair(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; season bigint; l text; now_ms bigint:=private.planning_now_ms(); seed text; input jsonb; dungeon text; has_arena boolean;
  required_level integer; grouping_key text; run_mode text; hard boolean; humans integer; automatic_humans integer; pool jsonb; chosen uuid[]; used uuid[]:='{}'::uuid[];
begin
  select * into b from private.boundaries where slot_index=target;
  select exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and not (s.snapshot ? 'botDirective')
    and (a.resolved_kind='arena' or (private.rules_at_least_v2(b.rules_version) and a.requested->>'kind'='arena' and a.resolved_kind='rest'))) into has_arena;
  if not has_arena and not exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing'
    and a.resolved_kind='dungeon') then return null; end if;
  if has_arena then
    season:=private.season_index(target);
    if season is null then return 'epoch'; end if;
    for l in select distinct s.snapshot->'starting'->>'league' from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      where a.slot_index=target and a.status='preparing' and not (s.snapshot ? 'botDirective')
        and (a.resolved_kind='arena' or (private.rules_at_least_v2(b.rules_version) and a.requested->>'kind'='arena' and a.resolved_kind='rest'))
        and not exists(select 1 from private.jobs j where j.dedupe_key='pair:'||target||':'||(s.snapshot->'starting'->>'league')) loop
      seed:=encode(extensions.gen_random_bytes(32),'hex');
      input:=jsonb_set(private.pairing_input(target,l,season,b.rules_version),'{tournament,bracketSeed}',
        to_jsonb(encode(extensions.digest(seed||':bracket','sha256'),'hex')));
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('pair','pair:'||target||':'||l,target,null,null,input,seed,b.rules_version,now_ms)
        on conflict (dedupe_key) do nothing;
    end loop;
  end if;
  if private.rules_at_least_v2(b.rules_version) and not exists(select 1 from private.jobs j where j.slot_index=target and j.kind='pair'
    and j.input->>'kind'='dungeon-grouping') then
    -- The coordinator commits all grouping jobs together.
    if b.rules_version='v4' then
      with willing as (
        select a.id,a.requested->>'dungeonId' as dungeon,s.snapshot->>'dungeonPartyId' as pinned_party,
          count(*) over(partition by a.requested->>'dungeonId',s.snapshot->'choice'->>'difficulty',s.snapshot->>'dungeonPartyId') as cohort
        from public.activities a join private.activity_snapshots s on s.activity_id=a.id
        where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon' and a.dungeon_mode='challenge'
      )
      update public.activities a set dungeon_mode='standard',dungeon_challenge_fallback=true
        from willing w where a.id=w.id and w.cohort=1;
    end if;
    -- Resume the same batch, even after one pool has been accepted.
    -- Hardest first gives the only level-12 bot to Troll Hall when eligible. Each dungeon uses the global vacancy cap.
    for dungeon,required_level,run_mode,hard in
      select d.id,d.required_level,m.mode,h.hard from (values (1,'skychain-bastion',27),(2,'ashvault-foundry',22),
        (3,'siltgate-cistern',17),(4,'troll-hall',12),(5,'raider-stronghold',7),(6,'wolf-den',3)) d(priority,id,required_level)
      cross join (values ('standard'),('challenge')) m(mode)
      cross join (values (false),(true)) h(hard)
      where ((d.required_level<17 and m.mode='standard') or (d.required_level>=17 and b.rules_version='v4'))
        and (not h.hard or (b.rules_version='v4' and b.pve_version='pve-v1'))
      order by h.hard,d.priority,m.mode desc loop
      grouping_key:=dungeon||case when hard then ':hard' else '' end||case when run_mode='challenge' then ':challenge' else '' end;
      input:=private.grouping_input(target,grouping_key,b.rules_version);
      humans:=jsonb_array_length(input->'entrants');
      continue when humans=0;
      select humans-coalesce(sum(jsonb_array_length(pin.value->'activityIds')),0)::integer into automatic_humans
        from jsonb_array_elements(input->'pinnedParties'->'groups') pin;
      select coalesce(jsonb_agg(candidate.entry order by candidate.id),'[]'::jsonb),coalesce(array_agg(candidate.id),'{}') into pool,chosen
      from (
        select a.gladiator_id as id,jsonb_build_object('gladiatorId',a.gladiator_id,'activityId',a.id,'name',g.name,
          'level',s.snapshot->'starting'->'level','role',d.role) as entry
        from private.bot_slot_duty d join public.activities a on a.slot_index=d.slot_index and a.gladiator_id=d.gladiator_id
        join private.activity_snapshots s on s.activity_id=a.id join public.gladiators g on g.id=a.gladiator_id
        where run_mode='standard' and d.slot_index=target and d.directive='on-call' and a.status='preparing' and s.rules_version=b.rules_version
          and a.gladiator_id<>all(used) and (s.snapshot->'starting'->>'level')::int>=required_level
          and (s.snapshot->'starting'->'stamina'->>'current')::bigint>=(s.snapshot->'costs'->>'dungeon')::numeric
        -- Selected bots must fit the automatic rosters even when all of them form one strength band.
        order by a.gladiator_id limit least(3*((humans+2)/3)-humans,3*((automatic_humans+2)/3)-automatic_humans)
      ) candidate;
      used:=used||chosen;
      if jsonb_array_length(pool)>0 then input:=input||jsonb_build_object('bots',pool); end if;
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('pair','party:'||target||':'||grouping_key,target,null,null,input,encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,now_ms)
        on conflict (dedupe_key) do nothing;
    end loop;
  end if;
  if exists(select 1 from private.jobs j where j.kind='pair' and j.slot_index=target and j.status='operator') then return 'operator'; end if;
  if exists(select 1 from private.jobs j where j.kind='pair' and j.slot_index=target and j.status<>'completed') then return 'pairing'; end if;
  if has_arena then
    -- Only entries written by accepted complete pairing jobs may promote a preliminary Rest.
    update public.activities a set resolved_kind='tournament',
      stamina_debit=case when private.rules_at_least_v2(t.rules_version) then 0 else (s.snapshot->'costs'->>'tournament')::bigint end,
      fallback=case when private.rules_at_least_v2(t.rules_version) then false else a.fallback end
      from private.tournament_entries e join private.tournaments t on t.id=e.tournament_id join private.activity_snapshots s on s.activity_id=e.activity_id
      where t.slot_index=target and a.id=e.activity_id and a.status='preparing'
        and (a.resolved_kind='arena' or (private.rules_at_least_v2(t.rules_version) and private.rules_at_least_v2(s.rules_version) and a.resolved_kind='rest'));
    if exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing' and a.resolved_kind='arena'
      and not exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.snapshot->>'botDirective'='arena')
      and not exists(select 1 from private.arena_assignment_sides x where x.activity_id=a.id)) then
      raise exception 'unpaired arena entrant';
    end if;
    if exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing' and a.resolved_kind='tournament'
      and not exists(select 1 from private.tournament_entries e where e.activity_id=a.id)) then
      raise exception 'unbracketed tournament entrant';
    end if;
  end if;
  if exists(select 1 from public.activities a where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon'
    and not exists(select 1 from private.bot_slot_duty d where d.slot_index=target and d.gladiator_id=a.gladiator_id and d.directive='on-call')
    and not exists(select 1 from private.dungeon_run_members m where m.activity_id=a.id)) then
    raise exception 'ungrouped dungeon entrant';
  end if;
  return null;
end $$;

-- Latest source: 43-strategy.sql (private.accept_grouping).
create or replace function private.accept_grouping(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; dungeon text; expected jsonb; scoped jsonb; entrant jsonb; pool jsonb; next_bot integer:=0;
  run jsonb; seat jsonb; run_number bigint; seat_number bigint; gid text;
  seen text[]:='{}'::text[]; has_human boolean; has_filler boolean; now_ms bigint;
  mode text; grouping_key text; human_count integer; expected_runs integer; pinned_seats integer; pins jsonb; pin jsonb; pin_size integer; supplied_humans jsonb; targeting jsonb; frozen_targeting jsonb;
begin
  select * into j from private.jobs where id=job;
  if not found or j.kind is distinct from 'pair' or not private.rules_at_least_v2(j.rules_version)
    or j.gladiator_id is not null or j.activity_id is not null or j.slot_index%3<>1
    or j.input->>'kind' is distinct from 'dungeon-grouping' or j.input->'slotIndex' is distinct from to_jsonb(j.slot_index)
    or j.input->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(j.input->'entrants') is distinct from 'array'
    or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'runs') is distinct from 'array' then return false; end if;
  dungeon:=j.input->>'dungeonId';
  mode:=coalesce(j.input->>'dungeonMode','standard');
  grouping_key:=dungeon||case when j.input->>'difficulty'='hard' then ':hard' else '' end||case when mode='challenge' then ':challenge' else '' end;
  pool:=coalesce(j.input->'bots','[]'::jsonb);
  if jsonb_typeof(pool) is distinct from 'array' then return false; end if;
  if private.pve30_dungeon_level(dungeon,j.rules_version) is null or mode not in ('standard','challenge')
    or (j.input ? 'difficulty' and (j.rules_version<>'v4' or j.input->'difficulty' is distinct from '"hard"'::jsonb))
    or (mode='challenge' and (j.rules_version<>'v4' or private.pve30_dungeon_level(dungeon,j.rules_version)<17
      or jsonb_array_length(pool)>0))
    or j.dedupe_key is distinct from 'party:'||j.slot_index||':'||grouping_key
    or result-'runs'<>'{}'::jsonb or jsonb_array_length(result->'runs') not between 1 and jsonb_array_length(j.input->'entrants')
    then return false; end if;

  select to_jsonb(b.dungeon_targeting_version) into frozen_targeting from private.boundaries b
    where b.slot_index=j.slot_index and b.rules_version=j.rules_version;
  targeting:=j.input->'dungeonTargetingVersion';
  if targeting is distinct from frozen_targeting
    or (targeting is not null and (targeting<>'1'::jsonb or j.rules_version not in ('v3','v4'))) then return false; end if;
  -- Retained jobs omit this extension. New pinned jobs must agree with phase-6 survivors.
  if j.input ? 'pinnedParties' then
    if (j.input->'pinnedParties') is distinct from (private.grouping_input(j.slot_index,grouping_key,j.rules_version)->'pinnedParties')
      then return false; end if;
    pins:=j.input->'pinnedParties'->'groups';
    if jsonb_array_length(result->'runs')<jsonb_array_length(pins) then return false; end if;
  end if;

  if mode='challenge' then
    select coalesce(sum(jsonb_array_length(value->'activityIds')),0)::integer into pinned_seats
      from jsonb_array_elements(coalesce(pins,'[]'::jsonb));
    expected_runs:=coalesce(jsonb_array_length(pins),0)+(jsonb_array_length(j.input->'entrants')-pinned_seats+2)/3;
    if jsonb_array_length(result->'runs')<>expected_runs then return false; end if;
  end if;

  -- The job froze names. Compare its identities/builds/levels to the preparing activity snapshots, never the live build or name.
  select coalesce(jsonb_object_agg(value->>'gladiatorId',value),'{}'::jsonb) into expected
    from jsonb_array_elements(j.input->'entrants') where jsonb_typeof(value->'gladiatorId')='string'
      and jsonb_typeof(value->'name')='string';
  if (select count(*) from jsonb_object_keys(expected))<>jsonb_array_length(j.input->'entrants') then return false; end if;
  select coalesce(jsonb_object_agg(a.gladiator_id::text,jsonb_build_object('activityId',a.id,
    'level',s.snapshot->'starting'->'level','build',s.snapshot->'build')
    ||case when s.snapshot ? 'dungeonTargetingVersion' then jsonb_build_object('dungeonTargetingVersion',s.snapshot->'dungeonTargetingVersion',
      'targetPriority',s.snapshot->'targetPriority') else '{}'::jsonb end),'{}'::jsonb) into scoped
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=j.slot_index and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=dungeon and s.rules_version=j.rules_version
      and coalesce(a.dungeon_mode,'standard')=mode
      and s.snapshot->'choice'->'difficulty' is not distinct from j.input->'difficulty';

  -- Validate the whole proposal before the first insert, including a bad seat in a later run.
  for run,run_number in select value,ordinality from jsonb_array_elements(result->'runs') with ordinality loop
    if jsonb_typeof(run) is distinct from 'object' or jsonb_typeof(run->'seats') is distinct from 'array' then return false; end if;
    if run-array['runId','seats','dungeonMode','dungeonTargetingVersion','difficulty']<>'{}'::jsonb
      or run->'difficulty' is distinct from j.input->'difficulty'
      or run->'dungeonTargetingVersion' is distinct from targeting
      or (j.rules_version<>'v4' and run ? 'dungeonMode')
      or (run ? 'dungeonMode' and run->>'dungeonMode' is distinct from mode) or jsonb_array_length(run->'seats')<>3
      or run->'runId' is distinct from to_jsonb('dungeon:'||j.slot_index||':'||grouping_key||':'||run_number) then return false; end if;
    pin:=pins->((run_number-1)::integer);
    pin_size:=coalesce(jsonb_array_length(pin->'activityIds'),0);
    if pin is not null then
      select jsonb_agg(pinned.value->'activityId' order by (pinned.value->>'activityId') collate "C") into supplied_humans
        from jsonb_array_elements(run->'seats') pinned where pinned.value->>'kind'='human';
      if supplied_humans is distinct from pin->'activityIds'
        or (pin->>'leaderActivityId' is not null and run->'seats'->0->>'activityId' is distinct from pin->>'leaderActivityId')
        or (pin_size=2 and run->'seats'->2->>'kind' is distinct from 'hireling') then return false; end if;
    end if;
    has_human:=false;
    human_count:=0;
    has_filler:=false;
    for seat,seat_number in select value,ordinality from jsonb_array_elements(run->'seats') with ordinality loop
      if jsonb_typeof(seat) is distinct from 'object' or seat->'seat' is distinct from to_jsonb(seat_number-1) then return false; end if;
      if seat->>'kind'='human' then
        if has_filler or jsonb_typeof(seat->'gladiatorId') is distinct from 'string' then return false; end if;
        gid:=seat->>'gladiatorId';
        entrant:=expected->gid;
        if entrant is null or gid=any(seen) or seat-array['kind','seat'] is distinct from entrant
          or (scoped->gid)->'dungeonTargetingVersion' is distinct from targeting
          or (targeting is not null and not coalesce(entrant->'targetPriority' in ('"lowest-health"'::jsonb,'"hardest-hitter"'::jsonb,'"fastest-attacker"'::jsonb),false))
          or (targeting is null and entrant ? 'targetPriority')
          or entrant-array['gladiatorId','name'] is distinct from (scoped->gid)-'dungeonTargetingVersion' then return false; end if;
        seen:=array_append(seen,gid);
        has_human:=true;
        human_count:=human_count+1;
      elsif seat->>'kind'='bot' then
        gid:=seat->>'gladiatorId';
        if not has_human or seat ? 'targetPriority' or gid=any(seen) or pool->next_bot is null or seat-array['kind','seat'] is distinct from pool->next_bot
          or not exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
            where a.id::text=seat->>'activityId' and a.gladiator_id::text=gid and a.slot_index=j.slot_index and a.status='preparing'
              and a.resolved_kind in ('rest','training') and s.snapshot->>'botDirective'='on-call' and s.rules_version=j.rules_version)
          then return false; end if;
        seen:=array_append(seen,gid);
        next_bot:=next_bot+1;
        has_filler:=true;
      elsif seat->>'kind'='hireling' then
        if not has_human or (pin is null and next_bot<jsonb_array_length(pool)) or seat-array['kind','seat','role']<>'{}'::jsonb or seat->>'role' is null
          or seat->>'role' not in ('guard','striker','skirmisher') then return false; end if;
        has_filler:=true;
      else return false;
      end if;
    end loop;
    if not has_human or (mode='challenge' and human_count<2) then return false; end if;
  end loop;
  if next_bot<>jsonb_array_length(pool) or cardinality(seen)-next_bot<>jsonb_array_length(j.input->'entrants') then return false; end if;

  now_ms:=private.planning_now_ms();
  for run in select value from jsonb_array_elements(result->'runs') loop
    insert into private.dungeon_runs(run_id,grouping_job_id,slot_index,dungeon_id,seed,assignment,created_at_ms,dungeon_mode)
      values(run->>'runId',j.id,j.slot_index,dungeon,encode(extensions.digest(j.seed||':'||(run->>'runId'),'sha256'),'hex'),run,now_ms,mode);
    insert into private.dungeon_run_members(activity_id,run_id,seat)
      select (value->>'activityId')::uuid,run->>'runId',(ordinality-1)::smallint
      from jsonb_array_elements(run->'seats') with ordinality where value->>'kind'='human';
  end loop;
  -- The accepted pool is immutable. Replace the preliminary Training/Rest price, retaining the original request and snapshot.
  update public.activities a set resolved_kind='dungeon',stamina_debit=(s.snapshot->'costs'->>'dungeon')::numeric::bigint,fallback=false
    from jsonb_array_elements(pool) bot join private.activity_snapshots s on s.activity_id=(bot->>'activityId')::uuid
    where a.id=s.activity_id;
  return true;
end $$;

-- Latest source: 46-roles.sql (private.pve_dungeon_simulation_input).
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
    ||private.hard_mode_field((run).assignment->>'difficulty')
    ||case when (run).dungeon_mode='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end
    ||case when (run).assignment ? 'dungeonTargetingVersion'
      then jsonb_build_object('dungeonTargetingVersion',(run).assignment->'dungeonTargetingVersion') else '{}'::jsonb end
    ||case when b.pve_version is not null then jsonb_build_object('pveVersion',b.pve_version) else '{}'::jsonb end
  from (select 1) requested
  left join private.boundaries b on b.slot_index=(run).slot_index and b.rules_version=rules
$$;

-- Latest source: 46-roles.sql (private.accept_dungeon_result).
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
  member_level bigint; level_limit bigint;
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
          or seat->'targetPriority' is distinct from frozen.snapshot->'targetPriority'
          or frozen.snapshot->'choice'->'difficulty' is distinct from frozen_input->'difficulty')) then return false; end if;
    if j.dedupe_key<>'dungeon:'||run.run_id or j.seed<>run.seed or j.due_at_ms<>anchor.starts_at_ms
      or j.input is distinct from frozen_input
      or jsonb_typeof(result) is distinct from 'object' or result->'runId' is distinct from to_jsonb(run.run_id)
      or result->'rulesVersion' is distinct from to_jsonb(anchor.rules_version)
      or result->'dungeonId' is distinct from to_jsonb(run.dungeon_id) or result->>'catalogVersion' is distinct from
        (case when anchor.rules_version='v4' and private.pve30_dungeon_level(run.dungeon_id,'v4')>=17 then 'v2' else 'v1' end)
      or coalesce(result->>'dungeonMode','standard') is distinct from run.dungeon_mode
      or result->'difficulty' is distinct from frozen_input->'difficulty'
      or (frozen_input ? 'difficulty' and not pve_enabled)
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
      if fight_ordinal=4 and (result->>'catalogVersion'='v2' or frozen_input ? 'difficulty') and exists (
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
      if frozen_input ? 'difficulty' and result->>'catalogVersion'='v1' then
        select (seat.value->>'level')::bigint into member_level from jsonb_array_elements(run.assignment->'seats') seat
          where seat.value->>'activityId'=outcome->>'activityId' and seat.value->>'kind'='human';
        level_limit:=case run.dungeon_id when 'wolf-den' then 8 when 'raider-stronghold' then 12 end;
        if member_level is null or outcome->'overLevel' is distinct from to_jsonb(coalesce(member_level>level_limit,false))
          then return false; end if;
      end if;
      if not private.hard_mode_dungeon_loot_valid(outcome,frozen_input->'difficulty') then return false; end if;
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

-- Latest source: 50-raids.sql (private.accept_job_result).
create or replace function private.accept_job_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; a public.activities%rowtype; p jsonb; stage jsonb; ordinal integer:=0;
  child uuid; previous uuid; terminal uuid; offset_ms bigint; new_content boolean; destination text;
  recipe jsonb; pve_enabled boolean; safe_log jsonb;
begin
  select * into j from private.jobs where id=job;
  if j.input->>'kind'='raid-segment' then return private.raid_accept_segment(job,result); end if;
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
      or result->'difficulty' is distinct from j.input->'choice'->'difficulty'
      or (result ? 'difficulty' and (a.resolved_kind<>'deep' or not pve_enabled or result->'difficulty' is distinct from '"hard"'::jsonb))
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

-- Latest source: 50-raids.sql (public.expedition_settlement_input).
create or replace function public.expedition_settlement_input(activity_id uuid,lease_token uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  select jsonb_build_object('jobId',j.id,'state',o.state,'rewards',p.rewards,'rulesVersion',p.rules_version) into result
    from public.activities a join private.jobs j on j.dedupe_key='settlement:'||a.id
    join public.gladiators g on g.id=a.gladiator_id
    join lateral (
      select e.plan->'rewards' as rewards,e.plan->'rulesVersion' as rules_version
        from private.expedition_plans e where a.resolved_kind in ('expedition','deep') and e.activity_id=a.id
      union all
      select private.hard_mode_dungeon_rewards(g.owner_id,a.slot_index,member.outcome),d.plan->'rulesVersion'
        from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
        join private.dungeon_results d using(run_id)
        cross join lateral jsonb_array_elements(d.plan->'outcomes') member(outcome)
        where a.resolved_kind='dungeon' and m.activity_id=a.id and r.slot_index=a.slot_index
          and r.dungeon_id=a.requested->>'dungeonId'
          and member.outcome->>'activityId'=a.id::text and member.outcome->>'gladiatorId'=a.gladiator_id::text
      union all
      select private.raid_settlement_input(a.id)->'rewards','"v4"'::jsonb
        where a.resolved_kind='raid' and private.raid_settlement_input(a.id) is not null
    ) p on true
    join public.owner_state o on o.owner_id=g.owner_id
    where a.id=expedition_settlement_input.activity_id and j.lease_token=expedition_settlement_input.lease_token and j.status='leased'
      and j.lease_until_ms>private.planning_now_ms();
  return result;
end $$;

-- Latest source: 42-pve30.sql (private.dungeon_rewards).
create or replace function private.dungeon_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb; dungeon jsonb; member_outcome jsonb; expected_rewards jsonb;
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
  update public.gladiators set level=(prepared->'progression'->>'level')::bigint,xp=(prepared->'progression'->>'xp')::bigint where id=g.id;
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

-- Latest source: 42-pve30.sql (private.safe_settlement).
create or replace function private.safe_settlement(value jsonb) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare r jsonb:=value->'rewards'; e jsonb; items jsonb:='[]'::jsonb; expiry jsonb; k text; result jsonb;
  overflow jsonb:='[]'::jsonb; total numeric:=0; dungeon jsonb:=value->'dungeon'; bouts jsonb:='[]'::jsonb; bout_number integer:=0;
begin
  if jsonb_typeof(value) is distinct from 'object' or jsonb_typeof(r) is distinct from 'object'
    or coalesce(value->>'result','') not in ('completed','victory','defeat') or jsonb_typeof(value->'success') is distinct from 'boolean'
    or jsonb_typeof(r->'items') is distinct from 'array' then raise exception 'invalid settlement outcome'; end if;
  foreach k in array array['money','renown','xp','attributePoints','overflowMoney'] loop
    if not private.safe_integer(r->k) then raise exception 'invalid settlement outcome'; end if;
  end loop;
  for e in select * from jsonb_array_elements(r->'items') loop
    if jsonb_typeof(e) is distinct from 'object' or jsonb_typeof(e->'catalogId') is distinct from 'string'
      or jsonb_typeof(e->'catalogVersion') is distinct from 'string' or e->>'catalogId'='' or e->>'catalogVersion'=''
      or (case when e->>'catalogVersion'='v2' then not exists(
        select 1 from private.pve30_item_templates() t where e->'tier'=to_jsonb(t.tier)
          and e->>'catalogId'=t.template||':'||t.tier||':'||(e->>'rarity') and e->'quantity'='1'::jsonb)
        else e->'tier' not in ('1'::jsonb,'5'::jsonb,'10'::jsonb) or e->'tier' is null end)
      or coalesce(e->>'rarity','') not in ('common','uncommon','rare') or not private.safe_integer(e->'quantity',1) then raise exception 'invalid settlement outcome'; end if;
    items:=items||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion','tier',e->'tier','rarity',e->'rarity','quantity',e->'quantity'));
  end loop;
  if jsonb_typeof(value->'replayExpiry') is distinct from 'object' then raise exception 'invalid settlement outcome'; end if;
  if value->'replayExpiry'->>'state'='available' then
    if not private.safe_integer(value->'replayExpiry'->'expiresAtMs') then raise exception 'invalid settlement outcome'; end if;
    expiry:=jsonb_build_object('state','available','expiresAtMs',value->'replayExpiry'->'expiresAtMs');
  elsif value->'replayExpiry'->>'state'='expired' then expiry:=jsonb_build_object('state','expired');
  else raise exception 'invalid settlement outcome'; end if;
  result:=jsonb_build_object('result',value->'result','success',value->'success','replayExpiry',expiry,
    'rewards',jsonb_build_object('money',r->'money','renown',r->'renown','xp',r->'xp','attributePoints',r->'attributePoints','overflowMoney',r->'overflowMoney','items',items));
  if r ? 'overflow' then
    if jsonb_typeof(r->'overflow') is distinct from 'array' then raise exception 'invalid settlement outcome'; end if;
    for e in select * from jsonb_array_elements(r->'overflow') loop
      if jsonb_typeof(e) is distinct from 'object' or jsonb_typeof(e->'catalogId') is distinct from 'string'
        or jsonb_typeof(e->'catalogVersion') is distinct from 'string' or e->>'catalogId'='' or e->>'catalogVersion'=''
        or not private.safe_integer(e->'quantity',1) or not private.safe_integer(e->'unitValue') or not private.safe_integer(e->'money')
        then raise exception 'invalid settlement outcome'; end if;
      if (e->>'quantity')::numeric*(e->>'unitValue')::numeric<>(e->>'money')::numeric then raise exception 'invalid settlement outcome'; end if;
      total:=total+(e->>'money')::numeric;
      overflow:=overflow||jsonb_build_array(jsonb_build_object('catalogId',e->'catalogId','catalogVersion',e->'catalogVersion',
        'quantity',e->'quantity','unitValue',e->'unitValue','money',e->'money'));
    end loop;
    if total<>(r->>'overflowMoney')::numeric then raise exception 'invalid settlement outcome'; end if;
    result:=jsonb_set(result,'{rewards,overflow}',overflow);
  end if;
  if value ? 'ratingDelta' then
    if not private.safe_integer(value->'ratingDelta',-9007199254740991) then raise exception 'invalid settlement outcome'; end if;
    result:=result||jsonb_build_object('ratingDelta',value->'ratingDelta');
  end if;
  if value->>'arenaMode'='unranked' then result:=result||jsonb_build_object('arenaMode','unranked'); end if;
  if r ? 'overflowSalvage' then
    if not private.safe_integer(r->'overflowSalvage') or (r->>'overflowSalvage')::numeric>20 then raise exception 'invalid Salvage conversion'; end if;
    result:=jsonb_set(result,'{rewards,overflowSalvage}',r->'overflowSalvage');
  end if;
  if r ? 'boundOverflow' then
    if jsonb_typeof(r->'boundOverflow') is distinct from 'array' then raise exception 'invalid Salvage conversion'; end if;
    if jsonb_array_length(r->'boundOverflow')>4 or exists(select 1 from jsonb_array_elements(r->'boundOverflow') x
      where jsonb_typeof(x) is distinct from 'object' or x-array['catalogId','catalogVersion','salvage']<>'{}'::jsonb
        or x->>'catalogVersion' is distinct from 'v2' or jsonb_typeof(x->'catalogId') is distinct from 'string'
        or x->'salvage' is null or x->'salvage' not in ('3','4','5')) then raise exception 'invalid Salvage conversion'; end if;
    result:=jsonb_set(result,'{rewards,boundOverflow}',r->'boundOverflow');
  end if;
  if value ? 'deep' then
    if jsonb_typeof(value->'deep') is distinct from 'object' or value->'deep'->'depth' is null
      or value->'deep'->'depth' not in ('15','20','25','30') then raise exception 'invalid Deep outcome'; end if;
    result:=result||jsonb_build_object('deep',jsonb_build_object('depth',value->'deep'->'depth')
      ||private.hard_mode_field(value->'deep'->>'difficulty'));
  end if;
  if value ? 'dungeon' then
    if jsonb_typeof(dungeon) is distinct from 'object'
      or private.pve30_dungeon_level(dungeon->>'id','v4') is null
      or not coalesce(dungeon->'terminalFight' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb),false)
      or jsonb_typeof(dungeon->'partyWon') is distinct from 'boolean' then raise exception 'invalid dungeon outcome'; end if;
    result:=result||jsonb_build_object('dungeon',jsonb_build_object('id',dungeon->'id',
      'terminalFight',dungeon->'terminalFight','partyWon',dungeon->'partyWon')
      ||case when dungeon->>'dungeonMode' in ('standard','challenge') and jsonb_typeof(dungeon->'challengeFallback')='boolean'
        then jsonb_build_object('dungeonMode',dungeon->'dungeonMode','challengeFallback',dungeon->'challengeFallback') else '{}'::jsonb end
      ||private.hard_mode_field(dungeon->>'difficulty'));
  end if;
  -- SQL35 section 4: a v3 evening's bouts as private.arena_rewards writes them: one to three, rounds 1, 2, 3 in order, each with its
  -- opponent's kind, its result, its renown and its nominal rating change.
  if value ? 'bouts' then
    if jsonb_typeof(value->'bouts') is distinct from 'array' then raise exception 'invalid settlement outcome'; end if;
    if jsonb_array_length(value->'bouts') not between 1 and 3 then raise exception 'invalid settlement outcome'; end if;
    for e in select b.value from jsonb_array_elements(value->'bouts') with ordinality b(value,n) order by b.n loop
      bout_number:=bout_number+1;
      if jsonb_typeof(e) is distinct from 'object' or e->'round' is distinct from to_jsonb(bout_number)
        or jsonb_typeof(e->'kind') is distinct from 'string' or e->>'kind' not in ('human','npc','bot')
        or jsonb_typeof(e->'result') is distinct from 'string' or e->>'result' not in ('victory','defeat')
        or not private.safe_integer(e->'renown') or not private.safe_integer(e->'ratingDelta',-9007199254740991) then
        raise exception 'invalid settlement outcome';
      end if;
      bouts:=bouts||jsonb_build_array(jsonb_build_object('round',bout_number,'kind',e->'kind','result',e->'result','renown',e->'renown',
        'ratingDelta',e->'ratingDelta'));
    end loop;
    result:=result||jsonb_build_object('bouts',bouts);
  end if;
  -- SQL35 section 4 (Task 16 fix round 1): a rated v3 evening's rating before it, beside its bouts only.
  if value ? 'ratingBefore' then
    if not (value ? 'bouts') or not private.safe_integer(value->'ratingBefore') then raise exception 'invalid settlement outcome'; end if;
    result:=result||jsonb_build_object('ratingBefore',value->'ratingBefore');
  end if;
  return result;
end $$;

-- Latest source: 50-raids.sql (private.settle_activity_core).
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
  elsif a.resolved_kind='raid' and private.raid_is_afternoon_checkpoint(a.id) then
    perform private.raid_checkpoint_afternoon(a.id);
    update public.activities set status='completed',settled_at_ms=now_ms where id=a.id;
    outcome:=jsonb_build_object('ok',true,'activityId',a.id,'newGrants',0);
  else
    if a.resolved_kind in ('expedition','dungeon','deep','raid') then
      if a.resolved_kind='raid' then settlement:=private.raid_settlement_result(a.id,prepared);
      elsif a.resolved_kind='dungeon' then settlement:=private.dungeon_rewards(a.id,prepared);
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
      settlement:=settlement||jsonb_build_object('deep',jsonb_build_object('depth',a.requested->'depth')
        ||private.hard_mode_field(a.requested->>'difficulty'));
    end if;
    settlement:=private.safe_settlement(settlement)||case when a.resolved_kind='raid'
      then private.json_project(settlement,array['raid','roleXp','pveGearFallback']) else '{}'::jsonb end;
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
    if a.resolved_kind in ('expedition','arena','tournament','dungeon','deep','raid') then
      -- SQL34 B3: the health potions this activity's fights drank (in its stored logs) leave the bag, after the reward plan's
      -- inventory baseline was checked: from the unreserved stacks outside a pending build still held, never a listed one, never
      -- more than are held, never failing the settlement.
      if a.resolved_kind<>'raid' then perform private.consume_health_potions(a.gladiator_id,private.activity_potions_drunk(a.id)); end if;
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
  if not private.raid_is_afternoon_checkpoint(a.id) then delete from public.potion_set_asides released where released.activity_id=a.id; end if;
  update private.jobs set status='completed',result=outcome,completed_at_ms=now_ms where id=j.id;
  update private.job_attempts set finished_at_ms=now_ms,outcome='completed' where job_attempts.job_id=j.id and attempt=j.attempts;
  return outcome;
end $$;

-- Latest source: 50-raids.sql (public.dungeon_parties_read).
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
    select coalesce(jsonb_agg(i.value||jsonb_build_object('dungeonMode',p.dungeon_mode)||private.hard_mode_field(p.difficulty) order by i.n),'[]'::jsonb)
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
    party:=party||(select jsonb_build_object('dungeonMode',p.dungeon_mode)||private.hard_mode_field(p.difficulty) from private.dungeon_parties p where p.id=(party->>'id')::uuid);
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
    ||private.hard_mode_field(p.difficulty)
    ||case when a.published_at_ms<=now_ms and a.rest_reason='hard-locked' then '{"restReason":"hard-locked"}'::jsonb
      when a.published_at_ms<=now_ms and p.difficulty='hard' and a.dungeon_challenge_fallback then '{"challengeFallback":true}'::jsonb
      else '{}'::jsonb end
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

  -- The original departure query owns normal dungeon assignments. Raid reservations use the same public party consent.
  if departure is null or departure->>'dungeonId' in ('ironwake-redoubt','cinder-aerie') then
    select jsonb_build_object('dungeonId',b.content,'slotIndex',b.slot_index,
      'activityId',case when a.published_at_ms<=now_ms and a.resolved_kind='raid' then a.id end,
      'status',case when a.published_at_ms<=now_ms and a.resolved_kind='raid' then 'entering'
        when a.published_at_ms<=now_ms then 'rest' else 'preparing' end)
      into departure
    from private.dungeon_party_members mine join private.raid_bookings b on b.party_id=mine.party_id
    join private.dungeon_parties p on p.id=b.party_id
    left join public.activities a on a.gladiator_id=mine.gladiator_id and a.slot_index=current_slot
    where mine.owner_id=actor_id and mine.gladiator_id=actor_gladiator and mine.status='accepted' and p.status='open'
      and (b.slot_index=current_slot or (b.content='ironwake-redoubt' and b.slot_index=current_slot-1 and b.status='started'
        and exists(select 1 from private.raid_runs r join private.raid_run_members m on m.run_id=r.id
          where r.booking_id=b.id and m.gladiator_id=actor_gladiator)))
    order by b.slot_index desc limit 1;
  end if;
  if departure is null and party is null then
    select jsonb_build_object('dungeonId',p.dungeon_id,'slotIndex',p.slot_index,'activityId',null,'status','cancelled')||private.hard_mode_field(p.difficulty)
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

-- Latest source: 42-pve30.sql (private.project_character).
create or replace function private.project_character(gid uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; b jsonb; a public.activities%rowtype; actor jsonb; silhouettes jsonb; awarded_prestige jsonb;
  resting boolean; idle boolean; card jsonb; registered_bot boolean; off_duty boolean:=false; returns_at bigint; bot_dungeon text;
begin
  select * into g from public.gladiators where id=gid;
  if not found then return; end if;
  select current_build into b from public.builds where gladiator_id=gid;
  if b is null then return; end if;
  -- Only an authoritative published activity is visible. Preparing snapshots remain private.
  select * into a from public.activities where gladiator_id=gid and status<>'preparing'
    and published_at_ms is not null and published_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
    order by slot_index desc limit 1;
  -- Task 23.8: resting in its processed slot, it shows no activity, whatever its latest one was.
  resting:=exists(select 1 from public.character_rests r where r.gladiator_id=gid and r.since_slot<=g.processed_slot_index
    and g.processed_slot_index<=r.through_slot);
  registered_bot:=exists(select 1 from private.bots r where r.gladiator_id=gid);
  if registered_bot then
    select d.directive='off-duty',d.returns_at_ms into off_duty,returns_at from private.bot_slot_duty d
      where d.gladiator_id=gid and d.slot_index=g.processed_slot_index;
    off_duty:=coalesce(off_duty,true);
    if not off_duty and a.resolved_kind='dungeon' then
      select r.dungeon_id into bot_dungeon from private.dungeon_runs r where r.slot_index=a.slot_index
        and r.assignment->'seats' @> jsonb_build_array(jsonb_build_object('kind','bot','activityId',a.id));
    end if;
  end if;
  idle:=resting or off_duty;
  select coalesce(jsonb_agg(silhouette order by silhouette),'[]'::jsonb) into silhouettes from (
    select case split_part(i.item->>'catalogId',':',1)
      when 'sword' then 'weapon-sword' when 'axe' then 'weapon-axe' when 'spear' then 'weapon-spear' when 'bow' then 'weapon-bow'
      when 'round-shield' then 'offhand-shield' when 'leather-hood' then 'head-hood' when 'iron-helmet' then 'head-helmet'
      when 'light-armor' then 'armor-light' when 'heavy-armor' then 'armor-heavy' when 'light-boots' then 'feet-light'
      when 'heavy-boots' then 'feet-heavy' else case when i.item->>'catalogVersion'='v2' then split_part(i.item->>'catalogId',':',1) end end as silhouette
    from public.item_instances i where i.gladiator_id=gid
      and i.id in (select value::uuid from jsonb_each_text(b->'equipment') where value is not null)
  ) equipment where silhouette is not null;
  -- M24: the chosen look, null for the legacy look. M28: the worn title, null for none.
  actor:=jsonb_build_object('gladiatorId',g.id,'name',g.name,'classId',b->'classId','equipmentSilhouettes',silhouettes,'appearance',g.appearance,
    'looks',jsonb_build_object(
      'banner',case
        when (g.look_banner is null or g.look_banner='arena') and exists(
          select 1 from public.owned_cosmetics c where c.gladiator_id=gid and c.catalog_id='banner') then 'arena'
        when g.look_banner in ('supporter','oak-banner','pine-banner','ember-banner') and private.owns_payment_look(g.owner_id,
          case g.look_banner when 'supporter' then 'supporter-banner' else g.look_banner end) then g.look_banner end,
      'pet',case when g.look_pet in ('camp-dog','ember-hound') and private.owns_payment_look(g.owner_id,g.look_pet) then g.look_pet end,
      'skin',case when g.look_skin is not null and private.owns_payment_look(g.owner_id,'skin:'||g.look_skin) then g.look_skin end),
    'title',g.worn_title,'league',g.league,'level',g.level,
    'phase',private.slot_phase(case when idle then g.processed_slot_index else coalesce(a.slot_index,g.processed_slot_index) end),
    'location',case when idle then 'camp' when a.id is null then 'orientation'
      when a.resolved_kind='expedition' then 'expedition:'||(a.requested->>'expeditionId')
      when a.resolved_kind='deep' then 'deep:'||(a.requested->>'depth')
      when a.resolved_kind='dungeon' then 'dungeon:'||coalesce(a.requested->>'dungeonId',bot_dungeon) else a.resolved_kind end,
    'activityId',case when not idle and not (registered_bot and a.resolved_kind='arena') then a.id end,
    'activityStatus',case when idle then 'idle' when a.id is null then 'active' else a.status end,
    'startsAtMs',case when not idle then coalesce(a.starts_at_ms,g.created_at_ms) end,
    'endsAtMs',case when not idle then coalesce(a.ends_at_ms,g.orientation_end_ms) end,'visibleStage',null,'resting',resting);
  if not idle and a.resolved_kind in ('deep','dungeon') then
    actor:=actor||private.hard_mode_field(a.requested->>'difficulty');
  end if;
  if registered_bot then
    actor:=actor||jsonb_build_object('botTeam','ludus-nimbus','botDuty',case when off_duty then 'off-duty' else 'on-duty' end,
      'botReturnsAtMs',returns_at);
  end if;
  insert into public.world_actors(gladiator_id,actor,processed_slot_index) values(gid,actor,g.processed_slot_index)
    on conflict(gladiator_id) do update set actor=excluded.actor,processed_slot_index=excluded.processed_slot_index
    where (world_actors.actor,world_actors.processed_slot_index) is distinct from (excluded.actor,excluded.processed_slot_index);
  -- Task 21: prestige, one entry per season award.
  select coalesce(jsonb_agg(jsonb_build_object('seasonIndex',x.season_index,'league',x.league,'place',x.place,'badge',x.badge,'title',x.title)
    order by x.season_index),'[]'::jsonb) into awarded_prestige from private.season_awards x where x.gladiator_id=gid;
  -- Task 11c: the profile card's build, from the CURRENT build only (never pending_build): the stance, the points and each worn item's
  -- public fields, never its id, owner, origin, binding or reservation; a slot with nothing worn is null.
  card:=jsonb_build_object('stance',b->'stance','allocations',b->'allocations','equipment',
    (select jsonb_object_agg(s.slot,(select jsonb_build_object('catalogId',i.item->'catalogId','catalogVersion',
       i.item->'catalogVersion','tier',i.item->'tier','rarity',i.item->'rarity','stats',i.item->'stats')
       ||case when i.item ? 'upgrade' then jsonb_build_object('upgrade',i.item->'upgrade') else '{}'::jsonb end
       from public.item_instances i where i.gladiator_id=gid and i.id=(b->'equipment'->>s.slot)::uuid))
     from unnest(array['weapon','offHand','head','body','feet']) as s(slot)));
  -- Combined combat strength/league score belongs to Task 16. Never label gear history as that score.
  -- M28: titles_earned, the count of the gladiator's titles (never which, how or when). SQL34 B6: titles, the earned ids sorted by id
  -- (never the award time, source or detail), and achievements, the four counts the Showoff card shows (never a counter's name).
  insert into public.public_profiles(gladiator_id,rating,prestige,build,joined_at_ms,titles_earned,titles,achievements)
    values(gid,g.rating,awarded_prestige,card,g.created_at_ms,(select count(*) from public.gladiator_titles t where t.gladiator_id=gid),
      (select coalesce(jsonb_agg(t.title_id order by t.title_id),'[]'::jsonb) from public.gladiator_titles t where t.gladiator_id=gid),
      jsonb_build_object(
        'arenaWins',coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='arena-wins'),0),
        'dungeonClears',coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='dungeon-clears'),0),
        'expeditionsWon',coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='expeditions-won'),0),
        'bestTournament',case
          when coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='tournament-wins'),0)>=1 then 1
          when coalesce((select c.value from public.title_counters c where c.gladiator_id=gid and c.counter='tournament-finals'),0)>=1 then 2 end))
    on conflict(gladiator_id) do update
    set rating=excluded.rating,prestige=excluded.prestige,build=excluded.build,joined_at_ms=excluded.joined_at_ms,titles_earned=excluded.titles_earned,
      titles=excluded.titles,achievements=excluded.achievements
    where (public_profiles.rating,public_profiles.prestige,public_profiles.build,public_profiles.joined_at_ms,public_profiles.titles_earned,
      public_profiles.titles,public_profiles.achievements)
      is distinct from (excluded.rating,excluded.prestige,excluded.build,excluded.joined_at_ms,excluded.titles_earned,excluded.titles,excluded.achievements);
  -- Task 22 (exception 4b): only new or changed rows reach the upsert; an unchanged row is neither written nor locked.
  insert into public.recent_results(activity_id,gladiator_id,name,reveal_at_ms,summary)
    select p.activity_id,p.gladiator_id,p.name,p.reveal_at_ms,p.summary from (
      select x.id as activity_id,gid as gladiator_id,g.name as name,x.settled_at_ms as reveal_at_ms,jsonb_build_object('activityId',x.id,'resolvedKind',x.resolved_kind,
        'result',x.summary->'result','success',x.summary->'success','settledAtMs',x.settled_at_ms,
        'replayExpiry',case when x.summary->'replayExpiry'->>'state'='available' then jsonb_build_object('state','available','expiresAtMs',x.summary->'replayExpiry'->'expiresAtMs') else jsonb_build_object('state','expired') end)
        ||case when x.resolved_kind='dungeon' then jsonb_build_object('dungeon',jsonb_build_object(
          'id',x.summary->'dungeon'->'id','terminalFight',x.summary->'dungeon'->'terminalFight',
          'partyWon',x.summary->'dungeon'->'partyWon')||private.hard_mode_field(x.summary->'dungeon'->>'difficulty')) else '{}'::jsonb end
        ||case when x.resolved_kind='deep' and jsonb_typeof(x.summary->'deep')='object'
          then jsonb_build_object('deep',x.summary->'deep') else '{}'::jsonb end
        ||case when x.resolved_kind='arena' and x.summary->>'arenaMode'='unranked'
          then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end as summary
      from public.activities x where x.gladiator_id=gid and x.status='completed' and x.summary is not null and x.settled_at_ms is not null
    ) p
    where not exists(select 1 from public.recent_results r where r.activity_id=p.activity_id
      and (r.name,r.summary,r.reveal_at_ms) is not distinct from (p.name,p.summary,p.reveal_at_ms))
    on conflict(activity_id) do update set name=excluded.name,summary=excluded.summary,reveal_at_ms=excluded.reveal_at_ms
    where (recent_results.name,recent_results.summary,recent_results.reveal_at_ms) is distinct from (excluded.name,excluded.summary,excluded.reveal_at_ms);
  -- Task 16: every league-season rating record of the character, as public standings (rating and human counters only).
  insert into public.arena_standings(gladiator_id,league,season_index,name,rating,human_wins,human_losses)
    select r.gladiator_id,r.league,r.season_index,g.name,r.rating,r.human_wins,r.human_losses from private.arena_ratings r where r.gladiator_id=gid
    on conflict(gladiator_id,league,season_index) do update set name=excluded.name,rating=excluded.rating,
      human_wins=excluded.human_wins,human_losses=excluded.human_losses
    where (arena_standings.name,arena_standings.rating,arena_standings.human_wins,arena_standings.human_losses)
      is distinct from (excluded.name,excluded.rating,excluded.human_wins,excluded.human_losses);
end $$;

-- Latest source: 50-raids.sql (public.owner_state).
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
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound') or starts_with(e.sku,'skin:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled;
-- END SQL51 RESTATEMENTS

notify pgrst,'reload schema';
commit;
