/**
 * The public projections a visitor may SELECT: eight base tables, the five invoker views over them, tournament_views, the
 * marketplace offers (Task 18.1, M14), the season rows and their frozen standings archive (Task 21.1), and the game messages
 * (M25: public text, visible rows only; since M34 a visitor sees only the broadcasts, see RECIPIENT_ROWS), the patch list and its features (M26: public text), due dungeon fights (M30), and published Game Info. Patch 1.9
 * (M37): the offers with their sellers' class, league and level (market_offer_reads) and the details a settled Arena bout or expedition
 * keeps (result_details, due like recent_results). 2.0 (SQL35 section 7, M41): a v3 season close's demotion marks (season_demotions, read as
 * season_standings). Since S-02 (2.0) the history views (gladiator_history_reads,
 * gladiator_history_counts) are no longer OPEN: clients read one gladiator's history through CLIENT_FUNCTIONS. Shared by the visitor
 * read tests (Task 13.1) and the release access matrix (Task 23.1), which hand-list no other relation.
 */
export const OPEN = ['world_revision_state', 'world_actors', 'public_profiles', 'recent_results', 'activity_stages', 'arena_standings',
  'tournament_bout_results', 'tournament_placements', 'visible_events', 'world_revision', 'world_actor_reads', 'public_profile_reads',
  'arena_standing_reads', 'tournament_views', 'market_offers', 'seasons', 'season_standings', 'game_messages', 'patches', 'patch_features',
  'dungeon_fights', 'game_info_reads', 'market_offer_reads', 'result_details', 'season_demotions',
  // 2.0.7 (SQL74 A): each pet's name, lines and coat, and the pet each trip took or left in camp, shown to every visitor of a camp.
  'pet_words', 'trip_pets'];
/**
 * S-02 (2.0, supabase/sql/32-security-fixes.sql): the only functions a client role (anon, authenticated) may EXECUTE, one gladiator's
 * history page (20 rows at most) and its counts, named as the access audit names a function (scripts/access-audit.sql: schema, name and
 * `oidvectortypes`). Both are invoker with an empty search path; the backend may call them too. Nothing else is executable by a client.
 */
export const CLIENT_FUNCTIONS = ['public.gladiator_history_page(uuid, text, bigint, text)', 'public.gladiator_history_tally(uuid)'] as const;
/**
 * Patch 1.9 (M34): the OPEN relations that also hold one account's own rows. `game_messages` shows visitors the broadcasts only;
 * a team reply (recipient_id set) is its recipient's alone, through the auth.uid() filter of its read policy. The release access
 * matrix therefore treats it as owner-filtered too: its read policy must name auth.uid(), and the cross-account probe reads it.
 */
export const RECIPIENT_ROWS = ['game_messages'] as const;
/**
 * 2.0 payments (supabase/sql/36-payments.sql section 1): the price list and whether checkout is open. Every signed-in player reads
 * them (a player_read policy `using (true)` for authenticated only, column by column), a visitor reads nothing, and they hold no
 * account's rows, so the owner-filter checks of the release access matrix leave them out; its payments case pins their grants.
 */
export const SIGNED_IN_OPEN = ['paid_catalog', 'payment_settings'] as const;
/** tournament_views is granted column by column: never its pairing job or publication time (Task 19 review M1). */
export const PUBLIC_TOURNAMENT_COLUMNS = 'id,slot_index,league,starts_at_ms,ends_at_ms,status,entrants,bracket,bouts,reveal_at_ms';
/**
 * Patch 1.7 (M28): the three title tables. Owner-only reads (the owner_read policy through auth.uid(), never OPEN); the backend
 * reads and inserts them (and updates the counters); nobody deletes.
 */
export const TITLE_TABLES = ['gladiator_titles', 'title_counters', 'item_firsts'] as const;
/**
 * M28: the title helpers and the command wear-title (public.wear_title), executable by the backend only (the trigger functions are
 * executable by nobody).
 */
export const TITLE_FUNCTIONS = ['private.title_rules()', 'private.founder_cutoff_ms()', 'private.title_measures(uuid,bigint)',
  'private.add_title_count(uuid,text,bigint)', 'private.set_title_count(uuid,text,bigint)',
  'private.award_titles(uuid,bigint,uuid,text,jsonb)', 'private.refresh_item_counters(uuid)', 'public.wear_title(uuid,uuid,jsonb)'] as const;
/**
 * M28: the trigger functions that count and award titles: no EXECUTE for any API role, service_role included. Six functions serve
 * the seven counting triggers (titles_on_item serves titles_on_item and titles_on_item_move; ruling D1).
 */
export const TITLE_TRIGGER_FUNCTIONS = ['private.titles_on_gladiator()', 'private.titles_on_activity()', 'private.titles_on_ledger()',
  'private.titles_on_item()', 'private.titles_on_season_award()', 'private.titles_on_banner()'] as const;
/**
 * M28: the release back-fill (Task 5) and its record, owner-only like the economy switch: absent from every API role's
 * privileges, service_role included.
 */
export const TITLES_OWNER_ONLY = { relation: 'private.title_backfills', function: 'private.backfill_titles()' } as const;
/**
 * Patch 1.7.1 (M29): the owner's step that gives a hand-given title (Game Master, High Ground), owner-only like the back-fill: absent
 * from every API role's privileges, service_role included. Named as the access audit names it (scripts/access-audit.sql).
 */
export const AWARDS_OWNER_ONLY = { function: 'private.give_title(uuid, text)' } as const;
/** Task 5 (1.6): present in the catalog, absent from every API role's effective privilege snapshot. */
export const ECONOMY_OWNER_ONLY = { relation: 'private.economy_switches', function: 'private.switch_to_economy_v2()' } as const;
