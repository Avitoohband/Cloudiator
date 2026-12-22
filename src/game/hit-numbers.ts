// Where the raid's damage numbers stand (2.0.6 final wave). A number keeps its place from its hit's first moment to its last, so it never
// hops sideways when another one ends, and it is clear of every name tag for its whole way up and of every other number. All numbers rise at
// the same speed, so two that are apart now stay apart.
export type Box = { left: number; top: number; right: number; bottom: number };
/** A placed number: the middle of its bottom edge before it rises, its size, and how far it has risen. */
export type NumberSpot = { x: number; bottom: number; width: number; height: number; rise: number };

/** How far a number rises in all. */
export const NUMBER_RISE = 22;
const GAP = 4;
/** A name tag follows its fighter's lunge sideways, so a new number is placed this much clear of it. */
const SWAY = 8;
/** How far aside of its target a number may stand (px), in what steps, and what a step aside weighs against going higher. */
const REACH = 44, STEP = 2, ASIDE = 0.5;
/** What leaving the view at the top weighs. */
const UNSEEN = 4;
const EDGE = 0.01;

/** Whether two boxes lie closer than `aside` sideways and over each other in height (edges that only meet do not touch). */
const touches = (a: Box, b: Box, aside: number) => a.left < b.right + aside - EDGE && b.left < a.right + aside - EDGE && a.top < b.bottom - EDGE && b.top < a.bottom - EDGE;
const box = (spot: NumberSpot, risen: number): Box => ({ left: spot.x - spot.width / 2, right: spot.x + spot.width / 2, top: spot.bottom - spot.height - risen, bottom: spot.bottom - spot.rise });

/** The spot, lifted over each thing it touches until it touches none: a name anywhere on its way up, another number where that one is now. */
function lifted(spot: NumberSpot, tags: readonly Box[], others: readonly NumberSpot[], sway: number): NumberSpot {
  const numbers = others.map(other => box(other, other.rise));
  let bottom = spot.bottom;
  for (let turn = 0; turn <= tags.length + numbers.length; turn++) {
    const at = { ...spot, bottom }, way = box(at, NUMBER_RISE), now = box(at, spot.rise);
    const over = [...tags.filter(tag => touches(way, tag, sway)).map(tag => tag.top - GAP),
      ...numbers.filter(other => touches(now, other, GAP)).map(other => other.top - GAP + spot.rise)];
    if (!over.length) break;
    bottom = Math.min(...over);
  }
  return { ...spot, bottom };
}

/** The place of a new number over its target: in the middle just over the name, else the nearest free place beside it or higher, inside the view. */
export function placeNumber(size: { width: number; height: number; rise?: number }, over: { x: number; bottom: number }, tags: readonly Box[], others: readonly NumberSpot[],
  viewTop = -Infinity): NumberSpot {
  let best: NumberSpot | null = null, least = Infinity;
  for (let aside = 0; aside <= REACH; aside += STEP) for (const side of aside ? [1, -1] : [1]) {
    const spot = lifted({ x: over.x + side * aside, bottom: over.bottom, rise: 0, ...size }, tags, others, SWAY);
    const cost = over.bottom - spot.bottom + aside * ASIDE + UNSEEN * Math.max(0, viewTop - (spot.bottom - spot.height - NUMBER_RISE));
    if (cost < least - EDGE) { best = spot; least = cost; }
  }
  return best!;
}

/** A placed number a moment later: where it was, or higher when a name tag has come under it. */
export const keepNumber = (spot: NumberSpot, tags: readonly Box[], others: readonly NumberSpot[]): NumberSpot => lifted(spot, tags, others, 0);
