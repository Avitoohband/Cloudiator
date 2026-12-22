import { mkdirSync } from 'node:fs';
import { worldFixture } from '../fixtures/domain';
import { noHorizontalScroll } from './a11y-helpers';
import { aerie, afternoonCard, asking, deepBooking, ironwake, joined, led, player, production } from './booked-fixture';
import { expect, test, type Page } from './fixtures';
import { MORNING, button, rotationsFixture, section, tab } from './rotations-fixture';
import { openCard, openPicker, pickerBar, pickerRoot } from './schedule-helpers';
import { menuDialog, openMenu, quietArrivals } from './shell-helpers';

// 2.0.6 Task 23 (spec goal 18): the same question at every place a booking ends (the party window, the raid page, The Deep's page, Day plans and
// the Rotation tab), and Day plans that show a booked slot locked. The exit buttons only open the question; the red button sends through the
// component's own sender. Live transport (`booked-fixture.ts`, `rotations-fixture.ts`); the production export has no routed reads.
const shots = process.env.TASK_SHOTS;
const shot = async (page: Page, name: string, project: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/${name}-${project}.png` });
};
const PARTY_CHANGED = 'This party changed. Review it and try again.';
const focusedInside = (page: Page, selector: string) => page.evaluate(sel => !!document.activeElement?.closest(sel), selector);

test.describe('Every way out of a booking asks first', () => {
  test.skip(production, 'The booked afternoon uses the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 640 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    await quietArrivals(context);
  });

  test('the party window asks before Leave party', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'View party', exact: true }).click();
    const party = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    const leave = party.getByRole('button', { name: 'Leave party', exact: true });
    await leave.click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Leave Varro’s party?' })).toBeVisible();
    await expect(question).toContainText('Varro keeps the booking and can invite someone else. Your usual afternoon comes back.');
    expect(fixture.sent).toEqual([]);
    // Keep my booking sends nothing and gives the focus back.
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(leave).toBeFocused();
    expect(fixture.sent).toEqual([]);
    // Escape closes only the question: the party window stays, and so does the Schedule.
    await leave.click();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(party).toBeVisible();
    await expect(leave).toBeFocused();
    // A press on the backdrop is the question's own Keep, not a press outside the party window.
    await leave.click();
    await page.mouse.click(4, 4);
    await expect(question).toHaveCount(0);
    await expect(party).toBeVisible();
    expect(fixture.sent).toEqual([]);
    // The red button sends the party's exit and the window goes.
    await leave.click();
    await question.getByRole('button', { name: 'Leave party', exact: true }).click();
    await expect(party).toHaveCount(0);
    await expect(question).toHaveCount(0);
    expect(fixture.sent).toEqual([{ kind: 'leave-dungeon-party', operationId: expect.any(String), partyId: 'party-joined', expectedVersion: 4 }]);
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
  });

  test('Cancel trip asks the question for a cancelled party, and what happens next is the window’s own', async ({ page, context }) => {
    const fixture = await player(context, page, { party: led(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'View party', exact: true }).click();
    const party = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    // The button keeps its own label in the window.
    await party.getByRole('button', { name: 'Cancel trip', exact: true }).press('Enter');
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel the party?' })).toBeVisible();
    await expect(question).toContainText('This ends the trip for everyone in it: Varro and Cassia.');
    expect(fixture.sent).toEqual([]);
    await question.getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(party.getByText('This party was cancelled. Your Regular schedule applies.').first()).toBeVisible();
    expect(fixture.sent).toEqual([{ kind: 'cancel-dungeon-party', operationId: expect.any(String), partyId: 'party-led', expectedVersion: 2 }]);
    // The focus stays in the window (it is never left on the page).
    expect(await focusedInside(page, '[data-dungeon-party]')).toBe(true);
  });

  test('a refusal shows once, in the question, and a retry sends the same operation id', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'View party', exact: true }).click();
    const party = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    await party.getByRole('button', { name: 'Leave party', exact: true }).click();
    const question = asking(page);
    fixture.refuseNext(503, 'unavailable');
    await question.getByRole('button', { name: 'Leave party', exact: true }).click();
    await expect(question.getByRole('alert')).toBeVisible();
    // Nothing behind the question says it again, and there is no second retry button.
    await expect(party.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await expect(party.locator('p:visible', { hasText: 'could not be confirmed' })).toHaveCount(0);
    await question.getByRole('button', { name: 'Leave party', exact: true }).click();
    await expect(party).toHaveCount(0);
    expect(fixture.sent).toHaveLength(2);
    expect(fixture.sent[1].operationId).toBe(fixture.sent[0].operationId);
  });

  test('a refusal that ends the trip leaves only Close, and the window shows the news once', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'View party', exact: true }).click();
    const party = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    await party.getByRole('button', { name: 'Leave party', exact: true }).click();
    const question = asking(page);
    fixture.refuseNext(409, 'conflict');
    await question.getByRole('button', { name: 'Leave party', exact: true }).click();
    await expect(question).toContainText(PARTY_CHANGED);
    await expect(question.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await expect(page.getByText(PARTY_CHANGED, { exact: true })).toHaveCount(1);
    await question.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(question).toHaveCount(0);
    expect(fixture.sent).toHaveLength(1);
  });

  test('Cancel raid on the raid page asks first', async ({ page, context }) => {
    const fixture = await player(context, page, { raid: ironwake });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'View booking', exact: true }).click();
    const board = menu.getByRole('region', { name: 'Raids', exact: true });
    const cancel = board.getByRole('button', { name: 'Cancel raid', exact: true });
    await cancel.click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel this raid?' })).toBeVisible();
    await expect(question).toContainText('this afternoon and evening');
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(cancel).toBeFocused();
    expect(fixture.sent).toEqual([]);
    // Escape closes only the question: the raid page does not go back.
    await cancel.click();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(board).toBeVisible();
    await expect(cancel).toBeFocused();
    // A refusal shows in the question only; the retry sends the same operation id.
    await cancel.click();
    fixture.refuseNext(503, 'unavailable');
    await question.getByRole('button', { name: 'Cancel raid', exact: true }).click();
    await expect(question.getByRole('alert')).toBeVisible();
    await expect(board.getByText('Could not save. Try again.')).toHaveCount(0);
    await expect(board.getByRole('button', { name: 'Try again', exact: true })).toHaveCount(0);
    await question.getByRole('button', { name: 'Cancel raid', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(board.getByText('Raid cancelled. Your usual schedule applies.')).toBeFocused();
    expect(fixture.sent).toEqual([
      { kind: 'cancel-raid', operationId: expect.any(String), slotIndex: 373_249, expectedVersion: 3 },
      { kind: 'cancel-raid', operationId: expect.any(String), slotIndex: 373_249, expectedVersion: 3 },
    ]);
    expect(fixture.sent[1].operationId).toBe(fixture.sent[0].operationId);
  });

  test('Cancel delve on The Deep’s page asks first', async ({ page, context }) => {
    const fixture = await player(context, page, { deep: { booking: deepBooking() } });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'View booking', exact: true }).click();
    const deep = menu.getByRole('region', { name: 'The Deep', exact: true });
    const cancel = deep.getByRole('button', { name: 'Cancel delve', exact: true });
    await expect(cancel).toBeVisible();
    await cancel.click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel this delve?' })).toBeVisible();
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(cancel).toBeFocused();
    expect(fixture.sent).toEqual([]);
    // Escape closes only the question: The Deep's page does not go back.
    await cancel.click();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(deep).toBeVisible();
    await expect(cancel).toBeFocused();
    // A refusal shows in the question only.
    await cancel.click();
    fixture.refuseNext(503, 'unavailable');
    await question.getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect(question.getByRole('alert')).toBeVisible();
    // The question's own alert is the only one in the page: The Deep's page says nothing of its own.
    await expect(deep.getByRole('alert')).toHaveCount(1);
    // The red button, by keyboard: the booking goes, the page offers Plan The Deep and the focus is there.
    await question.getByRole('button', { name: 'Cancel delve', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(question).toHaveCount(0);
    await expect(deep.getByRole('button', { name: 'Plan The Deep', exact: true })).toBeVisible();
    expect(fixture.sent).toHaveLength(2);
    expect(fixture.sent[1].operationId).toBe(fixture.sent[0].operationId);
  });
});

test.describe('Day plans show a booked slot locked', () => {
  test.skip(production, 'Day plans use the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 640 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    await quietArrivals(context);
  });

  test('a booked party afternoon is gray, badged and keeps its usual plan under it', async ({ page, context }, info) => {
    await rotationsFixture(context, { level: 25, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    await expect(card).toHaveAttribute('data-locked-slot', '');
    // The badge replaces the plain chip, and says the same words.
    const badge = card.locator('[data-source="party"]');
    await expect(badge).toHaveText('Booked: dungeon party');
    await expect(badge.locator('svg')).toHaveCount(1);
    await expect(card.getByText('Booked: dungeon party', { exact: true })).toHaveCount(1);
    // The booked trip is the card's picture and name; the usual plan is named under it.
    await expect(card.locator('[data-card-picture]')).toBeVisible();
    await expect(card.locator('strong')).toHaveText('Siltgate Cistern');
    await expect(card).toContainText('Your usual afternoon: Expedition: Woodland Path (Regular schedule). Back after this trip.');
    await expect(card).not.toContainText('Replaces');
    await expect(card).toContainText('Booked for this afternoon.');
    await expect(card.getByRole('button', { name: 'Dungeon party', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Cancel party', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: /Change once|Edit/ })).toHaveCount(0);
    // The morning and the evening are open as before.
    await expect(section(page, 'evening')).not.toHaveAttribute('data-locked-slot', '');
    await expect(section(page, 'evening').getByRole('button', { name: 'Change once Evening' })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    if (info.project.name === 'mobile') {
      for (const control of await card.getByRole('button').all()) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(40);
    }
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'day-plans-booked', info.project.name);
    await expect(menu).toBeVisible();
  });

  test('Cancel party on Day plans asks, Keep changes nothing and Escape closes only the question', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 25, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    const exit = card.getByRole('button', { name: 'Cancel party', exact: true });
    await exit.click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel the party?' })).toBeVisible();
    await expect(question).toContainText('Your usual afternoon comes back.');
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(exit).toBeFocused();
    expect(fixture.endedParties).toEqual([]);
    await exit.click();
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    await expect(menuDialog(page, 'Schedule')).toBeVisible();
    await expect(tab(page, 'Day plans')).toBeVisible();
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await expect(exit).toBeFocused();
    expect(fixture.endedParties).toEqual([]);
    expect(await pickerRoot(menu).count()).toBe(0);
  });

  test('leaving from Day plans brings the usual plan back', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 25, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    await card.getByRole('button', { name: 'Cancel party', exact: true }).click();
    await asking(page).getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(asking(page)).toHaveCount(0);
    expect(fixture.endedParties).toEqual([expect.objectContaining({ kind: 'cancel-dungeon-party', expectedVersion: 1 })]);
    // The slot shows its usual plan, the tab says so, the picker did not open and the focus is on the slot's Change once.
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    await expect(card.locator('[data-source="daily"]')).toHaveText('Regular schedule');
    await expect(menu.getByRole('status').filter({ hasText: 'You cancelled the party. Your usual afternoon is back.' })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Change once Afternoon' })).toBeFocused();
    await expect(pickerRoot(menu)).toHaveCount(0);
    await expect(card).not.toContainText('Back after this trip.');
  });

  test('the Ironwake raid locks both halves, and only the afternoon can end it', async ({ page, context }, info) => {
    const fixture = await rotationsFixture(context, { level: 30, active: true, raid: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    const afternoon = section(page, 'afternoon'), evening = section(page, 'evening');
    await expect(afternoon).toHaveAttribute('data-locked-slot', '');
    await expect(evening).toHaveAttribute('data-locked-slot', '');
    await expect(afternoon.locator('[data-source="raid"]')).toHaveText('Booked: raid');
    await expect(evening.locator('[data-source="raid"]')).toHaveText('Booked: raid');
    await expect(afternoon.getByRole('button', { name: 'Cancel raid', exact: true })).toBeVisible();
    await expect(afternoon.getByRole('button', { name: 'View schedule', exact: true })).toBeVisible();
    // The evening has the badge and its View schedule, no exit of its own.
    await expect(evening.getByRole('button', { name: 'View schedule', exact: true })).toBeVisible();
    await expect(evening.getByRole('button', { name: /^Cancel/ })).toHaveCount(0);
    await expect(evening).toContainText('Your usual evening: Arena (Rotation day 2). Back after this trip.');
    await expect(evening).toContainText('Day plan: Rest');
    await expect(afternoon).toContainText('Your usual afternoon: Expedition: Woodland Path (Rotation day 2). Back after this trip.');
    await afternoon.scrollIntoViewIfNeeded();
    await shot(page, 'day-plans-booked-raid', info.project.name);
    // Leaving from the afternoon gives both halves back.
    await afternoon.getByRole('button', { name: 'Cancel raid', exact: true }).click();
    const question = asking(page);
    await expect(question).toContainText('afternoon and evening');
    await question.getByRole('button', { name: 'Cancel raid', exact: true }).click();
    await expect(question).toHaveCount(0);
    expect(fixture.cancelledRaids).toEqual([expect.objectContaining({ kind: 'cancel-raid', slotIndex: MORNING + 4, expectedVersion: 1 })]);
    await expect(afternoon).not.toHaveAttribute('data-locked-slot', '');
    await expect(evening).not.toHaveAttribute('data-locked-slot', '');
    await expect(menu.getByRole('status').filter({ hasText: 'Raid cancelled. Your usual afternoon and evening are back.' })).toBeVisible();
    await expect(afternoon.getByRole('button', { name: 'Change once Afternoon' })).toBeFocused();
  });

  test('a booked slot whose trip is not readable keeps the lock and its View button, without an exit', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, active: true, booked: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    const card = section(page, 'afternoon');
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await expect(card.locator('[data-source="deep"]')).toHaveText('Booked: The Deep');
    await expect(card.getByRole('button', { name: 'The Deep', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: /^Cancel/ })).toHaveCount(0);
    await expect(card).toContainText('Your usual afternoon: Expedition: Woodland Path (Rotation day 2). Back after this trip.');
  });

  test('a slot that is running keeps today’s look', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 25, partyBooked: true });
    fixture.setRunning(MORNING + 1);
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    await expect(card).toContainText('This slot has started.');
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    await expect(card.locator('[data-source="party"]')).toHaveText('Booked: dungeon party');
    await expect(card.getByRole('button', { name: /^Cancel/ })).toHaveCount(0);
  });
});

test.describe('The Rotation tab says the next afternoon is booked', () => {
  test.skip(production, 'The Rotation tab uses the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 640 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    await quietArrivals(context);
  });

  test('a trip box sits above the day buttons and the rotation stays editable', async ({ page, context }, info) => {
    await rotationsFixture(context, { level: 30, active: true, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await expect(tab(page, 'Rotation')).toHaveAttribute('aria-selected', 'true');
    const box = menu.getByTestId('afternoon-booked');
    await expect(box).toBeVisible();
    await expect(box).toContainText('Siltgate Cistern');
    await expect(box.getByRole('button', { name: 'View party', exact: true })).toBeVisible();
    await expect(box.getByRole('button', { name: 'Cancel party', exact: true })).toBeVisible();
    const days = menu.getByRole('group', { name: 'Rotation days' });
    expect((await box.boundingBox())!.y).toBeLessThan((await days.boundingBox())!.y);
    await expect(button(page, 'Edit rotation')).toBeEnabled();
    expect(await noHorizontalScroll(page)).toBe(true);
    await box.scrollIntoViewIfNeeded();
    await shot(page, 'rotation-booked', info.project.name);
    // While a rotation is being edited the box steps aside.
    await button(page, 'Edit rotation').click();
    await expect(box).toHaveCount(0);
    await button(page, 'Cancel').click();
    await expect(box).toBeVisible();
  });

  test('Cancel party from the Rotation tab asks first, says so afterwards and keeps the focus on the page', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, active: true, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    const box = menu.getByTestId('afternoon-booked');
    const exit = box.getByRole('button', { name: 'Cancel party', exact: true });
    await exit.click();
    const question = asking(page);
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(exit).toBeFocused();
    expect(fixture.endedParties).toEqual([]);
    await exit.click();
    await question.getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(question).toHaveCount(0);
    expect(fixture.endedParties).toHaveLength(1);
    await expect(box).toHaveCount(0);
    await expect(menu.getByRole('status').filter({ hasText: 'You cancelled the party. Your usual afternoon is back.' })).toBeVisible();
    // The focus goes to a control that is still there: the selected day's button.
    const selected = menu.getByRole('group', { name: 'Rotation days' }).locator('button[aria-pressed="true"]');
    await expect(selected).toBeFocused();
  });

  test('Escape in the question leaves a confirmation open on the same tab', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, saved: true, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Use rotation').click();
    const confirm = menu.getByRole('dialog', { name: 'Use your rotation?' });
    await expect(confirm).toBeVisible();
    await menu.getByTestId('afternoon-booked').getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(asking(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(asking(page)).toHaveCount(0);
    await expect(confirm).toBeVisible();
    expect(fixture.endedParties).toEqual([]);
  });
});

test.describe('Every tab follows a booking made, ended or cancelled elsewhere', () => {
  test.skip(production, 'The Schedule’s bookings use the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 640 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    await quietArrivals(context);
  });
  const deepPage = (page: Page) => menuDialog(page, 'Schedule').getByRole('region', { name: 'The Deep', exact: true });

  test('Cancel delve on the Day plans’ page of The Deep unlocks every tab', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, deep: 'booked' });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await expect(afternoonCard(menu)).toHaveAttribute('data-locked-slot', '');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    await expect(card.getByRole('button', { name: 'Cancel delve', exact: true })).toBeVisible();
    await card.getByRole('button', { name: 'The Deep', exact: true }).click();
    await deepPage(page).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await asking(page).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect(asking(page)).toHaveCount(0);
    expect(fixture.deepCommands).toEqual([expect.objectContaining({ kind: 'cancel-deep', slotIndex: MORNING + 1, expectedVersion: 5 })]);
    await deepPage(page).getByRole('button', { name: 'Back', exact: true }).click();
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    // The Regular tab's own part is open again too, and the old booking is on neither tab.
    await tab(page, 'Regular schedule').click();
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
    await expect(afternoonCard(menu).getByRole('button', { name: 'Edit Afternoon activity', exact: true })).toBeVisible();
    await expect(menu.getByTestId('afternoon-booked')).toHaveCount(0);
  });

  test('Cancel delve from the Rotation tab’s box takes the box away', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, active: true, deep: 'booked' });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    const box = menu.getByTestId('afternoon-booked');
    await box.getByRole('button', { name: 'View booking', exact: true }).click();
    await deepPage(page).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await asking(page).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect(asking(page)).toHaveCount(0);
    await deepPage(page).getByRole('button', { name: 'Back', exact: true }).click();
    await expect(menu.getByRole('group', { name: 'Rotation days' })).toBeVisible();
    await expect(box).toHaveCount(0);
  });

  test('Plan The Deep from Day plans locks every tab with the trip and its exit', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, deep: 'free' });
    await page.goto('/game/');
    const menu = await openPicker(page, 'Afternoon', 'Day plans');
    await openCard(menu, 'The Deep');
    await pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    await deepPage(page).getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    await expect(deepPage(page).getByRole('button', { name: 'Cancel delve', exact: true })).toBeVisible();
    expect(fixture.deepCommands).toEqual([expect.objectContaining({ kind: 'plan-deep', depth: 30, slotIndex: MORNING + 1 })]);
    await deepPage(page).getByRole('button', { name: 'Back', exact: true }).click();
    // Day plans shows the trip itself (its picture and its exit), not only the calendar's chip.
    const card = section(page, 'afternoon');
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await expect(card.locator('[data-card-picture]')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Cancel delve', exact: true })).toBeVisible();
    await tab(page, 'Regular schedule').click();
    await expect(afternoonCard(menu)).toHaveAttribute('data-locked-slot', '');
    await expect(menu.getByTestId('afternoon-booked')).toContainText('The Deep');
  });

  test('a cancel that arrives by the party poll puts the usual afternoon back in the camp', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, partyBooked: 'member' });
    fixture.live.setWorld({ ...worldFixture, serverNowMs: fixture.world.serverNowMs, slotIndex: MORNING });
    await page.goto('/game/');
    const camp = page.getByTestId('camp-bar');
    await expect(camp).toContainText('next: Dungeon: Siltgate Cistern');
    fixture.leaderCancels();
    await fixture.pollParty(page);
    await expect(camp).toContainText('next: Expedition: Woodland Path');
  });

  test('a cancel that arrives by the party poll unlocks open Day plans, once', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, partyBooked: 'member' });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await page.waitForTimeout(500);
    const before = fixture.reads.rotations;
    // A poll that brings the same party reads no calendar.
    await fixture.pollParty(page);
    await page.waitForTimeout(500);
    expect(fixture.reads.rotations).toBe(before);
    fixture.leaderCancels();
    await fixture.pollParty(page);
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    await expect(card.locator('[data-source="daily"]')).toHaveText('Regular schedule');
    await expect(card.getByRole('button', { name: 'Change once Afternoon' })).toBeVisible();
    // One more calendar read answers it: no loop.
    await fixture.pollParty(page);
    await page.waitForTimeout(500);
    expect(fixture.reads.rotations).toBe(before + 1);
  });

  test('the player’s own cancel reads the calendar without a loop', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, partyBooked: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const card = section(page, 'afternoon');
    await expect(card.getByRole('button', { name: 'Cancel party', exact: true })).toBeVisible();
    await page.waitForTimeout(500);
    const before = fixture.reads.rotations;
    await card.getByRole('button', { name: 'Cancel party', exact: true }).click();
    await asking(page).getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    await page.waitForTimeout(800);
    expect(fixture.reads.rotations).toBe(before + 1);
  });
});
