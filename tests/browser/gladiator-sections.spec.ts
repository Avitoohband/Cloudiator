import { expect, test, type Locator, type Page } from './fixtures';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { ownerFixture } from '../fixtures/domain';
import { screenToWorld, worldToScreen } from '../../src/game/iso';
import { hidesActor } from '../../src/game/depth';
import { SLOT_MS } from '../../src/game/lighting';
import { campOccluders } from '../fixtures/camp-occluders';
import { dungeonLiveData, routeLiveReads, seedSession } from './live-routes';
import { campReady, closeMenu, openMenu, quietArrivals } from './shell-helpers';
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

  // 2.0.4 Meadow camp (Task 8): the camera is unchanged, so this proves the new layout leaves the owner findable wherever a station puts them.
  test('Find my gladiator keeps the owner visible and tappable in every zone', async ({ page }, info) => {
    const phone = info.project.name === 'mobile';
    await page.setViewportSize(phone ? { width: 360, height: 780 } : { width: 1280, height: 720 });
    await page.emulateMedia({ reducedMotion: 'reduce' }); // a move to another zone takes its place at once, not mid-walk
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture'); await campReady(page);
    const ownerId = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors[0].gladiatorId);
    const base = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    const slotStart = base - (base % SLOT_MS);
    const occluders = campOccluders();
    const ownerNow = async () => (await campState(page)).actors.find(actor => actor.id === ownerId)!;
    const place = async (location: string, slot: number) => {
      await page.evaluate(({ id, location, slot, at }) => {
        const hook = window.__cloudiatorCamp!, world = hook.world()!;
        // The routine's variant (and so the station) is drawn from the slot, and the clock sets the evening light.
        hook.setWorld({ ...world, slotIndex: world.slotIndex + slot, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: location as typeof a.location } : a)) });
        hook.freezeClock(at);
      }, { id: ownerId, location, slot, at: slotStart + slot * SLOT_MS + 1_200_000 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    };
    // Rest is checked asleep on a cot, found by trying slots.
    const cases: { zone: string; location: string; slots: number[]; want?: (owner: Awaited<ReturnType<typeof ownerNow>>) => boolean }[] = [
      { zone: 'training', location: 'training', slots: [0, 1] },
      { zone: 'rest', location: 'rest', slots: Array.from({ length: 12 }, (_, i) => i), want: owner => owner.action === 'sleep' },
      { zone: 'merchants', location: 'idle', slots: [0, 1] },
      { zone: 'arena', location: 'arena', slots: [0, 1] },
      { zone: 'expedition-gate', location: 'orientation', slots: [0, 1] },
    ];
    const box = (await page.locator('canvas').boundingBox())!;
    for (const { zone, location, slots, want } of cases) {
      let tried = 0;
      for (const slot of slots) {
        await place(location, slot);
        const owner = await ownerNow();
        expect(owner.zone, `${zone} slot ${slot}`).toBe(zone);
        if (want && !want(owner)) continue;
        tried += 1;
        // Somewhere else first, so Find has to move the camera.
        await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x < 30 ? x + 14 : x - 14, y < 30 ? y + 10 : y - 10, 1), { x: owner.x, y: owner.y });
        const menu = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
        await expect(findButton(menu)).toBeEnabled();
        await findButton(menu).click();
        await expect(menu).toBeHidden();
        await expect.poll(async () => (await campState(page)).selected).toBe(ownerId);
        const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), ownerId))!;
        const where = `${zone} slot ${slot} (${owner.action}) at ${owner.x.toFixed(1)},${owner.y.toFixed(1)}`;
        expect(at, where).not.toBeNull();
        expect(at.x, where).toBeGreaterThan(0); expect(at.x, where).toBeLessThan(box.width);
        expect(at.y, where).toBeGreaterThan(0); expect(at.y, where).toBeLessThan(box.height);
        // No building that hides the owner stays drawn over them: each is faded.
        const state = await campState(page), now = state.actors.find(actor => actor.id === ownerId)!;
        const covering = occluders.filter(o => hidesActor(o.image, o.alphaAt, worldToScreen(now.x, now.y))).map(o => o.id);
        for (const id of covering) expect(state.faded, `${where}: ${id} stays over the owner`).toContain(id);
        // A tap on the body reaches the owner: their profile opens. The tap is the middle of the click box (a sleeper's box covers the
        // lying body, and `screenOf`, 20 art px over the feet, lies just over its top edge).
        const { camera } = state;
        const tap = { x: box.x + (now.hit.x + now.hit.width / 2 - camera.worldView.x) * camera.zoom, y: box.y + (now.hit.y + now.hit.height / 2 - camera.worldView.y) * camera.zoom };
        expect(tap.x, where).toBeGreaterThan(box.x); expect(tap.x, where).toBeLessThan(box.x + box.width);
        expect(tap.y, where).toBeGreaterThan(box.y); expect(tap.y, where).toBeLessThan(box.y + box.height);
        // The profile opens; an Arena entrant opens its Arena card instead (a tap on a fighter there).
        const arena = zone === 'arena';
        const answer = arena ? page.getByRole('dialog', { name: 'Arena', exact: true }) : page.getByRole('dialog', { name: /^Profile: /u });
        await expect(answer).toHaveCount(0);
        await page.mouse.click(tap.x, tap.y);
        await expect(answer, where).toBeVisible();
        if (arena) await closeMenu(page);
        else await answer.getByRole('button', { name: 'Close profile', exact: true }).click();
        await expect(answer).toHaveCount(0);
        if (want) break;
      }
      expect(tried, `${zone} was reached`).toBeGreaterThan(0);
    }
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
