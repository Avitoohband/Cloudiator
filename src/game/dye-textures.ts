// 2.0.4 dyes in Phaser: one generated canvas texture per dyed layer and color in a game (`dye:<layer>:<color>`), holding all of
// the layer's untrimmed 64x64 frames repainted by `applyDye`, each added under its atlas name with the source frame's pivot. Every
// sprite that draws it holds one count; the texture is removed when the last one lets go, so a dyed actor that leaves frees its
// images (2.0.4 has a phone memory check: a dyed gladiator holds one 576x512 texture per dyed layer).
import type * as PhaserNS from 'phaser';
import type { DyeId } from '@domain/dyes';
import type { AssetManifest } from './assets';
import { applyDye, type DyeDetails, type DyeTables } from './dye-swap';
import { atlasLayer, layerAtlas } from './gear-looks';

type TextureScene = Pick<PhaserNS.Scene, 'textures'>;
const DYED = 'dye:';
const CELL = 64;
const COLUMNS = 9;

/** The key of a layer's dyed texture. */
export const dyedTextureKey = (layer: string, color: DyeId): string => `${DYED}${layer}:${color}`;
export const isDyedTexture = (key: string): boolean => key.startsWith(DYED);

/** How many sprites hold each dyed texture, per game (its texture manager). */
const HOLDERS = new WeakMap<object, Map<string, number>>();
function holdersOf(textures: object): Map<string, number> {
  let holders = HOLDERS.get(textures);
  if (!holders) HOLDERS.set(textures, holders = new Map());
  return holders;
}

/**
 * The texture of `layer` in `color`, built on first use from the atlas `atlasKey` and shared after that; each call holds one
 * count until `releaseDyedTexture`. Cell `i` of the canvas sits at `((i % 9) * 64, floor(i / 9) * 64)`.
 */
export function acquireDyedTexture(scene: TextureScene, atlasKey: string, layer: string, color: DyeId, tables: DyeTables, details: DyeDetails): string {
  const textures = scene.textures;
  const key = dyedTextureKey(layer, color);
  const holders = holdersOf(textures);
  const held = holders.get(key) ?? 0;
  if (held > 0 && textures.exists(key)) {
    holders.set(key, held + 1);
    return key;
  }
  if (textures.exists(key)) textures.remove(key);
  const source = textures.get(atlasKey);
  const names = source.getFrameNames().filter(name => name.startsWith(`${layer}/`));
  const canvas = textures.createCanvas(key, COLUMNS * CELL, Math.max(1, Math.ceil(names.length / COLUMNS)) * CELL);
  if (!canvas) throw new Error(`Could not make the dyed texture ${key}`);
  const context = canvas.getContext();
  names.forEach((name, i) => {
    const frame = source.get(name);
    const x = (i % COLUMNS) * CELL, y = Math.floor(i / COLUMNS) * CELL;
    context.drawImage(frame.source.image as CanvasImageSource, frame.cutX, frame.cutY, frame.cutWidth, frame.cutHeight, x, y, frame.cutWidth, frame.cutHeight);
    const pixels = context.getImageData(x, y, CELL, CELL);
    applyDye(pixels.data, name, color, tables, details);
    context.putImageData(pixels, x, y);
    const added = canvas.add(name, 0, x, y, CELL, CELL);
    if (added) {
      added.customPivot = frame.customPivot;
      added.pivotX = frame.pivotX;
      added.pivotY = frame.pivotY;
    }
  });
  canvas.refresh();
  holders.set(key, 1);
  return key;
}

/** Lets go of one count of a dyed texture; the last one removes it. An atlas key (or an unknown one) is ignored. */
export function releaseDyedTexture(scene: TextureScene, key: string): void {
  if (!isDyedTexture(key)) return;
  const holders = holdersOf(scene.textures);
  const held = holders.get(key) ?? 0;
  if (held <= 0) return;
  if (held > 1) { holders.set(key, held - 1); return; }
  holders.delete(key);
  if (scene.textures.exists(key)) scene.textures.remove(key);
}

/** Lets go of the dyed textures among `keys` (sprites' texture keys, read before they were destroyed); atlases stay. */
export function releaseTextures(scene: TextureScene, keys: Iterable<string>): void {
  for (const key of keys) releaseDyedTexture(scene, key);
}

/** The dyed textures a game holds now (the phone memory check and the browser tests read it). */
export function dyedTextureCount(game: Pick<PhaserNS.Game, 'textures'>): number {
  return HOLDERS.get(game.textures)?.size ?? 0;
}

/**
 * The texture a scene draws a layer id from: the layer's dyed texture while `dyes` names a color for its atlas layer and the
 * details are known (one count held), else the layer's atlas. A dyed layer whose atlas is not loaded draws from the atlas key.
 */
export function layerTexture(scene: TextureScene, manifest: AssetManifest, id: string, dyes: Readonly<Record<string, DyeId>>, details: DyeDetails | null): string {
  const atlas = layerAtlas(id, manifest);
  const layer = atlasLayer(id);
  const color = details && Object.hasOwn(dyes, layer) ? dyes[layer] : null;
  if (!color || !scene.textures.exists(atlas)) return atlas;
  return acquireDyedTexture(scene, atlas, layer, color, manifest.actors.gladiator.dyes, details!);
}
