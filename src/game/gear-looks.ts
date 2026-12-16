// Level 15-30 gear looks: resolves a catalog or replay id to its drawn layer and places it in the gladiator's layer order.
// The art sits in the `looks` atlas (manifest `actors.gladiator.gear`); the base body layers stay on `gladiators`.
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

/** The atlas that holds a layer's frames: gear layers use the gear atlas, everything else the gladiator atlas. */
export function layerAtlas(layer: string, manifest: AssetManifest): string {
  const gladiator = manifest.actors.gladiator;
  return isGearLayer(layer) && gladiator.gear ? gladiator.gear.atlas : gladiator.atlas;
}

/** The atlases a gladiator needs: the base one and the gear one (omitted when the manifest has none). */
export function actorAtlasKeys(manifest: AssetManifest): string[] {
  const gladiator = manifest.actors.gladiator;
  return [...new Set([gladiator.atlas, ...(gladiator.gear ? [gladiator.gear.atlas] : [])])];
}
