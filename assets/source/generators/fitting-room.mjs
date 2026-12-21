// Fitting room from the approved 15 Dec 2026 skins and dyes preview.
// Expedition already uses the original 320×128 battle backdrops, selected by tier.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom } from '../tools/random.mjs';
import { renderTile, renderTodayCampTile } from './tiles.mjs';

export const FITTING_ROOM = {
  atlas: 'closeups',
  hall: 'fitting-hall',
  camp: 'fitting-camp',
  expedition: {
    atlas: 'closeups',
    byLevel: {
      15: 'slatewater-ford', 17: 'siltgate-cistern', 20: 'cinderstep-pass',
      22: 'ashvault-foundry', 25: 'stormglass-ridge', 27: 'skychain-bastion', 30: 'sunbreak-summit',
    },
  },
};

const W = 168, H = 128;

function dyeHall() {
  const c = new PixelCanvas(W, H);
  const { next } = createRandom(6100);
  function box(x, y, w, h, ink) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) c.set(i, j, ink);
  }
  function pair(x, y, w, h, ink) {
    box(x, y, w, h, ink);
    box(W - x - w, y, w, h, ink);
  }

  // Dither the sunset bands, with a few cross-shaped stars and long, fine clouds.
  for (let y = 0; y < 95; y++) for (let x = 0; x < W; x++) {
    const band = Math.floor((y + 4 + next() * 2.5 - Math.abs(x - 83) / 5) / 10);
    c.set(x, y, 'dusk' + (1 + Math.max(0, Math.min(band, 9))));
  }
  for (let i = 0; i < 52; i++) {
    const x = Math.floor(next() * 120) + 24, y = Math.floor(next() * 68) + 1;
    if (i % 11 === 1) {
      box(x - 1, y, 3, 1, 'dusk8');
      box(x, y - 1, 1, 3, 'dusk8');
    }
    c.set(x, y, next() > 0.6 ? 'canvas1' : 'snow3');
  }
  for (const [x, y, length] of [
    [109, 35, 18], [113, 34, 7], [92, 50, 33], [99, 51, 36],
    [30, 55, 18], [35, 53, 6], [75, 21, 8], [80, 20, 13],
  ]) box(x, y, length, 1, 'dusk6');

  // Mountain layers, the town and the parapet.
  for (let x = 20; x < 150; x++) {
    const y = 70 + Math.floor(5 * Math.sin(x * 0.11) + 3 * Math.sin(0.4 * x) + next() * 2);
    box(x, y, 1, 27, 'dusk5');
    box(x, y + 10 - Math.floor(3 * Math.cos(0.24 * x)), 1, 20, 'dusk4');
  }
  for (let x = 18; x < 149; x += 6) {
    const y = 79 + Math.round(8 * next());
    box(x, y, 7, 19, 'dusk3');
    c.set(x + 1, y + 2, next() > 0.4 ? 'canvas3' : 'dusk7');
    if (next() > 0.6) {
      box(x + 3, y - 6, 3, 9, 'dusk3');
      box(x + 4, y - 10, 1, 9, 'dusk3');
    }
  }
  box(0, 90, W, 14, 'hall2');
  box(0, 90, W, 1, 'gray3');
  box(0, 91, W, 1, 'hall6');
  for (let x = 0; x < W; x += 11) {
    box(x, 94, 9, 6, 'hall4');
    box(x, 94, 9, 1, 'hall6');
  }

  // Each wedge gets a dark joint and a narrow band of reflected light.
  for (let y = 0; y < 69; y++) for (let x = 0; x < W; x++) {
    const d = Math.hypot(x - 83.5, y - 69);
    if (d < 68) continue;
    const angle = (Math.atan2(y - 69, x - 83.5) + Math.PI) * 21 / Math.PI;
    const stone = angle % 1 < 0.047 ? 'hall2' : angle % 1 < 0.13 ? 'hall6' :
      Math.floor(angle) % 2 ? 'hall5' : 'hall4';
    c.set(x, y, d < 69 ? 'stone3' : d < 71 ? 'hall5' : d < 72 ? 'hall2' :
      d < 82 ? stone : d < 83 ? 'hall6' : 'hall3');
  }
  pair(0, 0, 5, 107, 'hall1');
  pair(5, 0, 8, 106, 'shadow');
  pair(13, 0, 2, 104, 'hall7');
  pair(13, 0, 1, 104, 'sand4');
  for (let x = 14; x <= 32; x++) {
    const h = 37 + Math.floor(11 * (1 - Math.abs(x - 23) / 10));
    pair(x, 0, 1, h, 'shadow');
    const fold = x < 19 ? 'pennant3' : x < 23 ? 'pennant1' : x < 29 ? 'pennant2' : 'pennant3';
    pair(x, 0, 1, h - 2, x === 15 || x === 31 ? 'wood2' : fold);
    pair(x, h - 3, 1, 1, 'gold2');
  }
  for (let y = 0; y <= 14; y++) {
    const w = Math.max(1, 5 - Math.floor(Math.abs(y - 7) * 0.7));
    pair(23 - w, 16 + y, w * 2, 1, 'wood1');
    if (w > 1) pair(24 - w, 16 + y, w * 2 - 2, 1, 'pennant2');
  }
  pair(22, 20, 2, 7, 'sand2');
  pair(5, 46, 11, 54, 'hall2');
  pair(6, 50, 3, 49, 'hall5');
  pair(11, 50, 2, 49, 'hall7');
  pair(14, 50, 2, 49, 'hall8');
  for (const y of [46, 95]) {
    pair(2, y, 17, 6, 'hall1');
    pair(3, y + 1, 15, 3, 'hall5');
    pair(3, y, 15, 1, 'hall8');
    pair(9, y + 4, 10, 1, 'sand4');
  }

  // Perspective paving and the stepped bronze edge of the dais.
  for (let y = 100; y < H; y++) for (let x = 0; x < W; x++) {
    const dx = (x - 84) / (y - 81), line = Math.abs(dx - Math.round(dx));
    c.set(x, y, [100, 103, 108, 116, 127].includes(y) || line < 0.025 ? 'hall2' :
      line < 0.065 || (x + y) % 11 === 0 ? 'hall5' : 'hall4');
  }
  function oval(y, rx, ry, ink) {
    for (let j = -ry; j <= ry; j++) {
      const w = Math.round(rx * Math.sqrt(1 - (j / ry) ** 2));
      box(84 - w, y + j, w * 2, 1, ink);
    }
  }
  oval(114, 70, 12, 'hall1');
  oval(112, 68, 12, 'hall7');
  oval(110, 68, 12, 'leather1');
  oval(110, 66, 11, 'hall3');
  oval(109, 63, 10, 'canvas3');
  oval(109, 61, 9, 'gray4');
  oval(109, 58, 8, 'hall6');
  oval(109, 50, 7, 'gray3');

  for (const x of [19, 149]) {
    const fire = (a, b, w, h, ink) => box(x + a, 77 + b, w, h, ink);
    fire(-5, 20, 11, 3, 'hall1');
    fire(-4, 19, 9, 2, 'sand4');
    fire(-2, 9, 5, 11, 'outline');
    fire(-1, 9, 1, 10, 'wood2');
    fire(-4, 7, 9, 4, 'shadow');
    fire(-6, 6, 13, 3, 'outline');
    fire(-6, 6, 13, 1, 'gold2');
    fire(-3, 10, 7, 1, 'wood1');
    for (let i = 0; i < 11; i++) {
      const ox = Math.floor(Math.sin(i * 0.61 + x) * 1.5), w = Math.min(4, 1 + Math.floor(i * 0.4));
      fire(ox - w, i - 5, 2 * w + 1, 1, 'fire4');
      if (i > 3) fire(-w + 1, i - 5, w * 2 - 1, 1, 'fire3');
      if (i >= 5) fire(-1, i - 5, 3, 1, 'gold1');
    }
    fire(0, 2, 2, 4, 'fire1');
    fire(-3, -8, 1, 2, 'fire3');
    fire(3, -3, 1, 2, 'fire2');
    fire(1, -11, 1, 1, 'fire3');
  }
  return c;
}

// Reconstruct the approved view from its source tiles and wall segments. The
// preview's 272×216 crop placed the arena centre at (76,216), then used cover. The camp backdrop keeps the camp's look
// before the Meadow camp (2.0.4): `map` is maps.mjs `todayCampArena`, painted with today's grass-and-sand tiles.
function campArena(map, props) {
  const view = new PixelCanvas(272, 216);
  const [cx, cy] = map.arena.centre;
  const sx = (x, y) => 76 + ((x - cx) - (y - cy)) * 32;
  const sy = (x, y) => 216 + (x - cx + y - cy) * 16;
  const tiles = [];
  map.ground.forEach((id, i) => {
    const x = i % map.width, y = Math.floor(i / map.width);
    const left = sx(x, y) - 32, top = sy(x, y);
    if (left + 64 <= 0 || top + 32 <= 0 || left >= view.width || top >= view.height) return;
    const [set, mask, variant] = map.groundFrames[id].split('/');
    tiles[id] ??= set === 'camp' ? renderTodayCampTile(Number(mask), Number(variant)) : renderTile(set, Number(mask), Number(variant));
    view.blit(tiles[id], left, top);
  });
  for (const { frame, x, y } of map.props) {
    if (!frame.startsWith('arena-wall/')) continue;
    const { canvas, anchorX, anchorY } = props.find(p => p.name === frame);
    view.blit(canvas, sx(x, y) - anchorX, sy(x, y) - anchorY);
  }
  const c = new PixelCanvas(W, H);
  const step = view.width / W;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const u = Math.floor((x + 0.5) * step);
    const v = Math.floor((y + 0.5 - H / 2) * step + view.height / 2);
    c.set(x, y, view.get(u, v));
  }
  return c;
}

export function renderFittingRoom(camp, campProps) {
  return [
    { name: FITTING_ROOM.hall, canvas: dyeHall(), anchorX: W / 2, anchorY: 109 },
    { name: FITTING_ROOM.camp, canvas: campArena(camp, campProps), anchorX: W / 2, anchorY: 110 },
  ];
}
