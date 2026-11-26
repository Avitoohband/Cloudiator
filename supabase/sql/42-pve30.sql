-- SQL42. Stage the retained v4 readers and authorities. Activation is a separate operator action.
begin;

insert into private.rules_versions(version,active) values ('v4',false) on conflict (version) do nothing;

create or replace function private.pve30_expedition_level(destination text,rules text) returns integer
language sql immutable security invoker set search_path='' as $$
  select case destination when 'woodland' then 1 when 'outpost' then 5 when 'mountain' then 10
    else case when rules='v4' then case destination when 'slatewater-ford' then 15 when 'cinderstep-pass' then 20
      when 'stormglass-ridge' then 25 when 'sunbreak-summit' then 30 end end end
$$;

create or replace function private.pve30_dungeon_level(destination text,rules text) returns integer
language sql immutable security invoker set search_path='' as $$
  select case destination when 'wolf-den' then 3 when 'raider-stronghold' then 7 when 'troll-hall' then 12
    else case when rules='v4' then case destination when 'siltgate-cistern' then 17 when 'ashvault-foundry' then 22
      when 'skychain-bastion' then 27 end end end
$$;

create or replace function private.pve30_training_allowance(level bigint) returns bigint
language sql immutable strict security invoker set search_path='' as $$
  select case when level>=30 then 140 else 10+4*level end
$$;

create or replace function private.pve30_allocation_valid(allocation jsonb,earned bigint) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare attrs text[]:=array['strength','agility','vitality','endurance','precision']; k text; total numeric:=0;
begin
  if jsonb_typeof(allocation) is distinct from 'object' or not allocation ?& attrs
    or earned is null or earned not between 10 and 140 then return false; end if;
  if (select count(*) from jsonb_object_keys(allocation))<>5 then return false; end if;
  foreach k in array attrs loop
    if not private.safe_integer(allocation->k) then return false; end if;
    total:=total+(allocation->>k)::numeric;
  end loop;
  return total<=earned;
end $$;

create or replace function private.pve30_arena_allocations(allocation jsonb) returns jsonb
language sql immutable strict security invoker set search_path='' as $$
  with weights as (
    select k,ord,(allocation->>k)::numeric::bigint as points
    from unnest(array['strength','vitality','precision']) with ordinality as keys(k,ord)
  ), total as (
    select sum(value::text::numeric)::bigint as spent from jsonb_each(allocation)
  ), ranked as (
    select k,points*130/spent as whole,
      row_number() over(order by points*130%spent desc,ord) as rank,
      sum(points*130) over()/spent-sum(points*130/spent) over() as leftover
    from weights cross join total where spent>130
  )
  select allocation||coalesce((select jsonb_object_agg(k,whole+case when rank<=floor(leftover) then 1 else 0 end) from ranked),'{}'::jsonb)
$$;

create or replace function private.pve30_arena_attributes(input jsonb) returns jsonb
language sql immutable strict security invoker set search_path='' as $$
  with build as (
    select private.pve30_arena_allocations(input->'build'->'allocations') as allocation,input->'build'->>'classId' as class
  ), attributes as (
    select a.key,
      5+a.value::numeric+coalesce((select sum(round((item->'stats'->'attributes'->>a.key)::numeric,2))
        from jsonb_array_elements(input->'items') item where item->>'catalogVersion'<>'v2'),0) as amount,
      case when build.class='berserker' and a.key='strength' then 1.10
        when build.class='guardian' and a.key in ('vitality','endurance') then 1.05
        when build.class='duelist' and a.key in ('agility','precision') then 1.05 else 1 end as multiplier
    from build cross join lateral jsonb_each_text(build.allocation) a
  )
  select jsonb_object_agg(key,round(amount*multiplier,2)) from attributes
$$;

create or replace function private.pve30_index_league(level bigint,earned bigint,peak numeric) returns text
language sql immutable strict security invoker set search_path='' as $$
  select case when i>=108 then 'champion' when i>=100 then 'diamond' when i>=80 then 'platinum'
    when i>=60 then 'gold' when i>=25 then 'silver' else 'bronze' end
  from (select 2*level+div(earned,5)+floor(peak/10) as i) score
$$;

create or replace function private.pve30_apply_xp(level bigint,xp bigint,award bigint) returns jsonb
language plpgsql stable strict security invoker set search_path='' as $$
declare current_level bigint:=level; progress numeric:=xp::numeric+award;
begin
  if level not between 1 and 30 or xp<0 or award<0 then raise exception 'invalid progression'; end if;
  while current_level<30 and progress>=100*current_level loop
    progress:=progress-100*current_level;
    current_level:=current_level+1;
  end loop;
  return jsonb_build_object('level',current_level,'xp',case when current_level=30 then 0 else progress end);
end $$;

create or replace function private.pve30_week_start(slot_index bigint) returns bigint
language sql immutable strict security invoker set search_path='' as $$
  -- UNIX Thursday is three days after Monday. Both day and week boundaries are also slot boundaries.
  select (floor((slot_index*4800000::numeric+259200000)/604800000)*604800000-259200000)::bigint
$$;

create or replace function private.pve30_item_templates()
returns table(template text,tier integer,slot text,damage numeric,interval_ms integer,weight integer,armor numeric)
language sql immutable security invoker set search_path='' as $$
  values
    ('slatewater-axe',15,'weapon',20::numeric,1400,6,0),('reedstring-bow',15,'weapon',15,1100,3,0),
    ('ford-buckler',15,'offHand',0,0,5,6.5),('silt-hood',15,'head',0,0,1,4),
    ('ford-coat',15,'body',0,0,5,8),('reedwalk-boots',15,'feet',0,0,2,3),
    ('siltgate-blade',17,'weapon',18,1000,4,0),('canal-pike',17,'weapon',21,1200,6,0),
    ('sluice-shield',17,'offHand',0,0,5,7),('cistern-helm',17,'head',0,0,4,6.5),
    ('sluiceplate',17,'body',0,0,11,12),('mooring-boots',17,'feet',0,0,4,4),
    ('cinderstep-axe',20,'weapon',24,1175,6,0),('embercord-bow',20,'weapon',28,1100,3,0),
    ('ashwood-shield',20,'offHand',0,0,5,7.5),('kiln-hood',20,'head',0,0,1,6),
    ('cinderweave-coat',20,'body',0,0,5,12),('cinderstep-boots',20,'feet',0,0,2,4),
    ('bellows-blade',22,'weapon',23,1000,4,0),('ashvault-spear',22,'weapon',27,1200,6,0),
    ('clinker-shield',22,'offHand',0,0,5,8),('bellows-helm',22,'head',0,0,4,7),
    ('ashvault-plate',22,'body',0,0,11,13),('rivet-boots',22,'feet',0,0,4,4.5),
    ('stormglass-axe',25,'weapon',29,1125,6,0),('ridgewire-bow',25,'weapon',33,1100,3,0),
    ('stormglass-shield',25,'offHand',0,0,5,8.5),('ridge-hood',25,'head',0,0,1,7),
    ('windbreak-coat',25,'body',0,0,5,12.5),('ridgewalk-boots',25,'feet',0,0,2,4.5),
    ('chainward-blade',27,'weapon',27,1000,4,0),('skychain-spear',27,'weapon',31,1200,6,0),
    ('bastion-shield',27,'offHand',0,0,5,9),('skychain-helm',27,'head',0,0,4,7.5),
    ('chainward-plate',27,'body',0,0,11,14),('chainstep-boots',27,'feet',0,0,4,5),
    ('sunbreak-blade',30,'weapon',30,1000,4,0),('horizon-bow',30,'weapon',29,1100,3,0),
    ('summit-shield',30,'offHand',0,0,5,9),('sunbreak-helm',30,'head',0,0,4,8),
    ('summit-plate',30,'body',0,0,11,14),('crest-boots',30,'feet',0,0,4,5)
$$;

create or replace function private.pve30_item_matches(item jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select exists(select 1 from private.pve30_item_templates() t
    cross join (values ('common',1.00),('uncommon',1.15),('rare',1.30)) r(rarity,factor)
    where item->>'catalogVersion'='v2' and item->>'catalogId'=t.template||':'||t.tier||':'||r.rarity
      and item->'tier'=to_jsonb(t.tier) and item->>'rarity'=r.rarity and item->'quantity'='1'::jsonb
      and item->>'binding'='bound' and item->>'origin'='expedition'
      and item->'stats'=jsonb_build_object('damage',round(t.damage*r.factor,2),'intervalMs',t.interval_ms,
        'weight',t.weight,'armor',round(t.armor*r.factor,2),
        'attributes','{"strength":0,"agility":0,"vitality":0,"endurance":0,"precision":0}'::jsonb))
$$;

create or replace function private.pve30_weapon(item jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select case when item->>'catalogVersion'='v2' then exists(
    select 1 from private.pve30_item_templates() t where t.slot='weapon'
      and item->>'catalogId'=t.template||':'||t.tier||':'||(item->>'rarity'))
    else coalesce(item->>'catalogId' ~ '^(sword|axe|spear|bow):',false) end
$$;

create or replace function private.pve30_valid_loot(loot jsonb,drop_level bigint,salvage bigint,gear_limit integer) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare item jsonb; gears integer:=0; salvage_granted numeric:=0;
begin
  if jsonb_typeof(loot) is distinct from 'array' then return false; end if;
  if jsonb_array_length(loot)>gear_limit+1 then return false; end if;
  for item in select value from jsonb_array_elements(loot) loop
    if jsonb_typeof(item) is distinct from 'object' or not (item ?& array['catalogId','catalogVersion','origin','quantity'])
      or item-array['catalogId','catalogVersion','origin','quantity']<>'{}'::jsonb
      or item->>'origin' is distinct from 'expedition' or not private.safe_integer(item->'quantity',1) then return false; end if;
    if item->>'catalogId'='salvage' and item->>'catalogVersion'='v1' then
      salvage_granted:=salvage_granted+(item->>'quantity')::numeric;
    elsif item->>'catalogVersion'='v2' and item->'quantity'='1'::jsonb and exists (
      select 1 from private.pve30_item_templates() t cross join (values ('common'),('uncommon'),('rare')) r(rarity)
      where t.tier=drop_level and item->>'catalogId'=t.template||':'||t.tier||':'||r.rarity) then
      gears:=gears+1;
    else return false; end if;
  end loop;
  return gears<=gear_limit and salvage_granted=salvage;
end $$;

create or replace function private.pve30_solo_plan_valid(activity_id uuid,choice jsonb,plan jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare activity public.activities%rowtype; depth_value integer; room_xp integer:=0; room_gold integer:=0;
  boss_xp integer; boss_gold integer; salvage integer;
  fights integer:=3; interval_ms bigint:=1200000; encounter jsonb; stage jsonb; step integer:=0; wins integer:=0;
  shown integer:=0; won boolean:=true; fallen boolean:=false; full_clear boolean; expected_xp integer; expected_gold integer;
begin
  select * into activity from public.activities where id=activity_id;
  if not found then return false; end if;
  if activity.resolved_kind='deep' then
    fights:=4;
    interval_ms:=960000;
    if choice->'depth' is null or choice->'depth' not in ('15','20','25','30') then return false; end if;
    depth_value:=(choice->>'depth')::integer;
    select d.room_xp,d.room_gold,d.boss_xp,d.boss_gold,d.salvage into room_xp,room_gold,boss_xp,boss_gold,salvage
      from (values (15,65,4,430,22,6),(20,90,5,600,28,8),(25,120,6,810,35,10),(30,150,7,1050,42,12))
        d(depth,room_xp,room_gold,boss_xp,boss_gold,salvage) where d.depth=depth_value;
  else
    select d.tier,d.xp,d.gold,d.salvage into depth_value,boss_xp,boss_gold,salvage
      from (values ('slatewater-ford',15,300,20,3),('cinderstep-pass',20,500,25,4),
        ('stormglass-ridge',25,750,30,5),('sunbreak-summit',30,950,35,6))
        d(destination,tier,xp,gold,salvage) where d.destination=choice->>'expeditionId';
  end if;
  if depth_value is null or boss_xp is null or jsonb_array_length(plan->'encounters') not between 1 and fights then return false; end if;
  for encounter in select value from jsonb_array_elements(plan->'encounters') loop
    step:=step+1;
    if not won or fallen or encounter->'index' is distinct from to_jsonb(step)
      or encounter->'dependsOn' is distinct from coalesce(to_jsonb(nullif(step-1,0)),'null'::jsonb)
      or encounter->'revealOffsetMs' is distinct from to_jsonb(step*interval_ms)
      or encounter->'battleLog'->>'rulesVersion' is distinct from 'v4'
      or encounter->'battleLog'->'participants'->0->>'gladiatorId' is distinct from activity.gladiator_id::text
      or jsonb_typeof(encounter->'success') is distinct from 'boolean' then return false; end if;
    won:=encounter->'battleLog'->>'winnerId'=activity.gladiator_id::text;
    if encounter->'success' is distinct from to_jsonb(won) then return false; end if;
    if won then wins:=wins+1; end if;
    fallen:=activity.resolved_kind='deep' and encounter->'battleLog'->'finalHp'->0='0'::jsonb;
  end loop;
  full_clear:=step=fights and won;
  if (won and not fallen and step<>fights) or plan->'success' is distinct from to_jsonb(full_clear) then return false; end if;
  for stage in select value from jsonb_array_elements(plan->'stages') loop
    if stage->>'kind'='encounter' then
      encounter:=plan->'encounters'->shown;
      shown:=shown+1;
      if encounter is null or stage->'battleLog' is distinct from encounter->'battleLog'
        or stage->'revealedAtMs' is distinct from to_jsonb(activity.starts_at_ms+shown*interval_ms) then return false; end if;
    elsif stage ? 'battleLog' then return false;
    end if;
  end loop;
  if shown<>step then return false; end if;
  if activity.resolved_kind='deep' and step=4 and exists(
    select 1 from jsonb_array_elements(plan->'encounters'->3->'battleLog'->'events') e
    where e->>'kind'='attack' and e->>'defenderId'=activity.gladiator_id::text
      and (e->>'damage')::numeric>floor((plan->'encounters'->3->'battleLog'->'participants'->0->>'maxHealth')::numeric*.3))
    then return false; end if;
  expected_xp:=least(wins,fights-1)*room_xp+case when full_clear then boss_xp else 0 end;
  expected_gold:=least(wins,fights-1)*room_gold+case when full_clear then boss_gold else 0 end;
  return plan->'rewards'->'xp'=to_jsonb(expected_xp) and plan->'rewards'->'money'=to_jsonb(expected_gold)
    and private.pve30_valid_loot(plan->'rewards'->'loot',depth_value,case when full_clear then salvage else 0 end,case when full_clear then 1 else 0 end);
end $$;

create or replace function private.pve30_grant_valid(grant_input jsonb,loot jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare plan jsonb:=grant_input->'plan'; entry jsonb; salvage_expected bigint:=0; salvage_accounted bigint:=0;
  converted bigint:=0; sale numeric:=0; units bigint; expected jsonb; awarded jsonb;
begin
  if jsonb_typeof(plan) is distinct from 'object' or jsonb_typeof(loot) is distinct from 'array'
    or jsonb_typeof(plan->'retained') is distinct from 'array' or jsonb_typeof(plan->'stacked') is distinct from 'array'
    or jsonb_typeof(plan->'overflow') is distinct from 'array'
    or jsonb_typeof(coalesce(plan->'boundOverflow','[]'::jsonb)) is distinct from 'array'
    or not private.safe_integer(plan->'overflowMoney')
    or (plan ? 'overflowSalvage' and not private.safe_integer(plan->'overflowSalvage')) then return false; end if;
  select coalesce(sum((x->>'quantity')::numeric),0) into salvage_expected
    from jsonb_array_elements(loot) x where x->>'catalogId'='salvage' and x->>'catalogVersion'='v1';
  select coalesce(jsonb_object_agg(id,n),'{}'::jsonb) into expected from (
    select x->>'catalogId' as id,count(*) as n from jsonb_array_elements(loot) x
      where x->>'catalogVersion'='v2' group by x->>'catalogId') by_id;
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    if entry->>'catalogId'='salvage' and entry->>'catalogVersion'='v1' and private.safe_integer(entry->'quantity',1) then
      salvage_accounted:=salvage_accounted+(entry->>'quantity')::numeric;
    elsif not private.pve30_item_matches(entry) then return false; end if;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    if not private.safe_integer(entry->'quantity',1) then return false; end if;
    salvage_accounted:=salvage_accounted+(entry->>'quantity')::numeric;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'overflow') loop
    if entry->>'catalogId' is distinct from 'salvage' or not private.safe_integer(entry->'quantity',1)
      or entry->'unitValue' is distinct from '4'::jsonb or not private.safe_integer(entry->'money') then return false; end if;
    if (entry->>'money')::numeric<>(entry->>'quantity')::numeric*4 then return false; end if;
    salvage_accounted:=salvage_accounted+(entry->>'quantity')::numeric;
    sale:=sale+(entry->>'money')::numeric;
  end loop;
  for entry in select value from jsonb_array_elements(coalesce(plan->'boundOverflow','[]'::jsonb)) loop
    if jsonb_typeof(entry) is distinct from 'object' or entry-array['catalogId','catalogVersion','salvage']<>'{}'::jsonb
      or entry->>'catalogVersion' is distinct from 'v2' or not private.safe_integer(entry->'salvage',3)
      or expected->(entry->>'catalogId') is null then return false; end if;
    units:=case split_part(entry->>'catalogId',':',3) when 'common' then 3 when 'uncommon' then 4 when 'rare' then 5 end;
    if units is null or entry->'salvage' is distinct from to_jsonb(units) then return false; end if;
    converted:=converted+units;
  end loop;
  select coalesce(jsonb_object_agg(id,n),'{}'::jsonb) into awarded from (
    select x->>'catalogId' as id,count(*) as n
    from jsonb_array_elements((plan->'retained')||coalesce(plan->'boundOverflow','[]'::jsonb)) x
    where x->>'catalogVersion'='v2' group by x->>'catalogId') by_id;
  return awarded=expected and converted=coalesce((plan->>'overflowSalvage')::numeric,0)
    and salvage_expected+converted=salvage_accounted and sale=(plan->>'overflowMoney')::numeric;
end $$;

create or replace function private.pve30_dungeon_reward_valid(site text,mode text,level bigint,wins jsonb,outcome jsonb) returns boolean
language plpgsql stable security invoker set search_path='' as $$
declare pay record; rooms integer; boss boolean; over_band boolean; xp integer; gold integer;
begin
  select * into pay from (values (17,21,255,430,537,5,105,18),(22,26,280,380,475,6,110,20),(27,30,315,310,387,7,115,22))
    r(tier,band,room_xp,boss_xp,challenge_xp,room_gold,boss_gold,salvage) where r.tier=private.pve30_dungeon_level(site,'v4');
  if not found or level is null then return false; end if;
  boss:=wins @> '[4]'::jsonb;
  rooms:=jsonb_array_length(wins)-boss::int;
  over_band:=level>pay.band;
  xp:=rooms*pay.room_xp+case when boss then case when mode='challenge' then pay.challenge_xp else pay.boss_xp end else 0 end;
  gold:=rooms*pay.room_gold+case when boss then pay.boss_gold else 0 end;
  if over_band then xp:=xp/2; gold:=gold/2; end if;
  return outcome->'overLevel'=to_jsonb(over_band) and outcome->'rewards'->'xp'=to_jsonb(xp)
    and outcome->'rewards'->'money'=to_jsonb(gold)
    and private.pve30_valid_loot(outcome->'rewards'->'loot',pay.tier,
      case when boss then pay.salvage+case when mode='challenge' then 3 else 0 end else 0 end,jsonb_array_length(wins));
end $$;

alter table public.activities drop constraint if exists activities_resolved_kind_check,
  add constraint activities_resolved_kind_check check (resolved_kind in ('training','rest','expedition','arena','tournament','dungeon','deep'));
alter table public.activities add column if not exists dungeon_mode text,
  add column if not exists dungeon_challenge_fallback boolean not null default false;
alter table public.activities drop constraint if exists pve30_activity_dungeon_mode_check,
  add constraint pve30_activity_dungeon_mode_check check (dungeon_mode in ('standard','challenge'));
alter table private.dungeon_parties add column if not exists dungeon_mode text not null default 'standard';
alter table private.dungeon_parties drop constraint if exists pve30_party_mode_check,
  add constraint pve30_party_mode_check check (dungeon_mode in ('standard','challenge'));
alter table private.dungeon_runs add column if not exists dungeon_mode text not null default 'standard';
alter table private.dungeon_runs drop constraint if exists dungeon_runs_dungeon_id_check,
  drop constraint if exists dungeon_runs_check,
  drop constraint if exists pve30_dungeon_run_id_check,
  add constraint dungeon_runs_dungeon_id_check check (private.pve30_dungeon_level(dungeon_id,'v4') is not null),
  add constraint pve30_dungeon_run_id_check check (dungeon_mode in ('standard','challenge') and
    run_id ~ ('^dungeon:'||slot_index||':'||dungeon_id||case when dungeon_mode='challenge' then ':challenge:' else ':' end||'[1-9][0-9]*$'));

-- SQL37 retained every accepted spar's rules, seed and recipe. Add v4 while preserving the other checks.
do $$
declare existing text;
begin
  select c.conname into existing from pg_catalog.pg_constraint c
    where c.conrelid='private.friend_spars'::regclass and c.contype='c'
      and pg_catalog.pg_get_constraintdef(c.oid) like '%rules_version%' and pg_catalog.pg_get_constraintdef(c.oid) like '%recipe%';
  if existing is null then raise exception 'missing accepted spar constraint'; end if;
  execute format('alter table private.friend_spars drop constraint %I',existing);
end $$;
alter table private.friend_spars add constraint friend_spars_retained_recipe_check check (
  (accepted_at is null and replay_expires_at is null and rules_version is null and seed is null and recipe is null
    and log is null and attempts=0 and lease_token is null)
  or (accepted_at is not null and accepted_at>=created_at and accepted_at<expires_at
    and replay_expires_at is not null and replay_expires_at=accepted_at+interval '168 hours'
    and rules_version is not null and rules_version in ('v1','v3','v4')
    and seed is not null and seed~'^[0-9a-f]{64}$'
    and jsonb_typeof(recipe) is not distinct from 'array'
    and (case when jsonb_typeof(recipe)='array' then jsonb_array_length(recipe)=2 else false end)));
-- The ownership history (SQL22) records every gear id a gladiator receives, so it admits the catalog v2 tiers (15-30) beside
-- v1's 1, 5 and 10; without them a level-30 drop failed its settlement (observed 2026-11-26, the PvE-30 DB run).
alter table public.item_firsts drop constraint if exists item_firsts_catalog_id_check;
alter table public.item_firsts add constraint item_firsts_catalog_id_check
  check (catalog_id ~ '^[a-z][a-z-]*:(1|5|10|15|17|20|22|25|27|30):(common|uncommon|rare|renown)$');

create table if not exists private.deep_bookings (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  slot_index bigint not null check (slot_index between 1 and 1876499843 and slot_index%3=1),
  week_start_ms bigint not null check (week_start_ms=private.pve30_week_start(slot_index)),
  depth smallint not null check (depth in (15,20,25,30)),
  version bigint not null default 1 check (version between 1 and 9007199254740991),
  status text not null default 'planned' check (status in ('planned','cancelled','started','rested')),
  created_at_ms bigint not null check (created_at_ms<slot_index*4800000),
  unique (owner_id,slot_index)
);
create unique index if not exists deep_bookings_planned_owner_week_idx on private.deep_bookings(owner_id,week_start_ms) where status='planned';
create index if not exists deep_bookings_gladiator_idx on private.deep_bookings(gladiator_id);
create index if not exists deep_bookings_slot_idx on private.deep_bookings(slot_index,id);

create table if not exists private.deep_attempts (
  owner_id uuid not null,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  week_start_ms bigint not null,
  slot_index bigint not null check (slot_index between 1 and 1876499843 and slot_index%3=1),
  depth smallint not null check (depth in (15,20,25,30)),
  activity_id uuid unique references public.activities(id) on delete set null,
  started_at_ms bigint not null,
  primary key (owner_id,week_start_ms),
  check (week_start_ms=private.pve30_week_start(slot_index))
);
create index if not exists deep_attempts_gladiator_idx on private.deep_attempts(gladiator_id);
create index if not exists deep_attempts_slot_idx on private.deep_attempts(slot_index,owner_id);

alter table private.deep_bookings enable row level security;
alter table private.deep_attempts enable row level security;
revoke all on private.deep_bookings,private.deep_attempts from public,anon,authenticated,service_role;
grant select,insert,delete on private.deep_bookings,private.deep_attempts to service_role;
grant update(depth,version,status,created_at_ms) on private.deep_bookings to service_role;
drop policy if exists backend_only on private.deep_bookings;
create policy backend_only on private.deep_bookings to service_role using(true) with check(true);
drop policy if exists backend_only on private.deep_attempts;
create policy backend_only on private.deep_attempts to service_role using(true) with check(true);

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
  select jsonb_build_object('depth',b.depth,'slotIndex',b.slot_index,'version',b.version,'status',b.status)
    into booking from private.deep_bookings b where b.owner_id=actor_id and b.gladiator_id=g and b.slot_index=target and b.status<>'cancelled';
  return jsonb_build_object('ok',true,'value',jsonb_build_object('slotIndex',target,'weekStartMs',week_ms,
    'attemptUsed',exists(select 1 from private.deep_attempts a where a.owner_id=actor_id and a.week_start_ms=week_ms),'booking',booking));
end $$;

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
    if exists(select 1 from private.dungeon_party_members m join private.dungeon_parties p on p.id=m.party_id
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
    then raise exception 'invalid Deep booking'; end if;
  if a.resolved_kind='deep' then
    insert into private.deep_attempts(owner_id,gladiator_id,week_start_ms,slot_index,depth,activity_id,started_at_ms)
      values(b.owner_id,b.gladiator_id,b.week_start_ms,b.slot_index,b.depth,a.id,now_ms);
    update private.deep_bookings set status='started' where id=b.id;
  elsif a.resolved_kind='rest' and a.fallback then
    update private.deep_bookings set status='rested' where id=b.id;
  else raise exception 'invalid Deep start'; end if;
end $$;

revoke all on function public.deep_read(uuid),public.deep_command(uuid,uuid,jsonb),
  private.pve30_expedition_level(text,text),private.pve30_dungeon_level(text,text),private.pve30_training_allowance(bigint),
  private.pve30_allocation_valid(jsonb,bigint),private.pve30_arena_allocations(jsonb),private.pve30_arena_attributes(jsonb),
  private.pve30_index_league(bigint,bigint,numeric),private.pve30_apply_xp(bigint,bigint,bigint),private.pve30_week_start(bigint),
  private.pve30_item_templates(),private.pve30_item_matches(jsonb),private.pve30_weapon(jsonb),private.pve30_valid_loot(jsonb,bigint,bigint,integer),
  private.pve30_solo_plan_valid(uuid,jsonb,jsonb),private.pve30_dungeon_reward_valid(text,text,bigint,jsonb,jsonb),
  private.pve30_grant_valid(jsonb,jsonb),
  private.pve30_bind_deep(uuid,bigint) from public,anon,authenticated;
grant execute on function public.deep_read(uuid),public.deep_command(uuid,uuid,jsonb),
  private.pve30_expedition_level(text,text),private.pve30_dungeon_level(text,text),private.pve30_training_allowance(bigint),
  private.pve30_allocation_valid(jsonb,bigint),private.pve30_arena_allocations(jsonb),private.pve30_arena_attributes(jsonb),
  private.pve30_index_league(bigint,bigint,numeric),private.pve30_apply_xp(bigint,bigint,bigint),private.pve30_week_start(bigint),
  private.pve30_item_templates(),private.pve30_item_matches(jsonb),private.pve30_weapon(jsonb),private.pve30_valid_loot(jsonb,bigint,bigint,integer),
  private.pve30_solo_plan_valid(uuid,jsonb,jsonb),private.pve30_dungeon_reward_valid(text,text,bigint,jsonb,jsonb),
  private.pve30_grant_valid(jsonb,jsonb),
  private.pve30_bind_deep(uuid,bigint) to service_role;

-- BEGIN SQL42 CUTOVER

-- Level-30 cutover. The database owner runs it once at a settled boundary.
create table if not exists private.pve30_activation (
  singleton boolean primary key default true check(singleton),
  activation_slot bigint not null check(activation_slot>=0),
  activated_at_ms bigint not null check(activated_at_ms>=0),
  result jsonb not null check(jsonb_typeof(result)='object')
);
alter table private.pve30_activation enable row level security;
revoke all on private.pve30_activation from public,anon,authenticated,service_role;

create table if not exists public.pve30_adjustments (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  adjustment jsonb not null check(jsonb_typeof(adjustment)='object')
);
alter table public.pve30_adjustments enable row level security;
revoke all on public.pve30_adjustments from public,anon,authenticated,service_role;
grant select on public.pve30_adjustments to authenticated,service_role;
drop policy if exists owner_read on public.pve30_adjustments;
create policy owner_read on public.pve30_adjustments for select to authenticated using (
  gladiator_id in (select g.id from public.gladiators g where g.owner_id=(select auth.uid()))
);

create or replace function private.pve30_normalize_allocations(allocation jsonb, budget bigint) returns jsonb
language plpgsql immutable strict security invoker set search_path='' as $$
declare attrs text[]:=array['strength','agility','vitality','endurance','precision'];
  spent bigint; normalized jsonb;
begin
  if budget not between 0 and 140 or jsonb_typeof(allocation)<>'object' then
    raise exception using errcode='23514',message='invalid level-30 allocation budget';
  end if;
  if not allocation ?& attrs or (select count(*) from jsonb_object_keys(allocation))<>5
    or exists(select 1 from unnest(attrs) a where jsonb_typeof(allocation->a) is distinct from 'number'
      or (allocation->>a) !~ '^[0-9]{1,10}$') then
    raise exception using errcode='23514',message='invalid allocation at level-30 cutover';
  end if;
  select sum((allocation->>a)::bigint) into spent from unnest(attrs) a;
  if spent<=budget then return allocation; end if;
  with shares as (
    select name,ord,(allocation->>name)::bigint*budget as numerator
    from unnest(attrs) with ordinality as inputs(name,ord)
  ), ranked as (
    select name,numerator/spent as whole,
      row_number() over(order by numerator%spent desc,ord) as rank,
      budget-sum(numerator/spent) over() as remaining
    from shares
  )
  select jsonb_object_agg(name,whole+case when rank<=remaining then 1 else 0 end)
    into normalized from ranked;
  return normalized;
end $$;
revoke all on function private.pve30_normalize_allocations(jsonb,bigint) from public,anon,authenticated,service_role;

-- The lock order matches the v3 switch and M43's population/owner guards.
-- Complete prior progression work before making the new policy authoritative.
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
  if exists(select from private.boundaries where status<>'complete') or exists(
    select from public.activities a where a.status<>'completed'
      and coalesce(a.resolved_kind,a.requested->>'kind') in ('training','expedition','dungeon','deep')
  ) then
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

create or replace function private.guard_pve30_progression() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if private.active_rules_version()='v4' and (new.level>30 or (new.level=30 and new.xp<>0)
    or new.earned_points>140 or new.unspent_points>new.earned_points) then
    raise exception using errcode='23514',message='level-30 progression cap exceeded';
  end if;
  return new;
end $$;
revoke all on function private.guard_pve30_progression() from public,anon,authenticated;
grant execute on function private.guard_pve30_progression() to service_role;
drop trigger if exists guard_pve30_progression on public.gladiators;
create trigger guard_pve30_progression before insert or update of level,xp,earned_points,unspent_points
  on public.gladiators for each row execute function private.guard_pve30_progression();

-- SQL41 owner projection with owner-only level-30 adjustment and Deep activity fields.

-- END SQL42 CUTOVER
-- BEGIN SQL42 RESTATEMENTS

-- SQL24 restates this constraint when historical economy fixtures replay.
alter table public.activities drop constraint if exists activities_resolved_kind_check,
  add constraint activities_resolved_kind_check check (resolved_kind in ('training','rest','expedition','arena','tournament','dungeon','deep'));

-- Latest source: 35-balance.sql, line 294.
create or replace function private.rules_at_least_v2(version text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(version in ('v2','v3','v4'),false)
$$;

-- Latest source: 40-season-pass.sql, line 234.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['answer-dungeon-party-invite','block-player','buy-back','buy-bag-slots','buy-listing','buy-shop','cancel-build',
    'cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing',
    'cancel-spar-invite','change-appearance','claim-daily-reward','claim-season-day','claim-season-reward','create-character','create-dungeon-party',
    'create-listing','discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','queue-build','redeem-coupon','remove-friend',
    'respond-to-friend-request','respond-to-spar-invite','salvage-item','sell-item','send-feedback',
    'send-friend-request','send-spar-invite','set-looks','set-tournament-opt-in','unblock-player','wear-title']::text[]
$$;

-- Latest source: 38-parties.sql, line 466.
create or replace function public.friends_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; id_key text; target uuid;
  actor_gladiator uuid; peer_owner uuid; peer_gladiator uuid; owner_a uuid; owner_b uuid;
  link_row private.friend_links%rowtype; spar_row private.friend_spars%rowtype; prior public.operation_receipts%rowtype;
  guard_row record; at_time timestamptz; party_slot bigint; receipt uuid:=gen_random_uuid(); digest bytea;
  row_id uuid; status text; result jsonb; combat_version text; first_build jsonb; second_build jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(input) is distinct from 'object'
    or input->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  id_key:=case kind
    when 'send-friend-request' then 'targetGladiatorId'
    when 'remove-friend' then 'targetGladiatorId'
    when 'block-player' then 'targetGladiatorId'
    when 'unblock-player' then 'targetGladiatorId'
    when 'send-spar-invite' then 'targetGladiatorId'
    when 'respond-to-friend-request' then 'requestId'
    when 'cancel-friend-request' then 'requestId'
    when 'respond-to-spar-invite' then 'sparId'
    when 'cancel-spar-invite' then 'sparId'
  end;
  if id_key is null or jsonb_typeof(input->id_key) is distinct from 'string'
    or input->>id_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    or exists(select 1 from jsonb_object_keys(input) as field(name) where field.name not in ('kind','operationId',id_key,'decision'))
    or (kind in ('respond-to-friend-request','respond-to-spar-invite') and coalesce(decision,'') not in ('accept','decline'))
    or (kind not in ('respond-to-friend-request','respond-to-spar-invite') and input ? 'decision') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  target:=(input->>id_key)::uuid;
  digest:=sha256(convert_to(input::text,'UTF8'));

  -- A committed retry may outlive the relationship or invitation. Authorize the receipt by account and payload only.
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=friends_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if id_key='targetGladiatorId' then
    select g.owner_id,g.id into peer_owner,peer_gladiator from public.gladiators g where g.id=target;
  elsif id_key='requestId' then
    select case when f.owner_low=actor_id then f.owner_high else f.owner_low end,
      case when f.sender_id=actor_id then f.recipient_gladiator_id else f.sender_gladiator_id end
      into peer_owner,peer_gladiator
    from private.friend_links f where f.id=target and actor_id in (f.owner_low,f.owner_high);
  else
    select case when s.sender_id=actor_id then s.recipient_id else s.sender_id end,
      case when s.sender_id=actor_id then s.recipient_gladiator_id else s.sender_gladiator_id end
      into peer_owner,peer_gladiator
    from private.friend_spars s where s.id=target and actor_id in (s.sender_id,s.recipient_id);
  end if;
  if peer_owner is null or peer_owner=actor_id then
    return jsonb_build_object('ok',false,'code',case when id_key='targetGladiatorId' then 'player-unavailable' else 'expired' end);
  end if;

  -- Guard the imminent slot and the next one, in case the cutoff passes while waiting on accounts.
  if kind in ('remove-friend','block-player') then
    party_slot:=private.schedule_effective_slot('afternoon',private.planning_now_ms());
    perform private.lock_dungeon_party_slot(party_slot);
    perform private.lock_dungeon_party_slot(party_slot+3);
  end if;

  -- Scope both account guards in the existing market/boundary order. The population fence pins the active rule switch.
  if kind='respond-to-spar-invite' and decision='accept' then perform pg_advisory_xact_lock_shared(1600001,1); end if;
  for guard_row in
    select g.owner_id from public.gladiators g where g.id in (actor_gladiator,peer_gladiator) order by g.id
  loop
    perform pg_advisory_xact_lock(hashtextextended(guard_row.owner_id::text,0));
  end loop;
  -- The same operation may have committed while waiting for the account locks.
  select r.* into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=friends_command.operation_id;
  if found then
    if prior.request_digest<>digest then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  perform 1 from public.gladiators g where g.id in (actor_gladiator,peer_gladiator) order by g.id for update;
  if not exists(select 1 from public.gladiators g where g.id=actor_gladiator and g.owner_id=actor_id)
    or not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not exists(select 1 from public.gladiators g where g.id=peer_gladiator and g.owner_id=peer_owner)
    or not private.friend_eligible(peer_gladiator) then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
  if kind not in ('block-player','unblock-player') and private.friend_pair_blocked(actor_id,peer_owner) then
    return jsonb_build_object('ok',false,'code','player-unavailable');
  end if;
  owner_a:=least(actor_id,peer_owner);
  owner_b:=greatest(actor_id,peer_owner);
  select f.* into link_row from private.friend_links f where f.owner_low=owner_a and f.owner_high=owner_b for update;
  if id_key='sparId' then
    select s.* into spar_row from private.friend_spars s where s.id=target and s.owner_low=owner_a and s.owner_high=owner_b for update;
  elsif kind='send-spar-invite' then
    select s.* into spar_row from private.friend_spars s where s.owner_low=owner_a and s.owner_high=owner_b and s.accepted_at is null for update;
  end if;
  at_time:=clock_timestamp();

  case kind
    when 'send-friend-request' then
      if link_row.accepted_at is not null then
        row_id:=link_row.id;
        status:='accepted';
      elsif link_row.expires_at>at_time then
        -- Crossed requests surface the original invitation. Only an explicit response can accept it.
        row_id:=link_row.id;
        status:='pending';
      else
        if (select count(*) from private.friend_links f where f.accepted_at is not null
            and actor_id in (f.owner_low,f.owner_high))>=100 then
          return jsonb_build_object('ok',false,'code','friends-full');
        end if;
        if (select count(*) from private.friend_links f where f.sender_id=actor_id and actor_id in (f.owner_low,f.owner_high)
              and f.accepted_at is null and f.expires_at>at_time)>=20
          or (select count(*) from private.friend_links f where f.sender_id<>peer_owner and peer_owner in (f.owner_low,f.owner_high)
              and f.accepted_at is null and f.expires_at>at_time)>=40 then
          return jsonb_build_object('ok',false,'code','requests-full');
        end if;
        if not private.friend_send_allowed(actor_id,peer_owner,'friend',at_time) then
          return jsonb_build_object('ok',false,'code','rate-limited');
        end if;
        delete from private.friend_links f where f.id=link_row.id;
        insert into private.friend_links(owner_low,owner_high,sender_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
          values(owner_a,owner_b,actor_id,actor_gladiator,peer_gladiator,at_time,at_time+interval '168 hours') returning id into row_id;
        insert into private.social_send_limits(sender_id,recipient_id,kind,created_at) values(actor_id,peer_owner,'friend',at_time);
        status:='pending';
      end if;

    when 'respond-to-friend-request','cancel-friend-request' then
      if link_row.id is distinct from target or link_row.accepted_at is not null or link_row.expires_at<=at_time
        or (kind='cancel-friend-request' and link_row.sender_id<>actor_id)
        or (kind='respond-to-friend-request' and link_row.sender_id=actor_id)
        or link_row.sender_gladiator_id is distinct from (case when link_row.sender_id=actor_id then actor_gladiator else peer_gladiator end)
        or link_row.recipient_gladiator_id is distinct from (case when link_row.sender_id=actor_id then peer_gladiator else actor_gladiator end) then
        return jsonb_build_object('ok',false,'code','expired');
      end if;
      row_id:=link_row.id;
      if decision='accept' then
        if (select count(*) from private.friend_links f where owner_a in (f.owner_low,f.owner_high) and f.accepted_at is not null)>=100
          or (select count(*) from private.friend_links f where owner_b in (f.owner_low,f.owner_high) and f.accepted_at is not null)>=100 then
          return jsonb_build_object('ok',false,'code','friends-full');
        end if;
        update private.friend_links f set accepted_at=at_time where f.id=link_row.id;
        status:='accepted';
      else
        insert into private.social_send_limits(sender_id,recipient_id,kind,event,created_at)
          values(link_row.sender_id,case when link_row.sender_id=actor_id then peer_owner else actor_id end,'friend','cooldown',at_time);
        delete from private.friend_links f where f.id=link_row.id;
        status:='closed';
      end if;

    when 'remove-friend' then
      if link_row.accepted_at is null then return jsonb_build_object('ok',false,'code','expired'); end if;
      delete from private.friend_links f where f.id=link_row.id returning f.id into row_id;
      delete from private.friend_spars s where s.owner_low=owner_a and s.owner_high=owner_b and s.accepted_at is null;
      perform private.on_dungeon_party_friendship_change(actor_id,peer_owner,false,private.planning_now_ms());
      status:='closed';

    when 'block-player' then
      select b.id into row_id from private.friend_blocks b where b.blocker_id=actor_id and b.blocked_id=peer_owner;
      if row_id is null then
        if (select count(*) from private.friend_blocks b where b.blocker_id=actor_id)>=500 then
          return jsonb_build_object('ok',false,'code','rate-limited');
        end if;
        insert into private.friend_blocks(blocker_id,blocked_id,created_at) values(actor_id,peer_owner,at_time) returning id into row_id;
      end if;
      delete from private.friend_links f where f.id=link_row.id;
      -- Blocked pairs lose their open invites. The accepted recipe and log age out at their original expiry.
      delete from private.friend_spars s where s.owner_low=owner_a and s.owner_high=owner_b and s.accepted_at is null;
      perform private.on_dungeon_party_friendship_change(actor_id,peer_owner,true,private.planning_now_ms());
      status:='blocked';

    when 'unblock-player' then
      delete from private.friend_blocks b where b.blocker_id=actor_id and b.blocked_id=peer_owner returning b.id into row_id;
      if row_id is null then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
      status:='unblocked';

    when 'send-spar-invite' then
      if link_row.accepted_at is null then return jsonb_build_object('ok',false,'code','player-unavailable'); end if;
      if spar_row.expires_at>at_time then
        row_id:=spar_row.id;
      else
        if (select count(*) from private.friend_spars s where s.recipient_id=peer_owner and s.accepted_at is null and s.expires_at>at_time)>=10 then
          return jsonb_build_object('ok',false,'code','requests-full');
        end if;
        if not private.friend_send_allowed(actor_id,peer_owner,'spar',at_time) then
          return jsonb_build_object('ok',false,'code','rate-limited');
        end if;
        delete from private.friend_spars s where s.id=spar_row.id;
        insert into private.friend_spars(sender_id,recipient_id,sender_gladiator_id,recipient_gladiator_id,created_at,expires_at)
          values(actor_id,peer_owner,actor_gladiator,peer_gladiator,at_time,at_time+interval '24 hours') returning id into row_id;
        insert into private.social_send_limits(sender_id,recipient_id,kind,created_at) values(actor_id,peer_owner,'spar',at_time);
      end if;
      status:='pending';

    when 'respond-to-spar-invite','cancel-spar-invite' then
      if spar_row.id is null or spar_row.accepted_at is not null or spar_row.expires_at<=at_time or link_row.accepted_at is null
        or (kind='cancel-spar-invite' and spar_row.sender_id<>actor_id)
        or (kind='respond-to-spar-invite' and spar_row.recipient_id<>actor_id)
        or spar_row.sender_gladiator_id is distinct from (case when spar_row.sender_id=actor_id then actor_gladiator else peer_gladiator end)
        or spar_row.recipient_gladiator_id is distinct from (case when spar_row.sender_id=actor_id then peer_gladiator else actor_gladiator end)
        then return jsonb_build_object('ok',false,'code','expired'); end if;
      row_id:=spar_row.id;
      if decision='accept' then
        combat_version:=case private.active_rules_version() when 'v1' then 'v1' when 'v2' then 'v1' when 'v3' then 'v3' when 'v4' then 'v4' end;
        first_build:=private.friend_spar_build(spar_row.sender_gladiator_id);
        second_build:=private.friend_spar_build(spar_row.recipient_gladiator_id);
        if first_build is null or second_build is null or combat_version is null then
          return jsonb_build_object('ok',false,'code','unavailable');
        end if;
        update private.friend_spars s set accepted_at=at_time,replay_expires_at=at_time+interval '168 hours',
          rules_version=combat_version,seed=encode(extensions.gen_random_bytes(32),'hex'),recipe=jsonb_build_array(first_build,second_build)
          where s.id=spar_row.id;
        status:='accepted';
      else
        insert into private.social_send_limits(sender_id,recipient_id,kind,event,created_at)
          values(spar_row.sender_id,spar_row.recipient_id,'spar','cooldown',at_time);
        delete from private.friend_spars s where s.id=spar_row.id;
        status:='closed';
      end if;
  end case;

  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('id',row_id,'status',status));
  -- The action-cap trigger rolls the entire transaction back if the receipt would exceed today's cap.
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,actor_gladiator,jsonb_build_object('kind',kind,'operationId',operation_id),digest,result);
  return result;
end $$;

-- Latest source: 38-parties.sql, line 4.
create or replace function private.dungeon_party_required_level(dungeon text) returns integer
language sql immutable security invoker set search_path='' as $$
  select private.pve30_dungeon_level(dungeon,'v4')
$$;

-- Latest source: 38-parties.sql, line 139.
create or replace function public.dungeon_party_command(actor_id uuid,operation_id uuid,input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  kind text:=input->>'kind'; decision text:=input->>'decision'; keys text[]; id_key text;
  actor_gladiator uuid; target_gladiator uuid; target_owner uuid; expected_version bigint;
  party_id uuid; invite_id uuid; target_slot bigint; dungeon text; minimum_level integer; run_mode text:='standard'; current_rules text;
  party_row private.dungeon_parties%rowtype; invite_row private.dungeon_party_members%rowtype;
  prior public.operation_receipts%rowtype; guard_row record;
  now_ms bigint; day_start timestamptz; digest bytea; receipt uuid:=gen_random_uuid(); result jsonb;
  result_id uuid; result_status text;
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
  if private.pve30_dungeon_level(dungeon,current_rules) is null
    or (run_mode='challenge' and (current_rules<>'v4' or minimum_level<17))
    then return jsonb_build_object('ok',false,'code','unavailable'); end if;
  if (kind='create-dungeon-party' or (kind='answer-dungeon-party-invite' and decision='accept'))
    and exists(select 1 from private.deep_bookings b where b.owner_id=actor_id and b.slot_index=target_slot and b.status='planned')
    then return jsonb_build_object('ok',false,'code','conflict'); end if;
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

-- Latest source: 38-parties.sql, line 362.
create or replace function public.dungeon_parties_read(actor_id uuid,target_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  now_ms bigint:=private.planning_now_ms();
  next_slot bigint:=private.schedule_effective_slot('afternoon',now_ms);
  current_slot bigint:=now_ms/4800000; actor_gladiator uuid;
  party jsonb; invites jsonb; candidates jsonb; departure jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  select g.id into actor_gladiator from public.gladiators g where g.owner_id=actor_id;
  if not private.friend_eligible(actor_gladiator) then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not private.rules_at_least_v2(private.active_rules_version()) then return jsonb_build_object('ok',false,'code','unavailable'); end if;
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
      order by (m.gladiator_id=p.leader_gladiator_id) desc,m.invited_at_ms,m.id)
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
    'slotIndex',next_slot,'party',party,'invites',invites,'friends',candidates,'departure',departure));
end $$;

-- Latest source: 38-parties.sql, line 730.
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
      'choice',choice,'scheduleVersion',schedule_version,'build',prep->'snapshot','derived',prep->'derived','costs',prep->'costs',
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
      ||case when potion is not null then jsonb_build_object('healthPotion',potion) else '{}'::jsonb end,
      encode(extensions.gen_random_bytes(32),'hex'),b.rules_version);
    -- Task 9b: the frozen units are set aside for the fights until the activity ends (one row per activity).
    if potion is not null then
      insert into public.potion_set_asides(activity_id,gladiator_id,units) values(activity,m.gladiator_id,(potion->>'count')::integer)
        on conflict (activity_id) do nothing;
    end if;
  end loop;
  return null;
end $$;

-- Latest source: 38-parties.sql, line 807.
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
      and s.snapshot->'trainingAllowed'='false'::jsonb then 'rest' else a.requested->>'kind' end as kind
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), priced as (
    -- A validated v2 cost can have an integral decimal spelling (40.0). Keep historical v1 pricing unchanged.
    select c.id,c.kind,c.requested,c.rules_version,case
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
    select p.*,case when (p.kind in ('dungeon','deep') or (p.kind='expedition' and p.rules_version='v4')) and p.cost is null then true else p.cost>p.stamina end as fallback from priced p
  )
  update public.activities a set resolved_kind=case when r.fallback then 'rest' else r.kind end,
    fallback=r.fallback,stamina_debit=case when r.fallback then 0 else r.cost end,
    dungeon_mode=case when r.kind='dungeon' and not r.fallback and r.rules_version='v4'
      then coalesce(r.requested->>'dungeonMode','standard') end
  from resolved r where r.id=a.id;
  return null;
end $$;

-- Latest source: 24-dungeons.sql, line 168.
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

-- Latest source: 24-dungeons.sql, line 983.
create or replace function private.activity_executor_ready(kind text) returns boolean language sql immutable security invoker set search_path='' as $$
  select coalesce(kind in ('training','rest','expedition','arena','tournament','dungeon','deep'),false)
$$;

-- Latest source: 35-balance.sql, line 2130.
create or replace function private.health_potion_most(kind text, rounds integer) returns integer
language sql immutable security invoker set search_path='' as $$
  select case health_potion_most.kind when 'expedition' then 3 when 'dungeon' then 4 when 'deep' then 4 when 'arena' then 3
    when 'tournament' then coalesce(health_potion_most.rounds,30) else 0 end
$$;

-- Latest source: 38-parties.sql, line 840.
create or replace function private.grouping_input(target bigint,dungeon text,rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with scope as (select split_part(dungeon,':',1) as destination,
    case when split_part(dungeon,':',2)='challenge' then 'challenge' else 'standard' end as mode),
  eligible as (
    select a.id as activity_id,a.gladiator_id,g.name,s.snapshot
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
      join public.gladiators g on g.id=a.gladiator_id cross join scope sc
    where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=sc.destination and s.rules_version=rules and coalesce(a.dungeon_mode,'standard')=sc.mode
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
      'level',e.snapshot->'starting'->'level','build',e.snapshot->'build') order by e.gladiator_id),'[]'::jsonb) from eligible e))
    ||case when split_part(dungeon,':',2)='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end
    ||case when pins.groups is not null then jsonb_build_object('pinnedParties',jsonb_build_object('version',1,'groups',pins.groups))
      else '{}'::jsonb end
  from pins
$$;

-- Latest source: 38-parties.sql, line 867.
create or replace function private.boundary_pair(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; season bigint; l text; now_ms bigint:=private.planning_now_ms(); seed text; input jsonb; dungeon text; has_arena boolean;
  required_level integer; grouping_key text; run_mode text; humans integer; automatic_humans integer; pool jsonb; chosen uuid[]; used uuid[]:='{}'::uuid[];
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
          count(*) over(partition by a.requested->>'dungeonId',s.snapshot->>'dungeonPartyId') as cohort
        from public.activities a join private.activity_snapshots s on s.activity_id=a.id
        where a.slot_index=target and a.status='preparing' and a.resolved_kind='dungeon' and a.dungeon_mode='challenge'
      )
      update public.activities a set dungeon_mode='standard',dungeon_challenge_fallback=true
        from willing w where a.id=w.id and w.cohort=1;
    end if;
    -- Resume the same batch, even after one pool has been accepted.
    -- Hardest first gives the only level-12 bot to Troll Hall when eligible. Each dungeon uses the global vacancy cap.
    for dungeon,required_level,run_mode in
      select d.id,d.required_level,m.mode from (values (1,'skychain-bastion',27),(2,'ashvault-foundry',22),
        (3,'siltgate-cistern',17),(4,'troll-hall',12),(5,'raider-stronghold',7),(6,'wolf-den',3)) d(priority,id,required_level)
      cross join (values ('standard'),('challenge')) m(mode)
      where (d.required_level<17 and m.mode='standard') or (d.required_level>=17 and b.rules_version='v4')
      order by d.priority,m.mode desc loop
      grouping_key:=dungeon||case when run_mode='challenge' then ':challenge' else '' end;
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

-- Latest source: 38-parties.sql, line 952.
create or replace function private.accept_grouping(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; dungeon text; expected jsonb; scoped jsonb; entrant jsonb; pool jsonb; next_bot integer:=0;
  run jsonb; seat jsonb; run_number bigint; seat_number bigint; gid text;
  seen text[]:='{}'::text[]; has_human boolean; has_filler boolean; now_ms bigint;
  mode text; grouping_key text; human_count integer; expected_runs integer; pinned_seats integer; pins jsonb; pin jsonb; pin_size integer; supplied_humans jsonb;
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
  grouping_key:=dungeon||case when mode='challenge' then ':challenge' else '' end;
  pool:=coalesce(j.input->'bots','[]'::jsonb);
  if jsonb_typeof(pool) is distinct from 'array' then return false; end if;
  if private.pve30_dungeon_level(dungeon,j.rules_version) is null or mode not in ('standard','challenge')
    or (mode='challenge' and (j.rules_version<>'v4' or private.pve30_dungeon_level(dungeon,j.rules_version)<17
      or jsonb_array_length(pool)>0))
    or j.dedupe_key is distinct from 'party:'||j.slot_index||':'||grouping_key
    or result-'runs'<>'{}'::jsonb or jsonb_array_length(result->'runs') not between 1 and jsonb_array_length(j.input->'entrants')
    then return false; end if;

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
    'level',s.snapshot->'starting'->'level','build',s.snapshot->'build')),'{}'::jsonb) into scoped
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=j.slot_index and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=dungeon and s.rules_version=j.rules_version
      and coalesce(a.dungeon_mode,'standard')=mode;

  -- Validate the whole proposal before the first insert, including a bad seat in a later run.
  for run,run_number in select value,ordinality from jsonb_array_elements(result->'runs') with ordinality loop
    if jsonb_typeof(run) is distinct from 'object' or jsonb_typeof(run->'seats') is distinct from 'array' then return false; end if;
    if run-array['runId','seats','dungeonMode']<>'{}'::jsonb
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
          or entrant-array['gladiatorId','name'] is distinct from scoped->gid then return false; end if;
        seen:=array_append(seen,gid);
        has_human:=true;
        human_count:=human_count+1;
      elsif seat->>'kind'='bot' then
        gid:=seat->>'gladiatorId';
        if not has_human or gid=any(seen) or pool->next_bot is null or seat-array['kind','seat'] is distinct from pool->next_bot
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

-- Latest source: 35-balance.sql, line 380.
create or replace function private.valid_preparation(job uuid,result jsonb) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare j private.jobs%rowtype; k text; v jsonb;
begin
  select * into j from private.jobs where id=job;
  if not found then return false; end if;
  if jsonb_typeof(result) is distinct from 'object' or result->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(result->'snapshot') is distinct from 'object' or jsonb_typeof(result->'derived') is distinct from 'object'
    or jsonb_typeof(result->'costs') is distinct from 'object' then return false; end if;
  -- Type guards precede enumeration and casts; SQL expression evaluation order is not a validation boundary.
  if j.rules_version='v4' then
    if (select count(*) from jsonb_object_keys(result->'costs'))<>7
      or not private.safe_integer(result->'costs'->'deep',45)
      or not private.safe_integer(result->'costs'->'dungeon',40)
      or not private.safe_integer(j.input->'earnedPoints',10)
      or not private.safe_integer(j.input->'level',1) or jsonb_typeof(j.input->'peakStrength') is distinct from 'number'
      then return false; end if;
    if (j.input->>'earnedPoints')::numeric>140 or (j.input->>'level')::numeric>30
      or not private.pve30_allocation_valid(j.input->'build'->'allocations',(j.input->>'earnedPoints')::numeric::bigint)
      or result->'trainingPoints' is distinct from to_jsonb(case
        when (j.input->>'earnedPoints')::numeric<private.pve30_training_allowance((j.input->>'level')::numeric::bigint) then 1 else 0 end)
      or result->>'league' is distinct from private.pve30_index_league((j.input->>'level')::numeric::bigint,
        (j.input->>'earnedPoints')::numeric::bigint,(j.input->>'peakStrength')::numeric)
      or result->'arenaFighter'->'attributes' is distinct from private.pve30_arena_attributes(j.input)
      then return false; end if;
  elsif result->'costs' ? 'dungeon' then
    if not private.rules_at_least_v2(j.rules_version) or (select count(*) from jsonb_object_keys(result->'costs'))<>6
      or not private.safe_integer(result->'costs'->'dungeon') then return false; end if;
  elsif (select count(*) from jsonb_object_keys(result->'costs'))<>5 then return false;
  end if;
  if private.rules_at_least_v2(j.rules_version) then
    if not private.safe_integer(to_jsonb(j.slot_index)) or not private.safe_integer(j.input->'slotIndex')
      or not private.safe_integer(j.input->'trainingActivitiesEarlierInDay')
      or jsonb_typeof(result->'trainingAllowed') is distinct from 'boolean' then return false; end if;
    -- Integral JSON numbers can retain decimal spelling (301.0); numeric preserves safe_integer's accepted domain.
    if (j.input->>'slotIndex')::numeric<>j.slot_index
      or (j.input->>'trainingActivitiesEarlierInDay')::numeric>j.slot_index%3 then return false; end if;
    if result->'trainingAllowed' is distinct from to_jsonb((j.input->>'trainingActivitiesEarlierInDay')::numeric<2) then return false; end if;
  end if;
  foreach k in array array['training','rest','expedition','arena','tournament'] loop
    v:=result->'costs'->k;
    if jsonb_typeof(v) is distinct from 'number' then return false; end if;
    if v::text::numeric not between 0 and 9007199254740991 or trunc(v::text::numeric)<>v::text::numeric then return false; end if;
  end loop;
  if (result->'costs'->>'rest')::numeric<>0 or jsonb_typeof(result->'trainingPoints') is distinct from 'number'
    or jsonb_typeof(result->'staminaMaximum') is distinct from 'number' then return false; end if;
  if (result->>'trainingPoints')::numeric not between 0 and 1000000000 or trunc((result->>'trainingPoints')::numeric)<>(result->>'trainingPoints')::numeric
    or (result->>'staminaMaximum')::numeric not between 1 and 9007199254740991
    or trunc((result->>'staminaMaximum')::numeric)<>(result->>'staminaMaximum')::numeric then return false; end if;
  if result->'snapshot'->>'rulesVersion' is distinct from j.rules_version or result->'snapshot'->>'classId' is distinct from j.input->'build'->>'classId'
    or result->'snapshot'->>'stance' is distinct from j.input->'build'->>'stance'
    or result->'snapshot'->'allocations' is distinct from j.input->'build'->'allocations' then return false; end if;
  foreach k in array array['weapon','offHand','head','body','feet'] loop
    if result->'snapshot'->'equipment'->k->>'id' is distinct from j.input->'build'->'equipment'->>k then return false; end if;
  end loop;
  -- Section 5: a v3 preparation may also place in Platinum or Diamond (RULES_V3.leagues); a v1 or v2 one only in the four.
  if result->'league' is null or result->'league' not in ('"bronze"'::jsonb,'"silver"'::jsonb,'"gold"'::jsonb,'"champion"'::jsonb)
      and not (j.rules_version in ('v3','v4') and result->'league' in ('"platinum"'::jsonb,'"diamond"'::jsonb))
    or jsonb_typeof(result->'arenaStrength') is distinct from 'number' then return false; end if;
  if (result->>'arenaStrength')::numeric not between 0 and 9007199254740991
    or trunc((result->>'arenaStrength')::numeric*100)<>(result->>'arenaStrength')::numeric*100 then return false; end if;
  if jsonb_typeof(result->'arenaFighter') is distinct from 'object' or jsonb_typeof(result->'npcTemplate') is distinct from 'object'
    or result->'arenaFighter'->>'rulesVersion' is distinct from j.rules_version or result->'npcTemplate'->>'rulesVersion' is distinct from j.rules_version
    or result->'arenaFighter'->>'classId' is distinct from j.input->'build'->>'classId'
    or result->'arenaFighter'->>'stance' is distinct from j.input->'build'->>'stance'
    or result->'npcTemplate'->'classId' is distinct from 'null'::jsonb or result->'npcTemplate'->>'stance' is distinct from 'balanced' then return false; end if;
  -- Section 2: a v3 Arena fighter and its NPC template each carry the Arena aim, a JSON number from 0 to 0.05
  -- (RULES_V3.combat.maximumArenaHitBonus); a v1 or v2 one never has the key. The type guard precedes the cast.
  foreach k in array array['arenaFighter','npcTemplate'] loop
    if j.rules_version in ('v3','v4') then
      if jsonb_typeof(result->k->'arenaHitBonus') is distinct from 'number' then return false; end if;
      if (result->k->>'arenaHitBonus')::numeric not between 0 and 0.05 then return false; end if;
    elsif result->k ? 'arenaHitBonus' then return false;
    end if;
  end loop;
  return true;
end $$;

-- Latest source: 35-balance.sql, line 1217.
create or replace function private.planning_command(actor_id uuid, operation_id uuid, input jsonb, kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; b public.builds%rowtype; s public.schedules%rowtype;
  now_ms bigint; slot bigint; receipt uuid:=gen_random_uuid(); result jsonb; err text; fee bigint; available bigint;
  inventory jsonb; ids jsonb; next_build jsonb; effective bigint; next_version bigint; required_level integer;
  part record; parts jsonb; next_schedule jsonb;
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
    elsif c->'choice'->>'kind'='dungeon' and c->'choice' ? 'dungeonId' and ((c->'choice') - array['kind','dungeonId','dungeonMode'])='{}'::jsonb
      and (not (c->'choice' ? 'dungeonMode') or
        (private.active_rules_version()='v4' and c->'choice'->'dungeonMode' in ('"standard"','"challenge"')
          and (c->'choice'->>'dungeonMode'='standard' or private.pve30_dungeon_level(c->'choice'->>'dungeonId','v4')>=17))) then
      required_level:=private.pve30_dungeon_level(c->'choice'->>'dungeonId',private.active_rules_version());
      if c->>'phase'<>'afternoon' or not private.rules_at_least_v2(private.active_rules_version())
        or required_level is null or g.level<required_level then err:='invalid'; end if;
    else err:='invalid'; end if;
    if err is null then
      effective:=private.schedule_effective_slot(c->>'phase',now_ms); next_version:=s.version+1;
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
        elsif part.choice->>'kind'='dungeon' and part.choice ? 'dungeonId' and (part.choice-array['kind','dungeonId','dungeonMode'])='{}'::jsonb
          and (not (part.choice ? 'dungeonMode') or
            (private.active_rules_version()='v4' and part.choice->'dungeonMode' in ('"standard"','"challenge"')
              and (part.choice->>'dungeonMode'='standard' or private.pve30_dungeon_level(part.choice->>'dungeonId','v4')>=17))) then
          required_level:=private.pve30_dungeon_level(part.choice->>'dungeonId',private.active_rules_version());
          if part.phase<>'afternoon' or not private.rules_at_least_v2(private.active_rules_version())
            or required_level is null or g.level<required_level then err:='invalid'; end if;
        else err:='invalid'; end if;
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
    if prep is null or prep='null'::jsonb or (c ? 'healthPotionBelow'
      and not coalesce(c->'healthPotionBelow' in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false))
      or (c ? 'freeReset' and c->'freeReset' is distinct from 'true'::jsonb) then err:='invalid';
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

-- Latest source: 35-balance.sql, line 3139.
create or replace function private.apply_pending_build(gid uuid,boundary_slot bigint) returns boolean
language plpgsql security invoker set search_path='' as $$
declare actor uuid; b public.builds%rowtype; prep private.pending_build_preparations%rowtype; fee bigint; receipt uuid; total bigint; live_level bigint; live_earned bigint;
begin
  if gid is null or boundary_slot is null or boundary_slot<0 then raise exception 'invalid boundary'; end if;
  select owner_id into actor from public.gladiators where id=gid;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  perform 1 from public.gladiators where id=gid for update;
  select * into b from public.builds where gladiator_id=gid for update;
  if b.pending_build is null or (b.pending_build->>'effectiveSlotIndex')::bigint>boundary_slot then return false; end if;
  select * into prep from private.pending_build_preparations where gladiator_id=gid;
  if not found or prep.operation_id<>(b.pending_build->>'operationId')::uuid then raise exception 'missing pending preparation'; end if;
  if exists(select 1 from private.boundaries boundary where boundary.slot_index=boundary_slot and boundary.rules_version='v4') then
    select g.level,g.earned_points into live_level,live_earned from public.gladiators g where g.id=gid;
    if not private.pve30_allocation_valid(b.pending_build->'build'->'allocations',live_earned)
      or exists(select 1 from public.pending_build_items pi join public.item_instances i on i.id=pi.item_id
        where pi.gladiator_id=gid and (i.gladiator_id<>gid or (i.item->>'tier')::numeric>live_level
          or (i.item->>'catalogVersion'='v2' and not private.pve30_item_matches(i.item))))
      then raise exception 'invalid capped pending build'; end if;
  end if;
  select money into fee from public.reservations where gladiator_id=gid and operation_id=prep.operation_id and status='held' for update;
  if not found then raise exception 'missing held fee'; end if;
  update public.wallets set money=money-fee where gladiator_id=gid;
  update public.reservations set status='consumed' where gladiator_id=gid and operation_id=prep.operation_id;
  select receipt_id into receipt from public.operation_receipts where owner_id=actor and operation_id=prep.operation_id;
  insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(gid,receipt,-fee,0,'build');
  update public.item_instances set item=jsonb_set(item,'{reservation}',case when id in (select item_id from public.pending_build_items where gladiator_id=gid)
    then jsonb_build_object('kind','equipment','referenceId',gid) else 'null'::jsonb end)
    where gladiator_id=gid and (item->'reservation'->>'kind' in ('equipment','pending-build') or id in (select item_id from public.pending_build_items where gladiator_id=gid));
  select sum(value::text::bigint) into total from jsonb_each(b.pending_build->'build'->'allocations');
  update public.gladiators set stamina_maximum=prep.stamina_maximum,stamina_current=least(stamina_current,prep.stamina_maximum),unspent_points=earned_points-total where id=gid;
  -- SQL35 section 6: a free-reset build spends the gladiator's grant as it takes effect: used at this time, in this boundary's slot. The
  -- queue checked the grant unused; one pending build at a time and nothing else spends it, so a missing grant is a broken invariant.
  if b.pending_build->'freeReset'='true'::jsonb then
    update public.attribute_resets set used_at_ms=private.planning_now_ms(),used_slot=boundary_slot where gladiator_id=gid and used_at_ms is null;
    if not found then raise exception 'missing free reset'; end if;
  end if;
  update public.builds set current_build=pending_build->'build',pending_build=null where gladiator_id=gid;
  delete from public.pending_build_items where gladiator_id=gid;
  delete from private.pending_build_preparations where gladiator_id=gid;
  return true;
end $$;

-- Latest source: 35-balance.sql, line 2140.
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
        jsonb_build_object('kind','dungeon','runId',run.run_id,'slotIndex',run.slot_index,'rulesVersion',anchor.rules_version,
          'dungeonId',run.dungeon_id,'startsAtMs',anchor.starts_at_ms,
          -- SQL34 B3: each human seat carries its activity snapshot's frozen healthPotion, the key only when there is one
          -- (private.accept_dungeon_result compares the input with these same seats).
          'seats',(select coalesce(jsonb_agg((potion_seat.value-'healthPotion')||case when potion_seat.value->>'kind'='human' and jsonb_typeof(potion_snapshot.snapshot->'healthPotion')='object'
            then jsonb_build_object('healthPotion',potion_snapshot.snapshot->'healthPotion') else '{}'::jsonb end order by potion_seat.n),'[]'::jsonb)
            from jsonb_array_elements(run.assignment->'seats') with ordinality potion_seat(value,n)
            left join private.activity_snapshots potion_snapshot on potion_seat.value->>'kind'='human' and potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid))
        ||case when run.dungeon_mode='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end,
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

-- Latest source: 10-tournament-results.sql, line 504.
create or replace function private.accept_job_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; a public.activities%rowtype; p jsonb; stage jsonb; ordinal integer:=0;
  child uuid; previous uuid; terminal uuid; offset_ms bigint; new_content boolean; destination text;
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
  if j.kind='simulation' then
    if jsonb_typeof(result) is distinct from 'object' or result->>'activityId' is distinct from a.id::text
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
      if stage ? 'battleLog' then perform private.safe_battle_log(stage->'battleLog'); end if;
    end loop;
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
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,(j.input->>'ordinal')::integer,j.due_at_ms,
      jsonb_build_object('id',stage->'id','kind',stage->'kind','revealedAtMs',stage->'revealedAtMs','startedAtMs',stage->'startedAtMs',
        'endsAtMs',stage->'endsAtMs','label',stage->'label')||case when stage ? 'battleLog' then jsonb_build_object('battleLog',private.safe_battle_log(stage->'battleLog')) else '{}'::jsonb end);
    return true;
  end if;
  return false;
end $$;

-- Latest source: 24-dungeons.sql, line 1678.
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
    ) p on true
    join public.gladiators g on g.id=a.gladiator_id
    join public.owner_state o on o.owner_id=g.owner_id
    where a.id=expedition_settlement_input.activity_id and j.lease_token=expedition_settlement_input.lease_token and j.status='leased'
      and j.lease_until_ms>private.planning_now_ms();
  return result;
end $$;

-- Latest source: 05-expeditions.sql, line 267.
create or replace function private.expedition_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb;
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
  update public.gladiators set level=(prepared->'progression'->>'level')::bigint,xp=(prepared->'progression'->>'xp')::bigint where id=g.id;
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

-- Latest source: 24-dungeons.sql, line 1702.
create or replace function private.dungeon_rewards(activity uuid,prepared jsonb) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; g public.gladiators%rowtype; p jsonb; applied jsonb; items jsonb:='[]'::jsonb; e jsonb; overflow jsonb; dungeon jsonb; member_outcome jsonb;
begin
  select * into a from public.activities where id=activity;
  select * into g from public.gladiators where id=a.gladiator_id;
  -- Only read shared frozen rows. The core already holds this member's account and settlement locks.
  select d.plan,member.outcome,jsonb_build_object('id',r.dungeon_id,'terminalFight',d.plan->'fights'->-1->'ordinal',
      'partyWon',d.plan->'fights'->-1->'won')
      ||case when d.plan->>'rulesVersion'='v4' then jsonb_build_object('dungeonMode',r.dungeon_mode,'challengeFallback',a.dungeon_challenge_fallback)
        else '{}'::jsonb end
    into p,member_outcome,dungeon
    from private.dungeon_run_members m join private.dungeon_runs r using(run_id)
    join private.dungeon_results d using(run_id)
    cross join lateral jsonb_array_elements(d.plan->'outcomes') member(outcome)
    where m.activity_id=a.id and r.slot_index=a.slot_index and r.dungeon_id=a.requested->>'dungeonId'
      and member.outcome->>'activityId'=a.id::text and member.outcome->>'gladiatorId'=a.gladiator_id::text;
  if not found or a.resolved_kind is distinct from 'dungeon' or prepared->'rewards' is distinct from member_outcome->'rewards'
    then raise exception 'invalid dungeon preparation'; end if;
  if prepared->'progressionBaseline' is distinct from jsonb_build_object('level',g.level,'xp',g.xp) then return null; end if;
  if not private.safe_integer(prepared->'progression'->'level',1) or not private.safe_integer(prepared->'progression'->'xp') then raise exception 'invalid progression'; end if;
  if p->>'rulesVersion'='v4' and prepared->'progression' is distinct from
    private.pve30_apply_xp(g.level,g.xp,(member_outcome->'rewards'->>'xp')::bigint) then raise exception 'invalid capped progression'; end if;
  if p->>'catalogVersion'='v2' and (private.pve30_grant_valid(prepared->'grant',member_outcome->'rewards'->'loot') is not true
    or exists (
    select 1 from jsonb_array_elements(prepared->'grant'->'plan'->'stacked') entry
    where not exists(select 1 from public.item_instances i where i.id=(entry->>'itemId')::uuid
      and i.gladiator_id=g.id and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1')))
    then raise exception 'invalid catalog v2 grant'; end if;
  applied:=private.apply_inventory_plan(g.id,prepared->'grant');
  if applied is null then return null; end if;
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

-- Latest source: 10-tournament-results.sql, line 607.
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
      then greatest(0,private.pve30_training_allowance(level_at_settlement)-earned) else 1000000000-earned end);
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

-- Latest source: 34-items.sql, line 1624.
create or replace function private.settle_activity_core(activity_id uuid,lease_token uuid,prepared jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; j private.jobs%rowtype; owner uuid; now_ms bigint; receipt uuid:=gen_random_uuid();
  settlement jsonb; operation uuid:=gen_random_uuid(); result_summary jsonb; outcome jsonb; inserted integer; failure text; grant_id text;
  bot_activity boolean;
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

-- Latest source: 35-balance.sql, line 1862.
create or replace function private.accept_dungeon_result(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare
  j private.jobs%rowtype; run private.dungeon_runs%rowtype; anchor record; frozen_plan jsonb;
  f jsonb; stage jsonb; outcome jsonb; reward jsonb; loot jsonb; log jsonb; ref jsonb;
  next_stage integer:=0; fight_count integer; stage_count integer; fight_ordinal integer:=0; member_count integer;
  stage_ms bigint; start_ms bigint; end_ms bigint; previous_end bigint;
  members_seen text[]:='{}'::text[]; terminals uuid[]; bot_terminals uuid[]; entered jsonb; wins jsonb; prior_job uuid; reveal_job uuid;
  bot_seats jsonb; boss jsonb; entry jsonb; unit jsonb; armor_total double precision; armor_count integer;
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

  if j.kind='simulation' and j.input->>'kind'='dungeon' then
    if j.dedupe_key<>'dungeon:'||run.run_id or j.seed<>run.seed or j.due_at_ms<>anchor.starts_at_ms
      or j.input is distinct from jsonb_build_object('kind','dungeon','runId',run.run_id,'slotIndex',run.slot_index,
        'rulesVersion',anchor.rules_version,'dungeonId',run.dungeon_id,'startsAtMs',anchor.starts_at_ms,
        -- SQL34 B3: the seats as private.prepare_activity_jobs writes them, each human seat with its frozen healthPotion if any.
        'seats',(select coalesce(jsonb_agg((potion_seat.value-'healthPotion')||case when potion_seat.value->>'kind'='human' and jsonb_typeof(potion_snapshot.snapshot->'healthPotion')='object'
            then jsonb_build_object('healthPotion',potion_snapshot.snapshot->'healthPotion') else '{}'::jsonb end order by potion_seat.n),'[]'::jsonb)
            from jsonb_array_elements(run.assignment->'seats') with ordinality potion_seat(value,n)
            left join private.activity_snapshots potion_snapshot on potion_seat.value->>'kind'='human' and potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid))
        ||(case when run.dungeon_mode='challenge' then '{"dungeonMode":"challenge"}'::jsonb else '{}'::jsonb end)
      or jsonb_typeof(result) is distinct from 'object' or result->'runId' is distinct from to_jsonb(run.run_id)
      or result->'rulesVersion' is distinct from to_jsonb(anchor.rules_version)
      or result->'dungeonId' is distinct from to_jsonb(run.dungeon_id) or result->>'catalogVersion' is distinct from
        (case when anchor.rules_version='v4' and private.pve30_dungeon_level(run.dungeon_id,'v4')>=17 then 'v2' else 'v1' end)
      or coalesce(result->>'dungeonMode','standard') is distinct from run.dungeon_mode
      or jsonb_typeof(result->'fights') is distinct from 'array' or jsonb_typeof(result->'stages') is distinct from 'array'
      or jsonb_typeof(result->'outcomes') is distinct from 'array' then return false; end if;
    fight_count:=jsonb_array_length(result->'fights'); stage_count:=jsonb_array_length(result->'stages');
    if fight_count not between 1 and 4 or stage_count not between 4 and 10 then return false; end if;
    select coalesce(jsonb_agg(s),'[]'::jsonb) into bot_seats from jsonb_array_elements(run.assignment->'seats') s where s->>'kind'='bot';
    for f in select * from jsonb_array_elements(result->'fights') loop
      fight_ordinal:=fight_ordinal+1;
      if f->'ordinal' is distinct from to_jsonb(fight_ordinal)
        or f->>'kind' is distinct from (case when fight_ordinal=4 then 'major' else 'room' end)
        or f->'offsetMs' is distinct from to_jsonb(fight_ordinal*960000)
        or jsonb_typeof(f->'won') is distinct from 'boolean' then return false; end if;
      begin
        log:=private.safe_party_log(f->'log');
      exception when invalid_parameter_value then return false;
      end;
      if log->>'battleId'<>run.run_id||':fight:'||fight_ordinal or log->>'rulesVersion'<>anchor.rules_version
        or f->'won' is distinct from to_jsonb(log->'winnerSide'='0'::jsonb) then return false; end if;
      if fight_ordinal=4 and result->>'catalogVersion'='v2' and exists (
        select 1 from jsonb_array_elements(log->'events') event
        join jsonb_array_elements(log->'participants') attacker on attacker->'id'=event->'attackerId' and attacker->>'role'='major'
        join jsonb_array_elements(log->'participants') defender on defender->'id'=event->'defenderId'
        where event->>'kind'='attack' and (event->>'damage')::numeric>floor((defender->>'maxHealth')::numeric*.3))
        then return false; end if;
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
        log:=private.safe_party_log(f->'log');
      exception when invalid_parameter_value then return false;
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

-- Latest source: 35-balance.sql, line 2334.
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
    result:=result||jsonb_build_object('deep',jsonb_build_object('depth',value->'deep'->'depth'));
  end if;
  if value ? 'dungeon' then
    if jsonb_typeof(dungeon) is distinct from 'object'
      or private.pve30_dungeon_level(dungeon->>'id','v4') is null
      or not coalesce(dungeon->'terminalFight' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb),false)
      or jsonb_typeof(dungeon->'partyWon') is distinct from 'boolean' then raise exception 'invalid dungeon outcome'; end if;
    result:=result||jsonb_build_object('dungeon',jsonb_build_object('id',dungeon->'id',
      'terminalFight',dungeon->'terminalFight','partyWon',dungeon->'partyWon')
      ||case when dungeon->>'dungeonMode' in ('standard','challenge') and jsonb_typeof(dungeon->'challengeFallback')='boolean'
        then jsonb_build_object('dungeonMode',dungeon->'dungeonMode','challengeFallback',dungeon->'challengeFallback') else '{}'::jsonb end);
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

-- Latest source: 36-payments.sql, line 694.
create or replace function private.guard_inventory_item() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if new.item->>'catalogVersion'='v2' and not private.pve30_item_matches(new.item) then raise exception 'invalid catalog v2 item'; end if;
  if tg_op='UPDATE' then
    if new.id<>old.id or (new.item-array['ownerId','reservation','quantity','upgrade'])<>(old.item-array['ownerId','reservation','quantity','upgrade'])
      or (old.item->>'binding'='bound' and new.gladiator_id<>old.gladiator_id)
      or (old.item->>'catalogId' not in ('salvage','stamina-potion','health-potion') and new.item->'quantity'<>old.item->'quantity') then raise exception 'immutable item'; end if;
    -- SQL34 B5: an upgrade only appears at 1 or rises by exactly 1 (the check below caps it at 3); it never falls or disappears.
    if new.item->'upgrade' is distinct from old.item->'upgrade' then
      if jsonb_typeof(new.item->'upgrade') is distinct from 'number' then raise exception 'immutable item'; end if;
      if (new.item->>'upgrade')::numeric<>coalesce((old.item->>'upgrade')::numeric,0)+1 then raise exception 'immutable item'; end if;
    end if;
  end if;
  if new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion') and new.item->'quantity'<>'1'::jsonb then raise exception 'immutable item'; end if;
  -- SQL34 B1: a potion row holds a whole 1 to 10.
  if new.item->>'catalogId' in ('stamina-potion','health-potion') and (case when jsonb_typeof(new.item->'quantity')='number'
    then (new.item->>'quantity')::numeric not between 1 and 10 or trunc((new.item->>'quantity')::numeric)<>(new.item->>'quantity')::numeric
    else true end) then raise exception 'immutable item'; end if;
  -- SQL34 B5: an upgrade is a whole 1 to 3, on a weapon only (CATALOG_V1's sword, axe, spear and bow), on insert too.
  if new.item ? 'upgrade' then
    if jsonb_typeof(new.item->'upgrade') is distinct from 'number' then raise exception 'immutable item'; end if;
    if (new.item->>'upgrade')::numeric not in (1,2,3) or not private.pve30_weapon(new.item) then
      raise exception 'immutable item';
    end if;
  end if;
  if tg_op='INSERT' or new.gladiator_id<>old.gladiator_id then
    -- All production callers already hold the sorted account/character locks (including future market transfers).
    perform 1 from public.gladiators where id=new.gladiator_id for update;
    if (select count(*) from public.item_instances where gladiator_id=new.gladiator_id)>=private.bag_capacity(new.gladiator_id) then raise exception 'inventory full'; end if;
  end if;
  return new;
end $$;

-- Latest source: 36-payments.sql, line 727.
create or replace function private.apply_inventory_plan(gid uuid, prepared jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; baseline jsonb; plan jsonb:=prepared->'plan'; entry jsonb; row_item jsonb;
  item_id uuid; ids jsonb:='[]'::jsonb; peak numeric; total integer; stack_limit integer;
begin
  select owner_id into g.owner_id from public.gladiators where id=gid;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended(g.owner_id::text,0));
  select * into g from public.gladiators where id=gid for update;
  perform 1 from public.wallets where gladiator_id=gid for update;
  perform 1 from public.item_instances where gladiator_id=gid order by id for update;
  select jsonb_build_object('items',coalesce(jsonb_object_agg(id::text,item->'quantity'),'{}'),'peakStrength',g.peak_strength)
    into baseline from public.item_instances where gladiator_id=gid;
  if prepared->'baseline' is distinct from baseline then return null; end if;
  if jsonb_typeof(plan) is distinct from 'object' or jsonb_typeof(plan->'retained') is distinct from 'array'
    or jsonb_typeof(plan->'stacked') is distinct from 'array' or plan->'rejected' is distinct from '[]'::jsonb
    or jsonb_typeof(prepared->'peakStrength') is distinct from 'number'
    or jsonb_typeof(plan->'overflowMoney') is distinct from 'number'
    or (plan ? 'overflowSalvage' and (not private.safe_integer(plan->'overflowSalvage') or (plan->>'overflowSalvage')::numeric>20)) then raise exception 'invalid inventory plan'; end if;
  peak:=(prepared->>'peakStrength')::numeric;
  if peak<g.peak_strength or peak>9007199254740991 or trunc(peak*100)<>peak*100
    or (plan->>'overflowMoney')::numeric not between 0 and 9007199254740991
    or trunc((plan->>'overflowMoney')::numeric)<>(plan->>'overflowMoney')::numeric then raise exception 'invalid inventory plan'; end if;
  select count(*) into total from public.item_instances where gladiator_id=gid;
  -- A refunded bag can be over capacity. Plans that only stack items or sell overflow still apply.
  if jsonb_array_length(plan->'retained')>0 and total+jsonb_array_length(plan->'retained')>private.bag_capacity(g.id)
    then return null; end if;
  -- Check every changed stack before mutation, so reservation changes cannot partially apply a plan. SQL34 B1: a stack is salvage
  -- (999 in all) or a potion (10 in all), each limited by its own catalog id.
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    select item into row_item from public.item_instances where id=(entry->>'itemId')::uuid and gladiator_id=gid;
    if not found or row_item->>'catalogId' not in ('salvage','stamina-potion','health-potion') or row_item->'reservation' is distinct from 'null'::jsonb
      or exists(select 1 from public.pending_build_items where public.pending_build_items.item_id=(entry->>'itemId')::uuid) then return null; end if;
    stack_limit:=case row_item->>'catalogId' when 'salvage' then 999 else 10 end;
    if jsonb_typeof(entry->'quantity') is distinct from 'number' or (entry->>'quantity')::numeric not between 1 and stack_limit
      or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric
      or (row_item->>'quantity')::numeric+(entry->>'quantity')::numeric>stack_limit then raise exception 'invalid inventory plan'; end if;
  end loop;
  -- SQL34 B1: a retained potion row holds a whole 1 to 10.
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    if entry->>'catalogId' in ('stamina-potion','health-potion') and (jsonb_typeof(entry->'quantity') is distinct from 'number'
      or (entry->>'quantity')::numeric not between 1 and 10 or trunc((entry->>'quantity')::numeric)<>(entry->>'quantity')::numeric)
      then raise exception 'invalid inventory plan'; end if;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'stacked') loop
    update public.item_instances set item=jsonb_set(item,'{quantity}',to_jsonb((item->>'quantity')::integer+(entry->>'quantity')::integer))
      where id=(entry->>'itemId')::uuid and gladiator_id=gid;
  end loop;
  for entry in select value from jsonb_array_elements(plan->'retained') loop
    item_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(item_id,gid,entry||jsonb_build_object('id',item_id,'ownerId',gid,'reservation',null));
    ids:=ids||jsonb_build_array(item_id);
  end loop;
  update public.gladiators set peak_strength=peak where id=gid;
  return jsonb_build_object('itemIds',ids,'overflowMoney',plan->'overflowMoney','overflow',plan->'overflow','peakStrength',peak)
    ||private.json_project(plan,array['overflowSalvage','boundOverflow']);
end $$;

-- Latest source: 34-items.sql, line 1848.
create or replace function public.forge_upgrade(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; item jsonb; target uuid;
  receipt uuid:=gen_random_uuid(); now_ms bigint; was integer; cost integer; spendable bigint; remaining integer; s record; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=forge_upgrade.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['itemId','kind','operationId']
    or c->>'kind' is distinct from 'forge-upgrade' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'itemId') is distinct from 'string'
    or c->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  target:=(c->>'itemId')::uuid;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  select i.item into item from public.item_instances i where i.id=target and i.gladiator_id=g.id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  -- A CATALOG_V1 weapon below FORGE.maxUpgrade (3); the guard keeps an upgrade a whole 1 to 3.
  if not (coalesce(item->>'catalogId','') ~ '^(sword|axe|spear|bow):(1|5|10):(common|uncommon|rare|renown)$' or (private.pve30_weapon(item) and private.pve30_item_matches(item))) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  was:=coalesce((item->>'upgrade')::numeric,0)::integer;
  if was>=3 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if item->'reservation'->>'kind' is not distinct from 'listing' then return jsonb_build_object('ok',false,'code','conflict'); end if;
  cost:=(array[2,4,6])[was+1];
  select coalesce(sum((i.item->>'quantity')::bigint),0) into spendable from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
  if spendable<cost then return jsonb_build_object('ok',false,'code','insufficient-funds'); end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('itemId',target,'upgrade',was+1,
    'salvageSpent',cost,'salvageLeft',spendable-cost));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  remaining:=cost;
  for s in select i.id,(i.item->>'quantity')::integer as quantity from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id loop
    exit when remaining=0;
    if s.quantity<=remaining then
      delete from public.item_instances where id=s.id;
      remaining:=remaining-s.quantity;
    else
      update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(s.quantity-remaining)) where i.id=s.id;
      remaining:=0;
    end if;
  end loop;
  update public.item_instances i set item=i.item||jsonb_build_object('upgrade',was+1) where i.id=target;
  return result;
end $$;

-- Latest source: 36-payments.sql, line 1262.
create or replace function public.salvage_item(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; item jsonb; target uuid;
  receipt uuid:=gen_random_uuid(); now_ms bigint; units integer; stack uuid; room integer; placed integer; new_id uuid; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=salvage_item.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['itemId','kind','operationId']
    or c->>'kind' is distinct from 'salvage-item' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'itemId') is distinct from 'string'
    or c->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  target:=(c->>'itemId')::uuid;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  select i.item into item from public.item_instances i where i.id=target and i.gladiator_id=g.id;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  -- CATALOG_V1 gear only (template:tier:kind): salvage and the potions are never salvaged.
  if not (coalesce(item->>'catalogId','') ~ '^(sword|axe|spear|bow|round-shield|leather-hood|iron-helmet|light-armor|heavy-armor|light-boots|heavy-boots):(1|5|10):(common|uncommon|rare|renown)$' or private.pve30_item_matches(item)) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  -- SALVAGE_YIELD (domain/forge.ts): byTier 1, 5, 10 -> 1, 2, 3; byRarity uncommon 1, rare 2 (common and renown 0).
  units:=(case when item->>'catalogVersion'='v2' then 3 else (array[1,2,3])[array_position(array['1','5','10'],split_part(item->>'catalogId',':',2))] end)
    +(case split_part(item->>'catalogId',':',3) when 'uncommon' then 1 when 'rare' then 2 else 0 end)
    -- upgradeRefund (domain/forge.ts): the sum of FORGE.salvageCosts [2, 4, 6] for the upgrades paid: +1 2, +2 6, +3 12.
    +(case coalesce((item->>'upgrade')::integer,0) when 1 then 2 when 2 then 6 when 3 then 12 else 0 end);
  -- The first open stack (as claim_daily_reward's Day 7 salvage finds it) takes what it can; the rest opens one row.
  select i.id,999-(i.item->>'quantity')::integer into stack,room from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::integer<999
    and i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)
    order by i.id limit 1;
  placed:=least(units,coalesce(room,0));
  -- Ruling R10: refuse before writing if the bag is still full without the salvaged item and a new row is needed.
  if units>placed and (select count(*) from public.item_instances i where i.gladiator_id=g.id)-1>=private.bag_capacity(g.id) then
    return jsonb_build_object('ok',false,'code','inventory-full');
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('itemId',target,'salvage',units,
    'salvageOwned',units+(select coalesce(sum((i.item->>'quantity')::bigint),0) from public.item_instances i
      where i.gladiator_id=g.id and i.item->>'catalogId'='salvage')));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  delete from public.item_instances where id=target;
  if placed>0 then
    update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb((i.item->>'quantity')::integer+placed)) where i.id=stack;
  end if;
  if units>placed then
    new_id:=gen_random_uuid();
    insert into public.item_instances(id,gladiator_id,item) values(new_id,g.id,jsonb_build_object('catalogId','salvage','catalogVersion','v1',
      'tier',1,'rarity','common','stats',jsonb_build_object('damage',0,'armor',0,'weight',0,'intervalMs',0,
        'attributes',jsonb_build_object('strength',0,'agility',0,'vitality',0,'endurance',0,'precision',0)),
      'quantity',units-placed,'origin','expedition','binding','tradable','id',new_id,'ownerId',g.id,'reservation',null));
  end if;
  return result;
end $$;

-- Latest source: 41-skins.sql, line 227.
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
          'partyWon',x.summary->'dungeon'->'partyWon')) else '{}'::jsonb end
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

-- Latest source: 38-parties.sql, line 698.
create or replace function private.prune_friend_social() returns void
language plpgsql volatile security invoker set search_path='' as $$
declare at_time timestamptz:=clock_timestamp();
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
end $$;

-- Latest source: 35-balance.sql, line 307.
create or replace function private.season_prizes(version text, league text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case
    when version='v1' and league in ('bronze','silver','gold','champion') then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when version in ('v3','v4') and league in ('platinum','diamond') then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when private.rules_at_least_v2(version) then case league
      when 'bronze' then '[{"money":200,"renown":100,"title":"champion","badge":"gold"},{"money":120,"renown":60,"title":null,"badge":"silver"},{"money":80,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'silver' then '[{"money":300,"renown":100,"title":"champion","badge":"gold"},{"money":180,"renown":60,"title":null,"badge":"silver"},{"money":120,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'gold' then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'champion' then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    end
  end
$$;

-- Latest source: 35-balance.sql, line 479.
create or replace function private.accept_pairing(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; frozen jsonb; expected jsonb; bracketed jsonb:='{}'::jsonb; routed jsonb:='{}'::jsonb; seen jsonb:='{}'::jsonb;
  e jsonb; s jsonb; x jsonb; r jsonb; gid text; human boolean; keys text[]; sides integer; league_id text; season bigint;
  now_ms bigint:=private.planning_now_ms(); partitioned boolean; bracket jsonb; tid text;
  opponent jsonb; human_strength_cents numeric;
  eligible jsonb:='{}'::jsonb; has_bracket boolean:=false; calendar boolean; required_route text; required_reason text;
  evening boolean; bout_round text; prefix text:=''; seat_key text; met jsonb:='{}'::jsonb; pair_key text;
begin
  select * into j from private.jobs where id=job;
  -- SQL35 section 3: a v3 job pairs an evening of three bouts per regular entrant.
  evening:=coalesce(j.rules_version in ('v3','v4'),false);
  partitioned:=j.input ? 'tournament';
  keys:=case when partitioned then array['assignments','tournament'] else array['assignments'] end;
  if j.kind is distinct from 'pair' or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'assignments') is distinct from 'array'
    or (select array_agg(k order by k collate "C") from jsonb_object_keys(result) k) is distinct from keys then return false; end if;
  league_id:=j.input->>'league';
  season:=private.season_index(j.slot_index);
  if season is null or j.input->>'seasonId' is distinct from season::text then return false; end if;
  -- The frozen values of every Arena request of this slot and league: resolved Arena, or Rest by step 6.
  select coalesce(jsonb_object_agg(a.gladiator_id::text,jsonb_build_object('activityId',a.id,'kind',a.resolved_kind,
      'rating',sn.snapshot->'starting'->'rating','strength',p.result->'arenaStrength','fighter',p.result->'arenaFighter','npc',p.result->'npcTemplate',
      'costs',sn.snapshot->'costs','snapshot',sn.snapshot,'requested',a.requested,'snapshotVersion',sn.rules_version,
      'preparationVersion',p.rules_version,'preparationResultVersion',p.result->'rulesVersion',
      'preparationSlot',p.slot_index,'preparationInputSlot',p.input->'slotIndex')),'{}'::jsonb) into frozen
    from public.activities a join private.activity_snapshots sn on sn.activity_id=a.id
    join private.jobs p on p.dedupe_key='prepare:'||a.slot_index||':'||a.gladiator_id and p.status='completed'
    where a.slot_index=j.slot_index and a.status='preparing' and a.requested->>'kind'='arena' and a.resolved_kind in ('arena','rest')
      and not (sn.snapshot ? 'botDirective') and sn.snapshot->'starting'->>'league'=league_id;
  select coalesce(jsonb_object_agg(f.key,f.value),'{}'::jsonb) into expected from jsonb_each(frozen) f where f.value->>'kind'='arena';
  if private.rules_at_least_v2(j.rules_version) then
    if not partitioned or not private.safe_integer(to_jsonb(j.slot_index)) then return false; end if;
    -- The frozen pool and cutoff opt-in must agree with the job that the worker actually received. This reconstructs
    -- only private frozen activity/preparation data, never the character's current opt-in or latest schedule.
    if j.input is distinct from jsonb_set(private.pairing_input(j.slot_index,league_id,season,j.rules_version),
      '{tournament,bracketSeed}',to_jsonb(encode(extensions.digest(j.seed||':bracket','sha256'),'hex'))) then return false; end if;
    calendar:=private.economy_tournament_slot(j.slot_index);
    for gid,x in select key,value from jsonb_each(frozen) loop
      if x->'snapshotVersion' is distinct from to_jsonb(j.rules_version) or x->'preparationVersion' is distinct from to_jsonb(j.rules_version)
        or x->'preparationResultVersion' is distinct from to_jsonb(j.rules_version) or x->'fighter'->'rulesVersion' is distinct from to_jsonb(j.rules_version)
        or x->'preparationSlot' is distinct from to_jsonb(j.slot_index) or x->'preparationInputSlot' is distinct from to_jsonb(j.slot_index)
        or x->'snapshot'->'rulesVersion' is distinct from to_jsonb(j.rules_version)
        or x->'snapshot'->'slotIndex' is distinct from to_jsonb(j.slot_index)
        or x->'snapshot'->'cutoffMs' is distinct from to_jsonb(j.slot_index*4800000)
        or x->'snapshot'->'activityId' is distinct from x->'activityId'
        or x->'snapshot'->'gladiatorId' is distinct from to_jsonb(gid)
        or x->'snapshot'->'choice' is distinct from x->'requested'
        or x->'snapshot'->'choice'->>'kind' is distinct from 'arena'
        or x->'snapshot'->'starting'->'league' is distinct from to_jsonb(league_id)
        or jsonb_typeof(x->'snapshot'->'starting'->'tournamentOptIn') is distinct from 'boolean'
        or not private.safe_integer(x->'snapshot'->'starting'->'stamina'->'current')
        or not private.safe_integer(x->'costs'->'arena') or x->'costs'->'tournament' is distinct from '0'::jsonb then return false; end if;
      -- Validate numeric types above before casting. Whole-number JSON spellings such as 25.0 remain valid.
      if (x->>'kind'='arena') is distinct from
        ((x->'snapshot'->'starting'->'stamina'->>'current')::numeric >= (x->'costs'->>'arena')::numeric) then return false; end if;
      if calendar and x->'snapshot'->'starting'->'tournamentOptIn'='true'::jsonb then
        eligible:=eligible||jsonb_build_object(gid,true);
      end if;
    end loop;
    has_bracket:=(select count(*) from jsonb_object_keys(eligible))>=2;
  end if;
  if partitioned then
    if jsonb_typeof(result->'tournament') is distinct from 'object'
      or (select array_agg(k order by k collate "C") from jsonb_object_keys(result->'tournament') k) is distinct from array['bracket','routes']
      or jsonb_typeof(result->'tournament'->'routes') is distinct from 'array' then return false; end if;
    for r in select value from jsonb_array_elements(result->'tournament'->'routes') loop
      if jsonb_typeof(r) is distinct from 'object'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(r) k)
          is distinct from array['activityId','gladiatorId','league','reason','route','staminaDebit']
        or jsonb_typeof(r->'gladiatorId') is distinct from 'string' then return false; end if;
      gid:=r->>'gladiatorId'; x:=frozen->gid;
      if x is null or routed ? gid or r->'activityId' is distinct from x->'activityId' or r->'league' is distinct from to_jsonb(league_id)
        then return false; end if;
      if private.rules_at_least_v2(j.rules_version) then
        -- Derive the required route from the complete eligible pool: a valid smaller bracket, or all-Rest suppression,
        -- is still invalid. Non-bracket entrants retain the preliminary ordinary-Arena affordability decision.
        required_route:=case when has_bracket and eligible ? gid then 'tournament' else x->>'kind' end;
        required_reason:=case when required_route='tournament' then 'bracket' when required_route='rest' then 'insufficient-stamina'
          when not calendar then 'not-tournament-slot' when x->'snapshot'->'starting'->'tournamentOptIn'='false'::jsonb then 'opted-out'
          else 'too-few-entrants' end;
        if r->>'route' is distinct from required_route or r->>'reason' is distinct from required_reason then return false; end if;
      elsif (x->>'kind'='rest') is distinct from (r->>'route'='rest') then return false; end if;
      -- Rest is exactly step 6's fallback at no cost; a bracket costs the frozen tournament price, regular Arena the Arena price.
      if not coalesce((r->>'route'='rest' and r->'reason'='"insufficient-stamina"'::jsonb and r->'staminaDebit'='0'::jsonb)
          or (r->>'route'='tournament' and r->'reason'='"bracket"'::jsonb and r->'staminaDebit'=x->'costs'->'tournament')
          or (r->>'route'='arena' and r->>'reason' in ('not-tournament-slot','opted-out','insufficient-stamina','too-few-entrants')
            and r->'staminaDebit'=x->'costs'->'arena'),false) then return false; end if;
      routed:=routed||jsonb_build_object(gid,true);
      if r->>'route'='tournament' then
        bracketed:=bracketed||jsonb_build_object(gid,jsonb_build_object('activityId',x->'activityId','rating',x->'rating','fighter',x->'fighter'));
        expected:=expected-gid;
      end if;
    end loop;
    if (select count(*) from jsonb_object_keys(routed))<>(select count(*) from jsonb_object_keys(frozen)) then return false; end if;
    bracket:=result->'tournament'->'bracket';
    if not private.valid_bracket(j.id,bracket,bracketed) then return false; end if;
  end if;
  for e in select value from jsonb_array_elements(result->'assignments') loop
    if jsonb_typeof(e) is distinct from 'object' or e->'kind' is null or e->'kind' not in ('"human"'::jsonb,'"npc"'::jsonb)
      or jsonb_typeof(e->'sides') is distinct from 'array' then return false; end if;
    human:=e->>'kind'='human';
    -- PL/pgSQL ends an IF condition at its first THEN, so the kind-dependent shape is computed first.
    keys:=case when human then array['battleId','kind','league','seasonId','sides','slotIndex']
      else array['battleId','kind','league','opponent','seasonId','sides','slotIndex'] end;
    -- SQL35 section 3: a v3 bout also names its round of the evening, a JSON 1, 2 or 3, which its battle id carries after the slot.
    if evening then
      keys:=case when human then array['battleId','kind','league','round','seasonId','sides','slotIndex']
        else array['battleId','kind','league','opponent','round','seasonId','sides','slotIndex'] end;
      bout_round:=case when jsonb_typeof(e->'round')='number' and e->>'round' in ('1','2','3') then e->>'round' end;
      if bout_round is null then return false; end if;
      prefix:='r'||bout_round||':';
    end if;
    sides:=case when human then 2 else 1 end;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(e) k) is distinct from keys
      or e->'slotIndex' is distinct from to_jsonb(j.slot_index) or e->'league' is distinct from to_jsonb(league_id)
      or e->'seasonId' is distinct from to_jsonb(season::text) or jsonb_array_length(e->'sides')<>sides then return false; end if;
    for s in select value from jsonb_array_elements(e->'sides') loop
      if jsonb_typeof(s) is distinct from 'object' or jsonb_typeof(s->'gladiatorId') is distinct from 'string'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(s) k) is distinct from array['activityId','fighter','gladiatorId','rating','strength']
        then return false; end if;
      gid:=s->>'gladiatorId';
      x:=expected->gid;
      -- An entrant is a side once (v3: once in each round).
      seat_key:=case when evening then bout_round||':'||gid else gid end;
      if x is null or seen ? seat_key or s->'activityId' is distinct from x->'activityId' or s->'rating' is distinct from x->'rating'
        or s->'strength' is distinct from x->'strength' or s->'fighter' is distinct from x->'fighter' then return false; end if;
      seen:=seen||jsonb_build_object(seat_key,true);
    end loop;
    if human then
      if e->'battleId' is distinct from to_jsonb('arena:'||j.slot_index||':'||prefix||(e->'sides'->0->>'gladiatorId')||':'||(e->'sides'->1->>'gladiatorId')) then
        return false;
      end if;
      -- v3: no two bouts of the evening between the same pair.
      if evening then
        pair_key:=least(e->'sides'->0->>'gladiatorId',e->'sides'->1->>'gladiatorId')||':'||greatest(e->'sides'->0->>'gladiatorId',e->'sides'->1->>'gladiatorId');
        if met ? pair_key then return false; end if;
        met:=met||jsonb_build_object(pair_key,true);
      end if;
    else
      gid:=e->'sides'->0->>'gladiatorId';
      if e->'battleId' is distinct from to_jsonb('arena:'||j.slot_index||':'||prefix||gid||':npc') or jsonb_typeof(e->'opponent') is distinct from 'object' then
        return false;
      end if;
      if (select array_agg(k order by k collate "C") from jsonb_object_keys(e->'opponent') k) is distinct from array['id','snapshot']
        or e->'opponent'->'id' is distinct from to_jsonb('npc:'||gid) or e->'opponent'->'snapshot' is distinct from expected->gid->'npc' then
        return false;
      end if;
    end if;
  end loop;
  -- Complete: every regular-Arena entrant appeared, each exactly once (v3: once in each of the three rounds); duplicates were refused
  -- above.
  if (select count(*) from jsonb_object_keys(seen))<>(case when evening then 3 else 1 end)*(select count(*) from jsonb_object_keys(expected))
    then return false; end if;
  for e in select value from jsonb_array_elements(result->'assignments') with ordinality as proposed(value,position) order by position loop
    if private.rules_at_least_v2(j.rules_version) and e->>'kind'='npc' then
      gid:=e->'sides'->0->>'gladiatorId';
      human_strength_cents:=(expected->gid->>'strength')::numeric*100;
      -- All prior boundaries have settled before this phase. This slot cannot reveal until all pairing jobs complete.
      select jsonb_build_object('id',d.gladiator_id,'name',s.snapshot->'botArena'->'name','snapshot',s.snapshot->'botArena'->'snapshot') into opponent
      from private.bot_slot_duty d
      join public.activities a on a.slot_index=d.slot_index and a.gladiator_id=d.gladiator_id
      join private.activity_snapshots s on s.activity_id=a.id
      left join private.bot_arena_history h on h.bot_id=d.gladiator_id and h.human_id=gid::uuid and h.last_slot<j.slot_index
      where d.slot_index=j.slot_index and d.directive='arena' and a.status='preparing' and a.resolved_kind='arena'
        and s.rules_version=j.rules_version and s.snapshot->'starting'->>'league'=league_id
        and 4*(s.snapshot->'botArena'->>'strengthCents')::numeric between 3*human_strength_cents and 5*human_strength_cents
        -- SQL35 section 3: one bout a slot for a bot, or in a v3 evening one a round and never two against the same human.
        and not exists(select 1 from private.arena_assignments used where used.slot_index=j.slot_index and used.kind='bot'
          and (used.assignment->'opponent'->>'id')::uuid=d.gladiator_id
          and (not evening or used.round=(e->>'round')::smallint or used.assignment->'sides'->0->>'gladiatorId'=gid))
      order by h.last_slot nulls first,d.gladiator_id limit 1;
      if found then
        e:=e||jsonb_build_object('kind','bot','opponent',opponent,'battleId','arena:'||j.slot_index||':'
          ||case when evening then 'r'||(e->>'round')||':' else '' end||gid||':bot:'||(opponent->>'id'));
      end if;
    end if;
    -- SQL35 section 3: the bout's round (1 for every v1 and v2 bout).
    insert into private.arena_assignments(battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms,round)
      values(e->>'battleId',j.id,j.slot_index,league_id,season,e->>'kind',
        encode(extensions.digest(j.seed||':'||(e->>'battleId'),'sha256'),'hex'),e,now_ms,coalesce((e->>'round')::smallint,1));
    insert into private.arena_assignment_sides(activity_id,battle_id,side)
      select (side.value->>'activityId')::uuid,e->>'battleId',(side.ordinality-1)::smallint
      from jsonb_array_elements(e->'sides') with ordinality side(value,ordinality);
  end loop;
  if jsonb_typeof(bracket)='object' then
    tid:=bracket->>'id';
    insert into private.tournaments(id,pairing_job_id,slot_index,league,season_index,rules_version,starts_at_ms,settles_at_ms,size,rounds,reveal_at_ms,created_at_ms)
      values(tid,j.id,j.slot_index,league_id,season,j.rules_version,(bracket->>'startsAtMs')::bigint,(bracket->>'settlesAtMs')::bigint,
        (bracket->>'size')::integer,(bracket->>'rounds')::integer,bracket->'revealAtMs',now_ms);
    -- The display name is frozen with the entry: every bout log of the tournament carries the same names (decision 7).
    insert into private.tournament_entries(tournament_id,gladiator_id,activity_id,rank,rating,fighter,name)
      select tid,(t.value->>'gladiatorId')::uuid,(t.value->>'activityId')::uuid,(t.value->>'rank')::integer,(t.value->>'rating')::bigint,t.value->'fighter',g.name
      from jsonb_array_elements(bracket->'entries') t join public.gladiators g on g.id=(t.value->>'gladiatorId')::uuid;
    insert into private.tournament_bouts(id,tournament_id,round,position,parent_bout_ids,placed,bye,reveal_at_ms,seed,result)
      select o.value->>'id',tid,(o.value->>'round')::integer,(o.value->>'position')::integer,o.value->'parentBoutIds',nullif(o.value->'placed','null'::jsonb),
        (o.value->>'bye')::boolean,(o.value->>'revealAtMs')::bigint,
        case when (o.value->>'bye')::boolean then null else encode(extensions.digest(j.seed||':'||(o.value->>'id'),'sha256'),'hex') end,
        nullif(o.value->'result','null'::jsonb)
      from jsonb_array_elements(bracket->'bouts') o;
  end if;
  return true;
end $$;

-- Latest source: 35-balance.sql, line 858.
create or replace function private.accept_arena_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; a public.activities%rowtype; x private.arena_assignments%rowtype; seat private.arena_assignment_sides%rowtype;
  log jsonb; now_ms bigint; human boolean; sides integer; side jsonb; fighter jsonb; p jsonb; o jsonb;
  expected_id text; expected_gid jsonb; won boolean; delta numeric; bot boolean; gain bigint; evening_bouts integer; logged_bouts integer;
begin
  select * into j from private.jobs where id=job for update;
  now_ms:=private.planning_now_ms();
  if not found or j.status is distinct from 'leased' or j.lease_until_ms<=now_ms or j.due_at_ms>now_ms or not private.dependencies_ready(j.id) then
    return false;
  end if;
  select * into a from public.activities where id=j.activity_id;
  if a.resolved_kind is distinct from 'arena' then return false; end if;
  if j.kind='simulation' then
    select * into x from private.arena_assignments where battle_id=j.input->>'battleId';
    if not found or j.dedupe_key is distinct from 'arena:'||x.battle_id or jsonb_typeof(result) is distinct from 'object'
      or (select array_agg(k order by k collate "C") from jsonb_object_keys(result) k) is distinct from array['battleId','log','outcomes']
      or result->>'battleId' is distinct from x.battle_id or jsonb_typeof(result->'outcomes') is distinct from 'array' then
      return false;
    end if;
    begin
      log:=private.safe_battle_log(result->'log');
    exception when others then
      return false;
    end;
    human:=x.kind='human';
    bot:=x.kind='bot';
    -- SQL35 section 3: a bot bout's input assignment is the stored one with each human side's frozen healthPotion, exactly as
    -- private.prepare_activity_jobs writes it (a v3 human may hold one).
    if bot and (not private.rules_at_least_v2(j.rules_version) or j.input->'assignment' is distinct from jsonb_set(x.assignment,'{sides}',
      (select coalesce(jsonb_agg((potion_seat.value-'healthPotion')||case when jsonb_typeof(potion_snapshot.snapshot->'healthPotion')='object'
          then jsonb_build_object('healthPotion',potion_snapshot.snapshot->'healthPotion') else '{}'::jsonb end order by potion_seat.n),'[]'::jsonb)
        from jsonb_array_elements(x.assignment->'sides') with ordinality potion_seat(value,n)
        left join private.activity_snapshots potion_snapshot on potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid)))
      then return false; end if;
    -- SQL35 section 3 (batch-2 ruling R2): a v3 bout's input names its assignment's round, and every potion drink in its log is a human
    -- side's whose frozen healthPotion has the drink's share and a count of at least that round (never the NPC's or the bot's).
    if j.rules_version in ('v3','v4') and (j.input->'round' is distinct from x.assignment->'round'
      or exists(select 1 from jsonb_array_elements(log->'events') drink where drink->>'kind'='potion' and not exists(
        select 1 from jsonb_array_elements(j.input->'assignment'->'sides') allowed
        where allowed->>'gladiatorId'=drink->>'drinkerId' and jsonb_typeof(allowed->'healthPotion')='object'
          and allowed->'healthPotion'->'belowPercent'=drink->'belowPercent'
          and case when jsonb_typeof(allowed->'healthPotion'->'count')='number' then (allowed->'healthPotion'->>'count')::numeric>=x.round end))) then
      return false;
    end if;
    sides:=case when human then 2 else 1 end;
    if log->>'battleId' is distinct from x.battle_id or log->>'rulesVersion' is distinct from j.rules_version
      or jsonb_array_length(result->'outcomes')<>sides
      or log->>'winnerId' not in (log->'participants'->0->>'id',log->'participants'->1->>'id')
      or (log->'events'->-1)->>'kind' is distinct from 'victory' or (log->'events'->-1)->>'winnerId' is distinct from log->>'winnerId' then
      return false;
    end if;
    -- Humans and bots use frozen public identities. The NPC uses npc:<entrant> with a null gladiatorId.
    for i in 0..1 loop
      p:=log->'participants'->i;
      if i<sides then
        side:=x.assignment->'sides'->i;
        fighter:=side->'fighter';
        expected_id:=side->>'gladiatorId';
        expected_gid:=side->'gladiatorId';
        if p->'name' is distinct from j.input->'names'->i then return false; end if;
      else
        fighter:=x.assignment->'opponent'->'snapshot';
        expected_id:=x.assignment->'opponent'->>'id';
        expected_gid:=case when bot then x.assignment->'opponent'->'id' else 'null'::jsonb end;
        if (bot and p->'name' is distinct from x.assignment->'opponent'->'name')
          or coalesce(p->>'name','')='' then return false; end if;
      end if;
      if p->>'id' is distinct from expected_id or p->'gladiatorId' is distinct from expected_gid
        or p->'classId' is distinct from fighter->'classId' or p->'stance' is distinct from fighter->'stance'
        or p->'attributes' is distinct from fighter->'attributes' or p->'maxHealth' is distinct from fighter->'maxHealth'
        or p->'initialHealth' is distinct from fighter->'maxHealth' or p->'armor' is distinct from fighter->'armor'
        or p->'weaponDamage' is distinct from fighter->'weaponDamage' or p->'attackIntervalMs' is distinct from fighter->'attackIntervalMs'
        or p->'equipmentSilhouettes' is distinct from fighter->'equipmentSilhouettes'
        or p->'arenaHitBonus' is distinct from fighter->'arenaHitBonus'
        or (bot and p->'efficiencyBasisPoints' is distinct from to_jsonb(floor((fighter->>'efficiency')::double precision*10000+0.5))) then
        return false;
      end if;
    end loop;
    -- SQL35 section 4: a v3 human bout's gain, K 12 from both sides' frozen ratings (the logged winner's against the other side's).
    if j.rules_version in ('v3','v4') and human then
      gain:=private.evening_rating_gain(
        (select (s.value->>'rating')::bigint from jsonb_array_elements(x.assignment->'sides') s where s.value->>'gladiatorId'=log->>'winnerId'),
        (select (s.value->>'rating')::bigint from jsonb_array_elements(x.assignment->'sides') s where s.value->>'gladiatorId' is distinct from log->>'winnerId'));
    end if;
    -- One outcome per side, in assignment order, consistent with the logged winner and the frozen ratings.
    for i in 0..sides-1 loop
      o:=result->'outcomes'->i;
      side:=x.assignment->'sides'->i;
      if jsonb_typeof(o) is distinct from 'object' or jsonb_typeof(o->'rewards') is distinct from 'object'
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(o) k)
          is distinct from array['activityId','gladiatorId','ratingAfter','ratingBefore','ratingDelta','result','rewards','success']
        or (select array_agg(k order by k collate "C") from jsonb_object_keys(o->'rewards') k)
          is distinct from array['attributePoints','items','money','overflowMoney','renown','xp']
        or o->'gladiatorId' is distinct from side->'gladiatorId' or o->'activityId' is distinct from side->'activityId' then
        return false;
      end if;
      won:=log->>'winnerId'=side->>'gladiatorId';
      if o->'result' is distinct from to_jsonb(case when won then 'victory' else 'defeat' end) or o->'success' is distinct from to_jsonb(won)
        or o->'rewards'->'money' is distinct from '0'::jsonb or o->'rewards'->'xp' is distinct from '0'::jsonb
        or o->'rewards'->'attributePoints' is distinct from '0'::jsonb or o->'rewards'->'overflowMoney' is distinct from '0'::jsonb
        or o->'rewards'->'items' is distinct from '[]'::jsonb or not private.safe_integer(o->'rewards'->'renown')
        or o->'ratingBefore' is distinct from side->'rating' or not private.safe_integer(o->'ratingAfter')
        or not private.safe_integer(o->'ratingDelta',-9007199254740991) then
        return false;
      end if;
      if j.rules_version in ('v3','v4') then
        -- SQL35 section 4: a bout of a v3 evening (RULES_V3.arenaEvening; domain arena.ts arenaOutcomes). A human bout pays 5 for the
        -- win and 1 for the loss and changes each side by the K-12 gain, plus for the winner and minus for the loser (zero-sum, the
        -- nominal change), its ratingAfter the side's frozen rating plus that change, floored at 0 (eveningRating of the one bout).
        -- A bot bout pays 1 and 0; a sentinel bout pays a win 1, or 2 when its frozen reward seed's first draw is below one half, and
        -- a loss 0; neither changes a rating.
        if human then
          if o->'rewards'->'renown' is distinct from to_jsonb(case when won then 5 else 1 end)
            or o->'ratingDelta' is distinct from to_jsonb(case when won then gain else -gain end)
            or o->'ratingAfter' is distinct from to_jsonb(greatest(0,(side->>'rating')::bigint+case when won then gain else -gain end)) then
            return false;
          end if;
        elsif o->'rewards'->'renown' is distinct from to_jsonb(case when not won then 0 when bot then 1
            else 1+case when private.seeded_first_draw(x.seed||':renown-rounding')<0.5 then 1 else 0 end end)
          or o->'ratingDelta' is distinct from '0'::jsonb or o->'ratingAfter' is distinct from side->'rating' then
          return false;
        end if;
      else
        -- V2 human-vs-human renown is 10/2. A fifth, floored, is 2/0. The other currencies are checked above.
        if bot and o->'rewards'->'renown' is distinct from to_jsonb((case when won then 10 else 2 end)/5) then return false; end if;
        delta:=(o->>'ratingAfter')::numeric-(o->>'ratingBefore')::numeric;
        if (o->>'ratingDelta')::numeric<>delta or (not human and delta<>0) or (human and won and delta<0) or (human and not won and delta>0) then
          return false;
        end if;
      end if;
    end loop;
    -- The base sanitizer drops every extra worker field. Only the validated opponent gets the public tag.
    if bot then log:=jsonb_set(log,'{participants,1,botTeam}','"ludus-nimbus"'::jsonb); end if;
    insert into private.arena_results(battle_id,simulation_job_id,log,outcomes,created_at_ms) values(x.battle_id,j.id,log,result->'outcomes',now_ms);
    return true;
  elsif j.kind='reveal' then
    -- SQL35 section 4: a v3 evening reveals all its bouts at minute 60 (plan decision D4), one bout stage a round (ordinal = round),
    -- each its own bout's frozen log labelled from this side ("Bout r of n: victory"), revealed and started together; a bot bout's
    -- stage is unranked and records the bot's last meeting with this human. Every bout's log must be in before any stage is written.
    if j.rules_version in ('v3','v4') then
      select count(*),count(r.log) into evening_bouts,logged_bouts from private.arena_assignment_sides own_seat
        left join private.arena_results r on r.battle_id=own_seat.battle_id where own_seat.activity_id=a.id;
      if evening_bouts=0 or logged_bouts<>evening_bouts or (j.input->>'ordinal')::integer is distinct from 1 then return false; end if;
      for seat in select own_seat.* from private.arena_assignment_sides own_seat
          join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
          where own_seat.activity_id=a.id order by own_bout.round,own_seat.battle_id loop
        select * into x from private.arena_assignments where battle_id=seat.battle_id;
        bot:=x.kind='bot';
        select r.log into log from private.arena_results r where r.battle_id=seat.battle_id;
        insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,x.round,j.due_at_ms,jsonb_build_object(
          'id',a.id::text||':'||x.round,'kind','bout','revealedAtMs',j.due_at_ms,'startedAtMs',j.due_at_ms,
          'endsAtMs',j.due_at_ms+(log->>'durationMs')::bigint,
          'label','Bout '||x.round||' of '||evening_bouts||': '||case when log->>'winnerId'=a.gladiator_id::text then 'victory' else 'defeat' end,'battleLog',log)
          ||case when bot then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end);
        if bot then
          insert into private.bot_arena_history as h(human_id,bot_id,last_slot)
            values(a.gladiator_id,(x.assignment->'opponent'->>'id')::uuid,x.slot_index)
            on conflict(human_id,bot_id) do update set last_slot=excluded.last_slot where h.last_slot<excluded.last_slot;
        end if;
      end loop;
      return true;
    end if;
    -- The side's bout stage at minute 60: the battle's one frozen log, labelled from this side's perspective (exception 8).
    select * into seat from private.arena_assignment_sides where activity_id=a.id;
    select * into x from private.arena_assignments where battle_id=seat.battle_id;
    bot:=x.kind='bot';
    select r.log into log from private.arena_results r where r.battle_id=seat.battle_id;
    if log is null or (j.input->>'ordinal')::integer is distinct from 1 then return false; end if;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,1,j.due_at_ms,jsonb_build_object(
      'id',a.id::text||':1','kind','bout','revealedAtMs',j.due_at_ms,'startedAtMs',j.due_at_ms,
      'endsAtMs',j.due_at_ms+(log->>'durationMs')::bigint,
      'label',case when log->>'winnerId'=a.gladiator_id::text then 'Bout: victory' else 'Bout: defeat' end,'battleLog',log)
      ||case when bot then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end);
    if bot then
      insert into private.bot_arena_history as h(human_id,bot_id,last_slot)
        values(a.gladiator_id,(x.assignment->'opponent'->>'id')::uuid,x.slot_index)
        on conflict(human_id,bot_id) do update set last_slot=excluded.last_slot where h.last_slot<excluded.last_slot;
    end if;
    return true;
  end if;
  return false;
end $$;

-- Latest source: 35-balance.sql, line 1503.
create or replace function private.accept_tournament_result(job uuid,result jsonb) returns boolean language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; t private.tournaments%rowtype; o private.tournament_bouts%rowtype; e private.tournament_entries%rowtype;
  log jsonb; now_ms bigint; sides text[]; final boolean; keys text[]; winner text; loser text; p jsonb; fighter jsonb; label text; perspective text;
begin
  select * into j from private.jobs where id=job for update;
  now_ms:=private.planning_now_ms();
  if not found or j.status is distinct from 'leased' or j.lease_until_ms<=now_ms or j.due_at_ms>now_ms or not private.dependencies_ready(j.id) then
    return false;
  end if;
  select * into o from private.tournament_bouts where id=j.input->>'boutId' and tournament_id=j.input->>'tournamentId';
  if not found or o.bye then return false; end if;
  select * into t from private.tournaments where id=o.tournament_id;
  if j.kind='simulation' then
    final:=o.round=t.rounds;
    keys:=case when final then array['boutId','log','outcomes'] else array['boutId','log'] end;
    if o.result is not null or j.dedupe_key is distinct from 'tournament-bout:'||o.id or j.input->>'kind' is distinct from 'tournament-bout'
      or jsonb_typeof(result) is distinct from 'object' then
      return false;
    end if;
    if (select array_agg(k order by k collate "C") from jsonb_object_keys(result) k) is distinct from keys or result->>'boutId' is distinct from o.id then
      return false;
    end if;
    begin
      log:=private.safe_battle_log(result->'log');
    exception when others then
      return false;
    end;
    -- The bout's two entrants, in order: its round-one placement, otherwise its parents' stored winners.
    if o.round=1 then
      sides:=array[o.placed->>0,o.placed->>1];
    else
      sides:=array[(select x.result->>'winnerId' from private.tournament_bouts x where x.id=o.parent_bout_ids->>0),
        (select x.result->>'winnerId' from private.tournament_bouts x where x.id=o.parent_bout_ids->>1)];
    end if;
    if sides[1] is null or sides[2] is null or log->>'battleId' is distinct from o.id or log->>'rulesVersion' is distinct from t.rules_version
      or log->>'winnerId' is null or log->>'winnerId' not in (sides[1],sides[2])
      or (log->'events'->-1)->>'kind' is distinct from 'victory' or (log->'events'->-1)->>'winnerId' is distinct from log->>'winnerId' then
      return false;
    end if;
    -- Each participant is its frozen entry: id and gladiatorId, the name frozen at acceptance and the frozen fighter at full health.
    for i in 0..1 loop
      p:=log->'participants'->i;
      select * into e from private.tournament_entries x where x.tournament_id=t.id and x.gladiator_id::text=sides[i+1];
      if not found then return false; end if;
      fighter:=e.fighter;
      if p->>'id' is distinct from sides[i+1] or p->>'gladiatorId' is distinct from sides[i+1] or p->'name' is distinct from to_jsonb(e.name)
        or p->'classId' is distinct from fighter->'classId' or p->'stance' is distinct from fighter->'stance'
        or p->'attributes' is distinct from fighter->'attributes' or p->'maxHealth' is distinct from fighter->'maxHealth'
        or p->'initialHealth' is distinct from fighter->'maxHealth' or p->'armor' is distinct from fighter->'armor'
        or p->'weaponDamage' is distinct from fighter->'weaponDamage' or p->'attackIntervalMs' is distinct from fighter->'attackIntervalMs'
        or p->'equipmentSilhouettes' is distinct from fighter->'equipmentSilhouettes'
        or p->'arenaHitBonus' is distinct from fighter->'arenaHitBonus' then
        return false;
      end if;
    end loop;
    winner:=log->>'winnerId';
    loser:=case when winner=sides[1] then sides[2] else sides[1] end;
    if final then
      if not private.valid_tournament_outcomes(t.id,o.id,winner,loser,result->'outcomes') then return false; end if;
    end if;
    -- Write once (09 exception 10): null to this result.
    update private.tournament_bouts x set result=jsonb_build_object('winnerId',winner,'loserId',loser,'log',log) where x.id=o.id and x.result is null;
    if not found then return false; end if;
    if final then
      insert into private.tournament_results(tournament_id,final_job_id,outcomes,created_at_ms) values(t.id,j.id,result->'outcomes',now_ms);
    end if;
    return true;
  elsif j.kind='reveal' then
    if j.dedupe_key is distinct from 'tournament-reveal:'||o.id or j.input->>'kind' is distinct from 'tournament-reveal' or o.result is null
      or j.due_at_ms is distinct from o.reveal_at_ms then
      return false;
    end if;
    log:=o.result->'log';
    winner:=o.result->>'winnerId';
    label:=case when o.round=t.rounds then 'Final' when o.round=t.rounds-1 then 'Semifinal' when o.round=t.rounds-2 then 'Quarterfinal'
      else 'Round '||o.round end;
    -- Exception 4: both entrants' bout stages, each labelled from its own perspective, and the bout's public result.
    for e in select x.* from jsonb_array_elements(log->'participants') with ordinality q(value,ordinality)
      join private.tournament_entries x on x.tournament_id=t.id and x.gladiator_id::text=q.value->>'gladiatorId' order by q.ordinality loop
      perspective:=case when e.gladiator_id::text=winner then 'victory' else 'defeat' end;
      insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(e.activity_id,o.round,j.due_at_ms,jsonb_build_object(
        'id',e.activity_id::text||':'||o.round,'kind','bout','revealedAtMs',j.due_at_ms,'startedAtMs',j.due_at_ms,
        'endsAtMs',j.due_at_ms+(log->>'durationMs')::bigint,'label',label||': '||perspective,'battleLog',log));
    end loop;
    insert into public.tournament_bout_results(bout_id,tournament_id,ordinal,round,position,reveal_at_ms,result)
      values(o.id,t.id,t.size-(t.size>>(o.round-1))+o.position,o.round,o.position,j.due_at_ms,jsonb_build_object(
        'participants',(select jsonb_agg(jsonb_build_object('gladiatorId',x.gladiator_id,'name',x.name,'classId',x.fighter->'classId') order by q.ordinality)
          from jsonb_array_elements(log->'participants') with ordinality q(value,ordinality)
          join private.tournament_entries x on x.tournament_id=t.id and x.gladiator_id::text=q.value->>'gladiatorId'),
        'winnerId',winner,'bye',false,'battleLog',log));
    return true;
  end if;
  return false;
end $$;

-- Latest source: 35-balance.sql, line 2092.
create or replace function private.pairing_input(target bigint,league_id text,season bigint,rules text) returns jsonb
language sql stable security invoker set search_path='' as $$
  with requested as (
    select a.id as activity_id,a.gladiator_id,a.resolved_kind,s.snapshot,jsonb_build_object('gladiatorId',a.gladiator_id,'activityId',a.id,
      'seasonId',season::text,'league',league_id,'slotIndex',target,'rating',s.snapshot->'starting'->'rating','fighter',p.result->'arenaFighter') as entrant
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    join private.jobs p on p.dedupe_key='prepare:'||target||':'||a.gladiator_id and p.status='completed'
    where a.slot_index=target and a.status='preparing' and a.requested->>'kind'='arena' and a.resolved_kind in ('arena','rest')
      and not (s.snapshot ? 'botDirective') and s.snapshot->'starting'->>'league'=league_id),
  entrants as (select * from requested where resolved_kind='arena'),
  -- SQL35 section 3: the first slot of the job version's history window, v3 54 slots back (RULES_V3.matchmaking.recentPairingSlots),
  -- v1 and v2 18 as before.
  window_start as (select target-case when rules in ('v3','v4') then 54 else 18 end as slot),
  history as (
    select x.slot_index,x.battle_id as id,x.assignment->'sides'->0->>'gladiatorId' as a,x.assignment->'sides'->1->>'gladiatorId' as b
    from private.jobs pj join private.arena_assignments x on x.pairing_job_id=pj.id
    where pj.kind='pair' and pj.slot_index between (select slot from window_start) and target-1 and x.kind='human'
    union all
    select t.slot_index,o.id,case when o.round=1 then o.placed->>0 else o.result->>'winnerId' end,
      case when o.round=1 then o.placed->>1 else o.result->>'loserId' end
    from private.tournaments t join private.tournament_bouts o on o.tournament_id=t.id
    where t.slot_index between (select slot from window_start) and target-1 and not o.bye)
  select jsonb_build_object('slotIndex',target,'league',league_id,'seasonId',season::text,'rulesVersion',rules,'historyFromSlot',(select slot from window_start),
    'entrants',coalesce((select jsonb_agg(e.entrant order by e.gladiator_id) from entrants e),'[]'::jsonb),
    'recent',coalesce((select jsonb_agg(jsonb_build_object('slotIndex',h.slot_index,'gladiatorIds',jsonb_build_array(h.a,h.b)) order by h.slot_index,h.id)
      from history h where h.a in (select e.gladiator_id::text from entrants e) and h.b in (select e.gladiator_id::text from entrants e)),'[]'::jsonb),
    'tournament',jsonb_build_object(
      'rested',coalesce((select jsonb_agg(r.entrant order by r.gladiator_id) from requested r where r.resolved_kind='rest'),'[]'::jsonb),
      'candidates',coalesce((select jsonb_agg(jsonb_build_object('gladiatorId',r.gladiator_id,'choice',r.snapshot->'choice',
        'stamina',r.snapshot->'starting'->'stamina'->'current',
        'costs',jsonb_build_object('arena',r.snapshot->'costs'->'arena','tournament',r.snapshot->'costs'->'tournament'),
        'optIn',jsonb_build_array(jsonb_build_object('enabled',r.snapshot->'starting'->'tournamentOptIn','receivedAtMs',target*4800000-1)))
        order by r.gladiator_id) from requested r),'[]'::jsonb)))
$$;

-- Latest source: 35-balance.sql, line 1601.
create or replace function private.safe_battle_log(value jsonb) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; participants jsonb:='[]'::jsonb; events jsonb:='[]'::jsonb; p jsonb; e jsonb; k text; projected jsonb;
  ids text[]:='{}'::text[]; maxima numeric[]:='{}'::numeric[]; drinkers text[]:='{}'::text[]; drinker integer; v3 boolean;
begin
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

-- Latest source: 35-balance.sql, line 1692.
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
    'damage','healthBefore','healthAfter','sweep'];
  victory_keys constant text[]:=array['kind','sequence','elapsedMs','winnerSide','reason'];
  -- SQL34 B3: a health-potion drink's keys (sorted), each party unit's maximum, starting and final health, and the drinkers.
  potion_keys constant text[]:=array['belowPercent','drinkerId','elapsedMs','healthAfter','healthBefore','kind','sequence'];
  maxima numeric[]:='{}'::numeric[]; initials numeric[]:='{}'::numeric[]; finals numeric[]:='{}'::numeric[];
  drinkers text[]:='{}'::text[]; drinker integer; drinks integer:=0; v3 boolean;
begin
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
    hp_index:=hp_index+1;
    projected:=private.json_project(p,participant_keys||case when v3 then array['arenaHitBonus'] else '{}'::text[] end)||jsonb_build_object('attributes',private.json_project(p->'attributes',attribute_keys));
    participants:=participants||jsonb_build_array(projected);
  end loop;
  if party_count not between 1 and 6 or cardinality(ids)-party_count not between 1 and 6 then
    raise exception 'invalid party log' using errcode='22023';
  end if;

  for e in select * from jsonb_array_elements(value->'events') loop
    if e->'sequence' is distinct from to_jsonb(seq) or not private.safe_integer(e->'elapsedMs') then
      raise exception 'invalid party log' using errcode='22023';
    end if;
    elapsed:=(e->>'elapsedMs')::numeric;
    if elapsed<previous_ms or elapsed>duration then raise exception 'invalid party log' using errcode='22023'; end if;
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

-- Latest source: 35-balance.sql, line 2417.
create or replace function private.arena_settlement_failure(activity uuid) returns text language plpgsql stable security invoker set search_path='' as $$
declare a public.activities%rowtype; seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; o jsonb; live bigint;
begin
  select * into a from public.activities where id=activity;
  -- SQL35 section 4: a v3 evening's bouts, all simulated, then every rated bout against the live rating.
  if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.rules_version in ('v3','v4')) then
    if not exists(select 1 from private.arena_assignment_sides own_seat where own_seat.activity_id=activity) then return 'arena-unassigned'; end if;
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=activity order by own_bout.round,own_seat.battle_id loop
      select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
      if o is null or o->>'activityId' is distinct from a.id::text or o->>'gladiatorId' is distinct from a.gladiator_id::text then
        return 'arena-unsimulated';
      end if;
    end loop;
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=activity order by own_bout.round,own_seat.battle_id loop
      select * into x from private.arena_assignments where battle_id=seat.battle_id;
      continue when x.kind='bot';
      select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
      select r.rating into live from private.arena_ratings r where r.gladiator_id=a.gladiator_id and r.league=x.league and r.season_index=x.season_index;
      if live is null or live is distinct from (x.assignment->'sides'->(seat.side::integer)->>'rating')::bigint
        or live is distinct from (o->>'ratingBefore')::bigint then
        return 'rating-mismatch';
      end if;
    end loop;
    return null;
  end if;
  select * into seat from private.arena_assignment_sides where activity_id=activity;
  if not found then return 'arena-unassigned'; end if;
  select * into x from private.arena_assignments where battle_id=seat.battle_id;
  select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
  if o is null or o->>'activityId' is distinct from a.id::text or o->>'gladiatorId' is distinct from a.gladiator_id::text then
    return 'arena-unsimulated';
  end if;
  if x.kind='bot' then return null; end if;
  select r.rating into live from private.arena_ratings r where r.gladiator_id=a.gladiator_id and r.league=x.league and r.season_index=x.season_index;
  if live is null or live is distinct from (x.assignment->'sides'->(seat.side::integer)->>'rating')::bigint
    or live is distinct from (o->>'ratingBefore')::bigint then
    return 'rating-mismatch';
  end if;
  return null;
end $$;

-- Latest source: 35-balance.sql, line 2469.
create or replace function private.arena_rewards(activity uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; o jsonb;
  human boolean; won boolean; after bigint;
  rated private.arena_assignments%rowtype; before bigint; deltas bigint:=0; evening_renown bigint:=0; wins integer:=0; losses integer:=0;
  won_bouts integer:=0; bouts jsonb:='[]'::jsonb; results_ordinal integer;
begin
  select * into a from public.activities where id=activity;
  -- SQL35 section 4: a v3 evening.
  if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.rules_version in ('v3','v4')) then
    for seat in select own_seat.* from private.arena_assignment_sides own_seat
        join private.arena_assignments own_bout on own_bout.battle_id=own_seat.battle_id
        where own_seat.activity_id=a.id order by own_bout.round,own_seat.battle_id loop
      select * into x from private.arena_assignments where battle_id=seat.battle_id;
      select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
      if o is null or o->>'activityId' is distinct from a.id::text then raise exception 'missing arena outcome'; end if;
      won:=o->>'result'='victory';
      evening_renown:=evening_renown+(o->'rewards'->>'renown')::bigint;
      won_bouts:=won_bouts+case when won then 1 else 0 end;
      if x.kind<>'bot' then
        rated:=x;
        before:=(o->>'ratingBefore')::bigint;
        deltas:=deltas+(o->>'ratingDelta')::bigint;
        if x.kind='human' then
          wins:=wins+case when won then 1 else 0 end;
          losses:=losses+case when won then 0 else 1 end;
        end if;
      end if;
      bouts:=bouts||jsonb_build_array(jsonb_build_object('round',x.round,'kind',x.kind,'result',o->'result','renown',o->'rewards'->'renown',
        'ratingDelta',o->'ratingDelta'));
    end loop;
    if jsonb_array_length(bouts)=0 then raise exception 'missing arena outcome'; end if;
    if rated.battle_id is not null then
      after:=greatest(0,before+deltas);
      update private.arena_ratings set rating=after,human_wins=human_wins+wins,human_losses=human_losses+losses,
        evening_human_wins=evening_human_wins+wins,evening_human_losses=evening_human_losses+losses
        where gladiator_id=a.gladiator_id and league=rated.league and season_index=rated.season_index;
      if not found then raise exception 'missing arena rating'; end if;
      update public.gladiators set rating=after where id=a.gladiator_id and league=rated.league and rating is distinct from after;
    end if;
    update public.wallets set renown=renown+evening_renown where gladiator_id=a.gladiator_id;
    results_ordinal:=jsonb_array_length(bouts)+1;
    insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,results_ordinal,a.ends_at_ms,jsonb_build_object(
      'id',a.id::text||':'||results_ordinal,'kind','return','revealedAtMs',a.ends_at_ms,'startedAtMs',a.ends_at_ms,'endsAtMs',a.ends_at_ms,
      'label','Results credited'));
    return jsonb_build_object('rewards',jsonb_build_object('money',0,'renown',evening_renown,'xp',0,'attributePoints',0,'items','[]'::jsonb,'overflowMoney',0),
      'result',case when 2*won_bouts>jsonb_array_length(bouts) then 'victory' else 'defeat' end,'success',2*won_bouts>jsonb_array_length(bouts),
      'ratingDelta',case when rated.battle_id is null then 0 else after-before end,
      'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000
        then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000) else jsonb_build_object('state','expired') end,
      'bouts',bouts)
      -- Task 16 fix round 1: a rated evening keeps its frozen rating before it (the Arena card's "1015 → 1016").
      ||case when rated.battle_id is null then '{}'::jsonb else jsonb_build_object('ratingBefore',before) end;
  end if;
  select * into seat from private.arena_assignment_sides where activity_id=activity;
  select * into x from private.arena_assignments where battle_id=seat.battle_id;
  select r.outcomes->(seat.side::integer) into o from private.arena_results r where r.battle_id=seat.battle_id;
  if o is null or o->>'activityId' is distinct from a.id::text then raise exception 'missing arena outcome'; end if;
  human:=x.kind='human';
  won:=o->>'result'='victory';
  after:=(o->>'ratingAfter')::bigint;
  if x.kind<>'bot' then
    update private.arena_ratings set rating=after,
      human_wins=human_wins+case when human and won then 1 else 0 end,
      human_losses=human_losses+case when human and not won then 1 else 0 end
      where gladiator_id=a.gladiator_id and league=x.league and season_index=x.season_index;
    if not found then raise exception 'missing arena rating'; end if;
    update public.gladiators set rating=after where id=a.gladiator_id and league=x.league and rating is distinct from after;
  end if;
  update public.wallets set renown=renown+(o->'rewards'->>'renown')::bigint where gladiator_id=a.gladiator_id;
  insert into public.activity_stages(activity_id,ordinal,reveal_at_ms,stage) values(a.id,2,a.ends_at_ms,jsonb_build_object(
    'id',a.id::text||':2','kind','return','revealedAtMs',a.ends_at_ms,'startedAtMs',a.ends_at_ms,'endsAtMs',a.ends_at_ms,
    'label','Results credited'));
  return jsonb_build_object('rewards',o->'rewards','result',o->'result','success',o->'success','ratingDelta',o->'ratingDelta',
    'replayExpiry',case when private.planning_now_ms()<a.ends_at_ms+604800000
      then jsonb_build_object('state','available','expiresAtMs',a.ends_at_ms+604800000) else jsonb_build_object('state','expired') end)
    ||case when x.kind='bot' then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end;
end $$;

-- Latest source: 35-balance.sql, line 2924.
create or replace function private.close_season(season bigint,now_ms bigint) returns integer
language plpgsql security invoker set search_path='' as $$
declare s public.seasons%rowtype; rules jsonb:=private.season_rules(); minimum bigint; award record; prize jsonb;
  balance public.wallets%rowtype; credit_money bigint; credit_renown bigint; receipt uuid; awarded integer:=0;
  demoted record; lifted record; placed_league text; lower_league text;
begin
  if season is null or now_ms is null then raise exception 'invalid season close'; end if;
  select * into s from public.seasons where season_index=season for update;
  if not found then raise exception 'unknown season'; end if;
  if s.closed_at_ms is not null then return 0; end if;
  minimum:=(rules->>'minimumHumanBouts')::bigint;
  -- Every rating row of the season, ranked and flagged, with the character's name at close.
  insert into public.season_standings(season_index,league,rank,gladiator_id,name,rating,human_wins,human_losses,promoted,inactive,
      reward_eligible,award_place)
    with rated as (
      select r.league,private.league_rank(r.league) as league_order,r.gladiator_id,g.name,r.rating,r.human_wins,r.human_losses,
        r.human_wins+r.human_losses>=minimum as qualifies
      from private.arena_ratings r join public.gladiators g on g.id=r.gladiator_id where r.season_index=season
    ), flagged as (
      -- One pass per character (window aggregates): promoted when its highest league this season is above this row's, and
      -- eligible when this row qualifies and is its highest qualifying league.
      select x.*,
        max(x.league_order) over character_rows>x.league_order as promoted,
        x.qualifies and x.league_order=max(case when x.qualifies then x.league_order end) over character_rows as eligible
      from rated x window character_rows as (partition by x.gladiator_id)
    ), ranked as (
      select f.*,
        row_number() over (partition by f.league order by f.rating desc,f.human_wins desc,f.human_losses,f.gladiator_id) as standing,
        row_number() over (partition by f.league,f.eligible order by f.rating desc,f.human_wins desc,f.human_losses,f.gladiator_id) as eligible_rank
      from flagged f
    )
    select season,k.league,k.standing,k.gladiator_id,k.name,k.rating,k.human_wins,k.human_losses,k.promoted,
      k.human_wins+k.human_losses=0,k.eligible,case when k.eligible and k.eligible_rank<=3 then k.eligible_rank end
    from ranked k;
  -- Pay each award once, in gladiator_id order, under its account lock and wallet row; credit up to the wallet maximum.
  for award in select x.gladiator_id,x.league,x.award_place as place,g.owner_id from public.season_standings x
    join public.gladiators g on g.id=x.gladiator_id
    where x.season_index=season and x.award_place is not null order by x.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(award.owner_id::text,0));
    select * into balance from public.wallets where gladiator_id=award.gladiator_id for update;
    if not found then raise exception 'missing wallet'; end if;
    prize:=private.season_prizes(s.rules_version,award.league)->(award.place-1);
    if prize is null then raise exception 'unknown season prizes'; end if;
    credit_money:=least((prize->>'money')::bigint,9007199254740991-balance.money);
    credit_renown:=least((prize->>'renown')::bigint,9007199254740991-balance.renown);
    receipt:=gen_random_uuid();
    insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
      values(award.owner_id,gen_random_uuid(),receipt,award.gladiator_id,
        jsonb_build_object('kind','season-award','seasonIndex',season,'league',award.league,'place',award.place),
        extensions.digest('season:'||season||':'||award.gladiator_id,'sha256'),
        jsonb_build_object('seasonIndex',season,'league',award.league,'place',award.place,'money',credit_money,'renown',credit_renown,
          'title',prize->'title','badge',prize->'badge'));
    update public.wallets set money=money+credit_money,renown=renown+credit_renown where gladiator_id=award.gladiator_id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(award.gladiator_id,receipt,credit_money,credit_renown,'season');
    insert into private.season_awards(season_index,gladiator_id,league,place,money,renown,title,badge,receipt_id,awarded_at_ms)
      values(season,award.gladiator_id,award.league,award.place,credit_money,credit_renown,prize->>'title',prize->>'badge',receipt,now_ms);
    awarded:=awarded+1;
  end loop;
  -- SQL35 section 5: a season opened under v3 demotes after its awards, in this transaction (plan decision D6; the domain's
  -- league-demotion.ts seasonDemotions with RULES_V3.leagueDemotion). A record is a human gladiator's rating row of this season in its
  -- current league: its regular-Arena human bouts (the evening counters, never a tournament's) and wins, and its promotion season. In
  -- each league above Bronze with at least 20 active members (a bout) and at least 10 eligible ones (60 bouts, not promoted in this
  -- season or the one before), a member drops one league when at most floor(eligible / 10) eligible peers, itself included, have a
  -- win rate at or below its own (cross-multiplied counts: a tie at the quota stays, a strictly lower rate can drop).
  if s.rules_version in ('v3','v4') then
    for demoted in
      with members as (
        select g.id as gladiator_id,g.owner_id,g.league,r.evening_human_wins as wins,r.evening_human_wins+r.evening_human_losses as bouts,
          st.promoted_season
        from public.gladiators g join private.arena_ratings r on r.gladiator_id=g.id and r.league=g.league and r.season_index=season
        left join private.league_state st on st.gladiator_id=g.id
        where g.league<>'bronze' and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
      ), active_leagues as (
        select m.league from members m where m.bouts>0 group by m.league having count(*)>=20
      ), eligible as (
        select m.* from members m join active_leagues l on l.league=m.league
        where m.bouts>=60 and (m.promoted_season is null or season>m.promoted_season+1)
      ), pools as (
        select e.league,count(*)/10 as quota from eligible e group by e.league having count(*)>=10
      )
      select e.gladiator_id,e.owner_id,e.league,e.wins,e.bouts from eligible e join pools p on p.league=e.league
      where (select count(*) from eligible o where o.league=e.league and o.wins::numeric*e.bouts<=e.wins::numeric*o.bouts)<=p.quota
      order by e.gladiator_id
    loop
      perform pg_advisory_xact_lock(hashtextextended(demoted.owner_id::text,0));
      select g.league into placed_league from public.gladiators g where g.id=demoted.gladiator_id for update;
      if placed_league is distinct from demoted.league then raise exception 'league changed during season close'; end if;
      lower_league:=(array['bronze','silver','gold','platinum','diamond','champion'])[private.league_rank(demoted.league)-1];
      insert into private.league_demotions(gladiator_id,season_index,from_league,to_league)
        values(demoted.gladiator_id,season,demoted.league,lower_league);
      -- SQL35 section 7 (Task 16 fix round 1): the public mark beside the archive, and the owner's notice with the counts the rule read.
      insert into public.season_demotions(season_index,league,gladiator_id,to_league) values(season,demoted.league,demoted.gladiator_id,lower_league);
      insert into public.league_demotion_notices(gladiator_id,season_index,from_league,to_league,wins,bouts,demoted_at_ms)
        values(demoted.gladiator_id,season,demoted.league,lower_league,demoted.wins,demoted.bouts,now_ms);
      update public.gladiators set league=lower_league where id=demoted.gladiator_id;
      insert into private.league_state(gladiator_id,capped_league,demoted_season) values(demoted.gladiator_id,lower_league,season)
        on conflict (gladiator_id) do update set capped_league=excluded.capped_league,demoted_season=excluded.demoted_season;
      update private.league_demotions set applied_at_ms=now_ms where gladiator_id=demoted.gladiator_id and season_index=season;
    end loop;
    -- Then each cap its gladiator earned back (the domain's repromotionAllowed): demoted in an earlier season, still in its capped
    -- league, 60 regular-Arena human bouts there this season, at least half of them won (RULES_V3.leagueDemotion.returnWinRate), and
    -- its index league (private.index_league_v3, from its stored level, earned points and historical gear) above the cap. The
    -- league itself rises at the gladiator's next boundary (private.boundary_recompute_leagues).
    -- Section 6 (controller ruling on Task 14's review, Minor 4): a lift raises the cap ONE league (the proposal's "the next
    -- threshold"), never two at once: the cap moves to the league above it, so the next boundary places the gladiator there, and a
    -- further league needs another earned lift; the cap goes (null) when that league is its index league, which no cap then holds.
    for lifted in
      select st.gladiator_id,g.owner_id,st.capped_league,case when s.rules_version='v4'
    then private.pve30_index_league(g.level,g.earned_points,g.peak_strength)
    else private.index_league_v3(g.level,g.earned_points,g.peak_strength) end as index_league
      from private.league_state st join public.gladiators g on g.id=st.gladiator_id
        join private.arena_ratings r on r.gladiator_id=st.gladiator_id and r.league=st.capped_league and r.season_index=season
      where st.capped_league is not null and st.demoted_season<season and g.league=st.capped_league
        and r.evening_human_wins+r.evening_human_losses>=60 and 2*r.evening_human_wins>=r.evening_human_wins+r.evening_human_losses
        and private.league_rank(case when s.rules_version='v4'
    then private.pve30_index_league(g.level,g.earned_points,g.peak_strength)
    else private.index_league_v3(g.level,g.earned_points,g.peak_strength) end)>private.league_rank(st.capped_league)
      order by st.gladiator_id
    loop
      perform pg_advisory_xact_lock(hashtextextended(lifted.owner_id::text,0));
      update private.league_state set capped_league=case when private.league_rank(lifted.index_league)>private.league_rank(lifted.capped_league)+1
        then (array['bronze','silver','gold','platinum','diamond','champion'])[private.league_rank(lifted.capped_league)+1] end
        where gladiator_id=lifted.gladiator_id;
    end loop;
  end if;
  update public.seasons set closed_at_ms=now_ms where season_index=season;
  return awarded;
end $$;

-- Latest source: 41-skins.sql, line 148.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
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
        when 'rest' then case when a.fallback then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'deep' then 'The Deep' when 'arena' then 'Arena' else 'Tournament' end)
      ||case when a.requested->>'kind'='deep' and a.resolved_kind='rest' and a.fallback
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
    then '{"rulesVersion":"v4"}'::jsonb else '{}'::jsonb end as state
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

-- END SQL42 RESTATEMENTS
notify pgrst,'reload schema';
commit;
