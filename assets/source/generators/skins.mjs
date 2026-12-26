// Full-body outfits. The two cuts are drawn over body / body-female. Both keep
// the rig's hand positions and the exact sleeve edges restored by the equipment eyes.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { RAMP, tunic } from './outfits.mjs';
import { add, FRAME, lerp, limbShapes } from './rig.mjs';
import { herTorso, turned } from './her-rig.mjs';
import { HEAD_ART } from './skin-heads.mjs';

const mask = () => new Mask(FRAME, FRAME);
const lit = ramp => PixelCanvas.shade(ramp.hi, ramp.mid, ramp.lo);
const dim = ramp => PixelCanvas.shade(ramp.mid, ramp.lo, ramp.deep);
const line = (from, to, width = 1) => mask().line(...from, ...to, width);
const axis = (from, to) => {
  const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
};
const offset = (from, direction, distance) => add(from, direction.map(value => value * distance));
const acrossLimb = (a, b) => { const [x, y] = axis(a, b); return [-y, x]; };
const safe = ([x, y]) => [Math.max(3, Math.min(60, x)), Math.max(3, Math.min(60, y))];
const local = (ctx, at) => (x, y) => safe(add(at, turned(ctx.pose, [x, y])));
const ramp = (hi, mid, lo, deep = 'outline') => ({ hi, mid, lo, deep });
const slate = ramp('steel3', 'steel4', 'shadow');
const shadowCloth = ramp('gray3', 'gray4', 'shadow');
const copper = ramp('wood1', 'leather1', 'wood3');
const linen = ramp('canvas1', 'sand2', 'sand4', 'wood3');
const white = ramp('white', 'snow1', 'snow3', 'snow3');
const fur = ramp('snow1', 'snow2', 'snow3', 'gray3');
const night = ramp('leaf1', 'leaf2', 'leaf3');
const blue = ramp('dusk7', 'dusk4', 'hall3', 'hall1');
const coal = ramp('steel4', 'hall5', 'hall3', 'hall1');

const RONIN = 'ashroad-ronin', NINJA = 'threadstep-ninja', SHRINE = 'bellgrove-guardian', VIGIL = 'copper-lantern';
const FEAST = 'saturnalia-reveler', FROST = 'frostbell-legionary', WATCH = 'yule-night-watch';
const styles = {
  [RONIN]: { top: linen, sleeve: RAMP.canvas, trouser: RAMP.wood, boots: RAMP.leather, hem: 8, trim: 'wood3' },
  [NINJA]: { top: blue, sleeve: slate, trouser: blue, boots: coal, hem: 3, trim: 'teal3' },
  [SHRINE]: { top: RAMP.leaf, sleeve: RAMP.canvas, trouser: night, boots: RAMP.wood, hem: 9, trim: 'gold2' },
  [VIGIL]: { top: coal, sleeve: shadowCloth, trouser: coal, boots: slate, hem: 9, trim: 'wood1' },
  [FEAST]: { top: white, sleeve: white, trouser: RAMP.wood, boots: RAMP.leather, hem: 7, trim: 'gold2' },
  [FROST]: { top: RAMP.crimson, sleeve: RAMP.crimson, trouser: RAMP.wood, boots: RAMP.crimson, hem: 6, trim: 'snow1' },
  [WATCH]: { top: night, sleeve: night, trouser: shadowCloth, boots: RAMP.leather, hem: 12, trim: 'snow2' },
};

// For small ornaments a pixel drawing keeps the facets in the same order as the pose changes.
const inks = {
  '#': 'outline', d: 'wood4', b: 'wood3', a: 'wood1', G: 'gold1', g: 'gold2', o: 'gold3',
  y: 'fire1', F: 'fire2', f: 'fire3', R: 'crimson1', r: 'crimson2', v: 'crimson3',
  L: 'grass1', l: 'grass2', m: 'leaf1', n: 'leaf3', T: 'teal1', t: 'teal2', u: 'teal3', U: 'teal4',
  w: 'white', s: 'snow1', i: 'snow2', j: 'snow3', c: 'canvas1',
};
function motif(c, at, x, y, rows) {
  rows.forEach((row, j) => [...row].forEach((ink, i) => {
    if (ink !== '.') c.set(...at(x + i, y + j), inks[ink]);
  }));
}

const lantern = ['..#a#..', '.#bob#.', '#aagab#', '.bfffb.', '.aGyFa.', '.aFyfb.', '.bfFfb.', '#aaabb#', '.#ddd#.'];

// The small lamp from the winter concept. A weapon frees the hand even on
// frames where the shield isn't drawn. Both the grip and its shade stay clear.
function watchLamp(ctx, armed) {
  const { p, part, pose } = ctx;
  const occupied = armed && pose.weapon === 'hand';
  const hanging = !occupied && !pose.held && !pose.rotate && p.nearHand[1] > p.hip[1] - 2
    && pose.weapon !== 'stowed' && Math.abs(p.nearHand[0] - p.nearHip[0]) < 6;
  const across = axis(p.farHip, p.nearHip), up = axis(p.hip, p.neck);
  const at = hanging ? add(p.nearHand, [0, 3.2]) : offset(offset(p.nearHip, across, occupied ? 5.2 : 1.5), up, occupied ? -4 : -2.4);
  const pt = (x, y) => add(at, [x, y]);
  part(hanging ? 'nearArm' : 'torso', c => {
    c.paint(line(pt(0, -3.2), pt(0, -2.2)), 'wood3');
    c.stamp(mask().polygon([pt(-1.6, -2), pt(1.6, -2), pt(1.8, 1.8), pt(-1.8, 1.8)]), (x, y, mk) => {
      if (!mk.has(x - 1, y) || !mk.has(x + 1, y) || !mk.has(x, y - 1) || !mk.has(x, y + 1)) return 'gold3';
      return 'fire2';
    });
    c.set(...pt(0, 0), 'fire1');
    c.paint(line(pt(-1.2, -2.6), pt(1.2, -2.6)), 'wood4');
  });
}

// The shared sleeve extends a pixel beyond the bare arm. skin-equipment.mjs
// restores just that rim over front shields and bows. Sew all inner detail
// inside the arm mask so the two cuts can share that same rim.
function sleeve(ctx, c, id, side, female, baseOnly = false) {
  const { p, shapes } = ctx;
  const near = side === 'near', shoulder = p[side + 'Shoulder'], elbow = p[side + 'Elbow'], hand = p[side + 'Hand'];
  const shade = near || [RONIN, NINJA, SHRINE, VIGIL].includes(id) ? lit : dim;
  const cloth = styles[id].sleeve;
  const cuff = lerp(elbow, hand, [FEAST, WATCH].includes(id) ? 0.62 : 0.55);
  if (id === FROST) {
    const end = lerp(shoulder, elbow, 0.8);
    c.stamp(mask().limb(...shoulder, ...end, 5.4, 4.8), shade(cloth));
    c.stamp(mask().ellipse(...end, 2.2, 1.3), lit(fur));
  } else {
    c.stamp(mask().limb(...shoulder, ...elbow, 5.2, 4.4).limb(...elbow, ...cuff, 4.4, 4), shade(cloth));
    const winter = id === FEAST || id === WATCH;
    c.paint(mask().ellipse(...cuff, 1.7, winter ? 0.9 : 0.8), id === NINJA || id === VIGIL ? 'teal3' : cloth.lo);
    if (id === VIGIL && near) {
      const across = axis(p.farHip, p.nearHip), up = axis(p.hip, p.neck);
      const ridge = offset(shoulder, up, 1.5), edge = lerp(shoulder, elbow, 0.58);
      c.stamp(mask().polygon([offset(ridge, across, -1.8), offset(ridge, across, 1.8),
        offset(edge, across, 2.6), offset(edge, across, -1.5)]), lit(copper));
      c.paint(line(offset(ridge, across, -1), offset(ridge, across, 1.1)), 'sand2');
      c.set(...offset(edge, across, .7), 'wood4');
    }
  }
  if (baseOnly) return;
  const arm = shapes[side + 'Arm'];
  const wrist = mask().limb(...elbow, ...lerp(elbow, hand, 0.43), female ? 3.2 : 3.9, 3.2);
  const detail = new PixelCanvas(FRAME, FRAME);
  const stripe = (a, b, t, color, slant = 0) => {
    const cross = acrossLimb(a, b);
    detail.paint(line(offset(lerp(a, b, t), cross, -2), offset(lerp(a, b, t + slant), cross, 2)), color);
  };
  const band = (t, ink, tilt) => stripe(elbow, hand, t, ink, tilt);
  const upper = (t, ink, tilt) => stripe(shoulder, elbow, t, ink, tilt);
  const cap = (cloth, size = 3) => detail.stamp(mask().ellipse(...shoulder, size, female ? 1.9 : 2.6), shade(cloth));
  if (id === RONIN) {
    upper(0.48, 'sand3', .28);
    upper(.8, 'wood3');
    detail.paint(wrist, shade(RAMP.leather));
    band(.15, 'sand2', .22);
    band(.55, 'wood4');
  } else if (id === NINJA) {
    cap(blue);
    upper(.54, 'teal4', .18);
    detail.paint(wrist, shade(blue));
    band(-.08, 'steel2', .23);
    band(.32, 'steel3', .2);
    band(.65, 'hall1');
  } else if (id === SHRINE) {
    cap(RAMP.leaf);
    upper(.4, 'gold2', -.2);
    upper(.75, 'white', .16);
    band(.18, 'leaf2'); band(.39, 'gold2');
  } else if (id === VIGIL) {
    if (near) {
      upper(.2, 'wood3');
      upper(.32, 'wood1');
      detail.set(...shoulder, 'gold1');
    }
    band(0, 'teal3'); band(.25, 'wood1'); band(.48, 'wood3');
  } else if (id === FEAST) {
    cap(RAMP.crimson);
    upper(.4, 'crimson3', -.16);
    detail.stamp(mask().ellipse(...shoulder, 1.5, 1.5), lit(RAMP.gold), 'crimson4');
    band(.15, 'crimson2'); band(.38, 'gold3');
  } else if (id === FROST) {
    upper(.22, 'crimson3'); upper(.37, 'gold2');
    detail.paint(wrist, shade(RAMP.crimson));
    band(.32, 'gold1'); band(.55, 'gold3');
    upper(.76, 'snow1');
  } else {
    upper(.28, 'snow2', -.18); band(.27, 'leather1');
  }
  // Carve the upper sleeve inwards on her side of the shoulder seam.
  if (female) {
    const fit = mask().limb(...lerp(shoulder, elbow, .1), ...elbow, 3.7, 3.1).union(wrist);
    const seam = mask().limb(...shoulder, ...elbow, 5.3, 4).subtract(fit);
    detail.paint(seam, styles[id].top.deep);
  }
  detail.erase(mask().ellipse(...hand, 1.7, 1.7));
  detail.opaqueMask().intersect(arm.dilate()).forEach((x, y) => c.set(x, y, detail.get(x, y)));
}

// The armed coat and lantern are part of the original pets page. Keep the
// old cut here, with the new outer cloak, snow and clasp on the hood layer
// common to both versions. Neither eye has to swap any other sheet.
function beltedWatch(female) {
  const top = tunic(night, { skirt: 0, sleeves: 0 });
  const flare = female ? 0.8 : 0;
  return ctx => {
    const { p, part, side, view } = ctx;
    const limbs = limbShapes(ctx);
    const across = axis(p.farHip, p.nearHip), up = axis(p.hip, p.neck);
    const inFrame = ([x, y]) => [x, Math.min(y, FRAME - 3.25)];
    part('back', c => {
      const a = add(p.nearShoulder, [side * 1.4, -0.5]), b = add(p.farShoulder, [-side * 1.4, -0.5]);
      const cc = inFrame(add(p.farHip, [-3 - side * 2, 13]));
      const d = inFrame(add(p.nearHip, [-3 + side * 2, 13]));
      const shape = mask().polygon([a, b, cc, d]);
      c.stamp(shape, (x, y, mk) => {
        const v = dim(night)(x, y, mk);
        return (x % 3 === 0 && v === night.lo) ? night.deep : v;
      });
      c.paint(line(add(cc, [0, -0.5]), add(d, [0, -0.5])).intersect(shape), 'snow2');
    });
    for (const s of ['far', 'near']) {
      part(s + 'Leg', c => {
        c.stamp(limbs[s + 'Leg'], (s === 'near' ? lit : dim)(ramp('gray4', 'shadow', 'outline')));
        c.stamp(limbs[s + 'Foot'], lit(RAMP.leather));
      });
      part(s + 'Arm', c => sleeve(ctx, c, WATCH, s, female, true));
    }
    top(ctx);
    part('torso', c => {
      const topNear = offset(p.nearHip, across, 2.5 - flare), topFar = offset(p.farHip, across, -2.5 + flare);
      const hemNear = inFrame(offset(lerp(p.nearHip, p.nearAnkle, .98), across, 3.2 + flare + .8));
      const hemFar = inFrame(offset(lerp(p.farHip, p.farAnkle, .98 * .92), across, -2.7 - flare - .8));
      const skirt = mask().polygon([topNear, topFar, hemFar, hemNear]);
      c.stamp(skirt, lit(night));
      const torso = mask().polygon([offset(p.nearShoulder, across, 1.6), offset(p.farShoulder, across, -1.6), topFar, topNear]);
      const beltNear = offset(offset(p.nearHip, across, 2), up, 1), beltFar = offset(offset(p.farHip, across, -2), up, 1);
      if (view === 'front') {
        c.paint(line(offset(p.neck, up, -1.5), lerp(hemNear, hemFar, .45)).intersect(skirt.union(torso)), 'leaf3');
        const pin = offset(offset(p.nearShoulder, up, -2), across, 1.2);
        c.stamp(mask().add(...pin).add(pin[0] + 1, pin[1]).add(pin[0], pin[1] + 1), 'grass2');
        c.set(pin[0] + 1, pin[1] + 1, 'crimson1');
        c.set(pin[0], pin[1] + 2, 'crimson1');
        c.set(pin[0] + 1, pin[1], 'grass3');
      }
      c.paint(line(beltNear, beltFar), 'leather3');
      for (const s of [p.nearShoulder, p.farShoulder]) {
        const pt = offset(s, up, 1.6);
        c.paint(mask().add(...pt).add(pt[0] + 1, pt[1]), 'snow1');
      }
    });
    watchLamp(ctx, true);
  };
}

// The trailing edge rises with the stride. In a fall it folds against the
// figure instead of turning into a horizontal plank under the feet.
function cloak(ctx, id, female, outer = false) {
  const { part, p, pose, view } = ctx;
  if (pose.rotate) return;
  const back = view === 'back', snow = id === WATCH, red = id === FEAST || id === FROST;
  const short = id === FROST || id === SHRINE;
  const drift = (p.nearKnee[0] - p.nearHip[0]) * .46;
  const length = snow ? 13 : short ? (id === SHRINE ? -1 : 4) : id === VIGIL ? 10 : 11;
  const width = (snow ? 15 : short ? 12 : 14) - (back ? 3 : 0);
  const cloth = red ? RAMP.crimson : snow ? night : styles[id].top;
  const h = Math.min(59, p.hip[1] + length);
  const left = p.hip[0] - width + drift;
  const y = h - (short ? 2 : 3) + drift;
  const a = add(p.neck, [back || female ? -5 : -6, 0]), b = add(p.neck, [4, 1]);
  const edge = [[left, y], [left + 4, y + 2], [left + 5, y + 1], [left + 9, h], [p.hip[0] + 4, h - 1]].map(safe);
  part('back', c => {
    const shape = mask().polygon([a, add(a, [back ? -1 : -2, 4]), ...edge, b]);
    c.stamp(shape, dim(cloth));
    const fold = (from, to, size, ink) => {
      const tip = add(to, [size, -1]);
      c.paint(mask().polygon([from, to, tip]).intersect(shape), ink);
    };
    fold(a, edge[0], 3, cloth.mid);
    fold(a, edge[1], -2, cloth.deep);
    fold(a, edge[2], 3, cloth.mid);
    fold(p.neck, edge[3], 3, cloth.deep);
    if (back) {
      fold(b, edge[4], -4, cloth.mid);
      if (id === FEAST || id === VIGIL) {
        // Paired woven bars pick up the light on the raised folds.
        c.paint(mask().curve(edge.map(([x, y]) => [x + 1, y - 4])).intersect(shape),
          id === FEAST ? 'crimson1' : 'steel4');
      }
    }
    const edgeInk = id === FEAST ? 'gold2' : snow || id === FROST ? 'snow2' : styles[id].trim;
    const hem = mask().curve(edge.map(([x, y]) => [x, y - 1.6]));
    c.paint(hem.intersect(shape), edgeInk);
    if (snow) {
      for (const [x, y] of edge) c.paint(mask().ellipse(x + 1, y - 2, 1.6, 1.3).intersect(shape), 'snow1');
    }
    if (id === FEAST || id === SHRINE) {
      c.paint(line(add(a, [-1, 4]), add(edge[0], [1, -1])).intersect(shape), edgeInk);
    }
    if (back && id === VIGIL) {
      // On a rear turn the coat opens at the vent over the lamp.
      motif(c, local(ctx, p.hip), -9, -3, lantern);
    }
    if (outer) {
      // Both the lamp in hand and the one on the belt sit in front of this cloak.
      const keep = ctx.shapes.nearArm.dilate(true);
      for (const armed of [true, false]) {
        watchLamp({ ...ctx, part(slot, draw) {
          const lamp = new PixelCanvas(FRAME, FRAME);
          draw(lamp);
          keep.union(lamp.opaqueMask());
        } }, armed);
      }
      c.erase(keep);
    }
  });
}

// Long and short ends of a knotted scarf. Follow opposite steps with a
// quarter-cycle lag, using the moving knee and heel rather than screen time.
function ribbons(ctx, teal = false) {
  const { p, part, pose } = ctx;
  if (pose.rotate) return;
  const wave = pose.weapon === 'stowed' ? 3 : (p.nearKnee[0] - p.nearHip[0]) * .9;
  const lift = pose.weapon === 'stowed' ? 2 : (p.farAnkle[0] - p.farKnee[0]) * .52;
  const length = teal ? 14 : 19;
  const cloth = teal ? RAMP.teal : RAMP.crimson;
  const at = local(ctx, p.neck);
  part('back', c => {
    for (const low of [true, false]) {
      const tip = low ? at(4 - length, 8 + lift) : at(-length, wave - 1);
      const mid = low ? at(teal ? -6 : -9, 5 + wave / 3) : at(teal ? -8 : -11, lift + 1);
      const wide = low || teal ? 2 : 3;
      const path = [at(-3, 0), mid, tip];
      const tail = mask().polygon([...path, add(tip, [1.5, wide / 2]), ...path.map(q => add(q, [0, wide])).reverse()]);
      c.stamp(tail, low ? dim(cloth) : lit(cloth));
      c.paint(mask().curve(path).intersect(tail), low ? cloth.mid : cloth.hi);
    }
  });
}

function boots(ctx, c, id, side, female, limbs) {
  const { p } = ctx;
  const s = styles[id], near = side === 'near', shade = near ? lit : dim;
  const knee = p[side + 'Knee'], ankle = p[side + 'Ankle'];
  const leg = limbs[side + 'Leg'], foot = limbs[side + 'Foot'];
  const cross = acrossLimb(knee, ankle);
  const stripe = (t, ink, skew = 0) => {
    const a = offset(lerp(knee, ankle, t), cross, -2);
    const b = offset(lerp(knee, ankle, t + skew), cross, 2);
    c.paint(line(a, b).intersect(leg), ink);
  };
  c.stamp(leg, shade(s.trouser));
  const shaft = mask().limb(...lerp(knee, ankle, .25), ...ankle, female ? 3.6 : 4.3, 3.5);
  c.paint(shaft, shade(s.boots));
  if (id === RONIN || id === NINJA) {
    const ink = id === RONIN ? 'canvas2' : 'steel3';
    stripe(.14, ink, .16); stripe(.5, ink, .13); stripe(.82, ink, .1);
  } else if (id === FEAST || id === FROST || id === WATCH) {
    c.stamp(mask().ellipse(...lerp(knee, ankle, .53), female ? 2.1 : 2.5, 1.3), shade(fur));
  } else {
    stripe(.55, id === VIGIL ? 'wood1' : 'gold2');
    stripe(.77, id === VIGIL ? 'teal3' : 'leaf1');
  }
  c.stamp(foot, shade(s.boots));
  const toe = add(ankle, [2, 0]);
  if (id === NINJA) {
    c.set(...toe, 'outline');
    c.set(...add(toe, [1, 0]), 'steel4');
  }
  if (id === RONIN || id === FEAST) {
    c.paint(line(add(ankle, [0, 1]), add(ankle, [3, 1])).intersect(foot), id === RONIN ? 'sand3' : 'wood1');
    c.set(...add(ankle, [1, 0]), 'wood4');
  }
}

// A coat opens over the moving knees. Keep its two flaps ordered, including
// when a foot crosses the body centre in a long step or a thrust.
function skirts(ctx, c, id, female) {
  const { p, pose } = ctx, style = styles[id];
  const at = local(ctx, p.hip);
  const sweep = pose.rotate ? 0 : ((p.nearKnee[0] + p.farKnee[0]) * .5 - p.hip[0]) * .62;
  const hem = style.hem - (pose.seat ? 2 : 0) + (female && id !== WATCH ? 1 : 0);
  const half = pose.rotate ? 5.4 : (id === NINJA ? 5 : id === FROST ? 6 : 7) + (female ? 2.1 : 0);
  const split = id === RONIN || id === VIGIL || id === WATCH;
  const h = (x, y = 0) => at(x + sweep, hem + y);
  const left = h(-half), right = h(half, -1), center = h(1, split ? -4 : 0);
  const shape = mask().polygon([at(-4.6, -2), at(4.6, -2), right, h(3.5), center, h(-1, 1), left]);
  c.stamp(shape, lit(style.top));
  const stroke = (a, b, color) => c.paint(line(a, b).intersect(shape), color);
  const panel = (a, b, d, color) => c.paint(mask().polygon([a, b, d]).intersect(shape), color);
  const crease = id === FEAST ? 'snow2' : style.top.lo;
  panel(at(-3, -1), h(-half + 1), h(-2), crease);
  panel(at(3, 0), right, h(3), crease);
  panel(at(-1, -1), h(-3), h(-1), style.top.hi);
  if (id === RONIN || id === SHRINE || id === WATCH || id === VIGIL) {
    const lapel = id === RONIN ? 'canvas1' : id === VIGIL ? 'wood1' : id === SHRINE ? 'grass1' : 'leaf1';
    stroke(at(2, -1), h(-2, 0), style.top.deep);
    stroke(at(1, -1), h(-3, 0), lapel);
    if (id === SHRINE) {
      stroke(at(3, -1), h(4, -1), 'canvas1');
      stroke(at(2, -1), h(3, -1), 'leaf3');
    }
    if (id === RONIN) panel(at(1, 0), h(-1, 0), center, 'wood3');
  } else if (id === FEAST) {
    for (const x of [-2, 3]) stroke(at(x, -2), h(x * 1.45), 'crimson2');
  } else if (id === FROST) {
    for (const x of [-4, -1, 2, 5]) stroke(at(x * .7, 0), h(x), 'crimson4');
    stroke(h(-half, -2), h(half, -2), 'snow2');
  }
  stroke(h(-half, -1), split ? h(-2, -1) : h(2, -1), style.trim);
  stroke(split ? h(3, -1) : h(2, -1), h(half, -2), style.trim);
}

// The chest, crossovers and collar follow the neck as the fighter leans.
// The undercloth covers the entire stock body. Use her 2.0.8 cut for the
// lit panel and shape the shadows either side of her waist.
function coat(ctx, c, id, female) {
  const { p, view, pose } = ctx, style = styles[id];
  const n = local(ctx, p.neck), b = local(ctx, p.hip);
  const front = view === 'front';
  const top = ctx.shapes.torso.clone();
  if (female) {
    const cut = mask().polygon(herTorso(p, view, pose));
    c.stamp(top, style.top.deep);
    c.paint(cut, lit(style.top));
    c.paint(line(n(-2, 5), n(3, 6)).intersect(cut), style.top.lo);
  } else {
    c.stamp(top.dilate(), lit(style.top));
  }
  skirts(ctx, c, id, female);
  const seam = (a, b, color, width) => c.paint(line(a, b, width).intersect(top), color);
  if (id === RONIN) {
    seam(n(4, 1), b(-2, -1), 'wood3', 2);
    seam(n(3, 1), b(-3, -1), 'canvas1');
    seam(n(-3, 1), n(1, 5), 'sand4');
    c.stamp(mask().polygon([n(-6, -2), n(5, -1), n(4, 3), n(1, 4), n(-6, 2)]), lit(RAMP.crimson), 'crimson4');
    c.paint(line(n(0, 2), n(4, 1)), 'crimson1');
    c.paint(line(n(-1, 0), n(4, -1)), 'crimson2');
  } else if (id === NINJA) {
    seam(n(-3, 1), b(4, -2), 'hall1', 2);
    seam(n(4, 2), b(-3, -1), 'dusk7', 2);
    seam(n(5, 2), b(-2, -1), 'hall1');
    seam(n(5, 4), b(0, 0), 'teal3');
    // Double loop and the loose end of the shoulder knot.
    motif(c, n, front ? 1 : -6, 1, ['..#..#.', '.#T#Tt#', '#TtTtu#', '.#utU#.', '..t#u..', '.t#.t#.', '.u..u#.']);
  } else if (id === SHRINE) {
    seam(n(4, 0), b(-2, 0), 'canvas1', 2);
    seam(n(3, 0), b(-3, 0), 'leaf3');
    c.stamp(mask().polygon([n(-6, -1), n(6, -1), n(7, 3), n(2, 5), n(-7, 3)]), lit(RAMP.leaf), 'leaf3');
    c.paint(line(n(-2, 2), n(2, 4)), 'grass1');
    c.paint(line(n(2, 4), n(6, 2)), 'gold2');
  } else if (id === VIGIL) {
    // High folded collar and two rows of copper buttons.
    c.stamp(mask().polygon([n(pose.weapon === 'stowed' ? -5 : -7, -4), n(-3, -2), n(4, 0), n(6, -3), n(6, 2), n(1, 5), n(-6, 2)]), lit(coal));
    c.paint(line(n(-2, 2), n(1, 4)), 'wood1');
    c.paint(line(n(2, 4), n(5, 1)), 'wood1');
    seam(n(1, 5), b(1, -1), 'wood3');
    for (const x of [-1, 3]) for (const y of [5, 7]) {
      c.set(...n(x, y + 1), 'wood3');
      c.set(...n(x, y), 'm-ffad42');
    }
  } else if (id === FEAST) {
    if (front) {
      for (const x of [-2, 3]) seam(n(x, 2), b(x, 0), 'crimson2');
      seam(n(-2, 1), n(3, 3), 'crimson3', 2);
      seam(n(-2, 1), n(3, 3), 'crimson1');
      seam(n(3, 3), n(5, 0), 'gold2');
    }
  } else if (id === FROST) {
    for (const y of [4, 7]) {
      seam(n(-5, y), n(1, y + 1), 'crimson4');
      seam(n(1, y + 1), n(6, y), 'crimson4');
      seam(n(-2, y - 1), n(1, y), 'crimson1');
    }
    motif(c, n, -5, 0, ['.issiwsiiss.', 'iswwsswssisi', '.jisisiisij.', '...jijijj...']);
  } else {
    seam(n(3, 2), b(-2, -1), 'leaf3', 2);
    seam(n(4, 2), b(-1, -1), 'grass3');
  }
  if (female && id === NINJA) {
    // A second tied waist panel falls over the far thigh.
    c.stamp(mask().polygon([b(0, 0), b(4, 0), b(6, 6), b(3, 5)]), lit(blue), 'hall1');
    c.paint(line(b(3, 1), b(5, 5)), 'teal2');
  }
  const belt = id === NINJA ? 'teal2' : id === FEAST || id === FROST ? 'gold3' : 'leather2';
  const w = female ? 3 : 4;
  if (female) {
    const fold = id === NINJA ? 'teal1' : id === WATCH || id === FEAST ? 'gold2' : style.top.hi;
    c.paint(line(b(-3, -4), b(1, -3)), fold);
  }
  c.stamp(line(b(-w, -2), b(w, -2)), belt, id === NINJA ? 'teal4' : 'wood4');
  c.paint(line(b(-w, -1), b(w, -1)), id === NINJA ? 'teal4' : 'wood3');
  motif(c, b, 0, -2, id === NINJA ? ['Tt', 'tu'] : ['Ggo', 'ogo']);
  if (id === SHRINE) {
    // The bell hangs below the white stole, with a flared lip and a free clapper.
    motif(c, b, front ? -1 : -6, -3, ['..#g#..', '..#o#..', '.#Ggo#.', '.#yGg#.', '.#Ggo#.', '#Ggggo#', '#odddo#', '..#g#..']);
  } else if (id === VIGIL) {
    // Leave the sword hand free. Place the bright panes on the opposite hip.
    if (front) motif(c, b, 3, -3, lantern);
  } else if (id === FROST) {
    for (const x of [-4, 0, 4]) motif(c, b, x - 1, -1, ['.o.', 'GGg', 'Ggo', 'odo', '.g.']);
  }
}

function costume(id, female) {
  return ctx => {
    const limbs = limbShapes(ctx);
    if (id === RONIN || id === NINJA) ribbons(ctx, id === NINJA);
    else cloak(ctx, id, id === WATCH ? false : female);
    for (const side of ['far', 'near']) {
      ctx.part(side + 'Leg', c => boots(ctx, c, id, side, female, limbs));
      ctx.part(side + 'Arm', c => sleeve(ctx, c, id, side, female));
    }
    ctx.part('torso', c => coat(ctx, c, id, female));
    if (id === WATCH) watchLamp(ctx, false);
  };
}

export const COSTUME_LAYERS = Object.fromEntries(Object.keys(styles).map(id =>
  [id, { male: 'skin-' + id, female: 'skin-' + id + '-female' }]));
export const COSTUME_PAINTERS = Object.fromEntries(Object.entries(COSTUME_LAYERS).flatMap(([id, figures]) =>
  Object.entries(figures).map(([figure, layer]) => [layer, costume(id, figure === 'female')])));
export const BELTED_WATCH = { male: beltedWatch(false), female: beltedWatch(true) };
export const SKIN_HEADS = Object.fromEntries(Object.keys(HEAD_ART).map(id => [id, {
  layer: 'skin-' + id + '-head', hidesHair: id === NINJA || id === WATCH,
}]));
export const HEAD_PAINTERS = Object.fromEntries(Object.entries(HEAD_ART).map(([id, paint]) => [
  SKIN_HEADS[id].layer, ctx => {
    if (id === WATCH) cloak(ctx, WATCH, false, true);
    ctx.part('head', c => {
      paint(ctx, c);
      if (id === WATCH && ctx.view === 'front') motif(c, local(ctx, ctx.p.neck), -3, 1,
        ['L....l.', 'mlL.Llm', '.mRgrn.', '.nvrRv.', '..#v#.']);
    });
  },
]));
