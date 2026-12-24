// 2.0.7 (plan Task 11, fix round 1): a dungeon run's pets over whole runs, as the dungeon scene draws them
// (src/game/dungeon-scene.ts `dungeonPetWalker`, from the view's own state at each display time). On every dungeon fixture,
// sampled every 100 ms (live, with the search's wander) and every 250 ms (a replay, without it):
// - every drawn pet stands on the map's walkable ground;
// - it moves at most at the walking speed, or no more than its own owner moved in the same step (the formation's own step);
// - it stands or sits once its own spot stops moving (not walking on the spot);
// - waiting at a room's fight it is clear of every fighter.
import { describe, expect, it, vi } from 'vitest';
import type { PetId } from '@domain/pets';
import { dungeonFrom } from '../../src/features/dungeon/dungeon-text';
import { loadAssetManifest } from '../../src/game/assets';
import { dungeonFrame, dungeonJourney, dungeonPetWalker, dungeonSeatFits } from '../../src/game/dungeon-scene';
import { dungeonRouteAt, renderDungeonStage } from '../../src/game/dungeon-stage';
import { gladiatorPose } from '../../src/game/expedition-path';
import { screenToWorld } from '../../src/game/iso';
import type { TripPetLook } from '../../src/game/trip-pets';
import { DUNGEON_FIXTURES, type DungeonFixtureKey } from '../fixtures/dungeons';
import { worldFixture } from '../fixtures/domain';

const manifest = loadAssetManifest();
const SPEED = manifest.actors.gladiator.walk.tilesPerSecond;
/** The most screen px one tile of walking covers (across the screen: (x - y) * 32 for a tile along x - y). */
const PX_PER_TILE = 32 * Math.SQRT2;
const PETS: PetId[] = ['camp-dog', 'owl', 'tabby-cat'];
const KEYS = Object.keys(DUNGEON_FIXTURES) as DungeonFixtureKey[];

type Point = { x: number; y: number };
const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function walkRun(key: DungeonFixtureKey, stepMs: number, replay: boolean) {
  const run = DUNGEON_FIXTURES[key];
  const { timeline } = run;
  const dungeon = dungeonFrom(timeline)!;
  const map = manifest.maps.find(item => item.id === dungeon.map)!;
  const journey = dungeonJourney(map);
  const logs = new Map(run.fights.map(fight => [fight.ordinal, fight.log]));
  const departure = timeline.stages.find(stage => stage.kind === 'depart')!.label;
  const members = run.fights[0].log.participants.filter(unit => unit.side === 0 && unit.gladiatorId);
  const world = { ...worldFixture, actors: members.map(unit => ({ ...worldFixture.actors[0], gladiatorId: unit.gladiatorId!, name: unit.name })) };
  const looks = new Map<string, TripPetLook>(members.map((unit, i) => [unit.gladiatorId!.toLowerCase(),
    { gladiatorId: unit.gladiatorId!, pet: PETS[i % PETS.length], coat: null, ownerName: '', own: i === 0 }]));
  // As the view passes them: one set of functions for the whole run.
  const pets = { looks, routeAt: (ms: number) => dungeonRouteAt(timeline, ms, logs), stateAt: (ms: number) => renderDungeonStage(timeline, ms, logs) };
  const walk = dungeonPetWalker(dungeon, journey, SPEED);
  const endMs = Math.max(...timeline.stages.map(stage => stage.endsAtMs)) + 30_000;

  const offGround: string[] = [], tooFast: string[] = [], walkingStill: string[] = [], nearFighters: string[] = [];
  let drawn = 0, inFights = 0, moved = 0;
  // Each pet's last sample: where it and its owner were, whether it had stood still into it, and what it was doing.
  let before: Map<string, { feet: Point; owner: Point; still: boolean; action: string; at: string }> = new Map();
  for (let ms = run.startsAtMs - 5_000; ms <= endMs; ms += stepMs) {
    const state = renderDungeonStage(timeline, ms, logs);
    const frame = dungeonFrame(dungeon, journey, state, departure, world, SPEED, { replay, reduced: false });
    const { placed } = walk({ state, departure, world, replay, reduced: false, pets }, frame);
    const now = new Map<string, { feet: Point; owner: Point; still: boolean; action: string; at: string }>();
    const at = `${key} @${((ms - run.startsAtMs) / 1000).toFixed(1)} s`;
    for (const pet of placed) {
      drawn += 1;
      const owner = frame.party.find(unit => unit.gladiatorId === pet.gladiatorId)!;
      const tile = screenToWorld(pet.feet.x, pet.feet.y);
      if (!journey.grid.walkable(Math.floor(tile.x), Math.floor(tile.y))) offGround.push(`${at} ${pet.pet} on tile ${Math.floor(tile.x)},${Math.floor(tile.y)}`);
      const last = before.get(pet.gladiatorId);
      let still = false;
      if (last) {
        const step = dist(last.feet, pet.feet), ownerStep = dist(last.owner, owner.feet);
        if (step > Math.max((SPEED * PX_PER_TILE * stepMs) / 1000, ownerStep) + 0.01) {
          tooFast.push(`${at} ${pet.pet} moved ${step.toFixed(1)} px, its owner ${ownerStep.toFixed(1)} px`);
        }
        if (step > 0) moved += 1;
        still = step < 1e-6;
        // Still into the last sample and out of it: it was not walking then (a walk that begins or ends there moves on one side).
        if (still && last.still && last.action === 'walk') walkingStill.push(`${last.at} ${pet.pet} walks on the spot`);
      }
      if (frame.battle) {
        inFights += 1;
        if (pet.action !== 'walk') for (const unit of [...frame.party, ...frame.enemies]) {
          if (dist(unit.feet, pet.feet) <= 20) nearFighters.push(`${at} ${pet.pet} ${dist(unit.feet, pet.feet).toFixed(1)} px from ${unit.name}`);
        }
      }
      now.set(pet.gladiatorId, { feet: pet.feet, owner: owner.feet, still, action: pet.action, at });
    }
    before = now;
  }
  return { drawn, inFights, moved, offGround, tooFast, walkingStill, nearFighters };
}

/**
 * 2.0.7 final review (issue 6): a run's pets with reduced motion, as the scene draws them. Pets do not move under reduced motion: within
 * each phase of the party (the leader walking or standing on one leg of its route, or one fight) a pet keeps its place beside its owner,
 * so each step is at most its owner's own step in the same sample. Its place may change only where the party's phase changes (at a fight
 * it stands at its own spot at the side, the plan's reduced motion; a new leg may need another place) or where the place it had would
 * leave the map's ground: those changes are counted, and any other is a jump.
 */
function stillRun(key: DungeonFixtureKey, stepMs: number, replay: boolean) {
  const run = DUNGEON_FIXTURES[key];
  const { timeline } = run;
  const dungeon = dungeonFrom(timeline)!;
  const map = manifest.maps.find(item => item.id === dungeon.map)!;
  const journey = dungeonJourney(map);
  const logs = new Map(run.fights.map(fight => [fight.ordinal, fight.log]));
  const departure = timeline.stages.find(stage => stage.kind === 'depart')!.label;
  const members = run.fights[0].log.participants.filter(unit => unit.side === 0 && unit.gladiatorId);
  const world = { ...worldFixture, actors: members.map(unit => ({ ...worldFixture.actors[0], gladiatorId: unit.gladiatorId!, name: unit.name })) };
  const looks = new Map<string, TripPetLook>(members.map((unit, i) => [unit.gladiatorId!.toLowerCase(),
    { gladiatorId: unit.gladiatorId!, pet: PETS[i % PETS.length], coat: null, ownerName: '', own: i === 0 }]));
  const pets = { looks, routeAt: (ms: number) => dungeonRouteAt(timeline, ms, logs), stateAt: (ms: number) => renderDungeonStage(timeline, ms, logs) };
  const walk = dungeonPetWalker(dungeon, journey, SPEED);
  const endMs = Math.max(...timeline.stages.map(stage => stage.endsAtMs)) + 30_000;

  const offGround: string[] = [], jumps: string[] = [], atPhase: string[] = [], forced: string[] = [];
  let drawn = 0, phases = 0, checkedInFights = 0, lastPhase = '';
  let before: Map<string, { feet: Point; owner: Point }> = new Map();
  const mapGround = (x: number, y: number) => journey.grid.walkable(x, y);
  /** Whether a place (its offset from its owner's feet, screen px) leaves the ground at some 100 ms moment after `from` up to `to`. */
  const leaves = (gladiatorId: string, offset: Point, from: number, to: number) => {
    for (let g = Math.floor(from / 100) * 100 + 100; g <= to; g += 100) {
      const owner = dungeonFrame(dungeon, journey, renderDungeonStage(timeline, g, logs), departure, world, SPEED, { replay, reduced: true })
        .party.find(unit => unit.gladiatorId === gladiatorId);
      if (owner && !dungeonSeatFits({ x: owner.feet.x + offset.x, y: owner.feet.y + offset.y }, mapGround)) return true;
    }
    return false;
  };
  for (let ms = run.startsAtMs - 5_000; ms <= endMs; ms += stepMs) {
    const state = renderDungeonStage(timeline, ms, logs);
    const frame = dungeonFrame(dungeon, journey, state, departure, world, SPEED, { replay, reduced: true });
    const { placed } = walk({ state, departure, world, replay, reduced: true, pets }, frame);
    const now = new Map<string, { feet: Point; owner: Point }>();
    const at = `${key} @${((ms - run.startsAtMs) / 1000).toFixed(1)} s`;
    // The party's phase: the leg of the route, whether the leader walks on it (no search wander with reduced motion), and the fight.
    const route = state.route, leader = route ? gladiatorPose(journey, route, SPEED, { wander: false }) : null;
    const phase = route ? `${route.from}>${route.to}:${route.then}:${leader!.walking ? 'walks' : 'stands'}:${state.fight?.ordinal ?? '-'}` : '-';
    const changed = phase !== lastPhase;
    if (changed) phases += 1;
    lastPhase = phase;
    for (const pet of placed) {
      drawn += 1;
      const owner = frame.party.find(unit => unit.gladiatorId === pet.gladiatorId)!;
      const tile = screenToWorld(pet.feet.x, pet.feet.y);
      if (!journey.grid.walkable(Math.floor(tile.x), Math.floor(tile.y))) offGround.push(`${at} ${pet.pet} on tile ${Math.floor(tile.x)},${Math.floor(tile.y)}`);
      const last = before.get(pet.gladiatorId);
      if (last) {
        // A step the jump check really judges while the pet waits at its spot: inside a fight's phase, not at its change.
        if (!changed && frame.battle && pet.action !== 'walk') checkedInFights += 1;
        const step = dist(last.feet, pet.feet), ownerStep = dist(last.owner, owner.feet);
        if (step > ownerStep + 0.01) {
          const offset = { x: last.feet.x - last.owner.x, y: last.feet.y - last.owner.y };
          (changed ? atPhase : leaves(pet.gladiatorId, offset, ms - stepMs, ms) ? forced : jumps)
            .push(`${at} ${pet.pet} moved ${step.toFixed(1)} px, its owner ${ownerStep.toFixed(1)} px`);
        }
      }
      now.set(pet.gladiatorId, { feet: pet.feet, owner: owner.feet });
    }
    before = now;
  }
  return { drawn, offGround, jumps, atPhase, forced, phases, checkedInFights };
}

const report = (lines: string[]) => `${lines.length}: ${lines.slice(0, 12).join('; ')}`;

describe('a dungeon run\'s pets over whole runs (2.0.7)', () => {
  for (const [stepMs, replay] of [[100, false], [250, true]] as const) {
    for (const key of KEYS) {
      it(`${key}, ${replay ? 'a replay every 250 ms' : 'live every 100 ms'}: on the ground, at walking pace or with its owner, still when its spot is`, () => {
        const seen = walkRun(key, stepMs, replay);
        expect(seen.drawn).toBeGreaterThan(10_000);
        expect(seen.inFights).toBeGreaterThan(20);
        expect(seen.moved).toBeGreaterThan(300);
        expect({ offGround: report(seen.offGround), tooFast: report(seen.tooFast), walkingStill: report(seen.walkingStill), nearFighters: report(seen.nearFighters) })
          .toEqual({ offGround: '0: ', tooFast: '0: ', walkingStill: '0: ', nearFighters: '0: ' });
      }, 120_000);
    }
  }

  it('keeps at most 4,000 pictures while a party stands at a long stop (final review: no unbounded cache)', () => {
    // A replay (no search wander) stands at the first search spot from about 20 s to 915 s: every moment drawn there is a new picture,
    // and the pets read nothing they do not have (no miss), so only a cap before each insert keeps the pictures bounded.
    const run = DUNGEON_FIXTURES['full-victory'];
    const { timeline } = run;
    const dungeon = dungeonFrom(timeline)!;
    const journey = dungeonJourney(manifest.maps.find(item => item.id === dungeon.map)!);
    const logs = new Map(run.fights.map(fight => [fight.ordinal, fight.log]));
    const departure = timeline.stages.find(stage => stage.kind === 'depart')!.label;
    const members = run.fights[0].log.participants.filter(unit => unit.side === 0 && unit.gladiatorId);
    const world = { ...worldFixture, actors: members.map(unit => ({ ...worldFixture.actors[0], gladiatorId: unit.gladiatorId!, name: unit.name })) };
    const looks = new Map<string, TripPetLook>(members.map((unit, i) => [unit.gladiatorId!.toLowerCase(),
      { gladiatorId: unit.gladiatorId!, pet: PETS[i % PETS.length], coat: null, ownerName: '', own: i === 0 }]));
    const pets = { looks, routeAt: (ms: number) => dungeonRouteAt(timeline, ms, logs), stateAt: (ms: number) => renderDungeonStage(timeline, ms, logs) };
    const walk = dungeonPetWalker(dungeon, journey, SPEED);
    // The walker's pictures are the only map it fills with `{ frame, fight }` values: watch how large one grows.
    const set = Map.prototype.set;
    let largest = 0;
    const spy = vi.spyOn(Map.prototype, 'set').mockImplementation(function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
      const result = set.call(this, key, value);
      if (value !== null && typeof value === 'object' && 'frame' in value && 'fight' in value) largest = Math.max(largest, this.size);
      return result;
    });
    try {
      for (let ms = run.startsAtMs + 200_000; ms < run.startsAtMs + 206_000; ms += 1) {
        const state = renderDungeonStage(timeline, ms, logs);
        const frame = dungeonFrame(dungeon, journey, state, departure, world, SPEED, { replay: true, reduced: false });
        expect(walk({ state, departure, world, replay: true, reduced: false, pets }, frame).placed).toHaveLength(members.length);
      }
    } finally { spy.mockRestore(); }
    expect(largest).toBeGreaterThan(1_000);
    expect(largest).toBeLessThanOrEqual(4_001);
  }, 120_000);

  for (const [stepMs, replay] of [[100, false], [250, true]] as const) {
    for (const key of KEYS) {
      it(`${key}, reduced motion, ${replay ? 'a replay every 250 ms' : 'live every 100 ms'}: on the ground, and within a phase moved only as its owner moves`, () => {
        const seen = stillRun(key, stepMs, replay);
        expect(seen.drawn).toBeGreaterThan(10_000);
        expect({ offGround: report(seen.offGround), jumps: report(seen.jumps) }).toEqual({ offGround: '0: ', jumps: '0: ' });
        // Not vacuous: pets do change place where a phase changes, and the jump check ran on pets waiting at a fight.
        expect(seen.atPhase.length, report(seen.atPhase)).toBeGreaterThan(0);
        expect(seen.checkedInFights).toBeGreaterThan(0);
        console.info(`${key} ${replay ? 'replay' : 'live'}: ${seen.atPhase.length} changes of place at ${seen.phases} phase changes, ${seen.forced.length} where its place left the ground`);
      }, 120_000);
    }
  }
});
