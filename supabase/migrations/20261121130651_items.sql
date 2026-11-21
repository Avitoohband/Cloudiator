-- Supabase CLI 2.120.0, db pull items --local --schema public,private --diff-engine pg-delta --yes.
-- Generated from supabase/sql/34-items.sql on M01-M39. Completed from the source: its statements in its order. The draft dropped
-- the two title triggers and the views public.owner_state and public.public_profile_reads (then recreated both views, restating
-- their ACLs), wrote the CHECKs used between 1 and 1000, units between 1 and 30 and drunk between 1 and 2 as their deparsed ANDs,
-- added the four foreign keys, the index, the three triggers and the three policies after the functions, restated the new tables'
-- and new functions' grants role by role, and left out the tables' other revokes, the restated functions' (unchanged) ACLs, the
-- projection backfill (select public.refresh_projections()) and the schema reload. The 26 function bodies (11 new, 15 restated)
-- equal the source's, character for character; the views are the source's, replaced in place (their ACLs kept). Supabase owns
-- the transaction.
SET local check_function_bodies = off;

-- Patch 2.0 (M40): items. Reapplicable on M39 for local iteration (create table if not exists, add column if not exists, drop policy
-- or trigger if exists, create or replace); deploy only the separately generated migration M40, completed from this file (committed
-- M01-M39 are immutable). Local only: M40 is generated after M39, and the hosted push, the game-command, game-info and game-worker
-- deploys and the 2.0 client each wait for Avi's go (the release order goes in the M40 record, docs/operations/migrations.md). Plan
-- docs/superpowers/plans/2026-11-17-2.0-items.md ("Global Constraints") with Avi's decisions of 2026-11-17. Each task appends its
-- section here and its paragraph to this header. Every function is security invoker with an empty search path, and each restated
-- function is copied from its latest source and changed only as its section says (same signature, language, volatility, invoker mode,
-- revokes and grants). No game number, price, fee, limit, reward or rule changes beyond what a section names.
--
-- A1. The daily action cap (Task 4; the S-01 residual of docs/security/2026-11-16-security-fixes.md, "Open item, durable-write budget";
--    Avi, 2026-11-17: "Yes, generous cap"). Every receipted player command wrote one permanent receipt per call with no budget beyond
--    the shared 60 a minute. Now an account may write at most 1,000 receipts of player commands per game day
--    (floor(private.planning_now_ms() / 14,400,000), the free changes' game day):
--    - private.command_days keeps each account's game day and how many it used (1 to 1,000), one row per account, deleted with it (on
--      delete cascade): backend only (row security on, a backend_only policy for service_role as private.free_changes has; SELECT,
--      INSERT and UPDATE for service_role, nothing for any client role). A player table, kept.
--    - private.charge_command_day(actor_id) is private.charge_free_change's upsert (32-security-fixes.sql) with 1,000: it counts one
--      (a new or other game day starts again at 1) and answers true, or answers false at 1,000 and writes nothing.
--    - private.receipted_command_kinds() lists the kinds of the receipted player commands, sorted: every kind the game-command Edge
--      function serves but presence and the two read marks (RECEIPTED_KINDS, backend/commands.ts; tests/db/action-cap.test.ts keeps
--      the two lists equal, so a new receipted command joins both). Immutable SQL.
--    - private.cap_receipted_commands(), a BEFORE INSERT trigger on public.operation_receipts: a receipt whose request kind is in that
--      list is charged to its owner_id; over the budget it raises SQLSTATE CLCAP ('action-limit'), which rolls the whole command back
--      (its receipt, wallet, items, ledger and free-change charge), and every receipted Edge database call answers it as
--      {ok:false, code:'action-limit'} (HTTP 409), shown as "Too many actions today. Try again tomorrow." No player command catches
--      the exception (only create_gladiator catches unique_violation). A receipted refusal (a stale edit-schedule's conflict) counts;
--      a replay of an existing receipt (answered before any insert), a receipt-less command (presence, the read marks, a free change
--      that changes nothing, every refusal written without a receipt) and a system receipt (activity-settlement, market-sale,
--      season-award, economy-cut: kinds outside the list) are never charged. The free changes keep their own 200 a game day
--      (daily-limit); a free change is charged to both budgets.
--    The three functions are security invoker with an empty search path, EXECUTE for service_role only (a guard's grants, as
--    private.guard_receipt's); the trigger fires for any inserting role, the operator's included.
--
-- A2. Game Info document size (Task 1). private.valid_game_info_document(tab, document) is restated from 27-game-info-guides.sql (its
--    latest source; 28-33 do not restate it) with one change: a document may hold 24,000 bytes of document::text on both tabs, the
--    Wiki and Future Updates (from 14,000; the Wiki draft held 13,935 bytes of jsonb text when the plan was written). The 40-entry
--    limit, the 80-character titles, the 4,000-character bodies and every other rule stay. Its owner, language, immutability, invoker
--    mode and empty search path are kept, and its revokes and grants are restated from 26-game-info.sql (EXECUTE for service_role
--    only). The checks of private.game_info_drafts and public.game_info_reads call it, so a draft and its published copy may both hold
--    the larger document; every existing row is within the old limit and stays valid. The game-info Edge function reads a request
--    body of up to 32,768 bytes (GAME_INFO_BODY_LIMIT, backend/game-info.ts: a 24,000-byte document and its envelope); game-command
--    keeps 16,384 (readCommandBody's default, backend/http.ts).
--
-- B1. Potions in the bag (Task 5; Avi, 2026-11-17: the batch-2 design as drawn). The Healer sells the stamina potion (20 gold) and the
--    health potion (15 gold), both tier 1, common, tradable, origin shop, from level 1 (CATALOG_V1.potions, domain/potions.ts), 10 to a
--    bag slot, and an NPC buys them back for 8 and 6 gold each. Potions stack like salvage, so every path that assumed salvage was the
--    only stack is restated from its latest source:
--    - private.guard_inventory_item (04-inventory-shops.sql; no later source restates it): a row's quantity may change for salvage and
--      the two potions (not only salvage), and a potion row holds a whole 1 to 10. Everything else as before (B5, Task 6, adds the
--      upgrade rule to this copy).
--    - private.apply_inventory_plan (04-inventory-shops.sql; no later source restates it): a stacked entry may target an unreserved,
--      not-pending stack that is salvage (up to 999 in all) or a potion (up to 10 in all), its own catalog id's limit; a retained
--      potion row holds a whole 1 to 10.
--    - private.inventory_command (28-feedback-buyback.sql; 29-33 do not restate it): a buy-shop of a potion is 1 to 10 units (else
--      invalid). The bag's 60 slots count the rows the purchase opens, not its units: SQL counts, under the locks, the room in that
--      potion's open stacks (v1, unreserved, not pending, under 10) and the rows the rest needs (10 a row); a purchase that opens a row
--      the bag does not have is inventory-full, and a top-up that opens none is allowed in a full bag (ruling R10). Its plan (the
--      backend's, planInventoryGrant) must hold exactly the units bought: rows of that potion plus top-ups of that potion's stacks, no
--      overflow money. A sell-item of a potion requires the preparation's unit value 8 (stamina) or 6 (health), SQL34's literals of
--      CATALOG_V1.potions' npcSellValue, else unavailable with no receipt (a constant out of step, as salvage's rules version); like
--      salvage it writes no public.npc_sales row (no buy back). A discard or sale of part of a stack works as for salvage. Gear, salvage
--      and the banner are unchanged.
--    - The titles_on_item and titles_on_item_move triggers (22-titles.sql; no later source restates them) skip both potions as they
--      skip salvage: a potion earns no item first and no item title (public.item_firsts' catalog-id check admits gear ids only).
--    The worker's settlement grant (planInventoryGrant, Task 2) and apply_inventory_plan's baseline (each item id with its quantity)
--    already read a bag holding potion stacks; an expedition's loot never stacks into a potion.
--
-- B2. The stamina drink (Task 5). A stamina potion gives +30 stamina up to the maximum, at most 2 a game day (floor(private.
--    planning_now_ms() / 14,400,000), the action cap's and the free changes' game day: 4 hours, 3 slots), decided wholly in SQL:
--    - public.stamina_potion_days: one row per gladiator that has drunk: the game day of its last drink and how many it drank that day
--      (1 or 2). Row security on; a signed-in player reads its own gladiator's row (owner_read, public.daily_rewards' recipe); the
--      backend reads, inserts and updates it through public.drink_stamina_potion; no client role writes. It goes with the gladiator.
--    - public.drink_stamina_potion(actor_id, operation_id, input): the command drink-stamina-potion, exactly {kind, operationId},
--      shaped like public.claim_daily_reward (33-daily-reward.sql). Each refusal writes nothing; a success writes the receipt, one unit
--      off the first unreserved, not-pending stamina-potion stack by item id (deleted at 0), the stamina and the day row. No ledger row.
--      Backend only (EXECUTE for service_role). A day row dated after today (the clock stepped backwards) counts as today's drinks,
--      and a drink keeps the later of the row's day and today, so a step back never adds a drink (Task 6, folded in from Task 5's
--      review: claim_daily_reward's claim_day >= today, 33-daily-reward.sql).
--    - public.owner_state restated from 33-daily-reward.sql (its latest source) with one key, staminaPotions: the drinks of the read's
--      game day (by statement_timestamp(), as dailyReward; a row dated after it counts as its, as the drink counts it) and when the
--      next game day starts; and (B3, Task 9b) healthPotionsSetAside.
--
-- B3. The health potion in fights (Task 9; Avi, 2026-11-17, Q1: drunk by the gladiator itself in every fight while it holds potions).
--    The build carries the share like the stance, each activity freezes it with the potions held at its cutoff, the fights drink them
--    (Task 7's potion event, Task 8's v3 executors) and settlement takes what was drunk. SQL34 relies on nothing of SQL35 or SQL36; SQL35
--    restates these functions from here (rulings R2, R15, R16). Each restated function is copied from its latest source and changed only
--    as said here:
--    - private.planning_command (24-dungeons.sql; 25-33 do not restate it): queue-build accepts an optional healthPotionBelow, one of 0
--      (never), 25, 40 and 60, else invalid; the queued build carries it, else the current build's, else 40.
--    - private.frozen_health_potion(gid, rules_version), new (stable): null under v1 and v2, for the current build's share 0 (a build
--      without one is 40), or with no health-potion unit held in an unreserved stack outside a pending build (a listed stack is
--      reserved); else {belowPercent, count} (domain FrozenHealthPotion).
--    - private.boundary_snapshot (24-dungeons.sql): a human gladiator's activity snapshot gains healthPotion, frozen at the cutoff, only
--      when that is not null (never a null key; never a bot's).
--    - private.prepare_activity_jobs (24-dungeons.sql): the Arena bout input's sides and the dungeon run input's human seats carry their
--      activity snapshot's healthPotion when it has one, and private.tournament_graph (09-tournaments.sql; no later source restates it)
--      gives each entrant the same: the key only then, never null. The SQL pairing input never carries it, so a bracket's entries keep
--      the five keys private.valid_bracket takes. private.accept_dungeon_result (24-dungeons.sql) compares a run's job input with those
--      same seats (it compared the stored seats, which would refuse every run carrying a potion).
--    - private.safe_battle_log (05-expeditions.sql; no later source restates it) and private.safe_party_log (24-dungeons.sql) accept the
--      potion event: exactly kind, sequence, elapsedMs, drinkerId, belowPercent, healthBefore and healthAfter; the drinker a participant
--      (in a party log a unit of side 0); belowPercent 25, 40 or 60; 0 < healthBefore; healthBefore * 100 < belowPercent * its
--      maxHealth; healthBefore < healthAfter <= maxHealth; at most one a drinker. A party log bounds a unit's final health by its
--      maximum, and by its starting health unless it drank, and holds at most 9,361 events besides the drinks (the v2 maximum, one
--      more for each drinking unit; the client's reader, src/lib/api/reads.ts, keeps the same cap). All else is unchanged.
--    - private.activity_potions_drunk(activity_id), new (stable): the potion events whose drinkerId is the activity's gladiator id in
--      its stored logs (the expedition plan's encounters, the Arena results of every side row of the activity, the bout results of its
--      tournament entry's tournament, the fights of its dungeon run).
--    - private.consume_health_potions(gid, drunk), new: takes least(drunk, held) units from the unreserved health-potion stacks outside a
--      pending build in item-id order (an emptied stack is deleted) and answers the units taken.
--    - private.settle_activity_core (24-dungeons.sql): for a human's expedition, Arena, tournament or dungeon, after the settlement is
--      computed (the reward plan's inventory baseline held) and before its receipt, takes the activity's drinks. The units the fights
--      may drink cannot leave the bag before it (Task 9b, below), and the settlement never fails over the potions held.
--    The three new functions are security invoker with an empty search path, EXECUTE for service_role only.
--    Task 9b (Avi, 2026-11-21, "Set aside at cutoff"; it closes the list-and-cancel loophole of Task 9's review, where a stack listed after
--    the cutoff was skipped by the settlement and given back by a cancel): the potions a fight may drink are set aside from the cutoff
--    until its activity ends.
--    - public.potion_set_asides (created at the end of B1, since B2's owner read sums it): one row per activity, its gladiator and the
--      units set aside (1 to 30). Row security on; a signed-in player reads its own gladiator's rows (owner_read, public.
--      stamina_potion_days' recipe: the owner read is an invoker view); the backend selects, inserts, updates and deletes them; no client
--      role writes. A row goes with its activity (on delete cascade); the gladiators cascade empties it in local tests.
--    - private.health_potion_most(kind, rounds), new (immutable): the most an activity's fights can drink: an Expedition 3 (its
--      encounters), a dungeon run 4 (its fights), the Arena 1 (its one bout; SQL35's three-bout evenings restate it to 3), a tournament
--      its bracket's rounds (30, the most private.valid_bracket accepts, while they are not known); Training, Rest and anything else 0.
--    - private.boundary_snapshot: the frozen count is min(held, the most of the requested kind); an Arena choice on a tournament evening
--      (private.economy_tournament_slot) by a gladiator opted in at the cutoff may enter a bracket, so its most is the greater of a bout's
--      and a bracket's. Ruling: the frozen count is the units set aside (the domain never drinks more than an activity's fights allow,
--      so the fights are unchanged), and a most of 0 freezes nothing (no key). Those units are set aside (one row per activity: a member
--      that already has its activity is skipped, and the insert does nothing on a second row).
--    - private.prepare_activity_jobs (phase 8): the set-aside keeps only the most of the resolved kind (a bracket's real rounds, one
--      Arena bout) and goes when that is 0 (a fallback to Rest). The player cannot act in between (its commands answer processing until
--      the slot starts). The frozen count stays as frozen.
--    - private.settle_activity_core: the activity's set-aside goes after its drinks are taken, however its settlement ends (a grant, a
--      checkpoint already written, a bot's). public.activities moves only from preparing to active to completed, and only this
--      settlement completes one: no activity is cancelled or refunded, so there is no other end to release at.
--    - private.health_potion_spare(gid), new (stable): the health-potion units in unreserved stacks outside a pending build less the
--      units set aside. private.inventory_command (sell-item, discard-item) and private.market_command (create-listing, which lists a
--      whole stack) answer conflict, with a receipt as their other refusals, when they would take more health-potion units than that.
--      Stamina potions, other items, the stamina drink, purchases, buy back and a listing's cancel are unchanged; public.salvage_item
--      never takes a potion (invalid).
--    - public.owner_state (B2's restatement) gains healthPotionsSetAside, the sum of the gladiator's set-aside units (0 when none).
--    Both new functions are security invoker with an empty search path, EXECUTE for service_role only.
--
-- B4. Salvage (Task 6; Avi, 2026-11-17: "salvage 1/2/3 for item level 1/5/10, +1 uncommon, +2 rare, account-bound gear included, one
--    confirm"). public.salvage_item(actor_id, operation_id, input): the command salvage-item, exactly {kind, operationId, itemId} (the
--    item id lowercase, as the game-command Edge function sends it), shaped like public.drink_stamina_potion (B2): unauthenticated;
--    invalid; the account lock; the receipt replay (another body is conflict); the shape; the gladiator for update (not-found);
--    processing while behind; every item by id for update. Then the gladiator's item by id (not-found); salvage, a potion or anything
--    else that is not CATALOG_V1 gear (template:tier:kind) is invalid; any reservation (worn, pending or listed) or a
--    pending_build_items row is conflict. The units are 1, 2, 3 for item level 1, 5, 10, plus 1 for uncommon and 2 for rare (a renown
--    variant counts by level only), plus the salvage the weapon's upgrades cost (Avi, 2026-11-17, "Refund upgrade salvage":
--    +1 2, +2 6, +3 12): SQL34's literals of SALVAGE_YIELD and upgradeRefund (domain/forge.ts; tests/db/forge.test.ts compares the
--    level/rarity yield for every catalog item and the refund at +2 and +3); account-bound gear salvages too. The item is deleted; the first v1 salvage stack by item id that is
--    unreserved, outside a pending build and under 999 (CATALOG_V1.salvage.stackLimit) takes what it can, and the rest opens one
--    salvage item (origin expedition, tradable, CATALOG_V1.salvage's stats, as claim_daily_reward writes one) in the freed slot.
--    Ruling R10: when those units need a row and the bag without the salvaged item still holds 60 or more, inventory-full before any
--    write (unreachable while the guard keeps every bag at 60 or fewer; a later bag size restates this function). Each refusal writes
--    nothing; a success writes the receipt (the command as sent and its digest) and no ledger row. Result {ok:true, receiptId,
--    value:{itemId, salvage, salvageOwned}}: the units, and the sum of all the gladiator's salvage stacks after (listed ones too).
--    Backend only (EXECUTE for service_role).
--
-- B5. The forge (Task 6; Avi, 2026-11-17: "the Forge upgrades weapons only, +1 to +3 for salvage 2, 4, 6"). An upgrade is the key
--    upgrade (a whole 1 to 3; absent is +0) on the weapon's item JSON. Its stats stay as rolled: the damage an upgrade adds is RULES_V3
--    data, read through forgeDamage (ruling R3), so v1 and v2 fights ignore it. It stays with the weapon through wear, listing,
--    purchase, NPC sale (the price is the plain weapon's) and buy back.
--    - public.forge_upgrade(actor_id, operation_id, input): the command forge-upgrade, exactly {kind, operationId, itemId}, in
--      salvage_item's frame. The gladiator's item by id (not-found); not a weapon (CATALOG_V1's sword, axe, spear or bow) or already
--      +3 is invalid; a listed weapon is conflict (a worn or pending one upgrades and fights with it from its next fight). The cost is
--      2, 4, 6 salvage for +1, +2, +3 (FORGE.salvageCosts, compared by the same test); the spendable salvage is the sum of the
--      gladiator's unreserved salvage stacks outside a pending build; short is insufficient-funds. The cost is taken from those
--      stacks in item-id order (an emptied stack is deleted) and the upgrade rises by 1. Each refusal writes nothing; a success
--      writes the receipt and no ledger row. Result {ok:true, receiptId, value:{itemId, upgrade, salvageSpent, salvageLeft}}:
--      salvageLeft is the spendable salvage after. Backend only (EXECUTE for service_role).
--    - private.guard_inventory_item (B1's copy) gains: the unchanged-key comparison also leaves out upgrade; an upgrade is a whole 1
--      to 3 on a weapon only (on insert too, so a buy back restores one), and an update may only add it at 1 or raise it by exactly 1,
--      never lower or remove it, even the operator's.
--    - private.guard_reserved_item (02-build-schedule.sql; no later source restates it): a worn or pending item (an equipment or
--      pending-build reservation, or a pending_build_items row) may change its upgrade alone (every other key but the reservation
--      equal); a listed item still changes nothing but its reservation, and no reserved item is deleted or moved.
--    - private.market_command (32-security-fixes.sql; 33 does not restate it): a listing's public offer item (public.market_offers,
--      read through public.market_offer_reads) carries upgrade when the listed item has one. Nothing else changes here (B3's Task 9b
--      adds its set-aside guard).
--
-- B6. Showoff and upgrade data in the public profile (Task 10; Avi, 2026-11-17: the Showoff card and the forge's upgrades on the public
--    profile). public.public_profiles gains titles (jsonb, default '[]') and achievements (jsonb, null until projected). private.
--    project_character is restated from 24-dungeons.sql (its latest source) with two changes: a worn item on the profile card carries
--    its upgrade (1 to 3) when it has one; and the profile upsert writes titles, the gladiator's earned title ids from
--    public.gladiator_titles sorted by id (never the award time, source, detail or progress), and achievements, {arenaWins,
--    dungeonClears, expeditionsWon, bestTournament} from public.title_counters (arena-wins, dungeon-clears, expeditions-won, 0 when
--    absent; bestTournament 1 when tournament-wins >= 1, else 2 when tournament-finals >= 1, else null), through the insert, the
--    conflict update and the distinct-from comparison. public.public_profile_reads is restated from 22-titles.sql with titles and
--    achievements added to the profile object. The section ends with public.refresh_projections(), so every existing profile is
--    filled once. A counter alone does not republish (as before); the settlement's activity and title rows do, at commit.
--
-- Lock order: A1 adds no lock of its own: every player command takes its account lock (pg_advisory_xact_lock(hashtextextended(actor_id::
-- text,0))) before it writes its receipt, so the trigger's upsert of that account's one private.command_days row runs under it, last
-- (a buy-listing holds both accounts' locks and charges only the buyer; the seller's market-sale receipt charges nothing). A2 replaces
-- one function and takes no row lock. B1 keeps inventory_command's and apply_inventory_plan's order (the account lock, the gladiator,
-- the wallet, the items by id); the potion room count reads items already locked. B2's drink takes the account lock, reads its
-- receipt, then locks the gladiator row, the items by id and last the gladiator's stamina_potion_days row (claim_daily_reward's order
-- without the wallet, which a drink does not touch). B3's freeze reads under boundary_snapshot's account lock, and its spend
-- runs inside settle_activity_core after its locks (the account, the gladiator, the wallet, the items by id). Task 9b's set-aside row of
-- an activity is written under boundary_snapshot's account lock, trimmed under boundary_start's (prepare_activity_jobs), deleted under
-- settle_activity_core's and read by inventory_command and market_command under theirs; it takes no lock of its own. B4's salvage and B5's forge
-- take the account lock, read their receipt, then lock
-- the gladiator row and its items by id (inventory_command's order without the wallet, which neither touches). B5's market_command
-- keeps its order (both accounts' locks in gladiator order for a purchase), and the guards take no lock of their own.


-- A1. The daily action cap.

-- One row per account that has sent a receipted command: the game day it counts and how many it used.
create table if not exists private.command_days (
  owner_id uuid primary key references auth.users(id) on delete cascade,
  game_day bigint not null check (game_day >= 0),
  used integer not null check (used between 1 and 1000)
);
alter table private.command_days enable row level security;
revoke all on private.command_days from public, anon, authenticated, service_role;
grant select, insert, update on private.command_days to service_role;
drop policy if exists backend_only on private.command_days;
create policy backend_only on private.command_days to service_role using (true) with check (true);

-- private.charge_command_day(actor_id): counts one receipted command for the account in the current game day (planning time /
-- 14,400,000, whole days from 0), answering true; with no row, or a row of another game day, the count starts again at 1. At 1,000 it
-- answers false and writes nothing. Its caller (the receipt trigger) runs under the command's account lock.
create or replace function private.charge_command_day(actor_id uuid) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
declare today bigint:=private.planning_now_ms()/14400000;
begin
  insert into private.command_days as d(owner_id,game_day,used) values(charge_command_day.actor_id,today,1)
    on conflict (owner_id) do update set game_day=excluded.game_day,used=case when d.game_day=excluded.game_day then d.used+1 else 1 end
    where d.game_day<>excluded.game_day or d.used<1000;
  return found;
end $$;
revoke all on function private.charge_command_day(uuid) from public,anon,authenticated;
grant execute on function private.charge_command_day(uuid) to service_role;

-- The receipted player commands' kinds, sorted: RECEIPTED_KINDS (supabase/functions/_shared/backend/commands.ts). A new receipted
-- command is added to both (tests/db/action-cap.test.ts compares them).
create or replace function private.receipted_command_kinds() returns text[]
language sql immutable security invoker set search_path='' as $$
  select array['buy-back','buy-listing','buy-shop','cancel-build','cancel-listing','change-appearance','claim-daily-reward',
    'create-character','create-listing','discard-item','drink-stamina-potion','edit-day-schedule','edit-schedule','forge-upgrade',
    'queue-build','salvage-item','sell-item','send-feedback','set-tournament-opt-in','wear-title']::text[]
$$;
revoke all on function private.receipted_command_kinds() from public,anon,authenticated;
grant execute on function private.receipted_command_kinds() to service_role;

-- Before a receipt is written: a player command's receipt is charged to its account, and over the day's 1,000 the command fails whole
-- with SQLSTATE CLCAP (the Edge function's action-limit). Nested IFs: only a listed kind is ever charged.
create or replace function private.cap_receipted_commands() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.request->>'kind' = any(private.receipted_command_kinds()) then
    if not private.charge_command_day(new.owner_id) then
      raise exception 'action-limit' using errcode = 'CLCAP';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.cap_receipted_commands() from public,anon,authenticated;
grant execute on function private.cap_receipted_commands() to service_role;
drop trigger if exists cap_receipted_commands on public.operation_receipts;
create trigger cap_receipted_commands before insert on public.operation_receipts
  for each row execute function private.cap_receipted_commands();

-- A2. Game Info document size.

create or replace function private.valid_game_info_document(tab text, document jsonb) returns boolean
language plpgsql immutable security invoker set search_path='' as $$
declare
  entry jsonb;
  entry_id text;
  seen_ids text[] := array[]::text[];
begin
  if tab is null or tab not in ('wiki', 'future') or jsonb_typeof(document) is distinct from 'object'
    or jsonb_typeof(document->'entries') is distinct from 'array' or octet_length(document::text) > 24000 then
    return false;
  end if;
  if jsonb_array_length(document->'entries') > 40 then return false; end if;
  if document - 'entries' <> '{}'::jsonb then return false; end if;

  for entry in select value from jsonb_array_elements(document->'entries') loop
    if jsonb_typeof(entry) is distinct from 'object'
      or jsonb_typeof(entry->'id') is distinct from 'string'
      or jsonb_typeof(entry->'title') is distinct from 'string'
      or jsonb_typeof(entry->'body') is distinct from 'string' then return false; end if;
    if entry - array['id', 'title', 'body', 'patch', 'video', 'videoLength'] <> '{}'::jsonb
      or char_length(entry->>'title') > 80 or (entry->>'title') !~ '[^[:space:]]'
      or char_length(entry->>'body') > 4000 or (entry->>'body') !~ '[^[:space:]]' then return false; end if;
    if entry ? 'patch' and (tab <> 'future' or jsonb_typeof(entry->'patch') <> 'string'
      or (entry->>'patch') !~ '^(0|[1-9][0-9]{0,2})[.](0|[1-9][0-9]{0,2})([.][1-9][0-9]{0,2})?$') then return false; end if;
    if entry ? 'video' and (tab <> 'wiki' or jsonb_typeof(entry->'video') <> 'string'
      or (entry->>'video') !~ '^https://((www[.])?youtube[.]com/watch[?]v=|youtu[.]be/)[A-Za-z0-9_-]{11}$') then return false; end if;
    if entry ? 'videoLength' and (not (entry ? 'video') or jsonb_typeof(entry->'videoLength') <> 'string'
      or (entry->>'videoLength') !~ '^([0-9]|[1-5][0-9]):[0-5][0-9]$') then return false; end if;
    entry_id := entry->>'id';
    if entry_id !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(entry_id) > 48 or entry_id = any(seen_ids) then
      return false;
    end if;
    seen_ids := array_append(seen_ids, entry_id);
  end loop;
  return true;
end $$;
revoke all on function private.valid_game_info_document(text,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.valid_game_info_document(text,jsonb) to service_role;

-- B1. Potions in the bag.

-- private.guard_inventory_item: 04-inventory-shops.sql's (no later source restates it), changed only so that a potion's quantity may
-- change as salvage's does, and a potion row holds a whole 1 to 10; and (B5) a weapon's upgrade is a whole 1 to 3 that an update may
-- only add at 1 or raise by exactly 1.
create or replace function private.guard_inventory_item() returns trigger language plpgsql security invoker set search_path='' as $$
begin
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
    if (new.item->>'upgrade')::numeric not in (1,2,3) or coalesce(new.item->>'catalogId','') !~ '^(sword|axe|spear|bow):' then
      raise exception 'immutable item';
    end if;
  end if;
  if tg_op='INSERT' or new.gladiator_id<>old.gladiator_id then
    -- All production callers already hold the sorted account/character locks (including future market transfers).
    perform 1 from public.gladiators where id=new.gladiator_id for update;
    if (select count(*) from public.item_instances where gladiator_id=new.gladiator_id)>=60 then raise exception 'inventory full'; end if;
  end if;
  return new;
end $$;

-- private.apply_inventory_plan: 04-inventory-shops.sql's (no later source restates it), changed only so that a stacked entry may target
-- a potion stack (10 in all) as well as a salvage stack (999 in all), and a retained potion row holds a whole 1 to 10.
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
    or jsonb_typeof(plan->'overflowMoney') is distinct from 'number' then raise exception 'invalid inventory plan'; end if;
  peak:=(prepared->>'peakStrength')::numeric;
  if peak<g.peak_strength or peak>9007199254740991 or trunc(peak*100)<>peak*100
    or (plan->>'overflowMoney')::numeric not between 0 and 9007199254740991
    or trunc((plan->>'overflowMoney')::numeric)<>(plan->>'overflowMoney')::numeric then raise exception 'invalid inventory plan'; end if;
  select count(*) into total from public.item_instances where gladiator_id=gid;
  if total+jsonb_array_length(plan->'retained')>60 then return null; end if;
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
  return jsonb_build_object('itemIds',ids,'overflowMoney',plan->'overflowMoney','overflow',plan->'overflow','peakStrength',peak);
end $$;

-- private.inventory_command: 28-feedback-buyback.sql's (no later source restates it), changed only for the two potions: a purchase of
-- 1 to 10 that counts the rows it opens against the 60 slots and whose plan holds exactly the units bought, a sale at 8 or 6 gold a
-- unit (else unavailable, no receipt) and no buy-back snapshot; and (B3, Task 9b) a sale or discard of more health-potion units than
-- private.health_potion_spare is conflict.
create or replace function private.inventory_command(actor_id uuid, operation_id uuid, input jsonb, kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; w public.wallets%rowtype; item jsonb; offer jsonb; result jsonb; applied jsonb;
  receipt uuid:=gen_random_uuid(); err text; quantity bigint; cost numeric; money_delta bigint:=0; renown_delta bigint:=0;
  remaining bigint; available numeric; target uuid; unit_value numeric;
  prepared_version text; active_version text; sold_ms bigint; potion boolean; room bigint; new_rows bigint;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=inventory_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text
    or jsonb_typeof(c->'quantity') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if (c->>'quantity')::numeric not between 1 and 999 or trunc((c->>'quantity')::numeric)<>(c->>'quantity')::numeric
    then return jsonb_build_object('ok',false,'code','invalid'); end if;
  quantity:=(c->>'quantity')::bigint;
  if kind='buy-shop' then
    if (select count(*) from jsonb_object_keys(c))<>5 or not(c ?& array['kind','operationId','catalogId','catalogVersion','quantity'])
      or jsonb_typeof(c->'catalogId') is distinct from 'string' or jsonb_typeof(c->'catalogVersion') is distinct from 'string'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
  elsif kind in ('sell-item','discard-item') then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','itemId','quantity'])
      or jsonb_typeof(c->'itemId') is distinct from 'string' or c->>'itemId' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(c->>'itemId')::uuid;
  else return jsonb_build_object('ok',false,'code','invalid'); end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  if g.processed_slot_index<private.planning_now_ms()/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  select * into w from public.wallets where gladiator_id=g.id for update;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  if kind='buy-shop' and c->>'catalogId'='banner' then
    offer:=prep->'offer';
    if quantity<>1 or prep->'cosmetic' is distinct from 'true'::jsonb or c->>'catalogVersion'<>'v1'
      or offer->>'catalogId' is distinct from 'banner' or offer->>'catalogVersion' is distinct from 'v1'
      or offer->>'currency' is distinct from 'renown' or jsonb_typeof(offer->'unitPrice') is distinct from 'number' then err:='invalid';
    elsif exists(select 1 from public.owned_cosmetics where gladiator_id=g.id and catalog_id='banner') then err:='conflict';
    else
      cost:=(offer->>'unitPrice')::numeric;
      select w.renown-coalesce(sum(r.renown),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
      if cost not between 1 and 9007199254740991 or trunc(cost)<>cost then err:='invalid';
      elsif cost>available then err:='insufficient-funds';
      else
        insert into public.owned_cosmetics(gladiator_id,catalog_id,catalog_version) values(g.id,'banner','v1');
        renown_delta:=-cost::bigint;
        result:=jsonb_build_object('cosmeticId','banner','catalogVersion','v1','renownDebit',cost,'moneyDebit',0,'bound',true);
      end if;
    end if;
  elsif kind='buy-shop' then
    offer:=prep->'offer';
    -- SQL34 B1: a potion's units fill that potion's open stacks (v1, unreserved, not pending, under 10) first, then rows of 10.
    potion:=c->>'catalogId' in ('stamina-potion','health-potion');
    if potion then
      select coalesce(sum(10-(i.item->>'quantity')::integer),0) into room from public.item_instances i where i.gladiator_id=g.id
        and i.item->>'catalogId'=c->>'catalogId' and i.item->>'catalogVersion'='v1' and i.item->'reservation'='null'::jsonb
        and (i.item->>'quantity')::integer<10 and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
      new_rows:=(greatest(0,quantity-room)+9)/10;
    end if;
    if prep is null or prep='null'::jsonb or jsonb_typeof(offer) is distinct from 'object'
      or offer->>'catalogId' is distinct from c->>'catalogId' or offer->>'catalogVersion' is distinct from c->>'catalogVersion'
      or offer->>'currency' not in ('money','renown') or jsonb_typeof(offer->'unitPrice') is distinct from 'number'
      or jsonb_typeof(offer->'requiredLevel') is distinct from 'number' or (potion and quantity>10) then err:='invalid';
    elsif (offer->>'requiredLevel')::numeric>g.level or (offer->>'unitPrice')::numeric not between 1 and 9007199254740991
      or trunc((offer->>'unitPrice')::numeric)<>(offer->>'unitPrice')::numeric then err:='invalid';
    elsif not potion and (select count(*) from public.item_instances where gladiator_id=g.id)+quantity>60 then err:='inventory-full';
    -- The bag counts the rows a potion purchase opens, not its units: a top-up that opens none fits a full bag (ruling R10).
    elsif potion and new_rows>0 and (select count(*) from public.item_instances where gladiator_id=g.id)+new_rows>60 then err:='inventory-full';
    else
      cost:=(offer->>'unitPrice')::numeric*quantity;
      if cost>9007199254740991 then err:='invalid';
      else
        select (case when offer->>'currency'='money' then w.money else w.renown end)
          -coalesce(sum(case when offer->>'currency'='money' then r.money else r.renown end),0) into available
          from public.reservations r where r.gladiator_id=g.id and r.status='held';
        if cost>available then err:='insufficient-funds'; end if;
      end if;
    end if;
    if err is null then
      -- SQL34 B1: a potion plan holds exactly the units bought, in rows of that potion and top-ups of that potion's own stacks.
      if potion and (jsonb_typeof(prep->'plan'->'retained') is distinct from 'array' or jsonb_typeof(prep->'plan'->'stacked') is distinct from 'array'
        or prep->'plan'->'overflowMoney' is distinct from '0'::jsonb) then err:='invalid';
      elsif potion and (exists(select 1 from jsonb_array_elements(prep->'plan'->'retained') r where r->>'catalogId' is distinct from c->>'catalogId'
          or jsonb_typeof(r->'quantity') is distinct from 'number')
        or exists(select 1 from jsonb_array_elements(prep->'plan'->'stacked') s where jsonb_typeof(s->'quantity') is distinct from 'number'
          or not exists(select 1 from public.item_instances i where i.id::text=s->>'itemId' and i.gladiator_id=g.id and i.item->>'catalogId'=c->>'catalogId'))
        or (select coalesce(sum((r->>'quantity')::numeric),0) from jsonb_array_elements(prep->'plan'->'retained') r)
          +(select coalesce(sum((s->>'quantity')::numeric),0) from jsonb_array_elements(prep->'plan'->'stacked') s)<>quantity) then err:='invalid';
      elsif not potion and (jsonb_array_length(prep->'plan'->'retained')<>quantity or prep->'plan'->'stacked'<>'[]'::jsonb
        or prep->'plan'->'overflowMoney'<>'0'::jsonb) then err:='invalid';
      else
        applied:=private.apply_inventory_plan(g.id,prep);
        if applied is null then err:='conflict';
        else
          if offer->>'currency'='money' then money_delta:=-cost::bigint; else renown_delta:=-cost::bigint; end if;
          result:=jsonb_build_object('itemIds',applied->'itemIds','catalogId',c->'catalogId','catalogVersion',c->'catalogVersion','quantity',quantity,
            'currency',offer->'currency','moneyDebit',-money_delta,'renownDebit',-renown_delta,'bound',offer->>'currency'='renown','peakStrength',applied->'peakStrength');
        end if;
      end if;
    end if;
  else
    select i.item into item from public.item_instances i where i.id=target and i.gladiator_id=g.id;
    if not found then err:='not-found';
    elsif item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items where item_id=target)
      or quantity>(item->>'quantity')::bigint then err:='invalid';
    -- SQL34 B3 (Task 9b): never below the health potions set aside for a fight.
    elsif item->>'catalogId'='health-potion' and quantity>private.health_potion_spare(g.id) then err:='conflict';
    elsif kind='sell-item' then
      if item->>'origin'='renown' or item->>'binding'<>'tradable' or prep is null or prep='null'::jsonb
        or prep->>'catalogId' is distinct from item->>'catalogId' or prep->>'catalogVersion' is distinct from item->>'catalogVersion'
        or jsonb_typeof(prep->'unitValue') is distinct from 'number' then err:='invalid';
      else
        unit_value:=(prep->>'unitValue')::numeric;
        if item->>'catalogId'='salvage' then
          if prep ? 'rulesVersion' and prep->'rulesVersion' not in ('"v1"'::jsonb,'"v2"'::jsonb) then err:='invalid';
          else
            -- The legacy unstamped preparation carries v1's price. Only committed receipts replay across versions.
            prepared_version:=coalesce(prep->>'rulesVersion','v1');
            -- A separate read after the account guard sees any switch that committed while this sale waited.
            select private.active_rules_version() into active_version;
            if active_version is distinct from prepared_version then
              return jsonb_build_object('ok',false,'code','unavailable');
            elsif unit_value<>(case active_version when 'v1' then 10 when 'v2' then 4 end) then err:='invalid';
            end if;
          end if;
        -- SQL34 B1: a potion sells at CATALOG_V1.potions' npcSellValue, 8 (stamina) or 6 (health); another prepared value is a
        -- constant out of step with this source: unavailable, with no receipt.
        elsif item->>'catalogId' in ('stamina-potion','health-potion') then
          if unit_value<>(case item->>'catalogId' when 'stamina-potion' then 8 else 6 end) then
            return jsonb_build_object('ok',false,'code','unavailable');
          end if;
        end if;
        if err is null then
          cost:=unit_value*quantity;
          if unit_value not between 1 and 9007199254740991 or trunc(unit_value)<>unit_value or cost>9007199254740991
            or w.money::numeric+cost>9007199254740991 then err:='invalid'; else money_delta:=cost::bigint; end if;
        end if;
      end if;
    end if;
    if err is null then
      remaining:=(item->>'quantity')::bigint-quantity;
      if remaining=0 then delete from public.item_instances where id=target;
      else update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(remaining)) where i.id=target; end if;
      result:=jsonb_build_object('itemId',target,'quantity',quantity,'remainingQuantity',remaining);
      if kind='sell-item' then result:=result||jsonb_build_object('moneyCredit',money_delta); end if;
    end if;
  end if;
  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is null and kind<>'discard-item' then
    update public.wallets set money=money+money_delta,renown=renown+renown_delta where gladiator_id=g.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(g.id,receipt,money_delta,renown_delta,case kind when 'buy-shop' then 'shop-purchase' else 'npc-sale' end);
  end if;
  -- M34: a gear sale's snapshot, after its receipt; first the gladiator's sales of earlier game days go (none can be bought back).
  -- SQL34 B1: a potion, like salvage, has no buy back.
  if err is null and kind='sell-item' and item->>'catalogId' not in ('salvage','stamina-potion','health-potion') then
    sold_ms:=private.planning_now_ms();
    delete from public.npc_sales n where n.gladiator_id=g.id and n.sold_at_ms<sold_ms-sold_ms%14400000;
    insert into public.npc_sales(gladiator_id,item_id,item,price,sold_at_ms,sale_receipt_id) values(g.id,target,item,money_delta,sold_ms,receipt);
  end if;
  return result;
end $$;
revoke all on function private.guard_inventory_item(),private.apply_inventory_plan(uuid,jsonb),private.inventory_command(uuid,uuid,jsonb,text)
  from public,anon,authenticated;
grant execute on function private.guard_inventory_item(),private.apply_inventory_plan(uuid,jsonb),private.inventory_command(uuid,uuid,jsonb,text)
  to service_role;

-- The ownership history skips both potions as it skips salvage (22-titles.sql's two triggers; only their WHEN changes).
drop trigger if exists titles_on_item on public.item_instances;
create trigger titles_on_item after insert on public.item_instances for each row
  when (new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion')) execute function private.titles_on_item();
drop trigger if exists titles_on_item_move on public.item_instances;
create trigger titles_on_item_move after update of gladiator_id on public.item_instances for each row
  when (old.gladiator_id is distinct from new.gladiator_id and new.item->>'catalogId' not in ('salvage','stamina-potion','health-potion'))
  execute function private.titles_on_item();

-- B3 (Task 9b), here because B2's owner read sums it: the health potions an activity set aside at its cutoff for its fights, until it
-- ends. One row per activity (written by private.boundary_snapshot, trimmed when the slot starts by private.prepare_activity_jobs,
-- deleted by private.settle_activity_core). 30 at most: the most rounds a bracket can have (private.valid_bracket), more than any other
-- activity's fights. Its owner reads it (the owner read is an invoker view), as public.stamina_potion_days; no client role writes it.
create table if not exists public.potion_set_asides (
  activity_id uuid primary key references public.activities(id) on delete cascade,
  gladiator_id uuid not null references public.gladiators(id),
  units integer not null check (units between 1 and 30)
);
create index if not exists potion_set_asides_gladiator_idx on public.potion_set_asides(gladiator_id);
alter table public.potion_set_asides enable row level security;
revoke all on public.potion_set_asides from public,anon,authenticated,service_role;
grant select on public.potion_set_asides to authenticated;
grant select,insert,update,delete on public.potion_set_asides to service_role;
drop policy if exists owner_read on public.potion_set_asides;
create policy owner_read on public.potion_set_asides for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- private.health_potion_most(kind, rounds): the most health potions an activity of `kind` can drink, one a fight: an Expedition 3 (its
-- encounters), a dungeon run 4 (its fights), the Arena 1 (its one bout; SQL35's three-bout evenings restate it to 3), a tournament
-- `rounds` (its bracket's rounds; 30, the most private.valid_bracket accepts, while they are not known); Training, Rest and anything
-- else 0.
create or replace function private.health_potion_most(kind text, rounds integer) returns integer
language sql immutable security invoker set search_path='' as $$
  select case health_potion_most.kind when 'expedition' then 3 when 'dungeon' then 4 when 'arena' then 1
    when 'tournament' then coalesce(health_potion_most.rounds,30) else 0 end
$$;

-- private.health_potion_spare(gid): the health-potion units the gladiator may list, sell or discard now: those in its unreserved stacks
-- outside a pending build (what private.frozen_health_potion counts) less the units its activities set aside. Its callers hold the
-- account lock and the items by id.
create or replace function private.health_potion_spare(gid uuid) returns bigint
language sql stable security invoker set search_path='' as $$
  select (coalesce((select sum((i.item->>'quantity')::bigint) from public.item_instances i where i.gladiator_id=health_potion_spare.gid
      and i.item->>'catalogId'='health-potion' and i.item->'reservation'='null'::jsonb
      and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)),0)
    -coalesce((select sum(s.units) from public.potion_set_asides s where s.gladiator_id=health_potion_spare.gid),0))::bigint
$$;
revoke all on function private.health_potion_most(text,integer),private.health_potion_spare(uuid) from public,anon,authenticated;
grant execute on function private.health_potion_most(text,integer),private.health_potion_spare(uuid) to service_role;

-- B2. The stamina drink.

-- One row per gladiator that has drunk a stamina potion, updated in place by each drink: the game day of its last drink and how many it
-- drank that day (1 or 2). It goes with the gladiator (truncated with it in local tests).
create table if not exists public.stamina_potion_days (
  gladiator_id uuid primary key references public.gladiators(id),
  game_day bigint not null check (game_day >= 0),
  drunk smallint not null check (drunk between 1 and 2)
);
alter table public.stamina_potion_days enable row level security;
revoke all on public.stamina_potion_days from public,anon,authenticated,service_role;
grant select on public.stamina_potion_days to authenticated;
grant select,insert,update on public.stamina_potion_days to service_role;
drop policy if exists owner_read on public.stamina_potion_days;
create policy owner_read on public.stamina_potion_days for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- public.drink_stamina_potion(actor_id, operation_id, input): the command drink-stamina-potion, {kind, operationId} and nothing else.
-- In public.claim_daily_reward's order: no actor is unauthenticated; no operation or a command that is not an object is invalid; the
-- account lock; the receipt replay (a replay returns the stored result, another body under the same operation is conflict, both
-- before the shape check); exactly the keys kind and operationId, kind drink-stamina-potion and operationId the call's own (as text),
-- else invalid; the caller's own gladiator for update (not-found without one); processing while the world is behind (the same
-- operation succeeds after catch-up); every item by id and the day row, for update. Today is floor(private.planning_now_ms() /
-- 14,400,000). Two drinks today already is daily-limit; stamina at its maximum is conflict; no unreserved stamina-potion stack outside
-- a pending build (a stack listed on the Marketplace is reserved) is not-found. Every refusal writes nothing. A success writes the
-- receipt (the command as sent and its digest), takes one unit off the first such stack by item id (deleting it at 0), sets the
-- stamina to least(maximum, current + 30) and the day row to (the later of its day and today, the drinks today). No ledger row. A
-- day row dated after today (the clock stepped backwards) counts as today's.
-- Result: {ok:true, receiptId, value:{staminaBefore, staminaAfter, drunkToday, nextGameDayAtMs}}: drunkToday counts this drink,
-- nextGameDayAtMs is when the next game day starts. Backend only (EXECUTE for service_role).
create or replace function public.drink_stamina_potion(actor_id uuid, operation_id uuid, input jsonb) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prior public.operation_receipts%rowtype; g public.gladiators%rowtype;
  d public.stamina_potion_days%rowtype; receipt uuid:=gen_random_uuid(); now_ms bigint; today bigint; drunk_today integer;
  stack uuid; units bigint; stamina_after bigint; result jsonb;
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
  perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=drink_stamina_potion.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;
  if (select array_agg(k order by k collate "C") from jsonb_object_keys(c) k) is distinct from array['kind','operationId']
    or c->>'kind' is distinct from 'drink-stamina-potion' or c->>'operationId' is distinct from operation_id::text then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  select * into g from public.gladiators where owner_id=actor_id for update;
  if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
  now_ms:=private.planning_now_ms();
  if g.processed_slot_index<now_ms/4800000 then return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000); end if;
  perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  today:=now_ms/14400000;
  select * into d from public.stamina_potion_days p where p.gladiator_id=g.id for update;
  -- A row dated after today (the clock stepped backwards) counts as today's (claim_daily_reward's claim_day >= today).
  drunk_today:=case when d.game_day>=today then d.drunk else 0 end;
  if drunk_today>=2 then return jsonb_build_object('ok',false,'code','daily-limit'); end if;
  if g.stamina_current>=g.stamina_maximum then return jsonb_build_object('ok',false,'code','conflict'); end if;
  select i.id,(i.item->>'quantity')::bigint into stack,units from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='stamina-potion' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id limit 1;
  if stack is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  stamina_after:=least(g.stamina_maximum,g.stamina_current+30);
  result:=jsonb_build_object('ok',true,'receiptId',receipt,'value',jsonb_build_object('staminaBefore',g.stamina_current,
    'staminaAfter',stamina_after,'drunkToday',drunk_today+1,'nextGameDayAtMs',(today+1)*14400000));
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if units<=1 then delete from public.item_instances where id=stack;
  else update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(units-1)) where i.id=stack; end if;
  update public.gladiators set stamina_current=stamina_after where id=g.id;
  -- The row keeps the later of its day and today, so the drinks counted for a day after today stay counted for it.
  insert into public.stamina_potion_days as p(gladiator_id,game_day,drunk) values(g.id,today,drunk_today+1)
    on conflict (gladiator_id) do update set game_day=greatest(p.game_day,excluded.game_day),drunk=excluded.drunk;
  return result;
end $$;
revoke all on function public.drink_stamina_potion(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.drink_stamina_potion(uuid,uuid,jsonb) to service_role;

-- public.owner_state: 33-daily-reward.sql's view (no later source restates it), with exactly two added keys and the join they read:
--   - staminaPotions, from the gladiator's stamina_potion_days row (left join p) and today, the game day of the read's database time
--     (floor(statement_timestamp() ms / 14,400,000)): {drunkToday: the row's drinks when its game day is today or later, else 0;
--     nextGameDayAtMs: when the next game day starts}.
--   - healthPotionsSetAside (B3, Task 9b): the sum of the units of the gladiator's public.potion_set_asides rows, 0 when none.
-- Every other key is unchanged. create or replace keeps the grants; the WITH clause restates security_invoker.
create or replace view public.owner_state with (security_invoker=true) as
select g.owner_id,jsonb_build_object(
  'gladiatorId',g.id,'name',g.name,'appearance',g.appearance,'currentBuild',b.current_build,'pendingBuild',b.pending_build,'buildVersion',b.version,
  'schedule',s.schedule,'scheduleVersion',s.version,'wallets',jsonb_build_object('money',w.money,'renown',w.renown),
  'reservedFees',jsonb_build_object('money',coalesce((select sum(r.money) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0),
    'renown',coalesce((select sum(r.renown) from public.reservations r where r.gladiator_id=g.id and r.status='held'),0)),
  'inventory',coalesce((select jsonb_agg(i.item order by i.id) from public.item_instances i where i.gladiator_id=g.id),'[]'::jsonb),'inventoryCapacity',60,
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
  'currentActivity',case when rest.gladiator_id is null then coalesce((select jsonb_build_object('id',a.id,'kind',coalesce(a.resolved_kind,a.requested->>'kind'),
      'status',case when a.status='completed' then 'completed' when a.status='preparing' then 'queued'
        when extract(epoch from statement_timestamp())*1000<a.ends_at_ms then 'active' else 'processing' end,
      'startsAtMs',a.starts_at_ms,'endsAtMs',a.ends_at_ms,
      'label',case coalesce(a.resolved_kind,a.requested->>'kind') when 'training' then 'Training'
        when 'rest' then case when a.fallback then 'Resting (not enough stamina)' else 'Resting' end
        when 'expedition' then 'Expedition' when 'dungeon' then 'Dungeon' when 'arena' then 'Arena' else 'Tournament' end)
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
      and a.resolved_kind in ('training','expedition','arena','tournament','dungeon') and a.summary is not null and a.settled_at_ms is not null
      and a.settled_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and a.settled_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms))
      +(select count(*) from (select distinct t.source,t.earned_at_ms from public.gladiator_titles t where t.gladiator_id=g.id
        and t.activity_id is null and t.source<>'joined' and t.earned_at_ms>greatest(coalesce(nm.seen_ms,0),g.created_at_ms)) n),
    'notificationsSeenMs',greatest(coalesce(nm.seen_ms,0),g.created_at_ms))) as state
from public.gladiators g join public.builds b on b.gladiator_id=g.id join public.schedules s on s.gladiator_id=g.id join public.wallets w on w.gladiator_id=g.id
  left join public.character_rests rest on rest.gladiator_id=g.id and rest.since_slot<=g.processed_slot_index and g.processed_slot_index<=rest.through_slot
  left join public.notification_marks nm on nm.owner_id=g.owner_id
  left join public.daily_rewards d on d.gladiator_id=g.id
  left join public.stamina_potion_days p on p.gladiator_id=g.id;

-- B3. The health potion in fights.

-- private.frozen_health_potion(gid, rules_version): what an activity freezes at its cutoff, the domain's FrozenHealthPotion. Null under
-- v1 and v2 (and without a version), for the current build's share 0 (never; a build without a valid share is 40), or when the
-- gladiator holds no health-potion unit in an unreserved stack outside a pending build (a listed stack is reserved); else
-- {belowPercent, count}: the share and those units. Its caller (private.boundary_snapshot) holds the gladiator's account lock.
create or replace function private.frozen_health_potion(gid uuid, rules_version text) returns jsonb
language plpgsql stable security invoker set search_path='' as $$
declare share integer; units bigint;
begin
  if frozen_health_potion.rules_version is null or frozen_health_potion.rules_version in ('v1','v2') then return null; end if;
  select case when coalesce(b.current_build->'healthPotionBelow' in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false)
    then (b.current_build->>'healthPotionBelow')::numeric::integer else 40 end into share
    from public.builds b where b.gladiator_id=frozen_health_potion.gid;
  if share is null or share=0 then return null; end if;
  select coalesce(sum((i.item->>'quantity')::bigint),0) into units from public.item_instances i
    where i.gladiator_id=frozen_health_potion.gid and i.item->>'catalogId'='health-potion' and i.item->'reservation'='null'::jsonb
      and not exists(select 1 from public.pending_build_items p where p.item_id=i.id);
  if units=0 then return null; end if;
  return jsonb_build_object('belowPercent',share,'count',units);
end $$;

-- private.activity_potions_drunk(activity_id): how many potion events of the activity's stored fight logs its own gladiator drank
-- (every executor uses a human's gladiator id as its participant id): the expedition plan's encounters (its stages repeat those logs
-- for the reveals and are not counted again), the Arena results of every side row of the activity (R16: SQL35 gives a v3 activity one
-- row a bout), the stored bout results of its tournament entry's tournament (another entrant's drinks are not its own; a bye has no
-- log) and the fights of its dungeon run. 0 for any other activity.
create or replace function private.activity_potions_drunk(activity_id uuid) returns integer
language sql stable security invoker set search_path='' as $$
  with a as (select x.id,x.gladiator_id::text as drinker from public.activities x where x.id=activity_potions_drunk.activity_id),
  logs as (
    select e.value->'battleLog' as log from a join private.expedition_plans p on p.activity_id=a.id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(p.plan->'encounters')='array' then p.plan->'encounters' else '[]'::jsonb end) e
    union all
    select r.log from a join private.arena_assignment_sides s on s.activity_id=a.id join private.arena_results r on r.battle_id=s.battle_id
    union all
    select o.result->'log' from a join private.tournament_entries t on t.activity_id=a.id
      join private.tournament_bouts o on o.tournament_id=t.tournament_id
    union all
    select f.value->'log' from a join private.dungeon_run_members m on m.activity_id=a.id join private.dungeon_results d on d.run_id=m.run_id
      cross join lateral jsonb_array_elements(case when jsonb_typeof(d.plan->'fights')='array' then d.plan->'fights' else '[]'::jsonb end) f)
  select count(*)::integer from logs l cross join a
    cross join lateral jsonb_array_elements(case when jsonb_typeof(l.log->'events')='array' then l.log->'events' else '[]'::jsonb end) v
  where v.value->>'kind'='potion' and v.value->>'drinkerId'=a.drinker
$$;

-- private.consume_health_potions(gid, drunk): takes least(drunk, held) units from the gladiator's health-potion stacks that are
-- unreserved and outside a pending build (never a listed one), in item-id order, deleting an emptied stack; returns the units taken.
-- Its caller (private.settle_activity_core) already holds the account lock and the items by id.
create or replace function private.consume_health_potions(gid uuid, drunk integer) returns integer
language plpgsql volatile security invoker set search_path='' as $$
declare remaining integer:=greatest(coalesce(consume_health_potions.drunk,0),0); removed integer:=0; s record;
begin
  if remaining=0 then return 0; end if;
  for s in select i.id,(i.item->>'quantity')::integer as quantity from public.item_instances i where i.gladiator_id=consume_health_potions.gid
    and i.item->>'catalogId'='health-potion' and i.item->'reservation'='null'::jsonb
    and not exists(select 1 from public.pending_build_items p where p.item_id=i.id) order by i.id for update of i loop
    exit when remaining=0;
    if s.quantity<=remaining then
      delete from public.item_instances where id=s.id;
      remaining:=remaining-s.quantity; removed:=removed+s.quantity;
    else
      update public.item_instances i set item=jsonb_set(i.item,'{quantity}',to_jsonb(s.quantity-remaining)) where i.id=s.id;
      removed:=removed+remaining; remaining:=0;
    end if;
  end loop;
  return removed;
end $$;

-- private.planning_command: 24-dungeons.sql (25-33 do not restate it), with the queue-build share.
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
      required_level:=case c->'choice'->>'expeditionId' when 'woodland' then 1 when 'outpost' then 5 when 'mountain' then 10 else null end;
      if required_level is null or g.level<required_level then err:='invalid'; end if;
    elsif c->'choice'->>'kind'='dungeon' and (select count(*) from jsonb_object_keys(c->'choice'))=2 and c->'choice' ? 'dungeonId' then
      required_level:=case c->'choice'->>'dungeonId' when 'wolf-den' then 3 when 'raider-stronghold' then 7 when 'troll-hall' then 12 end;
      if c->>'phase'<>'afternoon' or private.active_rules_version() is distinct from 'v2'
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
          required_level:=case part.choice->>'expeditionId' when 'woodland' then 1 when 'outpost' then 5 when 'mountain' then 10 else null end;
          if required_level is null or g.level<required_level then err:='invalid'; end if;
        elsif part.choice->>'kind'='dungeon' and (select count(*) from jsonb_object_keys(part.choice))=2 and part.choice ? 'dungeonId' then
          required_level:=case part.choice->>'dungeonId' when 'wolf-den' then 3 when 'raider-stronghold' then 7 when 'troll-hall' then 12 end;
          if part.phase<>'afternoon' or private.active_rules_version() is distinct from 'v2'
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
    if prep is null or prep='null'::jsonb or (c ? 'healthPotionBelow'
      and not coalesce(c->'healthPotionBelow' in ('0'::jsonb,'25'::jsonb,'40'::jsonb,'60'::jsonb),false)) then err:='invalid';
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
        if c->>'classId' is distinct from b.current_build->>'classId'
          or exists(select 1 from jsonb_each(b.current_build->'allocations') a where jsonb_typeof(c->'allocation'->a.key) is distinct from 'number' or (c->'allocation'->a.key) < a.value) then err:='invalid';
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
      result:=jsonb_build_object('build',next_build,'effectiveSlotIndex',effective,'reservedMoney',fee,'reservedItemIds',ids,'operationId',operation_id);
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

-- private.boundary_snapshot: 24-dungeons.sql, with the frozen healthPotion and (Task 9b) the units it sets aside.
create or replace function private.boundary_snapshot(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; g public.gladiators%rowtype; prep jsonb; preparation private.jobs%rowtype;
  schedule_version bigint; choice jsonb; activity uuid; bot_directive text; potion jsonb; most integer;
begin
  select * into b from private.boundaries where slot_index=target;
  for m in select bm.gladiator_id,bm.owner_id from private.boundary_members bm where bm.slot_index=target
    and not exists(select 1 from public.activities a where a.gladiator_id=bm.gladiator_id and a.slot_index=target) order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    select * into g from public.gladiators where id=m.gladiator_id for update;
    select j.* into preparation from private.jobs j where j.dedupe_key='prepare:'||target||':'||m.gladiator_id and j.status='completed';
    prep:=preparation.result;
    if b.rules_version='v2' and (preparation.rules_version is distinct from b.rules_version
      or preparation.slot_index is distinct from target or not private.valid_preparation(preparation.id,prep)) then
      raise exception 'invalid boundary preparation';
    end if;
    select d.directive into bot_directive from private.bot_slot_duty d where d.slot_index=target and d.gladiator_id=m.gladiator_id;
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
      ||case when b.rules_version='v2' then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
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

-- private.prepare_activity_jobs: 24-dungeons.sql, with the Arena sides and dungeon seats carrying the frozen healthPotion, and (Task 9b)
-- the set-aside trimmed to what the started activity's fights may drink.
create or replace function private.prepare_activity_jobs(activity uuid) returns void language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; s private.activity_snapshots%rowtype; simulation uuid; terminal uuid; reveal uuid;
  seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; entry private.tournament_entries%rowtype;
  t private.tournaments%rowtype; bout private.tournament_bouts%rowtype; first_reveal integer;
  run private.dungeon_runs%rowtype; anchor record; most integer;
begin
  select * into a from public.activities where id=activity;
  select * into s from private.activity_snapshots where activity_id=activity;
  if a.resolved_kind not in ('training','rest','expedition','arena','tournament','dungeon') then raise exception 'unsupported activity executor'; end if;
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
  if a.resolved_kind='expedition' then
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
            left join private.activity_snapshots potion_snapshot on potion_seat.value->>'kind'='human' and potion_snapshot.activity_id=(potion_seat.value->>'activityId')::uuid)),
        run.seed,anchor.rules_version,anchor.starts_at_ms) on conflict(dedupe_key) do nothing;
    select id into simulation from private.jobs where dedupe_key='dungeon:'||run.run_id;
    insert into private.job_dependencies values(terminal,simulation) on conflict do nothing;
  elsif a.resolved_kind='arena' then
    -- Bot Arena attendance has only its private terminal. Any opponent and reveal belong to the human's bout.
    if s.snapshot->>'botDirective'='arena' then return; end if;
    select * into seat from private.arena_assignment_sides where activity_id=a.id;
    if not found then raise exception 'unpaired arena entrant'; end if;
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
            join public.gladiators g on g.id=(e.value->>'gladiatorId')::uuid)),
        x.seed,s.rules_version,a.starts_at_ms)
      on conflict(dedupe_key) do nothing;
    select id into simulation from private.jobs where dedupe_key='arena:'||x.battle_id;
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
      values('reveal','arena-reveal:'||a.id,a.slot_index,a.gladiator_id,a.id,jsonb_build_object('activityId',a.id,'ordinal',1),
        s.seed,s.rules_version,a.starts_at_ms+3600000) on conflict(dedupe_key) do nothing;
    select id into reveal from private.jobs where dedupe_key='arena-reveal:'||a.id;
    insert into private.job_dependencies values(reveal,simulation),(terminal,simulation),(terminal,reveal) on conflict do nothing;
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

-- private.tournament_graph: 09-tournaments.sql (no later source restates it), with each entrant carrying the frozen healthPotion.
create or replace function private.tournament_graph(tournament text) returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('id',t.id,'seasonId',t.season_index::text,'league',t.league,'slotIndex',t.slot_index,'rulesVersion',t.rules_version,
    'startsAtMs',t.starts_at_ms,'settlesAtMs',t.settles_at_ms,'size',t.size,'rounds',t.rounds,'revealAtMs',t.reveal_at_ms,
    'entries',(select jsonb_agg(jsonb_build_object('gladiatorId',e.gladiator_id,'activityId',e.activity_id,'rating',e.rating,'fighter',e.fighter,
      'rank',e.rank)
      -- SQL34 B3: an entrant carries its activity snapshot's frozen healthPotion, the key only when there is one.
      ||case when jsonb_typeof(f.snapshot->'healthPotion')='object' then jsonb_build_object('healthPotion',f.snapshot->'healthPotion')
        else '{}'::jsonb end order by e.rank)
      from private.tournament_entries e left join private.activity_snapshots f on f.activity_id=e.activity_id where e.tournament_id=t.id),
    'bouts',(select jsonb_agg(jsonb_build_object('id',o.id,'battleId',o.id,'round',o.round,'position',o.position,'parentBoutIds',o.parent_bout_ids,
      'placed',o.placed,'bye',o.bye,'revealAtMs',o.reveal_at_ms,'result',o.result) order by o.round,o.position) from private.tournament_bouts o where o.tournament_id=t.id))
  from private.tournaments t where t.id=tournament
$$;

-- private.safe_battle_log: 05-expeditions.sql (no later source restates it), with the potion event.
create or replace function private.safe_battle_log(value jsonb) returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare result jsonb; participants jsonb:='[]'::jsonb; events jsonb:='[]'::jsonb; p jsonb; e jsonb; k text; projected jsonb;
  ids text[]:='{}'::text[]; maxima numeric[]:='{}'::numeric[]; drinkers text[]:='{}'::text[]; drinker integer;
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
    foreach k in array array['strength','agility','vitality','endurance','precision'] loop
      if jsonb_typeof(p->'attributes'->k) is distinct from 'number' then raise exception 'invalid battle log'; end if;
    end loop;
    if exists(select 1 from jsonb_array_elements(p->'equipmentSilhouettes') s where jsonb_typeof(s)<>'string') then raise exception 'invalid battle log'; end if;
    -- SQL34 B3: each participant's id and maximum health, for its potion event.
    ids:=array_append(ids,p->>'id'); maxima:=array_append(maxima,(p->>'maxHealth')::numeric);
    projected:=private.json_project(p,array['id','gladiatorId','name','classId','stance','maxHealth','initialHealth','armor','weaponDamage','attackIntervalMs','efficiencyBasisPoints','equipmentSilhouettes']);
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

-- private.safe_party_log: 24-dungeons.sql, with the potion event, the drinker's health bound and the event cap besides the drinks.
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
  drinkers text[]:='{}'::text[]; drinker integer; drinks integer:=0;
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
    projected:=private.json_project(p,participant_keys)||jsonb_build_object('attributes',private.json_project(p->'attributes',attribute_keys));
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

-- private.accept_dungeon_result: 24-dungeons.sql, comparing the job input with the seats prepare_activity_jobs writes.
create or replace function private.accept_dungeon_result(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare
  j private.jobs%rowtype; run private.dungeon_runs%rowtype; anchor record; frozen_plan jsonb;
  f jsonb; stage jsonb; outcome jsonb; reward jsonb; loot jsonb; log jsonb; ref jsonb;
  next_stage integer:=0; fight_count integer; stage_count integer; fight_ordinal integer:=0; member_count integer;
  stage_ms bigint; start_ms bigint; end_ms bigint; previous_end bigint;
  members_seen text[]:='{}'::text[]; terminals uuid[]; bot_terminals uuid[]; entered jsonb; wins jsonb; prior_job uuid; reveal_job uuid;
  bot_seats jsonb;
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
      or jsonb_typeof(result) is distinct from 'object' or result->'runId' is distinct from to_jsonb(run.run_id)
      or result->'rulesVersion' is distinct from to_jsonb(anchor.rules_version)
      or result->'dungeonId' is distinct from to_jsonb(run.dungeon_id) or result->>'catalogVersion' is distinct from 'v1'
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
      for loot in select * from jsonb_array_elements(reward->'loot') loop
        if jsonb_typeof(loot->'catalogId') is distinct from 'string' or loot->>'catalogId'=''
          or loot->'catalogVersion' is distinct from result->'catalogVersion'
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

-- private.settle_activity_core: 24-dungeons.sql, spending the drunk health potions before the receipt and (Task 9b) releasing the
-- activity's set-aside.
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
    if a.resolved_kind in ('expedition','dungeon') then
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
    settlement:=private.safe_settlement(settlement);
    result_summary:=settlement||jsonb_build_object('activityId',a.id,'resolvedKind',a.resolved_kind,'receiptId',receipt,'settledAtMs',now_ms);
    if a.resolved_kind in ('expedition','arena','tournament','dungeon') then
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

revoke all on function private.frozen_health_potion(uuid,text),private.activity_potions_drunk(uuid),private.consume_health_potions(uuid,integer),
  private.planning_command(uuid,uuid,jsonb,text),private.boundary_snapshot(bigint),private.prepare_activity_jobs(uuid),private.tournament_graph(text),
  private.safe_battle_log(jsonb),private.safe_party_log(jsonb),private.accept_dungeon_result(uuid,jsonb),private.settle_activity_core(uuid,uuid,jsonb)
  from public,anon,authenticated;
grant execute on function private.frozen_health_potion(uuid,text),private.activity_potions_drunk(uuid),private.consume_health_potions(uuid,integer),
  private.planning_command(uuid,uuid,jsonb,text),private.boundary_snapshot(bigint),private.prepare_activity_jobs(uuid),private.tournament_graph(text),
  private.safe_battle_log(jsonb),private.safe_party_log(jsonb),private.accept_dungeon_result(uuid,jsonb),private.settle_activity_core(uuid,uuid,jsonb)
  to service_role;

-- B4. Salvage.

-- public.salvage_item(actor_id, operation_id, input): the command salvage-item, {kind, operationId, itemId} and nothing else, in
-- public.drink_stamina_potion's order: no actor is unauthenticated; no operation or a command that is not an object is invalid; the
-- account lock; the receipt replay (a replay returns the stored result, another body under the same operation is conflict, both
-- before the shape check); exactly the keys itemId, kind and operationId, kind salvage-item, operationId the call's own and itemId a
-- lowercase uuid (as text), else invalid; the caller's own gladiator for update (not-found without one); processing while the world
-- is behind (the same operation succeeds after catch-up); every item by id, for update. The gladiator's item (not-found); not CATALOG_V1
-- gear is invalid; reserved or in a pending build is conflict. The units: (1, 2, 3) by item level 1, 5, 10, plus 1 uncommon and 2
-- rare (SALVAGE_YIELD; a renown variant counts by level only), plus the refund of the salvage the weapon's upgrades cost (upgradeRefund:
-- +1 2, +2 6, +3 12; Avi 2026-11-17). They top up the first v1 salvage stack by item id that is unreserved,
-- outside a pending build and under 999, and the rest opens one salvage item in the slot the salvaged item frees; when the rest needs
-- a row and the bag without the item still holds 60 or more, inventory-full (ruling R10). Every refusal writes nothing. A success
-- writes the receipt (the command as sent and its digest), deletes the item and places the units. No ledger row.
-- Result: {ok:true, receiptId, value:{itemId, salvage, salvageOwned}}: salvageOwned is the sum of the gladiator's salvage stacks after
-- (listed ones too). Backend only (EXECUTE for service_role).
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
  if coalesce(item->>'catalogId','') !~ '^(sword|axe|spear|bow|round-shield|leather-hood|iron-helmet|light-armor|heavy-armor|light-boots|heavy-boots):(1|5|10):(common|uncommon|rare|renown)$' then
    return jsonb_build_object('ok',false,'code','invalid');
  end if;
  if item->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target) then
    return jsonb_build_object('ok',false,'code','conflict');
  end if;
  -- SALVAGE_YIELD (domain/forge.ts): byTier 1, 5, 10 -> 1, 2, 3; byRarity uncommon 1, rare 2 (common and renown 0).
  units:=(array[1,2,3])[array_position(array['1','5','10'],split_part(item->>'catalogId',':',2))]
    +(case split_part(item->>'catalogId',':',3) when 'uncommon' then 1 when 'rare' then 2 else 0 end)
    -- upgradeRefund (domain/forge.ts): the sum of FORGE.salvageCosts [2, 4, 6] for the upgrades paid: +1 2, +2 6, +3 12.
    +(case coalesce((item->>'upgrade')::integer,0) when 1 then 2 when 2 then 6 when 3 then 12 else 0 end);
  -- The first open stack (as claim_daily_reward's Day 7 salvage finds it) takes what it can; the rest opens one row.
  select i.id,999-(i.item->>'quantity')::integer into stack,room from public.item_instances i where i.gladiator_id=g.id
    and i.item->>'catalogId'='salvage' and i.item->>'catalogVersion'='v1' and (i.item->>'quantity')::integer<999
    and i.item->'reservation'='null'::jsonb and not exists(select 1 from public.pending_build_items p where p.item_id=i.id)
    order by i.id limit 1;
  placed:=least(units,coalesce(room,0));
  -- Ruling R10: a new row in a bag that, without the salvaged item, still holds 60 or more is refused before any write.
  if units>placed and (select count(*) from public.item_instances i where i.gladiator_id=g.id)-1>=60 then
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
revoke all on function public.salvage_item(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.salvage_item(uuid,uuid,jsonb) to service_role;

-- B5. The forge.

-- private.guard_reserved_item: 02-build-schedule.sql's (no later source restates it), changed only so that a worn or pending item (an
-- equipment or pending-build reservation, or a pending_build_items row) may change its upgrade alone; a listed item still changes
-- nothing but its reservation. guard_inventory_item (B1's copy, which fires first) decides whether the upgrade change itself is allowed.
create or replace function private.guard_reserved_item() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if old.item->'reservation' <> 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=old.id) then
    if tg_op='DELETE' then raise exception 'reserved item'; end if;
    if new.id<>old.id or new.gladiator_id<>old.gladiator_id or (new.item-array['reservation','upgrade'])<>(old.item-array['reservation','upgrade'])
      or (old.item->'reservation'->>'kind' is not distinct from 'listing' and new.item->'upgrade' is distinct from old.item->'upgrade') then
      raise exception 'reserved item';
    end if;
  end if;
  if tg_op='DELETE' then return old; end if;
  return new;
end $$;
revoke all on function private.guard_reserved_item() from public,anon,authenticated;
grant execute on function private.guard_reserved_item() to service_role;

-- public.forge_upgrade(actor_id, operation_id, input): the command forge-upgrade, {kind, operationId, itemId} and nothing else, in
-- public.salvage_item's order and shape checks (kind forge-upgrade). The gladiator's item (not-found); not a CATALOG_V1 weapon (sword,
-- axe, spear or bow) or already +3 is invalid; listed is conflict (a worn or pending weapon upgrades). The next upgrade costs 2, 4, 6
-- salvage (FORGE.salvageCosts, domain/forge.ts) from the spendable salvage, the gladiator's unreserved stacks outside a pending build;
-- short is insufficient-funds. Every refusal writes nothing. A success writes the receipt, takes the cost from those stacks in item-id
-- order (deleting an emptied one) and raises the weapon's upgrade by 1. No ledger row.
-- Result: {ok:true, receiptId, value:{itemId, upgrade, salvageSpent, salvageLeft}}: upgrade is the new one, salvageLeft the spendable
-- salvage after. Backend only (EXECUTE for service_role).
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
  if coalesce(item->>'catalogId','') !~ '^(sword|axe|spear|bow):(1|5|10):(common|uncommon|rare|renown)$' then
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
revoke all on function public.forge_upgrade(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.forge_upgrade(uuid,uuid,jsonb) to service_role;

-- private.market_command: 32-security-fixes.sql's (33 does not restate it), changed only so that a listing's public offer item
-- (public.market_offers) carries upgrade when the listed item has one, and (B3, Task 9b) a listing of a health-potion stack larger than
-- private.health_potion_spare is conflict.
create or replace function private.market_command(actor_id uuid,operation_id uuid,input jsonb,kind text) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare c jsonb:=input->'command'; prep jsonb:=input->'prepared'; prior public.operation_receipts%rowtype;
  g public.gladiators%rowtype; s public.gladiators%rowtype; w public.wallets%rowtype; sw public.wallets%rowtype;
  l private.market_listings%rowtype; offered jsonb; result jsonb; err text; receipt uuid:=gen_random_uuid(); sale_receipt uuid:=gen_random_uuid();
  sale_request jsonb; target uuid; listing uuid; price bigint; fee bigint; now_ms bigint; buyer_gid uuid; seller_gid uuid; seller_owner uuid;
  listed_item uuid; account record; available numeric; baseline numeric; next_peak numeric;
  uuid_shape constant text:='^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if actor_id is null then return jsonb_build_object('ok',false,'code','unauthenticated'); end if;
  if operation_id is null or jsonb_typeof(c) is distinct from 'object' or kind is null
    or kind not in ('create-listing','cancel-listing','buy-listing') then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='buy-listing' then
    -- Unlocked reads choose the lock set only (a listing's seller and item never change); all else is read under the locks.
    select x.id into buyer_gid from public.gladiators x where x.owner_id=actor_id;
    if jsonb_typeof(c->'listingId')='string' and c->>'listingId' ~ uuid_shape then
      select m.seller_gladiator_id,x.owner_id,m.item_id into seller_gid,seller_owner,listed_item
        from private.market_listings m join public.gladiators x on x.id=m.seller_gladiator_id where m.id=(c->>'listingId')::uuid;
    end if;
  end if;
  if buyer_gid is not null and seller_gid is not null then
    -- Both account locks in gladiator order, as boundary_start takes every member's: a purchase cannot deadlock a boundary.
    for account in select x.owner from (values (buyer_gid,actor_id),(seller_gid,seller_owner)) x(gid,owner) order by x.gid loop
      perform pg_advisory_xact_lock(hashtextextended(account.owner::text,0));
    end loop;
  else
    perform pg_advisory_xact_lock(hashtextextended(actor_id::text,0));
  end if;
  select * into prior from public.operation_receipts r where r.owner_id=actor_id and r.operation_id=market_command.operation_id;
  if found then
    if prior.request<>c then return jsonb_build_object('ok',false,'code','conflict'); end if;
    return prior.result;
  end if;

  -- Shape: invalid, never recorded. Whole prices from 2 to 1,000,000,000 (Decision 2; the lowest price 2 is launch feedback's).
  if c->>'kind' is distinct from kind or c->>'operationId' is distinct from operation_id::text then return jsonb_build_object('ok',false,'code','invalid'); end if;
  if kind='create-listing' then
    if (select count(*) from jsonb_object_keys(c))<>4 or not(c ?& array['kind','operationId','itemId','price'])
      or jsonb_typeof(c->'itemId') is distinct from 'string' or c->>'itemId' !~ uuid_shape
      or jsonb_typeof(c->'price') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (c->>'price')::numeric not between 2 and 1000000000 or trunc((c->>'price')::numeric)<>(c->>'price')::numeric then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    target:=(c->>'itemId')::uuid; price:=(c->>'price')::bigint;
  else
    if (select count(*) from jsonb_object_keys(c))<>3 or not(c ?& array['kind','operationId','listingId'])
      or jsonb_typeof(c->'listingId') is distinct from 'string' or c->>'listingId' !~ uuid_shape then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    listing:=(c->>'listingId')::uuid;
  end if;
  if kind='buy-listing' then
    -- Decision 8: the backend's historical-strength preparation for the buyer, checked against the baseline below.
    if jsonb_typeof(prep) is distinct from 'object' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    if (select count(*) from jsonb_object_keys(prep))<>2 or jsonb_typeof(prep->'baselinePeakStrength') is distinct from 'number'
      or jsonb_typeof(prep->'nextPeakStrength') is distinct from 'number' then return jsonb_build_object('ok',false,'code','invalid'); end if;
    baseline:=(prep->>'baselinePeakStrength')::numeric; next_peak:=(prep->>'nextPeakStrength')::numeric;
    if baseline<0 or next_peak<baseline or next_peak>9007199254740991 or trunc(next_peak*100)<>next_peak*100 then
      return jsonb_build_object('ok',false,'code','invalid'); end if;
    if buyer_gid is null then return jsonb_build_object('ok',false,'code','not-found'); end if;
  end if;

  if kind='buy-listing' and seller_gid is not null then
    for account in select x.gid from (values (buyer_gid),(seller_gid)) x(gid) group by x.gid order by x.gid loop
      perform 1 from public.gladiators where id=account.gid for update;
    end loop;
    for account in select x.gid from (values (buyer_gid),(seller_gid)) x(gid) group by x.gid order by x.gid loop
      perform 1 from public.wallets where gladiator_id=account.gid for update;
    end loop;
    select * into g from public.gladiators where id=buyer_gid;
    select * into s from public.gladiators where id=seller_gid;
    select * into w from public.wallets where gladiator_id=buyer_gid;
    select * into sw from public.wallets where gladiator_id=seller_gid;
    -- The listed item only while the seller still owns it: a sold item belongs to an account whose lock is not held here.
    perform 1 from public.item_instances where gladiator_id=buyer_gid or (id=listed_item and gladiator_id=seller_gid) order by id for update;
    perform 1 from private.market_listings where id=listing for update;
  else
    select * into g from public.gladiators where owner_id=actor_id for update;
    if not found then return jsonb_build_object('ok',false,'code','not-found'); end if;
    select * into w from public.wallets where gladiator_id=g.id for update;
    perform 1 from public.item_instances where gladiator_id=g.id order by id for update;
  end if;
  now_ms:=private.planning_now_ms();
  -- A transient processing result is not retained: this exact operation may succeed after catch-up (either party, for a buy).
  if g.processed_slot_index<now_ms/4800000 or (s.id is not null and s.processed_slot_index<now_ms/4800000) then
    return jsonb_build_object('ok',false,'code','processing','retryAfterMs',1000);
  end if;
  -- S-04 (2.0): buying from another player needs the buyer's gladiator at level 3 or higher. Decided after the processing check and
  -- before any receipt: the refusal is not retained, so the same operation buys once the gladiator reaches level 3.
  if kind='buy-listing' and g.level<3 then return jsonb_build_object('ok',false,'code','level-required'); end if;
  if kind<>'buy-listing' then perform private.expire_seller_listings(g.id,now_ms);
  elsif s.id is not null then perform private.expire_seller_listings(s.id,now_ms); end if;

  if kind='create-listing' then
    select i.item into offered from public.item_instances i where i.id=target and i.gladiator_id=g.id;
    if not found then err:='not-found';
    elsif offered->'reservation' is distinct from 'null'::jsonb or exists(select 1 from public.pending_build_items p where p.item_id=target)
      or offered->>'binding' is distinct from 'tradable' or offered->>'origin' is not distinct from 'renown' then err:='invalid';
    elsif (select count(*) from private.market_listings m where m.seller_gladiator_id=g.id and m.status='open')>=5 then err:='invalid';
    -- SQL34 B3 (Task 9b): a listing takes the whole stack, never below the health potions set aside for a fight.
    elsif offered->>'catalogId'='health-potion' and (offered->>'quantity')::bigint>private.health_potion_spare(g.id) then err:='conflict';
    else
      listing:=gen_random_uuid();
      result:=jsonb_build_object('listingId',listing,'expiresAtMs',now_ms+604800000);
    end if;
  else
    -- Only the seller's own listing row is locked by a cancel; a buy already holds its listing row.
    if kind='cancel-listing' then select * into l from private.market_listings m where m.id=listing and m.seller_gladiator_id=g.id for update;
    elsif s.id is not null then select * into l from private.market_listings m where m.id=listing; end if;
    if l.id is null then err:='not-found';
    elsif l.status='sold' then err:='sold';
    elsif l.status='expired' then err:='expired';
    elsif l.status<>'open' then err:='not-found';
    elsif kind='cancel-listing' then result:=jsonb_build_object('listingId',l.id,'itemId',l.item_id);
    elsif l.seller_gladiator_id=g.id then err:='invalid';
    elsif (select count(*) from public.item_instances where gladiator_id=g.id)>=60 then err:='inventory-full';
    else
      -- 5 % floored, at least 1 gold (launch feedback): no sale moves money for free.
      fee:=greatest(1,l.price*5/100);
      select w.money-coalesce(sum(r.money),0) into available from public.reservations r where r.gladiator_id=g.id and r.status='held';
      if l.price>available then err:='insufficient-funds';
      elsif sw.money::numeric+(l.price-fee)>9007199254740991 then err:='invalid';
      elsif baseline<>g.peak_strength then err:='conflict';
      else result:=jsonb_build_object('listingId',l.id,'itemId',l.item_id,'price',l.price,'fee',fee);
      end if;
    end if;
  end if;

  result:=case when err is null then jsonb_build_object('ok',true,'receiptId',receipt,'value',result) else jsonb_build_object('ok',false,'code',err) end;
  insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(actor_id,operation_id,receipt,g.id,c,sha256(convert_to(c::text,'UTF8')),result);
  if err is not null then return result; end if;
  if kind='create-listing' then
    insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
      values(listing,g.id,target,price,now_ms,now_ms+604800000,'open');
    update public.item_instances set item=jsonb_set(item,'{reservation}',jsonb_build_object('kind','listing','referenceId',listing)) where id=target;
    insert into public.market_offers(id,seller_gladiator_id,seller_name,item,price,listed_at_ms,expires_at_ms)
      values(listing,g.id,g.name,jsonb_build_object('catalogId',offered->'catalogId','catalogVersion',offered->'catalogVersion','tier',offered->'tier',
        'rarity',offered->'rarity','stats',offered->'stats','quantity',offered->'quantity')
        -- SQL34 B5: the listed weapon's forge upgrade travels with its public offer.
        ||case when offered ? 'upgrade' then jsonb_build_object('upgrade',offered->'upgrade') else '{}'::jsonb end,price,now_ms,now_ms+604800000);
  elsif kind='cancel-listing' then
    perform private.market_close_listing(l.id,'cancelled',receipt);
  else
    sale_request:=jsonb_build_object('kind','market-sale','listingId',l.id);
    insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
      values(s.owner_id,gen_random_uuid(),sale_receipt,s.id,sale_request,sha256(convert_to(sale_request::text,'UTF8')),
        jsonb_build_object('ok',true,'receiptId',sale_receipt,'value',jsonb_build_object('listingId',l.id,'itemId',l.item_id,'price',l.price,'fee',fee,
          'moneyCredit',l.price-fee)));
    update public.wallets set money=money-l.price where gladiator_id=g.id;
    update public.wallets set money=money+(l.price-fee) where gladiator_id=s.id;
    insert into public.wallet_ledger(gladiator_id,receipt_id,money_delta,renown_delta,reason)
      values(g.id,receipt,-l.price,0,'market-purchase'),(s.id,sale_receipt,l.price-fee,0,'market-sale');
    -- Two UPDATEs (guard_reserved_item): release the listing reservation, then move the owner and item.ownerId together.
    update public.item_instances set item=jsonb_set(item,'{reservation}','null')
      where id=l.item_id and gladiator_id=s.id and item->'reservation'=jsonb_build_object('kind','listing','referenceId',l.id)
        and item->>'binding'='tradable' and item->>'origin' is distinct from 'renown';
    if not found then raise exception 'listed item unavailable'; end if;
    update public.item_instances set gladiator_id=g.id,item=jsonb_set(item,'{ownerId}',to_jsonb(g.id::text)) where id=l.item_id;
    update private.market_listings set status='sold',terminal_receipt_id=receipt,buyer_gladiator_id=g.id where id=l.id;
    delete from public.market_offers where id=l.id;
    update public.gladiators set peak_strength=next_peak where id=g.id and peak_strength<>next_peak;
  end if;
  return result;
end $$;
revoke all on function private.market_command(uuid,uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.market_command(uuid,uuid,jsonb,text) to service_role;

-- B6. Showoff and upgrade data in the public profile.
-- public.public_profiles gains titles (the earned title ids) and achievements (the four counts), written by the projector below.
alter table public.public_profiles add column if not exists titles jsonb not null default '[]'::jsonb,
  add column if not exists achievements jsonb;

-- private.project_character: 24-dungeons.sql's complete projector (the latest source; no later one restates it), with two changes: a
-- worn item on the card carries upgrade when the item has one, and the public_profiles upsert (its insert, conflict update and
-- distinct-from comparison) writes titles and achievements. The ACL is restated from 22-titles.sql: the backend's (service_role) only.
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
      when 'heavy-boots' then 'feet-heavy' end as silhouette
    from public.item_instances i where i.gladiator_id=gid
      and i.id in (select value::uuid from jsonb_each_text(b->'equipment') where value is not null)
  ) equipment where silhouette is not null;
  -- M24: the chosen look, null for the legacy look. M28: the worn title, null for none.
  actor:=jsonb_build_object('gladiatorId',g.id,'name',g.name,'classId',b->'classId','equipmentSilhouettes',silhouettes,'appearance',g.appearance,
    'title',g.worn_title,'league',g.league,'level',g.level,
    'phase',private.slot_phase(case when idle then g.processed_slot_index else coalesce(a.slot_index,g.processed_slot_index) end),
    'location',case when idle then 'camp' when a.id is null then 'orientation'
      when a.resolved_kind='expedition' then 'expedition:'||(a.requested->>'expeditionId')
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
revoke all on function private.project_character(uuid) from public, anon, authenticated;
grant execute on function private.project_character(uuid) to service_role;

-- public.public_profile_reads: 22-titles.sql's invoker read, with titles and achievements added. The WITH clause restates
-- security_invoker and the grants are restated after it, revokes first.
create or replace view public.public_profile_reads with(security_invoker=true) as
  select p.gladiator_id,jsonb_build_object('actor',w.actor,'combatStrength',p.combat_strength,'rating',p.rating,'prestige',p.prestige,
    'build',p.build,'joinedAtMs',p.joined_at_ms,'arenaRecord',(select jsonb_build_object(
      'wins',coalesce(sum(s.human_wins),0)::bigint,'losses',coalesce(sum(s.human_losses),0)::bigint)
      from public.arena_standings s where s.gladiator_id=p.gladiator_id),'banner',p.banner,'titlesEarned',p.titles_earned,
    'titles',p.titles,'achievements',p.achievements) as profile
  from public.public_profiles p join public.world_actor_reads w using(gladiator_id);
revoke all on public.public_profile_reads from public,anon,authenticated,service_role;
grant select on public.public_profile_reads to anon,authenticated,service_role;

-- Each gladiator is projected once (an unchanged row is not written).
select public.refresh_projections();

notify pgrst, 'reload schema';
