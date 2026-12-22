// 2.0.6 (src/game/map-backdrops.ts): what a map scene's canvas shows outside the map's diamond, for the expedition, dungeon and trip
// replay specs. The colors are read from the drawn canvas, never from a style or a setter.
import { decodePng } from '../../assets/source/tools/png.mjs';
import { lightingAt } from '../../src/game/lighting';
import { expect, type Page } from './fixtures';
import type { Shot } from './seams';

const channels = (color: number) => [16, 8, 0].map(shift => (color >> shift) & 255);
const nextFrames = (page: Page) => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));

/** `color` as a style sheet's computed value. */
export const cssRgb = (color: number) => `rgb(${channels(color).join(', ')})`;

/** `color` under the light of the time of day, which the scene draws over the map and everything around it. */
export function lit(color: number, displayNowMs: number): number {
  const { overlayColor, overlayAlpha } = lightingAt(displayNowMs);
  const over = channels(overlayColor);
  return channels(color).reduce((all, value, i) => all * 256 + Math.round(value * (1 - overlayAlpha) + over[i] * overlayAlpha), 0);
}

/** Pans with the arrow keys, as a player does, until the camera stops in the top left corner of the map's bounds: no ground is near it. */
export async function panToCorner(page: Page, centre: () => Promise<{ x: number; y: number }>): Promise<void> {
  await page.getByRole('application').focus();
  let last = { x: NaN, y: NaN };
  for (let i = 0; i < 12; i += 1) {
    const now = await centre();
    if (now.x === last.x && now.y === last.y) return;
    last = now;
    for (let press = 0; press < 12; press += 1) { await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowUp'); }
    await nextFrames(page);
  }
  throw new Error('the camera never reached the corner');
}

/** Expects `color` on the canvas by its left edge, below the status line. Blending rounds a channel, so it may be 2 of 255 off. */
export async function expectOutside(page: Page, color: number, about: string): Promise<void> {
  await expect(async () => {
    const canvas = page.locator('canvas');
    const shot = decodePng(await canvas.screenshot()) as Shot;
    const ratio = shot.width / (await canvas.boundingBox())!.width;
    const at = (Math.floor(60 * ratio) * shot.width + Math.floor(24 * ratio)) * 4;
    const drawn = [...shot.rgba.slice(at, at + 3)], wanted = channels(color);
    expect(Math.max(...drawn.map((value, i) => Math.abs(value - wanted[i]))), `${about}: drew ${drawn}, wanted ${wanted}`).toBeLessThanOrEqual(2);
  }).toPass({ timeout: 10_000 });
}
