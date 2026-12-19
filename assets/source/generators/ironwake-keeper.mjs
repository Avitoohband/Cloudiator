// A walking capstan. The chain passes through the brass cuff of the far fist.
// Small cells face SE like the creatures. The four wide cues face left like Veyr.
import { PixelCanvas } from '../tools/canvas.mjs';

const steel = PixelCanvas.shade('steel1', 'steel3', 'dusk5');
const blue = PixelCanvas.shade('water2', 'water3', 'dusk3');
const brass = PixelCanvas.shade('gold1', 'gold2', 'wood2');
const dark = PixelCanvas.shade('dusk6', 'dusk4', 'dusk2');

// Offsets are from the breastplate. Track both fists, the chain's weight and
// the two planted feet separately so the weapon trails the step.
const poses = {
  idle: [
    {}, { y: -1, weight: [23, 17] }, { y: -1, grip: [15, 1], weight: [24, 16] },
    { weight: [24, 16] },
  ],
  walk: [
    { step: 6, hand: [-13, 7], grip: [14, 1], weight: [21, 16] },
    { step: 3, y: -1, farUp: 3, hand: [-12, 8], weight: [22, 17] },
    { step: -3, y: -1, farUp: 2, hand: [-9, 8], grip: [16, 0], weight: [24, 15] },
    { step: -6, hand: [-7, 7], grip: [16, -1], weight: [24, 13] },
    { step: -3, y: -1, nearUp: 3, hand: [-8, 8], weight: [24, 14] },
    { step: 3, y: -1, nearUp: 2, hand: [-11, 8], grip: [14, 2], weight: [23, 16] },
  ],
  attack: [
    { x: -3, y: 1, grip: [13, -10], weight: [23, -3], hand: [-7, 6] },
    { x: -1, y: -1, grip: [16, -9], weight: [20, -21], hand: [-11, 7] },
    { x: 2, y: 3, step: -3, grip: [15, 1], weight: [22, 6], hand: [-14, 5] },
    { x: 1, y: 3, step: -2, grip: [13, 6], weight: [23, 17] },
  ],
  hit: [
    { x: -5, y: 1, tilt: -2, grip: [13, 6], weight: [27, 16], hand: [-13, 7] },
    { x: -2, y: 2, tilt: -1, grip: [12, 6], weight: [23, 17] },
  ],
  defend: [
    { x: -1, y: 3, grip: [15, -4], weight: [20, 12], hand: [2, 1], tilt: 1 },
    { x: -2, y: 4, grip: [14, -5], weight: [20, 11], hand: [4, -1], tilt: 2 },
  ],
  evade: [
    { y: 3, grip: [13, 4], weight: [24, 13] },
    { x: -6, y: -2, nearUp: 5, farUp: 6, hand: [-8, 4], weight: [30, 11] },
    { x: -4, y: 3, grip: [12, 3], weight: [25, 15] },
  ],
  defeat: [
    { x: -2, y: 2, tilt: 2, grip: [13, 6], weight: [25, 18] },
    { x: 1, y: 9, tilt: 3, hand: [-10, 13], grip: [13, 9], weight: [23, 12] },
    { x: -4, y: 10, tilt: 3, hand: [-11, 11], grip: [14, 8], weight: [26, 10] },
    { fallen: true },
  ],
  victory: [
    { hand: [-14, 1], grip: [15, -4], weight: [24, 9] },
    { y: -1, hand: [-15, -12], grip: [13, -13], weight: [24, -3] },
    { y: -2, nearUp: 2, farUp: 2, hand: [-16, -16], grip: [15, -16], weight: [24, -9] },
    { hand: [-15, -14], grip: [15, -15], weight: [20, -2] },
  ],
};

// Draw the shank and two swept flukes of the Redoubt's anchor emblem.
function chain(c, ax, ay, bx, by, sag) {
  const length = Math.hypot(bx - ax, by - ay);
  const n = Math.max(2, Math.round((length + sag * .6) / 4));
  const point = t => [Math.round(ax + (bx - ax) * t), Math.round(ay + (by - ay) * t + 4 * sag * t * (1 - t))];
  for (let i = 0; i < n; i++) {
    const [x, y] = point(i / n), [x2, y2] = point((i + 1) / n);
    if (i % 2) c.stamp(c.mask().line(x, y, x2, y2, 2), steel);
    else {
      c.stamp(c.mask().limb(x, y, x2, y2, 4, 4), steel);
      c.paint(c.mask().line(x, y, x2, y2), 'dusk2');
    }
  }
  const m = () => c.mask();
  c.stamp(m().rect(bx - 1, by - 4, 3, 10).rect(bx - 3, by - 4, 7, 2)
    .curve([[bx - 5, by], [bx - 4, by + 3], [bx, by + 5], [bx + 3, by + 3], [bx + 4, by]], 2), steel);
  c.paint(m().rect(bx - 3, by - 4, 7, 2), brass);
  c.paint(m().line(bx - 1, by - 1, bx - 1, by + 3), 'water1');
  c.set(bx, by - 3, 'dusk2');
}

function figure(c, p, ox, oy, down = false) {
  const { x: dx = 0, y: dy = 0, step = 0, tilt = 0, grip = [15, 2], hand = [-10, 8],
    weight = [24, 17], nearUp = 0, farUp = 0, sag = 2 } = p;
  const x = ox + dx, y = oy + dy;
  const m = () => c.mask();
  const poly = points => m().polygon(points.map(([a, b]) => [x + a, y + b]));
  const strake = (color, ...points) => c.paint(poly(points), color);
  // Slashed tidecloth streams away from the knee.
  const hem = 21 - dy - nearUp;
  c.stamp(poly([[-10, -2], [4, 2], [5, hem - 2], [-4, hem], [-6, hem - 3],
    [-10, hem + 1], [-11, hem - 2], [-19, hem], [-15, hem - 8]]), 'dusk3');
  strake('water3', [-10, 1], [-6, 5], [-11, hem - 5], [-17, hem - 2]);
  strake('water2', [-13, 10], [-16, hem - 4], [-14, hem - 5]);
  for (const side of [1, -1]) {
    const fx = ox + Math.round(dx / 2) + side * (7 - step), fy = oy + 27 - (side > 0 ? farUp + 2 : nearUp);
    const knee = fx + 2;
    c.stamp(m().limb(x + 4 * side, y + 9, knee, fy - 9, 8, 7), dark);
    c.stamp(m().rect(fx - 3, fy - 10, 7, 10).rect(fx - 3, fy - 4, 11, 4), steel);
    c.paint(m().rect(fx - 2, fy - 6, 5, 2).rect(fx - 2, fy - 2, 9, 2), 'dusk3');
    c.paint(m().rect(fx + 2, fy - 4, 4, 1), 'steel1');
    c.set(fx + 1, fy - 4, 'dusk3');
    c.stamp(m().ellipse(knee, fy - 9, 4, 3), blue);
    c.paint(m().rect(knee - 2, fy - 10, 4, 1), 'water1');
  }
  const fist = ([a, b]) => {
    const u = x + a, v = y + b;
    c.stamp(m().rect(u - 4, v - 3, 9, 7).rect(u - 3, v - 4, 7, 9), steel);
    c.paint(m().rect(u - 4, v - 3, 3, 7), brass);
    c.paint(m().rect(u, v - 1, 4, 1).rect(u, v + 1, 4, 1), 'dusk4');
    c.set(u - 3, v, 'dusk2');
  };
  c.stamp(m().limb(x + 8, y - 3, x + grip[0], y + grip[1], 9, 7), dark);
  if (!down) chain(c, x + grip[0], y + grip[1], x + weight[0], y + weight[1], sag);
  fist(grip);
  c.stamp(poly([[-10, -5], [9, -5], [8, 8], [12, 15], [4, 18], [-4, 17], [-12, 14], [-9, 7]]), dark);
  for (const side of [-1, 1]) {
    const u = side * 8;
    c.stamp(poly([[u - 3, 8], [u + 3, 8], [u + 4, 14], [u, 16], [u - 4, 14]]), steel);
    c.paint(m().line(x + u - 2, y + 12, x + u + 2, y + 12), 'dusk5');
  }
  c.stamp(poly([[-3, 7], [6, 7], [7, 17], [3, 21], [-2, 18]]), blue);
  strake('teal1', [0, 12], [3, 15], [6, 12], [3, 18]);
  c.paint(m().rect(x - 7, y + 8, 15, 2), brass);
  c.stamp(m().rect(x, y + 7, 5, 4), brass);
  c.set(x + 2, y + 9, 'dusk3');
  // Convex cuirass. Stacked chevrons echo the split hem and the crown.
  c.stamp(poly([[-9, -5], [10, -5], [9, 3], [3, 7], [-5, 4]]), steel);
  strake('steel2', [-5, -4], [3, -3], [2, 4], [-5, 1]);
  strake('dusk4', [-7, 0], [3, 4], [10, 0], [4, 6], [0, 6]);
  strake('gold2', [-7, -4], [3, -1], [9, -4], [9, -2], [3, 1], [-7, -2]);
  c.stamp(m().ellipse(x + 3, y, 2.5, 2.5), brass);
  c.paint(m().rect(x + 2, y - 1, 2, 2), 'water1');
  // Underarm first, then the huge stepped spaulders.
  c.stamp(m().limb(x - 10, y, x - 10, y + 4, 8, 8)
    .limb(x - 10, y + 4, x + hand[0], y + hand[1], 8, 7), dark);
  for (const s of [1, -1]) {
    const u = s * 10;
    c.stamp(poly([[u - 5 * s, -6], [u, -10], [u + 5 * s, -11], [u + 5 * s, -8],
      [u + 8 * s, -3], [u + 7 * s, 2], [u + 2 * s, 3], [u - 4 * s, -1]]), steel);
    strake('steel2', [u - 3 * s, -6], [u + 4 * s, -9], [u + 6 * s, -5], [u, -3]);
    strake('dusk4', [u - 4 * s, -3], [u + 7 * s, -5], [u + 6 * s, 0], [u + 2 * s, 2]);
    c.paint(m().line(x + u, y - 2, x + u + 6 * s, y - 4), 'gold2');
    c.set(x + u + 4 * s, y - 1, 'steel2');
  }
  // Crowned, faceless sallet. Its narrow eye slit stays bright at card size.
  const hx = x + 2 + tilt, hy = y - 12 + Math.max(0, tilt);
  const helm = points => m().polygon(points.map(([a, b]) => [hx + a, hy + b]));
  c.stamp(helm([[-9, -10], [-5, -6], [-2, -7], [1, -13], [4, -7], [6, -6], [10, -10],
    [8, -2], [8, 4], [5, 8], [0, 9], [-7, 6], [-8, -1]]), steel);
  c.paint(helm([[-7, -6], [-3, -3], [1, -10], [2, -3], [7, -6], [6, -2], [1, 0], [-6, -2]]), 'steel2');
  c.paint(helm([[1, -10], [5, -3], [2, -1]]), 'dusk5');
  c.paint(helm([[-7, -2], [2, 0], [8, -2], [7, 3], [3, 4], [2, 8], [-4, 5]]), 'menuInk');
  c.paint(m().line(hx - 6, hy - 3, hx + 2, hy - 1).line(hx + 2, hy - 1, hx + 7, hy - 3), 'gold2');
  c.paint(m().line(hx + 2, hy - 3, hx + 2, hy + 2), 'steel1');
  if (!down) {
    c.paint(m().line(hx - 4, hy, hx, hy + 1).line(hx + 4, hy + 1, hx + 6, hy), 'water2');
    c.paint(m().rect(hx - 3, hy, 2, 1).rect(hx + 4, hy, 2, 1), 'menuMint1');
  }
  c.paint(helm([[-4, 3], [2, 5], [7, 3], [5, 6], [2, 8], [-3, 6]]), 'dusk5');
  for (const i of [-2, 0, 2, 4]) c.paint(m().rect(hx + i, hy + 5, 1, 2), 'outline');
  c.set(hx - 5, hy + 3, 'steel1');
  c.set(hx, hy - 6, 'steel1');
  fist(hand);
}

export function drawKeeper(action, index) {
  const c = new PixelCanvas(64, 64);
  const p = poses[action][index];
  if (p.fallen) {
    const body = new PixelCanvas(64, 64);
    figure(body, { hand: [-9, 7], grip: [8, 10] }, 31, 30, true);
    body.opaqueMask().forEach((x, y) => c.set(y + 1, 69 - x, body.get(x, y)));
    chain(c, 40, 48, 55, 51, 3);
  } else figure(c, p, 31, 30);
  return c;
}

export const KEEPER_CUES = ['idle', 'chain-warning', 'chain-sweep', 'defeat'];
export function keeperCue(cue) {
  const c = new PixelCanvas(160, 88);
  const cx = 56, cy = 53;
  if (cue === 'defeat') c.blit(drawKeeper('defeat', 3), cx - 32, cy - 30);
  else if (cue === 'chain-warning') {
    figure(c, { grip: [15, -14], weight: [34, -45], hand: [-13, 3], sag: 3 }, cx, cy);
    for (const [x, y] of [[79, 4], [96, 18], [102, 8]]) {
      c.paint(c.mask().rect(x - 2, y, 5, 1).rect(x, y - 2, 1, 5), 'gold2');
      c.set(x, y, 'fire1');
    }
  } else if (cue === 'chain-sweep') {
    c.paint(c.mask().curve([[76, 34], [102, 33], [130, 39], [143, 46], [149, 53]], 2), 'water2');
    c.paint(c.mask().curve([[89, 37], [116, 39], [135, 45], [143, 51]]), 'water1');
    c.paint(c.mask().curve([[119, 33], [137, 39], [148, 46]]), 'steel2');
    figure(c, { x: 4, y: 3, step: -3, grip: [17, 1], hand: [-14, 3], weight: [88, 3], sag: 6 }, cx, cy);
  } else figure(c, { grip: [15, 3], weight: [36, 19], sag: 5 }, cx, cy);
  return new PixelCanvas(160, 88).blit(c, 0, 0, { flipX: true });
}
