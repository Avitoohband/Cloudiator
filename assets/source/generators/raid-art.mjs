// Veyr and Tavin use the project's palette and the approved raid mockup silhouettes.
import { PixelCanvas } from '../tools/canvas.mjs';
import { renderRaidFoes } from './raid-foes.mjs';
import { RAID_CARDS, renderRaidSkies } from './raid-cards.mjs';

const DRAGON_POSES = ['idle', 'inhale', 'breath', 'wing', 'open', 'defeat', 'rear'];
const ink = 'outline';
const shadow = 'shadow';
const scale = 'steel4';
const light = 'gray3';
const rim = 'steel3';
const bronze = 'wood2';
const gold = 'wood1';

function renderDragon(pose) {
  const c = new PixelCanvas(160, 88);
  // Keep clearance for the breath on the left, and compress the fallen pose to its foot line.
  const xx = x => Math.round(42 + (x - 51) * .67);
  const yy = y => pose === 'defeat' ? Math.round(80 - (74 - y) * .52) : y + 7;
  const poly = (color, ...points) => {
    const shape = [];
    for (let i = 0; i < points.length; i += 2) shape.push([xx(points[i]), yy(points[i + 1])]);
    c.paint(c.mask().polygon(shape), color);
  };
  const rect = (color, x, y, w, h = 1) => c.paint(c.mask().rect(xx(x), yy(y), Math.max(1, xx(x + w) - xx(x)), Math.max(1, yy(y + h) - yy(y))), color);
  const line = (color, x1, y1, x2, y2, thickness = 1) => c.paint(c.mask().line(xx(x1), yy(y1), xx(x2), yy(y2), thickness), color);
  // Far wing against the sky and the upward hook of the tail.
  poly(ink, 119, 51, 97, 24, 84, 27, 90, 17, 105, 8, 122, 8, 119, 16, 129, 22, 128, 27, 141, 43, 142, 54);
  poly('stone5', 120, 47, 101, 23, 93, 25, 99, 17, 111, 11, 119, 10, 114, 15, 125, 22, 124, 27, 139, 46);
  poly('wood4', 102, 23, 110, 14, 117, 11, 113, 17, 121, 22, 119, 25, 128, 33, 128, 36, 116, 32);
  poly(ink, 150, 55, 177, 59, 194, 55, 206, 49, 211, 42, 208, 36, 214, 39, 215, 46, 211, 54, 198, 63, 174, 69, 152, 67);
  poly(shadow, 151, 57, 180, 62, 197, 57, 211, 48, 213, 41, 214, 46, 210, 53, 196, 61, 175, 67, 152, 65);
  poly(light, 171, 60, 183, 61, 196, 57, 207, 51, 211, 45, 211, 49, 200, 58, 187, 63, 174, 64);
  poly(bronze, 197, 55, 206, 49, 211, 43, 210, 39, 213, 41, 212, 46, 208, 51);
  poly(shadow, 116, 51, 133, 50, 134, 61, 128, 65, 124, 70, 115, 72, 111, 69, 120, 63);
  poly(shadow, 148, 48, 165, 56, 169, 64, 166, 70, 154, 71, 151, 68, 157, 63, 150, 59);

  // Near wing. The sweep moves the membrane hinge toward the players.
  const shift = pose === 'wing' ? -21 : pose === 'rear' ? 3 : pose === 'defeat' ? 15 : 0;
  const lift = pose === 'rear' ? -8 : pose === 'defeat' ? 18 : pose === 'open' ? 4 : 0;
  const wing = (color, ...points) => poly(color, ...points.map((value, index) => {
    if (index % 2 === 0) return value + Math.round(shift * Math.max(0, (48 - points[index + 1]) / 48));
    return value + Math.round(lift * Math.max(0, (48 - value) / 48));
  }));
  wing(ink, 118, 48, 126, 32, 135, 22, 144, 16, 151, 8, 162, 5, 179, 5, 186, 8, 199, 11, 210, 18, 201, 17, 187, 19, 182, 24, 184, 31, 177, 28, 167, 31, 160, 37, 163, 43, 155, 41, 144, 46, 137, 56);
  wing('wood4', 123, 46, 132, 31, 146, 19, 153, 11, 165, 8, 178, 7, 185, 10, 198, 13, 204, 16, 193, 16, 185, 19, 180, 24, 181, 27, 176, 25, 167, 28, 158, 35, 158, 39, 153, 38, 143, 43, 136, 53);
  wing('wood3', 133, 34, 148, 21, 154, 14, 167, 10, 182, 10, 192, 13, 180, 15, 169, 16, 164, 21, 161, 27, 152, 31, 145, 36, 135, 40);
  wing('wood3', 168, 23, 175, 19, 183, 17, 187, 15, 197, 15, 187, 18, 181, 23, 179, 26, 174, 25, 164, 29);
  wing('leather2', 150, 22, 155, 15, 165, 11, 180, 10, 175, 12, 165, 13, 155, 19);
  wing('shadow', 138, 41, 151, 32, 161, 22, 170, 17, 181, 16, 170, 19, 162, 26, 156, 33, 153, 38, 146, 41, 140, 47);
  wing('skin3', 126, 43, 132, 32, 145, 21, 151, 13, 160, 8, 173, 7, 177, 8, 166, 10, 156, 14, 149, 23, 134, 37, 130, 45);
  wing('wood1', 131, 35, 143, 24, 149, 18, 147, 23, 134, 36);
  wing('wood2', 164, 22, 170, 16, 185, 13, 191, 14, 174, 17, 166, 22);

  // Heavy shoulders and a serpentine neck. Open chest exposes the amber seam.
  const exposed = pose === 'open';
  const hot = pose === 'inhale' || pose === 'breath';
  const headDrop = pose === 'defeat' ? 19 : exposed ? 4 : pose === 'wing' || pose === 'breath' ? 2 : 0;
  poly(ink, 76, 42 + headDrop, 91, 34, 106, 31, 122, 36, 135, 42, 150, 41, 163, 46, 173, 55, 172, 63, 163, 68, 150, 69, 141, 65, 132, 64, 119, 61, 109, 63, 102, 65, 94, 62, 88, 57, 80, 52 + headDrop, 73, 51 + headDrop);
  poly(scale, 79, 44 + headDrop, 92, 36, 107, 33, 121, 38, 135, 44, 150, 43, 162, 48, 171, 55, 168, 62, 161, 66, 150, 67, 131, 62, 120, 59, 110, 61, 101, 63, 93, 59, 88, 53, 80, 50 + headDrop);
  poly(light, 81, 44 + headDrop, 93, 37, 107, 34, 117, 37, 124, 43, 111, 43, 100, 45, 92, 50, 89, 48, 80, 49 + headDrop);
  poly(light, 119, 40, 134, 45, 149, 44, 161, 49, 168, 55, 158, 53, 151, 54, 143, 52, 136, 52, 126, 49);
  poly(shadow, 105, 57, 116, 51, 128, 50, 137, 54, 149, 55, 161, 54, 167, 56, 166, 62, 156, 65, 142, 64, 129, 60, 118, 57, 109, 61, 102, 62);
  poly('wood4', 82, 47 + headDrop, 89, 47 + headDrop, 95, 49, 103, 46, 111, 44, 117, 46, 116, 53, 110, 55, 104, 61, 99, 61, 94, 58, 89, 53, 82, 51 + headDrop);
  poly(hot ? 'leather1' : 'wood3', 85, 48 + headDrop, 90, 48 + headDrop, 95, 51, 103, 49, 113, 46, 115, 48, 111, 53, 104, 58, 99, 60, 93, 54);
  poly(exposed ? 'fire3' : hot ? 'gold2' : 'leather1', 91, 50, 97, 52, 104, 50, 113, 47, 111, 51, 102, 55, 96, 56);
  poly(exposed ? 'fire1' : 'wood2', 98, 55, 105, 51, 115, 48, 113, 51, 107, 56, 100, 59);
  // Neck ridges, breast plate articulation, irregular bands of dorsal scales.
  [[95, 36, 8], [107, 37, 7], [122, 44, 6], [130, 47, 6], [142, 47, 7], [151, 49, 6], [158, 52, 5], [139, 55, 5], [146, 56, 6], [153, 57, 5], [161, 56, 3]].forEach(([x, y, w], i) => {
    rect(i < 2 ? rim : 'gray3', x, y, w);
    rect(shadow, x + 2, y + 2, w - 1);
  });
  [[88, 39], [95, 36], [104, 32], [112, 34], [121, 38], [140, 43], [148, 43], [156, 46], [164, 50]].forEach(([x, y], i) => {
    poly(i % 2 ? bronze : 'wood1', x, y + 1, x + 1, y - 3, x + 4, y - 1, x + 6, y + 3, x + 3, y + 3);
  });
  line('fur3', 94, 52, 97, 56);
  line('fur3', 103, 50, 104, 54);
  line('fur3', 109, 48, 109, 52);
  if (exposed) line('fire2', 107, 55, 114, 49, 2);

  // Foreclaw and hindclaw over the ground plane.
  poly(ink, 126, 49, 136, 52, 136, 58, 130, 62, 129, 68, 124, 72, 111, 74, 107, 72, 110, 69, 117, 67, 119, 63, 117, 59, 119, 54);
  poly(scale, 125, 52, 132, 53, 134, 57, 128, 61, 126, 67, 123, 70, 111, 72, 115, 69, 120, 68, 122, 63, 120, 58);
  poly(light, 125, 53, 130, 54, 132, 56, 126, 59, 124, 63, 122, 64, 122, 58);
  poly(ink, 152, 49, 165, 52, 174, 60, 174, 65, 168, 68, 164, 72, 152, 74, 147, 73, 148, 70, 154, 67, 156, 63, 151, 59, 148, 54);
  poly(scale, 153, 51, 165, 54, 172, 61, 171, 64, 166, 67, 163, 70, 159, 72, 150, 72, 156, 68, 158, 63, 153, 58, 151, 55);
  poly(light, 154, 52, 162, 54, 168, 58, 165, 60, 158, 58, 154, 56);
  [[111, 71], [116, 71], [150, 71], [154, 71], [159, 70]].forEach(([x, y]) => {
    poly('canvas3', x - 1, y + 2, x, y, x + 3, y, x + 2, y + 2);
  });

  // Side of the face, horn, eye, and two rows of teeth in the lit throat.
  const head = (color, ...points) => poly(color, ...points.map((n, i) => i % 2 ? n + headDrop : n));
  head(ink, 51, 45, 54, 39, 65, 36, 71, 31, 76, 32, 80, 25, 86, 20, 85, 27, 83, 34, 90, 39, 90, 46, 84, 53, 73, 56, 63, 55, 56, 52, 54, 50, 61, 49, 54, 48);
  head(scale, 53, 45, 56, 40, 66, 38, 72, 33, 80, 34, 87, 39, 87, 46, 82, 51, 72, 53, 64, 52, 59, 51, 68, 49, 55, 47);
  head(light, 54, 43, 57, 40, 67, 39, 73, 34, 79, 35, 85, 39, 81, 40, 76, 39, 70, 43, 63, 44);
  head(rim, 57, 41, 66, 40, 71, 37, 69, 40, 62, 42, 55, 44);
  head(bronze, 77, 34, 80, 28, 84, 23, 84, 27, 82, 33, 80, 36);
  head(gold, 79, 33, 81, 28, 84, 25, 83, 28, 81, 32);
  head('leather2', 76, 42, 82, 37, 86, 39, 86, 44, 83, 49, 79, 50, 80, 46);
  head(gold, 78, 42, 82, 38, 85, 40, 83, 45, 80, 46, 81, 43);
  head(ink, 63, 40, 66, 40, 66, 42, 62, 42);
  rect('shadow', 71, 37 + headDrop, 7, 4);
  rect(pose === 'defeat' ? 'stone5' : 'sand2', 72, 38 + headDrop, 5, 2);
  rect(pose === 'defeat' ? 'stone5' : 'fire1', 72, 38 + headDrop, 2);
  rect('skin4', 76, 39 + headDrop, 1);
  head(hot ? 'crimson1' : 'skin4', 54, 46, 61, 45, 70, 44, 78, 45, 78, 47, 71, 50, 63, 50, 68, 48, 60, 48);
  head(hot ? 'sand2' : 'dskin1', 56, 46, 64, 46, 71, 45, 75, 46, 72, 48, 65, 48);
  [[58, 46], [63, 46], [68, 45]].forEach(([x, y]) => head('canvas2', x, y - 1, x + 2, y - 1, x + 1, y + 2));
  head('canvas2', 67, 50, 69, 47, 70, 50);
  head(light, 59, 52, 66, 53, 73, 52, 79, 50, 77, 53, 71, 55, 64, 54);

  // Each telegraph has a distinct silhouette or motion cue, plus the UI's text.
  if (pose === 'inhale') {
    line('dskin1', 33, 49, 41, 51);
    line('leather1', 43, 51, 52, 47);
    line('wood1', 41, 43, 47, 46);
    rect('gold1', 48, 45, 2, 2);
    rect('wood1', 51, 46, 2);
    rect('skin3', 37, 46, 1);
    rect('skin3', 45, 54, 1);
  }
  if (pose === 'breath') {
    poly('skin4', 58, 45, 43, 43, 37, 37, 28, 38, 33, 43, 23, 44, 13, 39, 4, 40, 10, 46, 0, 50, 0, 58, 11, 61, 4, 67, 23, 63, 29, 58, 27, 69, 39, 62, 47, 53, 58, 49);
    poly('fire4', 57, 46, 44, 45, 38, 40, 37, 45, 28, 47, 14, 43, 15, 49, 0, 53, 10, 56, 18, 56, 11, 62, 25, 58, 36, 53, 33, 61, 43, 55, 50, 50);
    poly('wood1', 56, 47, 44, 47, 38, 44, 37, 48, 24, 49, 17, 47, 17, 51, 7, 54, 20, 54, 32, 51, 38, 51, 38, 55, 47, 51);
    poly('gold1', 56, 47, 40, 48, 32, 50, 22, 50, 16, 53, 31, 52, 41, 50, 50, 50);
    rect('gold2', 8, 38, 3);
    rect('dskin1', 24, 63, 4);
    rect('gold2', 16, 61, 1);
    rect('leather1', 31, 40, 2);
  }
  if (pose === 'wing') {
    line('fur2', 21, 43, 45, 38);
    line('canvas3', 32, 47, 49, 43);
    line('stone3', 10, 53, 31, 51);
    line('fur2', 40, 60, 65, 58);
    line('stone3', 29, 65, 43, 63);
    line('fur2', 69, 68, 91, 65);
    [[17, 61], [29, 57], [34, 66], [62, 64], [69, 61], [92, 64]].forEach(([x, y], i) => rect(i % 2 ? 'sand4' : 'stone4', x, y, 2, 2));
  }
  if (exposed) {
    rect('gold1', 108, 55, 3);
    rect('wood1', 116, 47, 2);
    rect('wood1', 101, 61, 2);
    rect('sand1', 104, 54, 2);
  }

  return c;
}

/** Squared brass ribs and a square flame for the signal station, Tavin and his trophy. */
export function paintSignalLantern(canvas, x, y) {
  const m = () => canvas.mask();
  canvas.stamp(m().rect(x - 3, y - 17, 7, 7).subtract(m().rect(x - 1, y - 15, 3, 4)), 'gold3');
  canvas.stamp(m().rect(x - 5, y - 12, 11, 12), 'wood3');
  canvas.paint(m().rect(x - 3, y - 10, 7, 8), 'fire3');
  canvas.paint(m().rect(x - 1, y - 8, 3, 4), 'fire1');
  for (const offset of [-4, 3]) canvas.paint(m().rect(x + offset, y - 10, 1, 9), 'gold2');
  canvas.paint(m().rect(x - 6, y - 13, 13, 2), 'wood2');
  canvas.paint(m().rect(x - 5, y - 13, 11, 1), 'gold2');
  canvas.paint(m().rect(x - 6, y - 1, 13, 2), 'wood2');
  canvas.paint(m().rect(x - 5, y - 1, 11, 1), 'gold3');
}

export function renderSignalLanternTrophy() {
  const c = new PixelCanvas(24, 24);
  c.stamp(c.mask().polygon([[6, 19], [18, 19], [20, 22], [4, 22]]), 'wood3');
  c.paint(c.mask().rect(7, 20, 11, 1), 'wood1');
  paintSignalLantern(c, 12, 19);
  return c;
}

/** A young routekeeper holding his work lamp. Charcoal coat, brass clasp and patched gloves. */
function renderTavin() {
  const c = new PixelCanvas(64, 64);
  const m = () => c.mask();
  const poly = (color, ...points) => c.paint(m().polygon(points), color);
  const shape = (color, ...points) => c.stamp(m().polygon(points), color);
  shape('steel4', [12,59], [14,49], [23,42], [29,39], [29,35], [39,35], [41,40], [49,42], [55,48], [59,59], [53,62], [17,62]);
  poly('shadow', [37,41], [43,41], [52,45], [56,51], [58,59], [51,61], [40,61]);
  poly('gray3', [14,57], [18,48], [29,42], [33,47], [22,51], [20,59]);
  poly('steel3', [19,48], [27,43], [30,44], [26,47], [19,50]);
  poly('stone5', [22,59], [24,53], [37,47], [38,50], [28,57], [27,61]);
  poly('wood2', [22,57], [24,53], [38,46], [40,49], [28,57], [26,60]);
  c.paint(m().line(24,54,38,47), 'wood1');
  shape('skin3', [28,30], [40,30], [40,39], [35,44], [29,40]);
  poly('skin2', [29,34], [38,35], [36,40], [30,39]);
  shape('steel3', [20,43], [26,39], [32,45], [36,45], [41,39], [48,43], [42,50], [34,49], [25,48]);
  poly('teal4', [27,42], [32,44], [39,44], [42,41], [43,44], [39,48], [29,48]);
  c.paint(m().line(29,45,38,45), 'teal2');
  c.stamp(m().rect(34, 46, 4, 3), 'gold3');
  c.paint(m().rect(34, 46, 3, 1), 'gold2');
  shape('skin2', [21,14], [26,9], [37,9], [45,15], [46,24], [46,30], [41,37], [36,40], [30,39], [22,33], [20,23]);
  shape('skin3', [18,21], [23,21], [24,29], [20,30], [17,27]);
  poly('skin3', [36,14], [43,16], [45,22], [44,29], [41,34], [37,37], [31,36], [36,33], [38,29]);
  poly('skin1', [24,19], [29,16], [35,16], [36,24], [34,27], [28,27], [25,30], [23,25]);
  poly('skin2', [34,22], [35,26], [38,29], [36,31], [33,29]);
  c.paint(m().line(34, 23, 34, 27), 'skin1');
  c.paint(m().line(24, 21, 30, 21), 'wood3');
  c.paint(m().line(36, 21, 41, 22), 'wood4');
  c.paint(m().line(25, 23, 29, 23), 'outline');
  c.paint(m().line(37, 23, 40, 24), 'outline');
  c.paint(m().rect(26, 24, 2, 1), 'steel1');
  c.paint(m().rect(38, 24, 2, 1), 'steel1');
  c.paint(m().line(30, 33, 36, 34), 'skin4');
  c.paint(m().line(31, 35, 35, 35), 'skin1');
  shape('wood4', [18,23], [17,15], [20,11], [18,10], [25,7], [24,5], [33,4], [38,6], [45,6], [43,9],
    [49,12], [48,22], [45,26], [43,18], [39,19], [39,14], [33,17], [33,14], [26,19], [26,17], [22,23], [21,27]);
  poly('wood3', [19,15], [24,10], [31,6], [36,7], [43,7], [41,10], [47,13], [45,20], [43,16], [38,16], [40,12], [33,15], [34,12], [24,18]);
  c.paint(m().curve([[22,12], [27,9], [32,8], [36,8], [39,9]], 1), 'wood2');
  c.paint(m().line(27,12,33,9), 'skin4');
  shape('gray4', [15,49], [17,45], [23,45], [27,50], [24,56], [18,57], [14,54]);
  poly('steel3', [15,49], [19,46], [23,47], [23,50], [18,51], [16,53]);
  poly('canvas3', [17,49], [21,48], [22,51], [18,52]);
  c.paint(m().line(18,49,20,51), 'wood2');
  paintSignalLantern(c, 12, 58);
  return c;
}

export function renderRaidArt() {
  const atlas = 'raid-art';
  const dragon = Object.fromEntries(DRAGON_POSES.map(pose => [pose, `veyr/${pose}`]));
  const tavin = 'tavin-portrait';
  const dragons = DRAGON_POSES.map(pose => ({ name: dragon[pose], canvas: renderDragon(pose), anchorX: 104, anchorY: 81 }));
  const { frames, ...actors } = renderRaidFoes(atlas, dragons.find(f => f.name === dragon.breath).canvas);
  return {
    atlas, dragon, tavin, ...actors, cards: RAID_CARDS,
    frames: [
      ...dragons,
      { name: tavin, canvas: renderTavin(), anchorX: 32, anchorY: 62 },
      ...renderRaidSkies(),
      ...frames,
    ],
  };
}
