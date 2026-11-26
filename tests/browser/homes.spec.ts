import { expect, test, type BrowserContext, type Page } from './fixtures';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { routeLiveReads, seedSession } from './live-routes';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import type { HomeOwner, HomeTier } from '@contracts/homes';

const friend = { id: '10000000-0000-4000-8000-000000000001', gladiatorId: '20000000-0000-4000-8000-000000000002', name: 'Galen' };
const inviteId = '30000000-0000-4000-8000-000000000003';
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const room = (page: Page) => page.getByRole('dialog', { name: 'Home', exact: true });
const button = (scope: Pick<Page, 'getByRole'>, name: string) => scope.getByRole('button', { name, exact: true });

async function setup(context: BrowserContext, page: Page, guest = false) {
  await seedSession(context);
  await quietArrivals(context);
  const live = await routeLiveReads(context, { owner: ownerFixture, world: worldFixture, rulesVersion: 'v3' });
  const calls: Record<string, unknown>[] = [];
  let tier: HomeTier = 0;
  let gold = 300;
  let revision = 0;
  let quoteRevision = 1;
  let allow = false;
  let revoked = false;
  let decline = false;
  let placed: HomeOwner['placements'] = [];
  let invited = false;
  let failure = false;
  const expiresAtMs = Date.now() + 48 * 60 * 60_000;
  await page.route('**/functions/v1/game-command', async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const body = route.request().postDataJSON() as Record<string, unknown>;
    const reply = (json: unknown, status = 200) => route.fulfill({ headers, json, status });
    if (body.kind === 'read-homes') {
      if (body.pane === 'owner') {
        const upgrades = [{ tier: 1 as const, gold: 0, spots: 2, quoteRevision },
          { tier: 2 as const, gold: 60, spots: 4, quoteRevision }, { tier: 3 as const, gold: 150, spots: 6, quoteRevision }];
        return reply({ ok: true, value: { tier, gold, revision, invitationsEnabled: allow, nextUpgrade: upgrades[tier] ?? null,
          earnedTrophyIds: ['wanderer', 'bloodied'], placements: placed,
          openInvites: invited ? [{ id: inviteId, name: friend.name, targetGladiatorId: friend.gladiatorId, expiresAtMs }] : [] } });
      }
      if (body.pane === 'visit') {
        calls.push(body);
        if (revoked || decline || body.targetId !== inviteId) return reply({ ok: false, code: 'not-found' }, 404);
        return reply({ ok: true, value: { tier: 3, hostName: friend.name, placements: [{ spot: 1, trophyId: 'wanderer' }], expiresAtMs, serverTimeMs: Date.now() } });
      }
      const sentAtMs = expiresAtMs - 48 * 60 * 60_000;
      return reply({ ok: true, value: {
        rows: guest && !decline && !revoked ? [{ id: inviteId, hostName: friend.name, sentAtMs, expiresAtMs }] : [], nextCursor: null,
        unread: { count: guest && !decline && !revoked ? 1 : 0, latestAtMs: guest ? sentAtMs : null },
      } });
    }
    if (body.kind === 'read-friends' && body.pane === 'friends') return reply({ ok: true, value: {
      rows: [{ id: friend.id, player: { name: friend.name, gladiatorId: friend.gladiatorId }, status: 'friend', createdAtMs: 1 }],
      nextCursor: null,
    } });
    if (body.kind === 'see-notifications') {
      const seenMs = Number(body.upToMs);
      live.setOwner({ ...ownerFixture, inbox: { ...ownerFixture.inbox!, notificationsSeenMs: seenMs } });
      return reply({ ok: true, value: { seenMs } });
    }
    if (typeof body.kind !== 'string' || !['build-home', 'upgrade-home', 'edit-home-trophy', 'set-home-invitations',
      'send-home-invite', 'revoke-home-invite', 'decline-home-invite'].includes(body.kind)) return route.fallback();
    calls.push(body);
    if (failure) { failure = false; return reply({ ok: false, code: 'unavailable' }, 503); }
    const success = (status: string) => reply({ ok: true, receiptId: inviteId, value: { status } });
    if (body.kind === 'build-home') { tier = 1; revision++; return success('built'); }
    if (body.kind === 'upgrade-home') {
      if (body.quoteRevision !== quoteRevision) return reply({ ok: false, code: 'conflict' }, 409);
      if (typeof body.expectedTier === 'number' && body.expectedTier + 1 === tier) return reply({ ok: true, value: { status: 'unchanged' } });
      if (body.expectedTier !== tier) return reply({ ok: false, code: 'conflict' }, 409);
      tier = tier === 1 ? 2 : 3;
      revision++;
      gold -= tier === 2 ? 60 : 150;
      return success('upgraded');
    }
    if (body.kind === 'edit-home-trophy') { placed = [{ spot: 1, trophyId: 'wanderer' }]; revision++; return success('placed'); }
    if (body.kind === 'set-home-invitations') { allow = Boolean(body.enabled); return success(allow ? 'opened' : 'closed'); }
    if (body.kind === 'send-home-invite') { invited = true; return success('invited'); }
    if (body.kind === 'decline-home-invite') { decline = true; return success('declined'); }
    invited = false;
    return success('revoked');
  });
  await page.goto('/game/');
  await expectOwnerShown(page, ownerFixture.name);
  return { calls, revoke: () => { revoked = true; }, fail: () => { failure = true; }, upgradeElsewhere: () => { tier = 2; revision++; gold -= 60; quoteRevision++; } };
}

test.describe('Homes and trophies', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Homes use development routed reads.');
  test.beforeEach(async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  });

  test('builds the free lodge, reuses an ambiguous operation and places an earned trophy', async ({ context, page }, info) => {
    const fixture = await setup(context, page);
    await openMenu(page, 'Home');
    const home = room(page);
    await expect(home.getByText('Home plot', { exact: true })).toBeVisible();
    await button(home, 'Build a lodge').click();
    fixture.fail();
    await button(home, 'Build lodge').click();
    await expect(home.getByText('Could not save. Try again.')).toBeVisible();
    await button(home, 'Try again').click();
    await expect(home.getByText('Lodge · 0 of 2 trophy spots')).toBeVisible();
    expect(fixture.calls[0].operationId).toBe(fixture.calls[1].operationId);
    await button(home, 'Preview upgrade').click();
    await button(home, 'Upgrade for 60 gold').click();
    await expect(home.getByText('Trophy room · 0 of 4 trophy spots')).toBeVisible();
    await button(home, 'Trophies').click();
    const spot = home.getByRole('button', { name: 'Spot 1', exact: true });
    if (info.project.name === 'mobile') expect((await spot.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await spot.click();
    await home.getByRole('button', { name: /Wayfarer’s pack/ }).click();
    expect(await home.getByRole('button', { name: /Troll King’s crown/ }).count()).toBe(0);
    await button(home, 'Place trophy').click();
    await expect(home.getByText('Trophy placed.')).toBeVisible();
    expect(fixture.calls.at(-1)).toMatchObject({ kind: 'edit-home-trophy', expectedRevision: 2, action: 'place', spot: 1, trophyId: 'wanderer' });
  });

  test('rejects a stale quote and displays the next price before allowing it', async ({ context, page }) => {
    const fixture = await setup(context, page);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'Build a lodge').click();
    await button(home, 'Build lodge').click();
    await button(home, 'Preview upgrade').click();
    fixture.upgradeElsewhere();
    await button(home, 'Upgrade for 60 gold').click();
    await expect(home.getByText('Your home changed. Check it and try again.')).toBeVisible();
    expect(fixture.calls.at(-1)).toMatchObject({ kind: 'upgrade-home', expectedTier: 1, quoteRevision: 1 });
    await expect(button(home, 'Upgrade for 150 gold')).toHaveCount(0);
    await button(home, 'Preview upgrade').click();
    await expect(button(home, 'Upgrade for 150 gold')).toBeVisible();
  });

  test('keeps the home private until a friend is explicitly invited and can revoke that grant', async ({ context, page }) => {
    const fixture = await setup(context, page);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'Build a lodge').click();
    await button(home, 'Build lodge').click();
    await expect(home.getByText('Lodge · 0 of 2 trophy spots')).toBeVisible();
    await button(home, 'Guests').click();
    await expect(home.getByText('Only you can open your home.')).toBeVisible();
    await button(home, 'Allow invitations').click();
    await button(home, 'Invite Galen').click();
    await expect(home.getByText('They can visit for 48 hours.')).toBeVisible();
    expect(fixture.calls.some(call => call.kind === 'send-home-invite')).toBe(false);
    await button(home, 'Send invitation').click();
    await expect(home.getByRole('status').getByText('Invitation sent.')).toBeVisible();
    expect(fixture.calls.at(-1)).toMatchObject({ kind: 'send-home-invite', targetGladiatorId: friend.gladiatorId });
    await button(home, 'End invite').click();
    await button(home, 'End invite').click();
    await expect(home.getByText('No open invitations.')).toBeVisible();
  });

  test('opens a read-only room from Notifications and drops it on authorization loss', async ({ context, page }) => {
    const fixture = await setup(context, page, true);
    await page.getByRole('button', { name: /^Messages(?:,|$)/ }).click();
    const notifications = page.getByRole('tab', { name: /^Notifications/ });
    if (await notifications.getAttribute('aria-selected') !== 'true') await notifications.click();
    await button(page, 'Open invitation').click();
    await button(page, 'Visit home').click();
    const home = page.getByRole('dialog', { name: 'Galen’s home' });
    await expect(home.getByText('You’re visiting.')).toBeVisible();
    await expect(home.getByRole('button', { name: 'Trophies', exact: true })).toHaveCount(0);
    await expect(home.getByText(/\d+ gold/)).toHaveCount(0);
    fixture.revoke();
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.getByText('This visit is no longer available.')).toBeVisible();
    await expect(page.getByTestId('home-room-art')).toHaveCount(0);
    expect(fixture.calls.filter(call => call.pane === 'visit')).toHaveLength(2);
  });
});
