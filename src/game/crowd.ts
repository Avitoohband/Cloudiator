// Where a camp crowd stands (Patch 2.0.3; Avi, 2026-12-04: gladiators at the market "drawn on top of the stall roof";
// 2026-12-05: "when evening and there arena fights, the npcs are crowding around the arena"): on free ground, never behind
// a stall roof, the Arena wall or a tree, and spread out, never on top of each other.
//
// On screen a tile's neighbour one step along both axes (x+1, y+1) stands in the same column, 32 px lower, so the two
// bodies overlap; a neighbour along one axis stands 32 px to the side, shoulder to shoulder; (x+1, y-1) is 64 px to the side.
import type { MapData, MapZone, TilePoint } from './assets';
import { hidesActor, type PlacedImage } from './depth';
import { tileCentre } from './iso';

const key = (x: number, y: number) => `${x},${y}`;

/**
 * An occluding prop as drawn: its placed image with its slices, its frame's alpha at image-local pixels, and its layer (an
 * object-layer prop when left out; a foreground prop's slices are drawn after everyone).
 */
export type Occluder = { image: PlacedImage; alphaAt(x: number, y: number): number; layer?: 'object' | 'foreground' };

/**
 * Points at and just below a gladiator's feet (relative to its tile centre). Covered by a prop drawn after it, the
 * gladiator seems to stand on that prop, its feet on the edge of the Arena wall, even when its body shows.
 */
const FEET_SAMPLES: readonly { dx: number; dy: number }[] = [-6, 0, 6].flatMap(dx => [0, 3].map(dy => ({ dx, dy })));

function coversFeet(image: PlacedImage, alphaAt: Occluder['alphaAt'], feet: { x: number; y: number }): boolean {
  for (const { dx, dy } of FEET_SAMPLES) {
    const x = Math.floor(feet.x + dx);
    const y = Math.floor(feet.y + dy);
    if (x < image.left || x >= image.left + image.width || y < image.top || y >= image.top + image.height) continue;
    const slice = image.slices.find(s => x >= s.x0 && x < s.x1);
    if (slice && slice.depth > feet.y && alphaAt(x - image.left, y - image.top) > 0) return true;
  }
  return false;
}

/** How far past the Arena wall a crowd may stand: the spectator ring (`spectatorSpots`) and a tile more. */
const AROUND_ARENA = 3.6;

/** The tiles a crowd may stand on: the walkable tiles of the camp zones and of the ground just around the Arena wall. */
export function crowdTiles(map: MapData): TilePoint[] {
  const tiles: TilePoint[] = [];
  for (let y = 0; y < map.height; y += 1) for (let x = 0; x < map.width; x += 1) {
    if (map.walkable[y]?.[x] !== '1') continue;
    const inZone = map.zones.some(({ bounds: b }) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h);
    const nearArena = !!map.arena && Math.hypot(x + 0.5 - map.arena.centre[0], y + 0.5 - map.arena.centre[1]) <= map.arena.radius + AROUND_ARENA;
    if (inZone || nearArena) tiles.push({ x, y });
  }
  return tiles;
}

/**
 * Of `tiles`, those where an occluder's opaque pixels, drawn after a gladiator standing there, cover its body or its feet:
 * it would stand behind a stall roof, the Arena wall or a tree, with only its head and name showing, or seem to stand on
 * the wall's edge. A foreground occluder's slices are drawn after everyone, so any body or feet sample it covers counts.
 */
export function hiddenTiles(tiles: Iterable<TilePoint>, occluders: readonly Occluder[]): Set<string> {
  const hidden = new Set<string>();
  for (const { x, y } of tiles) {
    const feet = tileCentre(x, y);
    for (const { image, alphaAt } of occluders) {
      // The body is drawn up to 40 px above the feet (`BODY_SAMPLES`), the feet samples reach 3 px below and 6 px aside.
      if (feet.x < image.left - 8 || feet.x >= image.left + image.width + 8 || feet.y - 40 >= image.top + image.height || feet.y + 4 <= image.top) continue;
      if (hidesActor(image, alphaAt, feet) || coversFeet(image, alphaAt, feet)) { hidden.add(key(x, y)); break; }
    }
  }
  return hidden;
}

/**
 * The crowd tiles nobody is placed on (`LayoutOptions.blocked`, the camp scene's `blockHiddenTiles`): those an object-layer
 * prop hides (`hiddenTiles`), and those a foreground prop, drawn over everyone, covers (the Meadow camp, 2.0.4: the gate
 * arch's two columns hide a whole body, final review I2). The map's authored stations keep their places under a foreground
 * prop: the arch's rope and rim cross two of the 21 samples of the Gate Guard's post and departure-0, as Avi approved the gate
 * (tests/assets/camp-capacity.test.ts pins them).
 */
export function blockedCrowdTiles(map: MapData, occluders: readonly Occluder[]): Set<string> {
  const tiles = crowdTiles(map);
  const stations = new Set(map.zones.flatMap(zone => zone.stations.map(s => key(s.x, s.y))));
  return new Set([
    ...hiddenTiles(tiles, occluders.filter(o => o.layer !== 'foreground')),
    ...hiddenTiles(tiles.filter(t => !stations.has(key(t.x, t.y))), occluders.filter(o => o.layer === 'foreground')),
  ]);
}

/**
 * How much someone on `tile` crowds the people standing on `people`: 2 when their bodies overlap (the tile just behind
 * or in front, in the same screen column), 1 when they stand shoulder to shoulder (a neighbour along one axis), else 0.
 */
export function crowding({ x, y }: TilePoint, people: ReadonlySet<string>): 0 | 1 | 2 {
  if (people.has(key(x + 1, y + 1)) || people.has(key(x - 1, y - 1))) return 2;
  if (people.has(key(x + 1, y)) || people.has(key(x - 1, y)) || people.has(key(x, y + 1)) || people.has(key(x, y - 1))) return 1;
  return 0;
}

/**
 * `spots` reordered so the first ones stand apart: first every spot that crowds none of the spots taken before it, in the
 * given order, then those that only stand shoulder to shoulder, then the rest. Whoever takes the first spots stands
 * spread out; the order is unchanged among spots of one kind.
 */
export function spreadOut<T extends TilePoint>(spots: readonly T[]): T[] {
  const chosen: T[] = [];
  const people = new Set<string>();
  let left = [...spots];
  for (const most of [0, 1, 2] as const) {
    const later: T[] = [];
    for (const spot of left) {
      if (crowding(spot, people) <= most) { chosen.push(spot); people.add(key(spot.x, spot.y)); } else later.push(spot);
    }
    left = later;
  }
  return chosen;
}

/** Where the idle gather in each zone (2.0.6), by station kind: the seats round the fire and the tables, the dummies, the stalls' fronts. */
export const IDLE_SPOTS: Readonly<Record<string, readonly string[]>> = { rest: ['sit', 'eat'], training: ['practice'], merchants: ['browse'] };
/** An idle gladiator with no such spot of its own stays within this many tiles of one while a tile there is free. */
export const BESIDE_TILES = 3;

/** Distance (tiles) from a tile to the nearest spot where the idle of a zone gather; endless in a zone with none. */
export function idleSpotDistance(map: MapData, zoneId: MapZone['id'], { x, y }: TilePoint): number {
  const kinds = IDLE_SPOTS[zoneId] ?? [];
  const spots = map.zones.find(z => z.id === zoneId)?.stations.filter(s => !s.npc && kinds.includes(s.kind)) ?? [];
  return Math.min(Infinity, ...spots.map(s => Math.hypot(s.x - x, s.y - y)));
}

/**
 * How far past the Arena's wall circle its stonework is drawn behind someone standing outside it, feet to head: 2.8 tiles at
 * most in the zones where the idle gather (tests/domain/camp-crowd.test.ts checks it against the Meadow Arena's art).
 */
const ARENA_WALL_REACH = 3;
/** Whether a tile is inside the Arena, on its wall or right against it. */
export function atArenaWall(map: MapData, { x, y }: TilePoint): boolean {
  return !!map.arena && Math.hypot(x + 0.5 - map.arena.centre[0], y + 0.5 - map.arena.centre[1]) <= map.arena.radius + ARENA_WALL_REACH;
}

/** Of two ranks of a spot, the smaller number wins, first number first: whether `a` comes before `b`. */
export function ranksBefore(a: readonly number[], b: readonly number[]): boolean {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] < b[i];
  return false;
}

const BED_TILES = new WeakMap<MapData, Set<string>>();
/**
 * Every tile of a bed: the floor prop whose first tile is a sleep station, and the rest of its footprint. A sleeper lies along
 * its bed onto the foot tile (Task 11b), so no overflow gladiator is put on a bed.
 */
function bedTiles(map: MapData): Set<string> {
  let tiles = BED_TILES.get(map);
  if (tiles) return tiles;
  tiles = new Set();
  const sleep = new Set(map.zones.flatMap(z => z.stations).filter(s => s.kind === 'sleep').map(s => `${s.x},${s.y}`));
  for (const p of map.props) {
    if (p.layer !== 'floor' || !sleep.has(`${p.x},${p.y}`)) continue;
    for (let dy = 0; dy < p.d; dy += 1) for (let dx = 0; dx < p.w; dx += 1) tiles.add(`${p.x + dx},${p.y + dy}`);
  }
  BED_TILES.set(map, tiles);
  return tiles;
}

/**
 * Free walkable tiles of a zone, excluding NPC posts, beds, the camp gate (everyone leaving or arriving walks through it;
 * 2.0.3) and, for the arena, everything outside the wall and the sparring-ring tiles, which stay free for revealed bouts.
 */
export function freeTiles(map: MapData, zoneId: MapZone['id'], taken: ReadonlySet<string>): TilePoint[] {
  const zone = map.zones.find(z => z.id === zoneId)!;
  const rings = zoneId === 'arena' ? new Set(zone.stations.filter(s => s.kind === 'arena-ring').map(s => `${s.x},${s.y}`)) : null;
  const beds = bedTiles(map);
  const gates = new Set(zone.stations.filter(s => s.kind === 'gate').map(s => `${s.x},${s.y}`));
  const tiles: TilePoint[] = [];
  const { x: bx, y: by, w, h } = zone.bounds;
  for (let y = by; y < by + h; y += 1) for (let x = bx; x < bx + w; x += 1) {
    if (map.walkable[y]?.[x] !== '1' || taken.has(`${x},${y}`) || rings?.has(`${x},${y}`) || beds.has(`${x},${y}`) || gates.has(`${x},${y}`)) continue;
    if (zoneId === 'arena' && map.arena && Math.hypot(x + 0.5 - map.arena.centre[0], y + 0.5 - map.arena.centre[1]) > map.arena.radius - 1.1) continue;
    tiles.push({ x, y });
  }
  return tiles;
}
