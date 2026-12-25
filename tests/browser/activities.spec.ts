import { randomUUID } from 'node:crypto';
import type { Schedule } from '@contracts/commands';
import { contrastIssues, focusedElement, noHorizontalScroll } from './a11y-helpers';
import { aerie, asking, deepBooking, HEADERS, joined, player, SLOT, WEEK, type State } from './booked-fixture';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { routeLiveReads, SLOT_MS } from './live-routes';
import { rotationsFixture } from './rotations-fixture';
import { pickerBar, pickerRoot } from './schedule-helpers';
import { sectionTab } from './section-helpers';
import { expectOwnerShown, menuDialog, openMenu, quietArrivals, railIcons, revealRail } from './shell-helpers';

// 2.0.9 part 1: the Activities menu lists every place with its level, team, time and stamina; Go opens Schedule on the right part of the
// day with that card chosen, and never saves. Live transport: the owner, the reads and the commands are routed (`booked-fixture.ts`,
// `rotations-fixture.ts`). The morning runs, so an expedition goes to the afternoon.

/** `player` with the day save answered, and everything it was sent. */
async function signedIn(context: BrowserContext, page: Page, state: State = {}) {
  const saves: Record<string, unknown>[] = [];
  const fixture = await player(context, page, state);
  let owner = fixture.owner;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    if (command.kind !== 'edit-day-schedule') return route.fallback();
    saves.push(command);
    owner = { ...owner, schedule: command.day as Schedule, scheduleVersion: owner.scheduleVersion + 1 };
    fixture.live.setOwner(owner);
    return route.fulfill({ headers: HEADERS, json: { ok: true, receiptId: randomUUID(), value: { version: owner.scheduleVersion,
      receivedAtMs: fixture.world.serverNowMs, parts: { morning: null, afternoon: { effectiveSlotIndex: SLOT, effectiveAtMs: SLOT * SLOT_MS }, evening: null } } } });
  });
  return { ...fixture, saves };
}

const activities = async (page: Page) => openMenu(page, 'Activities');
const row = (menu: Locator, name: string) => menu.getByRole('listitem').filter({ has: menu.page().getByRole('heading', { name, exact: true }) });
const go = (menu: Locator, name: string) => menu.getByRole('button', { name: `Go: ${name}`, exact: true });
const schedule = (page: Page) => menuDialog(page, 'Schedule');
const card = (menu: Locator) => pickerRoot(menu).getByRole('heading', { level: 2 });
const phaseButton = (menu: Locator, phase: 'Morning' | 'Afternoon' | 'Evening') => menu.getByRole('button', { name: phase, exact: true });

/** Go on `name`, then the picker it opens: the part pressed and the card on screen. */
async function goTo(page: Page, name: string, phase: 'Morning' | 'Afternoon' | 'Evening') {
  await go(await activities(page), name).click();
  const menu = schedule(page);
  await expect(card(menu)).toHaveText(name);
  await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'big');
  await expect(phaseButton(menu, phase)).toHaveAttribute('aria-pressed', 'true');
  return menu;
}

test.describe('the Activities menu', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in menus use development-only routed data.');
  test.beforeEach(async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  });

  test('lists every place with its facts, filtered by the chips, after Schedule', async ({ page, context }, info) => {
    await signedIn(context, page);
    await revealRail(page);
    await expect(railIcons(page).nth(2)).toHaveAttribute('data-menu-icon', 'activities');
    await expect(railIcons(page).nth(1)).toHaveAttribute('data-menu-icon', 'schedule');
    const menu = await activities(page);
    await expect(menu.getByText('Every place your gladiator can go, the level it needs, and when it runs. Go opens your schedule with it chosen.', { exact: true })).toBeVisible();
    const chips = menu.getByRole('group', { name: 'Activity filters', exact: true }).getByRole('button');
    await expect(chips).toHaveText([/^All18/, /^Arena2/, /^Expeditions7/, /^Dungeons6/, /^Bookings3/]);
    await expect(menu.getByRole('listitem')).toHaveCount(18);
    await expect(row(menu, 'Wolf Den')).toContainText('Level 3Party · auto-fillAfternoons⚡ 40');
    await expect(row(menu, 'Tournaments')).toContainText('No stamina');
    await expect(row(menu, 'Wolf Den').locator('[data-card-picture]')).toHaveAttribute('data-card-picture', 'wolf-den');
    // The whole 216 x 106 card picture, scaled to the mockup's size (never a window into it): 132 x 65, on a phone 96 x 47.
    const [width, height] = info.project.name === 'mobile' ? [96, 47] : [132, 65];
    const picture = row(menu, 'Wolf Den').locator('[data-card-picture]');
    const [frame, sprite] = await Promise.all([picture.locator('..').boundingBox(), picture.locator('span').boundingBox()]);
    expect([Math.round(frame!.width), Math.round(frame!.height)]).toEqual([width, height]);
    expect([Math.round(sprite!.width), Math.round(sprite!.height)]).toEqual([width, height]);
    expect(Math.abs(sprite!.x - frame!.x)).toBeLessThan(1);
    expect(Math.abs(sprite!.y - frame!.y)).toBeLessThan(1);
    await expect(picture.locator('span')).toHaveCSS('image-rendering', 'pixelated');
    // The keyboard reaches the chips and Go; a chip shows its group alone.
    await chips.nth(3).focus();
    await page.keyboard.press('Enter');
    await expect(chips.nth(3)).toHaveAttribute('aria-pressed', 'true');
    await expect(menu.getByRole('listitem')).toHaveCount(6);
    await chips.nth(4).focus();
    await page.keyboard.press('Tab');
    await expect(go(menu, 'Wolf Den')).toBeFocused();
    await chips.nth(0).click();
    expect(await contrastIssues(menu.locator('[data-activities]'))).toEqual([]);
    expect(await noHorizontalScroll(page)).toBe(true);
    await menu.screenshot({ path: info.outputPath('activities.png') });
  });

  test('Go opens Schedule on that part with the card chosen and saves nothing', async ({ page, context }) => {
    const flow = await signedIn(context, page);
    // By keyboard: the focus goes on into the Schedule, never to the page.
    await go(await activities(page), 'Wolf Den').focus();
    await page.keyboard.press('Enter');
    const menu = schedule(page);
    await expect(card(menu)).toHaveText('Wolf Den');
    await expect(phaseButton(menu, 'Afternoon')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => focusedElement(page)).not.toBe('body');
    expect(flow.saves).toEqual([]);
    expect(flow.sent).toEqual([]);
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await menu.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await expect.poll(() => flow.saves.length).toBe(1);
    expect(flow.saves[0]).toMatchObject({ day: { afternoon: { kind: 'dungeon', dungeonId: 'wolf-den' } } });
    // Closing Schedule forgets the request: opening it again shows the schedule, not the picker.
    await menu.getByRole('button', { name: 'Close', exact: true }).click();
    const again = await openMenu(page, 'Schedule');
    await expect(again.locator('[data-slot="afternoon"]')).toBeVisible();
    await expect(pickerRoot(again)).toHaveCount(0);
  });

  test('the Arena goes to the evening and an expedition to the next part of the day', async ({ page, context }) => {
    await signedIn(context, page);
    let menu = await goTo(page, 'Arena', 'Evening');
    await menu.getByRole('button', { name: 'Back to schedule', exact: true }).click();
    await menu.getByRole('button', { name: 'Close', exact: true }).click();
    menu = await goTo(page, 'Woodland Path', 'Afternoon');
  });

  test('Go on a locked part asks first, as Schedule does', async ({ page, context }) => {
    await signedIn(context, page, { party: joined() });
    await go(await activities(page), 'Wolf Den').click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Leave Varro’s party?' })).toBeVisible();
    await expect(pickerRoot(schedule(page))).toHaveCount(0);
    await question.getByRole('button', { name: 'Leave and change', exact: true }).click();
    await expect(card(schedule(page))).toHaveText('Wolf Den');
  });

  test('Go on a booked afternoon by a raid asks first too', async ({ page, context }) => {
    await signedIn(context, page, { raid: aerie() });
    await go(await activities(page), 'Wolf Den').click();
    await expect(asking(page)).toBeVisible();
    await expect(pickerRoot(schedule(page))).toHaveCount(0);
  });

  test('Go waits for the booking reads before it opens a part a booking may hold', async ({ page, context }) => {
    const flow = await signedIn(context, page, { deep: { booking: deepBooking() } });
    const list = await activities(page);
    const release = flow.holdDeep();
    await go(list, 'Wolf Den').click();
    await expect(schedule(page).locator('[data-slot="afternoon"]')).toBeVisible();
    await expect(pickerRoot(schedule(page))).toHaveCount(0);
    release();
    await expect(asking(page)).toBeVisible();
    await expect(pickerRoot(schedule(page))).toHaveCount(0);
  });

  test('Go on Tournaments opens Tournaments', async ({ page, context }) => {
    const flow = await signedIn(context, page);
    await go(await activities(page), 'Tournaments').click();
    await expect(menuDialog(page, 'Tournaments')).toBeVisible();
    await expect(schedule(page)).toHaveCount(0);
    expect(flow.saves).toEqual([]);
  });

  test('a booking used this week keeps its row, and the picker says so', async ({ page, context }) => {
    await signedIn(context, page);
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST' || route.request().postDataJSON().kind !== 'read-deep') return route.fallback();
      return route.fulfill({ headers: HEADERS, json: { ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, attemptUsed: true, booking: null } } });
    });
    const list = await activities(page);
    await expect(row(list, 'The Deep')).toHaveCount(1);
    await goTo(page, 'The Deep', 'Afternoon');
    await expect(pickerBar(schedule(page))).toContainText('Attempt used.');
  });

  test('a level-up unlocks rows on the next owner read', async ({ page, context }, info) => {
    const flow = await signedIn(context, page, { level: 14 });
    const menu = await activities(page);
    await expect(row(menu, 'The Deep')).toContainText('🔒 Level 15 needed');
    await expect(row(menu, 'The Deep')).toHaveAttribute('data-locked', '');
    await expect(go(menu, 'The Deep')).toHaveCount(0);
    expect(await contrastIssues(menu.locator('[data-activities]'))).toEqual([]);
    await row(menu, 'The Deep').screenshot({ path: info.outputPath('locked.png') });
    flow.live.setOwner({ ...flow.owner, progression: { ...flow.owner.progression, level: 15 } });
    flow.live.setWorld({ ...flow.world, revision: randomUUID() });
    await expect.poll(async () => {
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
      return go(menu, 'The Deep').count();
    }, { timeout: 20_000, intervals: [500, 1_000, 2_200] }).toBe(1);
  });

  // 2.0.6: "Menus open" decides the height of a phone's sheet, for this menu as for every other. Both fit one scrolling list.
  for (const phoneSheet of ['half', 'full'] as const) {
    test.describe(`Menus open: ${phoneSheet} screen`, () => {
      test.use({ menuPrefs: { lists: 'pages', size: 'large', phoneSheet } });

      test('the menu follows the setting on a phone, one list, rows stacked with a full-width Go', async ({ page, context }, info) => {
        test.skip(info.project.name !== 'mobile', 'The phone layout.');
        await signedIn(context, page);
        const menu = await activities(page);
        if (phoneSheet === 'half') await expect.poll(async () => Math.abs((await menu.boundingBox())!.height - 740 * 0.62)).toBeLessThan(2);
        else await expect.poll(async () => (await menu.boundingBox())!.height).toBeGreaterThan(740 * 0.62 + 40);
        await expect(menu.getByRole('navigation', { name: 'Pages' })).toHaveCount(0);
        await expect(menu.getByRole('listitem')).toHaveCount(18);
        const item = row(menu, 'Wolf Den');
        const [whole, picture, button] = await Promise.all([item.boundingBox(), item.locator('[data-card-picture]').locator('..').boundingBox(),
          go(menu, 'Wolf Den').boundingBox()]);
        expect(button!.y).toBeGreaterThan(picture!.y + picture!.height - 1);
        expect(button!.width).toBeGreaterThan(whole!.width - 24);
        expect(button!.height).toBeGreaterThanOrEqual(44);
        expect(await noHorizontalScroll(page)).toBe(true);
        await menu.screenshot({ path: info.outputPath(`activities-phone-${phoneSheet}.png`) });
      });
    });
  }

  test('a visitor has no Activities', async ({ page, context }) => {
    await quietArrivals(context);
    await routeLiveReads(context, { world: { revision: 'empty-1', serverNowMs: Date.now(), slotIndex: Math.floor(Date.now() / SLOT_MS), actors: [] }, rulesVersion: 'v4' });
    await page.goto('/game/');
    await revealRail(page);
    await expect(page.getByTestId('menu-rail').locator('[data-menu-icon="arena"]')).toHaveCount(1);
    await expect(page.getByTestId('menu-rail').locator('[data-menu-icon="activities"]')).toHaveCount(0);
  });

  test('with a rotation on, Go opens the plan Schedule opens by default for that part', async ({ page, context }) => {
    const flow = await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    await expectOwnerShown(page, flow.owner.name);
    const menu = await goTo(page, 'Wolf Den', 'Afternoon');
    await expect(menu.getByText('Schedule · Rotation · Day 1', { exact: true })).toBeVisible();
    expect(flow.commands).toEqual([]);
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(sectionTab(menu, 'Rotation')).toHaveAttribute('aria-selected', 'true');
    await expect(menu.getByRole('article', { name: 'Afternoon', exact: true })).toContainText('Wolf Den');
    expect(flow.commands).toEqual([]);
    await menu.getByRole('button', { name: 'Save rotation', exact: true }).click();
    await expect.poll(() => flow.sent()).toEqual(['save-rotation']);
    expect(flow.commands[0]).toMatchObject({ days: [{ afternoon: { kind: 'dungeon', dungeonId: 'wolf-den' } }, {}, {}] });
  });

  test('with a rotation on, a booking goes to the afternoon’s booking card', async ({ page, context }) => {
    const flow = await rotationsFixture(context, { active: true, deep: 'free' });
    await page.goto('/game/');
    await expectOwnerShown(page, flow.owner.name);
    const menu = await goTo(page, 'The Deep', 'Afternoon');
    await expect(pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true })).toBeVisible();
    expect(flow.commands).toEqual([]);
    expect(flow.deepCommands).toEqual([]);
  });
});
