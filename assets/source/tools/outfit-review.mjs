import { PixelCanvas } from './canvas.mjs';
import { createReviewPose } from './skin-review.mjs';

// The frozen crops came from actors/gladiators.4bab502d6b.png before the redraw.
// Each row is idle frame zero in the five views below. Keep this order independent
// of future manifest additions, and never refresh the baseline on a review run.
const looks = [
  'ashroad-ronin', 'threadstep-ninja', 'bellgrove-guardian', 'copper-lantern',
  'saturnalia-reveler', 'frostbell-legionary', 'yule-night-watch',
];
const views = [
  ['MALE / FRONT', 'male', 'idle/se/0'], ['FEMALE / FRONT', 'female', 'idle/se/0'],
  ['MALE / BACK', 'male', 'idle/ne/0'], ['FEMALE / BACK', 'female', 'idle/ne/0'],
  ['SHOP', 'female', 'idle/se/0'],
];
// SupporterShop.SkinPortrait: female, short hair, skin 4, hairColor 1, no gear.
// Both thumbnail and expanded view scale this same transparent crop by two.
const shopLook = { style: 'hair', skin: 0x7a5038, hair: 0x2a2024 };

export function reviewOutfits({ manifest, details, frame, label, save, tinted, before }) {
  const { pose, one } = createReviewPose({ manifest, details, frame, tinted });
  if (before.width !== 64 * views.length || before.height !== 64 * looks.length) {
    throw new Error('Unexpected layout for the 2531af02 outfit comparison');
  }
  const original = new PixelCanvas(before.width, before.height);
  original.data.set(before.rgba);

  // Keep the actual #171b23 from .skinThumbnail and .skinPreview out of the game palette.
  const shopBg = new PixelCanvas(64, 64);
  for (let p = 0; p < shopBg.data.length; p += 4) shopBg.data.set([23, 27, 35, 255], p);

  function table(name, title, columns, rows) {
    const left = 88, top = 44, w = left + 64 * columns.length;
    const sheet = new PixelCanvas(w, top + 65 * rows.length);
    const rect = (x, y, width, height, color) => {
      for (let j = y; j < y + height; j++) for (let i = x; i < x + width; i++) sheet.set(i, j, color);
    };
    const center = (text, x, y, color) => label(sheet, text, x - 2 * text.length, y, color);
    rect(0, 0, w, sheet.height, 'hall1');
    rect(0, 17, w, 1, 'sand4');
    label(sheet, title, 7, 6, 'menuGold2');
    label(sheet, 'CLOUDIATOR  2.1', w - 66, 6, 'steel2');
    label(sheet, 'OUTFIT', 7, 28, 'steel2');
    const armed = name === 'armed';
    columns.forEach(([group, caption], i) => {
      const x = left + 64 * i;
      const span = armed ? 64 : 128;
      if (group) {
        rect(x, 18, span, 25, (x - left) % (2 * span) ? 'dusk3' : 'hall3');
        center(group, x + span / 2, 23, 'snow1');
      }
      center(caption, x + 32, 34, caption === 'AFTER' ? 'teal1' : 'steel2');
    });
    rows.forEach(({ look, note, cells }, row) => {
      const y = top + row * 65;
      const words = look.toUpperCase().split('-');
      const second = words.pop();
      rect(0, y, left, 64, row % 2 ? 'hall3' : 'dusk3');
      label(sheet, words.join(' '), 7, y + (note ? 18 : 25), 'menuGold2');
      label(sheet, second, 7, y + (note ? 27 : 34), 'snow1');
      if (note) label(sheet, note, 7, y + 41, 'teal1');
      cells.forEach((cell, i) => {
        const x = left + i * 64;
        if (name === 'shop') sheet.blit(shopBg, x, y);
        else {
          const group = armed ? row : i >> 1;
          rect(x, y, 64, 64, group % 2 ? 'steel2' : 'snow2');
        }
        sheet.blit(cell, x, y);
      });
    });
    for (const scale of [1, 4]) save(`outfits-${name}-${scale}x.png`, sheet, scale);
  }

  function compare(name, title, indices) {
    const columns = indices.flatMap(i => [[views[i][0], 'BEFORE'], [null, 'AFTER']]);
    table(name, title, columns, looks.map((look, row) => ({
      look,
      cells: indices.flatMap(i => {
        const [, figure, suffix] = views[i];
        const appearance = name === 'shop' ? shopLook : undefined;
        return [original.crop(64 * i, 64 * row, 64, 64), pose({ look, figure, suffix, appearance, shield: false })];
      }),
    })));
  }
  compare('comparison', 'CAMP   /   IDLE   /   BOTH BODIES', [0, 1, 2, 3]);
  compare('shop', 'SUPPORTER SHOP   /   PORTRAITS', [4]);

  // Each row cycles one weapon family. A sword or axe takes the shield.
  // The spear and bow use two hands. The hit recoil is the rig's stunned pose.
  const columns = [
    ['IDLE', 'PLAIN SWORD'], ['WALK', 'DYED BLADE'], ['WALK NE', 'AXE'],
    ['STRIKE', 'AXE'], ['THRUST', 'SPEAR'], ['DRAW', 'BOW'],
    ['STUNNED', 'SWORD'], ['STOWED', 'PLAIN SWORD'], ['DROPPED', 'AXE'],
  ];
  const plain = { kind: 'sword', hands: 1, layer: 'weapon-sword' };
  table('armed', 'EQUIPMENT   /   WEAPON AND SHIELD   /   BOTH BODIES', columns,
    looks.flatMap((look, i) => ['male', 'female'].map((figure, j) => {
      const theme = ['firebird', 'frostglass', 'wildthorn'][(i + j) % 3];
      const sample = (suffix, weapon, extra) => pose({ look, figure, suffix, weapon, ...extra });
      return {
        look, note: figure.toUpperCase() + ' / ' + theme.toUpperCase(),
        cells: [
          sample('idle/se/0', plain, { level: 10 }),
          sample('walk/se/0', one(30), { armor: 'jade', blade: 'blue' }),
          sample('walk/ne/3', theme + '-axe'), sample('attack/se/2', theme + '-axe'),
          sample('thrust/se/2', theme + '-spear'), sample('shoot/se/1', theme + '-bow'),
          sample('hit/se/0', theme + '-sword'), sample('eat/se/2', plain, { level: 10 }),
          sample('defeat/se/3', theme + '-axe'),
        ],
      };
    })));
}
