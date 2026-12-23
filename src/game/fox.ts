// Patch 2.0.7, Task 13: the fox. Something with a red tail hides behind one tree outside the camp's fence, a different tree each game
// day (the UTC day the server counts, `find_fox` in supabase/sql/74-pets-fox.sql), and puts its tail out for about 1.5 s every 20 to
// 40 s. The first tap of the day finds it (`find-fox`); after that, for a visitor, or when the find fails, it only darts away.
// Never name the tree, the fox's place or the prize odds in any text a player sees (Avi: "A hint, not where").
import type { CommandResult, FindFoxCommand, FindFoxValue } from '@contracts/commands';
import { DAY_MS } from '@domain/daily-reward';
import type { MapData, MapProp } from './assets';
import { drawSlices } from './depth';
import { worldToScreen, type Rect } from './iso';

export type FoxFrame = 0 | 1 | 2 | 3 | 4;
/** An atlas frame's size and anchor (image px), as `loadAssetManifest` gives it. */
export type FoxArtFrame = { w: number; h: number; anchorX: number; anchorY: number };

/** One peek per 30 s block of the day, starting 0 to 10 s into it: one start to the next is 20 to 40 s. */
export const FOX_BLOCK_MS = 30_000;
const FOX_SPREAD_MS = 10_000;
/**
 * A peek (assets/source/generators/fox-tail.mjs): out (tip, half, rest), a flick, a swish, back in. 1.5 s in all. Frame 2 is the
 * rest pose, the one reduced motion shows still.
 */
const PEEK: readonly (readonly [FoxFrame, number])[] = [[0, 100], [1, 100], [2, 400], [3, 120], [2, 240], [4, 120], [2, 240], [1, 90], [0, 90]];
export const FOX_PEEK_MS = PEEK.reduce((sum, [, ms]) => sum + ms, 0);
/** After a dart the tail stays in at least this long (display clock), then comes back at its next peek. */
export const FOX_AWAY_MS = 20_000;
/** The dart: the tail pulls back through these frames, each this long (real time), then it is gone. */
export const FOX_DART: readonly FoxFrame[] = [1, 0];
export const FOX_DART_FRAME_MS = 60;
/** The smallest tap area round the tail, in CSS px (the pets' and the camp's touch target). */
export const FOX_AREA_CSS = 44;
/** The tail's base sits this far (px) above its tree's foot, on the trunk's edge read over these rows above it. */
const BASE_LIFT = 6;
const EDGE_ROWS = 3;

/** The UTC game day of a server time (the day `find_fox` counts). */
export const foxDay = (nowMs: number): number => Math.floor(nowMs / DAY_MS);

/** A 32-bit integer mix (lowbias32), so each day and block gets its own spread. */
function mix(n: number): number {
  let h = n | 0;
  h ^= h >>> 16; h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15; h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

/** The order the trees take in one round of as many days as there are trees (a shuffle seeded by the round). */
function roundOrder(count: number, round: number): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  let seed = mix(round ^ 0x5f0c);
  for (let i = count - 1; i > 0; i -= 1) {
    seed = mix(seed + i);
    const j = seed % (i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/**
 * Today's tree: each round of `trees.length` days visits every tree once, and a round never starts on the tree the last one ended on, so
 * the fox is never behind the same tree two days running.
 */
export function foxTree(trees: readonly string[], gameDay: number): string {
  const count = trees.length;
  if (count === 0) throw new Error('the fox needs at least one tree');
  if (count < 3) return trees[((gameDay % count) + count) % count];
  const round = Math.floor(gameDay / count);
  const order = roundOrder(count, round);
  if (order[0] === roundOrder(count, round - 1)[count - 1]) [order[0], order[1]] = [order[1], order[0]];
  return trees[order[gameDay - round * count]];
}

/** When the peek of the 30 s block holding `nowMs` starts (it may be later than `nowMs`). */
export function foxPeekAt(nowMs: number, gameDay: number): number {
  const block = Math.floor(nowMs / FOX_BLOCK_MS);
  return block * FOX_BLOCK_MS + (mix(block ^ mix(gameDay)) % (FOX_SPREAD_MS + 1));
}

/** The tail frame out at `nowMs`, or null while the fox keeps it in. Reduced motion: the rest pose (2), still, always. */
export function foxFrame(nowMs: number, gameDay: number, reduced: boolean): FoxFrame | null {
  if (reduced) return 2;
  let into = nowMs - foxPeekAt(nowMs, gameDay);
  if (into < 0 || into >= FOX_PEEK_MS) return null;
  for (const [frame, ms] of PEEK) {
    if (into < ms) return frame;
    into -= ms;
  }
  return null;
}

/** After a dart at `tapMs`: when the tail shows again, at the first peek at least `FOX_AWAY_MS` later. */
export function foxBackAt(tapMs: number, gameDay: number): number {
  const earliest = tapMs + FOX_AWAY_MS;
  const at = foxPeekAt(earliest, gameDay);
  return at >= earliest ? at : foxPeekAt(earliest + FOX_BLOCK_MS, gameDay);
}

/** Whether a tile lies outside the camp's fence (the palisade and the low rail, read from the map's own fence props). */
export function outsideFence(map: Pick<MapData, 'props'>): (x: number, y: number) => boolean {
  const fence = map.props.filter(p => /^(palisade|rail)-/.test(p.frame));
  const x0 = Math.min(...fence.map(p => p.x)), x1 = Math.max(...fence.map(p => p.x + p.w - 1));
  const y0 = Math.min(...fence.map(p => p.y)), y1 = Math.max(...fence.map(p => p.y + p.d - 1));
  return (x, y) => x < x0 || y < y0 || x > x1 || y > y1;
}

/**
 * Where the tail is drawn on a tree: its base on the trunk's edge (the first clear column beside the trunk), `BASE_LIFT` px above the
 * tree's foot, on the side away from the camp; `rect` is the tail image's box (world px) and `depth` sorts it just over its tree. `down`:
 * the tree stands on the near half of the camp, so the tap area reaches down, away from the camp (up on the far half).
 */
export type FoxSpot = { tree: string; x: number; y: number; side: 1 | -1; down: boolean; flip: boolean; rect: Rect; depth: number };

export function foxSpot(map: Pick<MapData, 'width' | 'height'>, tree: MapProp, frame: FoxArtFrame, tail: FoxArtFrame,
  alphaAt: (x: number, y: number) => number): FoxSpot {
  const north = worldToScreen(tree.x, tree.y);
  const foot = { x: north.x, y: north.y + 16 };
  const centre = worldToScreen(map.width / 2, map.height / 2);
  const side: 1 | -1 = foot.x >= centre.x ? 1 : -1;
  const row = frame.anchorY + 16 - BASE_LIFT;
  const solid = (col: number) => {
    for (let k = 0; k < EDGE_ROWS; k += 1) {
      const r = row - k;
      if (col >= 0 && col < frame.w && r >= 0 && r < frame.h && alphaAt(col, r) > 0) return true;
    }
    return false;
  };
  let col = frame.anchorX;
  while (col >= 0 && col < frame.w && solid(col)) col += side;
  const left = north.x - frame.anchorX;
  const x = side > 0 ? left + col : left + col + 1;
  const y = foot.y - BASE_LIFT;
  const rect = side > 0
    ? { x: x - tail.anchorX, y: y - tail.anchorY, width: tail.w, height: tail.h }
    : { x: x - (tail.w - tail.anchorX), y: y - tail.anchorY, width: tail.w, height: tail.h };
  const treeDepth = Math.max(...drawSlices(tree, { w: frame.w, anchorX: frame.anchorX }).map(s => s.depthOffset));
  return { tree: tree.id, x, y, side, down: foot.y > centre.y, flip: side < 0, rect, depth: north.y + treeDepth + 0.01 };
}

/**
 * The tail's tap area at a camera zoom (world px): a square of `FOX_AREA_CSS` CSS px, or the drawn tail when that is larger, holding the
 * tail at its corner by the trunk and reaching away from the camp, so it keeps clear of the camp's people.
 */
export function foxTapArea(spot: FoxSpot, zoom: number): Rect {
  const size = Math.max(FOX_AREA_CSS / zoom, spot.rect.width, spot.rect.height);
  return {
    x: spot.side > 0 ? spot.rect.x : spot.rect.x + spot.rect.width - size,
    y: spot.down ? spot.rect.y : spot.rect.y + spot.rect.height - size,
    width: size, height: size,
  };
}

const PRIZE_NAMES: Record<Exclude<FindFoxValue['prize'], 'gold'>, string> = { 'stamina-potion': 'a stamina potion', 'health-potion': 'a health potion' };

const amount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * What the find says: the gold, or the potion (and the gold it was sold for when the bag was full). Null (the fox only darts) for a prize
 * this client does not know or an answer it cannot read: a later server may add a prize kind (2.0.7 final review), and words for it
 * would need Avi's.
 */
export function foxWords(value: FindFoxValue): string | null {
  if (typeof value !== 'object' || value === null || !amount(value.gold) || !amount(value.soldFor)) return null;
  if (value.prize === 'gold') return `A red fox! It dropped ${value.gold} gold and ran.`;
  if (!Object.hasOwn(PRIZE_NAMES, value.prize)) return null;
  const found = `A red fox! It dropped ${PRIZE_NAMES[value.prize]} and ran.`;
  return value.soldFor > 0 ? `${found} Your bag was full, so you got ${value.soldFor} gold.` : found;
}

/**
 * A tap on the tail, for the page: a signed-in player's first tap of a day sends `find-fox` and holds the tail out until the answer,
 * then the fox darts away (with its words when it was found). `already-found`, a visitor (`send` gives null) or any failure only darts
 * it; a tap while a find is on its way sends nothing. A failed find keeps its operation id for the day's next tap, so a find the
 * server did record answers with its receipt instead of `already-found`.
 */
export function createFoxFinder(hooks: {
  send(command: FindFoxCommand): Promise<CommandResult<FindFoxValue>> | null;
  hold(held: boolean): void;
  dart(words: string | null): void;
  newOperationId(): string;
}) {
  let pending = false;
  let foundDay: number | null = null;
  let retry: { day: number; operationId: string } | null = null;
  return {
    tap(day: number) {
      if (pending) return;
      if (foundDay === day) { hooks.dart(null); return; }
      const operationId = retry?.day === day ? retry.operationId : hooks.newOperationId();
      const sent = hooks.send({ kind: 'find-fox', operationId });
      if (!sent) { hooks.dart(null); return; }
      pending = true;
      hooks.hold(true);
      const done = (words: string | null) => { pending = false; hooks.hold(false); hooks.dart(words); };
      sent.then(result => {
        if (result.ok || result.code === 'already-found') { foundDay = day; retry = null; }
        else retry = { day, operationId };
        done(result.ok ? foxWords(result.value) : null);
      }, () => { retry = { day, operationId }; done(null); });
    },
  };
}
