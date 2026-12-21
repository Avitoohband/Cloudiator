// Patch 2.0.6: some idle gladiators stroll between the campfire, the dummies and the stalls, on the shared clock: the same stops
// give the same walk. They stop only on free ground (never the gate, a door, a bed, the Arena floor or an NPC's post) and
// never walk through a prop; a new slot sends them on from where they are.
import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type TilePoint } from '@/game/assets';
import { blockedCrowdTiles } from '@/game/crowd';
import { SLOT_MS } from '@/game/lighting';
import { NPC_WALK_TILES_PER_SECOND, npcPostTiles, npcWalkAt, planNpcPosition, routePaths, stillNpc, type NpcPosition } from '@/game/npcs';
import { facingFor, findPath, gridFromMap, pathFrom, pathLength, pointAlong } from '@/game/paths';
import { STROLL_PACE, STROLL_TILES_PER_SECOND, strollJoin, strollRoutine, strollStops } from '@/game/stroll';
import { campOccluders } from '../fixtures/camp-occluders';

const manifest = loadAssetManifest();
const camp = manifest.maps.find(map => map.id === 'camp')!;
const grid = gridFromMap(camp);
const key = ({ x, y }: TilePoint) => `${x},${y}`;
const SLOT = 373_248;
const START = SLOT * SLOT_MS;
/** The tiles the camp scene keeps everyone off: the NPC posts and the tiles its art hides. */
const kept: ReadonlySet<string> = new Set([...npcPostTiles(), ...blockedCrowdTiles(camp, campOccluders())]);
const ids = Array.from({ length: 120 }, (_, i) => `00000000-0000-4000-8000-${String(300_000 + i).padStart(12, '0')}`);
const zoneOf = (p: TilePoint) => camp.zones.find(({ bounds: b }) => p.x >= b.x && p.y >= b.y && p.x < b.x + b.w && p.y < b.y + b.h)?.id;
const stationTiles = (...kinds: string[]) => new Set(camp.zones.flatMap(z => z.stations).filter(s => kinds.includes(s.kind)).map(key));
const footprint = (p: { x: number; y: number; w: number; d: number }) =>
  Array.from({ length: p.w * p.d }, (_, i) => `${p.x + (i % p.w)},${p.y + Math.floor(i / p.w)}`);
/** The tiles in front of a building's doorway wall (the halls and the home's entrance open to the south-west). */
const doorsteps = new Set([...camp.props, manifest.homes.entrance.prop].filter(p => /^hall-/.test(p.frame) || p.interact === 'home')
  .flatMap(p => Array.from({ length: p.w }, (_, i) => `${p.x + i},${p.y + p.d}`)));
const onArenaFloor = (p: TilePoint) => Math.hypot(p.x + 0.5 - camp.arena!.centre[0], p.y + 0.5 - camp.arena!.centre[1]) <= camp.arena!.radius + 0.5;
const walkOf = (id: string, slot = SLOT) => strollRoutine(id, strollStops(camp, id, slot, kept), slot * SLOT_MS, camp);
const at = (routine: ReturnType<typeof walkOf>, ms: number) => planNpcPosition(routine, camp, ms, STROLL_TILES_PER_SECOND);
const still = (p: NpcPosition) => ({ x: p.x, y: p.y });

describe('where a stroller stops', () => {
  it('stops once by the campfire, once by the dummies and once by the stalls, each reachable from the others', () => {
    const near = { rest: ['sit', 'eat'], training: ['practice'], merchants: ['browse'] } as const;
    const first = new Set<string>();
    for (const id of ids) {
      const stops = strollStops(camp, id, SLOT, kept);
      expect(stops.map(zoneOf).sort(), id).toEqual(['merchants', 'rest', 'training']);
      expect(new Set(stops.map(key)).size, id).toBe(3);
      first.add(zoneOf(stops[0])!);
      for (const a of stops) for (const b of stops) expect(findPath(grid, a, b), `${id} ${key(a)} to ${key(b)}`).not.toBeNull();
      for (const stop of stops) {
        const spots = [...stationTiles(...near[zoneOf(stop) as keyof typeof near])].map(k => k.split(',').map(Number));
        expect(Math.min(...spots.map(([x, y]) => Math.hypot(x - stop.x, y - stop.y))), `${id} ${key(stop)}`).toBeLessThanOrEqual(3);
      }
    }
    // The order is seeded: they do not all set off from one place, and none from the stalls, where everyone idle stood before.
    expect([...first].sort()).toEqual(['rest', 'training']);
  });

  it('never stops on the gate, a door, a bed, the Arena floor, an NPC\'s post, a station or a taken tile', () => {
    const beds = new Set(camp.props.filter(p => /^bedroll/.test(p.frame)).flatMap(footprint));
    const props = new Set(camp.props.filter(p => !p.walkable).flatMap(footprint));
    const posts = npcPostTiles();
    const stations = stationTiles(...camp.zones.flatMap(z => z.stations).map(s => s.kind));
    const gates = stationTiles('gate', 'depart');
    expect([doorsteps.has('18,7'), doorsteps.has('23,7'), beds.size > 12, gates.has('41,22')]).toEqual([true, true, true, true]);
    for (const id of ids) for (const slot of [SLOT, SLOT + 1, SLOT + 2]) {
      for (const stop of strollStops(camp, id, slot, kept)) {
        const k = key(stop);
        expect(camp.walkable[stop.y][stop.x], k).toBe('1');
        const where = { gate: gates.has(k), door: doorsteps.has(k), bed: beds.has(k), post: posts.has(k), prop: props.has(k), station: stations.has(k), arena: onArenaFloor(stop), kept: kept.has(k) };
        expect(where, `${id} ${slot} ${k}`).toEqual({ gate: false, door: false, bed: false, post: false, prop: false, station: false, arena: false, kept: false });
      }
    }
  });

  it('gives an id the same stops in a slot, others in the next, and keeps them when someone stands elsewhere', () => {
    for (const id of ids) expect(strollStops(camp, id, SLOT, kept)).toEqual(strollStops(camp, id, SLOT, kept));
    expect(ids.filter(id => JSON.stringify(strollStops(camp, id, SLOT, kept)) !== JSON.stringify(strollStops(camp, id, SLOT + 1, kept))).length).toBeGreaterThan(ids.length / 2);
    const [id] = ids;
    const stops = strollStops(camp, id, SLOT, kept);
    // One of its own stops taken: it stops elsewhere there, and keeps the other two.
    const moved = strollStops(camp, id, SLOT, new Set([...kept, key(stops[1])]));
    expect(moved[1]).not.toEqual(stops[1]);
    expect([moved[0], moved[2]]).toEqual([stops[0], stops[2]]);
  });

  it('gives way to someone right behind or in front of a stop, not to someone beside it', () => {
    for (const id of ids.slice(0, 40)) {
      const stops = strollStops(camp, id, SLOT, kept);
      for (const [i, { x, y }] of stops.entries()) {
        const others = (...tiles: string[]) => strollStops(camp, id, SLOT, kept, new Set([...npcPostTiles(), ...tiles]));
        const alone = others();
        if (key(alone[i]) !== key({ x, y })) continue;
        expect(others(`${x + 1},${y}`, `${x - 1},${y}`, `${x},${y + 1}`, `${x},${y - 1}`)[i], `${id}: neighbours beside ${x},${y}`).toEqual({ x, y });
        for (const tile of [`${x + 1},${y + 1}`, `${x - 1},${y - 1}`]) expect(others(tile)[i], `${id}: someone at ${tile}`).not.toEqual({ x, y });
      }
    }
  });

  it('goes to the nearest free tiles once the ones close by are taken', () => {
    const seats = [...stationTiles('sit', 'eat')].map(k => k.split(',').map(Number));
    const away = (p: TilePoint) => Math.min(...seats.map(([x, y]) => Math.hypot(x - p.x, y - p.y)));
    const close = new Set(kept);
    for (let y = 0; y < camp.height; y += 1) for (let x = 0; x < camp.width; x += 1) if (away({ x, y }) <= 3) close.add(`${x},${y}`);
    for (const id of ids.slice(0, 40)) {
      const stop = strollStops(camp, id, SLOT, close, npcPostTiles()).find(p => zoneOf(p) === 'rest')!;
      expect(away(stop), `${id} ${key(stop)}`).toBeGreaterThan(3);
      expect(away(stop), `${id} ${key(stop)}`).toBeLessThan(4);
    }
  });

  it('makes do with the stops it can get: two when a place is full, one, then none', () => {
    const full = (...zones: string[]) => {
      const taken = new Set(kept);
      for (const { bounds: b } of camp.zones.filter(z => zones.includes(z.id))) for (let y = b.y; y < b.y + b.h; y += 1) for (let x = b.x; x < b.x + b.w; x += 1) taken.add(`${x},${y}`);
      return taken;
    };
    for (const id of ids.slice(0, 20)) {
      expect(strollStops(camp, id, SLOT, full('rest')).map(zoneOf).sort()).toEqual(['merchants', 'training']);
      expect(strollStops(camp, id, SLOT, full('rest', 'merchants')).map(zoneOf)).toEqual(['training']);
      expect(strollStops(camp, id, SLOT, full('rest', 'merchants', 'training'))).toEqual([]);
    }
  });
});

describe('a stroller\'s walk', () => {
  it('starts the slot at its first stop, faces the next one, and pauses 20 to 40 s at each', () => {
    const pauses = new Set<number>();
    for (const id of ids) {
      const stops = strollStops(camp, id, SLOT, kept);
      const routine = strollRoutine(id, stops, START, camp);
      expect(at(routine, START), id).toEqual({ x: stops[0].x + 0.5, y: stops[0].y + 0.5, action: 'idle', facing: facingFor(stops[1].x - stops[0].x, stops[1].y - stops[0].y) });
      expect(routine.steps.map(s => [s.x, s.y]), id).toEqual(stops.map(s => [s.x, s.y]));
      routine.steps.forEach((step, i) => {
        const next = stops[(i + 1) % 3];
        expect(step.action).toBe('idle');
        expect(step.facing, `${id} ${i}`).toBe(facingFor(next.x - step.x, next.y - step.y));
        expect(step.durationMs).toBeGreaterThanOrEqual(20_000);
        expect(step.durationMs).toBeLessThanOrEqual(40_000);
        pauses.add(step.durationMs);
      });
    }
    expect(pauses.size).toBeGreaterThan(50);
  });

  it('is halfway to its second stop halfway through the first walk, at 0.6 of the walk speed', () => {
    expect(STROLL_PACE).toBe(0.6);
    expect(STROLL_TILES_PER_SECOND).toBe(NPC_WALK_TILES_PER_SECOND * STROLL_PACE);
    for (const id of ids.slice(0, 40)) {
      const routine = walkOf(id);
      const [path] = routePaths(routine, camp);
      const walkMs = (pathLength(path) / STROLL_TILES_PER_SECOND) * 1000;
      const p = at(routine, START + routine.steps[0].durationMs + walkMs / 2);
      const half = pointAlong(path, pathLength(path) / 2);
      expect(p.action, id).toBe('walk');
      expect(p.x).toBeCloseTo(half.x, 5);
      expect(p.y).toBeCloseTo(half.y, 5);
      // The period is its pauses and its walks, nothing more (each walk rounded up to a whole ms).
      const pauses = routine.steps.reduce((sum, s) => sum + s.durationMs, 0);
      const walks = routePaths(routine, camp).reduce((sum, leg) => sum + (pathLength(leg) / STROLL_TILES_PER_SECOND) * 1000, 0);
      expect(routine.periodMs - pauses - walks, id).toBeGreaterThanOrEqual(0);
      expect(routine.periodMs - pauses - walks, id).toBeLessThan(3);
      expect(at(routine, START + routine.periodMs)).toEqual(at(routine, START));
    }
  });

  it('never crosses a prop, a bed, a seat, a station, the Arena or an NPC\'s post', () => {
    const solid = new Set([...camp.props.filter(p => !p.walkable || /^(bedroll|bench|log-seat)/.test(p.frame)), manifest.homes.entrance.prop].flatMap(footprint));
    const stations = stationTiles(...camp.zones.flatMap(z => z.stations).map(s => s.kind));
    const posts = npcPostTiles();
    for (const id of ids) for (const path of routePaths(walkOf(id), camp)) path.forEach((p, i) => {
      const where = { walkable: camp.walkable[p.y][p.x], solid: solid.has(key(p)), station: stations.has(key(p)), post: posts.has(key(p)), arena: onArenaFloor(p) };
      expect(where, `${id} ${key(p)}`).toEqual({ walkable: '1', solid: false, station: false, post: false, arena: false });
      const from = path[i - 1];
      // A diagonal step never clips a corner: both tiles beside it are open.
      if (from && from.x !== p.x && from.y !== p.y) expect([camp.walkable[from.y][p.x], camp.walkable[p.y][from.x]], `${id} ${key(from)} to ${key(p)}`).toEqual(['1', '1']);
    });
  });

  it('never jumps: a slot sampled every 250 ms moves at most a quarter second\'s walk, the same each time it is planned', () => {
    for (const id of ids.slice(0, 8)) {
      const mine = walkOf(id), theirs = walkOf(id);
      let previous = at(mine, START);
      for (let t = 250; t <= SLOT_MS; t += 250) {
        const p = at(mine, START + t);
        expect(Math.hypot(p.x - previous.x, p.y - previous.y), `${id} at ${t}`).toBeLessThanOrEqual(STROLL_TILES_PER_SECOND * 0.25 + 1e-6);
        if (t % 60_000 === 0) expect(at(theirs, START + t)).toEqual(p);
        previous = p;
      }
    }
  });

  it('stands still at its first stop with reduced motion', () => {
    for (const id of ids.slice(0, 20)) {
      const [first] = strollStops(camp, id, SLOT, kept);
      const p = stillNpc(walkOf(id));
      expect(still(p), id).toEqual({ x: first.x + 0.5, y: first.y + 0.5 });
      expect(p.action).toBe('idle');
    }
  });

  it('simply stands at its only stop', () => {
    const [stop] = strollStops(camp, ids[0], SLOT, kept);
    const routine = strollRoutine(ids[0], [stop], START, camp);
    for (let t = 0; t < 200_000; t += 7_000) expect(at(routine, START + t)).toEqual({ x: stop.x + 0.5, y: stop.y + 0.5, action: 'idle', facing: 'se' });
  });

  it('tells which leg it walks, for the pet that trails it, and none while it stands', () => {
    const routine = walkOf(ids[0]);
    const [path] = routePaths(routine, camp);
    const setsOff = START + routine.steps[0].durationMs;
    expect(npcWalkAt(routine, camp, START + 1_000, STROLL_TILES_PER_SECOND)).toBeNull();
    const walk = npcWalkAt(routine, camp, setsOff + 5_000, STROLL_TILES_PER_SECOND)!;
    expect(walk.path).toEqual(path);
    expect(walk.startedAt).toBe(setsOff);
    const p = pointAlong(walk.path, 5 * STROLL_TILES_PER_SECOND);
    expect(still(at(routine, setsOff + 5_000))).toEqual({ x: p.x, y: p.y });
  });
});

describe('joining a walk that is under way (a new slot, a bout\'s end, an arrival)', () => {
  it('walks to a stop it reaches before the walk leaves it, wherever and whenever it sets off', () => {
    const froms: TilePoint[] = [{ x: 41, y: 22 }, { x: 5, y: 28 }, { x: 28, y: 12 }, { x: 24, y: 33 }, { x: 23, y: 24 }];
    for (const id of ids.slice(0, 12)) {
      const routine = walkOf(id);
      for (const from of froms) for (let t = 0; t < 2 * routine.periodMs; t += 9_700) {
        const now = START + t;
        const join = strollJoin(routine, camp, from, now, NPC_WALK_TILES_PER_SECOND);
        const arrives = now + (pathLength(findPath(grid, from, join)!) / NPC_WALK_TILES_PER_SECOND) * 1000;
        const step = routine.steps.find(s => s.x === join.x && s.y === join.y)!;
        expect(step.facing).toBe(join.facing);
        // It is there before the walk leaves the stop, up to a step late (the way to the middle of its tile), and waits from `atMs` on.
        expect(arrives + 700, `${id} from ${key(from)} at ${t}`).toBeLessThanOrEqual(join.atMs + step.durationMs);
        for (const ms of [Math.max(arrives, join.atMs), join.atMs + step.durationMs - 1]) {
          expect(at(routine, ms), `${id} from ${key(from)} at ${t}`).toEqual({ x: join.x + 0.5, y: join.y + 0.5, action: 'idle', facing: join.facing });
        }
      }
    }
  });

  it('starts a path where a walker is, mid-step, without turning back or jumping', () => {
    const path = [{ x: 4, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 5 }];
    // On the middle of its tile: the path as it is.
    expect(pathFrom({ x: 4.5, y: 4.5 }, path)).toEqual(path);
    // On the way to the path's second tile: straight on.
    expect(pathFrom({ x: 4.75, y: 4.5 }, path)).toEqual([{ x: 4.25, y: 4 }, { x: 5, y: 4 }, { x: 6, y: 5 }]);
    // Coming from another side: to the middle of its tile first (no corner is cut).
    expect(pathFrom({ x: 4.5, y: 4.75 }, path)).toEqual([{ x: 4, y: 4.25 }, ...path]);
    expect(pathFrom({ x: 4.25, y: 4.5 }, [{ x: 4, y: 4 }])).toEqual([{ x: 3.75, y: 4 }, { x: 4, y: 4 }]);
    const start = pointAlong(pathFrom({ x: 4.75, y: 4.5 }, path), 0);
    expect([start.x, start.y]).toEqual([4.75, 4.5]);
  });
});
