// The raid page shows a 560 × 258 window centred on each stop, with the
// party drawn over the floor. Unlike expeditions it draws no ground decals.
import { MapBuilder } from './maps.mjs';
import { stand, terrainTiles } from './outside-kit.mjs';
import { ink, sprite } from './meadow-kit.mjs';
import { hashSeed } from '../tools/random.mjs';
import * as redoubt from './ironwake-redoubt.mjs';
import * as aerie from './cinder-aerie.mjs';

const sites = { 'ironwake-redoubt': redoubt, 'cinder-aerie': aerie };
export const RAID_MAP_IDS = Object.keys(sites);

const stages = {
  'ironwake-redoubt': [
    ['gate-watch', 'Gate watch', 16, 'sluice-gate'],
    ['winch-room', 'Winch room', 40, 'chain-winch'],
    ['floodwall', 'Floodwall', 64, 'floodwall-tower'],
    ['command-yard', 'Command yard', 104, 'command-canopy'],
    ['ironwake-keeper', 'Ironwake Keeper', 144, 'keeper-anchor'],
  ],
  'cinder-aerie': [
    ['hatch-stair', 'Hatch stair', 16, 'hatch-stair'],
    ['ash-bridge', 'Ash bridge', 32, 'ash-bridge'],
    ['signal-door', 'Signal door', 48, 'signal-door'],
    ['veyr-the-ashwing', 'Veyr, the Ashwing', 64, 'ashwing-perch'],
  ],
};

const point = ([x, y]) => ({ x, y });

// A whole foundation per named bank, including its corners. The anchor
// stays at the rear so the complete face sorts below the standing props.
function foundations({ size: [w, h], land, bank }) {
  const groups = new Map();
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!land(x, y)) continue;
    for (const side of [1, -1]) {
      if (side === 1 ? land(x, y+1) : land(x+1, y)) continue;
      const name = 'footing/' + bank(x, y, side);
      if (!groups.has(name)) groups.set(name, []);
      groups.get(name).push({x, y, side});
    }
  }
  return Array.from(groups, ([name, faces]) => {
    faces.sort((a, b) => a.x+a.y-b.x-b.y);
    return { name, faces, x: faces[0].x, y: faces[0].y };
  });
}

function footing({ name, faces, x, y }, edge) {
  const dx = f => 32*(f.x - x - f.y + y);
  const dy = f => 16*(f.x - x + f.y - y);
  const ax = 52 - Math.min(...faces.map(dx));
  const width = ax + Math.max(...faces.map(dx)) + 52;
  const height = Math.max(...faces.map(dy)) + 184;
  const art = sprite(width, height, ax, 24, g => {
    const k = ink(g, hashSeed(name));
    for (const f of faces) {
      g.save();
      g.translate(dx(f), dy(f));
      edge(k, f.side);
      g.restore();
    }
  });
  return stand(name, art, 1, 1, { layer: 'floor', walkable: true, occludes: false, sortY: 0 });
}

export function renderRaidProps(id) {
  const site = sites[id];
  return [
    ...site.scenery(),
    ...foundations(site).map(bank => footing(bank, site.edge)),
  ].sort((a, b) => b.canvas.height - a.canvas.height);
}

export function buildRaidMap(id, propMeta) {
  const site = sites[id];
  const { size: [w, h], route, safe, stops, props, land, surface } = site;
  const b = new MapBuilder(id, w, h, id, id, propMeta);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!land(x, y) && !site.bridge?.(x, y)) b.block(x, y);
  }
  const path = route.map(point);
  const placed = stages[id].map(([stageId, label, minute, landmark], i) => {
    const [index, anchor, enemy] = stops[i];
    const { x, y } = path[index];
    b.place(landmark, ...anchor);
    const [enemyX, enemyY] = enemy ?? [x + 1, y - 1];
    return { id: stageId, label, minute, x, y, enemyX, enemyY, landmark };
  });
  for (const { name, x, y } of foundations(site)) b.place(name, x, y);
  for (const [name, x, y] of props) b.place(name, x, y);
  const nodes = path.map((p, i) => ({ id: 'route-' + i, ...p }));
  return b.build({
    spawn: path[0],
    paths: { nodes, edges: nodes.slice(1).map((n, i) => [nodes[i].id, n.id]) },
    raid: { route: path, stages: placed, safePoint: point(safe), end: path.at(-1) },
  }, surface);
}

export const renderRaidTiles = (id, map) => terrainTiles(map, sites[id].surfaces);
