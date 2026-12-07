import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { TITLES_V1 } from '@domain/titles';
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { readProfile } from '../../src/lib/api/reads';
import { worldFixture } from '../fixtures/domain';
afterEach(() => { holder.client = null; vi.restoreAllMocks(); });

// Task 11c (Patch A spec, "A richer profile card", Client): the one profile read now carries the current build, the creation time
// and the Arena record over all seasons. Each is checked, and a malformed one is null (a malformed slot makes the whole build null).
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
function api(row: unknown) {
  const requests: URLSearchParams[] = [];
  const client = createClient('http://127.0.0.1:54321', 'test-key', { auth: { persistSession: false }, global: { fetch: async input => {
    requests.push(new URL(String(input)).searchParams);
    return json(row);
  } } });
  vi.spyOn(client.auth, 'getSession').mockResolvedValue({ data: { session: null }, error: null });
  holder.client = client;
  return { client, requests };
}
const gear = (id: string) => {
  const item = CATALOG_V1.items[id];
  return { catalogId: id, catalogVersion: 'v1', tier: item.tier, rarity: item.rarity, stats: structuredClone(item.stats) };
};
const ACTOR = worldFixture.actors[0];
const BUILD = { stance: 'defensive', allocations: { strength: 5, agility: 1, vitality: 9, endurance: 4, precision: 3 },
  equipment: { weapon: gear('spear:5:uncommon'), offHand: null, head: gear('iron-helmet:5:common'), body: gear('heavy-armor:1:rare'), feet: null } };
const profile = (over: Record<string, unknown> = {}) => ({ profile: { actor: ACTOR, combatStrength: null, rating: 1040, prestige: [],
  build: BUILD, joinedAtMs: 1_791_000_000_000, arenaRecord: { wins: 9, losses: 5 }, ...over } });

test('parses catalog-ordered public titles, achievements and upgraded gear (showoff)', async () => {
  const titles = ['collector', 'pathfinder', 'wanderer', 'pathfinder'];
  const achievements = { arenaWins: 31, bestTournament: 2, dungeonClears: 2, expeditionsWon: 58, private: 'omit' };
  const build = { ...BUILD, equipment: { ...BUILD.equipment, weapon: { ...BUILD.equipment.weapon, upgrade: 2 } } };
  const value = await readProfile(api(profile({ titles, achievements, build })).client, ACTOR.gladiatorId);
  expect(value.titles).toEqual(TITLES_V1.filter(title => titles.includes(title.id)).map(title => title.id));
  expect(value.achievements).toEqual({ arenaWins: 31, bestTournament: 2, dungeonClears: 2, expeditionsWon: 58 });
  expect(value.build?.equipment.weapon?.upgrade).toBe(2);
});

test('malformed public titles and achievements become [] and null; bad upgrades cannot reach the card (showoff)', async () => {
  for (const titles of [undefined, null, 'pathfinder', {}, [1], ['pathfinder', null], ['unknown-title']]) {
    expect((await readProfile(api(profile({ titles })).client, ACTOR.gladiatorId)).titles).toEqual([]);
  }
  const good = { arenaWins: 31, bestTournament: null, dungeonClears: 2, expeditionsWon: 58 };
  expect((await readProfile(api(profile({ achievements: good })).client, ACTOR.gladiatorId)).achievements).toEqual(good);
  for (const achievements of [undefined, null, [], {}, { ...good, arenaWins: -1 }, { ...good, dungeonClears: 1.5 }, { ...good, bestTournament: 3 }, { ...good, expeditionsWon: '58' }]) {
    expect((await readProfile(api(profile({ achievements })).client, ACTOR.gladiatorId)).achievements).toBeNull();
  }
  for (const upgrade of [0, -1, 4, 1.5, '2', null]) {
    const build = { ...BUILD, equipment: { ...BUILD.equipment, weapon: { ...BUILD.equipment.weapon, upgrade } } };
    expect((await readProfile(api(profile({ build })).client, ACTOR.gladiatorId)).build).toBeNull();
  }
});

test('maps the build, the creation time and the Arena record', async () => {
  const { client, requests } = api(profile());
  expect(await readProfile(client, ACTOR.gladiatorId)).toEqual({ actor: { ...ACTOR, title: null }, combatStrength: null, rating: 1040, prestige: [], build: BUILD,
    joinedAtMs: 1_791_000_000_000, arenaRecord: { wins: 9, losses: 5 }, banner: false, titlesEarned: 0, titles: [], achievements: null });
  expect(requests[0].get('select')).toBe('profile');
  // The live gateway's profile is the same read, for a visitor.
  expect((await createLiveGateway().profile(ACTOR.gladiatorId)).build).toEqual(BUILD);
});

test('reads a malformed build as null, whatever part of it is wrong', async () => {
  const cases: [string, unknown][] = [
    ['an unknown stance', { ...BUILD, stance: 'reckless' }],
    ['a fractional point', { ...BUILD, allocations: { ...BUILD.allocations, strength: 1.5 } }],
    ['a negative point', { ...BUILD, allocations: { ...BUILD.allocations, agility: -1 } }],
    ['a missing slot', { ...BUILD, equipment: { weapon: null, offHand: null, head: null, body: null } }],
    ['a slot that is not an item', { ...BUILD, equipment: { ...BUILD.equipment, feet: 'x' } }],
    ['an item with a bad rarity', { ...BUILD, equipment: { ...BUILD.equipment, head: { ...gear('iron-helmet:5:common'), rarity: 'epic' } } }],
    ['an item without stats', { ...BUILD, equipment: { ...BUILD.equipment, head: { ...gear('iron-helmet:5:common'), stats: null } } }],
    ['not an object', 'build'],
  ];
  for (const [label, build] of cases) expect((await readProfile(api(profile({ build })).client, ACTOR.gladiatorId)).build, label).toBeNull();
  expect((await readProfile(api(profile({ arenaRecord: { wins: '3' } })).client, ACTOR.gladiatorId)).arenaRecord).toBeNull();
  expect((await readProfile(api(profile({ joinedAtMs: 'soon' })).client, ACTOR.gladiatorId)).joinedAtMs).toBeNull();
});

test('reads a profile from before M26 (without the three keys) with all three null', async () => {
  const { build: _b, joinedAtMs: _j, arenaRecord: _a, ...older } = profile().profile;
  expect(await readProfile(api({ profile: older }).client, ACTOR.gladiatorId)).toEqual({ actor: { ...ACTOR, title: null }, combatStrength: null, rating: 1040, prestige: [],
    build: null, joinedAtMs: null, arenaRecord: null, banner: false, titlesEarned: 0, titles: [], achievements: null });
});

// Patch 1.6 (spec "The Arena banner", M27): the profile read publishes whether the gladiator owns the Arena banner. Only `true` is a banner; a
// missing key (a database before M27) or any other value is none.
test('reads the Arena banner: true only for true', async () => {
  expect((await readProfile(api(profile({ banner: true })).client, ACTOR.gladiatorId)).banner).toBe(true);
  for (const banner of [false, 'yes', 1, null, 'true']) {
    expect((await readProfile(api(profile({ banner })).client, ACTOR.gladiatorId)).banner, String(banner)).toBe(false);
  }
  expect((await readProfile(api(profile()).client, ACTOR.gladiatorId)).banner).toBe(false);
  expect((await createLiveGateway().profile(ACTOR.gladiatorId)).banner).toBe(false);
  api(profile({ banner: true }));
  expect((await createLiveGateway().profile(ACTOR.gladiatorId)).banner).toBe(true);
});

// Patch 1.7 (spec "Client"; ruling S5: on the client's ProfileRead): the count of titles earned is a whole number from 0, else 0, and the
// profile's actor keeps the worn title this client knows (null for an unknown id, junk or no key: Review Focus 1).
test('reads the titles earned as a whole number from 0, else 0, and the actor\u2019s worn title defensively', async () => {
  expect((await readProfile(api(profile({ titlesEarned: 9 })).client, ACTOR.gladiatorId)).titlesEarned).toBe(9);
  expect((await readProfile(api(profile({ titlesEarned: 0 })).client, ACTOR.gladiatorId)).titlesEarned).toBe(0);
  for (const titlesEarned of [-1, 2.5, '9', null, true]) {
    expect((await readProfile(api(profile({ titlesEarned })).client, ACTOR.gladiatorId)).titlesEarned, String(titlesEarned)).toBe(0);
  }
  expect((await readProfile(api(profile()).client, ACTOR.gladiatorId)).titlesEarned).toBe(0);
  for (const [title, shown] of [['lion', 'lion'], ['den-breaker', 'den-breaker'], ['outfitter', null], [42, null], [undefined, null]] as const) {
    expect((await readProfile(api(profile({ actor: { ...ACTOR, title } })).client, ACTOR.gladiatorId)).actor.title, String(title)).toBe(shown);
  }
});

// Production bug (Avi, 2026-12-07): a level-30 gladiator's Showoff card showed "None" in every Worn gear slot, because the parser took
// only tiers 1, 5 and 10 and threw away the whole build for any catalog v2 item (tiers 15 to 30).
test('keeps a level-30 build of catalog v2 gear, and still refuses a tier the catalog never uses (showoff)', async () => {
  const v2 = (catalogId: string, tier: number) => ({ catalogId, catalogVersion: 'v2', tier, rarity: catalogId.split(':')[2],
    stats: { damage: 0, armor: 14.3, weight: 11, intervalMs: 0, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } } });
  const build = { ...BUILD, equipment: { ...BUILD.equipment, body: v2('summit-plate:30:rare', 30), feet: v2('crest-boots:30:common', 30),
    head: v2('iron-helmet:15:uncommon', 15) } };
  const value = await readProfile(api(profile({ build })).client, ACTOR.gladiatorId);
  expect(value.build?.equipment.body).toMatchObject({ catalogId: 'summit-plate:30:rare', catalogVersion: 'v2', tier: 30, rarity: 'rare' });
  expect(value.build?.equipment.feet?.tier).toBe(30);
  expect(value.build?.equipment.head?.tier).toBe(15);
  for (const tier of [2, 31, 0, 12.5, '30']) {
    const bad = { ...BUILD, equipment: { ...BUILD.equipment, body: { ...v2('summit-plate:30:rare', 30), tier } } };
    expect((await readProfile(api(profile({ build: bad })).client, ACTOR.gladiatorId)).build).toBeNull();
  }
});
