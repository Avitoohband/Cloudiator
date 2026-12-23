import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { decodePng } from '../../assets/source/tools/png.mjs';

const root = join(__dirname, '..', '..');
const { atlases } = loadAssetManifest();
// Read only the embedded JSON. The preview script never runs.
const html = readFileSync(join(root, 'docs/superpowers/specs/references/2026-12-15-skins-and-dyes.html'), 'utf8');
export const preview: {
  dyes: { name: string; swatch: string }[];
  weapons: Record<string, {
    skins: { name: string; theme: string; art: string }[];
    bases: { level: number; dyes: { art: string }[] }[];
  }>;
  pets: { name: string; planned: boolean; variants: { name: string; hex: string; art: string }[] }[];
  sets: { level: number; name: string; scene: string; looks: string[][] }[];
  room: string; camp: string;
} = JSON.parse(html.match(/const \{dyes,sets,weapons,pets,room,camp,desktop,mobile\}=(\{.*?\});/)![1]);
export const decode = (url: string) => decodePng(Buffer.from(url.split(',')[1], 'base64'));

export function sheet(key: string) {
  const atlas = atlases[key];
  const { width, rgba } = decodePng(readFileSync(join(root, 'public/assets', atlas.image)));
  function pixels(name: string) {
    const { x, y, w, h } = atlas.frames[name];
    const bytes = Buffer.alloc(w * h * 4);
    for (let row = 0; row < h; row++) {
      const start = ((y + row) * width + x) * 4;
      bytes.set(rgba.subarray(start, start + w * 4), row * w * 4);
    }
    return bytes;
  }
  function capture(prefix: string, count: number, keep: (name: string) => boolean = () => true) {
    const names = Object.keys(atlas.frames).filter(name => name.startsWith(prefix) && keep(name)).sort();
    expect(names, prefix).toHaveLength(count);
    const hash = createHash('sha256');
    for (const name of names) hash.update(name).update(pixels(name));
    return hash.digest('hex');
  }
  return { ...atlas, pixels, capture };
}
