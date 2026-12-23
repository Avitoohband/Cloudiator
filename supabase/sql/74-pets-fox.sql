-- Cloudiator 2.0.7, SQL74 (M64): pets. Section A: each pet's own name, lines and coat, the pet that stays in camp, the pet each trip
-- took, and the six pets in every look rule. Sections B (the cats, the owl and the coats in the shop) and C (pet reports and the fox)
-- follow in Tasks 4 and 5 of the plan.
-- Reapplicable source. Committed M01-M63 are immutable; deploy only the separately generated migration M64.
--
-- Decisions. Design: docs/superpowers/specs/2026-12-22-2-0-7-pets-design.md (Avi, 22 Dec 2026); plan
-- docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 3, with the controller's rulings of 22 Dec: six pets everywhere (camp-dog,
-- ember-hound, christmas-deer, winged-cat, tabby-cat, owl), one list of them in the database (private.pet_coats) where a function is
-- restated anyway; a cat, the owl and a coat are owned only through an active entitlement for their sku (their products come in
-- section B); the name and line rules equal supabase/functions/_shared/domain/pets.ts exactly; visitors and players read the words and
-- the trips, and no client writes them.
--
-- What (section A).
-- A1. private.pet_coats(): the six pets and each one's five coats, the one list every restated function reads.
-- A2. private.valid_pet_lines(lines): at most three lines, each 1 to 60 characters (code points, char_length), already trimmed as
--     JavaScript's String.prototype.trim trims (no leading or trailing space, tab, line break, U+00A0, U+FEFF or other Unicode space),
--     with no control character (Cc), line or paragraph separator, or text-direction mark, embedding, override or isolate (U+200E,
--     U+200F, U+202A-U+202E, U+2066-U+2069). U+061C, the Arabic letter mark, stays allowed. A lone surrogate or NUL never reaches it:
--     PostgreSQL refuses either as JSON text.
-- A3. public.gladiators: the six pets in gladiators_look_pet_check, and look_pet_stays (leave the pet in camp on a trip; false).
-- A4. public.pet_words: one row per gladiator and pet, its name (3 to 20 of A-Z, a-z, 0-9, space, _ and -, already trimmed; null for
--     none), lines (a JSON array, A2) and coat (one of that pet's five; null for its own colors), written by set-pet only. Read by
--     visitors and players (player_read), never written by a client.
-- A5. public.trip_pets: one row per published expedition, Deep, dungeon or raid whose gladiator wore an owned pet then: the pet, its
--     owned coat, and whether it went along (not look_pet_stays). Written once by private.record_trip_pet when the trip turns
--     published (only private.boundary_start publishes, as service_role), before the boundary's deferred projection runs; never
--     changed (guard_frozen); deleted with its trip's replay when the retention job expires it (private.drop_trip_pet) or with the
--     trip at 90 days (on delete cascade). Read by visitors and players, never written by a client.
-- A6. public.set_pet(actor_id, operation_id, input): the command set-pet, {kind, operationId, pet, name, lines, coat, stays}. Refusals:
--     invalid (the shape, an unknown pet, a coat of another pet, a name or line rule), not-found (no gladiator), not-owned (the pet or
--     the coat), daily-limit (no free change left), conflict (another request under the operation). A save that changes nothing writes
--     nothing; a change is one free change and one receipt, as set-looks.
-- A7. Replay block (re-committed by tests/db/economy.test.ts reapplyEconomy()): private.project_character (the public look: the six
--     pets, petCoat, petInCamp), public.set_looks (the six pets; a cat or the owl the account does not own is invalid, as any unowned
--     pet), public.owner_state (petStays, pets, and the cats, the owl and the coats among the owned looks) and, last,
--     private.receipted_command_kinds (set-pet counts toward the daily action cap).
-- A8. The deferred projection trigger on public.pet_words, so a coat chosen at home republishes the look.
--
-- The public actor gains only two keys, both absent unless set: petCoat (an owned coat shown) and petInCamp (true while the shown
-- trip's row says the pet stayed). Absent reads as the pet's own colors and "not in camp" (contracts/reads.ts PaidLooks), so a 2.0.6
-- client ignores them and a world snapshot grows only where a pet wears a coat or stays home. Names and lines are read from
-- public.pet_words, never from the actor.
--
-- Release order: this database change first, then the Edge (game-command) that sends set-pet, then the client. The 2.0.6 client keeps
-- working: its look readers ignore unknown keys, and set_looks still answers its pets as before.
-- Relies on: 01-identity.sql (gladiators, operation_receipts), 02-build-schedule.sql (private.planning_now_ms), 03-activities-jobs.sql
-- (public.activities), 14/15/24 (private.cleanup_history, the replay flip), 32-security-fixes.sql (private.charge_free_change),
-- 40-season-pass.sql (private.owns_payment_look), 70-weapon-skins-dyes.sql (project_character, set_looks, owner_state: the latest
-- sources) and 72-gifts.sql (receipted_command_kinds: the latest source), each restated in the replay block.
-- New tables: classed in tests/performance/capacity-model.ts; emptied by tests/fixtures/db.ts resetIdentity(); the replay block joins
-- tests/db/economy.test.ts reapplyEconomy() and closes its chain last.
-- Locks: ADD COLUMN on public.gladiators takes ACCESS EXCLUSIVE briefly (a constant default, no rewrite); the restated
-- gladiators_look_pet_check reads every row once. The two triggers on public.activities take SHARE ROW EXCLUSIVE briefly. set-pet takes
-- the account's advisory lock, then its gladiator (for no key update), and reads the clock after both.

begin;

-- A1. The six pets and their coats: the one list the restated functions read (CHECKs and the owner read, which a signed-in player
-- runs and so cannot call a private function, name them literally).
create or replace function private.pet_coats() returns jsonb
language sql immutable security invoker set search_path='' as $$
  select '{"camp-dog":["pearl","ink","honey","lagoon","amethyst"],"ember-hound":["glacier","moss","plum","ink","maple"],"christmas-deer":["pearl","pine","chestnut","azure","amethyst"],"winged-cat":["silver","ink","sorrel","rose","amethyst"],"tabby-cat":["silver","ink","sorrel","rose","amethyst"],"owl":["snowy","night","barn","rose","amethyst"]}'::jsonb
$$;
revoke all on function private.pet_coats() from public,anon,authenticated,service_role;
grant execute on function private.pet_coats() to service_role;

-- A2. The line rule (equal to petLineOf in supabase/functions/_shared/domain/pets.ts, on text the client has already trimmed). The
-- case guards jsonb_array_length and jsonb_array_elements, which raise on anything but an array.
create or replace function private.valid_pet_lines(lines jsonb) returns boolean
language sql immutable security invoker set search_path='' as $$
  select case when jsonb_typeof(lines) is distinct from 'array' then false else jsonb_array_length(lines)<=3 and not exists(
    select 1 from jsonb_array_elements(lines) as l(line) where jsonb_typeof(l.line)<>'string'
      or char_length(l.line#>>'{}') not between 1 and 60
      or (l.line#>>'{}') collate "C" ~ '[\u0001-\u001f\u007f-\u009f\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]'
      or (l.line#>>'{}') collate "C" ~ '^[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]|[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]$') end
$$;
revoke all on function private.valid_pet_lines(jsonb) from public,anon,authenticated,service_role;
grant execute on function private.valid_pet_lines(jsonb) to service_role;

-- A3. The six pets on the gladiator (latest source 56-christmas-deer.sql), and the choice to leave the pet in camp.
alter table public.gladiators drop constraint if exists gladiators_look_pet_check,
  add constraint gladiators_look_pet_check check (look_pet in ('camp-dog','ember-hound','christmas-deer','winged-cat','tabby-cat','owl'));
alter table public.gladiators add column if not exists look_pet_stays boolean not null default false;

-- A4. Each pet's own words and coat.
create table if not exists public.pet_words (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  pet text not null,
  name text,
  lines jsonb not null default '[]'::jsonb,
  coat text,
  updated_at_ms bigint not null,
  primary key (gladiator_id, pet)
);
alter table public.pet_words drop constraint if exists pet_words_pet_check,
  add constraint pet_words_pet_check check (pet in ('camp-dog','ember-hound','christmas-deer','winged-cat','tabby-cat','owl'));
alter table public.pet_words drop constraint if exists pet_words_name_check,
  add constraint pet_words_name_check check (name is null or name collate "C" ~ '^[A-Za-z0-9_-][A-Za-z0-9 _-]{1,18}[A-Za-z0-9_-]$');
alter table public.pet_words drop constraint if exists pet_words_lines_check,
  add constraint pet_words_lines_check check (private.valid_pet_lines(lines));
alter table public.pet_words drop constraint if exists pet_words_coat_check,
  add constraint pet_words_coat_check check (coat is null or pet||':'||coat in (
    'camp-dog:pearl','camp-dog:ink','camp-dog:honey','camp-dog:lagoon','camp-dog:amethyst',
    'ember-hound:glacier','ember-hound:moss','ember-hound:plum','ember-hound:ink','ember-hound:maple',
    'christmas-deer:pearl','christmas-deer:pine','christmas-deer:chestnut','christmas-deer:azure','christmas-deer:amethyst',
    'winged-cat:silver','winged-cat:ink','winged-cat:sorrel','winged-cat:rose','winged-cat:amethyst',
    'tabby-cat:silver','tabby-cat:ink','tabby-cat:sorrel','tabby-cat:rose','tabby-cat:amethyst',
    'owl:snowy','owl:night','owl:barn','owl:rose','owl:amethyst'));
alter table public.pet_words drop constraint if exists pet_words_updated_at_ms_check,
  add constraint pet_words_updated_at_ms_check check (updated_at_ms>=0);
alter table public.pet_words enable row level security;
revoke all on public.pet_words from public,anon,authenticated,service_role;
grant select on public.pet_words to anon,authenticated;
grant select,insert,update on public.pet_words to service_role;
drop policy if exists player_read on public.pet_words;
create policy player_read on public.pet_words for select to anon,authenticated using (true);

-- A5. The pet each trip took or left in camp.
create table if not exists public.trip_pets (
  activity_id uuid primary key references public.activities(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id),
  pet text not null,
  coat text,
  along boolean not null
);
create index if not exists trip_pets_gladiator on public.trip_pets(gladiator_id);
alter table public.trip_pets drop constraint if exists trip_pets_pet_check,
  add constraint trip_pets_pet_check check (pet in ('camp-dog','ember-hound','christmas-deer','winged-cat','tabby-cat','owl'));
alter table public.trip_pets drop constraint if exists trip_pets_coat_check,
  add constraint trip_pets_coat_check check (coat is null or pet||':'||coat in (
    'camp-dog:pearl','camp-dog:ink','camp-dog:honey','camp-dog:lagoon','camp-dog:amethyst',
    'ember-hound:glacier','ember-hound:moss','ember-hound:plum','ember-hound:ink','ember-hound:maple',
    'christmas-deer:pearl','christmas-deer:pine','christmas-deer:chestnut','christmas-deer:azure','christmas-deer:amethyst',
    'winged-cat:silver','winged-cat:ink','winged-cat:sorrel','winged-cat:rose','winged-cat:amethyst',
    'tabby-cat:silver','tabby-cat:ink','tabby-cat:sorrel','tabby-cat:rose','tabby-cat:amethyst',
    'owl:snowy','owl:night','owl:barn','owl:rose','owl:amethyst'));
alter table public.trip_pets enable row level security;
revoke all on public.trip_pets from public,anon,authenticated,service_role;
grant select on public.trip_pets to anon,authenticated;
grant select,insert on public.trip_pets to service_role;
drop policy if exists player_read on public.trip_pets;
create policy player_read on public.trip_pets for select to anon,authenticated using (true);
drop trigger if exists guard_frozen on public.trip_pets;
create trigger guard_frozen before update on public.trip_pets for each row execute function private.guard_frozen();

-- Written when the trip turns published: the worn pet if the account owns it, its coat if owned too, and whether it goes along. It
-- runs as the publisher (service_role in private.boundary_start) before the boundary's deferred projection (at commit) reads it.
create or replace function private.record_trip_pet() returns trigger
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; worn_coat text;
begin
  select * into g from public.gladiators where id=new.gladiator_id;
  if not found or g.look_pet is null or not private.pet_coats() ? g.look_pet
    or not private.owns_payment_look(g.owner_id,g.look_pet) then
    return null;
  end if;
  select w.coat into worn_coat from public.pet_words w where w.gladiator_id=g.id and w.pet=g.look_pet;
  if worn_coat is not null and not private.owns_payment_look(g.owner_id,'coat:'||g.look_pet||':'||worn_coat) then
    worn_coat:=null;
  end if;
  insert into public.trip_pets(activity_id,gladiator_id,pet,coat,along) values(new.id,g.id,g.look_pet,worn_coat,not g.look_pet_stays)
    on conflict (activity_id) do nothing;
  return null;
end $$;
revoke all on function private.record_trip_pet() from public,anon,authenticated,service_role;
drop trigger if exists record_trip_pet on public.activities;
create trigger record_trip_pet after update of published_at_ms on public.activities for each row
  when (old.published_at_ms is null and new.published_at_ms is not null and new.resolved_kind in ('expedition','deep','dungeon','raid'))
  execute function private.record_trip_pet();

-- Removed with its trip's replay: the retention job (private.cleanup_history, as postgres) flips an expired replay to 'expired'.
create or replace function private.drop_trip_pet() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  delete from public.trip_pets t where t.activity_id=new.id;
  return null;
end $$;
revoke all on function private.drop_trip_pet() from public,anon,authenticated,service_role;
drop trigger if exists drop_trip_pet on public.activities;
create trigger drop_trip_pet after update of summary on public.activities for each row
  when (old.summary->'replayExpiry'->>'state'='available' and new.summary->'replayExpiry'->>'state'='expired'
    and new.resolved_kind in ('expedition','deep','dungeon','raid'))
  execute function private.drop_trip_pet();

-- A6. set-pet: the words, the coat and the choice for one owned pet. Order as public.set_looks: the receipt replay, the shape, the
-- gladiator, ownership, then "unchanged?", then one free change and one receipt.
create or replace function public.set_pet(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; stored public.pet_words%rowtype;
  chosen_pet text; chosen_coat text; chosen_stays boolean; reply jsonb; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_pet.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c-array['kind','operationId','pet','name','lines','coat','stays'] <> '{}'::jsonb
    or not (c ?& array['kind','operationId','pet','name','lines','coat','stays'])
    or c->>'kind' is distinct from 'set-pet' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'pet') <> 'string' or not private.pet_coats() ? (c->>'pet')
    or jsonb_typeof(c->'name') not in ('null','string')
    or (jsonb_typeof(c->'name')='string' and (c->>'name') collate "C" !~ '^[A-Za-z0-9_-][A-Za-z0-9 _-]{1,18}[A-Za-z0-9_-]$')
    or not private.valid_pet_lines(c->'lines')
    or jsonb_typeof(c->'coat') not in ('null','string')
    or (jsonb_typeof(c->'coat')='string' and not (private.pet_coats()->(c->>'pet')) ? (c->>'coat'))
    or jsonb_typeof(c->'stays') <> 'boolean' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  chosen_pet:=c->>'pet'; chosen_coat:=c->>'coat'; chosen_stays:=(c->'stays')::boolean;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if not private.owns_payment_look(actor_id,chosen_pet)
    or (chosen_coat is not null and not private.owns_payment_look(actor_id,'coat:'||chosen_pet||':'||chosen_coat)) then
    return jsonb_build_object('ok',false,'code','not-owned');
  end if;
  reply:=jsonb_build_object('pet',chosen_pet,'name',c->'name','lines',c->'lines','coat',c->'coat','stays',c->'stays');
  -- No row yet reads as no name, no lines and the pet's own colors.
  select * into stored from public.pet_words w where w.gladiator_id=g.id and w.pet=chosen_pet;
  if (stored.name,coalesce(stored.lines,'[]'::jsonb),stored.coat,g.look_pet_stays)
      is not distinct from (c->>'name',c->'lines',chosen_coat,chosen_stays) then
    return jsonb_build_object('ok',true,'value',reply);
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  if (stored.name,coalesce(stored.lines,'[]'::jsonb),stored.coat) is distinct from (c->>'name',c->'lines',chosen_coat) then
    insert into public.pet_words(gladiator_id,pet,name,lines,coat,updated_at_ms)
      values(g.id,chosen_pet,c->>'name',c->'lines',chosen_coat,private.planning_now_ms())
      on conflict (gladiator_id,pet) do update set name=excluded.name,lines=excluded.lines,coat=excluded.coat,
        updated_at_ms=excluded.updated_at_ms;
  end if;
  if g.look_pet_stays is distinct from chosen_stays then
    update public.gladiators set look_pet_stays=chosen_stays where id=g.id;
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',reply);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_pet(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_pet(uuid,uuid,jsonb) to service_role;

-- BEGIN SQL74 RESTATEMENTS
-- Latest source: 70-weapon-skins-dyes.sql (private.project_character). The public look's pet is one of the six (private.pet_coats)
-- that the account owns; during a shown trip it is the pet as the trip started (its public.trip_pets row), so changing the pet, its
-- coat or the choice mid-trip changes nothing until the next activity. petCoat: the owned coat it wears (absent for its own colors).
-- petInCamp: true while the shown trip's row says the pet stayed (absent otherwise). ACL as 41-skins.sql states it.
create or replace function private.project_character(gid uuid) returns void
language plpgsql security invoker set search_path='' as $$
declare g public.gladiators%rowtype; b jsonb; a public.activities%rowtype; actor jsonb; silhouettes jsonb; awarded_prestige jsonb;
  resting boolean; idle boolean; card jsonb; registered_bot boolean; off_duty boolean:=false; returns_at bigint; bot_dungeon text;
  dye_now bigint; trip public.trip_pets%rowtype; shown_pet text; shown_coat text;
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
  -- 2.0.4: a worn dye shows while its color runs.
  dye_now:=private.planning_now_ms();
  -- 2.0.7: during a shown trip, the pet and coat as the trip started (its public.trip_pets row, written when it was published);
  -- otherwise the worn pet and its coat (public.pet_words). Either shows only while the account owns it (private.pet_coats is the
  -- one list of the six pets). A pet left in camp (along false) is drawn there while its owner is away.
  if not idle and a.id is not null and a.resolved_kind in ('expedition','deep','dungeon','raid') then
    select * into trip from public.trip_pets t where t.activity_id=a.id;
  end if;
  shown_pet:=case when trip.activity_id is not null then trip.pet else g.look_pet end;
  if shown_pet is not null and not (private.pet_coats() ? shown_pet and private.owns_payment_look(g.owner_id,shown_pet)) then
    shown_pet:=null;
  end if;
  shown_coat:=case when shown_pet is null then null when trip.activity_id is not null then trip.coat
    else (select w.coat from public.pet_words w where w.gladiator_id=gid and w.pet=shown_pet) end;
  if shown_coat is not null and not private.owns_payment_look(g.owner_id,'coat:'||shown_pet||':'||shown_coat) then
    shown_coat:=null;
  end if;
  -- M24: the chosen look, null for the legacy look. M28: the worn title, null for none.
  actor:=jsonb_build_object('gladiatorId',g.id,'name',g.name,'classId',b->'classId','equipmentSilhouettes',silhouettes,'appearance',g.appearance,
    'looks',jsonb_build_object(
      'banner',case
        when (g.look_banner is null or g.look_banner='arena') and exists(
          select 1 from public.owned_cosmetics c where c.gladiator_id=gid and c.catalog_id='banner') then 'arena'
        when g.look_banner in ('supporter','oak-banner','pine-banner','ember-banner') and private.owns_payment_look(g.owner_id,
          case g.look_banner when 'supporter' then 'supporter-banner' else g.look_banner end) then g.look_banner end,
      'pet',shown_pet,
      'skin',case when g.look_skin is not null and private.owns_payment_look(g.owner_id,'skin:'||g.look_skin) then g.look_skin end,
      'weaponSkin',case when g.look_weapon_skin is not null
        and private.owns_payment_look(g.owner_id,'weapon-skin:'||g.look_weapon_skin) then g.look_weapon_skin end,
      'showWeapon',g.look_show_weapon,'showShield',g.look_show_shield)
      ||coalesce((select jsonb_build_object('armorDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
        where d.owner_id=g.owner_id and d.color=g.look_armor_dye and d.ends_at_ms>dye_now),'{}'::jsonb)
      ||coalesce((select jsonb_build_object('weaponDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
        where d.owner_id=g.owner_id and d.color=g.look_weapon_dye and d.ends_at_ms>dye_now),'{}'::jsonb)
      ||case when shown_coat is not null then jsonb_build_object('petCoat',shown_coat) else '{}'::jsonb end
      ||case when shown_pet is not null and trip.along is false then '{"petInCamp":true}'::jsonb else '{}'::jsonb end,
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
revoke all on function private.project_character(uuid) from public,anon,authenticated,service_role;
grant execute on function private.project_character(uuid) to service_role;

-- Latest source: 70-weapon-skins-dyes.sql (public.set_looks). The pet is one of the six (private.pet_coats); a cat or the owl the
-- account does not own is invalid, as every unowned pet is. Nothing else changes. ACL as 41-skins.sql states it.
create or replace function public.set_looks(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  banner text; pet text; skin text; weapon_skin text; armor_dye text; weapon_dye text; show_weapon boolean; show_shield boolean;
  stored_armor_dye text; stored_weapon_dye text; now_ms bigint; looks jsonb; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or input-'command' <> '{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=set_looks.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c-array['banner','pet','skin','weaponSkin','armorDye','weaponDye','showWeapon','showShield','kind','operationId'] <> '{}'::jsonb
    or not (c ?| array['banner','pet','skin','weaponSkin','armorDye','weaponDye','showWeapon','showShield'])
    or c->>'kind' is distinct from 'set-looks' or c->>'operationId' is distinct from operation_id::text
    or (c ? 'banner' and (jsonb_typeof(c->'banner') <> 'string'
      or c->>'banner' not in ('none','arena','supporter','oak-banner','pine-banner','ember-banner')))
    or (c ? 'pet' and (jsonb_typeof(c->'pet') <> 'string' or (c->>'pet'<>'none' and not private.pet_coats() ? (c->>'pet'))))
    or (c ? 'skin' and (jsonb_typeof(c->'skin') not in ('null','string')
      or c->>'skin' not in ('ashroad-ronin','threadstep-ninja','bellgrove-guardian','copper-lantern','saturnalia-reveler',
        'frostbell-legionary','yule-night-watch')))
    or (c ? 'weaponSkin' and (jsonb_typeof(c->'weaponSkin') not in ('null','string')
      or c->>'weaponSkin' not in ('firebird-sword','firebird-axe','firebird-spear','firebird-bow','frostglass-sword','frostglass-axe',
        'frostglass-spear','frostglass-bow','wildthorn-sword','wildthorn-axe','wildthorn-spear','wildthorn-bow')))
    or (c ? 'armorDye' and (jsonb_typeof(c->'armorDye') not in ('null','string')
      or c->>'armorDye' not in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald')))
    or (c ? 'weaponDye' and (jsonb_typeof(c->'weaponDye') not in ('null','string')
      or c->>'weaponDye' not in ('bronze','silver','white','black','blue','platinum','gold','crimson','jade','violet','emerald')))
    or (c ? 'showWeapon' and jsonb_typeof(c->'showWeapon') <> 'boolean')
    or (c ? 'showShield' and jsonb_typeof(c->'showShield') <> 'boolean') then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for no key update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  -- A stored dye counts only while its color runs.
  stored_armor_dye:=case when exists(select 1 from public.dye_colors d where d.owner_id=actor_id and d.color=g.look_armor_dye
    and d.ends_at_ms>now_ms) then g.look_armor_dye end;
  stored_weapon_dye:=case when exists(select 1 from public.dye_colors d where d.owner_id=actor_id and d.color=g.look_weapon_dye
    and d.ends_at_ms>now_ms) then g.look_weapon_dye end;
  banner:=case when c ? 'banner' then c->>'banner' else g.look_banner end;
  pet:=case when c ? 'pet' then nullif(c->>'pet','none') else g.look_pet end;
  skin:=case when c ? 'skin' then c->>'skin' else g.look_skin end;
  weapon_skin:=case when c ? 'weaponSkin' then c->>'weaponSkin' else g.look_weapon_skin end;
  armor_dye:=case when c ? 'armorDye' then c->>'armorDye' else stored_armor_dye end;
  weapon_dye:=case when c ? 'weaponDye' then c->>'weaponDye' else stored_weapon_dye end;
  show_weapon:=case when c ? 'showWeapon' then (c->'showWeapon')::boolean else g.look_show_weapon end;
  show_shield:=case when c ? 'showShield' then (c->'showShield')::boolean else g.look_show_shield end;
  if (c ? 'banner' and banner='arena' and not exists(select 1 from public.owned_cosmetics o where o.gladiator_id=g.id and o.catalog_id='banner'))
    or (c ? 'banner' and banner not in ('none','arena')
      and not private.owns_payment_look(actor_id,case banner when 'supporter' then 'supporter-banner' else banner end))
    or (c ? 'pet' and pet is not null and not private.owns_payment_look(actor_id,pet)) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if c ? 'skin' and skin is not null and not private.owns_payment_look(actor_id,'skin:'||skin) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  if c ? 'weaponSkin' and weapon_skin is not null and not private.owns_payment_look(actor_id,'weapon-skin:'||weapon_skin) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  if (c ? 'armorDye' and armor_dye is not null and not exists(select 1 from public.dye_colors d where d.owner_id=actor_id
      and d.color=armor_dye and d.ends_at_ms>now_ms))
    or (c ? 'weaponDye' and weapon_dye is not null and not exists(select 1 from public.dye_colors d where d.owner_id=actor_id
      and d.color=weapon_dye and d.ends_at_ms>now_ms)) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  looks:=jsonb_build_object('banner',coalesce(banner,'none'),'pet',coalesce(pet,'none'));
  if c ? 'skin' then looks:=looks||jsonb_build_object('skin',skin); end if;
  looks:=looks||jsonb_build_object('weaponSkin',case when weapon_skin is not null
      and private.owns_payment_look(actor_id,'weapon-skin:'||weapon_skin) then weapon_skin end,
    'showWeapon',show_weapon,'showShield',show_shield)
    ||coalesce((select jsonb_build_object('armorDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
      where d.owner_id=actor_id and d.color=armor_dye),'{}'::jsonb)
    ||coalesce((select jsonb_build_object('weaponDye',jsonb_build_object('color',d.color,'endsAtMs',d.ends_at_ms)) from public.dye_colors d
      where d.owner_id=actor_id and d.color=weapon_dye),'{}'::jsonb);
  if (g.look_banner,g.look_pet,g.look_skin,g.look_weapon_skin,stored_armor_dye,stored_weapon_dye,g.look_show_weapon,g.look_show_shield)
      is not distinct from (banner,pet,skin,weapon_skin,armor_dye,weapon_dye,show_weapon,show_shield) then
    -- Nothing the player sees changes; a worn dye that has ended comes off without a free change or a receipt.
    if (g.look_armor_dye,g.look_weapon_dye) is distinct from (armor_dye,weapon_dye) then
      update public.gladiators set look_armor_dye=armor_dye,look_weapon_dye=weapon_dye where id=g.id;
    end if;
    return jsonb_build_object('ok',true,'value',looks);
  end if;
  if not private.charge_free_change(actor_id) then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  update public.gladiators set look_banner=banner,look_pet=pet,look_skin=skin,
    look_skin_refund=case when g.look_skin is not distinct from skin then g.look_skin_refund end,
    look_weapon_skin=weapon_skin,look_armor_dye=armor_dye,look_weapon_dye=weapon_dye,
    look_show_weapon=show_weapon,look_show_shield=show_shield
    where id=g.id;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',looks);
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.set_looks(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.set_looks(uuid,uuid,jsonb) to service_role;

-- Latest source: 70-weapon-skins-dyes.sql (public.owner_state). The looks add petStays (the choice to leave the pet in camp) and pets
-- (each pet's name, lines and coat, the coat only while owned; {} with none), and owned lists the cats, the owl and the coats. A
-- signed-in reader cannot call private.pet_coats, so the list is literal here. Its grants are kept.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'rotationVersion',s.rotation_version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60+10*entitled.bag_slots,
  'looks',jsonb_build_object('banner',g.look_banner,'pet',g.look_pet,'owned',entitled.owned,'bagSlotsBought',entitled.bag_slots,
    'skin',case when entitled.owned ? ('skin:'||g.look_skin) then g.look_skin end,'refundedSkin',g.look_skin_refund,
    'weaponSkin',case when entitled.owned ? ('weapon-skin:'||g.look_weapon_skin) then g.look_weapon_skin end,
    'showWeapon',g.look_show_weapon,'showShield',g.look_show_shield,
    'dyes',jsonb_build_object('unused',dyed.unused,'running',dyed.running),
    'petStays',g.look_pet_stays,
    'pets',coalesce((select jsonb_object_agg(w.pet,jsonb_build_object('name',w.name,'lines',w.lines,
      'coat',case when entitled.owned ? ('coat:'||w.pet||':'||w.coat) then w.coat end)) from public.pet_words w
      where w.gladiator_id=g.id),'{}'::jsonb))
    ||case when dyed.running ? g.look_armor_dye then jsonb_build_object('armorDye',
      jsonb_build_object('color',g.look_armor_dye,'endsAtMs',dyed.running->g.look_armor_dye)) else '{}'::jsonb end
    ||case when dyed.running ? g.look_weapon_dye then jsonb_build_object('weaponDye',
      jsonb_build_object('color',g.look_weapon_dye,'endsAtMs',dyed.running->g.look_weapon_dye)) else '{}'::jsonb end,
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
        ('supporter-banner','camp-dog','oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer','winter-supporter',
          'winged-cat','tabby-cat','owl')
        or starts_with(e.sku,'skin:') or starts_with(e.sku,'weapon-skin:') or starts_with(e.sku,'coat:'))
        and (e.requires_access_sku is null or exists(select 1 from public.entitlements active_access
          where active_access.owner_id=e.owner_id and active_access.sku=e.requires_access_sku and active_access.status='active'))),'[]'::jsonb) as owned
    from public.entitlements e where e.owner_id=g.owner_id and e.status='active'
  ) entitled
  cross join lateral (
    select coalesce((select jsonb_object_agg(u.color,u.units) from (select x.color,count(*)::integer as units from public.dye_stock x
        where x.owner_id=g.owner_id and x.status='unused' group by x.color) u),'{}'::jsonb) as unused,
      coalesce((select jsonb_object_agg(r.color,r.ends_at_ms) from public.dye_colors r where r.owner_id=g.owner_id
        and r.ends_at_ms>floor(extract(epoch from clock_timestamp())*1000)::bigint),'{}'::jsonb) as running
  ) dyed;

-- The daily action cap counts set-pet (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge function's
-- RECEIPTED_KINDS). Restated from its latest source, 72-gifts.sql, with set-pet added in its sorted place; nothing else changes. Its ACL
-- is restated as 34-items.sql and 36-payments.sql grant it.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-dye','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-gift','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','respond-to-friend-request',
    'respond-to-spar-invite','revoke-home-invite','salvage-item','save-pve-role','save-rotation','sell-item','send-feedback','send-friend-request','send-home-invite',
    'send-spar-invite','set-auto-stamina-potions','set-day-override','set-home-invitations','set-looks','set-pet','set-rotation-enabled','set-tournament-opt-in','unblock-player','upgrade-home','use-dye','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;
-- END SQL74 RESTATEMENTS

-- A8. A coat chosen at home republishes the look (private.project_changed_character projects new.gladiator_id).
drop trigger if exists project_pet_words on public.pet_words;
create constraint trigger project_pet_words after insert or update on public.pet_words
  deferrable initially deferred for each row execute function private.project_changed_character();

notify pgrst, 'reload schema';
commit;
