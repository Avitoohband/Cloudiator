import { expect, test, type Locator, type Page } from './fixtures';
import { MENU_PREFS_KEY } from '../../src/features/shell/menu-prefs';
import { cornerChip, expectOwnerShown, menuDialog, railMenus, touchLayout } from './shell-helpers';

// Patch 1.9, Task 5: the menu can be pinned and moved to the left, right or bottom edge (device preference).

type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const rail = (page: Page) => page.getByTestId('menu-rail');
const settings = (page: Page) => menuDialog(page, 'Settings');
const pinSwitch = (page: Page) => settings(page).getByRole('switch', { name: 'Keep the menu open' });
const positions = (page: Page) => settings(page).getByRole('radiogroup', { name: 'Menu position' });
const placeRadio = (page: Page, place: 'Left' | 'Right' | 'Bottom') => positions(page).getByRole('radio', { name: place, exact: true });
const banner = (page: Page) => page.getByTestId('arrival-banner');
const notices = (page: Page) => page.locator('[data-notices]');
/** The Gladiators panel by its element (a card that covers it takes it out of the accessibility tree). */
const gladiatorsPanel = (page: Page) => page.locator('[data-menu-surface="gladiators"]');
const settled = async (locator: Locator) => { await locator.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished))); return locator; };
const shotDir = process.env.TASK_SHOTS;

// Production builds always refuse the fixture preview (next.config.ts), so these cases run in the development suite only.
test.beforeEach(() => { test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The camp harness runs on the fixture preview only.'); });

async function openCamp(page: Page, saved?: string, query = '') {
  if (saved !== undefined) await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [MENU_PREFS_KEY, saved]);
  await page.goto(`/game/?mode=fixture${query}`);
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await expectOwnerShown(page, 'Aster');
}
/** Opens the menu named `label` from the (pinned) rail wherever it is, and returns its panel. */
async function openMenuAt(page: Page, label: string) {
  await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
  await rail(page).getByRole('button', { name: label, exact: true }).click();
  const dialog = menuDialog(page, label);
  await expect(dialog).toBeVisible();
  return dialog;
}
/** Opens Settings from the rail (wherever it is) and returns its panel. */
async function openSettings(page: Page) {
  const rail_ = rail(page);
  if ((await rail_.getAttribute('data-revealed')) !== 'true') {
    const place = (await rail_.getAttribute('data-place')) ?? 'left';
    const size = page.viewportSize()!;
    await page.mouse.move(...(place === 'right' ? [size.width - 3, 500] : place === 'bottom' ? [size.width / 2, size.height - 3] : [2, 400]) as [number, number]);
    await expect(rail_).toHaveAttribute('data-revealed', 'true');
  }
  if (!(await settings(page).isVisible())) await rail(page).getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(settings(page)).toBeVisible();
}
async function choose(page: Page, place: 'left' | 'right' | 'bottom') {
  await openSettings(page);
  await placeRadio(page, (place[0].toUpperCase() + place.slice(1)) as 'Left').check();
  await expect(rail(page)).toHaveAttribute('data-place', place);
}

test.describe('the menu pin and position (pointer layout)', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pin and the position are the pointer layout.'); });

  test('has no pin or position buttons on the rail; Settings holds a Menu section with a switch and Left, Right, Bottom', async ({ page }) => {
    await openCamp(page);
    // The gear is the last rail entry, below the zoom buttons. 2.0.4 part 3 (Decision 1): the edge rail (which has them) is not rendered
    // while a menu is open, so it is read before Settings opens.
    await page.mouse.move(2, 400);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    const gear = await boxOf(rail(page).getByRole('button', { name: 'Settings', exact: true }));
    const reset = await boxOf(rail(page).getByRole('button', { name: 'Reset zoom', exact: true }));
    expect(gear.y).toBeGreaterThan(reset.y);
    await expect(rail(page).getByRole('button', { name: /^(Pin|Unpin) menu$|^Menu position$/ })).toHaveCount(0);
    await openSettings(page);
    await expect(rail(page).getByRole('button', { name: /^(Pin|Unpin) menu$|^Menu position$/ })).toHaveCount(0);
    // Ordered by where the menu goes: Left, Bottom, Right.
    expect(await positions(page).getByRole('radio').evaluateAll(els => els.map(e => (e as HTMLInputElement).value))).toEqual(['left', 'bottom', 'right']);
    await expect(settings(page).getByText('Off: it slides away when you move off it.')).toBeVisible();
    await expect(settings(page).getByText('Saved in this browser. Changes apply at once.')).toBeVisible();
    await expect(settings(page).getByRole('heading', { name: 'Menu', exact: true })).toBeVisible();
    await expect(pinSwitch(page)).not.toBeChecked();
    await expect(positions(page).getByRole('radio')).toHaveCount(3);
    // Task 11: the Names and Titles choices follow in their own section; 2.0 adds Lists (2), Menu size (3) and Menu width (2) under Menu.
    await expect(settings(page).getByRole('radio')).toHaveCount(3 + 2 + 3 + 2 + 6);
    await expect(placeRadio(page, 'Left')).toBeChecked();
  });

  test('keeps the rail shown while pinned, and slides it away again once unpinned', async ({ page }) => {
    await openCamp(page);
    await openSettings(page);
    if (!(await pinSwitch(page).isChecked())) await pinSwitch(page).click();
    await settings(page).getByRole('button', { name: 'Close' }).click();
    await page.mouse.move(640, 360);
    await page.waitForTimeout(700);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    expect((await boxOf(rail(page))).x).toBeGreaterThanOrEqual(0);
    await expect(page.getByTestId('menu-grip')).toHaveCSS('opacity', '0');
    await rail(page).getByRole('button', { name: 'Settings', exact: true }).click();
    await pinSwitch(page).click();
    await settings(page).getByRole('button', { name: 'Close' }).click();
    // The pointer comes onto the rail and leaves it: the usual 300 ms hide.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(30, 400);
    await page.mouse.move(640, 360);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'false');
  });

  test('Right: a rail and panel clear of the chip, the banner and a second notice, with the panel to the rail\'s left', async ({ page }) => {
    await openCamp(page, undefined, '&signin=cancelled');
    await expect(banner(page)).toBeVisible();
    await openSettings(page);
    if (!(await pinSwitch(page).isChecked())) await pinSwitch(page).click();
    await choose(page, 'right');
    // 2.0.4 part 3 (Decision 1): the edge rail on the right is read while no menu is open (it is not rendered while one is); the open
    // menu's framed window has its own rail, to the right of the panel.
    await settings(page).getByRole('button', { name: 'Close' }).click();
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    const chip = await boxOf(cornerChip(page));
    const arrival = await boxOf(banner(page));
    const column = await boxOf(notices(page));
    // Two things stack under the chip: the banner and the sign-in notice, so the column is taller than the banner alone.
    expect(column.height).toBeGreaterThan(arrival.height + 20);
    const edge = await boxOf(rail(page));
    expect(edge.x + edge.width).toBeLessThanOrEqual(1280 - 8 + 1);
    expect(edge.x + edge.width).toBeGreaterThan(1280 - 70);
    for (const above of [chip.y + chip.height, arrival.y + arrival.height, column.y + column.height]) expect(edge.y).toBeGreaterThanOrEqual(above + 8);
    await rail(page).getByRole('button', { name: 'Inventory and shops', exact: true }).click();
    const panel = await settled(menuDialog(page, 'Inventory and shops'));
    await expect(panel).toBeVisible();
    await settled(page.locator('[data-menu-window]'));
    const r = await boxOf(rail(page));
    const p = await boxOf(panel);
    for (const above of [chip.y + chip.height, arrival.y + arrival.height, column.y + column.height]) {
      expect(r.y).toBeGreaterThanOrEqual(above);
      expect(p.y).toBeGreaterThanOrEqual(above);
    }
    expect(p.x + p.width).toBeLessThanOrEqual(r.x);
    expect(intersects(p, r)).toBe(false);
    for (const other of [chip, arrival, column]) expect(intersects(p, other)).toBe(false);
    if (shotDir) await page.screenshot({ path: `${shotDir}/task-5-right.png` });
  });

  test('Bottom: a centred bar with tooltips above, and the panel above it', async ({ page }) => {
    await openCamp(page);
    await openSettings(page);
    if (!(await pinSwitch(page).isChecked())) await pinSwitch(page).click();
    await choose(page, 'bottom');
    await settings(page).getByRole('button', { name: 'Close' }).click();
    await expect.poll(async () => { const b = await boxOf(rail(page)); return Math.abs(b.x + b.width / 2 - 640) <= 2; }).toBe(true);
    const r = await boxOf(rail(page));
    expect(r.width).toBeGreaterThan(r.height);
    expect(Math.abs(r.x + r.width / 2 - 640)).toBeLessThanOrEqual(2);
    expect(Math.abs(r.y + r.height - (800 - 8))).toBeLessThanOrEqual(2);
    await rail(page).getByRole('button', { name: 'Schedule', exact: true }).hover();
    const tip = page.getByRole('tooltip');
    await expect(tip).toHaveText('Schedule');
    const t = await boxOf(tip);
    expect(t.y + t.height).toBeLessThanOrEqual(r.y);
    await rail(page).getByRole('button', { name: 'Inventory and shops', exact: true }).click();
    const panel = await settled(menuDialog(page, 'Inventory and shops'));
    const p = await boxOf(panel);
    expect(p.y + p.height).toBeLessThanOrEqual(r.y);
    expect(intersects(p, await boxOf(cornerChip(page)))).toBe(false);
    expect(Math.abs(p.x + p.width / 2 - 640)).toBeLessThanOrEqual(2);
    if (shotDir) await page.screenshot({ path: `${shotDir}/task-5-bottom.png` });
  });

  test('Unpinned on the right: the 12 px reveal zone and the grip move to that edge', async ({ page }) => {
    await openCamp(page);
    await choose(page, 'right');
    await settings(page).getByRole('button', { name: 'Close' }).click();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.mouse.move(1260, 480);
    await page.mouse.move(640, 360);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'false');
    // It has finished sliding off the right edge.
    await expect.poll(async () => (await boxOf(rail(page))).x).toBeGreaterThanOrEqual(1280);
    const grip = await boxOf(page.getByTestId('menu-grip'));
    expect([grip.x + grip.width, grip.width]).toEqual([1280, 5]);
    await page.mouse.move(1280 - 13, 500);
    await page.waitForTimeout(400);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'false');
    await page.mouse.move(1280 - 3, 500);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    await page.mouse.move(640, 360);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'false');
    // The left edge no longer reveals it.
    await page.mouse.move(2, 400);
    await page.waitForTimeout(400);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'false');
  });

  test('remembers the choice on this browser', async ({ page }) => {
    await openCamp(page);
    await openSettings(page);
    if (!(await pinSwitch(page).isChecked())) await pinSwitch(page).click();
    await choose(page, 'bottom');
    await page.reload();
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    await expect(rail(page)).toHaveAttribute('data-place', 'bottom');
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    await rail(page).getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(pinSwitch(page)).toBeChecked();
    await expect(placeRadio(page, 'Bottom')).toBeChecked();
  });

  test('a bad saved value starts on the left, unpinned', async ({ page }) => {
    await openCamp(page, '{"pinned":"maybe","place":"up"}');
    await expect(rail(page)).toHaveAttribute('data-place', 'left');
    await expect(rail(page)).toHaveAttribute('data-revealed', 'false');
  });
});

test.describe('the phone layout', () => {
  // 2.0.4 part 3 (Decision 2): ☰ opens the Menu chooser at the bottom of the phone (6 px from its edges), not a row of icons beside ☰.
  test('keeps the ☰ menu, without the pin and the position, whatever was saved', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'The phone layout is the mobile project.');
    await openCamp(page, '{"pinned":true,"place":"right"}');
    expect(await touchLayout(page)).toBe(true);
    const burger = page.getByRole('button', { name: 'Menus', exact: true });
    await expect(burger).toHaveAttribute('aria-expanded', 'false');
    await expect(rail(page)).toBeHidden();
    await burger.click();
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    await expect(railMenus(page)).toBeVisible();
    const r = await boxOf(rail(page));
    const chooser = await boxOf(await settled(page.getByRole('dialog', { name: 'Camp menus', exact: true })));
    const view = page.viewportSize()!;
    expect(r.x).toBeLessThan(200);
    expect(Math.abs(chooser.y + chooser.height - (view.height - 6))).toBeLessThanOrEqual(1);
    await expect(rail(page).getByRole('button', { name: /^(Pin|Unpin) menu$|^Menu position$/ })).toHaveCount(0);
    await rail(page).getByRole('button', { name: 'Settings', exact: true }).click();
    await expect(settings(page).getByText('Menu options are available with a mouse or trackpad.')).toHaveCount(0);
    await expect(pinSwitch(page)).toHaveCount(0);
    await expect(positions(page)).toHaveCount(0);
    // Task 11: Names and titles work on phones too.
    await expect(settings(page).getByRole('radiogroup', { name: 'Names', exact: true }).getByRole('radio')).toHaveCount(3);
  });
});

for (const place of ['left', 'right', 'bottom'] as const) {
  test.describe(`a short window (1280×640), menu on the ${place}`, () => {
    test.use({ viewport: { width: 1280, height: 640 } });
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pointer layout.'); });

    test('keeps the whole rail in view, the gear fully visible and clickable', async ({ page }) => {
      await openCamp(page, JSON.stringify({ pinned: true, place }), '&signin=cancelled');
      await expect(banner(page)).toBeVisible();
      await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
      await expect.poll(async () => { const b = await boxOf(rail(page)); return b.y >= 0 && b.y + b.height <= 640; }).toBe(true);
      const r = await boxOf(rail(page));
      const gearButton = rail(page).getByRole('button', { name: 'Settings', exact: true });
      await expect.poll(async () => { const g = await boxOf(gearButton); return g.y >= 0 && g.y + g.height <= 640 && g.x >= 0 && g.x + g.width <= 1280; }).toBe(true);
      expect(r.y + r.height).toBeLessThanOrEqual(640 - 4);
      if (place === 'right') expect(r.y).toBeGreaterThanOrEqual((await boxOf(notices(page))).y + (await boxOf(notices(page))).height);
      // Every button keeps a usable size, and the gear opens Settings.
      expect((await boxOf(gearButton)).width).toBeGreaterThanOrEqual(24);
      await gearButton.click();
      await expect(settings(page)).toBeVisible();
    });
  });
}

for (const place of ['right', 'bottom'] as const) {
  test.describe(`a profile card opened from a list, menu on the ${place}`, () => {
    // 2.0.4 part 3 (Decision 1): the framed window (1112 px, centred) leaves room beside it on a wide screen only (none at 1280 px, where
    // the card replaces the panel, below).
    test.use({ viewport: { width: 1920, height: 1080 } });
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pointer layout.'); });

    test('sits beside the open panel, never over it or the rail', async ({ page }) => {
      await openCamp(page, JSON.stringify({ pinned: true, place }));
      const list = await openMenuAt(page, 'Gladiators');
      await settled(list);
      const row = list.getByRole('button', { name: /^Profile: / }).first();
      await row.click();
      const card = page.getByRole('dialog', { name: /^Profile: / });
      await expect(card).toBeVisible();
      const panelBox = await boxOf(list);
      await expect.poll(async () => !intersects(await boxOf(card), panelBox)).toBe(true);
      const c = await boxOf(card);
      expect(intersects(c, await boxOf(rail(page)))).toBe(false);
      expect(c.x).toBeGreaterThanOrEqual(0);
      expect(c.x + c.width).toBeLessThanOrEqual(1280);
      expect(c.y + c.height).toBeLessThanOrEqual(page.viewportSize()!.height);
      if (place === 'right') expect(c.x + c.width).toBeLessThanOrEqual(panelBox.x);
      // Beside the window, not over its frame.
      expect(intersects(c, await boxOf(page.locator('[data-menu-window]')))).toBe(false);
    });
  });
}

// ---- Review leftovers (Patch 1.9, Task 21: planned as 1.9.1, folded into 1.9) -----------------------------------------------

test.describe('a very tall notice on a short window (1280×640), menu on the right', () => {
  test.use({ viewport: { width: 1280, height: 640 } });
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pointer layout.'); });

  test('keeps the whole rail in the window and under the notices, which scroll instead (Task 21 item 5)', async ({ page }) => {
    await openCamp(page, JSON.stringify({ pinned: true, place: 'right' }), '&signin=cancelled');
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    // A notice taller than the window leaves room for: the sign-in notice, made 420 px tall.
    const notice = notices(page).getByText(/sign-in/i).first();
    await expect(notice).toBeVisible();
    await notice.evaluate(el => { (el.closest('[data-notices] > * > *') as HTMLElement ?? el).style.minHeight = '420px'; });
    await expect.poll(async () => { const b = await boxOf(rail(page)); return b.y >= 0 && b.y + b.height <= 640; }, 'the rail stays in the window').toBe(true);
    const r = await boxOf(rail(page)), column = await boxOf(notices(page));
    expect(r.y, 'the rail starts under the notices').toBeGreaterThanOrEqual(column.y + column.height);
    expect(await notices(page).evaluate(el => el.scrollHeight > el.clientHeight), 'the notices scroll inside their column').toBe(true);
    expect((await boxOf(rail(page).getByRole('button', { name: 'Settings', exact: true }))).width).toBeGreaterThanOrEqual(24);
  });
});

// 2.0.4 part 3 (Decision 2): a window of 700 px or less is the chooser layout now (sheets, no rail), so the narrowest pointer window is 720 px
// (600 px before).
for (const place of ['left', 'right', 'bottom'] as const) {
  test.describe(`a profile card opened from a list on a pointer window 720 to 1000 px wide, menu on the ${place}`, () => {
    test.use({ viewport: { width: 1000, height: 800 } });
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pointer layout.'); });

    test('never lies partly over the open panel: beside it, narrowed to fit, or where no side holds the card, over the whole panel (Task 21 item 5)', async ({ page }) => {
      await openCamp(page, JSON.stringify({ pinned: true, place }));
      await settled(await openMenuAt(page, 'Gladiators'));
      // The panel by its element: a card that covers it hides it from the accessibility tree (fix round 1).
      const list = gladiatorsPanel(page);
      await list.getByRole('button', { name: /^Profile: / }).first().click();
      const card = page.getByRole('dialog', { name: /^Profile: / });
      await expect(card).toBeVisible();
      for (const width of [1000, 800, 720]) {
        await page.setViewportSize({ width, height: 800 });
        await expect.poll(async () => (await boxOf(list)).x + (await boxOf(list)).width <= width).toBe(true);
        const p = await boxOf(list);
        // The room beside the panel on the sides a card may use (never between the panel and its rail).
        const room = Math.max(place === 'left' ? 0 : p.x - 24, place === 'right' ? 0 : width - (p.x + p.width) - 24);
        // Beside it when a side holds the narrowest card (280 px); otherwise on the panel's own columns, from its top or higher.
        await expect.poll(async () => {
          const c = await boxOf(card);
          return room >= 280 ? !intersects(c, p) : Math.abs(c.x - p.x) <= 1 && Math.abs(c.width - p.width) <= 1 && c.y <= p.y + 1;
        }, `${width} px, ${room} px beside the panel`).toBe(true);
        const c = await boxOf(card);
        expect(c.x).toBeGreaterThanOrEqual(0);
        expect(c.x + c.width, `${width} px`).toBeLessThanOrEqual(width);
        expect(intersects(c, await boxOf(rail(page))), `${width} px: clear of the rail`).toBe(false);
        await expect(card.getByRole('button', { name: 'Close profile' })).toBeInViewport({ ratio: 1 });
      }
    });
  });
}

// Task 21 fix round 1: where no side holds the card, it replaces the panel while it is open: the panel is hidden and inert (no
// Tab stop under the card), and comes back, with the focus on the row that opened the card, when the card closes.
// 2.0.4 part 3 (Decision 2): 600 px is the chooser layout now; 720 px is a pointer window where no side holds the card.
for (const [place, width] of [['left', 720], ['bottom', 900]] as const) {
  test.describe(`a profile card that covers its panel (${width} px, menu on the ${place})`, () => {
    test.use({ viewport: { width, height: 800 } });
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pointer layout.'); });

    test('replaces the panel while it is open: hidden and inert, then back with the focus on its row (Task 21 item 5, fix round 1)', async ({ page }) => {
      await openCamp(page, JSON.stringify({ pinned: true, place }));
      await settled(await openMenuAt(page, 'Gladiators'));
      const panel = gladiatorsPanel(page), row = panel.getByRole('button', { name: /^Profile: / }).first();
      const name = (await row.getAttribute('aria-label')) ?? (await row.textContent())!;
      await row.click();
      const card = page.getByRole('dialog', { name: /^Profile: / });
      await expect(card).toBeVisible();
      // In the panel's box (its left and width, from its top or higher), and the panel itself hidden and inert.
      const p = await boxOf(panel);
      await expect.poll(async () => { const c = await boxOf(card); return Math.abs(c.x - p.x) <= 1 && Math.abs(c.width - p.width) <= 1 && c.y <= p.y + 1; }).toBe(true);
      await expect(panel).toHaveAttribute('inert', '');
      await expect(panel).toHaveCSS('visibility', 'hidden');
      await expect(page.getByRole('dialog', { name: 'Gladiators', exact: true })).toHaveCount(0);
      // Tab and Shift+Tab from the card never land in the panel under it.
      await expect(card).toBeFocused();
      for (const key of ['Tab', 'Shift+Tab']) {
        await card.focus();
        for (let i = 0; i < 25; i += 1) {
          await page.keyboard.press(key);
          expect(await panel.evaluate(el => el.contains(document.activeElement)), `${key} ${i + 1}`).toBe(false);
        }
      }
      // Closing the card brings the panel back, live, with the focus on the row that opened the card.
      await card.getByRole('button', { name: 'Close profile' }).click();
      await expect(card).toHaveCount(0);
      await expect(panel).not.toHaveAttribute('inert', /.*/);
      await expect(panel).toHaveCSS('visibility', 'visible');
      await expect(page.getByRole('dialog', { name: 'Gladiators', exact: true })).toBeVisible();
      await expect(panel.getByRole('button', { name, exact: true }).first()).toBeFocused();
    });
  });
}

test.describe('the Settings panel', () => {
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The pointer layout.'); });

  // 2.0.4 part 3 (Decision 1): the framed window pops in (the panel inside it no longer animates on its own), from its rail's side.
  test('opens from the side its menu is on: left, right or bottom (Task 21 item 7)', async ({ page }) => {
    const from: Record<'left' | 'right' | 'bottom', string> = { left: 'translateX(-8px)', right: 'translateX(8px)', bottom: 'translateY(8px)' };
    for (const place of ['left', 'right', 'bottom'] as const) {
      await page.addInitScript(([key, value]) => localStorage.setItem(key, value), [MENU_PREFS_KEY, JSON.stringify({ pinned: true, place })]);
      await page.goto('/game/?mode=fixture');
      await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
      await expect(rail(page)).toHaveAttribute('data-place', place);
      await openSettings(page);
      // The window's opening animation, read from its keyframes: where it starts from.
      const start = await page.locator('[data-menu-window]').evaluate(el => {
        const name = getComputedStyle(el).animationName;
        for (const sheet of Array.from(document.styleSheets)) {
          let rules: CSSRuleList;
          try { rules = sheet.cssRules; } catch { continue; }
          for (const rule of Array.from(rules)) {
            const found = rule instanceof CSSKeyframesRule && rule.name === name ? rule : null;
            if (found) return (found.cssRules[0] as CSSKeyframeRule).style.transform;
          }
        }
        return `no keyframes named ${name}`;
      });
      expect(start, place).toBe(from[place]);
    }
  });
});
