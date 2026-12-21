import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type MapData } from '@/game/assets';
import { decalStamps } from '@/game/ground-decals';
import { drawGroundDecals } from '../../assets/source/tools/ground-decals.mjs';
import { worldToScreen } from '@/game/iso';

// Meadow 2.0.4 Task 7: the camp bakes its ground decals with the offline renderer's placement maths (each anchored on the north vertex
// of its tile), after the tiles, in list order.
const manifest = loadAssetManifest();
const camp: MapData = manifest.maps.find(m => m.id === 'camp')!;
const frames = manifest.atlases[camp.propsAtlas].frames;

describe('ground decal stamps', () => {
  it('lists every decal of the camp in order, each frame in the props atlas', () => {
    const stamps = decalStamps(camp, frames);
    expect(stamps).toHaveLength(camp.groundDecals!.length);
    expect(stamps.map(s => s.frame)).toEqual(camp.groundDecals!.map(d => d.frame));
    expect(stamps[0].frame).toBe('arena-forecourt');
  });

  it('puts each decal where the offline renderer does: its anchor on its tile\'s north vertex', () => {
    const drawn: { frame: string; x: number; y: number }[] = [];
    drawGroundDecals(camp, (_atlas: string, frame: string, x: number, y: number) => drawn.push({ frame, x, y }));
    const stamps = decalStamps(camp, frames);
    expect(drawn).toHaveLength(stamps.length);
    stamps.forEach((s, i) => {
      const f = frames[s.frame];
      expect({ x: s.left + f.anchorX, y: s.top + f.anchorY }, `${s.frame} #${i}`).toEqual({ x: drawn[i].x, y: drawn[i].y });
      expect([s.w, s.h]).toEqual([f.w, f.h]);
    });
    expect(worldToScreen(camp.groundDecals![0].x, camp.groundDecals![0].y)).toEqual({ x: drawn[0].x, y: drawn[0].y });
  });

  it('refuses a decal whose frame the atlas lacks, and a map with none draws none', () => {
    expect(() => decalStamps({ ...camp, groundDecals: [{ frame: 'nope', x: 1, y: 1 }] }, frames)).toThrow(/nope/);
    expect(decalStamps({ ...camp, groundDecals: undefined }, frames)).toEqual([]);
  });
});
