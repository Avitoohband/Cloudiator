// Ambient NPC routines on the shared clock. Each NPC repeats a fixed period of scheduled steps and
// walks between them, so every viewer sees the same merchants tending stalls, the trainer touring
// the yard and pairs of NPCs meeting face to face (one facing se, the partner at x+1, y-1 facing sw).
// NPCs never affect progression.
// Patch 1.5.1 (camp-expansion proposal, Patch 1; Avi's answers 2026-10-30) adds four guards and four camp NPCs on today's
// map. A round names its art (several guards share the Gate Guard's) and its name; the two wall patrols are the night watch
// in the evening, with a torch whose light walks with them (src/game/camp-scene.ts). The new rounds walk around the
// gladiators' spots, the Arena floor, the whole-trip replay's gate road and the other NPCs' posts.
import type { Direction, MapData, TilePoint } from './assets';
import { lightingAt } from './lighting';
import { facingFor, findPath, gridFromMap, pathLength, pointAlong, type Grid } from './paths';
import { spectatorSpots } from './tournament-camp';
import { gateRoadTiles } from './trip-vignette';

export { facingFor };

export type NpcAction = 'idle' | 'walk' | 'talk' | 'tend';
/** Stand at (x, y) from `at` for `durationMs` within the routine period. */
export type NpcStep = { x: number; y: number; at: number; durationMs: number; action: Exclude<NpcAction, 'walk'>; facing: Direction };
export type NpcRoutine = {
  /** The round's own id: the camp draws it as `npc:<npcId>`. */
  npcId: string;
  /** Its art, a `manifest.actors.npcs` id; the round's own id when absent. */
  look?: string;
  /** The name over its head; its art's name when absent. */
  name?: string;
  /** The night watch: the art it wears in the evening phase, and whether it carries a torch then (a light that walks with it). */
  evening?: { look: string; torch: boolean };
  /** Walks around the gladiators' spots, the Arena floor, the replay's gate road and the other NPCs' posts (`keepClearTiles`). */
  keepClear?: boolean;
  periodMs: number;
  steps: NpcStep[];
  /** The tiles of each step's walk to the next one, when they are known already (a stroller's, src/game/stroll.ts); searched otherwise. */
  paths?: TilePoint[][];
  meetsWith?: string;
};
export type NpcPosition = { x: number; y: number; action: NpcAction; facing: Direction };

/** Matches manifest actors.gladiator.walk.tilesPerSecond so NPC feet do not slide. */
export const NPC_WALK_TILES_PER_SECOND = 1;

const NIGHT_WATCH = { look: 'night-watch', torch: true } as const;

export const NPC_ROUTINES: NpcRoutine[] = [
  { npcId: 'smith', periodMs: 60_000, meetsWith: 'armorer', steps: [
    { x: 18, y: 7, at: 0, durationMs: 30_000, action: 'tend', facing: 'sw' },
    { x: 20, y: 8, at: 36_000, durationMs: 12_000, action: 'talk', facing: 'se' },
  ] },
  { npcId: 'armorer', periodMs: 60_000, meetsWith: 'smith', steps: [
    { x: 24, y: 7, at: 0, durationMs: 28_000, action: 'tend', facing: 'sw' },
    { x: 21, y: 7, at: 36_000, durationMs: 12_000, action: 'talk', facing: 'sw' },
  ] },
  { npcId: 'cook', periodMs: 90_000, meetsWith: 'healer', steps: [
    { x: 24, y: 33, at: 0, durationMs: 30_000, action: 'tend', facing: 'se' },
    // The Meadow camp (2.0.4): the meeting with the healer starts a second sooner (see the healer's round).
    { x: 26, y: 33, at: 39_000, durationMs: 13_000, action: 'talk', facing: 'se' },
    { x: 23, y: 38, at: 62_000, durationMs: 18_000, action: 'tend', facing: 'se' },
  ] },
  { npcId: 'healer', periodMs: 90_000, meetsWith: 'cook', steps: [
    // The Meadow camp (2.0.4): the Arena's back stands hide the trainer's side of the last meeting at (13, 21), so the pair
    // moved one tile down the line, still face to face: (12, 22) → (11, 23), the trainer (13, 21) → (12, 22). For the longer
    // walk there, the meeting with the cook and the pause at (16, 27) start a second sooner.
    { x: 27, y: 32, at: 39_000, durationMs: 13_000, action: 'talk', facing: 'sw' },
    { x: 16, y: 27, at: 67_000, durationMs: 2_000, action: 'idle', facing: 'se' },
    { x: 11, y: 23, at: 78_000, durationMs: 10_000, action: 'talk', facing: 'se' },
  ] },
  { npcId: 'trainer', periodMs: 90_000, meetsWith: 'healer', steps: [
    { x: 7, y: 18, at: 8_000, durationMs: 8_000, action: 'talk', facing: 'se' },
    { x: 10, y: 21, at: 22_000, durationMs: 6_000, action: 'idle', facing: 'sw' },
    // The Meadow camp (2.0.4): the Arena's back stands hide (13, 16) and (13, 21); one tile west, and the healer meeting above.
    { x: 12, y: 16, at: 40_000, durationMs: 12_000, action: 'talk', facing: 'sw' },
    { x: 12, y: 22, at: 78_000, durationMs: 10_000, action: 'talk', facing: 'sw' },
  ] },
  // The Meadow camp (2.0.4): a border flag hides (36, 14) and the south gate tower (39, 24); each post moved one tile, to
  // (35, 14) and (40, 24). His patrol no longer passes behind a building (before, the watchtower); the North Wall Patrol's
  // walk passes behind the watch house, where only the selection fade shows him.
  { npcId: 'guard', periodMs: 90_000, steps: [
    { x: 40, y: 20, at: 0, durationMs: 30_000, action: 'idle', facing: 'sw' },
    { x: 35, y: 14, at: 40_000, durationMs: 10_000, action: 'idle', facing: 'se' },
    { x: 40, y: 24, at: 64_000, durationMs: 12_000, action: 'idle', facing: 'se' },
  ] },
  // Patch 1.5.1 guards: the gate's south post beside its torch, the lookout at the foot of the watchtower, and the two wall
  // patrols round the inside of the palisade (the night watch in the evening).
  // The south post stands beside the gate torch, clear of the departure spots the arrival Find shows (review fix 1).
  // The Meadow camp (2.0.4): the south gate tower hides (38, 26); the post moved two tiles, to (37, 28), a second's walk further.
  { npcId: 'guard-south', look: 'guard', name: 'Gate Guard', keepClear: true, periodMs: 70_000, steps: [
    { x: 41, y: 25, at: 0, durationMs: 40_000, action: 'idle', facing: 'sw' },
    { x: 37, y: 28, at: 47_000, durationMs: 10_000, action: 'tend', facing: 'se' },
  ] },
  { npcId: 'lookout', look: 'guard', name: 'Tower Lookout', keepClear: true, periodMs: 80_000, steps: [
    { x: 40, y: 17, at: 0, durationMs: 50_000, action: 'idle', facing: 'se' },
    { x: 41, y: 14, at: 56_000, durationMs: 10_000, action: 'idle', facing: 'se' },
  ] },
  { npcId: 'patrol-north', look: 'guard', name: 'North Wall Patrol', evening: NIGHT_WATCH, keepClear: true, periodMs: 130_000, steps: [
    { x: 40, y: 11, at: 0, durationMs: 4_000, action: 'idle', facing: 'se' },
    { x: 40, y: 5, at: 15_000, durationMs: 6_000, action: 'idle', facing: 'se' },
    { x: 5, y: 5, at: 66_000, durationMs: 6_000, action: 'idle', facing: 'sw' },
    { x: 5, y: 11, at: 81_000, durationMs: 4_000, action: 'idle', facing: 'sw' },
  ] },
  { npcId: 'patrol-south', look: 'guard', name: 'South Wall Patrol', evening: NIGHT_WATCH, keepClear: true, periodMs: 160_000, steps: [
    // The Meadow camp (2.0.4): the south gate tower hides (39, 27); the post moved two tiles along the wall's walk, to (38, 29)
    // (beside the Gate Guard's post (41, 25) the two nameplates would stack).
    { x: 38, y: 29, at: 0, durationMs: 4_000, action: 'idle', facing: 'se' },
    { x: 40, y: 40, at: 26_000, durationMs: 6_000, action: 'idle', facing: 'se' },
    // Task 34: the walk from the south-east post to the south-west one no longer runs through the sleeping area (the aisle between the beds);
    // the only other way is round it to the north, several tiles further, so these two times (the arrival at the south-west post and the one after it)
    // are 8 s later than before (76 s and 103 s). The posts, the period, the names and the other times are unchanged.
    // The Meadow camp (2.0.4): the south-west post moved from (6, 41) to (4, 34), north of the cots; the walk goes round them
    // to the north. (The plan's (5, 34) would stack this nameplate on the forester's at (7, 33).)
    { x: 4, y: 34, at: 84_000, durationMs: 6_000, action: 'idle', facing: 'sw' },
    { x: 5, y: 27, at: 111_000, durationMs: 4_000, action: 'idle', facing: 'sw' },
  ] },
  // Patch 1.5.1 camp NPCs: water from the well to the training yard and the gate; the herald at the Arena gate, the camp gate
  // and the plaza; crates from the gate to the stalls and the kitchen; the forester's four wooded corners (the future plots).
  // Petra's posts and the porter's stall post stand clear of today's NPCs' nameplates and routes (review fixes 4 and 6: the
  // proposal had (28, 31), (13, 18), (37, 25) and (21, 6)).
  { npcId: 'water-carrier', look: 'water-carrier', name: 'Petra the Water Carrier', keepClear: true, periodMs: 120_000, steps: [
    { x: 27, y: 30, at: 0, durationMs: 12_000, action: 'tend', facing: 'sw' },
    // The Meadow camp (2.0.4): the Arena's back stands hide (14, 22) and every tile beside it. Of those within two in view, one
    // is the trainer's post and the others lie on the healer's or the trainer's walk; the nearest that keeps every rule is
    // (13, 26), four tiles down the training grounds' edge.
    { x: 13, y: 26, at: 43_000, durationMs: 8_000, action: 'tend', facing: 'sw' },
    { x: 36, y: 26, at: 88_000, durationMs: 8_000, action: 'tend', facing: 'se' },
  ] },
  { npcId: 'herald', look: 'herald', name: 'Felix the Herald', keepClear: true, periodMs: 100_000, steps: [
    { x: 29, y: 27, at: 0, durationMs: 30_000, action: 'tend', facing: 'se' },
    { x: 37, y: 21, at: 45_000, durationMs: 10_000, action: 'talk', facing: 'sw' },
    // The Meadow camp (2.0.4): the healer's walk from the training grounds to the cook now passes (23, 32); the post moved one
    // tile, to (23, 31).
    { x: 23, y: 31, at: 79_000, durationMs: 8_000, action: 'idle', facing: 'se' },
  ] },
  { npcId: 'porter', look: 'porter', name: 'Quintus the Porter', keepClear: true, periodMs: 140_000, steps: [
    { x: 35, y: 25, at: 0, durationMs: 10_000, action: 'tend', facing: 'sw' },
    // The Meadow camp (2.0.4): the armorer's hall hides (20, 5). Every tile within two of it that art leaves in view lies on
    // the smith's or the armorer's walk, stacks the porter's nameplate on theirs, or is walled in by the halls so his round
    // runs late; the nearest that keeps every rule is (21, 9), in front of the halls. The walk on to (27, 40) starts 3 s later.
    { x: 21, y: 9, at: 41_000, durationMs: 10_000, action: 'tend', facing: 'se' },
    { x: 27, y: 40, at: 101_000, durationMs: 10_000, action: 'tend', facing: 'sw' },
  ] },
  { npcId: 'forester', look: 'forester', name: 'Silva the Forester', keepClear: true, periodMs: 190_000, steps: [
    // The Meadow camp (2.0.4): the fountain hides (9, 8) and a pavilion stands on (9, 33); the posts moved to (9, 7) and
    // (7, 33), which the longer walk round the pavilions reaches 3 s later.
    { x: 9, y: 7, at: 0, durationMs: 12_000, action: 'tend', facing: 'se' },
    { x: 36, y: 9, at: 46_000, durationMs: 12_000, action: 'tend', facing: 'sw' },
    { x: 33, y: 34, at: 94_000, durationMs: 12_000, action: 'tend', facing: 'se' },
    { x: 7, y: 33, at: 141_000, durationMs: 12_000, action: 'tend', facing: 'se' },
  ] },
];

/** Every tile an NPC stands on during its routine (players are kept off these). */
export function npcPostTiles(routines: NpcRoutine[] = NPC_ROUTINES): Set<string> {
  return new Set(routines.flatMap(r => r.steps.map(s => `${s.x},${s.y}`)));
}

/**
 * The night watch is out while the camp torches are at least half lit (src/game/lighting.ts `torchIntensity`). They brighten
 * over the last 3 minutes of the afternoon and dim over the last 3 minutes of the evening, so the patrols take up and put
 * down their torches with the camp's, never at the slot edge (review fix 5).
 */
export const NIGHT_WATCH_TORCHES = 0.5;
const nightWatch = (nowMs: number) => lightingAt(nowMs).torchIntensity >= NIGHT_WATCH_TORCHES;

/** The art an NPC wears at shared time `nowMs`: the night watch's while the camp torches burn, its own otherwise. */
export function npcLookAt(routine: NpcRoutine, nowMs: number): string {
  return routine.evening && nightWatch(nowMs) ? routine.evening.look : routine.look ?? routine.npcId;
}

/** Whether an NPC carries a lit torch at shared time `nowMs`: a night-watch patrol, while the camp torches burn. */
export function npcCarriesTorch(routine: NpcRoutine, nowMs: number): boolean {
  return !!routine.evening?.torch && nightWatch(nowMs);
}

/** Beds and seats: where gladiators sleep, sit and eat (their props' footprints). */
const BED_OR_SEAT = /^(bedroll|bench|log-seat)/;
/** The beds alone (the sleeping area is drawn from them). */
const BED = /^bedroll/;

/**
 * The tiles a `keepClear` round never walks on: the gladiators' activity spots (every station that is not an NPC's, the
 * tournament spectator spots, the beds and seats), the Arena floor inside its wall, the whole-trip replay's gate road and
 * every other NPC's post. Its own posts stay open to it.
 */
export function keepClearTiles(map: MapData, routine: NpcRoutine, routines: NpcRoutine[] = NPC_ROUTINES): Set<string> {
  const tiles = new Set<string>();
  for (const zone of map.zones) for (const s of zone.stations) if (!s.npc) tiles.add(`${s.x},${s.y}`);
  for (const s of spectatorSpots(map)) tiles.add(`${s.x},${s.y}`);
  for (const p of map.props) {
    if (!BED_OR_SEAT.test(p.frame)) continue;
    for (let y = p.y; y < p.y + p.d; y += 1) for (let x = p.x; x < p.x + p.w; x += 1) tiles.add(`${x},${y}`);
  }
  // Task 34: the sleeping area. A sleeper lies along its bed onto the foot tile and is drawn tall, so a round in the aisle between the bed rows
  // is drawn over the sleepers: the rectangle that holds every bedroll of the map, one tile wider on every side, is closed to the rounds.
  const beds = map.props.filter(p => BED.test(p.frame));
  if (beds.length > 0) {
    const x0 = Math.min(...beds.map(p => p.x)) - 1, x1 = Math.max(...beds.map(p => p.x + p.w)) + 1;
    const y0 = Math.min(...beds.map(p => p.y)) - 1, y1 = Math.max(...beds.map(p => p.y + p.d)) + 1;
    for (let y = Math.max(0, y0); y < Math.min(map.height, y1); y += 1) for (let x = Math.max(0, x0); x < Math.min(map.width, x1); x += 1) tiles.add(`${x},${y}`);
  }
  if (map.arena) {
    const [cx, cy] = map.arena.centre;
    for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
      if (Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= map.arena.radius + 0.5) tiles.add(`${x},${y}`);
    }
  }
  for (const p of gateRoadTiles(map)) tiles.add(`${p.x},${p.y}`);
  for (const post of npcPostTiles(routines.filter(r => r !== routine))) tiles.add(post);
  for (const s of routine.steps) tiles.delete(`${s.x},${s.y}`);
  return tiles;
}

type Leg = { step: NpcStep; next: NpcStep; nextAt: number; path: TilePoint[]; length: number };
/** Each round's legs, by the round itself, so a stroller's go with it when its slot is over. */
const legCache = new WeakMap<MapData, WeakMap<NpcRoutine, Leg[]>>();

function gridFor(routine: NpcRoutine, map: MapData): Grid {
  const grid = gridFromMap(map);
  if (!routine.keepClear) return grid;
  const blocked = keepClearTiles(map, routine);
  return { ...grid, walkable: (x, y) => grid.walkable(x, y) && !blocked.has(`${x},${y}`) };
}

function legsFor(routine: NpcRoutine, map: MapData): Leg[] {
  let perMap = legCache.get(map);
  if (!perMap) { perMap = new WeakMap(); legCache.set(map, perMap); }
  const cached = perMap.get(routine);
  if (cached) return cached;
  const grid = routine.paths ? null : gridFor(routine, map);
  const steps = [...routine.steps].sort((a, b) => a.at - b.at);
  const legs = steps.map((step, i) => {
    const next = steps[(i + 1) % steps.length];
    const nextAt = i + 1 < steps.length ? next.at : next.at + routine.periodMs;
    const path = grid ? findPath(grid, { x: step.x, y: step.y }, { x: next.x, y: next.y }) : routine.paths![i];
    if (!path) throw new Error(`NPC ${routine.npcId}: no path from ${step.x},${step.y} to ${next.x},${next.y}`);
    return { step, next, nextAt, path, length: pathLength(path) };
  });
  perMap.set(routine, legs);
  return legs;
}

/** The leg an NPC is on at `nowMs` (the stand at its post and the walk to the next one) and how long ago it began. */
function legAt(routine: NpcRoutine, map: MapData, nowMs: number): { leg: Leg; sinceMs: number } {
  const legs = legsFor(routine, map);
  let t = ((nowMs % routine.periodMs) + routine.periodMs) % routine.periodMs;
  if (t < legs[0].step.at) t += routine.periodMs;
  for (const leg of legs) {
    if (t >= leg.step.at && t < Math.max(leg.step.at + leg.step.durationMs, leg.nextAt)) return { leg, sinceMs: t - leg.step.at };
  }
  return { leg: legs[0], sinceMs: 0 };
}

/** Where an NPC is and what it is doing at shared time `nowMs`. */
export function planNpcPosition(routine: NpcRoutine, map: MapData, nowMs: number, tilesPerSecond = NPC_WALK_TILES_PER_SECOND): NpcPosition {
  const { leg, sinceMs } = legAt(routine, map, nowMs);
  const { step, next } = leg;
  if (sinceMs < step.durationMs) return { x: step.x + 0.5, y: step.y + 0.5, action: step.action, facing: step.facing };
  const walked = (sinceMs - step.durationMs) * (tilesPerSecond / 1000);
  if (walked >= leg.length) return { x: next.x + 0.5, y: next.y + 0.5, action: 'idle', facing: next.facing };
  const p = pointAlong(leg.path, walked);
  return { x: p.x, y: p.y, action: 'walk', facing: facingFor(p.dx, p.dy, step.facing) };
}

/** The tiles an NPC is walking along at `nowMs` and when it set off, or null while it stands (a pet trails its owner by them). */
export function npcWalkAt(routine: NpcRoutine, map: MapData, nowMs: number, tilesPerSecond = NPC_WALK_TILES_PER_SECOND): { path: TilePoint[]; startedAt: number } | null {
  const { leg, sinceMs } = legAt(routine, map, nowMs);
  const walkedMs = sinceMs - leg.step.durationMs;
  if (walkedMs < 0 || walkedMs * (tilesPerSecond / 1000) >= leg.length) return null;
  return { path: leg.path, startedAt: nowMs - walkedMs };
}

/** Reduced motion: an NPC keeps to its first post instead of touring the camp. */
export function stillNpc(routine: NpcRoutine): NpcPosition {
  const first = [...routine.steps].sort((a, b) => a.at - b.at)[0];
  return { x: first.x + 0.5, y: first.y + 0.5, action: first.action, facing: first.facing };
}

/** Walking time each leg needs versus the time the schedule allows (used by tests). */
export function routineSlack(routine: NpcRoutine, map: MapData, tilesPerSecond = NPC_WALK_TILES_PER_SECOND): number[] {
  return legsFor(routine, map).map(leg => leg.nextAt - (leg.step.at + leg.step.durationMs) - (leg.length / tilesPerSecond) * 1000);
}

/** The tiles of each leg, from each post to the next and from the last back to the first (used by tests). */
export function routePaths(routine: NpcRoutine, map: MapData): TilePoint[][] {
  return legsFor(routine, map).map(leg => leg.path);
}

/** A merchant that stands still while its shop bubble is open: the round's time stops at `fromMs` and resumes after. */
export type NpcHold = { heldMs: number; fromMs: number | null };
export const NO_HOLD: NpcHold = { heldMs: 0, fromMs: null };

/** The round time to plan an NPC's position with: real time less the time it has been held. */
export function heldNpcTime(hold: NpcHold, nowMs: number): number {
  return hold.fromMs !== null ? hold.fromMs - hold.heldMs : nowMs - hold.heldMs;
}

export function holdNpc(hold: NpcHold, nowMs: number): NpcHold {
  return hold.fromMs === null ? { heldMs: hold.heldMs, fromMs: nowMs } : hold;
}

export function releaseNpc(hold: NpcHold, nowMs: number): NpcHold {
  return hold.fromMs === null ? hold : { heldMs: hold.heldMs + (nowMs - hold.fromMs), fromMs: null };
}
