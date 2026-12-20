import { expect, test, type Locator, type Page } from './fixtures';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { ownerFixture } from '../fixtures/domain';
import { screenToWorld } from '../../src/game/iso';
import { dungeonLiveData, routeLiveReads, seedSession } from './live-routes';
import { campReady, openMenu, quietArrivals } from './shell-helpers';
import { cosmeticsPanel, openSection, sectionBar, sectionStrip, sectionTab, shownSection } from './section-helpers';
import { supporterFlow } from './supporter-helpers';
import { watchSyncPoll } from './sync-poll';
import { noHorizontalScroll } from './a11y-helpers';

// 2.0.4 part 3 (design Decision 3, panel 2): My gladiator is eight sections. Overview shows the portrait at 41% beside the rows (stacked on a
// phone), Find my gladiator, the gold "Worn equipment ›" and More; Cosmetics and Plan a build are sections of their own.
const production = process.env.PLAYWRIGHT_STATIC === 'true';
const shots = process.env.TASK_SHOTS;
const NAMES = ['Overview', 'Level and stamina', 'Potions', 'Attributes and stats', 'Worn equipment', 'Cosmetics', 'Plan a build', 'History'];
const SHORT = ['Overview', 'Level', 'Potions', 'Stats', 'Worn', 'Cosmetics', 'Build', 'History'];
const tabs = (menu: Locator) => sectionStrip(menu).getByRole('tab');
const findButton = (menu: Locator) => menu.locator('[data-find-gladiator]');
const campState = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);

test.describe('My gladiator sections with a live owner', () => {
  test.skip(production, 'Uses development-only routed owner reads.');

  test('eight_tabs: eight tabs named by the sections; Spend points shows Plan a build; Worn equipment’s Cosmetics › shows Cosmetics', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 780 });
    const flow = await supporterFlow(context, { owned: ['camp-dog'] });
    flow.owner.progression = { ...flow.owner.progression, earnedAttributePoints: flow.owner.progression.earnedAttributePoints + 3 };
    flow.publish();
    await page.clock.install(); const sync = await watchSyncPoll(page);
    await page.goto('/game/'); await campReady(page);
    const menu = await openMenu(page, 'My gladiator');
    await expect(sectionStrip(menu)).toBeVisible({ timeout: 45_000 });
    await expect(tabs(menu)).toHaveCount(8);
    await expect(tabs(menu)).toHaveText(SHORT);
    for (const [n, name] of NAMES.entries()) await expect(tabs(menu).nth(n)).toHaveAccessibleName(name);
    // A look gained since the last visit: the Cosmetics tab's dot, read as its description (the name stays the section's).
    const cosmetics = sectionTab(menu, 'Cosmetics');
    await expect(cosmetics).toHaveAccessibleDescription('');
    flow.owner.looks!.owned.push('christmas-deer'); flow.publish(); await sync.nextSyncPoll();
    await expect(cosmetics).toHaveAccessibleDescription('New looks');
    await expect(cosmetics.locator('[aria-label="New looks"]')).toBeVisible();
    // Spend points › shows Plan a build, its heading focused.
    await openSection(menu, 'Attributes and stats');
    await menu.getByRole('button', { name: 'Spend points', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Plan a build');
    await expect(sectionTab(menu, 'Plan a build')).toHaveAttribute('aria-selected', 'true');
    await expect(menu.locator('[data-section="build"] [data-plan-heading]')).toBeFocused();
    // Worn equipment's Cosmetics › shows the Cosmetics section, its heading focused; the dot goes while it shows.
    await openSection(menu, 'Worn equipment');
    await menu.getByRole('button', { name: 'Cosmetics ›', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Cosmetics');
    await expect(cosmeticsPanel(menu)).toBeVisible();
    await expect(menu.locator('[data-section="cosmetics"] [data-looks-heading]')).toBeFocused();
    await expect(cosmeticsPanel(menu).locator('[data-look="christmas-deer"]')).toContainText('New');
    await expect(cosmetics).toHaveAccessibleDescription('');
    expect(await noHorizontalScroll(page)).toBe(true);
    if (shots && !phone) await page.screenshot({ path: `${shots}/cosmetics-desktop.png` });
  });
});

test.describe('My gladiator Overview (fixture preview)', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');

  test('overview_portrait: the portrait at 41% left of the rows (above them on a phone); the gold Worn equipment ›, and More holds Plan a build', async ({ page }, info) => {
    const phone = info.project.name === 'mobile';
    await page.setViewportSize(phone ? { width: 360, height: 780 } : { width: 1280, height: 720 });
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
    const grid = menu.locator('[data-overview-grid]'), portrait = grid.locator('[data-overview-portrait]'), rows = grid.locator('[data-overview-rows]');
    await expect(portrait.getByTestId('profile-look').locator('[data-layer]').first()).toBeAttached();
    const [g, p, r] = [(await grid.boundingBox())!, (await portrait.boundingBox())!, (await rows.boundingBox())!];
    if (phone) {
      expect(p.y + p.height).toBeLessThanOrEqual(r.y + 1);
    } else {
      expect(p.width / g.width).toBeGreaterThanOrEqual(0.39);
      expect(p.width / g.width).toBeLessThanOrEqual(0.43);
      expect(p.x + p.width).toBeLessThanOrEqual(r.x + 1);
    }
    await expect(findButton(menu)).toHaveText('Find my gladiator');
    const worn = rows.getByRole('button', { name: 'Worn equipment', exact: true });
    await expect(worn).toHaveText('Worn equipment ›');
    await expect(worn).toHaveClass(/\bprimary-button\b/);
    const more = rows.locator('details.more');
    await expect(more.getByRole('button', { name: 'Plan a build', exact: true })).toBeHidden();
    expect(await noHorizontalScroll(page)).toBe(true);
    if (shots) await page.screenshot({ path: `${shots}/${phone ? 'overview-phone-360' : 'overview-desktop'}.png` });
    await more.locator('summary').click();
    await more.getByRole('button', { name: 'Plan a build', exact: true }).click();
    await expect(shownSection(menu)).toHaveText('Plan a build');
    await openSection(menu, 'Overview');
    await worn.click();
    await expect(shownSection(menu)).toHaveText('Worn equipment');
  });

  // Fix round 1 (the controller's screenshot check): on a 360 px phone the bottom bar's Back and Next showed "Level…". They show the
  // sections' short names there ("Level ›"), whole, and keep the full names as their accessible names.
  test('section_bar_whole_at_360: the bottom bar’s Back and Next labels are never cut short on a 360 px phone', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture'); await campReady(page);
    const menu = await openMenu(page, 'My gladiator');
    let checked = 0;
    for (const [index, name] of NAMES.entries()) {
      await openSection(menu, name);
      const bar = sectionBar(menu);
      if (!(await bar.isVisible())) continue;
      const back = bar.getByRole('button', { name: index > 0 ? `Previous section: ${NAMES[index - 1]}` : 'Previous section', exact: true });
      const next = bar.getByRole('button', { name: index < NAMES.length - 1 ? `Next section: ${NAMES[index + 1]}` : 'Next section', exact: true });
      for (const button of [back, next]) {
        const fit = await button.evaluate(element => ({ scroll: element.scrollWidth, client: element.clientWidth, text: element.textContent }));
        expect(fit.scroll, `${name}: ${fit.text}`).toBeLessThanOrEqual(fit.client);
      }
      if (index < NAMES.length - 1) await expect(next).toHaveText(`${SHORT[index + 1]} ›`);
      checked += 1;
    }
    expect(checked).toBeGreaterThanOrEqual(4);
  });

  // Fix round 1 (review Important 1, controller ruling): the desktop window covers the camp's middle, where the camera centres the gladiator,
  // so Find closes the menu on every layout (as the Gladiators list's Find does) and the camp view takes the keyboard.
  test('find_in_camp: Find my gladiator centres the camera on the owner, closes the menu and gives the camp view the focus', async ({ page }) => {
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture'); await campReady(page);
    const ownerId = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors[0].gladiatorId);
    /** The camera centre's distance from the owner, in tiles. */
    const tilesAway = async () => {
      const s = await campState(page), owner = s.actors.find(actor => actor.id === ownerId)!;
      const centre = screenToWorld(s.camera.centerX, s.camera.centerY + 24);
      return Math.hypot(centre.x - owner.x, centre.y - owner.y);
    };
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
    const find = findButton(menu);
    await expect(find).toHaveText('Find my gladiator');
    await expect(find).toBeEnabled();
    // The camera is somewhere else first (a tile far from the owner, whichever way the map has room).
    await page.evaluate(id => {
      const hook = window.__cloudiatorCamp!, owner = hook.state()!.actors.find(actor => actor.id === id)!;
      hook.centerOn(owner.x < 30 ? owner.x + 14 : owner.x - 14, owner.y < 30 ? owner.y + 10 : owner.y - 10, 1);
    }, ownerId);
    await expect.poll(tilesAway).toBeGreaterThan(4);
    await find.click();
    await expect.poll(tilesAway).toBeLessThanOrEqual(2);
    await expect(menu).toBeHidden();
    await expect(page.locator('[data-camp-view] [role="application"]')).toBeFocused();
  });
});

test.describe('Find my gladiator away from the camp (live transport)', () => {
  test.skip(production, 'Routed dungeons use development-only fixture transport.');

  test('find_away_watches: a running Wolf Den run reads Watch: Wolf Den and opens its scene; after its end, before its result, it is disabled with the reason', async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    const fixture = DUNGEON_FIXTURES['full-victory'];
    const user = await seedSession(context);
    await quietArrivals(context);
    await routeLiveReads(context, dungeonLiveData('full-victory', { nowMs: fixture.startsAtMs + 33 * 60_000, owner: ownerFixture, ownerAccountId: user.id }));
    await page.goto('/game/'); await campReady(page);
    const menu = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
    const find = findButton(menu);
    await expect(find).toHaveText('Watch: Wolf Den');
    await expect(find).toHaveAccessibleName('Watch: Wolf Den');
    await find.click();
    const run = page.getByRole('dialog', { name: 'Dungeon', exact: true });
    await expect(run.getByRole('heading', { name: 'Wolf Den' })).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual({ view: 'dungeon', activity: fixture.activityId });
    await page.goBack();
    await expect(run).toHaveCount(0);
    await expect(find).toBeFocused();
    // The run ends; its result is not in yet (the world still shows it away): the same button, still focused, is disabled and says why.
    await page.evaluate(time => window.__cloudiatorShell!.clock.freeze(time), fixture.timeline.completion.settledAtMs + 30_000);
    await expect(find).toHaveText('Find my gladiator');
    await expect(find).toBeDisabled();
    await expect(find).toHaveAccessibleDescription('On the way back. Try again in a minute.');
    await expect(menu.getByText('On the way back. Try again in a minute.', { exact: true })).toBeVisible();
    await expect(find).toBeFocused();
    await find.click({ force: true });
    await expect(run).toHaveCount(0);
    await expect(menu).toBeVisible();
  });
});
