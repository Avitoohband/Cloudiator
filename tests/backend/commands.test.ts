import { expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { COMMAND_KINDS, RECEIPTED_KINDS, handleCommand, parseCommand, type CommandDependencies } from '../../supabase/functions/_shared/backend/commands.ts';
import { ACTION_CAP_SQLSTATE, createDatabase, prepareBuild, prepareBuyBack, prepareItemSale } from '../../supabase/functions/_shared/backend/database.ts';
import { statusFor } from '../../supabase/functions/_shared/backend/http.ts';
import { PET_LOOKS, SEASON_REWARDS, type ApiErrorCode } from '../../supabase/functions/_shared/contracts/commands.ts';
import { PET_COATS, PET_IDS } from '../../supabase/functions/_shared/domain/pets.ts';
import { marketErrorText } from '../../src/features/market/market-text';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { POTION_BUY_LIMIT, POTION_STACK } from '../../supabase/functions/_shared/domain/potions.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import type { Appearance } from '../../supabase/functions/_shared/domain/appearance.ts';
import { ownerFixture } from '../fixtures/domain.ts';

const operationId = '8d2f0216-c41a-4056-89aa-8f0c1da612e0';
const create = { kind: 'create-character', operationId, name: 'Avi Fighter', classId: 'guardian',
  allocation: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 } };

const seasonDay = { kind: 'claim-season-day' as const, operationId, seasonId: operationId, gladiatorId: operationId };
const seasonReward = { ...seasonDay, kind: 'claim-season-reward' as const, milestoneId: 'oak-banner' as const };

it('allows Hard on ordinary dated dungeon parties and rejects it on both raid sites', () => {
  const party = { kind: 'create-dungeon-party', operationId, slotIndex: 301, targetGladiatorId: operationId };
  const hardDungeon = { ...party, dungeonId: 'ashvault-foundry', dungeonMode: 'challenge', difficulty: 'hard' };
  expect(parseCommand(hardDungeon)).toEqual(hardDungeon);
  for (const raid of [{ ...party, dungeonId: 'ironwake-redoubt' },
    { ...party, dungeonId: 'cinder-aerie', dungeonMode: 'standard' }, { ...party, dungeonId: 'cinder-aerie', dungeonMode: 'challenge' }]) {
    expect(parseCommand(raid)).toEqual(raid);
    for (const difficulty of ['hard', 'normal', null, undefined]) {
      expect(parseCommand({ ...raid, difficulty })).toBeNull();
    }
  }
});

it('accepts only exact Season pass claim shapes and counts both actions against the receipt budget', () => {
  for (const command of [seasonDay, seasonReward]) {
    expect(parseCommand(command)).toEqual(command);
    expect(RECEIPTED_KINDS).toContain(command.kind);
    for (const extra of [{ ownerId: operationId }, { utcDay: '2026-12-02' }, { claimedDays: 21 }, { sku: 'ember-hound' }]) {
      expect(parseCommand({ ...command, ...extra })).toBeNull();
    }
    for (const key of ['seasonId', 'gladiatorId', 'operationId']) {
      expect(parseCommand({ ...command, [key]: 'invalid' })).toBeNull();
    }
  }
  expect(parseCommand({ ...seasonReward, milestoneId: 'unknown-reward' })).toBeNull();
  expect(parseCommand({ ...seasonDay, milestoneId: 'oak-banner' })).toBeNull();
});

it('admits the Christmas deer as a Season pass reward claim and as a worn pet, never as a banner (2.0.2, SQL56)', () => {
  expect(SEASON_REWARDS).toEqual(['oak-banner', 'pine-banner', 'winter-supporter', 'ember-banner', 'skin:frostbell-legionary', 'ember-hound',
    'christmas-deer']);
  expect(PET_LOOKS).toEqual(['none', 'camp-dog', 'ember-hound', 'christmas-deer', 'winged-cat', 'tabby-cat', 'owl']);
  const deer = { ...seasonReward, milestoneId: 'christmas-deer' };
  expect(parseCommand(deer)).toEqual(deer);
  const wear = { kind: 'set-looks', operationId, pet: 'christmas-deer' };
  expect(parseCommand(wear)).toEqual(wear);
  expect(parseCommand({ kind: 'set-looks', operationId, banner: 'christmas-deer' })).toBeNull();
  expect(parseCommand({ ...wear, pet: 'christmas-reindeer' })).toBeNull();
});

// Patch 2.0.2 (SQL58): the Winter pass's title and skin are reward claims; neither is a look the Looks command accepts.
it('admits Winter Supporter and the Frostbell Legionary as Season pass reward claims (2.0.2, SQL58)', () => {
  for (const milestoneId of ['winter-supporter', 'skin:frostbell-legionary']) {
    const claim = { ...seasonReward, milestoneId };
    expect(parseCommand(claim), milestoneId).toEqual(claim);
    expect(parseCommand({ kind: 'set-looks', operationId, banner: milestoneId }), milestoneId).toBeNull();
    expect(parseCommand({ kind: 'set-looks', operationId, pet: milestoneId }), milestoneId).toBeNull();
  }
  for (const milestoneId of ['frostbell-legionary', 'skin:saturnalia-reveler', 'skin:frostbell-legionary ', 'title:winter-supporter']) {
    expect(parseCommand({ ...seasonReward, milestoneId }), milestoneId).toBeNull();
  }
});

it('routes a Season pass claim to its RPC only after the verified actor passes the rate limit', async () => {
  const fetches: { name: string; body: unknown }[] = [];
  const value = { seasonId: seasonDay.seasonId, milestoneId: seasonReward.milestoneId };
  const answer = { ok: true, receiptId: operationId, value };
  let rpcError: string | null = null;
  const client = createClient('https://db.example', 'test-key', { auth: { persistSession: false }, global: {
    fetch: async (url, init) => {
      fetches.push({ name: new URL(String(url)).pathname.split('/').at(-1)!, body: JSON.parse(String(init?.body)) });
      return rpcError ? Response.json({ code: rpcError, message: 'test error' }, { status: 400 }) : Response.json(answer);
    },
  } });
  const database = createDatabase(client);
  const actor = { userId: 'b5838cf6-ef3d-4a88-9b12-be9dac5cb33e' };
  const command = { ...seasonReward, operationId: operationId.toUpperCase(), gladiatorId: operationId.toUpperCase() };
  const routed = { ...deps, verifyActor: async () => actor, database: { ...deps.database,
    seasonPassCommand: database.seasonPassCommand, consumeRateLimit: async () => null,
  } };
  const response = await handleCommand(req(command), routed);
  expect([response.status, await response.json()]).toEqual([200, answer]);
  expect(fetches).toEqual([{ name: 'season_pass_command', body: { actor_id: actor.userId,
    operation_id: operationId, input: { command: seasonReward } } }]);
  rpcError = ACTION_CAP_SQLSTATE;
  expect(await database.seasonPassCommand(actor, seasonDay)).toEqual({ ok: false, code: 'action-limit' });
  rpcError = '40001';
  expect(await database.seasonPassCommand(actor, seasonDay)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  const count = fetches.length;
  expect((await handleCommand(req(command), { ...routed, database: { ...routed.database, consumeRateLimit: async () => 300 } })).status).toBe(429);
  expect(fetches).toHaveLength(count);
});

const itemCommands = [
  { kind: 'drink-stamina-potion' as const, operationId },
  { kind: 'salvage-item' as const, operationId, itemId: operationId },
  { kind: 'forge-upgrade' as const, operationId, itemId: operationId },
];
const potionBuildCommand = { kind: 'queue-build' as const, operationId, expectedVersion: 1,
  classId: ownerFixture.currentBuild.classId, stance: ownerFixture.currentBuild.stance,
  allocation: ownerFixture.currentBuild.allocations, equipment: ownerFixture.currentBuild.equipment };

it('accepts the three item commands with exactly their fields (2.0 items)', () => {
  for (const command of itemCommands) {
    expect(parseCommand(command)).toEqual(command);
    for (const extra of [{ quantity: 1 }, { gladiatorId: operationId }, { upgrade: 1 }]) expect(parseCommand({ ...command, ...extra })).toBeNull();
    expect(parseCommand({ ...command, operationId: 'bad' })).toBeNull();
  }
  expect(parseCommand({ ...itemCommands[0], itemId: operationId })).toBeNull();
  for (const command of itemCommands.slice(1)) {
    for (const itemId of [undefined, null, 1, 'not-a-uuid']) expect(parseCommand({ ...command, itemId })).toBeNull();
    expect(parseCommand({ ...command, itemId: operationId.toUpperCase() })).not.toBeNull();
  }
});

it('accepts queue-build with or without a health-potion share of 0, 25, 40 or 60 (battle plan)', () => {
  expect(parseCommand(potionBuildCommand)).toEqual(potionBuildCommand);
  for (const healthPotionBelow of [0, 25, 40, 60]) {
    const command = { ...potionBuildCommand, healthPotionBelow };
    expect(parseCommand(command)).toEqual(command);
    expect(parseCommand({ ...command, gladiatorId: operationId })).toBeNull();
  }
  for (const healthPotionBelow of [50, -1, 25.5, '40', null, undefined, true]) expect(parseCommand({ ...potionBuildCommand, healthPotionBelow })).toBeNull();
});

it('accepts only the three target priorities on the canonical build command', () => {
  for (const targetPriority of ['lowest-health', 'hardest-hitter', 'fastest-attacker']) {
    const command = { ...potionBuildCommand, targetPriority, healthPotionBelow: 60, freeReset: true };
    expect(parseCommand(command)).toEqual(command);
    expect(parseCommand({ ...command, targetId: operationId })).toBeNull();
  }
  for (const targetPriority of ['boss', 'Fastest attacker', null, undefined, 1, { enemy: 'wolf' }]) {
    expect(parseCommand({ ...potionBuildCommand, targetPriority })).toBeNull();
  }
});

// 2.0 balance Task 15 (ruling R12): queue-build takes the free reset, exactly true, alone and together with the health-potion share.
it('accepts queue-build with freeReset: true, alone and with a health-potion share, and nothing else for it (free reset)', () => {
  const reset = { ...potionBuildCommand, freeReset: true as const };
  expect(parseCommand(reset)).toEqual(reset);
  for (const healthPotionBelow of [0, 25, 40, 60]) {
    const both = { ...reset, healthPotionBelow };
    expect(parseCommand(both)).toEqual(both);
    expect(parseCommand({ ...both, gladiatorId: operationId })).toBeNull();
    expect(parseCommand({ ...both, healthPotionBelow: 50 })).toBeNull();
  }
  for (const freeReset of [false, 1, 'true', null, undefined, {}]) {
    expect(parseCommand({ ...potionBuildCommand, freeReset })).toBeNull();
    expect(parseCommand({ ...potionBuildCommand, freeReset, healthPotionBelow: 40 })).toBeNull();
  }
  expect(parseCommand({ ...reset, freeReset: true, extra: true })).toBeNull();
});

it('accepts buy-shop of a potion for 1 to 10, the purchase limit, not the stack of 999 (potions, SQL60)', () => {
  expect([POTION_BUY_LIMIT, POTION_STACK]).toEqual([10, 999]);
  for (const catalogId of ['stamina-potion', 'health-potion']) {
    for (const quantity of [1, POTION_BUY_LIMIT]) {
      const command = { kind: 'buy-shop', operationId, catalogId, catalogVersion: 'v1', quantity };
      expect(parseCommand(command)).toEqual(command);
    }
    for (const quantity of [0, 11, 999, 1.5, '1']) expect(parseCommand({ kind: 'buy-shop', operationId, catalogId, catalogVersion: 'v1', quantity })).toBeNull();
    expect(parseCommand({ kind: 'buy-shop', operationId, catalogId, catalogVersion: 'v2', quantity: 1 })).toBeNull();
  }
});

it('routes each item command to its own database call with the verified actor after the rate charge (2.0 items)', async () => {
  const calls: unknown[] = [];
  const values = [{ staminaBefore: 64, staminaAfter: 94, drunkToday: 1, nextGameDayAtMs: 14_400_000 },
    { itemId: operationId, salvage: 2, salvageOwned: 5 }, { itemId: operationId, upgrade: 2, salvageSpent: 4, salvageLeft: 1 }];
  let limited = false;
  const recordCall = (method: string, value: unknown) => async (actor: unknown, command: unknown) => {
    calls.push({ method, actor, command }); return { ok: true as const, receiptId: operationId, value };
  };
  const routed = { ...deps, database: { ...deps.database,
    consumeRateLimit: async (actor: unknown, creation: boolean) => { calls.push({ rate: actor, creation }); return limited ? 500 : null; },
    drinkStaminaPotion: recordCall('drinkStaminaPotion', values[0]), salvageItem: recordCall('salvageItem', values[1]), forgeUpgrade: recordCall('forgeUpgrade', values[2]),
  } };
  for (const [i, command] of itemCommands.entries()) {
    const response = await handleCommand(req(command), routed as CommandDependencies);
    expect([response.status, await response.json()]).toEqual([200, { ok: true, receiptId: operationId, value: values[i] }]);
  }
  expect(calls).toEqual(itemCommands.flatMap((command, i) => [{ rate: { userId: operationId }, creation: false },
    { method: ['drinkStaminaPotion', 'salvageItem', 'forgeUpgrade'][i], actor: { userId: operationId }, command }]));
  calls.length = 0; limited = true;
  for (const command of itemCommands) expect((await handleCommand(req(command), routed as CommandDependencies)).status).toBe(429);
  expect(calls).toEqual(Array(3).fill({ rate: { userId: operationId }, creation: false }));
});
const deps: CommandDependencies = { allowedOrigins: ['http://127.0.0.1:3000'], verifyActor: async () => ({ userId: operationId }),
  database: { plan: async () => ({ ok: false, code: 'unavailable' }), inventory: async () => ({ ok: false, code: 'unavailable' }), consumeRateLimit: async () => null, createGladiator: async () => ({ ok: true, receiptId: operationId, value: { gladiatorId: operationId } }),
    market: async () => ({ ok: false, code: 'unavailable' }), setTournamentOptIn: async () => ({ ok: false, code: 'unavailable' }),
    changeAppearance: async () => ({ ok: false, code: 'unavailable' }), wearTitle: async () => ({ ok: false, code: 'unavailable' }), readMessage: async () => ({ ok: false, code: 'unavailable' }),
    seeNotifications: async () => ({ ok: false, code: 'unavailable' }),
    sendFeedback: async () => ({ ok: false, code: 'unavailable' }), buyBack: async () => ({ ok: false, code: 'unavailable' }),
    claimDailyReward: async () => ({ ok: false, code: 'unavailable' }),
    claimWelcomeGift: async () => ({ ok: false, code: 'unavailable' }),
    claimGift: async () => ({ ok: false, code: 'unavailable' }),
    seasonPassCommand: async () => ({ ok: false, code: 'unavailable' }),
    drinkStaminaPotion: async () => ({ ok: false, code: 'unavailable' }), salvageItem: async () => ({ ok: false, code: 'unavailable' }),
    forgeUpgrade: async () => ({ ok: false, code: 'unavailable' }), buyBagSlots: async () => ({ ok: false, code: 'unavailable' }),
    redeemCoupon: async () => ({ ok: false, code: 'unavailable' }), setLooks: async () => ({ ok: false, code: 'unavailable' }),
    supporterShopRead: async () => ({ ok: false, code: 'not-found' }),
    friendsCommand: async () => ({ ok: false, code: 'unavailable' }), friendsRead: async () => ({ ok: false, code: 'unavailable' }),
    dungeonPartyCommand: async () => ({ ok: false, code: 'unavailable' }), dungeonPartiesRead: async () => ({ ok: false, code: 'unavailable' }) } };
function req(body: unknown, origin = 'http://127.0.0.1:3000') { return new Request('http://local', { method: 'POST',
  headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); }

it('routes Supporter shop and Deep reads and the Deep plan under the verified actor', async () => {
  const requests: { method: string; body: unknown }[] = [];
  const projection = { checkout_enabled: false, catalog: [], orders: [] };
  const deep = { ok: true, value: { slotIndex: 4, weekStartMs: 0, attemptUsed: false, booking: null } };
  const plan = { kind: 'plan-deep', operationId, slotIndex: 4, depth: 15 };
  const receipt = { ok: true, receiptId: operationId, value: { slotIndex: 4, depth: 15, version: 1, status: 'planned' } };
  const client = createClient('http://local.supabase.test', 'service-role-test-only', {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const method = new URL(String(input)).pathname.split('/').at(-1)!;
      requests.push({ method, body: JSON.parse(String(init?.body)) });
      return Response.json(method === 'supporter_shop_v2' ? projection
        : method === 'deep_read' ? deep : method === 'deep_command' ? receipt : null);
    } },
  });
  const routed = { ...deps, database: createDatabase(client) };
  const result = await handleCommand(req({ kind: 'read-supporter-shop' }), routed);
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual({ ok: true, value: projection });
  const forged = await handleCommand(req({ kind: 'read-supporter-shop', actorId: crypto.randomUUID() }), routed);
  expect(forged.status).toBe(400);
  const deepRead = await handleCommand(req({ kind: 'read-deep' }), routed);
  expect([deepRead.status, await deepRead.json()]).toEqual([200, deep]);
  expect((await handleCommand(req({ kind: 'read-deep', actorId: crypto.randomUUID() }), routed)).status).toBe(400);
  const saved = await handleCommand(req(plan), routed);
  expect([saved.status, await saved.json()]).toEqual([200, receipt]);
  expect(requests).toEqual([
    { method: 'consume_command_rate', body: { actor_id: operationId, is_creation: false } },
    { method: 'supporter_shop_v2', body: { actor_id: operationId } },
    { method: 'consume_command_rate', body: { actor_id: operationId, is_creation: false } },
    { method: 'consume_command_rate', body: { actor_id: operationId, is_creation: false } },
    { method: 'deep_read', body: { actor_id: operationId } },
    { method: 'consume_command_rate', body: { actor_id: operationId, is_creation: false } },
    { method: 'consume_command_rate', body: { actor_id: operationId, is_creation: false } },
    { method: 'deep_command', body: { actor_id: operationId, operation_id: operationId, input: plan } },
  ]);
});

it('still accepts a BOM-prefixed command exactly like the original JSON reader (Round 2 Info)', async () => {
  const command = { kind: 'create-character', operationId, name: 'BOM Fighter', classId: 'guardian', allocation: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 } };
  const response = await handleCommand(new Request(req(command), { body: '\uFEFF' + JSON.stringify(command) }), deps);
  expect(response.status).toBe(200); expect(await response.json()).toEqual({ ok: true, receiptId: operationId, value: { gladiatorId: operationId } });
});

it('rejects missing identity before any command executes', async () => {
  const response = await handleCommand(new Request('http://local', { method: 'POST', body: '{}' }), {
    allowedOrigins: ['http://127.0.0.1:3000'],
    verifyActor: async () => { throw new Error('unauthenticated'); },
    database: { plan: async () => { throw new Error('must not execute'); }, inventory: async () => { throw new Error('must not execute'); }, consumeRateLimit: async () => null, createGladiator: async () => { throw new Error('must not execute'); },
      market: async () => { throw new Error('must not execute'); }, setTournamentOptIn: async () => { throw new Error('must not execute'); },
      changeAppearance: async () => { throw new Error('must not execute'); }, wearTitle: async () => { throw new Error('must not execute'); }, readMessage: async () => { throw new Error('must not execute'); },
      seeNotifications: async () => { throw new Error('must not execute'); },
      sendFeedback: async () => { throw new Error('must not execute'); }, buyBack: async () => { throw new Error('must not execute'); },
      claimDailyReward: async () => { throw new Error('must not execute'); },
      claimWelcomeGift: async () => { throw new Error('must not execute'); },
      claimGift: async () => { throw new Error('must not execute'); },
      seasonPassCommand: async () => { throw new Error('must not execute'); },
      drinkStaminaPotion: async () => { throw new Error('must not execute'); }, salvageItem: async () => { throw new Error('must not execute'); },
      forgeUpgrade: async () => { throw new Error('must not execute'); }, buyBagSlots: async () => { throw new Error('must not execute'); },
      redeemCoupon: async () => { throw new Error('must not execute'); }, setLooks: async () => { throw new Error('must not execute'); },
      supporterShopRead: async () => { throw new Error('must not execute'); },
      friendsCommand: async () => { throw new Error('must not execute'); }, friendsRead: async () => { throw new Error('must not execute'); },
      dungeonPartyCommand: async () => { throw new Error('must not execute'); }, dungeonPartiesRead: async () => { throw new Error('must not execute'); } },
  });
  expect(response.status).toBe(401);
  expect(await response.json()).toEqual({ ok: false, code: 'unauthenticated' });
});

it('strictly rejects extra authority, malformed discriminants, UUIDs and fractional allocations', () => {
  for (const body of [null, [], {}, { ...create, ownerId: operationId }, { ...create, owned: [] }, { ...create, kind: 'constructor' },
    { ...create, operationId: 'bad' }, { ...create, name: '  Avi  ' }, { ...create, name: '<script>' },
    { ...create, allocation: { ...create.allocation, strength: 1.5 } }, { ...create, allocation: { ...create.allocation, strength: 1e100 } },
    { ...create, allocation: { ...create.allocation, extra: 0 } }]) expect(parseCommand(body)).toBeNull();
  expect(parseCommand(create)).toEqual(create);
  expect(parseCommand({ ...create, name: '_Avi-' })).not.toBeNull();
});

it('accepts create-character with or without a valid appearance and refuses an invalid one', () => {
  const appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
  expect(parseCommand(create)).toEqual(create);
  expect(parseCommand({ ...create, appearance })).toEqual({ ...create, appearance });
  for (const body of ['male', 'female']) for (const hair of ['short', 'long', 'ponytail', 'bald'])
    expect(parseCommand({ ...create, appearance: { body, hair, skin: 0, hairColor: 0, cloth: 0 } })).not.toBeNull();
  expect(parseCommand({ ...create, appearance: { ...appearance, skin: 4, hairColor: 0, cloth: 0 } })).not.toBeNull();
  const { cloth: _cloth, ...missing } = appearance;
  for (const bad of [null, undefined, 'female', 0, [], [appearance], {}, missing, { ...appearance, skin: 5 }, { ...appearance, skin: -1 },
    { ...appearance, cloth: 12 }, { ...appearance, cloth: -1 }, { ...appearance, hairColor: 6 }, { ...appearance, hairColor: 1.5 },
    { ...appearance, skin: '1' }, { ...appearance, hair: 'mohawk' }, { ...appearance, body: 'other' }, { ...appearance, extra: 1 }])
    expect(parseCommand({ ...create, appearance: bad }), JSON.stringify(bad)).toBeNull();
  // The optional key must still be exact: no other extra authority rides along with a valid look.
  expect(parseCommand({ ...create, appearance, ownerId: operationId })).toBeNull();
  // Other commands never accept a look.
  expect(parseCommand({ kind: 'cancel-build', operationId, expectedVersion: 1, appearance })).toBeNull();
});

it('refuses an invalid appearance over HTTP and never reaches creation', async () => {
  let created: unknown = null;
  const spy: CommandDependencies = { ...deps, database: { ...deps.database, createGladiator: async (_actor, command) => { created = command; return { ok: true, receiptId: operationId, value: { gladiatorId: operationId } }; } } };
  const bad = await handleCommand(req({ ...create, appearance: { body: 'female', hair: 'mohawk', skin: 1, hairColor: 1, cloth: 1 } }), spy);
  expect(bad.status).toBe(400);
  expect(await bad.json()).toEqual({ ok: false, code: 'invalid' });
  expect(created).toBeNull();
  const appearance = { body: 'male', hair: 'bald', skin: 2, hairColor: 4, cloth: 8 };
  const good = await handleCommand(req({ ...create, appearance }), spy);
  expect(good.status).toBe(200);
  expect(created).toEqual({ ...create, appearance });
  created = null;
  expect((await handleCommand(req(create), spy)).status).toBe(200);
  expect(created).toEqual(create);
});

it('passes a creation source outside the canonical command to the database', async () => {
  const calls: unknown[] = [];
  const spy: CommandDependencies = { ...deps, database: { ...deps.database,
    createGladiator: async (_actor, command, sourceCode) => {
      calls.push([command, sourceCode]);
      return { ok: true, receiptId: operationId, value: { gladiatorId: operationId } };
    },
  } };
  for (const sourceCode of ['yt-trailer', 'abc-unknown', 'yt-trailer\n', 'ig--bio', 'a'.repeat(41), 1, { code: 'ig-bio' }]) {
    const response = await handleCommand(req({ ...create, sourceCode }), spy);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, receiptId: operationId, value: { gladiatorId: operationId } });
  }
  expect(calls).toEqual([
    [create, 'yt-trailer'], [create, 'abc-unknown'], [create, undefined], [create, undefined], [create, undefined], [create, undefined], [create, undefined],
  ]);
  expect(parseCommand({ ...create, sourceCode: 'yt-trailer' })).toBeNull();
  expect((await handleCommand(req({ ...create, sourceCode: 'yt-trailer', ownerId: operationId }), spy)).status).toBe(400);
  expect((await handleCommand(req({ kind: 'presence', operationId, sourceCode: 'yt-trailer' }), spy)).status).toBe(400);
  expect(calls).toHaveLength(7);
});

// Change look (2026-10-28): the free, unlimited look change of the player's own gladiator.
const look: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
const change = { kind: 'change-appearance' as const, operationId, appearance: look };

it('accepts change-appearance only with exactly a valid look and no other key', () => {
  expect(parseCommand(change)).toEqual(change);
  for (const body of ['male', 'female']) for (const hair of ['short', 'long', 'ponytail', 'bald'])
    expect(parseCommand({ ...change, appearance: { body, hair, skin: 0, hairColor: 0, cloth: 0 } })).not.toBeNull();
  expect(parseCommand({ ...change, appearance: { ...look, skin: 4, hairColor: 0, cloth: 0 } })).not.toBeNull();
  const { cloth: _cloth, ...missing } = look;
  // Every refused look of the creation command, plus the ones only a change can send: no look at all.
  for (const bad of [null, undefined, 'female', 0, true, [], [look], {}, missing, { ...look, skin: 5 }, { ...look, skin: -1 },
    { ...look, cloth: 12 }, { ...look, cloth: -1 }, { ...look, hairColor: 6 }, { ...look, hairColor: 1.5 }, { ...look, skin: 1e100 },
    { ...look, skin: '1' }, { ...look, cloth: null }, { ...look, hair: 'mohawk' }, { ...look, body: 'other' }, { ...look, body: 'Male' },
    { ...look, extra: 1 }, { ...look, ownerId: operationId }])
    expect(parseCommand({ ...change, appearance: bad }), JSON.stringify(bad)).toBeNull();
  const { appearance: _appearance, ...withoutLook } = change;
  expect(parseCommand(withoutLook)).toBeNull();
  // The command names no gladiator and carries no other authority: the actor is the verified session's.
  for (const extra of [{ ownerId: operationId }, { gladiatorId: operationId }, { name: 'Avi Fighter' }, { expectedVersion: 1 }, { price: 0 }])
    expect(parseCommand({ ...change, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ ...change, operationId: 'bad' })).toBeNull();
  expect(parseCommand({ ...change, operationId: undefined })).toBeNull();
  // A look rides only on the commands that own it.
  expect(parseCommand({ kind: 'set-tournament-opt-in', operationId, enabled: true, appearance: look })).toBeNull();
});

it('routes change-appearance to its own transaction with the verified actor and the parsed command only', async () => {
  const calls: unknown[] = [];
  const results = [{ ok: true as const, receiptId: operationId, value: { appearance: look, receivedAtMs: 7 } },
    { ok: false as const, code: 'not-found' as const }, { ok: false as const, code: 'conflict' as const }];
  const never = (what: string) => async () => { throw new Error(`a look change must not reach ${what}`); };
  const routed = { ...deps, database: { ...deps.database, plan: never('planning'), inventory: never('the inventory'), market: never('the market'),
    createGladiator: never('creation'), setTournamentOptIn: never('the opt-in'),
    changeAppearance: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return results.shift()!; } } };
  const saved = await handleCommand(req(change), routed);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ ok: true, receiptId: operationId, value: { appearance: look, receivedAtMs: 7 } });
  // An account with no gladiator has nothing to change; a reused operation id with another look is a conflict.
  const none = await handleCommand(req(change), routed);
  expect(none.status).toBe(404);
  expect(await none.json()).toEqual({ ok: false, code: 'not-found' });
  expect((await handleCommand(req(change), routed)).status).toBe(409);
  expect(calls).toEqual(Array(3).fill({ actor: { userId: operationId }, command: change }));
  // An invalid look (or a command with extra authority) is refused at the boundary and never reaches the transaction.
  for (const bad of [{ ...change, appearance: { ...look, hair: 'mohawk' } }, { ...change, gladiatorId: operationId }, { kind: 'change-appearance', operationId }]) {
    const refused = await handleCommand(req(bad), routed);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, code: 'invalid' });
  }
  expect(calls).toHaveLength(3);
});

const wearCommand = { kind: 'wear-title' as const, operationId, titleId: 'pathfinder' as string | null };

it('accepts wear-title only with exactly a 1.7 title id or null', () => {
  expect(parseCommand(wearCommand)).toEqual(wearCommand);
  expect(parseCommand({ ...wearCommand, titleId: null })).toEqual({ ...wearCommand, titleId: null });
  // Patch 1.7.1: the hand-given titles are catalog ids too, so a holder can put one back on (the database refuses anyone else).
  // Patch 2.0.1 adds Quality Evaluation Lead.
  for (const given of ['game-master', 'high-ground', 'quality-evaluation-lead']) expect(parseCommand({ ...wearCommand, titleId: given })).toEqual({ ...wearCommand, titleId: given });
  for (const bad of ['outfitter', 'Pathfinder', '', 7, true, [], {}, ['pathfinder'], undefined])
    expect(parseCommand({ ...wearCommand, titleId: bad }), JSON.stringify(bad)).toBeNull();
  const { titleId: _titleId, ...missing } = wearCommand;
  expect(parseCommand(missing)).toBeNull();
  for (const extra of [{ gladiatorId: operationId }, { ownerId: operationId }, { expectedVersion: 1 }])
    expect(parseCommand({ ...wearCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ ...wearCommand, operationId: 'bad' })).toBeNull();
});

it('routes wear-title to its own transaction with the verified actor and the parsed command only', async () => {
  const calls: unknown[] = [];
  const results = [{ ok: true as const, receiptId: operationId, value: { titleId: 'pathfinder', receivedAtMs: 7 } },
    { ok: false as const, code: 'invalid' as const }, { ok: false as const, code: 'not-found' as const }];
  const never = (what: string) => async () => { throw new Error(`a title wear must not reach ${what}`); };
  const routed = { ...deps, database: { ...deps.database, plan: never('planning'), inventory: never('the inventory'), market: never('the market'),
    createGladiator: never('creation'), setTournamentOptIn: never('the opt-in'), changeAppearance: never('a look change'),
    wearTitle: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return results.shift()!; } } };
  const worn = await handleCommand(req(wearCommand), routed);
  expect(worn.status).toBe(200);
  expect(await worn.json()).toEqual({ ok: true, receiptId: operationId, value: { titleId: 'pathfinder', receivedAtMs: 7 } });
  expect((await handleCommand(req(wearCommand), routed)).status).toBe(400);
  expect((await handleCommand(req({ ...wearCommand, titleId: null }), routed)).status).toBe(404);
  expect(calls).toEqual([wearCommand, wearCommand, { ...wearCommand, titleId: null }].map(command => ({ actor: { userId: operationId }, command })));
  // An unknown id or a command with extra authority is refused at the boundary and never reaches the transaction.
  for (const bad of [{ ...wearCommand, titleId: 'outfitter' }, { ...wearCommand, gladiatorId: operationId }, { kind: 'wear-title', operationId }]) {
    const refused = await handleCommand(req(bad), routed);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, code: 'invalid' });
  }
  expect(calls).toHaveLength(3);
});

it('charges the command rate limit for a look change like any command, and answers a limit before any parsing', async () => {
  let reached = false;
  const limited = { ...deps, database: { ...deps.database, consumeRateLimit: async () => 900,
    changeAppearance: async () => { reached = true; return { ok: false as const, code: 'unavailable' as const }; } } };
  const answer = await handleCommand(req(change), limited);
  expect(answer.status).toBe(429);
  expect(await answer.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 900 });
  expect(reached).toBe(false);
});

// Messages (2026-10-28): marking a message read. It writes no receipt (as presence), so its answer carries none.
const readCommand = { kind: 'read-message' as const, operationId, messageId: 1 };

it('accepts read-message only with a positive safe integer message id and no other key', () => {
  expect(parseCommand(readCommand)).toEqual(readCommand);
  expect(parseCommand({ ...readCommand, messageId: 4242 })).not.toBeNull();
  expect(parseCommand({ ...readCommand, messageId: Number.MAX_SAFE_INTEGER })).not.toBeNull();
  for (const messageId of [0, -1, 1.5, 0.5, '1', '', null, undefined, true, [], [1], {}, NaN, Infinity, -Infinity, 2 ** 53, 1e100, 1e21])
    expect(parseCommand({ ...readCommand, messageId }), String(messageId)).toBeNull();
  const { messageId: _id, ...withoutId } = readCommand;
  expect(parseCommand(withoutId)).toBeNull();
  // The command names no account or other authority: the actor is the verified session's, and a read mark is that account's only.
  for (const extra of [{ ownerId: operationId }, { actorId: operationId }, { gladiatorId: operationId }, { userId: operationId }, { expectedVersion: 1 },
    { extra: 1 }, { readAtMs: 1 }, { read: true }]) expect(parseCommand({ ...readCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ ...readCommand, operationId: 'bad' })).toBeNull();
  expect(parseCommand({ ...readCommand, operationId: undefined })).toBeNull();
  // A message id rides only on the command that owns it.
  expect(parseCommand({ kind: 'cancel-build', operationId, expectedVersion: 1, messageId: 1 })).toBeNull();
  expect(parseCommand({ kind: 'presence', operationId, messageId: 1 })).toBeNull();
});

it('routes read-message to its own database call with the verified actor and the parsed command, and answers without a receipt', async () => {
  const calls: unknown[] = [];
  const results = [{ ok: true as const, value: { messageId: 1 } }, { ok: false as const, code: 'not-found' as const }];
  const never = (what: string) => async () => { throw new Error(`reading a message must not reach ${what}`); };
  const routed = { ...deps, database: { ...deps.database, plan: never('planning'), inventory: never('the inventory'), market: never('the market'),
    createGladiator: never('creation'), setTournamentOptIn: never('the opt-in'), changeAppearance: never('a look change'),
    readMessage: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return results.shift()!; } } };
  const read = await handleCommand(req(readCommand), routed);
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual({ ok: true, value: { messageId: 1 } });
  const missing = await handleCommand(req(readCommand), routed);
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual({ ok: false, code: 'not-found' });
  expect(calls).toEqual(Array(2).fill({ actor: { userId: operationId }, command: readCommand }));
  // An invalid id (or a command with extra authority) is refused at the boundary and never reaches the database.
  for (const bad of [{ ...readCommand, messageId: 0 }, { ...readCommand, ownerId: operationId }, { kind: 'read-message', operationId }]) {
    const refused = await handleCommand(req(bad), routed);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, code: 'invalid' });
  }
  expect(calls).toHaveLength(2);
});

it('charges the command rate limit for a read mark like any command, and answers a limit before any parsing', async () => {
  let reached = false;
  const limited = { ...deps, database: { ...deps.database, consumeRateLimit: async () => 900,
    readMessage: async () => { reached = true; return { ok: false as const, code: 'unavailable' as const }; } } };
  const answer = await handleCommand(req(readCommand), limited);
  expect(answer.status).toBe(429);
  expect(await answer.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 900 });
  expect(reached).toBe(false);
});

// Notifications (2026-10-28): marking the player's own results seen up to a time. Like a read mark it writes no receipt.
const seeCommand = { kind: 'see-notifications' as const, operationId, upToMs: 1_791_590_400_000 };

it('accepts see-notifications only with a non-negative safe integer time and no other key', () => {
  expect(parseCommand(seeCommand)).toEqual(seeCommand);
  for (const upToMs of [0, 1, 4242, Number.MAX_SAFE_INTEGER]) expect(parseCommand({ ...seeCommand, upToMs }), String(upToMs)).not.toBeNull();
  for (const upToMs of [-1, 1.5, 0.5, '1', '', null, undefined, true, [], [1], {}, NaN, Infinity, -Infinity, 2 ** 53, 1e100, 1e21])
    expect(parseCommand({ ...seeCommand, upToMs }), String(upToMs)).toBeNull();
  const { upToMs: _time, ...withoutTime } = seeCommand;
  expect(parseCommand(withoutTime)).toBeNull();
  // The command names no account: the actor is the verified session's, so a mark is always the caller's own.
  for (const extra of [{ ownerId: operationId }, { actorId: operationId }, { gladiatorId: operationId }, { userId: operationId }, { expectedVersion: 1 },
    { extra: 1 }, { seenMs: 1 }, { messageId: 1 }]) expect(parseCommand({ ...seeCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ ...seeCommand, operationId: 'bad' })).toBeNull();
  expect(parseCommand({ ...seeCommand, operationId: undefined })).toBeNull();
  // A time rides only on the command that owns it.
  expect(parseCommand({ kind: 'read-message', operationId, messageId: 1, upToMs: 1 })).toBeNull();
  expect(parseCommand({ kind: 'presence', operationId, upToMs: 1 })).toBeNull();
});

it('routes see-notifications to its own database call with the verified actor and the parsed command, and answers without a receipt', async () => {
  const calls: unknown[] = [];
  const results = [{ ok: true as const, value: { seenMs: 1_791_590_400_000 } }, { ok: false as const, code: 'unauthenticated' as const }];
  const never = (what: string) => async () => { throw new Error(`seeing notifications must not reach ${what}`); };
  const routed = { ...deps, database: { ...deps.database, plan: never('planning'), inventory: never('the inventory'), market: never('the market'),
    createGladiator: never('creation'), setTournamentOptIn: never('the opt-in'), changeAppearance: never('a look change'), readMessage: never('a message read'),
    seeNotifications: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return results.shift()!; } } };
  const seen = await handleCommand(req(seeCommand), routed);
  expect(seen.status).toBe(200);
  expect(await seen.json()).toEqual({ ok: true, value: { seenMs: 1_791_590_400_000 } });
  const refused = await handleCommand(req(seeCommand), routed);
  expect(refused.status).toBe(401);
  expect(await refused.json()).toEqual({ ok: false, code: 'unauthenticated' });
  expect(calls).toEqual(Array(2).fill({ actor: { userId: operationId }, command: seeCommand }));
  // A bad time (or a command with extra authority) is refused at the boundary and never reaches the database.
  for (const bad of [{ ...seeCommand, upToMs: -1 }, { ...seeCommand, ownerId: operationId }, { kind: 'see-notifications', operationId }]) {
    const invalid = await handleCommand(req(bad), routed);
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ ok: false, code: 'invalid' });
  }
  expect(calls).toHaveLength(2);
});

it('charges the command rate limit for seeing notifications like any command, and answers a limit before any parsing', async () => {
  let reached = false;
  const limited = { ...deps, database: { ...deps.database, consumeRateLimit: async () => 900,
    seeNotifications: async () => { reached = true; return { ok: false as const, code: 'unavailable' as const }; } } };
  const answer = await handleCommand(req(seeCommand), limited);
  expect(answer.status).toBe(429);
  expect(await answer.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 900 });
  expect(reached).toBe(false);
});

it('validates every discriminant and rejects invalid counts, prices, booleans and catalog IDs', () => {
  const commands = [
    { kind: 'edit-schedule', expectedVersion: 1, phase: 'morning', choice: { kind: 'expedition', expeditionId: 'woodland' } },
    { kind: 'queue-build', expectedVersion: 1, classId: 'duelist', stance: 'balanced', allocation: create.allocation,
      equipment: { weapon: null, offHand: null, head: null, body: null, feet: null } },
    { kind: 'cancel-build', expectedVersion: 1 }, { kind: 'buy-shop', catalogId: 'sword:1:common', catalogVersion: 'v1', quantity: 1 },
    { kind: 'sell-item', itemId: operationId, quantity: 1 }, { kind: 'discard-item', itemId: operationId, quantity: 1 },
    { kind: 'create-listing', itemId: operationId, price: 2 }, { kind: 'cancel-listing', listingId: operationId },
    { kind: 'buy-listing', listingId: operationId }, { kind: 'set-tournament-opt-in', enabled: false },
    { kind: 'edit-day-schedule', expectedVersion: 1, day: { morning: { kind: 'rest' }, afternoon: { kind: 'training' }, evening: { kind: 'arena' } } },
  ];
  for (const command of commands) {
    expect(parseCommand({ ...command, operationId })).not.toBeNull();
    expect(parseCommand({ ...command, operationId, ownerId: operationId })).toBeNull();
  }
  for (const command of [{ ...commands[0], expectedVersion: -1 }, { ...commands[0], choice: { kind: 'rest', expeditionId: 'woodland' } },
    { ...commands[2], expectedVersion: 1.5 }, { ...commands[3], quantity: 0 }, { ...commands[3], catalogId: 'missing' },
    { ...commands[3], quantity: Infinity }, { ...commands[4], quantity: 1.5 }, { ...commands[6], price: Number.MAX_SAFE_INTEGER + 1 },
    // Launch feedback: the lowest listing price is 2, so a price of 1 (or less) is invalid.
    { ...commands[6], price: 1 }, { ...commands[6], price: 0 },
    { ...commands[9], enabled: 'false' }]) expect(parseCommand({ ...command, operationId })).toBeNull();
});

// Launch feedback (2026-10-25): Arena is scheduled only in the evening, for both schedule kinds; the day command carries all three parts.
const arena = { kind: 'arena' };
const dayOf = (day: Record<string, unknown> = {}): Record<string, unknown> => ({ morning: { kind: 'rest' }, afternoon: { kind: 'training' }, evening: { kind: 'arena' }, ...day });
const editDay = (patch: Record<string, unknown> = {}) => ({ kind: 'edit-day-schedule', operationId, expectedVersion: 3, day: dayOf(), ...patch });
const editPart = (phase: string, choice: unknown) => ({ kind: 'edit-schedule', operationId, expectedVersion: 1, phase, choice });

it('refuses Arena in the morning and the afternoon for edit-schedule, and accepts it in the evening', () => {
  expect(parseCommand(editPart('morning', arena))).toBeNull();
  expect(parseCommand(editPart('afternoon', arena))).toBeNull();
  expect(parseCommand(editPart('evening', arena))).toEqual(editPart('evening', arena));
  // Every other choice stays open in every part.
  for (const phase of ['morning', 'afternoon', 'evening']) {
    for (const choice of [{ kind: 'training' }, { kind: 'rest' }, { kind: 'expedition', expeditionId: 'woodland' }]) {
      expect(parseCommand(editPart(phase, choice)), `${phase} ${choice.kind}`).toEqual(editPart(phase, choice));
    }
  }
});

it('parses edit-day-schedule with exactly the three parts and refuses Arena outside the evening', () => {
  expect(parseCommand(editDay())).toEqual(editDay());
  // A day with Arena only in the evening, and a day with no Arena at all, are both fine.
  expect(parseCommand(editDay({ day: dayOf({ evening: { kind: 'expedition', expeditionId: 'mountain' } }) }))).not.toBeNull();
  expect(parseCommand(editDay({ day: dayOf({ morning: { kind: 'training' }, evening: { kind: 'rest' } }) }))).not.toBeNull();
  // Arena in the morning or the afternoon refuses the whole day.
  expect(parseCommand(editDay({ day: dayOf({ morning: arena }) }))).toBeNull();
  expect(parseCommand(editDay({ day: dayOf({ afternoon: arena }) }))).toBeNull();
  expect(parseCommand(editDay({ day: { morning: arena, afternoon: arena, evening: arena } }))).toBeNull();
});

it.each(['wolf-den', 'raider-stronghold', 'troll-hall'])('accepts %s in the afternoon in both schedule forms', dungeonId => {
  const choice = { kind: 'dungeon', dungeonId };
  const part = editPart('afternoon', choice);
  const day = editDay({ day: dayOf({ afternoon: choice }) });
  expect(parseCommand(part)).toEqual(part);
  expect(parseCommand(day)).toEqual(day);
});

it.each(['morning', 'evening'])('rejects a dungeon in the %s in both schedule forms', phase => {
  const choice = { kind: 'dungeon', dungeonId: 'wolf-den' };
  expect(parseCommand(editPart(phase, choice))).toBeNull();
  expect(parseCommand(editDay({ day: dayOf({ [phase]: choice }) }))).toBeNull();
});

it.each([
  { kind: 'dungeon', dungeonId: 'dragon-lair' },
  { kind: 'dungeon', dungeonId: 'wolf-den', extra: true },
  { kind: 'dungeon', dungeonId: null },
  { kind: 'dungeon' },
])('rejects an invalid afternoon dungeon choice %j in both schedule forms', choice => {
  expect(parseCommand(editPart('afternoon', choice))).toBeNull();
  expect(parseCommand(editDay({ day: dayOf({ afternoon: choice }) }))).toBeNull();
});

it('refuses a day missing a part, with an extra key, or with a malformed part', () => {
  expect(parseCommand(editDay())).not.toBeNull(); // the complete day is the control for every refusal below
  for (const part of ['morning', 'afternoon', 'evening']) {
    const { [part]: _omitted, ...without } = dayOf();
    expect(parseCommand(editDay({ day: without })), `missing ${part}`).toBeNull();
    expect(parseCommand(editDay({ day: dayOf({ [part]: undefined }) })), `undefined ${part}`).toBeNull();
  }
  for (const day of [{ ...dayOf(), night: { kind: 'rest' } }, { ...dayOf(), extra: undefined }, {}, null, [], 'rest', 7,
    dayOf({ morning: { kind: 'sleep' } }), dayOf({ afternoon: { kind: 'expedition', expeditionId: 'missing' } }), dayOf({ afternoon: { kind: 'expedition' } }),
    dayOf({ morning: { kind: 'rest', expeditionId: 'woodland' } }), dayOf({ morning: { kind: 'rest', extra: 1 } }), dayOf({ morning: 'rest' }),
    dayOf({ morning: null }), dayOf({ morning: [] })]) expect(parseCommand(editDay({ day })), JSON.stringify(day)).toBeNull();
  // The day itself must be present, and the command carries no other authority.
  const { day: _day, ...withoutDay } = editDay();
  for (const body of [withoutDay, editDay({ ownerId: operationId }), editDay({ phase: 'morning' }), editDay({ choice: { kind: 'rest' } }),
    editDay({ gladiatorId: operationId }), editDay({ operationId: 'bad' }), editDay({ operationId: undefined })]) expect(parseCommand(body)).toBeNull();
});

it('checks the day command expected version like edit-schedule does', () => {
  for (const expectedVersion of [1, 2, Number.MAX_SAFE_INTEGER]) expect(parseCommand(editDay({ expectedVersion }))).not.toBeNull();
  for (const expectedVersion of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN, '1', null, undefined]) {
    expect(parseCommand(editDay({ expectedVersion })), String(expectedVersion)).toBeNull();
  }
  const { expectedVersion: _version, ...withoutVersion } = editDay();
  expect(parseCommand(withoutVersion)).toBeNull();
});

it('answers Arena outside the evening as invalid before any transaction, and routes a valid day to the planning transaction', async () => {
  const calls: unknown[] = [];
  const routed = { ...deps, database: { ...deps.database,
    plan: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return { ok: false as const, code: 'conflict' as const }; } } };
  for (const body of [editPart('morning', arena), editPart('afternoon', arena), editDay({ day: dayOf({ morning: arena }) }), editDay({ day: dayOf({ afternoon: arena }) })]) {
    const refused = await handleCommand(req(body), routed);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ ok: false, code: 'invalid' });
  }
  expect(calls).toEqual([]);
  for (const body of [editPart('evening', arena), editDay()]) {
    const answered = await handleCommand(req(body), routed);
    expect(answered.status).toBe(409);
    expect(await answered.json()).toEqual({ ok: false, code: 'conflict' });
  }
  expect(calls).toEqual([editPart('evening', arena), editDay()].map(command => ({ actor: { userId: operationId }, command })));
});

it('parses presence with its operation id and nothing else (Task 23.8)', () => {
  expect(parseCommand({ kind: 'presence', operationId })).toEqual({ kind: 'presence', operationId });
  for (const body of [{ kind: 'presence' }, { kind: 'presence', operationId: 'bad' }, { kind: 'presence', operationId, payload: 1 },
    { kind: 'presence', operationId, ownerId: operationId }]) expect(parseCommand(body)).toBeNull();
});

it('answers presence with ok after the rate check, writing nothing else (Task 23.8)', async () => {
  const calls: string[] = [];
  const refuse = (name: string) => async () => { calls.push(name); throw new Error('must not execute'); };
  const database = { consumeRateLimit: async (_: unknown, creation: boolean) => { calls.push(`rate:${creation}`); return null; },
    plan: refuse('plan'), inventory: refuse('inventory'), createGladiator: refuse('createGladiator'), market: refuse('market'),
    setTournamentOptIn: refuse('setTournamentOptIn'), changeAppearance: refuse('changeAppearance'), wearTitle: refuse('wearTitle'), readMessage: refuse('readMessage'),
    seeNotifications: refuse('seeNotifications') } as unknown as CommandDependencies['database'];
  const answer = await handleCommand(req({ kind: 'presence', operationId }), { ...deps, database });
  expect(answer.status).toBe(200);
  expect(answer.headers.get('Access-Control-Allow-Origin')).toBe('http://127.0.0.1:3000');
  expect(await answer.json()).toEqual({ ok: true });
  expect(calls).toEqual(['rate:false']);
  const limited = await handleCommand(req({ kind: 'presence', operationId }), { ...deps, database: { ...database, consumeRateLimit: async () => 900 } });
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 900 });
});

it('uses exact origin CORS and bounded streamed bodies', async () => {
  const good = await handleCommand(req(create), deps);
  expect(good.status).toBe(200);
  expect(good.headers.get('Access-Control-Allow-Origin')).toBe('http://127.0.0.1:3000');
  const bad = await handleCommand(req(create, 'https://evil.example'), deps);
  expect(bad.status).toBe(403);
  expect(bad.headers.has('Access-Control-Allow-Origin')).toBe(false);
  expect((await handleCommand(req({ padding: 'x'.repeat(20_000) }), deps)).status).toBe(413);
  expect((await handleCommand(new Request('http://local', { method: 'GET' }), deps)).status).toBe(405);
  const preflight = await handleCommand(new Request('http://local', { method: 'OPTIONS', headers: { Origin: 'http://127.0.0.1:3000' } }), deps);
  expect(preflight.status).toBe(204);
});

// Task 24.1 (plan Decision 9): every preflight is a billed function invocation, so the browser may cache the command
// preflight for two hours (Chrome's maximum). The exact-origin rule is unchanged: another origin gets no CORS grant at all.
it('lets the browser cache the command preflight for 7200 s, for the allowed origin only', async () => {
  const preflight = (origin?: string) => handleCommand(new Request('http://local', { method: 'OPTIONS',
    headers: { ...(origin ? { Origin: origin } : {}), 'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'authorization, apikey, content-type' } }), deps);
  const allowed = await preflight('http://127.0.0.1:3000');
  expect(allowed.status).toBe(204);
  expect(Object.fromEntries([...allowed.headers].filter(([name]) => name.startsWith('access-control-')))).toEqual({
    'access-control-allow-origin': 'http://127.0.0.1:3000', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info',
    'access-control-allow-methods': 'POST, OPTIONS', 'access-control-max-age': '7200' });
  expect(allowed.headers.get('Vary')).toBe('Origin');
  expect(await allowed.text()).toBe('');
  const refused = await preflight('https://evil.example');
  expect(refused.status).toBe(403);
  expect([...refused.headers].filter(([name]) => name.startsWith('access-control-'))).toEqual([]);
  // Without an Origin there is no CORS grant to cache either.
  const bare = await preflight();
  expect(bare.status).toBe(204);
  expect([...bare.headers].filter(([name]) => name.startsWith('access-control-'))).toEqual([]);
  // Only the preflight is cacheable: a command answer carries no Max-Age.
  expect((await handleCommand(req(create), deps)).headers.has('Access-Control-Max-Age')).toBe(false);
});

it('returns durable rate-limit retry hints and does not expose unexpected backend errors', async () => {
  const limited = await handleCommand(req(create), { ...deps, database: { ...deps.database, consumeRateLimit: async () => 1200 } });
  expect(limited.status).toBe(429);
  expect(await limited.json()).toEqual({ ok: false, code: 'rate-limited', retryAfterMs: 1200 });
  const broken = await handleCommand(req(create), { ...deps, database: { ...deps.database, createGladiator: async () => { throw new Error('secret database detail'); } } });
  expect(await broken.json()).toEqual({ ok: false, code: 'unavailable' });
  expect(await (await handleCommand(req({ kind: 'cancel-build', expectedVersion: 1, operationId }), deps)).json()).toEqual({ ok: false, code: 'unavailable' });
});

it('routes item commands to the inventory transaction with the verified actor and parsed command only', async () => {
  const calls: unknown[] = [];
  const routed = { ...deps, database: { ...deps.database,
    plan: async () => { throw new Error('item commands must not reach planning'); },
    market: async () => { throw new Error('item commands must not reach the marketplace'); },
    inventory: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return { ok: false as const, code: 'inventory-full' as const }; } } };
  const commands = [{ kind: 'buy-shop', operationId, catalogId: 'sword:1:renown', catalogVersion: 'v1', quantity: 1 },
    { kind: 'sell-item', operationId, itemId: operationId, quantity: 2 }, { kind: 'discard-item', operationId, itemId: operationId, quantity: 1 }];
  for (const command of commands) {
    const response = await handleCommand(req(command), routed);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: 'inventory-full' });
  }
  expect(calls).toEqual(commands.map(command => ({ actor: { userId: operationId }, command })));
});

it('routes the tournament opt-in to its own transaction with the verified actor and the parsed command only', async () => {
  const calls: unknown[] = [];
  const results = [{ ok: true as const, receiptId: operationId, value: { enabled: true, receivedAtMs: 7 } },
    { ok: false as const, code: 'processing' as const, retryAfterMs: 1000 }];
  const routed = { ...deps, database: { ...deps.database,
    plan: async () => { throw new Error('the opt-in must not reach planning'); },
    inventory: async () => { throw new Error('the opt-in must not reach the inventory'); },
    setTournamentOptIn: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return results.shift()!; } } };
  const command = { kind: 'set-tournament-opt-in', operationId, enabled: true };
  const saved = await handleCommand(req(command), routed);
  expect(saved.status).toBe(200);
  expect(await saved.json()).toEqual({ ok: true, receiptId: operationId, value: { enabled: true, receivedAtMs: 7 } });
  // Behind the world clock the transaction answers processing, a retryable conflict.
  const behind = await handleCommand(req(command), routed);
  expect(behind.status).toBe(409);
  expect(await behind.json()).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  expect(calls).toEqual([{ actor: { userId: operationId }, command }, { actor: { userId: operationId }, command }]);
  // Extra authority never reaches the transaction.
  expect((await handleCommand(req({ ...command, gladiatorId: operationId }), routed)).status).toBe(400);
  expect(calls).toHaveLength(2);
});

// 2.0.3 Potions place: the automatic stamina potion switch is routed as the tournament opt-in is, to its own transaction.
it('routes the automatic stamina potion switch to its own transaction with the verified actor and the parsed command only', async () => {
  const calls: unknown[] = [];
  const results = [{ ok: true as const, receiptId: operationId, value: { enabled: true, receivedAtMs: 7 } },
    { ok: false as const, code: 'processing' as const, retryAfterMs: 1000 }, { ok: false as const, code: 'daily-limit' as const }];
  const routed = { ...deps, database: { ...deps.database,
    setTournamentOptIn: async () => { throw new Error('the switch must not reach the opt-in'); },
    setAutoStaminaPotions: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return results.shift()!; } } };
  const command = { kind: 'set-auto-stamina-potions', operationId, enabled: true };
  const saved = await handleCommand(req(command), routed);
  expect([saved.status, await saved.json()]).toEqual([200, { ok: true, receiptId: operationId, value: { enabled: true, receivedAtMs: 7 } }]);
  const behind = await handleCommand(req(command), routed);
  expect([behind.status, await behind.json()]).toEqual([409, { ok: false, code: 'processing', retryAfterMs: 1000 }]);
  const spent = await handleCommand(req(command), routed);
  expect(spent.status).toBe(statusFor('daily-limit'));
  expect(calls).toEqual(Array(3).fill({ actor: { userId: operationId }, command }));
  // Only a boolean, and nothing else, reaches the transaction.
  for (const bad of [{ ...command, enabled: 'yes' }, { ...command, gladiatorId: operationId }, { kind: 'set-auto-stamina-potions', operationId }]) {
    expect((await handleCommand(req(bad), routed)).status).toBe(400);
  }
  expect(calls).toHaveLength(3);
  // A deployment whose database has no switch answers unavailable.
  const { setAutoStaminaPotions: _dropped, ...without } = routed.database;
  expect((await handleCommand(req(command), { ...routed, database: without })).status).toBe(503);
});

// Task 18.2: the marketplace commands. The adapter is driven over a fake Data API, as the service-role client sends it.
type Sent = { method: string; path: string; search: string; body: unknown };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
/** A service-role client whose every request is recorded and answered by `answer(table or rpc name, url)`. */
function backend(answer: (name: string, url: URL) => Response, sent: Sent[]) {
  return createClient('http://127.0.0.1:54321', 'service-key', { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: async (input, init) => {
    const url = new URL(String(input));
    sent.push({ method: init?.method ?? 'GET', path: url.pathname, search: decodeURIComponent(url.search), body: init?.body ? JSON.parse(String(init.body)) : undefined });
    return answer(url.pathname.split('/').at(-1)!, url);
  } } });
}
const ACTOR = 'b8a0c7d4-1f2e-4a3b-9c8d-7e6f5a4b3c2d';
const LISTING = 'C3D4E5F6-A7B8-4C9D-8E0F-1A2B3C4D5E6F', ITEM = 'F1E2D3C4-B5A6-4978-8695-A4B3C2D1E0F9', OPERATION = 'D43F7844-52E0-4302-B8E4-740035047765';

it('uses only the authenticated account for the receiptless Hard mode read', async () => {
  const sent: Sent[] = [];
  const result = { ok: true, value: { unlockedDepths: [15], unlockedDungeons: ['wolf-den'], dungeonBonusWeekStartMs: null } };
  const database = createDatabase(backend(name => name === 'hard_mode_read' ? json(result)
    : name === 'consume_read_rate' ? json(null) : json(null, 500), sent));
  const routed = { ...deps, database: { ...deps.database, hardModeRead: database.hardModeRead, consumeReadRate: database.consumeReadRate } };
  const response = await handleCommand(req({ kind: 'read-hard-mode' }), routed);
  expect([response.status, await response.json()]).toEqual([200, result]);
  expect(sent).toEqual([
    { method: 'POST', path: '/rest/v1/rpc/consume_read_rate', search: '', body: { actor_id: operationId } },
    { method: 'POST', path: '/rest/v1/rpc/hard_mode_read', search: '', body: { actor_id: operationId } },
  ]);
  const spoofed = await handleCommand(req({ kind: 'read-hard-mode', actorId: ACTOR }), routed);
  expect(spoofed.status).toBe(400);
  expect(sent).toHaveLength(2);
});

it('sends canonical item commands to their RPCs and maps transaction aborts to processing (2.0 items)', async () => {
  const cases = [
    { method: 'drinkStaminaPotion', rpc: 'drink_stamina_potion', failure: 'potion-unavailable', command: { kind: 'drink-stamina-potion', operationId: OPERATION },
      value: { staminaBefore: 64, staminaAfter: 94, drunkToday: 1, nextGameDayAtMs: 14_400_000 } },
    { method: 'salvageItem', rpc: 'salvage_item', failure: 'salvage-unavailable', command: { kind: 'salvage-item', operationId: OPERATION, itemId: ITEM },
      value: { itemId: ITEM.toLowerCase(), salvage: 3, salvageOwned: 5 } },
    { method: 'forgeUpgrade', rpc: 'forge_upgrade', failure: 'forge-unavailable', command: { kind: 'forge-upgrade', operationId: OPERATION, itemId: ITEM },
      value: { itemId: ITEM.toLowerCase(), upgrade: 1, salvageSpent: 2, salvageLeft: 3 } },
  ] as const;
  for (const c of cases) {
    const sent: Sent[] = [];
    let error: string | null = null;
    const stored = { ok: true, receiptId: operationId, value: c.value };
    const database = createDatabase(backend(() => error ? json({ code: error, message: 'private database detail' }, 500) : json(stored), sent));
    const send = () => database[c.method]({ userId: ACTOR }, c.command as never);
    expect(await send()).toEqual(stored);
    const command = { ...c.command, operationId: OPERATION.toLowerCase(), ...('itemId' in c.command ? { itemId: ITEM.toLowerCase() } : {}) };
    expect(sent).toEqual([{ method: 'POST', path: `/rest/v1/rpc/${c.rpc}`, search: '',
      body: { actor_id: ACTOR, operation_id: command.operationId, input: { command } } }]);
    for (error of ['40P01', '40001']) expect(await send()).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    error = 'XX000';
    await expect(send()).rejects.toThrow(c.failure);
  }
});

it('passes the optional health-potion share to queue_build unchanged (battle plan)', async () => {
  for (const below of [undefined, 0, 25, 40, 60] as const) {
    const sent: Sent[] = [];
    const database = createDatabase(backend(name => name === 'owner_state' ? json([]) : json({ ok: false, code: 'not-found' }), sent));
    const command = { ...potionBuildCommand, operationId: OPERATION, ...(below === undefined ? {} : { healthPotionBelow: below }) };
    await database.plan({ userId: ACTOR }, command);
    expect(sent.at(-1)).toMatchObject({ path: '/rest/v1/rpc/queue_build', body: { actor_id: ACTOR, operation_id: OPERATION.toLowerCase(),
      input: { command: { ...command, operationId: OPERATION.toLowerCase() }, prepared: null } } });
  }
});
const itemOf = (catalogId: string, id: string): ItemInstance => {
  const entry = CATALOG_V1.items[catalogId];
  return { id, ownerId: ownerFixture.gladiatorId, catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats),
    quantity: 1, origin: 'starter', binding: entry.binding, reservation: null };
};

const salvageSale = { kind: 'sell-item' as const, operationId: OPERATION, itemId: ITEM, quantity: 3 };
const salvageState: OwnerState = { ...ownerFixture, inventory: [{
  id: ITEM, ownerId: ownerFixture.gladiatorId, catalogId: CATALOG_V1.salvage.id, catalogVersion: CATALOG_V1.version,
  tier: CATALOG_V1.salvage.tier, rarity: CATALOG_V1.salvage.rarity, stats: CATALOG_V1.salvage.stats,
  quantity: 3, origin: 'expedition', binding: CATALOG_V1.salvage.binding, reservation: null,
}] };

it('stamps the retained salvage price and keeps the tier-five gear preparation unchanged', () => {
  expect(prepareItemSale(salvageSale, salvageState))
    .toEqual({ catalogId: 'salvage', catalogVersion: 'v1', unitValue: 10, rulesVersion: 'v1' });
  expect(prepareItemSale(salvageSale, salvageState, RULES_V2))
    .toEqual({ catalogId: 'salvage', catalogVersion: 'v1', unitValue: 4, rulesVersion: 'v2' });
  const sword = itemOf('sword:5:common', ITEM);
  const state = { ...ownerFixture, inventory: [sword] };
  const sale = { ...salvageSale, quantity: 1 };
  const gear = { catalogId: sword.catalogId, catalogVersion: 'v1', unitValue: CATALOG_V1.items[sword.catalogId].npcSellValue };
  expect(prepareItemSale(sale, state)).toEqual(gear);
  expect(prepareItemSale(sale, state, RULES_V2)).toEqual(gear);
});

it('reads the active rules for a sale and keeps the version in the private RPC preparation', async () => {
  const sent: Sent[] = [];
  const command = { ...salvageSale, operationId: OPERATION.toLowerCase(), itemId: ITEM.toLowerCase() };
  const state = { ...salvageState, inventory: [{ ...salvageState.inventory[0], id: command.itemId }] };
  const stored = { ok: true, receiptId: 'stored', value: { itemId: command.itemId, quantity: 3, remainingQuantity: 0, moneyCredit: 12 } };
  let rulesVersion = 'v2';
  const database = createDatabase(backend(name => name === 'owner_state' ? json([{ state }])
    : name === 'world_revision' ? json({ rules_version: rulesVersion }) : json(stored), sent));

  expect(await database.inventory({ userId: ACTOR }, salvageSale)).toEqual(stored);
  expect(sent.slice(0, 2).map(r => [r.method, r.path, r.search]).sort()).toEqual([
    ['GET', '/rest/v1/owner_state', `?select=state&owner_id=eq.${ACTOR}`],
    ['GET', '/rest/v1/world_revision', '?select=rules_version'],
  ]);
  const rpc = (prepared: unknown) => ({ method: 'POST', path: '/rest/v1/rpc/sell_item', search: '',
    body: { actor_id: ACTOR, operation_id: command.operationId, input: { command, prepared } } });
  expect(sent[2]).toEqual(rpc({ catalogId: 'salvage', catalogVersion: 'v1', unitValue: 4, rulesVersion: 'v2' }));

  // Unknown versions produce no preparation. The RPC still gets the original command and can replay its receipt.
  rulesVersion = 'v5';
  sent.length = 0;
  expect(await database.inventory({ userId: ACTOR }, salvageSale)).toEqual(stored);
  expect(sent[2]).toEqual(rpc(null));
});

it('maps a failed rules read and an inventory RPC refusal to the existing unavailable response', async () => {
  const sent: Sent[] = [];
  const unavailable = { ok: false, code: 'unavailable' };
  let failRulesRead = true;
  const database = createDatabase(backend(name => name === 'owner_state' ? json([])
    : name === 'world_revision' ? (failRulesRead ? json({ code: 'XX000', message: 'database detail' }, 500) : json({ rules_version: 'v2' }))
      : json(unavailable), sent));
  const routed = { ...deps, database: { ...deps.database, inventory: database.inventory } };
  const failedRead = await handleCommand(req(salvageSale), routed);
  expect([failedRead.status, await failedRead.json()]).toEqual([503, unavailable]);
  expect(sent.map(r => r.path).sort()).toEqual(['/rest/v1/owner_state', '/rest/v1/world_revision']);

  failRulesRead = false;
  sent.length = 0;
  const refused = await handleCommand(req(salvageSale), routed);
  expect([refused.status, await refused.json()]).toEqual([503, unavailable]);
  expect(sent[2].path).toBe('/rest/v1/rpc/sell_item');
});

/** The starter loadout: sword 4 x 6 x 1000/1000 = 24 and light armor 2 x 2 = 4, a historical strength of 28. */
const buyerState: OwnerState = { ...ownerFixture, inventory: [itemOf('sword:1:common', 'starter-sword'), itemOf('light-armor:1:common', 'starter-armor')],
  progression: { ...ownerFixture.progression, peakStrength: 28 } };
/** The public offer's item: the listed item's catalog fields and stats, never its id, owner, origin or reservation. */
const heavyArmor = CATALOG_V1.items['heavy-armor:10:rare'];
const offeredItem = { catalogId: heavyArmor.id, catalogVersion: 'v1', tier: 10, rarity: 'rare', stats: structuredClone(heavyArmor.stats), quantity: 1 };

it('routes create, cancel and buy listing commands to their RPCs with the buyer preparation', async () => {
  // The handler sends the three listing kinds to the market transaction, with the verified actor and the parsed command only.
  const calls: unknown[] = [];
  const routed = { ...deps, database: { ...deps.database,
    plan: async () => { throw new Error('listing commands must not reach planning'); },
    inventory: async () => { throw new Error('listing commands must not reach the inventory'); },
    market: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return { ok: false as const, code: 'sold' as const }; } } };
  const listing = [{ kind: 'create-listing', operationId, itemId: operationId, price: 1_000_000_000 }, { kind: 'cancel-listing', operationId, listingId: operationId },
    { kind: 'buy-listing', operationId, listingId: operationId }];
  for (const command of listing) {
    const response = await handleCommand(req(command), routed);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: 'sold' });
  }
  expect(calls).toEqual(listing.map(command => ({ actor: { userId: operationId }, command })));
  expect((await handleCommand(req({ ...listing[2], gladiatorId: operationId }), routed)).status).toBe(400);
  expect(calls).toHaveLength(3);

  // The adapter: canonical lowercase ids, one RPC per kind, and a buyer preparation for purchases only.
  let offer: unknown[] = [{ item: offeredItem }], owner: unknown[] = [{ state: buyerState }];
  const sent: Sent[] = [];
  const database = createDatabase(backend(name => name === 'owner_state' ? json(owner) : name === 'market_offers' ? json(offer)
    : json({ ok: true, receiptId: 'r1', value: { listingId: LISTING.toLowerCase() } }), sent));
  const actor = { userId: ACTOR };
  const rpc = (name: string, command: Record<string, unknown>, prepared: unknown) => ({ method: 'POST', path: `/rest/v1/rpc/${name}`, search: '',
    body: { actor_id: ACTOR, operation_id: OPERATION.toLowerCase(), input: { command, prepared } } });
  const canonical = { operationId: OPERATION.toLowerCase() };

  expect(await database.market(actor, { kind: 'create-listing', operationId: OPERATION, itemId: ITEM, price: 250 })).toMatchObject({ ok: true });
  expect(await database.market(actor, { kind: 'cancel-listing', operationId: OPERATION, listingId: LISTING })).toMatchObject({ ok: true });
  expect(sent).toEqual([
    rpc('create_listing', { kind: 'create-listing', ...canonical, itemId: ITEM.toLowerCase(), price: 250 }, null),
    rpc('cancel_listing', { kind: 'cancel-listing', ...canonical, listingId: LISTING.toLowerCase() }, null),
  ]);

  // A purchase reads the buyer's owner state and the public offer, then prepares the buyer's new historical strength:
  // tier 10 rare heavy armor, 2 x 15.6 = 31.2, replaces light armor's 4 beside the sword's 24.
  sent.length = 0;
  const buy = { kind: 'buy-listing' as const, operationId: OPERATION, listingId: LISTING };
  const purchase = { kind: 'buy-listing', ...canonical, listingId: LISTING.toLowerCase() };
  expect(await database.market(actor, buy)).toMatchObject({ ok: true });
  expect(sent.slice(0, 2).map(r => [r.method, r.path, r.search]).sort()).toEqual([
    ['GET', '/rest/v1/market_offers', `?select=item&id=eq.${LISTING.toLowerCase()}`],
    ['GET', '/rest/v1/owner_state', `?select=state&owner_id=eq.${ACTOR}`],
  ]);
  expect(sent[2]).toEqual(rpc('buy_listing', purchase, { baselinePeakStrength: 28, nextPeakStrength: 55.2 }));
  // No open offer (sold, cancelled, expired or unknown): nothing is acquired, so the baseline stands and SQL answers from the listing.
  sent.length = 0; offer = [];
  await database.market(actor, buy);
  expect(sent[2]).toEqual(rpc('buy_listing', purchase, { baselinePeakStrength: 28, nextPeakStrength: 28 }));
  // Without a character there is nothing to prepare; the call still reaches SQL, which replays a committed receipt first.
  sent.length = 0; offer = [{ item: offeredItem }]; owner = [];
  await database.market(actor, buy);
  expect(sent[2]).toEqual(rpc('buy_listing', purchase, null));
  // Malformed stored stats cannot be scored: no preparation, and the call still reaches SQL.
  sent.length = 0; owner = [{ state: buyerState }]; offer = [{ item: { ...offeredItem, stats: { ...offeredItem.stats, armor: -1 } } }];
  await database.market(actor, buy);
  expect(sent[2]).toEqual(rpc('buy_listing', purchase, null));
});

// Launch feedback (M23): the day command has its own RPC, edit_day_schedule; the other planning kinds keep theirs.
it('routes edit-day-schedule to the edit_day_schedule RPC with the canonical command and no preparation', async () => {
  const sent: Sent[] = [];
  const answer = { ok: true, receiptId: 'r1', value: { version: 4, receivedAtMs: 1, parts: { morning: null, afternoon: null, evening: { effectiveSlotIndex: 2, effectiveAtMs: 9_600_000 } } } };
  const database = createDatabase(backend(() => json(answer), sent));
  const actor = { userId: ACTOR }, canonical = OPERATION.toLowerCase();
  const day = { kind: 'edit-day-schedule' as const, operationId: OPERATION, expectedVersion: 3,
    day: { morning: { kind: 'rest' as const }, afternoon: { kind: 'training' as const }, evening: { kind: 'arena' as const } } };
  expect(await database.plan(actor, day)).toEqual(answer);
  // No owner-state read: a day save needs no backend preparation.
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/edit_day_schedule', search: '',
    body: { actor_id: ACTOR, operation_id: canonical, input: { command: { ...day, operationId: canonical }, prepared: null } } }]);
  sent.length = 0;
  await database.plan(actor, { kind: 'edit-schedule', operationId: OPERATION, expectedVersion: 1, phase: 'evening', choice: { kind: 'arena' } });
  await database.plan(actor, { kind: 'cancel-build', operationId: OPERATION, expectedVersion: 1 });
  expect(sent.map(r => [r.method, r.path])).toEqual([['POST', '/rest/v1/rpc/edit_schedule'], ['POST', '/rest/v1/rpc/cancel_build']]);
});

it('refuses a price below 2 or above 1,000,000,000 before any RPC', async () => {
  const sent: Sent[] = [];
  const database = createDatabase(backend(() => json({ ok: true, receiptId: 'r1', value: { listingId: operationId, expiresAtMs: 1 } }), sent));
  const routed = { ...deps, database: { ...deps.database, market: database.market } };
  // Launch feedback: 1 is refused (the lowest listing price is 2, so the seller always receives something after the fee).
  for (const price of [1_000_000_001, Number.MAX_SAFE_INTEGER, 1, 0, -1, 1.5, '10', null]) {
    const response = await handleCommand(req({ kind: 'create-listing', operationId, itemId: operationId, price }), routed);
    expect(response.status, String(price)).toBe(400);
    expect(await response.json()).toEqual({ ok: false, code: 'invalid' });
  }
  expect(sent).toEqual([]);
  for (const price of [2, 1_000_000_000]) {
    const response = await handleCommand(req({ kind: 'create-listing', operationId, itemId: operationId, price }), routed);
    expect(response.status, String(price)).toBe(200);
  }
  expect(sent.map(r => [r.path, (r.body as { input: { command: { price: number } } }).input.command.price]))
    .toEqual([['/rest/v1/rpc/create_listing', 2], ['/rest/v1/rpc/create_listing', 1_000_000_000]]);
});

it('answers a deadlocked or serialization-failed market transaction as retryable processing', async () => {
  // PostgreSQL rolls the aborted transaction back whole (no receipt, money or item moved), so the same operation may be sent again.
  for (const code of ['40P01', '40001']) {
    const sent: Sent[] = [];
    const database = createDatabase(backend(name => name === 'owner_state' ? json([{ state: buyerState }]) : name === 'market_offers' ? json([{ item: offeredItem }])
      : json({ code, message: 'deadlock detected', details: 'Process 1 waits for ExclusiveLock on advisory lock', hint: null }, 500), sent));
    for (const command of [{ kind: 'create-listing' as const, operationId, itemId: operationId, price: 5 }, { kind: 'cancel-listing' as const, operationId, listingId: operationId },
      { kind: 'buy-listing' as const, operationId, listingId: operationId }]) {
      expect(await database.market({ userId: ACTOR }, command), `${code} ${command.kind}`).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    }
    const response = await handleCommand(req({ kind: 'buy-listing', operationId, listingId: operationId }), { ...deps, database: { ...deps.database, market: database.market } });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  }
  // Any other database error stays unavailable and never forwards the driver's message.
  const database = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  await expect(database.market({ userId: ACTOR }, { kind: 'cancel-listing', operationId, listingId: operationId })).rejects.toThrow('market-unavailable');
  const response = await handleCommand(req({ kind: 'cancel-listing', operationId, listingId: operationId }), { ...deps, database: { ...deps.database, market: database.market } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

it('sends a look change to the change_appearance RPC with the actor, the operation id and the command only', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: 'r1', value: { appearance: look, receivedAtMs: 5 } };
  const database = createDatabase(backend(() => json(stored), sent));
  const id = OPERATION.toLowerCase();
  expect(await database.changeAppearance({ userId: ACTOR }, { kind: 'change-appearance', operationId: OPERATION, appearance: look })).toEqual(stored);
  // The operation id is the lower-case identity PostgreSQL stores, in the command as well as the argument (the receipt compares the command).
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/change_appearance', search: '',
    body: { actor_id: ACTOR, operation_id: id, input: { command: { kind: 'change-appearance', operationId: id, appearance: look } } } }]);
  // A database error stays unavailable and never forwards the driver's message.
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  await expect(failing.changeAppearance({ userId: ACTOR }, change)).rejects.toThrow('appearance-unavailable');
  const response = await handleCommand(req(change), { ...deps, database: { ...deps.database, changeAppearance: failing.changeAppearance } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

it('sends a title to the wear_title RPC with the actor, the operation id and the command only', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: 'r1', value: { titleId: 'pathfinder', receivedAtMs: 5 } };
  const database = createDatabase(backend(() => json(stored), sent));
  const id = OPERATION.toLowerCase();
  expect(await database.wearTitle({ userId: ACTOR }, { kind: 'wear-title', operationId: OPERATION, titleId: 'pathfinder' })).toEqual(stored);
  // The operation id is the lower-case identity PostgreSQL stores, in the command as well as the argument (the receipt compares the command).
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/wear_title', search: '',
    body: { actor_id: ACTOR, operation_id: id, input: { command: { kind: 'wear-title', operationId: id, titleId: 'pathfinder' } } } }]);
  // No title is sent as JSON null.
  await database.wearTitle({ userId: ACTOR }, { kind: 'wear-title', operationId: OPERATION, titleId: null });
  expect(sent[1].body).toEqual({ actor_id: ACTOR, operation_id: id, input: { command: { kind: 'wear-title', operationId: id, titleId: null } } });
  // A database error stays unavailable and never forwards the driver's message.
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  await expect(failing.wearTitle({ userId: ACTOR }, wearCommand)).rejects.toThrow('title-unavailable');
  const response = await handleCommand(req(wearCommand), { ...deps, database: { ...deps.database, wearTitle: failing.wearTitle } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

it('sends a read mark to the read_message RPC with the actor and the message id only, and no operation id', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, value: { messageId: 7 } };
  const database = createDatabase(backend(() => json(stored), sent));
  expect(await database.readMessage({ userId: ACTOR }, { kind: 'read-message', operationId: OPERATION, messageId: 7 })).toEqual(stored);
  // No receipt exists to replay, so nothing but the account and the message goes to the database.
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/read_message', search: '', body: { actor_id: ACTOR, message_id: 7 } }]);
  // A database error stays unavailable and never forwards the driver's message.
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  const command = { kind: 'read-message' as const, operationId: OPERATION, messageId: 7 };
  await expect(failing.readMessage({ userId: ACTOR }, command)).rejects.toThrow('message-unavailable');
  const response = await handleCommand(req(command), { ...deps, database: { ...deps.database, readMessage: failing.readMessage } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

it('sends seeing notifications to the see_notifications RPC with the actor and the time only, and no operation id', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, value: { seenMs: 1_791_590_400_000 } };
  const database = createDatabase(backend(() => json(stored), sent));
  expect(await database.seeNotifications({ userId: ACTOR }, { kind: 'see-notifications', operationId: OPERATION, upToMs: 1_791_590_400_000 })).toEqual(stored);
  // No receipt exists to replay, so nothing but the account and the time goes to the database.
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/see_notifications', search: '', body: { actor_id: ACTOR, up_to_ms: 1_791_590_400_000 } }]);
  // A database error stays unavailable and never forwards the driver's message.
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  const command = { kind: 'see-notifications' as const, operationId: OPERATION, upToMs: 1_791_590_400_000 };
  await expect(failing.seeNotifications({ userId: ACTOR }, command)).rejects.toThrow('notifications-unavailable');
  const response = await handleCommand(req(command), { ...deps, database: { ...deps.database, seeNotifications: failing.seeNotifications } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

// Fixed class and points (spec "Added 2026-10-28"): the build preparation refuses a class change or a lower attribute, so SQL
// receives no preparation and answers `invalid`. The floor is the CURRENT build, never a pending one.
const queueBuild = (patch: Record<string, unknown> = {}) => ({ kind: 'queue-build' as const, operationId, expectedVersion: 1, classId: 'guardian' as const, stance: 'balanced' as const,
  allocation: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 }, equipment: { weapon: null, offHand: null, head: null, body: null, feet: null }, ...patch });
const withPoints = (patch: Record<string, number>) => ({ strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2, ...patch });

it('prepares no build for a class change or a lower attribute, and a free one for everything else', () => {
  const earned12: OwnerState = { ...ownerFixture, progression: { ...ownerFixture.progression, earnedAttributePoints: 12 } };
  expect(prepareBuild(queueBuild({ classId: 'duelist' }), earned12)).toBeNull();
  expect(prepareBuild(queueBuild({ classId: 'berserker', allocation: withPoints({ strength: 3 }) }), earned12)).toBeNull();
  for (const key of ['strength', 'agility', 'vitality', 'endurance', 'precision']) {
    expect(prepareBuild(queueBuild({ allocation: withPoints({ [key]: 1 }) }), earned12), `${key} one lower`).toBeNull();
    expect(prepareBuild(queueBuild({ allocation: withPoints({ [key]: 3 }) }), earned12), `${key} one higher`).toMatchObject({ fee: 0 });
  }
  expect(prepareBuild(queueBuild({ stance: 'defensive' }), earned12)).toMatchObject({ fee: 0, snapshot: { classId: 'guardian', stance: 'defensive' } });
  expect(prepareBuild(queueBuild(), earned12)).toMatchObject({ fee: 0 });
});

it('keeps the current build as the floor while a pending build is queued', () => {
  // The pending build is a duelist with strength 5; the current build is still the guardian with 2 in every attribute.
  const pending = { build: { ...ownerFixture.currentBuild, version: 2, classId: 'duelist' as const, allocations: withPoints({ strength: 5 }) },
    effectiveSlotIndex: 373_250, reservedMoney: 0, reservedItemIds: [], operationId };
  const state: OwnerState = { ...ownerFixture, buildVersion: 2, pendingBuild: pending, progression: { ...ownerFixture.progression, earnedAttributePoints: 15 } };
  // Revised down to the current build's class and values (not below): allowed, so the pending build can still be corrected.
  expect(prepareBuild(queueBuild({ expectedVersion: 2 }), state)).toMatchObject({ fee: 0 });
  expect(prepareBuild(queueBuild({ expectedVersion: 2, allocation: withPoints({ strength: 4 }) }), state)).toMatchObject({ fee: 0 });
  // Repeating the pending build's own class is still a class change, and below the current values is still a decrease.
  expect(prepareBuild(queueBuild({ expectedVersion: 2, classId: 'duelist' }), state)).toBeNull();
  expect(prepareBuild(queueBuild({ expectedVersion: 2, allocation: withPoints({ agility: 1 }) }), state)).toBeNull();
});

// 2.0 balance Task 15 (plan decision D7): with freeReset the preparation allows lower points (within the points earned) and is free, while
// the owner read says the reset is available, or pending (a revision of the queued reset build); the class stays fixed. Without the flag,
// or without a reset to use, it is the build above. SQL checks the grant and the active version again.
it('prepares a free-reset build with lower points while the reset is available or pending, never a class change', () => {
  const lowered = withPoints({ strength: 4, agility: 0, vitality: 3, precision: 0 });
  const withReset = (attributeReset: OwnerState['attributeReset']): OwnerState => ({ ...ownerFixture, attributeReset,
    currentBuild: { ...ownerFixture.currentBuild, classId: 'guardian', allocations: withPoints({}) } });
  for (const status of ['available', 'pending'] as const) {
    const prepared = prepareBuild(queueBuild({ allocation: lowered, freeReset: true }), withReset(status));
    expect(prepared, status).toMatchObject({ fee: 0, snapshot: { classId: 'guardian', allocations: lowered } });
    expect(prepareBuild(queueBuild({ allocation: withPoints({ strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 }), freeReset: true }),
      withReset(status)), `${status}, all points back`).toMatchObject({ fee: 0 });
    expect(prepareBuild(queueBuild({ allocation: lowered, freeReset: true, healthPotionBelow: 60 }), withReset(status)), `${status} with a share`)
      .toMatchObject({ fee: 0 });
    // The class stays; more points than earned are still refused.
    expect(prepareBuild(queueBuild({ classId: 'duelist', allocation: lowered, freeReset: true }), withReset(status)), status).toBeNull();
    expect(prepareBuild(queueBuild({ allocation: withPoints({ strength: 4 }), freeReset: true }), withReset(status)), status).toBeNull();
    // Without the flag a lower point is still locked.
    expect(prepareBuild(queueBuild({ allocation: lowered }), withReset(status)), status).toBeNull();
  }
  // Fix round 1 (review Minor 3): a reset build must take a point back from the CURRENT build; one that only adds, or changes nothing but the
  // stance, would spend the reset for nothing and is refused (the same build without the flag is a plain build).
  const earned12 = (status: OwnerState['attributeReset']): OwnerState => ({ ...withReset(status), progression: { ...ownerFixture.progression, earnedAttributePoints: 12 } });
  for (const status of ['available', 'pending'] as const) {
    expect(prepareBuild(queueBuild({ allocation: withPoints({ strength: 4 }), freeReset: true }), earned12(status)), `${status}, only adds`).toBeNull();
    expect(prepareBuild(queueBuild({ stance: 'defensive', freeReset: true }), earned12(status)), `${status}, no point moved`).toBeNull();
    expect(prepareBuild(queueBuild({ allocation: withPoints({ strength: 4 }) }), earned12(status)), `${status}, without the flag`).toMatchObject({ fee: 0 });
    expect(prepareBuild(queueBuild({ allocation: withPoints({ strength: 5, agility: 1 }), freeReset: true }), earned12(status)), `${status}, one back`).toMatchObject({ fee: 0 });
  }
  // No reset to use: used, none (a bot, a gladiator created after the switch, or before it), or an older read without the key.
  for (const status of ['used', null, undefined] as const) {
    expect(prepareBuild(queueBuild({ allocation: lowered, freeReset: true }), withReset(status)), String(status)).toBeNull();
    expect(prepareBuild(queueBuild({ freeReset: true }), withReset(status)), String(status)).toBeNull();
  }
});

it('passes freeReset to queue_build unchanged, with the preparation (free reset)', async () => {
  const sent: Sent[] = [];
  const state: OwnerState = { ...ownerFixture, attributeReset: 'available', currentBuild: { ...ownerFixture.currentBuild, classId: 'guardian', allocations: withPoints({}) } };
  const database = createDatabase(backend(name => name === 'owner_state' ? json([{ state }]) : json({ ok: false, code: 'invalid' }), sent));
  const command = queueBuild({ operationId: OPERATION, allocation: withPoints({ agility: 0, strength: 4 }), freeReset: true, healthPotionBelow: 25 });
  await database.plan({ userId: ACTOR }, command);
  expect(sent.at(-1)).toMatchObject({ path: '/rest/v1/rpc/queue_build', body: { actor_id: ACTOR, operation_id: OPERATION.toLowerCase(),
    input: { command: { ...command, operationId: OPERATION.toLowerCase() }, prepared: { fee: 0, snapshot: { allocations: command.allocation } } } } });
});

it('sends no preparation to the build command when the change is locked', async () => {
  const sent: Sent[] = [];
  const database = createDatabase(backend(name => name === 'owner_state' ? json([{ state: ownerFixture }])
    : json({ ok: false, code: 'invalid' }), sent));
  const actor = { userId: ACTOR };
  expect(await database.plan(actor, queueBuild({ classId: 'duelist' }))).toEqual({ ok: false, code: 'invalid' });
  expect(await database.plan(actor, queueBuild({ allocation: withPoints({ strength: 1, agility: 3 }) }))).toEqual({ ok: false, code: 'invalid' });
  const queued = sent.filter(request => request.path === '/rest/v1/rpc/queue_build').map(request => (request.body as { input: { prepared: unknown } }).input.prepared);
  expect(queued).toEqual([null, null]);
});

// Patch 1.9 (M34): feedback and buy back. `send-feedback` carries a category, the text and the optional game details, nothing else;
// `buy-back` names one of the caller's own sales. Both go through the command endpoint with receipts and the rate limit.
const DETAILS = { patch: '1.9', screen: 'Arena', device: 'Chrome 131, Windows, desktop', window: '1920 x 1080', sentAtMs: 1_791_590_400_000 };
const feedbackCommand = { kind: 'send-feedback' as const, operationId, category: 'bug' as const, text: 'The Arena timer shows a wrong number.', details: DETAILS };
const buyBackCommand = { kind: 'buy-back' as const, operationId, saleId: 12 };

const dailyCommand = { kind: 'claim-daily-reward' as const, operationId };

it('accepts claim-daily-reward with the operation id and nothing else (daily reward)', () => {
  expect(parseCommand(dailyCommand)).toEqual(dailyCommand);
  for (const extra of [{ day: 3 }, { gladiatorId: operationId }, { reward: { gold: 15 } }, { gold: 15 }])
    expect(parseCommand({ ...dailyCommand, ...extra })).toBeNull();
  expect(parseCommand({ ...dailyCommand, operationId: 'bad' })).toBeNull();
});

it('charges the command budget, then routes claim-daily-reward to its own database call with the verified actor (daily reward)', async () => {
  const calls: unknown[] = [];
  let limited = true;
  const value = { day: 3, gold: 15, renown: 0, salvage: 0, salvageSoldFor: 0, nextDayAtMs: Date.UTC(2026, 10, 17) };
  const answers = [{ ok: true as const, receiptId: operationId, value }, { ok: false as const, code: 'daily-limit' as const }];
  const routed = { ...deps, database: { ...deps.database,
    consumeRateLimit: async (actor: unknown, creation: boolean) => { calls.push({ rate: { actor, creation } }); return limited ? 900 : null; },
    claimDailyReward: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return answers.shift()!; },
  } };
  const denied = await handleCommand(req(dailyCommand), routed);
  expect([denied.status, await denied.json()]).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 900 }]);
  expect(calls).toEqual([{ rate: { actor: { userId: operationId }, creation: false } }]);
  limited = false;
  const success = await handleCommand(req(dailyCommand), routed);
  expect([success.status, await success.json()]).toEqual([200, { ok: true, receiptId: operationId, value }]);
  const duplicate = await handleCommand(req(dailyCommand), routed);
  expect([duplicate.status, await duplicate.json()]).toEqual([409, { ok: false, code: 'daily-limit' }]);
  expect(calls.slice(1)).toEqual(Array.from({ length: 2 }, () => [
    { rate: { actor: { userId: operationId }, creation: false } }, { actor: { userId: operationId }, command: dailyCommand },
  ]).flat());
});

it('sends only the canonical claim to claim_daily_reward and maps transaction aborts to processing (daily reward)', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: operationId, value: { day: 1, gold: 10, renown: 0, salvage: 0, salvageSoldFor: 0, nextDayAtMs: 86_400_000 } };
  let error: string | null = null;
  const database = createDatabase(backend(() => error ? json({ code: error, message: 'private detail' }, 500) : json(stored), sent));
  expect(await database.claimDailyReward({ userId: ACTOR }, { ...dailyCommand, operationId: OPERATION })).toEqual(stored);
  const command = { ...dailyCommand, operationId: OPERATION.toLowerCase() };
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/claim_daily_reward', search: '',
    body: { actor_id: ACTOR, operation_id: command.operationId, input: { command } } }]);
  for (error of ['40P01', '40001'])
    expect(await database.claimDailyReward({ userId: ACTOR }, dailyCommand)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  error = 'XX000';
  await expect(database.claimDailyReward({ userId: ACTOR }, dailyCommand)).rejects.toThrow('daily-reward-unavailable');
});

// Patch 2.0.3 (SQL64, M56): the welcome gift, {kind, operationId} and nothing else; the server decides eligibility and the gift.
const giftCommand = { kind: 'claim-welcome-gift' as const, operationId };

it('accepts claim-welcome-gift with the operation id and nothing else (welcome gift)', () => {
  expect(parseCommand(giftCommand)).toEqual(giftCommand);
  for (const extra of [{ gold: 100 }, { gladiatorId: operationId }, { healthPotions: 3 }, { gift: true }])
    expect(parseCommand({ ...giftCommand, ...extra })).toBeNull();
  expect(parseCommand({ ...giftCommand, operationId: 'bad' })).toBeNull();
});

it('charges the command budget, then routes claim-welcome-gift to its own database call with the verified actor (welcome gift)', async () => {
  const calls: unknown[] = [];
  let limited = true;
  const value = { healthPotions: 3, staminaPotions: 3, gold: 100 };
  const answers = [{ ok: true as const, receiptId: operationId, value }, { ok: false as const, code: 'redeemed' as const }];
  const routed = { ...deps, database: { ...deps.database,
    consumeRateLimit: async (actor: unknown, creation: boolean) => { calls.push({ rate: { actor, creation } }); return limited ? 900 : null; },
    claimWelcomeGift: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return answers.shift()!; },
  } };
  const denied = await handleCommand(req(giftCommand), routed);
  expect([denied.status, await denied.json()]).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 900 }]);
  limited = false;
  const success = await handleCommand(req(giftCommand), routed);
  expect([success.status, await success.json()]).toEqual([200, { ok: true, receiptId: operationId, value }]);
  const again = await handleCommand(req(giftCommand), routed);
  expect([again.status, await again.json()]).toEqual([409, { ok: false, code: 'redeemed' }]);
  expect(calls.slice(1)).toEqual(Array.from({ length: 2 }, () => [
    { rate: { actor: { userId: operationId }, creation: false } }, { actor: { userId: operationId }, command: giftCommand },
  ]).flat());
});

it('sends only the canonical claim to claim_welcome_gift and maps transaction aborts to processing (welcome gift)', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: operationId, value: { healthPotions: 3, staminaPotions: 3, gold: 100 } };
  let error: string | null = null;
  const database = createDatabase(backend(() => error ? json({ code: error, message: 'private detail' }, 500) : json(stored), sent));
  expect(await database.claimWelcomeGift({ userId: ACTOR }, { ...giftCommand, operationId: OPERATION })).toEqual(stored);
  const command = { ...giftCommand, operationId: OPERATION.toLowerCase() };
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/claim_welcome_gift', search: '',
    body: { actor_id: ACTOR, operation_id: command.operationId, input: { command } } }]);
  for (error of ['40P01', '40001'])
    expect(await database.claimWelcomeGift({ userId: ACTOR }, giftCommand)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  error = 'XX000';
  await expect(database.claimWelcomeGift({ userId: ACTOR }, giftCommand)).rejects.toThrow('welcome-gift-unavailable');
});

// Patch 2.0.5 (SQL72, M63; Avi, 2026-12-21): the reusable gift card's claim, {kind, operationId, giftId}; the server decides the rest.
const claimGiftCommand = { kind: 'claim-gift' as const, operationId, giftId: 'frozen-day-2026-12' };

it('accepts claim-gift with a gift id and nothing else (gifts)', () => {
  expect(parseCommand(claimGiftCommand)).toEqual(claimGiftCommand);
  expect(parseCommand({ ...claimGiftCommand, giftId: 'abc' })).not.toBeNull();
  expect(parseCommand({ ...claimGiftCommand, giftId: 'a'.repeat(48) })).not.toBeNull();
  const { giftId: _gone, ...missing } = claimGiftCommand;
  expect(parseCommand(missing)).toBeNull();
  expect(parseCommand({ ...claimGiftCommand, gold: 200 })).toBeNull();
  for (const giftId of ['Frozen', 'ab', 'a'.repeat(49), 7, null, 'has space', 'under_score'])
    expect(parseCommand({ ...claimGiftCommand, giftId })).toBeNull();
  expect(parseCommand({ ...claimGiftCommand, operationId: 'bad' })).toBeNull();
});

it('charges the command budget, then routes claim-gift to its own database call with the verified actor (gifts)', async () => {
  const calls: unknown[] = [];
  let limited = true;
  const value = { giftId: 'frozen-day-2026-12', gold: 200, healthPotions: 3, staminaPotions: 3, staminaRefilled: true };
  const answers = [{ ok: true as const, receiptId: operationId, value }, { ok: false as const, code: 'redeemed' as const }];
  const routed = { ...deps, database: { ...deps.database,
    consumeRateLimit: async (actor: unknown, creation: boolean) => { calls.push({ rate: { actor, creation } }); return limited ? 900 : null; },
    claimGift: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return answers.shift()!; },
  } };
  const denied = await handleCommand(req(claimGiftCommand), routed);
  expect([denied.status, await denied.json()]).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 900 }]);
  limited = false;
  const success = await handleCommand(req(claimGiftCommand), routed);
  expect([success.status, await success.json()]).toEqual([200, { ok: true, receiptId: operationId, value }]);
  const again = await handleCommand(req(claimGiftCommand), routed);
  expect([again.status, await again.json()]).toEqual([409, { ok: false, code: 'redeemed' }]);
  expect(calls.slice(1)).toEqual(Array.from({ length: 2 }, () => [
    { rate: { actor: { userId: operationId }, creation: false } }, { actor: { userId: operationId }, command: claimGiftCommand },
  ]).flat());
});

it('sends only the canonical claim to claim_gift and maps transaction aborts to processing (gifts)', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: operationId, value: { giftId: 'frozen-day-2026-12', gold: 200, healthPotions: 3, staminaPotions: 3, staminaRefilled: true } };
  let error: string | null = null;
  const database = createDatabase(backend(() => error ? json({ code: error, message: 'private detail' }, 500) : json(stored), sent));
  expect(await database.claimGift({ userId: ACTOR }, { ...claimGiftCommand, operationId: OPERATION })).toEqual(stored);
  const command = { ...claimGiftCommand, operationId: OPERATION.toLowerCase() };
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/claim_gift', search: '',
    body: { actor_id: ACTOR, operation_id: command.operationId, input: { command } } }]);
  for (error of ['40P01', '40001'])
    expect(await database.claimGift({ userId: ACTOR }, claimGiftCommand)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  error = 'XX000';
  await expect(database.claimGift({ userId: ACTOR }, claimGiftCommand)).rejects.toThrow('gift-unavailable');
});

it('accepts send-feedback with a category, 10 to 1,000 characters after trimming and exactly the five game details or none', () => {
  expect(parseCommand(feedbackCommand)).toEqual(feedbackCommand);
  expect(parseCommand({ ...feedbackCommand, details: null })).toEqual({ ...feedbackCommand, details: null });
  for (const category of ['bug', 'idea', 'balance', 'other']) expect(parseCommand({ ...feedbackCommand, category }), category).not.toBeNull();
  // Length is counted after trimming, in characters (a code point each), from 10 to 1,000; the text travels as written.
  for (const text of ['  ten chars!  ', 'x'.repeat(1000), '😀'.repeat(1000), ` ${'y'.repeat(1000)}\n`, 'Line one.\nLine two.'])
    expect(parseCommand({ ...feedbackCommand, text }), text.slice(0, 20)).toEqual({ ...feedbackCommand, text });
  for (const text of ['', '         ', 'nine char', ' nine char ', 'x'.repeat(1001), '😀'.repeat(1001), 'ten chars\u0000!', 42, null, undefined, ['ten characters'], {}])
    expect(parseCommand({ ...feedbackCommand, text }), JSON.stringify(text)?.slice(0, 20)).toBeNull();
  for (const category of ['Bug', 'feature', '', null, undefined, 1]) expect(parseCommand({ ...feedbackCommand, category }), String(category)).toBeNull();
  // The details: exactly patch, screen, device, window (strings of at most 80 characters) and sentAtMs (a whole time from 0), or null.
  const { sentAtMs: _sent, ...withoutTime } = DETAILS;
  for (const details of [{ ...DETAILS, patch: 'p'.repeat(80), screen: '', device: '😀'.repeat(80) }, { ...DETAILS, sentAtMs: 0 }])
    expect(parseCommand({ ...feedbackCommand, details }), JSON.stringify(details).slice(0, 40)).not.toBeNull();
  for (const details of [undefined, {}, [], 'Arena', 1, withoutTime, { ...DETAILS, email: 'a@b.test' }, { ...DETAILS, patch: 'p'.repeat(81) },
    { ...DETAILS, device: '😀'.repeat(81) }, { ...DETAILS, screen: 3 }, { ...DETAILS, window: null }, { ...DETAILS, sentAtMs: -1 }, { ...DETAILS, sentAtMs: 1.5 },
    { ...DETAILS, sentAtMs: 2 ** 53 }, { ...DETAILS, sentAtMs: '1' }, { ...DETAILS, screen: 'nul\u0000' }])
    expect(parseCommand({ ...feedbackCommand, details }), JSON.stringify(details)?.slice(0, 60)).toBeNull();
  const { details: _details, ...withoutDetails } = feedbackCommand;
  expect(parseCommand(withoutDetails)).toBeNull();
  // No account, gladiator or status rides along: the sender is the verified session's.
  for (const extra of [{ ownerId: operationId }, { gladiatorId: operationId }, { status: 'answered' }, { answer: 'x' }, { extra: 1 }])
    expect(parseCommand({ ...feedbackCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ ...feedbackCommand, operationId: 'bad' })).toBeNull();
});

it('accepts buy-back with a positive safe integer sale id and nothing else', () => {
  expect(parseCommand(buyBackCommand)).toEqual(buyBackCommand);
  expect(parseCommand({ ...buyBackCommand, saleId: Number.MAX_SAFE_INTEGER })).not.toBeNull();
  for (const saleId of [0, -1, 1.5, '12', null, undefined, true, [], {}, NaN, Infinity, 2 ** 53])
    expect(parseCommand({ ...buyBackCommand, saleId }), String(saleId)).toBeNull();
  for (const extra of [{ itemId: operationId }, { price: 1 }, { gladiatorId: operationId }, { quantity: 1 }])
    expect(parseCommand({ ...buyBackCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ kind: 'sell-item', operationId, itemId: operationId, quantity: 1, saleId: 1 })).toBeNull();
});

it('answers the feedback daily limit as 409, like every other business refusal', () => {
  expect(statusFor('daily-limit')).toBe(409);
  expect(statusFor('expired')).toBe(409);
  expect(statusFor('not-found')).toBe(404);
});

it('answers a Marketplace purchase below level 3 as 409 level-required, passed on from SQL (S-04)', async () => {
  expect(statusFor('level-required')).toBe(409);
  const refused = { ...deps, database: { ...deps.database, market: async () => ({ ok: false as const, code: 'level-required' as const }) } };
  const response = await handleCommand(req({ kind: 'buy-listing', operationId, listingId: operationId }), refused);
  expect([response.status, await response.json()]).toEqual([409, { ok: false, code: 'level-required' }]);
});

it('routes send-feedback and buy-back to their own database calls with the verified actor and the parsed command only', async () => {
  const calls: unknown[] = [];
  const never = (what: string) => async () => { throw new Error(`feedback and buy back must not reach ${what}`); };
  const answers = [{ ok: true as const, receiptId: operationId, value: { feedbackId: 7, leftToday: 4 } }, { ok: false as const, code: 'daily-limit' as const },
    { ok: true as const, receiptId: operationId, value: { itemId: operationId, moneyDebit: 39 } }, { ok: false as const, code: 'expired' as const }];
  const routed: CommandDependencies = { ...deps, database: { ...deps.database, plan: never('planning'), inventory: never('the inventory'), market: never('the market'),
    createGladiator: never('creation'), setTournamentOptIn: never('the opt-in'), changeAppearance: never('a look change'), wearTitle: never('a title'),
    readMessage: never('a read mark'), seeNotifications: never('notifications'),
    sendFeedback: async (actor, command) => { calls.push({ actor, command }); return answers.shift() as never; },
    buyBack: async (actor, command) => { calls.push({ actor, command }); return answers.shift() as never; } } };
  const sent = await handleCommand(req(feedbackCommand), routed);
  expect([sent.status, await sent.json()]).toEqual([200, { ok: true, receiptId: operationId, value: { feedbackId: 7, leftToday: 4 } }]);
  const limited = await handleCommand(req(feedbackCommand), routed);
  expect([limited.status, await limited.json()]).toEqual([409, { ok: false, code: 'daily-limit' }]);
  const bought = await handleCommand(req(buyBackCommand), routed);
  expect([bought.status, await bought.json()]).toEqual([200, { ok: true, receiptId: operationId, value: { itemId: operationId, moneyDebit: 39 } }]);
  const expired = await handleCommand(req(buyBackCommand), routed);
  expect([expired.status, await expired.json()]).toEqual([409, { ok: false, code: 'expired' }]);
  const actor = { userId: operationId };
  expect(calls).toEqual([{ actor, command: feedbackCommand }, { actor, command: feedbackCommand }, { actor, command: buyBackCommand }, { actor, command: buyBackCommand }]);
  // Extra authority or a bad shape is refused at the boundary and reaches nothing.
  for (const bad of [{ ...feedbackCommand, ownerId: operationId }, { ...feedbackCommand, text: 'short' }, { ...buyBackCommand, saleId: 0 }]) {
    const refused = await handleCommand(req(bad), routed);
    expect([refused.status, await refused.json()]).toEqual([400, { ok: false, code: 'invalid' }]);
  }
  expect(calls).toHaveLength(4);
  // Both are charged against the command rate limit before any parsing.
  const rate = { ...routed, database: { ...routed.database, consumeRateLimit: async () => 500 } };
  for (const command of [feedbackCommand, buyBackCommand]) {
    const answer = await handleCommand(req(command), rate);
    expect([answer.status, await answer.json()]).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 500 }]);
  }
  expect(calls).toHaveLength(4);
});

it('sends feedback to the send_feedback RPC with the actor, the canonical operation id and the command only', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: 'r1', value: { feedbackId: 3, leftToday: 2 } };
  const database = createDatabase(backend(() => json(stored), sent));
  const id = OPERATION.toLowerCase();
  expect(await database.sendFeedback({ userId: ACTOR }, { ...feedbackCommand, operationId: OPERATION })).toEqual(stored);
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/send_feedback', search: '',
    body: { actor_id: ACTOR, operation_id: id, input: { command: { ...feedbackCommand, operationId: id } } } }]);
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  await expect(failing.sendFeedback({ userId: ACTOR }, feedbackCommand)).rejects.toThrow('feedback-unavailable');
  const response = await handleCommand(req(feedbackCommand), { ...deps, database: { ...deps.database, sendFeedback: failing.sendFeedback } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

// 2.0.9 (SQL76, M66): a follow-up on an answered report (escalate-feedback, receipted) and the invitations mark (see-invitations, no
// receipt, like see-notifications).
const escalateCommand = { kind: 'escalate-feedback' as const, operationId, feedbackId: 7, text: 'It still happens after the patch.' };
const invitationsCommand = { kind: 'see-invitations' as const, operationId, upToMs: 1_791_590_400_000 };

it('escalate-feedback takes exactly its keys', () => {
  expect(parseCommand(escalateCommand)).toEqual(escalateCommand);
  // The report rule: 10 to 1,000 characters once trimmed, counted in code points; the text travels as written.
  for (const text of ['  ten chars!  ', 'x'.repeat(1000), '😀'.repeat(1000), ` ${'y'.repeat(1000)}\n`, 'Line one.\nLine two.'])
    expect(parseCommand({ ...escalateCommand, text }), text.slice(0, 20)).toEqual({ ...escalateCommand, text });
  for (const text of ['', '         ', 'nine char', ' nine char ', 'x'.repeat(1001), '😀'.repeat(1001), 'ten chars\u0000!', 42, null, undefined, ['ten characters'], {}])
    expect(parseCommand({ ...escalateCommand, text }), JSON.stringify(text)?.slice(0, 20)).toBeNull();
  // A report id is a whole number from 1.
  for (const feedbackId of [1, 4242, Number.MAX_SAFE_INTEGER]) expect(parseCommand({ ...escalateCommand, feedbackId }), String(feedbackId)).not.toBeNull();
  for (const feedbackId of [0, -1, 1.5, '7', null, undefined, true, [], {}, NaN, Infinity, 2 ** 53])
    expect(parseCommand({ ...escalateCommand, feedbackId }), String(feedbackId)).toBeNull();
  const { text: _text, ...withoutText } = escalateCommand;
  const { feedbackId: _id, ...withoutId } = escalateCommand;
  for (const missing of [withoutText, withoutId]) expect(parseCommand(missing)).toBeNull();
  // No account, gladiator, category, details or follow-up number rides along: the sender is the verified session's.
  for (const extra of [{ ownerId: operationId }, { gladiatorId: operationId }, { category: 'bug' }, { details: null }, { n: 1 }, { followUp: 1 },
    { status: 'escalated' }, { extra: 1 }]) expect(parseCommand({ ...escalateCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  expect(parseCommand({ ...escalateCommand, operationId: 'bad' })).toBeNull();
});

it('see-invitations takes a whole non-negative upToMs', () => {
  expect(parseCommand(invitationsCommand)).toEqual(invitationsCommand);
  for (const upToMs of [0, 1, 4242, Number.MAX_SAFE_INTEGER]) expect(parseCommand({ ...invitationsCommand, upToMs }), String(upToMs)).not.toBeNull();
  for (const upToMs of [-1, 1.5, 0.5, '1', '', null, undefined, true, [], [1], {}, NaN, Infinity, -Infinity, 2 ** 53, 1e100])
    expect(parseCommand({ ...invitationsCommand, upToMs }), String(upToMs)).toBeNull();
  const { upToMs: _time, ...withoutTime } = invitationsCommand;
  expect(parseCommand(withoutTime)).toBeNull();
  for (const extra of [{ ownerId: operationId }, { gladiatorId: operationId }, { seenMs: 1 }, { extra: 1 }])
    expect(parseCommand({ ...invitationsCommand, ...extra }), JSON.stringify(extra)).toBeNull();
});

it('see-invitations writes no receipt and is not charged', async () => {
  expect(RECEIPTED_KINDS).not.toContain('see-invitations');
  expect(RECEIPTED_KINDS).toContain('escalate-feedback');
  expect(COMMAND_KINDS).toContain('see-invitations');
  // The adapter sends the account and the time only: no operation id, as see_notifications.
  const sent: Sent[] = [];
  const stored = { ok: true, value: { seenMs: 1_791_590_400_000 } };
  const database = createDatabase(backend(() => json(stored), sent));
  expect(await database.seeInvitations({ userId: ACTOR }, { ...invitationsCommand, operationId: OPERATION })).toEqual(stored);
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/see_invitations', search: '', body: { actor_id: ACTOR, up_to_ms: 1_791_590_400_000 } }]);
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  await expect(failing.seeInvitations({ userId: ACTOR }, invitationsCommand)).rejects.toThrow('invitations-unavailable');
  const response = await handleCommand(req(invitationsCommand), { ...deps, database: { ...deps.database, seeInvitations: failing.seeInvitations } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
});

it('routes escalate-feedback and see-invitations to their own database calls with the verified actor and the parsed command only', async () => {
  const calls: unknown[] = [];
  const never = (what: string) => async () => { throw new Error(`a follow-up and the invitations mark must not reach ${what}`); };
  const answers = [{ ok: true as const, receiptId: operationId, value: { feedbackId: 7, followUp: 1, left: 2 } }, { ok: false as const, code: 'conflict' as const },
    { ok: true as const, value: { seenMs: 1_791_590_400_000 } }, { ok: false as const, code: 'invalid' as const }];
  const routed: CommandDependencies = { ...deps, database: { ...deps.database, plan: never('planning'), inventory: never('the inventory'), market: never('the market'),
    createGladiator: never('creation'), readMessage: never('a read mark'), seeNotifications: never('notifications'), sendFeedback: never('feedback'),
    escalateFeedback: async (actor, command) => { calls.push({ actor, command }); return answers.shift() as never; },
    seeInvitations: async (actor, command) => { calls.push({ actor, command }); return answers.shift() as never; } } };
  const escalated = await handleCommand(req(escalateCommand), routed);
  expect([escalated.status, await escalated.json()]).toEqual([200, { ok: true, receiptId: operationId, value: { feedbackId: 7, followUp: 1, left: 2 } }]);
  const conflict = await handleCommand(req(escalateCommand), routed);
  expect([conflict.status, await conflict.json()]).toEqual([409, { ok: false, code: 'conflict' }]);
  const seen = await handleCommand(req(invitationsCommand), routed);
  expect([seen.status, await seen.json()]).toEqual([200, { ok: true, value: { seenMs: 1_791_590_400_000 } }]);
  const invalid = await handleCommand(req(invitationsCommand), routed);
  expect([invalid.status, await invalid.json()]).toEqual([400, { ok: false, code: 'invalid' }]);
  const actor = { userId: operationId };
  expect(calls).toEqual([{ actor, command: escalateCommand }, { actor, command: escalateCommand }, { actor, command: invitationsCommand },
    { actor, command: invitationsCommand }]);
  for (const bad of [{ ...escalateCommand, ownerId: operationId }, { ...escalateCommand, text: 'short' }, { ...invitationsCommand, upToMs: -1 }]) {
    const refused = await handleCommand(req(bad), routed);
    expect([refused.status, await refused.json()]).toEqual([400, { ok: false, code: 'invalid' }]);
  }
  expect(calls).toHaveLength(4);
  // Without the store's methods (an older adapter) both answer unavailable.
  const { escalateFeedback: _e, seeInvitations: _s, ...older } = routed.database;
  for (const command of [escalateCommand, invitationsCommand]) {
    const answer = await handleCommand(req(command), { ...routed, database: older });
    expect([answer.status, await answer.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
  }
  // Both are charged against the command rate limit before any parsing.
  const rate = { ...routed, database: { ...routed.database, consumeRateLimit: async () => 500 } };
  for (const command of [escalateCommand, invitationsCommand]) {
    const answer = await handleCommand(req(command), rate);
    expect([answer.status, await answer.json()]).toEqual([429, { ok: false, code: 'rate-limited', retryAfterMs: 500 }]);
  }
  expect(calls).toHaveLength(4);
});

it('sends an escalation to the escalate_feedback RPC with the actor, the canonical operation id and the command only, and maps action-limit as send-feedback does', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: 'r1', value: { feedbackId: 7, followUp: 2, left: 1 } };
  const database = createDatabase(backend(() => json(stored), sent));
  const id = OPERATION.toLowerCase();
  expect(await database.escalateFeedback({ userId: ACTOR }, { ...escalateCommand, operationId: OPERATION })).toEqual(stored);
  expect(sent).toEqual([{ method: 'POST', path: '/rest/v1/rpc/escalate_feedback', search: '',
    body: { actor_id: ACTOR, operation_id: id, input: { command: { ...escalateCommand, operationId: id } } } }]);
  const failing = createDatabase(backend(() => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500), []));
  await expect(failing.escalateFeedback({ userId: ACTOR }, escalateCommand)).rejects.toThrow('feedback-unavailable');
  const response = await handleCommand(req(escalateCommand), { ...deps, database: { ...deps.database, escalateFeedback: failing.escalateFeedback } });
  expect([response.status, await response.json()]).toEqual([503, { ok: false, code: 'unavailable' }]);
  const capped = createDatabase(backend(() => json({ code: ACTION_CAP_SQLSTATE, message: 'action-limit', details: null, hint: null }, 400), []));
  expect(await capped.escalateFeedback({ userId: ACTOR }, escalateCommand)).toEqual({ ok: false, code: 'action-limit' });
  expect(await capped.sendFeedback({ userId: ACTOR }, feedbackCommand)).toEqual({ ok: false, code: 'action-limit' });
});

/** A sold Sword L5 rare (sell value 39) in the owner read's buy-back list, beside the starter loadout (historical strength 28). */
const soldSword: ItemInstance = { ...itemOf('sword:5:rare', 'e5d0c1a2-3b4c-4d5e-8f60-718293a4b5c6'), origin: 'expedition' };
const sellerState: OwnerState = { ...buyerState, buyBack: [{ saleId: 12, item: soldSword, price: 39, soldAtMs: 1_791_590_400_000, expiresAtMs: 1_791_590_400_000 + 3_600_000 }] };

it('prepares a buy back from the owner read: the sold item and the historical strength it would give', () => {
  // Sword L5 rare, 4 x 11.7 = 46.8, replaces the starter sword's 24 beside light armor's 4.
  expect(prepareBuyBack(buyBackCommand, sellerState)).toEqual({ itemId: soldSword.id, baselinePeakStrength: 28, nextPeakStrength: 50.8 });
  // A weaker item than the loadout keeps the baseline.
  const weak = { ...sellerState, buyBack: [{ ...sellerState.buyBack[0], item: itemOf('sword:1:common', soldSword.id) }] };
  expect(prepareBuyBack(buyBackCommand, weak)).toEqual({ itemId: soldSword.id, baselinePeakStrength: 28, nextPeakStrength: 28 });
  // A sale the list does not hold (another gladiator's, expired or unknown) has no preparation; SQL answers from the sale.
  expect(prepareBuyBack({ ...buyBackCommand, saleId: 13 }, sellerState)).toBeNull();
  expect(prepareBuyBack(buyBackCommand, { ...sellerState, buyBack: [] })).toBeNull();
});

it('sends a buy back to the buy_back RPC after reading the owner state, with the preparation, and maps a deadlock to processing', async () => {
  const sent: Sent[] = [];
  let owner: unknown[] = [{ state: sellerState }];
  let answer = () => json({ ok: true, receiptId: 'r1', value: { itemId: soldSword.id, moneyDebit: 39 } });
  const database = createDatabase(backend(name => name === 'owner_state' ? json(owner) : answer(), sent));
  const id = OPERATION.toLowerCase();
  const command = { ...buyBackCommand, operationId: OPERATION };
  const rpc = (prepared: unknown) => ({ method: 'POST', path: '/rest/v1/rpc/buy_back', search: '',
    body: { actor_id: ACTOR, operation_id: id, input: { command: { ...buyBackCommand, operationId: id }, prepared } } });
  expect(await database.buyBack({ userId: ACTOR }, command)).toEqual({ ok: true, receiptId: 'r1', value: { itemId: soldSword.id, moneyDebit: 39 } });
  expect(sent.map(r => [r.method, r.path, r.search])).toEqual([['GET', '/rest/v1/owner_state', `?select=state&owner_id=eq.${ACTOR}`],
    ['POST', '/rest/v1/rpc/buy_back', '']]);
  expect(sent[1]).toEqual(rpc({ itemId: soldSword.id, baselinePeakStrength: 28, nextPeakStrength: 50.8 }));
  // Without a character, or with an older owner read that has no list, the call still reaches SQL (a committed receipt replays first).
  sent.length = 0; owner = [];
  await database.buyBack({ userId: ACTOR }, command);
  expect(sent[1]).toEqual(rpc(null));
  sent.length = 0; owner = [{ state: { ...sellerState, buyBack: undefined } }];
  await database.buyBack({ userId: ACTOR }, command);
  expect(sent[1]).toEqual(rpc(null));
  // A deadlock or serialization abort rolled back whole: a retryable processing. Any other error is unavailable.
  owner = [{ state: sellerState }];
  answer = () => json({ code: '40P01', message: 'deadlock detected', details: null, hint: null }, 500);
  expect(await database.buyBack({ userId: ACTOR }, command)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  answer = () => json({ code: 'XX000', message: 'secret database detail', details: null, hint: null }, 500);
  await expect(database.buyBack({ userId: ACTOR }, command)).rejects.toThrow('buy-back-unavailable');
});

// The daily action cap (2.0, SQL34 A1; S-01 residual): over the account's 1,000 receipted commands of the game day the receipt trigger
// raises SQLSTATE CLCAP, the whole command rolls back, and every receipted database call answers `action-limit` (409) instead of its
// generic unavailable error.
it('maps SQLSTATE CLCAP to 409 action-limit in every receipted database call (action cap)', async () => {
  const sent: Sent[] = [];
  const database = createDatabase(backend(name => name === 'owner_state' ? json([{ state: ownerFixture }]) : name === 'market_offers' ? json([])
    : json({ code: ACTION_CAP_SQLSTATE, message: 'action-limit', details: null, hint: null }, 400), sent));
  const actor = { userId: ACTOR };
  const look: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
  const calls: Record<string, () => Promise<unknown>> = {
    createGladiator: () => database.createGladiator(actor, create as Parameters<typeof database.createGladiator>[1]),
    plan: () => database.plan(actor, { kind: 'edit-schedule', operationId: OPERATION, expectedVersion: 1, phase: 'morning', choice: { kind: 'rest' } }),
    inventory: () => database.inventory(actor, { kind: 'buy-shop', operationId: OPERATION, catalogId: 'sword:1:common', catalogVersion: 'v1', quantity: 1 }),
    market: () => database.market(actor, { kind: 'buy-listing', operationId: OPERATION, listingId: LISTING }),
    setTournamentOptIn: () => database.setTournamentOptIn(actor, { kind: 'set-tournament-opt-in', operationId: OPERATION, enabled: true }),
    setAutoStaminaPotions: () => database.setAutoStaminaPotions(actor, { kind: 'set-auto-stamina-potions', operationId: OPERATION, enabled: true }),
    changeAppearance: () => database.changeAppearance(actor, { kind: 'change-appearance', operationId: OPERATION, appearance: look }),
    wearTitle: () => database.wearTitle(actor, { kind: 'wear-title', operationId: OPERATION, titleId: null }),
    sendFeedback: () => database.sendFeedback(actor, { kind: 'send-feedback', operationId: OPERATION, category: 'idea', text: 'A good idea here.', details: null }),
    escalateFeedback: () => database.escalateFeedback(actor, { kind: 'escalate-feedback', operationId: OPERATION, feedbackId: 1, text: 'It still happens.' }),
    buyBack: () => database.buyBack(actor, { kind: 'buy-back', operationId: OPERATION, saleId: 1 }),
    claimDailyReward: () => database.claimDailyReward(actor, { kind: 'claim-daily-reward', operationId: OPERATION }),
    claimWelcomeGift: () => database.claimWelcomeGift(actor, { kind: 'claim-welcome-gift', operationId: OPERATION }),
    claimGift: () => database.claimGift(actor, { kind: 'claim-gift', operationId: OPERATION, giftId: 'frozen-day-2026-12' }),
    seasonPassCommand: () => database.seasonPassCommand(actor, seasonDay),
    drinkStaminaPotion: () => database.drinkStaminaPotion(actor, { kind: 'drink-stamina-potion', operationId: OPERATION }),
    salvageItem: () => database.salvageItem(actor, { kind: 'salvage-item', operationId: OPERATION, itemId: ITEM }),
    forgeUpgrade: () => database.forgeUpgrade(actor, { kind: 'forge-upgrade', operationId: OPERATION, itemId: ITEM }),
    buyBagSlots: () => database.buyBagSlots(actor, { kind: 'buy-bag-slots', operationId: OPERATION }),
    redeemCoupon: () => database.redeemCoupon(actor, { kind: 'redeem-coupon', operationId: OPERATION, code: 'camp test' }),
    setLooks: () => database.setLooks(actor, { kind: 'set-looks', operationId: OPERATION, banner: 'none', pet: 'none' }),
    setPet: () => database.setPet(actor, { kind: 'set-pet', operationId: OPERATION, pet: 'camp-dog', name: 'Biscuit', lines: [], coat: null, stays: false }),
    reportPet: () => database.reportPet(actor, { kind: 'report-pet', operationId: OPERATION, gladiatorId: LISTING, pet: 'camp-dog' }),
    findFox: () => database.findFox(actor, { kind: 'find-fox', operationId: OPERATION }),
    buyDye: () => database.buyDye(actor, { kind: 'buy-dye', operationId: OPERATION, color: 'bronze' }),
    useDye: () => database.useDye(actor, { kind: 'use-dye', operationId: OPERATION, color: 'bronze' }),
    friendsCommand: () => database.friendsCommand(actor, { kind: 'send-friend-request', operationId: OPERATION, targetGladiatorId: LISTING }),
    homeCommand: () => database.homeCommand(actor, { kind: 'build-home', operationId, expectedTier: 0, quoteRevision: 1 }),
    savePveRole: () => database.savePveRole(actor, { kind: 'save-pve-role', operationId, expectedRevision: 0, roleId: null }),
    dungeonPartyCommand: () => database.dungeonPartyCommand(actor, { kind: 'create-dungeon-party', operationId: OPERATION,
      dungeonId: 'wolf-den', slotIndex: 1, targetGladiatorId: LISTING }),
    deepCommand: () => database.deepCommand(actor, { kind: 'plan-deep', operationId: OPERATION, depth: 15, slotIndex: 1 }),
    raidsCommand: () => database.raidsCommand(actor, { kind: 'plan-solo-raid', operationId: OPERATION, slotIndex: 1 }),
    rotationCommand: () => database.rotationCommand(actor, { kind: 'set-day-override', operationId: OPERATION,
      expectedVersion: 0, slotIndex: 1, choice: { kind: 'rest' } }),
  };
  // Every database method sends a receipted command except the rate charges, the three read marks and the private reads: a new
  // receipted method fails here until it maps the cap too.
  const receiptless = ['consumeRateLimit', 'consumeReadRate', 'readMessage', 'seeNotifications', 'seeInvitations', 'loadOwnedInventory', 'friendsRead', 'dungeonPartiesRead',
    'deepRead', 'homeRead', 'supporterShopRead', 'pveRolesRead', 'hardModeRead', 'scheduleRotationsRead', 'raidsRead', 'raidRunRead'];
  expect(Object.keys(calls).sort()).toEqual(Object.keys(database).filter(name => !receiptless.includes(name)).sort());
  for (const [name, call] of Object.entries(calls)) expect(await call(), name).toEqual({ ok: false, code: 'action-limit' });
  expect(statusFor('action-limit')).toBe(409);
  // Over HTTP: the refusal goes out as 409 with nothing else.
  const capped: CommandDependencies = { ...deps, database: { ...deps.database, changeAppearance: async () => ({ ok: false, code: 'action-limit' }) } };
  const response = await handleCommand(req({ kind: 'change-appearance', operationId, appearance: look }), capped);
  expect([response.status, await response.json()]).toEqual([409, { ok: false, code: 'action-limit' }]);
});

it('lists the receipted kinds: 70 served, 66 receipted (every mutation except presence and the three read marks)', () => {
  const receipted = ['accept-quest', 'answer-dungeon-party-invite', 'block-player', 'build-home', 'buy-back', 'buy-bag-slots', 'buy-dye', 'buy-listing', 'buy-shop', 'cancel-build', 'cancel-deep',
    'cancel-dungeon-party', 'cancel-dungeon-party-invite', 'cancel-friend-request',
    'cancel-listing', 'cancel-raid', 'cancel-spar-invite', 'change-appearance', 'claim-daily-reward', 'claim-gift', 'claim-season-day', 'claim-season-reward', 'claim-welcome-gift',
    'create-character', 'create-dungeon-party', 'create-listing', 'decline-home-invite', 'discard-item', 'drink-stamina-potion', 'edit-day-schedule', 'edit-home-trophy', 'edit-schedule',
    'escalate-feedback', 'find-fox', 'finish-quest', 'forge-upgrade',
    'invite-to-dungeon-party', 'leave-dungeon-party', 'plan-deep', 'plan-solo-raid', 'queue-build',
    'redeem-coupon', 'remove-friend', 'report-pet', 'respond-to-friend-request', 'respond-to-spar-invite', 'revoke-home-invite', 'salvage-item', 'save-pve-role', 'save-rotation', 'sell-item', 'send-feedback',
    'send-friend-request', 'send-home-invite', 'send-spar-invite', 'set-auto-stamina-potions', 'set-day-override', 'set-home-invitations', 'set-looks', 'set-pet', 'set-rotation-enabled', 'set-tournament-opt-in', 'unblock-player', 'upgrade-home', 'use-dye', 'wear-title'];
  expect(RECEIPTED_KINDS).toEqual(COMMAND_KINDS.filter(kind => !['presence', 'read-message', 'see-notifications', 'see-invitations'].includes(kind)));
  expect([...RECEIPTED_KINDS].sort()).toEqual(receipted);
  expect([...COMMAND_KINDS].sort()).toEqual([...receipted, 'presence', 'read-message', 'see-notifications', 'see-invitations'].sort());
  expect(receipted).toHaveLength(66);
  expect(new Set(COMMAND_KINDS).size).toBe(70);
});

// 2.0.4: weapon skins and dyes on the Edge.
it('parses set-looks with a weapon skin, both dyes and both eyes', () => {
  const looks = { kind: 'set-looks', operationId, weaponSkin: 'wildthorn-bow', armorDye: 'jade', weaponDye: null, showWeapon: true, showShield: false };
  expect(parseCommand(looks)).toEqual(looks);
  for (const extra of [{ weaponSkin: null }, { armorDye: null }, { showWeapon: false }, { showShield: true }]) {
    const one = { kind: 'set-looks', operationId, ...extra }; expect(parseCommand(one), JSON.stringify(extra)).toEqual(one);
  }
});
it('refuses set-looks with an unknown dye, a non-boolean eye or a weapon skin of a shield kind', () => {
  for (const extra of [{ armorDye: 'teal' }, { weaponDye: 'none' }, { armorDye: 1 }, { showWeapon: 'true' }, { showShield: 1 }, { showWeapon: null },
    { weaponSkin: 'wildthorn-shield' }, { weaponSkin: 'firebird-sword ' }, { weaponSkin: 'nope' }, { weaponSkin: 3 }, { price: 1 }])
    expect(parseCommand({ kind: 'set-looks', operationId, banner: 'none', ...extra }), JSON.stringify(extra)).toBeNull();
});
it('still parses the 2.0.3 set-looks shape', () => {
  for (const one of [{ banner: 'none' }, { pet: 'camp-dog' }, { skin: null }, { banner: 'supporter', pet: 'camp-dog', skin: null }]) {
    const command = { kind: 'set-looks', operationId, ...one }; expect(parseCommand(command)).toEqual(command);
  }
  expect(parseCommand({ kind: 'set-looks', operationId })).toBeNull();
});
it('parses buy-dye and use-dye with a known color only', () => {
  for (const kind of ['buy-dye', 'use-dye']) {
    const command = { kind, operationId, color: 'emerald' }; expect(parseCommand(command), kind).toEqual(command);
    for (const color of ['teal', '', null, 3, 'Bronze']) expect(parseCommand({ ...command, color }), `${kind} ${color}`).toBeNull();
    expect(parseCommand({ kind, operationId }), kind).toBeNull();
    expect(parseCommand({ ...command, price: 1 }), kind).toBeNull();
  }
});
// 2.0.7 (SQL74 B, M64): version 4 is the shop with the cats, the owl and the coats (public.supporter_shop_v4); v2 and v3 now hide them, so a
// 2.0.6 client that asks for version 3 keeps working.
it('serves read-supporter-shop version 4 from supporter_shop_v4, version 3 from v3 and the bare read from v2, and refuses another version', async () => {
  const requests: string[] = [];
  const client = createClient('http://local.supabase.test', 'service-role-test-only', { auth: { persistSession: false },
    global: { fetch: async (input) => { const name = new URL(String(input)).pathname.split('/').at(-1)!; requests.push(name);
      return Response.json(name === 'consume_command_rate' ? null : { from: name }); } } });
  const routed = { ...deps, database: createDatabase(client) };
  const v4 = await handleCommand(req({ kind: 'read-supporter-shop', version: 4 }), routed);
  expect([v4.status, await v4.json()]).toEqual([200, { ok: true, value: { from: 'supporter_shop_v4' } }]);
  const v3 = await handleCommand(req({ kind: 'read-supporter-shop', version: 3 }), routed);
  expect([v3.status, await v3.json()]).toEqual([200, { ok: true, value: { from: 'supporter_shop_v3' } }]);
  const v2 = await handleCommand(req({ kind: 'read-supporter-shop' }), routed);
  expect(await v2.json()).toEqual({ ok: true, value: { from: 'supporter_shop_v2' } });
  expect(requests.filter(name => name !== 'consume_command_rate')).toEqual(['supporter_shop_v4', 'supporter_shop_v3', 'supporter_shop_v2']);
  for (const bad of [{ version: 5 }, { version: 2 }, { version: 1 }, { version: '4' }, { version: '3' }, { version: 4.5 }, { version: null },
    { version: 4, extra: 1 }, { version: 3, extra: 1 }])
    expect((await handleCommand(req({ kind: 'read-supporter-shop', ...bad }), routed)).status, JSON.stringify(bad)).toBe(400);
  expect(requests.filter(name => name !== 'consume_command_rate')).toHaveLength(3);
});
it('routes buy-dye and use-dye to their own database methods, not the planner', async () => {
  const seen: string[] = [];
  const fail = async () => { seen.push('other'); return { ok: false as const, code: 'unavailable' as const }; };
  const routed: CommandDependencies = { ...deps, database: { ...deps.database, plan: fail, inventory: fail, market: fail, setLooks: fail, buyBagSlots: fail,
    buyDye: async (_actor, command) => { seen.push(`buy:${command.color}`); return { ok: true, receiptId: operationId, value: { color: command.color, unused: 1 } }; },
    useDye: async (_actor, command) => { seen.push(`use:${command.color}`); return { ok: true, receiptId: operationId, value: { color: command.color, endsAtMs: 5, unused: 0 } }; } } };
  const bought = await handleCommand(req({ kind: 'buy-dye', operationId, color: 'gold' }), routed);
  const used = await handleCommand(req({ kind: 'use-dye', operationId, color: 'jade' }), routed);
  expect([bought.status, used.status]).toEqual([200, 200]);
  expect(await used.json()).toEqual({ ok: true, receiptId: operationId, value: { color: 'jade', endsAtMs: 5, unused: 0 } });
  expect(seen).toEqual(['buy:gold', 'use:jade']);
});

// Patch 2.0.7 (SQL74, M64; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 7): pets at the edge. set-pet saves the words and
// the coat of one of the caller's own pets and the gladiator's choice to leave its pet in camp (a free change, as set-looks); report-pet
// reports another player's pet words as they are now; find-fox takes the fox's prize of the UTC day. Each is parsed with exactly its
// keys (the name and the lines already trimmed, as petNameOf and petLineOf give them), routed to its own database call after the
// command budget, and each database refusal passes through with its code.
const PET_OWNER = '5b1d7c2e-9a4f-4e3b-8c6d-2f1a0b9c8d7e';
const HEBREW = '\u05e9\u05dc\u05d5\u05dd \u05d7\u05d1\u05e8\u05d9\u05dd', CAT_FACE = '\u{1F63A}';
const petCommand = { kind: 'set-pet' as const, operationId, pet: 'winged-cat' as const, name: 'Mochi', lines: ['Mrrow.', HEBREW, `Nap time ${CAT_FACE}`],
  coat: 'ink', stays: true };
const reportCommand = { kind: 'report-pet' as const, operationId, gladiatorId: PET_OWNER, pet: 'camp-dog' as const };
const foxCommand = { kind: 'find-fox' as const, operationId };
const answerOf = async (response: Response) => [response.status, await response.json()];

it('accepts set-pet with exactly its keys, a known pet, trimmed words and a coat of that pet (2.0.7)', () => {
  expect(parseCommand(petCommand)).toEqual(petCommand);
  // No words yet, the pet's own colors and the choice to go along, for each of the six pets; and each pet's own five coats.
  for (const pet of PET_IDS) {
    const bare = { ...petCommand, pet, name: null, lines: [], coat: null, stays: false };
    expect(parseCommand(bare), pet).toEqual(bare);
    for (const coat of Object.keys(PET_COATS[pet])) expect(parseCommand({ ...bare, coat }), `${pet} ${coat}`).toEqual({ ...bare, coat });
  }
  // The gladiator name rule (3 to 20 letters, digits, spaces, _ and -), and a line of 1 to 60 code points in any language.
  for (const name of ['Rex', 'a'.repeat(20), 'Mr Whiskers_2-b']) expect(parseCommand({ ...petCommand, name }), name).not.toBeNull();
  for (const line of ['a', 'x'.repeat(60), CAT_FACE.repeat(60), 'a\u200Bb', '\u0645\u0631\u062d\u0628\u0627\u061C'])
    expect(parseCommand({ ...petCommand, lines: [line] }), line).not.toBeNull();
});

it('refuses set-pet with an extra or a missing key, a wrong pet, an untrimmed or unsafe word or another pet\'s coat (2.0.7)', () => {
  for (const extra of [{ gladiatorId: PET_OWNER }, { ownerId: PET_OWNER }, { price: 199 }, { pets: {} }, { petInCamp: true }, { petCoat: 'ink' }])
    expect(parseCommand({ ...petCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  for (const key of ['pet', 'name', 'lines', 'coat', 'stays'] as const) {
    const { [key]: _gone, ...missing } = petCommand;
    expect(parseCommand(missing), key).toBeNull();
  }
  for (const pet of ['none', 'fox', 'Owl', 'cat', '', null, 3]) expect(parseCommand({ ...petCommand, pet, coat: null }), String(pet)).toBeNull();
  // A name is sent trimmed: an untrimmed name is invalid, as is one outside the rule.
  for (const name of [' Mochi', 'Mochi ', 'Mochi\t', '\u00A0Mochi', 'Mochi\uFEFF', 'Mo', 'a'.repeat(21), 'Mo!chi', 'M\u00f6chi', '', '   ', 5, ['Mochi']])
    expect(parseCommand({ ...petCommand, name }), JSON.stringify(name)).toBeNull();
  // At most three lines, each sent trimmed, 1 to 60 code points, with no control, separator or text-direction character.
  for (const lines of [['a', 'b', 'c', 'd'], [' Mrrow.'], ['Mrrow. '], ['Mrrow.\n'], [''], ['   '], ['x'.repeat(61)], [CAT_FACE.repeat(61)],
    ['a\u202Eb'], ['a\u200Fb'], ['a\u2028b'], ['a\u0000b'], ['\ud800'], [5], [null], 'Mrrow.', null, {}])
    expect(parseCommand({ ...petCommand, lines }), JSON.stringify(lines)).toBeNull();
  // The winged cat's coats only: another pet's coat, a coat sku or a coat name is invalid.
  for (const coat of ['pearl', 'snowy', 'Ink', 'ink ', '', 'coat:winged-cat:ink', 5, true])
    expect(parseCommand({ ...petCommand, coat }), JSON.stringify(coat)).toBeNull();
  expect(parseCommand({ ...petCommand, pet: 'camp-dog', coat: 'rose' })).toBeNull();
  for (const stays of ['true', 1, 0, null]) expect(parseCommand({ ...petCommand, stays }), JSON.stringify(stays)).toBeNull();
  expect(parseCommand({ ...petCommand, operationId: 'bad' })).toBeNull();
});

it('accepts report-pet and find-fox with exactly their keys (2.0.7)', () => {
  expect(parseCommand(reportCommand)).toEqual(reportCommand);
  for (const pet of PET_IDS) expect(parseCommand({ ...reportCommand, pet }), pet).not.toBeNull();
  for (const extra of [{ name: 'Mochi' }, { lines: [] }, { reporterId: PET_OWNER }, { reason: 'rude' }])
    expect(parseCommand({ ...reportCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  for (const bad of [{ pet: 'fox' }, { pet: 'none' }, { pet: null }, { gladiatorId: 'not-a-uuid' }, { gladiatorId: null }, { gladiatorId: 7 }])
    expect(parseCommand({ ...reportCommand, ...bad }), JSON.stringify(bad)).toBeNull();
  for (const key of ['gladiatorId', 'pet'] as const) {
    const { [key]: _gone, ...missing } = reportCommand;
    expect(parseCommand(missing), key).toBeNull();
  }
  expect(parseCommand(foxCommand)).toEqual(foxCommand);
  for (const extra of [{ gold: 22 }, { prize: 'gold' }, { day: 20_000 }, { gladiatorId: PET_OWNER }, { tree: 'oak-3' }])
    expect(parseCommand({ ...foxCommand, ...extra }), JSON.stringify(extra)).toBeNull();
  for (const command of [reportCommand, foxCommand]) expect(parseCommand({ ...command, operationId: 'bad' }), command.kind).toBeNull();
});

it('keeps the older set-looks shapes working, takes the cats and the owl, and refuses the read-only pet fields (2.0.7)', () => {
  // A 2.0.3 or 2.0.4 client's set-looks is unchanged: the coat and the stays choice are set-pet's, petCoat and petInCamp only reads.
  for (const one of [{ banner: 'none' }, { pet: 'camp-dog' }, { pet: 'none' }, { skin: null }, { banner: 'supporter', pet: 'camp-dog', skin: null },
    { weaponSkin: 'wildthorn-bow', armorDye: 'jade', weaponDye: null, showWeapon: true, showShield: false }]) {
    const command = { kind: 'set-looks', operationId, ...one };
    expect(parseCommand(command), JSON.stringify(one)).toEqual(command);
  }
  for (const pet of ['winged-cat', 'tabby-cat', 'owl']) {
    const command = { kind: 'set-looks', operationId, pet };
    expect(parseCommand(command), pet).toEqual(command);
  }
  for (const extra of [{ petCoat: 'ink' }, { petCoat: null }, { petInCamp: true }, { coat: 'ink' }, { stays: true }, { petStays: true }])
    expect(parseCommand({ kind: 'set-looks', operationId, pet: 'winged-cat', ...extra }), JSON.stringify(extra)).toBeNull();
});

it('routes set-pet, report-pet and find-fox to their own database calls after the budget, and passes each refusal through (2.0.7)', async () => {
  const calls: unknown[] = [];
  const petValue = { pet: 'winged-cat', name: 'Mochi', lines: petCommand.lines, coat: 'ink', stays: true };
  const refusal = (code: ApiErrorCode, extra: object = {}) => ({ ok: false, code, ...extra });
  // Each database answer and the HTTP status it goes out with.
  const answers: Record<'setPet' | 'reportPet' | 'findFox', [unknown, number][]> = {
    setPet: [[{ ok: true, receiptId: operationId, value: petValue }, 200], [{ ok: true, value: petValue }, 200], [refusal('not-owned'), 409],
      [refusal('daily-limit'), 409], [refusal('not-found'), 404], [refusal('conflict'), 409], [refusal('invalid'), 400], [refusal('action-limit'), 409]],
    reportPet: [[{ ok: true, receiptId: operationId, value: { reported: true } }, 200], [refusal('own-pet'), 409], [refusal('nothing-to-report'), 409],
      [refusal('already-reported'), 409], [refusal('daily-limit'), 409], [refusal('not-found'), 404], [refusal('conflict'), 409]],
    findFox: [[{ ok: true, receiptId: operationId, value: { prize: 'gold', gold: 22, soldFor: 0 } }, 200], [refusal('already-found'), 409],
      [refusal('processing', { retryAfterMs: 1000 }), 409], [refusal('not-found'), 404], [refusal('conflict'), 409]],
  };
  const pending = structuredClone(answers);
  const record = (method: keyof typeof answers) => async (actor: unknown, command: unknown) => {
    calls.push({ method, actor, command });
    return pending[method].shift()![0];
  };
  const never = async () => { throw new Error('a pet command must not reach another transaction'); };
  const routed = { ...deps, database: { ...deps.database, plan: never, inventory: never, market: never, setLooks: never, redeemCoupon: never,
    consumeRateLimit: async (actor: unknown, creation: boolean) => { calls.push({ rate: { actor, creation } }); return null; },
    setPet: record('setPet'), reportPet: record('reportPet'), findFox: record('findFox') } } as CommandDependencies;
  const commands = { setPet: petCommand, reportPet: reportCommand, findFox: foxCommand };
  for (const method of ['setPet', 'reportPet', 'findFox'] as const) {
    for (const [answer, status] of answers[method]) {
      const response = await handleCommand(req(commands[method]), routed);
      expect([response.status, await response.json()], `${method} ${JSON.stringify(answer)}`).toEqual([status, answer]);
    }
  }
  const actor = { userId: operationId };
  expect(calls).toEqual((['setPet', 'reportPet', 'findFox'] as const).flatMap(method => answers[method].flatMap(() => [
    { rate: { actor, creation: false } }, { method, actor, command: commands[method] }])));
  // A malformed body is charged the budget and answered invalid; it never reaches the database.
  calls.length = 0;
  for (const bad of [{ ...petCommand, name: ' Mochi' }, { ...petCommand, coat: 'snowy' }, { ...reportCommand, pet: 'fox' }, { ...foxCommand, gold: 99 }])
    expect(await answerOf(await handleCommand(req(bad), routed)), JSON.stringify(bad)).toEqual([400, { ok: false, code: 'invalid' }]);
  expect(calls).toEqual(Array(4).fill({ rate: { actor, creation: false } }));
  // A database without the pet calls answers unavailable.
  const { setPet: _a, reportPet: _b, findFox: _c, ...without } = routed.database;
  for (const command of Object.values(commands))
    expect(await answerOf(await handleCommand(req(command), { ...routed, database: without })), command.kind).toEqual([503, { ok: false, code: 'unavailable' }]);
});

it('answers each new pet refusal as 409, and passes a coat code\'s pet-needed through (2.0.7)', async () => {
  const codes: ApiErrorCode[] = ['not-owned', 'pet-needed', 'own-pet', 'nothing-to-report', 'already-reported', 'already-found'];
  for (const code of codes) expect(statusFor(code), code).toBe(409);
  // The exhaustive Marketplace formatter keeps them on its generic fallback: a market command never answers them.
  for (const code of codes) expect(marketErrorText(code, 'buy-listing'), code).toBe(marketErrorText('unavailable', 'buy-listing'));
  // A coat code without its pet (SQL74 B): redeem_coupon writes nothing and answers pet-needed.
  const routed: CommandDependencies = { ...deps, database: { ...deps.database, redeemCoupon: async () => ({ ok: false, code: 'pet-needed' }) } };
  const response = await handleCommand(req({ kind: 'redeem-coupon', operationId, code: 'COAT-OWL-1234' }), routed);
  expect(await answerOf(response)).toEqual([409, { ok: false, code: 'pet-needed' }]);
});

it('sends set_pet, report_pet and find_fox the canonical command only, with lowercase ids, and maps aborts to processing (2.0.7)', async () => {
  const sent: Sent[] = [];
  const stored = { ok: true, receiptId: operationId, value: { reported: true } };
  let error: string | null = null;
  const database = createDatabase(backend(() => error ? json({ code: error, message: 'private detail' }, 500) : json(stored), sent));
  const actor = { userId: ACTOR };
  const set = { ...petCommand, operationId: OPERATION };
  const report = { ...reportCommand, operationId: OPERATION, gladiatorId: PET_OWNER.toUpperCase() };
  const fox = { ...foxCommand, operationId: OPERATION };
  expect(await database.setPet(actor, set)).toEqual(stored);
  expect(await database.reportPet(actor, report)).toEqual(stored);
  expect(await database.findFox(actor, fox)).toEqual(stored);
  const lower = OPERATION.toLowerCase();
  const rpc = (name: string, command: object) => ({ method: 'POST', path: `/rest/v1/rpc/${name}`, search: '',
    body: { actor_id: ACTOR, operation_id: lower, input: { command } } });
  // The words travel exactly as parsed (trimmed already), and the reported gladiator in canonical lowercase, as SQL compares receipts.
  expect(sent).toEqual([rpc('set_pet', { ...set, operationId: lower }),
    rpc('report_pet', { ...report, operationId: lower, gladiatorId: PET_OWNER }), rpc('find_fox', { ...fox, operationId: lower })]);
  for (error of ['40P01', '40001']) {
    expect(await database.setPet(actor, set), error).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    expect(await database.reportPet(actor, report), error).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    expect(await database.findFox(actor, fox), error).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
  }
  error = 'XX000';
  await expect(database.setPet(actor, set)).rejects.toThrow('pet-unavailable');
  await expect(database.reportPet(actor, report)).rejects.toThrow('pet-report-unavailable');
  await expect(database.findFox(actor, fox)).rejects.toThrow('fox-unavailable');
});
