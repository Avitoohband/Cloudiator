// Meadow brushes for expedition scenery. Art is centred on the footprint at
// ground level. The anchor in the map is its north vertex.
import { hashSeed } from '../tools/random.mjs';
import { createPixelContext, toPropCanvas } from '../tools/pixel-context.mjs';
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';
import { cornerWeight, diamondRow, valueNoise } from './tiles.mjs';

export function stand(name, art, w = 1, d = 1, options = {}) {
  return spriteFrame(name, art, {
    footprint: { w, d }, anchorAt: [art.ax - 16 * (w - d), art.ay - 8 * (w + d)],
    occludes: true, ...options,
  });
}

export function prop(name, paint, w = 1, d = 1, options = {}) {
  const art = sprite(480, 400, 240, 268, g => paint(ink(g, hashSeed(name)), g));
  return stand(name, art, w, d, options);
}

export const floor = (name, paint) => prop(name, paint, 1, 1,
  { layer: 'floor', walkable: true, occludes: false, sortY: 0 });

// Bands from base to second material. Use Meadow's corner weights to meet
// neighbouring tiles. Only pack combinations present in the finished map.
export function terrainTiles(map, surfaces) {
  return map.groundFrames.map(name => {
    const [key, bits] = name.split('/');
    const bands = surfaces[key];
    const mask = Number(bits);
    const noise = valueNoise(hashSeed(name));
    const g = createPixelContext(64, 32);
    const brush = ink(g, hashSeed('marks/' + name));
    // Cut stone and metal floors meet on straight seams. Paint them
    // around the tile centre, then clip to the exact diamond scanlines.
    if (typeof bands === 'function') {
      g.translate(32, 16);
      bands(brush);
      const canvas = toPropCanvas(g);
      for (let y = 0; y < 32; y++) {
        const [a, b] = diamondRow(y);
        const start = y * 64;
        canvas.data.fill(0, start * 4, (start + a) * 4);
        canvas.data.fill(0, (start + b + 1) * 4, (start + 64) * 4);
      }
      return { name, canvas, anchorX: 32, anchorY: 0 };
    }
    const { int, rect, pick } = brush;
    const material = [];
    for (let y = 0; y < 32; y++) {
      const [a, b] = diamondRow(y);
      for (let x = a; x <= b; x++) {
        const t = mask === 0 ? 0 : mask === 15 ? 1 : cornerWeight(mask, noise, x, y);
        const band = bands.find(([edge]) => t <= edge) ?? bands.at(-1);
        material[y * 64 + x] = band;
        rect(x, y, 1, 1, band[1]);
      }
    }
    for (let i = 0; i < 32; i++) {
      const y = int(1, 30);
      const [a, b] = diamondRow(y);
      const x = int(a, b);
      const band = material[y * 64 + x];
      const [, , marks, length = 4] = band;
      const colour = pick(marks);
      const n = int(1, length);
      for (let j = 0; j < n && x+j <= b && material[y * 64 + x+j] === band; j++) rect(x+j, y, 1, 1, colour);
      if (i % 3 === 0 && material[y * 64 + x - 64] === band) rect(x, y-1, 1, 1, marks[0]);
    }
    return { name, canvas: toPropCanvas(g), anchorX: 32, anchorY: 0 };
  });
}

// Two separate blends (e.g. grass to trail and grass to water) share the
// unpainted base. Keep at least one base vertex between them.
export function paintGround(b, land, edge, boundary, path) {
  const at = (x, y) => boundary(x - .5, y - .5);
  b.paintVertices((x, y) => at(x, y) || (path(x - .5, y - .5)
    && ![-1, 0, 1].some(dx => [-1, 0, 1].some(dy => at(x + dx, y + dy)))));
  return (x, y) => at(x, y) || at(x+1, y) || at(x, y+1) || at(x+1, y+1) ? edge : land;
}

export function shadow(name, size, colour) {
  return floor(name, ({ oval }) => {
    oval(size * .35, 4, size, size * .36, colour + '48');
    oval(3, 2, size * .58, size * .24, colour + '65');
  });
}

// A near-bank tree can hang over a fight from several rows away.
export function inFrontOf(points, x, y, halfWidth, height) {
  return points.some(([u, v]) => {
    const dy = (x + y - u - v) * 16;
    return dy >= 0 && dy < height && Math.abs(x - y - u + v) * 32 <= halfWidth;
  });
}

// Canvas shelter at the safe point, with open flaps, stitched fly and guy lines.
export function shelter(trim) {
  return prop('tent-small', ({ line, poly, path, rect, oval }) => {
    const seam = '#683743';
    oval(4, 5, 56, 18, '#39283a66');
    for (const s of [-1, 1]) {
      line(-13,-51,s*60,4,seam,2); line(-13,-52,s*60,3,'#ffe195');
      rect(s*60-1,0,3,9,seam);
    }
    poly([[-52,0],[-14,-55],[26,-38],[-10,19]],'#f4ca8e',seam);
    for (let k=0;k<4;k++) {
      const x=-14+k*10, y=-55+k*4;
      poly([[x,y],[x+9,y+5],[x-21,y+49],[x-38,y+55]],k%2?'#fbe3b0':'#fff2cf');
      line(x,y,x-38,y+55,'#ce9464');
    }
    poly([[-52,0],[-48,-7],[-5,11],[-10,19]],trim,seam);
    poly([[-10,19],[26,-38],[52,-1]],'#bb8362',seam);
    poly([[1,15],[26,-34],[40,3]],'#37202a',seam);
    poly([[25,-34],[13,4],[-7,16]],'#eac591');
    poly([[26,-36],[37,-6],[50,-1]],'#f4ca8e');
    path([[-10,18],[26,-38],[52,-1]],trim,3);
    line(-17,-56,28,-38,seam,3); line(-17,-57,28,-39,'#ffde84');
    line(26,-48,26,6,seam,3); line(25,-47,25,5,'#e2ae79');
    poly([[26,-48],[45,-52],[39,-45],[47,-41],[26,-38]],trim,seam);
    for (let i=0;i<10;i++) rect(-48+4*i,-3+2*i,2,2,'#ffd884');
  },2,2);
}
