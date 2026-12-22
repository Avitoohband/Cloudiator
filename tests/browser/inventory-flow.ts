import { randomUUID } from 'node:crypto';
import { expect, type BrowserContext } from './fixtures';
import { ownerFixture, itemFixture } from '../fixtures/domain';
import type { ItemInstance } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { salvageYield } from '../../supabase/functions/_shared/domain/forge';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import { SLOT_MS, emptyWorld, isPresence, routeLiveReads } from './live-routes';

// The routed live owner shared by the Inventory and sound specs (moved out of inventory.spec.ts in 2.0.6 Task 18, with Buy back added): a
// signed-in player, the owner read, and the server's own answers to the trades and the gear commands.
/** The pieces of the gear scenario by name: the player wears the sword, the shield and the light armor. */
export const GEAR = ['sword:1:common', 'sword:1:uncommon', 'spear:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'light-armor:1:common'] as const;
export type GearName = 'sword' | 'sword2' | 'spear' | 'shield' | 'helmet' | 'armor';
export const GEAR_NAMES: GearName[] = ['sword', 'sword2', 'spear', 'shield', 'helmet', 'armor'];

/** `rulesVersion`: the active rules version the revision read names (Patch 1.6; the live transport's 'v1' when left out). */
export async function inventoryFlow(context: BrowserContext, options: { gear?: boolean; rulesVersion?: string } = {}) {
  const state = structuredClone(ownerFixture);
  state.wallets = { money: 300, renown: 100 };
  state.inventory = ['axe:1:common', 'sword:1:renown', 'light-armor:1:common'].map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  state.inventory[2].reservation = { kind: 'equipment', referenceId: state.gladiatorId };
  /** The gear scenario's pieces by name (empty unless `gear`), worn ones reserved by their build as the server does. */
  const pieces = {} as Record<GearName, ItemInstance>;
  if (options.gear) {
    state.processedSlotIndex = Math.floor(Date.now() / SLOT_MS);
    state.inventory = GEAR.map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
    GEAR_NAMES.forEach((name, index) => { pieces[name] = state.inventory[index]; });
    state.currentBuild.equipment = { weapon: pieces.sword.id, offHand: pieces.shield.id, head: null, body: pieces.armor.id, feet: null };
    for (const worn of [pieces.sword, pieces.shield, pieces.armor]) worn.reservation = { kind: 'equipment', referenceId: state.gladiatorId };
  }
  const commands: GameCommand[] = [], receipts = new Map<string, unknown>();
  let lose = false, code = '', sales = 0, refuseAt = 0, refuseCode = '', ownerDown = false;
  const user = { id: randomUUID(), aud: 'authenticated', role: 'authenticated', email: 'inventory@example.invalid',
    app_metadata: { provider: 'google', providers: ['google'] }, user_metadata: {}, identities: [], created_at: new Date().toISOString() };
  await context.addInitScript(({ user }) => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const token = `${btoa(JSON.stringify({ alg: 'HS256' }))}.${btoa(JSON.stringify({ sub: user.id, exp }))}.test-only`;
    localStorage.setItem('sb-127-auth-token', JSON.stringify({ access_token: token, refresh_token: 'test-only', token_type: 'bearer', expires_at: exp, expires_in: 3600, user }));
  }, { user });
  // The live camp's public reads; this spec's own handler (registered next, so it runs first) hands it everything else.
  const live = await routeLiveReads(context, { world: emptyWorld(), rulesVersion: options.rulesVersion });
  await context.route('http://127.0.0.1:54321/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname;
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    const json = (body: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (path === '/auth/v1/user') return json(user);
    if (path === '/auth/v1/logout') return route.fulfill({ status: 204, headers });
    // `failOwnerReads(true)`: the owner read fails (a server error) until it is turned off again.
    if (path === '/rest/v1/owner_state') return ownerDown ? json({ message: 'unavailable' }, 503) : json([{ state }]);
    // The player's presence (Task 23.9) is the live transport's.
    if (path === '/functions/v1/game-command' && isPresence(request)) return route.fallback();
    if (path === '/functions/v1/game-command') {
      const command = request.postDataJSON() as GameCommand; commands.push(command);
      expect(request.headers().authorization).toMatch(/^Bearer /);
      expect(command).not.toHaveProperty('ownerId');
      if (code) return json({ ok: false, code }, 409);
      let result = receipts.get(command.operationId);
      // A sale or a salvage the test refuses (the `at`-th sell-item or salvage-item this page sends): the server answers it with `code`
      // and nothing changes.
      if (!result && (command.kind === 'sell-item' || command.kind === 'salvage-item') && refuseAt && ++sales === refuseAt) return json({ ok: false, code: refuseCode }, 409);
      if (!result) {
        if (command.kind === 'buy-shop') {
          if (command.catalogId === 'banner') { state.wallets.renown -= 50; state.ownedCosmetics.push({ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' }); }
          else {
            state.wallets.money -= 40 * command.quantity;
            for (let i = 0; i < command.quantity; i++) state.inventory.push({ ...itemFixture(CATALOG_V1.items[command.catalogId]), id: randomUUID() });
          }
        } else if (command.kind === 'sell-item' || command.kind === 'discard-item') {
          const sold = state.inventory.find(item => item.id === command.itemId);
          const unit = sold ? (CATALOG_V1.items[sold.catalogId] ?? CATALOG_V1.salvage).npcSellValue ?? 0 : 0;
          if (sold && sold.quantity > command.quantity) sold.quantity -= command.quantity;
          else state.inventory = state.inventory.filter(item => item.id !== command.itemId);
          if (command.kind === 'sell-item' && sold) state.wallets.money += unit * command.quantity;
        } else if (command.kind === 'buy-back') {
          // As the server does: the sale leaves the Buy back list and its piece is in the bag again.
          const sale = state.buyBack.find(entry => entry.saleId === command.saleId);
          if (!sale) return json({ ok: false, code: 'expired' }, 409);
          state.buyBack = state.buyBack.filter(entry => entry.saleId !== sale.saleId);
          state.wallets.money -= sale.price;
          state.inventory.push(sale.item);
        } else if (command.kind === 'salvage-item') {
          // As the server does: the piece leaves, and its salvage joins the first free salvage stack (or opens one).
          const piece = state.inventory.find(item => item.id === command.itemId);
          if (!piece) return json({ ok: false, code: 'not-found' }, 409);
          const salvage = salvageYield(piece)!;
          state.inventory = state.inventory.filter(item => item.id !== piece.id);
          let stack = state.inventory.find(item => item.catalogId === CATALOG_V1.salvage.id && item.reservation === null);
          if (!stack) {
            stack = { id: randomUUID(), ownerId: state.gladiatorId, catalogId: CATALOG_V1.salvage.id, catalogVersion: CATALOG_V1.version, tier: 1, rarity: 'common',
              stats: structuredClone(CATALOG_V1.salvage.stats), quantity: 0, origin: 'expedition', binding: 'tradable', reservation: null };
            state.inventory.push(stack);
          }
          stack.quantity += salvage;
          const salvageOwned = state.inventory.filter(item => item.catalogId === CATALOG_V1.salvage.id).reduce((n, item) => n + item.quantity, 0);
          result = { ok: true, receiptId: randomUUID(), value: { itemId: piece.id, salvage, salvageOwned } };
        } else if (command.kind === 'queue-build' || command.kind === 'cancel-build') {
          // As the server does: a stale version is a conflict, a queue replaces the pending build, a cancel clears it.
          if (command.expectedVersion !== state.buildVersion) return json({ ok: false, code: 'conflict' }, 409);
          const current = state.currentBuild;
          // The class and every attribute are fixed at the current build's (a class change or a lower attribute is invalid).
          if (command.kind === 'queue-build' && (command.classId !== current.classId
            || (Object.keys(current.allocations) as (keyof typeof current.allocations)[]).some(key => command.allocation[key] < current.allocations[key]))) return json({ ok: false, code: 'invalid' }, 409);
          state.buildVersion++;
          if (command.kind === 'queue-build') {
            const reservedItemIds = Object.values(command.equipment).filter((id): id is string => id !== null);
            state.pendingBuild = { build: { version: state.buildVersion, classId: command.classId, stance: command.stance, allocations: command.allocation, equipment: command.equipment },
              effectiveSlotIndex: state.processedSlotIndex + 1, reservedMoney: 0, reservedItemIds, operationId: command.operationId };
            result = { ok: true, receiptId: randomUUID(), value: state.pendingBuild };
          } else { state.pendingBuild = null; result = { ok: true, receiptId: randomUUID(), value: { buildVersion: state.buildVersion } }; }
        } else throw new Error('Unexpected inventory command');
        if (command.kind !== 'queue-build' && command.kind !== 'cancel-build' && command.kind !== 'salvage-item') result = { ok: true, receiptId: randomUUID(), value: {} };
        receipts.set(command.operationId, result);
      }
      if (lose) { lose = false; return route.abort('failed'); }
      return json(result);
    }
    return route.fallback();
  });
  return { commands, state, pieces, live, loseNext: () => { lose = true; }, refuseSale: (at: number, value: string) => { refuseAt = at; refuseCode = value; sales = 0; }, reject: (value: string) => { code = value; },
    failOwnerReads: (on: boolean) => { ownerDown = on; } };
}
