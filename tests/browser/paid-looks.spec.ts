import { test, expect } from './fixtures';
import { supporterFlow } from './supporter-helpers';
import { campReady, openMenu } from './shell-helpers';
import { openCosmetics, openSection, sectionStrip, wornSlot } from './section-helpers';
import { contrastIssues, expectNamedControls, noHorizontalScroll } from './a11y-helpers';
import { watchSyncPoll } from './sync-poll';

test.describe('paid Looks in Worn equipment › Cosmetics', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Uses development-only routed owner reads and the camp probe.');
  test('before purchase, the shop links open Supporter shop without adding a sixth gladiator section', async ({ page, context }) => {
    const flow = await supporterFlow(context); await page.goto('/game/');
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Worn equipment');
    await expect(sectionStrip(menu).getByRole('button', { name: /^Go to section:/ })).toHaveCount(5);
    const looks = await openCosmetics(menu);
    await expect(wornSlot(looks, 'pet')).toContainText('None'); await expect(looks.getByRole('button', { name: 'Wear, Camp dog', exact: true })).toHaveCount(0);
    await expect(looks.getByRole('button', { name: 'Wear, Normal look', exact: true })).toHaveCount(0); await expect(looks.getByText('Arena banner', { exact: true })).toHaveCount(0);
    await expect(looks.getByRole('button', { name: '✦ Open my Showoff card' })).toBeVisible();
    expect(flow.commands).toHaveLength(0);
    await looks.getByRole('button', { name: 'Camp dog: see it in the Supporter shop', exact: true }).click();
    await expect(page.getByRole('region', { name: 'Supporter shop', exact: true })).toBeVisible();
  });
  test('Wear and Take off choose and remove paid Looks and fit a 360px phone', async ({ page, context }, info) => {
    const flow = await supporterFlow(context, { owned: ['supporter-banner', 'camp-dog'] });
    flow.owner.ownedCosmetics.push({ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' }); flow.publish();
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 780 });
    await page.goto('/game/'); await campReady(page);
    const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
    await expect(wornSlot(looks, 'banner')).toContainText('Arena banner');
    await looks.getByRole('button', { name: 'Wear, Supporter Banner', exact: true }).click();
    await expect(looks.getByRole('button', { name: 'Take off, Supporter Banner', exact: true })).toBeVisible();
    await expect(wornSlot(looks, 'banner')).toContainText('Supporter Banner'); await expect(looks.getByRole('status')).toHaveText('Supporter Banner is on.');
    await looks.getByRole('button', { name: 'Wear, Camp dog', exact: true }).click();
    await expect(looks.getByRole('button', { name: 'Take off, Camp dog', exact: true })).toBeVisible(); await expect(wornSlot(looks, 'pet')).toContainText('Camp dog');
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(1);
    await looks.getByRole('button', { name: 'Take off, Camp dog', exact: true }).click();
    await expect(looks.getByRole('button', { name: 'Wear, Camp dog', exact: true })).toBeVisible(); await expect(wornSlot(looks, 'pet')).toContainText('None');
    await expect(looks.getByRole('status')).toHaveText('Camp dog is off.');
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(0);
    await looks.getByRole('button', { name: 'Take off, Supporter Banner', exact: true }).click();
    await expect(wornSlot(looks, 'banner')).toContainText('None');
    // This owner read predates skins, so each save also names the other look (`looksCommand`'s legacy path).
    const sent = flow.commands.filter(command => command.kind === 'set-looks');
    expect(sent.map(command => [command.banner, command.pet])).toEqual([['supporter', 'none'], ['supporter', 'camp-dog'], ['supporter', 'none'], ['none', 'none']]);
    await expectNamedControls(looks, 'Cosmetics'); expect(await noHorizontalScroll(page)).toBe(true); expect(await contrastIssues(looks)).toEqual([]);
  });
  test('a refunded equipped dog disappears from Cosmetics and camp after the next owner read', async ({ page, context }) => {
    const flow = await supporterFlow(context, { sku: 'camp-dog', status: 'paid' }); flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    await page.clock.install(); const sync = await watchSyncPoll(page); await page.goto('/game/'); await campReady(page);
    const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(1);
    flow.setOrder('refunded'); await sync.nextSyncPoll();
    await expect(looks.getByRole('button', { name: 'Take off, Camp dog', exact: true })).toHaveCount(0); await expect(wornSlot(looks, 'pet')).toContainText('None');
    await expect(looks.getByRole('button', { name: 'Camp dog: see it in the Supporter shop', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(0);
  });
  test('owned_deer_can_be_worn_and_follows: Cosmetics offers Wear on the Christmas deer only when owned; the camp draws its frames', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    flow.owner.looks!.owned.push('christmas-deer'); flow.publish();
    await page.goto('/game/'); await campReady(page);
    const looks = await openCosmetics(await openMenu(page, 'My gladiator'));
    await looks.getByRole('button', { name: 'Wear, Christmas deer', exact: true }).click();
    await expect(looks.getByRole('button', { name: 'Take off, Christmas deer', exact: true })).toBeVisible();
    await expect(wornSlot(looks, 'pet')).toContainText('Christmas deer');
    expect(flow.commands.at(-1)).toMatchObject({ kind: 'set-looks', pet: 'christmas-deer' });
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.some(entry => entry.frame.startsWith('pet-christmas-deer/')) ?? false)).toBe(true);
    await looks.getByRole('button', { name: /Open my Showoff card/ }).click();
    await expect(page.locator('[data-showoff] [data-showoff-pet="christmas-deer"]')).toBeVisible();
    await page.locator('[data-showoff]').getByRole('button', { name: 'Close' }).click();
    await looks.getByRole('button', { name: 'Take off, Christmas deer', exact: true }).click();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp?.state()?.pets.length)).toBe(0);
  });
});
