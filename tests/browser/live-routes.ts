// Test-only Supabase transport for live-mode browser specs (development server only: the static export carries no
// Supabase configuration). `routeLiveReads` answers the Data API the way PostgREST answers the readers in
// src/lib/api/reads.ts, with rows built from the existing fixture DTOs; `seedSession` stores a signed-in session the
// way supabase-js keeps one. A page with no stored session reads as a visitor (`anon`), and the private objects deny it.
// A visitor's Google sign-in goes through the same test-only consent page as identity.spec.ts (Approve or Cancel test
// Google), and its PKCE exchange signs in `LiveTransport.googleUser`.
import { createHash, randomUUID } from 'node:crypto';
import type { BrowserContext, Page, Request, Route } from '@playwright/test';
import type { ActivitySummary, RevealedTimeline } from '../../supabase/functions/_shared/contracts/events';
import type { GameMessage, MarketHistoryRow, MarketListing, OwnFeedback, OwnerState, OpenGift, WelcomeGiftStatus, PublicActor, PublicProfile, ResultRow, SeasonView, StandingsPage, TournamentView, WorldSnapshot } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1';
import { isLegacySku, isSeasonPassSku, parseCheckoutRequest, type CheckoutRequest, type CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';
import type { SupporterShopRead } from '../../src/lib/api/payments';
import type { PatchEntry } from '../../src/lib/patch';
import { DUNGEON_FIXTURES, type DungeonFightRow, type DungeonFixtureKey } from '../fixtures/dungeons';

export const SUPABASE_URL = 'http://127.0.0.1:54321';
/** The development server's test-only publishable key (playwright.config.ts); a visitor's request carries it as its bearer. */
export const PUBLISHABLE_KEY = 'sb_publishable_browser_test_only';
export const SLOT_MS = 4_800_000;
export const PAYMENT_CATALOG: SupporterShopRead['catalog'] = [
  { sku: 'supporter-banner', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
  { sku: 'camp-dog', amountMinor: 399, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
  { sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 },
];
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };

export type TestUser = {
  id: string; aud: 'authenticated'; role: 'authenticated'; email: string;
  app_metadata: { provider: 'google'; providers: ['google'] }; user_metadata: Record<string, never>; identities: never[]; created_at: string;
};
const users = new Map<string, TestUser>();

/** A Google-signed-in account for `seedSession`. */
export function testUser(email = 'live@example.invalid'): TestUser {
  return { id: randomUUID(), aud: 'authenticated', role: 'authenticated', email, app_metadata: { provider: 'google', providers: ['google'] },
    user_metadata: {}, identities: [], created_at: new Date().toISOString() };
}

/**
 * Stores a signed-in session for `user` (valid for `expiresIn` seconds) in the page's localStorage before every page
 * load, as supabase-js keeps one (`sb-127-auth-token`). Its access token names the user; `routeLiveReads` answers
 * the session's Auth calls and reads as that user.
 */
export async function seedSession(context: BrowserContext, user: TestUser = testUser(), { expiresIn = 3600 } = {}): Promise<TestUser> {
  users.set(user.id, user);
  await context.addInitScript(({ user, expiresIn }) => {
    const exp = Math.floor(Date.now() / 1000) + expiresIn;
    const token = `${btoa(JSON.stringify({ alg: 'HS256' }))}.${btoa(JSON.stringify({ sub: user.id, exp }))}.test-only`;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: token, refresh_token: `test-only:${user.id}`, token_type: 'bearer', expires_at: exp, expires_in: expiresIn, user }));
  }, { user, expiresIn });
  return user;
}

/** An empty shared world at `serverNowMs`, for specs whose subject is not the camp. */
export function emptyWorld(serverNowMs = Date.now()): WorldSnapshot {
  return { revision: 'empty-1', serverNowMs, slotIndex: Math.floor(serverNowMs / SLOT_MS), actors: [] };
}

/** One settled result of the owner's: its credited summary and, for an expedition, the id of the destination it went to. */
export type LiveNotification = { summary: ActivitySummary; expeditionId?: string;
  /** 2.0.3 Potions place: the stamina potions the switch drank before it (`stamina_potions_drunk`; none when absent). */
  potionsDrunk?: 1 | 2 };
/**
 * Patch 1.9 Task 29: one of the owner's rests that replaced a planned activity, as its owner-only `activities` row: the slot, what was
 * `requested` (`{ kind: 'expedition', expeditionId: 'outpost' }`), `fallback` (true: not enough stamina; false with a Training: the daily
 * limit), whether it has `settled` (then completed at its slot's end with a Rest's summary, else active) and the gladiator's `name`.
 */
export type LiveRest = { activityId: string; slotIndex: number; requested: Record<string, unknown>; fallback: boolean; settled: boolean; name: string };
export type LiveData = {
  /**
   * 2.0.7 (SQL74 A3): the pet each trip started with (`trip_pets`, readable by everyone), by activity id; none by default (an older
   * server's answer). `along` false: it stayed in camp.
   */
  tripPets?: Readonly<Record<string, { gladiatorId: string; pet: string; coat: string | null; along: boolean }>>;
  /** 2.0.7: other players' pets' words (`pet_words`, readable by everyone), beside the owner's own; none by default. */
  petWords?: readonly { gladiatorId: string; pet: string; name: string | null; lines: readonly string[]; coat: string | null }[];
  /** Private payment reads and an in-process checkout response; no provider or database is contacted. */
  payments?: SupporterShopRead;
  checkout?(request: CheckoutRequest): Promise<CheckoutResult> | CheckoutResult;
  /** The public world: its revision, its actors and (by default) the server's time, which then runs in real time. */
  world: WorldSnapshot;
  /** Public profiles by gladiator id. */
  profiles?: Readonly<Record<string, PublicProfile>>;
  /** Standings pages, one league each: an open season's pages are the live view, an `archived` page's season is closed and its rows the frozen archive. */
  standings?: readonly StandingsPage[];
  /** The public seasons, in any order; by default one per standings page's season (closed for an archived page), each opened under 'v1' unless it names its `rulesVersion`. */
  seasons?: readonly SeasonView[];
  /**
   * Public tournament views; their round results, logs and placements become the polled and on-demand rows. A result with
   * a fight summary and no log is stored as cleanup leaves it (Task 22.5).
   */
  tournaments?: readonly TournamentView[];
  /** Activity timelines by activity id: their stages, public completion and (for a signed-in reader) owner summary. */
  timelines?: Readonly<Record<string, RevealedTimeline>>;
  /** Revealed dungeon fights as stored by the public read model. */
  dungeonFights?: readonly DungeonFightRow[];
  /** Recent public results, newest first. */
  recent?: readonly ResultRow[];
  /**
   * 2.0 (rules v3, SQL35 section 4): the public bouts of some Arena evenings by activity id (`public.result_details.bouts`, readable by
   * everyone once the result is revealed: at its `recent` row's settlement time); none by default.
   */
  resultBouts?: Readonly<Record<string, readonly { round: number; result: 'victory' | 'defeat' }[]>>;
  /**
   * 2.0 (Task 16 fix round 1, SQL35 section 7): the demotions of v3 season closes: everyone reads the marks (`season_demotions`), an owner its
   * own notices (`league_demotion_notices`, owner-only); none by default.
   */
  demotions?: readonly { gladiatorId: string; seasonId: string; fromLeague: string; toLeague: string; wins: number; bouts: number; demotedAtMs: number }[];
  /** Open marketplace offers (the public `market_offer_reads` view over the `market_offers` projection, M37), in any order. */
  market?: readonly MarketListing[];
  /** The visible game messages (the public `game_messages` table), in any order; none by default. */
  messages?: readonly GameMessage[];
  /** The server's patches with their features (the public `patches` and `patch_features` tables, M26), in any order; none by default. */
  patches?: readonly PatchEntry[];
  /** The published Game Info pages (the `game_info_reads` rows: `tab`, `version`, `document`); none by default, so the client's built-in text shows. */
  gameInfo?: readonly Record<string, unknown>[];
  /** The revision read's newest patch (`latest_patch`, M26); null (no patch recorded) by default. */
  latestPatch?: string | null;
  /**
   * Patch 2.0.3 (SQL66, M58): the revision read's live bug and fix notices (`notices`), as the server sends them ({id, kind, text,
   * endsAtMs}, newest first, at most 3); none by default. Any value, so a test can send a malformed one.
   */
  notices?: readonly unknown[];
  /**
   * The revision read's active rules version (`rules_version`, M27; Patch 1.6): 'v1' (before the economy switch) unless a test sets
   * it, 'v2' after it; null answers a malformed row.
   */
  rulesVersion?: string | null;
  /**
   * The owner's settled results the Notifications tab lists (the owner-only `activities` rows `readNotifications` reads), in any order.
   * The level each reached comes from the owner state's level and XP, as the real read derives it, and an expedition's destination
   * from `expeditionId`. Only a signed-in reader sees them; none by default.
   */
  notifications?: readonly LiveNotification[];
  /** Patch 1.9 Task 29: the owner's rests that replaced a planned activity (owner-only `activities` rows); none by default. */
  rests?: readonly LiveRest[];
  /**
   * The owner's settled Arena and tournament bouts My bouts lists, as timelines (their stages, which the opponents' names are read from,
   * and their owner summary), in any order. They are merged into `timelines`, and give the owner's `activities` rows the My bouts read
   * selects (the owner's `gladiator_id`, a `slot_index` of `floor((settledAtMs - 1) / SLOT_MS)`, `starts_at_ms` and `resolved_kind`):
   * one row per activity id. Only a signed-in reader with an owner state sees them; none by default.
   */
  bouts?: readonly RevealedTimeline[];
  /**
   * 2.0.9 (SQL76): the signed-in seller's closed listings (the owner-only `market_history` rows), in any order; none by default. A visitor
   * is refused, as `anon` has no grant.
   */
  marketHistory?: readonly MarketHistoryRow[];
  /** The signed-in reader's owner state; null or absent is an account with no gladiator. */
  owner?: OwnerState | null;
  /**
   * Patch 1.9 (M34): the signed-in account's own feedback (the owner-only `feedback` rows, the six columns the client may read, with their follow-ups), in any
   * order; none by default. A visitor is refused, as `anon` has no grant.
   */
  feedback?: readonly OwnFeedback[];
  /** Patch 2.0.3 (SQL64, M56): the owner's welcome gift; absent = no row (the camp shows no card). */
  welcomeGift?: WelcomeGiftStatus;
  /** Patch 2.0.5 (SQL72, M63): the owner's open gifts as open_gifts answers them; absent = none (the camp shows no gift card). */
  gifts?: readonly OpenGift[];
  /**
   * Patch 1.9 Task 27: the public history (the M37 `gladiator_history_reads` view rows, snake_case, each with its `gladiator_id`), readable by
   * visitors too. Since S-02 (2.0) the transport serves them only through the two history functions (`historyCall`): one gladiator's page
   * of one kind (`gladiator_history_page`) and its counts (`gladiator_history_tally`); none by default.
   */
  history?: readonly Row[];
  /** When set, only this account can see the fixture owner and its activities. Other signed-in readers receive no owner rows. */
  ownerAccountId?: string;
  /** The server's current time; by default `world.serverNowMs` running on in real time from the call. */
  serverNowMs?: () => number;
  /**
   * The revision's published slot (Task 23.2, C5): the latest slot whose boundary is published, null before the first
   * coordination. By default the server time's own slot (the slot is published).
   */
  publishedSlotIndex?: (serverNowMs: number) => number | null;
  /** The account a Google sign-in through the test-only consent page signs in (a new `testUser` by default). */
  googleUser?: TestUser;
};

/** One engine-generated dungeon as a live, settled, or pruned Data API scenario, with a fixed server clock. */
export function dungeonLiveData(key: DungeonFixtureKey, options: { nowMs?: number; expired?: boolean; owner?: OwnerState | null; ownerAccountId?: string } = {}): LiveData {
  const { activityId, dungeonId, gladiatorId, name, level, startsAtMs, timeline, fights } = DUNGEON_FIXTURES[key];
  const dungeon = CATALOG_V1.dungeons[dungeonId], endsAtMs = timeline.completion.settledAtMs;
  const expiry = timeline.completion.replayExpiry;
  const now = options.nowMs ?? (options.expired && expiry.state === 'available' ? expiry.expiresAtMs : timeline.serverNowMs);
  const active = startsAtMs <= now && now < endsAtMs;
  const replayExpiry = options.expired ? { state: 'expired' as const } : expiry;
  const summary = { ...timeline.summary, replayExpiry }, completion = { ...timeline.completion, replayExpiry };
  const participant = fights[0].log.participants.find(p => p.gladiatorId === gladiatorId)!;
  const actor: PublicActor = { gladiatorId, name, level, classId: participant.classId!, equipmentSilhouettes: [...participant.equipmentSilhouettes] as PublicActor['equipmentSilhouettes'],
    appearance: null, league: options.owner?.progression.league ?? 'bronze', phase: 'afternoon', location: active ? `dungeon:${dungeonId}` : 'camp',
    activityId: active ? activityId : null, activityStatus: active ? 'active' : 'idle', startsAtMs: active ? startsAtMs : null,
    endsAtMs: active ? endsAtMs : null, visibleStage: null, resting: false };
  const owner: OwnerState | null = options.owner ? { ...options.owner, gladiatorId, name,
    progression: { ...options.owner.progression, level },
    currentActivity: active ? { id: activityId, kind: 'dungeon', status: 'active', startsAtMs, endsAtMs, label: `Dungeon: ${dungeon.name}` } : null } : null;
  return { world: { ...emptyWorld(now), actors: [actor] }, rulesVersion: 'v2', serverNowMs: () => now, owner, ownerAccountId: options.ownerAccountId,
    timelines: { [activityId]: { ...timeline, serverNowMs: now, visibleThroughMs: now, stages: options.expired ? [] : timeline.stages, completion,
      summary: owner ? summary : undefined } },
    recent: [{ gladiatorId, name, summary: completion }], notifications: owner ? [{ summary }] : [], dungeonFights: options.expired ? [] : fights };
}

/** One Data API request: its table, reader and query, and `at`, the test runner's Date.now() when the route received it. */
export type LiveRequest = { table: string; reader: string | null; query: URLSearchParams; at: number };
/** One Auth API call of a stored session: its path (`/auth/v1/logout`), query (`scope=local`) and reader. */
export type AuthRequest = { path: string; reader: string | null; query: URLSearchParams };
/** One owner's presence (Task 23.9) the transport answered: its operation id and reader. */
export type PresenceRequest = { operationId: string; reader: string | null };
export type LiveTransport = {
  readonly checkouts: readonly CheckoutRequest[];
  setPayments(payments: SupporterShopRead): void;
  /** Every Data API or versioned shop read so far, with the reader: a user id, or null for a visitor. */
  readonly requests: readonly LiveRequest[];
  /** Every presence so far (answered `{ ok: true }`, as the Edge function answers a signed-in owner's). */
  readonly presences: readonly PresenceRequest[];
  /** Every Auth API request so far (`/auth/v1/user`, `/auth/v1/logout`, `/auth/v1/token`). */
  readonly authRequests: readonly AuthRequest[];
  count(table: string): number;
  setWorld(world: WorldSnapshot): void;
  setOwner(owner: OwnerState | null): void;
  /** Replaces the current-season standings pages (the server credited results). */
  setStandings(pages: readonly StandingsPage[]): void;
  /** Replaces the public tournament views (a slot's publication adds its views). */
  setTournaments(views: readonly TournamentView[]): void;
  /** Replaces the activity timelines (the server published a stage that was late). */
  setTimelines(timelines: Readonly<Record<string, RevealedTimeline>>): void;
  /** 2.0.7: replaces the trips' pet rows (a test that serves another row to a fresh page). */
  setTripPets(tripPets: NonNullable<LiveData['tripPets']>): void;
  /** Replaces the open marketplace offers (a listing was created, bought, cancelled or swept). */
  setMarket(offers: readonly MarketListing[]): void;
  /** Replaces the seller's closed listings (one sold, was cancelled or expired). */
  setMarketHistory(rows: readonly MarketHistoryRow[]): void;
  /** Replaces the visible game messages (the operator posted or hid one). */
  setMessages(messages: readonly GameMessage[]): void;
  /** Replaces the published Game Info pages (2.0.6: a test that needs a Wiki long enough to page). */
  setGameInfo(pages: readonly Record<string, unknown>[]): void;
  /** Replaces the server's patches (the operator recorded one). */
  setPatches(patches: readonly PatchEntry[]): void;
  /** Replaces the newest patch the revision read names (a newer patch is out), or none with null. */
  setLatestPatch(latest: string | null): void;
  /** Replaces the active rules version the revision read names (the operator's economy switch), or restores 'v1' with undefined. */
  setRulesVersion(version: string | null | undefined): void;
  /** Replaces the owner's settled results the Notifications tab lists (a result was credited). */
  setNotifications(notifications: readonly LiveNotification[]): void;
  /** Replaces the owner's rests that replaced a planned activity (Patch 1.9 Task 29). */
  setRests(rests: readonly LiveRest[]): void;
  /** Replaces the owner's settled bouts My bouts lists (another account's, or a bout was credited). */
  setBouts(bouts: readonly RevealedTimeline[]): void;
  /** Replaces the account's own feedback (one was sent, read or answered). */
  setFeedback(feedback: readonly OwnFeedback[]): void;
  /** Patch 2.0.3: the owner's welcome gift as welcome_gift_state answers it next (undefined = no row). */
  setWelcomeGift(status: WelcomeGiftStatus | undefined): void;
  /** Patch 2.0.5: the owner's open gifts as open_gifts answers them next (undefined = none). */
  setGifts(gifts: readonly OpenGift[] | undefined): void;
  /** Replaces the revision's published slot (a slot's publication), or restores the default with undefined. */
  setPublishedSlotIndex(published: ((serverNowMs: number) => number | null) | undefined): void;
  /** Answers a table's requests `ms` later (a slow page of a load). */
  delay(table: string, ms: number): void;
  /** Holds a table's requests until the returned release is called (then answers them, and later ones, at once). */
  hold(table: string): () => void;
  /**
   * Answers a table's requests with a server error (500, which supabase-js does not retry): a read the backend cannot
   * serve. `fail(table, false)` serves the table again.
   */
  fail(table: string, failing?: boolean): void;
  /** Answers the next `times` sign-out requests with a server error (503), as a failed `/auth/v1/logout`. */
  failLogout(times?: number): void;
  /** Rejects every signed-in request as PostgREST rejects a token it no longer accepts (a stale stored session). */
  rejectSessions(reject?: boolean): void;
  /**
   * Answers the next `times` refresh-token grants with a new session for the token's user (a refresh is otherwise always
   * refused). With `accepted` (the default) the server takes the new access tokens even while `rejectSessions` holds;
   * without it, they are refused as well.
   */
  renewSessions(options?: { times?: number; accepted?: boolean }): void;
  /**
   * Refuses a table's requests as PostgREST refuses a role without the grant (401, `42501`), visitors' as well:
   * public reads the server no longer allows. `refuse(table, false)` serves the table again.
   */
  refuse(table: string, refusing?: boolean): void;
  serverNowMs(): number;
  /** The account the test-only Google consent page signs in ("Approve test Google"). */
  readonly googleUser: TestUser;
};

type Row = Record<string, unknown>;
type Table = { rows: Row[]; private?: boolean };
const INVALID_READER = 'invalid-token';

/**
 * Routes `${SUPABASE_URL}/**` for `context`: the public projections for visitors and signed-in readers alike, the owner
 * state and owner-only activity summaries for signed-in readers only (a visitor is refused, as `anon` is), and the
 * Auth calls of a stored session or of a test-only Google sign-in, and a signed-in player's presence (Task 23.9: answered
 * `{ ok: true }`, no receipt). Other commands and any other request fail the test. Register a spec's own handler for
 * commands or special reads after this one; it runs first, and `route.fallback()` hands everything else here (a command
 * handler hands a presence back with `isPresence`).
 */
export async function routeLiveReads(context: BrowserContext, initial: LiveData): Promise<LiveTransport> {
  const data: LiveData = { ...initial };
  let world = data.world, owner = data.owner ?? null, rejecting = false;
  const started = Date.now(), base = data.world.serverNowMs;
  const now = data.serverNowMs ?? (() => base + (Date.now() - started));
  const requests: LiveRequest[] = [];
  const authRequests: AuthRequest[] = [];
  const presences: PresenceRequest[] = [];
  const checkouts: CheckoutRequest[] = [];
  let failedLogouts = 0;
  let renewals = 0, renewalsAccepted = true;
  /** Access tokens issued by an accepted renewal: the server takes them even while rejecting stored sessions. */
  const renewed = new Set<string>();
  const refused = new Set<string>();
  const delays = new Map<string, number>();
  const holds = new Map<string, Promise<void>>();
  const failing = new Set<string>();
  const google: GoogleSignIn = { user: data.googleUser ?? testUser('google@example.invalid'), challenges: new Map() };
  users.set(google.user.id, google.user);
  // The envelope can read private notices in the background. Keep fixture reads out of a spec's command handlers;
  // a social spec can supply its own later page route. Context routing below also covers the first request of a new page.
  const socialRoute = (page: Page) => page.route(`${SUPABASE_URL}/functions/v1/game-command`,
    route => socialRead(route) ?? route.fallback());
  await Promise.all(context.pages().map(socialRoute));
  context.on('page', page => { void socialRoute(page); });
  await context.route(`${SUPABASE_URL}/**`, async route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    if (url.pathname.startsWith('/auth/v1/')) {
      authRequests.push({ path: url.pathname, reader: readerOf(request), query: url.searchParams });
      if (url.pathname === '/auth/v1/logout' && failedLogouts > 0) {
        failedLogouts -= 1;
        return json(route, { code: 503, error_code: 'unexpected_failure', msg: 'Service unavailable' }, 503);
      }
      if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token' && renewals > 0) {
        const token = (JSON.parse(request.postData() ?? '{}') as { refresh_token?: string }).refresh_token ?? '';
        const user = users.get(token.startsWith('test-only:') ? token.slice('test-only:'.length) : '');
        if (user) {
          renewals -= 1;
          const session = sessionFor(user);
          if (renewalsAccepted) renewed.add(session.access_token);
          return json(route, session);
        }
      }
      return auth(route, url, readerOf(request), rejecting && !renewed.has(bearerOf(request) ?? ''), google);
    }
    if (url.pathname === '/functions/v1/game-command' && isPresence(request)) {
      const command = request.postDataJSON() as { operationId: string };
      presences.push({ operationId: command.operationId, reader: readerOf(request) });
      return readerOf(request) === null ? json(route, { ok: false, code: 'unauthenticated' }, 401) : json(route, { ok: true });
    }
    if (url.pathname === '/functions/v1/game-command') {
      // 2.0.9: showing Messages with an invitation listed moves the invitations mark, on its own.
      if (commandKind(request) === 'see-invitations') {
        if (readerOf(request) === null) return json(route, { ok: false, code: 'unauthenticated' }, 401);
        const { upToMs } = request.postDataJSON() as { upToMs: number };
        if (owner?.inbox) owner = { ...owner, inbox: { ...owner.inbox, invitationsSeenMs: Math.max(owner.inbox.invitationsSeenMs, upToMs) } };
        return json(route, { ok: true, value: { seenMs: upToMs } });
      }
      if (commandKind(request) === 'read-supporter-shop') {
        const reader = readerOf(request);
        requests.push({ table: 'supporter_shop_v2', reader, query: url.searchParams, at: Date.now() });
        if (reader === null || reader === INVALID_READER || (rejecting && !renewed.has(bearerOf(request) ?? ''))) {
          return json(route, { ok: false, code: 'unauthenticated' }, 401);
        }
        const ownsRows = data.ownerAccountId === undefined || reader === data.ownerAccountId;
        const orders = paymentOrderRows(data, ownsRows);
        return json(route, { ok: true, value: { checkout_enabled: data.payments?.checkoutOpen ?? true,
          catalog: paymentCatalogRows(data).map(({ sort: _sort, ...row }) => row), orders: orders.slice(0, 20),
          unresolved_orders: orders.filter(order => isSeasonPassSku(order.sku) && ['created', 'open', 'capturing', 'pending', 'review'].includes(order.status)).slice(0, 20),
        } });
      }
      const social = socialRead(route);
      if (social) return social;
    }
    if (url.pathname === '/functions/v1/game-info' && request.method() === 'POST') return json(route, { ok: false, code: 'forbidden' }, 403);
    if (url.pathname === '/functions/v1/crossovers' && request.method() === 'GET') {
      return json(route, { ok: true, value: { serverNowMs: now(), event: null, orders: [], nextOrderCursor: null, returnOrder: null } });
    }
    if (url.pathname === '/functions/v1/season-pass' && request.method() === 'GET') {
      return json(route, { ok: true, value: { phase: 'empty', utcDay: new Date(now()).toISOString().slice(0, 10),
        remainingDays: 0, checkoutOpen: false, season: null, progress: null } });
    }
    if (url.pathname === '/functions/v1/payment-checkout' && request.method() === 'POST') {
      if (readerOf(request) === null) return json(route, { ok: false, code: 'unauthenticated' }, 401);
      if (data.ownerAccountId && readerOf(request) !== data.ownerAccountId) return json(route, { ok: false, code: 'not-found' }, 404);
      const input = parseCheckoutRequest(request.postDataJSON());
      if (!input) return json(route, { ok: false, code: 'invalid' }, 400);
      checkouts.push(input);
      const result = data.checkout ? await data.checkout(input) : { ok: false as const, code: 'unavailable' as const };
      return json(route, result, result.ok ? 200 : result.code === 'unavailable' ? 503 : result.code === 'not-found' ? 404 : 409);
    }
    // A table or view, or (S-02) one of the two history functions, which the app calls with GET: `table` names either.
    const path = /^\/rest\/v1\/(rpc\/)?([a-z_]+)$/.exec(url.pathname), table = path?.[2], rpc = path?.[1] !== undefined;
    if (!table || request.method() !== 'GET' || rpc !== HISTORY_FUNCTIONS.includes(table)) {
      const kind = url.pathname === '/functions/v1/game-command' ? ` (kind ${String(commandKind(request))})` : '';
      throw new Error(`Unexpected live transport request ${request.method()} ${url.pathname}${kind}`);
    }
    const reader = readerOf(request);
    requests.push({ table, reader, query: url.searchParams, at: Date.now() });
    const wait = delays.get(table);
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    await holds.get(table);
    if (!request.headers().apikey) return json(route, { code: 'PGRST301', message: 'No API key found in request' }, 401);
    if (reader !== null && ((rejecting && !renewed.has(bearerOf(request) ?? '')) || reader === INVALID_READER)) return json(route, { code: 'PGRST301', message: 'JWT could not be verified' }, 401);
    if (refused.has(table)) return json(route, { code: '42501', message: `permission denied for table ${table}`, details: null, hint: null }, 401);
    if (failing.has(table)) return json(route, { code: 'XX000', message: 'internal error', details: null, hint: null }, 500);
    if (rpc) {
      const answer = historyCall(table, url.searchParams, data.history ?? []);
      return answer === 'invalid' ? json(route, { code: '22023', message: `invalid ${table} call`, details: null, hint: null }, 400) : json(route, answer);
    }
    const rows = liveRows(table, url.searchParams, { world, owner, now: now(), reader, data });
    if (rows === 'refused') return json(route, { code: '42501', message: `permission denied for table ${table}`, details: null, hint: null }, 401);
    if ((request.headers().accept ?? '').includes('application/vnd.pgrst.object+json')) {
      return rows.length === 1 ? json(route, rows[0])
        : json(route, { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned', details: `The result contains ${rows.length} rows`, hint: null }, 406);
    }
    return json(route, rows);
  });
  return {
    checkouts,
    setPayments: payments => { data.payments = payments; },
    requests,
    presences,
    authRequests,
    count: table => requests.filter(r => r.table === table).length,
    setWorld: next => { world = next; },
    setOwner: next => { owner = next; },
    setStandings: pages => { data.standings = pages; },
    setTournaments: views => { data.tournaments = views; },
    setTimelines: timelines => { data.timelines = timelines; },
    setTripPets: tripPets => { data.tripPets = tripPets; },
    setMarket: offers => { data.market = offers; },
    setMarketHistory: rows => { data.marketHistory = rows; },
    setMessages: messages => { data.messages = messages; },
    setGameInfo: pages => { data.gameInfo = pages; },
    setPatches: patches => { data.patches = patches; },
    setLatestPatch: latest => { data.latestPatch = latest; },
    setRulesVersion: version => { data.rulesVersion = version; },
    setNotifications: notifications => { data.notifications = notifications; },
    setRests: rests => { data.rests = rests; },
    setBouts: bouts => { data.bouts = bouts; },
    setFeedback: feedback => { data.feedback = feedback; },
    setWelcomeGift: status => { data.welcomeGift = status; },
    setGifts: gifts => { data.gifts = gifts; },
    setPublishedSlotIndex: published => { data.publishedSlotIndex = published; },
    delay: (table, ms) => { delays.set(table, ms); },
    hold: table => {
      let release!: () => void;
      holds.set(table, new Promise<void>(resolve => { release = resolve; }));
      return () => { holds.delete(table); release(); };
    },
    fail: (table, on = true) => { if (on) failing.add(table); else failing.delete(table); },
    failLogout: (times = 1) => { failedLogouts = times; },
    rejectSessions: (reject = true) => { rejecting = reject; },
    renewSessions: ({ times = 1, accepted = true } = {}) => { renewals = times; renewalsAccepted = accepted; },
    refuse: (table, on = true) => { if (on) refused.add(table); else refused.delete(table); },
    serverNowMs: now,
    googleUser: google.user,
  };
}

/**
 * Whether a request is the owner's presence (Task 23.9), which a signed-in player's page sends on its own: a spec's command
 * handler hands it back to `routeLiveReads` with `route.fallback()`, so its own command list holds only what it is about.
 */
export function isPresence(request: Request): boolean {
  if (request.method() !== 'POST') return false;
  try { return (request.postDataJSON() as { kind?: unknown } | null)?.kind === 'presence'; } catch { return false; }
}

/** Private social reads belong to the default harness unless a case supplies its own fixture data. */
function commandBody(request: Request): { kind?: unknown; pane?: unknown } | null {
  if (request.method() !== 'POST') return null;
  try { return request.postDataJSON() as { kind?: unknown; pane?: unknown } | null; } catch { return null; }
}

function commandKind(request: Request): unknown {
  return commandBody(request)?.kind;
}

function socialRead(route: Route): Promise<void> | undefined {
  const request = route.request();
  const body = commandBody(request);
  if (body?.kind === 'read-friends') return emptyFriends(route);
  if (body?.kind === 'read-dungeon-parties' || body?.kind === 'read-deep' || body?.kind === 'read-hard-mode' || body?.kind === 'read-rotations') {
    return json(route, { ok: false, code: 'unavailable' }, 503);
  }
  if (body?.kind === 'read-raids' || body?.kind === 'read-raid-run') return json(route, { ok: false, code: 'not-found' }, 404);
  if (body?.kind === 'read-homes' && body.pane === 'notifications') {
    const reader = readerOf(request);
    if (!reader || reader === INVALID_READER) return json(route, { ok: false, code: 'unauthenticated' }, 401);
    return json(route, { ok: true, value: { rows: [], nextCursor: null, unread: { count: 0, latestAtMs: null } } });
  }
}

const json = (route: Route, body: unknown, status = 200) => route.fulfill({ status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body) });

function emptyFriends(route: Route) {
  const request = route.request();
  if (!readerOf(request)) return json(route, { ok: false, code: 'unauthenticated' }, 401);
  const { pane } = request.postDataJSON() as { pane?: string };
  const value = pane === 'profile' ? { status: 'unavailable', requestId: null } : { rows: [], nextCursor: null,
    ...(pane === 'notifications' ? { notificationUnread: { count: 0, newestAtMs: null } } : {}) };
  return json(route, { ok: true, value });
}

const bearerOf = (request: Request) => /^Bearer (.+)$/.exec(request.headers().authorization ?? '')?.[1];
/** A user id from the bearer token, or null for a visitor (the publishable key, or no token). */
function readerOf(request: Request): string | null {
  const bearer = bearerOf(request);
  if (!bearer || bearer === PUBLISHABLE_KEY) return null;
  try { return String(JSON.parse(Buffer.from(bearer.split('.')[1], 'base64').toString('utf8')).sub); } catch { return INVALID_READER; }
}

/** The test-only Google sign-in: the account it signs in, and each issued code's PKCE challenge. */
type GoogleSignIn = { user: TestUser; challenges: Map<string, string> };
let codes = 0;

let issued = 0;
/** A session for `user` as the Auth API returns one; its access token names the user (`readerOf`), and each is new. */
function sessionFor(user: TestUser, expiresIn = 3600) {
  const exp = Math.floor(Date.now() / 1000) + expiresIn;
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return { access_token: `${part({ alg: 'HS256' })}.${part({ sub: user.id, exp, jti: ++issued })}.test-only`, refresh_token: `test-only:${user.id}`, token_type: 'bearer',
    expires_in: expiresIn, expires_at: exp, user };
}

/**
 * A stored session's Auth calls: its user, a local or global sign-out, and a refresh that is refused (unless
 * `renewSessions` answered it before this). A Google
 * sign-in goes through the test-only consent page (as identity.spec.ts), whose links return to the app's callback with
 * a code or a cancellation (with provider text the app must never show); the code's PKCE exchange signs in `google.user`.
 */
function auth(route: Route, url: URL, reader: string | null, rejecting: boolean, google: GoogleSignIn) {
  if (url.pathname === '/auth/v1/user') {
    const user = reader === null ? undefined : users.get(reader);
    return user && !rejecting ? json(route, user) : json(route, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }, 401);
  }
  if (url.pathname === '/auth/v1/logout') return rejecting ? json(route, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' }, 401) : route.fulfill({ status: 204, headers: CORS });
  if (url.pathname === '/auth/v1/authorize') {
    const callback = new URL(url.searchParams.get('redirect_to') ?? '');
    if (url.searchParams.get('provider') !== 'google' || callback.pathname !== '/auth/callback/') throw new Error(`Unexpected sign-in ${url.search}`);
    const code = `test-code-${++codes}`;
    google.challenges.set(code, url.searchParams.get('code_challenge') ?? '');
    return route.fulfill({ contentType: 'text/html', body: `<html><body><h1>Test-only Google consent</h1><a href="${callback.origin}/auth/callback/?code=${code}">Approve test Google</a> <a href="${callback.origin}/auth/callback/?error=access_denied&error_description=Untrusted%20provider%20text">Cancel test Google</a></body></html>` });
  }
  if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
    const body = JSON.parse(route.request().postData() ?? '{}') as { auth_code?: string; code_verifier?: string };
    const challenge = google.challenges.get(body.auth_code ?? '');
    if (!challenge || createHash('sha256').update(body.code_verifier ?? '').digest('base64url') !== challenge) {
      return json(route, { code: 400, error_code: 'flow_state_not_found', msg: 'invalid flow state, no valid flow state found' }, 400);
    }
    google.challenges.delete(body.auth_code!);
    return json(route, sessionFor(google.user));
  }
  if (url.pathname === '/auth/v1/token') return json(route, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' }, 400);
  throw new Error(`Unexpected live transport Auth request ${url.pathname}`);
}

/** What the transport's evaluator knows when it answers one read: the world, the owner, the server's now, the reader (a user id, null for a visitor) and the spec's data. */
export type LiveState = { world: WorldSnapshot; owner: OwnerState | null; now: number; reader: string | null; data: LiveData };

/**
 * The rows the transport answers for one Data API read of `table` with `params`, as PostgREST would answer it: the reveal-time row
 * filters applied at `now`, then the query's filters, order, limit and select. `'refused'` for an owner-only table and a visitor
 * (`anon` has no grant). The routes use this, and unit tests run the app's real reads over it (tests/api/bouts-live-routes.test.ts).
 */
export function liveRows(table: string, params: URLSearchParams, state: LiveState): Row[] | 'refused' {
  if (table === 'game_info_reads') return [...(state.data.gameInfo ?? [])];
  const source = tables(state)[table];
  if (!source) throw new Error(`Unexpected live transport table ${table}`);
  return source.private && state.reader === null ? 'refused' : query(source.rows, params);
}

function paymentCatalogRows(data: LiveData) {
  return (data.payments?.catalog ?? PAYMENT_CATALOG).map((item, index) => ({ sku: item.sku, amount_minor: item.amountMinor,
    currency: item.currency, renown_price: item.renownPrice, max_per_account: item.maxPerAccount, sort: index + 1 }));
}

function paymentOrderRows(data: LiveData, ownsRows: boolean) {
  return ownsRows ? [...(data.payments?.orders ?? [])].sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))
    .map(order => ({ id: order.id, sku: order.sku, amount_minor: order.amountMinor, currency: order.currency,
      status: order.status, created_at_ms: order.createdAtMs, paid_at_ms: order.paidAtMs, closed_at_ms: order.closedAtMs })) : [];
}

/** The Data API objects the app reads, as rows, with their reveal-time row filters applied at the server time `now`. */
function tables({ world, owner, now, reader, data }: LiveState): Record<string, Table> {
  const ownsRows = data.ownerAccountId === undefined || reader === data.ownerAccountId;
  // The owner's bouts are timelines too (their stages and summaries); one timeline per activity id, a bout replacing a timeline of the same id.
  const timelines = [...new Map([...Object.values(data.timelines ?? {}), ...(data.bouts ?? [])].map(t => [t.activityId, t] as const)).values()];
  const actorOf = (activityId: string) => world.actors.find(a => a.activityId === activityId);
  const recent = new Map<string, Row>();
  for (const row of data.recent ?? []) {
    recent.set(row.summary.activityId, { activity_id: row.summary.activityId, gladiator_id: row.gladiatorId, name: row.name, summary: row.summary, reveal_at_ms: row.summary.settledAtMs });
  }
  for (const t of timelines) {
    if (!t.completion || recent.has(t.activityId)) continue;
    const actor = actorOf(t.activityId);
    recent.set(t.activityId, { activity_id: t.activityId, gladiator_id: actor?.gladiatorId ?? null, name: actor?.name ?? null, summary: t.completion, reveal_at_ms: t.completion.settledAtMs });
  }
  const tournamentViews: Row[] = [], boutResults: Row[] = [], placements: Row[] = [];
  for (const view of data.tournaments ?? []) {
    const reveals = revealTimes(view.startsAtMs, view.bracket?.rounds ?? 0);
    tournamentViews.push({ id: view.id, slot_index: view.slotIndex, league: view.league, starts_at_ms: view.startsAtMs, ends_at_ms: view.endsAtMs,
      status: view.status === 'insufficient-entrants' ? 'insufficient-entrants' : 'active', entrants: view.entrants, bracket: view.bracket,
      bouts: view.bouts.map(({ revealedResult: _result, ...bout }) => bout), reveal_at_ms: reveals });
    view.bouts.forEach((bout, ordinal) => {
      const result = bout.revealedResult;
      if (!result) return;
      // The stored result holds the battle log, or, once cleanup has compacted it (Task 22.5), only its fight summary.
      const detail = result.battleLog ? { battleLog: result.battleLog } : result.fight ? { fight: { ...result.fight } } : {};
      boutResults.push({ tournament_id: view.id, bout_id: bout.id, ordinal, reveal_at_ms: reveals[bout.round - 1],
        result: { participants: result.participants, winnerId: result.winnerId, bye: result.bye, ...detail } });
    });
    for (const p of view.placements) {
      placements.push({ tournament_id: view.id, gladiator_id: p.gladiatorId, activity_id: p.completion.activityId, place: p.place });
      const entrant = view.entrants.find(e => e.gladiatorId === p.gladiatorId);
      if (!recent.has(p.completion.activityId)) {
        recent.set(p.completion.activityId, { activity_id: p.completion.activityId, gladiator_id: p.gladiatorId, name: entrant?.name ?? null, summary: p.completion, reveal_at_ms: p.completion.settledAtMs });
      }
    }
  }
  const due = (rows: Row[]) => rows.filter(row => Number(row.reveal_at_ms) <= now);
  const pages = data.standings ?? [];
  const seasons: SeasonView[] = data.seasons ? [...data.seasons] : [...new Map(pages.filter(page => page.seasonId !== '').map(page => [page.seasonId, page.archived] as const))]
    .map(([seasonId, archived]) => ({ seasonId, startsAtMs: 0, endsAtMs: RULES_V1.seasons.durationMs, closedAtMs: archived ? RULES_V1.seasons.durationMs : null }));
  return {
    paid_catalog: { private: true, rows: paymentCatalogRows(data).filter(item => isLegacySku(item.sku)) },
    payment_settings: { private: true, rows: [{ singleton: true, checkout_enabled: data.payments?.checkoutOpen ?? true }] },
    payment_orders: { private: true, rows: paymentOrderRows(data, ownsRows).filter(order => isLegacySku(order.sku)) },
    entitlements: { private: true, rows: ownsRows ? (owner?.looks?.owned ?? []).map(sku => ({ sku, status: 'active' })) : [] },
    world_revision: { rows: [{ revision: world.revision, server_now_ms: now, slot_index: Math.floor(now / SLOT_MS),
      published_slot_index: data.publishedSlotIndex ? data.publishedSlotIndex(now) : Math.floor(now / SLOT_MS), latest_patch: data.latestPatch ?? null,
      rules_version: data.rulesVersion === undefined ? 'v1' : data.rulesVersion, notices: data.notices ?? [] }] },
    world_actor_reads: { rows: world.actors.map(actor => ({ gladiator_id: actor.gladiatorId, actor })) },
    // The projection keeps each award with its season index (a number); the read maps it to a PrestigeAward with a string season id.
    public_profile_reads: { rows: Object.entries(data.profiles ?? {}).map(([gladiator_id, profile]) => ({ gladiator_id,
      profile: { ...profile, prestige: (profile.prestige ?? []).map(({ seasonId, ...award }) => ({ seasonIndex: Number(seasonId), ...award })) } })) },
    visible_events: { rows: due(timelines.flatMap(t => t.stages.map((stage, ordinal) => ({ id: stage.id, activity_id: t.activityId, ordinal, reveal_at_ms: stage.revealedAtMs, stage })))) },
    recent_results: { rows: due([...recent.values()]) },
    result_details: { rows: due(Object.entries(data.resultBouts ?? {}).map(([activity_id, bouts]) => ({ activity_id, bouts,
      reveal_at_ms: recent.get(activity_id)?.reveal_at_ms ?? 0 }))) },
    season_demotions: { rows: (data.demotions ?? []).map(d => ({ season_index: Number(d.seasonId), league: d.fromLeague, gladiator_id: d.gladiatorId, to_league: d.toLeague })) },
    league_demotion_notices: { private: true, rows: owner && ownsRows ? (data.demotions ?? []).filter(d => d.gladiatorId === owner.gladiatorId).map(d => ({
      gladiator_id: d.gladiatorId, season_index: Number(d.seasonId), from_league: d.fromLeague, to_league: d.toLeague, wins: d.wins, bouts: d.bouts,
      demoted_at_ms: d.demotedAtMs })) : [] },
    dungeon_fights: { rows: due([...(data.dungeonFights ?? [])]) },
    // Each season's rules version (M27, Patch 1.6): the one that opened it, 'v1' unless a test names another.
    seasons: { rows: seasons.map(s => ({ season_index: Number(s.seasonId), starts_at_ms: s.startsAtMs, ends_at_ms: s.endsAtMs, closed_at_ms: s.closedAtMs,
      rules_version: s.rulesVersion ?? 'v1' })) },
    arena_standings: { rows: pages.filter(page => !page.archived).flatMap(page => page.rows.map(() => ({ season_index: Number(page.seasonId), league: page.league }))) },
    arena_standing_reads: { rows: pages.filter(page => !page.archived).flatMap(page => page.rows.map(row => ({ league: page.league, season_index: Number(page.seasonId),
      gladiator_id: row.gladiatorId, name: row.name, rating: row.rating, human_wins: row.humanWins, human_losses: row.humanLosses, rank: row.rank, promoted: row.promoted,
      reward_eligible: row.rewardEligible }))) },
    season_standings: { rows: pages.filter(page => page.archived).flatMap(page => page.rows.map(row => ({ league: page.league, season_index: Number(page.seasonId),
      gladiator_id: row.gladiatorId, name: row.name, rating: row.rating, human_wins: row.humanWins, human_losses: row.humanLosses, rank: row.rank, promoted: row.promoted,
      inactive: row.inactive, reward_eligible: row.rewardEligible, award_place: row.awardPlace }))) },
    tournament_views: { rows: tournamentViews },
    tournament_bout_results: { rows: due(boutResults) },
    tournament_placements: { rows: placements },
    // Open offers, readable by visitors too; RLS hides an offer from its expiry time on, swept or not. M37: the view adds each seller's
    // class, league and level (null when the offer names none).
    market_offer_reads: { rows: (data.market ?? []).filter(o => o.expiresAtMs > now).map(o => ({ id: o.listingId, seller_gladiator_id: o.seller.gladiatorId,
      seller_name: o.seller.name, item: o.item, price: o.price, listed_at_ms: o.listedAtMs, expires_at_ms: o.expiresAtMs,
      seller_class_id: o.sellerClassId ?? null, seller_league: o.sellerLeague ?? null, seller_level: o.sellerLevel ?? null })) },
    // 2.0.9 (SQL76): the seller's closed listings, the seven columns the client may read.
    market_history: { private: true, rows: ownsRows ? (data.marketHistory ?? []).map(h => ({ listing_id: h.listingId, item: h.item, price: h.price,
      received: h.received, status: h.status, listed_at_ms: h.listedAtMs, closed_at_ms: h.closedAtMs })) : [] },
    // Game messages (M25), readable by visitors too; the table's row security hides a hidden one, so the rows here are the visible ones.
    game_messages: { rows: (data.messages ?? []).map(m => ({ id: m.id, kind: m.kind, title: m.title, preview: m.preview, body: m.body, action: m.action,
      published_at_ms: m.publishedAtMs })) },
    // The patch list (M26), readable by visitors too, each row with its features embedded as `patch_features(position,text)` selects them
    // (stored last position first, as the server promises no order: the read sorts them).
    patches: { rows: (data.patches ?? []).map(p => ({ number: p.number, sort_key: p.sortKey, title: p.title, released_at_ms: p.releasedAtMs, message_id: p.messageId,
      patch_features: p.features.map((text, i) => ({ position: i + 1, text })).reverse() })) },
    patch_features: { rows: (data.patches ?? []).flatMap(p => p.features.map((text, i) => ({ patch: p.number, position: i + 1, text }))) },
    // Owner-only: RLS shows a signed-in reader its own rows; `anon` has no grant at all.
    owner_state: { private: true, rows: reader !== null && ownsRows && owner ? [{ state: owner }] : [] },
    // 2.0.7 (SQL74 A4): every pet's words, readable by everyone; here the owner's own, as its owner read lists them.
    pet_words: { rows: [...(owner?.looks?.pets ? Object.entries(owner.looks.pets).flatMap(([pet, words]) => words
      ? [{ gladiator_id: owner.gladiatorId, pet, name: words.name, lines: words.lines, coat: words.coat }] : []) : []),
    ...(data.petWords ?? []).map(words => ({ gladiator_id: words.gladiatorId, pet: words.pet, name: words.name, lines: words.lines, coat: words.coat }))] },
    // 2.0.7 (SQL74 A3): the pet each trip started with, readable by everyone; a row never changes once its trip starts.
    trip_pets: { rows: Object.entries(data.tripPets ?? {}).map(([activityId, trip]) => ({ activity_id: activityId, gladiator_id: trip.gladiatorId,
      pet: trip.pet, coat: trip.coat, along: trip.along })) },
    // The timelines' owner summaries, the owner's settled results as `readNotifications` selects them (the kind, the slot, the expedition
    // asked for, and the gladiator it embeds with its level and XP now and the count of results that settled after the server's now:
    // none here, every result a spec lists has been revealed) and the owner's bouts as `readBouts` selects them.
    activities: { private: true, rows: ownsRows ? activityRows(timelines, owner, data) : [] },
    // Patch 1.9 (M34): the account's own feedback, the six columns its grant serves (RLS: `owner_id = auth.uid()`).
    feedback: { private: true, rows: ownsRows ? (data.feedback ?? []).map(f => ({ id: f.id, category: f.category, text: f.text, status: f.status,
      created_at_ms: f.createdAtMs, answered_at_ms: f.answeredAtMs })) : [] },
    // 2.0.9 (SQL76): their follow-ups, the six columns that grant serves.
    feedback_follow_ups: { private: true, rows: ownsRows ? (data.feedback ?? []).flatMap(f => f.followUps.map(u => ({ id: u.id, feedback_id: f.id, n: u.n, text: u.text,
      created_at_ms: u.createdAtMs, answered_at_ms: u.answeredAtMs }))) : [] },
    // Patch 2.0.3 (M56): the signed-in owner's welcome gift (security-invoker view filtered by auth.uid()); no row unless a spec sets it.
    welcome_gift_state: { private: true, rows: ownsRows && data.welcomeGift && owner
      ? [{ gladiator_id: owner.gladiatorId, status: data.welcomeGift }] : [] },
    // Patch 2.0.5 (M63): the signed-in owner's open gifts (security-invoker view; the real one filters by the game's clock and eligibility).
    open_gifts: { private: true, rows: ownsRows && owner ? (data.gifts ?? []).map(g => ({ gift_id: g.giftId, title: g.title, message: g.message, gold: g.gold,
      health_potions: g.healthPotions, stamina_potions: g.staminaPotions, refill_stamina: g.refillStamina, closes_at_ms: g.closesAtMs })) : [] },
  };
}

/**
 * The owner-only `activities` rows, one per activity id as the table has: a completed activity's summary from its timeline; for a
 * signed-in owner the same activity as a notification adds its kind, slot, destination and gladiator, and as a bout the owner's
 * `gladiator_id`, its `slot_index` (the slot it settled at the end of), the slot's `starts_at_ms` and its `resolved_kind`.
 */
function activityRows(timelines: readonly RevealedTimeline[], owner: OwnerState | null, data: LiveData): Row[] {
  const rows = new Map<string, Row>();
  const merge = (id: string, row: Row) => rows.set(id, { ...rows.get(id), ...row });
  for (const t of timelines) if (t.summary) merge(t.activityId, { id: t.activityId, status: 'completed', settled_at_ms: t.summary.settledAtMs, summary: t.summary });
  // Patch 1.9 Task 29: the owner's rests that replaced a planned activity (a spec may serve the owner state itself, so these need no owner here).
  for (const r of data.rests ?? []) {
    const end = (r.slotIndex + 1) * SLOT_MS;
    merge(r.activityId, { id: r.activityId, gladiator_id: owner?.gladiatorId ?? null, slot_index: r.slotIndex, starts_at_ms: r.slotIndex * SLOT_MS, resolved_kind: 'rest',
      fallback: r.fallback, requested: r.requested, status: r.settled ? 'completed' : 'active', settled_at_ms: r.settled ? end : null,
      summary: r.settled ? { activityId: r.activityId, resolvedKind: 'rest', result: 'completed', success: true, receiptId: randomUUID(), settledAtMs: end,
        rewards: { money: 0, renown: 0, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 }, replayExpiry: { state: 'expired' } } : null,
      gladiators: { name: r.name, level: owner?.progression.level ?? 1, xp: owner?.progression.xp ?? 0, newer: [{ count: 0 }] } });
  }
  if (!owner) return [...rows.values()];
  for (const n of data.notifications ?? []) {
    const slot = Math.floor((n.summary.settledAtMs - 1) / SLOT_MS);
    merge(n.summary.activityId, { id: n.summary.activityId, gladiator_id: owner.gladiatorId, slot_index: slot, starts_at_ms: slot * SLOT_MS, status: 'completed',
      resolved_kind: n.summary.resolvedKind, settled_at_ms: n.summary.settledAtMs, summary: n.summary,
      requested: n.expeditionId ? { expeditionId: n.expeditionId } : {}, stamina_potions_drunk: n.potionsDrunk ?? 0,
      gladiators: { level: owner.progression.level, xp: owner.progression.xp, newer: [{ count: 0 }] } });
  }
  for (const b of data.bouts ?? []) {
    if (!b.summary) continue;
    const slot = Math.floor((b.summary.settledAtMs - 1) / SLOT_MS);
    merge(b.activityId, { gladiator_id: owner.gladiatorId, slot_index: slot, starts_at_ms: slot * SLOT_MS, resolved_kind: b.summary.resolvedKind });
  }
  return [...rows.values()];
}

/** S-02 (2.0): the two functions every reader calls for a gladiator's history; the M37 views behind them are closed to clients. */
const HISTORY_FUNCTIONS: readonly string[] = ['gladiator_history_page', 'gladiator_history_tally'];
/**
 * S-02 (2.0): a GET of one of the two history functions, answered from the spec's `history` rows (the M37 view rows, each with its
 * `gladiator_id`) as supabase/sql/32-security-fixes.sql answers it. `gladiator_history_page`: one gladiator's rows of one kind, newest
 * first by `fought_at_ms`, then by `entry_id`, after the cursor's row (`after_ms` and `after_entry`), 20 at most, without the
 * `gladiator_id`. `gladiator_history_tally`: one row of that gladiator's counts and wins of each kind (zeros without history). A call
 * the functions refuse (no gladiator, an unknown kind, half a cursor, a cursor id over 80 characters) is `'invalid'` (22023, HTTP 400).
 */
export function historyCall(fn: string, params: URLSearchParams, history: readonly Row[]): Row[] | 'invalid' {
  const gladiatorId = params.get('gladiator_id');
  if (!gladiatorId) return 'invalid';
  const mine = history.filter(row => row.gladiator_id === gladiatorId);
  if (fn === 'gladiator_history_tally') {
    const counted: Row = { arena: 0, arena_won: 0, tournament: 0, tournament_won: 0, expedition: 0, expedition_won: 0 };
    for (const row of mine) {
      const kind = String(row.kind);
      counted[kind] = Number(counted[kind]) + 1;
      if (row.result === 'victory') counted[`${kind}_won`] = Number(counted[`${kind}_won`]) + 1;
    }
    return [counted];
  }
  const kind = params.get('history_kind'), afterMs = params.get('after_ms'), afterEntry = params.get('after_entry');
  if (!['arena', 'tournament', 'expedition'].includes(kind ?? '') || (afterMs === null) !== (afterEntry === null) || (afterEntry ?? '').length > 80) return 'invalid';
  const after = afterMs === null || afterEntry === null ? null : { ms: afterMs, entry: afterEntry };
  return mine.filter(row => row.kind === kind && (after === null || compare(row.fought_at_ms, after.ms) < 0
      || (compare(row.fought_at_ms, after.ms) === 0 && compare(row.entry_id, after.entry) > 0)))
    .sort((a, b) => -compare(a.fought_at_ms, String(b.fought_at_ms)) || compare(a.entry_id, String(b.entry_id)))
    .slice(0, 20).map(({ gladiator_id: _id, ...row }) => row);
}

/** Round r of R reveals `ceil(duration × r / (R + 1))` after the start (spec §8.4; written apart from the app's helper). */
function revealTimes(startsAtMs: number, rounds: number): number[] {
  return Array.from({ length: rounds }, (_, i) => startsAtMs + Math.ceil(RULES_V1.tournament.durationMs * (i + 1) / (rounds + 1)));
}

// --- A small PostgREST query evaluator: filters, `or`/`and` groups, order, limit and JSON-path selects. ---

const RESERVED = new Set(['select', 'order', 'limit', 'offset']);
type Test = (row: Row) => boolean;

function query(rows: Row[], params: URLSearchParams): Row[] {
  const tests: Test[] = [];
  for (const [key, value] of params) {
    // A filter on an embedded resource (`gladiators.newer.status`) narrows that resource, not these rows: the rows carry it ready-made.
    if (RESERVED.has(key) || key.includes('.')) continue;
    if (key === 'or' || key === 'and') tests.push(group(key, value));
    else tests.push(condition(key, value));
  }
  let result = rows.filter(row => tests.every(t => t(row)));
  const order = params.get('order');
  if (order) {
    const keys = order.split(',').map(part => { const [column, direction] = part.split('.'); return { column, descending: direction === 'desc' }; });
    result = [...result].sort((a, b) => {
      for (const { column, descending } of keys) {
        const c = compare(a[column], String(b[column]));
        if (c !== 0) return descending ? -c : c;
      }
      return 0;
    });
  }
  const offset = Number(params.get('offset') ?? 0), limit = params.get('limit');
  result = result.slice(offset, limit === null ? undefined : offset + Number(limit));
  return result.map(projection(params.get('select')));
}

/** `(a.lt.1,and(b.eq.2,c.gt.x))` as one test. */
function group(kind: 'or' | 'and', body: string): Test {
  const parts = splitTopLevel(body.replace(/^\(|\)$/g, ''));
  const tests = parts.map(part => {
    const nested = /^(or|and)\((.*)\)$/.exec(part);
    if (nested) return group(nested[1] as 'or' | 'and', `(${nested[2]})`);
    const [column, ...rest] = part.split('.');
    return condition(column, rest.join('.'));
  });
  return kind === 'or' ? row => tests.some(t => t(row)) : row => tests.every(t => t(row));
}

function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0, current = '';
  for (const ch of text) {
    if (ch === ',' && depth === 0) { parts.push(current); current = ''; continue; }
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

/** A filter on a column, or on a JSON path into one (`summary->>result=eq.victory`, `stage->>kind=eq.bout`). */
function condition(column: string, filter: string): Test {
  const dot = filter.indexOf('.');
  const op = filter.slice(0, dot), value = filter.slice(dot + 1), path = parsePath(column);
  const left = (row: Row) => readPath(row, path);
  switch (op) {
    case 'eq': return row => compare(left(row), value) === 0;
    case 'neq': return row => compare(left(row), value) !== 0;
    case 'gt': return row => compare(left(row), value) > 0;
    case 'gte': return row => compare(left(row), value) >= 0;
    case 'lt': return row => compare(left(row), value) < 0;
    case 'lte': return row => compare(left(row), value) <= 0;
    case 'in': {
      const values = splitTopLevel(value.replace(/^\(|\)$/g, '')).map(v => v.replace(/^"|"$/g, ''));
      return row => values.some(v => compare(left(row), v) === 0);
    }
    case 'is': return row => (value === 'null' ? left(row) == null : String(left(row)) === value);
    // PostgREST's like: * matches any run of characters (Task 16 fix round 1: the chips' evening filter, `summary->>bouts.like.*defeat*`).
    case 'like': {
      const pattern = new RegExp(`^${value.split('*').map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's');
      return row => { const text = left(row); return text !== null && pattern.test(String(text)); };
    }
    case 'not': { const inner = condition(column, value); return row => !inner(row); }
    default: throw new Error(`Unsupported PostgREST filter ${column}=${filter}`);
  }
}

/** A column, or a JSON path into one as PostgREST writes it: `->` keeps the JSON value, `->>` reads it as text; a number steps into an array. */
type Path = { column: string; steps: { key: string; text: boolean }[] };
function parsePath(expression: string): Path {
  const [column, ...steps] = expression.split(/(->>?)/).reduce<string[][]>((acc, token) => {
    if (token === '->' || token === '->>') acc.push([token]); else if (acc.length) acc[acc.length - 1].push(token); else acc.push([token]);
    return acc;
  }, []);
  return { column: column[0], steps: steps.map(([arrow, key]) => ({ key, text: arrow === '->>' })) };
}
/** The value a row has at `path`: null where the path leads nowhere (or the JSON is null), text for a `->>` step. */
function readPath(row: Row, { column, steps }: Path): unknown {
  let value: unknown = row[column], text = false;
  for (const step of steps) {
    value = value !== null && typeof value === 'object' ? (value as Row)[step.key] : undefined;
    text = step.text;
  }
  if (value === undefined) value = null;
  if (text && value !== null) value = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return value;
}

/** A column against a filter value: numbers numerically, everything else as text. */
function compare(left: unknown, right: string): number {
  if (typeof left === 'number') return left - Number(right);
  const text = left == null ? '' : String(left);
  return text < right ? -1 : text > right ? 1 : 0;
}

/** `select=a,alias:col->key->>text` as PostgREST names and shapes it (a JSON path names its column by its last key). */
function projection(select: string | null): (row: Row) => Row {
  if (!select || select === '*') return row => ({ ...row });
  const fields = splitTopLevel(select).map(item => {
    // An embedded resource (`gladiators(level,xp,newer:activities(count))`) is a field the row already carries under its name.
    const embedded = /^(?:[a-z_]+:)?([a-z_]+)\(/.exec(item);
    if (embedded) return { name: embedded[1], path: { column: embedded[1], steps: [] } };
    const colon = item.indexOf(':');
    const alias = colon < 0 ? null : item.slice(0, colon), path = parsePath(colon < 0 ? item : item.slice(colon + 1));
    return { name: alias ?? path.steps.at(-1)?.key ?? path.column, path };
  });
  return row => Object.fromEntries(fields.map(({ name, path }) => [name, readPath(row, path)]));
}
