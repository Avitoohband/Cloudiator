// Routed client fixtures for 2.0 item UIs. No Edge function or database is involved.
import { randomUUID } from 'node:crypto';
import type { BrowserContext, Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { salvageYield, upgradeOf, upgradeCost } from '../../supabase/functions/_shared/domain/forge';
import { isPotion, staminaGain } from '../../supabase/functions/_shared/domain/potions';
import { ownerFixture } from '../fixtures/domain';
import { emptyWorld, isPresence, routeLiveReads, seedSession, SUPABASE_URL } from './live-routes';

export function item(catalogId: string, quantity = 1, extra: Partial<ItemInstance> = {}): ItemInstance {
  const entry = catalogId === 'salvage' ? CATALOG_V1.salvage : isPotion(catalogId) ? CATALOG_V1.potions[catalogId] : CATALOG_V1.items[catalogId];
  return { id: randomUUID(), ownerId: ownerFixture.gladiatorId, catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity,
    stats: structuredClone(entry.stats), quantity, origin: catalogId === 'salvage' ? 'expedition' : 'shop', binding: entry.binding, reservation: null, ...extra };
}
export function potionOwner(): OwnerState {
  return { ...structuredClone(ownerFixture), stamina: { current: 64, maximum: 104 },
    staminaPotions: { drunkToday: 0, nextGameDayAtMs: (Math.floor(Date.now() / 14_400_000) + 1) * 14_400_000 },
    inventory: [item('stamina-potion', 3), item('stamina-potion', 7), item('health-potion', 2)] };
}
export async function itemsFlow(context: BrowserContext, state = potionOwner(), rulesVersion = 'v2') {
  const user = await seedSession(context);
  const live = await routeLiveReads(context, { world: emptyWorld(), owner: state, ownerAccountId: user.id, rulesVersion });
  const commands: GameCommand[] = [], receipts = new Map<string, unknown>();
  let refusal = '', lose = false, delay = 0;
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    const request = route.request();
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (isPresence(request)) return route.fallback();
    const command = request.postDataJSON() as GameCommand; commands.push(command);
    expect(request.headers().authorization).toMatch(/^Bearer /);
    const json = (body: unknown) => route.fulfill({ status: 200, headers, contentType: 'application/json', body: JSON.stringify(body) });
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (refusal) return json({ ok: false, code: refusal });
    let answer = receipts.get(command.operationId);
    if (!answer) {
      let value: unknown = {};
      if (command.kind === 'buy-shop' && isPotion(command.catalogId)) {
        state.wallets.money -= CATALOG_V1.potions[command.catalogId].moneyPrice * command.quantity;
        const stack = state.inventory.find(item => item.catalogId === command.catalogId && item.quantity + command.quantity <= 10);
        if (stack) stack.quantity += command.quantity; else state.inventory.push(item(command.catalogId, command.quantity));
      } else if (command.kind === 'drink-stamina-potion') {
        const stack = state.inventory.find(item => item.catalogId === 'stamina-potion' && item.reservation === null)!;
        const staminaBefore = state.stamina.current;
        state.stamina.current += staminaGain(staminaBefore, state.stamina.maximum);
        stack.quantity--; state.inventory = state.inventory.filter(item => item.quantity > 0);
        state.staminaPotions!.drunkToday++;
        value = { staminaBefore, staminaAfter: state.stamina.current, ...state.staminaPotions };
      } else if (command.kind === 'salvage-item') {
        const piece = state.inventory.find(item => item.id === command.itemId)!;
        const salvage = salvageYield(piece)!;
        state.inventory = state.inventory.filter(item => item.id !== piece.id);
        let stack = state.inventory.find(item => item.catalogId === 'salvage' && item.reservation === null);
        if (!stack) { stack = item('salvage', 0); state.inventory.push(stack); }
        stack.quantity += salvage;
        value = { itemId: piece.id, salvage, salvageOwned: state.inventory.filter(item => item.catalogId === 'salvage').reduce((n, item) => n + item.quantity, 0) };
      } else if (command.kind === 'forge-upgrade') {
        const piece = state.inventory.find(item => item.id === command.itemId)!;
        const upgrade = upgradeOf(piece) + 1, cost = upgradeCost(upgrade - 1)!;
        let left = cost;
        for (const stack of state.inventory.filter(item => item.catalogId === 'salvage' && item.reservation === null)) {
          const take = Math.min(left, stack.quantity); stack.quantity -= take; left -= take;
        }
        state.inventory = state.inventory.filter(item => item.quantity > 0); piece.upgrade = upgrade;
        value = { itemId: piece.id, upgrade, salvageSpent: cost, salvageLeft: state.inventory.filter(item => item.catalogId === 'salvage' && item.reservation === null).reduce((n, item) => n + item.quantity, 0) };
      } else if (command.kind === 'set-auto-stamina-potions') {
        // 2.0.3 Potions place: the switch, a free change.
        state.autoStaminaPotions = command.enabled;
        value = { enabled: command.enabled, receivedAtMs: Date.now() };
      } else if (command.kind === 'queue-build') {
        // 2.0.3 Potions place: the health share queues the battle plan (a pending build from the next slot).
        const { kind: _kind, operationId, expectedVersion: _version, allocation, ...rest } = command;
        state.buildVersion += 1;
        state.pendingBuild = { build: { ...state.currentBuild, ...rest, allocations: allocation, version: state.buildVersion },
          effectiveSlotIndex: Math.floor(Date.now() / 4_800_000) + 1, reservedMoney: 0, reservedItemIds: [], operationId };
        value = { buildVersion: state.buildVersion };
      } else throw new Error(`Unexpected item command: ${command.kind}`);
      answer = { ok: true, receiptId: randomUUID(), value }; receipts.set(command.operationId, answer); live.setOwner(state);
    }
    if (lose) { lose = false; return route.abort('failed'); }
    return json(answer);
  });
  return { state, commands, live, reject(code: string) { refusal = code; }, slow(ms: number) { delay = ms; }, loseNext() { lose = true; } };
}
export async function closeItemCard(scope: Locator) {
  const close = scope.getByRole('button', { name: 'Close item card', exact: true });
  for (const button of await close.all()) if (await button.isVisible()) await button.click();
}
export async function selectItem(menu: Locator, id: string, forge = false) {
  await closeItemCard(menu);
  await menu.getByTestId(`${forge ? 'forge-tile' : 'tile'}-${id}`).click();
  return menu.getByTestId(`${forge ? 'forge-item' : 'item'}-${id}`);
}
export async function withinPhone(page: Page, card: Locator) {
  const box = (await card.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(361);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}
/**
 * 2.0.4 part 3 Task 11 (the approved menus mockup): an item card's Sell (with its quantity and Max), Salvage, Discard and NPC resale line
 * are in its More, hidden (and out of reach by role) until it opens. Opens the More of the one item card in `scope` (a card, a menu or the
 * page) if it is closed; an open one stays open.
 */
export async function openMore(scope: Page | Locator) {
  const more = scope.locator('details.more').first();
  await expect(more).toBeVisible();
  if (!(await more.evaluate(el => (el as HTMLDetailsElement).open))) await more.locator(':scope > summary').click();
  await expect(more).toHaveAttribute('open', '');
}
