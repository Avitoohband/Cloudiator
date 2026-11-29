import { describe, expect, it } from 'vitest';
import { loadAssetManifest, validateMaps } from '@/game/assets';

const routes = [
  {
    id: 'ironwake-redoubt',
    stages: [
      ['Gate watch', 16, 'sluice-gate'], ['Winch room', 40, 'chain-winch'], ['Floodwall', 64, 'floodwall-tower'],
      ['Command yard', 104, 'command-canopy'], ['Ironwake Keeper', 144, 'keeper-anchor'],
    ],
  },
  {
    id: 'cinder-aerie',
    stages: [['Hatch stair', 16, 'hatch-stair'], ['Ash bridge', 32, 'ash-bridge'], ['Signal door', 48, 'signal-door'],
      ['Veyr, the Ashwing', 64, 'ashwing-perch']],
  },
] as const;

describe('raid map art', () => {
  it.each(routes)('provides a connected $id route with a distinct landmark at every fight', ({ id, stages }) => {
    const manifest = loadAssetManifest();
    const map = manifest.maps.find(entry => entry.id === id);
    expect(map, `${id} bundled map`).toBeDefined();
    if (!map?.raid) throw new Error(`${id} is missing its raid layout`);
    const { raid } = map;
    expect(raid.stages.map(s => [s.label, s.minute, s.landmark])).toEqual(stages);
    expect(validateMaps({ ...manifest, maps: [map] })).toEqual([]);
    for (const { landmark, x, y, enemyX, enemyY } of raid.stages) {
      expect(raid.route).toContainEqual({ x, y });
      expect(map.walkable[enemyY]?.[enemyX], `${landmark} enemy anchor`).toBe('1');
      expect(map.props.some(p => p.frame === landmark && Math.hypot(p.x - x, p.y - y) < 4), landmark).toBe(true);
    }
  });

  it('keeps both raid routes and tiles separate from all expedition assets', () => {
    const maps = loadAssetManifest().maps.filter(map => map.id !== 'camp');
    for (const { id } of routes) {
      const map = maps.find(entry => entry.id === id);
      expect(map, `${id} bundled map`).toBeDefined();
      if (!map) throw new Error(`${id} is missing its raid layout`);
      for (const other of maps.filter(entry => entry !== map)) {
        expect(map.tilesAtlas).not.toBe(other.tilesAtlas);
        expect(map.walkable).not.toEqual(other.walkable);
        expect(map.paths.nodes.map(({ x, y }) => [x, y])).not.toEqual(other.paths.nodes.map(({ x, y }) => [x, y]));
      }
    }
  });
});
