import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import type { DungeonParty, DungeonPartyDeparture, DungeonPartyInvite } from '@contracts/parties';
import type { OwnerState } from '@contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import { routeLiveReads, seedSession, SLOT_MS } from './live-routes';
import { campReady, closeMenu, expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';

// 2.0.6 Task 21 (spec goal 18): the party bar. A dungeon invite shows over the camp in gold and opens the invite; "Later" puts it off on this
// device (Messages still counts it); a friend who joins, someone who leaves or the leader's cancel is news once, told against what this device
// last saw (kept across a reload). Live transport: the owner and the party read are routed here, as in `parties.spec.ts`.
const SLOT = 373_249; // the next afternoon (373_248 is a morning, the slot running)
const NOW = SLOT * SLOT_MS - 40 * 60_000;
const HEADERS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const FRIEND = { gladiatorId: randomUUID(), name: 'Varro', level: 25 };
const OTHER = { gladiatorId: randomUUID(), name: 'Cassia', level: 24 };
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const shots = process.env.TASK_SHOTS;

type Parties = { party?: DungeonParty | null; invites?: DungeonPartyInvite[]; departure?: DungeonPartyDeparture | null };
const me = { inviteId: randomUUID(), gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name };
/** The owner leads a Siltgate Cistern party; `friends` have accepted. */
const led = (...friends: typeof FRIEND[]): DungeonParty => ({ id: 'party-led', dungeonId: 'siltgate-cistern', slotIndex: SLOT, version: 1, dungeonMode: 'standard',
  members: [{ ...me, status: 'leader' }, ...friends.map(f => ({ inviteId: `i-${f.gladiatorId}`, gladiatorId: f.gladiatorId, name: f.name, status: 'accepted' as const }))] });
/** Varro leads, the owner has accepted. */
const joined = (): DungeonParty => ({ id: 'party-joined', dungeonId: 'cinder-aerie', slotIndex: SLOT, version: 1, dungeonMode: 'standard',
  members: [{ inviteId: 'i-varro', gladiatorId: FRIEND.gladiatorId, name: 'Varro', status: 'leader' }, { ...me, status: 'accepted' }] });
const invite = (over: Partial<DungeonPartyInvite> = {}): DungeonPartyInvite => ({ id: randomUUID(), partyId: 'p-inv', dungeonId: 'cinder-aerie', slotIndex: SLOT, version: 1,
  inviterName: 'Varro', createdAtMs: NOW - 5_000, ...over }) as DungeonPartyInvite;
const cancelled = (): DungeonPartyDeparture => ({ dungeonId: 'cinder-aerie', slotIndex: SLOT, activityId: null, status: 'cancelled' }) as DungeonPartyDeparture;

/** A signed-in owner (level 30, in camp) with the party read routed from `state`; `refresh` makes the page read it again and waits for the answer. */
async function player(context: BrowserContext, page: Page, initial: Parties = {}) {
  const user = await seedSession(context);
  await quietArrivals(context);
  const owner: OwnerState = { ...ownerFixture, currentActivity: null, processedSlotIndex: SLOT - 1,
    progression: { ...ownerFixture.progression, level: 30, earnedAttributePoints: 10, unspentAttributePoints: 0 } };
  const world = { ...worldFixture, serverNowMs: NOW, slotIndex: SLOT - 1 };
  await routeLiveReads(context, { owner, ownerAccountId: user.id, world, rulesVersion: 'v4', serverNowMs: () => NOW });
  let state = initial, reads = 0;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (value: unknown, status = 200) => route.fulfill({ status, json: value, headers: HEADERS }).catch(() => {});
    switch (command.kind) {
      case 'read-hard-mode':
        return reply({ ok: true, value: { unlockedDepths: [15, 20], unlockedDungeons: ['siltgate-cistern'], dungeonBonusWeekStartMs: null } });
      case 'see-notifications': return reply({ ok: true, value: { seenMs: Number(command.upToMs) } });
      case 'read-pve-roles':
        return reply({ ok: true, value: { revision: 0, level: 30, roleId: null, effectiveSlotIndex: null, presets: {},
          progress: { tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 }, buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 } } } });
      case 'read-deep': return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: Date.UTC(2026, 9, 5), attemptUsed: false, booking: null } });
      case 'read-raids':
        return reply({ ok: true, value: { slotIndex: SLOT, weekStartMs: Date.UTC(2026, 9, 5), resetAtMs: Date.UTC(2026, 9, 12), raid: { startsUsed: 0, cleared: false },
          aerie: { chestTaken: false }, booking: null, questStep: 0, activeActivityId: null, results: [] } });
      case 'leave-dungeon-party':
        // The player's own leave. The read still names an earlier party of that afternoon that its leader cancelled, as the server's does.
        state = { party: null, departure: cancelled() };
        return reply({ ok: true, receiptId: randomUUID(), value: { id: String(command.partyId), status: 'left' } });
      case 'read-dungeon-parties':
        reads++;
        return reply({ ok: true, value: { slotIndex: SLOT, party: state.party ?? null, departure: state.departure ?? null, friends: [FRIEND, OTHER], invites: state.invites ?? [] } });
    }
    return route.fallback();
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { owner,
    set(next: Parties) { state = next; },
    /** The page reads the party again (its poll listens for the tab's return) and the answer has arrived. */
    async refresh() {
      const before = reads;
      await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
      await expect.poll(() => reads).toBeGreaterThan(before);
      await page.waitForTimeout(250);
    } };
}

const bar = (page: Page) => page.getByTestId('party-bar');
const stack = (page: Page) => page.getByTestId('away-stack');
const said = (page: Page) => page.getByTestId('party-bar-said');
/** Counts the live region's changes from now on: what a screen reader would hear again. */
const countSaid = (page: Page) => said(page).evaluate(node => {
  const seen = window as unknown as { __said: number };
  seen.__said = 0;
  new MutationObserver(list => { seen.__said += list.length; }).observe(node, { childList: true, characterData: true, subtree: true });
});
const saidAgain = (page: Page) => page.evaluate(() => (window as unknown as { __said: number }).__said);
const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
type Box = { x: number; y: number; width: number; height: number };
const boxOf = async (locator: Locator): Promise<Box> => (await locator.boundingBox())!;
const clear = (a: Box, b: Box) => a.x >= b.x + b.width - 0.5 || b.x >= a.x + a.width - 0.5 || a.y >= b.y + b.height - 0.5 || b.y >= a.y + a.height - 0.5;
const shot = async (page: Page, name: string, project: string) => {
  if (!shots) return;
  await campReady(page);
  await page.waitForTimeout(500);
  mkdirSync(shots, { recursive: true });
  await page.screenshot({ path: `${shots}/party-bar-${name}-${project}.png` });
};

test.describe('The party bar', () => {
  test.skip(production, 'The party bar uses the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 640 });
    else await page.setViewportSize({ width: 1280, height: 800 });
    await quietArrivals(context);
  });

  test('an invite shows over the camp and opens the invite', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    const pending = invite();
    await player(context, page, { invites: [pending] });
    await expect(bar(page)).toBeVisible();
    await expect(bar(page)).toHaveAttribute('data-tone', 'invite');
    await expect(bar(page).getByRole('button', { name: /^Varro invited you to The Cinder Aerie/ })).toBeVisible();
    await expect(bar(page)).toContainText(phone ? /Next afternoon · \d/ : /Party dungeon · next afternoon, \d/);
    await expect(bar(page)).toContainText(phone ? 'Open' : 'Open invite');
    // Who asks and where to are bold, so the bar reads at a glance.
    await expect(bar(page).locator('b')).toHaveText(['Varro', 'The Cinder Aerie']);
    await expect(said(page)).toContainText('Varro invited you to The Cinder Aerie');
    const main = await boxOf(bar(page).locator('[data-party-bar-main]'));
    const later = await boxOf(bar(page).getByRole('button', { name: 'Later', exact: true }));
    expect(main.height).toBeGreaterThanOrEqual(44);
    expect(later.width).toBeGreaterThanOrEqual(44);
    expect(later.height).toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, 'invite', info.project.name);
    await bar(page).locator('[data-party-bar-main]').click();
    await expect(dialog(page, 'Dungeon invite')).toBeVisible();
    await expect(dialog(page, 'Dungeon invite').getByText('Varro invited you to The Cinder Aerie.')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    // Opening is not a dismissal: closing the invite unanswered leaves the bar back.
    await page.keyboard.press('Escape');
    await expect(dialog(page, 'Dungeon invite')).toHaveCount(0);
    await closeMenu(page);
    await expect(bar(page)).toBeVisible();
  });

  test('a bar that comes back from behind a window is not read out again', async ({ page, context }) => {
    await player(context, page, { invites: [invite()] });
    await expect(said(page)).toContainText('Varro invited you to The Cinder Aerie');
    await countSaid(page);
    for (let turn = 0; turn < 2; turn++) {
      await bar(page).locator('[data-party-bar-main]').click();
      await expect(dialog(page, 'Dungeon invite')).toBeVisible();
      await expect(bar(page)).toHaveCount(0);
      await page.keyboard.press('Escape');
      await closeMenu(page);
      await expect(bar(page)).toBeVisible();
    }
    expect(await saidAgain(page)).toBe(0);
    // Put off, it is not there to read either.
    await bar(page).getByRole('button', { name: 'Later', exact: true }).click();
    await expect(said(page)).toHaveText('');
  });

  test('news read in the open party window is not told again when it closes', async ({ page, context }) => {
    const flow = await player(context, page, { party: led() });
    const menu = await openMenu(page, 'Schedule');
    await menu.getByRole('button', { name: 'View party', exact: true }).click();
    const party = page.locator('[data-dungeon-party]');
    await expect(party).toBeVisible();
    flow.set({ party: led(FRIEND) });
    await flow.refresh();
    await expect(party).toContainText('Varro');
    await page.keyboard.press('Escape');
    await expect(party).toHaveCount(0);
    await closeMenu(page);
    await page.waitForTimeout(500);
    await expect(bar(page)).toHaveCount(0);
    await expect(said(page)).toHaveText('');
    // What the window does not show stays news: on the page that invites friends the seats are not on screen.
    await openMenu(page, 'Schedule');
    await menu.getByRole('button', { name: 'View party', exact: true }).click();
    await party.getByRole('button', { name: 'Invite players', exact: true }).click();
    flow.set({ party: led() });
    await flow.refresh();
    await page.keyboard.press('Escape');
    await closeMenu(page);
    await expect(bar(page).getByRole('button', { name: /^Varro left your party/ })).toBeVisible();
  });

  test('a cancel read in the open party window is not told again when it closes', async ({ page, context }) => {
    const flow = await player(context, page, { party: joined() });
    const menu = await openMenu(page, 'Schedule');
    await menu.getByRole('button', { name: 'View party', exact: true }).click();
    const party = page.locator('[data-dungeon-party]');
    flow.set({ party: null, departure: cancelled() });
    await flow.refresh();
    await expect(party.getByText('This party was cancelled. Your Regular schedule applies.').first()).toBeVisible();
    await page.keyboard.press('Escape');
    await closeMenu(page);
    await page.waitForTimeout(500);
    await expect(bar(page)).toHaveCount(0);
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await page.waitForTimeout(800);
    await expect(bar(page)).toHaveCount(0);
  });

  for (const from of ['the schedule', 'the party window'] as const) {
    test(`my own leave from ${from} is not told as the leader's cancel`, async ({ page, context }) => {
      await player(context, page, { party: joined() });
      await page.waitForTimeout(500);
      await countSaid(page);
      const menu = await openMenu(page, 'Schedule');
      const question = page.getByRole('alertdialog');
      if (from === 'the schedule') await menu.getByRole('button', { name: 'Leave party', exact: true }).click();
      else {
        await menu.getByRole('button', { name: 'View party', exact: true }).click();
        await page.locator('[data-dungeon-party]').getByRole('button', { name: 'Leave party', exact: true }).click();
      }
      await question.getByRole('button', { name: 'Leave party', exact: true }).click();
      await expect(question).toHaveCount(0);
      await closeMenu(page);
      await page.waitForTimeout(500);
      await expect(bar(page)).toHaveCount(0);
      // Not for a moment either: nothing was read out.
      expect(await saidAgain(page)).toBe(0);
      await page.reload();
      await expectOwnerShown(page, ownerFixture.name);
      await page.waitForTimeout(800);
      await expect(bar(page)).toHaveCount(0);
    });
  }

  test('someone who joined while another left is told in one line', async ({ page, context }) => {
    const flow = await player(context, page, { party: led(FRIEND) });
    await page.waitForTimeout(500);
    flow.set({ party: led(OTHER) });
    await flow.refresh();
    await expect(bar(page).getByRole('button', { name: /^Cassia joined and Varro left your party/ })).toBeVisible();
    await bar(page).getByRole('button', { name: 'Close', exact: true }).click();
    await flow.refresh();
    await expect(bar(page)).toHaveCount(0);
  });

  test('Later hides it, a reload keeps it hidden, and Messages still counts it', async ({ page, context }, info) => {
    await player(context, page, { invites: [invite()] });
    const messages = page.getByRole('button', { name: /^Messages/ }).first();
    await expect(messages).toContainText('1');
    await bar(page).getByRole('button', { name: 'Later', exact: true }).click();
    await expect(bar(page)).toHaveCount(0);
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await page.waitForTimeout(1_000);
    await expect(bar(page)).toHaveCount(0);
    await expect(messages).toContainText('1');
    await shot(page, 'later', info.project.name);
  });

  test('a friend who joins is news once', async ({ page, context }, info) => {
    const flow = await player(context, page, { party: led() });
    await page.waitForTimeout(500);
    await expect(bar(page)).toHaveCount(0);
    flow.set({ party: led(FRIEND) });
    await flow.refresh();
    await expect(bar(page)).toHaveAttribute('data-tone', 'news');
    await expect(bar(page).getByRole('button', { name: /^Varro joined your party/ })).toBeVisible();
    await expect(bar(page)).toContainText('View party');
    await expect(said(page)).toContainText('Varro joined your party');
    await shot(page, 'joined', info.project.name);
    // The live region is not touched again by a later read of the same bar.
    await countSaid(page);
    await flow.refresh();
    await flow.refresh();
    expect(await saidAgain(page)).toBe(0);
    await bar(page).locator('[data-party-bar-main]').click();
    await expect(dialog(page, 'Dungeon party')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await page.keyboard.press('Escape');
    await flow.refresh();
    await expect(bar(page)).toHaveCount(0);
    // Told once: the next read, a reload and a second friend leaving are told apart.
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await page.waitForTimeout(800);
    await expect(bar(page)).toHaveCount(0);
    flow.set({ party: led() });
    await flow.refresh();
    await expect(bar(page).getByRole('button', { name: /^Varro left your party/ })).toBeVisible();
    await bar(page).getByRole('button', { name: 'Close', exact: true }).click();
    await expect(bar(page)).toHaveCount(0);
    await flow.refresh();
    await expect(bar(page)).toHaveCount(0);
  });

  test('the leader\'s cancel is news after a reload', async ({ page, context }, info) => {
    const flow = await player(context, page, { party: joined() });
    await page.waitForTimeout(500);
    await expect(bar(page)).toHaveCount(0);
    flow.set({ party: null, departure: cancelled() });
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await expect(bar(page).getByRole('button', { name: /^Varro cancelled the party/ })).toBeVisible();
    await expect(bar(page)).toContainText('Your usual afternoon is back.');
    await expect(bar(page)).toContainText('Open schedule');
    await shot(page, 'cancelled', info.project.name);
    await bar(page).locator('[data-party-bar-main]').click();
    await expect(page.locator('[data-menu-surface="schedule"]')).toBeVisible();
    await expect(bar(page)).toHaveCount(0);
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await page.waitForTimeout(800);
    await expect(bar(page)).toHaveCount(0);
  });

  test('my own cancel is not news', async ({ page, context }) => {
    const flow = await player(context, page, { party: led(FRIEND) });
    await page.waitForTimeout(500);
    flow.set({ party: null, departure: cancelled() });
    await flow.refresh();
    await expect(bar(page)).toHaveCount(0);
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await page.waitForTimeout(800);
    await expect(bar(page)).toHaveCount(0);
  });

  test('the bar waits under a scene and an open menu on a phone', async ({ page, context }, info) => {
    await player(context, page, { invites: [invite()] });
    await expect(bar(page)).toBeVisible();
    const menu = await openMenu(page, 'Schedule');
    await expect(menu).toBeVisible();
    // A menu window covers the bottom: the stack is hidden (CSS) and the bar is not there to press.
    await expect(bar(page)).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(bar(page)).toBeVisible();
    // A scene over the camp holds the whole stack back.
    await page.goto(`/game/?view=replay&activity=${randomUUID()}`);
    await expect(stack(page)).toHaveCount(0);
    await expect(bar(page)).toHaveCount(0);
    if (info.project.name === 'mobile') expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('three bars at 360 px do not overlap', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone layout.');
    await player(context, page, { invites: [invite()] });
    await expect(bar(page)).toBeVisible();
    const pills = stack(page).locator('> div');
    await expect(pills).toHaveCount(3);
    const boxes = await Promise.all([0, 1, 2].map(index => boxOf(pills.nth(index))));
    const burger = await boxOf(page.getByRole('button', { name: 'Menus', exact: true }));
    for (let a = 0; a < 3; a++) {
      expect(boxes[a].x).toBeGreaterThanOrEqual(11.5);
      expect(boxes[a].x + boxes[a].width).toBeLessThanOrEqual(360 - 11.5);
      for (let b = a + 1; b < 3; b++) expect(clear(boxes[a], boxes[b]), `bars ${a} and ${b}`).toBe(true);
    }
    // The party bar takes the full width; the others stay beside ☰, which none of them covers.
    expect(boxes[0].x).toBeLessThan(burger.x + burger.width);
    expect(clear(boxes[0], burger)).toBe(true);
    for (const box of boxes.slice(1)) {
      expect(clear(box, burger)).toBe(true);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    expect(boxes[0].y + boxes[0].height).toBeLessThanOrEqual(boxes[1].y - 7.5);
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, 'three-bars', info.project.name);
  });
});
