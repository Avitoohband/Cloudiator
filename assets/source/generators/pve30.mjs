import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom, hashSeed } from '../tools/random.mjs';

// Ground, silhouette and metal colours use the shared palette. The terse keys are atlas identifiers.
export const PVE_THEMES = {
  'slatewater-ford': { base: 'woodland', ground: 'riverbed', path: 'sand', colors: ['water3', 'teal2', 'teal1'], landmark: 'reeds',
    route: [[3, 8], [7, 9], [13, 9], [17, 13], [24, 13], [31, 9], [37, 12], [42, 12]],
    rooms: ['Reed crawler', 'Ford scavenger', 'Slateback'] },
  'cinderstep-pass': { base: 'outpost', ground: 'embers', path: 'dry', colors: ['crimson4', 'fire4', 'fire2'], landmark: 'vents',
    route: [[3, 12], [8, 9], [15, 9], [19, 14], [25, 13], [29, 7], [36, 7], [42, 10]],
    rooms: ['Coal runner', 'Kiln prowler', 'Ashback'] },
  'stormglass-ridge': { base: 'mountain', ground: 'glass', path: 'rock', colors: ['steel4', 'water3', 'water1'], landmark: 'shards',
    route: [[3, 10], [9, 11], [14, 12], [20, 7], [26, 7], [33, 14], [37, 14], [42, 11]],
    rooms: ['Ridge prowler', 'Glasshorn', 'Gale stalker'] },
  'sunbreak-summit': { base: 'mountain', ground: 'sunstone', path: 'snow', colors: ['sand4', 'gold3', 'gold1'], landmark: 'spires',
    route: [[3, 11], [8, 14], [14, 10], [20, 12], [26, 9], [33, 10], [37, 7], [42, 7]],
    rooms: ['Crest runner', 'Sunhorn', 'Summit sentinel'] },
  'siltgate-cistern': { base: 'outpost', ground: 'riverbed', path: 'flagstone', colors: ['teal4', 'teal3', 'teal1'], landmark: 'gates',
    route: [[3, 10], [8, 8], [16, 8], [16, 14], [28, 14], [28, 9], [34, 9], [42, 12]],
    rooms: ['Silt Runner', 'Gate Guard', 'Watercaller', 'The Sluicekeeper'] },
  'ashvault-foundry': { base: 'outpost', ground: 'embers', path: 'flagstone', colors: ['crimson3', 'crimson2', 'fire2'], landmark: 'vents',
    route: [[3, 11], [10, 11], [10, 7], [21, 7], [24, 15], [32, 15], [34, 10], [42, 10]],
    rooms: ['Coal Runner', 'Kiln Guard', 'Embercaster', 'The Bellows Heart'] },
  'skychain-bastion': { base: 'mountain', ground: 'glass', path: 'flagstone', colors: ['stone5', 'steel3', 'water1'], landmark: 'gates',
    route: [[3, 10], [7, 10], [13, 16], [18, 14], [25, 7], [29, 7], [34, 11], [42, 11]],
    rooms: ['Chain Runner', 'Anchor Guard', 'Windcaller', 'The Chain Marshal'] },
  deep: { base: 'mountain', ground: 'basalt', path: 'rock', colors: ['shadow', 'violet2', 'violet1'], landmark: 'cave',
    route: [[3, 10], [8, 14], [14, 14], [20, 7], [23, 7], [30, 15], [34, 15], [42, 10]],
    rooms: ['Flooded steps', 'Silt Guard', 'Stillwater gallery', 'The Undertow'],
    alternateRooms: ['Cinder landing', 'Kiln Warden', 'Ember gallery', 'The Coal Crown',
      'Glass stair', 'Shale Warden', 'Echo span', 'The Hollow Gale',
      'Sunless landing', 'Vault Warden', 'Stillforge bridge', 'The Last Lantern'] },
};

export const artId = name => name.toLowerCase().replaceAll(' ', '-');
export const PVE_CREATURES = [
  ...Object.entries(PVE_THEMES).flatMap(([expedition, def]) =>
    [...def.rooms, ...def.alternateRooms ?? []].map((name, i) => ({
      id: artId(name), name, expedition, colors: def.colors,
      beast: def.rooms.length === 3 && i < 2, boss: def.rooms.length === 4 && i % 4 === 3,
      variant: i % 4,
    }))),
].filter((entry, index, all) => all.findIndex(other => other.id === entry.id) === index);

const ARMOR_LAYERS = [
  'offhand-shield', 'head-hood', 'armor-light', null,
];
const PLATE_LAYERS = [
  'offhand-shield', 'head-helmet', 'armor-heavy', null,
];
const KIT = [
  ['slatewater-ford', 'axe', 'bow', 'Slatewater Axe', 'Reedstring Bow', 'Ford Buckler', 'Silt Hood', 'Ford Coat', 'Reedwalk Boots'],
  ['siltgate-cistern', 'sword', 'spear', 'Siltgate Blade', 'Canal Pike', 'Sluice Shield', 'Cistern Helm', 'Sluiceplate', 'Mooring Boots'],
  ['cinderstep-pass', 'axe', 'bow', 'Cinderstep Axe', 'Embercord Bow', 'Ashwood Shield', 'Kiln Hood', 'Cinderweave Coat', 'Cinderstep Boots'],
  ['ashvault-foundry', 'sword', 'spear', 'Bellows Blade', 'Ashvault Spear', 'Clinker Shield', 'Bellows Helm', 'Ashvault Plate', 'Rivet Boots'],
  ['stormglass-ridge', 'axe', 'bow', 'Stormglass Axe', 'Ridgewire Bow', 'Stormglass Shield', 'Ridge Hood', 'Windbreak Coat', 'Ridgewalk Boots'],
  ['skychain-bastion', 'sword', 'spear', 'Chainward Blade', 'Skychain Spear', 'Bastion Shield', 'Skychain Helm', 'Chainward Plate', 'Chainstep Boots'],
  ['sunbreak-summit', 'sword', 'bow', 'Sunbreak Blade', 'Horizon Bow', 'Summit Shield', 'Sunbreak Helm', 'Summit Plate', 'Crest Boots'],
];

export const PVE_ITEMS = KIT.flatMap(([theme, one, two, ...names], tierIndex) => {
  const light = tierIndex === 0 || tierIndex === 2 || tierIndex === 4;
  const layers = [`weapon-${one}`, `weapon-${two}`, ...(light ? ARMOR_LAYERS : PLATE_LAYERS)];
  return names.map((name, i) => ({
    id: artId(name), layer: layers[i], kind: [one, two, 'shield', 'helm', 'coat', 'boots'][i],
    colors: PVE_THEMES[theme].colors,
  }));
});

function gearIcon({ kind, colors: [dark, mid, light] }) {
  const c = new PixelCanvas(16, 16);
  const m = () => c.mask();
  const metal = PixelCanvas.shade(light, mid, dark);
  if (kind === 'sword' || kind === 'spear' || kind === 'axe') {
    c.stamp(m().line(3, 13, 12, 4, kind === 'sword' ? 3 : 1.5), PixelCanvas.shade('wood1', 'wood2', 'wood4'));
    const points = kind === 'axe' ? [[6, 3], [11, 2], [14, 5], [12, 9], [9, 8]] :
      kind === 'spear' ? [[9, 5], [14, 2], [13, 8], [10, 9]] : [[6, 8], [12, 2], [14, 2], [14, 4], [8, 10]];
    c.stamp(m().polygon(points), metal);
    if (kind === 'sword') c.stamp(m().line(5, 8, 8, 11, 1.4), 'gold2');
  } else if (kind === 'bow') {
    c.stamp(m().curve([[6, 2], [10, 4], [12, 8], [10, 12], [6, 14]], 1.5), metal);
    c.paint(m().line(6, 2, 6, 14), 'steel2');
    c.paint(m().line(3, 8, 13, 8), 'wood1');
    c.paint(m().polygon([[11, 6], [14, 8], [11, 10]]), 'steel1');
  } else if (kind === 'shield') {
    c.stamp(m().polygon([[3, 3], [8, 2], [13, 3], [13, 8], [11, 12], [8, 14], [5, 12], [3, 8]]), metal);
    c.stamp(m().ellipse(8, 8, 1.7, 1.8), 'steel1');
  } else if (kind === 'helm') {
    c.stamp(m().ellipse(8, 7, 5, 5).rect(5, 7, 7, 5), metal);
    c.paint(m().rect(7, 7, 5, 2), 'outline');
    c.paint(m().rect(5, 11, 2, 3), dark);
  } else if (kind === 'coat') {
    c.stamp(m().polygon([[2, 6], [5, 3], [7, 4], [9, 4], [11, 3], [14, 6], [12, 9], [11, 8], [12, 13],
      [4, 13], [5, 8], [4, 9]]), metal);
    c.paint(m().line(5, 10, 10, 10), 'steel3');
  } else {
    c.stamp(m().polygon([[5, 3], [10, 3], [10, 9], [12, 10], [14, 11], [14, 13], [4, 13]]), metal);
    c.paint(m().line(5, 6, 10, 6), 'steel2');
    c.paint(m().line(5, 12, 13, 12), dark);
  }
  return c;
}

export function renderPveIcons() {
  return PVE_ITEMS.map(item => ({ name: item.id, canvas: gearIcon(item), anchorX: 8, anchorY: 8 }));
}

/** A deliberately wide background with a flat path across the shared foot row. */
export function renderPveBackdrop(id) {
  const { colors: [dark, mid, light], landmark } = PVE_THEMES[id];
  const rand = createRandom(hashSeed(`pve-closeup:${id}`));
  const width = 320, height = 128;
  const c = new PixelCanvas(width, height);
  const m = () => c.mask();
  c.paint(m().rect(0, 0, width, height), dark);
  for (let x = -20; x < width; x += 37) {
    const h = rand.int(27, 66), offset = rand.int(9, 25);
    c.paint(m().polygon([[x, 88], [x + 12, 87 - h], [x + offset, 91 - h], [x + 37, 88]]), mid);
    c.paint(m().polygon([[x, 88], [x + 12, 87 - h], [x + 17, 82 - h], [x + 9, 88]]), dark);
  }
  c.paint(m().rect(0, 89, width, 39), mid);
  c.paint(m().rect(0, 88, width, 2), dark);
  for (let i = 0; i < 84; i++) {
    const x = rand.int(0, width - 1), y = rand.int(91, height - 1);
    c.paint(m().line(x, y, x + rand.int(1, 9), y), i % 5 === 0 ? light : dark);
  }
  for (const x of [34, 79, 239, 285]) {
    const y = rand.int(81, 91);
    if (landmark === 'gates') {
      c.stamp(m().rect(x, y - 47, 11, 48), PixelCanvas.shade(light, mid, dark));
      c.stamp(m().rect(x - 2, y - 48, 15, 4), dark);
      c.paint(m().ellipse(x + 5, y - 18, 2, 4), light);
    } else if (landmark === 'reeds' || landmark === 'vents') {
      for (const dx of [-5, 0, 4]) c.paint(m().line(x + dx, y, x + dx + 4, y - rand.int(5, 16)), light);
    } else {
      c.stamp(m().polygon([[x - 8, y], [x - 3, y - 17], [x + 3, y - 22], [x + 12, y]]), PixelCanvas.shade(light, mid, dark));
    }
  }
  return c;
}
