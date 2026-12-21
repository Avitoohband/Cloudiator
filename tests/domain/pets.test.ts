import { describe, expect, it } from 'vitest';
import type { Placement } from '../../src/game/actors';
import { campAtlasKeys, loadAssetManifest } from '../../src/game/assets';
import { petPose, type PetOwner } from '../../src/game/pets';
import { pointAlong } from '../../src/game/paths';

const map = { ...loadAssetManifest().maps.find(map => map.id === 'camp')!, width: 8, height: 6, walkable: Array(6).fill('11111111'), props: [] };
const owner: Placement = { gladiatorId: 'owner', x: 3, y: 2, facing: 'se', action: 'idle', zone: 'merchants', stationId: null,
  routine: { gladiatorId: 'owner', slotIndex: 0, kind: 'idle', zone: 'merchants', variant: 'browse', offsetMs: 0, tint: { skin: 0, cloth: 0, hair: 0 }, layers: [], sleepLayers: [], dyes: {}, idle: 'stalls' } };
const tile = (point: { x: number; y: number }) => `${Math.floor(point.x)},${Math.floor(point.y)}`;

describe('presentation-only camp dog placement', () => {
  it('keeps the 0.6-tile trail smooth through the owner tile during the last 40 percent of a step (Minor 6)', () => {
    const moving: PetOwner = { ...owner, walk: { path: [{ x: 1, y: 2 }, { x: 6, y: 2 }], startedAt: 0, tilesPerSecond: 1 }, occupied: [] };
    let previous: number | null = null;
    for (let time = 1100; time <= 2900; time += 100) {
      const pose = petPose(moving, map, time)!;
      expect(pose.x).toBeCloseTo(pointAlong(moving.walk!.path, time / 1000).x - 0.6);
      if (previous !== null) expect(pose.x - previous).toBeCloseTo(0.1);
      previous = pose.x;
    }
  });
  it('preloads the approved pet atlas together with the existing camp atlases', () => {
    expect(campAtlasKeys(loadAssetManifest(), map)).toEqual(expect.arrayContaining(['gladiators', 'npcs', 'effects', 'pets', map.tilesAtlas, map.propsAtlas]));
  });
  it('uses a walkable tile beside or behind its owner, deterministically', () => {
    const pose = petPose(owner, map, 1000)!;
    expect(pose).toEqual(petPose(owner, map, 1000)); expect(pose.action).toBe('idle');
    expect(tile(pose)).not.toBe('3,2'); expect(Math.hypot(pose.x - 3.5, pose.y - 2.5)).toBeLessThanOrEqual(Math.SQRT2);
    expect(map.walkable[Math.floor(pose.y)][Math.floor(pose.x)]).toBe('1');
  });
  it('trails a walk by 0.6 tile at exactly its owner speed', () => {
    const moving: PetOwner = { ...owner, walk: { path: [{ x: 1, y: 2 }, { x: 6, y: 2 }], startedAt: 0, tilesPerSecond: 1 } };
    const first = petPose(moving, map, 1800)!, later = petPose(moving, map, 2800)!;
    expect(first.action).toBe('walk'); expect(first.dir).toBe('se'); expect(first.x).toBeCloseTo(2.7); expect(later.x - first.x).toBeCloseTo(1);
    expect(pointAlong(moving.walk!.path, 1.8).x - first.x).toBeCloseTo(0.6);
  });
  it('avoids occupied and blocked tiles throughout a walk, including the starting tile', () => {
    const moving: PetOwner = { ...owner, occupied: [{ x: 2.5, y: 2.5 }], walk: { path: [{ x: 1, y: 2 }, { x: 6, y: 2 }], startedAt: 0, tilesPerSecond: 1 } };
    const blocked = { ...map, walkable: [...map.walkable.slice(0, 1), '00000000', ...map.walkable.slice(2)] };
    for (let now = 0; now <= 4800; now += 100) {
      const pose = petPose(moving, blocked, now);
      if (!pose) continue;
      // A moving trail can share its owner's tile; other actors and blocked tiles remain excluded.
      expect(tile(pose)).not.toBe('2,2'); expect(blocked.walkable[Math.floor(pose.y)][Math.floor(pose.x)]).toBe('1');
    }
  });
  it('sits beside a resting or sleeping owner and vanishes when away', () => {
    expect(petPose({ ...owner, action: 'sleep' }, map, 0)?.action).toBe('sit');
    expect(petPose({ ...owner, routine: { ...owner.routine, kind: 'rest' } }, map, 0)?.action).toBe('sit');
    expect(petPose({ ...owner, routine: { ...owner.routine, kind: 'away' } }, map, 0)).toBeNull();
  });
  it('never draws in a blocked prop footprint or when no safe neighbour exists', () => {
    const occupied = Array.from({ length: 6 }, (_, y) => Array.from({ length: 8 }, (_, x) => ({ x, y }))).flat();
    expect(petPose({ ...owner, occupied }, map, 0)).toBeNull();
    const pose = petPose(owner, { ...map, props: [{ id: 'wall', frame: '', x: 2, y: 1, w: 1, d: 3, walkable: false, layer: 'object', occludes: true, sortY: 0 }] }, 0)!;
    expect(Math.floor(pose.x)).not.toBe(2);
  });
});
