// 2.0.4 (Task 8, controller ruling 1): the map scenes and the home room load the `pets` atlas (weapon skins, equipment eyes, dye
// boots: 3584 x 3584, about 49 MiB decoded) only when a look they draw needs it, and the dye details only for a running dye.
// Phaser needs a browser, so each scene is built with a stub Phaser and its preload is run against a recording loader.
import { describe, expect, it } from 'vitest';
import type { WornExtras } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { atlasLayer, lookFor } from '@/game/actors';
import { loadAssetManifest } from '@/game/assets';
import { activeExtras, NO_EXTRAS } from '@/game/dye-looks';
import { createExpeditionScene, type GladiatorLook } from '@/game/expedition-scene';
import { createTripCampScene } from '@/game/trip-camp-scene';
import { createDungeonScene } from '@/game/dungeon-scene';
import { createSceneBridge } from '@/game/bridge';
import { lookAtlasKeys, sameLook } from '@/game/look-art';
import { layerAtlas } from '@/game/gear-looks';
import { atlasesFor } from '@/features/homes/HomeRoomArt';
import { worldFixture } from '../fixtures/domain';

const manifest = loadAssetManifest();
const NOW = 1_800_000_000_000;
const ID = 'a0000000-0000-4000-8000-000000000001';
const SKIN: WornExtras = { weaponSkin: 'firebird-sword', showWeapon: false, showShield: false };
const DYED: WornExtras = { armorDye: { color: 'gold', endsAtMs: NOW + 60_000 } };
const look = (silhouettes: string[], worn?: WornExtras): GladiatorLook => ({ key: ID, name: 'Aster',
  ...lookFor(null, ID, silhouettes, null, manifest, worn ? activeExtras(worn, NOW) : NO_EXTRAS) });
const P = {
  Scene: class { constructor(_config: unknown) {} },
  Loader: { Events: { FILE_LOAD_ERROR: 'loaderror' } },
} as unknown as typeof import('phaser');

/** Runs a scene's preload against a loader that records what it asks for. */
function preloaded(scene: unknown) {
  const atlases: string[] = [], json: string[] = [];
  Object.assign(scene as object, {
    load: { atlas: (key: string) => atlases.push(key), json: (key: string) => json.push(key), on() {} },
    textures: { exists: () => false },
    cache: { json: { exists: () => false } },
  });
  (scene as { preload(): void }).preload();
  return { atlases, json };
}
const sceneDeps = { manifest, atlasData: {}, assetBase: '/assets/', bridge: createSceneBridge(), reducedMotion: false, onReady() {}, onError() {} };

describe('the pets atlas only for a look that needs it (2.0.4)', () => {
  it('a plain look needs the gladiator and gear atlases; a weapon skin or dye boots add the pets atlas', () => {
    expect(lookAtlasKeys(manifest, [look(['sword', 'heavy-armor'])])).toEqual(['gladiators', 'looks']);
    expect(look(['sword'], SKIN).layers).toContain('skin-firebird-sword');
    expect(lookAtlasKeys(manifest, [look(['sword'], SKIN)])).toEqual(['gladiators', 'looks', 'pets']);
    const booted = look(['heavy-boots'], DYED);
    expect(booted.layers.some(id => id.startsWith('dye-boots'))).toBe(true);
    expect(lookAtlasKeys(manifest, [booted])).toContain('pets');
    // A dye that has ended adds nothing.
    expect(lookAtlasKeys(manifest, [lookFor(null, ID, ['heavy-boots'], null, manifest, activeExtras(DYED, NOW + 60_000))]))
      .toEqual(['gladiators', 'looks']);
  });

  it('the expedition loads the pets atlas and the dye details only for a look that draws them', () => {
    const run = (hero: GladiatorLook) => preloaded(createExpeditionScene(P, { ...sceneDeps, environment: 'woodland', state: () => null, look: hero }).scene);
    const plain = run(look(['sword']));
    expect(plain.atlases).toEqual(expect.arrayContaining(['gladiators', 'looks', 'creatures', 'effects']));
    expect(plain.atlases).not.toContain('pets');
    expect(plain.json).toEqual([]);
    expect(run(look(['sword'], SKIN)).atlases).toContain('pets');
    expect(run(look(['heavy-armor'], DYED)).json).toEqual(['dye-details']);
  });

  it('the trip camp loads the pets atlas and the dye details only for a look that draws them', () => {
    const run = (hero: GladiatorLook) => preloaded(createTripCampScene(P, { ...sceneDeps, vignette: () => null, look: hero, following: true }).scene);
    expect(run(look(['sword'])).atlases).not.toContain('pets');
    expect(run(look(['sword'])).json).toEqual([]);
    expect(run(look(['sword'], SKIN)).atlases).toContain('pets');
    expect(run(look(['heavy-armor'], DYED)).json).toEqual(['dye-details']);
  });

  it('the dungeon loads the pets atlas and the dye details only when someone it draws needs them', () => {
    const wolf = CATALOG_V1.dungeons['wolf-den'];
    const run = (worn?: WornExtras) => {
      const actor = { ...worldFixture.actors[0], name: 'Aster', equipmentSilhouettes: ['sword', 'heavy-armor'],
        looks: { banner: null, pet: null, ...(worn ? { ...worn, armorDye: worn.armorDye ? { ...worn.armorDye, endsAtMs: Date.now() + 60_000 } : undefined } : {}) } };
      const world = { ...worldFixture, actors: [actor] };
      const state = { phase: 'travel', displayNowMs: 0, route: { from: 'start', to: 'encounter-1', then: 'fight', walkedMs: 0 }, fight: null, stages: [], party: [] };
      const input = () => ({ state, departure: `Enter ${wolf.name} with Aster`, world, replay: false, paused: false, reduced: false }) as never;
      return preloaded(createDungeonScene(P, { ...sceneDeps, dungeon: wolf, input }).scene);
    };
    const plain = run();
    expect(plain.atlases).toEqual(expect.arrayContaining(['gladiators', 'looks', 'creatures', 'effects']));
    expect(plain.atlases).not.toContain('pets');
    expect(plain.json).toEqual([]);
    expect(run(SKIN).atlases).toContain('pets');
    expect(run(DYED).json).toEqual(['dye-details']);
  });

  it('the home room loads the pets atlas only for a weapon skin or dye boots it draws', () => {
    const actor = (silhouettes: string[], looks?: WornExtras) => ({ gladiatorId: ID, appearance: null, equipmentSilhouettes: silhouettes as never[],
      looks: { banner: null, pet: null, ...looks } });
    expect(atlasesFor(actor(['sword', 'heavy-armor']), false, NOW)).not.toContain('pets');
    expect(atlasesFor(actor(['sword'], SKIN), false, NOW)).toContain('pets');
    expect(atlasesFor(actor(['heavy-boots'], DYED), false, NOW)).toContain('pets');
    expect(atlasesFor(actor(['heavy-boots'], DYED), false, NOW + 60_000)).not.toContain('pets');
    // A Ludus Nimbus bot wears no extras.
    expect(atlasesFor({ ...actor(['sword'], SKIN), botTeam: 'ludus-nimbus' as const }, false, NOW)).not.toContain('pets');
    // Final review F3: asleep, a weapon skin is put away (its sleep frames are empty), so the room does not load the pets sheet.
    expect(atlasesFor(actor(['sword'], SKIN), true, NOW)).not.toContain('pets');
    expect(atlasesFor(actor(['sword', 'heavy-armor', 'heavy-boots'], { ...SKIN, ...DYED }), true, NOW)).not.toContain('pets');
    const eyes = { ...SKIN, skin: 'yule-night-watch' as const, showWeapon: true, showShield: true };
    const skinned = { ...actor(['sword', 'round-shield'], eyes), appearance: { body: 'male', hair: 'short', skin: 1, hairColor: 2, cloth: 3 } as const };
    expect(atlasesFor(skinned, false, NOW)).toContain('pets');
    expect(atlasesFor(skinned, true, NOW)).not.toContain('pets');
  });

  it('a sleeper draws nothing from the pets sheet: every weapon skin, with dyes, and the eyes over a skin', () => {
    const male = { body: 'male', hair: 'short', skin: 1, hairColor: 2, cloth: 3 } as const;
    const weaponFor = { sword: 'sword', axe: 'axe', spear: 'spear', bow: 'bow' } as const;
    const items = Object.entries(manifest.actors.gladiator.weaponSkins.items);
    expect(items).toHaveLength(12);
    for (const [id, item] of items) {
      for (const skin of [null, 'yule-night-watch'] as const) {
        const worn = activeExtras({ weaponSkin: id as never, armorDye: { color: 'gold', endsAtMs: NOW + 60_000 },
          weaponDye: { color: 'jade', endsAtMs: NOW + 60_000 }, showWeapon: true, showShield: true }, NOW);
        const { layers, sleepLayers, dyes } = lookFor(male, ID, [weaponFor[item.kind], 'heavy-armor', 'heavy-boots'], skin, manifest, worn);
        expect(layers.some(layer => layerAtlas(layer, manifest) === 'pets'), `${id} ${skin} awake`).toBe(true);
        expect(sleepLayers.filter(layer => layerAtlas(layer, manifest) === 'pets'), `${id} ${skin} asleep`).toEqual([]);
        // Putting the skin away adds no dyed layer: the colors are the awake look's and the bed's real layers only.
        expect(Object.keys(dyes).every(layer => layers.map(atlasLayer).includes(layer) || sleepLayers.map(atlasLayer).includes(layer))).toBe(true);
      }
    }
  });

  it('a scene restyles its hero when the dyes change, and only then', () => {
    const dyed = look(['heavy-armor'], DYED);
    expect(sameLook(dyed, look(['heavy-armor'], DYED))).toBe(true);
    expect(sameLook(dyed, look(['heavy-armor']))).toBe(false);
    expect(sameLook(dyed, { ...dyed, dyes: { ...dyed.dyes, accent: 'black' } })).toBe(false);
  });
});

describe('her sheet only for a look that needs it (2.0.8)', () => {
  const SET_30 = ['sunbreak-helm', 'summit-plate', 'crest-boots', 'sunbreak-blade', 'summit-shield'];
  const FEMALE = { body: 'female', hair: 'long', skin: 1, hairColor: 2, cloth: 3 } as const;
  const hers = (silhouettes: string[]): GladiatorLook => ({ key: ID, name: 'Camilla', ...lookFor(FEMALE, ID, silhouettes, null, manifest) });

  it('a woman in armor adds her sheet; a man, a legacy look or a woman without armor never do', () => {
    expect(lookAtlasKeys(manifest, [hers(SET_30)])).toContain('her');
    expect(lookAtlasKeys(manifest, [hers(['sword', 'heavy-armor'])])).toContain('her');
    expect(lookAtlasKeys(manifest, [hers(['sword'])])).not.toContain('her');
    expect(lookAtlasKeys(manifest, [look(SET_30), look(['sword', 'heavy-armor'])])).not.toContain('her');
    const him = { key: ID, name: 'Aster', ...lookFor({ ...FEMALE, body: 'male' }, ID, SET_30, null, manifest) };
    expect(lookAtlasKeys(manifest, [him])).not.toContain('her');
  });

  it('the expedition and the trip camp load her sheet only for her look', () => {
    const expedition = (hero: GladiatorLook) => preloaded(createExpeditionScene(P, { ...sceneDeps, environment: 'woodland', state: () => null, look: hero }).scene);
    expect(expedition(hers(SET_30)).atlases).toContain('her');
    expect(expedition(look(SET_30)).atlases).not.toContain('her');
    const trip = (hero: GladiatorLook) => preloaded(createTripCampScene(P, { ...sceneDeps, vignette: () => null, look: hero, following: true }).scene);
    expect(trip(hers(['sword', 'heavy-armor'])).atlases).toContain('her');
    expect(trip(look(['sword', 'heavy-armor'])).atlases).not.toContain('her');
  });

  it('the home room loads her sheet for a woman in armor awake, never asleep, and draws the shared cut without it', () => {
    const woman = { gladiatorId: ID, appearance: FEMALE, equipmentSilhouettes: SET_30 as never[], looks: { banner: null, pet: null } };
    expect(atlasesFor(woman, false, NOW)).toContain('her');
    expect(atlasesFor(woman, true, NOW)).not.toContain('her');
    // The shared cut (drawn when her sheet did not load) needs the gear atlas instead.
    expect(atlasesFor(woman, false, NOW, 'shared')).toEqual(['gladiators', 'looks']);
    expect(atlasesFor({ ...woman, appearance: { ...FEMALE, body: 'male' } }, false, NOW)).not.toContain('her');
  });
});
