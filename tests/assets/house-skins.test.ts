import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { loadAssetManifest } from '@/game/assets';
import manifest from '../../public/assets/manifest.json';

const root = join(__dirname, '../..');
const { homes, atlases, actors } = loadAssetManifest();
const { skins } = manifest.homes;
const ids = ['classic', 'firebird', 'frostglass', 'wildthorn'] as const;
const tiers = [1, 2, 3];
const views = ['outside', 'inside'] as const;
type Part = { frame: string; x: number; y: number };
type Tier = Record<typeof views[number], Record<string, Part>>;
const hash = (pixels: Uint8Array) => createHash('sha256').update(pixels).digest('hex');

// Only read the approved file's embedded JSON. No script or browser runs.
const html = readFileSync(join(root, 'docs/superpowers/specs/references/2026-12-15-house-skins.html'), 'utf8');
const preview: {
  outside: Record<string, string>[][];
  inside: Record<string, string[]>[];
  spots: unknown[];
  sleep: { at: { x: number; y: number } };
  visitor: { at: { x: number; y: number } };
} = JSON.parse(html.match(/const \{outside,inside,thumbs,spots,stands,awards,sleep,visitor,logo,desktop,mobile\}=(\{.*?\});/)![1]);

function readAtlas(key: string) {
  const atlas = atlases[key];
  const png = decodePng(readFileSync(join(root, 'public/assets', atlas.image)));
  const page = new PixelCanvas(png.width, png.height);
  page.data.set(png.rgba);
  return (name: string) => {
    const f = atlas.frames[name];
    expect(f, name).toBeDefined();
    return page.crop(f.x, f.y, f.w, f.h);
  };
}
const home = readAtlas(homes.atlas);

it('reconstructs all 96 Decorate layers pixel for pixel, including Classic and both faces of every door', () => {
  expect(skins.outside).toEqual({ width: 224, height: 160, order: ['style', 'door', 'roof'] });
  expect(skins.inside).toEqual({ width: homes.width, height: homes.height, order: ['style', 'door', 'rug', 'banner', 'furniture'] });
  expect(Object.keys(skins.styles)).toEqual(ids);
  for (const [index, id] of ids.entries()) {
    const style = skins.styles[id];
    expect(style.tiers[0]).toBeNull();
    for (const level of tiers) for (const view of views) {
      const tier: Tier = style.tiers[level]!;
      const { width, height, order } = skins[view];
      const full = new PixelCanvas(width, height);
      for (const part of order) {
        const { frame, x, y } = tier[view][part];
        expect(frame).toBe(`${view}/${id}/${level}/${part}`);
        const tile = home(frame);
        expect(atlases[homes.atlas].frames[frame]).toMatchObject({ anchorX: 0, anchorY: 0 });
        expect(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0
          && x + tile.width <= width && y + tile.height <= height, frame).toBe(true);
        const url = view === 'outside'
          ? preview.outside[level][index][part === 'style' ? 'base' : part]
          : preview.inside[level][part][index];
        const reference = decodePng(Buffer.from(url.split(',')[1], 'base64'));
        const restored = new PixelCanvas(width, height).blit(tile, x, y);
        expect(hash(restored.data), frame).toBe(hash(reference.rgba));
        full.blit(tile, x, y);
      }
      if (id === 'classic' && view === 'inside') {
        expect(hash(full.data)).toBe(hash(home(homes.tiers[level].backdrop).data));
      }
    }
  }
});

it('keeps the plot, trophy placements and room points independent of the selected style', () => {
  expect(hash(home('room/0').data)).toBe('a9a29ec3c22f930680216d5429f09b52cf11cbab326c51e0898387a02ce516eb');
  for (const t of tiers) expect(homes.tiers[t].spots).toEqual(preview.spots[t]);
  expect(homes.sleep).toEqual(preview.sleep.at);
  expect(homes.visitor).toEqual(preview.visitor.at);
  expect(skins.sleepOffset).toEqual({ x: -2, y: 10 });
  expect(skins.visitorOffset).toEqual({ x: -10, y: 0 });
});

it('fits both bodies and every mirrored sleep frame on all twelve cots without an owner baked into the bed', () => {
  const actor = actors.gladiator;
  const pose = readAtlas(actor.atlas);
  const x = homes.sleep.x + skins.sleepOffset.x;
  const y = homes.sleep.y + skins.sleepOffset.y;
  const sequence = manifest.animations['gladiator/sleep/se'].frames;
  expect(sequence).toHaveLength(2);
  for (const id of ids) for (const tier of tiers) {
    const furniture = skins.styles[id].tiers[tier]!.inside.furniture;
    const bed = home(furniture.frame).opaqueMask();
    for (const body of ['body', 'body-female']) for (const frame of sequence) {
      const name = frame.replace(/^body\//, body + '/');
      const { anchorX, anchorY } = atlases[actor.atlas].frames[name];
      const image = pose(name);
      const sleeper = new PixelCanvas(bed.width, bed.height);
      sleeper.blit(image, x - furniture.x - (image.width - anchorX), y - furniture.y - anchorY, { flipX: true });
      const mask = sleeper.opaqueMask();
      expect(mask.bits.reduce((n: number, bit: number) => n + bit, 0)).toBeGreaterThan(400);
      expect(mask.subtract(bed).isEmpty(), furniture.frame + ' / ' + name).toBe(true);
    }
  }
});

it('ships exactly three whole-style shop icons, each centered on a 16 px cell', () => {
  const hashes = {
    firebird: '7b1fb0bb57243ec703176f8888f8130459510da76ccc988d53d529cccd8cd1da',
    frostglass: '8f57f3d6d7db827207ae4bcdcc374878adcfa66b11dc2973c503bd40eab5ad3b',
    wildthorn: 'da3bcc9bd73f7358f1fea2ae5a8208afc4bc40b925638b90dd588a7e9a13cdad',
  };
  expect(skins.styles.classic.icon).toBeNull();
  const { frames } = atlases[homes.atlas];
  expect(Object.keys(frames).filter(k => k.startsWith('icon/'))).toHaveLength(3);
  for (const id of ['firebird', 'frostglass', 'wildthorn'] as const) {
    const icon = skins.styles[id].icon;
    expect(icon).toBe('icon/' + id);
    expect(frames[icon]).toMatchObject({ w: 16, h: 16, anchorX: 8, anchorY: 8 });
    expect(hash(home(icon).data)).toBe(hashes[id]);
  }
});
