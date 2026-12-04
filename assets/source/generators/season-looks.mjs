import { PixelCanvas } from '../tools/canvas.mjs';

const shade = PixelCanvas.shade;
const BRASS = shade('gold1', 'gold2', 'gold3');
const BANNERS = {
  'oak-banner': {
    cloth: ['grass2', 'grass3', 'leaf2'], emblem: ['grass1', 'gold1'],
    hem: [[13, 14], [9, 12], [5, 14]],
    glyph: ['0011100', '0111110', '1111111', '1111111', '0111110', '0001000', '0011100'],
  },
  'pine-banner': {
    cloth: ['teal2', 'teal3', 'teal4'], emblem: ['teal1', 'steel1'],
    hem: [[13, 12], [9, 15], [5, 12]],
    glyph: ['0001000', '0011100', '0111110', '0011100', '0111110', '1111111', '0001000'],
  },
  'ember-banner': {
    cloth: ['crimson1', 'crimson3', 'crimson4'], emblem: ['fire3', 'fire1'],
    hem: [[13, 14], [11, 13], [9, 11], [7, 13], [5, 14]],
    glyph: ['0001000', '0001100', '0101110', '0111210', '1112211', '0112210', '0011100'],
  },
};

export const SEASON_LOOKS = {
  ...Object.fromEntries(Object.keys(BANNERS).map(id => [id, { icon: id, banner: id }])),
  'ember-hound': { icon: 'ember-hound', pet: 'ember-hound' },
  'christmas-deer': { icon: 'christmas-deer', pet: 'christmas-deer' },
};

function paintEmblem(canvas, { glyph, emblem }, left, top, scale) {
  for (const [y, row] of glyph.entries()) for (const [x, mark] of [...row].entries()) {
    if (mark !== '0') canvas.paint(canvas.mask().rect(left + x * scale, top + y * scale, scale, scale), emblem[Number(mark) - 1]);
  }
}

export const SEASON_ICONS = {
  ...Object.fromEntries(Object.entries(BANNERS).map(([id, design]) => [id, (c, m) => {
    c.stamp(m().rect(3, 2, 1, 12), shade('wood1', 'wood2', 'wood3'));
    c.stamp(m().polygon([[5, 3], [13, 3], ...design.hem]), shade(...design.cloth));
    paintEmblem(c, design, 5, 4, 1);
    c.stamp(m().rect(3, 1, 11, 1), BRASS);
  }])),
  'ember-hound': (c, m) => {
    c.stamp(m().polygon([[3, 2], [7, 6], [10, 5], [13, 1], [13, 8], [11, 11], [5, 10], [3, 7]]), shade('leather1', 'crimson3', 'leather3'));
    c.stamp(m().ellipse(8, 8.5, 4, 4.5), shade('fire3', 'wood2', 'leather3'));
    c.stamp(m().ellipse(10.5, 10.5, 3, 2), shade('fire2', 'fire3', 'leather2'));
    c.paint(m().line(5, 13, 10, 14, 1), 'teal3');
    c.set(10, 14, 'gold1');
    c.set(8, 8, 'outline');
    c.set(8, 7, 'fire1');
    c.set(12, 10, 'outline');
  },
  // The Winter pass deer, face on like the camp dog's icon: two-point antlers, the dog's browns, a red nose,
  // and the red scarf with its gold bell in place of the dog's collar and tag.
  'christmas-deer': (c, m) => {
    const antlers = m();
    for (const [x, y] of [[2, 1], [2, 2], [3, 3], [4, 3], [4, 4], [5, 2], [5, 1], [4, 2]]) antlers.add(x, y).add(15 - x, y);
    c.stamp(antlers, 'sand2');
    c.stamp(m().ellipse(4, 7.5, 2, 1.3).ellipse(12, 7.5, 2, 1.3), shade('leather1', 'leather2', 'leather3'));
    const muzzle = m().ellipse(8, 10.6, 2.6, 1.8);
    c.stamp(m().ellipse(8, 8.2, 3.2, 3.9).union(muzzle), shade('wood1', 'leather1', 'leather2'));
    c.paint(muzzle, shade('canvas1', 'sand1', 'sand2'));
    c.set(6, 8, 'outline'); c.set(9, 8, 'outline');
    c.paint(m().rect(7, 10, 2, 2), 'crimson1');
    c.set(7, 10, 'fire1');
    c.paint(m().line(4, 13, 11, 13, 1), 'crimson2');
    c.paint(m().rect(7, 14, 2, 1), 'gold2');
    c.set(6, 14, 'crimson3'); c.set(9, 14, 'crimson3');
  },
  // Patch 2.0.2: the Winter pass's title and skin rewards. Neither is a Look the camp draws, so SEASON_LOOKS has no entry.
  // Winter Supporter (a title at 1 claimed day): a gold medal with a white snowflake, on a red ribbon.
  'winter-supporter': (c, m) => {
    c.stamp(m().polygon([[3, 1], [7, 1], [9, 7], [6, 7]]).polygon([[9, 1], [13, 1], [10, 7], [7, 7]]), shade('crimson1', 'crimson2', 'crimson3'));
    c.stamp(m().ellipse(8, 10.5, 4, 4), BRASS);
    c.paint(m().line(8, 8, 8, 13, 1).line(5, 10.5, 11, 10.5, 1), 'white');
    for (const [x, y] of [[6, 9], [10, 9], [6, 12], [10, 12]]) c.set(x, y, 'white');
  },
  // The Frostbell Legionary (a skin at 14 claimed days): its red festival cuirass, white fur collar and belt of gold bells.
  'frostbell-legionary': (c, m) => {
    c.stamp(m().polygon([[3, 14], [3, 5], [6, 3], [10, 3], [13, 5], [13, 14]]).ellipse(3, 6, 2, 2).ellipse(13, 6, 2, 2),
      shade('crimson1', 'crimson2', 'crimson3'));
    c.paint(m().line(5, 8, 11, 8, 1).line(5, 10, 11, 10, 1), 'crimson3');
    c.stamp(m().ellipse(8, 3.5, 4.2, 1.6), shade('white', 'snow1', 'snow2'));
    for (const x of [5, 8, 11]) c.stamp(m().ellipse(x, 14, 1.1, 1.1), BRASS);
    c.paint(m().rect(3, 12, 11, 1), 'gold2');
  },
};

/** The Showoff card uses native 32×48 art at integer scale beside the actor portrait. */
export function renderSeasonBanners() {
  return Object.entries(BANNERS).map(([name, design]) => {
    const canvas = new PixelCanvas(32, 48);
    const m = () => canvas.mask();
    const hem = design.hem.map(([x, y]) => [x * 2 + 1, (y - 3) * 2 + 7]);
    const cloth = m().polygon([[11, 7], [27, 7], ...hem]);
    canvas.stamp(m().rect(7, 4, 2, 41), shade('wood1', 'wood2', 'wood3'));
    canvas.stamp(m().ellipse(8, 45, 4, 1.5), shade('stone2', 'stone3', 'stone4'));
    canvas.stamp(cloth, shade(...design.cloth, { depth: 2 }));
    canvas.paint(m().line(13, 8, 13, 25).intersect(cloth), design.cloth[0]);
    paintEmblem(canvas, design, 13, 10, 2);
    canvas.stamp(m().rect(6, 5, 23, 2).ellipse(8, 3, 1.5, 2), BRASS);
    return { name, canvas, anchorX: 8, anchorY: 46 };
  });
}
