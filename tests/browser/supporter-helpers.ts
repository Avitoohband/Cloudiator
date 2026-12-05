import { randomUUID } from 'node:crypto';
import { expect, type BrowserContext, type Locator } from './fixtures';
import type { GameCommand, SeasonRewardSku } from '../../supabase/functions/_shared/contracts/commands';
import type { PublicProfile, WorldSnapshot } from '../../supabase/functions/_shared/contracts/reads';
import type { OrderStatus, Sku } from '../../supabase/functions/_shared/contracts/payments';
import { SKINS, isSkinId } from '../../supabase/functions/_shared/domain/skins';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { PAYMENT_CATALOG, SUPABASE_URL, isPresence, routeLiveReads, seedSession } from './live-routes';
import { quietArrivals } from './shell-helpers';
import type { SupporterShopRead } from '../../src/lib/api/payments';

/** Development-only routed reads and commands; never contacts PayPal, Auth or a database. */
export async function supporterFlow(context: BrowserContext, options: { renown?: number; renownPrice?: number; couponSku?: Sku; paused?: boolean; sku?: Sku; status?: OrderStatus; owned?: (Sku | SeasonRewardSku)[]; holdCreate?: Promise<void>; skins?: boolean; now?: number } = {}) {
  await quietArrivals(context); await seedSession(context);
  const owner = structuredClone(ownerFixture), orderId = randomUUID(), now = options.now ?? Date.UTC(2026, 10, 17, 10);
  owner.gladiatorId = randomUUID(); owner.wallets.renown = options.renown ?? 25; owner.reservedFees.renown = 0;
  owner.looks = { banner: null, pet: null, owned: [...(options.owned ?? [])], bagSlotsBought: 0 }; owner.inventoryCapacity = 60;
  if (options.skins) owner.looks.skin = null;
  const world: WorldSnapshot = { ...structuredClone(worldFixture), revision: '1', serverNowMs: now, slotIndex: Math.floor(now / 4_800_000), actors: [
    { ...structuredClone(worldFixture.actors[0]), gladiatorId: owner.gladiatorId, name: owner.name, location: 'camp' as const,
      activityId: null, activityStatus: 'idle' as const, startsAtMs: null, endsAtMs: null, visibleStage: null, resting: false,
      looks: { banner: null as 'arena' | 'supporter' | null, pet: null as 'camp-dog' | null } },
  ] };
  let payments: SupporterShopRead = { catalog: structuredClone(PAYMENT_CATALOG), checkoutOpen: !options.paused, orders: [] };
  if (options.skins) payments.catalog.push(...Object.values(SKINS).map(({ sku }) =>
    ({ sku, amountMinor: 299, currency: 'USD' as const, renownPrice: null, maxPerAccount: 1 })));
  if (options.renownPrice !== undefined) payments.catalog.find(item => item.sku === 'bag-slots')!.renownPrice = options.renownPrice;
  const profiles: Record<string, PublicProfile> = {};
  let revision = 1;
  const live = await routeLiveReads(context, { owner, world, profiles, serverNowMs: () => now, payments, checkout: async request => {
    if (request.action === 'create') {
      // A held create answer keeps the card on 'Opening PayPal…' before any navigation starts (Playwright waits for a pending one).
      if (options.holdCreate) await options.holdCreate;
      if (!payments.checkoutOpen) return { ok: false, code: 'paused' };
      if (!payments.orders.some(order => order.id === orderId)) setOrder('open', request.sku);
      return { ok: true, orderId, status: 'open', approvalUrl: 'https://www.sandbox.paypal.com/checkoutnow?token=TESTORDER' };
    }
    if (request.orderId !== orderId) return { ok: false, code: 'not-found' };
    if (request.action === 'cancel') setOrder('cancelled');
    return { ok: true, orderId, status: request.action === 'cancel' ? 'cancelled' : payments.orders[0]?.status === 'open' ? 'capturing' : payments.orders[0]?.status ?? 'capturing' };
  } });
  function publish() {
    world.actors[0].looks = { banner: owner.looks?.banner === 'supporter' || owner.looks?.banner === 'arena' ? owner.looks.banner : null,
      pet: owner.looks?.pet ?? null, ...(options.skins ? { skin: owner.looks?.skin ?? null } : {}) };
    for (const actor of world.actors) profiles[actor.gladiatorId] = { actor: structuredClone(actor), combatStrength: null, rating: 1000, prestige: [] };
    world.revision = String(++revision); live.setWorld(structuredClone(world)); live.setOwner(structuredClone(owner)); live.setPayments(structuredClone(payments));
  }
  function setOrder(status: OrderStatus, sku: Sku = payments.orders[0]?.sku ?? options.sku ?? 'supporter-banner') {
    const item = payments.catalog.find(item => item.sku === sku)!;
    payments = { ...payments, orders: [{ id: orderId, sku, amountMinor: item.amountMinor, currency: 'USD', status, createdAtMs: now - 1000,
      paidAtMs: ['paid', 'refunded', 'reversed'].includes(status) ? now : null, closedAtMs: ['refunded', 'reversed', 'cancelled', 'failed'].includes(status) ? now + 1000 : null }] };
    if (status === 'paid' && sku !== 'bag-slots' && !owner.looks!.owned.includes(sku)) owner.looks!.owned.push(sku);
    if (['refunded', 'reversed'].includes(status)) {
      owner.looks!.owned = owner.looks!.owned.filter(item => item !== sku);
      if (sku === 'camp-dog') owner.looks!.pet = null;
      if (sku === 'supporter-banner' && owner.looks!.banner === 'supporter') owner.looks!.banner = 'none';
      const skin = owner.looks!.skin;
      if (skin && SKINS[skin].sku === sku) {
        owner.looks!.skin = null;
        owner.looks!.refundedSkin = status === 'refunded' ? skin : null;
      }
    }
    publish();
  }
  if (options.status) setOrder(options.status, options.sku);
  else publish();
  const commands: GameCommand[] = [], used = new Set<string>(), receipts = new Map<string, unknown>();
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
    const command = route.request().postDataJSON() as GameCommand | { kind: 'read-supporter-shop' };
    if (command.kind === 'read-supporter-shop') return route.fallback();
    commands.push(command);
    const answer = (value: unknown, status = 200) => route.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: JSON.stringify(value) });
    const refuse = (code: string) => answer({ ok: false, code }, 409);
    if (receipts.has(command.operationId)) return answer(receipts.get(command.operationId));
    const success = (value: unknown) => { const result = { ok: true, receiptId: command.operationId, value }; receipts.set(command.operationId, result); return answer(result); };
    if (command.kind === 'buy-bag-slots' || command.kind === 'redeem-coupon') {
      const sku = command.kind === 'buy-bag-slots' ? 'bag-slots' : options.couponSku ?? 'bag-slots';
      if (sku === 'bag-slots' ? owner.looks!.bagSlotsBought >= 3 : owner.looks!.owned.includes(sku)) return refuse('owned');
      if (command.kind === 'buy-bag-slots') {
        const price = payments.catalog.find(item => item.sku === 'bag-slots')!.renownPrice!;
        if (owner.wallets.renown - owner.reservedFees.renown < price) return refuse('insufficient-funds'); owner.wallets.renown -= price;
      }
      else {
        const code = command.code.replaceAll(' ', '').toUpperCase();
        if (used.has(code)) return refuse('redeemed'); if (code !== 'CAMP-2026-GIFT') return refuse('not-found'); used.add(code);
      }
      if (sku === 'bag-slots') { owner.looks!.bagSlotsBought++; owner.inventoryCapacity += 10; }
      else owner.looks!.owned.push(sku);
      publish();
      return success({ sku, capacity: owner.inventoryCapacity, bagSlotsBought: owner.looks!.bagSlotsBought });
    }
    if (command.kind === 'set-looks') {
      if (command.banner === 'supporter' && !owner.looks!.owned.includes('supporter-banner')) return refuse('invalid');
      if (command.pet === 'camp-dog' && !owner.looks!.owned.includes('camp-dog')) return refuse('invalid');
      if (command.skin && (!isSkinId(command.skin) || !owner.looks!.owned.includes(SKINS[command.skin].sku))) return refuse('not-found');
      if (command.banner !== undefined) owner.looks!.banner = command.banner;
      if (command.pet !== undefined) owner.looks!.pet = command.pet === 'none' ? null : command.pet;
      if (command.skin !== undefined) {
        owner.looks!.skin = command.skin;
        owner.looks!.refundedSkin = null;
      }
      publish();
      return success({ banner: owner.looks!.banner ?? 'none', pet: owner.looks!.pet ?? 'none',
        ...(command.skin === undefined ? {} : { skin: command.skin }) });
    }
    return route.fallback();
  });
  return { owner, world, live, commands, orderId, setOrder, publish, payments: () => payments };
}

/** Patch 2.0.2: one of the Supporter shop's tabs (Featured, Skins, Pets, Cosmetics, Bag slots, Redeem a code). */
export const shopTab = (menu: Locator, name: string) => menu.getByRole('tab', { name, exact: true });
/** Selects a Supporter shop tab the way a player does and returns the menu. */
export async function openShopTab(menu: Locator, name: string): Promise<Locator> {
  const tab = shopTab(menu, name);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  return menu;
}
