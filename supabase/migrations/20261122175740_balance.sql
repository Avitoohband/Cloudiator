-- Supabase CLI 2.120.0, db pull balance --local --schema public,private --diff-engine pg-delta --yes.
-- Generated from supabase/sql/35-balance.sql on M01-M40. Completed from the source: its statements in its order. The draft dropped the
-- bot index arena_one_bot_per_slot, the four views public.arena_standing_reads, public.gladiator_history_counts,
-- public.gladiator_history_reads and public.owner_state (then recreated them, restating their ACLs), the side key and the nine league
-- CHECKs; created the six tables with their CHECKs as deparsed expressions (the three step CHECKs as ORs of ANDs, not the source's
-- pair form), added the four columns, then after the 38 functions added the side key, the CHECKs, the foreign keys, the views, the
-- index, the four triggers and the five policies; restated the new tables' and new functions' grants role by role; and left out the
-- tables' other revokes, the restated functions' (unchanged) ACLs, the inactive v3 row, the result details and promotion backfills
-- and the schema reload. The 38 function bodies (7 new, 31 restated) equal the source's, character for character; the views are the
-- source's, replaced in place (their ACLs kept). The source's two reapplicable DO blocks (the side key, replaced only when it differs,
-- and the loop granting the two private tables) are written as the plain statements they run on M40. Supabase owns the transaction.
SET local check_function_bodies = off;

-- Patch 2.0 (M41): balance, rules v3. Reapplicable on M40 for local iteration (create or replace, create table if not exists,
-- insert ... on conflict do nothing); deploy only the separately generated migration M41, completed from this file (committed
-- M01-M40 are immutable). Local only: M41 is generated after M40 (plan Task 17), and the hosted push, the game-command and
-- game-worker deploys, the 2.0 client and the switch each wait for Avi's go, in the release order of the M41 record
-- (docs/operations/migrations.md; batch-2 ruling R1). Plan docs/superpowers/plans/2026-11-17-2.0-balance.md ("Global
-- Constraints") with Avi's decisions of 2026-11-17. Each task adds its section; a later section that restates a function already
-- restated here edits that statement in place. Every function is security invoker with an empty search path, and each restated
-- function is copied from its latest source (01-34, 34-items.sql included) and changed only as its section says (same signature,
-- language, volatility, revokes and grants). No SECURITY DEFINER; every CHECK after the functions it calls. No game number,
-- price, reward or rule changes beyond what a section names.
--
-- 1. Rules v3 version plumbing and the fenced rules switch (Task 10).
--    - private.rules_versions gains v3, inactive. Only the switch below activates it.
--    - private.rules_at_least_v2(version) (new; sql, immutable): true for v2 and v3, false for any other version and for null, so
--      its negation stands exactly for "is distinct from 'v2'". EXECUTE for service_role only. Where the database tests a version
--      for a v2 capability (the economy: the Training allowance, the dungeon cost, the salvage price; dungeons; bots; free
--      tournaments), v3 counts as v2 or later (plan decision D1).
--    - Every function whose latest definition in 01-34 compares a version with 'v2' (the task's scan-v2.py) is restated with each
--      capability test x='v2' (x is distinct from 'v2', x<>'v2') replaced by private.rules_at_least_v2(x) (its negation), and
--      each '"v2"'::jsonb equality by the job's own version (to_jsonb(j.rules_version)); nothing else changes:
--      private.season_prizes, private.boundary_recompute (21-economy.sql); private.freeze_bot_duty, private.valid_preparation,
--      private.boundary_check_stamina, private.accept_pairing, private.boundary_pair, private.accept_grouping,
--      private.accept_arena_result (24-dungeons.sql); private.inventory_command, private.planning_command,
--      private.boundary_snapshot (34-items.sql). inventory_command's salvage sale tests a stamped version for "v1, or v2 or later"
--      and prices v2-or-later at 4 (v3 sells salvage at v2's value).
--      Left unchanged: private.switch_to_economy_v2 (the one-time economy cut from v1 to v2); private.backfill_titles (its 'v2' is
--      the key of the economy cut's own record in private.economy_switches, which v3 never adds to: a lookup, not a capability
--      test); private.frozen_health_potion (34-items.sql; its in ('v1','v2') is a v3 capability test, batch-2 ruling R17).
--    - private.rules_switches (new): one record per rules switch, today only v3 (its database time and returned result). Row
--      security on, no policy, no privilege for any API role (service_role included), as private.economy_switches.
--    - private.switch_to_rules_v3() (new; no EXECUTE for any API role): the database owner runs it once at the 2.0 release, with no
--      open boundary and Avi's go (docs/operations/runbook.md, "The rules switch (2.0)"; plan decision D9). It locks the
--      coordinator; a stored result answers again with replayed: true; otherwise it refuses with SQLSTATE 55000 an open boundary
--      ('open boundary'), an active version other than v2 ('unexpected rules version'), a missing v3 row ('missing v3') and a
--      transaction isolation other than read committed ('unsupported transaction isolation'). Then it sets v2 inactive and v3
--      active, advances public.world_revision_state.revision once (the deferred mirror publishes the version at commit), stores and
--      returns {ok:true, version:'v3', switchedAtMs, replayed:false}. Boundaries opened afterwards freeze v3; a boundary, snapshot,
--      job or tournament frozen before keeps v2 and runs with the v2 executors (runbook "Retained-rule deployments"). No wallet,
--      build or gladiator changes: v2 and v3 share the economy. Section 6 adds, after the refusals, the population fence and the
--      free attribute reset: one grant for every gladiator then in camp but a bot (see section 6).
--
-- 2. v3 fighters carry Arena aim; dungeon results freeze the entry boss (Task 11).
--    - Every v3 fighter snapshot carries arenaHitBonus, its weapon's Arena aim: a JSON number from 0 to 0.05 (RULES_V3.combat.
--      maximumArenaHitBonus; fractional allowed; PvE fighters 0). v1 and v2 snapshots and logs never have the key (plan decision
--      D8). "v3" is the frozen version itself, as the worker's isRulesV3.
--    - private.valid_preparation (section 1's statement, edited in place): a v3 preparation's arenaFighter and npcTemplate each
--      carry it; a v1 or v2 preparation with it is refused.
--    - private.accept_arena_result (section 1's statement, edited in place) and private.accept_tournament_result (restated from
--      10-tournament-results.sql): each logged participant's arenaHitBonus equals its frozen fighter's (absent from both before
--      v3). The pairing's sides, NPC templates and bracket entries are already compared with the frozen preparation as whole
--      objects (private.accept_pairing, private.valid_bracket), so they include it unchanged.
--    - private.safe_battle_log and private.safe_party_log (restated from 34-items.sql): a v3 log's every participant carries it,
--      checked as a number from 0 to 0.05 outside the positive-integer whitelist, and the public projection keeps it; a v1 or v2
--      log with the key is refused, and its projection is the 34-items.sql one byte for byte.
--    - private.accept_dungeon_result (restated from 34-items.sql): a v3 plan carries the entry boss it froze before room 1
--      (DungeonRunPlan.boss), exactly entryArmor, averageArmor, maxHp and damage. entryArmor equals the party's armor logged in
--      fight 1, by seat, one per seat of the run; averageArmor the mean of least(35, armor) (RULES_V3.dungeon.armorCap) over
--      those seats, or in Troll Hall over the gladiators' seats only (RULES_V3 armorSource human-entry-seats), summed in seat
--      order in double precision as the worker computes it; maxHp and damage are positive safe integers equal to the major's
--      logged maxHealth and weaponDamage in fight 4 when the party reached it. A v2 plan with a boss is refused.
--
-- 3. Arena evenings pair three bouts per entrant (Task 12).
--    - A v3 Arena entry is an evening of three bouts, all revealed at minute 60 (plan decisions D4, D5; the bouts are the worker's
--      matchArenaEvening). private.arena_assignments gains round (smallint, 1 to 3, default 1: every v1 and v2 bout is round 1), and
--      private.arena_assignment_sides holds one row per bout an activity has a side in: its primary key becomes (activity_id,
--      battle_id) (was activity_id; every existing row stays unique; unique (battle_id, side) is kept). The partial unique index
--      arena_one_bot_per_slot becomes arena_one_bot_per_round: a bot fights at most one bout a round of a slot (a v1 or v2 slot has
--      round 1 only, so one a slot as before).
--    - private.pairing_input (restated from 24-dungeons.sql): the history window of the job's version, v3 the 54 slots before the
--      target (historyFromSlot target-54, RULES_V3.matchmaking.recentPairingSlots; the v3 worker refuses a narrower window), v1 and v2
--      the 18 as before, byte for byte.
--    - private.accept_pairing (section 1's statement, edited in place), v3 only: every bout names its round, a JSON 1, 2 or 3, and has
--      the v3 battle id, arena:<slot>:r<round>:<first>:<second> or arena:<slot>:r<round>:<entrant>:npc; every regular entrant is a
--      side exactly once in each round; no two bouts of the evening have the same pair; sides and NPC templates equal the frozen values
--      as before. An NPC sentinel becomes an eligible bot (the strength band and duty rules as before) only if that bot fights no other
--      bout of the same round and has not met this human earlier in the evening; its battle id is
--      arena:<slot>:r<round>:<entrant>:bot:<botId>. Every stored bout writes its round. v1 and v2 acceptance is unchanged.
--    - private.prepare_activity_jobs (restated from 34-items.sql): an Arena activity gets one simulation per bout it has a side in
--      (one in v1 and v2, three in a v3 evening, shared with the other side's activity), a v3 bout's input also naming its round; every
--      human side keeps carrying its frozen healthPotion (batch-2 ruling R2: the worker allows a drink in round r while the frozen
--      count is at least r). The activity's reveal and settlement wait for every one of its bouts. v1 and v2 inputs are unchanged.
--    - private.accept_arena_result (section 1's statement, edited in place): a bot bout's input assignment equals the stored one with
--      each human side's frozen healthPotion, as prepare_activity_jobs writes it (it was compared with the stored one exactly, so a v3
--      bot bout whose human held a potion was refused); a v3 bout's input names its assignment's round, and every potion drink in its
--      log is a human side's whose frozen healthPotion has the drink's share and a count of at least the round (R2): never the NPC's
--      or the bot's.
--    - private.health_potion_most (restated from 34-items.sql): an Arena entry drinks at most 3, one a bout (was 1). Only v3 freezes a
--      potion, so the set-aside at the cutoff and its trim at phase 8 change for v3 evenings only.
--    - Read, not restated (ruling R16): private.activity_potions_drunk (34-items.sql) already counts the drinks of every side row of
--      the activity, and private.settle_activity_core (34-items.sql) locks the one rating row every side row joins.
--    Revealing and settling an evening (per-bout reveals, renown and rating per bout, the readers that join arena_assignment_sides by
--    activity) are section 4's (Task 13).
--
-- 4. Arena evenings: results, reveal, settlement and history (Task 13). The domain is the oracle (arena.ts arenaOutcomes and
--    eveningRating, RULES_V3.arenaEvening; plan decisions D3, D4). v1 and v2 bouts are accepted, revealed, settled and listed as before.
--    - private.seeded_first_draw(seed) (new; plpgsql, immutable): the first value of the domain's seededRandom(seed), exactly. And
--      private.evening_rating_gain(winner, loser) (new; sql, immutable): a v3 bout's K-12 Elo gain from the two frozen ratings, in
--      double precision and rounded half up as the domain computes it. EXECUTE for service_role only.
--    - private.accept_arena_result (section 1's statement, edited in place), a v3 bout's outcome: a human bout pays 5 for the win and
--      1 for the loss, the winner's ratingDelta is the K-12 gain and the loser's its negative (zero-sum), and each ratingAfter is the
--      side's frozen rating plus its ratingDelta floored at 0; a bot bout pays 1 and 0 (it was v2's 2 and 0), a sentinel bout a win 1,
--      or 2 when the bout's frozen reward seed (its stored seed, the simulation job's) draws below one half first
--      (seededRandom(seed+':renown-rounding')), and a loss 0; a bot or sentinel bout never changes a rating. The reveal of a v3 evening
--      (still one reveal job at minute 60, after every bout's simulation) writes one bout stage a round, ordinal = round, each with its
--      own bout's frozen log, revealed and started at minute 60 ("Bout r of 3: victory" or "defeat"; a bot bout's stage unranked) and
--      records each bot bout in private.bot_arena_history; it writes nothing unless every bout's log is in.
--    - private.safe_settlement (restated from 24-dungeons.sql): a summary's bouts pass, checked and rebuilt key by key.
--    - private.arena_settlement_failure and private.arena_rewards (restated from 24-dungeons.sql), a v3 evening: every bout needs this
--      side's outcome, and every bout that is not a bot's the live rating equal to its frozen rating and its ratingBefore. Settlement
--      adds the renown of every bout; sets the rating once to the frozen pre-evening rating plus the nominal changes of its rated bouts,
--      floored at 0 (D3); adds one human win or loss a human bout; writes the results stage after the bouts (ordinal 4). The summary:
--      the evening's renown, a victory when most of its bouts were won, the applied rating change, and bouts, one a bout in round order
--      ({round, kind, result, renown, ratingDelta}, the nominal change; never public). A v3 evening has no arenaMode of its own.
--      Task 16 fix round 1: a rated evening's summary also keeps ratingBefore, its frozen pre-evening rating (never public), and
--      private.safe_settlement accepts it beside the bouts only (a whole number).
--    - public.result_details gains bouts (jsonb, null for every row but a v3 evening's; CHECK result_details_bouts_check: an Arena row's
--      array of one to three). private.result_details_on_activity (restated from 31-history-sellers.sql) and its backfill take the
--      league of an evening's first bout (31's scalar subquery raises on three side rows) and keep, of the summary's bouts, each round
--      and result and a bot bout's unranked mode.
--    - public.gladiator_history_reads and public.gladiator_history_counts (restated from 31-history-sellers.sql; SELECT for service_role
--      only, as 32 left them), public.gladiator_history_page and public.gladiator_history_tally (restated from 32-security-fixes.sql):
--      a v3 evening is one history row a bout, keyed <activity id>:<round>, with its own result, its own unranked mode and, while the
--      replay is kept, its own opponent (its round's bout stage); the counts count bouts. Other rows are as before.
--    - Read, not restated: private.prepare_activity_jobs (section 3) already makes the reveal and the settlement wait for every bout;
--      private.cleanup_history (24-dungeons.sql) deletes a slot's Arena detail by battle, so all of an evening's bouts; the owner's My
--      bouts reads the activity's summary (its bouts) and the bout stages by round; public.recent_results (project_character,
--      34-items.sql) keeps one public result an evening (its result by most bouts won).
--
-- 5. Six leagues and season-close demotion (Task 14). Avi's Option A (plan "Global Constraints"): Silver 25, Gold 60 and Champion 120
--    stay, Platinum 80 and Diamond 100 sit between Gold and Champion (RULES_V3.leagues), and nothing here changes a league. The domain
--    is the oracle: leagues.ts leaguesFor, league-demotion.ts seasonDemotions and repromotionAllowed, RULES_V3.leagueDemotion.
--    - The nine league CHECKs (public.gladiators, private.arena_ratings, private.arena_assignments, public.arena_standings,
--      private.tournaments, public.tournament_views, public.season_standings, private.season_awards, public.result_details) accept
--      the six names. Each keeps its name and the rest of its rule (result_details_check: a league only on an Arena row, or none);
--      result_details_bouts_check is untouched.
--    - private.league_rank (restated from 07-arena.sql) orders the six. public.arena_standing_reads (restated from 13-seasons.sql)
--      flags promoted and reward-eligible rows over the six.
--    - private.valid_preparation (section 1's statement, edited in place): a v3 preparation may also place in Platinum or Diamond, a v1
--      or v2 one only in the four. private.season_prizes (section 1's statement, edited in place): a season opened under v3 pays
--      Platinum and Diamond Gold's table (RULES_V3.seasons.placementsByLeague); v1 and v2 know no such league (null, as before).
--      Read, not restated: private.season_rules (13-seasons.sql; the close reads only its minimumHumanBouts, 5 in every version) and
--      private.valid_tournament_outcomes (10-tournament-results.sql; no league in its checks: a tournament's placement money is the
--      worker's, RULES_V3.tournament.placementsByLeague, Gold's for both new leagues).
--    - private.arena_ratings gains evening_human_wins and evening_human_losses (bigint, default 0, each between 0 and its human
--      counter): the regular-Arena human bouts of the rating row, which the demotion rule counts (the proposal's "60 human
--      regular-Arena bouts"). The human counters also count a tournament's fought bouts (10-tournament-results.sql
--      private.tournament_rewards), so they cannot. private.arena_rewards (section 4's statement, edited in place) adds a v3
--      evening's human wins and losses to both; private.guard_arena_rating (restated from 13-seasons.sql) keeps them from decreasing.
--      Only a v3 evening counts them: every bout of a season opened under v3 is one (no later boundary of it runs an older version).
--    - private.league_demotions (new): one row per demoted gladiator and closing season, from its league to the one below
--      (league_demotions_step_check: one of the five adjacent pairs), applied_at_ms set once, by the close, after the league changes.
--      A trigger (private.guard_league_demotion, new) keeps its identity and leagues and sets applied_at_ms once, from null.
--      private.league_state (new): one row per gladiator: capped_league (the league a demotion holds it at, never Champion; with its
--      demoted_season), demoted_season and promoted_season (the season of its last rise). Row security on, a backend_only policy,
--      service_role SELECT, INSERT and UPDATE only; both go with their gladiator (on delete cascade).
--    - private.guard_league (restated from 07-arena.sql; 07's trigger on public.gladiators runs the new body unchanged): a league
--      never decreases, except by exactly one rank against a matching unapplied private.league_demotions row (the old league to the
--      new one), which only a v3 season close writes.
--    - private.index_league_v3(level, earned_points, peak_strength) (new; sql, immutable): the v3 index league, as the worker's
--      leagueFor (arena.ts) under RULES_V3 from the same stored inputs the preparation sends it: 2 x level + floor(earned points / 5)
--      + floor(historical gear / 10), Silver 25, Gold 60, Platinum 80, Diamond 100, Champion 120. A close reads it for a cap's index
--      league (a preparation job, the worker's own placement, is removed after seven days). EXECUTE for service_role only.
--    - private.close_season (restated from 21-economy.sql): a season opened under v3 (plan decision D6), after its archive and awards
--      and in the same transaction, demotes as seasonDemotions. A record is a human gladiator's rating row of that season in its
--      current league: its regular-Arena human bouts (the evening counters) and wins, and its promotion season. In each league above
--      Bronze with at least 20 active members (a bout) and at least 10 eligible ones (60 bouts, not promoted in that season or the
--      one before), the bottom tenth by exact win rate drop one league: a member drops when at most floor(eligible / 10) eligible
--      peers, itself included, have a win rate at or below its own (cross-multiplied counts, so a tie at the quota stays and a
--      strictly lower rate can drop). For each, in gladiator order: its demotion row, its league one lower, its cap there with the
--      season, its row applied. Then it lifts a cap as repromotionAllowed: demoted in an earlier season, in its capped league, 60
--      bouts there this season, at least half won, and its index league above the cap; the league itself rises at the gladiator's
--      next boundary (one league per lift: section 6). A v1 or v2 season closes as before.
--    - private.boundary_recompute_leagues (restated from 24-dungeons.sql): a capped gladiator is placed at least(index league, cap),
--      never below its league, so a demoted gladiator stays down until a close lifts its cap; and whenever a league rises (in any
--      version, so promotions before the switch count) it records that season as the promotion season (protection: that season
--      and the next). Rating rows stay keyed by league: none changes league.
--    - A backfill (reapplicable, keeps recorded seasons): each human gladiator above Bronze rose into its league in the first season
--      it holds a rating row there (the recompute inserts that row when it rises), recorded as its promotion season.
--
-- 6. The free attribute reset (Task 15; Avi's decision of 2026-11-17: one free, optional attribute reset per gladiator, available after
--    the 2.0 release, once; plan decision D7). It is used through Plan a build: queue-build with freeReset, the class unchanged, points
--    may go down. The grant is spent when that build takes effect at its boundary; cancelling or revising the pending build before then
--    keeps it.
--    - public.attribute_resets (new): one row per granted gladiator (on delete cascade): granted_at_ms, and used_at_ms and used_slot,
--      both null until its reset build takes effect (attribute_resets_used_check), then set once: a BEFORE UPDATE trigger
--      (private.guard_attribute_reset, new; fix round 1) keeps gladiator_id and granted_at_ms, and lets used_at_ms and used_slot change
--      only from null to a value, together; any other update raises 'immutable attribute reset' (the backend's own UPDATE included).
--      Row security on; its owner reads its own row through the owner_read recipe of public.stamina_potion_days, because the owner
--      read (public.owner_state, an invoker view a signed-in player reads) shows it; service_role SELECT and UPDATE (the invoker
--      private.apply_pending_build needs the UPDATE); no client role writes it. (The plan named a private, service_role-only table; an
--      invoker owner read cannot read the private schema.)
--    - private.switch_to_rules_v3 (section 1's statement, edited in place): after its refusals, the population fence of
--      21-economy.sql's switch: it takes the advisory lock (1600001,1) exclusively, which every gladiator creation (public.create_gladiator,
--      private.create_bot, 24-dungeons.sql) holds shared from before its account lock to its commit, so the creations under way commit
--      first and new ones wait for the switch's commit (they are created under v3, without a reset). Then, in a separate READ COMMITTED
--      statement that sees every gladiator committed by then, it grants one reset (granted_at_ms = switchedAtMs) to each one that is not
--      in private.bots, in the switch's transaction. Its result is unchanged; a replay grants nothing.
--    - private.planning_command (section 1's statement, edited in place), queue-build: an optional freeReset, exactly true, alone or with
--      the health-potion share (batch-2 ruling R12); any other value is invalid. It needs v3 active and the gladiator's grant unused,
--      else invalid. The class stays the current build's; the "no attribute below the current build" check is skipped: every attribute
--      is a number from 0 and the points together stay within the points earned (a revision with freeReset keeps that zero floor), and
--      at least one attribute must be below the CURRENT build's (fix round 1: a reset build that takes no point back would spend the
--      reset for nothing; it is invalid, and the same build without freeReset is a plain one). The
--      pending build carries freeReset: true beside its build, and the health-potion share is the one sent, else the current build's,
--      else 40, as for any build. A build queued without it replaces a pending reset build like any other, and keeps the grant.
--    - private.apply_pending_build (restated from 02-build-schedule.sql): when a pending build with freeReset takes effect, it sets the
--      grant's used_at_ms (private.planning_now_ms()) and used_slot (the boundary's slot), once; a missing unused grant raises.
--    - public.owner_state (restated from 34-items.sql): attributeReset, null without a grant, 'used' once spent, 'pending' while the
--      pending build has freeReset, else 'available'; and attributeResetUsedAtMs, the start of the slot the reset build took effect in
--      (used_slot x 4,800,000), or null.
--    - private.close_season (section 5's statement, edited in place; the controller's ruling on Task 14's review, Minor 4): a lifted cap
--      raises the league ONE step (the proposal's "the next threshold"), never two at once: the lift moves the cap to the league above
--      it, or removes it when that league is the gladiator's index league; private.boundary_recompute_leagues (unchanged) then places
--      the gladiator at least(index league, cap) at its next boundary, and each further league needs another earned lift.
--
-- 7. The demotion reads (Task 16 fix round 1; the controller's ruling: a demoted player must be told, as the approved mockup shows: the
--    marks in a finished season's standings and a notice at the season's end).
--    - public.season_demotions (new): one row per demotion of a v3 close: its season, the league the gladiator left, the gladiator and
--      the league below (season_demotions_step_check: the five adjacent pairs). Read as public.season_standings is (the archive beside
--      it): row security on, a player_read policy using (true) for anon and authenticated, SELECT for both; service_role SELECT and
--      INSERT; no foreign key (archives outlive their characters, as season_standings); private.guard_frozen refuses every update and
--      delete.
--    - public.league_demotion_notices (new): one row per demotion for its owner's notice: the season, the leagues, and the regular-Arena
--      human bouts and wins the rule counted that season (the evening counters), and when the close ran. Its owner reads its own rows
--      (the owner_read recipe of public.attribute_resets); service_role SELECT and INSERT; no client role writes it; it goes with its
--      gladiator (on delete cascade); private.guard_frozen refuses every update.
--    - private.close_season (section 5's statement, edited in place): with each demotion row it writes one row of each.
--
-- Lock order (section 1): the switch takes the coordinator row, as every boundary step does, and writes only private.rules_versions,
-- public.world_revision_state and private.rules_switches (no account or wallet lock); section 6 adds the population fence after the
-- coordinator and its inserts into public.attribute_resets, whose foreign-key checks take FOR KEY SHARE on every gladiator row (see
-- the lock order of section 6). A command that reads the active
-- version (a dungeon choice, a salvage sale) answers the same under v2 and v3, except a salvage sale prepared under v2 that waits
-- across the switch: it answers unavailable, as across the economy switch, and is prepared again. The restated functions keep
-- their sources' locks.
--
-- Lock order (section 2): no lock is added; each restated or edited function keeps its source's locks.
--
-- Lock order (section 3): the table changes run before any function of the section is called, in the file's (and M41's) one
-- transaction. Adding round with a constant default rewrites no row; its CHECK scans private.arena_assignments under ACCESS EXCLUSIVE.
-- The key of private.arena_assignment_sides is replaced only when it differs (a reapplied file keeps it): the drop and the new unique
-- index build hold ACCESS EXCLUSIVE on that table until commit, so its readers and writers wait (one row per regular-Arena side kept
-- in retention: a small table), and none ever sees it without a key. Dropping arena_one_bot_per_slot holds ACCESS EXCLUSIVE on
-- private.arena_assignments until commit while arena_one_bot_per_round is built over its bot rows. The restated and edited functions
-- keep their sources' locks: accept_pairing's bot checks read private.arena_assignments under the pairing job's row lock as before,
-- and the bot index still refuses a second row for one bot in one round of a slot, whatever writes it.
--
-- Lock order (section 4): adding public.result_details.bouts (no default) rewrites no row; its CHECK scans the table under ACCESS
-- EXCLUSIVE until commit (one row per settled Arena bout or expedition kept 90 days), so its readers (the history functions) and its
-- one writer (the settlement trigger) wait for the file's (and M41's) one transaction. The backfill inserts nothing on M40's data (every
-- settled row already has its details) and takes only that table's row locks. The restated functions keep their sources' locks:
-- settlement already locks the activity's one rating row through all its side rows (private.settle_activity_core) before
-- private.arena_rewards updates it once; the reveal writes only the activity's own stages and private.bot_arena_history rows.
--
-- Lock order (section 5): the table changes run before any function of the section is called, in the file's (and M41's) one
-- transaction. Each of the nine CHECK replacements holds ACCESS EXCLUSIVE on its table until commit and scans it once to validate (a
-- widened list accepts every existing row; nothing is rewritten): public.gladiators (every command and boundary phase reads it, so
-- they wait for that transaction), private.arena_ratings, private.arena_assignments, public.arena_standings, private.tournaments,
-- public.tournament_views, public.season_standings, private.season_awards and public.result_details. Adding the two evening counters
-- with a constant default rewrites no row; their CHECK scans private.arena_ratings under the same lock. The two new tables lock
-- nothing else; the promotion backfill reads public.gladiators and private.arena_ratings and inserts only private.league_state rows.
-- M41 runs it all after M40 with no boundary in flight (the release order). A close (private.close_season, under the coordinator,
-- boundary and season row locks as before) takes, after its awards, for each demoted gladiator in gladiator id order its account
-- lock and gladiator row, then its demotion and league state rows, and for each lifted cap in gladiator id order its account lock
-- and league state row: a second and third ascending pass after the awards' (a concurrent command that locks two accounts in another
-- order can deadlock with it; PostgreSQL aborts one, and an aborted boundary is retried whole). private.boundary_recompute_leagues
-- reads and writes the member's league state row under the account lock and gladiator row it already holds; private.guard_league
-- reads private.league_demotions inside the update it guards. The other restated and edited functions keep their sources' locks.
-- Section 7 (Task 16 fix round 1): the close inserts each demotion's two projection rows right after its demotion row, under the same
-- account lock and gladiator row; the new tables lock nothing else.
--
-- Lock order (section 6): creating public.attribute_resets and its update trigger locks nothing else. The switch takes the coordinator
-- row, then the population fence (advisory lock 1600001,1, exclusive), then inserts the grants: no account or wallet lock, but each
-- inserted row's foreign-key check takes FOR KEY SHARE on its gladiator row, so every gladiator row is share-locked from that insert
-- until the switch commits (fix round 1; review Minor 1). Consequences, each failing closed: a command that takes a gladiator row
-- FOR UPDATE (select ... for update) waits for the switch's commit (a plain update of a gladiator does not: FOR NO KEY UPDATE does not
-- conflict with FOR KEY SHARE); a command that holds one gladiator FOR UPDATE and then locks another can deadlock with the insert
-- (40P01: PostgreSQL aborts one of the two); an account deletion that commits between the insert's snapshot and its foreign-key check
-- aborts the switch (23503). An aborted switch changes nothing (one transaction: no version flip, no grant, no record) and is run
-- again (runbook "The rules switch (2.0)"). A creation takes the fence shared and then its account lock, and never the coordinator;
-- boundary steps take the coordinator first and never the fence, so the switch can wait for a creation, and a creation for the
-- switch's commit, without a cycle through the fence or the coordinator (as for the economy switch). queue-build reads the gladiator's
-- grant under the account lock it already holds; private.apply_pending_build updates it (through private.guard_attribute_reset, which
-- reads only the row it guards) under the same account lock and the builds row it already holds; the owner read takes no lock. A
-- command that reads the active version while the switch commits sees v2 and no grant, or v3 and every grant (one commit).


-- 1. Rules v3 version plumbing and the fenced rules switch (Task 10).

-- The retained v3 row, inactive until the switch.
insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing;

-- private.rules_at_least_v2(version): the v2 capabilities test. True for v2 and v3; false otherwise, null included.
create or replace function private.rules_at_least_v2(version text) returns boolean
language sql immutable security invoker set search_path='' as $$
  select coalesce(version in ('v2','v3'),false)
$$;
revoke all on function private.rules_at_least_v2(text) from public,anon,authenticated;
grant execute on function private.rules_at_least_v2(text) to service_role;

-- The functions whose latest definition (01-34) tests a version against 'v2', each from that source, with only its capability tests
-- replaced (section 1 above).

-- private.season_prizes: 21-economy.sql. A season opened under v3 pays the v2 table in the four leagues (RULES_V3.seasons
--   spreads v2's; section 5 adds Platinum and Diamond).
--   Section 5: a v3 season pays Platinum and Diamond Gold's table (RULES_V3.seasons.placementsByLeague); v1 and v2 have no such league.
create or replace function private.season_prizes(version text, league text) returns jsonb
language sql immutable security invoker set search_path='' as $$
  select case
    when version='v1' and league in ('bronze','silver','gold','champion') then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when version='v3' and league in ('platinum','diamond') then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    when private.rules_at_least_v2(version) then case league
      when 'bronze' then '[{"money":200,"renown":100,"title":"champion","badge":"gold"},{"money":120,"renown":60,"title":null,"badge":"silver"},{"money":80,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'silver' then '[{"money":300,"renown":100,"title":"champion","badge":"gold"},{"money":180,"renown":60,"title":null,"badge":"silver"},{"money":120,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'gold' then '[{"money":400,"renown":100,"title":"champion","badge":"gold"},{"money":240,"renown":60,"title":null,"badge":"silver"},{"money":160,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
      when 'champion' then '[{"money":500,"renown":100,"title":"champion","badge":"gold"},{"money":300,"renown":60,"title":null,"badge":"silver"},{"money":200,"renown":40,"title":null,"badge":"bronze"}]'::jsonb
    end
  end
$$;
revoke all on function private.season_prizes(text,text) from public,anon,authenticated;
grant execute on function private.season_prizes(text,text) to service_role;

-- private.boundary_recompute: 21-economy.sql. A v3 preparation input carries the Training allowance count.
create or replace function private.boundary_recompute(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; m record; now_ms bigint:=private.planning_now_ms();
begin
  select * into b from private.boundaries where slot_index=target;
  for m in select bm.gladiator_id,g.level,g.earned_points,g.peak_strength,bu.current_build from private.boundary_members bm
    join public.gladiators g on g.id=bm.gladiator_id join public.builds bu on bu.gladiator_id=bm.gladiator_id
    where bm.slot_index=target and not exists(select 1 from private.jobs j where j.dedupe_key='prepare:'||target||':'||bm.gladiator_id)
    order by bm.gladiator_id loop
    insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,input,rules_version,due_at_ms)
      values('prepare','prepare:'||target||':'||m.gladiator_id,target,m.gladiator_id,jsonb_build_object(
        'gladiatorId',m.gladiator_id,'slotIndex',target,'rulesVersion',b.rules_version,'build',m.current_build,
        'items',(select coalesce(jsonb_agg(i.item order by i.id),'[]'::jsonb) from public.item_instances i where i.gladiator_id=m.gladiator_id
          and i.id in (select e.value::uuid from jsonb_each_text(m.current_build->'equipment') e where e.value is not null)),
        'level',m.level,'earnedPoints',m.earned_points,'peakStrength',m.peak_strength)
        ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingActivitiesEarlierInDay',
          (select count(*) from private.settled_slots s where s.gladiator_id=m.gladiator_id and s.resolved_kind='training'
            and s.slot_index>=target-target%3 and s.slot_index<target)) else '{}'::jsonb end,b.rules_version,now_ms)
      on conflict (dedupe_key) do nothing;
  end loop;
  if exists(select 1 from private.jobs j where j.kind='prepare' and j.slot_index=target and j.status='operator') then return 'operator'; end if;
  if exists(select 1 from private.jobs j where j.kind='prepare' and j.slot_index=target and j.status<>'completed') then return 'preparation'; end if;
  -- Adopt the recomputed capacity (a rules version can change it): absolute stamina is preserved, clamped down, never refilled.
  for m in select bm.gladiator_id,bm.owner_id,(j.result->>'staminaMaximum')::bigint as maximum from private.boundary_members bm
    join private.jobs j on j.dedupe_key='prepare:'||target||':'||bm.gladiator_id
    join public.gladiators g on g.id=bm.gladiator_id
    where bm.slot_index=target and g.stamina_maximum<>(j.result->>'staminaMaximum')::bigint order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    update public.gladiators set stamina_maximum=m.maximum,stamina_current=least(stamina_current,m.maximum) where id=m.gladiator_id;
  end loop;
  return private.boundary_recompute_leagues(target);
end $$;
revoke all on function private.boundary_recompute(bigint) from public,anon,authenticated;
grant execute on function private.boundary_recompute(bigint) to service_role;

-- private.freeze_bot_duty: 24-dungeons.sql. Bots stay on duty under v3.
create or replace function private.freeze_bot_duty(target bigint) returns void
language sql security invoker set search_path='' as $$
  insert into private.bot_slot_duty(slot_index,gladiator_id,directive,role,returns_at_ms)
  select target,g.id,case when roster.on_duty then r.directive else 'off-duty' end,b.role,
    case when roster.on_duty and r.directive='off-duty' then (target-target%18+6)*4800000 end
  from private.boundaries boundary
  cross join private.bots b
  join public.gladiators g on g.id=b.gladiator_id
  join private.bot_routines r on r.member_key=b.member_key and r.week_index=((target-72)%126+126)%126
  cross join lateral (select b.active and private.rules_at_least_v2(boundary.rules_version)
    and (select count(*) from private.boundary_members bm where bm.slot_index=target)<45 as on_duty) roster
  where boundary.slot_index=target and boundary.phase=3 and not boundary.members_frozen
    and g.processed_slot_index=target-1
  on conflict(slot_index,gladiator_id) do nothing
$$;
revoke all on function private.freeze_bot_duty(bigint) from public,anon,authenticated,service_role;
grant execute on function private.freeze_bot_duty(bigint) to service_role;

-- private.valid_preparation: 24-dungeons.sql. A v3 preparation carries the dungeon cost and the Training allowance.
--   Section 2: a v3 Arena fighter and NPC template carry the Arena aim; a v1 or v2 one never has it.
--   Section 5: a v3 preparation may also place in Platinum or Diamond; a v1 or v2 one only in the four leagues.
create or replace function private.valid_preparation(job uuid,result jsonb) returns boolean language plpgsql stable security invoker set search_path='' as $$
declare j private.jobs%rowtype; k text; v jsonb;
begin
  select * into j from private.jobs where id=job;
  if not found then return false; end if;
  if jsonb_typeof(result) is distinct from 'object' or result->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(result->'snapshot') is distinct from 'object' or jsonb_typeof(result->'derived') is distinct from 'object'
    or jsonb_typeof(result->'costs') is distinct from 'object' then return false; end if;
  -- Type guards precede enumeration and casts; SQL expression evaluation order is not a validation boundary.
  if result->'costs' ? 'dungeon' then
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
      and not (j.rules_version='v3' and result->'league' in ('"platinum"'::jsonb,'"diamond"'::jsonb))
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
    if j.rules_version='v3' then
      if jsonb_typeof(result->k->'arenaHitBonus') is distinct from 'number' then return false; end if;
      if (result->k->>'arenaHitBonus')::numeric not between 0 and 0.05 then return false; end if;
    elsif result->k ? 'arenaHitBonus' then return false;
    end if;
  end loop;
  return true;
end $$;
revoke all on function private.valid_preparation(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.valid_preparation(uuid,jsonb) to service_role;

-- private.boundary_check_stamina: 24-dungeons.sql. The v3 Training allowance, the decimal-spelled prices and the dungeon cost.
create or replace function private.boundary_check_stamina(target bigint) returns text language plpgsql security invoker set search_path='' as $$
begin
  -- Reject a malformed immutable v2 snapshot before pricing casts or any activity write. Historical v1 omits this field.
  if exists(select 1 from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null and private.rules_at_least_v2(s.rules_version)
      and jsonb_typeof(s.snapshot->'trainingAllowed') is distinct from 'boolean') then
    raise exception 'invalid Training allowance snapshot';
  end if;
  with chosen as (
    select a.id,s.snapshot,s.rules_version,case when private.rules_at_least_v2(s.rules_version) and a.requested->>'kind'='training'
      and s.snapshot->'trainingAllowed'='false'::jsonb then 'rest' else a.requested->>'kind' end as kind
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=target and a.status='preparing' and a.resolved_kind is null
  ), priced as (
    -- A validated v2 cost can have an integral decimal spelling (40.0). Keep historical v1 pricing unchanged.
    select c.id,c.kind,case when private.rules_at_least_v2(c.rules_version) then (c.snapshot->'costs'->>c.kind)::numeric::bigint
      when c.kind<>'dungeon' then (c.snapshot->'costs'->>c.kind)::bigint end as cost,
      (c.snapshot->'starting'->'stamina'->>'current')::bigint as stamina
    from chosen c
  ), resolved as (
    select p.*,case when p.kind='dungeon' and p.cost is null then true else p.cost>p.stamina end as fallback from priced p
  )
  update public.activities a set resolved_kind=case when r.fallback then 'rest' else r.kind end,
    fallback=r.fallback,stamina_debit=case when r.fallback then 0 else r.cost end
  from resolved r where r.id=a.id;
  return null;
end $$;
revoke all on function private.boundary_check_stamina(bigint) from public,anon,authenticated;
grant execute on function private.boundary_check_stamina(bigint) to service_role;

-- private.accept_pairing: 24-dungeons.sql. The frozen-pool checks, the free-tournament routes and bot substitution under v3;
--   every frozen version equals the job's own.
--   Section 3: a v3 evening, every regular entrant a side once in each of the rounds 1-3 under the v3 battle ids, no pair twice, and a
--   bot at most once a round and never twice against one human.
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
  evening:=coalesce(j.rules_version='v3',false);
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
revoke all on function private.accept_pairing(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.accept_pairing(uuid,jsonb) to service_role;

-- private.boundary_pair: 24-dungeons.sql. Requested-Arena candidates, free tournaments and dungeon grouping under v3.
create or replace function private.boundary_pair(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare b private.boundaries%rowtype; season bigint; l text; now_ms bigint:=private.planning_now_ms(); seed text; input jsonb; dungeon text; has_arena boolean;
  required_level integer; humans integer; pool jsonb; chosen uuid[]; used uuid[]:='{}'::uuid[];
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
    -- The coordinator commits all grouping jobs together. Resume the same batch, even after one pool has been accepted.
    -- Hardest first gives the only level-12 bot to Troll Hall when eligible. Each dungeon uses the global vacancy cap.
    for dungeon,required_level in select d.id,d.required_level from (values
      (1,'troll-hall',12),(2,'raider-stronghold',7),(3,'wolf-den',3)) d(priority,id,required_level) order by d.priority loop
      input:=private.grouping_input(target,dungeon,b.rules_version);
      humans:=jsonb_array_length(input->'entrants');
      continue when humans=0;
      select coalesce(jsonb_agg(candidate.entry order by candidate.id),'[]'::jsonb),coalesce(array_agg(candidate.id),'{}') into pool,chosen
      from (
        select a.gladiator_id as id,jsonb_build_object('gladiatorId',a.gladiator_id,'activityId',a.id,'name',g.name,
          'level',s.snapshot->'starting'->'level','role',d.role) as entry
        from private.bot_slot_duty d join public.activities a on a.slot_index=d.slot_index and a.gladiator_id=d.gladiator_id
        join private.activity_snapshots s on s.activity_id=a.id join public.gladiators g on g.id=a.gladiator_id
        where d.slot_index=target and d.directive='on-call' and a.status='preparing' and s.rules_version=b.rules_version
          and a.gladiator_id<>all(used) and (s.snapshot->'starting'->>'level')::int>=required_level
          and (s.snapshot->'starting'->'stamina'->>'current')::bigint>=(s.snapshot->'costs'->>'dungeon')::numeric
        order by a.gladiator_id limit (3*((humans+2)/3)-humans)
      ) candidate;
      used:=used||chosen;
      if jsonb_array_length(pool)>0 then input:=input||jsonb_build_object('bots',pool); end if;
      insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms)
        values('pair','party:'||target||':'||dungeon,target,null,null,input,encode(extensions.gen_random_bytes(32),'hex'),b.rules_version,now_ms)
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
revoke all on function private.boundary_pair(bigint) from public,anon,authenticated;
grant execute on function private.boundary_pair(bigint) to service_role;

-- private.accept_grouping: 24-dungeons.sql. Dungeon grouping under v3.
create or replace function private.accept_grouping(job uuid,result jsonb) returns boolean
language plpgsql security invoker set search_path='' as $$
declare j private.jobs%rowtype; dungeon text; expected jsonb; scoped jsonb; entrant jsonb; pool jsonb; next_bot integer:=0;
  run jsonb; seat jsonb; run_number bigint; seat_number bigint; gid text;
  seen text[]:='{}'::text[]; has_human boolean; has_filler boolean; now_ms bigint;
begin
  select * into j from private.jobs where id=job;
  if not found or j.kind is distinct from 'pair' or not private.rules_at_least_v2(j.rules_version)
    or j.gladiator_id is not null or j.activity_id is not null or j.slot_index%3<>1
    or j.input->>'kind' is distinct from 'dungeon-grouping' or j.input->'slotIndex' is distinct from to_jsonb(j.slot_index)
    or j.input->>'rulesVersion' is distinct from j.rules_version
    or jsonb_typeof(j.input->'entrants') is distinct from 'array'
    or jsonb_typeof(result) is distinct from 'object' or jsonb_typeof(result->'runs') is distinct from 'array' then return false; end if;
  dungeon:=j.input->>'dungeonId';
  pool:=coalesce(j.input->'bots','[]'::jsonb);
  if jsonb_typeof(pool) is distinct from 'array' then return false; end if;
  if dungeon is null or dungeon not in ('wolf-den','raider-stronghold','troll-hall')
    or j.dedupe_key is distinct from 'party:'||j.slot_index||':'||dungeon
    or result-'runs'<>'{}'::jsonb or jsonb_array_length(result->'runs') not between 1 and jsonb_array_length(j.input->'entrants')
    then return false; end if;

  -- The job froze names. Compare its identities/builds/levels to the preparing activity snapshots, never the live build or name.
  select coalesce(jsonb_object_agg(value->>'gladiatorId',value),'{}'::jsonb) into expected
    from jsonb_array_elements(j.input->'entrants') where jsonb_typeof(value->'gladiatorId')='string'
      and jsonb_typeof(value->'name')='string';
  if (select count(*) from jsonb_object_keys(expected))<>jsonb_array_length(j.input->'entrants') then return false; end if;
  select coalesce(jsonb_object_agg(a.gladiator_id::text,jsonb_build_object('activityId',a.id,
    'level',s.snapshot->'starting'->'level','build',s.snapshot->'build')),'{}'::jsonb) into scoped
    from public.activities a join private.activity_snapshots s on s.activity_id=a.id
    where a.slot_index=j.slot_index and a.status='preparing' and a.resolved_kind='dungeon'
      and a.requested->>'kind'='dungeon' and a.requested->>'dungeonId'=dungeon and s.rules_version=j.rules_version;

  -- Validate the whole proposal before the first insert, including a bad seat in a later run.
  for run,run_number in select value,ordinality from jsonb_array_elements(result->'runs') with ordinality loop
    if jsonb_typeof(run) is distinct from 'object' or jsonb_typeof(run->'seats') is distinct from 'array' then return false; end if;
    if run-array['runId','seats']<>'{}'::jsonb or jsonb_array_length(run->'seats')<>3
      or run->'runId' is distinct from to_jsonb('dungeon:'||j.slot_index||':'||dungeon||':'||run_number) then return false; end if;
    has_human:=false;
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
        if not has_human or next_bot<jsonb_array_length(pool) or seat-array['kind','seat','role']<>'{}'::jsonb or seat->>'role' is null
          or seat->>'role' not in ('guard','striker','skirmisher') then return false; end if;
        has_filler:=true;
      else return false;
      end if;
    end loop;
    if not has_human then return false; end if;
  end loop;
  if next_bot<>jsonb_array_length(pool) or cardinality(seen)-next_bot<>jsonb_array_length(j.input->'entrants') then return false; end if;

  now_ms:=private.planning_now_ms();
  for run in select value from jsonb_array_elements(result->'runs') loop
    insert into private.dungeon_runs(run_id,grouping_job_id,slot_index,dungeon_id,seed,assignment,created_at_ms)
      values(run->>'runId',j.id,j.slot_index,dungeon,encode(extensions.digest(j.seed||':'||(run->>'runId'),'sha256'),'hex'),run,now_ms);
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
revoke all on function private.accept_grouping(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.accept_grouping(uuid,jsonb) to service_role;

-- private.accept_arena_result: 24-dungeons.sql. Bot bouts under v3.
--   Section 2: each logged participant's Arena aim equals its frozen fighter's.
--   Section 3: a bot bout's input carries the human sides' frozen potions; a v3 bout's drinks stay within its round's allowance (R2).
--   Section 4: a v3 bout's renown and rating are the evening's; a v3 reveal writes one bout stage a round.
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
    if j.rules_version='v3' and (j.input->'round' is distinct from x.assignment->'round'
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
    if j.rules_version='v3' and human then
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
      if j.rules_version='v3' then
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
    if j.rules_version='v3' then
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
revoke all on function private.accept_arena_result(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.accept_arena_result(uuid,jsonb) to service_role;

-- private.inventory_command: 34-items.sql. A salvage sale stamped v3 is a known version and sells at 4 under v3, as under v2.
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
          if prep ? 'rulesVersion' and not (prep->'rulesVersion'='"v1"'::jsonb or (jsonb_typeof(prep->'rulesVersion')='string' and private.rules_at_least_v2(prep->>'rulesVersion'))) then err:='invalid';
          else
            -- The legacy unstamped preparation carries v1's price. Only committed receipts replay across versions.
            prepared_version:=coalesce(prep->>'rulesVersion','v1');
            -- A separate read after the account guard sees any switch that committed while this sale waited.
            select private.active_rules_version() into active_version;
            if active_version is distinct from prepared_version then
              return jsonb_build_object('ok',false,'code','unavailable');
            elsif unit_value<>(case when active_version='v1' then 10 when private.rules_at_least_v2(active_version) then 4 end) then err:='invalid';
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
revoke all on function private.inventory_command(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function private.inventory_command(uuid,uuid,jsonb,text) to service_role;

-- private.planning_command: 34-items.sql. Dungeon choices are accepted in the afternoon under v3.
--   Section 6: queue-build takes the free attribute reset (freeReset, exactly true; with or without the health-potion share).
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
          required_level:=case part.choice->>'expeditionId' when 'woodland' then 1 when 'outpost' then 5 when 'mountain' then 10 else null end;
          if required_level is null or g.level<required_level then err:='invalid'; end if;
        elsif part.choice->>'kind'='dungeon' and (select count(*) from jsonb_object_keys(part.choice))=2 and part.choice ? 'dungeonId' then
          required_level:=case part.choice->>'dungeonId' when 'wolf-den' then 3 when 'raider-stronghold' then 7 when 'troll-hall' then 12 end;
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
    elsif c ? 'freeReset' and (private.active_rules_version() is distinct from 'v3'
      or not exists(select 1 from public.attribute_resets r where r.gladiator_id=g.id and r.used_at_ms is null)) then err:='invalid';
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
revoke all on function private.planning_command(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function private.planning_command(uuid,uuid,jsonb,text) to service_role;

-- private.boundary_snapshot: 34-items.sql. The v3 preparation fence and the frozen Training allowance.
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
    if private.rules_at_least_v2(b.rules_version) and (preparation.rules_version is distinct from b.rules_version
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
      ||case when private.rules_at_least_v2(b.rules_version) then jsonb_build_object('trainingAllowed',prep->'trainingAllowed') else '{}'::jsonb end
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
revoke all on function private.boundary_snapshot(bigint) from public,anon,authenticated;
grant execute on function private.boundary_snapshot(bigint) to service_role;

-- One record per rules switch. No API role (service_role included) may read or write it.
create table if not exists private.rules_switches (
  version text primary key references private.rules_versions(version),
  switched_at_ms bigint not null check (switched_at_ms >= 0),
  result jsonb not null
);
alter table private.rules_switches enable row level security;
revoke all on private.rules_switches from public,anon,authenticated,service_role;

-- private.switch_to_rules_v3(): the fenced, owner-only switch from v2 to v3 (section 1 above). Replays its stored result first.
--   Section 6: after the refusals, the population fence, then one free attribute reset for every gladiator but a bot, in this transaction.
create or replace function private.switch_to_rules_v3() returns jsonb
language plpgsql security invoker set search_path='' as $$
declare prior jsonb; result jsonb; switched_at bigint;
begin
  perform 1 from private.coordinator where singleton for update;
  select s.result into prior from private.rules_switches s where s.version='v3';
  if found then return prior||jsonb_build_object('replayed',true); end if;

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
  -- mirror_rules_version copies the version at commit but does not advance the revision; the switch advances it once.
  update public.world_revision_state set revision=revision+1 where singleton;
  result:=jsonb_build_object('ok',true,'version','v3','switchedAtMs',switched_at,'replayed',false);
  insert into private.rules_switches(version,switched_at_ms,result) values('v3',switched_at,result);
  return result;
end $$;
revoke all on function private.switch_to_rules_v3() from public,anon,authenticated,service_role;

-- 2. v3 fighters carry Arena aim; dungeon results freeze the entry boss (Task 11).

-- The functions section 2 restates from their latest source (01-34), each changed only as section 2 above says.

-- private.accept_tournament_result: 10-tournament-results.sql (no later source restates it). Each logged participant's
--   Arena aim equals its frozen entry's.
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
revoke all on function private.accept_tournament_result(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.accept_tournament_result(uuid,jsonb) to service_role;

-- private.safe_battle_log: 34-items.sql. A v3 log's participants carry and keep their Arena aim; a v1 or v2 log never has it.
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
  v3:=value->>'rulesVersion'='v3';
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
revoke all on function private.safe_battle_log(jsonb) from public,anon,authenticated;
grant execute on function private.safe_battle_log(jsonb) to service_role;

-- private.safe_party_log: 34-items.sql. A v3 log's units carry and keep their Arena aim (0 in a dungeon); a v1 or v2
--   log never has it.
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
  v3:=value->>'rulesVersion'='v3';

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
revoke all on function private.safe_party_log(jsonb) from public,anon,authenticated;
grant execute on function private.safe_party_log(jsonb) to service_role;

-- private.accept_dungeon_result: 34-items.sql. A v3 plan freezes the entry boss; a v2 plan never has one.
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
    -- SQL35 section 2: the entry boss a v3 plan froze before room 1 (DungeonRunPlan.boss), exactly entryArmor, averageArmor, maxHp
    -- and damage; a v2 plan never has one. entryArmor is the party's armor logged in fight 1, by seat, one per seat of the run;
    -- averageArmor the mean of least(35, armor) (RULES_V3.dungeon.armorCap) over those seats, or in Troll Hall over the gladiators'
    -- seats only (its armorSource human-entry-seats), summed in seat order in double precision as the worker computes it; maxHp and
    -- damage are positive safe integers equal to the major's logged maxHealth and weaponDamage in fight 4 when the party reached it.
    -- Type and range guards precede the casts.
    if anchor.rules_version='v3' then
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
        where p->'side'='0'::jsonb and (run.dungeon_id<>'troll-hall' or p->>'role'='gladiator') order by (p->>'seat')::numeric loop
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
revoke all on function private.accept_dungeon_result(uuid,jsonb) from public,anon,authenticated;
grant execute on function private.accept_dungeon_result(uuid,jsonb) to service_role;

-- 3. Arena evenings pair three bouts per entrant (Task 12).

-- The bout's round of its evening: 1 for every v1 and v2 bout (the default), 1 to 3 in a v3 evening.
alter table private.arena_assignments add column if not exists round smallint not null default 1;
alter table private.arena_assignments drop constraint if exists arena_assignments_round_check,
  add constraint arena_assignments_round_check check (round between 1 and 3);
-- One side row per bout an activity has a side in (three in a v3 evening): the key becomes (activity_id, battle_id). M41 completion:
-- the source replaces the key in a reapplicable block, only when it differs; on M40 it always differs, so M41 runs the block's two
-- statements (lock order, section 3).
alter table private.arena_assignment_sides drop constraint arena_assignment_sides_pkey;
alter table private.arena_assignment_sides add constraint arena_assignment_sides_pkey primary key (activity_id,battle_id);
-- A bot fights at most one bout a round of a slot (a v1 or v2 slot has round 1 only, so one a slot as before).
drop index if exists private.arena_one_bot_per_slot;
create unique index if not exists arena_one_bot_per_round on private.arena_assignments(slot_index,round,((assignment->'opponent'->>'id')::uuid))
  where kind='bot';

-- private.pairing_input: 24-dungeons.sql (SQL09's worker wire; bot duties have no tournament candidacy or history here). The history
--   window is the job version's: v3 the 54 slots before the target, v1 and v2 the 18 as before.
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
  window_start as (select target-case when rules='v3' then 54 else 18 end as slot),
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
revoke all on function private.pairing_input(bigint,text,bigint,text) from public,anon,authenticated;
grant execute on function private.pairing_input(bigint,text,bigint,text) to service_role;

-- private.health_potion_most: 34-items.sql. An Arena entry drinks at most 3, one a bout of its evening (was 1).
create or replace function private.health_potion_most(kind text, rounds integer) returns integer
language sql immutable security invoker set search_path='' as $$
  select case health_potion_most.kind when 'expedition' then 3 when 'dungeon' then 4 when 'arena' then 3
    when 'tournament' then coalesce(health_potion_most.rounds,30) else 0 end
$$;
revoke all on function private.health_potion_most(text,integer) from public,anon,authenticated;
grant execute on function private.health_potion_most(text,integer) to service_role;

-- private.prepare_activity_jobs: 34-items.sql. An Arena activity gets one simulation per bout (a v3 bout's input naming its round), and
--   its reveal and settlement wait for all of them.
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
            ||case when s.rules_version='v3' then jsonb_build_object('round',x.round) else '{}'::jsonb end,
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
revoke all on function private.prepare_activity_jobs(uuid) from public,anon,authenticated;
grant execute on function private.prepare_activity_jobs(uuid) to service_role;

-- 4. Arena evenings: results, reveal, settlement and history (Task 13).

-- The public part of a v3 evening's bouts, kept with its result details for the history (null for every other row).
alter table public.result_details add column if not exists bouts jsonb;
alter table public.result_details drop constraint if exists result_details_bouts_check,
  add constraint result_details_bouts_check check (bouts is null
    or (kind='arena' and case when jsonb_typeof(bouts)='array' then jsonb_array_length(bouts) between 1 and 3 else false end));

-- private.seeded_first_draw(seed) (new): the first value of the domain's seededRandom(seed) (random.ts: FNV-1a over the seed's
--   characters, then one mulberry32 step), exactly, as a double in [0, 1). Its seeds are ASCII (a bout's hex seed and a label);
--   characters outside the 16-bit range are refused (the domain counts UTF-16 code units).
create or replace function private.seeded_first_draw(seed text) returns double precision
language plpgsql immutable security invoker set search_path='' as $$
declare state bigint:=2166136261; code integer; v bigint; t bigint;
begin
  if seed is null or seed='' then raise exception 'a private seed is required' using errcode='22023'; end if;
  for i in 1..char_length(seed) loop
    code:=ascii(substr(seed,i,1));
    if code>65535 then raise exception 'unsupported seed character' using errcode='22023'; end if;
    state:=((state # code)::numeric*16777619%4294967296)::bigint;
  end loop;
  state:=(state+1831565813)%4294967296;
  v:=((state # (state>>15))::numeric*(state|1)%4294967296)::bigint;
  t:=((v # (v>>7))::numeric*(v|61)%4294967296)::bigint;
  v:=v # ((v+t)%4294967296);
  return (v # (v>>14))::double precision/4294967296;
end $$;
revoke all on function private.seeded_first_draw(text) from public,anon,authenticated;
grant execute on function private.seeded_first_draw(text) to service_role;

-- private.evening_rating_gain(winner, loser) (new): a v3 evening bout's Elo gain (RULES_V3.arenaEvening.ratingK 12, scale 400), from
--   the two frozen ratings, as the domain's arenaOutcomes computes it in double precision: round(12 x (1 - 1 / (1 + 10^((loser -
--   winner) / 400)))), rounding half up as Math.round does. The winner gains it and the loser loses it. The exponent is held within
--   -308 to 308, where the gain is already exactly 0 or 12, so a gap the double cannot hold gives the domain's 0 or 12 (its power
--   overflows to Infinity or underflows to 0) instead of an out-of-range error.
create or replace function private.evening_rating_gain(winner bigint, loser bigint) returns integer
language sql immutable security invoker set search_path='' as $$
  select floor(12::double precision*(1::double precision-1::double precision/(1::double precision
    +power(10::double precision,greatest(-308::double precision,least(308::double precision,
      (loser-winner)::double precision/400::double precision)))))+0.5::double precision)::integer
$$;
revoke all on function private.evening_rating_gain(bigint,bigint) from public,anon,authenticated;
grant execute on function private.evening_rating_gain(bigint,bigint) to service_role;

-- private.safe_settlement: 24-dungeons.sql. A v3 evening's bouts pass, rebuilt key by key.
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
      or e->'tier' not in ('1'::jsonb,'5'::jsonb,'10'::jsonb) or e->'tier' is null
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
  if value ? 'dungeon' then
    if jsonb_typeof(dungeon) is distinct from 'object'
      or coalesce(dungeon->>'id','') not in ('wolf-den','raider-stronghold','troll-hall')
      or not coalesce(dungeon->'terminalFight' in ('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb),false)
      or jsonb_typeof(dungeon->'partyWon') is distinct from 'boolean' then raise exception 'invalid dungeon outcome'; end if;
    result:=result||jsonb_build_object('dungeon',jsonb_build_object('id',dungeon->'id',
      'terminalFight',dungeon->'terminalFight','partyWon',dungeon->'partyWon'));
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
revoke all on function private.safe_settlement(jsonb) from public,anon,authenticated;
grant execute on function private.safe_settlement(jsonb) to service_role;

-- private.arena_settlement_failure: 24-dungeons.sql. A v3 evening checks every one of its bouts: each has this side's outcome, and each
--   bout that is not a bot's names the live rating as its frozen rating and its outcome's ratingBefore.
create or replace function private.arena_settlement_failure(activity uuid) returns text language plpgsql stable security invoker set search_path='' as $$
declare a public.activities%rowtype; seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; o jsonb; live bigint;
begin
  select * into a from public.activities where id=activity;
  -- SQL35 section 4: a v3 evening's bouts, all simulated, then every rated bout against the live rating.
  if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.rules_version='v3') then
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
revoke all on function private.arena_settlement_failure(uuid) from public,anon,authenticated;
grant execute on function private.arena_settlement_failure(uuid) to service_role;

-- private.arena_rewards: 24-dungeons.sql. A v3 evening adds its bouts up (plan decision D3; domain arena.ts eveningRating): the renown of
--   every bout; the rating once, its frozen pre-evening rating plus every rated bout's nominal change, floored at 0; one human win or
--   loss a human bout; its results stage after its bouts. Its summary: the evening's renown, a victory when most of its bouts were
--   won, the applied rating change, and every bout (round, the opponent's kind, result, renown, nominal rating change).
--   Section 5: its human wins and losses also count as the rating row's regular-Arena bouts (the evening counters).
create or replace function private.arena_rewards(activity uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare a public.activities%rowtype; seat private.arena_assignment_sides%rowtype; x private.arena_assignments%rowtype; o jsonb;
  human boolean; won boolean; after bigint;
  rated private.arena_assignments%rowtype; before bigint; deltas bigint:=0; evening_renown bigint:=0; wins integer:=0; losses integer:=0;
  won_bouts integer:=0; bouts jsonb:='[]'::jsonb; results_ordinal integer;
begin
  select * into a from public.activities where id=activity;
  -- SQL35 section 4: a v3 evening.
  if exists(select 1 from private.activity_snapshots s where s.activity_id=a.id and s.rules_version='v3') then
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
revoke all on function private.arena_rewards(uuid) from public,anon,authenticated;
grant execute on function private.arena_rewards(uuid) to service_role;

-- private.result_details_on_activity: 31-history-sellers.sql. An evening's league is its first bout's (all its bouts are in one league;
--   31's scalar subquery would raise on its three side rows), and a v3 evening keeps the public part of its summary's bouts: each
--   round and result, and a bot bout's unranked mode (never its renown or rating change).
create or replace function private.result_details_on_activity() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if new.status is distinct from 'completed' or new.summary is null or new.settled_at_ms is null
    or coalesce(new.resolved_kind not in ('arena','expedition'),true) or (tg_op='UPDATE' and old.status='completed') then
    return null;
  end if;
  insert into public.result_details(activity_id,gladiator_id,kind,fought_at_ms,reveal_at_ms,league,expedition_id,bouts)
    values(new.id,new.gladiator_id,new.resolved_kind,
      case when new.resolved_kind='arena' then coalesce((select s.reveal_at_ms from public.activity_stages s
        where s.activity_id=new.id and s.stage->>'kind'='bout' order by s.ordinal desc limit 1),new.starts_at_ms+3600000)
        else new.starts_at_ms end,
      new.settled_at_ms,
      case when new.resolved_kind='arena' then (select x.league from private.arena_assignment_sides d
        join private.arena_assignments x on x.battle_id=d.battle_id where d.activity_id=new.id order by x.round,x.battle_id limit 1) end,
      case when new.resolved_kind='expedition' then new.requested->>'expeditionId' end,
      case when new.resolved_kind='arena' and jsonb_typeof(new.summary->'bouts')='array' then (select jsonb_agg(jsonb_build_object('round',b.value->'round',
          'result',b.value->'result')||case when b.value->>'kind'='bot' then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end order by b.n)
        from jsonb_array_elements(new.summary->'bouts') with ordinality b(value,n)) end)
    on conflict (activity_id) do nothing;
  return null;
end $$;
revoke all on function private.result_details_on_activity() from public,anon,authenticated,service_role;

-- 31-history-sellers.sql's backfill, as the trigger above writes a row: every completed Arena bout or evening and expedition without one.
insert into public.result_details(activity_id,gladiator_id,kind,fought_at_ms,reveal_at_ms,league,expedition_id,bouts)
  select a.id,a.gladiator_id,a.resolved_kind,
    case when a.resolved_kind='arena' then coalesce((select s.reveal_at_ms from public.activity_stages s
      where s.activity_id=a.id and s.stage->>'kind'='bout' order by s.ordinal desc limit 1),a.starts_at_ms+3600000)
      else a.starts_at_ms end,
    a.settled_at_ms,
    case when a.resolved_kind='arena' then (select x.league from private.arena_assignment_sides d
      join private.arena_assignments x on x.battle_id=d.battle_id where d.activity_id=a.id order by x.round,x.battle_id limit 1) end,
    case when a.resolved_kind='expedition' then a.requested->>'expeditionId' end,
    case when a.resolved_kind='arena' and jsonb_typeof(a.summary->'bouts')='array' then (select jsonb_agg(jsonb_build_object('round',b.value->'round',
        'result',b.value->'result')||case when b.value->>'kind'='bot' then jsonb_build_object('arenaMode','unranked') else '{}'::jsonb end order by b.n)
      from jsonb_array_elements(a.summary->'bouts') with ordinality b(value,n)) end
  from public.activities a
  where a.status='completed' and a.summary is not null and a.settled_at_ms is not null and a.resolved_kind in ('arena','expedition')
  on conflict (activity_id) do nothing;

-- public.gladiator_history_reads: 31-history-sellers.sql. A v3 evening is one row a bout (from its result details' bouts): its entry id
--   <activity id>:<round>, its own result and success, its own unranked mode (a bot bout), and while the replay is kept its own
--   opponent, from its round's bout stage. Every other Arena bout and every expedition stays one row, as before. The backend's alone
--   (32-security-fixes.sql S-02: SELECT for service_role only).
create or replace view public.gladiator_history_reads with (security_invoker=true) as
  select d.gladiator_id,d.kind,case when b.bout is null then d.activity_id::text else d.activity_id::text||':'||(b.bout->>'round') end as entry_id,
    d.activity_id,d.fought_at_ms,r.reveal_at_ms as settled_at_ms,
    case when b.bout is null then r.summary->>'result' else b.bout->>'result' end as result,
    case when b.bout is null then (r.summary->'success')='true'::jsonb else b.bout->>'result'='victory' end as success,
    case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end as replay_expires_at_ms,
    case when d.kind='arena' and m.mode='unranked' then 'unranked' end as arena_mode,
    d.league,null::text as tournament_id,null::text as round,null::integer as place,d.expedition_id,
    -- The bout's other participant, while the replay is kept: exactly two, exactly one of them this gladiator (an NPC has no id).
    case when k.kept and d.kind='arena' then (select case when jsonb_array_length(l.ps)=2
        and (select count(*) from jsonb_array_elements(l.ps) q where q->>'gladiatorId'=d.gladiator_id::text)=1 then
        (select jsonb_build_object('name',q->>'name','npc',q->>'gladiatorId' is null)
          ||case when m.mode='unranked' and q->>'gladiatorId' is not null and q->>'botTeam'='ludus-nimbus'
            then jsonb_build_object('botTeam','ludus-nimbus') else '{}'::jsonb end
          from jsonb_array_elements(l.ps) q where q->>'gladiatorId' is distinct from d.gladiator_id::text
            and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
      from (select s.stage->'battleLog'->'participants' as ps from public.activity_stages s
        where s.activity_id=d.activity_id and s.stage->>'kind'='bout' and jsonb_typeof(s.stage->'battleLog'->'participants')='array'
          and s.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
          and (b.bout is null or s.ordinal=(b.bout->>'round')::integer)
        order by s.ordinal desc limit 1) l) end as opponent
  from public.result_details d
  join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
  left join lateral jsonb_array_elements(d.bouts) b(bout) on true
  cross join lateral (select case when b.bout is null then r.summary->>'arenaMode' else b.bout->>'arenaMode' end as mode) m
  cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
    then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from clock_timestamp())*1000) else false end,false) as kept) k
  union all
  select p.gladiator_id,'tournament',b.bout_id,p.activity_id,b.reveal_at_ms,r.reveal_at_ms,
    case when b.result->>'winnerId'=p.gladiator_id::text then 'victory' else 'defeat' end,b.result->>'winnerId'=p.gladiator_id::text,
    case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end,
    null::text,v.league,p.tournament_id,
    case when jsonb_typeof(v.bracket->'rounds')<>'number' then 'Round '||b.round
      when b.round=(v.bracket->>'rounds')::integer then 'Final' when b.round=(v.bracket->>'rounds')::integer-1 then 'Semifinal'
      when b.round=(v.bracket->>'rounds')::integer-2 then 'Quarterfinal' else 'Round '||b.round end,
    p.place,null::text,
    case when k.kept then (select jsonb_build_object('name',q->>'name','npc',false) from jsonb_array_elements(b.result->'participants') q
      where q->>'gladiatorId' is distinct from p.gladiator_id::text and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
  from public.tournament_placements p
  join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
  join public.tournament_views v on v.id=p.tournament_id
  join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
    and b.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
    and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
    and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
  cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
    then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from clock_timestamp())*1000) else false end,false) as kept) k;
revoke all on public.gladiator_history_reads from public,anon,authenticated,service_role;
grant select on public.gladiator_history_reads to service_role;

-- public.gladiator_history_counts: 31-history-sellers.sql. Over the same rows: a v3 evening counts each of its bouts and each won bout.
create or replace view public.gladiator_history_counts with (security_invoker=true) as
  select x.gladiator_id,
    count(*) filter (where x.kind='arena') as arena,count(*) filter (where x.kind='arena' and x.won) as arena_won,
    count(*) filter (where x.kind='tournament') as tournament,count(*) filter (where x.kind='tournament' and x.won) as tournament_won,
    count(*) filter (where x.kind='expedition') as expedition,count(*) filter (where x.kind='expedition' and x.won) as expedition_won
  from (
    select d.gladiator_id,d.kind,case when b.bout is null then r.summary->>'result' else b.bout->>'result' end='victory' as won
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
    union all
    select p.gladiator_id,'tournament',b.result->>'winnerId'=p.gladiator_id::text
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from clock_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
  ) x
  group by x.gladiator_id;
revoke all on public.gladiator_history_counts from public,anon,authenticated,service_role;
grant select on public.gladiator_history_counts to service_role;

-- public.gladiator_history_page: 32-security-fixes.sql. The view's query restated for one gladiator and kind (S-02), with the view's
--   change above: a v3 evening is one row a bout, keyed <activity id>:<round> (38 characters, within the 80 of a cursor id).
create or replace function public.gladiator_history_page(gladiator_id uuid, history_kind text, after_ms bigint default null,
  after_entry text default null)
returns table(kind text, entry_id text, activity_id uuid, fought_at_ms bigint, settled_at_ms bigint, result text, success boolean,
  replay_expires_at_ms bigint, arena_mode text, league text, tournament_id text, round text, place integer, expedition_id text,
  opponent jsonb)
language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_column
begin
  if gladiator_history_page.gladiator_id is null then
    raise exception using errcode='22023', message='history: a gladiator id is required';
  end if;
  if coalesce(history_kind not in ('arena','tournament','expedition'),true) then
    raise exception using errcode='22023', message='history: the kind is arena, tournament or expedition';
  end if;
  if (after_ms is null)<>(after_entry is null) then
    raise exception using errcode='22023', message='history: a cursor needs both after_ms and after_entry';
  end if;
  if char_length(after_entry)>80 then
    raise exception using errcode='22023', message='history: a cursor id is at most 80 characters';
  end if;
  return query
  select h.kind,h.entry_id,h.activity_id,h.fought_at_ms,h.settled_at_ms,h.result,h.success,h.replay_expires_at_ms,h.arena_mode,h.league,
    h.tournament_id,h.round,h.place,h.expedition_id,h.opponent
  from (
    select d.gladiator_id,d.kind,case when b.bout is null then d.activity_id::text else d.activity_id::text||':'||(b.bout->>'round') end as entry_id,
      d.activity_id,d.fought_at_ms,r.reveal_at_ms as settled_at_ms,
      case when b.bout is null then r.summary->>'result' else b.bout->>'result' end as result,
      case when b.bout is null then (r.summary->'success')='true'::jsonb else b.bout->>'result'='victory' end as success,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end as replay_expires_at_ms,
      case when d.kind='arena' and m.mode='unranked' then 'unranked' end as arena_mode,
      d.league,null::text as tournament_id,null::text as round,null::integer as place,d.expedition_id,
      -- The bout's other participant, while the replay is kept: exactly two, exactly one of them this gladiator (an NPC has no id).
      case when k.kept and d.kind='arena' then (select case when jsonb_array_length(l.ps)=2
          and (select count(*) from jsonb_array_elements(l.ps) q where q->>'gladiatorId'=d.gladiator_id::text)=1 then
          (select jsonb_build_object('name',q->>'name','npc',q->>'gladiatorId' is null)
            ||case when m.mode='unranked' and q->>'gladiatorId' is not null and q->>'botTeam'='ludus-nimbus'
              then jsonb_build_object('botTeam','ludus-nimbus') else '{}'::jsonb end
            from jsonb_array_elements(l.ps) q where q->>'gladiatorId' is distinct from d.gladiator_id::text
              and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
        from (select s.stage->'battleLog'->'participants' as ps from public.activity_stages s
          where s.activity_id=d.activity_id and s.stage->>'kind'='bout' and jsonb_typeof(s.stage->'battleLog'->'participants')='array'
            and s.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
            and (b.bout is null or s.ordinal=(b.bout->>'round')::integer)
          order by s.ordinal desc limit 1) l) end as opponent
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
    cross join lateral (select case when b.bout is null then r.summary->>'arenaMode' else b.bout->>'arenaMode' end as mode) m
    cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
      then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from statement_timestamp())*1000) else false end,false) as kept) k
    where d.gladiator_id=gladiator_history_page.gladiator_id and d.kind=history_kind
    union all
    select p.gladiator_id,'tournament',b.bout_id,p.activity_id,b.reveal_at_ms,r.reveal_at_ms,
      case when b.result->>'winnerId'=p.gladiator_id::text then 'victory' else 'defeat' end,b.result->>'winnerId'=p.gladiator_id::text,
      case when k.kept then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric::bigint end,
      null::text,v.league,p.tournament_id,
      case when jsonb_typeof(v.bracket->'rounds')<>'number' then 'Round '||b.round
        when b.round=(v.bracket->>'rounds')::integer then 'Final' when b.round=(v.bracket->>'rounds')::integer-1 then 'Semifinal'
        when b.round=(v.bracket->>'rounds')::integer-2 then 'Quarterfinal' else 'Round '||b.round end,
      p.place,null::text,
      case when k.kept then (select jsonb_build_object('name',q->>'name','npc',false) from jsonb_array_elements(b.result->'participants') q
        where q->>'gladiatorId' is distinct from p.gladiator_id::text and jsonb_typeof(q->'name')='string' and q->>'name'<>'' limit 1) end
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    join public.tournament_views v on v.id=p.tournament_id
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
    cross join lateral (select coalesce(r.summary->'replayExpiry'->>'state'='available' and case when jsonb_typeof(r.summary->'replayExpiry'->'expiresAtMs')='number'
      then (r.summary->'replayExpiry'->>'expiresAtMs')::numeric>floor(extract(epoch from statement_timestamp())*1000) else false end,false) as kept) k
    where p.gladiator_id=gladiator_history_page.gladiator_id and history_kind='tournament'
  ) h
  where after_ms is null or h.fought_at_ms<after_ms or (h.fought_at_ms=after_ms and h.entry_id>after_entry)
  order by h.fought_at_ms desc,h.entry_id
  limit 20;
end $$;
revoke all on function public.gladiator_history_page(uuid,text,bigint,text) from public,anon,authenticated,service_role;
grant execute on function public.gladiator_history_page(uuid,text,bigint,text) to anon,authenticated,service_role;

-- public.gladiator_history_tally: 32-security-fixes.sql. The counts view's query restated for one gladiator (S-02), with its change
--   above: a v3 evening counts each of its bouts and each won bout.
create or replace function public.gladiator_history_tally(gladiator_id uuid)
returns table(arena bigint, arena_won bigint, tournament bigint, tournament_won bigint, expedition bigint, expedition_won bigint)
language plpgsql stable security invoker set search_path='' as $$
#variable_conflict use_column
begin
  if gladiator_history_tally.gladiator_id is null then
    raise exception using errcode='22023', message='history: a gladiator id is required';
  end if;
  return query
  select count(*) filter (where x.kind='arena'),count(*) filter (where x.kind='arena' and x.won),
    count(*) filter (where x.kind='tournament'),count(*) filter (where x.kind='tournament' and x.won),
    count(*) filter (where x.kind='expedition'),count(*) filter (where x.kind='expedition' and x.won)
  from (
    select d.kind,case when b.bout is null then r.summary->>'result' else b.bout->>'result' end='victory' as won
    from public.result_details d
    join public.recent_results r on r.activity_id=d.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    left join lateral jsonb_array_elements(d.bouts) b(bout) on true
    where d.gladiator_id=gladiator_history_tally.gladiator_id
    union all
    select 'tournament',b.result->>'winnerId'=p.gladiator_id::text
    from public.tournament_placements p
    join public.recent_results r on r.activity_id=p.activity_id and r.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
    join public.tournament_bout_results b on b.tournament_id=p.tournament_id and b.result->>'bye'='false'
      and b.reveal_at_ms<=floor(extract(epoch from statement_timestamp())*1000)::bigint
      and case when jsonb_typeof(b.result->'participants')='array' then jsonb_array_length(b.result->'participants')=2 else false end
      and b.result->'participants' @> jsonb_build_array(jsonb_build_object('gladiatorId',p.gladiator_id))
    where p.gladiator_id=gladiator_history_tally.gladiator_id
  ) x;
end $$;
revoke all on function public.gladiator_history_tally(uuid) from public,anon,authenticated,service_role;
grant execute on function public.gladiator_history_tally(uuid) to anon,authenticated,service_role;


-- 5. Six leagues and season-close demotion (Task 14).

-- The nine league CHECKs accept the six leagues in RULES_V3's order (Platinum and Diamond between Gold and Champion). Each keeps its
-- name and the rest of its rule; a widened list accepts every existing row.
alter table public.gladiators drop constraint if exists gladiators_league_check,
  add constraint gladiators_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table private.arena_ratings drop constraint if exists arena_ratings_league_check,
  add constraint arena_ratings_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table private.arena_assignments drop constraint if exists arena_assignments_league_check,
  add constraint arena_assignments_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table public.arena_standings drop constraint if exists arena_standings_league_check,
  add constraint arena_standings_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table private.tournaments drop constraint if exists tournaments_league_check,
  add constraint tournaments_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table public.tournament_views drop constraint if exists tournament_views_league_check,
  add constraint tournament_views_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table public.season_standings drop constraint if exists season_standings_league_check,
  add constraint season_standings_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table private.season_awards drop constraint if exists season_awards_league_check,
  add constraint season_awards_league_check check (league in ('bronze','silver','gold','platinum','diamond','champion'));
alter table public.result_details drop constraint if exists result_details_check,
  add constraint result_details_check check (league is null or (kind='arena' and league in ('bronze','silver','gold','platinum','diamond','champion')));

-- A rating row's regular-Arena human bouts: a v3 evening's human wins and losses (private.arena_rewards). The human counters also
-- count a tournament's fought bouts, so these are their part, never more.
alter table private.arena_ratings add column if not exists evening_human_wins bigint not null default 0,
  add column if not exists evening_human_losses bigint not null default 0;
alter table private.arena_ratings drop constraint if exists arena_ratings_evening_check,
  add constraint arena_ratings_evening_check
    check (evening_human_wins between 0 and human_wins and evening_human_losses between 0 and human_losses);

-- One row per gladiator a v3 season close demoted (one league down), applied once by that close after the league changed.
create table if not exists private.league_demotions (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  season_index bigint not null check (season_index >= 0),
  from_league text not null,
  to_league text not null,
  applied_at_ms bigint check (applied_at_ms >= 0),
  primary key (gladiator_id,season_index),
  constraint league_demotions_step_check check ((from_league,to_league) in
    (('silver','bronze'),('gold','silver'),('platinum','gold'),('diamond','platinum'),('champion','diamond')))
);
-- One row per gladiator: the league a demotion caps it at (with its season) until a v3 close lifts the cap, and its last rise.
create table if not exists private.league_state (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  capped_league text check (capped_league in ('bronze','silver','gold','platinum','diamond')),
  demoted_season bigint check (demoted_season >= 0),
  promoted_season bigint check (promoted_season >= 0),
  constraint league_state_cap_check check (capped_league is null or demoted_season is not null)
);
-- M41 completion: the source's reapplicable loop over the two tables, as the statements it runs, table by table.
alter table private.league_demotions enable row level security;
revoke all on private.league_demotions from public,anon,authenticated,service_role;
grant select,insert,update on private.league_demotions to service_role;
drop policy if exists backend_only on private.league_demotions;
create policy backend_only on private.league_demotions to service_role using (true) with check (true);
alter table private.league_state enable row level security;
revoke all on private.league_state from public,anon,authenticated,service_role;
grant select,insert,update on private.league_state to service_role;
drop policy if exists backend_only on private.league_state;
create policy backend_only on private.league_state to service_role using (true) with check (true);

-- private.guard_league_demotion (new): a demotion's gladiator, season and leagues never change; it is applied once (from null).
create or replace function private.guard_league_demotion() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if (new.gladiator_id,new.season_index,new.from_league,new.to_league) is distinct from (old.gladiator_id,old.season_index,old.from_league,old.to_league)
    or old.applied_at_ms is not null or new.applied_at_ms is null then raise exception 'immutable league demotion'; end if;
  return new;
end $$;
drop trigger if exists guard_league_demotion on private.league_demotions;
create trigger guard_league_demotion before update on private.league_demotions for each row execute function private.guard_league_demotion();
revoke all on function private.guard_league_demotion() from public,anon,authenticated;
grant execute on function private.guard_league_demotion() to service_role;

-- private.league_rank: 07-arena.sql. The six leagues in order.
create or replace function private.league_rank(league text) returns integer language sql immutable security invoker set search_path='' as $$
  select array_position(array['bronze','silver','gold','platinum','diamond','champion'],league)
$$;
revoke all on function private.league_rank(text) from public,anon,authenticated;
grant execute on function private.league_rank(text) to service_role;

-- private.guard_league: 07-arena.sql (its trigger, 07's guard_league on public.gladiators, runs this body unchanged). A league
--   never decreases, except by one rank against a matching unapplied demotion record (a v3 season close's).
create or replace function private.guard_league() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  -- SQL35 section 5: a v3 season close lowers a league by exactly one rank, against its own unapplied demotion record.
  if private.league_rank(new.league)<private.league_rank(old.league) and (private.league_rank(new.league)<>private.league_rank(old.league)-1
    or not exists(select 1 from private.league_demotions d where d.gladiator_id=new.id and d.from_league=old.league
      and d.to_league=new.league and d.applied_at_ms is null)) then raise exception 'league placement decrease'; end if;
  return new;
end $$;
revoke all on function private.guard_league() from public,anon,authenticated;
grant execute on function private.guard_league() to service_role;

-- private.guard_arena_rating: 13-seasons.sql. The evening counters never decrease either.
create or replace function private.guard_arena_rating() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if tg_op='DELETE' then raise exception 'immutable arena rating'; end if;
  if new.gladiator_id<>old.gladiator_id or new.league<>old.league or new.season_index<>old.season_index
    or new.human_wins<old.human_wins or new.human_losses<old.human_losses
    or new.evening_human_wins<old.evening_human_wins or new.evening_human_losses<old.evening_human_losses then
    raise exception 'immutable arena rating';
  end if;
  if exists(select 1 from public.seasons s where s.season_index=old.season_index and s.closed_at_ms is not null) then
    raise exception 'immutable arena rating';
  end if;
  return new;
end $$;
revoke all on function private.guard_arena_rating() from public,anon,authenticated;
grant execute on function private.guard_arena_rating() to service_role;

-- private.index_league_v3(level, earned points, historical gear) (new): the v3 index league, exactly the worker's leagueFor (arena.ts)
--   under RULES_V3 from the stored inputs its preparation sends: 2 x level + floor(earned points / 5) + floor(historical gear / 10)
--   (RULES_V3.leagues' weights), then Silver 25, Gold 60, Platinum 80, Diamond 100 and Champion 120. A v3 season close reads it for a
--   cap's index league (repromotionAllowed's indexLeague).
create or replace function private.index_league_v3(level bigint,earned_points bigint,peak_strength numeric) returns text
language sql immutable security invoker set search_path='' as $$
  select case when x.i>=120 then 'champion' when x.i>=100 then 'diamond' when x.i>=80 then 'platinum' when x.i>=60 then 'gold'
    when x.i>=25 then 'silver' else 'bronze' end
  from (select 2*level+div(earned_points,5)+floor(peak_strength/10) as i) x
$$;
revoke all on function private.index_league_v3(bigint,bigint,numeric) from public,anon,authenticated;
grant execute on function private.index_league_v3(bigint,bigint,numeric) to service_role;

-- public.arena_standing_reads: 13-seasons.sql. Promoted and reward-eligible over the six leagues.
create or replace view public.arena_standing_reads with (security_invoker=true) as
  select s.league,s.season_index,s.gladiator_id,s.name,s.rating,s.human_wins,s.human_losses,
    row_number() over (partition by s.league,s.season_index order by s.rating desc,s.human_wins desc,s.human_losses,s.gladiator_id) as rank,
    exists(select 1 from public.arena_standings h where h.gladiator_id=s.gladiator_id and h.season_index=s.season_index
      and array_position(array['bronze','silver','gold','platinum','diamond','champion'],h.league)>array_position(array['bronze','silver','gold','platinum','diamond','champion'],s.league)) as promoted,
    s.human_wins+s.human_losses>=5 and not exists(select 1 from public.arena_standings h where h.gladiator_id=s.gladiator_id
      and h.season_index=s.season_index and h.human_wins+h.human_losses>=5
      and array_position(array['bronze','silver','gold','platinum','diamond','champion'],h.league)>array_position(array['bronze','silver','gold','platinum','diamond','champion'],s.league)) as reward_eligible
  from public.arena_standings s;
revoke all on public.arena_standing_reads from public,anon,authenticated,service_role;
grant select on public.arena_standing_reads to anon,authenticated,service_role;

-- private.close_season: 21-economy.sql. A season opened under v3 demotes and lifts caps after its awards (plan decision D6).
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
  if s.rules_version='v3' then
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
      select st.gladiator_id,g.owner_id,st.capped_league,private.index_league_v3(g.level,g.earned_points,g.peak_strength) as index_league
      from private.league_state st join public.gladiators g on g.id=st.gladiator_id
        join private.arena_ratings r on r.gladiator_id=st.gladiator_id and r.league=st.capped_league and r.season_index=season
      where st.capped_league is not null and st.demoted_season<season and g.league=st.capped_league
        and r.evening_human_wins+r.evening_human_losses>=60 and 2*r.evening_human_wins>=r.evening_human_wins+r.evening_human_losses
        and private.league_rank(private.index_league_v3(g.level,g.earned_points,g.peak_strength))>private.league_rank(st.capped_league)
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
revoke all on function private.close_season(bigint,bigint) from public,anon,authenticated;
grant execute on function private.close_season(bigint,bigint) to service_role;

-- private.boundary_recompute_leagues: 24-dungeons.sql. A cap holds a demoted gladiator; a rise records its promotion season.
create or replace function private.boundary_recompute_leagues(target bigint) returns text language plpgsql security invoker set search_path='' as $$
declare season bigint:=private.season_index(target); m record; g public.gladiators%rowtype; placed text; current_rating bigint;
  cap text;
begin
  if not exists(select 1 from private.boundary_members bm where bm.slot_index=target) then return null; end if;
  if season is null then return 'epoch'; end if;
  insert into public.seasons(season_index,starts_at_ms,ends_at_ms,rules_version)
    select season,b.starts_at_ms,b.ends_at_ms,(select frozen.rules_version from private.boundaries frozen where frozen.slot_index=target)
    from private.season_bounds(season) b
    on conflict do nothing;
  for m in select bm.gladiator_id,bm.owner_id,j.result->>'league' as computed,(j.result->>'arenaStrength')::numeric as strength
    from private.boundary_members bm join private.jobs j on j.dedupe_key='prepare:'||target||':'||bm.gladiator_id
    where bm.slot_index=target and not exists(select 1 from private.bots b where b.gladiator_id=bm.gladiator_id)
    order by bm.gladiator_id loop
    perform pg_advisory_xact_lock(hashtextextended(m.owner_id::text,0));
    select * into g from public.gladiators where id=m.gladiator_id for update;
    -- SQL35 section 5: a capped gladiator is placed at least(index league, cap), never below its league; a rise records its season
    -- (promotion protection: that season and the next, domain seasonDemotions' promotedInSeason).
    select st.capped_league into cap from private.league_state st where st.gladiator_id=m.gladiator_id;
    placed:=case when cap is not null and private.league_rank(m.computed)>private.league_rank(cap) then cap else m.computed end;
    placed:=case when private.league_rank(placed)>private.league_rank(g.league) then placed else g.league end;
    if private.league_rank(placed)>private.league_rank(g.league) then
      insert into private.league_state(gladiator_id,promoted_season) values(m.gladiator_id,season)
        on conflict (gladiator_id) do update set promoted_season=excluded.promoted_season;
    end if;
    insert into private.arena_ratings(gladiator_id,league,season_index) values(m.gladiator_id,placed,season) on conflict do nothing;
    select r.rating into current_rating from private.arena_ratings r
      where r.gladiator_id=m.gladiator_id and r.league=placed and r.season_index=season;
    if g.league is distinct from placed or g.rating is distinct from current_rating then
      update public.gladiators set league=placed,rating=current_rating where id=m.gladiator_id;
    end if;
    insert into public.public_profiles(gladiator_id,rating,combat_strength) values(m.gladiator_id,current_rating,m.strength)
      on conflict (gladiator_id) do update set combat_strength=excluded.combat_strength
      where public_profiles.combat_strength is distinct from excluded.combat_strength;
  end loop;
  return null;
end $$;
revoke all on function private.boundary_recompute_leagues(bigint) from public,anon,authenticated;
grant execute on function private.boundary_recompute_leagues(bigint) to service_role;

-- Promotion seasons before this source (reapplicable; a recorded season is kept): a human gladiator above Bronze rose into its current
-- league in the first season it holds a rating row there (private.boundary_recompute_leagues inserts that row when it rises).
insert into private.league_state(gladiator_id,promoted_season)
  select g.id,min(r.season_index) from public.gladiators g join private.arena_ratings r on r.gladiator_id=g.id and r.league=g.league
  where g.league<>'bronze' and not exists(select 1 from private.bots b where b.gladiator_id=g.id)
  group by g.id
  on conflict (gladiator_id) do nothing;

-- 6. The free attribute reset (Task 15).

-- One row per gladiator the rules switch granted the reset (every gladiator then in camp but a bot): when it was granted, and when and
-- in which boundary's slot its reset build took effect (both null until then; set once, by private.apply_pending_build, as the guard
-- below enforces). It goes with
-- its gladiator. Its owner reads it (the owner read is an invoker view), as public.stamina_potion_days; no client role writes it.
create table if not exists public.attribute_resets (
  gladiator_id uuid primary key references public.gladiators(id) on delete cascade,
  granted_at_ms bigint not null check (granted_at_ms >= 0),
  used_at_ms bigint check (used_at_ms >= 0),
  used_slot bigint check (used_slot >= 0),
  constraint attribute_resets_used_check check ((used_at_ms is null) = (used_slot is null))
);
alter table public.attribute_resets enable row level security;
revoke all on public.attribute_resets from public,anon,authenticated,service_role;
grant select on public.attribute_resets to authenticated;
grant select,update on public.attribute_resets to service_role;
drop policy if exists owner_read on public.attribute_resets;
create policy owner_read on public.attribute_resets for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));

-- private.guard_attribute_reset (new; fix round 1): a grant is set once. Its gladiator and grant time never change, and its use (time
-- and slot) changes only from none to a value, both together, as private.apply_pending_build spends it; any other update raises.
create or replace function private.guard_attribute_reset() returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if (new.gladiator_id,new.granted_at_ms) is distinct from (old.gladiator_id,old.granted_at_ms)
    or ((new.used_at_ms,new.used_slot) is distinct from (old.used_at_ms,old.used_slot)
      and (old.used_at_ms is not null or old.used_slot is not null or new.used_at_ms is null or new.used_slot is null)) then
    raise exception 'immutable attribute reset';
  end if;
  return new;
end $$;
drop trigger if exists guard_attribute_reset on public.attribute_resets;
create trigger guard_attribute_reset before update on public.attribute_resets for each row execute function private.guard_attribute_reset();
revoke all on function private.guard_attribute_reset() from public,anon,authenticated;
grant execute on function private.guard_attribute_reset() to service_role;

-- private.apply_pending_build: 02-build-schedule.sql. A free-reset build spends the grant when it takes effect.
create or replace function private.apply_pending_build(gid uuid,boundary_slot bigint) returns boolean
language plpgsql security invoker set search_path='' as $$
declare actor uuid; b public.builds%rowtype; prep private.pending_build_preparations%rowtype; fee bigint; receipt uuid; total bigint;
begin
  if gid is null or boundary_slot is null or boundary_slot<0 then raise exception 'invalid boundary'; end if;
  select owner_id into actor from public.gladiators where id=gid;
  perform pg_advisory_xact_lock(hashtextextended(actor::text,0));
  perform 1 from public.gladiators where id=gid for update;
  select * into b from public.builds where gladiator_id=gid for update;
  if b.pending_build is null or (b.pending_build->>'effectiveSlotIndex')::bigint>boundary_slot then return false; end if;
  select * into prep from private.pending_build_preparations where gladiator_id=gid;
  if not found or prep.operation_id<>(b.pending_build->>'operationId')::uuid then raise exception 'missing pending preparation'; end if;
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
revoke all on function private.apply_pending_build(uuid,bigint) from public,anon,authenticated;
grant execute on function private.apply_pending_build(uuid,bigint) to service_role;

-- public.owner_state: 34-items.sql's view (section 6 above), with exactly two added keys and the join they read: attributeReset and
--   attributeResetUsedAtMs, from the gladiator's public.attribute_resets row (left join ar) and its pending build. Every other key is
--   unchanged. create or replace keeps the grants; the WITH clause restates security_invoker.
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
  left join public.stamina_potion_days p on p.gladiator_id=g.id
  left join public.attribute_resets ar on ar.gladiator_id=g.id;

-- 7. The demotion reads (Task 16 fix round 1).

-- One row per demotion of a v3 season close, for every reader, beside the standings archive (no foreign key, as public.season_standings).
create table if not exists public.season_demotions (
  season_index bigint not null check (season_index >= 0),
  league text not null,
  gladiator_id uuid not null,
  to_league text not null,
  primary key (season_index,gladiator_id),
  constraint season_demotions_step_check check ((league,to_league) in
    (('silver','bronze'),('gold','silver'),('platinum','gold'),('diamond','platinum'),('champion','diamond')))
);
alter table public.season_demotions enable row level security;
revoke all on public.season_demotions from public,anon,authenticated,service_role;
grant select on public.season_demotions to anon,authenticated;
grant select,insert on public.season_demotions to service_role;
drop policy if exists player_read on public.season_demotions;
create policy player_read on public.season_demotions for select to anon,authenticated using (true);
drop trigger if exists guard_frozen on public.season_demotions;
create trigger guard_frozen before update or delete on public.season_demotions for each row execute function private.guard_frozen();

-- One row per demotion for its owner's notice: the leagues, the season's regular-Arena human bouts and wins the rule counted, and when.
create table if not exists public.league_demotion_notices (
  gladiator_id uuid not null references public.gladiators(id) on delete cascade,
  season_index bigint not null check (season_index >= 0),
  from_league text not null,
  to_league text not null,
  wins bigint not null check (wins >= 0),
  bouts bigint not null,
  demoted_at_ms bigint not null check (demoted_at_ms >= 0),
  primary key (gladiator_id,season_index),
  constraint league_demotion_notices_bouts_check check (bouts >= wins),
  constraint league_demotion_notices_step_check check ((from_league,to_league) in
    (('silver','bronze'),('gold','silver'),('platinum','gold'),('diamond','platinum'),('champion','diamond')))
);
alter table public.league_demotion_notices enable row level security;
revoke all on public.league_demotion_notices from public,anon,authenticated,service_role;
grant select on public.league_demotion_notices to authenticated;
grant select,insert on public.league_demotion_notices to service_role;
drop policy if exists owner_read on public.league_demotion_notices;
create policy owner_read on public.league_demotion_notices for select to authenticated using
  (gladiator_id in (select id from public.gladiators where owner_id=(select auth.uid())));
drop trigger if exists guard_frozen on public.league_demotion_notices;
create trigger guard_frozen before update on public.league_demotion_notices for each row execute function private.guard_frozen();

notify pgrst, 'reload schema';
