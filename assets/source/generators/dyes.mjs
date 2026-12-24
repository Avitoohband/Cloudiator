// The 15 Dec fitting-room paint recipes. Four plate stops, four fabric stops,
// three trim stops. A fixed ink (e.g. a gem or a bowstring) has no channel.
import { PixelCanvas } from '../tools/canvas.mjs';
import { PALETTE } from '../tools/palette.mjs';
import { costumeShields, COSTUME_SHIELDS, gearPainters, GEAR } from './gear.mjs';
import { GENERIC_HANDS } from './skin-equipment.mjs';
import { MATERIALS } from './gear-inks.mjs';
import { lerp, limbShapes } from './rig.mjs';

const recipes = {
  Bronze:   'sand1 wood1 leather2 leather3 gold1 sand3 wood3 wood4 gold1 sand2 sand4',
  Silver:   'white steel2 steel3 steel4 snow2 snow3 gray4 shadow white gray1 gray3',
  White:    'white snow1 snow2 snow3 steel1 steel2 steel3 gray4 gold1 gold2 gold3',
  Black:    'steel3 gray4 shadow outline gray2 gray4 shadow outline gold1 gold2 gold3',
  Blue:     'water1 water2 water3 teal4 snow1 water1 water3 shadow steel1 steel2 steel3',
  Platinum: 'white snow2 snow3 steel4 water1 teal1 teal3 teal4 snow1 water1 teal3',
  Gold:     'fire1 gold1 gold2 gold3 fire2 fire3 crimson3 crimson4 canvas1 sand1 sand4',
  Crimson:  'skin1 crimson1 crimson2 crimson4 fire2 fire4 crimson3 crimson4 gold1 gold2 gold3',
  Jade:     'grass1 teal1 teal3 teal4 grass1 grass2 grass4 leaf3 gold1 gold2 gold3',
  Violet:   'snow2 violet1 violet2 shadow snow2 violet1 violet2 shadow gold1 gold2 gold3',
  Emerald:  'grass1 grass2 grass4 leaf3 gold1 grass1 leaf1 leaf3 gold1 gold2 gold3',
};
const channels = values => Object.fromEntries([...MATERIALS].map((key, i) => [key, values[i]]));
const dyes = Object.fromEntries(Object.entries(recipes).map(([name, code]) => {
  const id = name.toLowerCase();
  const colors = channels(code.split(' ').map(key => PALETTE[key]));
  return [id, { name, swatch: colors.m, colors, icon: 'dye-' + id }];
}));
const packs = Object.fromEntries([
  ['Metals', 'bronze silver gold'],
  ['Royal', 'platinum crimson violet'],
  ['Nature', 'jade emerald blue'],
  ['Night and day', 'black white silver'],
].map(([name, colors]) => {
  const id = name.toLowerCase().replaceAll(' ', '-');
  return [id, { name, dyes: colors.split(' '), icon: 'dye-pack-' + id }];
}));

// Older boot ids have no sprite of their own. Follow the actual feet and shins,
// independent of the coat, so mixed sets work too. Original keeps the old feet.
function boots(heavy) {
  return ctx => {
    if (ctx.pose.face === 'sleep') return;
    const limbs = limbShapes(ctx);
    for (const side of ['far', 'near']) ctx.part(side + 'Leg', c => {
      const near = side === 'near';
      const knee = ctx.p[side + 'Knee'], ankle = ctx.p[side + 'Ankle'];
      const top = lerp(knee, ankle, heavy ? 0.08 : 0.34);
      const shin = c.mask().limb(...top, ...ankle, heavy ? 4.6 : 4, 3.8);
      const foot = limbs[side + 'Foot'];
      const fill = near ? PixelCanvas.shade('steel1', 'steel2', 'steel3') : PixelCanvas.shade('steel2', 'steel3', 'steel4');
      c.stamp(shin.clone().union(foot), fill);
      const band = lerp(top, ankle, heavy ? 0.45 : 0.1);
      const dx = (ankle[1] - knee[1]) / 4, dy = (knee[0] - ankle[0]) / 4;
      c.paint(c.mask().line(band[0] - dx, band[1] - dy, band[0] + dx, band[1] + dy).intersect(shin),
        near ? (heavy ? 'gold2' : 'teal2') : (heavy ? 'gold3' : 'teal3'));
      if (heavy) c.set(...top, near ? 'steel1' : 'steel2');
      c.paint(foot, (x, y) => !foot.has(x, y + 1) ? 'steel4' : fill(x, y, foot));
    });
  };
}

export const BOOT_PAINTERS = { 'dye-boots-light': boots(false), 'dye-boots-heavy': boots(true) };
const steel = { steel1: 'h', steel2: 'm', steel3: 'd', steel4: 'k' };
const leather = { leather1: 'h', leather2: 'm', leather3: 'd', wood4: 'k' };
const strap = { teal1: 'a', teal2: 'b', teal3: 'c', teal4: 'f' };
const trim = { gold1: 'y', gold2: 't', gold3: 'n' };
const cloth = { white: 'a', gray1: 'b', gray2: 'c', gray3: 'f' };
const shaft = { wood1: 'h', wood2: 'm', wood3: 'd' };
const generic = {
  'head-hood': leather, 'head-helmet': steel, 'head-helmet-crest': cloth,
  'armor-light': { ...leather, ...trim }, 'armor-heavy': { ...steel, ...trim }, accent: cloth,
  'dye-boots-light': { ...steel, ...strap }, 'dye-boots-heavy': { ...steel, ...trim },
  'offhand-shield': { teal1: 'h', teal2: 'm', teal3: 'd', steel3: 'd', ...trim, ...shaft },
  'weapon-sword': { ...steel, ...trim },
  'weapon-axe': { ...steel, ...shaft },
  'weapon-spear': { ...steel, ...shaft, crimson2: 'b', crimson3: 'c' },
  'weapon-bow': { ...shaft, ...trim, ...steel, crimson2: 'b' },
};

// Paint the tier gear a second time, substituting eleven unique marker inks
// that never occur in fixed details. Never ship this pass or alter the originals.
export const MARKERS = channels(['dusk1', 'dusk2', 'dusk3', 'dusk4', 'dusk5', 'dusk6', 'dusk7', 'dusk8', 'dusk9', 'dusk10', 'hall1']);
export const MATERIAL_PAINTERS = Object.fromEntries(Object.entries({ ...gearPainters(MARKERS), ...costumeShields(MARKERS) })
  .map(([layer, painter]) => ['material-' + layer, painter]));

// A given source RGB usually has one meaning per layer. Store only exceptions
// (e.g. fixed gold studs among dyeable gold plates) as frame-local pixel offsets.
// `pieces` (2.0.8) maps a shared layer to her cut of it: her cut of a dyed piece is dyed for the same target, a tier piece
// through its own marker pass (its frames and its `material-` frames are among `frames` and `materialFrames`), an early
// piece by the shared piece's colour table.
export function buildDyes(frames, materialFrames, pieces = {}) {
  const layers = {};
  const details = {};
  for (const [id, map] of Object.entries(generic)) {
    const colors = Object.fromEntries(Object.entries(map).map(([ink, role]) => [PALETTE[ink], role]));
    layers[id] = { target: id.startsWith('weapon-') ? 'weapon' : 'armor', colors };
  }
  const index = new Map(materialFrames.map(f => [f.name, f.canvas]));
  const roles = new Map(Object.entries(MARKERS).map(([role, ink]) => [ink, role]));
  for (const id of GENERIC_HANDS) layers['costume-' + id] = layers[id];
  /** One layer's colour table from its marker pass; pixels that differ from the table go into `details`. */
  function markerColors(layer) {
    const counts = new Map(), pixels = [];
    for (const { name, canvas } of frames) {
      if (!name.startsWith(layer + '/')) continue;
      const material = index.get('material-' + name);
      for (let i = 0; i < 4096; i++) {
        if (canvas.data[i * 4 + 3] !== material.data[i * 4 + 3]) throw new Error('Dye silhouette changed: ' + name);
        if (!canvas.data[i * 4 + 3]) continue;
        const x = i % 64, y = Math.floor(i / 64);
        const rgb = PALETTE[canvas.get(x, y)];
        const role = roles.get(material.get(x, y)) ?? 'keep';
        if (!counts.has(rgb)) counts.set(rgb, {});
        const bucket = counts.get(rgb);
        bucket[role] = (bucket[role] ?? 0) + 1;
        pixels.push({ name, i, rgb, role });
      }
    }
    const colors = {};
    for (const [rgb, countsByRole] of counts) {
      const [role] = Object.entries(countsByRole).sort((a, b) => b[1] - a[1])[0];
      if (role !== 'keep') colors[rgb] = role;
    }
    for (const { name, i, rgb, role } of pixels) {
      if (role === (colors[rgb] ?? 'keep')) continue;
      const exceptions = details[name] ??= {};
      (exceptions[role] ??= []).push(i);
    }
    return colors;
  }
  const marked = [...Object.values(GEAR.templates), ...COSTUME_SHIELDS];
  for (const { layer, slot } of marked) {
    layers[layer] = { target: slot === 'weapon' ? 'weapon' : 'armor', colors: markerColors(layer) };
  }
  const tier = new Set(marked.map(({ layer }) => layer));
  for (const [shared, layer] of Object.entries(pieces)) {
    if (!layers[shared]) continue;
    layers[layer] = tier.has(shared) ? { target: layers[shared].target, colors: markerColors(layer) } : layers[shared];
  }
  return {
    art: { palettes: dyes, packs, layers, details: 'ui/dye-details.json',
      boots: { atlas: 'pets', templates: { 'light-boots': 'dye-boots-light', 'heavy-boots': 'dye-boots-heavy' } } },
    details,
  };
}

// Native 16 px version of the corked glass flask and its gilt diamond seal.
const bottle = [
  '.....ebbb', '....vlttgn', '.....whhv', '.....ltgn',
  '....whhhmv', '...wlhhhmmd', '..wlmmmmmmdd', '..whmmtgmmdk',
  '..lhmdttgddk', '..vmmddndddk', '...vddddkkk', '....vkkkkv', '.....vssv',
];
const glass = { l: 'steel1', w: 'white', v: 'steel3', t: 'gold1', g: 'gold2', n: 'gold3', b: 'wood2', e: 'wood1', s: 'steel4' };
const ink = id => channels(recipes[dyes[id].name].split(' '));
function stamp(c, x, y, rows, colors) {
  rows.forEach((row, j) => [...row].forEach((k, i) => {
    if (k !== '.') c.set(x + i, y + j, colors[k]);
  }));
}

export function renderDyeIcons() {
  const frames = [];
  const add = (name, canvas) => frames.push({ name, canvas: canvas.outlineAll(), anchorX: 8, anchorY: 8 });
  for (const [id, dye] of Object.entries(dyes)) {
    const c = new PixelCanvas(16, 16);
    stamp(c, 1, 1, bottle, { ...ink(id), ...glass });
    add(dye.icon, c);
  }
  for (const pack of Object.values(packs)) {
    const c = new PixelCanvas(16, 16);
    // Three separately outlined vials, the centre one standing taller in its socket.
    pack.dyes.forEach((id, i) => {
      const y = i === 1 ? 1 : 3;
      stamp(c, 1 + 5 * i, y, ['.eb', '.lt', '.hm', 'whhm', 'lhmd', 'hmmd', 'mmdk', 'mddk', 'ddkk', 'kkkk'],
        { ...ink(id), ...glass });
    });
    stamp(c, 1, 11, ['tgggggttgggggn', 'ebbbbgttgbbbbs', 'bsssssngsssssb', 'nngggnnnngggnn'], glass);
    add(pack.icon, c);
  }
  return frames;
}
