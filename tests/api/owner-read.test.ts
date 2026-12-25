import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { itemFixture, ownerFixture, worldFixture } from '../fixtures/domain';
import { readLooks, readOwner, readWorld } from '../../src/lib/api/reads';
import { activityCosts, partVerdicts } from '../../src/features/schedule/rest-stamina';
import { titleNotices } from '../../src/features/titles/title-notices';
import { RULES_V2 } from '@domain/rules-v2';
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
afterEach(() => { holder.client = null; vi.restoreAllMocks(); });

// Patch 1.7 (spec "Client"; Review Focus 1): the three owner keys and a world actor's worn title read defensively. A missing key (an older
// server), junk, or an id this client does not know shows no title and never throws.
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function api(answer: (table: string, query: URLSearchParams) => Response) {
  const requests: { table: string; query: URLSearchParams }[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    const url = new URL(String(input)), table = url.pathname.split('/').at(-1)!;
    requests.push({ table, query: url.searchParams });
    return answer(table, url.searchParams);
  } } });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null });
  holder.client = client;
  return { client, requests };
}
const ownerRow = (over: Record<string, unknown> = {}) => json({ state: { ...ownerFixture, ...over } });

test('reads autoStaminaPotions as sent, and an older or malformed read as off (Potions place, 2.0.3)', async () => {
  expect((await readOwner(api(() => ownerRow({ autoStaminaPotions: true })).client)).autoStaminaPotions).toBe(true);
  for (const autoStaminaPotions of [false, undefined, null, 'true', 1, {}]) {
    expect((await readOwner(api(() => ownerRow({ autoStaminaPotions })).client)).autoStaminaPotions, String(autoStaminaPotions)).toBe(false);
  }
});

test('reads staminaPotions when well formed and leaves it out otherwise (potions)', async () => {
  const state = { drunkToday: 1, nextGameDayAtMs: 14_400_000 };
  for (const staminaPotions of [state, { ...state, drunkToday: 0 }, { ...state, drunkToday: 2 }, { ...state, nextGameDayAtMs: 0 }]) {
    expect((await readOwner(api(() => ownerRow({ staminaPotions })).client)).staminaPotions).toEqual(staminaPotions);
  }
  for (const staminaPotions of [undefined, null, [], {}, { ...state, drunkToday: -1 }, { ...state, drunkToday: 3 },
    { ...state, drunkToday: 1.5 }, { ...state, drunkToday: '1' }, { ...state, nextGameDayAtMs: 1 },
    { ...state, nextGameDayAtMs: -14_400_000 }, { ...state, nextGameDayAtMs: 14_400_000.5 },
    { ...state, nextGameDayAtMs: '14400000' }, { ...state, nextGameDayAtMs: 2 ** 53 }, { ...state, nextGameDayAtMs: Infinity }]) {
    const owner = await readOwner(api(() => ownerRow({ staminaPotions })).client);
    expect(Object.hasOwn(owner, 'staminaPotions'), JSON.stringify(staminaPotions)).toBe(false);
  }
  expect(Object.hasOwn(await readOwner(api(() => ownerRow()).client), 'staminaPotions')).toBe(false);
});

test('reads healthPotionsSetAside as a whole number from 0, and 0 for an older or malformed read (health potion)', async () => {
  for (const healthPotionsSetAside of [0, 1, 3, 30]) {
    expect((await readOwner(api(() => ownerRow({ healthPotionsSetAside })).client)).healthPotionsSetAside).toBe(healthPotionsSetAside);
  }
  for (const healthPotionsSetAside of [undefined, null, -1, 1.5, '2', [], {}, true, 2 ** 53, Infinity, NaN]) {
    expect((await readOwner(api(() => ownerRow({ healthPotionsSetAside })).client)).healthPotionsSetAside, String(healthPotionsSetAside)).toBe(0);
  }
  expect((await readOwner(api(() => ownerRow()).client)).healthPotionsSetAside).toBe(0);
});

// 2.0 balance Task 15: the free attribute reset's state, read defensively. An unknown or malformed status is none (the panel shows Respec as
// before), an older server's read (no key) too; the used time is a whole number of ms with 'used' only, else null.
test('reads attributeReset as one of its three states or null, and its used time only when used (free reset)', async () => {
  const usedAtMs = Date.UTC(2026, 9, 10, 12);
  for (const attributeReset of ['available', 'pending'] as const) {
    expect(await readOwner(api(() => ownerRow({ attributeReset, attributeResetUsedAtMs: null })).client))
      .toMatchObject({ attributeReset, attributeResetUsedAtMs: null });
    expect((await readOwner(api(() => ownerRow({ attributeReset, attributeResetUsedAtMs: usedAtMs })).client)).attributeResetUsedAtMs).toBeNull();
  }
  expect(await readOwner(api(() => ownerRow({ attributeReset: 'used', attributeResetUsedAtMs: usedAtMs })).client))
    .toMatchObject({ attributeReset: 'used', attributeResetUsedAtMs: usedAtMs });
  for (const attributeResetUsedAtMs of [null, undefined, -1, 1.5, '1', 2 ** 53, Infinity]) {
    expect(await readOwner(api(() => ownerRow({ attributeReset: 'used', attributeResetUsedAtMs })).client), String(attributeResetUsedAtMs))
      .toMatchObject({ attributeReset: 'used', attributeResetUsedAtMs: null });
  }
  for (const attributeReset of [undefined, null, 'spent', 'AVAILABLE', 1, true, {}, []]) {
    expect(await readOwner(api(() => ownerRow({ attributeReset, attributeResetUsedAtMs: usedAtMs })).client), JSON.stringify(attributeReset))
      .toMatchObject({ attributeReset: null, attributeResetUsedAtMs: null });
  }
  expect(await readOwner(api(() => ownerRow()).client)).toMatchObject({ attributeReset: null, attributeResetUsedAtMs: null });
});

test('reads dailyReward when well formed, and leaves it out when absent or malformed (daily reward)', async () => {
  const nextDayAtMs = Date.UTC(2026, 10, 17);
  const state = { day: 3, missed: false, nextDayAtMs, claimed: null };
  const value = { day: 3, gold: 15, renown: 0, salvage: 0, salvageSoldFor: 0, nextDayAtMs };
  for (const dailyReward of [state, { ...state, claimed: value }, { ...state, day: 7, claimed: { ...value, day: 7, gold: 0, renown: 2, salvageSoldFor: 4 } }])
    expect((await readOwner(api(() => ownerRow({ dailyReward })).client)).dailyReward).toEqual(dailyReward);
  const malformed = [undefined, null, [], {}, { ...state, day: 0 }, { ...state, day: 8 }, { ...state, day: 1.5 },
    { ...state, missed: 0 }, { ...state, nextDayAtMs: nextDayAtMs + 1 }, { ...state, nextDayAtMs: -86_400_000 },
    { ...state, nextDayAtMs: 2 ** 53 }, { ...state, claimed: undefined }, { ...state, claimed: {} },
    { ...state, claimed: { ...value, day: 2 } }, { ...state, claimed: { ...value, gold: -1 } },
    { ...state, claimed: { ...value, salvage: 0.5 } }, { ...state, claimed: { ...value, renown: '2' } },
    { ...state, claimed: { ...value, salvageSoldFor: 2 ** 53 } }, { ...state, claimed: { ...value, nextDayAtMs: -1 } }];
  for (const dailyReward of malformed) {
    const owner = await readOwner(api(() => ownerRow({ dailyReward })).client);
    expect(Object.hasOwn(owner, 'dailyReward'), JSON.stringify(dailyReward)).toBe(false);
  }
  expect(Object.hasOwn(await readOwner(api(() => ownerRow()).client), 'dailyReward')).toBe(false);
});

// Patch 2.0.2 (M50): a Day 7 claim's receipt adds staminaPotions, healthPotions and potionsSoldFor. A receipt from before M50 has none of
// them and still reads (the gift button stays); when present, each is a whole number from 0, else the read is malformed.
test('old_day_7_receipt_still_reads: a claim without the potion keys keeps the gift button, and present keys must be counts (daily reward)', async () => {
  const nextDayAtMs = Date.UTC(2026, 10, 17);
  const old = { day: 7, gold: 0, renown: 2, salvage: 1, salvageSoldFor: 0, nextDayAtMs };
  const chest = { ...old, renown: 10, salvage: 3, staminaPotions: 2, healthPotions: 1, potionsSoldFor: 0 };
  const sold = { ...chest, salvage: 0, salvageSoldFor: 12, staminaPotions: 0, healthPotions: 0, potionsSoldFor: 22 };
  const days1to6 = { day: 3, gold: 17, renown: 0, salvage: 0, salvageSoldFor: 0, staminaPotions: 0, healthPotions: 0, potionsSoldFor: 0, nextDayAtMs };
  for (const claimed of [old, chest, sold, days1to6, { ...chest, healthPotions: undefined }]) {
    const dailyReward = { day: claimed.day, missed: false, nextDayAtMs, claimed };
    expect((await readOwner(api(() => ownerRow({ dailyReward })).client)).dailyReward, JSON.stringify(claimed)).toEqual(dailyReward);
  }
  for (const claimed of [{ ...chest, potionsSoldFor: -6 }, { ...chest, staminaPotions: 1.5 }, { ...chest, healthPotions: '1' },
    { ...chest, potionsSoldFor: 2 ** 53 }, { ...chest, staminaPotions: null }, { ...chest, healthPotions: -1 }]) {
    const owner = await readOwner(api(() => ownerRow({ dailyReward: { day: 7, missed: false, nextDayAtMs, claimed } })).client);
    expect(Object.hasOwn(owner, 'dailyReward'), JSON.stringify(claimed)).toBe(false);
  }
});
const { wornTitle: _w, titles: _t, titleProgress: _p, ...OLDER } = ownerFixture;
const TIRO = { id: 'tiro', earnedAtMs: 5, activityId: null, source: 'history', detail: null };

const AFTERNOON_SLOT = 373_249, SLOT_MS = 4_800_000;
const paidOwnerRow = (slot = AFTERNOON_SLOT, over: Record<string, unknown> = {}) => ownerRow({ processedSlotIndex: slot,
  currentActivity: { ...ownerFixture.currentActivity!, startsAtMs: slot * SLOT_MS, endsAtMs: (slot + 1) * SLOT_MS }, ...over });

test.each([['training', 1], ['rest', 0]] as const)('counts a settled morning resolved as %s from the owner activities', async (resolvedKind, expected) => {
  const morning = { slot_index: AFTERNOON_SLOT - 1, resolved_kind: resolvedKind, requested: { kind: 'training' } };
  const { client, requests } = api((table, query) => table === 'owner_state' ? paidOwnerRow()
    : json([morning].filter(row => query.get('resolved_kind') === `eq.${row.resolved_kind}`).map(row => ({ slot_index: row.slot_index }))));
  const state = await readOwner(client);
  expect(state.settledTrainings).toEqual({ beforeSlotIndex: AFTERNOON_SLOT, count: expected });
  const read = requests.find(request => request.table === 'activities')!;
  expect(read.query.get('select')).toBe('slot_index');
  expect(read.query.get('gladiator_id')).toBe(`eq.${ownerFixture.gladiatorId}`);
  expect(read.query.get('status')).toBe('eq.completed');
  expect(read.query.get('resolved_kind')).toBe('eq.training');
  expect(read.query.getAll('slot_index')).toEqual([`gte.${AFTERNOON_SLOT - 1}`, `lt.${AFTERNOON_SLOT}`]);
  expect(read.query.get('limit')).toBe('3');
  const day = { morning: { kind: 'training' }, afternoon: { kind: 'training' }, evening: { kind: 'training' } } as const;
  const verdict = partVerdicts({ nowMs: AFTERNOON_SLOT * SLOT_MS, owner: state, day, costs: activityCosts(state, RULES_V2), rules: RULES_V2 }).evening;
  expect(verdict).toEqual(expected === 1 ? { kind: 'limit' } : { kind: 'runs', after: 84 });
});

test.each([
  [null, 503], [null, 200], [{}, 200], [[{}], 200],
  [[{ slot_index: AFTERNOON_SLOT - 3 }], 200], [[{ slot_index: AFTERNOON_SLOT }], 200],
  [[{ slot_index: AFTERNOON_SLOT - 1 }, { slot_index: AFTERNOON_SLOT - 1 }], 200],
] as const)('keeps the owner readable and history unknown for an unavailable or malformed activities response (%j, %i)', async (rows, status) => {
  const { client, requests } = api(table => table === 'owner_state' ? paidOwnerRow(AFTERNOON_SLOT, { settledTrainings: { beforeSlotIndex: AFTERNOON_SLOT, count: 1 } })
    : json(rows, status));
  const state = await readOwner(client);
  expect(state.name).toBe(ownerFixture.name);
  expect(state.settledTrainings).toBeUndefined();
  expect(requests.filter(request => request.table === 'activities')).toHaveLength(1);
});

test('bounds the evening history read to the two earlier slots of its game day', async () => {
  const evening = AFTERNOON_SLOT + 1;
  const { client, requests } = api(table => table === 'owner_state' ? paidOwnerRow(evening)
    : json([{ slot_index: evening - 2 }, { slot_index: evening - 1 }]));
  expect((await readOwner(client)).settledTrainings).toEqual({ beforeSlotIndex: evening, count: 2 });
  const query = requests.find(request => request.table === 'activities')!.query;
  expect(query.getAll('slot_index')).toEqual([`gte.${evening - 2}`, `lt.${evening}`]);
});

test.each([
  { processedSlotIndex: AFTERNOON_SLOT - 1 },
  { currentActivity: null },
  { processedSlotIndex: AFTERNOON_SLOT - 3 },
])('needs no earlier-history query for a new morning or an unmatched current activity (%j)', async over => {
  const { client, requests } = api(() => paidOwnerRow(AFTERNOON_SLOT, over));
  expect((await readOwner(client)).settledTrainings).toBeUndefined();
  expect(requests.map(request => request.table)).toEqual(['owner_state']);
});

test('reads an owner state without the three title keys (an older server) as no titles, no worn title and no progress', async () => {
  const { client } = api(() => json({ state: OLDER }));
  const owner = await readOwner(client);
  expect([owner.titles, owner.wornTitle, owner.titleProgress]).toEqual([[], null, {}]);
  expect(owner.name).toBe(ownerFixture.name);
});

test('keeps the well-formed titles and drops a malformed row or an id this client does not know', async () => {
  const season = { id: 'champion', earnedAtMs: 9, activityId: null, source: 'season', detail: { seasonIndex: 0, league: 'silver', place: 1 } };
  const { client } = api(() => ownerRow({ titles: [TIRO, { id: 7 }, 'tiro', null, { ...TIRO, id: 'outfitter' }, { ...TIRO, source: 'gift' }, { ...TIRO, earnedAtMs: -1 }, season,
    { ...TIRO, id: 'lion', detail: { seasonIndex: 'x' } }], wornTitle: 'tiro' }));
  const owner = await readOwner(client);
  expect(owner.titles.map(t => t.id)).toEqual(['tiro', 'champion', 'lion']);
  expect(owner.titles[1].detail).toEqual({ seasonIndex: 0, league: 'silver', place: 1 });
  // A malformed detail reads as none; the row itself is kept.
  expect(owner.titles[2].detail).toBeNull();
  expect(owner.wornTitle).toBe('tiro');
  // Not an array: none.
  expect((await readOwner(api(() => ownerRow({ titles: 'tiro' })).client)).titles).toEqual([]);
});

// Final fix wave (Patch 1.9): an owner read without `buyBack` (an older server, before M34) keeps it undefined, so Buy back stays hidden; a
// present but malformed list is none to buy back, and a malformed sale is dropped.
test('reads an owner state without buyBack (an older server) as no Buy back, and a malformed list as an empty one', async () => {
  const { buyBack: _b, ...withoutBuyBack } = ownerFixture;
  const older = await readOwner(api(() => json({ state: withoutBuyBack })).client);
  expect(older.buyBack).toBeUndefined();
  expect('buyBack' in older).toBe(false);
  expect(older.name).toBe(ownerFixture.name);
  for (const junk of [null, 'sales', 5, {}]) expect((await readOwner(api(() => ownerRow({ buyBack: junk })).client)).buyBack, String(junk)).toEqual([]);
  const sale = { saleId: 7, item: itemFixture(CATALOG_V1.items['sword:5:rare']), price: 39, soldAtMs: 5, expiresAtMs: 14_400_000 };
  expect((await readOwner(api(() => ownerRow({ buyBack: [sale, { ...sale, saleId: 0 }, { ...sale, price: -1 }, 'x'] })).client)).buyBack).toEqual([sale]);
});

// Patch 1.7.1: a title the Game Master gave carries source `award`; the client keeps it (the server counts it in newNotifications).
test('keeps a hand-given title (source award)', async () => {
  const given = { id: 'game-master', earnedAtMs: 9, activityId: null, source: 'award', detail: null };
  const owner = await readOwner(api(() => ownerRow({ titles: [TIRO, given], wornTitle: 'game-master' })).client);
  expect(owner.titles.map(t => [t.id, t.source])).toEqual([['tiro', 'history'], ['game-master', 'award']]);
  expect(owner.wornTitle).toBe('game-master');
});

test('keeps the Pioneer release holding and renders the ordinary title notice with the approved rule', async () => {
  const pioneer = { id: 'pioneer', earnedAtMs: 1_796_000_000_000, activityId: null, source: 'release', detail: null };
  const owner = await readOwner(api(() => ownerRow({ titles: [TIRO, pioneer], wornTitle: 'tiro' })).client);
  expect(owner.titles).toEqual([TIRO, pioneer]);
  expect(owner.wornTitle).toBe('tiro');
  expect(titleNotices(owner.titles).find(notice => notice.key === 'release:1796000000000')).toMatchObject({
    heading: 'New title: Pioneer', rows: [{ id: 'pioneer', name: 'Pioneer', detail: 'Created a gladiator before Cloudiator 2.0.' }],
  });
});

test('reads an unheld or unknown worn title as null', async () => {
  for (const [wornTitle, titles] of [['den-breaker', [TIRO]], ['outfitter', [TIRO]], [42, [TIRO]], ['lion', [TIRO]], ['tiro', []], [undefined, [TIRO]]] as const) {
    expect((await readOwner(api(() => ownerRow({ wornTitle, titles })).client)).wornTitle, String(wornTitle)).toBeNull();
  }
});

test('keeps only the whole-number progress from 0', async () => {
  const { client } = api(() => ownerRow({ titleProgress: { 'arena-wins': 18, 'dungeon-clears': 1,
    'wolf-den-clears': 1, trainings: 46.5, 'gold-earned': -1, 'days-in-camp': '21', 'items-owned': 0, x: null } }));
  expect((await readOwner(client)).titleProgress).toEqual({ 'arena-wins': 18, 'dungeon-clears': 1, 'wolf-den-clears': 1, 'items-owned': 0 });
  expect((await readOwner(api(() => ownerRow({ titleProgress: [1, 2] })).client)).titleProgress).toEqual({});
});

test('a world actor keeps a title this client knows, and reads an unknown, junk or missing one as null', async () => {
  const actor = (id: string, extra: Record<string, unknown>) => ({ gladiator_id: id, actor: { ...worldFixture.actors[0], gladiatorId: id, ...extra } });
  const rows = [actor('a1', { title: 'lion' }), actor('a2', { title: 'outfitter' }), actor('a3', { title: 42 }),
    actor('a4', {}), actor('a5', { title: null }), actor('a6', { title: 'den-breaker' })];
  const { client } = api(table => (table === 'world_revision'
    ? json({ revision: 'r1', server_now_ms: 1, slot_index: 0, published_slot_index: null, latest_patch: null })
    : json(rows)));
  const world = await readWorld(client);
  expect(world.actors.map(a => a.title)).toEqual(['lion', null, null, null, null, 'den-breaker']);
});

test('the looks read carries the worn titles in the same single request', async () => {
  const A = '0d5f8471-d919-428f-9ab7-058c95821757', B = '5b0c3f8e-2d4a-4e61-9a7b-6c5d4e3f2a10', C = '7e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b', D = '1a2b3c4d-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
  const { client, requests } = api(() => json([{ gladiator_id: A, appearance: null, title: 'lion' }, { gladiator_id: B, appearance: null, title: null },
    { gladiator_id: D, appearance: null, title: 'outfitter' }]));
  let titles: Record<string, string | null> = {};
  const looks = await readLooks(client, [A.toUpperCase(), B, C, D, 'junk'], t => { titles = t; });
  expect(requests).toHaveLength(1);
  expect(requests[0].table).toBe('world_actor_reads');
  expect(requests[0].query.get('select')).toBe('gladiator_id,appearance:actor->appearance,title:actor->>title,skin:actor->looks->>skin,looks:actor->looks');
  expect(requests[0].query.get('gladiator_id')).toBe(`in.(${A},${B},${C},${D})`);
  expect([...looks.keys()]).toEqual([A, B, D]);
  expect([...looks.values()]).toEqual(Array(3).fill({ appearance: null, skin: null }));
  // An unknown id reads as no title; a gladiator the projection does not know is absent.
  expect(titles).toEqual({ [A]: 'lion', [B]: null, [D]: null });
  // A consumer that throws never fails the looks.
  expect((await readLooks(client, [A], () => { throw new Error('x'); })).size).toBe(3);
});

test('a failed looks read gives no titles and never throws, on the live and the fixture gateway', async () => {
  const { client } = api(() => json({ message: 'down' }, 500));
  const given: unknown[] = [];
  await expect(readLooks(client, ['0d5f8471-d919-428f-9ab7-058c95821757'], t => given.push(t))).rejects.toBeTruthy();
  expect(given).toEqual([]);
  // The fixture preview answers from its own world: the owner (Aster) wears Founder.
  let titles: unknown = null;
  await createFixtureGateway().looks([ownerFixture.gladiatorId], t => { titles = t; });
  expect(titles).toEqual({ [ownerFixture.gladiatorId]: 'founder' });
});

test('the fixture owner holds Aster’s 8 history titles and the mockup’s progress', async () => {
  const owner = await createFixtureGateway().owner();
  expect(owner.wornTitle).toBe('founder');
  expect(owner.titles.map(t => t.id)).toEqual(['founder', 'wanderer', 'tiro', 'bloodied', 'finalist', 'collector', 'rare-find', 'moneyed']);
  expect(new Set(owner.titles.map(t => t.source))).toEqual(new Set(['history']));
  expect(new Set(owner.titles.map(t => t.earnedAtMs)).size).toBe(1);
  expect(owner.titleProgress).toMatchObject({ 'expeditions-won': 34, 'outpost-won': 13, 'woodland-won': 21, trainings: 46, 'arena-wins': 18, 'arena-best-streak': 3,
    'tournament-finals': 1, 'items-owned': 14, 'tiers-of-one': 2, 'rarities-of-one': 2, 'gold-earned': 1240, 'days-in-camp': 21 });
});

// 2.0.9 (SQL76, R2): the invitations mark. An older server (no key) or a malformed value reads as the notifications mark.
test('invitationsSeenMs is read, or falls back to notificationsSeenMs when missing or malformed', async () => {
  const inbox = { ...ownerFixture.inbox, notificationsSeenMs: 500 };
  for (const invitationsSeenMs of [0, 900]) {
    expect((await readOwner(api(() => ownerRow({ inbox: { ...inbox, invitationsSeenMs } })).client)).inbox.invitationsSeenMs).toBe(invitationsSeenMs);
  }
  for (const invitationsSeenMs of [undefined, -1, 1.5, 'x']) {
    expect((await readOwner(api(() => ownerRow({ inbox: { ...inbox, invitationsSeenMs } })).client)).inbox, String(invitationsSeenMs))
      .toEqual({ ...inbox, invitationsSeenMs: 500 });
  }
});
