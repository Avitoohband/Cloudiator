// Ground decals (Meadow, 2.0.4): floor images from a map's props atlas that lie on the ground under every prop and actor, listed in
// `map.groundDecals` (the Arena forecourt first). Both baked grounds (the camp's and src/game/map-layer.ts's) stamp them after the
// tiles in list order, with the placement maths of the offline renderer (assets/source/tools/ground-decals.mjs): each is anchored
// on the north vertex of its tile, screen ((x - y) * 32, (x + y) * 16).
import type { FrameRect, MapData } from './assets';
import { worldToScreen } from './iso';

/** One decal as a stamp: its frame in the map's props atlas and the screen rectangle it covers. */
export type DecalStamp = { frame: string; left: number; top: number; w: number; h: number };

export function decalStamps(map: MapData, frames: Record<string, FrameRect>): DecalStamp[] {
  return (map.groundDecals ?? []).map(decal => {
    const f = frames[decal.frame];
    if (!f) throw new Error(`${map.id}: ground decal frame ${decal.frame} is not in ${map.propsAtlas}`);
    const s = worldToScreen(decal.x, decal.y);
    return { frame: decal.frame, left: s.x - f.anchorX, top: s.y - f.anchorY, w: f.w, h: f.h };
  });
}
