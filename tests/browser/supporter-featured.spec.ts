// Patch 2.0.2 (Task 9): the featured Supporter shop. It opens on Featured (the Supporter Banner, then the Winter pass and the
// Christmas skins under Limited time), has a tab for each kind of item, and a Shop button on the menu rail opens it.
import { expect, test, type BrowserContext, type Page } from './fixtures';
import { SUPABASE_URL } from './live-routes';
import { chooserLayout, closeMenu, expectOwnerShown, menuDialog, openMenu, railMenus, revealRail } from './shell-helpers';
import { openSection, shownSection } from './section-helpers';
import { noHorizontalScroll } from './a11y-helpers';
import { openShopTab, shopTab, supporterFlow } from './supporter-helpers';

const DAY = 86_400_000;
/** Midday, 18 December 2026 (UTC): 13½ days before the Winter pass sale and the Christmas event end (31 December, end of day). */
const NOW = Date.UTC(2026, 11, 18, 12);
const END = Date.UTC(2027, 0, 1);
const iso = (time: number) => new Date(time).toISOString();
const answer = { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' } };
const CHRISTMAS = [['skin:saturnalia-reveler', 'Saturnalia Reveler'], ['skin:frostbell-legionary', 'Frostbell Legionary'],
  ['skin:yule-night-watch', 'Yule Night Watch']] as const;
const rewards = [
  { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
  { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' },
  { track: 'cosmetic', milestoneId: 'winter-supporter', requiredDays: 1, sku: 'winter-supporter' },
  { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
  { track: 'cosmetic', milestoneId: 'skin:frostbell-legionary', requiredDays: 14, sku: 'skin:frostbell-legionary' },
  { track: 'cosmetic', milestoneId: 'ember-hound', requiredDays: 21, sku: 'ember-hound' },
  { track: 'cosmetic', milestoneId: 'christmas-deer', requiredDays: 25, sku: 'christmas-deer' },
] as const;

/** The routed Supporter shop on 18 December: the catalog with every skin, an active Christmas event and the Winter pass on sale. */
async function featuredShop(context: BrowserContext, options: Parameters<typeof supporterFlow>[1] = {}) {
  const flow = await supporterFlow(context, { skins: true, now: NOW, ...options });
  let ended = false;
  await context.route(`${SUPABASE_URL}/functions/v1/crossovers**`, async route => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    const event = ended ? null : {
      id: 'christmas-2026', messageId: 50, title: 'Christmas', startMs: Date.UTC(2026, 11, 1), endMs: END, phase: 'active', checkoutOpen: true,
      preview: 'Three Christmas skins, on sale until 31 December. They come back next December, and you keep the ones you buy.',
      offers: CHRISTMAS.map(([sku]) => ({ sku, amountMinor: 299, currency: 'USD', owned: false })), titleId: null, days: null, earned: false,
    };
    return route.fulfill({ ...answer, json: { ok: true, value: { serverNowMs: ended ? END : NOW, event, orders: [], nextOrderCursor: null, returnOrder: null } } });
  });
  await context.route(`${SUPABASE_URL}/functions/v1/season-pass`, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ ...answer, status: 204 });
    const season = { id: '8ae63d62-4940-4501-b7c6-f160ba43a067', title: 'Winter pass', sku: 'season-pass-winter', startsAt: '2026-12-06T00:00:00.000Z',
      salesEndAt: iso(END), endsAt: iso(END + 2 * DAY), claimsEndAt: iso(END + 9 * DAY), amountMinor: 499, currency: 'USD', rewards };
    const progress = { claimedDays: 3, claimedToday: false, dayClaimable: true, access: 'none',
      rewards: rewards.map(reward => ({ ...reward, claimed: false, claimable: false })) };
    return route.fulfill({ ...answer, status: 200, json: { ok: true, value: { phase: 'sale', utcDay: iso(NOW).slice(0, 10), checkoutOpen: true,
      remainingDays: 15, season, progress } } });
  });
  return { ...flow, endEvent: () => { ended = true; } };
}

async function openShop(page: Page) {
  return openSection(await openMenu(page, 'Inventory and shops'), 'Supporter shop');
}
const region = (page: Page) => page.getByRole('region', { name: 'Supporter shop', exact: true });
const selected = (page: Page) => region(page).locator('[role="tab"][aria-selected="true"]');

/**
 * Polish round 2 (Avi, 4 Dec): the Winter pass offer under Limited time. Its five cosmetic rewards share one row under its art (as the
 * mockup's), the card has no reach lines (its Buy confirmation names the soonest reward still within reach), and on a desktop its own
 * height (the cards top-aligned for the measure) is no more than the skin cards' beside it, so the row stays as tall as the skins make
 * it. On the phone (one column) its touch targets stay 44 px and nothing scrolls sideways.
 */
async function passOfferFits(page: Page, phone: boolean) {
  const grid = region(page).locator('[data-limited-cards]');
  const offer = grid.locator('[data-season-product]');
  await expect(offer.getByRole('button', { name: 'Buy for $4.99', exact: true })).toBeVisible();
  expect(await offer.evaluate(element => (element as HTMLElement).innerText), 'no reach lines on the card').not.toContain('You can still');
  await offer.getByRole('button', { name: 'Buy for $4.99', exact: true }).click();
  const confirm = page.getByRole('dialog', { name: 'Buy Winter pass cosmetic track', exact: true });
  await expect(confirm).toContainText('You can still reach day 7.');
  await expect(confirm).toContainText('Out of reach now: Ember hound (day 21), Christmas deer (day 25).');
  await expect(confirm.getByText(/^You can still/), 'one line on what is within reach').toHaveCount(1);
  await confirm.getByRole('button', { name: 'Not now', exact: true }).click();
  await expect(confirm).toBeHidden();
  const rewards = offer.locator('[data-offer-rewards] > li');
  await expect(rewards).toHaveCount(5);
  const card = (await offer.boundingBox())!;
  const boxes = await rewards.evaluateAll(items => items.map(item => {
    const r = item.getBoundingClientRect(); return { top: Math.round(r.top), bottom: r.bottom, left: r.left, right: r.right };
  }));
  expect(new Set(boxes.map(box => box.top)).size, 'one row').toBe(1);
  for (const box of boxes) {
    expect(box.left, 'inside the card').toBeGreaterThanOrEqual(card.x);
    expect(box.right, 'inside the card').toBeLessThanOrEqual(card.x + card.width);
  }
  // Under the art and above the name, as the mockup draws it.
  const art = (await offer.locator('[data-pet-art="christmas-deer"]').boundingBox())!;
  const heading = (await offer.getByRole('heading').boundingBox())!;
  expect(boxes[0].top, 'under the art').toBeGreaterThanOrEqual(art.y + art.height - 1);
  expect(boxes[0].bottom, 'above the name').toBeLessThanOrEqual(heading.y + 1);
  if (phone) {
    for (const control of [offer.getByRole('button', { name: 'Buy for $4.99', exact: true }),
      offer.getByRole('button', { name: 'Open the Season pass', exact: true })]) expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);
    expect(await region(page).evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    return;
  }
  const heights = await grid.evaluate(element => {
    const row = element as HTMLElement;
    row.style.alignItems = 'start';
    const result = [...row.children].map(child => Math.round(child.getBoundingClientRect().height));
    row.style.alignItems = '';
    return result;
  });
  expect(heights).toHaveLength(4);
  expect(heights[0], `the pass offer beside the skins (${heights.join(', ')} px)`).toBeLessThanOrEqual(Math.max(...heights.slice(1)));
}

test.describe('the featured Supporter shop', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses the development transport with routed reads (shop, event and season pass).');

  test('shop_always_opens_on_featured', async ({ page, context }) => {
    await featuredShop(context); await page.goto('/game/');
    let menu = await openShop(page);
    await expect(selected(page)).toHaveText('Featured');
    await openShopTab(menu, 'Pets');
    await expect(region(page).getByRole('tabpanel')).toContainText('Camp dog');
    await closeMenu(page);
    menu = await openShop(page);
    await expect(selected(page)).toHaveText('Featured');
    await expect(shopTab(menu, 'Pets')).toHaveAttribute('aria-selected', 'false');
  });

  test('tabs_switch_with_keyboard', async ({ page, context }) => {
    await featuredShop(context); await page.goto('/game/');
    const menu = await openShop(page);
    await shopTab(menu, 'Featured').focus();
    await page.keyboard.press('ArrowRight');
    await expect(shopTab(menu, 'Skins')).toHaveAttribute('aria-selected', 'true');
    await expect(shopTab(menu, 'Skins')).toBeFocused();
    await expect(shopTab(menu, 'Featured')).toHaveAttribute('tabindex', '-1');
    await page.keyboard.press('End');
    await expect(shopTab(menu, 'Redeem a code')).toHaveAttribute('aria-selected', 'true');
    await expect(shopTab(menu, 'Redeem a code')).toBeFocused();
    await page.keyboard.press('Home');
    await expect(shopTab(menu, 'Featured')).toHaveAttribute('aria-selected', 'true');
    await expect(shopTab(menu, 'Featured')).toBeFocused();
    // The arrows move between the shop's tabs, never to another section of the menu.
    await expect(shownSection(menu)).toHaveText('Supporter shop');
  });

  test('limited_time_shows_pass_and_christmas_with_days_left', async ({ page, context }) => {
    const flow = await featuredShop(context); await page.goto('/game/');
    await openShop(page);
    const panel = region(page).getByRole('tabpanel');
    await expect(panel).toContainText('Limited time');
    await expect(panel).toContainText('On sale until 31 December. The Christmas skins come back next December.');
    await expect(panel).toContainText('13 days left');
    await expect(panel).toContainText('Season pass · until 31 Dec');
    await panel.getByRole('button', { name: 'Buy for $4.99', exact: true }).click();
    const pass = page.getByRole('dialog', { name: 'Buy Winter pass cosmetic track', exact: true });
    await expect(pass.getByRole('button', { name: 'Continue to PayPal', exact: true })).toBeVisible();
    await pass.getByRole('button', { name: 'Not now', exact: true }).click();
    await expect(pass).toBeHidden();
    await panel.getByRole('button', { name: 'Buy Saturnalia Reveler for $2.99 USD', exact: true }).click();
    const skin = page.getByRole('dialog', { name: 'Buy Saturnalia Reveler', exact: true });
    await expect(skin.getByRole('button', { name: 'Continue to PayPal', exact: true })).toBeVisible();
    await skin.getByRole('button', { name: 'Not now', exact: true }).click();
    expect(flow.live.checkouts).toEqual([]);
  });

  // Fix round 1 (the approved mockup): one row of four equal cards, the Winter pass first; the event's header above them.
  test('limited_time_is_one_row_of_four', async ({ page, context }, info) => {
    test.skip(info.project.name === 'mobile', 'The desktop layout (a phone shows one column).');
    await featuredShop(context); await page.goto('/game/');
    await openShop(page);
    const cards = region(page).locator('[data-limited-cards] > article');
    await expect(cards).toHaveCount(4);
    await expect(cards.first()).toHaveAttribute('data-sku', 'season-pass-winter');
    const boxes = await cards.evaluateAll(elements => elements.map(element => {
      const r = element.getBoundingClientRect(); return { top: Math.round(r.top), width: r.width };
    }));
    expect(new Set(boxes.map(box => box.top)).size, 'one row').toBe(1);
    const widths = boxes.map(box => box.width);
    expect(Math.max(...widths) - Math.min(...widths), 'equal widths').toBeLessThanOrEqual(1);
    const heading = await region(page).locator('[data-event-sale-heading]').boundingBox();
    expect(heading!.y + heading!.height, 'the event header is above the cards').toBeLessThanOrEqual(boxes[0].top);
  });

  // Polish round (Avi, 4 Dec: "Polish to match the mockup"): Buy above Preview, prices without USD, large figures and pets.
  test('cards_match_the_mockup_buy_first_no_usd_large_art', async ({ page, context }) => {
    await featuredShop(context); await page.goto('/game/');
    const menu = await openShop(page);
    const panel = region(page).getByRole('tabpanel');
    for (const tab of ['Featured', 'Skins']) {
      await openShopTab(menu, tab);
      const cards = panel.locator('article').filter({ has: page.getByRole('button', { name: /^Preview / }) });
      expect(await cards.count(), tab).toBeGreaterThanOrEqual(3);
      for (const card of await cards.all()) {
        const buy = await card.getByRole('button', { name: /^Buy .* for \$2\.99/ }).boundingBox();
        const preview = await card.getByRole('button', { name: /^Preview / }).boundingBox();
        expect(buy!.y + buy!.height, `${tab}: Buy above Preview`).toBeLessThanOrEqual(preview!.y);
        await expect(card).toContainText('$2.99 · one time');
        const figure = await card.locator('[data-skin-thumbnail] > div').boundingBox();
        expect(figure!.height, `${tab}: the figure at 128 px`).toBe(128);
      }
      // No "USD" anywhere a player reads (a screen reader still hears it on an event skin's Buy).
      expect(await panel.evaluate(element => (element as HTMLElement).innerText), tab).not.toContain('USD');
    }
    await openShopTab(menu, 'Featured');
    await expect(panel.getByRole('button', { name: 'Buy Saturnalia Reveler for $2.99 USD', exact: true })).toBeVisible();
    await expect(panel.locator('[data-season-product]')).toContainText('$4.99 · one time');
    await expect(panel.locator('[data-season-product] [data-pet-art="christmas-deer"]')).toBeVisible();
    await openShopTab(menu, 'Pets');
    for (const pet of ['camp-dog', 'christmas-deer']) {
      const art = panel.locator(`[data-pet-art="${pet}"]`);
      await expect(art).toBeVisible();
      expect((await art.boundingBox())!.height, pet).toBe(128);
    }
    // Polish round 2: the camp dog's card has no type line, as the mockup's.
    await expect(panel.locator('[data-sku="camp-dog"]')).not.toContainText('Pet · Cosmetic · Account-bound');
  });

  // Polish round 2 (Avi, 4 Dec: "Fix both"): the Winter pass offer at Large (this group) and at Large + Wide (the next).
  test('pass_offer_is_no_taller_than_the_skins_large', async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await featuredShop(context); await page.goto('/game/');
    await openShop(page);
    await passOfferFits(page, info.project.name === 'mobile');
  });

  test('skins_tab_lists_christmas_first_in_december', async ({ page, context }) => {
    const flow = await featuredShop(context); await page.goto('/game/');
    const menu = await openShopTab(await openShop(page), 'Skins');
    const panel = region(page).getByRole('tabpanel');
    await expect(panel.locator('article').first()).toHaveAttribute('data-sku', CHRISTMAS[0][0]);
    await expect(panel.getByRole('heading', { name: 'Christmas', exact: true })).toBeVisible();
    await expect(panel.getByText('December only · back next December', { exact: true })).toHaveCount(3);
    await expect(panel.getByRole('heading', { name: 'All year', exact: true })).toBeVisible();
    // The event ends and the read refreshes: its group goes, the skins sold all year stay.
    flow.endEvent();
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })));
    await expect(panel.getByRole('heading', { name: 'Christmas', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('button', { name: 'Preview Saturnalia Reveler', exact: true })).toHaveCount(0);
    await expect(panel.getByRole('heading', { name: 'All year', exact: true })).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Preview Ashroad Ronin', exact: true })).toBeVisible();
    await expect(shopTab(menu, 'Skins')).toHaveAttribute('aria-selected', 'true');
  });

  test('deer_button_opens_the_pass_offer', async ({ page, context }) => {
    await featuredShop(context); await page.goto('/game/');
    const menu = await openShopTab(await openShop(page), 'Pets');
    const deer = region(page).locator('[data-season-pet="christmas-deer"]');
    await expect(deer).toContainText('From the Winter pass');
    await expect(deer).toContainText('With the Winter pass ($4.99)');
    await expect(deer.getByRole('button', { name: /Buy/ })).toHaveCount(0);
    await deer.getByRole('button', { name: 'See the Winter pass', exact: true }).click();
    await expect(shopTab(menu, 'Featured')).toHaveAttribute('aria-selected', 'true');
    const heading = region(page).getByRole('heading', { name: 'Winter pass cosmetic track', exact: true });
    await expect(heading).toBeFocused();
    await expect(heading).toBeInViewport();
  });

  // The 2.0.2 film (5 Dec 2026): a player who owns the deer still saw the Winter pass price and "See the Winter pass" on Pets.
  test('deer_card_shows_owned_for_an_owner', async ({ page, context }) => {
    await featuredShop(context, { owned: ['christmas-deer'] }); await page.goto('/game/');
    await openShopTab(await openShop(page), 'Pets');
    const deer = region(page).locator('[data-season-pet="christmas-deer"]');
    await expect(deer.getByRole('button', { name: '✓ Owned', exact: true })).toBeDisabled();
    await expect(deer).not.toContainText('With the Winter pass ($4.99)');
    await expect(deer.getByRole('button', { name: 'See the Winter pass', exact: true })).toHaveCount(0);
    await deer.getByRole('button', { name: 'Choose it in My gladiator ›', exact: true }).click();
    await expect(shownSection(page.getByRole('dialog', { name: 'My gladiator', exact: true }))).toHaveText('Cosmetics');
  });

  // The 2.0.2 film (5 Dec 2026): "Open the Season pass" closed the menu but left the menu rail out over the camp.
  test('season_pass_link_puts_the_rail_away', async ({ page, context }) => {
    await featuredShop(context); await page.goto('/game/');
    await openShop(page);
    await region(page).getByRole('button', { name: 'Open the Season pass', exact: true }).click();
    await expect(menuDialog(page, 'Inventory and shops')).toBeHidden();
    if (await chooserLayout(page)) {
      // 2.0.4 part 3 (Decision 2): the chooser layout has no rail, only ☰; nothing of the navigation is left out: the Menu chooser is closed.
      await expect(page.getByTestId('menu-rail')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Menus', exact: true })).toHaveAttribute('aria-expanded', 'false');
    } else await expect(page.getByTestId('menu-rail')).toHaveAttribute('data-revealed', 'false');
  });

  test('bag_slots_shortcut_opens_bag_slots_tab', async ({ page, context }) => {
    await featuredShop(context); await page.goto('/game/');
    const menu = await openMenu(page, 'Inventory and shops');
    await menu.getByRole('button', { name: 'More bag slots ›', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    await expect(selected(page)).toHaveText('Bag slots');
    const panel = region(page).getByRole('tabpanel');
    await expect(panel).toContainText('Available renown 25');
    await expect(panel.locator('[data-sku="bag-slots"]').getByRole('button', { name: 'Buy for $1.99', exact: true })).toBeVisible();
  });

  test('paypal_return_lands_on_the_returned_items_tab', async ({ page, context }) => {
    const flow = await featuredShop(context, { sku: 'camp-dog', status: 'paid' });
    await page.goto(`/game/?supporter=return&order=${flow.orderId}`);
    const menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true });
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    await expect(selected(page)).toHaveText('Pets');
    const dog = region(page).locator('[data-sku="camp-dog"]');
    await expect(dog.getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible();
    await expect(dog).toContainText('✓ Payment confirmed: it is yours. A receipt is in your Messages.');
    await expect(page).toHaveURL(/\/game\/$/);
  });

  test('phone_tabs_wrap_and_targets_are_44px', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone layout.');
    await page.setViewportSize({ width: 360, height: 780 });
    await featuredShop(context); await page.goto('/game/');
    const menu = await openShop(page);
    const tabs = region(page).getByRole('tab');
    // 2.0.4 adds Weapon skins and Dyes.
    await expect(tabs).toHaveCount(8);
    const boxes = await tabs.evaluateAll(elements => elements.map(element => element.getBoundingClientRect()).map(r => ({ top: Math.round(r.top), height: r.height, right: r.right })));
    for (const box of boxes) expect(box.height).toBeGreaterThanOrEqual(44);
    expect(new Set(boxes.map(box => box.top)).size, 'the tabs wrap onto more than one row').toBeGreaterThan(1);
    for (const box of boxes) expect(box.right).toBeLessThanOrEqual(360);
    for (const name of ['Featured', 'Skins', 'Weapon skins', 'Dyes', 'Pets', 'Cosmetics', 'Bag slots', 'Redeem a code']) {
      await openShopTab(menu, name);
      expect(await noHorizontalScroll(page), name).toBe(true);
      expect(await region(page).evaluate(element => element.scrollWidth <= element.clientWidth), name).toBe(true);
    }
  });

  test('menu_shop_opens_featured', async ({ page, context }) => {
    const flow = await featuredShop(context); await page.goto('/game/');
    await expectOwnerShown(page, flow.owner.name);
    await revealRail(page);
    const labels = await railMenus(page).getByRole('button').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
    expect(labels.indexOf('Shop')).toBe(labels.indexOf('Inventory and shops') + 1);
    const shop = railMenus(page).getByRole('button', { name: 'Shop', exact: true });
    await expect(shop).toHaveAttribute('aria-controls', 'menu-inventory');
    await expect(shop).not.toHaveAttribute('aria-expanded');
    await expect(shop).toHaveAttribute('data-menu-icon', 'shop');
    await shop.click();
    const menu = menuDialog(page, 'Inventory and shops');
    await expect(menu).toBeVisible();
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    await expect(selected(page)).toHaveText('Featured');
    // A visitor (the signed-out fixture preview) has no Shop button.
    await page.goto('/game/?mode=fixture&as=visitor');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    await revealRail(page);
    await expect(railMenus(page).getByRole('button', { name: 'Marketplace', exact: true })).toBeVisible();
    await expect(railMenus(page).getByRole('button', { name: 'Shop', exact: true })).toHaveCount(0);
  });

  test('menu_shop_fits_the_phone_row', async ({ page, context }, info) => {
    test.skip(info.project.name !== 'mobile', 'The phone layout.');
    await page.setViewportSize({ width: 360, height: 780 });
    const flow = await featuredShop(context); await page.goto('/game/');
    await expectOwnerShown(page, flow.owner.name);
    await revealRail(page);
    const box = (label: string) => railMenus(page).getByRole('button', { name: label, exact: true }).evaluate(element => {
      const r = element.getBoundingClientRect(); return { top: r.top, height: r.height };
    });
    // 2.0.9: Activities, right after Schedule, moved Inventory and shops to the right column, so Shop (still right after it)
    // starts the next two-button row beside Marketplace. Shop shares its touch row with a neighbour, never a row of its own.
    const [shop, inventory, market] = [await box('Shop'), await box('Inventory and shops'), await box('Marketplace')];
    expect([inventory.top, market.top]).toContain(shop.top);
    expect(shop.height).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
});

test.describe('the featured Supporter shop at Large + Wide', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses the development transport with routed reads (shop, event and season pass).');
  test.use({ menuPrefs: { lists: 'pages', size: 'large', width: 'wide' } });

  test('pass_offer_is_no_taller_than_the_skins_wide', async ({ page, context }, info) => {
    test.skip(info.project.name === 'mobile', 'Wide is a desktop width (the phone runs in the Large group).');
    await featuredShop(context); await page.goto('/game/');
    await openShop(page);
    await passOfferFits(page, false);
  });
});
