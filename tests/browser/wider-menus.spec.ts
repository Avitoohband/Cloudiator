import { expect, test, type Locator, type Page } from './fixtures';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1';
import { MENU_PREFS_KEY } from '../../src/features/shell/menu-prefs';
import { item, itemsFlow, potionOwner } from './items-flow';
import { openSection } from './section-helpers';
import { campReady, expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';

test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'These cases need the development fixture camp or intercepted development reads.');
test.use({ menuPrefs: { lists: 'pages', size: 'medium' } });

const widthChoices = (settings: Locator) => settings.getByRole('radiogroup', { name: 'Menu width', exact: true });
const renderedWidth = (element: Locator) => element.evaluate(node => node.getBoundingClientRect().width);
const columns = (grid: Locator) => grid.evaluate(node => getComputedStyle(node).gridTemplateColumns.split(/\s+/).length);

async function fixtureCamp(page: Page) {
  await quietArrivals(page.context());
  await page.goto('/game/?mode=fixture&bag=demo');
  await campReady(page);
}

async function roomyBagCamp(page: Page) {
  const owner = potionOwner();
  // Distinct catalog variants do not combine into one tile.
  owner.inventory = Object.keys(CATALOG_V1.items).slice(0, 40).map(id => item(id));
  await quietArrivals(page.context());
  await itemsFlow(page.context(), owner);
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
}

test('Settings starts at Standard, switches width with the radio keys, and remembers Wide', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The width controls use the desktop layout.');
  await page.setViewportSize({ width: 1000, height: 900 });
  await fixtureCamp(page);
  const settings = await openMenu(page, 'Settings');
  const group = widthChoices(settings);
  const standard = group.getByRole('radio', { name: 'Standard', exact: true });
  const wide = group.getByRole('radio', { name: 'Wide', exact: true });
  await expect(group).toHaveAccessibleDescription('More room for items and cards on large screens.');
  await expect(standard).toBeChecked();
  const settingsWidth = await renderedWidth(settings);
  await standard.focus();
  await standard.press('ArrowRight');
  await expect(wide).toBeChecked();
  await expect(wide).toBeFocused();
  expect(await renderedWidth(settings)).toBeCloseTo(settingsWidth, 0);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await campReady(page);
  await openMenu(page, 'Settings');
  await expect(wide).toBeChecked();
  const largeSettingsWidth = await renderedWidth(settings);
  await standard.check();
  await expect(standard).toBeChecked();
  expect(await renderedWidth(settings)).toBeCloseTo(largeSettingsWidth, 0);
  const inventory = await openMenu(page, 'Inventory and shops');
  expect(await renderedWidth(inventory)).toBeCloseTo(704 * 0.9, 0);
  await expect(inventory.getByRole('radio', { name: 'Wide', exact: true })).toHaveCount(0);
});

test('changing width in Settings keeps the same selected Inventory tile on its new page', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Wide applies to the desktop layout.');
  await page.setViewportSize({ width: 1280, height: 720 });
  await roomyBagCamp(page);
  const menu = await openMenu(page, 'Inventory and shops');
  const grid = menu.getByTestId('inventory-grid');
  const pager = menu.getByRole('navigation', { name: 'Pages', exact: true });
  await expect(grid.getByRole('button')).toHaveCount(24);
  await pager.getByRole('button', { name: 'Go to page 2', exact: true }).click();
  await expect(pager).toContainText('Page 2 of 2');

  // The 29th tile is on Standard's second page and Wide's first page.
  const selectedId = (await grid.getByRole('button').nth(4).getAttribute('data-testid'))!;
  const selected = grid.getByTestId(selectedId);
  await selected.click();
  await expect(selected).toHaveAttribute('aria-pressed', 'true');

  for (const [width, pageNumber] of [['Wide', 1], ['Standard', 2]] as const) {
    const settings = await openMenu(page, 'Settings');
    await widthChoices(settings).getByRole('radio', { name: width, exact: true }).check();
    await openMenu(page, 'Inventory and shops');
    await expect(pager).toContainText(`Page ${pageNumber} of 2`);
    await expect(selected).toHaveAttribute('aria-pressed', 'true');
    await expect(selected).toBeInViewport({ ratio: 0.5 });
  }
});

test('Wide fits 32 Inventory tiles in Pages and keeps the selected tile through viewport reflow', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Wide applies to the desktop layout.');
  await page.setViewportSize({ width: 1280, height: 720 });
  await roomyBagCamp(page);
  const menu = await openMenu(page, 'Inventory and shops');
  const grid = menu.getByTestId('inventory-grid');
  const tiles = grid.getByRole('button');
  const pager = menu.getByRole('navigation', { name: 'Pages', exact: true });
  await expect(tiles).toHaveCount(24);
  await expect.poll(() => columns(grid)).toBe(6);

  await widthChoices(await openMenu(page, 'Settings')).getByRole('radio', { name: 'Wide', exact: true }).check();
  await openMenu(page, 'Inventory and shops');
  await expect(tiles).toHaveCount(32);
  await expect.poll(() => columns(grid)).toBe(8);
  await expect(pager).toContainText('Page 1 of 2');

  const selectedId = (await tiles.nth(29).getAttribute('data-testid'))!;
  const selected = grid.getByTestId(selectedId);
  await selected.click();
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(selected).toBeFocused();
  await page.setViewportSize({ width: 1219, height: 720 });
  await expect.poll(() => renderedWidth(menu)).toBeLessThan(400);
  await expect(selected).toHaveAttribute('aria-pressed', 'true');
  await expect(selected).toBeFocused();
  await page.setViewportSize({ width: 1220, height: 720 });
  await expect(tiles).toHaveCount(32);
  await expect(selected).toBeFocused();

  await menu.getByRole('button', { name: 'Lists: Pages', exact: true }).click();
  await expect(tiles).toHaveCount(40);
  await expect.poll(() => columns(grid)).toBe(8);
  await expect(pager).toHaveCount(0);

  for (const previousSize of ['Medium', 'Large'] as const) {
    await menu.getByRole('button', { name: `Menu size: ${previousSize}`, exact: true }).click();
    await expect(tiles).toHaveCount(40);
    await expect.poll(() => columns(grid)).toBe(8);
    await menu.getByRole('button', { name: 'Lists: Scroll', exact: true }).click();
    await pager.getByRole('button', { name: 'Go to page 1', exact: true }).click();
    await expect(tiles).toHaveCount(32);
    await menu.getByRole('button', { name: 'Lists: Pages', exact: true }).click();
  }

  await openSection(menu, 'Shops');
  const shopGrid = menu.getByRole('group', { name: 'Shop items', exact: true }).locator('[data-page-list] > div');
  await expect.poll(() => columns(shopGrid)).toBe(8);
});

for (const [size, zoom, position] of [['Small', 0.8, 'Right'], ['Medium', 0.9, 'Left'], ['Large', 1, 'Bottom']] as const) {
  test(`Wide expands My gladiator and Marketplace at ${size} in Scroll and Pages`, async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'Wide applies to the desktop layout.');
    const viewport = { width: 1280, height: 900 };
    await page.setViewportSize(viewport);
    await fixtureCamp(page);
    const settings = await openMenu(page, 'Settings');
    await settings.getByRole('switch', { name: 'Keep the menu open', exact: true }).click();
    await settings.getByRole('radiogroup', { name: 'Menu position', exact: true }).getByRole('radio', { name: position, exact: true }).check();
    await settings.getByRole('radiogroup', { name: 'Menu size', exact: true }).getByRole('radio', { name: size, exact: true }).check();
    const width = widthChoices(settings);

    for (const choice of ['Standard', 'Wide'] as const) {
      await openMenu(page, 'Settings');
      await width.getByRole('radio', { name: choice, exact: true }).check();
      for (const mode of ['Pages', 'Scroll'] as const) {
        await openMenu(page, 'Settings');
        await settings.getByRole('radiogroup', { name: 'Lists', exact: true }).getByRole('radio', { name: mode, exact: true }).check();
        const gladiator = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
        await expect(gladiator.getByRole('region', { name: 'Worn equipment', exact: true })).toBeVisible();
        await expectMenuWidth(gladiator, choice, zoom, viewport.width, position);
        const market = await openMenu(page, 'Marketplace');
        const listings = market.getByRole('list', { name: 'Open listings', exact: true });
        await expect(listings.getByRole('listitem')).toHaveCount(mode === 'Pages' ? 3 : 7);
        await expect(market.getByRole('button', { name: `Lists: ${mode}`, exact: true })).toBeVisible();
        await expectMenuWidth(market, choice, zoom, viewport.width, position);
      }
    }
  });
}

async function expectMenuWidth(menu: Locator, choice: 'Standard' | 'Wide', zoom: number, viewport: number, position: 'Left' | 'Right' | 'Bottom') {
  const box = (await menu.boundingBox())!;
  const expected = (choice === 'Wide' ? 960 : 704) * zoom;
  expect(Math.abs(box.width - expected)).toBeLessThan(2);
  expect(box.x).toBeGreaterThanOrEqual(16);
  expect(viewport - box.x - box.width).toBeGreaterThanOrEqual(16);
  expect(viewport - box.width).toBeGreaterThanOrEqual(240);
  const inset = position === 'Right' ? viewport - box.x - box.width : box.x;
  const expectedInset = position === 'Bottom' ? (viewport - box.width) / 2 : (position === 'Right' ? 78 : 66) * zoom;
  expect(Math.abs(inset - expectedInset)).toBeLessThan(2);
}

test('a 360 px phone keeps the same sheets and 15-tile page with Wide saved', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'This case uses a 360 px touch viewport.');
  await page.setViewportSize({ width: 360, height: 780 });
  await roomyBagCamp(page);

  const inventory = await openMenu(page, 'Inventory and shops');
  const grid = inventory.getByTestId('inventory-grid');
  const tiles = grid.getByRole('button');
  await expect(tiles).toHaveCount(15);
  const standardWidth = await renderedWidth(inventory);
  expect(standardWidth).toBeCloseTo(360, 0);

  // Model a Wide setting saved before the browser entered a touch layout.
  await page.evaluate(key => {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    localStorage.setItem(key, JSON.stringify({ ...saved, width: 'wide' }));
  }, MENU_PREFS_KEY);
  await page.reload();
  await expectOwnerShown(page, 'Aster');
  const settings = await openMenu(page, 'Settings');
  await expect(widthChoices(settings)).toHaveCount(0);
  await expect(settings.getByRole('radiogroup', { name: 'Menu size', exact: true })).toBeVisible();
  await expect(settings.getByRole('radiogroup', { name: 'Lists', exact: true })).toBeVisible();
  for (const label of ['My gladiator', 'Marketplace', 'Inventory and shops']) {
    const sheet = await openMenu(page, label);
    expect(await renderedWidth(sheet)).toBeCloseTo(standardWidth, 0);
    await expect(sheet.getByTestId('sheet-handle')).toBeVisible();
  }
  await expect(tiles).toHaveCount(15);
  await expect.poll(() => columns(grid)).toBe(5);
  await tiles.first().tap();
  const details = inventory.getByRole('region', { name: 'Item details', exact: true });
  await expect(details.getByRole('button', { name: 'Close item card', exact: true })).toBeVisible();
});
