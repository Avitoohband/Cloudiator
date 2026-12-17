// 2.0.4 dyes: the handoff's palette swap (a port of `assets/source/tools/skin-review.mjs` `applyDye`, byte for byte; tested) and
// the per-pixel exceptions it reads (`ui/dye-details.json`, loaded once). Pure apart from the fetch: Phaser scenes
// (src/game/dye-textures.ts), the DOM portraits (src/features/character/dyed-frames.ts) and the home room share it.
import type { DyeId } from '@domain/dyes';
import manifest from '../../public/assets/manifest.json' with { type: 'json' };
import type { AssetManifest } from './assets';

/** The manifest's dye tables: palettes, packs, the recolour role of each colour per layer, the details file and the dye boots. */
export type DyeTables = AssetManifest['actors']['gladiator']['dyes'];
/** Per full frame name (`<layer>/<action>/<dir>/<i>`), the pixel offsets (`64 * y + x`) of each role that overrides the colour table. */
export type DyeDetails = Record<string, Record<string, number[]>>;

const TABLES: DyeTables = (manifest as unknown as AssetManifest).actors.gladiator.dyes;

const hex = (r: number, g: number, b: number) => '#' + ((r << 16) | (g << 8) | b).toString(16).padStart(6, '0');
const rgbOf = (value: string) => [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16));

/**
 * Repaints one fresh 64x64 RGBA crop of `frameName` (before any tint, flip or scale) in `color`. Each opaque pixel takes its role
 * from the frame's details (an exception, `keep` included) or else from its layer's colour table; `keep` and a colour with no role
 * stay as they are. A layer with no dye entry (the body, a costume, a weapon skin) is left unchanged.
 */
export function applyDye(px: Uint8ClampedArray, frameName: string, color: DyeId, tables: DyeTables, details: DyeDetails): void {
  const layer = tables.layers[frameName.split('/')[0]];
  if (!layer) return;
  const roles: string[] = [];
  for (const [role, offsets] of Object.entries(details[frameName] ?? {})) for (const offset of offsets) roles[offset] = role;
  const palette = tables.palettes[color].colors;
  for (let i = 0; i < px.length; i += 4) if (px[i + 3]) {
    const role = roles[i / 4] ?? layer.colors[hex(px[i], px[i + 1], px[i + 2])];
    if (role && role !== 'keep') { const [r, g, b] = rgbOf(palette[role]); px[i] = r; px[i + 1] = g; px[i + 2] = b; }
  }
}

const loads = new Map<string, Promise<DyeDetails>>();
const known = new Map<string, DyeDetails>();

/** The dye details served under `assetBase` (`assetBase + tables.details`), fetched once; a failed fetch is asked again next time. */
export function loadDyeDetails(assetBase: string): Promise<DyeDetails> {
  let load = loads.get(assetBase);
  if (!load) {
    load = fetch(`${assetBase}${TABLES.details}`)
      .then(response => {
        if (!response.ok) throw new Error(`Could not load the dye details (${response.status})`);
        return response.json() as Promise<DyeDetails>;
      })
      .then(details => { known.set(assetBase, details); return details; })
      .catch(error => { loads.delete(assetBase); throw error; });
    loads.set(assetBase, load);
  }
  return load;
}

/** A scene that loaded the details with its own loader hands them over here, so nobody fetches them again. */
export function keepDyeDetails(assetBase: string, details: DyeDetails): void {
  if (known.has(assetBase)) return;
  known.set(assetBase, details);
  loads.set(assetBase, Promise.resolve(details));
}

/** The details already loaded under `assetBase`, or null before they are. */
export function dyeDetailsNow(assetBase: string): DyeDetails | null {
  return known.get(assetBase) ?? null;
}
