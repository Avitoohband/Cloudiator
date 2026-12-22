// Painter's-order depth for props, shared by the offline renderers. src/game/depth.ts mirrors
// this logic for the game and tests/assets checks the two agree.
// Actors sort at the screen y of their feet; slices and one-tile props sort half a pixel earlier so
// actors win ties.

export const SLICE_WIDTH = 32;
export const TIE_BIAS = 0.5;
/** A slice at or beyond a footprint corner sorts this far (px) before its front edge, so a one-tile prop behind the corner is covered. */
export const CORNER_BIAS = 0.49;
/** Every other slice sorts this far before its front edge, so a one-tile prop in front of the footprint stays in front. */
export const INNER_BIAS = 0.51;

/** Screen y (relative to the anchor) of a W x D footprint's front edge at horizontal offset `u`. */
export function frontEdgeY({ w, d }, u) {
  const clamped = Math.min(32 * w, Math.max(-32 * d, u));
  const south = 32 * (w - d);
  return clamped <= south ? 16 * d + (clamped + 32 * d) / 2 : 16 * (w + d) - (clamped - south) / 2;
}

export function needsSlices({ w, d }, layer) {
  return layer === 'object' && w + d > 2;
}

/**
 * Depth offset of the slice centred `centre` px from the anchor. A one-tile prop on the tile behind a corner ties with the
 * outermost slice and a diagonal one in front of a corner ties with the next slice in; creation order alone would cut a prop
 * in two at the slice line, so the corner slice sorts after the first and before the second.
 */
export function sliceDepthOffset(footprint, centre) {
  const atCorner = centre <= -32 * footprint.d || centre >= 32 * footprint.w;
  return frontEdgeY(footprint, centre) - (atCorner ? CORNER_BIAS : INNER_BIAS);
}

/** 32px slices covering [imageLeft, imageLeft + imageWidth) relative to the anchor. */
export function propSlices(footprint, imageLeft, imageWidth) {
  const slices = [];
  const first = Math.floor((imageLeft + SLICE_WIDTH / 2) / SLICE_WIDTH);
  const last = Math.ceil((imageLeft + imageWidth - SLICE_WIDTH / 2) / SLICE_WIDTH);
  for (let k = first; k <= last; k += 1) {
    const left = Math.max(imageLeft, k * SLICE_WIDTH - SLICE_WIDTH / 2);
    const right = Math.min(imageLeft + imageWidth, k * SLICE_WIDTH + SLICE_WIDTH / 2);
    if (right > left) slices.push({ left, width: right - left, depthOffset: sliceDepthOffset(footprint, k * SLICE_WIDTH) });
  }
  return slices;
}

const FLOOR = -1_000_000;
const FOREGROUND = 1_000_000;

/**
 * How to draw one placed prop: a list of horizontal ranges (relative to the anchor) and their
 * depth offsets from the anchor's screen y. Floor and foreground props use large offsets.
 */
export function drawSlices(prop, frame) {
  const whole = depthOffset => [{ left: -frame.anchorX, width: frame.w, depthOffset }];
  if (prop.layer === 'floor') return whole(FLOOR);
  if (prop.layer === 'foreground') return whole(FOREGROUND);
  if (prop.slices?.length) return prop.slices;
  if (needsSlices({ w: prop.w, d: prop.d }, prop.layer)) return propSlices({ w: prop.w, d: prop.d }, -frame.anchorX, frame.w);
  return whole(prop.sortY - TIE_BIAS);
}
