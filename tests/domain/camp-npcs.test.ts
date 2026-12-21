// Patch 1.5.1 (camp-expansion proposal, Patch 1, Avi's answers 2026-10-30): five guards and four new camp NPCs on the
// 46 x 46 map. Every new round walks on free tiles only, keeps clear of the gladiators' spots, the Arena floor and the
// whole-trip replay's gate road, and loops; the two wall patrols are the night watch in the evening, with a torch.
// The Meadow camp (2.0.4, Task 6) keeps every round's id, look, name, period, actions and facings, and moves only the posts
// its layout needs (MEADOW_POSTS); Task 1's capacity cases (tests/assets/camp-capacity.test.ts) keep the players' spots.
import { describe, expect, it } from 'vitest';
import type { PublicActor } from '@contracts/reads';
import type { TilePoint } from '@/game/assets';
import { loadAssetManifest } from '@/game/assets';
import { layoutCamp } from '@/game/actors';
import { SLOT_MS, lightingAt } from '@/game/lighting';
import { worldToScreen } from '@/game/iso';
import {
  NPC_ROUTINES, npcCarriesTorch, npcLookAt, npcPostTiles, planNpcPosition, routePaths, routineSlack, type NpcRoutine,
} from '@/game/npcs';
import { spectatorSpots } from '@/game/tournament-camp';
import { vignettePose } from '@/game/trip-vignette';

const manifest = loadAssetManifest();
const camp = manifest.maps.find(m => m.id === 'camp')!;
const key = (p: TilePoint) => `${p.x},${p.y}`;
const routine = (id: string) => NPC_ROUTINES.find(r => r.npcId === id)!;

const TODAY = ['smith', 'armorer', 'cook', 'healer', 'trainer', 'guard'];
const NEW: Record<string, { look: string; posts: [number, number][]; periodMs: number }> = {
  'guard-south': { look: 'guard', posts: [[41, 25], [38, 26]], periodMs: 70_000 },
  lookout: { look: 'guard', posts: [[40, 17], [41, 14]], periodMs: 80_000 },
  'patrol-north': { look: 'guard', posts: [[40, 11], [40, 5], [5, 5], [5, 11]], periodMs: 130_000 },
  'patrol-south': { look: 'guard', posts: [[39, 27], [40, 40], [6, 41], [5, 27]], periodMs: 160_000 },
  // Review fixes 4 and 6: Petra's well post (28, 31) stood on Sister Iona's nameplate row, her training post (13, 18) on the
  // trainer's way and her gate post (37, 25) under the Gate Guard's plate at (39, 24); the porter's stall post (21, 6) stacked
  // his nameplate on the armorer's.
  'water-carrier': { look: 'water-carrier', posts: [[27, 30], [14, 22], [36, 26]], periodMs: 120_000 },
  herald: { look: 'herald', posts: [[29, 27], [37, 21], [23, 32]], periodMs: 100_000 },
  porter: { look: 'porter', posts: [[35, 25], [20, 5], [27, 40]], periodMs: 140_000 },
  forester: { look: 'forester', posts: [[9, 8], [36, 9], [33, 34], [9, 33]], periodMs: 190_000 },
};
/** Each new round's steps before the Meadow camp (src/game/npcs.ts at 08cf2933): its name and [action, facing, duration] per post. */
const NEW_STEPS: Record<string, { name: string; steps: [string, string, number][] }> = {
  'guard-south': { name: 'Gate Guard', steps: [['idle', 'sw', 40_000], ['tend', 'se', 10_000]] },
  lookout: { name: 'Tower Lookout', steps: [['idle', 'se', 50_000], ['idle', 'se', 10_000]] },
  'patrol-north': { name: 'North Wall Patrol', steps: [['idle', 'se', 4_000], ['idle', 'se', 6_000], ['idle', 'sw', 6_000], ['idle', 'sw', 4_000]] },
  'patrol-south': { name: 'South Wall Patrol', steps: [['idle', 'se', 4_000], ['idle', 'se', 6_000], ['idle', 'sw', 6_000], ['idle', 'sw', 4_000]] },
  'water-carrier': { name: 'Petra the Water Carrier', steps: [['tend', 'sw', 12_000], ['tend', 'sw', 8_000], ['tend', 'se', 8_000]] },
  herald: { name: 'Felix the Herald', steps: [['tend', 'se', 30_000], ['talk', 'sw', 10_000], ['idle', 'se', 8_000]] },
  porter: { name: 'Quintus the Porter', steps: [['tend', 'sw', 10_000], ['tend', 'se', 10_000], ['tend', 'sw', 10_000]] },
  forester: { name: 'Silva the Forester', steps: [['tend', 'se', 12_000], ['tend', 'sw', 12_000], ['tend', 'se', 12_000], ['tend', 'se', 12_000]] },
};
/**
 * The posts the Meadow camp (2.0.4) moves, by round and step index (in time order). The forester's west post (9, 33) and the
 * South Wall Patrol's (6, 41) stood where the Meadow cots and pavilions now stand; the forester's moves to the mockup's (7, 33),
 * and the patrol's to (4, 34), north of the cots, where its round turns (the plan's (5, 34) stacks its nameplate on the
 * forester's). The healer's walk to the cook now passes the herald's (23, 32), which moved one tile to (23, 31). Every other
 * one stood where the Meadow's art hides it (tests/assets/camp-capacity.test.ts, "nobody stands where art hides them") and
 * moved at most two tiles: the Arena's back stands hide the trainer's (13, 16) and (13, 21), the healer's meeting with him
 * (12, 22) moving with it; a border flag the
 * guard's (36, 14); the south gate tower the guard's (39, 24), the Gate Guard's (38, 26) and the South Wall Patrol's
 * (39, 27); the fountain the forester's (9, 8). The back stands also hide the water carrier's (14, 22) and the armorer's
 * hall the porter's (20, 5), and no tile within two of those keeps the rules below, so they moved four, to (13, 26) and
 * (21, 9) (src/game/npcs.ts says why).
 */
const MEADOW_POSTS: Record<string, Record<number, [number, number]>> = {
  healer: { 2: [11, 23] },
  trainer: { 2: [12, 16], 3: [12, 22] },
  guard: { 1: [35, 14], 2: [40, 24] },
  'guard-south': { 1: [37, 28] },
  'patrol-south': { 0: [38, 29], 2: [4, 34] },
  herald: { 2: [23, 31] },
  'water-carrier': { 1: [13, 26] },
  porter: { 1: [21, 9] },
  forester: { 0: [9, 7], 3: [7, 33] },
};
const meadowPosts = (id: string, posts: [number, number][]) => posts.map((p, i) => MEADOW_POSTS[id]?.[i] ?? p);
const newRoutines = () => Object.keys(NEW).map(routine);
/** Today's six rounds, as they were before patch 1.5.1 (src/game/npcs.ts at 424334e): only MEADOW_POSTS may move their posts. */
const TODAY_ROUNDS = [
  { npcId: 'smith', periodMs: 60_000, meetsWith: 'armorer', steps: [
    { x: 18, y: 7, at: 0, durationMs: 30_000, action: 'tend', facing: 'sw' }, { x: 20, y: 8, at: 36_000, durationMs: 12_000, action: 'talk', facing: 'se' }] },
  { npcId: 'armorer', periodMs: 60_000, meetsWith: 'smith', steps: [
    { x: 24, y: 7, at: 0, durationMs: 28_000, action: 'tend', facing: 'sw' }, { x: 21, y: 7, at: 36_000, durationMs: 12_000, action: 'talk', facing: 'sw' }] },
  { npcId: 'cook', periodMs: 90_000, meetsWith: 'healer', steps: [
    { x: 24, y: 33, at: 0, durationMs: 30_000, action: 'tend', facing: 'se' }, { x: 26, y: 33, at: 40_000, durationMs: 13_000, action: 'talk', facing: 'se' },
    { x: 23, y: 38, at: 62_000, durationMs: 18_000, action: 'tend', facing: 'se' }] },
  { npcId: 'healer', periodMs: 90_000, meetsWith: 'cook', steps: [
    { x: 27, y: 32, at: 40_000, durationMs: 13_000, action: 'talk', facing: 'sw' }, { x: 16, y: 27, at: 68_000, durationMs: 2_000, action: 'idle', facing: 'se' },
    { x: 12, y: 22, at: 78_000, durationMs: 10_000, action: 'talk', facing: 'se' }] },
  { npcId: 'trainer', periodMs: 90_000, meetsWith: 'healer', steps: [
    { x: 7, y: 18, at: 8_000, durationMs: 8_000, action: 'talk', facing: 'se' }, { x: 10, y: 21, at: 22_000, durationMs: 6_000, action: 'idle', facing: 'sw' },
    { x: 13, y: 16, at: 40_000, durationMs: 12_000, action: 'talk', facing: 'sw' }, { x: 13, y: 21, at: 78_000, durationMs: 10_000, action: 'talk', facing: 'sw' }] },
  { npcId: 'guard', periodMs: 90_000, steps: [
    { x: 40, y: 20, at: 0, durationMs: 30_000, action: 'idle', facing: 'sw' }, { x: 36, y: 14, at: 40_000, durationMs: 10_000, action: 'idle', facing: 'se' },
    { x: 39, y: 24, at: 64_000, durationMs: 12_000, action: 'idle', facing: 'se' }] },
];
const todayPosts = () => npcPostTiles(NPC_ROUTINES.filter(r => TODAY.includes(r.npcId)));

/** Where the gladiators' activities happen: every station that is not an NPC's, the spectator spots, the beds and seats. */
function activitySpots(): Map<string, string> {
  const spots = new Map<string, string>();
  for (const z of camp.zones) for (const s of z.stations) if (!s.npc) spots.set(key(s), `${z.id} ${s.kind} station`);
  for (const s of spectatorSpots(camp, npcPostTiles())) spots.set(key(s), 'spectator spot');
  for (const p of camp.props) {
    if (!/^(bedroll|bench|log-seat)/.test(p.frame)) continue;
    for (let y = p.y; y < p.y + p.d; y += 1) for (let x = p.x; x < p.x + p.w; x += 1) spots.set(`${x},${y}`, p.frame);
  }
  return spots;
}
/** The road the whole-trip replay walks through the gate ("Leaving camp" and "Back in camp"), sampled from the replay itself. */
function replayGateRoad(): Set<string> {
  const tiles = new Set<string>();
  for (const kind of ['leaving', 'back'] as const) {
    for (let t = 0; t <= 60_000; t += 50) {
      const p = vignettePose(camp, { kind, elapsedMs: t, durationMs: 60_000 }, 'any', manifest.actors.gladiator.walk.tilesPerSecond);
      tiles.add(`${Math.floor(p.x)},${Math.floor(p.y)}`);
    }
  }
  return tiles;
}
const insideArenaWall = (x: number, y: number) =>
  Math.hypot(x + 0.5 - camp.arena!.centre[0], y + 0.5 - camp.arena!.centre[1]) <= camp.arena!.radius + 0.5;

type Box = { x0: number; x1: number; y0: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** Screen feet of an actor standing on tile (x, y): the tile centre (src/game/iso.ts). */
const feetOf = (x: number, y: number) => worldToScreen(x + 0.5, y + 0.5);
/**
 * An NPC's nameplate at zoom 2 and over (world px): `NAMEPLATE.perChar` px a character plus `pad`, 14 px tall, its bottom 46 px
 * over the feet. tests/browser/camp.spec.ts checks every NPC's drawn plate fits inside this box.
 */
const NAMEPLATE = { perChar: 6, pad: 4, height: 14, lift: 46 };
const plateOf = (name: string, x: number, y: number): Box => {
  const f = feetOf(x, y);
  const half = (NAMEPLATE.perChar * name.length + NAMEPLATE.pad) / 2;
  return { x0: f.x - half, x1: f.x + half, y0: f.y - NAMEPLATE.lift - NAMEPLATE.height, y1: f.y - NAMEPLATE.lift };
};
/** An actor's body (the camp's click box: 13 px either side of the feet, 46 px up). */
const bodyOf = (x: number, y: number): Box => { const f = feetOf(x, y); return { x0: f.x - 13, x1: f.x + 13, y0: f.y - 46, y1: f.y }; };
/** A gladiator who has just arrived, on a gate or departure spot: its body, and its name with the NEW tag over it. */
const arrivalOf = (x: number, y: number): Box[] => { const f = feetOf(x, y); return [bodyOf(x, y), { x0: f.x - 30, x1: f.x + 30, y0: f.y - 72, y1: f.y - 46 }]; };
const nameOf = (r: NpcRoutine) => r.name ?? manifest.actors.npcs.find(n => n.id === (r.look ?? r.npcId))!.name;

describe('patch 1.5.1 camp NPCs: who is there', () => {
  it('adds a second gate guard, a tower lookout, two wall patrols and four camp NPCs: 14 NPCs, 5 of them guards', () => {
    expect(NPC_ROUTINES.map(r => r.npcId)).toEqual([...TODAY, ...Object.keys(NEW)]);
    expect(NPC_ROUTINES.filter(r => (r.look ?? r.npcId) === 'guard')).toHaveLength(5);
    for (const [id, want] of Object.entries(NEW)) {
      const r = routine(id);
      expect(r.look, id).toBe(want.look);
      expect(r.name, id).toBeTruthy();
      expect(r.periodMs, id).toBe(want.periodMs);
      expect([...r.steps].sort((a, b) => a.at - b.at).map(s => [s.x, s.y]), id).toEqual(meadowPosts(id, want.posts));
    }
    expect(new Set(NPC_ROUTINES.map(r => r.name ?? r.npcId)).size).toBe(14);
    // Review fix 1: the south gate guard stands clear of the departure spots and tends at 46 s (the mockup); the Meadow camp
    // (2.0.4) moved the post from (38, 26), which the south gate tower hides, to (37, 28), a second's walk further: 47 s.
    expect(routine('guard-south').steps[1]).toEqual({ x: 37, y: 28, at: 47_000, durationMs: 10_000, action: 'tend', facing: 'se' });
  });

  it('keeps every round\'s id, look, name, period, actions, facings and durations; only the posts MEADOW_POSTS names move', () => {
    expect(NPC_ROUTINES.map(r => r.npcId)).toEqual([...TODAY_ROUNDS.map(r => r.npcId), ...Object.keys(NEW_STEPS)]);
    const posts = (r: { steps: { x: number; y: number; at: number }[] }) => [...r.steps].sort((a, b) => a.at - b.at).map(s => [s.x, s.y] as [number, number]);
    const kept = (r: { steps: { at: number; action: string; facing: string; durationMs: number }[] }) =>
      [...r.steps].sort((a, b) => a.at - b.at).map(s => [s.action, s.facing, s.durationMs]);
    for (const before of TODAY_ROUNDS) {
      const r = routine(before.npcId);
      expect([r.look, r.name, r.periodMs, r.meetsWith, r.keepClear, r.evening], r.npcId).toEqual([undefined, undefined, before.periodMs, before.meetsWith, undefined, undefined]);
      expect(kept(r), r.npcId).toEqual(kept(before));
      expect(posts(r), r.npcId).toEqual(meadowPosts(r.npcId, posts(before)));
    }
    for (const [id, before] of Object.entries(NEW_STEPS)) {
      const r = routine(id);
      expect([r.look, r.name, r.periodMs, r.keepClear], id).toEqual([NEW[id].look, before.name, NEW[id].periodMs, true]);
      expect(kept(r), id).toEqual(before.steps);
      expect(posts(r), id).toEqual(meadowPosts(id, NEW[id].posts));
    }
    // Only the posts named in MEADOW_POSTS moved.
    const moved = NPC_ROUTINES.flatMap(r => {
      const before = TODAY_ROUNDS.find(t => t.npcId === r.npcId);
      const was = before ? posts(before) : NEW[r.npcId].posts;
      return posts(r).flatMap((p, i) => (p[0] === was[i][0] && p[1] === was[i][1] ? [] : [`${r.npcId} ${i}`]));
    });
    expect(moved.sort()).toEqual(Object.entries(MEADOW_POSTS).flatMap(([id, steps]) => Object.keys(steps).map(i => `${id} ${i}`)).sort());
  });

  it('wears an art that exists, and the patrols swap to the night watch', () => {
    const looks = new Set(manifest.actors.npcs.map(n => n.id));
    for (const r of NPC_ROUTINES) {
      expect(looks.has(r.look ?? r.npcId), r.npcId).toBe(true);
      if (r.evening) expect(looks.has(r.evening.look), r.npcId).toBe(true);
    }
    expect(NPC_ROUTINES.filter(r => r.evening).map(r => [r.npcId, r.evening!.look, r.evening!.torch])).toEqual([
      ['patrol-north', 'night-watch', true], ['patrol-south', 'night-watch', true],
    ]);
  });
});

describe('patch 1.5.1 camp NPCs: posts and rounds', () => {
  it('stands every new NPC on a free walkable tile: no station, spot, bed, seat, gate road, Arena floor or other post', () => {
    const spots = activitySpots();
    const road = replayGateRoad();
    const others = todayPosts();
    const seen = new Set<string>();
    for (const r of newRoutines()) {
      for (const s of r.steps) {
        const at = `${r.npcId} at ${key(s)}`;
        expect(camp.walkable[s.y][s.x], at).toBe('1');
        expect(spots.get(key(s)) ?? null, at).toBeNull();
        expect(road.has(key(s)), at).toBe(false);
        expect(insideArenaWall(s.x, s.y), at).toBe(false);
        expect(others.has(key(s)), at).toBe(false);
        expect(seen.has(key(s)), at).toBe(false);
        seen.add(key(s));
      }
    }
  });

  it('walks every new round on walkable tiles, clear of the gladiators\' spots, the Arena floor, the gate road and the other posts', () => {
    const spots = activitySpots();
    const road = replayGateRoad();
    expect([...road].sort()).toEqual(['37,22', '38,22', '39,22', '40,22', '41,22']);
    for (const r of newRoutines()) {
      const own = new Set(r.steps.map(key));
      const others = npcPostTiles(NPC_ROUTINES.filter(o => o !== r));
      for (const [i, path] of routePaths(r, camp).entries()) {
        for (const p of path) {
          const at = `${r.npcId} leg ${i} at ${key(p)}`;
          expect(camp.walkable[p.y][p.x], at).toBe('1');
          expect(spots.get(key(p)) ?? null, at).toBeNull();
          expect(road.has(key(p)), at).toBe(false);
          expect(insideArenaWall(p.x, p.y), at).toBe(false);
          if (!own.has(key(p))) expect(others.has(key(p)), at).toBe(false);
        }
      }
    }
  });

  it('loops: each leg starts where the last one ended, the last returns to the first post, and the round repeats', () => {
    for (const r of newRoutines()) {
      const posts = [...r.steps].sort((a, b) => a.at - b.at);
      const paths = routePaths(r, camp);
      expect(paths, r.npcId).toHaveLength(posts.length);
      paths.forEach((path, i) => {
        expect(key(path[0]), `${r.npcId} leg ${i}`).toBe(key(posts[i]));
        expect(key(path[path.length - 1]), `${r.npcId} leg ${i}`).toBe(key(posts[(i + 1) % posts.length]));
      });
      for (const slack of routineSlack(r, camp)) expect(slack, r.npcId).toBeGreaterThanOrEqual(1_000);
      for (let t = 0; t < r.periodMs; t += 1_337) expect(planNpcPosition(r, camp, t + r.periodMs), `${r.npcId} at ${t}`).toEqual(planNpcPosition(r, camp, t));
    }
  });

  it('keeps every new post off today\'s routes: no NPC of today walks through a new NPC standing at its post', () => {
    const posts = new Map(newRoutines().flatMap(r => r.steps.map(s => [key(s), r.npcId] as const)));
    for (const r of NPC_ROUTINES.filter(o => TODAY.includes(o.npcId))) {
      for (const [i, path] of routePaths(r, camp).entries()) {
        for (const p of path) expect(posts.get(key(p)) ?? null, `${r.npcId} leg ${i} at ${key(p)}`).toBeNull();
      }
    }
  });

  // Review fix 4: two plates side by side, less than a plate's height apart, read as one block of text (the porter's at (21, 6)
  // stood 2 px over the armorer's at (21, 7)). A new post's plate keeps a whole plate row clear of every other NPC's posts.
  it('never stacks two nameplates: each new post\'s plate keeps a plate row clear of every other NPC\'s', () => {
    const row = (b: Box): Box => ({ ...b, y0: b.y0 - NAMEPLATE.height, y1: b.y1 + NAMEPLATE.height });
    for (const r of newRoutines()) {
      for (const s of r.steps) {
        for (const o of NPC_ROUTINES.filter(other => other !== r)) {
          for (const t of o.steps) {
            expect(overlaps(row(plateOf(nameOf(r), s.x, s.y)), plateOf(nameOf(o), t.x, t.y)), `${r.npcId} at ${key(s)} vs ${o.npcId} at ${key(t)}`).toBe(false);
          }
        }
      }
    }
  });

  it('keeps the arrival Find clear: no new NPC or nameplate covers a gladiator on the gate or a departure spot', () => {
    const arrivals = camp.zones.flatMap(z => z.stations).filter(s => s.kind === 'gate' || s.kind === 'depart');
    expect(arrivals.map(key).sort()).toEqual(['39,22', '39,23', '41,22']);
    for (const r of newRoutines()) {
      for (const s of r.steps) {
        for (const a of arrivals) {
          const [body, name] = arrivalOf(a.x, a.y);
          const plate = plateOf(nameOf(r), s.x, s.y);
          const at = `${r.npcId} at ${key(s)} vs the arrival at ${key(a)}`;
          expect(overlaps(plate, body) || overlaps(plate, name), `${at}: its nameplate`).toBe(false);
          expect(overlaps(bodyOf(s.x, s.y), body), `${at}: its body`).toBe(false);
        }
      }
    }
  });

  it('still places a crowded gate and merchants\' zone on free tiles, off every NPC post', () => {
    const actor = (i: number, location: 'orientation' | 'camp'): PublicActor => ({
      gladiatorId: `00000000-0000-4000-8000-${String(700 + i).padStart(12, '0')}`, name: `G${i}`, classId: 'duelist' as const,
      equipmentSilhouettes: ['weapon-sword'], appearance: null, league: 'bronze' as const, level: 1, phase: 'morning' as const, location,
      activityId: null, activityStatus: 'idle' as const, startsAtMs: null, endsAtMs: null, visibleStage: null, resting: false,
    });
    const posts = npcPostTiles();
    for (const [gate, merchants] of [[10, 18], [14, 18], [24, 30]]) {
      const actors = [...Array.from({ length: gate }, (_, i) => actor(i, 'orientation')), ...Array.from({ length: merchants }, (_, i) => actor(100 + i, 'camp'))];
      const { placements } = layoutCamp(actors, camp, 373_248, { reserved: posts });
      expect(placements.size, `${gate} + ${merchants}`).toBe(gate + merchants);
      expect(new Set([...placements.values()].map(key)).size).toBe(gate + merchants);
      for (const p of placements.values()) {
        const zone = camp.zones.find(z => z.id === p.zone)!.bounds;
        expect(camp.walkable[p.y][p.x], key(p)).toBe('1');
        expect(p.x >= zone.x && p.y >= zone.y && p.x < zone.x + zone.w && p.y < zone.y + zone.h, `${key(p)} in ${p.zone}`).toBe(true);
        expect(posts.has(key(p)), `${key(p)} is an NPC post`).toBe(false);
      }
      expect([...placements.values()].filter(p => p.zone === 'expedition-gate')).toHaveLength(gate);
      // 2.0.6: idle gladiators spread over the camp, so only some of them stand in the merchants' zone.
      expect([...placements.values()].filter(p => p.zone !== 'expedition-gate')).toHaveLength(merchants);
    }
  });

});

describe('patch 1.5.1 night watch', () => {
  // A morning slot (index a multiple of 3), then its afternoon and evening (src/game/lighting.ts phaseOfSlot).
  const base = 373_248 * SLOT_MS;
  const at = (phase: number, ms: number) => base + phase * SLOT_MS + ms;
  const patrols = () => NPC_ROUTINES.filter(r => r.npcId.startsWith('patrol-'));

  it('dresses the wall patrols as the night watch, with a torch, only in the evening', () => {
    expect(patrols()).toHaveLength(2);
    for (const r of patrols()) {
      // The morning and the afternoon until the camp torches start to brighten (the last 3 minutes of a slot blend).
      for (const phase of [0, 1]) for (const ms of [0, 1_200_000, SLOT_MS - 180_000]) {
        expect(npcLookAt(r, at(phase, ms)), `${r.npcId} phase ${phase}`).toBe('guard');
        expect(npcCarriesTorch(r, at(phase, ms)), `${r.npcId} phase ${phase}`).toBe(false);
      }
      // The evening, from its first moment to the end of the evening light (the camp torches still at least half lit).
      for (const ms of [0, 1_200_000, SLOT_MS - 180_000]) {
        expect(npcLookAt(r, at(2, ms)), r.npcId).toBe('night-watch');
        expect(npcCarriesTorch(r, at(2, ms)), r.npcId).toBe(true);
      }
      expect(npcLookAt(r, at(3, 0)), r.npcId).toBe('guard');
      expect(npcCarriesTorch(r, at(3, 0)), r.npcId).toBe(false);
    }
  });

  // Review fix 5: the torch comes with the camp torches, which brighten over the last 3 minutes of the afternoon and dim over
  // the last 3 minutes of the evening (src/game/lighting.ts), never at the slot edge itself.
  it('takes up and puts down the torch with the camp torches, inside their 3-minute fades, not at the slot edge', () => {
    const half = (ms: number) => lightingAt(ms).torchIntensity >= 0.5;
    for (const r of patrols()) {
      for (let ms = at(0, 0); ms < at(3, 0); ms += 5_000) {
        expect(npcCarriesTorch(r, ms), `${r.npcId} at ${ms - base}`).toBe(half(ms));
        expect(npcLookAt(r, ms), `${r.npcId} at ${ms - base}`).toBe(half(ms) ? 'night-watch' : 'guard');
      }
      const changes: number[] = [];
      for (let ms = at(0, 0); ms < at(3, 0); ms += 1_000) if (npcCarriesTorch(r, ms) !== npcCarriesTorch(r, ms - 1_000)) changes.push(ms - base);
      expect(changes, r.npcId).toHaveLength(2);
      const [on, off] = changes;
      expect(on).toBeGreaterThan(2 * SLOT_MS - 180_000);
      expect(on).toBeLessThan(2 * SLOT_MS);
      expect(off).toBeGreaterThan(3 * SLOT_MS - 180_000);
      expect(off).toBeLessThan(3 * SLOT_MS);
    }
  });

  it('keeps every other NPC in its own look, without a torch, at any time', () => {
    for (const r of NPC_ROUTINES.filter(o => !o.npcId.startsWith('patrol-'))) {
      for (const phase of [0, 1, 2]) {
        expect(npcLookAt(r, at(phase, 1_200_000)), r.npcId).toBe((r as NpcRoutine).look ?? r.npcId);
        expect(npcCarriesTorch(r, at(phase, 1_200_000)), r.npcId).toBe(false);
      }
    }
  });
});

// Task 34 (film note 2026-11-14): two rounds walked the aisle between the bed rows, drawn over the sleepers. No `keepClear` round enters the sleeping
// area now: the rectangle that holds every bedroll of the map (read from its props), one tile wider on every side, the aisle between the rows inside it.
describe('the sleeping area', () => {
  const beds = camp.props.filter(p => /^bedroll/.test(p.frame));
  const area = {
    x0: Math.min(...beds.map(p => p.x)) - 1, x1: Math.max(...beds.map(p => p.x + p.w)) + 1,
    y0: Math.min(...beds.map(p => p.y)) - 1, y1: Math.max(...beds.map(p => p.y + p.d)) + 1,
  };
  const inside = (x: number, y: number) => x >= area.x0 && x < area.x1 && y >= area.y0 && y < area.y1;

  it('is the beds of the map, the aisle between the rows included', () => {
    expect(beds.length).toBeGreaterThan(4);
    expect(inside(12.5, 38.5), 'the aisle').toBe(true);
    expect(inside(11.5, 36.5), 'a bed').toBe(true);
  });

  it('is never entered by a keepClear round, sampled every 250 ms over a period', () => {
    for (const r of NPC_ROUTINES.filter(round => round.keepClear)) {
      for (let t = 0; t < r.periodMs; t += 250) {
        const p = planNpcPosition(r, camp, t);
        expect(inside(p.x, p.y), `${r.npcId} at ${t} ms: ${p.x.toFixed(2)}, ${p.y.toFixed(2)}`).toBe(false);
      }
    }
  });

  it('leaves every leg arriving before its next step, with a second to spare', () => {
    for (const r of NPC_ROUTINES) for (const slack of routineSlack(r, camp)) expect(slack, r.npcId).toBeGreaterThanOrEqual(1_000);
  });
});
