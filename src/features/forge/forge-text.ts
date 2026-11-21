import type { ItemInstance, OwnerState } from '@contracts/reads';
import { refusalText } from '../inventory/refusal-text';

export const salvageButton = (n: number) => `Salvage for ${n}`;
export const salvageLine = (n: number) => `Salvage gives ${n} salvage for the forge, account-bound gear too.`;
// The refund form (approved by Avi 2026-11-21): an upgraded weapon returns the salvage its upgrades cost; n is the total
export const salvageBody = (name: string, n: number, tier: number, refund = 0) => refund > 0
  ? `You get ${n} salvage: ${n - refund} for level ${tier} and ${refund} back from its upgrades. The ${name} is gone for good: salvage cannot be undone or bought back.`
  : `You get ${n} salvage (level ${tier}). The ${name} is gone for good: salvage cannot be undone or bought back.`;
export const salvageDone = (name: string, n: number, owned: number) => `Salvaged the ${name}: +${n} salvage. You have ${owned} salvage.`;
export const forgeDone = (name: string, upgrade: number, before: number, after: number, left: number) => `Upgraded to ${name} +${upgrade}: Damage ${before} → ${after}. ${left} salvage left.`;
export const spendableSalvage = (owner: OwnerState) => owner.inventory.filter(item => item.catalogId === 'salvage' && item.reservation === null && !owner.pendingBuild?.reservedItemIds.includes(item.id)).reduce((n, item) => n + item.quantity, 0);
/** Worn and queued weapons can be upgraded; a listing or another reservation holds the item out of the forge. */
export const forgeBlock = (item: ItemInstance) => item.reservation?.kind === 'listing' ? 'Listed for sale'
  : item.reservation && !['equipment', 'pending-build'].includes(item.reservation.kind) ? `Reserved: ${item.reservation.kind}` : null;
/** These refusals reload the owner; the card then explains the current cost, balance, upgrade or absence. */
export const forgeRefusal = (code: string) => ['insufficient-funds', 'invalid', 'not-found', 'conflict'].includes(code) ? null : refusalText(false, code, 'forge-upgrade');
