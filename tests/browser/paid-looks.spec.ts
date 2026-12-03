import { test, expect } from './fixtures';
import { supporterFlow } from './supporter-helpers';
import { campReady, openMenu } from './shell-helpers';
import { openSection, sectionStrip } from './section-helpers';
import { contrastIssues, expectNamedControls, noHorizontalScroll } from './a11y-helpers';
import { watchSyncPoll } from './sync-poll';

test.describe('paid Looks in Worn equipment', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed owner reads and the camp probe.');
  test('before purchase, the two shop links open Supporter shop without adding a sixth gladiator section', async ({ page, context }) => {
    const flow = await supporterFlow(context); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    const looks = menu.getByRole('region', { name: 'Looks', exact: true });
    await expect(sectionStrip(menu).getByRole('button', { name: /^Go to section:/ })).toHaveCount(5);
    await expect(looks).toContainText('No pet yet'); await expect(looks.getByRole('button', { name: 'Christmas deer', exact: true })).toHaveCount(0); await expect(looks.getByRole('button', { name: 'Arena banner', exact: true })).toHaveCount(0);
    await expect(looks.getByRole('button', { name: '✦ Open my Showoff card' })).toBeVisible();
    await looks.getByRole('group', { name: 'Banner', exact: true }).getByRole('button', { name: 'None', exact: true }).click(); expect(flow.commands).toHaveLength(0);
    await looks.getByRole('button', { name: 'Camp dog: in the Supporter shop ›', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Supporter shop', exact: true })).toBeVisible();
  });
  test('owned chips choose and remove paid Looks, keep no-ops silent and fit a 360px phone', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { owned: ['supporter-banner', 'camp-dog'] });
    flow.owner.ownedCosmetics.push({ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' }); flow.publish();
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment'), looks = menu.getByRole('region', { name: 'Looks', exact: true });
    const banner = looks.getByRole('group', { name: 'Banner', exact: true }), pet = looks.getByRole('group', { name: 'Pet', exact: true });
    await expect(banner.getByRole('button', { name: 'Arena banner', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await banner.getByRole('button', { name: 'Supporter Banner', exact: true }).click(); await expect(banner.getByRole('button', { name: 'Supporter Banner', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(looks.getByText('Supporter Banner · on your gladiator card and Showoff card', { exact: true })).toBeVisible();
    await pet.getByRole('button', { name: 'Camp dog', exact: true }).click(); await expect(pet.getByRole('button', { name: 'Camp dog', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(looks.getByText('Camp dog · follows your gladiator in the camp', { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(1);
    const sent = flow.commands.length; await pet.getByRole('button', { name: 'Camp dog', exact: true }).click(); expect(flow.commands).toHaveLength(sent);
    await pet.getByRole('button', { name: 'None', exact: true }).click(); await expect(pet.getByRole('button', { name: 'None', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(looks.getByText('None · you own the camp dog', { exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(0);
    await banner.getByRole('button', { name: 'None', exact: true }).click(); await expect(banner.getByRole('button', { name: 'None', exact: true })).toHaveAttribute('aria-pressed', 'true');
    await expect(looks.getByText('None · you own the Supporter Banner', { exact: true })).toBeVisible();
    await expectNamedControls(looks, 'Looks'); expect(await noHorizontalScroll(page)).toBe(true); expect(await contrastIssues(looks)).toEqual([]);
  });
  test('a refunded equipped dog disappears from Looks and camp after the next owner read', async ({ page, context }) => {
    const flow = await supporterFlow(context, { sku: 'camp-dog', status: 'paid' }); flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    await page.clock.install(); const sync = await watchSyncPoll(page); await page.goto('/game/'); await campReady(page);
    const looks = (await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment')).getByRole('region', { name: 'Looks', exact: true });
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(1);
    flow.setOrder('refunded'); await sync.nextSyncPoll();
    await expect(looks.getByRole('button', { name: 'Camp dog', exact: true })).toHaveCount(0); await expect(looks).toContainText('No pet yet');
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(0);
  });
  test('owned_deer_can_be_worn_and_follows: Looks offers the Christmas deer only when owned; the camp draws its frames', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    flow.owner.looks!.owned.push('christmas-deer'); flow.publish();
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment'), looks = menu.getByRole('region', { name: 'Looks', exact: true });
    const pet = looks.getByRole('group', { name: 'Pet', exact: true });
    const deer = pet.getByRole('button', { name: 'Christmas deer', exact: true });
    await expect(deer).toHaveAttribute('aria-pressed', 'false');
    await deer.click(); await expect(deer).toHaveAttribute('aria-pressed', 'true');
    await expect(looks.locator('p', { hasText: /^Christmas deer$/ })).toBeVisible();
    expect(flow.commands.at(-1)).toMatchObject({ kind: 'set-looks', pet: 'christmas-deer' });
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.some(entry => entry.frame.startsWith('pet-christmas-deer/')) ?? false)).toBe(true);
    await looks.getByRole('button', { name: /Open my Showoff card/ }).click();
    await expect(page.locator('[data-showoff] [data-showoff-pet="christmas-deer"]')).toBeVisible();
    await page.locator('[data-showoff]').getByRole('button', { name: 'Close' }).click();
    await pet.getByRole('button', { name: 'None', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(0);
  });
});
