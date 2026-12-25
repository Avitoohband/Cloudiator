import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
// No browser client by default (no backend configured); a test may install one over a fake Data API.
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import { sellerReceives } from '../../src/features/market/market-text';
afterEach(() => { holder.client = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('without a configured backend, every live read and command fails explicitly instead of returning fixture authority', async () => {
  const gateway = createLiveGateway();
  const reads = [gateway.world(), gateway.revision(), gateway.timeline('activity'), gateway.profile('gladiator'),
    gateway.market(), gateway.standings('bronze'), gateway.standings('bronze', undefined, '0'), gateway.seasons(), gateway.standingOf('bronze', '0d5f8471-d919-428f-9ab7-058c95821757'),
    gateway.tournament('tournament'), gateway.tournamentLog('tournament:301:bronze:1:0'), gateway.recent(), gateway.messages(),
    gateway.history!('0d5f8471-d919-428f-9ab7-058c95821757', 'arena'), gateway.historyCounts!('0d5f8471-d919-428f-9ab7-058c95821757'),
    gateway.ownRewards!(['0d5f8471-d919-428f-9ab7-058c95821757'])];
  await Promise.all(reads.map(read => expect(read).rejects.toMatchObject({ code: 'unavailable' })));
  await expect(gateway.command({ kind: 'edit-schedule', operationId: 'd43f7844-52e0-4302-b8e4-740035047765',
    expectedVersion: 1, phase: 'morning', choice: { kind: 'arena' } })).resolves.toEqual({ ok: false, code: 'unavailable' });
});

// Task 18.2: the marketplace's live read and commands.
const SELLER = '0d5f8471-d919-428f-9ab7-058c95821757', LISTING = '1f205d8f-cd7b-4631-9b4d-a22ef6614e70';

test('sends the three item commands to the command endpoint', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const values = [{ staminaBefore: 64, staminaAfter: 94, drunkToday: 1, nextGameDayAtMs: 14_400_000 },
    { itemId: LISTING, salvage: 3, salvageOwned: 5 }, { itemId: LISTING, upgrade: 1, salvageSpent: 2, salvageLeft: 3 }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const index = sent.length;
    sent.push({ url: String(url), body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('Authorization') });
    return new Response(JSON.stringify({ ok: true, receiptId: `r${index}`, value: values[index] }), { status: 200 });
  });
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const commands = [{ kind: 'drink-stamina-potion' as const, operationId }, { kind: 'salvage-item' as const, operationId, itemId: LISTING },
    { kind: 'forge-upgrade' as const, operationId, itemId: LISTING }];
  const gateway = createLiveGateway();
  for (const [i, command] of commands.entries()) expect(await gateway.command(command)).toEqual({ ok: true, receiptId: `r${i}`, value: values[i] });
  expect(sent).toEqual(commands.map(body => ({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body, authorization: 'Bearer first' })));
});

test('reads private Friends data with the current bearer and rechecks a kept replay each time', async () => {
  const tables = api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const page = { rows: [], nextCursor: null };
  const replay = { id: LISTING, log: { battleId: LISTING }, looks: {} };
  const answers = [{ ok: true, value: page }, { ok: true, value: replay }, { ok: false, code: 'replay-expired' }];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push({ body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('Authorization'), cache: init.cache });
    const answer = answers.shift()!;
    return new Response(JSON.stringify(answer), { status: answer.ok ? 200 : 409 });
  });
  const gateway = createLiveGateway();
  await expect(gateway.friends!('requests', { targetId: LISTING })).resolves.toEqual(page);
  await expect(gateway.sparReplay!(LISTING)).resolves.toEqual(replay);
  await expect(gateway.sparReplay!(LISTING)).rejects.toMatchObject({ code: 'replay-expired' });
  expect(tables).toEqual([]);
  expect(sent).toEqual([
    { kind: 'read-friends', pane: 'requests', targetId: LISTING },
    { kind: 'read-spar-replay', sparId: LISTING }, { kind: 'read-spar-replay', sparId: LISTING },
  ].map(body => ({ body, authorization: 'Bearer first', cache: 'no-store' })));
});

test('discards a social read when the active account changes before it resolves', async () => {
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  api({ user: { id: 'first' }, access_token: 'first', expires_at } as Session);
  vi.stubGlobal('fetch', async () => {
    vi.mocked(holder.client!.auth.getSession).mockResolvedValue({ data: { session: { user: { id: 'second' }, access_token: 'second', expires_at } as Session }, error: null });
    return new Response(JSON.stringify({ ok: true, value: { rows: [], nextCursor: null } }));
  });
  await expect(createLiveGateway().friends!('notifications')).rejects.toMatchObject({ code: 'unauthenticated' });
});

test('keeps a whole upgrade of 1 to 3 in a market offer and drops another upgrade (forge)', async () => {
  for (const upgrade of [1, 2, 3, 7, 0, -1, 1.5, '2', null, undefined]) {
    const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false },
      global: { fetch: async () => new Response(JSON.stringify([{ ...offer, item: { ...offer.item, upgrade } }])) } });
    vi.spyOn(client.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null });
    holder.client = client;
    const item = (await createLiveGateway().market()).rows[0].item;
    if (typeof upgrade === 'number' && [1, 2, 3].includes(upgrade)) expect(item.upgrade).toBe(upgrade);
    else expect(Object.hasOwn(item, 'upgrade')).toBe(false);
  }
});

test('sends claim-daily-reward to the authenticated command endpoint and keeps its value and daily-limit', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const value = { day: 7, gold: 0, renown: 2, salvage: 0, salvageSoldFor: 4, nextDayAtMs: Date.UTC(2026, 10, 17) };
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value } }, { status: 409, body: { ok: false, code: 'daily-limit' } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)), authorization: new Headers(init.headers).get('Authorization') });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const command = { kind: 'claim-daily-reward' as const, operationId: 'd43f7844-52e0-4302-b8e4-740035047765' };
  const gateway = createLiveGateway();
  expect(await gateway.command(command)).toEqual({ ok: true, receiptId: 'r1', value });
  expect(await gateway.command(command)).toEqual({ ok: false, code: 'daily-limit' });
  expect(sent).toEqual(Array(2).fill({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body: command, authorization: 'Bearer first' }));
});

// The daily action cap (2.0, SQL34 A1): over the account's 1,000 receipted commands of the game day, any receipted command answers 409
// `action-limit`, and the gateway hands that refusal to the panel that sent it (not a generic unavailable).
test('keeps a 409 action-limit as that refusal for any receipted command (action cap)', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ ok: false, code: 'action-limit' }), { status: 409 }));
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const gateway = createLiveGateway();
  const commands = [{ kind: 'buy-shop' as const, operationId, catalogId: 'sword:1:common', catalogVersion: 'v1', quantity: 1 },
    { kind: 'claim-daily-reward' as const, operationId }, { kind: 'wear-title' as const, operationId, titleId: null },
    { kind: 'edit-day-schedule' as const, operationId, expectedVersion: 1, day: { morning: { kind: 'rest' as const }, afternoon: { kind: 'rest' as const }, evening: { kind: 'arena' as const } } }];
  for (const command of commands) expect(await gateway.command(command), command.kind).toEqual({ ok: false, code: 'action-limit' });
});
const offer = { id: LISTING, seller_gladiator_id: SELLER, seller_name: 'Aster', price: 95, listed_at_ms: 1_791_591_300_000, expires_at_ms: 1_792_196_100_000,
  item: { catalogId: 'iron-helmet:5:uncommon', catalogVersion: 'v1', tier: 5, rarity: 'uncommon', quantity: 1,
    stats: { damage: 0, armor: 5.18, weight: 4, intervalMs: 0, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } } },
  seller_class_id: 'berserker', seller_league: 'gold', seller_level: 23 };
/** A browser client over a fake Data API that answers only the public offers; `session` is what getSession reports. */
function api(session: Session | null) {
  const tables: string[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const table = new URL(String(input)).pathname.split('/').at(-1)!;
    tables.push(table);
    return table === 'market_offer_reads' ? new Response(JSON.stringify([offer]), { headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify({ code: '42501', message: 'permission denied' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  } } });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue(session ? { data: { session }, error: null } : { data: { session: null }, error: null });
  holder.client = client;
  return tables;
}

test('reads offers without a session', async () => {
  const tables = api(null);
  const sent = vi.fn();
  vi.stubGlobal('fetch', sent);
  const gateway = createLiveGateway();
  const listing = { listingId: LISTING, seller: { gladiatorId: SELLER, name: 'Aster' }, item: offer.item, price: 95, listedAtMs: offer.listed_at_ms, expiresAtMs: offer.expires_at_ms,
    sellerClassId: 'berserker', sellerLeague: 'gold', sellerLevel: 23 };
  expect(await gateway.market()).toEqual({ rows: [listing], nextCursor: null });
  expect(await gateway.market(undefined, SELLER)).toEqual({ rows: [listing], nextCursor: null });
  // Only the public view over the offers (M37: with each seller's class, league and level), and no command was sent.
  expect(tables).toEqual(['market_offer_reads', 'market_offer_reads']);
  expect(sent).not.toHaveBeenCalled();
  // A malformed cursor or seller is refused before any request.
  await expect(gateway.market('bad,filter')).rejects.toMatchObject({ code: 'unavailable' });
  await expect(gateway.market(undefined, 'not-a-gladiator')).rejects.toMatchObject({ code: 'unavailable' });
  expect(tables).toHaveLength(2);
});

test('sends the listing commands to the authenticated command endpoint and keeps their business codes', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value: { listingId: LISTING, expiresAtMs: 1 } } },
    { status: 409, body: { ok: false, code: 'expired' } }, { status: 409, body: { ok: false, code: 'sold' } },
    { status: 409, body: { ok: false, code: 'processing', retryAfterMs: 1000 } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const commands = [{ kind: 'create-listing' as const, operationId, itemId: LISTING, price: 95 }, { kind: 'cancel-listing' as const, operationId, listingId: LISTING },
    { kind: 'buy-listing' as const, operationId, listingId: LISTING }, { kind: 'buy-listing' as const, operationId, listingId: LISTING }];
  const gateway = createLiveGateway();
  const results = [];
  for (const command of commands) results.push(await gateway.command(command));
  expect(results).toEqual([{ ok: true, receiptId: 'r1', value: { listingId: LISTING, expiresAtMs: 1 } }, { ok: false, code: 'expired' }, { ok: false, code: 'sold' },
    { ok: false, code: 'processing', retryAfterMs: 1000 }]);
  expect(sent).toEqual(commands.map(body => ({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body })));
});

// Launch feedback (2026-10-25): the schedule panel saves the whole day in one command; the single-part command stays allowed (probes, the bench seed).
test('sends the whole-day schedule command and the single-part one to the authenticated command endpoint', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const day = { version: 2, receivedAtMs: 1_791_591_300_000, parts: { morning: { effectiveSlotIndex: 5, effectiveAtMs: 24_000_000 }, afternoon: null, evening: null } };
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value: day } }, { status: 409, body: { ok: false, code: 'conflict' } },
    { status: 200, body: { ok: true, receiptId: 'r2', value: { version: 3, receivedAtMs: 1, effectiveSlotIndex: 5, effectiveAtMs: 2 } } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const schedule = { morning: { kind: 'rest' as const }, afternoon: { kind: 'training' as const }, evening: { kind: 'arena' as const } };
  const commands = [{ kind: 'edit-day-schedule' as const, operationId, expectedVersion: 1, day: schedule }, { kind: 'edit-day-schedule' as const, operationId, expectedVersion: 1, day: schedule },
    { kind: 'edit-schedule' as const, operationId, expectedVersion: 1, phase: 'evening' as const, choice: { kind: 'arena' as const } }];
  const gateway = createLiveGateway();
  const results = [];
  for (const command of commands) results.push(await gateway.command(command));
  expect(results).toEqual([{ ok: true, receiptId: 'r1', value: day }, { ok: false, code: 'conflict' },
    { ok: true, receiptId: 'r2', value: { version: 3, receivedAtMs: 1, effectiveSlotIndex: 5, effectiveAtMs: 2 } }]);
  expect(sent).toEqual(commands.map(body => ({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body })));
});

// Change look (2026-10-28): the look change goes to the authenticated command endpoint and keeps its business codes.
test('sends the look change to the authenticated command endpoint and keeps its answers', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const appearance = { body: 'female' as const, hair: 'ponytail' as const, skin: 3, hairColor: 5, cloth: 11 };
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value: { appearance, receivedAtMs: 1_791_591_300_000 } } },
    { status: 404, body: { ok: false, code: 'not-found' } }, { status: 409, body: { ok: false, code: 'conflict' } },
    { status: 400, body: { ok: false, code: 'invalid' } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const command = { kind: 'change-appearance' as const, operationId, appearance };
  const gateway = createLiveGateway();
  const results = [];
  for (let i = 0; i < 4; i++) results.push(await gateway.command(command));
  expect(results).toEqual([{ ok: true, receiptId: 'r1', value: { appearance, receivedAtMs: 1_791_591_300_000 } }, { ok: false, code: 'not-found' },
    { ok: false, code: 'conflict' }, { ok: false, code: 'invalid' }]);
  expect(sent).toEqual(Array(4).fill({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body: command }));
});

// Patch 1.7: wearing a title (or none) goes out like any command and answers with its receipt.
test('sends a wear-title command like any command, and answers its receipt or refusal', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: { url: string; body: unknown }[] = [];
  const answers = [{ status: 200, body: { ok: true, receiptId: 'r1', value: { titleId: 'pathfinder', receivedAtMs: 1_791_591_300_000 } } },
    { status: 200, body: { ok: true, receiptId: 'r2', value: { titleId: null, receivedAtMs: 1_791_591_301_000 } } }, { status: 400, body: { ok: false, code: 'invalid' } }];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const commands = [{ kind: 'wear-title' as const, operationId, titleId: 'pathfinder' }, { kind: 'wear-title' as const, operationId, titleId: null },
    { kind: 'wear-title' as const, operationId, titleId: 'pathfinder' }];
  const gateway = createLiveGateway();
  const results = [];
  for (const command of commands) results.push(await gateway.command(command));
  expect(results).toEqual([{ ok: true, receiptId: 'r1', value: { titleId: 'pathfinder', receivedAtMs: 1_791_591_300_000 } },
    { ok: true, receiptId: 'r2', value: { titleId: null, receivedAtMs: 1_791_591_301_000 } }, { ok: false, code: 'invalid' }]);
  expect(sent).toEqual(commands.map(body => ({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body })));
});

// S-01 (2.0): a free change that changes nothing answers today's value with no receipt (none is written). The gateway reports it with an
// empty receipt id, as it reports a read mark, for the three free changes only; any other command's success still needs its receipt.
test('takes a free change answered without a receipt (nothing changed) as a success with an empty receipt id, for the free changes only', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  const appearance = { body: 'female' as const, hair: 'ponytail' as const, skin: 3, hairColor: 5, cloth: 11 };
  const titleValue = { titleId: null, receivedAtMs: 5 };
  const rounds: { command: Parameters<ReturnType<typeof createLiveGateway>['command']>[0]; status: number; body: unknown; expected: unknown }[] = [
    { command: { kind: 'wear-title', operationId, titleId: null }, status: 200, body: { ok: true, value: titleValue }, expected: { ok: true, receiptId: '', value: titleValue } },
    { command: { kind: 'change-appearance', operationId, appearance }, status: 200, body: { ok: true, value: { appearance, receivedAtMs: 5 } },
      expected: { ok: true, receiptId: '', value: { appearance, receivedAtMs: 5 } } },
    { command: { kind: 'set-tournament-opt-in', operationId, enabled: false }, status: 200, body: { ok: true, value: { enabled: false, receivedAtMs: 5 } },
      expected: { ok: true, receiptId: '', value: { enabled: false, receivedAtMs: 5 } } },
    // 2.0.3 Potions place: the automatic stamina potion switch is a free change too.
    { command: { kind: 'set-auto-stamina-potions', operationId, enabled: true }, status: 200, body: { ok: true, value: { enabled: true, receivedAtMs: 5 } },
      expected: { ok: true, receiptId: '', value: { enabled: true, receivedAtMs: 5 } } },
    // Over the day's 200 changes: the refusal as sent.
    { command: { kind: 'change-appearance', operationId, appearance }, status: 409, body: { ok: false, code: 'daily-limit' }, expected: { ok: false, code: 'daily-limit' } },
    // Never taken: the same body for another command, a free change with no value or a null one, and a success body on an error status.
    { command: { kind: 'buy-shop', operationId, catalogId: 'iron-helmet:5:uncommon', catalogVersion: 'v1', quantity: 1 }, status: 200, body: { ok: true, value: titleValue },
      expected: { ok: false, code: 'unavailable' } },
    { command: { kind: 'wear-title', operationId, titleId: null }, status: 200, body: { ok: true }, expected: { ok: false, code: 'unavailable' } },
    { command: { kind: 'wear-title', operationId, titleId: null }, status: 200, body: { ok: true, value: null }, expected: { ok: false, code: 'unavailable' } },
    { command: { kind: 'set-tournament-opt-in', operationId, enabled: true }, status: 500, body: { ok: true, value: { enabled: true, receivedAtMs: 5 } },
      expected: { ok: false, code: 'unavailable' } },
  ];
  const answers = rounds.map(({ status, body }) => ({ status, body }));
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)) });
    const { status, body } = answers.shift()!;
    return new Response(JSON.stringify(body), { status });
  });
  const gateway = createLiveGateway();
  const results = [];
  for (const { command } of rounds) results.push(await gateway.command(command));
  expect(results).toEqual(rounds.map(round => round.expected));
  expect(sent).toEqual(rounds.map(({ command }) => ({ url: expect.stringMatching(/\/functions\/v1\/game-command$/), body: command })));
});

// Task 21.3: seasons are public reads too.
const SEASON_MS = 2_419_200_000;
const seasonRows = [{ season_index: 1, starts_at_ms: SEASON_MS, ends_at_ms: 2 * SEASON_MS, closed_at_ms: null },
  { season_index: 0, starts_at_ms: 0, ends_at_ms: SEASON_MS, closed_at_ms: SEASON_MS + 4_000 }];
const archived = { gladiator_id: SELLER, name: 'Aster', rating: 1074, human_wins: 8, human_losses: 5, rank: 4, promoted: false, inactive: false, reward_eligible: true, award_place: 3 };
const open = { gladiator_id: SELLER, name: 'Aster', rating: 1015, human_wins: 2, human_losses: 1, rank: 9, promoted: false, reward_eligible: false };
/** A browser client over a fake Data API that answers the public season objects, filtering seasons by an `eq` season index. */
function seasonApi(session: Session | null) {
  const requests: string[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!;
    requests.push(table);
    const named = url.searchParams.get('season_index')?.replace('eq.', '');
    const body = table === 'seasons' ? seasonRows.filter(r => named === undefined || String(r.season_index) === named).slice(0, Number(url.searchParams.get('limit') ?? 50))
      : table === 'season_standings' ? [archived] : table === 'arena_standing_reads' ? [open] : null;
    return body === null ? new Response(JSON.stringify({ code: '42501', message: 'permission denied' }), { status: 401, headers: { 'Content-Type': 'application/json' } })
      : new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  } } });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue(session ? { data: { session }, error: null } : { data: { session: null }, error: null });
  holder.client = client;
  return requests;
}

test.each([['a visitor', null], ['a signed-in reader', { user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session]])(
  'reads seasons, the current season and a finished season for %s, without any command or private table', async (_who, session) => {
    const requests = seasonApi(session);
    const sent = vi.fn();
    vi.stubGlobal('fetch', sent);
    const gateway = createLiveGateway();
    expect(await gateway.seasons()).toEqual([{ seasonId: '1', startsAtMs: SEASON_MS, endsAtMs: 2 * SEASON_MS, closedAtMs: null },
      { seasonId: '0', startsAtMs: 0, endsAtMs: SEASON_MS, closedAtMs: SEASON_MS + 4_000 }]);
    // No season named: the latest one, which is open and reads the live view.
    expect(await gateway.standings('bronze')).toMatchObject({ league: 'bronze', seasonId: '1', archived: false,
      rows: [{ rank: 9, gladiatorId: SELLER, rewardEligible: false, awardPlace: null }] });
    // A finished season, named: the frozen archive, with its award place.
    expect(await gateway.standings('bronze', undefined, '0')).toEqual({ league: 'bronze', seasonId: '0', archived: true, nextCursor: null,
      rows: [{ rank: 4, gladiatorId: SELLER, name: 'Aster', rating: 1074, humanWins: 8, humanLosses: 5, promoted: false, inactive: false, rewardEligible: true, awardPlace: 3 }] });
    // An unknown or malformed season is unavailable; the unknown one costs a lookup, the malformed one nothing.
    await expect(gateway.standings('bronze', undefined, '7')).rejects.toMatchObject({ code: 'unavailable' });
    expect(requests).toEqual(['seasons', 'seasons', 'arena_standing_reads', 'seasons', 'season_standings', 'seasons']);
    await expect(gateway.standings('bronze', undefined, 'fixture-season-1')).rejects.toMatchObject({ code: 'unavailable' });
    expect(requests).toHaveLength(6);
    // Task 21.4: one gladiator's row of the current season, from the same public view (its rank is the view's).
    expect(await gateway.standingOf('bronze', SELLER)).toEqual({ rank: 9, gladiatorId: SELLER, name: 'Aster', rating: 1015, humanWins: 2, humanLosses: 1,
      promoted: false, inactive: false, rewardEligible: false, awardPlace: null });
    expect(requests.slice(6)).toEqual(['seasons', 'arena_standing_reads']);
    await expect(gateway.standingOf('bronze', 'not-a-gladiator')).rejects.toMatchObject({ code: 'unavailable' });
    expect(requests).toHaveLength(8);
    expect(sent).not.toHaveBeenCalled();
  });

// Task 23.9: the owner's activity signal (Task 23.8's `presence` command), answered with no receipt.
test('sends each presence with a fresh operation id, takes an answer without a receipt, and never throws', async () => {
  // Without a configured backend, a visitor, or a session that has expired: refused locally, nothing sent.
  const sent: { url: string; body: Record<string, unknown>; auth: string | null }[] = [];
  const answers: (() => Response)[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url: String(url), body: JSON.parse(String(init.body)), auth: new Headers(init.headers).get('Authorization') });
    return answers.shift()!();
  });
  expect(await createLiveGateway().sendPresence()).toEqual({ ok: false, code: 'unavailable' });
  api(null);
  expect(await createLiveGateway().sendPresence()).toEqual({ ok: false, code: 'unauthenticated' });
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) - 1 } as Session);
  expect(await createLiveGateway().sendPresence()).toEqual({ ok: false, code: 'unauthenticated' });
  expect(sent).toEqual([]);

  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const gateway = createLiveGateway();
  const json = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), { status });
  answers.push(json({ ok: true }), json({ ok: true }), json({ ok: false, code: 'rate-limited', retryAfterMs: 1000 }, 429),
    json({ ok: true }, 500), json({ ok: false, code: 'not-a-code' }, 409), () => { throw new TypeError('network'); }, () => new Response('not json'));
  const results = [];
  for (let i = 0; i < 7; i++) results.push(await gateway.sendPresence());
  expect(results).toEqual([{ ok: true }, { ok: true }, { ok: false, code: 'rate-limited', retryAfterMs: 1000 },
    { ok: false, code: 'unavailable' }, { ok: false, code: 'unavailable' }, { ok: false, code: 'unavailable' }, { ok: false, code: 'unavailable' }]);
  // The authenticated command endpoint, with only the kind and a new operation id each time (never reused, even after a failure).
  expect(sent).toHaveLength(7);
  for (const request of sent) {
    expect(request.url).toMatch(/\/functions\/v1\/game-command$/);
    expect(request.auth).toBe('Bearer first');
    expect(Object.keys(request.body).sort()).toEqual(['kind', 'operationId']);
    expect(request.body.kind).toBe('presence');
    expect(request.body.operationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
  expect(new Set(sent.map(request => request.body.operationId)).size).toBe(7);
  // A presence is not a receipted command: `command()` still refuses it locally, and an ordinary command still needs its receipt.
  expect(await gateway.command({ kind: 'presence', operationId: 'd43f7844-52e0-4302-b8e4-740035047765' })).toEqual({ ok: false, code: 'unavailable' });
  answers.push(json({ ok: true }));
  expect(await gateway.command({ kind: 'set-tournament-opt-in', operationId: 'd43f7844-52e0-4302-b8e4-740035047765', enabled: true }))
    .toEqual({ ok: false, code: 'unavailable' });
  expect(sent).toHaveLength(8);
});

// 2.0.9 (SQL76): the invitations mark writes no receipt (as the notifications mark); escalate-feedback is a receipted command.
test('see-invitations is accepted without a receipt', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';
  let answer: unknown;
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(answer), { status: 200 }));
  const gateway = createLiveGateway();
  const command = { kind: 'see-invitations' as const, operationId, upToMs: 900 };
  for (const seenMs of [0, 900]) {
    answer = { ok: true, value: { seenMs } };
    expect(await gateway.command(command)).toEqual({ ok: true, receiptId: '', value: { seenMs } });
  }
  for (const value of [{ seenMs: -1 }, { seenMs: 1.5 }, { seenMs: '900' }, {}, null]) {
    answer = { ok: true, value };
    expect(await gateway.command(command), JSON.stringify(value)).toEqual({ ok: false, code: 'unavailable' });
  }
});

test('escalate-feedback goes through the command allow-list', async () => {
  api({ user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session);
  const sent: unknown[] = [];
  const value = { feedbackId: 7, followUp: 1, left: 2 };
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(sent.length === 1 ? { ok: true, receiptId: 'r1', value } : { ok: true, value }), { status: 200 });
  });
  const gateway = createLiveGateway();
  const command = { kind: 'escalate-feedback' as const, operationId: 'd43f7844-52e0-4302-b8e4-740035047765', feedbackId: 7, text: 'It still shows it.' };
  expect(await gateway.command(command)).toEqual({ ok: true, receiptId: 'r1', value });
  // It keeps a receipt: a success without one is not taken.
  expect(await gateway.command(command)).toEqual({ ok: false, code: 'unavailable' });
  expect(sent).toEqual([command, command]);
});

// 2.0.9: the Marketplace history is the seller's own, so it needs a session.
test('the marketplace history is a signed-in read, and the fixture preview serves samples', async () => {
  const tables = api(null);
  await expect(createLiveGateway().marketHistory!()).rejects.toMatchObject({ code: 'unauthenticated' });
  expect(tables).toEqual([]);
  const rows = await createFixtureGateway().marketHistory!();
  expect(rows.map(row => row.status).sort()).toEqual(['cancelled', 'expired', 'sold']);
  expect(rows).toEqual([...rows].sort((a, b) => b.closedAtMs - a.closedAtMs));
  for (const row of rows) expect(row.received).toBe(row.status === 'sold' ? sellerReceives(row.price) : null);
  const last = rows[0];
  expect(await createFixtureGateway().marketHistory!({ closedAtMs: last.closedAtMs, listingId: last.listingId })).toEqual(rows.slice(1));
});
