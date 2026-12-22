import { describe, expect, it } from 'vitest';
import { loadAssetManifest, type MapData, type TilePoint } from '@/game/assets';
import { blockedCrowdTiles, hiddenTiles } from '@/game/crowd';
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
 * Tiles hidden behind art (keys "x,y"). Task 1 measured 27 on the camp of 21 Dec 2026 (NPC posts and animal points behind trees,
 * palisades and the watchtower, spectator spots behind the Arena wall); the Meadow camp (2.0.4, Task 6) moves every station,
 * post, crowd post, animal point and spectator spot where art cannot hide it, so the list is empty and must stay empty.
 */
export const KNOWN_HIDDEN_TODAY: readonly string[] = [];
/**
 * How many spectator spots the Arena's ring had before the Meadow camp (Task 1's measure). The Meadow camp keeps at least 90%
 * of them in view (controller ruling 2, 21 Dec 2026: at least 41); Task 6 measured 53, every one in view.
 */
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

  it('keeps the same 14 NPC rounds: ids, looks, names, periods, actions and facings (no coordinates, no step times)', () => {
    expect(NPC_ROUTINES).toHaveLength(14);
    const identity = NPC_ROUTINES.map(r => ({
      npcId: r.npcId, look: r.look, name: r.name, evening: r.evening, keepClear: r.keepClear, periodMs: r.periodMs, meetsWith: r.meetsWith,
      steps: r.steps.map(s => `${s.action}/${s.facing}`),
    }));
    expect(identity).toMatchInlineSnapshot(`
      [
        {
          "evening": undefined,
          "keepClear": undefined,
          "look": undefined,
          "meetsWith": "armorer",
          "name": undefined,
          "npcId": "smith",
          "periodMs": 60000,
          "steps": [
            "tend/sw",
            "talk/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": undefined,
          "look": undefined,
          "meetsWith": "smith",
          "name": undefined,
          "npcId": "armorer",
          "periodMs": 60000,
          "steps": [
            "tend/sw",
            "talk/sw",
          ],
        },
        {
          "evening": undefined,
          "keepClear": undefined,
          "look": undefined,
          "meetsWith": "healer",
          "name": undefined,
          "npcId": "cook",
          "periodMs": 90000,
          "steps": [
            "tend/se",
            "talk/se",
            "tend/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": undefined,
          "look": undefined,
          "meetsWith": "cook",
          "name": undefined,
          "npcId": "healer",
          "periodMs": 90000,
          "steps": [
            "talk/sw",
            "idle/se",
            "talk/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": undefined,
          "look": undefined,
          "meetsWith": "healer",
          "name": undefined,
          "npcId": "trainer",
          "periodMs": 90000,
          "steps": [
            "talk/se",
            "idle/sw",
            "talk/sw",
            "talk/sw",
          ],
        },
        {
          "evening": undefined,
          "keepClear": undefined,
          "look": undefined,
          "meetsWith": undefined,
          "name": undefined,
          "npcId": "guard",
          "periodMs": 90000,
          "steps": [
            "idle/sw",
            "idle/se",
            "idle/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": true,
          "look": "guard",
          "meetsWith": undefined,
          "name": "Gate Guard",
          "npcId": "guard-south",
          "periodMs": 70000,
          "steps": [
            "idle/sw",
            "tend/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": true,
          "look": "guard",
          "meetsWith": undefined,
          "name": "Tower Lookout",
          "npcId": "lookout",
          "periodMs": 80000,
          "steps": [
            "idle/se",
            "idle/se",
          ],
        },
        {
          "evening": {
            "look": "night-watch",
            "torch": true,
          },
          "keepClear": true,
          "look": "guard",
          "meetsWith": undefined,
          "name": "North Wall Patrol",
          "npcId": "patrol-north",
          "periodMs": 130000,
          "steps": [
            "idle/se",
            "idle/se",
            "idle/sw",
            "idle/sw",
          ],
        },
        {
          "evening": {
            "look": "night-watch",
            "torch": true,
          },
          "keepClear": true,
          "look": "guard",
          "meetsWith": undefined,
          "name": "South Wall Patrol",
          "npcId": "patrol-south",
          "periodMs": 160000,
          "steps": [
            "idle/se",
            "idle/se",
            "idle/sw",
            "idle/sw",
          ],
        },
        {
          "evening": undefined,
          "keepClear": true,
          "look": "water-carrier",
          "meetsWith": undefined,
          "name": "Petra the Water Carrier",
          "npcId": "water-carrier",
          "periodMs": 120000,
          "steps": [
            "tend/sw",
            "tend/sw",
            "tend/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": true,
          "look": "herald",
          "meetsWith": undefined,
          "name": "Felix the Herald",
          "npcId": "herald",
          "periodMs": 100000,
          "steps": [
            "tend/se",
            "talk/sw",
            "idle/se",
          ],
        },
        {
          "evening": undefined,
          "keepClear": true,
          "look": "porter",
          "meetsWith": undefined,
          "name": "Quintus the Porter",
          "npcId": "porter",
          "periodMs": 140000,
          "steps": [
            "tend/sw",
            "tend/se",
            "tend/sw",
          ],
        },
        {
          "evening": undefined,
          "keepClear": true,
          "look": "forester",
          "meetsWith": undefined,
          "name": "Silva the Forester",
          "npcId": "forester",
          "periodMs": 190000,
          "steps": [
            "tend/se",
            "tend/sw",
            "tend/se",
            "tend/se",
          ],
        },
      ]
    `);
  });

  function pinnedPoints(): TilePoint[] {
    return [
      ...stations,
      ...NPC_ROUTINES.flatMap(r => r.steps),
      ...CAMP_LIFE_LAYOUT.crowdPosts,
      ...CAMP_LIFE_LAYOUT.routes.flatMap(r => r.points),
      ...spectatorSpots(camp, npcPostTiles()),
    ].map(({ x, y }) => ({ x, y }));
  }

  it('nobody stands where art hides them, and every known-hidden tile is still hidden', () => {
    const occluders = campOccluders();
    const hiddenNow = hiddenTiles(pinnedPoints(), occluders.filter(o => o.layer === 'object'));
    expect([...hiddenNow].filter(k => !KNOWN_HIDDEN_TODAY.includes(k))).toEqual([]);
    // A listed tile that is no longer hidden is stale: Task 6 shrinks the list instead of carrying dead entries.
    expect(KNOWN_HIDDEN_TODAY.filter(k => !hiddenNow.has(k))).toEqual([]);
    // The Meadow gate arch (2.0.4) is drawn over everyone: its rope and rim cross two of the 21 body and feet samples of the
    // Tower Lookout's post (40, 17), the Gate Guard's (40, 20) and departure-0 (39, 22), as Avi approved the gate, and nobody
    // else's spot.
    const arch = occluders.filter(o => o.layer === 'foreground');
    expect(arch.map(o => o.id)).toEqual(['gate-arch-meadow@42,21']);
    expect([...hiddenTiles(pinnedPoints(), arch)].sort()).toEqual(['39,22', '40,17', '40,20']);
  });

  it('keeps the Arena\'s spectator ring', () => {
    const hidden = blockedCrowdTiles(camp, campOccluders());
    const spots = spectatorSpots(camp, [...npcPostTiles(), ...hidden]);
    const [cx, cy] = camp.arena!.centre;
    expect(spots.length).toBeGreaterThanOrEqual(Math.floor(TODAY_SPECTATOR_SPOTS * 0.9));
    expect(spots.some(s => s.x - s.y < cx - cy)).toBe(true);
    expect(spots.some(s => s.x - s.y > cx - cy)).toBe(true);
    expect(spots.some(s => s.x + s.y > cx + cy)).toBe(true);
  });

  it('animates only the torches, the campfire and the fountain', () => {
    const animated = camp.props.filter(p => p.animation);
    expect(animated.length).toBeGreaterThan(0);
    for (const p of animated) {
      const def = manifest.animations[`prop-${camp.propsAtlas}-${p.animation}`];
      expect(def, `${p.id} animation ${p.animation}`).toBeDefined();
      for (const f of def.frames) expect(/^((torch|campfire)\/|fountain(\/|$))/.test(f), `${p.id} frame ${f}`).toBe(true);
    }
  });
});
