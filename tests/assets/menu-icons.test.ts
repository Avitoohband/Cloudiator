import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { renderMenuIcons } from '../../assets/source/generators/menu-icons.mjs';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';
import manifest from '../../public/assets/manifest.json';
import { loadAssetManifest } from '@/game/assets';
import { menusFor } from '@/features/shell/menus';

const root = join(__dirname, '../..');
const { menus } = manifest;
const atlas = loadAssetManifest().atlases[menus.atlas];
const png = decodePng(readFileSync(join(root, 'public/assets', atlas.image)));
const page = new PixelCanvas(png.width, png.height);
page.data.set(png.rgba);
const hash = (pixels: Uint8Array) => createHash('sha256').update(pixels).digest('hex');

it('covers every rail destination, including Shop after Inventory, Home and the public sale shortcut', () => {
  const player = menusFor('player', { homes: true }).flatMap(({ id }) => id === 'inventory' ? [id, 'shop'] : [id]);
  expect(menus.atlas).toBe('icons');
  expect(Object.keys(menus.icons)).toEqual(player);
  for (const { id } of menusFor('visitor', { seasonalShop: true })) expect(menus.icons[id]).toBe(`menu-${id}`);
});

it('reproduces the approved 11 camp symbols pixel for pixel on disk and on repeated draws', () => {
  const html = readFileSync(join(root, 'docs/superpowers/specs/references/2026-12-15-camp-menu.html'), 'utf8');
  // Read only embedded reference data. No preview scripts execute.
  const { icons }: { icons: Record<string, string> } = JSON.parse(
    html.match(/const \{looks,awards,icons,desktop,mobile,viewer\}=(\{.*?\});/)![1],
  );
  expect(Object.keys(icons)).toHaveLength(11);
  // 2.0.9 added Activities after Schedule (its own test below); the other 11 keep their order.
  expect(Object.keys(menus.icons).filter(id => id !== 'activities')).toEqual(Object.keys(icons));
  const draws = [renderMenuIcons(), renderMenuIcons()];
  for (const draw of draws) expect(draw.art).toEqual(menus);
  for (const [index, [id, name]] of Object.entries(menus.icons).entries()) {
    if (id === 'activities') continue;
    expect(name).toBe(`menu-${id}`);
    expect(atlas.frames[name]).toMatchObject({ w: 18, h: 18, anchorX: 9, anchorY: 9 });
    const { x, y, w, h } = atlas.frames[name];
    const reference = decodePng(Buffer.from(icons[id].split(',')[1], 'base64'));
    const approved = hash(reference.rgba);
    expect(hash(page.crop(x, y, w, h).data), name).toBe(approved);
    for (const draw of draws) {
      expect(draw.frames[index].name).toBe(name);
      expect(hash(draw.frames[index].canvas.data), name).toBe(approved);
    }
  }
});

// The signpost of the 2.0.9 mockup (activities-icon.mjs), by the hash of its pixels.
it('draws the Activities signpost as approved', () => {
  const approved = 'f338db4df3be3a8611fafbc3453a350cdaf5b764ab859185bf1592c1354ec72e';
  const { x, y, w, h } = atlas.frames['menu-activities'];
  expect([w, h]).toEqual([18, 18]);
  expect(hash(page.crop(x, y, w, h).data)).toBe(approved);
  expect(hash(renderMenuIcons().frames.find(frame => frame.name === 'menu-activities')!.canvas.data)).toBe(approved);
});

it('preserves the original 148 icons, their grid positions and their pixels', () => {
  const digest = createHash('sha256');
  Object.entries(atlas.frames).slice(0, 148).forEach(([name, f], i) => {
    expect(f, name).toMatchObject({ x: i % 12 * 16, y: Math.floor(i / 12) * 16, w: 16, h: 16 });
    digest.update(name).update(page.crop(f.x, f.y, f.w, f.h).data);
  });
  expect(digest.digest('hex')).toBe('57e2c96c2c5979b905d48a9310375730be087fd4ea872d0ae1275422a6234036');
});
