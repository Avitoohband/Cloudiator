-- Cloudiator 2.0.7, SQL74 (M64): pets. Section A: each pet's own name, lines and coat, the pet that stays in camp, the pet each trip
-- took, and the six pets in every look rule. Section B: the two cats, the owl and the 30 coats in the shop, and what a refund takes
-- off. Section C: pet reports for the owner, and the secret fox's daily prize.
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
-- What (section B; plan Task 4, with the controller's rulings of 22 Dec: the owl is a shop pet like the cats; a coat needs its pet).
-- B1. The price list: product types shop-pet (winged-cat, tabby-cat, owl) and pet-coat (coat:<pet>:<coat>, the 30 of
--     private.pet_coats) in entitlement_products_check, each pinned to its names; paid_catalog_product_check admits a shop pet at
--     $3.99 and a coat at $1.99, one each, PayPal only (no renown price); the shop's rows sort 70-72 (the cats, then the owl) and 73-102
--     (the coats, pet by pet in the game's order).
-- B2. private.clear_revoked_pet (beside private.clear_revoked_weapon_skin): a refunded or revoked cat or owl comes off the gladiator
--     (its words and coats stay); a refunded or revoked coat comes off that pet's words only. A trip's pet (public.trip_pets) stays.
--     The Ember hound and the Christmas deer leave with their pass as before (private.clear_unowned_season_looks, unchanged).
-- B3. The shop reads: public.supporter_shop_v3 hides the cats, the owl and the coats and their orders from the 2.0.6 client (it
--     refuses an item it does not know); public.supporter_shop_v4 (new, backend only) lists them for the 2.0.7 client.
-- B4. In the replay block: public.reserve_payment_order and public.redeem_coupon answer pet-needed for a coat whose pet the account
--     does not own now (a cat or the owl bought, the camp dog, or the season's Ember hound or Christmas deer while its pass is held),
--     before any order, provider order, redemption or miss is written; public.supporter_shop_v2 hides the new items from the 2.0.3
--     client as v3 does.
--
-- What (section C; plan Task 5, with the controller's rulings of 22 Dec: reports and finds are never readable by a client; one fox
-- prize per gladiator and UTC day, read after the lock; a coat order whose pet is gone is cancelled before capture).
-- C1. private.pet_reports: one row per report (reporter, gladiator, pet, the name and lines then, created), closed by an editor as
--     cleared or kept with the words shown then; one open report per reporter, gladiator and pet. Backend only.
-- C2. private.fox_finds: one row per gladiator and UTC day it found the fox (prize, the gold credited, receipt). Backend only.
-- C3. private.game_info_audit gains the gladiator and the pet a Clear or a Keep names (tab pets, actions clear and keep), never the
--     words.
-- C4. public.report_pet(actor_id, operation_id, input): the command report-pet, {kind, operationId, gladiatorId, pet}. Refusals:
--     invalid, not-found (no such gladiator), own-pet, nothing-to-report (no words, or the words an editor kept), already-reported (an
--     open report of the same pet), daily-limit (5 a game day of 4 hours, as feedback), conflict. One report and one receipt.
-- C5. public.owner_pets(actor_id, mcp, input): a Game Info editor only (never the MCP credential), as owner_notices: list (open pets,
--     most reports first, with the words now, their version, the owner's name and the count), clear and keep of the version listed
--     (close the open reports and write one audit line; clear also empties the name and lines and posts the owner the crew message).
--     Conflict when already closed, or when the words changed since the list.
-- C6. public.find_fox(actor_id, operation_id, input): the command find-fox, {kind, operationId}. One prize a UTC day (already-found),
--     the day read after the account, gladiator, wallet and item locks; evenly among the kinds the last find was not; gold 20 x (1 +
--     level / 10) rounded half up (wallets.money, counted toward no title), a potion placed or sold at its sale price, as the daily
--     reward's supplies; one receipt, one find, and one ledger row (reason fox) when gold comes in.
-- C7. In the replay block: public.begin_payment_capture and public.reserve_payment_order cancel an unpaid coat order whose pet the
--     account no longer owns (the reserve then answers pet-needed); private.receipted_command_kinds gains report-pet and find-fox.
--
-- The public actor gains only two keys, both absent unless set: petCoat (an owned coat shown) and petInCamp (true while the shown
-- trip's row says the pet stayed). Absent reads as the pet's own colors and "not in camp" (contracts/reads.ts PaidLooks), so a 2.0.6
-- client ignores them and a world snapshot grows only where a pet wears a coat or stays home. Names and lines are read from
-- public.pet_words, never from the actor.
--
-- Release order: this database change first, then the Edge (game-command) that sends set-pet and serves read-supporter-shop version 4
-- from supporter_shop_v4, then the client. The 2.0.6 client keeps working: its look readers ignore unknown keys, set_looks still
-- answers its pets as before, and its shop read (v3) shows none of the new items. Section C adds two commands and an owner tab that
-- only the 2.0.7 Edge functions call (report-pet and find-fox in game-command, the pets tab in game-info); nothing an older client
-- reads changes.
-- Relies on: 01-identity.sql (gladiators, operation_receipts), 02-build-schedule.sql (private.planning_now_ms), 03-activities-jobs.sql
-- (public.activities), 14/15/24 (private.cleanup_history, the replay flip), 32-security-fixes.sql (private.charge_free_change),
-- 40-season-pass.sql (private.owns_payment_look), 70-weapon-skins-dyes.sql (project_character, set_looks, owner_state: the latest
-- sources) and 72-gifts.sql (receipted_command_kinds: the latest source), each restated in the replay block. Section B: 36-payments.sql
-- (entitlements, paid_catalog, the payment outcome), 57-christmas-skins.sql (reserve_payment_order) and 70-weapon-skins-dyes.sql
-- (the two price-list CHECKs, redeem_coupon, supporter_shop_v2 and v3: the latest sources). Section C: 26-game-info.sql
-- (private.game_info_editors), 28-feedback-buyback.sql (team replies in public.game_messages), 32-security-fixes.sql
-- (private.game_info_audit), 34-items.sql (the action cap's receipt trigger), 49-crossovers.sql (begin_payment_capture: the latest
-- source), 60-potion-stack.sql (private.place_daily_units), 73-notice-messages.sql (private.guard_team_reply).
-- New tables: classed in tests/performance/capacity-model.ts; emptied by tests/fixtures/db.ts resetIdentity(); the replay block joins
-- tests/db/economy.test.ts reapplyEconomy() and closes its chain last.
-- Locks: ADD COLUMN on public.gladiators takes ACCESS EXCLUSIVE briefly (a constant default, no rewrite); the restated
-- gladiators_look_pet_check reads every row once. The two triggers on public.activities take SHARE ROW EXCLUSIVE briefly. set-pet takes
-- the account's advisory lock, then its gladiator (for no key update), and reads the clock after both. Section B: the two restated
-- CHECKs read every row of private.entitlement_products and public.paid_catalog once; the trigger on public.entitlements takes
-- SHARE ROW EXCLUSIVE briefly; the refund trigger runs inside the payment outcome's and the revocation's account and gladiator locks.
-- Section C: the restated CHECKs on private.game_info_audit read its rows once (a few hundred). report-pet takes the reporter's advisory
-- lock, then the pet's words row for share; owner_pets takes its one-editor advisory lock, then the words row for update, so a report
-- and a Clear or Keep of the same pet run one after the other. find-fox takes the account's advisory lock, then the gladiator, its
-- wallet and its items for update, and reads the clock after all of them.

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

-- B1. The price list. Latest source: 70-weapon-skins-dyes.sql (entitlement_products_check), with the two new product types, each
-- pinned to its names: shop-pet (both cats and the owl) and pet-coat (the 30 coats, five for each of the six pets, as private.pet_coats).
alter table private.entitlement_products drop constraint if exists entitlement_products_check,
  add constraint entitlement_products_check check (case product_type
    when 'existing-paid' then sku in ('supporter-banner','camp-dog','bag-slots')
    when 'season-pass' then sku collate "C" ~ '^season-pass-[a-z0-9]+(-[a-z0-9]+)*$' and char_length(sku)<=60
    when 'season-reward' then sku in ('oak-banner','pine-banner','ember-banner','ember-hound','christmas-deer',
      'winter-supporter')
    when 'skin' then sku in ('skin:ashroad-ronin','skin:threadstep-ninja','skin:bellgrove-guardian')
    when 'event-skin' then sku in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch')
    when 'weapon-skin' then sku in ('weapon-skin:firebird-sword','weapon-skin:firebird-axe','weapon-skin:firebird-spear',
      'weapon-skin:firebird-bow','weapon-skin:frostglass-sword','weapon-skin:frostglass-axe','weapon-skin:frostglass-spear',
      'weapon-skin:frostglass-bow','weapon-skin:wildthorn-sword','weapon-skin:wildthorn-axe','weapon-skin:wildthorn-spear',
      'weapon-skin:wildthorn-bow')
    when 'dye' then sku in ('dye:bronze','dye:silver','dye:white','dye:black','dye:blue','dye:platinum','dye:gold','dye:crimson',
      'dye:jade','dye:violet','dye:emerald')
    when 'dye-pack' then sku in ('dye-pack:metals','dye-pack:royal','dye-pack:nature','dye-pack:night-and-day')
    when 'shop-pet' then sku in ('winged-cat','tabby-cat','owl')
    when 'pet-coat' then sku in (
      'coat:camp-dog:pearl','coat:camp-dog:ink','coat:camp-dog:honey','coat:camp-dog:lagoon','coat:camp-dog:amethyst',
      'coat:ember-hound:glacier','coat:ember-hound:moss','coat:ember-hound:plum','coat:ember-hound:ink','coat:ember-hound:maple',
      'coat:christmas-deer:pearl','coat:christmas-deer:pine','coat:christmas-deer:chestnut','coat:christmas-deer:azure',
      'coat:christmas-deer:amethyst',
      'coat:winged-cat:silver','coat:winged-cat:ink','coat:winged-cat:sorrel','coat:winged-cat:rose','coat:winged-cat:amethyst',
      'coat:tabby-cat:silver','coat:tabby-cat:ink','coat:tabby-cat:sorrel','coat:tabby-cat:rose','coat:tabby-cat:amethyst',
      'coat:owl:snowy','coat:owl:night','coat:owl:barn','coat:owl:rose','coat:owl:amethyst')
    else false end);
insert into private.entitlement_products(sku,product_type) values
  ('winged-cat','shop-pet'),('tabby-cat','shop-pet'),('owl','shop-pet'),
  ('coat:camp-dog:pearl','pet-coat'),('coat:camp-dog:ink','pet-coat'),('coat:camp-dog:honey','pet-coat'),
  ('coat:camp-dog:lagoon','pet-coat'),('coat:camp-dog:amethyst','pet-coat'),
  ('coat:ember-hound:glacier','pet-coat'),('coat:ember-hound:moss','pet-coat'),('coat:ember-hound:plum','pet-coat'),
  ('coat:ember-hound:ink','pet-coat'),('coat:ember-hound:maple','pet-coat'),
  ('coat:christmas-deer:pearl','pet-coat'),('coat:christmas-deer:pine','pet-coat'),('coat:christmas-deer:chestnut','pet-coat'),
  ('coat:christmas-deer:azure','pet-coat'),('coat:christmas-deer:amethyst','pet-coat'),
  ('coat:winged-cat:silver','pet-coat'),('coat:winged-cat:ink','pet-coat'),('coat:winged-cat:sorrel','pet-coat'),
  ('coat:winged-cat:rose','pet-coat'),('coat:winged-cat:amethyst','pet-coat'),
  ('coat:tabby-cat:silver','pet-coat'),('coat:tabby-cat:ink','pet-coat'),('coat:tabby-cat:sorrel','pet-coat'),
  ('coat:tabby-cat:rose','pet-coat'),('coat:tabby-cat:amethyst','pet-coat'),
  ('coat:owl:snowy','pet-coat'),('coat:owl:night','pet-coat'),('coat:owl:barn','pet-coat'),('coat:owl:rose','pet-coat'),
  ('coat:owl:amethyst','pet-coat')
  on conflict (sku) do nothing;
-- Latest source: 70-weapon-skins-dyes.sql (paid_catalog_product_check). A cat or the owl is $3.99 and a coat $1.99, one each,
-- PayPal only (no renown price). A coat's name is pinned by its product above.
alter table public.paid_catalog drop constraint if exists paid_catalog_product_check,
  add constraint paid_catalog_product_check check (sku in ('supporter-banner','camp-dog','bag-slots')
    or ((left(sku,12)='season-pass-' or starts_with(sku,'skin:')) and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'weapon-skin:') and amount_minor=249 and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'dye:') and amount_minor=99 and max_per_account=1 and renown_price is not distinct from 200)
    or (starts_with(sku,'dye-pack:') and amount_minor=199 and max_per_account=1 and renown_price is null)
    or (sku in ('winged-cat','tabby-cat','owl') and amount_minor=399 and max_per_account=1 and renown_price is null)
    or (starts_with(sku,'coat:') and amount_minor=199 and max_per_account=1 and renown_price is null));
-- The shop's order, after the dye packs (61-64): the two cats and the owl (70-72), then the coats pet by pet in the game's order
-- (73-102).
insert into public.paid_catalog(sku,amount_minor,currency,renown_price,max_per_account,sort) values
  ('winged-cat',399,'USD',null,1,70),
  ('tabby-cat',399,'USD',null,1,71),
  ('owl',399,'USD',null,1,72),
  ('coat:camp-dog:pearl',199,'USD',null,1,73),
  ('coat:camp-dog:ink',199,'USD',null,1,74),
  ('coat:camp-dog:honey',199,'USD',null,1,75),
  ('coat:camp-dog:lagoon',199,'USD',null,1,76),
  ('coat:camp-dog:amethyst',199,'USD',null,1,77),
  ('coat:ember-hound:glacier',199,'USD',null,1,78),
  ('coat:ember-hound:moss',199,'USD',null,1,79),
  ('coat:ember-hound:plum',199,'USD',null,1,80),
  ('coat:ember-hound:ink',199,'USD',null,1,81),
  ('coat:ember-hound:maple',199,'USD',null,1,82),
  ('coat:christmas-deer:pearl',199,'USD',null,1,83),
  ('coat:christmas-deer:pine',199,'USD',null,1,84),
  ('coat:christmas-deer:chestnut',199,'USD',null,1,85),
  ('coat:christmas-deer:azure',199,'USD',null,1,86),
  ('coat:christmas-deer:amethyst',199,'USD',null,1,87),
  ('coat:winged-cat:silver',199,'USD',null,1,88),
  ('coat:winged-cat:ink',199,'USD',null,1,89),
  ('coat:winged-cat:sorrel',199,'USD',null,1,90),
  ('coat:winged-cat:rose',199,'USD',null,1,91),
  ('coat:winged-cat:amethyst',199,'USD',null,1,92),
  ('coat:tabby-cat:silver',199,'USD',null,1,93),
  ('coat:tabby-cat:ink',199,'USD',null,1,94),
  ('coat:tabby-cat:sorrel',199,'USD',null,1,95),
  ('coat:tabby-cat:rose',199,'USD',null,1,96),
  ('coat:tabby-cat:amethyst',199,'USD',null,1,97),
  ('coat:owl:snowy',199,'USD',null,1,98),
  ('coat:owl:night',199,'USD',null,1,99),
  ('coat:owl:barn',199,'USD',null,1,100),
  ('coat:owl:rose',199,'USD',null,1,101),
  ('coat:owl:amethyst',199,'USD',null,1,102)
  on conflict (sku) do nothing;

-- B2. A refunded or revoked cat, owl or coat comes off (beside private.clear_revoked_weapon_skin, 70-weapon-skins-dyes.sql). The
-- payment outcome and the operator revocation both hold the account lock, then the gladiator lock, before revoking (41-skins.sql); an
-- account holds at most one active entitlement for each (entitlements_one_active, slot 1). A cat or the owl leaves the gladiator; its
-- words and coats stay. A coat leaves only its own pet's words (another pet's coat of the same name stays), at the time it was
-- taken off; a coat whose pet is gone stays owned and unused. A trip's pet (public.trip_pets) is never changed. The deferred
-- projectors (project_changed_character, project_pet_words) publish the look.
create or replace function private.clear_revoked_pet() returns trigger
language plpgsql volatile security invoker set search_path='' as $$
begin
  if starts_with(new.sku,'coat:') then
    update public.pet_words w set coat=null,updated_at_ms=greatest(w.updated_at_ms,private.planning_now_ms())
      where w.gladiator_id in (select g.id from public.gladiators g where g.owner_id=new.owner_id)
        and w.pet=split_part(new.sku,':',2) and w.coat=split_part(new.sku,':',3);
  else
    update public.gladiators g set look_pet=null where g.owner_id=new.owner_id and g.look_pet=new.sku;
  end if;
  return null;
end $$;
revoke all on function private.clear_revoked_pet() from public,anon,authenticated,service_role;
drop trigger if exists clear_revoked_pet on public.entitlements;
create trigger clear_revoked_pet after update of status on public.entitlements
  for each row when (old.status='active' and new.status='revoked'
    and (new.sku in ('winged-cat','tabby-cat','owl') or starts_with(new.sku,'coat:')))
  execute function private.clear_revoked_pet();

-- B3. The shop reads. The 2.0.6 client refuses an item it does not know, so public.supporter_shop_v3 (latest source
-- 70-weapon-skins-dyes.sql) hides the cats, the owl and the coats and their orders. ACL as 70-weapon-skins-dyes.sql states it.
create or replace function public.supporter_shop_v3(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
      and not (o.sku in ('winged-cat','tabby-cat','owl') or starts_with(o.sku,'coat:'))
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)
        and not (k.sku in ('winged-cat','tabby-cat','owl') or starts_with(k.sku,'coat:'))),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;
revoke all on function public.supporter_shop_v3(uuid) from public,anon,authenticated;
grant execute on function public.supporter_shop_v3(uuid) to service_role;

-- public.supporter_shop_v4: the read for the 2.0.7 client, v3 as 70-weapon-skins-dyes.sql states it, so it lists the cats, the owl and
-- the coats and their orders. Backend only, as v3.
create or replace function public.supporter_shop_v4(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;
revoke all on function public.supporter_shop_v4(uuid) from public,anon,authenticated;
grant execute on function public.supporter_shop_v4(uuid) to service_role;

-- C1. Pet reports: one row per report, with the words as they were then (name and lines; the coat is not words). An editor closes a
-- pet's open reports through public.owner_pets as cleared or kept, keeping the words shown then (closed_name, closed_lines): words
-- kept stay unreportable until they change. One open report per reporter, gladiator and pet. Backend only.
create table if not exists private.pet_reports (
  id bigint generated always as identity primary key,
  reporter_id uuid not null references auth.users(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  pet text not null,
  name text,
  lines jsonb not null,
  created_at_ms bigint not null,
  closed_at_ms bigint,
  outcome text,
  closed_name text,
  closed_lines jsonb
);
create unique index if not exists pet_reports_one_open on private.pet_reports(reporter_id,gladiator_id,pet) where closed_at_ms is null;
create index if not exists pet_reports_pet on private.pet_reports(gladiator_id,pet);
create index if not exists pet_reports_reporter on private.pet_reports(reporter_id,created_at_ms);
alter table private.pet_reports drop constraint if exists pet_reports_pet_check,
  add constraint pet_reports_pet_check check (pet in ('camp-dog','ember-hound','christmas-deer','winged-cat','tabby-cat','owl'));
alter table private.pet_reports drop constraint if exists pet_reports_words_check,
  add constraint pet_reports_words_check check (jsonb_typeof(lines)='array' and (name is not null or lines<>'[]'::jsonb)
    and (closed_lines is null or jsonb_typeof(closed_lines)='array'));
alter table private.pet_reports drop constraint if exists pet_reports_created_at_ms_check,
  add constraint pet_reports_created_at_ms_check check (created_at_ms>=0);
alter table private.pet_reports drop constraint if exists pet_reports_closed_check,
  add constraint pet_reports_closed_check check ((closed_at_ms is null)=(outcome is null) and (closed_at_ms is null)=(closed_lines is null)
    and (closed_at_ms is not null or closed_name is null) and (closed_at_ms is null or closed_at_ms>=created_at_ms));
alter table private.pet_reports drop constraint if exists pet_reports_outcome_check,
  add constraint pet_reports_outcome_check check (outcome is null or outcome in ('cleared','kept'));
alter table private.pet_reports enable row level security;
revoke all on private.pet_reports from public,anon,authenticated,service_role;
revoke all on sequence private.pet_reports_id_seq from public,anon,authenticated,service_role;
grant select,insert on private.pet_reports to service_role;
grant update(closed_at_ms,outcome,closed_name,closed_lines) on private.pet_reports to service_role;
drop policy if exists backend_only on private.pet_reports;
create policy backend_only on private.pet_reports for all to service_role using (true) with check (true);

-- C2. The fox finds: one row per gladiator and UTC day it found the fox (game_day = floor(planning time / 86,400,000)), its prize, the
-- gold it credited (the prize's gold, or a potion's sale price when the bag had no room; 0 for a potion placed) and its receipt.
-- Backend only.
create table if not exists private.fox_finds (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  game_day bigint not null,
  prize text not null,
  gold bigint not null,
  receipt_id uuid not null unique references public.operation_receipts(receipt_id),
  primary key (gladiator_id,game_day)
);
alter table private.fox_finds drop constraint if exists fox_finds_game_day_check,
  add constraint fox_finds_game_day_check check (game_day>=0);
alter table private.fox_finds drop constraint if exists fox_finds_prize_check,
  add constraint fox_finds_prize_check check (prize in ('gold','stamina-potion','health-potion'));
alter table private.fox_finds drop constraint if exists fox_finds_gold_check,
  add constraint fox_finds_gold_check check (gold between 0 and 9007199254740991);
alter table private.fox_finds enable row level security;
revoke all on private.fox_finds from public,anon,authenticated,service_role;
grant select,insert on private.fox_finds to service_role;
drop policy if exists backend_only on private.fox_finds;
create policy backend_only on private.fox_finds for all to service_role using (true) with check (true);

-- C3. The Game Info audit trail (32-security-fixes.sql, S-06) also takes a line for each Clear and Keep of reported pet words: the tab
-- pets, the gladiator and the pet it names (no foreign key, as the trail's other references) and a digest of the words then, never
-- the words. The version check is restated for the two new actions (only a save and a publish carry a version, as before).
alter table private.game_info_audit add column if not exists gladiator_id uuid;
alter table private.game_info_audit add column if not exists pet text;
alter table private.game_info_audit drop constraint if exists game_info_audit_action_check,
  add constraint game_info_audit_action_check check (action in ('save','publish','answer','clear','keep'));
alter table private.game_info_audit drop constraint if exists game_info_audit_tab_check,
  add constraint game_info_audit_tab_check check (tab in ('wiki','future','feedback','pets'));
alter table private.game_info_audit drop constraint if exists game_info_audit_answer_version_check,
  drop constraint if exists game_info_audit_version_check,
  add constraint game_info_audit_version_check check ((action in ('save','publish'))=(version is not null));
alter table private.game_info_audit drop constraint if exists game_info_audit_pet_tab_check,
  add constraint game_info_audit_pet_tab_check check ((action in ('clear','keep'))=(tab='pets'));
alter table private.game_info_audit drop constraint if exists game_info_audit_pet_item_check,
  add constraint game_info_audit_pet_item_check check ((action in ('clear','keep'))=(gladiator_id is not null)
    and (gladiator_id is null)=(pet is null));
alter table private.game_info_audit drop constraint if exists game_info_audit_pet_check,
  add constraint game_info_audit_pet_check check (pet is null or pet in ('camp-dog','ember-hound','christmas-deer','winged-cat','tabby-cat','owl'));

-- C4. report-pet: another player's pet words as they are now. Order: the receipt replay, the shape, the pet's gladiator, its owner,
-- the words (held for share, so a Clear or Keep in progress finishes first), kept words, an open report of the same pet, then the
-- reporter's five a game day (4 hours, as send_feedback), read after the locks. An account without a gladiator may report, as it may
-- send feedback. A refusal writes nothing.
create or replace function public.report_pet(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; target public.gladiators%rowtype;
  stored public.pet_words%rowtype; reporter_gladiator uuid; now_ms bigint; day_start bigint; receipt uuid:=gen_random_uuid(); result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=report_pet.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  -- Each term is true or false, never null (a null term would let the OR chain fall through).
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['gladiatorId','kind','operationId','pet']
    or c->>'kind' is distinct from 'report-pet' or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'gladiatorId') is distinct from 'string'
    or coalesce((c->>'gladiatorId') collate "C" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',true)
    or jsonb_typeof(c->'pet') is distinct from 'string' or not coalesce(private.pet_coats() ? (c->>'pet'),false) then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into target from public.gladiators x where x.id=(c->>'gladiatorId')::uuid;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if target.owner_id=actor_id then return jsonb_build_object('ok',false,'code','own-pet'); end if;
  select * into stored from public.pet_words x where x.gladiator_id=target.id and x.pet=c->>'pet' for share;
  if not found or (stored.name is null and stored.lines='[]'::jsonb) then
    return jsonb_build_object('ok',false,'code','nothing-to-report');
  end if;
  if exists(select 1 from private.pet_reports r where r.gladiator_id=target.id and r.pet=stored.pet and r.outcome='kept'
      and r.closed_name is not distinct from stored.name and r.closed_lines=stored.lines) then
    return jsonb_build_object('ok',false,'code','nothing-to-report');
  end if;
  if exists(select 1 from private.pet_reports r where r.reporter_id=actor_id and r.gladiator_id=target.id and r.pet=stored.pet
      and r.closed_at_ms is null) then
    return jsonb_build_object('ok',false,'code','already-reported');
  end if;
  now_ms:=private.planning_now_ms();
  day_start:=now_ms-now_ms%14400000;
  if (select count(*) from private.pet_reports r where r.reporter_id=actor_id and r.created_at_ms>=day_start
      and r.created_at_ms<day_start+14400000)>=5 then
    return jsonb_build_object('ok',false,'code','daily-limit');
  end if;
  select x.id into reporter_gladiator from public.gladiators x where x.owner_id=actor_id;
  insert into private.pet_reports(reporter_id,gladiator_id,pet,name,lines,created_at_ms)
    values(actor_id,target.id,stored.pet,stored.name,stored.lines,now_ms);
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('reported',true));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,reporter_gladiator,c,sha256(convert_to(c::text,'UTF8')),result);
  return result;
end $$;
revoke all on function public.report_pet(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.report_pet(uuid,uuid,jsonb) to service_role;

-- C5. The owner's reported pets, behind the game-info Edge function: a Game Info editor, never the MCP credential, for every action
-- (as public.owner_notices).
--   {tab:'pets', action:'list'}: the pets with open reports, most reports first (then the pet reported first), at most 100, each with
--     the words now, their version, the owner's (gladiator's) name and the count. A listing writes no audit line. The version is the
--     words' digest as hex (sha256 of {name, lines}, the audit line's digest): it changes whenever the name or the lines change (the coat
--     is not words), and words changed back are the words the editor saw.
--   {tab:'pets', action:'clear'|'keep', gladiatorId, pet, version}: one editor at a time; the pet's words held for update; no open
--     report is conflict when the pet was reported before, else not-found; words whose version is not the one listed (changed since the
--     editor's list) are conflict, so Keep never keeps, nor Clear wipes, words the editor did not see. Both close the open reports
--     (cleared or kept, with the words seen) and write one audit line (C3). Clear also empties the name and the lines (the coat stays)
--     and, when there were words to remove, posts the owner one crew message (a team reply at planning time, which
--     private.guard_team_reply admits). Clearing twice is a conflict and posts nothing. A refusal writes nothing.
create or replace function public.owner_pets(actor_id uuid, mcp boolean, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare act text; target uuid; chosen text; stored public.pet_words%rowtype; seen bytea; had_words boolean; closed integer; now_ms bigint;
  notice text:='The crew removed your pet''s name and lines because they don''t fit the camp. You can write new ones.';
begin
  if mcp is distinct from false or actor_id is null
    or not exists(select 1 from private.game_info_editors e where e.user_id=actor_id) then
    return '{"ok":false,"code":"forbidden"}'::jsonb;
  end if;
  if jsonb_typeof(input) is distinct from 'object' or input->'tab' is distinct from '"pets"'::jsonb
    or jsonb_typeof(input->'action') is distinct from 'string' then
    return '{"ok":false,"code":"invalid"}'::jsonb;
  end if;
  act:=input->>'action';

  if act='list' then
    if input-array['tab','action']<>'{}'::jsonb then return '{"ok":false,"code":"invalid"}'::jsonb; end if;
    return jsonb_build_object('ok',true,'pets',coalesce((select jsonb_agg(jsonb_build_object('gladiatorId',o.gladiator_id,'pet',o.pet,
        'ownerName',owner_row.name,'name',words.name,'lines',coalesce(words.lines,'[]'::jsonb),
        'version',encode(sha256(convert_to(jsonb_build_object('name',words.name,'lines',coalesce(words.lines,'[]'::jsonb))::text,'UTF8')),'hex'),
        'reports',o.reports)
        order by o.reports desc,o.first_id)
      from (select r.gladiator_id,r.pet,count(*)::integer as reports,min(r.id) as first_id from private.pet_reports r
        where r.closed_at_ms is null group by r.gladiator_id,r.pet order by count(*) desc,min(r.id) limit 100) o
      join public.gladiators owner_row on owner_row.id=o.gladiator_id
      left join public.pet_words words on words.gladiator_id=o.gladiator_id and words.pet=o.pet),'[]'::jsonb));
  end if;

  if act in ('clear','keep') then
    if input-array['tab','action','gladiatorId','pet','version']<>'{}'::jsonb
      or jsonb_typeof(input->'version') is distinct from 'string' or coalesce((input->>'version') collate "C" !~ '^[0-9a-f]{64}$',true)
      or jsonb_typeof(input->'gladiatorId') is distinct from 'string'
      or coalesce((input->>'gladiatorId') collate "C" !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',true)
      or jsonb_typeof(input->'pet') is distinct from 'string' or not coalesce(private.pet_coats() ? (input->>'pet'),false) then
      return '{"ok":false,"code":"invalid"}'::jsonb;
    end if;
    target:=(input->>'gladiatorId')::uuid;
    chosen:=input->>'pet';
    perform pg_advisory_xact_lock(hashtextextended('owner-pets',0));
    select * into stored from public.pet_words x where x.gladiator_id=target and x.pet=chosen for update;
    if not exists(select 1 from private.pet_reports r where r.gladiator_id=target and r.pet=chosen and r.closed_at_ms is null) then
      if exists(select 1 from private.pet_reports r where r.gladiator_id=target and r.pet=chosen) then
        return '{"ok":false,"code":"conflict"}'::jsonb;
      end if;
      return '{"ok":false,"code":"not-found"}'::jsonb;
    end if;
    seen:=sha256(convert_to(jsonb_build_object('name',stored.name,'lines',coalesce(stored.lines,'[]'::jsonb))::text,'UTF8'));
    if encode(seen,'hex') is distinct from input->>'version' then return '{"ok":false,"code":"conflict"}'::jsonb; end if;
    now_ms:=private.planning_now_ms();
    had_words:=stored.gladiator_id is not null and (stored.name is not null or stored.lines<>'[]'::jsonb);
    update private.pet_reports r set closed_at_ms=greatest(r.created_at_ms,now_ms),
      outcome=case act when 'clear' then 'cleared' else 'kept' end,closed_name=stored.name,closed_lines=coalesce(stored.lines,'[]'::jsonb)
      where r.gladiator_id=target and r.pet=chosen and r.closed_at_ms is null;
    get diagnostics closed=row_count;
    if act='clear' and had_words then
      update public.pet_words x set name=null,lines='[]'::jsonb,updated_at_ms=greatest(x.updated_at_ms,now_ms)
        where x.gladiator_id=target and x.pet=chosen;
      insert into public.game_messages(kind,title,preview,body,published_at_ms,recipient_id)
        select 'team-reply','Your pet''s name and lines',notice,jsonb_build_array(jsonb_build_object('p',notice)),now_ms,owner_row.owner_id
        from public.gladiators owner_row where owner_row.id=target;
    end if;
    insert into private.game_info_audit(at_ms,actor,mcp,action,tab,gladiator_id,pet,digest)
      values(floor(extract(epoch from clock_timestamp())*1000)::bigint,actor_id,false,act,'pets',target,chosen,seen);
    return jsonb_build_object('ok',true,'outcome',case act when 'clear' then 'cleared' else 'kept' end,'reports',closed);
  end if;

  return '{"ok":false,"code":"invalid"}'::jsonb;
end $$;
revoke all on function public.owner_pets(uuid,boolean,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.owner_pets(uuid,boolean,jsonb) to service_role;

-- C6. find-fox: the day's prize, as public.claim_daily_reward (58-winter-pass-daily-reward.sql) decides its day: the account's lock,
-- the receipt replay, the shape, then the gladiator, its wallet and its items locked, and only then the clock (a find that waited
-- across 00:00 UTC counts for the new day). One prize per gladiator and UTC day (already-found); the prize evenly among the kinds the
-- last find was not (all three for the first find ever). Gold: the daily reward's fifth day at the gladiator's level, 20 x (1 + level
-- / 10) rounded half up, as the domain's foxGold; reason fox counts toward no title. A potion: one unit on an open stack or in a free
-- slot (private.place_daily_units), else sold at its sale price (stamina 8, health 6). One receipt and one find; one ledger row when
-- gold comes in. A refusal writes nothing.
create or replace function public.find_fox(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype; w public.wallets%rowtype;
  receipt uuid:=gen_random_uuid(); now_ms bigint; today bigint; last_prize text; candidates text[]; chosen text; level_gold bigint;
  gold_paid bigint:=0; sold_for bigint:=0; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=find_fox.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'find-fox' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  today:=now_ms/86400000;
  if exists(select 1 from private.fox_finds f where f.gladiator_id=g.id and f.game_day=today) then
    return jsonb_build_object('ok',false,'code','already-found');
  end if;
  level_gold:=(20*(10+g.level)+5)/10;
  -- The most a find can add (the gold, or the dearer potion sold) must fit under the largest safe integer.
  if w.money::numeric+greatest(level_gold,8)>9007199254740991 then return jsonb_build_object('ok',false,'code','invalid'); end if;
  select f.prize into last_prize from private.fox_finds f where f.gladiator_id=g.id order by f.game_day desc limit 1;
  candidates:=array(select k.prize from unnest(array['gold','stamina-potion','health-potion']) with ordinality k(prize,n)
    where k.prize is distinct from last_prize order by k.n);
  chosen:=candidates[1+floor(random()*cardinality(candidates))::integer];
  if chosen='gold' then
    gold_paid:=level_gold;
  elsif private.place_daily_units(g.id,chosen,1)=1 then
    sold_for:=case chosen when 'stamina-potion' then 8 else 6 end;
  end if;
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('prize',chosen,'gold',gold_paid,'soldFor',sold_for));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if gold_paid+sold_for>0 then
    update public.wallets set money=money+gold_paid+sold_for where gladiator_id=g.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason) values(g.id,receipt,gold_paid+sold_for,0,'fox');
  end if;
  insert into private.fox_finds(gladiator_id,game_day,prize,gold,receipt_id) values(g.id,today,chosen,gold_paid+sold_for,receipt);
  return result;
end $$;
revoke all on function public.find_fox(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.find_fox(uuid,uuid,jsonb) to service_role;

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

-- Latest source: 57-christmas-skins.sql (public.reserve_payment_order). 2.0.7: a coat without its pet is refused (pet-needed) before
-- any order or provider order is written; an unpaid coat order (created or open) whose pet the account no longer owns is cancelled
-- first, so the reserve answers pet-needed instead of resuming it (section C). ACL as 36-payments.sql states it.
create or replace function public.reserve_payment_order(actor_id uuid, sku text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c public.paid_catalog%rowtype; s public.payment_settings%rowtype; o public.payment_orders%rowtype; now_ms bigint;
  answer uuid; new_id uuid; seasonal boolean; timed_skin boolean; existing_order boolean;
  sale_event_id text; sale_at timestamptz; refusal text;
begin
  if reserve_payment_order.actor_id is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  perform pg_advisory_xact_lock(hashtextextended(reserve_payment_order.actor_id::text,0));
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if not exists (select 1 from public.gladiators g where g.owner_id=reserve_payment_order.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  select * into c from public.paid_catalog k where k.sku=reserve_payment_order.sku;
  if not found then return jsonb_build_object('ok',false,'code','invalid'); end if;
  seasonal:=left(c.sku,12)='season-pass-';
  timed_skin:=private.is_event_skin_sku(c.sku);
  select * into s from public.payment_settings x where x.singleton;
  if not found or (not timed_skin and not s.checkout_enabled) then return jsonb_build_object('ok',false,'code','paused'); end if;
  -- Prefer the existing uncertain capture. Unpaid seasonal orders may be replaced when their price changes.
  -- If a superseded provider order completed later, return its review before exposing a replacement approval.
  select * into o from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
    and x.status in ('created','open','capturing','pending') for update;
  existing_order:=found;
  if timed_skin then
    if existing_order then
      perform 1 from private.payment_provider_orders x where x.order_id=o.id for update;
    end if;
    perform pg_advisory_xact_lock_shared(hashtextextended('cloudiator-cosmetic-events',0));
    sale_at:=private.cosmetic_event_now();
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    select * into s from public.payment_settings x where x.singleton;
    sale_event_id:=private.event_offer_for(c.sku,sale_at);
    refusal:=private.event_sale_refusal(sale_event_id,sale_at);
    if refusal<>'allowed' then
      if refusal='expired' and existing_order and o.status in ('created','open') then
        update private.payment_provider_orders provider set event_expired=true where provider.order_id=o.id;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
      end if;
      return jsonb_build_object('ok',false,'code',refusal);
    end if;
  end if;
  if existing_order then
    if o.status in ('created','open') and (now_ms - o.created_at_ms > 10800000 or o.environment <> s.environment
        or ((seasonal or timed_skin) and (o.amount_minor,o.currency) is distinct from (c.amount_minor,c.currency))
        or (starts_with(c.sku,'coat:') and not private.owns_payment_look(reserve_payment_order.actor_id,split_part(c.sku,':',2)))) then
      update public.payment_orders x set status='cancelled', updated_at_ms=greatest(x.updated_at_ms,now_ms),
        closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    else
      answer := o.id;
    end if;
  end if;
  -- A payment of this SKU held for review in this environment: answered instead of a second, payable order.
  if answer is null or ((seasonal or timed_skin) and o.status in ('created','open')) then
    select coalesce((select x.id from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id and x.sku=c.sku
      and x.status='review' and x.environment=s.environment order by x.created_at_ms desc, x.id desc limit 1),answer) into answer;
  end if;
  if answer is null then
    if seasonal and not exists(select 1 from private.season_passes season
        cross join (select private.season_pass_now() as at_time) sample
        where season.access_sku=c.sku and season.status='published' and sample.at_time>=season.starts_at and sample.at_time<season.sales_end_at) then
      return jsonb_build_object('ok',false,'code','invalid');
    end if;
    if (select count(*) from public.entitlements e where e.owner_id=reserve_payment_order.actor_id and e.sku=c.sku
        and e.status='active') >= c.max_per_account then
      return jsonb_build_object('ok',false,'code','owned');
    end if;
    -- 2.0.7: a coat needs its pet, owned now (a cat or the owl bought, the camp dog, or the season's Ember hound or Christmas deer
    -- while its pass is held): refused before any order or provider order is written.
    if starts_with(c.sku,'coat:') and not private.owns_payment_look(reserve_payment_order.actor_id,split_part(c.sku,':',2)) then
      return jsonb_build_object('ok',false,'code','pet-needed');
    end if;
    if (select count(*) from public.payment_orders x where x.owner_id=reserve_payment_order.actor_id
        and x.created_at_ms > now_ms - 86400000) >= 10 then
      return jsonb_build_object('ok',false,'code','daily-limit');
    end if;
    new_id := gen_random_uuid();
    insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
      values(new_id,reserve_payment_order.actor_id,c.sku,c.amount_minor,c.currency,s.environment,'created',now_ms,now_ms);
    insert into private.payment_provider_orders(order_id,environment,create_key,capture_key,cosmetic_event_id)
      values(new_id,s.environment,gen_random_uuid(),gen_random_uuid(),sale_event_id);
    answer := new_id;
  end if;
  return (select jsonb_build_object('ok',true,'order',jsonb_build_object('id',x.id,'sku',x.sku,'amountMinor',x.amount_minor,
      'currency',x.currency,'environment',x.environment,'status',x.status,'providerOrderId',p.provider_order_id,
      'approvalUrl',case when not (seasonal or timed_skin) or x.status='open' then p.approval_url end,'createKey',p.create_key))
    from public.payment_orders x left join private.payment_provider_orders p on p.order_id=x.id where x.id=answer);
end $$;
revoke all on function public.reserve_payment_order(uuid,text) from public,anon,authenticated;
grant execute on function public.reserve_payment_order(uuid,text) to service_role;

-- Latest source: 49-crossovers.sql (public.begin_payment_capture), unchanged but for one more reason to cancel an open order before
-- capture (section C): a coat whose pet the account no longer owns (refunded or revoked since the order was made), as
-- reserve_payment_order refuses a new one (pet-needed). An order already capturing is left to settle. ACL as 36-payments.sql states it.
create or replace function public.begin_payment_capture(order_id uuid, actor_id uuid default null) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare account uuid; o public.payment_orders%rowtype; p private.payment_provider_orders%rowtype; now_ms bigint; seasonal boolean; guard_end timestamptz;
  timed_skin boolean; sale_at timestamptz; refusal text;
begin
  select x.owner_id into account from public.payment_orders x where x.id=begin_payment_capture.order_id;
  if not found or (begin_payment_capture.actor_id is not null and account <> begin_payment_capture.actor_id) then
    return jsonb_build_object('ok',false,'code','not-found');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(account::text,0));
  select * into o from public.payment_orders x where x.id=begin_payment_capture.order_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  seasonal:=left(o.sku,12)='season-pass-';
  timed_skin:=private.is_event_skin_sku(o.sku);
  if o.environment is distinct from (select s.environment from public.payment_settings s where s.singleton)
    or (o.status <> 'open' and not ((seasonal or timed_skin) and o.status='capturing' and begin_payment_capture.actor_id is null)) then
    return jsonb_build_object('status',o.status);
  end if;
  -- A coupon can grant while capture is in progress. If PayPal reopens the order, check ownership again before another capture.
  -- bag_slots_committed counts capturing and pending orders, so this open order is not included.
  if o.status='open' and ((case when o.sku='bag-slots' then private.bag_slots_committed(account)>=(
      select catalog.max_per_account from public.paid_catalog catalog where catalog.sku=o.sku)
    else exists(select 1 from public.entitlements e where e.owner_id=account and e.sku=o.sku and e.status='active') end)
    or ((seasonal or timed_skin) and (
      not exists(select 1 from public.paid_catalog catalog_row where catalog_row.sku=o.sku
        and catalog_row.amount_minor=o.amount_minor and catalog_row.currency=o.currency)
      or exists(select 1 from public.payment_orders related_order where related_order.owner_id=account
        and related_order.sku=o.sku and related_order.environment=o.environment and related_order.status='review')))
    or (starts_with(o.sku,'coat:') and not private.owns_payment_look(account,split_part(o.sku,':',2)))) then
    now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
    update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
      closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
    return jsonb_build_object('status','cancelled');
  end if;
  select * into p from private.payment_provider_orders x where x.order_id=o.id for update;
  if p.provider_order_id is null then raise exception 'payable order % has no provider order', o.id; end if;
  if timed_skin then
    perform pg_advisory_xact_lock_shared(hashtextextended('cloudiator-cosmetic-events',0));
    sale_at:=private.cosmetic_event_now();
    refusal:=private.event_sale_refusal(p.cosmetic_event_id,sale_at);
    if refusal<>'allowed' then
      if o.status='capturing' then return jsonb_build_object('status','capturing'); end if;
      if refusal='expired' then
        now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
        update private.payment_provider_orders x set event_expired=true where x.order_id=o.id;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
        return jsonb_build_object('status','cancelled');
      end if;
      return jsonb_build_object('ok',false,'code',refusal);
    end if;
    if o.status='capturing' and p.event_capture_authorized_at_ms is null then
      return jsonb_build_object('status','capturing');
    end if;
    if p.event_capture_authorized_at_ms is null then
      update private.payment_provider_orders x
        set event_capture_authorized_at_ms=floor(extract(epoch from sale_at)*1000)::bigint where x.order_id=o.id;
    end if;
    if o.status='capturing' then
      return jsonb_build_object('status','capturing','providerOrderId',p.provider_order_id,'captureKey',p.capture_key,
        'amountMinor',o.amount_minor,'currency',o.currency);
    end if;
  end if;
  if seasonal then
    select season.claims_end_at into guard_end from private.season_passes season where season.access_sku=o.sku and season.status<>'draft';
    if guard_end is null or private.season_pass_now()>=guard_end then
      if o.status='open' then
        now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
        update public.payment_orders x set status='cancelled',updated_at_ms=greatest(x.updated_at_ms,now_ms),
          closed_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
        return jsonb_build_object('status','cancelled');
      end if;
      return jsonb_build_object('status',o.status);
    end if;
    if o.status='capturing' then
      return jsonb_build_object('status','capturing','providerOrderId',p.provider_order_id,'captureKey',p.capture_key,
        'amountMinor',o.amount_minor,'currency',o.currency);
    end if;
  end if;
  now_ms := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  update public.payment_orders x set status='capturing', updated_at_ms=greatest(x.updated_at_ms,now_ms) where x.id=o.id;
  return jsonb_build_object('providerOrderId',p.provider_order_id,'captureKey',p.capture_key,'amountMinor',o.amount_minor,
    'currency',o.currency);
end $$;
revoke all on function public.begin_payment_capture(uuid,uuid) from public,anon,authenticated;
grant execute on function public.begin_payment_capture(uuid,uuid) to service_role;

-- Latest source: 70-weapon-skins-dyes.sql (public.redeem_coupon). 2.0.7: a coat code without its pet is refused (pet-needed), using
-- nothing. ACL as 65-codes-season-rewards.sql states it.
create or replace function public.redeem_coupon(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare
  command jsonb:=input->'command'; raw_code text; digest bytea; request jsonb;
  prior public.operation_receipts%rowtype; gid uuid; coupon private.coupons%rowtype;
  wrong_code text; now_ms bigint; today bigint;
  max_slots smallint; free_slot smallint; redemption uuid; receipt uuid; capacity integer; result jsonb; dye boolean;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if jsonb_typeof(input) is distinct from 'object' or jsonb_typeof(command) is distinct from 'object'
    or operation_id is null or input-'command'<>'{}'::jsonb then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  raw_code:=command->>'code';
  if command-array['kind','operationId','code']<>'{}'::jsonb or command->>'kind' is distinct from 'redeem-coupon'
    or command->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(command->'code') is distinct from 'string' or raw_code collate "C" !~ '^[A-Za-z0-9 -]{4,40}$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  digest:=private.coupon_code_digest(raw_code);
  request:=jsonb_build_object('kind','redeem-coupon','operationId',operation_id);

  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select r.* into prior from public.operation_receipts r
    where digest is not null and r.owner_id=actor_id and r.operation_id=redeem_coupon.operation_id;
  if found then
    if prior.request is distinct from request or prior.request_digest is distinct from digest then
      return jsonb_build_object('ok',false,'code','conflict');
    end if;
    return prior.result;
  end if;

  -- No gladiator means a miss regardless of the code. Skip its lookup, including any wait on a matching row.
  select g.id into gid from public.gladiators g where g.owner_id=actor_id for no key update;
  if gid is not null then
    if digest is null then return jsonb_build_object('ok',false,'code','invalid'); end if;
    select c.* into coupon from private.coupons c where c.code_digest=digest for update;
  end if;
  -- Check expiry after the coupon lock. Both the ordinary miss and its limit decision come after classification.
  now_ms:=floor(extract(epoch from clock_timestamp())*1000)::bigint;
  if gid is null or coupon.id is null or coupon.expires_at_ms<=now_ms or coupon.revoked_at_ms is not null
    or coupon.redemptions>=coupon.max_redemptions then
    wrong_code:='not-found';
  elsif exists(select 1 from private.coupon_redemptions r where r.coupon_id=coupon.id and r.owner_id=actor_id) then
    wrong_code:='redeemed';
  end if;

  if wrong_code is not null then
    today:=private.planning_now_ms()/14400000;
    insert into private.coupon_failures as f(owner_id,game_day,failures) values(actor_id,today,1)
      on conflict (owner_id) do update set game_day=excluded.game_day,
        failures=case when f.game_day=excluded.game_day then f.failures+1 else 1 end
      where f.game_day<>excluded.game_day or f.failures<20;
    if not found then
      return jsonb_build_object('ok',false,'code','coupon-wrong-code-limit');
    end if;
    return jsonb_build_object('ok',false,'code',wrong_code);
  end if;
  dye:=starts_with(coupon.sku,'dye:') or starts_with(coupon.sku,'dye-pack:');
  if coupon.sku='bag-slots' then
    select p.max_per_account into strict max_slots from public.paid_catalog p where p.sku=coupon.sku;
    if private.bag_slots_committed(actor_id)>=max_slots then return jsonb_build_object('ok',false,'code','owned'); end if;
    select min(s)::smallint into free_slot from generate_series(1,max_slots) s
      where not exists(select 1 from public.entitlements e where e.owner_id=actor_id
        and e.sku=coupon.sku and e.slot=s and e.status='active');
  elsif dye then
    free_slot:=null;
  else
    if exists(select 1 from public.entitlements e where e.owner_id=actor_id and e.sku=coupon.sku and e.status='active') then
      return jsonb_build_object('ok',false,'code','owned');
    end if;
    -- 2.0.7: a coat code needs its pet, owned now, as a PayPal coat does. Not a wrong code: no miss is counted, and the code stays
    -- unused for when the pet is owned.
    if starts_with(coupon.sku,'coat:') and not private.owns_payment_look(actor_id,split_part(coupon.sku,':',2)) then
      return jsonb_build_object('ok',false,'code','pet-needed');
    end if;
    free_slot:=1;
  end if;

  redemption:=gen_random_uuid();
  receipt:=gen_random_uuid();
  update private.coupons c set redemptions=c.redemptions+1 where c.id=coupon.id;
  insert into private.coupon_redemptions(id,coupon_id,owner_id,redeemed_at_ms) values(redemption,coupon.id,actor_id,now_ms);
  if dye then
    perform private.grant_dyes(actor_id,coupon.sku,'coupon',null,redemption,null,now_ms);
  else
    insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
      values(actor_id,coupon.sku,free_slot,'coupon',redemption,now_ms);
  end if;
  -- SQL65: Winter Supporter is a title. The redeeming gladiator holds it once, written as a Winter pass claim writes it (source
  -- 'season-pass': the owner read admits only the sources it knows), and keeps wearing what it wore.
  if coupon.sku='winter-supporter' then
    insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,activity_id,source,detail)
      values(gid,'winter-supporter',now_ms,null,'season-pass',null)
      on conflict do nothing;
  end if;
  if not dye and (coupon.sku<>'bag-slots' or private.bag_slots_committed(actor_id)>=max_slots) then
    update public.payment_orders o set status='cancelled',updated_at_ms=greatest(o.updated_at_ms,now_ms),
      closed_at_ms=greatest(o.updated_at_ms,now_ms)
      where o.owner_id=actor_id and o.sku=coupon.sku and o.status in ('created','open');
  end if;
  capacity:=private.bag_capacity(gid);
  result:=jsonb_build_object('ok',true,'receiptId',receipt,
    'value',jsonb_build_object('sku',coupon.sku,'bagSlotsBought',(capacity-60)/10,'capacity',capacity));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,gid,request,digest,result);
  return result;
end $$;
revoke all on function public.redeem_coupon(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.redeem_coupon(uuid,uuid,jsonb) to service_role;

-- Latest source: 70-weapon-skins-dyes.sql (public.supporter_shop_v2). 2.0.7: the 2.0.3 client refuses items it does not know, so v2
-- hides the cats, the owl and the coats and their orders too (public.supporter_shop_v4 lists them). ACL as 41-skins.sql states it.
create or replace function public.supporter_shop_v2(actor_id uuid) returns jsonb
language sql stable security invoker set search_path='' as $$
  with owner_orders as not materialized (
    select o.id,o.sku,o.amount_minor,o.currency,o.status,o.created_at_ms,o.paid_at_ms,o.closed_at_ms
    from public.payment_orders o where o.owner_id=$1 and not private.is_event_skin_sku(o.sku)
      and not (starts_with(o.sku,'weapon-skin:') or starts_with(o.sku,'dye:') or starts_with(o.sku,'dye-pack:'))
      and not (o.sku in ('winged-cat','tabby-cat','owl') or starts_with(o.sku,'coat:'))
  )
  select jsonb_build_object(
    'checkout_enabled',(select s.checkout_enabled from public.payment_settings s where s.singleton),
    'catalog',coalesce((select jsonb_agg(jsonb_build_object('sku',k.sku,'amount_minor',k.amount_minor,'currency',k.currency,
      'renown_price',k.renown_price,'max_per_account',k.max_per_account) order by k.sort,k.sku collate "C")
      from public.paid_catalog k where not private.is_event_skin_sku(k.sku)
        and not (starts_with(k.sku,'weapon-skin:') or starts_with(k.sku,'dye:') or starts_with(k.sku,'dye-pack:'))
        and not (k.sku in ('winged-cat','tabby-cat','owl') or starts_with(k.sku,'coat:'))),'[]'::jsonb),
    'orders',coalesce((select jsonb_agg(to_jsonb(recent) order by recent.created_at_ms desc,recent.id desc)
      from (select * from owner_orders o order by o.created_at_ms desc,o.id desc limit 20) recent),'[]'::jsonb),
    'unresolved_orders',coalesce((select jsonb_agg(to_jsonb(unresolved) order by unresolved.created_at_ms desc,unresolved.id desc)
      from (select * from owner_orders o where left(o.sku,12)='season-pass-'
        and o.status in ('created','open','capturing','pending','review')
        order by o.created_at_ms desc,o.id desc limit 20) unresolved),'[]'::jsonb))
    where $1 is not null
$$;

-- The daily action cap counts set-pet, report-pet and find-fox (SQL34 A1: tests/db/action-cap.test.ts keeps this list equal to the Edge
-- function's RECEIPTED_KINDS). Restated from its latest source, 72-gifts.sql, with the three added in their sorted places; nothing else
-- changes. Its ACL is restated as 34-items.sql and 36-payments.sql grant it.
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['accept-quest','answer-dungeon-party-invite','block-player','build-home','buy-back','buy-bag-slots','buy-dye','buy-listing','buy-shop',
    'cancel-build','cancel-deep','cancel-dungeon-party','cancel-dungeon-party-invite','cancel-friend-request','cancel-listing','cancel-raid','cancel-spar-invite',
    'change-appearance','claim-daily-reward','claim-gift','claim-season-day','claim-season-reward','claim-welcome-gift',
    'create-character','create-dungeon-party','create-listing','decline-home-invite',
    'discard-item','drink-stamina-potion','edit-day-schedule','edit-home-trophy','edit-schedule','find-fox','finish-quest','forge-upgrade',
    'invite-to-dungeon-party','leave-dungeon-party','plan-deep','plan-solo-raid','queue-build','redeem-coupon','remove-friend','report-pet',
    'respond-to-friend-request',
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
