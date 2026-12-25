// 2.0.9 "Plain weapons you can see": the four plain starter weapons (sword, axe, spear, bow; the generic layers
// weapon-sword / weapon-axe / weapon-spear / weapon-bow used by the level 1, 5 and 10 pieces) drawn bigger, so a gladiator
// clearly holds one, in camp, in the fitting room and in portraits.
//
// Drawn in the 2.0.4 gear way: one source drawing per weapon at its resting angle around the grip pivot (gear-hands.mjs,
// `placement` and `placeArt`), then turned for every pose. Only palette inks the dye maps already know are used for the parts a
// dye recolours (steel 1-4, gold 1-3, wood 1-3, crimson 2-3), so the 30-day weapon dyes keep working (dyes.mjs `generic`).
// The grip is left open where the hand is, so the gladiator's own (skin-tinted) fist shows on the handle.
import { placement, placeArt } from './gear-hands.mjs';
import { studio } from './gear-inks.mjs';
import { add, dirVec } from './rig.mjs';

/** Plain iron, brass and ash: the inks of today's plain weapons (outfits.mjs drawBlade / drawBow), as gear-ink keys. */
const PLAIN = {
  h: 'steel1', m: 'steel2', d: 'steel3', k: 'steel4', // iron: light, mid, dark, deepest
  y: 'gold1', t: 'gold2', n: 'gold3', // brass guard, pommel, nocks
  a: 'wood1', b: 'wood2', c: 'wood3', // ash haft and bow
  f: 'leather2', e: 'leather3', // grip wrap (not dyed)
  r: 'crimson2', R: 'crimson3', // spear binding (dyed as today)
  s: 'gray1', // bow string (not dyed, as today)
};

const mul = (v, s) => [v[0] * s, v[1] * s];
/** The resting angles and pivots of gear-hands.mjs (degrees from straight down; the grip at 27,43, a bow at 41,42). */
const REST = { sword: 209, axe: 208, spear: 198, bow: 180 };
const PIVOT = { sword: [27, 43], axe: [27, 43], spear: [27, 43], bow: [41, 42] };

/** One plain weapon's source drawing at rest, on a 64 x 64 canvas, the grip at its pivot. */
export function plainArt(kind) {
  const { c, line, polygon, oval, finish } = studio(17, undefined, PLAIN);
  const g = PIVOT[kind];
  const d = dirVec(REST[kind], 1);
  const n = [-d[1], d[0]]; // across the blade
  const at = (t, s = 0) => add(add(g, mul(d, t)), mul(n, s));
  const seg = (key, t0, t1, w = 1, s = 0) => line(key, ...at(t0, s), ...at(t1, s), w);
  if (kind === 'sword') {
    // Plain arming sword: iron blade 19 px with a dark fuller, brass cross guard and pommel, a wrapped grip. 26 px long (today 17).
    polygon('m', [at(3, 1.7), at(19.5, 1.3), at(22.5, 0), at(19.5, -1.4), at(3, -1.8)]);
    seg('h', 3.2, 19.6, 1, 1.0); // lit edge
    seg('d', 3.2, 19.6, 1, -1.1); // shaded edge
    seg('k', 4.5, 15.5, 1, 0); // fuller
    line('t', ...at(2.2, 3.6), ...at(2.2, -3.6), 2); // guard
    line('n', ...at(1.5, 3.4), ...at(1.5, -3.4));
    seg('e', -2.2, 1.2, 2); // grip
    seg('f', -1.4, 0.6, 1, 0.5);
    oval('t', ...at(-3.3), 1.5, 1.5); // pommel
    c.set(...at(-3.6, -0.5).map(Math.round), 'gold1');
  } else if (kind === 'axe') {
    // Plain bearded axe: ash haft 25 px, a dark iron head 7 px deep with a bright cutting edge. Today 16 px with a 4 px head.
    seg('b', -5, 20, 2);
    seg('a', -4.5, 19.5, 1, 0.5);
    polygon('d', [at(13.8, 0.8), at(12.6, 3.6), at(12.2, 6.4), at(15.2, 6.9), at(18.6, 6.6), at(20.6, 5.0), at(19.8, 0.8)]);
    polygon('k', [at(13.8, 0.8), at(13.4, 2.4), at(19.9, 2.4), at(19.8, 0.8)]);
    line('m', ...at(13.2, 5.4), ...at(19.4, 4.6));
    line('h', ...at(12.6, 6.5), ...at(15.2, 7.0));
    line('h', ...at(15.2, 7.0), ...at(20.4, 5.3));
    oval('c', ...at(-5.5), 1.2, 1.2); // haft knob
  } else if (kind === 'spear') {
    // Plain spear: ash shaft 40 px, an iron leaf head and a red binding under it, an iron butt cap. 50 px long (today 33).
    seg('b', -13, 27, 2);
    seg('a', -12.5, 26.5, 1, 0.5);
    polygon('m', [at(27.5, 1.4), at(30.5, 2.6), at(34, 1.3), at(37.5, 0), at(34, -1.3), at(30.5, -2.6), at(27.5, -1.4)]);
    seg('h', 28.5, 36.5, 1, 0.6);
    seg('d', 28.5, 35.5, 1, -0.9);
    seg('k', 26, 27.6, 2); // socket
    line('r', ...at(24.4, 1.6), ...at(24.4, -1.6), 1); // binding
    line('R', ...at(25.4, 1.6), ...at(25.4, -1.6), 1);
    seg('d', -14.5, -13, 2); // butt cap
  } else if (kind === 'bow') {
    // Plain self bow: one ash stave 31 px tall (today 20), brass nocks, a leather grip. The string is drawn per pose.
    // A smooth parabola from nock to nock: x = 41 + 6 ((y - 43) / 15)^2.
    const pts = [];
    for (let y = 28; y <= 58; y += 1.5) pts.push([41 + 6 * ((y - 43) / 15) ** 2, y]);
    for (let i = 1; i < pts.length; i++) line('c', ...pts[i - 1], ...pts[i], 3);
    for (let i = 1; i < pts.length; i++) line('b', ...pts[i - 1], ...pts[i], 2);
    for (let i = 1; i < pts.length; i++) line('a', ...pts[i - 1].map((v, k) => v - (k ? 0 : 0.5)), ...pts[i].map((v, k) => v - (k ? 0 : 0.5)));
    line('e', 40, 40, 41, 45, 2);
    c.set(47, 27, 'gold2'); c.set(47, 59, 'gold2');
  }
  finish();
  return c;
}

const ART = Object.fromEntries(['sword', 'axe', 'spear', 'bow'].map(kind => [kind, plainArt(kind)]));
/** The two nocks of the bow's source drawing, which the string joins. */
const NOCKS = [[47, 28], [47, 58]];

/** A horizontal spear for the thrust frames (gear-hands draws its own thrust art too): shaft, binding, leaf head, butt. */
function thrustSpear(c, x, y, angle) {
  const { line, polygon, finish } = studio(17, c, PLAIN);
  const tip = Math.min(60, x + 20);
  const tail = Math.max(3, tip - 48);
  const rise = Math.tan((90 - angle) * Math.PI / 180);
  const at = col => y + Math.round((col - x) * rise);
  line('b', tail, at(tail), tip - 9, at(tip - 9), 2);
  line('a', tail, at(tail) - 1, tip - 9, at(tip - 9) - 1);
  line('d', tail, at(tail), tail + 1, at(tail + 1), 2);
  line('k', tip - 11, at(tip - 11), tip - 9, at(tip - 9), 2);
  line('r', tip - 13, at(tip - 13) - 1, tip - 13, at(tip - 13) + 1);
  line('R', tip - 12, at(tip - 12) - 1, tip - 12, at(tip - 12) + 1);
  const hy = at(tip - 5);
  polygon('m', [[tip - 9, hy - 2], [tip - 5, hy - 2.6], [tip, hy], [tip - 5, hy + 2.6], [tip - 9, hy + 2]]);
  line('h', tip - 8, hy - 1, tip - 1, hy);
  finish();
}

/** Clears a small round patch so the body's own hand shows over the grip (the weapon slot is drawn over the near arm). */
function openGrip(c, hand) {
  const [hx, hy] = hand;
  for (let y = Math.floor(hy - 2); y <= Math.ceil(hy + 2); y++) for (let x = Math.floor(hx - 2); x <= Math.ceil(hx + 2); x++) {
    if ((x - hx) ** 2 + (y - hy) ** 2 <= 1.6 ** 2) c.clearPixel(x, y);
  }
}

/** The layer painter for one plain weapon: same slots, placement and fitting as the 2.0.4 tier weapons. */
export function plainWeapon(kind) {
  const art = ART[kind];
  const bow = kind === 'bow';
  return ctx => {
    const { pose, p, part, view } = ctx;
    if (pose.weapon === 'none') return;
    const held = pose.weapon === 'hand';
    const slot = held ? (bow ? (view === 'front' ? 'shield' : 'farArm') : 'weapon') : 'back';
    part(slot, c => {
      const [hand, angle, flip] = placement(ctx, kind);
      const [x, y] = hand.map(Math.round);
      const thrust = held && kind === 'spear' && angle >= 90 && angle <= 100;
      if (thrust) { thrustSpear(c, x, y, angle); openGrip(c, p.nearHand); return; }
      const at = placeArt(c, art, kind, hand, angle, flip);
      if (bow) {
        const { line, stamp } = studio(17, c, PLAIN);
        const top = at(...NOCKS[0]).map(Math.round), bottom = at(...NOCKS[1]).map(Math.round);
        if (pose.bow === 'nock' || pose.bow === 'draw') {
          const [nx, ny] = p.nearHand.map(Math.round);
          line('s', ...top, nx, ny);
          line('s', nx, ny, ...bottom);
          line('a', nx, ny, x + 8, y);
          stamp(x + 7, y - 1, 'd', 'mmh', 'd');
          stamp(nx, ny - 1, 'r', 'a', 'r');
        } else c.paint(c.mask().line(...top, ...bottom).subtract(c.opaqueMask()), 'gray1');
        if (held) openGrip(c, p.farHand);
      } else if (held) openGrip(c, p.nearHand);
    });
  };
}

export const PLAIN_WEAPON_PAINTERS = {
  'weapon-sword': plainWeapon('sword'),
  'weapon-axe': plainWeapon('axe'),
  'weapon-spear': plainWeapon('spear'),
  'weapon-bow': plainWeapon('bow'),
};
