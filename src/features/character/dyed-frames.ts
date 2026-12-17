// 2.0.4 dyes in the DOM portraits: a dyed layer's frame is cropped from its atlas image, repainted by `applyDye` (the review sheet's
// palette swap) and kept as a PNG data URL; the most recent 512 are remembered (a portrait's idle loop is four frames a dyed layer).
// A layer is drawn only once all its frames are ready, so it never shows undyed or blinks between frames.
import { useEffect, useState } from 'react';
import type { DyeId } from '@domain/dyes';
import rawManifest from '../../../public/assets/manifest.json';
import type { AssetManifest } from '../../game/assets';
import { applyDye, loadDyeDetails, type DyeDetails, type DyeTables } from '../../game/dye-swap';
import { atlasImage, type Atlas } from './look-atlas';
import { PREVIEW_FRAME_COUNT, frameId, type PreviewLayer } from './look-picker';

/** How many dyed frames the page keeps. */
export const DYED_FRAME_LIMIT = 512;
/** Where the DOM serves the game's art (as `atlasImage`). */
const ASSET_BASE = '/assets/';
const TABLES: DyeTables = (rawManifest as unknown as AssetManifest).actors.gladiator.dyes;

type Rect = { x: number; y: number; w: number; h: number };
const images = new Map<string, Promise<CanvasImageSource>>();
/** The dyed frames by color, frame and image, oldest first (a hit moves to the end). */
const frames = new Map<string, Promise<string>>();
const ready = new Map<string, string>();
const keyOf = (imageUrl: string, frameName: string, color: DyeId) => `${color}|${frameName}|${imageUrl}`;

function loadImage(url: string): Promise<CanvasImageSource> {
  let load = images.get(url);
  if (!load) {
    load = new Promise<CanvasImageSource>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error(`Could not load ${url}`));
      image.src = url;
    }).catch(error => { images.delete(url); throw error; });
    images.set(url, load);
  }
  return load;
}

/** The PNG data URL of one frame of `imageUrl` (its rectangle `frame`, named `frameName`) repainted in `color`. */
export function dyedFrameUrl(imageUrl: string, frame: Rect, frameName: string, color: DyeId, tables: DyeTables, details: DyeDetails): Promise<string> {
  const key = keyOf(imageUrl, frameName, color);
  const known = frames.get(key);
  if (known) {
    frames.delete(key);
    frames.set(key, known);
    return known;
  }
  const made: Promise<string> = loadImage(imageUrl).then(source => {
    const canvas = document.createElement('canvas');
    canvas.width = frame.w;
    canvas.height = frame.h;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('No 2D canvas for a dyed frame');
    context.drawImage(source, frame.x, frame.y, frame.w, frame.h, 0, 0, frame.w, frame.h);
    const pixels = context.getImageData(0, 0, frame.w, frame.h);
    applyDye(pixels.data, frameName, color, tables, details);
    context.putImageData(pixels, 0, 0);
    const url = canvas.toDataURL('image/png');
    if (frames.get(key) === made) ready.set(key, url);
    return url;
  });
  made.catch(() => { if (frames.get(key) === made) frames.delete(key); });
  frames.set(key, made);
  while (frames.size > DYED_FRAME_LIMIT) {
    const oldest = frames.keys().next().value as string;
    frames.delete(oldest);
    ready.delete(oldest);
  }
  return made;
}

/** A dyed frame already made (and still kept), or null. */
export function dyedFrameNow(imageUrl: string, frameName: string, color: DyeId): string | null {
  return ready.get(keyOf(imageUrl, frameName, color)) ?? null;
}

/**
 * The dyed frames of a portrait's dyed layers (all `frameCount` idle frames of each), made in the background: returns the URL of a
 * dyed layer's frame once every frame of that layer is ready, else null (the layer is not drawn yet). Re-renders when they are.
 */
export function useDyedFrames(layers: readonly PreviewLayer[], atlases: ReadonlyMap<string, Atlas>, frameCount: number = PREVIEW_FRAME_COUNT):
  (layer: PreviewLayer, frame: number) => string | null {
  const [, setMade] = useState(0);
  const wanted = layers.filter(layer => layer.dye && atlases.has(layer.atlas));
  const signature = wanted.map(layer => `${layer.id}:${layer.dye}:${layer.atlas}`).join(',');
  useEffect(() => {
    if (!signature) return;
    let live = true;
    loadDyeDetails(ASSET_BASE).then(details => Promise.all(wanted.flatMap(layer => {
      const table = atlases.get(layer.atlas)!;
      return Array.from({ length: frameCount }, (_, i) => {
        const name = frameId(layer.id, i), rect = table.frames[name]?.frame;
        return rect ? dyedFrameUrl(atlasImage(layer.atlas), rect, name, layer.dye!, TABLES, details) : Promise.reject(new Error(`No frame ${name}`));
      });
    }))).then(() => { if (live) setMade(n => n + 1); }, () => { /* The dyed art did not load: the layer is not drawn. */ });
    return () => { live = false; };
    // The signature names every wanted layer, its color and its atlas.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature, frameCount]);
  return (layer, frame) => {
    if (!layer.dye) return null;
    const image = atlasImage(layer.atlas);
    for (let i = 0; i < frameCount; i += 1) if (!dyedFrameNow(image, frameId(layer.id, i), layer.dye)) return null;
    return dyedFrameNow(image, frameId(layer.id, frame), layer.dye);
  };
}
