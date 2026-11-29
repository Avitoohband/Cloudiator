// Render the whole raid route and one zoomed location from render-map.mjs's shared compositor.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PixelCanvas } from './canvas.mjs';
import { encodePng } from './png.mjs';

// Five by seven display capitals for review titles and eight-pixel map markers.
const FONT = {
  A: [14,17,17,31,17,17,17], B: [30,17,17,30,17,17,30], C: [14,17,16,16,16,17,14],
  D: [28,18,17,17,17,18,28], E: [31,16,16,30,16,16,31], F: [31,16,16,30,16,16,16],
  G: [14,17,16,23,17,17,14], H: [17,17,17,31,17,17,17], I: [31,4,4,4,4,4,31],
  J: [7,2,2,2,18,18,12], K: [17,18,20,24,20,18,17], L: [16,16,16,16,16,16,31],
  M: [17,27,21,21,17,17,17], N: [17,25,21,19,17,17,17], O: [14,17,17,17,17,17,14],
  P: [30,17,17,30,16,16,16], Q: [14,17,17,17,21,18,13], R: [30,17,17,30,20,18,17],
  S: [15,16,16,14,1,1,30], T: [31,4,4,4,4,4,4], U: [17,17,17,17,17,17,14],
  V: [17,17,17,17,17,10,4], W: [17,17,17,21,21,27,17], X: [17,17,10,4,10,17,17],
  Y: [17,17,10,4,4,4,4], Z: [31,1,2,4,8,16,31],
  0: [14,17,19,21,25,17,14], 1: [4,12,4,4,4,4,14], 2: [14,17,1,2,4,8,31],
  3: [30,1,1,14,1,1,30], 4: [2,6,10,18,31,2,2], 5: [31,16,16,30,1,1,30],
  6: [14,16,16,30,17,17,14], 7: [31,1,2,4,8,8,8], 8: [14,17,17,14,17,17,14],
  9: [14,17,17,15,1,1,14], ',': [0,0,0,0,0,4,8], ' ': [0,0,0,0,0,0,0],
};

const fill = (c, x, y, w, h, color) => c.paint(c.mask().rect(x, y, w, h), color);
function text(c, value, x, y, size, color) {
  for (const [index, char] of [...value.toUpperCase()].entries()) {
    const rows = FONT[char];
    if (!rows) throw new Error(`Unknown raid review glyph ${char}`);
    for (const [row, bits] of rows.entries()) for (let col = 0; col < 5; col += 1) {
      if (!(bits & (1 << (4 - col)))) continue;
      for (let dy = 0; dy < size; dy += 1) for (let dx = 0; dx < size; dx += 1) {
        c.set(x + (index * 6 + col) * size + dx, y + row * size + dy, color);
      }
    }
  }
}

function badge(c, label, x, y, size, accent) {
  const radius = 6 * size;
  c.stamp(c.mask().ellipse(x, y, radius, radius), accent);
  text(c, label, x - 2 * size, y - 3 * size, size, 'outline');
}

/** The render is a nearest-neighbor viewport through the same composed map at both sizes. */
function viewport(c, world, box, extents, bg) {
  const [left, top, w, h] = box;
  const [centreX, centreY, sourceScale] = extents;
  fill(c, left - 1, top - 1, w + 2, h + 2, 'stone4');
  fill(c, left, top, w, h, bg);
  const project = (x, y) => [left + w / 2 + (x - centreX) * sourceScale, top + h / 2 + (y - centreY) * sourceScale];
  for (let y = 0; y < h; y += 1) {
    const sy = Math.floor(centreY + (y - h / 2) / sourceScale);
    if (sy < 0 || sy >= world.height) continue;
    for (let x = 0; x < w; x += 1) {
      const sx = Math.floor(centreX + (x - w / 2) / sourceScale);
      if (sx < 0 || sx >= world.width) continue;
      const index = (world.width * sy + sx) * 4;
      c.data.set(world.data.subarray(index, index + 4), (c.width * (top + y) + left + x) * 4);
    }
  }
  return project;
}

function dryLandBounds(map, project) {
  const centre = map.vertices.flatMap((row, y) => [...row].flatMap((v, x) => v === '1' ? [project(x, y)] : []));
  const xs = centre.map(([x]) => x), ys = centre.map(([, y]) => y);
  const left = Math.min(...xs) - 52, right = Math.max(...xs) + 64;
  const top = Math.min(...ys) - 85, bottom = Math.max(...ys) + 32;
  return { cx: (left + right) / 2, cy: (top + bottom) / 2, width: right - left, height: bottom - top };
}

function worldPoint(project, point) {
  return project(point.x + 0.5, point.y + 0.5);
}

function trace(c, points, accent, phone) {
  const r = phone ? 1.2 : 2.2;
  const step = phone ? 4 : 9;
  let offset = 0;
  for (const [i, [x1, y1]] of points.slice(1).entries()) {
    const [x0, y0] = points[i];
    const d = Math.hypot(x1 - x0, y1 - y0);
    for (let k = offset; k < d - 0.1; k += step) {
      const t = k / d;
      const x = Math.round(x0 + (x1 - x0) * t);
      const y = Math.round(y0 + (y1 - y0) * t);
      c.stamp(c.mask().ellipse(x, y, r, r), accent);
    }
    offset = (offset - d % step + step) % step;
  }
}

function keyRow(c, stage, i, x, y, accent) {
  badge(c, String(i + 1), x + 9, y + 10, 1, accent);
  text(c, stage.label, x + 26, y + 4, 2, 'canvas1');
  text(c, `${stage.minute} MIN`, x + 26, y + 26, 2, 'stone2');
}

function renderView(map, world, project, phone, whole) {
  const width = phone ? 360 : 1280, height = phone ? 780 : 720;
  const c = new PixelCanvas(width, height);
  const aerie = map.id === 'cinder-aerie';
  const title = aerie ? 'The Cinder Aerie' : 'Ironwake Redoubt';
  const accent = aerie ? 'gold2' : 'teal1';
  const back = aerie ? 'outline' : 'teal4';
  const margin = phone ? 18 : 36;
  const bodyWidth = width - margin * 2;
  fill(c, 0, 0, width, height, 'outline');
  fill(c, 0, 0, width, 3, accent);
  text(c, title, margin, phone ? 28 : 27, phone ? 3 : 4, 'canvas1');
  text(c, whole ? 'Whole map' : 'Encounter view', margin, phone ? 60 : 67, 2, accent);

  const box = [margin, 94, bodyWidth, whole ? (phone ? 280 : 528) : (phone ? 578 : 537)];
  if (whole) {
    const { cx, cy, width: artWidth, height: artHeight } = dryLandBounds(map, project);
    const scale = Math.min((bodyWidth - 8) / artWidth, (box[3] - 8) / artHeight);
    const locate = viewport(c, world, box, [cx, cy, scale], back);
    const stagePoint = p => locate(...worldPoint(project, p));
    trace(c, map.raid.route.map(stagePoint), accent, phone);
    for (const [index, stop] of map.raid.stages.entries()) {
      const [mx, my] = stagePoint(stop);
      const x = Math.round(mx), y = Math.round(my - (phone ? 9 : 15));
      c.paint(c.mask().line(x, y, x, Math.round(my), 2), 'outline');
      badge(c, String(index + 1), x, y, phone ? 1 : 2, accent);
    }
    const stride = phone ? 68 : Math.floor(bodyWidth / map.raid.stages.length);
    map.raid.stages.forEach((stop, i) => {
      const x = phone ? margin : margin + stride * i;
      const y = phone ? 398 + stride * i : 647;
      if (phone) fill(c, x + 1, y + 47, bodyWidth - 2, 1, 'stone4');
      keyRow(c, stop, i, x, y, accent);
    });
  } else {
    const stage = map.raid.stages.at(-1);
    const [px, py] = worldPoint(project, stage);
    const [ex, ey] = worldPoint(project, { x: stage.enemyX, y: stage.enemyY });
    const side = aerie ? 6 : phone ? 43 : 70;
    const locate = viewport(c, world, box, [(px + ex) / 2 + side, (py + ey) / 2 - (phone ? 30 : 48), phone ? 1 : 1.4], back);
    const [x, y] = locate(ex, ey);
    // A ring at the opponent origin identifies the reserved fight position without inventing a combatant.
    c.stamp(c.mask().ellipse(x, y, phone ? 16 : 23, phone ? 7 : 11).subtract(c.mask().ellipse(x, y, phone ? 13 : 19, phone ? 4 : 7)), accent);
    keyRow(c, stage, map.raid.stages.length - 1, margin, phone ? 704 : 654, accent);
  }
  return c;
}

export function writeRaidMapReview(out, map, world, project) {
  mkdirSync(out, { recursive: true });
  for (const phone of [false, true]) for (const whole of [false, true]) {
    const c = renderView(map, world, project, phone, whole);
    const file = join(out, `${map.id}-${whole ? 'whole' : 'scene'}-${phone ? 'phone' : 'desktop'}.png`);
    writeFileSync(file, encodePng(c.width, c.height, c.data));
    console.log(`${file} ${c.width}x${c.height}`);
  }
}
