import { randomUUID } from 'node:crypto';
import type { Schedule } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import type { PveRolesState } from '@contracts/roles';
import type { RotationCommand } from '@contracts/rotations';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { focusDrops, noHorizontalScroll, watchFocus } from './a11y-helpers';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { routeLiveReads, seedSession } from './live-routes';
import { MORNING, rotationsFixture } from './rotations-fixture';
import { pageToTile, pickerBar, pickerRoot, showAllTiles, tile } from './schedule-helpers';
import { sectionStrip, sectionTab, shownSection } from './section-helpers';
import { expectOwnerShown, menuDialog, openMenu, quietArrivals, railMenus, revealRail } from './shell-helpers';

// 2.0.4 part 3, Task 5 (design Decisions 4, 5, 7 and 8): the Schedule page's section tabs, the slot cards with their pictures, the picture
// picker in the Regular schedule, Day plans and a rotation draft, and the Requirements section. Live transport: the owner and the commands
// are routed here, as in `pve30.spec.ts` and `rotations-fixture.ts`.
const SLOT = 373_249;
const NOW = SLOT * 4_800_000 - 10_000;
const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const ROLE_PROGRESS: PveRolesState['progress'] = {
  tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 },
};
const SLOT_CONFLICT = 'This day plan changed. Review the latest plan and try again.';
const CLOSED = 'This slot has started or has a booking';
const DAILY_LIMIT = 'You’ve reached today’s limit for rotation and day plan changes. Try again next game day.';

type Options = { level?: number; rulesVersion?: 'v3' | 'v4'; hard?: 'unlocked' | 'failing' };

/** A signed-in owner on the Regular schedule just before the afternoon (the morning runs), with the commands this spec checks routed. */
async function player(context: BrowserContext, page: Page, { level = 22, rulesVersion = 'v4', hard = 'unlocked' }: Options = {}) {
  const user = await seedSession(context);
  await quietArrivals(context);
  let owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: SLOT - 1,
    progression: { ...ownerFixture.progression, level, earnedAttributePoints: 10, unspentAttributePoints: 0 },
    currentBuild: { ...ownerFixture.currentBuild, allocations: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 } } };
  const world = { ...worldFixture, serverNowMs: NOW, slotIndex: SLOT - 1 };
  const live = await routeLiveReads(context, { owner, ownerAccountId: user.id, world, rulesVersion, serverNowMs: () => NOW });
  const sent: Record<string, unknown>[] = [];
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: HEADERS });
    if (command.kind === 'read-hard-mode') {
      return hard === 'failing' ? reply({ ok: false, code: 'unavailable' }, 503)
        : reply({ ok: true, value: { unlockedDepths: [15], unlockedDungeons: ['siltgate-cistern', 'ashvault-foundry'], dungeonBonusWeekStartMs: null } });
    }
    if (command.kind === 'read-pve-roles') {
      return reply({ ok: true, value: { revision: 0, level, roleId: null, effectiveSlotIndex: null, presets: {}, progress: ROLE_PROGRESS } });
    }
    if (command.kind === 'edit-day-schedule') {
      sent.push(command);
      owner = { ...owner, schedule: command.day as Schedule, scheduleVersion: owner.scheduleVersion + 1 };
      live.setOwner(owner);
      return reply({ ok: true, receiptId: randomUUID(), value: { version: owner.scheduleVersion, receivedAtMs: NOW, parts: {
        morning: null, afternoon: { effectiveSlotIndex: SLOT, effectiveAtMs: SLOT * 4_800_000 }, evening: null,
      } } });
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { sent, owner: () => owner,
    /** A background owner read: the owner becomes `next`, and the tab's return reads it (repeated past the return-read gap until `shown`). */
    async refresh(next: OwnerState, shown: () => Promise<unknown>) {
      owner = next;
      live.setOwner(next);
      live.setWorld({ ...world, revision: randomUUID() });
      await expect.poll(async () => {
        await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
        try { await shown(); return true; } catch { return false; }
      }, { timeout: 20_000, intervals: [500, 1_000, 2_200] }).toBe(true);
    } };
}

/** The Regular schedule's card of a part (`data-slot`). */
const slotCard = (menu: Locator, phase: 'morning' | 'afternoon' | 'evening') => menu.locator(`[data-slot="${phase}"]`);
/** A Day plans or rotation card of a part (the cards are named by their part). */
const dayCard = (menu: Locator, phase: string) => menu.getByRole('article', { name: phase, exact: true });
/** The open big card's heading. */
const cardName = (menu: Locator) => pickerRoot(menu).getByRole('heading', { level: 2 });

/** A horizontal swipe on `target` by touch events (the picker's card listens for a touch that starts on it and ends `dx` away). */
async function swipe(target: Locator, dx: number) {
  await target.evaluate((element, distance) => {
    const box = element.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const touch = (clientX: number) => new Touch({ identifier: 7, target: element, clientX, clientY: y });
    element.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, cancelable: true, touches: [touch(x)], changedTouches: [touch(x)] }));
    element.dispatchEvent(new TouchEvent('touchend', { bubbles: true, cancelable: true, touches: [], changedTouches: [touch(x + distance)] }));
  }, dx);
}

/** Opens `name`'s big card from the tiles of every type. */
async function openCard(menu: Locator, name: string) {
  await showAllTiles(menu);
  await (await pageToTile(menu, name)).click();
  await expect(cardName(menu)).toHaveText(name);
}

/** Opens the Schedule menu's picker on the Regular schedule's afternoon. */
async function editAfternoon(page: Page) {
  const menu = await openMenu(page, 'Schedule');
  await slotCard(menu, 'afternoon').getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
  await expect(pickerRoot(menu)).toBeVisible();
  return menu;
}

const intersects = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

test.describe('Schedule picture cards', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in schedules use development-only routed data.');
  test.beforeEach(async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  });

  test('edit_opens_the_picker_and_use_activity_saves', async ({ context, page }, info) => {
    const flow = await player(context, page);
    const menu = await openMenu(page, 'Schedule');
    const afternoon = slotCard(menu, 'afternoon');
    const edit = afternoon.getByRole('button', { name: 'Edit Afternoon activity', exact: true });
    await expect(edit).toHaveAttribute('id', 'schedule-afternoon');
    await expect(edit).toHaveText('Edit');
    await expect(afternoon.locator('[data-card-picture]')).toHaveAttribute('data-card-picture', 'woodland');
    await expect(afternoon).toContainText('Woodland Path');
    await edit.click();
    await expect(menu.getByTestId('menu-title')).toHaveText('Choose an activity');
    await expect(menu.getByText('Schedule · Regular', { exact: true })).toBeVisible();
    await expect(menu).toHaveAttribute('data-rail-hidden', '');
    if (info.project.name === 'desktop') await expect(page.locator('[data-testid="menu-rail"]:visible')).toHaveCount(0);
    await expect(menu.getByRole('button', { name: 'Back to schedule', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Close', exact: true })).toHaveCount(0);
    // The picker takes the body: the slot list and the section tabs are not drawn under it.
    await expect(slotCard(menu, 'afternoon')).toHaveCount(0);
    await expect(sectionStrip(menu)).toHaveCount(0);
    await openCard(menu, 'Siltgate Cistern');
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(afternoon).toContainText('Siltgate Cistern');
    await expect(page.locator('#schedule-afternoon')).toBeFocused();
    await menu.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await expect.poll(() => flow.sent.length).toBe(1);
    expect(flow.sent[0]).toMatchObject({ kind: 'edit-day-schedule' });
    expect((flow.sent[0].day as Schedule).afternoon).toEqual({ kind: 'dungeon', dungeonId: 'siltgate-cistern' });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('the_card_shown_is_the_card_applied', async ({ context, page }, info) => {
    const flow = await player(context, page);
    const menu = await editAfternoon(page);
    await openCard(menu, 'Siltgate Cistern');
    if (info.project.name === 'mobile') await swipe(cardName(menu), -120);
    else await page.keyboard.press('ArrowRight');
    await expect(cardName(menu)).toHaveText('Ashvault Foundry');
    const difficulty = menu.getByRole('group', { name: 'Difficulty', exact: true });
    await difficulty.getByRole('radio', { name: 'Hard', exact: true }).check();
    const select = menu.getByRole('combobox', { name: 'Activity type', exact: true });
    if (info.project.name === 'mobile') await select.selectOption('dungeon');
    else await menu.getByRole('group', { name: 'Activity type', exact: true }).getByRole('button', { name: /^Dungeons/ }).click();
    await expect(cardName(menu)).toHaveText('Ashvault Foundry');
    // A background owner read of the same schedule version (the stamina changed) leaves the card and its modes as they are.
    await flow.refresh({ ...flow.owner(), stamina: { current: 90, maximum: 104 } },
      () => expect(menu.getByText('Level 22 · Stamina 90 / 104', { exact: true })).toBeVisible({ timeout: 500 }));
    await expect(cardName(menu)).toHaveText('Ashvault Foundry');
    await expect(difficulty.getByRole('radio', { name: 'Hard', exact: true })).toBeChecked();
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(slotCard(menu, 'afternoon')).toContainText('Ashvault Foundry');
    await menu.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await expect.poll(() => flow.sent.length).toBe(1);
    expect((flow.sent[0].day as Schedule).afternoon).toEqual({ kind: 'dungeon', dungeonId: 'ashvault-foundry', difficulty: 'hard' });
  });

  test('keyboard_through_the_picker', async ({ context, page }, info) => {
    test.skip(info.project.name === 'mobile', 'Keyboard and pointer hover on the desktop layout.');
    await player(context, page);
    const menu = await editAfternoon(page);
    await showAllTiles(menu);
    const tiles = pickerRoot(menu).locator('[data-card-key]');
    await tiles.nth(0).focus();
    await page.keyboard.press('Tab');
    await expect(tiles.nth(1)).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(tiles.nth(2)).toBeFocused();
    // The pointer over another tile leaves the focus where it was.
    await tiles.nth(4).hover();
    await expect(tiles.nth(2)).toBeFocused();
    const third = ((await tiles.nth(2).getAttribute('aria-label')) ?? '').split(',')[0];
    await page.keyboard.press('Enter');
    await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'big');
    await expect(cardName(menu)).toHaveText(third);
    // Arrow keys inside a radio group move the radio, never the card.
    await page.keyboard.press('Escape');
    await openCard(menu, 'Siltgate Cistern');
    const normal = menu.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('radio', { name: 'Normal', exact: true });
    await normal.focus();
    await page.keyboard.press('ArrowRight');
    await expect(menu.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('radio', { name: 'Hard', exact: true })).toBeChecked();
    await expect(cardName(menu)).toHaveText('Siltgate Cistern');
    await page.keyboard.press('Escape');
    await openCard(menu, 'The Deep');
    const depth = menu.getByRole('group', { name: 'Depth', exact: true });
    await depth.getByRole('radio', { name: '15', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(depth.getByRole('radio', { name: '20', exact: true })).toBeChecked();
    await expect(cardName(menu)).toHaveText('The Deep');
  });

  test('escape_ladder', async ({ context, page }) => {
    await player(context, page);
    const menu = await editAfternoon(page);
    await openCard(menu, 'Siltgate Cistern');
    await page.keyboard.press('Escape');
    await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'tiles');
    await expect(tile(menu, 'Siltgate Cistern')).toBeFocused();
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(page.locator('#schedule-afternoon')).toBeFocused();
    await expect(menu).toBeVisible();

    // The same with the focus on the header's Back to schedule.
    await page.locator('#schedule-afternoon').click();
    await openCard(menu, 'Siltgate Cistern');
    const back = menu.getByRole('button', { name: 'Back to schedule', exact: true });
    await back.focus();
    await page.keyboard.press('Escape');
    await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'tiles');
    await expect(tile(menu, 'Siltgate Cistern')).toBeFocused();
    await back.focus();
    await page.keyboard.press('Escape');
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(page.locator('#schedule-afternoon')).toBeFocused();
    await expect(menu).toBeVisible();

    // Pressing Back to schedule leaves the picker from the big card at once.
    await page.locator('#schedule-afternoon').click();
    await openCard(menu, 'Siltgate Cistern');
    await back.focus();
    await page.keyboard.press('Enter');
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(page.locator('#schedule-afternoon')).toBeFocused();
    await expect(menu.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
  });

  test('escape_ladder_confirm', async ({ context, page }) => {
    // The "Use your rotation?" confirm is on the Rotation tab (a saved rotation not in use); Escape closes only the confirm.
    await quietArrivals(context);
    await rotationsFixture(context, { saved: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Rotation').click();
    const use = menu.getByRole('button', { name: 'Use rotation', exact: true });
    await use.click();
    const confirm = menu.getByRole('dialog', { name: 'Use your rotation?', exact: true });
    await expect(confirm).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(confirm).toHaveCount(0);
    await expect(menu).toBeVisible();
    await expect(use).toBeFocused();
  });

  test('day_plans_save_this_change', async ({ context, page }) => {
    await quietArrivals(context);
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Day plans').click();
    await dayCard(menu, 'Afternoon').getByRole('button', { name: 'Change once Afternoon', exact: true }).click();
    await expect(menu.getByText('Schedule · Today', { exact: true })).toBeVisible();
    await openCard(menu, 'Slatewater Ford');
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Today · This slot only');
    await pickerBar(menu).getByRole('button', { name: 'Save this change', exact: true }).click();
    await expect(menu.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();
    await expect(pickerRoot(menu)).toHaveCount(0);
    expect(fixture.commands).toEqual([expect.objectContaining({ kind: 'set-day-override', slotIndex: MORNING + 1, expectedVersion: 0,
      choice: { kind: 'expedition', expeditionId: 'slatewater-ford' } })]);
    await expect(dayCard(menu, 'Afternoon')).toContainText('Slatewater Ford');
    await expect(dayCard(menu, 'Afternoon').getByRole('button', { name: 'Edit Afternoon', exact: true })).toBeFocused();
  });

  test('day_plan_retry_keeps_operation', async ({ context, page }) => {
    await quietArrivals(context);
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Day plans').click();
    fixture.failSlotNext();
    await dayCard(menu, 'Evening').getByRole('button', { name: 'Change once Evening', exact: true }).click();
    await openCard(menu, 'Arena');
    await pickerBar(menu).getByRole('button', { name: 'Save this change', exact: true }).click();
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Couldn’t confirm this change. Try again.');
    await pickerBar(menu).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(menu.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();
    const slots = fixture.commands.filter((command): command is Extract<RotationCommand, { kind: 'set-day-override' }> => command.kind === 'set-day-override');
    expect(slots).toHaveLength(2);
    expect(slots[1].operationId).toBe(slots[0].operationId);
    expect(slots[1]).toMatchObject({ slotIndex: MORNING + 2, choice: { kind: 'arena' } });

    // A conflict answer: today's words.
    fixture.failSlotNext('conflict');
    await dayCard(menu, 'Afternoon').getByRole('button', { name: 'Change once Afternoon', exact: true }).click();
    await openCard(menu, 'Training');
    await pickerBar(menu).getByRole('button', { name: 'Save this change', exact: true }).click();
    await expect(menu.getByText(SLOT_CONFLICT, { exact: true })).toBeVisible();
  });

  test('day_plan_refusal_says_why', async ({ context, page }) => {
    // Fix round 1 (review Important 3): a refusal that cannot be retried (the day's limit of changes) leaves the picker, as a conflict
    // does, so today's words show (an alert) with the focus back on the row's Change once; nothing is sent again.
    await quietArrivals(context);
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Day plans').click();
    fixture.failSlotNext('daily-limit');
    await dayCard(menu, 'Evening').getByRole('button', { name: 'Change once Evening', exact: true }).click();
    await openCard(menu, 'Arena');
    await pickerBar(menu).getByRole('button', { name: 'Save this change', exact: true }).click();
    await expect(menu.getByRole('alert').filter({ hasText: DAILY_LIMIT })).toBeVisible();
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(dayCard(menu, 'Evening').getByRole('button', { name: 'Change once Evening', exact: true })).toBeFocused();
    expect(fixture.commands.filter(command => command.kind === 'set-day-override')).toHaveLength(1);
  });

  test('rotation_draft_use_activity', async ({ context, page }) => {
    await quietArrivals(context);
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Rotation').click();
    await menu.getByRole('button', { name: 'Create rotation', exact: true }).click();
    await menu.getByRole('button', { name: 'Day 2', exact: true }).click();
    await dayCard(menu, 'Evening').getByRole('button', { name: 'Edit Evening', exact: true }).click();
    await expect(menu.getByText('Schedule · Rotation · Day 2', { exact: true })).toBeVisible();
    await openCard(menu, 'Arena');
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Evening · Rotation draft');
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(dayCard(menu, 'Evening')).toContainText('Arena');
    await expect(dayCard(menu, 'Evening').getByRole('button', { name: 'Edit Evening', exact: true })).toBeFocused();
    expect(fixture.commands).toEqual([]);
    await menu.getByRole('button', { name: 'Save rotation', exact: true }).click();
    await expect.poll(() => fixture.commands.length).toBe(1);
    expect(fixture.commands[0]).toMatchObject({ kind: 'save-rotation', days: [{ evening: { kind: 'rest' } }, { evening: { kind: 'arena' } }, { evening: { kind: 'rest' } }] });
  });

  test('phone_360_picker', async ({ context, page }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone layout.');
    await player(context, page);
    const menu = await editAfternoon(page);
    // The header: its own row for the phase switch, the player line stacked, nothing past the 360 px width.
    const head = await menu.getByTestId('menu-title').evaluate(title => {
      const row = title.parentElement!.parentElement!;
      return { fits: row.scrollWidth <= row.clientWidth + 1, right: row.getBoundingClientRect().right };
    });
    expect(head.fits).toBe(true);
    expect(head.right).toBeLessThanOrEqual(360);
    for (const part of [menu.getByRole('group', { name: 'Time of day', exact: true }), menu.getByText(/^Level 22 · Stamina /),
      menu.getByRole('button', { name: 'Back to schedule', exact: true })]) {
      const box = (await part.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
    await expect(menu.getByRole('combobox', { name: 'Activity type', exact: true })).toBeVisible();
    await showAllTiles(menu);
    const tiles = pickerRoot(menu).locator('[data-card-key]');
    const [first, second, third] = [(await tiles.nth(0).boundingBox())!, (await tiles.nth(1).boundingBox())!, (await tiles.nth(2).boundingBox())!];
    expect(Math.abs(first.y - second.y)).toBeLessThan(1);
    expect(third.y).toBeGreaterThan(first.y + first.height - 1);
    await openCard(menu, 'Siltgate Cistern');
    // Fix round 1 (review Important 2): the sheet opens tall while the picker shows, so the card's name and facts show above the action
    // bar as it opens, with nothing scrolled.
    await expect(menu).toHaveAttribute('data-sheet-expanded', '');
    expect(await menu.getByTestId('menu-body').evaluate(body => body.scrollTop)).toBe(0);
    const barTop = (await pickerBar(menu).boundingBox())!.y;
    for (const part of [cardName(menu), pickerRoot(menu).getByText('40 base stamina', { exact: true })]) {
      await expect(part).toBeInViewport({ ratio: 1 });
      const box = (await part.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(barTop);
    }
    // One column: the picture above the name.
    const picture = (await pickerRoot(menu).locator('[data-card-picture]').first().boundingBox())!;
    const name = (await cardName(menu).boundingBox())!;
    expect(name.y).toBeGreaterThanOrEqual(picture.y + picture.height - 1);
    await menu.getByRole('button', { name: 'Normal ↓', exact: true }).click();
    const difficulty = menu.getByRole('group', { name: 'Difficulty', exact: true });
    await expect(difficulty).toBeInViewport();
    expect(intersects((await pickerBar(menu).boundingBox())!, (await difficulty.boundingBox())!)).toBe(false);
    // A swipe that starts on a radio changes nothing.
    await swipe(difficulty.getByRole('radio', { name: 'Hard', exact: true }), -140);
    await expect(cardName(menu)).toHaveText('Siltgate Cistern');
    expect(await noHorizontalScroll(page)).toBe(true);
    // Leaving the picker (Back to schedule leaves it from the big card at once) gives the sheet back its own size.
    await menu.getByRole('button', { name: 'Back to schedule', exact: true }).click();
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(menu).not.toHaveAttribute('data-sheet-expanded', '');
  });

  test('grid_modes_and_size_after_reload', async ({ context, page }) => {
    await player(context, page);
    let menu = await editAfternoon(page);
    await showAllTiles(menu);
    // The fixture's Lists: Pages.
    await expect(menu.getByRole('button', { name: 'Next ›', exact: true })).toBeVisible();
    const paged = await pickerRoot(menu).locator('[data-card-key]').count();
    await menu.getByRole('button', { name: 'Lists: Pages', exact: true }).click();
    await expect(menu.getByRole('button', { name: 'Next ›', exact: true })).toHaveCount(0);
    expect(await pickerRoot(menu).locator('[data-card-key]').count()).toBeGreaterThan(paged);
    await menu.getByRole('group', { name: 'Card size', exact: true }).getByRole('button', { name: 'Big cards', exact: true }).click();
    await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'big');
    await page.reload();
    await expectOwnerShown(page, 'Aster');
    menu = await openMenu(page, 'Schedule');
    await slotCard(menu, 'afternoon').getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'big');
    await expect(cardName(menu)).toHaveText('Woodland Path');
  });

  test('hard_read_failing', async ({ context, page }) => {
    await player(context, page, { hard: 'failing' });
    const menu = await editAfternoon(page);
    await openCard(menu, 'Siltgate Cistern');
    await expect(menu.getByText('Win this dungeon on Normal to unlock Hard.', { exact: true })).toBeVisible();
    await expect(menu.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('radio', { name: 'Hard', exact: true })).toBeDisabled();
  });

  test('stale_data_while_picking', async ({ context, page }) => {
    const flow = await player(context, page);
    const menu = await openMenu(page, 'Schedule');
    await slotCard(menu, 'evening').getByRole('button', { name: 'Edit Evening activity', exact: true }).click();
    await openCard(menu, 'Arena');
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(slotCard(menu, 'evening')).toContainText('Arena');
    await slotCard(menu, 'afternoon').getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    await openCard(menu, 'Siltgate Cistern');
    // Another session saved a new schedule version (the morning is now Rest).
    const owner = flow.owner();
    await flow.refresh({ ...owner, scheduleVersion: owner.scheduleVersion + 1, schedule: { ...owner.schedule, morning: { kind: 'rest' } },
      stamina: { current: 95, maximum: 104 } },
    () => expect(menu.getByText('Level 22 · Stamina 95 / 104', { exact: true })).toBeVisible({ timeout: 500 }));
    await expect(cardName(menu)).toHaveText('Siltgate Cistern');
    await pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true }).click();
    await expect(slotCard(menu, 'evening')).toContainText('Arena');
    await expect(slotCard(menu, 'afternoon')).toContainText('Siltgate Cistern');
    await menu.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await expect.poll(() => flow.sent.length).toBe(1);
    expect(flow.sent[0]).toMatchObject({ expectedVersion: owner.scheduleVersion + 1, day: { morning: { kind: 'rest' },
      afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern' }, evening: { kind: 'arena' } } });
  });

  test('stale_data_while_picking_day_plans', async ({ context, page }) => {
    // Day plans: the slot starts (a calendar refresh says it runs) while its picker is open.
    await quietArrivals(context);
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Day plans').click();
    await dayCard(menu, 'Afternoon').getByRole('button', { name: 'Change once Afternoon', exact: true }).click();
    await openCard(menu, 'Slatewater Ford');
    const phases = menu.getByRole('group', { name: 'Time of day', exact: true });
    await expect(phases.getByRole('button', { name: 'Afternoon', exact: true })).toBeEnabled();
    fixture.setRunning(MORNING + 1);
    // A new owner read (here a new schedule version) makes the panel read the calendar again (`useRotations`); the rotation version
    // stays, so the calendar's version 0 is still current.
    fixture.live.setOwner({ ...fixture.owner, scheduleVersion: fixture.owner.scheduleVersion + 1 });
    fixture.live.setWorld({ ...fixture.world, revision: randomUUID() });
    await expect.poll(async () => {
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
      return phases.getByRole('button', { name: 'Afternoon', exact: true }).isDisabled();
    }, { timeout: 20_000, intervals: [500, 1_000, 2_200] }).toBe(true);
    await expect(phases.getByRole('button', { name: 'Afternoon', exact: true })).toHaveAttribute('title', CLOSED);
    await expect(pickerBar(menu).getByRole('button', { name: 'Save this change', exact: true })).toBeDisabled();
    expect(fixture.commands).toEqual([]);
  });

  // Final review (Minor 1): a slot that starts while a keyboard player is on a picker button must not drop the focus to <body>. The
  // buttons are aria-disabled, not disabled, so they keep the focus (Chrome blurs a natively disabled button a frame after the shell's
  // focus rescue has looked), and a press on them is ignored.
  for (const control of ['the Afternoon phase button', 'Save this change'] as const) {
    test(`stale_day_plans_keeps_keyboard_focus_on: ${control}`, async ({ context, page }) => {
      await watchFocus(page);
      await quietArrivals(context);
      const fixture = await rotationsFixture(context);
      await page.goto('/game/');
      const menu = await openMenu(page, 'Schedule');
      await sectionTab(menu, 'Day plans').click();
      await dayCard(menu, 'Afternoon').getByRole('button', { name: 'Change once Afternoon', exact: true }).click();
      await openCard(menu, 'Slatewater Ford');
      const phase = menu.getByRole('group', { name: 'Time of day', exact: true }).getByRole('button', { name: 'Afternoon', exact: true });
      const save = pickerBar(menu).getByRole('button', { name: 'Save this change', exact: true });
      const focused = control === 'Save this change' ? save : phase;
      await expect(phase).toBeEnabled();
      await focused.focus();
      await expect(focused).toBeFocused();
      fixture.setRunning(MORNING + 1);
      fixture.live.setOwner({ ...fixture.owner, scheduleVersion: fixture.owner.scheduleVersion + 1 });
      fixture.live.setWorld({ ...fixture.world, revision: randomUUID() });
      await expect.poll(async () => {
        await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
        return phase.isDisabled();
      }, { timeout: 20_000, intervals: [500, 1_000, 2_200] }).toBe(true);
      await expect(save).toBeDisabled();
      // Let any native blur and the shell's rescue settle, then check where the focus is.
      await page.waitForTimeout(300);
      await expect(focused).toBeFocused();
      expect(await focusDrops(page), 'the focus never fell to <body>').toEqual([]);
      await focused.press('Enter');
      expect(fixture.commands).toEqual([]);
    });
  }

  test('below_level_5_and_visitors', async ({ browser, context, page }, info) => {
    await quietArrivals(context);
    const fixture = await rotationsFixture(context, { level: 4 });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await expect(sectionTab(menu, 'Rotation')).toHaveAccessibleDescription('Level 5');
    await sectionTab(menu, 'Rotation').click();
    await expect(menu.getByText('Rotation unlocks at level 5: plan 3 game days that repeat, for example an expedition one day and a dungeon the next.')).toBeVisible();
    await expect(shownSection(menu)).toHaveText('Regular schedule');
    await sectionTab(menu, 'Day plans').click();
    await expect(menu.getByText('Day plans unlock at level 5: change one slot of a coming day without changing your plan.')).toBeVisible();
    await expect(shownSection(menu)).toHaveText('Regular schedule');
    await expect(menu.getByRole('button', { name: 'Edit Morning activity', exact: true })).toBeEnabled();
    expect(fixture.commands).toHaveLength(0);

    // A visitor has no Schedule menu.
    const visitor = await browser.newContext({ baseURL: info.project.use.baseURL, viewport: page.viewportSize() });
    const view = await visitor.newPage();
    await routeLiveReads(visitor, { world: worldFixture, rulesVersion: 'v4' });
    await view.goto('/game/');
    await revealRail(view);
    await expect(railMenus(view).getByRole('button', { name: 'My gladiator', exact: true })).toBeVisible();
    await expect(railMenus(view).getByRole('button', { name: 'Schedule', exact: true })).toHaveCount(0);
    await visitor.close();
  });

  test('old_rules_keep_their_controls', async ({ context, page }) => {
    // Under rules v3 the slot keeps its select and has no Edit. (The shell reads no rotations under v3, so no Day plans or Rotation tab
    // shows; the rotation picker's v1 to v3 button list stays in RotationsPanel's code.)
    await player(context, page, { level: 12, rulesVersion: 'v3' });
    const menu = await openMenu(page, 'Schedule');
    await expect(menu.locator('select#schedule-afternoon')).toBeVisible();
    await expect(menu.getByRole('combobox', { name: 'afternoon activity', exact: true })).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Edit Afternoon activity', exact: true })).toHaveCount(0);
    await expect(sectionStrip(menu)).toHaveCount(0);
    await expect(menu.getByRole('heading', { name: 'Regular schedule', exact: true })).toBeVisible();
    await expect(menu.locator('[data-card-picture]')).toHaveCount(0);
  });

  test('requirements_tab', async ({ context, page }) => {
    await player(context, page);
    let menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Requirements').click();
    await expect(shownSection(menu)).toHaveText('Requirements');
    await expect(menu.getByRole('heading', { name: 'Before departure', exact: true })).toBeVisible();
    for (const line of ['Arena runs in the evening. Dungeons run in the afternoon. Two Training activities can run each game day. A third becomes Rest.',
      'Stamina costs depend on your load. If you’re short at departure and automatic potions can’t cover it, you’ll rest instead.',
      'Win a dungeon or depth on Normal to unlock Hard there. Dungeon parties use up to three seats. For The Cinder Aerie and party raids, at least two players must enter.'])
      await expect(menu.getByText(line, { exact: true })).toBeVisible();
    await menu.getByRole('button', { name: 'Change role', exact: true }).click();
    const roles = page.getByRole('dialog', { name: 'Choose a role', exact: true });
    await expect(roles).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(roles).toHaveCount(0);
    menu = menuDialog(page, 'Schedule');
    await menu.getByRole('button', { name: 'Battle plan', exact: true }).click();
    const gladiator = menuDialog(page, 'My gladiator');
    await expect(gladiator).toBeVisible();
    await expect(shownSection(gladiator)).toHaveText('Plan a build');
    menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Requirements').click();
    await menu.getByRole('button', { name: 'Potions', exact: true }).click();
    await expect(shownSection(menuDialog(page, 'My gladiator'))).toHaveText('Potions');
    menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Requirements').click();
    await menu.getByRole('button', { name: 'Tournaments', exact: true }).click();
    await expect(menuDialog(page, 'Tournaments')).toBeVisible();
  });

  test('tiles_show_pictures', async ({ context, page }) => {
    await player(context, page);
    const menu = await editAfternoon(page);
    await showAllTiles(menu);
    const target = await pageToTile(menu, 'Siltgate Cistern');
    await expect(target).toBeVisible();
    const picture = target.locator('[data-card-picture="siltgate-cistern"] > span');
    await expect(picture).toBeVisible();
    await expect(target.locator('[data-card-picture="siltgate-cistern"]')).not.toHaveAttribute('data-missing', '');
    expect(await picture.evaluate(node => getComputedStyle(node).backgroundImage)).toMatch(/^url\(".*schedule-cards\.[0-9a-f]+\.png"\)$/);
    expect(await picture.evaluate(node => node.getBoundingClientRect().height)).toBeGreaterThan(50);
  });
});
