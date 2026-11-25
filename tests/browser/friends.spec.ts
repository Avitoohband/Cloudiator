import { readFileSync } from 'node:fs';
import type { BattleLog } from '@contracts/events';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals, touchLayout } from './shell-helpers';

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

async function social(context: BrowserContext, page: Page, initial: 'friend' | 'invite' | 'request' | 'empty' | 'many' = 'friend') {
  await seedSession(context);
  const actors = [CASSIA, LUCILLA, GALEN].map(player => ({ ...worldFixture.actors[0], ...player,
    ...(initial === 'invite' && player === CASSIA ? { looks: { banner: null, pet: null, skin: 'threadstep-ninja' as const } } : {}) }));
  const live = await routeLiveReads(context, { world: { ...worldFixture, actors: [...worldFixture.actors, ...actors] }, owner: ownerFixture });
  const sends: Record<string, unknown>[] = [];
  let cassia = initial === 'empty' ? '' : 'friend';
  let galen = initial === 'request' ? 'incoming-request' : '';
  let lucilla = 'available';
  let spar = initial === 'invite' ? 'incoming-spar' : '';
  let replayFail = false;
  let saveFail = false;
  let seenMs = ownerFixture.inbox?.notificationsSeenMs ?? 0;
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
        requests: [...(galen === 'incoming-request' ? [row(REQUEST, people.requests, galen)] : []),
          ...(lucilla === 'outgoing-request' ? [row(REQUEST, LUCILLA, lucilla)] : [])],
        spars: spar ? [row(SPAR, people.spars, spar)] : [],
        blocked: cassia === 'blocked' ? [row(CASSIA.gladiatorId, CASSIA, cassia)] : [],
        notifications: [...(galen === 'incoming-request' ? [row(REQUEST, GALEN, galen)] : []),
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
      live.setOwner({ ...ownerFixture, inbox: { ...ownerFixture.inbox!, notificationsSeenMs: seenMs } });
      return ok({ seenMs });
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
  return { sends, expireRequest: () => { galen = ''; }, failReplay: () => { replayFail = true; }, failSave: () => { saveFail = true; } };
}

const button = (scope: Page | ReturnType<Page['getByRole']>, name: string | RegExp) => scope.getByRole('button', { name, exact: typeof name === 'string' });
const pane = (page: Page) => page.getByRole('dialog', { name: 'Friends', exact: true });
const profile = (page: Page) => page.getByRole('dialog', { name: 'Profile: Lucilla', exact: true });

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
    await expect(directory).toBeVisible({ visible: !(await touchLayout(page)) });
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

  test('marks an incoming notification read, then accepts the still-open request', async ({ page, context }) => {
    await social(context, page, 'request');
    await expect(button(page, 'Messages, 1 new')).toBeVisible();
    const panel = await openNotifications(page);
    const shortcut = button(panel, /^See request.*Galen/);
    await expect(shortcut).toBeVisible();
    await button(panel, 'Mark all as read').click();
    await expect(shortcut).toBeVisible();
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
});
