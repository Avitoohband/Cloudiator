// Task 9b (Avi, 2026-11-21, "Set aside at cutoff"): the health potions a fight may drink are set aside from its cutoff until it ends,
// and cannot be listed, sold or discarded until then. The server refuses that (conflict); these pure counts keep the card's controls
// within what it allows (SQL private.health_potion_spare).
import type { ItemInstance, OwnerState } from '@contracts/reads';

/** The health potions set aside for the gladiator's fights: 0 from an older server's read. */
export const healthPotionsSetAside = (owner: OwnerState): number => owner.healthPotionsSetAside ?? 0;

/**
 * The health potions that may leave the bag now: the units in free stacks (not listed or otherwise reserved, not in a queued build)
 * beyond those set aside.
 */
export function spareHealthPotions(owner: OwnerState): number {
  const free = owner.inventory.filter(item => item.catalogId === 'health-potion' && item.reservation === null
    && !owner.pendingBuild?.reservedItemIds.includes(item.id)).reduce((sum, item) => sum + item.quantity, 0);
  return Math.max(0, free - healthPotionsSetAside(owner));
}

/** How many units of a stack may be sold or discarded now: all of it, but of a health potion no more than the spare units. */
export function removableUnits(owner: OwnerState, item: ItemInstance): number {
  return item.catalogId === 'health-potion' ? Math.min(item.quantity, spareHealthPotions(owner)) : item.quantity;
}
