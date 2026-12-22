import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import type { ActivityChoice } from '@contracts/commands';
import type { DungeonParty } from '@contracts/parties';
import type { RaidBooking } from '@contracts/raids';
import type { DeepRead, OwnerState } from '@contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { routeLiveReads, seedSession, SLOT_MS } from './live-routes';
import { rotationsFixture } from './rotations-fixture';
import { pickerRoot } from './schedule-helpers';
import { sectionTab } from './section-helpers';
import { expectOwnerShown, menuDialog, openMenu, quietArrivals } from './shell-helpers';
import { slotTime } from './slot-time';

// 2.0.6 Task 22 (spec goal 18): the booked afternoon is locked, and changing it asks first. A booking (a dungeon or raid party, a solo raid,
// The Deep) replaces the Regular schedule's afternoon for one trip; the card says so and the usual plan sits under it in gray. Live
// transport: the owner, the reads and the exit commands are routed here, as in `party-bar.spec.ts`.
const SLOT = 373_249; // the next afternoon (373_248 is a morning, the slot running)
const NOW = SLOT * SLOT_MS - 40 * 60_000;
const WEEK = Date.UTC(2026, 9, 5);
const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const VARRO = { gladiatorId: randomUUID(), name: 'Varro', level: 30 };
const CASSIA = { gladiatorId: randomUUID(), name: 'Cassia', level: 30 };
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const shots = process.env.TASK_SHOTS;

type DeepState = { booking: DeepRead['booking'] } | 'failing';
type State = { party?: DungeonParty | null; raid?: RaidBooking | null; deep?: DeepState; afternoon?: ActivityChoice };
const me = { inviteId: randomUUID(), gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name };
const seat = (friend: typeof VARRO, status: 'leader' | 'pending' | 'accepted') => ({ inviteId: `i-${friend.gladiatorId}`, gladiatorId: friend.gladiatorId, name: friend.name, status });
/** Varro leads a Cinder Aerie party; the owner has accepted. */
const joined = (): DungeonParty => ({ id: 'party-joined', dungeonId: 'cinder-aerie', slotIndex: SLOT, version: 4, dungeonMode: 'standard',
  members: [seat(VARRO, 'leader'), { ...me, status: 'accepted' }] });
/** The owner leads a Cinder Aerie party: Varro has joined, Cassia is invited. */
const led = (): DungeonParty => ({ id: 'party-led', dungeonId: 'cinder-aerie', slotIndex: SLOT, version: 2, dungeonMode: 'standard',
  members: [{ ...me, status: 'leader' }, seat(VARRO, 'accepted'), seat(CASSIA, 'pending')] });
const aerie = (version = 1): RaidBooking => ({ content: 'cinder-aerie', mode: 'standard', slotIndex: SLOT, version });
const ironwake: RaidBooking = { content: 'ironwake-redoubt', mode: 'solo', slotIndex: SLOT, version: 3 };
const deepBooking = (): NonNullable<DeepRead['booking']> => ({ depth: 20, slotIndex: SLOT, version: 5, status: 'planned' });

/** A signed-in owner on the Regular schedule while the morning runs, with the party, raid and Deep reads and their exit commands routed. */
async function player(context: BrowserContext, page: Page, initial: State = {}) {
  const user = await seedSession(context);
  await quietArrivals(context);
  const owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: SLOT - 1,
    schedule: initial.afternoon ? { ...ownerFixture.schedule, afternoon: initial.afternoon } : ownerFixture.schedule,
    progression: { ...ownerFixture.progression, level: 30, earnedAttributePoints: 10, unspentAttributePoints: 0 } };
  const world = { ...worldFixture, serverNowMs: NOW, slotIndex: SLOT - 1 };
  await routeLiveReads(context, { owner, ownerAccountId: user.id, world, rulesVersion: 'v4', serverNowMs: () => NOW });
  const state = { party: initial.party ?? null, raid: initial.raid ?? null, deep: initial.deep ?? { booking: null } as DeepState };
  const sent: Record<string, unknown>[] = [];
  /** The next exit command is answered with this refusal (status, code), unapplied. */
  let refuse: { status: number; code: string } | null = null;
  const reads = { deep: 0, parties: 0, raids: 0 };
  /** A held Deep read waits for `release`; a failing one answers 503. */
  let deepGate: Promise<void> | null = null, failDeep = false;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: HEADERS }).catch(() => {});
    const exit = () => {
      sent.push(command);
      if (refuse) { const { status, code } = refuse; refuse = null; return reply({ ok: false, code }, status); }
      return null;
    };
    switch (command.kind) {
      case 'read-hard-mode':
        return reply({ ok: true, value: { unlockedDepths: [15, 20], unlockedDungeons: ['siltgate-cistern'], dungeonBonusWeekStartMs: null } });
      case 'see-notifications': return reply({ ok: true, value: { seenMs: Number(command.upToMs) } });
      case 'read-pve-roles':
        return reply({ ok: true, value: { revision: 0, level: 30, roleId: null, effectiveSlotIndex: null, presets: {},
          progress: { tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 } } } });
      case 'read-deep':
        reads.deep++;
        if (deepGate) await deepGate;
        if (state.deep === 'failing' || failDeep) return reply({ ok: false, code: 'unavailable' }, 503);
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, attemptUsed: false, booking: state.deep.booking } });
      case 'read-raids':
        reads.raids++;
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: WEEK, resetAtMs: WEEK + 7 * 86_400_000, raid: { startsUsed: 0, cleared: false },
          aerie: { chestTaken: false }, booking: state.raid, questStep: 0, activeActivityId: null, results: [] } });
      case 'read-dungeon-parties':
        reads.parties++;
        return reply({ ok: true, value: { slotIndex: SLOT, party: state.party, departure: null, friends: [VARRO, CASSIA], invites: [] } });
      case 'leave-dungeon-party': case 'cancel-dungeon-party': {
        const refused = exit();
        if (refused) return refused;
        state.party = null; state.raid = null;
        return reply({ ok: true, receiptId: randomUUID(), value: { id: String(command.partyId), status: 'cancelled' } });
      }
      case 'cancel-raid': {
        const refused = exit();
        if (refused) return refused;
        state.raid = null;
        return reply({ ok: true, receiptId: randomUUID(), value: null });
      }
      case 'cancel-deep': {
        const refused = exit();
        if (refused) return refused;
        state.deep = { booking: null };
        return reply({ ok: true, receiptId: randomUUID(), value: { depth: 20, slotIndex: SLOT, version: 6, status: 'cancelled' } });
      }
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { owner, sent, reads, refuseNext(status: number, code: string) { refuse = { status, code }; },
    /** From now on every Deep read waits; the returned function lets them go. */
    holdDeep() { let release = () => {}; deepGate = new Promise<void>(resolve => { release = resolve; }); return () => { deepGate = null; release(); }; },
    failDeepReads(on: boolean) { failDeep = on; },
    setParty(party: DungeonParty | null) { state.party = party; } };
}

const afternoonCard = (menu: Locator) => menu.locator('[data-slot="afternoon"]');
const eveningCard = (menu: Locator) => menu.locator('[data-slot="evening"]');
const asking = (page: Page) => page.getByRole('alertdialog');
const change = (card: Locator, part = 'afternoon') => card.getByRole('button', { name: `Change your usual ${part}, locked by your booking`, exact: true });
const edit = (menu: Locator, part: 'Afternoon' | 'Evening') => menu.getByRole('button', { name: `Edit ${part} activity`, exact: true });
const shot = async (page: Page, name: string, project: string) => {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${shots}/booked-${name}-${project}.png` });
};

test.describe('The booked afternoon', () => {
  test.skip(production, 'The booked afternoon uses the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 640 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    await quietArrivals(context);
  });

  test('a booked dungeon party locks the afternoon and names the usual plan', async ({ page, context }, info) => {
    await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await expect(card.getByText('Booked', { exact: true })).toBeVisible();
    const box = card.getByTestId('afternoon-booked');
    await expect(box).toContainText(/^Next afternoon · .+The Cinder AerieWith Varro’s party\. You enter automatically when it starts\.View partyLeave party$/);
    await expect(box.getByRole('button', { name: 'View party', exact: true })).toBeVisible();
    await expect(box.getByRole('button', { name: 'Leave party', exact: true })).toBeVisible();
    const usual = card.getByTestId('usual-afternoon');
    await expect(usual).toContainText('Your usual afternoon');
    await expect(usual).toContainText('Expedition: Woodland Path');
    await expect(usual).toContainText('Back after this trip.');
    await expect(change(card)).toBeVisible();
    // Nothing on the card still looks editable.
    await expect(edit(menu, 'Afternoon')).toHaveCount(0);
    await expect(card.getByRole('button', { name: /Choose party|Change role|Dungeon party/ })).toHaveCount(0);
    await expect(card.getByText('Your role')).toHaveCount(0);
    await expect(card.getByText('Estimated next start')).toHaveCount(0);
    await expect(card.getByText(/replaces .* once/)).toHaveCount(0);
    // The evening is not locked by an Aerie party.
    await expect(eveningCard(menu)).not.toHaveAttribute('data-locked-slot', '');
    await expect(edit(menu, 'Evening')).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'member', info.project.name);
  });

  test('Change asks, Keep changes nothing', async ({ page, context }, info) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await change(card).click();
    const question = asking(page);
    await expect(question).toBeVisible();
    await expect(question.getByRole('heading', { name: 'Leave Varro’s party?' })).toBeVisible();
    const time = await slotTime(page, SLOT * SLOT_MS, NOW);
    await expect(question).toContainText(`You’re booked for The Cinder Aerie this afternoon (${time}).`);
    await expect(question.locator('strong')).toHaveText('The Cinder Aerie');
    await expect(question).toContainText('To plan something else, you leave the party first. Varro keeps the booking and can invite someone else.');
    await expect(question.getByRole('button', { name: 'Keep my booking', exact: true })).toBeFocused();
    await expect(question.getByRole('button', { name: 'Leave and change', exact: true })).toBeVisible();
    await shot(page, 'question', info.project.name);
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(change(card)).toBeFocused();
    await expect(card).toHaveAttribute('data-locked-slot', '');
    expect(fixture.sent).toEqual([]);
    // A press outside the question keeps it too.
    await change(card).click();
    await expect(asking(page)).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(asking(page)).toHaveCount(0);
    await expect(change(card)).toBeFocused();
    expect(fixture.sent).toEqual([]);
  });

  test('Leave and change frees the afternoon and opens the picker', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await change(card).click();
    await asking(page).getByRole('button', { name: 'Leave and change', exact: true }).click();
    await expect(pickerRoot(menu)).toBeVisible();
    await expect(asking(page)).toHaveCount(0);
    expect(fixture.sent).toEqual([{ kind: 'leave-dungeon-party', operationId: expect.any(String), partyId: 'party-joined', expectedVersion: 4 }]);
    // Back from the picker: the afternoon is the usual one again, editable, with no lock.
    await menu.getByRole('button', { name: /^Back to schedule/i }).first().click();
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
    await expect(edit(menu, 'Afternoon')).toBeVisible();
    await expect(afternoonCard(menu).getByTestId('afternoon-booked')).toHaveCount(0);
  });

  test('Leave party gives the afternoon back, says so and puts the focus on Edit', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'Leave party', exact: true }).click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Leave Varro’s party?' })).toBeVisible();
    await expect(question).toContainText('Varro keeps the booking and can invite someone else. Your usual afternoon comes back.');
    await question.getByRole('button', { name: 'Leave party', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(menu.getByTestId('left-note')).toHaveText('You left the party. Your usual afternoon is back.');
    await expect(edit(menu, 'Afternoon')).toBeFocused();
    await expect(pickerRoot(menu)).toHaveCount(0);
    expect(fixture.sent).toHaveLength(1);
  });

  test('the leader’s cancel names who is in it', async ({ page, context }, info) => {
    const fixture = await player(context, page, { party: led(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await expect(card.getByTestId('afternoon-booked')).toContainText('Your party: Varro joined, Cassia invited. You enter automatically when it starts.');
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'leader', info.project.name);
    await card.getByRole('button', { name: 'Cancel party', exact: true }).click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel the party?' })).toBeVisible();
    await expect(question).toContainText('This ends the trip for everyone in it: Varro and Cassia.');
    await expect(question.getByRole('button', { name: 'Cancel party', exact: true })).toBeVisible();
    await question.getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(question).toHaveCount(0);
    expect(fixture.sent).toEqual([{ kind: 'cancel-dungeon-party', operationId: expect.any(String), partyId: 'party-led', expectedVersion: 2 }]);
    await expect(menu.getByTestId('left-note')).toHaveText('You cancelled the party. Your usual afternoon is back.');
    await expect(edit(menu, 'Afternoon')).toBeFocused();
  });

  test('Ironwake locks the evening too', async ({ page, context }, info) => {
    const fixture = await player(context, page, { raid: ironwake });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await expect(card.getByTestId('afternoon-booked')).toContainText('Ironwake Redoubt');
    await expect(card.getByTestId('afternoon-booked')).toContainText('On your own. You enter automatically when it starts.');
    await expect(card.getByRole('button', { name: 'View booking', exact: true })).toBeVisible();
    await expect(card.getByRole('button', { name: 'Cancel raid', exact: true })).toBeVisible();
    const evening = eveningCard(menu);
    await expect(evening).toHaveAttribute('data-locked-slot', '');
    await expect(evening.getByText('Booked', { exact: true })).toBeVisible();
    await expect(evening.getByTestId('evening-booked')).toContainText('Ironwake Redoubt, second half');
    await expect(evening.getByTestId('evening-booked')).toContainText('Takes your afternoon and evening. Uses stamina once.');
    await expect(evening.getByTestId('usual-evening')).toContainText('Your usual evening');
    await expect(evening.getByTestId('usual-evening')).toContainText('Back after this trip.');
    await expect(edit(menu, 'Evening')).toHaveCount(0);
    await evening.scrollIntoViewIfNeeded();
    await shot(page, 'ironwake', info.project.name);
    await change(evening, 'evening').click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel this raid?' })).toBeVisible();
    await expect(question).toContainText('this afternoon and evening');
    await expect(question).toContainText('Your usual afternoon and evening come back.');
    await question.getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(change(evening, 'evening')).toBeFocused();
    expect(fixture.sent).toEqual([]);
    // Cancel and change sends cancel-raid with the booking's version and opens the picker on the evening.
    await change(evening, 'evening').click();
    await asking(page).getByRole('button', { name: 'Cancel and change', exact: true }).click();
    await expect(pickerRoot(menu)).toBeVisible();
    expect(fixture.sent).toEqual([{ kind: 'cancel-raid', operationId: expect.any(String), slotIndex: SLOT, expectedVersion: 3 }]);
  });

  test('The Deep locks the afternoon', async ({ page, context }, info) => {
    const fixture = await player(context, page, { deep: { booking: deepBooking() } });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await expect(card.getByTestId('afternoon-booked')).toContainText('The Deep');
    await expect(card.getByTestId('afternoon-booked')).toContainText('Depth 20. You enter automatically when it starts.');
    await expect(card.getByRole('button', { name: 'View booking', exact: true })).toBeVisible();
    await expect(edit(menu, 'Afternoon')).toHaveCount(0);
    await card.scrollIntoViewIfNeeded();
    await shot(page, 'deep', info.project.name);
    await card.getByRole('button', { name: 'Cancel delve', exact: true }).click();
    const question = asking(page);
    await expect(question.getByRole('heading', { name: 'Cancel this delve?' })).toBeVisible();
    await expect(question).toContainText('Your usual afternoon comes back.');
    await question.getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect(question).toHaveCount(0);
    expect(fixture.sent).toEqual([{ kind: 'cancel-deep', operationId: expect.any(String), slotIndex: SLOT, expectedVersion: 5 }]);
    await expect(menu.getByTestId('left-note')).toHaveText('Delve cancelled. Your usual afternoon is back.');
    await expect(edit(menu, 'Afternoon')).toBeFocused();
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
  });

  test('a refused leave stays in the question', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await change(afternoonCard(menu)).click();
    fixture.refuseNext(409, 'conflict');
    const question = asking(page);
    await question.getByRole('button', { name: 'Leave and change', exact: true }).click();
    await expect(question).toContainText('This party changed. Review it and try again.');
    // The trip changed: only Close is left, and nothing opened.
    await expect(question.getByRole('button', { name: 'Leave and change', exact: true })).toHaveCount(0);
    await expect(question.getByRole('button', { name: 'Keep my booking', exact: true })).toHaveCount(0);
    await expect(question.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await expect(pickerRoot(menu)).toHaveCount(0);
    expect(fixture.sent).toHaveLength(1);
    await question.getByRole('button', { name: 'Close', exact: true }).click();
    await expect(question).toHaveCount(0);
    await expect(afternoonCard(menu)).toHaveAttribute('data-locked-slot', '');
  });

  test('a retry after an unknown outcome sends the same operation id', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    await change(afternoonCard(menu)).click();
    fixture.refuseNext(503, 'unavailable');
    const question = asking(page);
    await question.getByRole('button', { name: 'Leave and change', exact: true }).click();
    await expect(question.getByRole('alert')).toBeVisible();
    await expect(question.getByRole('button', { name: 'Leave and change', exact: true })).toBeVisible();
    await question.getByRole('button', { name: 'Leave and change', exact: true }).click();
    await expect(pickerRoot(menu)).toBeVisible();
    expect(fixture.sent).toHaveLength(2);
    expect(fixture.sent[1].operationId).toBe(fixture.sent[0].operationId);
  });

  test('a failed Deep read locks nothing', async ({ page, context }) => {
    const fixture = await player(context, page, { deep: 'failing' });
    const menu = await openMenu(page, 'Schedule');
    await expect.poll(() => fixture.reads.deep).toBeGreaterThan(0);
    await expect(edit(menu, 'Afternoon')).toBeVisible();
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
    await expect(afternoonCard(menu).getByTestId('afternoon-booked')).toHaveCount(0);
  });

  test('Escape keeps the booking and gives the focus back', async ({ page, context }) => {
    const fixture = await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await card.getByRole('button', { name: 'Leave party', exact: true }).click();
    await expect(asking(page)).toBeVisible();
    await page.keyboard.press('Escape');
    // The question closes alone: the Schedule stays open and the button that asked has the focus.
    await expect(asking(page)).toHaveCount(0);
    await expect(menuDialog(page, 'Schedule')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Leave party', exact: true })).toBeFocused();
    expect(fixture.sent).toEqual([]);
    await change(card).click();
    await page.keyboard.press('Escape');
    await expect(asking(page)).toHaveCount(0);
    await expect(change(card)).toBeFocused();
    await expect(menuDialog(page, 'Schedule')).toBeVisible();
  });

  test('a Book next afternoon link asks first while the card is locked', async ({ page, context }) => {
    const fixture = await player(context, page, { deep: { booking: deepBooking() } });
    const menu = await openMenu(page, 'Schedule');
    await expect(menu.locator('[data-book-next="booked"]')).toHaveCount(0);
    const links = menu.locator('[data-book-next="links"]');
    await expect(links).toBeVisible();
    await links.getByRole('button').first().click();
    await expect(asking(page).getByRole('heading', { name: 'Cancel this delve?' })).toBeVisible();
    await asking(page).getByRole('button', { name: 'Keep my booking', exact: true }).click();
    await expect(pickerRoot(menu)).toHaveCount(0);
    expect(fixture.sent).toEqual([]);
  });

  test('a rotation in use keeps the Regular afternoon editable under the trip box', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, active: true, partyBooked: true });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    await sectionTab(menu, 'Regular schedule').click();
    const card = afternoonCard(menu);
    const box = card.getByTestId('afternoon-booked');
    await expect(box).toBeVisible();
    await expect(box.getByRole('button', { name: 'View party', exact: true })).toBeVisible();
    await expect(box.getByRole('button', { name: 'Cancel party', exact: true })).toBeVisible();
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    await expect(card.getByText('Booked', { exact: true })).toHaveCount(0);
    await expect(card.getByTestId('usual-afternoon')).toHaveCount(0);
    await expect(edit(menu, 'Afternoon')).toBeVisible();
  });

  // Fix round 1 (A): a party raid whose party read is missing cannot be left from here; the question opens as a notice, nothing is sent.
  test('a trip whose party did not load opens a notice, sends nothing and gives the focus back', async ({ page, context }) => {
    const fixture = await player(context, page, { raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await expect(card).toHaveAttribute('data-locked-slot', '');
    await expect(card.getByRole('button', { name: 'Leave party', exact: true })).toHaveCount(0);
    const readsBefore = fixture.reads.parties;
    await change(card).click();
    const notice = asking(page);
    await expect(notice.getByRole('heading', { name: 'You’re booked for The Cinder Aerie' })).toBeVisible();
    await expect(notice).toContainText('Your party’s details didn’t load, so you can’t leave it from here yet. Try again in a moment.');
    await expect(notice.getByRole('button')).toHaveCount(1);
    await expect(notice.getByRole('button', { name: 'Close', exact: true })).toBeFocused();
    await expect.poll(() => fixture.reads.parties).toBeGreaterThan(readsBefore);
    await page.keyboard.press('Escape');
    await expect(notice).toHaveCount(0);
    await expect(change(card)).toBeFocused();
    await change(card).click();
    await expect(asking(page)).toBeVisible();
    await page.mouse.click(4, 4);
    await expect(asking(page)).toHaveCount(0);
    await expect(change(card)).toBeFocused();
    await change(card).click();
    await asking(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(change(card)).toBeFocused();
    expect(fixture.sent).toEqual([]);
    // Once the party read is back the same press asks the real question.
    fixture.setParty(joined());
    await change(card).click();
    await asking(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(card.getByRole('button', { name: 'Leave party', exact: true })).toBeVisible();
    await change(card).click();
    await expect(asking(page).getByRole('heading', { name: 'Leave Varro’s party?' })).toBeVisible();
  });

  // Fix round 1 (B): the line and the picker wait for The Deep's read, and the card is open when they show, also when that read fails.
  test('the line waits for The Deep’s read and the card is open when it shows', async ({ page, context }) => {
    const fixture = await player(context, page, { deep: { booking: deepBooking() } });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    const release = fixture.holdDeep();
    const before = fixture.reads.deep;
    await asking(page).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect.poll(() => fixture.reads.deep).toBeGreaterThan(before);
    await page.waitForTimeout(700);
    await expect(menu.getByTestId('left-note')).toHaveCount(0);
    await expect(asking(page)).toBeVisible();
    release();
    await expect(menu.getByTestId('left-note')).toHaveText('Delve cancelled. Your usual afternoon is back.');
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
    await expect(edit(menu, 'Afternoon')).toBeFocused();
  });

  test('the picker waits for The Deep’s read too', async ({ page, context }) => {
    const fixture = await player(context, page, { deep: { booking: deepBooking() } });
    const menu = await openMenu(page, 'Schedule');
    await change(afternoonCard(menu)).click();
    const release = fixture.holdDeep();
    const before = fixture.reads.deep;
    await asking(page).getByRole('button', { name: 'Cancel and change', exact: true }).click();
    await expect.poll(() => fixture.reads.deep).toBeGreaterThan(before);
    await page.waitForTimeout(700);
    await expect(pickerRoot(menu)).toHaveCount(0);
    release();
    await expect(pickerRoot(menu)).toBeVisible();
    await menu.getByRole('button', { name: /^Back to schedule/i }).first().click();
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
  });

  test('a failed Deep read after a left delve does not keep the card locked', async ({ page, context }) => {
    const fixture = await player(context, page, { deep: { booking: deepBooking() } });
    const menu = await openMenu(page, 'Schedule');
    await afternoonCard(menu).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    fixture.failDeepReads(true);
    const release = fixture.holdDeep();
    const before = fixture.reads.deep;
    await asking(page).getByRole('button', { name: 'Cancel delve', exact: true }).click();
    await expect.poll(() => fixture.reads.deep).toBeGreaterThan(before);
    await page.waitForTimeout(700);
    await expect(menu.getByTestId('left-note')).toHaveCount(0);
    release();
    await expect(menu.getByTestId('left-note')).toHaveText('Delve cancelled. Your usual afternoon is back.');
    await expect(afternoonCard(menu)).not.toHaveAttribute('data-locked-slot', '');
    await expect(edit(menu, 'Afternoon')).toBeVisible();
  });

  // Fix round 1 (C): the card never locks on a guess: with the calendar read still on its way the trip box shows above an open card.
  test('a held calendar read under a rotation never locks the Regular card', async ({ page, context }) => {
    await rotationsFixture(context, { level: 30, active: true, partyBooked: true });
    let release = () => {};
    const gate = new Promise<void>(resolve => { release = resolve; });
    let holding = true;
    // The fixture also routes on the open page, and a page route comes first: hold the read there.
    await page.route('**/functions/v1/game-command', async route => {
      const command = route.request().method() === 'POST' ? route.request().postDataJSON() as { kind?: string } : null;
      if (holding && command?.kind === 'read-rotations') await gate;
      await route.fallback();
    });
    await page.goto('/game/');
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await expect(card.getByTestId('afternoon-booked')).toBeVisible();
    await page.waitForTimeout(800);
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
    await expect(card.getByTestId('usual-afternoon')).toHaveCount(0);
    await expect(edit(menu, 'Afternoon')).toBeVisible();
    holding = false; release();
    await sectionTab(menu, 'Regular schedule').click();
    await expect(card.getByTestId('afternoon-booked')).toBeVisible();
    await expect(card).not.toHaveAttribute('data-locked-slot', '');
  });

  test('360 px: nothing scrolls sideways and the usual plan is in view without scrolling the card', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone layout.');
    await player(context, page, { party: joined(), raid: aerie() });
    const menu = await openMenu(page, 'Schedule');
    const card = afternoonCard(menu);
    await card.evaluate(element => element.scrollIntoView({ block: 'start' }));
    expect(await noHorizontalScroll(page)).toBe(true);
    const usual = card.getByTestId('usual-afternoon');
    const fits = await usual.evaluate(element => {
      let scroller: HTMLElement | null = element.parentElement;
      while (scroller && scroller.scrollHeight <= scroller.clientHeight + 1) scroller = scroller.parentElement;
      const view = (scroller ?? document.documentElement).getBoundingClientRect();
      const row = element.getBoundingClientRect();
      return { top: row.top >= view.top, bottom: row.bottom <= view.bottom, right: row.right <= window.innerWidth };
    });
    expect(fits).toEqual({ top: true, bottom: true, right: true });
    for (const button of await card.getByRole('button').all()) {
      const rect = await button.boundingBox();
      expect(rect!.height).toBeGreaterThanOrEqual(44);
      expect(rect!.x + rect!.width).toBeLessThanOrEqual(360);
    }
    await shot(page, 'member', 'mobile');
  });
});
