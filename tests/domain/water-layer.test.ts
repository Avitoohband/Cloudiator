import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { waterPlan, type WaterScene } from '@/game/water-layer';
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
    for (const ms of [0, 333, 5 * SECOND, 61 * SECOND + 17, 3_600_000]) expect(waterPlan(scene, T0 + ms, true)).toEqual(first);
  });
});
