import { readFileSync } from 'node:fs';
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { worldToScreen } from '../../src/game/iso';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { routeLiveReads, seedSession } from './live-routes';
import { noHorizontalScroll } from './a11y-helpers';
import { expectOwnerShown, openMenu, quietArrivals } from './shell-helpers';
import type { HomeOwner, HomeTier } from '@contracts/homes';
import type { EarnedTitle } from '@contracts/reads';

const friend = { id: '10000000-0000-4000-8000-000000000001', gladiatorId: '20000000-0000-4000-8000-000000000002', name: 'Galen' };
const inviteId = '30000000-0000-4000-8000-000000000003';
const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const victorResult: EarnedTitle = { id: 'victor', earnedAtMs: Date.UTC(2026, 9, 9, 23, 20), activityId: 'tournament-1', source: 'result', detail: null };
const wandererHistory: EarnedTitle = { id: 'wanderer', earnedAtMs: Date.UTC(2026, 9, 10, 8, 0), activityId: null, source: 'history', detail: null };
const closeUp = (page: Page) => room(page).locator('section[role="dialog"]');
const room = (page: Page) => page.getByRole('dialog', { name: 'Home', exact: true });
const button = (scope: Pick<Page, 'getByRole'>, name: string) => scope.getByRole('button', { name, exact: true });

async function setup(context: BrowserContext, page: Page, guest = false) {
  await seedSession(context);
  await quietArrivals(context);
  const live = await routeLiveReads(context, { owner: { ...ownerFixture, titles: [victorResult, wandererHistory] }, world: worldFixture, rulesVersion: 'v3' });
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
          earnedTrophyIds: ['wanderer', 'bloodied', 'victor'], placements: placed,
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
    if (body.kind === 'edit-home-trophy') {
      placed = body.action === 'put-away' ? placed.filter(entry => entry.spot !== body.spot) : [{ spot: 1, trophyId: 'wanderer' }];
      revision++;
      return success(body.action === 'put-away' ? 'stored' : 'placed');
    }
    if (body.kind === 'set-home-invitations') { allow = Boolean(body.enabled); return success(allow ? 'opened' : 'closed'); }
    if (body.kind === 'send-home-invite') { invited = true; return success('invited'); }
    if (body.kind === 'decline-home-invite') { decline = true; return success('declined'); }
    invited = false;
    return success('revoked');
  });
  await page.goto('/game/');
  await expectOwnerShown(page, ownerFixture.name);
  return { calls, place: (next: HomeOwner['placements'], at: HomeTier = 3) => { placed = next; tier = at; revision++; }, revoke: () => { revoked = true; }, fail: () => { failure = true; }, upgradeElsewhere: () => { tier = 2; revision++; gold -= 60; quoteRevision++; } };
}

test.describe('Homes and trophies', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Homes use development routed reads.');
  test.beforeEach(async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
  });

  // 2.0.4 Meadow (Task 7): the house stands where the Meadow camp puts it; a tap on its drawn pixels opens Home. The camp fixture
  // (`?mode=fixture`) has no home gateway, so this runs on the routed live camp.
  test('opens Home from a tap on the house in the camp', async ({ context, page }) => {
    await setup(context, page);
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
    const manifest = readJson('public/assets/manifest.json');
    const { atlas: key, prop } = manifest.homes.entrance;
    const frame = readJson(`public/assets/${manifest.atlases[key].data}`).frames[prop.frame] as { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } };
    const image = decodePng(readFileSync(`public/assets/${manifest.atlases[key].image}`));
    const s = worldToScreen(prop.x, prop.y);
    let door: { x: number; y: number } | null = null;
    for (let y = frame.frame.h - 8; y > 0 && !door; y -= 1) for (let x = Math.floor(frame.frame.w / 2) - 10; x < frame.frame.w / 2 + 10 && !door; x += 1) {
      if (image.rgba[((frame.frame.y + y) * image.width + frame.frame.x + x) * 4 + 3] === 255) door = { x: s.x - frame.anchorPx.x + x, y: s.y - frame.anchorPx.y + y };
    }
    expect(door, 'the house has opaque pixels to tap').not.toBeNull();
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn((x / 32 + y / 16) / 2, (y / 16 - x / 32) / 2, 2), door!);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const { camera } = await page.evaluate(() => window.__cloudiatorCamp!.state()!);
    const box = (await page.locator('canvas').boundingBox())!;
    const at = { x: box.x + (door!.x - camera.worldView.x) * camera.zoom, y: box.y + (door!.y - camera.worldView.y) * camera.zoom };
    expect(await page.evaluate(p => document.elementFromPoint(p.x, p.y) instanceof HTMLCanvasElement, at)).toBe(true);
    if (await page.evaluate(() => matchMedia('(hover: none)').matches)) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    await expect(room(page)).toBeVisible();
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
    await home.getByRole('button', { name: /^Wayfarer’s pack/ }).click();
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

  test('trophy_closeup_from_the_room_art', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }, { spot: 2, trophyId: 'victor' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    const view = button(home, 'View Wayfarer’s pack');
    await view.click();
    const big = closeUp(page);
    await expect(big.getByText('Your trophies', { exact: true })).toBeVisible();
    await expect(big.getByRole('heading', { name: 'Wayfarer’s pack' })).toBeVisible();
    await expect(big.getByText('Aster · Won 10 expeditions.')).toBeVisible();
    await expect(big.getByText('Recorded from your history · 10 Oct 2026')).toBeVisible();
    await expect(big.getByText('Original win date unavailable.')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(big.getByRole('heading', { name: 'Victor’s cup' })).toBeVisible();
    await expect(big.getByText('Earned 9 Oct 2026 · 23:20 UTC')).toBeVisible();
    await expect(big.getByText('2 / 2', { exact: true })).toBeVisible();
    await page.keyboard.press('ArrowLeft');
    await expect(big.getByRole('heading', { name: 'Wayfarer’s pack' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(big).toHaveCount(0);
    await expect(room(page)).toBeVisible();
    await expect(view).toBeFocused();
  });

  test('trophy_closeup_put_away_targets_the_shown_trophy', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }, { spot: 2, trophyId: 'victor' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'Trophies').click();
    await button(home, 'View Victor’s cup').click();
    const big = closeUp(page);
    await expect(big.getByRole('heading', { name: 'Victor’s cup' })).toBeVisible();
    await button(big, '‹ Previous').click();
    await expect(big.getByRole('heading', { name: 'Arena pennant' })).toBeVisible();
    await button(big, 'Next ›').click();
    await expect(big.getByRole('heading', { name: 'Victor’s cup' })).toBeVisible();
    await button(big, 'Put away').click();
    await expect.poll(() => fixture.calls.filter(call => call.kind === 'edit-home-trophy')).toHaveLength(1);
    expect(fixture.calls.filter(call => call.kind === 'edit-home-trophy')[0]).toMatchObject({ spot: 2, action: 'put-away' });
    await expect(big.getByText('In storage', { exact: true })).toBeVisible();
    await expect(big.getByRole('heading', { name: 'Victor’s cup' })).toBeVisible();
  });

  test('trophy_closeup_shows_a_failed_put_away_and_keeps_keys_working', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }, { spot: 2, trophyId: 'victor' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    const view = button(home, 'View Wayfarer’s pack');
    await view.click();
    const big = closeUp(page);
    fixture.fail();
    await button(big, 'Put away').click();
    await expect(big.getByText('Could not save. Try again.')).toBeVisible();
    await button(big, 'Try again').click();
    await expect(big.getByRole('heading', { name: 'Victor’s cup' })).toBeVisible();
    await expect(big.getByText('Trophy put away.')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(big).toHaveCount(0);
    await expect(room(page)).toBeVisible();
  });

  test('trophy_closeup_of_a_stored_trophy_offers_place_trophy', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'Trophies').click();
    await button(home, 'View Victor’s cup').click();
    const big = closeUp(page);
    await expect(big.getByText('In storage', { exact: true })).toBeVisible();
    await expect(button(big, 'Place trophy')).toBeVisible();
    await expect(button(big, 'Move trophy')).toHaveCount(0);
  });

  test('trophy_closeup_move_and_place_keep_the_keyboard_focus', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'View Wayfarer’s pack').click();
    await button(closeUp(page), 'Move trophy').click();
    await expect(closeUp(page)).toHaveCount(0);
    await expect(button(home, 'Spot 1')).toBeFocused();
    await button(home, 'View Victor’s cup').click();
    await button(closeUp(page), 'Place trophy').click();
    await expect(closeUp(page)).toHaveCount(0);
    await expect(home.getByRole('heading', { name: 'Trophy spots' })).toBeFocused();
  });

  test('trophy_closeup_putting_away_the_last_placed_trophy_keeps_the_focus_in_the_menu', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'View Wayfarer’s pack').click();
    // A slow page keeps the tabs disabled (the save is still settling) when the close-up ends: the focus must wait for them, not for a frame.
    await (await context.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: 12 });
    await button(closeUp(page), 'Put away').click();
    await expect(closeUp(page)).toHaveCount(0);
    await expect(button(home, 'Room')).toBeFocused();
  });

  test('trophy_closeup_does_not_show_an_earlier_failure', async ({ context, page }) => {
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'Trophies').click();
    await button(home, 'Spot 1').click();
    fixture.fail();
    await button(home, 'Put away').click();
    await expect(home.getByText('Could not save. Try again.')).toBeVisible();
    await button(home, 'View Victor’s cup').click();
    const big = closeUp(page);
    await expect(big.getByRole('heading', { name: 'Victor’s cup' })).toBeVisible();
    await expect(big.getByText('Could not save. Try again.')).toHaveCount(0);
    await expect(button(big, 'Try again')).toHaveCount(0);
  });

  test('trophy_closeup_for_a_visitor_has_no_dates_or_actions', async ({ context, page }) => {
    await setup(context, page, true);
    await page.getByRole('button', { name: /^Messages(?:,|$)/ }).click();
    const notifications = page.getByRole('tab', { name: /^Notifications/ });
    if (await notifications.getAttribute('aria-selected') !== 'true') await notifications.click();
    await button(page, 'Open invitation').click();
    await button(page, 'Visit home').click();
    const home = page.getByRole('dialog', { name: 'Galen’s home' });
    await button(home, 'View Wayfarer’s pack').click();
    const big = home.locator('section[role="dialog"]');
    await expect(big.getByText('Galen’s home', { exact: true })).toBeVisible();
    await expect(big.getByRole('heading', { name: 'Wayfarer’s pack' })).toBeVisible();
    await expect(big.getByText('Galen · Won 10 expeditions.')).toBeVisible();
    await expect(big.getByText(/Earned|Recorded/)).toHaveCount(0);
    await expect(button(big, 'Put away')).toHaveCount(0);
    await expect(button(big, 'Move trophy')).toHaveCount(0);
  });

  test('trophy_closeup_fits_a_phone', async ({ context, page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Phone layout only.');
    const fixture = await setup(context, page);
    fixture.place([{ spot: 1, trophyId: 'wanderer' }, { spot: 2, trophyId: 'victor' }]);
    await openMenu(page, 'Home');
    const home = room(page);
    await button(home, 'Trophies').click();
    for (const name of ['View Wayfarer’s pack', 'View Victor’s cup']) expect((await button(home, name).boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await button(home, 'View Wayfarer’s pack').click();
    const big = closeUp(page);
    const art = big.locator('span[aria-hidden="true"]').first();
    expect((await art.boundingBox())?.width).toBe(216);
    expect(await noHorizontalScroll(page)).toBe(true);
    await expect(button(big, '‹ Previous')).toBeInViewport();
    await expect(button(big, 'Next ›')).toBeInViewport();
  });
});
