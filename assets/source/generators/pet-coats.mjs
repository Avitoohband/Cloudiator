// Fitting room, 15 Dec. These four stops shade fur only. Each animal keeps
// its own fixed markings and accessories, even when they share a fur ink.
import { PixelCanvas } from '../tools/canvas.mjs';
import { PALETTE } from '../tools/palette.mjs';
import { OWL } from './owl.mjs';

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
  // The winged cat's coats (17 Dec), read from the 15 Dec concept: [rim, base, low, stripe].
  Silver:   ['steel1', 'steel2', 'steel3', 'steel4'],
  Sorrel:   ['canvas1', 'sand2', 'sand4', 'leather3'],
  Rose:     ['skin1', 'crimson1', 'crimson2', 'crimson3'],
};

// The owl's coats are named like some others but hold its own seven inks (owl.mjs).
const rampsOf = pet => (pet === 'owl' ? OWL : RAMPS);

function coats(pet, names) {
  return Object.fromEntries(names.map(name => {
    const id = name.toLowerCase();
    const layer = `coat-${pet}-${id}`;
    return [id, { name, swatch: PALETTE[rampsOf(pet)[name][1]], layer, icon: layer }];
  }));
}

export const PET_COATS = {
  'camp-dog': coats('camp-dog', ['Pearl', 'Ink', 'Honey', 'Lagoon', 'Amethyst']),
  'ember-hound': coats('ember-hound', ['Glacier', 'Moss', 'Plum', 'Ink', 'Maple']),
  'christmas-deer': coats('christmas-deer', ['Pearl', 'Pine', 'Chestnut', 'Azure', 'Amethyst']),
  'winged-cat': coats('winged-cat', ['Silver', 'Ink', 'Sorrel', 'Rose', 'Amethyst']),
  'tabby-cat': coats('tabby-cat', ['Silver', 'Ink', 'Sorrel', 'Rose', 'Amethyst']),
  owl: coats('owl', ['Snowy', 'Night', 'Barn', 'Rose', 'Amethyst']),
};

/** Pets added after the 2.0.3 art: their frames and icons go after every earlier cell, so nothing earlier moves. */
export const LATER_PETS = new Set(['winged-cat', 'tabby-cat', 'owl']);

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
  // The winged cat in profile: a cream wing over the back, pointed ears, white muzzle and paws, a curled tail.
  'winged-cat': [
    '...........h..h.',
    '..ww.......hbhb.',
    '.waww......hbbbh',
    'wwaww.....hbebeb',
    '.wwaww....hbwrwb',
    '..wwawhhhhbbwwh.',
    'h...hbdbdbbbb...',
    'b..hbbbbbbbbw...',
    'hb.hbssssssbw...',
    '.hbhb.s...bs....',
    '..hhb.s...bs....',
    '....w.w...ww....',
  ],
  // The tabby cat: the same profile without the wing, with the red collar and gold bell.
  'tabby-cat': [
    '...........h..h.',
    '...........hbhb.',
    'h.........hbbbbh',
    'hb........hbebeb',
    '.h........hbwrwb',
    '.hb..hhhhhbrrwh.',
    '..hhhbdbdbbgb...',
    '....hbbbbbbbw...',
    '....hbssssssw...',
    '....hb.s...bs...',
    '....hb.s...bs...',
    '.....w.w...ww...',
  ],
  // The owl from the front: ear tufts, a pale face disc round two eyes, a beak, wings at its sides and a speckled belly.
  owl: [
    '....h......h....',
    '....hh....hh....',
    '....hbhhhhbb....',
    '...hffffbffff...',
    '...hfyefbfyef...',
    '...hfffgffffb...',
    '...hbffffffbb...',
    '..hbslllllllsb..',
    '..hsslsllsllsd..',
    '..hsslllllllsd..',
    '...sdlsllsllds..',
    '....ddsssssdd...',
    '......g...g.....',
  ],
};

export function renderPetCoatIcons(later = false) {
  return Object.entries(PET_COATS).filter(([pet]) => LATER_PETS.has(pet) === later)
    .flatMap(([pet, variants]) => Object.values(variants).map(({ name, icon }) => swatchIcon(pet, rampsOf(pet)[name], icon)));
}

/** The later pets' coat icons, then each later pet's own icon in its original fur (named after the pet). */
export function renderLaterPetIcons(originals) {
  // Pet by pet: its coats, then its own icon, so an earlier later pet's cells stay put when another is added.
  return [...LATER_PETS].flatMap(pet => [
    ...Object.values(PET_COATS[pet]).map(({ name, icon }) => swatchIcon(pet, rampsOf(pet)[name], icon)),
    swatchIcon(pet, originals[pet], pet),
  ]);
}

function swatchIcon(pet, ramp, icon) {
  // f, l and y (face, belly and eye) are the owl's: only its ramps go on past the four fur inks.
  const [h, b, s, d, f, l, y] = ramp;
  const ink = {
    h, b, s, d, f, l, y, a: 'sand2', e: 'outline', k: 'outline', w: 'canvas1',
    g: 'gold2', r: 'crimson1', o: 'fire3', t: 'teal2',
  };
  const rows = SWATCHES[pet];
  const canvas = new PixelCanvas(16, 16);
  rows.forEach((row, y) => [...row].forEach((mark, x) => {
    if (mark !== '.') canvas.set(x, y + (16 - rows.length) / 2, ink[mark]);
  }));
  return { name: icon, canvas: canvas.outlineAll(), anchorX: 8, anchorY: 8 };
}
