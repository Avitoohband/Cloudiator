import { afterEach, expect, test, vi } from 'vitest';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Appearance } from '@domain/appearance';
import { PET_IDS } from '@domain/pets';
import type { ReplayLook } from '../../src/game/replay-looks';
// No browser client by default (no backend configured); a test may install one over a fake Data API.
const holder = vi.hoisted(() => ({ client: null as SupabaseClient | null }));
vi.mock('../../src/lib/api/client', () => ({ getBrowserClient: () => holder.client }));
import { createLiveGateway } from '../../src/lib/api/gateway';
import { createFixtureGateway } from '../../src/lib/api/fixture-gateway';
import { dyeStockOf, ownerLooksOf, publicLooksOf, wornExtrasOf } from '../../src/lib/api/looks';
import { GatewayReadError, readLooks, readOwner, readWorld, readProfile } from '../../src/lib/api/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
afterEach(() => { holder.client = null; vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const ASTER = '0d5f8471-d919-428f-9ab7-058c95821757', VARRO = '5b0c3f8e-2d4a-4e61-9a7b-6c5d4e3f2a10', CASSIA = '7e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
const FEMALE: Appearance = { body: 'female', hair: 'ponytail', skin: 1, hairColor: 2, cloth: 4 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('paid Looks are bounded on owner, world and profile reads while older projections stay compatible', async () => {
  const actor = { ...worldFixture.actors[0], looks: { banner: 'supporter', pet: 'camp-dog', ignored: 'extra' } };
  const { client } = api(table => table === 'owner_state' ? json({ state: { ...ownerFixture,
    looks: { banner: 'supporter', pet: 'camp-dog', owned: ['camp-dog', 'unknown'], bagSlotsBought: 9 } } })
    : table === 'world_revision' ? json({ revision: '1', server_now_ms: 1, slot_index: 0, published_slot_index: null, latest_patch: null })
      : table === 'world_actor_reads' ? json([{ gladiator_id: ASTER, actor }])
        : table === 'public_profile_reads' ? json({ profile: { actor, combatStrength: null, rating: null, prestige: [], banner: true } }) : json([]));
  expect((await readOwner(client)).looks).toEqual({ banner: 'none', pet: 'camp-dog', owned: ['camp-dog'], bagSlotsBought: 0 });
  expect((await readWorld(client)).actors[0].looks).toEqual({ banner: 'supporter', pet: 'camp-dog' });
  expect((await readProfile(client, ASTER)).actor.looks).toEqual({ banner: 'supporter', pet: 'camp-dog' });
});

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

test('reads the looks of several gladiators in one public read of the actor projection', async () => {
  const { client, requests } = api(() => json([
    { gladiator_id: ASTER, appearance: FEMALE },
    { gladiator_id: VARRO, appearance: null, skin: null },
  ]));
  const looks = await readLooks(client, [ASTER, VARRO, CASSIA]);
  expect(requests).toHaveLength(1);
  expect(requests[0].table).toBe('world_actor_reads');
  expect(requests[0].query.get('select')).toBe('gladiator_id,appearance:actor->appearance,title:actor->>title,skin:actor->looks->>skin,looks:actor->looks');
  expect(requests[0].query.get('gladiator_id')).toBe(`in.(${ASTER},${VARRO},${CASSIA})`);
  expect(looks).toBeInstanceOf(Map);
  expect(looks.get(ASTER)).toEqual({ appearance: FEMALE, skin: null });
  expect(looks.get(VARRO)).toEqual({ appearance: null, skin: null });
  // A gladiator the projection does not know is absent, so the replay draws it as legacy.
  expect(looks.has(CASSIA)).toBe(false);
});

test('reads each fighter\'s worn extras for the replay (2.0.4), and none from an older projection', async () => {
  const { client } = api(() => json([
    { gladiator_id: ASTER, appearance: FEMALE, skin: null, looks: { banner: null, pet: null, skin: null, weaponSkin: 'firebird-sword',
      armorDye: { color: 'gold', endsAtMs: 1_800_000_000_000 }, weaponDye: { color: 'not-a-color', endsAtMs: 1 }, showWeapon: false, showShield: true } },
    { gladiator_id: VARRO, appearance: null, skin: 'ashroad-ronin', looks: { banner: null, pet: null, skin: 'ashroad-ronin', weaponSkin: 'unknown-skin', showWeapon: true, showShield: false } },
    { gladiator_id: CASSIA, appearance: null, skin: null },
  ]));
  const looks = await readLooks(client, [ASTER, VARRO, CASSIA]);
  // Parsed as any public look (wornExtrasOf): an unknown color drops that dye, an unknown weapon skin reads null.
  expect(looks.get(ASTER)).toEqual({ appearance: FEMALE, skin: null,
    extras: { weaponSkin: 'firebird-sword', armorDye: { color: 'gold', endsAtMs: 1_800_000_000_000 }, showWeapon: false, showShield: true } });
  expect(looks.get(VARRO)).toEqual({ appearance: null, skin: 'ashroad-ronin', extras: { weaponSkin: null, showWeapon: true, showShield: false } });
  // An older projection has no looks object: no extras, so the replay draws today's look.
  expect(looks.get(CASSIA)).toEqual({ appearance: null, skin: null });
  expect(looks.get(CASSIA)).not.toHaveProperty('extras');
});

test('keeps a configured skin with no saved appearance and falls back for an invalid skin', async () => {
  const { client } = api(() => json([
    { gladiator_id: ASTER, skin: 'ashroad-ronin' },
    { gladiator_id: VARRO, appearance: FEMALE, skin: null },
    { gladiator_id: CASSIA, appearance: null, skin: 'retired-or-invalid' },
  ]));
  expect(await readLooks(client, [ASTER, VARRO, CASSIA])).toEqual(new Map<string, ReplayLook>([
    [ASTER, { appearance: null, skin: 'ashroad-ronin' }],
    [VARRO, { appearance: FEMALE, skin: null }],
    [CASSIA, { appearance: null, skin: null }],
  ]));
});

test('bounds, dedupes and checks the ids before any query is built', async () => {
  const { client, requests } = api(() => json([]));
  expect((await readLooks(client, [])).size).toBe(0);
  // Not a gladiator id: nothing to ask for (a text value would fail the whole read against the uuid column).
  expect((await readLooks(client, ['npc:fallback:b2e1d3f5', 'not-a-uuid', '', 'a,b)'])).size).toBe(0);
  expect(requests).toHaveLength(0);

  await readLooks(client, [ASTER, ASTER.toUpperCase(), VARRO, ASTER, 'junk']);
  expect(requests).toHaveLength(1);
  expect(requests[0].query.get('gladiator_id')).toBe(`in.(${ASTER},${VARRO})`);

  const many = Array.from({ length: 40 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  await readLooks(client, many);
  expect(requests).toHaveLength(2);
  const asked = requests[1].query.get('gladiator_id')!.slice('in.('.length, -1).split(',');
  expect(asked).toEqual(many.slice(0, 16));
});

test('an invalid stored look reads as the legacy look, and a failed read is unavailable', async () => {
  const { client } = api(() => json([
    { gladiator_id: ASTER, appearance: { body: 'female', hair: 'mohawk', skin: 1, hairColor: 2, cloth: 4 } },
    { gladiator_id: VARRO, appearance: { ...FEMALE, extra: 1 } },
    { gladiator_id: CASSIA, appearance: 'female' },
  ]));
  const looks = await readLooks(client, [ASTER, VARRO, CASSIA]);
  expect([...looks.values()]).toEqual(Array(3).fill({ appearance: null, skin: null }));

  const failing = api(() => json({ code: 'XX000', message: 'boom' }, 500));
  await expect(readLooks(failing.client, [ASTER])).rejects.toMatchObject({ code: 'unavailable' });
  await expect(readLooks(failing.client, [ASTER])).rejects.toBeInstanceOf(GatewayReadError);
});

test('the live gateway reads looks as a visitor without a session, and fails explicitly without a backend', async () => {
  await expect(createLiveGateway().looks([ASTER])).rejects.toMatchObject({ code: 'unavailable' });
  const { requests } = api(() => json([{ gladiator_id: ASTER, appearance: FEMALE }]));
  const looks = await createLiveGateway().looks([ASTER]);
  expect(looks.get(ASTER)).toEqual({ appearance: FEMALE, skin: null });
  expect(requests.map(r => r.table)).toEqual(['world_actor_reads']);
});

test('the fixture gateway answers looks from its own world, with no network', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const gateway = createFixtureGateway();
  const world = await gateway.world();
  const aster = world.actors.find(a => a.gladiatorId === ASTER)!;
  const looks = await gateway.looks([ASTER, 'someone-unknown']);
  // Aster is in the fixture world with the look the world holds (the legacy look), and an unknown id is absent.
  expect(looks.get(ASTER)).toEqual({ appearance: aster.appearance ?? null, skin: null });
  expect(looks.has('someone-unknown')).toBe(false);
  expect(fetchSpy).not.toHaveBeenCalled();
});

test('the look parsers keep today\'s fields beside the new look keys', () => {
  // Step 1 pinned (on the unchanged 2.0.3 code) that a payload with the new keys left today's fields as they were and threw nothing.
  const raw = { banner: 'supporter', pet: 'camp-dog', owned: ['supporter-banner', 'camp-dog', 'weapon-skin:firebird-sword'], bagSlotsBought: 1,
    weaponSkin: 'firebird-sword', armorDye: { color: 'gold', endsAtMs: 5 }, showWeapon: true, showShield: false,
    dyes: { unused: { gold: 2 }, running: { gold: 5 } } };
  expect(publicLooksOf(raw)).toMatchObject({ banner: 'supporter', pet: 'camp-dog' });
  expect(ownerLooksOf(raw)).toMatchObject({ banner: 'supporter', pet: 'camp-dog', bagSlotsBought: 1, weaponSkin: 'firebird-sword' });
  expect(ownerLooksOf({ ...raw, owned: ['supporter-banner'] })!.weaponSkin).toBeNull();
});

test('reads the worn weapon skin, dyes with end times and eyes', () => {
  const raw = { weaponSkin: 'firebird-sword', armorDye: { color: 'gold', endsAtMs: 5000 }, weaponDye: { color: 'silver', endsAtMs: 6000 }, showWeapon: false, showShield: true };
  expect(wornExtrasOf(raw)).toEqual({ weaponSkin: 'firebird-sword', armorDye: { color: 'gold', endsAtMs: 5000 },
    weaponDye: { color: 'silver', endsAtMs: 6000 }, showWeapon: false, showShield: true });
  expect(publicLooksOf({ banner: null, pet: null, ...raw })).toMatchObject(raw);
  expect(wornExtrasOf({ weaponSkin: 'nope' })).toEqual({ weaponSkin: null });
  expect(wornExtrasOf({ armorDye: { color: 'gold', endsAtMs: -1 } })).toEqual({});
  expect(wornExtrasOf('x')).toEqual({});
});

test('drops an unknown dye color and keeps the rest', () => {
  expect(wornExtrasOf({ armorDye: { color: 'pink', endsAtMs: 5 }, weaponDye: { color: 'jade', endsAtMs: 7 }, weaponSkin: null }))
    .toEqual({ weaponSkin: null, weaponDye: { color: 'jade', endsAtMs: 7 } });
  expect(wornExtrasOf({ armorDye: { color: 'gold', endsAtMs: 1.5 } })).toEqual({});
});

test('reads all six pets, a known coat and "in camp" on a public look, and drops a newer server\'s unknown pet or coat (2.0.7)', async () => {
  for (const pet of PET_IDS) expect(publicLooksOf({ banner: null, pet })).toEqual({ banner: null, pet });
  expect(publicLooksOf({ banner: null, pet: 'owl', petCoat: 'snowy', petInCamp: true })).toEqual({ banner: null, pet: 'owl', petCoat: 'snowy', petInCamp: true });
  // A coat this client does not know, or another pet's coat, is dropped: the pet's own colors.
  expect(publicLooksOf({ banner: null, pet: 'winged-cat', petCoat: 'glitter' })).toEqual({ banner: null, pet: 'winged-cat' });
  expect(publicLooksOf({ banner: null, pet: 'winged-cat', petCoat: 'snowy' })).toEqual({ banner: null, pet: 'winged-cat' });
  // An unknown pet is no pet, and takes its coat and stay with it.
  expect(publicLooksOf({ banner: null, pet: 'dragon', petCoat: 'snowy', petInCamp: true })).toEqual({ banner: null, pet: null });
  // An older server sends neither key: they stay absent (null coat, not in camp), as a null coat and a false stay do.
  for (const raw of [{ banner: null, pet: 'tabby-cat' }, { banner: null, pet: 'tabby-cat', petCoat: null, petInCamp: false }, { banner: null, pet: 'tabby-cat', petInCamp: 'yes' }]) {
    expect(Object.keys(publicLooksOf(raw)!)).toEqual(['banner', 'pet']);
  }
  // The world read carries them through.
  const actor = { ...worldFixture.actors[0], looks: { banner: null, pet: 'winged-cat', petCoat: 'rose', petInCamp: true, ignored: 'extra' } };
  const { client } = api(table => table === 'world_revision' ? json({ revision: '1', server_now_ms: 1, slot_index: 0, published_slot_index: null, latest_patch: null })
    : table === 'world_actor_reads' ? json([{ gladiator_id: ASTER, actor }]) : json([]));
  expect((await readWorld(client)).actors[0].looks).toEqual({ banner: null, pet: 'winged-cat', petCoat: 'rose', petInCamp: true });
});

test('reads the owner\'s pets: each pet\'s words, a coat only while owned, and whether the pet stays in camp (2.0.7)', () => {
  const owned = ['winged-cat', 'owl', 'coat:winged-cat:rose', 'coat:owl:snowy', 'coat:owl:glitter'];
  const looks = ownerLooksOf({ banner: null, pet: 'winged-cat', owned, bagSlotsBought: 0, petStays: true, pets: {
    'winged-cat': { name: 'Mochi', lines: ['Mrrow.', ' padded ', 'a\u202Eb'], coat: 'rose' },
    owl: { name: 'Hoot', lines: [], coat: 'snowy' },
    // A coat no longer owned reads as the pet's own colors.
    'tabby-cat': { name: null, lines: ['That was my seat.'], coat: 'ink' },
    // A newer server's pet and a malformed entry are dropped.
    dragon: { name: 'Smaug', lines: [], coat: null }, 'camp-dog': 'junk',
  } })!;
  expect(looks.pet).toBe('winged-cat');
  expect(looks.owned).toEqual(['winged-cat', 'owl', 'coat:winged-cat:rose', 'coat:owl:snowy']);
  expect(looks.petStays).toBe(true);
  expect(looks.pets).toEqual({ 'winged-cat': { name: 'Mochi', lines: ['Mrrow.'], coat: 'rose' }, owl: { name: 'Hoot', lines: [], coat: 'snowy' },
    'tabby-cat': { name: null, lines: ['That was my seat.'], coat: null } });
  // An unowned cat is not worn.
  expect(ownerLooksOf({ banner: null, pet: 'tabby-cat', owned, bagSlotsBought: 0 })!.pet).toBeNull();
  // An older server: neither key, so they stay absent (Comes along, no words).
  const older = ownerLooksOf({ banner: null, pet: null, owned: [], bagSlotsBought: 0 })!;
  expect(older).not.toHaveProperty('petStays');
  expect(older).not.toHaveProperty('pets');
  expect(ownerLooksOf({ banner: null, pet: null, owned: [], bagSlotsBought: 0, petStays: 'no', pets: [] })).toEqual({ banner: null, pet: null, owned: [], bagSlotsBought: 0 });
});

test('reads the dye stock: unused counts and running ends', () => {
  expect(dyeStockOf({ unused: { gold: 2, silver: 1, pink: 4, jade: 0, blue: -1 }, running: { gold: 9000, jade: 'x', pink: 1 } }))
    .toEqual({ unused: { gold: 2, silver: 1 }, running: { gold: 9000 } });
  expect(dyeStockOf(undefined)).toBeUndefined();
  expect(dyeStockOf(null)).toBeUndefined();
  expect(ownerLooksOf({ banner: null, owned: [], dyes: { unused: { gold: 2 }, running: {} } })!.dyes).toEqual({ unused: { gold: 2 }, running: {} });
});
