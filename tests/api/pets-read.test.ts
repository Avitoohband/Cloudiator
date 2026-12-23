import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { PetWords } from '@domain/pets';
// No browser client by default (no backend configured); a test may install one over a fake Data API.
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import { createPetWords, PET_WORDS_MS, petKey, readPartyTrips, readPetWords, readTripPets, type PetRef } from '../../src/lib/api/pets';
import { demoGladiator, FIXTURE_PETS, withDemoCrowd } from '../../src/game/demo-world';
import { EXPEDITION_FIXTURES, EXPEDITION_GLADIATORS } from '../fixtures/expedition-ids';
afterEach(() => { holder.client = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const TALIA = '09c6e740-0ac6-48d3-8bc6-ea660cc6ebf9', VARRO = '5b0c3f8e-2d4a-4e61-9a7b-6c5d4e3f2a10';
const TRIP = 'f6c5b7d9-0eb5-4a1d-8e2f-6d7e8f9a0b16', OTHER_TRIP = 'ebab0cce-5d0a-4f62-9d74-bc2d3e4f5a6b';
const MOCHI: PetWords = { name: 'Mochi', lines: ['Talia saves me the warm spot by the fire.', 'Wings are for show. Naps are for real.',
  'Pet me and I will purr for the whole camp.'], coat: null };
const NO_WORDS: PetWords = { name: null, lines: [], coat: null };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

/** A fake words read: each call is recorded with its refs and answered by `answer` (a map by petKey, or a throw). */
function fakeRead(answer: (refs: PetRef[]) => Map<string, PetWords> | Promise<Map<string, PetWords>>) {
  const calls: PetRef[][] = [];
  const read = vi.fn(async (refs: PetRef[]) => { calls.push(refs.map(ref => ({ ...ref }))); return answer(refs); });
  return { read, calls };
}

// ------------------------------------------------------------------ the ten-minute memory

test('one request for a pet asked twice at once, and pets asked together share one read', async () => {
  let clock = 1_000;
  const mochi: PetRef = { gladiatorId: TALIA, pet: 'winged-cat' }, hound: PetRef = { gladiatorId: VARRO, pet: 'ember-hound' };
  const { read, calls } = fakeRead(() => new Map([[petKey(mochi), MOCHI]]));
  const words = createPetWords(read, () => clock);
  expect(words.get(mochi)).toBeNull();
  const [first, second, third] = [words.load(mochi), words.load({ ...mochi, gladiatorId: TALIA.toUpperCase() }), words.load(hound)];
  expect(await first).toEqual(MOCHI);
  expect(await second).toEqual(MOCHI);
  // A pet the read does not answer has no words yet: its kind shows, and that is remembered too.
  expect(await third).toEqual(NO_WORDS);
  expect(calls).toEqual([[mochi, hound]]);
  expect(words.get(mochi)).toEqual(MOCHI);
  expect(words.get(hound)).toEqual(NO_WORDS);
  // Asked again while remembered: no request.
  clock += 1_000;
  expect(await words.load(mochi)).toEqual(MOCHI);
  expect(read).toHaveBeenCalledTimes(1);
  // A caller cannot change what is remembered.
  words.get(mochi)!.lines.push('changed');
  expect(words.get(mochi)).toEqual(MOCHI);
});

test('cleared words replace remembered ones after the ten minutes', async () => {
  let clock = 50_000, cleared = false;
  const mochi: PetRef = { gladiatorId: TALIA, pet: 'winged-cat' };
  const { read, calls } = fakeRead(() => new Map(cleared ? [] : [[petKey(mochi), MOCHI]]));
  const words = createPetWords(read, () => clock);
  expect(await words.load(mochi)).toEqual(MOCHI);
  // Avi clears the words: the read now finds none, but the remembered words stay for at most ten minutes.
  cleared = true;
  clock = 50_000 + PET_WORDS_MS;
  expect(PET_WORDS_MS).toBe(600_000);
  expect(words.get(mochi)).toEqual(MOCHI);
  expect(await words.load(mochi)).toEqual(MOCHI);
  expect(calls).toHaveLength(1);
  clock += 1;
  expect(words.get(mochi)).toBeNull();
  // The next read shows its kind: an empty name and no lines, which nothing has to crash on.
  expect(await words.load(mochi)).toEqual(NO_WORDS);
  expect(calls).toHaveLength(2);
  expect(words.get(mochi)).toEqual(NO_WORDS);
});

test('your own pet\'s words are read again at once after a save, and an older read never lands over them', async () => {
  let clock = 7_000;
  const mine: PetRef = { gladiatorId: TALIA, pet: 'winged-cat' };
  const pending: ((words: Map<string, PetWords>) => void)[] = [];
  const { read, calls } = fakeRead(() => new Promise(resolve => pending.push(resolve)));
  const words = createPetWords(read, () => clock);
  const first = words.load(mine);
  await tick();
  pending.shift()!(new Map([[petKey(mine), MOCHI]]));
  expect(await first).toEqual(MOCHI);
  // Saved with cleared words, the owner's pet is forgotten at once: nothing is remembered and the next load reads again.
  words.forget(mine);
  expect(words.get(mine)).toBeNull();
  const saved = words.load(mine);
  await tick();
  pending.shift()!(new Map());
  expect(await saved).toEqual(NO_WORDS);
  expect(words.get(mine)).toEqual(NO_WORDS);
  expect(calls).toHaveLength(2);
  // A read started before a save and answered after it: its older words are never remembered over the save's.
  clock += PET_WORDS_MS + 1;
  const stale = words.load(mine);
  await tick();
  words.forget(mine);
  const fresh = words.load(mine);
  await tick();
  expect(calls).toHaveLength(4);
  const [answerStale, answerFresh] = pending.splice(0);
  answerFresh(new Map());
  expect(await fresh).toEqual(NO_WORDS);
  answerStale(new Map([[petKey(mine), MOCHI]]));
  await stale;
  expect(words.get(mine)).toEqual(NO_WORDS);
});

test('a failed read gives null, remembers nothing and may be retried', async () => {
  let fail = true;
  const mochi: PetRef = { gladiatorId: TALIA, pet: 'winged-cat' };
  const { read, calls } = fakeRead(() => { if (fail) throw new Error('offline'); return new Map([[petKey(mochi), MOCHI]]); });
  const words = createPetWords(read, () => 0);
  expect(await words.load(mochi)).toBeNull();
  expect(words.get(mochi)).toBeNull();
  fail = false;
  expect(await words.load(mochi)).toEqual(MOCHI);
  expect(calls).toHaveLength(2);
  // A read that throws before answering is a failure too.
  const throwing = createPetWords(() => { throw new Error('no client'); }, () => 0);
  expect(await throwing.load(mochi)).toBeNull();
});

test('more than 16 pets asked at once go in reads of at most 16', async () => {
  const refs: PetRef[] = Array.from({ length: 20 }, (_, i) => ({ gladiatorId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, pet: 'camp-dog' }));
  const { read, calls } = fakeRead(() => new Map());
  const words = createPetWords(read, () => 0);
  await Promise.all(refs.map(ref => words.load(ref)));
  expect(calls.map(call => call.length)).toEqual([16, 4]);
});

// ------------------------------------------------------------------ the live reads

/** A browser client over a fake Data API for a visitor (no session); `answer` gets each request's table and query. */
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
const MISSING_TABLE = () => json({ code: 'PGRST205', message: 'Could not find the table in the schema cache' }, 404);

test('reads pet words for up to 16 pets in one public read, keeping only what this client can show', async () => {
  const { client, requests } = api(() => json([
    { gladiator_id: TALIA, pet: 'winged-cat', name: 'Mochi', lines: MOCHI.lines, coat: 'silver' },
    // An unknown coat (a newer server's) is dropped to the pet's own colors; a coat of another pet too.
    { gladiator_id: VARRO, pet: 'ember-hound', name: 'Ash', lines: ['Warm.', 7, ' padded ', 'a\u202Eb', 'Four?', 'Five'], coat: 'glitter' },
    // An unknown pet (a newer server's) is dropped.
    { gladiator_id: VARRO, pet: 'dragon', name: 'Smaug', lines: [], coat: null },
    // A malformed name reads as no name; lines that are not a list read as none.
    { gladiator_id: VARRO, pet: 'camp-dog', name: ' Rex', lines: 'Woof', coat: 'ink' },
    { gladiator_id: VARRO, pet: 'owl', name: 'x', lines: null, coat: 'rose' },
  ]));
  const refs: PetRef[] = [{ gladiatorId: TALIA, pet: 'winged-cat' }, { gladiatorId: VARRO.toUpperCase(), pet: 'ember-hound' },
    { gladiatorId: VARRO, pet: 'camp-dog' }, { gladiatorId: VARRO, pet: 'owl' }, { gladiatorId: VARRO, pet: 'tabby-cat' }];
  const found = await readPetWords(client, refs);
  expect(requests).toHaveLength(1);
  expect(requests[0].table).toBe('pet_words');
  expect(requests[0].query.get('select')).toBe('gladiator_id,pet,name,lines,coat');
  expect(requests[0].query.get('gladiator_id')).toBe(`in.(${TALIA},${VARRO})`);
  expect(requests[0].query.get('pet')).toBe('in.(winged-cat,ember-hound,camp-dog,owl,tabby-cat)');
  expect(found).toEqual(new Map([
    [petKey({ gladiatorId: TALIA, pet: 'winged-cat' }), { ...MOCHI, coat: 'silver' }],
    [petKey({ gladiatorId: VARRO, pet: 'ember-hound' }), { name: 'Ash', lines: ['Warm.', 'Four?', 'Five'], coat: null }],
    [petKey({ gladiatorId: VARRO, pet: 'camp-dog' }), { name: null, lines: [], coat: 'ink' }],
    [petKey({ gladiatorId: VARRO, pet: 'owl' }), { name: null, lines: [], coat: 'rose' }],
  ]));
  // Not asked: absent. Asked with no row (the tabby): absent, so the memory reads it as no words.
  expect(found.has(petKey({ gladiatorId: VARRO, pet: 'tabby-cat' }))).toBe(false);
});

test('pet words: nothing valid to ask is no request, and at most 16 pets cross', async () => {
  const { client, requests } = api(() => json([]));
  expect((await readPetWords(client, [])).size).toBe(0);
  expect((await readPetWords(client, [{ gladiatorId: 'npc:fallback:b2e1d3f5', pet: 'camp-dog' }, { gladiatorId: TALIA, pet: 'dragon' as never }])).size).toBe(0);
  expect(requests).toHaveLength(0);
  const many = Array.from({ length: 20 }, (_, i) => ({ gladiatorId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, pet: 'camp-dog' as const }));
  await readPetWords(client, many);
  expect(requests[0].query.get('gladiator_id')!.slice('in.('.length, -1).split(',')).toEqual(many.slice(0, 16).map(ref => ref.gladiatorId));
});

test('an older server without the pet tables reads as no words and no trip pet; another failure is unavailable', async () => {
  const older = api(MISSING_TABLE);
  expect(await readPetWords(older.client, [{ gladiatorId: TALIA, pet: 'winged-cat' }])).toEqual(new Map());
  expect(await readTripPets(older.client, [TRIP])).toEqual(new Map());
  // Through the memory: no words, remembered, never an error.
  const words = createPetWords(refs => readPetWords(older.client, refs), () => 0);
  expect(await words.load({ gladiatorId: TALIA, pet: 'winged-cat' })).toEqual(NO_WORDS);
  const failing = api(() => json({ code: 'XX000', message: 'boom' }, 500));
  await expect(readPetWords(failing.client, [{ gladiatorId: TALIA, pet: 'winged-cat' }])).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readTripPets(failing.client, [TRIP])).rejects.toMatchObject({ code: 'unavailable' });
  expect(await createPetWords(refs => readPetWords(failing.client, refs), () => 0).load({ gladiatorId: TALIA, pet: 'winged-cat' })).toBeNull();
});

test('reads the pets of up to 16 trips, dropping an unknown pet and an unknown coat', async () => {
  const { client, requests } = api(() => json([
    { activity_id: TRIP.toUpperCase(), gladiator_id: EXPEDITION_GLADIATORS.aster.id, pet: 'camp-dog', coat: 'honey', along: true },
    { activity_id: OTHER_TRIP, gladiator_id: VARRO, pet: 'tabby-cat', coat: 'glitter', along: false },
    { activity_id: '11111111-1111-4111-8111-111111111111', gladiator_id: VARRO, pet: 'dragon', coat: null, along: true },
    { activity_id: '22222222-2222-4222-8222-222222222222', gladiator_id: VARRO, pet: 'owl', coat: null, along: 'yes' },
  ]));
  const trips = await readTripPets(client, [TRIP, OTHER_TRIP.toUpperCase(), TRIP, '11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']);
  expect(requests).toHaveLength(1);
  expect(requests[0].table).toBe('trip_pets');
  expect(requests[0].query.get('select')).toBe('activity_id,gladiator_id,pet,coat,along');
  expect(requests[0].query.get('activity_id')).toBe(`in.(${TRIP},${OTHER_TRIP},11111111-1111-4111-8111-111111111111,22222222-2222-4222-8222-222222222222)`);
  expect(trips).toEqual(new Map([
    [TRIP, { gladiatorId: EXPEDITION_GLADIATORS.aster.id, pet: 'camp-dog', coat: 'honey', along: true }],
    [OTHER_TRIP, { gladiatorId: VARRO, pet: 'tabby-cat', coat: null, along: false }],
  ]));
  // Nothing to ask is no request; more than 16 trips or a malformed id is unavailable before any request.
  expect((await readTripPets(client, [])).size).toBe(0);
  const many = Array.from({ length: 17 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  await expect(readTripPets(client, many)).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readTripPets(client, ['not-a-trip'])).rejects.toMatchObject({ code: 'unavailable' });
  expect(requests).toHaveLength(1);
});

test('the live gateway reads pet words and trip pets as a visitor, and fails explicitly without a backend', async () => {
  const gateway = createLiveGateway();
  await expect(gateway.petWords!([{ gladiatorId: TALIA, pet: 'winged-cat' }])).rejects.toMatchObject({ code: 'unavailable' });
  await expect(gateway.tripPets!([TRIP])).rejects.toMatchObject({ code: 'unavailable' });
  const { requests } = api(table => json(table === 'pet_words' ? [{ gladiator_id: TALIA, pet: 'winged-cat', name: 'Mochi', lines: MOCHI.lines, coat: null }]
    : [{ activity_id: TRIP, gladiator_id: EXPEDITION_GLADIATORS.aster.id, pet: 'camp-dog', coat: null, along: true }]));
  expect(await gateway.petWords!([{ gladiatorId: TALIA, pet: 'winged-cat' }])).toEqual(new Map([[petKey({ gladiatorId: TALIA, pet: 'winged-cat' }), MOCHI]]));
  expect((await gateway.tripPets!([TRIP])).get(TRIP)).toEqual({ gladiatorId: EXPEDITION_GLADIATORS.aster.id, pet: 'camp-dog', coat: null, along: true });
  expect(requests.map(r => r.table)).toEqual(['pet_words', 'trip_pets']);
});

// ------------------------------------------------------------------ a finished party run's other members (fix round 0b)

const RUN_END = 1_791_542_400_000, KEEP = 604_800_000, SLOT = 4_800_000, RUN_ID = 'dungeon:373237:wolf-den:1';
const CASSIA = '7e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
const member = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A member's public dungeon result as SQL24+ projects it: settled at its own moment, its replay kept to its activity's end plus seven days. */
function dungeonResult(activityId: string, settledAtMs: number, endsAtMs: number, extra: Record<string, unknown> = {}) {
  return { activityId, resolvedKind: 'dungeon', result: 'victory', success: true, settledAtMs,
    replayExpiry: { state: 'available', expiresAtMs: endsAtMs + KEEP }, dungeon: { id: 'wolf-den', terminalFight: 4, partyWon: true }, ...extra };
}
const resultRow = (activityId: string, gladiatorId: string, summary: unknown, revealAtMs: number) =>
  ({ activity_id: activityId, gladiator_id: gladiatorId, summary, reveal_at_ms: revealAtMs });

test('a finished party run: each other member\'s own dungeon activity ending at the run\'s end, in one public results read by gladiator', async () => {
  const now = RUN_END + 300_000;
  const { client, requests } = api(() => json([
    // Each member settles on its own: Varro two seconds after the end, Cassia 41 seconds after.
    resultRow(TRIP.toUpperCase(), VARRO.toUpperCase(), dungeonResult(TRIP.toUpperCase(), RUN_END + 2_000, RUN_END), RUN_END + 2_000),
    resultRow(OTHER_TRIP, CASSIA, dungeonResult(OTHER_TRIP, RUN_END + 41_000, RUN_END), RUN_END + 41_000),
  ]));
  const trips = await readPartyTrips(client, [VARRO, CASSIA.toUpperCase(), VARRO], { endsAtMs: RUN_END, nowMs: now + 0.6, runId: RUN_ID });
  expect(trips).toEqual(new Map([[VARRO, TRIP], [CASSIA, OTHER_TRIP]]));
  expect(requests).toHaveLength(1);
  expect(requests[0].table).toBe('recent_results');
  const query = requests[0].query;
  expect(query.get('select')).toBe('activity_id,gladiator_id,summary,reveal_at_ms');
  // The gladiator index narrows the rows; then only a dungeon result whose replay is kept to this end plus seven days, revealed by now.
  expect(query.get('gladiator_id')).toBe(`in.(${VARRO},${CASSIA})`);
  expect(query.get('summary->>resolvedKind')).toBe('eq.dungeon');
  expect(query.get('summary->replayExpiry->>expiresAtMs')).toBe(`eq.${RUN_END + KEEP}`);
  expect(query.get('reveal_at_ms')).toBe(`lte.${now}`);
  // At most a row each.
  expect(query.get('limit')).toBe('2');
});

test('a party run\'s result row that does not hold up adds no member\'s trip', async () => {
  const now = RUN_END + 300_000;
  const asked = Array.from({ length: 12 }, (_, i) => member(i + 1));
  const trip = (n: number) => `d0700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  const ok = (n: number, extra: Record<string, unknown> = {}, reveal = RUN_END + 1_000) =>
    resultRow(trip(n), member(n), dungeonResult(trip(n), reveal, RUN_END, extra), reveal);
  const { client } = api(() => json([
    ok(1),
    { ...ok(2), summary: { ...dungeonResult(trip(2), RUN_END + 1_000, RUN_END), resolvedKind: 'expedition' } },
    // The member's run of the slot before, and a dungeon whose replay is no longer kept.
    resultRow(trip(3), member(3), dungeonResult(trip(3), RUN_END - SLOT + 1_000, RUN_END - SLOT), RUN_END - SLOT + 1_000),
    { ...ok(4), summary: { ...dungeonResult(trip(4), RUN_END + 1_000, RUN_END), replayExpiry: { state: 'expired' } } },
    // Not revealed by now; settled before the run's end.
    ok(5, {}, now + 1), ok(6, {}, RUN_END - 1),
    // The summary names another activity, or another run; the activity id is malformed; no summary.
    { ...ok(7), summary: dungeonResult(trip(70), RUN_END + 1_000, RUN_END) },
    ok(8, { dungeon: { id: 'wolf-den', terminalFight: 4, partyWon: true, runId: 'dungeon:373236:wolf-den:1' } }),
    { ...ok(9), activity_id: 'not-an-activity' }, { ...ok(10), summary: null },
    // Two rows for one member (never expected): neither is that member's.
    ok(11), resultRow(trip(111), member(11), dungeonResult(trip(111), RUN_END + 2_000, RUN_END), RUN_END + 2_000),
    // A gladiator not asked about.
    resultRow(trip(13), member(13), dungeonResult(trip(13), RUN_END + 1_000, RUN_END), RUN_END + 1_000),
    // A summary naming this run is this run's.
    ok(12, { runId: RUN_ID }),
  ]));
  expect(await readPartyTrips(client, asked, { endsAtMs: RUN_END, nowMs: now, runId: RUN_ID }))
    .toEqual(new Map([[member(1), trip(1)], [member(12), trip(12)]]));
  // Without this run's id known, a summary that names one cannot be matched.
  const named = api(() => json([ok(12, { runId: RUN_ID })]));
  expect(await readPartyTrips(named.client, [member(12)], { endsAtMs: RUN_END, nowMs: now, runId: null })).toEqual(new Map());
});

test('a party run read: nothing to ask is no request, a malformed ask is unavailable first, and a failure is unavailable', async () => {
  const { client, requests } = api(() => json([]));
  const run = { endsAtMs: RUN_END, nowMs: RUN_END + 1, runId: RUN_ID };
  expect(await readPartyTrips(client, [], run)).toEqual(new Map());
  await expect(readPartyTrips(client, Array.from({ length: 17 }, (_, i) => member(i)), run)).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readPartyTrips(client, ['bot:1'], run)).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readPartyTrips(client, [VARRO], { ...run, endsAtMs: 1.5 })).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readPartyTrips(client, [VARRO], { ...run, endsAtMs: Number.MAX_SAFE_INTEGER })).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readPartyTrips(client, [VARRO], { ...run, nowMs: Number.NaN })).rejects.toMatchObject({ code: 'unavailable' });
  expect(requests).toHaveLength(0);
  const failing = api(() => json({ code: 'XX000', message: 'boom' }, 500));
  await expect(readPartyTrips(failing.client, [VARRO], run)).rejects.toMatchObject({ code: 'unavailable' });
});

test('the live gateway reads a party run\'s members as a visitor; the fixture gateway has no other member\'s trip and no network', async () => {
  const gateway = createLiveGateway();
  const run = { endsAtMs: RUN_END, nowMs: RUN_END + 60_000, runId: RUN_ID };
  await expect(gateway.partyTrips!([VARRO], run)).rejects.toMatchObject({ code: 'unavailable' });
  const { requests } = api(() => json([resultRow(TRIP, VARRO, dungeonResult(TRIP, RUN_END + 2_000, RUN_END), RUN_END + 2_000)]));
  expect(await gateway.partyTrips!([VARRO], run)).toEqual(new Map([[VARRO, TRIP]]));
  expect(requests.map(r => r.table)).toEqual(['recent_results']);
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const fixture = createFixtureGateway();
  expect(await fixture.partyTrips!([VARRO, CASSIA], run)).toEqual(new Map());
  await expect(fixture.partyTrips!(['bot:1'], run)).rejects.toMatchObject({ code: 'unavailable' });
  expect(fetchSpy).not.toHaveBeenCalled();
});

// ------------------------------------------------------------------ the commands

const SESSION = { user: { id: 'first' }, access_token: 'first', expires_at: Math.floor(Date.now() / 1000) + 3600 } as Session;
function signedIn() {
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false } });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue({ data: { session: SESSION }, error: null });
  holder.client = client;
}
const operationId = 'd43f7844-52e0-4302-b8e4-740035047765';

test('sends set-pet, report-pet and find-fox, takes an unchanged set-pet without a receipt, and keeps the six new refusals', async () => {
  signedIn();
  const sent: unknown[] = [];
  const setPet = { kind: 'set-pet' as const, operationId, pet: 'winged-cat' as const, name: 'Mochi', lines: MOCHI.lines, coat: null, stays: false };
  const value = { pet: 'winged-cat', name: 'Mochi', lines: MOCHI.lines, coat: null, stays: false };
  const rounds: { command: Parameters<ReturnType<typeof createLiveGateway>['command']>[0]; status: number; body: unknown; expected: unknown }[] = [
    { command: setPet, status: 200, body: { ok: true, receiptId: 'r1', value }, expected: { ok: true, receiptId: 'r1', value } },
    // A free change: the same words again write nothing and answer without a receipt.
    { command: setPet, status: 200, body: { ok: true, value }, expected: { ok: true, receiptId: '', value } },
    { command: { ...setPet, coat: 'rose' }, status: 409, body: { ok: false, code: 'not-owned' }, expected: { ok: false, code: 'not-owned' } },
    { command: { kind: 'report-pet', operationId, gladiatorId: TALIA, pet: 'winged-cat' }, status: 200, body: { ok: true, receiptId: 'r2', value: { reported: true } },
      expected: { ok: true, receiptId: 'r2', value: { reported: true } } },
    { command: { kind: 'report-pet', operationId, gladiatorId: TALIA, pet: 'winged-cat' }, status: 409, body: { ok: false, code: 'own-pet' }, expected: { ok: false, code: 'own-pet' } },
    { command: { kind: 'report-pet', operationId, gladiatorId: TALIA, pet: 'winged-cat' }, status: 409, body: { ok: false, code: 'nothing-to-report' }, expected: { ok: false, code: 'nothing-to-report' } },
    { command: { kind: 'report-pet', operationId, gladiatorId: TALIA, pet: 'winged-cat' }, status: 409, body: { ok: false, code: 'already-reported' }, expected: { ok: false, code: 'already-reported' } },
    { command: { kind: 'find-fox', operationId }, status: 200, body: { ok: true, receiptId: 'r3', value: { prize: 'gold', gold: 22, soldFor: 0 } },
      expected: { ok: true, receiptId: 'r3', value: { prize: 'gold', gold: 22, soldFor: 0 } } },
    { command: { kind: 'find-fox', operationId }, status: 409, body: { ok: false, code: 'already-found' }, expected: { ok: false, code: 'already-found' } },
    // A coat whose pet is not owned, from a code: the refusal as sent.
    { command: { kind: 'redeem-coupon', operationId, code: 'ABCD-EFGH' }, status: 409, body: { ok: false, code: 'pet-needed' }, expected: { ok: false, code: 'pet-needed' } },
    // A report is not a free change: without a receipt it is never taken.
    { command: { kind: 'report-pet', operationId, gladiatorId: TALIA, pet: 'winged-cat' }, status: 200, body: { ok: true, value: { reported: true } },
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

test('a look read back from the world never sends its coat or "in camp" in set-looks (the Edge refuses them)', async () => {
  signedIn();
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    sent.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ ok: true, receiptId: 'r1', value: { banner: 'none', pet: 'winged-cat' } }), { status: 200 });
  });
  // As a caller might build it: today's public look (with its read-only coat and stay) spread into the command.
  const read = { banner: null, pet: 'winged-cat' as const, petCoat: 'rose', petInCamp: true };
  const command = { kind: 'set-looks' as const, operationId, ...read, banner: 'none' as const };
  expect(await createLiveGateway().command(command)).toEqual({ ok: true, receiptId: 'r1', value: { banner: 'none', pet: 'winged-cat' } });
  expect(sent).toEqual([{ kind: 'set-looks', operationId, banner: 'none', pet: 'winged-cat' }]);
});

// ------------------------------------------------------------------ the fixture preview's sample pets

test('the fixture camp shows Talia\'s winged cat beside her and a tabby cat that stays in camp while Dara is away, still 50 rows', async () => {
  const gateway = createFixtureGateway();
  const world = withDemoCrowd(await gateway.world());
  expect(world.actors).toHaveLength(50);
  const talia = world.actors.find(actor => actor.name === 'Talia')!, dara = world.actors.find(actor => actor.name === 'Dara')!;
  expect(talia.gladiatorId).toBe(TALIA);
  expect(talia.gladiatorId).toBe(demoGladiator('Talia')!.gladiatorId);
  expect(talia.location.startsWith('expedition')).toBe(false);
  expect(talia.looks).toEqual({ banner: null, pet: 'winged-cat' });
  expect(dara.location.startsWith('expedition')).toBe(true);
  expect(dara.looks).toEqual({ banner: null, pet: 'tabby-cat', petCoat: 'sorrel', petInCamp: true });
  // Nobody else in the crowd wears a pet; the sample table names exactly these two.
  expect(world.actors.filter(actor => actor.looks?.pet).map(actor => actor.name).sort()).toEqual(['Dara', 'Talia']);
  expect(Object.keys(FIXTURE_PETS).sort()).toEqual(['Dara', 'Talia']);
  // In camp herself, a staying pet's owner is not "away": no petInCamp.
  const home = withDemoCrowd({ ...world, actors: world.actors.slice(0, 1) });
  expect(home.actors.find(actor => actor.name === 'Dara')!.location.startsWith('expedition')).toBe(false);
  expect(home.actors.find(actor => actor.name === 'Dara')!.looks).toEqual({ banner: null, pet: 'tabby-cat', petCoat: 'sorrel' });
});

test('the fixture gateway answers the sample pets\' words and trips with the live reads\' rules, with no network', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const gateway = createFixtureGateway();
  const dara = demoGladiator('Dara')!;
  const words = await gateway.petWords!([{ gladiatorId: TALIA.toUpperCase(), pet: 'winged-cat' }, { gladiatorId: dara.gladiatorId, pet: 'tabby-cat' },
    { gladiatorId: TALIA, pet: 'camp-dog' }, { gladiatorId: 'npc:x', pet: 'camp-dog' }]);
  expect(words).toEqual(new Map([
    [petKey({ gladiatorId: TALIA, pet: 'winged-cat' }), MOCHI],
    [petKey({ gladiatorId: dara.gladiatorId, pet: 'tabby-cat' }), { name: 'Pepper', lines: [], coat: 'sorrel' }],
  ]));
  // A copy each time.
  words.get(petKey({ gladiatorId: TALIA, pet: 'winged-cat' }))!.lines.length = 0;
  expect((await gateway.petWords!([{ gladiatorId: TALIA, pet: 'winged-cat' }])).get(petKey({ gladiatorId: TALIA, pet: 'winged-cat' }))).toEqual(MOCHI);
  // Aster's Woodland Path took her camp dog in its honey coat; Dara's tabby stayed in camp.
  const trips = await gateway.tripPets!([EXPEDITION_FIXTURES.woodland.activityId, dara.activityId.toUpperCase(), EXPEDITION_FIXTURES.outpost.activityId]);
  expect(trips).toEqual(new Map([
    [EXPEDITION_FIXTURES.woodland.activityId, { gladiatorId: EXPEDITION_GLADIATORS.aster.id, pet: 'camp-dog', coat: 'honey', along: true }],
    [dara.activityId, { gladiatorId: dara.gladiatorId, pet: 'tabby-cat', coat: 'sorrel', along: false }],
  ]));
  await expect(gateway.tripPets!(['not-a-trip'])).rejects.toMatchObject({ code: 'unavailable' });
  expect(fetchSpy).not.toHaveBeenCalled();
});
