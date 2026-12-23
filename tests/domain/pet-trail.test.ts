// 2.0.7 plan Task 11: a pet that comes along walks a step behind its owner on every expedition, Deep and dungeon map, live and in
// replays. These tests walk a whole synthetic trip on each of the 11 maps (searches with their steps around the spot, waits, fights
// with their result poses, a defeat's walk to the safe point and its rest, the end) and check the pet at every sampled moment.
import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type MapData, type TilePoint } from '@/game/assets';
import { gladiatorPose, journeyMap, type GladiatorPose, type JourneyMap } from '@/game/expedition-path';
import { EXPEDITION_APPROACH_MS, expeditionRouteAt, journeyPoints, renderExpeditionStage, type JourneyPoint, type RouteProgress } from '@/game/expedition-stage';
import { dungeonRouteAt, renderDungeonStage } from '@/game/dungeon-stage';
import { REPLAY_OUTRO_MS } from '@/game/replay';
import { fightSide, PET_HOP_MS, PET_HOPS, PET_LAG_MS, trailPet, type TrailFight, type TrailPet } from '@/game/pet-trail';
import { EXPEDITION_FIXTURE_TIMELINES } from '../fixtures/expeditions';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';

const manifest = loadAssetManifest();
const SPEED = manifest.actors.gladiator.walk.tilesPerSecond;
const MAPS = manifest.maps.filter(map => map.expedition) as MapData[];
const TRIP_MS = 80 * 60_000;
const FIGHT_MS = 70_000;

type Fight = { index: number; startMs: number; endsAtMs: number; won: boolean };
type Trip = { journey: JourneyMap; poseAt(ms: number): GladiatorPose; fights: Fight[]; fightAt(ms: number): TrailFight | null;
  walkable(x: number, y: number): boolean; mapWalkable(x: number, y: number): boolean; fighters(fight: Fight): Set<string> };

const tile = (x: number, y: number) => `${Math.floor(x)},${Math.floor(y)}`;

/**
 * A whole trip on a map as the expedition stage core moves it (src/game/expedition-stage.ts `journeyAt`): set off from the start, search
 * at each search spot until the approach, wait at the encounter spot, fight there (its result poses for 2 s after), and so on to the end.
 * `loseAt` turns that encounter into a defeat: from it the gladiator walks to the safe point and rests (sits, then sleeps) to the end.
 */
function trip(map: MapData, { loseAt = null, wander = true }: { loseAt?: number | null; wander?: boolean } = {}): Trip {
  const journey = journeyMap(map);
  const count = journey.encounters.length as 3 | 4;
  const points = journeyPoints(count);
  const slot = TRIP_MS / (count + 1);
  const fights: Fight[] = [];
  for (let i = 1; i <= count; i += 1) {
    fights.push({ index: i, startMs: i * slot, endsAtMs: i * slot + FIGHT_MS, won: i !== loseAt });
    if (i === loseAt) break;
  }
  const go = (from: JourneyPoint, to: JourneyPoint, since: number, then: RouteProgress['then'], ms: number, untilMs?: number): RouteProgress =>
    ({ segment: Math.max(0, points.indexOf(from)), from, to, walkedMs: Math.max(0, ms - since), then, ...(untilMs === undefined ? {} : { untilMs }) });
  const routeAt = (ms: number): RouteProgress => {
    const done = fights.filter(f => f.startMs <= ms);
    const last = done.at(-1);
    const n = last?.index ?? 0;
    const here: JourneyPoint = n ? `encounter-${n}` as JourneyPoint : 'start';
    if (last && ms < last.endsAtMs + REPLAY_OUTRO_MS) return go(here, here, last.startMs, 'fight', ms);
    const leave = last ? last.endsAtMs + REPLAY_OUTRO_MS : 0;
    if (last && !last.won) {
      const rest = go(here, 'safe', leave, 'rest', ms);
      return ms >= TRIP_MS ? { ...go('safe', 'safe', TRIP_MS, 'leave', ms), rest } : rest;
    }
    if (ms >= TRIP_MS) return go('end', 'end', TRIP_MS, 'leave', ms);
    const spot = `search-${n + 1}` as JourneyPoint;
    const next: JourneyPoint = n >= count ? 'end' : `encounter-${n + 1}` as JourneyPoint;
    const approach = (n + 1) * slot - EXPEDITION_APPROACH_MS;
    return ms < approach ? go(here, spot, leave, 'search', ms, approach - leave) : go(spot, next, approach, 'wait', ms);
  };
  const poseAt = (ms: number) => gladiatorPose(journey, routeAt(ms), SPEED, { wander });
  const fighterTiles = new Set(journey.encounters.flatMap(spot => [`${spot.gladiator.x},${spot.gladiator.y}`, `${spot.enemy.x},${spot.enemy.y}`]));
  const mapWalkable = (x: number, y: number) => journey.grid.walkable(x, y);
  // The pet's own ground: the map's, never a fighter's spot.
  const walkable = (x: number, y: number) => mapWalkable(x, y) && !fighterTiles.has(`${x},${y}`);
  const sides = journey.encounters.map(spot => fightSide(spot.gladiator, spot.enemy, walkable));
  const fightAt = (ms: number): TrailFight | null => {
    const last = fights.filter(f => f.startMs <= ms).at(-1);
    const side = last ? sides[last.index - 1] : null;
    return last && side ? { side, wonAtMs: last.won ? last.endsAtMs : null } : null;
  };
  const fighters = (fight: Fight) => {
    const spot = journey.encounters[fight.index - 1];
    return new Set([`${spot.gladiator.x},${spot.gladiator.y}`, `${spot.enemy.x},${spot.enemy.y}`]);
  };
  return { journey, poseAt, fights, fightAt, walkable, mapWalkable, fighters };
}

const pet = (t: Trip, ms: number, reduced = false, poseAt = t.poseAt): TrailPet =>
  trailPet(poseAt, ms, { lagMs: PET_LAG_MS, fight: t.fightAt(ms), walkable: t.walkable, reduced, tilesPerSecond: SPEED });

describe('a pet on the trail (2.0.7)', () => {
  it('covers the 11 expedition, Deep and dungeon maps', () => {
    expect(MAPS.map(map => map.id).sort()).toEqual(['ashvault-foundry', 'cinderstep-pass', 'deep', 'mountain', 'outpost', 'siltgate-cistern',
      'skychain-bastion', 'slatewater-ford', 'stormglass-ridge', 'sunbreak-summit', 'woodland']);
  });

  it('finds a side spot two tiles from the owner at every encounter, clear of both fighters', () => {
    for (const map of MAPS) {
      const t = trip(map);
      t.journey.encounters.forEach((spot, i) => {
        const side = fightSide(spot.gladiator, spot.enemy, t.walkable);
        expect(side, `${map.id} encounter ${i + 1}`).not.toBeNull();
        const at = { x: Math.floor(side!.x), y: Math.floor(side!.y) };
        expect(t.walkable(at.x, at.y), `${map.id} encounter ${i + 1}`).toBe(true);
        const gap = (p: TilePoint) => Math.max(Math.abs(p.x - at.x), Math.abs(p.y - at.y));
        expect(gap(spot.gladiator), `${map.id} encounter ${i + 1}`).toBeGreaterThanOrEqual(2);
        expect(gap(spot.enemy), `${map.id} encounter ${i + 1}`).toBeGreaterThanOrEqual(2);
      });
    }
  });

  it('waits beside its owner on screen, a tile width or more to the left or right, on the side away from the enemy, wherever such a tile is free', () => {
    // The candidates fightSide may take: two or three tiles from the owner, on the pet's ground, reachable from the owner within five
    // tiles (8 ways, no corner cutting), and two tiles or more from both fighters.
    const gap = (a: TilePoint, b: TilePoint) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
    const screenX = (p: TilePoint) => (p.x - p.y) * 32;
    const reachable = (from: TilePoint, walkable: (x: number, y: number) => boolean) => {
      const seen = new Set([`${from.x},${from.y}`]);
      const out = [from];
      for (let i = 0; i < out.length; i += 1) {
        for (const [sx, sy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          const x = out[i].x + sx, y = out[i].y + sy;
          if (Math.abs(x - from.x) > 5 || Math.abs(y - from.y) > 5 || seen.has(`${x},${y}`) || !walkable(x, y)) continue;
          if (sx && sy && (!walkable(out[i].x + sx, out[i].y) || !walkable(out[i].x, out[i].y + sy))) continue;
          seen.add(`${x},${y}`);
          out.push({ x, y });
        }
      }
      return seen;
    };
    let beside = 0;
    for (const map of MAPS) {
      const t = trip(map);
      t.journey.encounters.forEach((spot, i) => {
        const where = `${map.id} encounter ${i + 1}`;
        const reach = reachable(spot.gladiator, t.walkable);
        const candidates: TilePoint[] = [];
        for (let y = -3; y <= 3; y += 1) for (let x = -3; x <= 3; x += 1) {
          const p = { x: spot.gladiator.x + x, y: spot.gladiator.y + y };
          if (gap(p, spot.gladiator) >= 2 && gap(p, spot.enemy) >= 2 && t.walkable(p.x, p.y) && reach.has(`${p.x},${p.y}`)) candidates.push(p);
        }
        const side = fightSide(spot.gladiator, spot.enemy, t.walkable)!;
        const chosen = { x: Math.floor(side.x), y: Math.floor(side.y) };
        const dx = (p: TilePoint) => screenX(p) - screenX(spot.gladiator);
        const enemySide = Math.sign(screenX(spot.enemy) - screenX(spot.gladiator));
        const away = (p: TilePoint) => Math.abs(dx(p)) >= 64 && (enemySide === 0 || Math.sign(dx(p)) === -enemySide);
        if (candidates.some(p => Math.abs(dx(p)) >= 64)) {
          beside += 1;
          expect(Math.abs(dx(chosen)), `${where}: chosen ${chosen.x},${chosen.y}`).toBeGreaterThanOrEqual(64);
        }
        if (candidates.some(away)) expect(away(chosen), `${where}: chosen ${chosen.x},${chosen.y} is on the enemy's side`).toBe(true);
      });
    }
    expect(beside).toBeGreaterThan(30);
  });

  for (const map of MAPS) {
    it(`walks a whole trip on ${map.id}: on walkable ground, never faster than its owner, never on a fighter's spot`, () => {
      const t = trip(map);
      const step = 500;
      let before: TrailPet | null = null;
      for (let ms = -5_000; ms <= TRIP_MS + 10_000; ms += step) {
        const p = pet(t, ms), owner = t.poseAt(ms);
        const where = `${map.id} at ${ms} ms: pet ${p.x.toFixed(3)},${p.y.toFixed(3)} ${p.action}, owner ${owner.x.toFixed(2)},${owner.y.toFixed(2)} ${owner.action}`;
        expect(t.mapWalkable(Math.floor(p.x), Math.floor(p.y)), where).toBe(true);
        if (before) expect(Math.hypot(p.x - before.x, p.y - before.y), where).toBeLessThanOrEqual(SPEED * step / 1000 + 1e-6);
        const fight = t.fights.find(f => f.startMs <= ms && ms < f.endsAtMs + REPLAY_OUTRO_MS);
        if (fight) expect(t.fighters(fight).has(tile(p.x, p.y)), where).toBe(false);
        // It never stands on its owner's tile, and it sits while its owner has been sitting or sleeping a moment.
        if (!owner.walking && p.action !== 'walk') expect(tile(p.x, p.y), where).not.toBe(tile(owner.x, owner.y));
        const resting = (pose: GladiatorPose) => pose.action === 'sit' || pose.action === 'sleep';
        if (resting(owner) && resting(t.poseAt(ms - 5_000))) expect(p.action, where).toBe('sit');
        if (p.hop) expect(fight, where).toBeDefined();
        before = p;
      }
    });
  }

  it('keeps the lag: while its owner walks on a leg it is where its owner was 0.6 s before', () => {
    for (const map of MAPS) {
      const t = trip(map);
      // The first leg, from the start to the first search spot: well into it, the pet is on the owner's own track.
      for (const ms of [5_000, 6_500, 8_000]) {
        const p = pet(t, ms), then = t.poseAt(ms - PET_LAG_MS), owner = t.poseAt(ms);
        if (!owner.walking || !then.walking || !t.poseAt(ms - 3_000).walking) continue;
        expect(Math.hypot(p.x - then.x, p.y - then.y), `${map.id} at ${ms}`).toBeLessThan(1e-6);
        expect(p.action).toBe('walk');
      }
    }
  });

  it('waits at the side through a fight, facing it, and hops three times after a win', () => {
    for (const map of MAPS) {
      const t = trip(map);
      for (const fight of t.fights) {
        const side = t.fightAt(fight.startMs)!.side;
        const waiting = pet(t, fight.startMs + 30_000);
        expect({ x: waiting.x, y: waiting.y }, `${map.id} fight ${fight.index}`).toEqual(side);
        expect(waiting.action).toBe('idle');
        expect(waiting.hop).toBe(0);
        const hops = [0, 1, 2].map(n => pet(t, fight.endsAtMs + n * PET_HOP_MS + PET_HOP_MS / 2).hop);
        hops.forEach(hop => expect(hop, `${map.id} fight ${fight.index}`).toBeGreaterThan(0));
        expect(pet(t, fight.endsAtMs + PET_HOPS * PET_HOP_MS + 100).hop).toBe(0);
      }
    }
  });

  it('gives no hop after a defeat, then sits beside its owner at the safe point', () => {
    for (const map of MAPS) {
      const t = trip(map, { loseAt: 2 });
      const lost = t.fights[1];
      expect(t.fightAt(lost.startMs)!.wonAtMs).toBeNull();
      for (let ms = lost.startMs; ms < lost.endsAtMs + 20_000; ms += 100) expect(pet(t, ms).hop, `${map.id} at ${ms}`).toBe(0);
      const resting = pet(t, TRIP_MS - 60_000), owner = t.poseAt(TRIP_MS - 60_000);
      expect(['sit', 'sleep']).toContain(owner.action);
      expect(resting.action).toBe('sit');
      expect(Math.hypot(resting.x - owner.x, resting.y - owner.y)).toBeLessThanOrEqual(PET_LAG_MS / 1000 * SPEED + 1e-6);
      expect(tile(resting.x, resting.y)).not.toBe(tile(owner.x, owner.y));
    }
  });

  // One case per map (2.0.7 final review): all 11 in one case took over 2 s alone and once timed out under the full suite's load.
  for (const map of MAPS) {
    it(`walks the whole defeated trip on ${map.id} on walkable ground, never faster than its owner`, () => {
      const t = trip(map, { loseAt: 2 });
      let before: TrailPet | null = null;
      for (let ms = 0; ms <= TRIP_MS + 5_000; ms += 500) {
        const p = pet(t, ms);
        expect(t.mapWalkable(Math.floor(p.x), Math.floor(p.y)), `${map.id} at ${ms}`).toBe(true);
        if (before) expect(Math.hypot(p.x - before.x, p.y - before.y), `${map.id} at ${ms}`).toBeLessThanOrEqual(SPEED * 0.5 + 1e-6);
        before = p;
      }
    });
  }

  it('is the same pet for every viewer: the same moment gives the same place, in any order and from a fresh start', () => {
    const t = trip(MAPS[0]);
    const moments = [3 * 60_000 + 1_234, 20 * 60_000 + 30_000, 21 * 60_000 + 15_000, 25 * 60_000 + 7_777, 41 * 60_000 + 500, 79 * 60_000];
    const forward = moments.map(ms => pet(t, ms));
    const backward = [...moments].reverse().map(ms => pet(t, ms)).reverse();
    // A viewer who opens the page at that moment: a new pose function, so nothing is remembered.
    const fresh = moments.map(ms => pet(t, ms, false, (at: number) => t.poseAt(at)));
    expect(backward).toEqual(forward);
    expect(fresh).toEqual(forward);
  });

  it('stands still beside its owner with reduced motion: no walk, no hop, never on the owner\'s tile', () => {
    for (const map of MAPS) {
      const t = trip(map, { wander: false });
      for (let ms = 0; ms <= TRIP_MS; ms += 15_000) {
        const p = pet(t, ms, true), owner = t.poseAt(ms);
        expect(p.action, `${map.id} at ${ms}`).not.toBe('walk');
        expect(p.hop).toBe(0);
        expect(t.mapWalkable(Math.floor(p.x), Math.floor(p.y)), `${map.id} at ${ms}`).toBe(true);
        expect(tile(p.x, p.y), `${map.id} at ${ms}`).not.toBe(tile(owner.x, owner.y));
      }
    }
  });
});

describe('the route a pet on the trail reads (2.0.7)', () => {
  it('is the expedition stage\'s own route at every moment of every fixture trip', () => {
    for (const [key, timeline] of Object.entries(EXPEDITION_FIXTURE_TIMELINES)) {
      const start = timeline.stages[0]?.startedAtMs ?? 0;
      for (let ms = start - 60_000; ms <= start + TRIP_MS + 120_000; ms += 7_919) {
        expect(expeditionRouteAt(timeline, ms), `${key} at ${ms}`).toEqual(renderExpeditionStage(timeline, ms).route);
      }
    }
  });

  it('is the dungeon stage\'s own route at every moment of every fixture run', () => {
    for (const [key, fixture] of Object.entries(DUNGEON_FIXTURES)) {
      const logs = new Map(fixture.fights.map(({ ordinal, log }) => [ordinal, log]));
      for (const known of [logs, new Map()]) {
        for (let ms = fixture.startsAtMs - 60_000; ms <= fixture.startsAtMs + TRIP_MS + 120_000; ms += 7_919) {
          expect(dungeonRouteAt(fixture.timeline, ms, known), `${key} at ${ms}`).toEqual(renderDungeonStage(fixture.timeline, ms, known).route);
        }
      }
    }
  });
});
