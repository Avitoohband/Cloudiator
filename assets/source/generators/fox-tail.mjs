// The secret fox's tail (2.0.7): the Camp Life reels' red tail (batch 74-78 `shared/`, made by that batch's
// tools/make_shared_art.py, project-original), so the game and the reels show one tail. The ten PNGs in assets/source/fox-tail are
// byte copies; `-evening` is the same tail lit like the camp's evening sheets. 24 x 17, anchored at pixel (0, 12), the middle of the
// cut base, which goes on the right edge of a tree trunk (mirrored on the left edge).
import { readFileSync } from 'node:fs';
import { PixelCanvas } from '../tools/canvas.mjs';
import { decodePng } from '../tools/png.mjs';

/** The tail's colors that the game's palette does not have (its outline is the palette's). */
export const FOX_INKS = {
  foxLight: '#ef8a43', foxFur: '#d8612b', foxShade: '#a8401f', foxTip: '#f4ede0', foxTipShade: '#cdbfae',
  foxDuskOutline: '#201b3a', foxDuskLight: '#b16b50', foxDuskFur: '#a24f3f', foxDuskShade: '#813937', foxDuskTip: '#b5afbb', foxDuskTipShade: '#9a8f99',
};

const NAMES = ['fox-tail', 'fox-tail-evening'].flatMap(set => [0, 1, 2, 3, 4].map(i => ({ set, i })));
export const FOX_TAIL_FILES = NAMES.map(({ set, i }) => `assets/source/fox-tail/${set}-${i}.png`);

export function renderFoxTail() {
  return NAMES.map(({ set, i }) => {
    const { width, height, rgba } = decodePng(readFileSync(new URL(`../fox-tail/${set}-${i}.png`, import.meta.url)));
    const canvas = new PixelCanvas(width, height);
    canvas.data.set(rgba);
    return { name: `${set}/${i}`, canvas, anchorX: 0, anchorY: 12, footprint: { w: 1, d: 1 }, sortY: 0, occludes: false, walkable: true, layer: 'object' };
  });
}
