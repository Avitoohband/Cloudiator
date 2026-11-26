// Stacked duplicates (Patch 1.9, the approved stacks mockup): identical pieces share one tile with a count. Pure, so the Inventory
// and the My gladiator equip picker group the same way.
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { isPotion } from '@domain/potions';
import { upgradeOf } from '@domain/forge';
import { wearBadge } from './gear';

/** One tile: its pieces in the bag's order. `key` is the first piece's id, the id the tile and its card are known by. */
export type StackTile = { key: string; items: ItemInstance[] };

/**
 * Whether a piece may share a tile: not worn now or next, not listed, not reserved by anything (a queued build included), and not a
 * material (salvage is one piece with its own quantity). Each piece that fails keeps its own tile, so the Worn / Next / Listed tag
 * and the card say what is true of exactly that piece.
 */
export function isStackable(owner: OwnerState, item: ItemInstance): boolean {
  return item.catalogId !== CATALOG_V1.salvage.id && !isPotion(item.catalogId) && item.quantity === 1 && item.reservation === null
    && !owner.pendingBuild?.reservedItemIds.includes(item.id) && wearBadge(owner, item) === null;
}

/**
 * The kind pieces stack by: the catalog id (which holds the level and the rarity) and its catalog version (pieces of two versions may
 * differ), the level and rarity themselves, and the binding.
 */
function stackKind(item: ItemInstance): string {
  const kind = `${item.catalogId}|${item.catalogVersion}|${item.tier}|${item.rarity}|${item.binding}|${upgradeOf(item)}`;
  if (item.catalogVersion !== 'v2') return kind;
  const { damage, intervalMs, armor, weight, attributes } = item.stats;
  const { strength, agility, vitality, endurance, precision } = attributes;
  return `${kind}|${[damage, intervalMs, armor, weight, strength, agility, vitality, endurance, precision].join('|')}`;
}

/**
 * The tiles of `items`: stackable pieces of one kind (the catalog id and version, which hold the level and the rarity, and the binding)
 * share the tile of the first of them; every other piece is a tile of its own. Tiles keep the order of their first piece.
 */
export function groupStacks(items: readonly ItemInstance[], canStack: (item: ItemInstance) => boolean): StackTile[] {
  const tiles: StackTile[] = [], stacks = new Map<string, StackTile>();
  for (const item of items) {
    if (!canStack(item)) { tiles.push({ key: item.id, items: [item] }); continue; }
    const kind = stackKind(item), stack = stacks.get(kind);
    if (stack) stack.items.push(item);
    else { const tile = { key: item.id, items: [item] }; stacks.set(kind, tile); tiles.push(tile); }
  }
  return tiles;
}

/**
 * The pieces a sale of `quantity` takes from a tile, in the order they are sold: from the end of the stack, so its first piece (the
 * one that names the tile and its card) is sold last. Empty when `quantity` is not a whole number from 1 to the tile's size.
 */
export function stackSaleItems(tile: StackTile, quantity: number): ItemInstance[] {
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > tile.items.length) return [];
  return tile.items.slice(tile.items.length - quantity).reverse();
}

/**
 * Whether `item`, once it is free again (an undone wear), goes back into a stack: another free piece of its kind is in the bag. The
 * Inventory and My gladiator's picker word Undo by it ("Swap undone. Sword is back in the stack.").
 */
export function joinsStack(owner: OwnerState, item: ItemInstance): boolean {
  const kind = stackKind(item);
  return owner.inventory.some(other => other.id !== item.id && stackKind(other) === kind && isStackable(owner, other));
}
