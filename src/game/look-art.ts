// 2.0.4: the art a map scene needs for the gladiator looks it draws (the expedition, the trip's camp chapters, the dungeon). The
// base and gear atlases load as before; the `pets` atlas (weapon skins, equipment eyes, dye boots: 3584 x 3584, about 49 MiB
// decoded) and the dye details only when a look draws from them, at preload for the first looks and at runtime for a later one.
import type * as PhaserNS from 'phaser';
import type { DyeId } from '@domain/dyes';
import type { AssetManifest } from './assets';
import { atlasLayer, spriteLayers, type LayerLook } from './actors';
import { dyeDetailsNow, loadDyeDetails, type DyeDetails } from './dye-swap';
import { drawnLayer, releaseTextures } from './dye-textures';
import { actorAtlasKeys, layerAtlas } from './gear-looks';

type Sprite = PhaserNS.GameObjects.Sprite;
/** A drawn look: its layers awake and asleep, its tints and (2.0.4) its running dyes by atlas layer. */
export type DrawnLook = LayerLook & { tint: { skin: number; cloth: number; hair: number }; dyes?: Readonly<Record<string, DyeId>> };
const NO_DYES: Readonly<Record<string, DyeId>> = Object.freeze({});

/** The atlases a look's layers come from. */
const atlasesOf = (manifest: AssetManifest, look: LayerLook) => new Set([...look.layers, ...look.sleepLayers].map(id => layerAtlas(id, manifest)));

/**
 * The actor atlases a scene loads for `looks`: the gladiator and gear atlases always (as before 2.0.4), any other (the `pets`
 * atlas) only when one of the looks draws a layer from it.
 */
export function lookAtlasKeys(manifest: AssetManifest, looks: readonly LayerLook[]): string[] {
  const gladiator = manifest.actors.gladiator;
  const always = new Set([gladiator.atlas, ...(gladiator.gear ? [gladiator.gear.atlas] : [])]);
  const used = new Set(looks.flatMap(look => [...atlasesOf(manifest, look)]));
  return actorAtlasKeys(manifest).filter(key => always.has(key) || used.has(key));
}

/** Whether a look draws a running dye. */
export const drawsDye = (look: { dyes?: Readonly<Record<string, DyeId>> }): boolean => !!look.dyes && Object.keys(look.dyes).length > 0;

/** The dyes a look is drawn in now: none before the details are known (the dyed layers are drawn undyed until then). */
export const dyesDrawn = (look: { dyes?: Readonly<Record<string, DyeId>> }, details: DyeDetails | null): Readonly<Record<string, DyeId>> =>
  details && look.dyes ? look.dyes : NO_DYES;

/** Whether a scene has every atlas a look draws from loaded, and its dye details if it draws a dye. */
export function lookArtReady(scene: Pick<PhaserNS.Scene, 'textures'>, manifest: AssetManifest, look: DrawnLook, details: DyeDetails | null): boolean {
  return [...atlasesOf(manifest, look)].every(key => scene.textures.exists(key)) && (!drawsDye(look) || !!details);
}

/** Atlases being loaded at runtime, per game (texture manager) and key, so two scenes of one game share a load. */
const LOADING = new WeakMap<object, Map<string, Promise<void>>>();

function loadAtlas(scene: Pick<PhaserNS.Scene, 'textures'>, manifest: AssetManifest, atlasData: Record<string, unknown>, assetBase: string, key: string): Promise<void> {
  const textures = scene.textures;
  if (textures.exists(key)) return Promise.resolve();
  let loading = LOADING.get(textures);
  if (!loading) LOADING.set(textures, loading = new Map());
  const known = loading.get(key);
  if (known) return known;
  const def = manifest.atlases[key];
  const load = new Promise<void>((resolve, reject) => {
    const image = new window.Image();
    image.onload = () => {
      if (!textures.exists(key) && !textures.addAtlas(key, image, atlasData[def.data] as object)) reject(new Error(`could not add ${key}`));
      else resolve();
    };
    image.onerror = () => reject(new Error(`could not load ${key}`));
    image.src = `${assetBase}${def.image}`;
  }).finally(() => loading!.delete(key));
  loading.set(key, load);
  return load;
}

/**
 * 2.0.7 (plan Task 11, ruling R3): the atlas a pet's record names (`pets` for the dogs, the deer and the cats, the owl's own `owl`), loaded
 * into a running scene the first time a trip draws that pet; two scenes of one game share the load. Rejects when it cannot load.
 */
export function loadPetAtlas(scene: Pick<PhaserNS.Scene, 'textures'>, manifest: AssetManifest, atlasData: Record<string, unknown>, assetBase: string, key: string): Promise<void> {
  if (!manifest.atlases[key]) return Promise.reject(new Error(`unknown atlas ${key}`));
  return loadAtlas(scene, manifest, atlasData, assetBase, key);
}

/**
 * Loads into a running scene what a later look needs and the scene lacks: its atlases and, for a running dye, the dye details.
 * Resolves with the details (null when the look draws no dye); rejects when some art did not load.
 */
export async function loadLookArt(scene: Pick<PhaserNS.Scene, 'textures'>, manifest: AssetManifest, atlasData: Record<string, unknown>, assetBase: string,
  look: DrawnLook): Promise<DyeDetails | null> {
  const [details] = await Promise.all([
    drawsDye(look) ? dyeDetailsNow(assetBase) ?? loadDyeDetails(assetBase) : Promise.resolve(dyeDetailsNow(assetBase)),
    ...[...atlasesOf(manifest, look)].map(key => loadAtlas(scene, manifest, atlasData, assetBase, key)),
  ]);
  return details;
}

/** One drawn layer of a hero: its id, the atlas layer its frames are named by (an eyes copy draws its atlas layer's) and its sprite. */
export type HeroLayer = { id: string; prefix: string; sprite: Sprite };

/**
 * One sprite for every layer a look wears awake or asleep (the hair sits under head gear), the scene shows the set for each action
 * and frame (`visibleLayers`). A dyed layer draws from its generated dyed texture (held until `releaseHero`) and takes no tint; a
 * layer whose atlas is not loaded is left out.
 */
export function heroSprites(scene: PhaserNS.Scene, manifest: AssetManifest, look: DrawnLook, details: DyeDetails | null): HeroLayer[] {
  const dyes = dyesDrawn(look, details);
  return spriteLayers(look).filter(id => scene.textures.exists(layerAtlas(id, manifest))).map(id => {
    const prefix = atlasLayer(id);
    const { texture, tint } = drawnLayer(scene, manifest, id, dyes, details);
    const sprite = scene.add.sprite(0, 0, texture, `${prefix}/idle/se/0`);
    if (tint) sprite.setTint(look.tint[tint]);
    return { id, prefix, sprite };
  });
}

/** The texture keys a hero's sprites draw from, read before the sprites are destroyed and released after (`releaseTextures`). */
export const heroTextures = (layers: readonly HeroLayer[]): string[] => layers.map(layer => layer.sprite.texture.key);
export const releaseHero = (scene: Pick<PhaserNS.Scene, 'textures'>, textures: readonly string[]): void => releaseTextures(scene, textures);

/** Whether two looks draw the same: layers, tints, dyes, and the name and key a scene labels them with. */
export function sameLook<T extends DrawnLook & { name?: string; key?: string }>(a: T, b: T): boolean {
  const dyes = (look: T) => Object.entries(look.dyes ?? {}).map(([layer, color]) => `${layer}:${color}`).sort().join('+');
  return a.layers.join('+') === b.layers.join('+') && a.sleepLayers.join('+') === b.sleepLayers.join('+') && a.name === b.name && a.key === b.key
    && a.tint.skin === b.tint.skin && a.tint.cloth === b.tint.cloth && a.tint.hair === b.tint.hair && dyes(a) === dyes(b);
}
