// Patch 2.0.7 (spec "In camp"; Avi, 19 Dec: "pets in the camp should disappear, the only pets are those players owns"): the pets a camp
// draws, and where a pet that stays in camp while its owner is out goes. A pet whose owner is in camp walks beside it (src/game/pets.ts);
// one whose owner is on a trip it stayed home from strolls slowly between the campfire and the tents ("Wanders by the campfire", Avi's
// choice). Its stops come from its owner's id, the trip's slot, the map and the tiles `taken` (the NPC posts, the hidden tiles and the
// earlier pets' stops: nothing that differs between viewers), its walk from those stops on the shared clock like the strollers'
// (src/game/stroll.ts). Nothing here is random or reads a clock; a pet grants nothing and changes nothing the game reports.
import type { PublicActor } from '@contracts/reads';
import { isPetId, type PetId } from '@domain/pets';
import type { Direction, MapData, TilePoint } from './assets';
import { locationKind } from './actors';
import { SLOT_MS } from './lighting';
import { planNpcPosition, stillNpc, type NpcRoutine, type NpcStep } from './npcs';
import { facingFor, findPath, gridFromMap, pathFrom, pathLength, pointAlong } from './paths';
import type { PetPose } from './pets';
import { roll, strollFacing, strollGround, strollJoin, STROLL_TILES_PER_SECOND } from './stroll';

/** The most pets a camp draws at once, beside their owners or strolling (spec: not measured; "your own always first"). */
export const CAMP_PET_CAP = 40;

/** A pet the camp draws: its owner's id and name, the pet and its coat (null: its own colors), and whether it stays in camp while its owner is out. */
export type CampPet = { gladiatorId: string; ownerName: string; pet: PetId; coat: string | null; stays: boolean };

/**
 * The pets a camp draws, at most `cap`: the pet of each owner placed in camp (`placed`), and that of each owner away on a trip whose public
 * actor says the pet stayed (`petInCamp`, written from the trip's own record as it started, so a change of mind mid-trip never moves it).
 * An owner resting at home is neither, and draws none. The `cap` are chosen with the viewer's own pet (`ownId`) first, then by owner id,
 * and come back in owner id order: the scene places them in this order, each avoiding the pets before it, so two pets that want the same
 * tile stand the same way on every screen.
 */
export function campPets(actors: readonly PublicActor[], placed: (gladiatorId: string) => boolean, ownId: string | null, cap = CAMP_PET_CAP): CampPet[] {
  const pets: CampPet[] = [];
  for (const actor of actors) {
    const looks = actor.looks, pet = looks?.pet;
    if (!isPetId(pet)) continue;
    const coat = looks?.petCoat ?? null;
    if (placed(actor.gladiatorId)) pets.push({ gladiatorId: actor.gladiatorId, ownerName: actor.name, pet, coat, stays: false });
    else if (!actor.resting && locationKind(actor.location) === 'away' && looks?.petInCamp === true) {
      pets.push({ gladiatorId: actor.gladiatorId, ownerName: actor.name, pet, coat, stays: true });
    }
  }
  const byId = (a: CampPet, b: CampPet) => (a.gladiatorId < b.gladiatorId ? -1 : a.gladiatorId > b.gladiatorId ? 1 : 0);
  const rank = (p: CampPet) => (p.gladiatorId === ownId ? 0 : 1);
  return pets.sort((a, b) => rank(a) - rank(b) || byId(a, b)).slice(0, cap).sort(byId);
}

/** The slot a staying pet's walk is planned for: the trip's first, so its walk goes on unbroken for the whole trip. */
export function stayingSlot(actor: Pick<PublicActor, 'startsAtMs'>, fallbackSlot: number): number {
  return actor.startsAtMs === null ? fallbackSlot : Math.floor(actor.startsAtMs / SLOT_MS);
}

/** How near the campfire (tiles, from its tile) and a tent (tiles, from its footprint) a stop is. */
const FIRE_REACH = 3.5;
const TENT_REACH = 2;
/** At each stop it looks about for a moment, then sits for a seeded 14 to 30 s (ms). */
const SETTLE_MS = 3_000;
const SIT_MS = 14_000;
const SIT_SPREAD_MS = 16_000;

const key = (x: number, y: number) => `${x},${y}`;
type PetGround = { fire: readonly TilePoint[]; tents: readonly TilePoint[] };
const GROUND = new WeakMap<MapData, PetGround>();

/**
 * Where a staying pet may stop: the strollers' stops in the rest zone (free ground joined to the rest, off everyone's spots, the NPCs'
 * rounds, the beds, the gate and the halls' doorsteps) within `FIRE_REACH` of the campfire, and those within `TENT_REACH` of a tent.
 */
function petGround(map: MapData): PetGround {
  const known = GROUND.get(map);
  if (known) return known;
  const rest = strollGround(map).stops.get('rest') ?? [];
  const fire = map.props.find(p => /^campfire\//.test(p.frame));
  const tents = map.props.filter(p => /^pavilion/.test(p.frame));
  const toTent = (t: TilePoint) => Math.min(Infinity, ...tents.map(p => Math.max(Math.max(p.x - t.x, 0, t.x - (p.x + p.w - 1)), Math.max(p.y - t.y, 0, t.y - (p.y + p.d - 1)))));
  const ground = {
    fire: fire ? rest.filter(t => Math.hypot(t.x - fire.x, t.y - fire.y) <= FIRE_REACH).map(({ x, y }) => ({ x, y })) : [],
    tents: rest.filter(t => toTent(t) <= TENT_REACH).map(({ x, y }) => ({ x, y })),
  };
  GROUND.set(map, ground);
  return ground;
}

/**
 * A staying pet's stops for a slot: one by the campfire, one by the tents and another by the campfire, each the free tile its own seed
 * likes best, none `taken` nor taken twice. A place with no free tile left is skipped: fewer stops, none in a camp with no room.
 */
export function petStayStops(map: MapData, gladiatorId: string, slotIndex: number, taken: ReadonlySet<string>): TilePoint[] {
  const { fire, tents } = petGround(map);
  const seed = `${gladiatorId}/${slotIndex}/pet`;
  const chosen = new Set<string>();
  const pick = (tiles: readonly TilePoint[], n: number): TilePoint[] => {
    let best: { tile: TilePoint; rank: number } | null = null;
    for (const tile of tiles) {
      const k = key(tile.x, tile.y);
      if (taken.has(k) || chosen.has(k)) continue;
      const rank = roll(`${seed}/${n}/${k}`);
      if (!best || rank < best.rank) best = { tile, rank };
    }
    if (!best) return [];
    chosen.add(key(best.tile.x, best.tile.y));
    return [best.tile];
  };
  return [...pick(fire, 0), ...pick(tents, 1), ...pick(fire, 2)];
}

/**
 * A staying pet's round for a slot (plan its position with `petStayPose`), timed so it stands at its first stop as the slot starts: at each
 * stop it looks about for `SETTLE_MS`, then sits (a `tend` step) for a seeded while, then walks to the next stop at the strollers' pace
 * (`STROLL_TILES_PER_SECOND`). The walks are searched here, so build it once for its stops, never per frame. With one stop it stays there.
 */
export function petStayRoutine(map: MapData, gladiatorId: string, slotIndex: number, taken: ReadonlySet<string>): NpcRoutine {
  const stops = petStayStops(map, gladiatorId, slotIndex, taken);
  const npcId = `pet:${gladiatorId}`;
  if (stops.length === 0) return { npcId, periodMs: 1, steps: [], paths: [] };
  const { grid } = strollGround(map);
  let walks = stops.length === 1 ? [[{ ...stops[0] }]] : stops.map((stop, i) => findPath(grid, stop, stops[(i + 1) % stops.length]));
  // `strollGround` keeps only stops joined to one another, so every walk is found; a camp that breaks that keeps the pet at its first stop.
  if (!walks.every(path => path !== null)) { stops.splice(1); walks = [[{ ...stops[0] }]]; }
  const slotStartMs = slotIndex * SLOT_MS;
  const sits = stops.map((_, i) => SIT_MS + roll(`${gladiatorId}/${slotIndex}/pet/sit/${i}`) % (SIT_SPREAD_MS + 1));
  const walkMs = walks.map(path => (stops.length === 1 ? 0 : Math.ceil((pathLength(path!) / STROLL_TILES_PER_SECOND) * 1000)));
  const periodMs = stops.reduce((sum, _, i) => sum + SETTLE_MS + sits[i] + walkMs[i], 0);
  let at = ((slotStartMs % periodMs) + periodMs) % periodMs;
  const steps: NpcStep[] = [], paths: TilePoint[][] = [];
  stops.forEach((stop, i) => {
    const facing = stops.length === 1 ? 'se' : strollFacing(stops, i);
    steps.push({ x: stop.x, y: stop.y, at, durationMs: SETTLE_MS, action: 'idle', facing });
    paths.push([{ x: stop.x, y: stop.y }]);
    steps.push({ x: stop.x, y: stop.y, at: at + SETTLE_MS, durationMs: sits[i], action: 'tend', facing });
    paths.push(walks[i]!);
    at += SETTLE_MS + sits[i] + walkMs[i];
  });
  return { npcId, periodMs, steps, paths };
}

/** Where a staying pet is at shared time `nowMs`, and what it does: walking, sitting at a stop (its `tend` steps), or looking about. */
export function petStayPose(routine: NpcRoutine, map: MapData, nowMs: number, reduced: boolean): PetPose {
  const at = reduced ? stillNpc(routine) : planNpcPosition(routine, map, nowMs, STROLL_TILES_PER_SECOND);
  return { x: at.x, y: at.y, dir: at.facing, action: at.action === 'walk' ? 'walk' : at.action === 'tend' ? 'sit' : 'idle' };
}

/** How long a pet left in camp looks out from the gate before it walks back (2.0.9). */
export const PET_LOOK_OUT_MS = 1_000;

/**
 * A pet's walk back to its round (2.0.9): it looks out from `from` until `lookUntilMs`, walks `path` (tiles; its first is where it
 * stands) to the stop `join`, and the round has it from `join.atMs`.
 */
export type PetWalkBack = { from: TilePoint; facing: Direction; lookUntilMs: number; path: TilePoint[]; join: TilePoint & { facing: Direction; atMs: number } };

/**
 * The walk back of a pet that was last drawn at `from` (map coordinates, as a `PetPose`) facing `facing`, when it starts to stay in
 * camp at `startedAtMs`: to the stop where it can join its round (`strollJoin`), so the hand-over moves it nowhere. The way is searched
 * here: plan it once, never per frame.
 */
export function petWalkBack({ routine, map, from, facing, startedAtMs }: { routine: NpcRoutine; map: MapData; from: TilePoint; facing: Direction;
  startedAtMs: number }): PetWalkBack {
  const tile = { x: Math.floor(from.x), y: Math.floor(from.y) };
  const lookUntilMs = startedAtMs + PET_LOOK_OUT_MS;
  const join = strollJoin(routine, map, tile, lookUntilMs, STROLL_TILES_PER_SECOND);
  // A round's stops are all reachable from where a pet walks; a camp that breaks that walks it straight.
  const path = pathFrom(from, findPath(gridFromMap(map), tile, join) ?? [tile, { x: join.x, y: join.y }]);
  return { from: { x: from.x, y: from.y }, facing, lookUntilMs, path, join };
}

/** Where a pet walking back is at `nowMs`; null once its round has it (`petStayPose`), and at once with reduced motion. */
export function petWalkBackPose(walk: PetWalkBack, routine: NpcRoutine, map: MapData, nowMs: number, reduced: boolean): PetPose | null {
  if (reduced) return null;
  if (nowMs < walk.lookUntilMs) return { ...walk.from, dir: walk.facing, action: 'idle' };
  const walked = (nowMs - walk.lookUntilMs) * (STROLL_TILES_PER_SECOND / 1000);
  if (walked < pathLength(walk.path)) {
    const at = pointAlong(walk.path, walked);
    return { x: at.x, y: at.y, dir: facingFor(at.dx, at.dy, walk.facing), action: 'walk' };
  }
  // There early: it sits until its round comes to this stop.
  if (nowMs < walk.join.atMs) return { x: walk.join.x + 0.5, y: walk.join.y + 0.5, dir: walk.join.facing, action: 'sit' };
  // The round stands (or sits) at this stop now.
  return null;
}

/** A pet's way to its owner, kept from frame to frame: the tile it was searched to, and the tiles still to pass before it. */
export type PetWay = { tile?: TilePoint; via: TilePoint[] };

/**
 * A pet that stayed in camp and whose owner is back walks to it (2.0.9) instead of jumping beside it: `from` is where it was drawn, `to`
 * where it would stand following. Its pose `tiles` farther along `way`; null once that reaches `to` (or there is no way), and the pet
 * follows. `to` moves with the owner: the way is searched again only when `to` is on another tile, and `way` is updated in place.
 */
export function petWalkToward(map: MapData, from: PetPose, to: TilePoint, tiles: number, way: PetWay): PetPose | null {
  const tile = { x: Math.floor(to.x), y: Math.floor(to.y) };
  if (way.tile?.x !== tile.x || way.tile.y !== tile.y) {
    const path = findPath(gridFromMap(map), { x: Math.floor(from.x), y: Math.floor(from.y) }, tile);
    if (!path) return null;
    way.tile = tile;
    // Neither the tile it stands on nor the last one: it goes straight on from where it is, never back to a middle behind it, and to
    // the very point (a following pet may stand between two tiles). Both ends are on a neighbour of the tile next to them.
    way.via = path.slice(1, -1);
  }
  const points = [{ x: from.x - 0.5, y: from.y - 0.5 }, ...way.via, { x: to.x - 0.5, y: to.y - 0.5 }];
  if (pathLength(points) <= tiles) return null;
  const at = pointAlong(points, tiles);
  let walked = 0;
  way.via = way.via.filter((_, i) => (walked += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y)) > tiles);
  return { x: at.x, y: at.y, dir: facingFor(at.dx, at.dy, from.dir), action: 'walk' };
}

/** Stops a round visits (its `tend` steps, one per stop). */
const stopCount = (routine: NpcRoutine) => routine.steps.filter(step => step.action === 'tend').length;

/**
 * The rounds of every pet staying in camp, by owner id: planned in owner id order whatever order they come in, each pet's stops taken
 * from those left by the pets before it, so two pets do not share a stop and every viewer sees the same rounds. In a camp so busy that
 * fewer than two free stops are left, a pet shares the stops of the pets before it (never a `taken` one), so every staying pet is drawn.
 */
export function petStays(map: MapData, pets: readonly { gladiatorId: string; slotIndex: number }[], taken: ReadonlySet<string>): Map<string, NpcRoutine> {
  const used = new Set(taken);
  const rounds = new Map<string, NpcRoutine>();
  for (const { gladiatorId, slotIndex } of [...pets].sort((a, b) => (a.gladiatorId < b.gladiatorId ? -1 : a.gladiatorId > b.gladiatorId ? 1 : 0))) {
    let routine = petStayRoutine(map, gladiatorId, slotIndex, used);
    if (stopCount(routine) < 2) routine = petStayRoutine(map, gladiatorId, slotIndex, taken);
    if (routine.steps.length === 0) continue;
    for (const step of routine.steps) used.add(key(step.x, step.y));
    rounds.set(gladiatorId, routine);
  }
  return rounds;
}
