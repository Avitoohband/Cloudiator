// Meadow Task 3: the halls, pavilion, towers, gate, fountain and flags from Codex's approved Meadow preview, as camp prop
// frames (art only: Task 6 places them). The table is the plan's: source sprite size, footprint, the sprite pixel that is
// the footprint's north vertex (`anchorAt`) and the flags. The redrawn gate ships as `gate-tower` and `gate-arch-meadow`
// beside today's placed `gate-pillar` and `gate-arch` (controller ruling, 21 Dec: at today's tiles the tower would hide the
// gate station), and Task 6 swaps them in. The gate sprite's canvas is 24 px taller than the preview's 248, so the near
// pillar's foot is drawn whole (controller ruling); its origin, and so `anchorAt`, is unchanged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, expectTypeOf, it } from 'vitest';
import { loadAssetManifest, type MapData, type PropMeta } from '@/game/assets';
import { hiddenTiles, type Occluder } from '@/game/crowd';
import { drawSlices, type DepthSlice } from '@/game/depth';
import { tileCentre, worldToScreen } from '@/game/iso';
import { findPath, gridFromMap } from '@/game/paths';
import { gateRoadTiles } from '@/game/trip-vignette';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { toPropCanvas } from '../../assets/source/tools/pixel-context.mjs';
import { campOccluders } from '../fixtures/camp-occluders';

const manifest = loadAssetManifest();
const atlas = manifest.atlases['camp-props'];
const PUBLIC = join(__dirname, '..', '..', 'public', 'assets');
const sheet = decodePng(readFileSync(join(PUBLIC, atlas.image)));
const GENERATOR = '../../assets/source/generators/meadow-structures.mjs';

type Light = { radius: number; color: string; at?: [number, number] };
type Spec = { source: [number, number]; footprint: [number, number]; anchorAt: [number, number]; light?: Light; arch?: true };
const STRUCTURES: Record<string, Spec> = {
  'hall-forge': { source: [226, 230], footprint: [3, 3], anchorAt: [113, 120], light: { radius: 2, color: 'fire2', at: [0.9, 2.1] } },
  'hall-armorer': { source: [226, 230], footprint: [3, 3], anchorAt: [113, 120] },
  'hall-healer': { source: [226, 230], footprint: [3, 3], anchorAt: [113, 120] },
  // The plan names only the window's spot; radius and colour follow the forge's hearth (ruling, task-3 report).
  'hall-barracks': { source: [226, 230], footprint: [3, 3], anchorAt: [113, 120], light: { radius: 2, color: 'fire2', at: [1.2, 1.3] } },
  pavilion: { source: [226, 230], footprint: [3, 3], anchorAt: [113, 120] },
  'tower-watch': { source: [152, 228], footprint: [2, 2], anchorAt: [76, 160] },
  'gate-tower': { source: [152, 228], footprint: [1, 1], anchorAt: [76, 176], light: { radius: 4, color: 'fire2' } },
  'gate-arch-meadow': { source: [256, 272], footprint: [1, 3], anchorAt: [160, 184], arch: true },
  fountain: { source: [185, 170], footprint: [3, 3], anchorAt: [92, 65] },
  'flag-teal': { source: [84, 139], footprint: [1, 1], anchorAt: [42, 115] },
  'flag-crimson': { source: [84, 139], footprint: [1, 1], anchorAt: [42, 115] },
};
const HALLS = ['hall-forge', 'hall-armorer', 'hall-healer', 'hall-barracks', 'pavilion'];

function expectedMeta({ footprint: [w, d], light, arch }: Spec): PropMeta & { light?: Light } {
  // The gate arch keeps today's flags: drawn over walkers, walkable, occluding, sorted last.
  if (arch) return { footprint: { w, d }, sortY: 9999, occludes: true, walkable: true, layer: 'foreground' };
  return { footprint: { w, d }, sortY: (w + d) * 16, occludes: true, walkable: false, layer: 'object', ...(light ? { light } : {}) };
}

/** Opaque pixels of a camp-props frame, as frame-local coordinates. */
function opaque(name: string): [number, number][] {
  const f = atlas.frames[name];
  const out: [number, number][] = [];
  for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) {
    if (sheet.rgba[((f.y + y) * sheet.width + f.x + x) * 4 + 3] > 0) out.push([x, y]);
  }
  return out;
}

describe('Meadow structures', () => {
  it('ships each structure with its footprint, anchor inside the frame and flags', () => {
    for (const [name, spec] of Object.entries(STRUCTURES)) {
      const f = atlas.frames[name];
      expect(f, `${name} in camp-props`).toBeDefined();
      expect(f.meta, name).toEqual(expectedMeta(spec));
      expect([f.anchorX >= 0 && f.anchorX < f.w, f.anchorY >= 0 && f.anchorY < f.h], `${name} anchor inside`).toEqual([true, true]);
      // With the table's sprite pixel on the anchor, every drawn pixel maps back inside the preview's sprite.
      const [ax, ay] = spec.anchorAt;
      const [sw, sh] = spec.source;
      const pixels = opaque(name);
      expect(pixels.length, `${name} has art`).toBeGreaterThan(0);
      const outside = pixels.filter(([x, y]) => x - f.anchorX + ax < 0 || x - f.anchorX + ax >= sw || y - f.anchorY + ay < 0 || y - f.anchorY + ay >= sh);
      expect(outside, `${name} pixels outside its ${sw}×${sh} sprite`).toEqual([]);
    }
  });

  it('draws each hall within its footprint\'s screen columns plus 32 px', () => {
    for (const name of HALLS) {
      const f = atlas.frames[name];
      const { w, d } = f.meta!.footprint;
      // The footprint's west vertex is 32·d px left of its north vertex (the anchor), its east vertex 32·w px right.
      const columns = opaque(name).map(([x]) => x - f.anchorX);
      expect(Math.min(...columns), `${name} left`).toBeGreaterThanOrEqual(-32 * d - 32);
      expect(Math.max(...columns) + 1, `${name} right`).toBeLessThanOrEqual(32 * w + 32);
    }
  });

  it('keeps the camp props atlas on one page of at most 2048 × 2048 px', () => {
    expect(typeof atlas.image).toBe('string');
    const png = readFileSync(join(PUBLIC, atlas.image));
    expect(png.subarray(12, 16).toString('latin1')).toBe('IHDR');
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    expect([width, height]).toEqual([atlas.width, atlas.height]);
    expect(width).toBeLessThanOrEqual(2048);
    expect(height).toBeLessThanOrEqual(2048);
    for (const [name, f] of Object.entries(atlas.frames)) expect(f.x + f.w <= width && f.y + f.h <= height, name).toBe(true);
  });

  it('is the named preview sprite, drawn whole, snapped to the palette and cropped, with the table\'s sprite pixel on the anchor', async () => {
    const { drawBuilding, fortressTower, gateSprite, pool, flagStyle } = await import(GENERATOR);
    const { sprite } = await import('../../assets/source/generators/meadow-kit.mjs');
    const hall = (kind: string) => () => sprite(226, 230, 113, 168, (c: unknown) => drawBuilding(c, kind));
    const sources: Record<string, () => { ctx: Parameters<typeof toPropCanvas>[0]; w: number; h: number }> = {
      'hall-forge': hall('forge'), 'hall-armorer': hall('armorer'), 'hall-healer': hall('healer'), 'hall-barracks': hall('barracks'),
      pavilion: hall('tent'), 'tower-watch': () => fortressTower(false), 'gate-tower': () => fortressTower(true),
      'gate-arch-meadow': () => gateSprite(), fountain: () => pool(), 'flag-teal': () => flagStyle(1, true), 'flag-crimson': () => flagStyle(0, true),
    };
    for (const [name, spec] of Object.entries(STRUCTURES)) {
      const art = sources[name]();
      expect([art.w, art.h], name).toEqual(spec.source);
      const snapped = toPropCanvas(art.ctx);
      const f = atlas.frames[name];
      const [dx, dy] = [spec.anchorAt[0] - f.anchorX, spec.anchorAt[1] - f.anchorY];
      let differ = 0;
      let drawn = 0;
      let edge = 0;
      for (let y = 0; y < art.h; y += 1) for (let x = 0; x < art.w; x += 1) {
        const [fx, fy] = [x - dx, y - dy];
        const inFrame = fx >= 0 && fy >= 0 && fx < f.w && fy < f.h;
        const i = ((f.y + fy) * sheet.width + f.x + fx) * 4;
        const atlasPixel = inFrame ? [...sheet.rgba.subarray(i, i + 4)].join() : '0,0,0,0';
        const spritePixel = snapped.opaque(x, y) ? [...snapped.data.subarray((y * art.w + x) * 4, (y * art.w + x) * 4 + 4)].join() : '0,0,0,0';
        if (spritePixel !== '0,0,0,0') drawn += 1;
        if (spritePixel !== '0,0,0,0' && (x === 0 || y === 0 || x === art.w - 1 || y === art.h - 1)) edge += 1;
        if (atlasPixel !== spritePixel) differ += 1;
      }
      expect(drawn, `${name} drawn`).toBeGreaterThan(0);
      // Art on the sprite's border was cut off by the canvas (the preview's 248 px gate canvas clipped the near pillar's foot).
      expect(edge, `${name} pixels on its sprite's edge (clipped)`).toBe(0);
      expect(differ, `${name} pixels that differ from the snapped preview sprite`).toBe(0);
    }
  });

  it('offers the training hall as the home entrance, with the interaction left to the placer', async () => {
    const { meadowHomeEntrance, renderMeadowStructures } = await import(GENERATOR);
    const entrance = meadowHomeEntrance();
    const barracks = renderMeadowStructures().find((f: { name: string }) => f.name === 'hall-barracks');
    expect(entrance.name).toBe('home-entrance');
    expect(entrance.interact).toBeUndefined();
    expect({ ...entrance, name: 'hall-barracks' }).toEqual(barracks);
  });
});

// Meadow Task 4: the fence, cots and blankets, straw dummies, trees, bushes and ground decals from the preview, as camp prop
// frames. The fence, beds and dummies replace today's in place; the rails, blankets, trees, bushes and decals are placed by
// Tasks 6 and 7. Every frame is the named preview sprite, snapped to the palette, with the plan's sprite pixel on its anchor.
const FURNISHINGS = '../../assets/source/generators/meadow-furnishings.mjs';
const NATURE = '../../assets/source/generators/meadow-nature.mjs';
const camp = manifest.maps.find(m => m.id === 'camp')!;
const images = new Map<string, { width: number; rgba: Uint8Array }>();
/** A frame of any atlas: its rectangle and an alpha test in its own pixel coordinates (false outside it). */
function frameOf(atlasKey: string, name: string) {
  const def = manifest.atlases[atlasKey];
  const f = def.frames[name];
  if (!images.has(def.image)) images.set(def.image, decodePng(readFileSync(join(PUBLIC, def.image))));
  const { width, rgba } = images.get(def.image)!;
  const at = (x: number, y: number) => f !== undefined && x >= 0 && y >= 0 && x < f.w && y < f.h && rgba[((f.y + y) * width + f.x + x) * 4 + 3] > 0;
  const rgb = (x: number, y: number) => [...rgba.subarray(((f.y + y) * width + f.x + x) * 4, ((f.y + y) * width + f.x + x) * 4 + 3)].join();
  return { f, at, rgb };
}
const opaqueAt = (name: string) => frameOf('camp-props', name).at;
type Art = { ctx: Parameters<typeof toPropCanvas>[0]; w: number; h: number; ax: number; ay: number };
/**
 * The frame is the sprite, snapped to the palette, with `anchorAt` on the frame's anchor, pixel for pixel (`keep` limits
 * the sprite's pixels that count), and the sprite has no art on its canvas edge (art there was cut off by the canvas).
 */
function expectSnappedSprite(name: string, art: Art, anchorAt: [number, number], keep: (x: number, y: number) => boolean = () => true) {
  const snapped = toPropCanvas(art.ctx);
  const f = atlas.frames[name];
  expect(f, `${name} in camp-props`).toBeDefined();
  const [dx, dy] = [anchorAt[0] - f.anchorX, anchorAt[1] - f.anchorY];
  let differ = 0;
  let drawn = 0;
  let edge = 0;
  for (let y = 0; y < art.h; y += 1) for (let x = 0; x < art.w; x += 1) {
    const [fx, fy] = [x - dx, y - dy];
    const inFrame = fx >= 0 && fy >= 0 && fx < f.w && fy < f.h;
    const i = ((f.y + fy) * sheet.width + f.x + fx) * 4;
    const atlasPixel = inFrame ? [...sheet.rgba.subarray(i, i + 4)].join() : '0,0,0,0';
    const spritePixel = snapped.opaque(x, y) && keep(x, y) ? [...snapped.data.subarray((y * art.w + x) * 4, (y * art.w + x) * 4 + 4)].join() : '0,0,0,0';
    if (snapped.opaque(x, y) && (x === 0 || y === 0 || x === art.w - 1 || y === art.h - 1)) edge += 1;
    if (spritePixel !== '0,0,0,0') drawn += 1;
    if (atlasPixel !== spritePixel) differ += 1;
  }
  expect(drawn, `${name} drawn`).toBeGreaterThan(0);
  expect(edge, `${name} pixels on its sprite's edge (clipped)`).toBe(0);
  expect(differ, `${name} pixels that differ from the snapped preview sprite`).toBe(0);
  // No pixel of the frame lies outside the sprite.
  let outside = 0;
  for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) {
    const [sx, sy] = [x + dx, y + dy];
    if (opaqueAt(name)(x, y) && (sx < 0 || sy < 0 || sx >= art.w || sy >= art.h)) outside += 1;
  }
  expect(outside, `${name} pixels outside its sprite`).toBe(0);
}

const OBJECT = (occludes: boolean): PropMeta => ({ footprint: { w: 1, d: 1 }, sortY: 32, occludes, walkable: false, layer: 'object' });
const FLOOR = (w: number): PropMeta => ({ footprint: { w, d: 1 }, sortY: 0, occludes: false, walkable: true, layer: 'floor' });
const BEDS = ['bedroll-teal', 'bedroll-crimson'] as const;
/** Bed-local coordinates (as camp-beds.test.ts): u along the bed (0 to 2), v across, from the head tile's centre. */
const SURFACE = 8;
const bedLocal = (dx: number, dy: number) => ({ u: 0.5 + (dx / 32 + (dy + SURFACE) / 16) / 2, v: 0.5 + ((dy + SURFACE) / 16 - dx / 32) / 2 });
/** Every opaque pixel of the sleeper's body in both sleep frames, relative to its feet (the head tile's centre). */
function sleeperPixels() {
  const gladiator = manifest.actors.gladiator;
  return manifest.animations[gladiator.animations.sleep!.se].frames.filter(f => f.startsWith('body/')).map(name => {
    const { f, at } = frameOf(gladiator.atlas, name);
    const px: { x: number; y: number }[] = [];
    for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) if (at(x, y)) px.push({ x: x - f.anchorX, y: y - f.anchorY });
    return { name, px };
  });
}
/** Whether a camp-props frame placed on the tile whose north vertex is the screen origin is opaque at a point relative to the head tile's centre. */
const onFrame = (name: string) => {
  const { f, at } = frameOf('camp-props', name);
  return (x: number, y: number) => at(x + f.anchorX, y + 16 + f.anchorY);
};

describe('Meadow furnishings', () => {
  async function furnishings() {
    return import(FURNISHINGS);
  }

  it('ships the fence, cots, blankets and dummies with their footprints, anchors and flags', async () => {
    const { DUMMY_SHIFT } = await furnishings();
    const table: Record<string, PropMeta> = {
      'palisade-x': OBJECT(true), 'palisade-y': OBJECT(true), 'rail-x': OBJECT(true), 'rail-y': OBJECT(true),
      'bedroll-teal': FLOOR(2), 'bedroll-crimson': FLOOR(2), 'bedroll-teal-cover': FLOOR(2), 'bedroll-crimson-cover': FLOOR(2),
      'dummy-crimson': { ...OBJECT(false), sortY: 16 }, 'dummy-teal': { ...OBJECT(false), sortY: 16 },
    };
    for (const [name, meta] of Object.entries(table)) {
      expect(atlas.frames[name], `${name} in camp-props`).toBeDefined();
      expect(atlas.frames[name].meta, name).toEqual(meta);
    }
    expect(typeof DUMMY_SHIFT).toBe('number');
  });

  it('is the named preview sprite, drawn whole, snapped and cropped, with the plan\'s sprite pixel on the anchor', async () => {
    const { timberRun, cotStyle, boundDummy, DUMMY_SHIFT } = await furnishings();
    // One fence tile is the run's half t ∈ [−32, 0) (t = sign · (x − 42)), with its post at t = −31 whole (back to t = −37).
    for (const [name, sign, closed] of [['palisade-x', 1, true], ['palisade-y', -1, true], ['rail-x', 1, false], ['rail-y', -1, false]] as const) {
      const half = (x: number) => sign * (x - 42) >= -37 && sign * (x - 42) < 0;
      expectSnappedSprite(name, timberRun(sign, closed, 0), [42 - sign * 16, 44], half);
    }
    for (const [id, colour] of [[0, 'teal'], [1, 'crimson']] as const) {
      expectSnappedSprite(`bedroll-${colour}`, cotStyle(id), [37, 29]);
      expectSnappedSprite(`bedroll-${colour}-cover`, cotStyle(id, true), [37, 29]);
    }
    expectSnappedSprite('dummy-crimson', boundDummy(0), [40 + DUMMY_SHIFT, 56]);
    expectSnappedSprite('dummy-teal', boundDummy(1), [40 + DUMMY_SHIFT, 56]);
  });

  it('gives the near rail the preview\'s post every second tile: `rail-*-span` is the run\'s post-less half, alternating in each run', async () => {
    const { timberRun } = await furnishings();
    // Controller ruling 6 (21 Dec 2026): the preview's open run is 64 px long with one post (t = −31); Task 4's `rail-*` is its
    // post half t ∈ [−32, 0) (to t = −37 with the post), so a rail of `rail-*` alone has twice the preview's posts. The span is
    // the run's other half, t ∈ [0, 32), on the next tile: its north vertex lies one tile (±32, 16) further along the run.
    for (const [name, sign] of [['rail-x', 1], ['rail-y', -1]] as const) {
      const span = `${name}-span`;
      expect(atlas.frames[span]?.meta, span).toEqual(OBJECT(true));
      const half = (x: number) => sign * (x - 42) >= 0 && sign * (x - 42) < 32;
      expectSnappedSprite(span, timberRun(sign, false, 0), [42 + sign * 16, 60], half);
    }
    // Along each run of the near rail (between halls, towers, the gate and the corner), a post starts the run and the tiles
    // alternate post, span, post, ...
    const rails = camp.props.filter(p => /^rail-[xy]/.test(p.frame));
    const at = new Map(rails.map(p => [`${p.x},${p.y}`, p.frame]));
    let spans = 0;
    for (const p of rails) {
      const along = p.frame.startsWith('rail-x') ? 'x' : 'y';
      const before = at.get(along === 'x' ? `${p.x - 1},${p.y}` : `${p.x},${p.y - 1}`);
      const kind = (f: string) => f.endsWith('-span') ? 'span' : 'post';
      if (!before || !before.startsWith(`rail-${along}`)) expect(kind(p.frame), `${p.frame}@${p.x},${p.y} starts its run`).toBe('post');
      else expect(kind(p.frame), `${p.frame}@${p.x},${p.y} after ${before}`).not.toBe(kind(before));
      if (kind(p.frame) === 'span') spans += 1;
    }
    expect(spans).toBeGreaterThan(rails.length / 3);
  });

  it('draws both sleep frames wholly on each new cot', () => {
    // As camp-beds.test.ts: each placed bed, its sleep station on the head tile; and again with the blanket drawn over it.
    const beds = camp.props.filter(p => p.frame.startsWith('bedroll-'));
    expect(beds).toHaveLength(12);
    for (const name of BEDS) {
      const bed = onFrame(name);
      const cover = onFrame(`${name}-cover`);
      expect(atlas.frames[`${name}-cover`], `${name}-cover`).toBeDefined();
      for (const { name: frame, px } of sleeperPixels()) {
        const off = px.filter(({ x, y }) => !bed(x, y));
        expect(off.length, `${name}: ${frame} pixels off the cot`).toBe(0);
        const offUnion = px.filter(({ x, y }) => !bed(x, y) && !cover(x, y));
        expect(offUnion.length, `${name}: ${frame} pixels off the cot and its blanket`).toBe(0);
      }
    }
  });

  it('covers the sleeper\'s legs, not the head', () => {
    for (const name of BEDS) {
      const cover = onFrame(`${name}-cover`);
      expect(atlas.frames[`${name}-cover`], `${name}-cover`).toBeDefined();
      for (const { name: frame, px } of sleeperPixels()) {
        const local = px.map(p => ({ ...p, ...bedLocal(p.x + 0.5, p.y + 0.5) }));
        const legs = local.filter(p => p.u > 1.0);
        const covered = legs.filter(p => cover(p.x, p.y));
        expect(legs.length, `${name}: ${frame} has legs`).toBeGreaterThan(20);
        expect(covered.length / legs.length, `${name}: ${frame} legs under the blanket`).toBeGreaterThanOrEqual(0.6);
        const head = local.filter(p => p.u < 0.6 && cover(p.x, p.y));
        expect(head.length, `${name}: ${frame} head and shoulders under the blanket`).toBe(0);
      }
    }
  });

  it('lines each practice strike up with its target', async () => {
    const { DUMMY_SHIFT, DUMMY_TARGET } = await furnishings();
    const gladiator = manifest.actors.gladiator;
    // The practice frame whose sword reaches furthest right, and that sword's rightmost column of opaque pixels.
    const swords = manifest.animations[gladiator.animations.practice!.se].frames.map(f => f.replace(/^body\//, 'weapon-sword/'));
    const columns = swords.map(name => {
      const { f, at } = frameOf(gladiator.atlas, name);
      let right = -Infinity;
      const tip: { x: number; y: number }[] = [];
      for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) if (at(x, y)) {
        if (x - f.anchorX > right) { right = x - f.anchorX; tip.length = 0; }
        if (x - f.anchorX === right) tip.push({ x: right, y: y - f.anchorY });
      }
      return { name, right, tip };
    });
    const strike = columns.reduce((a, b) => (b.right > a.right ? b : a));
    // The target's colours, snapped to the palette as the frame was.
    const inks = ['#4b2d2a', '#d59852', '#ffd890', '#fff2bf', '#a7362f', '#ec6841', '#2d6665', '#68b19b'];
    const swatch = { canvas: { width: inks.length, height: 1 }, rgba: new Uint8ClampedArray(inks.flatMap(c => [1, 3, 5].map(i => Number.parseInt(c.slice(i, i + 2), 16)).concat(255))) };
    const snappedInks = new Set(inks.map((_, i) => [...toPropCanvas(swatch).data.subarray(i * 4, i * 4 + 3)].join()));
    const training = camp.zones.find(z => z.id === 'training')!;
    const practice = training.stations.filter(s => s.kind === 'practice');
    expect(practice).toHaveLength(4);
    for (const s of practice) {
      const i = Number(s.id.split('-')[1]);
      const dummy = camp.props.find(p => p.x === s.x + 1 && p.y === s.y - 1 && p.frame.startsWith('dummy'));
      expect(dummy?.frame, `${s.id}'s dummy at (x + 1, y − 1)`).toBe(i % 2 ? 'dummy-teal' : 'dummy-crimson');
      const { f, at, rgb } = frameOf('camp-props', dummy!.frame);
      // Screen points relative to the station's feet (its tile centre). The dummy's frame hangs from its tile's north vertex.
      const feet = tileCentre(s.x, s.y);
      const north = worldToScreen(s.x + 1, s.y - 1);
      const [left, top] = [north.x - f.anchorX - feet.x, north.y - f.anchorY - feet.y];
      // The target's outer ring, at DUMMY_TARGET from the sprite's origin (40, 74), is `oval(…, 10, 11, …)`: its rows as the
      // preview's `oval` fills them. Only pixels inside it count, so the dummy's ropes and outlines (the same dark ink) do not.
      const [cx, cy] = [40 + DUMMY_TARGET[0] - (40 + DUMMY_SHIFT) + f.anchorX, 74 + DUMMY_TARGET[1] - 56 + f.anchorY];
      const target: { x: number; y: number }[] = [];
      for (let k = -11; k <= 11; k += 1) {
        const r = Math.round(10 * Math.sqrt(1 - (k / 11.24) ** 2));
        for (let x = cx - r; x <= cx + r; x += 1) if (at(x, cy + k) && snappedInks.has(rgb(x, cy + k))) target.push({ x: x + left, y: cy + k + top });
      }
      expect(target.length, `${dummy!.frame} has a leather target`).toBeGreaterThan(200);
      const reach = Math.min(...strike.tip.flatMap(p => target.map(t => Math.max(Math.abs(t.x - p.x), Math.abs(t.y - p.y)))));
      expect(reach, `${s.id}: ${strike.name}'s tip ${JSON.stringify(strike.tip)} from the target (DUMMY_SHIFT ${DUMMY_SHIFT})`).toBeLessThanOrEqual(3);
      // The striker draws over the dummy, as in the preview: the dummy sorts before an actor on the station's tile centre.
      const [slice] = drawSlices(dummy!, f);
      expect(north.y + slice.depthOffset, `${s.id}: the dummy's sort depth vs the striker's feet`).toBeLessThan(feet.y);
    }
  });

  it('hangs the Christmas lights and wreaths on the far palisade, the lights along its top beam (Christmas hosts)', async () => {
    const { TOP_BEAM } = await furnishings();
    const seasonal = manifest.campSeasonal.christmas;
    const hosted = seasonal.props.filter(p => /^christmas-(lights|wreath)-/.test(p.frame));
    expect(hosted.length).toBeGreaterThan(0);
    for (const prop of hosted) {
      const hosts = camp.props.filter(p => p.x === prop.x && p.y === prop.y && /^(palisade|rail)-/.test(p.frame));
      expect(hosts.map(h => h.frame.split('-')[0]), prop.id).toEqual(['palisade']);
      if (!prop.frame.startsWith('christmas-lights-')) continue;
      const host = hosts[0];
      const along = host.frame === 'palisade-x' ? 1 : -1;
      // The run line at column dx from the tile's north vertex, and the top beam's top row TOP_BEAM px above it.
      const beamTop = (dx: number) => 16 + along * dx / 2 - TOP_BEAM;
      const lights = frameOf(seasonal.atlas, prop.frame);
      const fence = frameOf('camp-props', host.frame);
      let columns = 0;
      let onBeam = 0;
      for (let x = 0; x < lights.f.w; x += 1) {
        let topRow = -1;
        for (let y = 0; y < lights.f.h && topRow < 0; y += 1) if (lights.at(x, y)) topRow = y;
        if (topRow < 0) continue;
        const dx = x - lights.f.anchorX;
        columns += 1;
        expect(Math.abs(topRow - lights.f.anchorY - beamTop(dx)), `${prop.id} column ${dx}: lights' top row vs the beam's`).toBeLessThanOrEqual(4);
        if (fence.at(dx + fence.f.anchorX, Math.round(beamTop(dx)) + fence.f.anchorY)) onBeam += 1;
      }
      // TOP_BEAM is where the host's art has its beam: most of the lights' columns find an opaque pixel there.
      expect(onBeam / columns, `${prop.id}: the host's top beam under the lights`).toBeGreaterThan(0.6);
    }
  });
});

describe('Meadow nature', () => {
  async function nature() {
    return import(NATURE);
  }

  it('ships one frame for each tree, cypress and bush the camp places from the preview\'s explicit lists, standing on its tile and occluding', async () => {
    const { meadowGreenery } = await nature();
    const listed = new Set<string>(meadowGreenery().map((p: { frame: string }) => p.frame));
    // Final review (dead frames): a piece the layout leaves out (no free tile near its preview point) ships no frame.
    const used = new Set(camp.props.map(p => p.frame).filter(f => /^meadow-(tree|cypress|bush)\//.test(f)));
    expect(used.size).toBeGreaterThan(10);
    for (const name of used) expect(listed.has(name), `${name} in the preview's lists`).toBe(true);
    const shipped = Object.keys(atlas.frames).filter(n => /^meadow-(tree|cypress|bush)\//.test(n));
    expect(shipped.sort()).toEqual([...used].sort());
    for (const name of shipped) {
      expect(name, 'type 0-5, size 0.8-1.1, or a bush palette and flower flag').toMatch(/^meadow-(tree|cypress)\/[0-5]\/(0\.8|0\.9|1\.0|1\.1)$|^meadow-bush\/[0-5]\/[01]$/);
      expect(atlas.frames[name].meta, name).toEqual(OBJECT(true));
    }
  });

  // Patch 2.0.6 (Avi, 22 Dec 2026: the moving mockup, at Normal speed): the fountain's water runs, and only the water.
  it('runs the camp fountain\'s water over a stone that never changes', async () => {
    const { FOUNTAIN_FRAMES, pool } = await import(GENERATOR);
    const names = ['fountain', ...Array.from({ length: 11 }, (_, i) => `fountain/${i + 1}`)];
    expect(FOUNTAIN_FRAMES).toBe(12);
    expect(camp.props.filter(p => p.frame === 'fountain').map(p => p.animation)).toEqual(['fountain']);
    expect(manifest.animations['prop-camp-props-fountain']).toEqual({ atlas: 'camp-props', frames: names, durationsMs: Array(12).fill(90), loop: true });
    expect(Object.keys(manifest.animations).filter(id => /^prop-.*-fountain$/.test(id))).toEqual(['prop-camp-props-fountain']);
    const rgba = (name: string) => {
      const f = atlas.frames[name];
      expect(f, name).toBeDefined();
      return Array.from({ length: f.w * f.h }, (_, i) => {
        const at = ((f.y + Math.floor(i / f.w)) * sheet.width + f.x + (i % f.w)) * 4;
        return [...sheet.rgba.subarray(at, at + 4)].map(v => v.toString(16).padStart(2, '0')).join('');
      });
    };
    const still = atlas.frames.fountain;
    const pictures = names.map(rgba);
    for (const name of names) {
      // The scene swaps the frame of an image it has already cut into depth slices: size, anchor and meta must not move.
      const { w, h, anchorX, anchorY, meta } = atlas.frames[name];
      expect({ w, h, anchorX, anchorY, meta }, name).toEqual({ w: still.w, h: still.h, anchorX: still.anchorX, anchorY: still.anchorY, meta: still.meta });
    }
    const moving = pictures[0].map((_, i) => new Set(pictures.map(p => p[i]))).filter(colours => colours.size > 1);
    // Every colour a moving pixel ever takes is the water's (486a71 is its shaded back edge, which a drop crosses); a stone,
    // pillar, finial or empty pixel never changes.
    const water = new Set(['486a71', '50bcb8', '6dd3c5', '7cded6', '8bf6d0', 'cde5d7', 'd9f6d1', 'efffd7', 'e9fff3'].map(c => `${c}ff`));
    expect([...new Set(moving.flatMap(colours => [...colours]))].filter(c => !water.has(c))).toEqual([]);
    // It moves at every step, the last one back to the first included.
    pictures.forEach((p, i) => {
      const next = pictures[(i + 1) % pictures.length];
      expect(p.filter((c, k) => c !== next[k]).length, `${names[i]} to the next frame`).toBeGreaterThan(400);
    });
    // The loop closes: a frame number past the end draws the first frame again.
    expect(Buffer.from(toPropCanvas(pool(12).ctx).data).equals(Buffer.from(toPropCanvas(pool(0).ctx).data))).toBe(true);
  });

  it('ships no camp-props frame that nothing draws (final review: the frames of before the Meadow camp)', () => {
    // Off the camp map, the training schedule card draws `dummy` from this atlas (the training and rest cards' other pieces
    // are props.mjs' older drawings, assets/source/generators/schedule-cards.mjs), and the fitting room's camp backdrop draws today's Arena wall
    // (maps.mjs `todayCampArena`). The secret fox's tail (2.0.7) is drawn where the fox hides, not placed on the map.
    const cards = readFileSync(join(__dirname, '..', '..', 'assets', 'source', 'generators', 'schedule-cards.mjs'), 'utf8');
    const cardFrames = [...cards.matchAll(/^\s*(?:training|rest): \[(.*)\],$/gm)].flatMap(([, list]) => [...list.matchAll(/\['([^']+)'/g)].map(([, f]) => f));
    expect(new Set(cardFrames)).toEqual(new Set(['weight-rack', 'dummy', 'weapon-rack', 'torch/0', 'log-seat', 'campfire/0']));
    const drawn = new Set<string>([
      ...camp.props.flatMap(p => [p.frame, ...(p.cover ? [p.cover] : [])]), ...(camp.groundDecals ?? []).map(d => d.frame),
      ...Object.values(manifest.animations).filter(a => a.atlas === 'camp-props').flatMap(a => a.frames), ...cardFrames,
    ]);
    const undrawn = Object.keys(atlas.frames).filter(n => !drawn.has(n) && !/^arena-wall\/\d+$/.test(n) && !/^fox-tail(-evening)?\/\d$/.test(n));
    expect(undrawn.sort()).toEqual([]);
  });

  it('ships the decals walkable on the floor layer, with no animation', () => {
    const decals = ['meadow-flowers/0', 'meadow-flowers/1', 'meadow-flowers/2', 'meadow-steps-se', 'meadow-steps-sw', 'meadow-yard', 'meadow-dust', 'meadow-ring'];
    const animated = new Set(Object.values(manifest.animations).flatMap(a => a.frames));
    for (const name of decals) {
      expect(atlas.frames[name], `${name} in camp-props`).toBeDefined();
      expect(atlas.frames[name].meta, name).toEqual(FLOOR(1));
      expect(animated.has(name), `${name} animated`).toBe(false);
      expect(Object.keys(atlas.frames).filter(n => n.startsWith(`${name}/`)), `${name} has no animation frames`).toEqual([]);
    }
    expect(camp.props.filter(p => decals.includes(p.frame) && p.animation)).toEqual([]);
  });

  it('is the named preview sprite, drawn whole, snapped and cropped, with its centre or trunk on the tile centre', async () => {
    const { treeStyle, hedgeStyle, DECALS } = await nature();
    const { hashSeed } = await import('../../assets/source/tools/random.mjs');
    for (const name of Object.keys(atlas.frames).filter(n => /^meadow-(tree|cypress|bush)\//.test(n))) {
      const [kind, a, b] = name.split('/');
      const art = kind === 'meadow-bush' ? hedgeStyle(Number(a), hashSeed(name), b === '1') : treeStyle(Number(a), Number(b), hashSeed(name), kind === 'meadow-cypress');
      expectSnappedSprite(name, art, [art.ax, art.ay - 16]);
    }
    for (const [name, make] of Object.entries(DECALS as Record<string, () => Art>)) {
      const art = make();
      expectSnappedSprite(name, art, [art.ax, art.ay - 16]);
    }
  });
});

// Meadow Task 5: the Arena from the preview's `drawArena` (arena.js): two 740 × 550 faces with the ring centre, vertex (23, 23),
// on pixel (370, 340), cut into 16 `arena-meadow/<index>` segments (today's segment geometry), the two `arena-meadow-gate-<side>`
// posts and the `arena-forecourt` ground decal. A segment whose middle faces the viewer takes front-face pixels, the others
// back-face pixels, by screen column; front-face pixels below the ring's outer ground line go to the forecourt. Each segment
// keeps today's anchor, sortY and depth slices (snapshot below, map.json at b058dc1d), except that a side segment's outermost
// slice may widen outward to draw the art beyond the ring's ends. The Meadow layout (Task 6) places them: each segment on its
// `arena-wall` tile of before as `arena-meadow-<index>`, the gate posts on the gate-post tiles of before, the decal on the
// ring centre (the first ground decal), and lights the eight flames. These tests read the placed Arena from the shipped map.
const ARENA_ART = '../../assets/source/generators/meadow-arena.mjs';
/** Today's arena-wall entries: index, anchor tile, sortY and slices as [left, width, depthOffset] (map.json at b058dc1d). */
const TODAY_ARENA_WALLS: [number, number, number, number, [number, number, number][]][] = [
  [0, 29, 24, 33, [[-57, 9, 21.5], [-48, 32, 33], [-16, 32, 27.5], [16, 32, 18], [48, 16, 5.5]]],
  [1, 28, 25, 41, [[-31, 15, 40.5], [-16, 32, 39.5], [16, 10, 34.5]]],
  [2, 25, 28, 41, [[-26, 10, 34.5], [-16, 32, 39.5], [16, 15, 40.5]]],
  [3, 24, 29, 33, [[-64, 16, 5], [-48, 32, 17.5], [-16, 32, 27], [16, 32, 33], [48, 9, 22.5]]],
  [4, 21, 29, 47, [[-37, 21, 14], [-16, 32, 37], [16, 32, 46.5], [48, 16, 39.5]]],
  [5, 19, 28, 44, [[-29, 13, 23], [-16, 32, 43.5], [16, 21, 40]]],
  [6, 17, 26, 48, [[-28, 12, 47.5], [-16, 32, 47.5], [16, 21, 34]]],
  [7, 16, 24, 36, [[-36, 20, 39], [-16, 32, 43], [16, 32, 30], [48, 16, 7]]],
  [8, 16, 21, 33, [[-64, 16, 38.5], [-48, 32, 46.5], [-16, 32, 39], [16, 32, 27], [48, 9, 18.5]]],
  [9, 17, 19, 15, [[-58, 10, 23.5], [-48, 32, 33], [-16, 32, 28.5], [16, 32, 25], [48, 18, 23]]],
  [10, 19, 17, 15, [[-66, 18, 23], [-48, 32, 24.5], [-16, 32, 28.5], [16, 32, 33], [48, 10, 24.5]]],
  [11, 21, 16, 33, [[-57, 9, 18.5], [-48, 32, 27], [-16, 32, 38.5], [16, 32, 46.5], [48, 16, 39.5]]],
  [12, 24, 16, 36, [[-64, 16, 6], [-48, 32, 29], [-16, 32, 43], [16, 20, 39]]],
  [13, 26, 17, 48, [[-37, 21, 30], [-16, 32, 47.5], [16, 12, 47.5]]],
  [14, 28, 19, 44, [[-37, 21, 39.5], [-16, 32, 43.5], [16, 13, 24.5]]],
  [15, 29, 21, 47, [[-64, 16, 38.5], [-48, 32, 46.5], [-16, 32, 37.5], [16, 21, 15]]],
];
/** The segments at the ring's left and right ends: the only ones whose outermost slice may widen (outward). */
const SIDE_SEGMENTS: Record<number, 'left' | 'right'> = { 5: 'left', 6: 'left', 13: 'right', 14: 'right' };
/** Walkable tiles within 3 of the ring or on the gate road that today's wall segments and gate posts hide (b058dc1d). */
const TODAY_ARENA_HIDDEN = [
  '15,20', '15,21', '15,22', '15,23', '15,24', '16,18', '16,19', '17,17', '18,16', '19,16', '20,15', '21,15', '22,15',
  '22,28', '23,15', '23,28', '24,15', '25,27', '27,25', '28,22', '28,23',
];
/**
 * The staging stations the Meadow front stands and gate pillars would hide at (27, 23), (27, 24), (24, 27) and (23, 27): Task 6
 * moved each to the nearest free tile no Arena art hides.
 */
const STAGING_MOVED: Record<string, [number, number]> = {
  'arena-staging-0': [26, 23], 'arena-staging-1': [25, 24], 'arena-staging-5': [24, 25], 'arena-staging-6': [22, 27],
};
/** The Arena of before: its wall segments and gate posts (the fitting room's today-camp still draws them). */
const TODAY_ARENA = /^arena-(wall\/|gate-post-)/;
/** The gate posts' tiles of before, where the Meadow gate posts stand. */
const TODAY_GATE_POSTS: Record<string, [number, number]> = { 'arena-meadow-gate-left': [26, 28], 'arena-meadow-gate-right': [28, 26] };
type Placed = { id: string; frame: string; x: number; y: number; w: number; d: number; sortY: number; layer: PropMeta['layer']; occludes: boolean; slices?: DepthSlice[] };

describe('Meadow Arena', () => {
  const [cx, cy] = camp.arena!.centre;
  const R = camp.arena!.radius;
  const centre = worldToScreen(cx, cy);
  /** The ring's outer ground line (R + 0.45) at screen column offset `x` from the centre: its front (+) or back (−) y, or null past its ends. */
  const groundLine = (x: number, side: 1 | -1) => {
    const half = 32 * (R + 0.45) * Math.SQRT2;
    return Math.abs(x) <= half ? side * (half / 2) * Math.sqrt(1 - (x / half) ** 2) : null;
  };
  const metaOf = (frame: string) => atlas.frames[frame].meta as PropMeta & { slices?: DepthSlice[] };
  /** The Meadow Arena as the map places it: the segments and the gate posts. */
  const meadowArena = (): Placed[] => camp.props.filter(p => /^arena-meadow/.test(p.frame))
    .map(({ id, frame, x, y, w, d, sortY, layer, occludes, slices }) => ({ id, frame, x, y, w, d, sortY, layer, occludes, slices }));
  /** A placed camp-props frame as the scene draws it (as tests/fixtures/camp-occluders.ts reads the shipped map). */
  const occluderOf = (p: Placed): Occluder & { id: string } => {
    const f = atlas.frames[p.frame];
    const a = worldToScreen(p.x, p.y);
    const slices = drawSlices(p, f).map(s => ({ x0: a.x + s.left, x1: a.x + s.left + s.width, depth: a.y + s.depthOffset }));
    return { id: p.id, image: { left: a.x - f.anchorX, top: a.y - f.anchorY, width: f.w, height: f.h, slices }, alphaAt: (x, y) => sheet.rgba[((f.y + y) * sheet.width + f.x + x) * 4 + 3] };
  };
  /** The forecourt decal on the ring centre, as the Meadow layout lists it: a floor image under everyone. */
  const forecourt = (): Placed => ({ id: 'arena-forecourt', frame: 'arena-forecourt', x: cx, y: cy, w: 1, d: 1, sortY: 0, layer: metaOf('arena-forecourt').layer, occludes: false });

  it('places the 16 Meadow segments on the Arena\'s tiles of before, with its anchors, sortY and slices', () => {
    const walls = camp.props.filter(p => p.frame.startsWith('arena-meadow/'));
    expect(walls).toHaveLength(16);
    const widened: number[] = [];
    for (const [index, x, y, sortY, slices] of TODAY_ARENA_WALLS) {
      const p = walls.find(w => w.frame === `arena-meadow/${index}`)!;
      const m = metaOf(`arena-meadow/${index}`);
      expect({ id: p.id, x: p.x, y: p.y, w: p.w, d: p.d, sortY: p.sortY, layer: p.layer, occludes: p.occludes, walkable: p.walkable, slices: p.slices })
        .toEqual({ id: `arena-meadow-${index}`, x, y, w: 1, d: 1, sortY, layer: 'object', occludes: true, walkable: false, slices: m.slices });
      expect({ ...m, slices: undefined }, `arena-meadow/${index}`).toEqual({ footprint: { w: 1, d: 1 }, sortY, occludes: true, walkable: false, layer: 'object', slices: undefined });
      const shipped = m.slices!.map(s => [s.left, s.width, s.depthOffset]);
      expect(shipped.length, `arena-meadow/${index}`).toBe(slices.length);
      // Only a side segment's outermost slice may change: wider, away from the ring, with the same depth and inner edge.
      const end = SIDE_SEGMENTS[index] === 'left' ? 0 : SIDE_SEGMENTS[index] === 'right' ? slices.length - 1 : -1;
      shipped.forEach(([left, width, depth], k) => {
        const [l, w, d] = slices[k];
        if (k !== end || (left === l && width === w)) { expect([left, width, depth], `arena-meadow/${index} slice ${k}`).toEqual([l, w, d]); return; }
        widened.push(index);
        expect(depth, `arena-meadow/${index} slice ${k} depth`).toBe(d);
        if (SIDE_SEGMENTS[index] === 'left') expect([left + width, left < l], `arena-meadow/${index} slice ${k} widens left`).toEqual([l + w, true]);
        else expect([left, left + width > l + w], `arena-meadow/${index} slice ${k} widens right`).toEqual([l, true]);
        expect(width - w, `arena-meadow/${index} slice ${k} widening`).toBeLessThanOrEqual(40);
      });
    }
    // The art reaches past both ends of the ring, so both sides widen.
    expect(widened.some(i => SIDE_SEGMENTS[i] === 'left') && widened.some(i => SIDE_SEGMENTS[i] === 'right'), `widened ${widened}`).toBe(true);
    // The Arena of before is gone: its segments and gate posts are no longer placed; the Meadow gate posts stand on their
    // tiles; the forecourt is the first ground decal, on the ring centre, never a prop. What the placed Arena hides is checked
    // below ("sorts walkers at the Arena gate and the stands").
    expect(camp.props.filter(p => TODAY_ARENA.test(p.frame))).toEqual([]);
    expect(camp.props.filter(p => /^arena-meadow-gate-/.test(p.frame)).map(p => [p.frame, p.x, p.y]).sort())
      .toEqual(Object.entries(TODAY_GATE_POSTS).map(([frame, [x, y]]) => [frame, x, y]).sort());
    expect(camp.props.filter(p => p.frame === 'arena-forecourt')).toEqual([]);
    expect(camp.groundDecals?.[0]).toEqual({ frame: 'arena-forecourt', x: cx, y: cy });
    expect(campOccluders().filter(o => /^arena-/.test(o.id)).map(o => o.id).sort()).toEqual(meadowArena().map(p => p.id).sort());
  });

  it('cuts the faces by facing and screen column, and sends what lies below the front ground line to the forecourt', async () => {
    const { renderMeadowArena } = await import(ARENA_ART);
    const faces = renderMeadowArena();
    expect(faces.anchor).toEqual([370, 340]);
    expect([faces.back.canvas.width, faces.back.canvas.height, faces.front.canvas.width, faces.front.canvas.height]).toEqual([740, 550, 740, 550]);
    const snapped = { back: toPropCanvas(faces.back), front: toPropCanvas(faces.front) };
    for (const [name, c] of Object.entries(snapped)) {
      let edge = 0;
      for (let y = 0; y < 550; y += 1) for (let x = 0; x < 740; x += 1) if (c.opaque(x, y) && (x === 0 || y === 0 || x === 739 || y === 549)) edge += 1;
      expect(edge, `${name} face pixels on its canvas edge (clipped)`).toBe(0);
    }
    const props = meadowArena();
    expect(props.map(p => p.frame).sort()).toEqual([...TODAY_ARENA_WALLS.map(([i]) => `arena-meadow/${i}`), 'arena-meadow-gate-left', 'arena-meadow-gate-right'].sort());
    for (const p of props) {
      const { f, at, rgb } = frameOf('camp-props', p.frame);
      const k = p.frame.startsWith('arena-meadow/') ? Number(p.frame.split('/')[1]) : null;
      const mid = k === null ? 45 : ((k + 0.5) * 22.5 * Math.PI) / 180;
      const front = k === null || Math.cos(mid) + Math.sin(mid) > 0;
      const face = front ? snapped.front : snapped.back;
      const a = worldToScreen(p.x, p.y);
      let pixels = 0;
      let wrong = 0;
      let below = 0;
      let side = 0;
      for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) {
        if (!at(x, y)) continue;
        pixels += 1;
        // The pixel's offset from the ring centre on screen, and its place on the face.
        const [X, Y] = [a.x - centre.x + x - f.anchorX, a.y - centre.y + y - f.anchorY];
        const [fx, fy] = [370 + X, 340 + Y];
        const facePixel = face.opaque(fx, fy) ? [...face.data.subarray((fy * 740 + fx) * 4, (fy * 740 + fx) * 4 + 3)].join() : null;
        if (facePixel !== rgb(x, y)) wrong += 1;
        const line = groundLine(X + 0.5, 1);
        if (front && line !== null && Y + 0.5 > line) below += 1;
        if (k === null && (X + 0.5 < 0) !== (p.frame === 'arena-meadow-gate-left')) side += 1;
      }
      expect(pixels, `${p.frame} has art`).toBeGreaterThan(0);
      expect(wrong, `${p.frame} pixels that differ from its ${front ? 'front' : 'back'} face`).toBe(0);
      expect(below, `${p.frame} front-face pixels below the ground line`).toBe(0);
      expect(side, `${p.frame} pixels on the other side of the gate`).toBe(0);
    }
  });

  it('draws the preview\'s Arena whole through the frames\' slices: forecourt, then the back face, then the front face', async () => {
    const { renderMeadowArena, meadowForecourt } = await import(ARENA_ART);
    const faces = renderMeadowArena();
    const ground = meadowForecourt();
    // The forecourt sprite: meadowGround's forecourt oval and stone bands, drawn whole, its anchor on the ring centre.
    const groundCanvas = toPropCanvas(ground.ctx);
    let edge = 0;
    for (let y = 0; y < ground.h; y += 1) for (let x = 0; x < ground.w; x += 1) if (groundCanvas.opaque(x, y) && (x === 0 || y === 0 || x === ground.w - 1 || y === ground.h - 1)) edge += 1;
    expect(edge, 'forecourt pixels on its canvas edge (clipped)').toBe(0);
    const [W, H, OX, OY] = [800, 640, 400, 400];
    const blank = () => new Uint8Array(W * H * 4);
    const put = (buffer: Uint8Array, x: number, y: number, rgba: ArrayLike<number>) => {
      if (x >= 0 && y >= 0 && x < W && y < H) buffer.set(Array.from(rgba).slice(0, 4), (y * W + x) * 4);
    };
    // The preview paints the ground's forecourt, then the back face, then the front face.
    const expected = blank();
    for (const [c, [ax, ay]] of [[groundCanvas, ground.anchor], [toPropCanvas(faces.back), faces.anchor], [toPropCanvas(faces.front), faces.anchor]] as const) {
      for (let y = 0; y < c.height; y += 1) for (let x = 0; x < c.width; x += 1) if (c.opaque(x, y)) put(expected, OX + x - ax, OY + y - ay, c.data.subarray((y * c.width + x) * 4, (y * c.width + x) * 4 + 4));
    }
    // The game draws the forecourt decal under everything, then each arena frame's slices in depth order.
    const actual = blank();
    const pixel = (f: { x: number; y: number }, x: number, y: number) => sheet.rgba.subarray(((f.y + y) * sheet.width + f.x + x) * 4, ((f.y + y) * sheet.width + f.x + x) * 4 + 4);
    const decal = atlas.frames['arena-forecourt'];
    for (let y = 0; y < decal.h; y += 1) for (let x = 0; x < decal.w; x += 1) {
      if (pixel(decal, x, y)[3]) put(actual, OX + x - decal.anchorX, OY + y - decal.anchorY, pixel(decal, x, y));
    }
    const items = meadowArena().flatMap(p => {
      const f = atlas.frames[p.frame];
      const a = worldToScreen(p.x, p.y);
      return drawSlices(p, f).map(s => ({ depth: a.y + s.depthOffset, f, a, s }));
    }).sort((p, q) => p.depth - q.depth);
    for (const { f, a, s } of items) {
      for (let x = Math.max(0, s.left + f.anchorX); x < Math.min(f.w, s.left + s.width + f.anchorX); x += 1) for (let y = 0; y < f.h; y += 1) {
        if (pixel(f, x, y)[3]) put(actual, OX + a.x - centre.x + x - f.anchorX, OY + a.y - centre.y + y - f.anchorY, pixel(f, x, y));
      }
    }
    let differ = 0;
    const where: string[] = [];
    for (let i = 0; i < W * H; i += 1) {
      if (expected.subarray(i * 4, i * 4 + 4).join() === actual.subarray(i * 4, i * 4 + 4).join()) continue;
      differ += 1;
      if (where.length < 8) where.push(`${(i % W) - OX},${Math.floor(i / W) - OY}`);
    }
    expect(differ, `pixels that differ from the preview's Arena, e.g. ${where.join(' ')}`).toBe(0);
  });

  it('ships the forecourt as a walkable floor decal that never hides anyone', () => {
    expect(atlas.frames['arena-forecourt'].meta).toEqual(FLOOR(1));
    const tiles: { x: number; y: number }[] = [];
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= R + 4) tiles.push({ x, y });
    expect([...hiddenTiles(tiles, [occluderOf(forecourt())])]).toEqual([]);
  });

  it('sorts walkers at the Arena gate and the stands', () => {
    const tiles = new Map<string, { x: number; y: number }>();
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) {
      if (camp.walkable[y][x] === '1' && Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - R) <= 3) tiles.set(`${x},${y}`, { x, y });
    }
    for (const t of gateRoadTiles(camp)) tiles.set(`${t.x},${t.y}`, t);
    // The occluders the map uses: the placed Meadow frames, and the forecourt decal on the ring centre.
    const occluders = [...meadowArena().map(occluderOf), occluderOf(forecourt())];
    expect(occluders).toHaveLength(19);
    const hidden = hiddenTiles(tiles.values(), occluders);
    expect(TODAY_ARENA_HIDDEN.filter(k => !hidden.has(k)), 'tiles hidden today that the new stands show').toEqual([]);
    // Anything newly hidden stands behind the back stands (its feet above the ring's outer back ground line, which past the
    // ring's ends, where the end pillars stand, continues level with them) or inside the ring behind the front stands: correct
    // depth either way (controller ruling, 21 Dec 2026).
    const behind = (k: string) => {
      const feet = tileCentre(...(k.split(',').map(Number) as [number, number]));
      return feet.y - centre.y < (groundLine(feet.x - centre.x, -1) ?? 0);
    };
    const behindFront = (k: string) => {
      const [x, y] = k.split(',').map(Number);
      return Math.hypot(x + 0.5 - cx, y + 0.5 - cy) < R && tileCentre(x, y).y > centre.y;
    };
    expect([...hidden].filter(k => !TODAY_ARENA_HIDDEN.includes(k) && !behind(k) && !behindFront(k)), 'newly hidden tiles behind neither stands').toEqual([]);
    // No arena-ring or staging station is hidden (Task 6 moved four staging stations). No gate-road tile, no tile on the path
    // from the Arena gate to its centre, and no walkable tile within 2 of the gate (the ring's 45° point) is hidden.
    const stations = camp.zones.find(z => z.id === 'arena')!.stations;
    const hiddenStations = (kind: string) => stations.filter(s => s.kind === kind && hiddenTiles([s], occluders).size).map(s => s.id);
    expect(stations.filter(s => s.kind === 'arena-ring')).toHaveLength(12);
    expect(stations.filter(s => s.kind === 'arena-staging')).toHaveLength(22);
    expect(hiddenStations('arena-ring'), 'hidden arena-ring stations').toEqual([]);
    expect(hiddenStations('arena-staging'), 'hidden arena-staging stations').toEqual([]);
    for (const [id, [x, y]] of Object.entries(STAGING_MOVED)) expect(stations.find(s => s.id === id), id).toMatchObject({ x, y });
    expect([...hiddenTiles(gateRoadTiles(camp), occluders)], 'hidden gate-road tiles').toEqual([]);
    const node = (id: string) => camp.paths.nodes.find(n => n.id === id)!;
    const path = findPath(gridFromMap(camp), node('arena-gate'), node('arena-centre'));
    expect(path?.length).toBeGreaterThan(1);
    expect([...hiddenTiles(path!, occluders)], 'hidden tiles on the way from the Arena gate to its centre').toEqual([]);
    const [gx, gy] = [cx + R * Math.SQRT1_2, cy + R * Math.SQRT1_2];
    const gate: { x: number; y: number }[] = [];
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) {
      if (camp.walkable[y][x] === '1' && Math.hypot(x + 0.5 - gx, y + 0.5 - gy) <= 2) gate.push({ x, y });
    }
    expect(gate.length).toBeGreaterThanOrEqual(6);
    expect([...hiddenTiles(gate, occluders)], 'hidden tiles at the gate').toEqual([]);
  });

  it('puts the eight Arena flames on the preview\'s flame points; the Meadow gate posts carry no light', async () => {
    const { ARENA_FLAMES } = await import('../../assets/source/generators/maps.mjs');
    const listed = [[18.69, 16.75], [16.75, 18.69], [24.89, 15.05], [15.05, 24.89], [26.9, 17.47], [17.47, 26.9], [27.2, 24.67], [24.67, 27.2]];
    expect(ARENA_FLAMES).toHaveLength(8);
    ARENA_FLAMES.forEach((l: { x: number; y: number }, i: number) => {
      expect(l).toEqual({ x: l.x, y: l.y, kind: 'torch', radius: 2, color: 'fire2' });
      expect([Math.abs(l.x - listed[i][0]) <= 0.01, Math.abs(l.y - listed[i][1]) <= 0.01], `flame ${i} at ${l.x},${l.y}`).toEqual([true, true]);
      // The Meadow layout (Task 6) lights them.
      expect(camp.lights, `flame ${i} in the camp's lights`).toContainEqual(l);
    });
    // The camp scene draws each light's glow 24 px above its point (`buildLights`): every glow sits on a preview flame.
    const flames = [-1, 1].flatMap(s => [[62, -193], [315, -121], [302, -50], [81, 70]].map(([x, y]) => `${x * s},${736 + y}`));
    const glows = ARENA_FLAMES.map((l: { x: number; y: number }) => { const p = worldToScreen(l.x, l.y); return `${p.x},${p.y - 24}`; });
    expect(glows.sort()).toEqual(flames.sort());
    for (const name of ['arena-meadow-gate-left', 'arena-meadow-gate-right']) expect(atlas.frames[name].meta, name).toEqual(OBJECT(true));
    // The gate posts of before stood nowhere once the Meadow layout replaced them (the fitting room's today-camp draws only
    // today's Arena wall), so the final review removed them with their light: changed deliberately from the pin on their light.
    for (const name of ['arena-gate-post-left', 'arena-gate-post-right']) expect(atlas.frames[name], name).toBeUndefined();
    expect(camp.lights.filter(l => /^arena-gate-post-/.test(l.kind ?? ''))).toEqual([]);
    expect(camp.lights.filter(l => /^arena-/.test(l.kind ?? ''))).toEqual([]);
  });
});

describe('ground decals (Meadow)', () => {
  it('types a map\'s ground decals: a props-atlas frame on a tile', () => {
    expectTypeOf<MapData['groundDecals']>().toEqualTypeOf<{ frame: string; x: number; y: number }[] | undefined>();
    const decals: NonNullable<MapData['groundDecals']> = [{ frame: 'arena-forecourt', x: 23, y: 23 }];
    expect(decals.every(d => atlas.frames[d.frame]?.meta?.layer === 'floor')).toBe(true);
  });

  it('draws the decals in order on their tiles\' north vertices, after the ground and before the props (render-map)', async () => {
    const { drawGroundDecals } = await import('../../assets/source/tools/ground-decals.mjs');
    const calls: unknown[][] = [];
    const draw = (...args: unknown[]) => { calls.push(args); };
    drawGroundDecals({ propsAtlas: 'camp-props', groundDecals: [{ frame: 'arena-forecourt', x: 23, y: 23 }, { frame: 'meadow-dust', x: 10, y: 4 }] }, draw);
    expect(calls).toEqual([['camp-props', 'arena-forecourt', 0, 736], ['camp-props', 'meadow-dust', 192, 224]]);
    calls.length = 0;
    drawGroundDecals(camp, draw);
    // The Meadow camp (Task 6) lists the forecourt first, on the ring centre's north vertex.
    expect(calls).toHaveLength(camp.groundDecals!.length);
    expect(calls[0]).toEqual(['camp-props', 'arena-forecourt', 0, 736]);
    // render-map.mjs draws them between its ground-tile loop and the props.
    const source = readFileSync(join(__dirname, '..', '..', 'assets', 'source', 'tools', 'render-map.mjs'), 'utf8');
    const [ground, decals, props] = ['draw(map.tilesAtlas, map.groundFrames', 'drawGroundDecals(map, draw)', 'addProps(map.propsAtlas, map.props)'].map(s => source.indexOf(s));
    expect(ground).toBeGreaterThan(0);
    expect([ground < decals, decals < props]).toEqual([true, true]);
  });
});
