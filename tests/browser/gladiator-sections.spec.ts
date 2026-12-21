import { expect, test, type Locator, type Page } from './fixtures';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { ownerFixture } from '../fixtures/domain';
import { screenToWorld, worldToScreen } from '../../src/game/iso';
import { hidesActor } from '../../src/game/depth';
import { SLOT_MS } from '../../src/game/lighting';
import { idlePlace, type IdlePlace } from '../../src/game/actors';
import { STROLL_TILES_PER_SECOND, strollRoutine } from '../../src/game/stroll';
import { campOccluders } from '../fixtures/camp-occluders';
import { NPC_ROUTINES, planNpcPosition } from '../../src/game/npcs';
import type { MapData } from '../../src/game/assets';
import { readFileSync } from 'node:fs';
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
    const baseSlot = await page.evaluate(() => window.__cloudiatorCamp!.world()!.slotIndex);
    const occluders = campOccluders();
    const coveredAt = (x: number, y: number) => occluders.filter(o => hidesActor(o.image, o.alphaAt, worldToScreen(x, y))).map(o => o.id).sort();
    const ownerNow = async () => (await campState(page)).actors.find(actor => actor.id === ownerId)!;
    const nextFrame = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    /** The owner at `location`, 20 minutes into the slot `slot` slots after the fixture's. */
    const place = async (location: string, slot: number) => {
      await page.evaluate(({ id, location, slotIndex, at }) => {
        const hook = window.__cloudiatorCamp!, world = hook.world()!;
        // The routine's variant (and so the station) is drawn from the slot, and the clock sets the evening light.
        hook.setWorld({ ...world, slotIndex, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: location as typeof a.location } : a)) });
        hook.freezeClock(at);
      }, { id: ownerId, location, slotIndex: baseSlot + slot, at: (baseSlot + slot) * SLOT_MS + 1_200_000 });
      await nextFrame();
    };
    /** The first two slots in which an idle owner heads for `at` (2.0.6: the slot picks where it spends its time). */
    const idleSlots = (at: IdlePlace) => Array.from({ length: 200 }, (_, slot) => slot).filter(slot => idlePlace(ownerId, baseSlot + slot) === at).slice(0, 2);
    // Rest is checked asleep on a cot, found by trying slots.
    const cases: { zone: string; location: string; slots: number[]; want?: (owner: Awaited<ReturnType<typeof ownerNow>>) => boolean }[] = [
      { zone: 'training', location: 'training', slots: [0, 1] },
      { zone: 'rest', location: 'rest', slots: Array.from({ length: 12 }, (_, i) => i), want: owner => owner.action === 'sleep' },
      { zone: 'merchants', location: 'camp', slots: idleSlots('stalls') },
      { zone: 'rest', location: 'camp', slots: idleSlots('campfire') },
      { zone: 'training', location: 'camp', slots: idleSlots('dummies') },
      { zone: 'arena', location: 'arena', slots: [0, 1] },
      { zone: 'expedition-gate', location: 'orientation', slots: [0, 1] },
    ];
    const box = (await page.locator('canvas').boundingBox())!;
    /** Find brings the owner on screen, clear of every building, and a tap on it answers. */
    const findAndTap = async (owner: Awaited<ReturnType<typeof ownerNow>>, name: string, arena = false) => {
      // Somewhere else first, so Find has to move the camera.
      await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x < 30 ? x + 14 : x - 14, y < 30 ? y + 10 : y - 10, 1), { x: owner.x, y: owner.y });
      const menu = await openSection(await openMenu(page, 'My gladiator'), 'Overview');
      await expect(findButton(menu)).toBeEnabled();
      await findButton(menu).click();
      await expect(menu).toBeHidden();
      await expect.poll(async () => (await campState(page)).selected).toBe(ownerId);
      const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), ownerId))!;
      const where = `${name} (${owner.action}) at ${owner.x.toFixed(1)},${owner.y.toFixed(1)}`;
      expect(at, where).not.toBeNull();
      expect(at.x, where).toBeGreaterThan(0); expect(at.x, where).toBeLessThan(box.width);
      expect(at.y, where).toBeGreaterThan(0); expect(at.y, where).toBeLessThan(box.height);
      // No building that hides the owner stays drawn over them: the faded buildings are exactly those over them (the fade lands a
      // scene tick after the selection, so it is polled).
      const state = await campState(page), now = state.actors.find(actor => actor.id === ownerId)!;
      const covering = coveredAt(now.x, now.y);
      await expect.poll(async () => [...(await campState(page)).faded].sort(), { message: `${where}: faded buildings` }).toEqual(covering);
      // A tap reaches the owner: their profile opens. For a standing owner the tap is `screenOf`, the point the camp reports, and it
      // lies inside the click box. A sleeper's box covers the lying body and `screenOf` (20 art px over the feet) lies about 3 art px
      // over its top edge (known offset), so the tap is the middle of the box.
      const { camera } = state;
      const inCanvas = (hit: { x: number; y: number; width: number; height: number }) => ({ left: (hit.x - camera.worldView.x) * camera.zoom, top: (hit.y - camera.worldView.y) * camera.zoom, right: (hit.x + hit.width - camera.worldView.x) * camera.zoom, bottom: (hit.y + hit.height - camera.worldView.y) * camera.zoom });
      const hitBox = inCanvas(now.hit);
      let tap: { x: number; y: number };
      if (owner.action === 'sleep') {
        expect(at.x, where).toBeGreaterThan(hitBox.left); expect(at.x, where).toBeLessThan(hitBox.right);
        expect(hitBox.top - at.y, `${where}: screenOf over the box's top edge`).toBeGreaterThanOrEqual(0);
        expect(hitBox.top - at.y, `${where}: screenOf within 3 art px of the box`).toBeLessThanOrEqual(3 * camera.zoom + 0.5);
        tap = { x: box.x + (hitBox.left + hitBox.right) / 2, y: box.y + (hitBox.top + hitBox.bottom) / 2 };
      } else {
        expect(at.x, where).toBeGreaterThanOrEqual(hitBox.left); expect(at.x, where).toBeLessThanOrEqual(hitBox.right);
        expect(at.y, where).toBeGreaterThanOrEqual(hitBox.top); expect(at.y, where).toBeLessThanOrEqual(hitBox.bottom);
        tap = { x: box.x + at.x, y: box.y + at.y };
      }
      // The profile opens; an Arena entrant opens its Arena card instead (a tap on a fighter there).
      const answer = arena ? page.getByRole('dialog', { name: 'Arena', exact: true }) : page.getByRole('dialog', { name: /^Profile: /u });
      await expect(answer).toHaveCount(0);
      await page.mouse.click(tap.x, tap.y);
      await expect(answer, where).toBeVisible();
      if (arena) await closeMenu(page);
      else await answer.getByRole('button', { name: 'Close profile', exact: true }).click();
      await expect(answer).toHaveCount(0);
    };
    for (const { zone, location, slots, want } of cases) {
      let tried = 0;
      for (const slot of slots) {
        await place(location, slot);
        const owner = await ownerNow();
        expect(owner.zone, `${zone} slot ${slot}`).toBe(zone);
        if (want && !want(owner)) continue;
        tried += 1;
        await findAndTap(owner, `${zone} slot ${slot}`, zone === 'arena');
        if (want) break;
      }
      expect(tried, `${zone} was reached`).toBeGreaterThan(0);
    }
    // 2.0.6: a stroller standing at its first stop (reduced motion), then the same one between two stops, mid-walk.
    const [stroll] = idleSlots('stroll');
    await place('camp', stroll);
    const standing = await ownerNow();
    expect([standing.action, standing.x, standing.y]).toEqual(['idle', standing.stroll![0].x + 0.5, standing.stroll![0].y + 0.5]);
    await findAndTap(standing, `stroll slot ${stroll}`);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.waitForFunction(() => window.__cloudiatorCamp!.state()!.reducedMotion === false);
    const map = JSON.parse(readFileSync('public/assets/camp/map.json', 'utf8')) as MapData;
    const start = (baseSlot + stroll) * SLOT_MS;
    const routine = strollRoutine(ownerId, standing.stroll!, start, map);
    // A quarter of an hour in, the first time the plan has it walking.
    let walkMs = 900_000;
    while (planNpcPosition(routine, map, start + walkMs, STROLL_TILES_PER_SECOND).action !== 'walk') walkMs += 1_000;
    await page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), start + walkMs + 5_000);
    await nextFrame();
    const walking = await ownerNow();
    expect(walking.action).toBe('walk');
    expect(Math.hypot(walking.x - standing.x, walking.y - standing.y)).toBeGreaterThan(1);
    await findAndTap(walking, `stroll slot ${stroll} mid-walk`);
    // No fixture position puts the owner behind a building (the Meadow keeps every station in clear view; 24 slots per zone were probed), so
    // the comparisons above are empty against empty; the next case is the control over a real occluder.
  });

  // Control for the case above: the same exact-fade check, over a real occluder, the North Wall Patrol passing behind a hall (as camp.spec.ts).
  test('Find fades exactly the buildings over a hidden target (control for the zone case)', async ({ page }) => {
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture'); await campReady(page);
    const base = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    const occluders = campOccluders();
    const coveredAt = (x: number, y: number) => occluders.filter(o => hidesActor(o.image, o.alphaAt, worldToScreen(x, y))).map(o => o.id).sort();
    const map = JSON.parse(readFileSync('public/assets/camp/map.json', 'utf8')) as MapData;
    let moment: { periodMs: number; t: number; x: number; y: number; npcId: string } | null = null;
    for (const routine of NPC_ROUTINES) for (let t = 0; t < routine.periodMs && !moment; t += 250) {
      const p = planNpcPosition(routine, map, t);
      if (coveredAt(p.x, p.y).length) moment = { periodMs: routine.periodMs, t, x: p.x, y: p.y, npcId: routine.npcId };
    }
    expect(moment, 'some NPC route passes behind a building').not.toBeNull();
    const cover = coveredAt(moment!.x, moment!.y);
    expect(cover.length).toBeGreaterThan(0);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), base - (base % moment!.periodMs) + moment!.t);
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: moment!.x, y: moment!.y });
    await page.evaluate(id => window.__cloudiatorCamp!.emit('find-character', { gladiatorId: id }), `npc:${moment!.npcId}`);
    await expect.poll(async () => [...(await campState(page)).faded].sort(), { message: 'the hall over the NPC is faded' }).toEqual(cover);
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
