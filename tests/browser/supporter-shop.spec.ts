import { test, expect } from './fixtures';
import { openShopTab, shopTab, supporterFlow } from './supporter-helpers';
import { menuDialog, openMenu, revealRail } from './shell-helpers';
import { openSection, sectionBar, sectionStrip, sectionTab, shownSection } from './section-helpers';
import { expectNamedControls, noHorizontalScroll, watchFocus, focusDrops } from './a11y-helpers';
import { SUPABASE_URL } from './live-routes';

test.describe('Supporter shop on routed owner reads', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Requires development transport; production refuses routed session setup.');

  test('section order, catalog prices, bag shortcut and 360px stacked cards', async ({ page, context }, info) => {
    await supporterFlow(context, { skins: true }); await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops'); await menu.getByRole('button', { name: 'More bag slots ›', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    const tabs = sectionStrip(menu).getByRole('tab');
    const forge = await sectionTab(menu, 'Forge').count();
    await expect(tabs).toHaveCount(forge ? 4 : 3); await expect(sectionBar(menu)).toContainText(forge ? '4 of 4' : '3 of 3');
    const shop = menu.getByRole('region', { name: 'Supporter shop', exact: true });
    // Patch 2.0.2: the bag shortcut opens Bag slots; each price is on its own tab.
    await expect(shopTab(menu, 'Bag slots')).toHaveAttribute('aria-selected', 'true');
    for (const [tab, price] of [['Bag slots', '$1.99'], ['Featured', '$2.99'], ['Pets', '$3.99']] as const) {
      await openShopTab(menu, tab); await expect(shop.getByRole('tabpanel').getByRole('button', { name: `Buy for ${price}`, exact: true })).toBeVisible();
    }
    await openShopTab(menu, 'Bag slots'); await expect(shop).toContainText('Not enough available renown (25)');
    expect(await noHorizontalScroll(page)).toBe(true);
    if (info.project.name === 'mobile') {
      // The three skins sold all year: one card under another at 360 px.
      await openShopTab(menu, 'Skins');
      const boxes = await shop.locator('[data-sku]').evaluateAll(elements => elements.map(element => { const r = element.getBoundingClientRect(); return { left: r.left, top: r.top, bottom: r.bottom }; }));
      expect(boxes[1].top).toBeGreaterThanOrEqual(boxes[0].bottom); expect(boxes[2].top).toBeGreaterThanOrEqual(boxes[1].bottom);
      await expect(shownSection(menu)).toHaveText('Supporter shop');
    }
  });

  test('confirmation traps keyboard focus and opens the approved PayPal URL in the same tab', async ({ page, context }) => {
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); await supporterFlow(context, { holdCreate: gate });
    await context.route('https://www.sandbox.paypal.com/**', async route => { await route.fulfill({ contentType: 'text/html', body: '<title>PayPal test page</title><h1>PayPal test page</h1>' }); });
    await page.goto('/game/'); const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await menu.getByRole('button', { name: 'Buy for $2.99', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Buy Supporter Banner', exact: true }); await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Not now', exact: true })).toBeFocused();
    for (let i = 0; i < 6; i++) { await page.keyboard.press('Tab'); expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true); }
    try { await dialog.getByRole('button', { name: 'Continue to PayPal', exact: true }).click({ noWaitAfter: true }); await expect(menu.getByText('Opening PayPal…', { exact: true }).first()).toBeVisible(); }
    finally { release(); }
    await page.waitForURL('https://www.sandbox.paypal.com/**'); expect(context.pages()).toHaveLength(1);
  });

  test('Tab reaches every purchase and coupon control', async ({ page, context }) => {
    await supporterFlow(context, { renown: 500 }); await watchFocus(page); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), shop = menu.getByRole('region', { name: 'Supporter shop', exact: true });
    // Patch 2.0.2: tab by tab; only the selected tab is a Tab stop (the arrows move between the tabs).
    for (const tab of ['Featured', 'Skins', 'Pets', 'Cosmetics', 'Bag slots', 'Redeem a code']) {
      await openShopTab(menu, tab);
      if (tab === 'Redeem a code') await shop.getByLabel('Coupon code', { exact: true }).fill('CAMP-2026-GIFT');
      await expectNamedControls(shop, 'Supporter shop');
      const controls = shop.locator('button:enabled:visible:not([tabindex="-1"]),input:visible'), count = await controls.count(), reached = new Set<number>();
      await controls.first().focus();
      for (let n = 0; n < count + 12; n++) {
        for (let index = 0; index < count; index++) if (await controls.nth(index).evaluate(element => element === document.activeElement)) reached.add(index);
        await page.keyboard.press('Tab');
      }
      expect(reached.size, tab).toBe(count);
    }
    expect(await focusDrops(page)).toEqual([]);
  });

  test('a failed refresh retries a renown purchase with the same operation, without buying twice', async ({ page, context }) => {
    const flow = await supporterFlow(context, { renown: 900 }); let failing = false;
    await context.route(`${SUPABASE_URL}/rest/v1/owner_state*`, route => failing
      ? route.fulfill({ status: 500, headers: { 'access-control-allow-origin': '*' }, contentType: 'application/json', body: '{"message":"unavailable"}' }) : route.fallback());
    await page.goto('/game/'); const menu = await openShopTab(await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), 'Bag slots');
    failing = true;
    async function buy() {
      await menu.getByRole('button', { name: 'Buy for 300 renown', exact: true }).click();
      await page.getByRole('dialog', { name: 'Buy +10 bag slots', exact: true }).getByRole('button', { name: 'Buy for 300 renown', exact: true }).click();
    }
    await buy(); await expect(menu.getByRole('alert')).toContainText('This request could not be confirmed. Retry the same request.');
    failing = false; await buy(); await expect(menu).toContainText('Bought 1 of 3: your bag has 70 slots.');
    const sent = flow.commands.filter(command => command.kind === 'buy-bag-slots'); expect(sent).toHaveLength(2);
    expect(new Set(sent.map(command => command.operationId)).size).toBe(1); expect(flow.owner.wallets.renown).toBe(600);
  });

  test('return clears provider query data, confirms, then shows Owned and the Looks shortcut', async ({ page, context }) => {
    const flow = await supporterFlow(context, { status: 'open' });
    await page.goto(`/game/?supporter=return&order=${flow.orderId}&token=PROVIDER&PayerID=PROVIDER`);
    const menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true });
    await expect(menu.getByText('Confirming your payment with PayPal…', { exact: true }).first()).toBeVisible();
    await expect(page).toHaveURL(/\/game\/$/); expect(flow.live.checkouts).toEqual([{ action: 'capture', orderId: flow.orderId }]);
    flow.setOrder('paid'); await expect(menu.getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible({ timeout: 15_000 });
    await menu.getByRole('button', { name: 'Choose it in My gladiator ›' }).click();
    await expect(shownSection(page.getByRole('dialog', { name: 'My gladiator', exact: true }))).toHaveText('Worn equipment');
  });

  for (const [status, text] of [['cancelled', 'Payment cancelled on PayPal. Nothing was charged.'], ['pending', 'PayPal is still checking this payment.'], ['failed', 'The payment did not go through, and nothing was charged.']] as const) {
    test(`${status} return shows its own outcome`, async ({ page, context }) => {
      const flow = await supporterFlow(context, { status }); await page.goto(`/game/?supporter=${status === 'cancelled' ? 'cancel' : 'return'}&order=${flow.orderId}&token=PROVIDER`);
      await expect(page.getByRole('region', { name: 'Supporter shop', exact: true })).toContainText(text); await expect(page).toHaveURL(/\/game\/$/);
    });
  }

  test('renown confirmation and coupon success/refusals keep the authoritative bag count', async ({ page, context }) => {
    const flow = await supporterFlow(context, { renown: 500 }); await page.goto('/game/');
    const menu = await openShopTab(await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop'), 'Bag slots');
    await menu.getByRole('button', { name: 'Buy for 300 renown', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Buy +10 bag slots', exact: true }); await expect(dialog).toContainText('300 renown from your available renown (500). Your bag grows from 60 to 70 slots.');
    await dialog.getByRole('button', { name: 'Buy for 300 renown', exact: true }).click(); await expect(menu).toContainText('Bought 1 of 3: your bag has 70 slots.');
    await openShopTab(menu, 'Redeem a code');
    await menu.getByLabel('Coupon code', { exact: true }).fill(' camp-2026-gift '); await menu.getByRole('button', { name: 'Redeem', exact: true }).click();
    await expect(menu).toContainText('Coupon redeemed: +10 bag slots. Your bag now has 80 slots.');
    await menu.getByLabel('Coupon code', { exact: true }).fill('CAMP-2026-GIFT'); await menu.getByRole('button', { name: 'Redeem', exact: true }).click();
    await expect(menu).toContainText('You already used this code.');
    await menu.getByLabel('Coupon code', { exact: true }).fill('INVALID-CODE'); await menu.getByRole('button', { name: 'Redeem', exact: true }).click();
    await expect(menu).toContainText('That code is not valid. Check it and try again.'); expect(flow.commands.some(command => command.kind === 'buy-bag-slots')).toBe(true);
  });

  test('paused PayPal still permits renown and coupons', async ({ page, context }) => {
    await supporterFlow(context, { paused: true, renown: 500 }); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await expect(menu).toContainText('PayPal checkout is paused for now. Renown and coupons still work.');
    await expect(menu.getByRole('button', { name: 'Buy for $2.99', exact: true })).toBeDisabled();
    await openShopTab(menu, 'Bag slots');
    await expect(menu.getByRole('button', { name: 'Buy for 300 renown', exact: true })).toBeEnabled();
    await openShopTab(menu, 'Redeem a code');
    await menu.getByLabel('Coupon code', { exact: true }).fill('CAMP-2026-GIFT'); await expect(menu.getByRole('button', { name: 'Redeem', exact: true })).toBeEnabled();
  });
});

test.describe('Supporter shop fixture preview', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Fixture previews are refused by production builds.');
  // 2.0.4 part 3 fix round 1 (Task 2 review, Important 1): the Shop entry opens Inventory and shops on its last section; on a narrow strip
  // its tab is in the tab row at once, with nothing clicked, hovered or focused in the row first (Playwright would scroll it into view).
  test('the Shop entry opens on the Supporter shop with its tab inside the tab row (360 × 780)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/?mode=fixture');
    await revealRail(page);
    await page.getByTestId('menu-rail').getByRole('button', { name: 'Shop', exact: true }).click();
    const menu = menuDialog(page, 'Inventory and shops');
    await expect(menu).toBeVisible();
    await expect(shownSection(menu)).toHaveText('Supporter shop', { timeout: 45_000 });
    await expect(sectionTab(menu, 'Supporter shop')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => sectionTab(menu, 'Supporter shop').evaluate(tab => {
      const row = tab.closest('[role="tablist"]')!.getBoundingClientRect(), box = tab.getBoundingClientRect();
      return box.left >= row.left - 0.5 && box.right <= row.right + 0.5;
    })).toBe(true);
  });
  test('shows seeded prices and refuses payment in the preview', async ({ page }) => {
    await page.goto('/game/?mode=fixture'); const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
    await menu.getByRole('button', { name: 'Buy for $2.99', exact: true }).click(); await expect(menu).toContainText('Paying is unavailable in this preview.');
  });
});
