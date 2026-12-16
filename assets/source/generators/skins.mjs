// Original costumes painted on the same pose rig as the normal outfit. The saved body and hair are separate; a Christmas
// skin's head piece (a wreath or a hood) is a layer of its own, drawn after the hair.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { RAMP, tunic } from './outfits.mjs';
import { add, FRAME, lerp, limbShapes } from './rig.mjs';

const mask = () => new Mask(FRAME, FRAME);
const lit = ramp => PixelCanvas.shade(ramp.hi, ramp.mid, ramp.lo);
const line = (from, to, width = 1) => mask().line(...from, ...to, width);
const axis = (from, to) => {
  const dx = to[0] - from[0], dy = to[1] - from[1], length = Math.hypot(dx, dy) || 1;
  return [dx / length, dy / length];
};
const offset = (from, direction, distance) => add(from, direction.map(value => value * distance));
const slate = { hi: 'steel3', mid: 'steel4', lo: 'shadow' };
const shadowCloth = { hi: 'gray3', mid: 'gray4', lo: 'shadow' };
const copper = { hi: 'wood1', mid: 'leather1', lo: 'wood3' };

const STYLES = {
  'ashroad-ronin': { top: RAMP.canvas, leg: RAMP.leather, boots: RAMP.wood, hem: 0.78, sleeve: RAMP.canvas },
  'threadstep-ninja': { top: slate, leg: shadowCloth, boots: shadowCloth, hem: 0.26, sleeve: slate },
  'bellgrove-guardian': { top: RAMP.leaf, leg: RAMP.teal, boots: RAMP.leather, hem: 0.82, sleeve: RAMP.canvas },
  'copper-lantern': { top: shadowCloth, leg: shadowCloth, boots: slate, hem: 0.66, sleeve: shadowCloth },
};

function costume(id, figure) {
  const style = STYLES[id];
  const top = tunic(style.top, { skirt: 0, sleeves: 0 });
  const flare = figure === 'female' ? 0.8 : 0;
  return ctx => {
    const { p, part, view } = ctx;
    const limbs = limbShapes(ctx);
    const across = axis(p.farHip, p.nearHip);
    const up = axis(p.hip, p.neck);
    const lantern = id === 'copper-lantern';

    for (const side of ['far', 'near']) {
      const shoulder = p[`${side}Shoulder`], elbow = p[`${side}Elbow`], hand = p[`${side}Hand`];
      const ankle = p[`${side}Ankle`], knee = p[`${side}Knee`];
      part(`${side}Leg`, c => {
        const leg = limbs[`${side}Leg`];
        c.stamp(leg, lit(style.leg));
        c.stamp(limbs[`${side}Foot`], lit(style.boots));
        const wrap = lerp(knee, ankle, 0.65);
        c.paint(line(offset(wrap, across, -2), offset(wrap, across, 2)).intersect(leg), lantern ? 'teal3' : style.top.hi);
      });
      part(`${side}Arm`, c => {
        const cuff = lerp(elbow, hand, 0.55);
        c.stamp(mask().limb(...shoulder, ...elbow, 5.2, 4.4).limb(...elbow, ...cuff, 4.4, 4.0), lit(style.sleeve));
        c.paint(mask().ellipse(...cuff, 1.7, 0.8), id === 'threadstep-ninja' || lantern ? 'teal3' : style.sleeve.lo);
        if (lantern && side === 'near') {
          const ridge = offset(shoulder, up, 1.5);
          const edge = lerp(shoulder, elbow, 0.58);
          c.stamp(mask().polygon([offset(ridge, across, -1.8), offset(ridge, across, 1.8),
            offset(edge, across, 2.6), offset(edge, across, -1.5)]), lit(copper));
          c.paint(line(offset(ridge, across, -1), offset(ridge, across, 1.1)), 'sand2');
          c.set(...offset(edge, across, .7), 'wood4');
        }
      });
    }

    top(ctx);
    part('torso', c => {
      const topNear = offset(p.nearHip, across, 2.5 - flare), topFar = offset(p.farHip, across, -2.5 + flare);
      const hemNear = offset(lerp(p.nearHip, p.nearAnkle, style.hem), across, 3.2 + flare);
      const hemFar = offset(lerp(p.farHip, p.farAnkle, style.hem * 0.85), across, -2.7 - flare);
      const split = lerp(p.hip, lerp(hemNear, hemFar, 0.5), 0.58);
      c.stamp(mask().polygon([topNear, topFar, hemFar, split, hemNear]), lit(style.top));

      const collar = offset(p.neck, up, -1), belt = offset(p.hip, up, 0.5);
      if (id === 'ashroad-ronin') {
        const tie = offset(offset(collar, across, -3), up, -1);
        const tail = offset(offset(tie, across, -7), up, view === 'front' ? -5 : -3);
        c.stamp(mask().polygon([tie, offset(tie, up, -3), offset(tail, up, -3), tail]), lit(RAMP.crimson));
        c.stamp(line(tie, offset(collar, across, 5), 2), lit(RAMP.crimson));
        c.paint(line(topNear, offset(hemNear, up, 2)), 'sand4');
        c.paint(line(topNear, topFar), 'wood4');
      } else if (id === 'threadstep-ninja') {
        const seam = offset(p.farShoulder, up, -2);
        c.stamp(line(offset(collar, across, -3), offset(collar, across, 4), 2), lit(slate));
        c.stamp(line(seam, belt, 2), lit(RAMP.violet));
        c.paint(line(topNear, topFar), 'shadow');
        c.stamp(mask().ellipse(...seam, 1.7, 1.3), lit(RAMP.teal));
        c.paint(line(seam, offset(offset(seam, across, 3), up, -4)), 'teal2');
      } else if (lantern) {
        const sash = offset(p.farShoulder, up, -2);
        const buckle = offset(belt, across, 1.2);
        c.stamp(line(sash, buckle, 2), lit(RAMP.teal));
        c.paint(line(topFar, topNear), 'wood3');
        c.set(...buckle, 'wood1');
        c.paint(line(offset(hemFar, up, 1), offset(split, up, -1)), 'teal3');

        // The shuttered lantern hangs opposite the plate. Follow the hip and torso axes in fighters' prone poses too.
        const housing = offset(offset(p.farHip, across, -3.4), up, -2.4);
        const point = (x, y) => offset(offset(housing, across, x), up, y);
        c.paint(line(point(-1, 3.5), point(0, 1.5)), 'wood2');
        c.stamp(mask().polygon([point(-1, 1.6), point(1, 1.6), point(1.7, .7),
          point(1.7, -1.5), point(.8, -2.2), point(-.8, -2.2), point(-1.7, -1.5), point(-1.7, .7)]), lit(copper));
        c.paint(line(point(.1, .45), point(.1, -1.1)), 'fire2');
        c.set(...point(.1, 0), 'fire1');
      } else {
        c.paint(line(offset(p.farShoulder, up, -1), belt), 'canvas1');
        c.paint(line(topNear, topFar), 'gold3');
        const bell = offset(offset(belt, across, 3), up, -3);
        c.stamp(mask().ellipse(...bell, 1.65, 1.95), lit(RAMP.gold));
        c.set(...offset(bell, up, -1), 'gold1');
        c.paint(line(offset(split, up, -1), offset(hemFar, up, 1)), 'grass2');
      }
    });
  };
}

// ----------------------------------------------------------------- Christmas skins (2.0.2)
// Ported from the concepts Avi approved on 2026-12-03 (logs/mockups-20261203/_capture/xmas/xmas-skins.mjs: `CONCEPTS`,
// `costume` and `headTools`; the mockup's `yule-nightwatch` is `yule-night-watch` here). Each has its clothes, drawn where a
// skin is drawn (under the hair), and may have a head piece: one untinted layer for both bodies, drawn after the hair layers.
const dim = ramp => PixelCanvas.shade(ramp.mid, ramp.lo, ramp.deep);

/** The head helpers of outfits.mjs (not exported there): head-local points and masks. */
function headTools(ctx) {
  const { p, pose, scale: sc } = ctx;
  const r = (pose.rotate ?? 0) * Math.PI / 180, cos = Math.cos(r), sin = Math.sin(r);
  const rot = ([x, y]) => [x * cos - y * sin, x * sin + y * cos];
  const unrot = ([x, y]) => [x * cos + y * sin, -x * sin + y * cos];
  const H = (dx, dy) => add(p.head, rot([dx * sc, dy * sc]));
  const headLocal = (x, y) => { const [lx, ly] = unrot([x + 0.5 - p.head[0], y + 0.5 - p.head[1]]); return [lx / sc, ly / sc]; };
  const region = (rx, test) => {
    const out = mask(), box = mask().ellipse(p.head[0], p.head[1], (rx + 2) * sc, (rx + 2) * sc);
    for (let y = 0; y < FRAME; y += 1) for (let x = 0; x < FRAME; x += 1) if (box.has(x, y) && test(...headLocal(x, y))) out.add(x, y);
    return out;
  };
  return { H, headLocal, region };
}

const WHITE = { hi: 'white', mid: 'snow1', lo: 'snow3', deep: 'snow3' };
const FUR = { hi: 'snow1', mid: 'snow2', lo: 'snow3', deep: 'gray3' };
const NIGHT = { hi: 'leaf1', mid: 'leaf2', lo: 'leaf3', deep: 'outline' };

/** The laurel wreath with red berries round the brow, over the hair. */
function wreath(ctx) {
  ctx.part('head', c => {
    const T = headTools(ctx);
    const band = T.region(7, (lx, ly) => {
      const ring = (lx / 6.5) ** 2 + ((ly + 0.2) / 6.7) ** 2 <= 1;
      return ring && ly > -4.4 + Math.abs(lx) * 0.05 && ly < -2.0 + (lx < -2 ? 0.6 : 0);
    });
    const leaves = (x, y, mk) => {
      if (!mk.has(x, y - 1) || !mk.has(x - 1, y)) return 'grass2';
      return (x * 2 + y * 3) % 5 === 0 ? 'leaf2' : (x + y) % 3 === 0 ? 'grass3' : 'leaf1';
    };
    c.stamp(band, leaves);
    const berries = ctx.view === 'front' ? [[3.6, -3.6], [0.4, -4.2], [-3.4, -3.6]] : [[3.0, -3.4], [-0.6, -4.0], [-4.0, -3.0]];
    for (const [x, y] of berries) {
      const [bx, by] = T.H(x, y);
      if (!band.has(Math.round(bx), Math.round(by))) continue;
      c.set(bx, by, 'crimson1');
      c.set(bx + 1, by, 'crimson2');
    }
    // Two leaf tips stand out above the band at the temple.
    const tip = ctx.view === 'front' ? T.H(-5.6, -4.8) : T.H(5.4, -4.6);
    c.stamp(mask().add(...tip).add(tip[0], tip[1] + 1), 'grass2');
  });
}

/** The hood, snow on its crown, drawn in place of the hair. */
function snowHood(ctx) {
  ctx.part('head', c => {
    const { view } = ctx;
    const T = headTools(ctx);
    const hoodMask = T.region(8, (lx, ly) => {
      const inHood = ((lx + 0.3) / 6.9) ** 2 + ((ly + 0.4) / 7.1) ** 2 <= 1;
      const peak = view === 'back' ? (lx + 2.6) ** 2 + (ly + 6.6) ** 2 < 2.4 : (lx + 4.8) ** 2 + (ly + 5.6) ** 2 < 2.4;
      const cowl = ly > 3.5 && ly < 8.4 && Math.abs(lx + 0.5) < 6.6 - (ly - 3.5) * 0.15;
      if (!(inHood || peak || cowl)) return false;
      if (view === 'front' && ((lx - 3.1) / 3.7) ** 2 + ((ly - 0.9) / 4.1) ** 2 <= 1) return false;
      return true;
    });
    c.stamp(hoodMask, (x, y, mk) => {
      const [, ly] = T.headLocal(x, y);
      if (ly < -5.2 && mk.has(x, y - 1) === false) return 'snow1';
      if (ly < -4.6 && !mk.has(x, y - 2)) return 'snow2';
      return lit(NIGHT)(x, y, mk);
    });
    if (view === 'front') {
      // A fur edge round the face opening.
      const rim = T.region(8, (lx, ly) => {
        const inner = ((lx - 3.1) / 3.7) ** 2 + ((ly - 0.9) / 4.1) ** 2;
        return inner > 1 && inner <= 1.45 && hoodMask.has(...T.H(lx, ly).map(Math.round)) && lx > 0.2;
      });
      c.paint(rim, (x, y) => (x + y) % 2 ? 'fur1' : 'stone1');
    }
  });
}

const CHRISTMAS = {
  // Saturnalia, the Romans' own December feast: a cream wool tunic, a red festival cloak, a laurel wreath with red berries.
  'saturnalia-reveler': {
    top: WHITE, sleeve: WHITE, leg: RAMP.wood, boots: RAMP.leather, hem: 0.8, sleeves: 'long',
    clothes(ctx, c, k) {
      const { p, view } = ctx;
      // Two red stripes from the shoulders to the hem (the Roman clavi), a gold hem and belt, the cloak's gold brooch.
      const body = k.torso.clone().union(k.skirt);
      for (const t of [0.3, 0.72]) {
        const from = lerp(k.neckNear, k.neckFar, t), to = lerp(k.hemNear, k.hemFar, t);
        c.paint(line(offset(from, k.up, -1.2), offset(to, k.up, 1)).intersect(body), 'crimson2');
      }
      c.paint(line(offset(k.hemNear, k.up, 0.6), offset(k.hemFar, k.up, 0.6)).intersect(k.skirt), 'gold2');
      c.stamp(line(k.beltNear, k.beltFar), 'gold3', null);
      const pin = offset(view === 'front' ? p.nearShoulder : p.farShoulder, k.up, -1.2);
      c.stamp(mask().ellipse(...pin, 1.2, 1.2), lit(RAMP.gold));
      c.set(...pin, 'gold1');
    },
    cape: { ramp: RAMP.crimson, drape: 9, flare: 2.5, hemColour: 'gold2' },
    bootTrim: FUR,
    head: { layer: 'skin-saturnalia-reveler-head', painter: wreath, hidesHair: false },
  },
  // Snow-trimmed red festival armour with a belt of gold bells.
  'frostbell-legionary': {
    top: RAMP.crimson, sleeve: RAMP.crimson, leg: { hi: 'wood2', mid: 'wood3', lo: 'wood4', deep: 'outline' },
    boots: { hi: 'crimson1', mid: 'crimson2', lo: 'crimson3', deep: 'outline' }, hem: 0.58, sleeves: 'short', straightHem: true,
    clothes(ctx, c, k) {
      const { p, view } = ctx;
      // Segmented chest plates.
      for (const t of [0.3, 0.52, 0.74]) {
        const a = lerp(k.neckNear, k.topNear, t), b = lerp(k.neckFar, k.topFar, t);
        c.paint(line(a, b).intersect(k.torso), 'crimson3');
      }
      // Skirt strips with a white fur hem.
      const hemA = offset(k.hemNear, k.up, 1), hemB = offset(k.hemFar, k.up, 1);
      for (let t = 0.15; t < 0.95; t += 0.22) {
        const top = lerp(k.topNear, k.topFar, t), bot = lerp(hemA, hemB, t);
        c.paint(line(top, bot).intersect(k.skirt), 'crimson3');
      }
      c.paint(line(offset(k.hemNear, k.up, 1.2), offset(k.hemFar, k.up, 1.2), 3).intersect(k.skirt), (x, y) => (x + y) % 3 === 0 ? 'snow2' : 'snow1');
      // Fur collar.
      const collar = offset(p.neck, k.up, -1);
      c.stamp(mask().ellipse(...collar, 4.6, 1.8), (x, y, mk) => (x + y) % 3 === 0 ? 'snow2' : lit(FUR)(x, y, mk));
      // Gold belt with three bells.
      c.stamp(line(k.beltNear, k.beltFar, 2), lit(RAMP.gold));
      const bells = view === 'front' ? [0.18, 0.5, 0.82] : [0.3, 0.7];
      for (const t of bells) {
        const at = offset(lerp(k.beltNear, k.beltFar, t), k.up, -2.2);
        c.stamp(mask().ellipse(...at, 1.3, 1.5), lit(RAMP.gold));
        c.set(...offset(at, k.up, -1.2), 'wood4');
      }
    },
    sleeveCuff: FUR,
    // A gold band on each forearm.
    forearm: true,
    cape: { ramp: RAMP.crimson, drape: 1, flare: 1.5, hemColour: 'snow1', hemWidth: 2 },
    bootTrim: FUR,
    head: null,
  },
  // A dark hooded winter cloak dusted with snow, a holly pin and a small lantern.
  'yule-night-watch': {
    top: NIGHT, sleeve: NIGHT, leg: { hi: 'gray4', mid: 'shadow', lo: 'outline', deep: 'outline' }, boots: RAMP.leather, hem: 0.98, sleeves: 'long',
    clothes(ctx, c, k) {
      const { p, view } = ctx;
      // Cloak opening down the front, a leather belt and the holly pin.
      if (view === 'front') {
        c.paint(line(offset(p.neck, k.up, -1.5), lerp(k.hemNear, k.hemFar, 0.45)).intersect(k.skirt.clone().union(k.torso)), 'leaf3');
        const pin = offset(offset(p.nearShoulder, k.up, -2), k.across, 1.2);
        c.stamp(mask().add(...pin).add(pin[0] + 1, pin[1]).add(pin[0], pin[1] + 1), 'grass2');
        c.set(pin[0] + 1, pin[1] + 1, 'crimson1');
        c.set(pin[0], pin[1] + 2, 'crimson1');
        c.set(pin[0] + 1, pin[1], 'grass3');
      }
      c.paint(line(k.beltNear, k.beltFar), 'leather3');
      // Snow on the shoulders.
      for (const s of [p.nearShoulder, p.farShoulder]) {
        const top = offset(s, k.up, 1.6);
        c.paint(mask().add(...top).add(top[0] + 1, top[1]), 'snow1');
      }
    },
    cape: { ramp: NIGHT, drape: 13, flare: 3, hemColour: 'snow2' },
    lantern: true,
    head: { layer: 'skin-yule-night-watch-head', painter: snowHood, hidesHair: true },
  },
};

/** A Christmas skin's clothes: the concept's own painter (a cloak at the back, boot trims, long or short sleeves, a lantern). */
function christmasCostume(id, figure, armed = false) {
  const style = CHRISTMAS[id];
  const top = tunic(style.top, { skirt: 0, sleeves: 0 });
  const flare = figure === 'female' ? 0.8 : 0;
  return ctx => {
    const { p, part, side, pose } = ctx;
    const limbs = limbShapes(ctx);
    const across = axis(p.farHip, p.nearHip);
    const up = axis(p.hip, p.neck);
    // Not in the concept: where the hips are low (sitting, eating, asleep, defeated) a long cloak or skirt would run off the
    // frame and be cut by its clear border, so a hem stops on row FRAME - 4 and its outline on FRAME - 3. Standing and walking
    // frames are unchanged.
    const inFrame = ([x, y]) => [x, Math.min(y, FRAME - 3.25)];

    if (style.cape) {
      const cp = style.cape;
      part('back', c => {
        const a = add(p.nearShoulder, [side * 1.4, -0.5]), b = add(p.farShoulder, [-side * 1.4, -0.5]);
        const back = -1;
        const cc = inFrame(add(add(p.farHip, [0, cp.drape]), [back * cp.flare - side * 2, 0]));
        const d = inFrame(add(add(p.nearHip, [0, cp.drape]), [back * cp.flare + side * 2, 0]));
        const shape = mask().polygon([a, b, cc, d]);
        c.stamp(shape, (x, y, mk) => { const v = dim(cp.ramp)(x, y, mk); return (x % 3 === 0 && v === cp.ramp.lo) ? cp.ramp.deep : v; });
        c.paint(line(add(cc, [0, -0.5]), add(d, [0, -0.5]), cp.hemWidth ?? 1).intersect(shape), cp.hemColour);
      });
    }

    for (const s of ['far', 'near']) {
      const shoulder = p[`${s}Shoulder`], elbow = p[`${s}Elbow`], hand = p[`${s}Hand`];
      const ankle = p[`${s}Ankle`], knee = p[`${s}Knee`];
      const shadeOf = s === 'near' ? lit : dim;
      part(`${s}Leg`, c => {
        const leg = limbs[`${s}Leg`];
        c.stamp(leg, shadeOf(style.leg));
        c.stamp(limbs[`${s}Foot`], lit(style.boots));
        if (style.bootTrim) {
          const cuff = lerp(knee, ankle, 0.72);
          c.paint(line(offset(cuff, across, -2.4), offset(cuff, across, 2.4), 2).intersect(leg.clone().dilate()), s === 'near' ? style.bootTrim.hi : style.bootTrim.mid);
          c.paint(line(offset(lerp(knee, ankle, 0.85), across, -2), offset(lerp(knee, ankle, 0.85), across, 2)).intersect(leg), style.boots.mid);
        }
      });
      part(`${s}Arm`, c => {
        if (style.sleeves === 'long') {
          const cuff = lerp(elbow, hand, 0.62);
          c.stamp(mask().limb(...shoulder, ...elbow, 5.2, 4.4).limb(...elbow, ...cuff, 4.4, 4.0), shadeOf(style.sleeve));
          c.paint(mask().ellipse(...cuff, 1.7, 0.9), style.sleeve.lo);
        } else {
          const cuff = lerp(shoulder, elbow, 0.8);
          c.stamp(mask().limb(...shoulder, ...cuff, 5.4, 4.8), shadeOf(style.sleeve));
          if (style.sleeveCuff) c.stamp(mask().ellipse(...cuff, 2.2, 1.3), lit(style.sleeveCuff));
          if (style.forearm) {
            const band = lerp(elbow, hand, 0.62), dir = axis(elbow, hand), n = [-dir[1], dir[0]];
            c.paint(line(offset(band, n, -1.6), offset(band, n, 1.6)).intersect(limbs[`${s}Arm`]), s === 'near' ? 'gold2' : 'gold3');
          }
        }
      });
    }

    top(ctx);
    part('torso', c => {
      const topNear = offset(p.nearHip, across, 2.5 - flare), topFar = offset(p.farHip, across, -2.5 + flare);
      const hemNear = inFrame(offset(lerp(p.nearHip, p.nearAnkle, style.hem), across, 3.2 + flare + (style.hem > 0.9 ? 0.8 : 0)));
      const hemFar = inFrame(offset(lerp(p.farHip, p.farAnkle, style.hem * 0.92), across, -2.7 - flare - (style.hem > 0.9 ? 0.8 : 0)));
      const split = lerp(p.hip, lerp(hemNear, hemFar, 0.5), style.hem > 0.9 ? 0.9 : 0.62);
      const skirt = mask().polygon(style.hem > 0.9 || style.straightHem ? [topNear, topFar, hemFar, hemNear] : [topNear, topFar, hemFar, split, hemNear]);
      c.stamp(skirt, lit(style.top));
      const torso = mask().polygon([offset(p.nearShoulder, across, 1.6), offset(p.farShoulder, across, -1.6), topFar, topNear]);
      const beltNear = offset(offset(p.nearHip, across, 2), up, 1), beltFar = offset(offset(p.farHip, across, -2), up, 1);
      const k = { across, up, torso, skirt, topNear, topFar, hemNear, hemFar, beltNear, beltFar,
        neckNear: offset(p.nearShoulder, across, 1), neckFar: offset(p.farShoulder, across, -1) };
      style.clothes(ctx, c, k);
    });

    if (style.lantern) {
      // In the near hand while the arm hangs (stand, walk); hung at the belt otherwise (work, fights, sitting).
      const occupied = armed && pose.weapon === 'hand';
      const hanging = !occupied && !pose.held && !pose.rotate && p.nearHand[1] > p.hip[1] - 2 && pose.weapon !== 'stowed' && Math.abs(p.nearHand[0] - p.nearHip[0]) < 6;
      part(hanging ? 'nearArm' : 'torso', c => {
        // Hang it from the outer hip when armed, clear of the pommel.
        const at = hanging ? add(p.nearHand, [0, 3.2]) : offset(offset(p.nearHip, across, occupied ? 5.2 : 1.5), up, occupied ? -4 : -2.4);
        const pt = (x, y) => add(at, [x, y]);
        c.paint(line(pt(0, -3.2), pt(0, -2.2)), 'wood3');
        c.stamp(mask().polygon([pt(-1.6, -2), pt(1.6, -2), pt(1.8, 1.8), pt(-1.8, 1.8)]), (x, y, mk) => {
          if (!mk.has(x - 1, y) || !mk.has(x + 1, y) || !mk.has(x, y - 1) || !mk.has(x, y + 1)) return 'gold3';
          return 'fire2';
        });
        c.set(...pt(0, 0), 'fire1');
        c.paint(line(pt(-1.2, -2.6), pt(1.2, -2.6)), 'wood4');
      });
    }
  };
}

/** Every skin's painter: the four all-year and crossover skins keep `costume`; the Christmas skins use `christmasCostume`. */
const PAINTER_OF = {
  ...Object.fromEntries(Object.keys(STYLES).map(id => [id, costume])),
  ...Object.fromEntries(Object.keys(CHRISTMAS).map(id => [id, christmasCostume])),
};
export const COSTUME_LAYERS = Object.fromEntries(Object.keys(PAINTER_OF).map(id => [id, { male: `skin-${id}`, female: `skin-${id}-female` }]));
export const COSTUME_PAINTERS = Object.fromEntries(Object.entries(COSTUME_LAYERS).flatMap(([id, figures]) =>
  Object.entries(figures).map(([figure, layer]) => [layer, PAINTER_OF[id](id, figure)])));
export const BELTED_WATCH = Object.fromEntries(['male', 'female'].map(figure =>
  [figure, christmasCostume('yule-night-watch', figure, true)]));
/** A skin's head piece (manifest `skinHeads`): its layer, and whether it is drawn in place of the hair (the hood) or over it. */
export const SKIN_HEADS = Object.fromEntries(Object.entries(CHRISTMAS).filter(([, style]) => style.head)
  .map(([id, { head }]) => [id, { layer: head.layer, hidesHair: head.hidesHair }]));
/** Head-piece painters by layer id: one layer for both bodies (the head is the same on both). */
export const HEAD_PAINTERS = Object.fromEntries(Object.values(CHRISTMAS).filter(style => style.head)
  .map(({ head }) => [head.layer, head.painter]));
