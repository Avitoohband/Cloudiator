import { afterEach, describe, expect, it, vi } from 'vitest';
import { BODIES, CLOTH_COLOURS, HAIRS, HAIR_COLOURS, SKIN_TONES, randomAppearance, validAppearance, type Appearance } from '@domain/appearance';
import { seededRandom } from '@domain/random';
import gladiatorsAtlas from '../../public/assets/actors/gladiators.json';
import rawManifest from '../../public/assets/manifest.json';
import { CLOTH_TINTS, HAIR_TINTS, SKIN_TINTS, atlasLayer, eyeShownLayers, lookFor } from '@/game/actors';
import { NO_EXTRAS } from '@/game/dye-looks';
import {
  PREVIEW_FRAME_COUNT, PREVIEW_FRAME_MS, PREVIEW_SCALE, actorLayers, choose, frameId, frameLayers, groupLabels, layerStyle, lookFromDraft, lookRandom, lookSummary, nextFrame,
  previewLayers, rerollLook, swatchColour, swatchName, swatchesOf,
} from '@/features/character/look-picker';
import { portraitCut, spriteAtlases, spriteTables } from '@/features/character/use-atlases';
import type { Atlas } from '@/features/character/look-atlas';

// The look step of the creation dialog (Task 6 of the gladiator appearance change): the pure rules behind the picker and its
// live preview. The preview draws exactly what the camp draws for a gladiator with no gear, so it is built on `lookFor`.
const base: Appearance = { body: 'male', hair: 'short', skin: 0, hairColor: 0, cloth: 0 };
const every: Appearance[] = BODIES.flatMap(body => HAIRS.map(hair => ({ ...base, body, hair, skin: 2, hairColor: 5, cloth: 11 })));
const frames = (gladiatorsAtlas as unknown as { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }> }).frames;
const atlasSize = (gladiatorsAtlas as unknown as { meta: { size: { w: number; h: number } } }).meta.size;

describe('lookSummary (the text a screen reader gets for the decorative preview)', () => {
  it('names body, hair style, skin, hair colour and clothes', () => {
    expect(lookSummary({ body: 'female', hair: 'ponytail', skin: 2, hairColor: 5, cloth: 0 })).toBe('Female, ponytail, olive skin, red hair, teal clothes');
    expect(lookSummary({ body: 'male', hair: 'short', skin: 4, hairColor: 1, cloth: 7 })).toBe('Male, short hair, deep brown skin, black hair, cream clothes');
  });

  it('says "long hair" for the long style and leaves the hair colour out when bald (nothing of it is seen)', () => {
    expect(lookSummary({ body: 'female', hair: 'long', skin: 0, hairColor: 3, cloth: 10 })).toBe('Female, long hair, light skin, blond hair, rose clothes');
    expect(lookSummary({ body: 'male', hair: 'bald', skin: 1, hairColor: 5, cloth: 2 })).toBe('Male, bald, tan skin, gold clothes');
  });

  it('is different for every body and hair style', () => {
    expect(new Set(every.map(lookSummary)).size).toBe(every.length);
  });
});

describe('group labels and swatch names', () => {
  it('names the current choice of each colour group, as the design quotes them', () => {
    expect(groupLabels({ body: 'male', hair: 'short', skin: 2, hairColor: 5, cloth: 0 })).toEqual({
      skin: 'Skin tone · Olive', hairColor: 'Hair colour · Red', cloth: 'Clothes colour · Teal',
    });
    expect(groupLabels({ ...base, skin: 4 }).skin).toBe('Skin tone · Deep brown');
  });

  it('names a swatch by its group and colour', () => {
    expect(swatchName('skin', 2)).toBe('Skin tone Olive');
    expect(swatchName('hairColor', 3)).toBe('Hair colour Blond');
    expect(swatchName('cloth', 9)).toBe('Clothes colour Leather');
  });

  it('lists every palette entry once, in palette order, with a unique name', () => {
    expect(swatchesOf('skin').map(s => s.colour)).toHaveLength(SKIN_TONES.length);
    expect(swatchesOf('hairColor')).toHaveLength(HAIR_COLOURS.length);
    expect(swatchesOf('cloth')).toHaveLength(CLOTH_COLOURS.length);
    for (const group of ['skin', 'hairColor', 'cloth'] as const) {
      const list = swatchesOf(group);
      expect(list.map(s => s.index)).toEqual(list.map((_, i) => i));
      expect(new Set(list.map(s => s.label)).size).toBe(list.length);
      expect(list.every(s => /^#[0-9a-f]{6}$/.test(s.colour))).toBe(true);
    }
    expect(swatchesOf('cloth')[0]).toMatchObject({ index: 0, label: 'Clothes colour Teal', colour: '#22a39d' });
  });

  it('shows a skin swatch as the tint over the base skin of the art, so Light is not white', () => {
    expect(swatchColour('hairColor', 0x5a3418)).toBe('#5a3418');
    expect(swatchColour('cloth', 0x22a39d)).toBe('#22a39d');
    expect(swatchColour('skin', 0xffffff)).toBe('#e0a273');
    expect(swatchColour('skin', 0x7a5038)).toBe('#6b3319');
  });
});

describe('choose and rerollLook', () => {
  it('changes one field and leaves the rest', () => {
    const look: Appearance = { body: 'female', hair: 'long', skin: 3, hairColor: 2, cloth: 6 };
    expect(choose(look, 'hair', 'bald')).toEqual({ ...look, hair: 'bald' });
    expect(choose(look, 'skin', 0)).toEqual({ ...look, skin: 0 });
    expect(choose(look, 'body', 'male')).toEqual({ ...look, body: 'male' });
    expect(look).toEqual({ body: 'female', hair: 'long', skin: 3, hairColor: 2, cloth: 6 });
  });

  it('keeps the hair colour when bald is chosen, and the hair style when the colour changes', () => {
    const bald = choose({ ...base, hairColor: 4 }, 'hair', 'bald');
    expect(bald).toMatchObject({ hair: 'bald', hairColor: 4 });
    expect(choose(bald, 'hairColor', 1)).toEqual({ ...bald, hairColor: 1 });
  });

  it('refuses a value that would make the look invalid', () => {
    expect(choose(base, 'skin', 5)).toEqual(base);
    expect(choose(base, 'cloth', -1)).toEqual(base);
    expect(choose(base, 'hair', 'mohawk' as never)).toEqual(base);
    expect(choose(base, 'hairColor', 1.5)).toEqual(base);
  });

  it('rolls a valid look that differs from the current one, and always changes something', () => {
    const random = seededRandom('look-picker-reroll');
    let look = randomAppearance(random);
    for (let i = 0; i < 200; i++) {
      const next = rerollLook(look, random);
      expect(validAppearance(next)).toBe(true);
      expect(next).not.toEqual(look);
      look = next;
    }
  });

  it('still returns a valid look when the generator keeps returning the same value', () => {
    const next = rerollLook(base, () => 0);
    expect(validAppearance(next)).toBe(true);
  });
});

describe('lookFromDraft (a saved draft keeps a valid look, otherwise a random one)', () => {
  const chosen: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 4, cloth: 8 };
  it('keeps a valid saved look as it is', () => {
    expect(lookFromDraft(chosen, () => 0.5)).toEqual(chosen);
  });

  it('gives a random valid look for a version-1 draft (no look), or anything invalid', () => {
    const random = () => 0.3;
    const expected = randomAppearance(random);
    for (const value of [undefined, null, 'female', 7, [], {}, { ...chosen, skin: 5 }, { ...chosen, hair: 'mohawk' }, { ...chosen, extra: 1 },
      { ...chosen, cloth: '3' }, { body: 'female' }]) {
      const look = lookFromDraft(value, random);
      expect(look, JSON.stringify(value)).toEqual(expected);
      expect(validAppearance(look)).toBe(true);
    }
  });

  it('returns a copy, so editing it never changes the saved draft', () => {
    const saved = { ...chosen };
    const look = lookFromDraft(saved, () => 0);
    expect(look).not.toBe(saved);
  });
});

describe('previewLayers (what the dialog draws)', () => {
  it('is what the camp draws for a gladiator with no gear, minus the held layer that idle frames leave empty', () => {
    for (const look of every) {
      const camp = lookFor(look, 'preview', []);
      expect(previewLayers(look).map(layer => layer.id), JSON.stringify(look)).toEqual(camp.layers.filter(id => id !== 'held'));
    }
    for (let i = 0; i < 4; i++) expect(frames[`held/idle/se/${i}`]).toBeDefined();
  });

  it('uses the female body and clothes, never the male ones, for a female look', () => {
    const ids = previewLayers({ ...base, body: 'female', hair: 'ponytail' }).map(layer => layer.id);
    expect(ids).toEqual(['body-female', 'cloth-female', 'hair-ponytail', 'accent']);
    const male = previewLayers({ ...base, body: 'male', hair: 'short' }).map(layer => layer.id);
    expect(male).toEqual(['body', 'cloth', 'hair', 'accent']);
  });

  it('draws each hair style with its own layer and no hair layer when bald', () => {
    for (const [hair, layer] of [['short', 'hair'], ['long', 'hair-long'], ['ponytail', 'hair-ponytail']] as const) {
      expect(previewLayers({ ...base, hair }).map(l => l.id)).toContain(layer);
    }
    expect(previewLayers({ ...base, hair: 'bald' }).map(l => l.id).some(id => id.startsWith('hair'))).toBe(false);
  });

  it('tints each layer by the colour its manifest entry names, from the chosen palette indices', () => {
    const look: Appearance = { body: 'female', hair: 'long', skin: 3, hairColor: 2, cloth: 6 };
    const tints = Object.fromEntries(previewLayers(look).map(layer => [layer.id, layer.tint]));
    expect(tints).toEqual({
      'body-female': SKIN_TINTS[3], 'cloth-female': CLOTH_TINTS[6], accent: CLOTH_TINTS[6], 'hair-long': HAIR_TINTS[2],
    });
    // The same rule as the scenes: the manifest's tint key of each layer.
    const layers = (rawManifest as unknown as { actors: { gladiator: { layers: { id: string; tint?: string }[] } } }).actors.gladiator.layers;
    for (const layer of previewLayers(look)) expect(layers.find(l => l.id === layer.id)?.tint).toBeDefined();
  });

  it('follows the layer tint keys of the manifest for every look', () => {
    const keyOf = new Map((rawManifest as unknown as { actors: { gladiator: { layers: { id: string; tint?: 'skin' | 'cloth' | 'hair' }[] } } })
      .actors.gladiator.layers.map(l => [l.id, l.tint ?? null]));
    for (const look of every) {
      const camp = lookFor(look, 'preview', []);
      for (const layer of previewLayers(look)) {
        const key = keyOf.get(layer.id);
        expect(layer.tint, `${look.body} ${look.hair} ${layer.id}`).toBe(key ? camp.tint[key] : null);
      }
    }
  });
});

describe('the sprite geometry', () => {
  it('names the idle frames facing south-east, four of them, 260 ms each', () => {
    expect(frameId('body-female', 2)).toBe('body-female/idle/se/2');
    expect(PREVIEW_FRAME_COUNT).toBe(4);
    expect(PREVIEW_FRAME_MS).toBe(260);
  });

  it('finds every drawn layer of every look in the atlas, four 64 x 64 frames each', () => {
    for (const look of every) for (const layer of previewLayers(look)) for (let i = 0; i < PREVIEW_FRAME_COUNT; i++) {
      const f = frames[frameId(layer.id, i)];
      expect(f, `${layer.id} ${i}`).toBeDefined();
      expect([f.frame.w, f.frame.h]).toEqual([64, 64]);
    }
  });

  it('crops one frame of the atlas at an integer scale, pixelated, with nothing smoothed', () => {
    const rect = frames[frameId('body', 1)].frame;
    const style = layerStyle({ id: 'body', tint: null, atlas: 'gladiators' }, rect, atlasSize, '/assets/actors/gladiators.png');
    expect(PREVIEW_SCALE).toBeGreaterThanOrEqual(2);
    expect(Number.isInteger(PREVIEW_SCALE)).toBe(true);
    expect(style).toMatchObject({
      width: 64 * PREVIEW_SCALE, height: 64 * PREVIEW_SCALE,
      backgroundImage: 'url(/assets/actors/gladiators.png)',
      backgroundSize: `${atlasSize.w * PREVIEW_SCALE}px ${atlasSize.h * PREVIEW_SCALE}px`,
      backgroundPosition: `${-rect.x * PREVIEW_SCALE}px ${-rect.y * PREVIEW_SCALE}px`,
    });
  });

  it('tints a layer by multiply over a mask of the same frame, and leaves an untinted layer plain', () => {
    const rect = frames[frameId('hair-long', 0)].frame;
    const tinted = layerStyle({ id: 'hair-long', tint: 0x8a3324, atlas: 'gladiators' }, rect, atlasSize, '/a.png');
    expect(tinted).toMatchObject({
      backgroundColor: '#8a3324', backgroundBlendMode: 'multiply',
      maskImage: 'url(/a.png)', WebkitMaskImage: 'url(/a.png)',
      maskPosition: tinted.backgroundPosition, WebkitMaskPosition: tinted.backgroundPosition,
      maskSize: tinted.backgroundSize, WebkitMaskSize: tinted.backgroundSize,
    });
    const plain = layerStyle({ id: 'held', tint: null, atlas: 'gladiators' }, rect, atlasSize, '/a.png');
    for (const key of ['backgroundColor', 'backgroundBlendMode', 'maskImage', 'WebkitMaskImage']) expect(plain).not.toHaveProperty(key);
  });

  it('shows a different frame region for each of the four frames', () => {
    const positions = new Set([0, 1, 2, 3].map(i => layerStyle({ id: 'body', tint: null, atlas: 'gladiators' }, frames[frameId('body', i)].frame, atlasSize, '/a.png').backgroundPosition));
    expect(positions.size).toBe(4);
  });
});

describe('nextFrame (the idle loop, and its still frame under reduced motion)', () => {
  it('loops through the four frames', () => {
    let frame = 0;
    const seen: number[] = [];
    for (let i = 0; i < 9; i++) { seen.push(frame); frame = nextFrame(frame, false); }
    expect(seen).toEqual([0, 1, 2, 3, 0, 1, 2, 3, 0]);
  });

  it('stays on the first frame when motion is reduced', () => {
    for (const frame of [0, 1, 2, 3]) expect(nextFrame(frame, true)).toBe(0);
  });
});

describe('lookRandom (the generator behind a random look)', () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('is Math.random, in production and in any page that sets no hook', () => {
    const value = lookRandom();
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
    vi.stubGlobal('window', { __cloudiatorLookRandom: () => 0.3 });
    expect(lookRandom()).not.toBe(0.3);
  });

  it('follows the test hook in a fixture build only', () => {
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_ENABLED', 'true');
    vi.stubGlobal('window', { __cloudiatorLookRandom: () => 0.3 });
    expect(lookRandom()).toBe(0.3);
    expect(randomAppearance(lookRandom)).toEqual({ body: 'male', hair: 'long', skin: 1, hairColor: 1, cloth: 3 });
    vi.stubEnv('NEXT_PUBLIC_FIXTURE_ENABLED', 'false');
    expect(lookRandom()).not.toBe(0.3);
  });
});

describe('actorLayers (Task 11c: the profile card portrait, gear included)', () => {
  it('is the preview layers for a look without gear, and the camp layers with gear, the held layer left out', () => {
    for (const look of every) expect(previewLayers(look)).toEqual(actorLayers(look, 'preview', []));
    const id = 'a0000000-0000-4000-8000-000000000001', silhouettes = ['weapon-spear', 'head-helmet', 'armor-heavy'];
    expect(actorLayers(null, id, silhouettes).map(l => l.id)).toEqual(lookFor(null, id, silhouettes).layers.filter(layer => layer !== 'held'));
    expect(actorLayers(null, id, silhouettes).map(l => l.id)).toEqual(expect.arrayContaining(['armor-heavy', 'head-helmet', 'weapon-spear']));
  });

  it('names the atlas of each layer: gear layers come from the looks atlas', () => {
    const layers = actorLayers(null, 'a0000000-0000-4000-8000-000000000001', ['summit-plate']);
    expect(layers).toContainEqual({ id: 'gear-summit-plate', tint: null, atlas: 'looks' });
    expect(layers.find(layer => layer.id === 'body')?.atlas).toBe('gladiators');
  });

  it('crops a frame at any whole scale', () => {
    const style = layerStyle({ id: 'body', tint: null, atlas: 'gladiators' }, { x: 10, y: 20 }, { w: 2048, h: 2752 }, '/a.png', 2);
    expect(style).toMatchObject({ width: 128, height: 128, backgroundSize: '4096px 5504px', backgroundPosition: '-20px -40px' });
  });
});

describe('2.0.4 dyes and eyes in the portrait (Task 8)', () => {
  const id = 'a0000000-0000-4000-8000-000000000001';
  const male: Appearance = { body: 'male', hair: 'short', skin: 1, hairColor: 2, cloth: 3 };
  const silhouettes = ['weapon-sword', 'armor-heavy', 'offhand-shield', 'feet-heavy'];
  const dyed = { ...NO_EXTRAS, armorDye: 'gold' as const, weaponDye: 'black' as const };

  it('portrait layers use a dyed frame URL and no multiply tint for a dyed layer', () => {
    const layers = actorLayers(male, id, silhouettes, null, dyed);
    // The dyed layers name their color and take no tint (the accent was cloth-tinted); the dye boots come from the pets atlas.
    expect(layers.find(l => l.id === 'armor-heavy')).toEqual({ id: 'armor-heavy', tint: null, atlas: 'gladiators', dye: 'gold' });
    expect(layers.find(l => l.id === 'accent')).toEqual({ id: 'accent', tint: null, atlas: 'gladiators', dye: 'gold' });
    expect(layers.find(l => l.id === 'dye-boots-heavy')).toEqual({ id: 'dye-boots-heavy', tint: null, atlas: 'pets', dye: 'gold' });
    expect(layers.find(l => l.id === 'weapon-sword')).toEqual({ id: 'weapon-sword', tint: null, atlas: 'gladiators', dye: 'black' });
    // Undyed layers keep their tint and name no color; without extras the look is today's.
    expect(layers.find(l => l.id === 'body')).toEqual({ id: 'body', tint: SKIN_TINTS[1], atlas: 'gladiators' });
    expect(actorLayers(male, id, silhouettes)).toEqual(actorLayers(male, id, silhouettes, null, NO_EXTRAS));
    expect(actorLayers(male, id, silhouettes).find(l => l.id === 'accent')).toEqual({ id: 'accent', tint: CLOTH_TINTS[3], atlas: 'gladiators' });

    // A dyed layer is drawn only once its dyed frame is ready (no undyed flash); then from that 64 x 64 image, with no tint.
    const pending = frameLayers(layers, 1, () => null);
    expect(pending.map(entry => entry.layer.id)).toEqual(layers.filter(l => !l.dye).map(l => l.id));
    const urlOf = (layer: { id: string }, frame: number) => `data:image/png;base64,${layer.id}-${frame}`;
    const ready = frameLayers(layers, 1, urlOf);
    expect(ready.map(entry => entry.layer.id)).toEqual(layers.map(l => l.id));
    expect(ready.find(entry => entry.layer.id === 'accent')!.url).toBe('data:image/png;base64,accent-1');
    expect(ready.find(entry => entry.layer.id === 'body')!.url).toBeNull();
    const accent = layers.find(l => l.id === 'accent')!;
    const style = layerStyle(accent, frames[frameId('accent', 1)].frame, atlasSize, '/assets/actors/gladiators.png', 2, 'data:image/png;base64,accent-1');
    expect(style).toEqual({ width: 128, height: 128, backgroundImage: 'url(data:image/png;base64,accent-1)', backgroundSize: '128px 128px', backgroundPosition: '0px 0px' });
  });

  it('draws the eyes over a full-body skin frame by frame, by their atlas layer', () => {
    const layers = actorLayers(male, id, silhouettes, 'ashroad-ronin', { ...NO_EXTRAS, showWeapon: true, showShield: true });
    const ids = layers.map(l => l.id);
    expect(ids.some(layer => layer.startsWith('back:'))).toBe(true);
    expect(ids.some(layer => layer.startsWith('front:'))).toBe(true);
    for (let frame = 0; frame < PREVIEW_FRAME_COUNT; frame += 1) {
      const drawn = frameLayers(layers, frame, () => null).map(entry => entry.layer.id);
      const shown = eyeShownLayers(ids, `idle/se/${frame}`);
      expect(drawn).toEqual(ids.filter(layer => shown.has(layer)));
      // Each side shows at most once, and every drawn frame exists in its atlas.
      expect(new Set(drawn.map(atlasLayer)).size).toBe(drawn.length);
      for (const layer of drawn) expect(frameId(layer, frame)).toBe(`${atlasLayer(layer)}/idle/se/${frame}`);
    }
  });
});

describe('2.0.8 her cut in the portrait (Task 5)', () => {
  const SET_30 = ['sunbreak-helm', 'summit-plate', 'crest-boots', 'sunbreak-blade', 'summit-shield'];
  const female: Appearance = { body: 'female', hair: 'ponytail', skin: 2, hairColor: 4, cloth: 6 };
  const table = { frames: {}, meta: { size: { w: 1, h: 1 } } } as Atlas;

  it('asks for her sheet for a woman in armor and draws the shared cut until its frames are in', () => {
    const hers = actorLayers(female, 'c1', SET_30);
    expect(spriteAtlases(hers)).toEqual(['gladiators', 'looks', 'her']);
    expect(spriteAtlases(actorLayers({ ...female, body: 'male' }, 'c1', SET_30))).toEqual(['gladiators', 'looks']);
    expect(spriteAtlases(actorLayers(female, 'c1', ['sword:1:common']))).toEqual(['gladiators', 'looks']);
    // Before her frame table is in (or when it did not load) the portrait draws the shared cut, never her layers without a sheet.
    const before = new Map([['gladiators', table], ['looks', table]]);
    expect(portraitCut(before)).toBe('shared');
    const shared = actorLayers(female, 'c1', SET_30, null, NO_EXTRAS, portraitCut(before));
    expect(shared.some(layer => layer.atlas === 'her')).toBe(false);
    expect(shared.map(layer => layer.id)).toEqual(expect.arrayContaining(['body-female', 'gear-summit-plate']));
    expect(portraitCut(new Map(before).set('her', table))).toBe('her');
    expect(actorLayers(female, 'c1', SET_30, null, NO_EXTRAS, 'her')).toEqual(hers);
    // His look is the same in both cuts.
    expect(actorLayers({ ...female, body: 'male' }, 'c1', SET_30, null, NO_EXTRAS, 'shared')).toEqual(actorLayers({ ...female, body: 'male' }, 'c1', SET_30));
  });

  // Fix round 1: a DOM sprite paints her layers as CSS backgrounds of her sheet's image, so her frame table alone is not enough: until
  // the image is decoded too she would be drawn without her body and armor. Her table is handed out only once both are in.
  it('hands her frame table to a portrait only once her image is decoded too, and a failure keeps the shared cut for the visit', async () => {
    const flush = () => new Promise(resolve => setTimeout(resolve, 0));
    const base = new Map([['gladiators', table], ['looks', table]]);
    /** A loader whose table and image the test settles by hand, and what a portrait would hold from it. */
    const harness = () => {
      const images: string[] = [], tables: string[] = [];
      let decode!: () => void, refuse!: (error: Error) => void, tableIn!: () => void, tableOut!: (error: Error) => void;
      const loads = spriteTables({
        table: key => { tables.push(key); return key === 'her' ? new Promise<typeof table>((resolve, reject) => { tableIn = () => resolve(table); tableOut = reject; }) : Promise.resolve(table); },
        image: key => { images.push(key); return new Promise<void>((resolve, reject) => { decode = resolve; refuse = reject; }); },
      });
      const held = new Map(base);
      const ask = (key: string) => loads.load(key).then(loaded => { held.set(key, loaded); }, () => { /* The art did not load. */ });
      return { images, tables, held, ask, decode: () => decode(), refuse: () => refuse(new Error('image')), tableIn: () => tableIn(), tableOut: () => tableOut(new Error('table')) };
    };

    // The table is in, the image is not decoded yet: no her table, so the shared cut. Both in: her cut.
    const slow = harness();
    void slow.ask('her');
    slow.tableIn();
    await flush();
    expect(slow.held.has('her')).toBe(false);
    expect(portraitCut(slow.held)).toBe('shared');
    slow.decode();
    await flush();
    expect(portraitCut(slow.held)).toBe('her');
    expect(slow.images).toEqual(['her']);

    // The image fails: the shared cut, and for the rest of the visit (never asked again).
    const broken = harness();
    void broken.ask('her');
    broken.tableIn();
    broken.refuse();
    await flush();
    expect(portraitCut(broken.held)).toBe('shared');
    await broken.ask('her');
    expect(portraitCut(broken.held)).toBe('shared');
    expect(broken.images).toEqual(['her']);
    expect(broken.tables).toEqual(['her']);

    // The table fails (the image came): the shared cut for the visit too.
    const noTable = harness();
    void noTable.ask('her');
    noTable.decode();
    noTable.tableOut();
    await flush();
    await noTable.ask('her');
    expect(portraitCut(noTable.held)).toBe('shared');
    expect(noTable.tables).toEqual(['her']);

    // The other tables come as before, with no image decoded for them.
    const plain = harness();
    await plain.ask('looks');
    await plain.ask('pets');
    expect(plain.held.has('pets')).toBe(true);
    expect(plain.images).toEqual([]);
  });
});
