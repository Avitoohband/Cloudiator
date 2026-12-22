import { randomUUID } from 'node:crypto';
import type { ActivityChoice } from '@contracts/commands';
import type { DungeonParty, DungeonPartyInvite } from '@contracts/parties';
import type { RaidBooking } from '@contracts/raids';
import type { DeepRead, OwnerState } from '@contracts/reads';
import type { PveRolesState } from '@contracts/roles';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { routeLiveReads, seedSession, SLOT_MS } from './live-routes';
import { MORNING, rotationsFixture } from './rotations-fixture';
import { openCard, pageToTile, pickerBar, pickerRoot, showAllTiles, tile } from './schedule-helpers';
import { sectionTab } from './section-helpers';
import { expectOwnerShown, menuDialog, openMenu, quietArrivals } from './shell-helpers';
import { slotTime } from './slot-time';

// 2.0.4 part 3, Task 6 (design Decisions 4, 7 and 8): where the booking cards lead (The Deep's own schedule at the card's depth and
// difficulty, the raids' own panels, a dungeon's party picker), the weekly state each booking card shows (the Deep read, the raids read),
// the Book next afternoon row and the Parties section. Live transport: the owner and the commands are routed here, as in
// `schedule-cards.spec.ts`.
const SLOT = 373_249; // the next afternoon (373_248 is a morning, the slot running)
const NOW = SLOT * SLOT_MS - 40 * 60_000;
const WEEK = Date.UTC(2026, 9, 5);
const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const ROLE_PROGRESS: PveRolesState['progress'] = {
  tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 },
};
const SILTGATE: ActivityChoice = { kind: 'dungeon', dungeonId: 'siltgate-cistern', dungeonMode: 'standard' };
const FRIEND = { gladiatorId: randomUUID(), name: 'Varro', level: 25 };
const IRONWAKE_SOLO: RaidBooking = { content: 'ironwake-redoubt', mode: 'solo', slotIndex: SLOT, version: 1 };
const CHOOSE_PARTY_LINE = 'Open a dungeon, the Cinder Aerie or Ironwake Redoubt and choose a party for this afternoon. The Regular schedule stays the same.';

/** The Deep read: a free attempt, the week's attempt used, refused (503), or held unanswered until `releaseDeep`. */
type DeepState = 'free' | 'used' | 'failing' | 'pending';
type RaidState = { startsUsed?: 0 | 1 | 2; cleared?: boolean; chestTaken?: boolean; booking?: RaidBooking | null } | 'failing';
type PartyState = { party?: DungeonParty | null; invites?: DungeonPartyInvite[] } | 'failing';
type Options = { level?: number; afternoon?: ActivityChoice; deep?: DeepState; raids?: RaidState; parties?: PartyState };

/** A signed-in owner on the Regular schedule while the morning runs, the next afternoon `SLOT`, with the reads and commands routed. */
async function player(context: BrowserContext, page: Page, { level = 22, afternoon, deep = 'free', raids = {}, parties = {} }: Options = {}) {
  const user = await seedSession(context);
  await quietArrivals(context);
  const owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: SLOT - 1,
    schedule: afternoon ? { ...ownerFixture.schedule, afternoon } : ownerFixture.schedule,
    progression: { ...ownerFixture.progression, level, earnedAttributePoints: 10, unspentAttributePoints: 0 },
    currentBuild: { ...ownerFixture.currentBuild, allocations: { strength: 2, agility: 2, vitality: 2, endurance: 2, precision: 2 } } };
  const world = { ...worldFixture, serverNowMs: NOW, slotIndex: SLOT - 1 };
  await routeLiveReads(context, { owner, ownerAccountId: user.id, world, rulesVersion: 'v4', serverNowMs: () => NOW });
  /** The commands under test (`plan-deep`, `create-dungeon-party`); the reads are counted apart. */
  const sent: Record<string, unknown>[] = [];
  let deepState = deep, deepReads = 0, raidState = raids, partyState = parties;
  let deepBooking: DeepRead['booking'] = null;
  let created: DungeonParty | null = null;
  const held: (() => void)[] = [];
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: HEADERS }).catch(() => {});
    switch (command.kind) {
      case 'read-hard-mode':
        return reply({ ok: true, value: { unlockedDepths: [15, 20], unlockedDungeons: ['siltgate-cistern'], dungeonBonusWeekStartMs: null } });
      case 'read-pve-roles':
        return reply({ ok: true, value: { revision: 0, level, roleId: null, effectiveSlotIndex: null, presets: {}, progress: ROLE_PROGRESS } });
      case 'read-deep': {
        deepReads++;
        if (deepState === 'failing') return reply({ ok: false, code: 'unavailable' }, 503);
        if (deepState === 'pending') await new Promise<void>(resolve => { held.push(resolve); });
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, attemptUsed: deepState === 'used', booking: deepBooking } });
      }
      case 'plan-deep':
        sent.push(command);
        deepBooking = { depth: Number(command.depth) as 15, slotIndex: SLOT, version: 1, status: 'planned',
          ...(command.difficulty === 'hard' ? { difficulty: 'hard' as const } : {}) };
        return reply({ ok: true, receiptId: randomUUID(), value: deepBooking });
      case 'read-raids': {
        if (raidState === 'failing') return reply({ ok: false, code: 'unavailable' }, 503);
        const state = raidState;
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, resetAtMs: WEEK + 7 * 86_400_000,
          raid: { startsUsed: state.startsUsed ?? 0, cleared: state.cleared ?? false }, aerie: { chestTaken: state.chestTaken ?? false },
          booking: state.booking ?? null, questStep: 0, activeActivityId: null, results: [] } });
      }
      case 'read-dungeon-parties': {
        const state = partyState;
        if (state === 'failing') return reply({ ok: false, code: 'unavailable' }, 503);
        return reply({ ok: true, value: { slotIndex: SLOT, party: created ?? state.party ?? null, departure: null, friends: [FRIEND],
          invites: state.invites ?? [] } });
      }
      case 'create-dungeon-party':
        sent.push(command);
        created = { id: randomUUID(), dungeonId: command.dungeonId as 'siltgate-cistern', slotIndex: SLOT, version: 1, dungeonMode: 'standard',
          members: [{ inviteId: randomUUID(), gladiatorId: owner.gladiatorId, name: owner.name, status: 'leader' }] };
        return reply({ ok: true, receiptId: randomUUID(), value: created });
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { sent, owner,
    deepReads: () => deepReads,
    setDeep(next: DeepState) { deepState = next; },
    /** Answers the Deep reads held so far (as `free` unless the state was changed since). */
    releaseDeep() { if (deepState === 'pending') deepState = 'free'; held.splice(0).forEach(release => release()); },
    /** The raids read from now on; `refreshRaids` makes the open Schedule read it again (its poll listens for the tab's return). */
    setRaids(next: RaidState) { raidState = next; },
    async refreshRaids() { await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); },
    /** The party read from now on; `refreshParties` makes the open Schedule read it again (its poll listens for the tab's return too). */
    setParties(next: PartyState) { partyState = next; },
    async refreshParties() { await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); } };
}

/** A party for the next afternoon at Siltgate Cistern: the owner leads, `name` has accepted. */
const siltgateParty = (name = 'Varro'): DungeonParty => ({ id: randomUUID(), dungeonId: 'siltgate-cistern', slotIndex: SLOT, version: 1,
  dungeonMode: 'standard', members: [{ inviteId: randomUUID(), gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name, status: 'leader' },
    { inviteId: randomUUID(), gladiatorId: FRIEND.gladiatorId, name, status: 'accepted' }] });

/** The Regular schedule's card of a part (`data-slot`). */
const slotCard = (menu: Locator, phase: 'morning' | 'afternoon' | 'evening') => menu.locator(`[data-slot="${phase}"]`);
/** The Book next afternoon row under the slots (its links, or the booking that holds the afternoon). */
const bookRow = (menu: Locator) => menu.locator('[data-book-next]');
const editAfternoonButton = (menu: Locator) => slotCard(menu, 'afternoon').getByRole('button', { name: 'Edit Afternoon activity', exact: true });
/** The open big card's heading. */
const cardName = (menu: Locator) => pickerRoot(menu).getByRole('heading', { level: 2 });
/** `RaidSchedule` (its section is named Raids) and its tab buttons. */
const raidBoard = (page: Page) => page.getByRole('region', { name: 'Raids', exact: true });
const raidTab = (page: Page, name: 'Raids' | 'Dungeon' | 'Save Prince Tavin') => raidBoard(page).getByRole('button', { name, exact: true }).first();
const deepBoard = (menu: Locator) => menu.getByRole('region', { name: 'The Deep', exact: true });

/** Opens the Schedule menu's picker on the Regular schedule's afternoon. */
async function editAfternoon(page: Page) {
  const menu = await openMenu(page, 'Schedule');
  await editAfternoonButton(menu).click();
  await expect(pickerRoot(menu)).toBeVisible();
  return menu;
}

/** Opens the afternoon picker on `name`'s big card. */
async function afternoonCard(page: Page, name: string) {
  const menu = await editAfternoon(page);
  await openCard(menu, name);
  return menu;
}

/** Shows the Schedule's Parties section. */
async function openParties(page: Page) {
  const menu = await openMenu(page, 'Schedule');
  await sectionTab(menu, 'Parties').click();
  await expect(sectionTab(menu, 'Parties')).toHaveAttribute('aria-selected', 'true');
  return menu;
}

/** Sends one Escape keydown to the focused element and says whether a handler called `preventDefault()`. */
const escapePrevented = (page: Page) => page.evaluate(() => {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return event.defaultPrevented;
});

test.describe('Schedule bookings and parties', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in schedules use development-only routed data.');
  test.beforeEach(async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
  });

  test('book_next_afternoon_row', async ({ context, page }) => {
    await player(context, page);
    const menu = await openMenu(page, 'Schedule');
    const row = bookRow(menu);
    await expect(row.getByText('Book next afternoon', { exact: true })).toBeVisible();
    const deep = row.getByRole('button', { name: 'The Deep', exact: true });
    await expect(deep).toBeEnabled();
    await expect(row.getByRole('button', { name: 'The Cinder Aerie · Level 30 needed', exact: true })).toBeVisible();
    await expect(row.getByRole('button', { name: 'Raids · Level 27 needed', exact: true })).toBeVisible();
    // A link opens the picker on its card, big, and leaving the picker comes back to the link.
    await deep.click();
    await expect(pickerRoot(menu)).toHaveAttribute('data-activity-picker', 'big');
    await expect(cardName(menu)).toHaveText('The Deep');
    await expect(menu.getByText('Schedule · Regular', { exact: true })).toBeVisible();
    await menu.getByRole('button', { name: 'Back to schedule', exact: true }).click();
    await expect(deep).toBeFocused();
    // A locked card stays browsable: its link opens it, with the level it needs.
    await row.getByRole('button', { name: 'Raids · Level 27 needed', exact: true }).click();
    await expect(cardName(menu)).toHaveText('Ironwake Redoubt');
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Level 27 needed. You’re level 22.');
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('book_next_afternoon_booked', async ({ context, page }) => {
    await player(context, page, { level: 30, raids: { booking: IRONWAKE_SOLO } });
    const menu = await openMenu(page, 'Schedule');
    // 2.0.6 Task 22: the booking is the locked afternoon card's green box (it was the row's "Booked · … View booking"); the row keeps
    // its links, which ask before they change the booking.
    const box = menu.getByTestId('afternoon-booked');
    await expect(box).toContainText('Ironwake Redoubt');
    await expect(box).toContainText('Next afternoon');
    await expect(bookRow(menu).getByText('Booked', { exact: false })).toHaveCount(0);
    const view = box.getByRole('button', { name: 'View booking', exact: true });
    await view.click();
    await expect(raidBoard(page).getByText('Raid planned', { exact: true })).toBeVisible();
    await expect(raidBoard(page).getByRole('button', { name: 'Cancel raid', exact: true })).toBeVisible();
    await raidBoard(page).getByRole('button', { name: 'Back to Raids', exact: true }).click();
    await raidBoard(page).getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    await expect(view).toBeFocused();
  });

  test('plan_the_deep_with_depth_and_hard', async ({ context, page }) => {
    const flow = await player(context, page);
    const menu = await afternoonCard(page, 'The Deep');
    await menu.getByRole('group', { name: 'Depth', exact: true }).getByRole('radio', { name: '20', exact: true }).check();
    await menu.getByRole('group', { name: 'Difficulty', exact: true }).getByRole('radio', { name: 'Hard', exact: true }).check();
    await pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    const deep = deepBoard(menu);
    await expect(deep.getByRole('button', { name: 'Depth 20', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(deep.getByRole('radio', { name: 'Hard', exact: true })).toBeChecked();
    await deep.getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    await expect(deep.getByRole('button', { name: 'Cancel delve', exact: true })).toBeVisible();
    expect(flow.sent).toEqual([{ kind: 'plan-deep', operationId: expect.any(String), depth: 20, difficulty: 'hard', slotIndex: SLOT }]);
  });

  test('deep_read_failing', async ({ context, page }) => {
    const flow = await player(context, page, { deep: 'failing' });
    const menu = await afternoonCard(page, 'The Deep');
    // The card still previews: its foes and rewards show, with the check's own line and Try again.
    await expect(pickerRoot(menu).getByText('Foes & boss', { exact: true })).toBeVisible();
    await expect(pickerRoot(menu).locator('[data-big-card="deep"] [class*="rewards"]')).toBeVisible();
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Couldn’t check your weekly attempt. Try again.');
    const reads = flow.deepReads();
    expect(reads).toBeGreaterThan(0);
    flow.setDeep('pending');
    await pickerBar(menu).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect.poll(() => flow.deepReads()).toBe(reads + 1);
    // While the read is pending, the card says its slot and offers Plan The Deep.
    await expect(pickerBar(menu).getByRole('status')).toHaveText(/^Afternoon · .+ · Regular schedule$/);
    await expect(pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true })).toBeEnabled();
    flow.releaseDeep();
    await expect(pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true })).toBeEnabled();
    expect(flow.deepReads()).toBe(reads + 1);
  });

  test('weekly_states', async ({ context, page }) => {
    const flow = await player(context, page, { deep: 'used' });
    let menu = await afternoonCard(page, 'The Deep');
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Attempt used. Next attempt Monday at 00:00 UTC.');
    await expect(pickerBar(menu).getByRole('button', { name: 'Attempt used', exact: true })).toBeDisabled();
    // Still browsable: the next card opens.
    await menu.getByRole('button', { name: 'Next activity', exact: true }).click();
    await expect(cardName(menu)).not.toHaveText('The Deep');
    await menu.getByRole('button', { name: 'Back to schedule', exact: true }).click();
    flow.setDeep('free');
    menu = await afternoonCard(page, 'The Deep');
    const depths = menu.getByRole('group', { name: 'Depth', exact: true });
    await expect(depths.getByRole('radio', { name: '20', exact: true })).toBeEnabled();
    for (const above of ['25', '30']) await expect(depths.getByRole('radio', { name: above, exact: true })).toBeDisabled();
    await expect(pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true })).toBeEnabled();
  });

  test('weekly_states_of_the_raids', async ({ context, page }) => {
    const flow = await player(context, page, { level: 30, raids: { cleared: true } });
    const menu = await afternoonCard(page, 'Ironwake Redoubt');
    const status = pickerBar(menu).getByRole('status');
    await expect(status).toHaveText('Cleared this week');
    // A warning never disables the card's button.
    await expect(pickerBar(menu).getByRole('button', { name: 'Choose solo', exact: true })).toBeEnabled();
    flow.setRaids({ startsUsed: 2 });
    await flow.refreshRaids();
    await expect(status).toHaveText('No attempts left this week');
    flow.setRaids({ chestTaken: true });
    await flow.refreshRaids();
    await expect(status).toHaveText(/^Afternoon · .+ · Regular schedule$/);
    await openCard(menu, 'The Cinder Aerie');
    await expect(status).toHaveText('Chest already opened');
    await expect(pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true })).toBeEnabled();
  });

  test('booking_routes', async ({ context, page }) => {
    const flow = await player(context, page, { level: 30 });
    // The Aerie's Choose party: its own page, on the Dungeon tab.
    let menu = await afternoonCard(page, 'The Cinder Aerie');
    await pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true }).click();
    await expect(raidTab(page, 'Dungeon')).toHaveAttribute('aria-pressed', 'true');
    await expect(raidBoard(page).getByRole('heading', { name: 'The Cinder Aerie', exact: true })).toBeVisible();
    await raidBoard(page).getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    await expect(editAfternoonButton(menu)).toBeFocused();
    // Save Prince Tavin (the quest is open): the quest tab.
    menu = await afternoonCard(page, 'The Cinder Aerie');
    await pickerBar(menu).getByRole('button', { name: 'Save Prince Tavin', exact: true }).click();
    await expect(raidTab(page, 'Save Prince Tavin')).toHaveAttribute('aria-pressed', 'true');
    await raidBoard(page).getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    // Ironwake's Choose solo: the solo panel.
    menu = await afternoonCard(page, 'Ironwake Redoubt');
    await pickerBar(menu).getByRole('button', { name: 'Choose solo', exact: true }).click();
    await expect(raidTab(page, 'Raids')).toHaveAttribute('aria-pressed', 'true');
    await expect(raidBoard(page).getByRole('button', { name: 'Plan solo raid', exact: true })).toBeVisible();
    await raidBoard(page).getByRole('button', { name: 'Back to Raids', exact: true }).click();
    await raidBoard(page).getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    // Its Choose party: the raid's list, with its party button.
    menu = await afternoonCard(page, 'Ironwake Redoubt');
    await pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true }).click();
    await expect(raidTab(page, 'Raids')).toHaveAttribute('aria-pressed', 'true');
    await expect(raidBoard(page).getByRole('button', { name: 'Choose party', exact: true })).toBeVisible();
    await expect(raidBoard(page).getByRole('button', { name: 'Plan solo raid', exact: true })).toHaveCount(0);
    await raidBoard(page).getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    // A dungeon for the next afternoon: an outlined Choose party opens the party picker for the card's dungeon and the next afternoon.
    menu = await afternoonCard(page, 'Siltgate Cistern');
    const choose = pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true });
    await expect(choose).toHaveClass(/outline-button/);
    await choose.click();
    const party = page.getByRole('dialog', { name: 'Choose party', exact: true });
    await expect(party).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(party).toHaveCount(0);
    await expect(choose).toBeFocused();
    await choose.click();
    await party.getByRole('button', { name: 'Invite Varro', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Dungeon party', exact: true })).toBeVisible();
    expect(flow.sent).toEqual([expect.objectContaining({ kind: 'create-dungeon-party', dungeonId: 'siltgate-cistern', slotIndex: SLOT,
      targetGladiatorId: FRIEND.gladiatorId })]);
  });

  test('choose_party_needs_the_party_read', async ({ context, page }) => {
    // Without the party read there is no party picker to open: the dungeon's Choose party and the Parties tab are left out, never dead.
    await player(context, page, { parties: 'failing' });
    const menu = await afternoonCard(page, 'Siltgate Cistern');
    await expect(pickerBar(menu).getByRole('button', { name: 'Use activity', exact: true })).toBeVisible();
    await expect(pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true })).toHaveCount(0);
    await menu.getByRole('button', { name: 'Back to schedule', exact: true }).click();
    await expect(sectionTab(menu, 'Requirements')).toBeVisible();
    await expect(sectionTab(menu, 'Parties')).toHaveCount(0);
  });

  test('view_booking', async ({ context, page }) => {
    // A booked afternoon is locked (2.0.6 Task 22), so the picker is open already when the booking arrives.
    const flow = await player(context, page, { level: 30 });
    const menu = await editAfternoon(page);
    await showAllTiles(menu);
    flow.setRaids({ booking: IRONWAKE_SOLO });
    await flow.refreshRaids();
    await expect(await pageToTile(menu, 'Ironwake Redoubt')).toContainText('✓ Booked');
    await (await pageToTile(menu, 'Ironwake Redoubt')).click();
    await expect(pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true })).toHaveCount(0);
    await pickerBar(menu).getByRole('button', { name: 'View booking', exact: true }).click();
    await expect(raidBoard(page).getByText('Raid planned', { exact: true })).toBeVisible();
    await expect(raidBoard(page).getByRole('button', { name: 'Cancel raid', exact: true })).toBeVisible();
  });

  test('booking_made_elsewhere', async ({ context, page }) => {
    const flow = await player(context, page, { level: 30 });
    const menu = await editAfternoon(page);
    await showAllTiles(menu);
    await expect(await pageToTile(menu, 'Ironwake Redoubt')).not.toContainText('✓ Booked');
    flow.setRaids({ booking: IRONWAKE_SOLO });
    await flow.refreshRaids();
    await expect(await pageToTile(menu, 'Ironwake Redoubt')).toContainText('✓ Booked');
    await (await pageToTile(menu, 'The Cinder Aerie')).click();
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Already booked · Ironwake Redoubt');
    await openCard(menu, 'The Deep');
    await expect(pickerBar(menu).getByRole('status')).toHaveText('Already booked · Ironwake Redoubt');
  });

  test('booking_made_elsewhere_keeps_the_focus', async ({ context, page }) => {
    // The raids refresh removes Ironwake's Choose party while it has the focus: the focus goes to the card's own button.
    const flow = await player(context, page, { level: 30 });
    const menu = await afternoonCard(page, 'Ironwake Redoubt');
    const party = pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true });
    await party.focus();
    flow.setRaids({ booking: IRONWAKE_SOLO });
    await flow.refreshRaids();
    await expect(party).toHaveCount(0);
    await expect(pickerBar(menu).getByRole('button', { name: 'View booking', exact: true })).toBeFocused();
  });

  test('escape_in_deep_and_raid_views', async ({ context, page }) => {
    await player(context, page, { level: 30 });
    let menu = await afternoonCard(page, 'The Deep');
    await pickerBar(menu).getByRole('button', { name: 'Plan The Deep', exact: true }).click();
    await expect(deepBoard(menu).getByRole('button', { name: 'Back', exact: true })).toBeFocused();
    expect(await escapePrevented(page)).toBe(true);
    await expect(deepBoard(menu)).toHaveCount(0);
    await expect(menuDialog(page, 'Schedule')).toBeVisible();
    await expect(editAfternoonButton(menu)).toBeFocused();
    // RaidSchedule: Escape on the solo panel goes back to its list, then to the schedule.
    menu = await afternoonCard(page, 'Ironwake Redoubt');
    await pickerBar(menu).getByRole('button', { name: 'Choose solo', exact: true }).click();
    await expect(raidBoard(page).getByRole('button', { name: 'Plan solo raid', exact: true })).toBeVisible();
    await raidBoard(page).getByRole('heading', { name: 'Ironwake Redoubt', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(raidBoard(page).getByRole('button', { name: 'Plan solo raid', exact: true })).toHaveCount(0);
    await expect(raidBoard(page).getByRole('button', { name: 'Choose solo', exact: true })).toBeVisible();
    await raidBoard(page).getByRole('heading', { name: 'Ironwake Redoubt', exact: true }).focus();
    await page.keyboard.press('Escape');
    await expect(raidBoard(page)).toHaveCount(0);
    await expect(menuDialog(page, 'Schedule')).toBeVisible();
    await expect(editAfternoonButton(menu)).toBeFocused();
  });

  test('raids_read_null', async ({ context, page }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await player(context, page, { level: 30, raids: 'failing' });
    const menu = await afternoonCard(page, 'Ironwake Redoubt');
    await expect(pickerRoot(menu).getByText('Solo foes & boss', { exact: true })).toBeVisible();
    await expect(pickerBar(menu).getByRole('status')).toHaveText(/^Afternoon · .+ · Regular schedule$/);
    await pickerBar(menu).getByRole('button', { name: 'Choose solo', exact: true }).click();
    // RaidSchedule says its own state: its read failed, Try again.
    await expect(raidBoard(page).getByRole('button', { name: 'Try again', exact: true })).toBeVisible();
    await raidBoard(page).getByRole('button', { name: 'Back to Raids', exact: true }).click();
    await raidBoard(page).getByRole('button', { name: 'Back to Schedule', exact: true }).click();
    await afternoonCard(page, 'The Cinder Aerie');
    await expect(pickerBar(menu).getByRole('button', { name: 'Choose party', exact: true })).toBeEnabled();
    expect(errors).toEqual([]);
  });

  test('parties_tab_with_a_party', async ({ context, page }) => {
    const party: DungeonParty = { id: randomUUID(), dungeonId: 'siltgate-cistern', slotIndex: SLOT, version: 1, dungeonMode: 'standard',
      members: [{ inviteId: randomUUID(), gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name, status: 'leader' },
        { inviteId: randomUUID(), gladiatorId: FRIEND.gladiatorId, name: 'Varro', status: 'accepted' }] };
    await player(context, page, { afternoon: SILTGATE, parties: { party } });
    const menu = await openParties(page);
    const parties = menu.locator('[data-parties-section]');
    await expect(parties.getByText(/^Next afternoon · .+/)).toBeVisible();
    await expect(parties.getByRole('heading', { name: 'Siltgate Cistern', exact: true })).toBeVisible();
    await expect(parties).toContainText('Varro · Accepted');
    await expect(parties.getByRole('heading', { name: 'Choose party', exact: true })).toHaveCount(0);
    const view = parties.getByRole('button', { name: 'View party', exact: true });
    await view.click();
    await expect(page.getByRole('dialog', { name: 'Dungeon party', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(view).toBeFocused();
  });

  test('parties_tab', async ({ context, page }) => {
    const invite: DungeonPartyInvite = { id: randomUUID(), partyId: randomUUID(), slotIndex: SLOT, version: 1, dungeonId: 'siltgate-cistern',
      inviterName: 'Junia', createdAtMs: NOW - 60_000 };
    await player(context, page, { afternoon: SILTGATE, parties: { invites: [invite] } });
    let menu = await openParties(page);
    let parties = menu.locator('[data-parties-section]');
    await expect(parties.getByText(/^Next afternoon · .+/).first()).toBeVisible();
    await expect(parties.getByRole('heading', { name: 'Choose party', exact: true })).toBeVisible();
    await expect(parties.getByText(CHOOSE_PARTY_LINE, { exact: true })).toBeVisible();
    // The afternoon's dungeon: its party picker, and back to the button.
    const choose = parties.getByRole('button', { name: 'Choose party · Siltgate Cistern', exact: true });
    await choose.click();
    await expect(page.getByRole('dialog', { name: 'Choose party', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(choose).toBeFocused();
    // The open invite: its card.
    await expect(parties.getByText('Junia invited you to Siltgate Cistern.', { exact: true })).toBeVisible();
    await parties.getByRole('button', { name: 'Dungeon invite', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Dungeon invite', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    // Change role: the role picker.
    await parties.getByRole('button', { name: 'Change role', exact: true }).click();
    const roles = page.getByRole('dialog', { name: 'Choose a role', exact: true });
    await expect(roles).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(roles).toHaveCount(0);
    // Browse activities: the Regular schedule's afternoon picker.
    menu = await openParties(page);
    parties = menu.locator('[data-parties-section]');
    await parties.getByRole('button', { name: 'Browse activities', exact: true }).click();
    await expect(pickerRoot(menu)).toBeVisible();
    await expect(menu.getByText('Schedule · Regular', { exact: true })).toBeVisible();
    await expect(menu.getByRole('group', { name: 'Time of day', exact: true }).getByRole('button', { name: 'Afternoon', exact: true }))
      .toHaveAttribute('aria-pressed', 'true');
    await menu.getByRole('button', { name: 'Back to schedule', exact: true }).click();
    // Find a friend: Friends.
    menu = await openParties(page);
    await menu.locator('[data-parties-section]').getByRole('button', { name: 'Find a friend', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Friends', exact: true })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // ---- Task 6 fix round 1 --------------------------------------------------------------------------------------------------------

  test('book_next_row_refresh_keeps_the_focus', async ({ context, page }) => {
    // A raids refresh that brings a booking (made in another tab) locks the card while a link has the focus: the focus stays on the link.
    const flow = await player(context, page, { level: 30 });
    const menu = await openMenu(page, 'Schedule');
    const deep = bookRow(menu).getByRole('button', { name: 'The Deep', exact: true });
    await deep.focus();
    flow.setRaids({ booking: IRONWAKE_SOLO });
    await flow.refreshRaids();
    // 2.0.6 Task 22: the booking locks the card and the links stay (they ask first); the focus stays on the link, not lost to the page.
    await expect(menu.getByTestId('afternoon-booked')).toBeVisible();
    await expect(deep).toBeFocused();
  });

  test('book_next_row_refresh_keeps_the_focus_in_day_plans', async ({ context, page }) => {
    // A calendar refresh that says the next afternoon has started removes the Day plans row while its link has the focus: the focus
    // goes to the day's own button.
    await quietArrivals(context);
    const fixture = await rotationsFixture(context, { level: 25, afternoon: SILTGATE });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Day plans').click();
    const deep = bookRow(menu).getByRole('button', { name: 'The Deep', exact: true });
    await deep.focus();
    fixture.setRunning(MORNING + 1);
    // A new owner read (a new schedule version) makes the panel read the calendar again (`useRotations`).
    fixture.live.setOwner({ ...fixture.owner, scheduleVersion: fixture.owner.scheduleVersion + 1 });
    fixture.live.setWorld({ ...fixture.world, revision: randomUUID() });
    await expect.poll(async () => {
      await page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
      return bookRow(menu).count();
    }, { timeout: 20_000, intervals: [500, 1_000, 2_200] }).toBe(0);
    await expect(menu.getByRole('button', { name: 'Today', exact: true })).toBeFocused();
  });

  test('parties_refresh_keeps_the_focus', async ({ context, page }) => {
    // A party read that brings a party replaces Choose party while it has the focus: the focus goes to View party.
    const flow = await player(context, page, { afternoon: SILTGATE });
    const menu = await openParties(page);
    const parties = menu.locator('[data-parties-section]');
    const choose = parties.getByRole('button', { name: 'Choose party · Siltgate Cistern', exact: true });
    await choose.focus();
    flow.setParties({ party: siltgateParty() });
    await flow.refreshParties();
    await expect(choose).toHaveCount(0);
    await expect(parties.getByRole('button', { name: 'View party', exact: true })).toBeFocused();
  });

  test('invite_rows_show_their_own_time', async ({ context, page }) => {
    // An invite for a later afternoon says its own modes and time (the mockup's "Party challenge · 4:20 AM"), not the read's next afternoon.
    const later = SLOT + 3;
    const invite: DungeonPartyInvite = { id: randomUUID(), partyId: randomUUID(), slotIndex: later, version: 1, dungeonId: 'siltgate-cistern',
      dungeonMode: 'challenge', inviterName: 'Junia', createdAtMs: NOW - 60_000 };
    await player(context, page, { afternoon: SILTGATE, parties: { invites: [invite] } });
    const menu = await openParties(page);
    const row = menu.locator('[data-parties-section] .schedule-party-invite').filter({ hasText: 'Junia invited you to Siltgate Cistern.' });
    await expect(row.locator('small')).toHaveText(`Party challenge · ${await slotTime(page, later * SLOT_MS, NOW)}`);
    await expect(row.locator('small')).not.toHaveText(`Party challenge · ${await slotTime(page, SLOT * SLOT_MS, NOW)}`);
  });

  test('solo_panel_says_why_it_is_closed', async ({ context, page }) => {
    // Choose solo on an Ironwake card with no attempts left (a warning: the card's button stays enabled) opens the solo panel, whose
    // disabled Plan solo raid says why.
    await player(context, page, { level: 30, raids: { startsUsed: 2 } });
    const menu = await afternoonCard(page, 'Ironwake Redoubt');
    await pickerBar(menu).getByRole('button', { name: 'Choose solo', exact: true }).click();
    const plan = raidBoard(page).getByRole('button', { name: 'Plan solo raid', exact: true });
    await expect(plan).toBeDisabled();
    await expect(raidBoard(page).getByText('No attempts left this week', { exact: true })).toBeVisible();
    await expect(plan).toHaveAccessibleDescription(/^No attempts left this week/);
  });

  test('long_names_in_party_rows', async ({ context, page }, info) => {
    test.skip(info.project.name !== 'mobile', 'A phone-width layout check.');
    const name = 'Varro of the Black Mountains';
    const party: DungeonParty = { id: randomUUID(), dungeonId: 'siltgate-cistern', slotIndex: SLOT, version: 1, dungeonMode: 'standard',
      members: [{ inviteId: randomUUID(), gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name, status: 'leader' },
        { inviteId: randomUUID(), gladiatorId: FRIEND.gladiatorId, name, status: 'pending' }] };
    const invite: DungeonPartyInvite = { id: randomUUID(), partyId: randomUUID(), slotIndex: SLOT, version: 1, dungeonId: 'siltgate-cistern',
      inviterName: name, createdAtMs: NOW - 60_000 };
    await player(context, page, { afternoon: SILTGATE, parties: { party, invites: [invite] } });
    const fits = (scope: Locator) => scope.evaluateAll(elements => elements.length > 0
      && elements.every(element => [element, ...element.querySelectorAll('*')].every(node => node.scrollWidth <= node.clientWidth || node.clientWidth === 0)));
    let menu = await openMenu(page, 'Schedule');
    const rows = slotCard(menu, 'afternoon').locator('[class*="entry"]');
    await expect(rows.filter({ hasText: name })).toBeVisible();
    expect(await fits(rows)).toBe(true);
    menu = await openParties(page);
    const parties = menu.locator('[data-parties-section]');
    await expect(parties.getByText(name, { exact: true }).first()).toBeVisible();
    // The name may wrap; it never widens its row or the section.
    expect(await fits(parties)).toBe(true);
    expect(await noHorizontalScroll(page)).toBe(true);
  });
});
