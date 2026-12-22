import { noHorizontalScroll } from './a11y-helpers';
import { expect, test } from './fixtures';
import { FALLBACK, MORNING, PHASES, REST, ROTATION, button, morningText, rotationsFixture, section, tab } from './rotations-fixture';
import { openCard, pickerBar, pickerRoot } from './schedule-helpers';
import { openMenu, quietArrivals } from './shell-helpers';
import { storeClock } from './slot-time';

test.describe('live Schedule rotations', () => {
  test.beforeEach(async ({ page, context }, info) => {
    test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Schedule rotations use development-only intercepted owner transport.');
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 780 } : { width: 1280, height: 720 });
    await quietArrivals(context);
  });

  test('keeps the Regular schedule editable below the unlock', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 4 });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await expect(schedule.getByRole('heading', { name: 'Regular schedule', exact: true })).toBeVisible();
    await tab(page, 'Rotation').click();
    await expect(schedule.getByText('Rotation unlocks at level 5: plan 3 game days that repeat, for example an expedition one day and a dungeon the next.')).toBeVisible();
    await expect(button(page, 'Create rotation')).toHaveCount(0);
    await tab(page, 'Day plans').click();
    await expect(schedule.getByText('Day plans unlock at level 5: change one slot of a coming day without changing your plan.')).toBeVisible();
    await expect(button(page, 'Change once')).toHaveCount(0);
    await expect(schedule.getByRole('button', { name: 'Edit Morning activity', exact: true })).toBeEnabled();
    expect(fixture.commands).toHaveLength(0);
  });

  test('renders Party challenge in sentence case in Day plans and the Regular schedule', async ({ page, context }) => {
    await rotationsFixture(context);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    const challenge = schedule.getByRole('checkbox', { name: 'Party challenge', exact: true });
    const label = challenge.locator('..');

    await tab(page, 'Day plans').click();
    const change = section(page, 'afternoon').getByRole('button', { name: 'Change once Afternoon' });
    await change.click();
    await openCard(schedule, 'Siltgate Cistern');
    await expect(label).toHaveText('Party challenge', { useInnerText: true });

    // 2.0.4 part 3: the picker's Escape ladder, big card to tiles, then tiles to the Day plans slot.
    await challenge.press('Escape');
    await page.keyboard.press('Escape');
    await expect(change).toBeFocused();
    await tab(page, 'Regular schedule').click();
    await schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true }).click();
    await openCard(schedule, 'Siltgate Cistern');
    await expect(label).toHaveText('Party challenge', { useInnerText: true });
  });

  test('saves Hard in a day plan and invites at that difficulty from the date card', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { hard: true });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await afternoon.getByRole('button', { name: 'Change once Afternoon' }).click();
    await openCard(schedule, 'Siltgate Cistern');
    await schedule.getByRole('radio', { name: 'Hard', exact: true }).check();
    await schedule.getByRole('checkbox', { name: 'Party challenge', exact: true }).check();
    await schedule.getByRole('button', { name: 'Preparation', exact: true }).click();
    await expect(schedule.getByText('Plan who will protect the party and who will deal damage. Bring Health potions for the boss.')).toBeVisible();
    await button(page, 'Save this change').click();
    await expect(afternoon).toContainText('Siltgate Cistern · Hard');
    expect(fixture.commands).toEqual([expect.objectContaining({ kind: 'set-day-override', slotIndex: MORNING + 1,
      choice: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', difficulty: 'hard' } })]);
    await afternoon.getByRole('button', { name: 'Choose party', exact: true }).click();
    const chooseParty = page.getByRole('dialog', { name: 'Choose party', exact: true });
    await expect(chooseParty.getByText('All players must accept this difficulty.', { exact: true })).toBeVisible();
    await chooseParty.getByRole('button', { name: 'Invite Varro', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Dungeon party', exact: true }).getByText('Hard', { exact: true })).toBeVisible();
    expect(fixture.createdParties).toEqual([expect.objectContaining({ kind: 'create-dungeon-party', slotIndex: MORNING + 1,
      dungeonId: 'siltgate-cistern', dungeonMode: 'challenge', difficulty: 'hard', targetGladiatorId: fixture.friend.gladiatorId })]);
  });

  test('keeps template changes when switching days and queues the new plan for the next game morning', async ({ page, context }) => {
    const fixture = await rotationsFixture(context);
    await storeClock(context, '12');
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Create rotation').click();
    await button(page, 'Day 2').click();
    const editEvening = section(page, 'evening').getByRole('button', { name: 'Edit Evening' });
    await editEvening.focus();
    await page.keyboard.press('Enter');
    // 2.0.4 part 3: the picker takes the window ("Choose an activity", the rotation day), and Escape from its tiles goes back.
    await expect(schedule.getByTestId('menu-title')).toHaveText('Choose an activity');
    await expect(schedule.getByText('Schedule · Rotation · Day 2', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editEvening).toBeFocused();
    await editEvening.click();
    await openCard(schedule, 'Arena');
    await button(page, 'Use activity').click();
    await button(page, 'Day 1').click();
    await expect(section(page, 'evening')).toContainText('Rest');
    await button(page, 'Day 2').click();
    await expect(section(page, 'evening')).toContainText('Arena');
    await button(page, 'Save rotation').click();
    // A brand-new rotation saved on the Regular schedule starts by itself the next game morning (Avi, 2026-12-06).
    const next = await morningText(page);
    await expect(page.getByRole('status').filter({ hasText: `Your rotation starts the next game morning, ${next.full}, with Day 1.` })).toBeVisible();
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription(`From ${next.time}`);
    expect(fixture.commands).toEqual([expect.objectContaining({ kind: 'save-rotation', expectedVersion: 0,
      effectiveSlot: MORNING + 3, days: [FALLBACK, { ...FALLBACK, evening: { kind: 'arena' } }, FALLBACK] })]);
    await page.reload();
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await expect(button(page, 'Today')).toHaveAttribute('aria-pressed', 'true');
    await button(page, 'In 2 game days').click();
    await expect(page.getByText('Rotation day 2', { exact: true })).toBeVisible();
    await expect(section(page, 'evening')).toContainText('Arena');
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows a booked afternoon and keeps a one-off evening independent until cleared', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true, booked: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await expect(section(page, 'afternoon')).toContainText('This slot has started.');
    await button(page, 'Next game day').click();
    await expect(section(page, 'afternoon')).toContainText('Booked for this afternoon.');
    await expect(section(page, 'afternoon').getByRole('button', { name: 'The Deep' })).toBeVisible();
    await expect(section(page, 'afternoon').getByRole('button', { name: /Change once/ })).toHaveCount(0);
    await section(page, 'evening').getByRole('button', { name: /Change once/ }).click();
    const schedule = page.getByRole('dialog', { name: 'Schedule', exact: true });
    await openCard(schedule, 'Rest');
    await button(page, 'Save this change').click();
    await expect(page.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();
    // The rotation runs (today is Day 1), so the next game day's evening comes from Rotation day 2, not the Regular schedule.
    await expect(section(page, 'evening')).toContainText('Replaces Arena (Rotation day 2)');
    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    // Clear change sits in the big card's action bar, beside Save this change.
    await openCard(schedule, 'Rest');
    await button(page, 'Use Rotation day 2').click();
    await expect(page.getByText('This slot is back on Rotation day 2.', { exact: true })).toBeVisible();
    await expect(section(page, 'evening')).not.toContainText('Replaces Arena');
    await expect(section(page, 'evening')).toContainText('Arena');
    expect(fixture.commands).toEqual([
      expect.objectContaining({ kind: 'set-day-override', expectedVersion: 0, slotIndex: MORNING + 5, choice: REST }),
      expect.objectContaining({ kind: 'set-day-override', expectedVersion: 1, slotIndex: MORNING + 5, choice: null }),
    ]);
  });

  test('shows both raid reservations above their plans and restores the pinned evening after cancellation', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 30, active: true, raid: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    const afternoon = section(page, 'afternoon'), evening = section(page, 'evening');
    await expect(afternoon).toContainText('Ironwake Redoubt');
    await expect(evening).toContainText('Evening continuation');
    await expect(evening).toContainText('Day plan: Rest');
    // 2.0.6 Task 23: a booked slot is locked; "Replaces …" is "Your usual …: … Back after this trip.".
    await expect(evening).toContainText('Your usual evening: Arena (Rotation day 2). Back after this trip.');
    await expect(afternoon.getByText('Booked: raid', { exact: true })).toBeVisible();
    await expect(evening.getByText('Booked: raid', { exact: true })).toBeVisible();
    await expect(afternoon.getByRole('button', { name: 'Change once Afternoon' })).toHaveCount(0);
    await expect(evening.getByRole('button', { name: 'Edit Evening' })).toHaveCount(0);
    const viewBooking = evening.getByRole('button', { name: 'View schedule' });
    await viewBooking.press('Enter');
    await expect(page.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeFocused();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(viewBooking).toBeFocused();
    await viewBooking.click();
    await button(page, 'Cancel raid').click();
    // 2.0.6 Task 23: Cancel raid asks first; the question's red button sends.
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel raid', exact: true }).click();
    await button(page, 'Back to Schedule').click();
    await expect(button(page, 'Next game day')).toHaveAttribute('aria-pressed', 'true');
    await expect(evening.getByText('Changed for this slot', { exact: true })).toBeVisible();
    await expect(evening).toContainText('Replaces Arena (Rotation day 2)');
    await expect(evening.getByRole('button', { name: 'Edit Evening' })).toBeVisible();
    await expect(evening).not.toContainText('Evening continuation');
    expect(fixture.cancelledRaids).toEqual([expect.objectContaining({ kind: 'cancel-raid', slotIndex: MORNING + 4, expectedVersion: 1 })]);
    expect(fixture.commands).toHaveLength(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // 2.0.4 part 3 (Task 6, design Decision 4): the next afternoon's bookings are the Book next afternoon row under the day's cards; a link
  // opens the slot's picker on its card, big (a locked card too: locked cards stay browsable).
  test('next_afternoon_offers_bookings_on_a_dungeon', async ({ page, context }) => {
    await rotationsFixture(context, { level: 25, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.route('**/functions/v1/game-command', route => {
      if (route.request().method() !== 'POST' || (route.request().postDataJSON() as { kind?: string }).kind !== 'read-deep') return route.fallback();
      return route.fulfill({ json: { ok: true, value: { slotIndex: MORNING + 1, weekStartMs: Date.UTC(2026, 9, 5), attemptUsed: false, booking: null } },
        headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } });
    });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await expect(afternoon.getByRole('button', { name: 'Change once Afternoon' })).toBeVisible();
    await expect(afternoon.getByRole('button', { name: 'Choose party', exact: true })).toBeVisible();
    const row = schedule.locator('[data-book-next]');
    await expect(row.getByText('Book next afternoon', { exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'The Cinder Aerie · Level 30 needed', exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Raids · Level 27 needed', exact: true })).toBeVisible();
    await row.getByRole('button', { name: 'The Deep', exact: true }).click();
    await expect(pickerRoot(schedule)).toHaveAttribute('data-activity-picker', 'big');
    await expect(schedule.getByText('Schedule · Today', { exact: true })).toBeVisible();
    await pickerBar(schedule).getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    await expect(schedule.getByRole('region', { name: 'The Deep' })).toBeVisible();
  });

  test('level_30_opens_raid_pages', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const row = schedule.locator('[data-book-next]');
    await row.getByRole('button', { name: 'Raids', exact: true }).click();
    await pickerBar(schedule).getByRole('button', { name: 'Choose solo', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(row.getByRole('button', { name: 'Raids', exact: true })).toBeFocused();
    await row.getByRole('button', { name: 'The Cinder Aerie', exact: true }).click();
    await pickerBar(schedule).getByRole('button', { name: 'Choose party', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'The Cinder Aerie' })).toBeVisible();
  });

  test('party_booked_afternoon_offers_no_bookings', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, partyBooked: true, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await expect(afternoon.getByRole('button', { name: 'Dungeon party', exact: true })).toBeVisible();
    await expect(page.locator('[data-book-next]')).toHaveCount(0);
    await expect(afternoon.getByRole('button', { name: /^The Deep|Cinder Aerie|^Raids/ })).toHaveCount(0);
  });

  test('booked_afternoon_offers_no_bookings', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, active: true, booked: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    await expect(section(page, 'afternoon')).toContainText('Booked for this afternoon.');
    await expect(page.locator('[data-book-next]')).toHaveCount(0);
    await expect(section(page, 'afternoon').getByRole('button', { name: /Cinder Aerie|^Raids/ })).toHaveCount(0);
  });

  test('actions_sit_under_details_on_every_card', async ({ page, context }) => {
    await rotationsFixture(context, { level: 25, active: true, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    for (const phase of PHASES) {
      const card = section(page, phase);
      const details = await card.locator('[class*="details"]').boundingBox();
      const actions = await card.locator('[class*="cardActions"]').first().boundingBox();
      expect(details).not.toBeNull();
      expect(actions).not.toBeNull();
      expect(actions!.y).toBeGreaterThanOrEqual(details!.y + details!.height - 1);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('a_long_dungeon_name_stays_on_one_line_at_380px', async ({ page, context }) => {
    // No `active` rotation: the fixture's dungeon afternoon applies only without a plan.
    await rotationsFixture(context, { level: 25, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.setViewportSize({ width: 380, height: 780 });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    const name = afternoon.locator('strong', { hasText: 'Siltgate Cistern' });
    await expect(name).toBeVisible();
    const lineHeight = await name.evaluate(element => parseFloat(getComputedStyle(element).lineHeight) || parseFloat(getComputedStyle(element).fontSize) * 1.3);
    expect((await name.boundingBox())!.height).toBeLessThan(lineHeight * 1.5);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('queues a switch to the Regular schedule that keeps today’s rotation and then takes it back', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Regular schedule').click();
    await button(page, 'Use Regular schedule').click();
    await page.getByRole('dialog', { name: 'Use the Regular schedule?' }).getByRole('button', { name: 'Use Regular schedule', exact: true }).click();
    await expect(tab(page, 'Regular schedule')).toContainText('From');
    await tab(page, 'Day plans').click();
    await expect(page.getByText('Rotation day 1', { exact: true })).toBeVisible();
    await button(page, 'Next game day').click();
    await expect(section(page, 'evening')).toContainText('Rest');
    await tab(page, 'Regular schedule').click();
    await button(page, 'Keep rotation').click();
    await expect(tab(page, 'Regular schedule')).not.toContainText('From');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    await expect(section(page, 'evening')).toContainText('Arena');
    expect(fixture.sent()).toEqual(['pause', 'keep']);
  });

  test('loads the latest template after a stale save and keeps keyboard focus in Schedule', async ({ page, context }) => {
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Create rotation').click();
    fixture.conflictNext();
    await button(page, 'Save rotation').focus();
    await page.keyboard.press('Enter');
    await expect(schedule.getByRole('alert')).toHaveText('Your rotation changed. Review the latest plan and try again.');
    await expect(section(page, 'morning')).toContainText('Training');
    expect(await schedule.evaluate(element => element.contains(document.activeElement))).toBe(true);
    await button(page, 'Save rotation').click();
    expect(fixture.commands[1]).toMatchObject({ kind: 'save-rotation', expectedVersion: 1, days: ROTATION });
    expect(fixture.commands[1].operationId).not.toBe(fixture.commands[0].operationId);
  });

  test('retries an unconfirmed save with the original operation id', async ({ page, context }) => {
    const fixture = await rotationsFixture(context);
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Create rotation').click();
    fixture.loseNext();
    await button(page, 'Save rotation').click();
    await expect(page.getByText('This change could not be confirmed. Retry to confirm the same request.', { exact: true })).toBeVisible();
    await button(page, 'Save rotation').click();
    await expect(page.getByRole('status').filter({ hasText: 'Your rotation starts the next game morning' })).toBeVisible();
    expect(fixture.commands).toHaveLength(2);
    expect(fixture.commands[1]).toEqual(fixture.commands[0]);
  });

  test('keeps clearing a pin separate from retrying an unconfirmed save', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await section(page, 'evening').getByRole('button', { name: /Change once/ }).click();
    const schedule = page.getByRole('dialog', { name: 'Schedule', exact: true });
    await openCard(schedule, 'Arena');
    await button(page, 'Save this change').click();
    await expect(page.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();

    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    await openCard(schedule, 'Training');
    fixture.loseNext();
    await button(page, 'Save this change').click();
    // 2.0.4 part 3: the card's status line says the change was not confirmed, and its button resends the same command; Clear change
    // is not offered while a change waits to be confirmed.
    await expect(schedule.locator('[data-picker-bar]').getByRole('status')).toHaveText('Couldn’t confirm this change. Try again.');
    await expect(button(page, 'Use Rotation day 1')).toHaveCount(0);
    await button(page, 'Try again').click();
    await expect(page.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();
    expect(fixture.commands[2]).toEqual(fixture.commands[1]);
  });
});
