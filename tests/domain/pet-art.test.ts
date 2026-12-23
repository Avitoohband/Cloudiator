import { describe, expect, it } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { petFrames } from '@/game/pet-art';

const manifest = loadAssetManifest();
const ACTIONS = ['idle', 'walk', 'sit'] as const;
const COUNTS = { idle: 4, walk: 6, sit: 2 } as const;

const names = (layer: string, action: keyof typeof COUNTS, dir: string) => Array.from({ length: COUNTS[action] }, (_, i) => `${layer}/${action}/${dir}/${i}`);

describe('petFrames', () => {
  it('names only the frames of the worn coat', () => {
    expect(petFrames(manifest, 'winged-cat', 'rose', 'walk', 'se'))
      .toEqual({ atlas: 'pets', frames: names('coat-winged-cat-rose', 'walk', 'se'), frameMs: 120, flipX: false });
  });

  it('draws the pet\'s own colors without a coat, and for a coat it does not know', () => {
    const own = petFrames(manifest, 'winged-cat', null, 'walk', 'se');
    expect(own?.frames).toEqual(names('pet-winged-cat', 'walk', 'se'));
    for (const coat of ['nope', 'constructor', 'snowy']) expect(petFrames(manifest, 'winged-cat', coat, 'walk', 'se'), coat).toEqual(own);
  });

  it('mirrors the two source directions for the other two', () => {
    for (const [dir, source] of [['sw', 'se'], ['nw', 'ne']] as const) {
      expect(petFrames(manifest, 'camp-dog', 'ink', 'sit', dir)).toEqual({ ...petFrames(manifest, 'camp-dog', 'ink', 'sit', source)!, flipX: true });
    }
  });

  it('gives null for a pet it does not know', () => {
    expect(petFrames(manifest, 'bat', null, 'idle', 'se')).toBeNull();
  });

  it('has frames of all three actions facing se and ne for every one of the 30 coats', () => {
    const coats = manifest.pets.flatMap(pet => Object.entries(pet.coats).map(([id, coat]) => ({ pet, id, coat })));
    expect(coats).toHaveLength(30);
    for (const { pet, id, coat } of coats) for (const action of ACTIONS) for (const dir of ['se', 'ne'] as const) {
      const art = petFrames(manifest, pet.id, id, action, dir)!;
      expect(art.atlas, coat.layer).toBe(pet.id === 'owl' ? 'owl' : 'pets');
      expect(art.frames, coat.layer).toEqual(names(coat.layer, action, dir));
      for (const frame of art.frames) expect(manifest.atlases[art.atlas].frames[frame], frame).toMatchObject({ w: 64, h: 64, anchorX: 32, anchorY: 58 });
    }
  });

  it('gives the mean frame time of an uneven loop', () => {
    expect(petFrames(manifest, 'owl', null, 'idle', 'se')?.frameMs).toBe(660);
    expect(petFrames(manifest, 'owl', null, 'walk', 'se')?.frameMs).toBe(93);
  });
});
