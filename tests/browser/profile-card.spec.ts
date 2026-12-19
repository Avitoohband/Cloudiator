import { captureTaskShot } from './task-shots';
import { expect, test, type Page, type TestInfo } from './fixtures';
import { contrastIssues, expectNamedControls, noHorizontalScroll } from './a11y-helpers';
import { reviewShot } from './review-shots';
import { closeMenu, openMenu, quietArrivals, touchLayout, pageTo } from './shell-helpers';
import { openMenuSection } from './section-helpers';
import { showChoice } from './show-choice';
import { supporterFlow } from './supporter-helpers';

// Task 11c (Patch A spec, "A richer profile card"; Avi approved the mockup, 2026-10-29): the card a gladiator's name opens, filled in
// sections: the look, the class chips, the attributes, the stats, the gear and the record. The fixture preview's profiles carry sample
// builds (tests/fixtures/profile-cards.ts); the crowd has no profile, so its card says what is not available.
const production = process.env.PLAYWRIGHT_STATIC === 'true';

test.describe('equipped banner pills', () => {
  test.skip(production, 'Uses development-only routed public profiles.');
  test('shows Supporter on own and other cards and hides the pill for None', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['supporter-banner'] }); flow.owner.looks!.banner = 'supporter';
    flow.world.actors.push({ ...flow.world.actors[0], gladiatorId: '11111111-2222-4333-8444-555555555555', name: 'Lucilla', looks: { banner: 'supporter', pet: null } });
    flow.world.actors.push({ ...flow.world.actors[0], gladiatorId: '11111111-2222-4333-8444-555555555556', name: 'Varro', looks: { banner: null, pet: null } }); flow.publish();
    await page.goto('/game/');
    for (const name of ['Aster', 'Lucilla']) {
      const profile = await openFromList(page, name); await expect(profile.getByText('Supporter', { exact: true })).toBeVisible();
      await expect(profile.locator('[data-item-icon="supporter-banner"]')).toBeVisible(); await expect(profile.getByText('Arena banner', { exact: true })).toHaveCount(0);
      await profile.getByRole('button', { name: 'Close profile', exact: true }).click();
    }
    const plain = await openFromList(page, 'Varro'); await expect(plain.getByText('Supporter', { exact: true })).toHaveCount(0);
  });
});
/** Words that only an owner's private state holds; no card shows them. */
const PRIVATE = /Stamina|Gold|Money|Renown|Inventory|wallet|combat strength/i;
const card = (page: Page, name: string) => page.getByRole('dialog', { name: `Profile: ${name}`, exact: true });
const section = (page: Page, name: string, label: string) => card(page, name).getByRole('region', { name: label, exact: true });

async function openCamp(page: Page) {
  await quietArrivals(page.context());
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/game/?mode=fixture');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
}
async function openFromList(page: Page, name: string) {
  const roster = await openMenu(page, 'Gladiators');
  const row = roster.getByRole('button', { name: `Profile: ${name}`, exact: true }).first();
  await pageTo(roster, row);
  await row.scrollIntoViewIfNeeded();
  await row.click();
  await expect(card(page, name)).toBeVisible();
  return card(page, name);
}
const shot = (page: Page, testInfo: TestInfo, name: string) => reviewShot(page, testInfo, `card-${name}`);

// These cases look for a row by its name, not for how the list pages: Show 50 puts the rows read on the page (Patch 1.9 Task 32).
test.beforeEach(async ({ context }) => { await showChoice(context, { standings: 50 }); });

test.describe('the richer profile card', () => {
  test.skip(production, 'These checks use the fixture preview.');

  test('opens the full card from a name in the Gladiators list, on a desktop', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCamp(page);
    const lucilla = await openFromList(page, 'Lucilla');
    await expect(section(page, 'Lucilla', 'Stats')).toContainText('Health');
    // A pointer window (the mobile project has no hover, so its card is the touch sheet, checked below). 2.0.4 part 3 (Decision 1): at
    // 1440 px the framed menu window leaves no side free for the card, so it replaces the panel on the panel's box (520 px beside the
    // 380 px panel, at 458 px, before).
    const box = (await lucilla.boundingBox())!;
    if (!(await touchLayout(page))) {
      const panel = (await page.locator('[data-menu-surface="gladiators"]').boundingBox())!;
      expect(Math.abs(box.width - panel.width)).toBeLessThanOrEqual(1);
      expect(Math.abs(box.x - panel.x)).toBeLessThanOrEqual(1);
      expect(box.y).toBeLessThanOrEqual(panel.y + 1);
      expect(box.y + box.height).toBeLessThan(900);
    } else {
      // A wide touch screen: the sheet keeps the card's 520 px, centred (fix round).
      expect(Math.round(box.width)).toBe(520);
      expect(Math.abs(box.x + box.width / 2 - 720)).toBeLessThanOrEqual(1);
    }
    // The look's layers are drawn once the atlas's frame table has loaded (a chunk of its own): wait for the third, then count (Task 33 fix 5:
    // a count read at once saw none under load).
    const layers = lucilla.getByTestId('profile-look').locator('[data-layer]');
    await expect(layers.nth(2)).toBeAttached();
    expect(await layers.count()).toBeGreaterThanOrEqual(3);
    await expect(lucilla.getByTestId('profile-look')).toHaveAttribute('aria-hidden', 'true');
    for (const label of ['Attributes', 'Stats', 'Gear', 'Record']) await expect(section(page, 'Lucilla', label)).toBeVisible();
    await expect(section(page, 'Lucilla', 'Stats').getByRole('term')).toHaveText(['Health', 'Damage', 'Attack speed', 'Armor', 'Critical', 'Critical damage']);
    // Avi, 2026-11-04: Damage is a number, as Health is.
    await expect(section(page, 'Lucilla', 'Stats').getByRole('definition').nth(1)).toHaveText(/^\d+$/);
    // Patch 1.6: Lucilla owns no Arena banner, so her card has no banner pill.
    await expect(lucilla.getByText('Arena banner')).toHaveCount(0);
    await expect(section(page, 'Lucilla', 'Gear')).toContainText('Spear · Level 1 · common');
    await expect(section(page, 'Lucilla', 'Gear')).toContainText('Two-handed weapon');
    const record = section(page, 'Lucilla', 'Record');
    await expect(record).toContainText(/Arena record\s*7–4 · all seasons/);
    // Patch 1.7: she wears Champion (her Season 1 Silver first place) and has earned 9 titles.
    await expect(lucilla.getByText('Champion · Season 1 Silver', { exact: true })).toBeVisible();
    await expect(record).toContainText(/Titles\s*9 earned/);
    // Made 6 days (her level) before the fixture's clock: the card's minute clock follows the synced display clock.
    await expect(record).toContainText(/In camp since\s*\d+ \w+ · 6 days/);
    await expect(lucilla).not.toContainText(PRIVATE);
    await expect(lucilla.getByTestId('class-bonus')).toHaveText(['Vitality +5%', 'Endurance +5%']);
    await expectNamedControls(lucilla, 'the profile card');
    expect(await contrastIssues(lucilla), 'the profile card').toEqual([]);
    await shot(page, testInfo, 'lucilla');
  });

  test('explains profile stats and attributes with a pointer, keyboard or tap', async ({ page }, testInfo) => {
    const phone = testInfo.project.name === 'mobile';
    await page.setViewportSize(phone ? { width: 360, height: 740 } : { width: 1440, height: 900 });
    await openCamp(page);
    const lucilla = await openFromList(page, 'Lucilla');
    const speed = lucilla.getByRole('button', { name: 'Attack speed', exact: true });
    const agility = lucilla.getByRole('button', { name: 'Agility', exact: true });
    const tip = lucilla.getByRole('tooltip');
    await expect(tip).toHaveCount(0);
    if (phone) {
      await page.setViewportSize({ width: 360, height: 500 });
      await speed.evaluate(button => {
        const body = button.closest<HTMLElement>('[data-testid="profile-body"]')!;
        const row = button.closest('[data-profile-stat-help]')!;
        body.scrollTop += row.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom + 5;
      });
      await speed.tap();
      await expect(tip).toContainText(/weapon.*Agility.*overload/i);
      await expect(tip).toBeInViewport({ ratio: 1 });
      await agility.tap();
      await expect(tip).toContainText(/speeds up attacks.*harder to hit/i);
      await agility.tap();
      await expect(tip).toHaveCount(0);
      expect(await noHorizontalScroll(page)).toBe(true);
    } else {
      await speed.hover();
      await expect(tip).toContainText(/weapon.*Agility.*overload/i);
      await tip.hover();
      await expect(tip).toBeVisible();
      await lucilla.getByRole('heading', { name: 'Lucilla' }).hover();
      await expect(tip).toHaveCount(0);
      await lucilla.getByRole('button', { name: 'Strength', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(agility).toBeFocused();
      await expect(tip).toContainText(/speeds up attacks.*harder to hit/i);
      await expect(agility).toHaveAccessibleDescription(/harder to hit/i);
      await speed.hover();
      await expect(tip).toContainText(/speeds up attacks.*harder to hit/i);
      await page.keyboard.press('Escape');
      await expect(tip).toHaveCount(0);
      await expect(lucilla).toBeVisible();
    }
  });

  test('adds the season record from a standings row', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCamp(page);
    const arena = await openMenu(page, 'Arena');
    const table = arena.getByRole('table', { name: 'Bronze league standings' });
    const row = table.getByRole('row', { name: /Cassia/ });
    const season = (await row.locator('td').nth(2).textContent())!.trim();
    await row.getByRole('button', { name: 'Profile: Cassia', exact: true }).click();
    const cassia = card(page, 'Cassia');
    await expect(section(page, 'Cassia', 'Record')).toContainText(new RegExp(`This season\\s*${season}`));
    await expect(cassia).not.toContainText('Rating · record');
    await shot(page, testInfo, 'cassia-season');
  });

  test('shows your own card as others see it', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCamp(page);
    const roster = await openMenu(page, 'Gladiators');
    const own = roster.getByRole('button', { name: 'Profile: Aster', exact: true }).filter({ hasText: '(you)' });
    await pageTo(roster, own.or(roster.getByRole('button', { name: 'Profile: Aster', exact: true })).first());
    await (own.or(roster.getByRole('button', { name: 'Profile: Aster', exact: true }))).first().click();
    const aster = card(page, 'Aster');
    await expect(aster).toContainText('YOUR GLADIATOR');
    await expect(section(page, 'Aster', 'Gear')).toContainText('Nothing worn yet.');
    await expect(aster).toContainText('Other players see this card too.');
    await expect(aster.getByRole('button', { name: 'My gladiator', exact: true })).toBeVisible();
    await expect(aster.getByRole('button', { name: 'Schedule', exact: true })).toBeVisible();
    await expect(aster).not.toContainText(PRIVATE);
    // Patch 1.6 (spec "The Arena banner"): Aster owns the banner, so her card shows the pill after the name line, its flag decorative.
    const pill = aster.locator('p').filter({ hasText: 'Arena banner' });
    await expect(pill).toHaveText('🚩 Arena banner');
    await expect(pill.locator('[aria-hidden="true"]')).toHaveText('🚩');
    expect(await aster.evaluate(el => {
      const name = el.querySelector('h2')!, banner = [...el.querySelectorAll('p')].find(p => p.textContent?.includes('Arena banner'))!;
      return name.nextElementSibling === banner;
    }), 'the pill right after the name').toBe(true);
    await shot(page, testInfo, 'own');
    await captureTaskShot(aster, `profile-banner-${testInfo.project.name}.png`);
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(pill).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await captureTaskShot(page, `profile-banner-${testInfo.project.name}-360.png`);
  });

  test('says Not available without a profile', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await openCamp(page);
    const xanthe = await openFromList(page, 'Xanthe');
    await expect(xanthe.getByTestId('profile-look')).toBeVisible();
    await expect(section(page, 'Xanthe', 'Attributes')).toContainText('Not available');
    await expect(section(page, 'Xanthe', 'Stats')).toContainText('Not available');
    await expect(section(page, 'Xanthe', 'Record')).toContainText(/Rating\s*Not available/);
    await expect(section(page, 'Xanthe', 'Gear')).toContainText(/Equipped\s*\S/);
    await shot(page, testInfo, 'xanthe');
  });

  test('a narrow pointer window keeps the card and its × on screen', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'A pointer window (the mobile project has no hover).');
    await page.setViewportSize({ width: 540, height: 800 });
    await openCamp(page);
    expect(await touchLayout(page)).toBe(false);
    const lucilla = await openFromList(page, 'Lucilla');
    await expect(section(page, 'Lucilla', 'Stats')).toContainText('Health');
    const box = (await lucilla.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(540 - 12);
    await expect(lucilla.getByRole('button', { name: 'Close profile' })).toBeInViewport({ ratio: 1 });
    expect(await noHorizontalScroll(page)).toBe(true);
    await expect(section(page, 'Lucilla', 'Record')).toContainText(/In camp since\s*\d+ \w+ · 6 days/);
    await shot(page, testInfo, 'lucilla-540');
  });

  test('phone 360 × 740: the sheet scrolls and keeps Follow in reach', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openCamp(page);
    expect(await touchLayout(page)).toBe(true);
    const lucilla = await openFromList(page, 'Lucilla');
    await expect(section(page, 'Lucilla', 'Stats')).toContainText('Health');
    // Patch 1.9 Task 13: six stat tiles in two columns, the sixth "Critical damage +50%".
    const tiles = section(page, 'Lucilla', 'Stats').locator('dl > div');
    await expect(tiles).toHaveCount(6);
    await expect(tiles.nth(5)).toHaveText(/^Critical damage\s*\+50%$/);
    const [first, last] = [await tiles.nth(4).boundingBox(), await tiles.nth(5).boundingBox()];
    expect(Math.abs(first!.y - last!.y)).toBeLessThanOrEqual(1);
    const box = (await lucilla.boundingBox())!;
    expect(Math.round(box.x)).toBe(10);
    expect(Math.round(box.x + box.width)).toBe(350);
    expect(Math.round(box.y + box.height)).toBe(664);
    expect(box.height).toBeLessThanOrEqual(600);
    const body = lucilla.getByTestId('profile-body');
    expect(await body.evaluate(el => el.scrollHeight > el.clientHeight)).toBe(true);
    const follow = lucilla.getByRole('button', { name: 'Follow', exact: true });
    await expect(follow).toBeInViewport();
    expect((await follow.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect((await lucilla.getByRole('button', { name: 'Close profile' }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
    expect(await noHorizontalScroll(page)).toBe(true);
    await expect(section(page, 'Lucilla', 'Record')).toContainText(/In camp since\s*\d+ \w+ · 6 days/);
    await shot(page, testInfo, 'lucilla-360');
    await body.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(lucilla.getByText('In camp since', { exact: true })).toBeInViewport();
    await expect(follow).toBeInViewport();
    await shot(page, testInfo, 'lucilla-360-end');
  });
});


// Patch 2.0.3 Arena class balance (docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): under rules v4 (`?rules=v4`) My
// gladiator's Arena line has the new health (175 + 5.25 per Vitality) and half the armor, and the help says so.
test.describe('the stats under rules v4 (2.0.3 Arena balance)', () => {
  test.skip(production, 'These checks use the fixture preview.');

  test('My gladiator shows the Arena\'s new health and half armor, with the v4 help', async ({ page }, testInfo) => {
    await quietArrivals(page.context());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/?mode=fixture&rules=v4');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    const menu = await openMenuSection(page, 'My gladiator', 'Attributes and stats');
    const stats = menu.getByRole('region', { name: 'Stats', exact: true });
    const row = (label: string) => stats.locator('li').filter({ has: page.getByRole('button', { name: label, exact: true }) });
    await expect(row('Health')).toContainText('123Arena 213');
    await expect(row('Armor')).toContainText('NoneArena 7.8 · blocks 16%');
    const tip = menu.getByRole('tooltip');
    // The lower button first: an open tooltip covers the rows below its button.
    await stats.getByRole('button', { name: 'Armor', exact: true }).click();
    await expect(tip).toContainText('Armor counts half in the Arena and tournaments. Renown armor counts 10% more there.');
    await stats.getByRole('button', { name: 'Health', exact: true }).click();
    await expect(tip).toContainText('Arena and tournaments: base 175, plus 5.25 for each Vitality.');
    await page.keyboard.press('Escape');
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, testInfo, 'v4-stats');
  });
});
// 2.0 balance Task 16 (the approved mockup, "1. Combat numbers"): under rules v3 (`?rules=v3`, Aster in the bag's rare Spear) My gladiator's
// stats show Arena and dungeon health, the Spear's Arena damage, speed, guard and aim, and critical chance and damage, with the v3 help; another
// gladiator's card and Compare use the same rules. The default preview (v2) keeps today's stats.
test.describe('the stats under rules v3 (2.0)', () => {
  test.skip(production, 'These checks use the fixture preview.');

  test('My gladiator shows the Arena line, Aim and Precision\'s critical damage, with the v3 help', async ({ page }, testInfo) => {
    await quietArrivals(page.context());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/?mode=fixture&rules=v3');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    const menu = await openMenuSection(page, 'My gladiator', 'Attributes and stats');
    const stats = menu.getByRole('region', { name: 'Stats', exact: true });
    await expect(stats.getByTestId('stats-note')).toHaveText('With your Spear (rare). The Arena line shows where the Arena differs.');
    const row = (label: string) => stats.locator('li').filter({ has: page.getByRole('button', { name: label, exact: true }) });
    await expect(row('Health')).toContainText('123Arena 146');
    await expect(row('Damage')).toContainText('13Arena 14');
    await expect(row('Attack speed')).toContainText('every 1.12 sArena every 1.22 s');
    await expect(row('Armor')).toContainText('NoneArena 15.6 · blocks 31%');
    await expect(row('Aim')).toContainText('—Arena +0.05% to hit');
    await expect(row('Critical')).toContainText('3% of hits');
    await expect(row('Critical damage')).toContainText('+57%');
    const tip = menu.getByRole('tooltip');
    await stats.getByRole('button', { name: 'Critical damage', exact: true }).click();
    await expect(tip).toHaveText('How much more a critical hit deals than a normal hit. Precision raises it, up to double.'
      + 'A critical hit deals 1.5 times a normal hit, plus 0.01 for each Precision, up to 2 times.');
    await stats.getByRole('button', { name: 'Health', exact: true }).click();
    await expect(tip).toHaveText('Maximum health in combat. Vitality raises it. The Arena and tournaments use their own health.'
      + 'Expeditions and dungeons: base 50, plus 10 for each Vitality. Arena and tournaments: base 123, plus 3.25 for each Vitality.');
    await page.keyboard.press('Escape');
    expect(await noHorizontalScroll(page)).toBe(true);
    await shot(page, testInfo, 'v3-stats');
    // Another gladiator's card words its stats under the same rules.
    await closeMenu(page);
    const lucilla = await openFromList(page, 'Lucilla');
    await expect(section(page, 'Lucilla', 'Stats').getByRole('button', { name: 'Aim', exact: true })).toBeVisible();
  });

  test('the default preview (rules v2) keeps the stats before 2.0', async ({ page }) => {
    await openCamp(page);
    const menu = await openMenuSection(page, 'My gladiator', 'Attributes and stats');
    const stats = menu.getByRole('region', { name: 'Stats', exact: true });
    await expect(stats.getByTestId('stats-note')).toHaveCount(0);
    await expect(stats.getByRole('button', { name: 'Aim', exact: true })).toHaveCount(0);
    await expect(stats.locator('li').filter({ has: page.getByRole('button', { name: 'Critical', exact: true }) })).toContainText('7% of hits');
  });
});
