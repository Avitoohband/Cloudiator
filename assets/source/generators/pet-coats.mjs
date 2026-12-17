// Fitting room, 15 Dec. These four stops shade fur only. Each animal keeps
// its own fixed markings and accessories, even when they share a fur ink.
import { PixelCanvas } from '../tools/canvas.mjs';
import { PALETTE } from '../tools/palette.mjs';

const RAMPS = {
  Pearl:    ['white', 'snow2', 'snow3', 'steel4'],
  Ink:      ['steel3', 'gray4', 'shadow', 'shadow'],
  Honey:    ['gold1', 'gold2', 'gold3', 'leather3'],
  Lagoon:   ['teal1', 'teal2', 'teal3', 'teal4'],
  Amethyst: ['snow2', 'violet1', 'violet2', 'shadow'],
  Glacier:  ['snow1', 'water1', 'water2', 'water3'],
  Moss:     ['grass1', 'grass2', 'grass3', 'leaf2'],
  Plum:     ['violet1', 'violet2', 'shadow', 'shadow'],
  Maple:    ['gold1', 'fire3', 'fire4', 'crimson3'],
  Pine:     ['grass2', 'grass4', 'leaf2', 'leaf3'],
  Chestnut: ['wood1', 'leather2', 'leather3', 'wood4'],
  Azure:    ['water1', 'water2', 'water3', 'teal4'],
};

function coats(pet, names) {
  return Object.fromEntries(names.map(name => {
    const id = name.toLowerCase();
    const layer = `coat-${pet}-${id}`;
    return [id, { name, swatch: PALETTE[RAMPS[name][1]], layer, icon: layer }];
  }));
}

export const PET_COATS = {
  'camp-dog': coats('camp-dog', ['Pearl', 'Ink', 'Honey', 'Lagoon', 'Amethyst']),
  'ember-hound': coats('ember-hound', ['Glacier', 'Moss', 'Plum', 'Ink', 'Maple']),
  'christmas-deer': coats('christmas-deer', ['Pearl', 'Pine', 'Chestnut', 'Azure', 'Amethyst']),
};

// The hound has a darker saddle and copper flash. Keep the same shadow
// on its back, far legs and ears as in the approved standing pose.
export function coatInks(name, hound = false) {
  const [rim, base, low, deep] = name ? RAMPS[name] : ['wood1', 'leather1', 'leather2', 'leather3'];
  const { shade } = PixelCanvas;
  if (hound) return {
    fur: name ? shade(rim, base, low) : shade('leather1', 'crimson3', 'leather3'),
    far: name ? shade(low, low, 'wood4') : shade('leather2', 'leather3', 'wood4'),
    saddle: name ? low : 'leather3',
  };
  return {
    rim, low, deep,
    fur: shade(rim, base, low),
    far: shade(low, deep, 'wood4'),
    ear: shade(base, low, deep),
  };
}

// Miniatures keep the full side silhouette from the preview swatches.
// One pixel for the collar bell and a separate pixel for the nose.
const SWATCHES = {
  'camp-dog': [
    '.w.......hhh....',
    '.h......hsbbh...',
    '..h.....hsbehwk.',
    '...hhhhhdsbbww..',
    '...hbbbbbrg.....',
    '...hbbbbbs......',
    '...hssssbsd.....',
    '...hb.d.hbd.....',
    '...hb.d.hbd.....',
    '...ww...ww......',
  ],
  'ember-hound': [
    '.........h..h...',
    '..o......hbhh...',
    '.ho......hbeb...',
    '..hsssssthboook.',
    '...hbbbbbtgoo...',
    '...hbbbbbs......',
    '...hssssbsd.....',
    '...hb.d.hbd.....',
    '...hb.d.hbd.....',
    '...aa...aa......',
  ],
  'christmas-deer': [
    '........a.a.a.a.',
    '........aaa.aaa.',
    '.........a...a..',
    '.......hb.hhh...',
    '.........hbewwr.',
    '.........hbbs...',
    '........rrr.....',
    '.whhhhhhrbg.....',
    '.hbbbbbbbs......',
    '..hbbbbbs.......',
    '..hsswwss.......',
    '..h.d..h.d......',
    '..b.d..b.d......',
    '..k....k........',
  ],
};

export function renderPetCoatIcons() {
  return Object.entries(PET_COATS).flatMap(([pet, variants]) => Object.values(variants).map(({ name, icon }) => {
    const [h, b, s, d] = RAMPS[name];
    const ink = {
      h, b, s, d, a: 'sand2', e: 'outline', k: 'outline', w: 'canvas1',
      g: 'gold2', r: 'crimson1', o: 'fire3', t: 'teal2',
    };
    const rows = SWATCHES[pet];
    const canvas = new PixelCanvas(16, 16);
    rows.forEach((row, y) => [...row].forEach((mark, x) => {
      if (mark !== '.') canvas.set(x, y + (16 - rows.length) / 2, ink[mark]);
    }));
    return { name: icon, canvas: canvas.outlineAll(), anchorX: 8, anchorY: 8 };
  }));
}
