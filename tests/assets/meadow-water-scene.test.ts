import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MapData } from '@/game/assets';
import { mapScreenBounds, worldToScreen } from '@/game/iso';
import { MEADOW_PATHS } from '../../assets/source/generators/maps.mjs';

type Point = [number, number];
type Boat = { frame: string; loop: Point[]; seconds: number };
type WaterScene = { foam: { edge: string; x: number; y: number }[]; boats: Boat[]; fish: Point[] };
type Frame = { frame: { w: number; h: number }; anchorPx: { x: number; y: number } };
const load = (name: string) => JSON.parse(readFileSync(join(__dirname, '../../public/assets/camp', name), 'utf8'));
const camp: MapData = load('map.json');
const { foam, boats, fish }: WaterScene = load('water-scene.json');
const frames: Record<string, Frame> = load('water.json').frames;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

describe('Meadow gate and timber dock', () => {
  it('keeps the committed walk grid, stations, routes, worn paths and gate', () => {
    // Captured from the 46 × 46 camp before adding the timber landing. 2.0.9 closed the 3 × 3 tiles of the crater prop at
    // (34, 37): 1250 walkable tiles became 1241 (was 0013eec5…); stations, paths and ground are as before.
    expect([camp.width, camp.height, camp.walkable.join('').match(/1/g)?.length]).toEqual([46, 46, 1241]);
    expect(hash(camp.walkable)).toBe('b2351fe4cb72f1c9b9c71d218c9b586b4cfa61ddb70130fa6632c7319c6571db');
    const stations = camp.zones.flatMap(z => z.stations);
    expect(stations).toHaveLength(91);
    expect(hash(stations)).toBe('43d45adbe03cfd3500791d8b65c88745421168184fa2d9de7519b094c3835db5');
    expect([camp.paths.nodes.length, camp.paths.edges.length, MEADOW_PATHS.length]).toEqual([15, 15, 11]);
    expect(hash(camp.paths)).toBe('ef9fed42afa0710e16bbe2aed570be37d7f234a07861a404775b818112eaa242');
    expect(hash(MEADOW_PATHS)).toBe('9669e9bd7fc9e1b5867168b856b1620a877a9adc6db4fbb1945e341895b7cf74');
    expect(hash([camp.groundFrames, camp.ground])).toBe('ff7ec3e88ebc8c0fd5651cc6534689764482e8765faf5ed4cb01edad6e1241f0');
    const gate = camp.props.filter(p => p.frame.startsWith('gate-'));
    expect(gate).toHaveLength(3);
    expect(hash(gate)).toBe('cdbbbe8f2fe1941a9c1e25a0f2cc4bd4893677d3defd645a5f56f2f3ea602440');
    expect(camp.groundDecals).toContainEqual({ frame: 'gate-bridge', x: 43, y: 21 });
  });

  it('anchors the complete dock props within the blocked flanks of the exit', () => {
    const props = camp.props.filter(p => p.frame.startsWith('dock-'));
    expect(props.map(p => p.frame).sort()).toEqual(['dock-lantern', 'dock-longboat', 'dock-pennant']);
    for (const p of props) {
      expect(p.slices).toBeUndefined();
      expect([p.w, p.d]).toEqual([1, 1]);
      expect(camp.walkable[p.y]?.[p.x], p.id).toBe('0');
    }
  });
});

// The whole bounding box contains every interpolated position between loop
// vertices. Box distances therefore give lower bounds even between samples.
type Box = { left: number; top: number; right: number; bottom: number };
function bounds(points: Point[]): Box {
  const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}
function gap(a: Box, b: Box) {
  return Math.hypot(Math.max(0, a.left - b.right, b.left - a.right), Math.max(0, a.top - b.bottom, b.top - a.bottom));
}
const land = bounds([[0, 0], [camp.width, camp.height]]);
// Includes the landing steps and the cap posts in meadow-ground.mjs.
const dock = bounds([[45.7, 20.7], [46.7, 25.3]]);
const coastGap = (box: Box) => Math.min(gap(box, land), gap(box, dock));
const camera = mapScreenBounds(camp.width, camp.height);
function hull({ frame, loop }: Boat) {
  const extent = bounds(loop.map(([x, y]): Point => {
    const p = worldToScreen(x, y);
    return [p.x, p.y];
  }));
  const poses = frame === 'rowboat' ? [0, 1, 2, 3].map(i => frames[`rowboat-${i}`]) : [frames[frame]];
  const halfWidth = Math.max(...poses.map(f => Math.max(f.anchorPx.x, f.frame.w - f.anchorPx.x)));
  return {
    left: extent.left - halfWidth, right: extent.right + halfWidth,
    top: extent.top - Math.max(...poses.map(f => f.anchorPx.y)),
    bottom: extent.bottom + Math.max(...poses.map(f => f.frame.h - f.anchorPx.y)),
  };
}

describe('Meadow water placements', () => {
  it('uses water anchors along all four sides, both pairs of corners and the moorings', () => {
    for (const { edge, x, y } of foam) {
      expect(coastGap(bounds([[x, y]])), `${edge} at ${x},${y}`).toBeGreaterThan(0);
      expect(frames[`foam-${edge}-0`]).toBeDefined();
    }
    const count = (edge: string) => foam.filter(f => f.edge === edge).length;
    expect(new Set(foam.map(f => `${f.x},${f.y}`)).size).toBe(foam.length);
    // Two tiles per wash, with two overlapping ends where the wash turns in under the dock.
    expect(['nw', 'ne', 'se', 'sw'].map(count)).toEqual([23, 23, 22, 23]);
    expect(['n', 'e', 's', 'w'].map(count)).toEqual([1, 1, 1, 1]);
    expect(count('pile')).toBeGreaterThanOrEqual(2);
    expect(count('keel')).toBe(1);
  });

  it('keeps both closed drifts in view and their hulls apart at every phase', () => {
    expect(boats.map(b => b.frame).sort()).toEqual(['rowboat', 'sailboat']);
    for (const boat of boats) {
      expect(boat.seconds).toBeGreaterThanOrEqual(30);
      expect(boat.loop.at(-1)).toEqual(boat.loop[0]);
      expect(new Set(boat.loop.map(p => p.join(','))).size).toBeGreaterThan(2);
      expect(coastGap(bounds(boat.loop))).toBeGreaterThanOrEqual(2);
      const box = hull(boat);
      expect(box.left).toBeGreaterThanOrEqual(camera.x);
      expect(box.right).toBeLessThanOrEqual(camera.x + camera.width);
      expect(box.top).toBeGreaterThanOrEqual(camera.y - 96);
      expect(box.bottom).toBeLessThanOrEqual(camera.y + camera.height);
    }
    expect(gap(hull(boats[0]), hull(boats[1]))).toBeGreaterThan(0);
  });

  it('gives each fish at least two tiles of open water from land, timber and both complete loops', () => {
    expect(new Set(fish.map(p => p.join(','))).size).toBeGreaterThanOrEqual(10);
    for (const point of fish) {
      const spot = bounds([point]);
      const clearance = Math.min(coastGap(spot), ...boats.map(b => gap(spot, bounds(b.loop))));
      expect(clearance, point.join(',')).toBeGreaterThanOrEqual(2);
    }
  });
});
