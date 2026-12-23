import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { campAtlasKeys, loadAssetManifest } from '@/game/assets';
import { decodePng } from '../../assets/source/tools/png.mjs';
import manifest from '../../public/assets/manifest.json';
import { decode, preview, sheet } from './skins-preview';

const { animations, icons, palette } = loadAssetManifest();
const room = manifest.fittingRoom;
const shipped = preview.pets.filter(pet => !pet.planned);
// The winged cat (17 Dec) is Claude's redraw of the planned "Kite tabby" concept, so only its coat names and swatches match the preview.
// The tabby cat (17 Dec, "a wing cat and a regular cat. I want both") is the same redraw without wings.
const CATS = ['winged-cat', 'tabby-cat'];
// The owl (idea 236, 22 Dec) came after the cats, in an atlas of its own.
const LATER = [...CATS, 'owl'];
const earlierPets = manifest.pets.filter(pet => !LATER.includes(pet.id));
const notLater = (name: string) => !LATER.some(pet => name.includes(pet));
/** The pets drawn in the `pets` atlas: all but the owl. */
const companions = manifest.pets.filter(pet => pet.id !== 'owl');

const pets = sheet('pets'), miniatures = sheet('icons'), scenes = sheet(room.atlas);

it('matches the three original pets and all 15 approved idle coats, swatches and miniature links', () => {
  expect(earlierPets.map(p => p.name)).toEqual(shipped.map(p => p.name));
  const thumbs = new Set<string>();
  for (const pet of earlierPets) {
    const [original, ...variants] = shipped.find(p => p.name === pet.name)!.variants;
    expect(pets.pixels(`pet-${pet.id}/idle/se/0`).equals(decode(original.art).rgba), pet.id).toBe(true);
    expect(Object.keys(pet.coats)).toEqual(variants.map(v => v.name.toLowerCase()));
    const coats = new Map(Object.entries(pet.coats));
    for (const { name, art, hex } of variants) {
      const id = name.toLowerCase(), layer = `coat-${pet.id}-${id}`;
      expect(coats.get(id)).toEqual({ name, swatch: hex, layer, icon: layer });
      expect(pets.pixels(`${layer}/idle/se/0`).equals(decode(art).rgba), layer).toBe(true);
      expect(icons[layer]).toBe(layer);
      expect(miniatures.frames[layer]).toMatchObject({ w: 16, h: 16, anchorX: 8, anchorY: 8 });
      const icon = miniatures.pixels(layer);
      expect(icon.includes(Buffer.from(hex.slice(1) + 'ff', 'hex')), layer).toBe(true);
      thumbs.add(icon.toString('hex'));
    }
  }
  expect(thumbs.size).toBe(15);
});

it('keeps timing, feet, silhouettes, faces and accessories across all 24 poses of each coat', () => {
  expect(Math.max(pets.width, pets.height)).toBeLessThan(4096);
  for (const pet of companions) {
    // Only the four original fur inks may change. This protects eyes, collars, scarf, bell and muzzle markings.
    const inks = CATS.includes(pet.id) ? ['gold1', 'fire3', 'wood2', 'wood3'] : ['leather1', 'leather2', 'leather3', pet.id === 'ember-hound' ? 'crimson3' : 'wood1'];
    const fur = new Set(inks
      .map(ink => Number.parseInt(palette[ink].slice(1) + 'ff', 16)));
    for (const { layer } of Object.values(pet.coats)) {
      const rename = (name: string) => name.replace(`pet-${pet.id}/`, `${layer}/`);
      for (const dirs of Object.values(pet.animations)) for (const key of Object.values(dirs)) {
        const original = animations[key];
        expect(animations[rename(key)]).toEqual({ ...original, frames: original.frames.map(rename) });
        for (const frame of original.frames) {
          const name = rename(frame);
          expect(pets.frames[name], name).toMatchObject({ w: 64, h: 64, anchorX: 32, anchorY: 58 });
          const base = pets.pixels(frame), coat = pets.pixels(name);
          expect(coat.equals(base), name).toBe(false);
          for (let i = 0; i < base.length; i += 4) {
            if (base.readUInt32BE(i) === coat.readUInt32BE(i)) continue;
            if (coat[i + 3] !== 255 || !fur.has(base.readUInt32BE(i))) {
              throw new Error(`${name} changed a protected pixel at ${i / 4 % 64},${Math.floor(i / 256)}`);
            }
          }
        }
      }
    }
  }
});

it('matches the opaque 168×128 hall and camp against the centered cover crops', () => {
  for (const [name, url, anchorY] of [[room.hall, preview.room, 109], [room.camp, preview.camp, 110]] as const) {
    expect(scenes.frames[name]).toMatchObject({ w: 168, h: 128, anchorX: 84, anchorY });
    const actual = scenes.pixels(name);
    const { width, height, rgba } = decode(url);
    const step = Math.min(width / 168, height / 128);
    let difference = 0;
    for (let y = 0; y < 128; y++) for (let x = 0; x < 168; x++) {
      const u = Math.floor((x + 0.5 - 84) * step + width / 2);
      const v = Math.floor((y + 0.5 - 64) * step + height / 2);
      const i = (y * 168 + x) * 4, j = (v * width + u) * 4;
      if (actual[i + 3] !== 255) throw new Error(`${name} transparent at ${x},${y}`);
      for (let c = 0; c < 3; c++) difference += Math.abs(actual[i + c] - rgba[j + c]);
    }
    expect(difference / (168 * 128 * 3), name).toBeLessThan(6);
  }
});

it('selects the seven exact expedition backdrops by level', () => {
  expect(room.expedition.atlas).toBe(scenes.key);
  expect(preview.sets).toHaveLength(7);
  expect(room.expedition.byLevel).toEqual(Object.fromEntries(preview.sets.map(({ level, name, scene }) => {
    const id = name.toLowerCase().replaceAll(' ', '-');
    expect(scenes.pixels(id).equals(decode(scene).rgba), id).toBe(true);
    return [level, id];
  })));
});

it('pins frame names and RGBA independently of atlas packing and PNG compression', () => {
  expect(pets.capture('pet-', 72, notLater)).toBe('52fba2d372dcac94d5740d987d5ecef332d1c7d44e0ce86a1d56881e51404680');
  expect(pets.capture('coat-', 360, notLater)).toBe('1e6905376aa4d197a4a5c79bd91d4894011cc3b8d92cff9b7580e59176844ab4');
  expect(miniatures.capture('coat-', 15, notLater)).toBe('4bcb2668e846654b293c0232db25954f17caae497d0ed012cff3974a6f4eb93a');
  expect(scenes.capture('fitting-', 2)).toBe('f1d7b230ada485b3780c7dbd6cda5e68249b7386c9e8689ef3faf76ecc021497');
});

const concept = preview.pets.find(pet => pet.name === 'Kite tabby')!;
const idle = (id: string) => pets.pixels(animations[`pet-${id}/idle/se`].frames[0]);
const opaque = (pixels: Buffer) => { let n = 0; for (let i = 3; i < pixels.length; i += 4) n += pixels[i] ? 1 : 0; return n; };

it('ships the winged and tabby cats and then the owl after the three earlier pets', () => {
  expect(manifest.pets.map(pet => pet.id)).toEqual(['camp-dog', 'ember-hound', 'christmas-deer', ...LATER]);
});

for (const [id, name] of [['winged-cat', 'Winged cat'], ['tabby-cat', 'Tabby cat']]) {
  describe(`the ${name.toLowerCase()} (17 Dec)`, () => {
    const cat = manifest.pets.find(pet => pet.id === id)!;

    it('has the five concept coats and swatches', () => {
      expect(cat).toMatchObject({ name, atlas: 'pets', anchor: { x: 32, y: 58 } });
      const [, ...variants] = concept.variants;
      expect(Object.values(cat.coats)).toEqual(variants.map(({ name: coat, hex }) => {
        const layer = `coat-${id}-${coat.toLowerCase()}`;
        return { name: coat, swatch: hex, layer, icon: layer };
      }));
    });

    it('has its own icon and five distinct coat icons in the icons atlas', () => {
      const thumbs = new Set<string>();
      for (const icon of [id, ...Object.values(cat.coats).map(coat => coat.icon)]) {
        expect(icons[icon], icon).toBe(icon);
        expect(miniatures.frames[icon]).toMatchObject({ w: 16, h: 16, anchorX: 8, anchorY: 8 });
        thumbs.add(miniatures.pixels(icon).toString('hex'));
      }
      expect(thumbs.size).toBe(6);
      for (const { icon, swatch } of Object.values(cat.coats)) {
        expect(miniatures.pixels(icon).includes(Buffer.from(swatch.slice(1) + 'ff', 'hex')), icon).toBe(true);
      }
    });

    it('animates idle, walk and sit in both directions with a moving tail and a distinct rear view', () => {
      for (const action of ['idle', 'walk', 'sit']) {
        const se = animations[`pet-${id}/${action}/se`], ne = animations[`pet-${id}/${action}/ne`];
        expect(se.frames.length).toBeGreaterThan(1);
        expect(new Set(se.frames.map(frame => pets.pixels(frame).toString('hex'))).size, action).toBe(se.frames.length);
        expect(pets.pixels(se.frames[0]).equals(pets.pixels(ne.frames[0])), action).toBe(false);
      }
    });
  });
}

it('draws the tabby as the winged cat without its wings, every pose and coat smaller', () => {
  const winged = Object.keys(pets.frames).filter(name => name.includes('winged-cat'));
  expect(winged).toHaveLength(144); // 24 poses x (the cat + 5 coats)
  for (const frame of winged) {
    const tabby = frame.replace('winged-cat', 'tabby-cat');
    expect(opaque(pets.pixels(tabby)), tabby).toBeLessThan(opaque(pets.pixels(frame)));
  }
  expect(miniatures.pixels('tabby-cat').equals(miniatures.pixels('winged-cat'))).toBe(false);
  expect(idle('tabby-cat').equals(idle('winged-cat'))).toBe(false);
});

describe('the owl (idea 236)', () => {
  const owl = manifest.pets.find(pet => pet.id === 'owl')!;

  it('has five coats of its own, swatched with each coat\'s body ink', () => {
    expect(owl).toMatchObject({ name: 'Owl', atlas: 'owl', anchor: { x: 32, y: 58 } });
    const coats = [['Snowy', 'snow1'], ['Night', 'gray4'], ['Barn', 'sand2'], ['Rose', 'crimson1'], ['Amethyst', 'violet1']] as const;
    expect(Object.entries(owl.coats)).toEqual(coats.map(([name, ink]) => {
      const id = name.toLowerCase(), layer = `coat-owl-${id}`;
      return [id, { name, swatch: palette[ink], layer, icon: layer }];
    }));
  });

  it('has its own icon and five distinct coat icons in the icons atlas', () => {
    const thumbs = new Set<string>();
    for (const icon of ['owl', ...Object.values(owl.coats).map(coat => coat.icon)]) {
      expect(icons[icon], icon).toBe(icon);
      expect(miniatures.frames[icon]).toMatchObject({ w: 16, h: 16, anchorX: 8, anchorY: 8 });
      thumbs.add(miniatures.pixels(icon).toString('hex'));
    }
    expect(thumbs.size).toBe(6);
    for (const { icon, swatch } of Object.values(owl.coats)) expect(miniatures.pixels(icon).includes(Buffer.from(swatch.slice(1) + 'ff', 'hex')), icon).toBe(true);
  });

  it('fills an atlas of its own with the 24 poses of the owl and each coat, at the study\'s timing', () => {
    const atlas = sheet('owl');
    expect([atlas.width, atlas.height]).toEqual([1024, 576]);
    expect(Object.keys(atlas.frames)).toHaveLength(144);
    expect(Object.keys(pets.frames).filter(name => name.includes('owl'))).toEqual([]);
    const timing = { idle: [900, 140, 700, 900], walk: [90, 90, 100, 90, 90, 100], sit: [1100, 1000] } as const;
    for (const layer of ['pet-owl', ...Object.values(owl.coats).map(coat => coat.layer)]) for (const [action, durationsMs] of Object.entries(timing)) {
      for (const dir of ['se', 'ne']) {
        const animation = animations[`${layer}/${action}/${dir}`];
        expect(animation).toEqual({ atlas: 'owl', frames: durationsMs.map((_, i) => `${layer}/${action}/${dir}/${i}`), durationsMs: [...durationsMs], loop: true });
      }
    }
    // Pinned from the approved study's drawing (logs/female-armor-20261222/owl.mjs, outside the repository).
    expect(atlas.capture('pet-owl/', 24)).toBe('1295278ae296e65b8f535f2e39e7b21e97ecb6207f76e54740ef5e14a5bbe377');
    expect(atlas.capture('coat-owl-', 120)).toBe('117c4751393bbbc13639137db3742648ad3264b927713ef03661ebeb7181f1ad');
  });

  it('is not loaded with the camp, which loads it only when an owl is drawn', () => {
    const assets = loadAssetManifest();
    const keys = campAtlasKeys(assets, assets.maps.find(map => map.id === 'camp')!);
    expect(keys).toContain('pets');
    expect(keys).not.toContain('owl');
  });
});

it('ships the fox tail\'s ten frames pixel for pixel, anchored at the middle of the cut base', () => {
  const props = sheet('camp-props');
  for (const set of ['fox-tail', 'fox-tail-evening']) for (let i = 0; i < 5; i += 1) {
    const name = `${set}/${i}`;
    expect(props.frames[name], name).toMatchObject({ w: 24, h: 17, anchorX: 0, anchorY: 12 });
    const source = decodePng(readFileSync(join(__dirname, '..', '..', 'assets', 'source', 'fox-tail', `${set}-${i}.png`)));
    expect(props.pixels(name).equals(Buffer.from(source.rgba)), name).toBe(true);
  }
});
