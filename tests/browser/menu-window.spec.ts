import { expect, test, type Locator, type Page } from './fixtures';
import { MENU_PREFS_KEY } from '../../src/features/shell/menu-prefs';
import { cornerChip, menuDialog, openMenu, quietArrivals, revealRail } from './shell-helpers';

// 2.0.4 part 3, Task 1 (Decision 1): an open menu is a framed window under the corner chip row, with its own rail, over a veil. The fixture
// camp only (the production run refuses it), on the desktop project (the pointer layout).

const production = process.env.PLAYWRIGHT_STATIC === 'true';
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const frame = (page: Page) => page.locator('[data-menu-window]');
const windowRail = (page: Page) => frame(page).getByTestId('menu-rail');
/** Waits for the window's opening pop (and any slide of the panel) to end, so its box is where it stays. */
const settled = (page: Page) => frame(page).evaluate(el => Promise.allSettled(el.getAnimations().map(animation => animation.finished)).then(() => undefined));
const savePrefs = (page: Page, prefs: object) => page.addInitScript(([key, value]) => localStorage.setItem(key, value), [MENU_PREFS_KEY, JSON.stringify(prefs)] as const);

test.describe('the framed menu window', () => {
  test.skip(production, 'The fixture camp is deliberately unavailable in production.');
  test.beforeEach(async ({ context }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'The framed window is the pointer layout.');
    await quietArrivals(context);
  });

  test('window_is_1112_by_640_under_the_chip', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/game/?mode=fixture');
    await openMenu(page, 'Schedule');
    await settled(page);
    const box = await boxOf(frame(page));
    const chip = await boxOf(cornerChip(page));
    expect(Math.abs(box.width - 1112), `the window's width ${box.width}`).toBeLessThanOrEqual(1);
    expect(box.height).toBeLessThanOrEqual(640);
    expect(box.y, 'the window starts under the corner chip').toBeGreaterThanOrEqual(chip.y + chip.height);
    // The design's 1112 x 640 at 1280 x 720: with only the chip row above it (no notice in this camp), it starts 12 px under the chip and is
    // the full 640 px tall, 12 px from the bottom edge.
    expect(Math.abs(box.y - (chip.y + chip.height + 12)), `the window's top ${box.y}`).toBeLessThanOrEqual(1);
    expect(Math.abs(box.height - 640), `the window's height ${box.height}`).toBeLessThanOrEqual(1);
    // Centred.
    expect(Math.abs(box.x + box.width / 2 - 640)).toBeLessThanOrEqual(1);
  });

  test('window_never_covers_the_chip', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 600 });
    await page.goto('/game/?mode=fixture');
    await openMenu(page, 'Inventory and shops');
    await settled(page);
    let box = await boxOf(frame(page));
    let chip = await boxOf(cornerChip(page));
    expect(box.y).toBeGreaterThanOrEqual(chip.y + chip.height);
    expect(box.y + box.height).toBeLessThanOrEqual(600);

    // Wide at 1366 x 768: 1342 px wide (12 px gutters), still under the chip and inside the window; the body scrolls inside.
    await savePrefs(page, { width: 'wide' });
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.goto('/game/?mode=fixture');
    const inventory = await openMenu(page, 'Inventory and shops');
    await settled(page);
    box = await boxOf(frame(page));
    chip = await boxOf(cornerChip(page));
    expect(Math.abs(box.width - 1342), `the Wide window's width ${box.width}`).toBeLessThanOrEqual(1);
    expect(box.y).toBeGreaterThanOrEqual(chip.y + chip.height);
    expect(box.y + box.height).toBeLessThanOrEqual(768);
    const body = inventory.getByTestId('menu-body');
    expect(await body.evaluate(el => el.scrollHeight > el.clientHeight), 'the Inventory body scrolls inside the window').toBe(true);
  });

  test('short_window_with_notices', async ({ page }) => {
    // Review Focus 10 (fix round 1): on a short screen the notices under the chip never squeeze the window. It keeps 280 px, under the chip
    // and inside the screen; the notices column ends 12 px above it and scrolls.
    await page.setViewportSize({ width: 1280, height: 380 });
    await page.goto('/game/?mode=fixture&signin=cancelled');
    const notice = page.getByRole('status').filter({ hasText: 'Google sign-in was canceled' });
    await expect(notice).toBeVisible();
    await openMenu(page, 'Schedule');
    await settled(page);
    const box = await boxOf(frame(page));
    const chip = await boxOf(cornerChip(page));
    expect(box.height, `the window's height ${box.height}`).toBeGreaterThanOrEqual(279);
    expect(box.y).toBeGreaterThanOrEqual(chip.y + chip.height + 11);
    expect(box.y + box.height, 'inside the screen, 12 px from its bottom').toBeLessThanOrEqual(380 - 11);
    const column = page.locator('[data-notices]');
    const notices = await column.evaluate(el => ({ bottom: el.getBoundingClientRect().bottom, scrolls: el.scrollHeight > el.clientHeight, overflow: getComputedStyle(el).overflowY }));
    expect(notices.bottom, 'the notices end above the window').toBeLessThanOrEqual(box.y - 11);
    expect(notices.scrolls, 'the notices scroll in their room').toBe(true);
    expect(notices.overflow).toBe('auto');
  });

  test('one_rail_at_a_time', async ({ page }) => {
    await page.goto('/game/?mode=fixture');
    await expect(page.getByTestId('menu-rail')).toHaveCount(1);
    await expect(page.locator('[data-menu-window] [data-testid="menu-rail"]')).toHaveCount(0);
    await openMenu(page, 'Schedule');
    // One rail and one "Game menus", both inside the window (the edge rail is not rendered while a menu is open).
    await expect(page.getByTestId('menu-rail')).toHaveCount(1);
    await expect(page.getByRole('navigation', { name: 'Game menus' })).toHaveCount(1);
    await expect(windowRail(page)).toHaveCount(1);
    await expect(frame(page).getByRole('navigation', { name: 'Game menus' })).toHaveCount(1);
    await expect(windowRail(page).getByRole('button', { name: 'Schedule', exact: true })).toHaveAttribute('aria-current', 'page');
    // The window's rail swaps the menu and keeps the window open.
    await windowRail(page).getByRole('button', { name: 'Arena', exact: true }).click();
    await expect(menuDialog(page, 'Arena')).toBeVisible();
    await expect(menuDialog(page, 'Schedule')).toBeHidden();
    await expect(windowRail(page).getByRole('button', { name: 'Arena', exact: true })).toHaveAttribute('aria-current', 'page');
    await windowRail(page).getByRole('button', { name: 'Arena', exact: true }).click();
    await expect(menuDialog(page, 'Arena')).toBeVisible();
    await expect(windowRail(page).getByRole('button', { name: 'Arena', exact: true })).toHaveAttribute('aria-current', 'page');
    await expect(windowRail(page).locator('[aria-current="page"]')).toHaveCount(1);
  });

  test('rail_collapses_between_701_and_1010', async ({ page }) => {
    await page.setViewportSize({ width: 900, height: 720 });
    await page.goto('/game/?mode=fixture');
    await openMenu(page, 'Schedule');
    await settled(page);
    expect(Math.abs((await boxOf(windowRail(page))).width - 66)).toBeLessThanOrEqual(1);
    const schedule = windowRail(page).getByRole('button', { name: 'Schedule', exact: true });
    await expect(schedule).toHaveAttribute('title', 'Schedule');
    await expect(schedule.getByText('Schedule', { exact: true })).toBeHidden();
    // The header's figures give way to the menu's name.
    await expect(menuDialog(page, 'Schedule').locator('[data-header-facts]')).toBeHidden();
    await openMenu(page, 'Results');
    await expect(menuDialog(page, 'Results')).toBeVisible();
  });

  test('window_preferences', async ({ page }) => {
    // Place right: the rail is right of the panel (pinned, so the edge rail that opens it shows on the right edge).
    await savePrefs(page, { place: 'right', pinned: true });
    await page.goto('/game/?mode=fixture');
    let menu = await openMenu(page, 'Schedule');
    await settled(page);
    let rail = await boxOf(windowRail(page));
    let panel = await boxOf(menu);
    expect(rail.x, 'the rail on the right').toBeGreaterThanOrEqual(panel.x + panel.width - 1);

    // Place bottom: the rail is a row under the panel.
    await savePrefs(page, { place: 'bottom', pinned: true });
    await page.goto('/game/?mode=fixture');
    menu = await openMenu(page, 'Schedule');
    await settled(page);
    rail = await boxOf(windowRail(page));
    panel = await boxOf(menu);
    expect(rail.y, 'the rail under the panel').toBeGreaterThanOrEqual(panel.y + panel.height - 1);
    expect(rail.width).toBeGreaterThan(rail.height);

    // Pinned still reveals the edge rail while no menu is open.
    await savePrefs(page, { pinned: true, place: 'left' });
    await page.goto('/game/?mode=fixture');
    await expect(page.getByTestId('menu-rail')).toHaveAttribute('data-revealed', 'true');
    await expect(page.locator('[data-menu-window]')).toBeHidden();

    // Size S, M and L zoom the body (0.8, 0.9, 1) while the window stays 1112 px wide; Lists and Menu size are in the window's footer.
    for (const [size, zoom] of [['small', '0.8'], ['medium', '0.9'], ['large', '1']] as const) {
      await savePrefs(page, { size });
      await page.goto('/game/?mode=fixture');
      menu = await openMenu(page, 'Schedule');
      await settled(page);
      expect(await menu.getByTestId('menu-body').evaluate(el => getComputedStyle(el).zoom), `Size ${size}`).toBe(zoom);
      expect(Math.abs((await boxOf(frame(page))).width - 1112)).toBeLessThanOrEqual(1);
    }
    const footer = frame(page).locator('[data-menu-footer]').filter({ visible: true });
    await expect(footer.getByRole('button', { name: /^Lists: (Scroll|Pages)$/ })).toBeVisible();
    await expect(footer.getByRole('button', { name: 'Menu size: Large', exact: true })).toBeVisible();
    await expect(menu.locator('[data-menu-close]')).toBeVisible();
  });

  test('veil_closes_inside_does_not', async ({ page }) => {
    await page.goto('/game/?mode=fixture');
    const schedule = await openMenu(page, 'Schedule');
    await settled(page);
    // A click inside the panel's body keeps the menu open.
    const body = await boxOf(schedule.getByTestId('menu-body'));
    await page.mouse.click(body.x + body.width - 30, body.y + body.height - 20);
    await expect(schedule).toBeVisible();
    // A click on the veil closes it, as a camp click does.
    await expect(page.locator('[data-menu-veil]')).toBeVisible();
    await page.mouse.click(20, 400);
    await expect(schedule).toBeHidden();
    await expect(page.locator('[data-menu-window]')).toBeHidden();
    await expect(page.locator('[data-menu-veil]')).toHaveCount(0);
  });

  test('pixel_icons_and_visitors', async ({ page }) => {
    await page.goto('/game/?mode=fixture');
    await openMenu(page, 'Schedule');
    const buttons = windowRail(page).getByRole('button');
    const count = await buttons.count();
    expect(count).toBeGreaterThan(8);
    for (let index = 0; index < count; index += 1) await expect(buttons.nth(index).locator('[data-menu-art]')).toHaveCount(1);
    // The header shows the menu's icon too.
    await expect(menuDialog(page, 'Schedule').locator('[data-menu-art="schedule"]')).toBeVisible();

    // A visitor's preview sees only the visitor's menus.
    await page.goto('/game/?mode=fixture&as=visitor');
    await revealRail(page);
    const visitor = await page.getByTestId('menu-rail').locator('[data-menu-icon]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-menu-icon')));
    await openMenu(page, 'My gladiator');
    const inWindow = await windowRail(page).locator('[data-menu-icon]').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-menu-icon')));
    expect(inWindow).toEqual(visitor);
    expect(inWindow).not.toContain('schedule');
    expect(inWindow).not.toContain('shop');
  });

  test('reduced_motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/?mode=fixture');
    await openMenu(page, 'Schedule');
    expect(await frame(page).evaluate(el => el.getAnimations().length)).toBe(0);
    expect(await page.locator('[data-menu-veil]').evaluate(el => el.getAnimations().length)).toBe(0);
  });
});
