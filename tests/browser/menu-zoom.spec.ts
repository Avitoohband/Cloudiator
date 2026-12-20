import { expect, test, type Locator, type Page } from './fixtures';
import { campReady, openMenu, quietArrivals, touchLayout } from './shell-helpers';
import { openSection } from './section-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
test.use({ menuPrefs: { lists: 'pages', size: 'medium' } });
test.skip(production, 'These geometry checks use the development fixture camp.');

async function camp(page: Page) {
  await quietArrivals(page.context());
  await page.goto('/game/?mode=fixture&bag=demo');
  await campReady(page);
}
async function medium(page: Page, title: string) {
  const menu = await openMenu(page, title);
  await expect(menu).toHaveAttribute('data-menu-size', 'medium');
  await expect(menu.getByRole('button', { name: 'Lists: Pages', exact: true })).toBeVisible();
  return menu;
}
const centre = async (element: Locator) => {
  const box = (await element.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('Medium Pages: the phone page-dots scrub bubble and finger follow the pointer (menus review I1)', async ({ page }, info) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await camp(page);
  const menu = await medium(page, 'Gladiators');
  const bar = menu.getByRole('navigation', { name: 'Pages', exact: true });
  const row = bar.locator('[data-page-dots]');
  const at = await centre(bar.getByRole('button', { name: 'Go to page 4', exact: true }));
  const touch = info.project.name === 'mobile' ? await page.context().newCDPSession(page) : null;
  if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
  else { await page.mouse.move(at.x, at.y); await page.mouse.down(); }
  try {
    await expect(row).toHaveAttribute('data-scrubbing', '');
    const point = { x: at.x + 11, y: at.y };
    if (touch) await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] });
    else await page.mouse.move(point.x, point.y);
    const bubble = row.getByRole('tooltip');
    await expect(bubble).toHaveAttribute('data-scrub', '');
    await expect.poll(async () => Math.abs((await centre(bubble)).x - point.x)).toBeLessThan(2);
    const finger = row.locator(':scope > span[aria-hidden="true"]').last();
    await expect.poll(async () => Math.abs((await centre(finger)).x - point.x)).toBeLessThan(2);
  } finally {
    if (touch) { await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await touch.detach(); }
    else await page.mouse.up();
  }
});

test('Medium Pages: phone inventory and shop cards align with the grid and visible menu bottom (menus review I1)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await camp(page);
  const menu = await medium(page, 'Inventory and shops');
  for (const section of ['Inventory', 'Shops']) {
    await openSection(menu, section);
    const grid = section === 'Inventory' ? menu.getByTestId('inventory-grid') : menu.getByRole('group', { name: 'Shop items', exact: true });
    await grid.getByRole('button').first().click();
    const card = menu.getByRole('region', { name: section === 'Inventory' ? 'Item details' : 'Offer details', exact: true });
    const anchor = section === 'Inventory' ? grid.locator('xpath=../..') : grid;
    const body = menu.getByTestId('menu-body');
    await expect(card).toBeVisible();
    // The card starts at the grid's top, so it lies over nothing above the grid (the chips, the search). Task 7 fix round 1: since the taller
    // section strip (2.0.4 part 3) the grid's top on this short sheet is nearer the bottom than the card's 120 px floor, and the menu scrolls
    // up once as the card opens instead of the card climbing over the chips.
    await expect.poll(async () => {
      const [sheet, start, view] = await Promise.all([card.boundingBox(), anchor.boundingBox(), body.boundingBox()]);
      return Math.abs(sheet!.y - Math.max(start!.y, view!.y));
    }).toBeLessThan(2);
    expect((await card.boundingBox())!.height).toBeGreaterThanOrEqual(120 * 0.9 - 1); // the floor, at Medium's 0.9 zoom
    await expect.poll(async () => {
      const [sheet, view] = await Promise.all([card.boundingBox(), body.boundingBox()]);
      return Math.abs(sheet!.y + sheet!.height - view!.y - view!.height);
    }).toBeLessThan(2);
    await card.getByRole('button', { name: /Close .* card/ }).click();
  }
});

test('Medium Pages: the phone worn-equipment sheet starts at the menu body (menus review I1)', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await camp(page);
  const menu = await openSection(await medium(page, 'My gladiator'), 'Worn equipment');
  await menu.getByRole('button', { name: /^Weapon:/ }).click();
  const picker = menu.getByRole('dialog', { name: 'Change Weapon', exact: true });
  await expect(picker).toBeVisible();
  await expect.poll(async () => Math.abs((await picker.boundingBox())!.y - (await menu.getByTestId('menu-body').boundingBox())!.y)).toBeLessThan(2);
});

test('Medium Pages: the worn-equipment caret points at its slot centre (menus review I1)', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await camp(page);
  test.skip(await touchLayout(page), 'The caret is the pointer layout.');
  const menu = await openSection(await medium(page, 'My gladiator'), 'Worn equipment');
  const slot = menu.getByRole('button', { name: /^Weapon:/ });
  await slot.click();
  const picker = menu.getByRole('dialog', { name: 'Change Weapon', exact: true });
  await expect(picker).toBeVisible();
  await expect.poll(async () => {
    const target = await centre(slot);
    const caret = await picker.evaluate(element => element.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(element, '::before').left) * 0.9);
    return Math.abs(caret - target.x);
  }).toBeLessThan(2);
});

test('Medium Pages: the inventory page size matches its drawn columns across the container boundary (menus review I1)', async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 900 });
  await camp(page);
  const menu = await medium(page, 'Inventory and shops');
  const grid = menu.getByTestId('inventory-grid');
  const compact = await touchLayout(page);
  // Probe the actual CSS container-query boundary while retaining the real scaled menu, grid and observer.
  // 2.0.4 part 3 (Decision 1): in the framed window Size zooms the body, not the panel, and the panel has no side borders, so the panel's
  // width that gives the body the same local width as a 390 or 420 px zoomed panel did is (width - 2) x the zoom. The sheet keeps its zoom.
  for (const width of compact ? [390] : [390, 420]) {
    await menu.evaluate((element, value) => {
      const framed = element.closest('[data-menu-window]') && getComputedStyle(element.closest('[data-menu-window]')!).display !== 'contents';
      (element as HTMLElement).style.width = framed ? `${(value - 2) * 0.9}px` : `${value}px`;
    }, width);
    const columns = compact || width === 390 ? 5 : 6;
    await expect.poll(() => grid.evaluate(element => getComputedStyle(element).gridTemplateColumns.split(/\s+/).length)).toBe(columns);
    await expect(grid.getByRole('button')).toHaveCount(columns === 5 ? 15 : 16);
    await expect(grid.locator(':scope > *')).toHaveCount(columns === 5 ? 15 : 18);
    const bar = menu.getByRole('navigation', { name: 'Pages', exact: true });
    if (columns === 5) await expect(bar).toContainText('Page 1 of 2');
    else await expect(bar).toHaveCount(0);
  }
});
