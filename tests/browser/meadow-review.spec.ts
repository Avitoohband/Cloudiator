// 2.0.4 Meadow camp, Task 8: review captures for Avi. With TASK_SHOTS set, writes game-<view>-<day|night>-<1280|360>.png (the five views at
// zoom 1, afternoon and evening) beside the mockup's own captures; without it the spec does nothing. Not a gate case.
import { expect, test } from './fixtures';
import { screenToWorld } from '../../src/game/iso';
import { SLOT_MS } from '../../src/game/lighting';
import { campReady, quietArrivals } from './shell-helpers';
import { captureTaskShot } from './task-shots';

const production = process.env.PLAYWRIGHT_STATIC === 'true';
const shots = process.env.TASK_SHOTS;

/** The preview's view centres in screen px: its `world.js` zones (Arena, Gate) and `meadow.js` meadowViews (Training, Quarters = rest, Market). */
const VIEWS = {
  arena: { x: 0, y: 701 },
  training: { x: -430, y: 448 },
  quarters: { x: -630, y: 870 },
  market: { x: 440, y: 429 },
  gate: { x: 586, y: 925 },
} as const;

test.describe('Meadow review captures', () => {
  test.skip(production, 'The camp harness runs on the fixture preview only.');
  test.skip(!shots, 'Captures are written only when TASK_SHOTS names a folder.');

  test('writes the five views by day and by night at the project width', async ({ page }, info) => {
    const size = info.project.name === 'mobile' ? { width: 360, height: 780 } : { width: 1280, height: 720 };
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' }); // still frames: arrivals sit at their places, nothing is mid-step
    await quietArrivals(page.context());
    await page.goto('/game/?mode=fixture'); await campReady(page);
    const base = await page.evaluate(() => window.__cloudiatorCamp!.world()!.serverNowMs);
    const slot = Math.floor(base / SLOT_MS);
    // Afternoon is the slot whose index mod 3 is 1, evening 2, twenty minutes in (as the evening case in camp.spec.ts).
    for (const [time, phase] of [['day', 1], ['night', 2]] as const) {
      await page.evaluate(ms => window.__cloudiatorCamp!.freezeClock(ms), (slot - (slot % 3) + phase) * SLOT_MS + 1_200_000);
      for (const [view, at] of Object.entries(VIEWS)) {
        const tile = screenToWorld(at.x, at.y);
        await page.evaluate(({ x, y }) => window.__cloudiatorCamp!.centerOn(x, y, 1), tile);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await page.waitForTimeout(500);
        const { camera } = await page.evaluate(() => window.__cloudiatorCamp!.state()!);
        expect(camera.zoom).toBe(1);
        await captureTaskShot(page, `game-${view}-${time}-${size.width}.png`);
      }
    }
  });
});
