// 64x32 isometric ground tiles. Each environment blends a base and a top material with
// corner-based autotiles (N=1, E=2, S=4, W=8 set when that corner is the top material).
// Boundary noise vanishes on tile edges, so neighbouring tiles always meet seamlessly.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createPixelContext, toPropCanvas } from '../tools/pixel-context.mjs';
import { createRandom, hashSeed } from '../tools/random.mjs';
import { PVE_THEMES } from './pve30.mjs';

export const TILE_W = 64;
export const TILE_H = 32;

/** Inclusive x-range of diamond row y for a 64x32 tile whose north vertex is (32, 0). */
export function diamondRow(y) {
  const k = Math.min(y, TILE_H - 1 - y);
  return [31 - 2 * k, 32 + 2 * k];
}

/** Flat base colour plus sparse texture marks: [colour, chance, length] dashes run along the 2:1 iso axis. */
const MATERIALS = {
  grass: { base: 'grass2', marks: [['grass1', 0.05, 2], ['grass3', 0.05, 1], ['grass3', 0.012, 2]] },
  sand: { base: 'sand2', marks: [['sand1', 0.05, 2], ['sand3', 0.05, 1], ['sand3', 0.01, 3]] },
  forest: { base: 'grass3', marks: [['grass2', 0.05, 2], ['grass4', 0.05, 1], ['leaf1', 0.02, 2]] },
  dirt: { base: 'sand3', marks: [['sand2', 0.05, 2], ['sand4', 0.06, 1], ['wood3', 0.01, 2]] },
  dry: { base: 'sand3', marks: [['sand2', 0.04, 2], ['sand4', 0.05, 1], ['sand4', 0.015, 4]] },
  flagstone: null,
  rock: { base: 'stone2', marks: [['stone1', 0.04, 2], ['stone3', 0.05, 1], ['stone3', 0.015, 3]] },
  snow: { base: 'snow1', marks: [['white', 0.05, 2], ['snow2', 0.04, 1], ['snow2', 0.01, 3]] },
  riverbed: { base: 'teal3', marks: [['water1', 0.035, 4], ['teal2', 0.05, 3], ['water3', 0.045, 3]] },
  embers: { base: 'stone5', marks: [['crimson4', 0.06, 3], ['fire4', 0.025, 2], ['fire2', 0.008, 1]] },
  glass: { base: 'steel4', marks: [['stone4', 0.05, 2], ['water2', 0.02, 1], ['water1', 0.009, 3]] },
  sunstone: { base: 'sand4', marks: [['sand1', 0.04, 2], ['sand3', 0.07, 2], ['gold3', 0.015, 2]] },
  basalt: { base: 'shadow', marks: [['violet2', 0.055, 2], ['teal3', 0.02, 1], ['stone4', 0.07, 3]] },
  'reed-bank': { base: 'grass4', marks: [['grass3', 0.052, 3], ['leaf3', 0.08, 4], ['sand4', 0.025, 2]] },
  'silt-shingle': { base: 'sand3', marks: [['sand1', 0.07, 4], ['stone2', 0.06, 3], ['sand4', 0.04, 1]] },
  'river-current': { base: 'water3', marks: [['teal2', 0.035, 6], ['water2', 0.052, 8], ['water1', 0.008, 5]] },
  shallows: { base: 'teal2', marks: [['teal1', 0.065, 4], ['water1', 0.021, 3], ['sand2', 0.025, 2]] },
  'cinder-dust': { base: 'skin3', marks: [['sand3', 0.09, 4], ['wood3', 0.07, 5], ['fire3', 0.014, 2]] },
  'magma-crack': { base: 'crimson4', marks: [['fire4', 0.06, 7], ['fire3', 0.018, 5], ['fire2', 0.007, 4]] },
  'glass-ledge': { base: 'steel3', marks: [['steel2', 0.065, 4], ['steel4', 0.085, 5], ['water1', 0.025, 3]] },
  'glass-drop': { base: 'gray4', marks: [['steel4', 0.08, 5], ['water3', 0.07, 3], ['shadow', 0.095, 6]] },
  'sun-trail': { base: 'sand1', marks: [['gold1', 0.09, 3], ['sand3', 0.08, 4], ['wood2', 0.028, 2]] },
  'sun-crown': { base: 'stone1', marks: [['gold1', 0.06, 4], ['sand3', 0.04, 5], ['stone3', 0.04, 3]] },
  slag: { base: 'crimson4', marks: [['stone5', 0.13, 5], ['outline', 0.085, 4], ['fire4', 0.025, 4]] },
  cloud: { base: 'sky1', marks: [['snow1', 0.054, 8], ['water1', 0.08, 9], ['snow2', 0.058, 12]] },
  'echo-fissure': { base: 'water3', marks: [['water2', 0.04, 4], ['violet2', 0.1, 6], ['shadow', 0.08, 6]] },
  'cistern-paving': null,
  'foundry-paving': null,
  'bastion-paving': null,
  'vault-paving': null,
};

const EDGE = { sand: 'sand3', grass: 'grass3', forest: 'grass4', dirt: 'sand4', flagstone: 'stone4', dry: 'sand4', rock: 'stone4', snow: 'snow2',
  riverbed: 'teal4', embers: 'crimson4', glass: 'steel3', sunstone: 'gold3', basalt: 'outline',
  'silt-shingle': 'sand4', shallows: 'water2', 'cinder-dust': 'wood3', 'glass-ledge': 'steel4', 'sun-trail': 'gold3', 'sun-crown': 'sand4',
  'cistern-paving': 'teal4', 'foundry-paving': 'outline', 'bastion-paving': 'steel4', 'vault-paving': 'violet2' };

const PAVING = {
  flagstone: ['stone2', 'stone1', 'stone3', 'stone4'],
  'cistern-paving': ['steel3', 'steel2', 'teal3', 'teal4'],
  'foundry-paving': ['stone3', 'stone2', 'wood3', 'stone5'],
  'bastion-paving': ['stone1', 'steel1', 'steel3', 'steel4'],
  'vault-paving': ['steel4', 'gray3', 'violet2', 'outline'],
};

const LOCAL_TILESETS = {
  'slatewater-ford': { 'ford-channel': { base: 'river-current', top: 'shallows' } },
  'cinderstep-pass': { 'pass-fissure': { base: 'magma-crack', top: 'cinder-dust' } },
  'stormglass-ridge': { 'ridge-drop': { base: 'glass-drop', top: 'glass-ledge' } },
  'sunbreak-summit': { 'summit-crown': { base: 'sunstone', top: 'sun-crown' } },
  deep: {
    'deep-flood': { base: 'riverbed', top: 'cistern-paving' },
    'deep-ember': { base: 'magma-crack', top: 'foundry-paving' },
    'deep-echo': { base: 'echo-fissure', top: 'glass-ledge' },
    'deep-vault': { base: 'basalt', top: 'vault-paving' },
  },
};

export const TILESETS = {
  camp: { base: 'grass', top: 'sand' },
  woodland: { base: 'forest', top: 'dirt' },
  outpost: { base: 'dry', top: 'flagstone' },
  mountain: { base: 'rock', top: 'snow' },
  ...Object.fromEntries(Object.entries(PVE_THEMES).filter(([, theme]) => theme.ground)
    .map(([id, { ground, path }]) => [id, { base: ground, top: path }])),
  ...Object.assign({}, ...Object.values(LOCAL_TILESETS)),
};

function flagstone(x, y, [slab, light, edge, mortar]) {
  // Iso-aligned slabs, two per tile edge, with offset rows; mortar lines in stone4.
  const u = ((x + 0.5 - 32) / 32 + (y + 0.5) / 16) / 2;
  const v = ((y + 0.5) / 16 - (x + 0.5 - 32) / 32) / 2;
  const su = u * 2;
  const row = Math.floor(su);
  const sv = v * 2 + (row % 2) * 0.5;
  const fu = su - row;
  const fv = sv - Math.floor(sv);
  if (fu < 0.08 || fv < 0.07) return mortar;
  if (fu > 0.9 || fv > 0.92) return edge;
  return (row + Math.floor(sv)) % 3 === 0 ? light : slab;
}

export function valueNoise(seed) {
  const grid = new Map();
  const r = createRandom(seed);
  const at = (i, j) => { const k = `${i},${j}`; if (!grid.has(k)) grid.set(k, r.next() * 2 - 1); return grid.get(k); };
  return (x, y) => {
    const gx = x / 6;
    const gy = y / 4;
    const i = Math.floor(gx);
    const j = Math.floor(gy);
    const fx = gx - i;
    const fy = gy - j;
    const top = at(i, j) * (1 - fx) + at(i + 1, j) * fx;
    const bot = at(i, j + 1) * (1 - fx) + at(i + 1, j + 1) * fx;
    return top * (1 - fy) + bot * fy;
  };
}

/** Paint one autotile. mask bits: N=1, E=2, S=4, W=8 (corner uses the top material). The camp's is the Meadow tile. */
export function renderTile(setId, mask, variant) {
  return setId === 'camp' ? renderMeadowCampTile(mask, variant) : paintTile(setId, mask, variant);
}

/**
 * The camp's grass-and-sand tile before the Meadow camp (2.0.4), unchanged: the fitting room's camp backdrop keeps today's
 * look (Meadow Task 5 ruling), so it still paints its camp view with these.
 */
export function renderTodayCampTile(mask, variant) {
  return paintTile('camp', mask, variant);
}

/** The blend weight of the top material at a tile pixel: the corners' bilinear mix plus edge-free noise (0 on every edge). */
export function cornerWeight(mask, noise, x, y) {
  const px = x + 0.5;
  const py = y + 0.5;
  const u = Math.min(1, Math.max(0, ((px - 32) / 32 + py / 16) / 2));
  const v = Math.min(1, Math.max(0, (py / 16 - (px - 32) / 32) / 2));
  const corner = bit => ((mask & bit) ? 1 : 0);
  const w = corner(1) * (1 - u) * (1 - v) + corner(2) * u * (1 - v) + corner(4) * u * v + corner(8) * (1 - u) * v;
  return w + Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * noise(x, y) * 0.55;
}

// Meadow camp ground (2.0.4, Task 6), in the colours of Codex's approved Meadow preview, 20 Dec 2026
// (`.superpowers/design/camp-meadow/paint.js` `landscape` and `meadow.js` `meadowGround`). The grass is the meadow
// gradient's middle stops with `landscape`'s tuft colours and shapes (a 1–5 px dash, every third with a blade and a dot);
// the worn ground is `meadowGround`'s path rings, from the grass inward `#afb361`, `#c5ac62`, the edge `#d8ac6e` and the
// core `#e1b27a`, with its speckles. A tile cannot know its place on the map, so the gradient's light and shade across the
// whole island is not repeated here. The ring bands follow the corner weight, which is the same on both sides of every tile
// edge, so neighbouring tiles meet seamlessly. Painted through the pixel context and snapped to the palette (toPropCanvas).
const MEADOW_GRASS = ['#95b864', '#a9c66d', '#82aa55'];
const MEADOW_TUFTS = ['#eae67862', '#4f813c86', '#baef7761', '#fff0a44d', '#37653478', '#42724480'];
/** The worn-ground rings by corner weight: [weight above which, colour], the core first. */
const MEADOW_RINGS = [[0.66, '#e1b27a'], [0.5, '#d8ac6e'], [0.42, '#c5ac62'], [0.34, '#afb361']];
const MEADOW_SPECKS = ['#ca8a513b', '#dc935022', '#ffdc951c', '#fff0b432'];
const MEADOW_GRIT = ['#b5754542', '#ffdd9569', '#ffd59268'];

function renderMeadowCampTile(mask, variant) {
  const rand = createRandom(hashSeed(`camp/${mask}/${variant}`));
  const noise = valueNoise(hashSeed(`camp/noise/${mask}/${variant}`));
  const g = createPixelContext(TILE_W, TILE_H);
  const weight = new Float32Array(TILE_W * TILE_H);
  const inside = (x, y) => y >= 0 && y < TILE_H && x >= diamondRow(y)[0] && x <= diamondRow(y)[1];
  const isDirt = (x, y) => weight[y * TILE_W + x] > 0.5;
  for (let y = 0; y < TILE_H; y += 1) {
    const [x0, x1] = diamondRow(y);
    for (let x = x0; x <= x1; x += 1) {
      const w = mask === 15 ? 1 : mask === 0 ? 0 : cornerWeight(mask, noise, x, y);
      weight[y * TILE_W + x] = w;
      const ring = MEADOW_RINGS.find(([edge]) => w > edge);
      g.fillStyle = ring ? ring[1] : MEADOW_GRASS[0];
      g.fillRect(x, y, 1, 1);
    }
  }
  // Light and shade in the grass from the gradient's neighbouring stops, then the tufts; speckles and grit on worn ground.
  const marks = rand.int(18, 26);
  for (let i = 0; i < marks; i += 1) {
    const y = rand.int(1, TILE_H - 2);
    const [x0, x1] = diamondRow(y);
    const x = rand.int(x0 + 1, x1 - 1);
    if (isDirt(x, y)) {
      g.fillStyle = rand.pick(MEADOW_SPECKS);
      g.fillRect(x, y, rand.int(1, 5), rand.int(1, 2));
      g.fillStyle = rand.pick(MEADOW_GRIT);
      g.fillRect(x, y - 1, rand.int(1, 3), 1);
    } else if (weight[y * TILE_W + x] <= 0.34) {
      if (i % 4 === 0) { g.fillStyle = rand.pick(MEADOW_GRASS.slice(1)); g.fillRect(x, y, rand.int(2, 6), 1); continue; }
      g.fillStyle = rand.pick(MEADOW_TUFTS);
      g.fillRect(x, y, rand.int(1, 5), 1);
      if (i % 3 === 0) { g.fillRect(x - 1, y - rand.int(1, 3), 1, 1); g.fillRect(x + 2, y - 1, 1, 1); }
    }
  }
  const c = toPropCanvas(g);
  // Nothing outside the diamond, and no mark across the worn ground's edge.
  for (let y = 0; y < TILE_H; y += 1) for (let x = 0; x < TILE_W; x += 1) if (!inside(x, y)) c.data.fill(0, (y * TILE_W + x) * 4, (y * TILE_W + x) * 4 + 4);
  return c;
}

function paintTile(setId, mask, variant) {
  const { base, top } = TILESETS[setId];
  const c = new PixelCanvas(TILE_W, TILE_H);
  const rand = createRandom(hashSeed(`${setId}/${mask}/${variant}`));
  const noise = valueNoise(hashSeed(`${setId}/noise/${mask}/${variant}`));
  const corner = bit => ((mask & bit) ? 1 : 0);
  const isTop = new Uint8Array(TILE_W * TILE_H);
  for (let y = 0; y < TILE_H; y += 1) {
    const [x0, x1] = diamondRow(y);
    for (let x = x0; x <= x1; x += 1) {
      const px = x + 0.5;
      const py = y + 0.5;
      const u = Math.min(1, Math.max(0, ((px - 32) / 32 + py / 16) / 2));
      const v = Math.min(1, Math.max(0, (py / 16 - (px - 32) / 32) / 2));
      const w = corner(1) * (1 - u) * (1 - v) + corner(2) * u * (1 - v) + corner(4) * u * v + corner(8) * (1 - u) * v;
      const n = Math.sin(u * Math.PI) * Math.sin(v * Math.PI) * noise(x, y) * 0.55;
      isTop[y * TILE_W + x] = mask === 15 || (mask !== 0 && w + n > 0.5) ? 1 : 0;
    }
  }
  const paintMat = (mat, x, y) => (PAVING[mat] ? flagstone(x, y, PAVING[mat]) : MATERIALS[mat].base);
  for (let y = 0; y < TILE_H; y += 1) {
    const [x0, x1] = diamondRow(y);
    for (let x = x0; x <= x1; x += 1) {
      const topHere = isTop[y * TILE_W + x] === 1;
      const inRow = (xx, yy) => yy >= 0 && yy < TILE_H && xx >= diamondRow(yy)[0] && xx <= diamondRow(yy)[1];
      const neighbourBase = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => inRow(x + dx, y + dy) && !isTop[(y + dy) * TILE_W + x + dx]);
      if (topHere) c.set(x, y, neighbourBase ? EDGE[top] : paintMat(top, x, y));
      else c.set(x, y, paintMat(base, x, y));
    }
  }
  // Sparse texture marks: short dashes along the iso axis (2px across, 1px down).
  const matAt = (x, y) => (isTop[y * TILE_W + x] ? top : base);
  const inside = (x, y) => y >= 0 && y < TILE_H && x >= diamondRow(y)[0] && x <= diamondRow(y)[1];
  for (let y = 0; y < TILE_H; y += 1) {
    const [x0, x1] = diamondRow(y);
    for (let x = x0; x <= x1; x += 1) {
      const mat = matAt(x, y);
      if (PAVING[mat]) continue;
      const roll = rand.next();
      let acc = 0;
      for (const [colour, chance, length] of MATERIALS[mat].marks) {
        acc += chance;
        if (roll < acc) {
          for (let k = 0; k < length; k += 1) {
            const xx = x + k;
            if (inside(xx, y) && matAt(xx, y) === mat && c.get(xx, y) === MATERIALS[mat].base) c.set(xx, y, colour);
          }
          break;
        }
      }
    }
  }
  // A few larger details: grass tufts, flowers, pebbles, cracks.
  const details = rand.int(1, 3);
  for (let i = 0; i < details; i += 1) {
    const y = rand.int(7, TILE_H - 8);
    const [x0, x1] = diamondRow(y);
    const x = rand.int(x0 + 8, x1 - 8);
    const mat = matAt(x, y);
    if (mat === 'grass' || mat === 'forest') {
      const hi = mat === 'grass' ? 'grass1' : 'grass2';
      const lo = mat === 'grass' ? 'grass3' : 'grass4';
      c.set(x, y - 1, hi); c.set(x - 1, y, hi); c.set(x + 1, y, hi); c.set(x - 2, y + 1, lo); c.set(x, y + 1, lo); c.set(x + 2, y + 1, lo);
      if (rand.chance(0.25)) c.set(x + 3, y - 1, rand.pick(['fire2', 'white', 'violet1']));
    } else if (mat === 'sand' || mat === 'dirt' || mat === 'dry') {
      c.set(x, y, 'stone2'); c.set(x + 1, y, 'stone2'); c.set(x, y + 1, 'stone3'); c.set(x + 1, y + 1, 'stone4');
    } else if (mat === 'rock') {
      c.set(x, y, 'stone4'); c.set(x + 1, y, 'stone4'); c.set(x + 2, y + 1, 'stone4'); c.set(x + 3, y + 1, 'stone3');
    } else if (mat === 'snow') {
      c.set(x, y, 'snow2'); c.set(x + 1, y, 'snow3');
    }
  }
  return c;
}

export const TILE_VARIANTS = 2;
export const PURE_VARIANTS = 4;

/** All tiles of a set: 16 masks x variants (pure base/top tiles get extra variety). */
export function renderTileset(setId) {
  const frames = [];
  for (let mask = 0; mask < 16; mask += 1) {
    const count = mask === 0 || mask === 15 ? PURE_VARIANTS : TILE_VARIANTS;
    for (let v = 0; v < count; v += 1) frames.push({ name: `${setId}/${mask}/${v}`, canvas: renderTile(setId, mask, v), anchorX: 32, anchorY: 0 });
  }
  return frames;
}

export function tileVariants(mask) {
  return mask === 0 || mask === 15 ? PURE_VARIANTS : TILE_VARIANTS;
}

export function renderMapTiles(id) {
  const local = Object.keys(LOCAL_TILESETS[id] ?? {});
  return (TILESETS[id] ? [id, ...local] : local).flatMap(renderTileset);
}
