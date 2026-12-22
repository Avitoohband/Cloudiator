import type { ItemInstance, OwnerState } from '@contracts/reads';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';
import { refusalText, saleReason } from '../inventory/refusal-text';
import { reservationWords } from '../inventory/reservation-text';

export const salvageButton = (n: number) => `Salvage for ${n}`;
export const salvageLine = (n: number) => `Salvage gives ${n} salvage for the forge, account-bound gear too.`;
// The refund form (approved by Avi 2026-11-21): an upgraded weapon returns the salvage its upgrades cost; n is the total
export const salvageBody = (name: string, n: number, tier: number, refund = 0) => refund > 0
  ? `You get ${n} salvage: ${n - refund} for level ${tier} and ${refund} back from its upgrades. The ${name} is gone for good: salvage cannot be undone or bought back.`
  : `You get ${n} salvage (level ${tier}). The ${name} is gone for good: salvage cannot be undone or bought back.`;
export const salvageDone = (name: string, n: number, owned: number) => `Salvaged the ${name}: +${n} salvage. You have ${owned} salvage.`;

// Salvage several pieces of one tile (Avi, 2026-12-07: "for item salvage, add an option to do for multiply, like selling"): a stack's Salvage
// button words its count, progress and outcome as Sell words a sale of several pieces.
/** A stack's Salvage button (in its Sell or salvage box) for `quantity` pieces of `name`, `each` the salvage one piece gives: "Salvage 2 × Sword · 4 salvage". */
export const salvageTileButton = (name: string, quantity: number, each: number) => quantity > 1 ? `Salvage ${quantity} × ${name} · ${quantity * each} salvage` : `Salvage ${name} · ${each} salvage`;
/** The confirmation's heading: one piece as before ("Salvage the Sword?"), several with their count ("Salvage 3 × Sword?"). */
export const salvageHeading = (name: string, count = 1) => count > 1 ? `Salvage ${count} × ${name}?` : `Salvage the ${name}?`;
/** The confirmation's words for `count` (2 or more) pieces that give `each` salvage apiece, `refund` of it back from each one's upgrades. */
export const salvageSeveralBody = (count: number, each: number, tier: number, refund = 0) => refund > 0
  ? `You get ${count * each} salvage: ${count * (each - refund)} for level ${tier} and ${count * refund} back from their upgrades. They are gone for good: salvage cannot be undone or bought back.`
  : `You get ${count * each} salvage (level ${tier}, ${each} each). They are gone for good: salvage cannot be undone or bought back.`;
export const salvageProgress = (name: string, done: number, total: number) => `Salvaging ${name}: ${done} of ${total} salvaged`;
export const salvageSeveralDone = (name: string, count: number, n: number, owned: number) => `Salvaged ${count} × ${name}: +${n} salvage. You have ${owned} salvage.`;
/** What a run salvaged before it stopped ("Salvaged 1 of 3 Sword: +2 salvage. "), or '' when nothing was. */
export const salvagedPart = (done: number, total: number, name: string, n: number) => done ? `Salvaged ${done} of ${total} ${name}: +${n} salvage. ` : '';
/** The line a run ends with when piece `at` was refused with `code`, after `part` (`salvagedPart`); `action-limit` says the approved sentence. */
export const salvageRunRefusal = (part: string, at: number, code: string) => code === 'action-limit' ? `${part || 'Nothing was salvaged. '}${ACTION_LIMIT_TEXT}`
  : `${part || 'Nothing was salvaged. '}Salvaging piece ${at} was refused: ${code === 'inventory-full' ? 'your bag is full' : saleReason(code)}. Review the updated items and salvage the rest again.`;
/** The line a run ends with when the answer for piece `at` was lost: it may or may not have been salvaged. */
export const salvageRunUnknown = (part: string, at: number) => `${part}The result of salvaging piece ${at} is unknown; check your salvage. Review the updated items and salvage the rest again.`;
export const forgeDone = (name: string, upgrade: number, before: number, after: number, left: number) => `Upgraded to ${name} +${upgrade}: Damage ${before} → ${after}. ${left} salvage left.`;
export const spendableSalvage = (owner: OwnerState) => owner.inventory.filter(item => item.catalogId === 'salvage' && item.reservation === null && !owner.pendingBuild?.reservedItemIds.includes(item.id)).reduce((n, item) => n + item.quantity, 0);
/** Worn and queued weapons can be upgraded; a listing or another reservation holds the item out of the forge. */
export const forgeBlock = (item: ItemInstance) => item.reservation?.kind === 'listing' ? 'Listed for sale'
  : item.reservation && !['equipment', 'pending-build'].includes(item.reservation.kind) ? reservationWords(item.reservation.kind) : null;
/** These refusals reload the owner; the card then explains the current cost, balance, upgrade or absence. */
export const forgeRefusal = (code: string) => ['insufficient-funds', 'invalid', 'not-found', 'conflict'].includes(code) ? null : refusalText(false, code, 'forge-upgrade');
