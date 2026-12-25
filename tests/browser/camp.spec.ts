import { mkdirSync, readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { drawSlices, hidesActor } from '../../src/game/depth';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { worldToScreen } from '../../src/game/iso';
import { idlePlace, locationKind, tintFor } from '../../src/game/actors';
import { CLOTH_COLOURS, HAIR_COLOURS, SKIN_TONES } from '../../supabase/functions/_shared/domain/appearance';
import { NPC_ROUTINES, npcPostTiles, planNpcPosition } from '../../src/game/npcs';
import { SLOT_MS } from '../../src/game/lighting';
import { STROLL_TILES_PER_SECOND, strollRoutine } from '../../src/game/stroll';
import type { AssetManifest, MapData } from '../../src/game/assets';
import type { PublicActor } from '../../supabase/functions/_shared/contracts/reads';
import { createDemoWorld } from '../../src/game/demo-world';
import { blockedCrowdTiles, crowdTiles, hiddenTiles } from '../../src/game/crowd';
import { campOccluders } from '../fixtures/camp-occluders';
import { REPLAY_FIXTURES } from '../fixtures/replay-ids';
import { SLEEP_NAME_LIFT, ZZZ_FADE_MS } from '../../src/game/sleep-zzz';
import { WATER_BG } from '../../src/game/map-layer';
import { CRATER_FROM_MS } from '../../src/game/crater-gate';
import { closeMenu, expectOwnerShown, menuDialog, openMenu, revealRail, touchLayout } from './shell-helpers';
import { supporterFlow } from './supporter-helpers';
import { watchSyncPoll } from './sync-poll';

const production = process.env.PLAYWRIGHT_STATIC === 'true';

test.describe('public cosmetic companions in the camp', () => {
  test.skip(production, 'Requires routed public Looks and the development camp probe.');
  test('draws only an equipped dog, on a free tile, sits at rest and removes it while away', async ({ page, context }) => {
    const flow = await supporterFlow(context, { owned: ['camp-dog'] }); flow.owner.looks!.pet = 'camp-dog'; flow.publish();
    await page.clock.install(); const sync = await watchSyncPoll(page); await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/game/'); await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true);
    await expect.poll(async () => (await campState(page)).pets.length).toBe(1);
    let state = await campState(page), dog = state.pets[0], actor = state.actors.find(actor => actor.id === flow.owner.gladiatorId)!;
    // An idle owner may sit by the campfire (2.0.6): the dog sits with it.
    expect(dog.ownerId).toBe(flow.owner.gladiatorId); expect(dog.frame).toMatch(actor.action === 'sit' ? /^pet-camp-dog\/sit\// : /^pet-camp-dog\/idle\//);
    expect([Math.floor(dog.x), Math.floor(dog.y)]).not.toEqual([Math.floor(actor.x), Math.floor(actor.y)]);
    const map = readJson('public/assets/camp/map.json'); expect(map.walkable[Math.floor(dog.y)][Math.floor(dog.x)]).toBe('1');
    for (const other of state.actors) expect([Math.floor(dog.x), Math.floor(dog.y)]).not.toEqual([Math.floor(other.x), Math.floor(other.y)]);
    flow.world.actors[0].location = 'rest'; flow.publish(); await sync.nextSyncPoll();
    await expect.poll(async () => (await campState(page)).pets[0]?.action).toBe('sit');
    state = await campState(page); dog = state.pets[0]; expect(dog.frame).toMatch(/^pet-camp-dog\/sit\//);
    flow.world.actors[0].location = 'expedition:woodland'; flow.publish(); await sync.nextSyncPoll();
    await expect.poll(async () => (await campState(page)).pets.length).toBe(0);
  });
  test('draws no pet for a public actor without equipped Looks', async ({ page, context }) => {
    await supporterFlow(context, { owned: ['camp-dog'] }); await page.goto('/game/');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true); expect((await campState(page)).pets).toEqual([]);
  });
});
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
type Zone = { id: string; bounds: { x: number; y: number; w: number; h: number }; stations: { x: number; y: number; kind: string }[] };
type Prop = { id: string; frame: string; x: number; y: number; w: number; d: number; sortY: number; layer: 'floor' | 'object' | 'foreground'; occludes: boolean; slices?: { left: number; width: number; depthOffset: number }[]; cover?: string };
const campMap: { zones: Zone[]; props: Prop[]; groundDecals: { frame: string; x: number; y: number }[] } = readJson('public/assets/camp/map.json');
/**
 * On a bed: the gladiator's tile is a bed's head tile, a sleep station of the map. The Meadow camp (2.0.4) reads them from the
 * map; before, they were the twelve head tiles x 14, 16 or 18 by y 35, 36, 39 or 40.
 */
const BED_HEADS = new Set(campMap.zones.flatMap(z => z.stations).filter(s => s.kind === 'sleep').map(s => `${s.x},${s.y}`));
const onBed = (a: { x: number; y: number }) => BED_HEADS.has(`${Math.floor(a.x)},${Math.floor(a.y)}`);
const propFrames: Record<string, { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } }> = readJson('public/assets/camp/props.json').frames;
const manifest = readJson('public/assets/manifest.json');
/** The camp props atlas image the manifest names (by its content: final review F1). */
const propsImage: { width: number; rgba: Uint8Array } = decodePng(readFileSync(`public/assets/${manifest.atlases['camp-props'].image}`));
/**
 * Where each kind of public location belongs (spec §3.3), written independently of the scene code. Idle gladiators spread over
 * the campfire, the dummies and the stalls (2.0.6), and some stroll between them.
 */
const EXPECTED_ZONES: Record<string, string[]> = { training: ['training'], rest: ['rest'], arena: ['arena'], tournament: ['arena'], orientation: ['expedition-gate'], idle: ['rest', 'training', 'merchants'] };

async function openCamp(page: Page) {
  await page.goto('/game/?mode=fixture');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
}
const campState = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
/**
 * One zoom step in: the Zoom in button at the bottom of the menu rail (Task 13.5). The touch layout has no zoom buttons
 * (it pinches), so there the camp's own + key takes the step.
 */
async function zoomInStep(page: Page) {
  if (await touchLayout(page)) {
    await page.getByRole('application').focus();
    await page.keyboard.press('+');
    return;
  }
  await revealRail(page);
  await page.getByRole('button', { name: 'Zoom in' }).click();
}
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

test.describe('living isometric camp', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');

  test('places every gladiator inside the zone its public location names, off the NPC posts', async ({ page }, testInfo) => {
    await openCamp(page);
    const state = await campState(page);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors.length)).toBeLessThanOrEqual(50);
    // 50 public rows: 6 away, and 44 in the camp, of whom Otho rests at home and is not drawn (Task 23.9).
    // 14 NPCs since patch 1.5.1: today's six, four more guards and four camp NPCs.
    expect({ players: state.players, ambientNpcs: state.ambientNpcs, away: state.away }).toEqual({ players: 43, ambientNpcs: 14, away: 6 });
    const posts = npcPostTiles();
    const players = state.actors.filter(a => a.kind === 'player');
    expect(new Set(players.map(a => a.location)).size).toBeGreaterThanOrEqual(4);
    for (const a of players) {
      expect(EXPECTED_ZONES[locationKind(a.location!)], `${a.name} (${a.location})`).toContain(a.zone);
      const zone = campMap.zones.find(z => z.id === a.zone)!;
      // A stroller belongs to the place of its first stop, wherever on its walk it is.
      const { x: tx, y: ty } = a.stroll?.[0] ?? { x: Math.floor(a.x), y: Math.floor(a.y) };
      const b = zone.bounds;
      expect(tx >= b.x && ty >= b.y && tx < b.x + b.w && ty < b.y + b.h, `${a.name} at ${tx},${ty} outside ${zone.id}`).toBe(true);
      expect(posts.has(`${tx},${ty}`), `${a.name} stands on an NPC post`).toBe(false);
    }
    await page.waitForTimeout(400);
    await page.screenshot({ path: testInfo.outputPath('camp-overview.png') });
  });

  test('opens on the owner and finds or follows them from the Gladiators menu', { tag: '@render' }, async ({ page }) => {
    await openCamp(page);
    const ownerId = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors[0].gladiatorId);
    const near = async () => {
      const s = await campState(page);
      const owner = s.actors.find(a => a.id === ownerId)!;
      const feet = worldToScreen(owner.x, owner.y);
      return Math.hypot(s.camera.centerX - feet.x, s.camera.centerY - (feet.y - 24));
    };
    expect(await near()).toBeLessThan(40);
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.5, { steps: 5 });
    await page.mouse.up();
    expect(await near()).toBeGreaterThan(100);
    // Find and Follow live in the Gladiators menu (Task 13.5), which hands the view back to the camp after each.
    await (await openMenu(page, 'Gladiators')).getByRole('button', { name: 'Find my gladiator' }).click();
    expect(await near()).toBeLessThan(40);
    expect((await campState(page)).selected).toBe(ownerId);
    const follow = page.getByRole('button', { name: 'Follow my gladiator' });
    await openMenu(page, 'Gladiators');
    await follow.click();
    await openMenu(page, 'Gladiators');
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    expect((await campState(page)).following).toBe(ownerId);
    await closeMenu(page);
    // Dragging the map ends the follow and the toggle says so.
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.3, { steps: 5 });
    await page.mouse.up();
    await openMenu(page, 'Gladiators');
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    expect((await campState(page)).following).toBeNull();
    // A click with a few pixels of jitter is not a drag and keeps the follow.
    await follow.click();
    await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.6);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.5 + 3, box.y + box.height * 0.6 + 2, { steps: 3 });
    await page.mouse.up();
    await openMenu(page, 'Gladiators');
    await expect(follow).toHaveAttribute('aria-pressed', 'true');
    expect((await campState(page)).following).toBe(ownerId);
  });

  test('selects the gladiator whose body is under the pointer, not a neighbour', { tag: '@render' }, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    const ownerId = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors[0].gladiatorId);
    const box = (await page.locator('canvas').boundingBox())!;
    // screenOf is the body centre, 20 art px above the feet; at zoom 2 the head is about 50 px above it. Points
    // above the feet keep clear of a neighbour standing in front, whose body may cover the owner's feet.
    for (const dy of [-36, -16, 0, 10]) {
      await page.evaluate(() => window.__cloudiatorCamp!.emit('find-character', { gladiatorId: 'npc:smith' }));
      expect((await campState(page)).selected).toBe('npc:smith');
      const owner = (await campState(page)).actors.find(a => a.id === ownerId)!;
      await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: owner.x, y: owner.y });
      await nextFrames(page);
      const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), ownerId))!;
      await page.mouse.click(box.x + at.x, box.y + at.y + dy);
      expect((await campState(page)).selected, `${dy} px from the body centre`).toBe(ownerId);
      const profile = page.getByRole('dialog', { name: 'Profile: Aster', exact: true });
      await expect(profile).toBeVisible();
      await profile.getByRole('button', { name: 'Close profile', exact: true }).click();
      await expect(profile).toHaveCount(0);
    }
  });

  test('disables Find and Follow while the owner is away, and never shows a follow that did not happen', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // departures leave at once
    await openCamp(page);
    await openMenu(page, 'Gladiators');
    const find = page.getByRole('button', { name: 'Find my gladiator' });
    const follow = page.getByRole('button', { name: 'Follow my gladiator' });
    await expect(find).toBeEnabled();
    const ownerId = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors[0].gladiatorId);
    await page.evaluate(id => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: 'expedition:woodland' as const } : a)) });
    }, ownerId);
    expect((await campState(page)).actors.some(a => a.id === ownerId)).toBe(false);
    await expect(find).toBeDisabled();
    await expect(follow).toBeDisabled();
    // The scene refuses a follow it cannot apply, and the toggle reflects what the scene did,
    // even once the owner comes back.
    await page.evaluate(id => window.__cloudiatorCamp!.emit('follow-character', { gladiatorId: id }), ownerId);
    expect((await campState(page)).following).toBeNull();
    await page.evaluate(id => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: 'training' as const } : a)) });
    }, ownerId);
    await expect(follow).toBeEnabled();
    await expect(follow).toHaveAttribute('aria-pressed', 'false');
    expect((await campState(page)).following).toBeNull();
  });

  test('draws a full 50-gladiator camp, each on its own tile', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // arrivals take their places at once
    await openCamp(page);
    const serverNowMs = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    const full = createDemoWorld(serverNowMs, 50, 0);
    await page.evaluate(world => window.__cloudiatorCamp!.setWorld(world), full);
    const state = await campState(page);
    expect(state.players).toBe(50);
    expect(state.away).toBe(0);
    const players = state.actors.filter(a => a.kind === 'player');
    expect(players.every(a => !a.walking)).toBe(true);
    expect(new Set(players.map(a => `${Math.floor(a.x)},${Math.floor(a.y)}`)).size).toBe(50);
  });

  // Patch 2.0.3 camp crowd fix (Avi, 2026-12-04: "drawn on top of the stall roof"; 2026-12-05: "the npcs are crowding around the arena").
  test('keeps a crowd off the tiles behind the stalls and the Arena wall, and nobody on top of another', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // arrivals take their places at once
    await openCamp(page);
    const hidden = blockedCrowdTiles(readJson('public/assets/camp/map.json') as MapData, campOccluders());
    expect(hidden.size).toBeGreaterThan(20);
    const { blocked } = await campState(page);
    for (const tile of hidden) expect(blocked, `${tile} is behind a roof, wall or tree`).toContain(tile);
    const serverNowMs = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    // The Meadow camp (2.0.4): the halls stand in rows 4 to 6 with open ground beside them, where a gladiator may stand in
    // clear view; one in those rows never has a hall in front of it (as tests/domain/camp-crowd.test.ts).
    const halls = campMap.props.filter(prop => /^hall-/.test(prop.frame));
    const inHall = (x: number, y: number) => halls.some(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.d);
    for (const [count, location] of [[30, 'camp'], [50, 'arena']] as const) {
      const world = createDemoWorld(serverNowMs, 50, 0);
      world.actors.forEach((a, i) => { a.location = i < count ? location : 'training'; });
      await page.evaluate(w => window.__cloudiatorCamp!.setWorld(w), world);
      const players = (await campState(page)).actors.filter(a => a.kind === 'player');
      expect(players, location).toHaveLength(50);
      const tiles = players.map(a => ({ x: Math.floor(a.x), y: Math.floor(a.y), zone: a.zone }));
      for (const t of tiles) {
        expect(hidden.has(`${t.x},${t.y}`), `${location}: ${t.x},${t.y}`).toBe(false);
        if (t.zone === 'merchants') expect(t.y >= 7 || ![[1, 0], [0, 1], [1, 1]].some(([dx, dy]) => inHall(t.x + dx, t.y + dy)), `${t.x},${t.y} stands in front of or beside the halls`).toBe(true);
      }
      const overlapping = tiles.flatMap((a, i) => tiles.slice(i + 1).filter(b => Math.abs(b.x - a.x) === 1 && b.x - a.x === b.y - a.y).map(b => `${a.x},${a.y}/${b.x},${b.y}`));
      expect(overlapping, location).toEqual([]);
    }
  });

  // Final review I2 (the Meadow camp, 2.0.4): the gate arch is drawn over everyone, and its two columns hide a whole body.
  test('keeps newcomers out from behind the gate arch, and a tap on each one by the arch selects them', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' }); // arrivals take their places at once
    await openCamp(page);
    const map = readJson('public/assets/camp/map.json') as MapData;
    const [arch, ...others] = campOccluders().filter(o => o.layer === 'foreground');
    expect([arch.id, ...others.map(o => o.id)]).toEqual(['gate-arch-meadow@42,21']);
    const stations = new Set(map.zones.flatMap(z => z.stations.map(s => `${s.x},${s.y}`)));
    const behindArch = [...hiddenTiles(crowdTiles(map), [arch])].filter(t => !stations.has(t));
    for (const t of ['40,18', '41,19', '40,22', '41,23']) expect(behindArch, `${t} behind a column`).toContain(t);
    const { blocked } = await campState(page);
    expect(behindArch.filter(t => !blocked.includes(t)), 'tiles behind the arch the camp leaves open').toEqual([]);
    // The clock stands still, so each newcomer stays where it was placed while the taps run.
    const serverNowMs = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), serverNowMs);
    const { image, alphaAt } = arch;
    /** A point of the actor's click box (13 px each side of the feet, 46 px up) where the arch draws an opaque pixel. */
    const underArch = (feet: { x: number; y: number }) => {
      for (let dy = -46; dy <= 0; dy += 2) for (let dx = -13; dx <= 13; dx += 2) {
        const x = Math.floor(feet.x + dx - image.left), y = Math.floor(feet.y + dy - image.top);
        if (x >= 0 && y >= 0 && x < image.width && y < image.height && alphaAt(x, y) > 0) return true;
      }
      return false;
    };
    let tapped = 0;
    for (const n of [10, 20, 30]) {
      const world = createDemoWorld(serverNowMs, 50, 0);
      world.actors.forEach((a, i) => { a.location = i < n ? 'orientation' : 'training'; });
      await page.evaluate(w => window.__cloudiatorCamp!.setWorld(w), world);
      await nextFrames(page);
      const newcomers = (await campState(page)).actors.filter(a => a.kind === 'player' && a.zone === 'expedition-gate');
      expect(newcomers, `${n} newcomers`).toHaveLength(n);
      for (const a of newcomers) expect(behindArch, `${n}: ${a.name}`).not.toContain(`${Math.floor(a.x)},${Math.floor(a.y)}`);
      // Each newcomer the arch's pixels cross answers a tap on its body (20 art px over the feet, the point `screenOf` reports).
      for (const a of newcomers) {
        const feet = worldToScreen(a.x, a.y);
        if (!underArch(feet)) continue;
        await tapWorld(page, feet.x, feet.y - 20);
        expect((await campState(page)).selected, `${n}: ${a.name} at ${a.x},${a.y}`).toBe(a.id);
        await page.keyboard.press('Escape');
        tapped += 1;
      }
    }
    expect(tapped, 'newcomers stand beside the arch, crossed by its pixels').toBeGreaterThan(0);
  });

  test('keeps the camera inside the map after panning far beyond its edges', { tag: '@render' }, async ({ page }) => {
    await openCamp(page);
    const box = (await page.locator('canvas').boundingBox())!;
    for (const [fx, fy, tx, ty] of [[0.9, 0.9, 0.05, 0.05], [0.9, 0.9, 0.05, 0.05], [0.1, 0.1, 0.95, 0.95], [0.1, 0.1, 0.95, 0.95], [0.1, 0.1, 0.95, 0.95]]) {
      await page.mouse.move(box.x + box.width * fx, box.y + box.height * fy);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * tx, box.y + box.height * ty, { steps: 6 });
      await page.mouse.up();
      const { camera } = await campState(page);
      const { worldView: v, bounds: b } = camera;
      expect(v.x).toBeGreaterThanOrEqual(b.x - 1);
      expect(v.y).toBeGreaterThanOrEqual(b.y - 1);
      expect(v.x + v.width).toBeLessThanOrEqual(b.x + b.width + 1);
      expect(v.y + v.height).toBeLessThanOrEqual(b.y + b.height + 1);
    }
  });

  test('zooms in fixed steps from buttons, keys and the wheel, and leaves browser shortcuts alone', { tag: '@render' }, async ({ page }, testInfo) => {
    await openCamp(page);
    const zoom = async () => (await campState(page)).camera.zoom;
    for (let i = 0; i < 12; i += 1) await zoomInStep(page);
    expect(await zoom()).toBeCloseTo(3, 5);
    // Clicking the camp gives it keyboard focus.
    const box = (await page.locator('canvas').boundingBox())!;
    await page.mouse.click(box.x + 20, box.y + 20);
    await expect(page.getByRole('application')).toBeFocused();
    for (let i = 0; i < 12; i += 1) await page.keyboard.press('-');
    expect(await zoom()).toBeCloseTo(0.5, 5);
    await page.keyboard.press('0');
    expect(await zoom()).toBeCloseTo(1, 5);
    await page.keyboard.press('Control+Minus');
    expect(await zoom()).toBeCloseTo(1, 5);
    if (testInfo.project.name === 'mobile') return; // phones pinch instead (next test)

    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(120, 0); // horizontal scroll never zooms
    await nextFrames(page);
    expect(await zoom()).toBeCloseTo(1, 5);
    // Small trackpad deltas accumulate. Phaser handles wheel events as they arrive, so the checks
    // read the camera at once and stay well inside the 250 ms gesture window.
    for (let i = 0; i < 8; i += 1) await page.mouse.wheel(0, -12);
    expect(await zoom()).toBeCloseTo(1, 5);
    await page.mouse.wheel(0, -12);
    await nextFrames(page);
    expect(await zoom()).toBeCloseTo(1.25, 5);
    await page.mouse.wheel(0, 100); // one mouse notch out
    await nextFrames(page);
    expect(await zoom()).toBeCloseTo(1, 5);
    // Line-mode wheels (Firefox) step once per notch of three lines.
    const lineNotch = (deltaY: number) => page.evaluate(dy => {
      const canvas = document.querySelector('canvas')!;
      const r = canvas.getBoundingClientRect();
      canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: dy, deltaMode: 1, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, bubbles: true, cancelable: true }));
    }, deltaY);
    await lineNotch(-3);
    await nextFrames(page);
    expect(await zoom()).toBeCloseTo(1.25, 5);
    await lineNotch(3);
    await nextFrames(page);
    expect(await zoom()).toBeCloseTo(1, 5);
    // Leftover deltas from an earlier gesture do not add up with a later one.
    await page.mouse.wheel(0, -60);
    await page.waitForTimeout(400);
    await page.mouse.wheel(0, -60);
    await nextFrames(page);
    expect(await zoom()).toBeCloseTo(1, 5);
  });

  test('pinches to zoom with two fingers on a phone', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Touch pinch runs on the phone project.');
    await openCamp(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const cdp = await page.context().newCDPSession(page);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', spread: number) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx - spread, y: cy, id: 1 }, { x: cx + spread, y: cy, id: 2 }],
    });
    await touch('touchStart', 30);
    for (let spread = 35; spread <= 90; spread += 5) await touch('touchMove', spread);
    await touch('touchEnd', 0);
    const zoom = (await campState(page)).camera.zoom;
    expect(zoom).toBeGreaterThan(2);
    expect(zoom).toBeLessThanOrEqual(3);
  });

  test('animates neighbouring gladiators out of sync', async ({ page }) => {
    await openCamp(page);
    await page.waitForTimeout(500);
    const { actors } = await campState(page);
    const players = actors.filter(a => a.kind === 'player');
    for (const action of ['weights', 'sleep', 'spar']) {
      const group = players.filter(a => a.action === action);
      if (group.length >= 3) expect(new Set(group.map(a => a.frame)).size, action).toBeGreaterThan(1);
    }
    expect(new Set(players.map(a => a.action)).size).toBeGreaterThanOrEqual(5);
  });

  test('lays sleepers along their beds under a rising ZzZ, names over it, and answers a click on the legs (Task 11b)', async ({ page }, testInfo) => {
    await openCamp(page);
    // A gladiator asleep on a bed: its station is a bed's head tile (onBed).
    const sleepers = (await campState(page)).actors.filter(a => a.kind === 'player' && a.action === 'sleep' && !a.walking && onBed(a));
    expect(sleepers.length, 'the fixture camp has gladiators asleep on beds').toBeGreaterThan(0);
    const sleeper = sleepers[0];
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 3), { x: sleeper.x, y: sleeper.y });
    await nextFrames(page);
    const read = async () => (await campState(page)).actors.find(a => a.id === sleeper.id)!;
    const now = await read();
    const feet = worldToScreen(now.x, now.y);
    // Its name's bottom edge sits SLEEP_NAME_LIFT over the feet, the ZzZ between it and the body (which reaches 16 px up).
    expect(now.plates[0].y + now.plates[0].height).toBeCloseTo(feet.y - SLEEP_NAME_LIFT, 0);
    expect(now.zzz.length).toBeGreaterThanOrEqual(2);
    for (const z of now.zzz) {
      expect(z.y + z.height, `${z.glyph} over the body`).toBeLessThanOrEqual(feet.y - 17);
      expect(z.y, `${z.glyph} under the name`).toBeGreaterThan(feet.y - SLEEP_NAME_LIFT);
    }
    // The letters rise in a loop on the camp's clock (polled, not a fixed wait: final review Minor 13); a standing gladiator has none.
    await expect.poll(async () => JSON.stringify((await read()).zzz)).not.toBe(JSON.stringify(now.zzz));
    for (const a of (await campState(page)).actors.filter(x => x.action !== 'sleep')) expect(a.zzz, a.name).toEqual([]);
    // Its click box covers the whole lying body, from behind the head to the feet on the bed's foot tile.
    expect(now.hit).toEqual({ x: feet.x - 14, y: feet.y - 17, width: 48, height: 27 });
    await page.screenshot({ path: testInfo.outputPath('camp-sleepers.png') });
    const box = (await page.locator('canvas').boundingBox())!;
    const zoom = (await campState(page)).camera.zoom;
    const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), sleeper.id))!;
    // The legs: 26 art px toward the feet and 4 px under them (screenOf is 20 art px over the feet).
    await page.mouse.click(box.x + at.x + 26 * zoom, box.y + at.y + (20 + 4) * zoom);
    expect((await campState(page)).selected).toBe(sleeper.id);
    // Its selection ring lies under the middle of its body, half a tile along the bed from its head tile (final review Minor 10).
    await expect.poll(async () => (await campState(page)).ring).toEqual({ x: feet.x + 16, y: feet.y + 8 });
    await expect(page.getByRole('dialog', { name: `Profile: ${sleeper.name}`, exact: true })).toBeVisible();
  });

  test('covers a sleeper\'s legs with its blanket and still answers a click on them', async ({ page }) => {
    await openCamp(page);
    const sleeper = (await campState(page)).actors.find(a => a.kind === 'player' && a.action === 'sleep' && !a.walking && onBed(a))!;
    expect(sleeper, 'the fixture camp has a gladiator asleep on a bed').toBeTruthy();
    const beds = campMap.props.filter(p => /^bedroll-/.test(p.frame));
    expect(beds.length).toBe(12);
    for (const bed of beds) expect(bed.cover, bed.id).toBe(`${bed.frame}-cover`);
    const bedOf = (a: { x: number; y: number }) => beds.find(b => b.x === Math.floor(a.x) && b.y === Math.floor(a.y))!;
    const bed = bedOf(sleeper);
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 3), { x: sleeper.x, y: sleeper.y });
    await nextFrames(page);
    const state = await campState(page);
    const now = state.actors.find(a => a.id === sleeper.id)!;
    const cover = state.covers.find(c => c.id === bed.id)!;
    expect(cover.visible, 'the sleeper\'s blanket shows').toBe(true);
    expect(cover.depth).toBeGreaterThan(now.depth);
    expect(cover.depth - now.depth).toBeLessThan(1);
    // Every other bed lies bare: a blanket shows only over a sleeper, on the bed's head tile.
    const sleeping = new Set(state.actors.filter(a => a.kind === 'player' && a.action === 'sleep' && !a.walking && onBed(a)).map(a => bedOf(a).id));
    for (const c of state.covers) expect(c.visible, c.id).toBe(sleeping.has(c.id));
    expect(state.covers.some(c => !c.visible), 'an empty bed is in the fixture camp').toBe(true);
    // The blanket draws over the legs, and a click on them still reaches the sleeper (the cover answers no click).
    const box = (await page.locator('canvas').boundingBox())!;
    const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), sleeper.id))!;
    await page.mouse.click(box.x + at.x + 26 * state.camera.zoom, box.y + at.y + (20 + 4) * state.camera.zoom);
    expect((await campState(page)).selected).toBe(sleeper.id);
    // Awake again, the blanket goes at once (the cover never waits for the ZzZ's fade).
    const awake = state.actors.find(a => a.kind === 'player' && a.action !== 'sleep' && a.zone !== 'rest' && a.location)!;
    await page.evaluate(({ id, location }) => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: location as typeof a.location } : a)) });
    }, { id: sleeper.id, location: awake.location! });
    await expect.poll(async () => (await campState(page)).covers.find(c => c.id === bed.id)!.visible).toBe(false);
  });

  test('keeps a blanket hidden with reduced motion once its sleeper is up', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    const state = await campState(page);
    const sleeper = state.actors.find(a => a.kind === 'player' && a.action === 'sleep' && !a.walking && onBed(a))!;
    const beds = campMap.props.filter(p => /^bedroll-/.test(p.frame));
    const bed = beds.find(b => b.x === Math.floor(sleeper.x) && b.y === Math.floor(sleeper.y))!;
    expect(state.covers.find(c => c.id === bed.id)!.visible).toBe(true);
    const awake = state.actors.find(a => a.kind === 'player' && a.action !== 'sleep' && a.zone !== 'rest' && a.location)!;
    await page.evaluate(({ id, location }) => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: location as typeof a.location } : a)) });
    }, { id: sleeper.id, location: awake.location! });
    await expect.poll(async () => (await campState(page)).covers.find(c => c.id === bed.id)!.visible).toBe(false);
  });

  /** A tap at a world point (art px): the camera centres on it first, so nothing in the shell covers it. */
  async function tapWorld(page: Page, wx: number, wy: number) {
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn((x / 32 + y / 16) / 2, (y / 16 - x / 32) / 2, 2), { x: wx, y: wy });
    await nextFrames(page);
    const { camera } = await campState(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const at = { x: box.x + (wx - camera.worldView.x) * camera.zoom, y: box.y + (wy - camera.worldView.y) * camera.zoom };
    expect(await page.evaluate(p => document.elementFromPoint(p.x, p.y) instanceof HTMLCanvasElement, at)).toBe(true);
    if (await touchLayout(page)) await page.touchscreen.tap(at.x, at.y); else await page.mouse.click(at.x, at.y);
    await nextFrames(page);
  }
  const hallAlpha = (frame: string, fx: number, fy: number) => propsImage.rgba[((propFrames[frame].frame.y + fy) * propsImage.width + propFrames[frame].frame.x + fx) * 4 + 3];

  test('taps on the Meadow buildings', async ({ page }) => {
    await openCamp(page);
    await expectOwnerShown(page, 'Aster');
    const inventory = menuDialog(page, 'Inventory and shops');
    const pressed = () => inventory.getByRole('group', { name: 'Shop filters', exact: true }).getByRole('button', { pressed: true });
    const roof = (frame: string) => {
      const prop = campMap.props.find(p => p.frame === frame)!;
      const a = worldToScreen(prop.x, prop.y);
      // The point (14, -23) from the anchor: on the hall's roof, over the hall's own opaque pixels.
      const f = propFrames[frame];
      expect(hallAlpha(frame, f.anchorPx.x + 14, f.anchorPx.y - 23), `${frame} is drawn at its roof point`).toBe(255);
      return { x: a.x + 14, y: a.y - 23 };
    };
    // The forge opens Weapons, the armorer Armor.
    for (const [frame, filter] of [['hall-forge', 'Weapons'], ['hall-armorer', 'Armor']] as const) {
      const p = roof(frame);
      await tapWorld(page, p.x, p.y);
      await expect(inventory).toBeVisible();
      await expect(pressed()).toHaveText([filter]);
      await closeMenu(page);
    }
    // The healer's hall opens nothing (Decision 3): its tap leaves the camp as it was, no shop and no bubble.
    const healer = roof('hall-healer');
    await tapWorld(page, healer.x, healer.y);
    await page.waitForTimeout(300);
    await expect(inventory).toHaveCount(0);
    await expect(page.getByTestId('npc-bubble')).toHaveCount(0);
    // The smith in front of the forge talks (and opens no shop).
    const smith = (await campState(page)).actors.find(a => a.id === 'npc:smith')!;
    const feet = worldToScreen(smith.x, smith.y);
    await tapWorld(page, feet.x, feet.y - 20);
    expect((await campState(page)).talk?.npcId).toBe('smith');
    await expect(inventory).toHaveCount(0);
  });

  test('keeps the merchant in front and anyone in a hall\'s shadow tappable, not the hall', async ({ page }) => {
    await openCamp(page);
    await expectOwnerShown(page, 'Aster');
    // The clock stands still at a moment both merchants tend their stalls, so every actor stays where it was sampled while the
    // taps run (final review: the positions were sampled once while the clock ran, and the smith leaves his stall each minute).
    const base = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    const round = NPC_ROUTINES.find(r => r.npcId === 'smith')!.periodMs;
    const still = base - (base % round) + round + 10_000;
    for (const id of ['smith', 'armorer']) {
      const routine = NPC_ROUTINES.find(r => r.npcId === id)!;
      expect(planNpcPosition(routine, campMap as unknown as MapData, still).action, `${id} tends the stall`).toBe('tend');
    }
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), still);
    await nextFrames(page);
    const halls = campMap.props.filter(p => /^hall-/.test(p.frame)).map(p => {
      const f = propFrames[p.frame];
      const a = worldToScreen(p.x, p.y);
      const slices = drawSlices(p, { w: f.frame.w, anchorX: f.anchorPx.x }).map(sl => ({ x0: a.x + sl.left, x1: a.x + sl.left + sl.width, depth: a.y + sl.depthOffset }));
      const alphaAt = (x: number, y: number) => hallAlpha(p.frame, x, y);
      return { prop: p, f, alphaAt, image: { left: a.x - f.anchorPx.x, top: a.y - f.anchorPx.y, width: f.frame.w, height: f.frame.h, slices } };
    });
    // Every actor whose body overlaps a hall's opaque pixels without being hidden by it (the merchants standing in front of the hall,
    // anyone in its ground shadow): a click on that overlap must reach the actor, not the hall's shop.
    const overlaps: { id: string; x: number; y: number }[] = [];
    for (const a of (await campState(page)).actors) {
      const feet = worldToScreen(a.x, a.y);
      for (const h of halls) {
        if (hidesActor(h.image, h.alphaAt, feet) || overlaps.some(o => o.id === a.id)) continue;
        for (let dy = -40; dy <= -6 && !overlaps.some(o => o.id === a.id); dy += 4) for (let dx = -10; dx <= 10; dx += 4) {
          const fx = Math.round(feet.x + dx - h.image.left), fy = Math.round(feet.y + dy - h.image.top);
          if (fx >= 0 && fy >= 0 && fx < h.f.frame.w && fy < h.f.frame.h && h.alphaAt(fx, fy) === 255) { overlaps.push({ id: a.id, x: feet.x + dx, y: feet.y + dy }); break; }
        }
      }
    }
    for (const id of ['npc:smith', 'npc:armorer']) expect(overlaps.map(o => o.id), `${id} stands over its hall's pixels`).toContain(id);
    expect(overlaps.some(o => !o.id.startsWith('npc:')), 'a gladiator stands over a hall\'s pixels too (the barracks\' weights stations)').toBe(true);
    const inventory = menuDialog(page, 'Inventory and shops');
    for (const o of overlaps) {
      await tapWorld(page, o.x, o.y);
      await expect(inventory, `${o.id}: the tap reached the hall`).toHaveCount(0);
      const state = await campState(page);
      if (o.id.startsWith('npc:')) expect(state.talk?.npcId, o.id).toBe(o.id.slice(4));
      else expect(state.selected, o.id).toBe(o.id);
      await page.keyboard.press('Escape');
    }
  });

  test('paints water around the island', async ({ page }) => {
    await openCamp(page);
    await page.evaluate(() => window.__cloudiatorCamp!.freezeClock(window.__cloudiatorCamp!.world()!.serverNowMs));
    for (let i = 0; i < 8; i += 1) await page.evaluate(() => window.__cloudiatorCamp!.emit('camera-zoom', { direction: 'out' }));
    await nextFrames(page);
    const { camera, lighting } = await campState(page);
    const shot = decodePng(await page.locator('canvas').screenshot());
    // The light lies over the water as over everything: the water's colour under the tint the camp shows now.
    const mix = (base: number, tint: number) => Math.round(base * (1 - lighting.overlayAlpha) + tint * lighting.overlayAlpha);
    const expected = [16, 8, 0].map(shift => mix((WATER_BG >> shift) & 255, (lighting.overlayColor >> shift) & 255));
    const corners = [[2, 2], [shot.width - 3, 2], [2, shot.height - 3], [shot.width - 3, shot.height - 3]];
    const pixel = ([x, y]: number[]) => [0, 1, 2].map(c => shot.rgba[(y * shot.width + x) * 4 + c]);
    // The sea's light and dark patches (2.0.6) lift or dim it by a few levels, and the morning's path of light lights one corner.
    const matching = corners.filter(c => pixel(c).every((v, i) => Math.abs(v - expected[i]) <= 14));
    expect(matching.length, `zoom ${camera.zoom}: corner pixels ${JSON.stringify(corners.map(pixel))} against the water ${JSON.stringify(expected)}`).toBeGreaterThanOrEqual(2);
  });

  // Patch 2.0.6 (Task 10): the water around the camp moves on the camp's clock, under the island, tinted by the light like the rest.
  test('the water around the camp moves', async ({ page }, testInfo) => {
    await openCamp(page);
    const slot = await page.evaluate(() => window.__cloudiatorCamp!.world()!.slotIndex);
    const at = (phase: number) => (slot - (slot % 3) + phase) * SLOT_MS + 1_200_000;
    await page.evaluate(() => window.__cloudiatorCamp!.setWorld({ ...window.__cloudiatorCamp!.world()!, revision: 'water', actors: [] }));
    for (let i = 0; i < 8; i += 1) await page.evaluate(() => window.__cloudiatorCamp!.emit('camera-zoom', { direction: 'out' }));
    const canvas = page.locator('canvas').first();
    // A patch of open water in the top-left corner of the view: the island's diamond never reaches it at this zoom.
    const patch = async (ms: number) => {
      await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), ms);
      await nextFrames(page);
      const box = (await canvas.boundingBox())!;
      return decodePng(await page.screenshot({ clip: { x: box.x + 4, y: box.y + 4, width: 120, height: 90 } }));
    };
    const same = (a: { rgba: Uint8Array }, b: { rgba: Uint8Array }) => a.rgba.length === b.rgba.length && a.rgba.every((v, i) => v === b.rgba[i]);
    const mean = (a: { rgba: Uint8Array }) => { let sum = 0; for (let i = 0; i < a.rgba.length; i += 4) sum += a.rgba[i] + a.rgba[i + 1] + a.rgba[i + 2]; return sum / (a.rgba.length / 4) / 3; };
    const colours = (a: { rgba: Uint8Array }) => { const seen = new Set<number>(); for (let i = 0; i < a.rgba.length; i += 4) seen.add((a.rgba[i] << 16) | (a.rgba[i + 1] << 8) | a.rgba[i + 2]); return seen.size; };

    // Moving: a second later the waves have stepped on, and a whole 8-step cycle (10 steps at 2.4 a second is 4 1/6 s) comes round.
    const afternoon = at(1);
    const first = await patch(afternoon);
    const later = await patch(afternoon + 1_000);
    expect(same(first, later), 'the open water one second later').toBe(false);
    expect(colours(first), 'the water is waves, not one flat colour').toBeGreaterThan(3);
    // The water lies under the ground, props and name plates, in the order of the approved page.
    const water = (await campState(page)).water!;
    expect(water.textures).toHaveLength(8);
    expect(Object.values(water.depths).every(d => d < -10_000_000), JSON.stringify(water.depths)).toBe(true);
    expect(water.depths.water).toBeLessThan(water.depths.shine);
    expect(water.depths.shine).toBeLessThan(water.depths.foam);
    expect(water.depths.foam).toBeLessThan(water.depths.boats);
    expect(water.boats).toHaveLength(2);

    // The light tints it like the rest of the camp: darker at evening than at midday, and still waves.
    const evening = await patch(at(2));
    expect(colours(evening)).toBeGreaterThan(3);
    expect(mean(evening)).toBeLessThan(mean(first) * 0.95);
    // One still picture of open water has clearly lighter and darker areas (the page's patches), not one even colour: the
    // average of each 20 px block varies across a corner of the sea.
    await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), afternoon);
    await nextFrames(page);
    const box = (await canvas.boundingBox())!;
    const sea = decodePng(await page.screenshot({ clip: { x: box.x + 4, y: box.y + 4, width: 300, height: 200 } }));
    const blocks: number[] = [];
    for (let by = 0; by < 200; by += 20) for (let bx = 0; bx < 300; bx += 20) {
      let sum = 0; for (let y = by; y < by + 20; y += 1) for (let x = bx; x < bx + 20; x += 1) { const i = (y * sea.width + x) * 4; sum += sea.rgba[i] + sea.rgba[i + 1] + sea.rgba[i + 2]; }
      blocks.push(sum / 400 / 3);
    }
    expect(Math.max(...blocks) - Math.min(...blocks), `block means ${blocks.map(b => b.toFixed(0)).join(' ')}`).toBeGreaterThan(5);

    // The path of light: none in the afternoon, upper left in the morning, upper right (moonlit) in the evening, each fading in with
    // the camp's light; the lanterns hang on the boats in the evening only.
    const waterAt = async (ms: number) => { await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), ms); await nextFrames(page); return (await campState(page)).water!; };
    const noon = await waterAt(afternoon);
    expect(noon.light).toEqual({ morning: 0, evening: 0 });
    expect(Object.values(noon.paths).every(p => !p.visible)).toBe(true);
    expect(noon.lanterns).toMatchObject({ visible: false, alpha: 0 });
    const dawn = await waterAt(at(0));
    expect(dawn.paths.morning).toMatchObject({ visible: true, alpha: 1 });
    expect(dawn.paths.evening?.visible ?? false).toBe(false);
    expect(dawn.lanterns).toMatchObject({ visible: false, alpha: 0 });
    const dusk = await waterAt(at(2));
    expect(dusk.paths.evening).toMatchObject({ visible: true, alpha: 1 });
    expect(dusk.paths.morning.visible).toBe(false);
    // (A boat out of the view is not drawn at all, as on a phone, so only the weight is asserted.)
    expect(dusk.lanterns.alpha).toBe(1);
    // The morning's path lights the upper-left corner of the sea; at noon it is just water.
    const corner = async (ms: number) => { await waterAt(ms); return mean(decodePng(await page.screenshot({ clip: { x: box.x + 4, y: box.y + 4, width: 200, height: 150 } }))); };
    // (On a phone the opening view sits away from that corner, so the picture check is for the wide view; the state above covers both.)
    if (testInfo.project.name === 'desktop') expect(await corner(at(0))).toBeGreaterThan((await corner(afternoon)) + 20);
    // Fading in with the camp's light: half way through the blend into the evening, half the evening's weight.
    const half = await waterAt(at(1) + (SLOT_MS - 1_200_000) - 90_000);
    expect(half.light.evening).toBeCloseTo(0.5, 2);
    expect(half.paths.evening.alpha).toBeCloseTo(0.5, 2);
    expect(half.lanterns.alpha).toBeCloseTo(0.5, 2);
    if (process.env.TASK_SHOTS) {
      mkdirSync(process.env.TASK_SHOTS, { recursive: true });
      const project = testInfo.project.name;
      const dock = campMap.props.find(p => p.frame === 'dock-longboat')!;
      for (const [phase, name] of [[0, 'morning'], [1, 'afternoon'], [2, 'evening']] as const) {
        await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), at(phase) + 4_100);
        await page.evaluate(() => window.__cloudiatorCamp!.centerOn(23, 23, 0.5));
        await nextFrames(page);
        await page.screenshot({ path: `${process.env.TASK_SHOTS}/water-island-${name}-${project}.png` });
        await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), dock);
        await nextFrames(page);
        await page.screenshot({ path: `${process.env.TASK_SHOTS}/water-dock-${name}-${project}.png` });
      }
    }
  });

  test('keeps the water still with reduced motion, the evening light still tinting it', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    const slot = await page.evaluate(() => window.__cloudiatorCamp!.world()!.slotIndex);
    const at = (phase: number) => (slot - (slot % 3) + phase) * SLOT_MS + 1_200_000;
    await page.evaluate(() => window.__cloudiatorCamp!.setWorld({ ...window.__cloudiatorCamp!.world()!, revision: 'water', actors: [] }));
    for (let i = 0; i < 8; i += 1) await page.evaluate(() => window.__cloudiatorCamp!.emit('camera-zoom', { direction: 'out' }));
    const canvas = page.locator('canvas').first();
    // Two patches of open water, in the top-left and bottom-right corners of the view (the island's diamond never reaches them).
    const picture = async (ms: number) => {
      await page.evaluate(t => window.__cloudiatorCamp!.freezeClock(t), ms);
      await nextFrames(page);
      const box = (await canvas.boundingBox())!;
      const clip = (x: number, y: number) => page.screenshot({ clip: { x, y, width: 120, height: 90 } }).then(png => png.toString('base64'));
      return [await clip(box.x + 4, box.y + 4), await clip(box.x + box.width - 124, box.y + box.height - 94)];
    };
    const first = await picture(at(1));
    expect((await campState(page)).reducedMotion).toBe(true);
    for (const later of [1_000, 3_300, 61_000]) expect(await picture(at(1) + later), `${later} ms later`).toEqual(first);
    // The foam holds its first frame and the boats stand at the start of their loops; no fish, no sparkle.
    const water = (await campState(page)).water!;
    expect(water.foam.every(name => name.endsWith('-0')), 'foam').toBe(true);
    expect(water.wave).toBe(0);
    expect(water.fish).toBeNull();
    expect(water.shines).toBe(0);
    const scene = readJson('public/assets/camp/water-scene.json') as { boats: { loop: [number, number][] }[] };
    scene.boats.forEach((boat, i) => {
      const start = worldToScreen(boat.loop[0][0], boat.loop[0][1]);
      expect([water.boats[i].x, water.boats[i].y]).toEqual([Math.round(start.x), Math.round(start.y)]);
    });
    // The evening light still tints the still water.
    expect(await picture(at(2))).not.toEqual(first);
    // The path of light and the lanterns do not move, so they stay with reduced motion.
    const dusk = (await campState(page)).water!;
    expect(dusk.paths.evening).toMatchObject({ visible: true, alpha: 1 });
    expect(dusk.lanterns.alpha).toBe(1);
    const lamp = JSON.stringify(dusk.boats);
    await picture(at(2) + 7_000);
    expect(JSON.stringify((await campState(page)).water!.boats)).toBe(lamp);
  });

  for (const reduced of [false, true]) {
    test(`a sleeper who gets up ${reduced ? 'loses its ZzZ at once with reduced motion' : 'fades its ZzZ out over the letters\' own fade time, over its bed'} (Task 21 item 10)`, async ({ page }) => {
      if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
      await openCamp(page);
      const players = (await campState(page)).actors.filter(a => a.kind === 'player' && !a.walking);
      const sleeper = players.find(a => a.action === 'sleep' && onBed(a))!;
      const awake = players.find(a => a.action !== 'sleep' && a.zone !== 'rest' && a.location)!;
      await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 3), { x: sleeper.x, y: sleeper.y });
      // The camp's clock held, so the fade is read at exact times.
      const t0 = await page.evaluate(() => window.__cloudiatorShell!.clock.now());
      const at = (ms: number) => page.evaluate(m => window.__cloudiatorCamp!.freezeClock(m), ms).then(() => nextFrames(page));
      await at(t0);
      const read = async () => (await campState(page)).actors.find(a => a.id === sleeper.id)!;
      const asleep = (await read()).zzz;
      expect(asleep.length).toBeGreaterThanOrEqual(2);
      // It gets up: its public location moves to the training ground, and it walks there.
      await page.evaluate(({ id, location }) => {
        const hook = window.__cloudiatorCamp!;
        const world = hook.world()!;
        hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, location: location as typeof a.location } : a)) });
      }, { id: sleeper.id, location: awake.location! });
      await expect.poll(async () => (await read()).action).not.toBe('sleep');
      if (reduced) {
        expect((await read()).zzz).toEqual([]);
        return;
      }
      // At first the letters are as they were; halfway through the fade they are at most half opaque, still over the bed (the
      // exact opacity over the fade is the unit test's, tests/domain/sleep-zzz.test.ts).
      expect((await read()).zzz).toEqual(asleep);
      await at(t0 + ZZZ_FADE_MS / 2);
      const half = (await read()).zzz;
      expect(half.length).toBeGreaterThan(0);
      for (const z of half) {
        expect(z.alpha).toBeGreaterThan(0);
        expect(z.alpha).toBeLessThanOrEqual(0.5 + 1e-6);
        expect(asleep.some(a => Math.abs(a.x - z.x) <= 6 && Math.abs(a.y - z.y) <= 18), 'over the bed').toBe(true);
      }
      await at(t0 + ZZZ_FADE_MS - 20);
      expect((await read()).zzz.length, 'still fading').toBeGreaterThan(0);
      await at(t0 + ZZZ_FADE_MS + 20);
      expect((await read()).zzz).toEqual([]);
    });
  }

  test('takes the armor and helmet off a sleeper and brings its hair back, and keeps them on an awake gladiator (Task 14)', async ({ page }) => {
    await openCamp(page);
    const HIDDEN = ['armor-light', 'armor-heavy', 'head-hood', 'head-helmet', 'head-helmet-crest'];
    const HAIR = ['hair', 'hair-long', 'hair-ponytail'];
    const players = (await campState(page)).actors.filter(a => a.kind === 'player' && !a.walking);
    const sleeper = players.find(a => a.action === 'sleep' && onBed(a))!;
    const awake = players.find(a => a.action !== 'sleep' && a.id !== sleeper.id)!;
    // Both put on a helmet and heavy armor, and a look with a ponytail; nobody moves (the same variants keep their spots).
    await page.evaluate(({ sleeper, awake }) => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === sleeper || a.gladiatorId === awake
        ? { ...a, equipmentSilhouettes: ['weapon-sword', 'offhand-shield', 'head-helmet', 'armor-heavy'], appearance: { body: 'female', hair: 'ponytail', skin: 1, hairColor: 2, cloth: 3 } } : a)) });
    }, { sleeper: sleeper.id, awake: awake.id });
    const read = async (id: string) => (await campState(page)).actors.find(a => a.id === id)!;
    await expect.poll(async () => (await read(sleeper.id)).layers).toContain('hair-ponytail');
    const asleep = await read(sleeper.id);
    expect(asleep.action).toBe('sleep');
    expect(asleep.layers).toEqual(['body-female', 'cloth-female', 'hair-ponytail', 'accent', 'weapon-sword', 'offhand-shield', 'held']);
    for (const id of HIDDEN) expect(asleep.layers, id).not.toContain(id);
    // Awake, the helmet covers the hair. 2.0.8: the fixture camp's women in armor load her sheet, and an awake woman in armor is then
    // drawn in her cut of the helmet and armor (her sleep layers above are the shared base).
    await expect.poll(async () => (await read(awake.id)).layers, { timeout: 20_000 }).toEqual(expect.arrayContaining(['her-head-helmet', 'her-head-helmet-crest', 'her-armor-heavy']));
    const up = await read(awake.id);
    expect(up.action).not.toBe('sleep');
    for (const id of [...HIDDEN, ...HAIR]) expect(up.layers, id).not.toContain(id);
  });

  test('sorts every prop slice and actor by the shared depth rule', async ({ page }) => {
    await openCamp(page);
    let props = await page.evaluate(() => window.__cloudiatorCamp!.props());
    // The scene adds the Home entrance from the manifest using its own atlas.
    const { atlas, prop: entrance }: AssetManifest['homes']['entrance'] = manifest.homes.entrance;
    const homeFrames: typeof propFrames = readJson(`public/assets/${manifest.atlases[atlas].data}`).frames;
    const expectedProps = [
      ...campMap.props.map(prop => ({ prop, frames: propFrames })),
      { prop: entrance, frames: homeFrames },
    ];
    // 2.0.9: the crater is not drawn before its moment (the fixture's clock is months short of it); once the server's clock
    // reaches it, it joins the others without a reload, sorted by the same rule.
    expect(props.map(p => p.id)).not.toContain('crater-closed-0@34,37');
    expect(props).toHaveLength(expectedProps.length - 1);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), CRATER_FROM_MS);
    await expect.poll(() => page.evaluate(() => window.__cloudiatorCamp!.props().length)).toBe(expectedProps.length);
    props = await page.evaluate(() => window.__cloudiatorCamp!.props());
    const byId = new Map(props.map(p => [p.id, p]));
    for (const { prop: p, frames } of expectedProps) {
      const f = frames[p.frame];
      const expected = drawSlices(p, { w: f.frame.w, anchorX: f.anchorPx.x });
      const anchorY = worldToScreen(p.x, p.y).y;
      const drawn = byId.get(p.id);
      expect(drawn?.slices.map(s => [s.left, s.width, s.depth]), p.id).toEqual(expected.map(s => [s.left, s.width, anchorY + s.depthOffset]));
    }
    const { actors } = await campState(page);
    for (const a of actors) expect(a.depth, a.id).toBeCloseTo(worldToScreen(a.x, a.y).y, 6);
  });

  test('draws the North Wall Patrol behind the watch house and fades the house while he is selected', async ({ page }, testInfo) => {
    // From the shared routines, find a moment when an NPC stands behind a building, one of the Meadow halls (not a tree, a
    // fence, a tower or the Arena's stands). The Meadow camp (2.0.4): the Gate Guard's posts moved off the watch house's
    // hidden tiles, so the first routine to pass behind it is the North Wall Patrol's walk along the north wall.
    const occluders = campMap.props.filter(p => p.occludes && /^hall-/.test(p.frame)).map(p => {
      const f = propFrames[p.frame];
      const a = worldToScreen(p.x, p.y);
      const slices = drawSlices(p, { w: f.frame.w, anchorX: f.anchorPx.x }).map(sl => ({ x0: a.x + sl.left, x1: a.x + sl.left + sl.width, depth: a.y + sl.depthOffset }));
      const alphaAt = (x: number, y: number) => propsImage.rgba[((f.frame.y + y) * propsImage.width + f.frame.x + x) * 4 + 3];
      return { id: p.id, alphaAt, image: { left: a.x - f.anchorPx.x, top: a.y - f.anchorPx.y, width: f.frame.w, height: f.frame.h, slices } };
    });
    // Covered means opaque prop pixels over the body, drawn after the actor.
    const coveredBy = (x: number, y: number) => occluders.filter(o => hidesActor(o.image, o.alphaAt, worldToScreen(x, y))).map(o => o.id);
    let moment: { routine: (typeof NPC_ROUTINES)[number]; t: number; x: number; y: number; covering: string[] } | null = null;
    for (const routine of NPC_ROUTINES) {
      for (let t = 0; t < routine.periodMs && !moment; t += 250) {
        const p = planNpcPosition(routine, campMap as unknown as MapData, t);
        const covering = coveredBy(p.x, p.y);
        if (covering.length) moment = { routine, t, x: p.x, y: p.y, covering };
      }
    }
    expect(moment, 'some NPC route passes behind a building').not.toBeNull();
    const { routine, t, x, y, covering } = moment!;
    expect(routine.npcId).toBe('patrol-north');
    expect(covering).toContain('hall-barracks@38,12');

    await openCamp(page);
    const base = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), base - (base % routine.periodMs) + t);
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2.44), { x, y });
    await nextFrames(page);
    const npc = (await campState(page)).actors.find(a => a.id === `npc:${routine.npcId}`)!;
    expect([npc.x, npc.y]).toEqual([x, y]);
    const sliceDepths = (await page.evaluate(() => window.__cloudiatorCamp!.props())).filter(p => covering.includes(p.id));
    for (const prop of sliceDepths) expect(Math.max(...prop.slices.map(sl => sl.depth)), prop.id).toBeGreaterThan(npc.depth);
    await page.screenshot({ path: testInfo.outputPath('camp-behind-building.png') });

    await page.evaluate(id => window.__cloudiatorCamp!.emit('find-character', { gladiatorId: id }), npc.id);
    await nextFrames(page);
    expect([...(await campState(page)).faded].sort()).toEqual([...covering].sort());
    const alphas = new Map((await page.evaluate(() => window.__cloudiatorCamp!.props())).map(p => [p.id, p.alpha]));
    for (const id of covering) expect(alphas.get(id), id).toBeLessThan(1);
    await page.screenshot({ path: testInfo.outputPath('camp-behind-building-faded.png') });

    const open = (await campState(page)).actors.find(a => a.kind === 'player' && a.zone === 'arena')!;
    await page.evaluate(id => window.__cloudiatorCamp!.emit('find-character', { gladiatorId: id }), open.id);
    await nextFrames(page);
    expect((await campState(page)).faded).toEqual([]);
    const restored = new Map((await page.evaluate(() => window.__cloudiatorCamp!.props())).map(p => [p.id, p.alpha]));
    for (const id of covering) expect(restored.get(id), id).toBe(1);
  });

  // Patch 2.0.6: the fountain's water runs on the camp's clock, one loop in 1,080 ms.
  for (const reduced of [false, true]) test(reduced ? 'keeps the fountain still for reduced motion' : 'runs the fountain\'s water', async ({ page }) => {
    if (reduced) await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    const LOOP_MS = 1_080, start = Math.ceil((SLOT_MS * 373_248 + 600_000) / LOOP_MS) * LOOP_MS;
    // An empty camp with its clock held, so nothing else can move in front of the lower pool.
    await page.evaluate(ms => { const camp = window.__cloudiatorCamp!; camp.freezeClock(ms); camp.setWorld({ ...camp.world()!, revision: 'fountain', actors: [] }); }, start);
    await page.evaluate(() => window.__cloudiatorCamp!.centerOn(10.5, 10.5, 1));
    const pool = async (ms: number) => {
      await page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), ms);
      await nextFrames(page);
      const { camera } = await campState(page), { x, y } = worldToScreen(9, 9), canvas = page.locator('canvas').first();
      const box = (await canvas.boundingBox())!, left = box.x + (x - camera.worldView.x) * camera.zoom, top = box.y + (y - camera.worldView.y) * camera.zoom;
      // The lower pool's front, from the fountain's anchor: 50 px each side, 45 to 80 px below.
      return (await page.screenshot({ clip: { x: left - 50 * camera.zoom, y: top + 45 * camera.zoom, width: 100 * camera.zoom, height: 35 * camera.zoom } })).toString('base64');
    };
    const first = await pool(start), later = [];
    for (const step of [3, 6, 9]) later.push(await pool(start + step * 90));
    expect(new Set([first, ...later]).size).toBe(reduced ? 1 : 4);
    expect(await pool(start + LOOP_MS)).toBe(first);
  });

  test('darkens the evening and lights the torches', async ({ page }, testInfo) => {
    await openCamp(page);
    const slot = await page.evaluate(() => window.__cloudiatorCamp!.world()!.slotIndex);
    const applied: Record<string, { overlayAlpha: number; torchAlpha: number }> = {};
    for (const [i, phase] of ['morning', 'afternoon', 'evening'].entries()) {
      // Twenty minutes into the slot whose index mod 3 names the phase, away from the blend window.
      const start = (slot - (slot % 3) + i) * SLOT_MS + 1_200_000;
      await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), start);
      await nextFrames(page);
      applied[phase] = (await campState(page)).lighting;
      await page.screenshot({ path: testInfo.outputPath(`camp-${phase}.png`) });
    }
    expect(applied.evening.overlayAlpha).toBeGreaterThan(applied.morning.overlayAlpha);
    expect(applied.afternoon.overlayAlpha).toBeLessThan(applied.morning.overlayAlpha);
    expect(applied.evening.torchAlpha).toBeGreaterThan(applied.afternoon.torchAlpha * 2);
    expect(applied.evening.overlayAlpha).toBeLessThanOrEqual(0.35);
  });

  // Patch 1.5.1 (camp-expansion proposal, Patch 1): five guards and four new camp NPCs on today's map; in the evening the two
  // wall patrols are the night watch, carrying a torch whose light walks with them.
  test('shows the five guards and the new camp NPCs, and lights the wall patrols\' torches only in the evening', async ({ page }, testInfo) => {
    await openCamp(page);
    const first = await campState(page);
    const npcs = first.actors.filter(a => a.kind === 'npc');
    expect(npcs.map(a => a.id).sort()).toEqual(NPC_ROUTINES.map(r => `npc:${r.npcId}`).sort());
    for (const r of NPC_ROUTINES) if (r.name) expect(npcs.find(a => a.id === `npc:${r.npcId}`)!.name, r.npcId).toBe(r.name);
    expect(npcs.filter(a => a.look === 'guard' || a.look === 'night-watch').map(a => a.id).sort())
      .toEqual(['npc:guard', 'npc:guard-south', 'npc:lookout', 'npc:patrol-north', 'npc:patrol-south']);
    for (const id of ['water-carrier', 'herald', 'porter', 'forester']) expect(npcs.find(a => a.id === `npc:${id}`)!.look, id).toBe(id);

    const slot = await page.evaluate(() => window.__cloudiatorCamp!.world()!.slotIndex);
    // Minute 20 of each phase, and 30 s before the afternoon ends, when the camp torches have mostly brightened for the evening
    // (review fix 5: the night watch takes up its torches with them, not at the slot edge).
    const moments: [string, number, boolean][] = [
      ['morning', 1_200_000, false], ['afternoon', SLOT_MS + 1_200_000, false], ['afternoon end', 2 * SLOT_MS - 30_000, true], ['evening', 2 * SLOT_MS + 1_200_000, true],
    ];
    for (const [phase, offset, evening] of moments) {
      const at = (slot - (slot % 3)) * SLOT_MS + offset;
      await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), at);
      for (const r of NPC_ROUTINES) {
        const p = planNpcPosition(r, campMap as unknown as MapData, at);
        // Each NPC in view at zoom 2, so its nameplate and its light (if any) are drawn.
        await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: p.x, y: p.y });
        await nextFrames(page);
        const state = await campState(page);
        const a = state.actors.find(x => x.id === `npc:${r.npcId}`)!;
        expect([a.x, a.y], `${r.npcId} ${phase}`).toEqual([p.x, p.y]);
        // The drawn nameplate fits the box tests/domain/camp-npcs.test.ts keeps clear (6 px a character + 4, 14 px, 46 px up).
        const feetAt = worldToScreen(a.x, a.y);
        expect(a.plates, `${r.npcId} nameplate`).toHaveLength(1);
        const [plate] = a.plates;
        expect(plate.width, `${r.npcId} nameplate`).toBeLessThanOrEqual(6 * a.name.length + 4);
        expect(plate.height, `${r.npcId} nameplate`).toBeLessThanOrEqual(14);
        expect(Math.abs(plate.y + plate.height - (feetAt.y - 46)), `${r.npcId} nameplate`).toBeLessThanOrEqual(1);
        expect(Math.abs(plate.x + plate.width / 2 - feetAt.x), `${r.npcId} nameplate`).toBeLessThanOrEqual(1);
        const watch = evening && r.npcId.startsWith('patrol-');
        expect(a.look, `${r.npcId} ${phase}`).toBe(watch ? 'night-watch' : r.look ?? r.npcId);
        expect(a.frame.startsWith(`${a.look}/`), `${r.npcId} ${phase} draws ${a.frame}`).toBe(true);
        if (!watch) { expect(a.torch, `${r.npcId} ${phase}`).toBeNull(); continue; }
        // The torch light rides with the patrol, at the strength of the camp's own evening torches.
        expect(a.torch, `${r.npcId} ${phase}`).not.toBeNull();
        const feet = worldToScreen(a.x, a.y);
        expect(Math.abs(a.torch!.x - feet.x), r.npcId).toBeLessThanOrEqual(16);
        expect(feet.y - a.torch!.y, r.npcId).toBeGreaterThan(16);
        expect(feet.y - a.torch!.y, r.npcId).toBeLessThan(48);
        expect(a.torch!.alpha, r.npcId).toBeGreaterThan(state.lighting.torchAlpha * 0.7);
        expect(a.torch!.alpha, r.npcId).toBeLessThan(state.lighting.torchAlpha / 0.7);
        if (r.npcId === 'patrol-south' && phase === 'evening') await page.screenshot({ path: testInfo.outputPath('camp-night-watch.png') });
      }
    }
  });

  // Review fix 6: with reduced motion the NPCs keep to their first post, and the night watch still carries a steady torch.
  test('lights the night watch\'s torches with reduced motion too, steady and only while the camp torches burn', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    expect((await campState(page)).reducedMotion).toBe(true);
    const slot = await page.evaluate(() => window.__cloudiatorCamp!.world()!.slotIndex);
    const base = (slot - (slot % 3)) * SLOT_MS;
    for (const [phase, offset, lit] of [['morning', 1_200_000, false], ['afternoon', SLOT_MS + 1_200_000, false], ['evening', 2 * SLOT_MS + 1_200_000, true], ['evening end', 3 * SLOT_MS - 30_000, false]] as const) {
      for (const r of NPC_ROUTINES.filter(o => o.evening)) {
        const first = [...r.steps].sort((a, b) => a.at - b.at)[0];
        await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), base + offset);
        await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: first.x + 0.5, y: first.y + 0.5 });
        await nextFrames(page);
        const state = await campState(page);
        const a = state.actors.find(x => x.id === `npc:${r.npcId}`)!;
        expect([a.x, a.y, a.action], `${r.npcId} ${phase}`).toEqual([first.x + 0.5, first.y + 0.5, first.action]);
        expect(a.look, `${r.npcId} ${phase}`).toBe(lit ? 'night-watch' : 'guard');
        if (!lit) { expect(a.torch, `${r.npcId} ${phase}`).toBeNull(); continue; }
        // No flicker: exactly the camp torches' strength, every frame.
        expect(a.torch!.alpha, `${r.npcId} ${phase}`).toBeCloseTo(state.lighting.torchAlpha, 6);
        await nextFrames(page);
        expect((await campState(page)).actors.find(x => x.id === a.id)!.torch!.alpha, `${r.npcId} ${phase}`).toBeCloseTo(a.torch!.alpha, 6);
      }
    }
  });

  test('walks departures to the gate, arrivals in from it, and redraws changed equipment', async ({ page }) => {
    await openCamp(page);
    const before = await campState(page);
    const players = before.actors.filter(a => a.kind === 'player');
    const leaver = players.reduce((best, a) => (Math.hypot(a.x - 41.5, a.y - 22.5) < Math.hypot(best.x - 41.5, best.y - 22.5) ? a : best));
    const changed = players.find(a => a.id !== leaver.id && !a.layers.includes('armor-heavy'))!;
    const arrival = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors.find(a => a.location.startsWith('expedition'))!.gladiatorId);
    await page.evaluate(({ leaver, changed, arrival }) => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({
        ...world,
        actors: world.actors.map(a => a.gladiatorId === leaver ? { ...a, location: 'expedition:woodland' }
          : a.gladiatorId === arrival ? { ...a, location: 'rest' }
          : a.gladiatorId === changed ? { ...a, equipmentSilhouettes: ['weapon-axe', 'armor-heavy', 'head-helmet'] } : a),
      });
    }, { leaver: leaver.id, changed: changed.id, arrival });
    const after = await campState(page);
    const find = (id: string) => after.actors.find(a => a.id === id);
    expect(find(leaver.id)?.walking).toBe(true);
    const comer = find(arrival)!;
    expect(comer.walking).toBe(true);
    expect(Math.hypot(comer.x - 41.5, comer.y - 22.5)).toBeLessThan(1.5);
    expect(find(changed.id)!.layers).toEqual(expect.arrayContaining(['armor-heavy', 'head-helmet', 'weapon-axe']));
    // Only the leaver, the arrival and at most the leaver's sparring partner move.
    const walking = after.actors.filter(a => a.walking).map(a => a.id);
    expect(walking).toEqual(expect.arrayContaining([leaver.id, arrival]));
    expect(walking.length).toBeLessThanOrEqual(3);
    for (const a of players) {
      const now = find(a.id)!;
      if (!now.walking) expect(`${Math.floor(now.x)},${Math.floor(now.y)}`, a.name).toBe(`${Math.floor(a.x)},${Math.floor(a.y)}`);
    }
    await page.waitForFunction(id => !window.__cloudiatorCamp!.state()!.actors.some(a => a.id === id), leaver.id, { timeout: 40_000 });
    const final = await campState(page);
    expect(final.players).toBe(43);
    expect(final.away).toBe(6);
  });

  test('draws a gladiator in its chosen look and redraws it when the look changes', async ({ page }, testInfo) => {
    await openCamp(page);
    const players = (await campState(page)).actors.filter(a => a.kind === 'player');
    const subject = players[Math.floor(players.length / 2)];
    const GEAR = ['weapon-sword', 'offhand-shield'];
    const setLook = (appearance: unknown) => page.evaluate(({ id, appearance, gear }) => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => (a.gladiatorId === id ? { ...a, equipmentSilhouettes: gear, appearance } as typeof a : a)) });
    }, { id: subject.id, appearance, gear: GEAR });
    const drawn = async () => { const a = (await campState(page)).actors.find(x => x.id === subject.id)!; return { layers: a.layers, tint: a.tint, x: a.x, y: a.y }; };

    // A female ponytail look: the female body and clothes replace the male ones, in the chosen colours.
    await setLook({ body: 'female', hair: 'ponytail', skin: 4, hairColor: 3, cloth: 11 });
    const female = await drawn();
    expect(female.layers).toEqual(['body-female', 'cloth-female', 'hair-ponytail', 'accent', ...GEAR, 'held']);
    expect(female.tint).toEqual({ skin: SKIN_TONES[4].tint, hair: HAIR_COLOURS[3].tint, cloth: CLOTH_COLOURS[11].tint });
    await nextFrames(page);
    await page.screenshot({ path: testInfo.outputPath('camp-chosen-look-female.png') });

    // A new look redraws the same gladiator in place (a bald male: no hair layer at all).
    await setLook({ body: 'male', hair: 'bald', skin: 0, hairColor: 0, cloth: 0 });
    const bald = await drawn();
    expect(bald.layers).toEqual(['body', 'cloth', 'accent', ...GEAR, 'held']);
    expect(bald.tint).toEqual({ skin: SKIN_TONES[0].tint, hair: HAIR_COLOURS[0].tint, cloth: CLOTH_COLOURS[0].tint });
    expect([bald.x, bald.y]).toEqual([female.x, female.y]);

    // Long hair, then the legacy look (a null appearance): today's layers and the colours of its id.
    await setLook({ body: 'male', hair: 'long', skin: 2, hairColor: 5, cloth: 7 });
    expect((await drawn()).layers).toEqual(['body', 'cloth', 'hair-long', 'accent', ...GEAR, 'held']);
    await setLook(null);
    const legacy = await drawn();
    expect(legacy.layers).toEqual(['body', 'cloth', 'hair', 'accent', ...GEAR, 'held']);
    expect(legacy.tint).toEqual(tintFor(subject.id));
    // An actor cached before the look existed has no key at all: the legacy look too.
    await page.evaluate(id => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, actors: world.actors.map(a => { if (a.gladiatorId !== id) return a; const { appearance: _look, ...old } = a; return old as typeof a; }) });
    }, subject.id);
    expect((await drawn()).layers).toEqual(legacy.layers);
    // Everyone else kept the look they had.
    const others = (await campState(page)).actors.filter(a => a.kind === 'player' && a.id !== subject.id);
    expect(others.map(a => [a.id, a.layers])).toEqual(players.filter(a => a.id !== subject.id).map(a => [a.id, a.layers]));
  });

  test('holds NPCs at their posts and torches steady with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    const npcs = async () => (await campState(page)).actors.filter(a => a.kind === 'npc').map(a => ({ id: a.id, x: a.x, y: a.y, action: a.action }));
    expect((await campState(page)).reducedMotion).toBe(true);
    const first = await npcs();
    const torch = (await campState(page)).lighting.torchAlpha;
    await page.waitForTimeout(1500);
    expect(await npcs()).toEqual(first);
    expect(first.every(n => n.action !== 'walk')).toBe(true);
    expect((await campState(page)).lighting.torchAlpha).toBe(torch);
    // Task 11b: a sleeper's ZzZ holds still too, all three letters drawn.
    const sleeper = (await campState(page)).actors.find(a => a.kind === 'player' && a.action === 'sleep')!;
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: sleeper.x, y: sleeper.y });
    await nextFrames(page);
    const zzz = async () => (await campState(page)).actors.find(a => a.id === sleeper.id)!.zzz;
    const still = await zzz();
    expect(still.map(z => [z.glyph, z.alpha])).toEqual([['Z', 1], ['z', 1], ['Z', 1]]);
    await page.waitForTimeout(800);
    expect(await zzz()).toEqual(still);
  });

  test('re-entering the game keeps one canvas and the camera still responds', async ({ page }) => {
    // The camp has no link away from itself (since Task 13.8 even the Results samples open over it), so it is entered
    // from a replay page's Back to camp link, left with the browser's Back and re-entered with Forward, each a
    // navigation inside the one document.
    await page.goto(`/replay/?mode=fixture&activity=${REPLAY_FIXTURES.pvp.activityId}`);
    await page.getByRole('link', { name: 'Back to camp' }).click();
    await page.waitForURL(url => url.pathname === '/game/');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    expect(await page.evaluate(() => window.__cloudiatorCamp!.canvases())).toBe(1);
    const listeners = await page.evaluate(() => window.__cloudiatorCamp!.listeners());
    await page.goBack();
    await page.waitForURL(url => url.pathname === '/replay/');
    await page.goForward();
    await page.waitForURL(url => url.pathname === '/game/');
    await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
    expect(await page.evaluate(() => window.__cloudiatorCamp!.canvases())).toBe(1);
    expect(await page.evaluate(() => window.__cloudiatorCamp!.listeners())).toBe(listeners);
    await zoomInStep(page);
    expect((await campState(page)).camera.zoom).toBeCloseTo(1.25, 5);
  });

  /**
   * Opaque pixels of one ground decal (the yard, the dust, the Arena forecourt) with no prop drawn over them, and the colour each
   * should show: `matched` counts those a screenshot of the camp shows in that colour (under the light the camp has now).
   */
  async function decalPixelsShown(page: Page) {
    const free = (wx: number, wy: number) => campMap.props.every(p => {
      const f = propFrames[p.frame];
      const a = worldToScreen(p.x, p.y);
      const x = Math.round(wx - (a.x - f.anchorPx.x)), y = Math.round(wy - (a.y - f.anchorPx.y));
      return x < 0 || y < 0 || x >= f.frame.w || y >= f.frame.h || propsImage.rgba[((f.frame.y + y) * propsImage.width + f.frame.x + x) * 4 + 3] === 0;
    });
    let best: { x: number; y: number; colour: number[] }[] = [];
    for (const d of campMap.groundDecals.filter(g => /^(meadow-yard|meadow-dust|arena-forecourt)$/.test(g.frame))) {
      const f = propFrames[d.frame];
      const a = worldToScreen(d.x, d.y);
      const points: typeof best = [];
      for (let fy = 4; fy < f.frame.h - 4; fy += 6) for (let fx = 4; fx < f.frame.w - 4; fx += 6) {
        const at = ((f.frame.y + fy) * propsImage.width + f.frame.x + fx) * 4;
        if (propsImage.rgba[at + 3] !== 255) continue;
        const wx = a.x - f.anchorPx.x + fx, wy = a.y - f.anchorPx.y + fy;
        if (free(wx, wy)) points.push({ x: wx, y: wy, colour: [propsImage.rgba[at], propsImage.rgba[at + 1], propsImage.rgba[at + 2]] });
      }
      if (points.length > best.length) best = points;
    }
    // One view holds them: the camera on the middle of the decal's free points, at zoom 1 (one art px a screen px).
    const mid = { x: (Math.min(...best.map(b => b.x)) + Math.max(...best.map(b => b.x))) / 2, y: (Math.min(...best.map(b => b.y)) + Math.max(...best.map(b => b.y))) / 2 };
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn((x / 32 + y / 16) / 2, (y / 16 - x / 32) / 2, 1), mid);
    await nextFrames(page);
    const { camera, lighting, actors } = await campState(page);
    const shot = decodePng(await page.locator('canvas').screenshot());
    // A phone's screenshot has the device's pixel ratio over the canvas's CSS px.
    const ratio = shot.width / (await page.locator('canvas').boundingBox())!.width;
    const mix = (base: number, tint: number) => base * (1 - lighting.overlayAlpha) + tint * lighting.overlayAlpha;
    let total = 0, matched = 0;
    for (const b of best) {
      const x = Math.round((b.x - camera.worldView.x) * camera.zoom * ratio), y = Math.round((b.y - camera.worldView.y) * camera.zoom * ratio);
      if (x < 0 || y < 0 || x >= shot.width || y >= shot.height) continue;
      // Nobody stands there (a body reaches 46 px up and 13 px either side of the feet).
      if (actors.some(a => { const f = worldToScreen(a.x, a.y); return Math.abs(f.x - b.x) < 16 && b.y > f.y - 50 && b.y < f.y + 6; })) continue;
      total += 1;
      const want = [16, 8, 0].map((shift, i) => mix(b.colour[i], (lighting.overlayColor >> shift) & 255));
      if (want.every((w, i) => Math.abs(w - shot.rgba[(y * shot.width + x) * 4 + i]) <= 4)) matched += 1;
    }
    return { total, matched };
  }

  test('repaints the baked ground after the WebGL context is lost and restored', async ({ page }) => {
    await openCamp(page);
    await page.evaluate(() => window.__cloudiatorCamp!.freezeClock(window.__cloudiatorCamp!.world()!.serverNowMs));
    await nextFrames(page);
    // The decals are drawn into the baked ground: a ground decal's pixels show in its colour before the loss, and again after it.
    const drawn = await decalPixelsShown(page);
    expect(drawn.total, 'free decal pixels to look at').toBeGreaterThanOrEqual(20);
    expect(drawn.matched / drawn.total, `${JSON.stringify(drawn)} decal pixels drawn`).toBeGreaterThan(0.6);
    const canvas = page.locator('canvas');
    const before = decodePng(await canvas.screenshot());
    await page.evaluate(async () => {
      const gl = (document.querySelector('canvas')!.getContext('webgl2') ?? document.querySelector('canvas')!.getContext('webgl'))!;
      const ext = gl.getExtension('WEBGL_lose_context')!;
      ext.loseContext();
      await new Promise(resolve => setTimeout(resolve, 300));
      ext.restoreContext();
      await new Promise(resolve => setTimeout(resolve, 600));
    });
    await nextFrames(page);
    const after = decodePng(await canvas.screenshot());
    expect([after.width, after.height]).toEqual([before.width, before.height]);
    let differing = 0;
    for (let i = 0; i < before.rgba.length; i += 4) {
      if (Math.abs(before.rgba[i] - after.rgba[i]) + Math.abs(before.rgba[i + 1] - after.rgba[i + 1]) + Math.abs(before.rgba[i + 2] - after.rgba[i + 2]) > 24) differing += 1;
    }
    expect(differing / (before.width * before.height)).toBeLessThan(0.02);
    const restored = await decalPixelsShown(page);
    expect(restored.matched / restored.total, `${JSON.stringify(restored)} decal pixels drawn again`).toBeGreaterThan(0.6);
  });

  test('keeps management usable when the camp art cannot load', async ({ page }) => {
    await page.route('**/assets/**/*.png', route => route.abort());
    await page.goto('/game/?mode=fixture');
    await expect(page.getByText(/camp art could not load/)).toBeVisible({ timeout: 30_000 });
    await revealRail(page);
    await expect(page.getByRole('button', { name: 'Schedule', exact: true })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Zoom in' })).toHaveCount(0);
  });

  test('explains the missing camp and keeps management usable without WebGL', async ({ page }) => {
    await page.addInitScript(() => {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...args: unknown[]) {
        return /webgl/.test(type) ? null : (original as (...a: unknown[]) => RenderingContext | null).call(this, type, ...args);
      } as typeof original;
    });
    await page.goto('/game/?mode=fixture');
    await expect(page.getByText(/needs WebGL/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel('Camp view unavailable')).toBeVisible();
    await revealRail(page);
    await expect(page.getByRole('button', { name: 'Schedule', exact: true })).toBeEnabled();
  });
});

// Patch 1.7: a worn title in gold over the name in the camp (spec "Where a title shows").
// Patch 2.0.6: some idle gladiators stroll between the campfire, the dummies and the stalls (src/game/stroll.ts).
test.describe('strollers on the camp paths', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');
  const map = readJson('public/assets/camp/map.json') as MapData;
  /** The clock is held, so the slot need not be today's: every run sees the same camp. */
  const FIRST_SLOT = 373_248;
  const solid = new Set(map.props.filter(p => !p.walkable).flatMap(p => Array.from({ length: p.w * p.d }, (_, i) => `${p.x + (i % p.w)},${p.y + Math.floor(i / p.w)}`)));
  type Spot = { x: number; y: number; walking: boolean; action: string; stroll: readonly { x: number; y: number }[] | null };

  /** A camp of 50 idle gladiators, the owner with a dog among them, in a slot where the owner strolls; the clock is held at its start. */
  async function openStroll(page: Page) {
    await openCamp(page);
    const [owner] = await page.evaluate(() => window.__cloudiatorCamp!.world()!.actors);
    let slot = FIRST_SLOT;
    while (idlePlace(owner.gladiatorId, slot) !== 'stroll') slot += 1;
    const idle = { location: 'camp', activityId: null, activityStatus: 'idle' } as const;
    const crowd: PublicActor[] = [{ ...owner, ...idle, looks: { banner: null, pet: 'camp-dog' } }, ...createDemoWorld(slot * SLOT_MS, 49, 0).actors.map(a => ({ ...a, ...idle }))];
    await freeze(page, slot * SLOT_MS);
    await show(page, slot, crowd);
    return { ownerId: owner.gladiatorId, slot, crowd };
  }
  const freeze = (page: Page, ms: number) => page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), ms);
  const show = (page: Page, slot: number, actors: PublicActor[]) => page.evaluate(world => window.__cloudiatorCamp!.setWorld(world),
    { revision: `stroll-${slot}`, serverNowMs: slot * SLOT_MS, slotIndex: slot, actors });
  /** Where every gladiator is at each step of the held clock, drawn once per step. */
  const watch = (page: Page, from: number, to: number, stepMs: number) => page.evaluate(async ({ from, to, stepMs }) => {
    const samples: { ms: number; actors: Record<string, Spot> }[] = [];
    for (let ms = from; ms <= to; ms += stepMs) {
      window.__cloudiatorCamp!.freezeClock(ms);
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      samples.push({ ms, actors: Object.fromEntries(window.__cloudiatorCamp!.state()!.actors.filter(a => a.kind === 'player')
        .map(a => [a.id, { x: a.x, y: a.y, walking: a.walking, action: a.action, stroll: a.stroll }])) });
    }
    return samples;
  }, { from, to, stepMs });
  const plan = (id: string, stops: Spot['stroll'], slot: number, ms: number) => {
    const p = planNpcPosition(strollRoutine(id, stops!, slot * SLOT_MS, map), map, ms, STROLL_TILES_PER_SECOND);
    return { x: p.x, y: p.y, action: p.action };
  };
  /** The time in a slot the owner's stroll first leaves its first stop. */
  const setsOff = (id: string, stops: Spot['stroll'], slot: number) => slot * SLOT_MS + strollRoutine(id, stops!, slot * SLOT_MS, map).steps[0].durationMs;

  test('a stroller walks the paths, never over a prop, with its name, depth, dog, ring, camera and card', async ({ page }) => {
    const { ownerId, slot } = await openStroll(page);
    // Everyone has come in from the gate and the strollers have joined their walks: a stroll a quarter of an hour into the slot.
    await freeze(page, slot * SLOT_MS + 15 * 60_000);
    await nextFrames(page);
    const strollers = (await campState(page)).actors.filter(a => a.stroll);
    expect(strollers.map(a => a.id)).toContain(ownerId);
    expect(strollers.length).toBeGreaterThan(3);
    const owner = strollers.find(a => a.id === ownerId)!;
    const { periodMs } = strollRoutine(ownerId, owner.stroll!, slot * SLOT_MS, map);
    const rounds = Math.ceil((15 * 60_000) / periodMs);
    const leaves = setsOff(ownerId, owner.stroll, slot) + rounds * periodMs;

    // 30 seconds, as the owner sets off from its first stop.
    const samples = await watch(page, leaves - 5_000, leaves + 25_000, 1_000);
    for (const { id, name, stroll } of strollers) {
      const spots = samples.map(s => s.actors[id]);
      samples.forEach(({ ms }, i) => {
        const { x, y, action } = spots[i];
        const where = plan(id, stroll, slot, ms);
        expect([x, y].map(n => n.toFixed(4)), `${name} at ${ms}`).toEqual([where.x, where.y].map(n => n.toFixed(4)));
        expect(action, `${name} at ${ms}`).toBe(where.action);
        const tile = `${Math.floor(x)},${Math.floor(y)}`;
        expect(solid.has(tile), `${name} on a prop at ${tile}`).toBe(false);
        expect(map.walkable[Math.floor(y)][Math.floor(x)], `${name} at ${tile}`).toBe('1');
        if (i) expect(Math.hypot(x - spots[i - 1].x, y - spots[i - 1].y), `${name} at ${ms}`).toBeLessThanOrEqual(STROLL_TILES_PER_SECOND + 1e-6);
      });
    }
    const path = samples.map(s => s.actors[ownerId]);
    expect(Math.hypot(path.at(-1)!.x - path[0].x, path.at(-1)!.y - path[0].y)).toBeGreaterThan(3);
    expect([path[0].action, path.at(-1)!.action]).toEqual(['idle', 'walk']);

    // Mid-walk, followed: everything that marks a gladiator is where it is now.
    await page.evaluate(({ id, at }) => {
      window.__cloudiatorCamp!.centerOn(at.x, at.y, 2);
      window.__cloudiatorCamp!.emit('follow-character', { gladiatorId: id });
    }, { id: ownerId, at: path[0] });
    const feetOf = (a: { x: number; y: number }) => worldToScreen(a.x, a.y);
    for (const ms of [leaves + 8_000, leaves + 14_000]) {
      await freeze(page, ms);
      await expect.poll(async () => { const s = await campState(page), at = feetOf(s.actors.find(a => a.id === ownerId)!); return Math.hypot(s.camera.centerX - at.x, s.camera.centerY - (at.y - 24)); }).toBeLessThan(2);
      const state = await campState(page);
      const walker = state.actors.find(a => a.id === ownerId)!;
      const feet = feetOf(walker);
      expect([walker.action, walker.walking]).toEqual(['walk', false]);
      expect(walker.frame).toMatch(/walk/);
      expect(walker.depth).toBeCloseTo(feet.y, 3);
      expect(walker.plates[0].x + walker.plates[0].width / 2).toBeCloseTo(feet.x, 0);
      expect(state.ring!.x).toBeCloseTo(feet.x, 3);
      const dog = state.pets.find(p => p.ownerId === ownerId)!;
      expect(dog.action).toBe('walk');
      expect(Math.hypot(dog.x - walker.x, dog.y - walker.y)).toBeCloseTo(0.6, 1);
    }
    // A tap on it opens its card. The walk may pass behind a building, which fades but takes the tap (the home opens), as for
    // anyone behind it: so the tap waits for a moment in the open, still mid-walk.
    let open: number | null = null;
    for (let ms = leaves + 5_000; ms < leaves + 60_000 && open === null; ms += 1_000) {
      if (plan(ownerId, owner.stroll, slot, ms).action !== 'walk') continue;
      await freeze(page, ms);
      await nextFrames(page);
      if ((await campState(page)).faded.length === 0) open = ms;
    }
    expect(open, 'the walk comes out in the open').not.toBeNull();
    await page.evaluate(() => window.__cloudiatorCamp!.emit('follow-character', { gladiatorId: null }));
    const walker = (await campState(page)).actors.find(a => a.id === ownerId)!;
    expect(walker.action).toBe('walk');
    await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), { x: walker.x, y: walker.y });
    await nextFrames(page);
    const box = (await page.locator('canvas').boundingBox())!;
    const at = (await page.evaluate(id => window.__cloudiatorCamp!.screenOf(id), ownerId))!;
    await page.mouse.click(box.x + at.x, box.y + at.y - 16);
    await expect(page.getByRole('dialog', { name: 'Profile: Aster', exact: true })).toBeVisible();
    expect((await campState(page)).selected).toBe(ownerId);
  });

  test('a new slot sends strollers on from where they are, mid-walk too, with no jump', async ({ page }) => {
    test.slow();
    const { slot, crowd } = await openStroll(page);
    const change = (slot + 1) * SLOT_MS;
    const [before] = await watch(page, change - 250, change - 250, 1);
    const strolled = Object.entries(before.actors).filter(([, a]) => a.stroll);
    const midWalk = strolled.filter(([, a]) => a.action === 'walk' && (Math.abs(a.x % 1 - 0.5) > 0.1 || Math.abs(a.y % 1 - 0.5) > 0.1));
    expect(midWalk.length).toBeGreaterThan(0);
    await freeze(page, change);
    await show(page, slot + 1, crowd);
    const samples = [before, ...await watch(page, change, change + 90_000, 500)];
    for (const [i, { ms, actors }] of samples.entries()) {
      if (!i) continue;
      const previous = samples[i - 1];
      for (const [id, a] of Object.entries(actors)) {
        const from = previous.actors[id];
        // Nobody covers more ground than the walk speed allows (1 tile a second).
        expect(Math.hypot(a.x - from.x, a.y - from.y), `${id} at +${ms - change} ms`).toBeLessThanOrEqual((ms - previous.ms) / 1000 + 1e-6);
      }
    }
    const last = samples.at(-1)!;
    const strollers = Object.entries(last.actors).filter(([, a]) => a.stroll);
    expect(strollers.length).toBeGreaterThan(0);
    // Those who strolled before went on: to the new slot's walk, or to the place they were given.
    for (const [id] of midWalk) expect(Math.hypot(last.actors[id].x - before.actors[id].x, last.actors[id].y - before.actors[id].y), id).toBeGreaterThan(0.1);
    // By now every stroller is on its new slot's walk, where its plan has it.
    const later = change + 10 * 60_000;
    const [settled] = await watch(page, later, later, 1);
    for (const [id, a] of strollers) {
      const where = plan(id, a.stroll, slot + 1, later);
      expect([settled.actors[id].x, settled.actors[id].y].map(n => n.toFixed(4)), id).toEqual([where.x, where.y].map(n => n.toFixed(4)));
    }
  });

  test('stands at its first stop with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { slot } = await openStroll(page);
    const samples = await watch(page, slot * SLOT_MS, slot * SLOT_MS + 90_000, 15_000);
    const strollers = Object.entries(samples[0].actors).filter(([, a]) => a.stroll);
    expect(strollers.length).toBeGreaterThan(3);
    for (const { ms, actors } of samples) for (const [id, { stroll }] of strollers) {
      const { x, y, action, walking } = actors[id];
      expect({ x, y, action, walking }, `${id} at ${ms}`).toEqual({ x: stroll![0].x + 0.5, y: stroll![0].y + 0.5, action: 'idle', walking: false });
    }
  });
});

test.describe('worn titles in the camp', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');

  const TITLES: Record<string, string> = {
    Atticus: 'Pathfinder', Brennus: 'Tiro', Eira: 'Invictus', Jovan: 'Crowd-Pleaser', Mira: 'Collector', Pax: 'Bloodied',
    Quintus: 'Trailblazer', Wren: 'Rare Find', Xanthe: 'Victor', Octavia: 'Lion of the Arena',
  };
  type Box = { x: number; y: number; width: number; height: number };
  const closeUpOn = async (page: Page, name: string, zoom: number) => {
    const actor = (await campState(page)).actors.find(a => a.kind === 'player' && a.name === name)!;
    await page.evaluate(({ x, y, z }) => window.__cloudiatorCamp!.centerOn(x, y, z), { x: actor.x, y: actor.y, z: zoom });
    await nextFrames(page);
    return (await campState(page)).actors.find(a => a.id === actor.id)!;
  };

  test('shows titles over the names when close', async ({ page }) => {
    await openCamp(page);
    for (const [name, text] of Object.entries(TITLES)) {
      const actor = await closeUpOn(page, name, 2.4);
      expect(actor.visible, `${name} is in camp`).toBe(true);
      expect(actor.title, `${name} has a title`).toMatchObject({ text, visible: true });
      const nameBox = actor.plates[0];
      const box = actor.title!.box as Box;
      expect(box.y + box.height, `${name}'s title ends where the name starts`).toBeCloseTo(nameBox.y, 0);
      expect(box.x + box.width / 2, `${name}'s title is centred over the name`).toBeCloseTo(nameBox.x + nameBox.width / 2, 0);
    }
    expect((await closeUpOn(page, 'Ilaria', 2.4)).title).toBeNull();
  });

  test('never moves the name', async ({ page }) => {
    // Reduced motion: nobody walks, so the actor's feet and its name stay put between the two reads.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await openCamp(page);
    // Where the name's box sits relative to the actor's feet: bottom edge and centre, in world px.
    const nameOffsets = async (stripTitles: boolean) => {
      await page.evaluate(strip => {
        const hook = window.__cloudiatorCamp!;
        const world = hook.world()!;
        hook.setWorld({ ...world, revision: `titles-${strip}`, actors: world.actors.map(a => { const { title: _title, ...rest } = a; return strip ? rest : { ...a }; }) as typeof world.actors });
      }, stripTitles);
      const out: Record<string, { bottom: number; centre: number; height: number }> = {};
      for (const name of Object.keys(TITLES)) {
        const actor = await closeUpOn(page, name, 2.4);
        const feet = worldToScreen(actor.x, actor.y);
        const box = actor.plates[0];
        out[name] = { bottom: box.y + box.height - feet.y, centre: box.x + box.width / 2 - feet.x, height: box.height };
        expect(actor.title === null, `${name} title ${stripTitles ? 'stripped' : 'kept'}`).toBe(stripTitles);
      }
      return out;
    };
    const withTitles = await nameOffsets(false);
    const without = await nameOffsets(true);
    for (const name of Object.keys(TITLES)) {
      expect(without[name].bottom, `${name}'s name bottom`).toBeCloseTo(withTitles[name].bottom, 1);
      expect(without[name].centre, `${name}'s name centre`).toBeCloseTo(withTitles[name].centre, 1);
      expect(without[name].height, `${name}'s name height`).toBeCloseTo(withTitles[name].height, 1);
    }
  });

  test("shows only the followed gladiator's title at medium zoom", async ({ page }) => {
    await openCamp(page);
    const ids = await page.evaluate(() => Object.fromEntries(window.__cloudiatorCamp!.world()!.actors.map(a => [a.name, a.gladiatorId])));
    await page.evaluate(() => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, revision: 'titles-follow', actors: world.actors.map(a => a.name === 'Aster' ? { ...a, title: 'founder' } : a) });
    });
    // Close up on Atticus (a crowd gladiator both in camp and titled) at 1.6, then follow him: his title shows, a neighbour's does not.
    await closeUpOn(page, 'Atticus', 1.6);
    await page.evaluate(id => window.__cloudiatorCamp!.emit('follow-character', { gladiatorId: id }), ids.Atticus);
    await nextFrames(page);
    const state = await campState(page);
    expect(state.camera.zoom).toBeCloseTo(1.6, 1);
    expect(state.following).toBe(ids.Atticus);
    const byName = (n: string) => state.actors.find(a => a.name === n)!;
    expect(byName('Atticus').plates.length, 'the name shows').toBeGreaterThan(0);
    expect(byName('Atticus').title).toMatchObject({ text: 'Pathfinder', visible: true });
    // Everyone else with a title in view shows the name but not the title.
    const others = state.actors.filter(a => a.kind === 'player' && a.id !== ids.Atticus && a.plates.length > 0);
    expect(others.length, 'other names show at 1.6').toBeGreaterThan(0);
    for (const a of others) expect(a.title?.visible ?? false, `${a.name}'s title is hidden`).toBe(false);
  });

  test('keeps no title at zoom 1', async ({ page }) => {
    await openCamp(page);
    await page.evaluate(() => window.__cloudiatorCamp!.emit('follow-character', { gladiatorId: null }));
    await page.evaluate(() => { const h = window.__cloudiatorCamp!; const c = h.state()!.camera; h.centerOn(c.centerX, c.centerY, 1); });
    await nextFrames(page);
    const state = await campState(page);
    expect(state.camera.zoom).toBeCloseTo(1, 1);
    expect(state.following).toBeNull();
    expect(state.selected).toBeNull();
    expect(state.actors.filter(a => a.title?.visible)).toEqual([]);
  });

  test('keeps the NEW tag above the title and the title above the name', async ({ page }) => {
    await openCamp(page);
    // Every new Founder is also NEW: a titled crowd gladiator arrives at the gate.
    await page.evaluate(() => {
      const hook = window.__cloudiatorCamp!;
      const world = hook.world()!;
      hook.setWorld({ ...world, revision: 'titles-new', actors: world.actors.map(a => a.name === 'Atticus' ? { ...a, location: 'orientation' as const, resting: false, title: 'founder' } : a) });
    });
    await nextFrames(page);
    const actor = await closeUpOn(page, 'Atticus', 2.4);
    expect(actor.marker).toBe('NEW');
    expect(actor.title).toMatchObject({ text: 'Founder', visible: true });
    const [name, tag] = actor.plates;
    const title = actor.title!.box as Box;
    expect(actor.plates).toHaveLength(2);
    // Name at the bottom, the title directly above it, the tag over the title: no two touch.
    expect(title.y + title.height).toBeCloseTo(name.y, 0);
    expect(tag.y + tag.height, 'the tag ends where the title starts').toBeLessThanOrEqual(title.y + 0.5);
    expect(tag.y + tag.height, 'one line above the title').toBeGreaterThan(title.y - title.height);
  });
});
