import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './fixtures';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { CRATER_FROM_MS } from '../../src/game/crater-gate';
import { worldToScreen } from '../../src/game/iso';
import { NPC_ROUTINES, planNpcPosition } from '../../src/game/npcs';
import type { MapData } from '../../src/game/assets';
import { touchLayout } from './shell-helpers';

// 2.0.9: the prop behind a clock and the dialog it opens. The fixture preview's clock is months short of the moment, so each
// case freezes it where it needs it (a frozen clock counts as synced with the server).
test.skip(process.env.PLAYWRIGHT_STATIC === 'true', 'The camp harness runs on the fixture preview only.');

const LINK = 'https://youtube.com/shorts/qA04OEKK_hY';
const LINE = 'Something fell here at night.';
const readJson = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const map = readJson('public/assets/camp/map.json') as unknown as MapData;
const frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } }> = readJson('public/assets/camp/props.json').frames;
const image: { width: number; rgba: Uint8Array } = decodePng(readFileSync(`public/assets/${readJson('public/assets/manifest.json').atlases['camp-props'].image}`));
/** The middle of the prop's 3 x 3 footprint, in tiles and in world pixels. */
const CENTRE = { x: 35.5, y: 38.5 };
const PIT = worldToScreen(CENTRE.x, CENTRE.y);
/** Whether every frame of the prop draws a pixel at this world point. */
function onCrater(x: number, y: number): boolean {
  const corner = worldToScreen(34, 37);
  return [0, 1, 2, 3].every(n => {
    const f = frames[`crater-closed/${n}`];
    const px = Math.floor(x - corner.x + f.anchorPx.x), py = Math.floor(y - corner.y + f.anchorPx.y);
    return px >= 0 && py >= 0 && px < f.frame.w && py < f.frame.h && image.rgba[((f.frame.y + py) * image.width + f.frame.x + px) * 4 + 3] > 0;
  });
}

const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
const state = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.state()!);
const shown = (page: Page) => page.evaluate(() => window.__cloudiatorCamp!.props().some(prop => prop.id === 'crater-closed-0@34,37'));
const dialog = (page: Page) => page.getByRole('dialog', { name: LINE, exact: true });

async function openCamp(page: Page, ms: number) {
  // The phone case is 360 px wide, the narrowest the game is laid out for.
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/game/?mode=fixture');
  await page.waitForFunction(() => window.__cloudiatorCamp?.state()?.ready === true, null, { timeout: 45_000 });
  await page.evaluate(at => window.__cloudiatorCamp!.freezeClock(at), ms);
  await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 2), CENTRE);
  await nextFrames(page);
}

/** A click, or a tap on a phone, at a world point of the camp. */
async function press(page: Page, world: { x: number; y: number }) {
  const { camera } = await state(page);
  const box = (await page.locator('canvas').boundingBox())!;
  const x = box.x + (world.x - camera.worldView.x) * camera.zoom, y = box.y + (world.y - camera.worldView.y) * camera.zoom;
  expect(await page.evaluate(at => document.elementFromPoint(at.x, at.y)?.tagName, { x, y }), 'the camp is what is pressed').toBe('CANVAS');
  if (await touchLayout(page)) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await nextFrames(page);
}

test('after the moment the prop shows and asks before opening the reel', async ({ page, context }, testInfo) => {
  await context.route('https://youtube.com/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>reel</title>' }));
  await openCamp(page, CRATER_FROM_MS);
  await expect.poll(() => shown(page)).toBe(true);
  expect(onCrater(PIT.x, PIT.y)).toBe(true);
  await press(page, PIT);
  await expect(dialog(page)).toBeVisible();
  const link = dialog(page).getByRole('link', { name: 'Watch on YouTube', exact: true });
  await expect(link).toHaveAttribute('href', LINK);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  const notNow = dialog(page).getByRole('button', { name: 'Not now', exact: true });
  for (const control of [notNow, link]) {
    await expect(control).toBeInViewport({ ratio: 1 });
    expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: testInfo.outputPath('camp-dialog.png') });
  // Tab stays in the dialog.
  await expect(notNow).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(link).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(notNow).toBeFocused();
  // The link opens outside the game, and the dialog closes behind it.
  const opened = context.waitForEvent('page');
  await link.click();
  const reel = await opened;
  await reel.waitForLoadState();
  expect(reel.url()).toBe(LINK);
  await reel.close();
  expect(new URL(page.url()).pathname).toBe('/game/');
  await expect(dialog(page)).toHaveCount(0);
  await press(page, PIT);
  await expect(dialog(page)).toBeVisible();
  await notNow.click();
  await expect(dialog(page)).toHaveCount(0);
  // The keyboard is back in the camp. The document itself may not hold the focus after the other tab, so the active element is read.
  await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest('#main'))).toBe(true);
  await press(page, PIT);
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
});

test('before the moment there is no prop and a click on its tile opens nothing', async ({ page }) => {
  await openCamp(page, CRATER_FROM_MS - 1000);
  expect(await shown(page)).toBe(false);
  await press(page, PIT);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('a figure drawn over the prop\'s edge wins the tap', async ({ page }) => {
  // A figure drawn over the prop wins the tap, as over the stalls. No gladiator's place reaches the footprint, so the figure is the
  // South Wall Patrol, who walks round it: 35.5 s into his round he is in front of it, head and shoulders over its edge.
  const patrol = NPC_ROUTINES.find(routine => routine.npcId === 'patrol-south')!;
  const round = Math.ceil(CRATER_FROM_MS / patrol.periodMs) * patrol.periodMs;
  const beside = round + 35_500;
  const at = planNpcPosition(patrol, map, beside);
  const feet = worldToScreen(at.x, at.y), edge = { x: feet.x - 8, y: feet.y - 40 };
  expect(onCrater(edge.x, edge.y), 'the point is on the prop\'s pixels').toBe(true);

  await openCamp(page, beside);
  await expect.poll(() => shown(page)).toBe(true);
  const guard = async () => (await state(page)).actors.find(actor => actor.id === 'npc:patrol-south')!;
  await expect.poll(async () => { const actor = await guard(); return [actor.x, actor.y]; }).toEqual([at.x, at.y]);
  await press(page, edge);
  // He is the one who answers: a camp NPC talks to a tap.
  expect((await state(page)).talk?.npcId).toBe('patrol-south');
  await expect(dialog(page)).toHaveCount(0);
  // With him gone, the same point is the prop's.
  await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), round);
  await expect.poll(async () => { const actor = await guard(); return Math.hypot(actor.x - at.x, actor.y - at.y); }).toBeGreaterThan(3);
  await press(page, edge);
  await expect(dialog(page)).toBeVisible();
});
