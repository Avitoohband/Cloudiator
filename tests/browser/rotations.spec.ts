import { randomUUID } from 'node:crypto';
import type { ActivityChoice, Phase, Schedule } from '../../supabase/functions/_shared/contracts/commands';
import type { DungeonParty, DungeonPartyCommand } from '../../supabase/functions/_shared/contracts/parties';
import type { RaidCalendarChoice, RotationCommand, RotationDays, ScheduleRotationsRead } from '../../supabase/functions/_shared/contracts/rotations';
import type { RaidBooking, RaidsCommand } from '../../supabase/functions/_shared/contracts/raids';
import { ownerFixture } from '../fixtures/domain';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { SLOT_MS, emptyWorld, routeLiveReads, seedSession } from './live-routes';
import { openMenu, quietArrivals } from './shell-helpers';

const PHASES = ['morning', 'afternoon', 'evening'] as const;
const MORNING = 373_248;
const REST: ActivityChoice = { kind: 'rest' };
const FALLBACK: Schedule = { morning: REST, afternoon: { kind: 'expedition', expeditionId: 'woodland' }, evening: REST };
const ROTATION: RotationDays = [
  { ...FALLBACK, morning: { kind: 'training' } },
  { ...FALLBACK, evening: { kind: 'arena' } },
  { ...FALLBACK, afternoon: { kind: 'training' } },
];

async function rotationsFixture(context: BrowserContext, { level = 25, active = false, booked = false, raid = false, hard = false, afternoon, partyBooked = false }: {
  level?: number; active?: boolean; booked?: boolean; raid?: boolean; hard?: boolean; afternoon?: ActivityChoice; partyBooked?: boolean;
} = {}) {
  const user = await seedSession(context);
  const runningSlot = MORNING + (booked || raid ? 1 : 0);
  const world = emptyWorld(runningSlot * SLOT_MS + 5 * 60_000);
  const owner = { ...structuredClone(ownerFixture), schedule: FALLBACK, processedSlotIndex: runningSlot, rotationVersion: 0,
    progression: { ...ownerFixture.progression, level } };
  await routeLiveReads(context, { world, rulesVersion: 'v4', owner, ownerAccountId: user.id, serverNowMs: () => world.serverNowMs });
  const commands: RotationCommand[] = [];
  let version = 0;
  let current = active ? ROTATION : null;
  let pending: ScheduleRotationsRead['pending'] = null;
  let saved = current;
  let conflict = false;
  let loseAnswer = false;
  const receipts = new Map<string, unknown>();
  const pins = new Map<number, ActivityChoice>();
  const bookedSlot = MORNING + 4;
  const nextMorning = MORNING + PHASES.length;
  const cancelledRaids: Extract<RaidsCommand, { kind: 'cancel-raid' }>[] = [];
  const createdParties: Extract<DungeonPartyCommand, { kind: 'create-dungeon-party' }>[] = [];
  const friend = { gladiatorId: randomUUID(), name: 'Varro', level: 25 };
  let party: DungeonParty | null = partyBooked ? { id: randomUUID(), dungeonId: 'siltgate-cistern', slotIndex: MORNING + 1, dungeonMode: 'standard', version: 1,
    members: [{ inviteId: randomUUID(), gladiatorId: owner.gladiatorId, name: owner.name, status: 'leader' }] } : null;
  let raidBooking: RaidBooking | null = raid ? { content: 'ironwake-redoubt', mode: 'solo', slotIndex: bookedSlot, version: 1 } : null;
  if (raid) pins.set(bookedSlot + 1, REST);

  function calendar(): ScheduleRotationsRead {
    const today = MORNING / PHASES.length;
    return { available: true, unlocked: level >= 5, version, dayIndex: today, nextMorningSlot: nextMorning, active: current, pending, saved,
      days: [0, 1, 2, 3].map(offset => {
        const currentPlan = offset > 0 && pending ? pending.days : current;
        const position = currentPlan ? offset - (current ? 0 : 1) : null;
        const rotationDay = position === null ? null : position % PHASES.length + 1;
        return { dayIndex: today + offset, rotationDay, slots: PHASES.map((phase, index) => {
          const slotIndex = MORNING + offset * PHASES.length + index;
          const baseChoice = currentPlan && rotationDay ? currentPlan[rotationDay - 1][phase] : phase === 'afternoon' && afternoon ? afternoon : FALLBACK[phase];
          const dayChoice = pins.get(slotIndex) ?? null;
          const deep = booked && slotIndex === bookedSlot;
          const raidChoice: RaidCalendarChoice | null = raidBooking && (slotIndex === bookedSlot || slotIndex === bookedSlot + 1)
            ? { kind: 'raid', content: 'ironwake-redoubt', mode: 'solo', segment: slotIndex === bookedSlot ? 1 : 2 } : null;
          return { slotIndex, phase, choice: raidChoice ?? (deep ? { kind: 'deep', depth: 15 } : dayChoice ?? baseChoice),
            baseChoice, dayChoice, source: raidChoice ? 'raid' : deep ? 'deep' : partyBooked && slotIndex === MORNING + 1 ? 'party' : dayChoice ? 'override' : currentPlan ? 'rotation' : 'daily',
            ...(raidChoice ? { editable: false } : {}),
            status: slotIndex < runningSlot ? 'ended' : slotIndex === runningSlot ? 'running' : 'future' };
        }) };
      }),
    };
  }

  const endpoint = 'http://127.0.0.1:54321/functions/v1/game-command';
  const intercept: Parameters<BrowserContext['route']>[1] = async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const command = request.postDataJSON() as RotationCommand | RaidsCommand | DungeonPartyCommand
      | { kind: 'read-rotations' | 'read-raids' | 'read-hard-mode' | 'read-dungeon-parties' };
    const answer = (json: unknown, status = 200) => route.fulfill({ status,
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' }, json });
    if (command.kind === 'read-rotations') return answer({ ok: true, value: calendar() });
    if (hard && command.kind === 'read-hard-mode') {
      return answer({ ok: true, value: { unlockedDepths: [], unlockedDungeons: ['siltgate-cistern'], dungeonBonusWeekStartMs: null } });
    }
    if ((hard || afternoon || partyBooked) && command.kind === 'read-dungeon-parties') {
      return answer({ ok: true, value: { slotIndex: MORNING + 1, party, departure: null, friends: [friend], invites: [] } });
    }
    if (hard && command.kind === 'create-dungeon-party' && command.dungeonId === 'siltgate-cistern') {
      createdParties.push(command);
      party = { id: randomUUID(), dungeonId: command.dungeonId, slotIndex: command.slotIndex,
        dungeonMode: command.dungeonMode, difficulty: command.difficulty, version: 1,
        members: [{ inviteId: randomUUID(), gladiatorId: owner.gladiatorId, name: owner.name, status: 'leader' }] };
      return answer({ ok: true, receiptId: randomUUID(), value: party });
    }
    if (command.kind === 'read-raids') return answer({ ok: true, value: { slotIndex: bookedSlot, weekStartMs: Date.UTC(2026, 9, 5),
      resetAtMs: Date.UTC(2026, 9, 12), raid: { startsUsed: 0, cleared: false }, aerie: { chestTaken: false },
      booking: raidBooking, questStep: 0, activeActivityId: null, results: [] } });
    if (command.kind === 'cancel-raid' && raidBooking) {
      cancelledRaids.push(command); raidBooking = null;
      return answer({ ok: true, receiptId: randomUUID(), value: null });
    }
    if (command.kind !== 'save-rotation' && command.kind !== 'set-rotation-enabled' && command.kind !== 'set-day-override') return route.fallback();
    commands.push(command);
    const prior = receipts.get(command.operationId);
    if (prior) return answer(prior);
    expect(command.expectedVersion).toBe(version);
    version++;
    if (conflict && command.kind === 'save-rotation') {
      conflict = false;
      current = ROTATION;
      saved = current;
      return answer({ ok: false, code: 'conflict' }, 409);
    }
    if (command.kind === 'save-rotation') {
      saved = command.days;
      pending = { effectiveSlot: command.effectiveSlot, days: saved };
    } else if (command.kind === 'set-day-override') {
      if (command.choice) pins.set(command.slotIndex, command.choice);
      else pins.delete(command.slotIndex);
    } else if (command.intent === 'pause') pending = { effectiveSlot: command.effectiveSlot, days: null };
    else if (command.intent === 'restart') pending = { effectiveSlot: command.effectiveSlot, days: saved };
    else pending = null;
    const receipt = { ok: true, receiptId: randomUUID(), value: { version, effectiveSlot: command.kind === 'set-day-override' ? command.slotIndex : command.effectiveSlot } };
    receipts.set(command.operationId, receipt);
    if (loseAnswer) { loseAnswer = false; return route.abort('failed'); }
    return answer(receipt);
  };
  await context.route(endpoint, intercept);
  await Promise.all(context.pages().map(page => page.route(endpoint, intercept)));
  return { commands, cancelledRaids, createdParties, friend, conflictNext: () => { conflict = true; }, loseNext: () => { loseAnswer = true; } };
}

const section = (page: Page, phase: Phase) => page.getByRole('article', { name: new RegExp(`^${phase}$`, 'i') });
const navigation = (page: Page) => page.getByRole('group', { name: 'Schedule', exact: true });
const tab = (page: Page, name: string) => navigation(page).getByRole('button', { name, exact: true });
// Scoped to the Schedule window: the camp's menu rail has its own Arena button.
const button = (page: Page, name: string) => page.getByRole('dialog', { name: 'Schedule', exact: true }).getByRole('button', { name, exact: true });

test.describe('live Schedule rotations', () => {
  test.beforeEach(async ({ page, context }, info) => {
    test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Schedule rotations use development-only intercepted owner transport.');
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 780 } : { width: 1280, height: 720 });
    await quietArrivals(context);
  });

  test('keeps the repeating schedule editable below the unlock', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { level: 4 });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await expect(schedule.getByRole('heading', { name: 'Repeating schedule', exact: true })).toBeVisible();
    await tab(page, 'Rotation').click();
    await expect(schedule.getByText('Rotations and day plans unlock at level 5.', { exact: true })).toBeVisible();
    await expect(button(page, 'Create rotation')).toBeDisabled();
    await tab(page, 'Day plans').click();
    await expect(schedule.getByText('Rotations and day plans unlock at level 5.', { exact: true })).toBeVisible();
    await expect(button(page, 'Change once')).toHaveCount(0);
    await button(page, 'Repeating schedule').click();
    await expect(schedule.getByRole('button', { name: 'Morning activity' })).toBeEnabled();
    expect(fixture.commands).toHaveLength(0);
  });

  test('renders Party challenge in sentence case in Day plans and the repeating schedule', async ({ page, context }) => {
    await rotationsFixture(context);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    const challenge = schedule.getByRole('checkbox', { name: 'Party challenge', exact: true });
    const label = challenge.locator('..');
    const cistern = schedule.getByRole('button', { name: /Siltgate Cistern/ });

    await tab(page, 'Day plans').click();
    const change = section(page, 'afternoon').getByRole('button', { name: 'Change once Afternoon' });
    await change.click();
    await cistern.click();
    await expect(label).toHaveText('Party challenge', { useInnerText: true });

    await challenge.press('Escape');
    await expect(change).toBeFocused();
    await button(page, 'Repeating schedule').click();
    await schedule.getByRole('button', { name: 'Afternoon activity', exact: true }).click();
    await cistern.click();
    await expect(label).toHaveText('Party challenge', { useInnerText: true });
  });

  test('saves Hard in a day plan and invites at that difficulty from the date card', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { hard: true });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await afternoon.getByRole('button', { name: 'Change once Afternoon' }).click();
    await schedule.getByRole('button', { name: /Siltgate Cistern/ }).click();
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
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Create rotation').click();
    await button(page, 'Day 2').click();
    const editEvening = section(page, 'evening').getByRole('button', { name: 'Edit Evening' });
    await editEvening.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Choose evening activity' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(editEvening).toBeFocused();
    await editEvening.click();
    await button(page, 'Arena').click();
    await button(page, 'Use activity').click();
    await button(page, 'Day 1').click();
    await expect(section(page, 'evening')).toContainText('Rest');
    await button(page, 'Day 2').click();
    await expect(section(page, 'evening')).toContainText('Arena');
    await button(page, 'Save rotation').click();
    await expect(page.getByText(/^Rotation starts /)).toBeVisible();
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
    await button(page, 'Rest').click();
    await button(page, 'Save this change').click();
    await expect(page.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();
    await expect(section(page, 'evening')).toContainText('Repeating plan: Arena');
    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    await button(page, 'Use repeating plan').click();
    await expect(page.getByText('This slot is back on the repeating plan.', { exact: true })).toBeVisible();
    await expect(section(page, 'evening')).not.toContainText('Repeating plan: Arena');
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
    await expect(evening).toContainText('Repeating plan: Arena');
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
    await button(page, 'Back to Schedule').click();
    await expect(button(page, 'Next game day')).toHaveAttribute('aria-pressed', 'true');
    await expect(evening).toContainText('Changed for this slot.');
    await expect(evening.getByRole('button', { name: 'Edit Evening' })).toBeVisible();
    await expect(evening).not.toContainText('Evening continuation');
    expect(fixture.cancelledRaids).toEqual([expect.objectContaining({ kind: 'cancel-raid', slotIndex: MORNING + 4, expectedVersion: 1 })]);
    expect(fixture.commands).toHaveLength(0);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('next_afternoon_offers_bookings_on_a_dungeon', async ({ page, context }) => {
    await rotationsFixture(context, { level: 25, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await expect(afternoon.getByRole('button', { name: 'Change once Afternoon' })).toBeVisible();
    await expect(afternoon.getByRole('button', { name: 'Choose party', exact: true })).toBeVisible();
    await expect(afternoon.getByText('Or book this afternoon:', { exact: true })).toBeVisible();
    await expect(afternoon.getByRole('button', { name: /^The Cinder Aerie/ })).toBeDisabled();
    await expect(afternoon.getByRole('button', { name: /^The Cinder Aerie/ })).toContainText('Level 30 needed');
    await expect(afternoon.getByRole('button', { name: /^Raids/ })).toBeDisabled();
    await expect(afternoon.getByRole('button', { name: /^Raids/ })).toContainText('Level 27 needed');
    await afternoon.getByRole('button', { name: 'The Deep', exact: true }).click();
    await expect(schedule.getByRole('region', { name: 'The Deep' })).toBeVisible();
  });

  test('level_30_opens_raid_pages', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await afternoon.getByRole('button', { name: 'Raids', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ironwake Redoubt' })).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await expect(afternoon.getByRole('button', { name: 'Raids', exact: true })).toBeFocused();
    await afternoon.getByRole('button', { name: 'The Cinder Aerie', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'The Cinder Aerie' })).toBeVisible();
  });

  test('party_booked_afternoon_offers_no_bookings', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, partyBooked: true, afternoon: { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' } });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    const afternoon = section(page, 'afternoon');
    await expect(afternoon.getByRole('button', { name: 'Dungeon party', exact: true })).toBeVisible();
    await expect(afternoon.getByText('Or book this afternoon:')).toHaveCount(0);
    await expect(afternoon.getByRole('button', { name: /^The Deep|Cinder Aerie|^Raids/ })).toHaveCount(0);
  });

  test('booked_afternoon_offers_no_bookings', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, active: true, booked: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    await expect(section(page, 'afternoon')).toContainText('Booked for this afternoon.');
    await expect(section(page, 'afternoon').getByText('Or book this afternoon:')).toHaveCount(0);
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

  test('queues a pause that keeps today’s rotation and then withdraws it', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Rotation').click();
    await button(page, 'Pause rotation').click();
    await button(page, 'Pause rotation').click();
    await expect(page.getByText(/^Rotation pauses /)).toBeVisible();
    await tab(page, 'Day plans').click();
    await expect(page.getByText('Rotation day 1', { exact: true })).toBeVisible();
    await button(page, 'Next game day').click();
    await expect(section(page, 'evening')).toContainText('Rest');
    await tab(page, 'Rotation').click();
    await button(page, 'Keep rotation').click();
    await expect(page.getByText(/^Rotation pauses /)).toHaveCount(0);
    await tab(page, 'Day plans').click();
    await button(page, 'Next game day').click();
    await expect(section(page, 'evening')).toContainText('Arena');
    expect(fixture.commands.map(command => command.kind === 'set-rotation-enabled' ? command.intent : command.kind)).toEqual(['pause', 'keep']);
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
    await expect(page.getByText(/^Rotation starts /)).toBeVisible();
    expect(fixture.commands).toHaveLength(2);
    expect(fixture.commands[1]).toEqual(fixture.commands[0]);
  });

  test('keeps clearing a pin separate from retrying an unconfirmed save', async ({ page, context }) => {
    const fixture = await rotationsFixture(context, { active: true });
    await page.goto('/game/');
    await openMenu(page, 'Schedule');
    await tab(page, 'Day plans').click();
    await section(page, 'evening').getByRole('button', { name: /Change once/ }).click();
    await button(page, 'Arena').click();
    await button(page, 'Save this change').click();
    await expect(page.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();

    await section(page, 'evening').getByRole('button', { name: 'Edit Evening' }).click();
    await button(page, 'Training').click();
    fixture.loseNext();
    await button(page, 'Save this change').click();
    await expect(page.getByText('This change could not be confirmed. Retry to confirm the same request.', { exact: true })).toBeVisible();
    await expect(button(page, 'Use repeating plan')).toBeDisabled();
    await button(page, 'Save this change').click();
    await expect(page.getByText('Change saved for this slot only.', { exact: true })).toBeVisible();
    expect(fixture.commands[2]).toEqual(fixture.commands[1]);
  });
});
