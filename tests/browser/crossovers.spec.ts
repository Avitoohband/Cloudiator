import { expect, test, type BrowserContext, type Page } from './fixtures';
import { noHorizontalScroll } from './a11y-helpers';
import { SLOT_MS, SUPABASE_URL, routeLiveReads, seedSession, type LiveData } from './live-routes';
import { openMenu, quietArrivals } from './shell-helpers';
import { openSection } from './section-helpers';
import { ownerFixture, worldFixture } from '../fixtures/domain';

const sku = 'skin:copper-lantern';
const skin = 'copper-lantern';
const messageId = 35;
const eventId = 'lantern-vigil';
const orderId = '45509922-ed4f-4abc-947e-262f085a3f57';
const startMs = Date.UTC(2026, 11, 10);
const endMs = Date.UTC(2026, 11, 24);
const preview = 'Win expeditions to earn Vigil Keeper. Copper Lantern goes on sale when the event starts.';

type Phase = 'announced' | 'active' | 'ended';
type Order = { id: string; sku: typeof sku; status: 'pending' | 'paid' | 'expired'; createdAtMs: number; amountMinor: number;
  currency: 'USD'; paidAtMs: number | null; closedAtMs: number | null };
const pendingOrder: Order = { id: orderId, sku, status: 'pending', createdAtMs: endMs - 1000,
  amountMinor: 299, currency: 'USD', paidAtMs: null, closedAtMs: null };

async function setup(context: BrowserContext, initialPhase: Phase, options: { owned?: boolean; earned?: boolean; archivedOrder?: Order;
  activePause?: boolean; v4?: boolean; failReturnLookup?: boolean } = {}) {
  let phase = initialPhase;
  // Fails every return lookup until the test allows it: React's development double effect would otherwise spend a
  // single planned failure on a discarded request.
  let failReturnLookup = !!options.failReturnLookup;
  const now = () => phase === 'announced' ? startMs - 86_400_000 : phase === 'ended' ? endMs : startMs + 1000;
  const serverNowMs = now();
  const owner = structuredClone(ownerFixture);
  if (options.v4) owner.rulesVersion = 'v4';
  owner.inbox = { unread: 0, readIds: [messageId], sinceMs: startMs - 1_000_000_000, newNotifications: 0, notificationsSeenMs: 0 };
  if (options.owned) owner.looks = { banner: null, pet: null, skin, owned: [sku], bagSlotsBought: 0 };
  const activityId = 'af801cf2-db90-4e63-911b-c1a063a518d5', settledAtMs = serverNowMs - 1;
  if (options.earned) {
    owner.inbox.newNotifications = 1;
    owner.titles = [...owner.titles, { id: 'vigil-keeper', activityId, earnedAtMs: settledAtMs, detail: null, source: 'result' }];
  }
  const data: LiveData = {
    owner, world: { ...worldFixture, serverNowMs, slotIndex: Math.floor(serverNowMs / SLOT_MS) }, serverNowMs: now,
    rulesVersion: options.v4 ? 'v4' : 'v1',
    messages: [{ id: messageId, kind: 'admin', title: 'Lantern Vigil', preview, body: [{ p: preview }],
      action: 'open-event', publishedAtMs: startMs - 86_400_000 }],
    notifications: options.earned ? [{ expeditionId: 'woodland', summary: { activityId, resolvedKind: 'expedition', result: 'victory',
      success: true, receiptId: '57afcc27-b825-44d8-bf08-41c1603c7fd3', rewards: { money: 5, renown: 0, xp: 10,
        attributePoints: 0, items: [], overflowMoney: 0 }, settledAtMs, replayExpiry: { state: 'expired' } } }] : [],
    checkout: request => request.action === 'check' && request.orderId === orderId
      ? { ok: true, orderId, status: 'pending' } : { ok: false, code: 'invalid' },
  };
  await quietArrivals(context);
  await seedSession(context);
  const live = await routeLiveReads(context, data);
  // Opening Messages moves the notifications seen mark (`see-notifications`), as other specs answer it.
  await context.route(`${SUPABASE_URL}/functions/v1/game-command`, async route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.fallback();
    const body = request.postDataJSON() as { kind?: string; upToMs?: number } | null;
    if (body?.kind !== 'see-notifications') return route.fallback();
    return route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, json: { ok: true, value: { seenMs: body.upToMs } } });
  });
  await context.route(`${SUPABASE_URL}/functions/v1/crossovers**`, async route => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    const url = new URL(route.request().url()), target = url.searchParams.get('message_id');
    expect(route.request().method()).toBe('GET');
    const event = target === String(messageId) || (target === null && phase !== 'ended') ? {
      id: eventId, messageId, title: 'Lantern Vigil', preview, startMs, endMs, phase, checkoutOpen: phase === 'active' && !options.activePause,
      offers: [{ sku, amountMinor: 299, currency: 'USD', owned: !!options.owned }],
      titleId: 'vigil-keeper', days: options.earned ? 3 : 2, earned: !!options.earned,
    } : null;
    const returning = url.searchParams.get('order_id') === options.archivedOrder?.id;
    if (returning && failReturnLookup) {
      return route.fulfill({ status: 503, headers: { 'access-control-allow-origin': '*' }, json: { ok: false, code: 'unavailable' } });
    }
    return route.fulfill({
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' },
      json: { ok: true, value: { serverNowMs: now(), event, orders: options.archivedOrder && !returning ? [options.archivedOrder] : [],
        nextOrderCursor: null, returnOrder: returning ? options.archivedOrder : null } },
    });
  });
  return { ...live, setPhase: (next: Phase) => { phase = next; }, allowReturnLookup: () => { failReturnLookup = false; } };
}

async function eventMessage(page: Page) {
  await page.locator('[data-messages-button]').click();
  const panel = page.getByRole('region', { name: 'Messages', exact: true });
  // The panel opens on Notifications when a result is new (an earned title), so choose the Messages tab first.
  await panel.getByRole('tab', { name: 'Messages', exact: true }).click();
  await panel.getByRole('button', { name: /Lantern Vigil/ }).click();
  await panel.getByRole('button', { name: 'View event', exact: true }).click();
  return panel;
}

async function eventShop(page: Page) {
  return openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
}

test.describe('limited-time skins and titles', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Event cases use the development transport with routed ownership and orders.');
  test.beforeEach(async ({ page }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
  });

  test('previews Copper Lantern before checkout starts and displays the cosmetic disclaimer once per view', async ({ page, context }) => {
    const live = await setup(context, 'announced');
    await page.goto('/game/');
    const panel = await eventMessage(page);
    await expect(panel).toContainText('Starts 10 Dec at 00:00 UTC.');
    await expect(panel).toContainText('Win an expedition on 3 different game days during Lantern Vigil.');
    await panel.getByRole('button', { name: 'View event shop', exact: true }).click();
    const shop = page.getByRole('region', { name: 'Supporter shop', exact: true });
    await expect(shop).toContainText('Limited-time event');
    const opener = shop.getByRole('button', { name: 'Preview Copper Lantern', exact: true });
    const disclaimer = 'Looks only. No combat bonuses.';
    const sale = shop.getByRole('region', { name: 'Lantern Vigil', exact: true });
    await expect(opener).toBeVisible();
    await expect(sale.getByText(disclaimer, { exact: true })).toHaveCount(1);
    await opener.click();
    const art = page.getByRole('dialog', { name: 'Copper Lantern', exact: true });
    await expect(art.getByText(disclaimer, { exact: true })).toHaveCount(1);
    await expect(art.getByRole('button', { name: /Buy/ })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(art).toBeHidden();
    await expect(opener).toBeFocused();
    expect(live.checkouts).toEqual([]);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows the sale deadline and price, then opens the ordinary Schedule for free title progress', async ({ page, context }) => {
    const live = await setup(context, 'active');
    await page.goto('/game/');
    const shop = await eventShop(page);
    await expect(shop).toContainText('Ends 24 Dec at 00:00 UTC.');
    // Patch 2.0.2 polish (Avi, 4 Dec): the visible price reads as the shop's others; the Buy's name keeps USD for a screen reader.
    await expect(shop).toContainText('$2.99 · one time');
    expect(await shop.evaluate(element => (element as HTMLElement).innerText)).not.toContain('USD');
    const buy = shop.getByRole('button', { name: 'Buy Copper Lantern for $2.99 USD', exact: true });
    await expect(buy).toBeEnabled();
    if (await page.evaluate(() => window.innerWidth === 360)) expect((await buy.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await shop.getByRole('button', { name: 'View event', exact: true }).click();
    const panel = page.getByRole('region', { name: 'Messages', exact: true });
    await expect(panel).toContainText('2 of 3 game days');
    await panel.getByRole('button', { name: 'Open Schedule', exact: true }).click();
    await expect(page.getByRole('dialog', { name: 'Schedule', exact: true })).toBeVisible();
    expect(live.checkouts).toEqual([]);
  });

  test('opens a closed event from its message and keeps the already equipped skin in Looks', async ({ page, context }) => {
    await setup(context, 'ended', { owned: true, earned: true });
    await page.goto('/game/');
    const panel = await eventMessage(page);
    await expect(panel).toContainText('Lantern Vigil has ended.');
    await expect(panel).toContainText('You keep the skins you bought and the titles you earned.');
    await panel.getByRole('button', { name: 'View in Looks', exact: true }).click();
    const looks = page.getByRole('region', { name: 'Looks', exact: true });
    await expect(looks.getByRole('button', { name: 'Copper Lantern', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const shop = await eventShop(page);
    await expect(shop.getByRole('button', { name: 'Preview Copper Lantern', exact: true })).toHaveCount(0);
    await expect(shop.getByRole('button', { name: /Buy Copper Lantern/ })).toHaveCount(0);
  });

  test('announces an earned Vigil Keeper on its expedition result without automatically wearing it', async ({ page, context }) => {
    await setup(context, 'active', { earned: true });
    await page.goto('/game/');
    await page.locator('[data-messages-button]').click();
    const panel = page.getByRole('region', { name: 'Messages', exact: true });
    await panel.getByRole('tab', { name: /^Notifications/ }).click();
    await expect(panel).toContainText('New title: Vigil Keeper');
    await expect(panel.getByRole('button', { name: 'Wear Vigil Keeper', exact: true })).toHaveAttribute('aria-pressed', 'false');
  });

  test('shows Maximus under Dungeons with the depth-30 clear rule outside any active event', async ({ page, context }) => {
    await setup(context, 'ended', { v4: true });
    await page.goto('/game/');
    const owner = await openMenu(page, 'My gladiator');
    await owner.getByRole('button', { name: /^Title: .*\. Choose your title$/ }).click();
    const picker = page.getByRole('dialog', { name: 'Choose your title', exact: true });
    await picker.getByRole('button', { name: /^All ·/ }).click();
    await picker.getByRole('combobox', { name: 'Rows per page' }).selectOption('50');
    const maximus = picker.getByRole('group', { name: 'Dungeons', exact: true }).getByTestId('locked-title').filter({ hasText: 'Maximus' });
    await expect(maximus).toContainText('Clear The Deep at depth 30.');
    await expect(maximus).toContainText('Opens at level 30');
    await expect(picker.getByText('Vigil Keeper', { exact: true })).toHaveCount(0);
  });

  test('keeps a pending archived order reachable for a status-only check', async ({ page, context }) => {
    const live = await setup(context, 'ended', { archivedOrder: pendingOrder });
    await page.goto('/game/');
    const shop = await eventShop(page);
    const orders = shop.getByRole('region', { name: 'Recent event orders', exact: true });
    await expect(orders).toContainText('Payment is still being checked.');
    await orders.getByRole('button', { name: 'Check status', exact: true }).click();
    await expect.poll(() => live.checkouts).toEqual([{ action: 'check', orderId }]);
    await expect(shop.getByRole('button', { name: /Buy Copper Lantern/ })).toHaveCount(0);
  });

  test('finds the exact returned event order after close even when it is outside the recent page', async ({ page, context }) => {
    const live = await setup(context, 'ended', { archivedOrder: pendingOrder });
    await page.goto(`/game/?supporter=return&order=${orderId}`);
    const shop = page.getByRole('region', { name: 'Supporter shop', exact: true });
    await expect(shop.getByRole('region', { name: 'Recent event orders', exact: true })).toContainText('Payment is still being checked.');
    await expect.poll(() => live.checkouts).toEqual([{ action: 'check', orderId }]);
    await expect(shop).not.toContainText('This payment could not be found');
  });

  test('lets a timed-out exact payment lookup retry without saying the order was missing', async ({ page, context }) => {
    const live = await setup(context, 'ended', { archivedOrder: pendingOrder, failReturnLookup: true });
    await page.goto(`/game/?supporter=return&order=${orderId}`);
    const shop = page.getByRole('region', { name: 'Supporter shop', exact: true });
    const retry = shop.getByRole('button', { name: 'Try again', exact: true });
    await expect(retry).toBeVisible();
    await expect(shop).not.toContainText('This payment could not be found');
    expect(live.checkouts).toEqual([]);
    live.allowReturnLookup();
    await retry.click();
    await expect.poll(() => live.checkouts).toEqual([{ action: 'check', orderId }]);
  });

  test('keeps the existing payment receipt in Messages after the event sale ends', async ({ page, context }) => {
    await setup(context, 'ended', { owned: true, archivedOrder: { ...pendingOrder, status: 'paid', paidAtMs: endMs - 1000 } });
    await page.goto('/game/');
    await page.locator('[data-messages-button]').click();
    const messages = page.getByRole('region', { name: 'Messages', exact: true });
    await messages.getByRole('button', { name: /Receipt: Copper Lantern/ }).click();
    await expect(messages).toContainText('You paid $2.99 through PayPal');
  });

  for (const keepFocus of [false, true]) {
    test(keepFocus ? 'a closing sale leaves the player’s focus on the Supporter Banner’s Buy' : 'a focused buy action that closes moves focus to its status', async ({ page, context }) => {
      const live = await setup(context, 'active');
      await page.goto('/game/');
      const shop = await eventShop(page);
      const buy = shop.getByRole('button', { name: 'Buy Copper Lantern for $2.99 USD', exact: true });
      await buy.focus();
      // Patch 2.0.2: the coupon form is on its own tab; another control on Featured keeps the case's intent.
      const banner = shop.locator('[data-sku="supporter-banner"]').getByRole('button', { name: 'Buy for $2.99', exact: true });
      if (keepFocus) await banner.focus();
      live.setPhase('ended');
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
      const closed = shop.getByText('The event sale is closed.', { exact: true });
      await expect(closed).toBeVisible();
      await expect(buy).toHaveCount(0);
      await expect(keepFocus ? banner : closed).toBeFocused();
      expect(live.checkouts).toEqual([]);
    });
  }

  for (const preview of [false, true]) {
    test(preview ? 'leaves the closing skin preview at the sale status' : 'leaves the closing checkout confirmation at the sale status', async ({ page, context }) => {
      const live = await setup(context, 'active');
      await page.goto('/game/');
      const shop = await eventShop(page);
      await shop.getByRole('button', { name: preview ? 'Preview Copper Lantern' : 'Buy Copper Lantern for $2.99 USD', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: preview ? 'Copper Lantern' : 'Buy Copper Lantern', exact: true });
      await expect(dialog.getByRole('button', { name: preview ? 'Close' : 'Not now', exact: true })).toBeFocused();
      live.setPhase('ended');
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
      await expect(dialog).toHaveCount(0);
      await expect(shop.getByText('The event sale is closed.', { exact: true })).toBeFocused();
      expect(live.checkouts).toEqual([]);
    });
  }
});
