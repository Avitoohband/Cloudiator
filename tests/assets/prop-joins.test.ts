// 2.0.6: props cut from one picture along a straight edge (the Arena stands, the timber rails) are drawn without a seam at any zoom
// (src/game/prop-joins.ts says why there was one). The maps' art is read from the shipped atlases; tests/browser/camp-seams.spec.ts
// looks at the drawn floor.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type MapData } from '@/game/assets';
import { drawSlices } from '@/game/depth';
import { worldToScreen } from '@/game/iso';
import { joinBleeds, joinedSides, sliceColumns } from '@/game/prop-joins';
import { decodePng } from '../../assets/source/tools/png.mjs';

const manifest = loadAssetManifest();
const PUBLIC = join(__dirname, '..', '..', 'public', 'assets');
const sheets = new Map<string, { width: number; rgba: Uint8Array }>();
const sheetOf = (key: string) => {
  if (!sheets.has(key)) sheets.set(key, decodePng(readFileSync(join(PUBLIC, manifest.atlases[key].image))));
  return sheets.get(key)!;
};
const camp = manifest.maps.find(m => m.id === 'camp')!;

/** A placed prop's art: its first and last drawn columns (world x) and the world rows opaque in each. */
function edgesOf(map: MapData, prop: MapData['props'][number]) {
  const f = manifest.atlases[map.propsAtlas].frames[prop.frame];
  const sheet = sheetOf(map.propsAtlas);
  const s = worldToScreen(prop.x, prop.y);
  const [x0, y0] = [s.x - f.anchorX, s.y - f.anchorY];
  const rows = (x: number) => Array.from({ length: f.h }, (_, y) => y).filter(y => sheet.rgba[((f.y + y) * sheet.width + f.x + x) * 4 + 3] > 0).map(y => y0 + y);
  let [first, last] = [0, f.w - 1];
  while (first < last && !rows(first).length) first += 1;
  while (last > first && !rows(last).length) last -= 1;
  return { id: prop.id, frame: prop.frame, first: x0 + first, last: x0 + last, firstRows: new Set(rows(first)), lastRows: rows(last) };
}

/** Every place in `map` where one prop's art ends along a straight edge and another's starts in the next column. */
function straightJoins(map: MapData) {
  const edges = map.props.map(p => edgesOf(map, p));
  return edges.flatMap(a => edges.filter(b => b.first === a.last + 1).map(b => ({ a, b, x: b.first, length: a.lastRows.filter(y => b.firstRows.has(y)).length })));
}

/** The world columns a prop's images draw, left to right: one [from, to) per slice. */
function drawnColumns(map: MapData, prop: MapData['props'][number]) {
  const { frames } = manifest.atlases[map.propsAtlas];
  const f = frames[prop.frame];
  const left = worldToScreen(prop.x, prop.y).x - f.anchorX;
  return drawSlices(prop, f).map(slice => sliceColumns(slice, f, joinedSides(map.props, frames).get(prop.frame)))
    .filter(c => c.width > 0).map(c => [left + c.x, left + c.x + c.width]).sort((a, b) => a[0] - b[0]);
}

/** Two separate things may touch by chance along a few pixels (the hall and a tree in the camp: 1); a picture cut in two meets along more. */
const CHANCE_PX = 4;

describe('props cut from one picture', () => {
  it('knows the joined sides of the Arena pieces and the rails, and of nothing else', () => {
    const sides = (left: boolean, right: boolean) => ({ left, right });
    const arena = Array.from({ length: 16 }, (_, k) => [`arena-meadow/${k}`, sides(k !== 5 && k !== 6, k !== 13 && k !== 14)]);
    expect(Object.fromEntries(joinedSides(camp.props, manifest.atlases['camp-props'].frames))).toEqual({
      ...Object.fromEntries(arena),
      // The carpet lies between the gate posts: only their outer sides are cut.
      'arena-meadow-gate-left': sides(true, false), 'arena-meadow-gate-right': sides(false, true),
      'rail-x': sides(false, true), 'rail-x-span': sides(true, false), 'rail-y': sides(true, false), 'rail-y-span': sides(false, true),
    });
    for (const map of manifest.maps) if (map.id !== 'camp') expect(joinedSides(map.props, manifest.atlases[map.propsAtlas].frames).size, map.id).toBe(0);
  });

  it('leaves no straight join between two props open, in any map', () => {
    expect(manifest.maps).toHaveLength(14); // The camp and the 13 maps outside it.
    let closed = 0;
    for (const map of manifest.maps) {
      const sides = joinedSides(map.props, manifest.atlases[map.propsAtlas].frames);
      for (const { a, b, x, length } of straightJoins(map)) {
        if (length <= CHANCE_PX) continue;
        expect([sides.get(a.frame)?.right, sides.get(b.frame)?.left], `${map.id}: ${a.id} meets ${b.id} at ${x} along ${length} px`).toEqual([true, true]);
        closed += 1;
      }
    }
    expect(closed).toBeGreaterThan(40);
  });

  it('draws both pieces exactly to the join, in whole world pixels, and every column of their art once', () => {
    const { frames } = manifest.atlases['camp-props'];
    const sides = joinedSides(camp.props, frames);
    for (const prop of camp.props.filter(p => sides.has(p.frame))) {
      const f = frames[prop.frame];
      const { first, last } = edgesOf(camp, prop);
      const columns = drawnColumns(camp, prop);
      const { left, right } = sides.get(prop.frame)!;
      // A joined side ends with the art, so two pieces share the join; an open side draws all of its art, at least.
      const [start, end] = [columns[0][0], columns.at(-1)![1]];
      expect(left ? start === first : start <= first, `${prop.id} draws from ${start}, its art starts at ${first}`).toBe(true);
      expect(right ? end === last + 1 : end > last, `${prop.id} draws up to ${end}, its art ends at ${last}`).toBe(true);
      expect(columns.flat().every(Number.isInteger), prop.id).toBe(true);
      for (let i = 1; i < columns.length; i += 1) expect(columns[i][0], `${prop.id} slice ${i}`).toBe(columns[i - 1][1]);
      expect(f.w, prop.id).toBe(last - first + 3);
    }
  });

  it('repeats the edge column of each joined side in two free columns of the atlas', () => {
    const def = manifest.atlases['camp-props'];
    const sheet = sheetOf('camp-props');
    const sides = joinedSides(camp.props, def.frames);
    const bleeds = joinBleeds(def.frames, sides, def.width);
    const opaque = (x: number, y: number) => sheet.rgba[(y * sheet.width + x) * 4 + 3] > 0;
    expect(bleeds).toHaveLength([...sides.values()].reduce((n, s) => n + Number(s.left) + Number(s.right), 0));
    for (const { frame, from, to, width, y, height } of bleeds) {
      const f = def.frames[frame];
      expect(from === f.x + 1 ? to + width : to - 1, `${frame}: beside its edge column`).toBe(from);
      // Two columns: a pixel at the smallest zoom reaches into the second. At the atlas's own edge the texture repeats the first.
      expect(width === 2 || to === 0 || to + width === def.width, `${frame}: ${width} columns at ${to}`).toBe(true);
      expect([y, height], frame).toEqual([f.y, f.h]);
      expect(Array.from({ length: height }, (_, row) => opaque(from, y + row)).some(Boolean), `${frame}: art in column ${from}`).toBe(true);
      for (let x = to; x < to + width; x += 1) {
        expect(Array.from({ length: height }, (_, row) => opaque(x, y + row)).some(Boolean), `${frame}: column ${x} is free`).toBe(false);
        const owner = Object.entries(def.frames).find(([name, o]) => name !== frame && x >= o.x && x < o.x + o.w && y < o.y + o.h && y + height > o.y);
        expect(owner?.[0], `${frame}: column ${x}`).toBeUndefined();
      }
    }
  });

  it('crops a prop with no joined side as before', () => {
    expect(sliceColumns({ left: -58, width: 10 }, { w: 115, anchorX: 50 }, undefined)).toEqual({ x: -8, width: 10 });
    expect(sliceColumns({ left: -58, width: 10 }, { w: 115, anchorX: 50 }, { left: true, right: true })).toEqual({ x: 1, width: 1 });
    expect(sliceColumns({ left: 48, width: 9 }, { w: 97, anchorX: 49 }, { left: true, right: true })).toEqual({ x: 96, width: 0 });
  });
});
