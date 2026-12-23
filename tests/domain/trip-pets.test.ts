// 2.0.7 (plan Task 11): where a dungeon run draws its members' pets (src/game/dungeon-scene.ts `dungeonPetsAt`), from the leader's pure
// trail (src/game/pet-trail.ts) and the party the picture draws: each beside its own owner's seat on the way, two tiles to the side of
// a room's fight, and only for an owner whose trip row says its pet came along.
import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import type { PetId } from '@domain/pets';
import { loadAssetManifest } from '../../src/game/assets';
import { dungeonDepartureParty, dungeonFrame, dungeonPetGround, dungeonPetsAt } from '../../src/game/dungeon-scene';
import { dungeonRouteAt, renderDungeonStage } from '../../src/game/dungeon-stage';
import { journeyMap } from '../../src/game/expedition-path';
import { worldToScreen } from '../../src/game/iso';
import { PET_LAG_MS, routePoses, trailPet } from '../../src/game/pet-trail';
import type { TripPetLook } from '../../src/game/trip-pets';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { worldFixture } from '../fixtures/domain';

const MIN = 60_000;
const wolf = CATALOG_V1.dungeons['wolf-den'];
const manifest = loadAssetManifest();
const SPEED = manifest.actors.gladiator.walk.tilesPerSecond;
const run = DUNGEON_FIXTURES['full-victory'];
const logs = new Map(run.fights.map(fight => [fight.ordinal, fight.log]));
const departure = run.timeline.stages[0].label;
const members = run.fights[0].log.participants.filter(unit => unit.side === 0);
const PETS: PetId[] = ['camp-dog', 'owl', 'tabby-cat'];
// The camp's world names the members before their first fight (the departure lists names only).
const world = { ...worldFixture, actors: members.map(unit => ({ ...worldFixture.actors[0], gladiatorId: unit.gladiatorId!, name: unit.name })) };
const looks = new Map<string, TripPetLook>(members.map((unit, i) => [unit.gladiatorId!.toLowerCase(),
  { gladiatorId: unit.gladiatorId!, pet: PETS[i], coat: null, ownerName: '', own: i === 0 }]));

function picture(ms: number, pets: ReadonlyMap<string, TripPetLook> = looks) {
  const map = manifest.maps.find(item => item.id === wolf.map)!;
  const journey = journeyMap(map);
  const { ground, sides } = dungeonPetGround(journey);
  const state = renderDungeonStage(run.timeline, ms, logs);
  const frame = dungeonFrame(wolf, journey, state, departure, world, SPEED);
  const poseAt = routePoses(journey, SPEED)(t => dungeonRouteAt(run.timeline, t, logs), true);
  const fight = state.fight;
  const side = fight ? sides[fight.ordinal - 1] : null;
  const trail = trailPet(poseAt, ms, { lagMs: PET_LAG_MS, walkable: ground, reduced: false, tilesPerSecond: SPEED,
    fight: fight && side ? { side, wonAtMs: fight.log.winnerSide === 0 ? ms - fight.elapsedMs + fight.log.durationMs : null } : null });
  return { frame, trail, side, journey, placed: dungeonPetsAt(frame, pets, trail) };
}

describe('a dungeon run\'s pets (2.0.7)', () => {
  it('the departure and the world name every member whose trip is asked for', () => {
    expect(dungeonDepartureParty(wolf, departure, world).map(unit => [unit.name, unit.gladiatorId])).toEqual(members.map(unit => [unit.name, unit.gladiatorId]));
  });

  it('on the way, each pet is beside its own owner\'s seat, nearer it than any other member, under its owner\'s name', () => {
    let seen = 0;
    for (let ms = run.startsAtMs + 30_000; ms < run.startsAtMs + 80 * MIN; ms += 41_000) {
      const { frame, placed } = picture(ms);
      if (frame.battle || !frame.party.length) continue;
      seen += 1;
      expect(placed.map(pet => pet.gladiatorId).sort()).toEqual(frame.party.map(unit => unit.gladiatorId).sort());
      for (const pet of placed) {
        const owner = frame.party.find(unit => unit.gladiatorId === pet.gladiatorId)!;
        expect(pet.ownerName).toBe(owner.name);
        const mine = Math.hypot(owner.feet.x - pet.feet.x, owner.feet.y - pet.feet.y);
        expect(mine).toBeCloseTo(28, 6);
        for (const other of frame.party) {
          if (other !== owner) expect(Math.hypot(other.feet.x - pet.feet.x, other.feet.y - pet.feet.y), `${ms}`).toBeGreaterThan(mine);
        }
        // Drawn in front of its owner (the side of the column nearer the viewer).
        expect(pet.feet.y).toBeGreaterThanOrEqual(owner.feet.y);
      }
    }
    expect(seen).toBeGreaterThan(40);
  });

  it('in a room\'s fight the pets wait together at the side the trail waits at, beside the party on screen, in seat order', () => {
    const room = run.timeline.stages.find(stage => stage.kind === 'room')!;
    const { frame, trail, side, placed, journey } = picture(room.startedAtMs + 6_000);
    expect(frame.battle?.ordinal).toBe(1);
    expect(side).not.toBeNull();
    expect([trail.x, trail.y]).toEqual([side!.x, side!.y]);
    const spot = journey.encounters[0];
    for (const fighter of [spot.gladiator, spot.enemy]) {
      expect(Math.max(Math.abs(Math.floor(side!.x) - fighter.x), Math.abs(Math.floor(side!.y) - fighter.y))).toBeGreaterThanOrEqual(2);
    }
    const at = worldToScreen(side!.x, side!.y);
    const party = frame.party.filter(unit => placed.some(pet => pet.gladiatorId === unit.gladiatorId));
    // Beside the party on screen: a tile width or more to the side of the leader, away from the enemies.
    const leader = frame.party.find(unit => unit.gladiatorId === members[0].gladiatorId)!;
    const enemyX = frame.enemies.reduce((sum, unit) => sum + unit.feet.x, 0) / frame.enemies.length;
    expect(Math.abs(at.x - leader.feet.x)).toBeGreaterThanOrEqual(40);
    expect(Math.sign(at.x - leader.feet.x)).toBe(-Math.sign(enemyX - leader.feet.x));
    // In seat order: the first at the side spot, each next a short step toward the party and away from the viewer.
    const ordered = [...placed].sort((a, b) => party.findIndex(unit => unit.gladiatorId === a.gladiatorId) - party.findIndex(unit => unit.gladiatorId === b.gladiatorId));
    expect(ordered[0].feet).toEqual(at);
    const toward = Math.sign(leader.feet.x - at.x);
    ordered.forEach((pet, rank) => expect(pet.feet).toEqual({ x: at.x + rank * 6 * toward, y: at.y - rank * 16 }));
    // Never further out than the first, so a view that shows the first shows them all.
    for (const pet of placed) expect(Math.abs(pet.feet.x - leader.feet.x)).toBeLessThanOrEqual(Math.abs(at.x - leader.feet.x));
    // Clear of every fighter.
    for (const pet of placed) for (const unit of [...frame.party, ...frame.enemies]) {
      expect(Math.hypot(pet.feet.x - unit.feet.x, pet.feet.y - unit.feet.y), `${pet.pet} and ${unit.name}`).toBeGreaterThan(20);
    }
  });

  it('draws only the pets of members whose trip row says it came along, and none before the run', () => {
    const one = new Map([...looks].slice(1, 2));
    expect(picture(run.startsAtMs + 10 * MIN, one).placed.map(pet => pet.pet)).toEqual(['owl']);
    expect(picture(run.startsAtMs + 10 * MIN, new Map()).placed).toEqual([]);
    expect(picture(run.startsAtMs - MIN).placed).toEqual([]);
  });
});
