// 2.0.4 part 3 Task 11 (Avi, 19 Dec: "add multi select in items for salvage or sell"; ideas log 217): Inventory's Select mode. Pure, so the
// panel only lays it out: which pieces may be picked, what the picked pieces are now, and what they sell or salvage for. Only gear is picked
// (weapons and armor): potions and salvage keep their card's quantity box. A reserved piece is never picked, and says why in player words.
// The panel sends one `sell-item` or `salvage-item` per piece, in a row (`runPieces`), as a stack's sale already does: no new command.
import type { ItemInstance, OwnerState } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { npcSaleValue } from '@domain/inventory';
import { isPotion } from '@domain/potions';
import { salvageYield } from '@domain/forge';
import type { Rules } from '@domain/types';
import { isWearable, nextEquipment } from './gear';
import { removableUnits } from './set-aside';
import { reservationWords } from './reservation-text';
import { groupStacks, isStackable } from './stacks';

export type PickCheck = { ok: true } | { ok: false; reason: string };
export type PickTotals = { count: number; sellable: number; gold: number; salvageable: number; salvage: number };

const isWornNow = (owner: OwnerState, item: ItemInstance) => item.reservation?.kind === 'equipment' || Object.values(owner.currentBuild.equipment).includes(item.id);
const isQueued = (owner: OwnerState, item: ItemInstance) => item.reservation?.kind === 'pending-build' || !!owner.pendingBuild?.reservedItemIds.includes(item.id)
  || (owner.pendingBuild !== null && Object.values(nextEquipment(owner)).includes(item.id));

/**
 * Whether a piece may be picked: gear only, and nothing holds it (worn now, queued to wear, listed on the Marketplace, set aside for a
 * fight). The reason is the tile's description in Select mode. A health potion the fights hold says that first: it is the truer reason.
 */
export function canPick(owner: OwnerState, item: ItemInstance): PickCheck {
  if (item.catalogId === 'health-potion' && removableUnits(owner, item) === 0 && (owner.healthPotionsSetAside ?? 0) > 0) return { ok: false, reason: 'Set aside for a fight' };
  if (isPotion(item.catalogId)) return { ok: false, reason: 'Potions are sold from their card' };
  if (item.catalogId === CATALOG_V1.salvage.id) return { ok: false, reason: 'Salvage is sold from its card' };
  if (!isWearable(item) || item.quantity !== 1) return { ok: false, reason: 'Sold from its card' };
  if (item.reservation?.kind === 'listing') return { ok: false, reason: 'Listed for sale' };
  if (isWornNow(owner, item)) return { ok: false, reason: 'Worn: change gear first' };
  if (isQueued(owner, item)) return { ok: false, reason: 'Queued to wear: change gear first' };
  if (item.reservation !== null) return { ok: false, reason: reservationWords(item.reservation.kind) };
  return { ok: true };
}

/**
 * What the picked pieces come to: how many, how many an NPC buys and for how much gold (`npcSaleValue`; an account-bound or renown piece is
 * not bought), and how many give salvage and how much (`salvageYield`; null is none).
 */
export function pickTotals(items: readonly ItemInstance[], rules: Rules): PickTotals {
  const totals: PickTotals = { count: items.length, sellable: 0, gold: 0, salvageable: 0, salvage: 0 };
  for (const item of items) {
    const gold = npcSaleValue(item, CATALOG_V1, rules), salvage = salvageYield(item);
    if (gold !== null) { totals.sellable += 1; totals.gold += gold; }
    if (salvage !== null) { totals.salvageable += 1; totals.salvage += salvage; }
  }
  return totals;
}

/**
 * The pieces the picks stand for now, in the bag's order: a pick is a tile's key (its first piece's id), and a stack's tile stands for all
 * its free pieces. A piece that has since been worn, queued, listed or has left the bag drops out (`canPick`), so the bar and the
 * confirmation always say what would really be sent.
 */
export function pickedPieces(owner: OwnerState, picked: ReadonlySet<string>): ItemInstance[] {
  return pickedTiles(owner, picked).flat();
}

/**
 * The same pieces in the order a run sends them: the picked tiles in the bag's order, each stack from its end, as a stack's own sale takes
 * them (`stackSaleItems`). A stack's first piece is its tile's key, so its pick: sent last, a run that stops keeps the rest of it picked.
 */
export function pickedRun(owner: OwnerState, picked: ReadonlySet<string>): ItemInstance[] {
  return pickedTiles(owner, picked).flatMap(pieces => [...pieces].reverse());
}

function pickedTiles(owner: OwnerState, picked: ReadonlySet<string>): ItemInstance[][] {
  if (picked.size === 0) return [];
  return groupStacks(owner.inventory, item => isStackable(owner, item)).filter(tile => picked.has(tile.key))
    .map(tile => tile.items.filter(item => canPick(owner, item).ok)).filter(pieces => pieces.length > 0);
}
