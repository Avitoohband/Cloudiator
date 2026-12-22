// Patch 2.0.3 camp crowd fix (Avi, 2026-12-04: gladiators at the market "drawn on top of the stall roof"; 2026-12-05: "when
// evening and there arena fights, the npcs are crowding around the arena"): a crowd stands on free ground, never behind a
// stall roof, the Arena wall or a tree, and spread out, never on top of each other.
import { describe, expect, it } from 'vitest';
import type { PublicActor } from '@contracts/reads';
import { loadAssetManifest, type TilePoint } from '@/game/assets';
import { IDLE_MIX, idlePlace, layoutCamp, planActorRoutine, type IdlePlace } from '@/game/actors';
import { blockedCrowdTiles, crowdTiles, crowding, hiddenTiles } from '@/game/crowd';
import { tileCentre } from '@/game/iso';
import { npcPostTiles } from '@/game/npcs';
import { facingFor } from '@/game/paths';
import { freeSeats, spectatorSpots } from '@/game/tournament-camp';
import { campOccluders } from '../fixtures/camp-occluders';

const camp = loadAssetManifest().maps.find(map => map.id === 'camp')!;
const key = ({ x, y }: TilePoint) => `${x},${y}`;
/** The tiles the camp scene blocks (`blockedCrowdTiles`), from the shipped art. */
const hidden = blockedCrowdTiles(camp, campOccluders());
const posts = npcPostTiles();
const actor = (i: number, location: PublicActor['location']): PublicActor => ({
  gladiatorId: `00000000-0000-4000-8000-${String(900 + i).padStart(12, '0')}`, name: `G${i}`, classId: 'duelist', equipmentSilhouettes: ['weapon-sword'],
  appearance: null, league: 'bronze', level: 1, phase: 'evening', location, activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null,
  visibleStage: null, resting: false,
});
/** Pairs whose bodies overlap on screen: one tile straight behind the other in the same screen column. */
const overlapping = (spots: TilePoint[]) => spots.flatMap((a, i) => spots.slice(i + 1).filter(b => Math.abs(b.x - a.x) === 1 && b.x - a.x === b.y - a.y).map(b => `${key(a)}/${key(b)}`));

describe('the camp crowd stands on free ground, spread out (2.0.3)', () => {
  it('finds the tiles where a hall roof, the Arena wall or a tree hides a standing gladiator', () => {
    // The Meadow camp (2.0.4): the market's three halls stand where the stalls stood, so the tiles beside and behind them hide.
    for (const t of ['16,4', '16,5', '20,4', '21,4', '20,5', '21,5', '28,4', '28,5']) expect(hidden.has(t), `${t} behind a hall`).toBe(true);
    for (const t of ['22,28', '23,28']) expect(hidden.has(t), `${t} behind the front wall`).toBe(true);
    for (const t of ['21,15', '22,15']) expect(hidden.has(t), `${t} behind the back wall, outside`).toBe(true);
    // Feet on the wall's top edge, behind it: the body shows, but the gladiator seems to stand on it.
    for (const t of ['27,23', '17,11']) expect(hidden.has(t), `${t} with its feet behind the wall`).toBe(true);
    for (const t of ['20,6', '25,5', '22,23', '16,9', '18,22']) expect(hidden.has(t), `${t} is open ground`).toBe(false);
    // No authored spot is blocked: the gate arch (drawn over everyone) crosses only two samples of the Gate Guard's post and
    // departure-0 with its rope and rim, so the gate stays open; the tiles behind its columns are blocked (the test below).
    for (const s of camp.zones.flatMap(zone => zone.stations)) expect(hidden.has(key(s)), s.id).toBe(false);
    expect(crowdTiles(camp).every(t => camp.walkable[t.y][t.x] === '1')).toBe(true);
  });

  it('says how much a spot crowds the people already there', () => {
    const people = new Set(['10,10']);
    for (const t of [{ x: 11, y: 11 }, { x: 9, y: 9 }]) expect(crowding(t, people), key(t)).toBe(2);
    for (const t of [{ x: 11, y: 10 }, { x: 9, y: 10 }, { x: 10, y: 11 }, { x: 10, y: 9 }]) expect(crowding(t, people), key(t)).toBe(1);
    for (const t of [{ x: 11, y: 9 }, { x: 9, y: 11 }, { x: 12, y: 12 }, { x: 12, y: 10 }]) expect(crowding(t, people), key(t)).toBe(0);
  });

  it('puts a crowded market in front of the halls, never behind a roof or on top of another', () => {
    // The Meadow camp (2.0.4): the halls stand in rows 4 to 6 with open ground beside them, where a gladiator may stand in
    // clear view; one in those rows never has a hall in front of it.
    const halls = camp.props.filter(prop => /^hall-/.test(prop.frame));
    const inHall = (x: number, y: number) => halls.some(h => x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.d);
    for (const n of [9, 12, 20, 30]) {
      const { placements } = layoutCamp(Array.from({ length: n }, (_, i) => actor(i, 'camp')), camp, 373_248, { reserved: posts, blocked: hidden });
      // 2.0.6: idle gladiators spread over the camp; the ones who browse still stand in front of the halls.
      expect(placements.size, `${n}`).toBe(n);
      const market = [...placements.values()].filter(p => p.zone === 'merchants');
      for (const p of market) {
        expect(hidden.has(key(p)), `${n}: ${key(p)}`).toBe(false);
        expect(p.y >= 7 || ![[1, 0], [0, 1], [1, 1]].some(([dx, dy]) => inHall(p.x + dx, p.y + dy)), `${n}: ${key(p)} stands in front of or beside the halls`).toBe(true);
      }
      expect(overlapping(market), `${n}`).toEqual([]);
    }
  });

  it('never puts a newcomer on the camp gate, which everyone leaving and arriving walks through', () => {
    const gate = camp.zones.flatMap(zone => zone.stations).find(s => s.kind === 'gate')!;
    for (const n of [4, 12, 30]) {
      const { placements } = layoutCamp(Array.from({ length: n }, (_, i) => actor(i, 'orientation')), camp, 373_248, { reserved: posts, blocked: hidden });
      expect(placements.size, `${n}`).toBe(n);
      for (const p of placements.values()) expect(key(p), `${n}`).not.toBe(key(gate));
    }
  });

  it('never puts a newcomer behind the gate arch\'s columns, which are drawn over everyone (the Meadow camp, 2.0.4)', () => {
    // Final review I2: the foreground arch covers every body and feet sample of a gladiator on (40, 18), (41, 19), (40, 22) and
    // (41, 23), and some of them on the tiles around. Only the authored gate spots under its rope and rim keep their places.
    const arch = campOccluders().filter(o => o.layer === 'foreground');
    expect(arch.map(o => o.id)).toEqual(['gate-arch-meadow@42,21']);
    const stations = new Set(camp.zones.flatMap(zone => zone.stations.map(key)));
    const behindArch = new Set([...hiddenTiles(crowdTiles(camp), arch)].filter(t => !stations.has(t)));
    for (const t of ['40,18', '41,19', '40,22', '41,23', '38,19', '40,19']) expect(behindArch.has(t), `${t} behind the arch`).toBe(true);
    for (const n of [10, 20, 30]) for (const slot of [373_248, 373_249]) {
      const { placements } = layoutCamp(Array.from({ length: n }, (_, i) => actor(i, 'orientation')), camp, slot, { reserved: posts, blocked: hidden });
      expect(placements.size, `${n}`).toBe(n);
      expect([...placements.values()].filter(p => behindArch.has(key(p))).map(key), `${n} newcomers, slot ${slot}`).toEqual([]);
    }
  });

  it('spreads a full Arena evening inside the wall, off the wall and the rings, nobody on top of another', () => {
    for (const n of [10, 22, 40, 50]) {
      const { placements } = layoutCamp(Array.from({ length: n }, (_, i) => actor(i, 'arena')), camp, 373_251, { reserved: posts, blocked: hidden });
      const arena = [...placements.values()];
      expect(arena, `${n}`).toHaveLength(n);
      for (const p of arena) expect(hidden.has(key(p)), `${n}: ${key(p)}`).toBe(false);
      expect(overlapping(arena), `${n}`).toEqual([]);
    }
  });

  it('keeps spectators off the tiles behind the wall and spreads the first ones out', () => {
    const spots = spectatorSpots(camp, [...posts, ...hidden]);
    for (const s of spots) expect(hidden.has(key(s)), key(s)).toBe(false);
    expect(overlapping(spots.slice(0, 30))).toEqual([]);
    // Each spot crowds the earlier ones no more than the one after it: no one stands shoulder to shoulder while a spot apart is free.
    const levels = spots.map((s, i) => crowding(s, new Set(spots.slice(0, i).map(key))));
    expect(levels).toEqual([...levels].sort((a, b) => a - b));
  });

  it('seats no spectator on a spot where an Arena entrant from the full floor stands', () => {
    const spots = spectatorSpots(camp, posts);
    const placements = [{ gladiatorId: 'entrant', x: spots[0].x, y: spots[0].y }, { gladiatorId: 'watcher', x: spots[1].x, y: spots[1].y }];
    // The spectator's own staging spot does not keep a seat from it.
    expect(freeSeats(spots, placements, new Set(['watcher']))).toEqual(spots.slice(1));
    expect(freeSeats(spots, [], new Set())).toEqual(spots);
  });
});

describe('idle gladiators spread over the camp (2.0.6)', () => {
  const ids = Array.from({ length: 2000 }, (_, i) => `00000000-0000-4000-8000-${String(100000 + i).padStart(12, '0')}`);

  it('picks each place at its approved share, steady for an id and slot, changing across slots', () => {
    const count = new Map<IdlePlace, number>();
    for (const id of ids) count.set(idlePlace(id, 373_248), (count.get(idlePlace(id, 373_248)) ?? 0) + 1);
    for (const [place, weight] of IDLE_MIX) expect(Math.abs(((count.get(place) ?? 0) / ids.length) * 100 - weight), place).toBeLessThanOrEqual(3);
    expect(ids.every(id => idlePlace(id, 5) === idlePlace(id, 5))).toBe(true);
    expect(ids.some(id => idlePlace(id, 5) !== idlePlace(id, 6))).toBe(true);
  });

  it('plans each place as a zone and variant, and every other kind with no idle place', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 300; i += 1) {
      const a = actor(i, 'camp');
      const r = planActorRoutine(a, 7);
      const place = idlePlace(a.gladiatorId, 7);
      expect(r.idle).toBe(place);
      if (place === 'dummies') expect([r.zone, r.variant]).toEqual(['training', 'practice']);
      else if (place === 'stalls') expect([r.zone, r.variant]).toEqual(['merchants', 'browse']);
      else if (place === 'stroll') expect([r.zone, r.variant]).toEqual(['rest', 'browse']);
      else { expect(r.zone).toBe('rest'); expect(['sit', 'eat']).toContain(r.variant); seen.add(r.variant!); }
    }
    expect([...seen].sort()).toEqual(['eat', 'sit']);
    expect(planActorRoutine(actor(1, 'orientation'), 7)).toMatchObject({ idle: null, zone: 'expedition-gate' });
    expect(planActorRoutine(actor(1, 'training'), 7).idle).toBeNull();
    expect(planActorRoutine(actor(1, 'rest'), 7).idle).toBeNull();
  });

  it('gives real trainers their stations before idle gladiators', () => {
    const training = camp.zones.find(z => z.id === 'training')!.stations.filter(s => !s.npc);
    const real = Array.from({ length: 6 }, (_, i) => actor(i, 'training'));
    const idle = Array.from({ length: 40 }, (_, i) => actor(100 + i, 'camp'));
    for (const slot of [373_248, 373_249, 373_250]) {
      const { placements } = layoutCamp([...idle, ...real], camp, slot, { reserved: posts, blocked: hidden });
      const stationIds = new Set(training.map(s => s.id));
      const trainers = real.map(a => placements.get(a.gladiatorId)!);
      for (const p of trainers) if (p.routine.variant !== 'spar') expect(p.stationId && stationIds.has(p.stationId), `${slot} ${p.gladiatorId}`).toBeTruthy();
    }
  });

  it('lays out 50 idle gladiators on the Meadow: few at the market, none on a bed, gate or post, none on one tile', () => {
    const beds = new Set(camp.zones.flatMap(z => z.stations).filter(s => s.kind === 'sleep').map(key));
    const gates = new Set(camp.zones.flatMap(z => z.stations).filter(s => s.kind === 'gate').map(key));
    for (const slot of [373_248, 373_249, 373_250]) {
      const { placements, away } = layoutCamp(Array.from({ length: 50 }, (_, i) => actor(i, 'camp')), camp, slot, { reserved: posts, blocked: hidden });
      const all = [...placements.values()];
      expect(all, `${slot}`).toHaveLength(50);
      expect(away).toEqual([]);
      expect(all.filter(p => p.zone === 'merchants').length, `${slot} at the market`).toBeLessThanOrEqual(14);
      for (const p of all) {
        expect(beds.has(key(p)), `${slot} bed ${key(p)}`).toBe(false);
        expect(gates.has(key(p)), `${slot} gate ${key(p)}`).toBe(false);
        expect(posts.has(key(p)), `${slot} post ${key(p)}`).toBe(false);
        expect(hidden.has(key(p)), `${slot} blocked ${key(p)}`).toBe(false);
        expect(p.action, `${slot}`).not.toBe('sleep');
      }
      expect(new Set(all.map(key)).size, `${slot} tiles`).toBe(50);
    }
  });

  const crowd = (n: number, location: PublicActor['location'] = 'camp', from = 0) => Array.from({ length: n }, (_, i) => actor(from + i, location));
  const layout = (actors: PublicActor[], slot: number, previous?: ReturnType<typeof layoutCamp>['placements']) =>
    layoutCamp(actors, camp, slot, { reserved: posts, blocked: hidden, previous }).placements;

  /**
   * Whether the Arena's drawn stonework (the opaque pixels of its wall and gate pieces, from the shipped art) is under a
   * gladiator standing on a tile: under its feet, or anywhere behind its body, 40 px up (someone right in front of the wall).
   */
  const stonework = campOccluders().filter(o => o.id.startsWith('arena-meadow'));
  const onArena = (tile: TilePoint) => {
    const feet = tileCentre(tile.x, tile.y);
    return stonework.some(({ image, alphaAt }) => [0, 8, 16, 24, 32, 40].some(up => [-6, 0, 6].some(dx => {
      const x = Math.floor(feet.x + dx - image.left), y = Math.floor(feet.y - up - image.top);
      return x >= 0 && y >= 0 && x < image.width && y < image.height && alphaAt(x, y) > 0;
    })));
  };
  const spotsOf = (...kinds: string[]) => camp.zones.flatMap(z => z.stations).filter(s => kinds.includes(s.kind));
  const awayFrom = (spots: TilePoint[], p: TilePoint) => Math.min(...spots.map(s => Math.hypot(s.x - p.x, s.y - p.y)));
  const SEATS = spotsOf('sit', 'eat'), DUMMIES = spotsOf('practice'), STALLS = spotsOf('browse');
  /** How far (tiles) from a seat or table, a dummy or a stall's front an idle gladiator settles at most. */
  const CLOSE = 3;

  it('keeps the idle by the fire and tables, the dummies and the stalls, nobody on or against the Arena wall', () => {
    expect(stonework).toHaveLength(18);
    expect([onArena({ x: 24, y: 30 }), onArena({ x: 25, y: 31 }), onArena({ x: 25, y: 33 })]).toEqual([true, true, false]);
    const overflow = new Set<string>();
    for (let slot = 373_248; slot < 373_268; slot += 1) for (const actors of [crowd(50), [...crowd(30), ...crowd(10, 'training', 200), ...crowd(10, 'rest', 300)]]) {
      const idle = [...layout(actors, slot).values()].filter(p => p.routine.idle !== null);
      for (const p of idle) {
        const where = `${slot}: ${p.routine.idle} ${p.action} at ${key(p)}`;
        for (const spot of p.stroll ?? [p]) expect(onArena(spot), `${where}, ${key(spot)} at the Arena wall`).toBe(false);
        // A stroller walks; an authored station (a seat, a dummy, the weights) is where it was drawn to be.
        if (p.stroll || p.stationId) continue;
        overflow.add(p.zone);
        const spots = { rest: SEATS, training: DUMMIES, merchants: STALLS }[p.zone as 'rest' | 'training' | 'merchants'];
        expect(awayFrom(spots, p), where).toBeLessThanOrEqual(CLOSE);
      }
    }
    expect([...overflow].sort()).toEqual(['merchants', 'rest', 'training']);
  });

  it('leaves the idle where they are over a slot change, unless a busy gladiator or a stroller takes the spot', () => {
    let stayed = 0;
    for (let slot = 373_248; slot < 373_258; slot += 1) {
      const before = layout([...crowd(30), ...crowd(10, 'training', 200), ...crowd(10, 'rest', 300)], slot);
      const after = layout([...crowd(30), ...crowd(10, 'training', 200), ...crowd(10, 'rest', 300)], slot + 1, before);
      const first = new Set([...after.values()].filter(p => p.stroll || p.routine.idle === null).flatMap(p => (p.stroll ?? [p]).map(key)));
      for (const p of after.values()) {
        const was = before.get(p.gladiatorId)!;
        if (p.stroll || p.routine.idle === null || was.routine.idle !== p.routine.idle || was.routine.variant !== p.routine.variant) continue;
        if (first.has(key(was)) || crowding(was, first) === 2) continue;
        stayed += 1;
        expect(key(p), `${slot}: ${p.routine.idle} ${p.gladiatorId}`).toBe(key(was));
      }
    }
    expect(stayed).toBeGreaterThan(20);
  });

  it('gives a rester who goes idle a spot by the fire, not the bed or the ground it lay on', () => {
    const slot = 373_248;
    // More resters than seats and beds: some lie on a bed, some on the ground, whatever they came for.
    const resting = layout(crowd(50, 'rest'), slot);
    expect([...resting.values()].some(p => p.stationId === null && p.action === 'sleep')).toBe(true);
    for (const next of [slot, slot + 1]) for (const p of layout(crowd(50), next, resting).values()) {
      expect(p.action, `${next}: ${p.routine.idle} at ${key(p)}`).not.toBe('sleep');
      if (p.routine.idle === 'campfire') expect(awayFrom(SEATS, p), `${next}: ${key(p)}`).toBeLessThanOrEqual(CLOSE);
    }
  });

  it('gives every stroller three stops, the first its own tile, where it stands; nobody else is placed on any of them', () => {
    let strollers = 0;
    for (const slot of [373_248, 373_249, 373_250, 373_251]) {
      const all = [...layout([...crowd(44), ...crowd(3, 'training', 200), ...crowd(3, 'rest', 300)], slot).values()];
      expect(all, `${slot}`).toHaveLength(50);
      const spots = new Set(all.map(key));
      const stops: string[] = [];
      for (const p of all) {
        expect(!!p.stroll, `${slot} ${p.gladiatorId}`).toBe(p.routine.idle === 'stroll');
        if (!p.stroll) continue;
        strollers += 1;
        expect(p.stroll).toHaveLength(3);
        expect(p.stroll[0]).toEqual({ x: p.x, y: p.y });
        expect([p.action, p.stationId]).toEqual(['idle', null]);
        expect(p.facing).toBe(facingFor(p.stroll[1].x - p.x, p.stroll[1].y - p.y));
        const { x, y, w, h } = camp.zones.find(z => z.id === p.zone)!.bounds;
        expect(p.x >= x && p.y >= y && p.x < x + w && p.y < y + h, `${slot} ${key(p)} in ${p.zone}`).toBe(true);
        for (const stop of p.stroll.slice(1)) expect(spots.has(key(stop)), `${slot} ${key(stop)} is someone's spot`).toBe(false);
        for (const stop of p.stroll) expect(hidden.has(key(stop)) || posts.has(key(stop)), `${slot} ${key(stop)}`).toBe(false);
        stops.push(...p.stroll.map(key));
      }
      expect(new Set(stops).size, `${slot}: a stop shared by two strollers`).toBe(stops.length);
    }
    expect(strollers).toBeGreaterThan(12);
  });

  it('keeps a stroller\'s stops for the slot while others come and go, off everyone who comes, and plans new ones for the next slot', () => {
    const slot = 373_248;
    const first = layout(crowd(20), slot);
    const strollers = [...first.values()].filter(p => p.stroll);
    expect(strollers.length).toBeGreaterThan(1);
    const grown = layout([...crowd(50), ...crowd(10, 'training', 400)], slot, first);
    const later = new Set([...grown.values()].filter(p => !first.has(p.gladiatorId)).flatMap(p => (p.stroll ?? [p]).map(key)));
    for (const p of strollers) {
      // The same array: the scene rebuilds a walk only when its stops change.
      expect(grown.get(p.gladiatorId)!.stroll, p.gladiatorId).toBe(p.stroll);
      for (const stop of p.stroll!) expect(later.has(key(stop)), `${key(stop)} taken by someone who came later`).toBe(false);
    }
    // One who strolls again next slot sets out anew. (These three are alone in the camp; the next test has a full one.)
    const again = crowd(400).filter(a => idlePlace(a.gladiatorId, slot) === 'stroll' && idlePlace(a.gladiatorId, slot + 1) === 'stroll').slice(0, 3);
    expect(again).toHaveLength(3);
    const now = layout(again, slot);
    const next = layout(again, slot + 1, now);
    expect([...next.values()].map(p => p.stroll)).toEqual([...layout(again, slot + 1).values()].map(p => p.stroll));
    for (const [id, p] of now) expect(next.get(id)!.stroll, id).not.toEqual(p.stroll);
  });

  it('gives a viewer who was in camp all along and one who has just come the same walks, all but a few', () => {
    // The first keeps the idle spots it knows (`previous`), the second plans them all afresh, so who stands where differs.
    // Strollers choose before the idle who stay on, and give way only to someone on a stop or right behind or in front of it.
    const mixed = [...crowd(30), ...crowd(10, 'training', 200), ...crowd(10, 'rest', 300)];
    const differing = (staying: ReturnType<typeof layout>, fresh: ReturnType<typeof layout>) =>
      [...staying.values()].filter(p => p.stroll && JSON.stringify(p.stroll) !== JSON.stringify(fresh.get(p.gladiatorId)!.stroll)).length;
    let strollers = 0, afterSlots = 0, afterArrival = 0;
    let staying = layout(mixed, 373_248);
    for (let slot = 373_249; slot < 373_349; slot += 1) {
      const fresh = layout(mixed, slot);
      strollers += [...fresh.values()].filter(p => p.stroll).length;
      staying = layout(mixed, slot, staying);
      afterSlots += differing(staying, fresh);
      // The first gladiator comes in the middle of the slot.
      afterArrival += differing(layout(mixed, slot, layout(mixed.slice(1), slot)), fresh);
    }
    expect(strollers).toBeGreaterThan(300);
    expect((100 * afterSlots) / strollers, '% that differ after slot changes').toBeLessThanOrEqual(2);
    expect((100 * afterArrival) / strollers, '% that differ after an arrival').toBeLessThanOrEqual(6);
  }, 30_000);

  it('drops nobody when the camp is too full for three stops each', () => {
    const walkers = crowd(2000).filter(a => idlePlace(a.gladiatorId, 373_248) === 'stroll').slice(0, 120);
    const all = [...layout(walkers, 373_248).values()];
    expect(all).toHaveLength(120);
    expect(new Set(all.flatMap(p => (p.stroll ?? [p]).map(key))).size).toBe(all.reduce((sum, p) => sum + (p.stroll?.length ?? 1), 0));
    expect(all.some(p => (p.stroll?.length ?? 0) < 3)).toBe(true);
  });
});
