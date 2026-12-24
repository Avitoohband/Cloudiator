// Her rig (2.0.8): the female skeleton and renderer her cut of every armor is drawn on. His poses with narrower shoulders
// and slimmer limbs; her hands and feet stay where his are, so weapons, shields and every pose are shared.
import { Mask, PixelCanvas } from '../tools/canvas.mjs';
import { DIMS, FRAME, SLOT_ORDER, clearBorder, lerp, limbShapes, skeleton } from './rig.mjs';

export const SLIM = { legW: [4.5, 3.4, 2.9], armW: [3.0, 2.7, 2.5], hand: 1.7 };
const BODY_SLOTS = new Set(['farLeg', 'nearLeg', 'farArm', 'torso', 'head', 'nearArm']);

/** Run `fn` with her limb widths in the rig's shared DIMS, which painters and limbShapes read. */
function slimmed(fn) {
  const his = { legW: DIMS.legW, armW: DIMS.armW, hand: DIMS.hand };
  Object.assign(DIMS, SLIM);
  try { return fn(); } finally { Object.assign(DIMS, his); }
}

/**
 * The frame offset of an offset measured on her upright body: a lying pose turns it, and the sleeper's shear slants it, as
 * `skeleton` moves her joints. Upright poses keep it exactly.
 */
export function turned(pose, [dx, dy]) {
  const r = (pose.rotate ?? 0) * Math.PI / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const x = dx * cos - dy * sin;
  return [x, dx * sin + dy * cos + (pose.shear ?? 0) * x];
}

/**
 * Her torso: bust, cinched waist and hips. `points` are her skeleton's joints; in the front view the chest points where
 * she faces (screen right). Lying down (`pose.rotate`), the widths turn with her body.
 */
export function herTorso(points, view, pose = {}) {
  const { neck, hip } = points;
  const waist = lerp(neck, hip, 0.62);
  const bust = lerp(neck, hip, 0.3);
  const forward = view === 'front' ? 0.9 : 0;
  const at = (q, dx, dy = 0) => { const [x, y] = turned(pose, [dx, dy]); return [q[0] + x, q[1] + y]; };
  return [
    at(neck, -4.2, -0.4), at(neck, 4.2, -0.4), at(bust, 4.4 + forward), at(waist, 2.9),
    at(hip, 4.4, 0.5), at(hip, -4.4, 0.5), at(waist, -2.9), at(bust, -4.2),
  ];
}

/**
 * His skeleton with the shoulders 1.1 px in on each side and the elbows 0.5 px in (not when lying), plus her silhouette
 * masks per depth slot as `shapes`.
 */
export function herSkeleton(pose, view) {
  const S = skeleton(pose, view);
  const { p, side } = S;
  const shift = (key, dx) => { p[key] = [p[key][0] + dx, p[key][1]]; };
  if (!S.pose.rotate) {
    shift('nearShoulder', -side * 1.1); shift('farShoulder', side * 1.1);
    shift('nearElbow', -side * 0.5); shift('farElbow', side * 0.5);
  }
  const limbs = slimmed(() => limbShapes(S));
  S.shapes = {
    nearLeg: limbs.nearLeg.clone().union(limbs.nearFoot), farLeg: limbs.farLeg.clone().union(limbs.farFoot),
    nearArm: limbs.nearArm, farArm: limbs.farArm,
    torso: new Mask(FRAME, FRAME).polygon(herTorso(p, view, S.pose)).union(limbs.neck), head: limbs.head,
  };
  return S;
}

/** Her silhouette masks for one pose: what renderHer occludes and clips with. */
export function herMasks(pose, view) {
  return herSkeleton(pose, view).shapes;
}

/** One painter's layer on her skeleton, cut by her own body parts in front. `clip` also cuts torso parts to her torso. */
export function renderHer(pose, view, painter, clip = false) {
  const S = herSkeleton(pose, view);
  const order = SLOT_ORDER[view];
  const out = new PixelCanvas(FRAME, FRAME);
  slimmed(() => {
    const parts = [];
    painter({ ...S, part: (slot, draw) => parts.push({ slot, draw }) });
    parts.sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot));
    for (const { slot, draw } of parts) {
      if (!order.includes(slot)) throw new Error(`Unknown slot ${slot}`);
      const temp = new PixelCanvas(FRAME, FRAME);
      draw(temp);
      const occluder = new Mask(FRAME, FRAME);
      for (const front of order.slice(order.indexOf(slot) + 1)) if (BODY_SLOTS.has(front)) occluder.union(S.shapes[front].dilate());
      temp.erase(occluder);
      if (clip && slot === 'torso') {
        const keep = S.shapes.torso.dilate();
        for (let y = 0; y < FRAME; y += 1) for (let x = 0; x < FRAME; x += 1) if (!keep.has(x, y)) temp.clearPixel(x, y);
      }
      out.blit(temp, 0, 0);
    }
  });
  clearBorder(out);
  return out;
}
