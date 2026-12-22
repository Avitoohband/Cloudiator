// Shared by the Schedule atlas and the raid staging review.
import { PixelCanvas } from './canvas.mjs';
import { cardScenery } from '../generators/card-scenery.mjs';

export function fit(src, width, height) {
  if (src.width === width && src.height === height) return src;
  const out = new PixelCanvas(width, height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const col = Math.floor((x + .5) * src.width / width);
    const row = Math.floor((y + .5) * src.height / height);
    const i = (row * src.width + col) * 4;
    out.data.set(src.data.subarray(i, i + 4), (y * width + x) * 4);
  }
  return out;
}

export function scheduleBackdrop(frame, site, recipe) {
  const card = new PixelCanvas(216, 106).blit(frame('raid-art', recipe.sky), 0, 0);
  for (const [key, x, y, w, h] of recipe.layers) card.blit(fit(cardScenery(site, key), w, h), x, y);
  return card;
}
