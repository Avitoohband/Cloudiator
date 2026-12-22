import { expect, test, type BrowserContext, type Page } from './fixtures';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';

const LEADER = { gladiatorId: '94a1d277-0ac7-4e54-a767-5a3224b20781', name: 'Aster' };
const VARRO = { gladiatorId: '94a1d277-0ac7-4e54-a767-5a3224b20782', name: 'Varro', level: 15 };
const RUFUS = { gladiatorId: '94a1d277-0ac7-4e54-a767-5a3224b20783', name: 'Rufus', level: 4 };
const CASSIA = { gladiatorId: '94a1d277-0ac7-4e54-a767-5a3224b20788', name: 'Cassia', level: 13 };
const PARTY = '94a1d277-0ac7-4e54-a767-5a3224b20784';
const INVITE = '94a1d277-0ac7-4e54-a767-5a3224b20785';
const ACTIVITY = '94a1d277-0ac7-4e54-a767-5a3224b20786';
const SECOND_INVITE = '94a1d277-0ac7-4e54-a767-5a3224b20789';
const SLOT = Math.floor(worldFixture.serverNowMs / 14_400_000) * 3 + 1;
const NOW = SLOT * 4_800_000 - 120_000;

async function partyFlow(context: BrowserContext, page: Page, recipient = false) {
  await seedSession(context);
  const owner = { ...ownerFixture, ...(recipient ? { gladiatorId: VARRO.gladiatorId, name: VARRO.name } : {}),
    processedSlotIndex: SLOT - 1, currentActivity: null, progression: { ...ownerFixture.progression, level: 15 } };
  const live = await routeLiveReads(context, { owner, world: { ...worldFixture, serverNowMs: NOW, slotIndex: SLOT - 1 }, rulesVersion: 'v3' });
  type State = 'none' | 'pending' | 'accepted' | 'second-pending' | 'full' | 'cancelled' | 'expired' | 'preparing' | 'entering' | 'regrouped';
  let state: State = recipient ? 'pending' : 'none';
  let failNext = false;
  const sends: Record<string, unknown>[] = [];
  const members = (status: State) => [
    { gladiatorId: recipient ? LEADER.gladiatorId : owner.gladiatorId, name: LEADER.name, inviteId: '94a1d277-0ac7-4e54-a767-5a3224b20787', status: 'leader' },
    { gladiatorId: VARRO.gladiatorId, name: VARRO.name, inviteId: INVITE, status: status === 'pending' ? 'pending' : 'accepted' },
    ...(status === 'full' || status === 'second-pending' ? [{ gladiatorId: CASSIA.gladiatorId, name: CASSIA.name,
      inviteId: SECOND_INVITE, status: status === 'full' ? 'accepted' : 'pending' }] : []),
  ];
  const invite = { id: INVITE, partyId: PARTY, dungeonId: 'troll-hall', slotIndex: SLOT, version: 1, inviterName: LEADER.name, createdAtMs: NOW - 1_000 };
  const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const command = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (json: unknown, status = 200) => route.fulfill({ headers, json, status });
    if (command.kind === 'read-dungeon-parties') {
      if (command.targetId && state !== 'pending') return reply({ ok: false, code: 'expired' }, 409);
      const party = ['accepted', 'second-pending', 'full'].includes(state) || (state === 'pending' && !recipient)
        ? { id: PARTY, dungeonId: 'troll-hall', slotIndex: SLOT, version: state === 'full' ? 4 : state === 'second-pending' ? 3 : state === 'accepted' ? 2 : 1, members: members(state) } : null;
      const departure = !party && ['cancelled', 'preparing', 'entering', 'regrouped'].includes(state)
        ? { dungeonId: 'troll-hall', slotIndex: SLOT, status: state, activityId: state === 'entering' || state === 'regrouped' ? ACTIVITY : null } : null;
      return reply({ ok: true, value: { slotIndex: SLOT, party, departure, friends: recipient ? [] : [VARRO, CASSIA, RUFUS], invites: recipient && state === 'pending' ? [invite] : [] } });
    }
    if (command.kind === 'see-notifications') {
      const seenMs = Number(command.upToMs);
      live.setOwner({ ...owner, inbox: { ...owner.inbox!, notificationsSeenMs: seenMs } });
      return reply({ ok: true, value: { seenMs } });
    }
    if (typeof command.kind !== 'string' || !['create-dungeon-party', 'invite-to-dungeon-party', 'answer-dungeon-party-invite', 'cancel-dungeon-party'].includes(command.kind)) return route.fallback();
    sends.push(command);
    if (failNext) { failNext = false; return reply({ ok: false, code: 'unavailable' }, 503); }
    if (command.kind === 'create-dungeon-party') state = 'pending';
    else if (command.kind === 'invite-to-dungeon-party') state = 'second-pending';
    else if (command.kind === 'cancel-dungeon-party') state = 'cancelled';
    else state = command.decision === 'accept' ? 'accepted' : 'expired';
    return reply({ ok: true, receiptId: PARTY, value: { id: command.kind === 'invite-to-dungeon-party' ? SECOND_INVITE : INVITE,
      status: state === 'cancelled' ? 'cancelled' : state === 'accepted' ? 'accepted' : state === 'expired' ? 'closed' : 'pending' } });
  });
  await page.goto('/game/');
  await expectOwnerShown(page, owner.name);
  return { sends, fail: () => { failNext = true; }, set: (next: typeof state) => { state = next; }, live };
}

const dialog = (page: Page, name: string) => page.getByRole('dialog', { name, exact: true });
const button = (scope: Page | ReturnType<Page['getByRole']>, name: string) => scope.getByRole('button', { name, exact: true });
const visibleCopy = (scope: ReturnType<Page['getByRole']>, text: string) =>
  scope.getByText(text, { exact: true }).and(scope.locator('p:not([role="status"])'));
const checkForPartyUpdate = (page: Page) => page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });

test.describe('Choose your dungeon party', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Parties use the development routed transport.');
  test.beforeEach(async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await quietArrivals(context);
  });

  test('chooses from an unsaved dungeon, retries the same invite and returns focus to Schedule', async ({ page, context }, info) => {
    const flow = await partyFlow(context, page);
    const schedule = await openMenu(page, 'Schedule');
    const activity = schedule.getByLabel('afternoon activity');
    await activity.selectOption('dungeon:troll-hall');
    const opener = button(schedule, 'Choose party');
    await expect(schedule.getByText('Auto grouping', { exact: true })).toBeVisible();
    await opener.click();
    const picker = dialog(page, 'Choose party');
    await expect(picker.getByRole('heading', { name: 'Choose party' })).toBeFocused();
    await expect(picker.getByText('Level 12 needed', { exact: true })).toBeVisible();
    await expect(picker.getByText('For this run only. Your Regular schedule stays the same.', { exact: true })).toBeVisible();
    await expect(button(picker, 'Invite Rufus')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await opener.click();
    const send = button(picker, 'Invite Varro');
    if (info.project.name === 'mobile') {
      expect((await send.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      const box = await picker.boundingBox();
      expect(box?.x).toBe(0);
      expect(box?.width).toBe(360);
    } else {
      // 2.0.4 part 3 (Decision 1): at 1280 px the framed menu window leaves no side free for the picker, so it replaces the Schedule
      // panel while it is open (it sat beside the 380 px panel before), and Back to Schedule brings the panel back (below).
      await expect(schedule).toBeHidden();
    }
    flow.fail();
    await send.click();
    await expect(send).toBeFocused();
    await button(picker, 'Try again').click();
    const roster = dialog(page, 'Dungeon party');
    await expect(roster.getByText('Invite sent', { exact: true })).toBeVisible();
    expect(flow.sends).toEqual(Array(2).fill({ kind: 'create-dungeon-party', operationId: expect.any(String), dungeonId: 'troll-hall', slotIndex: SLOT, targetGladiatorId: VARRO.gladiatorId }));
    expect(flow.sends[0].operationId).toBe(flow.sends[1].operationId);
    await button(roster, 'Cancel party').click();
    // 2.0.6 Task 23: the party window asks before it cancels; the red button sends.
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel party', exact: true }).click();
    await expect(visibleCopy(roster, 'This party was cancelled. Your Regular schedule applies.')).toBeVisible();
    await roster.getByRole('button', { name: 'Back to Schedule', exact: true }).last().click();
    await expect(activity).toHaveValue('dungeon:troll-hall');
  });

  test('opens an invitation from Notifications and accepts without saving the Regular schedule', async ({ page, context }) => {
    const flow = await partyFlow(context, page, true);
    await page.getByRole('button', { name: /^Messages, 1 new$/ }).click();
    const messages = page.getByTestId('messages-panel');
    const notifications = messages.getByRole('tab', { name: /^Notifications/ });
    if (await notifications.getAttribute('aria-selected') !== 'true') await notifications.click();
    await button(messages, 'Dungeon invite').click();
    const invite = dialog(page, 'Dungeon invite');
    await expect(invite.getByText('Aster invited you to Troll Hall.', { exact: true })).toBeVisible();
    await expect(invite.getByText('40 base stamina', { exact: true })).toBeVisible();
    await expect(invite.getByText('Your Regular schedule stays the same.', { exact: true })).toBeVisible();
    await button(invite, 'Accept').click();
    await expect(visibleCopy(dialog(page, 'Dungeon party'), 'You’re in the party.')).toBeVisible();
    expect(flow.sends).toEqual([{ kind: 'answer-dungeon-party-invite', operationId: expect.any(String), inviteId: INVITE, expectedVersion: 1, decision: 'accept' }]);
  });

  test('invitations_party_accept_opens_the_existing_invite_card', async ({ page, context }) => {
    const flow = await partyFlow(context, page, true);
    await page.getByRole('button', { name: /^Messages, 1 new$/ }).click();
    const messages = page.getByTestId('messages-panel');
    const tab = messages.getByRole('tab', { name: /^Messages/ });
    if (await tab.getAttribute('aria-selected') !== 'true') await tab.click();
    await button(messages, 'Invitations, 1 new').click();
    await button(messages, 'Accept Aster’s party invite').click();
    const invite = dialog(page, 'Dungeon invite');
    await expect(invite.getByText('40 base stamina', { exact: true })).toBeVisible();
    expect(flow.sends).toEqual([]);
    await button(invite, 'Accept').click();
    await expect(visibleCopy(dialog(page, 'Dungeon party'), 'You’re in the party.')).toBeVisible();
    expect(flow.sends).toEqual([{ kind: 'answer-dungeon-party-invite', operationId: expect.any(String), inviteId: INVITE, expectedVersion: 1, decision: 'accept' }]);
  });

  test('rechecks a stale notification and shows the expired state', async ({ page, context }) => {
    const flow = await partyFlow(context, page, true);
    await page.getByRole('button', { name: /^Messages, 1 new$/ }).click();
    const messages = page.getByTestId('messages-panel');
    const notifications = messages.getByRole('tab', { name: /^Notifications/ });
    if (await notifications.getAttribute('aria-selected') !== 'true') await notifications.click();
    const invite = button(messages, 'Dungeon invite');
    await expect(invite).toBeVisible();
    flow.set('expired');
    await invite.click();
    const expired = dialog(page, 'Dungeon invite');
    await expect(visibleCopy(expired, 'This invite is no longer available.')).toBeVisible();
    await expect(button(expired, 'Accept')).toHaveCount(0);
    expect(flow.sends).toEqual([]);
  });

  test('waits for the committed assignment before opening the existing live viewer', async ({ page, context }) => {
    const flow = await partyFlow(context, page, true);
    const schedule = await openMenu(page, 'Schedule');
    await button(schedule, 'Dungeon invite').click();
    await button(dialog(page, 'Dungeon invite'), 'Accept').click();
    const roster = dialog(page, 'Dungeon party');
    await expect(visibleCopy(roster, 'You’re in the party.')).toBeVisible();
    flow.set('preparing');
    await checkForPartyUpdate(page);
    await expect(visibleCopy(roster, 'Getting your party ready…')).toBeVisible();
    await expect(button(roster, 'Watch live')).toHaveCount(0);
    flow.set('regrouped');
    await checkForPartyUpdate(page);
    await expect(visibleCopy(roster, 'Your party could not enter together. You joined automatic grouping.')).toBeVisible();
    await button(roster, 'Watch live').click();
    await expect(page).toHaveURL(new RegExp(`view=dungeon&activity=${ACTIVITY}`));
  });

  test('keeps a sent seat separate from accepted seats and enters a full party automatically', async ({ page, context }) => {
    const flow = await partyFlow(context, page);
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByLabel('afternoon activity').selectOption('dungeon:troll-hall');
    await button(schedule, 'Choose party').click();
    await button(dialog(page, 'Choose party'), 'Invite Varro').click();
    const roster = dialog(page, 'Dungeon party');
    await expect(roster.getByText('Invite sent', { exact: true })).toBeVisible();
    flow.set('accepted');
    await checkForPartyUpdate(page);
    await expect(roster.getByText('Accepted', { exact: true })).toBeVisible();
    await button(roster, 'Invite players').click();
    await button(dialog(page, 'Choose party'), 'Invite Cassia').click();
    await expect(roster.getByText('Invite sent', { exact: true })).toBeVisible();
    await expect(visibleCopy(roster, 'Party full')).toHaveCount(0);
    expect(flow.sends[1]).toEqual({ kind: 'invite-to-dungeon-party', operationId: expect.any(String), partyId: PARTY, expectedVersion: 2, targetGladiatorId: CASSIA.gladiatorId });
    flow.set('full');
    await checkForPartyUpdate(page);
    await expect(visibleCopy(roster, 'Party full')).toBeVisible();
    await expect(roster.getByText('Your party enters when the afternoon starts.')).toBeVisible();
    flow.set('entering');
    await checkForPartyUpdate(page);
    await expect(visibleCopy(roster, 'Your party is entering Troll Hall.')).toBeVisible();
    expect(flow.sends).toHaveLength(2);
  });

  test('declines in Schedule without replacing the afternoon choice', async ({ page, context }) => {
    const flow = await partyFlow(context, page, true);
    const schedule = await openMenu(page, 'Schedule');
    await button(schedule, 'Dungeon invite').click();
    const invite = dialog(page, 'Dungeon invite');
    await button(invite, 'Decline').click();
    await expect(visibleCopy(invite, 'Invite declined.')).toBeVisible();
    await invite.getByRole('button', { name: 'Back to Schedule' }).last().click();
    await expect(schedule.getByLabel('afternoon activity')).toHaveValue('expedition:woodland');
    expect(flow.sends).toEqual([{ kind: 'answer-dungeon-party-invite', operationId: expect.any(String), inviteId: INVITE, expectedVersion: 1, decision: 'decline' }]);
  });
});
