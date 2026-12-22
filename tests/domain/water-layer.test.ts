import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { lightPath, mottleValue, mottleCells, waterPlan, type WaterScene } from '@/game/water-layer';
import { SLOT_MS } from '@/game/lighting';
import { worldToScreen } from '@/game/iso';

const load = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../public/assets/camp', name), 'utf8'));
const scene: WaterScene = load('water-scene.json');
const frames: Record<string, unknown> = load('water.json').frames;
const SECOND = 1000;
// Any moment of a real clock: the display clock reads server time in epoch ms.
const T0 = 1_787_000_000_000;

describe('waterPlan', () => {
  it('draws the same picture at the same time, for every viewer', () => {
    for (const at of [0, 1234, T0, T0 + 7 * SECOND + 3]) {
      expect(waterPlan(scene, at, false)).toEqual(waterPlan(scene, at, false));
    }
  });

  it('steps the wave field eight times round, 2.4 steps a second', () => {
    expect(waterPlan(scene, 0, false).wave).toBe(0);
    expect(waterPlan(scene, 500, false).wave).toBe(1);
    const seen = new Set<number>();
    for (let ms = 0; ms < 4 * SECOND; ms += 50) seen.add(waterPlan(scene, T0 + ms, false).wave);
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('names a foam frame for every foam piece, and only frames the atlas holds', () => {
    for (let ms = 0; ms < 20 * SECOND; ms += 130) {
      const picture = waterPlan(scene, T0 + ms, false);
      expect(picture.foam).toHaveLength(scene.foam.length);
      picture.foam.forEach((name, i) => {
        expect(name, `foam piece ${i}`).toMatch(new RegExp(`^foam-${scene.foam[i].edge}-[0-3]$`));
        expect(frames[name], name).toBeDefined();
      });
    }
  });

  it('only ever names frames of the atlas', () => {
    for (let ms = 0; ms < 60 * SECOND; ms += 90) {
      const picture = waterPlan(scene, T0 + ms, false);
      expect(frames[`wave-${picture.wave}`]).toBeDefined();
      for (const s of picture.shine) expect(frames[s.frame], s.frame).toBeDefined();
      for (const b of picture.boats) expect(frames[b.frame], b.frame).toBeDefined();
      if (picture.fish) expect(frames[picture.fish.frame], picture.fish.frame).toBeDefined();
    }
  });

  it('sparkles in a few places at a time, each for about a second', () => {
    const counts: number[] = [];
    for (let ms = 0; ms < 30 * SECOND; ms += 250) counts.push(waterPlan(scene, T0 + ms, false).shine.length);
    expect(Math.max(...counts)).toBeGreaterThan(5);
    expect(Math.max(...counts)).toBeLessThan(150);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(0);
  });

  it('closes each boat\'s loop: the end of the loop is where it began, with no jump', () => {
    scene.boats.forEach((boat, i) => {
      const start = worldToScreen(boat.loop[0][0], boat.loop[0][1]);
      const at = (ms: number) => waterPlan(scene, ms, false).boats[i];
      // Whole loops from any starting time land on the first point.
      for (const loops of [0, 1, 5, 100_000]) {
        const p = at(loops * boat.seconds * SECOND);
        expect(p.x).toBeCloseTo(start.x, 3);
        expect(p.y).toBeCloseTo(start.y, 3);
      }
      // No step of 50 ms moves it more than a pixel, across the loop's end too.
      let previous = at(boat.seconds * SECOND - 600);
      for (let ms = boat.seconds * SECOND - 550; ms <= boat.seconds * SECOND + 600; ms += 50) {
        const p = at(ms);
        expect(Math.hypot(p.x - previous.x, p.y - previous.y), `${boat.frame} at ${ms}`).toBeLessThan(1);
        previous = p;
      }
    });
  });

  it('turns each boat with the way it moves: the sailboat is drawn facing right, the rowboat facing left', () => {
    let flips = 0; let steady = 0;
    scene.boats.forEach((boat, i) => {
      const facesRight = boat.frame === 'sailboat';
      for (let ms = 0; ms < boat.seconds * SECOND; ms += 400) {
        const a = waterPlan(scene, ms, false).boats[i];
        const b = waterPlan(scene, ms + 40, false).boats[i];
        const dx = b.x - a.x;
        if (Math.abs(dx) < 0.002) continue;
        const wantsFlip = facesRight ? dx < 0 : dx > 0;
        expect(a.flip, `${boat.frame} at ${ms}`).toBe(wantsFlip);
        if (a.flip) flips += 1; else steady += 1;
      }
    });
    // Both ways are seen: a boat on a loop turns round.
    expect(flips).toBeGreaterThan(0);
    expect(steady).toBeGreaterThan(0);
  });

  it('shows the boats under their frames: a sail and an oar stroke that turns', () => {
    const rowFrames = new Set<string>();
    for (let ms = 0; ms < 5 * SECOND; ms += 100) {
      const [sail, row] = waterPlan(scene, T0 + ms, false).boats;
      expect(sail.frame).toBe('sailboat');
      rowFrames.add(row.frame);
    }
    expect([...rowFrames].sort()).toEqual(['rowboat-0', 'rowboat-1', 'rowboat-2', 'rowboat-3']);
  });

  it('jumps a fish in every 14 s, each time somewhere other than the last', () => {
    const starts: { at: number; x: number; y: number }[] = [];
    let before = false;
    const frameSeen = new Set<string>();
    for (let ms = 0; ms < 900 * SECOND; ms += 20) {
      const { fish } = waterPlan(scene, T0 + ms, false);
      if (fish) {
        frameSeen.add(fish.frame);
        if (!before) starts.push({ at: ms, x: fish.x, y: fish.y });
      }
      before = !!fish;
    }
    expect(starts.length).toBeGreaterThan(55);
    for (let i = 1; i < starts.length; i += 1) {
      const gap = (starts[i].at - starts[i - 1].at) / SECOND;
      expect(gap, `gap ${i}`).toBeGreaterThanOrEqual(6 - 0.05);
      expect(gap, `gap ${i}`).toBeLessThanOrEqual(14 + 0.05);
      expect([starts[i].x, starts[i].y], `place ${i}`).not.toEqual([starts[i - 1].x, starts[i - 1].y]);
    }
    // Every spot it jumps at is a spot of the art.
    const spots = scene.fish.map(([x, y]) => worldToScreen(x, y)).map(p => `${Math.round(p.x)},${Math.round(p.y)}`);
    for (const s of starts) expect(spots).toContain(`${Math.round(s.x)},${Math.round(s.y)}`);
    // The whole jump plays: eight frames, once, in place.
    expect([...frameSeen].sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7].map(n => `fish-${n}`));
  });

  it('leaves still water under reduced motion: no sparkle, no fish, boats standing, foam and waves fixed', () => {
    const first = waterPlan(scene, T0, true);
    expect(first.shine).toEqual([]);
    expect(first.fish).toBeNull();
    expect(first.boats.map(b => b.flip)).toEqual(scene.boats.map(() => false));
    scene.boats.forEach((boat, i) => {
      const start = worldToScreen(boat.loop[0][0], boat.loop[0][1]);
      expect(first.boats[i].x).toBeCloseTo(start.x, 3);
      expect(first.boats[i].y).toBeCloseTo(start.y, 3);
    });
    // The light follows the clock (it is the camp's own light), the rest of the picture does not move.
    const still = (p: ReturnType<typeof waterPlan>) => ({ ...p, light: null });
    for (const ms of [0, 333, 5 * SECOND, 61 * SECOND + 17, 3_600_000]) expect(still(waterPlan(scene, T0 + ms, true))).toEqual(still(first));
  });
});

// Slot k is morning, afternoon, evening for k mod 3 = 0, 1, 2; the last three minutes of a slot blend into the next (src/game/lighting.ts).
const slotAt = (slot: number, intoMs: number) => slot * SLOT_MS + intoMs;
const MORNING = 3 * 100_000, AFTERNOON = MORNING + 1, EVENING = MORNING + 2;

describe('waterPlan light', () => {
  it('shows each phase\'s weight: only the morning, nothing, only the evening', () => {
    expect(waterPlan(scene, slotAt(MORNING, 1_000_000), false).light).toEqual({ morning: 1, evening: 0 });
    expect(waterPlan(scene, slotAt(AFTERNOON, 1_000_000), false).light).toEqual({ morning: 0, evening: 0 });
    expect(waterPlan(scene, slotAt(EVENING, 1_000_000), false).light).toEqual({ morning: 0, evening: 1 });
  });

  it('fades with the camp\'s light over the last three minutes of a slot, on the same value', () => {
    const into = (slot: number, secondsBeforeEnd: number) => waterPlan(scene, slotAt(slot + 1, -secondsBeforeEnd * SECOND), false).light;
    // Afternoon into evening: the evening comes in as the overlay does.
    expect(into(AFTERNOON, 180)).toEqual({ morning: 0, evening: 0 });
    expect(into(AFTERNOON, 90).evening).toBeCloseTo(0.5, 6);
    expect(into(AFTERNOON, 0.001).evening).toBeCloseTo(1, 3);
    // Evening into morning: the evening goes out, the morning comes in.
    const mid = into(EVENING, 90);
    expect(mid.evening).toBeCloseTo(0.5, 6);
    expect(mid.morning).toBeCloseTo(0.5, 6);
    // Morning into afternoon: the morning goes out.
    expect(into(MORNING, 135).morning).toBeCloseTo(0.75, 6);
    expect(into(MORNING, 0.001).morning).toBeCloseTo(0, 3);
  });

  it('keeps the light under reduced motion too: it is the clock\'s, not a movement', () => {
    expect(waterPlan(scene, slotAt(EVENING, 1_000_000), true).light.evening).toBe(1);
    expect(waterPlan(scene, slotAt(AFTERNOON, 1_000_000), true).light.evening).toBe(0);
  });

  it('hangs a lantern on each boat, mirrored with the boat, its reflection shimmering (still with reduced motion)', () => {
    for (let ms = 0; ms < 80 * SECOND; ms += 1700) {
      const picture = waterPlan(scene, slotAt(EVENING, 1_000_000) + ms, false);
      picture.boats.forEach((boat, i) => {
        const sail = scene.boats[i].frame === 'sailboat';
        const side = (sail ? -11 : 16) * (boat.flip ? -1 : 1);
        expect(boat.lantern.x).toBeCloseTo(boat.x + side, 6);
        expect(boat.lantern.y).toBeCloseTo(boat.y - (sail ? 29 : 20), 6);
        expect(boat.lantern.shimmer).toHaveLength(9);
        for (const dx of boat.lantern.shimmer) expect(Math.abs(dx)).toBeLessThanOrEqual(6);
      });
    }
    const moving = new Set<string>();
    for (let ms = 0; ms < 10 * SECOND; ms += 200) moving.add(waterPlan(scene, ms, false).boats[0].lantern.shimmer.join());
    expect(moving.size).toBeGreaterThan(5);
    const still = new Set<string>();
    for (let ms = 0; ms < 10 * SECOND; ms += 200) still.add(waterPlan(scene, ms, true).boats[0].lantern.shimmer.join());
    expect(still.size).toBe(1);
  });
});

describe('patches of light on the sea', () => {
  it('joins itself at the repeat\'s edges', () => {
    for (let y = 0; y < 256; y += 16) expect(mottleValue(512, y)).toBeCloseTo(mottleValue(0, y), 9);
    for (let x = 0; x < 512; x += 16) expect(mottleValue(x, 256)).toBeCloseTo(mottleValue(x, 0), 9);
  });

  it('makes both lighter and darker patches, in steps, over the whole repeat', () => {
    const cells = mottleCells();
    expect(cells.some(c => c.level > 0)).toBe(true);
    expect(cells.some(c => c.level < 0)).toBe(true);
    expect(Math.max(...cells.map(c => Math.abs(c.level)))).toBeLessThanOrEqual(5);
    for (const c of cells) { expect(c.x % 2).toBe(0); expect(c.x).toBeLessThan(512); expect(c.y).toBeLessThan(256); }
    // Patches, not noise: neighbours mostly share their level.
    const at = new Map(cells.map(c => [`${c.x},${c.y}`, c.level]));
    let same = 0; let pairs = 0;
    for (const c of cells) { const n = at.get(`${c.x + 2},${c.y}`); if (n !== undefined) { pairs += 1; if (n === c.level) same += 1; } }
    expect(same / pairs).toBeGreaterThan(0.7);
  });
});

describe('the path of light', () => {
  it('has none in the afternoon, a warm one upper left in the morning and a moonlit one upper right in the evening', () => {
    expect(lightPath('afternoon')).toBeNull();
    const morning = lightPath('morning')!;
    const evening = lightPath('evening')!;
    expect(morning.halo.x).toBeLessThan(0);
    expect(evening.halo.x).toBeGreaterThan(0);
    expect(morning.streaks).toHaveLength(evening.streaks.length);
    expect(morning.streaks.length).toBeGreaterThanOrEqual(740);
    const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
    expect(mean(morning.streaks.map(s => s.x))).toBeLessThan(-500);
    expect(mean(evening.streaks.map(s => s.x))).toBeGreaterThan(500);
    expect(lightPath('morning')).toEqual(morning);
    for (const s of morning.streaks) { expect(s.alpha).toBeGreaterThanOrEqual(0); expect(s.alpha).toBeLessThanOrEqual(0.66); }
  });
});
