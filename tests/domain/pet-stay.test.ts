// Patch 2.0.7 Task 10 (spec "In camp"; Avi: "pets in the camp should disappear, the only pets are those players owns"): the pets a camp
// draws, and where a pet that stayed in camp while its owner is out strolls, by the campfire and the tents, the same for every viewer.
import { describe, expect, it, vi } from 'vitest';
import type { PublicActor } from '@contracts/reads';
import type { PetId } from '@domain/pets';
import { loadAssetManifest, type TilePoint } from '@/game/assets';
import { keepClearTiles, npcPostTiles, planNpcPosition } from '@/game/npcs';
import type { Placement } from '@/game/actors';
import { CAMP_PET_CAP, campPets, PET_LOOK_OUT_MS, petStayPose, petStayRoutine, petStays, petWalkBack, petWalkBackPose, petWalkToward, stayingSlot } from '@/game/pet-stay';
import { facingFor, findPath, gridFromMap, pathLength, pointAlong } from '@/game/paths';
import type { PetPose } from '@/game/pets';
import { petPose } from '@/game/pets';
import { createSceneBridge } from '@/game/bridge';
import { createCampScene } from '@/game/camp-scene';
import { CampLifeScene } from '@/game/camp-life-scene';
import { worldToScreen } from '@/game/iso';
import { drawSlices } from '@/game/depth';
import { withOwnerLooks } from '@/features/character/looks';
import { ownerLooksOf } from '@/lib/api/looks';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { STROLL_TILES_PER_SECOND } from '@/game/stroll';
import { SLOT_MS } from '@/game/lighting';

// The real search, counted: a pet walking to its owner must not search its way at every frame.
vi.mock('@/game/paths', async importOriginal => {
  const real = await importOriginal<typeof import('@/game/paths')>();
  return { ...real, findPath: vi.fn(real.findPath) };
});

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

  it('draws at most 40 pets, your own always among them, and places them in owner id order whoever is watching', () => {
    const actors = Array.from({ length: 60 }, (_, i) => actor(i, 'training', pet(i % 2 ? 'owl' : 'camp-dog')));
    const own = id(59), all = placed(actors.map(a => a.gladiatorId));
    const drawn = campPets(actors, all, own);
    expect(CAMP_PET_CAP).toBe(40);
    expect(drawn).toHaveLength(40);
    // Chosen with your own first (the last id here), then in id order: the pets every viewer draws are placed in the same order.
    expect(drawn.map(p => p.gladiatorId)).toEqual([...actors.slice(0, 39).map(a => a.gladiatorId), own]);
    expect(drawn.at(-1)).toMatchObject({ gladiatorId: own, ownerName: 'G59', pet: 'owl', stays: false });
    // A visitor (no own gladiator) sees the first 40 by id.
    expect(campPets(actors, all, null).map(p => p.gladiatorId)).toEqual(actors.slice(0, 40).map(a => a.gladiatorId));
    // Two viewers whose pets are both among the 40 get the same pets in the same order.
    const few = actors.slice(0, 30);
    expect(campPets(few, all, id(20))).toEqual(campPets(few, all, id(3)));
    expect(campPets(few, all, id(20))).toEqual(campPets(few, all, null));
  });

  it('puts two pets that want the same tile in the same places for every viewer (fix round 1, finding 4)', () => {
    // Two owners two tiles apart face each other: each one's pet wants the tile between them. The scene places the pets one by one in
    // campPets' order, each avoiding the people and the pets placed before it (camp-scene.ts updatePets); this follows the same steps.
    const field = { ...camp, width: 8, height: 6, walkable: Array(6).fill('11111111'), props: [] };
    const owner = (gladiatorId: string, x: number, facing: 'se' | 'nw'): Placement => ({ gladiatorId, x, y: 2, facing, action: 'idle', zone: 'merchants',
      stationId: null, routine: { gladiatorId, slotIndex: 0, kind: 'idle', zone: 'merchants', variant: 'browse', offsetMs: 0, tint: { skin: 0, cloth: 0, hair: 0 },
        layers: [], sleepLayers: [], dyes: {}, idle: 'stalls' } });
    const owners = new Map([[id(1), owner(id(1), 2, 'nw')], [id(2), owner(id(2), 4, 'se')]]);
    const actors = [actor(1, 'camp', pet('camp-dog')), actor(2, 'camp', pet('tabby-cat'))];
    const tiles = (viewer: string | null) => {
      const occupiedPets: TilePoint[] = [], shown: Record<string, string> = {};
      for (const drawn of campPets(actors, () => true, viewer)) {
        const self = owners.get(drawn.gladiatorId)!;
        const people = [...owners.values()].filter(other => other !== self).map(other => ({ x: other.x + 0.5, y: other.y + 0.5 }));
        const pose = petPose({ ...self, position: { x: self.x + 0.5, y: self.y + 0.5 }, occupied: people.concat(occupiedPets) }, field, 0);
        if (!pose) continue;
        occupiedPets.push(pose);
        shown[drawn.gladiatorId] = `${pose.x},${pose.y}`;
      }
      return shown;
    };
    // Each alone would stand between them.
    const tileOf = (point: TilePoint) => key({ x: Math.floor(point.x), y: Math.floor(point.y) });
    for (const [gid, self] of owners) expect(tileOf(petPose({ ...self, occupied: [] }, field, 0)!), gid).toBe('3,2');
    expect(tiles(null)[id(1)]).toBe('3.5,2.5');
    expect(tiles(id(2))).toEqual(tiles(null));
    expect(tiles(id(1))).toEqual(tiles(null));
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
    const before = campPets([started], () => false, null), after = campPets([later], () => false, null);
    expect(after).toEqual(before);
    expect(before).toHaveLength(1);
    // A world that has the owner back in camp (placed) while it still says the pet stayed draws the pet once, beside its owner.
    const back = campPets([{ ...started, location: 'training' }], () => true, null);
    expect(back).toEqual([{ gladiatorId: id(1), ownerName: 'G1', pet: 'tabby-cat', coat: 'sorrel', stays: false }]);
    // A pet that came along is on the trail (Task 11), not in camp.
    expect(campPets([actor(1, 'expedition:woodland', pet('tabby-cat', { petCoat: 'sorrel' }))], () => false, null)).toEqual([]);
  });

  it('shows the owner\'s own camp the pet, coat and stop the trip started with, while the owner changes them mid-trip (Review Focus 1)', () => {
    // Dara (id 1) left Pepper, a sorrel tabby, in camp; two later owners left theirs too. Mid-trip Dara gives Pepper the ink coat, then
    // wears the owl. Dara's own camp lays its owner's current looks over the public world (withOwnerLooks): while Dara is away it must
    // draw what everyone else draws, the trip's pet in the trip's coat at the trip's stops, and every other staying pet where it was.
    const raw = { banner: 'none', pet: 'tabby-cat', owned: ['tabby-cat', 'owl', 'coat:tabby-cat:sorrel', 'coat:tabby-cat:ink'], bagSlotsBought: 0,
      pets: { 'tabby-cat': { name: 'Pepper', lines: [], coat: 'sorrel' } } };
    const startsAtMs = slot * SLOT_MS;
    const world = { ...worldFixture, actors: [
      actor(1, 'expedition:woodland', pet('tabby-cat', { petCoat: 'sorrel', petInCamp: true }), { startsAtMs }),
      actor(2, 'dungeon:ashvault-foundry', pet('owl', { petInCamp: true }), { startsAtMs }),
      actor(3, 'raid', pet('camp-dog', { petInCamp: true }), { startsAtMs }),
    ] };
    const owner = (looks: Record<string, unknown>) => ({ ...ownerFixture, gladiatorId: id(1), name: 'G1', looks: ownerLooksOf({ ...raw, ...looks }) });
    const taken = npcPostTiles();
    /** What a camp draws for a viewer, as the scene does it: the pets (own first) and the staying pets' rounds (planStays). */
    const drawn = (shown: typeof world, ownId: string | null) => {
      const staying = campPets(shown.actors, () => false, null, Infinity).filter(p => p.stays);
      const slots = staying.map(p => ({ gladiatorId: p.gladiatorId, slotIndex: stayingSlot(shown.actors.find(a => a.gladiatorId === p.gladiatorId)!, slot) }));
      const rounds = petStays(camp, slots, taken);
      return { pets: campPets(shown.actors, () => false, ownId).sort((a, b) => (a.gladiatorId < b.gladiatorId ? -1 : 1)),
        stops: Object.fromEntries([...rounds].map(([gid, routine]) => [gid, stopsOf(routine)])) };
    };
    const everyone = drawn(world, id(2));
    expect(everyone.pets.map(p => [p.pet, p.coat, p.stays])).toEqual([['tabby-cat', 'sorrel', true], ['owl', null, true], ['camp-dog', null, true]]);
    expect(Object.keys(everyone.stops)).toHaveLength(3);
    const ink = owner({ pets: { 'tabby-cat': { name: 'Pepper', lines: [], coat: 'ink' } } });
    const owl = owner({ pet: 'owl' });
    const comesAlong = owner({ petStays: false, pets: { 'tabby-cat': { name: 'Pepper', lines: [], coat: null } } });
    for (const [why, changed] of [['another coat', ink], ['another pet', owl], ['Comes along, in its own colors', comesAlong]] as const) {
      const shown = withOwnerLooks(world, changed)!;
      expect.soft(shown.actors[0].looks, why).toEqual(world.actors[0].looks);
      expect.soft(drawn(shown, id(1)), why).toEqual(everyone);
    }
    // A pet or coat the account no longer owns goes at once, as everyone's world has it after the refund's re-projection (SQL40/SQL74).
    expect(withOwnerLooks(world, owner({ owned: ['tabby-cat', 'owl'] }))!.actors[0].looks).toEqual({ banner: null, pet: 'tabby-cat', petInCamp: true });
    expect(withOwnerLooks(world, owner({ pet: 'owl', owned: ['owl'] }))!.actors[0].looks).toEqual({ banner: null, pet: null });
    // The banner and skin still show at once mid-trip: only the pet waits for the trip to end.
    const bannered = { ...ownerFixture, gladiatorId: id(1), looks: ownerLooksOf({ ...raw, banner: 'supporter', owned: [...raw.owned, 'supporter-banner'] }) };
    expect(withOwnerLooks(world, bannered)!.actors[0].looks).toEqual({ ...world.actors[0].looks, banner: 'supporter' });
    // Back in camp, the owner's camp shows the new choices at once (Task 9's save), before the public world catches up.
    const home = { ...world, actors: [{ ...world.actors[0], location: 'training' as const, startsAtMs: null, looks: pet('tabby-cat', { petCoat: 'sorrel' }) },
      ...world.actors.slice(1)] };
    expect(withOwnerLooks(home, ink)!.actors[0].looks).toEqual({ banner: null, pet: 'tabby-cat', petCoat: 'ink' });
    expect(withOwnerLooks(home, owl)!.actors[0].looks).toEqual({ banner: null, pet: 'owl' });
    // Resting at home is not a trip: the owner's own choices show.
    const resting = { ...world, actors: [{ ...world.actors[0], resting: true }, ...world.actors.slice(1)] };
    expect(withOwnerLooks(resting, owl)!.actors[0].looks).toEqual({ banner: null, pet: 'owl' });
  });
});

/**
 * Phaser stand-in for the scene's own `applyWorld` and `tick`: every game object takes any call and answers 0 where a number is read.
 * Only the drawn positions matter here, and the scene's `debug()` reports those from its own state.
 */
function stub(known: Record<string, unknown> = {}): any {
  const made = new Map<PropertyKey, unknown>(Object.entries(known));
  const self: any = new Proxy(function () {}, {
    get: (_t, p) => {
      if (p === Symbol.toPrimitive) return () => 0;
      if (p === Symbol.iterator || p === 'then') return undefined;
      if (!made.has(p)) made.set(p, stub());
      return made.get(p);
    },
    set: (_t, p, value) => { made.set(p, value); return true; },
    apply: () => self,
    construct: () => self,
  });
  return self;
}

/** A camp scene on the stand-in, with a clock the test moves; `frame` draws one frame at `ms` after the start. */
function liveCamp(actors: readonly PublicActor[]) {
  let now = slot * SLOT_MS + 60_000;
  const start = now;
  const P = stub({ Scene: class { constructor(_config: unknown) {} }, Loader: { Events: {} }, Geom: stub({ Rectangle: Object.assign(class {}, { Contains: () => false }) }) });
  const world = { ...worldFixture, slotIndex: slot, actors: [...actors] };
  const { scene, handle } = createCampScene(P as unknown as typeof import('phaser'), { manifest, atlasData: {}, assetBase: '/assets/', world,
    bridge: createSceneBridge(), now: () => now, onReady() {}, onError(_kind, message) { throw new Error(message); } });
  const sprite = () => stub({ texture: stub({ key: 'pets' }), frame: stub({ name: 'frame' }) });
  const cam = stub({ zoom: 1, width: 1280, height: 720, worldView: { x: -1e6, y: -1e6, width: 2e6, height: 2e6, right: 1e6, bottom: 1e6 } });
  Object.assign(scene, { add: stub({ sprite }), cameras: { main: cam }, textures: stub({ exists: () => true }), input: stub(), game: stub(), load: stub(), cache: stub(),
    // The fox reads its tree's pixels off a canvas; no part of this.
    updateFox() {} });
  const live = scene as unknown as { applyWorld(next: unknown): void; tick(now: number, delta: number): void };
  live.applyWorld(world);
  return {
    world,
    frame(ms: number) { now = start + ms; live.tick(now, 16); return handle.debug(); },
    next(next: readonly PublicActor[]) { live.applyWorld({ ...world, actors: [...next] }); },
    /** Runs the scene's own `create`, with `opaqueAt` standing in for the atlases' pixels. */
    build(opaqueAt: (frame: string, atlas: string) => boolean) {
      Object.assign(scene, { events: stub(), scale: stub(), tweens: stub(), time: stub(), renderer: stub(),
        opaqueAt: (frame: string, _x: number, _y: number, from = camp.propsAtlas) => opaqueAt(frame, from) });
      (scene as unknown as { create(): void }).create();
    },
    dispose: () => handle.dispose(),
  };
}

describe('a pet whose owner sets off (2.0.8 Task 11)', () => {
  it('a pet walks beside its owner to the gate', () => {
    const home = [actor(1, 'training', pet('winged-cat')), actor(2, 'training', pet('tabby-cat', { petInCamp: true }))];
    const trip = { activityId: 'trip', activityStatus: 'active' as const, startsAtMs: slot * SLOT_MS, endsAtMs: (slot + 1) * SLOT_MS };
    const [along, stays] = [id(1), id(2)];
    // The camp asks only whether the page is hidden.
    vi.stubGlobal('document', { hidden: false });
    const scene = liveCamp(home);
    const at = (state: ReturnType<typeof scene.frame>, owner: string) => ({
      owner: state.actors.find(a => a.id === owner), pet: state.pets.find(p => p.ownerId === owner),
    });
    expect(scene.frame(0).pets.map(p => p.ownerId).sort()).toEqual([along, stays]);
    scene.next(home.map(a => ({ ...a, location: 'expedition:woodland' as const, ...trip })));

    // While each owner's walk to the gate is drawn, its pet walks beside it, whatever it is set to do on the trip.
    const beside = new Map([[along, 0], [stays, 0]]);
    let state = scene.frame(0);
    for (let ms = 0; state.actors.some(a => a.kind === 'player') && ms < 120_000; ms += 250) {
      state = scene.frame(ms);
      for (const owner of [along, stays]) {
        const drawn = at(state, owner);
        if (!drawn.owner) continue;
        expect(drawn.owner.walking, `${owner} at ${ms}`).toBe(true);
        expect(drawn.pet, `${owner}'s pet at ${ms}`).toMatchObject({ stays: false });
        expect(Math.hypot(drawn.pet!.x - drawn.owner.x, drawn.pet!.y - drawn.owner.y), `${owner} at ${ms}`).toBeLessThanOrEqual(2);
        beside.set(owner, beside.get(owner)! + 1);
      }
    }
    for (const frames of beside.values()) expect(frames).toBeGreaterThan(4);

    // Both owners are out: the pet that comes along went with them, and the one that stays in camp starts its stroll.
    state = scene.frame(120_000);
    expect(state.actors.filter(a => a.kind === 'player')).toEqual([]);
    expect(state.pets.map(p => [p.ownerId, p.stays])).toEqual([[stays, true]]);
    scene.dispose();
    vi.unstubAllGlobals();
  });
});

describe('a pet left in camp walks back from the gate (2.0.9)', () => {
  const gate = camp.zones.flatMap(zone => zone.stations).find(station => station.kind === 'gate')!;
  /** Where a pet that trailed its owner out stands: 0.6 tiles short of the gate on the way from `start`, facing it. */
  const atGate = (start: TilePoint) => {
    const path = findPath(gridFromMap(camp), start, gate)!;
    const at = pointAlong(path, pathLength(path) - 0.6);
    return { from: { x: at.x, y: at.y }, facing: facingFor(at.dx, at.dy) };
  };
  const plan = (i: number, startedAtMs: number) => {
    const routine = petStayRoutine(camp, id(i), slot, npcPostTiles());
    const input = { routine, map: camp, ...atGate(stopsOf(routine)[0]), startedAtMs };
    return { routine, input, walk: petWalkBack(input) };
  };
  const apart = (a: TilePoint, b: TilePoint) => Math.hypot(a.x - b.x, a.y - b.y);

  it('the walk-back looks out, walks and hands over to the round without a jump', () => {
    for (let i = 0; i < 40; i += 1) {
      const start = slot * SLOT_MS + 1_000 + i * 7_919;
      const { routine, input, walk } = plan(i, start);
      let last = input.from, handOverMs: number | null = null, walked = false;
      for (let now = start; handOverMs === null || now <= handOverMs + 2_000; now += 50) {
        expect(now - start, `${id(i)} hands over`).toBeLessThan(600_000);
        const back = petWalkBackPose(walk, routine, camp, now, false);
        if (back === null) handOverMs ??= now;
        else expect(handOverMs, 'once the round has it, it keeps it').toBeNull();
        const pose = back ?? petStayPose(routine, camp, now, false);
        walked ||= back?.action === 'walk';
        expect(apart(pose, last), `${id(i)} at ${now - start} ms`).toBeLessThanOrEqual(STROLL_TILES_PER_SECOND * 0.05 + 1e-6);
        if (handOverMs === now) expect(apart(last, petStayPose(routine, camp, now, false))).toBeLessThanOrEqual(1);
        last = pose;
      }
      expect(walked).toBe(true);
    }
  });

  it('it looks out for a second facing the gate', () => {
    const start = slot * SLOT_MS + 90_000;
    const { routine, input, walk } = plan(3, start);
    expect(PET_LOOK_OUT_MS).toBe(1_000);
    expect(walk.lookUntilMs).toBe(start + 1_000);
    for (const after of [0, 500, 999]) {
      expect(petWalkBackPose(walk, routine, camp, start + after, false)).toEqual({ ...input.from, dir: input.facing, action: 'idle' });
    }
    expect(petWalkBackPose(walk, routine, camp, start + 1_100, false)).toMatchObject({ action: 'walk' });
  });

  it('the same input gives the same walk', () => {
    const start = slot * SLOT_MS + 90_000;
    const { input, walk } = plan(5, start);
    expect(petWalkBack({ ...input })).toEqual(walk);
  });

  it('reduced motion goes straight to the round', () => {
    const start = slot * SLOT_MS + 90_000;
    const { routine, walk } = plan(5, start);
    for (const after of [0, 500, 5_000]) expect(petWalkBackPose(walk, routine, camp, start + after, true)).toBeNull();
  });

  const trip = { activityId: 'trip', activityStatus: 'active' as const, startsAtMs: slot * SLOT_MS, endsAtMs: (slot + 1) * SLOT_MS };
  const home = [actor(1, 'training', pet('tabby-cat', { petInCamp: true }))];
  const away = home.map(a => ({ ...a, location: 'expedition:woodland' as const, ...trip }));
  const STEP_MS = 100;
  type Scene = ReturnType<typeof liveCamp>;
  /**
   * Frames every `STEP_MS` from `from` until `done`, going on from where the pet last stood: it is drawn once in every one and never moves
   * more than a tile. Only between two spots both beside its owner may it hop up to two, as a following pet does when its owner sets off
   * or arrives (2.0.7; 1.97 tiles at most as measured).
   */
  function watch(scene: Scene, from: number, done: (state: ReturnType<Scene['frame']>, ms: number) => boolean, before: { x: number; y: number } | null = null) {
    let last = before, ms = from;
    const seen = [];
    for (;; ms += STEP_MS) {
      expect(ms - from, 'it ends').toBeLessThan(180_000);
      const state = scene.frame(ms);
      const mine = state.pets.filter(p => p.ownerId === id(1));
      expect(mine, `drawn once at ${ms}`).toHaveLength(1);
      const [drawn] = mine, owner = state.actors.find(a => a.id === id(1)) ?? null;
      const beside = !!owner && !!last && apart(last, owner) <= 2 && apart(drawn, owner) <= 2;
      if (last) expect(apart(drawn, last), `step at ${ms}`).toBeLessThanOrEqual(beside ? 2 : 1);
      last = drawn;
      seen.push({ ms, ...drawn, owner });
      if (done(state, ms)) return seen;
    }
  }
  const ownerGone = (state: ReturnType<Scene['frame']>) => !state.actors.some(a => a.id === id(1));
  const beside = (state: ReturnType<Scene['frame']>) => {
    const owner = state.actors.find(a => a.id === id(1));
    return !!owner && !owner.walking && apart(owner, state.pets[0]) <= 2;
  };

  /** A camp where the owner has walked out and the pet is `forMs` into being left there. */
  function left(forMs: number) {
    vi.stubGlobal('document', { hidden: false });
    const scene = liveCamp(home);
    scene.frame(0);
    scene.next(away);
    let gone: number | null = null;
    const seen = watch(scene, 0, (state, ms) => { if (ownerGone(state)) gone ??= ms; return gone !== null && ms >= gone + forMs; });
    return { scene, seen, gone: gone!, now: seen.at(-1)!.ms, pet: seen.at(-1)! };
  }

  it('in the camp the pet follows to the gate, looks out and walks back to its round', () => {
    const { scene, seen, gone, now } = left(90_000);
    const out = seen.filter(s => s.ms >= gone && s.ms < gone + PET_LOOK_OUT_MS);
    expect(out.map(s => [s.stays, s.action])).toEqual(out.map(() => [true, 'idle']));
    expect(new Set(out.map(s => `${s.x},${s.y}`)).size).toBe(1);
    expect(apart(out[0], { x: gate.x + 0.5, y: gate.y + 0.5 })).toBeLessThanOrEqual(2);
    expect(seen.find(s => s.ms === gone + PET_LOOK_OUT_MS + STEP_MS)).toMatchObject({ action: 'walk' });
    // A viewer who loads mid-trip sees it on its round, where this one's walk has brought it.
    const late = liveCamp(away);
    const theirs = late.frame(now).pets[0], mine = seen.at(-1)!;
    expect({ x: mine.x, y: mine.y }).toEqual({ x: theirs.x, y: theirs.y });
    late.dispose();
    scene.dispose();
    vi.unstubAllGlobals();
  });

  const open = { ...camp, width: 20, height: 20, walkable: Array(20).fill('1'.repeat(20)), props: [] };
  const standing = (x: number, y: number): PetPose => ({ x, y, dir: 'se', action: 'idle' });

  it('walking to its owner it reaches a spot off a tile\'s middle, never getting farther from it', () => {
    for (const to of [{ x: 6.8, y: 5.9 }, { x: 6.1, y: 6.8 }, { x: 4.2, y: 5.9 }, { x: 5.9, y: 4.1 }, { x: 9.8, y: 7.2 }]) {
      let pose = standing(5.5, 5.5), frames = 0;
      const way = { via: [] };
      for (; frames < 2_000; frames += 1) {
        const on = petWalkToward(open, pose, to, 0.02, way);
        if (!on) break;
        expect(apart(on, to), `to ${to.x},${to.y} at frame ${frames}`).toBeLessThanOrEqual(apart(pose, to) + 1e-9);
        pose = on;
      }
      expect(frames, `arrives at ${to.x},${to.y}`).toBeLessThan(400);
      expect(apart(pose, to)).toBeLessThanOrEqual(0.02 + 1e-9);
    }
  });

  it('walking to its owner it searches its way again only when the owner reaches another tile', () => {
    vi.mocked(findPath).mockClear();
    let pose = standing(5.5, 5.5);
    const way = { via: [] };
    const step = (to: TilePoint) => { pose = petWalkToward(open, pose, to, 0.02, way) ?? pose; };
    // The owner's spot moves about inside one tile.
    for (let frame = 0; frame < 100; frame += 1) step({ x: 12.1 + frame * 0.008, y: 5.9 - frame * 0.008 });
    expect(findPath).toHaveBeenCalledTimes(1);
    for (let frame = 0; frame < 100; frame += 1) step({ x: 13.4, y: 5.5 });
    expect(findPath).toHaveBeenCalledTimes(2);
    // A new search never takes it back to a tile behind it.
    for (const to of [{ x: 14.5, y: 5.5 }, { x: 15.5, y: 6.5 }, { x: 16.5, y: 5.5 }]) {
      const before = pose.x;
      step(to);
      expect(pose.x, `toward ${to.x},${to.y}`).toBeGreaterThan(before);
    }
  });

  it('the camp keeps a returning pet\'s way from frame to frame', () => {
    const { scene, now, pet: there } = left(90_000);
    scene.next(home);
    vi.mocked(findPath).mockClear();
    const seen = watch(scene, now, beside, there);
    expect(seen.length).toBeGreaterThan(100);
    // One search a tile the owner reaches, not one a frame.
    expect(vi.mocked(findPath).mock.calls.length * 3).toBeLessThan(seen.length);
    scene.dispose();
    vi.unstubAllGlobals();
  });

  it('goes on from where it is when others leaving plan the rounds again', () => {
    vi.stubGlobal('document', { hidden: false });
    // Two owners whose ids come just before this one's: once they leave their pets in camp too, their rounds take one of this pet's stops.
    const others = Array.from({ length: 2 }, (_, i) => actor(i - 2, 'training', pet('camp-dog', { petInCamp: true })));
    const othersAway = others.map(a => ({ ...a, location: 'expedition:woodland' as const, ...trip }));
    const scene = liveCamp([...home, ...others]);
    scene.frame(0);
    scene.next([...away, ...others]);
    let gone: number | null = null;
    const first = watch(scene, 0, (state, ms) => { if (ownerGone(state)) gone ??= ms; return gone !== null && ms >= gone + 8_000; });
    scene.next([...away, ...othersAway]);
    const from = first.at(-1)!.ms + STEP_MS;
    const then = watch(scene, from, (_state, ms) => ms >= from + 90_000, first.at(-1)!);
    // It does not stop to look out again.
    expect(then[0]).toMatchObject({ stays: true, action: 'walk' });
    const late = liveCamp([...away, ...othersAway]);
    const theirs = late.frame(then.at(-1)!.ms).pets.find(p => p.ownerId === id(1))!;
    expect({ x: then.at(-1)!.x, y: then.at(-1)!.y }).toEqual({ x: theirs.x, y: theirs.y });
    late.dispose();
    scene.dispose();
    vi.unstubAllGlobals();
  });

  it('the owner walking back in', () => {
    // R9: the pet has long been on its round when the owner returns through the gate.
    const { scene, now, pet: there } = left(90_000);
    scene.next(home);
    const seen = watch(scene, now, beside, there);
    expect(seen.at(-1)).toMatchObject({ stays: false });
    scene.dispose();
    vi.unstubAllGlobals();
  });

  it('an owner who turns back while the pet walks back is followed again, without a jump', () => {
    for (const forMs of [500, 8_000]) {
      const { scene, now, pet: there } = left(forMs);
      scene.next(home);
      const seen = watch(scene, now, beside, there);
      expect(seen.every(s => !s.stays)).toBe(true);
      scene.dispose();
      vi.unstubAllGlobals();
    }
  });
});

describe('a pet behind the house entrance (2.0.8 final review)', () => {
  it('is judged from the entrance\'s own frame and atlas, not the camp\'s prop atlas', () => {
    const { prop, atlas } = manifest.homes.entrance;
    expect(atlas).not.toBe(camp.propsAtlas);
    // The camp hands its pets' scene the question "is this spot behind scenery?"; take it from there.
    let occluded: ((x: number, y: number) => boolean) | null = null;
    const update = vi.spyOn(CampLifeScene.prototype, 'update').mockImplementation((...args) => { occluded = args[3]; });
    // Making the camp draws a texture or two on a canvas.
    vi.stubGlobal('document', stub({ hidden: false }));
    const scene = liveCamp([]);
    const asked: string[] = [];
    // As a real atlas would: only the entrance's own frame, read from its own atlas, has pixels here.
    scene.build((frame, from) => {
      if (frame !== prop.frame) return false;
      asked.push(from);
      return from === atlas;
    });
    scene.frame(0);
    // A spot just behind one of the house's drawn slices (screen space, as the scene places them).
    const at = worldToScreen(prop.x, prop.y), slice = drawSlices(prop, manifest.atlases[atlas].frames[prop.frame])[0];
    const hidden = occluded!(at.x + slice.left + slice.width / 2, at.y + slice.depthOffset - 1);
    expect(asked).toEqual([atlas]);
    expect(hidden).toBe(true);
    update.mockRestore();
    scene.dispose();
    vi.unstubAllGlobals();
  });
});
