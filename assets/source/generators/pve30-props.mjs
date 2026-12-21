// Original isometric scenery for the level-30 routes. Each prop is anchored at its first tile's north vertex.
import { PixelCanvas } from '../tools/canvas.mjs';
import { propCanvas, finishProp } from './props.mjs';

const shade = PixelCanvas.shade;
const floor = { walkable: true, layer: 'floor', sortY: 0 };
const tall = { occludes: true };
const stone = ['stone2', 'stone3', 'stone4', 'stone5'];
const slate = ['steel2', 'steel3', 'steel4', 'shadow'];
const gilt = ['sand1', 'sand2', 'sand4', 'wood3'];
const iron = ['steel3', 'steel4', 'stone5', 'outline'];
const wet = ['teal1', 'teal2', 'teal3', 'teal4'];
const p = ({ g }, u, v, height = 0) => {
  const [x, y] = g(u, v);
  return [x, y - height];
};
const offset = ([x, y], dx, dy) => [x + dx, y + dy];
const polygon = ({ c, m }, points, fill, outline) => c.stamp(m().polygon(points), fill, outline);
const line = ({ c, m }, a, b, fill, width = 1) => c.paint(m().line(...a, ...b, width), fill);
const ellipse = ({ c, m }, [x, y], rx, ry, fill, outline = null) => c.stamp(m().ellipse(x, y, rx, ry), fill, outline);
const top = (P, u, v, w, d, h) => [p(P, u, v, h), p(P, u + w, v, h), p(P, u + w, v + d, h), p(P, u, v + d, h)];

/** A rectangular solid, shading its upper, south-west and south-east faces separately. */
function block(P, u, v, w, d, lo, hi, [edge, lit, side, dark]) {
  const lower = top(P, u, v, w, d, lo);
  const upper = top(P, u, v, w, d, hi);
  polygon(P, [lower[3], lower[2], upper[2], upper[3]], shade(lit, side, dark), dark);
  polygon(P, [lower[2], lower[1], upper[1], upper[2]], shade(side, dark, dark), dark);
  polygon(P, upper, shade(edge, lit, side), dark);
}

/** Courses and off-set joints on the two visible faces of a wall. */
function wall(P, u, v, w, d, height, colors, course = 7) {
  block(P, u, v, w, d, 0, height, colors);
  for (let h = course, row = 0; h < height; h += course, row += 1) {
    for (const [run, at] of [
      [w, (along, z) => p(P, u + along, v + d, z)],
      [d, (along, z) => p(P, u + w, v + along, z)],
    ]) {
      line(P, at(0, h), at(run, h), colors[3]);
      for (let t = row % 2 ? 0.43 : 0.23; t < run - 0.15; t += 0.45) {
        line(P, at(t, h - course), at(t, h), colors[3]);
        line(P, at(t + 0.04, h - course + 1), at(t + 0.04, h - 2), colors[2]);
      }
    }
  }
}

/** Profile of a faceted outcrop, in screen pixels relative to its stone's ground contact. */
function facet(P, foot, width, height, lean, colors) {
  const at = (x, y) => offset(foot, x * width, y * height);
  const tip = at(lean, -1);
  const crest = at(lean + 0.08, -0.68);
  const seam = at(0.12, 0);
  const left = at(-0.51, -0.02);
  const right = at(0.48, -0.13);
  const [bright, body, side, rim] = colors;
  polygon(P, [left, at(-0.38, -0.5), tip, crest, seam], shade(bright, body, side), rim);
  polygon(P, [tip, at(lean + 0.23, -0.86), at(0.36, -0.48), right, seam, crest], shade(body, side, rim), rim);
  line(P, tip, crest, bright);
}

function reeds() {
  const P = propCanvas(1, 1, 25);
  ellipse(P, p(P, 0.49, 0.52), 18, 7, 'teal4');
  const stems = [
    [0.24, 0.39, -7, 17], [0.31, 0.5, -5, 21], [0.52, 0.28, 2, 23], [0.65, 0.32, 5, 18],
    [0.41, 0.64, -5, 14], [0.61, 0.64, 7, 16], [0.72, 0.48, 9, 21],
  ];
  for (const [u, v, tilt, height] of stems) {
    const foot = p(P, u, v);
    const head = offset(foot, tilt, -height);
    line(P, foot, head, 'grass4', 2);
    line(P, offset(foot, 0, -2), offset(head, 0, 1), 'grass2');
    line(P, offset(foot, tilt * 0.48, -height / 3), offset(foot, -tilt, -height / 1.8), 'leaf1');
    ellipse(P, head, 1.8, 3.2, shade('sand2', 'wood2', 'wood3'), 'wood4');
  }
  return finishProp(P);
}

function willow() {
  const P = propCanvas(1, 1, 63, 10);
  const foot = p(P, 0.52, 0.53);
  const at = (x, y) => offset(foot, x, y);
  ellipse(P, at(0, 1), 21, 8, 'teal4');
  polygon(P, [at(-12, 4), at(-4, -5), at(-5, -19), at(-11, -35), at(-3, -41),
    at(2, -19), at(9, -32), at(16, -34), at(11, -24), at(3, -12), at(8, 3)], shade('wood1', 'wood2', 'wood4'));
  for (const [x, y, w, h] of [[-17, -42, 15, 11], [-4, -48, 17, 13], [13, -44, 17, 12], [25, -38, 10, 9]]) {
    ellipse(P, at(x, y), w, h, shade('grass2', 'leaf1', 'leaf3'), 'leaf3');
    for (const dx of [-7, 0, 6]) {
      const a = at(x + dx, y + 1);
      const b = at(x + dx + 3, y + h + 10 - Math.abs(dx));
      line(P, a, b, 'leaf2', 3);
      line(P, offset(a, -1, 1), offset(b, -1, -2), 'grass3');
    }
  }
  return finishProp(P, tall);
}

function steppingStones() {
  const P = propCanvas(1, 1, 8);
  for (const [u, v, rx, ry] of [[0.23, 0.3, 11, 4.5], [0.75, 0.38, 10, 4.3], [0.53, 0.69, 14, 5]]) {
    ellipse(P, p(P, u, v), rx, ry, 'water3');
    ellipse(P, p(P, u, v, 2), rx - 1, ry - 0.7, shade('stone1', 'stone2', 'stone4'), 'stone5');
    line(P, p(P, u - 0.06, v + 0.04, 3), p(P, u + 0.08, v + 0.06, 3), 'stone3');
  }
  return finishProp(P, floor);
}

function fordPost() {
  const P = propCanvas(1, 1, 42);
  const at = (x, y) => offset(p(P, 0.51, 0.48), x, y);
  block(P, 0.34, 0.33, 0.33, 0.29, 0, 5, slate);
  polygon(P, [at(-3, -4), at(-3, -34), at(2, -39), at(4, -35), at(4, -4)], shade('wood1', 'wood2', 'wood4'));
  polygon(P, [at(-12, -31), at(9, -36), at(16, -32), at(10, -27), at(-12, -23)], shade('sand1', 'wood1', 'wood3'));
  line(P, at(-7, -28), at(8, -31), 'teal4', 2);
  line(P, at(4, -33), at(8, -31), 'teal4');
  line(P, at(8, -31), at(4, -28), 'teal4');
  return finishProp(P);
}

function crag() {
  const P = propCanvas(1, 1, 54);
  facet(P, p(P, 0.35, 0.42), 40, 47, -0.16, ['stone3', 'stone4', 'stone5', 'shadow']);
  facet(P, p(P, 0.6, 0.56), 33, 31, 0.11, ['sand4', 'stone4', 'stone5', 'shadow']);
  for (const [u, v, h] of [[0.39, 0.68, 13], [0.43, 0.68, 10], [0.53, 0.63, 7]]) {
    line(P, p(P, u, v, h), p(P, u + 0.13, v, h), 'fire4');
  }
  return finishProp(P, tall);
}

function vent() {
  const P = propCanvas(1, 1, 32);
  const at = (x, y) => offset(p(P, 0.49, 0.53), x, y);
  polygon(P, [at(-23, -1), at(-12, -10), at(8, -13), at(22, -2), at(14, 7), at(-9, 9)], shade('stone3', 'stone4', 'stone5'));
  ellipse(P, at(0, -4), 13, 5, 'crimson4');
  ellipse(P, at(0, -4), 8, 2.8, 'fire4');
  line(P, at(-7, -4), at(6, -4), 'fire2');
  for (const [x, y, w] of [[-1, -12, 5], [-2, -17, 8], [2, -23, 11], [8, -29, 7]]) {
    ellipse(P, at(x, y), w, 2.5, shade('stone3', 'stone4', 'shadow'));
  }
  return finishProp(P, { light: { radius: 3, color: 'fire4' } });
}

function cairn() {
  const P = propCanvas(1, 1, 41);
  for (const [size, h, u, v] of [[0.73, 0, 0.14, 0.14], [0.57, 7, 0.21, 0.24], [0.39, 13, 0.29, 0.28], [0.24, 20, 0.39, 0.32]]) {
    block(P, u, v, size, size * 0.82, h, h + 7, stone);
  }
  const a = p(P, 0.47, 0.39, 27);
  polygon(P, [a, offset(a, 10, 3), offset(a, 8, 11), offset(a, 3, 6), offset(a, 0, 7)], shade('fire3', 'crimson2', 'crimson4'));
  return finishProp(P);
}

function shards(colors = ['water1', 'water2', 'water3', 'steel4'], height = 1) {
  const P = propCanvas(1, 1, 56, 3);
  for (const [u, v, w, h, lean] of [[0.29, 0.33, 17, 31, -0.26], [0.65, 0.34, 17, 34, 0.37],
    [0.49, 0.54, 23, 51, 0.15], [0.44, 0.7, 12, 19, -0.28]]) {
    facet(P, p(P, u, v), w, h * height, lean, colors);
  }
  return P;
}

function scarp() {
  const P = propCanvas(1, 1, 56, 5);
  const foot = p(P, 0.53, 0.5);
  const at = (x, y) => offset(foot, x, y);
  polygon(P, [at(-31, 2), at(-22, -13), at(-12, -20), at(-9, -41), at(6, -45), at(14, -38), at(24, -15),
    at(29, 1), at(9, 7), at(-12, 10)], shade('steel2', 'steel4', 'stone5'));
  polygon(P, [at(-22, -13), at(-12, -20), at(-9, -41), at(6, -45), at(14, -38), at(-9, -17)], 'steel3', 'steel4');
  polygon(P, [at(-26, -4), at(0, -11), at(23, -18), at(25, -12), at(-24, 0)], 'water3', 'steel4');
  line(P, at(-24, -4), at(21, -16), 'water1');
  line(P, at(-10, 5), at(15, -1), 'stone3');
  return finishProp(P, tall);
}

function ridgeMarker() {
  const P = propCanvas(1, 1, 51);
  block(P, 0.18, 0.26, 0.64, 0.48, 0, 5, slate);
  const at = (x, y) => offset(p(P, 0.52, 0.48), x, y);
  polygon(P, [at(-7, -7), at(-6, -34), at(0, -46), at(8, -35), at(7, -6)], shade('stone1', 'steel3', 'steel4'));
  polygon(P, [at(-4, -25), at(1, -31), at(5, -26), at(0, -20)], shade('steel1', 'water1', 'water2'), 'water3');
  line(P, at(-4, -16), at(5, -18), 'stone1');
  return finishProp(P);
}

/** A segmented masonry arch, with an actual transparent opening. */
function arch(colors, spring, rise, accent) {
  const P = propCanvas(2, 1, spring + rise + 12);
  for (const u of [0.12, 1.47]) {
    block(P, u - 0.05, 0.12, 0.5, 0.76, 0, 7, colors);
    block(P, u, 0.24, 0.38, 0.52, 7, spring, colors);
    block(P, u - 0.03, 0.19, 0.44, 0.64, spring - 5, spring, colors);
  }
  const ring = (angle, along, up, v) => p(P, 1 + along * Math.cos(angle), v, spring + up * Math.sin(angle));
  const outer = (angle, v) => ring(angle, 0.90, rise, v);
  const inner = (angle, v) => ring(angle, 0.50, rise - 9, v);
  for (let i = 8; i >= 0; i -= 1) {
    const a = i * Math.PI / 9;
    const b = (i + 1) * Math.PI / 9;
    polygon(P, [outer(a, 0.24), outer(b, 0.24), outer(b, 0.77), outer(a, 0.77)], colors[2], colors[3]);
    polygon(P, [inner(a, 0.24), inner(b, 0.24), inner(b, 0.77), inner(a, 0.77)], colors[3], colors[3]);
    polygon(P, [outer(a, 0.77), outer(b, 0.77), inner(b, 0.77), inner(a, 0.77)],
      i === 4 ? shade(accent, colors[0], colors[2]) : shade(colors[0], colors[1], colors[2]), colors[3]);
  }
  return finishProp(P, tall);
}

function spire() {
  const P = propCanvas(1, 1, 67, 3);
  facet(P, p(P, 0.36, 0.48), 40, 59, -0.25, gilt);
  facet(P, p(P, 0.64, 0.61), 30, 33, 0.29, ['gold1', 'sand3', 'sand4', 'wood3']);
  const a = p(P, 0.36, 0.48, 40);
  line(P, offset(a, -12, 5), offset(a, 4, 1), 'gold1', 2);
  return finishProp(P, tall);
}

function terrace() {
  const P = propCanvas(1, 1, 31);
  wall(P, 0.06, 0.08, 0.9, 0.82, 12, gilt, 6);
  block(P, 0.07, 0.11, 0.84, 0.7, 12, 18, gilt);
  block(P, 0.12, 0.19, 0.57, 0.48, 18, 23, gilt);
  polygon(P, top(P, 0.27, 0.26, 0.31, 0.29, 24), 'gold2', 'sand4');
  return finishProp(P);
}

function quay(vertical = false) {
  const P = propCanvas(vertical ? 1 : 2, vertical ? 2 : 1, 25);
  const w = vertical ? 0.54 : 2;
  const d = vertical ? 2 : 0.54;
  wall(P, 0, 0, w, d, 14, ['steel2', 'steel3', 'teal3', 'teal4'], 5);
  block(P, 0, 0, w + 0.11, d + 0.07, 14, 18, slate);
  for (const t of [0.25, 1.15]) {
    const [u, v] = vertical ? [0.15, t] : [t, 0.14];
    block(P, u, v, 0.21, 0.22, 18, 24, wet);
  }
  return finishProp(P);
}

function sluice() {
  const P = propCanvas(2, 1, 67);
  for (const u of [0.06, 1.56]) {
    wall(P, u, 0.2, 0.36, 0.64, 41, slate, 8);
    block(P, u - 0.04, 0.15, 0.44, 0.73, 41, 46, wet);
  }
  block(P, 0.33, 0.53, 1.3, 0.15, 34, 40, iron);
  block(P, 0.34, 0.57, 1.26, 0.11, 7, 12, iron);
  for (let u = 0.42; u < 1.58; u += 0.13) {
    const a = p(P, u, 0.67, 9);
    const b = p(P, u, 0.67, 35);
    line(P, a, b, 'outline', 4);
    line(P, a, b, 'steel3', 2);
  }
  const wheel = p(P, 1, 0.76, 49);
  block(P, 0.68, 0.6, 0.61, 0.26, 40, 44, slate);
  ellipse(P, wheel, 11, 10, shade('gold1', 'gold2', 'gold3'), 'wood4');
  ellipse(P, wheel, 7, 6, 'teal4');
  line(P, offset(wheel, -7, 0), offset(wheel, 7, 0), 'gold3', 2);
  line(P, offset(wheel, 0, -6), offset(wheel, 0, 6), 'gold2', 2);
  ellipse(P, wheel, 2.5, 2.5, 'sand1', 'gold3');
  return finishProp(P, tall);
}

function cisternColumn() {
  const P = propCanvas(1, 1, 53);
  block(P, 0.12, 0.13, 0.74, 0.73, 0, 6, wet);
  wall(P, 0.3, 0.31, 0.39, 0.37, 41, ['steel2', 'steel3', 'teal3', 'teal4'], 8);
  block(P, 0.19, 0.2, 0.62, 0.57, 38, 45, slate);
  const centre = p(P, 0.49, 0.52, 45);
  ellipse(P, centre, 7, 3.8, 'teal4');
  ellipse(P, centre, 5, 2.5, 'teal1');
  return finishProp(P, tall);
}

function grate() {
  const P = propCanvas(1, 1, 3);
  polygon(P, top(P, 0.09, 0.09, 0.82, 0.81, 1), 'steel4', 'outline');
  polygon(P, top(P, 0.18, 0.18, 0.64, 0.63, 1), 'teal4', 'steel3');
  for (let u = 0.25; u <= 0.77; u += 0.115) {
    line(P, p(P, u, 0.18, 1), p(P, u, 0.82, 1), 'steel3', 2);
  }
  for (const v of [0.34, 0.68]) line(P, p(P, 0.17, v, 1), p(P, 0.81, v, 1), 'steel2');
  return finishProp(P, floor);
}

function foundryWall(vertical = false) {
  const P = propCanvas(vertical ? 1 : 2, vertical ? 2 : 1, 33);
  const w = vertical ? 0.57 : 2;
  const d = vertical ? 2 : 0.57;
  const joint = (t, h) => p(P, vertical ? w : t, vertical ? t : d, h);
  wall(P, 0, 0, w, d, 27, ['stone3', 'stone4', 'stone5', 'crimson4'], 8);
  block(P, 0, 0, w + 0.02, d + 0.02, 27, 30, iron);
  for (const t of [0.16, 0.98, 1.82]) {
    line(P, joint(t, 1), joint(t, 28), 'outline', 5);
    line(P, joint(t, 3), joint(t, 28), 'steel4', 2);
    for (const h of [5, 14, 23]) ellipse(P, joint(t, h), 1.6, 1.3, 'sand3');
  }
  return finishProp(P, tall);
}

function oven() {
  const P = propCanvas(1, 1, 72, 2);
  const stonework = ['stone2', 'stone4', 'stone5', 'crimson4'];
  block(P, 0.04, 0.04, 0.9, 0.88, 0, 5, iron);
  wall(P, 0.14, 0.17, 0.73, 0.65, 38, stonework, 7);
  block(P, 0.12, 0.14, 0.74, 0.69, 38, 42, iron);
  block(P, 0.23, 0.23, 0.31, 0.31, 42, 63, stonework);
  block(P, 0.19, 0.2, 0.39, 0.38, 63, 67, iron);
  polygon(P, top(P, 0.28, 0.28, 0.23, 0.23, 67), 'crimson4', 'steel4');
  const face = (u, h) => p(P, u, 0.83, h);
  polygon(P, [face(0.24, 8), face(0.73, 8), face(0.73, 24), face(0.62, 32), face(0.36, 32), face(0.24, 24)],
    'crimson4');
  polygon(P, [face(0.30, 10), face(0.68, 10), face(0.68, 22), face(0.59, 27), face(0.39, 27), face(0.3, 22)],
    shade('fire2', 'fire4', 'crimson3'), 'stone5');
  for (let u = 0.39; u < 0.67; u += 0.1) line(P, face(u, 8), face(u, 26), 'stone5', 2);
  line(P, face(0.19, 6), face(0.77, 6), 'steel3', 2);
  return finishProp(P, { ...tall, light: { radius: 5, color: 'fire3' } });
}

function conduit() {
  const P = propCanvas(2, 1, 8);
  polygon(P, top(P, 0.02, 0.31, 1.96, 0.39, 0), 'steel4', 'outline');
  polygon(P, top(P, 0.02, 0.39, 1.96, 0.22, 1), 'crimson4', 'stone5');
  line(P, p(P, 0.03, 0.5, 1), p(P, 1.96, 0.5, 1), 'fire4', 2);
  for (const u of [0.17, 0.55, 1.02, 1.45, 1.85]) {
    polygon(P, top(P, u, 0.26, 0.11, 0.5, 1), shade('steel2', 'steel3', 'steel4'), 'stone5');
  }
  return finishProp(P, floor);
}

function anvil() {
  const P = propCanvas(1, 1, 31);
  block(P, 0.24, 0.28, 0.53, 0.45, 0, 12, ['wood1', 'wood2', 'wood3', 'wood4']);
  block(P, 0.33, 0.39, 0.31, 0.23, 12, 17, iron);
  const at = (x, y) => offset(p(P, 0.47, 0.48, 17), x, y);
  polygon(P, [at(-24, -9), at(-14, -11), at(-5, -10), at(5, -10), at(5, -13), at(21, -13),
    at(22, -6), at(12, -3), at(4, 0), at(0, 6), at(-6, 5), at(-9, 0), at(-18, -2)], shade('steel2', 'steel4', 'stone5'));
  polygon(P, [at(-24, -9), at(-10, -11), at(3, -10), at(5, -13), at(21, -13), at(14, -9), at(-5, -6)], 'steel3', 'steel4');
  return finishProp(P);
}

function parapet(vertical = false) {
  const P = propCanvas(vertical ? 1 : 2, vertical ? 2 : 1, 36);
  const w = vertical ? 0.49 : 2;
  const d = vertical ? 2 : 0.49;
  wall(P, 0, 0, w, d, 18, slate, 6);
  block(P, 0, 0, w + 0.03, d + 0.03, 18, 22, ['snow1', 'steel2', 'steel3', 'steel4']);
  for (const t of [0.04, 0.55, 1.06, 1.57]) {
    const [u, v, wu, dv] = vertical ? [0.02, t, 0.46, 0.33] : [t, 0.02, 0.33, 0.46];
    block(P, u, v, wu, dv, 22, 32, slate);
  }
  return finishProp(P);
}

function skyTower() {
  const P = propCanvas(1, 1, 73, 3);
  block(P, 0.03, 0.03, 0.91, 0.91, 0, 7, slate);
  wall(P, 0.11, 0.1, 0.77, 0.79, 53, slate, 7);
  block(P, 0.03, 0.02, 0.93, 0.93, 49, 57, ['snow1', 'steel2', 'steel3', 'steel4']);
  for (const [u, v] of [[0.10, 0.10], [0.66, 0.10], [0.10, 0.66], [0.66, 0.66]]) {
    block(P, u, v, 0.24, 0.24, 57, 68, slate);
  }
  const patch = (u, h) => p(P, u, 0.91, h);
  polygon(P, [patch(0.28, 43), patch(0.66, 43), patch(0.66, 18), patch(0.48, 13), patch(0.28, 18)],
    shade('water1', 'water3', 'teal4'));
  polygon(P, [patch(0.47, 38), patch(0.55, 30), patch(0.47, 25), patch(0.37, 31)], 'gold1', 'water3');
  return finishProp(P, tall);
}

function skyChain() {
  const P = propCanvas(2, 1, 35);
  for (const u of [0.08, 1.64]) block(P, u, 0.24, 0.29, 0.46, 0, 27, slate);
  for (let i = 0; i < 10; i += 1) {
    const t = i / 9;
    const centre = p(P, 0.29 + 1.43 * t, 0.63, 24 - 36 * t * (1 - t));
    const rx = i % 2 === 0 ? 4 : 3.2;
    ellipse(P, centre, rx, 3.4, shade('steel2', 'steel3', 'steel4'), 'outline');
    const [x, y] = centre;
    if (i % 2 === 0) P.c.erase(P.m().ellipse(x, y, 1.6, 1.2));
  }
  for (const u of [0.066, 1.63]) block(P, u, 0.19, 0.33, 0.56, 27, 31, gilt);
  return finishProp(P);
}

function skyBanner() {
  const P = propCanvas(1, 1, 62, 3);
  const at = (x, y) => offset(p(P, 0.50, 0.49), x, y);
  block(P, 0.31, 0.31, 0.38, 0.35, 0, 6, slate);
  line(P, at(0, -5), at(0, -58), 'steel4', 4);
  line(P, at(0, -6), at(0, -57), 'steel2');
  ellipse(P, at(0, -58), 3, 3, 'gold2', 'gold3');
  polygon(P, [at(2, -54), at(18, -50), at(32, -48), at(26, -41), at(29, -36), at(16, -37), at(2, -42)],
    shade('water1', 'water3', 'teal4'));
  polygon(P, [at(10, -49), at(16, -46), at(12, -42), at(8, -44)], 'gold1', 'water3');
  return finishProp(P);
}

function floodColumn() {
  const P = propCanvas(1, 1, 51);
  ellipse(P, p(P, 0.52, 0.49), 23, 8, 'teal4');
  block(P, 0.19, 0.23, 0.63, 0.58, 0, 7, wet);
  wall(P, 0.32, 0.36, 0.39, 0.37, 36, ['steel3', 'teal3', 'teal4', 'shadow'], 6);
  block(P, 0.24, 0.24, 0.55, 0.59, 33, 43, slate);
  for (const u of [0.37, 0.53, 0.66]) {
    const a = p(P, u, 0.84, 33);
    line(P, a, offset(a, 0, 13 + Math.round(u * 9)), 'water2');
  }
  ellipse(P, p(P, 0.49, 0.54, 43), 6, 3.2, 'water1', 'teal4');
  return finishProp(P, tall);
}

function emberVent() {
  const P = propCanvas(1, 1, 57);
  const foot = p(P, 0.44, 0.5);
  facet(P, foot, 40, 33, 0.03, ['crimson2', 'crimson4', 'stone5', 'shadow']);
  for (const [u, v, height] of [[0.42, 0.57, 32], [0.58, 0.52, 39], [0.61, 0.72, 25]]) {
    const at = (x, y) => offset(p(P, u, v), x, y);
    polygon(P, [at(-7, -9), at(-3, -17), at(1, -height), at(5, -18), at(8, -9)],
      shade('fire2', 'fire3', 'fire4'), 'crimson3');
    line(P, at(0, -13), at(1, -height + 5), 'fire1', 2);
  }
  return finishProp(P, { ...tall, light: { radius: 4, color: 'fire3' } });
}

// Preserve the small silhouettes used by Schedule independently of the playable scenes.
const cardProps = {
  'slatewater-ford': { 'ford-reeds': reeds, 'ford-willow': willow, 'ford-stones': steppingStones, 'ford-post': fordPost },
  'cinderstep-pass': { 'cinder-crag': crag, 'cinder-vent': vent, 'cinder-cairn': cairn },
  'stormglass-ridge': { 'ridge-shards': () => finishProp(shards(), tall), 'ridge-scarp': scarp, 'ridge-marker': ridgeMarker },
  'sunbreak-summit': { 'summit-arch': () => arch(gilt, 33, 27, 'gold1'), 'summit-spire': spire, 'summit-terrace': terrace },
};

export function pveCardScenery(map, key) {
  return cardProps[map]?.[key]?.().canvas;
}

const props = {
  'siltgate-cistern': { 'cistern-quay': quay, 'cistern-quay-y': () => quay(true), 'cistern-sluice': sluice,
    'cistern-column': cisternColumn, 'cistern-grate': grate },
  'ashvault-foundry': { 'foundry-wall': foundryWall, 'foundry-wall-y': () => foundryWall(true), 'foundry-oven': oven,
    'foundry-conduit': conduit, 'foundry-anvil': anvil },
  'skychain-bastion': { 'sky-parapet': parapet, 'sky-parapet-y': () => parapet(true), 'sky-tower': skyTower,
    'sky-chain': skyChain, 'sky-banner': skyBanner },
  deep: { 'deep-flood-column': floodColumn, 'deep-ember-vent': emberVent,
    'deep-echo-crystal': () => finishProp(shards(['steel1', 'violet1', 'violet2', 'shadow'], 0.93), tall),
    'deep-vault-arch': () => arch(['violet1', 'violet2', 'shadow', 'outline'], 28, 34, 'gold2') },
};

export function renderPveMapProps(id) {
  return Object.entries(props[id] ?? {}).map(([name, render]) => ({ name, ...render() }));
}
