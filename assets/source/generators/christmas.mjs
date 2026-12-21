// Still holiday props. The canvas anchor matches the tile north vertex and the fence art.
import { PixelCanvas } from '../tools/canvas.mjs';
import { finishProp, propCanvas } from './props.mjs';
import { TOP_BEAM } from './meadow-furnishings.mjs';

const shade = PixelCanvas.shade;
const foliage = shade('grass2', 'leaf1', 'leaf3', { depth: 3 });
const cedar = shade('grass3', 'leaf2', 'leaf3', { depth: 2 });

function lamp(c, x, y, red) {
  c.paint(c.mask().rect(x, y - 1, 2, 1), 'wood3');
  c.paint(c.mask().ellipse(x + 0.5, y + 1, 1.9, 1.9), red ? 'crimson3' : 'gold3');
  c.set(x, y, red ? 'crimson1' : 'gold1');
  c.set(x, y + 1, red ? 'crimson2' : 'gold2');
}

function tree() {
  const p = propCanvas(1, 1, 64);
  const { c, m, g } = p;
  const [x, y] = g(0.5, 0.5);
  const shape = points => m().polygon(points.map(([dx, dy]) => [x + dx, y + dy]));

  c.paint(m().ellipse(x + 1, y + 2, 11, 4), 'grass4');
  c.stamp(m().rect(x - 3, y - 15, 6, 15), shade('wood1', 'wood2', 'wood4'));
  c.stamp(shape([[0, -45], [-6, -31], [-12, -20], [-22, -10], [-15, -12], [-17, -6], [-6, -9], [-8, -4], [3, -6], [11, -4], [10, -9], [21, -7], [16, -14], [10, -22]]), cedar);
  c.stamp(shape([[0, -54], [-5, -42], [-10, -32], [-17, -21], [-10, -22], [-13, -16], [-3, -20], [2, -16], [6, -19], [16, -17], [11, -25], [6, -33]]), foliage);
  c.stamp(shape([[0, -60], [-4, -49], [-7, -42], [-12, -34], [-5, -35], [-7, -30], [1, -33], [5, -30], [11, -31], [6, -41], [4, -50]]), foliage);

  // Painted needle clusters and broken garlands follow the taper of the boughs.
  for (const [tx, ty, length] of [[-5, -40, 5], [-9, -28, 6], [-13, -17, 8], [3, -37, 3], [6, -23, 5], [9, -12, 5]]) {
    c.paint(m().line(x + tx, y + ty, x + tx + length, y + ty - 2), tx < 0 ? 'grass2' : 'leaf3');
  }
  for (const [tx, ty, length] of [[-5, -39, 11], [-11, -26, 21], [-15, -14, 29]]) {
    c.paint(m().curve([[x + tx, y + ty], [x + tx + length * 0.45, y + ty + 3], [x + tx + length, y + ty + 1]]), 'gold3');
  }
  for (const [i, [dx, dy]] of [[-5, -39], [1, -36], [6, -38], [-11, -26], [-5, -24], [2, -23], [10, -25], [-15, -14], [-8, -12], [-1, -11], [7, -12], [14, -13]].entries()) {
    lamp(c, x + dx, y + dy + 1, i % 3 === 0);
  }
  c.stamp(shape([[0, -69], [2, -65], [6, -64], [2, -61], [2, -57], [0, -59], [-3, -57], [-2, -62], [-6, -64], [-2, -65]]), 'gold2');
  c.paint(m().line(x - 3, y - 64, x + 3, y - 64).line(x, y - 67, x, y - 61), 'gold1');
  return finishProp(p, { sortY: 32, occludes: true, walkable: true });
}

function snowBank(direction) {
  const p = propCanvas(1, 1, 8);
  const { c, m, g } = p;
  // Match the two fence directions while leaving most of the grass tile visible.
  const point = (u, v, h = 0) => {
    const [x, y] = direction === 'se' ? g(u, v) : g(v, u);
    return [x, y - h];
  };
  const mound = m().polygon([point(0.08, 0.55), point(0.28, 0.34, 4), point(0.48, 0.36, 5), point(0.62, 0.32, 3), point(0.91, 0.52), point(0.80, 0.72), point(0.41, 0.74), point(0.18, 0.68)]);
  c.stamp(mound, shade('snow1', 'snow1', 'snow2', { depth: 2 }), 'snow3');
  c.set(...point(0.05, 0.71), 'snow2');
  c.set(...point(0.86, 0.80), 'snow1');
  return finishProp(p, { layer: 'floor', walkable: true });
}

function snowPatch(wide) {
  const p = propCanvas(1, 1, 3);
  const { c, m, g } = p;
  const [x, y] = g(0.5, 0.5);
  const half = wide ? 21 : 12;
  const edge = m().polygon([[-half, 0], [-half + 6, -3], [-5, -2], [2, -5], [half - 5, -3], [half, 0], [half - 5, 3], [1, 2], [-4, 4], [-half + 4, 3]].map(([dx, dy]) => [x + dx, y + dy]));
  c.paint(edge, shade('snow1', 'snow2', 'snow3'));
  c.paint(m().rect(x - half - 2, y - 2, 2, 1).rect(x + half - 1, y + 2, 2, 1).rect(x - 3, y + 5, 2, 1), 'snow2');
  return finishProp(p, { layer: 'floor', walkable: true });
}

function lights(direction) {
  const p = propCanvas(1, 1, 28);
  const { c, m, g } = p;
  // The Meadow palisade's top beam runs TOP_BEAM (20) pixels above the half-cell line through its ground points; the strand
  // hangs from it (until 2.0.4 it hung from the old palisade's rail, 26 pixels up).
  const strand = [0.10, 0.25, 0.40, 0.55, 0.70, 0.85].map((u, i) => {
    const [x, y] = direction === 'se' ? g(u, 0.5) : g(0.5, u);
    return [x, y - TOP_BEAM + [0, 2, 3, 3, 2, 0][i]];
  });
  c.paint(m().curve(strand), 'leaf3');
  strand.forEach(([x, y], i) => lamp(c, Math.round(x), Math.round(y) + 1, i % 2 === 0));
  return finishProp(p, { walkable: true });
}

function wreath(direction) {
  const p = propCanvas(1, 1, 30);
  const { c, m, g } = p;
  const [x, base] = direction === 'se' ? g(0.50, 0.57) : g(0.57, 0.50);
  const y = base - 18;
  c.paint(m().line(x, y - 9, x, y - 5), 'wood4');
  const ring = m().ellipse(x, y, 7, 8).subtract(m().ellipse(x, y, 3, 4));
  c.stamp(ring, cedar, 'leaf3');
  for (const [dx, dy] of [[-5, -4], [-2, -7], [3, -5], [-6, 1], [5, 2], [-4, 5], [3, 5]]) {
    c.paint(m().rect(x + dx, y + dy, 2, 1), dy % 2 ? 'grass2' : 'grass3');
  }
  c.paint(m().polygon([[x - 5, y + 4], [x + 1, y + 7], [x - 5, y + 8]]).polygon([[x + 5, y + 4], [x - 1, y + 7], [x + 5, y + 8]]), 'crimson2');
  c.paint(m().line(x - 1, y + 7, x - 3, y + 11, 2).line(x + 1, y + 7, x + 3, y + 10, 2), 'crimson2');
  c.paint(m().rect(x - 1, y + 6, 2, 2), 'crimson1');
  return finishProp(p, { walkable: true });
}

export function renderChristmasProps() {
  return [
    { name: 'christmas-tree', ...tree() },
    { name: 'christmas-snow-patch-small', ...snowPatch(false) },
    { name: 'christmas-snow-patch-wide', ...snowPatch(true) },
    ...['ne', 'se'].flatMap(direction => [
      { name: `christmas-snow-bank-${direction}`, ...snowBank(direction) },
      { name: `christmas-lights-${direction}`, ...lights(direction) },
      { name: `christmas-wreath-${direction}`, ...wreath(direction) },
    ]),
  ];
}
