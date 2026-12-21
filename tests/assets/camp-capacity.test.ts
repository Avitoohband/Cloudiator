import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type MapData, type TilePoint } from '@/game/assets';
import { crowdTiles, hiddenTiles } from '@/game/crowd';
import { NPC_ROUTINES, npcPostTiles } from '@/game/npcs';
import { findPath, gridFromMap } from '@/game/paths';
import { spectatorSpots } from '@/game/tournament-camp';
import { CAMP_LIFE_LAYOUT } from '../../assets/source/generators/maps.mjs';
import { campOccluders } from '../fixtures/camp-occluders';

// Meadow redesign, Task 1: preservation pins on today's camp (2026-12-20 plan). These pass on the map as shipped and must keep
// passing through every later Meadow task: capacity, beds' sleep stations, interactions, NPC posts, visibility and the Arena ring.

const manifest = loadAssetManifest();
const camp: MapData = manifest.maps.find(m => m.id === 'camp')!;
const grid = gridFromMap(camp);
const key = (x: number, y: number) => `${x},${y}`;
const stations = camp.zones.flatMap(z => z.stations.map(s => ({ ...s, zone: z.id })));

/**
 * Tiles hidden behind art today (keys "x,y"), measured 21 Dec 2026 on the shipped map; Task 6 edits this list. NPC posts and
 * animal points are hidden by trees and palisades; the spectator spots behind the Arena wall are skipped by the scene
 * (`hiddenTiles(crowdTiles)` is passed as reserved), so they cost no seat.
 */
export const KNOWN_HIDDEN_TODAY: readonly string[] = [
  '27,32', // healer post: tree-pine-0@29,34
  '36,14', // guard post: watchtower@38,16
  '41,25', // guard-south post: palisade-y@42,26
  '41,14', // lookout post: palisade-y@42,15
  '5,5', // patrol-north post: tree-oak-0@7,7
  '39,27', // patrol-south post: tree-pine-0@41,29
  '40,40', // patrol-south post: tree-oak-1@41,41
  '6,41', // patrol-south post: palisade-x@7,42 and tree-oak-0@8,43
  '33,34', // forester post: tree-oak-0@34,35
  '9,33', // forester post: tree-oak-0@11,35
  '30,31', // dog route point: tree-oak-1@32,33
  '30,32', // dog route point: tree-oak-1@32,33
  '16,19', '16,18', // spectator spots: arena-wall-9
  '19,16', '18,16', // spectator spots: arena-wall-10
  '15,22', '15,23', '15,24', // spectator spots: arena-wall-7
  '15,20', '15,21', // spectator spots: arena-wall-8
  '20,15', '21,15', // spectator spots: arena-wall-11
  '22,15', '23,15', '24,15', // spectator spots: arena-wall-12
  '17,17', // spectator spot: arena-wall-9 and arena-wall-10
];
/** How many spectator spots the Arena's ring has today; Task 6 edits this number. */
export const TODAY_SPECTATOR_SPOTS = 46;

const ZONE_NODE: Record<string, string> = { training: 'training', rest: 'rest', merchants: 'merchants', 'expedition-gate': 'gate', arena: 'arena-centre' };
const node = (id: string): TilePoint => camp.paths.nodes.find(n => n.id === id)!;

function countByKind(zoneId: string) {
  const counts: Record<string, number> = {};
  for (const s of camp.zones.find(z => z.id === zoneId)!.stations) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  return counts;
}

describe('camp capacity (Meadow preservation pins)', () => {
  it('keeps 26 rest, 16 training, 34 Arena, 11 merchant and 4 gate stations, by kind', () => {
    expect(countByKind('rest')).toEqual({ sleep: 12, sit: 8, eat: 6 });
    expect(countByKind('training')).toEqual({ weights: 6, practice: 4, spar: 6 });
    expect(countByKind('arena')).toEqual({ 'arena-ring': 12, 'arena-staging': 22 });
    expect(countByKind('merchants')).toEqual({ 'merchant-weapons': 1, 'merchant-armor': 1, browse: 9 });
    expect(countByKind('expedition-gate')).toEqual({ gate: 1, guard: 1, depart: 2 });
    expect(camp.zones.map(z => z.id).sort()).toEqual(['arena', 'expedition-gate', 'merchants', 'rest', 'training']);
    for (const z of camp.zones) expect(z.walkableTiles, z.id).toBeGreaterThanOrEqual(50);
  });

  it('keeps every station on a walkable tile inside its zone, one per tile, reachable from its zone\'s path node', () => {
    const beds = camp.props.filter(p => p.frame.startsWith('bedroll-'));
    const bedAt = new Map<string, string>();
    for (const b of beds) for (let dy = 0; dy < b.d; dy += 1) for (let dx = 0; dx < b.w; dx += 1) bedAt.set(key(b.x + dx, b.y + dy), b.id);
    const seen = new Set<string>();
    for (const s of stations) {
      const zone = camp.zones.find(z => z.id === s.zone)!;
      const b = zone.bounds;
      expect(s.x >= b.x && s.y >= b.y && s.x < b.x + b.w && s.y < b.y + b.h, `${s.id} inside ${s.zone}`).toBe(true);
      expect(grid.walkable(s.x, s.y), `${s.id} walkable`).toBe(true);
      expect(seen.has(key(s.x, s.y)), `${s.id} shares a tile`).toBe(false);
      seen.add(key(s.x, s.y));
      if (s.kind !== 'sleep') expect(bedAt.has(key(s.x, s.y)), `${s.id} on a bed`).toBe(false);
      else expect(bedAt.has(key(s.x, s.y)), `${s.id} on a bed`).toBe(true);
      expect(findPath(grid, node(ZONE_NODE[s.zone]), s), `${s.id} reachable`).not.toBeNull();
    }
    // Each sleep station sits on its own bed: no two share a bed.
    const sleepBeds = stations.filter(s => s.kind === 'sleep').map(s => bedAt.get(key(s.x, s.y)));
    expect(new Set(sleepBeds).size).toBe(12);
  });

  it('keeps the shop, gate and home interactions', () => {
    expect(camp.props.filter(p => p.interact).map(p => p.interact).sort()).toEqual(['expedition-gate', 'merchant-armor', 'merchant-weapons']);
    expect(manifest.homes.entrance.prop.interact).toBe('home');
  });

  it('keeps every NPC post walkable, reachable from plaza-0 and off every station', () => {
    // A merchant or the gate guard stands on the station that is theirs (`station.npc`); no one else stands on a station.
    const stationOf = new Map(stations.map(s => [key(s.x, s.y), s]));
    const start = node('plaza-0');
    for (const r of NPC_ROUTINES) for (const s of r.steps) {
      expect(grid.walkable(s.x, s.y), `${r.npcId} post ${s.x},${s.y} walkable`).toBe(true);
      const station = stationOf.get(key(s.x, s.y));
      if (station) expect(station.npc, `${r.npcId} post ${s.x},${s.y} on station ${station.id}`).toBe(r.npcId);
      expect(findPath(grid, start, s), `${r.npcId} post ${s.x},${s.y} reachable`).not.toBeNull();
    }
  });

  it('nobody stands where art hides them', () => {
    const points: TilePoint[] = [
      ...stations,
      ...NPC_ROUTINES.flatMap(r => r.steps),
      ...CAMP_LIFE_LAYOUT.crowdPosts,
      ...CAMP_LIFE_LAYOUT.routes.flatMap(r => r.points),
      ...spectatorSpots(camp, npcPostTiles()),
    ].map(({ x, y }) => ({ x, y }));
    const hidden = [...hiddenTiles(points, campOccluders())].filter(k => !KNOWN_HIDDEN_TODAY.includes(k));
    expect(hidden).toEqual([]);
  });

  it('keeps the Arena\'s spectator ring', () => {
    const hidden = hiddenTiles(crowdTiles(camp), campOccluders());
    const spots = spectatorSpots(camp, [...npcPostTiles(), ...hidden]);
    const [cx, cy] = camp.arena!.centre;
    expect(spots.length).toBeGreaterThanOrEqual(Math.floor(TODAY_SPECTATOR_SPOTS * 0.9));
    expect(spots.some(s => s.x - s.y < cx - cy)).toBe(true);
    expect(spots.some(s => s.x - s.y > cx - cy)).toBe(true);
    expect(spots.some(s => s.x + s.y > cx + cy)).toBe(true);
  });

  it('animates only torches and the campfire', () => {
    const animated = camp.props.filter(p => p.animation);
    expect(animated.length).toBeGreaterThan(0);
    for (const p of animated) {
      const def = manifest.animations[`prop-${camp.propsAtlas}-${p.animation}`];
      expect(def, `${p.id} animation ${p.animation}`).toBeDefined();
      for (const f of def.frames) expect(/^(torch|campfire)\//.test(f), `${p.id} frame ${f}`).toBe(true);
    }
  });
});
