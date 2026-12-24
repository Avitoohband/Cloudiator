import { describe, expect, it } from 'vitest';
import { actorAtlasKeys, gearRecord, isGearLayer, layerAtlas } from '@/game/gear-looks';
import { campAtlasKeys, loadAssetManifest } from '@/game/assets';
import { atlasLayer, equippedWeapon, layersFor, lookFor, sleepLayersFor, spriteLayers } from '@/game/actors';
import type { Appearance } from '@domain/appearance';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';

const manifest = loadAssetManifest();
const camp = manifest.maps.find(m => m.id === 'camp')!;
const look: Appearance = { body: 'male', hair: 'short', skin: 1, hairColor: 2, cloth: 3 };
const fullSet30 = ['sunbreak-blade:30:rare', 'summit-shield:30:rare', 'sunbreak-helm:30:rare', 'summit-plate:30:rare', 'crest-boots:30:rare'];
const heavy10 = CATALOG_V1.items['heavy-armor:10:common'] ? 'heavy-armor:10:common' : Object.keys(CATALOG_V1.items).find(id => id.startsWith('heavy-armor:10:'))!;

describe('level 15-30 gear looks', () => {
  it('camp and replay ids resolve to the same piece', () => {
    expect(layersFor(['skychain-helm'], look)).toEqual(layersFor(['skychain-helm:27:rare'], look));
    expect(layersFor(['skychain-helm'], look)).toContain('gear-skychain-helm');
  });

  it('draws a full level 30 set', () => {
    expect(layersFor(fullSet30, look)).toEqual(['body', 'cloth', 'gear-crest-boots', 'gear-summit-plate', 'gear-sunbreak-helm', 'gear-summit-shield', 'gear-sunbreak-blade', 'held']);
  });

  it('lets a tier coat win the body slot over generic body armor', () => {
    const layers = layersFor([heavy10, 'summit-plate'], look);
    expect(layers).toContain('gear-summit-plate');
    expect(layers).not.toContain('armor-heavy');
    expect(layers).not.toContain('armor-light');
  });

  it('mixes tier and generic pieces slot by slot', () => {
    expect(layersFor(['skychain-helm', 'summit-plate', 'reedwalk-boots'], look))
      .toEqual(['body', 'cloth', 'gear-reedwalk-boots', 'gear-summit-plate', 'gear-skychain-helm', 'held']);
    expect(layersFor([heavy10, 'crest-boots'], look)).toEqual(['body', 'cloth', 'hair', 'armor-heavy', 'accent', 'gear-crest-boots', 'held']);
    const heads = layersFor(['iron-helmet:5:common', 'sunbreak-helm'], look).filter(id => id.startsWith('head-') || id === 'gear-sunbreak-helm');
    expect(heads).toEqual(['gear-sunbreak-helm']);
  });

  it('orders a shield by whose it is', () => {
    expect(layersFor(['sword:1:common', 'bastion-shield'], look).slice(-3)).toEqual(['gear-bastion-shield', 'weapon-sword', 'held']);
    expect(layersFor(['chainward-blade', 'round-shield:5:rare'], look).slice(-3)).toEqual(['gear-chainward-blade', 'offhand-shield', 'held']);
  });

  it('hides any shield with two hands', () => {
    for (const gear of [['skychain-spear', 'bastion-shield'], ['bow:5:common', 'summit-shield'], ['horizon-bow', 'round-shield:1:common']]) {
      const layers = layersFor(gear, look);
      expect(layers.some(id => id.includes('shield')), gear.join()).toBe(false);
    }
  });

  it('keeps the attack pose of a tier weapon', () => {
    expect(equippedWeapon(['skychain-spear:27:rare'])).toBe('spear');
    expect(equippedWeapon(['horizon-bow'])).toBe('bow');
  });

  it('lets a skin replace the tier gear', () => {
    expect(layersFor(['summit-plate'], look, 'yule-night-watch').some(isGearLayer)).toBe(false);
  });

  it('takes tier head, body and boots off in bed', () => {
    const asleep = sleepLayersFor(fullSet30, look);
    for (const id of ['hair', 'gear-summit-shield', 'gear-sunbreak-blade']) expect(asleep).toContain(id);
    for (const id of ['gear-sunbreak-helm', 'gear-summit-plate', 'gear-crest-boots']) expect(asleep).not.toContain(id);
  });

  it('makes scene sprites for gear layers', () => {
    const routine = lookFor(look, 'g1', fullSet30);
    const sprites = spriteLayers(routine);
    for (const id of [...routine.layers, 'hair']) expect(sprites.filter(s => s === id), id).toHaveLength(1);
    expect(sprites.slice(0, 2)).toEqual(['body', 'cloth']);
    expect(sprites.indexOf('hair')).toBeLessThan(sprites.indexOf('gear-sunbreak-helm'));
    expect(sprites).toHaveLength(new Set([...routine.layers, ...routine.sleepLayers]).size);
  });

  it('draws nothing for an unknown template id', () => {
    expect(layersFor(['mystery-plate:40:rare'], look)).toEqual(layersFor([], look));
  });

  it('has a record for every level 15-30 catalog template', () => {
    const items = Object.values(CATALOG_V2.items).filter(item => item.tier >= 15);
    expect(items.length).toBeGreaterThan(0);
    for (const item of items) expect(gearRecord(item.id)?.layer, item.id).toBe(`gear-${item.templateId}`);
  });

  it('finds each layer in its atlas', () => {
    expect(layerAtlas('gear-summit-plate', manifest)).toBe('looks');
    expect(layerAtlas('body', manifest)).toBe('gladiators');
    expect(actorAtlasKeys(manifest)).toEqual(['gladiators', 'looks', 'pets', 'her']);
    expect(campAtlasKeys(manifest, camp)).toContain('looks');
  });

  it('pets-atlas layers resolve to the pets atlas, prefixed or not', () => {
    const g = manifest.actors.gladiator, e = g.skinEquipment;
    expect(layerAtlas('front:costume-weapon-bow', manifest)).toBe('pets');
    const named = [...Object.values(g.weaponSkins.items).map(item => item.layer), ...Object.values(e.replacements), ...Object.values(e.grips),
      ...Object.values(e.sleeves), ...Object.values(e.armed).flatMap(armed => [armed.male, armed.female, armed.sleeve]), ...Object.values(g.dyes.boots.templates)];
    expect(new Set(named).size).toBe(38);
    for (const layer of named) for (const id of [layer, `back:${layer}`, `front:${layer}`]) {
      expect(layerAtlas(id, manifest), id).toBe('pets');
      expect(manifest.atlases.pets.frames[`${atlasLayer(id)}/idle/se/0`], id).toBeDefined();
    }
    // A costume, its head piece and the base gear keep their own atlases, prefixed or not.
    expect(layerAtlas('skin-yule-night-watch', manifest)).toBe('gladiators');
    expect(layerAtlas('skin-yule-night-watch-head', manifest)).toBe('gladiators');
    expect(layerAtlas('front:offhand-shield', manifest)).toBe('gladiators');
    expect(layerAtlas('back:gear-summit-shield', manifest)).toBe('looks');
    expect(atlasLayer('back:skin-firebird-bow')).toBe('skin-firebird-bow');
    expect(atlasLayer('front:grip-hand')).toBe('grip-hand');
    expect(atlasLayer('weapon-sword')).toBe('weapon-sword');
    // Cached per manifest: another manifest resolves through its own records.
    const moved = { ...manifest, actors: { ...manifest.actors, gladiator: { ...g, weaponSkins: { ...g.weaponSkins, atlas: 'elsewhere' } } } };
    expect(layerAtlas('skin-firebird-sword', moved)).toBe('elsewhere');
    expect(layerAtlas('skin-firebird-sword', manifest)).toBe('pets');
  });
});
