import { test, expect } from './fixtures';
import { openShopTab, shopTab, supporterFlow } from './supporter-helpers';
import { closeMenu, openMenu } from './shell-helpers';
import { openSection, shownSection } from './section-helpers';
import { watchSyncPoll } from './sync-poll';
import { SUPABASE_URL } from './live-routes';
import { LOOK_PREVIEW } from '../../src/features/character/look-change';

test.describe('payments UI review regressions', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Requires routed reads or the development fixture preview.');

  test('a return sends one capture across section switches and menu reopens', async ({ page, context }) => {
    const flow = await supporterFlow(context, { status: 'paid' });
    await page.goto(`/game/?supporter=return&order=${flow.orderId}`);
    let menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true });
    await expect(menu.getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible();
    await openSection(menu, 'Inventory'); await openSection(menu, 'Supporter shop');
    await expect(menu.getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible();
    await closeMenu(page); menu = await openMenu(page, 'Inventory and shops'); await openSection(menu, 'Supporter shop');
    await expect(menu.getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible();
    expect(flow.live.checkouts).toEqual([{ action: 'capture', orderId: flow.orderId }]);
  });
  for (const trigger of ['return', 'Looks link'] as const) test(`the Supporter section request from ${trigger} is used once`, async ({ page, context }) => {
    const flow = await supporterFlow(context, { status: trigger === 'return' ? 'failed' : undefined });
    await page.goto(trigger === 'return' ? `/game/?supporter=return&order=${flow.orderId}` : '/game/');
    if (trigger === 'Looks link') {
      const own = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
      await own.getByRole('button', { name: 'Supporter Banner: in the Supporter shop ›', exact: true }).click();
    }
    const menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true }); await expect(shownSection(menu)).toHaveText('Supporter shop');
    await closeMenu(page); const reopened = await openMenu(page, 'Inventory and shops'); await expect(shownSection(reopened)).toHaveText('Inventory');
  });

  test('bag confirmation belongs to its return visit and a later visit shows only Bought', async ({ page, context }) => {
    const flow = await supporterFlow(context, { sku: 'bag-slots', status: 'paid' }); flow.owner.looks!.bagSlotsBought = 1; flow.owner.inventoryCapacity = 70; flow.publish();
    await page.goto(`/game/?supporter=return&order=${flow.orderId}`);
    let menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true });
    await expect(shopTab(menu, 'Bag slots')).toHaveAttribute('aria-selected', 'true');
    await expect(menu.locator('[data-sku="bag-slots"]')).toContainText('✓ Payment confirmed: it is yours. A receipt is in your Messages.');
    await closeMenu(page); menu = await openShopTab(await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), 'Bag slots');
    const bag = menu.locator('[data-sku="bag-slots"]'); await expect(bag).toContainText('Bought 1 of 3: your bag has 70 slots.'); await expect(bag).not.toContainText('Payment confirmed');
  });

  test('shows a receipt line for paid ownership and omits it for a granted item', async ({ page, context }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    await supporterFlow(context, { status: 'paid', sku: 'supporter-banner', owned: ['camp-dog'] });
    await page.goto('/game/');
    const shop = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    const paid = shop.locator('[data-sku="supporter-banner"]');
    const granted = shop.locator('[data-sku="camp-dog"]');
    await expect(paid).toHaveAttribute('data-payment-state', 'owned');
    await expect(paid).toContainText('A receipt is in your Messages.');
    await openShopTab(shop, 'Pets');
    await expect(granted).toHaveAttribute('data-payment-state', 'owned');
    await expect(granted).not.toContainText('Payment confirmed');
    await expect(granted.getByRole('button', { name: /Owned/ })).toBeDisabled();
    await expect(granted.getByRole('button', { name: /Choose it in My gladiator/ })).toBeEnabled();
  });
  test('a review order shows the existing review notice with Buy disabled', async ({ page, context }) => {
    await supporterFlow(context, { status: 'review' }); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await expect(menu).toContainText('This payment needs a review. For help, use Send feedback in Messages.');
    await expect(menu.getByRole('button', { name: 'Buy for $2.99', exact: true })).toBeDisabled();
  });

  test('a saved Looks choice with a failed refresh is not reported as unsaved', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] }); let fail = false;
    await context.route(`${SUPABASE_URL}/rest/v1/owner_state*`, route => fail ? route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, body: '{}' }) : route.fallback());
    await page.goto('/game/'); const looks = (await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment')).getByRole('region', { name: 'Looks', exact: true });
    fail = true; await looks.getByRole('button', { name: 'Camp dog', exact: true }).click();
    await expect.poll(() => flow.commands.filter(command => command.kind === 'set-looks').length).toBe(1);
    await expect(looks).not.toHaveAttribute('aria-busy', 'true'); await expect(looks).not.toContainText('Your Looks could not be saved. Try again.'); fail = false;
  });
  test('Looks in fixture preview uses the existing preview notice', async ({ page }) => {
    await page.goto('/game/?mode=fixture'); const looks = (await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment')).getByRole('region', { name: 'Looks', exact: true });
    await looks.getByRole('group', { name: 'Banner', exact: true }).getByRole('button', { name: 'None', exact: true }).click();
    await expect(looks.getByRole('status')).toHaveText(LOOK_PREVIEW); await expect(looks).not.toContainText('Your Looks could not be saved.');
  });

  test('shop reads once on mount and reloads for changed entitlement values only', async ({ page, context }) => {
    const flow = await supporterFlow(context); await page.clock.install(); const sync = await watchSyncPoll(page); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    const count = () => flow.live.count('supporter_shop_v2');
    await expect(menu.getByRole('button', { name: 'Buy for $2.99', exact: true })).toBeVisible(); expect(count()).toBe(1);
    await openShopTab(menu, 'Bag slots');
    flow.owner.wallets.renown++; flow.publish(); await sync.nextSyncPoll(); await sync.idle();
    await expect(menu).toContainText('Available renown 26'); expect(count()).toBe(1);
    await openShopTab(menu, 'Pets'); expect(count()).toBe(1);
    flow.owner.looks!.owned.push('camp-dog'); flow.publish(); await sync.nextSyncPoll(); await sync.idle();
    await expect(menu.getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible(); expect(count()).toBe(2);
  });
  test('receipt reads do not repeat for unchanged owner values', async ({ page, context }) => {
    const flow = await supporterFlow(context, { status: 'paid' }); await page.clock.install(); const sync = await watchSyncPoll(page); await page.goto('/game/');
    await page.locator('[data-messages-button]').click(); const panel = page.getByRole('region', { name: 'Messages', exact: true });
    const count = () => flow.live.count('supporter_shop_v2');
    await expect(panel.locator('[data-message-row]')).toContainText('Receipt: Supporter Banner'); expect(count()).toBe(1);
    for (let n = 0; n < 2; n++) { flow.owner.wallets.renown++; flow.publish(); await sync.nextSyncPoll(); await sync.idle(); }
    expect(count()).toBe(1);
    flow.setOrder('refunded'); await sync.nextSyncPoll(); await sync.idle();
    await expect(panel.locator('[data-message-row]').filter({ hasText: 'Refund: Supporter Banner' })).toBeVisible(); expect(count()).toBe(2);
  });

  test('the cosmetic coupon shortcut opens Looks', async ({ page, context }) => {
    await supporterFlow(context, { couponSku: 'camp-dog' }); await page.goto('/game/');
    const shop = await openShopTab(await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), 'Redeem a code');
    await shop.getByLabel('Coupon code', { exact: true }).fill('CAMP-2026-GIFT'); await shop.getByRole('button', { name: 'Redeem', exact: true }).click();
    const result = shop.getByRole('status').filter({ hasText: 'Coupon redeemed: Camp dog.' }); await result.getByRole('button', { name: 'Choose it in My gladiator ›', exact: true }).click();
    const own = page.getByRole('dialog', { name: 'My gladiator', exact: true }); await expect(shownSection(own)).toHaveText('Worn equipment');
  });
  test('the renown dialog uses the routed catalog price and decorative laurels', async ({ page, context }) => {
    await supporterFlow(context, { renown: 800, renownPrice: 475 }); await page.goto('/game/');
    const menu = await openShopTab(await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), 'Bag slots');
    const buy = menu.getByRole('button', { name: 'Buy for 475 renown', exact: true }); await expect(buy.locator('[data-currency-icon="renown"]')).toBeVisible(); await buy.click();
    const dialog = page.getByRole('dialog', { name: 'Buy +10 bag slots', exact: true });
    await expect(dialog).toContainText('475 renown from your available renown (800). Your bag grows from 60 to 70 slots.');
    await dialog.getByRole('button', { name: 'Buy for 475 renown', exact: true }).click(); await expect(menu).toContainText('Bought 1 of 3: your bag has 70 slots.');
  });
  test('a persisted pageshow clears opening without another checkout command', async ({ page, context }) => {
    let release!: () => void; const holdCreate = new Promise<void>(resolve => { release = resolve; });
    await context.route('https://www.sandbox.paypal.com/**', route => route.fulfill({ contentType: 'text/html', body: '<title>PayPal test page</title>' }));
    const flow = await supporterFlow(context, { holdCreate }); await page.goto('/game/'); const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await menu.getByRole('button', { name: 'Buy for $2.99', exact: true }).click();
    const answered = page.waitForResponse(response => response.url().includes('/functions/v1/payment-checkout') && response.request().method() === 'POST');
    await page.getByRole('dialog', { name: 'Buy Supporter Banner', exact: true }).getByRole('button', { name: 'Continue to PayPal', exact: true }).click();
    try {
      await expect(menu.locator('[data-payment-spinner]')).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
      await expect(menu.getByRole('button', { name: 'Buy for $2.99', exact: true })).toBeEnabled();
    } finally { release(); }
    await (await answered).finished(); await expect(menu.getByRole('button', { name: 'Buy for $2.99', exact: true })).toBeEnabled();
    await expect(page).toHaveURL(/\/game\/$/); expect(flow.live.checkouts).toHaveLength(1);
  });
});
