// Patch A item 2: a new player is announced. A gladiator in orientation (its first slot) is new: everyone in the camp, a visitor too,
// sees one banner for about 15 s (paused while hovered or focused), Find takes the camera to the gate, the Gladiators list shows the
// newcomers first with a NEW pill and the camp draws a NEW tag over them. The newcomer's own player is welcomed first. Live mode uses the
// development-only intercepted Supabase transport: the world below has Aster at camp and Ursa (the newest), Nero and Vita in orientation.
import { expect, test, type BrowserContext, type Locator, type Page } from './fixtures';
import type { PublicActor, WorldSnapshot } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { screenToWorld } from '../../src/game/iso';
import { PATCH } from '../../src/lib/patch';
import { contrastIssues, focusDrops, focusedElement, noHorizontalScroll, watchFocus } from './a11y-helpers';
import { routeLiveReads, seedSession, testUser } from './live-routes';
import { chipToggle, cornerChip, expectOwnerShown, openMenu, touchLayout } from './shell-helpers';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const ARRIVALS_KEY = 'cloudiator.arrivals-seen.v1';
const NOW = worldFixture.serverNowMs;
const IDS = { aster: worldFixture.actors[0].gladiatorId, ursa: 'a0000000-0000-4000-8000-000000000001', nero: 'a0000000-0000-4000-8000-000000000002', vita: 'a0000000-0000-4000-8000-000000000003',
  long: 'a0000000-0000-4000-8000-000000000004' };
/** A name of the longest length a gladiator may have (20 characters). */
const LONG_NAME = 'Quintus Maximilianus';

const person = (gladiatorId: string, name: string, classId: PublicActor['classId'], location: PublicActor['location'], startsAtMs: number): PublicActor => ({
  ...worldFixture.actors[0], gladiatorId, name, classId, location, activityId: null, activityStatus: 'active', startsAtMs, endsAtMs: startsAtMs + 4_800_000,
});
const ursa = person(IDS.ursa, 'Ursa', 'guardian', 'orientation', NOW - 60_000);
const nero = person(IDS.nero, 'Nero', 'duelist', 'orientation', NOW - 120_000);
const vita = person(IDS.vita, 'Vita', 'berserker', 'orientation', NOW - 180_000);
const aster = person(IDS.aster, 'Aster', 'guardian', 'camp', NOW - 4_000_000);
const longcomer = person(IDS.long, LONG_NAME, 'duelist', 'orientation', NOW - 30_000);
/** The live world with the given newcomers (Aster at camp). */
const worldOf = (...newcomers: PublicActor[]): WorldSnapshot => ({ ...worldFixture, revision: 'arrivals-1', actors: [aster, ...newcomers] });

/** The banner's slot (a polite status that is always there) and the banner in it. */
const slot = (page: Page) => page.locator('[data-arrival-slot]');
const banner = (page: Page) => page.getByTestId('arrival-banner');
/** What the banner shows, as read on the screen (the wide and the narrow sentence are both in the page, one of them hidden). */
const shown = (page: Page) => banner(page).evaluate(el => (el as HTMLElement).innerText);
const waitForCamp = (page: Page, actors: number) => page.waitForFunction(n => {
  const length = window.__cloudiatorCamp?.state()?.ready === true ? window.__cloudiatorCamp.world()?.actors.length : undefined;
  return length === n;
}, actors, { timeout: 45_000 });
const seenOnDevice = (page: Page) => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? '[]') as string[], ARRIVALS_KEY);
const boxOf = async (locator: Locator) => (await locator.boundingBox())!;
/** How far the camera's centre is from where `name` is drawn (the camp's own pixels: the camera centres a gladiator 24 px over their feet). */
const cameraFrom = (page: Page, name: string) => page.evaluate(([who]) => {
  const s = window.__cloudiatorCamp!.state()!, a = s.actors.find(actor => actor.name === who)!;
  return { x: s.camera.centerX - (a.x - a.y) * 32, y: s.camera.centerY - ((a.x + a.y) * 16 - 24) };
}, [name]);
const near = async (page: Page, name: string) => { const d = await cameraFrom(page, name); return Math.hypot(d.x, d.y); };
/**
 * Records in the page, on the clock the banner counts on (the fake one, when a test installs it), when the arrival banner last appeared:
 * `window.__shownAt`. Call it before `page.goto`.
 */
const watchBannerShown = (page: Page) => page.addInitScript(() => {
  let present = false;
  new MutationObserver(() => {
    const now = document.querySelector('[data-testid="arrival-banner"]') !== null;
    if (now && !present) (window as unknown as { __shownAt?: number }).__shownAt = performance.now();
    present = now;
  }).observe(document, { childList: true, subtree: true });
});
/** Moves the (installed, paused) clock until the banner has been showing for `seconds` since it last appeared. */
const showingForOn = async (page: Page, seconds: number) => {
  const elapsed = await page.evaluate(() => performance.now() - (window as unknown as { __shownAt: number }).__shownAt);
  await page.clock.runFor(Math.max(0, seconds * 1_000 - elapsed));
};

/** Start the banner after the camp is ready, then advance its clock explicitly. */
async function openTimedArrival(page: Page) {
  const beforeArrival = worldOf();
  const live = await routeLiveReads(page.context(), { world: beforeArrival });
  await page.clock.install();
  await watchBannerShown(page);
  await page.goto('/game/');
  await waitForCamp(page, beforeArrival.actors.length);
  live.setWorld({ ...worldOf(ursa), revision: 'arrivals-2' });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(banner(page)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Find Ursa', exact: true })).toBeEnabled();
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
}
type Box = { x: number; y: number; width: number; height: number };
/** Whether two boxes share no area. */
const clear = (a: Box, b: Box) => a.x >= b.x + b.width - 0.5 || b.x >= a.x + a.width - 0.5 || a.y >= b.y + b.height - 0.5 || b.y >= a.y + a.height - 0.5;
/** Whether what is painted at the middle of `locator` is the locator's own element (or inside it), not something drawn over it. */
const paintedOver = (locator: Locator) => locator.evaluate(el => {
  const r = el.getBoundingClientRect();
  const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return !(top && (el === top || el.contains(top)));
});

test.describe('Patch A: a new player is announced', () => {
  test.skip(production, 'Live mode uses the development-only intercepted Supabase transport.');

  test('announces a newcomer to a visitor, finds them at the gate, and not again on this device', async ({ page, context }) => {
    const world = worldOf(ursa);
    await routeLiveReads(context, { world });
    await page.goto('/game/');
    await waitForCamp(page, world.actors.length);

    // A visitor sees it: a polite status with the eyebrow and the sentence (the phone's drops "in the camp").
    await expect(banner(page)).toBeVisible();
    await expect(slot(page)).toHaveAttribute('role', 'status');
    const compact = await touchLayout(page);
    const text = await shown(page);
    expect(text).toContain('NEW ARRIVAL');
    expect(text).toContain(compact ? 'Ursa, a new Guardian, has arrived. Say hello at the gate!' : 'Ursa, a new Guardian, has arrived in the camp. Say hello at the gate!');
    expect(text).not.toContain('Welcome');
    await expect(banner(page).locator('b:visible')).toHaveText('Ursa');
    // Its words read well on the shell's glass over the camp.
    expect(await contrastIssues(banner(page))).toEqual([]);

    // Find Ursa centres the camera on them (their spot is in the gate zone, two tiles from the gate (41, 22)) and closes the banner.
    expect(await near(page, 'Ursa'), 'the camera starts elsewhere').toBeGreaterThan(100);
    await page.getByRole('button', { name: 'Find Ursa', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(await near(page, 'Ursa')).toBeLessThan(40);
    const camera = await page.evaluate(() => window.__cloudiatorCamp!.state()!.camera);
    const centre = screenToWorld(camera.centerX, camera.centerY + 24);
    expect(Math.hypot(centre.x - 41.5, centre.y - 22.5), 'the camera centre, in tiles from the gate').toBeLessThanOrEqual(2.5);
    const spot = await page.evaluate(() => window.__cloudiatorCamp!.state()!.actors.find(a => a.name === 'Ursa'));
    expect(spot).toMatchObject({ zone: 'expedition-gate', marker: 'NEW' });

    // Remembered on this device: after a reload there is no banner, and the key holds Ursa's id.
    expect(await seenOnDevice(page)).toEqual([IDS.ursa]);
    await page.reload();
    await waitForCamp(page, world.actors.length);
    await page.waitForTimeout(1_000);
    await expect(banner(page)).toHaveCount(0);
    expect(await seenOnDevice(page)).toEqual([IDS.ursa]);
  });

  test('merges arrivals, and welcomes the newcomer’s own player first', async ({ page, context }) => {
    const world = worldOf(vita, nero, ursa);
    const owner = { ...structuredClone(ownerFixture), gladiatorId: IDS.ursa, name: 'Ursa' };
    await routeLiveReads(context, { world, owner });
    await page.goto('/game/');
    await waitForCamp(page, world.actors.length);
    // A visitor: three arrivals share one banner, the newest named first; Find goes to them.
    await expect(banner(page)).toBeVisible();
    expect(await shown(page)).toContain('Ursa and 2 others have arrived in the camp.');
    await expect(banner(page).locator('b:visible')).toHaveText('Ursa');
    await expect(page.getByRole('button', { name: 'Find Ursa', exact: true })).toBeEnabled();

    // Ursa's own player, signed in: the welcome comes first, alone, with the same Find and ×.
    await seedSession(context, testUser('ursa@example.invalid'));
    await page.reload();
    await expectOwnerShown(page, 'Ursa');
    await waitForCamp(page, world.actors.length);
    await expect(banner(page)).toHaveAttribute('data-kind', 'welcome');
    expect(await shown(page)).toContain('Welcome to the camp, Ursa! Everyone here has been told you arrived.');
    expect(await shown(page)).not.toContain('others');
    await expect(page.getByRole('button', { name: 'Find Ursa', exact: true })).toBeEnabled();
    // Closing it remembers only Ursa, and the others' banner takes its place.
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(banner(page)).toHaveAttribute('data-kind', 'arrival');
    expect(await shown(page)).toContain('Nero and Vita have arrived in the camp.');
    expect(await seenOnDevice(page)).toEqual([IDS.ursa]);
    await expect(banner(page).locator('b:visible')).toHaveText('Nero');
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(await seenOnDevice(page)).toEqual([IDS.ursa, IDS.nero, IDS.vita]);
  });

  test('times the arrival banner to 15 s and remembers the newcomer', async ({ page }) => {
    await openTimedArrival(page);
    // 14.5 s: still there, not fading. 15.5 s: gone, and remembered.
    await showingForOn(page, 14.5);
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).not.toHaveAttribute('data-fading', 'true');
    await showingForOn(page, 15.5);
    await expect(banner(page)).toHaveCount(0);
    expect(await seenOnDevice(page)).toEqual([IDS.ursa]);
  });

  test('pauses the arrival banner timer while hovered', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'This case uses pointer hover.');
    await openTimedArrival(page);
    await showingForOn(page, 10);
    const box = await boxOf(banner(page));
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await showingForOn(page, 30);
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).not.toHaveAttribute('data-fading', 'true');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height + 200);
    await page.clock.runFor(4_500);
    await expect(banner(page)).toBeVisible();
    await page.clock.runFor(1_000);
    await expect(banner(page)).toHaveCount(0);
  });

  test('pauses the arrival banner timer while Find is focused', async ({ page }) => {
    await openTimedArrival(page);
    await showingForOn(page, 10);
    const find = page.getByRole('button', { name: 'Find Ursa', exact: true });
    await find.focus();
    await expect(find).toBeFocused();
    await showingForOn(page, 30);
    await expect(banner(page)).toBeVisible();
    await expect(banner(page)).not.toHaveAttribute('data-fading', 'true');
    await find.blur();
    await page.clock.runFor(4_500);
    await expect(banner(page)).toBeVisible();
    await page.clock.runFor(1_000);
    await expect(banner(page)).toHaveCount(0);
  });

  test('removes the arrival banner at 15 s without fading in reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openTimedArrival(page);
    await showingForOn(page, 14.5);
    await expect(banner(page)).toBeVisible();
    await showingForOn(page, 15.05);
    await expect(banner(page)).toHaveCount(0, { timeout: 250 });
  });

  test('marks the newcomer NEW at the gate and lists them first', async ({ page, context }) => {
    const world = worldOf(ursa, nero);
    await routeLiveReads(context, { world });
    await page.goto('/game/');
    await waitForCamp(page, world.actors.length);
    // The camp: an always-visible NEW tag over each newcomer at the gate, none over anyone else.
    const markers = () => page.evaluate(() => Object.fromEntries(window.__cloudiatorCamp!.state()!.actors.filter(a => a.kind === 'player').map(a => [a.name, a.marker])));
    expect(await markers()).toEqual({ Ursa: 'NEW', Nero: 'NEW', Aster: null });
    // Once a newcomer is past orientation the tag goes (the world the scene is given next).
    await page.evaluate(w => window.__cloudiatorCamp!.setWorld(w), { ...world, revision: 'arrivals-2', actors: [aster, { ...ursa, location: 'camp' as const }, nero] });
    await expect.poll(markers).toEqual({ Ursa: null, Nero: 'NEW', Aster: null });
    await page.evaluate(w => window.__cloudiatorCamp!.setWorld(w), world);
    await expect.poll(markers).toEqual({ Ursa: 'NEW', Nero: 'NEW', Aster: null });
    // The tag is drawn, not only named: close up on Ursa the camp has a box for her nameplate and one for the NEW tag over it; Aster has the nameplate only.
    const plates = (name: string) => page.evaluate(who => window.__cloudiatorCamp!.state()!.actors.find(a => a.name === who)!.plates.length, name);
    await page.evaluate(([x, y]) => window.__cloudiatorCamp!.centerOn(x, y, 2), [39.5, 22.5]);
    await expect.poll(() => plates('Ursa')).toBe(2);
    expect(await plates('Aster')).toBeLessThanOrEqual(1);

    // The Gladiators list: the count, then NEW IN CAMP with the newest first and a NEW pill each, then EVERYONE with the rest.
    const roster = await openMenu(page, 'Gladiators');
    // The banner covers neither the open menu (the panel beside the rail, or the sheet) nor the corner chip.
    await expect(banner(page)).toBeVisible();
    expect(clear(await boxOf(banner(page)), await boxOf(roster)), 'the banner and the open menu').toBe(true);
    expect(clear(await boxOf(banner(page)), await boxOf(cornerChip(page))), 'the banner and the chip').toBe(true);
    const text = () => roster.evaluate(el => (el as HTMLElement).innerText);
    const list = await text();
    expect(list.indexOf('3 players')).toBeLessThan(list.indexOf('NEW IN CAMP'));
    expect(list.indexOf('NEW IN CAMP')).toBeLessThan(list.indexOf('Ursa'));
    expect(list.indexOf('Ursa')).toBeLessThan(list.indexOf('Nero'));
    expect(list.indexOf('Nero')).toBeLessThan(list.indexOf('EVERYONE'));
    expect(list.indexOf('EVERYONE')).toBeLessThan(list.indexOf('Aster'));
    const fresh = roster.getByRole('list', { name: 'New in camp' });
    await expect(fresh.getByRole('listitem')).toHaveCount(2);
    await expect(fresh.getByRole('listitem').first()).toContainText('Ursa');
    await expect(fresh.getByRole('listitem').first()).toContainText('NEW');
    await expect(fresh.getByRole('listitem').first()).toContainText('Guardian · Level 1 · Bronze league · Arriving at camp');
    await expect(roster.getByRole('list', { name: 'Gladiators' }).getByRole('listitem')).toHaveCount(1);
    await expect(roster.getByRole('button', { name: /^Profile: Ursa$/ })).toHaveCount(1);
    await roster.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)));
    expect(await contrastIssues(roster)).toEqual([]);

    // The filter applies to both parts: "ne" matches Nero (new) only, "as" Aster only, "r" all three.
    const filter = roster.getByRole('searchbox', { name: 'Filter by name' });
    await filter.fill('ne');
    await expect(fresh.getByRole('listitem')).toHaveCount(1);
    await expect(roster.getByText('EVERYONE')).toHaveCount(0);
    await filter.fill('as');
    await expect(roster.getByText('NEW IN CAMP')).toHaveCount(0);
    await expect(roster.getByText('EVERYONE')).toHaveCount(0);
    await expect(roster.getByRole('list', { name: 'Gladiators' }).getByRole('listitem')).toHaveCount(1);
    await filter.fill('r');
    await expect(roster.getByText('NEW IN CAMP')).toBeVisible();
    await expect(roster.getByText('EVERYONE')).toBeVisible();
  });

  test('disables Find while the camp view is unavailable, with the reason', async ({ page, context }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
      } as typeof original;
    });
    await routeLiveReads(context, { world: worldOf(ursa) });
    await page.goto('/game/');
    await expect(page.getByText(/needs WebGL/)).toBeVisible({ timeout: 30_000 });
    await expect(banner(page)).toBeVisible();
    const find = page.getByRole('button', { name: 'Find Ursa', exact: true });
    await expect(find).toBeDisabled();
    await expect(find).toHaveAccessibleDescription('The camp view is unavailable, so gladiators cannot be shown on the map.');
    // × still closes it.
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('phone: under the chip, full width; Find closes the open sheet', async ({ page, context }) => {
      const world = worldOf(ursa);
      await routeLiveReads(context, { world });
      await page.goto('/game/');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      expect(await touchLayout(page)).toBe(true);
      // Under the chip, full width with 12 px gutters.
      const chip = await boxOf(cornerChip(page));
      const box = await boxOf(banner(page));
      expect(box.y).toBeGreaterThan(chip.y + chip.height);
      expect(box.x).toBeCloseTo(12, 0);
      expect(390 - (box.x + box.width)).toBeCloseTo(12, 0);
      // The phone's sentence and button; both buttons are 44 px targets, and the banner covers neither ☰ nor the chip.
      expect(await shown(page)).toContain('📯 NEW ARRIVAL');
      expect(await shown(page)).toContain('Ursa, a new Guardian, has arrived. Say hello at the gate!');
      expect(await shown(page)).not.toContain('in the camp');
      for (const name of ['Find Ursa', 'Dismiss']) {
        const target = await boxOf(page.getByRole('button', { name, exact: true }));
        expect(target.height, name).toBeGreaterThanOrEqual(44);
        expect(target.width, name).toBeGreaterThanOrEqual(44);
      }
      const burger = await boxOf(page.getByRole('button', { name: 'Menus', exact: true }));
      expect(box.y + box.height).toBeLessThan(burger.y);
      expect(await contrastIssues(banner(page))).toEqual([]);

      // With Gladiators open, Find closes the sheet and takes the camera to Ursa.
      await openMenu(page, 'Gladiators');
      await expect(page.locator('[data-sheet="open"]')).toHaveCount(1);
      await page.getByRole('button', { name: 'Find Ursa', exact: true }).first().click();
      await expect(page.locator('[data-sheet]')).toHaveCount(0);
      await expect(banner(page)).toHaveCount(0);
      expect(await near(page, 'Ursa')).toBeLessThan(40);
    });

    test('phone: at 360 × 740 it fits, with no sideways scroll', async ({ page, context }) => {
      // Three arrivals make the longest sentence; the welcome is the longest of all, so the owner's view is checked too.
      const world = worldOf(ursa, nero, vita);
      const owner = { ...structuredClone(ownerFixture), gladiatorId: IDS.ursa, name: 'Ursa' };
      await seedSession(context, testUser('ursa@example.invalid'));
      await routeLiveReads(context, { world, owner });
      await page.setViewportSize({ width: 360, height: 740 });
      await page.goto('/game/');
      await expectOwnerShown(page, 'Ursa');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toHaveAttribute('data-kind', 'welcome');
      expect(await noHorizontalScroll(page)).toBe(true);
      const box = await boxOf(banner(page));
      expect(box.x).toBeGreaterThanOrEqual(12 - 0.5);
      expect(box.x + box.width).toBeLessThanOrEqual(360 - 12 + 0.5);
      const chip = await boxOf(cornerChip(page));
      expect(box.y).toBeGreaterThan(chip.y + chip.height);
      const burger = await boxOf(page.getByRole('button', { name: 'Menus', exact: true }));
      expect(box.y + box.height).toBeLessThan(burger.y);
      // Nothing of the banner is cut off: its text and both buttons lie inside its box.
      for (const name of ['Find Ursa', 'Dismiss']) {
        const target = await boxOf(page.getByRole('button', { name, exact: true }));
        expect(target.x, name).toBeGreaterThanOrEqual(box.x);
        expect(target.x + target.width, name).toBeLessThanOrEqual(box.x + box.width + 0.5);
        expect(target.y + target.height, name).toBeLessThanOrEqual(box.y + box.height + 0.5);
      }
    });
  });

  test('does not come back after a world poll when storage throws', async ({ page, context }) => {
    // Blocked site data: touching localStorage throws, as in a private window with every cookie blocked.
    await page.addInitScript(() => { Object.defineProperty(window, 'localStorage', { get() { throw new Error('blocked'); } }); });
    const world = worldOf(ursa);
    const live = await routeLiveReads(context, { world });
    await page.clock.install();
    await page.goto('/game/');
    await waitForCamp(page, world.actors.length);
    await expect(banner(page)).toBeVisible();
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
    // A new revision of the same world is read at the next poll: the banner stays closed for the page's life.
    const loads = live.count('world_actor_reads');
    live.setWorld({ ...world, revision: 'arrivals-2' });
    await expect.poll(async () => { await page.clock.fastForward(5_000); return live.count('world_actor_reads'); }, { timeout: 30_000 }).toBeGreaterThan(loads);
    await page.waitForFunction(() => window.__cloudiatorCamp?.world()?.revision === 'arrivals-2', null, { timeout: 15_000 });
    await page.waitForTimeout(500);
    await expect(banner(page)).toHaveCount(0);
  });

  // Fix round 1: the banner never covers the camp's controls (the spec's anti-goal), whatever the chip's width.
  test.describe('on a pointer window', () => {
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'A pointer layout: the desktop project.'); });

    test('keeps clear of the chip with a 20-character name and a 5-digit purse', async ({ page, context }) => {
      await seedSession(context);
      const owner = { ...structuredClone(ownerFixture), name: LONG_NAME, wallets: { money: 12_345, renown: 35 } };
      const world = worldOf(ursa);
      await routeLiveReads(context, { world, owner });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto('/game/');
      await expectOwnerShown(page, LONG_NAME);
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      // The chip is far wider than Aster's (371 px): the banner is not beside it any more, and nothing of the chip is painted over.
      await expect.poll(async () => clear(await boxOf(banner(page)), await boxOf(cornerChip(page)))).toBe(true);
      expect((await boxOf(cornerChip(page))).width).toBeGreaterThan(450);
      expect(await paintedOver(cornerChip(page).getByTestId('chip-name'))).toBe(false);
      expect(await paintedOver(cornerChip(page).getByRole('button', { name: /Messages/ }))).toBe(false);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    test('stays in the top row while the chip’s menu or messages panel is open: they never meet there', async ({ page, context }) => {
      await seedSession(context);
      const world = worldOf(ursa);
      await routeLiveReads(context, { world, owner: structuredClone(ownerFixture) });
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto('/game/');
      await expectOwnerShown(page, 'Aster');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      await expect(slot(page)).toHaveAttribute('data-stacked', 'false');
      await chipToggle(page).click();
      const menu = cornerChip(page).getByRole('group', { name: 'Account', exact: true });
      await expect(menu).toBeVisible();
      await expect(banner(page).getByRole('button', { name: 'Find Ursa', exact: true })).toBeVisible();
      expect(clear(await boxOf(banner(page)), await boxOf(menu))).toBe(true);
      await page.keyboard.press('Escape');
      await cornerChip(page).locator('[data-messages-button]').click();
      const panel = page.getByRole('region', { name: 'Messages', exact: true });
      await expect(panel).toBeVisible();
      await expect(banner(page).getByRole('button', { name: 'Find Ursa', exact: true })).toBeVisible();
      expect(clear(await boxOf(banner(page)), await boxOf(panel))).toBe(true);
    });

    test('is not painted over the fixture pill, and does not cover it', async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto('/game/?mode=fixture');
      await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
      await expect(banner(page)).toBeVisible();
      const pill = page.getByText('Fixture mode — progress is not saved online');
      await expect(pill).toBeVisible();
      expect(clear(await boxOf(banner(page)), await boxOf(pill)), 'the banner and the pill').toBe(true);
    });

    test('leaves an open menu panel alone in a narrow window, and shows the banner when it closes, for its 15 s from then', async ({ page, context }) => {
      const world = worldOf(ursa);
      const live = await routeLiveReads(context, { world });
      await page.clock.install();
      await watchBannerShown(page);
      await page.setViewportSize({ width: 800, height: 720 });
      // A notice (the sign-in that came back cancelled) is in the column too: it keeps its 320 px, clear of the panel.
      await page.goto('/game/?signin=cancelled');
      await waitForCamp(page, world.actors.length);
      // No panel: the banner is under the chip. A panel opens: the banner waits, so the panel's header and x are not covered.
      await expect(banner(page)).toBeVisible();
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      const roster = await openMenu(page, 'Gladiators');
      await expect(banner(page)).toHaveCount(0);
      const close = roster.locator('[data-menu-close]');
      expect(await paintedOver(close), 'the panel’s x is what is painted at its middle').toBe(false);
      // While it waits, 20 s pass (more than its 15) and a read brings another newcomer: the banner shown later is the latest world's.
      await page.clock.runFor(20_000);
      live.setWorld({ ...world, revision: 'arrivals-2', actors: [aster, ursa, vita] });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.waitForFunction(r => window.__cloudiatorCamp?.world()?.revision === r, 'arrivals-2', { timeout: 15_000 });
      await expect(banner(page)).toHaveCount(0);
      expect(await seenOnDevice(page), 'nothing was told while it waited').toEqual([]);
      // Closing the menu shows it, clear of the chip, with the latest sentence, and it stays its full 15 s from then.
      await close.click();
      // The pointer that closed the menu is where the banner now is: it holds a banner while it hovers, so it moves off, as a person's does.
      await page.mouse.move(40, 650);
      await expect(banner(page)).toBeVisible();
      expect(await shown(page)).toContain('Ursa and Vita have arrived in the camp.');
      expect(clear(await boxOf(banner(page)), await boxOf(cornerChip(page)))).toBe(true);
      await showingForOn(page, 14.5);
      await expect(banner(page)).toBeVisible();
      await showingForOn(page, 15.5);
      await expect(banner(page)).toHaveCount(0);
      expect(await seenOnDevice(page)).toEqual([IDS.ursa, IDS.vita]);
    });

    test('stacks the notices under the banner in the column below the chip, 20-character name and all', async ({ page, context }) => {
      const world = worldOf(longcomer);
      await routeLiveReads(context, { world });
      await page.setViewportSize({ width: 1100, height: 720 });
      await page.goto('/game/?signin=cancelled');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      const notice = page.getByRole('status').filter({ hasText: 'Google sign-in was canceled' });
      await expect(notice).toBeVisible();
      const b = await boxOf(banner(page)), n = await boxOf(notice), chip = await boxOf(cornerChip(page));
      expect(b.height, 'a long name makes a tall banner').toBeGreaterThan(70);
      expect(n.y, 'the notice starts under the banner').toBeGreaterThanOrEqual(b.y + b.height);
      expect(b.y).toBeGreaterThanOrEqual(chip.y + chip.height);
      expect(clear(b, n) && clear(b, chip) && clear(n, chip)).toBe(true);
      // Find keeps its whole name for assistive technology.
      await expect(page.getByRole('button', { name: `Find ${LONG_NAME}`, exact: true })).toBeVisible();
    });
  });

  // Fix round 2: a placement switch never restarts the banner or takes its focus, and the chip's figures do not make it jump.
  test.describe('across the placement threshold', () => {
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'A pointer layout: the desktop project.'); });

    /** Aster's owner view at a window as wide as the top row needs plus `extra` px, with the banner showing and the clock stopped. */
    const open = async (page: Page, context: BrowserContext) => {
      await seedSession(context);
      const world = worldOf(ursa);
      await routeLiveReads(context, { world, owner: structuredClone(ownerFixture) });
      await page.clock.install();
      await watchBannerShown(page);
      await watchFocus(page);
      await page.setViewportSize({ width: 1400, height: 720 });
      await page.goto('/game/');
      await expectOwnerShown(page, 'Aster');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      // The window width at which the top row has just the 380 px it needs beside this chip (and the notices' 320 px).
      const chip = Math.ceil((await boxOf(cornerChip(page))).width);
      const threshold = Math.max(chip, 320) + 12 + 12 + 458 + 380;
      await page.clock.pauseAt(await page.evaluate(() => Date.now() + 100));
      return { threshold };
    };
    const stackedIs = (page: Page, stacked: boolean) => expect(slot(page)).toHaveAttribute('data-stacked', String(stacked));
    const widthTo = async (page: Page, width: number, stacked: boolean) => {
      await page.setViewportSize({ width, height: 720 });
      await stackedIs(page, stacked);
    };

    test('keeps its 15 s across the switches a nudge or the chip makes, and is gone at 15.5 s', async ({ page, context }) => {
      const { threshold } = await open(page, context);
      await widthTo(page, threshold + 6, false);
      // The same element all along: a remount would be a banner that starts its 15 s again.
      await banner(page).evaluate(el => { el.setAttribute('data-probe', 'same'); });
      const same = () => banner(page).getAttribute('data-probe');
      // Nudges of 8 px (a digit of the chip's figures) every 2 s across the line: it goes under the chip at once, and comes back only with 24 px to spare.
      await showingForOn(page, 2); await widthTo(page, threshold - 2, true);
      await showingForOn(page, 4); await widthTo(page, threshold + 6, true);
      await showingForOn(page, 6); await widthTo(page, threshold - 2, true);
      await showingForOn(page, 8); await widthTo(page, threshold + 6, true);
      await showingForOn(page, 10); await widthTo(page, threshold + 40, false);
      await showingForOn(page, 12); await widthTo(page, threshold - 2, true);
      await showingForOn(page, 14); await widthTo(page, threshold + 6, true);
      expect(await same(), 'the banner was never remounted').toBe('same');
      await expect(banner(page)).toBeVisible();
      await expect(banner(page)).not.toHaveAttribute('data-fading', 'true');
      await showingForOn(page, 15.5);
      await expect(banner(page)).toHaveCount(0);
      expect(await seenOnDevice(page)).toEqual([IDS.ursa]);
    });

    test('keeps the focus inside it across the switches', async ({ page, context }) => {
      const { threshold } = await open(page, context);
      await widthTo(page, threshold + 6, false);
      const find = page.getByRole('button', { name: 'Find Ursa', exact: true });
      await find.focus();
      await expect(find).toBeFocused();
      for (const [width, stacked] of [[threshold - 2, true], [threshold + 6, true], [threshold + 40, false], [threshold - 2, true], [threshold + 40, false]] as const) {
        await widthTo(page, width, stacked);
        await expect(find, `focused at ${width} px`).toBeFocused();
      }
      expect(await focusDrops(page), 'the focus never fell to <body>').toEqual([]);
      // The focus holds the countdown, as it always does: far past 15 s, the banner is still there.
      await page.clock.runFor(30_000);
      await expect(banner(page)).toBeVisible();
    });
  });

  test('sets the chip’s figures tabular, so its countdown does not change its width', async ({ page, context }) => {
    await seedSession(context);
    const world = worldOf(ursa);
    await routeLiveReads(context, { world, owner: structuredClone(ownerFixture) });
    await page.goto('/game/');
    await expectOwnerShown(page, 'Aster');
    const numeric = await cornerChip(page).getByTestId('chip-countdown').evaluate(el => getComputedStyle(el).fontVariantNumeric);
    expect(numeric).toContain('tabular-nums');
    const gold = await cornerChip(page).getByTestId('chip-money').evaluate(el => getComputedStyle(el).fontVariantNumeric);
    expect(gold).toContain('tabular-nums');
  });

  test.describe('the notices column', () => {
    test.beforeEach(({}, testInfo) => { test.skip(testInfo.project.name !== 'desktop', 'A pointer layout: the desktop project.'); });

    test('takes the pointer only where a notice is, not in the strip beside a narrower one', async ({ page, context }) => {
      const world = worldOf(ursa);
      const live = await routeLiveReads(context, { world });
      await page.clock.install();
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.goto('/game/?signin=cancelled');
      await waitForCamp(page, world.actors.length);
      // Two notices of different widths: the sign-in that came back cancelled, and a lost connection.
      live.fail('world_revision');
      await page.clock.fastForward(30_000);
      const lost = page.getByRole('status').filter({ hasText: 'Connection lost' });
      const cancelled = page.getByRole('status').filter({ hasText: 'Google sign-in was canceled' });
      await expect(lost).toBeVisible();
      await expect(cancelled).toBeVisible();
      const a = await boxOf(lost), b = await boxOf(cancelled);
      const narrower = a.width < b.width ? a : b, wider = a.width < b.width ? b : a;
      expect(wider.width - narrower.width, 'the notices differ in width, so there is a strip').toBeGreaterThan(8);
      // In the strip (left of the narrower notice, inside the wider one's width) the camp is what is hit; on the notice, the notice.
      const hit = (x: number, y: number) => page.evaluate(([px, py]) => {
        const el = document.elementFromPoint(px!, py!);
        return { camp: el?.closest('[data-camp-view]') !== null, status: el?.closest('[role="status"]') !== null };
      }, [x, y]);
      expect(await hit(wider.x + 3, narrower.y + narrower.height / 2), 'the strip beside the narrower notice').toMatchObject({ camp: true });
      expect(await hit(narrower.x + narrower.width / 2, narrower.y + narrower.height / 2), 'the narrower notice').toMatchObject({ status: true });
    });
  });

  test.describe('on a phone, with a notice', () => {
    test.use({ viewport: { width: 360, height: 740 } });

    test('stacks the notices under the banner at 360 × 740, 20-character name and all', async ({ page, context }) => {
      const world = worldOf(longcomer);
      await routeLiveReads(context, { world });
      await page.goto('/game/?signin=cancelled');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      const notice = page.getByRole('status').filter({ hasText: 'Google sign-in was canceled' });
      await expect(notice).toBeVisible();
      const b = await boxOf(banner(page)), n = await boxOf(notice), chip = await boxOf(cornerChip(page));
      expect(b.height, 'a long name makes a tall banner').toBeGreaterThan(70);
      expect(n.y, 'the notice starts under the banner').toBeGreaterThanOrEqual(b.y + b.height);
      expect(b.y).toBeGreaterThan(chip.y + chip.height);
      expect(clear(b, n)).toBe(true);
      expect(n.x + n.width).toBeLessThanOrEqual(360);
      expect(await noHorizontalScroll(page)).toBe(true);
    });

    // The 1.4 gate shot (final review): at 360 × 740 the open phone bar lay over the stacked banner, and its glass showed the banner's
    // words and Find through it. Like the reload notice, the banner steps aside under the chip's menu and its messages panel.
    test('steps aside, with the reload notice, under the open phone bar and the messages panel, and comes back when they close', async ({ page, context }) => {
      const world = worldOf(ursa);
      await seedSession(context);
      await routeLiveReads(context, { world, owner: structuredClone(ownerFixture), latestPatch: `${Number(PATCH.split('.')[0]) + 1}.0` });
      await page.goto('/game/');
      await expectOwnerShown(page, 'Aster');
      await waitForCamp(page, world.actors.length);
      await expect(banner(page)).toBeVisible();
      const reload = page.locator('[data-patch-notice]');
      await expect(reload.getByRole('button', { name: 'Reload', exact: true })).toBeVisible();
      const drawn = async (locator: Locator) => { const box = await locator.boundingBox(); return box !== null && box.width * box.height > 1; };
      const covered = async (what: string) => {
        expect(await drawn(banner(page)), `the banner under ${what}`).toBe(false);
        for (const button of await banner(page).locator('button').all()) await expect(button, `a banner button under ${what}`).toBeHidden();
        expect(await drawn(reload), `the reload notice under ${what}`).toBe(false);
        // Still in its polite status, so an arrival that comes meanwhile is announced.
        await expect(slot(page)).toContainText('Ursa');
      };
      const back = async () => {
        await expect(banner(page).getByRole('button', { name: 'Find Ursa', exact: true })).toBeVisible();
        expect((await boxOf(banner(page))).width).toBeGreaterThan(300);
        expect(await drawn(reload)).toBe(true);
      };
      await chipToggle(page).click();
      await expect(cornerChip(page).getByRole('group', { name: 'Account', exact: true })).toBeVisible();
      await covered('the phone bar');
      await page.keyboard.press('Escape');
      await back();
      await cornerChip(page).locator('[data-messages-button]').click();
      await expect(page.getByRole('region', { name: 'Messages', exact: true })).toBeVisible();
      await covered('the messages panel');
      await page.keyboard.press('Escape');
      await back();
    });
  });

  test('is closed by the keyboard, the welcome and then the arrival, with the focus never on the body', async ({ page, context }) => {
    const world = worldOf(ursa, nero, vita);
    const owner = { ...structuredClone(ownerFixture), gladiatorId: IDS.ursa, name: 'Ursa' };
    await seedSession(context, testUser('ursa@example.invalid'));
    await routeLiveReads(context, { world, owner });
    await watchFocus(page);
    await page.goto('/game/');
    await expectOwnerShown(page, 'Ursa');
    await waitForCamp(page, world.actors.length);
    await expect(banner(page)).toHaveAttribute('data-kind', 'welcome');
    const find = () => page.getByRole('button', { name: /^Find (Ursa|Nero)$/ });
    const dismiss = page.getByRole('button', { name: 'Dismiss', exact: true });
    // Tab from Find to Dismiss, Enter: the welcome goes, the others' banner takes its place.
    await find().focus();
    await page.keyboard.press('Tab');
    await expect(dismiss).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(banner(page)).toHaveAttribute('data-kind', 'arrival');
    expect(await focusedElement(page), 'the focus is on the page after the welcome').not.toBe('body');
    // The same for the arrival.
    await find().focus();
    await page.keyboard.press('Tab');
    await expect(dismiss).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(banner(page)).toHaveCount(0);
    expect(await focusedElement(page), 'the focus is on the page after the arrival').not.toBe('body');
    expect(await focusDrops(page), 'the focus never fell to <body>').toEqual([]);
    expect(await seenOnDevice(page)).toEqual([IDS.ursa, IDS.nero, IDS.vita]);
  });

  test('an open menu window holds still while a banner goes, and a banner that comes while it is open waits for it to close', async ({ page, context }, testInfo) => {
    // 2.0.4 part 3 fix round 1: the window's top is measured when it opens (and when the screen is resized), never on a banner's coming or
    // going, so nothing under the pointer jumps while the player reads.
    test.skip(testInfo.project.name !== 'desktop', 'The framed menu window: a pointer layout.');
    const world = worldOf(ursa);
    const live = await routeLiveReads(context, { world });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto('/game/');
    await waitForCamp(page, world.actors.length);
    await expect(banner(page)).toBeVisible();
    // Opened with the banner showing: the window starts under it.
    const roster = await openMenu(page, 'Gladiators');
    const frame = page.locator('[data-menu-window]');
    const still = () => frame.evaluate(el => Promise.allSettled(el.getAnimations({ subtree: true }).map(a => a.finished))
      .then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))).then(() => {
        const r = el.getBoundingClientRect(); return { top: r.top, height: r.height };
      }));
    const before = await still();
    expect(clear(await boxOf(banner(page)), await boxOf(frame)), 'the banner and the window').toBe(true);
    // The banner goes: the window neither moves nor grows.
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(await still()).toEqual(before);
    // A newcomer arrives while it is open: the banner waits, so it covers nothing, and the window still holds still.
    live.setWorld({ ...world, revision: 'arrivals-2', actors: [aster, ursa, vita] });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForFunction(r => window.__cloudiatorCamp?.world()?.revision === r, 'arrivals-2', { timeout: 15_000 });
    await expect(banner(page)).toHaveCount(0);
    expect(await still()).toEqual(before);
    // Closing the menu shows it.
    await roster.locator('[data-menu-close]').click();
    await page.mouse.move(40, 650);
    await expect(banner(page)).toBeVisible();
    expect(await shown(page)).toContain('Vita');
  });

  test('follows the world while it shows: a newcomer who settles leaves it, a new one joins it, and nothing is stored until it closes', async ({ page, context }) => {
    // AGENTS.md's async-state rule: the banner is the latest world's, never a flag kept from an earlier read.
    const world = worldOf(ursa, nero);
    const live = await routeLiveReads(context, { world });
    await page.goto('/game/');
    await waitForCamp(page, world.actors.length);
    await expect(banner(page)).toBeVisible();
    expect(await shown(page)).toContain('Ursa and Nero have arrived in the camp.');
    /** A read lands: the next world's revision is read at once (the tab coming back), and the camp shows it. */
    const read = async (revision: string, actors: PublicActor[]) => {
      live.setWorld({ ...world, revision, actors });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await page.waitForFunction(r => window.__cloudiatorCamp?.world()?.revision === r, revision, { timeout: 15_000 });
    };
    // Ursa is at camp now: the banner is Nero's alone, and nothing is stored.
    await read('arrivals-2', [aster, { ...ursa, location: 'camp' as const }, nero]);
    await expect.poll(() => shown(page)).toContain('Nero, a new Duelist, has arrived');
    await expect(banner(page).locator('b:visible')).toHaveText('Nero');
    expect(await seenOnDevice(page)).toEqual([]);
    // A third newcomer merges in, and it is still unstored.
    await read('arrivals-3', [aster, { ...ursa, location: 'camp' as const }, nero, vita]);
    await expect.poll(() => shown(page)).toContain('Nero and Vita have arrived in the camp.');
    expect(await seenOnDevice(page)).toEqual([]);
    // Closing it remembers exactly the two it named, not Ursa.
    await page.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect(banner(page)).toHaveCount(0);
    expect(await seenOnDevice(page)).toEqual([IDS.nero, IDS.vita]);
  });
});
