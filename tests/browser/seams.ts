// Lines in a screenshot where two pieces of one picture meet (2.0.6: the Arena floor). A seam is one column that is darker or lighter
// than the picture on both sides of it over the whole height looked at; the art's own marks change from row to row, so their median is 0.

/** A decoded screenshot (assets/source/tools/png.mjs `decodePng`). */
export type Shot = { width: number; height: number; rgba: Uint8Array };

const luminance = ({ rgba, width }: Shot, x: number, y: number) => {
  const i = (y * width + x) * 4;
  return 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
};

/**
 * How far canvas column `x` stands out from the columns two to its left and right: the median over rows `top` to `bottom` of its
 * luminance (0-255) less theirs, below 0 for a dark line. `ratio` is the screenshot's pixels per canvas pixel (a phone's is over 1).
 */
export function columnStep(shot: Shot, x: number, top: number, bottom: number, ratio: number): number {
  const at = (column: number) => Math.floor((column + 0.5) * ratio);
  const steps: number[] = [];
  for (let y = Math.ceil(top * ratio); y < Math.floor(bottom * ratio); y += 1) {
    steps.push(luminance(shot, at(x), y) - (luminance(shot, at(x - 2), y) + luminance(shot, at(x + 2), y)) / 2);
  }
  steps.sort((a, b) => a - b);
  return steps[Math.floor(steps.length / 2)];
}
