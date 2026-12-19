// Raid maps have ground diamonds and props but no side view. Supply just the
// missing horizon in raid-art. Everything below it uses the site's own atlas.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom } from '../tools/random.mjs';

function horizon() {
  const c = new PixelCanvas(216, 82);
  const box = (color, x, y, w, h = 1) => c.paint(c.mask().rect(x, y, w, h), color);
  const ridge = (color, ...pairs) => {
    const points = [];
    for (let i = 0; i < pairs.length; i += 2) points.push([pairs[i], pairs[i + 1]]);
    c.paint(c.mask().polygon(points), color);
  };
  const disc = (color, x, y, radius) => c.paint(c.mask().ellipse(x, y, radius, radius), color);
  return { c, box, ridge, disc };
}

function caldera() {
  const { c, box, ridge, disc } = horizon();
  const r = createRandom(415);
  // The sunset shines through a break in two banks of wind-sheared ash.
  box('pennant2', 0, 0, 216, 82);
  for (const [y, ink] of [[6, 'pennant1'], [12, 'crimson2'], [19, 'fire4'], [27, 'fire3'], [39, 'gold2']]) {
    box(ink, 0, y, 216, 48);
    for (let i = 0; i < 7; i++) box(ink, r.int(0, 195), y - r.int(1, 3), r.int(7, 29));
  }
  disc('fire2', 83, 29, 19);
  disc('fire1', 83, 29, 16);
  box('gold2', 55, 24, 19);
  box('fire2', 90, 31, 29, 2);
  box('fire3', 61, 37, 37, 2);
  ridge('pennant3', 0, 0, 89, 0, 78, 2, 48, 3, 68, 6, 55, 7, 23, 5, 46, 10, 0, 8);
  ridge('pennant3', 118, 0, 216, 0, 216, 14, 172, 12, 189, 9, 131, 7, 158, 5);
  ridge('pennant1', 100, 39, 117, 24, 125, 26, 148, 14, 170, 43, 190, 25, 216, 30, 216, 60, 100, 60);
  ridge('crimson3', 0, 38, 35, 34, 54, 22, 63, 28, 67, 37, 84, 45, 95, 44, 119, 36, 142, 51, 216, 39, 216, 68, 0, 68);
  ridge('fire4', 54, 22, 63, 28, 67, 37, 84, 45, 65, 39, 59, 30, 55, 32);
  // A split cone feeding the distant lava lake.
  ridge('pennant3', 21, 62, 37, 32, 59, 48, 70, 47, 78, 40, 89, 40, 105, 54, 131, 58, 169, 40, 216, 44, 216, 76, 24, 74);
  ridge('fire4', 70, 47, 78, 39, 90, 39, 105, 54, 88, 45, 84, 52, 76, 57, 79, 47);
  ridge('fire3', 74, 43, 79, 39, 89, 39, 96, 47, 88, 42, 82, 51, 79, 53, 82, 43);
  box('fire1', 78, 39, 11);
  for (let i = 0; i < 38; i++) box(r.pick(['fire4', 'fire3', 'gold2']), r.int(36, 178), r.int(55, 67), r.int(2, 19));
  // A broken ring of basalt needles, edged by the sun.
  for (const [x, y, w] of [[-2, 8, 33], [24, 15, 14], [37, 30, 22], [52, 41, 14],
    [104, 42, 17], [112, 29, 14], [128, 21, 28], [163, 33, 40], [191, 5, 25]]) {
    ridge('shadow', x - 8, 70, x, y + 9, x + w * .55, y, x + w * .8, y + 6, x + w, 53, x + w + 14, 72);
    ridge('hall7', x, y + 9, x + w * .55, y, x + w * .25, y + 14, x - 6, 62);
    ridge('crimson2', x + w * .55, y, x + w * .8, y + 6, x + w, 53, x + w * .7, y + 9);
  }
  box('shadow', 0, 67, 216, 15);
  for (let i = 0; i < 68; i++) {
    const x = r.int(0, 215), y = r.int(2, 65);
    box(r.pick(['fire1', 'fire3', 'fire2']), x, y, 1, i % 5 ? 1 : 2);
  }
  return c;
}

function harbour() {
  const { c, box, ridge, disc } = horizon();
  const r = createRandom(719);
  box('dusk2', 0, 0, 216, 82);
  for (const [y, ink] of [[5, 'dusk3'], [13, 'dusk4'], [21, 'dusk6'], [30, 'dusk8'], [42, 'menuBlue2']]) {
    box(ink, 0, y, 216, 40);
  }
  for (let i = 0; i < 41; i++) c.set(r.int(0, 215), r.int(1, 27), i % 3 ? 'dusk8' : 'menuBlue1');
  disc('menuBlue3', 88, 24, 21);
  disc('menuBlue2', 88, 24, 18);
  disc('steel1', 88, 24, 15);
  disc('menuBlue1', 94, 20, 6);
  disc('menuBlue1', 82, 27, 3);
  // A sea mist broken by long, low banks of cloud.
  for (const [x, y, w] of [[0, 8, 49], [35, 15, 44], [6, 23, 52], [93, 22, 39], [127, 11, 62], [163, 19, 60]]) {
    ridge('dusk4', x, y, x + 8, y - 2, x + 14, y - 2, x + 18, y - 6, x + 26, y - 6, x + 30, y - 2, x + w, y);
    box('menuBlue2', x + 5, y, w - 13);
  }
  ridge('dusk6', 0, 55, 39, 37, 54, 40, 61, 35, 76, 46, 91, 49, 127, 29, 141, 30, 181, 44, 212, 35, 216, 55);
  box('dusk4', 0, 44, 216, 11);
  // The floodwall runs out to sea. The last arch and the gold windows
  // reflect below the lantern room, leaving open water between the piers.
  for (let x = 0; x < 216; x += 16) {
    box('dusk4', x, 41, 9, 4);
    disc('menuBlue2', x + 8, 55, 6);
    box('menuGold2', x + 2, 44, 1, 2);
  }
  for (const [x, y, w] of [[9, 24, 22], [47, 29, 15], [109, 27, 18], [141, 20, 25], [190, 30, 14]]) {
    box('dusk3', x, y, w, 55 - y);
    box('dusk5', x, y, 4, 55 - y);
    box('dusk2', x - 2, y, w + 4, 3);
    for (let i = 0; i < w; i += 6) box('dusk2', x + i, y - 3, 3, 4);
    for (let i = y + 6; i < 47; i += 6) box('gold2', x + 6, i, 2, 3);
  }
  // Signal mast and trailing flag. A taut cable dips out to the left.
  box('dusk2', 117, 9, 2, 19);
  ridge('teal2', 119, 10, 133, 8, 140, 11, 130, 12, 132, 15, 119, 16);
  box('gold1', 117, 8, 2, 2);
  c.paint(c.mask().curve([[56, 25], [65, 30], [75, 33], [89, 34], [98, 33], [108, 30], [117, 25]]), 'dusk3');
  for (let x = 69; x < 110; x += 8) box('dusk3', x, x < 77 || x > 99 ? 32 : 34, 1, 11);
  box('teal4', 0, 55, 216, 27);
  for (let i = 0; i < 150; i++) {
    const x = r.int(0, 215);
    box(Math.abs(x - 83) < 12 ? r.pick(['water1', 'teal1']) : r.pick(['teal3', 'water3', 'dusk4']), x, r.int(55, 71), r.int(2, 11));
  }
  return c;
}

// Rectangles use the top left of the 216×106 card, clipped at the canvas edge.
// Overlap diamond rows by 16 pixels. The first row's exposed tips sit over
// the horizon. All rows below it tessellate at the map's native resolution.
function stage(site, ridgeY, props) {
  const layers = [];
  for (let y = ridgeY, row = 0; y < 106; y += 16, row++) {
    for (let x = row % 2 ? -32 : 0, col = 0; x < 216; x += 64, col++) {
      layers.push([`${site}/15/${(col + row * 3) % 4}`, x, y, 64, 32]);
    }
  }
  return { sky: `${site}/sky`, layers: [...layers, ...props] };
}

export const RAID_CARDS = {
  'cinder-aerie': {
    ...stage('cinder-aerie', 62, [
      ['ash-bridge', 22, 44, 57, 36], ['signal-door', -22, 0, 74, 72],
      ['obsidian-buttress', 181, 3, 61, 86], ['signal-lamp', -10, 37, 32, 53],
      ['basalt-fracture', 147, 84, 44, 20],
    ]),
    boss: ['veyr/breath', 47, 0, 170, 94],
    foes: ['cinder-runner', 'hatch-guard', 'ashcaller', 'veyr'],
  },
  'ironwake-redoubt': {
    ...stage('ironwake-redoubt', 65, [
      ['floodwall-tower', -18, 5, 81, 81], ['sluice-gate', 163, 19, 69, 68],
      ['tide-breaker', -21, 73, 67, 45], ['blue-beacon', 180, 50, 39, 46],
    ]),
    boss: ['keeper/idle', -6, -35, 253, 139],
    foes: ['gate-sentry', 'winch-runner', 'floodwall-sentry', 'yard-runner', 'ironwake-keeper'],
    partyOnly: ['winch-guard', 'wall-archer', 'ironwake-captain', 'yard-archer'],
  },
};

export function renderRaidSkies() {
  return [
    { name: RAID_CARDS['cinder-aerie'].sky, canvas: caldera(), anchorX: 0, anchorY: 0 },
    { name: RAID_CARDS['ironwake-redoubt'].sky, canvas: harbour(), anchorX: 0, anchorY: 0 },
  ];
}
