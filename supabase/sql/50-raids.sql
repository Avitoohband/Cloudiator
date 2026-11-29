-- Cloudiator 2.0: dated raid reservations, segmented v4 combat and Prince Tavin's rescue.
-- Apply after SQL48 (rotations) and SQL49 (events) in the assembled release source chain.
begin;

alter table private.coordinator add column if not exists raids_from_slot bigint check (raids_from_slot>=1);
alter table private.boundaries add column if not exists raid_recipe_version integer check (raid_recipe_version=1);

create or replace function private.raid_level(content text) returns integer
language sql immutable strict security invoker set search_path='' as $$
  select case content when 'ironwake-redoubt' then 27 when 'cinder-aerie' then 30 end
$$;

create table if not exists private.raid_bookings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  party_id uuid unique references private.dungeon_parties(id) on delete cascade,
  content text not null check (private.raid_level(content) is not null),
  mode text not null,
  slot_index bigint not null check (slot_index between 1 and 1876499843 and slot_index%3=1),
  version integer not null default 1 check (version>0),
  status text not null default 'planned' check (status in ('planned','started','rested','cancelled')),
  created_at_ms bigint not null check (created_at_ms>=0 and created_at_ms<slot_index*4800000),
  check ((content='ironwake-redoubt' and mode in ('solo','party')) or (content='cinder-aerie' and mode in ('standard','challenge'))),
  check ((party_id is null)=(mode='solo'))
);
create index if not exists raid_bookings_owner on private.raid_bookings(owner_id);
create index if not exists raid_bookings_gladiator on private.raid_bookings(gladiator_id);
create index if not exists raid_bookings_slot on private.raid_bookings(slot_index,id);
create unique index if not exists raid_bookings_one_planned on private.raid_bookings(owner_id,slot_index) where status='planned';

create table if not exists private.raid_slot_claims (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  slot_index bigint not null check (slot_index>=1),
  booking_id uuid not null references private.raid_bookings(id) on delete cascade,
  primary key (gladiator_id,slot_index)
);
create index if not exists raid_slot_claims_booking on private.raid_slot_claims(booking_id,slot_index);

create table if not exists private.raid_runs (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null unique references private.raid_bookings(id) on delete cascade,
  start_slot_index bigint not null check (start_slot_index%3=1 and start_slot_index>=1),
  content text not null check (private.raid_level(content) is not null),
  mode text not null,
  week_start_ms bigint not null,
  seed text not null check (seed ~ '^[0-9a-f]{64}$'),
  seats jsonb not null check (jsonb_typeof(seats)='array' and jsonb_array_length(seats) between 1 and 3),
  afternoon jsonb,
  evening jsonb,
  check ((content='ironwake-redoubt' and mode in ('solo','party')) or (content='cinder-aerie' and mode in ('standard','challenge'))),
  check (week_start_ms=private.pve30_week_start(start_slot_index)),
  check (evening is null or (content='ironwake-redoubt' and afternoon is not null))
);
create index if not exists raid_runs_start on private.raid_runs(start_slot_index,id);

create table if not exists private.raid_run_members (
  run_id uuid not null references private.raid_runs(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  seat integer not null check (seat between 0 and 2),
  afternoon_activity_id uuid not null unique references public.activities(id) on delete cascade,
  evening_activity_id uuid unique references public.activities(id) on delete set null,
  quest_ready boolean not null default false,
  primary key (run_id,gladiator_id),
  unique (run_id,seat)
);
create index if not exists raid_run_members_gladiator on private.raid_run_members(gladiator_id,run_id);

create table if not exists private.raid_weeks (
  owner_id uuid not null references auth.users(id) on delete cascade,
  content text not null check (private.raid_level(content) is not null),
  week_start_ms bigint not null,
  starts_used integer not null default 0 check (starts_used between 0 and 2),
  cleared boolean not null default false,
  attempt_reveals_at_ms bigint,
  pending_run_id uuid,
  chest_activity_id uuid,
  primary key (owner_id,content,week_start_ms),
  check ((content='ironwake-redoubt' and chest_activity_id is null) or
    (content='cinder-aerie' and starts_used=0 and not cleared and pending_run_id is null)),
  check (not cleared or (starts_used>0 and pending_run_id is null and attempt_reveals_at_ms is not null))
);
create index if not exists raid_weeks_expiry on private.raid_weeks(week_start_ms,owner_id);

create table if not exists private.raid_quest_progress (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  accepted_at_ms bigint,
  skychain_activity_id uuid,
  rescue_activity_id uuid,
  turned_in_at_ms bigint,
  check (rescue_activity_id is null or (accepted_at_ms is not null and skychain_activity_id is not null)),
  check (turned_in_at_ms is null or (rescue_activity_id is not null and turned_in_at_ms>=accepted_at_ms))
);

do $$
declare relation text;
begin
  foreach relation in array array['raid_bookings','raid_slot_claims','raid_runs','raid_run_members','raid_weeks','raid_quest_progress'] loop
    execute format('alter table private.%I enable row level security',relation);
    execute format('revoke all on table private.%I from public,anon,authenticated,service_role',relation);
    execute format('grant select,insert,delete on table private.%I to service_role',relation);
    execute format('drop policy if exists backend_only on private.%I',relation);
    execute format('create policy backend_only on private.%I to service_role using (true) with check (true)',relation);
  end loop;
end $$;

create or replace function private.raid_final_plan(r private.raid_runs) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case when (r).content='ironwake-redoubt' then (r).evening else (r).afternoon end
$$;

create or replace function private.raid_accept_segment(job uuid,result jsonb) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare j private.jobs%rowtype; r private.raid_runs%rowtype; a public.activities%rowtype; segment integer; stage jsonb;
  frozen_roles jsonb; offsets integer[]; idx integer; limit_idx integer; stages jsonb:='[]'::jsonb;
  previous jsonb; saved jsonb; active jsonb; unit jsonb; member jsonb; outcome jsonb; loot jsonb; cue jsonb; log jsonb;
  expected_crew integer; actual_crew integer; won boolean; boss_entered boolean; paid boolean; prior_cue_ms integer;
  guard_row record; slot_end bigint; end_state boolean; raid_cleared boolean; settled_count integer;
begin
  select x.* into j from private.jobs x where x.id=job;
  if not found or j.kind<>'simulation' or j.rules_version<>'v4' or j.input->>'kind'<>'raid-segment'
    or j.input->'segment' not in ('1','2') then return false; end if;
  select x.* into r from private.raid_runs x where x.id=(j.input->>'runId')::uuid for update;
  if not found or j.seed is distinct from r.seed then return false; end if;
  segment:=(j.input->>'segment')::integer;
  if j.input is distinct from private.raid_segment_input(r,segment) or j.dedupe_key<>('raid:'||r.id||':'||segment)
    or j.slot_index<>r.start_slot_index+segment-1 or j.due_at_ms<>j.slot_index*4800000
    or (segment=1 and r.afternoon is not null) or (segment=2 and (r.content<>'ironwake-redoubt' or r.afternoon is null or r.evening is not null))
    then return false; end if;
  select x.* into a from private.raid_run_members m join public.activities x
    on x.id=case when segment=1 then m.afternoon_activity_id else m.evening_activity_id end
    where m.run_id=r.id and m.seat=0;
  if not found or j.activity_id is distinct from a.id or j.gladiator_id is distinct from a.gladiator_id
    or a.status<>'active' or a.resolved_kind<>'raid' then return false; end if;
  if jsonb_typeof(result) is distinct from 'object'
    or (result-array['runId','recipeVersion','content','mode','segment','stages','carry','outcomes'])<>'{}'::jsonb
    or result->'runId' is distinct from to_jsonb(r.id) or result->'recipeVersion' is distinct from '1'::jsonb
    or result->>'content' is distinct from r.content or result->>'mode' is distinct from r.mode
    or result->'segment' is distinct from to_jsonb(segment) or jsonb_typeof(result->'stages') is distinct from 'array'
    or jsonb_typeof(result->'carry') is distinct from 'object' then return false; end if;
  previous:=case when segment=2 then r.afternoon->'carry' end;
  active:=previous->'units';
  end_state:=coalesce((previous->>'defeated')::boolean,false);
  offsets:=case when r.content='ironwake-redoubt' then array[960000,2400000,3840000,6240000,8640000]
    else array[960000,1920000,2880000,3840000] end;
  idx:=case when segment=1 then 1 else 4 end;
  limit_idx:=case when r.content='cinder-aerie' then 4 when segment=1 then 3 else 5 end;
  slot_end:=a.ends_at_ms-r.start_slot_index*4800000;
  if jsonb_array_length(result->'stages')>limit_idx-idx+1
    or (jsonb_array_length(result->'stages')=0) is distinct from end_state then return false; end if;
  frozen_roles:=private.pve_dungeon_roles(r.seats);
  for stage in select t.value from jsonb_array_elements(result->'stages') t loop
    if end_state or jsonb_typeof(stage) is distinct from 'object'
      or (stage-array['ordinal','offsetMs','won','log','cues'])<>'{}'::jsonb
      or stage->'ordinal' is distinct from to_jsonb(idx) or stage->'offsetMs' is distinct from to_jsonb(offsets[idx])
      or jsonb_typeof(stage->'won') is distinct from 'boolean' or jsonb_typeof(stage->'cues') is distinct from 'array'
      or jsonb_array_length(stage->'cues')>512 then return false; end if;
    log:=private.safe_pve_log(stage->'log',frozen_roles,true,r.content='cinder-aerie' and idx=4);
    won:=log->'winnerSide'='0'::jsonb;
    if coalesce(won,false) is distinct from (stage->>'won')::boolean
      or log->>'rulesVersion' is distinct from 'v4'
      or log->>'battleId' is distinct from (r.id||':fight:'||idx)
      or (log->>'durationMs')::integer+offsets[idx]>slot_end then return false; end if;
    expected_crew:=case when active is null then jsonb_array_length(r.seats)
      else (select count(*) from jsonb_array_elements(active) s where (s->>'hp')::numeric>0) end;
    select count(*) into actual_crew from jsonb_array_elements(log->'participants') p where p->'side'='0'::jsonb;
    if actual_crew<>expected_crew or exists (
      select 1 from jsonb_array_elements(log->'participants') p where p->'side'='0'::jsonb and not exists(
        select 1 from jsonb_array_elements(r.seats) s where p->'seat'=s->'seat' and
          ((s->>'kind'='human' and p->>'role'='gladiator' and p->'id'=s->'gladiatorId'
            and p->'gladiatorId'=s->'gladiatorId' and p->'name'=s->'name')
            or (s->>'kind'='hireling' and p->>'role'='hireling' and p->>'id'='hired:'||(s->>'seat')
              and p->'gladiatorId'='null'::jsonb))
          and (case when active is null then p->'initialHealth'=p->'maxHealth'
            else exists(select 1 from jsonb_array_elements(active) old_unit where old_unit->'id'=p->'id' and old_unit->'hp'=p->'initialHealth') end)))
      then return false; end if;
    if exists(select 1 from jsonb_array_elements(log->'events') e
      join jsonb_array_elements(log->'participants') source on source->'id'=e->'attackerId' and source->>'role'='major'
      join jsonb_array_elements(log->'participants') target on target->'id'=e->'defenderId'
      where e->>'kind'='attack' and (e->>'damage')::numeric>floor((target->>'maxHealth')::numeric*.3)) then return false; end if;
    prior_cue_ms:=-1;
    for cue in select t.value from jsonb_array_elements(stage->'cues') t loop
      if jsonb_typeof(cue) is distinct from 'object' or (cue-array['elapsedMs','cue'])<>'{}'::jsonb
        or not private.safe_integer(cue->'elapsedMs') or (cue->>'elapsedMs')::integer<prior_cue_ms
        or (cue->>'elapsedMs')::integer>(log->>'durationMs')::integer
        or idx<>cardinality(offsets)
        or (r.content='ironwake-redoubt' and coalesce(cue->>'cue','') not in ('chain-warning','chain-sweep'))
        or (r.content='cinder-aerie' and coalesce(cue->>'cue','') not in ('breath-warning','breath','wing-warning','wing-sweep','guard-open','guard-close'))
      then return false; end if;
      prior_cue_ms:=(cue->>'elapsedMs')::integer;
    end loop;
    select jsonb_agg(jsonb_build_object('id',crew.id,'hp',coalesce((
      select case when won and idx<cardinality(offsets) and (log->'finalHp'->>(fighter.n::int-1))::int>0
        then least((fighter.val->>'maxHealth')::int,(log->'finalHp'->>(fighter.n::int-1))::int+floor(
          (fighter.val->>'maxHealth')::double precision*(case when r.content='ironwake-redoubt' then .15 when r.mode='challenge' then .175 else .2 end)::double precision)::int)
        else (log->'finalHp'->>(fighter.n::int-1))::int end
      from jsonb_array_elements(log->'participants') with ordinality fighter(val,n) where fighter.val->>'id'=crew.id),0))
      order by crew.n) into active
      from (select s.n,case when s.val->>'kind'='human' then s.val->>'gladiatorId' else 'hired:'||(s.val->>'seat') end as id
        from jsonb_array_elements(r.seats) with ordinality s(val,n)) crew;
    if not won or not exists(select 1 from jsonb_array_elements(active) s where (s->>'hp')::numeric>0) then end_state:=true; end if;
    stages:=stages||jsonb_build_array(stage||jsonb_build_object('log',log));
    idx:=idx+1;
  end loop;
  if idx<=limit_idx and not end_state then return false; end if;
  if result->'carry'->'units' is distinct from active
    or result->'carry'->'defeated' is distinct from to_jsonb(end_state)
    or jsonb_typeof(result->'carry'->'members') is distinct from 'array' then return false; end if;
  saved:=coalesce(r.afternoon->'stages','[]'::jsonb)||stages;
  raid_cleared:=coalesce(saved->-1->'ordinal'=to_jsonb(cardinality(offsets)) and saved->-1->'won'='true'::jsonb,false);
  expected_crew:=(select count(*) from jsonb_array_elements(r.seats) s where s->>'kind'='human');
  if jsonb_array_length(result->'carry'->'members')<>expected_crew then return false; end if;
  for unit in select t.value from jsonb_array_elements(r.seats) t where t.value->>'kind'='human' loop
    select a0.value into member from jsonb_array_elements(result->'carry'->'members') a0
      where a0.value->'gladiatorId'=unit->'gladiatorId';
    if member->'activityId' is distinct from unit->'activityId'
      or (member-array['gladiatorId','activityId','entered','won','potionsUsed'])<>'{}'::jsonb
      or member->'entered' is distinct from coalesce((select jsonb_agg(s->'ordinal' order by s->'ordinal')
        from jsonb_array_elements(saved) s where (s->'log'->'participants') @> jsonb_build_array(jsonb_build_object('id',unit->'gladiatorId'))),'[]'::jsonb)
      or member->'won' is distinct from coalesce((select jsonb_agg(s->'ordinal' order by s->'ordinal')
        from jsonb_array_elements(saved) s where s->'won'='true'::jsonb
          and (s->'log'->'participants') @> jsonb_build_array(jsonb_build_object('id',unit->'gladiatorId'))),'[]'::jsonb)
      or member->'potionsUsed' is distinct from to_jsonb((select count(*) from jsonb_array_elements(saved) s
        cross join lateral jsonb_array_elements(s->'log'->'events') e where e->>'kind'='potion' and e->'drinkerId'=unit->'gladiatorId'))
      or (member->>'potionsUsed')::int>coalesce((unit->'healthPotion'->>'count')::int,0)
      or exists(select 1 from jsonb_array_elements(saved) s cross join lateral jsonb_array_elements(s->'log'->'events') e
        where e->>'kind'='potion' and e->'drinkerId'=unit->'gladiatorId'
          and e->'belowPercent' is distinct from unit->'healthPotion'->'belowPercent') then return false; end if;
    if segment=1 and r.content='ironwake-redoubt' then continue; end if;
    if jsonb_typeof(result->'outcomes') is distinct from 'array' or jsonb_array_length(result->'outcomes')<>expected_crew then return false; end if;
    select a0.value into outcome from jsonb_array_elements(result->'outcomes') a0
      where a0.value->'gladiatorId'=unit->'gladiatorId';
    if (outcome-array['bossEntered','result','rewards']) is distinct from member then return false; end if;
    boss_entered:=(member->'entered') @> jsonb_build_array(cardinality(offsets));
    paid:=raid_cleared and (case when r.content='ironwake-redoubt' then jsonb_array_length(member->'entered')>0 else boss_entered end);
    if outcome->'bossEntered' is distinct from to_jsonb(boss_entered)
      or outcome->>'result' is distinct from (case when paid then 'victory' else 'defeat' end) then return false; end if;
    loot:=outcome->'rewards';
    if paid then
      if (loot-array['xp','money','loot'])<>'{}'::jsonb
        or loot->'xp' is distinct from to_jsonb(case when r.content='ironwake-redoubt' then 1250 else 0 end)
        or loot->'money' is distinct from to_jsonb(case when r.content='ironwake-redoubt' then 75 else 60 end)
        or private.pve30_valid_loot(loot->'loot',private.raid_level(r.content),8,1) is not true then return false; end if;
    elsif loot is distinct from '{"xp":0,"money":0,"loot":[]}'::jsonb then return false; end if;
  end loop;
  if segment=1 and r.content='ironwake-redoubt' and result ? 'outcomes' then return false; end if;
  if segment=2 then
    -- All accounts are fenced before closing the weekly attempt. A later admission sees the committed clear immediately.
    for guard_row in select g.owner_id from private.raid_run_members m join public.gladiators g on g.id=m.gladiator_id
      where m.run_id=r.id order by m.gladiator_id loop
      perform pg_advisory_xact_lock(hashtextextended(guard_row.owner_id::text,0));
    end loop;
    if j.status<>'leased' or j.lease_until_ms<=private.planning_now_ms() then return false; end if;
    update private.raid_weeks w set pending_run_id=null,cleared=raid_cleared,
      attempt_reveals_at_ms=a.ends_at_ms from private.raid_run_members m
      join public.gladiators g on g.id=m.gladiator_id where m.run_id=r.id and w.owner_id=g.owner_id
      and w.content=r.content and w.week_start_ms=r.week_start_ms and w.pending_run_id=r.id;
    get diagnostics settled_count=row_count;
    if settled_count<>expected_crew then raise exception 'missing raid weekly checkpoint'; end if;
    update private.raid_runs x set evening=result||jsonb_build_object('stages',stages) where x.id=r.id;
  else
    if j.status<>'leased' or j.lease_until_ms<=private.planning_now_ms() then return false; end if;
    update private.raid_runs x set afternoon=result||jsonb_build_object('stages',stages) where x.id=r.id;
  end if;
  return true;
exception when data_exception then return false;
end $$;
grant update(status,version) on private.raid_bookings to service_role;
grant update(afternoon,evening) on private.raid_runs to service_role;
grant update(evening_activity_id) on private.raid_run_members to service_role;
grant update(starts_used,cleared,attempt_reveals_at_ms,pending_run_id,chest_activity_id) on private.raid_weeks to service_role;
grant update(accepted_at_ms,skychain_activity_id,rescue_activity_id,turned_in_at_ms) on private.raid_quest_progress to service_role;

insert into private.home_trophies(trophy_id,title_id,display_order)
  values('aerie-rescuer','aerie-rescuer',8) on conflict(trophy_id) do nothing;

create or replace function private.raid_admission_enabled(target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select private.active_rules_version()='v4' and exists(select 1 from private.coordinator c
    where c.singleton and target>=c.raids_from_slot and target>=c.pve_roles_from_slot)
$$;

create or replace function private.raid_week_refusal(owner uuid,target bigint) returns text
language sql stable security invoker set search_path='' as $$
  select case when w.pending_run_id is not null or w.attempt_reveals_at_ms>least(target*4800000,private.planning_now_ms()) then 'processing'
    when w.cleared then 'raid-cleared' when w.starts_used>=2 then 'raid-attempts-used' end
  from private.raid_weeks w where w.owner_id=owner and w.content='ironwake-redoubt'
    and w.week_start_ms=private.pve30_week_start(target)
$$;

create or replace function private.raid_slot_conflict(gid uuid,target bigint,party uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    where c.gladiator_id=gid and c.slot_index=target and (party is null or b.party_id is distinct from party))
$$;

create or replace function private.raid_tournament_conflict(gid uuid,target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.tournament_entries e join private.tournaments t on t.id=e.tournament_id
    where e.gladiator_id=gid and t.slot_index=target+1)
$$;

create or replace function private.raid_add_claims(booking uuid,gid uuid,first_slot bigint,content text) returns void
language sql volatile security invoker set search_path='' as $$
  insert into private.raid_slot_claims(gladiator_id,slot_index,booking_id)
    select gid,s,booking from generate_series(first_slot,first_slot+case when content='ironwake-redoubt' then 1 else 0 end) s
  on conflict(gladiator_id,slot_index) do nothing
$$;

-- M43 party and member triggers are called inside its established slot/account guards (also from a Friends block).
create or replace function private.raid_party_changed() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.raid_level(new.dungeon_id) is null then return new; end if;
  if tg_op='INSERT' then
    insert into private.raid_bookings(owner_id,gladiator_id,party_id,content,mode,slot_index,created_at_ms)
      values(new.leader_owner_id,new.leader_gladiator_id,new.id,new.dungeon_id,
        case when new.dungeon_id='ironwake-redoubt' then 'party' else new.dungeon_mode end,new.slot_index,new.created_at_ms);
  elsif old.status='open' and new.status='cancelled' then
    delete from private.raid_slot_claims c using private.raid_bookings b where c.booking_id=b.id and b.party_id=new.id and b.status='planned';
    update private.raid_bookings b set status='cancelled',version=b.version+1 where b.party_id=new.id and b.status='planned';
  end if;
  return new;
end $$;

-- Link the evening to the accepted afternoon seat even after the booking's admission flag is switched off.
create or replace function private.raid_continuing(gid uuid,target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_run_members m join private.raid_runs r on r.id=m.run_id
    where m.gladiator_id=gid and r.content='ironwake-redoubt' and r.start_slot_index=target-1)
$$;

create or replace function private.raid_ready(gid uuid,choice jsonb,target bigint) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    join public.gladiators g on g.id=c.gladiator_id
    where c.gladiator_id=gid and c.slot_index=target and b.slot_index=target and b.status='planned'
      and b.content=choice->>'content' and b.mode=choice->>'mode' and g.level>=private.raid_level(b.content)
      and (b.content<>'ironwake-redoubt' or (private.raid_week_refusal(g.owner_id,target) is null
        and not private.raid_tournament_conflict(g.id,target))))
$$;

-- Called once, under all participating account guards, after affordability and before any slot debit.
create or replace function private.raid_start_bookings(target bigint) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare bk private.raid_bookings%rowtype; members jsonb; seats jsonb; created_run_id uuid; n integer; hired text; week_ms bigint;
begin
  if target%3=2 then
    update private.raid_run_members m set evening_activity_id=a.id
    from private.raid_runs r,public.activities a where r.id=m.run_id and r.content='ironwake-redoubt'
      and r.start_slot_index=target-1 and a.gladiator_id=m.gladiator_id and a.slot_index=target
      and a.resolved_kind='raid' and m.evening_activity_id is null;
    return;
  end if;
  if target%3<>1 then return; end if;
  week_ms:=private.pve30_week_start(target);
  for bk in select b.* from private.raid_bookings b where b.slot_index=target and b.status='planned' order by b.id loop
    select coalesce(jsonb_agg(h.seat order by h.n),'[]'::jsonb) into members from (
      select row_number() over(order by (a.gladiator_id=bk.gladiator_id) desc,a.gladiator_id)-1 as n,
        jsonb_build_object('kind','human','activityId',a.id,'gladiatorId',a.gladiator_id,'name',g.name,
          'level',s.snapshot->'starting'->'level','build',s.snapshot->'build',
          'pve',coalesce(s.snapshot->'pve','{"version":"pve-v1","role":null}'::jsonb),
          'targetPriority',coalesce(s.snapshot->'targetPriority','"lowest-health"'::jsonb))
          ||case when s.snapshot ? 'healthPotion' then jsonb_build_object('healthPotion',s.snapshot->'healthPotion') else '{}'::jsonb end as seat
      from private.raid_slot_claims c join public.activities a on a.gladiator_id=c.gladiator_id and a.slot_index=c.slot_index
      join private.activity_snapshots s on s.activity_id=a.id join public.gladiators g on g.id=a.gladiator_id
      where c.booking_id=bk.id and c.slot_index=target and a.resolved_kind='raid'
    ) h;
    n:=jsonb_array_length(members);
    if (bk.mode='solo' and n<>1) or (bk.mode<>'solo' and n not between 2 and 3) then
      update public.activities a set resolved_kind='rest',fallback=true,stamina_debit=0
        from private.raid_slot_claims c where c.booking_id=bk.id and a.gladiator_id=c.gladiator_id
          and a.slot_index=target and c.slot_index=target and a.resolved_kind='raid';
      update private.raid_bookings b set status='rested' where b.id=bk.id;
      delete from private.raid_slot_claims c where c.booking_id=bk.id;
      continue;
    end if;
    select jsonb_agg(h.value||jsonb_build_object('seat',h.ord-1) order by h.ord) into seats
      from jsonb_array_elements(members) with ordinality h(value,ord);
    if n=2 then
      select h.role into hired from (values (1,'guard','defensive'),(2,'striker','offensive'),(3,'skirmisher','balanced')) h(ord,role,stance)
      where not exists(select 1 from jsonb_array_elements(seats) s where s->'build'->>'stance'=h.stance)
      order by h.ord limit 1;
      seats:=seats||jsonb_build_array(jsonb_build_object('kind','hireling','seat',2,'role',hired));
    end if;
    created_run_id:=gen_random_uuid();
    insert into private.raid_runs(id,booking_id,start_slot_index,content,mode,week_start_ms,seed,seats)
      values(created_run_id,bk.id,target,bk.content,bk.mode,week_ms,encode(extensions.digest('raid:'||created_run_id::text,'sha256'),'hex'),seats);
    insert into private.raid_run_members(run_id,gladiator_id,seat,afternoon_activity_id,quest_ready)
      select created_run_id,(h->>'gladiatorId')::uuid,(h->>'seat')::integer,(h->>'activityId')::uuid,
        bk.content='cinder-aerie' and private.raid_quest_step((h->>'gladiatorId')::uuid)=2
      from jsonb_array_elements(seats) h where h->>'kind'='human';
    if bk.content='ironwake-redoubt' then
      insert into private.raid_weeks as w(owner_id,content,week_start_ms,starts_used,pending_run_id)
        select g.owner_id,bk.content,week_ms,1,created_run_id from private.raid_run_members m join public.gladiators g on g.id=m.gladiator_id
        where m.run_id=created_run_id
      on conflict(owner_id,content,week_start_ms) do update set starts_used=w.starts_used+1,pending_run_id=excluded.pending_run_id,
        attempt_reveals_at_ms=null
        where w.starts_used<2 and not w.cleared and w.pending_run_id is null;
      if exists(select 1 from private.raid_run_members m join public.gladiators g on g.id=m.gladiator_id
        where m.run_id=created_run_id and not exists(select 1 from private.raid_weeks w
          where w.owner_id=g.owner_id and w.content=bk.content and w.week_start_ms=week_ms and w.pending_run_id=created_run_id)) then
        raise exception 'raid attempt not bound';
      end if;
    end if;
    update private.raid_bookings b set status='started' where b.id=bk.id;
    delete from private.raid_slot_claims c where c.booking_id=bk.id and (c.slot_index=target or not exists(
      select 1 from private.raid_run_members m where m.run_id=created_run_id and m.gladiator_id=c.gladiator_id));
  end loop;
  return;
end $$;

create or replace function private.raid_segment_input(r private.raid_runs,segment integer) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('kind','raid-segment','recipeVersion',1,'content',(r).content,'mode',(r).mode,
    'segment',segment,'startSlotIndex',(r).start_slot_index,'slotIndex',(r).start_slot_index+segment-1,
    'runId',(r).id,'rulesVersion','v4','seed',(r).seed,'seats',(r).seats)
    ||case when segment=2 then jsonb_build_object('carry',(r).afternoon->'carry') else '{}'::jsonb end
$$;

create or replace function private.raid_prepare_jobs(activity uuid,terminal uuid) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare r private.raid_runs%rowtype; a public.activities%rowtype; anchor uuid; anchor_gladiator uuid; segment integer; simulation uuid;
begin
  select * into a from public.activities x where x.id=activity;
  select x.* into r from private.raid_run_members m join private.raid_runs x on x.id=m.run_id
    where a.id in (m.afternoon_activity_id,m.evening_activity_id);
  if not found then raise exception 'unbound raid activity'; end if;
  segment:=case when a.slot_index=r.start_slot_index then 1 else 2 end;
  select case when segment=1 then m.afternoon_activity_id else m.evening_activity_id end,m.gladiator_id
    into anchor,anchor_gladiator from private.raid_run_members m where m.run_id=r.id and m.seat=0;
  if anchor is null or (segment=2 and r.afternoon is null) then raise exception 'raid segment not ready'; end if;
  insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
    values('simulation','raid:'||r.id||':'||segment,a.slot_index,anchor_gladiator,anchor,
      private.raid_segment_input(r,segment),r.seed,'v4',a.starts_at_ms) on conflict(dedupe_key) do nothing;
  select j.id into simulation from private.jobs j where j.dedupe_key='raid:'||r.id||':'||segment;
  insert into private.job_dependencies(job_id,prerequisite_id) values(terminal,simulation) on conflict do nothing;
end $$;

create or replace function private.raid_member_changed() returns trigger
language plpgsql security invoker set search_path='' as $$
declare booking private.raid_bookings%rowtype;
begin
  select * into booking from private.raid_bookings b where b.party_id=new.party_id and b.status='planned';
  if not found then return new; end if;
  if new.status='accepted' then
    perform private.raid_add_claims(booking.id,new.gladiator_id,booking.slot_index,booking.content);
  elsif tg_op='UPDATE' and old.status='accepted' then
    delete from private.raid_slot_claims c where c.booking_id=booking.id and c.gladiator_id=new.gladiator_id;
  end if;
  return new;
end $$;

drop trigger if exists raid_party_changed on private.dungeon_parties;
create trigger raid_party_changed after insert or update of status on private.dungeon_parties
  for each row execute function private.raid_party_changed();
drop trigger if exists raid_member_changed on private.dungeon_party_members;
create trigger raid_member_changed after insert or update of status on private.dungeon_party_members
  for each row execute function private.raid_member_changed();

create or replace function private.raid_quest_step(gid uuid) returns integer
language sql stable security invoker set search_path='' as $$
  select coalesce((select case when q.turned_in_at_ms is not null then 4 when q.rescue_activity_id is not null then 3
    when q.accepted_at_ms is not null and q.skychain_activity_id is not null then 2
    when q.accepted_at_ms is not null then 1 else 0 end from private.raid_quest_progress q where q.gladiator_id=gid),0)
$$;

create or replace function private.raid_skychain_proof(activity uuid,gid uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.dungeon_run_members m
    join private.dungeon_runs r using(run_id) join private.dungeon_results d using(run_id)
    cross join lateral jsonb_array_elements(d.plan->'outcomes') e
    where m.activity_id=activity and r.dungeon_id='skychain-bastion' and e->>'activityId'=activity::text
      and e->>'gladiatorId'=gid::text and (e->'won') @> '[4]'::jsonb)
$$;

create or replace function private.raid_record_skychain() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.raid_skychain_proof(new.id,new.gladiator_id) then
    insert into private.raid_quest_progress(gladiator_id,skychain_activity_id) values(new.gladiator_id,new.id)
      on conflict(gladiator_id) do update set skychain_activity_id=excluded.skychain_activity_id
      where private.raid_quest_progress.skychain_activity_id is null;
  end if;
  return new;
end $$;
drop trigger if exists raid_record_skychain on public.activities;
create trigger raid_record_skychain after update of status on public.activities
  for each row when (old.status is distinct from 'completed' and new.status='completed' and new.resolved_kind='dungeon'
    and (new.requested->>'dungeonId')='skychain-bastion') execute function private.raid_record_skychain();

insert into private.raid_quest_progress(gladiator_id,skychain_activity_id)
  select distinct on (a.gladiator_id) a.gladiator_id,a.id from public.activities a
  where a.status='completed' and a.resolved_kind='dungeon' and (a.requested->>'dungeonId')='skychain-bastion'
    and private.raid_skychain_proof(a.id,a.gladiator_id)
  order by a.gladiator_id,a.slot_index,a.id
on conflict(gladiator_id) do update set skychain_activity_id=excluded.skychain_activity_id
  where private.raid_quest_progress.skychain_activity_id is null;

create or replace function public.raids_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare g public.gladiators%rowtype; booked private.raid_bookings%rowtype; quest private.raid_quest_progress%rowtype;
  prior public.operation_receipts%rowtype; now_ms bigint; target bigint; digest bytea; receipt uuid:=gen_random_uuid();
  command jsonb:=input; action text:=input->>'kind'; keys text[]; reason text; value jsonb; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(command) is distinct from 'object'
    or command->>'operationId' is distinct from operation_id::text then return jsonb_build_object('ok',false,'code','invalid'); end if;
  keys:=case action when 'plan-solo-raid' then array['slotIndex'] when 'cancel-raid' then array['slotIndex','expectedVersion']
    when 'accept-quest' then array['questId'] when 'finish-quest' then array['questId'] end;
  if keys is null or not (command ?& keys) or (command-(keys||array['kind','operationId']))<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid'); end if;
  if action in ('plan-solo-raid','cancel-raid') then
    if not private.safe_integer(command->'slotIndex',1) or (command->>'slotIndex')::numeric>1876499843
      or (action='cancel-raid' and not private.safe_integer(command->'expectedVersion',1)) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(command->>'slotIndex')::numeric::bigint;
    if target%3<>1 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  elsif command->>'questId' is distinct from 'save-prince-tavin' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  digest:=sha256(convert_to(command::text,'UTF8'));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=raids_command.operation_id;
  if found then
    if prior.request_digest is distinct from digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform pg_advisory_xact_lock_shared(1600001,1);
  if target is not null then
    perform private.lock_dungeon_party_slot(target);
    perform private.lock_dungeon_party_slot(target+1);
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=raids_command.operation_id;
  if found then
    if prior.request_digest is distinct from digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  select * into g from public.gladiators x where x.owner_id=actor_id for update;
  if not found or not private.friend_eligible(g.id) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if target is not null then
    if now_ms>=target*4800000 then return jsonb_build_object('ok',false,'code','afternoon-started'); end if;
    if target is distinct from private.schedule_effective_slot('afternoon',now_ms) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if action='cancel-raid' then
      select b.* into booked from private.raid_bookings b where b.owner_id=actor_id and b.slot_index=target
        and b.mode='solo' and b.status='planned' for update;
      if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
      if booked.version<>(command->>'expectedVersion')::numeric then return jsonb_build_object('ok',false,'code','conflict'); end if;
      update private.raid_bookings b set status='cancelled',version=b.version+1 where b.id=booked.id returning * into booked;
      delete from private.raid_slot_claims c where c.booking_id=booked.id;
    else
      if not private.raid_admission_enabled(target) then return jsonb_build_object('ok',false,'code','disabled'); end if;
      if g.level<27 then return jsonb_build_object('ok',false,'code','level-required'); end if;
      if not private.dungeon_party_active(g.id,now_ms) then return jsonb_build_object('ok',false,'code','not-found'); end if;
      reason:=private.raid_week_refusal(actor_id,target);
      if reason is not null then return jsonb_build_object('ok',false,'code',reason); end if;
      if private.raid_tournament_conflict(g.id,target) then return jsonb_build_object('ok',false,'code','tournament-conflict'); end if;
      if private.raid_slot_conflict(g.id,target,null) or private.raid_slot_conflict(g.id,target+1,null) or exists(
        select 1 from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target and b.status='planned')
        or exists(select 1 from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
          where m.gladiator_id=g.id and m.slot_index=target and m.status='accepted' and p.status='open') then
        return jsonb_build_object('ok',false,'code','already-in-party'); end if;
      insert into private.raid_bookings(owner_id,gladiator_id,content,mode,slot_index,created_at_ms)
        values(actor_id,g.id,'ironwake-redoubt','solo',target,now_ms) returning * into booked;
      perform private.raid_add_claims(booked.id,g.id,target,booked.content);
    end if;
    value:=jsonb_build_object('slotIndex',target,'version',booked.version,'status',booked.status);
  else
    if action='accept-quest' then
      if g.level<27 then return jsonb_build_object('ok',false,'code','level-required'); end if;
      if not private.raid_admission_enabled(private.schedule_effective_slot('afternoon',now_ms)) then
        return jsonb_build_object('ok',false,'code','disabled'); end if;
      insert into private.raid_quest_progress(gladiator_id,accepted_at_ms) values(g.id,now_ms)
        on conflict(gladiator_id) do update set accepted_at_ms=excluded.accepted_at_ms
        where private.raid_quest_progress.accepted_at_ms is null;
    else
      select q.* into quest from private.raid_quest_progress q where q.gladiator_id=g.id for update;
      if quest.rescue_activity_id is null then return jsonb_build_object('ok',false,'code','conflict'); end if;
      if quest.turned_in_at_ms is null then
        update private.raid_quest_progress q set turned_in_at_ms=now_ms where q.gladiator_id=g.id;
        perform private.set_title_count(g.id,'prince-tavin-rescued',1);
        perform private.award_titles(g.id,now_ms,quest.rescue_activity_id,'result',null);
      end if;
    end if;
    value:=jsonb_build_object('questStep',private.raid_quest_step(g.id));
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',value);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,command,digest,result);
  return result;
end $$;

-- The world already settles in slot order. Per-owner reward preparation and retries use the same immutable
-- final outcome, reduced to zero if an earlier settled Cinder Aerie chest already owns that week.
create or replace function private.raid_settlement_input(activity uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('runId',r.id,'content',r.content,'mode',r.mode,'startSlotIndex',r.start_slot_index,
    'weekStartMs',r.week_start_ms,'questReady',m.quest_ready,'outcome',o.value,'afternoonActivityId',m.afternoon_activity_id,
    'runWon',coalesce(final.plan->'stages'->-1->'won'='true'::jsonb and
      final.plan->'stages'->-1->>'ordinal'=case when r.content='ironwake-redoubt' then '5' else '4' end,false),
    'rewards',case when r.content='cinder-aerie' and w.chest_activity_id is not null and w.chest_activity_id<>activity
      then '{"xp":0,"money":0,"loot":[]}'::jsonb else o.value->'rewards' end)
  from private.raid_run_members m join private.raid_runs r on r.id=m.run_id
  join public.gladiators g on g.id=m.gladiator_id
  left join private.raid_weeks w on w.owner_id=g.owner_id and w.content=r.content and w.week_start_ms=r.week_start_ms
  cross join lateral (select private.raid_final_plan(r) as plan) final
  cross join lateral jsonb_array_elements(final.plan->'outcomes') o
  where (case when r.content='ironwake-redoubt' then m.evening_activity_id else m.afternoon_activity_id end)=activity
    and o.value->>'activityId'=m.afternoon_activity_id::text and o.value->>'gladiatorId'=m.gladiator_id::text
$$;

create or replace function private.raid_settlement_result(activity uuid,prepared jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; snapshot jsonb; info jsonb; gifts jsonb; applied jsonb;
  items jsonb:='[]'::jsonb; entry jsonb; overflow jsonb; skill jsonb; role_key text; previous integer; credit integer; next_level integer;
  member jsonb; middle_used integer; total_used integer; awarded_xp bigint; end_ms bigint; chest boolean; held public.potion_set_asides%rowtype;
begin
  select * into a from public.activities x where x.id=activity;
  select * into g from public.gladiators x where x.id=a.gladiator_id;
  info:=private.raid_settlement_input(activity);
  if info is null then return null; end if;
  gifts:=info->'rewards'; member:=info->'outcome';
  if prepared->'rewards' is distinct from gifts or
    prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if prepared->'progression' is distinct from private.pve30_apply_xp(g.level,g.xp,(gifts->>'xp')::bigint)
    or private.pve30_grant_valid(prepared->'grant',gifts->'loot') is not true
    or exists(select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') x
      where not exists(select 1 from public.item_instances i where i.id=(x->>'itemId')::uuid and i.gladiator_id=g.id
        and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')) then raise exception 'invalid raid rewards'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
  -- XP past level 30 is not credited. The receipt shows the amount actually applied to progression.
  awarded_xp:=least((gifts->>'xp')::bigint,greatest(0,100*(30*29/2-g.level*(g.level-1)/2)-g.xp));
  update public.gladiators x set level=(prepared->'progression'->>'level')::bigint,xp=(prepared->'progression'->>'xp')::bigint where x.id=g.id;
  update public.wallets x set money=x.money+(gifts->>'money')::bigint+(applied->>'overflowMoney')::bigint where x.gladiator_id=g.id;
  for entry in select r.value from jsonb_array_elements(prepared->'grant'->'plan'->'retained') r loop
    items:=items||jsonb_build_array(private.json_project(entry,array['catalogId','catalogVersion','tier','rarity','quantity']));
  end loop;
  for entry in select r.value from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') r loop
    items:=items||jsonb_build_array(jsonb_build_object('catalogId','salvage','catalogVersion','v1','tier',1,'rarity','common','quantity',entry->'quantity'));
  end loop;
  select coalesce(jsonb_agg(r.value||'{"catalogVersion":"v1"}'::jsonb),'[]') into overflow
    from jsonb_array_elements(applied->'overflow') r;
  chest:=(gifts->>'money')::int>0;
  select e.snapshot into snapshot from private.activity_snapshots e where e.activity_id=(info->>'afternoonActivityId')::uuid;
  if info->>'content'='cinder-aerie' then
    if chest then
      insert into private.raid_weeks as w(owner_id,content,week_start_ms,chest_activity_id)
        values(g.owner_id,'cinder-aerie',(info->>'weekStartMs')::bigint,a.id)
      on conflict(owner_id,content,week_start_ms) do update set chest_activity_id=excluded.chest_activity_id
        where w.chest_activity_id is null;
      if not found then raise exception 'duplicate Cinder Aerie chest'; end if;
    end if;
    if info->'questReady'='true'::jsonb and member->'bossEntered'='true'::jsonb and member->>'result'='victory' then
      update private.raid_quest_progress q set rescue_activity_id=a.id where q.gladiator_id=g.id
        and q.accepted_at_ms is not null and q.skychain_activity_id is not null and q.rescue_activity_id is null;
    end if;
    middle_used:=0;
    credit:=case when chest then 2*(jsonb_array_length(member->'won')-1)+4 else 0 end;
  else
    select (e->>'potionsUsed')::int into middle_used from private.raid_runs r
      cross join lateral jsonb_array_elements(r.afternoon->'carry'->'members') e
      where r.id=(info->>'runId')::uuid and e->>'gladiatorId'=g.id::text;
    credit:=jsonb_array_length(member->'won');
  end if;
  total_used:=(member->>'potionsUsed')::int-middle_used;
  select s.* into held from public.potion_set_asides s where s.activity_id=(info->>'afternoonActivityId')::uuid;
  if total_used<0 or total_used>coalesce(held.units,0) then raise exception 'invalid raid potion checkpoint'; end if;
  if private.consume_health_potions(g.id,total_used)<>total_used then raise exception 'missing reserved raid potions'; end if;
  delete from public.potion_set_asides s where s.activity_id=(info->>'afternoonActivityId')::uuid;
  delete from private.raid_slot_claims c where c.gladiator_id=g.id and c.slot_index=a.slot_index;
  role_key:=snapshot->'pve'->'role'->>'id';
  if credit>0 and role_key is not null then
    select x.xp into previous from private.pve_role_progress x where x.gladiator_id=g.id and x.role_id=role_key for update;
    previous:=coalesce(previous,0); credit:=least(10,credit,100-previous);
    if credit>0 then
      insert into private.pve_role_progress(gladiator_id,role_id,xp) values(g.id,role_key,previous+credit)
        on conflict(gladiator_id,role_id) do update set xp=excluded.xp;
      next_level:=private.pve_role_level(previous+credit);
      skill:=jsonb_build_object('roleId',role_key,'amount',credit,'level',next_level,'leveledUp',next_level>private.pve_role_level(previous));
    end if;
  end if;
  end_ms:=a.ends_at_ms;
  return jsonb_build_object('result',member->'result','success',member->>'result'='victory',
    'raid',private.json_project(info,array['content','mode','startSlotIndex'])||jsonb_build_object('chest',chest,
      'chestStatus',case when chest then 'opened' when info->'runWon'='false'::jsonb then 'lost'
        when member->'bossEntered'='false'::jsonb then 'missed-boss' else 'already-opened' end),
    'rewards',jsonb_build_object('money',gifts->'money','xp',awarded_xp,'renown',0,'attributePoints',0,
      'items',items,'overflowMoney',applied->'overflowMoney','overflow',overflow)
      ||private.json_project(applied,array['overflowSalvage','boundOverflow']),
    'replayExpiry',case when private.planning_now_ms()<end_ms+604800000
      then jsonb_build_object('state','available','expiresAtMs',end_ms+604800000) else jsonb_build_object('state','expired') end)
    ||case when skill is null then '{}'::jsonb else jsonb_build_object('roleXp',skill) end
    ||case when snapshot->'pve'->'gearFallback'='true'::jsonb then '{"pveGearFallback":true}'::jsonb else '{}'::jsonb end;
end $$;

create or replace function private.raid_is_afternoon_checkpoint(activity uuid) returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.raid_run_members m join private.raid_runs r on r.id=m.run_id
    where m.afternoon_activity_id=activity and r.content='ironwake-redoubt')
$$;

create or replace function private.raid_checkpoint_afternoon(activity uuid) returns void
language plpgsql volatile security invoker set search_path='' as $$
declare member uuid; used integer; held integer; available integer;
begin
  select m.gladiator_id,(o->>'potionsUsed')::int into member,used from private.raid_run_members m
    join private.raid_runs r on r.id=m.run_id cross join lateral jsonb_array_elements(r.afternoon->'carry'->'members') o
    where m.afternoon_activity_id=activity and o->>'activityId'=activity::text and r.content='ironwake-redoubt';
  if not found then raise exception 'missing raid afternoon plan'; end if;
  select s.units into held from public.potion_set_asides s where s.activity_id=activity;
  available:=coalesce(held,0)-used;
  if available<0 or private.consume_health_potions(member,used)<>used then raise exception 'invalid raid afternoon potion hold'; end if;
  if available=0 then delete from public.potion_set_asides s where s.activity_id=activity;
  else update public.potion_set_asides s set units=available where s.activity_id=activity; end if;
end $$;

-- VOLATILE: reads the clock (AGENTS.md rule, db lint 2026-11-28).
create or replace function public.raids_read(actor_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare gid uuid; slot bigint; week_ms bigint; book jsonb; active uuid; history jsonb; raid_week private.raid_weeks%rowtype;
  aerie_week private.raid_weeks%rowtype; now_ms bigint:=private.planning_now_ms(); rested text;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id into gid from public.gladiators g where g.owner_id=actor_id;
  if not found or not private.friend_eligible(gid) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  slot:=private.schedule_effective_slot('afternoon',now_ms); week_ms:=private.pve30_week_start(slot);
  select * into raid_week from private.raid_weeks w where w.owner_id=actor_id and w.content='ironwake-redoubt' and w.week_start_ms=week_ms;
  select * into aerie_week from private.raid_weeks w where w.owner_id=actor_id and w.content='cinder-aerie' and w.week_start_ms=week_ms;
  select jsonb_build_object('content',b.content,'mode',b.mode,'slotIndex',b.slot_index,'version',coalesce(p.version,b.version)) into book
    from private.raid_slot_claims c join private.raid_bookings b on b.id=c.booking_id
    left join private.dungeon_parties p on p.id=b.party_id where c.gladiator_id=gid and c.slot_index=slot
      and b.slot_index=slot and b.status='planned';
  select coalesce(m.evening_activity_id,m.afternoon_activity_id) into active
    from private.raid_run_members m join private.raid_runs r on r.id=m.run_id join public.activities a on a.id=m.afternoon_activity_id
    left join public.activities terminal on terminal.id=case when r.content='ironwake-redoubt' then m.evening_activity_id else a.id end
    where m.gladiator_id=gid and a.published_at_ms is not null and terminal.status is distinct from 'completed'
    order by r.start_slot_index desc limit 1;
  select coalesce(jsonb_agg(x.result order by x.slot_index desc),'[]') into history from (
    select a.slot_index,jsonb_build_object('activityId',a.id,'content',a.summary->'raid'->'content','mode',a.summary->'raid'->'mode',
      'startSlotIndex',a.summary->'raid'->'startSlotIndex','result',a.summary->'result','chestStatus',a.summary->'raid'->'chestStatus',
      'rewards',private.json_project(a.summary->'rewards',array['xp','money','overflowSalvage','boundOverflow'])
        ||jsonb_build_object('loot',a.summary->'rewards'->'items'),
      'replayExpiresAtMs',a.ends_at_ms+604800000) as result
    from public.activities a where a.gladiator_id=gid and a.status='completed' and a.resolved_kind='raid'
      and a.summary ? 'raid' and a.settled_at_ms<=now_ms
    order by a.slot_index desc limit 20) x;
  select case when a.requested->>'content'='ironwake-redoubt' then 'raid' else 'aerie' end into rested
    from public.activities a where a.gladiator_id=gid and a.slot_index between now_ms/4800000-1 and now_ms/4800000
      and a.requested->>'kind'='raid' and a.fallback and a.resolved_kind='rest' and a.published_at_ms<=now_ms
    order by a.slot_index desc limit 1;
  if not private.raid_admission_enabled(slot) and book is null and active is null and history='[]'::jsonb
    then return jsonb_build_object('ok',false,'code','disabled'); end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('slotIndex',slot,'weekStartMs',week_ms,'resetAtMs',week_ms+604800000,
    'raid',jsonb_build_object('startsUsed',coalesce(raid_week.starts_used,0),
      'cleared',coalesce(raid_week.cleared and raid_week.attempt_reveals_at_ms<=now_ms,false)),
    'aerie',jsonb_build_object('chestTaken',aerie_week.chest_activity_id is not null),
    'booking',book,'questStep',private.raid_quest_step(gid),'activeActivityId',active,'results',history,'rested',rested));
end $$;

-- VOLATILE: reads the clock (AGENTS.md rule, db lint 2026-11-28).
create or replace function public.raid_run_read(actor_id uuid,activity_id uuid) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare r private.raid_runs%rowtype; end_ms bigint; now_ms bigint:=private.planning_now_ms(); result jsonb; history jsonb;
  state text;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select x.* into r from private.raid_run_members m join private.raid_runs x on x.id=m.run_id
    join public.activities a on a.id=m.afternoon_activity_id join public.gladiators g on g.id=m.gladiator_id
    where g.owner_id=actor_id and raid_run_read.activity_id in (m.afternoon_activity_id,m.evening_activity_id)
      and a.published_at_ms is not null and a.starts_at_ms<=now_ms;
  if not found then return jsonb_build_object('ok',false,'code',case when exists(
    select 1 from public.activities a join public.gladiators g on g.id=a.gladiator_id
      where a.id=raid_run_read.activity_id and g.owner_id=actor_id and a.resolved_kind='raid'
        and a.published_at_ms<=now_ms and now_ms>=a.ends_at_ms+604800000
    ) then 'replay-expired' else 'not-found' end); end if;
  end_ms:=(r.start_slot_index+case when r.content='ironwake-redoubt' then 2 else 1 end)*4800000;
  if now_ms>=end_ms+604800000 then return jsonb_build_object('ok',false,'code','replay-expired'); end if;
  select coalesce(jsonb_agg(case when visible.in_fight_ms>=(s.value->'log'->>'durationMs')::int then s.value
    else s.value||jsonb_build_object('won',null,'cues',(
      select coalesce(jsonb_agg(c.value order by c.n),'[]') from jsonb_array_elements(s.value->'cues') with ordinality c(value,n)
      where (c.value->>'elapsedMs')::int<=visible.in_fight_ms),
      'log',((s.value->'log')-array['winnerSide','victoryReason','tieBreakReason','finalHp'])||jsonb_build_object('durationMs',120000,'events',(
        select coalesce(jsonb_agg(e.value order by e.n),'[]') from jsonb_array_elements(s.value->'log'->'events') with ordinality e(value,n)
        where (e.value->>'elapsedMs')::int<=visible.in_fight_ms))) end order by (s.value->>'ordinal')::int),'[]') into history
    from jsonb_array_elements(coalesce(r.afternoon->'stages','[]')||coalesce(r.evening->'stages','[]')) s
    cross join lateral (select now_ms-r.start_slot_index*4800000-(s.value->>'offsetMs')::int as in_fight_ms) visible
    where visible.in_fight_ms>=0;
  if now_ms>=end_ms then
    result:=private.raid_final_plan(r);
    if result is not null then state:=case when result->'stages'->-1->'won'='true'::jsonb
      and result->'stages'->-1->>'ordinal'=(case when r.content='ironwake-redoubt' then '5' else '4' end)
      then 'victory' else 'defeat' end; end if;
  end if;
  return jsonb_build_object('ok',true,'value',jsonb_build_object('activityId',activity_id,'runId',r.id,
    'content',r.content,'mode',r.mode,'startSlotIndex',r.start_slot_index,'stage',coalesce(state,'active'),'stages',history,'endAtMs',end_ms));
end $$;

-- BEGIN SQL50 RESTATEMENTS
-- Latest source 48-rotations.sql.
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
    select p.id,p.leader_gladiator_id=gid as is_leader,p.dungeon_id,p.dungeon_mode,p.version into party
      from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.slot_index=target and m.gladiator_id=gid and m.owner_id=owner
        and m.status='accepted' and m.accepted_at_ms<target*4800000 and p.status='open'
        and private.raid_level(p.dungeon_id) is null;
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

-- Latest source 48-rotations.sql.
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
          'restReason',case when resolved.choice is not null and resolved.source<>'raid' then private.rotation_entry_reason(resolved.choice,part,rules,g.level,resolved.deep_booking_id) end);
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

-- Latest source 48-rotations.sql.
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

-- Latest source 48-rotations.sql.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-season-day','claim-season-reward',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-day-override','set-home-invitations','set-looks','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','wear-title']::text[]
$$;

-- Latest source 45-pioneer.sql.
create or replace function private.title_rules() returns jsonb language sql immutable security invoker set search_path='' as $$
  select '[
    {"id":"founder","measure":"founder","threshold":1,"tier":null},
    {"id":"pioneer","measure":"pioneer-release","threshold":1,"tier":null},
    {"id":"old-guard","measure":"days-in-camp","threshold":100,"tier":null},
    {"id":"bannerman","measure":"banner","threshold":1,"tier":null},
    {"id":"game-master","measure":"award","threshold":1,"tier":null},
    {"id":"high-ground","measure":"award","threshold":1,"tier":null},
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

-- Latest source 42-pve30.sql.
create or replace function private.dungeon_party_required_level(dungeon text) returns integer
language sql immutable security invoker set search_path='' as $$
  select coalesce(private.raid_level(dungeon),private.pve30_dungeon_level(dungeon,'v4'))
$$;

-- Latest source 42-pve30.sql.
create or replace function public.dungeon_party_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; keys text[]; id_key text;
  actor_gladiator uuid; target_gladiator uuid; target_owner uuid; expected_version bigint;
  party_id uuid; invite_id uuid; target_slot bigint; dungeon text; minimum_level integer; run_mode text:='standard'; current_rules text;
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
  if keys is null or not (input ?& keys) or input-(keys||array['kind','operationId']||case when kind='create-dungeon-party' then array['dungeonMode'] else '{}'::text[] end)<>'{}'::jsonb then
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
    if party_row.id is not null and party_row.dungeon_id=dungeon and party_row.dungeon_mode=run_mode and invite_row.id is not null then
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
        insert into private.dungeon_parties(leader_gladiator_id,leader_owner_id,dungeon_id,slot_index,created_at_ms,dungeon_mode)
          values(actor_gladiator,actor_id,dungeon,target_slot,now_ms,run_mode) returning id into party_id;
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

  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('id',result_id,'status',result_status));
  -- The receipt trigger atomically refuses the entire command at the shared action cap.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gladiator,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  return result;
end $$;

-- Latest source 42-pve30.sql.
create or replace function public.deep_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare kind text:=input->>'kind'; target bigint; depth_value integer; expected bigint; now_ms bigint; week_ms bigint;
  g public.gladiators%rowtype; booked private.deep_bookings%rowtype; prior public.operation_receipts%rowtype;
  digest bytea; receipt uuid:=gen_random_uuid(); outcome jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text or kind is null or kind not in ('plan-deep','cancel-deep')
    or input-array['kind','operationId','slotIndex','depth','expectedVersion']<>'{}'::jsonb
    or not private.safe_integer(input->'slotIndex',1)
    or (input ? 'expectedVersion' and not private.safe_integer(input->'expectedVersion',1))
    or (kind='plan-deep' and (input->'depth' is null or input->'depth' not in ('15','20','25','30') ))
    or (kind='cancel-deep' and input ? 'depth') then return jsonb_build_object('ok',false,'code','invalid'); end if;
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
    if g.level<depth_value then return jsonb_build_object('ok',false,'code','level-required'); end if;
    if private.raid_slot_conflict(g.id,target,null) or exists(select 1 from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
      where m.gladiator_id=g.id and m.slot_index=target and m.status='accepted' and p.status='open') then
      return jsonb_build_object('ok',false,'code','already-in-party');
    end if;
    if exists(select 1 from private.deep_attempts a where a.owner_id=actor_id and a.week_start_ms=week_ms)
      or exists(select 1 from private.deep_bookings b where b.owner_id=actor_id and b.week_start_ms=week_ms
        and b.status='planned' and b.slot_index<>target) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
    insert into private.deep_bookings as b(owner_id,gladiator_id,slot_index,week_start_ms,depth,created_at_ms)
      values(actor_id,g.id,target,week_ms,depth_value,now_ms)
      on conflict(owner_id,slot_index) do update
        set depth=excluded.depth,created_at_ms=excluded.created_at_ms,version=b.version+1,status='planned'
      returning * into booked;
  end if;
  outcome:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('depth',booked.depth,
    'slotIndex',booked.slot_index,'version',booked.version,'status',booked.status));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,input,digest,outcome);
  return outcome;
end $$;

-- Latest source 48-rotations.sql.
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
  insert into private.boundaries(slot_index,cutoff_ms,rules_version,opened_at_ms,updated_at_ms,dungeon_targeting_version,pve_version,rotations_enabled,raid_recipe_version)
    values(target_slot,target_slot*4800000,rules,now_ms,now_ms,
      case when rules in ('v3','v4') and target_slot>=c.dungeon_targeting_from_slot then 1 end,
      case when rules in ('v3','v4') and target_slot>=c.pve_roles_from_slot then 'pve-v1' end,
      coalesce(rules='v4' and target_slot>=c.rotations_from_slot
        and (c.rotations_off_from_slot is null or target_slot<c.rotations_off_from_slot),false),
      case when rules='v4' and target_slot>=c.raids_from_slot and target_slot>=c.pve_roles_from_slot then 1 end) on conflict do nothing;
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

-- Latest source 24-dungeons.sql.
create or replace function private.boundary_apply_changes(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; starts_at bigint:=target*4800000;
  idle_ms bigint:=(private.idle_rules()->>'afterMs')::bigint;
begin
  select * into b from private.boundaries where slot_index=target for update;
  if not b.members_frozen then
    -- A never-started character whose creation committed after an earlier cohort froze joins this cohort; its
    -- orientation simply extends to this cutoff. A participating straggler is an inconsistency for the operator.
    for m in select g.id,g.owner_id from public.gladiators g where g.processed_slot_index<target-1
      and not exists(select 1 from public.activities a where a.gladiator_id=g.id) order by g.id loop
      perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
      update public.gladiators set processed_slot_index=target-1,orientation_end_ms=target*4800000
        where id=m.id and processed_slot_index<target-1;
    end loop;
    if exists(select 1 from public.gladiators where processed_slot_index<target-1) then return 'straggler'; end if;
    -- Task 23.8: a character whose owner's last signal (or its creation, when later) is RULES_V1.idle before this boundary's
    -- scheduled start rests at home instead of joining the cohort. Each one the first read finds idle is read again under its
    -- owner's rate lock (consume_command_rate's), so a signal committed while the boundary waited counts.
    for m in select g.id,g.owner_id from public.gladiators g left join private.owner_signals s on s.owner_id=g.owner_id
      where g.processed_slot_index=target-1 and not exists(select 1 from private.bots bot where bot.gladiator_id=g.id)
        and starts_at-greatest(s.last_signal_ms,g.created_at_ms)>=idle_ms
        and (target%3<>2 or not private.raid_continuing(g.id,target)) order by g.id loop
      perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,1));
      if (select starts_at-greatest(s.last_signal_ms,g.created_at_ms) from public.gladiators g
        left join private.owner_signals s on s.owner_id=g.owner_id where g.id=m.id)>=idle_ms then
        -- A rest that reached the previous slot continues; any other starts here, without a signal.
        insert into public.character_rests as r(gladiator_id,since_slot,through_slot,signalled_at_ms) values(m.id,target,target,null)
          on conflict (gladiator_id) do update set since_slot=case when r.through_slot=target-1 then r.since_slot else excluded.since_slot end,
            signalled_at_ms=case when r.through_slot=target-1 then r.signalled_at_ms end,through_slot=excluded.through_slot;
      end if;
    end loop;
    insert into private.boundary_members(slot_index,gladiator_id,owner_id)
      select target,g.id,g.owner_id from public.gladiators g where g.processed_slot_index=target-1
        and not exists(select 1 from private.bots bot where bot.gladiator_id=g.id)
        and not exists(select 1 from public.character_rests r where r.gladiator_id=g.id and r.through_slot=target)
      on conflict do nothing;
    perform private.freeze_bot_duty(target);
    insert into private.boundary_members(slot_index,gladiator_id,owner_id)
      select target,g.id,g.owner_id from private.bot_slot_duty d join public.gladiators g on g.id=d.gladiator_id
      where d.slot_index=target and d.directive<>'off-duty' on conflict do nothing;
    update private.boundaries set members_frozen=true,member_count=(select count(*) from private.boundary_members where slot_index=target)
      where slot_index=target;
  end if;
  for m in select bm.gladiator_id,bm.owner_id from private.boundary_members bm where bm.slot_index=target order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    perform 1 from public.gladiators where id=m.gladiator_id for update;
    -- Repeat-safe: an already-applied or later-effective pending build returns false.
    perform private.apply_pending_build(m.gladiator_id,target);
  end loop;
  return null;
end $$;

-- Latest source 48-rotations.sql.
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

-- Latest source 48-rotations.sql.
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
      case when s.plan_origin is not null and a.requested->>'kind' is distinct from 'raid' then private.rotation_entry_reason(a.requested,private.slot_phase(target),s.rules_version,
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

-- Latest source 42-pve30.sql.
create or replace function private.boundary_start(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare a record; now_ms bigint:=private.planning_now_ms();
begin
  -- Check every member before any debit so an unsupported executor never leaves a partially started slot.
  if exists(select 1 from public.activities x where x.slot_index=target and x.status='preparing' and not private.activity_executor_ready(x.resolved_kind)) then
    return 'integration';
  end if;
  -- Exception 1: a member's jobs can reference another member's rows (an Arena battle job is anchored to side 0, whichever
  -- side comes first), so every account lock is held before the first such foreign key takes KEY SHARE on those rows.
  -- Task 23.8: the characters resting at this boundary take their account locks in the same gladiator-ordered pass.
  for a in select locked.owner_id from (
      select bm.gladiator_id,bm.owner_id from public.activities x
        join private.boundary_members bm on bm.slot_index=target and bm.gladiator_id=x.gladiator_id
        where x.slot_index=target and x.status='preparing'
      union all
      select g.id,g.owner_id from public.character_rests r join public.gladiators g on g.id=r.gladiator_id
        where r.through_slot=target and g.processed_slot_index=target-1
          and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      union all
      select g.id,g.owner_id from private.bot_slot_duty d join public.gladiators g on g.id=d.gladiator_id
        where d.slot_index=target and d.directive='off-duty' and g.processed_slot_index=target-1) locked
    order by locked.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(a.owner_id::text,0));
  end loop;
  perform private.raid_start_bookings(target);
  for a in select x.id,x.gladiator_id,x.stamina_debit,x.debited,bm.owner_id from public.activities x
    join private.boundary_members bm on bm.slot_index=target and bm.gladiator_id=x.gladiator_id
    where x.slot_index=target and x.status='preparing' order by x.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(a.owner_id::text,0));
    perform 1 from public.gladiators where id=a.gladiator_id for update;
    perform private.pve30_bind_deep(a.id,private.planning_now_ms());
    if not a.debited then update public.gladiators set stamina_current=stamina_current-a.stamina_debit where id=a.gladiator_id; end if;
    perform private.prepare_activity_jobs(a.id);
    update public.activities set debited=true,status='active',published_at_ms=now_ms where id=a.id;
    update public.gladiators set processed_slot_index=target where id=a.gladiator_id and processed_slot_index=target-1;
  end loop;
  -- Task 23.8: a resting character's checkpoint advances with the cohort's.
  update public.gladiators g set processed_slot_index=target from public.character_rests r
    where r.gladiator_id=g.id and r.through_slot=target and g.processed_slot_index=target-1
      and not exists(select 1 from private.bots b where b.gladiator_id=g.id);
  update public.gladiators g set processed_slot_index=target from private.bot_slot_duty d
    where d.gladiator_id=g.id and d.slot_index=target and d.directive='off-duty' and g.processed_slot_index=target-1;
  return private.boundary_published(target);
end $$;

-- Latest source 42-pve30.sql.
create or replace function private.activity_executor_ready(kind text) returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(kind in ('training','rest','expedition','arena','tournament','dungeon','deep','raid'),false)
$$;

-- Latest source 46-roles.sql.
create or replace function private.prepare_activity_jobs(activity uuid) returns void language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; s private.activity_snapshots%rowtype; simulation uuid; terminal uuid; reveal uuid;
  seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; entry private.tournament_entries%rowtype;
  t private.tournaments%rowtype; bout private.tournament_bouts%rowtype; first_reveal integer;
  run private.dungeon_runs%rowtype; anchor record; most integer;
begin
  select * into a from public.activities where id=activity;
  select * into s from private.activity_snapshots where activity_id=activity;
  if a.resolved_kind not in ('training','rest','expedition','arena','tournament','dungeon','deep','raid') then raise exception 'unsupported activity executor'; end if;
  -- SQL34 B3 (Task 9b): its kind (and a bracket's rounds) now known, the activity keeps set aside only what its fights may drink, and
  -- nothing when they drink none (a fallback to Rest). Its player cannot act in between: its commands answer processing until the slot
  -- starts.
  most:=case when a.resolved_kind='raid' and a.requested->'segment'='1'::jsonb then
    case when a.requested->>'content'='ironwake-redoubt' then 5 else 4 end
    else private.health_potion_most(a.resolved_kind,(select bracket.rounds from private.tournament_entries bracket_entry
      join private.tournaments bracket on bracket.id=bracket_entry.tournament_id where bracket_entry.activity_id=a.id)) end;
  if most=0 then delete from public.potion_set_asides set_aside where set_aside.activity_id=a.id;
  else update public.potion_set_asides set_aside set units=most where set_aside.activity_id=a.id and set_aside.units>most; end if;
  insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
    values('settlement','settlement:'||a.id,a.slot_index,a.gladiator_id,a.id,
      jsonb_build_object('activityId',a.id,'gladiatorId',a.gladiator_id,'slotIndex',a.slot_index,'resolvedKind',a.resolved_kind,'endsAtMs',a.ends_at_ms),
      s.seed,s.rules_version,a.ends_at_ms) on conflict(dedupe_key) do nothing;
  select id into terminal from private.jobs where dedupe_key='settlement:'||a.id;
  if a.resolved_kind='raid' then
    perform private.raid_prepare_jobs(a.id,terminal);
  elsif a.resolved_kind in ('expedition','deep') then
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

-- Latest source 46-roles.sql.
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

-- Latest source 42-pve30.sql.
create or replace function public.expedition_settlement_input(activity_id uuid,lease_token uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare result jsonb;
begin
  select jsonb_build_object('jobId',j.id,'state',o.state,'rewards',p.rewards,'rulesVersion',p.rules_version) into result
    from public.activities a join private.jobs j on j.dedupe_key='settlement:'||a.id
    join lateral (
      select e.plan->'rewards' as rewards,e.plan->'rulesVersion' as rules_version
        from private.expedition_plans e where a.resolved_kind in ('expedition','deep') and e.activity_id=a.id
      union all
      select member.outcome->'rewards',d.plan->'rulesVersion'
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
    join public.gladiators g on g.id=a.gladiator_id
    join public.owner_state o on o.owner_id=g.owner_id
    where a.id=expedition_settlement_input.activity_id and j.lease_token=expedition_settlement_input.lease_token and j.status='leased'
      and j.lease_until_ms>private.planning_now_ms();
  return result;
end $$;

-- Latest source 46-roles.sql.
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
      settlement:=settlement||jsonb_build_object('deep',jsonb_build_object('depth',a.requested->'depth'));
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

-- Latest source 48-rotations.sql.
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
-- Latest source 46-roles.sql. The ordinary three-argument call keeps the existing validator and rules.
create or replace function private.safe_pve_log(value jsonb,frozen_roles jsonb,party boolean,aerie_boss boolean) returns jsonb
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
        -- Veyr has a temporary Ember attack profile only for the fourth turn of the authored six-turn pattern.
        if aerie_boss and party and sides[attacker]=1 and roles[attacker]='major' and ids[attacker]='enemy:3:0'
          and e->'sweep'='true'::jsonb and mod(elapsed,6*intervals[attacker])=4*intervals[attacker] then
          expected_element:='ember';
        end if;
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
create or replace function private.safe_pve_log(value jsonb,frozen_roles jsonb,party boolean) returns jsonb
language sql stable security invoker set search_path='' as $$
  select private.safe_pve_log(value,frozen_roles,party,false)
$$;

-- Latest source 46-roles.sql.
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

-- Latest source 44-homes.sql.
create or replace function private.prune_friend_social() returns void
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=clock_timestamp();
  published bigint:=(select c.published_slot from private.coordinator c where c.singleton);
  horizon_ms bigint:=floor(extract(epoch from at_time-interval '168 hours')*1000)::bigint;
begin
  delete from private.friend_links f where f.id in (
    select pending.id from private.friend_links pending where pending.accepted_at is null and pending.expires_at<=at_time
    order by pending.expires_at,pending.id limit 250 for update skip locked);
  delete from private.friend_spars s where s.id in (
    select pending.id from private.friend_spars pending where pending.accepted_at is null and pending.expires_at<=at_time
    order by pending.expires_at,pending.id limit 250 for update skip locked);
  delete from private.friend_spars s where s.id in (
    select kept.id from private.friend_spars kept where kept.accepted_at is not null and kept.replay_expires_at<=at_time
    order by kept.replay_expires_at,kept.id limit 250 for update skip locked);
  delete from private.social_send_limits l where l.id in (
    select spent.id from private.social_send_limits spent where spent.created_at<=at_time-interval '24 hours'
    order by spent.created_at,spent.id limit 500 for update skip locked);

  -- Accepted consent survives a coordinator backlog until its snapshots have been published.
  delete from private.dungeon_parties p where p.id in (
    select stale.id from private.dungeon_parties stale
    where stale.slot_index<=horizon_ms/4800000 and (stale.status='cancelled' or stale.slot_index<=(
      select c.published_slot from private.coordinator c where c.singleton))
    -- A raid can finish in the next slot. Never let party expiry erase a pending final settlement or live replay.
    and not exists(select 1 from private.raid_bookings b join private.raid_runs r on r.booking_id=b.id
      where b.party_id=stale.id and (
        r.start_slot_index+case when r.content='ironwake-redoubt' then 2 else 1 end>horizon_ms/4800000
        or r.start_slot_index+case when r.content='ironwake-redoubt' then 1 else 0 end>published
        or exists(select 1 from private.raid_run_members m left join public.activities a
          on a.id=case when r.content='ironwake-redoubt' then m.evening_activity_id else m.afternoon_activity_id end
          where m.run_id=r.id and (a.id is null or a.status<>'completed'))))
    order by stale.slot_index,stale.id limit 250 for update skip locked);
  delete from private.dungeon_party_members m where m.id in (
    select stale.id from private.dungeon_party_members stale
    where (stale.status='pending' and stale.slot_index<=horizon_ms/4800000) or stale.resolved_at_ms<=horizon_ms
    order by stale.slot_index,stale.id limit 500 for update skip locked);
  -- Keep attempts through all catch-up in their week and through the replay window.
  delete from private.deep_bookings where id in (
    select b.id from private.deep_bookings b where b.slot_index<
      coalesce((select c.published_slot from private.coordinator c where c.singleton),0)-126
      order by b.slot_index,b.id limit 250 for update skip locked);
  -- No row lock in this subquery: a locking clause needs UPDATE, which service_role does not hold on deep_attempts (its rows
  -- are never updated). A concurrent prune waits on the delete and then skips the rows it removed (observed 2026-11-26).
  delete from private.deep_attempts where (owner_id,week_start_ms) in (
    select a.owner_id,a.week_start_ms from private.deep_attempts a where
      a.week_start_ms+604800000<coalesce((select c.published_slot from private.coordinator c where c.singleton),0)*4800000
      and a.slot_index<coalesce((select c.published_slot from private.coordinator c where c.singleton),0)-126
      order by a.slot_index,a.owner_id limit 250);
  delete from private.home_invites i where i.id in (
    select expired.id from private.home_invites expired where expired.expires_at<=at_time
    order by expired.expires_at,expired.id limit 250 for update skip locked);
  delete from private.raid_bookings b where b.id in (
    select stale.id from private.raid_bookings stale where stale.party_id is null
      and stale.slot_index+2<=horizon_ms/4800000 and (stale.status='cancelled' or stale.slot_index+1<=published)
      and not exists(select 1 from private.raid_runs r join private.raid_run_members m on m.run_id=r.id
        left join public.activities a on a.id=m.evening_activity_id where r.booking_id=stale.id
          and (a.id is null or a.status<>'completed'))
    order by stale.slot_index,stale.id limit 250 for update skip locked);
  delete from private.raid_weeks w where (w.owner_id,w.content,w.week_start_ms) in (
    select stale.owner_id,stale.content,stale.week_start_ms from private.raid_weeks stale
      where stale.week_start_ms+604800000<=least(horizon_ms,published*4800000-604800000)
        and stale.pending_run_id is null
      order by stale.week_start_ms,stale.owner_id,stale.content limit 250 for update skip locked);
end $$;
-- Latest source 45-pioneer.sql. A counter cannot manufacture the quest award.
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
      where (r.rule->>'measure') not in ('award','pioneer-release')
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
-- Latest trigger definition 24-dungeons.sql. Count earned raid gold for the same title progression as dungeon gold.
drop trigger if exists titles_on_ledger on public.wallet_ledger;
create trigger titles_on_ledger after insert on public.wallet_ledger for each row
  when (new.money_delta>0 and new.reason in ('expedition','arena','tournament','dungeon','season','npc-sale','raid'))
  execute function private.titles_on_ledger();
-- Latest constraint 42-pve30.sql (inside its replay block): raid activities resolve as 'raid'.
alter table public.activities drop constraint if exists activities_resolved_kind_check;
alter table public.activities add constraint activities_resolved_kind_check
  check (resolved_kind in ('training','rest','expedition','arena','tournament','dungeon','deep','raid'));
-- Restated from SQL24 (its latest definition): the raid rescue counter starts at 0 like every stored counter
-- (tests/db/titles.test.ts 'counts the measures', 2026-11-28).
create or replace function private.title_measures(gid uuid, at_ms bigint) returns jsonb
language sql stable security invoker set search_path='' as $$
  select '{"expeditions-won":0,"woodland-won":0,"outpost-won":0,"mountain-won":0,"trainings":0,"arena-wins":0,"arena-streak":0,
      "arena-best-streak":0,"tournament-finals":0,"tournament-wins":0,"season-top-three":0,"season-firsts":0,"gold-v1":0,"gold-v2":0,
      "dungeon-clears":0,"wolf-den-clears":0,"raider-stronghold-clears":0,"troll-hall-clears":0,
      "items-owned":0,"rare-items":0,"tiers-of-one":0,"rarities-of-one":0,"prince-tavin-rescued":0}'::jsonb
    ||coalesce((select jsonb_object_agg(c.counter,c.value) from public.title_counters c where c.gladiator_id=g.id),'{}'::jsonb)
    ||jsonb_build_object(
      'gold-earned',coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v2'),0)
        +coalesce((select c.value from public.title_counters c where c.gladiator_id=g.id and c.counter='gold-v1'),0)/4,
      'days-in-camp',floor((title_measures.at_ms-g.created_at_ms)::numeric/86400000)::bigint,
      'founder',case when g.created_at_ms<private.founder_cutoff_ms()
        and not exists(select 1 from private.bots r where r.gladiator_id=g.id) then 1 else 0 end,
      'banner',case when exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner') then 1 else 0 end)
  from public.gladiators g where g.id=title_measures.gid
$$;
-- END SQL50 RESTATEMENTS


revoke all on function
  private.raid_level(text),
  private.raid_final_plan(private.raid_runs),
  private.raid_accept_segment(uuid, jsonb),
  private.raid_admission_enabled(bigint),
  private.raid_week_refusal(uuid, bigint),
  private.raid_slot_conflict(uuid, bigint, uuid),
  private.raid_tournament_conflict(uuid, bigint),
  private.raid_add_claims(uuid, uuid, bigint, text),
  private.raid_party_changed(),
  private.raid_continuing(uuid, bigint),
  private.raid_ready(uuid, jsonb, bigint),
  private.raid_start_bookings(bigint),
  private.raid_segment_input(private.raid_runs, integer),
  private.raid_prepare_jobs(uuid, uuid),
  private.raid_member_changed(),
  private.raid_quest_step(uuid),
  private.raid_skychain_proof(uuid, uuid),
  private.raid_record_skychain(),
  public.raids_command(uuid, uuid, jsonb),
  private.raid_settlement_input(uuid),
  private.raid_settlement_result(uuid, jsonb),
  private.raid_is_afternoon_checkpoint(uuid),
  private.raid_checkpoint_afternoon(uuid),
  public.raids_read(uuid),
  public.raid_run_read(uuid, uuid),
  private.safe_pve_log(jsonb, jsonb, boolean, boolean)
  from public,anon,authenticated,service_role;
grant execute on function
  private.raid_level(text),
  private.raid_final_plan(private.raid_runs),
  private.raid_accept_segment(uuid, jsonb),
  private.raid_admission_enabled(bigint),
  private.raid_week_refusal(uuid, bigint),
  private.raid_slot_conflict(uuid, bigint, uuid),
  private.raid_tournament_conflict(uuid, bigint),
  private.raid_add_claims(uuid, uuid, bigint, text),
  private.raid_continuing(uuid, bigint),
  private.raid_ready(uuid, jsonb, bigint),
  private.raid_start_bookings(bigint),
  private.raid_segment_input(private.raid_runs, integer),
  private.raid_prepare_jobs(uuid, uuid),
  private.raid_quest_step(uuid),
  private.raid_skychain_proof(uuid, uuid),
  public.raids_command(uuid, uuid, jsonb),
  private.raid_settlement_input(uuid),
  private.raid_settlement_result(uuid, jsonb),
  private.raid_is_afternoon_checkpoint(uuid),
  private.raid_checkpoint_afternoon(uuid),
  public.raids_read(uuid),
  public.raid_run_read(uuid, uuid),
  private.safe_pve_log(jsonb, jsonb, boolean, boolean)
  to service_role;

notify pgrst,'reload schema';

commit;
