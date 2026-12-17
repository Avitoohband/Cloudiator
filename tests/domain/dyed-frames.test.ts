// 2.0.4 dyes in the DOM portraits (Task 8): each dyed frame is the atlas crop repainted by applyDye, made once and kept, the most
// recent 512 of them. The test page has no canvas, so a stub canvas copies real pixels from the shipped atlas page.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import gladiatorsAtlas from '../../public/assets/actors/gladiators.json';
import { loadAssetManifest } from '@/game/assets';
import { applyDye, type DyeDetails } from '@/game/dye-swap';
import { decodePng } from '../../assets/source/tools/png.mjs';

const manifest = loadAssetManifest();
const tables = manifest.actors.gladiator.dyes;
const ROOT = join(__dirname, '..', '..', 'public', 'assets');
const details = JSON.parse(readFileSync(join(ROOT, tables.details), 'utf8')) as DyeDetails;
const page = decodePng(readFileSync(join(ROOT, manifest.atlases.gladiators.image)));
const atlasFrames = (gladiatorsAtlas as unknown as { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }> }).frames;
type Pixels = { width: number; rgba: Uint8Array | Uint8ClampedArray };

let canvases = 0, images = 0;
beforeEach(() => {
  canvases = 0; images = 0;
  vi.stubGlobal('Image', class {
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    width = page.width; rgba = page.rgba;
    set src(_url: string) { images += 1; queueMicrotask(() => this.onload?.()); }
  });
  vi.stubGlobal('document', {
    createElement: () => {
      canvases += 1;
      const canvas = { width: 0, height: 0, pixels: null as Uint8ClampedArray | null,
        getContext: () => ({
          drawImage(source: Pixels, sx: number, sy: number, sw: number, sh: number) {
            canvas.pixels = new Uint8ClampedArray(sw * sh * 4);
            for (let y = 0; y < sh; y += 1) canvas.pixels.set(source.rgba.subarray(((sy + y) * source.width + sx) * 4, ((sy + y) * source.width + sx + sw) * 4), y * sw * 4);
          },
          getImageData: () => ({ data: new Uint8ClampedArray(canvas.pixels!), width: canvas.width, height: canvas.height }),
          putImageData(data: { data: Uint8ClampedArray }) { canvas.pixels = new Uint8ClampedArray(data.data); },
        }),
        toDataURL: () => `data:image/png;base64,${Buffer.from(canvas.pixels!).toString('base64')}`,
      };
      return canvas;
    },
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

const fresh = () => import('@/features/character/dyed-frames');
const expected = (name: string, color: 'gold' | 'black') => {
  const rect = atlasFrames[name].frame;
  const px = new Uint8ClampedArray(rect.w * rect.h * 4);
  for (let y = 0; y < rect.h; y += 1) px.set(page.rgba.subarray(((rect.y + y) * page.width + rect.x) * 4, ((rect.y + y) * page.width + rect.x + rect.w) * 4), y * rect.w * 4);
  applyDye(px, name, color, tables, details);
  return `data:image/png;base64,${Buffer.from(px).toString('base64')}`;
};

describe('dyed frames for the DOM portraits', () => {
  it('repaints a frame crop as the review sheet does, makes it once and keeps it', async () => {
    const { dyedFrameNow, dyedFrameUrl } = await fresh();
    const name = 'armor-heavy/idle/se/1', rect = atlasFrames[name].frame;
    expect(dyedFrameNow('/a.png', name, 'gold')).toBeNull();
    const first = dyedFrameUrl('/a.png', rect, name, 'gold', tables, details);
    expect(dyedFrameUrl('/a.png', rect, name, 'gold', tables, details)).toBe(first);
    expect(await first).toBe(expected(name, 'gold'));
    expect(dyedFrameNow('/a.png', name, 'gold')).toBe(expected(name, 'gold'));
    expect(await dyedFrameUrl('/a.png', rect, name, 'black', tables, details)).toBe(expected(name, 'black'));
    // One image load for the atlas, one canvas a frame and color.
    expect([images, canvases]).toEqual([1, 2]);
  });

  it('keeps the most recent 512 frames, a use counting as recent', async () => {
    const { DYED_FRAME_LIMIT, dyedFrameNow, dyedFrameUrl } = await fresh();
    expect(DYED_FRAME_LIMIT).toBe(512);
    const names = Object.keys(atlasFrames).filter(name => /^(armor-heavy|armor-light|head-helmet|accent|offhand-shield|weapon-sword|weapon-axe|weapon-spear)\//.test(name));
    const make = (name: string, color: 'gold' | 'black') => dyedFrameUrl('/a.png', atlasFrames[name].frame, name, color, tables, details);
    const keys: [string, 'gold' | 'black'][] = [...names.map(name => [name, 'gold'] as [string, 'gold']), ...names.map(name => [name, 'black'] as [string, 'black'])]
      .slice(0, DYED_FRAME_LIMIT + 1);
    expect(keys).toHaveLength(DYED_FRAME_LIMIT + 1);
    await Promise.all(keys.slice(0, DYED_FRAME_LIMIT).map(([name, color]) => make(name, color)));
    // The first frame is used again, so the second is the oldest when one more comes.
    await make(...keys[0]);
    await make(...keys[DYED_FRAME_LIMIT]);
    expect(dyedFrameNow('/a.png', ...keys[0])).not.toBeNull();
    expect(dyedFrameNow('/a.png', ...keys[1])).toBeNull();
    expect(dyedFrameNow('/a.png', ...keys[DYED_FRAME_LIMIT])).not.toBeNull();
    const made = canvases;
    await make(...keys[1]);
    expect(canvases).toBe(made + 1);
  });
});
