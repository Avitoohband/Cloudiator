// Where a raid party is at every moment (2.0.6, spec goal 17): the pure half of the raid's live view and replay. A function of the
// raid's map, the stages the read holds and the raid clock alone: no Phaser, React, clock or random numbers, so the same input gives
// the same picture at every millisecond, forwards and backwards. The scene (Task 20) only draws it.
//   between fights   the party goes room to room along the map's route. Live, each gap is shared evenly by the route points between
//                    two rooms: at each it walks on at the walking speed, then looks around (the expedition's search) until the next
//                    leg. A replay spreads one walk over the whole gap, the walk animation keeping pace with the ground.
//   in a fight       both sides stand on places that are worked out once per room (walkable, 20 px apart, the sides 48 px apart); the
//                    poses follow the log as the dungeon view does (src/game/party-actions.ts).
//   after a loss     the party walks to the safe point and rests; after the last win it walks to the end, cheers and looks around.
// Walking, a party goes in single file on the route itself. Its places are worked out in screen pixels (iso.ts), its paths in tiles.
import type { PartyCombatant, PartyRole } from '@contracts/events';
import type { RaidLiveFight } from '@contracts/raids';
import { cueAt, RAID_MINUTE, type RaidSite } from '../features/raids/raid-state';
import { partyBeforeFirstFight } from '../features/raids/raid-watch';
import { loadAssetManifest, type ActionId, type Direction, type MapData, type TilePoint } from './assets';
import { CREATURE_FADE_MS } from './expedition-creatures';
import { REST_PATTERN, searchAround, wanderAround, type WanderPoint } from './expedition-path';
import { screenToWorld, tileCentre, worldToScreen, type Point } from './iso';
import { IMPACT_MS, partyAnimation, REACTION_MS } from './party-actions';
import { groupPartyReplay, reducePartyReplay } from './party-replay';
import { facingFor, findPath, gridFromMap, type Grid } from './paths';
import { REPLAY_OUTRO_MS } from './replay';

export type RaidPictureInput = {
  content: RaidSite; stages: readonly RaidLiveFight[]; elapsedMs: number; ownId: string | null; ownName: string | null;
  replay: boolean; reduced: boolean; tilesPerSecond: number;
};
export type RaidUnit = {
  id: string; gladiatorId: string | null; name: string; role: PartyRole; seat: number | null; own: boolean;
  /** A key of raidArt.foes (from the foe's name), or null for the party. */
  foe: string | null; boss: boolean;
  /** The boss's single picture (raidArt.keeper / raidArt.dragon frame name) for the cue it is at; null for everyone else. */
  pose: string | null;
  feet: { x: number; y: number }; facing: Direction; action: ActionId; animationMs: number;
  hp: number | null; max: number | null; alpha: number;
};
export type RaidPicture = {
  phase: 'way' | 'room' | 'fight' | 'safe' | 'end'; units: RaidUnit[]; follow: { x: number; y: number };
  /** `id` names the hit for as long as it shows: its fight and its place in the log. */
  hits: { id: string; target: string; damage: number; critical: boolean; heal: boolean; elapsedMs: number }[]; impacts: { target: string; effect: string; elapsedMs: number }[];
};

/** A room: where the fight stands, and the places of up to three fighters a side (screen pixels, the first of each side on its own point). */
export type RaidRoom = {
  label: string; startMs: number; point: TilePoint; enemy: TilePoint; routeIndex: number; boss: boolean;
  party: Point[]; foes: Point[]; partyFacing: Direction; foeFacing: Direction;
};
type Poly = { pts: Point[]; cum: number[] };
type Unit = { out: Poly; l: number; inn: Poly; e: number; from: Point; to: Point };
type Trip = { kind: 'between' | 'safe' | 'end'; main: Poly; legEnds: number[]; legTiles: TilePoint[]; units: Unit[]; lambda: number; qEnd: number;
  fromFacing: Direction; toFacing: Direction; arrivalTile: TilePoint };
export type RaidJourney = {
  id: RaidSite; grid: Grid; route: TilePoint[]; safe: TilePoint; end: TilePoint; rooms: RaidRoom[]; entrance: Point[];
  art: { foes: Map<string, string>; frames: Record<string, string>; cues: Record<string, string> };
  avoid: Set<string>; paths: Map<string, TilePoint[]>; trips: Map<string, Trip>; wander: Map<string, WanderPoint[]>;
};

/** The fight's foes come in over this long, and fade this long after the outro (as creatures do). */
export const RAID_FOE_IN_MS = 400;
/** A fight stays on screen this long after its last event: the poses end and the foes fade away. */
export const RAID_OUTRO_MS = REPLAY_OUTRO_MS;
/** A replay runs this many times faster than the raid did (RaidRun steps it 18 000 ms every 120 ms between fights). */
export const RAID_REPLAY_SPEED = 150;
/** After the last win a live party cheers this long, then looks around; a replay's party cheers until the replay ends. */
const CHEER_MS = 6000;
/** A replay's walk to the safe point or the end is spread over this much raid time (a few seconds at 150 times speed). */
const REPLAY_AFTER_WALK_MS = 300_000;
const HIT_SHOW_MS = 900;
const SIDES_APART = 48, BOSS_APART = 72, NEIGHBOURS_APART = 22, SLOT_STEP = 26;
/** Single file: a follower walks this far (tiles) behind the one in front. */
const FILE_GAP = 1;
const EPS = 1e-9;
const DESYNC_MS = 95;

// ---- geometry -------------------------------------------------------------------------------------------------------------------
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const unitOf = (v: Point): Point => { const n = Math.hypot(v.x, v.y) || 1; return { x: v.x / n, y: v.y / n }; };
const centre = (t: TilePoint): Point => ({ x: t.x + 0.5, y: t.y + 0.5 });
const tileOf = (w: Point): TilePoint => ({ x: Math.floor(w.x), y: Math.floor(w.y) });
const key = (t: TilePoint) => `${t.x},${t.y}`;
const standing = (grid: Grid, px: Point) => { const t = tileOf(screenToWorld(px.x, px.y)); return grid.walkable(t.x, t.y); };

function poly(points: Point[]): Poly {
  const pts: Point[] = [], cum: number[] = [];
  for (const p of points) {
    const last = pts.at(-1);
    if (last && dist(last, p) < EPS) continue;
    cum.push(last ? cum.at(-1)! + dist(last, p) : 0);
    pts.push(p);
  }
  return { pts, cum };
}
/** The point `d` along a polyline (clamped to its ends) and the direction of the stretch it is on. */
function along({ pts, cum }: Poly, d: number): Point & { dx: number; dy: number } {
  if (pts.length === 1) return { ...pts[0], dx: 0, dy: 0 };
  const at = Math.min(Math.max(d, 0), cum.at(-1)!);
  let i = 1;
  while (i < pts.length - 1 && cum[i] < at) i++;
  const a = pts[i - 1], b = pts[i], t = (at - cum[i - 1]) / (cum[i] - cum[i - 1]);
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, dx: b.x - a.x, dy: b.y - a.y };
}
const length = (p: Poly) => p.cum.at(-1)!;

/** Sample places on the walkable tiles around `tile`: each tile's middle and four points inside it (screen pixels). */
function samples(grid: Grid, tile: TilePoint, radius = 4): Point[] {
  const out: Point[] = [];
  for (let y = tile.y - radius; y <= tile.y + radius; y++) for (let x = tile.x - radius; x <= tile.x + radius; x++) {
    if (!grid.walkable(x, y)) continue;
    const c = tileCentre(x, y);
    out.push(c, { x: c.x - 16, y: c.y }, { x: c.x + 16, y: c.y }, { x: c.x, y: c.y - 8 }, { x: c.x, y: c.y + 8 });
  }
  return out;
}
/** Followers of `lead` along `away`: each the free sample nearest its slot, `NEIGHBOURS_APART` from its own side and `apart` from `others`. */
function followers(pool: Point[], lead: Point, away: Point, count: number, others: Point[], apart: number, what: string): Point[] {
  const placed = [lead];
  for (let k = 1; k < count; k++) {
    const slot = { x: lead.x + away.x * SLOT_STEP * k, y: lead.y + away.y * SLOT_STEP * k };
    let best: Point | null = null;
    for (const p of pool) {
      if (placed.some(q => dist(p, q) < NEIGHBOURS_APART) || others.some(q => dist(p, q) < apart)) continue;
      if (!best || dist(p, slot) < dist(best, slot)) best = p;
    }
    if (!best) throw new Error(`${what}: no place for fighter ${k + 1} of ${count}`);
    placed.push(best);
  }
  return placed;
}
/** Both sides of a room: the party about `point`, the foes about `enemy`, pushed apart along the line between when the points are close. */
function roomSpots(grid: Grid, label: string, point: TilePoint, enemy: TilePoint, boss: boolean) {
  const cp = tileCentre(point.x, point.y), ce = tileCentre(enemy.x, enemy.y);
  const away = unitOf({ x: cp.x - ce.x, y: cp.y - ce.y });
  let failure: unknown;
  for (const apart of boss ? [BOSS_APART, SIDES_APART] : [SIDES_APART]) {
    const push = Math.max(0, (apart - dist(cp, ce)) / 2 + 0.5);
    const lead = { x: cp.x + away.x * push, y: cp.y + away.y * push }, foe = { x: ce.x - away.x * push, y: ce.y - away.y * push };
    try {
      if (!standing(grid, lead) || !standing(grid, foe)) throw new Error(`${label}: the two leads do not stand on walkable tiles`);
      const party = followers(samples(grid, point), lead, away, 3, [foe], apart, `${label} party`);
      const foes = followers(samples(grid, enemy), foe, { x: -away.x, y: -away.y }, boss ? 1 : 3, party, apart, `${label} foes`);
      return { party, foes };
    } catch (error) { failure = error; }
  }
  throw failure;
}
const faceOf = (from: Point, to: Point): Direction => (to.x >= from.x ? 'se' : 'sw');

// ---- the journey of a map (computed once) -----------------------------------------------------------------------------------------
const journeys = new WeakMap<MapData, RaidJourney>();

function pathOf(j: RaidJourney, from: TilePoint, to: TilePoint): TilePoint[] {
  const k = `${key(from)}>${key(to)}`;
  let path = j.paths.get(k);
  if (!path) {
    path = findPath(j.grid, from, to) ?? undefined;
    if (!path) throw new Error(`${j.id}: no walkable path from ${key(from)} to ${key(to)}`);
    j.paths.set(k, path);
  }
  return path;
}

/** Everything about a raid map that can be worked out once: the rooms' places, the art keys and the cache of paths and trips. */
export function raidJourney(map: MapData): RaidJourney {
  const cached = journeys.get(map);
  if (cached) return cached;
  const raid = map.raid;
  if (!raid || (map.id !== 'ironwake-redoubt' && map.id !== 'cinder-aerie')) throw new Error(`${map.id} is not a raid map`);
  const grid = gridFromMap(map), art = loadAssetManifest().raidArt;
  const rooms = raid.stages.map((stage, index): RaidRoom => {
    const point = { x: stage.x, y: stage.y }, enemy = { x: stage.enemyX, y: stage.enemyY }, boss = index === raid.stages.length - 1;
    const routeIndex = raid.route.findIndex(p => p.x === point.x && p.y === point.y);
    if (routeIndex < 1) throw new Error(`${map.id}: ${stage.label} is not a route point after the first`);
    const { party, foes } = roomSpots(grid, `${map.id} ${stage.label}`, point, enemy, boss);
    const facing = faceOf(party[0], foes[0]);
    return { label: stage.label, startMs: stage.minute * RAID_MINUTE, point, enemy, routeIndex, boss, party, foes, partyFacing: facing, foeFacing: facing === 'se' ? 'sw' : 'se' };
  });
  const avoid = new Set<string>();
  for (const p of map.props) for (let y = p.y; y < p.y + p.d; y++) for (let x = p.x; x < p.x + p.w; x++) avoid.add(`${x},${y}`);
  for (const room of rooms) avoid.add(key(room.point)).add(key(room.enemy));
  avoid.add(key(raid.safePoint)).add(key(raid.end));
  const dragon = map.id === 'cinder-aerie';
  const j: RaidJourney = { id: map.id, grid, route: raid.route, safe: raid.safePoint, end: raid.end, rooms, entrance: [],
    art: { foes: new Map(Object.entries(art.foes).map(([id, foe]) => [foe.name, id])), frames: dragon ? art.dragon : art.keeper,
      cues: dragon ? { 'breath-warning': 'inhale', breath: 'breath', 'wing-warning': 'wing', 'wing-sweep': 'wing', 'guard-open': 'open' }
        : { 'chain-warning': 'chain-warning', 'chain-sweep': 'chain-sweep' } },
    avoid, paths: new Map(), trips: new Map(), wander: new Map() };
  for (let i = 1; i < raid.route.length; i++) for (const t of pathOf(j, raid.route[i - 1], raid.route[i])) avoid.add(key(t));
  const first = tileCentre(raid.route[0].x, raid.route[0].y), next = tileCentre(raid.route[1].x, raid.route[1].y);
  j.entrance = formation(grid, raid.route[0], unitOf({ x: first.x - next.x, y: first.y - next.y }), `${map.id} entrance`);
  journeys.set(map, j);
  return j;
}
function formation(grid: Grid, tile: TilePoint, away: Point, what: string): Point[] {
  const lead = tileCentre(tile.x, tile.y);
  return followers(samples(grid, tile), lead, away, 3, [], 0, what);
}

// ---- trips: the walk of a party from places to places ---------------------------------------------------------------------------
type Spec = { kind: Trip['kind']; from: number; to: number; dep: number[]; arr: number[] };
const toWorld = (p: Point) => screenToWorld(p.x, p.y);
const tiles = (path: TilePoint[]) => path.map(centre);

function buildTrip(j: RaidJourney, spec: Spec): Trip {
  const a = spec.from < 0 ? 0 : j.rooms[spec.from].routeIndex;
  const legEnds: number[] = [], legTiles: TilePoint[] = [];
  let tilePath: TilePoint[] = [];
  if (spec.kind === 'between') {
    for (let i = a + 1; i <= j.rooms[spec.to].routeIndex; i++) {
      const leg = pathOf(j, j.route[i - 1], j.route[i]);
      tilePath = tilePath.concat(tilePath.length ? leg.slice(1) : leg);
      legEnds.push(tilePath.length - 1);
      legTiles.push(j.route[i]);
    }
  } else {
    tilePath = pathOf(j, j.route[a], spec.kind === 'safe' ? j.safe : j.end);
    legEnds.push(tilePath.length - 1);
  }
  const main = poly(tiles(tilePath));
  const first = tilePath[0], last = tilePath.at(-1)!;
  let arrivals: Point[];
  if (spec.kind === 'between') arrivals = j.rooms[spec.to].party;
  else {
    const end = main.pts.at(-1)!, before = main.pts.at(-2) ?? end, p1 = worldToScreen(end.x, end.y), p0 = worldToScreen(before.x, before.y);
    arrivals = formation(j.grid, last, p1.x === p0.x && p1.y === p0.y ? { x: -1, y: 0 } : unitOf({ x: p0.x - p1.x, y: p0.y - p1.y }), `${j.id} ${spec.kind}`);
  }
  const departures = spec.from < 0 ? j.entrance : j.rooms[spec.from].party;
  const units = spec.dep.map((dep, k): Unit => {
    const from = toWorld(departures[dep]), to = toWorld(arrivals[spec.arr[k]]);
    const out = poly([from, ...tiles(pathOf(j, tileOf(from), first))]);
    const inn = poly([...tiles(pathOf(j, last, tileOf(to))), to]);
    return { out, l: length(out), inn, e: length(inn), from, to };
  });
  const lambda = Math.max(0, ...units.map((u, k) => u.l - k * FILE_GAP));
  const qEnd = length(main) + Math.max(0, ...units.map((u, k) => u.e + k * FILE_GAP));
  return { kind: spec.kind, main, legEnds: legEnds.map(i => main.cum[Math.min(i, main.cum.length - 1)]), legTiles, units, lambda, qEnd,
    fromFacing: spec.from < 0 ? 'se' : j.rooms[spec.from].partyFacing, toFacing: spec.kind === 'between' ? j.rooms[spec.to].partyFacing : 'se', arrivalTile: last };
}
function tripFor(j: RaidJourney, spec: Spec): Trip {
  const k = `${spec.kind}|${spec.from}|${spec.to}|${spec.dep}|${spec.arr}`;
  let trip = j.trips.get(k);
  if (!trip) j.trips.set(k, trip = buildTrip(j, spec));
  return trip;
}
function wanderAt(j: RaidJourney, tile: TilePoint): WanderPoint[] {
  let points = j.wander.get(key(tile));
  if (!points) j.wander.set(key(tile), points = wanderAround(j.grid, tile, j.avoid));
  return points;
}

type Hold = { restMs: number; endMs: number; tile: TilePoint | null };
/** How far along the main path the leader of the file is `lt` ms into the trip (negative while it waits for the file to form), and what it is doing if it stands. */
function leaderAt(trip: Trip, lt: number, gap: number, replay: boolean, tps: number): { q: number; hold: Hold | null } {
  const start = -trip.lambda, span = trip.qEnd - start;
  if (replay || trip.kind !== 'between') {
    const walkMs = trip.kind === 'between' ? gap : replay ? REPLAY_AFTER_WALK_MS : (span / tps) * 1000;
    return lt < walkMs ? { q: start + span * (lt / walkMs), hold: null } : { q: trip.qEnd, hold: { restMs: lt - walkMs, endMs: Infinity, tile: null } };
  }
  const n = trip.legEnds.length, legMs = gap / n, leg = Math.min(n - 1, Math.floor(lt / legMs)), local = lt - leg * legMs;
  const q0 = leg === 0 ? start : trip.legEnds[leg - 1], q1 = leg === n - 1 ? trip.qEnd : trip.legEnds[leg];
  const walkMs = Math.min(legMs, ((q1 - q0) / tps) * 1000);
  if (walkMs > 0 && local < walkMs) return { q: q0 + (q1 - q0) * (local / walkMs), hold: null };
  return { q: q1, hold: { restMs: local - walkMs, endMs: legMs - walkMs, tile: leg < n - 1 ? trip.legTiles[leg] : null } };
}
/** Reduced motion: the party stands where the file has got to, at the last place it reached. */
function reachedStop(trip: Trip, q: number): number {
  const stops = [-trip.lambda, ...(trip.kind === 'between' ? trip.legEnds.slice(0, -1) : []), trip.qEnd];
  return Math.max(...stops.filter(s => s <= q + EPS));
}

type Walker = { id: string; gladiatorId: string | null; name: string; role: PartyRole; seat: number | null; own: boolean; hp: number | null; max: number | null };
type Placed = { x: number; y: number; face: Direction | null; progress: number };
/** Where the walker `k` of the file is when the leader is at `q`: on its own way out of its place, along the route, or into its next place. */
function placeOf(trip: Trip, k: number, q: number): Placed {
  const u = trip.units[k], c = q - k * FILE_GAP, mainLen = length(trip.main);
  const moving = (p: Point & { dx: number; dy: number }, progress: number): Placed => ({ x: p.x, y: p.y, face: facingFor(p.dx, p.dy, 'se'), progress });
  if (c <= -u.l) return { ...u.from, face: null, progress: 0 };
  if (c < 0) return moving(along(u.out, u.l + c), u.l + c);
  if (c <= mainLen) return moving(along(trip.main, c), u.l + c);
  if (c < mainLen + u.e) return moving(along(u.inn, c - mainLen), u.l + c);
  return { ...u.to, face: null, progress: u.l + mainLen + u.e };
}

const feetOf = (w: Point) => worldToScreen(w.x, w.y);
const walker = (k: number, w: Walker, extra: Partial<RaidUnit>): RaidUnit => ({ id: w.id, gladiatorId: w.gladiatorId, name: w.name, role: w.role, seat: w.seat, own: w.own,
  foe: null, boss: false, pose: null, feet: { x: 0, y: 0 }, facing: 'se', action: 'idle', animationMs: k * DESYNC_MS, hp: w.hp, max: w.max, alpha: 1, ...extra });

/** The file on a trip at `lt` ms: its units (none for a phantom), the phase and the view's point. */
function walkTrip(j: RaidJourney, trip: Trip, walkers: Walker[], lt: number, gap: number, input: RaidPictureInput, tps: number) {
  const lead = leaderAt(trip, lt, gap, input.replay, tps);
  const q = input.reduced ? reachedStop(trip, lead.q) : lead.q;
  const hold = input.reduced ? null : lead.hold;
  const arrived = q >= trip.qEnd - EPS;
  // What the party does where it stands: look around (between rooms), rest (the safe point), cheer then look around (the end).
  // A replay's poses keep time at the pace of a person watching, not at the replay's speed.
  const own = (ms: number) => input.replay ? ms / RAID_REPLAY_SPEED : ms;
  const stand = (restMs: number, endMs: number, tile: TilePoint | null) => {
    const pace = own(restMs);
    if (trip.kind === 'safe') return { action: (restMs % (REST_PATTERN.sitMs + REST_PATTERN.sleepMs) < REST_PATTERN.sitMs ? 'sit' : 'sleep') as ActionId, facing: 'se' as Direction, animationMs: pace, step: null };
    if (trip.kind === 'end' && (input.replay || restMs < CHEER_MS)) return { action: 'victory' as ActionId, facing: 'se' as Direction, animationMs: pace, step: null };
    const pose = searchAround(tile ?? trip.arrivalTile, tile ? wanderAt(j, tile) : [], trip.kind === 'end' ? restMs - CHEER_MS : restMs, endMs, tps);
    return { action: pose.action as ActionId, facing: pose.facing, animationMs: pose.animMs ?? restMs, step: tile ? pose : null };
  };
  const doing = hold ? stand(hold.restMs, hold.endMs, hold.tile) : null;
  const units = walkers.map((w, k): RaidUnit => {
    const at = placeOf(trip, k, q), feet = feetOf(at);
    if (doing?.step && k === 0) return walker(k, w, { feet: feetOf(doing.step), facing: doing.facing, action: doing.action, animationMs: doing.animationMs });
    if (at.face && !hold && !input.reduced) return walker(k, w, { feet, facing: at.face, action: 'walk', animationMs: (at.progress / tps) * 1000 + k * DESYNC_MS });
    if (doing) {
      // Everyone who is not the one stepping about stands where the file stopped, looking around with it.
      const looking = trip.kind !== 'between' || doing.action === 'search';
      return walker(k, w, { feet, facing: doing.facing, action: looking ? doing.action : 'idle', animationMs: doing.animationMs + k * DESYNC_MS });
    }
    return walker(k, w, { feet, facing: at.face ?? (arrived ? trip.toFacing : trip.fromFacing), action: 'idle', animationMs: own(lt) + k * DESYNC_MS });
  });
  const phase: RaidPicture['phase'] = trip.kind === 'safe' ? 'safe' : trip.kind === 'end' ? 'end' : q >= length(trip.main) - EPS ? 'room' : 'way';
  return { units, phase };
}

// ---- fights -----------------------------------------------------------------------------------------------------------------------
type Log = RaidLiveFight['log'];
/** A side's participant indices: the party with the owner first, then by seat; foes as logged. */
function sideOrder(log: Log, side: 0 | 1, ownId: string | null): number[] {
  const order = log.participants.flatMap((unit, i) => unit.side === side ? [i] : []);
  if (side === 1) return order;
  const rank = (i: number) => (log.participants[i].gladiatorId !== null && log.participants[i].gladiatorId === ownId ? -1 : log.participants[i].seat ?? 99);
  return order.sort((a, b) => rank(a) - rank(b) || a - b);
}
const spotOf = (spots: Point[], rank: number) => spots[Math.min(rank, spots.length - 1)];

function fightUnits(j: RaidJourney, room: RaidRoom, stage: RaidLiveFight, t: number, input: RaidPictureInput, only: 'both' | 'foes') {
  const log = stage.log, e = t - stage.offsetMs, frame = reducePartyReplay(log, e), after = e - log.durationMs - RAID_OUTRO_MS;
  const ranks = new Map<number, number>();
  for (const side of [0, 1] as const) sideOrder(log, side, input.ownId).forEach((i, rank) => ranks.set(i, rank));
  const units: RaidUnit[] = [];
  log.participants.forEach((p: PartyCombatant, i) => {
    const friendly = p.side === 0;
    if (friendly && only === 'foes') return;
    const hp = frame.hp[i], rank = ranks.get(i)!, anim = partyAnimation(log, frame, p, hp, e);
    const spot = { ...spotOf(friendly ? room.party : room.foes, rank) };
    const facing = friendly ? room.partyFacing : room.foeFacing;
    if (!input.reduced && anim.action === 'attack') spot.x += (facing === 'se' ? 1 : -1) * Math.round(8 * Math.sin(Math.PI * Math.min(1, anim.animationMs / REACTION_MS)));
    const boss = p.role === 'major';
    const cue = boss ? cueAt(stage.cues, e) : null;
    const frameId = hp === 0 ? 'defeat' : j.art.cues[cue?.cue ?? ''] ?? 'idle';
    const alpha = friendly ? 1 : input.reduced ? (after > 0 ? 0 : 1) : after > 0 ? Math.max(0, 1 - after / CREATURE_FADE_MS) : Math.min(1, Math.max(0, e) / RAID_FOE_IN_MS);
    if (alpha <= 0 && after > 0) return;
    units.push({ id: p.id, gladiatorId: p.gladiatorId, name: p.name, role: p.role, seat: p.seat, own: friendly && p.gladiatorId !== null && p.gladiatorId === input.ownId,
      foe: friendly ? null : j.art.foes.get(p.name) ?? null, boss, pose: boss ? j.art.frames[frameId] ?? null : null, feet: spot, facing, action: anim.action,
      animationMs: anim.action === 'idle' ? anim.animationMs + i * DESYNC_MS : anim.animationMs, hp, max: p.maxHealth, alpha });
  });
  const hits: RaidPicture['hits'] = [], impacts: RaidPicture['impacts'] = [];
  if (only === 'both') {
    const groups = groupPartyReplay(log);
    let from = frame.groupIndex;
    while (from > 0 && e - groups[from - 1].elapsedMs < HIT_SHOW_MS) from--;
    for (let g = Math.max(0, from); g <= frame.groupIndex; g++) {
      const since = e - groups[g].elapsedMs;
      if (since >= HIT_SHOW_MS) continue;
      for (const ev of groups[g].events) {
        const id = `${stage.ordinal}:${ev.sequence}`;
        if (ev.kind === 'attack' && ev.hit) hits.push({ id, target: ev.defenderId, damage: ev.damage, critical: ev.critical, heal: false, elapsedMs: since });
        else if (ev.kind === 'potion') hits.push({ id, target: ev.drinkerId, damage: ev.healthAfter - ev.healthBefore, critical: false, heal: true, elapsedMs: since });
      }
    }
    const since = frame.group ? e - frame.group.elapsedMs : Infinity;
    if (!frame.finished && since < IMPACT_MS) {
      for (const ev of frame.group!.events) if (ev.kind === 'attack') {
        impacts.push({ target: ev.defenderId, effect: ev.defend ? 'defend' : ev.evade || !ev.hit ? 'evade' : ev.critical ? 'critical' : 'hit', elapsedMs: since });
      }
    }
  }
  return { units, hits, impacts };
}
const fightEnd = (stage: RaidLiveFight) => stage.offsetMs + stage.log.durationMs + RAID_OUTRO_MS;
const middle = (spots: Point[]) => ({ x: spots.reduce((s, p) => s + p.x, 0) / spots.length, y: spots.reduce((s, p) => s + p.y, 0) / spots.length });

// ---- the picture --------------------------------------------------------------------------------------------------------------------
/** Who walks after a fight, own first: the survivors (all of a wiped party, who go back to the safe point together). */
function walkersAfter(stage: RaidLiveFight, next: RaidLiveFight | undefined, ownId: string | null) {
  const log = stage.log, hp = reducePartyReplay(log, log.durationMs).hp;
  const order = sideOrder(log, 0, ownId);
  const alive = order.filter(i => hp[i] > 0), line = alive.length ? alive : order;
  const nextOrder = next ? sideOrder(next.log, 0, ownId).map(i => next.log.participants[i].id) : null;
  const walkers = line.map((i): Walker => {
    const p = log.participants[i], later = next?.log.participants.find(q => q.id === p.id);
    return { id: p.id, gladiatorId: p.gladiatorId, name: p.name, role: p.role, seat: p.seat, own: p.gladiatorId !== null && p.gladiatorId === ownId, hp: later?.initialHealth ?? hp[i], max: p.maxHealth };
  });
  const dep = line.map(i => order.indexOf(i));
  const arr = walkers.map((w, k) => { const at = nextOrder?.indexOf(w.id) ?? -1; return at >= 0 ? at : k; });
  return { walkers, dep, arr };
}
function walkersBefore(first: RaidLiveFight | undefined, ownId: string | null, ownName: string | null) {
  const members = partyBeforeFirstFight(first?.log, ownId, ownName);
  const order = first ? sideOrder(first.log, 0, ownId).map(i => first.log.participants[i].id) : [];
  const walkers = members.map((m): Walker => {
    const p = first?.log.participants.find(q => q.id === m.id);
    return { id: m.id, gladiatorId: p ? p.gladiatorId : m.own ? ownId : null, name: m.name, role: p?.role ?? 'gladiator', seat: p?.seat ?? 0, own: m.own, hp: m.hp, max: m.maxHp };
  });
  const arr = walkers.map((w, k) => { const at = order.indexOf(w.id); return at >= 0 ? at : k; });
  return { walkers, dep: walkers.map((_, k) => k), arr };
}

/** The picture at `elapsedMs` of the raid clock. A function of the input alone; before 0 it is the picture at 0. */
export function raidPicture(journey: RaidJourney, input: RaidPictureInput): RaidPicture {
  if (input.content !== journey.id) throw new Error(`${input.content} is not ${journey.id}`);
  const j = journey, t = Number.isFinite(input.elapsedMs) ? Math.max(0, input.elapsedMs) : 0, tps = input.tilesPerSecond > 0 ? input.tilesPerSecond : 1;
  const held: (RaidLiveFight | undefined)[] = [];
  for (const stage of input.stages) if (j.rooms[stage.ordinal - 1]) held[stage.ordinal - 1] = stage;
  const startOf = (i: number) => held[i]?.offsetMs ?? j.rooms[i].startMs;
  let now = -1;
  held.forEach((stage, i) => { if (stage && stage.offsetMs <= t) now = i; });
  const trip = (kind: Trip['kind'], from: number, to: number, line: ReturnType<typeof walkersAfter>, start: number, gap: number, foes: RaidUnit[]): RaidPicture => {
    // Someone else's raid before the first fight: nobody is known, but the view still moves with an unseen leader.
    const phantom = !line.walkers.length;
    const walkers = phantom ? [{ id: '', gladiatorId: null, name: '', role: 'gladiator' as PartyRole, seat: null, own: false, hp: null, max: null }] : line.walkers;
    const spec: Spec = { kind, from, to, dep: phantom ? [0] : line.dep, arr: phantom ? [0] : kind === 'between' ? line.arr : walkers.map((_, k) => k) };
    const { units, phase } = walkTrip(j, tripFor(j, spec), walkers, t - start, gap, input, tps);
    const lead = units.find(u => u.own) ?? units[0];
    return { phase, units: phantom ? foes : [...units, ...foes], follow: { ...lead.feet }, hits: [], impacts: [] };
  };
  if (now < 0) {
    const first = held[0];
    const gap = Math.max(1, startOf(0));
    return trip('between', -1, 0, walkersBefore(first, input.ownId, input.ownName), 0, gap, []);
  }
  const stage = held[now]!, room = j.rooms[now], end = fightEnd(stage);
  const won = t < end ? null : stage.won ?? (() => { const r = reducePartyReplay(stage.log, stage.log.durationMs).result; return r ? r.winnerSide === 0 : null; })();
  if (won === null) {
    const { units, hits, impacts } = fightUnits(j, room, stage, t, input, 'both');
    const mine = stage.log.participants.filter(p => p.side === 0).length, theirs = stage.log.participants.length - mine;
    const a = middle(room.party.slice(0, Math.max(1, mine))), b = middle(room.foes.slice(0, Math.max(1, theirs)));
    return { phase: 'fight', units, follow: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, hits, impacts };
  }
  const foes = input.reduced ? [] : t - end < CREATURE_FADE_MS ? fightUnits(j, room, stage, t, input, 'foes').units : [];
  const next = held[now + 1], line = walkersAfter(stage, next, input.ownId);
  if (!won) return trip('safe', now, -1, line, end, 1, foes);
  if (now === j.rooms.length - 1) return trip('end', now, -1, line, end, 1, foes);
  return trip('between', now, now + 1, line, end, Math.max(1, startOf(now + 1) - end), foes);
}
