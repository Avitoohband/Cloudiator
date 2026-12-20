// Plan a build's words for points that are all placed, and its Try other points mode (2.0.4 part 3 Task 12; Avi, 2026-12-19, after a
// player report: a level 30 gladiator with all 140 points placed and the free reset used thought the planner was broken, since every
// change was raised back by the permanent-points rule). Try other points lets the player try another spread of the points earned and see
// the stats, or fight the practice dummy with them; nothing is saved or sent. Pure: the planner keeps the tried points, this places them.
import type { Attributes } from '@contracts/commands';

const ATTRIBUTES = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;

/** Under the counter when no point is left and the free reset is not on. */
export const ALL_PLACED_NOTE = 'Every point is placed, and placed points stay. New points come from Training and new levels; Respec comes later as a paid option.';
/** At the top of the attribute points while the player tries other points. */
export const TRY_NOTE = 'Trying other points: nothing is saved, and your build stays as it is.';

/**
 * One attribute of the tried points set to the number wanted (typed or stepped): a whole number from 0 up to the most it can take, the
 * points earned less the other attributes', so the sum is never above `earned`. A wanted number above that lands on it (+5 with 3 left
 * adds 3); one below 0 is 0. The other attributes and the allocation passed in are unchanged.
 */
export function tryPoints(allocation: Attributes, key: keyof Attributes, wanted: number, earned: number): Attributes {
  const others = ATTRIBUTES.reduce((sum, name) => (name === key ? sum : sum + allocation[name]), 0);
  const most = Math.max(0, earned - others);
  const count = Number.isFinite(wanted) ? Math.floor(wanted) : 0;
  return { ...allocation, [key]: Math.max(0, Math.min(most, count)) };
}
