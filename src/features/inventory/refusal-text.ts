// What a refused command says in the Inventory and shops menu: a trade (buy, sell, discard), a buy back and a gear change, and the line a
// sale of several pieces ends with when one of its sales is refused. Pure, so the panel only shows it. 2.0 (SQL34 A1): over the account's
// 1,000 receipted commands of the game day, every one of them says the approved sentence (`ACTION_LIMIT_TEXT`).
// 2.0.4 part 3 Task 11: the lines of Select mode's picked items (the bar, the confirmation, the run and its outcome) are here too.
import type { ItemInstance } from '@contracts/reads';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';
import { BUY_BACK } from '@domain/feedback';
import { gearRefusal } from './gear';
import { itemName } from './item-presentation';

/** Why a refused sale was refused, as one clause of the partial result ("Sale 2 was refused: <reason>"). */
export const saleReason = (code: string) => code === 'invalid' ? 'that piece is reserved' : code === 'conflict' ? 'your inventory changed' : code === 'not-found' ? 'that item is no longer in your inventory'
  : code === 'processing' ? 'the world is processing previous results' : code === 'unavailable' ? 'the request could not be confirmed'
    : code === 'rate-limited' ? 'too many requests, try again shortly' : code === 'sold' ? 'it was sold on the Marketplace'
      : code === 'expired' ? 'its Marketplace listing expired' : `the server answered ${code}`;
/**
 * The line a sale of several pieces ends with when sale `at` was refused with `code`, after `soldPart` (what was sold before it, or ''):
 * the refused sale's clause (`saleReason`), or for `action-limit` the approved sentence itself (no more sales today).
 */
export const saleRunRefusal = (soldPart: string, at: number, code: string) => code === 'action-limit' ? `${soldPart || 'Nothing was sold. '}${ACTION_LIMIT_TEXT}`
  : `${soldPart || 'Nothing was sold. '}Sale ${at} was refused: ${saleReason(code)}. Review the updated items and sell the rest again.`;
/** The line a sale of several pieces ends with when the answer for sale `at` was lost, after `soldPart`: it may or may not have happened. */
export const saleRunUnknown = (soldPart: string, at: number) =>
  `${soldPart}The result of sale ${at} is unknown; check your gold. Review the updated items and sell the rest again.`;

/**
 * What a refused buy back says (patch 1.9): a sale the server no longer lists (an earlier game day, outside the last 10, bought back) and a
 * stale preparation both read the list again; gold and the bag in the card's own words. Null: the trade's words.
 */
export const buyBackRefusal = (code: string) => code === 'action-limit' ? ACTION_LIMIT_TEXT
  : code === 'expired' || code === 'not-found' ? 'This sale can no longer be bought back. The list is up to date.'
    : code === 'conflict' ? 'Your items changed. Review the updated list and try again.'
      : code === 'insufficient-funds' ? 'Not enough available gold. Held fees cannot be spent.'
        : code === 'inventory-full' ? 'Your bag is full. Free a slot and try again.' : null;
/** What a refused command says: a gear change in the gear's words (`gearRefusal`), a buy back in its own, a trade in its own. */
export const refusalText = (gear: boolean, code: string, kind?: string) => gear ? gearRefusal(code) : (kind === 'buy-back' && buyBackRefusal(code))
  || (code === 'action-limit' ? ACTION_LIMIT_TEXT
  : code === 'processing' ? 'The world is processing previous results. Retry shortly.'
  : code === 'unavailable' ? 'This request could not be confirmed. Retry the same request.'
    : code === 'inventory-full' ? 'Your inventory is full. Clear enough slots and try again.'
      : code === 'insufficient-funds' ? 'Not enough available currency. Held fees cannot be spent.'
        : code === 'conflict' ? 'Your inventory changed or this cosmetic is already owned. Review the refreshed state.'
          : code === 'sold' ? 'This item was sold on the Marketplace. Review the refreshed inventory.'
            : code === 'expired' ? 'Its Marketplace listing has expired and the item is back. Review the refreshed inventory.'
              : `Request rejected: ${code}.`);

// ---- 2.0.4 part 3 Task 11: Select mode's picked items (Avi, 19 Dec: "add multi select in items for salvage or sell") ----------------------
/** Numbers of 1,000 and more with a comma, as every price in the menus. */
const amount = (n: number) => n.toLocaleString('en-US');
const items = (count: number) => `${count} item${count === 1 ? '' : 's'}`;
export type PickAction = 'sell' | 'salvage';
/** The bar's count: pieces, a stack's tile counting each of its pieces. */
export const pickedCount = (count: number) => `${count} picked`;
export const pickedSellButton = (gold: number) => `Sell · ${amount(gold)} gold`;
export const pickedSalvageButton = (salvage: number) => `Salvage · ${amount(salvage)} salvage`;
/** Why a bar button is off: `count` picked pieces do not support it (an account-bound piece the NPC does not buy). */
export const pickedWhy = (action: PickAction, count: number) =>
  `${count} picked item${count === 1 ? '' : 's'} can’t be ${action === 'sell' ? 'sold' : 'salvaged'}.`;
/** The confirmation's heading: "Sell 3 items for 45 gold?", "Salvage 3 items for 6 salvage?". */
export const pickedHeading = (action: PickAction, count: number, total: number) =>
  action === 'sell' ? `Sell ${items(count)} for ${amount(total)} gold?` : `Salvage ${items(count)} for ${amount(total)} salvage?`;
export const pickedConfirmButton = (action: PickAction, count: number) => `${action === 'sell' ? 'Sell' : 'Salvage'} ${items(count)}`;
export const PICKED_SALVAGE_NOTE = 'Salvage cannot be undone or bought back.';
/** The most names the confirmation lists before "and <n> more". */
export const PICKED_NAME_LINES = 6;
/**
 * The confirmation's list: one line per kind of piece ("Sword, level 1 common", "3 × Light boots, level 1 common"), in the bag's order, at
 * most `PICKED_NAME_LINES`, then "and <n> more" for the pieces not named.
 */
export function pickedNames(pieces: readonly ItemInstance[]): string[] {
  const lines = new Map<string, number>();
  for (const piece of pieces) {
    const label = `${itemName(piece)}, level ${piece.tier} ${piece.rarity}`;
    lines.set(label, (lines.get(label) ?? 0) + 1);
  }
  const all = [...lines].map(([label, count]) => ({ text: count > 1 ? `${count} × ${label}` : label, count }));
  if (all.length <= PICKED_NAME_LINES) return all.map(line => line.text);
  const rest = all.slice(PICKED_NAME_LINES).reduce((total, line) => total + line.count, 0);
  return [...all.slice(0, PICKED_NAME_LINES).map(line => line.text), `and ${rest} more`];
}
/** The run's progress: "Selling 1 of 3…", "Salvaging 2 of 3…". */
export const pickedProgress = (action: PickAction, done: number, total: number) => `${action === 'sell' ? 'Selling' : 'Salvaging'} ${done} of ${total}…`;
/** What a sale of picked items sold before it stopped ("Sold 1 of 3 items for 10 gold. "), or '' when nothing was. */
export const pickedSoldPart = (done: number, total: number, gold: number) => done ? `Sold ${done} of ${total} items for ${amount(gold)} gold. ` : '';
/**
 * A sale of picked items, done: where to buy them back (as `afterSaleLine` says it for a stack), or only what they sold for where the
 * server has no Buy back (`buyBack` false).
 */
export function pickedSaleLine(gold: number, count: number, buyBack: boolean): string {
  const sold = `Sold ${items(count)} for ${amount(gold)} gold.`;
  if (!buyBack) return sold;
  const back = count === 1 ? 'You can buy it back' : count <= BUY_BACK.recentSales ? 'You can buy them back' : `You can buy back the last ${BUY_BACK.recentSales}`;
  return `${sold} ${back} in Shops until the next game day.`;
}
/** A salvage of picked items, done: the salvage the server gave in all, and what the player has now. */
export const pickedSalvageDone = (count: number, gained: number, owned: number) => `Salvaged ${items(count)}: +${amount(gained)} salvage. You have ${amount(owned)} salvage.`;
/** The confirmation turned stale (a picked piece was worn, listed or left the bag before the confirm). */
export const pickedStale = (action: PickAction) => `Your inventory changed. Review the updated inventory before ${action === 'sell' ? 'selling' : 'salvaging'}.`;
