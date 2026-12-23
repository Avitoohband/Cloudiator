import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { prepareCreation } from '../../supabase/functions/_shared/backend/database.ts';
import { handleWorker, prepareActivityV1 } from '../../supabase/functions/_shared/backend/jobs.ts';
import { createCheckoutHandler, createWebhookHandler, createReconcileHandler } from '../../supabase/functions/_shared/backend/payments.ts';
import type { PaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { PayPalClient } from '../../supabase/functions/_shared/backend/paypal.ts';

// Executed by the pinned Deno runtime as a mandatory part of `npm run typecheck`.
// Database/Auth authority is separately verified by the real local integration suite.
Deno.test('Edge runtime loads payment handlers and refuses unauthenticated work without dependencies', async () => {
  let invalidAttempts = 0;
  const store = new Proxy({} as PaymentStore, { get() {
    invalidAttempts++; throw Error('Malformed webhook reached the database');
  } });
  const deps = { env: 'fake' as const, store, paypal: {} as PayPalClient };
  const checkout = createCheckoutHandler({ ...deps, allowedOrigins: [], verifyActor: async () => { throw Error('unauthenticated'); }, consumeRate: async () => { throw Error('Unexpected rate access'); } });
  const webhook = createWebhookHandler(deps);
  const reconcile = createReconcileHandler({ ...deps, secret: crypto.randomUUID() + crypto.randomUUID() });
  const request = () => new Request('http://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  if ((await checkout(request())).status !== 401 || (await webhook(request())).status !== 400 || (await reconcile(request())).status !== 401
    || invalidAttempts !== 0) throw Error('Payment authorization boundary failed');
});

Deno.test('Edge runtime loads canonical domain modules and enforces the command boundary', async () => {
  const id = '8d2f0216-c41a-4056-89aa-8f0c1da612e0';
  const command = { kind: 'create-character' as const, operationId: id, name: 'Runtime Fighter', classId: 'guardian' as const,
    allocation: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 } };
  const prepared = prepareCreation(command);
  if (prepared.staminaMaximum !== 104 || prepared.starterItems[0].stats.damage !== 6) throw new Error('Canonical creation preparation failed');
  const response = await handleCommand(new Request('http://local', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...command, ownerId: id }) }), {
    allowedOrigins: [], verifyActor: async () => ({ userId: id }),
    database: { plan: async () => { throw new Error('Untrusted command reached mutation'); }, inventory: async () => { throw new Error('Untrusted command reached mutation'); },
      consumeRateLimit: async () => null, createGladiator: async () => { throw new Error('Untrusted command reached mutation'); },
      market: async () => { throw new Error('Untrusted command reached mutation'); }, setTournamentOptIn: async () => { throw new Error('Untrusted command reached mutation'); },
      changeAppearance: async () => { throw new Error('Untrusted command reached mutation'); }, wearTitle: async () => { throw new Error('Untrusted command reached mutation'); }, readMessage: async () => { throw new Error('Untrusted command reached mutation'); },
      seeNotifications: async () => { throw new Error('Untrusted command reached mutation'); },
      sendFeedback: async () => { throw new Error('Untrusted command reached mutation'); }, buyBack: async () => { throw new Error('Untrusted command reached mutation'); },
      claimDailyReward: async () => { throw new Error('Untrusted command reached mutation'); },
      claimWelcomeGift: async () => { throw new Error('Untrusted command reached mutation'); },
      claimGift: async () => { throw new Error('Untrusted command reached mutation'); },
      seasonPassCommand: async () => { throw new Error('Untrusted command reached mutation'); },
      drinkStaminaPotion: async () => { throw new Error('Untrusted command reached mutation'); }, salvageItem: async () => { throw new Error('Untrusted command reached mutation'); },
      forgeUpgrade: async () => { throw new Error('Untrusted command reached mutation'); }, buyBagSlots: async () => { throw Error('Untrusted payment command'); },
      redeemCoupon: async () => { throw Error('Untrusted payment command'); }, setLooks: async () => { throw Error('Untrusted payment command'); },
      supporterShopRead: async () => { throw Error('Untrusted Supporter shop read'); },
      friendsCommand: async () => { throw Error('Untrusted social command'); }, friendsRead: async () => { throw Error('Untrusted social read'); },
      dungeonPartyCommand: async () => { throw Error('Untrusted party command'); }, dungeonPartiesRead: async () => { throw Error('Untrusted party read'); } },
  });
  if (response.status !== 400 || (await response.json()).code !== 'invalid') throw new Error('Authority rejection failed');
});

// Task 24.1 (plan Decision 9): the preflight's Max-Age in the Edge runtime itself, beside the Node unit test.
Deno.test('Edge runtime lets the browser cache a granted command preflight, and grants another origin nothing', async () => {
  const deps = { allowedOrigins: ['http://127.0.0.1:3000'], verifyActor: async () => { throw new Error('A preflight reached identity'); },
    database: {} as Parameters<typeof handleCommand>[1]['database'] };
  const preflight = (origin: string) => handleCommand(new Request('http://local', { method: 'OPTIONS', headers: { Origin: origin } }), deps);
  const allowed = await preflight('http://127.0.0.1:3000');
  if (allowed.status !== 204 || allowed.headers.get('Access-Control-Allow-Origin') !== 'http://127.0.0.1:3000'
    || allowed.headers.get('Access-Control-Max-Age') !== '7200') throw new Error('Preflight cache grant failed');
  const refused = await preflight('https://evil.example');
  if (refused.status !== 403 || [...refused.headers.keys()].some(name => name.startsWith('access-control-'))) throw new Error('Preflight refusal failed');
});

Deno.test('Edge runtime loads canonical activity preparation and enforces the private worker secret', async () => {
  const gladiatorId = '8d2f0216-c41a-4056-89aa-8f0c1da612e0';
  const prepared = prepareActivityV1({ gladiatorId, slotIndex: 300, rulesVersion: 'v1', level: 1, earnedPoints: 10, items: [],
    build: { version: 1, classId: 'berserker', stance: 'balanced', allocations: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
      equipment: { weapon: null, offHand: null, head: null, body: null, feet: null } } });
  if (prepared.costs.training !== 20 || prepared.costs.rest !== 0 || prepared.staminaMaximum !== 100) throw new Error('Canonical activity preparation failed');
  const response = await handleWorker(new Request('http://local', { method: 'POST', headers: { Authorization: 'Bearer publishable-key' } }), {
    secret: 'deno-runtime-worker-secret-0123456789abcdef', run: async () => { throw new Error('Unauthenticated worker reached the database'); },
  });
  if (response.status !== 401) throw new Error('Worker authority rejection failed');
});

// Patch 1.7: the wear-title route in the Edge runtime itself: only a 1.7 title id or null reaches the transaction, with the parsed command only.
Deno.test('Edge runtime routes wear-title to its own transaction and refuses an unknown title id', async () => {
  const id = '8d2f0216-c41a-4056-89aa-8f0c1da612e0';
  const calls: unknown[] = [];
  const refuse = async () => { throw new Error('A title wear reached another transaction'); };
  const deps = { allowedOrigins: [], verifyActor: async () => ({ userId: id }),
    database: { plan: refuse, inventory: refuse, market: refuse, consumeRateLimit: async () => null, createGladiator: refuse, setTournamentOptIn: refuse,
      changeAppearance: refuse, readMessage: refuse, seeNotifications: refuse, sendFeedback: refuse, buyBack: refuse, claimDailyReward: refuse, claimWelcomeGift: refuse, claimGift: refuse, seasonPassCommand: refuse,
      drinkStaminaPotion: refuse, salvageItem: refuse, forgeUpgrade: refuse, buyBagSlots: refuse, redeemCoupon: refuse, setLooks: refuse, supporterShopRead: refuse,
      friendsCommand: refuse, friendsRead: refuse, dungeonPartyCommand: refuse, dungeonPartiesRead: refuse,
      wearTitle: async (actor: unknown, command: unknown) => { calls.push({ actor, command }); return { ok: true as const, receiptId: id, value: { titleId: 'pathfinder', receivedAtMs: 1 } }; } } };
  const send = (body: unknown) => handleCommand(new Request('http://local', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), deps);
  const command = { kind: 'wear-title', operationId: id, titleId: 'pathfinder' };
  const worn = await send(command);
  if (worn.status !== 200 || (await worn.json()).value.titleId !== 'pathfinder') throw new Error('Wear-title routing failed');
  const unknown = await send({ ...command, titleId: 'outfitter' });
  if (unknown.status !== 400 || (await unknown.json()).code !== 'invalid') throw new Error('Unknown title id was not refused');
  const extra = await send({ ...command, gladiatorId: id });
  if (extra.status !== 400) throw new Error('Extra authority was not refused');
  if (JSON.stringify(calls) !== JSON.stringify([{ actor: { userId: id }, command }])) throw new Error('The transaction got more than the parsed command');
});

Deno.test('Edge runtime returns a receipt-free set-looks success for an unchanged choice', async () => {
  const operationId = '8d2f0216-c41a-4056-89aa-8f0c1da612e0';
  const userId = '7d2f0216-c41a-4056-89aa-8f0c1da612e0';
  const command = { kind: 'set-looks', operationId, banner: 'none', pet: 'none' };
  let calls = 0;
  const refuse = async () => { throw new Error('A Looks change reached another transaction'); };
  const database = {
    plan: refuse, inventory: refuse, market: refuse, createGladiator: refuse, setTournamentOptIn: refuse,
    changeAppearance: refuse, wearTitle: refuse, readMessage: refuse, seeNotifications: refuse, sendFeedback: refuse,
    buyBack: refuse, claimDailyReward: refuse, claimWelcomeGift: refuse, claimGift: refuse, seasonPassCommand: refuse, drinkStaminaPotion: refuse, salvageItem: refuse, forgeUpgrade: refuse,
    buyBagSlots: refuse, redeemCoupon: refuse, supporterShopRead: refuse,
    friendsCommand: refuse, friendsRead: refuse, dungeonPartyCommand: refuse, dungeonPartiesRead: refuse,
    consumeRateLimit: async () => null,
    setLooks: async (actor, input) => {
      calls++;
      if (actor.userId !== userId || input.operationId !== operationId || input.banner !== 'none' || input.pet !== 'none') {
        throw new Error('The Looks transaction received the wrong actor or choice');
      }
      return { ok: true, value: { banner: 'none', pet: 'none' } };
    },
  } satisfies Parameters<typeof handleCommand>[1]['database'];
  const response = await handleCommand(new Request('http://local', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(command) }), {
    allowedOrigins: [], verifyActor: async () => ({ userId }), database,
  });
  const result = await response.json();
  if (response.status !== 200 || calls !== 1 || result.ok !== true || 'receiptId' in result
    || result.value?.banner !== 'none' || result.value?.pet !== 'none') throw new Error('Receipt-free Looks response failed');
});

// 2.0.7 (SQL74 A): the runtime's own Unicode regex decides a pet's words. A Hebrew and an emoji line pass to set_pet unchanged as a
// free change; an untrimmed name or a text-direction override is invalid and never reaches the database.
Deno.test('Edge runtime passes a set-pet in any language and refuses untrimmed or unsafe pet words', async () => {
  const operationId = '8d2f0216-c41a-4056-89aa-8f0c1da612e0';
  const lines = ['\u05e9\u05dc\u05d5\u05dd \u05d7\u05d1\u05e8\u05d9\u05dd', 'Nap time \u{1F63A}'];
  const command = { kind: 'set-pet', operationId, pet: 'winged-cat', name: 'Mochi', lines, coat: 'ink', stays: true };
  const sent: unknown[] = [];
  const refuse = async () => { throw new Error('A pet change reached another transaction'); };
  const database = {
    plan: refuse, inventory: refuse, market: refuse, createGladiator: refuse, setTournamentOptIn: refuse,
    changeAppearance: refuse, wearTitle: refuse, readMessage: refuse, seeNotifications: refuse, sendFeedback: refuse,
    buyBack: refuse, claimDailyReward: refuse, claimWelcomeGift: refuse, claimGift: refuse, seasonPassCommand: refuse, drinkStaminaPotion: refuse, salvageItem: refuse, forgeUpgrade: refuse,
    buyBagSlots: refuse, redeemCoupon: refuse, setLooks: refuse, supporterShopRead: refuse,
    friendsCommand: refuse, friendsRead: refuse, dungeonPartyCommand: refuse, dungeonPartiesRead: refuse, reportPet: refuse, findFox: refuse,
    consumeRateLimit: async () => null,
    setPet: async (_actor, input) => {
      sent.push(input);
      return { ok: true, value: { pet: input.pet, name: input.name, lines: input.lines, coat: input.coat, stays: input.stays } };
    },
  } satisfies Parameters<typeof handleCommand>[1]['database'];
  const send = (body: unknown) => handleCommand(new Request('http://local', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body) }), { allowedOrigins: [], verifyActor: async () => ({ userId: operationId }), database });
  const saved = await send(command);
  const result = await saved.json();
  if (saved.status !== 200 || 'receiptId' in result || JSON.stringify(sent) !== JSON.stringify([command])) throw new Error('set-pet pass-through failed');
  for (const bad of [{ ...command, name: ' Mochi' }, { ...command, lines: ['a\u202Eb'] }, { ...command, lines: [' Mrrow.'] }, { ...command, coat: 'snowy' }]) {
    const response = await send(bad);
    if (response.status !== 400 || (await response.json()).code !== 'invalid') throw new Error('An invalid set-pet was not refused');
  }
  if (sent.length !== 1) throw new Error('An invalid set-pet reached the database');
});
