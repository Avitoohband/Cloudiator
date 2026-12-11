// Patch 2.0.3 camp crowd fix (Avi, 2026-12-04: gladiators at the market "drawn on top of the stall roof"; 2026-12-05: "when
// evening and there arena fights, the npcs are crowding around the arena"): a crowd stands on free ground, never behind a
// stall roof, the Arena wall or a tree, and spread out, never on top of each other.
import { describe, expect, it } from 'vitest';
import type { PublicActor } from '@contracts/reads';
import { loadAssetManifest, type TilePoint } from '@/game/assets';
import { layoutCamp } from '@/game/actors';
import { crowdTiles, crowding, hiddenTiles } from '@/game/crowd';
import { npcPostTiles } from '@/game/npcs';
import { freeSeats, spectatorSpots } from '@/game/tournament-camp';
import { campOccluders } from '../fixtures/camp-occluders';

const camp = loadAssetManifest().maps.find(map => map.id === 'camp')!;
const key = ({ x, y }: TilePoint) => `${x},${y}`;
const hidden = hiddenTiles(crowdTiles(camp), campOccluders());
const posts = npcPostTiles();
const actor = (i: number, location: PublicActor['location']): PublicActor => ({
  gladiatorId: `00000000-0000-4000-8000-${String(900 + i).padStart(12, '0')}`, name: `G${i}`, classId: 'duelist', equipmentSilhouettes: ['weapon-sword'],
  appearance: null, league: 'bronze', level: 1, phase: 'evening', location, activityId: null, activityStatus: 'idle', startsAtMs: null, endsAtMs: null,
  visibleStage: null, resting: false,
});
/** Pairs whose bodies overlap on screen: one tile straight behind the other in the same screen column. */
const overlapping = (spots: TilePoint[]) => spots.flatMap((a, i) => spots.slice(i + 1).filter(b => Math.abs(b.x - a.x) === 1 && b.x - a.x === b.y - a.y).map(b => `${key(a)}/${key(b)}`));

describe('the camp crowd stands on free ground, spread out (2.0.3)', () => {
  it('finds the tiles where a stall roof, the Arena wall or a tree hides a standing gladiator', () => {
    for (const t of ['16,4', '17,4', '18,4', '19,4', '22,4', '23,4', '24,4', '25,4']) expect(hidden.has(t), `${t} behind a stall`).toBe(true);
    for (const t of ['22,28', '23,28']) expect(hidden.has(t), `${t} behind the front wall`).toBe(true);
    for (const t of ['21,15', '22,15']) expect(hidden.has(t), `${t} behind the back wall, outside`).toBe(true);
    // Feet on the wall's top edge or a stall's corner, behind it: the body shows, but the gladiator seems to stand on it.
    for (const t of ['20,15', '15,20', '21,4']) expect(hidden.has(t), `${t} with its feet behind the wall or a stall`).toBe(true);
    for (const t of ['20,4', '22,23', '16,9', '18,22']) expect(hidden.has(t), `${t} is open ground`).toBe(false);
    // No authored spot is hidden; the gate arch is drawn over everyone on purpose, so the gate stays open.
    for (const s of camp.zones.flatMap(zone => zone.stations)) expect(hidden.has(key(s)), s.id).toBe(false);
    expect(crowdTiles(camp).every(t => camp.walkable[t.y][t.x] === '1')).toBe(true);
  });

  it('says how much a spot crowds the people already there', () => {
    const people = new Set(['10,10']);
    for (const t of [{ x: 11, y: 11 }, { x: 9, y: 9 }]) expect(crowding(t, people), key(t)).toBe(2);
    for (const t of [{ x: 11, y: 10 }, { x: 9, y: 10 }, { x: 10, y: 11 }, { x: 10, y: 9 }]) expect(crowding(t, people), key(t)).toBe(1);
    for (const t of [{ x: 11, y: 9 }, { x: 9, y: 11 }, { x: 12, y: 12 }, { x: 12, y: 10 }]) expect(crowding(t, people), key(t)).toBe(0);
  });

  it('puts a crowded market in front of the stalls, never behind a roof or on top of another', () => {
    for (const n of [9, 12, 20, 30]) {
      const { placements } = layoutCamp(Array.from({ length: n }, (_, i) => actor(i, 'camp')), camp, 373_248, { reserved: posts, blocked: hidden });
      const market = [...placements.values()];
      expect(market, `${n}`).toHaveLength(n);
      for (const p of market) {
        expect(p.zone).toBe('merchants');
        expect(hidden.has(key(p)), `${n}: ${key(p)}`).toBe(false);
        expect(p.y, `${n}: ${key(p)} stands in front of the stalls`).toBeGreaterThanOrEqual(7);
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
