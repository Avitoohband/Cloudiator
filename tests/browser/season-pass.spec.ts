import { cosmeticsPanel, openCosmetics, openSection, sectionTab, wornSlot } from './section-helpers';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { PAYMENT_CATALOG, SUPABASE_URL, emptyWorld, isPresence, routeLiveReads, seedSession } from './live-routes';
import { campReady, expectOwnerShown, openMenu } from './shell-helpers';
import { noHorizontalScroll } from './a11y-helpers';
import { watchSyncPoll } from './sync-poll';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import type { OrderStatus } from '../../supabase/functions/_shared/contracts/payments';
import type { SupporterShopRead } from '../../src/lib/api/payments';

const DAY = 86_400_000, START = Date.UTC(2026, 11, 1), END = START + 28 * DAY;
/** An early sale end (2.0.2): sales stop 5 days before the pass ends, not 2. */
const SALES_END_EARLY = END - 5 * DAY;
const id = 'c7f25250-fe5a-48a2-9d3d-7ce2b869131f';
const sku = 'season-pass-winter';
const iso = (time: number) => new Date(time).toISOString();
const rewards = [
  { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
  { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' },
  { track: 'cosmetic', milestoneId: 'winter-supporter', requiredDays: 1, sku: 'winter-supporter' },
  { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
  { track: 'cosmetic', milestoneId: 'skin:frostbell-legionary', requiredDays: 14, sku: 'skin:frostbell-legionary' },
  { track: 'cosmetic', milestoneId: 'ember-hound', requiredDays: 21, sku: 'ember-hound' },
  { track: 'cosmetic', milestoneId: 'christmas-deer', requiredDays: 25, sku: 'christmas-deer' },
];
const gift = (page: Page) => page.locator('[data-daily-reward-button]');
const panel = (page: Page) => page.locator('[data-daily-reward-panel]');
const tab = (page: Page, name: string) => panel(page).getByRole('tab', { name, exact: true });
const payPal = `${SUPABASE_URL}/season-paypal`;

async function setup(page: Page, options: { progress?: number; now?: number; visitor?: boolean; empty?: boolean; readError?: boolean;
  failDay?: boolean; dailyDone?: boolean; status?: OrderStatus; paused?: boolean; url?: string; name?: string; equipped?: boolean; earlySaleEnd?: boolean;
  /** The claim answers, but the owner read does not have the banner yet. */ staleClaim?: boolean;
  /** Winter Supporter (a title) is already claimed. */ titleClaimed?: boolean } = {}) {
  const context = page.context(), user = options.visitor ? null : await seedSession(context);
  const now = options.now ?? START + 6 * DAY, orderId = randomUUID(), nextDayAtMs = now + DAY;
  const owner = { ...structuredClone(ownerFixture), currentActivity: null, processedSlotIndex: Math.floor(now / 4_800_000) };
  if (options.name) owner.name = options.name;
  owner.inbox.notificationsSeenMs = now;
  owner.dailyReward = { day: 3, missed: false, nextDayAtMs, claimed: options.dailyDone
    ? { day: 3, nextDayAtMs, gold: 15, renown: 0, salvage: 0, salvageSoldFor: 0 } : null };
  owner.looks = { banner: null, pet: null, owned: [], bagSlotsBought: 0 };
  let claimedDays = options.progress ?? 6, claimedToday = false, failDay = options.failDay, readError = options.readError;
  let status = options.status;
  const catalog: SupporterShopRead['catalog'] = [...PAYMENT_CATALOG, { sku, amountMinor: 499, currency: 'USD', maxPerAccount: 1, renownPrice: null }];
  const payments = (): SupporterShopRead => ({ catalog, checkoutOpen: !options.paused, orders: status ? [
    { id: orderId, sku, status, amountMinor: 499, currency: 'USD', createdAtMs: now, paidAtMs: status === 'paid' ? now : null, closedAtMs: null },
  ] : [] });
  const claimed = new Set<string>();
  if (options.titleClaimed) claimed.add('winter-supporter');
  if (status === 'refunded') {
    claimed.add('oak-banner'); claimed.add('ember-banner'); owner.looks.owned = ['oak-banner'];
  }
  const world = emptyWorld(now);
  if (options.equipped) {
    ['oak-banner', 'ember-banner', 'ember-hound'].forEach(reward => claimed.add(reward));
    owner.looks = { banner: 'ember-banner', pet: 'ember-hound', owned: ['oak-banner', 'ember-banner', 'ember-hound'], bagSlotsBought: 0 };
    world.actors = [{ ...structuredClone(worldFixture.actors[0]), gladiatorId: owner.gladiatorId, name: owner.name,
      location: 'camp', activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null, visibleStage: null, resting: false,
      looks: { banner: 'ember-banner', pet: 'ember-hound' } }];
  }
  let returnUrl = '';
  const live = await routeLiveReads(context, { owner: user ? owner : null, ownerAccountId: user?.id, world,
    serverNowMs: () => now, payments: payments(), checkout: request => {
      if (request.action === 'create') {
        if (request.sku !== sku) return { ok: false, code: 'invalid' };
        returnUrl = new URL(`/game/?supporter=return&order=${orderId}&token=PROVIDER&PayerID=PROVIDER`, page.url()).href;
        setStatus('open');
        return { ok: true, orderId, status: 'open', approvalUrl: payPal };
      }
      if (request.orderId !== orderId) return { ok: false, code: 'not-found' };
      const next = request.action === 'capture' ? 'pending' : request.action === 'check' ? 'paid' : 'cancelled';
      setStatus(next);
      return { ok: true, orderId, status: next };
    } });
  function setStatus(next: OrderStatus) {
    status = next;
    live.setPayments(payments());
    if (next === 'refunded') {
      owner.looks = { banner: 'none', pet: null, owned: ['oak-banner'], bagSlotsBought: 0 };
      // A new revision triggers the owner read. Keep the old public actor to exercise the owner fallback during propagation.
      live.setOwner(structuredClone(owner));
      live.setWorld({ ...world, revision: `${world.revision}-refunded` });
    }
  }
  await context.route(payPal, route => route.fulfill({ contentType: 'text/html',
    body: `<a data-provider-return href="${returnUrl.replaceAll('&', '&amp;')}">Return to Cloudiator</a>` }));
  const commands: Record<string, unknown>[] = [];
  const requests: string[] = [];
  const answer = { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } };
  await context.route(`${SUPABASE_URL}/functions/v1/season-pass`, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ ...answer, status: 204 });
    const utcDay = iso(now).slice(0, 10);
    requests.push(utcDay);
    if (readError) return route.fulfill({ ...answer, status: 503, json: { message: 'Unavailable' } });
    const phase = now < (options.earlySaleEnd ? SALES_END_EARLY : END - 2 * DAY) ? 'sale' : now < END ? 'active' : now < END + 7 * DAY ? 'grace' : 'archived';
    const season = { id, title: 'Winter pass', sku, startsAt: iso(START), salesEndAt: iso(options.earlySaleEnd ? SALES_END_EARLY : END - 2 * DAY),
      endsAt: iso(END), claimsEndAt: iso(END + 7 * DAY), amountMinor: 499, currency: 'USD', rewards };
    const progress = user && { claimedDays, claimedToday, dayClaimable: now < END && !claimedToday,
      access: status === 'paid' ? 'active' : status === 'refunded' ? 'revoked' : 'none',
      rewards: rewards.map(reward => ({ ...reward, claimed: claimed.has(reward.milestoneId) && (reward.track === 'free' || status === 'paid'),
        claimable: phase !== 'archived' && (reward.track === 'free' || status === 'paid') && !claimed.has(reward.milestoneId)
          && reward.requiredDays <= claimedDays })) };
    return route.fulfill({ ...answer, status: 200, json: { ok: true, value: { phase: options.empty ? 'empty' : phase, utcDay,
      checkoutOpen: !options.paused, remainingDays: options.empty ? 0 : Math.max(0, (END - now) / DAY) - Number(claimedToday && now < END),
      season: options.empty ? null : season, progress: options.empty ? null : progress } } });
  });
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, route => {
    if (route.request().method() !== 'POST' || isPresence(route.request())) return route.fallback();
    const command = route.request().postDataJSON(); commands.push(command);
    const success = (value: unknown) => route.fulfill({ ...answer, status: 200, json: { ok: true, receiptId: command.operationId, value } });
    if (command.kind === 'claim-season-day') {
      if (failDay) { failDay = false; return route.fulfill({ ...answer, status: 503, json: { ok: false, code: 'unavailable' } }); }
      if (!claimedToday) { claimedDays++; claimedToday = true; }
      return success({ seasonId: id });
    }
    if (command.kind === 'claim-season-reward' && command.milestoneId === 'oak-banner') {
      claimed.add('oak-banner'); if (!options.staleClaim) { owner.looks!.owned = ['oak-banner']; live.setOwner(structuredClone(owner)); }
      return success({ seasonId: id, milestoneId: 'oak-banner' });
    }
    if (command.kind === 'set-looks' && (command.banner === 'oak-banner' || command.banner === 'none')) {
      owner.looks!.banner = command.banner; live.setOwner(structuredClone(owner));
      return success({ banner: command.banner, pet: command.pet });
    }
    return route.fallback();
  });
  await page.goto(options.url ?? '/game/');
  await campReady(page);
  if (user) await expectOwnerShown(page, owner.name);
  await expect.poll(() => requests.length).toBeGreaterThan(0);
  return { commands, owner, live, orderId, setStatus, allowRead: () => { readError = false; }, failRead: () => { readError = true; } };
}

test.describe('Season pass in the live camp', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses the development-only Supabase transport.');

  test('the single gift remembers the panel, retries the same claim and sends claimed rewards to Looks', async ({ page }) => {
    const server = await setup(page, { dailyDone: true, failDay: true });
    await expect(gift(page)).toHaveAccessibleName('Season pass ready to claim');
    await expect(gift(page).getByTestId('daily-reward-dot')).toBeVisible();
    await expect(panel(page)).toHaveCount(0);
    await gift(page).click();
    await expect(tab(page, 'Daily reward')).toHaveAttribute('aria-selected', 'true');
    await tab(page, 'Daily reward').focus();
    await page.keyboard.press('ArrowRight');
    await expect(tab(page, 'Season pass')).toHaveAttribute('aria-selected', 'true');
    await expect(panel(page)).toContainText('6 of 28 days claimed');
    const day = panel(page).getByRole('button', { name: 'Claim today' });
    await day.click();
    await expect(panel(page).getByRole('alert')).toHaveText('We couldn’t confirm your claim. Try again.');
    await expect(day).toBeFocused();
    await day.click();
    await expect(panel(page)).toContainText('7 of 28 days claimed');
    const dayCommands = server.commands.filter(command => command.kind === 'claim-season-day');
    expect(dayCommands).toHaveLength(2);
    expect(dayCommands[0]).toEqual({ kind: 'claim-season-day', gladiatorId: server.owner.gladiatorId, seasonId: id, operationId: expect.any(String) });
    expect(dayCommands[1]).toEqual(dayCommands[0]);
    await expect(gift(page).getByTestId('daily-reward-dot')).toBeVisible();
    await panel(page).getByRole('button', { name: 'Claim reward, Oak banner' }).click();
    await expect(gift(page).getByTestId('daily-reward-dot')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(gift(page)).toBeFocused();
    await gift(page).click();
    await expect(tab(page, 'Season pass')).toHaveAttribute('aria-selected', 'true');
    // 2.0.3 (idea 189): a claimed banner is worn and taken off from its row, then the line under the rewards leads to every look.
    const looksSent = () => server.commands.filter(command => command.kind === 'set-looks');
    // The outcome line is in the accessibility tree before its first text, so "Oak banner is on." is announced (final review).
    const outcome = panel(page).locator('[data-all-looks]').locator('xpath=preceding-sibling::p[1]');
    await expect(outcome).toHaveAttribute('role', 'status');
    expect(await outcome.evaluate(element => getComputedStyle(element).display)).not.toBe('none');
    await panel(page).getByRole('button', { name: 'Wear, Oak banner', exact: true }).click();
    await expect(panel(page).getByRole('button', { name: 'Take off, Oak banner', exact: true })).toBeVisible();
    await expect(panel(page).getByRole('status').filter({ hasText: 'Oak banner is on.' })).toBeVisible();
    expect(looksSent().at(-1)).toMatchObject({ banner: 'oak-banner' });
    await panel(page).getByRole('button', { name: 'Take off, Oak banner', exact: true }).click();
    await expect(panel(page).getByRole('button', { name: 'Wear, Oak banner', exact: true })).toBeVisible();
    await expect(panel(page).getByRole('status').filter({ hasText: 'Oak banner is off.' })).toBeVisible();
    expect(looksSent().at(-1)).toMatchObject({ banner: 'none' });
    expect(looksSent()).toHaveLength(2);
    await panel(page).getByRole('button', { name: 'All your banners, pets and skins: My gladiator › Cosmetics ›', exact: true }).click();
    const looks = cosmeticsPanel(page);
    await expect(looks).toBeVisible();
    await expect(looks.getByRole('heading', { name: 'Cosmetics', exact: true })).toBeFocused();
    await looks.getByRole('button', { name: 'Wear, Oak banner', exact: true }).click();
    await expect(wornSlot(looks, 'banner')).toContainText('Oak banner');
    expect(server.commands.some(command => command.kind === 'claim-daily-reward')).toBe(false);
  });

  test('a pending season order can be checked and returns to the unlocked track at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await setup(page, { progress: 13, now: START + 20 * DAY, status: 'pending' });
    await gift(page).click();
    await tab(page, 'Season pass').click();
    await panel(page).getByRole('tab', { name: 'Cosmetic track', exact: true }).click();
    await expect(panel(page)).toContainText('Sales end 27 December, 00:00 UTC');
    const product = panel(page).getByRole('button', { name: 'Get cosmetic track' });
    await product.click();
    await expect(panel(page)).toHaveCount(0);
    const shop = page.getByRole('region', { name: 'Supporter shop' });
    await expect(shop).toContainText('You can still reach day 21.');
    await expect(shop).toContainText('Payment pending. Check again in a moment.');
    await shop.getByRole('button', { name: 'Check payment' }).click();
    await expect(shop).toContainText('Cosmetic track unlocked.');
    await shop.getByRole('button', { name: 'Back to Season pass' }).click();
    await expect(panel(page).getByRole('button', { name: 'Claim reward, Ember banner' })).toBeVisible();
    await expect(panel(page).getByRole('tab', { name: 'Cosmetic track', exact: true })).toBeFocused();
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  // Patch 2.0.2 (SQL58): Winter Supporter (a title) at 1 and the Frostbell Legionary (a skin) at 14 join the cosmetic track.
  test('pass_lists_title_and_skin: the cosmetic track lists Winter Supporter 1, Ember banner 7, Frostbell Legionary 14, Ember hound 21 and Christmas deer 25', async ({ page }) => {
    await setup(page, { progress: 3 });
    await gift(page).click();
    await tab(page, 'Season pass').click();
    await tab(page, 'Cosmetic track').click();
    const rows = panel(page).getByRole('tabpanel', { name: 'Season pass', exact: true });
    const atlas = JSON.parse(readFileSync(new URL('../../public/assets/ui/icons.json', import.meta.url), 'utf8')) as
      { frames: Record<string, { frame: { x: number; y: number } }> };
    const cosmetic = [['winter-supporter', 'Winter Supporter', 1, 'winter-supporter'], ['ember-banner', 'Ember banner', 7, 'ember-banner'],
      ['skin:frostbell-legionary', 'Frostbell Legionary', 14, 'frostbell-legionary'], ['ember-hound', 'Ember hound', 21, 'ember-hound'],
      ['christmas-deer', 'Christmas deer', 25, 'christmas-deer']] as const;
    await expect(rows.locator('[data-season-reward]')).toHaveCount(cosmetic.length);
    for (const [index, [reward, name, day, icon]] of cosmetic.entries()) {
      const row = rows.locator('[data-season-reward]').nth(index);
      await expect(row).toHaveAttribute('data-season-reward', reward);
      await expect(row.getByText(name, { exact: true })).toBeVisible();
      await expect(row.getByText(`Day ${day}`, { exact: true })).toBeVisible();
      // Its own icon frame, drawn at 32 px (twice the atlas's 16).
      const art = row.locator(`[data-reward-icon="${icon}"]`);
      await expect(art).toBeVisible();
      const { x, y } = atlas.frames[icon].frame;
      await expect(art).toHaveCSS('background-position', `${-x * 2}px ${-y * 2}px`);
    }
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('an early sale end shows in the pass and checkout stays open before it', async ({ page }) => {
    await setup(page, { progress: 13, now: START + 20 * DAY, earlySaleEnd: true });
    await gift(page).click();
    await tab(page, 'Season pass').click();
    await tab(page, 'Cosmetic track').click();
    await expect(panel(page)).toContainText('Sales end 24 December, 00:00 UTC');
    await expect(panel(page).getByRole('button', { name: 'Get cosmetic track' })).toBeVisible();
  });

  test('the scrollable pass fits under wrapped corner controls at 360 px', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 455 });
    await setup(page, { name: 'Maximilian Wyrmward XIV' });
    await gift(page).click();
    await tab(page, 'Season pass').click();
    await tab(page, 'Cosmetic track').click();
    const chip = page.getByTestId('corner-chip');
    const openerBottom = await chip.evaluate(element => element.getBoundingClientRect().bottom);
    expect(openerBottom).toBeGreaterThan(82);
    const body = panel(page).getByRole('tabpanel', { name: 'Season pass', exact: true });
    const buy = body.getByRole('button', { name: 'Get cosmetic track' });
    await expect.poll(() => body.evaluate(element => element.scrollHeight - element.clientHeight)).toBeGreaterThan(0);
    await body.evaluate(element => { element.scrollTop = element.scrollHeight; });
    const card = (await panel(page).boundingBox())!;
    expect(card.y).toBeGreaterThanOrEqual(openerBottom);
    expect(card.y + card.height).toBeLessThanOrEqual(455 - 12);
    await expect(buy).toBeInViewport({ ratio: 1 });
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('real provider return resumes the seasonal article until verified payment', async ({ page }) => {
    const server = await setup(page, { progress: 7 });
    await gift(page).click();
    await tab(page, 'Season pass').click();
    await tab(page, 'Cosmetic track').click();
    await panel(page).getByRole('button', { name: 'Get cosmetic track' }).click();
    const shop = page.getByRole('region', { name: 'Supporter shop' });
    await shop.getByRole('button', { name: 'Continue to PayPal' }).click();
    await expect(page).toHaveURL(payPal);
    await page.locator('[data-provider-return]').click();
    await expect(page).toHaveURL(/\/game\/$/);
    const product = shop.getByRole('article', { name: 'Winter pass cosmetic track' });
    await expect(product).toContainText('Payment pending. Check again in a moment.');
    await expect(product.getByText('Cosmetic track unlocked.')).toHaveCount(0);
    expect(server.live.checkouts).toEqual([{ action: 'create', sku }, { action: 'capture', orderId: server.orderId }]);
    await product.getByRole('button', { name: 'Check payment' }).click();
    await expect(product).toContainText('Cosmetic track unlocked.');
    expect(server.live.checkouts.at(-1)).toEqual({ action: 'check', orderId: server.orderId });
    await product.getByRole('button', { name: 'Back to Season pass' }).click();
    await expect(panel(page).getByRole('button', { name: 'Claim reward, Ember banner' })).toBeVisible();
  });

  test('a live refund removes both equipped Ember Looks and the camp companion', async ({ page }) => {
    await page.clock.install();
    const sync = await watchSyncPoll(page);
    const server = await setup(page, { progress: 21, status: 'paid', equipped: true, now: START + 21 * DAY });
    const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
    await expect(wornSlot(looks, 'banner')).toContainText('Ember banner');
    await expect(wornSlot(looks, 'pet')).toContainText('Ember hound');
    const hound = () => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.some(pet => pet.frame.startsWith('pet-ember-hound/')) ?? false);
    await expect.poll(hound).toBe(true);
    await looks.getByRole('button', { name: /Open my Showoff card/ }).click();
    const showoff = page.locator('[data-showoff]');
    await expect(showoff.locator('[data-showoff-banner="ember-banner"]')).toBeVisible();
    await expect(showoff.locator('[data-showoff-pet="ember-hound"]')).toBeVisible();
    await showoff.getByRole('button', { name: 'Close' }).click();

    const ownerReads = server.live.count('owner_state');
    server.setStatus('refunded');
    await sync.nextSyncPoll();
    await expect.poll(() => server.live.count('owner_state')).toBeGreaterThan(ownerReads);
    await expect(wornSlot(looks, 'banner')).toContainText('None');
    await expect(wornSlot(looks, 'pet')).toContainText('None');
    await expect(looks.getByRole('button', { name: /^(Wear|Take off), Ember/ })).toHaveCount(0);
    await expect(looks.getByRole('button', { name: 'Wear, Oak banner', exact: true })).toBeVisible();
    await expect.poll(hound).toBe(false);
    await looks.getByRole('button', { name: /Open my Showoff card/ }).click();
    await expect(showoff.locator('[data-showoff-banner]')).toHaveCount(0);
    await expect(showoff.locator('[data-showoff-pet]')).toHaveCount(0);
  });

  // Patch 2.0.2: each shortcut opens the regular shop on the tab that holds its item (the banner on Featured, the dog on Pets).
  for (const [shortcut, tab] of [['Supporter Banner', 'Featured'], ['Camp dog', 'Pets']] as const) {
    test(`the ${shortcut} shortcut opens the regular shop during a pass sale`, async ({ page }) => {
      await setup(page);
      const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
      await looks.getByRole('button', { name: `${shortcut}: see it in the Supporter shop`, exact: true }).click();
      const shop = page.getByRole('region', { name: 'Supporter shop' });
      await expect(shop.getByRole('tab', { name: tab, exact: true })).toHaveAttribute('aria-selected', 'true');
      await expect(shop.getByRole('article', { name: shortcut, exact: true })).toBeVisible();
    });
  }

  test('the selected product keeps its details, retry and return after a refresh fails', async ({ page }) => {
    const server = await setup(page, { progress: 7 });
    await gift(page).click();
    await tab(page, 'Season pass').click();
    await tab(page, 'Cosmetic track').click();
    server.failRead();
    await panel(page).getByRole('button', { name: 'Get cosmetic track' }).click();
    const product = page.getByRole('article', { name: 'Winter pass cosmetic track' });
    await expect(product).toContainText('Couldn’t load the season pass. Try again.');
    await expect(product).toContainText('Sales end 27 December, 00:00 UTC');
    await expect(product).toContainText('Ember hound');
    await expect(product.getByRole('button', { name: 'Back to Season pass' })).toBeVisible();
    await expect(product.getByRole('button', { name: 'Continue to PayPal' })).toHaveCount(0);
    server.allowRead();
    await product.getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(product.getByRole('button', { name: 'Continue to PayPal' })).toBeVisible();
    await product.getByRole('button', { name: 'Back to Season pass' }).click();
    await expect(tab(page, 'Cosmetic track')).toHaveAttribute('aria-selected', 'true');
  });

  // Avi, 11 Dec 2026: "I still don't see my banner in my gear to wear it", with Winter Supporter claimed and Cosmetics empty. Winter
  // Supporter is a title: its claimed row offers Wear title, which opens My gladiator's title picker (nothing is sent).
  test('a claimed Winter Supporter offers Wear title, which opens the title picker', async ({ page }) => {
    const server = await setup(page, { status: 'paid', titleClaimed: true });
    await gift(page).click(); await tab(page, 'Season pass').click();
    await panel(page).getByRole('tab', { name: 'Cosmetic track', exact: true }).click();
    await expect(panel(page).getByRole('listitem').filter({ hasText: 'Winter Supporter' })).toContainText('✓ Claimed');
    await panel(page).getByRole('button', { name: 'Wear title, Winter Supporter', exact: true }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your title', exact: true });
    await expect(picker).toBeVisible();
    await expect(picker.getByRole('heading', { name: 'Choose your title', exact: true })).toBeFocused();
    expect(server.commands.filter(command => command.kind === 'wear-title')).toEqual([]);
  });

  test('a claim whose banner is not in the owner read yet keeps the focus on its row (small fixes)', async ({ page }) => {
    await setup(page, { progress: 7, staleClaim: true });
    await gift(page).click(); await tab(page, 'Season pass').click();
    await panel(page).getByRole('button', { name: 'Claim reward, Oak banner' }).focus();
    await page.keyboard.press('Enter');
    await expect(panel(page).locator('[data-season-result="oak-banner"]')).toBeFocused();
  });

  test('Wear\'s line clears on a track switch; Cosmetics asked for again keeps the focus on the tabs (small fixes)', async ({ page }) => {
    await setup(page, { progress: 7 });
    await gift(page).click(); await tab(page, 'Season pass').click();
    await panel(page).getByRole('button', { name: 'Claim reward, Oak banner' }).click();
    await panel(page).getByRole('button', { name: 'Wear, Oak banner', exact: true }).click();
    await expect(panel(page).getByRole('status').filter({ hasText: 'Oak banner is on.' })).toBeVisible();
    await tab(page, 'Cosmetic track').click();
    await tab(page, 'Free track').click();
    await expect(panel(page).getByText('Oak banner is on.')).toHaveCount(0);
    const allLooks = () => panel(page).getByRole('button', { name: 'All your banners, pets and skins: My gladiator › Cosmetics ›', exact: true });
    await allLooks().click();
    const looks = cosmeticsPanel(page);
    await expect(looks.getByRole('heading', { name: 'Cosmetics', exact: true })).toBeFocused();
    await gift(page).click(); await expect(tab(page, 'Season pass')).toHaveAttribute('aria-selected', 'true');
    await allLooks().click();
    await expect(looks.getByRole('heading', { name: 'Cosmetics', exact: true })).toBeFocused();
    // 2.0.4 part 3: a request already shown leaves the section tabs alone: away and back by the strip, the focus stays on the tab.
    const owner = page.getByRole('dialog', { name: 'My gladiator', exact: true });
    await sectionTab(owner, 'Worn equipment').click();
    await sectionTab(owner, 'Cosmetics').click();
    await expect(sectionTab(owner, 'Cosmetics')).toBeFocused();
  });

  test('grace permits earned rewards but the archived pass leaves them read-only', async ({ page }) => {
    await setup(page, { progress: 7, now: END, url: '/game/?season-pass' });
    await expect(panel(page)).toContainText('Season ended. Claim earned rewards by 5 January 2027, 00:00 UTC.');
    await expect(panel(page).getByRole('button', { name: 'Claim today' })).toHaveCount(0);
    await expect(panel(page).getByRole('button', { name: 'Claim reward, Oak banner' })).toBeVisible();
  });

  test('refunded paid looks are unavailable, with free Looks still present after grace', async ({ page }) => {
    await setup(page, { progress: 21, now: END + 7 * DAY, status: 'refunded', url: '/game/?season-pass' });
    await expect(panel(page)).toContainText('Season ended. Claims are closed.');
    await panel(page).getByRole('tab', { name: 'Cosmetic track', exact: true }).click();
    await expect(panel(page)).toContainText('Cosmetic track access removed after a refund or reversal.');
    await expect(panel(page).getByRole('button', { name: 'Claim reward, Ember banner' })).toHaveCount(0);
    await panel(page).getByRole('tab', { name: 'Free track', exact: true }).click();
    await panel(page).getByRole('button', { name: 'All your banners, pets and skins: My gladiator › Cosmetics ›', exact: true }).click();
    const looks = cosmeticsPanel(page);
    await expect(looks.getByRole('button', { name: 'Wear, Oak banner', exact: true })).toBeVisible();
    await expect(looks.getByRole('button', { name: /^(Wear|Take off), Ember banner/ })).toHaveCount(0);
  });

  test('a visitor previews the offered rewards and sign-in when checkout is paused', async ({ page }) => {
    await setup(page, { visitor: true, paused: true });
    const shop = await openMenu(page, 'Supporter shop');
    await expect(shop).toContainText('Winter pass cosmetic track');
    await expect(shop).toContainText('Ember hound');
    await expect(shop).toContainText('Checkout is paused.');
    await expect(shop).toContainText('Sign in to claim rewards.');
    await expect(shop.getByRole('button', { name: 'Sign in with Google', exact: true })).toBeVisible();
    await expect(shop.getByRole('button', { name: 'Continue to PayPal' })).toHaveCount(0);
  });

  test('a saved link shows empty and a failed read leaves Daily reward available', async ({ page }) => {
    const server = await setup(page, { readError: true, empty: true, url: '/game/?season-pass' });
    await expect(panel(page)).toContainText('Couldn’t load the season pass. Try again.');
    await tab(page, 'Daily reward').click();
    await expect(panel(page)).toContainText('Day 3 of 7');
    server.allowRead();
    await tab(page, 'Season pass').click();
    await panel(page).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(panel(page)).toContainText('No season pass right now.');
  });
});
