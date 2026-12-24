// The nine camp pieces in the Meadow style (2.0.8, idea 245; Avi approved the mockup on 24 Dec 2026): the bench, the log seat,
// the table, the campfire (3 frames), the torch (3 frames), the weight rack, the weapon rack, the barrel and the well. They
// keep the frame names, footprints, sort offsets, layers and lights of the older drawings (props.mjs, which the schedule
// cards and the trip maps' campfire still use), each anchored at the north vertex of its footprint's first tile, so the camp
// map does not move. Drawn with the Meadow preview's kit (meadow-kit.mjs `sprite`, `ink`, `spriteFrame`): one unit is one
// game pixel, the sprite's origin is the ground point under the piece (the tile's centre, or the footprint's centre for the
// 2 x 1 pieces), and every solid colour is a Meadow palette literal already used by the other meadow-*.mjs generators
// (translucent ones are the same files' contact shadows; spriteFrame snaps both to the palette).
// Light from the upper left: lit faces on the left, shade on the right, dithered contact shadows cast to the lower right.
// Every seed is fixed, so the output is deterministic; the campfire and torch frames differ only in their flames.
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';

// ---- the Meadow inks used here (each copied from the preview ports named above)
const I = '#37202a', B = '#482631', W = '#613334', O = '#844037', A = '#a8633f', C = '#cf8c4d', H = '#f5bf69', Y = '#ffde84', F = '#fff9ca';
// timber of the fence and cots
const TD = '#4e332b', T1 = '#ecae5d', T2 = '#bf7942', T3 = '#97522f', T4 = '#663728', TC = '#f8be79', TB = '#60352a', TL = '#d89d58', TN = '#ffe092';
const BARK = '#77432c', BARK2 = '#894e32', BARK3 = '#9c5b36', LITE = '#e2a658';
// stone: the halls' footing (ST..SW) and the pillars' outline
const ST = '#8b6355', SL = '#af8970', SN = '#d8b088', SM = '#edc998', SW = '#ffdfa7', SD = '#4a3338', SE = '#613f3c';
// the fountain's sandstone and water
const RIM = '#fbe3b0', RIM2 = '#ffda8e', RED_S = '#6a4243', MUD = '#a16a52', SAND = '#c99262', WALL = '#8b6456';
const DEEPW = '#486a71', POOL = '#50bcb8', WATER = '#6dd3c5', PALE = '#cde5d7', WHITE = '#efffd7';
// steel and gold of the halls
const D = '#313547', S = '#42465a', M = '#626579', L = '#90a3af', E = '#cde5d7', G = '#bc772a', GD = '#f2b734';
// cloth and clay
const R = '#8b2b33', P = '#b93034', V = '#e05339', CL = ['#5f2e31', '#944232', '#c65b36', '#e47c41', '#ffa859', '#ffd185'];
const TE = '#265461', JA = '#2b766e', MI = '#52ac8d';
// the Arena's flames
const RUBY = '#fa6f39', EMBER = '#cf4932', FLAME_RED = '#b33039', GILT = '#ffc84d', CORE = '#fffbc1', BUTTER = '#fff495', HOT = '#ff7524', AMBER = '#ffae29';
// rope and straw of the dummies
const ROPE = '#76432d', WHEAT = '#efbd56', STRAW = '#c7893b';
// grass tufts of the fence runs
const TUFT = ['#567034', '#859938', '#c9d156', '#6c8d3f'];
// contact shadows (translucent, dithered by the palette snap)
const SHADOW = '#38212677', SHADOW2 = '#3f252e66', SOOT = '#4a353653';

/** A tile-local iso point from the sprite's origin: u along x, v along y (in tiles), h pixels up. */
const T = (u, v, h = 0) => [32 * (u - v), 16 * (u + v) - h];

/** A few grass blades round a foot, as the fence runs have them. */
function tufts(k, xs, y) {
  for (const x of xs) {
    k.line(x, y, x + k.pick([-1, 0, 1]), y - k.int(2, 4), k.pick(TUFT));
    k.line(x + 1, y, x + 2, y - k.int(1, 3), k.pick(TUFT));
  }
}

/** A Meadow timber post (`timber()` in the halls, drawn with the fence's cap): foot at (x, y), h tall, w wide. */
function post(k, x, y, h, w = 5, cap = true) {
  const l = x - (w >> 1);
  k.rect(l, y - h, w, h + 1, I);
  k.rect(l + 1, y - h + 1, w - 2, h - 1, T3);
  k.rect(l + 1, y - h + 1, Math.max(1, (w - 2) >> 1), h - 1, T2);
  k.line(l + 1, y - h + 1, l + 1, y - 1, T1);
  if (w > 3) k.line(l + w - 2, y - h + 3, l + w - 2, y - 1, T4);
  if (cap) { k.diamond(x, y - h, (w >> 1) + 1, 2, TC, TD); k.dot(x - 1, y - h, TN); }
}

/** An iron or rope band round a post. */
function band(k, x, y, w, c1 = TB, c2 = TL) {
  k.rect(x - (w >> 1) - 1, y - 1, w + 2, 3, c1);
  k.rect(x - (w >> 1), y, w, 1, c2);
}

// ------------------------------------------------------------------ the bench (a walkable floor seat)
// A plank bench on two splayed trestle legs, square to the screen like today's (it serves every seat round the fire and every
// table). The seat's top face is at today's height (4-6 px above the tile's centre), where the sitting pose rests.
function bench() {
  return sprite(40, 24, 20, 16, g => {
    const k = ink(g, 3101);
    const { rect, line, dot, oval, poly } = k;
    oval(2, 3, 15, 3, SHADOW);
    // trestle legs, splayed, with a stretcher between them
    for (const x of [-9, 8]) {
      poly([[x - 3, 4], [x - 1, -3], [x + 2, -3], [x + 3, 4]], TD);
      poly([[x - 2, 3], [x - 1, -2], [x + 1, -2], [x + 2, 3]], T3);
      line(x - 2, 3, x - 1, -2, T1);
      line(x + 1, -1, x + 2, 2, T4);
    }
    line(-8, 1, 7, 1, TD, 3); line(-8, 0, 7, 0, T2); dot(-1, 1, TB);
    // the seat: a lit top face of two planks, a shaded front edge, end grain on the right
    rect(-14, -8, 28, 7, TD);
    rect(-13, -7, 26, 3, LITE); rect(-13, -5, 26, 1, TL);
    line(-13, -7, 12, -7, TN);
    for (const x of [-7, 3]) dot(x, -6, TB);
    rect(-13, -4, 26, 2, T3); line(-13, -4, 12, -4, T2);
    rect(12, -7, 1, 5, TL); dot(12, -4, C);
    for (const x of [-10, 9]) { dot(x, -6, TN); dot(x, -3, TB); }
  });
}

// ------------------------------------------------------------------ the log seat (a walkable floor seat)
// A short felled log with bark, a moss tuft and its fresh-cut end toward the right, as today's. Its top is the seat height.
function logSeat() {
  return sprite(40, 24, 20, 16, g => {
    const k = ink(g, 3203);
    const { rect, line, dot, oval, int, pick } = k;
    oval(2, 3, 15, 3, SHADOW);
    // the trunk: outline, bark body, a lit top band, a shaded underside
    oval(-11, -3, 3, 4, TD); rect(-11, -8, 21, 10, TD);
    oval(-11, -3, 2, 3, BARK); rect(-11, -7, 21, 8, BARK);
    rect(-12, -6, 22, 2, BARK3); rect(-11, -7, 21, 1, T2); line(-10, -7, 6, -7, LITE);
    rect(-11, -1, 21, 2, TB);
    // bark furrows
    for (let i = 0; i < 9; i++) {
      const x = -10 + i * 2 + int(0, 1), y = int(-5, -2);
      line(x, y, x + int(2, 4), y, pick([TB, BARK2, TD]));
    }
    for (const x of [-7, -1, 5]) dot(x, -6, TL);
    // a broken branch stub on top
    rect(-4, -10, 3, 3, TD); rect(-3, -10, 1, 2, T2); dot(-3, -10, TL);
    // the cut end: rings of fresh wood
    oval(10, -3, 4, 5, TD); oval(10, -3, 3, 4, TL); oval(10, -3, 2, 3, C); oval(10, -3, 1, 1, TL); dot(10, -3, A);
    line(8, -6, 9, -7, TC); dot(11, 1, A);
    // moss and grass at its foot
    rect(-9, 0, 4, 1, '#6c8d3f'); dot(-8, -1, '#859938');
    tufts(k, [-12, 13], 2);
  });
}

// ------------------------------------------------------------------ the table (2 x 1 along x)
// A trestle table in iso, as long and as high as today's (its top 13 px up over u -0.8..0.8, v -0.3..0.3 of the footprint):
// planked top with a crimson runner, a loaf on its board, two bowls of stew, a clay jug and a mug.
function table() {
  return sprite(96, 72, 48, 44, g => {
    const k = ink(g, 3307);
    const { line, dot, oval, poly, path, rect } = k;
    const top = 13, u0 = -0.8, u1 = 0.8, v0 = -0.3, v1 = 0.3;
    // the shadow: the top's outline cast down and to the right
    poly([T(u0 + 0.1, v0 + 0.06), T(u1 + 0.04, v0 + 0.06), T(u1 + 0.04, v1), T(u0 + 0.1, v1)].map(([x, y]) => [x + 3, y + 1]), SHADOW);
    // trestles: two A-legs at each end and a stretcher along u
    for (const u of [-0.62, 0.62]) {
      for (const v of [-0.2, 0.2]) {
        const [x, y] = T(u, v);
        rect(x - 2, y - top, 4, top + 1, TD); rect(x - 1, y - top + 1, 2, top - 1, v > 0 ? T2 : T3); line(x - 1, y - top + 1, x - 1, y - 1, v > 0 ? T1 : T2);
      }
      const a = T(u, -0.2, 6), b = T(u, 0.2, 6);
      line(...a, ...b, TD, 3); line(...a, ...b, T3);
    }
    path([T(-0.62, 0, 5), T(0.62, 0, 5)], TD, 3); path([T(-0.62, 0, 5), T(0.62, 0, 5)], T2);
    // the near legs again over the stretcher
    for (const u of [-0.62, 0.62]) {
      const [x, y] = T(u, 0.2);
      rect(x - 2, y - 7, 4, 8, TD); rect(x - 1, y - 6, 2, 6, T2); line(x - 1, y - 6, x - 1, y - 1, T1);
    }
    // the top: near (lit, facing +v) and end (shaded, facing +u) edges 3 px thick, then the planks
    poly([T(u0, v1, top), T(u1, v1, top), T(u1, v1, top - 3), T(u0, v1, top - 3)], T2, TD);
    line(...T(u0 + 0.03, v1, top - 1), ...T(u1 - 0.02, v1, top - 1), T1);
    poly([T(u1, v1, top), T(u1, v0, top), T(u1, v0, top - 3), T(u1, v1, top - 3)], T4, TD);
    poly([T(u0, v0, top), T(u1, v0, top), T(u1, v1, top), T(u0, v1, top)], LITE, TD);
    for (const v of [-0.15, 0, 0.15]) line(...T(u0 + 0.02, v, top), ...T(u1 - 0.02, v, top), T2);
    for (const v of [-0.22, -0.07, 0.08, 0.23]) line(...T(u0 + 0.05, v, top), ...T(u0 + 0.3, v, top), TN);
    for (const [u0g, v] of [[-0.3, -0.22], [0.2, -0.07], [-0.05, 0.08], [0.35, 0.23]]) line(...T(u0g, v, top), ...T(u0g + 0.18, v, top), TL);
    for (const [u, v] of [[-0.7, -0.08], [0.72, 0.08], [-0.7, 0.22], [0.72, -0.22], [-0.7, -0.22], [0.72, 0.22]]) dot(...T(u, v, top), TB);
    // a crimson runner with a gold thread, hanging a little over the near edge
    const r0 = -0.1, r1 = 0.16;
    poly([T(r0, v0 + 0.02, top), T(r1, v0 + 0.02, top), T(r1, v1, top), T(r0, v1, top)], '#a04438', '#652d30');
    poly([T(r0, v1, top), T(r1, v1, top), T(r1, v1, top - 3), T(r0, v1, top - 3)], '#652d30', '#49282a');
    line(...T(r0 + 0.05, v0 + 0.05, top), ...T(r0 + 0.05, v1, top), '#ffe195');
    line(...T(r1 - 0.05, v0 + 0.05, top), ...T(r1 - 0.05, v1, top), '#c66041');
    for (let i = 0; i < 4; i++) { const [x, y] = T(r0 + 0.035 + i * 0.065, v1, top - 3); dot(x, y + 1, i % 2 ? '#ffe195' : '#c66041'); }
    // wares: a loaf on a board, two bowls of stew, a clay jug and a mug
    const at = (u, v) => T(u, v, top);
    { // the board and the loaf
      const [x, y] = at(-0.5, 0.04);
      oval(x, y, 8, 3, TD); oval(x, y, 7, 2, T3); line(x - 6, y - 1, x + 4, y - 1, T2);
      oval(x, y - 3, 5, 3, I); rect(x - 5, y - 3, 11, 2, I); oval(x, y - 3, 4, 2, A); oval(x - 1, y - 4, 3, 1, C); line(x - 3, y - 5, x, y - 5, H);
      for (const d of [-2, 1, 4]) line(x + d - 1, y - 5, x + d + 1, y - 3, O);
      dot(x + 5, y - 1, A);
    }
    for (const [u, v, spoon] of [[-0.16, -0.16, false], [0.46, 0.12, true]]) { // the bowls of porridge
      const [x, y] = at(u, v);
      oval(x, y, 4, 2, I); rect(x - 5, y - 3, 11, 3, I); oval(x, y - 3, 5, 2, I);
      rect(x - 4, y - 2, 9, 2, A); line(x - 4, y - 2, x - 2, y - 2, C); dot(x + 3, y - 1, O);
      oval(x, y - 3, 4, 1, C); oval(x, y - 3, 3, 1, '#e3bd88'); dot(x - 1, y - 3, '#fff0cd'); dot(x + 1, y - 3, '#ac7852');
      if (spoon) { line(x + 1, y - 4, x + 5, y - 7, I, 2); line(x + 2, y - 4, x + 5, y - 6, C); }
    }
    { // the clay jug: a round belly, a neck, a lip and a handle
      const [x, y] = at(0.36, -0.17);
      oval(x, y - 3, 4, 3, I); rect(x - 2, y - 10, 5, 5, I); rect(x - 3, y - 11, 7, 2, I);
      oval(x, y - 3, 3, 2, CL[2]); oval(x - 1, y - 4, 2, 1, CL[3]); dot(x - 2, y - 4, CL[5]); dot(x + 2, y - 2, CL[1]);
      rect(x - 1, y - 9, 3, 4, CL[2]); dot(x - 1, y - 8, CL[3]); rect(x - 2, y - 10, 5, 1, CL[3]);
      line(x + 3, y - 8, x + 5, y - 6, I, 2); line(x + 5, y - 6, x + 4, y - 3, I); dot(x + 4, y - 7, CL[1]);
    }
    { // the mug
      const [x, y] = at(0.08, 0.2);
      rect(x - 2, y - 6, 5, 6, I); rect(x - 1, y - 5, 3, 4, A); dot(x - 1, y - 5, C); line(x - 1, y - 6, x + 1, y - 6, F);
      line(x + 3, y - 4, x + 3, y - 2, I);
    }
  });
}

// ------------------------------------------------------------------ fire (the campfire and the torch)
/**
 * A Meadow flame, in the Arena's inks (a ruby body with an ember edge, a gilt heart and a pale core): tongues rising from a
 * base at (x, y). Frames 0-2 sway the tips by a pixel or two and change no colour area much, so the loop flickers gently.
 */
/** Flame tongues, [centre offset, height, half-width, lean] per tongue, per frame: a campfire's lively ones, and a torch's calm
 * teardrop whose three frames differ by a pixel or so (a gentle flicker, never a jump). */
const FLAMES = {
  fire: [
    [[0, 17, 5, 0], [-4, 10, 3, -1], [4, 11, 3, 1], [-1, 7, 3, 0]],
    [[0, 18, 5, 1], [-4, 11, 3, -2], [4, 9, 3, 1], [1, 7, 3, 0]],
    [[0, 16, 5, -1], [-4, 9, 3, -1], [4, 12, 3, 2], [0, 8, 3, 0]],
  ],
  torch: [
    [[0, 18, 6.5, 0], [-3.5, 11, 4, 0], [3.5, 11, 4, 0], [0, 8, 4, 0]],
    [[0, 20, 6.5, 1.8], [-3.5, 11, 4, 0.5], [3.5, 13, 4, 1], [0, 9, 4, 0.5]],
    [[0, 19, 6.5, -1.8], [-3.5, 13, 4, -1], [3.5, 11, 4, -0.5], [0, 8, 4, -0.5]],
  ],
};
const SPARKS = {
  fire: [[[-3, 21], [3, 24]], [[2, 22], [-2, 26]], [[-1, 20], [4, 23]]],
  torch: [[], [], []], // none: a spark would land on whatever stands behind the torch
};
function flame(k, x, y, s, frame, kind = 'fire') {
  const { poly, dot, oval } = k;
  const shapes = FLAMES[kind][frame % 3];
  const tongue = ([cx, h, w, lean], grow, scale, c, lift = 0) => {
    const X = x + cx * s, b = y - lift, hh = h * s * scale + grow, ww = w * s * scale + grow, L = lean * s;
    poly([[X - ww, b], [X - ww * 0.85, b - hh * 0.38], [X - ww * 0.35 + L * 0.5, b - hh * 0.74], [X + L, b - hh],
      [X + ww * 0.4 + L * 0.5, b - hh * 0.72], [X + ww * 0.85, b - hh * 0.36], [X + ww, b]], c);
  };
  const bw = Math.round(6 * s);
  oval(x, y, bw + 1, Math.max(2, Math.round(2 * s)), FLAME_RED);
  for (const t of shapes) tongue(t, 1, 1, FLAME_RED);
  for (const t of shapes) tongue(t, 0, 0.97, EMBER);
  oval(x, y, bw, Math.max(1, Math.round(1.5 * s)), RUBY);
  for (const t of shapes) tongue(t, 0, 1, RUBY);
  for (const t of shapes.slice(0, 3)) tongue(t, 0, 0.62, GILT, 1);
  tongue(shapes[0], 0, 0.34, CORE, 1);
  // sparks, a pixel each, at heights that change with the frame
  const sparks = SPARKS[kind][frame % 3];
  for (const [dx, dy] of sparks) dot(x + Math.round(dx * s), y - Math.round(dy * s), dy > 22 ? GILT : BUTTER);
}

// ------------------------------------------------------------------ the campfire (3 frames)
// A ring of warm field stones lit on their inner faces, a teepee of charred logs on a bed of ash and embers, the flame, and two
// logs crossed in front of its foot.
function campfire(frame = 0) {
  return sprite(48, 52, 24, 34, g => {
    const k = ink(g, 3401);
    const { line, dot, oval } = k;
    oval(1, 1, 14, 5, SOOT); // the contact shadow
    oval(0, 0, 10, 4, RED_S); oval(0, 0, 8, 3, WALL); oval(0, 0, 6, 2, B); // the ash bed, charred at the middle
    // a ring of twelve fieldstones, lit from the upper left, their inner faces warmed by the fire
    const stones = [];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2 + 0.13;
      stones.push({ a, x: Math.round(Math.cos(a) * 12), y: Math.round(Math.sin(a) * 5.4), c: k.pick([SL, SL, ST, '#a57f69']) });
    }
    const stone = ({ a, x, y, c }) => {
      oval(x, y, 3, 2, I); oval(x, y, 2, 1, c);
      line(x - 2, y - 1, x, y - 1, SN); dot(x - 1, y - 1, SM);
      line(x - 1, y + 1, x + 2, y + 1, SE);
      if (Math.sin(a) < -0.2) { dot(x, y + 1, CL[3]); dot(x + 1, y + 1, CL[2]); } // the far stones' faces catch the fire
    };
    stones.filter(s => s.y < 0).forEach(stone);
    // a teepee of four split logs behind the flame, charred where they meet
    const log = (x0, y0, x1, y1) => {
      line(x0, y0, x1, y1, I, 4); line(x0, y0, x1, y1, O, 2); line(x0, y0 - 1, x1, y1 - 1, C);
      line(x1, y1, x1 + (x0 < x1 ? -2 : 2), y1 + 2, B, 2);
    };
    log(-7, 1, -1, -7); log(7, 1, 1, -7); log(-3, 2, 0, -6); log(4, 2, 0, -6);
    flame(k, 0, 0, 0.9, frame);
    // two logs in a V at the flame's foot, cut ends out over the near stones, glowing where the fire licks them
    const front = (x0, y0, x1, y1) => {
      line(x0, y0, x1, y1, I, 4); line(x0, y0, x1, y1, A, 2); line(x0, y0 - 1, x1, y1 - 1, C);
      oval(x0, y0, 2, 2, I); oval(x0, y0, 1, 1, H); dot(x0, y0, Y);
    };
    stones.filter(s => s.y >= 0).forEach(stone);
    front(-11, 3, -1, -1); front(11, 3, 1, -1); // resting on the near stones, meeting under the flame
    for (const [x, y] of [[-2, 0], [2, 0], [0, 0]]) dot(x, y, HOT);
    dot(-1, -1, AMBER); dot(1, -1, AMBER);
  });
}

// ------------------------------------------------------------------ the torch (3 frames)
// A small warm timber torch: a banded pole in the grass, an iron collar and a pitch-wrapped head, the flame at today's height.
function torch(frame = 0) {
  // A standing torch: one straight post and a small flared iron cup of pitch. The head sits in the gap between the fire-circle
  // bench behind torch (27,37) and the campfire beyond it (bench top 40 px up, campfire 56 px up), so it crosses neither.
  // Only the flame changes between frames.
  return sprite(24, 72, 12, 62, g => {
    const k = ink(g, 3503);
    const { rect, dot, oval } = k;
    oval(2, 1, 5, 2, SHADOW);
    post(k, 0, 0, 41, 4, false);
    // the iron cup, flaring upward, lit from the left
    rect(-3, -42, 6, 1, I);
    for (const y of [-43, -44]) { rect(-4, y, 8, 1, I); rect(-3, y, 6, 1, M); dot(-3, y, L); dot(2, y, S); }
    rect(-5, -45, 10, 1, I); rect(-4, -45, 8, 1, E); dot(3, -45, L);
    rect(-4, -46, 8, 1, I); rect(-3, -46, 6, 1, B); dot(-2, -46, W);
    flame(k, -0.5, -47, 0.42, frame, 'torch');
    tufts(k, [-3, 3], 1);
  });
}

// ------------------------------------------------------------------ the weight rack (2 x 1 along x)
// Two banded timber uprights with forked tops hold an iron barbell with three plates a side, on a low ground beam;
// a round lifting stone with an iron handle and a dumbbell lie in front.
function weightRack() {
  return sprite(100, 64, 50, 40, g => {
    const k = ink(g, 3601);
    const { line, dot, oval, poly, path, rect } = k;
    poly([T(-0.95, -0.1), T(0.95, -0.1), T(0.95, 0.25), T(-0.95, 0.25)].map(([x, y]) => [x + 3, y + 2]), SHADOW);
    // the ground beam along u
    path([T(-0.9, 0), T(0.9, 0)], TD, 5); path([T(-0.9, 0, 1), T(0.9, 0, 1)], T3, 3); path([T(-0.9, 0, 2), T(0.9, 0, 2)], T1);
    const barH = 18, ends = [-0.82, 0.82];
    // the far upright first, the barbell, then the near one
    const upright = u => {
      const [x, y] = T(u, 0);
      post(k, x, y - 1, barH + 4, 5, false);
      band(k, x, y - 6, 5);
      // the fork that cradles the bar
      rect(x - 3, y - barH - 7, 2, 4, I); rect(x + 2, y - barH - 7, 2, 4, I); dot(x - 2, y - barH - 6, T1); dot(x + 2, y - barH - 6, T2);
    };
    upright(ends[0]);
    const a = T(-0.95, 0, barH), b = T(0.95, 0, barH);
    path([a, b], D, 3); path([a, b], M); path([[a[0], a[1] - 1], [b[0], b[1] - 1]].map(p => p), L);
    // the plates: iron discs square to the bar (their faces span v and height)
    const plate = (u, r, lit) => {
      const pts = [];
      for (let i = 0; i < 20; i++) { const t = (i / 20) * Math.PI * 2; pts.push(T(u, (Math.cos(t) * r) / 35.8, barH + Math.sin(t) * r)); }
      poly(pts, lit ? S : D, I);
      const [cx, cy] = T(u, 0, barH);
      // a lit rim on the upper left, a dull one on the lower right, the hub
      for (let i = 0; i < 20; i++) {
        const t = (i / 20) * Math.PI * 2, [x, y] = T(u, (Math.cos(t) * (r - 1)) / 35.8, barH + Math.sin(t) * (r - 1));
        const up = Math.sin(t) > 0.2 && Math.cos(t) > -0.3;
        if (up) dot(x, y, lit ? L : M); else if (Math.sin(t) < -0.4) dot(x, y, lit ? M : S);
      }
      dot(cx, cy, I); dot(cx - 1, cy - 1, lit ? E : L);
    };
    // the largest plate innermost; drawn far to near, so the right-hand stack shows its three plates
    for (const [u, r, lit] of [[-0.54, 5, false], [-0.47, 6, false], [-0.4, 7, true], [0.4, 7, true], [0.47, 6, false], [0.54, 5, false]]) plate(u, r, lit);
    upright(ends[1]);
    // the lifting stone and the dumbbell in front
    {
      const [x, y] = T(-0.2, 0.32);
      oval(x + 2, y + 1, 7, 3, SHADOW2); oval(x, y - 3, 6, 5, SD); oval(x - 1, y - 4, 5, 4, SL); oval(x - 2, y - 5, 3, 2, SN); dot(x - 3, y - 6, SM);
      line(x + 2, y, x + 4, y - 3, ST);
      path([[x - 3, y - 7], [x - 2, y - 10], [x + 2, y - 10], [x + 3, y - 7]], D, 2); line(x - 2, y - 10, x + 1, y - 10, L);
    }
    {
      const p0 = T(0.25, 0.3, 2), p1 = T(0.45, 0.3, 2);
      path([p0, p1], D, 2); line(...p0, ...p1, M);
      for (const [x, y] of [p0, p1]) { oval(x, y - 1, 2, 3, I); oval(x, y - 1, 1, 2, S); dot(x - 1, y - 2, L); }
    }
    tufts(k, [T(-0.9, 0)[0] - 3, T(0.9, 0)[0] + 3], 2);
  });
}

// ------------------------------------------------------------------ the weapon rack
// An open timber rack square to the screen, like today's: two capped posts on a ground beam, a notched top rail and a low rest;
// two spears, a sword and an axe lean in it, and a teal round shield with a gold boss leans at its foot.
function weaponRack() {
  return sprite(40, 64, 20, 50, g => {
    const k = ink(g, 3701);
    const { rect, line, dot, oval, poly } = k;
    oval(3, 2, 15, 4, SHADOW);
    // the ground beam (a short squared log with a lit top)
    rect(-14, -4, 28, 6, TD); rect(-13, -3, 26, 2, TL); rect(-13, -1, 26, 2, T3); line(-13, -3, 12, -3, LITE);
    // the posts and the rails
    post(k, -11, -3, 28, 5); post(k, 11, -3, 28, 5);
    const rail = y => { rect(-12, y - 1, 24, 4, TD); rect(-11, y, 22, 2, T2); line(-11, y, 10, y, T1); };
    rail(-25); rail(-10);
    for (const x of [-6, -1, 4, 8]) dot(x, -24, TB);
    // the weapons
    const spear = (x, top, lean) => {
      line(x, -5, x + lean, top, I, 3); line(x, -5, x + lean, top, A); dot(x + lean, top + 4, C);
      poly([[x + lean - 2, top], [x + lean, top - 7], [x + lean + 2, top]], L, D); line(x + lean, top - 6, x + lean, top - 1, E); dot(x + lean + 1, top - 1, M);
      rect(x + lean - 1, top, 3, 2, G);
    };
    spear(-7, -41, 0); spear(6, -38, 1);
    { // the sword, blade up, its pommel on the beam
      const x = -2;
      poly([[x - 2, -11], [x - 2, -29], [x, -32], [x + 2, -29], [x + 2, -11]], L, D); line(x - 1, -29, x - 1, -12, E); line(x + 1, -28, x + 1, -12, M); dot(x, -31, F);
      rect(x - 4, -12, 9, 3, I); rect(x - 3, -11, 7, 1, GD);
      rect(x - 1, -9, 3, 4, I); dot(x, -8, W); dot(x, -7, O); rect(x - 1, -5, 3, 2, GD);
    }
    { // the axe, head up
      const x = 2;
      line(x, -5, x, -29, I, 3); line(x, -5, x, -29, A);
      poly([[x + 1, -31], [x + 7, -34], [x + 8, -26], [x + 1, -27]], M, D); line(x + 7, -33, x + 7, -27, E); dot(x + 3, -30, L);
    }
    // the shield leaning at the right foot
    { const x = 9, y = -6;
      oval(x, y, 6, 7, I); oval(x, y, 5, 6, GD); oval(x, y, 4, 5, TE); oval(x - 1, y - 1, 3, 3, JA); line(x - 3, y - 3, x - 1, y - 5, MI);
      oval(x, y, 1, 1, GD); dot(x - 1, y - 1, Y);
    }
    tufts(k, [-15, 14], 2);
  });
}

// ------------------------------------------------------------------ the barrel
// The Meadow halls' barrel (buildings.js `barrel()`), drawn with its own kit as there (verbatim), on the tile's centre.
function barrel() {
  return sprite(32, 32, 14, 26, ctx => {
    const q = Math.round;
    const box = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(q(x), q(y), q(w), q(h)); };
    function path(points, c, n = 1) {
      for (let j = 1; j < points.length; j++) {
        const [x0, y0] = points[j - 1], [x, y] = points[j], steps = Math.max(Math.abs(x - x0), Math.abs(y - y0), 1);
        for (let f = 0; f <= steps; f++) box(x0 + (x - x0) * f / steps - (n >> 1), y0 + (y - y0) * f / steps - (n >> 1), n, n, c);
      }
    }
    function oval(x, y, rx, ry, c) {
      for (let i = -ry; i <= ry; i++) { const n = Math.floor(Math.sqrt(1 - (i / ry) ** 2) * rx + .33); box(x - n, y + i, 2 * n + 1, 1, c); }
    }
    const x = 0, y = 0;
    oval(x + 3, y + 1, 12, 4, '#3f252e66'); oval(x, y - 3, 9, 4, I); box(x - 9, y - 19, 19, 16, I);
    box(x - 8, y - 19, 16, 17, W); box(x - 7, y - 19, 10, 16, A); box(x - 6, y - 19, 5, 15, C);
    for (let v = -5; v < 6; v += 4) box(x + v, y - 18, 1, 16, W);
    for (const j of [5, 14]) { const a = [[x - 9, y - j - 2], [x - 4, y - j], [x + 3, y - j + 1], [x + 9, y - j - 2]]; path(a, I, 3); path(a, S, 2); path(a.slice(0, 2), L); }
    oval(x, y - 19, 9, 4, I); oval(x, y - 19, 8, 3, C); oval(x, y - 19, 6, 2, W); path([[x - 6, y - 17], [x - 1, y - 20]], A);
    // new: grass at its foot
    const k = ink(ctx, 3801);
    tufts(k, [-10, 10], 1);
  });
}

// ------------------------------------------------------------------ the well
// A round well in the fountain's sandstone (bonded blocks, a pale coping), dark water with a glint, two banded posts carrying a
// windlass with a crank, rope and a bucket, under a small timber-shingled gable roof whose ridge runs from front to back
// (well('clay') gives the halls' clay tiles instead).
/** The well's roof covering: [lit plane inks, shaded plane inks, lit course line, shaded course line, lit glint, shaded glint]. */
const WELL_ROOFS = {
  timber: [[LITE, TL, '#c58b4d', TL, T1], [T3, BARK3, BARK2, T3, T2], T4, TB, '#ffdc8b', TL],
  clay: [[CL[2], CL[3], CL[3], CL[2], CL[4]], [CL[1], CL[2], CL[1], CL[2], CL[3]], CL[1], CL[0], CL[5], CL[3]],
};
function well(roof = 'timber') {
  const [litInks, shadeInks, litLine, shadeLine, litGlint, shadeGlint] = WELL_ROOFS[roof];
  return sprite(64, 80, 32, 60, g => {
    const k = ink(g, 3901);
    const { rect, line, dot, oval, poly, path, int, pick } = k;
    const rx = 13, ry = 6, hgt = 9;
    oval(3, 2, 18, 6, SHADOW);
    // the ring's wall: a band of blocks between the ground ellipse and the coping
    oval(0, 0, rx + 1, ry + 1, SD);
    rect(-rx - 1, -hgt, 2 * rx + 3, hgt, SD);
    for (let x = -rx; x <= rx; x++) {
      const yb = Math.round(ry * Math.sqrt(Math.max(0, 1 - (x / (rx + 0.5)) ** 2)));
      const lit = x < -3, mid = x < 5;
      for (let y = -hgt + yb; y <= yb; y++) {
        const row = Math.floor((y - yb + hgt + 20) / 4);
        const seam = (y - yb + hgt + 20) % 4 === 0;
        const joint = (x + row * 3 + 40) % 7 === 0;
        dot(x, y, seam || joint ? (lit ? SAND : RED_S) : lit ? (row % 2 ? SN : SM) : mid ? (row % 2 ? SL : SN) : (row % 2 ? ST : SL));
      }
    }
    for (let x = -rx; x <= rx; x += 1) { const yb = Math.round(ry * Math.sqrt(Math.max(0, 1 - (x / (rx + 0.5)) ** 2))); dot(x, yb + 1, SD); }
    // the coping and the water
    oval(0, -hgt, rx + 1, ry + 1, SD); oval(0, -hgt, rx, ry, RIM); oval(1, -hgt + 1, rx - 1, ry - 1, RIM2);
    oval(0, -hgt, rx - 3, ry - 2, RED_S); oval(0, -hgt + 1, rx - 4, ry - 3, DEEPW);
    oval(1, -hgt + 2, rx - 6, ry - 4, POOL); line(-3, -hgt + 1, 0, -hgt + 1, WATER); line(2, -hgt + 2, 3, -hgt + 2, WHITE);
    line(-rx + 1, -hgt - 1, -4, -hgt - ry + 1, SW);
    // two banded posts on the rim at the ring's left and right (screen x ±12), a windlass between them, rope and bucket
    const postH = 25, px = 12, py = -hgt + 3;
    post(k, -px, py, postH, 5, false); band(k, -px, py - 7, 5);
    const wy = py - postH + 6;
    rect(-px, wy - 2, 2 * px + 1, 5, I); rect(-px + 2, wy - 1, 2 * px - 3, 3, O); line(-px + 2, wy - 1, px - 2, wy - 1, C);
    for (let i = 0; i < 4; i++) rect(-3 + i * 2, wy - 2, 2, 5, i % 2 ? STRAW : WHEAT);
    line(-3, wy - 2, 4, wy - 2, I);
    const by = -hgt - 3;
    line(0, wy + 3, 0, by - 6, ROPE);
    poly([[-4, by - 5], [4, by - 5], [3, by + 1], [-3, by + 1]], I);
    rect(-3, by - 4, 6, 4, A); rect(-3, by - 4, 2, 4, C); line(-3, by - 2, 2, by - 2, S); dot(-2, by - 2, L);
    line(-3, by - 6, 3, by - 6, I); line(-2, by - 7, 2, by - 7, I);
    post(k, px, py, postH, 5, false); band(k, px, py - 7, 5);
    // the crank, out past the right post
    line(px + 2, wy, px + 5, wy, I, 2); line(px + 5, wy, px + 5, wy + 5, I, 2); dot(px + 5, wy + 4, L); dot(px + 3, wy - 1, L);
    // the roof: a small clay gable whose ridge runs from front to back (along u + v), its gable end toward the camera
    const hr = 47, he = 35, w = 18, d = 8;
    const fa = [0, d - hr], ba = [0, -d - hr], fl = [-w, d - he], fr = [w, d - he], bl = [-w, -d - he], br = [w, -d - he];
    poly([ba, fa, fl, bl], litInks[0], I); // the lit left plane
    poly([ba, br, fr, fa], shadeInks[0], I); // the shaded right plane
    // shingles in courses that run along the ridge (screen-vertical strips here), four to a plane, staggered, each tile with a
    // lit top and its downhill edge in shadow, as the halls' roofs
    for (const side of [-1, 1]) {
      const lit = side < 0, inks = lit ? litInks : shadeInks;
      for (let ax = 1; ax < w; ax++) {
        const x = side * ax, t = ax / w, yt = -d - hr + (hr - he) * t, yb = d - hr + (hr - he) * t;
        const j = Math.min(3, Math.floor(t * 4)), edge = Math.floor((ax + 1) / w * 4) > j || ax === w - 1;
        for (let y = Math.ceil(yt) + 1; y < yb; y++) {
          const u = (y - yt) / (yb - yt) * 4 + (j % 2) * 0.5, i = Math.floor(u), f = u - i;
          const c = inks[(j * 7 + i * 3 + (i * j) % 5) % inks.length];
          dot(x, y, edge ? (lit ? litLine : shadeLine) : f < 0.2 ? (lit ? litLine : shadeLine) : f < 0.42 && ax % 4 === 1 ? (lit ? litGlint : shadeGlint) : c);
        }
      }
    }
    // the front gable: boards, a king post and a peg, a barge board along each slope
    poly([fa, fl, fr], W, I);
    for (const x of [-10, -5, 5, 10]) line(x, d - he - 1, x, d - hr + Math.abs(x) * (hr - he) / w + 1, x < 0 ? O : B);
    line(0, d - hr + 1, 0, d - he - 1, B, 2); dot(0, d - hr + 6, H);
    path([fa, fl], I, 3); path([fa, fr], I, 3); path([[fa[0], fa[1] + 1], fl], C); path([[fa[0], fa[1] + 1], fr], O);
    path([fl, fr], I, 2); line(fl[0] + 1, fl[1] - 1, fr[0] - 1, fr[1] - 1, A);
    // the ridge cap
    line(...ba, ...fa, I, 3); line(0, -d - hr + 1, 0, d - hr - 1, H); dot(0, d - hr - 1, Y);
    tufts(k, [-rx - 2, rx + 2, -4], 2);
  });
}

// ------------------------------------------------------------------ camp prop frames
/** A 1 x 1 piece whose sprite origin is its tile's centre (16 px below the north vertex). */
const one = (name, art, opts = {}) => spriteFrame(name, art, { footprint: { w: 1, d: 1 }, anchorAt: [art.ax, art.ay - 16], ...opts });
/** A 2 x 1 piece along x whose sprite origin is its footprint's centre (16 px across and 24 px below the north vertex). */
const two = (name, art, opts = {}) => spriteFrame(name, art, { footprint: { w: 2, d: 1 }, anchorAt: [art.ax - 16, art.ay - 24], ...opts });

/**
 * The nine Meadow camp pieces as camp prop frames: the seats walkable floor props, the campfire and torch lit. The camp
 * atlas takes these frames; their timings are props.mjs `PROP_ANIMATIONS`.
 */
export function renderMeadowCampProps() {
  const list = [
    one('bench', bench(), { walkable: true, layer: 'floor', sortY: 0 }),
    one('log-seat', logSeat(), { walkable: true, layer: 'floor', sortY: 0 }),
    two('table', table()),
    ...[0, 1, 2].map(i => one(`campfire/${i}`, campfire(i), { light: { radius: 6, color: 'fire2' } })),
    ...[0, 1, 2].map(i => one(`torch/${i}`, torch(i), { light: { radius: 4, color: 'fire2' } })),
    two('weight-rack', weightRack()),
    one('weapon-rack', weaponRack()),
    one('barrel', barrel()),
    one('well', well()),
  ];
  return list;
}
