// Patch 2.0.7 Task 10 (spec "In camp"; Avi: "pets in the camp should disappear, the only pets are those players owns"): the pets a camp
// draws, and where a pet that stayed in camp while its owner is out strolls, by the campfire and the tents, the same for every viewer.
import { describe, expect, it } from 'vitest';
import type { PublicActor } from '@contracts/reads';
import type { PetId } from '@domain/pets';
import { loadAssetManifest, type TilePoint } from '@/game/assets';
import { keepClearTiles, npcPostTiles, planNpcPosition } from '@/game/npcs';
import { CAMP_PET_CAP, campPets, petStayPose, petStayRoutine, petStays } from '@/game/pet-stay';
import { STROLL_TILES_PER_SECOND } from '@/game/stroll';
import { SLOT_MS } from '@/game/lighting';

const manifest = loadAssetManifest();
const camp = manifest.maps.find(map => map.id === 'camp')!;
const key = ({ x, y }: TilePoint) => `${x},${y}`;
const id = (i: number) => `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`;
const slot = 373_248;

/** Doors nobody may stand in: each hall's doorstep (the row in front of it, south-west), the camp gate's stations and the house's front. */
const doors = new Set<string>([
  ...camp.props.filter(p => /^hall-/.test(p.frame)).flatMap(p => Array.from({ length: p.w }, (_, dx) => key({ x: p.x + dx, y: p.y + p.d }))),
  ...camp.zones.flatMap(zone => zone.stations).filter(s => s.kind === 'gate').map(key),
  ...(() => { const h = manifest.homes.entrance.prop; return Array.from({ length: h.w + 2 }, (_, dx) => key({ x: h.x - 1 + dx, y: h.y + h.d })); })(),
]);
const fire = camp.props.find(p => /^campfire\//.test(p.frame))!;
const tents = camp.props.filter(p => /^pavilion/.test(p.frame));
const nearFire = (t: TilePoint) => Math.hypot(t.x - fire.x, t.y - fire.y) <= 3.5;
const nearTent = (t: TilePoint) => tents.some(p => Math.max(Math.max(p.x - t.x, 0, t.x - (p.x + p.w - 1)), Math.max(p.y - t.y, 0, t.y - (p.y + p.d - 1))) <= 2);
/** Tiles a stop must never take: everyone's spots, beds and seats, the Arena, the gate road and the NPC posts (as the strollers'). */
const kept = keepClearTiles(camp, { npcId: 'pet', periodMs: 1, steps: [] });
const stopsOf = (routine: ReturnType<typeof petStayRoutine>) => [...new Map(routine.steps.map(s => [key(s), { x: s.x, y: s.y }])).values()];

function actor(i: number, location: PublicActor['location'], looks?: PublicActor['looks'], extra: Partial<PublicActor> = {}): PublicActor {
  return { gladiatorId: id(i), name: `G${i}`, classId: 'duelist', equipmentSilhouettes: [], appearance: null, league: 'bronze', level: 1,
    phase: 'morning', location, activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null, visibleStage: null, resting: false,
    ...(looks ? { looks } : {}), ...extra };
}
const pet = (p: PetId, more: Partial<NonNullable<PublicActor['looks']>> = {}) => ({ banner: null, pet: p, ...more });

describe('a pet that stays in camp (2.0.7)', () => {
  it('stops by the campfire and the tents, never on a blocked, taken or door tile', () => {
    const taken = new Set([...npcPostTiles(), '23,36', '25,34', '12,33']);
    for (let i = 0; i < 40; i += 1) {
      const routine = petStayRoutine(camp, id(i), slot + (i % 3), taken);
      const stops = stopsOf(routine);
      expect(stops.length, id(i)).toBeGreaterThanOrEqual(2);
      expect(stops.some(nearFire), `${id(i)} stops by the fire`).toBe(true);
      expect(stops.some(nearTent), `${id(i)} stops by the tents`).toBe(true);
      for (const stop of stops) {
        const tile = key(stop);
        expect(camp.walkable[stop.y][stop.x], tile).toBe('1');
        expect(nearFire(stop) || nearTent(stop), `${tile} is by the fire or the tents`).toBe(true);
        expect(taken.has(tile), `${tile} is taken`).toBe(false);
        expect(doors.has(tile), `${tile} is a door`).toBe(false);
        expect(kept.has(tile), `${tile} is someone's spot`).toBe(false);
      }
      // It walks only where the strollers walk, and it stands only at its stops.
      for (const tile of routine.paths!.flat()) expect(camp.walkable[tile.y][tile.x] === '1' && !kept.has(key(tile)), key(tile)).toBe(true);
      for (const step of routine.steps) {
        const at = planNpcPosition(routine, camp, step.at + 1, STROLL_TILES_PER_SECOND);
        expect({ x: at.x, y: at.y }).toEqual({ x: step.x + 0.5, y: step.y + 0.5 });
      }
    }
  });

  it('is at the same place for every viewer, whatever order the camp lists its pets in', () => {
    const a = petStayRoutine(camp, id(7), slot, new Set(['1,1', ...npcPostTiles()]));
    const b = petStayRoutine(camp, id(7), slot, new Set([...npcPostTiles(), '1,1'].reverse()));
    expect(b).toEqual(a);
    for (let t = 0; t < a.periodMs; t += 2_345) {
      expect(planNpcPosition(b, camp, slot * SLOT_MS + t, STROLL_TILES_PER_SECOND)).toEqual(planNpcPosition(a, camp, slot * SLOT_MS + t, STROLL_TILES_PER_SECOND));
    }
    const pets = [3, 1, 2, 0].map(i => ({ gladiatorId: id(i), slotIndex: slot }));
    const one = petStays(camp, pets, npcPostTiles()), other = petStays(camp, [...pets].reverse(), npcPostTiles());
    expect([...other.keys()].sort()).toEqual([...one.keys()].sort());
    for (const [gladiatorId, routine] of one) expect(other.get(gladiatorId)).toEqual(routine);
    // Two pets never share a stop.
    const all = [...one.values()].flatMap(r => stopsOf(r).map(key));
    expect(new Set(all).size).toBe(all.length);
  });

  it('gives every staying pet of a busy camp a round, sharing stops only once the free ones by the fire and the tents are used up', () => {
    const taken = npcPostTiles();
    const pets = Array.from({ length: 40 }, (_, i) => ({ gladiatorId: id(i), slotIndex: slot }));
    const rounds = petStays(camp, pets, taken);
    expect([...rounds.keys()].sort()).toEqual(pets.map(pet => pet.gladiatorId).sort());
    for (const [gladiatorId, routine] of rounds) {
      const stops = stopsOf(routine);
      expect(stops.length, gladiatorId).toBeGreaterThanOrEqual(2);
      for (const stop of stops) expect(taken.has(key(stop)) || doors.has(key(stop)) || kept.has(key(stop)), key(stop)).toBe(false);
    }
    // The first pets (by owner id) still have stops of their own.
    const first = [...rounds.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, 4).flatMap(([, routine]) => stopsOf(routine).map(key));
    expect(new Set(first).size).toBe(first.length);
  });

  it('rests, sits and walks at the strollers\' pace, and with reduced motion stands at its first stop', () => {
    const routine = petStayRoutine(camp, id(4), slot, npcPostTiles());
    const first = [...routine.steps].sort((p, q) => p.at - q.at)[0];
    const seen = new Set<string>();
    for (let t = 0; t < routine.periodMs; t += 500) {
      const now = slot * SLOT_MS + t;
      expect(petStayPose(routine, camp, now, true)).toEqual({ x: first.x + 0.5, y: first.y + 0.5, dir: first.facing, action: 'idle' });
      seen.add(petStayPose(routine, camp, now, false).action);
    }
    expect([...seen].sort()).toEqual(['idle', 'sit', 'walk']);
    // At its first stop when the slot starts, and a second into a walk it has gone 0.6 tiles.
    expect(petStayPose(routine, camp, slot * SLOT_MS, false)).toMatchObject({ x: first.x + 0.5, y: first.y + 0.5 });
    const step = routine.steps.find(s => s.action === 'tend')!;
    const setOff = slot * SLOT_MS - ((slot * SLOT_MS) % routine.periodMs) + step.at + step.durationMs + (step.at < routine.steps[0].at ? routine.periodMs : 0);
    const walked = petStayPose(routine, camp, setOff + 1_000, false);
    expect(walked.action).toBe('walk');
    expect(Math.hypot(walked.x - (step.x + 0.5), walked.y - (step.y + 0.5))).toBeCloseTo(STROLL_TILES_PER_SECOND, 1);
  });
});

describe('the pets a camp draws (2.0.7)', () => {
  const placed = (ids: readonly string[]) => (gladiatorId: string) => ids.includes(gladiatorId);

  it('draws at most 40 pets, your own first', () => {
    const actors = Array.from({ length: 60 }, (_, i) => actor(i, 'training', pet(i % 2 ? 'owl' : 'camp-dog')));
    const own = id(59);
    const drawn = campPets(actors, placed(actors.map(a => a.gladiatorId)), own);
    expect(CAMP_PET_CAP).toBe(40);
    expect(drawn).toHaveLength(40);
    expect(drawn[0]).toMatchObject({ gladiatorId: own, ownerName: 'G59', pet: 'owl', stays: false });
    expect(drawn.slice(1).map(p => p.gladiatorId)).toEqual(actors.slice(0, 39).map(a => a.gladiatorId));
    // A visitor (no own gladiator) sees the first 40 by id.
    expect(campPets(actors, placed(actors.map(a => a.gladiatorId)), null).map(p => p.gladiatorId)).toEqual(actors.slice(0, 40).map(a => a.gladiatorId));
  });

  it('draws an away owner\'s pet only when it stayed in camp, in its coat; none for an owner resting at home', () => {
    const actors = [
      actor(1, 'expedition:woodland', pet('tabby-cat', { petCoat: 'sorrel', petInCamp: true })),
      actor(2, 'expedition:woodland', pet('winged-cat')),
      actor(3, 'dungeon:ashvault-foundry', pet('owl', { petInCamp: false as unknown as true })),
      actor(4, 'rest', pet('camp-dog', { petInCamp: true }), { resting: true }),
      actor(5, 'training', pet('ember-hound', { petCoat: 'moss' })),
      actor(6, 'training', { banner: null, pet: 'dragon' as PetId }),
      actor(7, 'training'),
    ];
    expect(campPets(actors, placed([id(5), id(6), id(7)]), null)).toEqual([
      { gladiatorId: id(1), ownerName: 'G1', pet: 'tabby-cat', coat: 'sorrel', stays: true },
      { gladiatorId: id(5), ownerName: 'G5', pet: 'ember-hound', coat: 'moss', stays: false },
    ]);
  });

  it('keeps a pet in exactly one place, as the trip started, whatever its owner changes mid-trip (Review Focus 1)', () => {
    // The public actor of a trip carries the pet, coat and "in camp" the trip started with (SQL74's projection): the owner's later
    // choice of Comes along, another coat or another pet reaches only its own read, never the camp.
    const started = actor(1, 'expedition:woodland', pet('tabby-cat', { petCoat: 'sorrel', petInCamp: true }), { startsAtMs: slot * SLOT_MS });
    const later = { ...started, level: 2 };
    const taken = npcPostTiles();
    const before = campPets([started], () => false, null), after = campPets([later], () => false, null);
    expect(after).toEqual(before);
    expect(before).toHaveLength(1);
    expect(petStays(camp, [{ gladiatorId: id(1), slotIndex: slot }], taken)).toEqual(petStays(camp, [{ gladiatorId: id(1), slotIndex: slot }], taken));
    // A world that has the owner back in camp (placed) while it still says the pet stayed draws the pet once, beside its owner.
    const back = campPets([{ ...started, location: 'training' }], () => true, null);
    expect(back).toEqual([{ gladiatorId: id(1), ownerName: 'G1', pet: 'tabby-cat', coat: 'sorrel', stays: false }]);
    // A pet that came along is on the trail (Task 11), not in camp.
    expect(campPets([actor(1, 'expedition:woodland', pet('tabby-cat', { petCoat: 'sorrel' }))], () => false, null)).toEqual([]);
  });
});
