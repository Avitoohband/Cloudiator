import { captureTaskShot } from './task-shots';
import { expect, test, type Locator, type Page, type TestInfo } from './fixtures';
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
      await expect(tip).toContainText('How often you swing.');
      await expect(tip).toBeInViewport({ ratio: 1 });
      // The breakdown is tall and may cover Agility: a tap elsewhere closes it first.
      await lucilla.getByRole('heading', { name: 'Lucilla' }).evaluate(heading => heading.scrollIntoView({ block: 'nearest' }));
      await page.keyboard.press('Escape');
      await agility.tap();
      await expect(tip).toContainText('Attacks faster, and enemies hit you less often.');
      await agility.tap();
      await expect(tip).toHaveCount(0);
      expect(await noHorizontalScroll(page)).toBe(true);
    } else {
      await speed.hover();
      await expect(tip).toContainText('How often you swing.');
      await tip.hover();
      await expect(tip).toBeVisible();
      await lucilla.getByRole('heading', { name: 'Lucilla' }).hover();
      await expect(tip).toHaveCount(0);
      await lucilla.getByRole('button', { name: 'Strength', exact: true }).focus();
      await page.keyboard.press('Tab');
      await expect(agility).toBeFocused();
      await expect(tip).toContainText('Attacks faster, and enemies hit you less often.');
      await expect(agility).toHaveAccessibleDescription(/hit you less often/);
      await speed.hover();
      await expect(tip).toContainText('Attacks faster, and enemies hit you less often.');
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

  test('My gladiator shows the Arena\'s new health and half armor, with the v4 breakdown', async ({ page }, testInfo) => {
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
    await stats.getByRole('button', { name: 'Armor', exact: true }).click();
    await expect(tip.locator('[data-tip-group="Arena and tournaments"]')).toContainText(/In the Arena armor counts\s*× 0\.5/);
    // A breakdown covers the rows near its button, as a tooltip does: close it before the next.
    await page.keyboard.press('Escape');
    await stats.getByRole('button', { name: 'Health', exact: true }).click();
    await expect(tip.locator('[data-tip-group="Arena and tournaments"]')).toContainText(/Base\s*175\s*Vitality [\d.]+ × 5\.25/);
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

  test('My gladiator shows the Arena line, Aim and Precision\'s critical damage, with the v3 breakdown', async ({ page }, testInfo) => {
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
    await expect(tip).toContainText('How much harder a critical hit lands.');
    await expect(tip).toContainText(/Base\s*\+50%\s*Precision [\d.]+ × 1%/);
    await page.keyboard.press('Escape');
    await stats.getByRole('button', { name: 'Health', exact: true }).click();
    await expect(tip.locator('[data-tip-group="Arena and tournaments"]')).toContainText(/Base\s*123\s*Vitality [\d.]+ × 3\.25/);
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

// 2.0.9 part 1 Task 7: every attribute and stat explains itself in one tooltip (the approved mockup's stat tooltips), on My gladiator and on
// the profile card. Under rules v4 (`?rules=v4`) the Arena differs, so both groups show.
test.describe('the stat tooltips (2.0.9)', () => {
  test.skip(production, 'These checks use the fixture preview.');

  const ATTRIBUTES = ['Strength', 'Agility', 'Vitality', 'Endurance', 'Precision'];
  const HEADING: Record<string, string> = { Stamina: 'Max stamina' };

  async function openRules(page: Page) {
    await quietArrivals(page.context());
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/?mode=fixture&rules=v4');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  }
  const myStats = (page: Page) => openMenuSection(page, 'My gladiator', 'Attributes and stats');
  const labelsOf = async (scope: Locator) => (await scope.locator('[data-profile-stat-help] button[aria-expanded]').allTextContents()).map(label => label.trim());
  const button = (scope: Locator, label: string) => scope.getByRole('button', { name: label, exact: true });
  /** A figure without its exact value in brackets ("46 (45.71)" is "46"). */
  const shown = (figure: string) => figure.replace(/ \([^)]*\)/g, '').trim();

  /** Opens a label's tooltip the way the project's device does: a tap on the phone, a click elsewhere. Pressing again closes it. */
  async function press(page: Page, info: TestInfo, target: Locator) {
    if (info.project.name === 'mobile') await target.tap(); else await target.click();
  }

  test('every attribute and stat on My gladiator opens its tooltip by hover and by keyboard, one at a time', async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1440, height: 900 });
    await openRules(page);
    const menu = await myStats(page);
    const tips = menu.locator('[role="tooltip"]');
    const labels = await labelsOf(menu.locator('[data-section="attributes"]'));
    expect(labels).toEqual([...ATTRIBUTES, 'Health', 'Damage', 'Attack speed', 'Armor', 'Aim', 'Critical', 'Critical damage']);
    for (const label of labels) {
      const name = button(menu, label);
      await expect(name).toHaveCSS('text-decoration-style', 'dotted');
      if (info.project.name === 'mobile') await name.tap();
      else await name.hover();
      await expect(tips).toHaveCount(1);
      await expect(tips.locator('[data-tip-heading]')).toHaveText(label);
      await expect(tips.locator('[data-tip-group="How it adds up"]')).toBeVisible();
      await expect(name).toHaveAccessibleDescription(/How it adds up/);
      await expect(tips).toHaveCSS('background-color', 'rgb(38, 35, 49)');
      await expect(tips).toHaveCSS('border-radius', '8px');
      await page.keyboard.press('Escape');
      await expect(tips).toHaveCount(0);
      if (info.project.name !== 'mobile') await page.mouse.move(2, 2);
    }
    if (info.project.name !== 'mobile') {
      for (const label of labels) {
        const name = button(menu, label);
        // Back and on again by Tab, so the focus is a keyboard's.
        await name.focus();
        await page.keyboard.press('Shift+Tab');
        await page.keyboard.press('Tab');
        await expect(name).toBeFocused();
        await expect(tips).toHaveCount(1);
        await expect(tips.locator('[data-tip-heading]')).toHaveText(label);
        await page.keyboard.press('Escape');
        await expect(tips).toHaveCount(0);
      }
      await button(menu, 'Damage').click();
      await expect(tips).toHaveCount(1);
      expect(await contrastIssues(menu), 'the open tooltip').toEqual([]);
      await page.keyboard.press('Escape');
    }
    // Stamina (Level and stamina) and Load (Worn equipment) explain themselves too.
    for (const [section, label] of [['Level and stamina', 'Stamina'], ['Worn equipment', 'Load']] as const) {
      await openMenuSection(page, 'My gladiator', section);
      await press(page, info, button(menu, label));
      await expect(tips).toHaveCount(1);
      await expect(tips.locator('[data-tip-heading]')).toHaveText(HEADING[label] ?? label);
      await expect(tips.locator('[data-tip-group="How it adds up"]')).toBeVisible();
      await page.keyboard.press('Escape');
    }
  });

  test('a visitor’s profile card shows the tips from the published build, without the potion note', async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1440, height: 900 });
    await openRules(page);
    const menu = await myStats(page);
    await press(page, info, button(menu, 'Health'));
    await expect(menu.getByRole('tooltip')).toContainText('A health potion heals');
    await page.keyboard.press('Escape');
    await closeMenu(page);
    const lucilla = await openFromList(page, 'Lucilla');
    await press(page, info, button(lucilla, 'Health'));
    const tip = lucilla.getByRole('tooltip');
    await expect(tip).toContainText('How much damage you can take before you fall.');
    await expect(tip.locator('[data-tip-group="How it adds up"]')).toContainText('Vitality');
    await expect(tip).not.toContainText('potion');
    await page.keyboard.press('Escape');
    // On a desktop window too the breakdown ends above the card's actions.
    await press(page, info, button(lucilla, 'Critical damage'));
    const [box, actions] = [await tip.boundingBox(), await lucilla.locator('[data-card-actions]').boundingBox()];
    expect(box!.y + box!.height).toBeLessThanOrEqual(actions!.y + 0.5);
    await page.keyboard.press('Escape');
    // Her spear is in her build: Damage starts from it.
    await press(page, info, button(lucilla, 'Damage'));
    await expect(tip.locator('[data-tip-group="How it adds up"]')).toContainText('Spear (common)');
  });

  // A tall tooltip below its row would itself make the card read as scrolling, and then reach over the actions (fix round 1).
  test('a tall tooltip on a visitor’s card never covers the card’s actions', async ({ page }, info) => {
    // 1440 × 900, where the card fits the window, and 1280 × 720, where the card itself scrolls.
    for (const size of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
      await page.setViewportSize(size);
      await openRules(page);
      const lucilla = await openFromList(page, 'Lucilla');
      const tip = lucilla.getByRole('tooltip');
      const actions = lucilla.locator('[data-card-actions]');
      for (const label of ['Health', 'Damage', 'Armor', 'Aim']) {
        // At the card's end, where a short window's card shows its stats and its actions together.
        await lucilla.evaluate(card => { card.scrollTop = card.scrollHeight; });
        await press(page, info, button(lucilla, label));
        await expect(tip.locator('[data-tip-heading]')).toHaveText(label);
        await expect(tip.locator('[data-tip-group="Arena and tournaments"]')).toHaveCount(1);
        const [box, under] = [(await tip.boundingBox())!, (await actions.boundingBox())!];
        const covers = box.y < under.y + under.height - 0.5 && box.y + box.height > under.y + 0.5;
        expect(covers, `${label} over the actions at ${size.width} × ${size.height}`).toBe(false);
        await page.keyboard.press('Escape');
        await expect(tip).toHaveCount(0);
      }
    }
  });

  test('a tap inside a tooltip keeps it open, and a finger drags a clipped one', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'Touch only.');
    // Short enough that Damage's breakdown does not fit beside its row.
    await page.setViewportSize({ width: 360, height: 520 });
    await openRules(page);
    const menu = await myStats(page);
    await button(menu, 'Damage').tap();
    const tip = menu.getByRole('tooltip');
    await expect(tip).toBeVisible();
    expect(await tip.evaluate(element => element.scrollHeight > element.clientHeight), 'clipped at this height').toBe(true);
    await tip.locator('[data-tip-heading]').tap();
    await expect(tip).toBeVisible();
    const box = (await tip.boundingBox())!;
    const session = await page.context().newCDPSession(page);
    const x = box.x + box.width / 2;
    let y = box.y + box.height - 20;
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
    for (let step = 0; step < 10; step++) {
      y -= 8;
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y }] });
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => tip.evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(tip).toBeVisible();
  });

  test('the tooltip number equals the number beside it', async ({ page }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1440, height: 900 });
    await openRules(page);
    async function check(scope: Locator, where: string) {
      const labels = (await labelsOf(scope)).filter(label => !ATTRIBUTES.includes(label));
      expect(labels.length, where).toBeGreaterThanOrEqual(6);
      for (const label of labels) {
        const row = scope.locator('[data-profile-stat-help]').filter({ has: page.getByRole('button', { name: label, exact: true }) });
        // The row's value and its Arena line, read before the tooltip is in the row.
        const [value, arena] = await row.evaluate(element => {
          const cell = element.querySelector('dd, :scope > span:last-child')!;
          const line = cell.querySelector('[data-testid="arena-line"]');
          return [(cell.textContent ?? '').replace(line?.textContent ?? '', ''), line?.textContent ?? ''];
        });
        await press(page, info, button(scope, label));
        const tip = scope.locator('[role="tooltip"]');
        const total = (group: string) => tip.locator(`[data-tip-group="${group}"] [data-tip-total] [data-tip-value]`);
        if (label === 'Aim') {
          if (arena) {
            const share = /(\+[\d.]+%)/.exec(arena)![1];
            await expect(tip.locator('[data-tip-group="Arena and tournaments"] [data-tip-value]', { hasText: share }), `${where} Aim`).toHaveCount(1);
          }
        } else {
          expect(shown((await total('How it adds up').textContent())!), `${where} ${label}`).toBe(value.replace(' of hits', '').trim());
          if (arena) expect(shown((await total('Arena and tournaments').textContent())!), `${where} ${label} Arena`).toBe(arena.replace(/^Arena /, ''));
        }
        await press(page, info, button(scope, label));
        await expect(tip).toHaveCount(0);
      }
    }
    const menu = await myStats(page);
    await check(menu.locator('[data-section="attributes"]'), 'My gladiator');
    // Stamina reads "current / maximum", Load "load / limit": the tooltip's total is the maximum, and the whole Load figure.
    for (const [sectionName, label] of [['Level and stamina', 'Stamina'], ['Worn equipment', 'Load']] as const) {
      await openMenuSection(page, 'My gladiator', sectionName);
      const row = menu.locator('[data-profile-stat-help]').filter({ has: page.getByRole('button', { name: label, exact: true }) });
      const written = (await row.textContent())!.replace(label, '').trim();
      await press(page, info, button(menu, label));
      const total = (await menu.locator('[role="tooltip"] [data-tip-group="How it adds up"] [data-tip-total] [data-tip-value]').textContent())!.trim();
      if (label === 'Stamina') expect(written.endsWith(`/ ${shown(total)}`), `Stamina ${written} and ${total}`).toBe(true);
      else expect(written.startsWith(total), `Load ${written} and ${total}`).toBe(true);
      await page.keyboard.press('Escape');
    }
    await closeMenu(page);
    await check(await openFromList(page, 'Lucilla'), 'Lucilla’s card');
  });

  test('tooltips stay on screen at 360 px', async ({ page }, info) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await openRules(page);
    /** The tooltip inside the screen's width and the scroll area around its label; returns it and the label's boxes. */
    async function inside(scope: Locator, label: string) {
      const tip = scope.locator('[role="tooltip"]');
      await expect(tip).toHaveCount(1);
      const boxes = await tip.evaluate(element => {
        const row = element.closest('[data-profile-stat-help]')!;
        let port: Element | null = row.parentElement;
        while (port && !/(auto|scroll)/.test(getComputedStyle(port).overflowY)) port = port.parentElement;
        const box = (of: Element) => { const r = of.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
        return { tip: box(element), port: box(port!), label: box(row.querySelector('button')!) };
      });
      expect(boxes.tip.left, `${label} left`).toBeGreaterThanOrEqual(Math.max(0, boxes.port.left) - 0.5);
      expect(boxes.tip.right, `${label} right`).toBeLessThanOrEqual(Math.min(360, boxes.port.right) + 0.5);
      expect(boxes.tip.top, `${label} top`).toBeGreaterThanOrEqual(boxes.port.top - 0.5);
      expect(boxes.tip.bottom, `${label} bottom`).toBeLessThanOrEqual(boxes.port.bottom + 0.5);
      expect(await noHorizontalScroll(page)).toBe(true);
      return boxes;
    }
    const menu = await myStats(page);
    const last = button(menu, 'Critical damage');
    await last.evaluate(element => {
      let port: Element | null = element.parentElement;
      while (port && !/(auto|scroll)/.test(getComputedStyle(port).overflowY)) port = port.parentElement;
      port!.scrollTop = port!.scrollHeight;
    });
    await press(page, info, last);
    const bottom = await inside(menu, 'Critical damage');
    expect(bottom.tip.bottom, 'above its label at the bottom').toBeLessThanOrEqual(bottom.label.top + 0.5);
    await captureTaskShot(page, `stat-tip-panel-${info.project.name}-360.png`);
    await press(page, info, menu.getByRole('heading', { name: 'Stats', exact: true }));
    await expect(menu.locator('[role="tooltip"]')).toHaveCount(0);
    await closeMenu(page);
    // The card's right-most stats: the tiles' right column.
    const lucilla = await openFromList(page, 'Lucilla');
    const tiles = section(page, 'Lucilla', 'Stats').locator('dl > div');
    const rights = await tiles.evaluateAll(all => all.map(tile => tile.getBoundingClientRect().right));
    const rightMost = tiles.nth(rights.lastIndexOf(Math.max(...rights))).getByRole('button');
    await rightMost.scrollIntoViewIfNeeded();
    await press(page, info, rightMost);
    await inside(lucilla, 'the right-most stat');
    // A tall breakdown stays inside the card's body: the actions under it are never covered.
    const [tipBox, actions] = [await lucilla.getByRole('tooltip').boundingBox(), await lucilla.locator('[data-card-actions]').boundingBox()];
    expect(tipBox!.y + tipBox!.height).toBeLessThanOrEqual(actions!.y + 0.5);
    await captureTaskShot(page, `stat-tip-card-${info.project.name}-360.png`);
    await press(page, info, lucilla.getByRole('heading', { name: 'Lucilla' }));
    await expect(lucilla.locator('[role="tooltip"]')).toHaveCount(0);
  });
});
