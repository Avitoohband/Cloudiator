import { randomUUID } from 'node:crypto';
import { expect, test, type Locator, type Page } from './fixtures';
import type { ResultRow } from '../../supabase/functions/_shared/contracts/reads';
import { MENU_PREFS_KEY } from '../../src/features/shell/menu-prefs';
import { emptyWorld, routeLiveReads } from './live-routes';
import { campReady, closeMenu, openMenu, quietArrivals } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const rows = (menu: Locator) => menu.locator('[data-page-row]');
const pageBar = (menu: Locator) => menu.getByRole('navigation', { name: 'Pages', exact: true });
async function openCamp(page: Page) {
  await quietArrivals(page.context());
  await page.goto('/game/?mode=fixture');
  await campReady(page);
}
const height = (menu: Locator) => menu.evaluate(element => element.getBoundingClientRect().height);
/** 2.0.4 part 3 (Decision 1): in the framed window the panel fills the window, and Size zooms its body (and footer) instead. */
const bodyZoom = (menu: Locator) => menu.getByTestId('menu-body').evaluate(element => getComputedStyle(element).zoom);

test.describe('new menu preferences', () => {
  test.skip(production, 'The fixture camp needs development transport.');
  test.use({ menuPrefs: null });

  test('a new player gets Scroll and Medium: one scrolling Gladiators list with no page bar (menus 2.0)', async ({ page }) => {
    await openCamp(page);
    const menu = await openMenu(page, 'Gladiators');
    await expect(menu).toHaveAttribute('data-menu-size', 'medium');
    await expect(menu.getByRole('button', { name: 'Lists: Scroll', exact: true })).toHaveText('≡');
    await expect(menu.getByRole('button', { name: 'Menu size: Medium', exact: true })).toHaveText('M');
    await expect(rows(menu)).toHaveCount(50);
    await expect(pageBar(menu)).toHaveCount(0);
    await expect(menu.locator('[data-page-dots]')).toHaveCount(0);
    await expect(menu.getByRole('combobox', { name: 'Rows per page' })).toHaveCount(0);
    expect(await menu.getByTestId('menu-body').evaluate(element => element.scrollHeight > element.clientHeight)).toBe(true);
  });
});

test.describe('menu choices in the footer and Settings', () => {
  test.skip(production, 'These checks need the fixture camp or routed development reads.');
  test.use({ menuPrefs: { lists: 'scroll', size: 'medium' } });

  // 2.0.4 part 3 (Decision 1): Lists and Size moved from the header to the footer, names unchanged; on a desktop the panel fills the framed
  // window (its height no longer follows Size, 540 or 440 px before), and Size zooms the body: 0.9 at Medium, 0.8 at Small.
  test('the footer buttons switch Scroll to Pages and the size, and Settings shows the same choices (menus 2.0)', async ({ page }, info) => {
    const desktop = info.project.name === 'desktop';
    if (desktop) await page.setViewportSize({ width: 1280, height: 900 });
    await openCamp(page);
    const menu = await openMenu(page, 'Gladiators');
    await expect(rows(menu)).toHaveCount(50);
    const windowHeight = desktop ? await height(menu) : 0;
    if (desktop) expect(await bodyZoom(menu)).toBe('0.9');
    await expect(menu.locator('[data-menu-footer]').getByRole('button', { name: 'Lists: Scroll', exact: true })).toBeVisible();
    await expect(menu.locator('[data-menu-footer]').getByRole('button', { name: 'Menu size: Medium', exact: true })).toBeVisible();
    await menu.getByRole('button', { name: 'Lists: Scroll', exact: true }).click();
    await expect(menu.getByRole('button', { name: 'Lists: Pages', exact: true })).toHaveText('▤');
    await expect(rows(menu)).toHaveCount(7);
    await expect(pageBar(menu)).toBeVisible();
    await menu.getByRole('button', { name: 'Menu size: Medium', exact: true }).click();
    await expect(menu).toHaveAttribute('data-menu-size', 'large');

    const settings = await openMenu(page, 'Settings');
    const lists = settings.getByRole('radiogroup', { name: 'Lists', exact: true });
    const size = settings.getByRole('radiogroup', { name: 'Menu size', exact: true });
    await expect(lists.getByRole('radio', { name: 'Pages', exact: true })).toBeChecked();
    await expect(size.getByRole('radio', { name: 'Large', exact: true })).toBeChecked();
    await lists.getByRole('radio', { name: 'Scroll', exact: true }).check();
    await size.getByRole('radio', { name: 'Small', exact: true }).check();
    await expect(settings.getByRole('button', { name: 'Lists: Scroll', exact: true })).toBeVisible();
    await expect(settings.getByRole('button', { name: 'Menu size: Small', exact: true })).toBeVisible();
    const again = await openMenu(page, 'Gladiators');
    await expect(again).toHaveAttribute('data-menu-size', 'small');
    await expect(rows(again)).toHaveCount(50);
    if (desktop) {
      expect(await bodyZoom(again)).toBe('0.8');
      expect(Math.abs(await height(again) - windowHeight)).toBeLessThan(3);
    }
    await expect(pageBar(again)).toHaveCount(0);
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!), MENU_PREFS_KEY))
      .toMatchObject({ lists: 'scroll', size: 'small' });
    await page.reload(); await campReady(page);
    const remembered = await openMenu(page, 'Gladiators');
    await expect(remembered).toHaveAttribute('data-menu-size', 'small');
    await expect(remembered.getByRole('button', { name: 'Lists: Scroll', exact: true })).toBeVisible();
  });

  test('Results in Scroll mode loads older results at the end of the list (menus 2.0)', async ({ page, context }) => {
    const now = Date.now();
    const recent: ResultRow[] = Array.from({ length: 60 }, (_, i) => {
      const settledAtMs = now - (i + 5) * 60_000;
      return { gladiatorId: randomUUID(), name: `Menus Walker ${i + 1}`, summary: { activityId: randomUUID(),
        resolvedKind: 'arena', result: 'victory', success: true, settledAtMs,
        replayExpiry: { state: 'available', expiresAtMs: settledAtMs + 7 * 86_400_000 } } };
    });
    await quietArrivals(context);
    const live = await routeLiveReads(context, { world: emptyWorld(now), recent });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Results');
    const list = menu.getByRole('list', { name: 'Recent results', exact: true });
    await expect(list.getByRole('listitem')).toHaveCount(50, { timeout: 45_000 });
    await expect(pageBar(menu)).toHaveCount(0);
    // The development server's double mount may read the first batch twice; what matters is that no older batch is read before the end scrolls into view.
    const older = () => live.requests.filter(request => request.table === 'recent_results' && request.query.get('or'));
    expect(older()).toHaveLength(0);
    live.delay('recent_results', 600);
    await menu.getByTestId('menu-body').evaluate(element => { element.scrollTop = element.scrollHeight; });
    await expect(list.getByRole('listitem')).toHaveCount(60, { timeout: 15_000 });
    await expect(list.getByRole('listitem').last()).toContainText('Menus Walker 60');
    expect(older()).toHaveLength(1);
    expect(older()[0].query.get('or')).toContain('reveal_at_ms.lt.');
    await expect(pageBar(menu)).toHaveCount(0);
  });
});

test.describe('small phone menus', () => {
  test.skip(production, 'The fixture camp needs development transport.');
  test.use({ menuPrefs: { lists: 'scroll', size: 'small' } });

  // 2.0.4 part 3 (Decision 1): the header holds the title, ☰ Menu and ×; Lists and Size moved to the footer. Each row keeps its controls
  // on one line inside the phone, and the title is not cut.
  test('Small on a 360 px phone keeps the title, Menu and × on one line, and Lists and Size on one footer line (menus 2.0)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    // The longest menu title is the narrow-header regression, rather than the shorter Gladiators label.
    const menu = await openMenu(page, 'Inventory and shops');
    const title = menu.getByTestId('menu-title');
    await expect(title).toContainText('Inventory and shops');
    const oneLine = async (first: Locator, controls: Locator[]) => {
      const boxes = await Promise.all([first, ...controls].map(control => control.boundingBox()));
      expect(boxes.every(Boolean)).toBe(true);
      const firstBox = boxes[0]!;
      for (let i = 1; i < boxes.length; i++) {
        const box = boxes[i]!;
        expect(firstBox.y + firstBox.height / 2).toBeGreaterThanOrEqual(box.y);
        expect(firstBox.y + firstBox.height / 2).toBeLessThanOrEqual(box.y + box.height);
        expect(box.x + box.width).toBeLessThanOrEqual(360);
        expect(boxes[i - 1]!.x + boxes[i - 1]!.width).toBeLessThanOrEqual(box.x + 1);
      }
    };
    await oneLine(title, [menu.getByRole('button', { name: 'Menu', exact: true }), menu.getByRole('button', { name: 'Close', exact: true })]);
    const footer = menu.locator('[data-menu-footer]');
    await oneLine(footer.getByRole('button', { name: 'Lists: Scroll', exact: true }), [footer.getByRole('button', { name: 'Menu size: Small', exact: true })]);
    expect(await title.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(await menu.evaluate(element => getComputedStyle(element).zoom)).toBe('0.8');
  });

  // 2.0.6 (Task 5): the sheet's height no longer follows Size (48dvh at Small before); "Menus open" decides it, and Size only the text.
  test('a phone sheet opens at half screen whatever the size and its handle expands it for the visit (menus 2.0, 2.0.6)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await openCamp(page);
    let menu = await openMenu(page, 'Gladiators');
    const expectHeight = async (fraction: number) => expect(Math.abs(await height(menu) - 780 * fraction)).toBeLessThan(3);
    await expectHeight(0.62);
    await menu.getByTestId('sheet-handle').click();
    await expect(menu).toHaveAttribute('data-sheet-expanded', '');
    const expanded = await height(menu);
    expect(expanded).toBeGreaterThan(780 * 0.62);
    expect(await page.evaluate(key => JSON.parse(localStorage.getItem(key)!).size, MENU_PREFS_KEY)).toBe('small');
    await closeMenu(page); menu = await openMenu(page, 'Gladiators');
    await expect(menu).not.toHaveAttribute('data-sheet-expanded', '');
    await expectHeight(0.62);

    await menu.getByRole('button', { name: 'Menu size: Small', exact: true }).click();
    await expect(menu).toHaveAttribute('data-menu-size', 'medium');
    await expectHeight(0.62);
    const handle = (await menu.getByTestId('sheet-handle').boundingBox())!;
    const x = handle.x + handle.width / 2, y = handle.y + handle.height / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x, y - 70, { steps: 5 }); await page.mouse.up();
    await expect(menu).toHaveAttribute('data-sheet-expanded', '');
    expect(Math.abs(await height(menu) - expanded)).toBeLessThan(3);
    await menu.getByRole('button', { name: 'Menu size: Medium', exact: true }).click();
    await closeMenu(page); menu = await openMenu(page, 'Gladiators');
    await expect(menu).toHaveAttribute('data-menu-size', 'large');
    // Large is a text size now: a paged menu no longer opens tall by it.
    await expectHeight(0.62);

    // A short menu's handle expands to the same tall height.
    const settings = await openMenu(page, 'Settings');
    await expect(settings).toHaveAttribute('data-menu-size', 'large');
    expect(Math.abs(await height(settings) - 780 * 0.62)).toBeLessThan(3);
    await settings.getByRole('button', { name: 'Menu size: Large', exact: true }).click();
    expect(Math.abs(await height(settings) - 780 * 0.62)).toBeLessThan(3);
    const settingsHandle = settings.getByTestId('sheet-handle');
    await expect(settingsHandle).toHaveAttribute('aria-hidden', 'true');
    await settingsHandle.click();
    await expect(settings).toHaveAttribute('data-sheet-expanded', '');
    expect(Math.abs(await height(settings) - expanded)).toBeLessThan(3);
    // Keyboard users choose the size with the named footer button; the decorative handle has no tab stop.
    const sizeButton = settings.getByRole('button', { name: 'Menu size: Small', exact: true });
    await sizeButton.focus(); await page.keyboard.press('Enter');
    await expect(settings.getByRole('button', { name: 'Menu size: Medium', exact: true })).toBeFocused();
  });
});

// 2.0.6 (Task 5): "Menus open: Half screen / Full screen" in Settings decides the height of a phone's sheet; S, M and L only the text.
test.describe('Menus open: half or full screen on a phone', () => {
  test.skip(production, 'The fixture camp needs development transport.');
  test.use({ menuPrefs: { lists: 'scroll', size: 'medium', phoneSheet: 'half' }, viewport: { width: 384, height: 646 } });
  const HALF = 646 * 0.62;
  const near = async (menu: Locator, expected: number) => expect(Math.abs(await height(menu) - expected)).toBeLessThan(2);
  const isTall = async (menu: Locator) => expect(await height(menu)).toBeGreaterThan(HALF + 40);
  const saved = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key)!), MENU_PREFS_KEY);

  test('Full screen grows the open Settings sheet at once, and every menu opens tall, also after a reload', async ({ page }) => {
    await openCamp(page);
    const settings = await openMenu(page, 'Settings');
    await near(settings, HALF);
    const row = settings.getByRole('radiogroup', { name: 'Menus open', exact: true });
    await expect(row.getByRole('radio', { name: 'Half screen', exact: true })).toBeChecked();
    await expect(settings.getByText('How a menu first opens on this phone. You can still drag it.', { exact: true })).toBeVisible();
    await row.getByRole('radio', { name: 'Full screen', exact: true }).check();
    await expect.poll(() => height(settings)).toBeGreaterThan(HALF + 40);
    expect(await saved(page)).toMatchObject({ phoneSheet: 'full' });
    await closeMenu(page);
    let mine = await openMenu(page, 'My gladiator');
    await isTall(mine);
    await closeMenu(page);
    mine = await openMenu(page, 'My gladiator');
    await isTall(mine);
    await page.reload(); await campReady(page);
    mine = await openMenu(page, 'My gladiator');
    await isTall(mine);
    await closeMenu(page);
    await isTall(await openMenu(page, 'Settings'));
  });

  test('Half screen opens at 62dvh, the handle makes it tall for that visit only', async ({ page }) => {
    await openCamp(page);
    let mine = await openMenu(page, 'My gladiator');
    await near(mine, HALF);
    await mine.getByTestId('sheet-handle').click();
    await expect(mine).toHaveAttribute('data-sheet-expanded', '');
    await isTall(mine);
    await closeMenu(page);
    mine = await openMenu(page, 'My gladiator');
    await near(mine, HALF);
    expect(await saved(page)).toMatchObject({ phoneSheet: 'half' });
  });

  test('choosing Half while the sheet is tall by preference shrinks it at once', async ({ page }) => {
    await openCamp(page);
    const settings = await openMenu(page, 'Settings');
    const row = settings.getByRole('radiogroup', { name: 'Menus open', exact: true });
    await row.getByRole('radio', { name: 'Full screen', exact: true }).check();
    await expect.poll(() => height(settings)).toBeGreaterThan(HALF + 40);
    await row.getByRole('radio', { name: 'Half screen', exact: true }).check();
    await expect.poll(async () => Math.abs(await height(settings) - HALF)).toBeLessThan(2);
  });

  test('with Half screen, Small, Medium and Large give one sheet height and different text sizes', async ({ page }) => {
    await openCamp(page);
    const menu = await openMenu(page, 'Gladiators');
    const zooms: string[] = [];
    for (const size of ['large', 'small', 'medium']) {
      await menu.getByRole('button', { name: /^Menu size: / }).click();
      await expect(menu).toHaveAttribute('data-menu-size', size);
      await near(menu, HALF);
      zooms.push(await menu.evaluate(element => getComputedStyle(element).zoom));
    }
    expect(new Set(zooms).size).toBe(3);
  });

  test('a new device that picks Large stays at half screen', async ({ page }) => {
    await page.context().addInitScript(() => { try { localStorage.removeItem('cloudiator.menu.v1'); } catch { /* ignore */ } });
    await openCamp(page);
    const menu = await openMenu(page, 'Gladiators');
    await menu.getByRole('button', { name: 'Menu size: Medium', exact: true }).click();
    await expect(menu).toHaveAttribute('data-menu-size', 'large');
    await near(menu, HALF);
    expect(await saved(page)).toMatchObject({ size: 'large', phoneSheet: 'half' });
  });
});

test.describe('Menus open with storage blocked', () => {
  test.skip(production, 'The fixture camp needs development transport.');
  test.use({ menuPrefs: null, viewport: { width: 384, height: 646 } });

  test('the menus open at half and nothing throws', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } });
    });
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture');
    await campReady(page);
    const mine = await openMenu(page, 'My gladiator');
    expect(Math.abs(await height(mine) - 646 * 0.62)).toBeLessThan(2);
    const settings = await openMenu(page, 'Settings');
    await expect(settings.getByRole('radiogroup', { name: 'Menus open', exact: true }).getByRole('radio', { name: 'Half screen', exact: true })).toBeChecked();
    expect(errors).toEqual([]);
  });
});
