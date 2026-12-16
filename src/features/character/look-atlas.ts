// The actor atlases for the DOM sprites (the creation dialog's look preview, the profile card's portrait, the practice dummy): the
// base gladiator atlas and the gear `looks` atlas, each frame table loaded once on first use as a separate chunk (so the camp does
// not carry them), and each image served as the game serves it.
import rawManifest from '../../../public/assets/manifest.json';

export type Atlas = { frames: Record<string, { frame: { x: number; y: number; w: number; h: number } }>; meta: { size: { w: number; h: number } } };
const atlasImages = (rawManifest as unknown as { atlases: Record<string, { image: string }> }).atlases;
/** The atlas image of a manifest key, served as the game serves it (`assetBase` '/assets/'). */
export const atlasImage = (key: string): string => `/assets/${atlasImages[key].image}`;
/** The gladiator atlas image (the base body, clothes and hair). */
export const ATLAS_IMAGE = atlasImage('gladiators');

const IMPORTS: Record<string, () => Promise<{ default: unknown }>> = {
  gladiators: () => import('../../../public/assets/actors/gladiators.json'),
  looks: () => import('../../../public/assets/ui/looks.json'),
};
const loads = new Map<string, Promise<Atlas>>();
/** The frame table of a manifest atlas key, loaded once (a failed load is asked again next time). */
export function loadAtlas(key = 'gladiators'): Promise<Atlas> {
  let load = loads.get(key);
  if (!load) {
    const read = IMPORTS[key];
    if (!read) return Promise.reject(new Error(`No DOM atlas ${key}`));
    load = read().then(module => module.default as Atlas).catch(error => { loads.delete(key); throw error; });
    loads.set(key, load);
  }
  return load;
}
