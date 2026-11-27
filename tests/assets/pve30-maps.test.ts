import { describe, expect, it } from 'vitest';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { loadAssetManifest, type MapData, type TilePoint } from '@/game/assets';
import { dungeonEnemyGroups, dungeonFormation } from '@/game/dungeon-scene';
import { journeyMap, legPath } from '@/game/expedition-path';
import { EXPEDITION_APPROACH_MS } from '@/game/expedition-stage';
import { screenToWorld } from '@/game/iso';
import { findPath, pathLength, pointAlong } from '@/game/paths';

const manifest = loadAssetManifest();
const originals = ['woodland', 'outpost', 'mountain'] as const;
const newPlaces = [
  ['slatewater-ford', ['reed-crawler', 'ford-scavenger', 'slateback']],
  ['cinderstep-pass', ['coal-runner', 'kiln-prowler', 'ashback']],
  ['stormglass-ridge', ['ridge-prowler', 'glasshorn', 'gale-stalker']],
  ['sunbreak-summit', ['crest-runner', 'sunhorn', 'summit-sentinel']],
  ['siltgate-cistern', ['silt-runner', 'gate-guard', 'watercaller', 'the-sluicekeeper']],
  ['ashvault-foundry', ['coal-runner', 'kiln-guard', 'embercaster', 'the-bellows-heart']],
  ['skychain-bastion', ['chain-runner', 'anchor-guard', 'windcaller', 'the-chain-marshal']],
  ['deep', ['flooded-steps', 'silt-guard', 'stillwater-gallery', 'the-undertow']],
] as const;

function mapFor(id: MapData['id']) {
  const map = manifest.maps.find(map => map.id === id);
  if (!map?.expedition) throw new Error(`${id} is missing expedition map data`);
  return { ...map, expedition: map.expedition };
}

const ids = [...originals, ...newPlaces.map(([id]) => id)];
const pairs = ids.flatMap((a, i) => ids.slice(0, i).map(b => ({ a, b })));

/** Sample the polyline by distance so changing the number of route nodes cannot fake a new shape. */
function routeSamples(map: ReturnType<typeof mapFor>) {
  const route = map.expedition.route.map(p => ({ x: p.x / map.width, y: p.y / map.height }));
  const length = pathLength(route);
  return Array.from({ length: 24 }, (_, i) => pointAlong(route, length * i / 23));
}

/** Compare coarse walkable coverage so a different seed for individual props cannot dominate the comparison. */
function walkableCoverage(map: MapData) {
  const columns = 8;
  const rows = 5;
  return Array.from({ length: columns * rows }, (_, i) => {
    const x = i % columns;
    const y = Math.floor(i / columns);
    const x0 = Math.floor(x * map.width / columns);
    const y0 = Math.floor(y * map.height / rows);
    const x1 = Math.floor((x + 1) * map.width / columns);
    const y1 = Math.floor((y + 1) * map.height / rows);
    let walkable = 0;
    for (let ty = y0; ty < y1; ty += 1) {
      for (let tx = x0; tx < x1; tx += 1) {
        if (map.walkable[ty][tx] === '1') walkable += 1;
      }
    }
    return walkable / ((x1 - x0) * (y1 - y0));
  });
}

function groundProfile(map: MapData, centre: TilePoint) {
  const counts = new Map<string, number>();
  let tiles = 0;
  for (let y = Math.max(0, centre.y - 3); y < Math.min(map.height, centre.y + 4); y += 1) {
    for (let x = Math.max(0, centre.x - 3); x < Math.min(map.width, centre.x + 4); x += 1) {
      const frame = map.groundFrames[map.ground[y * map.width + x]];
      // Mask and texture variation indices belong to the same terrain family.
      const material = frame.replace(/\/\d+\/\d+$/, '');
      counts.set(material, (counts.get(material) ?? 0) + 1);
      tiles += 1;
    }
  }
  return new Map([...counts].map(([material, count]) => [material, count / tiles]));
}

describe('PvE-30 map layouts', () => {
  it.each(pairs)('$a has a distinguishable route and walkable layout from $b', ({ a, b }) => {
    const left = mapFor(a);
    const right = mapFor(b);
    if (originals.some(id => id === a)) {
      // Keep the three legacy maps as drawn. The minimum separation below applies to the new destinations.
      expect(left.expedition.route).not.toEqual(right.expedition.route);
      expect(left.walkable).not.toEqual(right.walkable);
      return;
    }
    const leftRoute = routeSamples(left);
    const rightRoute = routeSamples(right);
    const routeDistance = Math.sqrt(leftRoute.reduce((sum, p, i) =>
      sum + (p.x - rightRoute[i].x) ** 2 + (p.y - rightRoute[i].y) ** 2, 0) / leftRoute.length);
    const leftCoverage = walkableCoverage(left);
    const rightCoverage = walkableCoverage(right);
    const coverageDistance = leftCoverage.reduce((sum, value, i) =>
      sum + Math.abs(value - rightCoverage[i]), 0) / leftCoverage.length;
    // Require RMS route separation of at least 10% of a normalized map dimension and
    // a mean difference of at least 12 percentage points of walkability across the coarse blocks.
    expect.soft(routeDistance, `${a} vs ${b}: normalized route RMS`).toBeGreaterThanOrEqual(0.10);
    expect(coverageDistance, `${a} vs ${b}: mean difference in coarse walkability`).toBeGreaterThanOrEqual(0.12);
  });

  it.each(newPlaces)('%s keeps the ordered encounters reachable through every scene leg', (id, creatures) => {
    const map = mapFor(id);
    const journey = journeyMap(map);
    const speed = manifest.actors.gladiator.walk.tilesPerSecond;
    expect(map.expedition.encounters.map(spot => [spot.index, spot.creature])).toEqual(
      creatures.map((creature, i) => [i + 1, creature]),
    );
    for (const [from, to] of journey.legs) {
      const path = legPath(journey, from, to);
      const leg = `${id}: ${from} → ${to}`;
      expect(path, leg).not.toBeNull();
      expect(path?.[0], leg).toEqual(journey.points[from]);
      expect(path?.at(-1), leg).toEqual(journey.points[to]);
      if (from.startsWith('search-')) {
        expect(pathLength(path!) / speed * 1000, leg).toBeLessThan(EXPEDITION_APPROACH_MS);
      }
    }
    for (const [i, spot] of journey.encounters.entries()) {
      expect(spot.enemy, `${id}: occupied encounter ${i + 1}`).not.toEqual(spot.gladiator);
      expect(findPath(journey.grid, spot.gladiator, spot.enemy), `${id}: waiting creature ${i + 1}`).not.toBeNull();
    }
    if (creatures.length === 4) {
      // The dungeon scene approaches the fourth encounter directly from the third.
      const path = legPath(journey, 'encounter-3', 'encounter-4');
      expect(path, `${id}: final dungeon approach`).not.toBeNull();
      expect(pathLength(path!) / speed * 1000, `${id}: final dungeon approach`).toBeLessThan(EXPEDITION_APPROACH_MS);
    }
  });

  it('uses a visibly different ground composition around each of The Deep’s four stage marks', () => {
    const map = mapFor('deep');
    const profiles = map.expedition.encounters.map(spot => groundProfile(map, spot));
    for (const [i, a] of profiles.entries()) {
      for (const [j, b] of profiles.slice(0, i).entries()) {
        const materials = new Set([...a.keys(), ...b.keys()]);
        const difference = [...materials].reduce((sum, id) => sum + Math.abs((a.get(id) ?? 0) - (b.get(id) ?? 0)), 0) / 2;
        // 25% total variation in a 7 × 7 window rules out changing a marker or a few texture variants alone.
        expect.soft(difference, `depth ${j + 1} vs ${i + 1}: terrain composition`).toBeGreaterThanOrEqual(0.25);
      }
    }
  });

  it.each(['siltgate-cistern', 'ashvault-foundry', 'skychain-bastion'] as const)(
    '%s keeps the full encounter formation on standing terrain', (id) => {
      const map = mapFor(id);
      const journey = journeyMap(map);
      for (const group of dungeonEnemyGroups(CATALOG_V2.dungeons[id], journey)) {
        const party = [0, 1, 2].map(seat => dungeonFormation(group.partyAnchor, group.partyFacing, seat, true));
        for (const feet of [...party, ...group.units.map(unit => unit.feet)]) {
          const { x, y } = screenToWorld(feet.x, feet.y);
          expect.soft(journey.grid.walkable(Math.floor(x), Math.floor(y)), `${id} encounter ${group.ordinal}: ${x}, ${y}`).toBe(true);
        }
      }
    },
  );
});
