import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { decodePng } from '../../assets/source/tools/png.mjs';

const manifest = loadAssetManifest();
const ASSETS = join(__dirname, '..', '..', 'public', 'assets');
const BANNERS = [['oak-banner', 'grass3'], ['pine-banner', 'teal3'], ['ember-banner', 'crimson3']] as const;
const palette = new Set(Object.keys(manifest.palette));
const sheets = new Map<string, PixelCanvas>();

function sprite(atlasKey: string, name: string) {
  const atlas = manifest.atlases[atlasKey];
  expect(atlas, atlasKey).toBeDefined();
  const frame = atlas.frames[name];
  expect(frame, name).toBeDefined();
  // Decode the full companion page once for all of its small crops.
  let sheet = sheets.get(atlasKey);
  if (!sheet) {
    const { width, height, rgba } = decodePng(readFileSync(join(ASSETS, atlas.image)));
    sheet = new PixelCanvas(width, height);
    sheet.data.set(rgba);
    sheets.set(atlasKey, sheet);
  }
  const canvas = sheet.crop(frame.x, frame.y, frame.w, frame.h);
  expect(canvas.isBlank(), name).toBe(false);
  const colours = new Set<string>();
  canvas.opaqueMask().forEach((x: number, y: number) => {
    colours.add(canvas.get(x, y)!);
    expect(canvas.data[(y * canvas.width + x) * 4 + 3], `${name}: alpha`).toBe(255);
  });
  expect([...colours].filter(colour => !palette.has(colour)), name).toEqual([]);
  return { canvas, colours, frame };
}

const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

it.each(BANNERS)('maps %s to distinct palette-locked icon and equipped banner artwork', (id, cloth) => {
  expect(manifest.looks?.[id]).toEqual({ icon: id, banner: id });
  const icon = sprite('icons', id), banner = sprite('looks', id);
  expect([icon.frame.w, icon.frame.h]).toEqual([16, 16]);
  expect([banner.frame.w, banner.frame.h]).toEqual([32, 48]);
  expect(icon.colours).toContain(cloth);
  expect(banner.colours).toContain(cloth);
});

it('maps the Ember hound to a palette-locked icon and the camp follower footprint', () => {
  expect(manifest.looks?.['ember-hound']).toEqual({ icon: 'ember-hound', pet: 'ember-hound' });
  const icon = sprite('icons', 'ember-hound');
  expect([icon.frame.w, icon.frame.h]).toEqual([16, 16]);
  expect(icon.colours).toContain('fire3');
  const hound = manifest.pets.find(pet => pet.id === 'ember-hound');
  expect(hound).toMatchObject({ name: 'Ember hound', atlas: 'pets', anchor: { x: 32, y: 58 }, walk: manifest.actors.gladiator.walk });
});

it('animates the Ember hound in idle, walk and sit loops with both source facings', () => {
  const hound = manifest.pets.find(pet => pet.id === 'ember-hound');
  expect(hound).toBeDefined();
  for (const [action, length] of [['idle', 4], ['walk', 6], ['sit', 2]] as const) {
    const firstFrames: string[] = [];
    for (const facing of ['se', 'ne'] as const) {
      const animation = manifest.animations[hound!.animations[action][facing]!];
      expect(animation).toMatchObject({ atlas: 'pets', loop: true });
      expect(animation.frames).toHaveLength(length);
      const { canvas: dog } = sprite('pets', `pet-camp-dog/${action}/${facing}/0`);
      const poses = animation.frames.map(name => {
        const { canvas, frame } = sprite('pets', name);
        expect([frame.w, frame.h, frame.anchorX, frame.anchorY], name).toEqual([64, 64, 32, 58]);
        const { minX, maxX, minY, maxY } = canvas.opaqueMask().bounds();
        expect(maxY - minY + 1, `${name}: height`).toBeLessThanOrEqual(26);
        expect([minX > 1, maxX < 62, maxY >= 56 && maxY <= 58], name).toEqual([true, true, true]);
        return hash(canvas.data);
      });
      expect(new Set(poses).size).toBeGreaterThan(1);
      expect(poses[0]).not.toBe(hash(dog.data));
      firstFrames.push(poses[0]);
    }
    expect(firstFrames[0]).not.toBe(firstFrames[1]);
  }
  expect(manifest.directions.sw).toEqual({ source: 'se', flipX: true });
  expect(manifest.directions.nw).toEqual({ source: 'ne', flipX: true });
});

// Patch 2.0.2 (SQL58): the Winter pass's title and skin rewards each have an icon frame (neither is a Look the camp draws).
it('draws Winter Supporter and the Frostbell Legionary as palette-locked 16x16 reward icons', () => {
  const title = sprite('icons', 'winter-supporter');
  expect([title.frame.w, title.frame.h]).toEqual([16, 16]);
  for (const colour of ['crimson2', 'gold2', 'white']) expect(title.colours, `winter-supporter: ${colour}`).toContain(colour);
  const skin = sprite('icons', 'frostbell-legionary');
  expect([skin.frame.w, skin.frame.h]).toEqual([16, 16]);
  for (const colour of ['crimson2', 'snow1', 'gold2']) expect(skin.colours, `frostbell-legionary: ${colour}`).toContain(colour);
  expect(hash(title.canvas.data)).not.toBe(hash(skin.canvas.data));
  expect(manifest.icons['winter-supporter']).toBe('winter-supporter');
  expect(manifest.icons['frostbell-legionary']).toBe('frostbell-legionary');
  expect(manifest.looks?.['winter-supporter']).toBeUndefined();
  expect(manifest.looks?.['frostbell-legionary']).toBeUndefined();
});

it('maps the Christmas deer to a palette-locked icon with its red scarf, gold bell and red nose', () => {
  expect(manifest.looks?.['christmas-deer']).toEqual({ icon: 'christmas-deer', pet: 'christmas-deer' });
  const icon = sprite('icons', 'christmas-deer');
  expect([icon.frame.w, icon.frame.h]).toEqual([16, 16]);
  for (const colour of ['crimson1', 'crimson2', 'gold2', 'sand2', 'leather1']) expect(icon.colours, colour).toContain(colour);
});

it('gives the Christmas deer every camp dog frame, frame for frame, with the scarf, bell and nose', () => {
  const dog = manifest.pets.find(pet => pet.id === 'camp-dog')!;
  const deer = manifest.pets.find(pet => pet.id === 'christmas-deer');
  expect(deer).toMatchObject({ name: 'Christmas deer', atlas: 'pets', anchor: dog.anchor, walk: dog.walk });
  const rename = (name: string) => name.replace(/^pet-camp-dog\//, 'pet-christmas-deer/');
  // The same actions, facings, frame counts, timings and loops as the dog, so the camp can swap one for the other.
  expect(deer!.animations).toEqual(Object.fromEntries(Object.entries(dog.animations)
    .map(([action, dirs]) => [action, Object.fromEntries(Object.entries(dirs).map(([dir, key]) => [dir, rename(key!)]))])));
  const dogFrames = Object.keys(manifest.atlases.pets.frames).filter(name => name.startsWith('pet-camp-dog/'));
  expect(Object.keys(manifest.atlases.pets.frames).filter(name => name.startsWith('pet-christmas-deer/'))).toEqual(dogFrames.map(rename));
  for (const [action, dirs] of Object.entries(dog.animations)) {
    const firstFrames: string[] = [];
    for (const facing of ['se', 'ne'] as const) {
      const dogAnimation = manifest.animations[dirs[facing]!];
      const animation = manifest.animations[rename(dirs[facing]!)];
      expect(animation).toEqual({ ...dogAnimation, frames: dogAnimation.frames.map(rename) });
      const poses = animation.frames.map((name, i) => {
        const { canvas, colours, frame } = sprite('pets', name);
        expect([frame.w, frame.h, frame.anchorX, frame.anchorY], name).toEqual([64, 64, 32, 58]);
        const { minX, maxX, minY, maxY } = canvas.opaqueMask().bounds();
        // Antlers make the deer taller than the dog: the approved concept stands 50 rows, and the rear view's raised
        // shoulders and the walk's bob add up to 2. It stays inside the frame and on the dog's ground row.
        expect(maxY - minY + 1, `${name}: height`).toBeLessThanOrEqual(52);
        expect([minX > 1, maxX < 62, minY > 1, maxY >= 56 && maxY <= 58, minX < 32 && maxX > 32], name).toEqual([true, true, true, true, true]);
        expect(colours.has('crimson2'), `${name}: red scarf`).toBe(true);
        if (facing === 'se') for (const colour of ['gold2', 'crimson1']) expect(colours.has(colour), `${name}: ${colour}`).toBe(true);
        expect(hash(canvas.data), `${name}: differs from the dog`).not.toBe(hash(sprite('pets', dogAnimation.frames[i]).canvas.data));
        return hash(canvas.data);
      });
      expect(new Set(poses).size, `${action}/${facing}: animated`).toBe(poses.length);
      firstFrames.push(poses[0]);
    }
    expect(firstFrames[0], `${action}: rear view`).not.toBe(firstFrames[1]);
  }
});
