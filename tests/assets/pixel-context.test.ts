// Meadow Task 2: the Node stand-in for the preview's Canvas 2D calls, the snap to the palette, the preview kit and the
// Meadow colours merged into the palette (without moving any existing art's colours).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createPixelContext, toPropCanvas } from '../../assets/source/tools/pixel-context.mjs';
import { ink, rndSeed, sprite, spriteFrame } from '../../assets/source/generators/meadow-kit.mjs';
import { SCHEDULE_INKS } from '../../assets/source/generators/schedule-cards.mjs';
import { MEADOW_COLOURS, PALETTE } from '../../assets/source/tools/palette.mjs';

type Context = ReturnType<typeof createPixelContext>;
/** The `x,y` of every pixel with any alpha, in row order. */
function setPixels(ctx: Context): string[] {
  const out: string[] = [];
  for (let y = 0; y < ctx.canvas.height; y += 1) {
    for (let x = 0; x < ctx.canvas.width; x += 1) if (ctx.rgba[(y * ctx.canvas.width + x) * 4 + 3]) out.push(`${x},${y}`);
  }
  return out;
}
const palette = PALETTE as Record<string, string>;
const hexOf = (c: ArrayLike<number>) => `#${[c[0], c[1], c[2]].map(v => v.toString(16).padStart(2, '0')).join('')}`;
/** Today's palette before the Meadow merge: 344 names, as `Object.entries` (names and hexes in order), hashed. */
const PRE_MEADOW = { count: 344, sha256: 'd9f787e3a8e5a49b7a55ee32f211abe5454d051100d2ab6ca272dfebb583115e' };

describe('pixel context (the Canvas 2D calls the Meadow preview uses)', () => {
  it('fills whole pixels with rounding and the transform stack', () => {
    const ctx = createPixelContext(8, 6);
    ctx.fillStyle = '#945433';
    ctx.save();
    ctx.translate(3, 2);
    ctx.fillRect(0, 0, 2, 1);
    ctx.restore();
    expect(setPixels(ctx)).toEqual(['3,2', '4,2']);

    // Rounded after the transform (2.6 → 3, 3.8 → 4; 1.4 → 1, 2.4 → 2), and restore() pops the translation and fill.
    const more = createPixelContext(8, 6);
    more.fillStyle = '#945433';
    more.save();
    more.translate(2.6, 1.4);
    more.fillStyle = '#ffffff';
    more.fillRect(0, 0, 1.2, 1);
    more.restore();
    expect(more.fillStyle).toBe('#945433');
    more.fillRect(0, 0, 1, 1);
    expect(setPixels(more)).toEqual(['0,0', '3,1']);
  });

  it('blends a translucent fill over an opaque one', () => {
    const ctx = createPixelContext(1, 1);
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = '#ffffff80';
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = ctx.rgba;
    for (const channel of [r, g, b]) expect(Math.abs(channel - 128)).toBeLessThanOrEqual(1);
    expect(a).toBe(255);
  });

  it('mirrors with scale(-1, 1)', () => {
    const ctx = createPixelContext(10, 1);
    ctx.fillStyle = '#945433';
    ctx.translate(10, 0);
    ctx.scale(-1, 1);
    ctx.fillRect(1, 0, 1, 1);
    expect(setPixels(ctx)).toEqual([`${10 - 2},0`]);
  });

  it('snaps to the palette and dithers soft alpha', () => {
    const ctx = createPixelContext(4, 1);
    for (const [x, alpha] of [[0, 'c8'], [1, '5a'], [2, '5a'], [3, '14']] as const) {
      ctx.fillStyle = `#945433${alpha}`; // alpha 200, 90, 90, 20
      ctx.fillRect(x, 0, 1, 1);
    }
    const canvas = toPropCanvas(ctx);
    expect(canvas.get(0, 0)).toBe('m-945433');
    expect(canvas.data[3]).toBe(255);
    const soft = [1, 2].filter(x => canvas.opaque(x, 0));
    expect(soft).toHaveLength(1);
    expect(canvas.get(soft[0], 0)).toBe('m-945433');
    expect(canvas.opaque(3, 0)).toBe(false);

    // Nearest by squared RGB distance; a tie goes to the earlier palette entry.
    const tie = createPixelContext(2, 1);
    tie.fillStyle = '#010101';
    tie.fillRect(0, 0, 1, 1);
    tie.fillStyle = '#0a0a0a';
    tie.fillRect(1, 0, 1, 1);
    const snapped = toPropCanvas(tie, { first: '#000000', second: '#020202', third: '#0b0b0b' });
    expect([hexOf(snapped.data.subarray(0, 3)), hexOf(snapped.data.subarray(4, 7))]).toEqual(['#000000', '#0b0b0b']);
  });
});

describe('Meadow kit (paint.js)', () => {
  it("reproduces the preview's random sequence", () => {
    let seed = 840;
    const lcg = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 4294967296;
    const rand = rndSeed(840);
    expect([rand(), rand(), rand()]).toEqual([lcg(), lcg(), lcg()]);
  });

  it("puts the anchor sprite pixel on the footprint's north vertex and crops like cropFrame", () => {
    const art = sprite(20, 12, 10, 8, g => { ink(g).rect(-2, -3, 4, 3, '#945433'); });
    expect([art.ax, art.ay, art.w, art.h]).toEqual([10, 8, 20, 12]);
    const light = { radius: 2, color: 'fire2', at: [0.9, 2.1] as [number, number] };
    const frame = spriteFrame('box', art, { footprint: { w: 2, d: 1 }, anchorAt: [10, 8], light });
    // Content spans x 8–11, y 5–7; with the 1 px margin and the anchor's own margin the crop is x 7–12, y 4–9.
    expect([frame.canvas.width, frame.canvas.height, frame.anchorX, frame.anchorY]).toEqual([6, 6, 3, 4]);
    expect(frame.canvas.get(1, 1)).toBe('m-945433');
    expect(frame.canvas.get(0, 0)).toBeNull();
    const { canvas, ...meta } = frame;
    expect(meta).toEqual({
      name: 'box', anchorX: 3, anchorY: 4, footprint: { w: 2, d: 1 }, sortY: 48, occludes: false, walkable: false, layer: 'object', light,
    });
    expect(canvas).toBeDefined();
  });
});

describe('Meadow colours in the palette', () => {
  it('keeps the old palette names and adds the Meadow colours under m- names', () => {
    const entries = Object.entries(palette);
    const old = entries.slice(0, PRE_MEADOW.count);
    expect(old.some(([name]) => name.startsWith('m-'))).toBe(false);
    expect(createHash('sha256').update(JSON.stringify(old)).digest('hex')).toBe(PRE_MEADOW.sha256);
    expect(palette['m-945433']).toBe('#945433');

    // 548: every quoted 6-digit literal of the five ported files plus the world.js gate sprite's 12.
    expect(MEADOW_COLOURS).toHaveLength(548);
    expect([...MEADOW_COLOURS].sort()).toEqual(MEADOW_COLOURS);
    expect(new Set(MEADOW_COLOURS).size).toBe(MEADOW_COLOURS.length);
    for (const hex of MEADOW_COLOURS) expect(hex).toMatch(/^#[0-9a-f]{6}$/);
    const held = new Set(old.map(([, hex]) => hex.toLowerCase()));
    const added = entries.slice(PRE_MEADOW.count);
    expect(added).toEqual(MEADOW_COLOURS.filter(hex => !held.has(hex)).map(hex => [`m-${hex.slice(1)}`, hex]));
  });

  it('keeps the schedule cards snapping to the pre-Meadow inks only', () => {
    const old = Object.entries(palette).filter(([name]) => !name.startsWith('m-')).map(([, hex]) => hex.toLowerCase());
    expect(old).toHaveLength(PRE_MEADOW.count);
    expect(SCHEDULE_INKS.map(hexOf)).toEqual(old);
  });
});
