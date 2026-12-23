// A pet on the trail (2.0.7, plan Task 11; spec §3 "On the trail"): a pet that comes along walks a step behind its owner on
// expeditions, in the Deep and in dungeons, live and in their replays. Pure: the pet's place is read from its owner's own poses alone
// (`poseAt`, the same function of display time the scene draws the owner from), so every viewer sees the same pet at the same place
// at the same moment, whatever they watched before and whenever they opened the page. No Phaser, no React, no clock, no randomness.
//
// How it moves, at its owner's walking speed or slower, never faster:
// - While its owner walks it is where its owner was `lagMs` earlier (0.6 tiles at 1 tile a second): on its owner's own track.
// - When its owner stops it walks on to its place beside the owner: `lagMs` of walking from the owner, on a free side next to the
//   owner's tile (behind first: the way it came), never on the owner's tile, and stands there facing its owner; it sits while its
//   owner sits or sleeps.
// - When its owner sets off again it walks to where its owner stood, arriving as the owner's track starts there: on it again.
// - In a fight (its owner's pose `fight`, `opts.fight` naming the fight's side spot) it walks round to the side spot, two tiles to its
//   owner's side, clear of both fighters (`fightSide`), waits there facing the fight, and after a win hops three times. After the
//   fight it walks back the way round to its owner's spot and follows a little further behind until the owner next stops.
// - With reduced motion it stands still beside its owner (or at the side spot in a fight), with no walk and no hop.
//
// Where the owner's pose changes from walking to standing and back is found by probing `poseAt` on a fixed 100 ms grid of display
// time (the same probes for every viewer), and what was found is remembered with the pose function, so a frame costs a few probes.
import type { Direction, TilePoint } from './assets';
import { gladiatorPose, type GladiatorPose, type JourneyMap } from './expedition-path';
import type { RouteProgress } from './expedition-stage';
import type { Point } from './iso';
import { facingFor } from './paths';

/** A pet on the trail at one moment: its feet in map tiles, where it faces, what it does, and its hop above the ground in art px. */
export type TrailPet = { x: number; y: number; facing: Direction; action: 'idle' | 'walk' | 'sit'; hop: number };
/** The owner's latest fight: the pet's side spot (a tile's middle), and when it was won (null: lost, or not over). */
export type TrailFight = { side: Point; wonAtMs: number | null };
export type TrailOptions = {
  /** How far behind it walks, in display time (`PET_LAG_MS`); at the walking speed it must be more than half a tile. */
  lagMs: number;
  fight: TrailFight | null;
  /** The pet's ground, by tile: the map's walkable tiles less the fighters' spots. */
  walkable(x: number, y: number): boolean;
  reduced: boolean;
  /** The owner's walking speed (the manifest's, 1 tile a second by default); the pet never walks faster. */
  tilesPerSecond?: number;
};

/** The spec's "a step behind": 0.6 tiles at the walking speed. */
export const PET_LAG_MS = 600;
/** After a won fight: three hops, each this long, up to `PET_HOP_PX` art px. */
export const PET_HOPS = 3;
export const PET_HOP_MS = 380;
export const PET_HOP_PX = 4;

type Pose = GladiatorPose;
type At = Point & { facing: Direction };
/** A walk along a polyline, from `startMs`, taking `durationMs` (its speed `length / durationMs`, never above the owner's). */
type Walk = { points: Point[]; lengths: number[]; length: number; startMs: number; durationMs: number };
/** The pet from when its owner set off at `a`: `walk` back to the owner's track, then on the track `lag` behind. */
type Track = { a: number | null; lag: number; walk: Walk | null };
type Memory = {
  grid: Map<number, Pose>; exact: Map<number, Pose>; starts: Map<string, number | null>;
  tracks: Map<string, Track>; holds: Map<string, Point>; fights: Map<string, Walk | null>; sides: Map<string, TilePoint[] | null>;
};
type Ctx = { poseAt(ms: number): Pose; memory: Memory; opts: TrailOptions; sign: string; lag: number; speed: number; reach: number };

const GRID_MS = 100;
/** Probes step back at most this many grid steps at a time: every stop lasts at least 2.5 s, every step out and back more. */
const STEP_CAP = 20;
const SCAN_MS = 30 * 60_000;
/** Longer than any walk back to the track: after a stop this long the pet is surely standing in its place. */
const SETTLED_MS = 40_000;
/** Recursion guard: deeper than this (never on the shipped trips) the pet stands in its place. */
const MAX_DEPTH = 600;
const MAX_REMEMBERED = 60_000;
const EPS = 1e-6;
/** A moment before a phase begins, in ms (phases begin to a quarter of a microsecond). */
const JUST = 1e-3;
/** The four sides of a tile, in the order a pet with no way to tell behind from ahead takes them: sw, se, ne, nw. */
const SIDES: readonly TilePoint[] = [{ x: 0, y: 1 }, { x: 1, y: 0 }, { x: 0, y: -1 }, { x: -1, y: 0 }];
const AHEAD: Record<Direction, TilePoint> = { se: { x: 1, y: 0 }, sw: { x: 0, y: 1 }, ne: { x: 0, y: -1 }, nw: { x: -1, y: 0 } };
const STEPS: [number, number, number][] = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

const MEMORY = new WeakMap<object, Memory>();
const fresh = (): Memory => ({ grid: new Map(), exact: new Map(), starts: new Map(), tracks: new Map(), holds: new Map(), fights: new Map(), sides: new Map() });

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);
const centre = (x: number, y: number): Point => ({ x: Math.floor(x) + 0.5, y: Math.floor(y) + 0.5 });

/**
 * The side spot of a fight: a walkable tile two or three tiles from the owner, never within a tile of either fighter, reachable from the
 * owner. First a tile beside the owner on screen, a tile width (64 px) or more to its left or right, on the side away from the enemy
 * (either side when the enemy is straight above or below): the one nearest the owner across the screen (so it stays in a narrow
 * view), then the most level with it, then the nearest; else the first of: two
 * tiles to either side of the line between the fighters, behind the owner, the nearest free tile. Its middle, or null.
 */
export function fightSide(gladiator: TilePoint, enemy: TilePoint, walkable: (x: number, y: number) => boolean): Point | null {
  const dx = Math.sign(enemy.x - gladiator.x), dy = Math.sign(enemy.y - gladiator.y);
  const gap = (a: TilePoint, b: TilePoint) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
  const reachable = new Set((reach(gladiator, walkable, 5) ?? []).map(p => `${p.x},${p.y}`));
  const ok = (p: TilePoint) => walkable(p.x, p.y) && reachable.has(`${p.x},${p.y}`) && gap(p, gladiator) >= 2 && gap(p, enemy) >= 2;
  const ring: TilePoint[] = [];
  for (const r of [2, 3]) for (let y = -r; y <= r; y += 1) for (let x = -r; x <= r; x += 1) {
    if (Math.max(Math.abs(x), Math.abs(y)) === r) ring.push({ x: gladiator.x + x, y: gladiator.y + y });
  }
  const near = (a: TilePoint, b: TilePoint) => Math.hypot(a.x - gladiator.x, a.y - gladiator.y) - Math.hypot(b.x - gladiator.x, b.y - gladiator.y)
    || Math.hypot(b.x - enemy.x, b.y - enemy.y) - Math.hypot(a.x - enemy.x, a.y - enemy.y) || a.y - b.y || a.x - b.x;
  // On screen, a tile's x is (x - y) * 32 and its y (x + y) * 16 (src/game/iso.ts): beside means two or more steps of (x - y).
  const across = (p: TilePoint) => (p.x - p.y) - (gladiator.x - gladiator.y);
  const level = (p: TilePoint) => Math.abs((p.x + p.y) - (gladiator.x + gladiator.y));
  const enemySide = Math.sign((enemy.x - enemy.y) - (gladiator.x - gladiator.y));
  const beside = ring.filter(p => Math.abs(across(p)) >= 2 && (enemySide === 0 || Math.sign(across(p)) === -enemySide) && ok(p))
    .sort((a, b) => Math.abs(across(a)) - Math.abs(across(b)) || level(a) - level(b) || near(a, b));
  if (beside.length) return { x: beside[0].x + 0.5, y: beside[0].y + 0.5 };
  const first: TilePoint[] = [
    { x: gladiator.x - 2 * dy, y: gladiator.y + 2 * dx }, { x: gladiator.x + 2 * dy, y: gladiator.y - 2 * dx },
    { x: gladiator.x - 2 * dx, y: gladiator.y - 2 * dy },
  ];
  const found = [...first, ...ring.sort(near)].find(ok);
  return found ? { x: found.x + 0.5, y: found.y + 0.5 } : null;
}

/** Every tile a walk reaches from `from` within `radius` tiles (8 ways, no corner cutting); null when `from` is out of bounds. */
function reach(from: TilePoint, walkable: (x: number, y: number) => boolean, radius: number): TilePoint[] | null {
  const seen = new Set([`${from.x},${from.y}`]);
  const out: TilePoint[] = [from];
  for (let i = 0; i < out.length; i += 1) {
    const p = out[i];
    for (const [sx, sy] of STEPS) {
      const x = p.x + sx, y = p.y + sy;
      if (Math.abs(x - from.x) > radius || Math.abs(y - from.y) > radius || seen.has(`${x},${y}`) || !walkable(x, y)) continue;
      if (sx && sy && (!walkable(p.x + sx, p.y) || !walkable(p.x, p.y + sy))) continue;
      seen.add(`${x},${y}`);
      out.push({ x, y });
    }
  }
  return out;
}

/** The shortest tile walk from tile `from` (which may itself be off the pet's ground) to tile `to`, 8 ways, no corner cutting. */
function tilePath(from: TilePoint, to: TilePoint, walkable: (x: number, y: number) => boolean): TilePoint[] | null {
  if (from.x === to.x && from.y === to.y) return [from];
  if (!walkable(to.x, to.y)) return null;
  const box = 12;
  const minX = Math.min(from.x, to.x) - box, maxX = Math.max(from.x, to.x) + box;
  const minY = Math.min(from.y, to.y) - box, maxY = Math.max(from.y, to.y) + box;
  const key = (x: number, y: number) => `${x},${y}`;
  const cost = new Map<string, number>([[key(from.x, from.y), 0]]);
  const parent = new Map<string, TilePoint>();
  const open: { p: TilePoint; g: number }[] = [{ p: from, g: 0 }];
  const free = (x: number, y: number) => (x === from.x && y === from.y) || walkable(x, y);
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i += 1) if (open[i].g < open[best].g) best = i;
    const { p, g } = open.splice(best, 1)[0];
    if (g > (cost.get(key(p.x, p.y)) ?? Infinity)) continue;
    if (p.x === to.x && p.y === to.y) {
      const path = [p];
      let k = key(p.x, p.y);
      while (parent.has(k)) { const q = parent.get(k)!; path.unshift(q); k = key(q.x, q.y); }
      return path;
    }
    for (const [sx, sy, step] of STEPS) {
      const x = p.x + sx, y = p.y + sy;
      if (x < minX || x > maxX || y < minY || y > maxY || !walkable(x, y)) continue;
      if (sx && sy && (!free(p.x + sx, p.y) || !free(p.x, p.y + sy))) continue;
      const next = g + step, k = key(x, y);
      if (next >= (cost.get(k) ?? Infinity)) continue;
      cost.set(k, next);
      parent.set(k, p);
      open.push({ p: { x, y }, g: next });
    }
  }
  return null;
}

function makeWalk(points: Point[], startMs: number, durationMs: number): Walk {
  const lengths = [0];
  for (let i = 1; i < points.length; i += 1) lengths.push(lengths[i - 1] + dist(points[i - 1], points[i]));
  return { points, lengths, length: lengths[lengths.length - 1], startMs, durationMs };
}

/** Where a walk is at `ms` (held at its ends), and which way it faces there. */
function along(walk: Walk, ms: number, fallback: Direction): At {
  const { points, lengths, length } = walk;
  const done = walk.durationMs <= 0 ? 1 : Math.min(1, Math.max(0, (ms - walk.startMs) / walk.durationMs));
  const at = done * length;
  let i = 1;
  while (i < points.length - 1 && lengths[i] < at) i += 1;
  const a = points[i - 1] ?? points[0], b = points[i] ?? a;
  const span = lengths[i] - lengths[i - 1];
  const f = span > EPS ? Math.min(1, Math.max(0, (at - lengths[i - 1]) / span)) : 1;
  return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, facing: facingFor(b.x - a.x, b.y - a.y, fallback) };
}

/** A polyline from `from` to `to` over the pet's ground: through `from`'s tile middle and the tile walk, ending at `to` itself. */
function groundWalk(ctx: Ctx, from: Point, to: Point): Point[] {
  const start = { x: Math.floor(from.x), y: Math.floor(from.y) }, end = { x: Math.floor(to.x), y: Math.floor(to.y) };
  const key = `${start.x},${start.y}>${end.x},${end.y}`;
  let tiles = ctx.memory.sides.get(key);
  if (tiles === undefined) { tiles = tilePath(start, end, ctx.opts.walkable); ctx.memory.sides.set(key, tiles); }
  if (!tiles) return [from, to];
  const middles = tiles.map(p => ({ x: p.x + 0.5, y: p.y + 0.5 }));
  const points = [from, ...middles, to];
  // No step back to a middle it is already past, or forward of the end.
  if (dist(points[0], points[1]) < EPS) points.splice(1, 1);
  if (points.length > 2 && dist(points[points.length - 2], points[points.length - 1]) < EPS) points.splice(points.length - 2, 1);
  return points;
}

// --- Probing the owner's poses ---

function probe(ctx: Ctx, ms: number): Pose {
  const { memory } = ctx;
  const onGrid = ms % GRID_MS === 0;
  const map = onGrid ? memory.grid : memory.exact;
  let pose = map.get(ms);
  if (!pose) {
    if (map.size > MAX_REMEMBERED) map.clear();
    pose = ctx.poseAt(ms);
    map.set(ms, pose);
  }
  return pose;
}

type Phase = { tag: string; same(pose: Pose): boolean };
const sameSpot = (a: Pose, b: Point) => Math.abs(a.x - b.x) < EPS && Math.abs(a.y - b.y) < EPS;
const moving: Phase = { tag: 'm', same: pose => pose.walking };
const stoppedAt = (at: Point): Phase => ({ tag: `s${at.x},${at.y}`, same: pose => !pose.walking && sameSpot(pose, at) });
const fightingAt = (at: Point): Phase => ({ tag: `f${at.x},${at.y}`, same: pose => !pose.walking && pose.action === 'fight' && sameSpot(pose, at) });

/** The first millisecond of the phase `t` is in (null: it began more than `SCAN_MS` ago, or `t` is not in it). */
function phaseStart(ctx: Ctx, t: number, phase: Phase): number | null {
  // To the millisecond on whole milliseconds, then to a quarter of a microsecond (where the owner sets off between two milliseconds,
  // its track starts there, not up to a millisecond of walking later).
  const bisect = (lo: number, hi: number) => {
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (phase.same(probe(ctx, mid))) hi = mid; else lo = mid;
    }
    for (let i = 0; i < 12; i += 1) {
      const mid = (lo + hi) / 2;
      if (phase.same(probe(ctx, mid))) hi = mid; else lo = mid;
    }
    return hi;
  };
  const k0 = Math.floor(t / GRID_MS);
  if (!phase.same(probe(ctx, k0 * GRID_MS))) return bisect(k0 * GRID_MS, Math.ceil(t));
  const { starts } = ctx.memory;
  const known = starts.get(phase.tag + '@' + k0);
  if (known !== undefined) return known;
  let hi = k0, step = 1, result: number | null = null;
  for (;;) {
    const k = hi - step;
    if ((k0 - k) * GRID_MS > SCAN_MS) { result = null; break; }
    const pose = probe(ctx, k * GRID_MS);
    if (phase.same(pose)) {
      const memo = starts.get(phase.tag + '@' + k);
      if (memo !== undefined) { result = memo; break; }
      hi = k; step = Math.min(step * 2, STEP_CAP);
      continue;
    }
    if (step > 1) { step = Math.max(1, step >> 2); continue; }
    result = bisect(k * GRID_MS, hi * GRID_MS);
    break;
  }
  if (starts.size > MAX_REMEMBERED) starts.clear();
  starts.set(phase.tag + '@' + k0, result);
  return result;
}

// --- The pet ---

/** Its place beside its owner at `at`: `lag` of walking away, on the first free side, behind (the way it came, `from`) first. */
function holdPoint(ctx: Ctx, at: Point, from: Point | null, behind: TilePoint | null): Point {
  const key = `${at.x},${at.y}|${from ? `${from.x},${from.y}` : behind ? `${behind.x},${behind.y}` : '-'}`;
  const known = ctx.memory.holds.get(key);
  if (known) return known;
  let dir = behind ? { x: behind.x, y: behind.y } : null;
  if (from && dist(from, at) > 0.05) dir = { x: (from.x - at.x) / dist(from, at), y: (from.y - at.y) / dist(from, at) };
  const order = SIDES.map((side, i) => ({ side, i, score: dir ? side.x * dir.x + side.y * dir.y : 0 }))
    .sort((a, b) => b.score - a.score || a.i - b.i).map(({ side }) => side);
  const spot = (side: TilePoint) => ({ x: at.x + side.x * ctx.reach, y: at.y + side.y * ctx.reach });
  const chosen = order.map(spot).find(p => ctx.opts.walkable(Math.floor(p.x), Math.floor(p.y))) ?? spot(order[0]);
  if (ctx.memory.holds.size > MAX_REMEMBERED) ctx.memory.holds.clear();
  ctx.memory.holds.set(key, chosen);
  return chosen;
}

/** The pet's place at a stop that began at `b` at `at` (the way it came from where the owner was just before). */
function stopHold(ctx: Ctx, at: Point, b: number | null): Point {
  if (b === null) return holdPoint(ctx, at, null, null);
  const before = probe(ctx, b - 300);
  return holdPoint(ctx, at, sameSpot(before, at) ? null : { x: before.x, y: before.y }, null);
}

function standing(at: Point, owner: Point, pose: Pose, hop = 0): TrailPet {
  return { x: at.x, y: at.y, facing: facingFor(owner.x - at.x, owner.y - at.y, pose.facing),
    action: pose.action === 'sit' || pose.action === 'sleep' ? 'sit' : 'idle', hop };
}

/** The pet's track for the walk its owner is on at `s` (walking then). */
function trackAt(ctx: Ctx, s: number, depth: number): Track {
  const a = phaseStart(ctx, s, moving);
  if (a === null) return { a: null, lag: ctx.lag, walk: null };
  const key = `${a}`;
  const known = ctx.memory.tracks.get(key);
  if (known) return known;
  const before = probe(ctx, a - JUST);
  const from = { x: before.x, y: before.y };
  const pet = depth > MAX_DEPTH || before.walking ? stopHold(ctx, from, null) : petAt(ctx, a - JUST, depth + 1);
  let track: Track;
  if (dist(pet, from) <= ctx.reach + EPS) {
    // Back to where its owner stood, arriving as the owner's track starts there.
    track = { a, lag: ctx.lag, walk: makeWalk([pet, from], a, ctx.lag) };
  } else {
    // Far (the side spot of a fight): round over its ground to its place beside the owner's spot, then onto it, at walking speed.
    const b = phaseStart(ctx, a - JUST, stoppedAt(from));
    const hold = stopHold(ctx, from, b);
    const points = [...groundWalk(ctx, pet, hold), from];
    const walk = makeWalk(points, a, 0);
    const lag = Math.max(ctx.lag, walk.length / ctx.speed);
    walk.durationMs = lag;
    track = { a, lag, walk };
  }
  if (ctx.memory.tracks.size > MAX_REMEMBERED) ctx.memory.tracks.clear();
  ctx.memory.tracks.set(key, track);
  return track;
}

/** Where a track has the pet at `ms` (its walk back, then its owner's own track, `lag` behind). */
function onTrack(ctx: Ctx, track: Track, ms: number): At {
  if (track.walk && track.a !== null && ms < track.a + track.lag) return along(track.walk, ms, 'se');
  const pose = ctx.poseAt(ms - track.lag);
  return { x: pose.x, y: pose.y, facing: pose.facing };
}

function petAt(ctx: Ctx, t: number, depth: number): TrailPet {
  const pose = ctx.poseAt(t);
  if (pose.walking) {
    const track = trackAt(ctx, t, depth);
    const at = onTrack(ctx, track, t);
    return { ...at, action: 'walk', hop: 0 };
  }
  const here = { x: pose.x, y: pose.y };
  const b = phaseStart(ctx, t, stoppedAt(here));
  const hold = stopHold(ctx, here, b);
  if (pose.action === 'fight' && ctx.opts.fight) return fighting(ctx, t, pose, here, hold, b, depth);
  return settling(ctx, t, pose, here, hold, b, depth);
}

/** At a stop: on along the owner's track to within `lag` of the owner, then to its place beside the owner, and standing there. */
function settling(ctx: Ctx, t: number, pose: Pose, here: Point, hold: Point, b: number | null, depth: number): TrailPet {
  if (b === null || depth > MAX_DEPTH || t - b > SETTLED_MS) return standing(hold, here, pose);
  const before = probe(ctx, b - JUST);
  if (!before.walking) return standing(hold, here, pose);
  const track = trackAt(ctx, b - JUST, depth + 1);
  const a = track.a ?? b - SETTLED_MS;
  const enter = Math.max(a + track.lag, b + track.lag - ctx.lag);
  if (t < enter) return { ...onTrack(ctx, track, t), action: 'walk', hop: 0 };
  const from = onTrack(ctx, track, enter);
  const arrive = enter + dist(from, hold) / ctx.speed;
  if (t < arrive) {
    const f = (t - enter) / (arrive - enter);
    return { x: from.x + (hold.x - from.x) * f, y: from.y + (hold.y - from.y) * f, facing: facingFor(hold.x - from.x, hold.y - from.y, from.facing), action: 'walk', hop: 0 };
  }
  return standing(hold, here, pose);
}

/** In a fight: round to the side spot from where it stood when the fight began, waiting there facing it, hopping after a win. */
function fighting(ctx: Ctx, t: number, pose: Pose, here: Point, hold: Point, b: number | null, depth: number): TrailPet {
  const { side, wonAtMs } = ctx.opts.fight!;
  const f = phaseStart(ctx, t, fightingAt(here));
  const hop = wonAtMs !== null && t >= wonAtMs && t < wonAtMs + PET_HOPS * PET_HOP_MS
    ? Math.abs(Math.sin(Math.PI * (t - wonAtMs) / PET_HOP_MS)) * PET_HOP_PX : 0;
  if (f === null || depth > MAX_DEPTH) return { ...standing(side, here, pose), action: 'idle', hop };
  const key = `${f}|${side.x},${side.y}`;
  let walk = ctx.memory.fights.get(key);
  if (walk === undefined) {
    const start = petAt(ctx, f - JUST, depth + 1);
    const route = makeWalk(groundWalk(ctx, start, side), f, 0);
    route.durationMs = route.length / ctx.speed;
    walk = route;
    ctx.memory.fights.set(key, walk);
  }
  if (walk && t < walk.startMs + walk.durationMs) return { ...along(walk, t, 'se'), action: 'walk', hop: 0 };
  return { ...standing(side, here, pose), action: 'idle', hop };
}

/**
 * The pet that comes along, at display time `nowMs`, from its owner's poses (`poseAt`, the scene's own function of display time: keep
 * the same function for the same trip, so what was found is remembered). Feet in map tiles, as the owner's.
 */
export function trailPet(poseAt: (ms: number) => GladiatorPose, nowMs: number, opts: TrailOptions): TrailPet {
  const speed = (opts.tilesPerSecond ?? 1) / 1000;
  const reach = opts.lagMs * speed;
  let all = MEMORY.get(poseAt);
  if (!all) MEMORY.set(poseAt, all = fresh());
  // What was remembered depends on the fight and the lag; keep one memory per such pet.
  const sign = `${opts.lagMs}|${opts.fight ? `${opts.fight.side.x},${opts.fight.side.y},${opts.fight.wonAtMs}` : '-'}`;
  const memory = signMemory(all, sign);
  const ctx: Ctx = { poseAt, memory, opts, sign, lag: opts.lagMs, speed, reach };
  if (opts.reduced) return still(ctx, nowMs);
  return petAt(ctx, nowMs, 0);
}

const SIGNED = new WeakMap<Memory, Map<string, Memory>>();
/** The probes of the owner's poses are shared; what the pet did is kept per lag and fight. */
function signMemory(all: Memory, sign: string): Memory {
  let signed = SIGNED.get(all);
  if (!signed) SIGNED.set(all, signed = new Map());
  let memory = signed.get(sign);
  if (!memory) {
    if (signed.size > 8) signed.clear();
    memory = { ...fresh(), grid: all.grid, exact: all.exact, starts: all.starts };
    signed.set(sign, memory);
  }
  return memory;
}

/** Reduced motion: standing beside its owner's tile (behind the way it faces), or at the side spot in a fight; no walk, no hop. */
function still(ctx: Ctx, t: number): TrailPet {
  const pose = ctx.poseAt(t);
  const here = centre(pose.x, pose.y);
  if (pose.action === 'fight' && ctx.opts.fight) return { ...standing(ctx.opts.fight.side, here, pose), action: 'idle', hop: 0 };
  const ahead = AHEAD[pose.facing];
  const hold = holdPoint(ctx, here, null, { x: -ahead.x, y: -ahead.y });
  return standing(hold, here, pose);
}

/**
 * The owner's pose at any display time for a scene's trail, from where its view says the owner is (`routeAt`, the stage core's own
 * route) on the scene's map; before the trip, at the start. One pose function is kept while the route source and the search mode stay
 * the same, so what the trail found with it is remembered.
 */
export function routePoses(journey: JourneyMap, tilesPerSecond: number) {
  const start = journey.points.start;
  const waiting: GladiatorPose = { x: start.x + 0.5, y: start.y + 0.5, action: 'idle', facing: 'se', walking: false };
  let kept: { routeAt: (ms: number) => RouteProgress | null; wander: boolean; poseAt: (ms: number) => GladiatorPose } | null = null;
  return (routeAt: (ms: number) => RouteProgress | null, wander: boolean) => {
    if (kept?.routeAt !== routeAt || kept.wander !== wander) {
      const poseAt = (ms: number) => {
        const route = routeAt(ms);
        return route ? gladiatorPose(journey, route, tilesPerSecond, { wander }) : waiting;
      };
      kept = { routeAt, wander, poseAt };
    }
    return kept.poseAt;
  };
}

/** The pet's ground on a trip's map: its walkable tiles, less every encounter's two fighters' spots. */
export function petGround(journey: JourneyMap): (x: number, y: number) => boolean {
  const fighters = new Set(journey.encounters.flatMap(spot => [`${spot.gladiator.x},${spot.gladiator.y}`, `${spot.enemy.x},${spot.enemy.y}`]));
  return (x, y) => journey.grid.walkable(x, y) && !fighters.has(`${x},${y}`);
}
