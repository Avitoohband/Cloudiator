import { readFileSync } from 'node:fs';
import { expect, test, type Page, type Request } from './fixtures';
import type { RevealedTimeline } from '../../supabase/functions/_shared/contracts/events';
import type { PublicActor } from '../../supabase/functions/_shared/contracts/reads';
import { CLOTH_COLOURS, HAIR_COLOURS, SKIN_TONES, type Appearance } from '../../supabase/functions/_shared/domain/appearance';
import { tintFor } from '../../src/game/actors';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { EXPEDITION_FIXTURES, type ExpeditionFixtureKey } from '../fixtures/expedition-ids';
import { expeditionRouteAt, renderExpeditionStage } from '../../src/game/expedition-stage';
import { gladiatorPose, journeyMap, type GladiatorPose } from '../../src/game/expedition-path';
import { fightSide, petGround, PET_HOP_MS, PET_HOPS, PET_LAG_MS, trailPet, type TrailFight } from '../../src/game/pet-trail';
import { frameIndex } from '../../src/game/battle-stage';
import { worldToScreen } from '../../src/game/iso';
import { drawSlices, hidesActor } from '../../src/game/depth';
import type { MapData } from '../../src/game/assets';
import { mapBackdrop } from '../../src/game/map-backdrops';
import { cssRgb, expectOutside, lit, panToCorner } from './backdrop-pixels';
import { emptyWorld, routeLiveReads, SUPABASE_URL } from './live-routes';
import { openMenu } from './shell-helpers';
import { reviewShot360 } from './review-shots';
import { expectTimeOnOneLine, slotTime } from './slot-time';
import { captureTaskShot } from './task-shots';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const MIN = 60_000;
const OUTRO_MS = 2000;
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const KEYS = Object.keys(EXPEDITION_FIXTURES) as ExpeditionFixtureKey[];
const TIMELINES = Object.fromEntries(KEYS.map(key => [key, readJson(`tests/fixtures/expeditions/${key}.json`)])) as Record<ExpeditionFixtureKey, RevealedTimeline>;
const MAPS = Object.fromEntries(['woodland', 'outpost', 'mountain'].map(id => [id, readJson(`public/assets/expeditions/${id}-map.json`)])) as Record<string, MapData>;
const manifest = readJson('public/assets/manifest.json');
const SPEED: number = manifest.actors.gladiator.walk.tilesPerSecond;
const startOf = (key: ExpeditionFixtureKey) => TIMELINES[key].stages[0].startedAtMs;
const encounterStages = (key: ExpeditionFixtureKey) => TIMELINES[key].stages.filter(s => s.kind === 'encounter');
const idOf = (key: ExpeditionFixtureKey) => EXPEDITION_FIXTURES[key].activityId;
const walkable = (map: MapData, x: number, y: number) => map.walkable[Math.floor(y)]?.[Math.floor(x)] === '1';

const expeditionFlow = {
  url: (key: ExpeditionFixtureKey, minute?: number) => `/expedition/?mode=fixture&activity=${idOf(key)}${minute === undefined ? '' : `&minute=${minute}`}`,
  async open(page: Page, key: ExpeditionFixtureKey, minute?: number) {
    await page.goto(expeditionFlow.url(key, minute));
    await page.waitForFunction(() => !!window.__cloudiatorExpedition?.state(), null, { timeout: 45_000 });
  },
  /** The owner's settled Woodland success, opened at a minute of its slot. */
  openAtMinute: (page: Page, minute: number) => expeditionFlow.open(page, 'woodland', minute),
  /** The owner's Ruined Outpost run, defeated in encounter 2. */
  openFailedAtMinute: (page: Page, minute: number) => expeditionFlow.open(page, 'outpost', minute),
  /** Holds the display clock at a minute of the fixture's slot. */
  async hold(page: Page, key: ExpeditionFixtureKey, minute: number) {
    await page.evaluate(ms => window.__cloudiatorExpedition!.freeze(ms), startOf(key) + minute * MIN);
    await nextFrames(page);
  },
  holdAt: async (page: Page, ms: number) => { await page.evaluate(t => window.__cloudiatorExpedition!.freeze(t), ms); await nextFrames(page); },
  state: (page: Page) => page.evaluate(() => window.__cloudiatorExpedition!.state()!),
  sceneReady: (page: Page) => page.waitForFunction(() => window.__cloudiatorExpeditionScene?.debug()?.ready === true, null, { timeout: 45_000 }),
  scene: (page: Page) => page.evaluate(() => window.__cloudiatorExpeditionScene!.debug()!),
  /** Waits until a following camera has glided onto the gladiator (before evidence screenshots). */
  async settle(page: Page) {
    let last = { x: NaN, y: NaN };
    await expect.poll(async () => {
      await page.waitForTimeout(120);
      const { camera } = await expeditionFlow.scene(page);
      const moved = Math.hypot(camera.centerX - last.x, camera.centerY - last.y);
      last = { x: camera.centerX, y: camera.centerY };
      return Number.isNaN(moved) ? Infinity : moved;
    }, { timeout: 8_000 }).toBeLessThan(0.5);
  },
};
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))));
const logItems = (page: Page) => page.getByRole('list', { name: 'Activity log' }).getByRole('listitem');
const phase = (page: Page) => page.getByRole('status', { name: 'Current stage' });
const result = (page: Page) => page.getByRole('region', { name: 'Result' });

test.describe('followable expedition scenes', () => {
  test.skip(production, 'Expedition scenes need the fixture timelines, which production exports never include.');

  test('opens mid-slot on the revealed stages only and presents a failure', async ({ page }, testInfo) => {
    await expeditionFlow.openAtMinute(page, 39);
    await expect(page.getByText('Encounter 1')).toBeVisible();
    await expect(page.getByText('Encounter 2')).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Woodland Path' })).toBeVisible();
    await expect(page.getByText('EXPEDITION · Aster')).toBeVisible();
    await expect(logItems(page)).toHaveText([/Depart for Woodland Path/, /Encounter 1: victory/, /Recover and continue exploring/]);
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-woodland-minute-39.png') });

    await expeditionFlow.openFailedAtMinute(page, 65);
    await expect(page.getByText('Returning without rewards')).toBeVisible();
    await expect(logItems(page).last()).toContainText('Rest at the safe return point');
    await expect(logItems(page).last()).toHaveAttribute('aria-current', 'step');
    await expect(page.getByText('Encounter 3')).toHaveCount(0);
    await expect(result(page)).toContainText('No rewards');
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-outpost-minute-65-safe-point.png') });
  });

  test('walks the minute table for a success and for a defeat in each encounter', { tag: '@render' }, async ({ page }) => {
    const minutes = [19, 20, 39, 40, 59, 60, 79, 80];
    await expeditionFlow.open(page, 'woodland', 10);
    // Patch A Task 9 (Review Focus 1): the gladiator comes from the whole timeline as read, so the header names Aster before the
    // first fight is revealed (it used to claim nobody until then, and the scene drew "Gladiator" in the legacy look).
    await expect(page.locator('main p.eyebrow').first()).toHaveText('EXPEDITION · Aster');
    const success: Record<number, [string, number]> = { 19: ['depart', 1], 20: ['encounter', 2], 39: ['exploration', 3], 40: ['encounter', 4], 59: ['exploration', 5], 60: ['encounter', 6], 79: ['returning', 7], 80: ['arrived', 8] };
    for (const minute of minutes) {
      await expeditionFlow.hold(page, 'woodland', minute);
      const s = await expeditionFlow.state(page);
      expect(s.phase, `minute ${minute}`).toBe(success[minute][0]);
      await expect(logItems(page), `minute ${minute}`).toHaveCount(success[minute][1]);
      // A battle that has just started shows no result yet.
      if (minute % 20 === 0 && minute < 80) await expect(logItems(page).last()).toHaveText(new RegExp(`^.*Encounter ${minute / 20}\\s*in progress$`));
    }
    for (const [key, lost] of [['spectator', 1], ['outpost', 2], ['mountain', 3]] as const) {
      await expeditionFlow.open(page, key, 10);
      for (const minute of minutes) {
        await expeditionFlow.hold(page, key, minute);
        const due = Math.min(3, Math.floor(minute / 20));
        const expected = minute < 20 ? 'depart' : minute === 80 ? 'arrived'
          : due > lost || (due === lost && minute % 20 !== 0) ? 'safe-return' : minute % 20 === 0 ? 'encounter' : 'exploration';
        expect((await expeditionFlow.state(page)).phase, `${key} minute ${minute}`).toBe(expected);
        for (let n = lost + 1; n <= 3; n += 1) await expect(page.getByText(`Encounter ${n}`), `${key} minute ${minute}`).toHaveCount(0);
        if (expected === 'safe-return') {
          await expect(page.getByText('Returning without rewards')).toBeVisible();
          await expect(page.getByText(`Encounter ${lost}: defeat`)).toBeVisible();
        }
      }
      await expect(result(page)).toContainText('Defeated');
    }
  });

  test('shows Preparing, never a fabricated encounter, while a due stage is unpublished', async ({ page }, testInfo) => {
    await expeditionFlow.open(page, 'delayed');
    expect((await expeditionFlow.state(page)).minute).toBeCloseTo(45, 0);
    await expect(phase(page)).toContainText('Preparing');
    await expect(page.getByText('Encounter 2')).toHaveCount(0);
    await expect(logItems(page)).toHaveCount(3);
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.hold(page, 'delayed', 45);
    const d = await expeditionFlow.scene(page);
    // The gladiator waits at the next encounter spot; the only creature is encounter 1's, long faded.
    const spot = MAPS.woodland.expedition!.encounters[1];
    expect(d.gladiator).toMatchObject({ action: 'idle', x: spot.x + 0.5, y: spot.y + 0.5 });
    expect(d.creature === null || (d.creature.alpha === 0 && !d.creature.visible && d.creature.id === 'creature:dire-wolf:1')).toBe(true);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-delayed-preparing.png') });
  });

  test('new navigation and reload jump to the current visible progress', async ({ page }) => {
    await expeditionFlow.open(page, 'outpost');
    await expeditionFlow.sceneReady(page);
    const check = async () => {
      const s = await expeditionFlow.state(page);
      expect(s.minute).toBeGreaterThanOrEqual(65);
      expect(s.minute).toBeLessThan(65.5);
      expect(s.phase).toBe('safe-return');
      await nextFrames(page);
      const d = await expeditionFlow.scene(page);
      const now = renderExpeditionStage(TIMELINES.outpost, d.displayNowMs!);
      const pose = gladiatorPose(journeyMap(MAPS.outpost), now.route!, SPEED);
      expect(Math.hypot(d.gladiator!.x - pose.x, d.gladiator!.y - pose.y)).toBeLessThan(0.1);
      expect(d.gladiator!.action).toBe(pose.action);
    };
    await check();
    await page.reload();
    await page.waitForFunction(() => !!window.__cloudiatorExpedition?.state(), null, { timeout: 45_000 });
    await expeditionFlow.sceneReady(page);
    await check();
    // A fixture minute is where the clock starts on every load; it then runs in real time.
    await expeditionFlow.open(page, 'woodland', 50);
    await page.waitForTimeout(1500);
    const before = (await expeditionFlow.state(page)).minute!;
    expect(before).toBeGreaterThan(50);
    await page.reload();
    await page.waitForFunction(() => !!window.__cloudiatorExpedition?.state(), null, { timeout: 45_000 });
    const after = (await expeditionFlow.state(page)).minute!;
    expect(after).toBeGreaterThanOrEqual(50);
    expect(after).toBeLessThan(before + 0.05);
  });

  test('Watch replay opens the encounter it names', async ({ page }) => {
    await expeditionFlow.open(page, 'woodland', 85);
    const links = page.getByRole('link', { name: /Watch the replay of encounter/ });
    await expect(links).toHaveCount(3);
    const stage = encounterStages('woodland')[1];
    const link = page.getByRole('link', { name: 'Watch the replay of encounter 2' });
    await expect(link).toHaveAttribute('href', `/replay/?mode=fixture&activity=${idOf('woodland')}&stage=${encodeURIComponent(stage.id)}`);
    await link.click();
    await page.waitForURL(/\/replay\//);
    await page.waitForFunction(id => window.__cloudiatorReplay?.state().battleId === id, stage.battleLog!.battleId, { timeout: 45_000 });
    // No replay before a battle has ended, and none once the logs are gone.
    await expeditionFlow.open(page, 'woodland', 20.05);
    await expect(page.getByRole('link', { name: /Watch the replay/ })).toHaveCount(0);
    await expeditionFlow.open(page, 'expired', 85);
    await expect(page.getByRole('link', { name: /Watch the replay/ })).toHaveCount(0);
    await expect(result(page)).toContainText('Encounter replays are no longer kept');
    await expect(page.getByRole('meter', { name: 'Gladiator health' })).toHaveCount(0);
  });

  test('never duplicates the scene, the clock or listeners across leaving, returning and reloading', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __visibilityListeners: number };
      w.__visibilityListeners = 0;
      const add = Document.prototype.addEventListener;
      const remove = Document.prototype.removeEventListener;
      const seen = new WeakSet<object>();
      Document.prototype.addEventListener = function (this: Document, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
        if (type === 'visibilitychange' && listener && !seen.has(listener)) { seen.add(listener); w.__visibilityListeners += 1; }
        return add.call(this, type, listener as EventListenerOrEventListenerObject, options);
      } as typeof add;
      Document.prototype.removeEventListener = function (this: Document, type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
        if (type === 'visibilitychange' && listener && seen.has(listener)) { seen.delete(listener); w.__visibilityListeners -= 1; }
        return remove.call(this, type, listener as EventListenerOrEventListenerObject, options);
      } as typeof remove;
    });
    const counts = () => page.evaluate(() => ({
      listeners: window.__cloudiatorExpedition!.listeners(), loops: window.__cloudiatorExpedition!.loops(),
      canvases: document.querySelectorAll('canvas').length, visibility: (window as unknown as { __visibilityListeners: number }).__visibilityListeners,
    }));
    const rate = async () => {
      const a = (await expeditionFlow.state(page)).displayNowMs;
      const t = Date.now();
      await page.waitForTimeout(1000);
      return ((await expeditionFlow.state(page)).displayNowMs - a) / (Date.now() - t);
    };
    const ready = async (key: ExpeditionFixtureKey) => {
      await page.waitForFunction(id => window.__cloudiatorExpedition?.state()?.activityId === id, idOf(key), { timeout: 45_000 });
      await expeditionFlow.sceneReady(page);
    };
    await expeditionFlow.open(page, 'woodland');
    await expeditionFlow.sceneReady(page);
    const base = await counts();
    expect(base).toMatchObject({ loops: 1, canvases: 1 });
    await page.getByRole('link', { name: 'Camp', exact: true }).click();
    await page.waitForURL(/\/game\/\?mode=fixture/);
    await openMenu(page, 'Results');
    await page.getByRole('navigation', { name: 'Sample expeditions' }).getByRole('link', { name: EXPEDITION_FIXTURES.mountain.label }).click();
    // A sample opens as a scene over the camp (Task 13.8 fix round 1): one view, one clock, one scene canvas beside the
    // camp's own.
    await ready('mountain');
    expect(await page.evaluate(() => ({ listeners: window.__cloudiatorExpedition!.listeners(), loops: window.__cloudiatorExpedition!.loops(),
      canvases: document.querySelectorAll('dialog canvas').length }))).toEqual({ listeners: base.listeners, loops: 1, canvases: 1 });
    // Back closes the scene, and Back again returns to the expedition page.
    await page.goBack();
    await expect(page.getByRole('dialog', { name: 'Expedition', exact: true })).toHaveCount(0);
    await page.goBack();
    await ready('woodland');
    expect(await counts()).toEqual(base);
    await page.reload();
    await ready('woodland');
    expect(await counts()).toEqual(base);
    const speed = await rate();
    expect(speed).toBeGreaterThan(0.7);
    expect(speed).toBeLessThan(1.4);
  });

  test("shows another gladiator's expedition without any reward details", async ({ page }, testInfo) => {
    await expeditionFlow.open(page, 'spectator');
    await expect(page.getByText("EXPEDITION · Another gladiator's journey")).toBeVisible();
    expect((await expeditionFlow.state(page)).owner).toBe(false);
    await expect(page.getByText('Encounter 1: defeat')).toBeVisible();
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-spectator.png') });
    for (const minute of [30, 80, 85]) {
      await expeditionFlow.hold(page, 'spectator', minute);
      await expect(page.getByText(/Processing results/)).toHaveCount(0);
      const text = await page.locator('main').innerText();
      expect(text, `minute ${minute}`).not.toMatch(/\bmoney\b|\bXP\b|salvage|receipt|credited|renown|\+\d+/i);
    }
    await expect(result(page)).toContainText('Defeated');
  });

  test("settles the owner's result and rewards only from the summary", async ({ page }, testInfo) => {
    await expeditionFlow.open(page, 'woodland', 80);
    const t = TIMELINES.woodland;
    await expeditionFlow.holdAt(page, t.summary!.settledAtMs - 1);
    await expect(result(page)).toContainText('Processing results');
    await expect(result(page)).not.toContainText('gold');
    await expeditionFlow.holdAt(page, t.summary!.settledAtMs);
    await expect(result(page).getByRole('listitem')).toHaveText(['+20 gold', '+100 XP', 'Light boots (tier 1, uncommon) ×1', 'Salvage ×1']);
    await expect(result(page)).toContainText('Success');
    await expect(result(page)).toContainText('Encounter replays are kept until');
    await expect(page.getByText(/Processing results/)).toHaveCount(0);
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-woodland-settled.png'), fullPage: true });

    await expeditionFlow.open(page, 'laststand');
    await expect(result(page)).toContainText('Success');
    await expect(result(page).getByRole('listitem')).toHaveText(['+120 gold', '+500 XP', 'Salvage ×3']);
    await expect(page.getByText('Encounter 3: victory')).toBeVisible();
  });

  test('shows a zero-HP tie-break win as a victory in the log, the health and the scene', async ({ page }, testInfo) => {
    await expeditionFlow.open(page, 'tiebreak');
    await expeditionFlow.sceneReady(page);
    const fight = encounterStages('tiebreak')[0];
    // The sample opens just before the simultaneous defeat: no result yet.
    await expect(logItems(page).last()).toContainText('Encounter 1');
    await expect(page.getByText('Encounter 1: victory')).toHaveCount(0);
    await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS - 100);
    await expect(page.getByText('Encounter 1: victory')).toBeVisible();
    await expect(page.getByRole('meter', { name: 'Gladiator health' })).toHaveAttribute('aria-valuenow', '0');
    await expect(page.getByText('Returning without rewards')).toHaveCount(0);
    const d = await expeditionFlow.scene(page);
    expect(d.gladiator!.animation).toBe(manifest.actors.gladiator.animations.victory.se);
    expect(d.creature!.frame).toMatch(/^rock-troll\/defeat\//);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-tiebreak-victory-at-0hp.png') });
    // It then explores on towards encounter 2 instead of resting at the safe point.
    await expeditionFlow.hold(page, 'tiebreak', 30);
    expect(await expeditionFlow.state(page)).toMatchObject({ phase: 'exploration', route: { from: 'encounter-1', to: 'search-2' } });
    await expect(phase(page)).toContainText('Exploring');
    // A final zero-HP tie-break win completes the expedition: success before the summary, and home along the trail.
    await expeditionFlow.open(page, 'laststand', 80);
    await expeditionFlow.hold(page, 'laststand', 80.2);
    await expect(result(page)).toContainText('Success');
    await expect(result(page)).toContainText('Processing results');
    expect(await expeditionFlow.state(page)).toMatchObject({ outcome: 'success', route: { from: 'end', to: 'end', then: 'leave' } });
    await expect(page.getByText(/without rewards|after a defeat/)).toHaveCount(0);
  });

  test('names the encounter the shown health comes from, and notes the recovery after a non-final win', async ({ page }) => {
    const meter = () => page.getByRole('meter', { name: 'Gladiator health' });
    const recovers = () => page.getByText('Some health recovers before the next encounter.');
    await expeditionFlow.open(page, 'tiebreak');
    const [first, second] = encounterStages('tiebreak');
    // Exploring after the zero-HP tie-break win: the 0 is the health after encounter 1, not the health now.
    await expeditionFlow.holdAt(page, first.endsAtMs + OUTRO_MS + 1_000);
    await expect(page.getByText('Health after the first encounter', { exact: true })).toBeVisible();
    await expect(meter()).toHaveAttribute('aria-valuenow', '0');
    await expect(meter()).toHaveAttribute('aria-valuetext', `0 of ${first.battleLog!.participants[0].maxHealth} health after the first encounter`);
    await expect(recovers()).toBeVisible();
    await expeditionFlow.hold(page, 'tiebreak', 39.9);
    await expect(page.getByText('Health after the first encounter', { exact: true })).toBeVisible();
    await expect(recovers()).toBeVisible();
    // During encounter 2 the meter follows that fight; the note is gone. Encounter 2 is lost: nothing recovers.
    await expeditionFlow.holdAt(page, second.startedAtMs + 500);
    await expect(page.getByText('Health during the second encounter', { exact: true })).toBeVisible();
    await expect(recovers()).toHaveCount(0);
    await expeditionFlow.holdAt(page, second.endsAtMs + 1_000);
    await expect(page.getByText('Health after the second encounter', { exact: true })).toBeVisible();
    await expect(recovers()).toHaveCount(0);
    // A won final encounter has no next encounter to recover for.
    await expeditionFlow.open(page, 'woodland', 59);
    await expect(page.getByText('Health after the second encounter', { exact: true })).toBeVisible();
    await expect(recovers()).toBeVisible();
    await expeditionFlow.hold(page, 'woodland', 70);
    await expect(page.getByText('Health after the third encounter', { exact: true })).toBeVisible();
    await expect(recovers()).toHaveCount(0);
    // The qualifier never adds a second "Encounter N" text to the page.
    await expeditionFlow.hold(page, 'woodland', 39);
    await expect(page.getByText('Encounter 1')).toHaveCount(1);
  });

  test('has the gladiator leave the scene once the expedition is back at camp, and says so in the scene', async ({ page }, testInfo) => {
    const banner = () => page.getByText('Returned to camp', { exact: true });
    for (const key of ['woodland', 'outpost'] as const) {
      const journey = journeyMap(MAPS[EXPEDITION_FIXTURES[key].expedition]);
      const arrival = TIMELINES[key].stages.at(-1)!.startedAtMs;
      const where = key === 'woodland' ? journey.points.end : journey.points.safe;
      await expeditionFlow.open(page, key, 79);
      await expeditionFlow.sceneReady(page);
      // Just before arrival it is in full view where it waited (the trail's end) or rested (the safe point).
      await expeditionFlow.holdAt(page, arrival - 1_000);
      let d = await expeditionFlow.scene(page);
      expect(d.returned, key).toBe(false);
      expect(d.gladiator, key).toMatchObject({ x: where.x + 0.5, y: where.y + 0.5, visible: true, alpha: 1, labelVisible: true });
      const waiting = d.gladiator!.action;
      expect(waiting, key).toMatch(key === 'woodland' ? /^idle$/ : /^(sit|sleep)$/);
      await expect(banner()).toHaveCount(0);
      // Arriving, it fades out where it stood, in the pose it waited or rested in (Task 15 review: never standing up first)...
      await expeditionFlow.holdAt(page, arrival + 750);
      d = await expeditionFlow.scene(page);
      expect(d.returned, key).toBe(true);
      expect(d.gladiator!.action, key).toBe(waiting);
      expect(d.gladiator!.alpha, key).toBeGreaterThan(0.2);
      expect(d.gladiator!.alpha, key).toBeLessThan(0.8);
      // ...and is gone: the scene says it returned, in agreement with the text.
      await expeditionFlow.holdAt(page, arrival + 5_000);
      d = await expeditionFlow.scene(page);
      expect(d.gladiator, key).toMatchObject({ visible: false, alpha: 0, labelVisible: false });
      // Nothing is left for a prop to hide, so nothing stays faded.
      expect(d.faded, key).toEqual([]);
      await expect(banner()).toBeVisible();
      await expect(phase(page)).toContainText(key === 'woodland' ? 'Back at camp' : 'Back at camp after a defeat');
    }
    await expeditionFlow.open(page, 'woodland', 85);
    await expeditionFlow.sceneReady(page);
    await expect(banner()).toBeVisible();
    expect((await expeditionFlow.scene(page)).gladiator).toMatchObject({ visible: false });
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-woodland-returned-to-camp.png') });
    // Mid-journey there is nothing to say.
    await expeditionFlow.open(page, 'woodland', 40);
    await expeditionFlow.sceneReady(page);
    await expect(banner()).toHaveCount(0);
    expect((await expeditionFlow.scene(page)).returned).toBe(false);
  });

  test('pauses the scene while the tab is hidden and shows the current moment when it returns', async ({ page }) => {
    const setHidden = (hidden: boolean) => page.evaluate(h => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') });
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => h });
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    const reads = () => page.evaluate(() => window.__cloudiatorExpedition!.reads());
    // Minute 5: walking from the start to the first search spot, so every frame moves the gladiator.
    await expeditionFlow.open(page, 'woodland', 5);
    await expeditionFlow.sceneReady(page);
    await page.waitForTimeout(300);
    const moving = (await expeditionFlow.scene(page)).displayNowMs!;
    await nextFrames(page);
    expect((await expeditionFlow.scene(page)).displayNowMs!).toBeGreaterThan(moving);
    await setHidden(true);
    await nextFrames(page);
    const paused = await expeditionFlow.scene(page);
    const readsHidden = await reads();
    await page.waitForTimeout(800);
    const still = await expeditionFlow.scene(page);
    expect(still.displayNowMs).toBe(paused.displayNowMs);
    expect(still.gladiator).toEqual(paused.gladiator);
    expect(still.camera).toEqual(paused.camera);
    expect(await reads()).toBe(readsHidden);
    // Back in view: the scene jumps to the current display time instead of resuming where it paused. The shared sync
    // controller asks for the revision again (Task 13.8); the fixture's never changes and no reveal mark passed, so the
    // timeline is not read again.
    await setHidden(false);
    await expect.poll(async () => (await expeditionFlow.scene(page)).displayNowMs! - paused.displayNowMs!, { timeout: 5_000 }).toBeGreaterThan(800);
    await page.waitForTimeout(700);
    expect(await reads()).toBe(readsHidden);
    const d = await expeditionFlow.scene(page);
    const s = await expeditionFlow.state(page);
    expect(Math.abs(s.displayNowMs - d.displayNowMs!)).toBeLessThan(500);
    const pose = gladiatorPose(journeyMap(MAPS.woodland), renderExpeditionStage(TIMELINES.woodland, d.displayNowMs!).route!, SPEED);
    expect(Math.hypot(d.gladiator!.x - pose.x, d.gladiator!.y - pose.y)).toBeLessThan(0.01);
  });

  test('never re-reads on a timer of its own while a due stage or the owner\'s summary is awaited', async ({ page }) => {
    // Task 13.8 replaces the view's 30-second poll (Task 15) with the shared sync controller's revision (Task 10 gate):
    // a held display clock that passes no reveal mark reads nothing more, however long "Preparing" or "Processing results"
    // lasts. The fixture's revision never changes; the live test below changes it.
    const reads = () => page.evaluate(() => window.__cloudiatorExpedition!.reads());
    // A held display clock ticks four times a second; give it a few ticks before counting.
    const readsAt = async (ms: number) => { await expeditionFlow.holdAt(page, ms); await page.waitForTimeout(700); return reads(); };
    // Preparing (encounter 2 is overdue), until the minute-60 mark.
    await expeditionFlow.open(page, 'delayed', 45);
    const t0 = startOf('delayed') + 46 * MIN;
    const r0 = await readsAt(t0);
    for (const s of [30, 60, 90, 600]) expect(await readsAt(t0 + s * 1000), `+${s} s`).toBe(r0);
    expect((await expeditionFlow.state(page)).phase).toBe('preparing');
    // The owner's summary is awaited after minute 80 ("Processing results"); the summary settles in the timeline it has.
    const s0 = startOf('woodland');
    const settled = TIMELINES.woodland.summary!.settledAtMs;
    await expeditionFlow.open(page, 'woodland', 80);
    await expect(result(page)).toContainText('Processing results');
    const r2 = await readsAt(s0 + 80 * MIN);
    for (const s of [30, 60, 90]) expect(await readsAt(s0 + 80 * MIN + s * 1000), `minute 80 +${s} s`).toBe(r2);
    expect(await readsAt(settled)).toBe(r2);
    await expect(result(page)).not.toContainText('Processing results');
  });

  test('the live view does not flash Preparing while the next stage is read', async ({ page, context }) => {
    // Live, as a visitor, shortly before encounter 1 ends; the next stage was published with it and shows from that moment.
    const source = TIMELINES.woodland, fight = encounterStages('woodland')[0];
    const opened = Date.now(), now = () => fight.endsAtMs - 12_000 + (Date.now() - opened);
    const { summary: _summary, completion: _completion, ...running } = source;
    await routeLiveReads(context, { world: { ...emptyWorld(now()), revision: 'live-1' }, serverNowMs: now,
      timelines: { [source.activityId]: running } });
    // That read answers late, as on a slow connection.
    let reads = 0;
    await page.route(url => url.pathname.endsWith('/visible_events'), async route => {
      reads += 1;
      if (reads > 1) await new Promise(resolve => setTimeout(resolve, 1_500));
      await route.fallback();
    });
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __phases: string[] }).__phases = seen;
      new MutationObserver(() => {
        const text = document.querySelector('[aria-label="Current stage"] strong')?.textContent;
        if (text && seen.at(-1) !== text) seen.push(text);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(`/expedition/?activity=${source.activityId}`);
    await expect(phase(page).locator('strong')).toHaveText('Fighting', { timeout: 30_000 });
    await expect(phase(page).locator('strong')).toHaveText('Exploring', { timeout: 30_000 });
    const seen = await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases);
    // The departure's words may show first (the fight is short); from the fight's on, only the next stage's.
    expect(seen).not.toContain('Preparing');
    expect(seen.slice(seen.indexOf('Fighting'))).toEqual(['Fighting', 'Exploring']);
  });

  test('a late stage keeps saying Preparing while a 20-minute mark is read', async ({ page, context }) => {
    // Live, as a visitor: encounter 1 is long over and nothing after it was published; the minute-40 mark is seconds away.
    const source = TIMELINES.woodland, fight = encounterStages('woodland')[0];
    const opened = Date.now(), now = () => startOf('woodland') + 40 * MIN - 12_000 + (Date.now() - opened);
    const { summary: _summary, completion: _completion, ...running } = source;
    const late = { ...running, stages: source.stages.filter(stage => stage.startedAtMs <= fight.startedAtMs) };
    await routeLiveReads(context, { world: { ...emptyWorld(now()), revision: 'live-1' }, serverNowMs: now,
      timelines: { [source.activityId]: late } });
    let slow = false, held = 0, answered = 0;
    await page.route(url => url.pathname.endsWith('/visible_events'), async route => {
      const late = slow;
      if (late) { held += 1; await new Promise(resolve => setTimeout(resolve, 1_500)); }
      await route.fallback();
      if (late) answered += 1;
    });
    await page.addInitScript(() => {
      const seen: string[] = [];
      (window as unknown as { __phases: string[] }).__phases = seen;
      new MutationObserver(() => {
        const text = document.querySelector('[aria-label="Current stage"] strong')?.textContent;
        if (text && seen.at(-1) !== text) seen.push(text);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    await page.goto(`/expedition/?activity=${source.activityId}`);
    await expect(phase(page).locator('strong')).toHaveText('Preparing', { timeout: 30_000 });
    // Every read from here on answers late. The mark's read is asked, answers without the next stage, and the words never change.
    expect((await expeditionFlow.state(page)).minute).toBeLessThan(40);
    slow = true;
    await expect.poll(() => answered, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(held).toBeGreaterThan(0);
    await page.waitForTimeout(700);
    expect(await page.evaluate(() => (window as unknown as { __phases: string[] }).__phases)).toEqual(['Preparing']);
  });

  test('the Deep shows no empty Result card while the trip runs', async ({ page, context }) => {
    const source = TIMELINES.woodland, start = startOf('woodland');
    const departure = { ...source.stages[0], label: 'The Deep' };
    const { summary, ...running } = source;
    // One minute into the trip, then after its result is revealed, both as a visitor on the Deep's own page.
    let at = start + MIN;
    const trip = { ...running, stages: [departure, ...source.stages.slice(1)] };
    const live = await routeLiveReads(context, { world: emptyWorld(at), serverNowMs: () => at, timelines: { [source.activityId]: trip } });
    await page.goto(`/deep/?activity=${source.activityId}`);
    await expect(page.getByRole('heading', { name: 'The Deep', exact: true })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('list', { name: 'Activity log' })).toBeVisible();
    await expect(result(page)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Result' })).toHaveCount(0);
    const completion = { ...summary!, resolvedKind: 'deep' as const };
    at = completion.settledAtMs + MIN;
    live.setTimelines({ [source.activityId]: { ...trip, completion } });
    await page.reload();
    await expect(result(page)).toContainText('Delve cleared', { timeout: 45_000 });
  });

  test('re-reads the timeline when the shared revision changes, and reads nothing for an unchanged one', async ({ page, context }) => {
    // Live, as a visitor: the Woodland Path departed 45 minutes ago and its encounter 2 (minute 40) is overdue.
    const now = Date.now();
    const source = TIMELINES.woodland;
    const delta = now - 45 * MIN - source.stages[0].startedAtMs;
    const full: RevealedTimeline = { activityId: source.activityId, serverNowMs: now, visibleThroughMs: now,
      stages: source.stages.map(s => ({ ...s, revealedAtMs: s.revealedAtMs + delta, startedAtMs: s.startedAtMs + delta, endsAtMs: s.endsAtMs + delta })) };
    const late: RevealedTimeline = { ...full, stages: full.stages.filter(s => s.startedAtMs < now - 5 * MIN) };
    const world = { ...emptyWorld(now), revision: 'live-1' };
    const live = await routeLiveReads(context, { world, timelines: { [full.activityId]: late } });
    const reads = () => page.evaluate(() => window.__cloudiatorExpedition!.reads());
    await page.goto(`/expedition/?activity=${full.activityId}`);
    await page.waitForFunction(() => !!window.__cloudiatorExpedition?.state(), null, { timeout: 45_000 });
    await expect(phase(page)).toContainText('Preparing');
    await expect(logItems(page)).toHaveCount(3);
    await page.waitForTimeout(700);
    const r0 = await reads();
    // A revision poll (here on focus) that finds the same revision reads nothing.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(() => live.count('world_revision'), { timeout: 5_000 }).toBeGreaterThan(1);
    await page.waitForTimeout(700);
    expect(await reads()).toBe(r0);
    // The worker publishes encounter 2: the revision changes, and the next poll's new revision reads the timeline once.
    live.setTimelines({ [full.activityId]: full });
    live.setWorld({ ...world, revision: 'live-2' });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(reads, { timeout: 5_000 }).toBe(r0 + 1);
    await expect(phase(page)).not.toContainText('Preparing');
    await expect(logItems(page).filter({ hasText: 'Encounter 2' })).toHaveCount(1);
    await page.waitForTimeout(700);
    expect(await reads()).toBe(r0 + 1);
    expect(live.requests.every(r => r.reader === null)).toBe(true);
  });

  test('draws the gladiator in its chosen look, and redraws when a later read brings another', async ({ page, context }, testInfo) => {
    // Live, as a visitor: the Woodland Path departed 45 minutes ago, and its gladiator is a public actor on this activity.
    const now = Date.now();
    const source = TIMELINES.woodland;
    const delta = now - 45 * MIN - source.stages[0].startedAtMs;
    const timeline: RevealedTimeline = { activityId: source.activityId, serverNowMs: now, visibleThroughMs: now,
      stages: source.stages.map(s => ({ ...s, revealedAtMs: s.revealedAtMs + delta, startedAtMs: s.startedAtMs + delta, endsAtMs: s.endsAtMs + delta })) };
    const GEAR: PublicActor['equipmentSilhouettes'] = ['weapon-sword', 'offhand-shield'];
    const actor = (appearance: Appearance | null): PublicActor => ({
      gladiatorId: '3f1e8c52-7d4b-4a96-b0c1-5e2d9a7f4c38', name: 'Livia', classId: 'duelist', equipmentSilhouettes: GEAR, appearance,
      league: 'bronze', level: 1, phase: 'morning', location: 'expedition:woodland', activityId: timeline.activityId, activityStatus: 'active',
      startsAtMs: timeline.stages[0].startedAtMs, endsAtMs: timeline.stages[0].startedAtMs + 80 * MIN, visibleStage: null, resting: false,
    });
    const first: Appearance = { body: 'female', hair: 'ponytail', skin: 4, hairColor: 3, cloth: 11 };
    const world = { ...emptyWorld(now), revision: 'look-1', actors: [actor(first)] };
    const live = await routeLiveReads(context, { world, timelines: { [timeline.activityId]: timeline } });
    await page.goto(`/expedition/?activity=${timeline.activityId}`);
    await page.waitForFunction(() => !!window.__cloudiatorExpedition?.state(), null, { timeout: 45_000 });
    await expeditionFlow.sceneReady(page);
    await expect(page.getByText('EXPEDITION · Livia')).toBeVisible();
    const hero = async () => { const g = (await expeditionFlow.scene(page)).gladiator!; return { layers: g.layers, tint: g.tint, frames: g.frames }; };
    await expect.poll(async () => (await hero()).layers, { timeout: 5_000 }).toEqual(['body-female', 'cloth-female', 'hair-ponytail', 'accent', ...GEAR, 'held']);
    const female = await hero();
    expect(female.tint).toEqual({ skin: SKIN_TONES[4].tint, hair: HAIR_COLOURS[3].tint, cloth: CLOTH_COLOURS[11].tint });
    // The frames drawn are the chosen layers' own, one per layer.
    const drawnLayers = async () => (await hero()).frames.map(f => f.split('/')[0]);
    await expect.poll(drawnLayers, { timeout: 5_000 }).toEqual(female.layers);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-chosen-look.png') });

    // A later read of the shared world names another look: the scene rebuilds the hero in it (here a legacy look).
    live.setWorld({ ...world, revision: 'look-2', actors: [actor(null)] });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(async () => (await hero()).layers, { timeout: 5_000 }).toEqual(['body', 'cloth', 'hair', 'accent', ...GEAR, 'held']);
    expect((await hero()).tint).toEqual(tintFor('3f1e8c52-7d4b-4a96-b0c1-5e2d9a7f4c38'));
    await expect.poll(drawnLayers, { timeout: 5_000 }).toEqual(['body', 'cloth', 'hair', 'accent', ...GEAR, 'held']);
    // Only the colours change: same layers, new tints.
    const next: Appearance = { body: 'male', hair: 'short', skin: 1, hairColor: 1, cloth: 1 };
    live.setWorld({ ...world, revision: 'look-3', actors: [actor(next)] });
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await expect.poll(async () => (await hero()).tint, { timeout: 5_000 }).toEqual({ skin: SKIN_TONES[1].tint, hair: HAIR_COLOURS[1].tint, cloth: CLOTH_COLOURS[1].tint });
    expect((await hero()).layers).toEqual(['body', 'cloth', 'hair', 'accent', ...GEAR, 'held']);
  });

  test('takes its armor off while it sleeps at the safe point and puts it back on when it sits, without rebuilding (Task 14)', async ({ page }) => {
    await expeditionFlow.openFailedAtMinute(page, 50);
    await expeditionFlow.sceneReady(page);
    const seen: { minute: number; action: string; layers: string[]; sprites: string[]; builds: number }[] = [];
    for (let minute = 45; minute <= 79; minute += 1) {
      await expeditionFlow.hold(page, 'outpost', minute);
      const g = (await expeditionFlow.scene(page)).gladiator!;
      if (g.action === 'sit' || g.action === 'sleep') seen.push({ minute, action: g.action, layers: g.layers, sprites: g.sprites, builds: g.builds });
    }
    const actions = seen.map(s => s.action).filter((a, i, all) => a !== all[i - 1]);
    // It sat, slept and sat again at least once: the night camp's cycle.
    expect(actions.join()).toMatch(/sit,sleep,sit/);
    const GEAR = ['armor-light', 'head-hood'];
    for (const s of seen) {
      if (s.action === 'sit') {
        expect(s.layers, `minute ${s.minute} sitting`).toEqual(expect.arrayContaining(GEAR));
        expect(s.layers, `minute ${s.minute} sitting`).not.toContain('hair');
      } else {
        for (const id of ['armor-light', 'armor-heavy', 'head-hood', 'head-helmet', 'head-helmet-crest']) expect(s.layers, `minute ${s.minute} sleeping ${id}`).not.toContain(id);
        expect(s.layers, `minute ${s.minute} sleeping`).toContain('hair');
      }
      // The same sprites, built once, the whole time.
      expect(s.sprites, `minute ${s.minute}`).toEqual(seen[0].sprites);
      expect(s.builds, `minute ${s.minute}`).toBe(seen[0].builds);
    }
    expect(seen[0].sprites).toEqual(expect.arrayContaining(['hair', ...GEAR]));
  });

  test('follows the gladiator by default and pans freely after a drag', { tag: '@render' }, async ({ page }) => {
    await expeditionFlow.open(page, 'woodland', 5);
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.hold(page, 'woodland', 5);
    const gap = async () => {
      const d = await expeditionFlow.scene(page);
      const feet = worldToScreen(d.gladiator!.x, d.gladiator!.y);
      return Math.hypot(d.camera.centerX - feet.x, d.camera.centerY - (feet.y - 24));
    };
    await page.waitForFunction(() => { const d = window.__cloudiatorExpeditionScene!.debug()!; return d.following; });
    await expect.poll(gap, { timeout: 5_000 }).toBeLessThan(40);
    const follow = page.getByRole('button', { name: 'Follow the gladiator' });
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.7, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.3, { steps: 6 });
    await page.mouse.up();
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    const freeCamera = (await expeditionFlow.scene(page)).camera;
    // The gladiator walks on; a free camera stays where it was left.
    await expeditionFlow.hold(page, 'woodland', 15);
    const moved = await expeditionFlow.scene(page);
    expect(moved.following).toBe(false);
    expect(moved.camera.centerX).toBeCloseTo(freeCamera.centerX, 3);
    expect(moved.camera.centerY).toBeCloseTo(freeCamera.centerY, 3);
    expect(await gap()).toBeGreaterThan(60);
    await follow.click();
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(gap, { timeout: 5_000 }).toBeLessThan(40);
    // Zoom buttons step and the view stays inside the map.
    const zoom = async () => (await expeditionFlow.scene(page)).camera.zoom;
    const z0 = await zoom();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    expect(await zoom()).toBeGreaterThan(z0);
    for (let i = 0; i < 10; i += 1) await page.getByRole('button', { name: 'Zoom out' }).click();
    const { worldView: v, bounds: b } = (await expeditionFlow.scene(page)).camera;
    expect(v.x).toBeGreaterThanOrEqual(b.x - 1);
    expect(v.x + v.width).toBeLessThanOrEqual(b.x + b.width + 1);
    await page.getByRole('button', { name: 'Reset zoom' }).click();
    expect(await zoom()).toBeCloseTo(z0, 5);
  });

  test('keeps the journey readable with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expeditionFlow.open(page, 'woodland', 19);
    await expeditionFlow.sceneReady(page);
    expect((await expeditionFlow.scene(page)).reducedMotion).toBe(true);
    const fight = encounterStages('woodland')[0];
    // The creature leaves at once after the result poses, instead of fading.
    await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS + 200);
    expect((await expeditionFlow.scene(page)).creature!.alpha).toBe(0);
    // The camera snaps to the gladiator instead of gliding.
    await expeditionFlow.hold(page, 'woodland', 30);
    const d = await expeditionFlow.scene(page);
    const feet = worldToScreen(d.gladiator!.x, d.gladiator!.y);
    expect(Math.hypot(d.camera.centerX - feet.x, d.camera.centerY - (feet.y - 24))).toBeLessThan(1);
    await expect(phase(page)).toContainText('Exploring');
    // Back at camp, the gladiator leaves the scene at once instead of fading.
    await expeditionFlow.holdAt(page, TIMELINES.woodland.stages.at(-1)!.startedAtMs + 100);
    expect((await expeditionFlow.scene(page))).toMatchObject({ returned: true, gladiator: { visible: false, alpha: 0, labelVisible: false } });
    await expect(page.getByText('Returned to camp', { exact: true })).toBeVisible();
  });

  test('fades the creature after the result poses without reduced motion', async ({ page }) => {
    await expeditionFlow.open(page, 'woodland', 19);
    await expeditionFlow.sceneReady(page);
    const fight = encounterStages('woodland')[0];
    await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS + 200);
    const alpha = (await expeditionFlow.scene(page)).creature!.alpha;
    expect(alpha).toBeGreaterThan(0.5);
    expect(alpha).toBeLessThan(1);
  });

  test('keeps the progress strip, log and result usable without WebGL', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
      } as typeof original;
    });
    await expeditionFlow.open(page, 'woodland', 85);
    await expect(page.getByText(/needs WebGL/)).toBeVisible({ timeout: 30_000 });
    expect(await page.locator('canvas').count()).toBe(0);
    await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
    await expect(page.getByRole('meter', { name: 'Expedition progress' })).toHaveAttribute('aria-valuenow', '80');
    await expect(logItems(page)).toHaveCount(TIMELINES.woodland.stages.length);
    await expect(result(page)).toContainText('Success');
    // No scene, so no scene banner: the phase text alone says the gladiator is back.
    await expect(page.getByText('Returned to camp', { exact: true })).toHaveCount(0);
    await expect(phase(page)).toContainText('Back at camp');
    await expect(page.getByRole('link', { name: 'Camp', exact: true })).toHaveAttribute('href', '/game/?mode=fixture');
  });

  test('keeps the journey usable when the expedition art cannot load', async ({ page }) => {
    await page.route('**/assets/**/*.png', route => route.abort());
    await expeditionFlow.open(page, 'outpost');
    await expect(page.getByText(/art could not load/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Returning without rewards')).toBeVisible();
    await expect(logItems(page)).toHaveCount(5);
  });

  test('fits a 360px-wide screen and stays keyboard usable', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await expeditionFlow.open(page, 'mountain', 60.05);
    await expeditionFlow.sceneReady(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
    const canvas = (await page.locator('canvas').boundingBox())!;
    expect(canvas.x).toBeGreaterThanOrEqual(0);
    expect(canvas.x + canvas.width).toBeLessThanOrEqual(360);
    for (const name of ['Zoom in', 'Zoom out', 'Reset zoom', 'Follow the gladiator']) {
      const box = (await page.getByRole('button', { name }).boundingBox())!;
      expect(box.height, name).toBeGreaterThanOrEqual(40);
      expect(box.x >= 0 && box.x + box.width <= 360, name).toBe(true);
    }
    const camp = (await page.getByRole('link', { name: 'Camp', exact: true }).boundingBox())!;
    expect(camp.height).toBeGreaterThanOrEqual(40);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-360-mountain-encounter.png'), fullPage: true });
    // Keyboard: focus the scene, zoom with plus, toggle the follow with F.
    await page.getByRole('application').focus();
    const zoom = (await expeditionFlow.scene(page)).camera.zoom;
    await page.keyboard.press('+');
    expect((await expeditionFlow.scene(page)).camera.zoom).toBeGreaterThan(zoom);
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: 'Follow the gladiator' })).toHaveAttribute('aria-pressed', 'false');
    await page.keyboard.press('f');
    await expect(page.getByRole('button', { name: 'Follow the gladiator' })).toHaveAttribute('aria-pressed', 'true');
  });

  // Task 24.0c (after Avi's 2026-10-20 decision for the activity end times): each stage start in the activity log is a short
  // local time against the view's display time, as every slot time is (Task 23.10), never the fixed two-digit form
  // (`01:00 AM`), and it stays on one line in a 360 px viewport. Minute 65 shows starts past the first hour of the slot.
  // Fix round 1: the times are a right-aligned column of one width, so every label starts at the same left edge whether
  // its time is "12:40 AM" or "1:00 AM". Tagged @render: it screenshots the expedition scene.
  // Task 24.0d: the zone is pinned, so no assertion depends on the host. The fixture's stages start at 21:20 UTC on 9 October and
  // the display time is 22:25 UTC; in Asia/Jerusalem all of them fall on 10 October (12:20 AM to 1:40 AM), so every start is
  // a bare time. In a zone where the stages and the display time are on different local days (for example Europe/Berlin, where
  // the first starts read "Oct 9, 11:20 PM") the starts carry their day, and their rows are wider and shift the label edges
  // (observed under a scratch host zone of Europe/Berlin before this pin; UTC, New York and Tokyo passed). The locale is pinned
  // too: the times are the en-US ones.
  test.describe('the stage times in the activity log', () => {
    test.use({ timezoneId: 'Asia/Jerusalem', locale: 'en-US' });

    test('shows each stage start in the activity log short, on one line at 360 px', { tag: '@render' }, async ({ page }, testInfo) => {
      await expeditionFlow.openAtMinute(page, 65);
      await expeditionFlow.hold(page, 'woodland', 65);
      const { displayNowMs } = await expeditionFlow.state(page);
      const log = page.getByRole('list', { name: 'Activity log' });
      const times = log.locator('time');
      await expect(times).toHaveCount(renderExpeditionStage(TIMELINES.woodland, displayNowMs).stages.length);
      for (const time of await times.all()) {
        const ms = Date.parse((await time.getAttribute('datetime'))!);
        await expect(time).toHaveText(await slotTime(page, ms, displayNowMs));
      }
      await expect(times.last()).not.toHaveText(/^0\d:/);
      await expectTimeOnOneLine(page, logItems(page).last(), 'a stage start');
      const size = page.viewportSize();
      await page.setViewportSize({ width: 360, height: 740 });
      await page.waitForTimeout(500);
      const edges = await logItems(page).evaluateAll(items => items.map(item => {
        const time = item.querySelector('time')!.getBoundingClientRect(), label = item.querySelector('time + span')!.getBoundingClientRect();
        return { timeRight: Math.round(time.right), labelLeft: Math.round(label.left), text: item.querySelector('time')!.textContent };
      }));
      expect(new Set(edges.map(e => e.labelLeft)).size, `label left edges: ${JSON.stringify(edges)}`).toBe(1);
      expect(new Set(edges.map(e => e.timeRight)).size, `time right edges: ${JSON.stringify(edges)}`).toBe(1);
      if (size) await page.setViewportSize(size);
      await reviewShot360(page, testInfo, 'expedition-stage-list', log);
    });
  });

  test('reads the timeline once per reveal mark, not on focus alone, and sends no command or remote request', async ({ page }) => {
    const requests: Request[] = [];
    page.on('request', request => requests.push(request));
    await expeditionFlow.open(page, 'woodland', 39);
    await expeditionFlow.sceneReady(page);
    const reads = () => page.evaluate(() => window.__cloudiatorExpedition!.reads());
    // One read on entry (React's development mode runs the entry effect twice; only the last read counts).
    const first = await reads();
    expect(first).toBeGreaterThanOrEqual(1);
    expect(first).toBeLessThanOrEqual(2);
    // Passing minute 40 asks once for newly revealed stages, and never again for that mark.
    await expeditionFlow.hold(page, 'woodland', 40 - 0.5 / 60);
    await page.evaluate(() => window.__cloudiatorExpedition!.freeze(null));
    await expect.poll(reads, { timeout: 5_000 }).toBe(first + 1);
    await page.waitForTimeout(1200);
    expect(await reads()).toBe(first + 1);
    // Focus refreshes the shared revision (Task 13.8); the fixture's is unchanged, so the timeline is not read again.
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    await page.waitForTimeout(700);
    expect(await reads()).toBe(first + 1);
    // Camera controls change nothing on the server.
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByRole('button', { name: 'Follow the gladiator' }).click();
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.move(box.x + 100, box.y + 100);
    await page.mouse.down();
    await page.mouse.move(box.x + 30, box.y + 60, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const origin = new URL(page.url()).origin;
    const remote = requests.filter(r => new URL(r.url()).origin !== origin && !r.url().startsWith('data:') && !r.url().startsWith('blob:'));
    expect(remote.map(r => r.url())).toEqual([]);
    expect(requests.filter(r => r.method() !== 'GET').map(r => `${r.method()} ${r.url()}`)).toEqual([]);
    expect(requests.filter(r => /functions\/v1|rest\/v1|auth\/v1|54321/.test(r.url())).map(r => r.url())).toEqual([]);
    // The state the page holds at minute 39 has nothing from later stages.
    await expeditionFlow.hold(page, 'woodland', 39);
    const text = await page.locator('main').innerText();
    expect(text).not.toMatch(/Encounter [23]|Return to camp|Arrive at camp|light boots|salvage|\+\d+ (money|gold)/i);
  });

  test('explains an unknown, malformed or unreadable expedition without drawing one, reading only public data', async ({ page, context }) => {
    // Since Task 13.2 the live page reads a visitor's public timeline, so its Data API reads are routed to the test
    // transport (never the local Supabase stack). Here the live read fails on the server: the live page cannot read the
    // expedition and must explain it. (An unknown live expedition the server answers is "not available yet": scenes.spec.)
    const live = await routeLiveReads(context, { world: emptyWorld() });
    live.fail('world_revision');
    const requests: string[] = [];
    page.on('request', request => requests.push(request.url()));
    await page.goto('/expedition/?mode=fixture&activity=0b1c2d3e-4f5a-4b6c-8d7e-9f0a1b2c3d4e');
    await expect(page.getByRole('heading', { name: 'This expedition is not available' })).toBeVisible({ timeout: 45_000 });
    await page.goto('/expedition/?mode=fixture&activity=not-an-id');
    await expect(page.getByRole('heading', { name: 'This expedition is not available' })).toBeVisible();
    // The unknown and malformed fixture expeditions read nothing at all.
    expect(requests.filter(url => /functions\/v1|rest\/v1|auth\/v1|54321/.test(url))).toEqual([]);
    expect(live.requests).toEqual([]);
    await page.goto(`/expedition/?activity=${idOf('woodland')}&minute=39`);
    await expect(page.getByRole('heading', { name: 'This expedition is not available' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Camp', exact: true })).toHaveAttribute('href', '/game/');
    expect(await page.locator('canvas').count()).toBe(0);
    // The live page sent no command and no Auth call, and read only the public timeline, as a visitor, through the transport.
    expect(requests.filter(url => /functions\/v1|auth\/v1/.test(url))).toEqual([]);
    expect(live.requests.length).toBeGreaterThan(0);
    expect(live.requests.every(r => r.reader === null && ['world_revision', 'visible_events', 'recent_results'].includes(r.table))).toBe(true);
    expect(requests.filter(url => /54321/.test(url)).every(url => /\/rest\/v1\/(world_revision|visible_events|recent_results)\?/.test(url))).toBe(true);
  });

  test('draws the gladiator on walkable tiles with the shared depth rule, and fades the tree that hides it', { tag: '@render' }, async ({ page }, testInfo) => {
    const map = MAPS.woodland;
    const journey = journeyMap(map);
    await expeditionFlow.open(page, 'woodland', 1);
    await expeditionFlow.sceneReady(page);
    // Every prop slice sorts by the shared depth rule.
    const frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } }> = readJson('public/assets/expeditions/woodland.json').frames;
    const props = await page.evaluate(() => window.__cloudiatorExpeditionScene!.props());
    expect(props).toHaveLength(map.props.length);
    const byId = new Map(props.map(p => [p.id, p]));
    for (const p of map.props) {
      const f = frames[p.frame];
      const expected = drawSlices(p, { w: f.frame.w, anchorX: f.anchorPx.x });
      expect(byId.get(p.id)!.slices.map(s => [s.left, s.width, s.depth]), p.id).toEqual(expected.map(s => [s.left, s.width, worldToScreen(p.x, p.y).y + s.depthOffset]));
    }
    const fight = encounterStages('woodland')[0];
    // Up to the arrival at minute 80, after which the gladiator has left the scene.
    for (const minute of [1, 5, 19.5, 30, 39.5, 45, 70, 79.5, 80 - 1 / 60]) {
      await expeditionFlow.hold(page, 'woodland', minute);
      const d = await expeditionFlow.scene(page);
      const pose = gladiatorPose(journey, renderExpeditionStage(TIMELINES.woodland, d.displayNowMs!).route!, SPEED);
      expect(walkable(map, d.gladiator!.x, d.gladiator!.y), `minute ${minute}`).toBe(true);
      expect([d.gladiator!.x, d.gladiator!.y]).toEqual([pose.x, pose.y]);
      expect(d.gladiator!.depth, `minute ${minute}`).toBeCloseTo(worldToScreen(pose.x, pose.y).y, 6);
    }
    // During the fight both fighters stand on their encounter tiles, the creature to the gladiator's right.
    await expeditionFlow.holdAt(page, fight.startedAtMs + 3_000);
    const d = await expeditionFlow.scene(page);
    const spot = map.expedition!.encounters[0];
    const enemy = worldToScreen(spot.enemyX + 0.5, spot.enemyY + 0.5);
    const hero = worldToScreen(spot.x + 0.5, spot.y + 0.5);
    expect(Math.abs(d.creature!.x - enemy.x)).toBeLessThanOrEqual(3);
    expect(Math.abs(d.creature!.y - enemy.y)).toBeLessThanOrEqual(3);
    expect(Math.abs(d.gladiator!.screenX - hero.x)).toBeLessThanOrEqual(3);
    expect(d.creature!.scaleX).toBe(-1);
    expect(d.gladiator!.scaleX).toBe(1);
    expect(d.creature!.depth).toBeGreaterThan(enemy.y - 1);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-woodland-encounter-1.png') });
    // At the end of the trail an oak hides the waiting gladiator, so it fades.
    const oak = map.props.find(p => p.id === 'tree-oak-1@44,12')!;
    const f = frames[oak.frame];
    const png = decodePng(readFileSync(`public/assets/${manifest.atlases.woodland.image}`));
    const anchor = worldToScreen(oak.x, oak.y);
    const image = { left: anchor.x - f.anchorPx.x, top: anchor.y - f.anchorPx.y, width: f.frame.w, height: f.frame.h,
      slices: drawSlices(oak, { w: f.frame.w, anchorX: f.anchorPx.x }).map(s => ({ x0: anchor.x + s.left, x1: anchor.x + s.left + s.width, depth: anchor.y + s.depthOffset })) };
    const end = journey.points.end;
    expect(hidesActor(image, (x, y) => png.rgba[((f.frame.y + y) * png.width + f.frame.x + x) * 4 + 3], worldToScreen(end.x + 0.5, end.y + 0.5))).toBe(true);
    // A second before the arrival the gladiator waits there, behind the faded oak.
    await expeditionFlow.hold(page, 'woodland', 80 - 1 / 60);
    const waiting = await expeditionFlow.scene(page);
    expect(waiting.gladiator).toMatchObject({ x: end.x + 0.5, y: end.y + 0.5, visible: true });
    expect(waiting.faded).toContain(oak.id);
    expect((await page.evaluate(() => window.__cloudiatorExpeditionScene!.props())).find(p => p.id === oak.id)!.alpha).toBeLessThan(1);
    await expeditionFlow.settle(page);
    await page.screenshot({ path: testInfo.outputPath('expedition-woodland-arrival-behind-oak.png') });
  });

  test('draws the search cycle: its own crouch and look frames, its turns and its steps around the spot', async ({ page }) => {
    // Avi, 2026-10-29: searching read as squats. Over one cycle pair (about 30 s) at the second search spot, the scene
    // draws each crouch and look on the pose's own timing, mirrored for sw, and walks the steps around the spot.
    const journey = journeyMap(MAPS.woodland);
    const search = manifest.animations[manifest.actors.gladiator.animations.search.se];
    const base = startOf('woodland') + 30 * MIN;
    await expeditionFlow.open(page, 'woodland', 30);
    await expeditionFlow.sceneReady(page);
    const seen = new Set<string>();
    for (let ms = 0; ms < 32_000; ms += 500) {
      await expeditionFlow.holdAt(page, base + ms);
      const d = await expeditionFlow.scene(page);
      const route = renderExpeditionStage(TIMELINES.woodland, d.displayNowMs!).route!;
      expect(route).toMatchObject({ to: 'search-2', then: 'search' });
      const pose = gladiatorPose(journey, route, SPEED);
      expect(d.gladiator, `${ms} ms`).toMatchObject({ x: pose.x, y: pose.y, action: pose.action, scaleX: pose.facing === 'sw' || pose.facing === 'nw' ? -1 : 1 });
      if (pose.action !== 'search') { seen.add('walk'); continue; }
      const frame = frameIndex(search, pose.animMs!);
      expect(d.gladiator!.frames[0].replace(/^[^/]+\//, 'body/'), `${ms} ms`).toBe(search.frames[frame]);
      seen.add(`${pose.facing} ${frame < 2 ? 'crouch' : 'look'}`);
    }
    expect([...seen].sort()).toEqual(['se crouch', 'se look', 'sw crouch', 'sw look', 'walk']);
  });

  test('keeps a following camera on the search spot while the gladiator steps around it', async ({ page }) => {
    // Review fix round 1: the camera panned about a tile on every step, every few seconds for the whole search.
    const journey = journeyMap(MAPS.woodland);
    const spot = journey.points['search-2'];
    const base = startOf('woodland') + 30 * MIN;
    const poseAt = (ms: number) => gladiatorPose(journey, renderExpeditionStage(TIMELINES.woodland, base + ms).route!, SPEED);
    const off = (ms: number) => Math.hypot(poseAt(ms).x - spot.x - 0.5, poseAt(ms).y - spot.y - 0.5);
    const times = Array.from({ length: 128 }, (_, i) => i * 250);
    const onSpot = times.find(ms => !poseAt(ms).walking && off(ms) === 0)!;
    const stepping = times.find(ms => poseAt(ms).walking && off(ms) > 0.4)!;
    const away = times.find(ms => !poseAt(ms).walking && off(ms) > 0.5)!;
    expect([onSpot, stepping, away].every(ms => ms !== undefined)).toBe(true);
    await expeditionFlow.open(page, 'woodland', 30);
    await expeditionFlow.sceneReady(page);
    await expeditionFlow.holdAt(page, base + onSpot);
    await expeditionFlow.settle(page);
    const still = (await expeditionFlow.scene(page)).camera;
    const feet = worldToScreen(spot.x + 0.5, spot.y + 0.5);
    expect(Math.hypot(still.centerX - feet.x, still.centerY - (feet.y - 24))).toBeLessThan(2);
    for (const ms of [stepping, away]) {
      await expeditionFlow.holdAt(page, base + ms);
      // A camera gliding after the gladiator would cover most of the step in this time.
      await page.waitForTimeout(600);
      const d = await expeditionFlow.scene(page);
      expect(Math.hypot(d.gladiator!.x - spot.x - 0.5, d.gladiator!.y - spot.y - 0.5), `${ms} ms`).toBeGreaterThan(0.4);
      expect(d.camera.centerX, `${ms} ms`).toBeCloseTo(still.centerX, 1);
      expect(d.camera.centerY, `${ms} ms`).toBeCloseTo(still.centerY, 1);
    }
  });

  test('searches on the spot with reduced motion: crouch, look and turn, but no steps', async ({ page }) => {
    // Review fix round 1: with reduced motion the camera snapped to every step of the search cycle.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const journey = journeyMap(MAPS.woodland);
    const spot = journey.points['search-2'];
    const search = manifest.animations[manifest.actors.gladiator.animations.search.se];
    const base = startOf('woodland') + 30 * MIN;
    await expeditionFlow.open(page, 'woodland', 30);
    await expeditionFlow.sceneReady(page);
    expect((await expeditionFlow.scene(page)).reducedMotion).toBe(true);
    const seen = new Set<string>();
    for (let ms = 0; ms < 32_000; ms += 1_000) {
      await expeditionFlow.holdAt(page, base + ms);
      const d = await expeditionFlow.scene(page);
      const pose = gladiatorPose(journey, renderExpeditionStage(TIMELINES.woodland, d.displayNowMs!).route!, SPEED, { wander: false });
      expect(d.gladiator, `${ms} ms`).toMatchObject({ x: spot.x + 0.5, y: spot.y + 0.5, action: 'search', walking: false, facing: pose.facing });
      const frame = frameIndex(search, pose.animMs!);
      expect(d.gladiator!.frames[0].replace(/^[^/]+\//, 'body/'), `${ms} ms`).toBe(search.frames[frame]);
      seen.add(`${pose.facing} ${frame < 2 ? 'crouch' : 'look'}`);
    }
    expect([...seen].sort()).toEqual(['se crouch', 'se look', 'sw crouch', 'sw look']);
  });

  test('draws all three environments with their creatures', async ({ page }, testInfo) => {
    for (const [key, creature] of [['woodland', 'dire-wolf'], ['outpost', 'raider-archer'], ['mountain', 'frost-troll']] as const) {
      const n = creature === 'dire-wolf' ? 1 : 2;
      const fight = encounterStages(key)[n - 1];
      await expeditionFlow.open(page, key, (fight.startedAtMs - startOf(key)) / MIN);
      await expeditionFlow.sceneReady(page);
      await expeditionFlow.holdAt(page, fight.startedAtMs + Math.min(2_500, fight.battleLog!.durationMs - 100));
      const d = await expeditionFlow.scene(page);
      expect(d.environment).toBe(key);
      expect(d.creature!.creatureId).toBe(creature);
      expect(d.gladiator!.action).toBe('fight');
      await expeditionFlow.settle(page);
      await page.screenshot({ path: testInfo.outputPath(`expedition-${key}-encounter-${n}.png`) });
    }
  });

  // 2.0.6: each map has its own dark color around its diamond (one green served them all before).
  test('shows each map its own backdrop, from the first frame of loading, and changes it with the map', async ({ page }) => {
    const outside = async (key: 'woodland' | 'outpost') => {
      await expeditionFlow.sceneReady(page);
      expect((await expeditionFlow.scene(page)).environment).toBe(key);
      await panToCorner(page, async () => { const { camera } = await expeditionFlow.scene(page); return { x: camera.centerX, y: camera.centerY }; });
      await expectOutside(page, lit(mapBackdrop(key), (await expeditionFlow.scene(page)).displayNowMs!), key);
      await expect(page.getByRole('application').locator('..')).toHaveCSS('background-color', cssRgb(mapBackdrop(key)));
    };
    await expeditionFlow.open(page, 'woodland', 30);
    await outside('woodland');
    // The next map in the same page, its art held back: its color is there before the map is, and no light lies on it yet.
    let release = () => {};
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/assets/expeditions/outpost.*.png', async route => { await held; await route.continue(); });
    await page.evaluate(url => window.history.pushState(null, '', url), expeditionFlow.url('outpost', 30));
    await expect(page.getByRole('heading', { name: 'Ruined Outpost', exact: true })).toBeVisible();
    await expect(page.getByText('Opening the expedition…')).toBeVisible();
    await expectOutside(page, mapBackdrop('outpost'), 'outpost, loading');
    release();
    await outside('outpost');
  });

  test.describe('waiting creatures', () => {
    type Scene = Awaited<ReturnType<typeof expeditionFlow.scene>>;
    const environmentOf = (key: ExpeditionFixtureKey) => EXPEDITION_FIXTURES[key].expedition;
    const enemyFeet = (environment: string, n: number) => {
      const spot = MAPS[environment].expedition!.encounters[n - 1];
      return worldToScreen(spot.enemyX + 0.5, spot.enemyY + 0.5);
    };
    const creatureIds = (environment: string) => MAPS[environment].expedition!.encounters.map(e => e.creature);
    const shown = (d: Scene) => d.waiting.map(w => w.visible);
    const idleFrame = (creatureId: string) => new RegExp(`^${creatureId}/idle/se/[0-3]$`);
    const creaturesPng = decodePng(readFileSync(`public/assets/${manifest.atlases.creatures.image}`));
    const creatureFrames: Record<string, { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } }> = readJson('public/assets/actors/creatures.json').frames;
    const creatureArt = (id: string) => manifest.actors.creatures.find((c: { id: string }) => c.id === id);
    /** How far above its feet the creature's idle art reaches: its highest opaque pixel over the loop, read from the atlas image. */
    const reachOf = (id: string): number => Math.max(...(manifest.animations[creatureArt(id).animations.idle.se].frames as string[]).map(name => {
      const f = creatureFrames[name];
      for (let y = 0; y < f.frame.h; y += 1) for (let x = 0; x < f.frame.w; x += 1) if (creaturesPng.rgba[((f.frame.y + y) * creaturesPng.width + f.frame.x + x) * 4 + 3] > 0) return f.anchorPx.y - y;
      return 0;
    }));
    type Box = { x: number; y: number; width: number; height: number };
    /** Two name labels (x the centre, y the bottom edge) do not overlap. */
    const apart = (a: Box, b: Box) => Math.abs(a.x - b.x) >= (a.width + b.width) / 2 || a.y - a.height >= b.y || b.y - b.height >= a.y;

    test("waits each encounter's creature at its spot from the start of the trip, in every environment, for the owner and a spectator", async ({ page }) => {
      for (const key of ['woodland', 'outpost', 'mountain', 'spectator'] as const) {
        const environment = environmentOf(key);
        await expeditionFlow.open(page, key, 10);
        await expeditionFlow.sceneReady(page);
        await expeditionFlow.hold(page, key, 10);
        const d = await expeditionFlow.scene(page);
        expect(d.environment, key).toBe(environment);
        expect(d.waiting, key).toHaveLength(3);
        d.waiting.forEach((w, i) => {
          const feet = enemyFeet(environment, i + 1);
          expect(w.encounter, `${key} ${i + 1}`).toBe(i + 1);
          expect(w.creatureId, `${key} ${i + 1}`).toBe(creatureIds(environment)[i]);
          expect(w.visible, `${key} ${i + 1}`).toBe(true);
          expect([w.x, w.y], `${key} ${i + 1}`).toEqual([feet.x, feet.y]);
          // Mirrored like the fight's right-hand fighter, so it faces the gladiator coming from the left.
          expect(w.scaleX, `${key} ${i + 1}`).toBe(-1);
          // The same depth rule as the fight's creature (y + depth / 100).
          expect(w.depth, `${key} ${i + 1}`).toBeCloseTo(feet.y + 0.11, 6);
          expect(w.frame, `${key} ${i + 1}`).toMatch(idleFrame(w.creatureId));
          // Its name over its head, at the height of its own art.
          expect(w.label, `${key} ${i + 1}`).toMatchObject({ text: creatureArt(w.creatureId).name, visible: true, x: feet.x });
          expect(w.label.y, `${key} ${i + 1}`).toBeCloseTo(feet.y - reachOf(w.creatureId) - 2, 6);
          expect(w.label.width, `${key} ${i + 1}`).toBeGreaterThan(20);
        });
        // No fight is drawn before one is revealed.
        expect(d.creature, key).toBeNull();
      }
    });

    test('idles its creatures, breathing out of step, and keeps one still frame with reduced motion', async ({ page }) => {
      await expeditionFlow.open(page, 'woodland', 10);
      await expeditionFlow.sceneReady(page);
      const seen: Set<string>[] = [new Set(), new Set(), new Set()];
      for (let ms = 0; ms < 1_300; ms += 130) {
        await expeditionFlow.holdAt(page, startOf('woodland') + 10 * MIN + ms);
        (await expeditionFlow.scene(page)).waiting.forEach((w, i) => seen[i].add(w.frame));
      }
      for (const frames of seen) expect(frames.size).toBeGreaterThan(1);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await expeditionFlow.open(page, 'woodland', 10);
      await expeditionFlow.sceneReady(page);
      expect((await expeditionFlow.scene(page)).reducedMotion).toBe(true);
      for (let ms = 0; ms < 1_300; ms += 260) {
        await expeditionFlow.holdAt(page, startOf('woodland') + 10 * MIN + ms);
        for (const w of (await expeditionFlow.scene(page)).waiting) expect(w.frame, `at ${ms} ms`).toBe(`${w.creatureId}/idle/se/0`);
      }
      // A creature that stays after a defeat is as still.
      await expeditionFlow.openFailedAtMinute(page, 65);
      await expeditionFlow.sceneReady(page);
      for (let ms = 0; ms < 1_300; ms += 260) {
        await expeditionFlow.holdAt(page, startOf('outpost') + 65 * MIN + ms);
        for (const w of (await expeditionFlow.scene(page)).waiting) expect(w.frame, `outpost at ${ms} ms`).toBe(`${w.creatureId}/idle/se/0`);
      }
    });

    test('shows the Timber Wolf waiting at encounter 2 while the gladiator approaches it at minute 39', async ({ page }, testInfo) => {
      await expeditionFlow.open(page, 'woodland', 39);
      await expeditionFlow.sceneReady(page);
      await expeditionFlow.hold(page, 'woodland', 39.9);
      const d = await expeditionFlow.scene(page);
      const spot = MAPS.woodland.expedition!.encounters[1];
      expect(d.gladiator).toMatchObject({ action: 'idle', x: spot.x + 0.5, y: spot.y + 0.5 });
      expect(d.waiting[1]).toMatchObject({ creatureId: 'timber-wolf', visible: true });
      // Named like the gladiator, and clear of its name, which stands one tile to the left.
      expect(d.waiting[1].label).toMatchObject({ text: 'Timber Wolf', visible: true });
      expect(d.gladiator).toMatchObject({ labelVisible: true });
      expect(apart(d.waiting[1].label, d.gladiator!.labelBox)).toBe(true);
      expect(d.waiting[1].label.y).toBeLessThan(d.waiting[1].y - reachOf('timber-wolf'));
      // Inside the view the camera holds on the gladiator, so the player sees it. The hold moved the gladiator onto its
      // spot, and a following camera glides there over a few dozen frames, so the view is read once it has arrived.
      await expeditionFlow.settle(page);
      const { camera } = await expeditionFlow.scene(page);
      const feet = worldToScreen(spot.x + 0.5, spot.y + 0.5);
      expect(Math.hypot(camera.centerX - feet.x, camera.centerY - (feet.y - 24))).toBeLessThan(2);
      const { worldView } = camera;
      expect(d.waiting[1].x).toBeGreaterThan(worldView.x);
      expect(d.waiting[1].x).toBeLessThan(worldView.x + worldView.width);
      expect(d.waiting[1].y).toBeGreaterThan(worldView.y);
      expect(d.waiting[1].y).toBeLessThan(worldView.y + worldView.height);
      await page.screenshot({ path: testInfo.outputPath('expedition-woodland-timber-wolf-waiting.png') });
    });

    test("keeps every creature's name clear of the gladiator's name at each spot", async ({ page }) => {
      for (const key of ['woodland', 'outpost', 'mountain'] as const) {
        await expeditionFlow.open(page, key, 10);
        await expeditionFlow.sceneReady(page);
        for (const [i, fight] of encounterStages(key).entries()) {
          // The gladiator waits at its spot well before the encounter is due.
          await expeditionFlow.holdAt(page, fight.startedAtMs - 5_000);
          const d = await expeditionFlow.scene(page);
          const spot = MAPS[key].expedition!.encounters[i];
          expect(d.gladiator, `${key} ${i + 1}`).toMatchObject({ action: 'idle', x: spot.x + 0.5, y: spot.y + 0.5, labelVisible: true });
          for (const w of d.waiting.filter(v => v.visible)) expect(apart(w.label, d.gladiator!.labelBox), `${key} spot ${i + 1}, ${w.creatureId}`).toBe(true);
          expect(d.waiting[i].label.visible, `${key} ${i + 1}`).toBe(true);
        }
      }
    });

    test('opens mid-slot with the beaten creature gone and the next two waiting', async ({ page }) => {
      await expeditionFlow.open(page, 'woodland', 39);
      await expeditionFlow.sceneReady(page);
      await expeditionFlow.hold(page, 'woodland', 39);
      let d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([false, true, true]);
      expect(d.waiting.map(w => w.creatureId)).toEqual(['dire-wolf', 'timber-wolf', 'dire-wolf']);
      // Its name goes with it.
      expect(d.waiting.map(w => w.label.visible)).toEqual([false, true, true]);
      expect(d.waiting.map(w => w.label.text)).toEqual(['Dire Wolf', 'Timber Wolf', 'Dire Wolf']);
      // Encounter 1's creature is drawn nowhere: not waiting, and its fight sprite has faded out.
      expect(d.creature === null || (d.creature.alpha === 0 && !d.creature.visible)).toBe(true);
      // Going back before the fight draws it waiting again, and no stale fight sprite with it.
      await expeditionFlow.hold(page, 'woodland', 10);
      d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([true, true, true]);
      expect(d.waiting.map(w => w.label.visible)).toEqual([true, true, true]);
      expect(d.creature).toBeNull();
      expect(d.battle).toBeNull();
    });

    test('hands a creature from waiting to its fight and, after a victory, from its fade to nothing, never drawing it twice', async ({ page }) => {
      await expeditionFlow.open(page, 'woodland', 19);
      await expeditionFlow.sceneReady(page);
      const fight = encounterStages('woodland')[0];
      await expeditionFlow.holdAt(page, fight.startedAtMs - 100);
      expect(shown(await expeditionFlow.scene(page))).toEqual([true, true, true]);
      expect((await expeditionFlow.scene(page)).waiting.map(w => w.label.visible)).toEqual([true, true, true]);
      for (const ms of [fight.startedAtMs, fight.startedAtMs + 3_000, fight.endsAtMs + OUTRO_MS - 100]) {
        await expeditionFlow.holdAt(page, ms);
        const d = await expeditionFlow.scene(page);
        expect(shown(d), `at ${ms - fight.startedAtMs} ms`).toEqual([false, true, true]);
        // No name over the creature while it fights; the others keep theirs.
        expect(d.waiting.map(w => w.label.visible), `at ${ms - fight.startedAtMs} ms`).toEqual([false, true, true]);
        expect(d.creature, `at ${ms - fight.startedAtMs} ms`).toMatchObject({ creatureId: 'dire-wolf', visible: true, alpha: 1 });
      }
      // The beaten creature fades as before, and its idle sprite never reappears.
      await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS + 200);
      let d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([false, true, true]);
      expect(d.creature!.alpha).toBeGreaterThan(0.5);
      expect(d.creature!.alpha).toBeLessThan(1);
      expect(d.waiting.map(w => w.label.visible)).toEqual([false, true, true]);
      await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS + 1_600);
      d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([false, true, true]);
      expect(d.waiting.map(w => w.label.visible)).toEqual([false, true, true]);
      expect(d.creature).toMatchObject({ alpha: 0, visible: false });
    });

    test('the fight starts where the creature waited', async ({ page }) => {
      for (const key of ['woodland', 'outpost', 'mountain'] as const) {
        await expeditionFlow.open(page, key, 10);
        await expeditionFlow.sceneReady(page);
        for (const [i, fight] of encounterStages(key).entries()) {
          await expeditionFlow.holdAt(page, fight.startedAtMs - 200);
          const waiting = (await expeditionFlow.scene(page)).waiting[i];
          expect(waiting.visible, `${key} ${i + 1}`).toBe(true);
          // The first frame of the battle.
          await expeditionFlow.holdAt(page, fight.startedAtMs);
          const d = await expeditionFlow.scene(page);
          expect(d.battle!.positionMs, `${key} ${i + 1}`).toBe(0);
          expect(d.waiting[i].visible, `${key} ${i + 1}`).toBe(false);
          expect(d.waiting[i].label.visible, `${key} ${i + 1}`).toBe(false);
          expect(d.creature, `${key} ${i + 1}`).toMatchObject({ creatureId: waiting.creatureId, visible: true, alpha: 1 });
          expect([d.creature!.x, d.creature!.y], `${key} ${i + 1}`).toEqual([waiting.x, waiting.y]);
          expect(d.creature!.scaleX, `${key} ${i + 1}`).toBe(waiting.scaleX);
          expect(d.creature!.depth, `${key} ${i + 1}`).toBeCloseTo(waiting.depth, 6);
        }
      }
    });

    test('a creature that wins stays at its spot', async ({ page }) => {
      await expeditionFlow.openFailedAtMinute(page, 30);
      await expeditionFlow.sceneReady(page);
      const fight = encounterStages('outpost')[1];
      const safe = MAPS.outpost.expedition!.safePoint;
      const feet = enemyFeet('outpost', 2);
      // Through the result poses the fight sprite draws it, and its idle sprite waits out of sight.
      await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS - 100);
      let d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([false, false, true]);
      expect(d.waiting.map(w => w.label.visible)).toEqual([false, false, true]);
      expect(d.creature).toMatchObject({ creatureId: 'raider-archer', visible: true, alpha: 1 });
      // Then it idles at its spot instead of fading, while the gladiator heads for the safe point.
      await expeditionFlow.holdAt(page, fight.endsAtMs + OUTRO_MS + 200);
      d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([false, true, true]);
      expect([d.waiting[1].x, d.waiting[1].y]).toEqual([feet.x, feet.y]);
      expect(d.waiting[1].frame).toMatch(idleFrame('raider-archer'));
      // Its name comes back with it, over its head.
      expect(d.waiting[1].label).toMatchObject({ text: 'Raider Archer', visible: true, x: feet.x });
      expect(d.waiting[1].label.y).toBeCloseTo(feet.y - reachOf('raider-archer') - 2, 6);
      expect(d.creature).toMatchObject({ alpha: 0, visible: false });
      expect(d.gladiator).toMatchObject({ action: 'walk', walking: true });
      for (const minute of [45, 65, 79, 80]) {
        await expeditionFlow.hold(page, 'outpost', minute);
        d = await expeditionFlow.scene(page);
        expect(shown(d), `minute ${minute}`).toEqual([false, true, true]);
        expect([d.waiting[1].x, d.waiting[1].y], `minute ${minute}`).toEqual([feet.x, feet.y]);
        expect(d.waiting[2].creatureId, `minute ${minute}`).toBe('raider');
        expect(d.waiting.map(w => w.label.visible), `minute ${minute}`).toEqual([false, true, true]);
        expect(d.waiting[1].label.text, `minute ${minute}`).toBe('Raider Archer');
        expect(d.creature, `minute ${minute}`).toMatchObject({ alpha: 0, visible: false });
        // The encounter that never happens stays out of the log; the gladiator rests at the safe point.
        await expect(page.getByText('Encounter 3')).toHaveCount(0);
        if (minute < 80) expect(d.gladiator, `minute ${minute}`).toMatchObject({ x: safe.x + 0.5, y: safe.y + 0.5, visible: true });
      }
      await expeditionFlow.hold(page, 'outpost', 65);
      expect((await expeditionFlow.scene(page)).gladiator!.action).toMatch(/^(sit|sleep)$/);
      await expeditionFlow.settle(page);
    });

    test('shows a spectator the same creatures, with the one that won staying', async ({ page }) => {
      await expeditionFlow.open(page, 'spectator', 10);
      await expeditionFlow.sceneReady(page);
      expect((await expeditionFlow.state(page)).owner).toBe(false);
      await expeditionFlow.hold(page, 'spectator', 10);
      let d = await expeditionFlow.scene(page);
      expect(d.waiting.map(w => w.creatureId)).toEqual(['raider', 'raider-archer', 'raider']);
      expect(d.waiting.map(w => w.label.text)).toEqual(['Outpost Raider', 'Raider Archer', 'Outpost Raider']);
      expect(shown(d)).toEqual([true, true, true]);
      expect(d.waiting.map(w => w.label.visible)).toEqual([true, true, true]);
      // Defeated in encounter 1: its creature stays, the other two keep waiting.
      await expeditionFlow.hold(page, 'spectator', 45);
      d = await expeditionFlow.scene(page);
      expect(shown(d)).toEqual([true, true, true]);
      expect(d.waiting.map(w => w.label.visible)).toEqual([true, true, true]);
      expect(d.creature).toMatchObject({ alpha: 0, visible: false });
    });
  });
});

test.describe('exported expedition route', () => {
  test.skip(!production, 'Runs against the static production export.');

  test('refuses the fixture preview and its minute clock, and reads nothing it could show', async ({ page }, testInfo) => {
    const requests: string[] = [];
    page.on('request', request => requests.push(`${request.method()} ${request.url()}`));
    for (const key of ['woodland', 'spectator'] as const) {
      await page.goto(`${expeditionFlow.url(key, 39)}`);
      await expect(page.getByText('Fixture preview is unavailable in this build.')).toBeVisible();
      await expect(page.getByRole('heading', { name: 'This expedition is not available' })).toBeVisible();
      await expect(page.getByText(/Fixture mode/)).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Camp', exact: true })).toHaveAttribute('href', '/game/');
      expect(await page.locator('canvas').count()).toBe(0);
      expect(await page.evaluate(() => window.__cloudiatorExpedition === undefined && window.__cloudiatorExpeditionScene === undefined)).toBe(true);
      const text = await page.locator('main').innerText();
      expect(text).not.toMatch(/Woodland Path|Ruined Outpost|Encounter \d|Aster|Varro|Depart for/);
    }
    await page.screenshot({ path: testInfo.outputPath('expedition-production-fixture-refused.png'), fullPage: true });
    // The fixture camp page lists no sample expeditions in an export.
    await page.goto('/game/?mode=fixture');
    await expect(page.getByText('Fixture preview is unavailable in this build.')).toBeVisible();
    await openMenu(page, 'Results');
    await expect(page.getByRole('navigation', { name: 'Sample expeditions' })).toHaveCount(0);
    // Only same-origin static reads (the exported router also prefetches linked pages with HEAD, and the camp's art loads
    // through in-page blob URLs of this origin); no data source at all.
    const origin = new URL(page.url()).origin;
    const local = (url: string) => url.startsWith(origin) || url.startsWith(`blob:${origin}/`);
    expect(requests.filter(r => !/^(GET|HEAD) /.test(r) || !local(r.slice(r.indexOf(' ') + 1)) || /functions\/v1|rest\/v1|auth\/v1|54321/.test(r))).toEqual([]);
  });
});

// 2.0.7 (plan Task 11): the pet that came along (its `trip_pets` row; the fixture's Woodland trip: Aster's camp dog in its honey coat)
// walks a step behind the gladiator on the trail, waits at the side of a fight and hops three times after a win. Where it is comes
// from the timeline alone, so every viewer sees it at the same place at the same moment: the cases compute it with the same pure
// trail and wait (after a frozen clock) until the scene draws it there.
test.describe('2.0.7 › the pet that came along on the trail', () => {
  test.skip(production, 'Uses the fixture timelines and routed reads, development only.');

  const ASTER_ID = '0d5f8471-d919-428f-9ab7-058c95821757';
  const pets = async (page: Page) => (await expeditionFlow.scene(page)).pets;
  const petsAtlas = (url: string) => /\/assets\/actors\/(pets|owl)\.[0-9a-f]+\.png/.test(url);
  /** Where the pure trail puts the pet of `timeline` at `ms` (the scene's own inputs: its map, the gladiator's speed, wander on). */
  function expectedPet(timeline: RevealedTimeline, map: MapData, ms: number, { wander = true, reduced = false } = {}) {
    const journey = journeyMap(map), ground = petGround(journey);
    const poseAt = (t: number): GladiatorPose => {
      const route = expeditionRouteAt(timeline, t);
      const start = journey.points.start;
      return route ? gladiatorPose(journey, route, SPEED, { wander }) : { x: start.x + 0.5, y: start.y + 0.5, action: 'idle', facing: 'se', walking: false };
    };
    const battle = renderExpeditionStage(timeline, ms).battle;
    const spot = battle ? journey.encounters[battle.encounter - 1] : null;
    const side = spot ? fightSide(spot.gladiator, spot.enemy, ground) : null;
    const fight: TrailFight | null = battle && side ? { side, wonAtMs: battle.log.winnerId === battle.log.participants[0].id ? ms - battle.elapsedMs + battle.log.durationMs : null } : null;
    return { ...trailPet(poseAt, ms, { lagMs: PET_LAG_MS, fight, walkable: ground, reduced, tilesPerSecond: SPEED }), side, journey, ground };
  }
  /** Waits until the scene draws its one pet where the trail puts it at the frozen time (a moving actor's first frame may be stale). */
  async function petAt(page: Page, want: { x: number; y: number; hop: number; action: string }) {
    await expect.poll(async () => {
      const [pet] = await pets(page);
      return pet ? [pet.tileX, pet.tileY, pet.hop, pet.action].map(v => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)) : null;
    }, { timeout: 10_000 }).toEqual([want.x, want.y, want.hop, want.action].map(v => (typeof v === 'number' ? Math.round(v * 1e4) / 1e4 : v)));
    return (await pets(page))[0];
  }

  test('live: the camp dog walks a step behind Aster, waits at the side of a fight and hops three times after the win', async ({ page }, info) => {
    const phone = info.project.name === 'mobile';
    if (phone) await page.setViewportSize({ width: 360, height: 740 });
    const timeline = TIMELINES.woodland, map = MAPS.woodland;
    await expeditionFlow.openAtMinute(page, 8);
    await expeditionFlow.sceneReady(page);

    // On the trail: one pet, Aster's camp dog in its trip's honey coat from the `pets` atlas, a step behind on walkable ground.
    const walking = startOf('woodland') + 8 * MIN + 20_000;
    await expeditionFlow.holdAt(page, walking);
    const trail = expectedPet(timeline, map, walking);
    const pet = await petAt(page, trail);
    expect(await pets(page)).toHaveLength(1);
    expect(pet).toMatchObject({ pet: 'camp-dog', coat: 'honey', atlas: 'pets', visible: true, alpha: 1 });
    expect(pet.frame).toContain('honey');
    expect(trail.ground(Math.floor(pet.tileX), Math.floor(pet.tileY))).toBe(true);
    const hero = (await expeditionFlow.scene(page)).gladiator!;
    expect(Math.hypot(pet.tileX - hero.x, pet.tileY - hero.y)).toBeLessThanOrEqual(1.6);
    await expeditionFlow.settle(page);
    await captureTaskShot(page, phone ? 'task11-live-trail-360.png' : 'task11-live-trail-desktop.png');

    // Its own button names whose it is; a hover (a tap on a phone) opens the camp's bubble, with Pet and no Report on your own pet.
    const button = page.getByRole('button', { name: "Aster's camp dog", exact: true });
    await expect(button).toBeAttached();
    const control = (await expeditionFlow.scene(page)).petLife!.controls[0];
    const canvas = (await page.locator('canvas').boundingBox())!;
    if (phone) await page.touchscreen.tap(canvas.x + control.x, canvas.y + control.y);
    else await page.mouse.move(canvas.x + control.x, canvas.y + control.y);
    const bubble = page.getByTestId('pet-bubble');
    await expect(bubble).toHaveAttribute('data-pet', ASTER_ID);
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Aster's camp dog");
    await expect(page.getByTestId('pet-bubble-pet')).toBeVisible();
    await expect(page.getByTestId('pet-report')).toHaveCount(0);
    await page.getByTestId('pet-bubble-pet').click();
    await expect(page.getByTestId('pet-bubble-reaction')).toBeVisible();
    await captureTaskShot(page, phone ? 'task11-live-bubble-360.png' : 'task11-live-bubble-desktop.png');
    if (!phone) await page.mouse.move(2, 2);
    await page.keyboard.press('Escape');

    // In the first fight (7.8 s) it goes two tiles to Aster's side, clear of both fighters' spots, and waits there.
    const fight = encounterStages('woodland')[0];
    const during = fight.startedAtMs + 6_000;
    await expeditionFlow.holdAt(page, during);
    const side = expectedPet(timeline, map, during);
    expect(side.side).not.toBeNull();
    const waiting = await petAt(page, side);
    expect([waiting.tileX, waiting.tileY]).toEqual([side.side!.x, side.side!.y]);
    const spot = side.journey.encounters[0];
    for (const fighter of [spot.gladiator, spot.enemy]) {
      expect(Math.max(Math.abs(Math.floor(waiting.tileX) - fighter.x), Math.abs(Math.floor(waiting.tileY) - fighter.y))).toBeGreaterThanOrEqual(2);
    }
    await expeditionFlow.settle(page);
    await captureTaskShot(page, phone ? 'task11-live-fight-360.png' : 'task11-live-fight-desktop.png');

    // The win: three hops, then still.
    const won = fight.startedAtMs + fight.battleLog!.durationMs;
    const hop = await petAt(page, await (async () => { await expeditionFlow.holdAt(page, won + PET_HOP_MS / 2); return expectedPet(timeline, map, won + PET_HOP_MS / 2); })());
    expect(hop.hop).toBeGreaterThan(3);
    await expeditionFlow.holdAt(page, won + PET_HOPS * PET_HOP_MS + 200);
    const still = await petAt(page, expectedPet(timeline, map, won + PET_HOPS * PET_HOP_MS + 200));
    expect(still.hop).toBe(0);
  });

  test('with reduced motion the pet holds still beside Aster and at the side of a fight: no walk, no hop, its first frame', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const timeline = TIMELINES.woodland, map = MAPS.woodland;
    await expeditionFlow.openAtMinute(page, 8);
    await expeditionFlow.sceneReady(page);
    const fight = encounterStages('woodland')[0];
    for (const ms of [startOf('woodland') + 8 * MIN + 20_000, fight.startedAtMs + 1_000, fight.startedAtMs + fight.battleLog!.durationMs + PET_HOP_MS / 2]) {
      await expeditionFlow.holdAt(page, ms);
      const pet = await petAt(page, expectedPet(timeline, map, ms, { wander: false, reduced: true }));
      expect(pet.action).not.toBe('walk');
      expect(pet.hop).toBe(0);
      expect(pet.frame).toMatch(/\/0$/);
    }
  });

  test('a trip without a row, and a row that stayed in camp, draw no pet and never load a pet atlas', async ({ page, context }) => {
    const atlases: string[] = [];
    page.on('request', request => { if (petsAtlas(request.url())) atlases.push(request.url()); });
    // The fixture's failed Outpost run and Varro's spectated one have no row.
    for (const key of ['outpost', 'spectator'] as const) {
      await expeditionFlow.open(page, key, 30);
      await expeditionFlow.sceneReady(page);
      await page.waitForTimeout(800);
      expect(await pets(page)).toEqual([]);
      await expect(page.locator('[data-testid="pet-control"]')).toHaveCount(0);
    }
    // A live trip whose row says the pet stayed in camp.
    const now = Date.now(), source = TIMELINES.woodland, delta = now - 9 * MIN - source.stages[0].startedAtMs;
    const timeline: RevealedTimeline = { activityId: source.activityId, serverNowMs: now, visibleThroughMs: now,
      stages: source.stages.map(s => ({ ...s, revealedAtMs: s.revealedAtMs + delta, startedAtMs: s.startedAtMs + delta, endsAtMs: s.endsAtMs + delta })) };
    const live = await routeLiveReads(context, { world: { ...emptyWorld(now), revision: 'stays-1' }, timelines: { [timeline.activityId]: timeline },
      tripPets: { [timeline.activityId]: { gladiatorId: ASTER_ID, pet: 'owl', coat: null, along: false } } });
    await page.goto(`/expedition/?activity=${timeline.activityId}`);
    await expeditionFlow.sceneReady(page);
    await expect.poll(() => live.count('trip_pets'), { timeout: 5_000 }).toBe(1);
    await page.waitForTimeout(800);
    expect(await pets(page)).toEqual([]);
    expect(atlases).toEqual([]);
  });

  test('the pet is drawn once, as its trip started, whatever its owner changes meanwhile, and a failed read draws none', async ({ page, context }, info) => {
    if (info.project.name === 'mobile') await page.setViewportSize({ width: 360, height: 740 });
    const now = Date.now();
    const source = TIMELINES.woodland;
    const delta = now - 9 * MIN - source.stages[0].startedAtMs;
    const timeline: RevealedTimeline = { activityId: source.activityId, serverNowMs: now, visibleThroughMs: now,
      stages: source.stages.map(s => ({ ...s, revealedAtMs: s.revealedAtMs + delta, startedAtMs: s.startedAtMs + delta, endsAtMs: s.endsAtMs + delta })) };
    const LIVIA = '3f1e8c52-7d4b-4a96-b0c1-5e2d9a7f4c38';
    const actor = (looks: PublicActor['looks']): PublicActor => ({
      gladiatorId: LIVIA, name: 'Livia', classId: 'duelist', equipmentSilhouettes: [], appearance: null, looks,
      league: 'bronze', level: 1, phase: 'morning', location: 'expedition:woodland', activityId: timeline.activityId, activityStatus: 'active',
      startsAtMs: timeline.stages[0].startedAtMs, endsAtMs: timeline.stages[0].startedAtMs + 80 * MIN, visibleStage: null, resting: false,
    });
    // The trip started with the camp dog in its lagoon coat, coming along; the world already shows another pet, coat and choice.
    const world = { ...emptyWorld(now), revision: 'pet-1', actors: [actor({ banner: null, pet: 'owl', petCoat: 'night', petInCamp: true })] };
    const live = await routeLiveReads(context, { world, timelines: { [timeline.activityId]: timeline },
      tripPets: { [timeline.activityId]: { gladiatorId: LIVIA, pet: 'camp-dog', coat: 'lagoon', along: true } } });
    await page.goto(`/expedition/?activity=${timeline.activityId}`);
    await page.waitForFunction(() => !!window.__cloudiatorExpedition?.state(), null, { timeout: 45_000 });
    await expeditionFlow.sceneReady(page);
    const drawnOnce = async () => {
      await expect.poll(async () => (await pets(page)).map(pet => `${pet.pet}|${pet.coat}|${pet.atlas}|${pet.frame.split('/')[0]}`), { timeout: 10_000 })
        .toEqual(['camp-dog|lagoon|pets|coat-camp-dog-lagoon']);
    };
    await drawnOnce();
    // A visitor reads and pets it, and never reports.
    const control = (await expeditionFlow.scene(page)).petLife!.controls[0];
    const canvas = (await page.locator('canvas').boundingBox())!;
    await page.mouse.click(canvas.x + control.x, canvas.y + control.y);
    await expect(page.getByTestId('pet-bubble-owner')).toHaveText("Livia's camp dog");
    await expect(page.getByTestId('pet-report')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Midway the owner stays the pet in camp, then the refund takes the dog and its coat away: the trip still draws its own, once.
    for (const [revision, looks] of [['pet-2', { banner: null, pet: 'camp-dog', petCoat: null, petInCamp: true }], ['pet-3', { banner: null, pet: null }]] as const) {
      live.setWorld({ ...world, revision, actors: [actor(looks)] });
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await expect.poll(() => live.count('world_revision'), { timeout: 5_000 }).toBeGreaterThan(1);
      await page.waitForTimeout(600);
      await drawnOnce();
    }
    // The row is read once: a trip's pet never changes.
    expect(live.count('trip_pets')).toBe(1);
    await page.screenshot({ path: info.outputPath('task11-trip-keeps-its-pet.png') });

    // The whole trip's replay draws the same pet, in its leaving chapter too.
    await page.goto(`/expedition/?activity=${timeline.activityId}&play=trip`);
    await page.waitForFunction(() => !!window.__cloudiatorExpeditionScene?.camp()?.ready, null, { timeout: 45_000 });
    await expect.poll(async () => (await page.evaluate(() => window.__cloudiatorExpeditionScene!.camp()!.pets)).map(pet => `${pet.pet}|${pet.coat}`), { timeout: 10_000 })
      .toEqual(['camp-dog|lagoon']);

    // A row naming a coat this client does not know reads as no coat: the dog in its own colors, never a broken sprite.
    live.setTripPets({ [timeline.activityId]: { gladiatorId: LIVIA, pet: 'camp-dog', coat: 'gilded', along: true } });
    await page.goto(`/expedition/?activity=${timeline.activityId}`);
    await expeditionFlow.sceneReady(page);
    await expect.poll(async () => (await pets(page)).map(pet => `${pet.pet}|${pet.coat}|${pet.frame.split('/')[0]}`), { timeout: 10_000 })
      .toEqual(['camp-dog|null|pet-camp-dog']);

    // A failed read draws no pet and says no error; the trip view works on.
    await context.route(`${SUPABASE_URL}/rest/v1/trip_pets*`, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"message":"down"}' }));
    await page.goto(`/expedition/?activity=${timeline.activityId}`);
    await expeditionFlow.sceneReady(page);
    await page.waitForTimeout(800);
    expect(await pets(page)).toEqual([]);
    await expect(page.locator('main')).not.toContainText(/error|could not|failed/i);
    await expect(phase(page)).toBeVisible();
  });
});
