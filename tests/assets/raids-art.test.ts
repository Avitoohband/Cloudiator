import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { isHomeTrophyId } from '@domain/homes';
import { loadAssetManifest, type DragonPose } from '@/game/assets';

const assets = loadAssetManifest();

describe('generated raid character art', () => {
  it('bundles distinct Veyr cues with the same transparent bounds and foot anchor', () => {
    const art = assets.raidArt;
    const atlas = assets.atlases[art.atlas];
    const image = decodePng(readFileSync(join(__dirname, '..', '..', 'public', 'assets', atlas.image)));
    const pixels = (name: string) => {
      const f = atlas.frames[name];
      expect(f, name).toBeDefined();
      return Buffer.concat(Array.from({ length: f.h }, (_, row) => {
        const from = ((f.y + row) * image.width + f.x) * 4;
        return image.rgba.subarray(from, from + f.w * 4);
      }));
    };
    const cues: DragonPose[] = ['idle', 'inhale', 'breath', 'wing', 'open', 'defeat', 'rear'];
    const shapes = cues.map(key => {
      const frame = atlas.frames[art.dragon[key]];
      expect([frame.w, frame.h, frame.anchorX, frame.anchorY]).toEqual([160, 88, 104, 81]);
      const bytes = pixels(art.dragon[key]);
      expect(bytes[3]).toBe(0);
      expect(bytes[(frame.w * frame.h - 1) * 4 + 3]).toBe(0);
      expect(bytes.filter((value, index) => index % 4 === 3 && value === 255).length).toBeGreaterThan(900);
      return bytes.toString('base64');
    });
    expect(new Set(shapes).size).toBe(cues.length);
    expect(atlas.frames[art.tavin]).toMatchObject({ w: 64, h: 64, anchorX: 32, anchorY: 62 });
    expect(pixels(art.tavin).filter((value, index) => index % 4 === 3 && value === 255).length).toBeGreaterThan(500);
  });

  it('makes Tavin’s signal lantern placeable through the existing Home trophy atlas', () => {
    const id = 'aerie-rescuer';
    expect(isHomeTrophyId(id)).toBe(true);
    const frame = assets.atlases[assets.homes.atlas].frames[assets.homes.trophies[id]];
    expect(frame).toMatchObject({ w: 24, h: 24, anchorX: 12, anchorY: 23 });
  });
});
