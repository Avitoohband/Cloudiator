// Turns public world actors into deterministic, locally animated camp routines.
// Everything here derives from the public actor and (gladiatorId, slotIndex); no rewards or private data are involved.
import type { PublicActor } from '@contracts/reads';
import { CLOTH_COLOURS, HAIR_COLOURS, SKIN_TONES, validAppearance, type Appearance, type HairId } from '@domain/appearance';
import type { DyeId } from '@domain/dyes';
import { isSkinId, SKINS, type SkinId } from '@domain/skins';
import type { WeaponSkinId } from '@domain/weapon-skins';
import manifest from '../../public/assets/manifest.json' with { type: 'json' };
import type { ActionId, AssetManifest, Direction, MapData, MapStation, TilePoint, TintKey } from './assets';
import { activeExtras, NO_EXTRAS, type ActiveExtras } from './dye-looks';
import { atlasLayer, gearRecord, type GearRecord, type GearSlot } from './gear-looks';
import { BESIDE_TILES, atArenaWall, crowding, freeTiles, idleSpotDistance, ranksBefore, spreadOut } from './crowd';
import { hashString } from './hash';
import { strollFacing, strollStops } from './stroll';
import { spectatorSpots, type SpectatorSpot } from './tournament-camp';
import { serverNowMs } from './server-clock';

export { hashString };

export type RoutineKind = 'training' | 'rest' | 'arena' | 'tournament' | 'away' | 'orientation' | 'idle';
export type ZoneId = 'training' | 'rest' | 'arena' | 'merchants' | 'expedition-gate';
export type Variant = 'weights' | 'practice' | 'spar' | 'sit' | 'eat' | 'sleep' | 'arena-staging' | 'arena-ring' | 'browse';

export type ActorRoutine = {
  gladiatorId: string;
  /** The slot it is planned for. */
  slotIndex: number;
  kind: RoutineKind;
  zone: ZoneId | null;
  variant: Variant | null;
  /** Animation phase offset so neighbours never loop in sync. */
  offsetMs: number;
  tint: { skin: number; cloth: number; hair: number };
  /**
   * Gladiator layer ids to draw, in draw order (`layersFor`). An eyes look over a full-body skin names its weapon, grip, shield
   * and sleeve as `back:`/`front:` copies; `eyeShownLayers` picks one per frame and `atlasLayer` gives the frame prefix.
   */
  layers: string[];
  /** The layers drawn in bed: `layers` without the armor, hood and helmet, so the hair is back (`sleepLayersFor`). */
  sleepLayers: string[];
  /** 2.0.4: the running dye color of each drawn atlas layer the manifest lets a dye recolor (`lookFor`); such a layer takes no tint. */
  dyes: Readonly<Record<string, DyeId>>;
  /** 2.0.6: where an idle gladiator spends the slot (`idlePlace`); null for every other kind. */
  idle: IdlePlace | null;
};

/** 2.0.6: the camp spot an idle gladiator heads for; a stroller walks between all three (src/game/stroll.ts). */
export type IdlePlace = 'campfire' | 'dummies' | 'stalls' | 'stroll';
/** Approved mix (Avi, 21 Dec 2026): campfire and tents 35%, dummies 30%, stalls 20%, strolling 15%. */
export const IDLE_MIX: readonly [IdlePlace, number][] = [['campfire', 35], ['dummies', 30], ['stalls', 20], ['stroll', 15]];

/** An idle gladiator's place for a slot, picked from its id and the slot. */
export function idlePlace(gladiatorId: string, slotIndex: number): IdlePlace {
  const total = IDLE_MIX.reduce((sum, [, w]) => sum + w, 0);
  let roll = hashString(`${gladiatorId}/${slotIndex}/idle`) % total;
  for (const [place, weight] of IDLE_MIX) {
    if (roll < weight) return place;
    roll -= weight;
  }
  return IDLE_MIX[0][0];
}

export type Placement = {
  gladiatorId: string;
  zone: ZoneId;
  x: number;
  y: number;
  facing: Direction;
  action: ActionId;
  stationId: string | null;
  partnerId?: string;
  /**
   * 2.0.6: a stroller's stops, the first of them its own tile (`strollStops`; fewer than three in a very full camp); unset for
   * everyone else. The same array for as long as the walk goes on: the scene builds the walk again only for another one.
   */
  stroll?: readonly TilePoint[];
  routine: ActorRoutine;
};

/** Contract CampLocation ids ('camp' means idling about camp), with a keyword fallback for older display labels. */
export function locationKind(location: string): RoutineKind {
  const l = location.toLowerCase();
  if (l === 'raid' || l === 'deep' || l.startsWith('expedition') || l.startsWith('dungeon:') || l.startsWith('deep:')) return 'away';
  if (l === 'training' || /train|practice|yard/.test(l)) return 'training';
  if (l === 'rest' || /rest|sleep|quarters/.test(l)) return 'rest';
  if (l === 'tournament' || /tournament/.test(l)) return 'tournament';
  if (l === 'arena' || /arena/.test(l)) return 'arena';
  if (l === 'orientation' || /orientation|arriv/.test(l)) return 'orientation';
  return 'idle';
}

/**
 * A gladiator who has just arrived (Patch A item 2): its public location is `orientation` (from its creation until its first
 * boundary, at most one slot) and it is not resting at home. The arrival banner, the Gladiators list and the camp's "NEW" tag all use it.
 */
type CampActorTagFields = Pick<PublicActor, 'location' | 'resting' | 'botTeam'>;
export const isNewcomer = (actor: CampActorTagFields): boolean =>
  actor.botTeam !== 'ludus-nimbus' && actor.location === 'orientation' && !actor.resting;

export function campActorTag(actor: CampActorTagFields): 'BOT' | 'NEW' | null {
  return actor.botTeam === 'ludus-nimbus' ? 'BOT' : isNewcomer(actor) ? 'NEW' : null;
}

const ZONE_FOR: Record<RoutineKind, ZoneId | null> = {
  training: 'training', rest: 'rest', arena: 'arena', tournament: 'arena', away: null, orientation: 'expedition-gate', idle: 'merchants',
};
const VARIANTS: Record<RoutineKind, [Variant, number][]> = {
  training: [['weights', 40], ['practice', 35], ['spar', 25]],
  rest: [['sit', 35], ['eat', 30], ['sleep', 35]],
  // Regular Arena entrants warm up in staging; a revealed bout moves its real pair into a ring (src/game/arena-layout.ts).
  arena: [['arena-staging', 1]],
  // Tournament entrants wait in staging too; their revealed bouts and spectating come from src/game/tournament-camp.ts.
  tournament: [['arena-staging', 1]],
  away: [],
  orientation: [['browse', 1]],
  idle: [['browse', 1]],
};
const ACTION_FOR: Record<Variant, ActionId> = {
  weights: 'weights', practice: 'practice', spar: 'spar', sit: 'sit', eat: 'eat', sleep: 'sleep',
  'arena-staging': 'idle', 'arena-ring': 'spar', browse: 'idle',
};

/** Player colours: tinted over the grey cloth and hair layers (multiply). Derived from the shared appearance options. */
export const CLOTH_TINTS: readonly number[] = CLOTH_COLOURS.map(({ tint }) => tint);
export const HAIR_TINTS: readonly number[] = HAIR_COLOURS.map(({ tint }) => tint);
/** Multiplied over the light base skin: light, tan, olive, brown, deep brown. */
export const SKIN_TINTS: readonly number[] = SKIN_TONES.map(({ tint }) => tint);

/** The generated catalog template-to-layer mapping shared by camp and replays. */
export const EQUIPMENT_LAYERS: Readonly<Record<string, string | null>> = manifest.equipmentLayers;

// Browser helpers also use actor routines. Derive the layer IDs from the catalog here.
// Scenes pass the loaded manifest to lookFor when they need frame validation.
const COSTUMES = Object.fromEntries(Object.entries(SKINS).map(([id, { artKey }]) =>
  [id, { male: artKey, female: `${artKey}-female` }] as const));

/** A skin's head piece (a wreath, a hood): one untinted layer for both bodies, drawn after the hair or in its place. */
export type SkinHead = { layer: string; hidesHair: boolean };
const SKIN_HEADS: Readonly<Record<string, SkinHead>> = manifest.actors.gladiator.skinHeads;

/** The head piece a skin draws over (or instead of) the hair, from the manifest's `skinHeads`; null for a skin without one. */
export function skinHeadFor(skin: unknown): SkinHead | null {
  return isSkinId(skin) && Object.hasOwn(SKIN_HEADS, skin) ? SKIN_HEADS[skin] : null;
}

/** Must equal the manifest's gladiator layer order (tested): bodies, normal clothes, costumes, hair, skin head pieces, gear and held props. */
export const LAYER_ORDER = ['body', 'body-female', 'cloth', 'cloth-female', ...Object.values(COSTUMES).flatMap(figure => Object.values(figure)), 'hair', 'hair-long', 'hair-ponytail', ...Object.values(SKIN_HEADS).map(head => head.layer), 'armor-light', 'armor-heavy', 'accent', 'head-hood', 'head-helmet', 'head-helmet-crest', 'weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow', 'offhand-shield', 'held'];
const WEAPON_LAYERS = ['weapon-sword', 'weapon-axe', 'weapon-spear', 'weapon-bow'];

// 2.0.4 weapon skins, dyes and costume equipment ("eyes"), from the generated manifest (the art handoff of 16 Dec 2026 and its
// worked draw order, assets/source/tools/skin-review.mjs). The raw JSON's `actors.gladiator` has the typed manifest's shape.
const GLADIATOR: AssetManifest['actors']['gladiator'] = (manifest as unknown as AssetManifest).actors.gladiator;
const own = <T>(record: Readonly<Record<string, T>>, key: string | null | undefined): T | undefined =>
  key != null && Object.hasOwn(record, key) ? record[key] : undefined;
/** Dye boots drawn over generic boots with an armor dye, by boots template; a public silhouette names the same boots `feet-*`. */
const DYE_BOOTS: Readonly<Record<string, string>> = GLADIATOR.dyes.boots.templates;
const BOOTS_TEMPLATE: Readonly<Record<string, string>> = { 'feet-light': 'light-boots', 'feet-heavy': 'heavy-boots' };
const EYES = GLADIATOR.skinEquipment;
const GRIP_LAYERS: ReadonlySet<string> = new Set(Object.values(EYES.grips));
const SLEEVE_LAYERS: ReadonlySet<string> = new Set([...Object.values(EYES.sleeves), ...Object.values(EYES.armed).map(armed => armed.sleeve)]);
/** The tint of every tinted layer, his and (2.0.8) hers, from the manifest. */
const LAYER_TINTS: ReadonlyMap<string, TintKey> = new Map([...GLADIATOR.layers, ...GLADIATOR.her.layers]
  .flatMap(layer => layer.tint ? [[layer.id, layer.tint] as const] : []));
/** Every layer of her cut (2.0.8), on her own sheet. */
const HER_LAYERS: ReadonlySet<string> = new Set(GLADIATOR.her.layers.map(layer => layer.id));

/** Which cut a female body's armor is drawn in (2.0.8): her own layers, or the ones both bodies shared until then. */
export type Cut = 'her' | 'shared';

/** Which pose depth (`skinEquipment.poses[frame]`) an eyes layer follows: bows and their grip, shields, or any other weapon. */
type EyeRole = 'weapon' | 'bow' | 'shield';
const EYE_ROLES: ReadonlyMap<string, EyeRole> = (() => {
  const roles = new Map<string, EyeRole>([...WEAPON_LAYERS.map(id => [id, id === 'weapon-bow' ? 'bow' : 'weapon'] as const), ['offhand-shield', 'shield']]);
  const ofKind = (kind: string): EyeRole | null => kind === 'bow' ? 'bow' : kind === 'shield' ? 'shield' : ['sword', 'axe', 'spear'].includes(kind) ? 'weapon' : null;
  for (const record of Object.values(GLADIATOR.gear?.templates ?? {})) { const role = ofKind(record.kind); if (role) roles.set(record.layer, role); }
  for (const item of Object.values(GLADIATOR.weaponSkins.items)) roles.set(item.layer, item.kind === 'bow' ? 'bow' : 'weapon');
  for (const [base, layer] of Object.entries(EYES.replacements)) { const role = roles.get(base); if (role) roles.set(layer, role); }
  for (const [base, grip] of Object.entries(EYES.grips)) { const role = roles.get(base); if (role && !roles.has(grip)) roles.set(grip, role); }
  return roles;
})();

export { atlasLayer };

/**
 * Accepts public silhouettes (layer ids such as 'weapon-sword'), catalog variant ids ('sword:1:common')
 * or template ids ('sword'). Boots ('feet-light', 'light-boots') have no layer.
 */
export function equipmentLayer(silhouette: string): string | null {
  if (LAYER_ORDER.includes(silhouette)) return silhouette;
  return EQUIPMENT_LAYERS[silhouette.split(':')[0]] ?? null;
}

/** The equipment selects the attack pose even when the costume hides its sprite. */
export function equippedWeapon(silhouettes: readonly string[]): string | undefined {
  const mapped = new Set(silhouettes.map(equipmentLayer));
  return WEAPON_LAYERS.find(id => mapped.has(id))?.slice('weapon-'.length);
}

export function skinLayerFor(appearance: Appearance | null, skin: unknown): string | null {
  if (!isSkinId(skin)) return null;
  return COSTUMES[skin][appearance?.body ?? 'male'];
}

const completeCostumes = new WeakMap<AssetManifest, ReadonlySet<string>>();

/**
 * The game can switch to the normal outfit before playing any frame of an incomplete costume. A costume counts only when it and
 * its skin's head piece (if any) have every body frame, on the body's anchors.
 */
function availableCostumes(manifest: AssetManifest): ReadonlySet<string> {
  const prior = completeCostumes.get(manifest);
  if (prior) return prior;
  const gladiator = manifest.actors.gladiator;
  const atlas = manifest.atlases[gladiator.atlas];
  const baseFrames = Object.entries(atlas?.frames ?? {}).filter(([name]) => name.startsWith('body/'));
  const complete = (layer: string) => baseFrames.length > 0 && baseFrames.every(([name, body]) => {
    const frame = atlas.frames[`${layer}${name.slice('body'.length)}`];
    return frame?.anchorX === body.anchorX && frame?.anchorY === body.anchorY;
  });
  const available = new Set(Object.entries(gladiator.skinLayers).flatMap(([skin, figures]) => {
    const head = skinHeadFor(skin);
    return Object.values(figures).filter(id => complete(id) && (!head || complete(head.layer)));
  }));
  completeCostumes.set(manifest, available);
  return available;
}

/** The hair layer of each style; bald draws none. `hair` is the short hair. */
const HAIR_LAYER: Record<HairId, string | null> = { short: 'hair', long: 'hair-long', ponytail: 'hair-ponytail', bald: null };

/** A skin's look, in manifest order: the body, the costume, the hair unless the head piece is drawn in its place, the head piece, held. */
function skinLook(appearance: Appearance | null, costume: string, head: SkinHead | null): string[] {
  const hair = appearance ? HAIR_LAYER[appearance.hair] : 'hair';
  const wanted = new Set([appearance?.body === 'female' ? 'body-female' : 'body', costume, 'held']);
  if (hair && !head?.hidesHair) wanted.add(hair);
  if (head) wanted.add(head.layer);
  return LAYER_ORDER.filter(id => wanted.has(id));
}

/** The gear a set of silhouettes wears, slot by slot: what both the regular look and the eyes look draw from. */
type Worn = {
  tier: Partial<Record<GearSlot, GearRecord>>;
  has: (id: string) => boolean;
  /** The equipped weapon's layer (a tier record's, else the generic one), its kind, and the shield it leaves room for. */
  weapon: string | null; kind: string | null; shield: string | null; tierShield: string | null; genericShield: string | null;
  /** The dye boots over the generic boots worn, if any (drawn only with an armor dye). */
  dyeBoots: string | null;
};

function wornGear(silhouettes: readonly string[]): Worn {
  // Tier gear (levels 15-30) draws its own layer and wins its slot over a generic piece; every other id keeps its generic layer.
  const tier: Partial<Record<GearSlot, GearRecord>> = {};
  const generic: string[] = [];
  let dyeBoots: string | null = null;
  for (const silhouette of silhouettes) {
    const record = gearRecord(silhouette);
    if (record) { tier[record.slot] ??= record; continue; }
    const id = equipmentLayer(silhouette);
    if (id) generic.push(id);
    const template = silhouette.split(':')[0];
    dyeBoots ??= own(DYE_BOOTS, own(BOOTS_TEMPLATE, template) ?? template) ?? null;
  }
  const has = (id: string) => generic.includes(id);
  const genericWeapon = WEAPON_LAYERS.find(has);
  // Hands come from the equipment alone: a two-handed weapon hides any shield, whatever the look shows.
  const twoHanded = tier.weapon ? tier.weapon.hands === 2 : genericWeapon === 'weapon-spear' || genericWeapon === 'weapon-bow';
  const tierShield = tier.offHand && !twoHanded ? tier.offHand.layer : null;
  const genericShield = !tier.offHand && has('offhand-shield') && !twoHanded ? 'offhand-shield' : null;
  return {
    tier, has, tierShield, genericShield, shield: tierShield ?? genericShield,
    weapon: tier.weapon?.layer ?? genericWeapon ?? null, kind: tier.weapon?.kind ?? genericWeapon?.slice('weapon-'.length) ?? null,
    dyeBoots: tier.feet ? null : dyeBoots,
  };
}

/** The worn weapon skin's layer when it is the equipped weapon's kind (a sword skin on a sword); otherwise null. */
function weaponSkinLayer(weaponSkin: WeaponSkinId | null, kind: string | null): string | null {
  const item = own(GLADIATOR.weaponSkins.items, weaponSkin);
  return item && kind && item.kind === kind ? item.layer : null;
}

/**
 * A full-body skin with its weapon and/or shield shown (2.0.4 "eyes"), in the handoff's order (skin-review.mjs `pose`): the
 * `back:` shield, weapon and grip; the body; the costume, or its armed variant when the weapon shows (the Yule Night Watch
 * belt); the hair (per the head piece) and the head piece; the `front:` shield, a front bow and its grip; the `front:` sleeve
 * over a shield or bow; a front non-bow weapon and its grip; held. `eyeShownLayers` picks the side each frame shows.
 */
function eyesLook(appearance: Appearance | null, skin: SkinId, costume: string, gear: Worn, extras: ActiveExtras): string[] {
  const female = appearance?.body === 'female';
  const hair = appearance ? HAIR_LAYER[appearance.hair] : 'hair';
  const head = skinHeadFor(skin);
  const skinned = extras.showWeapon ? weaponSkinLayer(extras.weaponSkin, gear.kind) : null;
  // The matching weapon skin keeps its own art; any other weapon takes its costume fit when there is one.
  const weapon = extras.showWeapon && gear.weapon ? skinned ?? own(EYES.replacements, gear.weapon) ?? gear.weapon : null;
  const grip = weapon && !skinned ? own(EYES.grips, gear.weapon) ?? null : null;
  const shield = extras.showShield && gear.shield ? own(EYES.replacements, gear.shield) ?? gear.shield : null;
  const bow = weapon !== null && gear.kind === 'bow';
  const armed = weapon ? own(EYES.armed, skin) ?? null : null;
  const sleeve = armed ? armed.sleeve : own(EYES.sleeves, skin) ?? null;
  const side = (at: 'back' | 'front', ...ids: (string | null)[]) => ids.flatMap(id => id ? [`${at}:${id}`] : []);
  return [
    ...side('back', shield, weapon, grip),
    female ? 'body-female' : 'body', armed ? armed[female ? 'female' : 'male'] : costume,
    ...(hair && !head?.hidesHair ? [hair] : []), ...(head ? [head.layer] : []),
    ...side('front', shield), ...(bow ? side('front', weapon, grip) : []),
    ...(shield || bow ? side('front', sleeve) : []),
    ...(bow ? [] : side('front', weapon, grip)),
    'held',
  ];
}

/**
 * The layers a gladiator draws, in draw order. Without an `appearance` (the legacy look) that is the male body, its clothes
 * and short hair; otherwise a female body swaps in `body-female` and `cloth-female`, and the hair style picks its own layer (or
 * none when bald). Head gear hides any hair. A skin draws its costume instead of clothes and gear, and its head piece after the
 * hair (a hood in place of the hair).
 *
 * 2.0.8: a female body draws her cut of every armor (`her.pieces`; a piece without one draws the shared layer). Under her body
 * armor is her body alone, under her boots her body and clothes; her skirt takes the sash's place with her early armor, and her
 * hair shows under head gear. Weapons, shields and dye boots are shared by both bodies; over her body, her fill for each of them
 * (`her.fills`, Task 15) goes first, under her body. `cut: 'shared'` draws her in the shared layers; `cut` changes nothing for a
 * male body or a full-body skin.
 *
 * 2.0.4 `extras` (`activeExtras`) change looks only; hands and the shield rule still come from the equipment. Without a
 * full-body skin, a weapon skin of the equipped weapon's kind takes that weapon's place, and an armor dye adds the dye boots
 * over generic boots, right before the accent (or a tier coat). With a full-body skin, the eyes (`showWeapon`, `showShield`)
 * draw that gear over the costume (`eyesLook`); with both eyes off the costume draws no gear, as before.
 */
export function layersFor(silhouettes: readonly string[], appearance: Appearance | null = null, skin?: unknown, extras: ActiveExtras = NO_EXTRAS,
  cut: Cut = 'her'): string[] {
  const female = appearance?.body === 'female';
  const hair = appearance ? HAIR_LAYER[appearance.hair] : 'hair';
  const costume = skinLayerFor(appearance, skin);
  if (costume && !extras.showWeapon && !extras.showShield) return skinLook(appearance, costume, skinHeadFor(skin));
  const gear = wornGear(silhouettes);
  if (costume) return eyesLook(appearance, skin as SkinId, costume, gear, extras);
  const { tier, has } = gear;
  const armor = tier.body ? null : has('armor-heavy') ? 'armor-heavy' : has('armor-light') ? 'armor-light' : null;
  const head = has('head-helmet') ? 'head-helmet' : has('head-hood') ? 'head-hood' : null;
  const her = female && cut === 'her' ? GLADIATOR.her : null;
  const drawn = (id: string) => own(her?.pieces ?? {}, id) ?? id;
  const early = armor && drawn(armor);
  const coat = tier.body && drawn(tier.body.layer);
  const boots = tier.feet && drawn(tier.feet.layer);
  const skirt = her && early && HER_LAYERS.has(early) ? her.skirt : null;
  const out = her && [early, coat].some(id => id && HER_LAYERS.has(id)) ? [her.base.body]
    : her && boots && HER_LAYERS.has(boots) ? [her.base.body, her.base.cloth]
      : [female ? 'body-female' : 'body', female ? 'cloth-female' : 'cloth'];
  if (!head && !tier.head && hair) out.push(hair);
  if (boots && !early) out.push(boots);
  if (early) out.push(early);
  if (skirt) out.push(skirt);
  if (gear.dyeBoots && extras.armorDye) out.push(gear.dyeBoots);
  if (!tier.body && !skirt) out.push('accent');
  if (boots && early) out.push(boots);
  if (coat) out.push(coat);
  const helmHair = (head || tier.head) && hair ? own(her?.helmHair ?? {}, hair) : undefined;
  if (helmHair) out.push(helmHair);
  if (tier.head) out.push(drawn(tier.head.layer));
  else if (head) out.push(...(head === 'head-helmet' ? [head, 'head-helmet-crest'] : [head]).map(drawn));
  if (gear.tierShield) out.push(gear.tierShield);
  const weapon = weaponSkinLayer(extras.weaponSkin, gear.kind) ?? gear.weapon;
  if (weapon) out.push(weapon);
  if (gear.genericShield) out.push(gear.genericShield);
  out.push('held');
  // Task 15: under her body, her fill for each piece she draws, so his piece over her slimmer body leaves no slit.
  if (her && out[0] === her.base.body) {
    out.unshift(...[gear.tierShield, weapon, gear.genericShield].flatMap(id => (id && own(her.fills, id)) || []));
  }
  return out;
}

/**
 * What a gladiator takes off to sleep: body armor, hood, helmet and its crest (Patch 1.9), and the 2.0.4 dye boots. Weapons and
 * shield stay: their sleep frames are empty.
 */
export const SLEEP_HIDDEN_LAYERS: ReadonlySet<string> = new Set(['armor-light', 'armor-heavy', 'head-hood', 'head-helmet', 'head-helmet-crest', ...Object.values(DYE_BOOTS)]);

/** Tier gear slots taken off in bed, like `SLEEP_HIDDEN_LAYERS`; a tier weapon and shield stay (their sleep frames are empty). */
const SLEEP_TIER_SLOTS: ReadonlySet<GearSlot> = new Set(['head', 'body', 'feet']);

/** 2.0.4 weapon skin layers (on the `pets` sheet). */
const WEAPON_SKIN_LAYERS: ReadonlySet<string> = new Set(Object.values(GLADIATOR.weaponSkins.items).map(item => item.layer));

/**
 * The layers drawn asleep: `layersFor` of the gear without what `SLEEP_HIDDEN_LAYERS` names, so the hair comes back with no head gear.
 * A skin's head piece comes off the same way: its costume and the hair stay, and its eyes' gear is put away (the plain costume).
 * A worn weapon skin is put away too (final review F3): its sleep frames are empty, and a sleeper must not load the `pets` sheet
 * (about 49 MiB decoded) for them. It is left out, not swapped for the regular weapon, so the bed adds no dyed weapon layer.
 */
export function sleepLayersFor(silhouettes: readonly string[], appearance: Appearance | null = null, skin?: unknown, extras: ActiveExtras = NO_EXTRAS,
  cut: Cut = 'her'): string[] {
  const costume = skinLayerFor(appearance, skin);
  if (costume) return skinLook(appearance, costume, null);
  return layersFor(silhouettes.filter(silhouette => {
    const tier = gearRecord(silhouette);
    return tier ? !SLEEP_TIER_SLOTS.has(tier.slot) : !SLEEP_HIDDEN_LAYERS.has(equipmentLayer(silhouette) ?? '');
  }), appearance, skin, extras, cut).filter(id => !SLEEP_HIDDEN_LAYERS.has(id) && !WEAPON_SKIN_LAYERS.has(id));
}

/** Whether her cut draws any of her own layers for this look, so her sheet is needed (2.0.8). */
export function herNeeded(silhouettes: readonly string[], appearance: Appearance | null, skin?: unknown, extras: ActiveExtras = NO_EXTRAS): boolean {
  // A sleeper wears no armor, so the awake look alone decides.
  return layersFor(silhouettes, appearance, skin, extras).some(id => HER_LAYERS.has(id));
}

/**
 * The layers of a look that one frame (`<action>/<se|ne>/<i>`) shows. An unprefixed id always shows. A `back:`/`front:` id shows
 * when the frame's pose (`skinEquipment.poses`) puts its role on that side: `bow` for a bow and `grip-bow`, `shield` for a shield,
 * else `weapon`; a frame without a pose shows none of them. A `front:` sleeve shows when a front shield or front bow shows.
 * Ids that are not in `layers` are not in the set, so a scene passes every sprite id it made (`spriteLayers`), sleep-only ones too.
 */
export function eyeShownLayers(layers: readonly string[], frame: string): ReadonlySet<string> {
  const pose = own(EYES.poses, frame);
  const shown = new Set<string>();
  const sleeves: string[] = [];
  let covered = false;
  for (const id of layers) {
    const at = id.startsWith('back:') ? 'back' : id.startsWith('front:') ? 'front' : null;
    if (!at) { shown.add(id); continue; }
    const layer = atlasLayer(id);
    if (SLEEVE_LAYERS.has(layer)) { if (at === 'front') sleeves.push(id); continue; }
    const role = EYE_ROLES.get(layer) ?? 'weapon';
    if (!pose || pose[role] !== at) continue;
    shown.add(id);
    if (at === 'front' && role !== 'weapon') covered = true;
  }
  if (covered) for (const id of sleeves) shown.add(id);
  return shown;
}

/** The tint a drawn layer takes: none when it is dyed (`dyes`), the skin tint for a costume grip, else the manifest layer's tint. */
export function layerTintKey(id: string, dyes: Readonly<Record<string, DyeId>>): TintKey | null {
  const layer = atlasLayer(id);
  if (Object.hasOwn(dyes, layer)) return null;
  if (GRIP_LAYERS.has(layer)) return 'skin';
  return LAYER_TINTS.get(layer) ?? null;
}

/**
 * The running dye of every drawn atlas layer the manifest lets a dye recolor (`dyes.layers[layer].target`): armor layers (head,
 * body, boots, shield) take the armor dye, weapon layers the weapon dye. Skins (full-body and weapon) have no entry and keep
 * their own palette.
 */
function dyesFor(ids: readonly string[], extras: ActiveExtras): Record<string, DyeId> {
  const dyes: Record<string, DyeId> = {};
  if (!extras.armorDye && !extras.weaponDye) return dyes;
  for (const id of ids) {
    const layer = atlasLayer(id);
    const target = own(GLADIATOR.dyes.layers, layer)?.target;
    const color = target === 'armor' ? extras.armorDye : target === 'weapon' ? extras.weaponDye : null;
    if (color) dyes[layer] = color;
  }
  return dyes;
}

export type LayerLook = { layers: readonly string[]; sleepLayers: readonly string[] };

/**
 * Every layer a scene makes a sprite for: awake and asleep looks together (a scene shows one set at a time). The awake layers keep
 * their draw order; a sleep-only layer (the hair, under head gear) goes right after the layer that precedes it in the sleep look.
 */
export function spriteLayers(look: LayerLook): string[] {
  const all = [...new Set(look.layers)];
  look.sleepLayers.forEach((id, i) => {
    if (all.includes(id)) return;
    let at = 0;
    for (let j = i - 1; j >= 0; j -= 1) {
      const before = all.indexOf(look.sleepLayers[j]);
      if (before >= 0) { at = before + 1; break; }
    }
    all.splice(at, 0, id);
  });
  return all;
}

/** The layers to show for an action: the sleeping look while it sleeps (Sit and Eat keep the gear), else the awake look. */
export function shownLayers(look: LayerLook, action: string): ReadonlySet<string> {
  return new Set(action === 'sleep' ? look.sleepLayers : look.layers);
}

/** Per look object: its sprite layers, whether it has eyes (`back:`/`front:` ids), and the shown sets by action and frame. */
const VISIBLE = new WeakMap<LayerLook, { sprites: readonly string[]; eyes: boolean; sets: Map<string, ReadonlySet<string>> }>();

/**
 * The layers a scene shows for `action` at `frame` (`<action>/<se|ne>/<i>`): `shownLayers(look, action)` ∩
 * `eyeShownLayers(spriteLayers(look), frame)`. The eyes are judged over every sprite layer, so the plain costume and the hair
 * show in bed. Cached per look object, action and frame (a look without eyes, per awake or asleep): the same set comes back
 * each frame, so a scene compares it by identity.
 */
export function visibleLayers(look: LayerLook, action: string, frame: string): ReadonlySet<string> {
  let entry = VISIBLE.get(look);
  if (!entry) {
    const sprites = spriteLayers(look);
    entry = { sprites, eyes: sprites.some(id => atlasLayer(id) !== id), sets: new Map() };
    VISIBLE.set(look, entry);
  }
  const asleep = action === 'sleep';
  const key = entry.eyes ? `${asleep ? 'sleep' : 'awake'}|${frame}` : asleep ? 'sleep' : 'awake';
  let set = entry.sets.get(key);
  if (!set) {
    const shown = shownLayers(look, action);
    if (entry.eyes) {
      const eyes = eyeShownLayers(entry.sprites, frame);
      set = new Set([...shown].filter(id => eyes.has(id)));
    } else set = shown;
    entry.sets.set(key, set);
  }
  return set;
}

function pick<T>(options: [T, number][], roll: number): T {
  const total = options.reduce((s, [, w]) => s + w, 0);
  let left = roll % total;
  for (const [value, weight] of options) {
    if (left < weight) return value;
    left -= weight;
  }
  return options[options.length - 1][0];
}

/** A legacy gladiator's colours, from its id alone, so they look the same in camp and in replays. */
export function tintFor(gladiatorId: string): ActorRoutine['tint'] {
  const look = hashString(gladiatorId);
  return { skin: SKIN_TINTS[(look >>> 11) % SKIN_TINTS.length], cloth: CLOTH_TINTS[look % CLOTH_TINTS.length], hair: HAIR_TINTS[(look >>> 5) % HAIR_TINTS.length] };
}

/**
 * The legacy look written as a look: the male body, short hair and the palette indices `tintFor` picks from the id. The look picker
 * opens a gladiator with no stored appearance on this, so opening it and saving without a change keeps what it wears (and
 * `lookFor(legacyAppearance(id), id, s)` equals `lookFor(null, id, s)`).
 */
export function legacyAppearance(gladiatorId: string): Appearance {
  const look = hashString(gladiatorId);
  return { body: 'male', hair: 'short', skin: (look >>> 11) % SKIN_TINTS.length, hairColor: (look >>> 5) % HAIR_TINTS.length, cloth: look % CLOTH_TINTS.length };
}

/**
 * How a gladiator is drawn, in every scene (camp, expedition, replay). `null` is the legacy look, exactly as before the look could
 * be chosen: `layersFor(silhouettes)` and the colours of `tintFor(gladiatorId)`. A chosen look uses its body, hair style and
 * palette indices. A missing or invalid value (an actor projected before the look existed, a stale cached read) is the legacy look.
 * 2.0.4 `extras` (`activeExtras` of the worn look at the screen's time) add the weapon skin, the eyes and the dye boots, and `dyes`
 * names the color of each dyed layer (empty without a running dye).
 * 2.0.8 `cut`: her cut (the default) or the shared one, which a screen draws while her sheet is not in (plan Task 5); a man's
 * look is the same in both.
 */
export function lookFor(appearance: Appearance | null, gladiatorId: string, silhouettes: readonly string[], skin?: unknown, manifest?: AssetManifest,
  extras: ActiveExtras = NO_EXTRAS, cut: Cut = 'her'): Pick<ActorRoutine, 'layers' | 'sleepLayers' | 'tint' | 'dyes'> {
  const normal = validAppearance(appearance) ? appearance : null;
  const layer = skinLayerFor(normal, skin);
  const costume = layer && (!manifest || availableCostumes(manifest).has(layer)) ? skin : null;
  const layers = layersFor(silhouettes, normal, costume, extras, cut);
  const sleepLayers = sleepLayersFor(silhouettes, normal, costume, extras, cut);
  return {
    layers,
    sleepLayers,
    tint: normal ? { skin: SKIN_TINTS[normal.skin], cloth: CLOTH_TINTS[normal.cloth], hair: HAIR_TINTS[normal.hairColor] } : tintFor(gladiatorId),
    dyes: dyesFor([...layers, ...sleepLayers], extras),
  };
}

/**
 * A gladiator's camp routine for the slot. Its look wears the actor's public extras as they stand at `nowMs`: a dye that has
 * ended by then is not drawn. A Ludus Nimbus bot wears no skin and no extras. 2.0.8 `cut` as in `lookFor`: only the look depends on it.
 */
export function planActorRoutine(actor: PublicActor, slotIndex: number, manifest?: AssetManifest, nowMs: number = serverNowMs(), cut: Cut = 'her'): ActorRoutine {
  const kind = locationKind(actor.location);
  const seed = hashString(`${actor.gladiatorId}/${slotIndex}`);
  const idle = kind === 'idle' ? idlePlace(actor.gladiatorId, slotIndex) : null;
  const variants = VARIANTS[kind];
  const bot = actor.botTeam === 'ludus-nimbus';
  const look = lookFor(actor.appearance ?? null, actor.gladiatorId, actor.equipmentSilhouettes,
    bot ? null : actor.looks?.skin, manifest, bot ? NO_EXTRAS : activeExtras(actor.looks, nowMs), cut);
  return {
    gladiatorId: actor.gladiatorId,
    slotIndex,
    kind,
    zone: idle === 'dummies' ? 'training' : idle === 'campfire' || idle === 'stroll' ? 'rest' : ZONE_FOR[kind],
    variant: idle === 'dummies' ? 'practice' : idle === 'campfire' ? pick<Variant>([['sit', 1], ['eat', 1]], seed >>> 8)
      : variants.length ? pick(variants, seed >>> 8) : null,
    offsetMs: seed % 12_007,
    tint: look.tint,
    layers: look.layers,
    sleepLayers: look.sleepLayers,
    dyes: look.dyes,
    idle,
  };
}

const FALLBACK: Record<ZoneId, Variant[]> = {
  training: ['weights', 'practice', 'spar'],
  rest: ['sleep', 'sit', 'eat'],
  arena: ['arena-staging', 'arena-ring'],
  merchants: ['browse'],
  'expedition-gate': ['browse'],
};
const OVERFLOW_ACTION: Record<ZoneId, ActionId> = { training: 'weights', rest: 'sleep', arena: 'idle', merchants: 'idle', 'expedition-gate': 'idle' };
const PAIRED = new Set<Variant>(['spar', 'arena-ring']);

/** Stations a variant can use; gate departure spots double as orientation spots. */
function stationMatches(station: MapStation, variant: Variant): boolean {
  if (variant === 'browse') return station.kind === 'browse' || station.kind === 'depart';
  return station.kind === variant;
}

/**
 * Assign every visible actor a unique tile in its zone. Sparring variants are placed as
 * face-to-face pairs; when stations run out, actors fill free zone tiles.
 */
export type LayoutOptions = {
  manifest?: AssetManifest;
  /** Tiles players must not use (NPC posts). */
  reserved?: Iterable<string>;
  /**
   * Tiles nobody stands on: where a stall roof, the Arena wall or a tree would hide a gladiator (`hiddenTiles`, 2.0.3), or the
   * gate arch drawn over everyone would (`blockedCrowdTiles`, the Meadow camp, 2.0.4).
   */
  blocked?: Iterable<string>;
  /** The previous layout: unchanged actors keep their spots when others arrive or leave. */
  previous?: Map<string, Placement>;
  /** The time the looks are drawn at (default: now), so a dye that has ended is not drawn (`planActorRoutine`). */
  nowMs?: number;
  /** 2.0.8: the cut the looks are drawn in (default her cut); the camp draws the shared one while her sheet is not in. */
  cut?: Cut;
};

const AROUND_ARENA = new WeakMap<MapData, SpectatorSpot[]>();
/**
 * The ground just outside the Arena wall (the spectator spots), spread out (`spreadOut`): where Arena entrants stand once
 * the floor inside has no spot left where nobody would stand on top of another (2.0.3; about 39 entrants).
 */
function aroundArena(map: MapData): SpectatorSpot[] {
  let spots = AROUND_ARENA.get(map);
  if (!spots) AROUND_ARENA.set(map, spots = spreadOut(spectatorSpots(map)));
  return spots;
}

/**
 * A gladiator resting at home (Task 23.9; Task 23.8's PublicActor.resting) is neither placed nor away: it is not drawn in the
 * camp, and its previous spot is not kept for it.
 *
 * Patch 2.0.3 (the camp crowd fix): nobody stands on a `blocked` tile, and a crowd spreads out. A gladiator never takes a
 * station or tile where its body would overlap someone's (`crowding` 2) while another is free; otherwise it takes its
 * activity's stations first, in their order (the authored spots, some of them side by side on purpose); past the stations
 * it takes a free tile apart from everyone before one shoulder to shoulder, in tile order. Arena entrants for whom the floor
 * has no such spot left stand just outside the wall, facing it (`aroundArena`).
 *
 * Patch 2.0.6: idle gladiators take what the others leave, the strollers first. A stroller's stops are its own for the whole
 * slot, wherever on its walk it is, so nobody else is placed on one; choosing them before the other idle settle, who may have
 * stayed on from an earlier slot, keeps its walk the same for nearly every viewer. The other idle take the stations left, then
 * stay close to where the idle of their zone gather, the seats and tables, the dummies or the stalls (`IDLE_SPOTS`): free tiles
 * within `BESIDE_TILES` first, nearest first, and those at the Arena wall (`atArenaWall`) last of all. A stroller with no stop
 * left stays by the campfire.
 */
export function layoutCamp(all: PublicActor[], map: MapData, slotIndex: number, options: LayoutOptions = {}): {
  placements: Map<string, Placement>; away: PublicActor[]; sleepOverflow: string[];
} {
  const actors = all.filter(actor => !actor.resting);
  const placements = new Map<string, Placement>();
  const away: PublicActor[] = [];
  // People: tiles someone stands on (NPC posts and stations, placed gladiators); taken also holds the blocked tiles.
  const people = new Set<string>(options.reserved ?? []);
  const usedStations = new Set<string>();
  for (const zone of map.zones) for (const s of zone.stations) if (s.npc) people.add(`${s.x},${s.y}`);
  const taken = new Set<string>([...people, ...(options.blocked ?? [])]);
  const claim = (tiles: readonly TilePoint[]) => { for (const { x, y } of tiles) { taken.add(`${x},${y}`); people.add(`${x},${y}`); } };
  const routines = actors.map(a => planActorRoutine(a, slotIndex, options.manifest, options.nowMs, options.cut));
  // Keep previous spots for actors whose zone and variant did not change (and pairs whose partner stays).
  const previous = options.previous;
  const kept = new Set<string>();
  // The idle who would stay on from an earlier slot: they give way to whoever does something and to the new slot's strollers.
  const staying: Placement[] = [];
  if (previous) {
    const byId = new Map(routines.map(r => [r.gladiatorId, r]));
    for (const [id, prev] of previous) {
      const routine = byId.get(id);
      if (!routine) continue;
      // Someone who goes idle leaves its bed or its place on the ground for a spot where the idle gather, and the other way round.
      if (prev.routine.idle !== routine.idle) continue;
      // A stroller keeps its walk for its slot only, then plans a new one like someone who has just come.
      if (routine.idle === 'stroll') {
        if (!prev.stroll || prev.routine.slotIndex !== routine.slotIndex || prev.stroll.some(t => taken.has(`${t.x},${t.y}`))) continue;
        kept.add(id);
        claim(prev.stroll);
        placements.set(id, { ...prev, routine });
        continue;
      }
      if (routine.zone !== prev.zone || prev.routine.variant !== routine.variant || taken.has(`${prev.x},${prev.y}`)) continue;
      if (routine.idle !== null && prev.routine.slotIndex !== routine.slotIndex) { staying.push({ ...prev, routine }); continue; }
      if (prev.partnerId) {
        const partner = previous.get(prev.partnerId);
        const partnerRoutine = byId.get(prev.partnerId);
        if (!partner || !partnerRoutine || partnerRoutine.zone !== partner.zone || partner.routine.variant !== partnerRoutine.variant) continue;
      }
      kept.add(id);
      claim([prev]);
      if (prev.stationId) usedStations.add(prev.stationId);
      placements.set(id, { ...prev, routine });
    }
    // A pair stays together or not at all.
    for (const id of [...kept]) {
      const partnerId = placements.get(id)?.partnerId;
      if (partnerId && !kept.has(partnerId)) {
        const p = placements.get(id)!;
        kept.delete(id);
        placements.delete(id);
        taken.delete(`${p.x},${p.y}`);
        people.delete(`${p.x},${p.y}`);
        if (p.stationId) usedStations.delete(p.stationId);
      }
    }
  }
  const order = routines
    .map((routine, i) => ({ routine, actor: actors[i], rank: hashString(`${routine.gladiatorId}#${slotIndex}`) }))
    .sort((a, b) => a.rank - b.rank || a.routine.gladiatorId.localeCompare(b.routine.gladiatorId));

  const place = (routine: ActorRoutine, zone: ZoneId, x: number, y: number, facing: Direction, action: ActionId, stationId: string | null, partnerId?: string) => {
    claim([{ x, y }]);
    if (stationId) usedStations.add(stationId);
    placements.set(routine.gladiatorId, { gladiatorId: routine.gladiatorId, zone, x, y, facing, action, stationId, ...(partnerId ? { partnerId } : {}), routine });
  };
  const stationsOf = (zone: ZoneId) => map.zones.find(z => z.id === zone)!.stations.filter(s => !s.npc);
  const placeSolo = (routine: ActorRoutine, zone: ZoneId, preferred: Variant) => {
    // An idle gladiator never takes a bed, and stands (sits, eats, practises) where it overflows rather than lying down.
    const idle = routine.idle !== null && routine.zone === zone;
    const options = [preferred, ...FALLBACK[zone].filter(v => v !== preferred && !PAIRED.has(v) && !(idle && v === 'sleep'))];
    type Spot = { x: number; y: number; facing: Direction; action: ActionId; stationId: string | null };
    // Asserted, so the closures' assignments are not narrowed away.
    let best = null as (Spot & { rank: number[] }) | null;
    const consider = (spot: Spot, rank: number[]) => { if (!best || ranksBefore(rank, best.rank)) best = { ...spot, rank }; };
    const stations = stationsOf(zone).filter(s => !s.partner && !usedStations.has(s.id) && !taken.has(`${s.x},${s.y}`));
    options.forEach((variant, order) => stations.forEach((s, i) => {
      if (!stationMatches(s, variant)) return;
      const crowd = crowding(s, people);
      consider({ x: s.x, y: s.y, facing: s.facing, action: ACTION_FOR[variant], stationId: s.id }, [crowd === 2 ? 1 : 0, 0, order, i]);
    }));
    freeTiles(map, zone, taken).forEach((t, i) => {
      const crowd = crowding(t, people);
      const distance = idle ? idleSpotDistance(map, zone, t) : 0;
      consider({ x: t.x, y: t.y, facing: (routine.offsetMs & 1) === 0 ? 'se' : 'sw', action: idle ? ACTION_FOR[preferred] : OVERFLOW_ACTION[zone], stationId: null },
        [crowd === 2 ? 1 : 0, idle && atArenaWall(map, t) ? 3 : distance <= BESIDE_TILES ? 1 : 2, 0, crowd, distance, i]);
    });
    if (zone === 'arena') aroundArena(map).forEach((s, i) => {
      if (taken.has(`${s.x},${s.y}`)) return;
      const crowd = crowding(s, people);
      consider({ x: s.x, y: s.y, facing: s.facing, action: OVERFLOW_ACTION.arena, stationId: null }, [crowd === 2 ? 1 : 0, 3, 0, crowd, i]);
    });
    const spot = best;
    if (!spot) return false;
    place(routine, zone, spot.x, spot.y, spot.facing, spot.action, spot.stationId);
    return true;
  };

  /** Gives a stroller its stops: it stands on the first at the slot's start, looking toward the next. False when none is free. */
  const placeStroller = (routine: ActorRoutine) => {
    const stroll = strollStops(map, routine.gladiatorId, slotIndex, taken, people);
    if (!stroll.length) return false;
    const [{ x, y }] = stroll;
    const zone = map.zones.find(({ bounds: b }) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h)!.id as ZoneId;
    claim(stroll);
    placements.set(routine.gladiatorId, { gladiatorId: routine.gladiatorId, zone, x, y, facing: strollFacing(stroll, 0), action: 'idle', stationId: null, stroll, routine });
    return true;
  };

  const pending = new Map<ZoneId, { routine: ActorRoutine; variant: Variant }[]>();
  const strollers: ActorRoutine[] = [];
  const idlers: ActorRoutine[] = [];
  for (const { routine, actor } of order) {
    if (kept.has(routine.gladiatorId)) continue;
    if (!routine.zone) { away.push(actor); continue; }
    if (routine.idle !== null) { (routine.idle === 'stroll' ? strollers : idlers).push(routine); continue; }
    const variant = routine.variant!;
    if (PAIRED.has(variant)) {
      const list = pending.get(routine.zone) ?? [];
      list.push({ routine, variant });
      pending.set(routine.zone, list);
    } else {
      placeSolo(routine, routine.zone, variant);
    }
  }
  for (const [zone, list] of pending) {
    for (let i = 0; i + 1 < list.length; i += 2) {
      const [a, b] = [list[i], list[i + 1]];
      const station = stationsOf(zone).find(s => s.partner && stationMatches(s, a.variant) && s.facing === 'se' && !usedStations.has(s.id) && !taken.has(`${s.x},${s.y}`));
      const partner = station && stationsOf(zone).find(s => s.id === station.partner);
      if (station && partner && !taken.has(`${partner.x},${partner.y}`)) {
        place(a.routine, zone, station.x, station.y, 'se', ACTION_FOR[a.variant], station.id, b.routine.gladiatorId);
        place(b.routine, zone, partner.x, partner.y, 'sw', ACTION_FOR[b.variant], partner.id, a.routine.gladiatorId);
        continue;
      }
      const free = freeTiles(map, zone, taken);
      const spot = free.find(t => free.some(u => u.x === t.x + 1 && u.y === t.y - 1));
      if (spot) {
        place(a.routine, zone, spot.x, spot.y, 'se', ACTION_FOR[a.variant], null, b.routine.gladiatorId);
        place(b.routine, zone, spot.x + 1, spot.y - 1, 'sw', ACTION_FOR[b.variant], null, a.routine.gladiatorId);
        continue;
      }
      placeSolo(a.routine, zone, FALLBACK[zone][0]);
      placeSolo(b.routine, zone, FALLBACK[zone][0]);
    }
    if (list.length % 2 === 1) placeSolo(list[list.length - 1].routine, zone, FALLBACK[zone][0]);
  }
  // The idle, once everyone who does something has a place: the strollers, those who stay on, the rest.
  for (const routine of strollers) if (!placeStroller(routine)) idlers.push(routine);
  for (const spot of staying) {
    if (taken.has(`${spot.x},${spot.y}`) || crowding(spot, people) === 2) continue;
    kept.add(spot.gladiatorId);
    claim([spot]);
    if (spot.stationId) usedStations.add(spot.stationId);
    placements.set(spot.gladiatorId, spot);
  }
  for (const routine of idlers) if (!kept.has(routine.gladiatorId)) placeSolo(routine, routine.zone!, routine.variant!);
  const sleepOverflow = routines.filter(({ gladiatorId, variant }) =>
    variant === 'sleep' && !placements.get(gladiatorId)?.stationId?.startsWith('sleep-')).map(routine => routine.gladiatorId);
  return { placements, away, sleepOverflow };
}
