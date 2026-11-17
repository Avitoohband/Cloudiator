// What a refused command says in the Inventory and shops menu: a trade (buy, sell, discard), a buy back and a gear change, and the line a
// sale of several pieces ends with when one of its sales is refused. Pure, so the panel only shows it. 2.0 (SQL34 A1): over the account's
// 1,000 receipted commands of the game day, every one of them says the approved sentence (`ACTION_LIMIT_TEXT`).
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';
import { gearRefusal } from './gear';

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
