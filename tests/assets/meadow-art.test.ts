// Meadow Task 3: the halls, pavilion, towers, gate, fountain and flags from Codex's approved Meadow preview, as camp prop
// frames (art only: Task 6 places them). The table is the plan's: source sprite size, footprint, the sprite pixel that is
// the footprint's north vertex (`anchorAt`) and the flags. The redrawn gate ships as `gate-tower` and `gate-arch-meadow`
// beside today's placed `gate-pillar` and `gate-arch` (controller ruling, 21 Dec: at today's tiles the tower would hide the
// gate station), and Task 6 swaps them in. The gate sprite's canvas is 24 px taller than the preview's 248, so the near
// pillar's foot is drawn whole (controller ruling); its origin, and so `anchorAt`, is unchanged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type PropMeta } from '@/game/assets';
import { drawSlices } from '@/game/depth';
import { tileCentre, worldToScreen } from '@/game/iso';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { toPropCanvas } from '../../assets/source/tools/pixel-context.mjs';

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

  it('ships one frame for each tree, cypress and bush the preview\'s explicit lists use, standing on its tile and occluding', async () => {
    const { meadowGreenery } = await nature();
    const used = new Set<string>(meadowGreenery().map((p: { frame: string }) => p.frame));
    expect(used.size).toBeGreaterThan(10);
    const shipped = Object.keys(atlas.frames).filter(n => /^meadow-(tree|cypress|bush)\//.test(n));
    expect(shipped.sort()).toEqual([...used].sort());
    for (const name of shipped) {
      expect(name, 'type 0-5, size 0.8-1.1, or a bush palette and flower flag').toMatch(/^meadow-(tree|cypress)\/[0-5]\/(0\.8|0\.9|1\.0|1\.1)$|^meadow-bush\/[0-5]\/[01]$/);
      expect(atlas.frames[name].meta, name).toEqual(OBJECT(true));
    }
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
