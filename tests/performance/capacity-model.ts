import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { WORKER_LIMITS } from '../../supabase/functions/_shared/backend/jobs.ts';

// Task 23.3: the arithmetic from a measured accelerated run to monthly figures against the free-tier budgets (spec §12,
// Global Constraints). Pure functions; tests/performance/capacity-model.test.ts pins them, tests/db/capacity.test.ts feeds
// them the measured run, and docs/operations/release-evidence.md ("Lane A: capacity") shows the arithmetic.

const SLOT_MS = RULES_V1.clock.slotMs;
const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
const SLOT_MINUTES = SLOT_MS / MINUTE_MS;
/** The scheduler's dispatch ceiling (private.scheduler.max_dispatch_per_minute, checked by the DB test). */
export const DISPATCH_PER_MINUTE = 5;
/** The upper bound with all three bag-slot entitlements from SQL36. */
export const MAX_INVENTORY_ITEMS = 90;

/**
 * Retention windows in slots (14-operations.sql's retention matrix): seven-day detail, ninety-day summaries, the 48-hour
 * dispatch log and the 30-day operations log. Receipts, settled slots, checkpoints and season archives are permanent.
 */
export const RETENTION = Object.freeze({
  detailSlots: RULES_V1.retention.replayMs / SLOT_MS,
  summarySlots: RULES_V1.retention.summaryMs / SLOT_MS,
  dispatchLogSlots: 172_800_000 / SLOT_MS,
  operationsEventSlots: 2_592_000_000 / SLOT_MS,
  slotsPerDay: DAY_MS / SLOT_MS,
});
/** pg_cron's seven-day run log: coordination every minute, cleanup every hour, and payment reconciliation every ten minutes. */
const CRON_ROWS_KEPT = 7 * (24 * 60 + 24 + 24 * 6);

/** The most v1 tournament slots (Wednesdays and Saturdays) any run of `days` consecutive days contains. */
export function tournamentsIn(days: number): number {
  let most = 0;
  for (let start = 0; start < 7; start++) {
    let count = 0;
    for (let d = 0; d < days; d++) if ((RULES_V1.tournament.utcWeekdays as readonly number[]).includes((start + d) % 7)) count++;
    most = Math.max(most, count);
  }
  return most;
}
/** A 30-day and a 31-day month: their slots, the dispatch ceiling (5 a scheduled minute) and the most tournament slots. */
export const MONTHS = Object.freeze([30, 31].map(days => Object.freeze({ days, slots: days * RETENTION.slotsPerDay,
  dispatchCeiling: days * 24 * 60 * DISPATCH_PER_MINUTE, tournaments: tournamentsIn(days) })));
/** A week of slots, two of them tournament slots: the weights of a regular and a tournament slot in an average slot. */
const WEEK_SLOTS = 7 * RETENTION.slotsPerDay;
const WEEK_TOURNAMENTS = RULES_V1.tournament.utcWeekdays.length;
const weighted = (regular: number, tournament: number) => ((WEEK_SLOTS - WEEK_TOURNAMENTS) * regular + WEEK_TOURNAMENTS * tournament) / WEEK_SLOTS;

/** Task 23.2: steady-state publication of a 50-character boundary (held and cleared windows), about 61.4 s. */
export const STEADY_PUBLICATION_MS = 61_400;
/** Spec §10.4: normal boundary processing within two minutes at 50 characters. */
export const BOUNDARY_TARGET_MS = 120_000;
/** Supabase's default statement timeout for the anon role (visitors read as anon): the hard limit of a public read. */
const ANON_STATEMENT_TIMEOUT_MS = 3_000;
/**
 * The budgets. Database: 500 MB as private.health_report counts it (524,288,000 bytes; Avi's decision, 2026-10-19, Task 23.7;
 * the report warns from 80 %, 400 MB, on the physical size). Egress: 3 GB taken as 3 × 10⁹
 * bytes, the stricter reading. Invocations: 300,000 a month. Worker: cpuMs less 25 %. The season close must fit in what the
 * boundary target leaves after a steady publication, less 25 %. A standings read must stay far inside the anon statement
 * timeout: its plan at a tenth of it, its local Data API round trip at a quarter.
 */
export const BUDGETS = Object.freeze({
  databaseBytes: 524_288_000, egressBytes: 3_000_000_000, invocations: 300_000, workerMs: WORKER_LIMITS.cpuMs * 0.75,
  seasonCloseMs: Math.floor((BOUNDARY_TARGET_MS - STEADY_PUBLICATION_MS) * 0.75),
  standingsPlanMs: ANON_STATEMENT_TIMEOUT_MS / 10, standingsReadMs: ANON_STATEMENT_TIMEOUT_MS / 4,
  /** A budget used above this share is a named risk with a mitigation; above 1 it is a blocker for Avi. */
  riskShare: 0.8,
});
export const share = (used: number, budget: number) => used / budget;
/**
 * Task 23.7: the slots a job keeps its input and result. Cleanup's trim compacts the completed jobs of slots at or below the
 * checkpoint minus 19 (15-release.sql, M21), once an hourly tick reaches them; a tick's lag is under one 80-minute slot.
 */
export const JOB_PAYLOAD_SLOTS = 19 + 1;

export type Retention = 'detail' | 'summary' | 'permanent' | 'player' | 'season' | 'operational' | 'singleton';
/**
 * Every table of the public and private schemas with its retention class (14-operations.sql's retention matrix):
 * - detail: whole slots pruned seven days (126 slots) after they end (a job's payloads compacted after JOB_PAYLOAD_SLOTS);
 * - summary: pruned after ninety days (1,620 slots; the ledger, reservations and listings by time, which is the same span);
 * - permanent: one row per slot and character, never pruned (settled slots; receipts, a settlement receipt's result
 *   compacted at 90 days);
 * - player: bounded per character (account state, inventory up to 90 items, projections, at most 5 open listings);
 * - season: per season and character, kept forever (ratings, standings, archives, awards);
 * - operational: short windows (command attempts one hour, the dispatch log 48 hours, operations events 30 days);
 * - singleton: configuration rows.
 * `compactAfterSlots` replaces a row's measured size by `compactedBytesPerRow` once that many slots have passed.
 */
export const TABLE_CLASSES: Readonly<Record<string, { retention: Retention; windowSlots?: number; compactAfterSlots?: number }>> = Object.freeze({
  'private.activity_snapshots': { retention: 'detail' }, 'private.arena_assignment_sides': { retention: 'detail' },
  'private.arena_assignments': { retention: 'detail' }, 'private.arena_results': { retention: 'detail' },
  'private.bot_slot_duty': { retention: 'detail' },
  'private.boundary_members': { retention: 'detail' }, 'private.expedition_plans': { retention: 'detail' },
  'private.dungeon_runs': { retention: 'detail' }, 'private.dungeon_run_members': { retention: 'detail' },
  'private.raid_runs': { retention: 'detail' }, 'private.raid_run_members': { retention: 'detail' },
  'private.dungeon_results': { retention: 'detail' }, 'public.dungeon_fights': { retention: 'detail' },
  'private.job_attempts': { retention: 'detail' }, 'private.job_dependencies': { retention: 'detail' },
  'private.jobs': { retention: 'detail', compactAfterSlots: JOB_PAYLOAD_SLOTS },
  'private.tournament_bouts': { retention: 'detail' }, 'private.tournament_entries': { retention: 'detail' },
  'private.tournament_results': { retention: 'detail' }, 'private.tournaments': { retention: 'detail' }, 'public.activity_stages': { retention: 'detail' },
  'private.boundaries': { retention: 'summary' }, 'private.boundary_work': { retention: 'summary' }, 'public.activities': { retention: 'summary' },
  'public.recent_results': { retention: 'summary' }, 'public.reservations': { retention: 'summary' }, 'public.wallet_ledger': { retention: 'summary' },
  // Patch 1.9 (M37): one row per settled Arena bout or expedition (its league, fought time and destination), kept with its activity
  // and deleted with it at the 90-day pass (on delete cascade), like its public result.
  'public.result_details': { retention: 'summary' },
  'public.tournament_bout_results': { retention: 'summary', compactAfterSlots: RETENTION.detailSlots },
  'public.tournament_placements': { retention: 'summary' }, 'public.tournament_views': { retention: 'summary' },
  'private.settled_slots': { retention: 'permanent' },
  'public.operation_receipts': { retention: 'permanent', compactAfterSlots: RETENTION.summarySlots },
  'public.gladiators': { retention: 'player' }, 'public.builds': { retention: 'player' }, 'public.schedules': { retention: 'player' },
  'public.schedule_revisions': { retention: 'player' }, 'public.wallets': { retention: 'player' }, 'private.wallet_checkpoints': { retention: 'player' },
  // SQL48: one bounded rotation row and at most four dated override rows per character.
  'private.schedule_rotations': { retention: 'player' }, 'private.schedule_day_overrides': { retention: 'player' },
  'public.item_instances': { retention: 'player' }, 'public.owned_cosmetics': { retention: 'player' }, 'public.pending_build_items': { retention: 'player' },
  'private.pending_build_preparations': { retention: 'player' }, 'public.public_profiles': { retention: 'player' },
  'public.world_actors': { retention: 'player' }, 'private.market_listings': { retention: 'player' }, 'public.market_offers': { retention: 'player' },
  // Task 23.8: one signal per owner and one rest row per character that has rested.
  'private.owner_signals': { retention: 'player' }, 'public.character_rests': { retention: 'player' },
  // S-01 (2.0, M38): one free-change budget row per account that has changed its look, title or tournament entry (its game day and count).
  'private.free_changes': { retention: 'player' },
  // The action cap (2.0, SQL34 A1, M40): one row per account that has sent a receipted command (its game day and count).
  'private.command_days': { retention: 'player' },
  // M25: the operator's game messages (a handful of broadcasts, posted by hand and kept) and each account's read marks (at most one
  // per account and message, so bounded by the players and the messages: tiny, kept). Patch 1.9 (M34): the table also holds one
  // team reply per answered feedback, for its account only (an editor answers each by hand, at most one per feedback, and feedback
  // is at most 5 an account and game day), so it grows with the players, not per game slot: a player table.
  'public.game_messages': { retention: 'player' }, 'public.message_reads': { retention: 'player' },
  // M25: one "notifications seen up to" time per account that has asked, never more.
  'public.notification_marks': { retention: 'player' },
  // Patch 1.9 (M34): each account's feedback (at most 5 a game day, sent by hand: tiny, kept with the account), and each
  // gladiator's gear sales that can be bought back (only the latest game day it sold on: its next sale removes the older ones).
  'public.feedback': { retention: 'player' }, 'public.npc_sales': { retention: 'player' },
  // Patch 2.0 (M39): one daily-reward streak row per gladiator that has claimed (its last UTC day, streak day and receipt), updated
  // in place by each claim: one row per player, kept with the gladiator.
  'public.daily_rewards': { retention: 'player' },
  // Patch 2.0.3 (SQL64, M56): one row per gladiator that claimed its welcome gift.
  'public.welcome_gifts': { retention: 'player' },
  // Patch 2.0.5 (SQL72, M63): the gifts, one row per gift the operator adds by hand (a few a year, kept: configuration), and one
  // claim row per gladiator and gift claimed, kept with the gladiator.
  'public.gifts': { retention: 'singleton' }, 'public.gift_claims': { retention: 'player' },
  // Patch 2.0 (M40): one stamina-potion row per gladiator that has drunk (the game day of its last drink and how many that day),
  // updated in place by each drink: one row per player, kept with the gladiator.
  'public.stamina_potion_days': { retention: 'player' },
  // Patch 2.0 (M40, SQL34 Task 9b): the health potions an activity set aside at its cutoff, one row per activity, deleted at its
  // settlement; a gladiator has at most one unsettled fight activity, so at most one row per player at a time.
  'public.potion_set_asides': { retention: 'player' },
  // M26: the patch list and its features (a row per release, recorded by hand and kept; at most 20 features each): tiny, kept.
  'public.patches': { retention: 'singleton' }, 'public.patch_features': { retention: 'singleton' },
  // The two published documents and drafts, and the operator allowlist, do not grow per game slot.
  'public.game_info_reads': { retention: 'singleton' }, 'private.game_info_drafts': { retention: 'singleton' },
  'private.game_info_editors': { retention: 'singleton' },
  // S-06 (2.0, M38): one audit row per Game Info save, publish and feedback answer, each an editor's (or Claude's) action by hand;
  // tiny and kept (append-only).
  'private.game_info_audit': { retention: 'singleton' },
  // Titles, kept forever with the player: at most 38 titles (including the release award and two hand-given ones), 22 counters
  // and one ownership-history row per catalog id (132 today) per character. The release back-fill's one record.
  'public.gladiator_titles': { retention: 'player' }, 'public.title_counters': { retention: 'player' },
  'public.item_firsts': { retention: 'player' }, 'private.title_backfills': { retention: 'singleton' },
  'private.arena_ratings': { retention: 'season' }, 'public.arena_standings': { retention: 'season' }, 'public.season_standings': { retention: 'season' },
  // 2.0 balance (SQL35 section 5, M41): one league-state row per gladiator ever placed above Bronze or demoted (its cap, demotion and
  // promotion seasons, updated in place), and at most one demotion row per gladiator and season, written only for the bottom tenth of
  // a league's eligible members at a v3 season close: both kept with the player.
  'private.league_demotions': { retention: 'player' }, 'private.league_state': { retention: 'player' },
  // 2.0 balance (SQL35 section 6, M41): one free attribute reset per gladiator in camp at the rules switch (never one for a later
  // gladiator), granted once and marked used once, in place: at most one row per player, kept with the gladiator.
  'public.attribute_resets': { retention: 'player' },
  // Task 16 fix round 1 (SQL35 section 7): a v3 close's demotion marks (kept with the season archive) and each owner's notice.
  'public.season_demotions': { retention: 'season' }, 'public.league_demotion_notices': { retention: 'player' },
  // One last Arena meeting per human and fixed bot, at most five rows per human.
  'private.bot_arena_history': { retention: 'player' },
  // 2.0 payments (SQL36 section 1): an account's PayPal orders (at most 10 created a rolling day, bought by hand), each order's PayPal
  // record, and the entitlement ledger (at most one active entitlement per account, item and slot: 5 today), all kept with the player.
  'public.payment_orders': { retention: 'player' }, 'private.payment_provider_orders': { retention: 'player' },
  'public.entitlements': { retention: 'player' },
  // 2.0.4 (SQL70): an account's dye units (one row per dye bought, coded or in a pack, used once and kept) and its used colors (at
  // most 11 rows, one per color, updated in place), both kept with the player.
  'public.dye_stock': { retention: 'player' }, 'public.dye_colors': { retention: 'player' },
  // 2.0.7 (SQL74 A): each gladiator's words and coat for each of its pets (at most six rows, one per pet, updated in place), kept with
  // the player; and the pet each published trip took or left in camp (one row per expedition, Deep, dungeon or raid), removed with the
  // trip's replay by the seven-day retention pass (its activity's 90-day deletion cascades to any left).
  'public.pet_words': { retention: 'player' }, 'public.trip_pets': { retention: 'detail' },
  // 2.0.7 (SQL74 C): pet reports, at most five sent per account a game day by hand and closed by an editor by hand, kept with the
  // reporter and the reported gladiator; and one fox find per gladiator and UTC day it found the fox, kept with the gladiator (as
  // private.season_pass_days).
  'private.pet_reports': { retention: 'player' }, 'private.fox_finds': { retention: 'player' },
  // 2.0.9 (SQL76): an answered report's follow-ups (at most three per report, each written by hand after the team's answer), kept with
  // the report; and one history row per closed listing (at most five open listings a seller, each a week), removed with its listing
  // by the 90-day market purge, so bounded per seller as the listings are.
  'public.feedback_follow_ups': { retention: 'player' }, 'public.market_history': { retention: 'player' },
  // SQL36 section 7: verified PayPal events are kept 180 days. Refund/reversal markers stay permanently to block late grants.
  'private.payment_events': { retention: 'operational', windowSlots: 180 * RETENTION.slotsPerDay },
  'private.payment_reversals': { retention: 'permanent' },
  // SQL36 section 6: the coupon definitions and successful redemptions are kept; the failure counter applies to one UTC day.
  'private.coupons': { retention: 'permanent' }, 'private.coupon_redemptions': { retention: 'permanent' },
  'private.coupon_failures': { retention: 'operational', windowSlots: RETENTION.slotsPerDay },
  // SQL66 (2.0.3): bug and fix notices, at most 20 posted a UTC day (about 7,300 rows a year), kept for the owner tab's list.
  'private.game_notices': { retention: 'permanent' },
  // SQL37: at most 100 accepted friends, 20 sent plus 40 received open requests, and 500 blocks per account.
  'private.friend_links': { retention: 'player' }, 'private.friend_blocks': { retention: 'player' },
  // Up to one day awaiting acceptance and seven days keeping a replay. Send and cooldown events each last one day.
  'private.friend_spars': { retention: 'operational', windowSlots: 8 * RETENTION.slotsPerDay },
  'private.social_send_limits': { retention: 'operational', windowSlots: RETENTION.slotsPerDay },
  // SQL38: one upcoming afternoon plus a seven-day window for resolved parties and their invitations.
  'private.dungeon_parties': { retention: 'operational', windowSlots: 8 * RETENTION.slotsPerDay },
  'private.dungeon_party_members': { retention: 'operational', windowSlots: 8 * RETENTION.slotsPerDay },
  // SQL42: one future Deep booking with a replay window and one started attempt per owner and UTC week.
  'private.deep_bookings': { retention: 'operational', windowSlots: 8 * RETENTION.slotsPerDay },
  'private.deep_attempts': { retention: 'operational', windowSlots: 8 * RETENTION.slotsPerDay },
  // SQL50: dated reservations and their slot claims, weekly account limits, and permanent quest proof per gladiator.
  'private.raid_bookings': { retention: 'operational', windowSlots: 8 * RETENTION.slotsPerDay },
  'private.raid_slot_claims': { retention: 'operational', windowSlots: 2 },
  'private.raid_weeks': { retention: 'operational', windowSlots: 14 * RETENTION.slotsPerDay },
  'private.raid_quest_progress': { retention: 'player' },
  // SQL51: at most ten first clears per gladiator and at most one claim per owner per scheduled UTC week.
  'private.hard_mode_unlocks': { retention: 'player' },
  'private.hard_mode_dungeon_claims': { retention: 'player' },
  'private.pve30_activation': { retention: 'singleton' },
  'public.pve30_adjustments': { retention: 'player' },
  // SQL44: fixed settings and catalogs, one home and up to six placements per player, and 48-hour invitations.
  'private.home_settings': { retention: 'singleton' }, 'private.home_tiers': { retention: 'singleton' },
  'private.home_trophies': { retention: 'singleton' }, 'private.homes': { retention: 'player' },
  // At most one active/staged selection and four role presets and progress rows per gladiator.
  'private.pve_role_selection': { retention: 'player' }, 'private.pve_role_presets': { retention: 'player' },
  'private.pve_role_progress': { retention: 'player' },
  'private.home_placements': { retention: 'player' },
  'private.home_invites': { retention: 'operational', windowSlots: 2 * RETENTION.slotsPerDay },
  'private.season_awards': { retention: 'season' }, 'public.seasons': { retention: 'season' },
  'private.command_attempts': { retention: 'operational', windowSlots: 1 }, 'private.dispatch_log': { retention: 'operational', windowSlots: RETENTION.dispatchLogSlots },
  // S-03 (2.0, M38): the Game Info MCP credential's attempts of the last minute (at most 60; each call deletes those a minute old).
  'private.mcp_attempts': { retention: 'operational', windowSlots: 1 },
  // SQL36 section 7: the webhook budget's one-minute rolling window.
  'private.webhook_attempts': { retention: 'operational', windowSlots: 1 },
  'private.operations_events': { retention: 'operational', windowSlots: RETENTION.operationsEventSlots },
  // The operator registers at most five fixed bots, and their 630 routine cells are seeded once.
  'private.bots': { retention: 'singleton' }, 'private.bot_routines': { retention: 'singleton' },
  'private.coordinator': { retention: 'singleton' }, 'private.scheduler': { retention: 'singleton' }, 'private.retention_state': { retention: 'singleton' },
  'private.rules_versions': { retention: 'singleton' }, 'private.season_epoch': { retention: 'singleton' }, 'public.world_revision_state': { retention: 'singleton' },
  // One retained audit per economy activation, independent of player count and elapsed slots.
  'private.economy_switches': { retention: 'singleton' },
  // 2.0 balance (SQL35 section 1, M41): one record per rules switch (today only v3), likewise.
  'private.rules_switches': { retention: 'singleton' },
  // The cutover marker and operator registry are bounded configuration. Linked sign-up attribution expires at 90 days.
  'private.pioneer_launch': { retention: 'singleton' }, 'private.signup_source_codes': { retention: 'singleton' },
  'private.signup_sources': { retention: 'operational', windowSlots: RETENTION.summarySlots },
  'private.cosmetic_events': { retention: 'singleton' }, 'private.cosmetic_event_offers': { retention: 'singleton' },
  // At most three proof rows per player for each event, kept permanently when the player earned the title.
  'private.event_title_days': { retention: 'player' },
  // Season pass audit records are bounded at 28 UTC days and four cosmetic grants per owner and published pass.
  'private.season_pass_days': { retention: 'player' }, 'private.season_pass_reward_claims': { retention: 'player' },
  // The release definitions and normalized entitlement catalog only grow with operator-published content.
  'private.season_passes': { retention: 'singleton' }, 'private.season_pass_tracks': { retention: 'singleton' },
  'private.season_pass_milestones': { retention: 'singleton' }, 'private.entitlement_products': { retention: 'singleton' },
  // 2.0 payments (SQL36 section 1): the price list and the one-row checkout switch, changed by the operator only.
  'public.paid_catalog': { retention: 'singleton' }, 'public.payment_settings': { retention: 'singleton' },
});

/** Average JSON payload bytes for one shared run and one member's retained rows. */
export type DungeonPayloadBytes = {
  frozenRun: number; frozenPlan: number; fightLogs: number; memberSeat: number; simulationResult: number;
  ownerSummary: number; publicSummary: number; receiptSummary: number;
};

/** Peak retained payload bytes from repeated dungeon afternoons. Heap and index sizes are measured separately. */
export function projectDungeonPayload(bytes: DungeonPayloadBytes, runsPerAfternoon: number, membersPerAfternoon: number, slots: number) {
  const afternoons = (windowSlots: number) => Math.ceil(Math.min(slots, windowSlots) / 3);
  const detail = afternoons(RETENTION.detailSlots) * (runsPerAfternoon * (bytes.frozenRun + bytes.frozenPlan + bytes.fightLogs)
    + membersPerAfternoon * bytes.memberSeat);
  const simulationJobs = afternoons(JOB_PAYLOAD_SLOTS) * runsPerAfternoon * bytes.simulationResult;
  const summaries = afternoons(RETENTION.summarySlots) * membersPerAfternoon * (bytes.ownerSummary + bytes.publicSummary + bytes.receiptSummary);
  return { detail, simulationJobs, summaries, total: detail + simulationJobs + summaries };
}

/**
 * One table as measured: rows added by a regular slot and by a tournament slot (its boundary, reveals and settlement),
 * on-disk bytes per row (heap, TOAST and indexes, marginal over the empty table), the compacted size where it applies, and
 * the rows and bytes it held at the end of the run (used for player, season and singleton tables).
 */
export type TableMeasure = { regularRows: number; tournamentRows: number; bytesPerRow: number; compactedBytesPerRow?: number; rows: number; totalBytes: number };
/** Space autovacuum leaves in steady state (autovacuum_vacuum_scale_factor 0.2). */
export const BLOAT_ALLOWANCE = 1.2;
export type DatabaseMeasure = {
  players: number;
  /** The database without the game, cron, pg_net and Auth rows (catalogs, extensions, empty relations). */
  baselineBytes: number;
  slotsPerSeason: number;
  tables: Record<string, TableMeasure>;
  /** Bytes a season adds for the measured players (ratings, standings, archive, awards), when measured. */
  seasonBytes?: number;
  /** Extra player-table bytes for a full 90-item inventory per character, when measured. */
  inventoryAllowanceBytes?: number;
  system: { cronBytesPerRow: number; netBytes: number; authBytesPerPlayer: number };
  /**
   * Commands write a permanent receipt each (Task 22: command receipts are never deleted or compacted) and, at most, one
   * 90-day row beside it (a listing, a ledger row, a reservation or a superseded schedule revision).
   */
  commandReceipts: { perPlayerPerDay: number; bytesPerRow: number; summaryBytesPerRow?: number };
};

export type PhysicalBytes = { heap: number; indexes: number; toast: number };
export type PhysicalScalePoint = { afternoons: number; bytes: PhysicalBytes };

/** Physical growth per additional afternoon, with fixed relation pages removed by differencing. */
export function physicalAfternoonSlope(points: readonly PhysicalScalePoint[]) {
  if (points.length < 3) throw new Error('Expected two late physical growth intervals');
  const intervals = points.slice(1).map(({ afternoons, bytes }, i) => {
    const older = points[i];
    const span = afternoons - older.afternoons;
    if (span <= 0 || bytes.heap < older.bytes.heap || bytes.indexes < older.bytes.indexes || bytes.toast < older.bytes.toast) {
      throw new Error('Physical samples must grow monotonically');
    }
    return { heap: (bytes.heap - older.bytes.heap) / span, indexes: (bytes.indexes - older.bytes.indexes) / span,
      toast: (bytes.toast - older.bytes.toast) / span };
  });
  const [a, b] = intervals.slice(-2);
  const perAfternoon = { heap: Math.max(a.heap, b.heap), indexes: Math.max(a.indexes, b.indexes), toast: Math.max(a.toast, b.toast) };
  return { intervals, perAfternoon };
}

export type DungeonPhysicalMeasure = {
  runs: number; frozenPlanRawBytes: number; simulationPlanRawBytes: number;
  afternoon: Record<string, { full: PhysicalBytes; compacted?: PhysicalBytes }>;
  bots: { population: number; routineCells: number; roster: PhysicalBytes; duty: PhysicalBytes; arenaHistory: PhysicalBytes };
};
const physical = ({ heap, indexes, toast }: PhysicalBytes) => (heap + indexes + toast) * BLOAT_ALLOWANCE;

/** Replace a regular afternoon in every three slots with the measured 25 dungeon / 25 Rest afternoon. */
export function projectDungeonDatabase(base: DatabaseMeasure, sample: DungeonPhysicalMeasure, p95PlanBytes: number) {
  const slots = RETENTION.summarySlots;
  const afternoons = (window: number) => Math.ceil(Math.min(slots, window) / 3);
  const afternoonDeltaByTable: Record<string, number> = {};
  for (const [name, measurement] of Object.entries(sample.afternoon)) {
    const rule = TABLE_CLASSES[name];
    const kept = rule?.retention === 'detail' ? RETENTION.detailSlots
      : rule?.retention === 'summary' || rule?.retention === 'permanent' ? slots : undefined;
    if (kept === undefined) throw new Error(`No afternoon retention window for ${name}`);
    const old = base.tables[name];
    const legacyFull = (old?.regularRows ?? 0) * (old?.bytesPerRow ?? 0);
    const legacyCompact = (old?.regularRows ?? 0) * (old?.compactedBytesPerRow ?? old?.bytesPerRow ?? 0);
    const full = afternoons(Math.min(kept, rule.compactAfterSlots ?? kept));
    const compacted = afternoons(kept) - full;
    if (compacted && !measurement.compacted) throw new Error(`Missing compacted physical sample for ${name}`);
    afternoonDeltaByTable[name] = full * (physical(measurement.full) - legacyFull)
      + (measurement.compacted ? compacted * (physical(measurement.compacted) - legacyCompact) : 0);
  }
  const p95RawExtra = (size: number, window: number) => sample.runs * afternoons(window) * Math.max(0, p95PlanBytes - size);
  // Keep the measured compression and actual heap/index/TOAST for the observed plan. Charge the extra bytes at
  // uncompressed size, plus 10% for TOAST chunks and their index, and the same free-space allowance as the physical sample.
  const p95ExtraBytes = (p95RawExtra(sample.frozenPlanRawBytes, RETENTION.detailSlots)
    + p95RawExtra(sample.simulationPlanRawBytes, JOB_PAYLOAD_SLOTS)) * 1.1 * BLOAT_ALLOWANCE;
  const legacy = projectDatabase(base).at90Days;
  const rowBytes = (name: string) => base.tables[name]?.bytesPerRow ?? 0;
  // Up to four extra title rows and four new counters per human. Their retained rows are not in the legacy world.
  const titleBytes = base.players * 4 * (rowBytes('public.title_counters') + rowBytes('public.gladiator_titles'));
  // At 50 humans all five registered bots are off duty. At <45 humans the active bots keep the combined load under 50.
  // Charge five full player-state allowances as a bound on account, inventory and projection storage. The seeded routine
  // relation is already in the legacy singleton total; add only the measured roster, frozen duty and meeting-history rows.
  const botFixedBytes = sample.bots.population * (legacy.byClass.player / Math.max(base.players, 1) + base.system.authBytesPerPlayer);
  const botBytes = botFixedBytes + physical(sample.bots.roster) + physical(sample.bots.duty) + physical(sample.bots.arenaHistory);
  const measuredBytes = legacy.bytes + Object.values(afternoonDeltaByTable).reduce((sum, bytes) => sum + bytes, 0) + titleBytes + botBytes;
  return { legacyBytes: legacy.bytes, afternoonDeltaByTable, p95ExtraBytes, titleBytes, botBytes,
    routineCells: sample.bots.routineCells, routineBytesAlreadyCounted: legacy.byTable['private.bot_routines'] ?? 0,
    measuredBytes, benchmarkBytes: measuredBytes + p95ExtraBytes, budgetBytes: BUDGETS.databaseBytes };
}

/** The database after `slots` slots: every class at its retention window, permanent rows and seasons accumulated. */
export function projectDatabase(m: DatabaseMeasure) {
  const perSlot = (t: TableMeasure) => weighted(t.regularRows, t.tournamentRows);
  const sized = (t: TableMeasure, kept: number, compactAfter?: number) => {
    const rows = perSlot(t);
    if (compactAfter === undefined || t.compactedBytesPerRow === undefined) return rows * kept * t.bytesPerRow;
    return rows * (Math.min(kept, compactAfter) * t.bytesPerRow + Math.max(0, kept - compactAfter) * t.compactedBytesPerRow);
  };
  function atSlots(slots: number) {
    const byClass: Record<Retention | 'system' | 'commands', number> = { detail: 0, summary: 0, permanent: 0, player: 0, season: 0, operational: 0,
      singleton: 0, system: 0, commands: 0 };
    const byTable: Record<string, number> = {};
    for (const [name, t] of Object.entries(m.tables)) {
      const c = TABLE_CLASSES[name];
      if (!c) throw new Error(`unclassified table ${name}`);
      const bytes = c.retention === 'detail' ? sized(t, Math.min(slots, RETENTION.detailSlots), c.compactAfterSlots)
        : c.retention === 'summary' ? sized(t, Math.min(slots, RETENTION.summarySlots), c.compactAfterSlots)
          : c.retention === 'permanent' ? sized(t, slots, c.compactAfterSlots)
            : c.retention === 'operational' ? perSlot(t) * Math.min(slots, c.windowSlots ?? 1) * t.bytesPerRow
              : c.retention === 'season' ? 0 : t.totalBytes;
      byTable[name] = bytes;
      byClass[c.retention] += bytes;
    }
    const seasons = Math.ceil(slots / m.slotsPerSeason);
    byClass.season = m.seasonBytes === undefined
      ? Object.entries(m.tables).filter(([n]) => TABLE_CLASSES[n].retention === 'season').reduce((sum, [, t]) => sum + t.totalBytes, 0) * seasons
      : m.seasonBytes * seasons;
    byClass.player += m.inventoryAllowanceBytes ?? 0;
    byClass.system = m.baselineBytes + CRON_ROWS_KEPT * m.system.cronBytesPerRow + m.system.netBytes + m.players * m.system.authBytesPerPlayer;
    const commandsPerSlot = m.players * m.commandReceipts.perPlayerPerDay / RETENTION.slotsPerDay;
    byClass.commands = commandsPerSlot * (slots * m.commandReceipts.bytesPerRow
      + Math.min(slots, RETENTION.summarySlots) * (m.commandReceipts.summaryBytesPerRow ?? 0));
    const bytes = Object.values(byClass).reduce((sum, b) => sum + b, 0);
    return { slots, days: slots / RETENTION.slotsPerDay, bytes, byClass, byTable };
  }
  const atDays = (days: number) => atSlots(days * RETENTION.slotsPerDay);
  // Every window is full after 1,620 slots (90 days). From then on only permanent rows (at their compacted size), command
  // receipts and one season per 504 slots grow.
  const windowsFull = Math.max(RETENTION.detailSlots, RETENTION.summarySlots);
  const permanentPerSlot = Object.entries(m.tables).filter(([n]) => TABLE_CLASSES[n].retention === 'permanent')
    .reduce((sum, [, t]) => sum + perSlot(t) * (t.compactedBytesPerRow ?? t.bytesPerRow), 0)
    + m.players * m.commandReceipts.perPlayerPerDay / RETENTION.slotsPerDay * m.commandReceipts.bytesPerRow;
  const seasonPerSlot = (m.seasonBytes ?? Object.entries(m.tables).filter(([n]) => TABLE_CLASSES[n].retention === 'season')
    .reduce((sum, [, t]) => sum + t.totalBytes, 0)) / m.slotsPerSeason;
  const month = 30 * RETENTION.slotsPerDay;
  const permanentBytesPerMonth = Math.round(permanentPerSlot * month), seasonBytesPerMonth = Math.round(seasonPerSlot * month);
  // What an average slot writes before any pruning or compaction, by class (the run's measured rows at their measured size).
  const bytesPerSlotByClass: Partial<Record<Retention, number>> = {};
  for (const [name, t] of Object.entries(m.tables)) {
    const r = TABLE_CLASSES[name].retention;
    if (['detail', 'summary', 'permanent', 'operational'].includes(r)) bytesPerSlotByClass[r] = (bytesPerSlotByClass[r] ?? 0) + perSlot(t) * t.bytesPerRow;
  }
  const bytesPerSlot = Object.values(bytesPerSlotByClass).reduce((sum, b) => sum + b, 0);
  const at90Days = atDays(90), atOneYear = atDays(365);
  const growth = permanentBytesPerMonth + seasonBytesPerMonth;
  const monthsToBudget = growth > 0 ? 3 + Math.max(0, BUDGETS.databaseBytes - at90Days.bytes) / growth : null;
  return { windowsFull, atDays, bytesPerSlot, bytesPerSlotByClass, at90Days, atOneYear, steadyStateBytes: at90Days.bytes, permanentBytesPerMonth,
    seasonBytesPerMonth, monthsToBudget, budgetBytes: BUDGETS.databaseBytes };
}

/** Worker dispatches per slot (measured) plus player commands, each with its CORS preflight (no Access-Control-Max-Age). */
export function projectInvocations(perSlot: { regularPerSlot: number; tournamentPerSlot: number },
  a: { players: number; commandsPerPlayerPerDay: number; preflightPerCommand: number }) {
  const months = MONTHS.map(month => {
    const worker = (month.slots - month.tournaments) * perSlot.regularPerSlot + month.tournaments * perSlot.tournamentPerSlot;
    const commands = a.players * a.commandsPerPlayerPerDay * (1 + a.preflightPerCommand) * month.days;
    const total = worker + commands;
    return { days: month.days, slots: month.slots, tournaments: month.tournaments, worker, commands, total, ceiling: month.dispatchCeiling + commands,
      share: share(total, BUDGETS.invocations), ceilingShare: share(month.dispatchCeiling + commands, BUDGETS.invocations) };
  });
  return { perSlot: { ...perSlot, weighted: weighted(perSlot.regularPerSlot, perSlot.tournamentPerSlot) }, months, budget: BUDGETS.invocations };
}

export type Encoding = 'raw' | 'gzip' | 'brotli';
/** One read as the client makes it: its responses' body bytes (raw, gzip, brotli), request count and header bytes. */
export type ReadSize = Record<Encoding, number> & { requests: number; headerBytes: number };
export type RoleSizes = { visitor: ReadSize; player: ReadSize };
export type EgressMeasure = {
  reads: Record<string, RoleSizes>;
  /** Revision changes a 30-second poller sees in a regular slot, the arena entrants whose timeline the camp reads after minute
   * 60, and the share of extra re-reads when one tick's commits straddle a poll (1 + the measured tick work / 30 s). */
  regular: { changedMinutes: number; arenaEntrants: number; splitFactor: number };
  /** A tournament slot: its revision changes, the view reads of a viewer who watches it all, and every fought bout's log once. */
  tournament: { changedMinutes: number; viewReads: number; logBytes: Record<Encoding, number> };
  /**
   * Backend traffic, an estimate counted only if hosted egress includes Edge-to-API traffic (Task 24): the worker's own Data
   * API responses per slot, and per command the function's session lookup, owner-state read and RPC responses.
   */
  worker?: { regularPerSlot: Record<Encoding, number>; tournamentPerSlot: Record<Encoding, number>; perCommand: Record<Encoding, number> };
};
export type EgressAssumptions = { players: number; viewers: number; visibleMinutesPerDay: number; commandsPerPlayerPerDay: number; standingsOpenShare: number };

/**
 * Egress of one usage model a day and a month. A person with the camp visible `minutes` a day polls the revision every 30 s,
 * re-reads the world (and, a player, the owner state) at every revision change it sees, re-reads the standings shown while the
 * panel is open (`standingsOpenShare` of the time), reads every arena entrant's timeline once per slot whose minute-60 to
 * minute-80 window its session overlaps, and loads on entry the world, the seasons, a standings page, a results page, a
 * market page and a profile (a player also the owner state, its standing row and its own latest timeline). A player also
 * sends its commands and refreshes its session once a day. On a tournament day a person watches the share of the tournament
 * its session covers. Headers are counted uncompressed.
 */
export function projectEgress(m: EgressMeasure, a: EgressAssumptions) {
  const changesPerSlot = weighted(m.regular.changedMinutes, m.tournament.changedMinutes) + 1;
  const rereadsPerMinute = changesPerSlot / SLOT_MINUTES * m.regular.splitFactor;
  const size = (kind: string, role: 'visitor' | 'player', e: Encoding) => {
    const read = m.reads[kind]?.[role];
    return read ? read[e] + read.headerBytes : 0;
  };
  function perPerson(role: 'visitor' | 'player', minutes: number, e: Encoding) {
    const player = role === 'player';
    const s = (kind: string) => size(kind, role, e);
    const polls = minutes * 2 * s('revision');
    const rereads = minutes * rereadsPerMinute * (s('world') + (player ? s('owner') : 0) + a.standingsOpenShare * (s('standings') + (player ? s('standingOf') : 0)));
    const arena = (minutes + 20) / SLOT_MINUTES * m.regular.arenaEntrants * s('timelineArena');
    const entry = s('revision') + s('world') + s('seasons') + s('standings') + s('recent') + s('market') + s('profile')
      + (player ? s('owner') + s('standingOf') + s('timelineOwn') : 0);
    const commands = player ? a.commandsPerPlayerPerDay * s('command') + s('authRefresh') : 0;
    const coverage = Math.min(1, minutes / SLOT_MINUTES);
    const tournament = coverage * (m.tournament.viewReads * s('tournament') + m.tournament.logBytes[e]);
    return { day: polls + rereads + arena + entry + commands, tournament, parts: { polls, rereads, arena, entry, commands, tournament } };
  }
  const encodings: Encoding[] = ['raw', 'gzip', 'brotli'];
  function model(role: 'visitor' | 'player', people: number, minutes: number) {
    const per = Object.fromEntries(encodings.map(e => [e, perPerson(role, minutes, e)])) as Record<Encoding, ReturnType<typeof perPerson>>;
    const months = MONTHS.map(month => ({ days: month.days, ...Object.fromEntries(encodings.map(e =>
      [e, people * (month.days * per[e].day + month.tournaments * per[e].tournament)])) as Record<Encoding, number> }));
    return { people, minutesPerDay: minutes, perPersonDay: Object.fromEntries(encodings.map(e => [e, per[e].day])) as Record<Encoding, number>,
      perPersonTournament: Object.fromEntries(encodings.map(e => [e, per[e].tournament])) as Record<Encoding, number>,
      partsRaw: per.raw.parts, months };
  }
  const players = model('player', a.players, a.visibleMinutesPerDay);
  const viewers = model('visitor', a.viewers, a.visibleMinutesPerDay);
  const viewersAlwaysOn = model('visitor', a.viewers, 24 * 60);
  const worker = m.worker ? MONTHS.map(month => ({ days: month.days, ...Object.fromEntries(encodings.map(e =>
    [e, (month.slots - month.tournaments) * m.worker!.regularPerSlot[e] + month.tournaments * m.worker!.tournamentPerSlot[e]
      + a.players * a.commandsPerPlayerPerDay * month.days * m.worker!.perCommand[e]])) as Record<Encoding, number> })) : null;
  const sum = (...parts: ({ days: number } & Record<Encoding, number>)[][]) => MONTHS.map((month, i) => ({ days: month.days,
    ...Object.fromEntries(encodings.map(e => [e, parts.reduce((total, p) => total + p[i][e], 0)])) as Record<Encoding, number>,
    share: share(parts.reduce((total, p) => total + p[i].raw, 0), BUDGETS.egressBytes) }));
  // How many always-on visitors the raw budget leaves room for beside the players, in a 31-day month.
  const long = MONTHS[1];
  const alwaysOnViewerMonth = long.days * viewersAlwaysOn.perPersonDay.raw + long.tournaments * viewersAlwaysOn.perPersonTournament.raw;
  return { perRead: m.reads, inputs: { regular: m.regular, tournament: m.tournament }, changesPerSlot, rereadsPerMinute, players, viewers,
    viewersAlwaysOn, combined: { months: sum(players.months, viewers.months) },
    worker, combinedWithWorker: worker ? { months: sum(players.months, viewers.months, worker) } : null, budget: BUDGETS.egressBytes,
    alwaysOnViewersWithinBudget: alwaysOnViewerMonth > 0 ? Math.floor(Math.max(0, BUDGETS.egressBytes - players.months[1].raw) / alwaysOnViewerMonth) : null };
}
