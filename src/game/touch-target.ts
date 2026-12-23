/** A world-space box a touch can land on (an NPC's hit box). */
export type TouchBox = { id: string; x: number; y: number; width: number; height: number };

/** How far from a body a finger may land and still count as touching it, in CSS pixels (about a thumb's pad). */
export const TOUCH_REACH_CSS_PX = 22;

/**
 * The box nearest a touch within `reach` (same units as the point), or null. The distance is 0 inside a box, otherwise
 * to its nearest edge or corner; a tie goes to the box in front (the larger bottom edge).
 */
export function nearestTouchTarget(point: { x: number; y: number }, boxes: readonly TouchBox[], reach: number): string | null {
  let best: { id: string; distance: number; bottom: number } | null = null;
  for (const box of boxes) {
    const dx = Math.max(box.x - point.x, 0, point.x - (box.x + box.width));
    const dy = Math.max(box.y - point.y, 0, point.y - (box.y + box.height));
    const distance = Math.hypot(dx, dy);
    if (distance > reach) continue;
    const bottom = box.y + box.height;
    if (!best || distance < best.distance || (distance === best.distance && bottom > best.bottom)) best = { id: box.id, distance, bottom };
  }
  return best ? best.id : null;
}

/** The NPC a finger's tap talks to: none when the tap landed on a player's pet (2.0.7), whose bubble opens instead. */
export function touchTalkTarget(point: { x: number; y: number }, boxes: readonly TouchBox[], reach: number, onAnimal: boolean): string | null {
  return onAnimal ? null : nearestTouchTarget(point, boxes, reach);
}
