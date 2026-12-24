import { expect, test, type BrowserContext, type Page } from './fixtures';
import { DUNGEON_FIXTURES, type DungeonFixtureKey } from '../fixtures/dungeons';
import { ownerFixture } from '../fixtures/domain';
import { mapBackdrop } from '../../src/game/map-backdrops';
import { cssRgb, expectOutside, lit, panToCorner } from './backdrop-pixels';
import { dungeonLiveData, routeLiveReads, seedSession, type LiveData } from './live-routes';
import type { ResultRow } from '../../supabase/functions/_shared/contracts/reads';
import { expectNamedControls, noHorizontalScroll } from './a11y-helpers';
import { openMenu, quietArrivals } from './shell-helpers';
import { openMenuSection } from './section-helpers';
import { reviewShot } from './review-shots';
import { readFileSync } from 'node:fs';
import type { MapData } from '../../src/game/assets';
import { dungeonPetGround } from '../../src/game/dungeon-scene';
import { journeyMap } from '../../src/game/expedition-path';
import { captureTaskShot } from './task-shots';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const MINUTE = 60_000;
const dungeonUrl = (key: DungeonFixtureKey, trip = false) => `/dungeon/?activity=${DUNGEON_FIXTURES[key].activityId}${trip ? '&play=trip' : ''}`;
const partyUrl = (key: DungeonFixtureKey, ordinal: number) => `/replay/?run=${encodeURIComponent(DUNGEON_FIXTURES[key].runId)}&fight=${ordinal}`;
const runDialog = (page: Page) => page.getByRole('dialog', { name: 'Dungeon', exact: true });
const partyDialog = (page: Page) => page.getByRole('dialog', { name: 'Dungeon fight replay', exact: true });

async function routeDungeon(context: BrowserContext, key: DungeonFixtureKey, options: { minute?: number; owner?: boolean; expired?: boolean } = {}) {
  const user = options.owner ? await seedSession(context) : null;
  await quietArrivals(context);
  return routeLiveReads(context, dungeonLiveData(key, {
    nowMs: options.minute === undefined ? undefined : DUNGEON_FIXTURES[key].startsAtMs + options.minute * MINUTE,
    expired: options.expired, owner: options.owner ? ownerFixture : null, ownerAccountId: user?.id,
  }));
}

test('the fixed dungeon and replay addresses handle invalid links on direct load and reload', async ({ page }) => {
  await page.goto('/dungeon/?activity=unknown');
  await expect(page.getByRole('heading', { name: 'Dungeon not available' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Dungeon not available' })).toBeVisible();
  await page.goto('/replay/?run=dungeon%3A373237%3Awolf-den%3A1&fight=04');
  await expect(page.getByRole('heading', { name: /replay is not available/i })).toBeVisible();
});

test.describe('the routed dungeon player flow', () => {
  test.beforeEach(() => { test.skip(production, 'Routed dungeons use development-only fixture transport.'); });

  test('after a win the live view never says Preparing the dungeon', async ({ page, context }) => {
    test.setTimeout(150_000);
    await quietArrivals(context);
    const key = 'full-victory' as const, { startsAtMs, activityId, timeline } = DUNGEON_FIXTURES[key];
    const boss = timeline.stages.find(stage => stage.kind === 'major')!;
    // The server's clock, set by each visit below and running in real time.
    let serverNow = () => startsAtMs;
    const live = await routeLiveReads(context, { ...dungeonLiveData(key), serverNowMs: () => serverNow() });
    // Every label the view ever shows, however briefly.
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __phases: string[] }).__phases = seen;
      new MutationObserver(() => {
        const text = document.querySelector('[data-testid="dungeon-phase"]')?.textContent;
        if (text && seen.at(-1) !== text) seen.push(text);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const label = page.getByTestId('dungeon-phase');
    // Each visit opens shortly before a stage ends, and the revision never changes: the view must read the next stage itself.
    const across = async (endsAtMs: number, before: string, after: string, held: number) => {
      const data = dungeonLiveData(key, { nowMs: endsAtMs - 12_000 });
      const opened = Date.now();
      live.setTimelines(data.timelines!);
      serverNow = () => endsAtMs - 12_000 + (Date.now() - opened);
      live.setWorld(data.world!);
      await page.goto(`/dungeon/?activity=${activityId}`);
      await expect(label).toHaveText(before);
      await expect(label).toHaveText(after, { timeout: 30_000 });
      await expect.poll(() => live.count('visible_events'), { timeout: 30_000 }).toBeGreaterThan(held);
      await page.waitForTimeout(1_000);
      expect(await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases)).toEqual([before, after]);
    };
    // The next stage's read answers late, as on a slow connection: the gap after the fight is then there to see.
    await page.goto('/dungeon/?activity=unknown');
    let reads = 0;
    await page.route(url => url.pathname.endsWith('/visible_events'), async route => {
      reads += 1;
      if (reads > 1) await new Promise(resolve => setTimeout(resolve, 1_500));
      await route.fallback();
    });
    await across(boss.endsAtMs, 'Fighting the boss', 'Heading home', 1);
    reads = 0;
    await across(startsAtMs + 80 * MINUTE, 'Heading home', 'Back in camp', live.count('visible_events') + 1);
  });

  test('the Back in camp step stays on one line', async ({ page, context }, info) => {
    await page.setViewportSize(info.project.name === 'mobile' ? { width: 360, height: 740 } : { width: 1280, height: 720 });
    await routeDungeon(context, 'full-victory', { minute: 65 });
    await page.goto(dungeonUrl('full-victory'));
    const marks = page.getByRole('list', { name: 'Trip marks' }).getByRole('listitem');
    await expect(marks).toHaveCount(6);
    // The first and last steps (text only) each on one line.
    for (const [index, words] of [[0, /^Left camp · /], [5, /^Back in camp · /]] as const) {
      await expect(marks.nth(index)).toHaveText(words);
      expect(await marks.nth(index).evaluate(item => {
        const range = document.createRange();
        range.selectNodeContents(item);
        return new Set([...range.getClientRects()].map(rect => Math.round(rect.top))).size;
      }), await marks.nth(index).textContent() ?? '').toBe(1);
    }
    // No step over another, and all inside the list.
    const boxes = await marks.evaluateAll(items => items.map(item => item.getBoundingClientRect().toJSON() as DOMRect));
    const list = (await page.getByRole('list', { name: 'Trip marks' }).boundingBox())!;
    for (const [index, box] of boxes.entries()) {
      expect(box.left).toBeGreaterThanOrEqual(list.x - 1);
      expect(box.right).toBeLessThanOrEqual(list.x + list.width + 1);
      for (const other of boxes.slice(index + 1)) {
        expect(box.right <= other.left + 1 || other.right <= box.left + 1 || box.bottom <= other.top + 1 || other.bottom <= box.top + 1).toBe(true);
      }
    }
    expect(await noHorizontalScroll(page)).toBe(true);
    await captureTaskShot(page, info.project.name === 'mobile' ? 'task10-marks-360.png' : 'task10-marks-1280.png');
  });

  test('My gladiator Overview reopens the same live dungeon after closing it and returns keyboard focus', async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    await routeDungeon(context, 'full-victory', { minute: 33, owner: true });
    await page.goto('/game/');
    await page.getByTestId('away-button').locator('[data-away-main]').click();
    const run = runDialog(page);
    await expect(run.getByText('● LIVE')).toBeVisible();
    const arrivalTarget = Object.fromEntries(new URL(page.url()).searchParams);
    await run.getByRole('button', { name: 'Back to Camp', exact: false }).first().click();
    const menu = await openMenuSection(page, 'My gladiator', 'Overview');
    // 2.0.4 part 3: Find my gladiator replaced Watch live; away, it names the place.
    const watch = menu.getByRole('button', { name: 'Watch: Wolf Den', exact: true });
    await expect(watch).toBeVisible();
    await expect(watch).toHaveText('Watch: Wolf Den');
    await expectNamedControls(watch, 'Overview dungeon live action');
    expect(await noHorizontalScroll(page)).toBe(true);
    await watch.focus();
    await page.keyboard.press('Enter');
    await expect(run).toBeVisible();
    await expect(run.getByRole('heading', { name: 'Wolf Den' })).toBeVisible();
    await expect(run.getByText('● LIVE')).toBeVisible();
    expect(Object.fromEntries(new URL(page.url()).searchParams)).toEqual(arrivalTarget);
    expect(arrivalTarget).toEqual({ view: 'dungeon', activity: DUNGEON_FIXTURES['full-victory'].activityId });
    await page.goBack();
    await expect(run).toHaveCount(0);
    await expect(watch).toBeFocused();
  });

  test('opens a running dungeon from camp and plays only due chapters', async ({ page, context }, testInfo) => {
    await routeDungeon(context, 'full-victory', { minute: 33, owner: true });
    await page.goto('/game/');
    const watch = page.getByTestId('away-button').locator('[data-away-main]');
    await expect(watch).toContainText('Wolf Den');
    await watch.click();
    const run = runDialog(page);
    await expect(run.getByRole('heading', { name: 'Wolf Den' })).toBeVisible();
    await expect(run.getByText('● LIVE')).toBeVisible();
    await expect(run.getByRole('progressbar', { name: 'Dungeon progress' })).toBeVisible();
    await expect(run.getByRole('application', { name: 'Wolf Den dungeon map' })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.party.length ?? 0)).toBe(3);
    await expect(run.getByRole('link', { name: 'Watch Room 1' })).toBeVisible();
    await expect(run.getByRole('link', { name: 'Watch Alpha of the Den' })).toHaveCount(0);
    const marks = run.getByRole('list', { name: 'Trip marks' });
    const overlaps = await marks.locator('li').evaluateAll(items => {
      const boxes = items.map(item => item.getBoundingClientRect());
      return boxes.slice(0, -1).map((box, i) => {
        const next = boxes[i + 1];
        // Allow subpixel rounding while rejecting intersecting labels in the same row.
        return box.right - next.left > 0.5 && next.right - box.left > 0.5
          && box.bottom - next.top > 0.5 && next.bottom - box.top > 0.5 ? i : -1;
      }).filter(index => index >= 0);
    });
    expect(overlaps, 'Adjacent live trip labels are legible').toEqual([]);
    await expectNamedControls(run, 'dungeon run');
    expect(await noHorizontalScroll(page)).toBe(true);
    await reviewShot(page, testInfo, 'dungeon-live');
    await run.getByRole('button', { name: 'Watch the whole trip' }).click();
    const controls = run.getByRole('group', { name: 'Replay controls' });
    await expect(controls.locator('button').filter({ hasText: 'Alpha of the Den' })).toBeDisabled();
    await controls.getByRole('button', { name: 'Next chapter' }).click();
    await controls.getByRole('button', { name: 'Next chapter' }).click();
    await controls.getByRole('button', { name: 'Play', exact: true }).click();
    await expect(controls.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
    await controls.getByRole('button', { name: 'Back to live' }).click();
    await run.getByRole('button', { name: 'Back to Camp', exact: false }).first().click();
    await expect(run).not.toBeVisible();
    await expect(watch).toBeFocused();
  });

  test('keeps a lost room watchable, skips the major, and returns focus from its close-up', async ({ page, context }, testInfo) => {
    const transport = await routeDungeon(context, 'room-lost', { minute: 78 });
    await page.setViewportSize(testInfo.project.name === 'desktop' ? { width: 1440, height: 900 } : { width: 360, height: 740 });
    await page.goto(dungeonUrl('room-lost'));
    await expect(page.getByTestId('dungeon-phase')).toHaveText('Safe point · Back at minute 80');
    await expect(page.getByRole('application', { name: 'Troll Hall dungeon map' })).toBeVisible();
    const opener = page.getByRole('link', { name: 'Watch Room 3' });
    await expect(opener).toBeVisible();
    await expect(page.getByRole('link', { name: 'Watch Troll King' })).toHaveCount(0);
    await opener.click();
    const fight = partyDialog(page);
    const controls = fight.getByRole('group', { name: 'Party replay controls' });
    await expect(controls.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
    if (testInfo.project.name === 'mobile') {
      // Three tall troll sprites at 2× need this vertical room. The 296px field overlapped their silhouettes.
      await expect.poll(async () => (await fight.locator('canvas').boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(344);
    }
    await controls.getByRole('button', { name: 'Play', exact: true }).click();
    await controls.getByRole('button', { name: 'Pause', exact: true }).click();
    await controls.getByRole('button', { name: 'Speed 1×' }).click();
    await expect(controls.getByRole('button', { name: 'Speed 2×' })).toBeVisible();
    await controls.getByRole('button', { name: 'Skip to the result' }).click();
    await expect(fight.getByText('Party defeat', { exact: true })).toBeVisible();
    expect(await noHorizontalScroll(page)).toBe(true);
    await reviewShot(page, testInfo, 'dungeon-room-loss-replay');
    await controls.getByRole('button', { name: 'Restart', exact: true }).click();
    await expect(fight.getByText('Party defeat', { exact: true })).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(fight).not.toBeVisible();
    await expect(opener).toBeFocused();
    await opener.click();
    await fight.getByRole('button', { name: 'Back to run' }).click();
    await expect(opener).toBeFocused();
    expect(transport.requests.filter(row => row.table === 'dungeon_fights').map(row => row.query.get('ordinal'))).not.toContain('eq.4');
  });

  // 2.0.6: a dungeon shows the backdrop of the map it is played on, whatever its own id: the Wolf Den the woodland's, Troll Hall the mountain's.
  test('shows the backdrop of its map around the dungeon', async ({ page, context }) => {
    for (const [key, map] of [['full-victory', 'woodland'], ['room-lost', 'mountain']] as const) {
      await routeDungeon(context, key, { minute: 33 });
      await page.goto(dungeonUrl(key));
      await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.ready ?? false), { timeout: 45_000 }).toBe(true);
      const debug = () => page.evaluate(() => window.__cloudiatorDungeonScene!.debug()!);
      expect(await page.evaluate(() => window.__cloudiatorDungeonScene!.map())).toBe(map);
      await panToCorner(page, async () => { const { camera } = await debug(); return { x: camera.centerX, y: camera.centerY }; });
      await expectOutside(page, lit(mapBackdrop(map), (await debug()).displayNowMs!), DUNGEON_FIXTURES[key].dungeonId);
      await expect(page.getByRole('application').locator('..')).toHaveCSS('background-color', cssRgb(mapBackdrop(map)));
    }
  });

  test('loads only the exact public party fight on a deep link and rejects mixed keys', async ({ page, context }) => {
    const transport = await routeDungeon(context, 'member-fell-party-cleared');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(partyUrl('member-fell-party-cleared', 4));
    await expect(page.getByRole('heading', { name: 'Alpha of the Den' })).toBeVisible();
    await expect(page.getByText('BOT', { exact: true }).first()).toBeVisible();
    const reads = transport.requests.filter(row => row.table === 'dungeon_fights');
    expect(reads).toHaveLength(1);
    expect(reads[0].query.get('ordinal')).toBe('eq.4');
    expect(reads[0].query.get('run_id')).toBe(`eq.${DUNGEON_FIXTURES['member-fell-party-cleared'].runId}`);
    expect(transport.count('visible_events')).toBe(0);
    await page.goto(`${partyUrl('member-fell-party-cleared', 4)}&activity=${DUNGEON_FIXTURES['full-victory'].activityId}`);
    await expect(page.getByRole('heading', { name: /replay is not available/i })).toBeVisible();
    expect(transport.count('dungeon_fights')).toBe(1);
    expect(transport.count('visible_events')).toBe(0);
  });

  test('keeps credited room pay in Your rewards and out of Everyone after replay expiry', async ({ page, context }) => {
    await routeDungeon(context, 'member-fell-party-cleared', { owner: true, expired: true });
    await page.goto('/game/');
    const results = await openMenu(page, 'Results');
    await results.getByRole('tab', { name: 'Everyone' }).click();
    const outcome = 'Wolf Den: Aster fell before the party cleared the dungeon';
    await expect(results.getByText(new RegExp(outcome))).toBeVisible();
    await expect(results.getByText('+2 gold')).toHaveCount(0);
    await results.getByRole('tab', { name: 'Your rewards' }).click();
    await expect(results.getByText('Wolf Den: you fell before the party cleared the dungeon')).toBeVisible();
    await expect(results.getByText('+2 gold', { exact: true })).toBeVisible();
    await expect(results.getByText('+12 XP', { exact: true })).toBeVisible();
    await expect(results.getByRole('button', { name: /^Replay:/ })).toHaveCount(0);
  });
});

// 2.0 balance Task 16 (Avi's decision: Troll Hall's entry screen says to bring medium or heavy armor): under rules v3 a Troll Hall run says so
// under its title, with the heavy-armor icon; another dungeon and a v2 world show nothing.
test.describe('Troll Hall\'s advice (2.0)', () => {
  test.beforeEach(() => { test.skip(production, 'Routed dungeons use development-only fixture transport.'); });

  for (const [key, rulesVersion, shown] of [['room-lost', 'v3', true], ['room-lost', 'v2', false], ['full-victory', 'v3', false]] as const) {
    test(`a ${DUNGEON_FIXTURES[key].dungeonId} run under rules ${rulesVersion} ${shown ? 'says' : 'does not say'} to bring medium or heavy armor`, async ({ page, context }, testInfo) => {
      await quietArrivals(context);
      await routeLiveReads(context, { ...dungeonLiveData(key, { nowMs: DUNGEON_FIXTURES[key].startsAtMs + 78 * MINUTE }), rulesVersion });
      await page.goto(dungeonUrl(key));
      await expect(page.getByTestId('dungeon-phase')).toBeVisible({ timeout: 45_000 });
      const advice = page.getByTestId('dungeon-advice');
      if (!shown) { await expect(advice).toHaveCount(0); return; }
      await expect(advice).toHaveText('Troll Hall hits hard: bring medium or heavy armor.');
      await expect(advice.locator('span[aria-hidden="true"]')).toHaveCount(1);
      expect(await noHorizontalScroll(page)).toBe(true);
      await reviewShot(page, testInfo, 'troll-run');
    });
  }
});

// 2.0.7 (plan Task 11): each human member's own pet, as its member's trip started it (its `trip_pets` row), walks beside that
// member's seat in the party's formation and waits two tiles to the side of a room's fight; its bubble is the camp's, with Report
// only on somebody else's pet. A three-player Wolf Den run (Aster, signed in, with Varro and Cassia), read through the live routes.
test.describe('2.0.7 › each member\'s pet beside its seat', () => {
  test.beforeEach(() => { test.skip(production, 'Routed dungeons use development-only fixture transport.'); });

  const KEY = 'full-victory' as const;
  const RUN = DUNGEON_FIXTURES[KEY];
  const VARRO = '5b0c3f8e-2d4a-4e61-9a7b-6c5d4e3f2a10', CASSIA = '7e1f2a3b-4c5d-4e6f-8a9b-0c1d2e3f4a5b';
  const TRIPS: Record<string, string> = { [VARRO]: 'd0700000-0000-4000-8000-0000000000b1', [CASSIA]: 'd0700000-0000-4000-8000-0000000000b2' };
  const debug = (page: Page) => page.evaluate(() => window.__cloudiatorDungeonScene!.debug()!);

  async function routeParty(context: BrowserContext, atMs: number) {
    const user = await seedSession(context);
    await quietArrivals(context);
    const data = dungeonLiveData(KEY, { nowMs: atMs, owner: ownerFixture, ownerAccountId: user.id });
    const aster = data.world.actors[0];
    // The other members are on the same run now: each on its own activity, from the same start.
    const others = RUN.fights[0].log.participants.filter(unit => unit.side === 0 && unit.gladiatorId && unit.gladiatorId !== RUN.gladiatorId)
      .map(unit => ({ ...aster, gladiatorId: unit.gladiatorId!, name: unit.name, classId: unit.classId!, activityId: TRIPS[unit.gladiatorId!],
        equipmentSilhouettes: [...unit.equipmentSilhouettes] as typeof aster.equipmentSilhouettes }));
    return routeLiveReads(context, { ...data, world: { ...data.world, actors: [aster, ...others] },
      tripPets: {
        [RUN.activityId]: { gladiatorId: RUN.gladiatorId, pet: 'camp-dog', coat: 'honey', along: true },
        [TRIPS[VARRO]]: { gladiatorId: VARRO, pet: 'owl', coat: 'snowy', along: true },
        [TRIPS[CASSIA]]: { gladiatorId: CASSIA, pet: 'tabby-cat', coat: 'rose', along: true },
      },
      petWords: [{ gladiatorId: VARRO, pet: 'owl', name: 'Hoot', lines: ['Who goes there?'], coat: 'snowy' }] });
  }

  test('a three-player run: every member\'s own pet beside its seat, at the side of a room\'s fight, and the camp\'s bubble', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 740 });
    const live = await routeParty(context, RUN.startsAtMs + 10 * MINUTE);
    await page.goto(dungeonUrl(KEY));
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.ready ?? false), { timeout: 45_000 }).toBe(true);
    // Three pets, each its own owner's, from the atlas its record names (the owl's own).
    await expect.poll(async () => (await debug(page)).pets.map(pet => `${pet.gladiatorId}|${pet.pet}|${pet.coat}|${pet.atlas}`).sort(), { timeout: 10_000 })
      .toEqual([`${RUN.gladiatorId}|camp-dog|honey|pets`, `${CASSIA}|tabby-cat|rose|pets`, `${VARRO}|owl|snowy|owl`].sort());
    expect(live.count('trip_pets')).toBeLessThanOrEqual(2);
    // Each beside its own owner's seat: nearer its owner than any other member.
    const d = await debug(page);
    for (const pet of d.pets) {
      const distances = d.party.map(unit => ({ id: unit.gladiatorId, distance: Math.hypot(unit.feet.x - pet.x, unit.feet.y - pet.y) }))
        .sort((a, b) => a.distance - b.distance);
      expect(distances[0].id, `${pet.pet} is beside its owner`).toBe(pet.gladiatorId);
      expect(distances[0].distance).toBeLessThanOrEqual(56);
    }
    // Varro's owl says its words; Report is there for somebody else's pet, and not on Aster's own.
    const control = (pets: Awaited<ReturnType<typeof debug>>, id: string) => pets.petLife!.controls.find(item => item.gladiatorId === id)!;
    const canvas = (await page.locator('canvas').boundingBox())!;
    const open = async (id: string) => {
      await expect.poll(async () => !!control(await debug(page), id)).toBe(true);
      const at = control(await debug(page), id);
      if (phone) await page.touchscreen.tap(canvas.x + at.x, canvas.y + at.y);
      else await page.mouse.move(canvas.x + at.x, canvas.y + at.y);
      await expect(page.getByTestId('pet-bubble')).toHaveAttribute('data-pet', id);
    };
    await expect(page.getByRole('button', { name: "Varro's owl", exact: true })).toBeAttached();
    await page.getByRole('button', { name: "Varro's owl", exact: true }).focus();
    await expect(page.getByTestId('pet-bubble-name')).toHaveText('Hoot');
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Varro's owl");
    await expect(page.getByTestId('pet-report')).toBeVisible();
    await captureTaskShot(page, phone ? 'task11-dungeon-three-360.png' : 'task11-dungeon-three-desktop.png');
    await page.keyboard.press('Escape');
    await open(RUN.gladiatorId);
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Aster's camp dog");
    await expect(page.getByTestId('pet-report')).toHaveCount(0);
  });

  test('in a room\'s fight every pet waits at the side, clear of the fighters, and the replay\'s camp chapter has the leader\'s', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 740 });
    const room = RUN.timeline.stages.find(stage => stage.kind === 'room')!;
    await routeParty(context, room.startedAtMs + 1_500);
    await page.goto(dungeonUrl(KEY));
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.ready ?? false), { timeout: 45_000 }).toBe(true);
    const map = JSON.parse(readFileSync('public/assets/expeditions/woodland-map.json', 'utf8')) as MapData;
    const journey = journeyMap(map);
    const { sides } = dungeonPetGround(journey);
    const side = sides[0]!;
    // During the first room's fight the first pet (by its owner's seat) stands at the side, and every pet walks to its own spot beside it
    // and waits there.
    await expect.poll(async () => {
      const now = await debug(page);
      return now.battle?.ordinal === 1 && now.pets.length === 3 && now.petTrail?.x === side.x && now.petTrail?.y === side.y
        && now.pets.every(pet => pet.action === 'idle');
    }, { timeout: 15_000 }).toBe(true);
    const d = await debug(page);
    const spot = journey.encounters[0];
    for (const fighter of [spot.gladiator, spot.enemy]) {
      expect(Math.max(Math.abs(Math.floor(side.x) - fighter.x), Math.abs(Math.floor(side.y) - fighter.y))).toBeGreaterThanOrEqual(2);
    }
    for (const [i, pet] of d.pets.entries()) {
      for (const unit of [...d.party, ...d.enemies]) expect(Math.hypot(unit.feet.x - pet.x, unit.feet.y - pet.y), `${pet.pet} clear of ${unit.name}`).toBeGreaterThan(20);
      for (const other of d.pets.slice(0, i)) expect(Math.hypot(other.x - pet.x, other.y - pet.y), `${pet.pet} apart from ${other.pet}`).toBeGreaterThanOrEqual(12);
      expect(pet.action).toBe('idle');
    }
    await captureTaskShot(page, phone ? 'task11-dungeon-fight-360.png' : 'task11-dungeon-fight-desktop.png');

    // The whole trip's replay opens on "Leaving camp": the leader (Aster) walks to the gate with its own pet.
    await page.goto(dungeonUrl(KEY, true));
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.camp()?.pets.map(pet => `${pet.pet}|${pet.coat}`) ?? null), { timeout: 45_000 })
      .toEqual(['camp-dog|honey']);
    // At its start the dog waits beside the leader, not on its feet.
    const camp = (await page.evaluate(() => window.__cloudiatorDungeonScene!.camp()))!;
    expect(Math.hypot(camp.pets[0].tileX - camp.gladiator!.x, camp.pets[0].tileY - camp.gladiator!.y)).toBeGreaterThanOrEqual(0.5);
    await captureTaskShot(page, phone ? 'task11-dungeon-replay-leaving-360.png' : 'task11-dungeon-replay-leaving-desktop.png');
  });

  // Once the run is over the world shows its members back in camp (no live actor on it), so each other member's trip is found from
  // the public results: the dungeon activity that member's gladiator had ending at this run's end (its replay kept to that end plus
  // seven days). Each member settles on its own, at its own moment; an older run of the same member and a result not revealed yet
  // are not this run's.
  const SLOT = 80 * MINUTE, KEEP = 7 * 24 * 60 * MINUTE;
  async function routeFinished(context: BrowserContext, key: DungeonFixtureKey, more: { recent?: ResultRow[]; tripPets?: NonNullable<LiveData['tripPets']> } = {}) {
    const run = DUNGEON_FIXTURES[key], end = run.startsAtMs + SLOT, now = end + 5 * MINUTE;
    const user = await seedSession(context);
    await quietArrivals(context);
    const data = dungeonLiveData(key, { nowMs: now, owner: ownerFixture, ownerAccountId: user.id });
    const aster = data.world.actors[0];
    // The other members, back in camp: idle, on no activity (a bot among them unmarked: only the fight's roster says it is one).
    const others = run.fights[0].log.participants.filter(unit => unit.side === 0 && unit.gladiatorId && unit.gladiatorId !== run.gladiatorId)
      .map(unit => ({ ...aster, gladiatorId: unit.gladiatorId!, name: unit.name, classId: unit.classId!,
        equipmentSilhouettes: [...unit.equipmentSilhouettes] as typeof aster.equipmentSilhouettes }));
    expect([aster, ...others].every(actor => actor.activityId === null && actor.activityStatus === 'idle')).toBe(true);
    const live = await routeLiveReads(context, { ...data, world: { ...data.world, actors: [aster, ...others] },
      recent: [...data.recent!, { gladiatorId: VARRO, name: 'Varro', summary: result(run, TRIPS[VARRO], end + 2_000, end) }, ...(more.recent ?? [])],
      tripPets: {
        [run.activityId]: { gladiatorId: run.gladiatorId, pet: 'camp-dog', coat: 'honey', along: true },
        [TRIPS[VARRO]]: { gladiatorId: VARRO, pet: 'owl', coat: 'snowy', along: true },
        ...more.tripPets,
      } });
    return { live, end, now };
  }
  /** A member's public dungeon result: settled at its own moment, its replay kept to its activity's end plus seven days. */
  const result = (run: typeof RUN, activityId: string, settledAtMs: number, endsAtMs: number) => ({ ...run.timeline.completion, activityId, settledAtMs,
    replayExpiry: { state: 'available' as const, expiresAtMs: endsAtMs + KEEP } });
  /** The whole trip's replay, from its leaving camp (the leader's pet) to the party's walk into the dungeon. */
  async function walkIn(page: Page, key: DungeonFixtureKey) {
    await page.goto(dungeonUrl(key, true));
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.camp()?.pets.length ?? -1), { timeout: 45_000 }).toBe(1);
    await page.getByRole('group', { name: 'Replay controls' }).getByRole('button', { name: 'Next chapter' }).click();
    await expect.poll(() => page.evaluate(() => window.__cloudiatorDungeonScene?.debug()?.party.length ?? 0), { timeout: 45_000 }).toBe(3);
  }
  const shownPets = async (page: Page) => (await debug(page)).pets.map(pet => `${pet.gladiatorId}|${pet.pet}|${pet.coat}`).sort();

  test('a finished three-player run with no live actors still draws every member\'s own pet beside its seat', async ({ page, context }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 740 });
    const OLDER = 'd0700000-0000-4000-8000-0000000000a1', LATER = 'd0700000-0000-4000-8000-0000000000a2';
    const end = RUN.startsAtMs + SLOT, now = end + 5 * MINUTE;
    const { live } = await routeFinished(context, KEY, {
      recent: [
        { gladiatorId: CASSIA, name: 'Cassia', summary: result(RUN, TRIPS[CASSIA], end + 41_000, end) },
        // Varro's run of the slot before (its own pet then), and Cassia's next one, settled but not revealed yet.
        { gladiatorId: VARRO, name: 'Varro', summary: result(RUN, OLDER, end - SLOT + 3_000, end - SLOT) },
        { gladiatorId: CASSIA, name: 'Cassia', summary: result(RUN, LATER, now + SLOT, end + SLOT) }],
      tripPets: {
        [TRIPS[CASSIA]]: { gladiatorId: CASSIA, pet: 'tabby-cat', coat: 'rose', along: true },
        [OLDER]: { gladiatorId: VARRO, pet: 'owl', coat: 'night', along: true },
        [LATER]: { gladiatorId: CASSIA, pet: 'tabby-cat', coat: 'ink', along: true },
      } });
    await walkIn(page, KEY);
    await expect.poll(() => shownPets(page), { timeout: 10_000 })
      .toEqual([`${RUN.gladiatorId}|camp-dog|honey`, `${CASSIA}|tabby-cat|rose`, `${VARRO}|owl|snowy`].sort());
    const d = await debug(page);
    for (const pet of d.pets) {
      const distances = d.party.map(unit => ({ id: unit.gladiatorId, distance: Math.hypot(unit.feet.x - pet.x, unit.feet.y - pet.y) }))
        .sort((a, b) => a.distance - b.distance);
      expect(distances[0].id, `${pet.pet} is beside its owner`).toBe(pet.gladiatorId);
      expect(distances[0].distance).toBeLessThanOrEqual(56);
    }
    // One public results read for the two other members (not the opened one), at most a row each, for this run's end only.
    const asked = live.requests.filter(request => request.table === 'recent_results' && request.query.get('gladiator_id')?.startsWith('in.'));
    expect(asked.length).toBe(1);
    expect(asked[0].query.get('gladiator_id')).toBe(`in.(${[CASSIA, VARRO].sort().join(',')})`);
    expect(asked[0].query.get('summary->replayExpiry->>expiresAtMs')).toBe(`eq.${end + KEEP}`);
    expect(Number(asked[0].query.get('limit'))).toBeLessThanOrEqual(2);
    expect(live.requests.filter(request => request.table === 'trip_pets').flatMap(request => request.query.get('activity_id') ?? '')
      .join(',')).not.toMatch(new RegExp(`${OLDER}|${LATER}`));
    await captureTaskShot(page, phone ? 'task11-dungeon-finished-360.png' : 'task11-dungeon-finished-desktop.png');
  });

  test('a finished run with a bot asks only for its human members, and a failed read keeps the pets already shown', async ({ page, context }) => {
    const key = 'member-fell-party-cleared' as const, run = DUNGEON_FIXTURES[key];
    const bot = run.fights[0].log.participants.find(unit => unit.side === 0 && unit.role === 'bot')!;
    expect(bot.gladiatorId).toBeTruthy();
    await routeFinished(context, key);
    // The party read fails (the timeline's own result read still answers).
    const failed: URLSearchParams[] = [];
    await page.route(url => url.pathname.endsWith('/recent_results') && !!url.searchParams.get('gladiator_id')?.startsWith('in.'), route => {
      failed.push(new URL(route.request().url()).searchParams);
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ code: 'XX000', message: 'internal error', details: null, hint: null }) });
    });
    await walkIn(page, key);
    await expect.poll(() => failed.length, { timeout: 10_000 }).toBeGreaterThan(0);
    expect(failed[0].get('gladiator_id')).toBe(`in.(${VARRO})`);
    // Only the opened member's own pet, still beside its seat, and no error on the view.
    await expect.poll(() => shownPets(page)).toEqual([`${run.gladiatorId}|camp-dog|honey`]);
    await page.waitForTimeout(1_000);
    expect(await shownPets(page)).toEqual([`${run.gladiatorId}|camp-dog|honey`]);
    expect(failed.length).toBe(1);
    await expect(page.getByRole('group', { name: 'Replay controls' })).toBeVisible();
    await expect(page.getByRole('heading', { name: /not available/i })).toHaveCount(0);
  });
});
