import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MapData } from '@/game/assets';
import { tileCentre, worldToScreen } from '@/game/iso';
import { decodePng } from '../../assets/source/tools/png.mjs';

const root = join(__dirname, '../../public/assets');
const json = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));
const manifest = json('manifest.json');
const camp: MapData = json('camp/map.json');
const sea = 0x338e9e;
type Sprite = { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } };

function sheet(key: string) {
  const atlas = manifest.atlases[key];
  const { width, height, rgba } = decodePng(readFileSync(join(root, atlas.image)));
  const frames: Record<string, Sprite> = json(atlas.data).frames;
  function offset(name: string, x: number, y: number) {
    const f = frames[name].frame;
    if (x < 0 || y < 0 || x >= f.w || y >= f.h) return -1;
    return 4 * ((f.y + y) * width + f.x + x);
  }
  function pixel(name: string, x: number, y: number) {
    const k = offset(name, x, y);
    if (k < 0) return null;
    return rgba[k + 3] ? (rgba[k] << 16) | (rgba[k + 1] << 8) | rgba[k + 2] : null;
  }
  function alpha(name: string, x: number, y: number) {
    const k = offset(name, x, y);
    return k < 0 ? 0 : rgba[k + 3];
  }
  return { frames, pixel, alpha, width, height };
}

describe('Meadow cliff ends', () => {
  // Sample the shipped wall alone. Neither the grass nor the opaque sea behind it
  // may mask missing masonry. Include the neighbouring staggered stones.
  const props = sheet(camp.propsAtlas);
  const walls = camp.groundDecals!.filter(d => d.frame.startsWith('island-cliff-')).map(d => {
    const at = worldToScreen(d.x, d.y);
    const a = props.frames[d.frame].anchorPx;
    return { name: d.frame, left: at.x - a.x, top: at.y - a.y };
  });
  const solid = (x: number, y: number) => walls.some(w => props.alpha(w.name, x - w.left, y - w.top) === 255);
  const tips = {
    west: worldToScreen(0, camp.height), east: worldToScreen(camp.width, 0),
    south: worldToScreen(camp.width, camp.height),
  };
  // The 64x32 grass diamond ends on two pixels per step. Its right
  // edge changes rows one column earlier than its left edge.
  const topAt = (x: number) => tips.south.y - Math.abs(Math.ceil((x - tips.south.x) / 2));

  it('meets the grass along both slopes without a broken pixel seam', () => {
    const gaps = [];
    for (let x = tips.west.x; x <= tips.east.x; x++) if (!solid(x, topAt(x))) gaps.push(x);
    expect(gaps).toHaveLength(0);
  });

  it.each(['west', 'east', 'south'] as const)('closes every pixel of the %s tip from grass to waterline', tip => {
    const at = tips[tip];
    const holes = [];
    const overhang = [];
    for (let x = Math.max(tips.west.x, at.x - 32); x <= Math.min(tips.east.x, at.x + 32); x++) {
      const top = topAt(x);
      for (let y = top; y <= top + 50; y++) if (!solid(x, y)) holes.push([x, y]);
    }
    // Only the rocks at the foot may project beyond the outer vertical.
    if (tip !== 'south') for (let d = 1; d <= 8; d++) for (let z = 0; z < 35; z++) {
      if (solid(at.x + (tip === 'west' ? -d : d), at.y + z)) overhang.push([d, z]);
    }
    expect(holes, 'open wall').toHaveLength(0);
    expect(overhang, 'exposed ends of shifted courses').toHaveLength(0);
  });
});

const water = sheet('camp-water');
const groups: [string, number][] = [['wave', 8], ['shine', 6], ['rowboat', 4], ['fish', 8]];
for (const edge of ['nw', 'ne', 'sw', 'se', 'n', 'e', 's', 'w', 'pile', 'keel']) groups.push(['foam-' + edge, 4]);

describe('Meadow water atlas', () => {
  it('packs every pose on one content-named page, with provenance for the art and placement data', () => {
    const def = manifest.atlases['camp-water'];
    expect(def.image).toMatch(/^camp\/water\.[a-f0-9]{10}\.png$/);
    expect(def.data).toBe('camp/water.json');
    expect(manifest.campWater).toEqual({ atlas: 'camp-water', scene: 'camp/water-scene.json' });
    for (const file of [def.image, def.data, manifest.campWater.scene]) {
      expect(manifest.provenance).toContainEqual(expect.objectContaining({ file, generator: 'assets/source/generators/meadow-water.mjs' }));
    }
    expect(water.width).toBeLessThanOrEqual(1024);
    expect(water.height).toBeLessThanOrEqual(512);
    const names = groups.flatMap(([key, n]) => Array.from({ length: n }, (_, i) => key + '-' + i));
    expect(Object.keys(water.frames).sort()).toEqual([...names, 'sailboat'].sort());
  });

  it('leaves a clear pixel inside each frame, with a stable origin and distinct poses for each sequence', () => {
    const poses = new Map<string, string>();
    for (const [name, { frame: { w, h } }] of Object.entries(water.frames)) {
      const pixels: (number | null)[] = [];
      const rim = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const c = water.pixel(name, x, y);
        pixels.push(c);
        if (c !== null && (!x || !y || x === w - 1 || y === h - 1)) rim.push([x, y]);
      }
      expect(rim, name).toEqual([]);
      expect(pixels.some(c => c !== null), name).toBe(true);
      poses.set(name, pixels.join(','));
    }
    for (const [key, n] of groups) {
      const names = Array.from({ length: n }, (_, i) => key + '-' + i);
      expect(new Set(names.map(name => poses.get(name))).size, key).toBe(n);
      expect(new Set(names.map(name => JSON.stringify(water.frames[name].anchorPx))).size, key).toBe(1);
    }
  });

  it('joins the two neighbours at (+32,16) and (-32,16) on WATER_BG through the entire wave loop', () => {
    // Compare the two pixels on each side of both joins in screen space.
    // A clear tip reveals the camera colour. Even independently timed neighbours must agree.
    const color = (i: number, x: number, y: number) => water.pixel('wave-' + i, x, y) ?? sea;
    for (let i = 0; i < 8; i++) {
      const name = 'wave-' + i;
      const { frame: { w, h }, anchorPx } = water.frames[name];
      expect([w, h, anchorPx.x, anchorPx.y]).toEqual([64, 32, 32, 0]);
      const leaks = [];
      let filled = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (water.pixel(name, x, y) === null) continue;
        filled++;
        if (Math.abs(x - 31.5) + 2 * Math.abs(y - 15.5) >= 32) leaks.push([x, y]);
      }
      expect(leaks, name).toEqual([]);
      expect(filled).toBeGreaterThan(1000);
      for (const side of [-1, 1]) {
        const join = new Set<number>();
        for (let row = 0; row < 16; row++) {
          const end = side > 0 ? 62 - 2 * row : 1 + 2 * row;
          for (const step of [0, 1]) {
            join.add(color(i, end - side * step, row + 16));
            join.add(color((i + 1) % 8, end + side * (step + 1) - side * 32, row));
          }
        }
        expect(join, name + ' side ' + side).toEqual(new Set([sea]));
      }
    }
  });

  it('moves the oar blades themselves through four positions', () => {
    const tips = Array.from({ length: 4 }, (_, i) => {
      const pixels = [];
      for (let y = 6; y < 20; y++) for (let x = 12; x < 28; x++) pixels.push(water.pixel('rowboat-' + i, x, y));
      return pixels.join(',');
    });
    expect(new Set(tips).size).toBe(4);
  });

  it('keeps the walkable centres clear even where a dock sprite overhangs its blocked tile', () => {
    const props = sheet(camp.propsAtlas);
    for (const p of camp.props.filter(o => o.frame.startsWith('dock-'))) {
      const at = worldToScreen(p.x, p.y);
      const anchor = props.frames[p.frame].anchorPx;
      const covered = [];
      for (const [y, row] of camp.walkable.entries()) for (let x = 0; x < row.length; x++) {
        if (row[x] !== '1') continue;
        const tile = tileCentre(x, y);
        if (props.pixel(p.frame, tile.x - at.x + anchor.x, tile.y - at.y + anchor.y) !== null) covered.push([x, y]);
      }
      expect(covered, p.id).toEqual([]);
    }
  });
});
