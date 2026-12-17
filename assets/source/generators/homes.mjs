// Original Homes art, adapted from the approved mockup. The backdrop holds the room fixtures;
// packed sprites and precise anchors let the client show a gladiator and the player's trophy selections.
import { PixelCanvas } from '../tools/canvas.mjs';
import { createRandom, hashSeed } from '../tools/random.mjs';
import { finishProp, propCanvas } from './props.mjs';
import { renderSignalLanternTrophy } from './raid-art.mjs';

const WIDTH = 352, HEIGHT = 192;
const INK = {
  line: 'outline', shade: 'shadow', oak: 'wood1', wood: 'wood2', beam: 'wood3', bark: 'wood4',
  linen: 'canvas1', cream: 'canvas2', straw: 'canvas3', lime: 'stone1', stone: 'stone3', slate: 'stone4', coal: 'stone5',
  metal: 'steel1', iron: 'steel3', plate: 'steel4', gold: 'gold2', light: 'gold1', brass: 'gold3',
  aqua: 'teal1', mint: 'teal2', jade: 'teal3', blue: 'teal4',
  coral: 'crimson1', red: 'crimson2', rust: 'crimson3', wine: 'crimson4', violet: 'violet1',
  sky: 'sky1', white: 'fire1', flame: 'fire3', sand: 'sand3', dune: 'sand4', sunny: 'sand2',
  grass: 'grass3', moss: 'grass4', forest: 'leaf2', dark: 'leaf3', leaf: 'leaf1',
};

function homeBrush(canvas) {
  const dot = (x, y, ink) => canvas.set(x, y, INK[ink] ?? ink);
  function rect(x, y, w, h, ink) {
    const left = Math.round(x), top = Math.round(y);
    for (let row = top; row < top + h; row += 1) {
      for (let col = left; col < left + w; col += 1) dot(col, row, ink);
    }
  }
  function line(a, b, ink, size = 1) {
    let x = Math.round(a[0]), y = Math.round(a[1]);
    const endX = Math.round(b[0]), endY = Math.round(b[1]);
    const dx = Math.abs(endX - x), dy = -Math.abs(endY - y);
    const stepX = x < endX ? 1 : -1, stepY = y < endY ? 1 : -1;
    let error = dx + dy;
    for (;;) {
      if (size === 1) dot(x, y, ink);
      else rect(x, y, size, size, ink);
      if (x === endX && y === endY) return;
      const e2 = error * 2;
      if (e2 >= dy) { error += dy; x += stepX; }
      if (e2 <= dx) { error += dx; y += stepY; }
    }
  }
  function poly(points, ink, stroke) {
    const shape = canvas.mask().polygon(points);
    const left = Math.max(0, Math.floor(Math.min(...points.map(([x]) => x))));
    const top = Math.max(0, Math.floor(Math.min(...points.map(([, y]) => y))));
    const right = Math.min(canvas.width, Math.ceil(Math.max(...points.map(([x]) => x))));
    const bottom = Math.min(canvas.height, Math.ceil(Math.max(...points.map(([, y]) => y))));
    for (let y = top; y < bottom; y += 1) {
      for (let x = left; x < right; x += 1) if (shape.has(x, y)) dot(x, y, ink);
    }
    if (stroke) points.forEach((point, i) => line(point, points[(i + 1) % points.length], stroke));
  }
  return { rect, line, poly };
}

// Positions use the camp's 64 × 32 projection. One drawing-plan unit here is 7/8 of a camp tile.
const ROOM_TILE = 7 / 8;
function project(u, v, z = 0) {
  return [Math.round(176 + 32 * ROOM_TILE * (u - v)), Math.round(43 + 16 * ROOM_TILE * (u + v) - z)];
}

function prismAt(brush, projection) {
  const slab = (u, v, w, d, z = 0) => [projection(u, v, z), projection(u + w, v, z),
    projection(u + w, v + d, z), projection(u, v + d, z)];
  function box(u, v, width, depth, base, height, top, left, right, edge = 'bark') {
    const [, b, c, d] = slab(u, v, width, depth, base);
    const [e, f, g, h] = slab(u, v, width, depth, base + height);
    brush.poly([d, c, g, h], left, edge);
    brush.poly([c, b, f, g], right, edge);
    brush.poly([e, f, g, h], top, edge);
  }
  return { slab, box };
}

// The themed rooms share this grid, brush and projection.
export { WIDTH, HEIGHT, INK, homeBrush, project, prismAt };

const east = (a, b, low, high) => [project(a, 0, high), project(b, 0, high), project(b, 0, low), project(a, 0, low)];

function classicShell(level) {
  const canvas = new PixelCanvas(WIDTH, HEIGHT);
  const brush = homeBrush(canvas);
  const { rect, line, poly } = brush;
  const { slab, box } = prismAt(brush, project);
  const west = (a, b, low, high) => [project(0, a, high), project(0, b, high), project(0, b, low), project(0, a, low)];
  const random = createRandom(hashSeed('homes/cutaway'));
  const roll = max => random.int(0, max - 1);
  rect(0, 0, 352, 192, 'dark');
  poly([[0,79],[157,15],[352,112],[352,192],[0,192]], 'forest');
  poly([[0,147],[153,57],[352,155],[352,192],[0,192]], 'moss');
  for (let i = 0; i < 500; i++) {
    const x = roll(352), y = roll(192), ink = ['grass','forest','dark'][i % 3];
    rect(x, y, 1 + roll(3), 1, ink);
    if (i % 13 === 0) line([x,y],[x-2,y-4],ink);
  }
  poly(slab(-0.25,-0.16,5.68,5.57), 'dark');
  if (!level) {
    poly(slab(0,0,5.2,5.2), 'dune','bark');
    poly(slab(.10,.10,5,5), 'sand','sunny');
    for (let i = 0; i < 265; i++) {
      const [x,y] = project(.17 + roll(466)/100,.17 + roll(466)/100);
      rect(x,y,1+roll(2),1,['sunny','dune','wood'][i%3]);
    }
    const stakes = [[.15,.15],[4.98,.15],[4.98,4.98],[.15,4.98]];
    stakes.forEach((point,i) => {
      const next = stakes[(i+1)%stakes.length];
      line(project(...point,8),project(...next,8),'bark',2);
      line(project(...point,9),project(...next,9),'cream');
    });
    for (const [u,v] of stakes) box(u-.05,v-.05,.14,.14,0,14,'oak','wood','beam');
    for (const [u,v] of [[.74,3.39],[4.3,.93],[3.06,4.55],[1.22,.91]]) {
      const [x,y] = project(u,v);
      poly([[x-6,y],[x-3,y-3],[x+3,y-4],[x+6,y],[x+3,y+2],[x-3,y+2]],'stone','dune');
      rect(x-1,y-3,4,1,'lime');
    }
    box(1.18,2.2,.53,.58,0,8,'oak','wood','beam');
    box(1.1,2.3,.70,.13,8,2,'oak','beam','bark');
    box(1.12,2.55,.66,.13,8,2,'oak','wood','beam');
    const [pegX,pegY] = project(3.68,2.83);
    poly([[pegX-7,pegY+1],[pegX+5,pegY-5],[pegX+12,pegY-1],[pegX+1,pegY+6]],'sunny','dune');
    line([pegX+2,pegY+3],[pegX+8,pegY], 'sand');
    return canvas;
  }

  const width = 5.18;
  box(0,0,width,width,0,3,'wood','beam','bark');
  for (let i = 0; i < 21; i++) {
    const step = width/21, v = i*step;
    poly(slab(0,v,width,step,3), i%3 === 1 ? 'wood' : 'oak');
    line(project(0,v,3),project(width,v,3), i%2 ? 'wood' : 'beam');
    const joint = 1.15 + (i*7%13)/5;
    line(project(joint,v+.03,3),project(joint,v+step,3),'beam');
    for (let j = 0; j < 8; j++) {
      const u = .12 + roll(473)/100, a = v+.08+roll(10)/100;
      line(project(u,a,3),project(Math.min(width-.06,u+.05+roll(18)/100),a,3),'wood');
    }
  }
  line(project(0,width,3),project(width,width,3),'bark');
  line(project(width,width,3),project(width,0,3),'bark');
  for (const [wall, color] of [[west,level>1?'cream':'wood'],[east,level>1?'straw':'beam']]) {
    poly(wall(0,width,3,41),color,'line');
    poly(wall(0,width,3,12),level>1?'slate':'bark');
    for (const height of [13,20,29,38]) {
      const trim = wall(.02,width-.02,height,height+1);
      line(trim[0],trim[1],level>1?'oak':'beam');
    }
    poly(wall(0,width,38,43),'beam','bark');
    const rail = wall(0,width,42,43);
    line(rail[0],rail[1],'oak');
    for (const post of [.05,1.68,3.31,width-.12]) poly(wall(post,post+.115,3,41),'wood','bark');
  }
  poly(west(2.12,3.12,17,37),'bark','line');
  poly(west(2.25,2.99,20,34),'sky','oak');
  poly(west(2.25,2.99,20,24),'leaf');
  poly(west(2.58,2.64,20,34),'beam');
  poly(west(2.25,2.99,26,27),'beam');
  poly(west(2.06,3.17,16,18),'oak','bark');
  return canvas;
}

function classicDoor() {
  const canvas = new PixelCanvas(WIDTH, HEIGHT);
  const brush = homeBrush(canvas);
  const { rect, poly } = brush;
  const { box } = prismAt(brush, project);
  poly(east(3.47,4.52,4,37),'line','bark');
  poly(east(3.54,4.44,4,35),'shade','oak');
  poly(east(3.54,4.18,5,34),'beam','bark');
  for (const a of [3.69,3.86,4.03]) poly(east(a,a+.025,6,33),'wood');
  const [knobX,knobY] = project(4.04,0,16);
  rect(knobX,knobY,3,2,'gold');
  box(3.47,.05,1.05,.31,3,2,'stone','slate','coal','coal');
  return canvas;
}

function classicBanner(level) {
  const canvas = new PixelCanvas(WIDTH, HEIGHT);
  const brush = homeBrush(canvas);
  const { poly } = brush;
  if (level === 3) {
    for (const [a,b] of [[.55,1.07],[1.82,2.3]]) {
      const points = east(a,b,14,37);
      poly([points[0],points[1],points[2],project((a+b)/2,0,9),points[3]],'jade','blue');
      const [x,y] = project((a+b)/2,0,25);
      poly([[x-3,y],[x,y-4],[x+3,y],[x,y+4]],'gold');
    }
  }
  return canvas;
}

function classicRug(level) {
  const canvas = new PixelCanvas(WIDTH, HEIGHT);
  const brush = homeBrush(canvas);
  const { rect, line, poly } = brush;
  const { slab } = prismAt(brush, project);
  if (level > 1) {
    poly(slab(2.17,2.05,1.99,1.99,4),'wine','bark');
    poly(slab(2.23,2.11,1.87,1.87,4),'rust','brass');
    poly(slab(2.35,2.23,1.63,1.63,4),'red','wine');
    poly(slab(2.82,2.7,.69,.69,4),'rust','brass');
    const [x,y] = project(3.16,3.05,4);
    rect(x-1,y-1,3,3,'gold');
    for (let i = 0; i < 12; i++) line(project(2.25+i*.16,4.01,4),project(2.25+i*.16,4.16,4),'straw');
  }
  return canvas;
}

function classicFurniture(level) {
  const canvas = new PixelCanvas(WIDTH, HEIGHT);
  const brush = homeBrush(canvas);
  const { rect, line, poly } = brush;
  const { box } = prismAt(brush, project);
  box(.38,.64,.80,.75,3,4,'stone','slate','coal','coal');
  box(.38,.63,.70,.64,5,level>1?28:19,'lime','slate','coal','coal');
  const [fx,fy] = project(.74,1.27,10);
  poly([[fx-8,fy-1],[fx-8,fy-10],[fx-3,fy-15],[fx+3,fy-13],[fx+7,fy-6],[fx+7,fy+3]],'line');
  poly([[fx-5,fy-1],[fx-4,fy-7],[fx-2,fy-5],[fx,fy-10],[fx+1,fy-5],[fx+4,fy-3],[fx+4,fy+2]],'flame','wine');
  rect(fx-1,fy-3,3,3,'white');
  line([fx-7,fy+2],[fx+7,fy+5],'stone');

  for (const [u,v] of [[.39,1.57],[1.28,1.57],[.39,3.67],[1.28,3.67]]) box(u,v,.13,.13,3,6,'oak','wood','beam');
  box(.35,1.51,1.09,2.35,8,5,'oak','beam','bark');
  box(.39,1.55,1.01,2.26,13,5,'cream','straw','wood');
  box(.52,1.68,.75,.41,18,3,'linen','cream','straw','wood');
  box(.37,2.18,1.06,1.60,16,4,level>1?'jade':'rust',level>1?'blue':'wine',level>1?'mint':'red');
  line(project(.37,2.39,20),project(1.43,2.39,20),level>1?'aqua':'coral');
  line(project(.37,3.59,20),project(1.43,3.59,20),level>1?'mint':'red');
  if (level > 1) for (const u of [.61,1.10]) line(project(u,2.46,20),project(u,3.52,20),'blue');
  box(.43,4.04,.82,.63,3,7,'wood','beam','bark');
  line(project(.81,4.05,10),project(.81,4.67,10),'oak');
  const [latchX,latchY] = project(.82,4.67,6);
  rect(latchX,latchY,3,3,'brass');
  return canvas;
}

export function classicLayers(level) {
  return {
    style: classicShell(level), door: classicDoor(), rug: classicRug(level),
    banner: classicBanner(level), furniture: classicFurniture(level),
  };
}

function roomBackdrop(level) {
  if (!level) return classicShell(0);
  const { style, door, rug, banner, furniture } = classicLayers(level);
  return style.blit(door, 0, 0).blit(rug, 0, 0).blit(banner, 0, 0).blit(furniture, 0, 0);
}

function plinth(trim) {
  const canvas = new PixelCanvas(41, 39);
  const brush = homeBrush(canvas);
  const local = (u, v, z) => [20 + Math.round(28 * (u - v)), 27 + Math.round(14 * (u + v) - z)];
  const { box, slab } = prismAt(brush, local);
  brush.poly([[3, 27], [18, 19], [38, 27], [20, 36]], 'beam');
  box(-0.29, -0.29, 0.58, 0.58, 3, 3, 'stone', 'slate', 'coal', 'coal');
  box(-0.19, -0.19, 0.38, 0.38, 5, 7, 'wood', 'beam', 'bark');
  box(-0.31, -0.31, 0.62, 0.62, 12, 3, 'oak', 'wood', 'beam');
  brush.poly(slab(-0.21, -0.21, 0.42, 0.42, 16), trim, 'beam');
  return canvas;
}

const spotPlan = [
  { tile: [2.05, 3.45], button: [154, 115] }, { tile: [3.75, 1.55], button: [253, 113] },
  { tile: [1.95, 1.35], button: [207, 82] }, { tile: [4.35, 2.85], button: [235, 139] },
  { tile: [2.4, 4.65], button: [97, 130] }, { tile: [4.2, 4.4], button: [185, 158] },
];

export function renderHomes() {
  const frames = [
    ...[0, 1, 2, 3].map(level => ({ name: 'room/' + level, canvas: roomBackdrop(level), anchorX: 0, anchorY: 0 })),
    { name: 'plinth/crimson', canvas: plinth('rust'), anchorX: 20, anchorY: 27 },
    { name: 'plinth/teal', canvas: plinth('jade'), anchorX: 20, anchorY: 27 },
  ];
  const trophies = {};
  for (const id of Object.keys(homeTrophies)) {
    const name = 'trophy/' + id;
    const canvas = new PixelCanvas(24, 24);
    drawHomeTrophy(homeBrush(canvas), id, 12, 23);
    frames.push({ name, canvas, anchorX: 12, anchorY: 23 });
    trophies[id] = name;
  }
  const signalLantern = 'trophy/aerie-rescuer';
  frames.push({ name: signalLantern, canvas: renderSignalLanternTrophy(), anchorX: 12, anchorY: 23 });
  trophies['aerie-rescuer'] = signalLantern;
  const spots = spotPlan.map(({ tile, button }, index) => {
    const [standX, standY] = project(...tile);
    return { spot: index + 1, x: button[0], y: button[1], standX, standY };
  });
  const [sleepX, sleepY] = project(0.91, 1.91, 20);
  const [visitorX, visitorY] = project(4.84, 3.65, 3);
  return {
    frames,
    art: {
      atlas: 'homes', width: WIDTH, height: HEIGHT, trophies,
      sleep: { x: sleepX, y: sleepY }, visitor: { x: visitorX, y: visitorY },
      tiers: [0, 1, 2, 3].map(level => ({
        backdrop: 'room/' + level, stand: level ? (level === 3 ? 'plinth/teal' : 'plinth/crimson') : null,
        spots: spots.slice(0, level * 2),
      })),
    },
  };
}

/** A small timber doorway and one fixed lantern for the shared Camp entrance. */
export function renderHomeEntrance() {
  const prop = propCanvas(1, 1, 39);
  const brush = homeBrush(prop.c);
  const projection = (u, v, z = 0) => {
    const [x, y] = prop.g(u, v);
    return [x, y - z];
  };
  const { slab, box } = prismAt(brush, projection);
  const panel = (a, b, low, high) => [projection(a, 0.62, high), projection(b, 0.62, high),
    projection(b, 0.62, low), projection(a, 0.62, low)];
  brush.poly(slab(0.02, 0.53, 0.95, 0.4), 'beam');
  box(0.02, 0.49, 0.92, 0.33, 0, 4, 'stone', 'slate', 'coal', 'line');
  brush.poly(panel(0.08, 0.91, 3, 34), 'bark', 'line');
  brush.poly(panel(0.19, 0.78, 4, 30), 'line');
  brush.poly(panel(0.23, 0.72, 6, 28), 'beam');
  for (const board of [0.30, 0.44, 0.59]) brush.poly(panel(board, board + 0.03, 6, 26), 'wood');
  box(0.07, 0.56, 0.12, 0.19, 4, 28, 'oak', 'wood', 'beam', 'line');
  box(0.76, 0.56, 0.14, 0.19, 4, 28, 'oak', 'wood', 'beam', 'line');
  box(0.03, 0.52, 0.91, 0.24, 31, 5, 'oak', 'wood', 'beam', 'line');
  const [knobX, knobY] = projection(0.64, 0.62, 15);
  brush.rect(knobX, knobY, 3, 2, 'gold');
  const [x, y] = projection(0.82, 0.79, 24);
  brush.line([x, y - 5], [x, y - 2], 'line');
  brush.poly([[x - 3, y - 2], [x + 2, y - 4], [x + 4, y], [x + 3, y + 6], [x - 3, y + 7]], 'gold', 'line');
  brush.rect(x - 1, y, 3, 4, 'light');
  return { name: 'home-entrance', ...finishProp(prop, { walkable: true, occludes: true }) };
}

const homeTrophies = {
  wanderer: {
    body: [[-7,-5],[-7,-12],[-5,-14],[-4,-17],[3,-18],[6,-16],[7,-12],[7,-5],[5,-3],[-5,-3]], color:'jade',
    details: [[[-5,-14],[5,-14],'aqua'],[[-5,-17],[3,-17],'cream'],[[-3,-15],[-3,-6],'brass'],[[3,-15],[3,-6],'brass'],[[-2,-8],[2,-8],'gold']],
  },
  bloodied: {
    body: [[-8,-18],[7,-18],[9,-17],[6,-15],[6,-6],[1,-9],[-4,-4],[-4,-15],[-8,-15]], color:'rust',
    details: [[[-7,-17],[7,-17],'light'],[[-6,-15],[-6,-3],'brass'],[[-3,-14],[3,-14],'coral'],[[-2,-12],[4,-10],'gold'],[[2,-13],[-1,-9],'metal']],
  },
  'den-breaker': {
    body: [[-9,-18],[-6,-16],[-4,-11],[-2,-15],[0,-15],[2,-10],[4,-16],[8,-18],[8,-12],[6,-7],[2,-3],[-3,-3],[-7,-8]], color:'straw',
    details: [[[-8,-16],[-5,-9],'linen'],[[7,-17],[4,-8],'linen'],[[-4,-7],[-3,-6],'bark'],[[2,-7],[3,-6],'bark']],
  },
  'warlords-end': {
    body: [[-3,-21],[0,-23],[3,-21],[2,-19],[7,-17],[7,-7],[5,-5],[3,-6],[1,-4],[-2,-7],[-6,-6],[-8,-10],[-8,-17],[-2,-19]], color:'blue',
    details: [[[-7,-17],[6,-17],'gold'],[[-6,-15],[-6,-9],'aqua'],[[5,-15],[5,-8],'mint'],[[0,-17],[0,-3],'brass'],[[-4,-12],[3,-12],'aqua'],[[-2,-14],[2,-11],'metal']],
  },
  kingslayer: {
    body: [[-9,-16],[-5,-13],[-4,-17],[-1,-15],[1,-19],[3,-18],[5,-13],[8,-16],[7,-7],[5,-5],[-7,-5]], color:'brass',
    details: [[[-7,-8],[6,-8],'light'],[[-4,-13],[-2,-9],'gold'],[[0,-11],[2,-10],'violet']],
  },
  finalist: {
    body: [[-7,-16],[0,-19],[7,-16],[9,-13],[7,-8],[3,-4],[0,-2],[-4,-5],[-8,-9],[-9,-13]], color:'iron',
    details: [[[-7,-15],[0,-18],'metal'],[[0,-18],[7,-15],'metal'],[[-7,-13],[-5,-8],'metal'],[[6,-13],[4,-8],'plate'],[[0,-14],[0,-6],'blue'],[[-3,-11],[3,-11],'mint']],
  },
  victor: {
    body: [[-9,-16],[-5,-16],[-5,-18],[5,-18],[5,-16],[9,-16],[8,-11],[4,-9],[2,-7],[1,-4],[5,-3],[6,-1],[-6,-1],[-5,-3],[-1,-4],[-2,-7],[-4,-9],[-8,-11]], color:'brass',
    details: [[[-5,-17],[4,-17],'light'],[[-7,-14],[-5,-11],'gold'],[[-4,-15],[-2,-10],'light'],[[-3,-3],[3,-3],'gold']],
  },
};

function drawHomeTrophy(brush, id, x, y) {
  const trophy = homeTrophies[id];
  if (!trophy) return;
  const offset = ([dx, dy]) => [x + dx, y + dy];
  brush.poly(trophy.body.map(offset), trophy.color, 'line');
  for (const [a, b, ink] of trophy.details) brush.line(offset(a), offset(b), ink);
  if (id !== 'victor') brush.poly([[-6,-3],[5,-3],[8,0],[-8,0]].map(offset), 'wood', 'line');
}
