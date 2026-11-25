import { expect, test, type Locator, type Page } from './fixtures';
import { campReady, closeMenu, openMenu, quietArrivals } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const storageKey = 'cloudiator.seasonalDecorations.v1';
const atlas = '**/assets/camp/christmas.*.png';
const isAtlas = (url: string) => /\/assets\/camp\/christmas\.[^/]+\.png$/.test(new URL(url).pathname);
const december = 'Christmas decorations are available December 1–31 (UTC).';
const ordinary = 'No seasonal theme right now.';
const start = Date.UTC(2026, 11, 1);
const end = Date.UTC(2027, 0, 1);
const switchIn = (panel: Locator) => panel.getByRole('switch', { name: 'Seasonal decorations', exact: true });
const state = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
const theme = async (page: Page) => (await state(page)).seasonal.theme;
const freeze = (page: Page, ms: number | null) => page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), ms);
const frames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

async function openCamp(page: Page, date: number, visitor = false) {
  await page.goto(`/game/?mode=fixture${visitor ? '&as=visitor' : ''}`);
  await campReady(page);
  await freeze(page, date);
}

test.describe('seasonal decorations in fixture camp', () => {
  test.skip(production, 'The UTC clock and rendered prop checks use the development camp harness.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await quietArrivals(context);
    test.setTimeout(60_000);
  });

  test('opens and closes Christmas on the exact UTC boundaries while Settings stays open', async ({ page }, info) => {
    const requests: string[] = [];
    await page.route(atlas, route => { requests.push(route.request().url()); return route.continue(); });
    await openCamp(page, start - 1_000);
    const panel = await openMenu(page, 'Settings');
    const toggle = switchIn(panel);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByText('Show holiday decorations in camp.', { exact: true })).toBeVisible();
    const calendar = panel.locator('[aria-live="polite"]').filter({ hasText: ordinary });
    await expect(calendar).toHaveText(ordinary);
    expect(await theme(page)).toBeNull();
    expect(requests).toEqual([]);

    await freeze(page, start);
    await expect(panel.getByText(december, { exact: true })).toHaveAttribute('aria-live', 'polite');
    await expect.poll(() => theme(page)).toBe('christmas');
    await expect.poll(async () => (await state(page)).seasonal.visible.length).toBeGreaterThan(0);
    await freeze(page, end - 1_000);
    await expect(panel.getByText(december, { exact: true })).toBeVisible();
    expect(await theme(page)).toBe('christmas');
    await freeze(page, end);
    await expect(panel.getByText(ordinary, { exact: true })).toBeVisible();
    await expect.poll(() => theme(page)).toBeNull();
    expect((await state(page)).seasonal.visible).toEqual([]);

    // A choice outside December still controls the returning theme.
    await toggle.press('Space');
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await freeze(page, Date.UTC(2027, 11, 1));
    await expect(panel.getByText(december, { exact: true })).toBeVisible();
    expect(await theme(page)).toBeNull();
    await toggle.scrollIntoViewIfNeeded();
    if (info.project.name === 'mobile') {
      const box = (await toggle.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(361);
      expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    }
    const { centerX, centerY, zoom } = (await state(page)).camera;
    await toggle.press('Enter');
    await expect(toggle).toBeFocused();
    await expect.poll(() => theme(page)).toBe('christmas');
    await closeMenu(page);
    expect((await state(page)).camera).toMatchObject({ centerX, centerY, zoom });
    const icon = page.getByTestId('menu-rail').getByRole('button', { name: 'Settings', exact: true });
    if (info.project.name === 'mobile') {
      const burger = page.getByRole('button', { name: 'Menus', exact: true });
      await expect(icon.or(burger).and(page.locator(':focus'))).toHaveCount(1);
    } else await expect(icon).toBeFocused();
  });

  test('updates the open calendar and scenery on return after missing the UTC boundary', async ({ page }) => {
    await page.clock.install();
    await openCamp(page, start - 60_000);
    const panel = await openMenu(page, 'Settings');
    await expect(panel.getByText(ordinary, { exact: true })).toBeVisible();
    await page.evaluate(at => {
      const camp = window.__cloudiatorCamp!;
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
      camp.freezeClock(at);
      camp.freezeClock(null);
    }, start - 60_000);
    await page.clock.fastForward(65_000);
    await page.evaluate(() => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(panel.getByText(december, { exact: true })).toBeVisible();
    await expect.poll(() => theme(page)).toBe('christmas');
  });

  test('shares a visitor opt-out across open tabs and remembers it after reload', async ({ page, context }, info) => {
    const other = await context.newPage();
    if (info.project.name === 'mobile') await other.setViewportSize({ width: 360, height: 740 });
    await other.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(other, start, true);
    await expect.poll(() => theme(other)).toBe('christmas');
    const otherToggle = switchIn(await openMenu(other, 'Settings'));
    await page.bringToFront();
    await openCamp(page, start, true);
    await expect.poll(() => theme(page)).toBe('christmas');
    const panel = await openMenu(page, 'Settings');
    const toggle = switchIn(panel);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(otherToggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => theme(page)).toBeNull();
    await other.bringToFront();
    await expect.poll(() => theme(other)).toBeNull();
    await page.bringToFront();
    expect(await page.evaluate(key => localStorage.getItem(key), storageKey)).toBe('false');
    await page.reload();
    await campReady(page);
    await freeze(page, start);
    const reloaded = await openMenu(page, 'Settings');
    await expect(switchIn(reloaded)).toHaveAttribute('aria-checked', 'false');
    await expect(reloaded.getByText(december, { exact: true })).toBeVisible();
    expect(await theme(page)).toBeNull();
  });

  test('keeps base camp usable and allows a fresh attempt after the optional atlas fails', async ({ page }) => {
    let requests = 0;
    await page.route(atlas, route => ++requests === 1
      ? route.fulfill({ status: 503, headers: { 'Cache-Control': 'no-store' }, body: 'Unavailable' })
      : route.continue());
    const failed = page.waitForResponse(response => isAtlas(response.url()) && response.status() === 503);
    await openCamp(page, start);
    await failed;
    const panel = await openMenu(page, 'Settings');
    const toggle = switchIn(panel);
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(panel.getByText(december, { exact: true })).toBeVisible();
    expect((await state(page)).seasonal).toEqual({ theme: null, visible: [] });
    expect(requests).toBe(1);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.click();
    await expect.poll(() => theme(page)).toBe('christmas');
    expect(requests).toBe(2);
  });

  test('ignores an atlas response that arrives after an opt-out', async ({ page }) => {
    let requested = false;
    let finish!: () => void;
    const held = new Promise<void>(resolve => { finish = resolve; });
    await page.route(atlas, async route => {
      requested = true;
      await held;
      await route.continue();
    });
    try {
      await openCamp(page, start);
      await expect.poll(() => requested).toBe(true);
      const toggle = switchIn(await openMenu(page, 'Settings'));
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-checked', 'false');
      const finished = page.waitForEvent('requestfinished', request => isAtlas(request.url()));
      finish();
      await finished;
      await frames(page);
      expect((await state(page)).seasonal).toEqual({ theme: null, visible: [] });
      await toggle.click();
      await expect.poll(() => theme(page)).toBe('christmas');
    } finally { finish(); }
  });

  test('honors the preference in the current tab when browser storage throws', async ({ page }) => {
    await page.addInitScript(key => {
      const get = Storage.prototype.getItem;
      const set = Storage.prototype.setItem;
      Storage.prototype.getItem = function (name) {
        if (name === key) throw new DOMException('Storage denied', 'SecurityError');
        return get.call(this, name);
      };
      Storage.prototype.setItem = function (name, value) {
        if (name === key) throw new DOMException('Storage denied', 'SecurityError');
        return set.call(this, name, value);
      };
    }, storageKey);
    await openCamp(page, start, true);
    await expect.poll(() => theme(page)).toBe('christmas');
    const toggle = switchIn(await openMenu(page, 'Settings'));
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect.poll(() => theme(page)).toBeNull();
    await closeMenu(page);
    await expect(switchIn(await openMenu(page, 'Settings'))).toHaveAttribute('aria-checked', 'false');
  });
});

test.describe('seasonal decorations in the exported camp', () => {
  test.skip(!production, 'The offline export has no backend clock or fixture probe.');

  test('uses the device date and only fetches Christmas art when opted in', async ({ page }, info) => {
    test.setTimeout(60_000);
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.clock.setFixedTime(new Date(start));
    await page.addInitScript(key => {
      if (localStorage.getItem(key) === null) localStorage.setItem(key, 'false');
    }, storageKey);
    const requests: string[] = [];
    await page.route(atlas, route => { requests.push(route.request().url()); return route.continue(); });
    await page.goto('/game/');
    await expect(page.locator('[data-camp-view] canvas')).toHaveCount(1, { timeout: 45_000 });
    await expect(page.getByText('Opening the camp…')).toHaveCount(0, { timeout: 45_000 });
    const panel = await openMenu(page, 'Settings');
    await expect(panel.getByText(december, { exact: true })).toBeVisible();
    const toggle = switchIn(panel);
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(requests).toEqual([]);
    const image = page.waitForResponse(response => isAtlas(response.url()));
    if (info.project.name === 'mobile') await toggle.tap();
    else await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect((await image).ok()).toBe(true);
    await expect.poll(() => requests.length).toBe(1);
  });
});
