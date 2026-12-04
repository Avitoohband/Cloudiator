import { expect, test, type Page } from './fixtures';
import { routeLiveReads } from './live-routes';
import { quietArrivals, openMenu } from './shell-helpers';
import { openSection, shownSection } from './section-helpers';
import { shopTab, supporterFlow } from './supporter-helpers';
import { watchSyncPoll } from './sync-poll';
import { worldFixture } from '../fixtures/domain';

const ronin = 'Ashroad Ronin';
const skin = 'ashroad-ronin';
const sku = 'skin:ashroad-ronin';

async function openProfile(page: Page, name: string) {
  const roster = await openMenu(page, 'Gladiators');
  await roster.getByRole('button', { name: `Profile: ${name}`, exact: true }).first().click();
  return page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
}

test.describe('Supporter shop skins', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Skins cases use routed payment and public projection reads.');
  test.beforeEach(async ({ page }, testInfo) => {
    if (testInfo.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
  });

  test('shows the three original skins, previews one and confirms ownership without equipping it', async ({ page, context }) => {
    const flow = await supporterFlow(context, { skins: true, sku, status: 'paid' });
    await page.goto(`/game/?supporter=return&order=${flow.orderId}`);
    const menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true });
    await expect(shownSection(menu)).toHaveText('Supporter shop');
    // Patch 2.0.2: the skin's return opens the Skins tab.
    await expect(shopTab(menu, 'Skins')).toHaveAttribute('aria-selected', 'true');
    await expect(menu.getByText('Looks only. No combat bonuses.', { exact: true })).toBeVisible();
    for (const name of [ronin, 'Threadstep Ninja', 'Bellgrove Guardian']) {
      await expect(menu.getByRole('button', { name: `Preview ${name}`, exact: true })).toBeVisible();
    }
    const ashroad = menu.locator(`[data-sku="${sku}"]`);
    await expect(ashroad).toContainText('$2.99');
    await expect(ashroad).toContainText('Owned');
    await expect(ashroad.getByRole('button', { name: `Buy ${ronin} for $2.99`, exact: true })).toHaveCount(0);
    await menu.getByRole('button', { name: 'Preview Threadstep Ninja', exact: true }).click();
    const preview = page.getByRole('dialog', { name: 'Threadstep Ninja', exact: true });
    await expect(preview).toContainText('A slate wrap suit with a teal knot at the shoulder.');
    await preview.getByRole('button', { name: 'Close', exact: true }).click();
    await ashroad.getByRole('button', { name: 'View in Looks', exact: true }).click();
    const owner = page.getByRole('dialog', { name: 'My gladiator', exact: true });
    await expect(shownSection(owner)).toHaveText('Worn equipment');
    const choices = owner.getByRole('group', { name: 'Skin', exact: true });
    await expect(choices.getByRole('button', { name: 'Normal look', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(choices.getByRole('button', { name: 'Threadstep Ninja', exact: true })).toHaveCount(0);
    expect(flow.commands.filter(command => command.kind === 'set-looks')).toHaveLength(0);
  });

  test('equips one skin, keeps other Looks, and returns focus to Normal look after a verified refund', async ({ page, context }) => {
    const flow = await supporterFlow(context, { skins: true, owned: [sku, 'supporter-banner', 'camp-dog'] });
    flow.owner.looks!.banner = 'supporter';
    flow.owner.looks!.pet = 'camp-dog';
    flow.world.actors[0].equipmentSilhouettes = ['weapon-sword', 'armor-light'];
    flow.publish();
    await page.clock.install();
    const sync = await watchSyncPoll(page);
    await page.goto('/game/');
    const owner = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    const looks = owner.getByRole('region', { name: 'Looks', exact: true });
    const choices = looks.getByRole('group', { name: 'Skin', exact: true });
    const wear = choices.getByRole('button', { name: ronin, exact: true });
    await wear.click();
    await expect(wear).toHaveAttribute('aria-pressed', 'true');
    expect(flow.commands.find(command => command.kind === 'set-looks')).toEqual({
      kind: 'set-looks', operationId: expect.any(String), skin,
    });
    await expect(looks.getByRole('button', { name: 'Supporter Banner', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(looks.getByRole('button', { name: 'Camp dog', exact: true })).toHaveAttribute('aria-pressed', 'true');
    const campLayers = () => page.evaluate(id => window.__cloudiatorCamp?.state()?.actors.find(actor => actor.id === id)?.layers ?? [], flow.owner.gladiatorId);
    await expect.poll(campLayers, { timeout: 20_000 }).toContain('skin-ashroad-ronin');
    expect(await campLayers()).not.toContain('armor-light');
    await looks.getByRole('button', { name: '✦ Open my Showoff card', exact: true }).click();
    const showoff = page.getByRole('dialog', { name: `${flow.owner.name}, showoff card`, exact: true });
    await expect(showoff).toContainText(ronin);
    await expect(showoff.locator(`[data-skin="${skin}"]`)).toBeVisible();
    await showoff.getByRole('button', { name: 'Close', exact: true }).click();
    await wear.focus();
    await expect(wear).toBeFocused();
    flow.setOrder('refunded', sku);
    await sync.nextSyncPoll();
    await sync.idle();
    await expect(wear).toHaveCount(0);
    const normal = choices.getByRole('button', { name: 'Normal look', exact: true });
    await expect(normal).toHaveAttribute('aria-pressed', 'true');
    await expect(normal).toBeFocused();
    await expect(page.getByText('Skin refunded. Your normal look is back.', { exact: true })).toHaveCount(1);
    await expect(looks.getByRole('button', { name: 'Camp dog', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(campLayers, { timeout: 20_000 }).toContain('cloth');
  });

  test('keeps a pending skin unavailable to equip until payment is verified', async ({ page, context }) => {
    const flow = await supporterFlow(context, { skins: true, sku, status: 'pending' });
    await page.goto(`/game/?supporter=return&order=${flow.orderId}`);
    const menu = page.getByRole('dialog', { name: 'Inventory and shops', exact: true });
    await expect(shopTab(menu, 'Skins')).toHaveAttribute('aria-selected', 'true');
    const card = menu.locator(`[data-sku="${sku}"]`);
    await expect(card).toContainText('PayPal is still checking this payment. Your skin arrives when PayPal confirms it.');
    await expect.poll(() => flow.live.checkouts).toContainEqual({ action: 'capture', orderId: flow.orderId });
    await expect(card.getByRole('button', { name: 'View in Looks', exact: true })).toHaveCount(0);
    const owner = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    await expect(owner.getByRole('group', { name: 'Skin', exact: true }).getByRole('button', { name: ronin, exact: true })).toHaveCount(0);
  });

  test('shows the worn skin to a signed-out visitor and remembers the local card gear toggle', async ({ page, context }) => {
    await quietArrivals(context);
    const actor = { ...worldFixture.actors[0], looks: { banner: null, pet: null, skin } } as const;
    const world = { ...structuredClone(worldFixture), actors: [actor] };
    await routeLiveReads(context, { world, profiles: { [actor.gladiatorId]: { actor, rating: 1000, combatStrength: null, prestige: [] } } });
    await page.goto('/game/');
    const card = await openProfile(page, actor.name);
    const gear = card.getByRole('button', { name: 'Show gear', exact: true });
    await expect(gear).toHaveAttribute('aria-pressed', 'false');
    await expect(card.locator(`[data-skin="${skin}"]`)).toBeVisible();
    expect((await gear.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    await gear.click();
    await expect(gear).toHaveAttribute('aria-pressed', 'true');
    await expect(card.locator(`[data-skin="${skin}"]`)).toHaveCount(0);
    await page.reload();
    const reopened = await openProfile(page, actor.name);
    const persisted = reopened.getByRole('button', { name: 'Show gear', exact: true });
    await expect(persisted).toHaveAttribute('aria-pressed', 'true');
    await persisted.click();
    await expect(reopened.locator(`[data-skin="${skin}"]`)).toBeVisible();
    await reopened.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const showoff = page.getByRole('dialog', { name: `${actor.name}, showoff card`, exact: true });
    await expect(showoff.locator(`[data-skin="${skin}"]`)).toBeVisible();
    await expect(showoff).toContainText(ronin);
  });

  test('profile_card_draws_the_hood_without_hair', async ({ page, context }) => {
    await quietArrivals(context);
    const appearance = { body: 'female', hair: 'long', skin: 1, hairColor: 2, cloth: 3 } as const;
    const actor = { ...worldFixture.actors[0], appearance, looks: { banner: null, pet: null, skin: 'yule-night-watch' } } as const;
    const world = { ...structuredClone(worldFixture), actors: [actor] };
    await routeLiveReads(context, { world, profiles: { [actor.gladiatorId]: { actor, rating: 1000, combatStrength: null, prestige: [] } } });
    await page.goto('/game/');
    const card = await openProfile(page, actor.name);
    const look = card.getByTestId('profile-look');
    await expect(look).toHaveAttribute('data-skin', 'yule-night-watch');
    await expect(look.locator('[data-layer="skin-yule-night-watch-head"]')).toHaveCount(1);
    await expect(look.locator('[data-layer="skin-yule-night-watch-female"]')).toHaveCount(1);
    await expect(look.locator('[data-layer^="hair"]')).toHaveCount(0);
    await card.getByRole('button', { name: 'Show gear', exact: true }).click();
    await expect(look.locator('[data-layer="hair-long"]')).toHaveCount(1);
    await expect(look.locator('[data-layer^="skin-"]')).toHaveCount(0);
  });

  test('uses a fresh public profile that has already removed a refunded skin', async ({ page, context }) => {
    await quietArrivals(context);
    const actor = { ...worldFixture.actors[0], looks: { banner: null, pet: null, skin } } as const;
    const world = { ...structuredClone(worldFixture), actors: [actor] };
    const profileActor = { ...actor, looks: { ...actor.looks, skin: null } };
    const live = await routeLiveReads(context, { world, profiles: {
      [actor.gladiatorId]: { actor: profileActor, rating: 1000, combatStrength: null, prestige: [] },
    } });
    await page.goto('/game/');
    const card = await openProfile(page, actor.name);
    await expect.poll(() => live.requests.some(request => request.table === 'public_profile_reads')).toBe(true);
    await expect(card.getByRole('button', { name: 'Show gear', exact: true })).toHaveCount(0);
    await card.getByRole('button', { name: '✦ Showoff card', exact: true }).click();
    const showoff = page.getByRole('dialog', { name: `${actor.name}, showoff card`, exact: true });
    await expect(showoff).not.toContainText(ronin);
  });
});
