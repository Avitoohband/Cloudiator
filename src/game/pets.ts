// A cosmetic companion's pose. The optional walk and occupancy snapshot belong to the renderer, never game authority.
import type { Placement } from './actors';
import type { Direction, MapData, TilePoint } from './assets';
import { facingFor, gridFromMap, pointAlong } from './paths';

export type PetPose = { x: number; y: number; dir: Direction; action: 'idle' | 'walk' | 'sit' };
export type PetOwner = Placement & {
  /** Grid path and the actor's actual speed, including any arena jog multiplier. */
  walk?: { path: TilePoint[]; startedAt: number; tilesPerSecond: number } | null;
  /** Actual tile-centre position, while walking or staged in an arena. */
  position?: TilePoint;
  /** Positions of other actors and pets, in tile-centre coordinates. */
  occupied?: readonly TilePoint[];
};
const step: Record<Direction, TilePoint> = { se: { x: 1, y: 0 }, sw: { x: 0, y: 1 }, ne: { x: 0, y: -1 }, nw: { x: -1, y: 0 } };
const key = (p: TilePoint) => `${Math.floor(p.x)},${Math.floor(p.y)}`;

/** Absent when away or surrounded. Fallback placement never enters a blocked or occupied tile. */
export function petPose(owner: PetOwner, map: MapData, nowMs: number): PetPose | null {
  if (owner.routine.kind === 'away') return null;
  const moving = owner.walk && owner.walk.path.length > 0 ? owner.walk : null;
  const distance = moving ? Math.max(0, nowMs - moving.startedAt) * moving.tilesPerSecond / 1000 : 0;
  const position = owner.position ?? (moving ? pointAlong(moving.path, distance) : { x: owner.x + 0.5, y: owner.y + 0.5 });
  const trail = moving ? pointAlong(moving.path, distance - 0.6) : null;
  const dir = trail ? facingFor(trail.dx, trail.dy, owner.facing) : owner.facing;
  const action = moving ? 'walk' : owner.routine.kind === 'rest' || owner.action === 'sleep' || owner.action === 'sit' ? 'sit' : 'idle';
  const occupied = new Set((owner.occupied ?? []).map(key)), grid = gridFromMap(map);
  const safe = (p: TilePoint, trail = false) => {
    const x = Math.floor(p.x), y = Math.floor(p.y);
    return grid.walkable(x, y) && !occupied.has(key(p)) && (trail || key(p) !== key(position)) && !map.props.some(prop => !prop.walkable
      && x >= prop.x && x < prop.x + prop.w && y >= prop.y && y < prop.y + prop.d);
  };
  if (trail && (trail.x !== position.x || trail.y !== position.y) && safe(trail, true)) return { x: trail.x, y: trail.y, dir, action };
  const back = step[dir], ideal = { x: position.x - back.x, y: position.y - back.y };
  const candidates: TilePoint[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if (dx || dy) candidates.push({ x: Math.floor(position.x) + dx + 0.5, y: Math.floor(position.y) + dy + 0.5 });
  }
  candidates.sort((a, b) => Math.hypot(a.x - ideal.x, a.y - ideal.y) - Math.hypot(b.x - ideal.x, b.y - ideal.y) || a.y - b.y || a.x - b.x);
  const point = candidates.find(point => safe(point));
  return point ? { ...point, dir, action } : null;
}
