import { captureTaskShot } from './task-shots';
import { test, expect, type BrowserContext, type Locator, type Page } from './fixtures';
import { randomUUID } from 'node:crypto';
import { ownerFixture, itemFixture } from '../fixtures/domain';
import type { ItemInstance } from '../../supabase/functions/_shared/contracts/reads';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { shopOffers } from '../../supabase/functions/_shared/domain/inventory';
import { salvageYield } from '../../supabase/functions/_shared/domain/forge';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands';
import { SLOT_MS, emptyWorld, isPresence, routeLiveReads } from './live-routes';
import { menuDialog, openMenu, pageTo } from './shell-helpers';
import { openSection, sectionTab, shownSection } from './section-helpers';
import { slotTime } from './slot-time';
import { contrastIssues, focusDrops, focusedElement, watchFocus } from './a11y-helpers';
import { item as bagItem, itemsFlow, potionOwner, selectItem as selectById } from './items-flow';

/** The pieces of the gear scenario by name: the player wears the sword, the shield and the light armor. */
const GEAR = ['sword:1:common', 'sword:1:uncommon', 'spear:1:common', 'round-shield:1:common', 'iron-helmet:1:common', 'light-armor:1:common'] as const;
type GearName = 'sword' | 'sword2' | 'spear' | 'shield' | 'helmet' | 'armor';
const GEAR_NAMES: GearName[] = ['sword', 'sword2', 'spear', 'shield', 'helmet', 'armor'];

/** `rulesVersion`: the active rules version the revision read names (Patch 1.6; the live transport's 'v1' when left out). */
async function inventoryFlow(context: BrowserContext, options: { gear?: boolean; rulesVersion?: string } = {}) {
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

test.beforeEach(() => { test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Live UI uses development-only intercepted identity transport.'); });

const tile = (scope: Page | Locator, piece: ItemInstance) => scope.getByTestId(`tile-${piece.id}`);
const card = (scope: Page | Locator, piece: ItemInstance) => scope.getByTestId(`item-${piece.id}`);
/** Task 33 fix round 1: on a phone the chosen item's card lies over the grid; it is closed (×) before the grid is used again. */
async function closeCard(scope: Page | Locator) {
  for (const button of await scope.getByRole('button', { name: 'Close item card', exact: true }).all()) if (await button.isVisible()) await button.click();
}
/**
 * Task 33 fix round 1: on a phone the chosen piece's card shows only once its tile is chosen (it then lies over the grid). Opens it, a tap on
 * the chosen tile of the section shown, when it is closed; nothing on a desktop, where the card is always beside the grid.
 */
async function openCard(scope: Page | Locator) {
  const closed = scope.locator('[data-card="closed"]:visible');
  if (!(await closed.count())) return;
  await closed.first().locator('[data-page-row][aria-pressed="true"]').first().click();
  await expect(scope.locator('[data-card="open"]:visible')).toHaveCount(1);
}
async function selectItem(scope: Page | Locator, piece: ItemInstance) {
  await closeCard(scope);
  await tile(scope, piece).click();
  return card(scope, piece);
}

// The shops as one icon grid (Patch 1.9): a cell per offer, filters, a currency switch and the chosen offer's card.
const shopsRegion = (scope: Page | Locator) => scope.getByRole('region', { name: 'Shops', exact: true });
const offerCell = (scope: Page | Locator, catalogId: string) => scope.getByTestId(`offer-${catalogId}`);
const offerDetails = (scope: Page | Locator) => scope.getByRole('region', { name: 'Offer details', exact: true });
const shopButton = (shops: Locator, group: 'Shop filters' | 'Shop currency', name: string) =>
  shops.getByRole('group', { name: group, exact: true }).getByRole('button', { name, exact: true });
/** Chooses a shop cell the way the player's device does: a tap on the phone, a click on the desktop. */
async function chooseOffer(shops: Locator, catalogId: string, mobile: boolean) {
  await closeCard(shops);
  const cell = offerCell(shops, catalogId);
  if (mobile) await cell.tap(); else await cell.click();
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
}

/**
 * Patch 1.9 Task 33: the grids show one page of whole rows. Reads `read` on every page of the open menu's grid, from page 1 in turn, and
 * comes back to page 1 (the bar is the menu's bottom bar; a grid of one page has none).
 */
async function acrossPages<T>(menu: Locator, read: () => Promise<T[]>): Promise<T[]> {
  const bar = menu.getByRole('navigation', { name: 'Pages', exact: true });
  if (!(await bar.count())) return read();
  const label = bar.locator('b').first();
  const total = Number(/of (\d+)$/.exec((await label.textContent()) ?? '')![1]);
  const first = bar.getByRole('button', { name: 'Go to page 1', exact: true });
  if ((await first.getAttribute('aria-current')) !== 'page') { await first.click(); await expect(label).toHaveText(`Page 1 of ${total}`); }
  const all: T[] = [];
  for (let at = 1; at <= total; at++) {
    if (at > 1) { await bar.getByRole('button', { name: 'Next page', exact: true }).click(); await expect(label).toHaveText(`Page ${at} of ${total}`); }
    all.push(...await read());
  }
  if (total > 1) { await first.click(); await expect(label).toHaveText(`Page 1 of ${total}`); }
  return all;
}
/** The tiles a grid page holds: four rows of six (24) where the grid has six columns, three of five (15) where it has five. */
const gridPage = (grid: Locator) => grid.evaluate(element => (getComputedStyle(element).gridTemplateColumns.split(' ').length === 6 ? 24 : 15));
/** Waits for `total` shop offers over the grid's pages (each page full but the last), from page 1, and comes back to page 1. */
async function expectOffers(menu: Locator, shops: Locator, total: number) {
  const cells = shops.locator('[data-testid^="offer-"]');
  const size = await gridPage(shops.getByRole('group', { name: 'Shop items', exact: true }).locator('[data-page-list] > div'));
  await expect(cells).toHaveCount(Math.min(size, total));
  expect((await acrossPages(menu, async () => [await cells.count()])).reduce((sum, n) => sum + n, 0)).toBe(total);
}

/** The camp reads the owner again when its next sync sees a new world revision. */
async function publishInventoryRefresh(page: Page, flow: Awaited<ReturnType<typeof inventoryFlow>>) {
  await page.waitForFunction(() => window.__cloudiatorShell!.syncs() > 0);
  const revision = randomUUID();
  flow.live.setWorld({ ...emptyWorld(), revision });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForFunction(expected => window.__cloudiatorCamp?.world()?.revision === expected, revision);
}

test('shows a square pixel-art inventory and selected item details', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  const [axe, sword, armor] = flow.state.inventory;
  sword.stats.damage = 12.08;
  const salvage: ItemInstance = { id: randomUUID(), ownerId: flow.state.gladiatorId, catalogId: CATALOG_V1.salvage.id, catalogVersion: CATALOG_V1.version,
    tier: 1, rarity: 'common', stats: structuredClone(CATALOG_V1.salvage.stats), quantity: 12, origin: 'expedition', binding: 'tradable', reservation: null };
  flow.state.inventory.push(salvage);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');

  const grid = page.getByTestId('inventory-grid');
  const tiles = grid.getByRole('button');
  const detail = page.getByRole('region', { name: 'Item details' });
  // The shops below have All, Weapons and Armor too (Patch 1.9): these are the inventory's.
  const filter = (name: string) => page.getByRole('group', { name: 'Inventory filters', exact: true }).getByRole('button', { name, exact: true });
  await expect(tiles).toHaveCount(4);
  const geometry = await tiles.evaluateAll(nodes => nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    const hasPixelArt = Array.from(node.querySelectorAll('*')).some(element => {
      const style = getComputedStyle(element);
      return style.imageRendering === 'pixelated' && (style.backgroundImage !== 'none' || element instanceof HTMLImageElement);
    });
    return { difference: Math.abs(width - height), hasPixelArt };
  }));
  for (const { difference, hasPixelArt } of geometry) {
    expect(difference).toBeLessThanOrEqual(1);
    expect(hasPixelArt).toBe(true);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(tile(grid, axe)).toHaveAccessibleName(/Axe.*level 1.*common/i);
  await expect(tile(grid, axe)).toHaveAccessibleDescription('Weight 6');
  if (info.project.name === 'mobile') await tile(grid, sword).tap();
  else await tile(grid, sword).click();
  await expect(tile(grid, sword)).toHaveAttribute('aria-pressed', 'true');
  await expect(detail.getByRole('heading', { name: 'Sword', exact: true })).toBeInViewport();
  await expect(detail).toContainText(/Damage\s*12\.08/);
  await expect(detail).toContainText(/Weight\s*4/);

  await filter('Weapons').click();
  await expect(tiles).toHaveCount(2);
  await expect(tile(grid, sword)).toHaveAttribute('aria-pressed', 'true');
  await filter('Armor').click();
  await expect(tiles).toHaveCount(1);
  await expect(tile(grid, armor)).toHaveAttribute('aria-pressed', 'true');
  await openCard(page);
  await expect(detail).toContainText('Light armor');
  await filter('Materials').click();
  await expect(tiles).toHaveCount(1);
  await expect(tile(grid, salvage)).toContainText('×12');
  await openCard(page);
  await expect(detail.getByRole('button', { name: 'Sell', exact: true })).toContainText('10 gold');
  await filter('All').click();
  await expect(tiles).toHaveCount(4);
});

// Patch 1.9 Task 33 (menus with Back and Next): the grid shows one page of whole rows, 24 tiles in six columns on a desktop panel and 15 in
// five on a phone; the tiles and then the free slots page together. A turn gives the focus to the page's first tile, paging changes no
// choice, and a sort that keeps the chosen piece on another page shows that page.
test('the inventory grid pages its tiles in whole rows, pads only the last page, keeps the chosen piece, and a sort or a cleared search shows its page', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  // Twenty-seven different pieces (no two share a tile); the bag's last one has the name that sorts last.
  const kinds = Object.keys(CATALOG_V1.items).slice(0, 27);
  flow.state.inventory = kinds.map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  const nameOf = (piece: ItemInstance) => CATALOG_V1.items[piece.catalogId].name;
  const last = [...flow.state.inventory].sort((p, q) => nameOf(p).localeCompare(nameOf(q))).at(-1)!;
  flow.state.inventory = [...flow.state.inventory.filter(piece => piece !== last), last];
  const mobile = info.project.name === 'mobile';
  if (mobile) await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const grid = menu.getByTestId('inventory-grid');
  const bar = menu.getByRole('navigation', { name: 'Pages', exact: true });
  const label = bar.locator('b').first();
  // Fix round 1: the tiles page (never a page of free slots only); the last page is padded with free slots to whole rows. 27 tiles: 24 + 3
  // (padded to one row of six) on a desktop panel, 15 + 12 (padded to three rows of five) on a phone. The slot count still says the bag.
  const size = mobile ? 15 : 24, columns = mobile ? 5 : 6;
  await expect(grid.getByRole('button')).toHaveCount(size);
  await expect(grid.locator(':scope > *')).toHaveCount(size);
  await expect(label).toHaveText('Page 1 of 2');
  await expect(bar.getByRole('combobox')).toHaveCount(0);
  await expect(menu.getByText('27 / 60 slots', { exact: true })).toBeVisible();
  const [first] = flow.state.inventory;
  await expect(tile(grid, first)).toHaveAttribute('aria-pressed', 'true');
  await bar.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(label).toHaveText('Page 2 of 2');
  await expect(tile(grid, flow.state.inventory[size])).toBeFocused();
  await expect(bar.getByRole('status')).toHaveText('Page 2 of 2');
  await expect(grid.getByRole('button')).toHaveCount(27 - size);
  await expect(grid.locator(':scope > *')).toHaveCount(Math.ceil((27 - size) / columns) * columns);
  // The chosen piece is on page 1: page 2 changes no choice (on a desktop its card stays beside the grid).
  if (!mobile) await expect(card(menu, first)).toBeVisible();
  await expect(grid.locator('[aria-pressed="true"]')).toHaveCount(0);
  // Choose the bag's last piece (page 2), go back to page 1: it stays chosen.
  await tile(grid, last).click();
  await expect(tile(grid, last)).toHaveAttribute('aria-pressed', 'true');
  if (mobile) await menu.getByRole('button', { name: 'Close item card', exact: true }).click();
  await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
  await expect(tile(grid, last)).toHaveCount(0);
  if (!mobile) await expect(card(menu, last)).toBeVisible();
  // Sort by name: back to page 1, but the chosen piece is last by name, so its page shows (and the focus stays on Sort).
  const sort = menu.getByRole('combobox', { name: 'Sort your items' });
  await sort.focus();
  await sort.selectOption('name');
  await expect(label).toHaveText('Page 2 of 2');
  await expect(tile(grid, last)).toHaveAttribute('aria-pressed', 'true');
  await expect(sort).toBeFocused();
  // A search for it: one page, no bar, the piece still chosen; clearing the search shows its page again (review Minor 9).
  await bar.getByRole('button', { name: 'Go to page 1', exact: true }).click();
  const search = menu.getByRole('searchbox', { name: 'Search your items' });
  await search.fill(nameOf(last));
  await expect(tile(grid, last)).toHaveAttribute('aria-pressed', 'true');
  await expect(bar).toHaveCount(0);
  await search.fill('');
  await expect(label).toHaveText('Page 2 of 2');
  await expect(tile(grid, last)).toHaveAttribute('aria-pressed', 'true');
  await expect(search).toBeFocused();
});

// Task 33 fix round 1 (review Important 2): the paged grids' rules are the Inventory's and the Shops' only. The Marketplace's "Item to list"
// box keeps its fixed height (it scrolls inside) and its columns.
test('the Marketplace’s Sell box keeps its fixed height and its columns with more pieces than four rows', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const kinds = Object.entries(CATALOG_V1.items).filter(([, entry]) => entry.binding !== 'bound').map(([id]) => id).slice(0, 30);
  flow.state.inventory = kinds.map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  await page.goto('/game/');
  const market = await openMenu(page, 'Marketplace');
  await market.getByRole('tab', { name: 'Sell', exact: true }).click();
  const picker = market.getByRole('radiogroup', { name: 'Item to list' });
  await expect(picker.getByRole('radio')).toHaveCount(30);
  const box = picker.locator('xpath=..');
  const touch = await page.evaluate(() => matchMedia('(hover: none), (max-width: 480px)').matches);
  expect(await box.evaluate(element => Math.round(element.getBoundingClientRect().height))).toBe(touch ? 194 : 254);
  expect(await box.evaluate(element => getComputedStyle(element).overflowY)).toBe('auto');
  expect(await box.evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  // The columns are the container query's alone (six in a panel wider than 370 px), on a phone too.
  const width = await market.getByRole('tabpanel', { name: 'Sell' }).evaluate(element => element.getBoundingClientRect().width);
  expect(await picker.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length)).toBe(width > 380 ? 6 : 5);
});

// Avi, 2026-12-09: "when you try to scroll with the thumb or with the mouse wheel and you hover the item grid, you can't. You can scroll on
// the card and on the menu, but not on the item grid." The paged grids (Inventory, Shops) never scroll themselves (a page is whole rows), so
// a wheel or a swipe that starts over the tiles scrolls the menu, as it does everywhere else in it.
for (const where of ['Inventory', 'Shops'] as const) {
  test(`a wheel or a swipe over the ${where} grid scrolls the menu`, async ({ page, context }, info) => {
    const flow = await inventoryFlow(context);
    flow.state.inventory = Object.keys(CATALOG_V1.items).slice(0, 27).map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
    const mobile = info.project.name === 'mobile';
    await page.setViewportSize(mobile ? { width: 360, height: 740 } : { width: 1280, height: 600 });
    await page.goto('/game/');
    let menu = await openMenu(page, 'Inventory and shops');
    if (where === 'Shops') menu = await openSection(menu, 'Shops');
    await menu.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
    const grid = where === 'Inventory' ? menu.getByTestId('inventory-grid')
      : shopsRegion(menu).getByRole('group', { name: 'Shop items', exact: true });
    await expect(grid.getByRole('button').first()).toBeVisible();
    const body = menu.getByTestId('menu-body');
    expect(await body.evaluate(el => el.scrollHeight > el.clientHeight + 40)).toBe(true);
    await body.evaluate(el => { el.scrollTop = 0; });
    const box = (await grid.boundingBox())!;
    const x = Math.round(box.x + box.width / 2), y = Math.round(Math.min(box.y + 40, page.viewportSize()!.height - 20));
    if (mobile) {
      // A thumb swipe upward from the first row of tiles, as touch events (a synthetic scroll gesture scrolls nothing in the menu).
      const cdp = await context.newCDPSession(page);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
      for (let step = 1; step <= 10; step++) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y - step * 16 }] });
        await page.waitForTimeout(16);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } else {
      await page.mouse.move(x, y);
      await page.mouse.wheel(0, 240);
    }
    await expect.poll(() => body.evaluate(el => el.scrollTop), { timeout: 3_000 }).toBeGreaterThan(0);
  });
}

// Task 33 fix round 1 (review Minor 8): the discard confirmation is a modal dialog inside the menu: its arrow keys never move the section.
test('the arrow keys in the discard confirmation leave the section alone', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const axe = await selectItem(page, flow.state.inventory[0]);
  await axe.getByRole('button', { name: 'Discard' }).click();
  const confirm = page.getByRole('dialog', { name: 'Confirm discard' });
  await expect(confirm.getByRole('button', { name: 'Keep item' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(shownSection(menu)).toHaveText('Inventory');
  await confirm.getByRole('button', { name: 'Keep item' }).click();
  await expect(confirm).toBeHidden();
  await expect(axe.getByRole('button', { name: 'Discard' })).toBeVisible();
  expect(flow.commands).toHaveLength(0);
});

// Task 33 fix round 1 (review Important 1; Avi's approved notes: the card "stays beside the grid (desktop) or opens over it (phone)"). On a
// phone, choosing a tile opens its card as a sheet over the grid; the strip, search, chips and the page bar stay where they are, and nothing
// under the card is reachable while it is open. ×, Escape or a tap outside closes it, and the focus goes back to the tile.
test('on a phone the chosen item’s card opens over the grid, closes with ×, Escape or a tap outside, and its actions work', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await menu.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const tap = (locator: Locator) => (info.project.name === 'mobile' ? locator.tap() : locator.click());
  const body = menu.getByTestId('menu-body');
  const grid = menu.getByTestId('inventory-grid');
  const search = menu.getByRole('searchbox', { name: 'Search your items' });
  const strip = menu.getByRole('navigation', { name: 'Sections', exact: true });
  const [axe, sword] = flow.state.inventory;
  const top = async (locator: Locator) => Math.round((await locator.boundingBox())!.y);
  const before = { scroll: await body.evaluate(el => el.scrollTop), strip: await top(strip), search: await top(search), grid: await top(grid) };
  // No card until a tile is chosen.
  const details = menu.getByRole('region', { name: 'Item details' });
  await expect(details).toBeHidden();
  await tap(tile(grid, sword));
  await expect(details).toBeVisible();
  await expect(details.getByRole('heading', { name: 'Sword', exact: true })).toBeVisible();
  // Over the grid, in view (2.0.6 Task 17: as tall as its content, from the grid's top, or rising only as far as it needs, never above or
  // below the menu's visible body); nothing scrolled, and the strip and the search did not move.
  const sheet = (await details.boundingBox())!, view = (await body.boundingBox())!;
  expect(sheet.y).toBeLessThanOrEqual(before.grid + 12);
  expect(sheet.y).toBeGreaterThanOrEqual(view.y - 1);
  expect(sheet.y + sheet.height).toBeLessThanOrEqual(view.y + view.height + 1);
  expect(await body.evaluate(el => el.scrollTop)).toBe(before.scroll);
  expect([await top(strip), await top(search)]).toEqual([before.strip, before.search]);
  const covered = await grid.evaluate(element => {
    const box = element.getBoundingClientRect(), hit = document.elementFromPoint(box.left + box.width / 2, box.top + 20);
    return !!hit?.closest('[aria-label="Item details"]');
  });
  expect(covered).toBe(true);
  // The focus goes into the card; the grid under it is inert.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[aria-label="Item details"]'))).toBe(true);
  expect(await grid.evaluate(element => !!element.closest('[inert]'))).toBe(true);
  // Escape closes it (not the menu); the focus is back on the tile.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(menu).toBeVisible();
  await expect(tile(grid, sword)).toBeFocused();
  // × closes it.
  await tap(tile(grid, sword));
  await details.getByRole('button', { name: 'Close item card', exact: true }).click();
  await expect(details).toBeHidden();
  await expect(tile(grid, sword)).toBeFocused();
  // A tap outside (the strip's name) closes it.
  await tap(tile(grid, axe));
  await expect(details.getByRole('heading', { name: 'Axe', exact: true })).toBeVisible();
  await tap(shownSection(menu));
  await expect(details).toBeHidden();
  // Sell works from the card (in its More, Task 11), and its line shows there.
  await tap(tile(grid, axe));
  await card(menu, axe).getByRole('button', { name: /^Sell Axe/ }).click();
  await expect(details.getByRole('status').filter({ hasText: /^Sold for \d+ gold/ })).toBeVisible();
  expect(flow.commands.map(command => command.kind)).toEqual(['sell-item']);
  // The sold piece's Sell has left the card, and the focus with it (to the menu): Escape still closes the card first, not the menu.
  await page.keyboard.press('Escape');
  await expect(details).toBeHidden();
  await expect(menu).toBeVisible();
  // The Shops: a cell's card opens over the shop grid, and Buy works from it.
  await sectionTab(menu, 'Shops').click();
  const shops = shopsRegion(menu), offers = offerDetails(shops);
  await expect(offers).toBeHidden();
  await tap(offerCell(shops, 'sword:1:common'));
  await expect(offers).toBeVisible();
  const shopGrid = shops.getByRole('group', { name: 'Shop items', exact: true });
  // Never below the grid's top (it rises when its content needs the room, 2.0.6 Task 17).
  expect((await offers.boundingBox())!.y).toBeLessThanOrEqual((await shopGrid.boundingBox())!.y + 12);
  await offers.getByRole('button', { name: 'Buy Sword', exact: true }).click();
  await expect(menu.getByRole('status').filter({ hasText: 'Purchase confirmed.' })).toBeVisible();
  expect(flow.commands.map(command => command.kind)).toEqual(['sell-item', 'buy-shop']);
  await offers.getByRole('button', { name: 'Close item card', exact: true }).click();
  await expect(offers).toBeHidden();
  await expect(offerCell(shops, 'sword:1:common')).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

// Task 33 fix round 2 (re-review M-1): the purchase line above the Shops moves the grid down; the open card follows it and stays wholly inside
// the menu, so its last control (Buy) is still in reach.
test('on a phone a purchase line leaves the open card wholly inside the menu', async ({ page, context }, info) => {
  await inventoryFlow(context);
  await page.setViewportSize({ width: 360, height: 780 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  await menu.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const tap = (locator: Locator) => (info.project.name === 'mobile' ? locator.tap() : locator.click());
  const body = menu.getByTestId('menu-body'), shops = shopsRegion(menu), offers = offerDetails(shops);
  await tap(offerCell(shops, 'sword:1:common'));
  await expect(offers).toBeVisible();
  const inside = async () => {
    const card = (await offers.boundingBox())!, view = (await body.boundingBox())!;
    const bottom = Math.min(view.y + view.height, 780);
    return card.y >= view.y - 1 && card.y + card.height <= bottom + 1;
  };
  expect(await inside()).toBe(true);
  // Buy is the card's last control: the card scrolled to its end.
  await offers.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const buy = offers.getByRole('button', { name: 'Buy Sword', exact: true });
  await buy.click();
  await expect(menu.getByRole('status').filter({ hasText: 'Purchase confirmed.' })).toBeVisible();
  await expect.poll(inside, 'the card is wholly inside the menu').toBe(true);
  await offers.evaluate(element => { element.scrollTop = element.scrollHeight; });
  const [card, button] = [(await offers.boundingBox())!, (await buy.boundingBox())!];
  expect(button.y + button.height).toBeLessThanOrEqual(card.y + card.height + 1);
});

// Task 33 fix round 2 (re-review M-2, the coordinator's ruling): Escape on the empty search field or on Sort does what it did before Task 33
// (3ed69c0, `ItemSearch`: "an empty field leaves Escape to close the menu as it always did"): it closes the menu, the card open or not. A
// typed search still takes Escape itself (it clears) and the menu and the card stay.
test('on a phone with the card open, Escape clears a typed search; on the empty search or on Sort it closes the menu, as before Task 33', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  // A tall window, so the card does not reach up over the search (a card that does makes the search inert, 2.0.6 Task 17).
  await page.setViewportSize({ width: 360, height: 1000 });
  await page.goto('/game/');
  const tap = (locator: Locator) => (info.project.name === 'mobile' ? locator.tap() : locator.click());
  const [axe] = flow.state.inventory;
  const open = async () => {
    const menu = await openMenu(page, 'Inventory and shops');
    await tap(tile(menu, axe));
    await expect(menu.getByRole('region', { name: 'Item details' })).toBeVisible();
    return menu;
  };
  let menu = await open();
  const details = menu.getByRole('region', { name: 'Item details' });
  const search = menu.getByRole('searchbox', { name: 'Search your items' });
  await search.fill('axe');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(menu).toBeVisible();
  await expect(details).toBeVisible();
  // The empty search: Escape closes the menu.
  await search.press('Escape');
  await expect(menuDialog(page, 'Inventory and shops')).toHaveCount(0);
  // Sort: the same.
  menu = await open();
  await menu.getByRole('combobox', { name: 'Sort your items' }).focus();
  await page.keyboard.press('Escape');
  await expect(menuDialog(page, 'Inventory and shops')).toHaveCount(0);
});

// Task 33 fix round 2 (re-review M-3): the card gives the focus back to its own tile, even where a tap does not focus the tile (iOS Safari):
// a click dispatched to the tile, with the focus left in the search field, stands for such a tap.
test('on a phone the card gives the focus back to its tile when it closes, even when the tap focused nothing', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const details = menu.getByRole('region', { name: 'Item details' }), grid = menu.getByTestId('inventory-grid');
  const search = menu.getByRole('searchbox', { name: 'Search your items' });
  const [axe, sword] = flow.state.inventory;
  for (const [piece, how] of [[sword, '×'], [axe, 'Escape']] as const) {
    await search.focus();
    await tile(grid, piece).dispatchEvent('click');
    await expect(details).toBeVisible();
    await expect(search).not.toBeFocused();
    if (how === '×') await details.getByRole('button', { name: 'Close item card', exact: true }).click();
    else await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(tile(grid, piece), how).toBeFocused();
  }
});

// Codex review 6: the page and section keys pressed in an open phone card stay in it. The grid under the card keeps its page, the section stays,
// PageDown scrolls the card itself, and closing the card gives the focus back to its tile.
test('on a phone the page and section keys pressed in an open card never turn the grid’s page or the section', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  flow.state.inventory = Object.keys(CATALOG_V1.items).slice(0, 27).map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const tap = (locator: Locator) => (info.project.name === 'mobile' ? locator.tap() : locator.click());
  const grid = menu.getByTestId('inventory-grid'), details = menu.getByRole('region', { name: 'Item details' });
  const label = menu.getByRole('navigation', { name: 'Pages', exact: true }).locator('b').first();
  const shown = shownSection(menu);
  await expect(label).toHaveText('Page 1 of 2');
  const [first] = flow.state.inventory;
  await tap(tile(grid, first));
  await expect(details).toBeVisible();
  // From the card itself (it has the focus when it opens): PageDown scrolls the card, and neither the page nor the section moves.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('[aria-label="Item details"]'))).toBe(true);
  const scrollable = await details.evaluate(element => element.scrollHeight > element.clientHeight + 1);
  for (const key of ['PageDown', 'ArrowRight', 'PageUp', 'ArrowLeft', 'PageDown']) {
    await page.keyboard.press(key);
    await expect(label, key).toHaveText('Page 1 of 2');
    await expect(shown, key).toHaveText('Inventory');
    await expect(details, key).toBeVisible();
  }
  if (scrollable) expect(await details.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
  // From an action in the card: the same.
  await card(menu, first).getByRole('button').first().focus();
  for (const key of ['PageDown', 'ArrowRight']) {
    await page.keyboard.press(key);
    await expect(label, key).toHaveText('Page 1 of 2');
    await expect(shown, key).toHaveText('Inventory');
  }
  await expect(tile(grid, first)).toHaveCount(1);
  // Closing it gives the focus back to the tile, on the page it was on.
  await details.getByRole('button', { name: 'Close item card', exact: true }).click();
  await expect(details).toBeHidden();
  await expect(tile(grid, first)).toBeFocused();
  await expect(label).toHaveText('Page 1 of 2');
});

// Fix wave re-review M4: a page the grid turns under an open phone card (the bar's Next by keyboard) closes the card, and the new page's first
// tile takes the focus, as any other turn gives it. The same in the Shops.
test('on a phone the bar’s Next pressed by keyboard with a card open closes the card and gives the focus to the new page’s first tile', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  flow.state.inventory = Object.keys(CATALOG_V1.items).slice(0, 27).map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const tap = (locator: Locator) => (info.project.name === 'mobile' ? locator.tap() : locator.click());
  const grid = menu.getByTestId('inventory-grid'), details = menu.getByRole('region', { name: 'Item details' });
  const bar = menu.getByRole('navigation', { name: 'Pages', exact: true }), label = bar.locator('b').first();
  const size = await page.evaluate(() => (matchMedia('(hover: none), (max-width: 480px)').matches ? 15 : 24));
  await expect(label).toHaveText('Page 1 of 2');
  await tap(tile(grid, flow.state.inventory[0]));
  await expect(details).toBeVisible();
  await bar.getByRole('button', { name: 'Next page', exact: true }).focus();
  await expect(details).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(label).toHaveText('Page 2 of 2');
  await expect(details).toBeHidden();
  await expect(tile(grid, flow.state.inventory[size])).toBeFocused();
  // The Shops: the same.
  await openSection(menu, 'Shops');
  const shops = shopsRegion(menu), offers = offerDetails(shops), cells = shops.getByRole('group', { name: 'Shop items', exact: true }).locator('[data-page-row]');
  await expect(label).toHaveText(/^Page 1 of \d+$/);
  await tap(cells.first());
  await expect(offers).toBeVisible();
  const firstOfPage1 = await cells.first().getAttribute('data-cell-id');
  await bar.getByRole('button', { name: 'Next page', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(label).toHaveText(/^Page 2 of \d+$/);
  await expect(offers).toBeHidden();
  await expect(cells.first()).toBeFocused();
  expect(await cells.first().getAttribute('data-cell-id')).not.toBe(firstOfPage1);
});

// Codex review Minor 4: a sale's line never stays in a closed phone card; closed while the sale is on its way, the line shows at the section's end.
test('on a phone a sale’s line shows outside the card when the card is closed while the sale is on its way', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  await page.setViewportSize({ width: 360, height: 740 });
  let release = () => {}, sent = 0;
  const held = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() === 'POST' && route.request().postDataJSON().kind === 'sell-item') { sent++; await held; }
    return route.fallback();
  });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const tap = (locator: Locator) => (info.project.name === 'mobile' ? locator.tap() : locator.click());
  const details = menu.getByRole('region', { name: 'Item details' });
  const [axe] = flow.state.inventory;
  await tap(tile(menu, axe));
  await card(menu, axe).getByRole('button', { name: /^Sell Axe/ }).click();
  await expect.poll(() => sent).toBe(1);
  await details.getByRole('button', { name: 'Close item card', exact: true }).click();
  await expect(details).toBeHidden();
  release();
  const line = menu.getByRole('status').filter({ hasText: /^Sold for \d+ gold/ });
  await expect(line).toBeVisible();
  expect(await line.evaluate(element => !!element.closest('[aria-label="Item details"]'))).toBe(false);
});

test('explains a stale discard after an inventory refresh and recovers keyboard focus', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const [axe] = flow.state.inventory;
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const selected = await selectItem(menu, axe);
  await selected.getByRole('button', { name: 'Discard', exact: true }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Confirm discard' });
  await expect(dialog.getByRole('button', { name: 'Keep item' })).toBeFocused();

  flow.state.inventory = flow.state.inventory.filter(item => item.id !== axe.id);
  await publishInventoryRefresh(page, flow);
  await expect(tile(menu, axe)).toHaveCount(0);
  await expect(dialog).toBeHidden();
  const notice = menu.getByRole('alert').filter({ hasText: /inventory changed.*discarding/i });
  await expect(notice).toBeFocused();
  expect(flow.commands).toEqual([]);
  expect(await focusDrops(page)).toEqual([]);
});

test('keeps the default and filtered inventory selections through an ordered refresh', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const [axe, , armor] = flow.state.inventory;
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await expect(tile(menu, axe)).toHaveAttribute('aria-pressed', 'true');
  await openCard(menu);
  const sell = card(menu, axe).getByRole('button', { name: /^Sell / });
  await sell.focus();

  const spear = { ...itemFixture(CATALOG_V1.items['spear:1:common']), id: randomUUID() };
  flow.state.inventory.unshift(spear);
  await publishInventoryRefresh(page, flow);
  await expect(tile(menu, spear)).toBeVisible();
  await expect(tile(menu, axe)).toHaveAttribute('aria-pressed', 'true');
  await expect(sell).toBeFocused();

  await menu.getByRole('group', { name: 'Inventory filters', exact: true }).getByRole('button', { name: 'Armor', exact: true }).click();
  await expect(tile(menu, armor)).toHaveAttribute('aria-pressed', 'true');
  const boots = { ...itemFixture(CATALOG_V1.items['light-boots:1:common']), id: randomUUID() };
  flow.state.inventory.unshift(boots);
  await publishInventoryRefresh(page, flow);
  await expect(tile(menu, boots)).toBeVisible();
  await expect(tile(menu, armor)).toHaveAttribute('aria-pressed', 'true');
});

test('distinguishes same-name bound and tradable inventory pieces on tiles and details', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const bound = flow.state.inventory[1];
  const tradable = { ...itemFixture(CATALOG_V1.items['sword:1:common']), id: randomUUID() };
  flow.state.inventory.push(tradable);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  // Different bindings never stack: each has its own tile, with its level, and the card says which it is.
  await expect(tile(menu, bound).getByText('L1', { exact: true })).toBeVisible();
  await expect(tile(menu, tradable).getByText('L1', { exact: true })).toBeVisible();
  await expect(tile(menu, bound)).toHaveAccessibleName(/Account-bound/);
  await expect(tile(menu, tradable)).toHaveAccessibleName(/Tradable/);
  await expect(await selectItem(menu, bound)).toContainText('Level 1 · common · Account-bound');
  await expect(await selectItem(menu, tradable)).toContainText('Level 1 · common · Tradable');
});

test('can sell the last unit after partially selling a material stack', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const salvage: ItemInstance = { id: randomUUID(), ownerId: flow.state.gladiatorId, catalogId: CATALOG_V1.salvage.id, catalogVersion: CATALOG_V1.version,
    tier: 1, rarity: 'common', stats: structuredClone(CATALOG_V1.salvage.stats), quantity: 12, origin: 'expedition', binding: 'tradable', reservation: null };
  flow.state.inventory.push(salvage);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const selected = await selectItem(menu, salvage);
  const quantity = selected.getByRole('spinbutton', { name: 'Quantity for Salvage' });
  const sell = selected.getByRole('button', { name: 'Sell', exact: true });
  await quantity.fill('11');
  await sell.click();
  await expect(selected).toContainText('1 owned');
  await expect(quantity).toHaveCount(0);
  await expect(sell).toBeEnabled();
  await expect(selected.getByRole('button', { name: 'Discard', exact: true })).toBeEnabled();
  await sell.click();
  await expect(tile(menu, salvage)).toHaveCount(0);
  expect(flow.commands).toMatchObject([{ kind: 'sell-item', itemId: salvage.id, quantity: 11 }, { kind: 'sell-item', itemId: salvage.id, quantity: 1 }]);
});

test('buys through the live gateway, refreshes inventory, and confirms bound discard without a cash reward', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await expect(page.getByText('3 / 60 slots')).toBeVisible();
  // Task 33: the shops are the menu's second section, the bag its first.
  await openSection(menu, 'Shops');
  await openCard(menu);
  await page.getByRole('button', { name: 'Buy Sword', exact: true }).click();
  await expect(menu.getByRole('status').filter({ hasText: 'Purchase confirmed.' })).toBeVisible();
  await openSection(menu, 'Inventory');
  await expect(page.getByText('4 / 60 slots')).toBeVisible();
  const boundItem = flow.state.inventory[1];
  const bound = await selectItem(page, boundItem);
  await expect(bound.getByRole('button', { name: 'Sell' })).toBeDisabled();
  await bound.getByRole('button', { name: 'Discard' }).click();
  await expect(page.getByRole('dialog', { name: 'Confirm discard' })).toBeVisible();
  expect(flow.commands).toHaveLength(1);
  await page.getByRole('button', { name: 'Keep item' }).click();
  await bound.getByRole('button', { name: 'Discard' }).click();
  await page.getByRole('button', { name: 'Confirm discard', exact: true }).click();
  await expect(tile(page, boundItem)).toHaveCount(0);
  expect(flow.commands.map(command => command.kind)).toEqual(['buy-shop', 'discard-item']);
  await expect(page.getByText('Available gold: 260')).toBeVisible();
  // Patch 1.9: the banner is a Renown cell, sold by the Armorer. Patch 1.6 (spec "The Arena banner"): its card says where the
  // banner shows, before and after it is bought.
  await openSection(menu, 'Shops');
  const shops = shopsRegion(menu);
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  // Task 33: the banner is on the grid's last page.
  await pageTo(menu, offerCell(shops, 'banner'));
  await chooseOffer(shops, 'banner', info.project.name === 'mobile');
  const offer = offerDetails(shops);
  const DESCRIPTION = 'Cosmetic · Account-bound · Shown on your profile card · No inventory slot or combat bonus';
  await expect(offer.getByText(DESCRIPTION, { exact: true })).toBeVisible();
  await offer.scrollIntoViewIfNeeded();
  await captureTaskShot(offer, `shop-banner-${info.project.name}-unowned.png`);
  await page.getByRole('button', { name: 'Buy Arena banner', exact: true }).click();
  await expect(offer.getByText('Arena banner · Owned · Shown on your profile card', { exact: true })).toBeVisible();
  await expect(offer.getByText(DESCRIPTION, { exact: true })).toBeVisible();
  await expect(page.getByText('Owned · Account-bound')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await menu.screenshot({ path: info.outputPath('inventory-shops.png') });
  await captureTaskShot(offer, `shop-banner-${info.project.name}-owned.png`);
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 360, height: 740 });
  // Task 33 fix round 1: at 360 px the card opens over the grid once its cell is chosen (the grid now pages 15 a page); a card already open
  // over it (a phone's) is closed first.
  await closeCard(menu);
  await pageTo(menu, offerCell(shops, 'banner'));
  await offerCell(shops, 'banner').click();
  await offer.scrollIntoViewIfNeeded();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await captureTaskShot(page, `shop-banner-${info.project.name}-owned-360.png`);
  await page.setViewportSize(size);
});

test('retries the same operation after a lost response and explains processing without optimistic changes', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  // Task 33: the purchase in the Shops section, its count of bag slots in the Inventory section.
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const slots = async (text: string) => { await openSection(menu, 'Inventory'); await expect(page.getByText(text)).toBeVisible(); await openSection(menu, 'Shops'); };
  flow.loseNext();
  await openCard(menu);
  await page.getByRole('button', { name: 'Buy Sword', exact: true }).click();
  await expect(page.locator('.inventory-panel').getByRole('alert')).toContainText('could not be confirmed');
  await slots('3 / 60 slots');
  await page.getByRole('button', { name: 'Retry request' }).click();
  await expect(menu.getByRole('status').filter({ hasText: 'Purchase confirmed.' })).toBeVisible();
  await slots('4 / 60 slots');
  expect(flow.commands[1]).toEqual(flow.commands[0]);
  flow.reject('processing');
  await chooseOffer(shopsRegion(page), 'axe:1:common', info.project.name === 'mobile');
  await openCard(menu);
  await page.getByRole('button', { name: 'Buy Axe', exact: true }).click();
  await expect(page.locator('.inventory-panel').getByRole('alert')).toContainText('processing');
  await slots('4 / 60 slots');
});

// The daily action cap (2.0, SQL34 A1): over the account's 1,000 receipted commands of the game day the server answers `action-limit`
// and writes nothing; the panel says the approved sentence, offers no retry (the answer decided) and changes nothing.
test('a buy refused with action-limit says "Too many actions today. Try again tomorrow." (action cap)', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  flow.reject('action-limit');
  await openCard(menu);
  await page.getByRole('button', { name: 'Buy Sword', exact: true }).click();
  await expect(page.locator('.inventory-panel').getByRole('alert')).toHaveText('Too many actions today. Try again tomorrow.');
  await expect(page.getByRole('button', { name: 'Retry request' })).toHaveCount(0);
  expect(flow.commands.map(command => command.kind)).toEqual(['buy-shop']);
  await openSection(menu, 'Inventory');
  await expect(page.getByText('3 / 60 slots')).toBeVisible();
});

test('shows level locks and reservation restrictions with both currencies', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const equipped = await selectItem(page, flow.state.inventory[2]);
  await expect(equipped.getByRole('button', { name: 'Sell' })).toBeDisabled();
  await expect(equipped.getByRole('button', { name: 'Discard' })).toBeDisabled();
  await openSection(menu, 'Shops');
  // A level 1 player: the level 5 Sword is locked in both currencies, its card says why, and Buy stays disabled.
  const shops = shopsRegion(page), details = offerDetails(shops);
  await chooseOffer(shops, 'sword:5:common', info.project.name === 'mobile');
  await expect(offerCell(shops, 'sword:5:common')).toContainText('120');
  await expect(offerCell(shops, 'sword:5:common')).toHaveAccessibleDescription('Requires level 5');
  const buy = details.getByRole('button', { name: 'Buy Sword', exact: true });
  await expect(buy).toBeDisabled();
  await expect(buy).toHaveAccessibleDescription(/Requires level 5/);
  await expect(details).toContainText('120 gold each');
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  await expect(offerCell(shops, 'sword:5:renown')).toHaveAttribute('aria-pressed', 'true');
  await expect(offerCell(shops, 'sword:5:renown')).toContainText('100');
  await openCard(menu);
  await expect(details).toContainText('100 renown each');
  await expect(buy).toBeDisabled();
  expect(flow.commands).toHaveLength(0);
});

test('explains Marketplace outcomes for an item in words, with nothing to retry', async ({ page, context }) => {
  // Task 18.3: an item that a Marketplace sale or expiry changed is explained in words, never as a raw code.
  const flow = await inventoryFlow(context);
  await page.goto('/game/'); await openMenu(page, 'Inventory and shops');
  const axe = await selectItem(page, flow.state.inventory[0]);
  const alert = page.locator('.inventory-panel').getByRole('alert');
  for (const [code, words] of [['sold', 'sold on the Marketplace'], ['expired', 'listing has expired']] as const) {
    flow.reject(code);
    await axe.getByRole('button', { name: 'Sell' }).click();
    await expect(alert).toContainText(words);
    await expect(alert).not.toContainText('rejected');
    await expect(page.getByRole('button', { name: 'Retry request' })).toHaveCount(0);
  }
});

// Patch 1.6 (spec "Inventory and market"): a salvage stack's NPC value is the active rules' (10 gold a unit under v1, 4 after the economy
// switch); gear values do not change.
for (const [rulesVersion, unit] of [['v1', 10], ['v2', 4]] as const) {
  test(`values a salvage stack at ${unit} gold a unit under rules ${rulesVersion}, and gear the same`, async ({ page, context }, info) => {
    const flow = await inventoryFlow(context, { rulesVersion });
    const salvage: ItemInstance = { id: randomUUID(), ownerId: flow.state.gladiatorId, catalogId: CATALOG_V1.salvage.id, catalogVersion: CATALOG_V1.version,
      tier: 1, rarity: 'common', stats: structuredClone(CATALOG_V1.salvage.stats), quantity: 12, origin: 'expedition', binding: 'tradable', reservation: null };
    flow.state.inventory.push(salvage);
    await page.goto('/game/');
    await openMenu(page, 'Inventory and shops');
    const axe = await selectItem(page, flow.state.inventory[0]);
    await expect(axe.getByRole('button', { name: /^Sell Axe/ })).toContainText(`${CATALOG_V1.items['axe:1:common'].npcSellValue} gold`);
    const stack = await selectItem(page, salvage);
    await expect(stack.getByRole('button', { name: 'Sell', exact: true })).toContainText(`${unit} gold`);
    if (rulesVersion === 'v2') {
      await stack.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`economy-salvage-${info.project.name}.png`) });
      if (process.env.TASK_SHOTS) await page.screenshot({ path: `${process.env.TASK_SHOTS}/economy-${info.project.name}-salvage.png` });
    }
  });
}

// 2.0.4 part 3 (design Decision 3, panel 3; the menus mockup's Shops page): the shop card's one main action is the gold Buy (no second action,
// so no More), and on a phone the chosen card stacks over the grid and its close gives the focus back to its tile.
test('shop_card_one_action_and_focus_back: one gold Buy on the Shops card; on a phone its close gives the focus back to its tile', async ({ page, context }, info) => {
  await inventoryFlow(context);
  const phone = info.project.name === 'mobile';
  if (phone) await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), offers = offerDetails(shops), cell = offerCell(shops, 'sword:1:common');
  await (phone ? cell.tap() : cell.click());
  await expect(offers).toBeVisible();
  // One action besides the phone card's close: Buy, the gold `.primary-button` (the mockup's gradient, dark words).
  const actions = offers.getByRole('button', { name: /^(?!Close item card$)/ });
  await expect(actions).toHaveCount(1);
  await expect(actions).toHaveAccessibleName('Buy Sword');
  await expect(actions).toHaveClass(/\bprimary-button\b/);
  const look = await actions.evaluate(element => { const style = getComputedStyle(element); return { image: style.backgroundImage, color: style.color }; });
  expect(look.image).toContain('linear-gradient');
  expect(look.color).toBe('rgb(33, 22, 5)');
  // The price and the quantity stay in view beside it, never under a More.
  await expect(offers.locator('details')).toHaveCount(0);
  await expect(offers.getByText(/^\d[\d,]* gold each$/)).toBeVisible();
  await expect(offers.getByRole('spinbutton', { name: 'Purchase quantity' })).toBeVisible();
  if (phone) {
    await offers.getByRole('button', { name: 'Close item card', exact: true }).click();
    await expect(offers).toBeHidden();
    await expect(cell).toBeFocused();
  }
});

test('fixture inventory and shops remain read-only alongside the camp', async ({ page }) => {
  await page.goto('/game/?mode=fixture');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  await expect(menu.getByRole('region', { name: 'Shops', exact: true }).getByRole('heading', { name: 'Shops', exact: true })).toBeVisible();
  await openCard(menu);
  await page.getByRole('button', { name: 'Buy Sword', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'unavailable in this preview' })).toBeVisible();
  await openSection(menu, 'Inventory');
  // The fixture owner's Iron helmet is listed in the fixture market (Task 18.3): reserved, so it cannot be sold or discarded.
  await expect(page.getByText('1 / 60 slots')).toBeVisible();
  await page.getByTestId('inventory-grid').getByRole('button', { name: /^Iron helmet/ }).click();
  const helmet = page.getByRole('region', { name: 'Item details' });
  await expect(helmet).toContainText('Listed for sale');
  await expect(helmet.getByRole('button', { name: 'Sell' })).toBeDisabled();
  await expect(helmet.getByRole('button', { name: 'Discard' })).toBeDisabled();
});

// ---- The shops as an icon grid (Patch 1.9, the approved shop-grid mockup) ---------------------------------------------------

test('shows the shop offers as an icon grid by level, locks pieces above the level and marks prices the wallet cannot pay', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  flow.state.progression.level = 5;
  flow.state.wallets = { money: 100, renown: 100 };
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu);
  const filters = shops.getByRole('group', { name: 'Shop filters', exact: true });
  const currencies = shops.getByRole('group', { name: 'Shop currency', exact: true });
  // 2.0: the Healer's Potions chip comes before Buy back (no sales here, so no count).
  await expect(filters.getByRole('button')).toHaveText(['All', 'Weapons', 'Armor', 'Potions', 'Buy back']);
  await expect(filters.getByRole('button', { pressed: true })).toHaveText(['All']);
  await expect(currencies.getByRole('button')).toHaveText(['Gold', 'Renown']);
  await expect(currencies.getByRole('button', { pressed: true })).toHaveText(['Gold']);
  // The heading's balances are what can be spent, worded as the Inventory words them (final review Minor 7).
  await expect(shops.locator('p').filter({ hasText: 'Available gold' })).toHaveText(/Available gold\s*100\s*Available renown\s*100/);

  const gold = shopOffers(CATALOG_V1).filter(offer => offer.currency === 'money');
  expect(gold).toHaveLength(35);
  const cells = shops.locator('[data-testid^="offer-"]');
  // Task 33: the grid shows one page of whole rows; every page is read, from page 1.
  await expectOffers(menu, shops, 35);
  const shown = await acrossPages(menu, () => cells.evaluateAll(nodes => nodes.map(node => {
    const { width, height } = node.getBoundingClientRect();
    const art = Array.from(node.querySelectorAll('[data-item-icon]')).find(element => {
      const style = getComputedStyle(element);
      return style.imageRendering === 'pixelated' && (style.backgroundImage !== 'none' || element instanceof SVGElement);
    });
    return { id: node.getAttribute('data-testid')!.slice('offer-'.length), text: node.textContent ?? '', square: Math.abs(width - height) <= 1,
      icon: art?.getAttribute('data-item-icon') ?? null, iconOpacity: art ? Number(getComputedStyle(art).opacity) : null,
      lock: node.querySelector('[data-shop-lock]') !== null, locked: node.hasAttribute('data-locked'), poor: node.hasAttribute('data-poor'),
      priceColor: getComputedStyle(node.querySelector('[data-shop-price]')!).color, tag: node.querySelector('[data-shop-level]')?.textContent ?? '' };
  })));
  expect(shown.map(cell => cell.id).sort()).toEqual(gold.map(offer => offer.catalogId).sort());
  const levels = shown.map(cell => gold.find(offer => offer.catalogId === cell.id)!.requiredLevel);
  expect(levels).toEqual([...levels].sort((a, b) => a - b));
  for (const cell of shown) {
    const offer = gold.find(entry => entry.catalogId === cell.id)!;
    expect(cell.square, cell.id).toBe(true);
    expect(cell.tag, cell.id).toBe(offer.merchant === 'healer' ? '' : `L${offer.requiredLevel}`);
    expect(cell.text, cell.id).toContain(String(offer.unitPrice));
    expect(cell.icon, cell.id).not.toBeNull();
    const locked = offer.requiredLevel > 5;
    expect([cell.locked, cell.lock, cell.poor], cell.id).toEqual([locked, locked, !locked && offer.unitPrice > 100]);
    expect(cell.iconOpacity! < 1, cell.id).toBe(locked);
  }
  const color = (id: string) => shown.find(cell => cell.id === id)!.priceColor;
  expect(color('sword:5:common')).not.toBe(color('sword:1:common'));
  // Each cell on its own page (`pageTo` turns from page 1).
  await pageTo(menu, offerCell(shops, 'sword:10:common'));
  await expect(offerCell(shops, 'sword:10:common')).toHaveAccessibleDescription('Requires level 10');
  await pageTo(menu, offerCell(shops, 'sword:5:common'));
  await expect(offerCell(shops, 'sword:5:common')).toHaveAccessibleDescription('Not enough available gold');
  await pageTo(menu, offerCell(shops, 'sword:1:common'));
  await expect(offerCell(shops, 'sword:1:common')).toHaveAccessibleDescription('');
  await expect(offerCell(shops, 'sword:1:common')).toHaveAccessibleName(/^Sword, level 1, 40 gold/);

  // The first cell is chosen; its card sits beside the grid on the desktop and (Task 33 fix round 1) over it on the phone, once chosen.
  await expect(offerCell(shops, shown[0].id)).toHaveAttribute('aria-pressed', 'true');
  await openCard(menu);
  const details = offerDetails(shops);
  await expect(details.getByRole('heading', { name: 'Sword', exact: true })).toBeVisible();
  await expect(details).toContainText('Weapon · sold by the Weaponsmith');
  await expect(details).toContainText('40 gold each');
  await expect(details).toContainText(`NPC sell value: ${CATALOG_V1.items['sword:1:common'].npcSellValue} gold each`);
  const grid = (await shops.getByRole('group', { name: 'Shop items' }).boundingBox())!, card = (await details.boundingBox())!;
  if (info.project.name === 'mobile') expect(card.y).toBeLessThanOrEqual(grid.y + 12);
  else expect(card.x).toBeGreaterThanOrEqual(grid.x + grid.width - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shops.screenshot({ path: info.outputPath(`shop-grid-${info.project.name}.png`) });
});

test('after a filter or currency change the chosen shop cell is inside the grid, with no empty rows below a short list', async ({ page, context }, info) => {
  await inventoryFlow(context);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu);
  const scroll = shops.getByRole('group', { name: 'Shop items', exact: true });
  const inside = async (testId: string) => {
    const box = (await scroll.boundingBox())!, cell = (await shops.getByTestId(testId).boundingBox())!;
    return cell.y >= box.y - 1 && cell.y + cell.height <= box.y + box.height + 1;
  };
  // Task 33: the grid no longer scrolls inside its box; a later page stands for a scrolled grid.
  await menu.getByRole('navigation', { name: 'Pages', exact: true }).getByRole('button', { name: 'Next page', exact: true }).click();
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'Weapons').click();
  await expect.poll(() => inside('offer-sword:1:common')).toBe(true);
  // A short list adds no empty rows below its last cell. (Task 33: the cells sit in the page's container, one level deeper; fix round 1: the
  // last row is finished with empty cells, so less than one row of them.)
  const cells = await shops.locator('[data-testid^="offer-"]').count();
  const slots = await scroll.locator(':scope > [data-page-list] > div > *').count();
  const columns = await scroll.locator(':scope > [data-page-list] > div').evaluate(element => getComputedStyle(element).gridTemplateColumns.split(' ').length);
  expect(slots).toBeGreaterThan(0);
  expect(slots % columns).toBe(0);
  expect(slots - cells).toBeLessThan(columns);
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  await expect.poll(() => inside('offer-sword:1:renown')).toBe(true);
});

test('keeps the shop card, the keyboard choice and Buy on the same one of two same-name offers', async ({ page, context }, info) => {
  const mobile = info.project.name === 'mobile';
  const flow = await inventoryFlow(context);
  flow.state.progression.level = 5;
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), details = offerDetails(shops);
  const first = offerCell(shops, 'sword:1:common'), fifth = offerCell(shops, 'sword:5:common');
  const [low, high] = [CATALOG_V1.items['sword:1:common'], CATALOG_V1.items['sword:5:common']];
  expect(low.stats.damage).not.toBe(high.stats.damage);
  await chooseOffer(shops, 'sword:1:common', mobile);
  await expect(details).toContainText('Level 1 · common · Tradable');
  await expect(details).toContainText(new RegExp(`Damage\\s*${low.stats.damage}(?!\\d)`));
  // Task 33 fix round 1: on a phone a chosen cell's card lies over the grid and takes the focus; Escape closes it and gives the focus back.
  const back = async () => { if (mobile) { await page.keyboard.press('Escape'); await expect(details).toBeHidden(); } };
  await closeCard(shops);

  // The arrow keys move between cells without choosing; Enter or Space chooses.
  await first.focus();
  await page.keyboard.press('ArrowDown');
  await expect(first).not.toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(first).toBeFocused();
  // 2.0: the Healer's two potions sit between the level 1 weapons and the level 1 armor, two cells more to cross.
  for (let step = 0; step < 13; step++) await page.keyboard.press('ArrowRight');
  await expect(fifth).toBeFocused();
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  // (A phone shows no card while it is closed.)
  if (!mobile) await expect(details).toContainText('Level 1 · common');
  await page.keyboard.press('Enter');
  await expect(fifth).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toHaveAttribute('aria-pressed', 'false');
  await back();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Space');
  await expect(offerCell(shops, 'heavy-boots:1:common')).toHaveAttribute('aria-pressed', 'true');
  await expect(details.getByRole('heading', { name: 'Heavy boots', exact: true })).toBeVisible();
  await back();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  await expect(fifth).toHaveAttribute('aria-pressed', 'true');
  await expect(details.getByRole('heading', { name: 'Sword', exact: true })).toBeVisible();
  await expect(details).toContainText('Level 5 · common · Tradable');
  await expect(details).toContainText(new RegExp(`Damage\\s*${high.stats.damage}(?!\\d)`));
  await expect(details).toContainText(/Weight\s*4/);
  await expect(details).toContainText(`${high.moneyPrice} gold each`);

  // A pointer passing over another cell while the keyboard is on Buy changes neither the card nor what Buy sends. (On a phone the open card
  // covers the cells, and a finger does not hover.)
  const buy = details.getByRole('button', { name: 'Buy Sword', exact: true });
  await buy.focus();
  if (!mobile) await offerCell(shops, 'axe:1:common').hover();
  await expect(buy).toBeFocused();
  await expect(fifth).toHaveAttribute('aria-pressed', 'true');
  await expect(details).toContainText('Level 5 · common · Tradable');
  await page.keyboard.press('Enter');
  await expect(menu.getByRole('status').filter({ hasText: 'Purchase confirmed.' })).toBeVisible();
  expect(flow.commands).toMatchObject([{ kind: 'buy-shop', catalogId: 'sword:5:common', quantity: 1 }]);

  // Gold to Renown keeps the chosen piece: the renown Sword of level 5.
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  await expect(offerCell(shops, 'sword:5:renown')).toHaveAttribute('aria-pressed', 'true');
  await openCard(menu);
  await expect(details).toContainText('100 renown each');
  await expect(details).toContainText('Level 5 · common · Account-bound');
  await expect(details).toContainText('Account-bound · Cannot sell');
  await details.getByRole('button', { name: 'Buy Sword', exact: true }).click();
  await expect.poll(() => flow.commands.length).toBe(2);
  expect(flow.commands[1]).toMatchObject({ kind: 'buy-shop', catalogId: 'sword:5:renown', quantity: 1 });
});

test('chooses the first visible offer when a filter hides the choice, and sells the Arena banner in Renown at the Armorer', async ({ page, context }, info) => {
  const mobile = info.project.name === 'mobile';
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), details = offerDetails(shops);
  await chooseOffer(shops, 'axe:1:common', mobile);
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'Weapons').click();
  // Task 33: the offers over the grid's pages.
  await expectOffers(menu, shops, 12);
  await expect(offerCell(shops, 'axe:1:common')).toHaveAttribute('aria-pressed', 'true');
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'Armor').click();
  await expectOffers(menu, shops, 21);
  await expect(offerCell(shops, 'round-shield:1:common')).toHaveAttribute('aria-pressed', 'true');
  await openCard(menu);
  await expect(details.getByRole('button', { name: 'Buy Round shield', exact: true })).toBeVisible();
  await expect(details).toContainText('Off-hand · sold by the Armorer');

  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  await expectOffers(menu, shops, 22);
  const banner = offerCell(shops, 'banner');
  // Task 33: the banner comes after the gear, on the grid's last page.
  await pageTo(menu, banner);
  await expect(banner).toBeVisible();
  await expect(banner).toContainText(String(CATALOG_V1.cosmetics.banner.renownPrice));
  await chooseOffer(shops, 'banner', mobile);
  await openCard(menu);
  await expect(details).toContainText('Cosmetic · Account-bound · Shown on your profile card · No inventory slot or combat bonus');
  await expect(details).toContainText(`${CATALOG_V1.cosmetics.banner.renownPrice} renown`);
  await expect(details.getByRole('spinbutton', { name: 'Purchase quantity' })).toHaveCount(0);
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'Weapons').click();
  await expect(banner).toHaveCount(0);
  await expect(offerCell(shops, 'sword:1:renown')).toHaveAttribute('aria-pressed', 'true');
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'All').click();
  await expectOffers(menu, shops, 34);
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Gold').click();
  // 2.0: the 33 gear offers and the Healer's two potions.
  await expectOffers(menu, shops, 35);
  await expect(offerCell(shops, 'sword:1:common')).toHaveAttribute('aria-pressed', 'true');
  expect(flow.commands).toEqual([]);
});

// ---- The gear view (launch feedback, note 9) ------------------------------------------------------------------------------

/** The shared display clock's time in the page. */
const clockNow = (page: Page) => page.evaluate(() => window.__cloudiatorShell!.clock.now());
const wear = (page: Page, piece: ItemInstance) => card(page, piece).getByRole('button', { name: /^Wear / });
const undo = (page: Page, piece: ItemInstance) => card(page, piece).getByRole('button', { name: /^Undo wearing / });
const wearing = (page: Page, piece: ItemInstance) => card(page, piece).getByRole('button', { name: /^Wearing / });
const badge = (page: Page, piece: ItemInstance) => tile(page, piece).locator('[data-gear-badge]');
async function wearItem(page: Page, piece: ItemInstance) {
  await selectItem(page, piece);
  await wear(page, piece).click();
}
const wearingNow = (page: Page) => page.getByRole('region', { name: 'Wearing now' });
const cancelChanges = (page: Page) => page.getByRole('button', { name: 'Cancel changes', exact: true });
/** The queued build's effective time as the page shows it (the next slot), worked out in the page apart from the panel. */
const effectiveTime = async (page: Page, processedSlotIndex: number) => slotTime(page, (processedSlotIndex + 1) * SLOT_MS, await clockNow(page));
/** A stance change another session (the build panel) queued: the pending build holds the current gear and an offensive stance. */
function queueStanceChange(flow: Awaited<ReturnType<typeof inventoryFlow>>) {
  const { state, pieces } = flow;
  state.buildVersion = 2;
  state.pendingBuild = { build: { ...state.currentBuild, version: 2, stance: 'offensive' }, effectiveSlotIndex: state.processedSlotIndex + 1,
    reservedMoney: 0, reservedItemIds: [pieces.sword.id, pieces.shield.id, pieces.armor.id], operationId: randomUUID() };
}

test('shows what is worn and swaps a second sword with its badges, Undo and Cancel changes', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context, { gear: true });
  const { sword, sword2, shield, armor, helmet } = flow.pieces;
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  // The row names the five slots and what is worn in each.
  const row = wearingNow(page), cells = row.getByRole('listitem');
  await expect(cells).toHaveCount(5);
  const slots = [['Weapon', 'Sword'], ['Off-hand', 'Round shield'], ['Head', 'Empty'], ['Body', 'Light armor'], ['Feet', 'Empty']];
  for (const [index, [label, piece]] of slots.entries()) {
    await expect(cells.nth(index)).toContainText(label);
    await expect(cells.nth(index)).toContainText(piece);
  }
  await expect(cancelChanges(page)).toHaveCount(0);
  // Each worn piece says so; the others offer Wear, and nothing says a swap is queued.
  await selectItem(page, sword);
  await expect(badge(page, sword)).toHaveText('Wearing');
  await expect(wearing(page, sword)).toBeDisabled();
  await selectItem(page, sword2);
  await expect(badge(page, sword2)).toHaveCount(0);
  // The card's facts line keeps the rarity's colour (2.0 My gladiator review: the shared presentation must not change this card).
  await expect(card(page, sword2).getByText('Level 1 · uncommon · Tradable', { exact: true })).toHaveCSS('color', 'rgb(163, 223, 181)');
  await expect(wear(page, sword2)).toHaveAccessibleName('Wear Sword, level 1 uncommon');
  await expect(wear(page, sword2)).toBeEnabled();
  // Wear queues the whole build with only the weapon changed, from the next slot.
  await wear(page, sword2).click();
  await expect(card(page, sword2).getByRole('status')).toHaveText('Sword will be worn from the next slot.');
  expect(flow.commands).toHaveLength(1);
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', expectedVersion: 1, classId: 'guardian', stance: 'balanced',
    allocation: ownerFixture.currentBuild.allocations, equipment: { weapon: sword2.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  const time = await effectiveTime(page, flow.state.processedSlotIndex);
  await expect(badge(page, sword2)).toHaveText(`Wears from ${time}`);
  await expect(badge(page, sword)).toHaveText(`Off at ${time}`);
  await expect(badge(page, shield)).toHaveText('Wearing');
  await expect(row.getByText(/^Gear changes start/)).toHaveText(`Gear changes start at the next slot, ${time}. Anything already running keeps the gear it started with.`);
  await expect(cells.nth(0)).toContainText('Next: Sword, level 1 · uncommon');
  await expect(cells.nth(0)).toContainText('Level 1 · common');
  await expect(undo(page, sword2)).toBeEnabled();
  await selectItem(page, sword);
  await expect(wear(page, sword)).toBeEnabled();
  await selectItem(page, sword2);
  expect(await contrastIssues(menu)).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await row.scrollIntoViewIfNeeded();
  await menu.screenshot({ path: info.outputPath('inventory-gear-queued.png') });
  // Undo takes the only queued change back: nothing is left to queue, so the pending build is canceled.
  await undo(page, sword2).click();
  await expect(card(page, sword2).getByRole('status')).toHaveText('Swap undone. Sword stays worn.');
  expect(flow.commands[1]).toMatchObject({ kind: 'cancel-build', expectedVersion: 2 });
  expect(flow.state.pendingBuild).toBeNull();
  await expect(badge(page, sword2)).toHaveCount(0);
  await expect(badge(page, sword)).toHaveText('Wearing');
  await expect(row.getByText(/^Gear changes start/)).toHaveCount(0);
  // Two pieces queued, then Cancel changes puts all the gear back.
  await wearItem(page, helmet);
  await expect(card(page, helmet).getByRole('status')).toHaveText('Iron helmet will be worn from the next slot.');
  await wearItem(page, sword2);
  await expect(badge(page, sword2)).toHaveText(`Wears from ${time}`);
  expect(flow.commands[3]).toMatchObject({ kind: 'queue-build', expectedVersion: 4,
    equipment: { weapon: sword2.id, offHand: shield.id, head: helmet.id, body: armor.id, feet: null } });
  await expect(cells.nth(2)).toContainText('Next: Iron helmet, level 1 · common');
  await closeCard(page);
  await cancelChanges(page).click();
  await expect(row.getByRole('status')).toHaveText('Gear changes canceled.');
  expect(flow.commands[4]).toMatchObject({ kind: 'cancel-build', expectedVersion: 5 });
  await expect(badge(page, helmet)).toHaveCount(0);
  await expect(cancelChanges(page)).toHaveCount(0);
  // Wearing the piece that is going off again lands back on the current build: the same as an undo.
  await wearItem(page, sword2);
  await expect(badge(page, sword)).toHaveText(`Off at ${time}`);
  await wearItem(page, sword);
  await expect(card(page, sword).getByRole('status')).toHaveText('Back to your current gear. No gear change is queued.');
  expect(flow.commands.at(-1)).toMatchObject({ kind: 'cancel-build' });
  await expect(badge(page, sword)).toHaveText('Wearing');
  await expect(badge(page, sword2)).toHaveCount(0);
});

test('keeps a queued stance change when gear is swapped, undone or canceled', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const { sword, sword2, shield, armor } = flow.pieces;
  queueStanceChange(flow);
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  // A stance change alone queues no gear: no gear note, no Cancel changes.
  await expect(badge(page, sword)).toHaveText('Wearing');
  await expect(wearingNow(page).getByText(/^Gear changes start/)).toHaveCount(0);
  await expect(cancelChanges(page)).toHaveCount(0);
  // Wear sends the whole queued build, the offensive stance included, on the pending build's version.
  await wearItem(page, sword2);
  await expect(badge(page, sword2)).toBeVisible();
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', expectedVersion: 2, classId: 'guardian', stance: 'offensive',
    equipment: { weapon: sword2.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  // Undo restores the sword and keeps the stance change, so it is a queue-build, not a cancel-build.
  await undo(page, sword2).click();
  await expect(card(page, sword2).getByRole('status')).toHaveText('Swap undone. Sword stays worn.');
  expect(flow.commands[1]).toMatchObject({ kind: 'queue-build', expectedVersion: 3, classId: 'guardian', stance: 'offensive',
    equipment: { weapon: sword.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  expect(flow.state.pendingBuild?.build.stance).toBe('offensive');
  // Cancel changes puts the gear back and says the other queued changes stay.
  await wearItem(page, sword2);
  await expect(wearingNow(page).getByText(/^Gear changes start/)).toContainText('Cancel changes puts the gear back; your other queued build changes stay.');
  await closeCard(page);
  await cancelChanges(page).click();
  await expect(wearingNow(page).getByRole('status')).toHaveText('Gear changes canceled. Your other queued build changes are kept.');
  expect(flow.commands[3]).toMatchObject({ kind: 'queue-build', expectedVersion: 5, classId: 'guardian', stance: 'offensive',
    equipment: { weapon: sword.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  expect(flow.state.pendingBuild?.build.stance).toBe('offensive');
  await expect(badge(page, sword2)).toHaveCount(0);
  await expect(cancelChanges(page)).toHaveCount(0);
});

test('drops a class change queued before the release when gear is swapped, so the server never refuses it', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const { sword2, shield, armor } = flow.pieces;
  // A pending build from before the class was fixed: it holds a Berserker class and keeps its old fee.
  flow.state.buildVersion = 2;
  flow.state.pendingBuild = { build: { ...flow.state.currentBuild, version: 2, classId: 'berserker' }, effectiveSlotIndex: flow.state.processedSlotIndex + 1,
    reservedMoney: 100, reservedItemIds: [flow.pieces.sword.id, shield.id, armor.id], operationId: randomUUID() };
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  await wearItem(page, sword2);
  await expect(badge(page, sword2)).toBeVisible();
  // The whole build is sent with the CURRENT class (the server refuses a class change), and the gear change is accepted.
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', expectedVersion: 2, classId: 'guardian',
    equipment: { weapon: sword2.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  expect(flow.state.pendingBuild?.build.classId).toBe('guardian');
  await expect(card(page, sword2).getByRole('alert')).toHaveCount(0);
});

test('frees the off-hand for a two-handed weapon, and undoing it brings the shield back', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const { sword, spear, shield, armor } = flow.pieces;
  queueStanceChange(flow);
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  await selectItem(page, shield);
  await expect(wear(page, shield)).toHaveCount(0);
  await expect(wearing(page, shield)).toBeDisabled();
  await wearItem(page, spear);
  await expect(badge(page, spear)).toBeVisible();
  expect(flow.commands[0]).toMatchObject({ kind: 'queue-build', classId: 'guardian', stance: 'offensive', equipment: { weapon: spear.id, offHand: null, head: null, body: armor.id, feet: null } });
  // The shield is going off and cannot be worn while the spear is next: its button says why, in words.
  const time = await effectiveTime(page, flow.state.processedSlotIndex);
  await expect(badge(page, shield)).toHaveText(`Off at ${time}`);
  await selectItem(page, shield);
  await expect(card(page, shield).getByText('Needs a free hand', { exact: true })).toBeVisible();
  await expect(wear(page, shield)).toBeDisabled();
  await expect(wear(page, shield)).toHaveAccessibleName('Wear Round shield, level 1 common');
  await expect(wear(page, shield)).toHaveAccessibleDescription('Needs a free hand');
  await expect(wearingNow(page).getByRole('listitem').nth(1)).toContainText('Next: Empty');
  await selectItem(page, sword);
  await expect(wear(page, sword)).toBeEnabled();
  // Undo brings the sword and the shield back together; the stance change stays queued.
  await selectItem(page, spear);
  await undo(page, spear).click();
  await expect(card(page, spear).getByRole('status')).toHaveText('Swap undone. Sword stays worn.');
  expect(flow.commands[1]).toMatchObject({ kind: 'queue-build', classId: 'guardian', stance: 'offensive', equipment: { weapon: sword.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  await expect(badge(page, shield)).toHaveText('Wearing');
  await selectItem(page, shield);
  await expect(card(page, shield).getByText('Needs a free hand')).toHaveCount(0);
  await expect(badge(page, sword)).toHaveText('Wearing');
  await expect(wearing(page, shield)).toBeDisabled();
});

test('brings the shield back when a one-handed weapon is worn after a two-handed one, without Undo', async ({ page, context }) => {
  // The player presses Wear on the spear, changes their mind and presses Wear on a sword instead of Undo: the off-hand follows
  // the weapon's hands, so the shield is not dropped (the approved mockup derives it the same way).
  const flow = await inventoryFlow(context, { gear: true });
  const { sword, sword2, spear, shield, armor } = flow.pieces;
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  const offHandCell = wearingNow(page).getByRole('listitem').nth(1);
  await wearItem(page, spear);
  await expect(badge(page, spear)).toBeVisible();
  await expect(badge(page, shield)).toHaveText(/^Off at /);
  await expect(offHandCell).toContainText('Next: Empty');
  // The other sword: a queue-build with the shield still worn, only the weapon changed.
  await wearItem(page, sword2);
  await expect(badge(page, sword2)).toBeVisible();
  expect(flow.commands[1]).toMatchObject({ kind: 'queue-build', equipment: { weapon: sword2.id, offHand: shield.id, head: null, body: armor.id, feet: null } });
  await expect(badge(page, shield)).toHaveText('Wearing');
  await selectItem(page, shield);
  await expect(card(page, shield).getByText('Needs a free hand')).toHaveCount(0);
  await expect(offHandCell).not.toContainText('Next:');
  await expect(wearingNow(page).getByRole('listitem').nth(0)).toContainText('Next: Sword, level 1 · uncommon');
  await expect(badge(page, spear)).toHaveCount(0);
  // The spear again, then the sword that is worn now: back on the current build, so the pending build is canceled.
  await wearItem(page, spear);
  await expect(badge(page, shield)).toHaveText(/^Off at /);
  await wearItem(page, sword);
  expect(flow.commands[3]).toMatchObject({ kind: 'cancel-build' });
  expect(flow.state.pendingBuild).toBeNull();
  await expect(badge(page, shield)).toHaveText('Wearing');
  await expect(badge(page, sword)).toHaveText('Wearing');
  await expect(card(page, sword).getByRole('status')).toHaveText('Back to your current gear. No gear change is queued.');
});

test('says why a piece cannot be worn: a level not reached, or a Marketplace listing', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const high = { ...itemFixture(CATALOG_V1.items['axe:5:common']), id: randomUUID() };
  const listed = { ...itemFixture(CATALOG_V1.items['leather-hood:1:common']), id: randomUUID(), reservation: { kind: 'listing' as const, referenceId: randomUUID() } };
  flow.state.inventory.push(high, listed);
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  await selectItem(page, high);
  await expect(wear(page, high)).toBeDisabled();
  await expect(wear(page, high)).toHaveAccessibleDescription('Needs level 5');
  await expect(card(page, high).getByText('Needs level 5', { exact: true })).toBeVisible();
  await selectItem(page, listed);
  await expect(wear(page, listed)).toBeDisabled();
  await expect(wear(page, listed)).toHaveAccessibleDescription('Listed for sale');
  // Said once to a screen reader (final review fix: the availability line and a note both said it, so it was read twice). The Sell box
  // repeats it for the eye only (the stacks mockup), hidden from assistive technology, and the Sell button is described by the first.
  expect((await card(page, listed).innerText()).match(/Listed for sale/g)).toHaveLength(2);
  await expect(card(page, listed).getByText('Listed for sale', { exact: true })).toHaveCount(2);
  await expect(card(page, listed).locator('p[aria-hidden="true"]')).toHaveText('Listed for sale');
  await expect(card(page, listed).getByRole('button', { name: /^Sell / })).toHaveAccessibleDescription('Listed for sale');
  expect(flow.commands).toHaveLength(0);
});

test('explains a gear change the server no longer allows in words, and reloads the gear', async ({ page, context }) => {
  // Final review fix: the server answers `invalid` for any build that fails its checks, here a piece listed for sale in
  // another session since the view was loaded. The card says so in words, offers no retry, and the reload shows why.
  const flow = await inventoryFlow(context, { gear: true });
  const { sword2 } = flow.pieces;
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  await selectItem(page, sword2);
  await expect(wear(page, sword2)).toBeEnabled();
  sword2.reservation = { kind: 'listing', referenceId: randomUUID() };
  flow.reject('invalid');
  await wear(page, sword2).click();
  await expect(card(page, sword2).getByRole('alert')).toHaveText('That gear change is no longer possible. Your gear has been reloaded.');
  await expect(card(page, sword2).getByRole('button', { name: 'Retry request' })).toHaveCount(0);
  await expect(wear(page, sword2)).toBeDisabled();
  await expect(wear(page, sword2)).toHaveAccessibleDescription('Listed for sale');
  expect(flow.commands).toHaveLength(1);
});

for (const action of ['sell-item', 'discard-item', 'buy-shop', 'buy-banner'] as const) {
  test(`keeps keyboard focus on a busy inventory ${action} button and ignores repeated activation`, async ({ page, context }, info) => {
    await watchFocus(page);
    const flow = await inventoryFlow(context);
    flow.reject('processing');
    const kind = action === 'buy-banner' ? 'buy-shop' : action;
    let release!: () => void;
    const reply = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== kind) return route.fallback();
      requests++;
      await reply;
      return route.fallback();
    });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Inventory and shops');
    let button: Locator;
    if (action === 'sell-item') { const axe = await selectItem(panel, flow.state.inventory[0]); button = axe.getByRole('button', { name: /^Sell / }); }
    else if (action === 'discard-item') { const sword = await selectItem(panel, flow.state.inventory[1]); button = sword.getByRole('button', { name: 'Discard', exact: true }); }
    else {
      await openSection(panel, 'Shops');
      if (action === 'buy-banner') {
        await shopButton(shopsRegion(panel), 'Shop currency', 'Renown').click();
        await pageTo(panel, offerCell(shopsRegion(panel), 'banner'));
        await chooseOffer(shopsRegion(panel), 'banner', info.project.name === 'mobile');
      }
      await openCard(panel);
      button = panel.getByRole('button', { name: action === 'buy-banner' ? 'Buy Arena banner' : 'Buy Sword', exact: true });
    }
    const activate = async () => {
      await button.focus();
      await page.keyboard.press('Enter');
      if (action === 'discard-item') {
        await expect(page.getByRole('dialog', { name: 'Confirm discard' }).getByRole('button', { name: 'Keep item' })).toBeFocused();
        await page.keyboard.press('Tab');
        await page.keyboard.press('Enter');
      }
    };
    const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/game-command') && request.postDataJSON().kind === kind);
    await activate();
    await sent;
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    try {
      await frames();
      await page.evaluate(() => { document.head.append(document.createElement('script')); });
      await frames();
      expect(await focusDrops(page)).toEqual([]);
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(button).not.toHaveAttribute('disabled');
      // A busy button looks unavailable, like a natively disabled one (an inactive control has no contrast requirement).
      await expect(button).toHaveCSS('cursor', 'not-allowed');
      await expect(button).toHaveCSS('opacity', '0.7');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await button.click({ force: true });
      await frames();
      await expect(page.getByRole('dialog', { name: 'Confirm discard' })).not.toBeVisible();
      expect(requests).toBe(1);
    } finally { release(); }
    const refused = panel.getByRole('alert');
    await expect(refused).toContainText('processing');
    await expect(button).toBeFocused();
    await expect(refused).not.toBeFocused();
    await expect(refused).toHaveAttribute('data-focus-target', '');
    expect(flow.commands.map(command => command.kind)).toEqual([kind]);
    // Success removes Sell, Discard and the owned cosmetic's Buy, but an equipment Buy survives. Focus follows that result.
    flow.reject('');
    await activate();
    const outcome = panel.getByRole('status').filter({ hasText: action === 'sell-item' ? /^Sold for \d+ gold\. You can buy it back in Shops until the next game day\.$/ : action === 'discard-item' ? 'Item discarded.' : 'Purchase confirmed.' });
    await expect(outcome).toBeVisible();
    if (action === 'buy-shop') await expect(button).toBeFocused();
    else await expect(outcome).toBeFocused();
    expect(flow.commands).toHaveLength(2);
    expect(flow.commands[1]).toEqual(flow.commands[0]);
    expect(await focusDrops(page)).toEqual([]);
  });
}

for (const kind of ['queue-build', 'cancel-build'] as const) {
  test(`keeps keyboard focus on a busy build ${kind} button and ignores repeated activation`, async ({ page, context }) => {
    await watchFocus(page);
    const flow = await inventoryFlow(context, { gear: true });
    if (kind === 'cancel-build') {
      flow.state.buildVersion++;
      flow.state.pendingBuild = {
        build: { ...structuredClone(flow.state.currentBuild), version: flow.state.buildVersion, stance: 'offensive' },
        effectiveSlotIndex: flow.state.processedSlotIndex + 1, reservedMoney: 0, reservedItemIds: [], operationId: randomUUID(),
      };
    }
    flow.reject('processing');
    let release!: () => void;
    const reply = new Promise<void>(resolve => { release = resolve; });
    let requests = 0;
    await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== kind) return route.fallback();
      requests++;
      await reply;
      return route.fallback();
    });
    await page.goto('/game/');
    // Task 33: the build planner is in My gladiator's Worn equipment section, under the slots (2.0.4 part 3: its own Plan a build section).
    const panel = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
    const button = panel.getByRole('button', { name: kind === 'queue-build' ? 'Queue build' : 'Cancel pending build', exact: true });
    await button.focus();
    const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/game-command') && request.postDataJSON().kind === kind);
    await page.keyboard.press('Enter');
    await sent;
    const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    try {
      await frames();
      // The shell observes body mutations before Chrome's later disabled-button blur. A head mutation lets the watcher
      // sample that later frame without giving the shell another body mutation on which it could rescue the focus.
      await page.evaluate(() => { document.head.append(document.createElement('script')); });
      await frames();
      expect(await focusDrops(page)).toEqual([]);
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute('aria-disabled', 'true');
      await expect(button).not.toHaveAttribute('disabled');
      // A busy button looks unavailable, like a natively disabled one (an inactive control has no contrast requirement).
      await expect(button).toHaveCSS('cursor', 'not-allowed');
      await expect(button).toHaveCSS('opacity', '0.7');
      await page.keyboard.press('Enter');
      await page.keyboard.press('Space');
      await button.click({ force: true });
      await frames();
      expect(requests).toBe(1);
    } finally { release(); }
    const refused = panel.getByRole('alert');
    await expect(refused).toContainText('processing');
    await expect(button).toBeFocused();
    await expect(refused).not.toBeFocused();
    await expect(refused).toHaveAttribute('data-focus-target', '');
    expect(flow.commands.map(command => command.kind)).toEqual([kind]);
    // Retrying the same operation succeeds: a surviving Queue keeps its focus; the removed Cancel hands it to the result.
    flow.reject('');
    await page.keyboard.press('Enter');
    const outcome = panel.getByRole('status').filter({ hasText: kind === 'queue-build' ? 'Build queued.' : 'Pending build canceled.' });
    await expect(outcome).toBeVisible();
    if (kind === 'cancel-build') await expect(outcome).toBeFocused();
    else await expect(button).toBeFocused();
    expect(flow.commands).toHaveLength(2);
    expect(flow.commands[1]).toEqual(flow.commands[0]);
    expect(await focusDrops(page)).toEqual([]);
  });
}

// Enter in an attribute field submits the form, and the busy fieldsets disable that field. The shell's rescue puts the
// focus on the menu panel at once (never on <body>), and the result takes it when the command settles (`useOutcomeFocus`).
test('keeps the focus in the panel when Enter in an attribute field sends the build, then gives it to the result', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context, { gear: true });
  let release!: () => void;
  const reply = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'queue-build') return route.fallback();
    await reply;
    return route.fallback();
  });
  await page.goto('/game/');
  const panel = await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const field = panel.getByRole('spinbutton', { name: 'strength', exact: true });
  const button = panel.getByRole('button', { name: 'Queue build', exact: true });
  await field.focus();
  const sent = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/game-command') && request.postDataJSON().kind === 'queue-build');
  await page.keyboard.press('Enter');
  await sent;
  const frames = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  try {
    await frames();
    // As in the busy-button tests: a head mutation samples Chrome's later blur of the field the busy fieldset disabled.
    await page.evaluate(() => { document.head.append(document.createElement('script')); });
    await frames();
    expect(await focusDrops(page)).toEqual([]);
    await expect(field).toBeDisabled();
    await expect(panel).toBeFocused();
    await expect(button).toHaveAttribute('aria-disabled', 'true');
  } finally { release(); }
  const outcome = panel.getByRole('status').filter({ hasText: 'Build queued.' });
  await expect(outcome).toBeFocused();
  await expect(field).toBeEnabled();
  expect(flow.commands.map(command => command.kind)).toEqual(['queue-build']);
  expect(await focusDrops(page)).toEqual([]);
});

test('explains an invalid build change in words and reloads the latest inventory', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const { sword2 } = flow.pieces;
  await page.goto('/game/');
  await openSection(await openMenu(page, 'My gladiator'), 'Plan a build');
  const weapon = page.locator('[data-equipment-slot="weapon"]');
  const option = page.locator(`[data-equipment-option="${sword2.id}"]`);
  await weapon.click();
  await expect(option).toBeEnabled();
  await option.click();
  await page.getByRole('button', { name: 'Use Sword', exact: true }).click();
  // Another session lists the selected piece after this build draft was opened.
  sword2.reservation = { kind: 'listing', referenceId: randomUUID() };
  flow.reject('invalid');
  await page.getByRole('button', { name: 'Queue build', exact: true }).click();
  await expect(page.locator('.planning-form').getByRole('alert')).toHaveText('That build change is no longer possible. Your build has been reloaded.');
  await weapon.click();
  await expect(option).toBeDisabled();
  expect(flow.commands).toHaveLength(1);
  expect(flow.state.pendingBuild).toBeNull();
});

test('retries a gear change with the same operation after a refusal, and reloads on a conflict', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const { sword2 } = flow.pieces;
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  flow.reject('processing');
  await wearItem(page, sword2);
  await expect(card(page, sword2).getByRole('alert')).toHaveText('The world is processing previous results. Retry shortly.');
  await expect(badge(page, sword2)).toHaveCount(0);
  flow.reject('');
  await card(page, sword2).getByRole('button', { name: 'Retry request' }).click();
  await expect(badge(page, sword2)).toBeVisible();
  expect(flow.commands).toHaveLength(2);
  expect(flow.commands[1]).toEqual(flow.commands[0]);
  // Another session cancels the pending build: the next command is stale, says so, and the latest build is loaded.
  flow.state.pendingBuild = null; flow.state.buildVersion++;
  flow.reject('conflict');
  await undo(page, sword2).click();
  await expect(card(page, sword2).getByRole('alert')).toHaveText('Your build changed. The latest state has been loaded; review and try again.');
  await expect(card(page, sword2).getByRole('button', { name: 'Retry request' })).toHaveCount(0);
  await expect(badge(page, sword2)).toHaveCount(0);
  await expect(wear(page, sword2)).toBeEnabled();
  flow.reject('');
  await wear(page, sword2).click();
  expect(flow.commands.at(-1)).toMatchObject({ kind: 'queue-build', expectedVersion: 3 });
  expect(flow.commands.at(-1)?.operationId).not.toBe(flow.commands[1].operationId);
  await expect(badge(page, sword2)).toBeVisible();
});

test('keeps the keyboard focus on the page through Wear, Undo and Cancel changes', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context, { gear: true });
  const { sword, sword2, helmet } = flow.pieces;
  await page.goto('/game/');
  await openMenu(page, 'Inventory and shops');
  const reach = async (button: Locator) => { await button.focus(); await page.keyboard.press('Tab'); await page.keyboard.press('Shift+Tab'); await expect(button).toBeFocused(); };
  const inspect = async (piece: ItemInstance) => {
    await closeCard(page);
    await tile(page, piece).focus();
    await page.keyboard.press('Enter');
    await expect(tile(page, piece)).toHaveAttribute('aria-pressed', 'true');
  };
  // Wear by keyboard: the button the player pressed becomes Undo and keeps the focus; the result is announced in its card.
  await inspect(sword2);
  await reach(wear(page, sword2));
  await page.keyboard.press('Enter');
  await expect(card(page, sword2).getByRole('status')).toHaveText('Sword will be worn from the next slot.');
  await expect(undo(page, sword2)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card(page, sword2).getByRole('status')).toHaveText('Swap undone. Sword stays worn.');
  await expect(wear(page, sword2)).toBeFocused();
  // Wearing the piece that is going off again disables its button: the focus goes to the outcome, never to <body>.
  await page.keyboard.press('Enter');
  await expect(undo(page, sword2)).toBeFocused();
  await inspect(sword);
  await reach(wear(page, sword));
  await page.keyboard.press('Enter');
  await expect(card(page, sword).getByRole('status')).toHaveText('Back to your current gear. No gear change is queued.');
  await expect(card(page, sword).getByRole('status')).toBeFocused();
  // Cancel changes leaves with its section: the outcome takes the focus.
  await inspect(helmet);
  await reach(wear(page, helmet));
  await page.keyboard.press('Enter');
  await expect(undo(page, helmet)).toBeFocused();
  // (On a phone Cancel changes is under the open card, out of reach: the card is closed first.)
  await closeCard(page);
  await reach(cancelChanges(page));
  await page.keyboard.press('Enter');
  await expect(wearingNow(page).getByRole('status')).toHaveText('Gear changes canceled.');
  await expect(wearingNow(page).getByRole('status')).toBeFocused();
  expect(await focusedElement(page)).not.toBe('body');
  expect(await focusDrops(page)).toEqual([]);
});

test('previews the gear read-only: Wear is disabled and says why', async ({ page }) => {
  await page.goto('/game/?mode=fixture');
  await openMenu(page, 'Inventory and shops');
  await expect(wearingNow(page)).toBeVisible();
  await expect(wearingNow(page).getByRole('listitem')).toHaveCount(5);
  await expect(wearingNow(page).getByText('Gear changes are unavailable in this preview.')).toBeVisible();
  await page.getByTestId('inventory-grid').getByRole('button', { name: /^Iron helmet/ }).click();
  const helmet = page.getByRole('region', { name: 'Item details' });
  await expect(helmet.getByRole('button', { name: /^Wear / })).toBeDisabled();
  await expect(helmet.getByRole('button', { name: /^Wear / })).toHaveAccessibleDescription(/Gear changes are unavailable in this preview\./);
});

// ---- Search and sort in the Inventory and the Shops (Patch 1.9, the approved search mockup) ---------------------------------

// Each panel's search landmark, field and Sort have names of their own (final review Minor 4): the Shops' by default, the Inventory's by name.
const ITEM_SEARCH = 'Search your items', ITEM_SORT = 'Sort your items';
const searchField = (scope: Locator, name = 'Search the shops') => scope.getByRole('searchbox', { name, exact: true });
const sortSelect = (scope: Locator, name = 'Sort the shops') => scope.getByRole('combobox', { name, exact: true });
/** The live lines that speak of matches: the count under the grid only (the no-match box in the grid is not announced again). */
const matchStatus = (scope: Locator) => scope.getByRole('status').filter({ hasText: /match/ });
const matchLine = (scope: Locator, text: RegExp | string) => scope.getByText(text);
/** The shop's offers in order, over every page of the grid (Task 33). */
const shopIds = (shops: Locator) => acrossPages(menuDialog(shops.page(), 'Inventory and shops'),
  () => shops.locator('[data-testid^="offer-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')!.slice('offer-'.length))));
const tileIds = (inv: Locator) => inv.getByTestId('inventory-grid').locator('[data-testid^="tile-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')!.slice('tile-'.length)));
/** A shop offer's catalog entry: a piece of gear or (2.0) one of the Healer's potions. */
const shopEntry = (catalogId: string) => CATALOG_V1.items[catalogId] ?? CATALOG_V1.potions[catalogId as keyof typeof CATALOG_V1.potions];
const entryName = (catalogId: string) => shopEntry(catalogId).name;
const BANNER_ID = CATALOG_V1.cosmetics.banner.id;

test('searches the shop by part of a name, with the filters and the currency, and says how many match', async ({ page, context }, info) => {
  const mobile = info.project.name === 'mobile';
  const flow = await inventoryFlow(context);
  flow.state.progression.level = 5;
  flow.state.wallets = { money: 300, renown: 100 };
  if (mobile) await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const shops = shopsRegion(menu), details = offerDetails(shops), field = searchField(shops);
  // Each section's search has its own names (Task 33: one section shows at a time).
  await expect(menu.getByRole('search', { name: ITEM_SEARCH, exact: true })).toHaveCount(1);
  await expect(menu.getByRole('combobox', { name: ITEM_SORT, exact: true })).toHaveCount(1);
  await openSection(menu, 'Shops');
  await expect(menu.getByRole('search', { name: 'Search the shops', exact: true })).toHaveCount(1);
  await expect(field).toBeVisible();
  await expect(field).toHaveValue('');
  await expect(shops.getByRole('button', { name: 'Clear search', exact: true })).toHaveCount(0);
  await expect(matchLine(shops, /items? match/)).toHaveCount(0);
  await chooseOffer(shops, 'axe:1:common', mobile);
  // Case does not matter, and the chosen axe no longer matches: the first match takes its place.
  await closeCard(shops); // the card may lie over the search (2.0.6 Task 17)
  await field.fill('SwOrD');
  await openCard(shops);
  await expect(shops.locator('[data-testid^="offer-"]')).toHaveCount(3);
  expect(await shopIds(shops)).toEqual(['sword:1:common', 'sword:5:common', 'sword:10:common']);
  await expect(matchLine(shops, '3 items match “SwOrD”')).toBeVisible();
  await expect(offerCell(shops, 'sword:1:common')).toHaveAttribute('aria-pressed', 'true');
  await expect(details.getByRole('heading', { name: 'Sword' })).toBeVisible();
  await expect(details).toContainText('Level 1');
  // The chips and the currency still apply: no armor is a sword, and the box says the filter hides the matches (final review Minor 6),
  // announced once, by the count line.
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'Armor').click();
  await expect(shops.locator('[data-testid^="offer-"]')).toHaveCount(0);
  await expect(shops.getByText('No match for “SwOrD” in Armor')).toBeVisible();
  await expect(matchStatus(shops)).toHaveText(['0 items match “SwOrD” in Armor']);
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop filters', 'All').click();
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  expect(await shopIds(shops)).toEqual(['sword:1:renown', 'sword:5:renown', 'sword:10:renown']);
  await field.fill(' heavy ');
  await expect(matchLine(shops, '6 items match “heavy”')).toBeVisible();
  await field.fill('banner');
  expect(await shopIds(shops)).toEqual([BANNER_ID]);
  await expect(matchLine(shops, '1 item match “banner”')).toBeVisible();
});

test('clears the shop search with the x button, Escape or Clear search, and a search with no match says so', async ({ page, context }, info) => {
  await inventoryFlow(context);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), field = searchField(shops);
  await field.fill('dagger');
  await expect(shops.getByText('No items match “dagger”')).toBeVisible();
  await expect(matchStatus(shops)).toHaveText(['0 items match “dagger”']);
  await expect(shops.locator('[data-testid^="offer-"]')).toHaveCount(0);
  await expect(offerDetails(shops)).toContainText('Clear the search');
  await shops.getByRole('button', { name: 'Clear search', exact: true }).last().click();
  await expect(field).toHaveValue('');
  await expectOffers(menu, shops, 35);
  await field.fill('axe');
  await shops.getByRole('button', { name: 'Clear search', exact: true }).click();
  await expect(field).toHaveValue('');
  await expect(field).toBeFocused();
  await expectOffers(menu, shops, 35);
  await field.fill('bow');
  await field.press('Escape');
  await expect(field).toHaveValue('');
  await expectOffers(menu, shops, 35);
  await field.focus();
  // Escape in an empty field leaves the menu to close as it always did.
  await expect(menu).toBeVisible();
  await field.press('Escape');
  await expect(menu).toBeHidden();
});

test('sorts the shop: Level, Price and Name ascend, Damage, Armor and Weight descend, ties keep the level order', async ({ page, context }, info) => {
  await inventoryFlow(context);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), sort = sortSelect(shops);
  await expect(sort.locator('option')).toHaveText(['Level', 'Price', 'Name', 'Damage', 'Armor', 'Weight']);
  await expect(sort).toHaveValue('level');
  await expect(sort).not.toHaveAttribute('data-changed', /.*/);
  const baseline = await shopIds(shops);
  const priceOf = (id: string) => shopOffers(CATALOG_V1).find(offer => offer.catalogId === id)!.unitPrice;
  await sort.selectOption('price');
  await expect(sort).toHaveAttribute('data-changed', '');
  let ids = await shopIds(shops);
  expect(ids).toHaveLength(35);
  for (let i = 1; i < ids.length; i++) {
    expect(priceOf(ids[i]), `price ${ids[i - 1]} then ${ids[i]}`).toBeGreaterThanOrEqual(priceOf(ids[i - 1]));
    if (priceOf(ids[i]) === priceOf(ids[i - 1])) expect(baseline.indexOf(ids[i])).toBeGreaterThan(baseline.indexOf(ids[i - 1]));
  }
  await sort.selectOption('name');
  ids = await shopIds(shops);
  const names = ids.map(entryName);
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b, 'en')));
  for (const stat of ['damage', 'armor', 'weight'] as const) {
    await sort.selectOption(stat);
    ids = await shopIds(shops);
    for (let i = 1; i < ids.length; i++) {
      const [before, after] = [shopEntry(ids[i - 1]).stats[stat], shopEntry(ids[i]).stats[stat]];
      expect(after, `${stat} ${ids[i - 1]} then ${ids[i]}`).toBeLessThanOrEqual(before);
      if (after === before) expect(baseline.indexOf(ids[i])).toBeGreaterThan(baseline.indexOf(ids[i - 1]));
    }
  }
  await sort.selectOption('level');
  expect(await shopIds(shops)).toEqual(baseline);
  await expect(sort).not.toHaveAttribute('data-changed', /.*/);
  // The Arena banner has no stats: it comes after every piece of equipment under a stat sort, and sorts by its renown price under Price.
  await closeCard(shops); // the card may lie over the filters and the currency (2.0.6 Task 17)
  await shopButton(shops, 'Shop currency', 'Renown').click();
  await sort.selectOption('damage');
  ids = await shopIds(shops);
  expect(ids.at(-1)).toBe(BANNER_ID);
  await sort.selectOption('price');
  ids = await shopIds(shops);
  const prices = (await acrossPages(menu, () => shops.locator('[data-shop-price]').allTextContents())).map(Number);
  const banner = ids.indexOf(BANNER_ID);
  expect(banner).toBeGreaterThan(0);
  expect(prices[banner]).toBe(CATALOG_V1.cosmetics.banner.renownPrice);
  expect(prices[banner]).toBeGreaterThanOrEqual(prices[banner - 1]);
  expect(prices[banner]).toBeLessThanOrEqual(prices[banner + 1] ?? Infinity);
});

test('keeps the shop card, the chosen cell and Buy on the same offer as search and sort change the grid', async ({ page, context }, info) => {
  const mobile = info.project.name === 'mobile';
  const flow = await inventoryFlow(context);
  flow.state.progression.level = 10;
  flow.state.wallets = { money: 1000, renown: 100 };
  if (mobile) await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), details = offerDetails(shops);
  await searchField(shops).fill('sword');
  await sortSelect(shops).selectOption('damage');
  await openCard(menu);
  // Highest damage first; the chosen level 1 sword is still a match, so it stays chosen and its card stays.
  expect(await shopIds(shops)).toEqual(['sword:10:common', 'sword:5:common', 'sword:1:common']);
  await expect(offerCell(shops, 'sword:1:common')).toHaveAttribute('aria-pressed', 'true');
  await expect(details).toContainText('Level 1');
  await chooseOffer(shops, 'sword:10:common', mobile);
  await expect(details).toContainText('Level 10');
  await expect(details.getByRole('button', { name: /^Buy Sword/ })).toBeVisible();
  await chooseOffer(shops, 'sword:5:common', mobile);
  await sortSelect(shops).selectOption('price');
  await expect(offerCell(shops, 'sword:5:common')).toHaveAttribute('aria-pressed', 'true');
  await expect(details).toContainText('Level 5');
  await expect(shops.locator('[data-testid^="offer-"][aria-pressed="true"]')).toHaveCount(1);
  await searchField(shops).fill('');
  await expect(offerCell(shops, 'sword:5:common')).toHaveAttribute('aria-pressed', 'true');
  // 2.0: the Healer's two cheap potions put the level 5 sword on the price order's second phone page. The grid turns to the chosen cell,
  // and a turn closes a phone's card (as every turn does), so the card is opened again on that cell.
  await openCard(menu);
  await expect(details).toContainText('Level 5');
});

test('the chosen shop cell stays inside the grid after a search or a sort change', async ({ page, context }, info) => {
  await inventoryFlow(context);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), scroll = shops.getByRole('group', { name: 'Shop items', exact: true });
  const inside = async (testId: string) => {
    const box = (await scroll.boundingBox())!, cell = (await shops.getByTestId(testId).boundingBox())!;
    return cell.y >= box.y - 1 && cell.y + cell.height <= box.y + box.height + 1;
  };
  await sortSelect(shops).selectOption('price');
  // Task 33: a later page stands for the scrolled grid.
  await menu.getByRole('navigation', { name: 'Pages', exact: true }).getByRole('button', { name: 'Next page', exact: true }).click();
  await searchField(shops).fill('shield');
  const first = (await shopIds(shops))[0];
  await expect.poll(() => inside(`offer-${first}`)).toBe(true);
  await searchField(shops).fill('');
  await sortSelect(shops).selectOption('name');
  const [chosen] = await shops.locator('[data-testid^="offer-"][aria-pressed="true"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-testid')!));
  await expect.poll(() => inside(chosen)).toBe(true);
});

test('lays the search field above the chips with Sort beside it, on one row at 360 px', async ({ page, context }, info) => {
  await inventoryFlow(context);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  // The phone sheet rises for 0.2 s: read the boxes once it has settled.
  await menu.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await openSection(menu, 'Shops');
  const shops = shopsRegion(menu), field = searchField(shops), sort = sortSelect(shops);
  const chips = shops.getByRole('group', { name: 'Shop filters', exact: true });
  const [f, s, c, g] = await Promise.all([field.boundingBox(), sort.boundingBox(), chips.boundingBox(), shops.getByRole('group', { name: 'Shop items', exact: true }).boundingBox()]);
  expect(Math.abs((f!.y + f!.height / 2) - (s!.y + s!.height / 2))).toBeLessThan(8);
  expect(s!.x).toBeGreaterThan(f!.x + f!.width - 1);
  expect(f!.y + f!.height).toBeLessThanOrEqual(c!.y + 1);
  expect(c!.y).toBeLessThan(g!.y);
  expect(f!.width).toBeGreaterThan(120);
  if (info.project.name === 'mobile') {
    // 16 px on a phone, as the search field is, so iOS does not zoom in on focus (final review Minor 5).
    for (const control of [field, sort]) expect(await control.evaluate(el => getComputedStyle(el).fontSize)).toBe('16px');
  }
  await field.fill('sword');
  await sort.selectOption('price');
  await shops.screenshot({ path: info.outputPath(`shop-search-${info.project.name}.png`) });
});

const demoBag = async (page: Page) => {
  await page.goto('/game/?mode=fixture&bag=demo');
  return openMenu(page, 'Inventory and shops');
};
const inventoryRegion = (menu: Locator) => menu.locator('.inventory-panel');

test('searches and sorts the inventory; a chosen piece that stops matching gives way to the first match', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu), field = searchField(inv, ITEM_SEARCH), sort = sortSelect(inv, ITEM_SORT);
  // 2.0: the demo bag also holds a stamina and a health potion stack (21 slots, 16 tiles: one desktop page, 15 on a phone's first).
  await expect(page.getByText('21 / 60 slots')).toBeVisible();
  const pageTiles = info.project.name === 'mobile' ? 15 : 16;
  await expect(sort.locator('option')).toHaveText(['Newest', 'Level', 'Name', 'Damage', 'Armor', 'Weight', 'Sell value']);
  await expect(sort).toHaveValue('newest');
  await expect(matchLine(inv, /items? match/)).toHaveCount(0);
  const all = await tileIds(inv);
  expect(all).toHaveLength(pageTiles);
  const name = (id: string) => inv.getByTestId(`tile-${id}`).getAttribute('aria-label').then(label => label!.split(',')[0]);
  // Choose a sword, then search for boots: the chosen sword stops matching and the first boots take its place.
  const sword = (await Promise.all(all.map(async id => [id, await name(id)] as const))).find(([, n]) => n === 'Sword')![0];
  await inv.getByTestId(`tile-${sword}`).click();
  await expect(inv.getByTestId(`item-${sword}`)).toBeVisible();
  await closeCard(inv); // the card may lie over the search (2.0.6 Task 17)
  await field.fill('BOOTS');
  await openCard(inv);
  const boots = await tileIds(inv);
  expect(boots).toHaveLength(2);
  await expect(matchLine(inv, '4 items match “BOOTS”')).toBeVisible();
  await expect(inv.getByTestId(`tile-${boots[0]}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(inv.getByTestId(`item-${boots[0]}`)).toBeVisible();
  await expect(inv.locator('[data-testid^="item-"]')).toHaveCount(1);
  // Sorted by Weight (heaviest first): Heavy boots lead; the chosen boots still match, so they stay chosen with their card.
  await sort.selectOption('weight');
  await expect(sort).toHaveAttribute('data-changed', '');
  const byWeight = await tileIds(inv);
  expect(await name(byWeight[0])).toBe('Heavy boots');
  await expect(inv.getByTestId(`tile-${boots[0]}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(inv.getByTestId(`item-${boots[0]}`)).toBeVisible();
  // No match: the status and a Clear search button, and the card says so.
  await closeCard(inv); // the card may lie over the search (2.0.6 Task 17)
  await field.fill('dagger');
  await expect(inv.getByText('No items match “dagger”')).toBeVisible();
  await expect(inv.getByTestId('inventory-grid').locator('[data-testid^="tile-"]')).toHaveCount(0);
  await expect(matchStatus(inv)).toHaveText(['0 items match “dagger”']);
  await inv.getByRole('button', { name: 'Clear search', exact: true }).last().click();
  await expect(field).toHaveValue('');
  expect(await tileIds(inv)).toHaveLength(pageTiles);
  // Swords are in the bag, but not under Armor: the box says so.
  await inv.getByRole('group', { name: 'Inventory filters', exact: true }).getByRole('button', { name: 'Armor', exact: true }).click();
  await field.fill('sword');
  await expect(inv.getByText('No match for “sword” in Armor')).toBeVisible();
  await expect(matchStatus(inv)).toHaveText(['0 items match “sword” in Armor']);
  await inv.getByRole('group', { name: 'Inventory filters', exact: true }).getByRole('button', { name: 'All', exact: true }).click();
  await field.fill('');
  await field.fill('x');
  await field.press('Escape');
  await expect(field).toHaveValue('');
  await expect(menu).toBeVisible();
  await sort.selectOption('newest');
  expect(await tileIds(inv)).toEqual(all);
});

// The sort arrow (Avi, 9 Dec 2026: "in the menues, when sorting, should be ascending or decending option"; approved mockup "Sort up
// or down"): a button beside Sort turns the order around, says the order in its name, goes gold when turned, and a new sort starts in
// its usual direction. The same ItemSearch row serves the Inventory, the Shops, Buy back and the Marketplace.
test('the arrow beside Sort turns the shop order around, and a new sort starts in its usual direction', async ({ page, context }, info) => {
  await inventoryFlow(context);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Shops');
  const shops = shopsRegion(menu), sort = sortSelect(shops);
  const arrow = shops.getByRole('button', { name: /^Order: / });
  await expect(arrow).toHaveAccessibleName('Order: Lowest first. Turn it around');
  await expect(arrow).not.toHaveAttribute('data-flipped', /.*/);
  const priceOf = (id: string) => shopOffers(CATALOG_V1).find(offer => offer.catalogId === id)!.unitPrice;
  await sort.selectOption('price');
  await expect(arrow).toHaveAccessibleName('Order: Cheapest first. Turn it around');
  await arrow.click();
  await expect(arrow).toHaveAccessibleName('Order: Dearest first. Turn it around');
  await expect(arrow).toHaveAttribute('data-flipped', '');
  let ids = await shopIds(shops);
  expect(ids).toHaveLength(35);
  for (let i = 1; i < ids.length; i++) expect(priceOf(ids[i]), `price ${ids[i - 1]} then ${ids[i]}`).toBeLessThanOrEqual(priceOf(ids[i - 1]));
  // Another sort starts in its own usual direction, and the arrow turns it too.
  await sort.selectOption('weight');
  await expect(arrow).toHaveAccessibleName('Order: Heaviest first. Turn it around');
  await expect(arrow).not.toHaveAttribute('data-flipped', /.*/);
  await arrow.click();
  await expect(arrow).toHaveAccessibleName('Order: Lightest first. Turn it around');
  ids = await shopIds(shops);
  for (let i = 1; i < ids.length; i++) expect(shopEntry(ids[i]).stats.weight, `weight ${ids[i - 1]} then ${ids[i]}`).toBeGreaterThanOrEqual(shopEntry(ids[i - 1]).stats.weight);
  await arrow.click();
  await expect(arrow).not.toHaveAttribute('data-flipped', /.*/);
  // The row still fits a 360 px phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});

test('the Inventory arrow shows the oldest items first, and back', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu);
  const allTileIds = () => acrossPages(menu, () => tileIds(inv));
  const newest = await allTileIds();
  const arrow = inv.getByRole('button', { name: /^Order: / });
  await expect(arrow).toHaveAccessibleName('Order: Newest first. Turn it around');
  await arrow.click();
  await expect(arrow).toHaveAccessibleName('Order: Oldest first. Turn it around');
  expect(await allTileIds()).toEqual([...newest].reverse());
  await arrow.click();
  expect(await allTileIds()).toEqual(newest);
});

test('sorts the inventory by level, name, damage, armor, weight and sell value, ties in the newest order', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu), sort = sortSelect(inv, ITEM_SORT);
  // 2.0: with the two potion stacks the demo bag's 16 tiles take two phone pages: every page is read.
  const allTileIds = () => acrossPages(menu, () => tileIds(inv));
  const newest = await allTileIds();
  type Entry = (typeof CATALOG_V1.items)[string] & { bound: boolean };
  const catalogOf = async (id: string): Promise<Entry | undefined> => {
    const label = (await inv.getByTestId(`tile-${id}`).getAttribute('aria-label'))!;
    const match = /^(.+?), level (\d+) (\w+)/.exec(label)!;
    // 2.0: the demo bag's potions are catalog entries too.
    const found = [...Object.values(CATALOG_V1.items), ...Object.values(CATALOG_V1.potions)].find(entry => entry.name === match[1] && entry.tier === Number(match[2]) && entry.rarity === match[3]) as Entry | undefined;
    return found && { ...found, bound: label.includes('Account-bound') };
  };
  const read = async (key: string, value: (entry: Entry) => number | string, direction: 1 | -1) => {
    await sort.selectOption(key);
    const ids = await allTileIds(), entries: Entry[] = [];
    // A tile is read on the page that shows it.
    await acrossPages(menu, async () => { for (const id of await tileIds(inv)) entries[ids.indexOf(id)] = (await catalogOf(id))!; return []; });
    for (let i = 1; i < ids.length; i++) {
      const [a, b] = [value(entries[i - 1]), value(entries[i])];
      const order = typeof a === 'string' ? a.localeCompare(String(b), 'en') : (a as number) - (b as number);
      expect(order * direction, `${key}: ${ids[i - 1]} then ${ids[i]}`).toBeLessThanOrEqual(0);
      if (order === 0) expect(newest.indexOf(ids[i])).toBeGreaterThan(newest.indexOf(ids[i - 1]));
    }
  };
  // Level ties: the rarest first (Avi, 2026-12-16), then the newest order.
  const rank = { common: 0, uncommon: 1, rare: 2 } as const;
  await read('level', entry => entry.tier * 10 - rank[entry.rarity], 1);
  await read('name', entry => entry.name, 1);
  await read('damage', entry => entry.stats.damage, -1);
  await read('armor', entry => entry.stats.armor, -1);
  await read('weight', entry => entry.stats.weight, -1);
  await read('sell', entry => entry.bound ? 0 : entry.npcSellValue ?? 0, -1);
});

test('keeps the inventory card on the same one of several same-name pieces as search and sort change the grid', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu);
  await searchField(inv, ITEM_SEARCH).fill('sword');
  // The two identical level 1 swords are one tile; the uncommon and the level 5 sword each have their own.
  const swords = await tileIds(inv);
  expect(swords).toHaveLength(3);
  await expect(inv.getByTestId(`tile-${swords[0]}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(inv.getByTestId(`item-${swords[0]}`)).toContainText('Level 1 · common');
  await expect(inv.getByTestId(`item-${swords[0]}`)).toContainText('2 owned');
  await inv.getByTestId(`tile-${swords[2]}`).click();
  await expect(inv.getByTestId(`item-${swords[2]}`)).toContainText('Level 5 · common');
  await sortSelect(inv, ITEM_SORT).selectOption('name');
  await expect(inv.getByTestId(`tile-${swords[2]}`)).toHaveAttribute('aria-pressed', 'true');
  await expect(inv.getByTestId(`item-${swords[2]}`)).toContainText('Level 5 · common');
  await expect(inv.locator('[data-testid^="item-"]')).toHaveCount(1);
});

test('lays the inventory search field above its chips, with Sort beside it', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu), field = searchField(inv, ITEM_SEARCH), sort = sortSelect(inv, ITEM_SORT);
  const [f, s, c] = await Promise.all([field.boundingBox(), sort.boundingBox(), inv.getByRole('group', { name: 'Inventory filters', exact: true }).boundingBox()]);
  expect(Math.abs((f!.y + f!.height / 2) - (s!.y + s!.height / 2))).toBeLessThan(8);
  expect(f!.y + f!.height).toBeLessThanOrEqual(c!.y + 1);
  await field.fill('sword');
  await inv.screenshot({ path: info.outputPath(`inventory-search-${info.project.name}.png`) });
});

// ---- Stacked duplicates and a Sell quantity (Patch 1.9, the approved stacks mockup) ---------------------------------------

const BOOTS = 'light-boots:1:common';
const bootsValue = CATALOG_V1.items[BOOTS].npcSellValue!;
const gridTile = (inv: Locator, name: RegExp | string) => inv.getByTestId('inventory-grid').getByRole('button', { name });
/** Waits for the phone sheet's rise (0.2 s) so boxes and screenshots read the settled layout. */
const settled = async (locator: Locator) => { await locator.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished))); return locator; };
const details = (inv: Locator) => inv.getByRole('region', { name: 'Item details', exact: true });
const sellButton = (inv: Locator) => details(inv).getByRole('button', { name: /^Sell(ing)? / });
const quantityField = (inv: Locator) => details(inv).getByRole('spinbutton', { name: /^Quantity of / });
const bootsPieces = (count: number) => Array.from({ length: count }, () => ({ ...itemFixture(CATALOG_V1.items[BOOTS]), id: randomUUID() }));
/** The grid's tiles as "Name, level N rarity", in order. */
const tileNames = (inv: Locator) => inv.getByTestId('inventory-grid').locator('[data-testid^="tile-"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')!.split(',').slice(0, 2).join(',')));

test('shows identical pieces as one tile with a layered edge and a count, every tile with its level, and the card says what is owned', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu);
  await settled(menu);
  await expect(page.getByText('21 / 60 slots')).toBeVisible();
  // 19 pieces: 3 Light boots, 2 Swords, 2 Round shields and 2 Light armor are one tile each; 2.0 adds two potion stacks (a slot each). A
  // phone's first page holds 15 of the 16 tiles.
  const tiles = inv.getByTestId('inventory-grid').locator('[data-testid^="tile-"]');
  await expect(tiles).toHaveCount(info.project.name === 'mobile' ? 15 : 16);
  await expect(inv.getByText('16 tiles · 21 items · each item still uses a slot', { exact: true })).toBeVisible();
  const boots = gridTile(inv, /^Light boots/);
  await expect(boots).toHaveCount(1);
  await expect(boots).toHaveAttribute('data-stack', '3');
  await expect(boots).toContainText('×3');
  await expect(boots).toHaveAccessibleName(/^Light boots, level 1 common, Tradable, 3 owned/);
  await expect(boots).toHaveCSS('box-shadow', /rgb\(74, 64, 54\) 3px 3px 0px -0\.5px/);
  await expect(gridTile(inv, /^Sword, level 1 common/)).toContainText('×2');
  await expect(gridTile(inv, /^Round shield/)).toContainText('×2');
  await expect(gridTile(inv, /^Light armor/)).toContainText('×2');
  // Pieces of another level or rarity never stack; a single piece has no count and no layered edge.
  await expect(gridTile(inv, /^Sword, level 1 uncommon/)).not.toContainText('×');
  await expect(gridTile(inv, /^Sword, level 5 common/)).not.toContainText('×');
  await expect(gridTile(inv, /^Heavy boots/)).not.toHaveAttribute('data-stack', /.*/);
  // Every gear tile names its level; a potion tile (2.0, as drawn) shows its count only. The old copy numbers are gone.
  for (const tile of await tiles.all()) {
    const potion = /^(Stamina|Health) potion/.test((await tile.getAttribute('aria-label'))!);
    await expect(tile.getByText(/^L\d+$/)).toHaveCount(potion ? 0 : 1);
  }
  await expect(inv.getByText(/^#\d$/)).toHaveCount(0);
  await expect(gridTile(inv, /^Sword, level 5 common/).getByText('L5', { exact: true })).toBeVisible();
  // The card of the stack: its count, one-at-a-time Wear and Discard, and the Sell box with its quantity.
  await boots.click();
  const card = details(inv);
  await expect(card).toContainText('3 owned');
  await expect(card).not.toContainText('Item 1');
  // Salvage several (2026-12-07): one quantity sells or salvages; Wear and Discard still take one piece (Discard says "one", Wear names
  // "one of 3"; 2.0.6 Task 17 dropped the line that said so).
  await expect(card.getByRole('button', { name: 'Discard', exact: true })).toContainText('one');
  await expect(card.getByRole('button', { name: /^Wear .*\(one of 3\)$/ })).toBeVisible();
  await expect(card.getByText('How many', { exact: true })).toBeVisible();
  await expect(card.getByText('of 3', { exact: true })).toBeVisible();
  await expect(quantityField(inv)).toHaveValue('1');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell Light boots · ${bootsValue} gold`);
  await quantityField(inv).fill('2');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell 2 × Light boots · ${bootsValue * 2} gold`);
  const [field, max] = await Promise.all([quantityField(inv).boundingBox(), card.getByRole('button', { name: 'Max', exact: true }).boundingBox()]);
  expect(Math.abs((field!.y + field!.height / 2) - (max!.y + max!.height / 2))).toBeLessThan(8);
  await card.getByRole('button', { name: 'Max', exact: true }).click();
  await expect(quantityField(inv)).toHaveValue('3');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell 3 × Light boots · ${bootsValue * 3} gold`);
  await quantityField(inv).fill('4');
  await expect(sellButton(inv)).toBeDisabled();
  await expect(card.getByText('Enter a quantity from 1 to 3', { exact: true })).toBeVisible();
  await quantityField(inv).fill('3');
  await settled(menu);
  await inv.screenshot({ path: info.outputPath(`stacks-${info.project.name}.png`) });
});

test('stacks work with search and every sort: a stack sorts by its pieces\' shared values and keeps its place', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu), sort = sortSelect(inv, ITEM_SORT);
  // The count line is one live region that stays mounted: the first search count is announced there.
  const count = inv.locator('p[role="status"]').filter({ hasText: 'each item still uses a slot' });
  await count.evaluate(node => node.setAttribute('data-kept', ''));
  await searchField(inv, ITEM_SEARCH).fill('sword');
  await expect(inv.locator('p[role="status"][data-kept]')).toHaveText('4 items match “sword”');
  await expect(inv.getByTestId('inventory-grid').locator('[data-testid^="tile-"]')).toHaveCount(3);
  await expect(matchLine(inv, '4 items match “sword”')).toBeVisible();
  const common1 = 'Sword, level 1 common', uncommon1 = 'Sword, level 1 uncommon', common5 = 'Sword, level 5 common';
  expect(await tileNames(inv)).toEqual([common1, uncommon1, common5]);
  // Level puts the rarest first within a level (Avi, 2026-12-16).
  await sort.selectOption('level');
  expect(await tileNames(inv)).toEqual([uncommon1, common1, common5]);
  await sort.selectOption('damage');
  expect(await tileNames(inv)).toEqual([common5, uncommon1, common1]);
  await sort.selectOption('sell');
  expect(await tileNames(inv)).toEqual([common5, uncommon1, common1]);
  await searchField(inv, ITEM_SEARCH).fill('');
  await sort.selectOption('weight');
  expect((await tileNames(inv))[0]).toBe('Heavy armor, level 5 common');
  // 2.0: 16 tiles with the two potion stacks; a phone's first page holds 15.
  expect(await tileNames(inv)).toHaveLength(info.project.name === 'mobile' ? 15 : 16);
  // "Newest" keeps the bag's order: a stack sits where its first piece does.
  await sort.selectOption('newest');
  expect((await tileNames(inv))[0]).toBe('Iron helmet, level 5 uncommon');
});

test('one tile per worn, queued and listed copy, each with its tag; Sell says why it is unavailable; Wear takes one piece', async ({ page, context }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const flow = await inventoryFlow(context, { gear: true });
  const [free1, free2, free3, listed] = bootsPieces(4);
  listed.reservation = { kind: 'listing', referenceId: randomUUID() };
  flow.state.inventory.push(free1, free2, free3, listed);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await settled(menu);
  await expect(tile(inv, free1)).toContainText('×3');
  await expect(tile(inv, listed)).not.toContainText('×');
  await expect(tile(inv, listed)).toContainText('Listed');
  await expect(tile(inv, listed)).toHaveAccessibleName(/Listed for sale/);
  await expect(tile(inv, flow.pieces.sword)).toContainText('Worn');
  await selectItem(inv, listed);
  await expect(sellButton(inv)).toBeDisabled();
  await expect(details(inv)).toContainText('Listed for sale');
  await selectItem(inv, flow.pieces.sword);
  await expect(sellButton(inv)).toBeDisabled();
  await expect(details(inv)).toContainText('Change gear first to sell, discard or salvage it.');
  // Wear takes one piece of the stack: it leaves with a Next tile; Undo puts it back.
  await selectItem(inv, free1);
  const wearBoots = details(inv).getByRole('button', { name: /^Wear Light boots/ });
  await expect(wearBoots).toHaveAccessibleName('Wear Light boots, level 1 common (one of 3)');
  await wearBoots.click();
  await expect(details(inv).getByRole('status').first()).toHaveText('Light boots will be worn from the next slot. 2 left in the stack.');
  await expect(tile(inv, free1)).toContainText('Next');
  await expect(tile(inv, free1)).not.toContainText('×');
  await expect(tile(inv, free2)).toContainText('×2');
  await expect(tile(inv, free1)).toHaveAttribute('aria-pressed', 'true');
  await expect(details(inv)).toContainText('Kept for your next gear change');
  await expect(sellButton(inv)).toBeDisabled();
  expect(flow.commands.at(-1)).toMatchObject({ kind: 'queue-build', equipment: { feet: free1.id } });
  await details(inv).getByRole('button', { name: /^Undo wearing / }).click();
  await expect(tile(inv, free1)).toContainText('×3');
  await expect(tile(inv, free1)).toHaveAttribute('aria-pressed', 'true');
  await expect(details(inv)).toContainText('3 owned');
  await expect(details(inv).getByRole('status')).toHaveText('Swap undone. Light boots is back in the stack.');
  await expect(sellButton(inv)).toBeEnabled();
});

test('sells several pieces one at a time, shows the progress and the result, and the stack and gold follow each sale', async ({ page, context }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  flow.state.wallets = { money: 100, renown: 0 };
  let sells = 0;
  let release!: () => void;
  const second = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'sell-item') return route.fallback();
    if (++sells === 2) await second;
    return route.fallback();
  });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await settled(menu);
  await expect(tile(inv, boots[0])).toContainText('×3');
  await quantityField(inv).fill('2');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell 2 × Light boots · ${bootsValue * 2} gold`);
  await sellButton(inv).click();
  // The first sale is done: the stack and the gold show it while the second is on its way.
  await expect(sellButton(inv)).toHaveAccessibleName('Selling Light boots…');
  await expect(sellButton(inv)).toHaveAttribute('aria-disabled', 'true');
  await expect(details(inv).getByText('Selling Light boots: 1 of 2 sold', { exact: true })).toBeVisible();
  await expect(details(inv).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '1');
  await expect(tile(inv, boots[0])).toContainText('×2');
  await expect(inv.getByText(`Available gold: ${100 + bootsValue}`, { exact: true })).toBeVisible();
  await settled(menu);
  await inv.screenshot({ path: info.outputPath(`stacks-progress-${info.project.name}.png`) });
  release();
  await expect(details(inv).getByRole('status').filter({ hasText: `Sold 2 × Light boots for ${bootsValue * 2} gold.` })).toBeVisible();
  expect(flow.commands.map(command => command.kind)).toEqual(['sell-item', 'sell-item']);
  // One sale per piece, taken from the end of the stack so the stack keeps its first piece and its card.
  expect(flow.commands).toMatchObject([{ itemId: boots[2].id, quantity: 1 }, { itemId: boots[1].id, quantity: 1 }]);
  expect(new Set(flow.commands.map(command => command.operationId)).size).toBe(2);
  await expect(tile(inv, boots[0])).not.toContainText('×');
  await expect(tile(inv, boots[0])).toHaveAttribute('aria-pressed', 'true');
  await expect(details(inv)).toContainText('1 owned');
  await expect(inv.getByText(`Available gold: ${100 + bootsValue * 2}`, { exact: true })).toBeVisible();
  await expect(details(inv).getByRole('progressbar')).toHaveCount(0);
  // A single piece sells with the plain button, and the last one leaves the grid.
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell Light boots · ${bootsValue} gold`);
  await expect(quantityField(inv)).toHaveCount(0);
  await sellButton(inv).click();
  await expect(details(inv).getByRole('status').filter({ hasText: `Sold for ${bootsValue} gold. You can buy it back in Shops until the next game day.` })).toBeVisible();
  await expect(tile(inv, boots[0])).toHaveCount(0);
});

test('stops at the first refused sale, reports the partial result as an alert and resets the quantity', async ({ page, context }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  flow.refuseSale(2, 'conflict');
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await settled(menu);
  await quantityField(inv).fill('3');
  await sellButton(inv).click();
  const alert = details(inv).getByRole('alert');
  await expect(alert).toHaveText(`Sold 1 of 3 Light boots for ${bootsValue} gold. Sale 2 was refused: your inventory changed. Review the updated items and sell the rest again.`);
  // It stopped there: no third command, and the stack shows what is left, with the quantity back to 1.
  expect(flow.commands).toHaveLength(2);
  await expect(tile(inv, boots[0])).toContainText('×2');
  await expect(quantityField(inv)).toHaveValue('1');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell Light boots · ${bootsValue} gold`);
  await expect(sellButton(inv)).toBeEnabled();
  await settled(menu);
  await inv.screenshot({ path: info.outputPath(`stacks-partial-${info.project.name}.png`) });
});

test('never sells a piece that became listed while the sale was running', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await quantityField(inv).fill('3');
  // The second piece to sell is listed on the Marketplace while the first sale is on its way.
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'sell-item') return route.fallback();
    boots[1].reservation = { kind: 'listing', referenceId: randomUUID() };
    return route.fallback();
  });
  await sellButton(inv).click();
  await expect(details(inv).getByRole('alert')).toContainText(`Sold 1 of 3 Light boots for ${bootsValue} gold. Sale 2 was refused: your inventory changed.`);
  expect(flow.commands).toHaveLength(1);
});

test('a single piece keeps the plain Sell button and the existing refusal and retry behaviour', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  flow.reject('processing');
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  const axe = flow.state.inventory[0], value = CATALOG_V1.items['axe:1:common'].npcSellValue;
  await selectItem(inv, axe);
  await expect(quantityField(inv)).toHaveCount(0);
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell Axe · ${value} gold`);
  await sellButton(inv).click();
  await expect(details(inv).getByRole('alert')).toContainText('processing');
  await details(inv).getByRole('button', { name: 'Retry request' }).click();
  await expect(details(inv).getByRole('alert')).toContainText('processing');
  flow.reject('');
  await details(inv).getByRole('button', { name: 'Retry request' }).click();
  await expect(details(inv).getByRole('status').filter({ hasText: `Sold for ${value} gold. You can buy it back in Shops until the next game day.` })).toBeVisible();
  expect(new Set(flow.commands.map(command => command.operationId)).size).toBe(1);
});

test('keeps the keyboard on Sell through a multi-sale and gives the focus to its result', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  let sells = 0;
  let release!: () => void;
  const second = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'sell-item') return route.fallback();
    if (++sells === 2) await second;
    return route.fallback();
  });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await settled(menu);
  await openCard(inv);
  const max = details(inv).getByRole('button', { name: 'Max', exact: true });
  await max.focus();
  await page.keyboard.press('Enter');
  await expect(quantityField(inv)).toHaveValue('3');
  await page.keyboard.press('Tab');
  await expect(sellButton(inv)).toBeFocused();
  await page.keyboard.press('Enter');
  // The first sale is done and the stack has shrunk below the quantity asked for: Sell stays the focused, aria-disabled button.
  await expect(details(inv).getByRole('status').filter({ hasText: 'Selling Light boots: 1 of 3 sold' })).toBeVisible();
  await expect(tile(inv, boots[0])).toContainText('×2');
  await expect(sellButton(inv)).toBeFocused();
  await expect(sellButton(inv)).toHaveAttribute('aria-disabled', 'true');
  await expect(sellButton(inv)).not.toHaveAttribute('disabled');
  await expect(sellButton(inv)).toHaveAccessibleName('Selling Light boots…');
  await expect(details(inv).getByText('Enter a quantity', { exact: false })).toHaveCount(0);
  // The shared quantity (3) no longer fits the stack (2): Salvage names no count while the sale runs.
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvage Light boots');
  await expect(salvageBoxButton(inv)).toHaveAttribute('aria-disabled', 'true');
  release();
  const result = details(inv).getByRole('status').filter({ hasText: `Sold 3 × Light boots for ${bootsValue * 3} gold.` });
  await expect(result).toBeVisible();
  await expect(result).toBeFocused();
  expect(await focusDrops(page)).toEqual([]);
  expect(flow.commands).toHaveLength(3);
});

test('discards one piece of a stack, and the card and the sold or worn piece are the tile\'s own', async ({ page, context }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const flow = await inventoryFlow(context);
  flow.state.progression.level = 5;
  const boots = bootsPieces(3);
  const [commonA, commonB] = ['sword:1:common', 'sword:1:common'].map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
  const high = { ...itemFixture(CATALOG_V1.items['sword:5:common']), id: randomUUID() };
  flow.state.inventory = [...boots, commonA, high, commonB];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await settled(menu);
  await openCard(inv);
  await details(inv).getByRole('button', { name: 'Discard', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Confirm discard' });
  await expect(dialog).toContainText('Discard 1 × Light boots?');
  await dialog.getByRole('button', { name: 'Confirm discard' }).click();
  expect(flow.commands).toMatchObject([{ kind: 'discard-item', itemId: boots[2].id, quantity: 1 }]);
  await expect(tile(inv, boots[0])).toContainText('×2');
  // The level 5 sword's card and its Sell act on that sword, not on a level 1 sword of the same name.
  await selectItem(inv, high);
  await expect(details(inv)).toContainText('Level 5 · common');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell Sword · ${CATALOG_V1.items['sword:5:common'].npcSellValue} gold`);
  await sellButton(inv).click();
  await expect(details(inv).getByRole('status').filter({ hasText: `Sold for ${CATALOG_V1.items['sword:5:common'].npcSellValue} gold.` })).toBeVisible();
  expect(flow.commands.at(-1)).toMatchObject({ kind: 'sell-item', itemId: high.id, quantity: 1 });
  expect(flow.state.wallets.money).toBe(300 + CATALOG_V1.items['sword:5:common'].npcSellValue!);
  // Wear on the stack of two level 1 swords wears the piece the card shows (its first).
  await selectItem(inv, commonA);
  await details(inv).getByRole('button', { name: /^Wear Sword/ }).click();
  await expect(details(inv).getByRole('status')).toHaveText('Sword will be worn from the next slot. 1 left in the stack.');
  expect(flow.commands.at(-1)).toMatchObject({ kind: 'queue-build', equipment: { weapon: commonA.id } });
});

test('a transient refusal in the middle of a run stops it, and Sell again replays that piece with the same operation id', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  flow.refuseSale(2, 'processing');
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await quantityField(inv).fill('3');
  await sellButton(inv).click();
  await expect(details(inv).getByRole('alert')).toHaveText(`Sold 1 of 3 Light boots for ${bootsValue} gold. Sale 2 was refused: the world is processing previous results. Review the updated items and sell the rest again.`);
  flow.refuseSale(0, '');
  await expect(sellButton(inv)).toBeEnabled();
  await sellButton(inv).click();
  await expect(details(inv).getByRole('status').filter({ hasText: `Sold for ${bootsValue} gold. You can buy it back in Shops until the next game day.` })).toBeVisible();
  expect(flow.commands.map(command => command.kind)).toEqual(['sell-item', 'sell-item', 'sell-item']);
  expect(flow.commands[2].operationId).toBe(flow.commands[1].operationId);
  expect(flow.commands[2]).toMatchObject({ itemId: boots[1].id });
  expect(flow.state.wallets.money).toBe(300 + bootsValue * 2);
  await expect(tile(inv, boots[0])).not.toContainText('×');
});

test('a sale whose answer is lost is reported as unknown, not refused, and the bag is read again', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  flow.loseNext();
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await quantityField(inv).fill('3');
  await sellButton(inv).click();
  await expect(details(inv).getByRole('alert')).toHaveText('The result of sale 1 is unknown; check your gold. Review the updated items and sell the rest again.');
  expect(flow.commands).toHaveLength(1);
  expect(flow.state.inventory).toHaveLength(2);
  await expect(tile(inv, boots[0])).toContainText('×2');
});

// ---- Salvage several pieces of a stack (Avi, 2026-12-07: "for item salvage, add an option to do for multiply, like selling") ------

/** The stack's Salvage button in its Sell or salvage box ("Salvage 2 × Light boots · 2 salvage", "Salvaging Light boots…"), not a single piece's "Salvage for 1". */
const salvageBoxButton = (inv: Locator) => details(inv).getByRole('button', { name: /^Salvag(e|ing) (\d+ × )?Light boots/ });
/** Holds the `at`-th salvage-item this page sends until the returned function is called. */
async function holdSalvage(context: BrowserContext, at: number) {
  let salvages = 0, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'salvage-item') return route.fallback();
    if (++salvages === at) await held;
    return route.fallback();
  });
  return () => release();
}

test('salvages several pieces of a stack after one confirmation, one at a time, with the progress and the result (salvage several)', async ({ page, context }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  // Light boots of another level are a tile of their own: never salvaged with the stack.
  const other = { ...itemFixture(CATALOG_V1.items['light-boots:5:common']), id: randomUUID() };
  flow.state.inventory = [...boots, other];
  const release = await holdSalvage(context, 2);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await settled(menu);
  await expect(details(inv).getByRole('button', { name: 'Discard', exact: true })).toContainText('one');
  await expect(details(inv).getByRole('button', { name: 'Salvage for 1', exact: true })).toHaveCount(0);
  await expect(quantityField(inv)).toHaveValue('1');
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvage Light boots · 1 salvage');
  await details(inv).getByRole('button', { name: 'Max', exact: true }).click();
  await expect(quantityField(inv)).toHaveValue('3');
  // One quantity for both actions (Avi, 2026-12-07): each button names its own total.
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvage 3 × Light boots · 3 salvage');
  await expect(sellButton(inv)).toHaveAccessibleName(`Sell 3 × Light boots · ${bootsValue * 3} gold`);
  await expect(details(inv).getByText('How many', { exact: true })).toBeVisible();
  await quantityField(inv).fill('4');
  await expect(salvageBoxButton(inv)).toBeDisabled();
  await expect(sellButton(inv)).toBeDisabled();
  await expect(details(inv).getByText('Enter a quantity from 1 to 3', { exact: true })).toBeVisible();
  await quantityField(inv).fill('2');
  await salvageBoxButton(inv).click();
  // One confirmation for the run, in the words of one piece's.
  const dialog = page.getByRole('dialog', { name: 'Salvage 2 × Light boots?', exact: true });
  await expect(dialog).toContainText('You get 2 salvage (level 1, 1 each). They are gone for good: salvage cannot be undone or bought back.');
  await expect(dialog.getByRole('button', { name: 'Keep items', exact: true })).toBeVisible();
  expect(flow.commands).toEqual([]);
  await dialog.getByRole('button', { name: 'Salvage for 2', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  // The first piece is salvaged: the stack shows it while the second is on its way.
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvaging Light boots…');
  await expect(salvageBoxButton(inv)).toHaveAttribute('aria-disabled', 'true');
  await expect(details(inv).getByText('Salvaging Light boots: 1 of 2 salvaged', { exact: true })).toBeVisible();
  await expect(details(inv).getByRole('progressbar', { name: 'Pieces salvaged', exact: true })).toHaveAttribute('aria-valuenow', '1');
  await expect(tile(inv, boots[0])).toContainText('×2');
  await settled(menu);
  await inv.screenshot({ path: info.outputPath(`salvage-progress-${info.project.name}.png`) });
  release();
  await expect(details(inv).getByRole('status').filter({ hasText: 'Salvaged 2 × Light boots: +2 salvage. You have 2 salvage.' })).toBeVisible();
  // One salvage per piece, from the end of the stack, so the stack keeps its first piece and its card.
  expect(flow.commands).toMatchObject([{ kind: 'salvage-item', itemId: boots[2].id }, { kind: 'salvage-item', itemId: boots[1].id }]);
  expect(new Set(flow.commands.map(command => command.operationId)).size).toBe(2);
  expect(flow.state.inventory.some(item => item.id === other.id)).toBe(true);
  await expect(tile(inv, boots[0])).not.toContainText('×');
  await expect(tile(inv, boots[0])).toHaveAttribute('aria-pressed', 'true');
  await expect(details(inv)).toContainText('1 owned');
  await expect(details(inv).getByRole('progressbar')).toHaveCount(0);
  // One piece left: the card's own Salvage button again, and no box.
  await expect(quantityField(inv)).toHaveCount(0);
  await expect(details(inv).getByRole('button', { name: 'Salvage for 1', exact: true })).toBeVisible();
  await settled(menu);
  await inv.screenshot({ path: info.outputPath(`salvage-done-${info.project.name}.png`) });
});

test('a refused piece stops a salvage run with the partial result as an alert, and Salvage again replays that piece with the same operation id (salvage several)', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  flow.refuseSale(2, 'processing');
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await quantityField(inv).fill('3');
  await salvageBoxButton(inv).click();
  await page.getByRole('dialog', { name: 'Salvage 3 × Light boots?', exact: true }).getByRole('button', { name: 'Salvage for 3', exact: true }).click();
  await expect(details(inv).getByRole('alert')).toHaveText('Salvaged 1 of 3 Light boots: +1 salvage. Salvaging piece 2 was refused: the world is processing previous results. Review the updated items and salvage the rest again.');
  // It stopped there: no third command, and the stack shows what is left, with the quantity back to 1.
  expect(flow.commands).toHaveLength(2);
  await expect(tile(inv, boots[0])).toContainText('×2');
  await expect(quantityField(inv)).toHaveValue('1');
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvage Light boots · 1 salvage');
  flow.refuseSale(0, '');
  await expect(salvageBoxButton(inv)).toBeEnabled();
  await salvageBoxButton(inv).click();
  const dialog = page.getByRole('dialog', { name: 'Salvage the Light boots?', exact: true });
  await expect(dialog).toContainText('You get 1 salvage (level 1). The Light boots is gone for good: salvage cannot be undone or bought back.');
  await dialog.getByRole('button', { name: 'Salvage for 1', exact: true }).click();
  await expect(details(inv).getByRole('status').filter({ hasText: 'Salvaged the Light boots: +1 salvage. You have 2 salvage.' })).toBeVisible();
  expect(flow.commands.map(command => command.kind)).toEqual(['salvage-item', 'salvage-item', 'salvage-item']);
  expect(flow.commands[2].operationId).toBe(flow.commands[1].operationId);
  expect(flow.commands[2]).toMatchObject({ itemId: boots[1].id });
  await expect(tile(inv, boots[0])).not.toContainText('×');
});

test('a salvage whose answer is lost is reported as unknown, not refused, and the bag is read again (salvage several)', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  flow.loseNext();
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await quantityField(inv).fill('3');
  await salvageBoxButton(inv).click();
  await page.getByRole('dialog', { name: 'Salvage 3 × Light boots?', exact: true }).getByRole('button', { name: 'Salvage for 3', exact: true }).click();
  await expect(details(inv).getByRole('alert')).toHaveText('The result of salvaging piece 1 is unknown; check your salvage. Review the updated items and salvage the rest again.');
  expect(flow.commands).toHaveLength(1);
  expect(flow.state.inventory.filter(item => item.catalogId === BOOTS)).toHaveLength(2);
  await expect(tile(inv, boots[0])).toContainText('×2');
});

test('keeps the keyboard on Salvage through a salvage run and gives the focus to its result (salvage several)', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  const release = await holdSalvage(context, 2);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await settled(menu);
  await openCard(inv);
  await details(inv).getByRole('button', { name: 'Max', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(quantityField(inv)).toHaveValue('3');
  await page.keyboard.press('Tab');
  await expect(sellButton(inv)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(salvageBoxButton(inv)).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Salvage 3 × Light boots?', exact: true });
  await dialog.getByRole('button', { name: 'Salvage for 3', exact: true }).focus();
  await page.keyboard.press('Enter');
  // The first piece is salvaged and the stack has shrunk below the quantity asked for: Salvage stays the focused, aria-disabled button.
  await expect(details(inv).getByRole('status').filter({ hasText: 'Salvaging Light boots: 1 of 3 salvaged' })).toBeVisible();
  await expect(tile(inv, boots[0])).toContainText('×2');
  await expect(salvageBoxButton(inv)).toBeFocused();
  await expect(salvageBoxButton(inv)).toHaveAttribute('aria-disabled', 'true');
  await expect(salvageBoxButton(inv)).not.toHaveAttribute('disabled');
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvaging Light boots…');
  await expect(details(inv).getByText('Enter a quantity', { exact: false })).toHaveCount(0);
  // The shared quantity (3) no longer fits the stack (2): Sell names no count while the salvage runs.
  await expect(sellButton(inv)).toHaveAccessibleName('Sell Light boots');
  await expect(sellButton(inv)).toHaveAttribute('aria-disabled', 'true');
  release();
  const result = details(inv).getByRole('status').filter({ hasText: 'Salvaged 3 × Light boots: +3 salvage. You have 3 salvage.' });
  await expect(result).toBeVisible();
  await expect(result).toBeFocused();
  expect(await focusDrops(page)).toEqual([]);
  expect(flow.commands).toHaveLength(3);
});

test('explains a stale salvage confirmation after an inventory refresh and recovers keyboard focus (salvage several)', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const boots = bootsPieces(3);
  flow.state.inventory = [...boots];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await quantityField(inv).fill('3');
  await salvageBoxButton(inv).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Salvage 3 × Light boots?', exact: true });
  await expect(dialog.getByRole('button', { name: 'Keep items', exact: true })).toBeFocused();
  // A background update takes one piece away: three can no longer be salvaged.
  flow.state.inventory = flow.state.inventory.filter(item => item.id !== boots[2].id);
  await publishInventoryRefresh(page, flow);
  await expect(tile(menu, boots[0])).toContainText('×2');
  await expect(dialog).toBeHidden();
  const notice = menu.getByRole('alert').filter({ hasText: 'Your inventory changed. Review the updated inventory before salvaging.' });
  await expect(notice).toBeFocused();
  expect(flow.commands).toEqual([]);
  expect(await focusDrops(page)).toEqual([]);
});

test('the preview says actions are unavailable when a stack is salvaged, and sends nothing (salvage several)', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu);
  const boots = gridTile(inv, /^Light boots, level 1 common/);
  await boots.click();
  await quantityField(inv).fill('2');
  await expect(salvageBoxButton(inv)).toHaveAccessibleName('Salvage 2 × Light boots · 2 salvage');
  await salvageBoxButton(inv).click();
  await expect(menu.getByRole('status').filter({ hasText: 'Actions are unavailable in this preview.' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Salvage/ })).toHaveCount(0);
  await expect(boots).toContainText('×3');
});

test('describes Sell by the listing for a listed piece above the player\'s level', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const listed = { ...itemFixture(CATALOG_V1.items['sword:5:common']), id: randomUUID(), reservation: { kind: 'listing' as const, referenceId: randomUUID() } };
  flow.state.inventory = [listed];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  await openCard(inv);
  await expect(sellButton(inv)).toBeDisabled();
  await expect(sellButton(inv)).toHaveAccessibleDescription('Listed for sale');
  await expect(details(inv).getByRole('button', { name: /^Wear / })).toHaveAccessibleDescription('Needs level 5');
});

// ---- Review leftovers (Patch 1.9, Task 21: planned as 1.9.1, folded into 1.9) -----------------------------------------------

/** Where `target` is in the menu body's visible part (clipped to the window): its top in view, wholly in view, its top at the view's top. */
const placeIn = async (body: Locator, target: Locator) => target.evaluate((el, scroller) => {
  const box = el.getBoundingClientRect(), view = (scroller as HTMLElement).getBoundingClientRect();
  const top = Math.max(view.top, 0), bottom = Math.min(view.bottom, innerHeight);
  return { topIn: box.top >= top - 1 && box.top < bottom - 1, whole: box.top >= top - 1 && box.bottom <= bottom + 1, atTop: Math.abs(box.top - top) <= 2 };
}, await body.elementHandle());
/** Scrolls the menu body so `target`'s top is the body's visible top (as far as the body scrolls). */
const toTop = async (body: Locator, target: Locator) => target.evaluate((el, scroller) => {
  const box = scroller as HTMLElement;
  box.scrollTop += el.getBoundingClientRect().top - Math.max(box.getBoundingClientRect().top, 0);
}, await body.elementHandle());
/** The first of `cells` whose box lies wholly inside the window and the menu body's visible part. */
async function visibleCell(body: Locator, cells: Locator) {
  const view = (await body.boundingBox())!, height = await body.evaluate(() => innerHeight);
  for (const cell of await cells.all()) {
    const box = await cell.boundingBox();
    if (box && box.y >= Math.max(view.y, 0) && box.y + box.height <= Math.min(view.y + view.height, height)) return cell;
  }
  throw new Error('no cell in view');
}

test('on a phone a tapped tile or shop cell opens its card in view; a pointer leaves the menu where it is (Task 21 item 1)', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile';
  const menu = await demoBag(page);
  await settled(menu);
  const body = menu.getByTestId('menu-body'), inv = inventoryRegion(menu), shops = shopsRegion(menu);
  const invGrid = inv.getByTestId('inventory-grid'), shopGrid = shops.getByRole('group', { name: 'Shop items', exact: true });
  for (const [name, grid, cells, card] of [
    ['inventory', invGrid, invGrid.locator('[data-testid^="tile-"]'), details(inv)],
    ['shops', shopGrid, shopGrid.locator('[data-shop-cell]'), offerDetails(shops)],
  ] as const) {
    // Task 33: each grid in its own section.
    await openSection(menu, name === 'inventory' ? 'Inventory' : 'Shops');
    // Task 33 fix round 1: a phone shows no card until a cell is tapped, then opens it over the grid, from the grid's top (or the menu's
    // visible top) to the menu's visible bottom: wholly in view wherever the menu is scrolled, and the menu does not move (it was scrolled
    // into view before). Here the menu is scrolled to its end. A pointer window shows the card beside the grid, from the grid's top row up:
    // the grid goes to the menu's top.
    if (mobile) {
      // 2.0.4 part 3 (Decision 2): the sheet's 6 px gutters and frame make the body 16 px narrower, and the text under the bag grid wraps
      // taller (444 px, was 383), so at the body's end no tile is wholly in view: it then scrolls back only until its last row is.
      await cells.last().evaluate((el, scroller) => {
        const box = scroller as HTMLElement;
        box.scrollTop = box.scrollHeight;
        const below = box.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;
        if (el.getBoundingClientRect().top < box.getBoundingClientRect().top && below > 0) box.scrollTop -= below;
      }, await body.elementHandle());
      await expect(card).toBeHidden();
    } else {
      await toTop(body, grid);
      const before = await placeIn(body, card);
      if (name === 'inventory') expect(before.whole, `${name}: the card starts partly out of view`).toBe(false);
      if (name === 'inventory') expect(before.topIn, 'its top out of view').toBe(false);
    }
    const scrolled = await body.evaluate(el => el.scrollTop);
    const cell = await visibleCell(body, cells);
    if (mobile) await cell.tap(); else await cell.click();
    await expect(cell).toHaveAttribute('aria-pressed', 'true');
    if (mobile) await expect.poll(async () => { const now = await placeIn(body, card); return now.topIn && now.whole; }, `${name}: the tapped card is in view`).toBe(true);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    expect(await body.evaluate(el => el.scrollTop), `${name}: a tap or a click scrolls nothing`).toBe(scrolled);
    // The page itself never scrolls.
    expect(await page.evaluate(() => [scrollX, scrollY])).toEqual([0, 0]);
  }
});

test('a definite refusal whose owner refresh fails leaves a working Retry: the same operation again, then the refusal once the bag loads (Task 21 item 2)', async ({ page, context }) => {
  // HANDOFF (pre-existing): a definitive refusal followed by a failed owner refresh.
  const flow = await inventoryFlow(context);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  const inv = inventoryRegion(menu);
  const axe = flow.state.inventory[0];
  await selectItem(inv, axe);
  flow.reject('conflict');
  flow.failOwnerReads(true);
  await sellButton(inv).click();
  const alert = details(inv).getByRole('alert'), retry = details(inv).getByRole('button', { name: 'Retry request' });
  await expect(alert).toBeVisible();
  // The refusal is said, then (once the owner read has given up, after its own retries) that the bag could not be read again: not
  // "could not be confirmed", since the server did answer. Observed before the fix: that sentence, and a Retry that sent nothing.
  await expect.soft(alert).toContainText('Your inventory changed');
  await expect.soft(alert).toContainText('could not be loaded', { timeout: 20_000 });
  // It says what Retry does: the same trade again, then the items reloaded (fix round 1).
  await expect.soft(alert).toContainText('Retry sends it again and reloads your items.');
  await expect(retry).toBeVisible({ timeout: 20_000 });
  flow.failOwnerReads(false);
  await retry.click();
  await expect.poll(() => flow.commands.length, 'Retry sends the command again').toBe(2);
  expect(flow.commands[1]).toEqual(flow.commands[0]);
  // The server refuses it again and the bag now loads: the refusal stands, with nothing more to retry.
  await expect(alert).toHaveText('Your inventory changed or this cosmetic is already owned. Review the refreshed state.');
  await expect(retry).toHaveCount(0);
});

test('clearing a search with no match brings back the chosen piece in the Inventory, as it does in the Shops (Task 21 item 3)', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  const menu = await demoBag(page);
  const inv = inventoryRegion(menu), field = searchField(inv, ITEM_SEARCH);
  const chosen = (await tileIds(inv))[3];
  await inv.getByTestId(`tile-${chosen}`).click();
  await expect(inv.getByTestId(`tile-${chosen}`)).toHaveAttribute('aria-pressed', 'true');
  for (const clear of ['button', 'escape'] as const) {
    await closeCard(inv); // the card may lie over the search (2.0.6 Task 17)
    await field.fill('dagger');
    await expect(inv.getByText('No items match “dagger”')).toBeVisible();
    if (clear === 'button') await inv.getByRole('button', { name: 'Clear search', exact: true }).last().click();
    else await field.press('Escape');
    await expect(field).toHaveValue('');
    await expect(inv.getByTestId(`tile-${chosen}`), `cleared by ${clear}`).toHaveAttribute('aria-pressed', 'true');
    // (On a phone the card closed with the empty grid; a tap on the chosen tile opens it again.)
    await openCard(inv);
    await expect(inv.getByTestId(`item-${chosen}`)).toBeVisible();
  }
  // The Shops already do so.
  await openSection(menu, 'Shops');
  const shops = shopsRegion(menu), shopField = searchField(shops);
  await offerCell(shops, 'axe:1:common').click();
  await closeCard(shops); // the card may lie over the search (2.0.6 Task 17)
  await shopField.fill('dagger');
  await expect(shops.getByText('No items match “dagger”')).toBeVisible();
  await shops.getByRole('button', { name: 'Clear search', exact: true }).last().click();
  await expect(offerCell(shops, 'axe:1:common')).toHaveAttribute('aria-pressed', 'true');
});

// ---- 2.0.4 part 3 Task 11: sell or salvage many items at once, and the item card's More ------------------------------------------------
// Avi, 19 Dec: "add multi select in items for salvage or sell". Select (beside Sort) turns the tiles into checkboxes; a bar fixed to the
// section's bottom totals the picks; one confirm sends one `sell-item` or `salvage-item` per piece, in a row, as a stack's sale does.

const selectToggle = (inv: Locator) => inv.getByRole('button', { name: 'Select', exact: true });
const pickBox = (inv: Locator, name: string) => inv.getByTestId('inventory-grid').getByRole('checkbox', { name: `Select ${name}`, exact: true });
const pickBar = (inv: Locator) => inv.getByRole('group', { name: 'Picked items', exact: true });
const freshPieces = (...ids: string[]) => ids.map(id => ({ ...itemFixture(CATALOG_V1.items[id]), id: randomUUID() }));
const sellValue = (...pieces: ItemInstance[]) => pieces.reduce((gold, piece) => gold + CATALOG_V1.items[piece.catalogId].npcSellValue!, 0);
const salvageValue = (...pieces: ItemInstance[]) => pieces.reduce((total, piece) => total + salvageYield(piece)!, 0);
/** Holds the `at`-th command of `kind` until the returned release is called. */
async function holdCommand(context: BrowserContext, kind: 'sell-item' | 'salvage-item', at: number) {
  let count = 0, release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await context.route('http://127.0.0.1:54321/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== kind) return route.fallback();
    if (++count === at) await held;
    return route.fallback();
  });
  return release;
}

test('select_many_and_sell: tick three pieces, the bar totals them, one confirm sells each in a row, the outcome, the picks cleared', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  const [axe, spear, helmet, armor] = freshPieces('axe:1:common', 'spear:1:common', 'iron-helmet:1:common', 'light-armor:1:uncommon');
  flow.state.inventory = [axe, spear, helmet, armor];
  const gold = sellValue(axe, spear, helmet), release = await holdCommand(context, 'sell-item', 2);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
  await expect(selectToggle(inv)).toHaveText('Select');
  for (const name of ['Axe', 'Spear', 'Iron helmet']) {
    const box = pickBox(inv, `${name}, level 1 common`);
    await box.click();
    await expect(box).toHaveAttribute('aria-checked', 'true');
  }
  await expect(pickBox(inv, 'Light armor, level 1 uncommon')).toHaveAttribute('aria-checked', 'false');
  // A tile in Select mode picks; it does not open its card (the first piece's card stays; a phone's stays closed).
  if (info.project.name === 'mobile') await expect(inv.locator('[data-card="open"]')).toHaveCount(0);
  else await expect(card(inv, spear)).toHaveCount(0);
  const bar = pickBar(inv);
  await expect(bar.getByRole('status')).toHaveText('3 picked');
  const sell = bar.getByRole('button', { name: `Sell · ${gold} gold`, exact: true });
  await expect(sell).toHaveClass(/\bprimary-button\b/);
  await expect(bar.getByRole('button', { name: `Salvage · ${salvageValue(axe, spear, helmet)} salvage`, exact: true })).toBeEnabled();
  if (info.project.name === 'desktop') await captureTaskShot(menu, 'select-bar-desktop.png');
  await sell.click();
  const dialog = page.getByRole('dialog', { name: `Sell 3 items for ${gold} gold?`, exact: true });
  await expect(dialog.getByRole('listitem')).toHaveText(['Axe, level 1 common', 'Spear, level 1 common', 'Iron helmet, level 1 common']);
  await expect(dialog.getByRole('button', { name: 'Keep items', exact: true })).toBeFocused();
  expect(flow.commands).toEqual([]);
  await dialog.getByRole('button', { name: 'Sell 3 items', exact: true }).click();
  await expect(dialog).toBeHidden();
  // The run: one sale after the other, the progress in the bar, the bar's buttons held.
  await expect(bar.getByRole('status').filter({ hasText: 'Selling 1 of 3…' })).toBeVisible();
  await expect(bar.getByRole('button', { name: /^Sell · / })).toHaveAttribute('aria-disabled', 'true');
  release();
  const outcome = inv.getByRole('status').filter({ hasText: `Sold 3 items for ${gold} gold. You can buy them back in Shops until the next game day.` });
  await expect(outcome).toBeVisible();
  await expect(inv.getByRole('button', { name: 'Open Buy back', exact: true })).toBeVisible();
  expect(flow.commands).toEqual([axe, spear, helmet].map(piece => ({ kind: 'sell-item', itemId: piece.id, quantity: 1, operationId: expect.any(String) })));
  expect(new Set(flow.commands.map(command => command.operationId)).size).toBe(3);
  // Select mode has ended and the picks are cleared: the tiles are tiles again, no bar; the focus went to Select, which stays.
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'false');
  await expect(pickBar(inv)).toHaveCount(0);
  await expect(inv.getByTestId('inventory-grid').getByRole('checkbox')).toHaveCount(0);
  await expect(tile(inv, armor)).toHaveAttribute('aria-pressed', /true|false/);
  await expect(selectToggle(inv)).toBeFocused();
  expect(flow.state.inventory.map(piece => piece.id)).toEqual([armor.id]);
});

test('select_many_and_salvage: a stack tile picks all its pieces; one confirm salvages each in a row and adds up the salvage', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context);
  const [axe, spear] = freshPieces('axe:1:common', 'spear:1:common'), boots = bootsPieces(2);
  flow.state.inventory = [axe, spear, ...boots];
  const total = salvageValue(axe, spear, ...boots);
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  await pickBox(inv, 'Axe, level 1 common').click();
  await pickBox(inv, 'Spear, level 1 common').click();
  const stack = pickBox(inv, 'Light boots, level 1 common, 2 pieces');
  await stack.click();
  await expect(stack).toHaveAttribute('aria-checked', 'true');
  await expect(stack).toContainText('2 picked');
  const bar = pickBar(inv);
  await expect(bar.getByRole('status')).toHaveText('4 picked');
  await bar.getByRole('button', { name: `Salvage · ${total} salvage`, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: `Salvage 4 items for ${total} salvage?`, exact: true });
  await expect(dialog.getByRole('listitem')).toHaveText(['Axe, level 1 common', 'Spear, level 1 common', '2 × Light boots, level 1 common']);
  await expect(dialog).toContainText('Salvage cannot be undone or bought back.');
  if (info.project.name === 'mobile') await captureTaskShot(page, 'select-confirm-phone-360.png');
  expect(flow.commands).toEqual([]);
  await dialog.getByRole('button', { name: 'Salvage 4 items', exact: true }).click();
  await expect(inv.getByRole('status').filter({ hasText: `Salvaged 4 items: +${total} salvage. You have ${total} salvage.` })).toBeVisible();
  // A stack goes from its end, as its own salvage takes it: its first piece (the tile's pick) last.
  expect(flow.commands).toEqual([axe, spear, boots[1], boots[0]].map(piece => ({ kind: 'salvage-item', itemId: piece.id, operationId: expect.any(String) })));
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'false');
  await expect(pickBar(inv)).toHaveCount(0);
});

test('select_refuses_reserved: a worn, a listed piece and salvage are aria-disabled with their reason, and Space or a click picks nothing', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const listed = { ...freshPieces('axe:1:common')[0], reservation: { kind: 'listing' as const, referenceId: randomUUID() } };
  const salvage: ItemInstance = { id: randomUUID(), ownerId: flow.state.gladiatorId, catalogId: CATALOG_V1.salvage.id, catalogVersion: CATALOG_V1.version,
    tier: 1, rarity: 'common', stats: structuredClone(CATALOG_V1.salvage.stats), quantity: 5, origin: 'expedition', binding: 'tradable', reservation: null };
  flow.state.inventory.push(listed, salvage);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  const worn = pickBox(inv, 'Sword, level 1 common');
  for (const [box, reason] of [[worn, 'Worn: change gear first'], [pickBox(inv, 'Axe, level 1 common'), 'Listed for sale'],
    [pickBox(inv, 'Salvage, level 1 common'), 'Salvage is sold from its card']] as const) {
    await expect(box).toHaveAttribute('aria-disabled', 'true');
    await expect(box).toHaveAccessibleDescription(reason);
    await expect(box).toHaveAttribute('title', reason);
  }
  await worn.focus();
  await page.keyboard.press('Space');
  await expect(worn).toHaveAttribute('aria-checked', 'false');
  // A click on it (forced: Playwright waits for an aria-disabled control to be enabled) picks nothing either.
  await worn.click({ force: true });
  await expect(worn).toHaveAttribute('aria-checked', 'false');
  await expect(pickBar(inv)).toHaveCount(0);
  // A free piece beside it picks.
  await pickBox(inv, 'Spear, level 1 common').click();
  await expect(pickBar(inv).getByRole('status')).toHaveText('1 picked');
  expect(flow.commands).toEqual([]);
});

test('select_turns_stale: a picked piece worn before the confirm turns it stale, with the notice focused and nothing sent', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const [axe, spear, helmet] = freshPieces('axe:1:common', 'spear:1:common', 'iron-helmet:1:common');
  flow.state.inventory = [axe, spear, helmet];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  await pickBox(inv, 'Axe, level 1 common').click();
  await pickBox(inv, 'Spear, level 1 common').click();
  await pickBar(inv).getByRole('button', { name: /^Sell · /, exact: false }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /^Sell 2 items for/ });
  await expect(dialog.getByRole('button', { name: 'Keep items', exact: true })).toBeFocused();
  // A background update: the axe is worn now.
  flow.state.inventory[0].reservation = { kind: 'equipment', referenceId: flow.state.gladiatorId };
  flow.state.currentBuild.equipment.weapon = axe.id;
  await publishInventoryRefresh(page, flow);
  await expect(dialog).toBeHidden();
  const notice = inv.getByRole('alert').filter({ hasText: 'Your inventory changed. Review the updated inventory before selling.' });
  await expect(notice).toBeFocused();
  await expect(pickBox(inv, 'Axe, level 1 common')).toHaveAttribute('aria-disabled', 'true');
  await expect(pickBar(inv).getByRole('status')).toHaveText('1 picked');
  expect(flow.commands).toEqual([]);
  expect(await focusDrops(page)).toEqual([]);
});

test('select_keyboard_and_escape: Space toggles a tile, Escape leaves Select mode and clears the picks, Done gives the focus to Select', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const [axe, spear] = freshPieces('axe:1:common', 'spear:1:common');
  flow.state.inventory = [axe, spear];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).focus();
  await page.keyboard.press('Enter');
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
  const box = pickBox(inv, 'Axe, level 1 common');
  await box.focus();
  await page.keyboard.press('Space');
  await expect(box).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Space');
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Space');
  await expect(pickBar(inv).getByRole('status')).toHaveText('1 picked');
  // Escape leaves Select mode only: the menu stays open, the picks clear, and the tile keeps the focus.
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible();
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'false');
  await expect(pickBar(inv)).toHaveCount(0);
  await expect(tile(inv, axe)).toBeFocused();
  await expect(tile(inv, axe)).not.toHaveAttribute('role', 'checkbox');
  // Select again: nothing is picked from before. Done ends it and gives the focus to Select.
  await selectToggle(inv).click();
  await expect(box).toHaveAttribute('aria-checked', 'false');
  await pickBox(inv, 'Spear, level 1 common').click();
  const done = inv.getByRole('button', { name: 'Done', exact: true });
  await done.focus();
  await page.keyboard.press('Enter');
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'false');
  await expect(selectToggle(inv)).toBeFocused();
  // A sale sent by keyboard gives the focus to its outcome when the bar leaves.
  await selectToggle(inv).press('Enter');
  await pickBox(inv, 'Spear, level 1 common').press('Space');
  await pickBar(inv).getByRole('button', { name: /^Sell · / }).focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: /^Sell 1 item for/ });
  await expect(dialog.getByRole('button', { name: 'Keep items', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: 'Sell 1 item', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  const outcome = inv.getByRole('status').filter({ hasText: `Sold 1 item for ${sellValue(spear)} gold.` });
  await expect(outcome).toBeFocused();
  expect(flow.commands).toEqual([{ kind: 'sell-item', itemId: spear.id, quantity: 1, operationId: expect.any(String) }]);
  // Leaving the Inventory section clears Select mode too.
  await selectToggle(inv).click();
  await pickBox(inv, 'Axe, level 1 common').click();
  await openSection(menu, 'Shops');
  await openSection(menu, 'Inventory');
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'false');
  await expect(pickBar(inv)).toHaveCount(0);
  expect(await focusDrops(page)).toEqual([]);
});

test('select_bar_fits_phone: at 360 px the bar fits without sideways scroll, its buttons and Select and Done at least 44 px tall', async ({ page, context }, info) => {
  test.skip(info.project.name !== 'mobile', 'A phone check.');
  await page.setViewportSize({ width: 360, height: 740 });
  const flow = await inventoryFlow(context);
  flow.state.inventory = freshPieces('heavy-armor:10:rare', 'heavy-boots:10:rare', 'round-shield:10:rare', 'sword:1:renown');
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  for (const name of ['Heavy armor, level 10 rare', 'Heavy boots, level 10 rare', 'Round shield, level 10 rare', 'Sword, level 1 common']) await pickBox(inv, name).click();
  const bar = pickBar(inv);
  await expect(bar.getByRole('status')).toHaveText('4 picked');
  // The renown sword is not bought by the NPC: Sell is off and one line says why.
  const sell = bar.getByRole('button', { name: /^Sell · / });
  await expect(sell).toBeDisabled();
  await expect(sell).toHaveAccessibleDescription('1 picked item can’t be sold.');
  await expect(bar.getByText('1 picked item can’t be sold.', { exact: true })).toBeVisible();
  const body = menu.getByTestId('menu-body');
  expect(await body.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const box = (await bar.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(361);
  // The bar is fixed to the bottom of the section in view: its bottom inside the visible menu body.
  const view = (await body.boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(view.y + view.height + 1);
  for (const control of [sell, bar.getByRole('button', { name: /^Salvage · / }), bar.getByRole('button', { name: 'Clear', exact: true }),
    selectToggle(inv), inv.getByRole('button', { name: 'Done', exact: true })]) {
    const { width, height } = (await control.boundingBox())!;
    expect(height).toBeGreaterThanOrEqual(44);
    expect(width).toBeGreaterThan(0);
    expect(await control.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  // Clear empties the bar and keeps Select mode.
  await bar.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(pickBar(inv)).toHaveCount(0);
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
  await expect(selectToggle(inv)).toBeFocused();
});

test('select_run_holds_select: Escape and leaving the section during a picked run change nothing; the run ends with its outcome', async ({ page, context }) => {
  await watchFocus(page);
  const flow = await inventoryFlow(context);
  const [axe, spear, helmet] = freshPieces('axe:1:common', 'spear:1:common', 'iron-helmet:1:common');
  flow.state.inventory = [axe, spear, helmet];
  const gold = sellValue(axe, spear, helmet), release = await holdCommand(context, 'sell-item', 2);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  for (const name of ['Axe', 'Spear', 'Iron helmet']) await pickBox(inv, `${name}, level 1 common`).click();
  const bar = pickBar(inv), sell = bar.getByRole('button', { name: /^Sell · / });
  await sell.click();
  await page.getByRole('dialog', { name: `Sell 3 items for ${gold} gold?`, exact: true }).getByRole('button', { name: 'Sell 3 items', exact: true }).click();
  const progress = bar.getByRole('status').filter({ hasText: 'Selling 1 of 3…' });
  await expect(progress).toBeVisible();
  await expect(sell).toBeFocused();
  // Escape while the sales go on is held, as Done is: Select mode, the bar and its progress stay, and the menu stays open.
  await page.keyboard.press('Escape');
  await expect(menu).toBeVisible();
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
  await expect(progress).toBeVisible();
  // Leaving the section during the run keeps it too: back in Inventory, Select mode and the progress are there.
  await openSection(menu, 'Shops');
  await openSection(menu, 'Inventory');
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
  await expect(progress).toBeVisible();
  release();
  await expect(inv.getByRole('status').filter({ hasText: `Sold 3 items for ${gold} gold. You can buy them back in Shops until the next game day.` })).toBeVisible();
  expect(flow.commands).toEqual([axe, spear, helmet].map(piece => ({ kind: 'sell-item', itemId: piece.id, quantity: 1, operationId: expect.any(String) })));
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'false');
  await expect(pickBar(inv)).toHaveCount(0);
  expect(await focusDrops(page)).toEqual([]);
});

test('select_run_stops: a refused sale stops the run; the sold part and why show, and Select mode keeps the rest of the picks', async ({ page, context }) => {
  const flow = await inventoryFlow(context);
  const [axe, spear, helmet] = freshPieces('axe:1:common', 'spear:1:common', 'iron-helmet:1:common');
  flow.state.inventory = [axe, spear, helmet];
  flow.refuseSale(2, 'conflict');
  const gold = sellValue(axe, spear, helmet);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  for (const name of ['Axe', 'Spear', 'Iron helmet']) await pickBox(inv, `${name}, level 1 common`).click();
  await pickBar(inv).getByRole('button', { name: `Sell · ${gold} gold`, exact: true }).click();
  await page.getByRole('dialog', { name: `Sell 3 items for ${gold} gold?`, exact: true }).getByRole('button', { name: 'Sell 3 items', exact: true }).click();
  await expect(inv.getByRole('alert')).toHaveText(`Sold 1 of 3 items for ${sellValue(axe)} gold. Sale 2 was refused: your inventory changed. Review the updated items and sell the rest again.`);
  // It stopped there: the axe sold, no third command; Select mode stays with the spear and the helmet still picked.
  expect(flow.commands).toEqual([axe, spear].map(piece => ({ kind: 'sell-item', itemId: piece.id, quantity: 1, operationId: expect.any(String) })));
  await expect(tile(inv, axe)).toHaveCount(0);
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
  await expect(pickBar(inv).getByRole('status')).toHaveText('2 picked');
  for (const name of ['Spear', 'Iron helmet']) await expect(pickBox(inv, `${name}, level 1 common`)).toHaveAttribute('aria-checked', 'true');
  await expect(pickBar(inv).getByRole('button', { name: `Sell · ${sellValue(spear, helmet)} gold`, exact: true })).toBeEnabled();
});

test('select_tick_and_tags: a picked tile shows its tick and every tag; a piece that can’t be picked has no tick; a picked stack keeps its layers', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const upgraded = { ...freshPieces('sword:1:common')[0], upgrade: 1 }, boots = bootsPieces(2);
  flow.state.inventory.push(upgraded, ...boots);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  const box = pickBox(inv, 'Sword +1, level 1 common');
  await box.click();
  await expect(box).toHaveAttribute('aria-checked', 'true');
  // What lies at the middle of each mark is the mark itself: nothing covers the tick, the level tag or the upgrade tag. (The tile is
  // brought to the middle of the menu's body first, clear of the bar.)
  const shows = (mark: Locator) => mark.evaluate(el => {
    el.closest('button')!.scrollIntoView({ block: 'center' });
    const { x, y, width, height } = el.getBoundingClientRect(), hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return width > 0 && height > 0 && !!hit && (hit === el || el.contains(hit)) ? true : hit?.outerHTML.slice(0, 120) ?? 'nothing';
  });
  for (const mark of ['✓', '+1', 'L1']) expect(await shows(box.getByText(mark, { exact: true })), mark).toBe(true);
  // A worn piece can't be picked: no tick box, and its Worn tag shows.
  const worn = pickBox(inv, 'Sword, level 1 common');
  await expect(worn).toHaveAttribute('aria-disabled', 'true');
  await expect(worn.locator('[class*="tick"]')).toHaveCount(0);
  expect(await shows(worn.getByText('Worn', { exact: true }))).toBe(true);
  // A picked stack keeps the layers drawn behind it, its pick ring inside.
  const stack = pickBox(inv, 'Light boots, level 1 common, 2 pieces');
  await stack.click();
  await expect(stack).toHaveAttribute('aria-checked', 'true');
  const shadow = await stack.evaluate(el => getComputedStyle(el).boxShadow);
  expect(shadow).toMatch(/inset/);
  expect(shadow).toMatch(/3px 3px 0px -0\.5px/);
  expect(shadow).toMatch(/6px 6px 0px -1px/);
});

test('select_focus_above_bar: with three picked, every tile reached by Tab lies above the bar, never under it', async ({ page, context }, info) => {
  await page.setViewportSize({ width: info.project.name === 'mobile' ? 412 : 1280, height: 480 });
  const flow = await inventoryFlow(context);
  flow.state.inventory = freshPieces(...Object.keys(CATALOG_V1.items).filter(id => CATALOG_V1.items[id].slot).slice(0, 24));
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  const boxes = inv.getByTestId('inventory-grid').getByRole('checkbox');
  for (const at of [0, 1, 2]) await boxes.nth(at).click();
  await expect(pickBar(inv).getByRole('status')).toHaveText('3 picked');
  await boxes.first().focus();
  await menu.getByTestId('menu-body').evaluate(el => { el.scrollTop = 0; });
  const count = await boxes.count();
  expect(count).toBeGreaterThan(9);
  for (let at = 1; at < count; at++) {
    await page.keyboard.press('Tab');
    await expect(boxes.nth(at)).toBeFocused();
    const focused = (await boxes.nth(at).boundingBox())!, bar = (await pickBar(inv).boundingBox())!;
    expect(focused.y + focused.height, `tile ${at + 1} of ${count}: its bottom against the bar's top`).toBeLessThanOrEqual(bar.y + 0.5);
  }
});

test('item_card_buttons: Wear is the one gold button, Sell, Salvage and Discard are a row under it; held and level lines stay with them', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context, { gear: true });
  const [high] = freshPieces('sword:5:common');
  flow.state.inventory.push(high);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops'), inv = inventoryRegion(menu);
  await settled(menu);
  const spare = await selectItem(inv, flow.pieces.sword2);
  // The one main action, in gold; the secondary actions are in view with no More to open (2.0.6 Task 17).
  await expect(spare.locator('details')).toHaveCount(0);
  const primary = spare.locator('.primary-button');
  await expect(primary).toHaveCount(1);
  await expect(primary).toHaveAccessibleName('Wear Sword, level 1 uncommon');
  for (const name of [/^Sell Sword · \d+ gold$/, /^Salvage for \d+$/, 'Discard']) await expect(spare.getByRole('button', { name })).toBeEnabled();
  await expect(spare.getByRole('button', { name: 'Discard', exact: true })).toBeVisible();
  if (info.project.name === 'desktop') await captureTaskShot(menu, 'item-card-buttons-desktop.png');
  // A worn piece: "Change gear first…" under its buttons.
  const worn = await selectItem(inv, flow.pieces.sword);
  await expect(worn.getByText('Change gear first to sell, discard or salvage it.', { exact: true })).toBeVisible();
  await expect(worn.locator('.primary-button')).toHaveAccessibleName('Wearing Sword, level 1 common');
  // A level 5 sword at level 1: "Needs level 5", Wear off.
  const locked = await selectItem(inv, high);
  await expect(locked.getByText('Needs level 5', { exact: true })).toBeVisible();
  await expect(locked.getByRole('button', { name: /^Wear / })).toBeDisabled();
  expect(flow.commands).toEqual([]);
});

test('select_preview: in the preview the bar’s Sell says actions are unavailable, with no confirmation and nothing sent', async ({ page }) => {
  const menu = await demoBag(page), inv = inventoryRegion(menu);
  await settled(menu);
  await selectToggle(inv).click();
  // Two pieces the NPC buys (the demo bag's level 1 axe and rare spear), free to pick.
  for (const name of ['Axe, level 1 common', 'Spear, level 1 rare'])
    await inv.getByTestId('inventory-grid').locator(`[role="checkbox"][aria-label="Select ${name}"]:not([aria-disabled="true"])`).first().click();
  await expect(pickBar(inv).getByRole('status')).toHaveText(/^\d+ picked$/);
  await pickBar(inv).getByRole('button', { name: /^Sell · / }).click();
  await expect(inv.getByRole('status').filter({ hasText: 'Actions are unavailable in this preview.' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Sell \d+ items? for/ })).toHaveCount(0);
  await expect(selectToggle(inv)).toHaveAttribute('aria-pressed', 'true');
});

// ---- 2.0.6 Task 17: the item card's buttons sit by the item (Avi, 22 Dec: "it all at the same position and he sees everything together") ----

/** The card's buttons by their full names (they keep them; only the words on them are short). */
const cardButtons = (card: Locator) => ({
  main: card.locator('.primary-button').first(), sell: card.getByRole('button', { name: /^Sell/ }), salvage: card.getByRole('button', { name: /^Salvage/ }),
  discard: card.getByRole('button', { name: 'Discard', exact: true }),
});
/** Every box lies inside `outer` (a pixel of slack for rounding). */
async function insideBox(outer: Locator, ...inner: Locator[]) {
  const frame = (await outer.boundingBox())!;
  for (const piece of inner) {
    const box = (await piece.boundingBox())!;
    expect(box.y, 'top inside').toBeGreaterThanOrEqual(frame.y - 1);
    expect(box.y + box.height, 'bottom inside').toBeLessThanOrEqual(frame.y + frame.height + 1);
  }
}

test.describe('the item card at 360 x 640, Medium text and a half-screen menu', () => {
  test.use({ menuPrefs: { size: 'medium', phoneSheet: 'half' } });
  test('the item card shows its buttons and numbers without scrolling at 360 x 640', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone sheet only.');
    const flow = await inventoryFlow(context, { gear: true });
    const listed = { ...itemFixture(CATALOG_V1.items['leather-hood:1:common']), id: randomUUID(), reservation: { kind: 'listing' as const, referenceId: randomUUID() } };
    const stackPiece = flow.pieces.helmet;
    const stack = [structuredClone(stackPiece), structuredClone(stackPiece)].map(piece => ({ ...piece, id: randomUUID() }));
    flow.state.inventory.push(listed, ...stack);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await settled(menu);
    const body = menu.getByTestId('menu-body');
    const sheet = details(menu);
    // A free sword (all numbers), a worn sword, a listed hood and a stack of three helmets: all their buttons, and the free sword's numbers.
    for (const [name, piece] of [['sword', flow.pieces.sword2], ['worn', flow.pieces.sword], ['listed', listed], ['stack of three', stackPiece]] as const) {
      await selectItem(menu, piece);
      await expect(sheet, name).toBeVisible();
      await page.waitForTimeout(150);
      const buttons = cardButtons(card(menu, piece));
      await insideBox(body, buttons.main, buttons.sell, buttons.salvage, buttons.discard);
      if (name === 'sword') {
        await insideBox(body, card(menu, piece).locator('[data-item-stats] > div').last(), card(menu, piece).getByText(/ owned · /));
        expect(await sheet.evaluate(el => el.scrollHeight - el.clientHeight), 'no scrolling in the card').toBeLessThanOrEqual(1);
        await captureTaskShot(page, 'item-card-phone-sword.png');
      } else await captureTaskShot(page, `item-card-phone-${name.replace(/ /g, '-')}.png`);
      // What the card covers is inert; what it leaves bare is not (the search and the chips above the grid).
      const search = menu.getByRole('searchbox', { name: 'Search your items' }), [sheetBox, searchBox] = await Promise.all([sheet.boundingBox(), search.boundingBox()]);
      const under = searchBox!.y + searchBox!.height / 2 >= sheetBox!.y && searchBox!.y + searchBox!.height / 2 <= sheetBox!.y + sheetBox!.height;
      expect(await search.evaluate(el => !!el.closest('[inert]')), `${name}: the search is inert exactly when the card lies over it`).toBe(under);
      expect(await sheet.evaluate(el => { const box = el.getBoundingClientRect(), view = document.querySelector('[data-testid="menu-body"]')!.getBoundingClientRect(); return box.top >= view.top - 1 && box.bottom <= view.bottom + 1; }), `${name}: the sheet stays in the body`).toBe(true);
    }
  });
});

test('Wear, Sell, Salvage and Discard sit between the name and the numbers, with no More', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const piece = flow.pieces.sword2, item = await selectItem(menu, piece);
  await settled(menu);
  await expect(item.locator('details')).toHaveCount(0);
  await expect(item.getByText('More', { exact: true })).toHaveCount(0);
  const buttons = cardButtons(item);
  const [name, main, sell, salvage, discard, damage] = await Promise.all([item.getByRole('heading', { name: 'Sword' }), buttons.main, buttons.sell, buttons.salvage, buttons.discard,
    item.getByText('Damage', { exact: true })].map(locator => locator.boundingBox().then(box => box!)));
  expect(main.y).toBeGreaterThan(name.y);
  expect(sell.y).toBeGreaterThan(main.y);
  expect(Math.abs(sell.y - salvage.y)).toBeLessThan(2);
  expect(Math.abs(sell.y - discard.y)).toBeLessThan(2);
  expect(sell.x).toBeLessThan(salvage.x); expect(salvage.x).toBeLessThan(discard.x);
  expect(damage.y).toBeGreaterThan(sell.y + sell.height - 1);
  for (const box of [main, sell, salvage, discard]) expect(box.height).toBeGreaterThanOrEqual(43.5);
  // The numbers are in two columns.
  const interval = (await item.getByText('Attack interval', { exact: true }).boundingBox())!;
  expect(Math.abs(interval.y - damage.y)).toBeLessThan(2); expect(interval.x).toBeGreaterThan(damage.x + 40);
  // The words are short; the names are as they were.
  await expect(buttons.sell).toHaveAccessibleName(/^Sell Sword · \d+ gold$/);
  await expect(buttons.sell).toContainText(/^Sell\s*\d+ gold$/);
  await expect(buttons.salvage).toHaveAccessibleName(/^Salvage for \d+$/);
  await expect(buttons.salvage).toContainText(/^Salvage\s*\+\d+ salvage$/);
  await expect(buttons.discard).toContainText(/^Discard\s*no gold$/);
});

test('a stack\'s number serves Sell and Salvage: -, +, Max and the field stay within 1 and the stack', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const clones = [1, 2].map(() => ({ ...structuredClone(flow.pieces.sword2), id: randomUUID() }));
  flow.state.inventory.push(...clones);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const item = await selectItem(menu, flow.pieces.sword2), buttons = cardButtons(item);
  const field = item.getByRole('spinbutton', { name: /^Quantity of Sword to sell or salvage$/ });
  const fewer = item.getByRole('button', { name: /^One fewer / }), more = item.getByRole('button', { name: /^One more / }), max = item.getByRole('button', { name: 'Max', exact: true });
  const unit = CATALOG_V1.items['sword:1:uncommon'].npcSellValue!, each = salvageYield(flow.pieces.sword2)!;
  await expect(item.getByText('How many', { exact: true })).toBeVisible();
  await expect(item.getByText('of 3', { exact: true })).toBeVisible();
  await expect(field).toHaveValue('1');
  await expect(fewer).toHaveAttribute('aria-disabled', 'true');
  await more.click();
  await expect(field).toHaveValue('2');
  await expect(buttons.sell).toHaveAccessibleName(`Sell 2 × Sword · ${unit * 2} gold`);
  await expect(buttons.sell).toContainText(`${unit * 2} gold`);
  await expect(buttons.salvage).toHaveAccessibleName(`Salvage 2 × Sword · ${each * 2} salvage`);
  await expect(buttons.salvage).toContainText(`+${each * 2} salvage`);
  await max.click();
  await expect(field).toHaveValue('3');
  await expect(more).toHaveAttribute('aria-disabled', 'true');
  await expect(buttons.discard).toContainText('one');
  await fewer.click();
  await expect(field).toHaveValue('2');
  await field.fill('3');
  await expect(buttons.salvage).toHaveAccessibleName(`Salvage 3 × Sword · ${each * 3} salvage`);
  await field.fill('4');
  await expect(buttons.sell).toBeDisabled(); await expect(buttons.salvage).toBeDisabled();
  await expect(item.getByText('Enter a quantity from 1 to 3', { exact: true })).toBeVisible();
  // Discard still takes one, after asking; Sell sells at once.
  await field.fill('2');
  await buttons.sell.click();
  await expect.poll(() => flow.commands.map(command => command.kind)).toEqual(['sell-item', 'sell-item']);
});

test('a potion and a material leave out what they cannot do and share one quantity between Sell and Discard', async ({ page, context }) => {
  const owner = potionOwner(), flow = await itemsFlow(context, owner);
  const salvageStack = bagItem('salvage', 5);
  owner.inventory.push(salvageStack); flow.live.setOwner(owner);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const [stamina, , health] = owner.inventory;
  for (const [piece, quantity, name] of [[stamina, 3, 'Stamina potion'], [health, 2, 'Health potion'], [salvageStack, 5, 'Salvage']] as const) {
    const card = await selectById(menu, piece.id);
    await settled(menu);
    await expect(card.getByRole('button', { name: /^Salvage/ })).toHaveCount(0);
    const sell = card.getByRole('button', { name: 'Sell', exact: true }), discard = card.getByRole('button', { name: 'Discard', exact: true });
    const field = card.getByRole('spinbutton', { name: `Quantity for ${name}` });
    await expect(field).toHaveAttribute('max', String(quantity));
    const [a, b] = [(await sell.boundingBox())!, (await discard.boundingBox())!];
    expect(Math.abs(a.y - b.y)).toBeLessThan(2);
    expect(b.x - a.x, 'two buttons share the row').toBeLessThan(260);
    await card.getByRole('button', { name: 'Max', exact: true }).click();
    await expect(field).toHaveValue(String(quantity));
    await expect(card.getByRole('button', { name: /^One more / })).toHaveAttribute('aria-disabled', 'true');
    await card.getByRole('button', { name: /^One fewer / }).click();
    await expect(field).toHaveValue(String(quantity - 1));
    await expect(discard).toContainText('no gold');
  }
  // A stamina potion's main button is Drink, the salvage stack's the Forge.
  await expect((await selectById(menu, stamina.id)).locator('.primary-button')).toHaveAccessibleName('Drink · +30 stamina');
  await expect((await selectById(menu, salvageStack.id)).locator('.primary-button')).toHaveAccessibleName('Open the Forge ›');
});

test('same-name pieces: the numbers shown and the piece a button acts on always agree', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const better = { ...itemFixture(CATALOG_V1.items['sword:5:common']), id: randomUUID() } as ItemInstance;
  flow.state.inventory.push(better);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const damageOf = async (item: Locator) => (await item.locator('[data-item-stats] > div').filter({ hasText: 'Damage' }).locator('dd').innerText()).trim();
  const first = await selectItem(menu, flow.pieces.sword2), firstDamage = await damageOf(first);
  const second = await selectItem(menu, better), secondDamage = await damageOf(second);
  expect(secondDamage).not.toBe(firstDamage);
  // With the second chosen and the pointer over the first tile, the card keeps the second's numbers and its buttons act on the second.
  if (test.info().project.name === 'desktop') await tile(menu, flow.pieces.sword2).hover();
  expect(await damageOf(second)).toBe(secondDamage);
  await cardButtons(second).sell.click();
  await expect.poll(() => flow.commands.at(-1)).toMatchObject({ kind: 'sell-item', itemId: better.id });
  // The first, chosen again: its Wear is its own piece.
  const again = await selectItem(menu, flow.pieces.sword2);
  expect(await damageOf(again)).toBe(firstDamage);
  await again.getByRole('button', { name: /^Wear Sword/ }).click();
  await expect.poll(() => flow.commands.some(command => command.kind === 'queue-build')).toBe(true);
  expect(JSON.stringify(flow.commands.at(-1))).toContain(flow.pieces.sword2.id);
});

test.describe('a tall card on the phone', () => {
  test.use({ menuPrefs: { size: 'large', phoneSheet: 'half' } });
  test('a tall card scrolls inside with its × in reach and the head and buttons first', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone sheet only.');
    const flow = await inventoryFlow(context, { gear: true });
    // A drop-only weapon from the dungeons (the pve30 spec's): its Drop-only text and the Arena box make the card tall.
    const heavy = { id: randomUUID(), catalogId: 'siltgate-blade:17:uncommon', catalogVersion: 'v2', ownerId: flow.state.gladiatorId, tier: 17, rarity: 'uncommon', quantity: 1,
      origin: 'expedition', binding: 'bound', reservation: null,
      stats: { damage: 20.7, intervalMs: 1000, armor: 0, weight: 4, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } } } as ItemInstance;
    flow.state.inventory.push(heavy);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await settled(menu);
    const item = await selectItem(menu, heavy);
    const sheet = details(menu), close = menu.getByRole('button', { name: 'Close item card', exact: true });
    await page.waitForTimeout(200);
    expect(await sheet.evaluate(el => el.scrollHeight - el.clientHeight), 'the card is taller than its sheet').toBeGreaterThan(20);
    const body = menu.getByTestId('menu-body');
    await insideBox(body, cardButtons(item).main, cardButtons(item).discard, close);
    // What it lies over (the search, when it is on screen under it) is inert, as the grid is.
    const [sheetBox, searchBox] = await Promise.all([sheet.boundingBox(), menu.getByRole('searchbox', { name: 'Search your items' }).boundingBox()]);
    const searchMid = searchBox!.y + searchBox!.height / 2;
    expect(await menu.getByRole('searchbox', { name: 'Search your items' }).evaluate(el => !!el.closest('[inert]'))).toBe(searchMid >= sheetBox!.y && searchMid <= sheetBox!.y + sheetBox!.height);
    expect(await menu.getByTestId('inventory-grid').evaluate(el => !!el.closest('[inert]'))).toBe(true);
    await sheet.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(close).toBeInViewport();
    await insideBox(sheet, close);
    await close.click();
    await expect(sheet).toBeHidden();
  });
});


// ---- 2.0.6 Task 17, fix round 1 -------------------------------------------------------------------------------------------------

test('the - and + keep the keyboard focus at the ends of the quantity', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  const clones = [1, 2].map(() => ({ ...structuredClone(flow.pieces.sword2), id: randomUUID() }));
  flow.state.inventory.push(...clones);
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const item = await selectItem(menu, flow.pieces.sword2);
  const field = item.getByRole('spinbutton', { name: /^Quantity of Sword to sell or salvage$/ });
  const more = item.getByRole('button', { name: /^One more / }), fewer = item.getByRole('button', { name: /^One fewer / });
  await more.focus();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(field).toHaveValue('3');
  await expect(more).toBeFocused();
  await expect(more).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('3');
  await expect(more).toBeFocused();
  await fewer.focus();
  await page.keyboard.press('Enter'); await page.keyboard.press('Enter');
  await expect(field).toHaveValue('1');
  await expect(fewer).toBeFocused();
  await expect(fewer).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(field).toHaveValue('1');
  await expect(fewer).toBeFocused();
});

test.describe('the potion cards at 360 x 640, Medium text and a half-screen menu', () => {
  test.use({ menuPrefs: { size: 'medium', phoneSheet: 'half' } });
  test('a stamina potion card and a health potion card show the head, the main button, How many and the Sell and Discard row without scrolling', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone sheet only.');
    const owner = potionOwner();
    await itemsFlow(context, owner);
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await settled(menu);
    const body = menu.getByTestId('menu-body');
    const [stamina, , health] = owner.inventory;
    for (const [name, piece] of [['stamina', stamina], ['health', health]] as const) {
      const item = await selectById(menu, piece.id);
      await page.waitForTimeout(250);
      const sheet = details(menu);
      const sell = item.getByRole('button', { name: 'Sell', exact: true }), discard = item.getByRole('button', { name: 'Discard', exact: true });
      await insideBox(body, item.getByRole('heading', { level: 3 }), item.getByText('How many', { exact: true }), sell, discard);
      if (name === 'stamina') {
        const drink = item.getByRole('button', { name: 'Drink · +30 stamina', exact: true });
        await insideBox(body, drink);
        await expect(item.getByText(/Stamina 64 \/ 104 → 94 \/ 104/)).toBeVisible();
        await expect(item.getByText('0 of 2 drunk this game day')).toBeVisible();
        await expect(item.getByText('Drink', { exact: true })).toHaveCount(0);
      }
      // The health potion's card goes on with its fight box below the buttons, which scrolls; the stamina potion's has little below them.
      if (name === 'stamina') expect(await sheet.evaluate(el => Math.round(el.scrollHeight - el.clientHeight)), 'only the last words may be below').toBeLessThanOrEqual(80);
      await captureTaskShot(page, `item-card-phone-${name}-potion.png`);
    }
  });
});

/** Every control of the open card's menu body that the card lies over (its centre is under the card) is inert; the others are not. */
async function coveredReport(page: Page) {
  return page.evaluate(() => {
    const host = Array.from(document.querySelectorAll<HTMLElement>('[data-card="open"]')).find(el => el.getClientRects().length > 0);
    if (!host) return { error: 'no open card' };
    const sheet = host.querySelector<HTMLElement>(':scope > section')!, anchor = host.querySelector<HTMLElement>('[class*="gridScroll"]')!;
    const body = document.querySelector<HTMLElement>('[data-testid="menu-body"]')!, box = sheet.getBoundingClientRect(), view = body.getBoundingClientRect();
    const out: { name: string; covered: boolean; inert: boolean }[] = [];
    for (const control of body.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [role="tablist"]')) {
      if (sheet.contains(control) || anchor.contains(control)) continue;
      const r = control.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      // A chip scrolled out of a strip's side is not on screen (a strip's chips go with the strip, which is one covered box).
      if (y < view.top || y > view.bottom || x < box.left || x > box.right) continue;
      // Whatever an always-inert box of the panel holds (the grid's own wrapper) is not this rule's.
      const inertAncestor = control.closest('[inert]');
      if (inertAncestor && inertAncestor.contains(anchor)) continue;
      out.push({ name: `${(control.getAttribute('aria-label') || control.textContent || control.tagName).trim().slice(0, 30)} @${Math.round(r.top)}-${Math.round(r.bottom)}`, covered: x >= box.left && x <= box.right && y >= box.top && y <= box.bottom, inert: !!inertAncestor });
    }
    return { sheet: [Math.round(box.top), Math.round(box.bottom)], controls: out };
  });
}

for (const height of [640, 740]) for (const size of ['medium', 'large'] as const) for (const phoneSheet of ['half', 'full'] as const)
  test.describe(`a risen card at 360 x ${height}, ${size} text, ${phoneSheet} screen`, () => {
    test.use({ menuPrefs: { size, phoneSheet } });
    for (const section of ['Inventory', 'Shops', 'Forge'] as const) test(`${section}: what the card lies over is inert, what it leaves bare is not, and Tab never lands under it`, async ({ page, context }, info) => {
      test.skip(info.project.name !== 'mobile', 'The phone sheet only.');
      const owner = potionOwner();
      const sword = bagItem('sword:1:common');
      owner.inventory.push(sword);
      await itemsFlow(context, owner);
      await page.setViewportSize({ width: 360, height });
      await page.goto('/game/');
      const menu = await openMenu(page, 'Inventory and shops');
      await settled(menu);
      if (section === 'Inventory') await selectById(menu, sword.id);
      else if (section === 'Shops') { await openSection(menu, 'Shops'); await menu.getByRole('group', { name: 'Shop items' }).getByRole('button').first().click(); }
      else { await openSection(menu, 'Forge'); await selectById(menu, sword.id, true); }
      await page.waitForTimeout(300);
      const report = await coveredReport(page);
      expect(report.controls, JSON.stringify(report)).toBeTruthy();
      const wrong = report.controls!.filter(control => control.inert !== control.covered).map(control => `${control.name} (${control.covered ? 'covered but not inert' : 'bare but inert'})`);
      expect(wrong, `sheet ${JSON.stringify(report.sheet)}`).toEqual([]);
      // Tab and Shift+Tab from the card never land on a control whose centre is under it.
      const lands = async () => page.evaluate(() => {
        const host = Array.from(document.querySelectorAll<HTMLElement>('[data-card="open"]')).find(el => el.getClientRects().length > 0)!;
        const sheet = host.querySelector(':scope > section')!, box = sheet.getBoundingClientRect(), active = document.activeElement as HTMLElement;
        if (!active || sheet.contains(active) || !active.closest('[data-testid="menu-body"]')) return '';
        const r = active.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom ? `${active.tagName} ${(active.getAttribute('aria-label') || active.textContent || '').trim().slice(0, 40)} @${Math.round(r.top)}-${Math.round(r.bottom)}, sheet ${Math.round(box.top)}-${Math.round(box.bottom)}, inert ${!!active.closest('[inert]')}` : '';
      });
      await page.evaluate(() => (document.querySelector('[data-card="open"] > section, [data-card="open"] section') as HTMLElement | null)?.focus());
      for (const key of ['Tab', 'Shift+Tab']) for (let n = 0; n < 25; n++) {
        await page.keyboard.press(key);
        // The placement follows a scroll the focus caused on the next frame; the check is of the settled page.
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        expect(await lands(), `${key} ${n}`).toBe('');
      }
    });
  });

test('a worn or queued piece says its reservation in player words, once, under its buttons', async ({ page, context }) => {
  const flow = await inventoryFlow(context, { gear: true });
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const worn = await selectItem(menu, flow.pieces.sword);
  await expect(worn.getByText('Change gear first to sell, discard or salvage it.', { exact: true })).toHaveCount(1);
  await expect(worn).not.toContainText('Worn: change it first to sell it');
  await expect(worn).not.toContainText('Reserved:');
  await expect(worn).not.toContainText('equipment');
  const helmet = await selectItem(menu, flow.pieces.helmet);
  await helmet.getByRole('button', { name: /^Wear / }).click();
  await expect.poll(() => flow.commands.at(-1)?.kind).toBe('queue-build');
  const next = card(menu, flow.pieces.helmet);
  await expect(next.getByText('Change gear first to sell, discard or salvage it.', { exact: true })).toHaveCount(1);
  await expect(next).toContainText('Kept for your next gear change');
  await expect(next).not.toContainText('pending-build');
  await expect(next).not.toContainText('Reserved:');
  await expect(next).not.toContainText('Worn: change it first to sell it');
});

test('same-name pieces by keyboard: Enter chooses the tile the focus moved to, and a pointer passing another tile leaves a card button focused', async ({ page, context }, info) => {
  const flow = await inventoryFlow(context, { gear: true });
  const better = { ...itemFixture(CATALOG_V1.items['sword:5:common']), id: randomUUID() } as ItemInstance;
  // The two swords side by side at the front of the grid.
  flow.state.inventory = [flow.pieces.sword2, better, ...flow.state.inventory.filter(piece => piece.id !== flow.pieces.sword2.id)];
  await page.goto('/game/');
  const menu = await openMenu(page, 'Inventory and shops');
  await settled(menu);
  const phone = info.project.name === 'mobile';
  const damageOf = async (item: Locator) => (await item.locator('[data-item-stats] > div').filter({ hasText: 'Damage' }).locator('dd').innerText()).trim();
  const first = await selectItem(menu, flow.pieces.sword2), firstDamage = await damageOf(first);
  await expect(first.getByRole('button', { name: /^Wear Sword, level 1 uncommon/ })).toBeVisible();
  // The rule in the Inventory: the focus alone chooses nothing; Enter (a press) chooses.
  if (phone) await page.keyboard.press('Escape');
  await tile(menu, flow.pieces.sword2).focus();
  const order = await tileIds(menu), step = order.indexOf(better.id) - order.indexOf(flow.pieces.sword2.id);
  expect(Math.abs(step), 'the two swords are neighbours in the grid').toBe(1);
  await page.keyboard.press(step > 0 ? 'Tab' : 'Shift+Tab'); // the Inventory's tiles are each a tab stop (its arrows move no focus)
  await expect(tile(menu, better)).toBeFocused();
  if (!phone) { await expect(card(menu, flow.pieces.sword2)).toBeVisible(); await expect(card(menu, better)).toHaveCount(0); expect(await damageOf(first)).toBe(firstDamage); }
  await page.keyboard.press('Enter');
  const second = card(menu, better);
  await expect(second).toBeVisible();
  const secondDamage = await damageOf(second);
  expect(secondDamage).not.toBe(firstDamage);
  await expect(second.getByRole('button', { name: /^Wear Sword, level 5 common/ })).toBeVisible();
  await expect(card(menu, flow.pieces.sword2)).toHaveCount(0);
  // A card button with the keyboard focus keeps it, and its piece, when the pointer passes the other tile.
  const sell = second.getByRole('button', { name: /^Sell Sword/ });
  await sell.focus();
  if (!phone) {
    await tile(menu, flow.pieces.sword2).hover();
    await expect(sell).toBeFocused();
    expect(await damageOf(second)).toBe(secondDamage);
  }
  await page.keyboard.press('Enter');
  await expect.poll(() => flow.commands.at(-1)).toMatchObject({ kind: 'sell-item', itemId: better.id });
});
