// Her armor (2.0.8): her cut of every armor, drawn on her rig from his art. Ported from the approved mockup
// (logs/female-armor-20261222/fem.mjs, Avi 22 Dec): the coat's chest is refitted row by row to bust, waist and hips, the
// shoulder piece is a size smaller and the sleeves slimmer, the face is open, the helmet is cut to a half helmet with her
// hair falling out behind, the boots are slimmer, and the two early sets are cut the same way over a pleated skirt.
// The mockup drew no lying pose: in defeat and sleep (the rotated frames) every cut here turns with her skeleton.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { backPanel, coat, fallenCrest, footwear, headgear, mantle, place } from './gear-armor.mjs';
import { GEAR } from './gear.mjs';
import { inks } from './gear-inks.mjs';
import { GLADIATOR_LAYERS, PAINTERS } from './gladiator.mjs';
import { renderHer, turned } from './her-rig.mjs';
import { RAMP } from './outfits.mjs';
import { GLADIATOR_ACTIONS } from './poses.mjs';
import { FRAME, SLOT_ORDER, add, lerp } from './rig.mjs';

const LIGHT = [15, 20, 25];
const m = () => new Mask(FRAME, FRAME);
const shade = PixelCanvas.shade;
/** Rotation only, as the rig turns a head: an offset on her upright head becomes a frame offset (`back`: the reverse). */
const spin = (pose, [x, y], back = false) => {
  const r = (back ? -1 : 1) * (pose.rotate ?? 0) * Math.PI / 180;
  return [x * Math.cos(r) - y * Math.sin(r), x * Math.sin(r) + y * Math.cos(r)];
};
/** Undo `turned`: the upright body offset of a frame offset (first the sleeper's shear, then the turn). */
const untwist = (pose, [x, y]) => spin(pose, [x, y - (pose.shear ?? 0) * x], true);

// ---- coat: the original chest art, refitted row by row to bust, waist, hips and a flared skirt of plates.
const FIT = {
  31: [-3, 3], 32: [-4, 4], 33: [-4, 4], 34: [-4, 5], 35: [-4, 5], 36: [-4, 5], 37: [-4, 4], 38: [-3, 3], 39: [-3, 3], 40: [-3, 3],
  41: [-3, 3], 42: [-4, 3], 43: [-4, 4], 44: [-5, 4], 45: [-5, 5], 46: [-5, 5], 47: [-6, 5], 48: [-6, 6], 49: [-6, 6], 50: [-5, 6],
  51: [-3, 3],
};
function herChest(level, colors) {
  const src = coat(level, colors).chest, ink = inks(level, colors), out = new PixelCanvas(64, 64), light = LIGHT.includes(level);
  for (let y = 31; y <= 51; y++) {
    const xs = [];
    for (let x = 24; x <= 40; x++) if (src.get(x, y)) xs.push(x);
    if (!xs.length) continue;
    const [a, b] = [xs[0], xs.at(-1)], [l, r] = FIT[y];
    for (let u = l; u <= r; u++) { const c = src.get(Math.round(a + (u - l) / (r - l) * (b - a)), y); if (c) out.set(32 + u, y, c); }
  }
  // One curved breastplate (not two cups): lit from the upper left, a soft shadow under the bust, a cinched belt.
  const st = (x, y, rows) => rows.forEach((row, j) => [...row].forEach((k, i) => k !== '.' && out.set(x + i, y + j, ink[k])));
  if (light) st(30, 34, ['.hmmmd.', 'hmmmmdd', 'mmmdddk', '.kkkkk.']); else st(30, 34, ['.hHhmd.', 'hhmmmdd', 'mmmdddk', '.dkkkk.']);
  st(29, 41, [light ? 'eezgze.' : 'ttygytn']);
  return out;
}
/** The same shoulder piece, a size smaller: every other outer column and row is dropped. */
function smaller(shoulder) {
  const s = new PixelCanvas(64, 64);
  for (let y = 24; y < 44; y++) for (let x = 16; x < 36; x++) {
    const q = shoulder.get(Math.round(28 + (x - 28) * 1.28), Math.round(34 + (y - 34) * 1.28));
    if (q) s.set(x, y, q);
  }
  return s;
}
function herSleeve(c, ctx, side, ink, shoulder) {
  const { p, pose, view } = ctx, near = side === 'near', sh = p[side + 'Shoulder'], el = p[side + 'Elbow'], ha = p[side + 'Hand'];
  const lit = near ? shade(ink.m, ink.d, ink.k) : shade(ink.d, ink.k, ink.o);
  c.paint(m().limb(...sh, ...el, 3.6, 3.1).limb(...el, ...ha, 3.4, 2.9), lit);
  c.paint(m().ellipse(...ha, 1.6, 1.6), lit);
  const b = lerp(el, ha, 0.3), ac = [(ha[1] - el[1]) / 4, (el[0] - ha[0]) / 4];
  c.paint(m().line(b[0] - ac[0], b[1] - ac[1], b[0] + ac[0], b[1] + ac[1]), near ? ink.t : ink.n);
  // His fallen shoulder sits 4 px further along the arm; hers, a size smaller, 3.
  if (near) place(c, shoulder, sh, [pose.rotate === -90 ? 25 : 28, 34], pose.rotate, view === 'back');
  else c.paint(m().ellipse(...sh, 2.8, 2.3), lit);
  c.outlineAll();
}
export function herCoat(level, colors) {
  const ink = inks(level, colors), chest = herChest(level, colors), shoulder = smaller(coat(level, colors).shoulder);
  const cape = mantle(level, colors), panel = backPanel(level, colors);
  return ctx => {
    const { p, pose, view, part } = ctx;
    if (pose.face === 'sleep') return;
    part('back', c => {
      if (pose.rotate === -90) {
        // His cloak pools under the fallen shoulders, along the ground; lying, her shoulders are where his are.
        c.paint(c.mask().polygon([[17, 51], [30, 51], [41, 58], [35, 57], [31, 59], [20, 58], [11, 59]]), ink.f);
        c.paint(c.mask().line(13, 57, 30, 56, 2), ink.c);
        c.paint(c.mask().line(15, 58, 28, 57), ink.t);
      } else {
        place(c, cape, p.neck, [32, pose.rotate ? 35 : 33], pose.rotate);
        if (view === 'back') place(c, panel, p.neck, [32, 33], 0);
      }
      c.outlineAll();
    });
    for (const side of ['far', 'near']) part(side + 'Arm', c => herSleeve(c, ctx, side, ink, shoulder));
    part('torso', c => {
      c.paint(ctx.shapes.torso, ink.k);
      // Lying, the refitted chest turns with her torso as his does.
      if (pose.rotate) place(c, chest, p.hip, [32, 44], pose.rotate);
      else {
        const knees = lerp(p.nearKnee, p.farKnee, 0.5);
        for (let y = 30; y <= 51; y++) {
          const t = Math.min(1, (y - 33) / 11), below = Math.max(0, y - 44) / 7;
          const dx = Math.round(p.hip[0] + pose.lean * (1 - t) + below * (knees[0] - p.hip[0])) - 32;
          const ty = Math.round(p.hip[1] + y - 44 - pose.breath * (1 - t) - (pose.seat ? below * 3 : 0));
          for (let x = 24; x <= 40; x++) { const q = chest.get(x, y); if (q) c.set(x + dx, ty, q); }
        }
      }
      c.outlineAll();
    });
  };
}

// ---- head: the same crown, crest and brow; the nape is cut away so the hair falls out, and the face is open.
const keepsBackWing = level => level === 30;
/** The face opening of her helmets, in the head art's own rows: [y, first x, last x]. */
export const FACE = [[23, 34, 37], [24, 33, 38], [25, 33, 38], [26, 32, 39], [27, 32, 39], [28, 33, 38], [29, 33, 38], [30, 34, 37], [31, 34, 36]];
export function herHelm(level, rear, colors, face = FACE) {
  const src = headgear(level, rear, colors), ink = inks(level, colors), c = new PixelCanvas(64, 64), light = LIGHT.includes(level);
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const q = src.get(x, y);
    if (!q || q === 'outline') continue;
    if (rear && y > 22 + Math.max(0, Math.abs(x - 32.5) - 2.5) * 1.2 + (light ? 1 : 0)) continue; // half helm: an arch open behind
    if (!rear && x < 33 && y > 24 + Math.max(0, (x - 27) * 0.55) + (light ? 1 : 0)) continue;
    if (y > 31 || (!rear && x > 32 && y > 23 && !(light && x > 38 && y < 30))) continue; // no visor, gorget or cowl by the face
    if (rear && ((x < 27 && y > 20 && !keepsBackWing(level)) || (x > 39 && y > 21))) continue;
    c.set(x, y, q);
  }
  // A trim band closes the cut edge, so it reads as made that way.
  if (rear) for (let x = 25; x <= 40; x++) { let y = 32; while (y > 18 && !c.get(x, y)) y--; if (y > 20) c.set(x, y, x < 36 ? ink.t : ink.n); }
  else for (let x = 25; x <= 32; x++) { let y = 34; while (y > 20 && !c.get(x, y)) y--; if (y > 20) c.set(x, y, ink.t); }
  if (!rear) for (const [y, a, b] of face) for (let x = a; x <= b; x++) c.clearPixel(x, y);
  // A slim cheek guard in front of the ear.
  if (!rear && !light) {
    for (const [x, y, k] of [[31, 24, 'h'], [31, 25, 'h'], [31, 26, 'm'], [31, 27, 'm'], [32, 28, 'd'], [32, 29, 'd'], [33, 30, 'k'], [32, 24, 't'], [32, 25, 't']]) c.set(x, y, ink[k]);
  }
  c.outlineAll();
  if (!rear) for (const [y, a, b] of face) for (let x = a + 1; x <= b - 1; x++) c.clearPixel(x, y);
  return c;
}
/** Her tier helmet. Lying, the face rows are not cut (they are upright rows); the helmet turns whole, as his does. */
export function herHead(level, colors, face = FACE) {
  const front = herHelm(level, false, colors, face), whole = herHelm(level, false, colors, []), back = herHelm(level, true, colors);
  return ({ p, pose, view, part }) => {
    if (pose.face === 'sleep') return;
    part('head', c => {
      place(c, view === 'back' ? back : pose.rotate ? whole : front, p.head, [33, 26], pose.rotate, false, true);
      if (pose.rotate === -90) fallenCrest(level, c, p.head, colors);
    });
  };
}

// ---- hair under a helmet: falls out behind, tinted like the game's hair.
export function helmHair(style, r = RAMP.gray) {
  const strands = (x, y, mk) => { // long strands, not dots
    const b = shade(r.hi, r.mid, r.lo)(x, y, mk);
    if (b !== r.mid) return b;
    const q = (((x + Math.floor(y / 5)) % 4) + 4) % 4;
    return q === 0 ? r.lo : q === 2 && y % 5 < 3 ? r.hi : r.mid;
  };
  return ({ p, pose, view, part }) => {
    const [hx, hy] = p.head, sway = Math.max(-1.6, Math.min(1.6, (pose.nearLeg[0] - pose.farLeg[0]) / 26)) - pose.lean * 0.25;
    // Lying, the hair turns with her head and spreads on the ground behind her.
    const P = pose.rotate ? (x, y, k = 0) => add(p.head, spin(pose, [x + sway * k, y])) : (x, y, k = 0) => [hx + x + sway * k, hy + y];
    const shape = (pts, w) => { const k = m(); pts.slice(1).forEach((q, i) => k.limb(...pts[i], ...q, w[i], w[i + 1])); return k; };
    const lock = (c, pts, w) => {
      let k = shape(pts, w);
      // Lying, a lock never reaches into the frame's bottom border (row 62, where the 1 px border would cut it): the ground
      // stops it, and it lies flat along row 61, outline included. Only a lock that would reach that far changes.
      if (pose.rotate && k.bounds().maxY > FRAME - 4) k = shape(pts.map(([x, y], i) => [x, Math.min(y, FRAME - 2.6 - w[i] / 2)]), w);
      c.stamp(k, strands);
    };
    const hanging = pose.rotate ? 'back' : view === 'front' ? 'nearArm' : 'head';
    if (view === 'front') {
      part('head', c => lock(c, [P(-3.4, 0), P(-4.4, 3), P(-4.2, 5.4, 0.4)], style === 'short' ? [6, 5.4, 3.4] : [6, 5.4, 4.6]));
      if (style === 'long') part(hanging, c => lock(c, [P(-4.4, 4.4, 0.2), P(-5.6, 8.4, 0.7), P(-5.4, 12.6, 1.1), P(-6.4, 16, 1.7)], [5, 4.8, 3.8, 1.6]));
      if (style === 'ponytail') part(hanging, c => lock(c, [P(-5.4, -0.6), P(-8.4, 1.6, 0.5), P(-9.4, 6, 1), P(-8.4, 11, 1.7)], [3, 4.2, 3.8, 1.6]));
    } else {
      part('head', c => lock(c, [P(-0.4, -0.4), P(-0.4, 4), P(-0.6, 6, 0.3)], style === 'short' ? [11, 10.4, 8] : [11, 10.4, 9.6]));
      if (style === 'long') part(hanging, c => lock(c, [P(-0.8, 4), P(-1.2, 9, 0.6), P(-1.4, 13.6, 1.1), P(-1.8, 17, 1.6)], [9.6, 9, 6.6, 2.4]));
      if (style === 'ponytail') part(hanging, c => lock(c, [P(-0.6, 1.4), P(-2.6, 5, 0.6), P(-2.4, 10, 1.1), P(-3.4, 15, 1.8)], [3.6, 5, 4.4, 1.6]));
    }
  };
}

// ---- boots: the same boot, slimmer at the ankle.
export function herBoots(level, colors) {
  const ink = inks(level, colors), boots = [footwear(level, true, colors), footwear(level, false, colors)];
  return ({ p, pose, part }) => {
    if (pose.face === 'sleep') return;
    for (const [i, side] of ['far', 'near'].entries()) {
      const kn = p[side + 'Knee'], an = p[side + 'Ankle'], [ax, ay] = an, boot = boots[i];
      const ang = Math.abs(kn[0] - Math.round(ax)) < 1 ? 0 : Math.atan2(kn[0] - ax, ay - kn[1]), sole = Math.round(ay + 1.5);
      const cos = Math.cos(ang), sin = Math.sin(ang);
      part(side + 'Leg', c => {
        c.paint(m().limb(...kn, ax, ay, 3.4, 2.8), i ? shade(ink.m, ink.d, ink.k) : shade(ink.d, ink.k, ink.o));
        for (let y = Math.floor(ay) - 11; y <= Math.ceil(ay) + 4; y++) for (let x = Math.floor(ax) - 8; x <= Math.ceil(ax) + 8; x++) {
          const dx = x - Math.round(ax), dy = y - (sole - 1), u = Math.round(dx * cos + dy * sin), v = Math.round(dy * cos - dx * sin);
          // Drop the boot's widest column, and pull the ankle in: a tall, narrow shaft on the same sole.
          const shaft = v <= -2 && u >= -1 && u <= (v < -5 ? 2 : 1) ? boot.get(28 + Math.round(u * 1.25), 57 + Math.max(-8, v)) : null;
          const toe = dy >= -1 && dx <= 3 ? boot.get(28 + dx, 57 + dy) : null;
          if (toe || shaft) c.set(x, y, toe || shaft);
        }
        c.outlineAll();
      });
    }
  };
}

// ---- the two early sets (leather, iron) with the same cut.
/** Her body as her-body draws it, once per frame (keyed by the frame's joints). */
const bodies = new WeakMap();
const herBody = ctx => {
  if (!bodies.has(ctx.p)) bodies.set(ctx.p, renderHer(ctx.pose, ctx.view, PAINTERS['body-female'], true));
  return bodies.get(ctx.p);
};
const BODY_SLOTS = ['farLeg', 'nearLeg', 'farArm', 'torso', 'head', 'nearArm'];
/** Every pixel of a piece that shows beside open ground (neither the piece nor her body) or beside a `cleared` pixel turns
 *  to outline, so the piece keeps its outline where her slimmer body leaves it bare, and never grows wider. A part's
 *  pixels under her body parts in front are hidden, as renderHer hides them. */
function keepOutline(c, ctx, slot, cleared = c.mask()) {
  const order = SLOT_ORDER[ctx.view], hidden = c.mask();
  for (const front of order.slice(order.indexOf(slot) + 1)) if (BODY_SLOTS.includes(front)) hidden.union(ctx.shapes[front].dilate());
  const body = herBody(ctx), shows = (x, y) => c.opaque(x, y) && !hidden.has(x, y);
  const open = (x, y) => !shows(x, y) && (cleared.has(x, y) || !body.opaque(x, y));
  const edge = [];
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    if (shows(x, y) && [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => open(x + dx, y + dy))) edge.push([x, y]);
  }
  for (const [x, y] of edge) c.set(x, y, 'outline');
}
/** Clear a torso part outside her torso above the hips (her chest and waist); the hanging plates and kilt keep their length.
 *  The cut edge keeps its outline. */
function fitTorso(c, ctx) {
  const { p, pose, shapes } = ctx, keep = shapes.torso.dilate(), hip = Math.round(p.hip[1]) - 1, cleared = c.mask();
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const above = pose.rotate ? untwist(pose, [x + 0.5 - p.hip[0], y + 0.5 - p.hip[1]])[1] < -1 : y < hip;
    if (above && !keep.has(x, y) && c.opaque(x, y)) { c.clearPixel(x, y); cleared.add(x, y); }
  }
  keepOutline(c, ctx, 'torso', cleared);
}
/** Pleated cloth hanging from her hips: a hem at the bottom and every third pleat dark. Lying, the pleats run along her body. */
function pleats(ctx, { hem, dark, phase, fill }) {
  const { p, pose } = ctx;
  if (!pose.rotate) return (x, y, q) => (!q.has(x, y + 1) ? hem : ((x % 3) + 3) % 3 === phase ? dark : fill(x, y, q));
  const [dx, dy] = turned(pose, [0, 1]); // one pixel down her body
  return (x, y, q) => {
    const [lx, ly] = untwist(pose, [x + 0.5 - p.hip[0], y + 0.5 - p.hip[1]]);
    if (ly > 3 && !q.has(Math.round(x + dx), Math.round(y + dy))) return hem;
    return Math.floor(lx + 32) % 3 === phase ? dark : fill(x, y, q);
  };
}
/** A trapezoid hanging from her hips, in upright body-local offsets [[dx, dy], ...]. */
const hipPolygon = (ctx, pts) => m().polygon(pts.map(q => add(ctx.p.hip, turned(ctx.pose, q))));
const cut = (painter, light) => ctx => painter({ ...ctx, part: (slot, draw) => ctx.part(slot, c => {
  draw(c);
  if (slot !== 'torso') return keepOutline(c, ctx, slot);
  fitTorso(c, ctx);
  const { p, pose, view } = ctx;
  if (light) {
    // Leather plates over the skirt, from the belt down.
    const fill = pleats(ctx, { hem: 'leather3', dark: 'leather3', phase: 2, fill: shade('leather1', 'leather2', 'leather3') });
    if (pose.rotate) c.stamp(hipPolygon(ctx, [[-4, -1], [4, -1], [5.4, 5], [-5.4, 5]]), fill);
    else { const [x, y] = p.hip; c.stamp(m().polygon([[x - 4, y - 1], [x + 4, y - 1], [x + 5.4, y + 5], [x - 5.4, y + 5]]), fill); }
  }
  // A seam under the bust and a glint at the neckline.
  if (view === 'front') {
    const seam = light ? 'leather3' : 'steel4', glint = light ? 'leather1' : 'white';
    // Only on the piece, never on its outline or beside it.
    const mark = ([x, y], name) => { const q = c.get(Math.round(x), Math.round(y)); if (q && q !== 'outline') c.set(x, y, name); };
    if (pose.rotate) {
      for (let i = -2; i < 4; i++) mark(add(p.neck, turned(pose, [i, 6])), seam);
      mark(add(p.neck, turned(pose, [1, 4])), glint); mark(add(p.neck, turned(pose, [2, 4])), glint);
    } else {
      const y = Math.round(p.neck[1] + 4), x = Math.round(p.neck[0]);
      for (let i = -2; i < 4; i++) mark([x + i, y + 2], seam);
      mark([x + 1, y], glint); mark([x + 2, y], glint);
    }
  }
}) });
/** The hood and the iron helmet open behind and at the face, with a trim along the cut. Lying, the cut turns with her head. */
const openBack = (painter, light) => ctx => painter({ ...ctx, part: (slot, draw) => ctx.part(slot, c => {
  draw(c);
  const { p, pose, view } = ctx, [hx, hy] = p.head, rear = view === 'back', trim = light ? 'leather1' : 'gold2';
  for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
    const [lx, ly] = spin(pose, [x + 0.5 - hx, y + 0.5 - hy], true);
    const open = rear ? ly > -2.4 + Math.max(0, Math.abs(lx) - 2.5) * 1.2
      : lx < 0.4 ? ly > -0.8 + Math.max(0, lx + 5) * 0.35 : light ? (ly > 4.6 || (ly > -3 && lx > 0.4 && lx < 6)) : ly > -1.6 && lx > 0.4;
    if (open) c.clearPixel(x, y);
  }
  // Upright and facing us, the face rows of her tier helmets stay open here too (the iron brow sat on her own brow).
  if (!rear && !pose.rotate) {
    const ox = Math.round(hx) - 33, oy = Math.round(hy) - 26;
    for (const [y, a, b] of FACE) for (let x = a + 1; x < b; x++) c.clearPixel(x + ox, y + oy);
  }
  if (!pose.rotate) {
    for (let x = Math.round(hx) - 7; x <= Math.round(hx) + (rear ? 7 : 0); x++) {
      let y = Math.round(hy) + 6;
      while (y > hy - 6 && !c.get(x, y)) y--;
      if (y > hy - 5) c.set(x, y, trim);
    }
  } else {
    for (let u = -7; u <= (rear ? 7 : 0); u++) {
      for (let v = 6; v > -6; v--) {
        const [x, y] = add(p.head, spin(pose, [u, v])).map(Math.round);
        if (c.get(x, y)) { if (v > -5) c.set(x, y, trim); break; }
      }
    }
  }
}) });

const g = RAMP.gray;
/** Early sets: a short pleated skirt in the player's cloth colour (tinted), under the belt and plates. */
function skirt(ctx) {
  ctx.part('torso', c => {
    const { p, pose } = ctx, cloth = pleats(ctx, { hem: g.hi, dark: g.lo, phase: 0, fill: () => g.mid });
    const knees = lerp(p.nearKnee, p.farKnee, 0.5);
    if (pose.rotate) {
      const k = untwist(pose, [knees[0] - p.hip[0], knees[1] - p.hip[1]])[0];
      c.stamp(hipPolygon(ctx, [[-4.2, 1], [4.2, 1], [5.8 + k * 0.5, 6.4], [-5.8 + k * 0.5, 6.4]]), cloth);
    } else {
      const [x, y] = p.hip, k = knees[0] - x;
      c.stamp(m().polygon([[x - 4.2, y + 1], [x + 4.2, y + 1], [x + 5.8 + k * 0.5, y + 6.4], [x - 5.8 + k * 0.5, y + 6.4]]), cloth);
    }
  });
}

// ---- the layers.
const TIER = Object.values(GEAR.templates).filter(t => ['head', 'body', 'feet'].includes(t.slot));
const TIER_PAINTERS = { helm: herHead, coat: herCoat, boots: herBoots };
const tintOf = id => { const layer = GLADIATOR_LAYERS.find(l => l.id === id); return layer?.tintable ? { tint: layer.tint } : {}; };
const shared = (id, slot) => ({ id: `her-${id}`, shared: id, slot, ...tintOf(id) });

/** Her 32 layers, each keyed by the shared layer it stands in for (null: hers only). */
export const HER_LAYERS = [
  { id: 'her-body', shared: 'body-female', slot: 'base', ...tintOf('body-female') },
  { id: 'her-cloth', shared: 'cloth-female', slot: 'base', ...tintOf('cloth-female') },
  { id: 'her-skirt', shared: null, slot: 'skirt', tint: 'cloth' },
  ...['', '-long', '-ponytail'].map(style => ({ id: `her-helm-hair${style}`, shared: null, slot: 'hair', tint: 'hair' })),
  shared('armor-light', 'body'), shared('armor-heavy', 'body'),
  shared('head-hood', 'head'), shared('head-helmet', 'head'), shared('head-helmet-crest', 'head'),
  ...TIER.map(({ layer, slot }) => shared(layer, slot)),
];

/** One painter per layer. Her tier pieces take the dye pass's inks, like his. Her body and clothes are the game's own. */
export function HER_PAINTERS(colors) {
  return {
    'her-body': PAINTERS['body-female'],
    // The chest wrap fitted to her torso; the kilt keeps its length.
    'her-cloth': ctx => PAINTERS['cloth-female']({ ...ctx, part: (slot, draw) => ctx.part(slot, c => { draw(c); fitTorso(c, ctx); }) }),
    'her-skirt': skirt,
    'her-helm-hair': helmHair('short'),
    'her-helm-hair-long': helmHair('long'),
    'her-helm-hair-ponytail': helmHair('ponytail'),
    'her-armor-light': cut(PAINTERS['armor-light'], true),
    'her-armor-heavy': cut(PAINTERS['armor-heavy'], false),
    'her-head-hood': openBack(PAINTERS['head-hood'], true),
    'her-head-helmet': openBack(PAINTERS['head-helmet'], false),
    'her-head-helmet-crest': PAINTERS['head-helmet-crest'],
    ...Object.fromEntries(TIER.map(({ layer, level, kind }) => [`her-${layer}`, TIER_PAINTERS[kind](level, colors)])),
  };
}

const VIEW_DIR = { front: 'se', back: 'ne' };
/** Her body is clipped to her torso, as the mockup drew it. */
const CLIPPED = new Set(['her-body']);

/** Every layer in every pose, named `${id}/${action}/${dir}/${i}` in renderGladiator's order, with his frame pivots. */
export function renderHerFrames(colors) {
  const painters = HER_PAINTERS(colors), frames = [];
  for (const [action, def] of Object.entries(GLADIATOR_ACTIONS)) {
    for (const view of def.views) {
      const anchor = def.anchor ? { anchorX: def.anchor.x, anchorY: def.anchor.y } : {};
      def.frames.forEach((pose, i) => {
        for (const { id } of HER_LAYERS) {
          frames.push({ name: `${id}/${action}/${VIEW_DIR[view]}/${i}`, canvas: renderHer(pose, view, painters[id], CLIPPED.has(id)), ...anchor });
        }
      });
    }
  }
  return frames;
}
