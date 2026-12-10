// 2.0.3 (idea 189, Avi's approved mockup 2026-12-10): Inventory's Cosmetics chip shows the owned banners, pets and skins as tiles, with
// Worn and New marks, a dashed tile to the shop and a card with Wear or Take off. Looks never show under All and use no bag slot.
import { test, expect, type Locator } from './fixtures';
import { shopTab, supporterFlow } from './supporter-helpers';
import { campReady, openMenu } from './shell-helpers';
import { cosmeticsPanel, openSection, shownSection } from './section-helpers';
import { contrastIssues, expectNamedControls, noHorizontalScroll } from './a11y-helpers';
import { watchSyncPoll } from './sync-poll';

const chips = (menu: Locator) => menu.getByRole('group', { name: 'Inventory filters', exact: true });
const cosmeticsChip = (menu: Locator) => chips(menu).getByRole('button', { name: /^Cosmetics/ });
const looksGrid = (menu: Locator) => menu.getByRole('group', { name: 'Your looks', exact: true });
const tileNames = (menu: Locator) => looksGrid(menu).locator('[data-look-tile]').evaluateAll(tiles => tiles.map(tile => tile.getAttribute('aria-label')));

test.describe('Inventory › Cosmetics chip (2.0.3)', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed owner reads.');

  test('shows owned looks only under Cosmetics, wears and takes off from the card, searches by name and fits a 360px phone', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { skins: true, owned: ['supporter-banner', 'camp-dog', 'skin:ashroad-ronin'] });
    flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    await expect(chips(menu).getByRole('button')).toHaveText(['All', 'Weapons', 'Armor', 'Materials', 'Potions', 'Cosmetics']);
    await expect(looksGrid(menu)).toHaveCount(0);
    await cosmeticsChip(menu).click();
    await expect(cosmeticsChip(menu)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => tileNames(menu)).toEqual(['Supporter Banner', 'Camp dog, worn', 'Ashroad Ronin']);
    await expect(menu.getByTestId('inventory-grid')).toHaveCount(0);
    await expect(looksGrid(menu).getByRole('button', { name: 'More looks in the shop ›', exact: true })).toBeVisible();
    await expect(menu.getByText('3 looks · looks use no bag slot', { exact: true })).toBeVisible();
    await expect(menu.locator('[data-pager]')).toHaveCount(0);

    const tile = looksGrid(menu).getByRole('button', { name: 'Ashroad Ronin', exact: true });
    await tile.click();
    const card = menu.locator('[data-look-card="ashroad-ronin"]');
    await expect(card).toBeVisible();
    await expect(card).toContainText('Skin · From the Supporter shop'); await expect(card).toContainText('No combat bonus · uses no bag slot');
    const wear = card.getByRole('button', { name: 'Wear, Ashroad Ronin', exact: true });
    await wear.click();
    await expect(card.getByRole('status')).toHaveText('Ashroad Ronin is on.');
    await expect(card.getByRole('button', { name: 'Take off, Ashroad Ronin', exact: true })).toBeVisible();
    await expect(card).toContainText('✓ Wearing');
    await expect(looksGrid(menu).locator('[data-look-tile="ashroad-ronin"]')).toHaveAttribute('aria-label', 'Ashroad Ronin, worn');
    await card.getByRole('button', { name: 'Take off, Ashroad Ronin', exact: true }).click();
    await expect(card.getByRole('status')).toHaveText('Ashroad Ronin is off.');
    await expect(card.getByRole('button', { name: 'Wear, Ashroad Ronin', exact: true })).toBeVisible();
    expect(flow.commands.filter(command => command.kind === 'set-looks')).toEqual([
      { kind: 'set-looks', operationId: expect.any(String), skin: 'ashroad-ronin' },
      { kind: 'set-looks', operationId: expect.any(String), skin: null },
    ]);
    // Another tile's card does not repeat this card's outcome.
    if (phone) {
      await expectNamedControls(card, 'Look card'); expect(await noHorizontalScroll(page)).toBe(true);
      await menu.getByRole('button', { name: 'Close look card', exact: true }).click();
      await expect(card).toBeHidden(); await expect(tile).toBeFocused();
    }
    await looksGrid(menu).getByRole('button', { name: 'Supporter Banner', exact: true }).click();
    const banner = menu.locator('[data-look-card="supporter-banner"]');
    await expect(banner.getByRole('status')).toHaveText('');
    if (phone) await menu.getByRole('button', { name: 'Close look card', exact: true }).click();

    const search = menu.getByRole('searchbox', { name: 'Search your items', exact: true });
    await search.fill('ronin');
    await expect.poll(() => tileNames(menu)).toEqual(['Ashroad Ronin']);
    await expect(menu.getByText('1 look match “ronin”', { exact: true })).toBeVisible();
    await search.fill('dragon');
    await expect(menu.getByText('No match for', { exact: false })).toContainText('in Cosmetics');
    await menu.getByText('Clear search', { exact: true }).click();
    await expect.poll(() => tileNames(menu)).toHaveLength(3);
    await expectNamedControls(looksGrid(menu), 'Your looks'); expect(await contrastIssues(looksGrid(menu))).toEqual([]);
    expect(await noHorizontalScroll(page)).toBe(true);

    await chips(menu).getByRole('button', { name: 'All', exact: true }).click();
    await expect(looksGrid(menu)).toHaveCount(0);
    await expect(menu.getByTestId('inventory-grid')).toBeVisible();
    await expect(menu.locator('[data-look-tile]')).toHaveCount(0);
  });

  test('a look refunded while the card is open: the refusal shows, the tile goes, and no other look takes its Wear (final review)', async ({ page, context }) => {
    const flow = await supporterFlow(context, { skins: true, owned: ['supporter-banner', 'skin:ashroad-ronin'] });
    await page.clock.install(); await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    await cosmeticsChip(menu).click();
    await looksGrid(menu).getByRole('button', { name: 'Ashroad Ronin', exact: true }).click();
    flow.owner.looks!.owned = flow.owner.looks!.owned.filter(sku => sku !== 'skin:ashroad-ronin'); flow.live.setOwner(structuredClone(flow.owner));
    await menu.locator('[data-look-card="ashroad-ronin"]').getByRole('button', { name: 'Wear, Ashroad Ronin', exact: true }).click();
    await expect(menu.getByRole('alert')).toHaveText('This look is no longer yours. Choose another look.');
    await expect.poll(() => tileNames(menu)).toEqual(['Supporter Banner']);
    await expect(menu.locator('[data-look-card]')).toHaveCount(0);
    await expect(menu.getByRole('alert')).toBeFocused();
  });

  test('a press while a save is still going is ignored, so the outcome stays on the card that saved (final review)', async ({ page, context }, info) => {
    await supporterFlow(context, { skins: true, owned: ['supporter-banner', 'camp-dog'] });
    let release!: () => void; const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/functions/v1/game-command', async route => {
      let kind: unknown = null;
      try { kind = (route.request().postDataJSON() as { kind?: unknown } | null)?.kind; } catch { /* not a command body */ }
      if (kind === 'set-looks') await held;
      await route.fallback();
    });
    const phone = info.project.name === 'mobile';
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    await cosmeticsChip(menu).click();
    await looksGrid(menu).getByRole('button', { name: 'Camp dog', exact: true }).click();
    await menu.locator('[data-look-card="camp-dog"]').getByRole('button', { name: 'Wear, Camp dog', exact: true }).click();
    if (phone) await menu.getByRole('button', { name: 'Close look card', exact: true }).click();
    await looksGrid(menu).getByRole('button', { name: 'Supporter Banner', exact: true }).click();
    await menu.locator('[data-look-card="supporter-banner"]').getByRole('button', { name: 'Wear, Supporter Banner', exact: true }).click({ force: true });
    release();
    await expect(looksGrid(menu).getByRole('button', { name: 'Camp dog, worn', exact: true })).toBeVisible();
    if (phone) await menu.getByRole('button', { name: 'Close look card', exact: true }).click();
    await looksGrid(menu).getByRole('button', { name: 'Camp dog, worn', exact: true }).click();
    await expect(menu.locator('[data-look-card="camp-dog"]')).toContainText('Camp dog is on.');
  });

  test('a look gained since the last visit is New and first, and the chip has a dot until the player leaves it', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    await page.clock.install(); const sync = await watchSyncPoll(page);
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    const dot = cosmeticsChip(menu).locator('[aria-label="new"]');
    await expect(cosmeticsChip(menu)).toBeVisible(); await expect(dot).toHaveCount(0);
    flow.owner.looks!.owned.push('christmas-deer'); flow.publish(); await sync.nextSyncPoll();
    await expect(dot).toBeVisible();
    await cosmeticsChip(menu).click();
    await expect.poll(() => tileNames(menu)).toEqual(['Christmas deer, new', 'Camp dog']);
    await expect(dot).toHaveCount(0);
    await expect(looksGrid(menu).locator('[data-look-tile="christmas-deer"]')).toContainText('New');
    await chips(menu).getByRole('button', { name: 'All', exact: true }).click();
    await expect(dot).toHaveCount(0);
    await cosmeticsChip(menu).click();
    await expect.poll(() => tileNames(menu)).toEqual(['Camp dog', 'Christmas deer']);
  });

  test('a look gained while the player is in the shop is still New when Cosmetics opens again (small fixes)', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['supporter-banner'] });
    await page.clock.install(); const sync = await watchSyncPoll(page);
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    await cosmeticsChip(menu).click();
    await looksGrid(menu).getByRole('button', { name: 'More looks in the shop ›', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    await shopTab(menu, 'Pets').click();
    flow.owner.looks!.owned.push('camp-dog'); flow.publish(); await sync.nextSyncPoll();
    // The dog is in the player's state (the shop says so) before the menu closes.
    await expect(menu.locator('[data-sku="camp-dog"]').getByRole('button', { name: '✓ Owned', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    const again = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    await cosmeticsChip(again).click();
    await expect.poll(() => tileNames(again)).toEqual(['Camp dog, new', 'Supporter Banner']);
  });

  test('the shop tile opens Supporter shop on Featured; the card link opens My gladiator › Cosmetics', async ({ page, context }, info) => {
    await supporterFlow(context, { owned: ['camp-dog'] });
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'Inventory and shops'), 'Inventory');
    await cosmeticsChip(menu).click();
    await looksGrid(menu).getByRole('button', { name: 'More looks in the shop ›', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    await expect(shopTab(menu, 'Featured')).toHaveAttribute('aria-selected', 'true');
    await openSection(menu, 'Inventory');
    await expect(cosmeticsChip(menu)).toHaveAttribute('aria-pressed', 'true');
    await looksGrid(menu).getByRole('button', { name: 'Camp dog', exact: true }).click();
    await menu.locator('[data-look-card="camp-dog"]').getByRole('button', { name: 'All looks: My gladiator › Cosmetics ›', exact: true }).click();
    const owner = page.getByRole('dialog', { name: 'My gladiator', exact: true });
    await expect(shownSection(owner)).toHaveText('Worn equipment');
    await expect(cosmeticsPanel(owner).getByRole('button', { name: 'Take off, Camp dog', exact: true }).or(cosmeticsPanel(owner).getByRole('button', { name: 'Wear, Camp dog', exact: true }))).toBeVisible();
    await expect(owner.getByRole('tab', { name: /^Cosmetics/ })).toHaveAttribute('aria-selected', 'true');
  });
});
