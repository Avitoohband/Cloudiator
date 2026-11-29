import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { forgedDamage } from '@domain/forge';
import { RULES_V4 } from '@domain/rules-v4';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import type { PveRolesState } from '@contracts/roles';
import { itemFixture, ownerFixture, worldFixture } from '../fixtures/domain';
import { noHorizontalScroll } from './a11y-helpers';
import { expect, test, type BrowserContext } from './fixtures';
import { routeLiveReads, seedSession } from './live-routes';
import { menuDialog, openMenu, quietArrivals } from './shell-helpers';
import { openMenuSection, shownSection } from './section-helpers';

const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const progress = { tank: { xp: 0, level: 1 }, summoner: { xp: 0, level: 1 },
  buffer: { xp: 0, level: 1 }, ranger: { xp: 0, level: 1 } } as const;

function ownerWith(overrides: Partial<OwnerState> = {}): OwnerState {
  return { ...ownerFixture, rulesVersion: 'v4', currentActivity: null,
    progression: { ...ownerFixture.progression, level: 30 }, ...overrides };
}

async function routeOwner(context: BrowserContext, owner: OwnerState) {
  const user = await seedSession(context);
  return routeLiveReads(context, { owner, ownerAccountId: user.id, world: worldFixture, rulesVersion: 'v4' });
}

const healthStack: ItemInstance = { ...CATALOG_V1.potions['health-potion'], id: 'ba995bf0-0000-4000-8000-000000000001',
  catalogId: 'health-potion', catalogVersion: 'v1', ownerId: ownerFixture.gladiatorId, quantity: 5, origin: 'shop', reservation: null };

test.describe('Approved build and preparation tips', () => {
  test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'Signed-in camp tips use development-only routed data.');

  test.beforeEach(async ({ context, page }, info) => {
    const width = info.project.name === 'mobile' ? 360 : 1280;
    await page.setViewportSize({ width, height: width === 360 ? 740 : 720 });
    await quietArrivals(context);
  });

  for (const [classId, tip] of [
    ['guardian', 'Build Vitality and Endurance. A shield helps in long fights.'],
    ['berserker', 'Build Strength for damage. Add Vitality for longer runs and Endurance for your gear.'],
    ['duelist', 'Build Agility and Precision. Add Vitality for longer runs and Endurance for your gear.'],
  ] as const) test(`shows the ${classId} tip beside the existing point buttons even when all points are spent`, async ({ context, page }, info) => {
    await routeOwner(context, ownerWith({ currentBuild: { ...ownerFixture.currentBuild, classId } }));
    await page.goto('/game/');
    const menu = await openMenuSection(page, 'My gladiator', 'Worn equipment');
    await expect(menu.getByText('All 10 spent', { exact: true })).toBeVisible();
    await expect(menu.getByText('PvE build tip', { exact: true })).toBeVisible();
    await expect(menu.getByText(tip, { exact: true })).toBeVisible();
    await expect(menu.getByRole('heading', { name: 'Plan a build', exact: true })).toBeVisible();
    expect(await page.evaluate(() => innerWidth)).toBe(info.project.name === 'mobile' ? 360 : 1280);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows role tips and the interval and forged damage of the effective weapon', async ({ context, page }, info) => {
    const sword = itemFixture(CATALOG_V1.items['sword:1:common']);
    const ridgewire = { ...itemFixture(CATALOG_V2.items['ridgewire-bow:25:common']), catalogVersion: 'v2',
      origin: 'expedition' as const, upgrade: 3 as const };
    const horizon = { ...itemFixture(CATALOG_V2.items['horizon-bow:30:common']), catalogVersion: 'v2', origin: 'expedition' as const };
    const owner = ownerWith({ currentBuild: { ...ownerFixture.currentBuild, equipment: { ...ownerFixture.currentBuild.equipment, weapon: sword.id } },
      inventory: [sword, horizon, ridgewire] });
    await routeOwner(context, owner);
    const value: PveRolesState = { revision: 1, level: 30, roleId: null, effectiveSlotIndex: null, presets: {}, progress };
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST' || route.request().postDataJSON()?.kind !== 'read-pve-roles') return route.fallback();
      return route.fulfill({ headers, json: { ok: true, value } });
    });
    await page.goto('/game/');
    const menu = await openMenuSection(page, 'My gladiator', 'Overview');
    const opener = menu.getByRole('button', { name: 'PvE roles', exact: true });
    await opener.click();
    const dialog = page.getByRole('dialog', { name: 'Choose a role' });
    for (const [role, tip] of [
      ['No role', 'A one-handed weapon and shield can help you last through several fights.'],
      ['Tank', 'Keep your shield and armor within your load limit.'],
      ['Summoner', 'Compare attack speed as well as damage. Bring enough armor to finish the fight.'],
      ['Buffer', 'Bring enough armor to stay in the fight. Ward helps your party take less damage.'],
      ['Ranger', 'Compare damage and attack speed before switching bows. Check how much protection your armor gives you.'],
    ]) {
      await dialog.getByRole('radio', { name: role, exact: true }).click();
      await expect(dialog.getByText('Gear tip', { exact: true })).toBeVisible();
      await expect(dialog.getByText(tip, { exact: true })).toBeVisible();
      if (role !== 'Ranger' && info.project.name === 'mobile') await dialog.getByRole('button', { name: 'Back', exact: true }).click();
    }
    const interval = dialog.locator('dl div').filter({ has: page.getByText('Attack interval', { exact: true }) }).locator('dd');
    const damage = dialog.locator('dl div').filter({ has: page.getByText('Damage', { exact: true }) }).locator('dd');
    await expect(dialog.getByText('Equip a bow to use Ranger abilities.')).toBeVisible();
    await expect(interval).toHaveText(`${sword.stats.intervalMs / 1000} s`);
    await dialog.getByRole('button', { name: 'Set PvE gear', exact: true }).click();
    const weapon = dialog.getByRole('combobox', { name: 'Weapon', exact: true });
    await weapon.selectOption(horizon.id);
    await expect(interval).toHaveText('1.1 s');
    await expect(damage).toHaveText(String(forgedDamage(horizon, RULES_V4)));
    await weapon.selectOption(ridgewire.id);
    expect(forgedDamage(ridgewire, RULES_V4)).toBeGreaterThan(forgedDamage(horizon, RULES_V4));
    await expect(interval).toHaveText('1.1 s');
    await expect(damage).toHaveText(String(forgedDamage(ridgewire, RULES_V4)));
    await weapon.selectOption('');
    await expect(interval).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Use worn gear', exact: true }).click();
    await expect(interval).toHaveText(`${sword.stats.intervalMs / 1000} s`);
    expect(await noHorizontalScroll(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  });

  test('keeps one Preparation row open across expedition, dungeon mode and Deep depth changes', async ({ context, page }) => {
    const owner = ownerWith({ currentBuild: { ...ownerFixture.currentBuild, healthPotionBelow: 60 }, healthPotionsSetAside: 2, inventory: [healthStack] });
    await routeOwner(context, owner);
    const posted: string[] = [];
    await page.route('**/functions/v1/game-command', async route => {
      if (route.request().method() !== 'POST') return route.fallback();
      const { kind } = route.request().postDataJSON();
      if (kind === 'edit-day-schedule' || kind === 'plan-deep') posted.push(kind);
      if (kind === 'read-deep') return route.fulfill({ headers, json: { ok: true, value: {
        slotIndex: worldFixture.slotIndex + 1, weekStartMs: Date.UTC(2026, 9, 5), attemptUsed: false, booking: null,
      } } });
      return route.fallback();
    });
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    const preparation = schedule.getByRole('button', { name: 'Preparation', exact: true });
    const save = schedule.getByRole('button', { name: 'Save schedule', exact: true });
    await expect(preparation).toHaveAttribute('aria-expanded', 'false');
    await expect(save).toBeDisabled();
    await preparation.press('Enter');
    await expect(preparation).toBeFocused();
    await expect(preparation).toHaveAttribute('aria-expanded', 'true');
    await expect(save).toBeDisabled();
    await expect(schedule.getByText('Health carries between fights. Bring Health potions and gear that helps you survive the last fight.', { exact: true })).toBeVisible();
    await expect(schedule.getByText('You have 3 Health potions available.', { exact: true })).toBeVisible();
    const picker = schedule.getByRole('button', { name: 'Afternoon activity', exact: true });
    await picker.press('Enter');
    await page.keyboard.press('Escape');
    await expect(picker).toBeFocused();
    await picker.click();
    await schedule.getByRole('button', { name: /Siltgate Cistern/ }).click();
    await expect(preparation).toHaveAttribute('aria-expanded', 'true');
    await expect(schedule.getByText('Bring a build that can survive the boss. Health potions can help you reach it.', { exact: true })).toBeVisible();
    const challenge = schedule.getByRole('checkbox', { name: 'Party challenge' });
    await challenge.check();
    await expect(challenge).toBeFocused();
    await expect(schedule.getByText('Plan who will protect the party and who will deal damage. Bring Health potions for the boss.', { exact: true })).toBeVisible();
    await picker.click();
    await schedule.getByRole('button', { name: 'The Deep', exact: true }).click();
    await expect(preparation).toHaveCount(1);
    await expect(preparation).toHaveAttribute('aria-expanded', 'true');
    await expect(schedule.getByText('Wear armor that helps you reach the last fight. Carry Health potions for the run.', { exact: true })).toBeVisible();
    const depth = schedule.getByRole('button', { name: 'Depth 30', exact: true });
    await depth.click();
    await expect(depth).toBeFocused();
    await expect(preparation).toHaveAttribute('aria-expanded', 'true');
    const potion = schedule.getByRole('link', { name: 'Health potion', exact: true });
    await expect(potion).toHaveText('You drink a Health potion below 60% Health.');
    await potion.press('Enter');
    const gladiator = menuDialog(page, 'My gladiator');
    await expect(shownSection(gladiator)).toHaveText('Worn equipment');
    await expect(gladiator.getByRole('combobox', { name: 'Health potion', exact: true })).toBeFocused();
    expect(posted).toEqual([]);
    expect(await noHorizontalScroll(page)).toBe(true);
  });

  test('shows the Slatewater starter armor in the same Preparation row for a Duelist', async ({ context, page }, info) => {
    const owner = ownerWith({ currentBuild: { ...ownerFixture.currentBuild, classId: 'duelist' } });
    await routeOwner(context, owner);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    const picker = schedule.getByRole('button', { name: 'Afternoon activity', exact: true });
    await picker.click();
    await schedule.getByRole('button', { name: /Slatewater Ford/ }).click();
    const preparation = schedule.getByRole('button', { name: 'Preparation', exact: true });
    const tip = schedule.getByText('For a Duelist using a spear or bow, try a level-10 Iron helmet and level-5 Heavy armor from the Gold shop.', { exact: true });
    await expect(tip).toBeHidden();
    await preparation.click();
    await expect(tip).toBeVisible();
    await expect(preparation).toBeFocused();
    expect(await page.evaluate(() => innerWidth)).toBe(info.project.name === 'mobile' ? 360 : 1280);
    expect(await noHorizontalScroll(page)).toBe(true);
    await picker.click();
    await schedule.getByRole('button', { name: /Cinderstep Pass/ }).click();
    await expect(tip).toHaveCount(0);
    await expect(preparation).toHaveAttribute('aria-expanded', 'true');
  });

  for (const [available, message] of [
    [0, 'You have no Health potions available.'], [1, 'You have 1 Health potion available.'],
  ] as const) test(`shows the disabled setting and ${available} available potions`, async ({ context, page }) => {
    const owner = ownerWith({ currentBuild: { ...ownerFixture.currentBuild, healthPotionBelow: 0 },
      healthPotionsSetAside: 5 - available, inventory: [healthStack] });
    await routeOwner(context, owner);
    await page.goto('/game/');
    const schedule = await openMenu(page, 'Schedule');
    await schedule.getByRole('button', { name: 'Preparation', exact: true }).click();
    await expect(schedule.getByRole('link', { name: 'Health potion', exact: true }))
      .toHaveText('Your battle plan has Health potions turned off.');
    await expect(schedule.getByText(message, { exact: true })).toBeVisible();
  });
});
