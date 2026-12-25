import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import postgres from 'postgres';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sql, admin, account, anonymous, resetIdentity, creation } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { OPEN, RECIPIENT_ROWS, PUBLIC_TOURNAMENT_COLUMNS, ECONOMY_OWNER_ONLY, TITLE_TABLES, TITLE_FUNCTIONS, TITLE_TRIGGER_FUNCTIONS,
  TITLES_OWNER_ONLY, AWARDS_OWNER_ONLY, CLIENT_FUNCTIONS, SIGNED_IN_OPEN } from '../fixtures/access.ts';

// Task 23.1 (M17): the release access matrix. Every expectation is derived from the catalog through the exported operator
// audit (scripts/access-audit.sql, one read-only SELECT), except the OPEN list of visitor projections
// (tests/fixtures/access.ts) and the pinned service_role snapshot below. The visitor, row-security, function,
// default-privilege and owner-policy cases also prove, inside a transaction that always rolls back, that the audit reports the
// violation they guard against; the authenticated case reads the same sections for another role.
const commands = createDatabase(admin);
beforeEach(async () => { await resetIdentity(); await sql`update private.scheduler set enabled=false where singleton`; });
afterAll(() => sql.end());

const AUDIT = readFileSync(new URL('../../scripts/access-audit.sql', import.meta.url), 'utf8');
type Row = { section: string; object: string; grantee: string; privilege: string; detail: string };
/** The client roles: visitors (anon), signed-in players (authenticated), and PUBLIC, which every role inherits. */
const CLIENT_ROLES = ['anon', 'authenticated', 'PUBLIC'];
/**
 * The platform's settings, outside the matrix (accepted exception E in supabase/sql/15-release.sql): other roles' default
 * privileges and the owner's defaults in platform schemas, and database privileges. The audit lists them so that Task 24 can
 * compare the hosted project with a local replay; only a client's CREATE on the database is checked here.
 */
const PLATFORM_SECTIONS = ['platform-default', 'database'];
const line = (r: Row) => [r.section, r.object, r.grantee, r.privilege, r.detail].filter(Boolean).join(' ');
const lines = (rows: Row[]) => rows.map(line).sort();
const toRows = (result: unknown) => [...(result as Row[])];
const audit = async () => toRows(await sql.unsafe(AUDIT));
it('keeps the strategy rollout mirror an owner-only invoker trigger', async () => {
  expect(await sql`select p.prosecdef as definer,p.proconfig as config,
    has_function_privilege('anon',p.oid,'EXECUTE') as anon,
    has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
    has_function_privilege('service_role',p.oid,'EXECUTE') as service
    from pg_proc p where p.oid=to_regprocedure('private.mirror_dungeon_targeting_release()')`)
    .toEqual([{ definer: false, config: ['search_path=""'], anon: false, authenticated: false, service: false }]);
  for (const role of ['anon', 'authenticated']) {
    expect(await sql`select has_column_privilege(${role},'private.coordinator','dungeon_targeting_from_slot','SELECT') as read,
      has_column_privilege(${role},'public.world_revision_state','dungeon_targeting_from_slot','UPDATE') as update`)
      .toEqual([{ read: false, update: false }]);
  }
});
it('pins the two worker-only SELECT policies on the bot registry and routine', async () => {
  const policies = (await audit()).filter(r => r.section === 'policy' &&
    /^(private\.bot_routines|private\.bots)\./.test(r.object));
  expect(lines(policies)).toEqual([
    'policy private.bot_routines.backend_read service_role SELECT permissive md5:eb28d87532d6edd9b635727493ef89f7',
    'policy private.bots.backend_read service_role SELECT permissive md5:eb28d87532d6edd9b635727493ef89f7',
  ]);
});
it('keeps bot operations owner-only and private scheduling scoped to the worker', async () => {
  const functions = ['private.create_bot(text,uuid)', 'private.bench_bot(text)', 'private.activate_bot(text)',
    'private.set_bot_active(text,boolean)', 'private.bot_catalog()'];
  const roles = ['anon', 'authenticated', 'service_role'];
  for (const signature of functions) {
    expect(await sql`select p.prosecdef as definer,p.proconfig as config,
      has_function_privilege('anon',p.oid,'EXECUTE') as anon,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service
      from pg_proc p where p.oid=to_regprocedure(${signature})`, signature)
      .toEqual([{ definer: false, config: ['search_path=""'], anon: false, authenticated: false, service: false }]);
  }
  for (const role of roles) {
    const scoped = role === 'service_role'
      ? ['select team from private.bots', 'update private.bot_slot_duty set directive=\'rest\'']
      : ['select * from private.bot_routines', 'select * from private.bot_slot_duty', 'select * from private.bot_arena_history', 'select private.freeze_bot_duty(1)'];
    for (const statement of [
      "select private.create_bot('pip',gen_random_uuid())", "select private.bench_bot('pip')", "select private.activate_bot('pip')",
      'select * from private.bots', 'update private.bots set active=true', ...scoped,
    ]) {
      await expect(sql.begin(async tx => {
        await tx.unsafe(`set local role ${role}`);
        await tx.unsafe(statement);
      }), `${role}: ${statement}`).rejects.toMatchObject({ code: '42501' });
    }
  }
  for (const client of [anonymous, (await account()).client, admin]) {
    expect((await client.schema('private').from('bot_routines').select('*')).error?.code).toBe('PGRST106');
    expect((await client.schema('private').from('bot_slot_duty').select('*')).error?.code).toBe('PGRST106');
    expect((await client.schema('private').from('bot_arena_history').select('*')).error?.code).toBe('PGRST106');
    expect((await client.schema('private').rpc('bench_bot', { member_key: 'pip' })).error?.code).toBe('PGRST106');
  }
});
class RolledBack extends Error {}
/**
 * What `read` sees inside a transaction that first runs `statements`. The transaction always rolls back. It runs on a
 * connection of its own that is closed afterwards, so no later statement shares a backend with the rolled-back DDL (a
 * precaution after one transient PostgreSQL error in the Task 23.1 runs; see docs/implementation/task-23.1-report.md).
 */
async function rolledBack<T>(statements: string[], read: (tx: postgres.TransactionSql) => Promise<T>) {
  const probe = postgres(process.env.LOCAL_DB_URL!, { max: 1, onnotice: () => {} });
  let seen: T | undefined;
  try {
    await probe.begin(async tx => {
      for (const statement of statements) await tx.unsafe(statement);
      seen = await read(tx);
      throw new RolledBack();
    }).catch(error => { if (!(error instanceof RolledBack)) throw error; });
  } finally { await probe.end(); }
  return seen as T;
}
/** The audit as seen inside a transaction that first runs `statements` and always rolls back. */
const auditAfter = (...statements: string[]) => rolledBack(statements, async tx => toRows(await tx.unsafe(AUDIT)));
/**
 * Every permissive SELECT (or ALL) policy for authenticated or PUBLIC on a table outside the OPEN projections (or on one of them
 * that also holds an account's own rows, RECIPIENT_ROWS) whose USING expression does not reference auth.uid(): such a policy would
 * show one account another owner's rows. 2.0 payments: the signed-in-only price list and checkout switch (SIGNED_IN_OPEN) hold no
 * account's rows either; their own case below pins their policies and grants. Run with `db`.
 */
async function unfilteredOwnerPolicies(db: postgres.Sql | postgres.TransactionSql) {
  return (await db`select n.nspname||'.'||c.relname||'.'||p.polname as policy
    from pg_policy p join pg_class c on c.oid=p.polrelid join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','private') and p.polpermissive and p.polcmd in ('r','*')
      and (0 = any(p.polroles) or 'authenticated'::regrole = any(p.polroles))
      and not (n.nspname = 'public' and c.relname = any(${[...OPEN.filter(o => !(RECIPIENT_ROWS as readonly string[]).includes(o)), ...SIGNED_IN_OPEN]}))
      and strpos(coalesce(pg_get_expr(p.polqual, p.polrelid), ''), 'auth.uid()') = 0
    order by 1`).map(r => r.policy as string);
}
/**
 * Every public relation a signed-in player may read: whether it may read all columns, the columns it may read, and a
 * deterministic page order (the primary key, or every readable column where there is none).
 */
async function signedInReadable() {
  return (await sql`select c.relname as name, has_table_privilege('authenticated', c.oid, 'SELECT') as whole,
    array(select a.attname from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
      and has_column_privilege('authenticated', c.oid, a.attnum, 'SELECT') order by a.attnum) as columns,
    array(select a.attname from pg_index i cross join unnest(i.indkey) with ordinality k(attnum, ord)
      join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum where i.indrelid=c.oid and i.indisprimary order by k.ord) as key
    from pg_class c where c.relnamespace='public'::regnamespace and c.relkind in ('r','v','m','p','f')
      and has_any_column_privilege('authenticated', c.oid, 'SELECT') order by 1`)
    .map(r => ({ name: r.name as string, whole: r.whole as boolean, columns: r.columns as string[], key: r.key as string[] }));
}
/**
 * Everything `client` reads from each of `relations` through the Data API, as JSON text, page by page in a fixed order (the primary
 * key when the reader may read all of it, else every readable column: 2.0 payments' payment_settings shows checkout_enabled only).
 */
async function readAll(client: SupabaseClient, relations: Awaited<ReturnType<typeof signedInReadable>>) {
  const seen: Record<string, string> = {};
  for (const r of relations) {
    seen[r.name] = '';
    for (let from = 0; ; from += 50) {
      let query = client.from(r.name).select(r.whole ? '*' : r.columns.join(','));
      const key = r.key.length && (r.whole || r.key.every(column => r.columns.includes(column))) ? r.key : r.columns;
      for (const column of key) query = query.order(column);
      const { data, error } = await query.range(from, from + 49);
      if (error) throw Error(`${r.name}: ${error.message}`);
      seen[r.name] += JSON.stringify(data);
      if (data.length < 50) break;
    }
  }
  return seen;
}
/** `schema.relation` of a relation, column or policy object. */
const relationOf = (object: string) => object.split('.').slice(0, 2).join('.');

/**
 * service_role's effective privileges (every audit section but policies and the platform's), one line per object. Pinned so
 * that any drift fails and shows the lines added and removed; a deliberate change edits these lines in the same commit.
 * Accepted backend exception (controller ruling, exception D in supabase/sql/15-release.sql): service_role keeps MAINTAIN on
 * the eight M01 owner tables, MAINTAIN, REFERENCES, TRIGGER and TRUNCATE on owner_state, and the default UPDATE on new
 * public sequences and MAINTAIN, REFERENCES, TRIGGER and TRUNCATE on new public tables.
 */
const SERVICE_ROLE = [
  'column private.bot_routines.directive: SELECT',
  'column private.bot_routines.member_key: SELECT',
  'column private.bot_routines.week_index: SELECT',
  'column private.bots.active: SELECT',
  'column private.bots.gladiator_id: SELECT',
  'column private.bots.member_key: SELECT',
  'column private.bots.role: SELECT',
  'column private.deep_bookings.created_at_ms: UPDATE',
  'column private.deep_bookings.depth: UPDATE',
  'column private.deep_bookings.difficulty: UPDATE',
  'column private.deep_bookings.status: UPDATE',
  'column private.deep_bookings.version: UPDATE',
  // SQL37: only acceptance, lease and replay completion fields can be updated on the social flows.
  'column private.dungeon_parties.cancelled_at_ms: UPDATE',
  'column private.dungeon_parties.status: UPDATE',
  'column private.dungeon_parties.version: UPDATE',
  'column private.dungeon_party_members.accepted_at_ms: UPDATE',
  'column private.dungeon_party_members.resolved_at_ms: UPDATE',
  'column private.dungeon_party_members.status: UPDATE',
  'column private.friend_links.accepted_at: UPDATE',
  'column private.friend_spars.accepted_at: UPDATE',
  'column private.friend_spars.attempts: UPDATE',
  'column private.friend_spars.lease_expires_at: UPDATE',
  'column private.friend_spars.lease_token: UPDATE',
  'column private.friend_spars.log: UPDATE',
  'column private.friend_spars.ready_at: UPDATE',
  'column private.friend_spars.recipe: UPDATE',
  'column private.friend_spars.replay_expires_at: UPDATE',
  'column private.friend_spars.rules_version: UPDATE',
  'column private.friend_spars.seed: UPDATE',
  'column private.home_invites.expires_at: UPDATE',
  'column private.homes.invitations_enabled: UPDATE',
  'column private.homes.revision: UPDATE',
  'column private.homes.tier: UPDATE',
  // 2.0 payments (SQL36 section 7): a later settled outcome can replace an audit-only outcome for the same event id.
  'column private.payment_events.audit_at_ms: UPDATE',
  'column private.payment_events.outcome_kind: UPDATE',
  'column private.payment_events.received_at_ms: UPDATE',
  // 2.0.7 (SQL74 C): owner_pets closes a pet's open reports (when, how, and the words the editor saw); nothing else of a report changes.
  'column private.pet_reports.closed_at_ms: UPDATE',
  'column private.pet_reports.closed_lines: UPDATE',
  'column private.pet_reports.closed_name: UPDATE',
  'column private.pet_reports.outcome: UPDATE',
  'column private.raid_bookings.status: UPDATE',
  'column private.raid_bookings.version: UPDATE',
  'column private.raid_quest_progress.accepted_at_ms: UPDATE',
  'column private.raid_quest_progress.rescue_activity_id: UPDATE',
  'column private.raid_quest_progress.skychain_activity_id: UPDATE',
  'column private.raid_quest_progress.turned_in_at_ms: UPDATE',
  'column private.raid_run_members.evening_activity_id: UPDATE',
  'column private.raid_runs.afternoon: UPDATE',
  'column private.raid_runs.evening: UPDATE',
  'column private.raid_weeks.attempt_reveals_at_ms: UPDATE',
  'column private.raid_weeks.chest_activity_id: UPDATE',
  'column private.raid_weeks.cleared: UPDATE',
  'column private.raid_weeks.pending_run_id: UPDATE',
  'column private.raid_weeks.starts_used: UPDATE',
  'column private.social_send_limits.created_at: UPDATE',
  // Patch 1.9 (M34): the backend answers feedback (public.review_feedback moves an item to read or answered, and records its answer)
  // and posts the team reply itself (only the columns a reply sets); a buy back marks its sale bought back.
  'column public.feedback.answer: UPDATE',
  'column public.feedback.answer_message_id: UPDATE',
  'column public.feedback.answered_at_ms: UPDATE',
  // Patch 1.9 (M36): who wrote the sent answer ('owner' or 'claude-approved'), and the suggestion Claude saves through the MCP credential.
  'column public.feedback.answered_via: UPDATE',
  'column public.feedback.status: UPDATE',
  'column public.feedback.suggested_answer: UPDATE',
  'column public.feedback.suggested_at_ms: UPDATE',
  // 2.0.9 (SQL76, M66): public.review_feedback answers a follow-up (its four answer columns, all or none).
  'column public.feedback_follow_ups.answer: UPDATE',
  'column public.feedback_follow_ups.answer_message_id: UPDATE',
  'column public.feedback_follow_ups.answered_at_ms: UPDATE',
  'column public.feedback_follow_ups.answered_via: UPDATE',
  'column public.game_messages.body: INSERT',
  'column public.game_messages.kind: INSERT',
  'column public.game_messages.preview: INSERT',
  'column public.game_messages.published_at_ms: INSERT',
  'column public.game_messages.recipient_id: INSERT',
  'column public.game_messages.title: INSERT',
  'column public.npc_sales.bought_back_at_ms: UPDATE',
  'column public.npc_sales.buy_back_receipt_id: UPDATE',
  // Task 5's economy switch/table deliberately add no service_role privilege; pinned separately below.
  'default postgres:public:sequences: UPDATE',
  'default postgres:public:tables: MAINTAIN,REFERENCES,TRIGGER,TRUNCATE',
  'function private.accept_arena_result(uuid, jsonb): EXECUTE',
  'function private.accept_dungeon_result(uuid, jsonb): EXECUTE',
  'function private.accept_grouping(uuid, jsonb): EXECUTE',
  'function private.accept_job_result(uuid, jsonb): EXECUTE',
  'function private.accept_pairing(uuid, jsonb): EXECUTE',
  'function private.accept_tournament_result(uuid, jsonb): EXECUTE',
  'function private.active_rules_version(): EXECUTE',
  'function private.activity_executor_ready(text): EXECUTE',
  // Patch 2.0 (M40, SQL34 B3): the drinks in an activity's stored fight logs, counted at its settlement.
  'function private.activity_potions_drunk(uuid): EXECUTE',
  // Titles (M28): the counters' upserts, the measures, the restated rules, the Founder cutoff and awarding, run by the counting
  // triggers inside the backend's writes. The trigger functions themselves are executable by nobody.
  'function private.add_title_count(uuid, text, bigint): EXECUTE',
  'function private.apply_inventory_plan(uuid, jsonb): EXECUTE',
  'function private.apply_pending_build(uuid, bigint): EXECUTE',
  'function private.arena_rewards(uuid): EXECUTE',
  'function private.arena_settlement_failure(uuid): EXECUTE',
  'function private.award_titles(uuid, bigint, uuid, text, jsonb): EXECUTE',
  'function private.bag_capacity(uuid): EXECUTE',
  'function private.bag_slots_committed(uuid): EXECUTE',
  'function private.boundary_apply_changes(bigint): EXECUTE',
  'function private.boundary_check_stamina(bigint): EXECUTE',
  'function private.boundary_close_season(bigint): EXECUTE',
  'function private.boundary_pair(bigint): EXECUTE',
  'function private.boundary_published(bigint): EXECUTE',
  'function private.boundary_recompute(bigint): EXECUTE',
  'function private.boundary_recompute_leagues(bigint): EXECUTE',
  'function private.boundary_rest_and_cost(jsonb, jsonb, text, boolean, uuid, bigint): EXECUTE',
  'function private.boundary_settle_previous(bigint): EXECUTE',
  'function private.boundary_snapshot(bigint): EXECUTE',
  'function private.boundary_stamina_drink(uuid, bigint, bigint, bigint, bigint): EXECUTE',
  'function private.boundary_start(bigint): EXECUTE',
  // The action cap (2.0, SQL34 A1, M40): the receipt trigger's function, which charges a player command's receipt to its account's
  // game day (private.charge_command_day) when its kind is a receipted command's (private.receipted_command_kinds).
  'function private.cap_receipted_commands(): EXECUTE',
  'function private.charge_command_day(uuid): EXECUTE',
  // S-01 (2.0, M38): the free changes' shared budget, charged by wear_title, change_appearance and set_tournament_opt_in.
  'function private.charge_free_change(uuid): EXECUTE',
  'function private.clear_unowned_season_looks(uuid): EXECUTE',
  'function private.close_dungeon_party(uuid, bigint): EXECUTE',
  'function private.close_season(bigint, bigint): EXECUTE',
  // Patch 2.0 (M40, SQL34 B3): settlement takes the drunk health potions from the stacks still held.
  'function private.consume_health_potions(uuid, integer): EXECUTE',
  'function private.cosmetic_event_now(): EXECUTE',
  'function private.coupon_code_digest(text): EXECUTE',
  // Patch 2.0.3 (SQL62, M54): the backend makes codes, reached only through public.owner_codes (private is not in the Data API).
  'function private.create_coupon(text, text, integer, bigint, text): EXECUTE',
  'function private.crossover_activity_title(): EXECUTE',
  'function private.dependencies_ready(uuid): EXECUTE',
  'function private.dungeon_party_active(uuid, bigint): EXECUTE',
  'function private.dungeon_party_required_level(text): EXECUTE',
  'function private.dungeon_rewards(uuid, jsonb): EXECUTE',
  // 2.0.4 (SQL70): a pack's three colors, and the grant of a dye's or pack's units to the stock (a PayPal order, a code or buy-dye).
  'function private.dye_pack_colors(text): EXECUTE',
  'function private.economy_tournament_slot(bigint): EXECUTE',
  'function private.evening_rating_gain(bigint, bigint): EXECUTE',
  'function private.event_offer_for(text, timestamp with time zone): EXECUTE',
  'function private.event_sale_refusal(text, timestamp with time zone): EXECUTE',
  'function private.expedition_rewards(uuid, jsonb): EXECUTE',
  'function private.expire_seller_listings(uuid, bigint): EXECUTE',
  'function private.founder_cutoff_ms(): EXECUTE',
  'function private.freeze_bot_duty(bigint): EXECUTE',
  'function private.friend_eligible(uuid): EXECUTE',
  'function private.friend_pair_blocked(uuid, uuid): EXECUTE',
  'function private.friend_rows(uuid, text, timestamp with time zone): EXECUTE',
  'function private.friend_send_allowed(uuid, uuid, text, timestamp with time zone): EXECUTE',
  'function private.friend_spar_build(uuid): EXECUTE',
  'function private.friends_are_accepted(uuid, uuid): EXECUTE',
  // Patch 2.0 (M40, SQL34 B3): the health-potion share and units frozen into an activity snapshot at its cutoff (v3).
  'function private.frozen_health_potion(uuid, text): EXECUTE',
  'function private.grant_dyes(uuid, text, text, uuid, uuid, uuid, bigint): EXECUTE',
  'function private.grouping_input(bigint, text, text): EXECUTE',
  'function private.guard_arena_rating(): EXECUTE',
  // 2.0 balance (SQL35 section 6, M41, fix round 1): a free attribute reset's grant is set once (its update trigger).
  'function private.guard_attribute_reset(): EXECUTE',
  'function private.guard_cosmetic(): EXECUTE',
  // 2.0 payments (SQL36 section 1): the entitlement ledger's guard (no delete; only active to revoked), run by the backend's writes.
  'function private.guard_entitlement(): EXECUTE',
  'function private.guard_frozen(): EXECUTE',
  'function private.guard_historical_strength(): EXECUTE',
  'function private.guard_inventory_item(): EXECUTE',
  'function private.guard_job(): EXECUTE',
  'function private.guard_league(): EXECUTE',
  // 2.0 balance (SQL35 section 5, M41): a season demotion record is applied once and never changes (its update trigger).
  'function private.guard_league_demotion(): EXECUTE',
  'function private.guard_market_listing(): EXECUTE',
  // 2.0 payments (SQL36 section 2): a payment order keeps its account, item, price and environment and moves only as the transition
  // table allows; its PayPal record keeps its order, environment, keys and ids (the two tables' guards, run by the backend's writes).
  'function private.guard_payment_order(): EXECUTE',
  'function private.guard_payment_provider_order(): EXECUTE',
  'function private.guard_pve30_progression(): EXECUTE',
  'function private.guard_receipt(): EXECUTE',
  'function private.guard_reserved_item(): EXECUTE',
  'function private.guard_season(): EXECUTE',
  'function private.guard_tournament_bout(): EXECUTE',
  'function private.guard_tournament_bout_result(): EXECUTE',
  'function private.guard_wallet_checkpoint(): EXECUTE',
  'function private.hard_mode_available(uuid, text, bigint, text): EXECUTE',
  'function private.hard_mode_content_key(text, jsonb): EXECUTE',
  'function private.hard_mode_dungeon_loot_valid(jsonb, jsonb): EXECUTE',
  'function private.hard_mode_dungeon_rewards(uuid, bigint, jsonb): EXECUTE',
  'function private.hard_mode_field(text): EXECUTE',
  'function private.hard_mode_read(uuid): EXECUTE',
  'function private.hard_mode_unlocked(uuid, text): EXECUTE',
  // Patch 2.0 (M40, SQL34 Task 9b): the most health potions an activity's fights can drink, and the units a gladiator may still list,
  // sell or discard beside its set-aside ones.
  'function private.health_potion_most(text, integer): EXECUTE',
  'function private.health_potion_spare(uuid): EXECUTE',
  // Task 23.8 (M22): RULES_V1.idle, restated for boundary phase 3.
  'function private.home_display(uuid): EXECUTE',
  'function private.idle_rules(): EXECUTE',
  // 2.0 balance (SQL35 section 5, M41): the v3 index league (leagueFor under RULES_V3), read by a v3 season close for a cap's lift.
  'function private.index_league_v3(bigint, bigint, numeric): EXECUTE',
  'function private.initial_schedule_revision(): EXECUTE',
  'function private.inventory_command(uuid, uuid, jsonb, text): EXECUTE',
  'function private.is_event_skin_sku(text): EXECUTE',
  // 2.0.8 (SQL75): the shop pets, stated once; the price-list CHECKs, the refund trigger's condition and the shop reads call it.
  'function private.is_pet_shop_sku(text): EXECUTE',
  'function private.json_project(jsonb, text[]): EXECUTE',
  'function private.league_rank(text): EXECUTE',
  // 2.0.4 (SQL69, M60): the raised armor of a level 17 piece, for its insert trigger and the one-time data step.
  'function private.level_17_armor(jsonb): EXECUTE',
  // 2.0.3 (SQL67, M58): the raised armor of a level 30 piece, for its insert trigger and the one-time data step.
  'function private.level_30_armor(jsonb): EXECUTE',
  'function private.live_home_invites(uuid, boolean, timestamp with time zone): EXECUTE',
  'function private.lock_dungeon_party_slot(bigint, boolean): EXECUTE',
  'function private.market_close_listing(uuid, text, uuid): EXECUTE',
  'function private.market_command(uuid, uuid, jsonb, text): EXECUTE',
  // 2.0.9 (SQL76, M66): the sale fee, stated once; private.record_market_close (run as the backend) reads it.
  'function private.market_fee(bigint): EXECUTE',
  'function private.on_dungeon_party_friendship_change(uuid, uuid, boolean, bigint): EXECUTE',
  // Patch 2.0.3 (SQL62, M54): a code as owner_codes answers it (never the code or its digest).
  'function private.owner_code_json(private.coupons): EXECUTE',
  // 2.0.3 (SQL66, M58): bug and fix notices, kept and listed by the backend for a Game Info editor through public.owner_notices.
  'function private.owner_notice_json(private.game_notices): EXECUTE',
  'function private.owns_payment_look(uuid, text): EXECUTE',
  'function private.pairing_input(bigint, text, bigint, text): EXECUTE',
  // 2.0.7 (SQL74 A): the one list of the six pets and their coats, read by the look rules the backend runs.
  'function private.pet_coats(): EXECUTE',
  'function private.pioneer_launched(): EXECUTE',
  'function private.place_daily_units(uuid, text, integer): EXECUTE',
  'function private.planning_command(uuid, uuid, jsonb, text): EXECUTE',
  'function private.planning_now_ms(): EXECUTE',
  'function private.prepare_activity_jobs(uuid): EXECUTE',
  'function private.project_changed_character(): EXECUTE',
  'function private.project_character(uuid): EXECUTE',
  'function private.projection_changed(): EXECUTE',
  'function private.prune_friend_social(): EXECUTE',
  'function private.publish_tournaments(bigint): EXECUTE',
  'function private.pve30_allocation_valid(jsonb, bigint): EXECUTE',
  'function private.pve30_apply_xp(bigint, bigint, bigint): EXECUTE',
  'function private.pve30_arena_allocations(jsonb): EXECUTE',
  'function private.pve30_arena_attributes(jsonb): EXECUTE',
  'function private.pve30_bind_deep(uuid, bigint): EXECUTE',
  'function private.pve30_dungeon_level(text, text): EXECUTE',
  'function private.pve30_dungeon_reward_valid(text, text, bigint, jsonb, jsonb): EXECUTE',
  'function private.pve30_expedition_level(text, text): EXECUTE',
  'function private.pve30_grant_valid(jsonb, jsonb): EXECUTE',
  'function private.pve30_index_league(bigint, bigint, numeric): EXECUTE',
  'function private.pve30_item_matches(jsonb): EXECUTE',
  'function private.pve30_item_templates(): EXECUTE',
  'function private.pve30_solo_plan_valid(uuid, jsonb, jsonb): EXECUTE',
  'function private.pve30_training_allowance(bigint): EXECUTE',
  'function private.pve30_valid_loot(jsonb, bigint, bigint, integer): EXECUTE',
  'function private.pve30_weapon(jsonb): EXECUTE',
  'function private.pve30_week_start(bigint): EXECUTE',
  'function private.pve_award_role_xp(activities): EXECUTE',
  'function private.pve_choice_for_slot(uuid, bigint): EXECUTE',
  'function private.pve_dungeon_roles(jsonb): EXECUTE',
  'function private.pve_dungeon_roster_valid(jsonb, jsonb, jsonb, integer, text): EXECUTE',
  'function private.pve_dungeon_simulation_input(private.dungeon_runs, bigint, text): EXECUTE',
  'function private.pve_expedition_plan_valid(jsonb, activities, jsonb, text): EXECUTE',
  'function private.pve_gear(uuid, jsonb, integer, text): EXECUTE',
  'function private.pve_log_has_extension(jsonb): EXECUTE',
  'function private.pve_role_for_choice(uuid, jsonb): EXECUTE',
  'function private.pve_role_level(integer): EXECUTE',
  'function private.pve_snapshot(uuid, bigint, integer, jsonb, text): EXECUTE',
  'function private.pve_valid_role(jsonb): EXECUTE',
  'function private.raid_accept_segment(uuid, jsonb): EXECUTE',
  'function private.raid_add_claims(uuid, uuid, bigint, text): EXECUTE',
  'function private.raid_admission_enabled(bigint): EXECUTE',
  'function private.raid_checkpoint_afternoon(uuid): EXECUTE',
  'function private.raid_continuing(uuid, bigint): EXECUTE',
  'function private.raid_final_plan(private.raid_runs): EXECUTE',
  'function private.raid_is_afternoon_checkpoint(uuid): EXECUTE',
  'function private.raid_level(text): EXECUTE',
  'function private.raid_prepare_jobs(uuid, uuid): EXECUTE',
  'function private.raid_quest_step(uuid): EXECUTE',
  'function private.raid_ready(uuid, jsonb, bigint): EXECUTE',
  'function private.raid_segment_input(private.raid_runs, integer): EXECUTE',
  'function private.raid_settlement_input(uuid): EXECUTE',
  'function private.raid_settlement_result(uuid, jsonb): EXECUTE',
  'function private.raid_skychain_proof(uuid, uuid): EXECUTE',
  'function private.raid_slot_conflict(uuid, bigint, uuid): EXECUTE',
  'function private.raid_start_bookings(bigint): EXECUTE',
  'function private.raid_tournament_conflict(uuid, bigint): EXECUTE',
  'function private.raid_week_refusal(uuid, bigint): EXECUTE',
  'function private.receipted_command_kinds(): EXECUTE',
  // Titles (M28): the ownership measures, recomputed by the item triggers inside the backend's writes.
  'function private.refresh_item_counters(uuid): EXECUTE',
  // Task 23.3 latency fix (M19): public.claim_jobs, which runs as service_role, asks whether a settlement waits only on due reveals.
  'function private.released_by_due_reveals(uuid, bigint): EXECUTE',
  'function private.resolve_schedule_slot(uuid, uuid, bigint, text, boolean): EXECUTE',
  'function private.resume_operator_job(uuid): EXECUTE',
  'function private.rotation_calendar_value(uuid, bigint): EXECUTE',
  'function private.rotation_choice_reason(jsonb, text, text, bigint): EXECUTE',
  'function private.rotation_entry_reason(jsonb, text, text, bigint, uuid): EXECUTE',
  'function private.rotation_plan_for_slot(private.schedule_rotations, bigint): EXECUTE',
  // 2.0 balance (SQL35 section 1, M41): the v2-or-later capabilities test the restated boundary, pairing and command functions call.
  'function private.rules_at_least_v2(text): EXECUTE',
  'function private.safe_battle_log(jsonb): EXECUTE',
  'function private.safe_integer(jsonb, numeric): EXECUTE',
  'function private.safe_party_log(jsonb): EXECUTE',
  'function private.safe_pve_log(jsonb, jsonb, boolean): EXECUTE',
  'function private.safe_pve_log(jsonb, jsonb, boolean, boolean): EXECUTE',
  'function private.safe_settlement(jsonb): EXECUTE',
  'function private.schedule_effective_slot(text, bigint): EXECUTE',
  'function private.season_bounds(bigint): EXECUTE',
  'function private.season_index(bigint): EXECUTE',
  'function private.season_pass_now(): EXECUTE',
  'function private.season_prizes(text, text): EXECUTE',
  'function private.season_rules(): EXECUTE',
  'function private.seeded_first_draw(text): EXECUTE',
  'function private.set_title_count(uuid, text, bigint): EXECUTE',
  'function private.settle_activity_core(uuid, uuid, jsonb): EXECUTE',
  'function private.settle_rewards(uuid): EXECUTE',
  'function private.slot_phase(bigint): EXECUTE',
  // 2.0.8 (SQL75): four or more marks in a row, read by private.valid_pet_lines (the CHECK on public.pet_words.lines).
  'function private.stacked_marks(text): EXECUTE',
  'function private.sweep_exhausted_leases(bigint): EXECUTE',
  'function private.title_measures(uuid, bigint): EXECUTE',
  'function private.title_rules(): EXECUTE',
  'function private.tournament_graph(text): EXECUTE',
  'function private.tournament_rewards(uuid): EXECUTE',
  'function private.tournament_settlement_failure(uuid): EXECUTE',
  // Gladiator appearance (M24): the CHECK on public.gladiators.appearance calls it, so every role that writes a gladiator
  // (create_gladiator and the boundary functions, as service_role) needs EXECUTE; clients never do.
  'function private.valid_appearance(jsonb): EXECUTE',
  'function private.valid_bracket(uuid, jsonb, jsonb): EXECUTE',
  // Patch 1.9 (M34): the CHECK on public.feedback.details calls it, so the backend that inserts feedback (send_feedback) needs EXECUTE.
  'function private.valid_feedback_details(jsonb): EXECUTE',
  'function private.valid_game_info_document(text, jsonb): EXECUTE',
  // Patch 1.9 (M34): the CHECK on public.game_messages.body, run as the backend when review_feedback posts a team reply.
  'function private.valid_message_body(jsonb): EXECUTE',
  // 2.0.7 (SQL74 A): the CHECK on public.pet_words.lines calls it, so the backend that writes the words (set_pet) needs EXECUTE.
  'function private.valid_pet_lines(jsonb): EXECUTE',
  // 2.0.8 (SQL75): the pet name rule, stated once; the CHECK on public.pet_words.name and set_pet call it.
  'function private.valid_pet_name(text): EXECUTE',
  'function private.valid_preparation(uuid, jsonb): EXECUTE',
  'function private.valid_tournament_outcomes(text, text, text, text, jsonb): EXECUTE',
  'function public.advance_boundary(bigint, uuid): EXECUTE',
  // 2.0 payments (SQL36 section 2): the one settlement transition of every PayPal outcome (checkout, webhook and reconciler), backend only.
  'function public.apply_payment_outcome(jsonb): EXECUTE',
  // 2.0 payments (SQL36 section 1): the payment-checkout, payment-webhook and payment-reconcile Edge functions' order steps (attach the
  // PayPal order, start its capture once, read its facts, reserve one order per account and SKU), backend only.
  'function public.attach_payment_order(uuid, text, text): EXECUTE',
  'function public.begin_payment_capture(uuid, uuid): EXECUTE',
  // Patch 1.9 (M34): the command buy-back, backend only like sell_item.
  'function public.buy_back(uuid, uuid, jsonb): EXECUTE',
  'function public.buy_bag_slots(uuid, uuid, jsonb): EXECUTE',
  // 2.0.4 (SQL70): the commands buy-dye and use-dye, and the shop read with the weapon skins and dyes, backend only.
  'function public.buy_dye(uuid, uuid, jsonb): EXECUTE',
  'function public.buy_listing(uuid, uuid, jsonb): EXECUTE',
  'function public.buy_shop(uuid, uuid, jsonb): EXECUTE',
  'function public.cancel_build(uuid, uuid, jsonb): EXECUTE',
  'function public.cancel_listing(uuid, uuid, jsonb): EXECUTE',
  // Change look (M25): the free look change of the caller's own gladiator, backend only like set_tournament_opt_in.
  'function public.change_appearance(uuid, uuid, jsonb): EXECUTE',
  // Patch 2.0 (M39): the command claim-daily-reward, backend only like buy_back.
  'function public.claim_daily_reward(uuid, uuid, jsonb): EXECUTE',
  'function public.claim_friend_spars(integer): EXECUTE',
  // Patch 2.0.5 (SQL72, M63): a gift's claim, backend only like claim_welcome_gift.
  'function public.claim_gift(uuid, uuid, jsonb): EXECUTE',
  'function public.claim_jobs(uuid, text, integer): EXECUTE',
  // Patch 2.0.3 (SQL64, M56): the welcome gift's claim, backend only like claim_daily_reward.
  'function public.claim_welcome_gift(uuid, uuid, jsonb): EXECUTE',
  // 2.0 payments (SQL36 section 7): the payment Edge functions' verified rate budget and bounded reconciliation and retention.
  'function public.cleanup_payment_records(): EXECUTE',
  'function public.commit_expedition_plan(uuid, uuid, jsonb): EXECUTE',
  'function public.complete_friend_spar(uuid, uuid, jsonb): EXECUTE',
  'function public.complete_job(uuid, uuid, jsonb): EXECUTE',
  'function public.consume_command_rate(uuid, boolean): EXECUTE',
  // S-03 (2.0): the Game Info MCP credential's own rate budget, charged by the game-info Edge function.
  'function public.consume_mcp_rate(): EXECUTE',
  'function public.consume_read_rate(uuid): EXECUTE',
  'function public.consume_webhook_rate(boolean): EXECUTE',
  'function public.coordinate_work(): EXECUTE',
  'function public.create_gladiator(uuid, uuid, jsonb): EXECUTE',
  'function public.create_listing(uuid, uuid, jsonb): EXECUTE',
  'function public.crossovers_read(uuid, bigint, uuid, uuid): EXECUTE',
  'function public.deep_command(uuid, uuid, jsonb): EXECUTE',
  'function public.deep_read(uuid): EXECUTE',
  'function public.discard_item(uuid, uuid, jsonb): EXECUTE',
  // Patch 2.0 (M40): the command drink-stamina-potion, backend only like claim_daily_reward.
  'function public.drink_stamina_potion(uuid, uuid, jsonb): EXECUTE',
  'function public.dungeon_parties_read(uuid, uuid): EXECUTE',
  'function public.dungeon_party_command(uuid, uuid, jsonb): EXECUTE',
  // Launch feedback (M23): the whole day saved in one command, backend only like edit_schedule.
  'function public.edit_day_schedule(uuid, uuid, jsonb): EXECUTE',
  'function public.edit_game_info(uuid, boolean, jsonb): EXECUTE',
  'function public.edit_schedule(uuid, uuid, jsonb): EXECUTE',
  // 2.0.9 (SQL76, M66): the command escalate-feedback, backend only like send_feedback.
  'function public.escalate_feedback(uuid, uuid, jsonb): EXECUTE',
  'function public.expedition_settlement_input(uuid, uuid): EXECUTE',
  'function public.fail_job(uuid, uuid, text): EXECUTE',
  // 2.0.7 (SQL74 C): the command find-fox, backend only like claim_daily_reward.
  'function public.find_fox(uuid, uuid, jsonb): EXECUTE',
  // Patch 2.0 (M40): the command forge-upgrade, backend only like drink_stamina_potion.
  'function public.forge_upgrade(uuid, uuid, jsonb): EXECUTE',
  'function public.friend_spar_replay(uuid, uuid): EXECUTE',
  'function public.friends_command(uuid, uuid, jsonb): EXECUTE',
  'function public.friends_read(uuid, text, text, uuid): EXECUTE',
  // S-02 (2.0): the two history functions every reader calls (CLIENT_FUNCTIONS); the backend may call them too.
  'function public.gladiator_history_page(uuid, text, bigint, text): EXECUTE',
  'function public.gladiator_history_tally(uuid): EXECUTE',
  'function public.hard_mode_read(uuid): EXECUTE',
  'function public.homes_command(uuid, uuid, jsonb): EXECUTE',
  'function public.homes_read(uuid, text, text, uuid): EXECUTE',
  'function public.mark_payment_check_failed(uuid): EXECUTE',
  'function public.mark_payment_checked(uuid): EXECUTE',
  // Patch 2.0.3 (SQL62, M54): the owner Codes tab behind the game-info Edge function: a Game Info editor's list, make and cancel
  // (the allowlist is SQL's check); the MCP credential never.
  'function public.owner_codes(uuid, boolean, jsonb): EXECUTE',
  'function public.owner_notices(uuid, boolean, jsonb): EXECUTE',
  // 2.0.7 (SQL74 C): the reported pets behind the game-info Edge function: a Game Info editor's list, clear and keep; the MCP
  // credential never.
  'function public.owner_pets(uuid, boolean, jsonb): EXECUTE',
  'function public.payment_order_facts(uuid): EXECUTE',
  'function public.payment_orders_due(integer): EXECUTE',
  'function public.pve_roles_command(uuid, uuid, jsonb): EXECUTE',
  'function public.pve_roles_read(uuid): EXECUTE',
  'function public.queue_build(uuid, uuid, jsonb): EXECUTE',
  'function public.raid_run_read(uuid, uuid): EXECUTE',
  'function public.raids_command(uuid, uuid, jsonb): EXECUTE',
  'function public.raids_read(uuid): EXECUTE',
  // Game messages (M25): marking a message read, backend only and without a receipt. post_message, hide_message and
  // valid_message_body (the table's CHECK, run as the owner) are operator-only: no client role and not service_role.
  'function public.read_message(uuid, bigint): EXECUTE',
  'function public.redeem_coupon(uuid, uuid, jsonb): EXECUTE',
  'function public.refresh_projections(): EXECUTE',
  'function public.renew_job(uuid, uuid): EXECUTE',
  // 2.0.7 (SQL74 C): the command report-pet, backend only like send_feedback.
  'function public.report_pet(uuid, uuid, jsonb): EXECUTE',
  'function public.reserve_payment_order(uuid, text): EXECUTE',
  // Patch 1.9 (M34, M36): the feedback actions behind the game-info Edge function: an editor's (the allowlist is SQL's check) or the
  // MCP credential's (list, mark read, suggest; never answer). M36 replaced M34's (uuid, jsonb) with the caller kind, as edit_game_info.
  'function public.review_feedback(uuid, boolean, jsonb): EXECUTE',
  'function public.rotation_command(uuid, uuid, jsonb): EXECUTE',
  // Patch 2.0 (M40): the command salvage-item, backend only like drink_stamina_potion.
  'function public.salvage_item(uuid, uuid, jsonb): EXECUTE',
  'function public.schedule_rotations_read(uuid): EXECUTE',
  'function public.season_pass_command(uuid, uuid, jsonb): EXECUTE',
  'function public.season_pass_state(uuid): EXECUTE',
  // 2.0.9 (SQL76, M66): the invitations mark, backend only and without a receipt, like see_notifications.
  'function public.see_invitations(uuid, bigint): EXECUTE',
  // Notifications (M25): marking the player's own results seen, backend only and without a receipt, like read_message.
  'function public.see_notifications(uuid, bigint): EXECUTE',
  'function public.sell_item(uuid, uuid, jsonb): EXECUTE',
  // Patch 1.9 (M34): the command send-feedback, backend only.
  'function public.send_feedback(uuid, uuid, jsonb): EXECUTE',
  'function public.set_auto_stamina_potions(uuid, uuid, jsonb): EXECUTE',
  'function public.set_looks(uuid, uuid, jsonb): EXECUTE',
  // 2.0.7 (SQL74 A): the command set-pet, backend only like set_looks.
  'function public.set_pet(uuid, uuid, jsonb): EXECUTE',
  'function public.set_tournament_opt_in(uuid, uuid, jsonb): EXECUTE',
  'function public.settle_activity(uuid, uuid): EXECUTE',
  'function public.settle_expedition(uuid, uuid, jsonb): EXECUTE',
  'function public.supporter_shop_v2(uuid): EXECUTE',
  'function public.supporter_shop_v3(uuid): EXECUTE',
  // 2.0.7 (SQL74 B): the shop read for the 2.0.7 client (the cats, the owl and the coats), backend only like v3.
  'function public.supporter_shop_v4(uuid): EXECUTE',
  'function public.tournament_bout_input(uuid, uuid): EXECUTE',
  'function public.use_dye(uuid, uuid, jsonb): EXECUTE',
  // Titles (M28): the command wear-title, the caller's own gladiator wearing an earned title or none, backend only like change_appearance.
  'function public.wear_title(uuid, uuid, jsonb): EXECUTE',
  'relation private.activity_snapshots: DELETE,INSERT,SELECT,UPDATE',
  'relation private.arena_assignment_sides: DELETE,INSERT,SELECT',
  'relation private.arena_assignments: DELETE,INSERT,SELECT',
  'relation private.arena_ratings: INSERT,SELECT,UPDATE',
  'relation private.arena_results: DELETE,INSERT,SELECT',
  'relation private.bot_arena_history: INSERT,SELECT,UPDATE',
  'relation private.bot_slot_duty: INSERT,SELECT',
  'relation private.boundaries: DELETE,INSERT,SELECT,UPDATE',
  'relation private.boundary_members: DELETE,INSERT,SELECT,UPDATE',
  'relation private.boundary_work: DELETE,INSERT,SELECT,UPDATE',
  'relation private.command_attempts: DELETE,INSERT,SELECT',
  // The action cap (2.0, SQL34 A1, M40): each account's game day and how many receipted commands it used, upserted by
  // private.charge_command_day.
  'relation private.command_days: INSERT,SELECT,UPDATE',
  'relation private.coordinator: DELETE,INSERT,SELECT,UPDATE',
  'relation private.cosmetic_event_offers: SELECT',
  'relation private.cosmetic_events: SELECT',
  // 2.0 payments (SQL36 and SQL53): redeem_coupon updates the game-day failure counter or the coupon's use count and redemption.
  'relation private.coupon_failures: INSERT,SELECT,UPDATE',
  'relation private.coupon_redemptions: INSERT,SELECT',
  // SQL62 (M54): owner_codes makes codes through private.create_coupon, which inserts.
  'relation private.coupons: INSERT,SELECT,UPDATE',
  'relation private.deep_attempts: DELETE,INSERT,SELECT',
  'relation private.deep_bookings: DELETE,INSERT,SELECT',
  'relation private.dispatch_log: SELECT',
  'relation private.dungeon_parties: DELETE,INSERT,SELECT',
  'relation private.dungeon_party_members: DELETE,INSERT,SELECT',
  'relation private.dungeon_results: DELETE,INSERT,SELECT',
  'relation private.dungeon_run_members: DELETE,INSERT,SELECT',
  'relation private.dungeon_runs: DELETE,INSERT,SELECT',
  'relation private.event_title_days: INSERT,SELECT',
  'relation private.expedition_plans: DELETE,INSERT,SELECT',
  // 2.0.7 (SQL74 C): one fox find per gladiator and UTC day, inserted by find_fox and read back for its last prize.
  'relation private.fox_finds: INSERT,SELECT',
  // S-01 (2.0, M38): each account's free-change budget (game day and count), upserted by private.charge_free_change.
  'relation private.free_changes: INSERT,SELECT,UPDATE',
  'relation private.friend_blocks: DELETE,INSERT,SELECT',
  'relation private.friend_links: DELETE,INSERT,SELECT',
  'relation private.friend_spars: DELETE,INSERT,SELECT',
  // S-06 (2.0, M38): the Game Info audit trail, inserted by edit_game_info and review_feedback in the same transaction; the backend
  // never reads, changes or removes a row (guard_frozen refuses an update or a delete, even the owner's).
  'relation private.game_info_audit: INSERT',
  'relation private.game_info_drafts: SELECT,UPDATE',
  'relation private.game_info_editors: SELECT',
  'relation private.game_notices: INSERT,SELECT,UPDATE',
  'relation private.hard_mode_dungeon_claims: INSERT,SELECT',
  'relation private.hard_mode_unlocks: INSERT,SELECT',
  'relation private.home_invites: DELETE,INSERT,SELECT',
  'relation private.home_placements: DELETE,INSERT,SELECT',
  'relation private.home_settings: SELECT',
  'relation private.home_tiers: SELECT',
  'relation private.home_trophies: SELECT',
  'relation private.homes: INSERT,SELECT',
  'relation private.job_attempts: DELETE,INSERT,SELECT,UPDATE',
  'relation private.job_dependencies: DELETE,INSERT,SELECT',
  'relation private.jobs: DELETE,INSERT,SELECT,UPDATE',
  // 2.0 balance (SQL35 section 5, M41): a v3 season close's demotions and each gladiator's cap, demotion and promotion seasons
  // (written by private.close_season and private.boundary_recompute_leagues; nothing deletes them but a gladiator's removal).
  'relation private.league_demotions: INSERT,SELECT,UPDATE',
  'relation private.league_state: INSERT,SELECT,UPDATE',
  'relation private.market_listings: INSERT,SELECT,UPDATE',
  // S-03 (2.0, M38): the MCP credential's attempts of the last minute, written and pruned by public.consume_mcp_rate.
  'relation private.mcp_attempts: DELETE,INSERT,SELECT',
  'relation private.operations_events: SELECT',
  // Task 23.8 (M22): the owner's activity signal, written by consume_command_rate and read by boundary phase 3.
  'relation private.owner_signals: INSERT,SELECT,UPDATE',
  // 2.0 payments (SQL36 section 1): verified provider events (read, recorded, pruned), each order's PayPal record (its order and capture
  // ids, its stable request keys and approval link) and the refunds or reversals PayPal reported for a capture (recorded, never removed).
  'relation private.payment_events: DELETE,INSERT,SELECT',
  'relation private.payment_provider_orders: INSERT,SELECT,UPDATE',
  'relation private.payment_reversals: INSERT,SELECT',
  'relation private.pending_build_preparations: DELETE,INSERT,SELECT,UPDATE',
  // 2.0.7 (SQL74 C): the pet reports, inserted by report_pet and read and closed (the four columns above) by owner_pets.
  'relation private.pet_reports: INSERT,SELECT',
  'relation private.pioneer_launch: SELECT',
  'relation private.pve_role_presets: INSERT,SELECT,UPDATE',
  'relation private.pve_role_progress: INSERT,SELECT,UPDATE',
  'relation private.pve_role_selection: INSERT,SELECT,UPDATE',
  'relation private.raid_bookings: DELETE,INSERT,SELECT',
  'relation private.raid_quest_progress: DELETE,INSERT,SELECT',
  'relation private.raid_run_members: DELETE,INSERT,SELECT',
  'relation private.raid_runs: DELETE,INSERT,SELECT',
  'relation private.raid_slot_claims: DELETE,INSERT,SELECT',
  'relation private.raid_weeks: DELETE,INSERT,SELECT',
  'relation private.retention_state: SELECT',
  'relation private.rules_versions: SELECT',
  'relation private.schedule_day_overrides: DELETE,INSERT,SELECT,UPDATE',
  'relation private.schedule_rotations: INSERT,SELECT,UPDATE',
  'relation private.scheduler: SELECT',
  'relation private.season_awards: INSERT,SELECT',
  'relation private.season_epoch: SELECT',
  'relation private.season_pass_days: INSERT,SELECT',
  'relation private.season_pass_milestones: SELECT',
  'relation private.season_pass_reward_claims: INSERT,SELECT',
  'relation private.season_passes: SELECT',
  'relation private.settled_slots: DELETE,INSERT,SELECT,UPDATE',
  'relation private.signup_source_codes: SELECT',
  'relation private.signup_sources: INSERT',
  'relation private.social_send_limits: DELETE,INSERT,SELECT',
  'relation private.tournament_bouts: DELETE,INSERT,SELECT,UPDATE',
  'relation private.tournament_entries: DELETE,INSERT,SELECT',
  'relation private.tournament_results: DELETE,INSERT,SELECT',
  'relation private.tournaments: DELETE,INSERT,SELECT',
  'relation private.wallet_checkpoints: SELECT',
  'relation private.webhook_attempts: DELETE,INSERT,SELECT',
  'relation public.activities: DELETE,INSERT,SELECT,UPDATE',
  'relation public.activity_stages: DELETE,INSERT,SELECT',
  'relation public.arena_standing_reads: SELECT',
  'relation public.arena_standings: DELETE,INSERT,SELECT,UPDATE',
  'relation public.attribute_resets: SELECT,UPDATE',
  'relation public.builds: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  // Task 23.8 (M22): a character's rest at home, written by boundary phase 3 and consume_command_rate.
  'relation public.character_rests: INSERT,SELECT,UPDATE',
  // Patch 2.0 (M39): each gladiator's daily-reward streak, inserted by its first claim and updated by each later one (claim_daily_reward),
  // read by the claim and the owner read.
  'relation public.daily_rewards: INSERT,SELECT,UPDATE',
  'relation public.dungeon_fights: DELETE,INSERT,SELECT',
  // 2.0.4 (SQL70): an account's dye units (granted, then used or revoked in place: guard_dye_stock) and its used colors (inserted
  // by a first use, updated by a later use or a refund).
  'relation public.dye_colors: INSERT,SELECT,UPDATE',
  'relation public.dye_stock: INSERT,SELECT,UPDATE',
  // 2.0 payments (SQL36 section 1): the entitlement ledger, inserted by a grant and only ever revoked in place (guard_entitlement).
  'relation public.entitlements: INSERT,SELECT,UPDATE',
  // Patch 1.9 (M34): feedback is inserted by send_feedback and read by review_feedback (its updates are the column grants above).
  'relation public.feedback: INSERT,SELECT',
  // 2.0.9 (SQL76, M66): follow-ups, inserted by escalate_feedback and read by review_feedback (its updates are the column grants above).
  'relation public.feedback_follow_ups: INSERT,SELECT',
  'relation public.game_info_reads: SELECT,UPDATE',
  // Game messages (M25): the backend only reads them (the owner read's inbox, read_message); the operator writes as postgres.
  'relation public.game_messages: SELECT',
  // Patch 2.0.5 (SQL72, M63): the claims, inserted once each by claim_gift; the gifts, which the backend only reads (the operator
  // writes them as postgres).
  'relation public.gift_claims: INSERT,SELECT',
  'relation public.gifts: SELECT',
  // Patch 1.9 (M37): every gladiator's history and its counts, invoker views the backend may read like any reader.
  'relation public.gladiator_history_counts: SELECT',
  'relation public.gladiator_history_reads: SELECT',
  // Titles (M28): earned titles and the ownership history are only ever inserted (guard_frozen refuses update and delete);
  // the counters are upserted. The release back-fill's record (private.title_backfills) is the owner's only.
  'relation public.gladiator_titles: INSERT,SELECT',
  'relation public.gladiators: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  'relation public.item_firsts: INSERT,SELECT',
  'relation public.item_instances: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  // Task 16 fix round 1 (SQL35 section 7, M41): each owner's demotion notice, inserted once by a v3 close.
  'relation public.league_demotion_notices: INSERT,SELECT',
  // 2.0.9 (SQL76, M66): the seller's closed listings, inserted by private.record_market_close when the market command closes one;
  // never read, updated or deleted by the backend (the seller reads them; the listing purge's cascade removes them).
  'relation public.market_history: INSERT',
  // Patch 1.9 (M37): the offers with their sellers' class, league and level, an invoker view over market_offers and world_actors.
  'relation public.market_offer_reads: SELECT',
  'relation public.market_offers: DELETE,INSERT,SELECT',
  // Game messages (M25): each account's read marks, written by read_message and read by the owner read (owner_state).
  'relation public.message_reads: INSERT,SELECT',
  // Notifications (M25): each account's "seen up to" time, written by see_notifications (insert, then only moved on) and read by the owner read.
  'relation public.notification_marks: INSERT,SELECT,UPDATE',
  // Patch 1.9 (M34): a gear sale's snapshot, inserted by the sale, read by the owner read and buy_back, removed by the next sale of
  // a later game day.
  'relation public.npc_sales: DELETE,INSERT,SELECT',
  'relation public.operation_receipts: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  'relation public.owned_cosmetics: INSERT,SELECT',
  'relation public.owner_state: MAINTAIN,REFERENCES,SELECT,TRIGGER,TRUNCATE',
  // 2.0 payments (SQL36 section 1): the server-owned price list and the checkout switch and environment, read by the backend only
  // (the operator changes them); each order, inserted by its reservation and moved through its states.
  'relation public.paid_catalog: SELECT',
  // Patch numbers (M26): the backend only reads them (the revision view names latest_patch); private.record_patch is the operator's
  // only (no client role and not service_role), like post_message.
  'relation public.patch_features: SELECT',
  'relation public.patches: SELECT',
  'relation public.payment_orders: DELETE,INSERT,SELECT,UPDATE',
  'relation public.payment_settings: SELECT',
  'relation public.pending_build_items: DELETE,INSERT,SELECT,UPDATE',
  // 2.0.7 (SQL74 A): each pet's words and coat, one row per gladiator and pet, written (inserted, then updated in place) by set_pet.
  'relation public.pet_words: INSERT,SELECT,UPDATE',
  // Patch 2.0 (M40, SQL34 Task 9b): the health potions an activity set aside at its cutoff, written by the boundary, kept to what its
  // fights may drink when it starts and released by its settlement.
  'relation public.potion_set_asides: DELETE,INSERT,SELECT,UPDATE',
  'relation public.public_profile_reads: SELECT',
  'relation public.public_profiles: DELETE,INSERT,SELECT,UPDATE',
  'relation public.pve30_adjustments: SELECT',
  'relation public.recent_results: DELETE,INSERT,SELECT,UPDATE',
  'relation public.reservations: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  // Patch 1.9 (M37): a settled Arena bout's or expedition's details, inserted once by the settlement's trigger (guard_frozen refuses an
  // update; they go with their activity, on delete cascade, as the owner's cleanup deletes it).
  'relation public.result_details: INSERT,SELECT',
  'relation public.schedule_revisions: DELETE,INSERT,SELECT,UPDATE',
  'relation public.schedules: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  // Task 16 fix round 1 (SQL35 section 7, M41): a v3 close's demotion marks (public, as the archive), inserted once.
  'relation public.season_demotions: INSERT,SELECT',
  'relation public.season_standings: INSERT,SELECT',
  'relation public.seasons: INSERT,SELECT,UPDATE',
  // Patch 2.0 (M40): each gladiator's stamina potions of its game day, inserted by its first drink and updated by each later one
  // (drink_stamina_potion), read by the drink and the owner read.
  'relation public.stamina_potion_days: INSERT,SELECT,UPDATE',
  'relation public.title_counters: INSERT,SELECT,UPDATE',
  'relation public.tournament_bout_results: DELETE,INSERT,SELECT',
  'relation public.tournament_placements: DELETE,INSERT,SELECT',
  'relation public.tournament_views: DELETE,INSERT,SELECT',
  // 2.0.7 (SQL74 A): the pet each trip took, inserted once by private.record_trip_pet when private.boundary_start publishes the trip.
  'relation public.trip_pets: INSERT,SELECT',
  'relation public.visible_events: SELECT',
  'relation public.wallet_ledger: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  'relation public.wallets: DELETE,INSERT,MAINTAIN,SELECT,UPDATE',
  // Patch 2.0.3 (SQL64, M56): each gladiator's welcome gift, inserted once by its claim (claim_welcome_gift).
  'relation public.welcome_gifts: INSERT,SELECT',
  'relation public.world_actor_reads: SELECT',
  'relation public.world_actors: DELETE,INSERT,SELECT,UPDATE',
  'relation public.world_revision: SELECT',
  'relation public.world_revision_state: DELETE,INSERT,SELECT,UPDATE',
  'schema private: USAGE',
  'schema public: USAGE',
];

async function fighter() {
  const owner = await account();
  const created = await commands.createGladiator({ userId: owner.id }, creation('Matrix ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error('creation failed');
  return { owner, gid: created.value.gladiatorId };
}
/** Every base table's contents, hashed: proof that the refused requests changed nothing anywhere. */
async function contents() {
  const tables = await sql`select n.nspname||'.'||c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname in ('public','private') and c.relkind in ('r','p') order by 1`;
  const hashes: Record<string, string> = {};
  for (const { name } of tables) {
    const [{ hash }] = await sql.unsafe(`select md5(coalesce(string_agg(t::text, ',' order by t::text), '')) as hash from ${name} t`);
    hashes[name] = hash;
  }
  return hashes;
}

describe('release access matrix', () => {
  it('keeps the immutable v2 tournament calendar invoker-only and callable only by the backend', async () => {
    expect(await sql`select p.provolatile,p.prosecdef,p.proconfig from pg_proc p
      where p.oid='private.economy_tournament_slot(bigint)'::regprocedure`)
      .toEqual([{ provolatile: 'i', prosecdef: false, proconfig: ['search_path=""'] }]);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      expect((await sql`select has_function_privilege(${role},'private.economy_tournament_slot(bigint)','EXECUTE') as allowed`)[0].allowed)
        .toBe(role === 'service_role');
    }
    expect(await rolledBack(['set local role service_role'], tx => tx`select private.economy_tournament_slot(302) as eligible`))
      .toEqual([{ eligible: true }]);
    for (const role of ['anon', 'authenticated']) await expect(rolledBack([`set local role ${role}`],
      tx => tx`select private.economy_tournament_slot(302)`)).rejects.toThrow(/permission denied/);
  });
  it('keeps economy helpers backend-only and trigger functions uncallable by clients or service_role', async () => {
    const signatures = ['private.season_prizes(text,text)', 'private.mirror_rules_version()', 'private.publish_banner()'];
    for (const signature of signatures) {
      const [row] = await sql`select p.prosecdef as definer,p.proconfig as config,
        has_function_privilege('anon',p.oid,'EXECUTE') as anon,
        has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
        has_function_privilege('service_role',p.oid,'EXECUTE') as service
        from pg_proc p where p.oid=${signature}::regprocedure`;
      expect(row, signature).toEqual({ definer: false, config: ['search_path=""'], anon: false, authenticated: false,
        service: signature === signatures[0] });
    }
    for (const role of ['anon', 'authenticated', 'service_role']) {
      for (const [table, column] of [['world_revision_state', 'rules_version'], ['seasons', 'rules_version'], ['public_profiles', 'banner']]) {
        expect((await sql`select has_column_privilege(${role},${'public.' + table},${column},'SELECT') as allowed`)[0].allowed).toBe(true);
        if (role !== 'service_role') {
          for (const privilege of ['INSERT', 'UPDATE', 'REFERENCES']) {
            expect((await sql`select has_column_privilege(${role},${'public.' + table},${column},${privilege}) as allowed`)[0].allowed).toBe(false);
          }
        }
      }
    }
    expect(await sql`select relname,reloptions from pg_class where oid in ('public.world_revision'::regclass,'public.public_profile_reads'::regclass)
      order by relname`).toEqual([{ relname: 'public_profile_reads', reloptions: ['security_invoker=true'] },
      { relname: 'world_revision', reloptions: ['security_invoker=true'] }]);
  });

  it('grants visitors SELECT on the open projections only and nothing else on any relation', async () => {
    const rows = await audit();
    // anon's whole effective set outside policies, defaults (both checked below) and the platform's settings: the open
    // projections, the public tournament columns, EXECUTE on the two history functions (S-02) and USAGE on schema public. No
    // sequence, other function, role membership or private schema.
    expect(lines(rows.filter(r => r.grantee === 'anon' && !['policy', 'default', ...PLATFORM_SECTIONS].includes(r.section)))).toEqual([
      ...OPEN.filter(o => o !== 'tournament_views').map(o => `relation public.${o} anon SELECT`),
      ...PUBLIC_TOURNAMENT_COLUMNS.split(',').map(c => `column public.tournament_views.${c} anon SELECT`),
      ...CLIENT_FUNCTIONS.map(f => `function ${f} anon EXECUTE`),
      'schema public anon USAGE',
    ].sort());
    // PUBLIC reaches every role, so it holds nothing on any relation, column or sequence. Its one privilege outside functions
    // and defaults (checked below) is PostgreSQL's USAGE on schema public, which opens no object by itself.
    expect(lines(rows.filter(r => r.grantee === 'PUBLIC' && !['policy', 'default', 'function', ...PLATFORM_SECTIONS].includes(r.section))))
      .toEqual(['schema public PUBLIC USAGE']);
    // No client role may create schemas in the database (CONNECT and TEMPORARY are the platform's, exception E).
    expect(lines(rows.filter(r => r.section === 'database' && CLIENT_ROLES.includes(r.grantee) && r.privilege === 'CREATE'))).toEqual([]);

    // The audit sees every privilege kind, column grants, sequences and PUBLIC.
    const probe = await auditAfter('create table public.matrix_probe(id int)', 'create sequence public.matrix_probe_seq',
      'grant references, trigger, maintain on public.matrix_probe to anon', 'grant select (id) on public.matrix_probe to public',
      'grant usage on sequence public.matrix_probe_seq to anon');
    expect(lines(probe.filter(r => r.object.startsWith('public.matrix_probe') && ['anon', 'PUBLIC'].includes(r.grantee))))
      .toEqual(expect.arrayContaining(['column public.matrix_probe.id PUBLIC SELECT', 'column public.matrix_probe.id anon SELECT',
        'relation public.matrix_probe anon MAINTAIN', 'relation public.matrix_probe anon REFERENCES',
        'relation public.matrix_probe anon TRIGGER', 'sequence public.matrix_probe_seq anon USAGE']));
  });

  it('grants authenticated users no write on any table and execute only on the two history functions', async () => {
    const rows = await audit();
    const mine = rows.filter(r => r.grantee === 'authenticated');
    // Relations and columns: SELECT only, and only in public.
    expect(lines(mine.filter(r => ['relation', 'column'].includes(r.section) && r.privilege !== 'SELECT'))).toEqual([]);
    expect(lines(mine.filter(r => ['relation', 'column'].includes(r.section) && !r.object.startsWith('public.')))).toEqual([]);
    // No sequence or role membership; EXECUTE on the two history functions only (S-02); USAGE on schema public only (private is
    // not exposed).
    expect(lines(mine.filter(r => ['sequence', 'function', 'membership', 'schema'].includes(r.section))))
      .toEqual([...CLIENT_FUNCTIONS.map(f => `function ${f} authenticated EXECUTE`), 'schema public authenticated USAGE'].sort());
    // Every readable table is filtered by a SELECT policy for signed-in readers (row security is on everywhere: next case).
    const readable = new Set(mine.filter(r => ['relation', 'column'].includes(r.section)).map(r => relationOf(r.object)));
    for (const o of OPEN) expect(readable.has(`public.${o}`), o).toBe(true);
    const tables = new Set((await sql`select n.nspname||'.'||c.relname as name from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private') and c.relkind in ('r','p')`).map(r => r.name as string));
    const policed = new Set(rows.filter(r => r.section === 'policy' && r.privilege === 'SELECT' && ['authenticated', 'PUBLIC'].includes(r.grantee))
      .map(r => relationOf(r.object)));
    expect([...readable].filter(o => tables.has(o) && !policed.has(o))).toEqual([]);
    // No policy gives a client role any command but SELECT.
    expect(lines(rows.filter(r => r.section === 'policy' && CLIENT_ROLES.includes(r.grantee) && r.privilege !== 'SELECT'))).toEqual([]);
  });

  it('filters every signed-in read outside the open projections by auth.uid()', async () => {
    // Every permissive read policy for signed-in players on a table outside OPEN names the caller (auth.uid()); an open-read
    // policy there (`using (true)`) would let every account read another owner's rows.
    expect(await unfilteredOwnerPolicies(sql)).toEqual([]);
    // Proven by two rolled-back regressions: an owner filter opened in place, and a second permissive policy beside one.
    const before = (await audit()).filter(r => r.section === 'policy' && r.object === 'public.wallets.owner_read');
    const probe = await rolledBack(["alter policy owner_read on public.wallets using (true)",
      'create policy matrix_probe_read on public.builds for select to authenticated using (true)'],
    async tx => ({ gaps: await unfilteredOwnerPolicies(tx), audit: toRows(await tx.unsafe(AUDIT)) }));
    expect(probe.gaps).toEqual(['public.builds.matrix_probe_read', 'public.wallets.owner_read']);
    // The audit's policy rows carry the body's hash, so the hosted comparison sees a changed body too.
    const after = probe.audit.filter(r => r.section === 'policy' && r.object === 'public.wallets.owner_read');
    expect(after.map(r => r.grantee)).toEqual(before.map(r => r.grantee));
    expect(after.map(r => r.detail)).not.toEqual(before.map(r => r.detail));
    expect(before.map(r => r.detail.split(' ')[0])).toEqual(['permissive']);
    expect(lines(probe.audit.filter(r => r.object === 'public.builds.matrix_probe_read')))
      .toEqual([expect.stringMatching(/^policy public\.builds\.matrix_probe_read authenticated SELECT permissive md5:[0-9a-f]{32}$/)]);
  });

  it('enables RLS on every public table and security_invoker on every view', async () => {
    const rows = await audit();
    expect(lines(rows.filter(r => ['rls-disabled', 'not-security-invoker', 'materialized-view'].includes(r.section)))).toEqual([]);
    // The audit reports a table without row security in either schema, a view without security_invoker and a materialized view.
    const probe = await auditAfter('create table public.matrix_probe(id int)', 'create table private.matrix_probe(id int)',
      'create view public.matrix_probe_view as select 1 as id', 'create materialized view public.matrix_probe_mv as select 1 as id');
    expect(lines(probe.filter(r => ['rls-disabled', 'not-security-invoker', 'materialized-view'].includes(r.section)))).toEqual([
      'materialized-view public.matrix_probe_mv no row security', 'not-security-invoker public.matrix_probe_view no options',
      'rls-disabled private.matrix_probe row security off', 'rls-disabled public.matrix_probe row security off']);
  });

  it('keeps the economy activation and audit owner-only, including backend and inherited grants', async () => {
    expect(await sql`select to_regclass(${ECONOMY_OWNER_ONLY.relation}) is not null as relation,
      to_regprocedure(${ECONOMY_OWNER_ONLY.function}) is not null as function`).toEqual([{ relation: true, function: true }]);
    const isEconomy = (row: Row) => row.object === ECONOMY_OWNER_ONLY.function
      || row.object === ECONOMY_OWNER_ONLY.relation || row.object.startsWith(ECONOMY_OWNER_ONLY.relation + '.');
    expect((await audit()).filter(isEconomy)).toEqual([]);
    // A future accidental grant must be visible in the same exported audit, rather than omitted from a hand-list.
    const probe = await auditAfter('grant select on private.economy_switches to service_role',
      'grant execute on function private.switch_to_economy_v2() to public');
    expect(lines(probe.filter(isEconomy))).toEqual([
      'function private.switch_to_economy_v2() PUBLIC EXECUTE',
      'function private.switch_to_economy_v2() anon EXECUTE',
      'function private.switch_to_economy_v2() authenticated EXECUTE',
      'function private.switch_to_economy_v2() service_role EXECUTE',
      'relation private.economy_switches service_role SELECT',
    ].sort());
  });

  it('keeps the rules switch and its record owner-only, including backend and inherited grants (2.0, M41)', async () => {
    const RULES_OWNER_ONLY = { relation: 'private.rules_switches', function: 'private.switch_to_rules_v3()' };
    expect(await sql`select to_regclass(${RULES_OWNER_ONLY.relation}) is not null as relation,
      to_regprocedure(${RULES_OWNER_ONLY.function}) is not null as function`).toEqual([{ relation: true, function: true }]);
    const isRulesSwitch = (row: Row) => row.object === RULES_OWNER_ONLY.function
      || row.object === RULES_OWNER_ONLY.relation || row.object.startsWith(RULES_OWNER_ONLY.relation + '.');
    expect((await audit()).filter(isRulesSwitch)).toEqual([]);
    expect(await sql`select c.relrowsecurity as rls,(select count(*)::int from pg_policy p where p.polrelid=c.oid) as policies
      from pg_class c where c.oid=${RULES_OWNER_ONLY.relation}::regclass`).toEqual([{ rls: true, policies: 0 }]);
    expect(await sql`select p.prosecdef as definer,p.proconfig as config from pg_proc p where p.oid=${RULES_OWNER_ONLY.function}::regprocedure`)
      .toEqual([{ definer: false, config: ['search_path=""'] }]);
    // A future accidental grant must be visible in the same exported audit.
    const probe = await auditAfter('grant select on private.rules_switches to service_role',
      'grant execute on function private.switch_to_rules_v3() to public');
    expect(lines(probe.filter(isRulesSwitch))).toEqual([
      'function private.switch_to_rules_v3() PUBLIC EXECUTE',
      'function private.switch_to_rules_v3() anon EXECUTE',
      'function private.switch_to_rules_v3() authenticated EXECUTE',
      'function private.switch_to_rules_v3() service_role EXECUTE',
      'relation private.rules_switches service_role SELECT',
    ].sort());
  });

  it('keeps release grants, the cohort report and pruning owner-only and attribution write-only for the backend', async () => {
    const routines = [
      ['private.grant_pioneer(bigint)', false],
      ['private.pioneer_launched()', true],
      ['private.signup_source_report(date)', false],
      ['private.purge_signup_sources(integer)', false],
    ] as const;
    for (const [signature, service] of routines) {
      expect(await sql`select p.prosecdef as definer,p.proconfig as config,
        has_function_privilege('anon',p.oid,'execute') as anon,
        has_function_privilege('authenticated',p.oid,'execute') as authenticated,
        has_function_privilege('service_role',p.oid,'execute') as service
        from pg_proc p where p.oid=to_regprocedure(${signature})`, signature)
        .toEqual([{ definer: false, config: ['search_path=""'], anon: false, authenticated: false, service }]);
    }
    const tables = ['private.pioneer_launch', 'private.signup_source_codes', 'private.signup_sources'];
    const rows = (await audit()).filter(row => tables.includes(relationOf(row.object)));
    expect(lines(rows.filter(row => row.section === 'relation'))).toEqual([
      'relation private.pioneer_launch service_role SELECT',
      'relation private.signup_source_codes service_role SELECT',
      'relation private.signup_sources service_role INSERT',
    ]);
    expect(rows.filter(row => ['rls-disabled', 'column'].includes(row.section))).toEqual([]);
    expect(rows.filter(row => row.section === 'policy').map(({ object, grantee, privilege }) => ({
      table: relationOf(object), grantee, privilege,
    }))).toEqual([
      { table: 'private.pioneer_launch', grantee: 'service_role', privilege: 'SELECT' },
      { table: 'private.signup_source_codes', grantee: 'service_role', privilege: 'SELECT' },
      { table: 'private.signup_sources', grantee: 'service_role', privilege: 'INSERT' },
    ]);
  });

  it('keeps the title tables owner-read, the title helpers backend-only and the back-fill record owner-only (M28)', async () => {
    const rows = await audit();
    // Each title table: row security on (the RLS case above), read by a signed-in player through its owner_read policy only,
    // nothing for visitors or PUBLIC; the backend's privileges are pinned in SERVICE_ROLE.
    for (const table of TITLE_TABLES) {
      expect(OPEN, table).not.toContain(table);
      expect(lines(rows.filter(r => relationOf(r.object) === `public.${table}` && r.grantee !== 'service_role'))
        .map(l => l.replace(/ md5:[0-9a-f]{32}$/, '')), table).toEqual([
        `policy public.${table}.owner_read authenticated SELECT permissive`, `relation public.${table} authenticated SELECT`]);
      const [{ policy }] = await sql`select pg_get_expr(p.polqual, p.polrelid) as policy from pg_policy p
        where p.polrelid=${'public.' + table}::regclass and p.polname='owner_read'`;
      expect(policy, table).toContain('auth.uid()');
    }
    // The helpers: invoker, search_path pinned, EXECUTE for the backend only; the trigger functions: EXECUTE for nobody.
    for (const signature of [...TITLE_FUNCTIONS, ...TITLE_TRIGGER_FUNCTIONS]) {
      const [row] = await sql`select p.prosecdef as definer,p.proconfig as config,
        has_function_privilege('anon',p.oid,'EXECUTE') as anon,
        has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated,
        has_function_privilege('service_role',p.oid,'EXECUTE') as service
        from pg_proc p where p.oid=${signature}::regprocedure`;
      expect(row, signature).toEqual({ definer: false, config: ['search_path=""'], anon: false, authenticated: false,
        service: (TITLE_FUNCTIONS as readonly string[]).includes(signature) });
    }
    // The back-fill (Task 5) and its record: present, row security on, an invoker function with a pinned path, and no API role
    // (service_role included) holds anything on either: only the owner runs it, inside M28.
    expect(await sql`select to_regclass(${TITLES_OWNER_ONLY.relation}) is not null as relation,
      to_regprocedure(${TITLES_OWNER_ONLY.function}) is not null as function`).toEqual([{ relation: true, function: true }]);
    const isBackfill = (row: Row) => row.object === TITLES_OWNER_ONLY.function || row.object === TITLES_OWNER_ONLY.relation
      || row.object.startsWith(TITLES_OWNER_ONLY.relation + '.');
    expect(await sql`select c.relrowsecurity as rls from pg_class c where c.oid=${TITLES_OWNER_ONLY.relation}::regclass`)
      .toEqual([{ rls: true }]);
    expect(await sql`select p.prosecdef as definer, p.proconfig as config,
      has_function_privilege('service_role',p.oid,'EXECUTE') as service from pg_proc p where p.oid=${TITLES_OWNER_ONLY.function}::regprocedure`)
      .toEqual([{ definer: false, config: ['search_path=""'], service: false }]);
    expect(rows.filter(isBackfill)).toEqual([]);
    // A future accidental grant would show in the same exported audit.
    const probe = await auditAfter(`grant select on ${TITLES_OWNER_ONLY.relation} to service_role`,
      `grant execute on function ${TITLES_OWNER_ONLY.function} to public`);
    expect(lines(probe.filter(isBackfill))).toEqual([
      `function ${TITLES_OWNER_ONLY.function} PUBLIC EXECUTE`,
      `function ${TITLES_OWNER_ONLY.function} anon EXECUTE`,
      `function ${TITLES_OWNER_ONLY.function} authenticated EXECUTE`,
      `function ${TITLES_OWNER_ONLY.function} service_role EXECUTE`,
      `relation ${TITLES_OWNER_ONLY.relation} service_role SELECT`,
    ].sort());
  });

  it("keeps the hand-given titles' give_title owner-only, including backend and inherited grants (M29)", async () => {
    // Present, an invoker function with a pinned path, and no API role (service_role included) may run it: only the owner gives a title.
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
      where p.oid=to_regprocedure(${AWARDS_OWNER_ONLY.function})`).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
    const isGive = (row: Row) => row.object === AWARDS_OWNER_ONLY.function;
    expect((await audit()).filter(isGive)).toEqual([]);
    // A future accidental grant would show in the same exported audit.
    const probe = await auditAfter(`grant execute on function ${AWARDS_OWNER_ONLY.function} to public`,
      `grant execute on function ${AWARDS_OWNER_ONLY.function} to service_role`);
    expect(lines(probe.filter(isGive))).toEqual([`function ${AWARDS_OWNER_ONLY.function} PUBLIC EXECUTE`,
      `function ${AWARDS_OWNER_ONLY.function} anon EXECUTE`, `function ${AWARDS_OWNER_ONLY.function} authenticated EXECUTE`,
      `function ${AWARDS_OWNER_ONLY.function} service_role EXECUTE`].sort());
  });

  it("keeps feedback and NPC sales owner-read, a team reply its recipient's, and the backend's message inserts guarded (M34, M35)", async () => {
    const rows = await audit();
    const clients = (relation: string) => lines(rows.filter(r => relationOf(r.object) === relation && r.grantee !== 'service_role'))
      .map(l => l.replace(/ md5:[0-9a-f]{32}$/, ''));
    // Feedback: a signed-in player reads six columns of its own rows (never the account, gladiator, details or answer); visitors nothing.
    expect(clients('public.feedback')).toEqual([...['answered_at_ms', 'category', 'created_at_ms', 'id', 'status', 'text']
      .map(c => `column public.feedback.${c} authenticated SELECT`), 'policy public.feedback.owner_read authenticated SELECT permissive']);
    // The sale snapshots: the owner's gladiator's rows, through the owner_read recipe.
    expect(clients('public.npc_sales')).toEqual(['policy public.npc_sales.owner_read authenticated SELECT permissive',
      'relation public.npc_sales authenticated SELECT']);
    // Messages stay open to visitors and players (OPEN), its policy now filtering a team reply to its recipient.
    expect(clients('public.game_messages')).toEqual(['policy public.game_messages.player_read anon SELECT permissive',
      'policy public.game_messages.player_read authenticated SELECT permissive', 'relation public.game_messages anon SELECT',
      'relation public.game_messages authenticated SELECT']);
    const policies = await sql`select c.relname as relation, p.polname as policy, pg_get_expr(p.polqual, p.polrelid) as qual from pg_policy p
      join pg_class c on c.oid=p.polrelid where c.oid in ('public.feedback'::regclass, 'public.npc_sales'::regclass, 'public.game_messages'::regclass) order by 1`;
    expect(policies.map(p => [p.relation, p.policy])).toEqual([['feedback', 'owner_read'], ['game_messages', 'player_read'], ['npc_sales', 'owner_read']]);
    for (const p of policies) expect(p.qual, p.relation).toContain('auth.uid()');
    expect(policies.find(p => p.relation === 'game_messages')!.qual).toMatch(/recipient_id IS NULL\) OR \(recipient_id = \( SELECT auth\.uid\(\)/);
    // Their identity sequences are the owner's alone.
    expect(lines(rows.filter(r => r.section === 'sequence' && /^public\.(feedback|npc_sales)_id_seq$/.test(r.object)))).toEqual([]);
    // M35: the backend's column INSERT on game_messages is for a current team reply only. The guard is an invoker trigger function
    // with an empty search path that no API role may call (service_role included), run before every insert into the table.
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
      where p.oid=to_regprocedure('private.guard_team_reply()')`).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
    expect(rows.filter(r => r.object === 'private.guard_team_reply()')).toEqual([]);
    expect(await sql`select t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      where t.tgrelid='public.game_messages'::regclass and not t.tgisinternal and t.tgname='guard_team_reply'`).toEqual([{ tgname: 'guard_team_reply',
      enabled: 'O', definition: 'CREATE TRIGGER guard_team_reply BEFORE INSERT ON public.game_messages FOR EACH ROW EXECUTE FUNCTION private.guard_team_reply()' }]);
  });

  it('keeps follow-ups and the market history owner-read, a seller never reading a buyer, and their writes backend-only (2.0.9, SQL76)', async () => {
    const rows = await audit();
    const clients = (relation: string) => lines(rows.filter(r => relationOf(r.object) === relation && r.grantee !== 'service_role'))
      .map(l => l.replace(/ md5:[0-9a-f]{32}$/, ''));
    // A player reads six columns of their own follow-ups (never the account, the answer or who wrote it) and seven of their own closed
    // listings (never the account or the gladiator; no buyer is stored); visitors nothing.
    expect(clients('public.feedback_follow_ups')).toEqual([...['answered_at_ms', 'created_at_ms', 'feedback_id', 'id', 'n', 'text']
      .map(c => `column public.feedback_follow_ups.${c} authenticated SELECT`), 'policy public.feedback_follow_ups.owner_read authenticated SELECT permissive']);
    expect(clients('public.market_history')).toEqual([...['closed_at_ms', 'item', 'listed_at_ms', 'listing_id', 'price', 'received', 'status']
      .map(c => `column public.market_history.${c} authenticated SELECT`), 'policy public.market_history.owner_read authenticated SELECT permissive']);
    const policies = await sql`select c.relname as relation, p.polname as policy, p.polcmd as command, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as qual, c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid
      where c.oid in ('public.feedback_follow_ups'::regclass, 'public.market_history'::regclass) order by 1`;
    expect(policies.map(p => [p.relation, p.policy, p.command, p.roles, p.rls])).toEqual([
      ['feedback_follow_ups', 'owner_read', 'r', ['authenticated'], true], ['market_history', 'owner_read', 'r', ['authenticated'], true]]);
    expect(policies[0].qual).toBe('(owner_id = ( SELECT auth.uid() AS uid))');
    // R5: the 90-day window on the database clock, as public.market_offers reads its expiry.
    expect(policies[1].qual).toBe('((owner_id = ( SELECT auth.uid() AS uid)) AND (closed_at_ms > ((floor((EXTRACT(epoch FROM clock_timestamp()) * '
      + '(1000)::numeric)))::bigint - \'7776000000\'::bigint)))');
    // No buyer column, and the identity sequence is the owner's alone.
    expect((await sql`select array_agg(column_name::text order by ordinal_position) as columns from information_schema.columns
      where table_schema='public' and table_name='market_history'`)[0].columns).toEqual(['listing_id', 'owner_id', 'seller_gladiator_id', 'item',
      'price', 'received', 'status', 'listed_at_ms', 'closed_at_ms']);
    expect(lines(rows.filter(r => r.section === 'sequence' && r.object === 'public.feedback_follow_ups_id_seq'))).toEqual([]);
    // The commands and the fee: invoker, an empty search path, the backend alone. The close trigger's function: the owner's alone.
    for (const [fn, volatility] of [['public.escalate_feedback(uuid,uuid,jsonb)', 'v'], ['public.see_invitations(uuid,bigint)', 'v'],
      ['private.market_fee(bigint)', 'i']] as const) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
    }
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
      where p.oid=to_regprocedure('private.record_market_close()')`).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
    expect(rows.filter(r => r.section === 'function' && r.object === 'private.record_market_close()')).toEqual([]);
    expect(await sql`select t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      where t.tgrelid='private.market_listings'::regclass and not t.tgisinternal and t.tgname='record_market_close'`).toEqual([{
      tgname: 'record_market_close', enabled: 'O', definition: 'CREATE TRIGGER record_market_close AFTER UPDATE ON private.market_listings FOR EACH ROW '
        + 'WHEN (((old.status = \'open\'::text) AND (new.status <> \'open\'::text))) EXECUTE FUNCTION private.record_market_close()' }]);
  });

  it('keeps a suggested answer and who answered the backend\'s, with one feedback entry point (M36)', async () => {
    const rows = await audit();
    // No client role reads or writes the three new columns (the player's six readable columns are pinned above); the backend
    // updates them (its table-wide SELECT covers reading them).
    const M36_COLUMNS = ['answered_via', 'suggested_answer', 'suggested_at_ms'];
    expect(lines(rows.filter(r => M36_COLUMNS.some(c => r.object === `public.feedback.${c}`)))).toEqual(M36_COLUMNS
      .map(c => `column public.feedback.${c} service_role UPDATE`));
    for (const role of ['anon', 'authenticated']) {
      for (const column of M36_COLUMNS) {
        expect((await sql`select has_column_privilege(${role}::name, 'public.feedback', ${column}::text, 'SELECT') as ok`)[0].ok, `${role} ${column}`).toBe(false);
      }
    }
    // One review_feedback, the caller kind its second argument (as edit_game_info): the backend's alone, invoker, empty search path.
    expect(await sql`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
      where p.proname='review_feedback'`).toEqual([{ fn: 'review_feedback(uuid,boolean,jsonb)', definer: false, config: ['search_path=""'],
      acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
  });

  it('opens the history and the seller band to every reader, read-only, with the details written only by the settlement trigger (M37)', async () => {
    const rows = await audit();
    const M37 = ['public.gladiator_history_counts', 'public.gladiator_history_reads', 'public.market_offer_reads', 'public.result_details'];
    const HISTORY_VIEWS = ['public.gladiator_history_counts', 'public.gladiator_history_reads'];
    // Visitors and players SELECT the seller band and the details and nothing else; the backend reads all four and inserts details;
    // PUBLIC holds nothing. S-02 (2.0): the two history views keep the backend's SELECT only; clients call CLIENT_FUNCTIONS instead.
    expect(lines(rows.filter(r => ['relation', 'column'].includes(r.section) && M37.includes(relationOf(r.object))))).toEqual([
      ...M37.filter(o => !HISTORY_VIEWS.includes(o)).flatMap(o => [`relation ${o} anon SELECT`, `relation ${o} authenticated SELECT`]),
      ...M37.filter(o => o !== 'public.result_details').map(o => `relation ${o} service_role SELECT`),
      'relation public.result_details service_role INSERT', 'relation public.result_details service_role SELECT'].sort());
    // The details' one read policy: due like the public result, for visitors and players.
    expect(lines(rows.filter(r => r.section === 'policy' && r.object.startsWith('public.result_details.'))).map(l => l.split(' md5:')[0]))
      .toEqual(['policy public.result_details.player_read anon SELECT permissive', 'policy public.result_details.player_read authenticated SELECT permissive']);
    // The three views run with the reader's own privileges and row security.
    expect(await sql`select c.relname, c.reloptions from pg_class c where c.oid in ('public.gladiator_history_counts'::regclass,
      'public.gladiator_history_reads'::regclass, 'public.market_offer_reads'::regclass) order by 1`).toEqual(['gladiator_history_counts',
      'gladiator_history_reads', 'market_offer_reads'].map(relname => ({ relname, reloptions: ['security_invoker=true'] })));
    // The trigger function that writes the details: invoker, empty search path, callable by no API role (service_role included).
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, has_function_privilege('anon',p.oid,'EXECUTE') as anon,
      has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated, has_function_privilege('service_role',p.oid,'EXECUTE') as service
      from pg_proc p where p.oid='private.result_details_on_activity()'::regprocedure`)
      .toEqual([{ definer: false, config: ['search_path=""'], anon: false, authenticated: false, service: false }]);
    expect(await sql`select tgname, tgenabled as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      where t.tgrelid in ('public.activities'::regclass, 'public.result_details'::regclass) and tgname in ('result_details_on_activity','guard_frozen') order by 1`).toEqual([
      { tgname: 'guard_frozen', enabled: 'O', definition: 'CREATE TRIGGER guard_frozen BEFORE UPDATE ON public.result_details FOR EACH ROW EXECUTE FUNCTION private.guard_frozen()' },
      { tgname: 'result_details_on_activity', enabled: 'O',
        definition: 'CREATE TRIGGER result_details_on_activity AFTER INSERT OR UPDATE OF status ON public.activities FOR EACH ROW EXECUTE FUNCTION private.result_details_on_activity()' }]);
  });

  it('keeps the Game Info audit trail the backend\'s to insert only, through one insert policy (S-06)', async () => {
    const rows = await audit();
    // Every audit row about the table, its columns and its identity sequence: the backend's INSERT and its policy, nothing else.
    expect(lines(rows.filter(r => r.object.startsWith('private.game_info_audit'))).map(l => l.split(' md5:')[0])).toEqual([
      'policy private.game_info_audit.backend_insert service_role INSERT permissive', 'relation private.game_info_audit service_role INSERT']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as using, pg_get_expr(p.polwithcheck, p.polrelid) as check, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='private.game_info_audit'::regclass`).toEqual([{ name: 'backend_insert',
      command: 'a', permissive: true, roles: ['service_role'], using: null, check: 'true', rls: true }]);
    // Its two writers keep their M32 and M37 access: invoker, empty search path, the backend's alone.
    expect(await sql`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
      where p.proname in ('edit_game_info', 'review_feedback') order by 1`).toEqual(['edit_game_info(uuid,boolean,jsonb)',
      'review_feedback(uuid,boolean,jsonb)'].map(fn => ({ fn, definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}' })));
  });

  it('keeps the daily reward owner-read and its claim backend-only (M39)', async () => {
    const rows = await audit();
    // A signed-in player reads its own gladiator's streak row through the owner_read recipe; visitors and PUBLIC nothing, and no
    // client role writes it (the backend's INSERT, SELECT and UPDATE are pinned in SERVICE_ROLE).
    expect(lines(rows.filter(r => relationOf(r.object) === 'public.daily_rewards' && r.grantee !== 'service_role')).map(l => l.replace(/ md5:[0-9a-f]{32}$/, '')))
      .toEqual(['policy public.daily_rewards.owner_read authenticated SELECT permissive', 'relation public.daily_rewards authenticated SELECT']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='public.daily_rewards'::regclass`).toEqual([{ name: 'owner_read',
      command: 'r', permissive: true, roles: ['authenticated'], using: expect.stringContaining('auth.uid()'), rls: true }]);
    // The claim: an invoker function with an empty search path, executable by the backend alone (no client role, no PUBLIC).
    expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
      from pg_proc p where p.oid=to_regprocedure('public.claim_daily_reward(uuid,uuid,jsonb)')`).toEqual([{ definer: false, volatility: 'v',
      config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    expect(lines(rows.filter(r => r.object === 'public.claim_daily_reward(uuid, uuid, jsonb)'))).toEqual(['function public.claim_daily_reward(uuid, uuid, jsonb) service_role EXECUTE']);
  });

  it('keeps the welcome gift owner-read, its state view signed-in only and its claim backend-only (M56)', async () => {
    const rows = await audit();
    expect(lines(rows.filter(r => relationOf(r.object) === 'public.welcome_gifts' && r.grantee !== 'service_role')).map(l => l.replace(/ md5:[0-9a-f]{32}$/, '')))
      .toEqual(['policy public.welcome_gifts.owner_read authenticated SELECT permissive', 'relation public.welcome_gifts authenticated SELECT']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='public.welcome_gifts'::regclass`).toEqual([{ name: 'owner_read',
      command: 'r', permissive: true, roles: ['authenticated'], using: expect.stringContaining('auth.uid()'), rls: true }]);
    // The state view: invoker, filtered by auth.uid(), readable by a signed-in player only.
    expect(await sql`select c.reloptions as options, has_table_privilege('anon', c.oid, 'SELECT') as anon,
      has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated, pg_get_viewdef(c.oid) like '%auth.uid()%' as filtered
      from pg_class c where c.oid='public.welcome_gift_state'::regclass`).toEqual([{ options: ['security_invoker=true'], anon: false,
      authenticated: true, filtered: true }]);
    expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
      from pg_proc p where p.oid=to_regprocedure('public.claim_welcome_gift(uuid,uuid,jsonb)')`).toEqual([{ definer: false, volatility: 'v',
      config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    expect(lines(rows.filter(r => r.object === 'public.claim_welcome_gift(uuid, uuid, jsonb)'))).toEqual(['function public.claim_welcome_gift(uuid, uuid, jsonb) service_role EXECUTE']);
  });

  it('keeps the gifts and their claims signed-in-read by auth.uid(), the open gifts view signed-in only and the claim backend-only (M63)', async () => {
    const rows = await audit();
    const clients = (relation: string) => lines(rows.filter(r => relationOf(r.object) === relation && r.grantee !== 'service_role'))
      .map(l => l.replace(/ md5:[0-9a-f]{32}$/, ''));
    // A gift: a signed-in player reads, through player_read, only the gifts open now for its own gladiator and not yet claimed (what
    // public.open_gifts lists: the invoker view reads the table as the player); visitors and PUBLIC nothing; no client role writes.
    expect(clients('public.gifts')).toEqual(['policy public.gifts.player_read authenticated SELECT permissive', 'relation public.gifts authenticated SELECT']);
    // A claim: its gladiator's owner reads it, through the owner_read recipe.
    expect(clients('public.gift_claims')).toEqual(['policy public.gift_claims.owner_read authenticated SELECT permissive',
      'relation public.gift_claims authenticated SELECT']);
    expect((await sql`select c.relname as name, p.polname as policy, p.polcmd as command, p.polpermissive as permissive,
      p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) like '%auth.uid()%' as filtered, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid in ('public.gifts'::regclass,'public.gift_claims'::regclass) order by 1`)
      .map(r => ({ ...r }))).toEqual([
      { name: 'gift_claims', policy: 'owner_read', command: 'r', permissive: true, roles: ['authenticated'], filtered: true, rls: true },
      { name: 'gifts', policy: 'player_read', command: 'r', permissive: true, roles: ['authenticated'], filtered: true, rls: true }]);
    // The open gifts: invoker, filtered by auth.uid(), readable by a signed-in player only (not even the backend).
    expect(await sql`select c.reloptions as options, has_table_privilege('anon', c.oid, 'SELECT') as anon,
      has_table_privilege('authenticated', c.oid, 'SELECT') as authenticated, has_table_privilege('service_role', c.oid, 'SELECT') as backend,
      pg_get_viewdef(c.oid) like '%auth.uid()%' as filtered from pg_class c where c.oid='public.open_gifts'::regclass`)
      .toEqual([{ options: ['security_invoker=true'], anon: false, authenticated: true, backend: false, filtered: true }]);
    expect(clients('public.open_gifts')).toEqual(['relation public.open_gifts authenticated SELECT']);
    // The claim: an invoker function with an empty search path, executable by the backend alone (no client role, no PUBLIC).
    expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
      from pg_proc p where p.oid=to_regprocedure('public.claim_gift(uuid,uuid,jsonb)')`).toEqual([{ definer: false, volatility: 'v',
      config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    expect(lines(rows.filter(r => r.object === 'public.claim_gift(uuid, uuid, jsonb)'))).toEqual(['function public.claim_gift(uuid, uuid, jsonb) service_role EXECUTE']);
  });

  it('keeps the league demotion records backend-only (2.0 balance, M41)', async () => {
    const rows = await audit();
    // Each table: row security on, one backend_only policy, the backend's INSERT, SELECT and UPDATE (no DELETE: only a gladiator's
    // removal cascades); no client role and no PUBLIC hold anything on them or on the two new functions.
    for (const table of ['private.league_demotions', 'private.league_state']) {
      expect(lines(rows.filter(r => relationOf(r.object) === table)).map(l => l.split(' md5:')[0])).toEqual([`policy ${table}.backend_only service_role ALL permissive`,
        `relation ${table} service_role INSERT`, `relation ${table} service_role SELECT`, `relation ${table} service_role UPDATE`]);
      expect(await sql`select p.polname as name, p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using,
        pg_get_expr(p.polwithcheck, p.polrelid) as check, c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid
        where p.polrelid=${table}::regclass`, table).toEqual([{ name: 'backend_only', roles: ['service_role'], using: 'true', check: 'true', rls: true }]);
    }
    for (const fn of ['private.guard_league_demotion()', 'private.index_league_v3(bigint,bigint,numeric)']) {
      expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
    }
  });

  it('keeps the action budget backend-only, charged by one receipt trigger (M40)', async () => {
    const rows = await audit();
    const FUNCTIONS = ['private.cap_receipted_commands()', 'private.charge_command_day(uuid)', 'private.receipted_command_kinds()'];
    // The budget table: the backend's INSERT, SELECT and UPDATE through one backend_only policy; no client role and no PUBLIC hold
    // anything on it or on its three functions (EXECUTE for the backend only).
    expect(lines(rows.filter(r => r.object.startsWith('private.command_days') || FUNCTIONS.includes(r.object))).map(l => l.split(' md5:')[0])).toEqual([
      ...FUNCTIONS.map(fn => `function ${fn} service_role EXECUTE`), 'policy private.command_days.backend_only service_role ALL permissive',
      'relation private.command_days service_role INSERT', 'relation private.command_days service_role SELECT', 'relation private.command_days service_role UPDATE']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as using, pg_get_expr(p.polwithcheck, p.polrelid) as check, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='private.command_days'::regclass`).toEqual([{ name: 'backend_only',
      command: '*', permissive: true, roles: ['service_role'], using: 'true', check: 'true', rls: true }]);
    // The three functions: invoker, an empty search path, the backend's alone.
    for (const fn of FUNCTIONS) {
      expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    }
    // One trigger charges the budget: before each insert of a receipt, on public.operation_receipts only.
    expect(await sql`select t.tgrelid='public.operation_receipts'::regclass as receipts, t.tgname, t.tgenabled::text as enabled,
      pg_get_triggerdef(t.oid) as definition from pg_trigger t where t.tgfoid='private.cap_receipted_commands()'::regprocedure`).toEqual([{ receipts: true,
      tgname: 'cap_receipted_commands', enabled: 'O', definition: 'CREATE TRIGGER cap_receipted_commands BEFORE INSERT ON public.operation_receipts '
        + 'FOR EACH ROW EXECUTE FUNCTION private.cap_receipted_commands()' }]);
  });

  it('keeps stamina potion days owner-read and the drink backend-only (M40)', async () => {
    const rows = await audit();
    // A signed-in player reads its own gladiator's day row through the owner_read recipe (as public.daily_rewards); visitors and
    // PUBLIC nothing, and no client role writes it (the backend's INSERT, SELECT and UPDATE are pinned in SERVICE_ROLE).
    expect(lines(rows.filter(r => relationOf(r.object) === 'public.stamina_potion_days' && r.grantee !== 'service_role')).map(l => l.replace(/ md5:[0-9a-f]{32}$/, '')))
      .toEqual(['policy public.stamina_potion_days.owner_read authenticated SELECT permissive', 'relation public.stamina_potion_days authenticated SELECT']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='public.stamina_potion_days'::regclass`).toEqual([{ name: 'owner_read',
      command: 'r', permissive: true, roles: ['authenticated'], using: expect.stringContaining('auth.uid()'), rls: true }]);
    // The same policy text as the daily reward's.
    const [{ same }] = await sql`select (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid='public.stamina_potion_days'::regclass)
      = (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid='public.daily_rewards'::regclass) as same`;
    expect(same).toBe(true);
    // The drink: an invoker function with an empty search path, executable by the backend alone (no client role, no PUBLIC).
    expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
      from pg_proc p where p.oid=to_regprocedure('public.drink_stamina_potion(uuid,uuid,jsonb)')`).toEqual([{ definer: false, volatility: 'v',
      config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    expect(lines(rows.filter(r => r.object === 'public.drink_stamina_potion(uuid, uuid, jsonb)'))).toEqual(['function public.drink_stamina_potion(uuid, uuid, jsonb) service_role EXECUTE']);
  });

  it('keeps the free attribute resets owner-read and their writes backend-only (2.0 balance, M41)', async () => {
    const rows = await audit();
    // SQL35 section 6: a signed-in player reads its own gladiator's grant (the owner read shows it) through the owner_read recipe of
    // public.stamina_potion_days; visitors and PUBLIC nothing, and no client role writes it (the backend's SELECT and UPDATE are pinned in
    // SERVICE_ROLE; only the owner-run rules switch inserts).
    expect(lines(rows.filter(r => relationOf(r.object) === 'public.attribute_resets' && r.grantee !== 'service_role')).map(l => l.replace(/ md5:[0-9a-f]{32}$/, '')))
      .toEqual(['policy public.attribute_resets.owner_read authenticated SELECT permissive', 'relation public.attribute_resets authenticated SELECT']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='public.attribute_resets'::regclass`)
      .toEqual([{ name: 'owner_read', command: 'r', permissive: true, roles: ['authenticated'], rls: true }]);
    const [{ same }] = await sql`select (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid='public.attribute_resets'::regclass)
      = (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid='public.stamina_potion_days'::regclass) as same`;
    expect(same).toBe(true);
    expect(lines(rows.filter(r => relationOf(r.object) === 'public.attribute_resets' && r.grantee === 'service_role')))
      .toEqual(['relation public.attribute_resets service_role SELECT', 'relation public.attribute_resets service_role UPDATE']);
    // Fix round 1: the backend's UPDATE goes through one BEFORE UPDATE guard (set once), an invoker function with an empty search path,
    // executable by the backend alone (as private.guard_league_demotion).
    expect(await sql`select t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      where t.tgrelid='public.attribute_resets'::regclass and not t.tgisinternal`).toEqual([{ tgname: 'guard_attribute_reset', enabled: 'O',
      definition: 'CREATE TRIGGER guard_attribute_reset BEFORE UPDATE ON public.attribute_resets FOR EACH ROW EXECUTE FUNCTION private.guard_attribute_reset()' }]);
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl
      from pg_proc p where p.oid=to_regprocedure('private.guard_attribute_reset()')`).toEqual([{ definer: false, config: ['search_path=""'],
      acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
  });

  it('opens the demotion marks as the standings archive and the demotion notice to its owner only (2.0 balance, M41)', async () => {
    const rows = await audit();
    // Task 16 fix round 1 (SQL35 section 7): public.season_demotions is read as public.season_standings is (anon and authenticated
    // SELECT through a player_read policy using (true)); public.league_demotion_notices by its owner only (the owner_read recipe of
    // public.attribute_resets); no client role writes either; the backend inserts and reads them; a frozen guard refuses every update
    // (and a mark's delete: the archive's rule; a notice goes with its gladiator).
    const clientLines = (table: string) => lines(rows.filter(r => relationOf(r.object) === table && r.grantee !== 'service_role'))
      .map(l => l.replace(/ md5:[0-9a-f]{32}$/, ''));
    expect(clientLines('public.season_demotions')).toEqual(clientLines('public.season_standings')
      .map(l => l.replaceAll('public.season_standings', 'public.season_demotions')));
    expect(clientLines('public.league_demotion_notices')).toEqual(['policy public.league_demotion_notices.owner_read authenticated SELECT permissive',
      'relation public.league_demotion_notices authenticated SELECT']);
    const policies = await sql`select c.relname as table, p.polname as name, p.polcmd as command, p.polroles::regrole[]::text[] as roles,
      pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid
      where p.polrelid in ('public.season_demotions'::regclass,'public.league_demotion_notices'::regclass,'public.attribute_resets'::regclass) order by 1`;
    expect(policies.map(p => ({ ...p }))).toEqual([
      { table: 'attribute_resets', name: 'owner_read', command: 'r', roles: ['authenticated'], using: policies[0].using, rls: true },
      { table: 'league_demotion_notices', name: 'owner_read', command: 'r', roles: ['authenticated'], using: policies[0].using, rls: true },
      { table: 'season_demotions', name: 'player_read', command: 'r', roles: ['anon', 'authenticated'], using: 'true', rls: true }]);
    expect(await sql`select c.relname as table, pg_get_triggerdef(t.oid) as definition from pg_trigger t join pg_class c on c.oid=t.tgrelid
      where t.tgrelid in ('public.season_demotions'::regclass,'public.league_demotion_notices'::regclass) and not t.tgisinternal order by 1`).toEqual([
      { table: 'league_demotion_notices', definition: 'CREATE TRIGGER guard_frozen BEFORE UPDATE ON public.league_demotion_notices FOR EACH ROW EXECUTE FUNCTION private.guard_frozen()' },
      { table: 'season_demotions', definition: 'CREATE TRIGGER guard_frozen BEFORE DELETE OR UPDATE ON public.season_demotions FOR EACH ROW EXECUTE FUNCTION private.guard_frozen()' }]);
  });

  it('keeps the health-potion freeze, count and spend backend-only (M40)', async () => {
    const rows = await audit();
    // SQL34 B3: invoker functions with an empty search path, executable by the backend alone (no client role, no PUBLIC): the freeze
    // and the count only read (stable), the spend writes (volatile).
    for (const [fn, volatility] of [['private.frozen_health_potion(uuid, text)', 's'], ['private.activity_potions_drunk(uuid)', 's'],
      ['private.consume_health_potions(uuid, integer)', 'v']]) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn.replace(/ /g, '')})`, fn).toEqual([{ definer: false, volatility,
        config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
      expect(lines(rows.filter(r => r.object === fn))).toEqual([`function ${fn} service_role EXECUTE`]);
    }
  });

  it('keeps the potions set aside for a fight owner-read and their helpers backend-only (M40)', async () => {
    const rows = await audit();
    // SQL34 Task 9b: a signed-in player reads its own gladiator's set-asides (the owner read sums them) through the owner_read recipe of
    // public.stamina_potion_days; visitors and PUBLIC nothing, and no client role writes them (the backend's four are in SERVICE_ROLE).
    expect(lines(rows.filter(r => relationOf(r.object) === 'public.potion_set_asides' && r.grantee !== 'service_role')).map(l => l.replace(/ md5:[0-9a-f]{32}$/, '')))
      .toEqual(['policy public.potion_set_asides.owner_read authenticated SELECT permissive', 'relation public.potion_set_asides authenticated SELECT']);
    expect(await sql`select p.polname as name, p.polcmd as command, p.polpermissive as permissive, p.polroles::regrole[]::text[] as roles,
      c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid='public.potion_set_asides'::regclass`)
      .toEqual([{ name: 'owner_read', command: 'r', permissive: true, roles: ['authenticated'], rls: true }]);
    const [{ same }] = await sql`select (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid='public.potion_set_asides'::regclass)
      = (select pg_get_expr(polqual, polrelid) from pg_policy where polrelid='public.stamina_potion_days'::regclass) as same`;
    expect(same).toBe(true);
    // The two helpers: invoker SQL with an empty search path, executable by the backend alone; the most is immutable, the spare reads.
    for (const [fn, volatility] of [['private.health_potion_most(text, integer)', 'i'], ['private.health_potion_spare(uuid)', 's']]) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn.replace(/ /g, '')})`, fn).toEqual([{ definer: false, volatility,
        config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
      expect(lines(rows.filter(r => r.object === fn))).toEqual([`function ${fn} service_role EXECUTE`]);
    }
    // The most each kind of activity can drink: an Expedition's 3 encounters, a dungeon run's 4 fights, an Arena evening's 3 bouts (SQL35
    // section 3, balance Task 12; one bout before), a bracket's rounds (30, the most private.valid_bracket accepts, while unknown); Training,
    // Rest and anything else none.
    const most = async (kind: string | null, rounds: number | null) =>
      (await sql`select private.health_potion_most(${kind}::text, ${rounds}::int) as most`)[0].most as number;
    expect([await most('expedition', null), await most('dungeon', null), await most('arena', null), await most('tournament', 2),
      await most('tournament', null), await most('training', null), await most('rest', null), await most('orientation', null), await most(null, null)])
      .toEqual([3, 4, 3, 2, 30, 0, 0, 0, 0]);
  });

  it('keeps salvage and the forge backend-only (M40)', async () => {
    const rows = await audit();
    // The two commands: invoker functions with an empty search path, executable by the backend alone (no client role, no PUBLIC).
    for (const fn of ['public.salvage_item(uuid, uuid, jsonb)', 'public.forge_upgrade(uuid, uuid, jsonb)']) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn.replace(/ /g, '')})`, fn).toEqual([{ definer: false, volatility: 'v',
        config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
      expect(lines(rows.filter(r => r.object === fn))).toEqual([`function ${fn} service_role EXECUTE`]);
    }
    // The guards they rely on (SQL34 B5 restates guard_reserved_item; B1's guard_inventory_item gains the upgrade rule) stay invoker
    // trigger functions with an empty search path, the backend's alone, each bound to its one trigger on public.item_instances.
    for (const [fn, trigger] of [['private.guard_inventory_item()', 'CREATE TRIGGER guard_inventory_item BEFORE INSERT OR UPDATE ON public.item_instances '
      + 'FOR EACH ROW EXECUTE FUNCTION private.guard_inventory_item()'], ['private.guard_reserved_item()', 'CREATE TRIGGER guard_reserved_item '
      + 'BEFORE DELETE OR UPDATE ON public.item_instances FOR EACH ROW EXECUTE FUNCTION private.guard_reserved_item()']]) {
      expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
      expect(await sql`select t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
        where t.tgfoid=to_regprocedure(${fn})`, fn).toEqual([{ enabled: 'O', definition: trigger }]);
    }
  });

  it('keeps payment orders and entitlements owner-read, the price list and checkout switch signed-in only, and the PayPal records backend-only (2.0 payments, SQL36)', async () => {
    const rows = await audit();
    const clientLines = (relation: string) => lines(rows.filter(r => relationOf(r.object) === relation && r.grantee !== 'service_role'))
      .map(l => l.replace(/ md5:[0-9a-f]{32}$/, ''));
    const columns = (relation: string, names: string[]) => names.map(c => `column ${relation}.${c} authenticated SELECT`);
    // Direct reads preserve the legacy catalog and owner orders. Their columns never include the order's account, environment
    // or update time. The signed-in player reads the checkout switch and its own entitlements as before.
    expect(clientLines('public.paid_catalog')).toEqual([...columns('public.paid_catalog', ['amount_minor', 'currency', 'max_per_account',
      'renown_price', 'sku', 'sort']), 'policy public.paid_catalog.player_read authenticated SELECT permissive'].sort());
    expect(clientLines('public.payment_settings')).toEqual([...columns('public.payment_settings', ['checkout_enabled']),
      'policy public.payment_settings.player_read authenticated SELECT permissive'].sort());
    expect(clientLines('public.payment_orders')).toEqual([...columns('public.payment_orders', ['amount_minor', 'closed_at_ms', 'created_at_ms',
      'currency', 'id', 'paid_at_ms', 'sku', 'status']), 'policy public.payment_orders.owner_read authenticated SELECT permissive'].sort());
    expect(clientLines('public.entitlements')).toEqual(['policy public.entitlements.owner_read authenticated SELECT permissive',
      'relation public.entitlements authenticated SELECT']);
    for (const relation of ['public.paid_catalog', 'public.payment_settings', 'public.payment_orders', 'public.entitlements']) {
      expect(rows.filter(r => relationOf(r.object) === relation && ['anon', 'PUBLIC'].includes(r.grantee)), relation).toEqual([]);
      expect(OPEN, relation).not.toContain(relation.slice('public.'.length));
    }
    // Versioned shop reads use the backend. Legacy reads still return exactly the original three products.
    const policies = await sql`select c.relname as table, p.polname as name, p.polcmd as command, p.polpermissive as permissive,
      p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid in ('public.paid_catalog'::regclass, 'public.payment_settings'::regclass,
      'public.payment_orders'::regclass, 'public.entitlements'::regclass) order by 1`;
    const [{ recipe }] = await sql`select pg_get_expr(polqual, polrelid) as recipe from pg_policy
      where polrelid='public.operation_receipts'::regclass and polname='owner_read'`;
    const legacy = "(sku = ANY (ARRAY['supporter-banner'::text, 'camp-dog'::text, 'bag-slots'::text]))";
    expect(policies.map(p => ({ ...p }))).toEqual([
      { table: 'entitlements', name: 'owner_read', command: 'r', permissive: true, roles: ['authenticated'], using: recipe, rls: true },
      { table: 'paid_catalog', name: 'player_read', command: 'r', permissive: true, roles: ['authenticated'], using: legacy, rls: true },
      { table: 'payment_orders', name: 'owner_read', command: 'r', permissive: true, roles: ['authenticated'], using: `(${recipe} AND ${legacy})`, rls: true },
      { table: 'payment_settings', name: 'player_read', command: 'r', permissive: true, roles: ['authenticated'], using: 'true', rls: true }]);
    // The private tables have row security on and exactly one backend_only policy (privileges also pinned in SERVICE_ROLE).
    for (const [table, privileges] of [['private.payment_provider_orders', ['INSERT', 'SELECT', 'UPDATE']],
      ['private.payment_events', ['DELETE', 'INSERT', 'SELECT']], ['private.payment_reversals', ['INSERT', 'SELECT']],
      ['private.webhook_attempts', ['DELETE', 'INSERT', 'SELECT']]] as const) {
      const updates = table === 'private.payment_events'
        ? ['audit_at_ms', 'outcome_kind', 'received_at_ms'].map(column => `column ${table}.${column} service_role UPDATE`) : [];
      expect(lines(rows.filter(r => relationOf(r.object) === table)).map(l => l.split(' md5:')[0]), table).toEqual([
        ...updates, `policy ${table}.backend_only service_role ALL permissive`, ...privileges.map(p => `relation ${table} service_role ${p}`)]);
      expect(await sql`select p.polname as name, p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using,
        pg_get_expr(p.polwithcheck, p.polrelid) as check, c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid
        where p.polrelid=${table}::regclass`, table).toEqual([{ name: 'backend_only', roles: ['service_role'], using: 'true', check: 'true', rls: true }]);
    }
    // Order, settlement and reconciliation functions and guards: invoker, volatile, empty search path, callable by the backend.
    for (const fn of ['public.reserve_payment_order(uuid, text)', 'public.attach_payment_order(uuid, text, text)', 'public.begin_payment_capture(uuid, uuid)',
      'public.payment_order_facts(uuid)', 'public.apply_payment_outcome(jsonb)', 'private.guard_entitlement()', 'private.guard_payment_order()',
      'private.guard_payment_provider_order()', 'public.cleanup_payment_records()', 'public.consume_webhook_rate(boolean)',
      'public.mark_payment_checked(uuid)', 'public.mark_payment_check_failed(uuid)', 'public.payment_orders_due(integer)']) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility: 'v', config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    }
    for (const fn of ['private.dispatch_payment_reconcile()', 'private.recheck_payment_order(uuid)']) {
      expect(rows.filter(r => r.section === 'function' && r.object === fn), fn).toEqual([]);
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility: 'v',
        config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
    }
    expect(await sql`select t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      where t.tgrelid='public.entitlements'::regclass and not t.tgisinternal order by t.tgname`).toEqual([
      // 2.0.7 (SQL74 B): a refunded or revoked cat or owl comes off the gladiator, and a coat off its pet's words.
      { tgname: 'clear_revoked_pet', enabled: 'O',
        definition: 'CREATE TRIGGER clear_revoked_pet AFTER UPDATE OF status ON public.entitlements FOR EACH ROW '
          // 2.0.8 (SQL75): the shop pets through private.is_pet_shop_sku.
          + "WHEN (((old.status = 'active'::text) AND (new.status = 'revoked'::text) AND (private.is_pet_shop_sku(new.sku) "
          + "OR starts_with(new.sku, 'coat:'::text)))) "
          + 'EXECUTE FUNCTION private.clear_revoked_pet()' },
      { tgname: 'clear_revoked_skin', enabled: 'O',
        definition: 'CREATE TRIGGER clear_revoked_skin AFTER UPDATE OF status ON public.entitlements FOR EACH ROW '
          + "WHEN (((old.status = 'active'::text) AND (new.status = 'revoked'::text) AND starts_with(new.sku, 'skin:'::text))) "
          + 'EXECUTE FUNCTION private.clear_revoked_skin()' },
      // 2.0.4 (SQL70): a refunded or revoked weapon skin comes off the gladiator.
      { tgname: 'clear_revoked_weapon_skin', enabled: 'O',
        definition: 'CREATE TRIGGER clear_revoked_weapon_skin AFTER UPDATE OF status ON public.entitlements FOR EACH ROW '
          + "WHEN (((old.status = 'active'::text) AND (new.status = 'revoked'::text) AND starts_with(new.sku, 'weapon-skin:'::text))) "
          + 'EXECUTE FUNCTION private.clear_revoked_weapon_skin()' },
      { tgname: 'guard_entitlement', enabled: 'O',
        definition: 'CREATE TRIGGER guard_entitlement BEFORE DELETE OR UPDATE ON public.entitlements FOR EACH ROW EXECUTE FUNCTION private.guard_entitlement()' },
      { tgname: 'project_changed_character', enabled: 'O', definition: 'CREATE CONSTRAINT TRIGGER project_changed_character '
        + 'AFTER INSERT OR UPDATE ON public.entitlements DEFERRABLE INITIALLY DEFERRED FOR EACH ROW '
        + "WHEN ((new.sku <> 'bag-slots'::text)) EXECUTE FUNCTION private.project_changed_character()" },
    ]);
    expect(await sql`select t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      where t.tgrelid='public.owned_cosmetics'::regclass and t.tgname='project_changed_character' and not t.tgisinternal`).toEqual([
      { tgname: 'project_changed_character', enabled: 'O', definition: 'CREATE CONSTRAINT TRIGGER project_changed_character '
        + 'AFTER INSERT ON public.owned_cosmetics DEFERRABLE INITIALLY DEFERRED FOR EACH ROW '
        + "WHEN ((new.catalog_id = 'banner'::text)) EXECUTE FUNCTION private.project_changed_character()" },
    ]);
    expect(await sql`select c.relname as table, t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      join pg_class c on c.oid=t.tgrelid where t.tgrelid in ('public.payment_orders'::regclass, 'private.payment_provider_orders'::regclass)
      and not t.tgisinternal order by 1`).toEqual([
      { table: 'payment_orders', tgname: 'guard_payment_order', enabled: 'O',
        definition: 'CREATE TRIGGER guard_payment_order BEFORE INSERT OR DELETE OR UPDATE ON public.payment_orders '
          + 'FOR EACH ROW EXECUTE FUNCTION private.guard_payment_order()' },
      { table: 'payment_provider_orders', tgname: 'guard_payment_provider_order', enabled: 'O', definition: 'CREATE TRIGGER guard_payment_provider_order '
        + 'BEFORE INSERT OR UPDATE ON private.payment_provider_orders FOR EACH ROW EXECUTE FUNCTION private.guard_payment_provider_order()' }]);
    // The gladiator's look columns add no grant: a signed-in player reads its own row whole, as before.
    expect(lines(rows.filter(r => /^public\.gladiators\.look_/.test(r.object)))).toEqual([]);
  });

  it('keeps the dye stock and running colors owner-read, their writes and commands backend-only, and their triggers pinned (2.0.4, SQL70)', async () => {
    const rows = await audit();
    // public.owner_state (a security_invoker view) reads them for their owner: the columns it uses, through the owner_read recipe.
    const clientLines = (relation: string) => lines(rows.filter(r => relationOf(r.object) === relation && r.grantee !== 'service_role'))
      .map(l => l.replace(/ md5:[0-9a-f]{32}$/, ''));
    for (const [relation, columns] of [['public.dye_stock', ['color', 'owner_id', 'status']],
      ['public.dye_colors', ['color', 'ends_at_ms', 'owner_id']]] as const) {
      expect(clientLines(relation), relation).toEqual([...columns.map(c => `column ${relation}.${c} authenticated SELECT`),
        `policy ${relation}.owner_read authenticated SELECT permissive`].sort());
      expect(OPEN, relation).not.toContain(relation.slice('public.'.length));
    }
    const [{ recipe }] = await sql`select pg_get_expr(polqual, polrelid) as recipe from pg_policy
      where polrelid='public.operation_receipts'::regclass and polname='owner_read'`;
    expect(await sql`select c.relname as table, p.polname as name, p.polcmd as command, p.polpermissive as permissive,
      p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid in ('public.dye_stock'::regclass, 'public.dye_colors'::regclass)
      order by 1`).toEqual(['dye_colors', 'dye_stock'].map(table => ({ table, name: 'owner_read', command: 'r', permissive: true,
      roles: ['authenticated'], using: recipe, rls: true })));
    // The commands and the shop read: invoker, an empty search path, executable by the backend alone.
    for (const [fn, volatility] of [['public.buy_dye(uuid,uuid,jsonb)', 'v'], ['public.use_dye(uuid,uuid,jsonb)', 'v'],
      ['public.supporter_shop_v3(uuid)', 's'], ['private.grant_dyes(uuid,text,text,uuid,uuid,uuid,bigint)', 'v'],
      ['private.dye_pack_colors(text)', 'i']] as const) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    }
    // The trigger functions: owner-only (a trigger runs them; nobody calls them).
    for (const fn of ['private.guard_dye_stock()', 'private.clear_revoked_weapon_skin()']) {
      expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
        where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
      expect(rows.filter(r => r.section === 'function' && r.object === fn), fn).toEqual([]);
    }
    expect(await sql`select c.relname as table, t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      join pg_class c on c.oid=t.tgrelid where t.tgrelid in ('public.dye_stock'::regclass, 'public.dye_colors'::regclass)
      and not t.tgisinternal order by 1`).toEqual([
      { table: 'dye_colors', tgname: 'project_dye_colors', enabled: 'O', definition: 'CREATE CONSTRAINT TRIGGER project_dye_colors '
        + 'AFTER INSERT OR UPDATE ON public.dye_colors DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION private.project_changed_character()' },
      { table: 'dye_stock', tgname: 'guard_dye_stock', enabled: 'O',
        definition: 'CREATE TRIGGER guard_dye_stock BEFORE DELETE OR UPDATE ON public.dye_stock FOR EACH ROW EXECUTE FUNCTION private.guard_dye_stock()' }]);
  });

  it('opens the pets\' words and trip pets to every reader, read-only, written by set-pet and the publication trigger alone (2.0.7, SQL74 A)', async () => {
    const rows = await audit();
    const PETS = ['public.pet_words', 'public.trip_pets'];
    // Visitors and players SELECT both whole; the backend writes the words (set_pet) and inserts the trips (the trigger it fires by
    // publishing); PUBLIC holds nothing, and nobody deletes (the retention job and the cascades run as the owner).
    expect(lines(rows.filter(r => ['relation', 'column'].includes(r.section) && PETS.includes(relationOf(r.object))))).toEqual([
      ...PETS.flatMap(o => [`relation ${o} anon SELECT`, `relation ${o} authenticated SELECT`]),
      'relation public.pet_words service_role INSERT', 'relation public.pet_words service_role SELECT',
      'relation public.pet_words service_role UPDATE', 'relation public.trip_pets service_role INSERT',
      'relation public.trip_pets service_role SELECT'].sort());
    for (const relation of PETS) expect(OPEN, relation).toContain(relation.slice('public.'.length));
    expect(await sql`select c.relname as table, p.polname as name, p.polcmd as command, p.polpermissive as permissive,
      p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using, c.relrowsecurity as rls
      from pg_policy p join pg_class c on c.oid=p.polrelid where p.polrelid in ('public.pet_words'::regclass, 'public.trip_pets'::regclass)
      order by 1`).toEqual(['pet_words', 'trip_pets'].map(table => ({ table, name: 'player_read', command: 'r', permissive: true,
      roles: ['anon', 'authenticated'], using: 'true', rls: true })));
    // The command and the two rules it reads: invoker, an empty search path, executable by the backend alone.
    for (const [fn, volatility] of [['public.set_pet(uuid,uuid,jsonb)', 'v'], ['private.pet_coats()', 'i'],
      ['private.valid_pet_lines(jsonb)', 'i']] as const) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}' }]);
    }
    // The trigger functions: owner-only (a trigger runs them; nobody calls them).
    for (const fn of ['private.record_trip_pet()', 'private.drop_trip_pet()']) {
      expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
        where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
      expect(rows.filter(r => r.section === 'function' && r.object === fn), fn).toEqual([]);
    }
    expect(await sql`select c.relname as table, t.tgname, t.tgenabled::text as enabled, pg_get_triggerdef(t.oid) as definition from pg_trigger t
      join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and (t.tgrelid in ('public.pet_words'::regclass, 'public.trip_pets'::regclass)
        or t.tgname in ('record_trip_pet', 'drop_trip_pet')) order by 1, 2`).toEqual([
      { table: 'activities', tgname: 'drop_trip_pet', enabled: 'O', definition: 'CREATE TRIGGER drop_trip_pet AFTER UPDATE OF summary ON '
        + 'public.activities FOR EACH ROW WHEN (((((old.summary -> \'replayExpiry\'::text) ->> \'state\'::text) = \'available\'::text) AND '
        + '(((new.summary -> \'replayExpiry\'::text) ->> \'state\'::text) = \'expired\'::text) AND (new.resolved_kind = ANY '
        + '(ARRAY[\'expedition\'::text, \'deep\'::text, \'dungeon\'::text, \'raid\'::text])))) EXECUTE FUNCTION private.drop_trip_pet()' },
      { table: 'activities', tgname: 'record_trip_pet', enabled: 'O', definition: 'CREATE TRIGGER record_trip_pet AFTER UPDATE OF '
        + 'published_at_ms ON public.activities FOR EACH ROW WHEN (((old.published_at_ms IS NULL) AND (new.published_at_ms IS NOT NULL) '
        + 'AND (new.resolved_kind = ANY (ARRAY[\'expedition\'::text, \'deep\'::text, \'dungeon\'::text, \'raid\'::text])))) '
        + 'EXECUTE FUNCTION private.record_trip_pet()' },
      { table: 'pet_words', tgname: 'project_pet_words', enabled: 'O', definition: 'CREATE CONSTRAINT TRIGGER project_pet_words '
        + 'AFTER INSERT OR UPDATE ON public.pet_words DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION private.project_changed_character()' },
      { table: 'trip_pets', tgname: 'guard_frozen', enabled: 'O',
        definition: 'CREATE TRIGGER guard_frozen BEFORE UPDATE ON public.trip_pets FOR EACH ROW EXECUTE FUNCTION private.guard_frozen()' }]);
  });

  it('keeps the 2.0.7 shop read backend-only and the pet refund trigger owner-only (2.0.7, SQL74 B)', async () => {
    const rows = await audit();
    for (const [fn, volatility] of [['public.supporter_shop_v4(uuid)', 's'], ['public.supporter_shop_v3(uuid)', 's'],
      ['public.reserve_payment_order(uuid,text)', 'v'], ['public.redeem_coupon(uuid,uuid,jsonb)', 'v'],
      // SQL74 C: the capture step cancels an open coat order whose pet the account no longer owns.
      ['public.begin_payment_capture(uuid,uuid)', 'v']] as const) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility, config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    }
    expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
      where p.oid=to_regprocedure('private.clear_revoked_pet()')`).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
    expect(rows.filter(r => r.section === 'function' && r.object === 'private.clear_revoked_pet()')).toEqual([]);
  });

  it('keeps the pet reports and the fox finds backend-only, read by no client, and the two commands and the owner tab backend-only (2.0.7, SQL74 C)', async () => {
    const rows = await audit();
    // Each table: row security on, one backend_only policy; the backend inserts and reads (and closes a report's four columns); no
    // client role and no PUBLIC hold anything (pet_words and trip_pets are the readable ones).
    for (const [table, privileges, updates] of [['private.pet_reports', ['INSERT', 'SELECT'], ['closed_at_ms', 'closed_lines', 'closed_name', 'outcome']],
      ['private.fox_finds', ['INSERT', 'SELECT'], []]] as const) {
      expect(lines(rows.filter(r => relationOf(r.object) === table)).map(l => l.split(' md5:')[0]), table).toEqual([
        ...updates.map(column => `column ${table}.${column} service_role UPDATE`), `policy ${table}.backend_only service_role ALL permissive`,
        ...privileges.map(p => `relation ${table} service_role ${p}`)]);
      expect(await sql`select p.polname as name, p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using,
        pg_get_expr(p.polwithcheck, p.polrelid) as check, c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid
        where p.polrelid=${table}::regclass`, table).toEqual([{ name: 'backend_only', roles: ['service_role'], using: 'true', check: 'true', rls: true }]);
      expect(OPEN, table).not.toContain(table.slice('private.'.length));
    }
    // A report's identity sequence is the owner's alone.
    expect(rows.filter(r => r.section === 'sequence' && r.object.startsWith('private.pet_reports'))).toEqual([]);
    // The commands and the owner tab: invoker, volatile (they read the clock), an empty search path, executable by the backend alone.
    for (const fn of ['public.report_pet(uuid,uuid,jsonb)', 'public.find_fox(uuid,uuid,jsonb)', 'public.owner_pets(uuid,boolean,jsonb)']) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
        from pg_proc p where p.oid=to_regprocedure(${fn})`, fn).toEqual([{ definer: false, volatility: 'v', config: ['search_path=""'],
        acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false }]);
    }
    // The Game Info audit trail still takes the backend's INSERT alone (Clear and Keep write their lines through it).
    expect(lines(rows.filter(r => relationOf(r.object) === 'private.game_info_audit')).map(l => l.split(' md5:')[0])).toEqual([
      'policy private.game_info_audit.backend_insert service_role INSERT permissive', 'relation private.game_info_audit service_role INSERT']);
  });

  it('runs the pet helpers as the backend only: immutable, invoker, an empty search path (2.0.8, SQL75)', async () => {
    const rows = await audit();
    const HELPERS = ['private.valid_pet_name(text)', 'private.is_pet_shop_sku(text)', 'private.stacked_marks(text)'];
    // Each is called by a CHECK, a trigger condition or a command the backend runs; no client role or PUBLIC may call one.
    expect(lines(rows.filter(r => r.section === 'function' && HELPERS.includes(r.object))))
      .toEqual(HELPERS.map(fn => `function ${fn} service_role EXECUTE`).sort());
    for (const fn of HELPERS) {
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        l.lanname as language from pg_proc p join pg_language l on l.oid=p.prolang where p.oid=to_regprocedure(${fn})`, fn)
        .toEqual([{ definer: false, volatility: 'i', config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}',
          language: 'sql' }]);
    }
    // The Camp Advisor's give (private.give_title, restated) stays the owner's alone.
    expect(rows.filter(r => r.section === 'function' && r.object === 'private.give_title(uuid, text)')).toEqual([]);
  });

  it('pins the Season pass RPCs, configuration and claim tables to their exact backend grants (SQL40)', async () => {
    const rows = await audit();
    for (const [signature, volatility, grants] of [
      ['public.season_pass_command(uuid,uuid,jsonb)', 'v', true], ['public.season_pass_state(uuid)', 'v', true],
      ['private.season_pass_now()', 'v', true], ['private.owns_payment_look(uuid,text)', 's', true],
      ['private.clear_unowned_season_looks(uuid)', 'v', true], ['private.guard_season_pass()', 'v', false],
      ['private.guard_season_pass_track()', 'v', false],
    ] as const) {
      expect(await sql`select p.prosecdef as definer,p.provolatile as volatility,p.proconfig as config,p.proacl::text as acl
        from pg_proc p where p.oid=to_regprocedure(${signature})`, signature).toEqual([
        { definer: false, volatility, config: ['search_path=""'], acl: grants ? '{postgres=X/postgres,service_role=X/postgres}' : '{postgres=X/postgres}' },
      ]);
    }
    for (const [table, privileges] of [
      ['private.entitlement_products', []], ['private.season_passes', ['SELECT']], ['private.season_pass_tracks', []],
      ['private.season_pass_milestones', ['SELECT']], ['private.season_pass_days', ['INSERT', 'SELECT']],
      ['private.season_pass_reward_claims', ['INSERT', 'SELECT']],
    ] as const) {
      const entries = lines(rows.filter(r => relationOf(r.object) === table && r.section !== 'policy'));
      expect(entries, table).toEqual(privileges.map(privilege => `relation ${table} service_role ${privilege}`));
      expect(await sql`select relrowsecurity from pg_class where oid=${table}::regclass`, table).toEqual([{ relrowsecurity: true }]);
    }
  });

  it('pins SQL42 helper volatility separately from its backend-only execution grants', async () => {
    for (const [signature, volatility] of [
      ['private.pve30_apply_xp(bigint,bigint,bigint)', 's'],
      ['private.pve30_dungeon_reward_valid(text,text,bigint,jsonb,jsonb)', 's'],
      ['private.pve30_grant_valid(jsonb,jsonb)', 's'],
      ['private.pve30_valid_loot(jsonb,bigint,bigint,integer)', 's'],
      ['public.deep_read(uuid)', 'v'],
    ] as const) {
      expect(await sql`select provolatile as volatility from pg_proc where oid=to_regprocedure(${signature})`, signature)
        .toEqual([{ volatility }]);
    }
  });

  it('keeps bag capacity, committed slots, and the Looks and bag-slot commands callable only by the backend (2.0 payments, SQL36)', async () => {
    const rows = await audit();
    for (const [signature, volatility] of [
      ['private.bag_capacity(uuid)', 's'], ['private.bag_slots_committed(uuid)', 's'],
      ['public.buy_bag_slots(uuid, uuid, jsonb)', 'v'], ['public.set_looks(uuid, uuid, jsonb)', 'v'],
      ['public.supporter_shop_v2(uuid)', 's'],
    ]) {
      expect(lines(rows.filter(r => r.section === 'function' && r.object === signature)), signature)
        .toEqual([`function ${signature} service_role EXECUTE`]);
      expect(await sql`select p.prosecdef as definer, p.provolatile as volatility, p.proconfig as config, p.proacl::text as acl,
        has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
        has_function_privilege('service_role', p.oid, 'EXECUTE') as service
        from pg_proc p where p.oid=to_regprocedure(${signature})`, signature).toEqual([{ definer: false, volatility,
        config: ['search_path=""'], acl: '{postgres=X/postgres,service_role=X/postgres}', anon: false, authenticated: false, service: true }]);
    }
  });

  it('restricts coupon records and redemption to the backend and coupon administration to the database owner (2.0 payments, SQL36)', async () => {
    const rows = await audit();
    // 2.0.3 (SQL62, M54): the backend also makes codes, for a Game Info editor through public.owner_codes, so it inserts coupons and
    // executes private.create_coupon; cancelling, revoking an entitlement and clearing a skin stay the database owner's.
    for (const [table, privileges] of [['private.coupons', ['INSERT', 'SELECT', 'UPDATE']],
      ['private.coupon_redemptions', ['INSERT', 'SELECT']], ['private.coupon_failures', ['INSERT', 'SELECT', 'UPDATE']]] as const) {
      expect(lines(rows.filter(r => relationOf(r.object) === table)).map(l => l.split(' md5:')[0]), table).toEqual([
        `policy ${table}.backend_only service_role ALL permissive`, ...privileges.map(p => `relation ${table} service_role ${p}`)]);
      expect(await sql`select p.polname as name, p.polroles::regrole[]::text[] as roles, pg_get_expr(p.polqual, p.polrelid) as using,
        pg_get_expr(p.polwithcheck, p.polrelid) as check, c.relrowsecurity as rls from pg_policy p join pg_class c on c.oid=p.polrelid
        where p.polrelid=${table}::regclass`, table).toEqual([{ name: 'backend_only', roles: ['service_role'], using: 'true', check: 'true', rls: true }]);
    }
    for (const signature of ['public.redeem_coupon(uuid, uuid, jsonb)', 'private.coupon_code_digest(text)',
      'private.create_coupon(text, text, integer, bigint, text)', 'public.owner_codes(uuid, boolean, jsonb)']) {
      expect(lines(rows.filter(r => r.section === 'function' && r.object === signature)), signature)
        .toEqual([`function ${signature} service_role EXECUTE`]);
    }
    for (const signature of ['private.revoke_coupon(uuid)', 'private.revoke_entitlement(uuid)', 'private.clear_revoked_skin()']) {
      expect(await sql`select p.prosecdef as definer, p.proconfig as config, p.proacl::text as acl from pg_proc p
        where p.oid=to_regprocedure(${signature})`, signature).toEqual([{ definer: false, config: ['search_path=""'], acl: '{postgres=X/postgres}' }]);
      expect(rows.filter(r => r.section === 'function' && r.object === signature), signature).toEqual([]);
    }
  });

  it('defines no SECURITY DEFINER function and pins search_path on every function', async () => {
    const rows = await audit();
    expect(lines(rows.filter(r => ['security-definer', 'search-path'].includes(r.section)))).toEqual([]);
    // S-02 (2.0): a client role executes exactly the two history functions (anon and authenticated; PUBLIC none), and both are
    // invoker, volatile (they read the clock: SQL52), with an empty search path.
    expect(lines(rows.filter(r => r.section === 'function' && CLIENT_ROLES.includes(r.grantee))))
      .toEqual(CLIENT_FUNCTIONS.flatMap(f => [`function ${f} anon EXECUTE`, `function ${f} authenticated EXECUTE`]).sort());
    expect(await sql`select p.oid::regprocedure::text as fn, p.prosecdef as definer, p.proconfig as config, p.provolatile as volatility,
      has_function_privilege('anon', p.oid, 'EXECUTE') as anon, has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated,
      has_function_privilege('service_role', p.oid, 'EXECUTE') as service from pg_proc p
      where p.pronamespace='public'::regnamespace and p.proname in ('gladiator_history_page', 'gladiator_history_tally') order by 1`)
      .toEqual(['gladiator_history_page(uuid,text,bigint,text)', 'gladiator_history_tally(uuid)'].map(fn => ({ fn, definer: false,
        config: ['search_path=""'], volatility: 'v', anon: true, authenticated: true, service: true })));
    // Every function in public and private outside extensions is audited: the backend's and the owner-only ones together.
    const [{ count }] = await sql`select count(*)::int as count from pg_proc p where p.pronamespace in ('public'::regnamespace,'private'::regnamespace)
      and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')`;
    const backend = rows.filter(r => r.section === 'function' && r.grantee === 'service_role').length;
    const ownerOnly = await sql`select p.proname from pg_proc p where p.pronamespace in ('public'::regnamespace,'private'::regnamespace)
      and not has_function_privilege('service_role', p.oid, 'EXECUTE')
      and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e')`;
    expect(backend + ownerOnly.length).toBe(count);
    // The audit reports a definer function, an unpinned or unset search path, and EXECUTE for each client role.
    const probe = await auditAfter(
      "create function public.matrix_probe_definer() returns int language sql security definer set search_path='' as 'select 1'",
      "create function private.matrix_probe_path() returns int language sql set search_path=public as 'select 1'",
      "create function public.matrix_probe_open() returns int language sql as 'select 1'",
      'grant execute on function public.matrix_probe_definer() to anon',
      'grant execute on function private.matrix_probe_path() to authenticated',
      'grant execute on function public.matrix_probe_open() to public');
    expect(lines(probe.filter(r => r.object.includes('.matrix_probe_') && r.grantee !== 'service_role'))).toEqual([
      'function private.matrix_probe_path() authenticated EXECUTE', 'function public.matrix_probe_definer() anon EXECUTE',
      'function public.matrix_probe_open() PUBLIC EXECUTE', 'function public.matrix_probe_open() anon EXECUTE',
      'function public.matrix_probe_open() authenticated EXECUTE', 'search-path private.matrix_probe_path() search_path',
      'search-path public.matrix_probe_open() unset', 'security-definer public.matrix_probe_definer() SECURITY DEFINER'].sort());
  });

  it('names the settings in a finding row, never their values (Task 24.1, 23.1 M4)', async () => {
    // A view's options and a function's configuration can carry configuration values; the hosted CSV leaves the database, so
    // a finding row says which settings an object has and never what they are set to.
    const VALUE = 'matrix-probe-setting-value';
    const probe = await auditAfter(
      'create view public.matrix_probe_view with (security_barrier=true) as select 1 as id',
      `create function private.matrix_probe_cfg() returns int language sql set search_path=public set work_mem='64kB'
         set application_name='${VALUE}' as 'select 1'`,
      `create function public.matrix_probe_pinned() returns int language sql set search_path='' set application_name='${VALUE}' as 'select 1'`);
    expect(lines(probe.filter(r => ['not-security-invoker', 'search-path'].includes(r.section) && r.object.includes('.matrix_probe_')))).toEqual([
      'not-security-invoker public.matrix_probe_view security_barrier',
      'search-path private.matrix_probe_cfg() application_name,search_path,work_mem',
      'search-path public.matrix_probe_pinned() application_name,search_path']);
    // No row of any section carries a setting's value, nor any `name=value` pair.
    const leaks = probe.filter(r => [r.section, r.object, r.grantee, r.privilege, r.detail].some(field => field.includes(VALUE)
      || field.includes('64kB') || field.includes('=')));
    expect(lines(leaks)).toEqual([]);
  });

  it('leaves no default privileges to anon or authenticated', async () => {
    const rows = await audit();
    expect(lines(rows.filter(r => r.section === 'default' && CLIENT_ROLES.includes(r.grantee)))).toEqual([]);
    // The audit reports a default grant to a client role, per schema and globally.
    const granted = await auditAfter('alter default privileges in schema private grant select on tables to authenticated',
      'alter default privileges grant execute on functions to public');
    expect(lines(granted.filter(r => r.section === 'default' && CLIENT_ROLES.includes(r.grantee)))).toEqual(expect.arrayContaining([
      'default postgres:private:tables authenticated SELECT', 'default postgres:private:functions PUBLIC EXECUTE',
      'default postgres:public:functions PUBLIC EXECUTE']));
  });

  it('gives anon and authenticated nothing on a new table, sequence or function the owner creates', async () => {
    // postgres creates one of each in both schemas, inside a transaction that always rolls back.
    const created = await auditAfter(
      'create table public.matrix_probe(id int generated always as identity, note text)', 'create sequence public.matrix_probe_seq',
      "create function public.matrix_probe() returns int language sql set search_path='' as 'select 1'",
      'create table private.matrix_probe(id int generated always as identity, note text)', 'create sequence private.matrix_probe_seq',
      "create function private.matrix_probe() returns int language sql set search_path='' as 'select 1'");
    // The audit saw them: the backend's accepted defaults (exception D) reached the new public table and sequences.
    expect(lines(created.filter(r => r.object.startsWith('public.matrix_probe') && r.grantee === 'service_role'))).toEqual(expect.arrayContaining([
      'relation public.matrix_probe service_role MAINTAIN', 'relation public.matrix_probe service_role TRUNCATE',
      'sequence public.matrix_probe_id_seq service_role UPDATE', 'sequence public.matrix_probe_seq service_role UPDATE']));
    // No client role holds any privilege of any kind on any of them, nor on any of their columns.
    expect(lines(created.filter(r => r.object.includes('.matrix_probe') && CLIENT_ROLES.includes(r.grantee)))).toEqual([]);
  });

  it('matches the pinned service_role privilege set', async () => {
    const grouped = new Map<string, string[]>();
    for (const r of (await audit()).filter(r => r.grantee === 'service_role' && !['policy', ...PLATFORM_SECTIONS].includes(r.section))) {
      const key = `${r.section} ${r.object}`;
      grouped.set(key, [...(grouped.get(key) ?? []), r.privilege]);
    }
    const actual = [...grouped].map(([key, privileges]) => `${key}: ${privileges.sort().join(',')}`).sort();
    const added = actual.filter(x => !SERVICE_ROLE.includes(x)), removed = SERVICE_ROLE.filter(x => !actual.includes(x));
    expect({ added, removed }, 'service_role drifted from the pinned snapshot; change SERVICE_ROLE only deliberately')
      .toEqual({ added: [], removed: [] });
    expect(SERVICE_ROLE).toEqual([...SERVICE_ROLE].sort());
  });

  it('keeps every Friends table guarded by service-only RLS', async () => {
    const tables = ['friend_blocks', 'friend_links', 'friend_spars', 'social_send_limits'];
    expect(await sql`select c.relname as name,c.relrowsecurity as rls,
        p.polname as policy,p.polcmd::text as command,
        array(select pg_get_userbyid(role) from unnest(p.polroles) role) as roles,
        pg_get_expr(p.polqual,p.polrelid) as predicate,pg_get_expr(p.polwithcheck,p.polrelid) as with_check
      from pg_class c left join pg_policy p on p.polrelid=c.oid
      where c.relnamespace='private'::regnamespace and c.relname=any(${tables}) order by c.relname`)
      .toEqual(tables.map(name => ({ name, rls: true, policy: 'backend_only', command: '*', roles: ['service_role'], predicate: 'true', with_check: 'true' })));
    expect((await audit()).filter(row => /^private\.(friend_|social_send_limits)/.test(row.object) && CLIENT_ROLES.includes(row.grantee))).toEqual([]);
  });

  it('exposes dated dungeon party data and RPCs only to the service role', async () => {
    const tables = ['private.dungeon_parties', 'private.dungeon_party_members'];
    const endpoints = ['public.dungeon_parties_read(uuid, uuid)', 'public.dungeon_party_command(uuid, uuid, jsonb)'];
    const rows = await audit();
    expect(rows.filter(row => CLIENT_ROLES.includes(row.grantee)
      && (tables.includes(relationOf(row.object)) || endpoints.includes(row.object)))).toEqual([]);
    for (const table of tables) {
      expect(await sql`select c.relrowsecurity as rls,p.polname as policy,pg_get_expr(p.polqual,p.polrelid) as predicate,
        pg_get_expr(p.polwithcheck,p.polrelid) as with_check,
        array(select pg_get_userbyid(role) from unnest(p.polroles) role) as roles
        from pg_class c join pg_policy p on p.polrelid=c.oid where c.oid=${table}::regclass`)
        .toEqual([{ rls: true, policy: 'backend_only', predicate: 'true', with_check: 'true', roles: ['service_role'] }]);
    }
  });

  it('exposes home tables and procedures only to the service role', async () => {
    const tables = ['private.home_invites','private.home_placements','private.home_settings',
      'private.home_tiers','private.home_trophies','private.homes'];
    const endpoints = ['public.homes_command(uuid, uuid, jsonb)','public.homes_read(uuid, text, text, uuid)',
      'private.home_display(uuid)','private.live_home_invites(uuid, boolean, timestamp with time zone)'];
    expect((await audit()).filter(row => CLIENT_ROLES.includes(row.grantee)
      && (tables.includes(relationOf(row.object)) || endpoints.includes(row.object)))).toEqual([]);
    for (const table of tables) {
      expect(await sql`select c.relrowsecurity as rls,p.polname as policy,
        array(select pg_get_userbyid(role) from unnest(p.polroles) role) as roles
        from pg_class c join pg_policy p on p.polrelid=c.oid where c.oid=${table}::regclass`)
        .toEqual([{ rls: true, policy: 'backend_only', roles: ['service_role'] }]);
    }
    for (const signature of endpoints) {
      expect(await sql`select prosecdef as definer,proconfig as config from pg_proc where oid=to_regprocedure(${signature})`)
        .toEqual([{ definer: false, config: ['search_path=""'] }]);
    }
  });

  it('keeps cosmetic event config and progress private and the read RPC service-only', async () => {
    for (const name of ['private.cosmetic_events', 'private.cosmetic_event_offers', 'private.event_title_days']) {
      expect(await sql`select relrowsecurity as rls,has_table_privilege('anon',oid,'SELECT') as anon,
        has_table_privilege('authenticated',oid,'SELECT') as authenticated from pg_class where oid=${name}::regclass`)
        .toEqual([{ rls: true, anon: false, authenticated: false }]);
    }
    const ownerFunctions = ['private.stage_cosmetic_event(text,timestamp with time zone,timestamp with time zone,text)',
      'private.publish_cosmetic_event(text)', 'private.cancel_cosmetic_event(text)', 'private.hide_cosmetic_event(text)',
      'private.set_cosmetic_event_checkout_paused(text,boolean)', 'private.purge_event_title_days(integer)',
      'private.replace_cancelled_cosmetic_event(text,text,timestamp with time zone,timestamp with time zone,text)'];
    for (const signature of ['public.crossovers_read(uuid,bigint,uuid,uuid)', ...ownerFunctions]) {
      expect(await sql`select prosecdef as definer,proconfig as config,
        has_function_privilege('anon',oid,'EXECUTE') as anon,has_function_privilege('authenticated',oid,'EXECUTE') as authenticated,
        has_function_privilege('service_role',oid,'EXECUTE') as service from pg_proc where oid=${signature}::regprocedure`)
        .toEqual([{ definer: false, config: ['search_path=""'], anon: false, authenticated: false, service: !ownerFunctions.includes(signature) }]);
    }
  });

  it('keeps all three PvE role stores private and returns only the verified actor’s seeded role state', async () => {
    const tables = ['private.pve_role_selection', 'private.pve_role_presets', 'private.pve_role_progress'];
    const endpoints = ['public.pve_roles_read(uuid)', 'public.pve_roles_command(uuid, uuid, jsonb)'];
    expect((await audit()).filter(row => CLIENT_ROLES.includes(row.grantee)
      && (tables.includes(relationOf(row.object)) || endpoints.includes(row.object)))).toEqual([]);
    for (const table of tables) {
      expect(await sql`select c.relrowsecurity as rls,p.polname as policy,
        array(select pg_get_userbyid(role) from unnest(p.polroles) role) as roles
        from pg_class c join pg_policy p on p.polrelid=c.oid where c.oid=${table}::regclass`)
        .toEqual([{ rls: true, policy: 'backend_only', roles: ['service_role'] }]);
    }
    const owner = await fighter(), peer = await fighter();
    const tank = { abilityId: 'shield-line', gearMode: 'worn' };
    const summoner = { abilityId: 'call-ember-spirit', gearMode: 'worn' };
    const activity = randomUUID(), peerActivity = randomUUID();
    const slot = Math.floor(Date.now() / 4_800_000) - 1;
    await sql.begin(async q => {
      const expedition = q.json({ kind: 'expedition', expeditionId: 'woodland' });
      await q`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,published_at_ms)
        values(${activity},${owner.gid},${slot},${slot * 4_800_000},${(slot + 1) * 4_800_000},${expedition},'expedition','active',${slot * 4_800_000}),
          (${peerActivity},${peer.gid},${slot},${slot * 4_800_000},${(slot + 1) * 4_800_000},${expedition},'expedition','active',${slot * 4_800_000})`;
      await q`insert into private.pve_role_selection(gladiator_id,revision,effective_slot_index,choice) values
        (${owner.gid},7,301,${q.json({ roleId: 'tank', ...tank })}),
        (${peer.gid},1,302,${q.json({ roleId: 'summoner', ...summoner })})`;
      await q`insert into private.pve_role_presets(gladiator_id,role_id,preset) values
        (${owner.gid},'tank',${q.json(tank)}),(${peer.gid},'summoner',${q.json(summoner)})`;
      await q`insert into private.pve_role_progress(gladiator_id,role_id,xp) values
        (${owner.gid},'tank',31),(${peer.gid},'summoner',12)`;
    });
    const view = async (actor: string) => {
      const { data, error } = await admin.rpc('pve_roles_read', { actor_id: actor });
      expect(error).toBeNull();
      expect(data.ok).toBe(true);
      return data.value;
    };
    const own = await view(owner.owner.id), other = await view(peer.owner.id);
    expect(own).toMatchObject({ revision: 7, effectiveSlotIndex: 301, roleId: 'tank', progress: { tank: { xp: 31, level: 3 }, summoner: { xp: 0, level: 1 } } });
    expect(own.presets).toEqual({ tank });
    expect(other).toMatchObject({ revision: 1, effectiveSlotIndex: 302, roleId: 'summoner', progress: { tank: { xp: 0, level: 1 }, summoner: { xp: 12, level: 2 } } });
    expect(other.presets).toEqual({ summoner });
    for (const [client, id] of [[owner.owner.client, activity], [peer.owner.client, peerActivity]] as const) {
      const read = await client.from('activities').select('id').in('id', [activity, peerActivity]);
      expect(read.error).toBeNull();
      expect(read.data).toEqual([{ id }]);
    }
    for (const client of [anonymous, owner.owner.client, peer.owner.client]) {
      expect((await client.rpc('pve_roles_read', { actor_id: owner.owner.id })).error?.code).toBe('42501');
      const operation = randomUUID();
      expect((await client.rpc('pve_roles_command', { actor_id: owner.owner.id, operation_id: operation,
        input: { kind: 'save-pve-role', operationId: operation, expectedRevision: 7, roleId: null } })).error?.code).toBe('42501');
      for (const table of tables) {
        expect((await client.schema('private').from(table.split('.')[1]).select('*')).error?.code).toBe('PGRST106');
      }
    }
  });

  it('requires the verified backend path for rotation and dated override storage and RPCs', async () => {
    const tables = ['private.schedule_rotations', 'private.schedule_day_overrides'];
    const endpoints = ['public.schedule_rotations_read(uuid)', 'public.rotation_command(uuid, uuid, jsonb)'];
    expect((await audit()).filter(row => CLIENT_ROLES.includes(row.grantee)
      && (tables.includes(relationOf(row.object)) || endpoints.includes(row.object)))).toEqual([]);
    for (const table of tables) {
      expect(await sql`select c.relrowsecurity as rls,p.polname as policy,
        array(select pg_get_userbyid(role) from unnest(p.polroles) role) as roles
        from pg_class c join pg_policy p on p.polrelid=c.oid where c.oid=${table}::regclass`)
        .toEqual([{ rls: true, policy: 'backend_only', roles: ['service_role'] }]);
    }
    for (const signature of endpoints) {
      expect(await sql`select prosecdef as definer,proconfig as config from pg_proc where oid=to_regprocedure(${signature})`)
        .toEqual([{ definer: false, config: ['search_path=""'] }]);
    }
  });

  it('denies direct writes and private RPCs through the Data API as owner, other account and visitor', { timeout: 120_000 }, async () => {
    const f = await fighter(), other = await account();
    const clients: [string, SupabaseClient][] = [['owner', f.owner.client], ['other account', other.client], ['visitor', anonymous]];
    // pg_relation_is_updatable: the bit mask of the commands a relation can take at all (UPDATE 4, INSERT 8, DELETE 16). The
    // probe column is the first updatable one when the relation has any, so an update of a column that cannot be updated
    // (0A000, before the privilege check) never stands in for the privilege check: since Task 23.2 world_revision has one,
    // published_slot_index, beside its three computed columns. Likewise a GENERATED ALWAYS identity column reports itself updatable
    // but refuses an update to anything but DEFAULT (428C9) before the privilege check, so one is the probe only when it is the
    // relation's only column (M25: public.game_messages.id; observed 2026-10-28, the first such public table).
    const relations = await sql`select n.nspname as schema, c.relname as name, (select a.attname from pg_attribute a
      where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
      order by a.attidentity = 'a', pg_column_is_updatable(c.oid, a.attnum, true) desc, a.attnum
      limit 1) as col,
      pg_relation_is_updatable(c.oid, true) as updatable
      from pg_class c join pg_namespace n on n.oid=c.relnamespace
      where n.nspname in ('public','private') and c.relkind in ('r','v','m','p','f') order by 1,2`;
    // The input arguments' names only (a function returning a table names its columns after them: S-02's history page and tally).
    const functions = await sql`select n.nspname as schema, p.proname as name, coalesce(p.proargnames[1:p.pronargs], '{}') as args
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private')
        and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e') order by 1,2`;
    const before = await contents();
    const unexpected: string[] = [];
    const check = (label: string, error: { code?: string; message?: string } | null, codes: string[]) => {
      if (!codes.includes(error?.code ?? '')) unexpected.push(`${label}: ${error ? `${error.code} ${error.message}` : 'allowed'}`);
    };
    // A write is refused for want of the privilege (42501). A view that cannot take the command at all (no updatable column
    // or not auto-updatable) refuses it before the privilege check (55000); the catalog cases above prove no grant either.
    const refusal = (updatable: number, bit: number) => (updatable & bit ? ['42501'] : ['42501', '55000']);
    for (const [who, client] of clients) {
      for (const r of relations.filter(r => r.schema === 'public')) {
        // The update and delete filters match no row, so a privilege, had it existed, would still have changed nothing.
        check(`${who} insert ${r.name}`, (await client.from(r.name).insert({})).error, refusal(r.updatable, 8));
        check(`${who} update ${r.name}`, (await client.from(r.name).update({ [r.col]: null }).is(r.col, null)).error, refusal(r.updatable, 4));
        check(`${who} delete ${r.name}`, (await client.from(r.name).delete().is(r.col, null)).error, refusal(r.updatable, 16));
      }
      // S-02 (2.0): the two history functions are every client's (CLIENT_FUNCTIONS); called with a null gladiator id they refuse
      // the call themselves (22023) before reading anything. Every other public function is refused for want of EXECUTE.
      const clientCallable = CLIENT_FUNCTIONS.map(f => f.slice('public.'.length, f.indexOf('(')));
      for (const fn of functions.filter(fn => fn.schema === 'public')) {
        const args = Object.fromEntries((fn.args as string[]).map(name => [name, null]));
        check(`${who} rpc ${fn.name}`, (await client.rpc(fn.name, args)).error, clientCallable.includes(fn.name) ? ['22023'] : ['42501']);
      }
      // Real writes aimed at the owner's own rows, which a granted privilege would have reached.
      check(`${who} raises the owner's money`, (await client.from('wallets').update({ money: 1_000_000_000 }).eq('gladiator_id', f.gid)).error, ['42501']);
      check(`${who} grants the owner an item`, (await client.from('item_instances').insert({ id: randomUUID(), gladiator_id: f.gid, item: {} })).error, ['42501']);
      check(`${who} deletes the owner's receipts`, (await client.from('operation_receipts').delete().eq('gladiator_id', f.gid)).error, ['42501']);
      check(`${who} creates a character as the owner`, (await client.rpc('create_gladiator',
        { actor_id: f.owner.id, operation_id: randomUUID(), input: { command: creation('Forged ' + who.slice(0, 5)) } })).error, ['42501']);
      // Exposure: the Data API does not serve the private schema, so no private table or function is reachable at all.
      for (const r of relations.filter(r => r.schema === 'private')) {
        check(`${who} exposure private.${r.name}`, (await client.schema('private').from(r.name).select('*')).error, ['PGRST106']);
      }
      for (const fn of functions.filter(fn => fn.schema === 'private')) {
        check(`${who} exposure rpc private.${fn.name}`, (await client.schema('private').rpc(fn.name, {})).error, ['PGRST106']);
      }
    }
    expect(unexpected).toEqual([]);
    expect(await contents()).toEqual(before);
  });

  it('keeps seeds, plans and snapshots unreadable even by their owner', { timeout: 60_000 }, async () => {
    const f = await fighter(), marker = `matrix-secret-${randomUUID()}`;
    const slot = Math.floor(Date.now() / 4_800_000) - 1, activityId = randomUUID();
    await sql`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,published_at_ms)
      values(${activityId},${f.gid},${slot},${slot * 4_800_000},${(slot + 1) * 4_800_000},'{"kind":"expedition","expeditionId":"woodland"}',
        'expedition','active',${slot * 4_800_000})`;
    // The private inputs of that activity, each carrying the marker: its snapshot and seed, its expedition plan, a job's input
    // and seed, an Arena assignment's seed, and a queued build's preparation snapshot.
    await sql`insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version)
      values(${activityId},${sql.json({ marker, kind: 'snapshot' })},${marker + ':activity-seed'},'v1')`;
    await sql`insert into private.expedition_plans(activity_id,plan) values(${activityId},${sql.json({ marker, kind: 'plan' })})`;
    await sql`insert into private.jobs(kind,dedupe_key,slot_index,gladiator_id,activity_id,input,seed,rules_version,due_at_ms,status)
      values('simulation',${'matrix:' + randomUUID()},${slot},${f.gid},${activityId},${sql.json({ marker, kind: 'input' })},
        ${marker + ':job-seed'},'v1',${slot * 4_800_000},'completed')`;
    const [{ pair }] = await sql`insert into private.jobs(kind,dedupe_key,slot_index,input,rules_version,due_at_ms,status)
      values('pair',${'matrix-pair:' + randomUUID()},${slot},'{}','v1',0,'completed') returning id as pair`;
    await sql`insert into private.arena_assignments(battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms)
      values(${'matrix:' + randomUUID()},${pair},${slot},'bronze',0,'human',${marker + ':arena-seed'},${sql.json({ marker, gladiatorIds: [f.gid] })},0)`;
    await sql`insert into private.pending_build_preparations(gladiator_id,operation_id,snapshot,stamina_maximum,received_at_ms)
      values(${f.gid},${randomUUID()},${sql.json({ marker, kind: 'build' })},104,0)`;
    const [{ planted }] = await sql`select (select count(*) from private.activity_snapshots where seed like ${marker + '%'})
      + (select count(*) from private.expedition_plans where plan->>'marker' = ${marker})
      + (select count(*) from private.jobs where seed like ${marker + '%'})
      + (select count(*) from private.arena_assignments where seed like ${marker + '%'})
      + (select count(*) from private.pending_build_preparations where snapshot->>'marker' = ${marker}) as planted`;
    expect(Number(planted)).toBe(5);

    // The owner reads every public relation the catalog lets a signed-in player read, page by page, and never sees the marker.
    const seen = Object.values(await readAll(f.owner.client, await signedInReadable())).join('');
    expect(seen).toContain(f.gid);
    expect(seen).toContain(activityId);
    expect(seen).not.toContain(marker);
    // Even their owner cannot name the private tables (exposure), and no client role holds any privilege on any of them.
    for (const t of ['activity_snapshots', 'expedition_plans', 'jobs', 'arena_assignments', 'pending_build_preparations']) {
      expect((await f.owner.client.schema('private').from(t).select('*')).error?.code, t).toBe('PGRST106');
    }
    expect(await sql`select c.relname from pg_class c where c.relnamespace='private'::regnamespace and c.relkind in ('r','v','m','p','f')
      and (has_any_column_privilege('authenticated', c.oid, 'SELECT') or has_any_column_privilege('anon', c.oid, 'SELECT'))`).toEqual([]);
  });

  it("never shows one account another owner's private state", { timeout: 60_000 }, async () => {
    const owner = await fighter(), other = await fighter();
    // Creation writes no activity, fee reservation, pending build item or cosmetic, so each gladiator gets one of each, as a
    // published activity, a queued build (its held fee and its reserved starter item, under one operation) and a bought
    // banner would write them. resetIdentity's truncate removes them before the next case.
    const slot = Math.floor(Date.now() / 4_800_000) - 1;
    // Game messages (M25): one public message, and a read mark for each fighter (message_reads is owner-only, so each account's read of it
    // must hold its own account id and never the other's).
    const [{ message }] = await sql`select private.post_message('admin','Matrix note','Matrix note','[{"p":"Matrix note"}]'::jsonb,null) as message`;
    const seed = async (gid: string, ownerId: string) => {
      const activityId = randomUUID(), operationId = randomUUID();
      await sql`insert into public.message_reads(owner_id,message_id,read_at_ms) values(${ownerId},${message},0)`;
      // Notifications (M25): and a "seen up to" mark for each, owner-only like the read marks (so its read by its owner holds the account id).
      await sql`insert into public.notification_marks(owner_id,seen_ms) values(${ownerId},0)`;
      await sql`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,published_at_ms)
        values(${activityId},${gid},${slot},${slot * 4_800_000},${(slot + 1) * 4_800_000},'{"kind":"rest"}','rest','active',${slot * 4_800_000})`;
      await sql`insert into public.reservations(gladiator_id,operation_id,money,renown,status) values(${gid},${operationId},10,0,'held')`;
      const [{ item }] = await sql`select id as item from public.item_instances where gladiator_id=${gid} order by id limit 1`;
      await sql`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${item},${gid},${operationId})`;
      await sql`insert into public.owned_cosmetics(gladiator_id,catalog_id,catalog_version,binding) values(${gid},'banner','v1','bound')`;
      // Task 23.8: a rest at home, as boundary phase 3 writes it.
      await sql`insert into public.character_rests(gladiator_id,since_slot,through_slot) values(${gid},${slot},${slot})`;
      // Titles (M28): a counter, an earned title and an ownership-history row, owner-only like the builds (a counting trigger
      // may already have written some of them).
      await sql`insert into public.title_counters(gladiator_id,counter,value) values(${gid},'trainings',10) on conflict do nothing`;
      await sql`insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source) values(${gid},'tiro',0,'result')
        on conflict do nothing`;
      await sql`insert into public.item_firsts(gladiator_id,catalog_id,first_at_ms) values(${gid},'sword:1:common',0) on conflict do nothing`;
      // Patch 1.9 (M34): a feedback row (owner-only by account; its readable columns hold no id, so its text names the account) and a
      // gear sale's snapshot (owner-only by gladiator) with the sale's receipt.
      const [{ report }] = await sql`insert into public.feedback(owner_id,gladiator_id,category,text,created_at_ms)
        values(${ownerId},${gid},'idea',${'Matrix feedback from ' + ownerId},0) returning id as report`;
      // 2.0.9 (SQL76): a follow-up on it (owner-only by account; its readable columns hold no account id either, so its text names it).
      await sql`insert into public.feedback_follow_ups(feedback_id,owner_id,n,text,created_at_ms) values(${report},${ownerId},1,${'Matrix follow-up from ' + ownerId},0)`;
      const receipt = randomUUID();
      await sql`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
        values(${ownerId},${randomUUID()},${receipt},${gid},'{"kind":"sell-item"}',${Buffer.from('matrix')},'{"ok":true}')`;
      await sql`insert into public.npc_sales(gladiator_id,item_id,item,price,sold_at_ms,sale_receipt_id)
        select ${gid},x.id,i.item||jsonb_build_object('id',x.id::text,'reservation',null),10,0,${receipt}
        from public.item_instances i cross join (select gen_random_uuid() as id) x where i.gladiator_id=${gid} order by i.id desc limit 1`;
      // Patch 2.0 (M39): a daily-reward streak row (owner-only by gladiator) with that claim's receipt.
      const claimed = randomUUID();
      await sql`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
        values(${ownerId},${randomUUID()},${claimed},${gid},'{"kind":"claim-daily-reward"}',${Buffer.from('matrix')},'{"ok":true}')`;
      await sql`insert into public.daily_rewards(gladiator_id,claim_day,streak_day,receipt_id) values(${gid},0,1,${claimed})`;
      // Patch 2.0.3 (M56): a welcome gift row (owner-only by gladiator) with its claim's receipt.
      const gifted = randomUUID();
      await sql`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
        values(${ownerId},${randomUUID()},${gifted},${gid},'{"kind":"claim-welcome-gift"}',${Buffer.from('matrix')},'{"ok":true}')`;
      await sql`insert into public.welcome_gifts(gladiator_id,claimed_at_ms,receipt_id) values(${gid},0,${gifted})`;
      // Patch 2.0 (M40): a stamina potion day row (owner-only by gladiator).
      await sql`insert into public.stamina_potion_days(gladiator_id,game_day,drunk) values(${gid},0,1)`;
      // Patch 2.0 (M40, SQL34 Task 9b): the health potions its activity set aside for its fights (owner-only by gladiator).
      await sql`insert into public.potion_set_asides(activity_id,gladiator_id,units) values(${activityId},${gid},2)`;
      // 2.0 balance (M41, SQL35 section 6): the free attribute reset its gladiator was granted at the rules switch (owner-only by gladiator).
      await sql`insert into public.attribute_resets(gladiator_id,granted_at_ms) values(${gid},0)`;
      // Task 16 fix round 1 (M41, SQL35 section 7): a demotion notice of a v3 season close (owner-only by gladiator).
      await sql`insert into public.league_demotion_notices(gladiator_id,season_index,from_league,to_league,wins,bouts,demoted_at_ms)
        values(${gid},0,'silver','bronze',20,60,0)`;
      // And a team reply to that account, as review_feedback posts one (the operator writes it here): its recipient's alone.
      await sql`insert into public.game_messages(kind,title,preview,body,published_at_ms,recipient_id)
        values('team-reply','Answer to your idea','Thanks.','[{"p":"Thanks."}]',0,${ownerId})`;
      // 2.0 payments (SQL36 section 1): a paid PayPal order and its entitlement (owner-only by account). The order's readable columns
      // hold no account id, so its id joins the ids its owner must see (as an activity's does).
      const orderId = randomUUID();
      await sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
        values(${orderId},${ownerId},'camp-dog',399,'USD','fake','created',0,0)`;
      await sql`update public.payment_orders set status='paid', paid_at_ms=0 where id=${orderId}`;
      await sql`insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms) values(${ownerId},'camp-dog',1,'paypal',${orderId},0)`;
      // 2.0.4 (SQL70): an unused dye unit bought with renown and a used color (both owner-only by account; their reads hold its id).
      await sql`insert into public.dye_stock(owner_id,color,source,granted_receipt_id,granted_at_ms) values(${ownerId},'gold','renown',${randomUUID()},0)`;
      await sql`insert into public.dye_colors(owner_id,color,ends_at_ms) values(${ownerId},'gold',0)`;
      // 2.0 PvE to level 30 (SQL42): an activation's private adjustment record for this gladiator (owner-only by gladiator).
      await sql`insert into public.pve30_adjustments(gladiator_id,adjustment) values(${gid},${sql.json({
        oldLevel: 31, oldEarned: 150, adjustedAllocation: false, removedGear: false, canceledBuild: false })})`;
      // 2.0.9 (SQL76): an expired listing's history row, closed now (owner-only by account, in the 90-day window). Its readable columns
      // hold no account or gladiator id, so the listing's id joins the ids its owner must see (as an order's does).
      const listingId = randomUUID();
      await sql`insert into private.market_listings(id,seller_gladiator_id,item_id,price,listed_at_ms,expires_at_ms,status)
        values(${listingId},${gid},${randomUUID()},20,private.planning_now_ms()-1000,private.planning_now_ms(),'expired')`;
      await sql`insert into public.market_history(listing_id,owner_id,seller_gladiator_id,item,price,received,status,listed_at_ms,closed_at_ms)
        values(${listingId},${ownerId},${gid},null,20,null,'expired',private.planning_now_ms()-1000,private.planning_now_ms())`;
      return [activityId, orderId, listingId];
    };
    const [ownerActivities, otherActivities] = [await seed(owner.gid, owner.owner.id), await seed(other.gid, other.owner.id)];
    // Patch 2.0.5 (SQL72, M63): gifts are rows of no account, so each account gets one only it may claim, whose id joins its own
    // ids: the owner's (open, for gladiators created before the other's) and the other's (open to all, claimed by the owner). Each
    // also holds a claim (gift_claims, owner-only by gladiator), the other's of a closed gift. Removed in `finally`.
    const tag = randomUUID().slice(0, 8);
    const [ownerGift, otherGift, closedGift] = [`matrix-mine-${tag}`, `matrix-theirs-${tag}`, `matrix-closed-${tag}`];
    const [{ cut }] = await sql`select created_at_ms::text as cut from public.gladiators where id=${other.gid}`;
    // Strictly earlier than the cut, whatever the two creations' milliseconds.
    await sql`update public.gladiators set created_at_ms=least(created_at_ms,${cut}::bigint-1) where id=${owner.gid}`;
    const claimGift = async (giftId: string, gid: string, ownerId: string) => {
      const receipt = randomUUID();
      await sql`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
        values(${ownerId},${randomUUID()},${receipt},${gid},'{"kind":"claim-gift"}',${Buffer.from('matrix')},'{"ok":true}')`;
      await sql`insert into public.gift_claims(gift_id,gladiator_id,claimed_at_ms,receipt_id) values(${giftId},${gid},0,${receipt})`;
    };
    await sql`insert into public.gifts(id,title,message,gold,health_potions,stamina_potions,refill_stamina,opens_at_ms,closes_at_ms,created_before_ms)
      values(${ownerGift},'Matrix gift','Matrix gift',1,0,0,false,0,4102444800000,${cut}::bigint),
        (${otherGift},'Matrix gift','Matrix gift',1,0,0,false,0,4102444800000,null),(${closedGift},'Matrix gift','Matrix gift',1,0,0,false,0,1,null)`;
    try {
      await claimGift(otherGift, owner.gid, owner.owner.id);
      await claimGift(closedGift, other.gid, other.owner.id);
      // Every relation a signed-in player may read that is not an open projection: the owner-filtered state.
      // M34: game_messages is OPEN for its broadcasts but holds each recipient's team replies too, so it is probed as owner state.
      // 2.0 payments: the price list and checkout switch (SIGNED_IN_OPEN) are every signed-in player's and hold no account's rows.
      const owned = (await signedInReadable()).filter(r => (!OPEN.includes(r.name) || (RECIPIENT_ROWS as readonly string[]).includes(r.name))
        && !(SIGNED_IN_OPEN as readonly string[]).includes(r.name));
      expect(owned.length).toBeGreaterThan(0);
      const holding = (read: Record<string, string>, ids: string[]) =>
        Object.entries(read).filter(([, text]) => ids.some(id => text.includes(id))).map(([name]) => name).sort();
      const names = owned.map(r => r.name).sort();
      // Each relation's own read holds an id of its reader (account, gladiator, activity or gift), relation by relation, so the
      // absence below is never vacuous: a relation that returns nothing to its owner fails here by name.
      const ownerIds = [owner.owner.id, owner.gid, ...ownerActivities, ownerGift];
      const otherIds = [other.owner.id, other.gid, ...otherActivities, otherGift];
      const mine = await readAll(owner.owner.client, owned);
      expect(holding(mine, ownerIds), 'relations whose read by their owner holds no owner id').toEqual(names);
      const theirs = await readAll(other.owner.client, owned);
      expect(holding(theirs, otherIds), 'relations whose read by the other account holds none of its own ids').toEqual(names);
      // The other account reads, from no relation, any id of the owner's.
      expect(holding(theirs, ownerIds), "relations that showed the other account the owner's ids").toEqual([]);
    } finally {
      await sql`delete from public.gift_claims where gift_id in (${ownerGift},${otherGift},${closedGift})`;
      await sql`delete from public.gifts where id in (${ownerGift},${otherGift},${closedGift})`;
    }
  });
});
