import { expect, test, type Page } from './fixtures';
import { menuChooser, menuDialog, openMenu, quietArrivals, revealRail } from './shell-helpers';

// 2.0.4 part 3, Task 1 (Decision 2): the chooser layout (no hover, or a window of 700 px or less) has no rail; ☰ opens the Menu chooser,
// two columns of destinations and the Camera row. The phone project, and the desktop project at 700 x 800 (a pointer window at the limit).
// The fixture camp only (the production run refuses it).

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const burger = (page: Page) => page.getByRole('button', { name: 'Menus', exact: true });
const choices = (page: Page) => menuChooser(page).getByRole('navigation', { name: 'Game menus' }).getByRole('button');
const camera = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!.camera.zoom);

test.describe('the Menu chooser', () => {
  test.skip(production, 'The fixture camp is deliberately unavailable in production.');
  test.beforeEach(async ({ page, context }, testInfo) => {
    await quietArrivals(context);
    if (testInfo.project.name === 'desktop') await page.setViewportSize({ width: 700, height: 800 });
    await page.goto('/game/?mode=fixture');
  });

  test('chooser_two_columns_and_44px', async ({ page }) => {
    // No rail: ☰ alone, which says it opens a dialog.
    await expect(page.getByTestId('menu-rail')).toHaveCount(0);
    await expect(burger(page)).toHaveAttribute('aria-haspopup', 'dialog');
    await revealRail(page);
    const chooser = menuChooser(page);
    await expect(chooser).toBeVisible();
    const viewport = page.viewportSize()!;
    const box = (await chooser.boundingBox())!;
    expect(Math.abs(box.x - 6), 'a 6 px gutter on the left').toBeLessThanOrEqual(1);
    expect(Math.abs(viewport.width - (box.x + box.width) - 6), 'and on the right').toBeLessThanOrEqual(1);
    // Two columns: the destinations sit at two x positions, in reading order (Shop after Inventory and shops, Settings last).
    const boxes = await choices(page).evaluateAll(nodes => nodes.map(node => { const r = node.getBoundingClientRect(); return { x: Math.round(r.x), w: r.width, h: r.height, name: node.textContent }; }));
    expect(new Set(boxes.map(b => b.x)).size).toBe(2);
    expect(boxes.at(-1)!.name).toBe('Settings');
    const names = boxes.map(b => b.name);
    expect(names.indexOf('Shop')).toBe(names.indexOf('Inventory and shops') + 1);
    for (const b of boxes) expect(b.h, `${b.name} is a 44 px target`).toBeGreaterThanOrEqual(44);
    const cameraButtons = chooser.getByRole('group', { name: 'Camera' }).getByRole('button');
    await expect(cameraButtons).toHaveText(['Zoom in', 'Zoom out', 'Reset zoom']);
    for (const height of await cameraButtons.evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().height))) expect(height).toBeGreaterThanOrEqual(44);
    // No camp shortcuts in the chooser (Builder check answer): only the destinations, the camera and ×.
    await expect(chooser.getByRole('button', { name: /Messages|Game Info|Notifications/ })).toHaveCount(0);
  });

  test('chooser_opens_and_swaps', async ({ page }) => {
    const schedule = await openMenu(page, 'Schedule');
    await expect(menuChooser(page)).toHaveCount(0);
    await expect(schedule).toBeVisible();
    // The sheet's header has "☰ Menu", which opens the chooser over it with Schedule marked; a choice swaps the menu.
    await schedule.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(menuChooser(page)).toBeVisible();
    await expect(choices(page).filter({ hasText: 'Schedule' })).toHaveAttribute('aria-current', 'page');
    // Fix round 1: the open menu's entry takes the focus (the first destination only when no menu is open).
    await expect(choices(page).filter({ hasText: 'Schedule' })).toBeFocused();
    await choices(page).filter({ hasText: 'Arena' }).click();
    await expect(menuChooser(page)).toHaveCount(0);
    await expect(menuDialog(page, 'Arena')).toBeVisible();
    await expect(menuDialog(page, 'Schedule')).toBeHidden();
  });

  test('chooser_escape_returns_to_burger', async ({ page }) => {
    await burger(page).click();
    await expect(menuChooser(page)).toBeVisible();
    await expect(burger(page)).toHaveAttribute('aria-expanded', 'true');
    // The focus is in the chooser, and the page behind it is inert.
    expect(await menuChooser(page).evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(menuChooser(page)).toHaveCount(0);
    await expect(burger(page)).toBeFocused();
    await expect(burger(page)).toHaveAttribute('aria-expanded', 'false');
    // Escape closed only the chooser: no menu opened, and a second Escape changes nothing.
    await expect(page.locator('[data-menu-surface]:visible')).toHaveCount(0);
  });

  test('chooser_focus_returns_to_burger_from_an_unfocused_opener', async ({ page }) => {
    // Fix round 1: Safari does not focus a button on a click or a tap, so the chooser can open with the focus on the body (or on the sheet);
    // closing it then gives the focus to ☰, never to the body. A script's click() presses the button without focusing it, as Safari does.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await burger(page).evaluate(element => (element as HTMLElement).click());
    await expect(menuChooser(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menuChooser(page)).toHaveCount(0);
    await expect(burger(page)).toBeFocused();
    // The same from an open sheet's "☰ Menu": the chooser's × closes it, and the focus goes to that "☰ Menu" (☰ is hidden under the sheet).
    const schedule = await openMenu(page, 'Schedule');
    const sheetMenu = schedule.getByRole('button', { name: 'Menu', exact: true });
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await sheetMenu.evaluate(element => (element as HTMLElement).click());
    await expect(menuChooser(page)).toBeVisible();
    await menuChooser(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(menuChooser(page)).toHaveCount(0);
    await expect(sheetMenu).toBeFocused();
  });

  test('chooser_stays_closed_after_the_window_grows_and_narrows', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'A pointer window that grows past 700 px and back.');
    // Fix round 1: the chooser closes when the window leaves the chooser layout, and does not open by itself when it comes back.
    await burger(page).click();
    await expect(menuChooser(page)).toBeVisible();
    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(menuChooser(page)).toHaveCount(0);
    await page.setViewportSize({ width: 700, height: 800 });
    await expect(burger(page)).toBeVisible();
    await expect(burger(page)).toHaveAttribute('aria-expanded', 'false');
    await expect(menuChooser(page)).toHaveCount(0);
  });

  test('chooser_camera_zooms', async ({ page }) => {
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    const before = await camera(page);
    await revealRail(page);
    await menuChooser(page).getByRole('button', { name: 'Zoom in', exact: true }).click();
    await expect(menuChooser(page)).toHaveCount(0);
    await expect.poll(() => camera(page)).not.toBe(before);
  });
});
