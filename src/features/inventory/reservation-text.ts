// 2.0.6 Task 17 fix round 1: what a held piece says, in player words (never the contract's own kind names: Avi, "no internal names on screen").
import type { ItemInstance } from '@contracts/reads';

type Kind = NonNullable<ItemInstance['reservation']>['kind'];

const WORDS: Record<Kind, string> = {
  equipment: 'Worn right now',
  'pending-build': 'Kept for your next gear change',
  listing: 'Listed for sale',
};

/** One line for a reservation kind, shared by the item card, the Forge card and the pick refusals. */
export const reservationWords = (kind: Kind): string => WORDS[kind] ?? 'Kept for something else';
