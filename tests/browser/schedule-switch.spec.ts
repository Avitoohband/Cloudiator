import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type Page } from './fixtures';
import { NEXT_MORNING, button, morningText, rotationsFixture, section, tab } from './rotations-fixture';
import { openCard } from './schedule-helpers';
import { openMenu, quietArrivals } from './shell-helpers';
import { storeClock } from './slot-time';

// The schedule switch (approved by Avi on 2026-12-06, parent logs/mockups-20261206/schedule-switch): three tabs at the top of Schedule,
// the plan in use marked "In use", one button that uses the other plan from the next game morning, one undo while that waits, and
// Day plans saying where each slot comes from. The buttons are the existing rotation commands (pause, restart, keep, cancel-start).
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const schedule = (page: Page) => page.getByRole('dialog', { name: 'Schedule', exact: true });
const chip = (page: Page, phase: 'morning' | 'afternoon' | 'evening') => section(page, phase).locator('[data-source]');

test.describe('the schedule switch', () => {
  test.beforeEach(async ({ page, context }, info) => {
    test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The schedule switch uses development-only intercepted owner transport.');
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 780 } : { width: 1280, height: 720 });
    await quietArrivals(context);
    await storeClock(context, '12');
  });

  test('opens on the Regular schedule in use, uses the rotation from the next game morning and takes it back', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { saved: true });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    const next = await morningText(page);

    await expect(tab(page, 'Regular schedule')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Regular schedule')).toHaveAccessibleDescription('In use');
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('');
    await expect(tab(page, 'Day plans')).toHaveAccessibleDescription('');
    await expect(panel.getByText('Your gladiator does this every game day.')).toBeVisible();
    await expect(panel.getByText('Want your rotation instead? Open the Rotation tab.')).toBeVisible();
    await expect(panel.getByRole('heading', { name: 'Regular schedule', exact: true })).toBeVisible();
    await expect(panel.getByText('Used when your rotation is off.')).toHaveCount(0);
    await expect(button(page, 'Save schedule')).toBeVisible();

    await tab(page, 'Rotation').click();
    await expect(tab(page, 'Rotation')).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByText('Your gladiator follows the Regular schedule now.')).toBeVisible();
    await expect(panel.getByText(`It starts the next game morning, ${next.full}, with Day 1.`)).toBeVisible();
    await expect(button(page, 'Edit rotation')).toBeVisible();
    await expect(button(page, 'Restart rotation')).toHaveCount(0);
    await expect(panel.getByText('Rotation paused.')).toHaveCount(0);

    await button(page, 'Use rotation').click();
    const confirm = dialog(page, 'Use your rotation?');
    await expect(confirm.getByText(`From the next game morning, ${next.full} (in about 4 hours), your gladiator follows your rotation, starting with Day 1.`)).toBeVisible();
    await expect(confirm.getByText('Until then, today stays on the Regular schedule. Your Regular schedule is kept for later.')).toBeVisible();
    await expect(confirm.getByText('Slots changed in Day plans and bookings stay as they are.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect(fixture.commands).toHaveLength(0);

    await button(page, 'Use rotation').click();
    await confirm.getByRole('button', { name: 'Use rotation', exact: true }).click();
    await expect(panel.getByRole('status').filter({ hasText: `Your rotation starts the next game morning, ${next.full}, with Day 1.` })).toBeVisible();
    await expect(panel.getByText('Until then, the Regular schedule runs.')).toBeVisible();
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription(`From ${next.time}`);
    await expect(tab(page, 'Regular schedule')).toHaveAccessibleDescription('In use');
    await expect(button(page, 'Cancel start')).toHaveCount(0);
    expect(fixture.commands).toEqual([expect.objectContaining({ kind: 'set-rotation-enabled', intent: 'restart', expectedVersion: 0, effectiveSlot: NEXT_MORNING })]);

    await tab(page, 'Regular schedule').click();
    await expect(panel.getByText(`Until ${next.full}. Then your rotation takes over, with Day 1.`)).toBeVisible();
    await tab(page, 'Day plans').click();
    await expect(panel.getByText(`In use: Regular schedule until ${next.full}, then your rotation from Day 1.`)).toBeVisible();
    await expect(chip(page, 'evening')).toHaveText('Regular schedule');
    await button(page, 'Next game day').click();
    await expect(chip(page, 'evening')).toHaveText('Rotation · Day 1');
    expect(await noHorizontalScroll(page)).toBe(true);

    await tab(page, 'Rotation').click();
    await button(page, 'Keep Regular schedule').click();
    await expect(button(page, 'Use rotation')).toBeVisible();
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('');
    expect(fixture.sent()).toEqual(['restart', 'cancel-start']);
    expect(fixture.commands[1]).toMatchObject({ expectedVersion: 1, effectiveSlot: NEXT_MORNING });
  });

  test('opens on the rotation in use at today’s day, uses the Regular schedule from the next game morning and takes it back', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true, todayDay: 2 });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    const next = await morningText(page);

    await expect(tab(page, 'Rotation')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('In use');
    await expect(panel.getByText('Your gladiator follows this rotation. Today is Day 2.')).toBeVisible();
    await expect(panel.getByText('Want the same plan every day? Open the Regular schedule tab.')).toBeVisible();
    await expect(button(page, 'Day 2 Today')).toHaveAttribute('aria-pressed', 'true');
    await expect(button(page, 'Edit rotation')).toBeVisible();
    await expect(button(page, 'Pause rotation')).toHaveCount(0);

    await tab(page, 'Regular schedule').click();
    await expect(tab(page, 'Regular schedule')).toHaveAccessibleDescription('');
    await expect(panel.getByText('Your gladiator follows your rotation now.')).toBeVisible();
    await expect(panel.getByText(`It starts the next game morning, ${next.full}. You can edit it below either way.`)).toBeVisible();
    // The Regular schedule stays editable while not in use.
    await expect(panel.getByRole('button', { name: 'Edit Morning activity', exact: true })).toBeEnabled();

    await button(page, 'Use Regular schedule').click();
    const confirm = dialog(page, 'Use the Regular schedule?');
    await expect(confirm.getByText(`From the next game morning, ${next.full} (in about 4 hours), your gladiator does the Regular schedule every game day.`)).toBeVisible();
    await expect(confirm.getByText('Until then, Day 2 of your rotation goes on. Your rotation is kept: use it again any time, and it starts at Day 1.')).toBeVisible();
    await expect(confirm.getByText('Slots changed in Day plans and bookings stay as they are.')).toBeVisible();
    await confirm.getByRole('button', { name: 'Use Regular schedule', exact: true }).click();

    await expect(panel.getByRole('status').filter({ hasText: `The Regular schedule starts the next game morning, ${next.full}.` })).toBeVisible();
    await expect(panel.getByText('Until then, your rotation runs (Day 2 today).')).toBeVisible();
    await expect(tab(page, 'Regular schedule')).toHaveAccessibleDescription(`From ${next.time}`);
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('In use');
    expect(fixture.commands).toEqual([expect.objectContaining({ kind: 'set-rotation-enabled', intent: 'pause', expectedVersion: 0, effectiveSlot: NEXT_MORNING })]);

    await tab(page, 'Rotation').click();
    await expect(panel.getByText(`Until ${next.full}. Today is Day 2. Then the Regular schedule takes over.`)).toBeVisible();
    await expect(button(page, 'Keep rotation')).toHaveCount(0);
    await expect(button(page, 'Edit rotation')).toBeVisible();
    await tab(page, 'Day plans').click();
    await expect(panel.getByText(`In use: Rotation until ${next.full}, then the Regular schedule.`)).toBeVisible();
    await expect(chip(page, 'evening')).toHaveText('Rotation · Day 2');
    await button(page, 'Next game day').click();
    await expect(chip(page, 'evening')).toHaveText('Regular schedule');
    expect(await noHorizontalScroll(page)).toBe(true);

    await tab(page, 'Regular schedule').click();
    await button(page, 'Keep rotation').click();
    await expect(button(page, 'Use Regular schedule')).toBeVisible();
    expect(fixture.sent()).toEqual(['pause', 'keep']);
  });

  test('Day plans says where each slot comes from and names the plan a change or booking replaces', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true, todayDay: 2, booked: true });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await expect(panel.getByText('One-time changes on top of the plan in use. Each slot says where it comes from.')).toBeVisible();
    await expect(panel.getByText('In use: Rotation. Today is Day 2.')).toBeVisible();
    await expect(button(page, 'Repeating schedule')).toHaveCount(0);
    await expect(chip(page, 'morning')).toHaveText('Rotation · Day 2');

    await button(page, 'Next game day').click();
    await expect(chip(page, 'afternoon')).toHaveText('Booked: The Deep');
    // 2.0.6 Task 23: a booked slot is locked, and names the plan it replaced in the lock's words.
    await expect(section(page, 'afternoon')).toContainText('Your usual afternoon: Training (Rotation day 3). Back after this trip.');
    await section(page, 'evening').getByRole('button', { name: 'Change once Evening' }).click();
    await openCard(panel, 'Arena');
    await button(page, 'Save this change').click();
    await expect(chip(page, 'evening')).toHaveText('Changed for this slot');
    await expect(section(page, 'evening')).toContainText('Replaces Rest (Rotation day 3)');
    await expect(section(page, 'evening')).not.toContainText('Changed for this slot.');
    await expect(panel).not.toContainText('Repeating plan');

    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    // Clear change sits in the big card's action bar.
    await openCard(panel, 'Arena');
    await button(page, 'Use Rotation day 3').click();
    await expect(panel.getByText('This slot is back on Rotation day 3.', { exact: true })).toBeVisible();
    await expect(chip(page, 'evening')).toHaveText('Rotation · Day 3');
    expect(fixture.commands.map(command => command.kind)).toEqual(['set-day-override', 'set-day-override']);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('below level 5 the Rotation and Day plans tabs say Level 5, explain themselves and stay on the Regular schedule', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 3 });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    await expect(tab(page, 'Regular schedule')).toHaveAccessibleDescription('In use');
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('Level 5');
    await expect(tab(page, 'Day plans')).toHaveAccessibleDescription('Level 5');
    await expect(panel.getByText('Your gladiator does this every game day.')).toBeVisible();
    await expect(panel.getByText('Want your rotation instead? Open the Rotation tab.')).toHaveCount(0);

    await tab(page, 'Rotation').click();
    await expect(panel.getByRole('status').filter({ hasText: 'Rotation unlocks at level 5: plan 3 game days that repeat, for example an expedition one day and a dungeon the next.' })).toBeVisible();
    await expect(tab(page, 'Regular schedule')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Rotation')).toHaveAttribute('aria-selected', 'false');
    await expect(panel.getByRole('heading', { name: 'Regular schedule', exact: true })).toBeVisible();
    await tab(page, 'Day plans').click();
    await expect(panel.getByRole('status').filter({ hasText: 'Day plans unlock at level 5: change one slot of a coming day without changing your plan.' })).toBeVisible();
    await expect(panel.getByText('Rotation unlocks at level 5', { exact: false })).toHaveCount(0);
    await expect(panel.getByText('Rotations and day plans unlock at level 5.')).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Edit Morning activity', exact: true })).toBeEnabled();
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(fixture.commands).toHaveLength(0);
  });

  test('saving a rotation that is not in use keeps the Regular schedule in use, and Use rotation then starts the edit', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { saved: true });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Edit rotation').click();
    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    await openCard(panel, 'Arena');
    await button(page, 'Use activity').click();
    await button(page, 'Save rotation').click();
    await expect(button(page, 'Use rotation')).toBeVisible();
    await expect(panel.getByText('Your gladiator follows the Regular schedule now.')).toBeVisible();
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('');
    expect(fixture.sent()).toEqual(['save-rotation', 'cancel-start']);
    expect(fixture.commands[1]).toMatchObject({ expectedVersion: 1, effectiveSlot: NEXT_MORNING });

    await button(page, 'Use rotation').click();
    await dialog(page, 'Use your rotation?').getByRole('button', { name: 'Use rotation', exact: true }).click();
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    await expect(chip(page, 'evening')).toHaveText('Rotation · Day 1');
    await expect(section(page, 'evening')).toContainText('Arena');
    expect(fixture.sent()).toEqual(['save-rotation', 'cancel-start', 'restart']);
  });

  test('a waiting rotation edit stays saved through a switch, and an edit saved while the switch waits keeps the switch', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true, pending: 'edit' });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    await tab(page, 'Regular schedule').click();
    await button(page, 'Use Regular schedule').click();
    await dialog(page, 'Use the Regular schedule?').getByRole('button', { name: 'Use Regular schedule', exact: true }).click();
    await expect(button(page, 'Keep rotation')).toBeVisible();

    // The rotation kept for later still holds the waiting edit (Day 1's evening is Arena).
    await tab(page, 'Rotation').click();
    await expect(button(page, 'Day 1 Today')).toHaveAttribute('aria-pressed', 'true');
    await expect(section(page, 'evening')).toContainText('Arena');
    await button(page, 'Edit rotation').click();
    await button(page, 'Day 2').click();
    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    await openCard(panel, 'Rest');
    await button(page, 'Use activity').click();
    await button(page, 'Save rotation').click();
    await expect(panel.getByText(/Until .+\. Today is Day 1\. Then the Regular schedule takes over\./)).toBeVisible();
    await expect(tab(page, 'Regular schedule')).toHaveAccessibleDescription(/^From /);
    expect(fixture.sent()).toEqual(['pause', 'save-rotation', 'pause']);
    expect(fixture.commands[1]).toMatchObject({ kind: 'save-rotation', days: [expect.objectContaining({ evening: { kind: 'arena' } }),
      expect.objectContaining({ evening: { kind: 'rest' } }), expect.anything()] });
  });

  test('a save whose switch back fails says so, and the undo resends the same switch', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { saved: true });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Edit rotation').click();
    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    await openCard(panel, 'Arena');
    await button(page, 'Use activity').click();
    fixture.failNext('cancel-start');
    await button(page, 'Save rotation').click();
    await expect(panel.getByRole('alert')).toHaveText('Your rotation is saved, and it starts the next game morning. To stay on the Regular schedule, press Keep Regular schedule.');
    await expect(panel.getByRole('status').filter({ hasText: 'Your rotation starts the next game morning' })).toBeVisible();
    await button(page, 'Keep Regular schedule').click();
    await expect(button(page, 'Use rotation')).toBeVisible();
    await expect(panel.getByRole('alert')).toHaveCount(0);
    expect(fixture.sent()).toEqual(['save-rotation', 'cancel-start', 'cancel-start']);
    expect(fixture.commands[2]).toEqual(fixture.commands[1]);
  });

  test('a link to The Deep opens Schedule on the Regular schedule, where The Deep is planned, though the rotation is in use', async ({ page, context }) => {
    await rotationsFixture(context, { active: true, todayDay: 2 });
    await page.goto('/game/?deep=1');
    await expect(schedule(page).getByRole('region', { name: 'The Deep' })).toBeVisible();
    await expect(tab(page, 'Regular schedule')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Rotation')).toHaveAccessibleDescription('In use');
  });

  test('Escape closes the confirm and returns to its button; a keyboard switch puts the focus on the new state', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    const panel = await openMenu(page, 'Schedule');
    await tab(page, 'Regular schedule').click();
    const use = button(page, 'Use Regular schedule');
    await use.focus();
    await page.keyboard.press('Enter');
    await expect(dialog(page, 'Use the Regular schedule?').getByRole('heading', { name: 'Use the Regular schedule?' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page, 'Use the Regular schedule?')).toHaveCount(0);
    await expect(panel).toBeVisible();
    await expect(use).toBeFocused();

    await page.keyboard.press('Enter');
    await dialog(page, 'Use the Regular schedule?').getByRole('button', { name: 'Use Regular schedule', exact: true }).focus();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Keep rotation')).toBeVisible();
    const focused = await page.evaluate(() => document.activeElement?.textContent ?? '');
    expect(focused).toContain('The Regular schedule starts the next game morning');
    expect(fixture.sent()).toEqual(['pause']);
  });
});
