// Level 15-30 gear looks: resolves a catalog or replay id to its drawn layer and places it in the gladiator's layer order.
// The art sits in the `looks` atlas (manifest `actors.gladiator.gear`); the base body layers stay on `gladiators`.
// 2.0.4 weapon skins, costume equipment (eyes) and dye boots sit in the `pets` atlas (`layerAtlas`); her cut (2.0.8) in `her`.
import manifest from '../../public/assets/manifest.json' with { type: 'json' };
import type { AssetManifest } from './assets';

export type GearSlot = 'weapon' | 'offHand' | 'head' | 'body' | 'feet';
export type GearRecord = {
  layer: string;
  level: number;
  kind: 'sword' | 'axe' | 'spear' | 'bow' | 'shield' | 'helm' | 'coat' | 'boots';
  slot: GearSlot;
  hands: 0 | 1 | 2;
};

const TEMPLATES: Readonly<Record<string, GearRecord>> = (manifest.actors.gladiator.gear?.templates ?? {}) as Record<string, GearRecord>;

/** The tier gear record of a catalog variant id ('skychain-helm:27:rare') or template id; null for generic and unknown ids. */
export function gearRecord(silhouette: string): GearRecord | null {
  const template = silhouette.split(':')[0];
  return Object.hasOwn(TEMPLATES, template) ? TEMPLATES[template] : null;
}

export const isGearLayer = (layer: string): boolean => layer.startsWith('gear-');

/**
 * The atlas layer of a drawn layer id: an eyes look over a full-body skin names a weapon, grip, shield or sleeve twice, as
 * `back:<layer>` and `front:<layer>` (`eyeShownLayers` shows one per frame); its frames are `<layer>/<action>/<dir>/<i>`.
 */
export function atlasLayer(id: string): string {
  return id.startsWith('back:') ? id.slice('back:'.length) : id.startsWith('front:') ? id.slice('front:'.length) : id;
}

const EXTRA_ATLASES = new WeakMap<AssetManifest, ReadonlyMap<string, string>>();

/**
 * The layers outside the gladiator and gear atlases, to their atlas: the 2.0.4 weapon skins, costume equipment (replacements,
 * grips, sleeves, belts) and dye boots (all `pets`), and her cut (2.0.8, `her`). Built once per manifest.
 */
function extraAtlases(manifest: AssetManifest): ReadonlyMap<string, string> {
  const prior = EXTRA_ATLASES.get(manifest);
  if (prior) return prior;
  const { weaponSkins, skinEquipment: eyes, dyes, her } = manifest.actors.gladiator;
  const atlases = new Map<string, string>();
  const add = (atlas: string | undefined, layers: readonly string[]) => { if (atlas) for (const layer of layers) atlases.set(layer, atlas); };
  add(weaponSkins?.atlas, Object.values(weaponSkins?.items ?? {}).map(item => item.layer));
  add(eyes?.atlas, [...Object.values(eyes?.replacements ?? {}), ...Object.values(eyes?.grips ?? {}), ...Object.values(eyes?.sleeves ?? {}),
    ...Object.values(eyes?.armed ?? {}).flatMap(armed => [armed.male, armed.female, armed.sleeve])]);
  add(dyes?.boots?.atlas, Object.values(dyes?.boots?.templates ?? {}));
  add(her?.atlas, (her?.layers ?? []).map(layer => layer.id));
  EXTRA_ATLASES.set(manifest, atlases);
  return atlases;
}

/**
 * The atlas that holds a layer's frames, for a drawn id with or without its `back:`/`front:` side: the 2.0.4 weapon skins,
 * costume equipment and dye boots and her cut use their records' atlas (`pets`, `her`), gear layers the gear atlas, everything
 * else the gladiator atlas.
 */
export function layerAtlas(id: string, manifest: AssetManifest): string {
  const layer = atlasLayer(id);
  const gladiator = manifest.actors.gladiator;
  const extra = extraAtlases(manifest).get(layer);
  if (extra) return extra;
  return isGearLayer(layer) && gladiator.gear ? gladiator.gear.atlas : gladiator.atlas;
}

/** The atlases a gladiator may need: the base one, the gear one (omitted when the manifest has none), `pets` (2.0.4) and `her` (2.0.8). */
export function actorAtlasKeys(manifest: AssetManifest): string[] {
  const gladiator = manifest.actors.gladiator;
  return [...new Set([gladiator.atlas, ...(gladiator.gear ? [gladiator.gear.atlas] : []), ...extraAtlases(manifest).values()])];
}
