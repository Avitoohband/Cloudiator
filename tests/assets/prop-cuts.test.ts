// 2.0.6: no hard vertical cut where a wide prop stands beside a small one. A wide prop draws as 32 px slices, each at the depth of
// the footprint's front edge under it (src/game/depth.ts); when a slice and a neighbouring prop sort alike, creation order decides,
// and the prop ends up behind one slice and in front of the next: a straight line through both. The maps are composed here the way the
// game draws them, and every slice boundary where two props swap places in front of each other is reported.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type MapData } from '@/game/assets';
import { drawSlices } from '@/game/depth';
import { worldToScreen } from '@/game/iso';
import { decodePng } from '../../assets/source/tools/png.mjs';

const manifest = loadAssetManifest();
const PUBLIC = join(__dirname, '..', '..', 'public', 'assets');
const sheets = new Map<string, { width: number; rgba: Uint8Array }>();
const sheetOf = (key: string) => {
  if (!sheets.has(key)) sheets.set(key, decodePng(readFileSync(join(PUBLIC, manifest.atlases[key].image))));
  return sheets.get(key)!;
};
const OPAQUE = 127; // Alpha above this counts as drawn.

type Placed = { id: string; x: number; y: number; w: number; h: number; mask: Uint8Array };

/** Every drawn pixel of every prop, stacked in draw order (depth, then creation order); returns the cuts found. */
function cutsIn(map: MapData): string[] {
  const { frames } = manifest.atlases[map.propsAtlas];
  const sheet = sheetOf(map.propsAtlas);
  const placed: Placed[] = [];
  const items: { z: number; order: number; prop: number; x: number; y: number; from: number; width: number }[] = [];
  map.props.forEach((prop, index) => {
    const f = frames[prop.frame];
    if (!f) return;
    const mask = new Uint8Array(f.w * f.h);
    for (let y = 0; y < f.h; y += 1) for (let x = 0; x < f.w; x += 1) mask[y * f.w + x] = sheet.rgba[((f.y + y) * sheet.width + f.x + x) * 4 + 3] > OPAQUE ? 1 : 0;
    const s = worldToScreen(prop.x, prop.y);
    placed.push({ id: prop.id, x: Math.trunc(s.x - f.anchorX), y: Math.trunc(s.y - f.anchorY), w: f.w, h: f.h, mask });
    for (const slice of drawSlices(prop, f)) {
      items.push({ z: s.y + slice.depthOffset, order: items.length, prop: index, x: Math.trunc(s.x + slice.left), y: placed[index].y, from: Math.trunc(slice.left + f.anchorX), width: Math.trunc(slice.width) });
    }
  });
  if (placed.length !== map.props.length) return [`${map.id}: a prop has no frame`];
  const x0 = Math.min(...placed.map(p => p.x));
  const y0 = Math.min(...placed.map(p => p.y));
  const W = Math.max(...placed.map(p => p.x + p.w)) - x0;
  const H = Math.max(...placed.map(p => p.y + p.h)) - y0;
  const top = new Int16Array(W * H).fill(-1);
  const opaqueAt = (i: number, x: number, y: number) => {
    const p = placed[i];
    const [lx, ly] = [x - p.x, y - p.y];
    return lx >= 0 && lx < p.w && ly >= 0 && ly < p.h && p.mask[ly * p.w + lx] === 1;
  };
  items.sort((a, b) => a.z - b.z || a.order - b.order);
  for (const it of items) {
    const p = placed[it.prop];
    for (let y = 0; y < p.h; y += 1) {
      for (let k = 0; k < it.width; k += 1) {
        if (p.mask[y * p.w + it.from + k]) top[(p.y + y - y0) * W + (it.x + k - x0)] = it.prop;
      }
    }
  }
  const found = new Map<string, number>();
  const starts = new Map<number, Set<number>>();
  for (const it of items) (starts.get(it.prop) ?? starts.set(it.prop, new Set()).get(it.prop)!).add(it.x);
  for (const [i, xs] of starts) {
    if (xs.size < 2) continue;
    const p = placed[i];
    for (const x of [...xs].sort((a, b) => a - b).slice(1)) {
      for (let y = p.y; y < p.y + p.h; y += 1) {
        const a = top[(y - y0) * W + (x - 1 - x0)];
        const b = top[(y - y0) * W + (x - x0)];
        if (a === b || a < 0 || b < 0 || (a !== i && b !== i)) continue;
        const o = a === i ? b : a;
        if (opaqueAt(i, x - 1, y) && opaqueAt(i, x, y) && opaqueAt(o, x - 1, y) && opaqueAt(o, x, y)) {
          const key = `${placed[i].id} and ${placed[o].id} at x ${x}`;
          found.set(key, (found.get(key) ?? 0) + 1);
        }
      }
    }
  }
  return [...found].map(([key, length]) => `${map.id}: ${key}, ${length} px`);
}

describe('wide props beside small ones', () => {
  it('leaves no hard cut in any map', () => {
    expect(manifest.maps).toHaveLength(14); // The camp and the 13 maps outside it.
    const cuts = manifest.maps.flatMap(cutsIn);
    expect(cuts).toEqual([]);
  }, 120_000);
});
