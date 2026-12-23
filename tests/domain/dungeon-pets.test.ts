// 2.0.7 (plan Task 11, fix round 1): a dungeon run's pets over whole runs, as the dungeon scene draws them
// (src/game/dungeon-scene.ts `dungeonPetWalker`, from the view's own state at each display time). On every dungeon fixture,
// sampled every 100 ms (live, with the search's wander) and every 250 ms (a replay, without it):
// - every drawn pet stands on the map's walkable ground;
// - it moves at most at the walking speed, or no more than its own owner moved in the same step (the formation's own step);
// - it stands or sits once its own spot stops moving (not walking on the spot);
// - waiting at a room's fight it is clear of every fighter.
import { describe, expect, it } from 'vitest';
import type { PetId } from '@domain/pets';
import { dungeonFrom } from '../../src/features/dungeon/dungeon-text';
import { loadAssetManifest } from '../../src/game/assets';
import { dungeonFrame, dungeonJourney, dungeonPetWalker } from '../../src/game/dungeon-scene';
import { dungeonRouteAt, renderDungeonStage } from '../../src/game/dungeon-stage';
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
});
