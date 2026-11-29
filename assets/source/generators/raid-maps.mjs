// Two original environments using the shared isometric projection, asset and depth contracts.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom, hashSeed } from '../tools/random.mjs';
import { diamondRow, tileVariants } from './tiles.mjs';
import { MapBuilder } from './maps.mjs';
import { propCanvas, finishProp } from './props.mjs';
import { paintSignalLantern } from './raid-art.mjs';

const REDOUBT = 'ironwake-redoubt';
const AERIE = 'cinder-aerie';
export const RAID_MAP_IDS = [REDOUBT, AERIE];

const descriptions = {
  [REDOUBT]: {
    size: [34, 26],
    // Entry jetty, inner causeway, sea wall, lower yard and rounded keeper's battery.
    platforms: [[1, 17, 13, 22], [10, 8, 15, 21], [11, 7, 27, 13], [22, 13, 27, 20],
      [22, 15, 32, 23], [27, 6, 32, 19], [28, 4, 33, 15], [26, 8, 34, 14]],
    route: [
      [3, 19], [8, 19], [12, 19], [12, 10], [20, 10], [24, 10], [24, 18], [29, 18], [29, 11], [29, 6],
    ],
    safePoint: [22, 10],
    stages: [
      ['gate-watch', 'Gate watch', 16, 1, [9, 18], 'sluice-gate', [7, 17]],
      ['winch-room', 'Winch room', 40, 3, [13, 9], 'chain-winch', [13, 11]],
      ['floodwall', 'Floodwall', 64, 4, [21, 9], 'floodwall-tower', [19, 7]],
      ['command-yard', 'Command yard', 104, 6, [25, 17], 'command-canopy', [25, 19]],
      ['ironwake-keeper', 'Ironwake Keeper', 144, 8, [30, 10], 'keeper-anchor', [31, 8]],
    ],
    props: [
      ['iron-bollard', 3, 17], ['iron-bollard', 5, 21], ['iron-bollard', 10, 20], ['iron-bollard', 14, 16],
      ['iron-bollard', 14, 14], ['iron-bollard', 25, 14], ['iron-bollard', 23, 21], ['iron-bollard', 29, 21],
      ['iron-bollard', 32, 11], ['iron-bollard', 29, 5], ['tide-breaker', 1, 16], ['tide-breaker', 14, 11],
      ['tide-breaker', 16, 11], ['tide-breaker', 18, 11], ['tide-breaker', 20, 11], ['tide-breaker', 22, 11],
      ['tide-breaker', 24, 7], ['tide-breaker', 16, 7], ['tide-breaker', 26, 6], ['tide-breaker', 30, 13],
      ['tide-breaker', 24, 22], ['tide-breaker', 27, 22], ['tide-breaker', 19, 12], ['raider-cache', 26, 21],
      ['raider-cache', 30, 16], ['raider-cache', 5, 18], ['raider-cache', 10, 17], ['blue-beacon', 31, 12],
      ['blue-beacon', 27, 9], ['blue-beacon', 9, 20], ['blue-beacon', 21, 7],
    ],
  },
  [AERIE]: {
    size: [31, 35],
    // A winding shelf around a caldera. The signal chamber and ledge rise over separate rock masses.
    platforms: [[2, 27, 9, 33], [5, 17, 10, 31], [6, 17, 13, 21], [9, 10, 14, 15], [9, 17, 14, 20],
      [11, 8, 24, 14], [15, 6, 22, 15], [22, 10, 26, 20], [23, 17, 29, 23]],
    outcrops: [[6, 29.5, 4.5, 4], [18.6, 9.1, 5, 4.5], [24.8, 21.2, 5.2, 4.6]],
    bridges: [[11, 15, 13, 17]],
    route: [
      [4, 30], [7, 30], [7, 26], [7, 19], [11, 19], [11, 16], [11, 11], [18, 11],
      [23, 11], [23, 19], [26, 19], [26, 22], [24, 22],
    ],
    safePoint: [5, 30],
    stages: [
      ['hatch-stair', 'Hatch stair', 16, 2, [8, 26], 'hatch-stair', [5, 24]],
      ['ash-bridge', 'Ash bridge', 32, 5, [12, 15], 'ash-bridge', [11, 15]],
      ['signal-door', 'Signal door', 48, 7, [19, 10], 'signal-door', [17, 8]],
      ['veyr-the-ashwing', 'Veyr, the Ashwing', 64, 10, [27, 18], 'ashwing-perch', [27, 20]],
    ],
    props: [
      ['obsidian-buttress', 2, 28], ['obsidian-buttress', 4, 32], ['obsidian-buttress', 5, 21],
      ['obsidian-buttress', 9, 24], ['obsidian-buttress', 9, 12], ['obsidian-buttress', 13, 13],
      ['obsidian-buttress', 14, 8], ['obsidian-buttress', 21, 7], ['obsidian-buttress', 24, 13],
      ['obsidian-buttress', 22, 14], ['obsidian-buttress', 25, 16], ['obsidian-buttress', 27, 23],
      ['obsidian-buttress', 22, 23], ['obsidian-buttress', 12, 20], ['obsidian-buttress', 21, 21],
      ['obsidian-buttress', 23, 24], ['obsidian-buttress', 8, 20], ['signal-lamp', 8, 28], ['signal-lamp', 9, 17],
      ['signal-lamp', 16, 10], ['signal-lamp', 19, 8], ['signal-lamp', 24, 17], ['service-rope', 16, 8],
      ['basalt-fracture', 13, 18], ['basalt-fracture', 5, 22], ['basalt-fracture', 21, 13],
      ['basalt-fracture', 25, 22], ['basalt-fracture', 24, 21], ['basalt-fracture', 2, 30],
      ['basalt-fracture', 9, 29], ['basalt-fracture', 16, 5], ['basalt-fracture', 26, 24],
    ],
  },
};

const point = ([x, y]) => ({ x, y });

export function buildRaidMap(id, propMeta) {
  const { size: [w, h], platforms, outcrops = [], bridges = [], route, safePoint, stages, props } = descriptions[id];
  const b = new MapBuilder(id, w, h, id, id, propMeta);
  const inRectangle = (x, y, [left, top, right, bottom]) => x >= left && x <= right && y >= top && y <= bottom;
  const land = (x, y) => platforms.some(bounds => inRectangle(x, y, bounds))
    || outcrops.some(([cx, cy, rx, ry]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1);
  const crossable = (x, y) => land(x, y) || bridges.some(bounds => inRectangle(x, y, bounds));
  b.paintVertices(land);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (!crossable(x + 0.5, y + 0.5)) b.block(x, y);
    }
  }
  const placedStages = stages.map(([stageId, label, minute, index, enemy, landmark, anchor]) => {
    b.place(landmark, ...anchor);
    const { x: enemyX, y: enemyY } = point(enemy);
    return { id: stageId, label, minute, ...point(route[index]), enemyX, enemyY, landmark };
  });
  for (const [frame, x, y] of props) b.place(frame, x, y);

  const path = route.map(point);
  const nodes = path.map((p, i) => ({ id: `route-${i}`, ...p }));
  return b.build({
    spawn: path[0],
    paths: { nodes, edges: nodes.slice(1).map((n, i) => [nodes[i].id, n.id]) },
    raid: { route: path, stages: placedStages, safePoint: point(safePoint), end: path.at(-1) },
  });
}

function raidTile(id, mask, variant) {
  const tidal = id === REDOUBT;
  const c = new PixelCanvas(64, 32);
  const r = createRandom(hashSeed(`${id}/terrain/${mask}/${variant}`));
  const ground = tidal ? ['steel3', 'steel4', 'stone4', 'steel2'] : ['stone4', 'stone5', 'shadow', 'stone3'];
  const floor = tidal ? ['teal4', 'teal3', 'water3', 'teal2'] : ['outline', 'shadow', 'crimson4'];
  const corner = bit => (mask & bit ? 1 : 0);
  const weightAt = (u, v) => corner(1) * (1 - u) * (1 - v) + corner(2) * u * (1 - v) + corner(4) * u * v + corner(8) * (1 - u) * v;
  const weatheredRock = tidal ? [] : Array.from({ length: 8 }, () => [r.int(0, 64), r.int(4, 28), r.int(4, 16), r.int(3, 8)]);
  const fine = [], deep = [];
  for (let y = 0; y < 32; y += 1) {
    const [left, right] = diamondRow(y);
    for (let x = left; x <= right; x += 1) {
      const u = ((x + 0.5 - 32) / 32 + (y + 0.5) / 16) / 2;
      const v = ((y + 0.5) / 16 - (x + 0.5 - 32) / 32) / 2;
      const weight = weightAt(u, v);
      const land = weight > 0.5;
      let color;
      if (land && tidal) {
        const ux = u * 3, vy = v * 2 + Math.floor(ux) * 0.5;
        const seam = ux % 1, joint = vy % 1;
        color = seam < 0.07 || joint < 0.06 ? ground[2] : seam < 0.12 || joint < 0.12 ? ground[3]
          : (Math.floor(ux) + Math.floor(vy) + variant) % 4 === 1 ? ground[1] : ground[0];
        if (weight < 0.56) color = ground[3];
      } else if (land) {
        color = variant % 2 ? ground[0] : ground[1];
        for (const [cx, cy, rx, ry] of weatheredRock) {
          const dx = (x - cx) / rx, dy = (y - cy) / ry;
          const distance = Math.abs(dx + dy * .28) + Math.abs(dy);
          if (distance < 1) color = dx < -.1 && distance > .76 ? ground[3] : dy > .28 ? ground[2] : ground[0];
        }
        if (weight < .55) color = ground[3];
      } else {
        const close = weight > 0.22;
        color = close ? floor[1] : floor[0];
        if (tidal && weight > 0.44) color = floor[3];
        if (!tidal && close) {
          const behindRim = weightAt(Math.max(0, u - .21), Math.max(0, v - .21)) > .53;
          if (behindRim) color = Math.floor(x / 4) % 3 === 0 ? ground[2] : ground[1];
          if (!behindRim && (x + y * 2) % 14 < 2) color = floor[2];
        }
      }
      c.set(x, y, color);
      if (y > 5 && y < 27 && x > left + 5 && x < right - 8) (land ? fine : deep).push([x, y]);
    }
  }
  for (let i = 0; i < 12 && fine.length; i += 1) {
    const [x, y] = r.pick(fine);
    c.set(x, y, i % 3 ? ground[1] : ground[3]);
  }
  for (let i = 0; i < (tidal ? 5 : 4) && deep.length; i += 1) {
    const [x, y] = r.pick(deep);
    const color = tidal ? floor[i % 3 ? 1 : 2] : i % 3 ? floor[2] : 'fire4';
    for (let dx = 0; dx < (tidal ? 4 + i : 2 + i); dx += 1) {
      const col = x + dx, row = y + (i % 2 ? Math.floor(dx / 3) : 0);
      const [left, right] = diamondRow(row);
      if (col >= left && col <= right) c.set(col, row, color);
    }
  }
  return c;
}

export function renderRaidTiles(id) {
  return Array.from({ length: 16 }, (_, mask) => Array.from({ length: tileVariants(mask) }, (_, variant) => ({
    name: `${id}/${mask}/${variant}`, canvas: raidTile(id, mask, variant), anchorX: 32, anchorY: 0,
  }))).flat();
}

const raised = ([x, y], h) => [x, y - h];

// Polygon faces share identical front/base edges, so fittings can use the same iso coordinates as terrain.
function block(p, u, v, w, d, h, colors, z = 0) {
  const base = [p.g(u, v), p.g(u + w, v), p.g(u + w, v + d), p.g(u, v + d)].map(a => raised(a, z));
  const top = base.map(a => raised(a, h));
  const { c, m } = p;
  c.paint(m().polygon([base[3], base[2], top[2], top[3]]), colors[1]);
  c.paint(m().polygon([base[2], base[1], top[1], top[2]]), colors[2]);
  c.paint(m().polygon(top), colors[0]);
  c.paint(m().line(...top[3], ...top[0]), colors[3] ?? colors[0]);
  c.paint(m().line(...top[0], ...top[1]), colors[3] ?? colors[0]);
  return top;
}

const stone = ['steel3', 'steel4', 'stone4', 'steel2'];
const basalt = ['stone3', 'stone4', 'shadow', 'stone2'];
const iron = ['steel4', 'stone5', 'outline', 'steel3'];
const brass = ['wood1', 'wood2', 'wood3', 'gold2'];
const wood = ['wood2', 'wood3', 'wood4', 'wood1'];

function wall(p, w, d, h, colors) {
  block(p, 0.05, 0.05, w - 0.1, d - 0.1, h, colors);
  for (let u = 0.12; u < w - 0.2; u += 0.45) block(p, u, d - 0.25, 0.22, 0.17, 6, colors, h);
  for (let i = 0; i < h - 2; i += 7) {
    p.c.paint(p.m().line(...raised(p.g(0.06, d - 0.05), i), ...raised(p.g(w - 0.06, d - 0.05), i)), colors[2]);
    for (let u = 0.19 + i % 2 * 0.16; u < w - 0.12; u += 0.36) {
      const base = p.g(u, d - 0.05);
      p.c.paint(p.m().line(...raised(base, i), ...raised(base, Math.min(h, i + 6))), colors[2]);
    }
  }
}

function lamp(p, u, v, elevation, cool = false) {
  const [x, y] = raised(p.g(u, v), elevation);
  if (!cool) { paintSignalLantern(p.c, Math.round(x), Math.round(y)); return; }
  const slots = ['teal1', 'teal2', 'teal3'];
  p.c.stamp(p.m().rect(x - 5, y - 13, 11, 12), slots[2]);
  p.c.paint(p.m().rect(x - 3, y - 12, 7, 8), slots[1]);
  p.c.paint(p.m().rect(x - 1, y - 11, 3, 5), slots[0]);
  for (const offset of [-4, 0, 4]) p.c.paint(p.m().rect(x + offset, y - 13, 1, 13), 'gold3');
  p.c.paint(p.m().rect(x - 6, y - 14, 13, 2), 'wood2');
  p.c.paint(p.m().rect(x - 6, y - 2, 13, 2), 'wood3');
}

function rail(p, u, v, along, length, h, colors = wood) {
  const { c, m } = p;
  const locations = Array.from({ length: Math.ceil(length * 2) + 1 }, (_, i) => {
    const t = Math.min(length, i / 2);
    return p.g(u + (along === 'x' ? t : 0), v + (along === 'y' ? t : 0));
  });
  for (const g of locations) c.paint(m().line(...g, ...raised(g, h), 3), colors[2]);
  c.paint(m().line(...raised(locations[0], h - 2), ...raised(locations.at(-1), h - 2), 2), colors[1]);
  c.paint(m().line(...raised(locations[0], h), ...raised(locations.at(-1), h)), colors[0]);
}

function banner(p, u, v, h, colors, flip = false) {
  const [x, y] = p.g(u, v);
  const sign = flip ? -1 : 1;
  p.c.paint(p.m().line(x, y, x, y - h, 2), 'wood4');
  p.c.stamp(p.m().polygon([[x, y - h], [x + sign * 19, y - h + 4], [x + sign * 17, y - h + 18],
    [x + sign * 9, y - h + 14], [x, y - h + 18]]), colors[0]);
  p.c.paint(p.m().line(x + sign * 3, y - h + 4, x + sign * 15, y - h + 7), colors[1]);
  p.c.paint(p.m().line(x + sign * 4, y - h + 7, x + sign * 13, y - h + 10), colors[2]);
}

function buildProp(name, w, d, h, paint, opts = {}) {
  const p = propCanvas(w, d, h);
  paint(p);
  return { name, ...finishProp(p, opts) };
}

function redoubtProps() {
  return [
    buildProp('sluice-gate', 2, 2, 60, p => {
      const { c, m } = p;
      block(p, .12, .18, .58, 1.6, 44, stone);
      block(p, 1.28, .18, .58, 1.6, 44, stone);
      block(p, .10, .24, 1.76, .54, 14, stone, 35);
      block(p, .06, .20, 1.86, .74, 5, iron, 48);
      for (const x of [.77, .92, 1.07, 1.22]) {
        const base = p.g(x, .77);
        c.paint(m().line(...base, ...raised(base, 36), 3), 'steel4');
        c.paint(m().line(...raised(base, 3), ...raised(base, 34)), 'steel3');
      }
      c.paint(m().line(...raised(p.g(.71, .76), 11), ...raised(p.g(1.28, .76), 11), 3), 'outline');
      lamp(p, .37, 1.59, 29, true);
      lamp(p, 1.58, 1.59, 29, true);
    }, { occludes: true }),
    buildProp('chain-winch', 2, 1, 46, p => {
      const { c, m } = p;
      block(p, .06, .08, 1.9, .83, 10, stone);
      block(p, .13, .21, .26, .56, 29, iron, 10);
      block(p, 1.58, .22, .26, .56, 29, iron, 10);
      const pin = raised(p.g(.99, .55), 29);
      c.stamp(m().ellipse(...pin, 19, 12), PixelCanvas.shade('wood1', 'wood2', 'wood4'));
      c.stamp(m().ellipse(pin[0] - 10, pin[1] - 4, 8, 11), PixelCanvas.shade('steel2', 'steel4', 'stone5'));
      for (let i = 0; i < 7; i += 1) c.paint(m().line(pin[0] + i * 3 - 5, pin[1] - 9, pin[0] + i * 4 - 10, pin[1] + 8), i % 2 ? 'steel3' : 'outline');
      c.paint(m().line(pin[0] - 12, pin[1] - 3, pin[0] - 20, pin[1] - 13, 3), 'steel3');
      c.paint(m().rect(pin[0] - 22, pin[1] - 15, 6, 3), 'wood1');
    }, { occludes: true }),
    buildProp('floodwall-tower', 2, 2, 68, p => {
      wall(p, 1.9, 1.9, 49, stone);
      block(p, .16, .11, 1.55, 1.55, 6, iron, 50);
      for (const u of [.2, 1.33]) for (const v of [.2, 1.33]) block(p, u, v, .35, .35, 7, stone, 56);
      const slit = raised(p.g(1.1, 1.9), 29);
      p.c.paint(p.m().rect(slit[0] - 2, slit[1] - 6, 4, 12), 'outline');
      banner(p, 1.45, 1.78, 49, ['teal3', 'teal1', 'gold2'], true);
    }, { occludes: true }),
    buildProp('command-canopy', 2, 2, 55, p => {
      const { c, m } = p;
      for (const u of [.22, 1.77]) for (const v of [.23, 1.77]) block(p, u, v, .12, .12, 34, wood);
      block(p, .47, .60, 1.02, .55, 15, wood);
      const nw = raised(p.g(.07, .05), 32), ne = raised(p.g(1.96, .05), 32);
      const sw = raised(p.g(.07, 1.93), 32), se = raised(p.g(1.96, 1.93), 32);
      const left = raised(p.g(.07, .96), 50), right = raised(p.g(1.96, .96), 50);
      c.stamp(m().polygon([nw, ne, right, left]), PixelCanvas.shade('teal1', 'teal3', 'teal4'));
      c.stamp(m().polygon([left, right, se, sw]), PixelCanvas.shade('teal2', 'teal3', 'teal4'));
      c.paint(m().line(...sw, ...se, 2), 'gold2');
      for (let u = .28; u <= 1.85; u += .48) c.paint(m().line(...raised(p.g(u, .96), 50), ...raised(p.g(u, 1.93), 32)), 'teal2');
      banner(p, 1.82, 1.72, 29, ['teal4', 'teal2', 'gold2'], true);
    }, { occludes: true }),
    buildProp('keeper-anchor', 2, 2, 68, p => {
      const { c, m } = p;
      block(p, .05, .1, 1.9, 1.8, 10, stone);
      block(p, .22, .23, 1.53, 1.50, 6, iron, 10);
      const [x, y] = raised(p.g(1.04, 1.03), 16);
      const marks = [[-31, -22], [-22, -11], [-11, -5], [0, -4], [12, -5], [24, -13], [31, -22]];
      c.stamp(m().curve(marks.map(([dx, dy]) => [x + dx, y + dy]), 7), PixelCanvas.shade('steel3', 'steel4', 'outline'));
      c.stamp(m().rect(x - 4, y - 46, 9, 43), 'steel4');
      c.paint(m().rect(x - 3, y - 43, 2, 37), 'steel3');
      c.stamp(m().rect(x - 15, y - 34, 31, 4), 'steel3');
      c.stamp(m().ellipse(x, y - 48, 7, 7).subtract(m().ellipse(x, y - 48, 3, 3)), 'steel3');
      for (const dx of [-20, -13, -6, 8, 15, 22]) c.paint(m().ellipse(x + dx, y - 16 - Math.round(Math.abs(dx) / 5), 2, 3), 'gold3');
      lamp(p, .22, 1.53, 10, true);
    }, { occludes: true }),
    buildProp('iron-bollard', 1, 1, 21, p => {
      block(p, .22, .22, .55, .56, 7, stone);
      block(p, .32, .32, .34, .33, 12, iron, 7);
      block(p, .28, .28, .43, .42, 3, brass, 19);
    }),
    buildProp('tide-breaker', 2, 1, 26, p => wall(p, 2, 1, 18, stone), { occludes: true }),
    buildProp('raider-cache', 1, 1, 25, p => {
      block(p, .07, .09, .73, .7, 18, wood);
      block(p, .23, .2, .60, .63, 9, wood, 18);
      block(p, .27, .23, .06, .57, 2, iron, 27);
      block(p, .71, .23, .06, .57, 2, iron, 27);
    }),
    buildProp('blue-beacon', 1, 1, 34, p => {
      block(p, .22, .24, .54, .55, 11, stone);
      block(p, .37, .39, .24, .23, 9, iron, 11);
      lamp(p, .49, .50, 20, true);
    }, { light: { radius: 2, color: '#6fd8cf' } }),
  ];
}

function aerieProps() {
  return [
    buildProp('hatch-stair', 2, 2, 36, p => {
      for (let i = 0; i < 6; i += 1) block(p, .13, .12 + i * .26, 1.6, 1.75 - i * .26, 4 + i * 4, basalt);
      rail(p, .15, .17, 'y', 1.61, 19);
      rail(p, 1.73, .17, 'y', 1.61, 19);
      lamp(p, .24, 1.7, 29);
    }),
    buildProp('ash-bridge', 2, 2, 21, p => {
      const { c, m } = p;
      for (let i = 0; i < 11; i += 1) {
        const v = .03 + i * .17;
        block(p, .09, v, 1.76, .155, 2, i % 3 ? wood : brass);
        c.paint(m().line(...raised(p.g(.27, v + .07), 2), ...raised(p.g(1.71, v + .07), 2)), 'wood3');
      }
      rail(p, .14, .1, 'y', 1.73, 15);
      rail(p, 1.77, .1, 'y', 1.73, 15);
    }, { walkable: true }),
    buildProp('signal-door', 2, 2, 66, p => {
      const { c, m } = p;
      block(p, .08, .11, 1.79, 1.66, 48, basalt);
      block(p, .07, .06, 1.82, 1.77, 9, basalt, 47);
      const doorway = p.g(1.03, 1.77);
      const [x, y] = doorway;
      c.stamp(m().polygon([[x - 20, y - 10], [x - 20, y - 35], [x - 12, y - 43], [x + 12, y - 30], [x + 12, y + 8]]), 'outline', 'stone2');
      for (let offset = -16; offset < 11; offset += 5) {
        c.paint(m().line(x + offset, y + Math.floor(offset / 2), x + offset, y - 31 + Math.floor(offset / 2), 2), 'wood2');
      }
      c.paint(m().line(x - 19, y - 24, x + 11, y - 9, 2), 'steel4');
      c.paint(m().rect(x - 1, y - 13, 4, 4), 'gold2');
      lamp(p, .28, 1.64, 31);
    }, { occludes: true }),
    buildProp('ashwing-perch', 3, 2, 50, p => {
      const { c, m } = p;
      const rocks = [[.14, .13, 14], [.71, .20, 34], [1.25, .16, 46], [1.81, .25, 24], [2.39, .42, 31], [.36, 1.13, 15], [2.28, 1.25, 20]];
      for (const [u, v, tall] of rocks) {
        const [x, y] = p.g(u + .23, v + .23);
        c.stamp(m().polygon([[x - 19, y - 3], [x - 13, y - tall / 2], [x - 4, y - tall], [x + 9, y - tall + 2], [x + 16, y - 9],
          [x + 14, y + 5], [x - 3, y + 8]]), PixelCanvas.shade('stone3', 'stone4', 'shadow'));
        c.paint(m().line(x - 5, y - tall + 3, x - 1, y + 6, 2), 'stone5');
        c.paint(m().line(x + 7, y - tall + 6, x + 10, y + 1), 'shadow');
      }
      const [x, y] = p.g(1.43, 1.12);
      c.stamp(m().ellipse(x, y, 23, 11), 'shadow');
      c.paint(m().ellipse(x - 1, y - 2, 18, 7), 'stone5');
      for (let i = 0; i < 4; i += 1) c.paint(m().line(x - 13 + i * 7, y + i % 2, x - 7 + i * 6, y - 2 + i % 2), 'fire4');
    }, { occludes: true }),
    buildProp('obsidian-buttress', 1, 1, 49, p => {
      const { c, m } = p;
      const [x, y] = p.g(.56, .55);
      const peak = [[x - 8, y - 43], [x + 4, y - 47], [x + 16, y - 27], [x + 19, y - 6], [x + 5, y + 8], [x - 16, y + 2], [x - 19, y - 14]];
      c.stamp(m().polygon(peak), 'stone4');
      c.paint(m().polygon([peak[0], peak[1], [x - 1, y - 17], peak[5], peak[6]]), 'stone3');
      c.paint(m().polygon([peak[1], peak[2], peak[3], peak[4], [x - 1, y - 17]]), 'shadow');
      c.paint(m().line(x - 9, y - 32, x - 12, y - 15), 'stone2');
      c.paint(m().line(x + 4, y - 29, x + 7, y - 4), 'stone5');
    }, { occludes: true }),
    buildProp('signal-lamp', 1, 1, 42, p => {
      block(p, .26, .23, .51, .51, 7, basalt);
      block(p, .41, .4, .18, .18, 23, basalt, 7);
      lamp(p, .5, .49, 30);
    }, { light: { radius: 2.5, color: '#ffcb42' } }),
    buildProp('service-rope', 1, 1, 32, p => {
      const { c, m } = p;
      block(p, .34, .2, .28, .3, 25, wood);
      const [x, y] = p.g(.46, .4);
      for (let i = 0; i < 3; i += 1) c.paint(m().line(x - 6, y - 18 + i * 3, x + 8, y - 14 + i * 3, 2), 'canvas2');
      c.paint(m().curve([[x + 7, y - 13], [x + 13, y - 3], [x + 7, y + 7], [x - 1, y + 8]], 2), 'wood1');
    }),
    buildProp('basalt-fracture', 1, 1, 5, p => {
      const { c, m } = p;
      const points = [p.g(.06, .34), p.g(.28, .56), p.g(.49, .42), p.g(.62, .75), p.g(.9, .69)];
      c.paint(m().curve(points, 5), 'shadow');
      c.paint(m().curve(points, 2), 'crimson3');
      c.paint(m().line(...points[1], ...points[2]), 'fire3');
    }, { layer: 'floor', walkable: true }),
  ];
}

export const renderRaidProps = id => id === REDOUBT ? redoubtProps() : aerieProps();
