// Original costumes painted on the same pose rig as the normal outfit. The saved body and hair are separate.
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

export const COSTUME_LAYERS = Object.fromEntries(Object.keys(STYLES).map(id => [id, { male: `skin-${id}`, female: `skin-${id}-female` }]));
export const COSTUME_PAINTERS = Object.fromEntries(Object.entries(COSTUME_LAYERS).flatMap(([id, figures]) =>
  Object.entries(figures).map(([figure, layer]) => [layer, costume(id, figure)])));
