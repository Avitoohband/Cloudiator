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
