// Patch 2.0.6: the strollers. Some idle gladiators walk slowly between the campfire, the dummies and the stalls for the slot
// (`idlePlace`, src/game/actors.ts), pausing at each. A stroller's stops come from its id, the slot, the map and the tiles
// others stand on (`layoutCamp`), its walk from those stops on the shared clock like the camp NPCs' rounds (src/game/npcs.ts);
// nothing here is random or reads a clock. Viewers with the same stops for a stroller see the same walk. Someone who was in camp
// before the slot or an arrival keeps the idle spots it knows, so a few stops differ from a newcomer's when someone stands on
// one, or right behind or in front of it (tests/domain/camp-crowd.test.ts holds the share). Strolling is only a way of standing
// about the camp: it grants nothing and changes nothing the game reports.
import type { Direction, MapData, MapZone, TilePoint } from './assets';
import { BESIDE_TILES, IDLE_SPOTS, atArenaWall, crowding, freeTiles, idleSpotDistance, ranksBefore } from './crowd';
import { hashString } from './hash';
import { NPC_ROUTINES, NPC_WALK_TILES_PER_SECOND, keepClearTiles, routePaths, type NpcRoutine } from './npcs';
import { facingFor, findPath, gridFromMap, pathLength, type Grid } from './paths';

/** A stroll is slower than a walk: this share of the gladiators' walk speed. */
export const STROLL_PACE = 0.6;
export const STROLL_TILES_PER_SECOND = NPC_WALK_TILES_PER_SECOND * STROLL_PACE;
/** The shortest pause at a stop, and how much longer the longest is (ms). */
const PAUSE_MS = 20_000;
const PAUSE_SPREAD_MS = 20_000;
/** Where a stroller stops, once in each: beside the seats round the campfire and the tables, the dummies and the stalls. */
const PLACES: readonly MapZone['id'][] = Object.keys(IDLE_SPOTS);

const key = (x: number, y: number) => `${x},${y}`;

/** A seeded number of 32 bits: the camp's hash, mixed once more so texts that differ in one digit pick apart (a staying pet's too, 2.0.7). */
export function roll(text: string): number {
  let h = hashString(text);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * The ground of a map strollers use: where they walk, and the tiles they may stop on by zone, with how far each is from where
 * the idle gather there (every tile within `BESIDE_TILES` counts the same).
 */
export type Ground = { grid: Grid; stops: ReadonlyMap<MapZone['id'], readonly (TilePoint & { distance: number })[]> };
const GROUND = new WeakMap<MapData, Ground>();

/**
 * Strollers walk where a camp NPC that keeps clear does (`keepClearTiles`): round every station, bed, seat and NPC post, the
 * Arena and the gate's road. They stop only on tiles joined to one another by that ground, away from the Arena wall, off the
 * NPCs' own rounds (the paths everyone walks) and off the halls' doorsteps (they open to the south-west; the home's own is in none of the three zones).
 * A pet that stays in camp (2.0.7, src/game/pet-stay.ts) walks and stops on the same ground.
 */
export function strollGround(map: MapData): Ground {
  const known = GROUND.get(map);
  if (known) return known;
  const whole = gridFromMap(map);
  const closed = keepClearTiles(map, { npcId: 'stroll', periodMs: 1, steps: [] });
  const grid: Grid = { ...whole, walkable: (x, y) => whole.walkable(x, y) && !closed.has(key(x, y)) };
  const joined = largestStretch(grid);
  const never = new Set<string>(NPC_ROUTINES.flatMap(routine => routePaths(routine, map).flat()).map(p => key(p.x, p.y)));
  for (const p of map.props) if (/^hall-/.test(p.frame)) for (let dx = 0; dx < p.w; dx += 1) never.add(key(p.x + dx, p.y + p.d));
  const stops = new Map(PLACES.filter(zone => map.zones.some(z => z.id === zone)).map(zone => [zone, freeTiles(map, zone, never)
    .filter(t => joined.has(key(t.x, t.y)) && !atArenaWall(map, t))
    .map(t => ({ ...t, distance: Math.max(BESIDE_TILES, idleSpotDistance(map, zone, t)) }))] as const));
  const ground = { grid, stops };
  GROUND.set(map, ground);
  return ground;
}

/** The largest set of tiles a walk joins to one another (a diagonal step needs both tiles beside it, so sides are enough). */
function largestStretch(grid: Grid): ReadonlySet<string> {
  const seen = new Set<string>();
  let largest = new Set<string>();
  for (let y = 0; y < grid.height; y += 1) for (let x = 0; x < grid.width; x += 1) {
    if (!grid.walkable(x, y) || seen.has(key(x, y))) continue;
    const stretch = new Set([key(x, y)]);
    const open = [{ x, y }];
    for (let at = open.pop(); at; at = open.pop()) {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const next = { x: at.x + dx, y: at.y + dy };
        if (!grid.walkable(next.x, next.y) || stretch.has(key(next.x, next.y))) continue;
        stretch.add(key(next.x, next.y));
        open.push(next);
      }
    }
    for (const tile of stretch) seen.add(tile);
    if (stretch.size > largest.size) largest = stretch;
  }
  return largest;
}

/**
 * A stroller's stops for a slot, in a seeded order: one free tile by the campfire, one by the dummies and one by the stalls,
 * none of them `taken`. Nobody sets out from the stalls: they were where everyone idle stood before 2.0.6, and with reduced
 * motion a stroller keeps to its first stop all slot. In each place it takes the tile its own seed likes best of those close by
 * (`BESIDE_TILES`, else the nearest) where nobody's body overlaps its own (`crowding` 2: one of the `people` right behind or in
 * front). Someone standing beside a stop does not count, so that people coming and going move as few walks as can be. A place
 * with no free tile left is skipped: fewer stops, none in a camp with no room at all.
 */
export function strollStops(map: MapData, gladiatorId: string, slotIndex: number, taken: ReadonlySet<string>, people: ReadonlySet<string> = taken): TilePoint[] {
  const seed = `${gladiatorId}/${slotIndex}/stroll`;
  const { stops } = strollGround(map);
  const order = PLACES.map(zone => ({ zone, roll: roll(`${seed}/${zone}`) })).sort((a, b) => a.roll - b.roll);
  if (order[0].zone === 'merchants') order.push(order.shift()!);
  return order.flatMap(({ zone }) => {
    let best: { tile: TilePoint; rank: number[] } | null = null;
    for (const { x, y, distance } of stops.get(zone) ?? []) {
      if (taken.has(key(x, y))) continue;
      const rank = [crowding({ x, y }, people) === 2 ? 1 : 0, distance, roll(`${seed}/${x},${y}`)];
      if (!best || ranksBefore(rank, best.rank)) best = { tile: { x, y }, rank };
    }
    return best ? [best.tile] : [];
  });
}

/** Where a stroller looks while it pauses at stop `i`: toward its next one. */
export function strollFacing(stops: readonly TilePoint[], i: number): Direction {
  const next = stops[(i + 1) % stops.length];
  return facingFor(next.x - stops[i].x, next.y - stops[i].y);
}

/**
 * A stroller's round, timed so it stands at its first stop at `slotStartMs`: a seeded pause of 20 to 40 s at each stop, then
 * the walk to the next one at `STROLL_TILES_PER_SECOND` (plan its position with that speed). The walks are searched here, so
 * build it once for its stops, never per frame. With one stop it simply stands there.
 */
export function strollRoutine(gladiatorId: string, stops: readonly TilePoint[], slotStartMs: number, map: MapData): NpcRoutine {
  const { grid } = strollGround(map);
  const paths = stops.length === 1 ? [[{ x: stops[0].x, y: stops[0].y }]] : stops.map((stop, i) => findPath(grid, stop, stops[(i + 1) % stops.length]));
  // `strollStops` only gives stops with a way between them.
  if (!paths.every(path => path !== null)) return strollRoutine(gladiatorId, stops.slice(0, 1), slotStartMs, map);
  const pauses = stops.map((_, i) => PAUSE_MS + roll(`${gladiatorId}/${slotStartMs}/pause/${i}`) % (PAUSE_SPREAD_MS + 1));
  const walks = paths.map(path => Math.ceil((pathLength(path) / STROLL_TILES_PER_SECOND) * 1000));
  const periodMs = stops.reduce((sum, _, i) => sum + pauses[i] + walks[i], 0);
  let at = ((slotStartMs % periodMs) + periodMs) % periodMs;
  const steps = stops.map((stop, i) => {
    const step = { x: stop.x, y: stop.y, at, durationMs: pauses[i], action: 'idle' as const, facing: strollFacing(stops, i) };
    at += pauses[i] + walks[i];
    return step;
  });
  return { npcId: `stroll:${gladiatorId}`, periodMs, steps, paths };
}

/** How far ahead a join is looked for (ms): longer than the longest walk across a camp. */
const JOIN_WITHIN_MS = 600_000;

/**
 * Where a gladiator on tile `from` at `nowMs` joins a stroll that is under way: the first stop it can walk to
 * (`tilesPerSecond`) before the stroll leaves it, and when the stroll gets there (`atMs`; it waits at the stop until then).
 * From `atMs` or its arrival on, whichever is later, it is where the stroll has it, as for anyone with the same stops.
 */
export function strollJoin(routine: NpcRoutine, map: MapData, from: TilePoint, nowMs: number, tilesPerSecond: number): TilePoint & { facing: Direction; atMs: number } {
  const grid = gridFromMap(map);
  const arrivals = routine.steps.map(step => {
    const path = findPath(grid, from, step);
    // A tile more: it may set off from beside the middle of its tile.
    return path ? nowMs + ((pathLength(path) + 1) / tilesPerSecond) * 1000 : nowMs;
  });
  const { periodMs, steps } = routine;
  const round = nowMs - (((nowMs % periodMs) + periodMs) % periodMs) - periodMs;
  for (let start = round; start < nowMs + JOIN_WITHIN_MS; start += periodMs) {
    for (const [i, step] of steps.entries()) {
      if (arrivals[i] <= start + step.at + step.durationMs) return { x: step.x, y: step.y, facing: step.facing, atMs: start + step.at };
    }
  }
  return { x: steps[0].x, y: steps[0].y, facing: steps[0].facing, atMs: nowMs };
}
