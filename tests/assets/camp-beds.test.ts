import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { loadAssetManifest, type AssetManifest, type MapData } from '@/game/assets';
import { findPath, gridFromMap } from '@/game/paths';
import { worldToScreen } from '@/game/iso';

// Task 7c, Punchy's request (approved by Avi on 2026-10-28): the camp's 12 beds are low cots two tiles long, not one-tile
// bedrolls. The Meadow camp (2.0.4, Task 6) lays them in two rows of six from the approved mockup, teal at y 36 and crimson at
// y 40, with the aisle between them; this pins that layout, the bed's head tile as the sleep station, and every bed still a
// walkable floor prop that a gladiator can reach.

const manifest: AssetManifest = loadAssetManifest();
const camp: MapData = manifest.maps.find(m => m.id === 'camp')!;
const rest = camp.zones.find(z => z.id === 'rest')!;
const beds = camp.props.filter(p => p.frame.startsWith('bedroll-'));
const tiles = (p: { x: number; y: number; w: number; d: number }) =>
  Array.from({ length: p.w * p.d }, (_, i) => ({ x: p.x + (i % p.w), y: p.y + Math.floor(i / p.w) }));

const images = new Map<string, { width: number; height: number; rgba: Uint8Array }>();
function image(path: string) {
  if (!images.has(path)) images.set(path, decodePng(readFileSync(join(__dirname, '..', '..', 'public', 'assets', path))));
  return images.get(path)!;
}

/** Opaque test for one frame of an atlas, in the frame's own pixel coordinates. */
function opaque(atlasKey: string, frameName: string) {
  const atlas = manifest.atlases[atlasKey];
  const frame = atlas.frames[frameName];
  const { width, rgba } = image(atlas.image);
  return { frame, at: (x: number, y: number) => x >= 0 && y >= 0 && x < frame.w && y < frame.h && rgba[((frame.y + y) * width + frame.x + x) * 4 + 3] > 0 };
}

/** The approved Meadow anchors: x 5, 8, 11, 14, 17 and 20 by y 36 (teal row) and y 40 (crimson row). */
const APPROVED_ANCHORS = [5, 8, 11, 14, 17, 20].flatMap(x => [36, 40].map(y => `${x},${y}`)).sort();

describe('camp beds (Task 7c)', () => {
  it('has 12 beds, six teal and six crimson, each a two by one cot', () => {
    expect(beds).toHaveLength(12);
    expect(beds.filter(b => b.frame === 'bedroll-teal')).toHaveLength(6);
    expect(beds.filter(b => b.frame === 'bedroll-crimson')).toHaveLength(6);
    for (const bed of beds) expect([bed.w, bed.d], bed.id).toEqual([2, 1]);
    for (const frame of ['bedroll-teal', 'bedroll-crimson']) {
      expect(manifest.atlases[camp.propsAtlas].frames[frame].meta?.footprint, frame).toEqual({ w: 2, d: 1 });
    }
  });

  it('gives every bed its blanket frame, a floor frame of the same footprint (Task 7 of the Meadow)', () => {
    const frames = manifest.atlases[camp.propsAtlas].frames;
    for (const bed of beds) {
      expect(bed.cover, bed.id).toBe(`${bed.frame}-cover`);
      expect(frames[bed.cover!], `${bed.id}: ${bed.cover} is in the atlas`).toBeTruthy();
      expect(frames[bed.cover!].meta?.footprint, bed.cover).toEqual(frames[bed.frame].meta?.footprint);
      expect(frames[bed.cover!].meta?.layer, bed.cover).toBe('floor');
    }
    // Only the beds carry one.
    expect(camp.props.filter(p => p.cover).map(p => p.id).sort()).toEqual(beds.map(b => b.id).sort());
  });

  it('places the beds in the two approved rows of six, teal in front and crimson behind, each with a free tile before and behind it', () => {
    expect(beds.map(b => `${b.x},${b.y}`).sort()).toEqual(APPROVED_ANCHORS);
    for (const bed of beds) expect(bed.frame, bed.id).toBe(bed.y === 36 ? 'bedroll-teal' : 'bedroll-crimson');
    // A tile a gladiator can step onto: walkable, and no prop's footprint covers it.
    const covered = new Set(camp.props.flatMap(tiles).map(t => `${t.x},${t.y}`));
    const open = (x: number, y: number) => camp.walkable[y]?.[x] === '1' && !covered.has(`${x},${y}`);
    for (const bed of beds) {
      expect([0, 1].some(dx => open(bed.x + dx, bed.y + 1)), `${bed.id}: a free tile in front`).toBe(true);
      expect([0, 1].some(dx => open(bed.x + dx, bed.y - 1)), `${bed.id}: a free tile behind`).toBe(true);
    }
    // Six beds end to end with a tile between them: each row spans x 5 to 21.
    expect(Math.min(...beds.map(b => b.x))).toBe(5);
    expect(Math.max(...beds.map(b => b.x + b.w - 1))).toBe(21);
  });

  it('keeps every bed a walkable floor prop, so it blocks no tile and draws under every actor', () => {
    for (const bed of beds) {
      expect([bed.layer, bed.walkable, bed.occludes], bed.id).toEqual(['floor', true, false]);
      for (const t of tiles(bed)) expect(camp.walkable[t.y][t.x], `${bed.id} tile ${t.x},${t.y}`).toBe('1');
    }
  });

  it('overlaps nothing: no two beds share a tile and no other prop stands on a bed tile', () => {
    const seen = new Map<string, string>();
    for (const bed of beds) for (const t of tiles(bed)) {
      const key = `${t.x},${t.y}`;
      expect(seen.get(key), `${bed.id} overlaps ${seen.get(key)} at ${key}`).toBeUndefined();
      seen.set(key, bed.id);
    }
    for (const prop of camp.props) {
      if (beds.includes(prop)) continue;
      for (const t of tiles(prop)) expect(seen.get(`${t.x},${t.y}`), `${prop.id} stands on ${seen.get(`${t.x},${t.y}`)}`).toBeUndefined();
    }
  });

  it('keeps every bed tile off the sand lanes and the path graph', () => {
    // A ground frame is `camp/<mask>/<variant>`; the mask has one bit per sand corner of the tile (15 is all sand).
    const sandCorners = (x: number, y: number) => Number(camp.groundFrames[camp.ground[y * camp.width + x]].split('/')[1]).toString(2).replace(/0/g, '').length;
    const sandTiles = new Set<string>();
    camp.ground.forEach((_, i) => { if (sandCorners(i % camp.width, Math.floor(i / camp.width)) === 4) sandTiles.add(`${i % camp.width},${Math.floor(i / camp.width)}`); });
    expect(sandTiles.size).toBeGreaterThan(100);
    // Every tile the path graph passes through: its nodes, and each edge sampled a quarter tile at a time.
    const node = new Map(camp.paths.nodes.map(n => [n.id, n]));
    const pathTiles = new Set<string>(camp.paths.nodes.map(n => `${n.x},${n.y}`));
    for (const [a, b] of camp.paths.edges) {
      const [p, q] = [node.get(a)!, node.get(b)!];
      const steps = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * 4);
      for (let s = 0; s <= steps; s += 1) pathTiles.add(`${Math.floor(p.x + 0.5 + ((q.x - p.x) * s) / steps)},${Math.floor(p.y + 0.5 + ((q.y - p.y) * s) / steps)}`);
    }
    for (const bed of beds) for (const t of tiles(bed)) {
      expect(sandTiles.has(`${t.x},${t.y}`), `${bed.id} on sand at ${t.x},${t.y}`).toBe(false);
      // A bed may stand where the grass meets a worn path, as in the approved mockup: at most the path's two edge corners, never
      // more.
      expect(sandCorners(t.x, t.y), `${bed.id} at ${t.x},${t.y} reaches into the sand lane`).toBeLessThanOrEqual(2);
      expect(pathTiles.has(`${t.x},${t.y}`), `${bed.id} on a path tile at ${t.x},${t.y}`).toBe(false);
    }
  });

  it('gives each bed one sleep station on its head tile, facing south-east, inside the resting quarters', () => {
    const sleep = rest.stations.filter(s => s.kind === 'sleep');
    expect(sleep).toHaveLength(12);
    expect(new Set(sleep.map(s => s.id)).size).toBe(12);
    expect(sleep.map(s => `${s.x},${s.y}`).sort()).toEqual(APPROVED_ANCHORS);
    for (const s of sleep) {
      expect(s.facing, s.id).toBe('se');
      const bed = beds.find(b => b.x === s.x && b.y === s.y);
      expect(bed, `a bed has ${s.id} as its head tile`).toBeDefined();
      expect(s.x >= rest.bounds.x && s.x < rest.bounds.x + rest.bounds.w && s.y >= rest.bounds.y && s.y < rest.bounds.y + rest.bounds.h, s.id).toBe(true);
    }
    // The other resting stations keep their counts: sit and eat are unchanged by the bigger beds.
    expect(rest.stations.filter(s => s.kind === 'sit')).toHaveLength(8);
    expect(rest.stations.filter(s => s.kind === 'eat')).toHaveLength(6);
    // No two stations of the camp share a tile.
    const all = camp.zones.flatMap(z => z.stations).map(s => `${s.x},${s.y}`);
    expect(new Set(all).size).toBe(all.length);
  });

  it('draws the sleeping gladiator entirely on the bed, in both sleep frames', () => {
    const gladiator = manifest.actors.gladiator;
    const sleep = rest.stations.filter(s => s.kind === 'sleep');
    const props = manifest.atlases[camp.propsAtlas].frames;
    let checked = 0;
    for (const [i, s] of sleep.entries()) {
      const bed = beds.find(b => b.x === s.x && b.y === s.y)!;
      const bedArt = opaque(camp.propsAtlas, bed.frame);
      const anchor = worldToScreen(bed.x, bed.y); // the bed's anchor is the north vertex of its first tile
      const feet = worldToScreen(s.x + 0.5, s.y + 0.5); // the sleeper stands at the tile centre
      for (const name of manifest.animations[gladiator.animations.sleep!.se].frames.filter(f => f.startsWith('body/'))) {
        const body = opaque(gladiator.atlas, name);
        // Task 11b: the sleep frames carry their own anchor (the head tile's centre inside the frame), so read it per frame.
        for (let y = 0; y < body.frame.h; y += 1) for (let x = 0; x < body.frame.w; x += 1) {
          if (!body.at(x, y)) continue;
          const bx = Math.floor(feet.x - body.frame.anchorX + x - (anchor.x - props[bed.frame].anchorX));
          const by = Math.floor(feet.y - body.frame.anchorY + y - (anchor.y - props[bed.frame].anchorY));
          expect(bedArt.at(bx, by), `sleeper ${i} (${name}) pixel ${x},${y} is off the bed`).toBe(true);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(12 * 2 * 400);
  });

  it('lays the sleeper along the bed (Task 11b): head on the pillow, feet on the foot tile, the body on the 2:1 diagonal', () => {
    // Avi, 2026-11-11: "could you make the character sleep straight on the bed". A bed runs along map x, which slopes down to the
    // right at 2:1 on screen. In the projection below, the Meadow cot's pillow is at u 0.20-0.61 and its blanket's top starts at
    // u 1.02, on the foot tile (cotStyle in meadow-furnishings.mjs; the pillow lies 6 px up and the blanket 4 px up, not 8).
    // A body pixel is taken to lie on the blanket's top, 8 px over the ground (the bed's top plus one), and is projected to the
    // bed's own (u along, v across) tile coordinates from the station's tile centre, (0.5, 0.5).
    const SURFACE = 8;
    const bedLocal = (dx: number, dy: number) => ({ u: 0.5 + (dx / 32 + (dy + SURFACE) / 16) / 2, v: 0.5 + ((dy + SURFACE) / 16 - dx / 32) / 2 });
    const gladiator = manifest.actors.gladiator;
    const names = manifest.animations[gladiator.animations.sleep!.se].frames.filter(f => f.startsWith('body/'));
    expect(names).toHaveLength(2);
    for (const name of names) {
      const body = opaque(gladiator.atlas, name);
      const px: { x: number; y: number }[] = [];
      for (let y = 0; y < body.frame.h; y += 1) for (let x = 0; x < body.frame.w; x += 1) if (body.at(x, y)) px.push({ x: x - body.frame.anchorX, y: y - body.frame.anchorY });
      const minX = Math.min(...px.map(p => p.x));
      const maxX = Math.max(...px.map(p => p.x));
      const centre = (list: { x: number; y: number }[]) => ({ x: list.reduce((s, p) => s + p.x, 0) / list.length, y: list.reduce((s, p) => s + p.y, 0) / list.length });
      // Facing south-east the head is the body's left end (its first 10 columns), the feet its right end (the last 4).
      const head = centre(px.filter(p => p.x <= minX + 9));
      const feet = centre(px.filter(p => p.x >= maxX - 3));
      const h = bedLocal(head.x + 0.5, head.y + 0.5);
      const f = bedLocal(feet.x + 0.5, feet.y + 0.5);
      expect(h.u, `${name}: head along the bed`).toBeGreaterThan(0.1);
      expect(h.u, `${name}: head along the bed`).toBeLessThan(0.7);
      expect(f.u, `${name}: feet along the bed`).toBeGreaterThan(1.15);
      expect(f.u, `${name}: feet along the bed`).toBeLessThan(1.6);
      for (const [part, at] of [['head', h], ['feet', f]] as const) expect(Math.abs(at.v - 0.5), `${name}: ${part} across the bed`).toBeLessThan(0.25);
      // The spine follows the bed's 2:1 slope (1 px down for every 2 px right), not the screen's horizontal.
      const slope = (feet.y - head.y) / (feet.x - head.x);
      expect(slope, `${name}: slope`).toBeGreaterThan(0.35);
      expect(slope, `${name}: slope`).toBeLessThan(0.65);
    }
  });

  it('lets a gladiator walk from the rest path node to every sleep station', () => {
    const grid = gridFromMap(camp);
    const start = camp.paths.nodes.find(n => n.id === 'rest')!;
    for (const s of rest.stations.filter(st => st.kind === 'sleep')) {
      const path = findPath(grid, { x: start.x, y: start.y }, { x: s.x, y: s.y });
      expect(path, `${s.id} at ${s.x},${s.y}`).not.toBeNull();
      expect(path!.at(-1)).toEqual({ x: s.x, y: s.y });
    }
  });
});
