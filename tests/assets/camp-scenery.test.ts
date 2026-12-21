import { statSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { campAtlasKeys, loadAssetManifest, type TilePoint } from '@/game/assets';
import { hiddenTiles } from '@/game/crowd';
import { drawSlices } from '@/game/depth';
import { tileCentre, worldToScreen } from '@/game/iso';
import { NPC_ROUTINES, npcPostTiles } from '@/game/npcs';
import { spectatorSpots } from '@/game/tournament-camp';
import { gateRoadTiles } from '@/game/trip-vignette';

const assets = loadAssetManifest();
const camp = assets.maps.find(map => map.id === 'camp')!;
const path = (file: string) => join(__dirname, '..', '..', 'public', 'assets', file);
const tile = ({ x, y }: TilePoint) => `${x},${y}`;
type Sheet = { width: number; rgba: Uint8Array };
const sheetOf = (atlas: string): Sheet => decodePng(readFileSync(path(assets.atlases[atlas].image)));
const tilesSheet = sheetOf(camp.tilesAtlas);
/**
 * Grass, not the worn ground of a path (Meadow camp, 2.0.4): the tile's `camp/<mask>/<variant>` has at most one worn corner
 * (mask bits N 1, E 2, S 4, W 8), and the pixel under its centre is grass, greener than it is red (the worn rings are sand).
 */
const grass = ({ x, y }: TilePoint) => {
  const name = camp.groundFrames[camp.ground[y * camp.width + x]];
  const mask = Number(name.split('/')[1]);
  const f = assets.atlases[camp.tilesAtlas].frames[name];
  const i = ((f.y + f.h / 2) * tilesSheet.width + f.x + f.w / 2) * 4;
  return [1, 2, 4, 8].filter(bit => mask & bit).length <= 1 && tilesSheet.rgba[i] <= tilesSheet.rgba[i + 1];
};
/** A frame placed on a tile's north vertex as the camp draws it: its screen rectangle and whether a screen pixel is opaque. */
const placedArt = (atlas: string, sheet: Sheet, frame: string, { x, y }: TilePoint) => {
  const f = assets.atlases[atlas].frames[frame];
  const a = worldToScreen(x, y);
  const left = a.x - f.anchorX, top = a.y - f.anchorY;
  const opaque = (sx: number, sy: number) => sx >= left && sy >= top && sx < left + f.w && sy < top + f.h
    && sheet.rgba[((f.y + sy - top) * sheet.width + f.x + sx - left) * 4 + 3] > 0;
  return { left, top, w: f.w, h: f.h, anchor: a, anchorX: f.anchorX, opaque };
};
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
    // The snow and the tree stand on grass, never on a path's worn ground (the Meadow camp's paths, 2.0.4).
    expect(props.filter(p => (p.frame.includes('-snow-') || p.frame === 'christmas-tree') && !grass(p)).map(p => p.id), 'on worn ground').toEqual([]);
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

  it('lays no snow and stands no tree on a ground decal (the Meadow camp, 2.0.4)', () => {
    const { atlas, props } = assets.campSeasonal.christmas;
    const seasonalSheet = sheetOf(atlas);
    const propsSheet = sheetOf(camp.propsAtlas);
    const decals = (camp.groundDecals ?? []).map(d => ({ id: `${d.frame}@${d.x},${d.y}`, ...placedArt(camp.propsAtlas, propsSheet, d.frame, d) }));
    expect(decals.some(d => /^meadow-(flowers|ring)/.test(d.id))).toBe(true);
    // The snow lies on the ground and the tree stands on it; the lights and wreaths hang on the far palisade, above it.
    const grounded = props.filter(p => p.frame.includes('-snow-') || p.frame === 'christmas-tree');
    expect(grounded).toHaveLength(7);
    const over: string[] = [];
    for (const prop of grounded) {
      const art = placedArt(atlas, seasonalSheet, prop.frame, prop);
      for (const d of decals) {
        if (d.left >= art.left + art.w || d.left + d.w <= art.left || d.top >= art.top + art.h || d.top + d.h <= art.top) continue;
        let shared = 0;
        for (let sy = art.top; sy < art.top + art.h; sy += 1) for (let sx = art.left; sx < art.left + art.w; sx += 1) if (art.opaque(sx, sy) && d.opaque(sx, sy)) shared += 1;
        if (shared) over.push(`${prop.id} over ${d.id} (${shared} px)`);
      }
    }
    expect(over).toEqual([]);
  });

  it('stands the Christmas tree in clear view, hiding nobody\'s spot (the Meadow camp, 2.0.4)', () => {
    const { atlas, props } = assets.campSeasonal.christmas;
    const seasonalSheet = sheetOf(atlas);
    const tree = props.find(p => p.frame === 'christmas-tree')!;
    const art = placedArt(atlas, seasonalSheet, tree.frame, tree);
    const [own] = drawSlices(tree, { w: art.w, anchorX: art.anchorX });
    const treeDepth = art.anchor.y + own.depthOffset;
    // Every camp prop and the house, drawn in its slices as the scene draws them: none is drawn over the tree's pixels.
    const sheets = new Map<string, Sheet>();
    const drawn = [...camp.props.map(prop => ({ prop, atlas: camp.propsAtlas })), assets.homes.entrance].filter(({ prop }) => prop.layer !== 'floor').map(({ prop, atlas: key }) => {
      if (!sheets.has(key)) sheets.set(key, sheetOf(key));
      const placed = placedArt(key, sheets.get(key)!, prop.frame, prop);
      const slices = drawSlices(prop, { w: placed.w, anchorX: placed.anchorX }).map(s => ({ x0: placed.anchor.x + s.left, x1: placed.anchor.x + s.left + s.width, depth: placed.anchor.y + s.depthOffset }));
      return { id: prop.id, placed, slices };
    });
    const over = new Map<string, number>();
    for (let sy = art.top; sy < art.top + art.h; sy += 1) for (let sx = art.left; sx < art.left + art.w; sx += 1) {
      if (!art.opaque(sx, sy)) continue;
      for (const d of drawn) {
        const slice = d.slices.find(s => sx >= s.x0 && sx < s.x1);
        if (slice && slice.depth > treeDepth && d.placed.opaque(sx, sy)) over.set(d.id, (over.get(d.id) ?? 0) + 1);
      }
    }
    expect([...over].map(([id, n]) => `${id} (${n} px)`), `drawn over ${tree.id}`).toEqual([]);
    // No station, NPC post, rear crowd post, animal point or spectator spot stands behind it.
    const occluder = {
      image: { left: art.left, top: art.top, width: art.w, height: art.h, slices: [{ x0: art.left, x1: art.left + art.w, depth: treeDepth }] },
      alphaAt: (x: number, y: number) => (art.opaque(art.left + x, art.top + y) ? 255 : 0),
    };
    const spots = [
      ...camp.zones.flatMap(zone => zone.stations), ...NPC_ROUTINES.flatMap(r => r.steps), ...assets.campLife.crowdPosts,
      ...assets.campLife.routes.flatMap(r => r.points), ...spectatorSpots(camp, npcPosts),
    ].map(({ x, y }) => ({ x, y }));
    expect([...hiddenTiles(spots, [occluder])], `spots behind ${tree.id}`).toEqual([]);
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
