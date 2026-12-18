// 2.0.4 dyes (Task 8): one generated canvas texture per dyed layer and color in a Phaser game, shared by every sprite that draws
// it and removed when the last one lets go (the phone memory check counts them). Phaser needs a browser, so a stub texture
// manager stands in: its 2D context really copies pixels from the shipped atlas page, so the generated frames can be compared.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type * as PhaserNS from 'phaser';
import gladiatorsAtlas from '../../public/assets/actors/gladiators.json';
import { loadAssetManifest } from '@/game/assets';
import { applyDye, type DyeDetails } from '@/game/dye-swap';
import { DYE_IDS } from '@domain/dyes';
import { acquireDyedTexture, drawnLayer, DYED_TEXTURE_CAP, dyedTextureCount, layerTexture, releaseDyedTexture, releaseTextures } from '@/game/dye-textures';
import { decodePng } from '../../assets/source/tools/png.mjs';

const manifest = loadAssetManifest();
const tables = manifest.actors.gladiator.dyes;
const ROOT = join(__dirname, '..', '..', 'public', 'assets');
const details = JSON.parse(readFileSync(join(ROOT, tables.details), 'utf8')) as DyeDetails;
const page = decodePng(readFileSync(join(ROOT, manifest.atlases.gladiators.image)));
type Image = { width: number; height: number; rgba: Uint8Array | Uint8ClampedArray };
const phaserFrames = (gladiatorsAtlas as unknown as { frames: Record<string, { frame: { x: number; y: number; w: number; h: number }; pivot: { x: number; y: number } }> }).frames;

/** A 2D context over an RGBA buffer: drawImage copies pixels 1:1 (no scaling), as the dye textures use it. */
class FakeContext {
  constructor(readonly image: Image) {}
  drawImage(source: Image, sx: number, sy: number, sw: number, sh: number, dx: number, dy: number) {
    for (let y = 0; y < sh; y += 1) for (let x = 0; x < sw; x += 1) {
      const from = ((sy + y) * source.width + sx + x) * 4, to = ((dy + y) * this.image.width + dx + x) * 4;
      this.image.rgba.set(source.rgba.subarray(from, from + 4), to);
    }
  }
  getImageData(x: number, y: number, w: number, h: number) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let row = 0; row < h; row += 1) data.set(this.image.rgba.subarray(((y + row) * this.image.width + x) * 4, ((y + row) * this.image.width + x + w) * 4), row * w * 4);
    return { data, width: w, height: h };
  }
  putImageData(pixels: { data: Uint8ClampedArray; width: number; height: number }, x: number, y: number) {
    for (let row = 0; row < pixels.height; row += 1) this.image.rgba.set(pixels.data.subarray(row * pixels.width * 4, (row + 1) * pixels.width * 4), ((y + row) * this.image.width + x) * 4);
  }
}
type FakeFrame = { name: string; cutX: number; cutY: number; cutWidth: number; cutHeight: number; customPivot: boolean; pivotX: number; pivotY: number; source: { image: Image } };

/** A texture manager holding the real gladiators atlas (frames and pivots from its JSON) and the canvases the dye code makes. */
function stubScene() {
  const image: Image = { width: page.width, height: page.height, rgba: page.rgba };
  const atlasFrames = new Map(Object.entries(phaserFrames).map(([name, f]) => [name, {
    name, cutX: f.frame.x, cutY: f.frame.y, cutWidth: f.frame.w, cutHeight: f.frame.h, customPivot: true, pivotX: f.pivot.x, pivotY: f.pivot.y, source: { image },
  } satisfies FakeFrame]));
  const list = new Map<string, unknown>([['gladiators', { key: 'gladiators', get: (name: string) => atlasFrames.get(name), getFrameNames: () => [...atlasFrames.keys()] }]]);
  const created: string[] = [], removed: string[] = [], refreshed: string[] = [];
  const canvases = new Map<string, { image: Image; frames: Map<string, FakeFrame> }>();
  const textures = {
    exists: (key: string) => list.has(key),
    get: (key: string) => list.get(key),
    remove: (key: string) => { removed.push(key); list.delete(key); },
    createCanvas: (key: string, width: number, height: number) => {
      created.push(`${key} ${width}x${height}`);
      const canvas: Image = { width, height, rgba: new Uint8ClampedArray(width * height * 4) };
      const frames = new Map<string, FakeFrame>();
      const context = new FakeContext(canvas);
      const texture = {
        key, getContext: () => context, refresh: () => { refreshed.push(key); },
        // Phaser's CanvasTexture keeps a CPU copy of its pixels from creation (imageData, data, pixels, buffer).
        imageData: { data: canvas.rgba }, data: canvas.rgba, pixels: new Uint32Array(canvas.rgba.buffer), buffer: canvas.rgba.buffer,
        add: (name: string, _source: number, x: number, y: number, w: number, h: number) => {
          if (frames.has(name)) return null;
          const frame: FakeFrame = { name, cutX: x, cutY: y, cutWidth: w, cutHeight: h, customPivot: false, pivotX: 0, pivotY: 0, source: { image: canvas } };
          frames.set(name, frame);
          return frame;
        },
      };
      canvases.set(key, { image: canvas, frames });
      list.set(key, texture);
      return texture;
    },
  };
  const scene = { textures } as unknown as PhaserNS.Scene;
  return { scene, game: { textures } as unknown as PhaserNS.Game, created, removed, refreshed, canvases };
}
const cut = (image: Image, x: number, y: number) => new FakeContext(image).getImageData(x, y, 64, 64).data;

describe('generated dye textures', () => {
  it('acquireDyedTexture builds one texture per layer and color, shares it, and removes it at zero', () => {
    const { scene, game, created, removed, refreshed, canvases } = stubScene();
    expect(dyedTextureCount(game)).toBe(0);
    const gold = acquireDyedTexture(scene, 'gladiators', 'armor-heavy', 'gold', tables, details)!;
    expect(gold).toBe('dye:armor-heavy:gold');
    // 71 untrimmed frames, nine to a row: 576 x 512, drawn and uploaded once.
    expect(created).toEqual(['dye:armor-heavy:gold 576x512']);
    expect(refreshed).toEqual(['dye:armor-heavy:gold']);
    const { image, frames } = canvases.get(gold)!;
    const names = Object.keys(phaserFrames).filter(name => name.startsWith('armor-heavy/'));
    expect([...frames.keys()]).toEqual(names);
    // Cell i at ((i % 9) * 64, floor(i / 9) * 64), holding the source frame repainted by applyDye.
    names.forEach((name, i) => {
      const frame = frames.get(name)!;
      expect([frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight], name).toEqual([(i % 9) * 64, Math.floor(i / 9) * 64, 64, 64]);
      const src = phaserFrames[name].frame;
      const expected = cut({ width: page.width, height: page.height, rgba: page.rgba }, src.x, src.y);
      applyDye(expected, name, 'gold', tables, details);
      expect(Buffer.from(cut(image, frame.cutX, frame.cutY)).equals(Buffer.from(expected)), name).toBe(true);
    });
    // A second sprite shares it; another color is its own texture; the head helmet is not mistaken for its crest.
    expect(acquireDyedTexture(scene, 'gladiators', 'armor-heavy', 'gold', tables, details)).toBe(gold);
    expect(created).toHaveLength(1);
    expect(dyedTextureCount(game)).toBe(1);
    expect(acquireDyedTexture(scene, 'gladiators', 'armor-heavy', 'black', tables, details)).toBe('dye:armor-heavy:black');
    expect(acquireDyedTexture(scene, 'gladiators', 'head-helmet', 'gold', tables, details)).toBe('dye:head-helmet:gold');
    expect([...canvases.get('dye:head-helmet:gold')!.frames.keys()].every(name => name.startsWith('head-helmet/'))).toBe(true);
    expect(dyedTextureCount(game)).toBe(3);
    // Released by each holder; removed only when the last one lets go.
    releaseDyedTexture(scene, gold);
    expect(removed).toEqual([]);
    expect(dyedTextureCount(game)).toBe(3);
    releaseDyedTexture(scene, gold);
    expect(removed).toEqual([gold]);
    expect(dyedTextureCount(game)).toBe(2);
    // Releasing again, or releasing an atlas key, changes nothing.
    releaseDyedTexture(scene, gold);
    releaseDyedTexture(scene, 'gladiators');
    expect(removed).toEqual([gold]);
    releaseTextures(scene, ['dye:armor-heavy:black', 'gladiators', 'dye:head-helmet:gold']);
    expect(removed).toEqual([gold, 'dye:armor-heavy:black', 'dye:head-helmet:gold']);
    expect(dyedTextureCount(game)).toBe(0);
    // Built again after it was removed.
    acquireDyedTexture(scene, 'gladiators', 'armor-heavy', 'gold', tables, details);
    expect(created.filter(line => line.startsWith(gold))).toHaveLength(2);
    expect(dyedTextureCount(game)).toBe(1);
  });

  it('a dyed frame keeps the source pivot', () => {
    const { scene, canvases } = stubScene();
    const key = acquireDyedTexture(scene, 'gladiators', 'accent', 'crimson', tables, details)!;
    const frames = canvases.get(key)!.frames;
    expect(frames.size).toBe(71);
    for (const [name, frame] of frames) {
      expect(frame.customPivot, name).toBe(true);
      expect([frame.pivotX, frame.pivotY], name).toEqual([phaserFrames[name].pivot.x, phaserFrames[name].pivot.y]);
    }
    // Sleep frames carry their own anchor (the bed's head tile), unlike the idle frames.
    expect(frames.get('accent/sleep/se/0')!.pivotY).not.toBe(frames.get('accent/idle/se/0')!.pivotY);
  });

  it('a scene draws a dyed layer from its dyed texture, by its atlas layer, and every other layer from its atlas', () => {
    const { scene, game } = stubScene();
    const dyes = { 'offhand-shield': 'jade' as const, 'weapon-sword': 'violet' as const };
    expect(layerTexture(scene, manifest, 'front:offhand-shield', dyes, details)).toBe('dye:offhand-shield:jade');
    expect(layerTexture(scene, manifest, 'weapon-sword', dyes, details)).toBe('dye:weapon-sword:violet');
    expect(layerTexture(scene, manifest, 'body', dyes, details)).toBe('gladiators');
    // Before the details are known, a dyed layer draws from its atlas (and makes no texture).
    expect(layerTexture(scene, manifest, 'armor-heavy', { 'armor-heavy': 'gold' }, null)).toBe('gladiators');
    expect(dyedTextureCount(game)).toBe(2);
  });
});

// Final review F2 (phone memory): at most 24 distinct dyed textures a game. 33 distinct pairs to choose from: the 25th is accent in
// the third color.
const PAIRS = (['armor-heavy', 'head-helmet', 'accent'] as const).flatMap(layer => DYE_IDS.map(color => [layer, color] as const));
const fill = (scene: PhaserNS.Scene) => PAIRS.slice(0, 24).map(([layer, color]) => acquireDyedTexture(scene, 'gladiators', layer, color, tables, details));

describe('the dyed texture cap', () => {
  it('the 25th distinct pair draws undyed, with its usual tint; a pair already held is still shared', () => {
    const { scene, game, created } = stubScene();
    expect(DYED_TEXTURE_CAP).toBe(24);
    expect(fill(scene)).toEqual(PAIRS.slice(0, 24).map(([layer, color]) => `dye:${layer}:${color}`));
    expect(dyedTextureCount(game)).toBe(24);
    const [layer, color] = PAIRS[24];
    expect(layer).toBe('accent');
    expect(acquireDyedTexture(scene, 'gladiators', layer, color, tables, details)).toBeNull();
    expect(layerTexture(scene, manifest, layer, { [layer]: color }, details)).toBe('gladiators');
    // Drawn as it would be undyed: from the atlas with the accent's cloth tint; a held accent color draws dyed, untinted.
    expect(drawnLayer(scene, manifest, layer, { [layer]: color }, details)).toEqual({ texture: 'gladiators', tint: 'cloth' });
    expect(drawnLayer(scene, manifest, 'accent', { accent: PAIRS[22][1] }, details)).toEqual({ texture: `dye:accent:${PAIRS[22][1]}`, tint: null });
    expect(drawnLayer(scene, manifest, 'body', {}, details)).toEqual({ texture: 'gladiators', tint: 'skin' });
    expect(acquireDyedTexture(scene, 'gladiators', 'armor-heavy', DYE_IDS[0], tables, details)).toBe(`dye:armor-heavy:${DYE_IDS[0]}`);
    expect(created).toHaveLength(24);
    expect(dyedTextureCount(game)).toBe(24);
  });

  it('a texture released by its last holder frees its slot for a new pair', () => {
    const { scene, game, removed } = stubScene();
    const keys = fill(scene) as string[];
    const [layer, color] = PAIRS[24], [layer26, color26] = PAIRS[25];
    // A second holder keeps the first texture: releasing one of two counts frees nothing.
    acquireDyedTexture(scene, 'gladiators', 'armor-heavy', DYE_IDS[0], tables, details);
    releaseDyedTexture(scene, keys[0]);
    expect(acquireDyedTexture(scene, 'gladiators', layer, color, tables, details)).toBeNull();
    releaseDyedTexture(scene, keys[0]);
    expect(removed).toEqual([keys[0]]);
    expect(dyedTextureCount(game)).toBe(23);
    expect(acquireDyedTexture(scene, 'gladiators', layer, color, tables, details)).toBe(`dye:${layer}:${color}`);
    expect(dyedTextureCount(game)).toBe(24);
    expect(acquireDyedTexture(scene, 'gladiators', layer26, color26, tables, details)).toBeNull();
    // The freed pair itself is now the one past the cap.
    expect(acquireDyedTexture(scene, 'gladiators', 'armor-heavy', DYE_IDS[0], tables, details)).toBeNull();
  });

  it('drops the canvas texture\'s CPU copy of its pixels after the GPU upload', () => {
    const { scene, canvases, refreshed } = stubScene();
    const key = acquireDyedTexture(scene, 'gladiators', 'armor-heavy', 'gold', tables, details)!;
    expect(refreshed).toEqual([key]);
    const texture = scene.textures.get(key) as unknown as Record<string, unknown>;
    for (const field of ['imageData', 'data', 'pixels', 'buffer']) expect(texture[field], field).toBeNull();
    // The canvas itself keeps the dyed frames (a context loss re-uploads from it).
    expect(canvases.get(key)!.frames.size).toBe(71);
  });
});
