import type { OwnerState, ResultRow } from '@contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { EXPEDITION_FIXTURE_TIMELINES } from '../fixtures/expeditions';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import { openCard, pickerBar } from './schedule-helpers';

const SLOT_MS = 4_800_000;
const slotIndex = 373_249;
const now = slotIndex * SLOT_MS - 10_000;
const weekStart = Date.UTC(2026, 9, 5);
const partyId = '49540a3d-7f32-49a1-aa10-1200d1ed4912';
const inviteId = '49540a3d-7f32-49a1-aa10-1200d1ed4914';
const friend = { gladiatorId: '49540a3d-7f32-49a1-aa10-1200d1ed4913', name: 'Varro', level: 30 };
type Booking = { depth: number; difficulty?: 'hard'; slotIndex: number; version: number; status: 'planned' };

async function preparedPlayer(context: BrowserContext, page: Page, {
  booking = null, bonusUsed = false, level = 30, invited = false,
}: { booking?: Booking | null; bonusUsed?: boolean; level?: number; invited?: boolean } = {}) {
  const user = await seedSession(context);
  await quietArrivals(context);
  let owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: slotIndex - 1,
    progression: { ...ownerFixture.progression, level }, rulesVersion: 'v4' };
  const live = await routeLiveReads(context, { owner, ownerAccountId: user.id, world: { ...worldFixture, serverNowMs: now, slotIndex: slotIndex - 1 },
    rulesVersion: 'v4', serverNowMs: () => now });
  const sent: Record<string, unknown>[] = [];
  let party: Record<string, unknown> | null = null;
  let departure: Record<string, unknown> | null = null;
  const invite = { id: inviteId, partyId, slotIndex, dungeonId: 'siltgate-cistern', inviterName: friend.name, createdAtMs: now - 1_000 };
  const reply = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const read = (value: unknown) => route.fulfill({ headers: reply, json: { ok: true, value } });
    const write = (value: unknown) => route.fulfill({ headers: reply, json: { ok: true, receiptId: 'hard-test-receipt', value } });
    if (command.kind === 'read-hard-mode') return read({
      unlockedDepths: [15, 25], unlockedDungeons: ['wolf-den', 'raider-stronghold', 'siltgate-cistern', 'skychain-bastion'],
      dungeonBonusWeekStartMs: bonusUsed ? weekStart : null,
    });
    if (command.kind === 'read-deep') return read({ slotIndex, weekStartMs: weekStart, attemptUsed: false, booking });
    if (command.kind === 'read-dungeon-parties') {
      const invites = !invited ? [] : command.targetId
        ? [{ ...invite, difficulty: 'hard', dungeonMode: 'challenge', version: 2 }]
        : [{ ...invite, version: 1 }];
      return read({ slotIndex, party, departure, friends: [friend], invites });
    }
    if (command.kind === 'plan-deep') {
      sent.push(command);
      booking = { depth: Number(command.depth), slotIndex, version: (booking?.version ?? 0) + 1, status: 'planned',
        ...(command.difficulty === 'hard' ? { difficulty: 'hard' } : {}) };
      return write(booking);
    }
    if (command.kind === 'edit-day-schedule') {
      sent.push(command);
      owner = { ...owner, schedule: command.day as OwnerState['schedule'], scheduleVersion: owner.scheduleVersion + 1 };
      live.setOwner(owner);
      return write({ version: owner.scheduleVersion, receivedAtMs: now, parts: {
        morning: null, afternoon: { effectiveSlotIndex: slotIndex, effectiveAtMs: slotIndex * SLOT_MS }, evening: null,
      } });
    }
    if (command.kind === 'create-dungeon-party') {
      sent.push(command);
      party = { id: partyId, dungeonId: command.dungeonId, slotIndex, version: 1,
        dungeonMode: command.dungeonMode, difficulty: command.difficulty,
        members: [{ gladiatorId: owner.gladiatorId, name: owner.name, status: 'leader' }] };
      return write(party);
    }
    if (command.kind === 'answer-dungeon-party-invite') {
      sent.push(command);
      invited = false;
      party = { id: partyId, dungeonId: invite.dungeonId, slotIndex, version: 3, dungeonMode: 'challenge', difficulty: 'hard',
        members: [{ gladiatorId: friend.gladiatorId, name: friend.name, status: 'leader' },
          { gladiatorId: owner.gladiatorId, name: owner.name, status: 'accepted', inviteId }] };
      return write(party);
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { sent, schedule: await openMenu(page, 'Schedule'), setDeparture: (outcome: Record<string, unknown>) => {
    party = null; departure = { ...outcome, dungeonId: invite.dungeonId, slotIndex };
  } };
}

test.describe('Approved Hard difficulty', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in Hard difficulty uses development-only routed data.');
  test.beforeEach(async ({ page }, info) => {
    const viewport = info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 };
    await page.setViewportSize(viewport);
  });
  test.afterEach(async ({ page }, info) => {
    if (info.status !== 'passed') return;
    expect(await page.evaluate(() => innerWidth)).toBe(info.project.name === 'mobile' ? 360 : 1280);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('starts on Normal, locks individual depths, books Hard, and restores the booked choice', async ({ context, page }) => {
    const { schedule, sent } = await preparedPlayer(context, page);
    const picker = schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true });
    // 2.0.4 part 3: The Deep is a booking card in the afternoon's picker; its Plan The Deep opens the Deep's own schedule, and once the
    // Deep read holds the booking its View booking does (Task 6, design Decision 7).
    const openDeep = async (button: 'Plan The Deep' | 'View booking' = 'Plan The Deep') => {
      await picker.click();
      await openCard(schedule, 'The Deep');
      await pickerBar(schedule).getByRole('button', { name: button, exact: true }).click();
    };
    await openDeep();
    const section = schedule.getByRole('region', { name: 'The Deep', exact: true });
    const difficulty = section.getByRole('group', { name: 'Difficulty', exact: true });
    const normal = difficulty.getByRole('radio', { name: 'Normal', exact: true });
    const hard = difficulty.getByRole('radio', { name: 'Hard', exact: true });
    await expect(normal).toBeChecked();
    await expect(section.getByText('Both difficulties share your weekly attempt.', { exact: true })).toBeVisible();
    await section.getByRole('button', { name: 'Depth 20', exact: true }).click();
    await expect(hard).toBeDisabled();
    await expect(section.getByText('Win this depth on Normal to unlock Hard.', { exact: true })).toBeVisible();
    await section.getByRole('button', { name: 'Depth 25', exact: true }).click();
    await normal.focus();
    await page.keyboard.press('ArrowRight');
    await expect(hard).toBeFocused();
    await expect(hard).toBeChecked();
    await expect(section.getByText('The final boss hits harder more often after half Health.', { exact: true })).toBeVisible();
    // Avi approved the boss-rage line on 2026-11-29 (Deep-only wording).
    await expect(section.getByText('In The Deep on Hard, the boss grows stronger as the fight goes on.', { exact: true })).toBeVisible();
    await expect(section.getByText('A Hard win can drop higher-rarity gear.', { exact: true })).toBeVisible();
    await section.getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    await expect(section.getByRole('button', { name: 'Cancel delve', exact: true })).toBeVisible();
    expect(sent).toEqual([{ kind: 'plan-deep', operationId: expect.any(String), depth: 25, difficulty: 'hard', slotIndex }]);
    await section.getByRole('button', { name: 'Back', exact: true }).click();
    await openDeep('View booking');
    await expect(hard).toBeChecked();
    await section.getByRole('button', { name: 'Depth 15', exact: true }).click();
    await expect(normal).toBeChecked();
    await section.getByRole('button', { name: 'Depth 25', exact: true }).click();
    await expect(hard).toBeChecked();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('keeps Party challenge independent and saves and invites at the selected difficulty', async ({ context, page }) => {
    const { schedule, sent } = await preparedPlayer(context, page, { level: 21 });
    const picker = schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true });
    // 2.0.4 part 3: a card applies exactly what it shows (design Decision 7), so its modes are set on the card; the afternoon card keeps
    // its own Difficulty and Party challenge.
    const choose = async (name: string, mode: { hard?: boolean; challenge?: boolean } = {}) => {
      await picker.click();
      await openCard(schedule, name);
      if (mode.hard) await schedule.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('radio', { name: 'Hard', exact: true }).check();
      if (mode.challenge) await schedule.getByRole('checkbox', { name: 'Party challenge', exact: true }).check();
      await pickerBar(schedule).getByRole('button', { name: 'Use activity', exact: true }).click();
    };
    await choose('Siltgate Cistern');
    const difficulty = schedule.getByRole('group', { name: 'Difficulty', exact: true });
    const normal = difficulty.getByRole('radio', { name: 'Normal', exact: true });
    const hard = difficulty.getByRole('radio', { name: 'Hard', exact: true });
    const challenge = schedule.getByRole('checkbox', { name: 'Party challenge', exact: true });
    await expect(normal).toBeChecked();
    await challenge.check();
    await hard.check();
    await expect(challenge).toBeChecked();
    await expect(schedule.getByText('Needs 2 players. A lone player falls back to Standard on Hard.', { exact: true })).toBeVisible();
    await expect(schedule.getByText('The Sluicekeeper sweeps more often.', { exact: true })).toBeVisible();
    await expect(schedule.getByText('Your first Hard dungeon boss win each week can drop higher-rarity gear when you qualify for full rewards.', { exact: true })).toBeVisible();
    await schedule.getByRole('button', { name: 'Save schedule', exact: true }).click();
    await expect(schedule.getByRole('status').filter({ hasText: /^Saved\./ })).toBeVisible();
    expect(sent[0]).toMatchObject({ kind: 'edit-day-schedule', day: { afternoon: {
      kind: 'dungeon', dungeonId: 'siltgate-cistern', difficulty: 'hard', dungeonMode: 'challenge',
    } } });
    await choose('Troll Hall');
    await expect(normal).toBeChecked();
    await expect(hard).toBeDisabled();
    await expect(schedule.getByText('Win this dungeon on Normal to unlock Hard.', { exact: true })).toBeVisible();
    await choose('Siltgate Cistern', { hard: true, challenge: true });
    await expect(hard).toBeChecked();
    await expect(challenge).toBeChecked();
    await schedule.getByRole('button', { name: 'Choose party', exact: true }).click();
    const party = page.getByRole('dialog', { name: 'Choose party', exact: true });
    await expect(party.getByText('Hard', { exact: true })).toBeVisible();
    await expect(party.getByText('All players must accept this difficulty.', { exact: true })).toBeVisible();
    await party.getByRole('button', { name: 'Invite Varro', exact: true }).click();
    const roster = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    await expect(roster.getByText('Hard', { exact: true })).toBeVisible();
    expect(sent[1]).toMatchObject({ kind: 'create-dungeon-party', dungeonId: 'siltgate-cistern', dungeonMode: 'challenge',
      difficulty: 'hard', slotIndex, targetGladiatorId: friend.gladiatorId });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows spent or above-level bonus text without locking Hard', async ({ context, page }) => {
    const { schedule } = await preparedPlayer(context, page, { bonusUsed: true });
    const picker = schedule.getByRole('button', { name: 'Edit Afternoon activity', exact: true });
    await picker.click();
    // 2.0.4 part 3: the big card shows Hard's details as the afternoon card did.
    await openCard(schedule, 'Skychain Bastion');
    const hard = schedule.getByRole('radio', { name: 'Hard', exact: true });
    await hard.check();
    await expect(schedule.getByText('Your weekly Hard dungeon bonus is used. This run gives the usual boss loot.', { exact: true })).toBeVisible();
    await openCard(schedule, 'Wolf Den');
    await hard.check();
    await expect(schedule.getByText('Better gear requires full dungeon rewards.', { exact: true })).toBeVisible();
  });

  test('accepts the latest dated difficulty and explains a Hard Standard fallback', async ({ context, page }) => {
    const flow = await preparedPlayer(context, page, { invited: true });
    await flow.schedule.getByRole('button', { name: 'Dungeon invite', exact: true }).click();
    const invite = page.getByRole('dialog', { name: 'Dungeon invite', exact: true });
    await expect(invite.getByText('All players must accept this difficulty.', { exact: true })).toBeVisible();
    await expect(invite.getByText('Hard', { exact: true })).toBeVisible();
    await invite.getByRole('button', { name: 'Accept', exact: true }).click();
    const party = page.getByRole('dialog', { name: 'Dungeon party', exact: true });
    await expect(party.getByText('Hard', { exact: true })).toBeVisible();
    expect(flow.sent).toEqual([{ kind: 'answer-dungeon-party-invite', operationId: expect.any(String), inviteId, decision: 'accept', expectedVersion: 2 }]);
    flow.setDeparture({ status: 'regrouped', difficulty: 'hard', challengeFallback: true, activityId: null });
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(party.getByText('You entered Standard on Hard because fewer than 2 players could join.', { exact: true })).toBeVisible();
  });

  test('shows the actual Hard difficulty on public Dungeon and Deep Results', async ({ context, page }) => {
    await quietArrivals(context);
    const user = await seedSession(context);
    const common = { result: 'victory' as const, success: true, settledAtMs: now - 1000, replayExpiry: { state: 'expired' as const } };
    const recent: ResultRow[] = [
      { gladiatorId: friend.gladiatorId, name: friend.name, summary: {
        ...common, activityId: partyId, resolvedKind: 'dungeon', dungeon: {
          id: 'siltgate-cistern', dungeonMode: 'standard', difficulty: 'hard', terminalFight: 4, partyWon: true,
        },
      } },
      { gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name, summary: {
        ...common, activityId: inviteId, resolvedKind: 'deep', deep: { depth: 15, difficulty: 'hard' },
      } },
    ];
    await routeLiveReads(context, { owner: ownerFixture, ownerAccountId: user.id, world: { ...worldFixture, serverNowMs: now },
      rulesVersion: 'v4', serverNowMs: () => now, recent });
    await page.goto('/game/');
    await expectOwnerShown(page, ownerFixture.name);
    const results = await openMenu(page, 'Results');
    await results.getByRole('tab', { name: 'Everyone', exact: true }).click();
    const rows = results.getByRole('list', { name: 'Recent results', exact: true });
    await expect(rows.getByText(/^Dungeon · Hard ·/)).toBeVisible();
    await expect(rows.getByText(/^The Deep · Hard ·/)).toBeVisible();
  });

  test('shows Hard in a visitor’s live Deep view before the settled result', async ({ context, page }) => {
    await quietArrivals(context);
    const user = await seedSession(context);
    const trip = EXPEDITION_FIXTURE_TIMELINES.woodland;
    const departure = { ...trip.stages[0], label: 'The Deep' };
    const at = departure.startedAtMs + 1_000;
    const actor = { ...worldFixture.actors[0], ...friend, activityId: trip.activityId, location: 'deep:15' as const,
      difficulty: 'hard' as const, activityStatus: 'active' as const, startsAtMs: departure.startedAtMs,
      endsAtMs: departure.startedAtMs + SLOT_MS };
    const owner = { ...ownerFixture, currentActivity: null };
    await routeLiveReads(context, { owner, ownerAccountId: user.id, rulesVersion: 'v4', serverNowMs: () => at,
      world: { ...worldFixture, serverNowMs: at, actors: [actor] },
      timelines: { [trip.activityId]: { activityId: trip.activityId, stages: [departure], serverNowMs: at, visibleThroughMs: at } },
    });
    await page.goto(`/deep/?activity=${trip.activityId}`);
    await expect(page.getByRole('heading', { name: 'The Deep', exact: true })).toBeVisible();
    await expect(page.getByText('Depth 15 · Hard', { exact: true })).toBeVisible();
  });
});
