import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from './fixtures';
import type { ResultRow } from '../../supabase/functions/_shared/contracts/reads';
import { MENU_PREFS_KEY } from '../../src/features/shell/menu-prefs';
import { emptyWorld, routeLiveReads } from './live-routes';
import { campReady, closeMenu, cornerChip, openMenu, quietArrivals } from './shell-helpers';
import { supporterFlow } from './supporter-helpers';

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
    // A full sheet has no height left to drag to.
    await expect(settings.getByText('How a menu first opens on this phone.', { exact: true })).toBeVisible();
    await expect(settings.getByText('You can still drag it.', { exact: false })).toHaveCount(0);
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

// 2.0.6 Task 11: Messages and Game Info sit under the top chips, outside the menus, so they follow the menu size with their own scale
// (PANEL_TEXT_ZOOM: 0.9, 1, 1.125). Their width, place and height limit stay; the close button stays a 44 px target.
test.describe('Messages and Game Info follow the menu size', () => {
  test.skip(production, 'These checks use the development-only intercepted Supabase transport.');
  test.use({ menuPrefs: { lists: 'pages', size: 'medium' } });

  /** The width of the element's first twelve characters (one line), which the CSS zoom scales smoothly (a line's height rounds with the font). */
  const lineHeight = (target: Locator) => target.evaluate(element => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node && !(node.textContent ?? '').trim()) node = walker.nextNode();
    const range = document.createRange();
    range.setStart(node!, 0);
    range.setEnd(node!, Math.min(12, node!.textContent!.length));
    return range.getBoundingClientRect().width;
  });
  const messagesPanel = (page: Page) => page.getByRole('region', { name: 'Messages', exact: true });
  const gameInfoPanel = (page: Page) => page.getByRole('dialog', { name: 'Game Info', exact: true });
  const messageTitle = (page: Page) => messagesPanel(page).locator('[data-message-title]').first();
  const wikiText = (page: Page) => gameInfoPanel(page).getByRole('article').locator('p').first();
  async function openMessages(page: Page) {
    await page.locator('[data-messages-button]').click();
    await expect(messagesPanel(page)).toBeVisible();
    await expect(messageTitle(page)).toBeVisible();
  }
  async function openGameInfo(page: Page) {
    await cornerChip(page).getByRole('button', { name: 'Game Info', exact: true }).click();
    await expect(gameInfoPanel(page)).toBeVisible();
    await expect(wikiText(page)).toBeVisible();
  }
  async function chooseSize(page: Page, name: 'Small' | 'Medium' | 'Large') {
    const settings = await openMenu(page, 'Settings');
    await settings.getByRole('radiogroup', { name: 'Menu size', exact: true }).getByRole('radio', { name, exact: true }).check();
    await closeMenu(page);
  }
  async function start(page: Page, context: Parameters<typeof supporterFlow>[0], size: { width: number; height: number }) {
    await page.setViewportSize(size);
    const flow = await supporterFlow(context, { sku: 'camp-dog', status: 'paid' });
    // Eight messages and the whole Wiki, so both lists run to more than one page.
    flow.live.setMessages(Array.from({ length: 8 }, (_, i) => ({ id: i + 1, kind: 'admin' as const, title: `Note ${i + 1}`, preview: 'Hello there', body: [{ p: 'Hello' }],
      publishedAtMs: Date.UTC(2026, 10, 1) + i * 60_000, action: null })));
    flow.live.setGameInfo([{ tab: 'wiki', version: 1, document: JSON.parse(readFileSync('docs/game-info/wiki.draft.json', 'utf8')) }]);
    await page.goto('/game/');
    await expect(page.locator('[data-messages-button]')).toBeVisible({ timeout: 45_000 });
  }

  // Fix round 1: on a phone (under 640 px) Large enlarges what the player reads, not the bars around it; wider, Large scales everything.
  const PHONE = { width: 360, height: 740 };
  async function messageMetrics(page: Page) {
    const panel = messagesPanel(page);
    const body = panel.locator('[data-paging-scope] > div').first();
    await body.evaluate(element => { element.scrollTop = 0; });
    const [bar, bodyBox] = await Promise.all([pageBar(panel).boundingBox(), body.boundingBox()]);
    const limit = Math.min(bodyBox!.y + bodyBox!.height, bar!.y);
    const rowBoxes = await panel.locator('[data-page-row]').evaluateAll(list => list.map(item => { const r = item.getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }));
    return {
      whole: rowBoxes.filter(r => r.top >= bodyBox!.y - 0.5 && r.bottom <= limit + 0.5).length,
      chip: (await panel.locator('[data-filter]').first().boundingBox())!.height,
      summary: (await panel.locator('[data-mark-all]').boundingBox())!.height, summaryWidth: (await panel.locator('[data-mark-all]').boundingBox())!.width,
      bar: bar!.height,
      title: await lineHeight(messageTitle(page)),
    };
  }
  test('on a 360 px phone Large keeps the Messages chips and paging bar at their Medium size and shows at least as many whole rows', async ({ page, context }) => {
    await start(page, context, PHONE);
    await openMessages(page);
    const medium = await messageMetrics(page);
    await page.keyboard.press('Escape');
    await chooseSize(page, 'Large');
    await openMessages(page);
    const large = await messageMetrics(page);
    expect(large.whole).toBeGreaterThanOrEqual(medium.whole);
    expect(large.whole).toBeGreaterThanOrEqual(2);
    expect(Math.abs(large.title - medium.title * 1.125)).toBeLessThan(0.5);
    expect(Math.abs(large.chip - medium.chip)).toBeLessThan(0.5);
    expect(Math.abs(large.summary - medium.summary)).toBeLessThan(0.5);
    expect(Math.abs(large.summaryWidth - medium.summaryWidth)).toBeLessThan(0.5);
    expect(Math.abs(large.bar - medium.bar)).toBeLessThan(0.5);
  });

  test('at 1280 px Large still scales a Messages filter chip by 1.125', async ({ page, context }) => {
    await start(page, context, { width: 1280, height: 800 });
    await openMessages(page);
    const medium = (await messagesPanel(page).locator('[data-filter]').first().boundingBox())!.height;
    await page.keyboard.press('Escape');
    await chooseSize(page, 'Large');
    await openMessages(page);
    expect(Math.abs((await messagesPanel(page).locator('[data-filter]').first().boundingBox())!.height - medium * 1.125)).toBeLessThan(0.5);
  });

  /** The right edge of every visible text node's lines, less those of ellipsized text (which a range reports in full), past `limit`. */
  const pastRight = (panel: Locator) => panel.evaluate(root => {
    const limit = root.getBoundingClientRect().right + 0.5, out: string[] = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = (node.textContent ?? '').trim();
      const parent = node.parentElement;
      if (!text || !parent || parent.closest('[hidden]')) continue;
      let ellipsis = false;
      for (let el: Element | null = parent; el && el !== root; el = el.parentElement) if (getComputedStyle(el).textOverflow === 'ellipsis') ellipsis = true;
      if (ellipsis) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const rect of range.getClientRects()) if (rect.width > 0 && rect.right > limit) out.push(`${text.slice(0, 30)}: ${Math.round(rect.right)} > ${Math.round(limit)}`);
    }
    return out;
  });

  for (const name of ['Small', 'Medium', 'Large'] as const) {
    test(`on a 360 px phone no Game Info guide-card text passes the card's right edge at ${name}, and the title is one line at Small and Medium`, async ({ page, context }) => {
      await start(page, context, PHONE);
      await chooseSize(page, name);
      await openGameInfo(page);
      const panel = gameInfoPanel(page);
      const card = panel.getByRole('link', { name: /Watch the guide/ }).first();
      await card.scrollIntoViewIfNeeded();
      const over = await card.evaluate(element => {
        const limit = element.getBoundingClientRect().right + 0.5, out: number[] = [];
        const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const range = document.createRange();
          range.selectNodeContents(node);
          for (const rect of range.getClientRects()) if (rect.width > 0 && rect.right > limit) out.push(Math.round(rect.right - limit));
        }
        return out;
      });
      expect(over).toEqual([]);
      if (name !== 'Large') expect(await card.locator('b').evaluate(element => element.getBoundingClientRect().height < parseFloat(getComputedStyle(element).fontSize) * 1.8)).toBe(true);
    });
  }

  test('at Large on a 360 px phone no visible text in Messages or Game Info passes the panel edge', async ({ page, context }) => {
    await start(page, context, PHONE);
    await chooseSize(page, 'Large');
    await openMessages(page);
    expect(await pastRight(messagesPanel(page))).toEqual([]);
    await page.keyboard.press('Escape');
    await openGameInfo(page);
    await gameInfoPanel(page).getByRole('link', { name: /Watch the guide/ }).first().scrollIntoViewIfNeeded();
    expect(await pastRight(gameInfoPanel(page))).toEqual([]);
  });

  test('on a 360 px phone Large keeps the Game Info tabs, link and paging bar at their Medium size', async ({ page, context }) => {
    await start(page, context, PHONE);
    await openGameInfo(page);
    const read = async () => {
      const panel = gameInfoPanel(page);
      return { tab: (await panel.getByRole('tab').first().boundingBox())!.height, bar: (await pageBar(panel).boundingBox())!.height,
        topic: (await panel.getByRole('listbox', { name: 'Wiki topics' }).getByRole('option').nth(2).boundingBox())!.height };
    };
    const medium = await read();
    await page.keyboard.press('Escape');
    await chooseSize(page, 'Large');
    await openGameInfo(page);
    const large = await read();
    expect(Math.abs(large.tab - medium.tab)).toBeLessThan(0.5);
    expect(Math.abs(large.bar - medium.bar)).toBeLessThan(0.5);
    expect(Math.abs(large.topic - medium.topic * 1.125)).toBeLessThan(0.5);
  });

  for (const size of [{ width: 1280, height: 800 }, { width: 360, height: 740 }]) {
    test(`Messages text is 0.9, 1 and 1.125 times at Small, Medium and Large, live and kept, at ${size.width} px`, async ({ page, context }) => {
      await start(page, context, size);
      await openMessages(page);
      const medium = await lineHeight(messageTitle(page));
      const widthBefore = (await messagesPanel(page).boundingBox())!.width;
      await page.keyboard.press('Escape');
      for (const [name, factor] of [['Large', 1.125], ['Small', 0.9]] as const) {
        await chooseSize(page, name);
        await openMessages(page);
        expect(Math.abs(await lineHeight(messageTitle(page)) - medium * factor)).toBeLessThan(0.5);
        expect(Math.abs((await messagesPanel(page).boundingBox())!.width - widthBefore)).toBeLessThan(0.5);
        await page.keyboard.press('Escape');
      }
      await chooseSize(page, 'Large');
      await page.reload();
      await expect(page.locator('[data-messages-button]')).toBeVisible({ timeout: 45_000 });
      await openMessages(page);
      expect(Math.abs(await lineHeight(messageTitle(page)) - medium * 1.125)).toBeLessThan(0.5);
    });

    test(`Messages at Large does not overflow sideways, keeps a 44 px close button and reaches its last row, at ${size.width} px`, async ({ page, context }) => {
      await start(page, context, size);
      await chooseSize(page, 'Large');
      await openMessages(page);
      const panel = messagesPanel(page);
      const box = (await panel.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
      expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      const close = (await panel.getByRole('button', { name: 'Close messages', exact: true }).boundingBox())!;
      expect(close.width).toBeGreaterThanOrEqual(43.5);
      expect(close.height).toBeGreaterThanOrEqual(43.5);
      const body = panel.locator('[data-paging-scope]').first();
      const last = panel.locator('[data-page-row]').last();
      await last.scrollIntoViewIfNeeded();
      const inside = await Promise.all([body.boundingBox(), last.boundingBox()]);
      expect(inside[1]!.y + inside[1]!.height).toBeLessThanOrEqual(inside[0]!.y + inside[0]!.height + 1);
    });

    test(`Messages Pages lists still page at Large: no clipped row and the bar in view, at ${size.width} px`, async ({ page, context }) => {
      await start(page, context, size);
      await chooseSize(page, 'Large');
      await openMessages(page);
      const panel = messagesPanel(page);
      const bar = pageBar(panel);
      await expect(bar).toBeVisible();
      const outer = (await panel.boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(barBox.y + barBox.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
      // A page's rows may be taller than the room: the list scrolls inside, above the bar, and its last row can be reached.
      const body = panel.locator('[data-paging-scope] > div').first();
      await body.evaluate(element => { element.scrollTop = element.scrollHeight; });
      const bodyBox = (await body.boundingBox())!;
      expect(bodyBox.y + bodyBox.height).toBeLessThanOrEqual(barBox.y + 1);
      const last = (await panel.locator('[data-page-row]').last().boundingBox())!;
      expect(last.y + last.height).toBeLessThanOrEqual(bodyBox.y + bodyBox.height + 1);
      expect(last.y).toBeGreaterThanOrEqual(bodyBox.y - 1);
    });

    test(`Game Info text is 0.9, 1 and 1.125 times at Small, Medium and Large and the choice is kept, at ${size.width} px`, async ({ page, context }) => {
      await start(page, context, size);
      await openGameInfo(page);
      const medium = await lineHeight(wikiText(page));
      const widthBefore = (await gameInfoPanel(page).boundingBox())!.width;
      await page.keyboard.press('Escape');
      for (const [name, factor] of [['Large', 1.125], ['Small', 0.9]] as const) {
        await chooseSize(page, name);
        await openGameInfo(page);
        expect(Math.abs(await lineHeight(wikiText(page)) - medium * factor)).toBeLessThan(0.5);
        expect(Math.abs((await gameInfoPanel(page).boundingBox())!.width - widthBefore)).toBeLessThan(0.5);
        await page.keyboard.press('Escape');
      }
      await chooseSize(page, 'Large');
      await page.reload();
      await expect(page.locator('[data-messages-button]')).toBeVisible({ timeout: 45_000 });
      await openGameInfo(page);
      expect(Math.abs(await lineHeight(wikiText(page)) - medium * 1.125)).toBeLessThan(0.5);
    });

    test(`Game Info at Large does not overflow sideways, keeps a 44 px close button and reaches its last row, and its pages stay whole, at ${size.width} px`, async ({ page, context }) => {
      await start(page, context, size);
      await chooseSize(page, 'Large');
      await openGameInfo(page);
      const panel = gameInfoPanel(page);
      const box = (await panel.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(-0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 0.5);
      expect(await panel.evaluate(element => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
      const close = (await panel.getByRole('button', { name: 'Close Game Info', exact: true }).boundingBox())!;
      expect(close.width).toBeGreaterThanOrEqual(43.5);
      expect(close.height).toBeGreaterThanOrEqual(43.5);
      const bar = pageBar(panel);
      await expect(bar).toBeVisible();
      const outer = (await panel.boundingBox())!;
      const barBox = (await bar.boundingBox())!;
      expect(barBox.y + barBox.height).toBeLessThanOrEqual(outer.y + outer.height + 1);
      const options = panel.getByRole('listbox', { name: 'Wiki topics', exact: true });
      const listBox = (await options.boundingBox())!;
      for (const optionBox of await options.getByRole('option').evaluateAll(list => list.map(item => {
        const r = item.getBoundingClientRect();
        return { y: r.y, bottom: r.bottom };
      }))) {
        expect(optionBox.y).toBeGreaterThanOrEqual(listBox.y - 1);
        expect(optionBox.bottom).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
      }
      await panel.getByRole('tabpanel').locator('article').last().scrollIntoViewIfNeeded();
    });
  }
});
