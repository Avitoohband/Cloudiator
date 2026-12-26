// 2.0.4 weapon skins and dyes: which layers draw (Task 7). The eyes order over a full-body skin is checked against the
// reviewed compositor `assets/source/tools/skin-review.mjs` (the sheets Codex reviewed), cell by cell.
import { describe, expect, it } from 'vitest';
import type { PublicActor, WornExtras } from '@contracts/reads';
import { BODIES, type Appearance } from '@domain/appearance';
import { loadAssetManifest } from '@/game/assets';
import { atlasLayer, equippedWeapon, eyeShownLayers, layerTintKey, layersFor, lookFor, planActorRoutine, shownLayers, SLEEP_HIDDEN_LAYERS, sleepLayersFor, spriteLayers, visibleLayers } from '@/game/actors';
import { activeExtras, DYE_RECHECK_MS, dyeWait, nextDyeEndMs, NO_EXTRAS, type ActiveExtras } from '@/game/dye-looks';
import { PixelCanvas } from '../../assets/source/tools/canvas.mjs';
import { reviewSkins } from '../../assets/source/tools/skin-review.mjs';

const manifest = loadAssetManifest();
const g = manifest.actors.gladiator;
const SLOT = 373_248;
const NOW = 1_800_000_000_000;
const chosen = (body: Appearance['body'], hair: Appearance['hair']): Appearance => ({ body, hair, skin: 1, hairColor: 2, cloth: 3 });
const male = chosen('male', 'short');
const extras = (patch: Partial<ActiveExtras> = {}): ActiveExtras => ({ ...NO_EXTRAS, ...patch });
const fullSet30 = ['sunbreak-blade:30:rare', 'summit-shield:30:rare', 'sunbreak-helm:30:rare', 'summit-plate:30:rare', 'crest-boots:30:rare'];
/** The layers a frame shows, as `<atlas layer>/<frame>`. */
const drawn = (layers: readonly string[], frame: string) => {
  const shown = eyeShownLayers(layers, frame);
  return layers.filter(id => shown.has(id)).map(id => `${atlasLayer(id)}/${frame}`);
};
const actor = (overrides: Partial<PublicActor> = {}): PublicActor => ({
  gladiatorId: '00000000-0000-4000-8000-000000000007', name: 'Gladiator 7', classId: 'duelist',
  equipmentSilhouettes: ['weapon-sword', 'armor-heavy', 'feet-heavy'], appearance: male, league: 'bronze', level: 1, phase: 'morning',
  location: 'training', activityId: 'activity-7', activityStatus: 'active', startsAtMs: 1, endsAtMs: 2, visibleStage: null, resting: false, ...overrides,
});

describe('weapon skins on the regular look', () => {
  it('a sword skin replaces a sword, regular or tier, and nothing else', () => {
    const sword = extras({ weaponSkin: 'firebird-sword' });
    const regular = layersFor(['sword'], male, null, sword);
    expect(regular).toContain('skin-firebird-sword');
    expect(regular).not.toContain('weapon-sword');
    expect(regular).toEqual(layersFor(['sword'], male).map(id => id === 'weapon-sword' ? 'skin-firebird-sword' : id));
    expect(layersFor(['sword:1:common', 'round-shield:1:common'], male, null, sword))
      .toEqual(['body', 'cloth', 'hair', 'accent', 'skin-firebird-sword', 'offhand-shield', 'held']);
    expect(layersFor(['weapon-sword'], male, null, sword)).toContain('skin-firebird-sword');
    // A tier sword (sunbreak-blade) takes the skin in its own place, before nothing else changes.
    expect(layersFor(fullSet30, male, null, sword)).toEqual(layersFor(fullSet30, male).map(id => id === 'gear-sunbreak-blade' ? 'skin-firebird-sword' : id));
    // Another kind, or no weapon at all, draws exactly as today.
    for (const set of [['axe'], ['spear'], ['bow'], ['horizon-bow'], ['slatewater-axe', 'round-shield'], [], ['round-shield'], ['heavy-armor', 'iron-helmet']]) {
      expect(layersFor(set, male, null, sword), set.join()).toEqual(layersFor(set, male));
    }
    // Every skin matches its own kind only.
    for (const [id, item] of Object.entries(g.weaponSkins.items)) {
      const worn = extras({ weaponSkin: id as ActiveExtras['weaponSkin'] });
      for (const kind of ['sword', 'axe', 'spear', 'bow']) {
        const layers = layersFor([`weapon-${kind}`], male, null, worn);
        expect(layers.includes(item.layer), `${id} on ${kind}`).toBe(kind === item.kind);
        expect(layers.includes(`weapon-${kind}`), `${id} on ${kind}`).toBe(kind !== item.kind);
      }
    }
  });

  it('switching to an axe shows the regular axe with the weapon dye, and back to the sword shows the skin', () => {
    // Review Focus 3: one look (sword skin, gold weapon dye), the equipment changes underneath it.
    const worn = extras({ weaponSkin: 'firebird-sword', weaponDye: 'gold' });
    const axe = lookFor(male, 'g', ['axe', 'round-shield'], null, manifest, worn);
    expect(axe.layers).toEqual(['body', 'cloth', 'hair', 'accent', 'weapon-axe', 'offhand-shield', 'held']);
    expect(axe.dyes).toEqual({ 'weapon-axe': 'gold' });
    const bow = lookFor(male, 'g', ['bow', 'round-shield'], null, manifest, worn);
    expect(bow.layers).toEqual(['body', 'cloth', 'hair', 'accent', 'weapon-bow', 'held']);
    expect(bow.dyes).toEqual({ 'weapon-bow': 'gold' });
    const spear = lookFor(male, 'g', ['canal-pike', 'bastion-shield'], null, manifest, worn);
    expect(spear.layers).toEqual(['body', 'cloth', 'hair', 'accent', 'gear-canal-pike', 'held']);
    expect(spear.dyes).toEqual({ 'gear-canal-pike': 'gold' });
    const back = lookFor(male, 'g', ['sword', 'round-shield'], null, manifest, worn);
    expect(back.layers).toEqual(['body', 'cloth', 'hair', 'accent', 'skin-firebird-sword', 'offhand-shield', 'held']);
    expect(back.dyes).toEqual({});
    // The attack pose still follows the equipment.
    expect(equippedWeapon(['axe', 'round-shield'])).toBe('axe');
    expect(equippedWeapon(['sword', 'round-shield'])).toBe('sword');
  });

  it('a two-handed weapon still hides the shield with a skin or eyes', () => {
    const spearSkin = extras({ weaponSkin: 'frostglass-spear', showWeapon: true, showShield: true, armorDye: 'gold' });
    for (const set of [['spear', 'round-shield'], ['skychain-spear', 'bastion-shield'], ['bow', 'summit-shield'], ['horizon-bow', 'round-shield'], ['weapon-spear', 'offhand-shield']]) {
      for (const skin of [null, 'yule-night-watch', 'bellgrove-guardian']) {
        const layers = layersFor(set, male, skin, spearSkin).map(atlasLayer);
        expect(layers.some(id => id.includes('shield')), `${set.join()} ${skin}`).toBe(false);
        expect(lookFor(male, 'g', set, skin, manifest, spearSkin).layers.map(atlasLayer).some(id => id.includes('shield'))).toBe(false);
      }
    }
    expect(layersFor(['spear', 'round-shield'], male, null, spearSkin)).toContain('skin-frostglass-spear');
    expect(layersFor(['spear', 'round-shield'], male, 'yule-night-watch', spearSkin)).toContain('front:skin-frostglass-spear');
    // The shield eye alone (weapon hidden) does not bring the shield back under a two-handed weapon.
    expect(layersFor(['spear', 'round-shield'], male, 'bellgrove-guardian', extras({ showShield: true })).some(id => id.includes('shield'))).toBe(false);
    // A one-handed weapon keeps it.
    expect(layersFor(['sword', 'round-shield'], male, 'bellgrove-guardian', extras({ showShield: true }))).toContain('front:costume-offhand-shield');
  });
});

describe('dyes', () => {
  it('the weapon dye never colors a weapon skin', () => {
    for (const item of Object.values(g.weaponSkins.items)) expect(g.dyes.layers).not.toHaveProperty(item.layer);
    const worn = extras({ weaponSkin: 'firebird-sword', weaponDye: 'crimson', armorDye: 'gold', showWeapon: true, showShield: true });
    for (const skin of [null, 'yule-night-watch']) {
      const { layers, dyes } = lookFor(male, 'g', ['sword', 'round-shield'], skin, manifest, worn);
      expect(layers.map(atlasLayer)).toContain('skin-firebird-sword');
      expect(dyes['skin-firebird-sword']).toBeUndefined();
      expect(Object.values(dyes)).not.toContain('crimson');
    }
    // The same color on a regular weapon does dye it.
    expect(lookFor(male, 'g', ['axe'], null, manifest, worn).dyes).toEqual({ accent: 'gold', 'weapon-axe': 'crimson' });
  });

  it('the armor dye colors head, body, boots and shield, and adds dye boots over generic boots', () => {
    const gold = extras({ armorDye: 'gold' });
    const expected = ['body', 'cloth', 'armor-heavy', 'dye-boots-heavy', 'accent', 'head-helmet', 'head-helmet-crest', 'weapon-sword', 'offhand-shield', 'held'];
    const armored = { 'armor-heavy': 'gold', 'dye-boots-heavy': 'gold', accent: 'gold', 'head-helmet': 'gold', 'head-helmet-crest': 'gold', 'offhand-shield': 'gold' };
    for (const set of [['heavy-armor', 'heavy-boots', 'iron-helmet', 'round-shield', 'sword'],
      ['heavy-armor:10:common', 'heavy-boots:5:rare', 'iron-helmet:5:common', 'round-shield:1:common', 'sword:1:common'],
      ['armor-heavy', 'feet-heavy', 'head-helmet', 'offhand-shield', 'weapon-sword']]) {
      const look = lookFor(male, 'g', set, null, manifest, gold);
      expect(look.layers, set.join()).toEqual(expected);
      expect(look.dyes, set.join()).toEqual(armored);
      // Without a dye the boots have no layer, as today.
      expect(lookFor(male, 'g', set, null, manifest).layers).toEqual(expected.filter(id => id !== 'dye-boots-heavy'));
      // Boots come off in bed.
      const asleep = sleepLayersFor(set, male, null, gold);
      expect(asleep).not.toContain('dye-boots-heavy');
      expect(asleep).toContain('hair');
    }
    expect([...SLEEP_HIDDEN_LAYERS]).toEqual(expect.arrayContaining(['dye-boots-light', 'dye-boots-heavy']));
    expect(layersFor(['light-armor', 'feet-light'], male, null, gold)).toEqual(['body', 'cloth', 'hair', 'armor-light', 'dye-boots-light', 'accent', 'held']);
    expect(layersFor(['light-boots:1:common'], male, null, gold)).toEqual(['body', 'cloth', 'hair', 'dye-boots-light', 'accent', 'held']);
    // Before a tier coat, which draws no accent.
    expect(layersFor(['summit-plate', 'heavy-boots'], male, null, gold)).toEqual(['body', 'cloth', 'hair', 'dye-boots-heavy', 'gear-summit-plate', 'held']);
    // Tier boots keep their own layer, dyed; no dye boots.
    const tierFeet = lookFor(male, 'g', ['heavy-armor', 'crest-boots'], null, manifest, gold);
    expect(tierFeet.layers).toEqual(['body', 'cloth', 'hair', 'armor-heavy', 'accent', 'gear-crest-boots', 'held']);
    expect(tierFeet.dyes).toEqual({ 'armor-heavy': 'gold', accent: 'gold', 'gear-crest-boots': 'gold' });
    // A full level 30 set: every armor piece and the shield, not the weapon. In bed the coat comes off and the accent shows,
    // dyed too (the colors cover both looks).
    const set30 = lookFor(male, 'g', fullSet30, null, manifest, gold);
    expect(set30.dyes).toEqual({ 'gear-crest-boots': 'gold', 'gear-summit-plate': 'gold', 'gear-sunbreak-helm': 'gold', 'gear-summit-shield': 'gold', accent: 'gold' });
    expect(set30.layers).not.toContain('accent');
    expect(set30.sleepLayers).toContain('accent');
    // The two dyes are independent.
    expect(lookFor(male, 'g', fullSet30, null, manifest, extras({ weaponDye: 'jade' })).dyes).toEqual({ 'gear-sunbreak-blade': 'jade' });
  });

  it('a dyed layer takes no tint and a grip takes the skin tint', () => {
    expect(layerTintKey('accent', {})).toBe('cloth');
    expect(layerTintKey('accent', { accent: 'gold' })).toBeNull();
    expect(layerTintKey('head-helmet-crest', {})).toBe('cloth');
    expect(layerTintKey('head-helmet-crest', { 'head-helmet-crest': 'black' })).toBeNull();
    expect(layerTintKey('body-female', {})).toBe('skin');
    expect(layerTintKey('cloth', {})).toBe('cloth');
    expect(layerTintKey('hair-long', {})).toBe('hair');
    expect(layerTintKey('armor-heavy', {})).toBeNull();
    for (const grip of ['grip-hand', 'grip-bow', 'front:grip-hand', 'back:grip-bow']) expect(layerTintKey(grip, {}), grip).toBe('skin');
    for (const id of ['skin-firebird-sword', 'front:sleeve-yule-night-watch', 'belt-yule-night-watch', 'gear-summit-plate', 'skin-yule-night-watch']) {
      expect(layerTintKey(id, {}), id).toBeNull();
    }
    expect(layerTintKey('front:costume-weapon-sword', { 'costume-weapon-sword': 'gold' })).toBeNull();
    const look = lookFor(male, 'g', ['heavy-armor', 'heavy-boots', 'iron-helmet', 'round-shield', 'sword'], null, manifest, extras({ armorDye: 'gold' }));
    for (const id of look.layers) if (look.dyes[atlasLayer(id)]) expect(layerTintKey(id, look.dyes), id).toBeNull();
    expect(layerTintKey('cloth', look.dyes)).toBe('cloth');
  });

  it('a dye stops at its end: endsAtMs equal to now is ended', () => {
    // Review Focus 5.
    const looks: WornExtras = { weaponSkin: 'firebird-sword', armorDye: { color: 'gold', endsAtMs: NOW }, weaponDye: { color: 'jade', endsAtMs: NOW + 1 }, showWeapon: true, showShield: false };
    expect(activeExtras(looks, NOW - 1)).toEqual({ weaponSkin: 'firebird-sword', armorDye: 'gold', weaponDye: 'jade', showWeapon: true, showShield: false });
    expect(activeExtras(looks, NOW)).toEqual({ weaponSkin: 'firebird-sword', armorDye: null, weaponDye: 'jade', showWeapon: true, showShield: false });
    expect(activeExtras(looks, NOW + 1)).toEqual({ weaponSkin: 'firebird-sword', armorDye: null, weaponDye: null, showWeapon: true, showShield: false });
    expect(activeExtras(undefined, NOW)).toEqual(NO_EXTRAS);
    expect(activeExtras({}, NOW)).toEqual(NO_EXTRAS);
    expect(NO_EXTRAS).toEqual({ weaponSkin: null, armorDye: null, weaponDye: null, showWeapon: false, showShield: false });
    // An unknown skin or color, or a bad end, draws nothing.
    expect(activeExtras({ weaponSkin: 'mystery' as never, armorDye: { color: 'pink' as never, endsAtMs: NOW + 5 }, weaponDye: { color: 'gold', endsAtMs: Number.NaN } }, NOW)).toEqual(NO_EXTRAS);
    // The camp plan stops drawing it at that moment.
    const worn = actor({ looks: { banner: null, pet: null, skin: null, armorDye: { color: 'gold', endsAtMs: NOW } } });
    const before = planActorRoutine(worn, SLOT, manifest, NOW - 1);
    expect(before.layers).toEqual(['body', 'cloth', 'hair', 'armor-heavy', 'dye-boots-heavy', 'accent', 'weapon-sword', 'held']);
    expect(before.dyes).toEqual({ 'armor-heavy': 'gold', 'dye-boots-heavy': 'gold', accent: 'gold' });
    const after = planActorRoutine(worn, SLOT, manifest, NOW);
    expect(after.dyes).toEqual({});
    expect(after.layers).toEqual(planActorRoutine(actor(), SLOT, manifest, NOW).layers);
    // A Ludus Nimbus bot wears no extras, as it wears no skin.
    expect(planActorRoutine({ ...worn, botTeam: 'ludus-nimbus' }, SLOT, manifest, NOW - 1).dyes).toEqual({});
  });

  it('dyeWait caps a 30-day wait at an hour', () => {
    expect(DYE_RECHECK_MS).toBe(3_600_000);
    expect(dyeWait(NOW + 2_592_000_000, NOW)).toBe(3_600_000);
    expect(dyeWait(NOW + 5_000, NOW)).toBe(5_000);
    expect(dyeWait(NOW + DYE_RECHECK_MS, NOW)).toBe(DYE_RECHECK_MS);
    expect(dyeWait(null, NOW)).toBeNull();
    // A stale end asks for a re-plan at once, never a negative wait.
    expect(dyeWait(NOW - 10, NOW)).toBe(0);
  });

  it('nextDyeEndMs picks the earliest future end across actors', () => {
    expect(nextDyeEndMs([
      undefined,
      { armorDye: { color: 'gold', endsAtMs: NOW + 900 } },
      { weaponDye: { color: 'jade', endsAtMs: NOW + 300 }, armorDye: { color: 'blue', endsAtMs: NOW } },
      { armorDye: null, weaponDye: null, weaponSkin: 'firebird-axe' },
    ], NOW)).toBe(NOW + 300);
    // An ended dye is not a future end.
    expect(nextDyeEndMs([{ armorDye: { color: 'gold', endsAtMs: NOW } }, { weaponDye: { color: 'gold', endsAtMs: NOW - 1 } }], NOW)).toBeNull();
    expect(nextDyeEndMs([], NOW)).toBeNull();
    expect(nextDyeEndMs([{ weaponDye: { color: 'pink' as never, endsAtMs: NOW + 1 } }], NOW)).toBeNull();
  });
});

describe('equipment eyes over a full-body skin', () => {
  it('a full-body skin draws no gear without eyes', () => {
    const all = extras({ weaponSkin: 'firebird-sword', armorDye: 'gold', weaponDye: 'jade' });
    const gear = ['sword', 'round-shield', 'heavy-armor', 'heavy-boots', 'iron-helmet'];
    for (const skin of Object.keys(g.skinLayers)) for (const body of BODIES) {
      const look = chosen(body, 'long');
      const worn = lookFor(look, 'g', gear, skin, manifest, all);
      expect(worn, `${skin} ${body}`).toEqual(lookFor(look, 'g', gear, skin, manifest));
      expect(worn.dyes).toEqual({});
      // No gear at all: the same layers as with nothing equipped.
      expect(worn.layers).toEqual(layersFor([], look, skin));
    }
  });

  it('eyes put the weapon and shield over a full-body skin in the handoff order', () => {
    const both = extras({ showWeapon: true, showShield: true });
    expect(layersFor(['sword', 'round-shield'], male, 'yule-night-watch', both)).toEqual([
      'back:costume-offhand-shield', 'back:costume-weapon-sword', 'back:grip-hand', 'body', 'belt-yule-night-watch', 'skin-yule-night-watch-head',
      'front:costume-offhand-shield', 'front:sleeve-yule-night-watch-belt', 'front:costume-weapon-sword', 'front:grip-hand', 'held']);
    // A bow goes before the sleeve; the female body wears its own belt.
    expect(layersFor(['bow'], chosen('female', 'ponytail'), 'yule-night-watch', extras({ showWeapon: true }))).toEqual([
      'back:costume-weapon-bow', 'back:grip-bow', 'body-female', 'belt-yule-night-watch-female', 'skin-yule-night-watch-head',
      'front:costume-weapon-bow', 'front:grip-bow', 'front:sleeve-yule-night-watch-belt', 'held']);
    // The shield alone: the plain costume and its own sleeve.
    expect(layersFor(['sword', 'bastion-shield'], male, 'yule-night-watch', extras({ showShield: true }))).toEqual([
      'back:costume-gear-bastion-shield', 'body', 'skin-yule-night-watch', 'skin-yule-night-watch-head',
      'front:costume-gear-bastion-shield', 'front:sleeve-yule-night-watch', 'held']);
    // A weapon skin has no grip, and no sleeve without a shield or bow; a wreath keeps the hair.
    expect(layersFor(['sunbreak-blade'], chosen('female', 'long'), 'saturnalia-reveler', extras({ weaponSkin: 'firebird-sword', showWeapon: true }))).toEqual([
      'back:skin-firebird-sword', 'body-female', 'skin-saturnalia-reveler-female', 'hair-long', 'skin-saturnalia-reveler-head', 'front:skin-firebird-sword', 'held']);
    // A tier weapon keeps its own layer over a costume.
    expect(layersFor(['chainward-blade'], male, 'ashroad-ronin', extras({ showWeapon: true })))
      .toEqual(['back:gear-chainward-blade', 'body', 'skin-ashroad-ronin', 'hair', 'skin-ashroad-ronin-head', 'front:gear-chainward-blade', 'held']);
    // Asleep: the plain costume, the hair back, no gear.
    expect(sleepLayersFor(['sword', 'round-shield'], male, 'yule-night-watch', both)).toEqual(['body', 'skin-yule-night-watch', 'hair', 'held']);

    // Every equipment cell of the reviewed sheets, drawn by skin-review.mjs, frame for frame.
    const review = reviewedSheets();
    const templates = Object.entries(g.gear!.templates);
    const kit = (level: number, slot: string) => templates.find(([, p]) => p.level === level && p.slot === slot)![0];
    const one = (level: number) => templates.find(([, p]) => p.level === level && p.hands === 1)![0];
    const figures = { male: chosen('male', 'short'), female: chosen('female', 'long') };
    const themes = ['firebird', 'frostglass', 'wildthorn'];
    const cells: string[][] = [];
    Object.keys(g.skinLayers).forEach((skin, i) => Object.values(figures).forEach((look, j) => {
      const level = [15, 17, 20, 22, 25, 27, 30][i], theme = themes[(i + j) % 3];
      const shield = kit(level, 'offHand'), weapon = one(level);
      const cell = (set: string[], patch: Partial<ActiveExtras>, frame: string) => cells.push(drawn(layersFor(set, look, skin, extras(patch)), frame));
      cell([weapon, shield], {}, 'idle/se/0');
      cell([weapon, shield], { showShield: true }, 'idle/se/0');
      cell(['weapon-sword'], { showWeapon: true }, 'idle/se/0');
      cell([weapon, shield], { showWeapon: true, showShield: true }, 'idle/se/0');
      cell([weapon, shield], { showWeapon: true, showShield: true, armorDye: 'gold', weaponDye: 'jade' }, 'idle/se/0');
      for (const [kind, frame] of [['sword', 'idle/se/0'], ['axe', 'walk/ne/3'], ['axe', 'attack/se/2'], ['spear', 'thrust/se/2'], ['bow', 'shoot/se/1'], ['sword', 'eat/se/2'], ['axe', 'defeat/se/3']]) {
        cell([`weapon-${kind}`, shield], { weaponSkin: `${theme}-${kind}` as ActiveExtras['weaponSkin'], showWeapon: true, showShield: true }, frame);
      }
    }));
    expect(cells).toHaveLength(168);
    expect(cells).toEqual(review.costumes);

    // The Yule Night Watch sheet: all 71 poses through the scene path (sprites, action look, eyes), then eyes off.
    const frames = Object.keys(g.skinEquipment.poses);
    expect(review.poses.map(([label]) => label)).toEqual([...frames.map(f => f.replaceAll('/', ' ').toUpperCase()), 'EYES OFF']);
    frames.forEach((frame, k) => {
      const action = frame.split('/')[0];
      const skinId = (({ thrust: 'wildthorn-spear', shoot: 'frostglass-bow', attack: 'firebird-axe' } as Record<string, string>)[action] ?? 'firebird-sword') as NonNullable<ActiveExtras['weaponSkin']>;
      const kind = g.weaponSkins.items[skinId].kind;
      const look = lookFor(male, 'g', [`weapon-${kind}`, kit(30, 'offHand')], 'yule-night-watch', manifest, extras({ weaponSkin: skinId, armorDye: 'blue', showWeapon: true, showShield: true }));
      const sprites = spriteLayers(look), eyes = eyeShownLayers(sprites, frame), shown = shownLayers(look, action);
      const mine = sprites.filter(id => shown.has(id) && eyes.has(id)).map(id => `${atlasLayer(id)}/${frame}`);
      // Asleep the game draws the plain costume (the handoff: the belt is worn "with weapon visible", and sleep hides it);
      // the review sheet keeps the belt there. Everything else is the same.
      const expected = action === 'sleep' ? review.poses[k][1].map(name => name.replace(/^belt-yule-night-watch\//, 'skin-yule-night-watch/')) : review.poses[k][1];
      expect(mine, frame).toEqual(expected);
    });
    expect(drawn(lookFor(male, 'g', ['weapon-sword', kit(30, 'offHand')], 'yule-night-watch', manifest).layers, 'idle/se/0')).toEqual(review.poses[71][1]);
  });

  it('eyeShownLayers follows the pose table: weights/se/0 back, idle/ne/0 weapon front with bow back, sleep hides both', () => {
    const sword = layersFor(['sword', 'round-shield'], male, 'yule-night-watch', extras({ showWeapon: true, showShield: true }));
    const at = (layers: readonly string[], frame: string) => { const shown = eyeShownLayers(layers, frame); return layers.filter(id => shown.has(id)); };
    expect(at(sword, 'weights/se/0')).toEqual(['back:costume-offhand-shield', 'back:costume-weapon-sword', 'back:grip-hand', 'body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'held']);
    expect(at(sword, 'idle/ne/0')).toEqual(['back:costume-offhand-shield', 'body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'front:costume-weapon-sword', 'front:grip-hand', 'held']);
    expect(at(sword, 'idle/se/0')).toEqual(['body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'front:costume-offhand-shield',
      'front:sleeve-yule-night-watch-belt', 'front:costume-weapon-sword', 'front:grip-hand', 'held']);
    const bow = layersFor(['bow'], male, 'yule-night-watch', extras({ showWeapon: true }));
    expect(at(bow, 'idle/ne/0')).toEqual(['back:costume-weapon-bow', 'back:grip-bow', 'body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'held']);
    expect(at(bow, 'idle/se/0')).toEqual(['body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'front:costume-weapon-bow', 'front:grip-bow', 'front:sleeve-yule-night-watch-belt', 'held']);
    // Sleep hides both; with the sleep look the scene shows the plain costume and the hair.
    expect(at(sword, 'sleep/se/0')).toEqual(['body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'held']);
    const look = lookFor(male, 'g', ['sword', 'round-shield'], 'yule-night-watch', manifest, extras({ showWeapon: true, showShield: true }));
    const sprites = spriteLayers(look), asleep = shownLayers(look, 'sleep'), eyes = eyeShownLayers(sprites, 'sleep/se/0');
    expect(sprites.filter(id => asleep.has(id) && eyes.has(id))).toEqual(['body', 'skin-yule-night-watch', 'hair', 'held']);
    // Every body frame has a pose; an unknown frame shows no prefixed layer; an unprefixed look always shows whole.
    expect(Object.keys(g.skinEquipment.poses).sort())
      .toEqual(Object.keys(manifest.atlases[g.atlas].frames).filter(n => n.startsWith('body/')).map(n => n.slice(5)).sort());
    expect(at(sword, 'dance/se/0')).toEqual(['body', 'belt-yule-night-watch', 'skin-yule-night-watch-head', 'held']);
    const regular = layersFor(fullSet30, male, null, extras({ weaponSkin: 'firebird-sword' }));
    for (const frame of ['idle/ne/0', 'weights/se/0', 'sleep/se/1']) expect(at(regular, frame)).toEqual(regular);
  });

  it('a scene shows its sprite layers for the action and frame, the plain costume and hair in bed, cached per look and frame', () => {
    const look = lookFor(male, 'g', ['sword', 'round-shield'], 'yule-night-watch', manifest, extras({ showWeapon: true, showShield: true }));
    const sprites = spriteLayers(look);
    const inOrder = (set: ReadonlySet<string>) => sprites.filter(id => set.has(id));
    expect(inOrder(visibleLayers(look, 'sleep', 'sleep/se/0'))).toEqual(['body', 'skin-yule-night-watch', 'hair', 'held']);
    expect(inOrder(visibleLayers(look, 'idle', 'idle/ne/0'))).toEqual(['back:costume-offhand-shield', 'body', 'belt-yule-night-watch', 'skin-yule-night-watch-head',
      'front:costume-weapon-sword', 'front:grip-hand', 'held']);
    // A fight pose (the camp's rings) is judged on its own frame.
    expect(inOrder(visibleLayers(look, 'idle', 'attack/se/2'))).toEqual(sprites.filter(id => look.layers.includes(id) && eyeShownLayers(sprites, 'attack/se/2').has(id)));
    // The same set object each time for the same look, action and frame; a look without eyes has one set awake and one asleep.
    expect(visibleLayers(look, 'idle', 'idle/ne/0')).toBe(visibleLayers(look, 'idle', 'idle/ne/0'));
    expect(visibleLayers(look, 'idle', 'idle/ne/0')).not.toBe(visibleLayers(look, 'idle', 'idle/se/0'));
    const plain = lookFor(male, 'g', fullSet30, null, manifest);
    expect(visibleLayers(plain, 'walk', 'walk/se/1')).toBe(visibleLayers(plain, 'idle', 'idle/ne/3'));
    expect([...visibleLayers(plain, 'idle', 'idle/se/0')]).toEqual([...shownLayers(plain, 'idle')]);
    expect([...visibleLayers(plain, 'sleep', 'sleep/se/0')]).toEqual([...shownLayers(plain, 'sleep')]);
  });
});

/**
 * Runs the reviewed compositor with blank frames and records which frame each draw asks for: the 168 equipment cells of the
 * costumes sheet (in its row order) and the 72 cells of the Yule Night Watch poses sheet (with their labels).
 */
function reviewedSheets(): { costumes: string[][]; poses: [string, string[]][] } {
  type Entry = { frame: string } | { label: string } | { save: string };
  const log: Entry[] = [];
  reviewSkins({
    manifest, details: {}, tinted: (img: unknown) => img,
    frame: (atlas: string, name: string) => {
      const rect = manifest.atlases[atlas]?.frames[name];
      if (!rect) throw new Error(`skin-review asked for a missing frame ${atlas} ${name}`);
      log.push({ frame: name });
      return new PixelCanvas(rect.w, rect.h);
    },
    label: (_canvas: unknown, text: string) => { log.push({ label: text }); },
    save: (name: string) => { log.push({ save: name }); },
  });
  const after = (file: string) => log.findIndex(e => 'save' in e && e.save === file) + 1;
  // The costumes rows are built (every cell's draws, each ending with `held`) before the table draws its first label.
  const costumes: string[][] = [];
  let cell: string[] = [];
  for (let i = after('skins-coats-4x.png'); !('label' in log[i]); i += 1) {
    const e = log[i] as { frame: string };
    cell.push(e.frame);
    if (e.frame.startsWith('held/')) { costumes.push(cell); cell = []; }
  }
  // The poses sheet labels each cell right after drawing it (after its two title labels).
  const poses: [string, string[]][] = [];
  let labels = 0;
  cell = [];
  for (let i = after('skins-costumes-4x.png'); !('save' in log[i]); i += 1) {
    const e = log[i];
    if ('label' in e) { labels += 1; if (labels > 2) poses.push([e.label, cell]); cell = []; } else if ('frame' in e) cell.push(e.frame);
  }
  return { costumes, poses };
}
