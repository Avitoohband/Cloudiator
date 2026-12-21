import { statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { campAtlasKeys, loadAssetManifest, type TilePoint } from '@/game/assets';
import { tileCentre, worldToScreen } from '@/game/iso';
import { npcPostTiles } from '@/game/npcs';
import { spectatorSpots } from '@/game/tournament-camp';
import { gateRoadTiles } from '@/game/trip-vignette';

const assets = loadAssetManifest();
const camp = assets.maps.find(map => map.id === 'camp')!;
const path = (file: string) => join(__dirname, '..', '..', 'public', 'assets', file);
const tile = ({ x, y }: TilePoint) => `${x},${y}`;
const grass = ({ x, y }: TilePoint) => !camp.groundFrames[camp.ground[y * camp.width + x]].startsWith('camp/15/');
const occupied = ({ x, y }: TilePoint) => camp.props.some(p => x >= p.x && x < p.x + p.w && y >= p.y && y < p.y + p.d);
const stationTiles = new Set(camp.zones.flatMap(zone => zone.stations.map(tile)));
const gateRoad = new Set(gateRoadTiles(camp).map(tile));
const spectatorTiles = new Set(spectatorSpots(camp).map(tile));
const npcPosts = npcPostTiles();

function expectFree(point: TilePoint) {
  const id = tile(point);
  expect(camp.walkable[point.y]?.[point.x], id).toBe('1');
  expect(occupied(point), id).toBe(false);
  for (const reserved of [stationTiles, gateRoad, spectatorTiles, npcPosts]) expect(reserved.has(id), id).toBe(false);
}

describe('generated camp scenery', () => {
  it('preloads the wildlife with the camp and leaves the seasonal image optional', () => {
    const keys = campAtlasKeys(assets, camp);
    expect(keys).toContain(assets.campLife.atlas);
    expect(keys).not.toContain(assets.campSeasonal.christmas.atlas);
  });

  it('ships twelve sparse, non-interactive Christmas placements with a small atlas', () => {
    const { atlas, props } = assets.campSeasonal.christmas;
    const def = assets.atlases[atlas];
    expect(statSync(path(def.image)).size).toBeLessThanOrEqual(64 * 1024);
    expect(Object.keys(def.frames)).toHaveLength(9);
    expect(props).toHaveLength(12);
    expect(new Set(props.map(p => p.id)).size).toBe(props.length);
    expect(props.map(p => p.frame.split('-')[1]).sort()).toEqual([
      'lights', 'lights', 'lights', 'snow', 'snow', 'snow', 'snow', 'snow', 'snow', 'tree', 'wreath', 'wreath',
    ]);
    // The Meadow camp (2.0.4): the lights and wreaths hang on the far fence only, the palisade along x 3 and along y 3; the near
    // fence is a low rail.
    expect(props.filter(p => /^christmas-(lights|wreath)-/.test(p.frame)).map(p => `${p.frame}@${p.x},${p.y}`).sort()).toEqual([
      'christmas-lights-ne@3,17', 'christmas-lights-ne@3,22', 'christmas-lights-se@13,3', 'christmas-wreath-ne@3,20', 'christmas-wreath-se@26,3',
    ]);
    for (const prop of props) {
      expect(def.frames[prop.frame], prop.id).toBeDefined();
      expect(camp.props.some(base => base.id === prop.id), prop.id).toBe(false);
      expect(prop.interact, prop.id).toBeUndefined();
      expect(prop.animation, prop.id).toBeUndefined();
      if (prop.frame.includes('-snow-') || prop.frame === 'christmas-tree') {
        expectFree(prop);
        expect(grass(prop), prop.id).toBe(true);
        expect(prop.layer, prop.id).toBe(prop.frame === 'christmas-tree' ? 'object' : 'floor');
      } else {
        const host = camp.props.find(base => base.x === prop.x && base.y === prop.y && base.frame.startsWith('palisade-'));
        expect(host, prop.id).toBeDefined();
        expect(prop.sortY, prop.id).toBe(host!.sortY);
      }
    }
  });

  it('ships distinct idle, movement and reaction poses in both authored facings', () => {
    const { atlas, animals } = assets.campLife;
    const def = assets.atlases[atlas];
    const sheet = decodePng(readFileSync(path(def.image)));
    const pixels = (name: string) => {
      const f = def.frames[name];
      expect([f.w, f.h, f.anchorX, f.anchorY], name).toEqual([64, 64, 32, 58]);
      const rows = Array.from({ length: f.h }, (_, y) => {
        const start = ((f.y + y) * sheet.width + f.x) * 4;
        return sheet.rgba.subarray(start, start + f.w * 4);
      });
      expect(rows[0].some(Boolean) || rows.at(-1)!.some(Boolean), name).toBe(false);
      expect(rows.some(row => row[3] || row[(f.w - 1) * 4 + 3]), name).toBe(false);
      expect(rows.some(row => row.some((value, index) => index % 4 === 3 && value === 255)), name).toBe(true);
      return Buffer.concat(rows).toString('base64');
    };
    expect(animals.map(a => a.id).sort()).toEqual(['bird', 'cat', 'dog', 'rabbit']);
    for (const animal of animals) {
      for (const action of ['idle', 'move', 'react'] as const) {
        const facings = ['se', 'ne'] as const;
        const first = facings.map(facing => {
          const animation = assets.animations[animal.animations[action][facing]];
          expect(animation.atlas).toBe(atlas);
          expect(animation.frames).toHaveLength(action === 'move' ? (animal.id === 'bird' ? 3 : 4) : 2);
          const distinct = animation.frames.map(pixels);
          expect(new Set(distinct).size, `${animal.id}/${action}/${facing}`).toBe(distinct.length);
          return distinct[0];
        });
        expect(first[0], `${animal.id}/${action}`).not.toBe(first[1]);
      }
    }
  });

  it('keeps short animal loops and the four rear crowd posts clear of official camp placements', () => {
    const { routes, crowdPosts, crowdNpcIds } = assets.campLife;
    const [cx, cy] = camp.arena!.centre;
    const radius = camp.arena!.radius;
    const christmas = new Set(assets.campSeasonal.christmas.props.map(tile));
    const used = new Set<string>();
    const clear = (p: TilePoint) => {
      expectFree(p);
      expect(christmas.has(tile(p)), tile(p)).toBe(false);
      expect(used.has(tile(p)), tile(p)).toBe(false);
      used.add(tile(p));
    };
    expect(routes.map(r => r.id).sort()).toEqual(['bird', 'cat', 'dog', 'rabbit']);
    expect(new Set(routes.map(r => r.priority)).size).toBe(routes.length);
    for (const route of routes) {
      expect(route.points).toHaveLength(4);
      for (const [index, point] of route.points.entries()) {
        clear(point);
        expect(Math.hypot(point.x + 0.5 - cx, point.y + 0.5 - cy), tile(point)).toBeGreaterThan(radius);
        const next = route.points[(index + 1) % route.points.length];
        expect(Math.abs(point.x - next.x) + Math.abs(point.y - next.y), route.id).toBe(1);
      }
    }
    expect(crowdPosts).toHaveLength(4);
    const seasonal = assets.campSeasonal.christmas;
    const tree = seasonal.props.find(p => p.frame === 'christmas-tree')!;
    const frame = assets.atlases[seasonal.atlas].frames[tree.frame];
    const anchor = worldToScreen(tree.x, tree.y);
    for (const p of crowdPosts) {
      clear(p);
      expect(Math.hypot(p.x + 0.5 - cx, p.y + 0.5 - cy), tile(p)).toBeGreaterThan(radius + 2.6);
      expect(p.x + p.y, tile(p)).toBeLessThan(cx + cy);
      const feet = tileCentre(p.x, p.y);
      const left = anchor.x - frame.anchorX;
      const top = anchor.y - frame.anchorY;
      const overlapsTree = left < feet.x + 7 && left + frame.w > feet.x - 7
        && top < feet.y && top + frame.h > feet.y - 40;
      expect(overlapsTree, tile(p)).toBe(false);
    }
    expect(crowdNpcIds).toEqual(['water-carrier', 'healer', 'cook', 'porter', 'armorer']);
    for (const id of crowdNpcIds) expect(assets.actors.npcs.find(npc => npc.id === id)?.animations.idle).toBeDefined();
  });
});
