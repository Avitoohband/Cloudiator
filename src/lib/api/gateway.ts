import type { ActivityId, ApiErrorCode, CommandResult, DeepDepth, GameCommand, GladiatorId, LeagueId, PresenceResult } from '@contracts/commands';
import type { PetWords } from '@domain/pets';
import type { BattleLog, PartyBattleLog, RevealedTimeline } from '@contracts/events';
import { isFriendCommandKind, type FriendProfile, type FriendsPage, type FriendsPageOptions, type FriendsPane, type FriendsRead, type FriendSparReplay } from '@contracts/friends';
import { isHomeCommandKind, type HomeGuest, type HomeNotices, type HomeOwner, type HomeRead } from '@contracts/homes';
import { isDungeonPartyCommandKind, type DungeonPartiesRead, type DungeonPartiesReadRequest } from '@contracts/parties';
import type { PveRolesReadRequest, PveRolesState } from '@contracts/roles';
import type { HardModeState } from '@contracts/hard-mode';
import { CATALOG_V2 } from '@domain/catalog-v2';
import type { RaidOwnerRead, RaidReadRequest, RaidRunRead } from '@contracts/raids';
import { isRotationCommandKind, isRotationMutationValue, parseScheduleRotationsRead, type RotationReadRequest, type ScheduleRotationsRead } from '@contracts/rotations';
import type { ReplayLook } from '../../game/replay-looks';
import type { DeepRead, HistoryCounts, HistoryKind, HistoryPage, MarketHistoryRow, MarketPage, OwnFeedback, OpenGift, WelcomeGiftStatus, OwnerState, ResultsPage, SeasonView, StandingRow, StandingsPage, TournamentView, WorldSnapshot } from '@contracts/reads';
import type { PatchEntry } from '../patch';
import { getBrowserClient } from './client';
import type { CheckoutRequest, CheckoutResult, SupporterShopReadRequest } from '@contracts/payments';
import { isPaymentUuid, ORDER_STATUSES, parseCheckoutRequest } from '@contracts/payments';
import { isApprovalUrl, parseSupporterShop, readSupporterShop, type SupporterShopRead } from './payments';
import { parseSeasonPass, type SeasonPass } from './season-pass';
import { crossoverSearch, parseCrossovers, type CrossoverQuery, type CrossoverRead } from './crossovers';
import { readPartyTrips, readPetWords, readTripPets, type PartyRun, type PetRef, type TripPet } from './pets';
export type { SupporterShopRead } from './payments';
import {
  GatewayReadError, parseDungeonFightRef, readBouts, readDungeonFight, readHistory, readHistoryCounts, readOwnRewards, readLooks, readMarket, readMarketHistory, readMessages, readNotifications, readOwnFeedback, readOpenGifts, readWelcomeGift, readOwner, readPatchNumbers, readPatches, readWorld, readRevision, readTimeline, readProfile,
  readDemotionNotices, readRecent, readResultBouts, readRestAfter, readRested, readDrank, readSeasonDemotions, readResultsSince, readSeasons, readStandingOf, readStandings, readTournament, readTournamentLog, type BoutFilter, type BoutsPage, type NotificationsRead, type OwnRewards,
  type ResultsSinceRead, type ResultBouts, type DemotionNotice, type SeasonDemotion,
  type DrankActivity, type ProfileRead, type RestedActivity, type RevisionRead, type ShownMessage,
} from './reads';
export { GatewayReadError, type DrankActivity, type NotificationsRead, type ProfileRead, type RestedActivity, type ResultsSinceRead, type RevisionRead, type ShownMessage } from './reads';

type DeepReadRequest = { kind: 'read-deep' };
type HardModeReadRequest = { kind: 'read-hard-mode' };
type SocialRead = FriendsRead | DungeonPartiesReadRequest | DeepReadRequest | HardModeReadRequest | HomeRead
  | PveRolesReadRequest | RaidReadRequest | RotationReadRequest;
const validDepth = (depth: number): depth is DeepDepth => depth === 15 || depth === 20 || depth === 25 || depth === 30;
const validIndex = (value: number) => Number.isSafeInteger(value) && value >= 0;
function checkedDeep(value: DeepRead): DeepRead {
  if (!validIndex(value.slotIndex) || !validIndex(value.weekStartMs) || typeof value.attemptUsed !== 'boolean'
    || !(value.booking === null || value.booking && validDepth(value.booking.depth) && validIndex(value.booking.slotIndex)
      && validIndex(value.booking.version) && ['planned', 'started', 'rested'].includes(value.booking.status))) {
    throw new GatewayReadError('unavailable');
  }
  return value;
}
function checkedHardMode(value: HardModeState): HardModeState {
  if (!Array.isArray(value.unlockedDepths) || !value.unlockedDepths.every(validDepth)
    || !Array.isArray(value.unlockedDungeons) || !value.unlockedDungeons.every(id => typeof id === 'string' && Object.hasOwn(CATALOG_V2.dungeons, id))
    || !(value.dungeonBonusWeekStartMs === null || validIndex(value.dungeonBonusWeekStartMs))) {
    throw new GatewayReadError('unavailable');
  }
  return value;
}
type CommandInput = GameCommand | (Extract<GameCommand, { kind: 'create-character' }> & { sourceCode: string });

/**
 * Public projections (world, revision, timeline, profile, market offers, seasons, standings and one gladiator's standing,
 * tournament, tournament log, dungeon fight, recent results, a gladiator's history and its counts) can be read without a session. `owner()`, `notifications()`, `bouts()`, `command()` and
 * `sendPresence()` require a signed-in account.
 */
export interface GameGateway {
  /** Session identity changes invalidate pending reads and synchronized caches. */
  subscribeSession?(listener: () => void): () => void;
  command<T>(input: CommandInput): Promise<CommandResult<T>>;
  /**
   * The owner's activity signal (Task 23.8's `presence` command; Task 23.9 sends it from `useGameState`), each with a new
   * operation id. It answers `{ ok: true }` with no receipt, or a refusal; it never throws.
   */
  sendPresence(): Promise<PresenceResult>;
  owner(): Promise<OwnerState>;
  supporterShop(): Promise<SupporterShopRead>;
  seasonPass?(): Promise<SeasonPass>;
  crossovers?(query?: CrossoverQuery): Promise<CrossoverRead>;
  checkout(request: CheckoutRequest): Promise<CheckoutResult>;
  world(): Promise<WorldSnapshot>;
  /** The world's revision and the server's time, and the server's newest patch (`latestPatch`, null when missing or malformed). */
  revision(): Promise<RevisionRead>;
  timeline(id: ActivityId): Promise<RevealedTimeline>;
  /**
   * A gladiator's public profile with its card data (Task 11c): its current build, creation time and Arena record over all seasons,
   * each null when missing or malformed.
   */
  profile(id: GladiatorId): Promise<ProfileRead>;
  friends?(pane: FriendsPane, options?: FriendsPageOptions): Promise<FriendsPage>;
  friendProfile?(gladiatorId: GladiatorId): Promise<FriendProfile>;
  sparReplay?(sparId: string): Promise<FriendSparReplay>;
  dungeonParties?(targetId?: string): Promise<DungeonPartiesRead>;
  readPveRoles?(): Promise<PveRolesState>;
  readHardMode?(): Promise<HardModeState>;
  readRotations?(): Promise<ScheduleRotationsRead>;
  deep?(): Promise<DeepRead>;
  raids?(): Promise<RaidOwnerRead>;
  raidRun?(activityId: string): Promise<RaidRunRead>;
  homeOwner?(): Promise<HomeOwner>;
  homeNotices?(cursor?: string): Promise<HomeNotices>;
  homeVisit?(inviteId: string): Promise<HomeGuest>;
  /**
   * One page of open fixed-price offers, newest listing first, at most 50 rows; `cursor` is a page's `nextCursor`, and
   * `seller` keeps only that gladiator's offers. A malformed cursor or seller is `unavailable`. Loaded on demand: offers
   * never change the world revision.
   */
  market(cursor?: string, seller?: GladiatorId): Promise<MarketPage>;
  /** The seasons, newest first, at most 50 rows. A season is closed when its `closedAtMs` is set; the first one is the current season. */
  seasons(): Promise<SeasonView[]>;
  /**
   * One page of a league's standings, at most 50 rows. The season is the cursor's (a page's `nextCursor`, `season:rank`), else
   * `seasonId` (a `SeasonView.seasonId`), else the latest season; a closed season reads its frozen archive (`archived: true`). A
   * malformed cursor, or a season id that is malformed or (without a cursor) names no season, is `unavailable`; beside a cursor a
   * well-formed season id that names no season is ignored.
   */
  standings(league: LeagueId, cursor?: string, seasonId?: string): Promise<StandingsPage>;
  /**
   * One gladiator's row of a league in the current season (the season `standings` picks with neither cursor nor season id),
   * with its rank in the whole league; null when it has no rating row there or the latest season is closed. A malformed
   * league or gladiator id is `unavailable`. The owner's "Your standing" reads it, so its season rank shows beyond the loaded pages.
   */
  standingOf(league: LeagueId, gladiatorId: GladiatorId): Promise<StandingRow | null>;
  /** A polled read: each fought result carries its fight summary, never its battle log. */
  tournament(id: string): Promise<TournamentView>;
  /**
   * One revealed tournament bout's battle log, loaded on demand when the bout is watched or animated. Results are
   * immutable, so a log is fetched once while it is among the `TOURNAMENT_LOG_CACHE_LIMIT` most recently used ones
   * (Task 23.4, C7); callers share it and must not change it.
   */
  tournamentLog(boutId: string): Promise<BattleLog>;
  /** An immutable, revealed party log, loaded on demand by the run and fight ordinal in its timeline pointer. */
  dungeonFight(runId: string, ordinal: 1 | 2 | 3 | 4): Promise<PartyBattleLog>;
  recent(cursor?: string): Promise<ResultsPage>;
  /**
   * The current skin and saved appearance of up to 16 gladiators in one public read. Unknown gladiators are absent.
   * A replay waits for these looks for at most 1.5 seconds. The fixture preview uses its local world.
   */
  looks(ids: readonly GladiatorId[], onTitles?: (titles: Record<string, string | null>) => void): Promise<Map<string, ReplayLook>>;
  // `onTitles` (Patch 1.7) is given the titles worn now (an id, or null) of the same gladiators, from the same single read.
  /**
   * Whether the gladiator's next slot after a trip that ended at `tripEndMs` was a Rest, from the public results (`recent_results`,
   * revealed in `[tripEndMs + slot, tripEndMs + 2 slots)`, a row whose `resolvedKind` is `rest`). The whole-trip replay has a
   * "Resting" chapter only then. A malformed gladiator id or time is `unavailable`, without a request.
   */
  restAfter(gladiatorId: GladiatorId, tripEndMs: number): Promise<boolean>;
  /**
   * The newest 50 game messages (patch notes and admin notes), newest first, as plain text. They are public: a visitor reads
   * the same list, and a hidden message is not in it. Whether each is unread is the owner read's `inbox`, not this list. A row
   * this client cannot show is left out. Load it when the panel opens, and again when the owner's `inbox` says the list no longer
   * agrees (a message was posted or hidden); the world revision does not carry it. Each patch note carries its patch number, found by
   * one small read after the list (Patch A, "Patch numbers and the changelog"); when that read fails, the notes show without numbers.
   */
  messages(): Promise<ShownMessage[]>;
  /**
   * The server's patches with their features, 20 at a time, newest first; `beforeSortKey` (the last shown patch's `sortKey`) reads the
   * next 20. `more` says there are older ones. Public: a visitor reads the same list.
   */
  patches(beforeSortKey?: number): Promise<{ items: PatchEntry[]; more: boolean }>;
  /**
   * The owner's newest 20 settled results (training, expedition, Arena, tournament, dungeon; never a rest) as notifications, newest first,
   * each with its credited summary, the expedition or dungeon name and the level it reached when it raised the level. Owner-only: it needs
   * a signed-in account, and a result appears only once it is revealed (settled at or before the server's now). Whether each is new is
   * the owner read's `inbox` (`notificationsSeenMs`); a `see-notifications` command moves that mark. Load it when the Notifications tab opens.
   * `newestSettledMs` is the newest settled time of every row the read fetched, a row the list leaves out included (null when there
   * was none): the mark is sent up to it, so a result this client cannot show never keeps the badge on.
   */
  notifications(): Promise<NotificationsRead>;
  /** The owner's completed results since a visit, up to 150, with the server's cutoff and verified progression for the away summary. */
  resultsSince?(gladiatorId: GladiatorId, sinceMs: number): Promise<ResultsSinceRead>;
  /**
   * One page (20) of the owner's own settled Arena and tournament bouts, newest first, for My bouts: each with its opponent (read only while
   * its replay is kept), result, renown and rating change. `filter` asks the server for All, Won or Lost; `cursor` is a page's `nextCursor`
   * (the slot index of the last bout fetched). Owner-only: it needs a signed-in account, and a bout appears only once it is revealed
   * (settled at or before the server's now). A malformed cursor or filter is `unavailable`, without a request; a bout this client cannot
   * show is left out.
   */
  bouts(filter: BoutFilter, cursor?: string): Promise<BoutsPage>;
  /**
   * Patch 1.9 (M34): the signed-in account's own feedback, newest first (at most 50), for My feedback and what is left of 5 a game day.
   * Owner-only: it needs a signed-in account. The fixture preview has none (it shows no feedback entry).
   */
  feedback?(): Promise<OwnFeedback[]>;
  /**
   * 2.0.9 (SQL76): the signed-in seller's own sales and listings of the last 90 days, newest first, 50 a page; `before` is the last row of
   * the page before. Owner-only: it needs a signed-in account. The fixture preview serves samples.
   */
  marketHistory?(before?: { closedAtMs: number; listingId: string }): Promise<MarketHistoryRow[]>;
  /**
   * Patch 2.0.3 (SQL64, M56): the signed-in player's welcome gift (ready, claimed or none). A failed Data API read is `none`; without
   * a backend or a session it rejects as the other owner reads do. The fixture preview answers none.
   */
  welcomeGift?(): Promise<WelcomeGiftStatus>;
  /**
   * Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the gifts the signed-in player can claim now, oldest closing first (at most 10). A failed or
   * malformed read is an empty list; without a backend or a session it rejects as the other owner reads do. The fixture preview has none.
   */
  openGifts?(): Promise<OpenGift[]>;
  /**
   * Patch 1.9 (M37): one page (20) of any gladiator's public history of one kind (`arena`, `tournament` or `expedition`), newest first;
   * `cursor` is a page's `nextCursor`. Public: a visitor, another player and the owner read the same rows, with no reward of any kind;
   * only settled activities, an opponent only while the replay is kept. A malformed id, kind or cursor is `unavailable`, without a
   * request; a row this client cannot show is left out. Optional: a gateway without it has no history to show.
   */
  history?(gladiatorId: GladiatorId, kind: HistoryKind, cursor?: string): Promise<HistoryPage>;
  /** Patch 1.9 (M37): the history's counts per kind (every row the history lists, and how many were won); all 0 without history. */
  historyCounts?(gladiatorId: GladiatorId): Promise<HistoryCounts>;
  /**
   * Patch 1.9 Task 27: the owner's own rewards for some of its own activities (at most a page of 20), for its own card's history rows. Owner-only:
   * it needs a signed-in account and reads `activities`, whose row security answers only the reader's own gladiators' activities, so another
   * gladiator's activity is never answered. A malformed id is `unavailable`, without a request; an activity it cannot read is left out.
   */
  ownRewards?(activityIds: readonly ActivityId[]): Promise<Map<ActivityId, OwnRewards>>;
  /**
   * 2.0 (rules v3, SQL35 section 4): the public result of each bout of some Arena evenings (at most 50 activity ids), from `result_details.bouts`
   * (readable by everyone once revealed): by activity id, only the evenings that have them. A malformed id is `unavailable` without a request.
   * Optional: Everyone's results ask for it only under rules v3, and show an evening as one Arena bout without it.
   */
  resultBouts?(activityIds: readonly ActivityId[]): Promise<Map<ActivityId, ResultBouts>>;
  /**
   * 2.0 (Task 16 fix round 1, SQL35 section 7): the demotion marks of one league of a closed season (`season_demotions`, readable by everyone, as
   * the standings archive). Optional: the standings ask for it only for a finished season opened under v3.
   */
  seasonDemotions?(seasonId: string, league: LeagueId): Promise<SeasonDemotion[]>;
  /** 2.0 (Task 16 fix round 1): the owner's own demotion notices, newest season first (owner-only). Optional: none without it. */
  demotionNotices?(): Promise<DemotionNotice[]>;
  /**
   * Patch 1.9 Task 29: the owner's own rests that replaced a planned activity (not enough stamina, or a Training past the day's limit), with
   * what was planned and why. Without ids, the newest settled ones (the Notifications tab); with ids (at most 50), those activities, running or
   * settled (the running card, the owner's own Results rows). Owner-only, from `activities` under its row security. Optional: a gateway
   * without it (the fixture preview) shows none.
   */
  rested?(activityIds?: readonly ActivityId[]): Promise<RestedActivity[]>;
  /** 2.0.3 Potions place: the stamina potions the switch drank before the owner's own activities among these (at most 50). Optional: a
   * gateway without it (the fixture preview) shows none. */
  drank?(activityIds: readonly ActivityId[]): Promise<DrankActivity[]>;
  /**
   * 2.0.7 (SQL74): the words players wrote for up to 16 pets, by `petKey` (a pet without words is absent), in one public read. Never part of the
   * world snapshot: read on demand through `createPetWords`, which remembers them for ten minutes. An older server answers none. Optional.
   */
  petWords?(refs: readonly PetRef[]): Promise<Map<string, PetWords>>;
  /**
   * 2.0.7 (SQL74): the pet each of up to 16 trips started with (`along` false when it stayed in camp), by activity id; a trip without one is
   * absent, and an older server answers none. Too many ids or a malformed one is `unavailable` without a request. Optional.
   */
  tripPets?(activityIds: readonly ActivityId[]): Promise<Map<ActivityId, TripPet>>;
  /**
   * 2.0.7 (Task 11 fix round 0b): each of up to 16 members' own dungeon activity on a finished party run (the one ending at the run's end), by
   * lowercase gladiator id, from the public results (`readPartyTrips`); a member not found is absent. A malformed ask is `unavailable`
   * without a request. Optional; the fixture preview answers none (no other member's trip is in it).
   */
  partyTrips?(gladiatorIds: readonly GladiatorId[], run: PartyRun): Promise<Map<GladiatorId, ActivityId>>;
}

type BrowserClient = NonNullable<ReturnType<typeof getBrowserClient>>;

const API_ERROR_CODES: readonly string[] = ['unauthenticated', 'invalid', 'conflict', 'processing', 'insufficient-funds', 'inventory-full', 'sold', 'expired',
  'not-found', 'rate-limited', 'unavailable', 'daily-limit', 'level-required', 'action-limit', 'owned', 'redeemed', 'paused',
  'coupon-wrong-code-limit',
  'player-unavailable', 'friends-full', 'requests-full', 'replay-expired', 'already-in-party', 'afternoon-started',
  'tournament-conflict', 'raid-cleared', 'raid-attempts-used',
  'trophy-unavailable', 'invite-limit', 'invite-pair-limit', 'invite-open-limit', 'disabled',
  // 2.0.7 (SQL74): the pets' refusals.
  'not-owned', 'pet-needed', 'own-pet', 'nothing-to-report', 'already-reported', 'already-found'] satisfies readonly ApiErrorCode[];
/**
 * S-01 (2.0): the free changes, whose success may carry no receipt (nothing changed: `FreeChangeResult`). They share 200 changes a game
 * day; over it they answer `daily-limit`.
 */
const FREE_CHANGE_KINDS: readonly GameCommand['kind'][] = ['wear-title', 'change-appearance', 'set-tournament-opt-in', 'set-auto-stamina-potions', 'set-looks', 'save-pve-role',
  'set-pet'];
/**
 * 2.0.7: a look's coat and "in camp" are read fields of the public look (`set-pet` sets the coat and the stay): a look read back and spread
 * into `set-looks` would carry them, and the Edge refuses a set-looks with them (400). They never cross.
 */
function sendable(input: CommandInput): CommandInput {
  if (input.kind !== 'set-looks') return input;
  const { petCoat: _coat, petInCamp: _stays, ...command } = input as CommandInput & { petCoat?: unknown; petInCamp?: unknown };
  return command as CommandInput;
}
/** A typed business refusal from the command endpoint (`retryAfterMs` kept when the server sent one). */
const isRefusal = (result: object): result is { ok: false; code: ApiErrorCode; retryAfterMs?: number } =>
  'ok' in result && result.ok === false && 'code' in result && typeof result.code === 'string' && API_ERROR_CODES.includes(result.code);

/**
 * How many tournament battle logs (9–14 KB each) the live gateway keeps, most recently used first (Task 23.4, C7). It holds
 * the camp's six rings' current and next windows and the panel's watched replay with room to spare, but never a whole
 * slot's logs (a 50-entrant tournament has 49 bouts, in each of four leagues) for the rest of the session.
 */
export const TOURNAMENT_LOG_CACHE_LIMIT = 64;
/** Party logs are larger than Arena logs; four runs fit while a long viewing session stays bounded. */
const DUNGEON_LOG_CACHE_LIMIT = 16;

/** Store pending and successful reads in least to most recently used order. Failed reads may be retried. */
function cachedLog<T>(cache: Map<string, Promise<T>>, limit: number, key: string, load: () => Promise<T>): Promise<T> {
  const cached = cache.get(key);
  if (cached) {
    cache.delete(key);
    cache.set(key, cached);
    return cached;
  }
  const pending = load();
  cache.set(key, pending);
  for (const oldest of cache.keys()) {
    if (cache.size <= limit) break;
    cache.delete(oldest);
  }
  pending.catch(() => { if (cache.get(key) === pending) cache.delete(key); });
  return pending;
}

/**
 * Data API reads. The server enforces ownership and reveal authorization: the public projections are readable without a
 * session (visitors read as `anon`), while the owner's state and every command need a signed-in account.
 */
export function createLiveGateway(): GameGateway {
  let epoch = 0;
  /**
   * Loaded (or loading) tournament logs, shared by every viewer, in least to most recently used order (a Map keeps its
   * insertion order, and a use moves a log to the end): at most `TOURNAMENT_LOG_CACHE_LIMIT`, the least recently used
   * dropped first. A failed load is forgotten so it can be asked again.
   */
  const logs = new Map<string, Promise<BattleLog>>();
  const dungeonLogs = new Map<string, Promise<PartyBattleLog>>();
  /** An owner read: needs a session, and fails `unauthenticated` if the account changes while it runs. */
  async function read<T>(load: (client: BrowserClient) => Promise<T>): Promise<T> {
    const client = getBrowserClient();
    if (!client) throw new GatewayReadError('unavailable');
    const ticket = epoch;
    try {
      const before = await client.auth.getSession();
      if (before.error || !before.data.session) throw new GatewayReadError('unauthenticated');
      // Check identity even when the query returned not-found: an old account's absence is not creation authority.
      const result = await load(client).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
      const after = await client.auth.getSession();
      if (ticket !== epoch || after.error || !after.data.session || before.data.session.user.id !== after.data.session.user.id) throw new GatewayReadError('unauthenticated');
      if (!result.ok) throw result.error;
      return result.value;
    } catch (error) { throw error instanceof GatewayReadError ? error : new GatewayReadError('unavailable'); }
  }
  /** Public Edge read with optional, identity-scoped owner fields. */
  async function readEdge<T>(path: string, parse: (raw: unknown) => T): Promise<T> {
    const client = getBrowserClient();
    if (!client) throw new GatewayReadError('unavailable');
    const ticket = epoch;
    try {
      const before = await client.auth.getSession(), session = before.data.session;
      if (before.error || (session && (session.expires_at ?? 0) * 1000 <= Date.now())) throw new GatewayReadError('unauthenticated');
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/${path}`, {
        cache: 'no-store', headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
          ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
      });
      const result: unknown = await response.json();
      const after = await client.auth.getSession();
      if (ticket !== epoch || after.error || after.data.session?.user.id !== session?.user.id) throw new GatewayReadError('unauthenticated');
      if (response.ok && result && typeof result === 'object' && 'ok' in result && result.ok === true && 'value' in result) return parse(result.value);
      if (response.status === 401) throw new GatewayReadError('unauthenticated');
      throw new GatewayReadError('unavailable');
    } catch (error) { throw error instanceof GatewayReadError ? error : new GatewayReadError('unavailable'); }
  }
  /**
   * Posts a command to the `game-command` Edge function with the session's token. Refused locally (`sent: false`) without a
   * configured backend, without a live session, or when the request or its JSON answer fails; otherwise the parsed answer
   * and whether its HTTP status was a success (fetch keeps the typed business error envelope on non-2xx statuses).
   */
  async function post(input: GameCommand | SocialRead | SupporterShopReadRequest):
    Promise<{ sent: false; refusal: { ok: false; code: 'unavailable' | 'unauthenticated' } } | { sent: true; result: unknown; httpOk: boolean; status: number }> {
    const client = getBrowserClient();
    if (!client) return { sent: false, refusal: { ok: false, code: 'unavailable' } };
    try {
      const { data, error } = await client.auth.getSession();
      if (error || !data.session || (data.session.expires_at ?? 0) * 1000 <= Date.now()) return { sent: false, refusal: { ok: false, code: 'unauthenticated' } };
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/game-command`, {
        method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify(input),
      });
      return { sent: true, result: await response.json() as unknown, httpOk: response.ok, status: response.status };
    } catch { return { sent: false, refusal: { ok: false, code: 'unavailable' } }; }
  }
  function readSocial<T>(input: SocialRead): Promise<T> {
    return read(async () => {
      const answer = await post(input);
      if (!answer.sent) throw new GatewayReadError(answer.refusal.code);
      const { result, httpOk } = answer;
      if (result && typeof result === 'object') {
        if (httpOk && 'ok' in result && result.ok === true && 'value' in result && result.value && typeof result.value === 'object') return result.value as T;
        if (isRefusal(result)) {
          const code = result.code;
          if (code === 'disabled' && input.kind === 'read-homes' && input.pane === 'visit') throw new GatewayReadError('not-found');
          if (code === 'unauthenticated' || code === 'not-found' || code === 'expired' || code === 'replay-expired' || code === 'processing' || code === 'rate-limited') {
            throw new GatewayReadError(code);
          }
        }
      }
      throw new GatewayReadError('unavailable');
    });
  }
  /**
   * A public read: a visitor and a signed-in reader see the same projections, so it needs no session. `account` is the
   * reader's id, or null for a visitor; the timeline asks for the owner summary only when there is one. A result read while
   * the account changed belongs to the old identity, so it is dropped and read once more as the new one; a second change
   * fails `unavailable`. A session that cannot be loaded reads as a visitor, which is how its request is then sent.
   */
  async function publicRead<T>(load: (client: BrowserClient, account: string | null) => Promise<T>): Promise<T> {
    const client = getBrowserClient();
    if (!client) throw new GatewayReadError('unavailable');
    const accountOf = async () => (await client.auth.getSession()).data.session?.user.id ?? null;
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const ticket = epoch, before = await accountOf();
        const result = await load(client, before).then(value => ({ ok: true as const, value }), error => ({ ok: false as const, error }));
        const after = await accountOf();
        if (ticket !== epoch || before !== after) continue;
        if (!result.ok) throw result.error;
        return result.value;
      }
    } catch (error) { throw error instanceof GatewayReadError ? error : new GatewayReadError('unavailable'); }
    throw new GatewayReadError('unavailable');
  }
  return {
    friends: (pane, options = {}) => readSocial<FriendsPage>({ kind: 'read-friends', pane, ...options }),
    friendProfile: targetId => readSocial<FriendProfile>({ kind: 'read-friends', pane: 'profile', targetId }),
    sparReplay: sparId => readSocial<FriendSparReplay>({ kind: 'read-spar-replay', sparId }),
    homeOwner: () => readSocial<HomeOwner>({ kind: 'read-homes', pane: 'owner' }),
    homeNotices: cursor => readSocial<HomeNotices>({ kind: 'read-homes', pane: 'notifications', ...(cursor ? { cursor } : {}) }),
    homeVisit: targetId => readSocial<HomeGuest>({ kind: 'read-homes', pane: 'visit', targetId }),
    readPveRoles: () => readSocial<PveRolesState>({ kind: 'read-pve-roles' }),
    async readHardMode() { return checkedHardMode(await readSocial<HardModeState>({ kind: 'read-hard-mode' })); },
    async readRotations() {
      const value = parseScheduleRotationsRead(await readSocial<unknown>({ kind: 'read-rotations' }));
      if (!value) throw new GatewayReadError('unavailable');
      return value;
    },
    async dungeonParties(targetId) {
      const value = await readSocial<DungeonPartiesRead>({ kind: 'read-dungeon-parties', ...(targetId ? { targetId } : {}) });
      if (!Number.isSafeInteger(value.slotIndex) || !Array.isArray(value.invites) || !Array.isArray(value.friends)
        || (value.party !== null && !Array.isArray(value.party?.members)) || value.departure === undefined) throw new GatewayReadError('unavailable');
      return value;
    },
    async deep() { return checkedDeep(await readSocial<DeepRead>({ kind: 'read-deep' })); },
    async raids() {
      const value = await readSocial<RaidOwnerRead>({ kind: 'read-raids' });
      if (!validIndex(value.slotIndex) || !validIndex(value.weekStartMs) || !validIndex(value.resetAtMs)
        || ![0, 1, 2].includes(value.raid?.startsUsed) || typeof value.raid?.cleared !== 'boolean'
        || typeof value.aerie?.chestTaken !== 'boolean' || !Array.isArray(value.results)
        || value.results.some(result => !isPaymentUuid(result?.activityId) || !['ironwake-redoubt', 'cinder-aerie'].includes(result?.content)
          || !['victory', 'defeat'].includes(result?.result) || !Array.isArray(result.rewards?.loot))
        || ![0, 1, 2, 3, 4].includes(value.questStep)) throw new GatewayReadError('unavailable');
      return value;
    },
    async raidRun(activityId) {
      if (!isPaymentUuid(activityId)) throw new GatewayReadError('not-found');
      const value = await readSocial<RaidRunRead>({ kind: 'read-raid-run', activityId });
      if (value.activityId !== activityId || !validIndex(value.startSlotIndex) || !validIndex(value.endAtMs)
        || !['ironwake-redoubt', 'cinder-aerie'].includes(value.content) || !['active', 'victory', 'defeat'].includes(value.stage)
        || !Array.isArray(value.stages) || value.stages.length > (value.content === 'ironwake-redoubt' ? 5 : 4)
        || value.stages.some((stage, index) => stage?.ordinal !== index + 1 || !validIndex(stage.offsetMs) || !Array.isArray(stage.cues)
          || !Array.isArray(stage.log?.participants) || !Array.isArray(stage.log.events))) throw new GatewayReadError('unavailable');
      return value;
    },
    subscribeSession(listener) {
      const client = getBrowserClient();
      if (!client) return () => {};
      let account: string | null | undefined;
      const { data } = client.auth.onAuthStateChange((event, session) => {
        const next = session?.user.id ?? null;
        if (event === 'INITIAL_SESSION') { account = next; return; }
        if (next === account) return;
        account = next; epoch++; logs.clear(); dungeonLogs.clear(); listener();
      });
      return () => data.subscription.unsubscribe();
    },
    async command<T>(input: CommandInput): Promise<CommandResult<T>> {
      // A presence has no receipt: it goes through `sendPresence`.
      if (!isFriendCommandKind(input.kind) && !isDungeonPartyCommandKind(input.kind) && !isHomeCommandKind(input.kind) && !isRotationCommandKind(input.kind) && !['create-character', 'edit-schedule', 'edit-day-schedule', 'queue-build', 'cancel-build', 'buy-shop', 'sell-item', 'discard-item', 'create-listing', 'cancel-listing',
        'buy-listing', 'set-tournament-opt-in', 'set-auto-stamina-potions', 'change-appearance', 'wear-title', 'read-message', 'see-notifications', 'see-invitations', 'send-feedback', 'escalate-feedback', 'buy-back', 'claim-daily-reward', 'claim-welcome-gift', 'claim-gift',
        'drink-stamina-potion', 'salvage-item', 'forge-upgrade', 'buy-bag-slots', 'redeem-coupon', 'set-looks', 'buy-dye', 'use-dye', 'claim-season-day', 'claim-season-reward',
        'plan-deep', 'cancel-deep', 'save-pve-role', 'plan-solo-raid', 'cancel-raid', 'accept-quest', 'finish-quest', 'set-pet', 'report-pet', 'find-fox'].includes(input.kind)) {
        return { ok: false, code: 'unavailable' };
      }
      const answer = await post(sendable(input));
      if (!answer.sent) return answer.refusal;
      const { result, httpOk } = answer;
      if (result && typeof result === 'object' && 'ok' in result) {
        if (isRotationCommandKind(input.kind) && result.ok === true && httpOk) {
          if (!('value' in result) || !isRotationMutationValue(result.value)) return { ok: false, code: 'unavailable' };
          if (!('receiptId' in result)) return { ok: true, receiptId: '', value: result.value as T };
        }
        if (result.ok === true && httpOk && 'receiptId' in result && typeof result.receiptId === 'string' && 'value' in result) return result as CommandResult<T>;
        // A read mark writes no receipt (like a presence, but it answers a value): its success is `{ ok: true, value: { messageId } }`
        // for the message that was asked. It is reported with an empty receipt id, because it has none and every other command's
        // success keeps one; no caller shows it. Any other command's success still needs its receipt.
        if (input.kind === 'read-message' && result.ok === true && httpOk && !('receiptId' in result) && 'value' in result
          && typeof result.value === 'object' && result.value !== null && 'messageId' in result.value && result.value.messageId === input.messageId) {
          return { ok: true, receiptId: '', value: result.value as T };
        }
        // Likewise a notifications mark: `{ ok: true, value: { seenMs } }`, where `seenMs` is where the mark stands (it may differ from
        // the time asked: it never moves back and a future time is cut to now), so any whole non-negative time is taken. 2.0.9: the
        // invitations mark (`see-invitations`) answers the same way.
        if ((input.kind === 'see-notifications' || input.kind === 'see-invitations') && result.ok === true && httpOk && !('receiptId' in result) && 'value' in result
          && typeof result.value === 'object' && result.value !== null && 'seenMs' in result.value
          && typeof result.value.seenMs === 'number' && Number.isSafeInteger(result.value.seenMs) && result.value.seenMs >= 0) {
          return { ok: true, receiptId: '', value: result.value as T };
        }
        if (isHomeCommandKind(input.kind) && result.ok === true && httpOk && !('receiptId' in result) && 'value' in result
          && typeof result.value === 'object' && result.value !== null && 'status' in result.value && result.value.status === 'unchanged') {
          return { ok: true, receiptId: '', value: result.value as T };
        }
        // S-01 (2.0): a free change to what the gladiator already has writes no receipt; its success is `{ ok: true, value }` with today's
        // value (FreeChangeResult), reported with an empty receipt id like a read mark. Only for the free changes.
        if (FREE_CHANGE_KINDS.includes(input.kind) && result.ok === true && httpOk && !('receiptId' in result) && 'value' in result
          && typeof result.value === 'object' && result.value !== null) {
          return { ok: true, receiptId: '', value: result.value as T };
        }
        if (isRefusal(result)) return result;
      }
      return { ok: false, code: 'unavailable' };
    },
    async sendPresence(): Promise<PresenceResult> {
      // A new operation id every time, even after a failure: the server checks it but stores no receipt for a presence.
      const answer = await post({ kind: 'presence', operationId: crypto.randomUUID() });
      if (!answer.sent) return answer.refusal;
      const { result, httpOk } = answer;
      if (result && typeof result === 'object' && 'ok' in result) {
        if (result.ok === true && httpOk) return { ok: true };
        if (isRefusal(result)) return result;
      }
      return { ok: false, code: 'unavailable' };
    },
    owner: () => read(readOwner),
    supporterShop: () => read(async client => {
      // 2.0.4: ask for the v3 catalog first. An Edge that does not know version 3 answers 400 `invalid`; then the bare read follows.
      // 2.0.7: the v4 catalog (the cats, the owl and the coats) before that. An Edge that does not know version 4 answers 400 `invalid`,
      // and one whose database has no v4 read yet 404 `not-found`; either way the v3 read follows.
      for (const body of [{ kind: 'read-supporter-shop', version: 4 }, { kind: 'read-supporter-shop', version: 3 }, { kind: 'read-supporter-shop' }] as const) {
        const answer = await post(body);
        if (!answer.sent) throw new GatewayReadError(answer.refusal.code);
        const { result, httpOk, status } = answer;
        if (result && typeof result === 'object') {
          if (httpOk && 'ok' in result && result.ok === true && 'value' in result) return parseSupporterShop(result.value);
          if (isRefusal(result)) {
            if (Object.keys(result).length === 2 && status === 400 && result.code === 'invalid' && 'version' in body) continue;
            if (Object.keys(result).length === 2 && status === 404 && result.code === 'not-found' && 'version' in body && body.version === 4) continue;
            // The older handler rejects the unknown read kind. An upgraded handler with an older schema reports the absent RPC.
            if (Object.keys(result).length === 2 && ((status === 400 && result.code === 'invalid')
              || (status === 404 && result.code === 'not-found'))) return readSupporterShop(client);
            if (result.code === 'unauthenticated') throw new GatewayReadError('unauthenticated');
          }
        }
        break;
      }
      throw new GatewayReadError('unavailable');
    }),
    seasonPass: () => readEdge('season-pass', parseSeasonPass),
    async crossovers(input) {
      const query = crossoverSearch(input).toString();
      const result = await readEdge(query ? `crossovers?${query}` : 'crossovers', parseCrossovers);
      if ((input?.messageId && result.event && result.event.messageId !== input.messageId)
        || (result.returnOrder && result.returnOrder.id !== input?.orderId)) throw new GatewayReadError('unavailable');
      return result;
    },
    async checkout(input) {
      const request = parseCheckoutRequest(input);
      if (!request) return { ok: false, code: 'invalid' };
      const client = getBrowserClient();
      if (!client) return { ok: false, code: 'unavailable' };
      const ticket = epoch;
      try {
        const before = await client.auth.getSession(), session = before.data.session;
        if (before.error || !session || (session.expires_at ?? 0) * 1000 <= Date.now()) return { ok: false, code: 'unauthenticated' };
        const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
        const response = await fetch(`${url}/functions/v1/payment-checkout`, { method: 'POST', headers: { 'Content-Type': 'application/json',
          apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(request) });
        const result: unknown = await response.json();
        const after = await client.auth.getSession();
        if (ticket !== epoch || after.error || !after.data.session || session.user.id !== after.data.session.user.id
          || (after.data.session.expires_at ?? 0) * 1000 <= Date.now()) return { ok: false, code: 'unavailable' };
        if (result && typeof result === 'object') {
          if (isRefusal(result)) return { ok: false, code: result.code,
            ...(typeof result.retryAfterMs === 'number' && Number.isSafeInteger(result.retryAfterMs) && result.retryAfterMs >= 0 ? { retryAfterMs: result.retryAfterMs } : {}) };
          if (response.ok && 'ok' in result && result.ok === true && 'orderId' in result && isPaymentUuid(result.orderId)
            && (request.action === 'create' || request.orderId.toLowerCase() === result.orderId.toLowerCase())
            && 'status' in result && ORDER_STATUSES.includes(result.status as typeof ORDER_STATUSES[number])) {
            if ('approvalUrl' in result && (typeof result.approvalUrl !== 'string' || !isApprovalUrl(result.approvalUrl, url))) return { ok: false, code: 'unavailable' };
            return { ok: true, orderId: result.orderId, status: result.status as typeof ORDER_STATUSES[number],
              ...('approvalUrl' in result ? { approvalUrl: result.approvalUrl as string } : {}) };
          }
        }
      } catch { /* Provider bodies, credentials and raw exceptions never reach a log or UI. */ }
      return { ok: false, code: 'unavailable' };
    },
    notifications: () => read(readNotifications),
    resultsSince: (gladiatorId, sinceMs) => read(client => readResultsSince(client, gladiatorId, sinceMs)),
    feedback: () => read(readOwnFeedback),
    marketHistory: before => read(client => readMarketHistory(client, before)),
    welcomeGift: () => read(readWelcomeGift),
    openGifts: () => read(readOpenGifts),
    bouts: (filter, cursor) => read(client => readBouts(client, filter, cursor)),
    world: () => publicRead(readWorld), revision: () => publicRead(readRevision),
    timeline: id => publicRead((client, account) => readTimeline(client, id, { ownerSummary: account !== null })),
    profile: id => publicRead(client => readProfile(client, id)),
    recent: cursor => publicRead(client => readRecent(client, cursor)),
    looks: (ids, onTitles) => publicRead(client => readLooks(client, ids, onTitles)),
    restAfter: (gladiatorId, tripEndMs) => publicRead(client => readRestAfter(client, gladiatorId, tripEndMs)),
    messages: () => publicRead(async client => {
      const list = await readMessages(client);
      const notes = list.filter(message => message.kind === 'patch-notes').map(message => message.id);
      const numbers = await readPatchNumbers(client, notes).catch(() => new Map<number, string>());
      return list.map(message => ({ ...message, patch: message.kind === 'patch-notes' ? numbers.get(message.id) ?? null : null }));
    }),
    patches: beforeSortKey => publicRead(client => readPatches(client, beforeSortKey)),
    seasons: () => publicRead(readSeasons),
    standings: (league, cursor, seasonId) => publicRead(client => readStandings(client, league, cursor, seasonId)),
    standingOf: (league, gladiatorId) => publicRead(client => readStandingOf(client, league, gladiatorId)),
    tournament: id => publicRead(client => readTournament(client, id)),
    // A due log is public and immutable; an account change clears both caches.
    tournamentLog: boutId => cachedLog(logs, TOURNAMENT_LOG_CACHE_LIMIT, boutId, () => publicRead(client => readTournamentLog(client, boutId))),
    dungeonFight: (runId, ordinal) => {
      const ref = parseDungeonFightRef(runId, ordinal);
      if (!ref) return Promise.reject(new GatewayReadError('unavailable'));
      return cachedLog(dungeonLogs, DUNGEON_LOG_CACHE_LIMIT, `${ref.runId}:${ref.ordinal}`,
        () => publicRead(client => readDungeonFight(client, ref.runId, ref.ordinal)));
    },
    market: (cursor, seller) => publicRead(client => readMarket(client, cursor, seller)),
    history: (gladiatorId, kind, cursor) => publicRead(client => readHistory(client, gladiatorId, kind, cursor)),
    historyCounts: gladiatorId => publicRead(client => readHistoryCounts(client, gladiatorId)),
    ownRewards: activityIds => read(client => readOwnRewards(client, activityIds)),
    resultBouts: activityIds => publicRead(client => readResultBouts(client, activityIds)),
    seasonDemotions: (seasonId, league) => publicRead(client => readSeasonDemotions(client, seasonId, league)),
    demotionNotices: () => read(client => readDemotionNotices(client)),
    rested: activityIds => read(client => readRested(client, activityIds)),
    drank: activityIds => read(client => readDrank(client, activityIds)),
    // 2.0.7: public, as the camp is: a visitor reads the same words and trip pets.
    petWords: refs => publicRead(client => readPetWords(client, refs)),
    tripPets: activityIds => publicRead(client => readTripPets(client, activityIds)),
    partyTrips: (gladiatorIds, run) => publicRead(client => readPartyTrips(client, gladiatorIds, run)),
  };
}
