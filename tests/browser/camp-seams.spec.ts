// 2.0.6 (filming follow-up 6): the Arena is one drawing cut into props along straight vertical edges. Between whole zoom steps, and with
// the camera between whole pixels, a faint dark line ran down the floor wherever two pieces meet (src/game/prop-joins.ts says why).
import { expect, test, type Page } from './fixtures';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { ZOOM_LIMITS, ZOOM_STEP } from '../../src/game/camera';
import { screenToWorld } from '../../src/game/iso';
import { SLOT_MS } from '../../src/game/lighting';
import { EXPEDITION_FIXTURES } from '../fixtures/expedition-ids';
import { campReady } from './shell-helpers';
import { columnStep, type Shot } from './seams';
import { captureTaskShot } from './task-shots';

const production = process.env.PLAYWRIGHT_STATIC === 'true';

/** World x of the joins between the pieces that carry the floor, and the rows (world y) that are open floor at each of them. */
const JOINS = [-208, -113, 0, 113, 208];
const FLOOR = { top: 645, bottom: 755 };
/** The levels of the wheel and the buttons inside the limits, both limits, and a pinch's in-between (the film's 0.92). */
const LEVELS = [-2, -1, 0, 1, 2, 3, 4].map(level => ZOOM_STEP ** level);
const ZOOMS = [ZOOM_LIMITS.min, ...LEVELS, 0.92, ZOOM_LIMITS.max];
/** Luminance steps (of 255) one column of sand has anyway (up to 5 at the smallest zoom). The lines measured 8 to 23, the joined floor under 2. */
const UNSEEN = 4;

const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/** Puts the camera so that world x `join` falls in the middle of a canvas pixel: where a line is strongest. */
async function lookAt(page: Page, join: number, zoom: number) {
  const width = await page.locator('canvas').evaluate((canvas: HTMLCanvasElement) => canvas.width);
  const x = join + (width / 2 - (Math.floor(width / 2) + 0.5)) / zoom;
  const tile = screenToWorld(x, (FLOOR.top + FLOOR.bottom) / 2);
  await page.evaluate(([x, y, z]) => window.__cloudiatorCamp!.centerOn(x, y, z), [tile.x, tile.y, zoom] as const);
  await nextFrames(page);
}

/** The canvas column over each join and how far it stands out from its neighbours, as `camera` shows the floor now. */
async function stepsOver(page: Page, camera: { zoom: number; worldView: { x: number; y: number } }, joins: readonly number[]) {
  const shot = decodePng(await page.locator('canvas').screenshot()) as Shot;
  const ratio = shot.width / (await page.locator('canvas').boundingBox())!.width;
  const [top, bottom] = [FLOOR.top, FLOOR.bottom].map(y => (y - camera.worldView.y) * camera.zoom);
  return joins.map(join => {
    const column = Math.floor((join - camera.worldView.x) * camera.zoom);
    expect(column > 2 && column * ratio < shot.width - 3 * ratio && top >= 0 && bottom * ratio <= shot.height, `the floor at ${join} is in view`).toBe(true);
    return { join, step: Math.round(columnStep(shot, column, top, bottom, ratio) * 10) / 10 };
  });
}

/** The steps the eye finds, by `zoom join`, with the camera put on each join at each zoom. */
async function linesAt(page: Page, zooms: readonly number[], joins: readonly number[]) {
  const lines: Record<string, number> = {};
  for (const zoom of zooms) for (const join of joins) {
    await lookAt(page, join, zoom);
    const { camera } = await page.evaluate(() => window.__cloudiatorCamp!.state()!);
    const [{ step }] = await stepsOver(page, camera, [join]);
    if (Math.abs(step) > UNSEEN) lines[`${zoom.toFixed(2)} at ${join}`] = step;
  }
  return lines;
}

test.describe('the Arena floor in a trip replay', () => {
  test.skip(production, 'The trip replay is opened from the fixture preview only.');

  test('shows no line where its pieces meet', async ({ page }) => {
    // The camp's chapters of a replay draw the same map through src/game/map-layer.ts. No hook puts that camera: the keys walk it there.
    await page.goto(`/expedition/?mode=fixture&activity=${EXPEDITION_FIXTURES.woodland.activityId}&play=trip`);
    await page.waitForFunction(() => window.__cloudiatorExpeditionScene?.map() === 'camp' && window.__cloudiatorExpeditionScene.camp()?.ready === true, null, { timeout: 45_000 });
    const camera = () => page.evaluate(() => { const { zoom, worldView } = window.__cloudiatorExpeditionScene!.camp()!; return { zoom, worldView }; });
    await page.getByRole('application').focus();
    const press = async (key: string) => { await page.keyboard.press(key); await nextFrames(page); };
    for (let i = 0; i < 8 && (await camera()).zoom >= 1; i += 1) await press('-');
    const centre = async () => { const { worldView: v } = await camera(); return { x: v.x + v.width / 2, y: v.y + v.height / 2 }; };
    for (let i = 0; i < 24 && (await centre()).x > 40; i += 1) await press('ArrowLeft');
    for (let i = 0; i < 24 && (await centre()).y > (FLOOR.top + FLOOR.bottom) / 2 + 40; i += 1) await press('ArrowUp');
    const seen: number[] = [];
    // Three pans put the joins at different places between two pixels.
    for (const key of ['ArrowRight', 'ArrowLeft', '-']) {
      await press(key);
      const now = await camera();
      seen.push(now.zoom);
      const lines = (await stepsOver(page, now, [-113, 0, 113])).filter(({ step }) => Math.abs(step) > UNSEEN);
      expect(lines, `zoom ${now.zoom}`).toEqual([]);
    }
    expect(seen.map(zoom => Math.round(zoom * 100) / 100)).toEqual([0.8, 0.8, 0.64]);
  });
});

test.describe('the Arena floor', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');

  test.beforeEach(async ({ page }) => {
    await page.goto('/game/?mode=fixture'); await campReady(page);
    // An empty floor, so nobody stands on a join, in the afternoon's light: the clearest one, so a line would show most.
    await page.evaluate(slotMs => {
      const camp = window.__cloudiatorCamp!; const world = camp.world()!;
      camp.setWorld({ ...world, actors: [] });
      const slot = Math.floor(world.serverNowMs / slotMs);
      camp.freezeClock((slot - (slot % 3) + 1) * slotMs + 1_200_000);
    }, SLOT_MS);
  });

  test('shows no line where its pieces meet, at every zoom', async ({ page }) => {
    test.setTimeout(90_000); // About 50 screenshots: half a minute without a graphics card.
    expect(await linesAt(page, ZOOMS, JOINS)).toEqual({});
  });

  test('shows no line after the WebGL context is lost and restored', async ({ page }) => {
    await page.evaluate(async () => {
      const canvas = document.querySelector('canvas')!;
      const lost = (canvas.getContext('webgl2') ?? canvas.getContext('webgl'))!.getExtension('WEBGL_lose_context')!;
      lost.loseContext();
      await new Promise(resolve => setTimeout(resolve, 300));
      lost.restoreContext();
      await new Promise(resolve => setTimeout(resolve, 600));
    });
    expect(await linesAt(page, [0.8, 1.5625], [-113, 0])).toEqual({});
  });

  test('task shots of the floor at the three film zooms', async ({ page }, info) => {
    test.skip(!process.env.TASK_SHOTS || info.project.name !== 'desktop', 'Captures are written only when TASK_SHOTS names a folder.');
    for (const zoom of ['0.8', '0.92', '1.0']) {
      await lookAt(page, 0, Number(zoom));
      await captureTaskShot(page, `arena-floor-${zoom}.png`);
    }
  });
});
