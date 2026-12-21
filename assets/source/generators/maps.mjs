// Map data for the camp and PvE locations: autotiled ground, prop placements,
// walkability, zones with activity stations, a walkable path graph, lights and routes.
// Tile (x, y) has its north vertex at screen ((x - y) * 32, (x + y) * 16).
import { createRandom, hashSeed } from '../tools/random.mjs';
import { ARENA } from './props.mjs';
import { TILESETS, tileVariants } from './tiles.mjs';
import { treeShadowFrame } from './meadow-ground.mjs';
import { drawSlices } from '../tools/depth.mjs';
import { ENCOUNTER_CREATURES } from './creatures.mjs';
import { artId, PVE_THEMES } from './pve30.mjs';
import { PVE_LAYOUTS } from './pve30-maps.mjs';

export const CAMP = { width: 46, height: 46, arenaCentre: [23, 23] };

/**
 * The Arena's eight flames (Meadow, Task 5), from Codex's approved Meadow preview, 20 Dec 2026
 * (`.superpowers/design/camp-meadow/world.js`: `glow(x*s, 736+y)` for (62, -193), (315, -121), (302, -50) and (81, 70),
 * s = ±1, around the ring centre at screen (0, 736)). The camp scene draws a light's glow 24 px above its point, so each
 * flame is the tile point 24 px below the preview's: (18.6875, 16.75), (16.75, 18.6875), (24.89, 15.05), (15.05, 24.89),
 * (26.91, 17.47), (17.47, 26.91), (27.2, 24.67) and (24.67, 27.2). The last two replace the gate posts' own light. The
 * Meadow layout (Task 6) lights them with the Meadow Arena frames.
 */
export const ARENA_FLAMES = [[62, -193], [315, -121], [302, -50], [81, 70]].flatMap(([fx, fy]) => [1, -1].map(s => {
  const [cx, cy] = CAMP.arenaCentre;
  const [sx, sy] = [(cx - cy) * 32 + s * fx, (cx + cy) * 16 + fy + 24];
  return { x: (sx / 32 + sy / 16) / 2, y: (sy / 16 - sx / 32) / 2, radius: 2, color: 'fire2', kind: 'torch' };
}));

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
function segDist(p, a, b) {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return dist(p, [a[0] + dx * t, a[1] + dy * t]);
}
const screenX = (x, y) => (x - y) * 32;

/** Which tile anchors each arena wall segment (tile containing the outer-arc midpoint). */
export function arenaSegmentAnchors() {
  const [cx, cy] = CAMP.arenaCentre;
  const span = 360 / ARENA.segments;
  const inGate = d => Math.abs(((d - ARENA.gateAngle + 540) % 360) - 180) < ARENA.gateHalfWidth + 2;
  return Array.from({ length: ARENA.segments }, (_, index) => {
    const drawn = Array.from({ length: 9 }, (_, k) => index * span + (span * k) / 8).filter(d => !inGate(d));
    const midDeg = drawn.length ? drawn.reduce((a, d) => a + d, 0) / drawn.length : (index + 0.5) * span;
    const mid = (midDeg * Math.PI) / 180;
    return { index, anchorTile: [Math.floor(cx + ARENA.radius * Math.cos(mid)), Math.floor(cy + ARENA.radius * Math.sin(mid))] };
  });
}

function inArenaGate(x, y) {
  const [cx, cy] = CAMP.arenaCentre;
  const deg = (Math.atan2(y + 0.5 - cy, x + 0.5 - cx) * 180) / Math.PI;
  return Math.abs(((deg - ARENA.gateAngle + 540) % 360) - 180) < ARENA.gateHalfWidth;
}

export class MapBuilder {
  constructor(id, width, height, tileset, propAtlas, propMeta) {
    Object.assign(this, { id, width, height, tileset, propAtlas, propMeta });
    this.vertices = Array.from({ length: height + 1 }, () => new Array(width + 1).fill(0));
    this.blocked = Array.from({ length: height }, () => new Array(width).fill(false));
    this.props = [];
    this.lights = [];
    this.zones = [];
    this.occupied = Array.from({ length: height }, () => new Array(width).fill(false));
  }
  inside(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  paintVertices(test, value = 1) {
    for (let y = 0; y <= this.height; y += 1) for (let x = 0; x <= this.width; x += 1) if (test(x, y)) this.vertices[y][x] = value;
  }
  block(x, y) { if (this.inside(x, y)) this.blocked[y][x] = true; }
  free(x, y) { return this.inside(x, y) && !this.blocked[y][x] && !this.occupied[y][x]; }
  /** Place a prop by frame name with its anchor tile; footprint tiles become blocked unless walkable. */
  place(frame, x, y, extra = {}) {
    const meta = this.propMeta[frame];
    if (!meta) throw new Error(`${this.id}: unknown prop frame ${frame}`);
    const { w, d } = meta.footprint;
    for (let yy = y; yy < y + d; yy += 1) for (let xx = x; xx < x + w; xx += 1) {
      if (!this.inside(xx, yy)) throw new Error(`${this.id}: ${frame} at ${x},${y} leaves the map`);
      this.occupied[yy][xx] = true;
      if (!meta.walkable && !extra.passable) this.blocked[yy][xx] = true;
    }
    const placement = { id: `${frame.replace(/\//g, '-')}@${x},${y}`, frame, x, y, w, d, sortY: meta.sortY, layer: meta.layer, occludes: meta.occludes, walkable: !!(meta.walkable || extra.passable) };
    if (extra.animation) placement.animation = extra.animation;
    if (extra.interact) placement.interact = extra.interact;
    if (extra.cover) placement.cover = extra.cover;
    this.props.push(placement);
    // A light's point is the tile's centre, or `at` tiles from the anchor tile's north corner (a hall's hearth or window).
    if (meta.light) this.lights.push({ x: x + (meta.light.at?.[0] ?? 0.5), y: y + (meta.light.at?.[1] ?? 0.5), radius: meta.light.radius, color: meta.light.color, kind: frame.split('/')[0] });
    return placement;
  }
  tryPlace(frame, x, y, { allowBlocked = false } = {}) {
    const { w, d } = this.propMeta[frame].footprint;
    for (let yy = y; yy < y + d; yy += 1) for (let xx = x; xx < x + w; xx += 1) {
      if (!this.inside(xx, yy) || this.occupied[yy][xx] || (!allowBlocked && this.blocked[yy][xx])) return false;
    }
    this.place(frame, x, y);
    return true;
  }
  zone(id, label, bounds, stations) {
    this.zones.push({ id, label, bounds, stations });
  }
  build(extra = {}, groundSet = () => this.tileset) {
    const ground = [];
    const groundFrames = [];
    const index = new Map();
    const rand = createRandom(hashSeed(`${this.id}/ground`));
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const v = this.vertices;
        const mask = v[y][x] * 1 + v[y][x + 1] * 2 + v[y + 1][x + 1] * 4 + v[y + 1][x] * 8;
        const frame = `${groundSet(x, y)}/${mask}/${rand.int(0, tileVariants(mask) - 1)}`;
        if (!index.has(frame)) { index.set(frame, groundFrames.length); groundFrames.push(frame); }
        ground.push(index.get(frame));
      }
    }
    const walkable = this.blocked.map(row => row.map(b => (b ? '0' : '1')).join(''));
    const zones = this.zones.map(z => {
      let count = 0;
      for (let y = z.bounds.y; y < z.bounds.y + z.bounds.h; y += 1) for (let x = z.bounds.x; x < z.bounds.x + z.bounds.w; x += 1) if (this.inside(x, y) && !this.blocked[y][x]) count += 1;
      return { ...z, walkableTiles: count };
    });
    return {
      id: this.id, width: this.width, height: this.height, tileWidth: 64, tileHeight: 32,
      tilesAtlas: this.tileset, propsAtlas: this.propAtlas,
      projection: 'tile (x, y) north vertex at screen ((x - y) * 32, (x + y) * 16)',
      vertices: this.vertices.map(row => row.join('')),
      groundFrames, ground, walkable,
      props: this.props.sort((a, b) => (a.y + a.x) - (b.y + b.x) || a.x - b.x),
      zones, lights: this.lights, ...extra,
    };
  }
}

/** Facing that looks toward a target tile, using the drawn front directions. */
function faceToward(from, to) {
  return screenX(to[0], to[1]) >= screenX(from[0], from[1]) ? 'se' : 'sw';
}

/**
 * The Meadow camp's worn paths (2.0.4, Task 6): `meadowGround`'s 11 polylines in Codex's approved Meadow preview, 20 Dec 2026
 * (`.superpowers/design/camp-meadow/meadow.js`), copied verbatim, as preview screen points with their width: [x, y, w].
 */
export const MEADOW_PATHS = [
  [[0,876,61],[0,952,76],[89,966,55],[216,960,53],[350,925,76],[445,946,65],[600,1032,81],[725,1095,88]],
  [[-32,945,59],[-184,982,50],[-309,978,71],[-425,918,59],[-508,823,54],[-668,765,48],[-785,726,49]],
  [[-180,975,55],[-166,1075,51],[-178,1149,38]],
  [[-232,836,45],[-371,815,43],[-521,757,46]],
  [[-343,832,39],[-390,747,44],[-376,665,43],[-309,601,48],[-370,532,51],[-476,492,54]],
  [[-57,567,52],[0,490,51],[0,407,73],[15,349,45]],
  [[0,406,51],[-120,457,47],[-273,468,51],[-375,398,55],[-388,302,55]],
  [[8,395,56],[145,435,51],[272,477,60],[381,425,56],[418,376,65]],
  [[228,620,59],[300,553,61],[389,492,61],[479,479,71],[607,507,72],[725,576,67],[804,607,59]],
  [[390,909,49],[388,803,56],[400,693,41],[343,581,47],[386,513,58]],
  [[543,984,49],[649,909,55],[796,849,41]],
];

/**
 * The Meadow camp's dust patches, also worn ground: `meadowGround`'s `dust(x, y, w, h)` calls as preview screen points with
 * their half-sizes [x, y, w, h]: the training yard, the four practice dusts (the archery line's x − 31), the sparring rings
 * (the preview's two, and a third at tile (10.5, 21.5), screen (−352, 512), under the third pair: the plan's (12.5, 20.5),
 * moved with the pair) and the two rest dusts.
 */
export const MEADOW_YARDS = [
  [-275, 373, 208, 95],
  ...[[-666, 492], [-528, 430], [-408, 480], [-267, 484]].map(([x, y]) => [x - 31, y, 65, 28]),
  ...[[-602, 573], [-427, 576], [-352, 512]].map(([x, y]) => [x, y, 79, 38]),
  [-322, 980, 92, 50],
  [-510, 1036, 77, 39],
];

/** The preview's `pathPoints` stepping over MEADOW_PATHS: each sample's screen point and width, smoothstepped, with the wobble. */
export function meadowPathSamples() {
  const out = [];
  for (const path of MEADOW_PATHS) for (let i = 1; i < path.length; i += 1) {
    const [x, y, w] = path[i - 1];
    const [X, Y, W] = path[i];
    const count = Math.ceil(Math.hypot(X - x, (Y - y) * 2) / 5);
    for (let j = 0; j <= count; j += 1) {
      const u = j / count, r = u * u * (3 - 2 * u), a = x + (X - x) * u, b = y + (Y - y) * u;
      out.push([a + Math.cos(b * 0.038) * 3, b + Math.cos(a * 0.022) * 2, w + (W - w) * r]);
    }
  }
  return out;
}

/**
 * Whether a screen point is worn ground: inside a path sample's oval, half-width w · 0.98 and half-height w · 0.98 · 0.46 (the
 * preview's `#d8ac6e` edge ring, k = .98), or inside a dust patch at its third ring, scale 0.96 (`dust`'s `.96` ring).
 */
export function meadowDirt() {
  const samples = meadowPathSamples();
  return (sx, sy) => samples.some(([a, b, w]) => {
    const hw = w * 0.98, hh = hw * 0.46;
    return ((sx - a) / hw) ** 2 + ((sy - b) / hh) ** 2 <= 1;
  }) || MEADOW_YARDS.some(([x, y, w, h]) => ((sx - x) / (w * 0.96)) ** 2 + ((sy - y) / (h * 0.96)) ** 2 <= 1);
}

/** The tile whose diamond holds a preview screen point (the game's projection). */
export const screenTile = (sx, sy) => [Math.floor((sx / 32 + sy / 16) / 2), Math.floor((sy / 16 - sx / 32) / 2)];

/**
 * The camp's ground, Arena and plaza before the Meadow camp (2.0.4): today's paint calls and Arena wall, on a builder with
 * the camp's id (so every ground variant draws as it did). The fitting room's camp backdrop keeps today's look (Meadow Task 5
 * ruling); fitting-room.mjs paints it from this map.
 */
export function todayCampArena(propMeta) {
  const { width: W, height: H } = CAMP;
  const [cx, cy] = CAMP.arenaCentre;
  const b = new MapBuilder('camp', W, H, 'camp', 'camp-props', propMeta);
  const zoneCentres = { training: [9.5, 19.5], merchants: [22, 9.5], gate: [37, 23], exit: [45.5, 22.5] };
  const lanes = [
    [[cx - 8, cy], zoneCentres.training], [[cx, cy - 8], zoneCentres.merchants], [[cx, cy + 8], [21, 33]],
    [[cx + 8, cy], zoneCentres.gate], [zoneCentres.gate, zoneCentres.exit], [[21, 33], [21, 38]],
  ];
  b.paintVertices((x, y) => dist([x, y], [cx, cy]) < 9.7);
  b.paintVertices((x, y) => x >= 4 && x <= 14 && y >= 13 && y <= 25);
  b.paintVertices((x, y) => x >= 16 && x <= 28 && y >= 4 && y <= 12);
  b.paintVertices((x, y) => x >= 32 && x <= 46 && y >= 19 && y <= 26);
  b.paintVertices((x, y) => lanes.some(([p, q]) => segDist([x, y], p, q) < 1.6));
  for (const { index, anchorTile } of arenaSegmentAnchors()) {
    const meta = propMeta[`arena-wall/${index}`];
    b.props.push({ id: `arena-wall-${index}`, frame: `arena-wall/${index}`, x: anchorTile[0], y: anchorTile[1], w: 1, d: 1, sortY: meta.sortY, layer: 'object', occludes: true, walkable: false, slices: meta.slices });
  }
  return b.build({ spawn: { x: 38, y: 22 }, arena: { centre: CAMP.arenaCentre, radius: ARENA.radius }, paths: { nodes: [], edges: [] } });
}

/** The Meadow camp's house (the camp-homes atlas's `home-entrance`, a 3 × 3 barracks): its tile, as the mockup places it. */
export const CAMP_HOME = { x: 31, y: 37, w: 3, d: 3 };
/** The house's window lamp, as the barracks hall's (`hall-barracks`' light). */
const HOME_LIGHT = { radius: 2, color: 'fire2', at: [1.2, 1.3] };

/** The body and feet samples of a standing actor, relative to its feet (src/game/depth.ts `BODY_SAMPLES`, crowd.ts `FEET_SAMPLES`). */
const ACTOR_SAMPLES = [
  ...[-5, 0, 5].flatMap(dx => [-38, -30, -22, -14, -6].map(dy => [dx, dy])),
  ...[-6, 0, 6].flatMap(dx => [0, 3].map(dy => [dx, dy])),
];

/**
 * Whether placed prop `prop` hides someone standing on tile `t`: an opaque pixel of its frame, in a slice drawn after the actor,
 * covers a body or feet sample (src/game/crowd.ts `hiddenTiles`, as tests/fixtures/camp-occluders.ts reads the shipped map).
 * `art` holds the frames' canvases and anchors by name.
 */
function hidesTile(art, prop, t) {
  const f = art[prop.frame];
  const [ax, ay] = [(prop.x - prop.y) * 32, (prop.x + prop.y) * 16];
  const [left, top] = [ax - f.anchorX, ay - f.anchorY];
  const slices = drawSlices(prop, { w: f.canvas.width, anchorX: f.anchorX });
  const [fx, fy] = [(t.x - t.y) * 32, (t.x + t.y + 1) * 16];
  return ACTOR_SAMPLES.some(([dx, dy]) => {
    const [x, y] = [Math.floor(fx + dx), Math.floor(fy + dy)];
    if (x < left || y < top || x >= left + f.canvas.width || y >= top + f.canvas.height) return false;
    const slice = slices.find(s => x >= ax + s.left && x < ax + s.left + s.width);
    return !!slice && ay + slice.depthOffset > fy && f.canvas.opaque(x - left, y - top);
  });
}

export function buildCamp(propMeta, { art, greenery = [], groundDecals = [], npcPosts = [] } = {}) {
  const { width: W, height: H } = CAMP;
  const [cx, cy] = CAMP.arenaCentre;
  const b = new MapBuilder('camp', W, H, 'camp', 'camp-props', propMeta);
  const decals = [];
  const vertexScreen = (x, y) => [(x - y) * 32, (x + y) * 16];
  const key = (x, y) => `${x},${y}`;
  /** A placement as the map lists it, before it is placed: for `hidesTile`. */
  const placed = (frame, x, y) => {
    const m = propMeta[frame];
    return { frame, x, y, w: m.footprint.w, d: m.footprint.d, sortY: m.sortY, layer: m.layer, slices: m.slices };
  };

  // --- ground (Meadow): grass, with the preview's worn paths and dust patches as the top material.
  const dirt = meadowDirt();
  b.paintVertices((x, y) => dirt(...vertexScreen(x, y)));
  /** A tile is on worn ground when its centre is (where someone standing on it stands). */
  const wornTile = (x, y) => dirt((x - y) * 32, (x + y + 1) * 16);

  // --- the island beyond the fence is closed; the gate's exit (x > 42, y 21-23) stays open.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const outside = x < 3 || y < 3 || x > 42 || y > 42;
    const exit = x > 42 && y >= 21 && y <= 23;
    if (outside && !exit) b.block(x, y);
  }

  // --- arena ring: the Meadow Arena (Task 5's frames) on today's segment anchors, sortY and slices.
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const r = dist([x + 0.5, y + 0.5], [cx, cy]);
    if (Math.abs(r - ARENA.radius) < 0.8 && !inArenaGate(x, y)) b.block(x, y);
  }
  for (const { index, anchorTile } of arenaSegmentAnchors()) {
    const frame = `arena-meadow/${index}`;
    const meta = propMeta[frame];
    b.props.push({ id: `arena-meadow-${index}`, frame, x: anchorTile[0], y: anchorTile[1], w: 1, d: 1, sortY: meta.sortY, layer: 'object', occludes: true, walkable: false, slices: meta.slices });
  }
  for (const [deg, frame] of [[ARENA.gateAngle - ARENA.gateHalfWidth - 2, 'arena-meadow-gate-right'], [ARENA.gateAngle + ARENA.gateHalfWidth + 2, 'arena-meadow-gate-left']]) {
    const a = (deg * Math.PI) / 180;
    b.place(frame, Math.floor(cx + ARENA.radius * Math.cos(a)), Math.floor(cy + ARENA.radius * Math.sin(a)));
  }
  // The eight flames on the stands' pillars (the gate posts' own light is among them).
  b.lights.push(...ARENA_FLAMES.map(l => ({ ...l })));
  decals.push({ frame: 'arena-forecourt', x: cx, y: cy });

  const arenaRings = [];
  const ringPairs = [[-3, -1], [0, -3], [2, 0], [-1, 2], [-3, 2], [2, -3]];
  ringPairs.forEach(([dx, dy], i) => {
    const a = [cx + dx - 1, cy + dy];
    const z = [cx + dx, cy + dy - 1];
    arenaRings.push({ id: `arena-ring-${i}-a`, kind: 'arena-ring', x: a[0], y: a[1], facing: 'se', partner: `arena-ring-${i}-b` });
    arenaRings.push({ id: `arena-ring-${i}-b`, kind: 'arena-ring', x: z[0], y: z[1], facing: 'sw', partner: `arena-ring-${i}-a` });
  });
  // Four staging spots stood where the Meadow front stands and gate posts hide them; each moves to the nearest free tile no
  // Arena art hides (Task 5's measure): (27, 23) → (26, 23), (27, 24) → (25, 24), (24, 27) → (24, 25), (23, 27) → (22, 27).
  const STAGING_MOVES = { '27,23': [26, 23], '27,24': [25, 24], '24,27': [24, 25], '23,27': [22, 27] };
  const staging = [];
  const stagingTiles = new Set();
  for (let k = 0; k < 24; k += 1) {
    const a = ((k / 24) * 360 * Math.PI) / 180;
    const x = Math.floor(cx + 4.6 * Math.cos(a));
    const y = Math.floor(cy + 4.6 * Math.sin(a));
    if (stagingTiles.has(key(x, y)) || arenaRings.some(s => s.x === x && s.y === y)) continue;
    stagingTiles.add(key(x, y));
    const [sx, sy] = STAGING_MOVES[key(x, y)] ?? [x, y];
    staging.push({ id: `arena-staging-${staging.length}`, kind: 'arena-staging', x: sx, y: sy, facing: faceToward([sx, sy], [cx, cy]) });
  }
  b.zone('arena', 'Arena', { x: cx - 6, y: cy - 6, w: 12, h: 12 }, [...arenaRings, ...staging]);

  // --- the buildings. Corner towers, 2 × 2, centred on the preview's P(3.1, 3.1), P(3.1, 42.7) and P(42.7, 3.1).
  for (const [x, y] of [[2, 2], [2, 42], [42, 2]]) b.place('tower-watch', x, y);
  // Training hall: the preview's (−332, 291), tile (3.9, 14.3): 3 × 3 at (3, 13), over the palisade's line.
  b.place('hall-barracks', 3, 13);
  // The market halls, the preview's (418, 376), (624, 449) and (824, 581): tiles (18.3, 5.2), (23.8, 4.3) (its 2.8 crosses
  // the fence) and (31.0, 5.3). The forge and the armorer open their shops; each merchant stands in front of its hall.
  b.place('hall-forge', 17, 4, { interact: 'merchant-weapons' });
  b.place('hall-armorer', 22, 4, { interact: 'merchant-armor' });
  b.place('hall-healer', 30, 4);
  // The pavilions (the preview's tents), (−716, 693) and (−497, 742): tiles (10.5, 32.8) and (15.4, 31.0). The second's
  // nearest footprint, (14, 29), puts its roof's tip over the feet of the sparring station (11, 25); it stands one tile
  // nearer, at (14, 30) (centre 0.55 tiles from the preview's point instead of 0.45).
  b.place('pavilion', 9, 31);
  b.place('pavilion', 14, 30);
  // The watch house, the preview's (839, 847): tile (39.6, 13.4).
  b.place('hall-barracks', 38, 12);
  // The fountain, the preview's spring (0, 332): tile (10.4, 10.4).
  b.place('fountain', 9, 9);
  // The house, the preview's (−166, 1136): tile (32.9, 38.1). It is the camp-homes atlas's `home-entrance` (the scene adds
  // it); its footprint is closed here and its window lamp, the barracks hall's, lit.
  for (let y = CAMP_HOME.y; y < CAMP_HOME.y + CAMP_HOME.d; y += 1) for (let x = CAMP_HOME.x; x < CAMP_HOME.x + CAMP_HOME.w; x += 1) {
    b.block(x, y);
    b.occupied[y][x] = true;
  }
  b.lights.push({ x: CAMP_HOME.x + HOME_LIGHT.at[0], y: CAMP_HOME.y + HOME_LIGHT.at[1], radius: HOME_LIGHT.radius, color: HOME_LIGHT.color, kind: 'home-entrance' });

  // --- training grounds
  const training = [];
  [[6, 15], [8, 15], [10, 15], [6, 17], [8, 17], [10, 17]].forEach(([x, y], i) => training.push({ id: `weights-${i}`, kind: 'weights', x, y, facing: 'se' }));
  // Each practice station faces a straw dummy up and to its right: crimson for even stations, teal for odd (Meadow, 2.0.4),
  // along the preview's archery line.
  [[4, 26], [4, 22], [7, 21], [10, 19]].forEach(([x, y], i) => {
    b.place(i % 2 ? 'dummy-teal' : 'dummy-crimson', x + 1, y - 1);
    training.push({ id: `practice-${i}`, kind: 'practice', x, y, facing: 'se' });
  });
  // The third pair is the plan's (12, 21) and (13, 20), where the Arena's back stands hide both; it moved two tiles west, with
  // its ring (SPAR_RING).
  [[8, 27], [11, 25], [10, 22]].forEach(([x, y], i) => {
    training.push({ id: `spar-${i}-a`, kind: 'spar', x, y, facing: 'se', partner: `spar-${i}-b` });
    training.push({ id: `spar-${i}-b`, kind: 'spar', x: x + 1, y: y - 1, facing: 'sw', partner: `spar-${i}-a` });
  });
  // The preview's (−464, 334) and (−132, 292): tiles (3.2, 17.7) and (7.1, 11.2).
  b.place('weapon-rack', 4, 17);
  b.place('weight-rack', 7, 11);
  b.zone('training', 'Training grounds', { x: 4, y: 13, w: 11, h: 16 }, training);

  // --- resting quarters (the pavilions above): the cots, the campfire and the tables.
  const rest = [];
  // Beds are 2 x 1 cots along x: two rows of six, teal at y 36 and crimson at y 40, one tile apart end to end, with the
  // three-tile aisle y 37-39 between the rows (the preview's rows at v 36.2 and 40.1). The sleeper lies on the bed's first
  // (head) tile, which is the sleep station. A bed is a walkable floor prop.
  [5, 8, 11, 14, 17, 20].flatMap(x => [[x, 36], [x, 40]]).forEach(([x, y], i) => {
    const bedroll = y === 36 ? 'bedroll-teal' : 'bedroll-crimson';
    b.place(bedroll, x, y, { cover: `${bedroll}-cover` });
    rest.push({ id: `sleep-${i}`, kind: 'sleep', x, y, facing: 'se' });
  });
  const fire = [25, 35];
  b.place('campfire/0', fire[0], fire[1], { animation: 'campfire' });
  [[24, 34], [26, 34], [24, 36], [26, 36], [25, 33], [25, 37], [23, 35], [27, 35]].forEach(([x, y], i) => {
    b.place(i % 3 === 0 ? 'bench' : 'log-seat', x, y);
    rest.push({ id: `sit-${i}`, kind: 'sit', x, y, facing: faceToward([x, y], fire) });
  });
  b.place('table', 24, 39);
  b.place('table', 27, 39);
  // The plan's (25, 39) and (28, 39) lie on the 2 x 1 tables; each moved one tile, to (25, 40) and (28, 38).
  [[23, 39], [25, 40], [24, 40], [26, 39], [28, 38], [27, 38]].forEach(([x, y], i) => {
    b.place('bench', x, y);
    rest.push({ id: `eat-${i}`, kind: 'eat', x, y, facing: faceToward([x, y], [x < 26 ? 24.5 : 27.5, 39]) });
  });
  // The preview's well (today's, moved 4 and 0.75 tiles): (31, 31.75).
  b.place('well', 31, 31);
  b.zone('rest', 'Resting quarters', { x: 5, y: 29, w: 24, h: 13 }, rest);

  // --- merchants (the halls above)
  const merchants = [
    { id: 'merchant-weapons', kind: 'merchant-weapons', x: 18, y: 7, facing: 'sw', npc: 'smith' },
    { id: 'merchant-armor', kind: 'merchant-armor', x: 24, y: 7, facing: 'sw', npc: 'armorer' },
  ];
  [[18, 9], [19, 9], [24, 9], [25, 9], [21, 10], [17, 10], [20, 10], [23, 10], [26, 10]].forEach(([x, y], i) => merchants.push({ id: `customer-${i}`, kind: 'browse', x, y, facing: 'se' }));
  // The preview's market barrel (704, 485): tile (26.2, 4.2).
  b.place('barrel', 26, 4);
  b.zone('merchants', 'Merchant stalls', { x: 16, y: 4, w: 13, h: 9 }, merchants);

  // --- expedition gate
  const gate = [
    { id: 'gate', kind: 'gate', x: 41, y: 22, facing: 'se' },
    { id: 'gate-guard', kind: 'guard', x: 40, y: 20, facing: 'sw', npc: 'guard' },
    { id: 'departure-0', kind: 'depart', x: 39, y: 22, facing: 'se' },
    { id: 'departure-1', kind: 'depart', x: 39, y: 23, facing: 'se' },
  ];
  b.zone('expedition-gate', 'Expedition gate', { x: 32, y: 17, w: 11, h: 11 }, gate);
  b.place('gate-arch-meadow', 42, 21, { interact: 'expedition-gate' });
  // Gate towers (controller ruling 1, 21 Dec 2026): from the whole tiles closest to the preview's (42.3, 19.6) and (42.3, 26.0),
  // (42, 19) and (42, 25) (26 ties with 25; the nearer the gate is tried first), each moves outward along the fence, a tile
  // at a time, until it hides no gate station, gate-road tile, the Herald's post (37, 21) or the Tower Lookout's (40, 17).
  // Measured: (42, 17) and (42, 29). The fence line between a tower and the arch is closed: low rail up to today's pillar
  // tiles (42, 20) and (42, 24), which stay closed without a prop, as the arch's posts cover them.
  const gateSeen = [...gate, ...[37, 38, 39, 40, 41].map(x => ({ x, y: 22 })), { x: 37, y: 21 }, { x: 40, y: 17 }];
  const tower = (from, step) => {
    for (let y = from; y > 3 && y < 42; y += step) if (!gateSeen.some(t => hidesTile(art, placed('gate-tower', 42, y), t))) return y;
    throw new Error('camp: no gate tower tile hides nothing at the gate');
  };
  const towers = [tower(19, -1), tower(25, 1)];
  for (const y of towers) b.place('gate-tower', 42, y);
  b.block(42, 20);
  b.block(42, 24);

  // --- the fence: the far, closed palisade along x 3 and y 3, the near low rail along x 42 and y 42, none under a hall or a
  // tower; the gate's gap in the near rail is today's (y 20-24). The near rail has the preview's post every second tile
  // (controller ruling 6): each run starts on a post (`rail-*`) and alternates with the post-less span (`rail-*-span`).
  let runX = 0;
  let runY = 0;
  for (let t = 3; t <= 42; t += 1) {
    if (!b.occupied[3][t]) b.place('palisade-x', t, 3);
    if (!b.occupied[42][t]) b.place(runX++ % 2 ? 'rail-x-span' : 'rail-x', t, 42);
    else runX = 0;
    if (t > 3 && t < 42 && !b.occupied[t][3]) b.place('palisade-y', 3, t);
    if (t > 3 && t < 42 && (t < 20 || t > 24) && !b.occupied[t][42]) b.place(runY++ % 2 ? 'rail-y-span' : 'rail-y', 42, t);
    else runY = 0;
  }

  // --- flags and torches: the preview's border flags (−821, 717); (299, 383), (699, 919), tiles (9.6, 35.2); (16.6, 7.3),
  // (39.6, 17.8), and its nine timber torches at (x, y − 16): (3.4, 23.1) → (4, 23) inside the fence, (12.8, 23.4),
  // (14.6, 27.8), (14.6, 37.8), (27.6, 37.9), (27.2, 13.1), (34.5, 19.7), (25.1, 9.1) → (26, 8) off a browse spot, (34.6, 34.3).
  b.place('flag-teal', 9, 34);
  b.place('flag-crimson', 16, 7);
  b.place('flag-crimson', 39, 17);
  for (const [x, y] of [[4, 23], [12, 23], [14, 27], [14, 37], [27, 37], [27, 13], [34, 19], [26, 8], [34, 34]]) b.place('torch/0', x, y, { animation: 'torch' });

  // --- path graph over walkable tiles: today's nodes and edges. A node not on worn ground (the paved forecourt round the Arena
  // counts) or not walkable moves to the nearest tile that is both and keeps its edges walkable.
  const plaza = Array.from({ length: 8 }, (_, k) => {
    const a = (k * 45 * Math.PI) / 180;
    return { id: `plaza-${k * 45}`, x: Math.floor(cx + 8.8 * Math.cos(a)), y: Math.floor(cy + 8.8 * Math.sin(a)) };
  });
  const nodes = [
    ...plaza,
    { id: 'arena-gate', x: 27, y: 27 }, { id: 'arena-centre', x: cx, y: cy },
    { id: 'training', x: 10, y: 21 }, { id: 'merchants', x: 21, y: 10 }, { id: 'rest', x: 21, y: 34 },
    { id: 'gate', x: 38, y: 22 }, { id: 'exit', x: 45, y: 22 },
  ];
  const edges = [];
  for (let k = 0; k < 8; k += 1) edges.push([plaza[k].id, plaza[(k + 1) % 8].id]);
  edges.push(['plaza-45', 'arena-gate'], ['arena-gate', 'arena-centre'], ['plaza-180', 'training'], ['plaza-270', 'merchants'], ['plaza-90', 'rest'], ['plaza-0', 'gate'], ['gate', 'exit']);
  const graphTiles = placeGraph(b, nodes, edges, (x, y) => wornTile(x, y) || dist([x + 0.5, y + 0.5], [cx, cy]) <= FORECOURT_RADIUS || x > 42);

  // --- trees and bushes (the preview's explicit lists, `meadowGreenery`): each on the tile under its trunk. A piece whose
  // tile is taken, a station, an NPC post, worn ground or on the path graph, or within one tile of a station, or that would
  // hide a station, an NPC post, a crowd post, an animal point, the gate road or the spectators' band round the Arena, moves
  // to the first neighbour (in NEIGHBOURS' order) where none of that holds, or is left out.
  const stationList = b.zones.flatMap(z => z.stations);
  const stations = new Set(stationList.map(s => key(s.x, s.y)));
  const band = [];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const vertical = x + y - (cx + cy);
    const limit = vertical > 2 ? SPECTATOR_BAND_FRONT : SPECTATOR_BAND;
    if (!b.blocked[y][x] && vertical >= -BEHIND_THE_STANDS && dist([x + 0.5, y + 0.5], [cx, cy]) <= ARENA.radius + limit) band.push({ x, y });
  }
  const seen = [...stationList, ...npcPosts, ...CAMP_LIFE_LAYOUT.crowdPosts, ...CAMP_LIFE_LAYOUT.routes.flatMap(r => r.points), ...gateSeen, ...band];
  const reserved = new Set([...seen.map(s => key(s.x, s.y)), ...graphTiles]);
  const nearStation = (x, y) => [-1, 0, 1].some(dy => [-1, 0, 1].some(dx => stations.has(key(x + dx, y + dy))));
  const inside = (x, y) => x >= 3 && y >= 3 && x <= 42 && y <= 42;
  const free = (x, y) => b.inside(x, y) && !b.occupied[y][x] && !(b.blocked[y][x] && inside(x, y)) && !wornTile(x, y) && !reserved.has(key(x, y)) && !nearStation(x, y);
  const NEIGHBOURS = [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]];
  const shadows = [];
  for (const piece of greenery) {
    const [px, py] = screenTile(piece.x, piece.y);
    const at = NEIGHBOURS.map(([dx, dy]) => [px + dx, py + dy])
      .find(([x, y]) => free(x, y) && !seen.some(t => hidesTile(art, placed(piece.frame, x, y), t)));
    if (!at) continue;
    b.place(piece.frame, ...at);
    if (/^meadow-(tree|cypress)\//.test(piece.frame)) shadows.push({ frame: treeShadowFrame(piece.frame), x: at[0], y: at[1] });
  }

  // --- ground decals, in order: the forecourt (above), the yard, dusts and rings, the wildflowers, the steps, then the
  // shadows, the island's cliffs and the gate's bridge. A wildflower patch obeys the trees' tile rule (it hides no one); the
  // worn-ground pieces lie on the tile under their preview point (they are worn ground themselves).
  for (const d of [...groundDecals, { x: SPAR_RING[0], y: SPAR_RING[1], frame: 'meadow-ring' }]) {
    const [x, y] = screenTile(d.x, d.y);
    if (!/^meadow-flowers\//.test(d.frame)) { decals.push({ frame: d.frame, x, y }); continue; }
    const at = NEIGHBOURS.map(([dx, dy]) => [x + dx, y + dy]).find(([u, v]) => free(u, v));
    if (at) decals.push({ frame: d.frame, x: at[0], y: at[1] });
  }
  const order = f => (f === 'arena-forecourt' ? 0 : /^meadow-(yard|dust|ring)/.test(f) ? 1 : /^meadow-flowers/.test(f) ? 2 : 3);
  decals.sort((p, q) => order(p.frame) - order(q.frame));
  decals.push(...shadows);
  for (const bed of b.props.filter(p => /^bedroll-/.test(p.frame))) decals.push({ frame: 'meadow-cot-shadow', x: bed.x, y: bed.y });
  for (let t = 0; t < W; t += 1) decals.push({ frame: 'island-cliff-x', x: t, y: H - 1 });
  for (let t = 0; t < H; t += 1) decals.push({ frame: 'island-cliff-y', x: W - 1, y: t });
  decals.push({ frame: 'gate-bridge', x: 43, y: 21 });

  return b.build({ spawn: { x: 38, y: 22 }, arena: { centre: CAMP.arenaCentre, radius: ARENA.radius }, paths: { nodes, edges }, groundDecals: decals });
}

/**
 * Moves each path node that is not on `worn` ground or not walkable to the nearest tile that is both, such that its edges to
 * nodes already settled stay walkable (sampled as src/game/assets.ts checks them); returns every tile the graph crosses.
 */
function placeGraph(b, nodes, edges, worn) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const line = (p, q) => {
    const steps = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) * 4));
    return Array.from({ length: steps + 1 }, (_, i) => [Math.floor(p.x + 0.5 + ((q.x - p.x) * i) / steps), Math.floor(p.y + 0.5 + ((q.y - p.y) * i) / steps)]);
  };
  const open = (x, y) => b.inside(x, y) && !b.blocked[y][x];
  const settled = new Set();
  for (const n of nodes) {
    const links = edges.filter(e => e.includes(n.id)).map(e => byId.get(e[0] === n.id ? e[1] : e[0])).filter(m => settled.has(m.id));
    const fits = (x, y) => open(x, y) && worn(x, y) && links.every(m => line({ x, y }, m).every(([u, v]) => open(u, v)));
    if (!fits(n.x, n.y)) {
      let best = null;
      for (let y = 0; y < b.height; y += 1) for (let x = 0; x < b.width; x += 1) {
        const d = Math.hypot(x - n.x, y - n.y);
        if ((!best || d < best.d) && fits(x, y)) best = { x, y, d };
      }
      if (!best) throw new Error(`camp: no worn tile for path node ${n.id}`);
      Object.assign(n, { x: best.x, y: best.y });
    }
    settled.add(n.id);
  }
  const tiles = new Set(nodes.map(n => `${n.x},${n.y}`));
  for (const [a, z] of edges) for (const [x, y] of line(byId.get(a), byId.get(z))) tiles.add(`${x},${y}`);
  return tiles;
}

/** The third sparring ring, under its pair at (10, 22) and (11, 21): tile point (10.5, 21.5) (the plan's (12.5, 20.5), moved with the pair). */
const SPAR_RING = [(10.5 - 21.5) * 32, (10.5 + 21.5) * 16];
/**
 * The spectators' band round the Arena, as src/game/tournament-camp.ts `spectatorSpots` draws it: tiles beyond the wall
 * (`SPECTATOR_BAND`; `SPECTATOR_BAND_FRONT` in front of the Arena), none behind the back stands (`BEHIND_THE_STANDS`).
 */
const SPECTATOR_BAND = 5.6;
const SPECTATOR_BAND_FRONT = 6.6;
const BEHIND_THE_STANDS = 3;
/** The paved forecourt round the Arena (`arena-forecourt`: the preview's 352 × 176 px oval, 352 / (32 √2) tiles). */
const FORECOURT_RADIUS = 352 / (32 * Math.SQRT2);

// Optional artwork lives beside the base map layout. It never changes the map's
// ground, lights, station allocations, graph or walkability.
// The Meadow camp (2.0.4) moves the tree and the snow onto grass clear of its paths and ground decals: each piece that stood on
// a tile with more than one worn corner or a worn centre, or over a decal's pixels, moved to the nearest tile that is free,
// grass and clear of every decal (tests/assets/camp-scenery.test.ts; a tie goes to the first tile in row order). The banks
// stood on paths at (27, 31) and (22, 34) and over wildflowers at (13, 28) and (35, 29); the wide patch stood on a path at
// (31, 29). The tree, first moved off the water carrier's new post (13, 26), stood on a path and over the spar ring at
// (15, 26); it also stands in clear view, with no building or tree drawn over it, and hides no station, post or animal
// point, so it went to (21, 32) by the campfire: the nearer grass tiles stand behind a pavilion, a bush or the Arena wall,
// or would hide the rabbit's loop. The small patch moved off a spectator spot at (15, 28).
const CHRISTMAS_PLACEMENTS = [
  { frame: 'christmas-tree', x: 21, y: 32 },
  { frame: 'christmas-snow-bank-ne', x: 13, y: 27 },
  { frame: 'christmas-snow-bank-ne', x: 26, y: 31 },
  { frame: 'christmas-snow-bank-se', x: 22, y: 33 },
  { frame: 'christmas-snow-bank-se', x: 34, y: 29 },
  { frame: 'christmas-snow-patch-small', x: 14, y: 28 },
  { frame: 'christmas-snow-patch-wide', x: 30, y: 31 },
  { frame: 'christmas-lights-ne', x: 3, y: 17, host: 'palisade-y' },
  { frame: 'christmas-lights-ne', x: 3, y: 22, host: 'palisade-y' },
  // The near side is a low rail in the Meadow camp (2.0.4): the far palisade along y 3 hosts these two.
  { frame: 'christmas-lights-se', x: 13, y: 3, host: 'palisade-x' },
  { frame: 'christmas-wreath-ne', x: 3, y: 20, host: 'palisade-y' },
  { frame: 'christmas-wreath-se', x: 26, y: 3, host: 'palisade-x' },
];

export function campChristmasProps(map, propMeta) {
  return CHRISTMAS_PLACEMENTS.map(({ frame, x, y, host }) => {
    const { footprint: { w, d }, sortY, layer, occludes, walkable } = propMeta[frame];
    const fence = map.props.find(prop => prop.x === x && prop.y === y && prop.frame === host);
    if (host && !fence) throw new Error(`Missing Christmas decoration host ${host} at ${x},${y}`);
    return { id: `${frame}@${x},${y}`, frame, x, y, w, d, sortY: fence?.sortY ?? sortY, layer, occludes, walkable };
  });
}

// These four-cell loops start at their rest points. Posts sit beyond the player
// spectator band (Arena radius + 2.6 in src/game/tournament-camp.ts).
export const CAMP_LIFE_LAYOUT = {
  routes: [
    { id: 'cat', points: [[24, 32], [24, 31], [25, 31], [25, 32]] },
    // The Meadow camp (2.0.4): the spectators' wider band round the Arena takes (30, 32), (29, 32), (33, 28) and (34, 28); the
    // dog's and the bird's loops moved two tiles, south-east and east.
    { id: 'dog', points: [[31, 33], [32, 33], [32, 34], [31, 34]] },
    // The Meadow camp (2.0.4) puts a sparring pair and its ring at (11, 25) and (12, 24); the rabbit's loop moved west,
    // beside the practice line.
    { id: 'rabbit', points: [[6, 23], [6, 24], [7, 24], [7, 23]] },
    { id: 'bird', points: [[35, 27], [35, 28], [36, 28], [36, 27]] },
  ].map(({ id, points }, priority) => ({ id, priority, points: points.map(([x, y]) => ({ x, y })) })),
  // The Meadow camp (2.0.4): a pavilion hides (14, 28), which moved two tiles to (14, 26); the Arena's back stands hide every
  // tile within two of (14, 19) and (15, 16), which moved to the nearest tiles no art hides, (11, 19) and (14, 13); the
  // spectators' wider band takes (29, 15), which moved one tile to (28, 14).
  crowdPosts: [[14, 26], [11, 19], [14, 13], [28, 14]].map(([x, y]) => ({ x, y, facing: faceToward([x, y], CAMP.arenaCentre) })),
  crowdNpcIds: ['water-carrier', 'healer', 'cook', 'porter', 'armorer'],
};

const ROUTES = {
  woodland: [[3, 11], [8, 7], [14, 12], [20, 9], [26, 14], [32, 9], [38, 12], [42, 10]],
  outpost: [[3, 10], [9, 13], [15, 8], [21, 12], [27, 7], [33, 12], [39, 9], [42, 11]],
  mountain: [[3, 12], [9, 8], [14, 13], [21, 9], [27, 13], [33, 8], [38, 12], [42, 9]],
};

const SCATTER = {
  woodland: { dense: ['tree-oak/0', 'tree-oak/1', 'tree-oak/2', 'tree-pine/0', 'tree-pine/1'], light: ['bush/0', 'bush/1', 'log', 'mushrooms', 'rock-small', 'rock-large', 'flowers'], density: 0.34 },
  outpost: { dense: ['ruin-wall-x/0', 'ruin-wall-x/1', 'ruin-wall-y/0', 'ruin-wall-y/1', 'pillar/0', 'pillar/1', 'dead-tree'], light: ['rubble/0', 'rubble/1', 'crate', 'barrel', 'rock-small', 'bush/0', 'torn-banner'], density: 0.22 },
  mountain: { dense: ['pine-snow/0', 'pine-snow/1', 'spire/0', 'spire/1', 'boulder/0', 'dead-tree'], light: ['boulder/1', 'rock-small', 'crystal', 'bones'], density: 0.26 },
};

export function buildExpedition(id, propMeta) {
  if (PVE_LAYOUTS[id]) return buildPveExpedition(id, propMeta);
  const W = 46;
  const H = 22;
  const b = new MapBuilder(id, W, H, id, id, propMeta);
  const rand = createRandom(hashSeed(`${id}/layout`));
  const route = ROUTES[id];
  const nearRoute = (x, y, r) => route.slice(1).some((q, i) => segDist([x, y], route[i], q) < r);
  // ground: route uses the top material except on the mountain, where the path is bare rock in snow
  if (id === 'mountain') b.paintVertices((x, y) => !nearRoute(x, y, 1.7) && ((x * 7 + y * 13) % 11 !== 0));
  else b.paintVertices((x, y) => nearRoute(x, y, 1.6));
  if (id === 'outpost') b.paintVertices((x, y) => dist([x, y], [24, 10]) < 4 || dist([x, y], [36, 10]) < 3.2);

  // Spread encounters evenly between the entry and exit.
  const segLens = route.slice(1).map((q, i) => dist(route[i], q));
  const total = segLens.reduce((s, l) => s + l, 0);
  const pointAt = f => {
    let left = f * total;
    for (let i = 0; i < segLens.length; i += 1) {
      if (left <= segLens[i]) { const t = left / segLens[i]; return [route[i][0] + (route[i + 1][0] - route[i][0]) * t, route[i][1] + (route[i + 1][1] - route[i][1]) * t]; }
      left -= segLens[i];
    }
    return route[route.length - 1];
  };
  const creatures = ENCOUNTER_CREATURES[id];
  const encounters = creatures.map((creature, i) => {
    const index = i + 1;
    const [px, py] = pointAt(index / (creatures.length + 1)).map(Math.floor);
    return { index, x: px, y: py, enemyX: px + 1, enemyY: py - 1, facing: 'se', enemyFacing: 'sw', creature };
  });
  const safePoint = (() => {
    const offsets = [];
    for (let r = 3; r <= 6; r += 1) for (const [dx, dy] of [[0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [1, 0], [-1, 0]]) offsets.push([dx * r, dy * r]);
    for (const [dx, dy] of offsets) {
      const sx = route[0][0] + dx;
      const sy = route[0][1] + dy;
      const tiles = [[sx, sy], [sx + 1, sy + 1], [sx - 2, sy - 1], [sx - 1, sy - 1], [sx - 2, sy], [sx - 1, sy]];
      if (tiles.every(([x, y]) => x >= 1 && y >= 1 && x < W - 1 && y < H - 1 && !nearRoute(x, y, 1.9)) && !nearRoute(sx, sy, 2.2)) return { x: sx, y: sy };
    }
    throw new Error(`${id}: no safe point near the route start`);
  })();
  const searchFractions = creatures.length === 4 ? [.1, .3, .5, .7, .9] : [.12, .37, .62, .88];
  const searchSpots = searchFractions.map((f, i) => {
    const [px, py] = pointAt(f);
    return { x: Math.floor(px) + (i % 2 ? 1 : -1), y: Math.floor(py) + (i % 2 ? -1 : 1) };
  });
  const keepClear = (x, y) => nearRoute(x, y, 2.4)
    || encounters.some(e => dist([x, y], [e.x, e.y]) < 3)
    || dist([x, y], [safePoint.x - 0.5, safePoint.y]) < 3.2
    || searchSpots.some(s => dist([x, y], [s.x, s.y]) < 1.5);
  b.place('tent-small', safePoint.x - 2, safePoint.y - 1);
  b.place('campfire/0', safePoint.x + 1, safePoint.y + 1, { animation: 'campfire' });
  const { dense, light, density } = SCATTER[id];
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    if (keepClear(x, y)) continue;
    const edge = y < 2 || y > H - 3 || x < 1 || x > W - 2;
    const roll = rand.next();
    if (roll < density + (edge ? 0.35 : 0)) b.tryPlace(rand.pick(dense), x, y);
    else if (roll < density + 0.16) b.tryPlace(rand.pick(light), x, y);
  }
  const nodes = route.map(([x, y], i) => ({ id: `route-${i}`, x, y }));
  const edges = route.slice(1).map((_, i) => [`route-${i}`, `route-${i + 1}`]);
  return b.build({
    spawn: { x: route[0][0], y: route[0][1] },
    paths: { nodes, edges },
    expedition: {
      start: { x: route[0][0], y: route[0][1] },
      end: { x: route[route.length - 1][0], y: route[route.length - 1][1] },
      route: route.map(([x, y]) => ({ x, y })),
      encounters, searchSpots, safePoint,
    },
  });
}

function routeDistance(route) {
  const segments = route.slice(1).map((point, i) => [route[i], point]);
  return (x, y) => Math.min(...segments.map(([a, b]) => segDist([x, y], a, b)));
}

function middleOf(leg) {
  const lengths = leg.slice(1).map((point, i) => dist(leg[i], point));
  let left = lengths.reduce((sum, length) => sum + length, 0) / 2;
  for (const [i, length] of lengths.entries()) {
    if (left <= length) {
      const [a, b] = [leg[i], leg[i + 1]];
      return a.map((start, axis) => Math.round(start + (b[axis] - start) * left / length));
    }
    left -= length;
  }
  throw new Error('A PvE journey leg needs two distinct waypoints');
}

function buildPveExpedition(id, propMeta) {
  const { size: [width, height], safe, route, fights, open, surface, landmarks, scatter } = PVE_LAYOUTS[id];
  const b = new MapBuilder(id, width, height, id, id, propMeta);
  const rand = createRandom(hashSeed(`${id}/layout`));
  const routeGap = routeDistance(route);
  const safeGap = routeDistance([route[0], safe]);
  const fightTiles = fights.map(i => route[i]);
  const stops = [0, ...fights, route.length - 1];
  const searches = stops.slice(1).map((end, i) => middleOf(route.slice(stops[i], end + 1)));
  // Party dungeons offset their fighters from the two anchors at every encounter.
  const roomRadius = fights.length === 4 && id !== 'deep' ? 3.25 : 2.35;
  const fightGap = (x, y) => Math.min(...fightTiles.map(point => dist([x, y], point)));
  const searchGap = (x, y) => Math.min(...searches.map(point => dist([x, y], point)));
  const standing = (x, y, gap) => gap < 1.5 || fightGap(x, y) < roomRadius || searchGap(x, y) < 1.6
    || safeGap(x, y) < 1.5 || dist([x, y], safe) < 2.5;
  const reserved = (x, y) => routeGap(x, y) < 1.25 || fightGap(x, y) < roomRadius || searchGap(x, y) < 1.6
    || safeGap(x, y) < 1.25 || dist([x, y], safe) < 2;
  const terrain = (x, y) => surface(x, y, routeGap(x - 0.5, y - 0.5));
  b.paintVertices((x, y) => terrain(x, y)[1]);

  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const gap = routeGap(x, y);
    if (!standing(x, y, gap) && !open(x, y, gap)) b.block(x, y);
  }

  const [safeX, safeY] = safe;
  b.place('tent-small', safeX - 2, safeY - 1);
  b.place('campfire/0', safeX + 1, safeY + 1, { animation: 'campfire' });
  const place = (frame, x, y, paintedLandmark = false) => {
    const { footprint: { w, d }, walkable } = propMeta[frame];
    if (!walkable) {
      for (let dy = 0; dy < d; dy += 1) for (let dx = 0; dx < w; dx += 1) {
        if (reserved(x + dx, y + dy)) return false;
      }
    }
    return b.tryPlace(frame, x, y, { allowBlocked: paintedLandmark || !walkable });
  };
  for (const [frame, x, y] of landmarks) {
    if (!place(frame, x, y, true)) throw new Error(`${id}: ${frame} at ${x},${y} conflicts with the layout`);
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const gap = routeGap(x, y);
    if (gap < 2.5 || fightGap(x, y) < roomRadius + 1 || searchGap(x, y) < 2 || dist([x, y], safe) < 3.5) continue;
    const [density, frames] = scatter(x, y, gap);
    if (rand.chance(density)) place(rand.pick(frames), x, y);
  }

  const point = ([x, y]) => ({ x, y });
  const points = route.map(point);
  const nodes = points.map((tile, index) => ({ id: `route-${index}`, ...tile }));
  const edges = nodes.slice(1).map((node, index) => [nodes[index].id, node.id]);
  const encounters = PVE_THEMES[id].rooms.map((creature, i) => {
    const [x, y] = fightTiles[i];
    return { index: i + 1, x, y, enemyX: x + 1, enemyY: y - 1, facing: 'se', enemyFacing: 'sw', creature: artId(creature) };
  });
  return b.build({
    spawn: points[0], paths: { nodes, edges },
    expedition: { start: points[0], end: points.at(-1), route: points, encounters, searchSpots: searches.map(point), safePoint: point(safe) },
  }, (x, y) => terrain(x + 0.5, y + 0.5)[0]);
}

export const MAP_IDS = ['camp', 'woodland', 'outpost', 'mountain', ...Object.keys(PVE_THEMES)];
export { TILESETS };
