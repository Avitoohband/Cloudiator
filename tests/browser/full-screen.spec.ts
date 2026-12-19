import { expect, test, type Locator, type Page } from './fixtures';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { MENUS } from '../../src/features/shell/menus';
import { SUPABASE_URL, dungeonLiveData, emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { chooserLayout, cornerChip, expectOwnerShown, joinButton, menuChooser, menuDialog, openMenu, railIcons, railMenus, revealRail, touchLayout, closeMenu } from './shell-helpers';
import { openSection } from './section-helpers';
import { showChoice } from './show-choice';

// Task 13.5: the full-screen camp shell. The camp fills the window; a hidden rail on the left edge (a ☰ button and
// bottom sheets on touch) opens one floating menu at a time; the corner chip sits top right.

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const LABELS = MENUS.map(m => m.label);
/** A player's rail icons (Patch 2.0.2): Shop sits right after Inventory and shops. */
const RAIL = LABELS.flatMap(label => label === 'Inventory and shops' ? [label, 'Shop'] : [label]);
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const intersects = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const rail = (page: Page) => page.getByTestId('menu-rail');
const railRight = async (page: Page) => { const b = await boxOf(rail(page)); return b.x + b.width; };
const openSurfaces = (page: Page) => page.locator('[data-menu-surface]:visible');
const camera = (page: Page) => page.evaluate(() => {
  const c = window.__cloudiatorCamp!.state()!.camera;
  return { zoom: c.zoom, x: c.centerX, y: c.centerY };
});
/** Waits for a panel's opening slide (or a sheet's rise) to end, so its box is where it stays. */
const settled = async (locator: Locator) => { await locator.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished))); return locator; };
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/** The old word for the currency, which the game no longer says (the data's `money` fields keep their names). */
const MONEY_WORD = /\bmoney\b/i;
/**
 * Every place on the page where a player can read the old word: each text node on its own (hidden screen-reader text too; a
 * page's `textContent` runs "Money" into the number after it, "Money100", so no word boundary shows), and every title,
 * aria-label, alt text and placeholder. Empty means the page never says money.
 */
const moneyWords = (page: Page) => page.evaluate(() => {
  const found: string[] = [];
  const says = (text: string | null | undefined) => !!text && /\bmoney\b/i.test(text);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement;
    if (parent && !['SCRIPT', 'STYLE', 'NOSCRIPT'].includes(parent.tagName) && says(node.nodeValue)) found.push(`${parent.tagName.toLowerCase()} text "${node.nodeValue!.trim()}"`);
  }
  for (const el of document.querySelectorAll('body *')) {
    for (const name of ['title', 'aria-label', 'alt', 'placeholder']) {
      const value = el.getAttribute(name);
      if (says(value)) found.push(`${el.tagName.toLowerCase()} ${name}="${value}"`);
    }
  }
  return found;
});

/** The fixture camp, ready, with the fixture owner loaded (the corner chip names it). */
async function openCamp(page: Page, url = '/game/?mode=fixture') {
  await page.goto(url);
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await expectOwnerShown(page, 'Aster');
}
const noWebGL = () => {
  const original = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
    return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
  } as typeof original;
};

test.describe('the camp on a dungeon afternoon', () => {
  test.beforeEach(() => { test.skip(production, 'The camp departure uses development-only routed snapshots.'); });

  test('walks a member out through the gate and shows the bot team separately', async ({ page, context }) => {
    const sample = DUNGEON_FIXTURES['full-victory'];
    const now = sample.startsAtMs + 10 * 60_000;
    const data = dungeonLiveData('full-victory', { nowMs: now });
    const actor = data.world.actors[0];
    const bot = { ...actor, gladiatorId: 'd0700000-0000-4000-8000-000000000051', name: 'Grit',
      location: 'orientation' as const, activityId: null, botTeam: 'ludus-nimbus' as const, botDuty: 'off-duty' as const };
    const initial = { ...data.world, revision: 'dungeon-before', actors: [{ ...actor, location: 'camp' as const, activityId: null }, bot] };
    const live = await routeLiveReads(context, { ...data, world: initial });
    await page.goto('/game/');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    await expect.poll(() => page.evaluate(id => window.__cloudiatorCamp?.state()?.actors.find(unit => unit.id === id)?.marker, bot.gladiatorId)).toBe('BOT');
    const roster = await openMenu(page, 'Gladiators');
    const team = roster.getByRole('list', { name: 'Ludus Nimbus' });
    await expect(team.getByText('BOT', { exact: true })).toBeVisible();
    await expect(team.getByText('NEW', { exact: true })).toHaveCount(0);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), now);
    live.setWorld({ ...data.world, revision: 'dungeon-departed', actors: [actor, bot] });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(roster.getByText(/In Wolf Den/)).toBeVisible();
    await expect.poll(() => page.evaluate(id => window.__cloudiatorCamp?.state()?.actors.find(unit => unit.id === id)?.walking, actor.gladiatorId)).toBe(true);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), now + 2 * 60_000);
    await expect.poll(() => page.evaluate(id => window.__cloudiatorCamp?.state()?.actors.some(unit => unit.id === id), actor.gladiatorId)).toBe(false);
    await roster.getByRole('button', { name: `Watch ${actor.name}'s dungeon` }).click();
    await expect(page.getByRole('dialog', { name: 'Dungeon', exact: true }).getByRole('heading', { name: 'Wolf Den' })).toBeVisible();
  });
});

test.describe('the camp shell with a pointer', () => {
  test.skip(production, 'The shell checks use the fixture preview.');
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'The hover rail is the desktop layout.'); });

  test('shows only the grip and the corner chip at rest', async ({ page }) => {
    await openCamp(page);
    // The camp fills the window: no page header, footer or side column.
    const canvas = await boxOf(page.locator('canvas'));
    expect(canvas).toEqual({ x: 0, y: 0, width: 1280, height: 720 });
    await expect(page.locator('header:visible, footer:visible, aside:visible')).toHaveCount(0);
    expect(await railRight(page)).toBeLessThanOrEqual(0);
    const grip = await boxOf(page.getByTestId('menu-grip'));
    expect([grip.x, grip.width]).toEqual([0, 5]);
    expect(Math.abs(grip.y + grip.height / 2 - 360)).toBeLessThanOrEqual(1);
    await expect(openSurfaces(page)).toHaveCount(0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    // The player chip: name, stamina, gold, renown and the slot countdown.
    const chip = cornerChip(page);
    await expect(chip).toBeVisible();
    await expect(chip.getByTestId('chip-stamina')).toHaveText(/104 \/ 104/);
    await expect(chip.getByTestId('chip-money')).toBeVisible();
    await expect(chip.getByTestId('chip-renown')).toBeVisible();
    await expect(chip.getByTestId('chip-renown').locator('[data-currency-icon="renown"]')).toBeVisible();
    await expect(chip.getByTestId('chip-countdown')).toHaveText(/^\d{1,2}:\d\d$/);
    const c = await boxOf(chip);
    expect(c.x + c.width).toBeGreaterThan(1280 - 20);
    expect(c.y).toBeLessThan(20);
  });

  test('reveals the rail within 12 px of the left edge and hides it after the pointer leaves', async ({ page }) => {
    await openCamp(page);
    await page.mouse.move(640, 360);
    await page.mouse.move(13, 200);
    await page.waitForTimeout(400);
    expect(await railRight(page), 'not revealed 13 px from the edge').toBeLessThanOrEqual(0);
    await page.mouse.move(11, 200);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    await expect.poll(async () => (await boxOf(rail(page))).x).toBeGreaterThanOrEqual(0);
    // It slides away 300 ms after the pointer leaves.
    await page.evaluate(() => {
      const el = document.querySelector('[data-testid="menu-rail"]')!;
      (window as unknown as { hidAt: number | null }).hidAt = null;
      new MutationObserver(() => {
        const w = window as unknown as { hidAt: number | null };
        if (el.getAttribute('data-revealed') === 'false' && w.hidAt === null) w.hidAt = performance.now();
      }).observe(el, { attributes: true });
    });
    const left = await page.evaluate(() => performance.now());
    await page.mouse.move(640, 360);
    await expect.poll(() => page.evaluate(() => (window as unknown as { hidAt: number | null }).hidAt)).not.toBeNull();
    const hidAt = await page.evaluate(() => (window as unknown as { hidAt: number }).hidAt);
    expect(hidAt - left).toBeGreaterThanOrEqual(290);
    expect(hidAt - left).toBeLessThan(1500);
    await expect.poll(() => railRight(page)).toBeLessThanOrEqual(0);
    // The grip reveals it too.
    const grip = await boxOf(page.getByTestId('menu-grip'));
    await page.mouse.move(grip.x + 2, grip.y + grip.height / 2);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
  });

  test('names each rail icon on hover', { tag: '@render' }, async ({ page }) => {
    await openCamp(page);
    await revealRail(page);
    const icons = railIcons(page);
    expect(await icons.evaluateAll(els => els.map(e => e.getAttribute('aria-label')))).toEqual(RAIL);
    for (const [i, label] of RAIL.entries()) {
      await icons.nth(i).hover();
      const tip = page.getByRole('tooltip');
      await expect(tip).toHaveText(label);
      // Beside its icon, never over it.
      const [t, b] = [await boxOf(tip), await boxOf(icons.nth(i))];
      expect(t.x).toBeGreaterThanOrEqual(b.x + b.width);
      expect(Math.abs((t.y + t.height / 2) - (b.y + b.height / 2))).toBeLessThan(b.height / 2);
    }
  });

  test('reaches the skip link on the first Tab, reveals the rail on the next and returns focus to the icon on Escape', { tag: '@render' }, async ({ page }) => {
    await openCamp(page);
    // Task 23.5 (C19): the first Tab reaches the skip link; the shell no longer takes it for the rail.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Tab');
    const icons = railMenus(page).getByRole('button');
    await expect(icons.first()).toBeFocused();
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    // Tab order is the order they are drawn: the menus, the zoom buttons, the gear (Settings) at the rail's end, then the corner chip.
    const focused = () => page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return el?.closest('[data-testid="corner-chip"]') ? 'corner chip' : el?.getAttribute('aria-label') ?? el?.tagName ?? null;
    });
    const order = [await focused()];
    const expected = [...RAIL.filter(label => label !== 'Settings'), 'Zoom in', 'Zoom out', 'Reset zoom', 'Settings', 'corner chip'];
    for (let i = 1; i < expected.length; i++) { await page.keyboard.press('Tab'); order.push(await focused()); }
    expect(order).toEqual(expected);
    // Back to Schedule: Enter opens its panel and moves the focus into it; Escape closes it and returns the focus.
    await icons.nth(1).focus();
    await page.keyboard.press('Enter');
    const panel = menuDialog(page, 'Schedule');
    await expect(panel).toBeVisible();
    expect(await panel.evaluate(el => el.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(icons.nth(1)).toBeFocused();
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
  });

  // 2.0.4 part 3 (Decision 1): an open menu is the framed window, whose own rail marks the open menu as the current page and opens or swaps
  // a menu, never closes it (× and the veil do); the edge rail is not rendered while it is open. The window sits under the chip row,
  // 1112 px wide and centred at 1280 x 720 (the panel beside its 217 px rail; 66, 64 and 704 px before).
  test('opens one panel at a time; the camp, Escape or × closes it', { tag: '@render' }, async ({ page }) => {
    await openCamp(page);
    const schedule = await openMenu(page, 'Schedule');
    await expect(schedule.getByRole('heading', { name: 'Regular schedule' })).toBeVisible();
    const inventoryIcon = railMenus(page).getByRole('button', { name: 'Inventory and shops', exact: true });
    await inventoryIcon.click();
    await expect(menuDialog(page, 'Inventory and shops')).toBeVisible();
    await expect(openSurfaces(page)).toHaveCount(1);
    await expect(inventoryIcon).toHaveAttribute('aria-current', 'page');
    // The window sits below the chip row, centred, and the panel scrolls internally.
    const frame = await boxOf(await settled(page.locator('[data-menu-window]')));
    const panel = await boxOf(await settled(menuDialog(page, 'Inventory and shops')));
    expect([frame.x, frame.width]).toEqual([84, 1112]);
    const chip = await boxOf(cornerChip(page));
    expect(frame.y).toBeGreaterThanOrEqual(chip.y + chip.height);
    expect([panel.x, panel.width]).toEqual([84 + 2 + 217, 1112 - 4 - 217]);
    expect(frame.y + frame.height).toBeLessThanOrEqual(720);
    // The same entry keeps it open; × closes it.
    await inventoryIcon.click();
    await expect(openSurfaces(page)).toHaveCount(1);
    await expect(inventoryIcon).toHaveAttribute('aria-current', 'page');
    await menuDialog(page, 'Inventory and shops').locator('[data-menu-close]').click();
    await expect(openSurfaces(page)).toHaveCount(0);
    // The window's rail stays while a panel is open, even after the pointer leaves.
    await openMenu(page, 'Results');
    await page.mouse.move(700, 300);
    await page.waitForTimeout(600);
    await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    // A click on the camp (the veil over it, beside the window) closes it and hides the rail.
    await page.evaluate(() => window.__cloudiatorCamp!.centerOn(2, 2, 1));
    await nextFrames(page);
    await page.mouse.click(40, 600);
    await expect(openSurfaces(page)).toHaveCount(0);
    await expect.poll(() => railRight(page)).toBeLessThanOrEqual(0);
    // Escape closes it.
    await openMenu(page, 'Gladiators');
    await page.keyboard.press('Escape');
    await expect(openSurfaces(page)).toHaveCount(0);
  });

  test('never lets a panel cover the corner chip', { tag: '@render' }, async ({ page }) => {
    for (const size of [{ width: 1280, height: 720 }, { width: 1024, height: 640 }]) {
      await page.setViewportSize(size);
      await openCamp(page);
      const chip = await boxOf(cornerChip(page));
      for (const label of LABELS) {
        const panel = await boxOf(await settled(await openMenu(page, label)));
        expect(intersects(panel, chip), `${label} at ${size.width}×${size.height}`).toBe(false);
        expect(panel.y + panel.height, label).toBeLessThanOrEqual(size.height);
      }
    }
  });
});

test.describe('the camp shell on any device', () => {
  test.skip(production, 'The shell checks use the fixture preview.');

  test('typing in a menu field never moves the camera', async ({ page }) => {
    await openCamp(page);
    const before = await camera(page);
    const roster = await openMenu(page, 'Gladiators');
    const filter = roster.getByRole('searchbox', { name: 'Filter by name' });
    await filter.focus();
    await page.keyboard.type('+0');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.type('-=_');
    await expect(filter).toHaveValue('+0-=_');
    await nextFrames(page);
    expect(await camera(page)).toEqual(before);
    // The same keys on the camp itself do move it.
    await page.getByRole('application').focus();
    await page.keyboard.press('+');
    await expect.poll(async () => (await camera(page)).zoom).toBeGreaterThan(before.zoom);
  });

  // Task 7b (Avi, 2026-10-28: "about the money, next patch change it to gold"): the data keeps its `money` names, but no word a
  // player reads says money: not the corner chip, any menu, a select's every option (the shop's currency follows the choice), nor
  // a title, label or alt text that a screen reader or a hover tooltip speaks. The fixture's Schedule is a read-only sample (no
  // select), so its expedition hint is checked in planning.spec.ts and schedule-text. A check that only looks for the old word can pass
  // by finding nothing, so the places that hold an amount are also checked to say gold.
  test('says gold, never money, in the corner chip and every menu', async ({ page }) => {
    await openCamp(page);
    const body = page.locator('body');
    const chipMoney = cornerChip(page).getByTestId('chip-money');
    await expect(chipMoney).toHaveAttribute('title', 'Gold');
    await expect(chipMoney).toContainText('Gold');
    const GOLD_SAID: Record<string, RegExp> = { 'My gladiator': /\bGold\b/, 'Inventory and shops': /Available gold: \d/, Marketplace: /Available gold: \d/ };
    expect(await moneyWords(page), 'the corner chip').toEqual([]);
    for (const label of LABELS) {
      const menu = await openMenu(page, label);
      if (GOLD_SAID[label]) await expect(menu, label).toContainText(GOLD_SAID[label], { useInnerText: true });
      // Patch 1.9 Task 33: My gladiator and Inventory and shops show one named section at a time: every section's selects, each in turn.
      const circles = menu.getByRole('navigation', { name: 'Sections', exact: true }).getByRole('button', { name: /^Go to section: / });
      const sections = await circles.evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label')!.slice('Go to section: '.length)));
      for (const section of sections.length ? sections : [null]) {
        if (section) await openSection(menu, section);
        const where = section ? `${label}, ${section}` : label;
        for (const select of await menu.locator('select:visible').all()) {
          // 2.0.3 Potions place: the fixture preview cannot save a setting, so its In a fight select is disabled. Nothing can choose
          // another option there; its option words are read here (and by moneyWords, which reads every text node).
          if (await select.isDisabled()) {
            expect((await select.locator('option').allTextContents()).join(' | '), `${where}: a disabled select`).not.toMatch(MONEY_WORD);
            continue;
          }
          for (const value of await select.locator('option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value))) {
            await select.selectOption(value);
            await expect(body, `${where}: ${value}`).not.toContainText(MONEY_WORD, { useInnerText: true });
            expect(await moneyWords(page), `${where}: ${value}`).toEqual([]);
          }
        }
        await expect(body, where).not.toContainText(MONEY_WORD, { useInnerText: true });
        expect(await moneyWords(page), where).toEqual([]);
      }
    }
  });

  test('keeps the menus usable when the camp scene is unavailable', async ({ page }) => {
    await page.addInitScript(noWebGL);
    await page.goto('/game/?mode=fixture');
    const notice = page.getByText(/needs WebGL/);
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expectOwnerShown(page, 'Aster');
    const roster = await openMenu(page, 'Gladiators');
    const find = roster.getByRole('button', { name: 'Find my gladiator' });
    await expect(find).toBeDisabled();
    await expect(find).toHaveAccessibleDescription(/camp view is unavailable/);
    await expect(roster.getByRole('button', { name: 'Follow my gladiator' })).toBeDisabled();
    const rowFinds = roster.getByRole('listitem').getByRole('button', { name: /^Find / });
    expect(await rowFinds.count()).toBeGreaterThan(5);
    for (const button of await rowFinds.all()) await expect(button).toBeDisabled();
    // The camp's own notice (its text) stays in view beside the open menu. On a phone the menu is a tall sheet over the camp (Task 30), so the
    // notice is read with the sheet closed, and the sheet is opened again after.
    const noticeInView = () => page.evaluate(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('[data-camp-fallback]')!);
      const r = range.getBoundingClientRect();
      return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.closest('[data-camp-fallback]');
    });
    // 2.0.4 part 3 (Decision 1): on a desktop the framed window and its veil now cover the camp too, so the notice is read with the menu closed there as well.
    await closeMenu(page);
    expect(await noticeInView()).toBe(true);
    const schedule = await openMenu(page, 'Schedule');
    await expect(schedule.getByRole('heading', { name: 'Regular schedule' })).toBeVisible();
    await revealRail(page);
    await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  });

  test('never passes a click on a menu through to the camp below it', async ({ page }) => {
    await openCamp(page);
    const panel = await settled(await openMenu(page, 'Results'));
    // The owner, moved under the panel's title.
    const title = await boxOf(panel.getByTestId('menu-title'));
    const target = { x: title.x + title.width / 2, y: title.y + title.height / 2 };
    const ownerId = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors[0].gladiatorId);
    await page.evaluate(({ id, target }) => {
      const hook = window.__cloudiatorCamp!;
      const { camera } = hook.state()!;
      const at = hook.screenOf(id)!;
      // Shift the camera centre (world pixels) so the owner's body lands on the target, then back to tile coordinates.
      const cx = camera.centerX + (at.x - target.x) / camera.zoom, cy = camera.centerY + (at.y - target.y) / camera.zoom;
      hook.centerOn(cx / 64 + cy / 32, cy / 32 - cx / 64);
    }, { id: ownerId, target });
    await nextFrames(page);
    const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), ownerId))!;
    expect(Math.hypot(at.x - target.x, at.y - target.y), 'the owner is under the title').toBeLessThan(6);
    await page.evaluate(() => window.__cloudiatorCamp!.emit('find-character', { gladiatorId: 'npc:smith' }));
    await page.mouse.click(target.x, target.y);
    await nextFrames(page);
    expect((await page.evaluate(() => window.__cloudiatorCamp!.state()!)).selected).toBe('npc:smith');
    await expect(panel).toBeVisible();
    await expect(openSurfaces(page)).toHaveCount(1);
  });

  test('closes a menu without an error where checkVisibility is missing (Safari 16.4 to 17.3)', async ({ page }) => {
    // Review I1: the project's browser floor is Safari 16.4; Element.checkVisibility arrived in Safari 17.4.
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => { delete (Element.prototype as { checkVisibility?: unknown }).checkVisibility; });
    await openCamp(page);
    expect(await page.evaluate(() => 'checkVisibility' in Element.prototype)).toBe(false);
    const touch = await touchLayout(page);
    // 2.0.4 part 3 (Decision 2): the chooser layout has no row of icons, so the focus goes back to ☰ there.
    const chooser = await chooserLayout(page);
    const burger = page.getByRole('button', { name: 'Menus', exact: true });
    const iconOf = (label: string) => chooser ? burger : railMenus(page).getByRole('button', { name: label, exact: true });
    const menu = await openMenu(page, 'Results');
    await menu.locator('[data-menu-close]').click();
    await expect(menu).toBeHidden();
    await nextFrames(page);
    // The focus goes back to the menu's icon, and the camp and the menu control stay: no error page replaced them.
    await expect(iconOf('Results')).toBeFocused();
    await expect(page.getByRole('application')).toBeVisible();
    if (touch || chooser) await expect(burger).toBeVisible();
    else await expect(rail(page)).toHaveAttribute('data-revealed', 'true');
    // Escape and the first Tab use the same visibility check.
    await openMenu(page, 'Gladiators');
    await page.keyboard.press('Escape');
    await expect(iconOf('Gladiators')).toBeFocused();
    expect(errors).toEqual([]);
  });

  // 2.0.4 part 3: the edge rail is not rendered while a menu is open, so its slide is read before the menu opens (Decision 1), and on a
  // desktop the framed window pops in, not the panel; the phone has the Menu chooser instead of a rail (Decision 2) and its sheet rises.
  test('shows the rail and panels without sliding when reduced motion is preferred', async ({ page }, testInfo) => {
    const desktop = testInfo.project.name === 'desktop';
    await openCamp(page);
    await revealRail(page);
    // The pointer layout slides the rail in.
    if (desktop) expect(await rail(page).evaluate(el => getComputedStyle(el).transitionDuration)).not.toBe('0s');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    if (desktop) expect(await rail(page).evaluate(el => getComputedStyle(el).transitionDuration)).toBe('0s');
    const panel = await openMenu(page, 'Arena');
    const moving = desktop ? page.locator('[data-menu-window]') : panel;
    expect(await moving.evaluate(el => getComputedStyle(el).animationName)).toBe('none');
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await moving.evaluate(el => getComputedStyle(el).animationName)).not.toBe('none');
  });
});

test.describe('the camp shell on touch', () => {
  test.skip(production, 'The shell checks use the fixture preview.');
  test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'mobile', 'Touch layout runs on the phone project.'); });

  test('opens menus from the ☰ button as bottom sheets and closes them by swipe or ×', async ({ page }) => {
    await openCamp(page);
    await expect(railMenus(page)).toBeHidden();
    const burger = page.getByRole('button', { name: 'Menus', exact: true });
    await expect(burger).toHaveAttribute('aria-expanded', 'false');
    await burger.click();
    await expect(burger).toHaveAttribute('aria-expanded', 'true');
    await expect(railIcons(page)).toHaveCount(RAIL.length);
    const view = page.viewportSize()!;
    const sheet = await settled(await openMenu(page, 'Arena'));
    const b = await boxOf(sheet);
    // 2.0.4 part 3 (Decision 2): the sheet keeps 6 px gutters (it spanned the width and sat on the bottom edge before).
    expect(Math.abs(b.x - 6)).toBeLessThanOrEqual(1);
    expect(Math.abs(b.width - (view.width - 12))).toBeLessThanOrEqual(1);
    expect(Math.abs(b.y + b.height - (view.height - 6))).toBeLessThanOrEqual(1);
    // Task 30: the paged menus (Arena is one) open tall, 62% of the height at least, with 96 px of the camp left above (see the Schedule below).
    expect(b.y).toBeGreaterThanOrEqual(90);
    expect(b.height).toBeGreaterThanOrEqual(view.height * 0.62 - 1);
    // Swiping the sheet's handle down closes it.
    const handle = await boxOf(sheet.getByTestId('sheet-handle'));
    const cdp = await page.context().newCDPSession(page);
    const point = (y: number) => [{ x: handle.x + handle.width / 2, y, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(handle.y + handle.height / 2) });
    for (let dy = 20; dy <= 140; dy += 20) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(handle.y + handle.height / 2 + dy) });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect(sheet).toBeHidden();
    // So does its × button.
    const results = await openMenu(page, 'Results');
    await results.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(results).toBeHidden();
    // A menu that is not paged keeps the shorter sheet: the camp shows above it (more than 20% of the height).
    const schedule = await settled(await openMenu(page, 'Schedule'));
    expect((await boxOf(schedule)).y).toBeGreaterThan(view.height * 0.2);
  });

  // 2.0.4 part 3 (Decision 2): ☰ opens the Menu chooser, the destinations in two columns and then the Camera row (the row of icons, with no
  // zoom buttons, before). At 360 x 640 it fits the phone: nothing scrolls sideways, and its last destination opens.
  test('shows the menu destinations in the chooser’s two columns, all in the phone’s width', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openCamp(page);
    await revealRail(page);
    const icons = railIcons(page);
    await expect(icons).toHaveCount(RAIL.length);
    const lefts = await icons.evaluateAll(els => els.map(e => Math.round(e.getBoundingClientRect().left)));
    expect(new Set(lefts).size, `icon lefts ${lefts.join(', ')}`).toBe(2);
    await expect(menuChooser(page).getByRole('group', { name: 'Camera' })).toBeVisible();
    const box = await boxOf(await settled(menuChooser(page)));
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    for (const icon of await icons.all()) {
      const b = await boxOf(icon);
      expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
    }
    await icons.last().click();
    await expect(menuDialog(page, LABELS.at(-1)!)).toBeVisible();
  });

  test('shrinks the player chip to the name and countdown on touch', async ({ page }) => {
    await openCamp(page);
    const chip = cornerChip(page);
    await expect(chip.getByTestId('chip-name')).toBeVisible();
    await expect(chip.getByTestId('chip-countdown')).toHaveText(/^\d{1,2}:\d\d$/);
    for (const id of ['chip-stamina', 'chip-money', 'chip-renown']) await expect(chip.getByTestId(id), id).toBeHidden();
  });

  test('scrolling inside a sheet never pans the camp', async ({ page, context }) => {
    // The sheet must have rows to scroll through: Show 50 puts the fifty standings read on the page (Patch 1.9 Task 32).
    await showChoice(context, { standings: 50 });
    await openCamp(page);
    const before = await camera(page);
    const sheet = await settled(await openMenu(page, 'Arena'));
    await expect(sheet.getByRole('table', { name: 'Bronze league standings' }).locator('tbody tr')).toHaveCount(50, { timeout: 15_000 });
    const body = sheet.getByTestId('menu-body');
    const b = await boxOf(body);
    // A finger drag up inside the sheet (real touch events, which the camp's window listeners also hear).
    const cdp = await page.context().newCDPSession(page);
    const x = b.x + b.width / 2, from = b.y + b.height * 0.85;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
    await touch('touchStart', from);
    for (let dy = 20; dy <= 300; dy += 20) await touch('touchMove', from - dy);
    await touch('touchEnd');
    await expect.poll(() => body.evaluate(el => el.scrollTop)).toBeGreaterThan(100);
    await nextFrames(page);
    expect(await camera(page)).toEqual(before);
  });

  test('fits sheets at 360×640 with no horizontal scroll', { tag: '@render' }, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openCamp(page);
    for (const label of LABELS) {
      const sheet = await settled(await openMenu(page, label));
      const b = await boxOf(sheet);
      expect(b.x, label).toBeGreaterThanOrEqual(0);
      expect(b.y, label).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width, label).toBeLessThanOrEqual(360);
      expect(b.y + b.height, label).toBeLessThanOrEqual(640.5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), label).toBe(true);
      expect(await sheet.getByTestId('menu-body').evaluate(el => el.scrollWidth <= el.clientWidth), label).toBe(true);
    }
  });
});

test('opens the same camp at / and /game/', async ({ page, context }) => {
  if (!production) await routeLiveReads(context, { world: { ...worldFixture, revision: 'live-1' } });
  for (const path of ['/', '/game/']) {
    await page.goto(path);
    await expect(page.getByRole('application').or(page.getByLabel('Camp view unavailable'))).toBeVisible({ timeout: 45_000 });
    // 2.0.4 part 3 (Decision 2): the chooser layout's navigation is ☰ alone (the Menu chooser opens from it).
    await expect(rail(page).or(page.getByRole('button', { name: 'Menus', exact: true }))).toBeAttached();
    await expect(cornerChip(page)).toBeVisible();
    await expect(page.locator('header:visible, footer:visible')).toHaveCount(0);
  }
  if (production) return;
  for (const path of ['/?mode=fixture', '/game/?mode=fixture']) {
    await openCamp(page, path);
    await expect(page.getByText('Fixture mode — progress is not saved online')).toBeVisible();
  }
});

test.describe('live failures in the shell', () => {
  test.skip(production, 'Live mode uses development-only intercepted Supabase transport.');

  test('says when the connection is lost and keeps the last known camp', async ({ page, context }) => {
    const world = { ...worldFixture, revision: 'live-1' };
    const live = await routeLiveReads(context, { world });
    await page.clock.install();
    await page.goto('/game/');
    await page.waitForFunction(n => window.__cloudiatorCamp?.state()?.ready === true && window.__cloudiatorCamp.world()?.actors.length === n, world.actors.length, { timeout: 45_000 });
    const lost = page.getByRole('status').filter({ hasText: 'Connection lost — showing the last known camp' });
    await expect(lost).toHaveCount(0);
    live.fail('world_revision');
    await page.clock.fastForward(30_000);
    await expect(lost).toBeVisible();
    expect(await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors.length)).toBe(world.actors.length);
    // Below the chip, never over it.
    expect(intersects(await boxOf(lost), await boxOf(cornerChip(page)))).toBe(false);
    live.fail('world_revision', false);
    await page.clock.fastForward(30_000);
    await expect(lost).toHaveCount(0);
  });

  test('says the connection is lost when a visitor’s public reads are refused', async ({ page, context }) => {
    // Final review Minor 2: a refusal (401, 42501) becomes the sync's `unauthenticated`, but a visitor has no session to
    // sign out, so it is a lost connection to them, never a silently empty camp.
    const world = { ...worldFixture, revision: 'live-1' };
    const live = await routeLiveReads(context, { world });
    live.refuse('world_revision');
    await page.clock.install();
    await page.goto('/game/');
    const lost = page.getByRole('status').filter({ hasText: 'Connection lost — showing the last known camp' });
    await expect(lost).toBeVisible({ timeout: 45_000 });
    await expect(joinButton(page)).toBeVisible();
    expect(live.requests.filter(r => r.table === 'world_revision').every(r => r.reader === null)).toBe(true);
    // Nothing to sign out: no Auth call at all.
    expect(live.authRequests).toEqual([]);
    // Served again at the next poll: the camp loads and the notice goes.
    live.refuse('world_revision', false);
    await page.clock.fastForward(30_000);
    await page.waitForFunction(n => window.__cloudiatorCamp?.state()?.ready === true && window.__cloudiatorCamp.world()?.actors.length === n, world.actors.length, { timeout: 45_000 });
    await expect(lost).toHaveCount(0);
  });

  test('never says the connection is lost while a rejected session is signed out', async ({ page, context }) => {
    // 13.5 review: the sync's `unauthenticated` (a stored session the server rejects) is no lost connection; the session
    // is signed out locally and the camp reads on as a visitor's. The sign-out is held here so that window stays open.
    await seedSession(context);
    const world = { ...worldFixture, revision: 'live-1' };
    const live = await routeLiveReads(context, { world, owner: ownerFixture });
    live.rejectSessions();
    let signingOut = false;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await context.route(`${SUPABASE_URL}/auth/v1/logout**`, async route => { signingOut = true; await held; await route.fallback(); });
    await page.goto('/game/');
    await expect.poll(() => signingOut, { timeout: 45_000 }).toBe(true);
    const lost = page.getByText('Connection lost — showing the last known camp');
    await nextFrames(page);
    await expect(lost).toHaveCount(0);
    release();
    await expect(joinButton(page)).toBeVisible();
    await page.waitForFunction(n => window.__cloudiatorCamp?.world()?.actors.length === n, world.actors.length, { timeout: 45_000 });
    await expect(lost).toHaveCount(0);
  });

  test('tells a player when their gladiator could not be refreshed and keeps the last one shown', async ({ page, context }) => {
    await seedSession(context);
    const live = await routeLiveReads(context, { world: emptyWorld(), owner: ownerFixture });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const panel = await openMenu(page, 'My gladiator');
    await expect(panel.getByRole('heading', { name: 'Aster', exact: true })).toBeVisible();
    const stale = panel.getByRole('status').filter({ hasText: 'could not be refreshed' });
    await expect(stale).toHaveCount(0);
    live.fail('owner_state');
    // A tab return reads the owner only 2 s or more after the last read (final review Minor 5).
    await page.waitForTimeout(2_100);
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect(stale).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Aster', exact: true })).toBeVisible();
    live.fail('owner_state', false);
    await panel.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(stale).toHaveCount(0);
  });
});
