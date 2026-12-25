import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActivityId, Attributes, ClassId, DungeonSiteId, EquipmentSlot, GladiatorId, LeagueId, Stance } from '@contracts/commands';
import type { ActivitySummary, BattleLog, CreditedRewards, EveningBoutSummary, ItemRarity, ItemTier, PartyBattleLog, PublicActivitySummary, RevealedStage, RevealedTimeline } from '@contracts/events';
import type { PveRoleXp } from '@contracts/roles';
import type { OpenGift, WelcomeGiftStatus } from '@contracts/reads';
import { rotationRestReason, type RotationRestReason } from '@contracts/rotations';
import type {
  BuyBackEntry, EarnedTitle, GameMessage, GameNotification, HistoryCounts, HistoryEntry, HistoryKind, HistoryPage, ItemInstance, MarketHistoryRow, MarketListing, MarketPage, MessageBlock, OwnFeedback, OwnFollowUp, OwnerState, PrestigeAward, PublicActor, PublicProfile, ResultsPage, RevisionState, SeasonView, StandingRow, StandingsPage,
  TournamentBout, TournamentEntrant, TournamentPlacement, TournamentView, WorldSnapshot,
} from '@contracts/reads';
import { validAppearance } from '@domain/appearance';
import { isSkinId } from '@domain/skins';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { DAY_MS } from '@domain/daily-reward';
import { isFeedbackCategory } from '@domain/feedback';
import { applyXp } from '@domain/inventory';
import { STAMINA_POTION } from '@domain/potions';
import { isElementProfile, isPveRole, isPveVersion, PVE_ABILITIES, PVE_ELEMENTS, type PveRole, type PveElementId } from '@domain/pve-profile';
import { RULES_V1 } from '@domain/rules-v1';
import { RULES_V4 } from '@domain/rules-v4';
import { TITLE_CATALOG, titleById } from '@domain/titles';
import { TOURNAMENT_BOUT_ID, TOURNAMENT_ID, tournamentRound } from '../tournament-id';
import { parseLiveNotices, type LiveNotice } from '../../features/shell/notices';
import { replayKept, tournamentEndsAtMs, tournamentReplayKept } from '../replay-retention';
import { patchSortKey, type PatchEntry } from '../patch';
import { ownerLooksOf, publicLooksOf, wornExtrasOf } from './looks';
import type { ReplayLook } from '../../game/replay-looks';

export class GatewayReadError extends Error {
  constructor(public readonly code: 'unavailable' | 'not-found' | 'unauthenticated' | 'expired' | 'replay-expired' | 'processing' | 'rate-limited') { super(code); }
}
/** A Data API answer's rows: a refusal of the session is `unauthenticated`, any other error `unavailable`, and no row `not-found`. */
export function checked<T>(result: { data: T | null; error: { code?: string } | null; status?: number }): NonNullable<T> {
  if (result.error) throw new GatewayReadError(result.status === 401 || result.status === 403 || ['PGRST301', 'PGRST302', 'PGRST303', '42501'].includes(result.error.code ?? '') ? 'unauthenticated' : 'unavailable');
  if (result.data === null) throw new GatewayReadError('not-found');
  return result.data as NonNullable<T>;
}
export async function readOwner(client: SupabaseClient): Promise<OwnerState> {
  const row = checked<{ state: OwnerState }>(await client.from('owner_state').select('state').maybeSingle());
  if (!row.state || typeof row.state !== 'object') throw new GatewayReadError('unavailable');
  const { settledTrainings: _unverified, ...state } = withInvitationsMark(withAttributeReset(withHealthPotionsSetAside(withStaminaPotions(withDailyReward(withBuyBack(withTitles({ ...row.state, looks: ownerLooksOf(row.state.looks),
    // 2.0.3 Potions place: the switch is on only when the server says true; an older server (no key) or a malformed value is off.
    autoStaminaPotions: row.state.autoStaminaPotions === true })))))));
  const running = state.processedSlotIndex, parts = RULES_V1.clock.phases.length;
  // A morning has no earlier slots. A mismatched current activity cannot supply a running-day count.
  if (!count(running) || running % parts === 0 || !state.currentActivity || Math.floor(state.currentActivity.startsAtMs / RULES_V1.clock.slotMs) !== running) return state;
  const dayStart = Math.floor(running / parts) * parts;
  try {
    const rows = checked(await client.from('activities').select('slot_index').eq('gladiator_id', state.gladiatorId)
      .eq('status', 'completed').eq('resolved_kind', 'training').gte('slot_index', dayStart).lt('slot_index', running).limit(parts).retry(false));
    const slots = Array.isArray(rows) ? rows.map(row => record(row) ? row.slot_index : null) : null;
    if (!slots || slots.length > running - dayStart || slots.some(slot => !count(slot) || slot < dayStart || slot >= running)
      || new Set(slots).size !== slots.length) return state;
    return { ...state, settledTrainings: { beforeSlotIndex: running, count: slots.length } };
  } catch {
    // History is optional. Its failure keeps the Schedule's per-part limit verdict unknown.
    return state;
  }
}
/** An older or malformed potion counter keeps the drink action hidden. */
/** 2.0.9 (SQL76, R2): an older server (no key) or a malformed invitations mark reads as the notifications mark. */
function withInvitationsMark(state: OwnerState): OwnerState {
  if (!state.inbox || count(state.inbox.invitationsSeenMs)) return state;
  return { ...state, inbox: { ...state.inbox, invitationsSeenMs: state.inbox.notificationsSeenMs } };
}
function withStaminaPotions(state: OwnerState): OwnerState {
  const { staminaPotions: raw, ...without } = state;
  if (!record(raw) || !count(raw.drunkToday) || raw.drunkToday > STAMINA_POTION.perGameDay
    || !count(raw.nextGameDayAtMs) || raw.nextGameDayAtMs % STAMINA_POTION.gameDayMs !== 0) return without;
  return { ...without, staminaPotions: { drunkToday: raw.drunkToday, nextGameDayAtMs: raw.nextGameDayAtMs } };
}
/** Task 9b: the health potions set aside for a fight, a whole number from 0; an older server's read (no key) or a malformed one is 0. */
function withHealthPotionsSetAside(state: OwnerState): OwnerState {
  const raw = state.healthPotionsSetAside;
  return { ...state, healthPotionsSetAside: count(raw) ? raw : 0 };
}
/**
 * 2.0 balance (M41): the free attribute reset, one of its three states, else null (none granted, an older server's read without the key, or
 * a malformed one: the build planner then shows Respec as before); its used time only with 'used', a whole number of ms, else null.
 */
function withAttributeReset(state: OwnerState): OwnerState {
  const raw = state.attributeReset, usedAtMs = state.attributeResetUsedAtMs;
  const attributeReset = raw === 'available' || raw === 'pending' || raw === 'used' ? raw : null;
  return { ...state, attributeReset, attributeResetUsedAtMs: attributeReset === 'used' && count(usedAtMs) ? usedAtMs : null };
}
/**
 * An older or malformed daily-reward read keeps the gift button hidden. A claim's potion keys (2.0.2, M50) may be absent (a receipt from
 * before M50); present, each must be a count like the others.
 */
function withDailyReward(state: OwnerState): OwnerState {
  const { dailyReward: raw, ...without } = state;
  if (!record(raw) || !count(raw.day) || raw.day < 1 || raw.day > 7 || typeof raw.missed !== 'boolean'
    || !count(raw.nextDayAtMs) || raw.nextDayAtMs % DAY_MS !== 0) return without;
  const claim = raw.claimed;
  if (claim !== null && (!record(claim) || claim.day !== raw.day
    || !(['gold', 'renown', 'salvage', 'salvageSoldFor', 'nextDayAtMs'] as const).every(key => count(claim[key]))
    || !(['staminaPotions', 'healthPotions', 'potionsSoldFor'] as const).every(key => claim[key] === undefined || count(claim[key])))) return without;
  return { ...without, dailyReward: raw as OwnerState['dailyReward'] };
}

/**
 * Patch 1.9 (M34): the owner's `buyBack` read defensively, as the titles are: a malformed list is `[]`, and a sale with a malformed id, item,
 * price or time is dropped (Buy back never sends what it cannot show). A read without the key (an older server, before M34) keeps it absent
 * (final fix wave): the client then hides Buy back (`buyBackSales` is undefined), since that server neither lists sales nor takes `buy-back`.
 */
function withBuyBack(state: OwnerState): OwnerState {
  const raw = (state as unknown as { buyBack?: unknown }).buyBack;
  if (raw === undefined) return state;
  const buyBack = Array.isArray(raw) ? raw.filter((entry): entry is BuyBackEntry => record(entry) && count(entry.saleId) && entry.saleId > 0 && record(entry.item)
    && typeof entry.item.id === 'string' && typeof entry.item.catalogId === 'string' && record(entry.item.stats) && count(entry.price) && count(entry.soldAtMs)
    && count(entry.expiresAtMs)) : [];
  return { ...state, buyBack };
}
const TITLE_SOURCES: readonly string[] = ['history', 'result', 'season', 'shop', 'market', 'sale', 'joined', 'award', 'release', 'season-pass'];
/** The shown title of a published id: the id when this client's catalog knows it, else null (a newer server's id, junk, an older server's missing key). */
export function knownTitleId(value: unknown): string | null {
  return typeof value === 'string' && titleById(value) ? value : null;
}
/** One held title, or null for a malformed row or an id this client does not know. A malformed `detail` reads as none. */
function earnedTitleOf(value: unknown): EarnedTitle | null {
  if (!record(value) || knownTitleId(value.id) === null || !count(value.earnedAtMs) || (value.activityId !== null && typeof value.activityId !== 'string')
    || typeof value.source !== 'string' || !TITLE_SOURCES.includes(value.source)) return null;
  const d = value.detail;
  const detail = record(d) && count(d.seasonIndex) && typeof d.league === 'string' && LEAGUES.includes(d.league) && (d.place === 1 || d.place === 2 || d.place === 3)
    ? { seasonIndex: d.seasonIndex, league: d.league as LeagueId, place: d.place as 1 | 2 | 3 } : null;
  return { id: value.id as string, earnedAtMs: value.earnedAtMs, activityId: value.activityId, source: value.source as EarnedTitle['source'], detail };
}
/**
 * The owner state with Patch 1.7's three keys read defensively (spec "Client"): a missing or malformed `titles` is `[]` (a malformed row
 * dropped), `wornTitle` is null unless it is a title the gladiator holds, and `titleProgress` keeps only its whole numbers from 0.
 */
function withTitles(state: OwnerState): OwnerState {
  const raw = state as unknown as { titles?: unknown; wornTitle?: unknown; titleProgress?: unknown };
  const titles = Array.isArray(raw.titles) ? raw.titles.map(earnedTitleOf).filter((t): t is EarnedTitle => t !== null) : [];
  const worn = knownTitleId(raw.wornTitle);
  const titleProgress: Record<string, number> = {};
  if (record(raw.titleProgress)) for (const [key, value] of Object.entries(raw.titleProgress)) if (count(value)) titleProgress[key] = value;
  return { ...state, titles, wornTitle: worn !== null && titles.some(t => t.id === worn) ? worn : null, titleProgress };
}
/** A public actor with its worn title read defensively: the id when this client knows it, else null. */
function withTitle(actor: PublicActor): PublicActor {
  const { looks, ...publicActor } = actor;
  const known = publicLooksOf(looks);
  return { ...publicActor, ...(known ? { looks: known } : {}), title: knownTitleId((actor as { title?: unknown }).title) };
}
/**
 * The revision read as this client reads it: the shared contract's `RevisionState` and the server's newest patch (`latest_patch`, M26;
 * Patch A spec, "Patch numbers and the changelog"), null unless it is a well-formed patch number, and the active rules version
 * (`rules_version`, M27; Patch 1.6 spec, "Client"): the column's text as it is (an unknown 'v3' too; `displayRules` words it), absent when
 * the row names none or a value that is not text. A client-side type: the shared contracts under supabase/functions/_shared do not
 * change, so the Edge functions need no deploy. Patch 2.0.3 (SQL66, M58): the live bug and fix notices (`notices`), the well-formed ones
 * only (`parseLiveNotices`: a malformed column gives none and never fails the read); absent from a gateway that reads none.
 */
export type RevisionRead = RevisionState & { latestPatch: string | null; rulesVersion?: string; notices?: LiveNotice[] };
export async function readRevision(client: SupabaseClient): Promise<RevisionRead> {
  const row = checked<{revision:string;server_now_ms:number;slot_index:number;published_slot_index:number|null;latest_patch:unknown;rules_version?:unknown;notices?:unknown}>(
    await client.from('world_revision').select('revision,server_now_ms,slot_index,published_slot_index,latest_patch,rules_version,notices').single());
  return { revision: row.revision, serverNowMs: Number(row.server_now_ms), slotIndex: Number(row.slot_index),
    publishedSlotIndex: row.published_slot_index === null || row.published_slot_index === undefined ? null : Number(row.published_slot_index),
    latestPatch: typeof row.latest_patch === 'string' && patchSortKey(row.latest_patch) !== null ? row.latest_patch : null,
    ...(typeof row.rules_version === 'string' ? { rulesVersion: row.rules_version } : {}), notices: parseLiveNotices(row.notices) };
}
/** A revision read as the world snapshot carries it: without the newest patch, the rules version and the notices, which the sync keeps on its own. */
export function revisionState({ latestPatch: _latest, rulesVersion: _rules, notices: _notices, ...state }: RevisionRead): RevisionState {
  return state;
}
export async function readWorld(client: SupabaseClient): Promise<WorldSnapshot> {
  // A concurrent commit between pages must not be labeled with an earlier revision.
  for (let attempt = 0; attempt < 3; attempt++) {
    const before = await readRevision(client), actors: PublicActor[] = [];
    let cursor: string | undefined;
    for (;;) {
      let query = client.from('world_actor_reads').select('gladiator_id,actor').order('gladiator_id').limit(50);
      if (cursor) query = query.gt('gladiator_id', cursor);
      const rows = checked(await query); actors.push(...rows.map(row => withTitle(row.actor as PublicActor)));
      if (rows.length < 50) break;
      cursor = rows.at(-1)!.gladiator_id;
    }
    const after = await readRevision(client);
    if (before.revision === after.revision) return { ...revisionState(after), actors };
  }
  throw new GatewayReadError('unavailable');
}
const LEAGUES: readonly string[] = ['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion'];
const BADGES: readonly string[] = ['gold', 'silver', 'bronze'];
/** One award from the profile projection (`seasonIndex` a number) as a PrestigeAward (`seasonId` text); anything else is `unavailable`. */
function prestigeAward(entry: unknown): PrestigeAward {
  const award = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
  const { seasonIndex, league, place, badge, title } = award;
  if (typeof seasonIndex !== 'number' || !Number.isSafeInteger(seasonIndex) || seasonIndex < 0 || typeof league !== 'string' || !LEAGUES.includes(league)
    || (place !== 1 && place !== 2 && place !== 3) || typeof badge !== 'string' || !BADGES.includes(badge) || (title !== null && title !== 'champion')) {
    throw new GatewayReadError('unavailable');
  }
  return { seasonId: String(seasonIndex), league: league as LeagueId, place, badge: badge as PrestigeAward['badge'], title };
}
/** A public profile; its prestige is the character's season awards, oldest season first (Task 21), mapped to `PrestigeAward`s. */
/** One equipped item as the public profile shows it (Task 11c): the fields a market listing shows, never its id, owner or origin. */
export type PublicGear = Pick<ItemInstance, 'catalogId' | 'catalogVersion' | 'tier' | 'rarity' | 'stats' | 'upgrade'>;
/** A gladiator's current build as the public profile shows it (Task 11c): never a queued one. */
export type PublicBuild = { stance: Stance; allocations: Attributes; equipment: Record<EquipmentSlot, PublicGear | null> };
/** Bouts against players, summed over every season and league as the standings count them. */
export type ArenaRecord = { wins: number; losses: number };
/**
 * The profile read as this client reads it (Task 11c, M26): the shared contract's `PublicProfile` and the current build, the creation
 * time and the Arena record over all seasons. A client-side type, as `RevisionRead`: the shared contracts do not change. Each is null
 * when it is missing (a database before M26) or malformed. `banner` (Patch 1.6, M27) is whether the gladiator owns the Arena banner:
 * true only for a published `true`, so a missing (before M27) or malformed value is false. `titlesEarned` (Patch 1.7, M28) is how many titles the
 * gladiator has earned: a whole number from 0, else 0 (Patch 1.7 spec, "Client"; ruling S5: on this client type, not on the shared `PublicProfile`).
 */
export type Achievements = { arenaWins: number; bestTournament: 1 | 2 | null; dungeonClears: number; expeditionsWon: number };
export type ProfileRead = PublicProfile & { build: PublicBuild | null; joinedAtMs: number | null; arenaRecord: ArenaRecord | null; banner: boolean; titlesEarned: number;
  titles: string[]; achievements: Achievements | null };
const STANCES: readonly string[] = ['offensive', 'balanced', 'defensive'];
const SLOTS: readonly EquipmentSlot[] = ['weapon', 'offHand', 'head', 'body', 'feet'];
const ATTRIBUTE_NAMES = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
const RARITIES: readonly string[] = ['common', 'uncommon', 'rare'];
// Every tier an item can have: catalog v1's 1, 5 and 10, and catalog v2's level-30 gear (15 to 30). Before 2026-12-07 only 1, 5 and 10
// passed, so a level-30 gladiator's whole build was dropped and the Showoff card showed None in every slot.
const ITEM_TIERS = [1, 5, 10, 15, 17, 20, 22, 25, 27, 30] as const satisfies readonly ItemTier[];
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
/** Five whole numbers from 0, or null. */
function attributesOf(value: unknown): Attributes | null {
  if (!record(value)) return null;
  const out = {} as Attributes;
  for (const key of ATTRIBUTE_NAMES) {
    const points = value[key];
    if (!count(points)) return null;
    out[key] = points;
  }
  return out;
}
/** An item's stats: finite non-negative numbers and an attribute bonus each (which may be fractional), or null. */
function statsOf(value: unknown): PublicGear['stats'] | null {
  if (!record(value) || !finite(value.damage) || !finite(value.armor) || !finite(value.weight) || !finite(value.intervalMs) || !record(value.attributes)) return null;
  const bonus = value.attributes, attributes = {} as Attributes;
  for (const key of ATTRIBUTE_NAMES) {
    if (!finite(bonus[key])) return null;
    attributes[key] = bonus[key] as number;
  }
  return { damage: value.damage, armor: value.armor, weight: value.weight, intervalMs: value.intervalMs, attributes };
}
/** One published item, or null for a malformed one. */
function gearOf(value: unknown): PublicGear | null {
  if (!record(value) || typeof value.catalogId !== 'string' || typeof value.catalogVersion !== 'string' || !(ITEM_TIERS as readonly unknown[]).includes(value.tier)
    || typeof value.rarity !== 'string' || !RARITIES.includes(value.rarity)) return null;
  const stats = statsOf(value.stats);
  if (value.upgrade !== undefined && (value.upgrade !== 1 && value.upgrade !== 2 && value.upgrade !== 3)) return null;
  return stats ? { catalogId: value.catalogId, catalogVersion: value.catalogVersion, tier: value.tier as ItemTier, rarity: value.rarity as ItemRarity, stats,
    ...(value.upgrade === undefined ? {} : { upgrade: value.upgrade as 1 | 2 | 3 }) } : null;
}
/** The published build, or null when any part of it is malformed (an unknown stance, a bad point, a missing or bad slot). */
export function publicBuildOf(value: unknown): PublicBuild | null {
  if (!record(value) || typeof value.stance !== 'string' || !STANCES.includes(value.stance) || !record(value.equipment)) return null;
  const allocations = attributesOf(value.allocations);
  if (!allocations) return null;
  const equipment = {} as Record<EquipmentSlot, PublicGear | null>;
  for (const slot of SLOTS) {
    if (!Object.hasOwn(value.equipment, slot)) return null;
    const item = value.equipment[slot];
    if (item === null) { equipment[slot] = null; continue; }
    const gear = gearOf(item);
    if (!gear) return null;
    equipment[slot] = gear;
  }
  return { stance: value.stance as Stance, allocations, equipment };
}
/** Earned ids only. Keep known titles alongside an ID from a newer catalog. */
export function publicTitlesOf(value: unknown): string[] {
  if (!Array.isArray(value) || value.some(id => typeof id !== 'string')) return [];
  return TITLE_CATALOG.filter(title => value.includes(title.id)).map(title => title.id);
}
function achievementsOf(value: unknown): Achievements | null {
  if (!record(value) || !count(value.arenaWins) || !count(value.dungeonClears) || !count(value.expeditionsWon)
    || (value.bestTournament !== null && value.bestTournament !== 1 && value.bestTournament !== 2)) return null;
  return { arenaWins: value.arenaWins, bestTournament: value.bestTournament, dungeonClears: value.dungeonClears, expeditionsWon: value.expeditionsWon };
}
export async function readProfile(client: SupabaseClient, id: GladiatorId): Promise<ProfileRead> {
  const { prestige, build, joinedAtMs, arenaRecord, banner, titlesEarned, titles, achievements, ...profile } = checked<{ profile: Omit<PublicProfile, 'prestige'> & { prestige: unknown; build?: unknown;
    joinedAtMs?: unknown; arenaRecord?: unknown; banner?: unknown; titlesEarned?: unknown; titles?: unknown; achievements?: unknown } }>(await client.from('public_profile_reads').select('profile').eq('gladiator_id', id).maybeSingle()).profile;
  if (!Array.isArray(prestige)) throw new GatewayReadError('unavailable');
  const wins = record(arenaRecord) ? arenaRecord.wins : undefined, losses = record(arenaRecord) ? arenaRecord.losses : undefined;
  return { ...profile, actor: withTitle(profile.actor), titlesEarned: count(titlesEarned) ? titlesEarned : 0, prestige: prestige.map(prestigeAward), build: publicBuildOf(build), joinedAtMs: count(joinedAtMs) ? joinedAtMs : null,
    arenaRecord: count(wins) && count(losses) ? { wins, losses } : null, banner: banner === true, titles: publicTitlesOf(titles), achievements: achievementsOf(achievements) };
}

type DungeonFightRef = NonNullable<RevealedStage['fight']>;
const dungeonIdOf = (value: unknown): DungeonSiteId | null =>
  typeof value === 'string' && Object.hasOwn(CATALOG_V2.dungeons, value) ? value as DungeonSiteId : null;
const fightOrdinal = (value: unknown): value is DungeonFightRef['ordinal'] => value === 1 || value === 2 || value === 3 || value === 4;
/** A run key is `dungeon:<slot>:<catalog id>[:hard][:challenge]:<positive run number>`. */
export function parseDungeonFightRef(runId: unknown, ordinal: unknown): DungeonFightRef | null {
  if (typeof runId !== 'string' || !fightOrdinal(ordinal)) return null;
  const match = /^dungeon:(0|[1-9]\d{0,15}):([a-z-]+)(?::hard)?(?::challenge)?:([1-9]\d{0,15})$/.exec(runId);
  return match && match[0] === runId && dungeonIdOf(match[2]) && count(Number(match[1])) && count(Number(match[3])) ? { runId, ordinal } : null;
}

function dungeonOutcome(value: unknown): NonNullable<PublicActivitySummary['dungeon']> | null {
  if (!record(value)) return null;
  const id = dungeonIdOf(value.id);
  return id && fightOrdinal(value.terminalFight) && typeof value.partyWon === 'boolean'
    ? { id, terminalFight: value.terminalFight, partyWon: value.partyWon,
      ...(value.dungeonMode === 'standard' || value.dungeonMode === 'challenge' ? { dungeonMode: value.dungeonMode } : {}),
      ...(value.difficulty === 'hard' ? { difficulty: 'hard' } : {}) } : null;
}

const RESULT_KINDS: readonly unknown[] = ['training', 'rest', 'expedition', 'arena', 'tournament', 'dungeon', 'deep'];
const RESULTS: readonly unknown[] = ['completed', 'victory', 'defeat'];
/** Public completions contain only outcome and replay metadata, even when a signed-in owner reads them. */
function publicCompletion(value: unknown): PublicActivitySummary | undefined {
  if (!record(value) || typeof value.activityId !== 'string' || !RESULT_KINDS.includes(value.resolvedKind)
    || !RESULTS.includes(value.result) || typeof value.success !== 'boolean' || !count(value.settledAtMs) || !record(value.replayExpiry)) return undefined;
  const expiry = value.replayExpiry;
  const replayExpiry: PublicActivitySummary['replayExpiry'] | null = expiry.state === 'expired' ? { state: 'expired' }
    : expiry.state === 'available' && count(expiry.expiresAtMs) ? { state: 'available', expiresAtMs: expiry.expiresAtMs } : null;
  if (!replayExpiry) return undefined;
  const { activityId, success, settledAtMs } = value;
  const resolvedKind = value.resolvedKind as PublicActivitySummary['resolvedKind'], result = value.result as PublicActivitySummary['result'];
  const dungeon = resolvedKind === 'dungeon' ? dungeonOutcome(value.dungeon) : null;
  const delve = resolvedKind === 'deep' && record(value.deep) ? value.deep : null;
  const depth = delve?.depth;
  return { activityId, resolvedKind, result, success, settledAtMs, replayExpiry,
    ...((depth === 15 || depth === 20 || depth === 25 || depth === 30)
      ? { deep: { depth, ...(delve?.difficulty === 'hard' ? { difficulty: 'hard' } : {}) } } : {}),
    ...(dungeon ? { dungeon } : {}), ...(resolvedKind === 'arena' && value.arenaMode === 'unranked' ? { arenaMode: 'unranked' } : {}) };
}

function timelineStage(stage: RevealedStage): RevealedStage {
  const { kind, fight, id, label, revealedAtMs, startedAtMs, endsAtMs } = stage;
  if (kind !== 'room' && kind !== 'major') return stage;
  const ref = parseDungeonFightRef(fight?.runId, fight?.ordinal);
  // Room and major stages keep only a pointer. No fight data is loaded or copied into the timeline.
  return { id, kind, label, revealedAtMs, startedAtMs, endsAtMs,
    ...(ref && (ref.ordinal === 4) === (kind === 'major') ? { fight: ref } : {}) };
}
/**
 * One activity's revealed timeline: its due stages and its public completion, which anyone may read. With `ownerSummary`
 * it also asks `activities` for the owner's credited summary; that table is owner-only, so a visitor's read must pass
 * `false` (the denial would fail the whole read) and never has a summary. The option is required, so no caller gets
 * either behavior by omission.
 */
export async function readTimeline(client: SupabaseClient, id: ActivityId, options: { ownerSummary: boolean }): Promise<RevealedTimeline> {
  const clock = await readRevision(client);
  const result: RevealedTimeline = { activityId: id, serverNowMs: clock.serverNowMs, visibleThroughMs: clock.serverNowMs, stages: [] };
  let ordinal = -1;
  for (;;) {
    const rows = checked(await client.from('visible_events').select('ordinal,stage').eq('activity_id', id)
      .lte('reveal_at_ms', clock.serverNowMs).gt('ordinal', ordinal).order('ordinal').limit(50));
    result.stages.push(...rows.map(row => timelineStage(row.stage)));
    if (rows.length < 50) break;
    ordinal = rows.at(-1)!.ordinal;
  }
  const publicResult = await client.from('recent_results').select('summary').eq('activity_id', id).lte('reveal_at_ms', clock.serverNowMs).maybeSingle();
  if (publicResult.error) checked(publicResult);
  const completion = publicCompletion(publicResult.data?.summary);
  if (completion) result.completion = completion;
  if (!options.ownerSummary) return result;
  // This separate query remains owner-only through activities RLS; no privileged fallback.
  const owner = await client.from('activities').select('summary').eq('id', id).eq('status', 'completed').lte('settled_at_ms', clock.serverNowMs).maybeSingle();
  if (owner.error) checked(owner);
  if (owner.data?.summary) result.summary = owner.data.summary;
  return result;
}
/**
 * The results cursor `revealAtMs:activityId`: null for no cursor (absent, null or empty), and `unavailable` for anything
 * malformed, before a query is built from it. The fixture gateway applies the same rule.
 */
export function parseResultsCursor(cursor?: string | null): { time: string; id: string } | null {
  if (!cursor) return null;
  const match = typeof cursor === 'string' ? /^(\d{1,16}):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.exec(cursor) : null;
  if (!match || !Number.isSafeInteger(Number(match[1]))) throw new GatewayReadError('unavailable');
  return { time: match[1], id: match[2] };
}
/** A v3 Arena evening's public bouts (2.0, `result_details.bouts`): each bout's round and result, in round order. */
export type ResultBouts = { round: 1 | 2 | 3; result: 'victory' | 'defeat' }[];
const RESULT_BOUTS_PAGE = 50;
/** `result_details.bouts` as written (1 to 3 bouts, rounds 1, 2, 3 in order, each a victory or defeat), or null for anything else. */
export function resultBoutsOf(value: unknown): ResultBouts | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) return null;
  const bouts: ResultBouts = [];
  for (const [index, bout] of value.entries()) {
    if (!record(bout) || bout.round !== index + 1 || (bout.result !== 'victory' && bout.result !== 'defeat')) return null;
    bouts.push({ round: bout.round as 1 | 2 | 3, result: bout.result });
  }
  return bouts;
}
/** The options of the evening-bouts read, checked before any request: at most 50 activity ids (lowercased, deduped), else `unavailable`. */
export function parseResultBoutsRead(activityIds: readonly string[]): string[] {
  if (!Array.isArray(activityIds) || activityIds.length > RESULT_BOUTS_PAGE || activityIds.some(id => typeof id !== 'string' || !GLADIATOR_ID.test(id))) throw new GatewayReadError('unavailable');
  return [...new Set(activityIds.map(id => id.toLowerCase()))];
}
/**
 * 2.0: the public bouts of the Arena evenings among `activityIds` (at most 50), from `result_details` (readable by everyone once revealed):
 * the rows whose `bouts` are set, by activity id; a row whose bouts are not what settlement writes is left out.
 */
export async function readResultBouts(client: SupabaseClient, activityIds: readonly string[]): Promise<Map<string, ResultBouts>> {
  const ids = parseResultBoutsRead(activityIds);
  const found = new Map<string, ResultBouts>();
  if (ids.length === 0) return found;
  const rows = checked(await client.from('result_details').select('activity_id,bouts').in('activity_id', ids).not('bouts', 'is', null)
    .limit(RESULT_BOUTS_PAGE)) as unknown as { activity_id: unknown; bouts: unknown }[];
  for (const row of rows) {
    const bouts = resultBoutsOf(row.bouts);
    if (typeof row.activity_id === 'string' && bouts) found.set(row.activity_id.toLowerCase(), bouts);
  }
  return found;
}
export async function readRecent(client: SupabaseClient, cursor?: string): Promise<ResultsPage> {
  let query = client.from('recent_results').select('activity_id,gladiator_id,name,summary,reveal_at_ms')
    .order('reveal_at_ms', { ascending: false }).order('activity_id').limit(50);
  const after = parseResultsCursor(cursor);
  if (after) query = query.or(`reveal_at_ms.lt.${after.time},and(reveal_at_ms.eq.${after.time},activity_id.gt.${after.id})`);
  const rows = checked(await query);
  return { rows: rows.flatMap(row => {
    const summary = publicCompletion(row.summary);
    return summary ? [{ gladiatorId: row.gladiator_id, name: row.name, summary }] : [];
  }),
    nextCursor: rows.length === 50 ? `${rows.at(-1)!.reveal_at_ms}:${rows.at(-1)!.activity_id}` : null };
}
const MARKET_PAGE = 50;
/** A gladiator or activity id (a uuid, either case). */
export const GLADIATOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * The market read's options, checked before any query is built: the cursor `listedAtMs:listingId` follows the results
 * cursor's rules (none when absent, null or empty; `unavailable` when malformed), and a seller, when given, must be a
 * gladiator id (lowercased here; anything else is `unavailable`, so an empty one never widens to every seller). The fixture
 * gateway applies the same rules.
 */
export function parseMarketRead(cursor?: string | null, seller?: string | null): { after: { time: string; id: string } | null; seller: string | null } {
  const after = parseResultsCursor(cursor);
  if (seller === undefined || seller === null) return { after, seller: null };
  if (typeof seller !== 'string' || !GLADIATOR_ID.test(seller)) throw new GatewayReadError('unavailable');
  return { after, seller: seller.toLowerCase() };
}
/** The most gladiator ids one look read asks for (a battle has two participants; a tournament view may pass a few). */
export const MAX_LOOK_READ = 16;
/**
 * One public actor projection batch for up to `MAX_LOOK_READ` gladiators. Each returned row has a saved appearance
 * (null for the legacy body) and an effective skin (null for normal gear). Both fields default to null if absent or invalid.
 * IDs are normalized before querying the UUID column. An unknown gladiator is absent from the map.
 * The worn title goes to `onTitles` from the same request. Replays use their saved normal-appearance fallback if the read fails.
 * 2.0.4: the public looks object gives each fighter's worn extras (weapon skin, dyes with their end times, eyes), parsed as any
 * public look (`wornExtrasOf`); a row without one (an older projection) has no extras, so the replay draws the look as before.
 */
export async function readLooks(client: SupabaseClient, ids: readonly string[], onTitles?: (titles: Record<string, string | null>) => void): Promise<Map<string, ReplayLook>> {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === 'string' && GLADIATOR_ID.test(id)).map(id => id.toLowerCase()))].slice(0, MAX_LOOK_READ);
  const looks = new Map<string, ReplayLook>();
  if (wanted.length === 0) return looks;
  const rows = checked(await client.from('world_actor_reads').select('gladiator_id,appearance:actor->appearance,title:actor->>title,skin:actor->looks->>skin,looks:actor->looks').in('gladiator_id', wanted)
    .limit(wanted.length)) as unknown as { gladiator_id: string; appearance?: unknown; title?: unknown; skin?: unknown; looks?: unknown }[];
  const titles: Record<string, string | null> = {};
  for (const row of rows) {
    const appearance = validAppearance(row.appearance) ? row.appearance : null;
    const extras = row.looks !== null && typeof row.looks === 'object' && !Array.isArray(row.looks) ? { extras: wornExtrasOf(row.looks) } : {};
    looks.set(row.gladiator_id, { appearance, skin: isSkinId(row.skin) ? row.skin : null, ...extras });
    titles[row.gladiator_id] = knownTitleId(row.title);
  }
  // The same request carries the worn titles (Patch 1.7), so a replay page makes one read for both; an unknown id is no title.
  try { onTitles?.(titles); } catch { /* a consumer's failure never fails the looks */ }
  return looks;
}
/**
 * The options of the next-slot Rest read, checked before any query is built (the fixture gateway applies the same rule): a
 * gladiator id, which is returned lowercased, and a trip end that is a whole, non-negative time in milliseconds, so the next
 * slot's window `[tripEndMs + slot, tripEndMs + 2 slots)` stays a safe integer; anything else is `unavailable`.
 */
export function parseRestAfter(gladiatorId: GladiatorId, tripEndMs: number): { gladiatorId: GladiatorId; fromMs: number; toMs: number } {
  const slotMs = RULES_V1.clock.slotMs;
  if (typeof gladiatorId !== 'string' || !GLADIATOR_ID.test(gladiatorId) || typeof tripEndMs !== 'number' || !Number.isSafeInteger(tripEndMs) || tripEndMs < 0
    || !Number.isSafeInteger(tripEndMs + 2 * slotMs)) throw new GatewayReadError('unavailable');
  return { gladiatorId: gladiatorId.toLowerCase() as GladiatorId, fromMs: tripEndMs + slotMs, toMs: tripEndMs + 2 * slotMs };
}
/**
 * Whether the gladiator's next slot after a trip that ended at `tripEndMs` was a Rest: a public `recent_results` row (visitors
 * read it as `anon`) revealed in that slot, `[tripEndMs + slot, tripEndMs + 2 slots)`, whose summary's `resolvedKind` is `rest`.
 * The whole-trip replay ends with "Resting" only then. At most four rows are asked for and only their summaries cross; a row
 * this client cannot read is not a Rest. A malformed gladiator id or trip end is `unavailable` before any request.
 */
export async function readRestAfter(client: SupabaseClient, gladiatorId: GladiatorId, tripEndMs: number): Promise<boolean> {
  const next = parseRestAfter(gladiatorId, tripEndMs);
  const rows = checked(await client.from('recent_results').select('summary').eq('gladiator_id', next.gladiatorId)
    .gte('reveal_at_ms', next.fromMs).lt('reveal_at_ms', next.toMs).limit(4)) as unknown as { summary: unknown }[];
  return rows.some(row => typeof row.summary === 'object' && row.summary !== null && (row.summary as { resolvedKind?: unknown }).resolvedKind === 'rest');
}
type OfferRow = { id: string; seller_gladiator_id: string; seller_name: string; item: MarketListing['item']; price: number; listed_at_ms: number; expires_at_ms: number;
  seller_class_id?: unknown; seller_league?: unknown; seller_level?: unknown };
const SELLER_CLASSES: readonly unknown[] = ['berserker', 'guardian', 'duelist'];
/**
 * One page of open fixed-price offers from the public `market_offer_reads` view (M37) over the `market_offers` projection, which
 * visitors read as `anon` (its RLS hides an offer from its expiry time on). Newest listing first, then by listing id, at most 50
 * rows; with `seller`, only that gladiator's offers. A full page names its last row as the next cursor. The item crosses only its
 * six sanitized fields. Each offer also carries its seller's class, league and level as of the read (the view joins them from the
 * seller's public actor projection); a value this client does not know reads as null.
 */
export async function readMarket(client: SupabaseClient, cursor?: string, seller?: GladiatorId): Promise<MarketPage> {
  const options = parseMarketRead(cursor, seller);
  let query = client.from('market_offer_reads').select('id,seller_gladiator_id,seller_name,item,price,listed_at_ms,expires_at_ms,seller_class_id,seller_league,seller_level')
    .order('listed_at_ms', { ascending: false }).order('id').limit(MARKET_PAGE);
  if (options.seller) query = query.eq('seller_gladiator_id', options.seller);
  if (options.after) query = query.or(`listed_at_ms.lt.${options.after.time},and(listed_at_ms.eq.${options.after.time},id.gt.${options.after.id})`);
  // The Data API caps a response at 50 rows (config max_rows), so a full page is what signals a possible next page.
  const rows = (checked(await query) as OfferRow[]).slice(0, MARKET_PAGE);
  const last = rows.at(-1);
  return {
    rows: rows.map(row => {
      const { catalogId, catalogVersion, tier, rarity, stats, quantity, upgrade } = row.item;
      return { listingId: row.id, seller: { gladiatorId: row.seller_gladiator_id, name: row.seller_name },
        item: { catalogId, catalogVersion, tier, rarity, stats, quantity,
          ...(typeof upgrade === 'number' && Number.isInteger(upgrade) && upgrade >= 1 && upgrade <= 3 ? { upgrade } : {}) },
        price: Number(row.price), listedAtMs: Number(row.listed_at_ms), expiresAtMs: Number(row.expires_at_ms),
        sellerClassId: SELLER_CLASSES.includes(row.seller_class_id) ? row.seller_class_id as ClassId : null,
        sellerLeague: LEAGUES.includes(row.seller_league as string) ? row.seller_league as LeagueId : null,
        sellerLevel: typeof row.seller_level === 'number' && Number.isSafeInteger(row.seller_level) && row.seller_level >= 1 ? row.seller_level : null };
    }),
    nextCursor: last && rows.length === MARKET_PAGE ? `${last.listed_at_ms}:${last.id}` : null,
  };
}
const MESSAGES_PAGE = 50;
type MessageRow = { id: number | string; kind: string; title: unknown; preview: unknown; body: unknown; action: string | null; published_at_ms: number | string };
/**
 * A message body as blocks: a non-empty list of objects with exactly one key, `p` or `li`, holding text. Anything else (which the
 * database never stores today) is null: a message the client cannot show faithfully is left out, never rendered. The text stays
 * exactly as stored; it is shown as plain text, never as markup.
 */
function messageBlocks(body: unknown): MessageBlock[] | null {
  if (!Array.isArray(body) || body.length === 0) return null;
  const blocks: MessageBlock[] = [];
  for (const block of body as unknown[]) {
    if (typeof block !== 'object' || block === null || Array.isArray(block)) return null;
    const keys = Object.keys(block);
    const text = (block as Record<string, unknown>)[keys[0]];
    if (keys.length !== 1 || typeof text !== 'string') return null;
    if (keys[0] === 'p') blocks.push({ p: text });
    else if (keys[0] === 'li') blocks.push({ li: text });
    else return null;
  }
  return blocks;
}
/**
 * The newest 50 game messages from the public `game_messages` table (visitors read it as `anon`; its row security shows only the
 * visible ones), newest posting time first and then the larger id. A row of a kind or action this client does not know, or with a
 * body it cannot show, is left out rather than failing the list, so an older client keeps working when a newer kind is posted.
 * Unread counts come from the owner read's `inbox`, never from this list.
 */
export async function readMessages(client: SupabaseClient): Promise<GameMessage[]> {
  const rows = checked(await client.from('game_messages').select('id,kind,title,preview,body,action,published_at_ms')
    .order('published_at_ms', { ascending: false }).order('id', { ascending: false }).limit(MESSAGES_PAGE)) as unknown as MessageRow[];
  const messages: GameMessage[] = [];
  for (const row of rows.slice(0, MESSAGES_PAGE)) {
    const body = messageBlocks(row.body), id = Number(row.id), publishedAtMs = Number(row.published_at_ms);
    const action = row.action;
    if (action !== null && action !== 'change-look' && (action !== 'open-event' || row.kind !== 'admin')) continue;
    if ((row.kind !== 'patch-notes' && row.kind !== 'admin' && row.kind !== 'team-reply') || typeof row.title !== 'string'
      || typeof row.preview !== 'string' || body === null || !Number.isSafeInteger(id) || !Number.isSafeInteger(publishedAtMs)) continue;
    messages.push({ id, kind: row.kind, title: row.title, preview: row.preview, body, action, publishedAtMs });
  }
  return messages;
}
/**
 * Patch 2.0.3 (SQL64, M56): the signed-in player's welcome gift from `public.welcome_gift_state` (one row for the caller's own gladiator).
 * Never throws: no row, an unknown status, a refusal or a failed request read as `none`, so the camp shows no card.
 */
export async function readWelcomeGift(client: SupabaseClient): Promise<WelcomeGiftStatus> {
  try {
    const { data, error } = await client.from('welcome_gift_state').select('status').limit(1);
    const status = !error && Array.isArray(data) ? (data[0] as { status?: unknown } | undefined)?.status : undefined;
    return status === 'ready' || status === 'claimed' ? status : 'none';
  } catch {
    return 'none';
  }
}
/** Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the most gifts the camp ever shows at once (one card at a time; the rest wait). */
const GIFT_PAGE = 10;
type GiftRow = { gift_id: unknown; title: unknown; message: unknown; gold: unknown; health_potions: unknown; stamina_potions: unknown;
  refill_stamina: unknown; closes_at_ms: unknown };
/**
 * Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the gifts the signed-in player can claim now, from `public.open_gifts` (the view filters by the
 * caller and the game's clock), the one that closes first coming first. Never throws: a row with any wrong field is dropped, and a refusal,
 * a failed request or a body that is not a list read as `[]`, so the camp shows no card.
 */
export async function readOpenGifts(client: SupabaseClient): Promise<OpenGift[]> {
  try {
    const { data, error } = await client.from('open_gifts').select('gift_id,title,message,gold,health_potions,stamina_potions,refill_stamina,closes_at_ms')
      .order('closes_at_ms', { ascending: true }).order('gift_id', { ascending: true }).limit(GIFT_PAGE);
    if (error || !Array.isArray(data)) return [];
    const gifts: OpenGift[] = [];
    for (const row of (data as unknown as GiftRow[]).slice(0, GIFT_PAGE)) {
      const gold = wholeOf(row?.gold), healthPotions = wholeOf(row?.health_potions), staminaPotions = wholeOf(row?.stamina_potions), closesAtMs = wholeOf(row?.closes_at_ms);
      if (typeof row?.gift_id !== 'string' || typeof row.title !== 'string' || typeof row.message !== 'string' || typeof row.refill_stamina !== 'boolean'
        || gold === null || healthPotions === null || staminaPotions === null || closesAtMs === null) continue;
      gifts.push({ giftId: row.gift_id, title: row.title, message: row.message, gold, healthPotions, staminaPotions, refillStamina: row.refill_stamina, closesAtMs });
    }
    return gifts;
  } catch {
    return [];
  }
}
/** How many of the account's own feedback My feedback lists, newest first (5 a game day: today's are always among them). */
const FEEDBACK_PAGE = 50;
const FEEDBACK_STATUSES: readonly string[] = ['new', 'read', 'answered', 'escalated'];
type FeedbackRow = { id: unknown; category: unknown; text: unknown; status: unknown; created_at_ms: unknown; answered_at_ms: unknown };
/**
 * Patch 1.9 (M34): the signed-in account's own feedback, newest first, from `public.feedback` (row security shows the account its own; the
 * grant serves exactly these six columns, so `select('*')` would be refused). The team's answer is a `team-reply` message. A malformed row
 * is left out rather than failing the list. 2.0.9 (SQL76): each report carries its follow-ups.
 */
export async function readOwnFeedback(client: SupabaseClient): Promise<OwnFeedback[]> {
  const rows = checked(await client.from('feedback').select('id,category,text,status,created_at_ms,answered_at_ms')
    .order('created_at_ms', { ascending: false }).order('id', { ascending: false }).limit(FEEDBACK_PAGE)) as unknown as FeedbackRow[];
  const list: OwnFeedback[] = [];
  for (const row of rows.slice(0, FEEDBACK_PAGE)) {
    const id = Number(row.id), createdAtMs = Number(row.created_at_ms), answeredAtMs = row.answered_at_ms === null ? null : Number(row.answered_at_ms);
    if (!Number.isSafeInteger(id) || id < 1 || !isFeedbackCategory(row.category) || typeof row.text !== 'string' || typeof row.status !== 'string'
      || !FEEDBACK_STATUSES.includes(row.status) || !Number.isSafeInteger(createdAtMs) || (answeredAtMs !== null && !Number.isSafeInteger(answeredAtMs))) continue;
    list.push({ id, category: row.category, text: row.text, status: row.status as OwnFeedback['status'], createdAtMs, answeredAtMs, followUps: [] });
  }
  if (list.length) await attachFollowUps(client, list);
  return list;
}
type FollowUpRow = { id: unknown; feedback_id: unknown; n: unknown; text: unknown; created_at_ms: unknown; answered_at_ms: unknown };
/**
 * 2.0.9 (SQL76): the listed reports' follow-ups in one read, each report's by `n`. A failed read (an older server has no such table) leaves
 * the reports without a thread, and a malformed follow-up is left out alone.
 */
async function attachFollowUps(client: SupabaseClient, list: OwnFeedback[]): Promise<void> {
  const { data, error } = await client.from('feedback_follow_ups').select('id,feedback_id,n,text,created_at_ms,answered_at_ms')
    .in('feedback_id', list.map(report => report.id));
  if (error || !Array.isArray(data)) return;
  const reports = new Map(list.map(report => [report.id, report]));
  for (const row of data as unknown as (FollowUpRow | null)[]) {
    const id = wholeOf(row?.id), n = wholeOf(row?.n), createdAtMs = wholeOf(row?.created_at_ms), report = reports.get(wholeOf(row?.feedback_id) ?? 0);
    const answeredAtMs = row?.answered_at_ms === null ? null : wholeOf(row?.answered_at_ms);
    if (!report || id === null || id < 1 || (n !== 1 && n !== 2 && n !== 3) || typeof row?.text !== 'string' || createdAtMs === null
      || (row.answered_at_ms !== null && answeredAtMs === null)) continue;
    report.followUps.push({ id, n: n as OwnFollowUp['n'], text: row.text, createdAtMs, answeredAtMs });
  }
  for (const report of list) report.followUps.sort((a, b) => a.n - b.n);
}
const MARKET_HISTORY_PAGE = 50;
const MARKET_HISTORY_STATUSES: readonly unknown[] = ['sold', 'cancelled', 'expired'];
type MarketHistoryData = { listing_id: unknown; item: unknown; price: unknown; received: unknown; status: unknown; listed_at_ms: unknown; closed_at_ms: unknown };
/** A history row's item: null as stored for a listing whose item is gone; undefined when it is malformed. */
function historyItemOf(value: unknown): MarketHistoryRow['item'] | undefined {
  if (value === null) return null;
  if (!record(value)) return undefined;
  const { catalogId, catalogVersion, rarity } = value, tier = wholeOf(value.tier);
  const quantity = value.quantity == null ? null : wholeOf(value.quantity);
  if (typeof catalogId !== 'string' || typeof catalogVersion !== 'string' || typeof rarity !== 'string' || !RARITIES.includes(rarity)
    || tier === null || tier < 1 || (value.quantity != null && quantity === null)) return undefined;
  const upgrade = wholeOf(value.upgrade);
  return { catalogId, catalogVersion, tier, rarity: rarity as ItemRarity, quantity, upgrade: upgrade !== null && upgrade >= 1 && upgrade <= 3 ? upgrade : null };
}
/**
 * 2.0.9 (SQL76): the signed-in seller's closed listings from `public.market_history` (row security shows the account its own, 90 days),
 * newest first, 50 a page; `before` is the last row of the page before. A malformed row is left out rather than failing the list.
 */
export async function readMarketHistory(client: SupabaseClient, before?: { closedAtMs: number; listingId: string }): Promise<MarketHistoryRow[]> {
  // Both cursor values go into a filter string, so they are checked before any request.
  if (before && (!count(before.closedAtMs) || !GLADIATOR_ID.test(before.listingId))) throw new GatewayReadError('unavailable');
  let query = client.from('market_history').select('listing_id,item,price,received,status,listed_at_ms,closed_at_ms')
    .order('closed_at_ms', { ascending: false }).order('listing_id', { ascending: true }).limit(MARKET_HISTORY_PAGE);
  if (before) query = query.or(`closed_at_ms.lt.${before.closedAtMs},and(closed_at_ms.eq.${before.closedAtMs},listing_id.gt.${before.listingId})`);
  const rows = checked(await query) as unknown as (MarketHistoryData | null)[];
  const list: MarketHistoryRow[] = [];
  for (const row of rows.slice(0, MARKET_HISTORY_PAGE)) {
    const item = historyItemOf(row?.item), price = wholeOf(row?.price), listedAtMs = wholeOf(row?.listed_at_ms), closedAtMs = wholeOf(row?.closed_at_ms);
    const received = row?.received === null ? null : wholeOf(row?.received);
    if (typeof row?.listing_id !== 'string' || !GLADIATOR_ID.test(row.listing_id) || item === undefined || price === null || price < 1
      || (row.received !== null && received === null) || !MARKET_HISTORY_STATUSES.includes(row.status) || listedAtMs === null || closedAtMs === null) continue;
    list.push({ listingId: row.listing_id, item, price, received, status: row.status as MarketHistoryRow['status'], listedAtMs, closedAtMs });
  }
  return list;
}
/** A message as the panel shows it: a patch note carries its patch number, an admin note or a note without a patch row null. */
export type ShownMessage = GameMessage & { patch: string | null };
const PATCHES_PAGE = 20;
type PatchRow = { number: unknown; sort_key: unknown; title: unknown; released_at_ms: unknown; message_id: unknown; patch_features: unknown };
/** A whole number from the Data API: a bigint may arrive as text (a driver option). Null for anything else. */
const patchWholeOf = (value: unknown): number | null => {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
};
/** One patch row, or null when any part of it is malformed (the list leaves it out). Its features in position order. */
function patchEntry(row: PatchRow): PatchEntry | null {
  const sortKey = patchWholeOf(row.sort_key), releasedAtMs = patchWholeOf(row.released_at_ms);
  const messageId = row.message_id === null ? null : patchWholeOf(row.message_id);
  if (typeof row.number !== 'string' || sortKey === null || sortKey !== patchSortKey(row.number) || typeof row.title !== 'string'
    || releasedAtMs === null || (row.message_id !== null && messageId === null) || !Array.isArray(row.patch_features)) return null;
  const features: { position: number; text: string }[] = [];
  for (const feature of row.patch_features as unknown[]) {
    const { position, text } = (typeof feature === 'object' && feature !== null ? feature : {}) as Record<string, unknown>;
    const at = patchWholeOf(position);
    if (at === null || typeof text !== 'string') return null;
    features.push({ position: at, text });
  }
  return { number: row.number, sortKey, title: row.title, releasedAtMs, messageId, features: features.sort((a, b) => a.position - b.position).map(f => f.text) };
}
/**
 * The server's patches with their features (public `patches`, M26), 20 at a time, newest first (`sort_key` descending), older than
 * `beforeSortKey` when given (the next page). `more` says a next page exists (the read asks for 21 rows and keeps 20). A malformed row
 * is left out rather than failing the list.
 */
export async function readPatches(client: SupabaseClient, beforeSortKey?: number): Promise<{ items: PatchEntry[]; more: boolean }> {
  let query = client.from('patches').select('number,sort_key,title,released_at_ms,message_id,patch_features(position,text)')
    .order('sort_key', { ascending: false }).limit(PATCHES_PAGE + 1);
  if (beforeSortKey !== undefined) query = query.lt('sort_key', beforeSortKey);
  const rows = checked(await query) as unknown as PatchRow[];
  const items = rows.slice(0, PATCHES_PAGE).map(patchEntry).filter((entry): entry is PatchEntry => entry !== null);
  return { items, more: rows.length > PATCHES_PAGE };
}
/**
 * The patch numbers of the given patch notes, by message id, in one small read (`message_id=in.(…)`); none is asked for an empty list.
 * A note without a patch row is absent from the map, as is a malformed row.
 */
export async function readPatchNumbers(client: SupabaseClient, messageIds: readonly number[]): Promise<Map<number, string>> {
  const numbers = new Map<number, string>();
  if (messageIds.length === 0) return numbers;
  const rows = checked(await client.from('patches').select('number,message_id').in('message_id', [...messageIds])) as unknown as { number: unknown; message_id: unknown }[];
  for (const row of rows) {
    const id = patchWholeOf(row.message_id);
    if (id !== null && typeof row.number === 'string' && patchSortKey(row.number) !== null) numbers.set(id, row.number);
  }
  return numbers;
}
/** How many results one notifications read lists (the Notifications tab's page; patch 1.7's notices use it to know a full page). */
export const NOTIFICATIONS_PAGE = 20;
/** What the notifications read brings: the results to show, and the newest settled time of every row it fetched (see `readNotifications`). */
export type NotificationsRead = {
  items: GameNotification[]; newestSettledMs: number | null;
  /** Patch 1.9 Task 29: the owner's settled rests that replaced a planned activity (`readRested`), when the reader asked for them; never counted by the badge. */
  rested?: RestedActivity[];
};
type NotificationRow = { id: unknown; settled_at_ms: unknown; summary: unknown; destination: unknown; stamina_potions_drunk?: unknown; gladiators?: unknown };
const NOTIFICATION_KINDS: readonly string[] = ['training', 'expedition', 'arena', 'tournament', 'dungeon', 'deep'];
const NOTIFICATION_SELECT = 'id,slot_index,settled_at_ms,summary,destination:requested->>expeditionId,stamina_potions_drunk,gladiators(level,xp,newer:activities(count))';
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
/**
 * The owner's own credited summary as the notification text needs it, or null for one it cannot show faithfully: a kind that earns
 * nothing (or an unknown one), a result word it does not know, rewards that are not whole numbers and a list of items, or a rating
 * change that is not a whole number. The object itself is kept as stored.
 */
function notifiableSummary(value: unknown): ActivitySummary | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const summary = value as Partial<ActivitySummary>, rewards = summary.rewards as Partial<CreditedRewards> | null | undefined;
  if (typeof summary.resolvedKind !== 'string' || !NOTIFICATION_KINDS.includes(summary.resolvedKind) || !['completed', 'victory', 'defeat'].includes(summary.result as string)
    || typeof rewards !== 'object' || rewards === null || !whole(rewards.money) || !whole(rewards.renown) || !whole(rewards.xp) || !whole(rewards.attributePoints)
    || !whole(rewards.overflowMoney) || !Array.isArray(rewards.items) || (summary.ratingDelta !== undefined && !Number.isSafeInteger(summary.ratingDelta))
    || (summary.arenaMode !== undefined && (summary.resolvedKind !== 'arena' || summary.arenaMode !== 'unranked'))
    || (summary.resolvedKind === 'dungeon' && !dungeonOutcome(summary.dungeon))) return null;
  const itemsFit = rewards.items.every(item => typeof item === 'object' && item !== null && typeof item.catalogId === 'string' && typeof item.rarity === 'string'
    && Number.isSafeInteger(item.tier) && whole(item.quantity));
  return itemsFit ? summary as ActivitySummary : null;
}
/**
 * The XP a gladiator has earned in all at `level` with `xp` into it. `applyXp` spends 100 × the current level per level-up, so the
 * levels below `level` cost 100 × (1 + 2 + … + (level − 1)); null where that is not a safe integer.
 */
function xpEarned(level: number, xp: number): number | null {
  const earned = xp + RULES_V1.progression.xpPerCurrentLevel * (level * (level - 1) / 2);
  return Number.isSafeInteger(earned) ? earned : null;
}
/**
 * The level each of a gladiator's results reached, newest result first (`awards` are their credited XP, null where unknown), from
 * its level and XP now: XP only ever changes by a result's award, so the total before a result is the total after it less its award,
 * and the level is what that total makes of `applyXp`'s rule. A result gets the level it reached only when it raised the level; it
 * gets null when its award is unknown or when the numbers cannot be true (more XP in the results than the gladiator has earned, or no
 * usable level now), and every older result then gets null too. Nothing is guessed. `now` is null when the gladiator's numbers are not
 * a trustworthy snapshot of the results listed (see readNotifications).
 */
function levelsReached(awards: readonly (number | null)[], now: { level: number; xp: number } | null): (number | null)[] {
  let after = now && Number.isSafeInteger(now.level) && now.level >= 1 && whole(now.xp) ? xpEarned(now.level, now.xp) : null;
  return awards.map(award => {
    if (after === null || award === null || award > after) { after = null; return null; }
    const before = after - award;
    const reached = award > 0 ? applyXp(1, 0, after).level : null;
    const raised = reached !== null && reached > applyXp(1, 0, before).level;
    after = before;
    return raised ? reached : null;
  });
}

function notificationRowOf(row: NotificationRow) {
  const summary = notifiableSummary(row.summary), settledAtMs = Number(row.settled_at_ms);
  // 2.0.3 Potions place: the stamina potions the cutoff drank before it (SQL68), named only for 1 or 2.
  const potionsDrunk: 1 | 2 | null = row.stamina_potions_drunk === 1 || row.stamina_potions_drunk === 2 ? row.stamina_potions_drunk : null;
  return typeof row.id === 'string' && summary !== null && Number.isSafeInteger(settledAtMs)
    ? { id: row.id, summary, settledAtMs, destination: row.destination, potionsDrunk } : null;
}

function notificationProgress(value: unknown) {
  const gladiator = value as { level?: unknown; xp?: unknown; newer?: unknown } | null | undefined;
  const later = gladiator?.newer;
  const noneLater = Array.isArray(later) && later.length === 1 && (later[0] as { count?: unknown } | null)?.count === 0;
  return typeof gladiator === 'object' && gladiator !== null && noneLater ? { level: Number(gladiator.level), xp: Number(gladiator.xp) } : null;
}

function gameNotifications(shown: readonly ReturnType<typeof notificationRowOf>[], progress: ReturnType<typeof notificationProgress>): GameNotification[] {
  const levels = levelsReached(shown.map(row => row ? row.summary.rewards.xp : null), progress);
  return shown.flatMap((row, i) => {
    if (!row) return [];
    const kind = row.summary.resolvedKind as GameNotification['kind'];
    const dungeon = kind === 'dungeon' ? dungeonOutcome(row.summary.dungeon) : null;
    const destination = dungeon ? CATALOG_V2.dungeons[dungeon.id].name : kind === 'deep' ? 'The Deep'
      : kind === 'expedition' && typeof row.destination === 'string' && Object.hasOwn(CATALOG_V2.expeditions, row.destination)
        ? CATALOG_V2.expeditions[row.destination as keyof typeof CATALOG_V2.expeditions].name : null;
    return [{ activityId: row.id, kind, settledAtMs: row.settledAtMs, summary: row.summary, destination, levelAfter: levels[i],
      ...(row.potionsDrunk ? { potionsDrunk: row.potionsDrunk } : {}) }];
  });
}
/**
 * The owner's newest 20 settled results as notifications, newest first: completed activities (never a rest) with a summary that
 * settled at or before the server's now (the timeline's own reveal rule, so an Arena or tournament result is not listed before it
 * is due), from the owner-only `activities` table (row security shows a signed-in reader its own; a visitor has no access). One
 * request also names the gladiator's level and XP now, so the level each result reached (`levelAfter`) comes from one snapshot, and
 * the expedition id its destination is named from (`destination`); a dungeon names its destination from the settled summary.
 * The gladiator's numbers include the XP of every result settled, so
 * they are used only when no result settled after the server's now: the same request counts those (`gladiators.newer`, with the same
 * bound), because one committed between the clock read and this read is not in the list but its XP is in the level. A count that is not
 * zero (or not there) leaves every `levelAfter` null. Only those columns cross: never a seed, snapshot or receipt record. A row this client
 * cannot show (an unknown kind, a summary it cannot read) is left out rather than failing the list, and the levels of the older
 * results are then unknown (null), never guessed. `newestSettledMs` is the newest settled time of EVERY row fetched, left-out rows
 * included: the badge counts every result of the five kinds, so the "seen" mark must reach the newest fetched row, not the newest one
 * shown (null when no row was fetched).
 */
export async function readNotifications(client: SupabaseClient): Promise<NotificationsRead> {
  const clock = await readRevision(client);
  const rows = checked(await client.from('activities').select(NOTIFICATION_SELECT)
    .eq('status', 'completed').in('resolved_kind', NOTIFICATION_KINDS).not('summary', 'is', null).lte('settled_at_ms', clock.serverNowMs)
    .eq('gladiators.newer.status', 'completed').gt('gladiators.newer.settled_at_ms', clock.serverNowMs)
    .order('settled_at_ms', { ascending: false }).order('slot_index', { ascending: false }).limit(NOTIFICATIONS_PAGE)) as unknown as NotificationRow[];
  const page = rows.slice(0, NOTIFICATIONS_PAGE);
  const fetchedAt = page.map(row => Number(row.settled_at_ms)).filter(Number.isSafeInteger);
  const newestSettledMs = fetchedAt.length ? Math.max(...fetchedAt) : null;
  const current = notificationProgress(page.map(row => row.gladiators).find(value => value !== null && value !== undefined));
  // Capped XP still appears on results. Those gross awards cannot reconstruct level transitions.
  const progress = clock.rulesVersion === RULES_V4.version && current?.level === RULES_V4.progressionPolicy.levelCap ? null : current;
  return { items: gameNotifications(page.map(notificationRowOf), progress), newestSettledMs };
}

const AWAY_RESULTS_PAGE = 50;
export const AWAY_RESULTS_LIMIT = 150;
export type ResultsSinceRead = Pick<NotificationsRead, 'items' | 'newestSettledMs'> & {
  serverNowMs: number;
  /** Null if the read cannot prove complete XP history through the cutoff. */
  progression: { level: number; xp: number } | null;
};

export function parseResultsSince(gladiatorId: string, sinceMs: number): string {
  if (typeof gladiatorId !== 'string' || !GLADIATOR_ID.test(gladiatorId) || !whole(sinceMs)) throw new GatewayReadError('unavailable');
  return gladiatorId.toLowerCase();
}

/**
 * Three pages of the reader's own completed activities at most. A single server-time cutoff applies to every page. The owner's
 * unique slot index separates rows settled at the same time, including rows this client cannot present. Like Notifications, an
 * embedded count of newer settlements detects XP outside that cutoff. Withhold the level change if any page leaves a gap.
 */
export async function readResultsSince(client: SupabaseClient, gladiatorId: GladiatorId, sinceMs: number): Promise<ResultsSinceRead> {
  const id = parseResultsSince(gladiatorId, sinceMs);
  const { serverNowMs, rulesVersion } = await readRevision(client);
  if (!whole(serverNowMs)) throw new GatewayReadError('unavailable');

  const rows: (NotificationRow & { slot_index: unknown })[] = [];
  let cursor: { time: number; slot: number } | null = null;
  if (sinceMs < serverNowMs) {
    while (rows.length < AWAY_RESULTS_LIMIT) {
      let query = client.from('activities').select(NOTIFICATION_SELECT)
        .eq('gladiator_id', id).eq('status', 'completed').in('resolved_kind', NOTIFICATION_KINDS).not('summary', 'is', null)
        .gt('settled_at_ms', sinceMs).lte('settled_at_ms', serverNowMs)
        .eq('gladiators.newer.status', 'completed').gt('gladiators.newer.settled_at_ms', serverNowMs);
      if (cursor) query = query.or(`settled_at_ms.lt.${cursor.time},and(settled_at_ms.eq.${cursor.time},slot_index.lt.${cursor.slot})`);
      const page = (checked(await query.order('settled_at_ms', { ascending: false }).order('slot_index', { ascending: false })
        .limit(AWAY_RESULTS_PAGE)) as unknown as typeof rows).slice(0, AWAY_RESULTS_PAGE);
      rows.push(...page);
      if (page.length < AWAY_RESULTS_PAGE || rows.length >= AWAY_RESULTS_LIMIT) break;
      const last = page[AWAY_RESULTS_PAGE - 1];
      const time = wholeOf(last.settled_at_ms), slot = wholeOf(last.slot_index);
      if (time === null || slot === null || time <= sinceMs || time > serverNowMs
        || (cursor && (time > cursor.time || (time === cursor.time && slot >= cursor.slot)))) throw new GatewayReadError('unavailable');
      cursor = { time, slot };
    }
  }
  const within = rows.map(row => wholeOf(row.settled_at_ms)).map(time => time !== null && time > sinceMs && time <= serverNowMs ? time : null);
  const shown = rows.map((row, index) => within[index] === null ? null : notificationRowOf(row));
  const settled = within.filter((time): time is number => time !== null);
  const current = notificationProgress(rows[0]?.gladiators);
  const now = rulesVersion === RULES_V4.version && current?.level === RULES_V4.progressionPolicy.levelCap ? null : current;
  const totalXp = shown.reduce((sum, row) => sum + (row?.summary.rewards.xp ?? 0), 0);
  const earned = now && whole(now.level) && now.level >= 1 && whole(now.xp) && now.xp < now.level * RULES_V1.progression.xpPerCurrentLevel
    ? xpEarned(now.level, now.xp) : null;
  const progression = earned !== null && Number.isSafeInteger(totalXp) && totalXp <= earned && rows.length < AWAY_RESULTS_LIMIT
    && shown.every(row => row !== null) && rows.every(row => {
      const progress = notificationProgress(row.gladiators);
      return progress !== null && progress.level === now?.level && progress.xp === now.xp;
    }) ? now : null;
  return { items: gameNotifications(shown, progression), newestSettledMs: settled.length ? Math.max(...settled) : null, serverNowMs, progression };
}
/**
 * Patch 1.9 Task 29: one of the owner's own rests that replaced a planned activity (the boundary's "Resting (not enough stamina)", or a v2
 * Training request past the day's limit), from the owner-only `activities` row: the kind planned (`requested.kind`), its destination's
 * name and reason, when it settled (null while it runs), and the
 * gladiator's name. Owner only: other players never see a reason or the planned activity.
 */
export type RestedActivity = {
  activityId: string; settledAtMs: number | null; planned: 'training' | 'expedition' | 'arena' | 'dungeon' | 'deep'; destination: string | null;
  reason: 'stamina' | 'limit' | 'deep' | RotationRestReason; name: string | null;
};
type RestedRow = { id?: unknown; settled_at_ms?: unknown; fallback?: unknown; rest_reason?: unknown; planned?: unknown; expedition?: unknown; dungeon?: unknown; gladiators?: unknown };
const PLANNED: readonly string[] = ['training', 'expedition', 'arena', 'dungeon', 'deep'];
/** How many rests one read asks for (the Notifications tab's page, and at most one Results page's own rows by id). */
const RESTED_PAGE = 50;
function restedOf(row: RestedRow): RestedActivity | null {
  if (typeof row.id !== 'string' || typeof row.planned !== 'string' || !PLANNED.includes(row.planned) || typeof row.fallback !== 'boolean') return null;
  const planned = row.planned as RestedActivity['planned'];
  const reason = row.fallback
    ? rotationRestReason(row.rest_reason) ? row.rest_reason : planned === 'deep' ? 'deep' : 'stamina'
    : planned === 'training' ? 'limit' : null;
  if (!reason) return null;
  const settled = row.settled_at_ms === null || row.settled_at_ms === undefined ? null : Number(row.settled_at_ms);
  if (settled !== null && !Number.isSafeInteger(settled)) return null;
  const destination = planned === 'expedition' && typeof row.expedition === 'string' && Object.hasOwn(CATALOG_V2.expeditions, row.expedition)
    ? CATALOG_V2.expeditions[row.expedition as keyof typeof CATALOG_V2.expeditions].name
    : planned === 'dungeon' && typeof row.dungeon === 'string' && Object.hasOwn(CATALOG_V2.dungeons, row.dungeon)
      ? CATALOG_V2.dungeons[row.dungeon as keyof typeof CATALOG_V2.dungeons].name : null;
  const gladiator = row.gladiators as { name?: unknown } | null | undefined;
  return { activityId: row.id, settledAtMs: settled, planned, destination, reason, name: typeof gladiator?.name === 'string' ? gladiator.name : null };
}
/**
 * The owner's own rests that replaced a planned activity (`RestedActivity`), from the owner-only `activities` (row security answers a reader's
 * own gladiators only): with `activityIds`, those activities (at most 50, running or settled; a malformed id is `unavailable` before any
 * request; nothing to ask is no request); without, the newest 50 settled and revealed ones (settled at or before the server's now), newest
 * first, for the Notifications tab. Only these columns cross; a row this client cannot read, and an ordinary Rest, are left out.
 */
export async function readRested(client: SupabaseClient, activityIds?: readonly string[]): Promise<RestedActivity[]> {
  const select = 'id,settled_at_ms,fallback,rest_reason,planned:requested->>kind,expedition:requested->>expeditionId,dungeon:requested->>dungeonId,gladiators(name)';
  let rows: RestedRow[];
  if (activityIds) {
    if (!Array.isArray(activityIds) || activityIds.length > RESTED_PAGE || activityIds.some(id => typeof id !== 'string' || !GLADIATOR_ID.test(id))) throw new GatewayReadError('unavailable');
    const ids = [...new Set(activityIds.map(id => id.toLowerCase()))];
    if (ids.length === 0) return [];
    rows = checked(await client.from('activities').select(select).in('id', ids).eq('resolved_kind', 'rest').neq('requested->>kind', 'rest')) as unknown as RestedRow[];
  } else {
    const clock = await readRevision(client);
    rows = checked(await client.from('activities').select(select).eq('status', 'completed').eq('resolved_kind', 'rest').neq('requested->>kind', 'rest')
      .lte('settled_at_ms', clock.serverNowMs).order('settled_at_ms', { ascending: false }).order('slot_index', { ascending: false }).limit(RESTED_PAGE)) as unknown as RestedRow[];
  }
  return rows.map(restedOf).filter((rest): rest is RestedActivity => rest !== null);
}
/** 2.0.3 Potions place: how many stamina potions the switch drank before one of the owner's own activities. */
export type DrankActivity = { activityId: string; potions: 1 | 2 };
/**
 * 2.0.3 Potions place: the owner's own activities among `activityIds` (at most 50; a malformed id is `unavailable` before any request;
 * nothing to ask is no request) before which the switch drank stamina potions, from the owner-only `activities` (`stamina_potions_drunk`,
 * row security answers a reader's own gladiators only). Only the id and the count cross; a row with none is not asked for.
 */
export async function readDrank(client: SupabaseClient, activityIds: readonly string[]): Promise<DrankActivity[]> {
  if (!Array.isArray(activityIds) || activityIds.length > RESTED_PAGE || activityIds.some(id => typeof id !== 'string' || !GLADIATOR_ID.test(id))) throw new GatewayReadError('unavailable');
  const ids = [...new Set(activityIds.map(id => id.toLowerCase()))];
  if (ids.length === 0) return [];
  const rows = checked(await client.from('activities').select('id,stamina_potions_drunk').in('id', ids).gt('stamina_potions_drunk', 0)) as unknown as
    { id?: unknown; stamina_potions_drunk?: unknown }[];
  return rows.flatMap(row => (typeof row.id === 'string' && (row.stamina_potions_drunk === 1 || row.stamina_potions_drunk === 2)
    ? [{ activityId: row.id, potions: row.stamina_potions_drunk }] : []));
}
// ------------------------------------------------------------------ My bouts

export type BoutFilter = 'all' | 'won' | 'lost';
/** How many bouts one page of My bouts holds. */
export const BOUTS_PAGE = 20;
/** One of the owner's own settled Arena or tournament bouts, as the My bouts list shows it. */
export type MyBout = {
  activityId: string; kind: 'arena' | 'tournament'; slotIndex: number;
  /** When it was fought: an Arena slot's start + RULES_V1.arena.revealAfterMs, a tournament's slot start. */
  foughtAtMs: number; settledAtMs: number;
  result: 'victory' | 'defeat' | 'completed'; renown: number;
  /** The owner's rating change; null when the summary has none (an NPC bout). */
  ratingDelta: number | null;
  arenaMode?: 'unranked';
  replayExpiry: ActivitySummary['replayExpiry'];
  /** The run's last bout's opponent, read only while the replay is kept at the read's server time. */
  opponent: { name: string; npc: boolean; botTeam?: 'ludus-nimbus' } | null;
  tieBreak: boolean;
  /** A tournament's last bout's round ("Final", "Semifinal", "Quarterfinal", "Round 1"), else null. */
  round: string | null;
  /**
   * A v3 Arena evening's three bouts in round order (2.0, SQL35 section 4), from the owner's summary; absent for a v1 or v2 bout and a
   * tournament run. The row itself then carries the evening: its result by most bouts won, its renown and its applied rating change,
   * and no single opponent (`opponent` null, `tieBreak` false); each bout names its own.
   */
  evening?: { bouts: MyEveningBout[] };
  /**
   * A v3 evening's rating before it (2.0, SQL35 section 4, Task 16 fix round 1: the settled summary's ratingBefore), so the Arena card can
   * say "Rating +1 (1015 → 1016)"; absent for an older evening, a v1 or v2 bout and a tournament run.
   */
  ratingBefore?: number;
};
/**
 * One bout of a v3 Arena evening as My bouts shows it: its round, its opponent's kind, its own result, renown and nominal rating change
 * (0 for a sentinel or bot bout), and, only while the replay is kept, its own opponent and whether a seeded tie-break decided it (from
 * its round's bout stage, under the same rule as a run's last bout).
 */
export type MyEveningBout = EveningBoutSummary & { opponent: MyBout['opponent']; tieBreak: boolean };
export type BoutsPage = { rows: MyBout[]; nextCursor: string | null };
/** The last bout of a run, as far as My bouts needs it: the server's stage label, the log's tie-break reason and its two participants. */
export type LastBout = {
  label: string; tieBreakReason: string | null;
  participants: { id: string; gladiatorId: string | null; name: string; botTeam?: 'ludus-nimbus' }[];
};

/** A whole, non-negative number from a bigint column: a JSON number, or the text a driver may send it as (anything else is null). */
const wholeOf = (value: unknown): number | null => {
  const number = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value;
  return whole(number) ? number : null;
};
/** A slot index as the cursor writes it: canonical decimal digits, no sign, padding or space, and a safe integer. */
const SLOT_INDEX = /^(0|[1-9]\d{0,14})$/;
/**
 * The My bouts cursor, the slot index of the last bout fetched: none when absent or null, `unavailable` for anything else that is
 * not a whole slot index (an empty string included, which no page ever issues), before any query is built from it. The fixture
 * gateway applies the same rule.
 */
export function parseBoutsCursor(cursor?: string | null): number | null {
  if (cursor === undefined || cursor === null) return null;
  if (typeof cursor !== 'string' || !SLOT_INDEX.test(cursor)) throw new GatewayReadError('unavailable');
  return Number(cursor);
}
/** The My bouts read's options, checked before any query is built: the cursor, and the filter as the result word it asks the server for (null for All). */
export function parseBoutsRead(filter: BoutFilter, cursor?: string | null): { before: number | null; result: 'victory' | 'defeat' | null } {
  const before = parseBoutsCursor(cursor);
  if (filter !== 'all' && filter !== 'won' && filter !== 'lost') throw new GatewayReadError('unavailable');
  return { before, result: filter === 'won' ? 'victory' : filter === 'lost' ? 'defeat' : null };
}
/**
 * The cursor after a page: the slot index of the last row FETCHED when a full page was (rows left out of the list included, so a
 * left-out row never makes the next page repeat), none for a short page. A full page whose last row has no readable slot gives
 * nothing to continue from: `unavailable`, never a list silently cut short.
 */
export function nextBoutsCursor(fetched: number, lastSlotIndex: unknown): string | null {
  if (fetched < BOUTS_PAGE) return null;
  const slot = wholeOf(lastSlotIndex);
  if (slot === null) throw new GatewayReadError('unavailable');
  return String(slot);
}

type BoutInput = { activityId: unknown; gladiatorId: string; slotIndex: unknown; startsAtMs: unknown; kind: unknown; summary: unknown; lastBout: LastBout | null;
  /** A v3 evening's bout stages by ordinal (its round), read only while the replay is kept; each names its own bout's opponent. */
  boutStages?: ReadonlyMap<number, LastBout> | null };
/** A bout read and checked, before its opponent: what a row of `activities` says (the replay's state decides whether the names are read). */
type BoutParts = Omit<MyBout, 'opponent' | 'tieBreak' | 'round' | 'evening' | 'ratingBefore'> & { gladiatorId: string; eveningBouts?: EveningBoutSummary[];
  ratingBefore?: number };
const ACTIVITY_ID = GLADIATOR_ID;
const EVENING_KINDS: readonly unknown[] = ['human', 'npc', 'bot'];
/**
 * A v3 evening summary's `bouts` (SQL35 section 4), or null when it is not what settlement writes: one to three bouts, rounds 1, 2, 3
 * in order, each with its opponent's kind, a victory or defeat, a whole renown and a whole (possibly negative) rating change.
 */
function eveningBoutsOf(value: unknown): EveningBoutSummary[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 3) return null;
  const bouts: EveningBoutSummary[] = [];
  for (const [index, bout] of value.entries()) {
    if (!record(bout) || bout.round !== index + 1 || !EVENING_KINDS.includes(bout.kind) || (bout.result !== 'victory' && bout.result !== 'defeat')
      || !whole(bout.renown) || typeof bout.ratingDelta !== 'number' || !Number.isSafeInteger(bout.ratingDelta)) return null;
    bouts.push({ round: bout.round as EveningBoutSummary['round'], kind: bout.kind as EveningBoutSummary['kind'], result: bout.result, renown: bout.renown,
      ratingDelta: bout.ratingDelta });
  }
  return bouts;
}
/**
 * A row of the owner's own `activities` as a bout, or null for one it cannot show faithfully: an id that is not a uuid, a slot or
 * start that is not a whole number, a kind that is not Arena or tournament or that its summary disagrees with, a result word, a
 * renown or a settlement time it does not understand, a rating change that is not a whole number, or a replay state it does not know.
 */
function boutParts(input: Omit<BoutInput, 'lastBout'>): BoutParts | null {
  const { activityId, gladiatorId, kind } = input, slotIndex = wholeOf(input.slotIndex), startsAtMs = wholeOf(input.startsAtMs);
  if (typeof activityId !== 'string' || !ACTIVITY_ID.test(activityId) || typeof gladiatorId !== 'string' || (kind !== 'arena' && kind !== 'tournament')
    || slotIndex === null || startsAtMs === null || typeof input.summary !== 'object' || input.summary === null || Array.isArray(input.summary)) return null;
  const summary = input.summary as Partial<ActivitySummary>, rewards = summary.rewards as Partial<CreditedRewards> | null | undefined;
  const expiry = summary.replayExpiry as { state?: unknown; expiresAtMs?: unknown } | null | undefined, delta: unknown = summary.ratingDelta;
  const replayExpiry: MyBout['replayExpiry'] | null = expiry?.state === 'expired' ? { state: 'expired' }
    : expiry?.state === 'available' && whole(expiry.expiresAtMs) ? { state: 'available', expiresAtMs: expiry.expiresAtMs } : null;
  if (summary.resolvedKind !== kind || (summary.result !== 'victory' && summary.result !== 'defeat' && summary.result !== 'completed') || typeof rewards !== 'object' || rewards === null
    || !whole(rewards.renown) || !whole(summary.settledAtMs) || (delta !== undefined && delta !== null && !Number.isSafeInteger(delta)) || replayExpiry === null) return null;
  // A v3 evening (2.0): its bouts, only on an Arena row and only as settlement writes them; a row with anything else is left out.
  const eveningBouts = summary.bouts === undefined ? null : eveningBoutsOf(summary.bouts);
  if (summary.bouts !== undefined && (eveningBouts === null || kind !== 'arena')) return null;
  return { activityId, gladiatorId, kind, slotIndex, foughtAtMs: kind === 'arena' ? startsAtMs + RULES_V1.arena.revealAfterMs : startsAtMs, settledAtMs: summary.settledAtMs,
    result: summary.result, renown: rewards.renown, ratingDelta: typeof delta === 'number' ? delta : null, replayExpiry,
    ...(kind === 'arena' && summary.arenaMode === 'unranked' ? { arenaMode: 'unranked' as const } : {}), ...(eveningBouts ? { eveningBouts } : {}),
    // Task 16 fix round 1: a v3 evening's rating before it, when the summary carries a whole one.
    ...(eveningBouts && whole(summary.ratingBefore) ? { ratingBefore: summary.ratingBefore } : {}) };
}
const TIE_BREAKS: readonly unknown[] = ['simultaneous-defeat', 'equal-health-fraction'];
/**
 * The bout with what its run's last bout says: the opponent (the participant whose gladiator id is not the row's; an NPC fallback
 * has none), whether a seeded tie-break decided it, and a tournament's round. Nothing of it for a replay that is no longer kept
 * (`expired`), and nothing of it unless the row's own gladiator is exactly one of the two participants: a bout that is not the owner's
 * never lends a row its opponent, its tie-break or its round (Arena replays Task 2 review, carried to Task 4).
 */
function withLastBout(parts: BoutParts, lastBout: LastBout | null, boutStages: ReadonlyMap<number, LastBout> | null = null): MyBout {
  const { gladiatorId, eveningBouts, ratingBefore, ...bout } = parts;
  const keeps = bout.replayExpiry.state === 'available';
  if (eveningBouts) {
    // A v3 evening (2.0): no single opponent for the row; each bout is named from its own round's stage, under the same rule.
    return { ...bout, tieBreak: false, round: null, opponent: null, ...(ratingBefore !== undefined ? { ratingBefore } : {}), evening: { bouts: eveningBouts.map(evening => {
      const named = boutNames(gladiatorId, keeps ? boutStages?.get(evening.round) ?? null : null, evening.kind === 'bot');
      return { ...evening, opponent: named.opponent, tieBreak: named.tieBreak };
    }) } };
  }
  const named = boutNames(gladiatorId, keeps ? lastBout : null, bout.arenaMode === 'unranked');
  return { ...bout, tieBreak: named.tieBreak, round: named.log !== null && bout.kind === 'tournament' ? tournamentRound(named.log.label) : null, opponent: named.opponent };
}
/** What a kept bout stage says of `gladiatorId`'s bout: its log only when that gladiator is exactly one of the two participants. */
function boutNames(gladiatorId: string, kept: LastBout | null, unranked: boolean): { log: LastBout | null; opponent: MyBout['opponent']; tieBreak: boolean } {
  const mine = kept?.participants.filter(p => p.gladiatorId === gladiatorId) ?? [], other = kept?.participants.filter(p => p.gladiatorId !== gladiatorId) ?? [];
  const log = kept !== null && kept.participants.length === 2 && mine.length === 1 && other.length === 1 ? kept : null;
  return { log, tieBreak: log !== null && TIE_BREAKS.includes(log.tieBreakReason),
    opponent: log !== null ? { name: other[0].name, npc: other[0].gladiatorId === null,
      ...(unranked && other[0].gladiatorId !== null && other[0].botTeam === 'ludus-nimbus' ? { botTeam: other[0].botTeam } : {}) } : null };
}
/**
 * One of the owner's bouts as My bouts shows it, or null for a row it cannot show faithfully. `lastBout` is the run's last bout, read
 * only while the replay is kept (and `boutStages` a v3 evening's bout stages by round); the fixture gateway builds its rows through
 * this too, so the preview and the live read agree.
 */
export function boutOf(input: BoutInput): MyBout | null {
  const parts = boutParts(input);
  return parts && withLastBout(parts, input.lastBout, input.boutStages ?? null);
}

const NAMES_PAGE = 50;
/** The stage label, tie-break reason and each participant's public identity fields. */
const NAMES_SELECT = 'activity_id,ordinal,label:stage->>label,tieBreakReason:stage->battleLog->>tieBreakReason,'
  + 'p0id:stage->battleLog->participants->0->>id,p0gladiator:stage->battleLog->participants->0->>gladiatorId,p0name:stage->battleLog->participants->0->>name,'
  + 'p1id:stage->battleLog->participants->1->>id,p1gladiator:stage->battleLog->participants->1->>gladiatorId,p1name:stage->battleLog->participants->1->>name,'
  + 'p0bot:stage->battleLog->participants->0->>botTeam,p1bot:stage->battleLog->participants->1->>botTeam';
type NameRow = Record<string, unknown>;
/** A names row as the last bout it is, or null when a field is missing or not what it should be (a participant needs an id and a name). */
function lastBoutOf(row: NameRow): LastBout | null {
  const participant = (i: 0 | 1) => {
    const id = row[`p${i}id`], gladiatorId = row[`p${i}gladiator`], name = row[`p${i}name`];
    return typeof id === 'string' && typeof name === 'string' && name !== '' && (gladiatorId === null || typeof gladiatorId === 'string')
      ? { id, gladiatorId, name, ...(row[`p${i}bot`] === 'ludus-nimbus' ? { botTeam: 'ludus-nimbus' as const } : {}) } : null;
  };
  const first = participant(0), second = participant(1), { label, tieBreakReason } = row;
  return typeof label === 'string' && (tieBreakReason === null || typeof tieBreakReason === 'string') && first && second ? { label, tieBreakReason, participants: [first, second] } : null;
}
/**
 * The last bout of each of `ids` (activity ids) that has one revealed by `nowMs`, from the public `visible_events` view in the
 * pages the Data API allows: bout stages of those activities in activity and ordinal order, each page continuing after the last row
 * of the one before (`or(activity_id.gt.X,and(activity_id.eq.X,ordinal.gt.N))`) until a short page. The bout with the highest
 * ordinal of an activity is its last (a run's bouts are numbered by round). A read that does not move forward is `unavailable`.
 * `byOrdinal` keeps every bout stage read, by activity and ordinal: a v3 evening's bout of round r is its stage r (2.0).
 */
async function readLastBouts(client: SupabaseClient, ids: readonly string[], nowMs: number):
  Promise<{ latest: Map<string, LastBout>; byOrdinal: Map<string, Map<number, LastBout>> }> {
  const wanted = new Set(ids), latest = new Map<string, { ordinal: number; row: NameRow }>(), byOrdinal = new Map<string, Map<number, LastBout>>();
  let after: { id: string; ordinal: number } | null = null;
  for (;;) {
    let query = client.from('visible_events').select(NAMES_SELECT).in('activity_id', [...wanted]).eq('stage->>kind', 'bout').lte('reveal_at_ms', nowMs)
      .order('activity_id').order('ordinal').limit(NAMES_PAGE);
    if (after) query = query.or(`activity_id.gt.${after.id},and(activity_id.eq.${after.id},ordinal.gt.${after.ordinal})`);
    const page = (checked(await query) as unknown as NameRow[]).slice(0, NAMES_PAGE);
    for (const row of page) {
      const id = row.activity_id, ordinal = wholeOf(row.ordinal);
      if (typeof id !== 'string' || ordinal === null || !wanted.has(id)) continue;
      if ((latest.get(id)?.ordinal ?? -1) < ordinal) latest.set(id, { ordinal, row });
      const bout = lastBoutOf(row);
      if (bout) byOrdinal.set(id, (byOrdinal.get(id) ?? new Map<number, LastBout>()).set(ordinal, bout));
    }
    if (page.length < NAMES_PAGE) break;
    const tail = page[page.length - 1], id = tail.activity_id, ordinal = wholeOf(tail.ordinal);
    if (typeof id !== 'string' || !ACTIVITY_ID.test(id) || ordinal === null || (after !== null && !(id > after.id || (id === after.id && ordinal > after.ordinal)))) {
      throw new GatewayReadError('unavailable');
    }
    after = { id, ordinal };
  }
  const lastBouts = new Map<string, LastBout>();
  for (const [id, { row }] of latest) {
    const bout = lastBoutOf(row);
    if (bout) lastBouts.set(id, bout);
  }
  return { latest: lastBouts, byOrdinal };
}
type BoutRow = { id: unknown; gladiator_id: unknown; slot_index: unknown; starts_at_ms: unknown; resolved_kind: unknown; settled_at_ms: unknown; summary: unknown };
/**
 * One page (20) of the owner's own settled Arena and tournament bouts, newest first by slot, from the owner-only `activities`
 * table (row security shows a signed-in reader its own rows; a visitor has no access): completed, with a summary, settled at or
 * before the server's now (the timeline's own reveal rule). Won and Lost are asked of the server (`summary->>result`), and the
 * cursor is the slot index of the last row fetched (`slot_index <`). Only those columns cross: never a seed, snapshot or receipt.
 * A row this client cannot show is left out rather than failing the list (the cursor still comes from it).
 *
 * The opponents come from ONE more read of the public `visible_events` view, only for the rows whose replay is kept at the server's
 * now (an expired one never names an opponent): see `readLastBouts`. Either request failing fails the page, so a list is never half
 * named. A malformed cursor or filter is refused before any request.
 */
export async function readBouts(client: SupabaseClient, filter: BoutFilter, cursor?: string): Promise<BoutsPage> {
  const options = parseBoutsRead(filter, cursor);
  const clock = await readRevision(client);
  let query = client.from('activities').select('id,gladiator_id,slot_index,starts_at_ms,resolved_kind,settled_at_ms,summary')
    .eq('status', 'completed').in('resolved_kind', ['arena', 'tournament']).not('summary', 'is', null).lte('settled_at_ms', clock.serverNowMs);
  // Won and Lost list every row of that result and, since 2.0, every v3 evening that holds a bout of it (Task 16 fix round 1, review
  // Important 1: the approved mockup's chips filter bouts). The bouts' JSON text holds "victory" or "defeat" only as a bout's result.
  if (options.result) query = query.or(`summary->>result.eq.${options.result},summary->>bouts.like.*${options.result}*`);
  if (options.before !== null) query = query.lt('slot_index', options.before);
  const fetched = (checked(await query.order('slot_index', { ascending: false }).limit(BOUTS_PAGE)) as unknown as BoutRow[]).slice(0, BOUTS_PAGE);
  const parts = fetched.map(row => (typeof row.gladiator_id === 'string'
    ? boutParts({ activityId: row.id, gladiatorId: row.gladiator_id, slotIndex: row.slot_index, startsAtMs: row.starts_at_ms, kind: row.resolved_kind, summary: row.summary }) : null));
  const kept = [...new Set(parts.flatMap(part => (part && replayKept(part.replayExpiry, clock.serverNowMs) ? [part.activityId] : [])))];
  const { latest, byOrdinal } = kept.length > 0 ? await readLastBouts(client, kept, clock.serverNowMs)
    : { latest: new Map<string, LastBout>(), byOrdinal: new Map<string, Map<number, LastBout>>() };
  return { rows: parts.flatMap(part => (part ? [withLastBout(part, latest.get(part.activityId) ?? null, byOrdinal.get(part.activityId) ?? null)] : [])),
    nextCursor: nextBoutsCursor(fetched.length, fetched.at(-1)?.slot_index) };
}

const STANDINGS_PAGE = 50;
const SEASONS_PAGE = 50;
/** A season id is a canonical non-negative integer string (at most 15 digits, so a safe integer): no sign, padding, space or syntax. */
const SEASON_ID = /^(0|[1-9]\d{0,14})$/;
const STANDINGS_CURSOR = /^(\d{1,15}):(\d{1,15})$/;
/**
 * The standings read's options, checked before any query is built, so the fixture gateway applies the same rules: a league's
 * page is picked by the cursor `season:rank` first, then by `seasonId`. A cursor, when given (even empty), must be well formed.
 * A `seasonId`, when given, must be a canonical non-negative integer string, and is checked even beside a cursor; anything
 * else is `unavailable`. Whether a season exists is not checked here.
 */
export function parseStandingsRead(cursor?: string, seasonId?: string): { cursor: { season: number; after: number } | null; seasonId: number | null } {
  if (seasonId !== undefined && (typeof seasonId !== 'string' || !SEASON_ID.test(seasonId))) throw new GatewayReadError('unavailable');
  const named = seasonId === undefined ? null : Number(seasonId);
  if (cursor === undefined) return { cursor: null, seasonId: named };
  const match = typeof cursor === 'string' ? STANDINGS_CURSOR.exec(cursor) : null;
  if (!match) throw new GatewayReadError('unavailable');
  return { cursor: { season: Number(match[1]), after: Number(match[2]) }, seasonId: named };
}
type SeasonRead = { season_index: number; starts_at_ms: number; ends_at_ms: number; closed_at_ms: number | null; rules_version?: unknown };
/**
 * The seasons from the public `seasons` table, newest first, at most 50 rows (the Data API caps a response there too). A
 * visitor reads it as `anon`. `closedAtMs` is null for the open season; an empty list means no season has started yet. Each
 * season's `rulesVersion` (Patch 1.6, M27) is the text of its `rules_version`, absent when the row names none.
 */
/** One demotion mark of a closed v3 season (Task 16 fix round 1, SQL35 section 7): the gladiator, its league that season and the one below. */
export type SeasonDemotion = { seasonId: string; league: LeagueId; gladiatorId: string; toLeague: LeagueId };
const DEMOTION_PAGE = 1000;
/** Whether `to` is the league right below `from` (the five adjacent pairs a close may write). */
const oneBelow = (from: unknown, to: unknown) => typeof from === 'string' && typeof to === 'string' && LEAGUES.indexOf(from) > 0
  && LEAGUES.indexOf(to) === LEAGUES.indexOf(from) - 1;
/** The options of the demotion-marks read, checked before any request: a season id and one of the six leagues, else `unavailable`. */
export function parseSeasonDemotionsRead(seasonId: string, league: LeagueId): { season: number; league: LeagueId } {
  if (typeof seasonId !== 'string' || !SEASON_ID.test(seasonId) || !LEAGUES.includes(league)) throw new GatewayReadError('unavailable');
  return { season: Number(seasonId), league };
}
/**
 * The demotion marks of one league of a closed season (Task 16 fix round 1): the public `season_demotions` rows (readable by everyone, as
 * the standings archive), at most 1,000. A row that is not one league down is left out.
 */
export async function readSeasonDemotions(client: SupabaseClient, seasonId: string, league: LeagueId): Promise<SeasonDemotion[]> {
  const read = parseSeasonDemotionsRead(seasonId, league);
  const rows = checked(await client.from('season_demotions').select('season_index,league,gladiator_id,to_league').eq('season_index', read.season)
    .eq('league', read.league).order('gladiator_id').limit(DEMOTION_PAGE)) as unknown as Record<string, unknown>[];
  return rows.flatMap(row => (wholeOf(row.season_index) === read.season && row.league === read.league && typeof row.gladiator_id === 'string'
    && oneBelow(row.league, row.to_league) ? [{ seasonId, league: read.league, gladiatorId: row.gladiator_id, toLeague: row.to_league as LeagueId }] : []));
}
/**
 * One of the owner's own demotions (Task 16 fix round 1): the season it closed, the league it left and the one below, the regular-Arena
 * human bouts and wins that season the rule counted, and when the close ran.
 */
export type DemotionNotice = { gladiatorId: string; seasonId: string; fromLeague: LeagueId; toLeague: LeagueId; wins: number; bouts: number; demotedAtMs: number };
/**
 * The owner's own demotion notices, newest season first, at most 20 (Task 16 fix round 1): `league_demotion_notices`, whose row security
 * shows a signed-in reader its own gladiators' rows only (a visitor has no access). A malformed row is left out.
 */
export async function readDemotionNotices(client: SupabaseClient): Promise<DemotionNotice[]> {
  const rows = checked(await client.from('league_demotion_notices').select('gladiator_id,season_index,from_league,to_league,wins,bouts,demoted_at_ms')
    .order('season_index', { ascending: false }).limit(20)) as unknown as Record<string, unknown>[];
  return rows.flatMap(row => {
    const season = wholeOf(row.season_index), wins = wholeOf(row.wins), bouts = wholeOf(row.bouts), at = wholeOf(row.demoted_at_ms);
    return typeof row.gladiator_id === 'string' && season !== null && wins !== null && bouts !== null && at !== null && wins <= bouts
      && oneBelow(row.from_league, row.to_league) ? [{ gladiatorId: row.gladiator_id, seasonId: String(season), fromLeague: row.from_league as LeagueId,
        toLeague: row.to_league as LeagueId, wins, bouts, demotedAtMs: at }] : [];
  });
}

export async function readSeasons(client: SupabaseClient): Promise<SeasonView[]> {
  const rows = checked(await client.from('seasons').select('season_index,starts_at_ms,ends_at_ms,closed_at_ms,rules_version')
    .order('season_index', { ascending: false }).limit(SEASONS_PAGE)) as SeasonRead[];
  return rows.slice(0, SEASONS_PAGE).map(row => ({ seasonId: String(row.season_index), startsAtMs: Number(row.starts_at_ms), endsAtMs: Number(row.ends_at_ms),
    closedAtMs: row.closed_at_ms === null || row.closed_at_ms === undefined ? null : Number(row.closed_at_ms),
    ...(typeof row.rules_version === 'string' ? { rulesVersion: row.rules_version } : {}) }));
}
/** A season's index and whether it is closed, from its `seasons` row (the latest season's when `season` is null); null when there is no row. */
async function seasonState(client: SupabaseClient, season: number | null): Promise<{ season: number; closed: boolean } | null> {
  const query = client.from('seasons').select('season_index,closed_at_ms');
  const rows = checked(await (season === null ? query.order('season_index', { ascending: false }) : query.eq('season_index', season)).limit(1)) as
    Pick<SeasonRead, 'season_index' | 'closed_at_ms'>[];
  return rows.length ? { season: Number(rows[0].season_index), closed: rows[0].closed_at_ms !== null && rows[0].closed_at_ms !== undefined } : null;
}
/**
 * The latest season: the newest `public.seasons` row; with no such row yet, the latest season of Task 16's projection table
 * (which is open), or null when there is none.
 */
async function latestSeason(client: SupabaseClient): Promise<{ season: number; closed: boolean } | null> {
  const latest = await seasonState(client, null);
  if (latest) return latest;
  // max(season_index) from the projection table, whose index leads with season_index; the ranked view would evaluate its
  // window function and promotion check over every row first.
  const probe = checked(await client.from('arena_standings').select('season_index').order('season_index', { ascending: false }).limit(1));
  return probe.length ? { season: Number(probe[0].season_index), closed: false } : null;
}
/** The live view's columns, and the archive's: the same plus the flags and award place frozen at the close. */
const LIVE_COLUMNS = 'gladiator_id,name,rating,human_wins,human_losses,rank,promoted,reward_eligible';
const ARCHIVE_COLUMNS = 'gladiator_id,name,rating,human_wins,human_losses,rank,promoted,inactive,reward_eligible,award_place';
type StandingRead = { gladiator_id: string; name: string; rating: number; human_wins: number; human_losses: number; rank: number; promoted: boolean;
  reward_eligible: boolean; inactive?: boolean; award_place?: number | null };
/** One row of the live view (`closed` false) or of the archive: an open season has no award place and counts inactive from its bouts. */
function standingRow(row: StandingRead, closed: boolean): StandingRow {
  const humanWins = Number(row.human_wins), humanLosses = Number(row.human_losses);
  const place = Number(row.award_place);
  return { rank: Number(row.rank), gladiatorId: row.gladiator_id, name: row.name, rating: Number(row.rating), humanWins, humanLosses,
    promoted: row.promoted === true, inactive: closed ? row.inactive === true : humanWins + humanLosses === 0, rewardEligible: row.reward_eligible === true,
    awardPlace: closed && (place === 1 || place === 2 || place === 3) ? place : null };
}
/**
 * One league's standings of one season (spec §8.3 order: rating, human wins, fewer human losses, stable id), at most 50 rows
 * per page. The season is picked, in this order, by the cursor `season:rank` (later pages stay in their season and start
 * after the rank), then by `seasonId` (which must name a `public.seasons` row, else `unavailable`), then it is the latest
 * `public.seasons` row; with no such row yet, the latest season of Task 16's projection table, which is open, or none.
 * An open season reads the public invoker view, whose `reward_eligible` is the database's highest-qualifying-league rule;
 * a closed season (its row has `closed_at_ms`) reads the frozen archive `season_standings` with `archived: true`, whose
 * flags and award place are as fixed at the close. A cursor's season is trusted, since only this read issues cursors: with
 * no `seasons` row for it (a world that has none) it reads as open.
 */
export async function readStandings(client: SupabaseClient, league: LeagueId, cursor?: string, seasonId?: string): Promise<StandingsPage> {
  if (!LEAGUES.includes(league)) throw new GatewayReadError('unavailable');
  const read = parseStandingsRead(cursor, seasonId);
  let season: number | null = null, closed = false, after = 0;
  if (read.cursor) {
    ({ season, after } = read.cursor);
    closed = (await seasonState(client, season))?.closed ?? false;
  } else if (read.seasonId !== null) {
    const named = await seasonState(client, read.seasonId);
    if (!named) throw new GatewayReadError('unavailable');
    ({ season, closed } = named);
  } else {
    const latest = await latestSeason(client);
    if (latest) ({ season, closed } = latest);
  }
  if (season === null) return { league, seasonId: '', archived: false, rows: [], nextCursor: null };
  // The Data API caps a response at 50 rows (config max_rows), so a full page is what signals a possible next page.
  const rows = checked(await client.from(closed ? 'season_standings' : 'arena_standing_reads').select(closed ? ARCHIVE_COLUMNS : LIVE_COLUMNS)
    .eq('league', league).eq('season_index', season).gt('rank', after).order('rank').limit(STANDINGS_PAGE)) as unknown as StandingRead[];
  const page = rows.slice(0, STANDINGS_PAGE).map(row => standingRow(row, closed));
  return { league, seasonId: String(season), archived: closed, rows: page,
    nextCursor: page.length === STANDINGS_PAGE ? `${season}:${page.at(-1)!.rank}` : null };
}

/**
 * One gladiator's row of a league in the current season (Task 21.4: the owner's season rank and human bouts in "Your
 * standing", also when it is outside the loaded pages), or null when it has no rating row there. The current season is the
 * one `readStandings` picks without a cursor or season id; when that latest season is already closed there is no current
 * season, so null. The row comes from the public ranked view filtered by league, season and gladiator: the gladiator filter
 * applies after the view's window, so the rank is the row's rank in the whole league. A malformed league or gladiator id
 * is `unavailable` before any query.
 */
export async function readStandingOf(client: SupabaseClient, league: LeagueId, gladiatorId: GladiatorId): Promise<StandingRow | null> {
  const id = parseStandingOf(league, gladiatorId);
  const latest = await latestSeason(client);
  if (!latest || latest.closed) return null;
  const rows = checked(await client.from('arena_standing_reads').select(LIVE_COLUMNS).eq('league', league).eq('season_index', latest.season)
    .eq('gladiator_id', id).limit(1)) as unknown as StandingRead[];
  return rows.length ? standingRow(rows[0], false) : null;
}
/**
 * The one-row standing read's options, checked before any query (the fixture gateway applies the same rule): a known league
 * and a gladiator id, which is returned lowercased; anything else is `unavailable`.
 */
export function parseStandingOf(league: LeagueId, gladiatorId: GladiatorId): GladiatorId {
  if (!LEAGUES.includes(league) || typeof gladiatorId !== 'string' || !GLADIATOR_ID.test(gladiatorId)) throw new GatewayReadError('unavailable');
  return gladiatorId.toLowerCase();
}

const PAGE = 50;
/**
 * The result fields a polled tournament read needs, by PostgREST JSON-path selection on `result`: participants, winner,
 * bye and the fight summary (duration, victory and tie-break reasons). Never the battle log (2b review I1): a late
 * 50-entrant view carried about half a megabyte of logs on every poll. A log loads on demand (`readTournamentLog`). Seven
 * days after the tournament, cleanup replaces the log with `result.fight` (Task 22), which carries the same summary.
 */
const POLLED_RESULT = 'bout_id,ordinal,participants:result->participants,winnerId:result->>winnerId,bye:result->bye,fight:result->fight,'
  + 'durationMs:result->battleLog->durationMs,victoryReason:result->battleLog->>victoryReason,tieBreakReason:result->battleLog->>tieBreakReason';
type PolledResultRow = { bout_id: string; ordinal: number; participants: TournamentEntrant[]; winnerId: GladiatorId; bye: boolean;
  fight?: unknown; durationMs: unknown; victoryReason: unknown; tieBreakReason: unknown };
/**
 * A polled row as the view's revealed result: its fight summary is the compacted `result.fight` when there is one, else
 * read through the log (only its three fields cross either way). The stage core checks it is well formed before showing it.
 */
function polledResult(row: PolledResultRow): NonNullable<TournamentBout['revealedResult']> {
  const result: NonNullable<TournamentBout['revealedResult']> = { participants: row.participants, winnerId: row.winnerId, bye: row.bye };
  const compacted = row.fight !== null && typeof row.fight === 'object' ? row.fight as Record<string, unknown> : null;
  const { durationMs, victoryReason, tieBreakReason } = compacted ?? row;
  if (durationMs != null || victoryReason != null || tieBreakReason != null) {
    result.fight = { durationMs, victoryReason, tieBreakReason: tieBreakReason ?? null } as NonNullable<typeof result.fight>;
  }
  return result;
}
type TournamentRow = { id: string; slot_index: number; league: LeagueId; starts_at_ms: number; ends_at_ms: number; status: 'active' | 'insufficient-entrants';
  entrants: TournamentEntrant[]; bracket: TournamentView['bracket']; bouts: Omit<TournamentBout, 'revealedResult'>[]; reveal_at_ms: number[] };
type PlacementRow = { gladiator_id: string; activity_id: string; place: number };
const byName = (a: TournamentEntrant, b: TournamentEntrant) => (a.name < b.name ? -1 : a.name > b.name ? 1 : a.gladiatorId < b.gladiatorId ? -1 : 1);
/**
 * One league tournament from Task 19's public rows (RLS enforces database time on every result): the frame, its entrants
 * (by name, never in the private seeded order), the bracket's seeded first round from the start, each bout's result only
 * once it is due, and the placements, with their public completion only, once every entrant has settled. Its status is
 * `processing` while a due result or the settlement is missing, so a delay is never shown as a result. Results and
 * placements are read in pages of at most 50. Never rewards, receipts, ratings, seeds or battle logs (each result carries
 * its fight summary; `readTournamentLog` loads one bout's log on demand).
 */
export async function readTournament(client: SupabaseClient, id: string): Promise<TournamentView> {
  if (typeof id !== 'string' || !TOURNAMENT_ID.test(id)) throw new GatewayReadError('not-found');
  const clock = await readRevision(client);
  const row = checked<TournamentRow>(await client.from('tournament_views')
    .select('id,slot_index,league,starts_at_ms,ends_at_ms,status,entrants,bracket,bouts,reveal_at_ms').eq('id', id).maybeSingle());
  const results = new Map<string, TournamentBout['revealedResult']>();
  for (let ordinal = -1; ;) {
    const rows = checked(await client.from('tournament_bout_results').select(POLLED_RESULT).eq('tournament_id', id)
      .lte('reveal_at_ms', clock.serverNowMs).gt('ordinal', ordinal).order('ordinal').limit(PAGE)) as unknown as PolledResultRow[];
    for (const r of rows) results.set(r.bout_id, polledResult(r));
    if (rows.length < PAGE) break;
    ordinal = rows.at(-1)!.ordinal;
  }
  const entrants = [...row.entrants].map(e => ({ gladiatorId: e.gladiatorId, name: e.name, classId: e.classId })).sort(byName);
  const bouts: TournamentBout[] = row.bouts.map(b => ({ id: b.id, round: b.round, position: b.position, parentBoutIds: [...b.parentBoutIds],
    revealedResult: results.get(b.id) ?? null }));
  let placements: TournamentPlacement[] = [];
  if (row.status === 'active') {
    const placed: PlacementRow[] = [];
    for (let cursor: string | null = null; ;) {
      let query = client.from('tournament_placements').select('gladiator_id,activity_id,place').eq('tournament_id', id).order('gladiator_id').limit(PAGE);
      if (cursor) query = query.gt('gladiator_id', cursor);
      const rows = checked(await query) as PlacementRow[];
      placed.push(...rows);
      if (rows.length < PAGE) break;
      cursor = rows.at(-1)!.gladiator_id;
    }
    // Placements show only once every entrant has settled, each with its public completion.
    if (placed.length > 0 && placed.length === entrants.length) {
      const completions = new Map<string, PublicActivitySummary>();
      for (let start = 0; start < placed.length; start += PAGE) {
        const rows = checked(await client.from('recent_results').select('activity_id,summary')
          .in('activity_id', placed.slice(start, start + PAGE).map(p => p.activity_id)).lte('reveal_at_ms', clock.serverNowMs));
        for (const r of rows) completions.set(r.activity_id, r.summary);
      }
      if (placed.every(p => completions.has(p.activity_id))) {
        placements = placed.map(p => ({ gladiatorId: p.gladiator_id, place: Number(p.place), completion: completions.get(p.activity_id)! }))
          .sort((a, b) => a.place - b.place || (a.gladiatorId < b.gladiatorId ? -1 : 1));
      }
    }
  }
  const dueMissing = bouts.some(b => b.revealedResult === null && Number(row.reveal_at_ms[b.round - 1]) <= clock.serverNowMs);
  const status: TournamentView['status'] = row.status === 'insufficient-entrants' ? 'insufficient-entrants' : placements.length > 0 ? 'completed'
    : clock.serverNowMs >= Number(row.ends_at_ms) || dueMissing ? 'processing' : 'active';
  return { id: row.id, league: row.league, slotIndex: Number(row.slot_index), startsAtMs: Number(row.starts_at_ms), endsAtMs: Number(row.ends_at_ms),
    status, bracket: row.bracket, entrants, bouts, placements };
}

/**
 * One revealed tournament bout's battle log, on demand (2b review I1): only once its public result is due, under the same
 * RLS due-time filter as the polled read and also filtered by the sampled server time. A malformed bout id never reaches
 * a query. A bout that is not due, not published or a bye (no log) is `not-found`. Results are immutable, so callers
 * cache what this returns. From seven days after the tournament's end (by the sampled server time) the log is no longer
 * kept: `not-found` without asking for it, whether or not cleanup has compacted it yet (Task 22.5).
 */
export async function readTournamentLog(client: SupabaseClient, boutId: string): Promise<BattleLog> {
  if (typeof boutId !== 'string' || !TOURNAMENT_BOUT_ID.test(boutId)) throw new GatewayReadError('not-found');
  const clock = await readRevision(client);
  if (!tournamentReplayKept(tournamentEndsAtMs(boutId)!, clock.serverNowMs)) throw new GatewayReadError('not-found');
  const row = checked<{ battleLog: BattleLog | null }>(await client.from('tournament_bout_results').select('battleLog:result->battleLog')
    .eq('bout_id', boutId).lte('reveal_at_ms', clock.serverNowMs).maybeSingle());
  if (!row.battleLog || typeof row.battleLog !== 'object') throw new GatewayReadError('not-found');
  return row.battleLog;
}

const VICTORY_REASONS: readonly unknown[] = ['defeat', 'health-fraction', 'tie-break'];
const PARTY_STANCES: readonly unknown[] = ['balanced', 'defensive', 'offensive'];
const PARTY_CLASSES: readonly unknown[] = [null, 'berserker', 'guardian', 'duelist'];
const PARTY_STATS = ['strength', 'agility', 'vitality', 'endurance', 'precision'];
const positiveCount = (value: unknown): value is number => count(value) && value > 0;
/**
 * A stored party log's events besides its health-potion drinks, at most (`private.safe_party_log`): under the v2 120 s cap, the 250 ms
 * floor and one sweep every four attacks, 12 × 480 attacks, 6 × 120 × 5 extra sweep hits and the victory.
 */
export const PARTY_LOG_EVENT_CAP = 9_361;
const PVE_PARTY_LOG_EVENT_CAP = 9_520;
/** Whether a party log's events fit its cap: 9,361 besides the drinks, and at most one drink for each party unit (SQL34 B3). */
export function partyLogEventsFit(events: readonly unknown[], partyUnits: number): boolean {
  let drinks = 0;
  for (const event of events) if (record(event) && event.kind === 'potion') drinks++;
  return drinks <= partyUnits && events.length - drinks <= PARTY_LOG_EVENT_CAP;
}

/** Check the public log's structure before caching or replaying it. The server already projects the log's allowed keys. */
function isPartyLog(value: unknown, ref: DungeonFightRef): value is PartyBattleLog {
  if (!record(value) || typeof value.rulesVersion !== 'string' || !value.rulesVersion) return false;
  const pve = isPveVersion(value.pveVersion, value.rulesVersion);
  if ((value.pveVersion !== undefined && !pve) || value.battleId !== `${ref.runId}:fight:${ref.ordinal}`
    || Object.hasOwn(value, 'dungeonTargetingVersion') || Object.hasOwn(value, 'pve')
    || !count(value.durationMs) || value.durationMs > 120_000 || (value.winnerSide !== 0 && value.winnerSide !== 1)
    || !VICTORY_REASONS.includes(value.victoryReason) || (value.tieBreakReason !== null && !TIE_BREAKS.includes(value.tieBreakReason))
    || (value.victoryReason === 'tie-break') !== (value.tieBreakReason !== null)
    || !Array.isArray(value.participants) || value.participants.length < 2 || value.participants.length > 12
    || !Array.isArray(value.finalHp) || value.finalHp.length !== value.participants.length
    // SQL46's total includes role events. The earlier log cap allows up to six drinks in addition to the shared events.
    || !Array.isArray(value.events) || value.events.length < 1
    || value.events.length > (pve ? PVE_PARTY_LOG_EVENT_CAP : PARTY_LOG_EVENT_CAP + 6)) return false;
  const participants = new Map<string, { side: 0 | 1; role: string; maxHealth: number; pveRole?: PveRole }>();
  const sideSizes = [0, 0];
  for (const [index, player] of value.participants.entries()) {
    const hp: unknown = value.finalHp[index];
    if (!record(player) || typeof player.id !== 'string' || !player.id || participants.has(player.id) || Object.hasOwn(player, 'targetPriority')
      || typeof player.name !== 'string' || !player.name || (player.gladiatorId !== null && typeof player.gladiatorId !== 'string')
      || (player.side !== 0 && player.side !== 1) || (player.seat !== null && player.seat !== 0 && player.seat !== 1 && player.seat !== 2)
      || !PARTY_CLASSES.includes(player.classId) || !PARTY_STANCES.includes(player.stance)
      || !positiveCount(player.maxHealth) || !positiveCount(player.initialHealth) || player.initialHealth > player.maxHealth
      || !count(hp) || hp > player.maxHealth || !positiveCount(player.efficiencyBasisPoints) || !count(player.attackIntervalMs) || player.attackIntervalMs < 250
      || !finite(player.armor) || !finite(player.weaponDamage) || !record(player.attributes)
      // 2.0 (rules v3): the Arena aim, a finite nonnegative fraction, only in v3 logs; kept as it is.
      || (player.arenaHitBonus !== undefined && !finite(player.arenaHitBonus))
      || !Array.isArray(player.equipmentSilhouettes) || !player.equipmentSilhouettes.every(x => typeof x === 'string')) return false;
    const attributes = player.attributes;
    if (!PARTY_STATS.every(stat => finite(attributes[stat]))) return false;
    const { side, role } = player;
    if (typeof role !== 'string' || (side === 0 ? !['gladiator', 'bot', 'hireling'].includes(role)
      : (role !== 'monster' && role !== 'major') || player.seat !== null)
      || (role === 'bot' && (player.seat === null || player.gladiatorId !== player.id))
      || (player.botTeam !== undefined && (role !== 'bot' || player.botTeam !== 'ludus-nimbus'))) return false;
    let pveRole: PveRole | undefined;
    if (player.pveRole !== undefined) {
      if (!pve || side !== 0 || role !== 'gladiator' || !isPveRole(player.pveRole)) return false;
      pveRole = player.pveRole;
    }
    if (player.elements !== undefined && (!pve || role === 'bot' || role === 'hireling' || !isElementProfile(player.elements))) return false;
    participants.set(player.id, { side, role, maxHealth: player.maxHealth, pveRole });
    sideSizes[side]++;
  }
  if (sideSizes.some(size => size < 1 || size > 6) || (!pve && !partyLogEventsFit(value.events, sideSizes[0]))) return false;
  let elapsed = 0;
  const drank = new Set<string>();
  const marked = new Set<string>();
  for (const [index, event] of value.events.entries()) {
    if (!record(event) || event.sequence !== index || !count(event.elapsedMs) || event.elapsedMs < elapsed || event.elapsedMs > value.durationMs) return false;
    const hasTargetReason = Object.hasOwn(event, 'targetReason');
    if (hasTargetReason && event.kind !== 'attack') return false;
    const hasPveAttack = ['elemental', 'pveAbility', 'protection'].some(key => Object.hasOwn(event, key));
    if (hasPveAttack && (!pve || event.kind !== 'attack')) return false;
    elapsed = event.elapsedMs;
    if (index === value.events.length - 1) {
      if (event.kind !== 'victory' || elapsed !== value.durationMs || event.winnerSide !== value.winnerSide || event.reason !== value.victoryReason) return false;
    } else if (event.kind === 'potion') {
      if (typeof event.drinkerId !== 'string' || ![25, 40, 60].includes(event.belowPercent as number)
        || !positiveCount(event.healthBefore) || !count(event.healthAfter)) return false;
      const drinker = participants.get(event.drinkerId);
      if (!drinker || drinker.side !== 0 || drank.has(event.drinkerId)
        || event.healthBefore * 100 >= (event.belowPercent as number) * drinker.maxHealth
        || event.healthAfter <= event.healthBefore || event.healthAfter > drinker.maxHealth) return false;
      drank.add(event.drinkerId);
    } else if (event.kind === 'ability') {
      if (!pve || typeof event.casterId !== 'string') return false;
      const caster = participants.get(event.casterId);
      if (!caster?.pveRole || event.ability !== caster.pveRole.ability) return false;
      const ranged = event.ability === 'longshot' || event.ability === 'split-shot';
      if (ranged ? (typeof event.targetId !== 'string' || participants.get(event.targetId)?.side !== 1) : Object.hasOwn(event, 'targetId')) return false;
    } else {
      if (event.kind !== 'attack' || typeof event.attackerId !== 'string' || typeof event.defenderId !== 'string'
        || ![event.hit, event.critical, event.defend, event.evade, event.sweep].every(flag => typeof flag === 'boolean')
        || !count(event.damage) || !count(event.healthBefore) || !count(event.healthAfter)) return false;
      const attacker = participants.get(event.attackerId), defender = participants.get(event.defenderId);
      if (!attacker || !defender || attacker.side === defender.side || (event.sweep && attacker.role !== 'major')) return false;
      if (event.elemental !== undefined) {
        const part = event.elemental;
        if (!event.hit || !record(part) || !PVE_ELEMENTS.includes(part.element as PveElementId)
          || !count(part.damage) || part.damage > event.damage) return false;
      }
      if (event.pveAbility !== undefined) {
        const link = event.pveAbility;
        if (!record(link) || typeof link.sourceId !== 'string') return false;
        const source = participants.get(link.sourceId);
        if (!source?.pveRole || source.side !== attacker.side || link.ability !== source.pveRole.ability) return false;
      }
      if (event.protection !== undefined) {
        const protection = event.protection;
        if (!event.hit || !record(protection) || typeof protection.sourceId !== 'string' || !positiveCount(protection.prevented)) return false;
        const source = participants.get(protection.sourceId);
        if (!source?.pveRole || source.side !== defender.side || protection.ability !== source.pveRole.ability) return false;
      }
      if (hasTargetReason) {
        if (value.rulesVersion !== 'v3' || attacker.role !== 'gladiator' || sideSizes[1] < 2 || marked.has(event.attackerId)
          || (event.targetReason !== 'hardest-hitter' && event.targetReason !== 'fastest-attacker')) return false;
        marked.add(event.attackerId);
      }
    }
  }
  // As on the server, only a unit that drank can finish above its encounter's starting health.
  for (const [index, player] of value.participants.entries()) {
    if (!drank.has(player.id) && value.finalHp[index] > player.initialHealth) return false;
  }
  return true;
}

/** Only the exact requested fight, with reveal enforced by the table's public server-clock RLS. */
export async function readDungeonFight(client: SupabaseClient, runId: string, ordinal: number): Promise<PartyBattleLog> {
  const ref = parseDungeonFightRef(runId, ordinal);
  if (!ref) throw new GatewayReadError('unavailable');
  const { log } = checked<{ log: unknown }>(await client.from('dungeon_fights').select('log').eq('run_id', ref.runId).eq('ordinal', ref.ordinal).maybeSingle());
  if (!isPartyLog(log, ref)) throw new GatewayReadError('unavailable');
  return log;
}

// ------------------------------------------------------------------ A gladiator's history (Patch 1.9, M37)

/** How many rows one page of a gladiator's history holds (the card's "Show more"). */
export const HISTORY_PAGE = 20;
const HISTORY_KINDS: readonly unknown[] = ['arena', 'tournament', 'expedition'] satisfies HistoryKind[];
/** A v3 Arena evening's bout row (2.0, SQL35 section 4): `<activity id>:<round>`, round 1 to 3. */
const ARENA_BOUT_ENTRY = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([1-3])$/i;
/** A history row's key: an activity id (Arena, expedition), a v3 evening's bout key or a tournament bout id; all use only [0-9a-z:-]. */
const historyEntryId = (value: unknown): value is string => typeof value === 'string'
  && (GLADIATOR_ID.test(value) || TOURNAMENT_BOUT_ID.test(value) || ARENA_BOUT_ENTRY.test(value));
/**
 * The history read's options, checked before any query is built (the fixture gateway applies the same rules): a gladiator id
 * (lowercased), one of the three kinds, and the cursor `foughtAtMs:entryId` a full page issued (none when absent, null or empty).
 * Anything else is `unavailable`.
 */
export function parseHistoryRead(gladiatorId: GladiatorId, kind: HistoryKind, cursor?: string | null): { gladiatorId: GladiatorId; kind: HistoryKind; after: { time: number; id: string } | null } {
  if (typeof gladiatorId !== 'string' || !GLADIATOR_ID.test(gladiatorId) || !HISTORY_KINDS.includes(kind)) throw new GatewayReadError('unavailable');
  if (cursor === undefined || cursor === null || cursor === '') return { gladiatorId: gladiatorId.toLowerCase(), kind, after: null };
  const match = typeof cursor === 'string' ? /^(0|[1-9]\d{0,15}):(.+)$/.exec(cursor) : null;
  if (!match || !Number.isSafeInteger(Number(match[1])) || !historyEntryId(match[2])) throw new GatewayReadError('unavailable');
  return { gladiatorId: gladiatorId.toLowerCase(), kind, after: { time: Number(match[1]), id: match[2] } };
}
type HistoryRow = Record<string, unknown>;
const ROUND = /^(Final|Semifinal|Quarterfinal|Round [1-9]\d{0,2})$/;
/** The opponent as the read names it: null when absent, undefined when not what it should be (a bot team only on an unranked Arena bout). */
function historyOpponent(value: unknown, unranked: boolean): HistoryEntry['opponent'] | undefined {
  if (value === null || value === undefined) return null;
  if (!record(value) || typeof value.name !== 'string' || value.name === '' || typeof value.npc !== 'boolean') return undefined;
  return { name: value.name, npc: value.npc, ...(unranked && !value.npc && value.botTeam === 'ludus-nimbus' ? { botTeam: 'ludus-nimbus' as const } : {}) };
}
/**
 * One row of `public.gladiator_history_reads` (as `gladiator_history_page` returns it, S-02) as a history entry, or null for a row
 * this client cannot show faithfully (another kind, an unknown result, league or mode, a time that is not whole, a key of another
 * shape, a tournament row without its tournament or round, an expedition without its destination, an opponent without a name).
 * Task 27's fixture rows can be built through this too.
 */
export function historyEntryOf(row: HistoryRow, kind: HistoryKind): HistoryEntry | null {
  const foughtAtMs = wholeOf(row.fought_at_ms), settledAtMs = wholeOf(row.settled_at_ms), expires = row.replay_expires_at_ms ?? null;
  const expiresAtMs = expires === null ? null : wholeOf(expires), place = (row.place ?? null) === null ? null : wholeOf(row.place);
  const unranked = kind === 'arena' && row.arena_mode === 'unranked', opponent = historyOpponent(row.opponent, unranked);
  const league = (row.league ?? null) === null ? null : LEAGUES.includes(row.league as string) ? row.league as LeagueId : undefined;
  if (row.kind !== kind || !historyEntryId(row.entry_id) || typeof row.activity_id !== 'string' || !GLADIATOR_ID.test(row.activity_id)
    || foughtAtMs === null || settledAtMs === null || (row.result !== 'victory' && row.result !== 'defeat') || typeof row.success !== 'boolean'
    || (expires !== null && expiresAtMs === null) || ((row.place ?? null) !== null && (place === null || place < 1)) || opponent === undefined
    || league === undefined || ((row.arena_mode ?? null) !== null && !unranked)) return null;
  // A v3 evening's bout row is keyed by its own activity and round, and only in the Arena.
  const bout = ARENA_BOUT_ENTRY.exec(row.entry_id);
  if (bout && (kind !== 'arena' || bout[1].toLowerCase() !== row.activity_id.toLowerCase())) return null;
  const tournament = kind === 'tournament';
  if (tournament !== (typeof row.tournament_id === 'string' && TOURNAMENT_ID.test(row.tournament_id))
    || tournament !== (typeof row.round === 'string' && ROUND.test(row.round)) || (!tournament && place !== null)
    || (kind === 'expedition') !== (typeof row.expedition_id === 'string' && row.expedition_id !== '')) return null;
  return {
    entryId: row.entry_id, kind, activityId: row.activity_id, foughtAtMs, settledAtMs, result: row.result, success: row.success,
    replayExpiry: expiresAtMs === null ? { state: 'expired' } : { state: 'available', expiresAtMs }, ...(unranked ? { arenaMode: 'unranked' as const } : {}),
    league, tournamentId: tournament ? row.tournament_id as string : null, round: tournament ? row.round as HistoryEntry['round'] : null, place,
    expeditionId: kind === 'expedition' ? row.expedition_id as string : null, opponent,
  };
}
/**
 * One page (20) of a gladiator's public history of one kind, newest first by `foughtAtMs` and then by `entryId`, through the bounded
 * function `gladiator_history_page` (S-02, 2.0; it restates the M37 `gladiator_history_reads` view for one gladiator and kind, 20 rows
 * at most, and the view is closed to clients): visitors call it as `anon`, and every reader (the owner too) reads the same rows, with no
 * reward of any kind. Only settled activities are listed (each is joined to its public result, under its due rule), and an opponent is
 * named only while the replay is kept at the database's time. The cursor is the last FETCHED row (`foughtAtMs:entryId`), sent as the
 * function's `after_ms` and `after_entry`, so a row this client leaves out never makes the next page repeat; a short page ends the
 * list. A malformed id, kind or cursor is `unavailable` before any request, and so is a call the function refuses (22023, HTTP 400).
 */
export async function readHistory(client: SupabaseClient, gladiatorId: GladiatorId, kind: HistoryKind, cursor?: string): Promise<HistoryPage> {
  const options = parseHistoryRead(gladiatorId, kind, cursor);
  const read = await client.rpc('gladiator_history_page', { gladiator_id: options.gladiatorId, history_kind: options.kind,
    ...(options.after ? { after_ms: options.after.time, after_entry: options.after.id } : {}) }, { get: true });
  const answered: unknown = checked(read);
  if (!Array.isArray(answered)) throw new GatewayReadError('unavailable');
  const fetched = (answered as HistoryRow[]).slice(0, HISTORY_PAGE);
  let nextCursor: string | null = null;
  if (fetched.length === HISTORY_PAGE) {
    const last = fetched[HISTORY_PAGE - 1], time = wholeOf(last.fought_at_ms);
    if (time === null || !historyEntryId(last.entry_id)) throw new GatewayReadError('unavailable');
    nextCursor = `${time}:${last.entry_id}`;
  }
  return { rows: fetched.flatMap(row => { const entry = historyEntryOf(row, options.kind); return entry ? [entry] : []; }), nextCursor };
}
/** The counts of a gladiator with no history yet. */
export const NO_HISTORY: Readonly<HistoryCounts> = Object.freeze({ arena: { total: 0, won: 0 }, tournament: { total: 0, won: 0 }, expedition: { total: 0, won: 0 } });
/**
 * The chips' counts of a gladiator's public history through the bounded function `gladiator_history_tally` (S-02, 2.0; it restates the
 * M37 `gladiator_history_counts` view for one gladiator): every row of each kind the history read lists, and how many of them were won.
 * A gladiator without history reads one row of zeros (no row reads the same). A malformed id is `unavailable` before any request; a
 * count that is not a whole number (or more won than listed) fails the read.
 */
export async function readHistoryCounts(client: SupabaseClient, gladiatorId: GladiatorId): Promise<HistoryCounts> {
  if (typeof gladiatorId !== 'string' || !GLADIATOR_ID.test(gladiatorId)) throw new GatewayReadError('unavailable');
  const rows: unknown = checked(await client.rpc('gladiator_history_tally', { gladiator_id: gladiatorId.toLowerCase() }, { get: true }));
  if (!Array.isArray(rows) || rows.some(row => !record(row))) throw new GatewayReadError('unavailable');
  if (rows.length === 0) return structuredClone(NO_HISTORY) as HistoryCounts;
  const counts = {} as HistoryCounts;
  for (const kind of ['arena', 'tournament', 'expedition'] as const) {
    const total = wholeOf(rows[0][kind]), won = wholeOf(rows[0][`${kind}_won`]);
    if (total === null || won === null || won > total) throw new GatewayReadError('unavailable');
    counts[kind] = { total, won };
  }
  return counts;
}

// ------------------------------------------------------------------ The owner's own rewards beside its history (Patch 1.9 Task 27)

/**
 * What the owner's own card shows beside a history row (the approved mockup): an Arena bout's renown and rating change (none for an NPC
 * bout; "Rating unchanged" for an unranked one), a tournament run's prize and renown, an expedition's gold and items.
 */
export type OwnRewards = { renown: number; money: number; ratingDelta: number | null; unranked: boolean; items: { catalogId: string; quantity: number }[];
  roleXp?: PveRoleXp };

function ownRoleXpOf(kind: unknown, award: unknown): PveRoleXp | undefined {
  if (kind !== 'expedition' && kind !== 'dungeon' && kind !== 'deep') return undefined;
  const maxAward = kind === 'dungeon' ? 10 : kind === 'deep' ? 4 : 3;
  if (!record(award) || typeof award.roleId !== 'string'
    || !Object.hasOwn(PVE_ABILITIES, award.roleId) || !positiveCount(award.amount) || award.amount > maxAward
    || !positiveCount(award.level) || award.level > 5 || typeof award.leveledUp !== 'boolean') return undefined;
  return { roleId: award.roleId as PveRoleXp['roleId'], amount: award.amount,
    level: award.level as PveRoleXp['level'], leveledUp: award.leveledUp };
}
/** An owner summary's rewards as the card shows them, or null for a summary this client cannot read faithfully. */
export function ownRewardsOf(value: unknown): OwnRewards | null {
  if (!record(value)) return null;
  const rewards = value.rewards, delta: unknown = value.ratingDelta;
  if (!record(rewards)) return null;
  if (!whole(rewards.renown) || !whole(rewards.money) || !Array.isArray(rewards.items) || (delta !== undefined && delta !== null && !Number.isSafeInteger(delta))) return null;
  const items: OwnRewards['items'] = [];
  for (const item of rewards.items as unknown[]) {
    if (!record(item) || typeof item.catalogId !== 'string' || item.catalogId === '' || !whole(item.quantity) || item.quantity < 1) return null;
    items.push({ catalogId: item.catalogId, quantity: item.quantity });
  }
  const roleXp = ownRoleXpOf(value.resolvedKind, value.roleXp);
  return { renown: rewards.renown, money: rewards.money, ratingDelta: typeof delta === 'number' ? delta : null, unranked: value.arenaMode === 'unranked', items,
    ...(roleXp ? { roleXp } : {}) };
}
/** The activity ids of one page of the owner's own rewards, checked before any query: activity ids, at most a page of them. */
export function parseOwnRewardsRead(activityIds: readonly string[]): string[] {
  if (!Array.isArray(activityIds) || activityIds.length > HISTORY_PAGE || activityIds.some(id => typeof id !== 'string' || !GLADIATOR_ID.test(id))) throw new GatewayReadError('unavailable');
  return [...new Set(activityIds.map(id => id.toLowerCase()))];
}
/**
 * The owner's own rewards for some of its own activities (its own card's history rows: one read per page), from the owner-only
 * `activities` (RLS: a reader's own gladiators only, so another gladiator's activity is never answered). Only `id` and `summary`
 * cross, and only the summary's rewards, rating change and mode are kept: never a receipt. A row this client cannot read is left out.
 * Nothing to ask is no request; a malformed id (or more than a page) is `unavailable` before any request.
 */
export async function readOwnRewards(client: SupabaseClient, activityIds: readonly string[]): Promise<Map<string, OwnRewards>> {
  const ids = parseOwnRewardsRead(activityIds);
  const found = new Map<string, OwnRewards>();
  if (ids.length === 0) return found;
  const rows = checked(await client.from('activities').select('id,summary').in('id', ids).eq('status', 'completed')) as unknown as { id?: unknown; summary?: unknown }[];
  for (const row of rows) {
    const rewards = typeof row.id === 'string' && ids.includes(row.id) ? ownRewardsOf(row.summary) : null;
    if (rewards) found.set(row.id as string, rewards);
  }
  return found;
}
