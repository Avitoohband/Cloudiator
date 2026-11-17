import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { shopOffers } from '@domain/inventory';
import { createDisplayClock } from '../../src/game/display-clock';
import { InventoryPanel } from '../../src/features/inventory/InventoryPanel';
import { ShopPanel } from '../../src/features/shops/ShopPanel';
import { OfferCard } from '../../src/features/shops/ShopCard';
import { PotionArt } from '../../src/features/inventory/PotionArt';
import { drinkCountText, drinkLimitText, drankText, partialNote, inFightText, potionShopFoot, drinkRefusal, STAMINA_FULL, NO_STAMINA_POTION } from '../../src/features/inventory/potion-text';
import { ACTION_LIMIT_TEXT } from '../../src/lib/api/command-attempt';
import type { GameGateway } from '../../src/lib/api/gateway';
import { groupStacks, isStackable } from '../../src/features/inventory/stacks';
import { ownerFixture } from '../fixtures/domain';
import { pinDeviceClock } from '../fixtures/clock';

const NEXT = Date.UTC(2026, 10, 17, 6), NOW = NEXT - 72 * 60_000;
const clock = createDisplayClock(); clock.freeze(NOW);
const html = (element: ReturnType<typeof createElement>) => renderToStaticMarkup(element).replaceAll('<!-- -->', '');
function potion(id: 'stamina-potion' | 'health-potion', quantity: number): ItemInstance {
  const entry = CATALOG_V1.potions[id];
  return { ...structuredClone(entry), id: `${id}-a`, catalogId: id, catalogVersion: 'v1', ownerId: ownerFixture.gladiatorId, quantity, origin: 'shop', reservation: null };
}
function state(id: 'stamina-potion' | 'health-potion' = 'stamina-potion', current = 64, drunkToday = 0): OwnerState {
  return { ...structuredClone(ownerFixture), inventory: [potion(id, 3)], stamina: { current, maximum: 104 }, staminaPotions: { drunkToday, nextGameDayAtMs: NEXT } };
}
const render = (owner: OwnerState) => html(createElement(InventoryPanel, { owner, gateway: {} as GameGateway, refresh: async () => {}, clock }));
beforeEach(() => { pinDeviceClock('12'); });
afterEach(() => vi.restoreAllMocks());

it('draws the stamina card at 64, after a drink at 94, at the limit and at full stamina (potions)', () => {
  const card = render(state());
  for (const text of ['Stamina potion', 'Potion · Tradable', 'Restores', '+30 stamina', '2 a game day', '3 owned · Available', 'NPC sell value: 8 gold each', 'Stamina 64 / 104 → 94 / 104', 'Drink · +30 stamina', '0 of 2 drunk this game day', 'Quantity for Stamina potion', '×3']) expect(card).toContain(text);
  expect(card).toContain('data-art="placeholder"');
  expect(card).not.toContain('Wear Stamina');
  expect(render(state('stamina-potion', 94, 1))).toContain('Another one now gives 10 of its 30: stamina stops at 104.');
  expect(render(state('stamina-potion', 94, 1))).toContain('1 of 2 drunk this game day');
  expect(drankText(30, 94, 104)).toBe('You drank a stamina potion: +30 stamina. Stamina 94 / 104.');
  expect(partialNote(10, 104)).toBe('Another one now gives 10 of its 30: stamina stops at 104.');
  expect(drinkCountText(0)).toBe('0 of 2 drunk this game day');
  expect(drinkLimitText(NEXT, NOW, '12', 'Asia/Jerusalem')).toBe('2 of 2 drunk this game day. More from the next game day, at 8:00 AM (in 1 h 12 min).');
  for (const owner of [state('stamina-potion', 64, 2), state('stamina-potion', 104)]) {
    expect(render(owner)).toMatch(/<button[^>]*disabled=""[^>]*>Drink · \+\d+ stamina<\/button>/);
  }
  expect(render(state('stamina-potion', 64, 2))).toContain('More from the next game day, at');
  expect(render(state('stamina-potion', 104))).toContain(STAMINA_FULL);
  const last = state(); last.inventory[0].quantity = 1;
  expect(render(last)).toContain('Quantity for Stamina potion');
});

it("draws the health card with the build's share and the battle-plan link (potions)", () => {
  const owner = state('health-potion'); owner.currentBuild.healthPotionBelow = 60;
  const card = render(owner);
  for (const text of ['40% of health', 'By itself in a fight', inFightText(60), 'Change it in the battle plan ›', 'Set in My gladiator › Worn equipment, next to your stance.']) expect(card).toContain(text);
  expect(card).not.toContain('>Drink<');
  expect(card).not.toContain('Drink ·');
  owner.currentBuild.healthPotionBelow = 0;
  expect(render(owner)).toContain('Your battle plan says never to drink one.');
});

it("lists the Healer's two potions under the Potions chip with the foot line (potions)", () => {
  const owner = state();
  const shops = html(createElement(ShopPanel, { owner, busy: false, preview: false, buy() {}, buyBack() {}, clock, initialMerchant: 'healer' }));
  expect(shops).toContain('aria-pressed="true">Potions');
  expect(shops).toContain('offer-stamina-potion'); expect(shops).toContain('offer-health-potion');
  expect(shops).toContain(potionShopFoot(2));
  expect(shops.indexOf('>Potions</button>')).toBeLessThan(shops.indexOf('data-buyback-chip'));
  const offer = shopOffers(CATALOG_V1).find(offer => offer.catalogId === 'stamina-potion')!;
  const card = html(createElement(OfferCard, { owner, offer, busy: false, preview: false, quantity: 1, setQuantity() {}, buy() {} }));
  for (const text of ['Potion · sold by the Healer', '20 gold each', 'NPC sell value: 8 gold each', 'Purchase quantity', 'max="10"', 'Buy Stamina potion']) expect(card).toContain(text);
  // Topping up a stack uses no new slot, even in a full bag.
  owner.inventoryCapacity = 1;
  expect(html(createElement(OfferCard, { owner, offer, busy: false, preview: false, quantity: 1, setQuantity() {}, buy() {} }))).not.toContain('Inventory full for this purchase');
});

it('words each drink refusal (potions)', () => {
  expect(drinkRefusal('daily-limit')).toBeNull();
  expect(drinkRefusal('conflict')).toBe(STAMINA_FULL);
  expect(drinkRefusal('not-found')).toBe(NO_STAMINA_POTION);
  expect(drinkRefusal('action-limit')).toBe(ACTION_LIMIT_TEXT);
  expect(drinkRefusal('processing')).toBe('The world is processing previous results. Retry shortly.');
});

it('draws both placeholder bottles, keeps potion stacks separate and reads the active heal share (potions)', () => {
  for (const id of ['stamina-potion', 'health-potion'] as const) expect(html(createElement(PotionArt, { potion: id, size: 48 }))).toContain('viewBox="0 0 16 16"');
  const owner = state(); owner.inventory = [potion('stamina-potion', 1), { ...potion('stamina-potion', 1), id: 'second' }];
  expect(groupStacks(owner.inventory, item => isStackable(owner, item))).toHaveLength(2);
  const active = { ...RULES_V2, potions: { healthHealShare: 0.5 } };
  expect(html(createElement(InventoryPanel, { owner: state('health-potion'), gateway: {} as GameGateway, refresh: async () => {}, clock, rules: active }))).toContain('50% of health');
});
