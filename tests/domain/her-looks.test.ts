// 2.0.8: a female body draws her own cut of every armor. The golden (tests/fixtures/looks-2-0-7.json) is `layersFor` and
// `sleepLayersFor` as 2.0.7 drew them, written before the change: men and the shared cut must still draw exactly that.
import { describe, expect, it } from 'vitest';
import type { Appearance, HairId } from '@domain/appearance';
import { herNeeded, layersFor, layerTintKey, lookFor, sleepLayersFor } from '@/game/actors';
import { loadAssetManifest } from '@/game/assets';
import { NO_EXTRAS, type ActiveExtras } from '@/game/dye-looks';
import { layerAtlas } from '@/game/gear-looks';
import { lookAtlasKeys } from '@/game/look-art';
import golden from '../fixtures/looks-2-0-7.json' with { type: 'json' };

const manifest = loadAssetManifest();
const ID = 'a0000000-0000-4000-8000-000000000001';
const female = (hair: HairId = 'short'): Appearance => ({ body: 'female', hair, skin: 0, hairColor: 0, cloth: 0 });
const male: Appearance = { ...female(), body: 'male' };
const dyed: ActiveExtras = { ...NO_EXTRAS, armorDye: 'gold' };
const HEAVY = ['iron-helmet', 'heavy-armor', 'heavy-boots'];

describe('his looks and her shared cut equal 2.0.7', () => {
  const appearances = Object.entries(golden.appearances as Record<string, Appearance | null>);
  const extras = Object.values(golden.extras as Record<string, { skin: string | null; extras: ActiveExtras }>);
  const cases = golden.cases as unknown as Record<string, [number, number][]>;

  it('draws every golden case the same, awake and asleep', () => {
    let checked = 0;
    for (const [name, silhouettes] of Object.entries(golden.gear as Record<string, string[]>)) {
      appearances.forEach(([who, appearance], a) => extras.forEach((e, x) => {
        const [then, asleep] = cases[name][a * extras.length + x].map(at => golden.looks[at]);
        // 2.1: the redrawn Ronin wears its straw hat over the hair (the golden predates it); asleep the hat comes off.
        const awake = e.skin === 'ashroad-ronin' ? then.replace(/ held$/, ' skin-ashroad-ronin-head held') : then;
        const at = `${name} / ${who} / ${x}`;
        const woman = appearance?.body === 'female';
        expect(layersFor(silhouettes, appearance, e.skin, e.extras, woman ? 'shared' : 'her').join(' '), at).toBe(awake);
        if (!woman) expect(layersFor(silhouettes, appearance, e.skin, e.extras, 'shared').join(' '), at).toBe(awake);
        // A sleeper wears no head, body or feet pieces, so both cuts sleep the same.
        for (const cut of ['her', 'shared'] as const) expect(sleepLayersFor(silhouettes, appearance, e.skin, e.extras, cut).join(' '), at).toBe(asleep);
        checked += 1;
      }));
    }
    expect(checked).toBe(Object.keys(golden.gear).length * 6 * 4);
    expect(checked).toBeGreaterThan(1900);
  });
});

describe('her cut', () => {
  it('her heavy set', () => {
    expect(layersFor(['iron-helmet', 'heavy-armor'], female('long')))
      .toEqual(['her-body', 'her-armor-heavy', 'her-skirt', 'her-helm-hair-long', 'her-head-helmet', 'her-head-helmet-crest', 'held']);
  });

  it('her level 30 set', () => {
    expect(layersFor(['sunbreak-helm', 'summit-plate', 'crest-boots'], female()))
      .toEqual(['her-body', 'her-gear-crest-boots', 'her-gear-summit-plate', 'her-helm-hair', 'her-gear-sunbreak-helm', 'held']);
  });

  it('her hood alone keeps her clothes', () => {
    expect(layersFor(['leather-hood'], female('ponytail')))
      .toEqual(['body-female', 'cloth-female', 'accent', 'her-helm-hair-ponytail', 'her-head-hood', 'held']);
  });

  it('her boots alone', () => {
    expect(layersFor(['reedwalk-boots'], female()))
      .toEqual(['her-body', 'her-cloth', 'hair', 'her-gear-reedwalk-boots', 'accent', 'held']);
  });

  it('her coat alone', () => {
    expect(layersFor(['ford-coat'], female())).toEqual(['her-body', 'hair', 'her-gear-ford-coat', 'held']);
  });

  it('her tier boots go over her early armor', () => {
    expect(layersFor(['light-armor', 'reedwalk-boots'], female()))
      .toEqual(['her-body', 'hair', 'her-armor-light', 'her-skirt', 'her-gear-reedwalk-boots', 'held']);
  });

  it('mixed pieces', () => {
    expect(layersFor(['cistern-helm', 'light-armor'], female('long')))
      .toEqual(['her-body', 'her-armor-light', 'her-skirt', 'her-helm-hair-long', 'her-gear-cistern-helm', 'held']);
  });

  it('bald under a helmet shows no hair', () => {
    expect(layersFor(HEAVY, female('bald'))).toEqual(['her-body', 'her-armor-heavy', 'her-skirt', 'her-head-helmet', 'her-head-helmet-crest', 'held']);
  });

  it('dye boots and weapons draw the shared layer', () => {
    expect(layersFor(['sword', 'round-shield', 'heavy-armor', 'feet-heavy'], female(), null, dyed))
      .toEqual(['her-fill-weapon-sword', 'her-fill-offhand-shield', 'her-body', 'hair', 'her-armor-heavy', 'her-skirt', 'dye-boots-heavy',
        'weapon-sword', 'offhand-shield', 'held']);
  });

  it('her fills go under her body, one for each weapon, shield or bow she draws (Task 15)', () => {
    expect(layersFor(['summit-plate', 'sunbreak-blade', 'summit-shield'], female()))
      .toEqual(['her-fill-gear-summit-shield', 'her-fill-gear-sunbreak-blade', 'her-body', 'hair', 'her-gear-summit-plate',
        'gear-summit-shield', 'gear-sunbreak-blade', 'held']);
    // A worn weapon skin draws its own layer, and so its own fill.
    expect(layersFor(['bow', 'crest-boots'], female(), null, { ...NO_EXTRAS, weaponSkin: 'firebird-bow' }))
      .toEqual(['her-fill-skin-firebird-bow', 'her-body', 'her-cloth', 'hair', 'her-gear-crest-boots', 'accent', 'skin-firebird-bow', 'held']);
    // A two-handed weapon hides the shield, and its fill goes with it.
    expect(layersFor(['spear', 'round-shield', ...HEAVY], female()).filter(id => id.startsWith('her-fill-'))).toEqual(['her-fill-weapon-spear']);
    // No fill where her body is not drawn: the shared base, the shared cut, him, the legacy look, a full-body skin, and asleep.
    const none = (layers: string[]) => layers.filter(id => id.startsWith('her-fill-'));
    expect(none(layersFor(['sword', 'round-shield', 'leather-hood'], female()))).toEqual([]);
    expect(none(layersFor(['sword', 'round-shield'], female()))).toEqual([]);
    expect(none(layersFor(['sword', 'round-shield', ...HEAVY], female(), null, NO_EXTRAS, 'shared'))).toEqual([]);
    expect(none(layersFor(['sword', 'round-shield', ...HEAVY], male))).toEqual([]);
    expect(none(layersFor(['sword', 'round-shield', ...HEAVY], null))).toEqual([]);
    expect(none(layersFor(['sword', ...HEAVY], female(), 'ashroad-ronin', { ...NO_EXTRAS, showWeapon: true }))).toEqual([]);
    expect(none(sleepLayersFor(['sword', 'round-shield', ...HEAVY], female()))).toEqual([]);
  });

  it('every weapon, shield and bow has its fill on her sheet', () => {
    const { her } = manifest.actors.gladiator;
    const gear = [
      'weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow', 'offhand-shield',
      ...Object.values(manifest.actors.gladiator.gear!.templates).filter(t => t.slot === 'weapon' || t.slot === 'offHand').map(t => t.layer),
      ...Object.values(manifest.actors.gladiator.weaponSkins.items).map(s => s.layer),
    ];
    expect(gear).toHaveLength(38);
    expect(her.fills).toEqual(Object.fromEntries(gear.map(id => [id, `her-fill-${id}`])));
    for (const fill of Object.values(her.fills)) {
      expect(her.layers, fill).toContainEqual({ id: fill });
      expect(layerAtlas(fill, manifest), fill).toBe('her');
      expect(layerTintKey(fill, {}), fill).toBeNull();
    }
  });

  it('a full-body skin draws no her layer', () => {
    for (const extras of [NO_EXTRAS, { ...NO_EXTRAS, showWeapon: true, showShield: true }]) {
      expect(layersFor(['sword', ...HEAVY], female(), 'ashroad-ronin', extras).filter(id => id.includes('her-'))).toEqual([]);
      expect(herNeeded(['sword', ...HEAVY], female(), 'ashroad-ronin', extras)).toBe(false);
    }
  });

  it('herNeeded only for a woman in armor', () => {
    for (const silhouette of ['heavy-armor', 'leather-hood', 'feet-light', 'reedwalk-boots', 'ford-coat']) {
      expect(herNeeded([silhouette], female()), silhouette).toBe(silhouette !== 'feet-light');
      expect(herNeeded([silhouette], male), silhouette).toBe(false);
      expect(herNeeded([silhouette], null), silhouette).toBe(false);
    }
    expect(herNeeded(['sword', 'round-shield'], female())).toBe(false);
  });
});

describe('her tints and atlas', () => {
  it('her tints', () => {
    const tint = (id: string) => layerTintKey(id, {});
    expect(tint('her-body')).toBe('skin');
    expect(tint('her-cloth')).toBe('cloth');
    expect(tint('her-skirt')).toBe('cloth');
    for (const id of ['her-helm-hair', 'her-helm-hair-long', 'her-helm-hair-ponytail']) expect(tint(id), id).toBe('hair');
    expect(tint('her-head-helmet-crest')).toBe(tint('head-helmet-crest'));
    expect(tint('her-head-helmet-crest')).toBe('cloth');
    expect(tint('her-armor-heavy')).toBeNull();
    expect(tint('her-gear-summit-plate')).toBeNull();
  });

  it('her atlas', () => {
    for (const { id } of manifest.actors.gladiator.her.layers) expect(layerAtlas(id, manifest), id).toBe('her');
    const keys = (appearance: Appearance | null, silhouettes: string[]) =>
      lookAtlasKeys(manifest, [lookFor(appearance, ID, silhouettes, null, manifest)]);
    expect(layerAtlas('her-gear-summit-plate', manifest)).toBe('her');
    expect(keys(female(), ['summit-plate'])).toContain('her');
    expect(keys(female(), HEAVY)).toContain('her');
    expect(keys(female(), ['sword'])).not.toContain('her');
    expect(keys(male, HEAVY)).not.toContain('her');
    expect(keys(null, HEAVY)).not.toContain('her');
  });

  it('a running dye reaches her pieces', () => {
    const { dyes } = lookFor(female(), ID, ['ford-coat'], null, manifest, dyed);
    // (The sleeper's sash is dyed too: she takes the coat off in bed.)
    expect(dyes).toEqual({ 'her-gear-ford-coat': 'gold', accent: 'gold' });
    expect(layerTintKey('her-head-helmet-crest', { 'her-head-helmet-crest': 'gold' })).toBeNull();
  });
});
