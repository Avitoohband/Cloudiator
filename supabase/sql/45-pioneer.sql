-- Cloudiator 2.0, SQL45. Apply after SQL44 for source iteration. The application itself neither opens
-- sign-up attribution nor grants Pioneer. The operator's existing fenced v3 switch does both at cutover.
-- Restatements are based on the latest definitions in the integrated baseline and SQL41 (Skins):
-- catalog and creation in SQL24, ordinary title awarding in SQL22, the rules switch in SQL35,
-- the holding source constraint in SQL23, and the hourly cleanup tick in SQL14.
-- Recheck the definitions after merging the intervening SQL42–44 branches.
begin;

-- A write-once by convention, owner-controlled readiness marker. It is written alongside the owner-only
-- rules-switch receipt. It exposes only readiness to the backend and stays set across future rules versions.
create table if not exists private.pioneer_launch (
  singleton boolean primary key check (singleton)
);
alter table private.pioneer_launch enable row level security;
revoke all on private.pioneer_launch from public,anon,authenticated,service_role;
grant select on private.pioneer_launch to service_role;
drop policy if exists backend_only on private.pioneer_launch;
create policy backend_only on private.pioneer_launch for select to service_role using (true);

-- Marketing's initial 1.9.4 placements. Retirement keeps the stable code for existing rows.
create table if not exists private.signup_source_codes (
  code text collate "C" primary key check (char_length(code) between 1 and 40 and code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  active boolean not null default true
);
alter table private.signup_source_codes enable row level security;
revoke all on private.signup_source_codes from public,anon,authenticated,service_role;
grant select on private.signup_source_codes to service_role;
drop policy if exists backend_only on private.signup_source_codes;
create policy backend_only on private.signup_source_codes for select to service_role using (true);

insert into private.signup_source_codes(code) values
  ('yt-profile'),('yt-trailer'),('ig-bio'),('tiktok-bio'),('reddit-webgames-01'),
  ('reddit-playmygame'),('itch-page'),('indiedb-page'),('reddit-ad-01')
on conflict (code) do nothing;

create table if not exists private.signup_sources (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  code text collate "C" not null references private.signup_source_codes(code)
);
create index if not exists signup_sources_code_idx on private.signup_sources(code);
alter table private.signup_sources enable row level security;
revoke all on private.signup_sources from public,anon,authenticated,service_role;
grant insert on private.signup_sources to service_role;
drop policy if exists backend_only on private.signup_sources;
create policy backend_only on private.signup_sources for insert to service_role with check (true);

create or replace function private.pioneer_launched() returns boolean
language sql stable security invoker set search_path='' as $$
  select exists(select 1 from private.pioneer_launch where singleton)
$$;
revoke all on function private.pioneer_launched() from public,anon,authenticated,service_role;
grant execute on function private.pioneer_launched() to service_role;

-- Owner-only grant. The switch calls this with its sampled timestamp while holding the population fence.
-- Recovery, if needed, uses the stored launch timestamp. The existing holding key makes retries harmless.
create or replace function private.grant_pioneer(launch_ms bigint) returns integer
language plpgsql security invoker set search_path='' as $$
declare granted integer;
begin
  if launch_ms is null or launch_ms<0 then
    raise exception using errcode='22023',message='invalid Pioneer launch time';
  end if;
  if exists(select 1 from private.rules_switches s where s.version='v3' and s.switched_at_ms<>launch_ms) then
    raise exception using errcode='55000',message='Pioneer cutoff differs from the v3 switch';
  end if;
  if not exists(select 1 from jsonb_array_elements(private.title_rules()) r(rule)
    where r.rule->>'id'='pioneer' and r.rule->>'measure'='pioneer-release' and r.rule->'threshold'='1'::jsonb) then
    raise exception using errcode='55000',message='missing Pioneer release rule';
  end if;
  insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source)
    select g.id,'pioneer',launch_ms,'release' from public.gladiators g
    where g.created_at_ms<launch_ms and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
    order by g.id
  on conflict (gladiator_id,title_id) do nothing;
  get diagnostics granted=row_count;
  return granted;
end $$;

-- Week bounds and coverage are [start,end) in UTC epoch milliseconds. Empty coverage is reported with null
-- endpoints rather than comparing zeroes against fully measured weeks or against cohorts clipped by expiry.
create or replace function private.signup_source_report(week_start date) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare
  week_start_ms bigint; week_end_ms bigint;
  as_of_ms bigint:=floor(extract(epoch from statement_timestamp())*1000)::bigint;
  launch_ms bigint; covered_from bigint; covered_until bigint; counts jsonb:='[]'::jsonb;
begin
  if week_start is null or not isfinite(week_start) or extract(isodow from week_start)<>1 then
    raise exception using errcode='22023',message='signup report requires a UTC Monday';
  end if;
  week_start_ms:=extract(epoch from (week_start::timestamp at time zone 'UTC'))::bigint*1000;
  week_end_ms:=week_start_ms+604800000;
  select r.switched_at_ms into launch_ms from private.rules_switches r
    where r.version='v3' and private.pioneer_launched();

  if launch_ms is not null then
    covered_from:=greatest(week_start_ms,launch_ms);
    covered_until:=least(week_end_ms,as_of_ms);
    if covered_from>=covered_until or covered_from<=as_of_ms-7776000000 then
      covered_from:=null;
      covered_until:=null;
    else
      with cohort as (
        select s.code,g.owner_id,g.created_at_ms,g.created_at_ms<=as_of_ms-691200000 as mature
        from private.signup_sources s join public.gladiators g on g.id=s.gladiator_id
        where g.created_at_ms>=covered_from and g.created_at_ms<covered_until
          and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      ), by_code as (
        select c.code,count(*) as signups,count(*) filter (where c.mature) as matured,
          count(*) filter (where c.mature and exists(
            select 1 from public.operation_receipts r
            where r.owner_id=c.owner_id
              and r.created_at>=to_timestamp((c.created_at_ms+604800000)/1000.0)
              and r.created_at<to_timestamp((c.created_at_ms+691200000)/1000.0)
              and r.result->'ok'='true'::jsonb
              and r.request->>'kind' in (
                'edit-schedule','edit-day-schedule','queue-build','cancel-build','set-tournament-opt-in',
                'buy-shop','sell-item','discard-item','create-listing','cancel-listing','buy-listing','buy-back',
                'claim-daily-reward','claim-season-day','claim-season-reward','drink-stamina-potion','salvage-item','forge-upgrade',
                'send-spar-invite','respond-to-spar-invite','cancel-spar-invite','create-dungeon-party',
                'invite-to-dungeon-party','answer-dungeon-party-invite','cancel-dungeon-party-invite',
                'leave-dungeon-party','cancel-dungeon-party'
              )
          )) as day_seven_active
        from cohort c group by c.code
      )
      select coalesce(jsonb_agg(jsonb_build_object('code',b.code,'signups',b.signups,
        'matureSignups',b.matured,'daySevenActive',b.day_seven_active) order by b.code),'[]'::jsonb)
      into counts from by_code b;
    end if;
  end if;

  return jsonb_build_object('cohortStartMs',week_start_ms,'cohortEndMs',week_end_ms,
    'asOfMs',as_of_ms,'coverageStartMs',covered_from,'coverageEndMs',covered_until,'rows',counts);
end $$;

-- Retention operates on linked rows only, oldest first. A row another job holds is retried next tick.
create or replace function private.purge_signup_sources(batch_size integer) returns integer
language plpgsql security invoker set search_path='' as $$
declare cutoff_ms bigint:=floor(extract(epoch from clock_timestamp())*1000)::bigint-7776000000; purged integer;
begin
  if batch_size is null or batch_size not between 1 and 1000 then
    raise exception using errcode='22023',message='invalid signup source purge batch size';
  end if;
  with due as (
    select s.gladiator_id from private.signup_sources s join public.gladiators g on g.id=s.gladiator_id
    where g.created_at_ms<=cutoff_ms
    order by g.created_at_ms,s.gladiator_id limit batch_size
    for update of s skip locked
  )
  delete from private.signup_sources s using due where s.gladiator_id=due.gladiator_id;
  get diagnostics purged=row_count;
  return purged;
end $$;
revoke all on function private.grant_pioneer(bigint),private.signup_source_report(date),private.purge_signup_sources(integer)
  from public,anon,authenticated,service_role;

-- BEGIN SQL45 RESTATEMENTS
-- SQL23 source CHECK, extended by the cutover's dedicated notice source.
alter table public.gladiator_titles drop constraint if exists gladiator_titles_source_check;
alter table public.gladiator_titles add constraint gladiator_titles_source_check
  check (source in ('history','result','season','shop','market','sale','joined','award','release'));

-- SQL24 catalog, with its single release-only rule alongside Founder.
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
    {"id":"croesus","measure":"gold-earned","threshold":12000,"tier":3}
  ]'::jsonb
$$;

-- SQL22 ordinary evaluation excludes hand-given and release-only rules even if matching counters exist.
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

-- SQL24 creation, with optional metadata beside its canonical command.
create or replace function public.create_gladiator(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare command jsonb := input->'command'; allocation jsonb; total numeric; value jsonb; stat jsonb;
  existing public.operation_receipts%rowtype; result jsonb; gid uuid := gen_random_uuid(); receipt uuid := gen_random_uuid();
  weapon_id uuid := gen_random_uuid(); body_id uuid := gen_random_uuid(); now_ms bigint; slot bigint; item jsonb; item_id uuid; n integer := 0;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (select count(*) from jsonb_object_keys(input)) <> (case when input ? 'sourceCode' then 5 else 4 end)
    or not (input ?& array['command','starterItems','staminaMaximum','peakStrength'])
    or jsonb_typeof(command) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  -- One account lock covers all its operation IDs. Name's unique index also serializes different accounts.
  perform pg_advisory_xact_lock_shared(1600001,1);
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  if exists(select 1 from public.gladiators g join private.bots b on b.gladiator_id=g.id where g.owner_id=actor_id) then
    return jsonb_build_object('ok',false,'code','unauthenticated');
  end if;
  select * into existing from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=create_gladiator.operation_id;
  if found then
    if existing.request <> command then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return existing.result;
  end if;
  -- Gladiator appearance (M24): an optional sixth key, exactly a valid look.
  if (select count(*) from jsonb_object_keys(command)) <> (case when command ? 'appearance' then 6 else 5 end)
    or not (command ?& array['kind','operationId','name','classId','allocation'])
    or (command ? 'appearance' and private.valid_appearance(command->'appearance') is not true)
    or command->>'kind' is distinct from 'create-character' or command->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(command->'name') is distinct from 'string' or command->>'name' <> btrim(command->>'name')
    or not (command->>'name' ~ '^[A-Za-z0-9 _-]{3,20}$')
    or jsonb_typeof(command->'classId') is distinct from 'string' or command->>'classId' not in ('berserker','guardian','duelist') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  allocation := command->'allocation';
  if jsonb_typeof(allocation) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (select count(*) from jsonb_object_keys(allocation)) <> 5
    or not (allocation ?& array['strength','agility','vitality','endurance','precision']) then return jsonb_build_object('ok',false,'code','invalid'); end if;
  total := 0;
  for value in select v from jsonb_each(allocation) e(k,v) loop
    if jsonb_typeof(value) <> 'number' or value::text::numeric < 0 or value::text::numeric > 10 or trunc(value::text::numeric) <> value::text::numeric then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    total := total + value::text::numeric;
  end loop;
  if total <> 10 or jsonb_typeof(input->'staminaMaximum') is distinct from 'number'
    or jsonb_typeof(input->'starterItems') is distinct from 'array' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (input->>'staminaMaximum')::numeric not between 90 and 122
    or trunc((input->>'staminaMaximum')::numeric) <> (input->>'staminaMaximum')::numeric
    or jsonb_array_length(input->'starterItems') <> 2 then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  -- Catalog rolls come only from the backend's canonical v1 domain catalog, never from the player's command.
  for item in select * from jsonb_array_elements(input->'starterItems') loop
    if jsonb_typeof(item) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(item)) <> 6 or not (item ?& array['catalogId','catalogVersion','tier','rarity','stats','binding'])
      or item->>'catalogId' is distinct from (case when n=0 then 'sword:1:common' else 'light-armor:1:common' end)
      or item->>'catalogVersion' is distinct from 'v1' or item->'tier' is distinct from '1'::jsonb
      or item->>'rarity' is distinct from 'common' or item->>'binding' is distinct from 'tradable'
      or jsonb_typeof(item->'stats') is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    stat := item->'stats';
    if (select count(*) from jsonb_object_keys(stat)) <> 5 or not (stat ?& array['damage','armor','weight','intervalMs','attributes'])
      or jsonb_typeof(stat->'attributes') is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(stat->'attributes')) <> 5
      or not ((stat->'attributes') ?& array['strength','agility','vitality','endurance','precision']) then return jsonb_build_object('ok',false,'code','invalid'); end if;
    for value in select v from jsonb_each(stat-'attributes') e(k,v) union all select v from jsonb_each(stat->'attributes') e(k,v) loop
      if jsonb_typeof(value) is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
      if value::text::numeric not between 0 and 1000000000 or trunc(value::text::numeric*100) <> value::text::numeric*100 then
        return jsonb_build_object('ok',false,'code','invalid'); end if;
    end loop;
    if trunc((stat->>'intervalMs')::numeric) <> (stat->>'intervalMs')::numeric then return jsonb_build_object('ok',false,'code','invalid'); end if;
    n := n+1;
  end loop;
  if input->'peakStrength' is distinct from '28'::jsonb then return jsonb_build_object('ok',false,'code','invalid'); end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  slot := now_ms / 4800000;
  begin
    -- The look as sent, or null (the legacy look) when the command has none.
    insert into public.gladiators(id,owner_id,name,stamina_current,stamina_maximum,processed_slot_index,created_at_ms,orientation_end_ms,peak_strength,appearance)
      values(gid,actor_id,command->>'name',(input->>'staminaMaximum')::bigint,(input->>'staminaMaximum')::bigint,slot,now_ms,(slot+1)*4800000,(input->>'peakStrength')::numeric,
        command->'appearance');
    insert into public.builds(gladiator_id,current_build) values(gid,jsonb_build_object('version',1,'classId',command->>'classId','stance','balanced','allocations',allocation,
      'equipment',jsonb_build_object('weapon',weapon_id,'body',body_id,'offHand',null,'head',null,'feet',null)));
    insert into public.schedules(gladiator_id,schedule) values(gid,'{"morning":{"kind":"training"},"afternoon":{"kind":"expedition","expeditionId":"woodland"},"evening":{"kind":"rest"}}');
    insert into public.wallets(gladiator_id) values(gid);
    n := 0;
    for item in select * from jsonb_array_elements(input->'starterItems') loop
      item_id := case when n=0 then weapon_id else body_id end;
      insert into public.item_instances(id,gladiator_id,item) values(item_id,gid,item || jsonb_build_object('id',item_id,'ownerId',gid,'quantity',1,'origin','starter',
        'reservation',jsonb_build_object('kind','equipment','referenceId',gid)));
      n := n+1;
    end loop;
    result := jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('gladiatorId',gid));
  exception when unique_violation then
    gid := null;
    result := jsonb_build_object('ok',false,'code','conflict');
  end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,gid,command,sha256(convert_to(command::text,'UTF8')),result);
  if gid is not null then
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(gid,receipt,100,0,'creation');
    -- Validate metadata independently of the canonical command. The registry admits only canonical, active codes.
    if jsonb_typeof(input->'sourceCode')='string' and char_length(input->>'sourceCode') between 1 and 40
      and private.pioneer_launched() then
      insert into private.signup_sources(gladiator_id,code)
        select gid,c.code from private.signup_source_codes c
        where c.active and c.code=(input->>'sourceCode') collate "C";
    end if;
  end if;
  return result;
end $$;

-- SQL35 owner-only cutover. All grants, projections, and cutover records commit together.
create or replace function private.switch_to_rules_v3() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare prior jsonb; result jsonb; switched_at bigint;
begin
  perform 1 from private.coordinator where singleton for update;
  select s.result into prior from private.rules_switches s where s.version='v3';
  if found then
    if not private.pioneer_launched() then
      raise exception using errcode='55000',message='v3 switch predates Pioneer';
    end if;
    return prior||jsonb_build_object('replayed',true);
  end if;

  if exists(select 1 from private.boundaries where status<>'complete') then
    raise exception using errcode='55000',message='open boundary';
  end if;
  if private.active_rules_version() is distinct from 'v2' then
    raise exception using errcode='55000',message='unexpected rules version';
  end if;
  if not exists(select 1 from private.rules_versions where version='v3') then
    raise exception using errcode='55000',message='missing v3';
  end if;
  if current_setting('transaction_isolation')<>'read committed' then
    raise exception using errcode='55000',message='unsupported transaction isolation';
  end if;

  -- Section 6: the population fence (21-economy.sql's): every gladiator creation (public.create_gladiator, private.create_bot) holds
  -- this lock shared from before its account lock to its commit, so taking it exclusively waits for the creations under way and holds
  -- new ones until this transaction commits, when v3 is active: such a gladiator is created after the switch and has no reset.
  perform pg_advisory_xact_lock(1600001,1);
  switched_at:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  -- A separate READ COMMITTED statement after the fence wait sees every gladiator committed by then (plan decision D7): each one that is
  -- not a bot gets its one free attribute reset, granted now.
  insert into public.attribute_resets(gladiator_id,granted_at_ms)
    select g.id,switched_at from public.gladiators g where not exists(select 1 from private.bots b where b.gladiator_id=g.id)
    on conflict (gladiator_id) do nothing;

  update private.rules_versions set active=false where version='v2';
  update private.rules_versions set active=true where version='v3';
  perform private.grant_pioneer(switched_at);
  -- Finish character writes before the global revision lock. Their own revision triggers stay deferred.
  set constraints public.project_changed_character immediate;
  set constraints public.project_changed_character deferred;
  result:=jsonb_build_object('ok',true,'version','v3','switchedAtMs',switched_at,'replayed',false);
  insert into private.rules_switches(version,switched_at_ms,result) values('v3',switched_at,result);
  insert into private.pioneer_launch(singleton) values(true) on conflict (singleton) do nothing;
  -- mirror_rules_version copies the version at commit. The switch invalidates once alongside changed-profile increments.
  update public.world_revision_state set revision=revision+1 where singleton;
  return result;
end $$;

-- SQL14 hourly retention remains on the existing scheduler. The bounded source purge runs before
-- other cleanup takes the revision lock and uses the same protected transaction and failure handling.
create or replace function private.cleanup_tick() returns jsonb language plpgsql security invoker set search_path='' as $$
declare now_ms bigint; v_result jsonb; failure text;
begin
  if not coalesce((select enabled from private.scheduler where singleton),false) then return jsonb_build_object('ok',true,'skipped','disabled'); end if;
  now_ms:=private.planning_now_ms();
  begin
    perform private.purge_signup_sources(500);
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

revoke all on function private.title_rules(),private.award_titles(uuid,bigint,uuid,text,jsonb),
  public.create_gladiator(uuid,uuid,jsonb),private.switch_to_rules_v3(),private.cleanup_tick()
  from public,anon,authenticated,service_role;
grant execute on function private.title_rules(),private.award_titles(uuid,bigint,uuid,text,jsonb),
  public.create_gladiator(uuid,uuid,jsonb) to service_role;
-- END SQL45 RESTATEMENTS

notify pgrst,'reload schema';
commit;
