// 2.0.9: the crater in the camp, drawn as Avi approved it on 25 Dec (the hashes are of the mockup's frames), on grass nobody
// walks. It stays hidden until its moment (tests/domain/crater-gate.test.ts).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { MEADOW_COLOURS } from '../../assets/source/tools/palette.mjs';
import { meadowDirt } from '../../assets/source/generators/maps.mjs';
import { loadAssetManifest, type MapData } from '@/game/assets';
import { npcPostTiles } from '@/game/npcs';
import { gridFromMap } from '@/game/paths';

const manifest = loadAssetManifest();
const camp: MapData = manifest.maps.find(m => m.id === 'camp')!;
const read = (path: string) => readFileSync(join(__dirname, '../../public/assets', path));
const key = (x: number, y: number) => `${x},${y}`;
const NAMES = [0, 1, 2, 3].map(i => `crater-closed/${i}`);
/** The approved frames' RGBA (159 x 86, the footprint's north vertex at 81, 1). */
const APPROVED = [
  '15e3920885bd8ef5d11d3ad8a52ff96c59bc8daf9d3bea54904117114ed5e959',
  'e0d35ff04586b275b8116cb1400ef3bfe699366b917d97ed250efb159b3a1d93',
  '242956f28ab8679bf623c6d9823f3ade91ef6242426beb81b3d534ce9643f586',
  '999bd5db9601d278a7b555aeb7aab269ded6a74de23aa20011f42f8331f0e44e',
];
/** The crimson ramp of the crack light, step 0 to 3. */
const GLOW = ['#5f2e31', '#7b3038', '#9b3239', '#b33039'];

type Entry = { frame: { x: number; y: number; w: number; h: number }; anchorPx: { x: number; y: number } };
/** The shipped frames, cut from the camp's props atlas. */
function shipped() {
  const atlas = manifest.atlases['camp-props'];
  const png = decodePng(read(atlas.image));
  const sheet = new PixelCanvas(png.width, png.height);
  sheet.data.set(png.rgba);
  const { frames } = JSON.parse(read(atlas.data).toString()) as { frames: Record<string, Entry> };
  return NAMES.map(name => {
    const { frame: { x, y, w, h }, anchorPx } = frames[name];
    return { w, h, anchor: [anchorPx.x, anchorPx.y], data: sheet.crop(x, y, w, h).data };
  });
}

describe('the crater in the camp', () => {
  it('four calm frames in the camp palette', () => {
    const frames = shipped();
    const palette = new Set<string>(MEADOW_COLOURS);
    const colours = frames.map(f => Array.from({ length: f.w * f.h }, (_, i) => {
      const [r, g, b, a] = f.data.slice(i * 4, i * 4 + 4);
      return a === 0 ? null : { hex: `#${[r, g, b].map(v => v.toString(16).padStart(2, '0')).join('')}`, a, pale: Math.min(r, g, b) >= 200 };
    }));
    for (const [i, f] of frames.entries()) {
      expect({ size: [f.w, f.h], anchor: f.anchor, hash: createHash('sha256').update(f.data).digest('hex') }, NAMES[i])
        .toEqual({ size: [159, 86], anchor: [81, 1], hash: APPROVED[i] });
      const bad = colours[i].filter(c => c && (c.a !== 255 || c.pale || !palette.has(c.hex)));
      expect(bad, `${NAMES[i]}: opaque palette colours, none white`).toEqual([]);
    }
    // The crack light moves at most one step along its ramp from a frame to the next, the last back to the first too.
    for (let i = 0; i < 4; i += 1) {
      const jumps = colours[i].filter((c, p) => {
        const from = GLOW.indexOf(c?.hex ?? ''), to = GLOW.indexOf(colours[(i + 1) % 4][p]?.hex ?? '');
        return from >= 0 && to >= 0 && Math.abs(from - to) > 1;
      });
      expect(jumps, `glow after ${NAMES[i]}`).toEqual([]);
    }
    const animation = manifest.animations['prop-camp-props-crater-closed'];
    expect(animation).toMatchObject({ atlas: 'camp-props', frames: NAMES, loop: true });
    expect(animation.durationsMs).toHaveLength(4);
    expect(Math.min(...animation.durationsMs)).toBeGreaterThanOrEqual(180);
  });

  it('the crater sits on ground nobody walks', () => {
    const prop = camp.props.find(p => p.frame === 'crater-closed/0')!;
    expect(prop).toMatchObject({ x: 34, y: 37, w: 3, d: 3, layer: 'object', walkable: false, occludes: false, animation: 'crater-closed', interact: 'crater' });
    const tiles = Array.from({ length: 9 }, (_, i) => ({ x: 34 + (i % 3), y: 37 + Math.floor(i / 3) }));
    const own = new Set(tiles.map(t => key(t.x, t.y)));
    const grid = gridFromMap(camp);
    const dirt = meadowDirt();
    for (const t of tiles) {
      expect(grid.walkable(t.x, t.y), `${key(t.x, t.y)} closed`).toBe(false);
      expect(dirt((t.x - t.y) * 32, (t.x + t.y + 1) * 16), `${key(t.x, t.y)} is grass`).toBe(false);
    }
    // No path graph edge, crowd post, station, NPC post or the spawn is on it.
    const node = new Map(camp.paths.nodes.map(n => [n.id, n]));
    const onPaths = camp.paths.edges.flatMap(([a, b]) => {
      const p = node.get(a)!, q = node.get(b)!;
      const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * 4));
      return Array.from({ length: steps + 1 }, (_, i) =>
        key(Math.floor(p.x + 0.5 + ((q.x - p.x) * i) / steps), Math.floor(p.y + 0.5 + ((q.y - p.y) * i) / steps)));
    });
    const spots = [
      ...manifest.campLife.crowdPosts.map(s => key(s.x, s.y)),
      ...camp.zones.flatMap(z => z.stations).map(s => key(s.x, s.y)),
      ...npcPostTiles(),
      key(camp.spawn.x, camp.spawn.y),
    ];
    expect([...onPaths, ...spots].filter(k => own.has(k))).toEqual([]);
  });

  it('his and her sheets keep their names', () => {
    expect(manifest.atlases.gladiators.image).toBe('actors/gladiators.4bab502d6b.png');
    expect(manifest.atlases.her.image).toBe('actors/her.2fed360571.png');
  });
});
