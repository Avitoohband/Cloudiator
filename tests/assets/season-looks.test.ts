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

function sprite(atlasKey: string, name: string) {
  const atlas = manifest.atlases[atlasKey];
  expect(atlas, atlasKey).toBeDefined();
  const frame = atlas.frames[name];
  expect(frame, name).toBeDefined();
  const { width, height, rgba } = decodePng(readFileSync(join(ASSETS, atlas.image)));
  const sheet = new PixelCanvas(width, height);
  sheet.data.set(rgba);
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
