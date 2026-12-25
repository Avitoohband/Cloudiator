import { readFileSync } from 'node:fs';
import type { BattleLog } from '@contracts/events';
import type { MarketListing, PublicActor, StandingsPage } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals, touchLayout } from './shell-helpers';
import { captureTaskShot } from './task-shots';

const CASSIA = { gladiatorId: '30000000-0000-4000-8000-000000000001', name: 'Cassia' };
const LUCILLA = { gladiatorId: '30000000-0000-4000-8000-000000000002', name: 'Lucilla' };
const GALEN = { gladiatorId: '30000000-0000-4000-8000-000000000003', name: 'Galen' };
const REQUEST = '30000000-0000-4000-8000-000000000004';
const SPAR = '30000000-0000-4000-8000-000000000005';
const AT = worldFixture.serverNowMs - 10_000;
const people = { friends: CASSIA, requests: GALEN, spars: CASSIA } as const;
const row = (id: string, player: typeof CASSIA, status: string) => ({ id, player, status, createdAtMs: AT });
const end = readFileSync('tests/fixtures/arena/ownerHumanWin.json', 'utf8');
const baseLog = JSON.parse(end) as BattleLog;
const battle: BattleLog = { ...baseLog, battleId: SPAR, participants: [
  { ...baseLog.participants[0], name: 'Aster', gladiatorId: ownerFixture.gladiatorId },
  { ...baseLog.participants[1], name: CASSIA.name, gladiatorId: CASSIA.gladiatorId },
] };

/** Patch 2.0.2: what some cases add to the camp: where its people stand, more of them (a bot team), standings and market offers. */
type Extra = { actors?: (actors: PublicActor[]) => PublicActor[]; standings?: StandingsPage[]; market?: MarketListing[]; /** Cassia's spar invite is open from the start. */ invite?: boolean };

async function social(context: BrowserContext, page: Page, initial: 'friend' | 'invite' | 'request' | 'empty' | 'many' = 'friend', extra: Extra = {}) {
  await seedSession(context);
  const actors = [CASSIA, LUCILLA, GALEN].map(player => ({ ...worldFixture.actors[0], ...player,
    ...(initial === 'invite' && player === CASSIA ? { looks: { banner: null, pet: null, skin: 'threadstep-ninja' as const } } : {}) }));
  const camp = extra.actors ? extra.actors(actors) : actors;
  const live = await routeLiveReads(context, { world: { ...worldFixture, actors: [...worldFixture.actors, ...camp] }, owner: ownerFixture,
    standings: extra.standings, market: extra.market });
  const sends: Record<string, unknown>[] = [];
  /** The cards whose friend status was read (each card with Add friend, Block player or a request button reads it). */
  const profiles: string[] = [];
  let cassia = initial === 'empty' ? '' : 'friend';
  let galen = initial === 'request' ? 'incoming-request' : '';
  let lucilla = 'available';
  let spar = initial === 'invite' || extra.invite ? 'incoming-spar' : '';
  let replayFail = false;
  let saveFail = false;
  let seenMs = ownerFixture.inbox?.notificationsSeenMs ?? 0;
  let invitesSeenMs = ownerFixture.inbox?.invitationsSeenMs ?? 0;
  /** The owner read carries the two marks as they now stand. */
  const marked = () => live.setOwner({ ...ownerFixture, inbox: { ...ownerFixture.inbox!, notificationsSeenMs: seenMs, invitationsSeenMs: invitesSeenMs } });
  /** The `upToMs` of each see-invitations command. */
  const invitationMarks: number[] = [];
  /** Patch 2.0.2: incoming requests that arrive after the page has loaded, newest first. */
  const arrived: ReturnType<typeof row>[] = [];
  const unread = (rows: { createdAtMs: number }[]) => {
    const fresh = rows.filter(notice => notice.createdAtMs > seenMs);
    return { count: fresh.length, newestAtMs: fresh[0]?.createdAtMs ?? null };
  };
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  const notices = initial === 'many' ? Array.from({ length: 21 }, (_, index) => {
    const id = `40000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
    return { ...row(id, { gladiatorId: id, name: `Friend ${index + 1}` }, 'incoming-request'), createdAtMs: AT - index };
  }) : [];
  const noticeCursor = `${notices[19]?.createdAtMs}:${notices[19]?.id}`;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const input = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (body: unknown, status = 200) => route.fulfill({ json: body, headers, status });
    const ok = (value: unknown) => reply({ ok: true, value });
    const done = (id: string, status: string) => reply({ ok: true, receiptId: '30000000-0000-4000-8000-000000000099', value: { id, status } });
    if (input.kind === 'read-friends') {
      if (input.pane === 'profile') profiles.push(String(input.targetId));
      if (input.pane === 'profile') return ok({ status: input.targetId === LUCILLA.gladiatorId ? lucilla : cassia || 'available',
        requestId: lucilla === 'outgoing-request' ? REQUEST : null });
      if (input.pane === 'notifications' && notices.length) {
        if (input.cursor === noticeCursor) return ok({ rows: notices.slice(20), nextCursor: null });
        return ok({ rows: notices.slice(0, 20), nextCursor: noticeCursor, notificationUnread: unread(notices) });
      }
      const pages = {
        friends: [...(cassia === 'friend' ? [{ ...row(CASSIA.gladiatorId, people.friends, 'friend'),
          ...(spar === 'incoming-spar' || spar === 'outgoing-spar' ? { openSpar: { id: SPAR, direction: spar === 'incoming-spar' ? 'incoming' : 'outgoing' } } : {}),
        }] : []),
          ...(galen === 'friend' ? [row(GALEN.gladiatorId, GALEN, 'friend')] : [])],
        requests: [...arrived, ...(galen === 'incoming-request' ? [row(REQUEST, people.requests, galen)] : []),
          ...(lucilla === 'outgoing-request' ? [row(REQUEST, LUCILLA, lucilla)] : [])],
        spars: spar ? [row(SPAR, people.spars, spar)] : [],
        blocked: cassia === 'blocked' ? [row(CASSIA.gladiatorId, CASSIA, cassia)] : [],
        notifications: [...arrived, ...(galen === 'incoming-request' ? [row(REQUEST, GALEN, galen)] : []),
          ...(spar === 'incoming-spar' || spar === 'replay-ready' ? [row(SPAR, CASSIA, spar)] : [])],
      };
      const rows = pages[input.pane as keyof typeof pages] ?? [];
      const selected = input.targetId ? rows.filter(row => row.id === input.targetId) : rows;
      if (input.targetId && selected.length === 0) return reply({ ok: false, code: 'expired' }, 409);
      return ok({ rows: selected, nextCursor: null,
        ...(input.pane === 'notifications' && !input.cursor && !input.targetId ? { notificationUnread: unread(rows) } : {}) });
    }
    if (input.kind === 'read-spar-replay') {
      if (replayFail) { replayFail = false; return reply({ ok: false, code: 'unavailable' }, 503); }
      return ok({ id: SPAR, log: battle, looks: { [ownerFixture.gladiatorId]: null, [CASSIA.gladiatorId]: null } });
    }
    if (input.kind === 'see-notifications') {
      seenMs = Math.max(seenMs, Number(input.upToMs));
      marked();
      return ok({ seenMs });
    }
    if (input.kind === 'see-invitations') {
      invitationMarks.push(Number(input.upToMs));
      invitesSeenMs = Math.max(invitesSeenMs, Number(input.upToMs));
      marked();
      return ok({ seenMs: invitesSeenMs });
    }
    if (typeof input.kind !== 'string' || !/(friend|spar|block-player)/.test(input.kind)) return route.fallback();
    sends.push(input);
    if (saveFail) { saveFail = false; return reply({ ok: false, code: 'unavailable' }, 503); }
    switch (input.kind) {
      case 'send-friend-request': lucilla = 'outgoing-request'; return done(REQUEST, 'pending');
      case 'cancel-friend-request': lucilla = 'available'; return done(REQUEST, 'closed');
      case 'respond-to-friend-request': galen = input.decision === 'accept' ? 'friend' : ''; return done(REQUEST, galen ? 'accepted' : 'closed');
      case 'send-spar-invite': spar = 'outgoing-spar'; return done(SPAR, 'pending');
      case 'respond-to-spar-invite': spar = input.decision === 'accept' ? 'replay-ready' : ''; return done(SPAR, spar ? 'accepted' : 'closed');
      case 'cancel-spar-invite': spar = ''; return done(SPAR, 'closed');
      case 'remove-friend': cassia = ''; return done(CASSIA.gladiatorId, 'closed');
      case 'block-player': cassia = 'blocked'; spar = ''; return done(CASSIA.gladiatorId, cassia);
      case 'unblock-player': cassia = ''; return done(CASSIA.gladiatorId, 'unblocked');
      default: throw new Error(`Unexpected social command ${input.kind}`);
    }
  });
  await page.goto('/game/');
  await expectOwnerShown(page, ownerFixture.name);
  return { sends, profiles, invitationMarks, expireRequest: () => { galen = ''; }, failReplay: () => { replayFail = true; }, failSave: () => { saveFail = true; },
    /** A new incoming request, created at `atMs` (after every row the page has read). */
    request: (id: string, player: typeof CASSIA, atMs: number) => { arrived.unshift({ ...row(id, player, 'incoming-request'), createdAtMs: atMs }); },
    inviteToSpar: () => { spar = 'incoming-spar'; } };
}

const button = (scope: Page | ReturnType<Page['getByRole']>, name: string | RegExp) => scope.getByRole('button', { name, exact: typeof name === 'string' });
const pane = (page: Page) => page.getByRole('dialog', { name: 'Friends', exact: true });
const profile = (page: Page) => page.getByRole('dialog', { name: 'Profile: Lucilla', exact: true });
const card = (page: Page, name: string) => page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
/** Patch 2.0.2: the corner chip's note for a new friend request (an empty live region until one arrives). */
const note = (page: Page) => page.locator('[data-friend-request-note]');
const GRIT = { gladiatorId: '30000000-0000-4000-8000-000000000007', name: 'Grit' };
const LATE_REQUEST = '30000000-0000-4000-8000-000000000006';

/** Cassia idles in the camp, away from the training ground, and the Ludus Nimbus bot Grit waits in orientation. */
const inCamp = (actors: PublicActor[]): PublicActor[] => [
  ...actors.map(actor => actor.gladiatorId === CASSIA.gladiatorId ? { ...actor, location: 'camp' as const, activityId: null,
    activityStatus: 'idle' as const, startsAtMs: null, endsAtMs: null, visibleStage: null } : actor),
  { ...worldFixture.actors[0], ...GRIT, location: 'orientation', activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null,
    visibleStage: null, botTeam: 'ludus-nimbus', botDuty: 'off-duty' },
];

/** A camp click (a tap on touch) on `id`'s body, centred at zoom 2 with the camp's clock held: it opens that gladiator's card. */
async function clickInCamp(page: Page, id: string) {
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await page.evaluate(() => window.__cloudiatorCamp!.freezeClock(window.__cloudiatorShell!.clock.now()));
  const actor = (await page.evaluate(() => window.__cloudiatorCamp!.state()!)).actors.find(unit => unit.id === id)!;
  await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: actor.x, y: actor.y });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
  const at = (await page.evaluate(x => window.__cloudiatorCamp!.screenOf(x), id))!;
  const box = (await page.locator('canvas').boundingBox())!;
  if (await touchLayout(page)) await page.touchscreen.tap(box.x + at.x, box.y + at.y - 16);
  else await page.mouse.click(box.x + at.x, box.y + at.y - 16);
}

/**
 * The next poll of the friends feed with the clock held: the clock moves on 31 s and the tab comes back, which runs the check the
 * 30 s timer runs, without running timers. The feed also re-reads whenever the camp's messaging changes, so a request can be read
 * before any poll; a timer run (fastForward) would then also run that note's 8 s timer and take the note away unseen.
 */
async function nextPoll(page: Page) {
  await page.clock.setSystemTime(await page.evaluate(() => Date.now() + 31_000));
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}

const standing = (rank: number, player: typeof CASSIA) => ({ rank, ...player, rating: 1000 - rank, humanWins: 1, humanLosses: 1,
  promoted: false, inactive: false, rewardEligible: false, awardPlace: null });
/** `player` sells a spear on the Marketplace. */
function spearOf(player: typeof CASSIA): MarketListing {
  const entry = CATALOG_V1.items['spear:10:rare'];
  return { listingId: '30000000-0000-4000-8000-000000000008', seller: player,
    item: { catalogId: entry.id, catalogVersion: CATALOG_V1.version, tier: entry.tier, rarity: entry.rarity, stats: structuredClone(entry.stats), quantity: 1 },
    price: 450, listedAtMs: AT, expiresAtMs: AT + 7 * 24 * 3_600_000 };
}

async function openFriends(page: Page) {
  const directory = await openMenu(page, 'Gladiators');
  await button(directory, 'Friends').click();
  await expect(pane(page)).toBeVisible();
  return directory;
}

async function openNotifications(page: Page) {
  await button(page, /^Messages(, \d+ new)?$/).click();
  const panel = page.getByTestId('messages-panel');
  const tab = panel.getByRole('tab', { name: /^Notifications/ });
  if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
  return panel;
}

test.describe('Friends and free spar from the live camp', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The Friends suite uses the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
  });

  test('finds and adds a human from their card, then cancels from Requests', async ({ page, context }) => {
    const { sends } = await social(context, page, 'empty');
    const directory = await openFriends(page);
    await expect(pane(page).getByText('No friends yet.', { exact: true })).toBeVisible();
    // 2.0.4 part 3 (Decision 1): at 1280 px the framed menu window leaves no side free for the 520 px pane, so on a desktop too it replaces
    // the directory until Find a gladiator (it sat beside the 380 px panel before), as it always has on a phone.
    await expect(directory).toBeHidden();
    await button(pane(page), 'Find a gladiator').click();
    const opener = button(directory, 'Profile: Lucilla');
    await opener.click();
    await button(profile(page), 'Add friend').click();
    const sent = button(profile(page), 'Friend request sent');
    await expect(sent).toBeFocused();
    await sent.click();
    await expect(pane(page).getByText('Sent', { exact: true })).toBeVisible();
    await button(pane(page), /^Cancel request.*Lucilla/).click();
    await expect(pane(page).getByText('No friend requests.', { exact: true })).toBeVisible();
    expect(sends).toEqual([
      { kind: 'send-friend-request', targetGladiatorId: LUCILLA.gladiatorId, operationId: expect.any(String) },
      { kind: 'cancel-friend-request', requestId: REQUEST, operationId: expect.any(String) },
    ]);
  });

  test('lists an incoming request in Notifications without a mark, then accepts the still-open request', async ({ page, context }) => {
    await social(context, page, 'request');
    await expect(button(page, 'Messages, 1 new')).toBeVisible();
    const panel = await openNotifications(page);
    const shortcut = button(panel, /^See request.*Galen/);
    await expect(shortcut).toBeVisible();
    await expect(button(panel, 'Mark all as read')).toBeDisabled();
    await shortcut.click();
    const accept = button(pane(page), /^Accept Galen/);
    await expect(accept).toBeFocused();
    await accept.click();
    await expect(pane(page).getByText('Galen', { exact: true })).toBeVisible();
  });

  test('reads the next private notification page through the existing pager', async ({ page, context }) => {
    await social(context, page, 'many');
    await expect(button(page, 'Messages, 21 new')).toBeVisible();
    const panel = await openNotifications(page);
    await expect(button(panel, /^See request.*Friend 1$/)).toBeVisible();
    const pager = panel.getByRole('navigation', { name: 'Pages', exact: true });
    await pager.getByRole('combobox', { name: 'Rows per page' }).selectOption('10');
    await expect(button(panel, 'See request · Friend 10')).toBeVisible();
    const next = button(pager, 'Next page');
    await next.click();
    await expect(button(panel, 'See request · Friend 11')).toBeVisible();
    await expect(button(panel, 'See request · Friend 20')).toBeVisible();
    const [continuation] = await Promise.all([
      page.waitForRequest(request => {
        if (request.method() !== 'POST' || !request.url().endsWith('/functions/v1/game-command')) return false;
        const input = request.postDataJSON();
        return input.kind === 'read-friends' && input.pane === 'notifications' && typeof input.cursor === 'string';
      }),
      next.click(),
    ]);
    expect(continuation.postDataJSON().cursor).toBe(`${AT - 19}:40000000-0000-4000-8000-000000000020`);
    await expect(button(panel, 'See request · Friend 21')).toBeVisible();
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await expect(button(page, 'Messages')).toBeVisible();
  });

  test('rechecks a notification shortcut if the request expired', async ({ page, context }) => {
    const state = await social(context, page, 'request');
    const panel = await openNotifications(page);
    const shortcut = button(panel, /^See request.*Galen/);
    await expect(shortcut).toBeVisible();
    // Opening Notifications marks them seen, and that reply refreshes the inbox, which can read the list again. Let it settle first:
    // a re-read after the request expired would (rightly) drop the shortcut before the click, and the case wants the expiry after the click's target is on screen.
    await page.waitForLoadState('networkidle');
    await expect(shortcut).toBeVisible();
    state.expireRequest();
    await shortcut.click();
    await expect(pane(page).getByText('This request is no longer open.', { exact: true })).toBeVisible();
    await expect(button(pane(page), /^Accept Galen/)).toHaveCount(0);
  });

  test('previews the cost, retains the operation ID on retry, and cancels the invite', async ({ page, context }) => {
    const state = await social(context, page);
    await openFriends(page);
    const invite = button(pane(page), 'Invite to spar with Cassia');
    if (await touchLayout(page)) expect((await invite.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await invite.click();
    await expect(pane(page).getByText('Invite Cassia to spar?', { exact: true })).toBeVisible();
    await expect(pane(page).getByText('Free: no stamina, no schedule slot, no rewards.', { exact: true })).toBeVisible();
    state.failSave();
    await button(pane(page), 'Send invite').click();
    await expect(pane(page).getByText('Could not save. Try again.', { exact: true })).toBeVisible();
    await button(pane(page), 'Try again').click();
    await expect(pane(page).getByText('Spar invite sent', { exact: true })).toBeVisible();
    await button(pane(page), /^Cancel invite.*Cassia/).click();
    await expect(pane(page).getByText('No spar invites or replays.', { exact: true })).toBeVisible();
    expect(state.sends[1]).toEqual(state.sends[0]);
    expect(state.sends[2]).toMatchObject({ kind: 'cancel-spar-invite', sparId: SPAR });
  });

  test('accepts and watches the same spar, and returns focus via Browser Back and Escape', async ({ page, context }) => {
    const state = await social(context, page, 'invite');
    await openFriends(page);
    await button(pane(page), /^See invite.*Cassia/).click();
    await button(pane(page), /^Accept Cassia/).click();
    await expect(pane(page).getByText('Replay ready', { exact: true })).toBeVisible();
    const watch = button(pane(page), /^Watch replay.*Cassia/);
    state.failReplay();
    await watch.click();
    await expect(pane(page).getByText('Could not load the replay. Try again.', { exact: true })).toBeVisible();
    await button(pane(page), 'Try again').click();
    const replay = page.getByRole('dialog', { name: 'Friendly spar', exact: true });
    await expect(replay).toBeVisible();
    await expect(button(replay, 'Play')).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorBattle?.debug()?.fighters[1]?.layers.some(layer => layer.id.startsWith('skin-threadstep-ninja')) ?? false)).toBe(true);
    const sound = replay.getByTestId('sound-speaker');
    await expect(sound).toHaveAccessibleName('Turn sound on');
    await sound.click();
    await expect(sound).toHaveAccessibleName(/^(Turn sound off|Start sound)$/);
    const result = button(replay, 'Result');
    await result.click();
    const card = replay.locator('[data-end-card]');
    await expect(card.getByText('Aster wins.', { exact: true })).toBeVisible();
    await expect(card.getByText('No rewards or rating changes.', { exact: true })).toBeVisible();
    expect((await card.boundingBox())!.y).toBeGreaterThan((await result.boundingBox())!.y);
    await button(card, 'Replay spar').click();
    await expect(card).toHaveCount(0);
    await result.click();
    await expect(card.getByText('Aster wins.', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(replay).toHaveCount(0);
    await expect(watch).toBeFocused();
    await expect(page.getByTestId('corner-chip').getByTestId('sound-speaker')).toHaveAccessibleName(/^(Turn sound off|Start sound)$/);
    await watch.click();
    await expect(replay).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(replay).toHaveCount(0);
    await expect(watch).toBeFocused();
    expect(state.sends).toEqual([{ kind: 'respond-to-spar-invite', sparId: SPAR, decision: 'accept', operationId: expect.any(String) }]);
  });

  test('unwinds Friends confirmations and the blocked list one step at a time', async ({ page, context }) => {
    await social(context, page);
    await openFriends(page);
    const manage = button(pane(page), 'Manage Cassia');
    await manage.click();
    await button(pane(page), 'Block player').click();
    await expect(pane(page).getByText('Block Cassia?', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(button(pane(page), 'Block player')).toBeFocused();
    await expect(button(pane(page), 'Remove friend')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(manage).toBeFocused();

    const blocked = button(pane(page), 'Blocked players');
    await blocked.click();
    await expect(page.getByRole('dialog', { name: 'Blocked players', exact: true })).toBeVisible();
    await page.goBack();
    await expect(blocked).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pane(page)).toHaveCount(0);
    await expect(button(page.getByRole('dialog', { name: 'Gladiators', exact: true }), 'Friends')).toBeFocused();
  });

  test('returns to the Notifications shortcut that opened the request', async ({ page, context }) => {
    await social(context, page, 'request');
    const panel = await openNotifications(page);
    const shortcut = button(panel, /^See request.*Galen/);
    await shortcut.click();
    await expect(button(pane(page), /^Accept Galen/)).toBeFocused();
    await page.goBack();
    await expect(pane(page)).toHaveCount(0);
    await expect(shortcut).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(button(pane(page), /^Accept Galen/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pane(page)).toHaveCount(0);
    await expect(shortcut).toBeFocused();
  });

  test('returns to the profile action that opened the sent request', async ({ page, context }) => {
    await social(context, page, 'empty');
    const directory = await openMenu(page, 'Gladiators');
    const row = button(directory, 'Profile: Lucilla');
    await row.click();
    await button(profile(page), 'Add friend').click();
    const sent = button(profile(page), 'Friend request sent');
    await sent.click();
    await expect(button(pane(page), /^Cancel request.*Lucilla/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(pane(page)).toHaveCount(0);
    await expect(sent).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(row).toBeFocused();
  });

  test('confirms block and then unblocks from Blocked players', async ({ page, context }) => {
    const { sends } = await social(context, page);
    await openFriends(page);
    await button(pane(page), 'Manage Cassia').click();
    await button(pane(page), 'Block player').click();
    await expect(pane(page).getByText('Block Cassia?', { exact: true })).toBeVisible();
    await expect(pane(page).getByText('You won’t get friend requests or spar invites from this player.', { exact: true })).toBeVisible();
    await button(pane(page), 'Block player').click();
    const blocked = page.getByRole('dialog', { name: 'Blocked players', exact: true });
    await button(blocked, /^Unblock.*Cassia/).click();
    await expect(blocked.getByText('No blocked players.', { exact: true })).toBeVisible();
    await page.goBack();
    await expect(pane(page).getByText('No friends yet.', { exact: true })).toBeVisible();
    expect(sends.map(({ kind, targetGladiatorId }) => ({ kind, targetGladiatorId }))).toEqual([
      { kind: 'block-player', targetGladiatorId: CASSIA.gladiatorId },
      { kind: 'unblock-player', targetGladiatorId: CASSIA.gladiatorId },
    ]);
  });

  // Patch 2.0.2 (easier friends): Add friend on every card, wherever it was opened; a note for a new friend request; Friends on My gladiator.
  test('add_friend_on_every_profile_card: the camp, Arena standings and the Marketplace seller band, never your own or a bot team\'s', async ({ page, context }, info) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const standings: StandingsPage = { league: 'bronze', seasonId: '3', archived: false, nextCursor: null,
      rows: [standing(1, { gladiatorId: ownerFixture.gladiatorId, name: ownerFixture.name }), standing(2, LUCILLA)] };
    const state = await social(context, page, 'empty', { actors: inCamp, standings: [standings], market: [spearOf(GALEN)] });

    // The camp: a human's card offers Add friend; the bot team's card offers none.
    await clickInCamp(page, CASSIA.gladiatorId);
    await expect(button(card(page, 'Cassia'), 'Add friend')).toBeVisible();
    await captureTaskShot(page, `task-11-camp-card-${info.project.name}.png`);
    await button(card(page, 'Cassia'), 'Close profile').click();
    await clickInCamp(page, GRIT.gladiatorId);
    const grit = card(page, 'Grit');
    await expect(button(grit, /Follow/)).toBeVisible();
    await expect(button(grit, 'Add friend')).toHaveCount(0);
    await button(grit, 'Close profile').click();

    // Arena standings: Lucilla's card offers Add friend; the player's own card offers none.
    const arena = await openMenu(page, 'Arena');
    await button(arena, 'Profile: Lucilla').click();
    await expect(button(card(page, 'Lucilla'), 'Add friend')).toBeVisible();
    await button(card(page, 'Lucilla'), 'Close profile').click();
    await button(arena, `Profile: ${ownerFixture.name}`).click();
    const own = card(page, ownerFixture.name);
    await expect(own.getByText('YOUR GLADIATOR', { exact: true })).toBeVisible();
    await expect(button(own, 'Add friend')).toHaveCount(0);
    await button(own, 'Close profile').click();

    // The Marketplace's seller band: the seller's card offers Add friend.
    const market = await openMenu(page, 'Marketplace');
    await button(market, 'View profile of Galen').click();
    await expect(button(card(page, 'Galen'), 'Add friend')).toBeVisible();

    // Neither the own card nor the bot's asked for a friend status (a development render may read a card's twice).
    expect([...new Set(state.profiles)]).toEqual([CASSIA.gladiatorId, LUCILLA.gladiatorId, GALEN.gladiatorId]);
    expect(state.sends).toEqual([]);
  });

  // The 2.0.2 film (5 Dec 2026): under the pointer the card's own hover rule painted a faint white over the yellow Add friend
  // button, so its dark text sat on the dark card.
  test('add_friend_hover_stays_readable: the yellow button keeps a solid, readable background under the pointer', async ({ page, context }, info) => {
    test.skip(info.project.name === 'mobile', 'Hover needs a pointer.');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await social(context, page, 'empty', { actors: inCamp });
    await clickInCamp(page, CASSIA.gladiatorId);
    const add = button(card(page, 'Cassia'), 'Add friend');
    await add.hover();
    const { color, background } = await add.evaluate(el => {
      const style = getComputedStyle(el);
      return { color: style.color, background: style.backgroundColor };
    });
    const parts = (value: string) => (value.match(/[\d.]+/g) ?? []).map(Number);
    const [red, green, blue, alpha = 1] = parts(background);
    expect(alpha).toBe(1);
    const luminance = ([r, g, b]: number[]) => {
      const [lr, lg, lb] = [r, g, b].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
      return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
    };
    const [light, dark] = [luminance(parts(color)), luminance([red, green, blue])].sort((a, b) => b - a);
    expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  test('new_request_after_load_shows_one_note:none for the requests there at load, one for a new one, and View opens it', async ({ page, context }, info) => {
    await page.clock.install();
    const state = await social(context, page, 'request');
    // The first read holds Galen's older request: it is counted in Messages, with no note.
    await expect(button(page, 'Messages, 1 new')).toBeVisible();
    await expect(note(page)).toHaveCount(1);
    await expect(note(page)).toBeEmpty();
    // The clock is held from here, so the note stays for the checks. Lucilla's request arrives; the next poll reads it.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    state.request(LATE_REQUEST, LUCILLA, AT + 5_000);
    await nextPoll(page);
    await expect(note(page).getByText('Lucilla sent you a friend request.', { exact: true })).toBeVisible();
    await expect(button(page, 'Messages, 2 new')).toBeVisible();
    // Another poll reads the same request (and a spar invite): still the one note, for Lucilla.
    state.inviteToSpar();
    await nextPoll(page);
    await expect(button(page, 'Messages, 3 new')).toBeVisible();
    await expect(note(page)).toHaveCount(1);
    await expect(note(page).getByText(/sent you a friend request/)).toHaveText('Lucilla sent you a friend request.');
    // View opens Friends on Requests at that request, and the note goes.
    await page.clock.resume();
    await captureTaskShot(page, `task-11-friend-note-${info.project.name}.png`);
    await button(note(page), 'View').click();
    await expect(pane(page).getByRole('tab', { name: 'Requests', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(button(pane(page), 'Accept Lucilla’s friend request')).toBeFocused();
    await expect(note(page)).toBeEmpty();
  });

  test('friend_note_focus: Close gives the focus to Messages; a note that runs out under the focus leaves it in the corner chip', async ({ page, context }) => {
    await page.clock.install();
    const state = await social(context, page, 'request');
    await expect(button(page, 'Messages, 1 new')).toBeVisible();
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
    state.request(LATE_REQUEST, LUCILLA, AT + 5_000);
    await nextPoll(page);
    // Close by keyboard: the note goes and Messages has the focus.
    await button(note(page), 'Close').focus();
    await page.keyboard.press('Enter');
    await expect(note(page)).toBeEmpty();
    await expect(button(page, 'Messages, 2 new')).toBeFocused();
    // The next request's note runs out (8 s) while View has the focus: the focus stays in the corner chip, not on the page.
    state.request('30000000-0000-4000-8000-000000000009', { gladiatorId: '30000000-0000-4000-8000-000000000010', name: 'Marcus' }, AT + 8_000);
    await nextPoll(page);
    await expect(note(page).getByText('Marcus sent you a friend request.', { exact: true })).toBeVisible();
    await button(note(page), 'View').focus();
    await page.clock.fastForward(8_000);
    await expect(note(page)).toBeEmpty();
    await expect(page.getByTestId('corner-chip').locator(':focus')).toHaveCount(1);
  });

  test('blocked_list_returns_to_a_camp_opened_card', async ({ page, context }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { sends } = await social(context, page, 'empty', { actors: inCamp });
    await clickInCamp(page, CASSIA.gladiatorId);
    const cassia = card(page, 'Cassia');
    await button(cassia, 'Block player').click();
    await button(page.getByRole('dialog', { name: 'Block Cassia?', exact: true }), 'Block player').click();
    const blocked = page.getByRole('dialog', { name: 'Blocked players', exact: true });
    await expect(blocked).toBeVisible();
    await page.goBack();
    await expect(blocked).toHaveCount(0);
    await expect(button(cassia, 'Unblock')).toBeVisible();
    expect(sends).toEqual([{ kind: 'block-player', targetGladiatorId: CASSIA.gladiatorId, operationId: expect.any(String) }]);
  });

  test('friends_button_on_my_gladiator: Overview › Friends opens the Friends list', async ({ page, context }, info) => {
    await social(context, page);
    const mine = await openMenu(page, 'My gladiator');
    await captureTaskShot(page, `task-11-my-gladiator-${info.project.name}.png`);
    await button(mine, 'Friends').click();
    await expect(pane(page)).toBeVisible();
    await expect(button(pane(page), 'Manage Cassia')).toBeVisible();
    // Closing Friends goes back to the Gladiators list, as it does from there.
    await page.keyboard.press('Escape');
    await expect(pane(page)).toHaveCount(0);
    await expect(button(page.getByRole('dialog', { name: 'Gladiators', exact: true }), 'Friends')).toBeFocused();
  });
});

// 2.0.4 part 2, Task 7: the Invitations filter of the Messages tab lists friend requests and spar invites with Accept and Decline.
test.describe('Invitations in Messages', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Social uses the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
  });
  const invitations = async (page: Page) => {
    await button(page, /^Messages(, \d+ new)?$/).click();
    const panel = page.getByTestId('messages-panel');
    const messages = panel.getByRole('tab', { name: /^Messages/ });
    if (await messages.getAttribute('aria-selected') !== 'true') await messages.click();
    await expect(panel.getByRole('group', { name: 'Filter messages', exact: true })).toBeVisible();
    return panel;
  };
  const filter = (panel: ReturnType<Page['getByTestId']>, id: string) => panel.locator(`[data-filter="${id}"]`);
  const galen = (panel: ReturnType<Page['getByTestId']>) => panel.locator('[data-invitation-row]').filter({ hasText: 'Galen' });
  const cassia = (panel: ReturnType<Page['getByTestId']>) => panel.locator('[data-invitation-row]').filter({ hasText: 'Cassia' });

  test('invitations_filter_lists_friend_and_spar_invites_with_accept_and_decline', async ({ page, context }) => {
    await social(context, page, 'request', { invite: true });
    const panel = await invitations(page);
    const group = panel.getByRole('group', { name: 'Filter messages', exact: true });
    await expect(group.getByRole('button')).toHaveText([/^All/, /^Admin/, /^Patch notes/, /^Receipts/, /^Invitations/]);
    await expect(group.getByRole('button', { name: /Player messages/ })).toHaveCount(0);
    await button(group, 'Invitations, 2 new').click();
    await expect(panel.locator('[data-invitation-row]')).toHaveCount(2);
    await expect(galen(panel)).toContainText('Galen sent you a friend request.');
    await expect(cassia(panel)).toContainText('Cassia invited you to spar.');
    for (const row of [galen(panel), cassia(panel)]) {
      await expect(button(row, /^Accept /)).toBeVisible();
      await expect(button(row, /^Decline /)).toBeVisible();
    }
    await expect(filter(panel, 'invitations')).toHaveAttribute('aria-pressed', 'true');
  });

  test('an invitation counts in Messages, not Notifications, and showing Messages clears it on the next read', async ({ page, context }) => {
    const { invitationMarks, request } = await social(context, page, 'request', { invite: true });
    await expect(button(page, 'Messages, 2 new')).toBeVisible();
    const panel = await invitations(page);
    // The mark goes to the newest invitation listed (the server's time, not the device's), and the badges drop on the next owner read.
    await expect.poll(() => invitationMarks).toEqual([AT]);
    await expect(button(page, 'Messages')).toBeVisible();
    await expect(panel.getByRole('tab', { name: 'Messages', exact: true })).toHaveAttribute('aria-selected', 'true');
    await expect(panel.getByRole('tab', { name: 'Notifications', exact: true })).toBeVisible();
    // The gold dots stay while the panel is open, and Mark all as read covers them with no second mark.
    const dots = panel.locator('[data-invitation-row] [data-unread-dot]');
    await expect(dots).toHaveCount(2);
    await expect(filter(panel, 'invitations')).toHaveAccessibleName('Invitations, 2 new');
    await button(panel, /^Mark all as read/).click();
    await expect(dots).toHaveCount(0);
    await expect(filter(panel, 'invitations')).toHaveAccessibleName('Invitations');
    expect(invitationMarks).toEqual([AT]);
    // Notifications › Social still lists them with their links, with no dot and no count.
    await panel.getByRole('tab', { name: 'Notifications', exact: true }).click();
    await filter(panel, 'social').click();
    await expect(button(panel, /^See request/)).toBeVisible();
    await expect(button(panel, /^See invite/)).toBeVisible();
    await expect(panel.locator('[data-notification] [data-unread-dot]')).toHaveCount(0);
    await expect(filter(panel, 'social')).toHaveAccessibleName('Social');
    await expect(panel.locator('[data-mark-notes]')).toBeDisabled();
    // A later invitation is new again.
    await panel.getByRole('button', { name: 'Close messages', exact: true }).click();
    request(LATE_REQUEST, LUCILLA, AT + 5_000);
    await page.reload();
    await expectOwnerShown(page, ownerFixture.name);
    await expect(button(page, 'Messages, 1 new')).toBeVisible();
  });

  test('accept_confirms_then_answers_and_keeps_the_row_focused', async ({ page, context }) => {
    const { sends } = await social(context, page, 'request', { invite: true });
    const panel = await invitations(page);
    await filter(panel, 'invitations').click();
    await button(galen(panel), 'Accept Galen’s friend request').click();
    await expect(galen(panel).getByText('Accept Galen’s friend request?', { exact: true })).toBeVisible();
    await expect(button(galen(panel), 'Cancel')).toBeVisible();
    const reread = page.waitForRequest(request => request.method() === 'POST' && (request.postData() ?? '').includes('"read-friends"') && (request.postData() ?? '').includes('"notifications"'));
    await button(galen(panel), 'Accept').click();
    expect(sends.filter(send => send.kind === 'respond-to-friend-request')).toEqual([
      { kind: 'respond-to-friend-request', requestId: REQUEST, decision: 'accept', operationId: expect.any(String) }]);
    await expect(panel.getByText('✓ Friends with Galen', { exact: true })).toBeFocused();
    await reread;
    await expect(galen(panel)).toHaveCount(1);
    await expect(panel.getByText('✓ Friends with Galen', { exact: true })).toBeFocused();
  });

  test('escape_on_the_confirm_cancels_it_and_the_panel_stays_open', async ({ page, context }) => {
    await social(context, page, 'request', { invite: true });
    const panel = await invitations(page);
    await filter(panel, 'invitations').click();
    await button(galen(panel), 'Accept Galen’s friend request').click();
    await expect(button(galen(panel), 'Cancel')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toBeVisible();
    await expect(galen(panel).locator('[data-invitation-confirm]')).toHaveCount(0);
    await expect(button(galen(panel), 'Accept Galen’s friend request')).toBeFocused();
  });

  test('a_failed_decline_resends_the_same_operation_id', async ({ page, context }) => {
    const { sends, failSave } = await social(context, page, 'request', { invite: true });
    const panel = await invitations(page);
    await filter(panel, 'invitations').click();
    failSave();
    await button(cassia(panel), /^Decline Cassia/).click();
    await button(cassia(panel), 'Decline').click();
    await expect(cassia(panel).getByText('Could not save. Try again.', { exact: true })).toBeVisible();
    await button(cassia(panel), 'Try again').click();
    await expect(cassia(panel).getByText('Declined', { exact: true })).toBeVisible();
    const declines = sends.filter(send => send.kind === 'respond-to-spar-invite');
    expect(declines).toHaveLength(2);
    expect(declines[0].operationId).toBe(declines[1].operationId);
  });

  test('an_invite_gone_in_the_background_moves_focus_to_the_filter', async ({ page, context }) => {
    await page.clock.install();
    const { expireRequest } = await social(context, page, 'request', { invite: true });
    const panel = await invitations(page);
    await filter(panel, 'invitations').click();
    await button(galen(panel), /^Accept Galen/).focus();
    expireRequest();
    await nextPoll(page);
    await expect(galen(panel)).toHaveCount(0);
    await expect(filter(panel, 'invitations')).toBeFocused();
  });

  test('social_filter_keeps_the_links_to_the_same_decisions', async ({ page, context }) => {
    await social(context, page, 'request', { invite: true });
    const panel = await openNotifications(page);
    await filter(panel, 'social').click();
    await expect(button(panel, /^See request/)).toBeVisible();
    await expect(button(panel, /^See invite/)).toBeVisible();
    await button(panel, /^See request/).click();
    await expect(pane(page).getByRole('tab', { name: 'Requests', exact: true })).toHaveAttribute('aria-selected', 'true');
  });

  test('focus_outside_the_panel_stays_put_when_an_invitation_leaves', async ({ page, context }) => {
    await page.clock.install();
    const { expireRequest } = await social(context, page, 'request', { invite: true });
    const panel = await invitations(page);
    await filter(panel, 'invitations').click();
    await button(galen(panel), /^Accept Galen/).focus();
    const outside = button(page, /^Messages(, \d+ new)?$/);
    await outside.focus();
    expireRequest();
    await nextPoll(page);
    await expect(galen(panel)).toHaveCount(0);
    await expect(outside).toBeFocused();
  });

  test('the_last_invitation_leaving_an_empty_list_focuses_the_selected_tab', async ({ page, context }) => {
    await page.clock.install();
    const { expireRequest } = await social(context, page, 'request');
    const panel = await invitations(page);
    await button(galen(panel), /^Accept Galen/).focus();
    expireRequest();
    await nextPoll(page);
    await expect(panel.locator('[data-invitation-row]')).toHaveCount(0);
    await expect(panel.getByRole('tab', { name: /^Messages/ })).toBeFocused();
  });
});
