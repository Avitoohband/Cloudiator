// The closed crater in the camp (2.0.9), in the Meadow style (Avi approved the mockup on 25 Dec 2026): a 3 x 3-tile patch of
// cracked, scorched ground with a raised rim of thrown earth and stones, a dark pit, faint crimson light in the deepest cracks
// and thin dark smoke rising from the pit, in four frames (`crater-closed/0..3`).
// Drawn with the Meadow preview's kit (meadow-kit.mjs `sprite`, `ink`, `spriteFrame`): one unit is one game pixel, the sprite's
// origin is the footprint's centre (48 px below the north vertex of its first tile), and every colour is a literal of the
// palette's Meadow colours (tools/palette.mjs `MEADOW_COLOURS`). Nothing is translucent: shade and the smoke's thin tips are
// dithered by hand (a solid ink on every second pixel), so no paint blends into a colour outside those literals. The picture
// is laid out in a buffer first, so later layers cover earlier ones, then painted one dot at a time.
// Light from the upper left, as the Meadow kit's: the rim's outer slope is lit on the left and shaded on the right, its crest
// and near lip catch the light, and the far inner wall of the pit lies in shade.
// Calm on purpose: the four frames differ only in the smoke and the crack light. The smoke's puffs rise two pixels a frame
// along fixed columns, and each lit crack pixel moves at most one step along the crimson ramp between frames (half of them up
// while the other half go down), so the patch never flashes. Every frame time is at least 180 ms (`CRATER_ANIMATION`). With
// reduced motion the camp holds frame 0. Every seed is fixed, so the output is deterministic.
// The picture stays inside the footprint's diamond, and the smoke stays low and narrow, so the crater never covers someone
// standing on a tile beside it.
import { ink, sprite, spriteFrame } from './meadow-kit.mjs';

// ---- the Meadow inks used here (each a MEADOW_COLOURS literal)
// warm dark outline and soot
const I = '#37202a', B = '#482631', SOOT1 = '#3e2e34', SOOT2 = '#492f34', SOOT3 = '#4a3338';
// scorched earth, dark to light
const SC1 = '#572d2a', SC2 = '#613f3c', SC3 = '#6e4543', SC4 = '#754b3d', SC5 = '#86634b';
// thrown earth of the rim: the camp's worn dirt ('#e1b27a') with its light and shade
const D1 = '#f2c687', D2 = '#eec182', D3 = '#e1b27a', D4 = '#d4a370', D5 = '#c99262', D6 = '#ad7252', D7 = '#a16a52', D8 = '#8b6355', D9 = '#754b3d';
// the pit: floor and walls
const PF1 = '#4e332b', PF2 = '#60352a', PF3 = '#6c382b', PW1 = '#3e2e34', PW2 = '#4b2d2a', PW3 = '#572d2a', PW4 = '#613a37';
// stones: the halls' footing and the pillars' outline
const ST = '#8b6355', SL = '#af8970', SN = '#d8b088', SM = '#edc998', SD = '#4a3338';
// burnt grass round the scorch (the camp's grass is '#97b955'; these are its dry and dark kin)
const BG1 = '#75904f', BG3 = '#567034', BG4 = '#4b6a28', DRY1 = '#a2a858', DRY2 = '#8eaa58';
// the crimson ramp of the crack light, step 0 to 3
const GLOW = ['#5f2e31', '#7b3038', '#9b3239', '#b33039'];
// the smoke: dusky crimson browns, never white; lighter low down, where it rises over the dark pit
const SMOKE_LIT = '#99665a', SMOKE = '#895853', SMOKE_SHADE = '#835450', SMOKE_TIP = '#74504b';

/** Frame times (ms) of the four frames; the camp's animation table takes these. */
export const CRATER_FRAME_MS = [240, 240, 240, 240];
export const CRATER_FRAMES = [0, 1, 2, 3].map(i => `crater-closed/${i}`);
export const CRATER_ANIMATION = { frames: CRATER_FRAMES, durationsMs: CRATER_FRAME_MS };
/** A lit crack pixel's pulse, by frame (shifted by two frames for half the cracks): never more than one step a frame. */
const PULSE = [0, 1, 1, 0];
const pulse = (frame, phase) => PULSE[(frame + phase) % 4];

// ---- deterministic noise
function hash(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function smooth(x, y, s, cell) {
  const gx = x / cell, gy = y / cell, x0 = Math.floor(gx), y0 = Math.floor(gy), fx = gx - x0, fy = gy - y0;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = hash(x0, y0, s), b = hash(x0 + 1, y0, s), c = hash(x0, y0 + 1, s), d = hash(x0 + 1, y0 + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
/** An angle's bump, smooth round the circle: the scorch's ragged edge. */
function ragged(angle, s) {
  let r = 0;
  for (const [k, w, p] of [[3, 0.45, 0.7], [5, 0.35, 2.1], [8, 0.2, 4.4]]) r += w * Math.sin(k * angle + p + s);
  return r;
}
function seeded(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** The screen-x radius of a point on the ground: an iso circle's points all share it. */
const er = (x, y) => Math.hypot(x, 2 * y);
/** Inside the footprint's diamond (half sizes 96 x 48 round the origin), `m` px in from its edges. */
const inDiamond = (x, y, m = 0) => Math.abs(x) / (96 - 2 * m) + Math.abs(y) / (48 - m) <= 1;
/** The farthest screen-x radius from the pit's centre, in direction `ang`, that stays well inside the diamond. */
const reachAt = ang => (0.9 * 96) / (Math.abs(Math.cos(ang)) + Math.abs(Math.sin(ang)));

// The crater's measures (screen-x radii from the pit's centre): the pit's floor, the rim's crest and foot, the scorch.
const FLOOR = 21, CREST = 37, FOOT = 45, SCORCH = 62;
/** How far the crest stands above the ground, and how deep the floor lies below it (px). */
const RIM_H = 4, DEPTH = 6;
// the pit's centre sits a little up and left of the footprint's centre, so the near rim has room
const CX = -2, CY = -2;

/** The pixels of a polyline, in order. */
function pixels(pts) {
  const out = [];
  for (let i = 1; i < pts.length; i += 1) {
    const [x0, y0] = pts[i - 1], [x1, y1] = pts[i];
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let t = i === 1 ? 0 : 1; t <= n; t += 1) out.push([Math.round(x0 + ((x1 - x0) * t) / n), Math.round(y0 + ((y1 - y0) * t) / n)]);
  }
  return out;
}

// ---- the fixed layout every frame shares (cracks, rays, stones, smoke columns)
const rnd = seeded(4471);
/** The cracks across the scorch: from under the rim's foot outward, some with a branch. Phase 0 or 2 (half pulse up, half down). */
const CRACKS = Array.from({ length: 10 }, (_, i) => {
  const a0 = (i / 10) * Math.PI * 2 + 0.3 + (rnd() - 0.5) * 0.4;
  let a = a0, r = FOOT - 3;
  const pts = [];
  const reach = SCORCH + 4 + rnd() * 16;
  while (r < reach) {
    const x = CX + Math.cos(a) * r, y = CY + (Math.sin(a) * r) / 2;
    if (!inDiamond(x, y, 6)) break;
    pts.push([Math.round(x), Math.round(y)]);
    r += 2.5 + rnd() * 2;
    a += (rnd() - 0.5) * 0.3;
  }
  return { pts, phase: i % 2 ? 2 : 0, branchAt: rnd() < 0.6 ? 0.45 + rnd() * 0.25 : -1, turn: rnd() < 0.5 ? -1 : 1 };
}).filter(c => c.pts.length > 2);
/** The rays of thrown earth: streaks from the rim's foot out across the scorch, ending in a spray on the grass. */
const RAYS = Array.from({ length: 13 }, (_, i) => ({ a: (i / 13) * Math.PI * 2 + 0.12 + (rnd() - 0.5) * 0.3, len: 10 + rnd() * 18, w: 1.5 + rnd() * 1.5 }));
/** The star of fissures in the pit's floor, from a point a little right of its centre: the deepest cracks, the strongest light. */
const STAR = Array.from({ length: 6 }, (_, i) => {
  let a = (i / 6) * Math.PI * 2 + 0.4 + (rnd() - 0.5) * 0.5;
  let x = CX + 2, y = CY + DEPTH;
  const pts = [[x, y]];
  const len = 3 + Math.floor(rnd() * 3);
  for (let j = 0; j < len; j += 1) {
    a += (rnd() - 0.5) * 0.8;
    x += Math.cos(a) * 3.2; y += Math.sin(a) * 1.5;
    if (er(x - CX, y - CY - DEPTH) > FLOOR - 4) break;
    pts.push([Math.round(x), Math.round(y)]);
  }
  return { pts, phase: i % 2 ? 2 : 0 };
});
/** The stones and clods thrown out (screen point on the ground, size, kind). */
const STONES = [];
for (let i = 0; STONES.length < 24 && i < 200; i += 1) {
  const a = rnd() * Math.PI * 2, r = CREST + 3 + Math.pow(rnd(), 1.4) * (SCORCH + 14 - CREST);
  const x = Math.round(CX + Math.cos(a) * r), y = Math.round(CY + (Math.sin(a) * r) / 2);
  if (!inDiamond(x, y, 8) || (Math.sin(a) < -0.6 && Math.abs(x - CX) < 22)) continue; // keep the smoke's foot clear
  STONES.push({ x, y, r, big: STONES.length < 7, stone: rnd() < 0.6, tone: rnd() });
}
/** Lumps of thrown earth on the rim's slope. */
const LUMPS = [];
for (let i = 0; LUMPS.length < 22 && i < 200; i += 1) {
  const a = rnd() * Math.PI * 2, r = CREST + 1.5 + rnd() * (FOOT - CREST - 2.5);
  LUMPS.push({ x: Math.round(CX + Math.cos(a) * r), y: Math.round(CY + (Math.sin(a) * r) / 2), r, big: rnd() < 0.35, tone: rnd() });
}
/** The smoke's columns: foot (screen, on the pit floor), height, sway and thickness. Each rises from a fissure. */
const COLUMNS = [
  { x: CX - 7, y: CY + DEPTH - 1, h: 44, amp: 2.0, per: 16, ph: 0.4, w: 2 },
  { x: CX + 6, y: CY + DEPTH - 2, h: 56, amp: 2.6, per: 19, ph: 2.2, w: 2 },
  { x: CX + 15, y: CY + DEPTH, h: 32, amp: 1.6, per: 13, ph: 4.0, w: 1 },
];

/** Height of the rim's surface above the ground at screen-x radius r (outside the mouth). */
function lift(r) {
  if (r >= FOOT) return 0;
  const t = (FOOT - r) / (FOOT - CREST);
  return RIM_H * t * t * (3 - 2 * t);
}

/** One frame of the crater. */
function crater(frame) {
  return sprite(208, 168, 104, 112, g => {
    const { dot } = ink(g, 7130);
    const buf = new Map();
    const put = (x, y, c) => { if (inDiamond(x, y, 2)) buf.set(`${Math.round(x)},${Math.round(y)}`, c); };
    const has = (x, y) => buf.has(`${Math.round(x)},${Math.round(y)}`);

    // 1. the scorch: a ragged dark patch, darkest at the rim's foot; browned grass round it, a few soot flecks beyond
    for (let y = -46; y <= 46; y += 1) for (let x = -94; x <= 94; x += 1) {
      const dx = x - CX, dy = y - CY, r = er(dx, dy), ang = Math.atan2(2 * dy, dx);
      if (r < FOOT - 2) continue;
      const free = SCORCH + 6 * ragged(ang, 1.3) + 5 * (smooth(x, y, 11, 6) - 0.5), cap = reachAt(ang) - 11;
      const edge = free < cap ? free : cap + (free - cap) * 0.15;
      const n = smooth(x, y, 3, 4), h = hash(x, y, 17);
      if (r < edge - 2) {
        const t = (r - FOOT) / Math.max(1, edge - FOOT);
        let c = t < 0.3 ? (n < 0.55 ? SOOT2 : SOOT3) : t < 0.65 ? (n < 0.35 ? SOOT3 : n < 0.75 ? SC1 : SC2) : (n < 0.35 ? SC1 : n < 0.75 ? SC2 : SC3);
        if (h < 0.05) c = SC4; else if (h > 0.96) c = SOOT1;
        put(x, y, c);
      } else if (r < edge + 3) {
        if ((x + y) % 2 === 0 && h < 0.85) put(x, y, n < 0.5 ? SC2 : SC3);
      } else if (r < edge + 9) {
        const t = (r - edge - 3) / 6;
        if ((x + y) % 2 === 0 && h < 0.7 - t * 0.6) put(x, y, n < 0.3 ? BG4 : n < 0.55 ? BG3 : n < 0.8 ? DRY2 : DRY1);
        else if (h < 0.18 - t * 0.15) put(x, y, n < 0.5 ? BG1 : SC4);
      } else if (r < edge + 16 && hash(x, y, 29) < 0.03) put(x, y, hash(x, y, 31) < 0.5 ? SOOT3 : SC3);
    }

    // 2. rays of thrown earth: lighter streaks over the scorch, then a spray of dirt and clods on the grass
    for (const ray of RAYS) {
      const end = Math.min(SCORCH + ray.len, reachAt(ray.a) - 2);
      for (let s = FOOT - 2; s < end; s += 0.5) {
        const u = (s - (FOOT - 2)) / (end - (FOOT - 2)); // 0 at the rim, 1 at the tip
        const w = Math.max(0.5, ray.w * (1 - u));
        for (let o = -w; o <= w; o += 0.5) {
          const a = ray.a + o / s;
          const x = Math.round(CX + Math.cos(a) * s), y = Math.round(CY + (Math.sin(a) * s) / 2);
          const h = hash(x, y, 83);
          if (u < 0.55) { if (h < 0.55 - u * 0.5) put(x, y, h < 0.12 ? D5 : h < 0.3 ? D7 : D8); }
          else if (h < 0.22 * (1 - u) + 0.02) put(x, y, h < 0.07 ? D4 : h < 0.14 ? D6 : D9);
        }
      }
    }

    // 3. the cracks: a dark seam, a lit lip under it, faint crimson light in the first stretch out of the rim
    for (const c of CRACKS) {
      const px = pixels(c.pts);
      px.forEach(([x, y], i) => {
        const r = er(x - CX, y - CY);
        if (r < FOOT + 7) put(x, y, GLOW[pulse(frame, c.phase)]);
        else put(x, y, I);
        if (i % 3 !== 1 && r > FOOT + 3 && !has(x, y + 1)) put(x, y + 1, SC4);
        else if (i % 3 !== 1 && r > FOOT + 3) put(x, y + 1, r < SCORCH ? SC3 : SC5);
      });
      if (c.branchAt > 0) {
        const [bx, by] = px[Math.floor(px.length * c.branchAt)];
        const a = Math.atan2(2 * (by - CY), bx - CX) + c.turn * 0.8;
        const bpts = [[bx, by]];
        for (let j = 1; j < 4; j += 1) bpts.push([Math.round(bx + Math.cos(a) * j * 3.5), Math.round(by + Math.sin(a) * j * 1.7)]);
        for (const [x, y] of pixels(bpts)) put(x, y, B);
      }
    }

    // 4. the rim's outer slope: thrown earth, lit on the left, shaded on the right, laid back to front so the near slope covers
    const samples = [];
    for (let r = FOOT + 0.5; r >= CREST; r -= 0.35) for (let a = 0; a < Math.PI * 2; a += 0.45 / r) {
      const gx = CX + Math.cos(a) * r, gy = CY + (Math.sin(a) * r) / 2;
      samples.push([gy, gx, r, a]);
    }
    samples.sort((p, q) => p[0] - q[0]);
    for (const [gy, gx, r, a] of samples) {
      const x = Math.round(gx), y = Math.round(gy - lift(r));
      const t = (r - CREST) / (FOOT - CREST);                 // 0 crest, 1 foot
      const facing = Math.cos(a - Math.PI * 1.25) + 0.3 * (hash(x, y, 91) - 0.5) + 0.25 * (smooth(x, y, 5, 3) - 0.5);
      const ramp = [D3, D4, D5, D6, D7, D8, D9];
      let k = facing > 0.55 ? 0 : facing > 0.1 ? 1 : facing > -0.3 ? 2 : facing > -0.65 ? 3 : 4;
      if (t > 0.72) k += 1;                                    // the foot sinks into the scorch: a step darker
      if (t > 0.92 && Math.sin(a) > 0) k += 1;                 // and darker still under the near side
      let c = ramp[Math.min(6, k)];
      const h = hash(x, y, 97);
      if (h < 0.06) c = SC4; else if (h > 0.96) c = SOOT3;
      put(x, y, c);
    }
    // lumps of thrown earth on the rim: a lit top-left pixel, a body, a shadow to the lower right
    for (const m of LUMPS) {
      const x = m.x, y = Math.round(m.y - lift(m.r));
      const body = m.tone < 0.35 ? D5 : m.tone < 0.7 ? D6 : D7;
      put(x, y, body); put(x + 1, y, body); put(x, y - 1, m.tone < 0.5 ? D3 : D4);
      if (m.big) { put(x - 1, y, body); put(x + 1, y - 1, body); put(x - 1, y - 1, D3); }
      put(x + 1, y + 1, D9); put(x + 2, y, m.big ? D9 : D8);
    }
    // a warm dark contact line under the near foot (dithered where it fades round the sides)
    for (let a = 0.05; a < Math.PI - 0.05; a += 0.01) {
      const x = Math.round(CX + Math.cos(a) * (FOOT + 1)), y = Math.round(CY + (Math.sin(a) * (FOOT + 1)) / 2);
      if (Math.sin(a) > 0.5 || (x + y) % 2 === 0) put(x, y, SOOT2);
    }

    // 5. the pit, inside the mouth (the crest's ellipse, raised by the rim's height): the far wall in shade, the floor below it
    for (let y = -30; y <= 24; y += 1) for (let x = -46; x <= 46; x += 1) {
      const dx = x - CX, mouth = er(dx, y - (CY - RIM_H));
      if (mouth >= CREST - 0.5) continue;
      const floor = er(dx, y - (CY + DEPTH));
      const n = smooth(x, y, 7, 3), h = hash(x, y, 61);
      let c;
      if (floor < FLOOR) {
        c = n < 0.35 ? PF1 : n < 0.8 ? PF2 : PF3;                                 // the floor
        if (dx < -FLOOR * 0.35 + 6 * (n - 0.5)) c = n < 0.5 ? PW2 : PF1;           // the left wall's shadow falls on it
      } else if (y < CY + DEPTH) {
        // the far wall: darker low down and on the left (it faces away from the light), a little warmer on the right
        const up = (CY + DEPTH - y) / (DEPTH + RIM_H + CREST / 2);              // 0 at the floor's height, ~1 at the mouth
        const right = dx / CREST;
        const v = up * 0.6 + right * 0.5 + 0.25 * (n - 0.5);
        c = v < 0.05 ? PW1 : v < 0.3 ? SOOT1 : v < 0.5 ? PW2 : v < 0.75 ? PW3 : PW4;
      } else c = n < 0.5 ? PW2 : PW3;                                               // the floor's near edge, under the lip
      if (h < 0.03) c = SOOT2;
      put(x, y, c);
    }
    // strata in the far wall: two broken, lighter lines
    for (const [rr, col] of [[CREST - 3, PW4], [CREST - 7, PW3]]) for (let a = Math.PI * 1.06; a < Math.PI * 1.94; a += 0.015) {
      const x = Math.round(CX + Math.cos(a) * rr), y = Math.round(CY - RIM_H + (Math.sin(a) * rr) / 2 + 2);
      if (hash(x, y, 71) < 0.55) put(x, y, col);
    }
    // the crest: a bright line round the mouth (lit on the left), and the near lip catching the light
    for (let a = 0; a < Math.PI * 2; a += 0.004) {
      const x = Math.round(CX + Math.cos(a) * CREST), y = Math.round(CY - RIM_H + (Math.sin(a) * CREST) / 2);
      const facing = Math.cos(a - Math.PI * 1.25);
      if (Math.sin(a) > 0) put(x, y, Math.cos(a) < 0.2 ? D2 : D3);      // the near lip
      else put(x, y, facing > 0.3 ? D3 : facing > -0.3 ? D4 : D6);    // the far crest
    }
    // the inside of the near lip: a dark edge where the mouth drops away
    for (let a = 0.1; a < Math.PI - 0.1; a += 0.006) {
      const x = Math.round(CX + Math.cos(a) * (CREST - 1)), y = Math.round(CY - RIM_H + (Math.sin(a) * (CREST - 1)) / 2 - 1);
      put(x, y, I);
    }

    // 6. the deepest cracks: a star of fissures in the floor, and three running up the far wall, all lit from below
    for (const f of STAR) {
      pixels(f.pts).forEach(([x, y], i) => {
        put(x, y, GLOW[Math.min(3, (i < 3 ? 2 : 1) + pulse(frame, f.phase))]);
        if (!has(x, y + 1) || i > 0) put(x, y + 1, PW1);
      });
    }
    put(CX + 2, CY + DEPTH, GLOW[2 + pulse(frame, 0)]);
    for (const [x0, x1, ph] of [[-13, -17, 0], [3, 5, 2], [12, 16, 0]]) {
      pixels([[CX + x0, CY + DEPTH - 1], [CX + Math.round((x0 + x1) / 2), CY + DEPTH - 6], [CX + x1, CY + DEPTH - 12]])
        .forEach(([x, y], i) => put(x, y, i < 4 ? GLOW[Math.min(3, (i < 2 ? 1 : 0) + pulse(frame, ph))] : I));
    }

    // 7. stones and clods, on the rim (raised with it) and out on the scorch
    for (const s of STONES) {
      const l = Math.round(lift(s.r));
      const x = s.x, y = s.y - l;
      if (s.stone) {
        const w = s.big ? 3 : 1, hh = s.big ? 2 : 1;
        for (let j = -w; j <= w + 1; j += 1) if ((x + j + y) % 2 === 0) put(x + j + 1, y + hh, I);   // its shadow, to the lower right
        for (let yy = -hh; yy <= hh; yy += 1) for (let xx = -w - 1; xx <= w + 1; xx += 1) {
          const e = (xx / (w + 1.5)) ** 2 + (yy / (hh + 0.5)) ** 2;
          if (e > 1) continue;
          const edge = e > 0.55;
          const lit = xx - yy * 2 < -w * 0.4;
          put(x + xx, y + yy, edge ? SD : lit ? (s.tone < 0.5 ? SN : SM) : (s.tone < 0.5 ? ST : SL));
        }
      } else {
        // a clod of turned earth, sometimes with grass still on it
        put(x - 1, y, D9); put(x, y, D8); put(x + 1, y, D9); put(x - 1, y - 1, D5); put(x, y - 1, D4); put(x + 1, y, I);
        if (s.tone < 0.5) { put(x, y - 2, BG3); put(x - 1, y - 2, BG1); }
      }
    }

    // 8. thin dark smoke: each column a wavy stroke with a fixed lean; its ripples (8 px apart) rise two pixels a frame, so
    // after four frames the stroke is where it began. Two pixels wide low down (its left side lit, as the light comes from the
    // upper left), one pixel higher up, a dither at the top. Dusky crimson browns that read on the dark pit and the scorch alike.
    for (const col of COLUMNS) {
      let last = null;
      for (let t = 1; t < col.h; t += 0.5) {
        const up = t / col.h;
        const lean = col.amp * Math.sin((t / col.per) * Math.PI * 2 + col.ph) * Math.min(1, t / 10);
        const ripple = (0.4 + up * 1.4) * Math.sin(((t - 2 * frame) / 8) * Math.PI * 2 + col.ph);
        const x = Math.round(col.x + lean + ripple), y = Math.round(col.y - t);
        if (last === `${x},${y}`) continue;
        last = `${x},${y}`;
        if (up > 0.8) { if ((x + y) % 2 === 0) put(x, y, SMOKE_TIP); continue; }
        const wide = col.w > 1 && (up < 0.45 || (up < 0.65 && Math.floor(t) % 3 !== 0));
        if (wide) { put(x - 1, y, SMOKE_LIT); put(x, y, SMOKE_SHADE); }
        else put(x, y, up < 0.6 ? SMOKE : SMOKE_SHADE);
      }
    }

    for (const [k, c] of buf) { const [x, y] = k.split(',').map(Number); dot(x, y, c); }
  });
}

/** The crater's four frames as camp prop frames: a 3 x 3 footprint, its anchor the north vertex of the first tile. */
export function renderCraterProps() {
  return CRATER_FRAMES.map((name, i) => {
    const art = crater(i);
    return spriteFrame(name, art, { footprint: { w: 3, d: 3 }, anchorAt: [art.ax, art.ay - 48] });
  });
}
