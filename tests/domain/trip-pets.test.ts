// 2.0.7 (plan Task 11): where a dungeon run draws its members' pets (src/game/dungeon-scene.ts `dungeonPetWalker`, from the view's own
// state at each display time): each at its own place beside its owner's seat on the way, at its own spot at the side of a room's fight,
// and only for an owner whose trip row says its pet came along. Whole runs on every dungeon: tests/domain/dungeon-pets.test.ts.
import { describe, expect, it } from 'vitest';
import type { PetId } from '@domain/pets';
import { dungeonFrom } from '../../src/features/dungeon/dungeon-text';
import { loadAssetManifest } from '../../src/game/assets';
import {
  dungeonDepartureParty, dungeonEnemyGroups, dungeonFightSpots, dungeonFrame, dungeonJourney, dungeonPetGround, dungeonPetWalker, SEAT_PET_PLACES,
} from '../../src/game/dungeon-scene';
import { dungeonRouteAt, renderDungeonStage } from '../../src/game/dungeon-stage';
import { screenToWorld, worldToScreen } from '../../src/game/iso';
import type { TripPetLook } from '../../src/game/trip-pets';
import { DUNGEON_FIXTURES } from '../fixtures/dungeons';
import { worldFixture } from '../fixtures/domain';

const MIN = 60_000;
const manifest = loadAssetManifest();
const SPEED = manifest.actors.gladiator.walk.tilesPerSecond;
const run = DUNGEON_FIXTURES['full-victory'];
const wolf = dungeonFrom(run.timeline)!;
const logs = new Map(run.fights.map(fight => [fight.ordinal, fight.log]));
const departure = run.timeline.stages[0].label;
const members = run.fights[0].log.participants.filter(unit => unit.side === 0);
const PETS: PetId[] = ['camp-dog', 'owl', 'tabby-cat'];
// The camp's world names the members before their first fight (the departure lists names only).
const world = { ...worldFixture, actors: members.map(unit => ({ ...worldFixture.actors[0], gladiatorId: unit.gladiatorId!, name: unit.name })) };
const looks = new Map<string, TripPetLook>(members.map((unit, i) => [unit.gladiatorId!.toLowerCase(),
  { gladiatorId: unit.gladiatorId!, pet: PETS[i], coat: null, ownerName: '', own: i === 0 }]));
const journey = dungeonJourney(manifest.maps.find(item => item.id === wolf.map)!);
// As the view passes them: one set for the whole run, so what the pets did is remembered from picture to picture.
const pets = { looks, routeAt: (ms: number) => dungeonRouteAt(run.timeline, ms, logs), stateAt: (ms: number) => renderDungeonStage(run.timeline, ms, logs) };
const walker = dungeonPetWalker(wolf, journey, SPEED);

function picture(ms: number, petLooks: ReadonlyMap<string, TripPetLook> = looks) {
  const state = renderDungeonStage(run.timeline, ms, logs);
  const frame = dungeonFrame(wolf, journey, state, departure, world, SPEED);
  const { placed, trail } = walker({ state, departure, world, replay: false, reduced: false, pets: petLooks === looks ? pets : { ...pets, looks: petLooks } }, frame);
  return { frame, placed, trail };
}

describe('a dungeon run\'s pets (2.0.7)', () => {
  it('the departure and the world name every member whose trip is asked for', () => {
    expect(dungeonDepartureParty(wolf, departure, world).map(unit => [unit.name, unit.gladiatorId])).toEqual(members.map(unit => [unit.name, unit.gladiatorId]));
  });

  it('on the way, each pet is at its place beside its own owner\'s seat, nearer it than any other member, under its owner\'s name', () => {
    let seated = 0, away = 0;
    for (let ms = run.startsAtMs + 30_000; ms < run.startsAtMs + 80 * MIN; ms += 41_000) {
      const { frame, placed } = picture(ms);
      if (frame.battle || !frame.party.length) continue;
      expect(placed.map(pet => pet.gladiatorId).sort()).toEqual(frame.party.map(unit => unit.gladiatorId).sort());
      for (const pet of placed) {
        const owner = frame.party.find(unit => unit.gladiatorId === pet.gladiatorId)!;
        expect(pet.ownerName).toBe(owner.name);
        const offset = { x: pet.feet.x - owner.feet.x, y: pet.feet.y - owner.feet.y };
        // At one of its places (straight down the screen from its owner's feet, or up): else on its way back to one after a fight.
        if (!SEAT_PET_PLACES.some(place => Math.abs(place.x - offset.x) < 1e-6 && Math.abs(place.y - offset.y) < 1e-6)) { away += 1; continue; }
        seated += 1;
        const mine = Math.hypot(offset.x, offset.y);
        for (const other of frame.party) {
          if (other !== owner) expect(Math.hypot(other.feet.x - pet.feet.x, other.feet.y - pet.feet.y), `${ms}`).toBeGreaterThan(mine);
        }
      }
    }
    expect(seated).toBeGreaterThan(40 * 3);
    expect(away).toBeLessThan(seated / 10);
  });

  it('a pet keeps to its side of its owner while the party stops again and again around one spot, rather than walking round it', () => {
    // A search stops every few seconds, and its owner's front is off the ground at some of those stops: each pet stays behind then.
    const side = new Map<string, number>(), switches = new Map<string, number>();
    for (let ms = run.startsAtMs; ms < run.startsAtMs + 80 * MIN; ms += 100) {
      const { frame, placed } = picture(ms);
      if (frame.battle) continue;
      for (const pet of placed) {
        const owner = frame.party.find(unit => unit.gladiatorId === pet.gladiatorId)!;
        const place = SEAT_PET_PLACES.find(item => Math.abs(pet.feet.x - owner.feet.x - item.x) < 1e-6 && Math.abs(pet.feet.y - owner.feet.y - item.y) < 1e-6);
        if (!place || place.y === 0) continue;
        if (side.has(pet.pet) && side.get(pet.pet) !== Math.sign(place.y)) switches.set(pet.pet, (switches.get(pet.pet) ?? 0) + 1);
        side.set(pet.pet, Math.sign(place.y));
      }
    }
    expect(side.size).toBe(3);
    // In front of or behind its owner, it changes over only where the ground makes it (at most a few times in the 80 minutes).
    for (const pet of PETS) expect(switches.get(pet) ?? 0, pet).toBeLessThanOrEqual(8);
  });

  it('its first place is in front of its owner, then behind; nearer where the ground needs it; on its owner\'s feet last', () => {
    expect(SEAT_PET_PLACES).toEqual([18, 12, -18, -12, 6, -6, 0].map(y => ({ x: 0, y })));
  });

  it('in a room\'s fight each pet waits at its own spot at the side, beside the party on screen, clear of every fighter, in seat order', () => {
    const room = run.timeline.stages.find(stage => stage.kind === 'room')!;
    // From the start of the run, so each pet is where it would be by then.
    for (let ms = run.startsAtMs; ms < room.startedAtMs; ms += 5_000) picture(ms);
    const { frame, trail, placed } = picture(room.startedAtMs + 6_000);
    expect(frame.battle?.ordinal).toBe(1);
    const { ground, sides } = dungeonPetGround(journey);
    const spots = dungeonFightSpots(dungeonEnemyGroups(wolf, journey), ground, sides)[0]!;
    const side = sides[0]!;
    // The first pet (by its owner's seat) at the side spot: two tiles or more from both fighters' spots.
    expect(spots[0]).toEqual(side);
    expect(trail).toEqual(side);
    const spot = journey.encounters[0];
    for (const fighter of [spot.gladiator, spot.enemy]) {
      expect(Math.max(Math.abs(Math.floor(side.x) - fighter.x), Math.abs(Math.floor(side.y) - fighter.y))).toBeGreaterThanOrEqual(2);
    }
    // Every pet at its own spot by its owner's seat, waiting, on the pet's ground, apart from the others.
    const bySeat = [...placed].sort((a, b) => members.findIndex(unit => unit.gladiatorId === a.gladiatorId) - members.findIndex(unit => unit.gladiatorId === b.gladiatorId));
    expect(bySeat).toHaveLength(3);
    bySeat.forEach((pet, rank) => {
      const at = worldToScreen(spots[rank].x, spots[rank].y);
      expect(pet.feet.x).toBeCloseTo(at.x, 6);
      expect(pet.feet.y).toBeCloseTo(at.y, 6);
      expect(pet.action).toBe('idle');
      const tile = screenToWorld(pet.feet.x, pet.feet.y);
      expect(ground(Math.floor(tile.x), Math.floor(tile.y))).toBe(true);
      for (const other of bySeat.slice(0, rank)) expect(Math.hypot(other.feet.x - pet.feet.x, other.feet.y - pet.feet.y)).toBeGreaterThanOrEqual(12);
    });
    // Beside the party on screen: a tile width or more to the side of the leader, away from the enemies; each next a short step toward
    // the party and further from the viewer, never further out than the first, so a view that shows the first shows them all.
    const leader = frame.party.find(unit => unit.gladiatorId === members[0].gladiatorId)!;
    const first = worldToScreen(side.x, side.y);
    const enemyX = frame.enemies.reduce((sum, unit) => sum + unit.feet.x, 0) / frame.enemies.length;
    expect(Math.abs(first.x - leader.feet.x)).toBeGreaterThanOrEqual(40);
    expect(Math.sign(first.x - leader.feet.x)).toBe(-Math.sign(enemyX - leader.feet.x));
    for (const [rank, pet] of bySeat.entries()) {
      expect(Math.abs(pet.feet.x - leader.feet.x)).toBeLessThanOrEqual(Math.abs(first.x - leader.feet.x));
      if (rank) expect(pet.feet.y).toBeLessThan(bySeat[rank - 1].feet.y);
    }
    // Clear of every fighter.
    for (const pet of placed) for (const unit of [...frame.party, ...frame.enemies]) {
      expect(Math.hypot(pet.feet.x - unit.feet.x, pet.feet.y - unit.feet.y), `${pet.pet} and ${unit.name}`).toBeGreaterThan(20);
    }
  });

  it('every fight of every dungeon has a spot for each of three pets, on the pet\'s ground, clear of its fighters', async () => {
    const { CATALOG_V2 } = await import('@domain/catalog-v2');
    for (const dungeon of Object.values(CATALOG_V2.dungeons)) {
      const map = dungeonJourney(manifest.maps.find(item => item.id === dungeon.map)!);
      const groups = dungeonEnemyGroups(dungeon, map);
      const { ground, sides } = dungeonPetGround(map);
      dungeonFightSpots(groups, ground, sides).forEach((spots, i) => {
        expect(spots, `${dungeon.id} fight ${i + 1}`).toHaveLength(3);
        for (const spot of spots!) {
          expect(ground(Math.floor(spot.x), Math.floor(spot.y))).toBe(true);
          const at = worldToScreen(spot.x, spot.y);
          for (const enemy of groups[i].units) expect(Math.hypot(enemy.feet.x - at.x, enemy.feet.y - at.y)).toBeGreaterThan(24);
        }
      });
    }
  });

  it('draws only the pets of members whose trip row says it came along, and none before the run', () => {
    const one = new Map([...looks].slice(1, 2));
    expect(picture(run.startsAtMs + 10 * MIN, one).placed.map(pet => pet.pet)).toEqual(['owl']);
    expect(picture(run.startsAtMs + 10 * MIN, new Map()).placed).toEqual([]);
    expect(picture(run.startsAtMs - MIN).placed).toEqual([]);
  });
});
