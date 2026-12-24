// 2.0.8 (plan Task 5, Review Focus 2 and 5, ruling R5): her sheet (`actors.gladiator.her`, about 37.7 MB decoded) loads only where a
// woman in armor is drawn. The camp leaves it out of its bootstrap and asks for it once, the first time a gladiator it draws wears her
// cut; until it is in (or after it failed, for the rest of the visit) she is drawn in the shared cut, never from a sheet that is not
// there. The portraits, the home room, Arena fighters and party units take her layers from her sheet.
import { describe, expect, it } from 'vitest';
import type { RevealedCombatant } from '@contracts/events';
import type { PublicActor } from '@contracts/reads';
import { CLOTH_COLOURS, HAIRS, HAIR_COLOURS, SKIN_TONES, type Appearance } from '@domain/appearance';
import { lookFor, spriteLayers } from '@/game/actors';
import { campAtlasKeys, loadAssetManifest } from '@/game/assets';
import { fighterLook } from '@/game/battle-stage';
import { createSceneBridge } from '@/game/bridge';
import { campCut, campNeedsHer, campRoutine } from '@/game/camp-looks';
import { createCampScene } from '@/game/camp-scene';
import { NO_EXTRAS } from '@/game/dye-looks';
import { drawnLayer } from '@/game/dye-textures';
import { layerAtlas } from '@/game/gear-looks';
import { lookAtlasKeys } from '@/game/look-art';
import { onDemandAtlases, type AtlasState } from '@/game/on-demand-atlases';
import { partyUnitLook } from '@/game/party-painter';
import { actorLayers } from '@/features/character/look-picker';
import { atlasesFor } from '@/features/homes/HomeRoomArt';
import { worldFixture } from '../fixtures/domain';

const manifest = loadAssetManifest();
const camp = manifest.maps.find(map => map.id === 'camp')!;
const HER = manifest.actors.gladiator.her.atlas;
const SLOT = worldFixture.slotIndex;
const NOW = worldFixture.serverNowMs;
/** The level 30 set by template id (as the camp's projection carries it) and the early heavy set. */
const SET_30 = ['sunbreak-helm', 'summit-plate', 'crest-boots', 'sunbreak-blade', 'summit-shield'];
const HEAVY = ['weapon-sword', 'offhand-shield', 'head-helmet', 'armor-heavy', 'feet-heavy'];
const LIGHT = ['weapon-axe', 'armor-light', 'head-hood'];
const FEMALE: Appearance = { body: 'female', hair: 'long', skin: 1, hairColor: 2, cloth: 3 };
const MALE: Appearance = { body: 'male', hair: 'short', skin: 1, hairColor: 2, cloth: 3 };

const actor = (i: number, overrides: Partial<PublicActor> = {}): PublicActor => ({
  ...worldFixture.actors[0], gladiatorId: `b0000000-0000-4000-8000-${String(i).padStart(12, '0')}`, name: `Gladiator ${i}`,
  location: 'training', appearance: FEMALE, equipmentSilhouettes: SET_30 as PublicActor['equipmentSilhouettes'], ...overrides,
});
const atlasesOf = (layers: readonly string[]) => new Set(layers.map(id => layerAtlas(id, manifest)));
/** Every atlas a routine's sprites draw from, awake and asleep. */
const routineAtlases = (routine: { layers: readonly string[]; sleepLayers: readonly string[] }) => atlasesOf(spriteLayers(routine));

/** A loader whose fetches the test settles by hand. */
function fakeLoader() {
  const loaded = new Set<string>(), fetched: string[] = [], arrived: string[] = [];
  const pending = new Map<string, (added: boolean | null) => void>();
  const loader = onDemandAtlases({
    exists: key => loaded.has(key),
    fetch: (key, settle) => {
      if (!manifest.atlases[key]) return false;
      fetched.push(key);
      pending.set(key, added => { if (added) loaded.add(key); settle(added); });
      return true;
    },
    arrived: key => arrived.push(key),
  });
  return { loader, fetched, arrived, settle: (key: string, added: boolean | null) => pending.get(key)!(added) };
}

describe('her sheet loads only where a woman in armor is drawn (2.0.8)', () => {
  it('the camp does not load her sheet at start', () => {
    expect(campAtlasKeys(manifest, camp)).not.toContain(HER);
    expect(HER).toBe('her');
    // The camp's own preload, with women in armor in its first world: the bootstrap leaves her sheet out.
    const atlases: string[] = [];
    const P = { Scene: class { constructor(_config: unknown) {} }, Loader: { Events: { FILE_LOAD_ERROR: 'loaderror' } } } as unknown as typeof import('phaser');
    const world = { ...worldFixture, actors: [actor(1), actor(2, { equipmentSilhouettes: HEAVY as PublicActor['equipmentSilhouettes'] })] };
    const { scene, handle } = createCampScene(P, { manifest, atlasData: {}, assetBase: '/assets/', world, bridge: createSceneBridge(), now: () => NOW,
      onReady() {}, onError() {} });
    Object.assign(scene, { load: { atlas: (key: string) => atlases.push(key), json() {}, on() {} } });
    (scene as unknown as { preload(): void }).preload();
    handle.dispose();
    expect(atlases).toEqual(expect.arrayContaining(['gladiators', 'looks']));
    expect(atlases).not.toContain(HER);
  });

  it('the camp draws the shared cut until her sheet is in, then hers', () => {
    const woman = actor(1);
    const shared = lookFor(FEMALE, woman.gladiatorId, SET_30, null, manifest, NO_EXTRAS, 'shared');
    for (const sheet of ['absent', 'loading'] as const) {
      const routine = campRoutine(woman, SLOT, manifest, NOW, sheet);
      expect(campCut(sheet), sheet).toBe('shared');
      expect(routine.layers, sheet).toEqual(shared.layers);
      expect(routine.layers, sheet).toContain('body-female');
      expect(routineAtlases(routine).has(HER), sheet).toBe(false);
    }
    const hers = campRoutine(woman, SLOT, manifest, NOW, 'in');
    expect(campCut('in')).toBe('her');
    expect(hers.layers).toEqual(expect.arrayContaining(['her-body', 'her-gear-summit-plate', 'her-gear-sunbreak-helm', 'her-gear-crest-boots']));
    expect(hers.layers).not.toContain('body-female');
    expect(hers.layers.filter(id => id.startsWith('her-')).every(id => layerAtlas(id, manifest) === HER)).toBe(true);
    // Only her look changes when the sheet arrives: her place, activity, timing and colors stay.
    const before = campRoutine(woman, SLOT, manifest, NOW, 'loading');
    const { layers: _a, sleepLayers: _b, dyes: _c, ...rest } = hers;
    const { layers: _d, sleepLayers: _e, dyes: _f, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
    // In a mixed camp, the sheet's arrival changes exactly the looks of the women in armor (the camp redraws only them).
    const crowd = [woman, actor(2, { appearance: MALE }), actor(3, { appearance: null }), actor(4, { equipmentSilhouettes: ['weapon-sword'] }),
      actor(5, { equipmentSilhouettes: HEAVY as PublicActor['equipmentSilhouettes'] }), actor(6, { appearance: MALE, equipmentSilhouettes: HEAVY as PublicActor['equipmentSilhouettes'] })];
    const changed = crowd.filter(a => {
      const [x, y] = (['loading', 'in'] as const).map(sheet => campRoutine(a, SLOT, manifest, NOW, sheet));
      return x.layers.join('+') !== y.layers.join('+') || x.sleepLayers.join('+') !== y.sleepLayers.join('+');
    }).map(a => a.name);
    expect(changed).toEqual(['Gladiator 1', 'Gladiator 5']);
    // The camp asks for the sheet only when someone it draws wears her cut: not for men, women without armor, the away or the resting.
    expect(campNeedsHer(crowd, SLOT, manifest, NOW)).toBe(true);
    expect(campNeedsHer(crowd.filter(a => !['Gladiator 1', 'Gladiator 5'].includes(a.name)), SLOT, manifest, NOW)).toBe(false);
    expect(campNeedsHer([actor(7, { location: 'expedition:woodland' })], SLOT, manifest, NOW)).toBe(false);
    expect(campNeedsHer([actor(8, { resting: true })], SLOT, manifest, NOW)).toBe(false);
    expect(campNeedsHer([actor(9, { equipmentSilhouettes: LIGHT as PublicActor['equipmentSilhouettes'], location: 'rest' })], SLOT, manifest, NOW)).toBe(true);
  });

  it('a failed sheet keeps the shared cut', () => {
    const { loader, fetched, arrived, settle } = fakeLoader();
    expect(loader.state(HER)).toBe('absent');
    expect(loader.ready(HER)).toBe(false);
    expect(loader.state(HER)).toBe('loading');
    settle(HER, false);
    expect(loader.state(HER)).toBe('failed');
    // Failed stays failed for the visit: never asked again, and she keeps the shared cut.
    for (let i = 0; i < 5; i += 1) expect(loader.ready(HER)).toBe(false);
    expect(fetched).toEqual([HER]);
    expect(arrived).toEqual([]);
    const woman = actor(1, { equipmentSilhouettes: HEAVY as PublicActor['equipmentSilhouettes'] });
    const routine = campRoutine(woman, SLOT, manifest, NOW, loader.state(HER));
    expect(routine.layers).toEqual(lookFor(FEMALE, woman.gladiatorId, HEAVY, null, manifest, NO_EXTRAS, 'shared').layers);
    expect(routine.layers).toEqual(expect.arrayContaining(['body-female', 'armor-heavy', 'head-helmet']));
    expect(routineAtlases(routine).has(HER)).toBe(false);
    // A scene gone before the image came forgets the load (a new camp asks again); an unknown atlas is never asked for.
    const other = fakeLoader();
    other.loader.ready(HER);
    other.settle(HER, null);
    expect(other.loader.state(HER)).toBe('absent');
    expect(other.loader.ready('no-such-atlas')).toBe(false);
    expect(other.loader.state('no-such-atlas')).toBe('absent');
    expect(other.fetched).toEqual([HER]);
  });

  it('one sheet for a full camp', () => {
    const sets = [SET_30, HEAVY, LIGHT, ['silt-hood', 'ford-coat', 'reedwalk-boots', 'weapon-spear'], ['cistern-helm', 'armor-light', 'weapon-bow']];
    const women = Array.from({ length: 40 }, (_, i) => actor(i, {
      location: (['training', 'rest', 'arena', 'camp'] as const)[i % 4],
      appearance: { body: 'female', hair: HAIRS[i % HAIRS.length], skin: i % SKIN_TONES.length, hairColor: i % HAIR_COLOURS.length, cloth: i % CLOTH_COLOURS.length },
      equipmentSilhouettes: sets[i % sets.length] as PublicActor['equipmentSilhouettes'],
    }));
    expect(campNeedsHer(women, SLOT, manifest, NOW)).toBe(true);
    // Each of the forty asks; the sheet is fetched once.
    const { loader, fetched, arrived, settle } = fakeLoader();
    for (let round = 0; round < 3; round += 1) for (const _ of women) loader.ready(HER);
    expect(fetched).toEqual([HER]);
    settle(HER, true);
    expect(arrived).toEqual([HER]);
    const state: AtlasState = loader.state(HER);
    expect(state).toBe('in');
    const routines = women.map(woman => campRoutine(woman, SLOT, manifest, NOW, state));
    expect(routines.every(routine => routineAtlases(routine).has(HER))).toBe(true);
    // One `her` atlas key for all forty, and no texture of anyone's own: every undyed layer draws from its atlas's one texture.
    const keys = new Set(routines.flatMap(routine => [...routineAtlases(routine)]));
    expect([...keys].sort()).toEqual(['gladiators', 'her', 'looks']);
    expect(lookAtlasKeys(manifest, routines).filter(key => key === HER)).toEqual([HER]);
    const scene = { textures: { exists: () => true } } as unknown as Parameters<typeof drawnLayer>[0];
    const textures = new Set(routines.flatMap(routine => spriteLayers(routine).map(id => drawnLayer(scene, manifest, id, routine.dyes, null).texture)));
    expect([...textures].sort()).toEqual(['gladiators', 'her', 'looks']);
  });

  it('portraits, the home room, Arena fighters and party units use her sheet for her looks', () => {
    const id = 'c0000000-0000-4000-8000-000000000001';
    for (const [appearance, hers] of [[FEMALE, true], [MALE, false], [null, false]] as const) {
      const who = appearance?.body ?? 'legacy';
      // The profile card's portrait, the fitting room and the Showoff card.
      const portrait = actorLayers(appearance, id, SET_30);
      expect(portrait.some(layer => layer.atlas === HER), `portrait ${who}`).toBe(hers);
      expect(portrait.filter(layer => layer.atlas === HER).every(layer => layer.id.startsWith('her-')), `portrait ${who}`).toBe(true);
      expect(actorLayers(appearance, id, SET_30, null, NO_EXTRAS, 'shared').some(layer => layer.atlas === HER), `shared portrait ${who}`).toBe(false);
      // The home room: a visitor in armor needs her sheet; asleep, her armor is off.
      const home = { gladiatorId: id, appearance, equipmentSilhouettes: SET_30 as PublicActor['equipmentSilhouettes'], looks: { banner: null, pet: null } };
      expect(atlasesFor(home, false, NOW).includes(HER), `home ${who}`).toBe(hers);
      expect(atlasesFor(home, true, NOW)).not.toContain(HER);
      // An Arena fighter (and a replay's) by her look.
      const p: RevealedCombatant = { id, gladiatorId: id, name: 'Camilla', classId: 'duelist', stance: 'balanced',
        attributes: { strength: 5, agility: 5, vitality: 5, endurance: 5, precision: 5 }, maxHealth: 100, initialHealth: 100, armor: 0, weaponDamage: 6,
        attackIntervalMs: 1000, efficiencyBasisPoints: 10_000, equipmentSilhouettes: SET_30 };
      const fighter = fighterLook(p, manifest, new Map([[id, appearance]]), NOW);
      expect(fighter.layers.some(layer => layer.atlas === HER), `fighter ${who}`).toBe(hers);
      expect(fighter.layers.every(layer => layer.atlas === layerAtlas(layer.id, manifest)), `fighter ${who}`).toBe(true);
      // A party unit in a dungeon or raid.
      const unit = { id, role: 'gladiator' as const, gladiatorId: id, appearance, skin: null, silhouettes: SET_30 };
      const party = partyUnitLook(unit, manifest, NOW);
      expect(atlasesOf(party.layers).has(HER), `party ${who}`).toBe(hers);
      expect(lookAtlasKeys(manifest, [party]).includes(HER), `party ${who}`).toBe(hers);
      expect(atlasesOf(partyUnitLook(unit, manifest, NOW, 'shared').layers).has(HER), `shared party ${who}`).toBe(false);
    }
  });
});
