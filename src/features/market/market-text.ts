// Words and sums for the 💰 Marketplace menu (Task 18 plan Decisions 2, 9 and 11): the sale fee and what a seller receives,
// how long a listing has left, an offer's item in words, which items a seller can list, and what each refusal means. The
// database decides every trade; these only explain it. Names render as React text where they are used.
import type { ApiErrorCode, GameCommand } from '@contracts/commands';
import type { ItemInstance, MarketListing, OwnerState } from '@contracts/reads';
import { catalogItem } from '@domain/catalog';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { salvageYield } from '@domain/forge';
import { salvageSellValue } from '@domain/economy';
import { RULES_V1 } from '@domain/rules-v1';
import type { Rules } from '@domain/types';
import { INVENTORY_SORTS, naturalDirection, rarityRank, type Queryable, type SortDirection, type SortKey } from '../inventory/item-query';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';

/**
 * The sale fee, a whole percent of the price kept from the seller's credit (spec §9: 5%, rounded down), from the rules'
 * `fees.marketRate` (0.05). As a whole percent, the fee is exact integer math, as the database's bigint `price*5/100` is.
 */
export const MARKET_FEE_PERCENT = Math.round(RULES_V1.fees.marketRate * 100);
/** The least a sale pays, from the rules' `fees.marketMinimum` (launch feedback: 1; a sale at 11 paid no fee, 5% floored to 0). */
export const MARKET_MINIMUM_FEE = RULES_V1.fees.marketMinimum;
/** The fee's rule in the words of its label: "5%, at least 1". */
export const MARKET_FEE_TERMS = `${MARKET_FEE_PERCENT}%, at least ${MARKET_MINIMUM_FEE}`;
/** Whole prices from 2 (launch feedback: the seller always receives something after the fee) to 1,000,000,000 (plan Decision 2). */
export const MINIMUM_PRICE = RULES_V1.marketplace.minimumPrice;
export const MAXIMUM_PRICE = RULES_V1.marketplace.maximumPrice;
/** Active listings per seller (spec §9). */
export const MAXIMUM_LISTINGS = RULES_V1.marketplace.maximumListings;
/**
 * S-04 (Avi, 2026-11-16): buying from other players unlocks when the buyer's gladiator reaches this level; the database refuses a
 * purchase below it (`level-required`). Selling, listing and the shops are open from the start.
 */
export const BUYING_LEVEL = 3;
/** Why a Buy is disabled below `BUYING_LEVEL`, in the line a blocked Buy uses (the approved mockup). */
export const BUYING_LOCKED = `Buying unlocks at level ${BUYING_LEVEL}`;

export type MarketKind = Extract<GameCommand['kind'], 'create-listing' | 'cancel-listing' | 'buy-listing'>;

/**
 * The fee kept from a sale at `price`: 5% rounded down but at least the minimum fee, as the database computes it
 * (`greatest(1, price * 5 / 100)` in bigint).
 */
export const marketFee = (price: number): number => Math.max(MARKET_MINIMUM_FEE, Math.floor((price * MARKET_FEE_PERCENT) / 100));
/** What the seller is credited when a listing at `price` sells. */
export const sellerReceives = (price: number): number => price - marketFee(price);
/** Whether `price` is a whole price the market accepts. */
export const validPrice = (price: number): boolean => Number.isSafeInteger(price) && price >= MINIMUM_PRICE && price <= MAXIMUM_PRICE;

/** An amount with thousands separators: "1,250". */
export const amount = (value: number): string => value.toLocaleString('en-US');
/** A gold amount in words: "1,250 gold". */
export const money = (value: number): string => `${amount(value)} gold`;

/** The Sell form's hint under the price field: "A whole price from 2 to 1,000,000,000." */
export const PRICE_HINT = `A whole price from ${amount(MINIMUM_PRICE)} to ${amount(MAXIMUM_PRICE)}.`;
/** What the Sell form asks for when a typed price is fractional, too large or not a number. */
export const WHOLE_PRICE_TEXT = `Enter a whole price from ${amount(MINIMUM_PRICE)} to ${amount(MAXIMUM_PRICE)}.`;
/** What the Sell form says to a whole price under the lowest one (launch feedback). */
export const LOWEST_PRICE_TEXT = `The lowest price is ${money(MINIMUM_PRICE)}, so you always receive something after the fee.`;
/**
 * What is wrong with the price typed into the Sell form, or null while it is empty or valid: `low` for a whole price under
 * the lowest one (it says why), `whole` for anything else the market refuses (fractional, too large).
 */
export function priceProblem(typed: string): 'low' | 'whole' | null {
  if (typed.trim() === '') return null;
  const value = Number(typed);
  if (validPrice(value)) return null;
  return Number.isSafeInteger(value) && value < MINIMUM_PRICE ? 'low' : 'whole';
}

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;

/**
 * How long a listing has left, in its two largest whole units and never rounded up: "6 d 22 h left", "2 h 30 min left",
 * "45 min left", "Under a minute left", or "Expired" from its expiry time on.
 */
export function timeLeft(expiresAtMs: number, nowMs: number): string {
  const left = expiresAtMs - nowMs;
  if (!(left > 0)) return 'Expired';
  if (left < MINUTE) return 'Under a minute left';
  const days = Math.floor(left / DAY), hours = Math.floor((left % DAY) / HOUR), minutes = Math.floor((left % HOUR) / MINUTE);
  if (days > 0) return hours > 0 ? `${days} d ${hours} h left` : `${days} d left`;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min left` : `${hours} h left`;
  return `${minutes} min left`;
}

/**
 * Patch 1.9 (Task 26): how long ago a listing was made, in the units of its time left and never rounded up: "4 min ago",
 * "2 h 5 min ago", "6 d 22 h ago", or "just now" under a minute (and for a listing a display clock has not reached yet).
 */
export function listedAgo(listedAtMs: number, nowMs: number): string {
  const ago = nowMs - listedAtMs;
  if (!(ago >= MINUTE)) return 'just now';
  const days = Math.floor(ago / DAY), hours = Math.floor((ago % DAY) / HOUR), minutes = Math.floor((ago % HOUR) / MINUTE);
  if (days > 0) return hours > 0 ? `${days} d ${hours} h ago` : `${days} d ago`;
  if (hours > 0) return minutes > 0 ? `${hours} h ${minutes} min ago` : `${hours} h ago`;
  return `${minutes} min ago`;
}

/**
 * The seller band's line under the seller's name (Task 26): their class, league and level, each only when the listing carries it
 * ("Duelist · Silver league · Level 14"), or null when it carries none (the live read before M37).
 */
export function sellerLine(listing: Pick<MarketListing, 'sellerClassId' | 'sellerLeague' | 'sellerLevel'>): string | null {
  const parts = [listing.sellerClassId ? capital(listing.sellerClassId) : null, listing.sellerLeague ? `${capital(listing.sellerLeague)} league` : null,
    typeof listing.sellerLevel === 'number' ? `Level ${listing.sellerLevel}` : null].filter(Boolean);
  return parts.length ? parts.join(' · ') : null;
}

/** The seller avatar's letter: the first character of their name, upper case ("?" for an empty name). */
export const sellerInitial = (name: string): string => Array.from(name.trim())[0]?.toUpperCase() ?? '?';

/** Browse's Sort (Task 26): Newest (the read's own order) first, then Price and Level; the arrow beside Sort turns each around (2.0.3). */
export const MARKET_SORTS: readonly [SortKey, string][] = [['newest', 'Newest'], ['price', 'Price'], ['level', 'Level']];
/** The Sell tab's Sort: the Inventory's, without Sell value (the NPC value is in the card). */
export const SELL_SORTS: readonly [SortKey, string][] = INVENTORY_SORTS.filter(([key]) => key !== 'sell');
/** Browse's order in words, the sort's usual direction first and then the one the arrow turns it to. */
const ORDER_WORDS: Partial<Record<SortKey, [usual: string, turned: string]>> = {
  newest: ['newest first', 'oldest first'], price: ['cheapest first', 'dearest first'], level: ['lowest level first', 'highest level first'],
};
/** The count under Browse's list: "7 open listings · newest first" (in the sort's usual direction when none is given). */
export const marketCountLine = (count: number, sort: SortKey, direction: SortDirection = naturalDirection(sort)): string => {
  const words = ORDER_WORDS[sort] ? sort : 'newest', [usual, turned] = ORDER_WORDS[words]!;
  return `${count} open listing${count === 1 ? '' : 's'} · ${direction === naturalDirection(words) ? usual : turned}`;
};

/** The item chips of Browse and Sell, as the Inventory's: Weapons is the weapon slot, Armor every other slot (salvage shows under All only). */
export const ITEM_FILTERS = ['All', 'Weapons', 'Armor'] as const;
export type ItemFilter = typeof ITEM_FILTERS[number];
export function matchesItemFilter(catalogId: string, filter: ItemFilter): boolean {
  const slot = CATALOG_V2.items[catalogId]?.slot;
  return filter === 'All' || (filter === 'Weapons' && slot === 'weapon') || (filter === 'Armor' && slot !== undefined && slot !== 'weapon');
}
/** What search and sort read from an offer: its item's name, level and stats, and its price. */
export const offerView = (listing: MarketListing): Queryable => ({
  name: itemName(listing.item), level: listing.item.tier, rarity: rarityRank(listing.item.rarity), price: listing.price, damage: listing.item.stats.damage, armor: listing.item.stats.armor, weight: listing.item.stats.weight,
});
/** What search and sort read from a piece on the Sell tab: as the Inventory reads it. */
export const sellView = (item: ItemInstance): Queryable => ({ name: itemName(item), level: item.tier, rarity: rarityRank(item.rarity), damage: item.stats.damage, armor: item.stats.armor, weight: item.stats.weight });
/** The Sell tab's foot (the approved mockup): what is never offered for listing. */
export const NOT_OFFERED_TEXT = "Not offered: equipped or reserved items, renown gear, salvage. Account-bound gear shows greyed: it can't be listed.";

type OfferItem = MarketListing['item'];
/** A word with its first letter in upper case: "rare" is "Rare". */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The item's catalog name ("Iron helmet"), or its id for an entry this build does not know. */
export { itemName } from '../inventory/item-presentation';
import { itemName } from '../inventory/item-presentation';
/** Tier and rarity: "Level 5 · Uncommon". */
export const itemGrade = (item: Pick<OfferItem, 'tier' | 'rarity'>): string => `Level ${item.tier} · ${capital(item.rarity)}`;
/**
 * An offer's item with its quantity when it is a stack ("12 × Salvage", as Inventory counts one), or its name alone. The
 * database accepts a salvage stack, though the Sell tab offers equipment only, so Browse can show one.
 */
export const offerName = (item: Pick<OfferItem, 'catalogId' | 'quantity' | 'upgrade'>): string =>
  item.quantity > 1 ? `${amount(item.quantity)} × ${itemName(item)}` : itemName(item);
/**
 * What an NPC merchant pays for one unit of this catalog variant, or null when NPCs do not buy it. Salvage's value is `rules`'s (the
 * active rules', Patch 1.6: 10 gold under v1, 4 under v2); gear values are the catalog's, the same under every version.
 */
function npcUnitValue(item: Pick<OfferItem, 'catalogId' | 'catalogVersion' | 'tier' | 'rarity'>, rules: Rules): number | null {
  if (item.catalogVersion !== CATALOG_V1.version) return null;
  if (item.catalogId === CATALOG_V1.salvage.id) return salvageSellValue(rules);
  const entry = CATALOG_V1.items[item.catalogId];
  return entry && entry.tier === item.tier && entry.rarity === item.rarity ? entry.npcSellValue : null;
}
/** What an NPC merchant pays for the whole offer (per unit times quantity), for comparison (spec §9), or null when NPCs do not buy it. */
export function npcValue(item: Pick<OfferItem, 'catalogId' | 'catalogVersion' | 'tier' | 'rarity' | 'quantity'>, rules: Rules = RULES_V1): number | null {
  const unit = npcUnitValue(item, rules);
  return unit === null ? null : unit * item.quantity;
}
/** The offer's NPC value in words: "NPC sale value: 48 gold (4 gold each)" for a stack, "NPC sale value: 95 gold" for one piece. */
export const npcValueText = (item: Parameters<typeof npcValue>[0], rules: Rules = RULES_V1): string => {
  const value = npcValue(item, rules);
  return value === null ? 'NPC merchants do not buy this item'
    : `NPC sale value: ${money(value)}${item.quantity > 1 ? ` (${money(value / item.quantity)} each)` : ''}`;
};

/**
 * The items `owner` can list (controller ruling: equipment only, never salvage): tradable catalog equipment of this catalog
 * version that is not renown gear, account-bound, equipped, held by the pending build, or reserved (by equipment, a pending
 * build or another listing). The database checks the same again; this only decides what the Sell tab offers.
 */
export function listableItems(owner: OwnerState): ItemInstance[] {
  const held = new Set<string>(Object.values(owner.currentBuild.equipment).filter((id): id is string => id !== null));
  if (owner.pendingBuild) {
    for (const id of Object.values(owner.pendingBuild.build.equipment)) if (id !== null) held.add(id);
    for (const id of owner.pendingBuild.reservedItemIds) held.add(id);
  }
  return owner.inventory.filter(item => item.catalogId !== CATALOG_V1.salvage.id && CATALOG_V1.items[item.catalogId] !== undefined
    && item.catalogVersion === CATALOG_V1.version && item.binding === 'tradable' && item.origin !== 'renown' && item.quantity === 1
    && item.reservation === null && !held.has(item.id));
}

/**
 * The account-bound equipment `owner` holds, worn pieces too (idea 182, the approved mockup of 2026-12-10): Sell shows them greyed
 * after the listable gear so nothing looks missing. Equipment of either catalog version, not renown gear (bound too, but kept out),
 * one per instance; never salvage, potions or anything outside the catalog. Nothing here can be listed: the database refuses it.
 */
export function boundSellItems(owner: OwnerState): ItemInstance[] {
  return owner.inventory.filter(item => {
    const entry = catalogItem(item.catalogVersion, item.catalogId);
    return entry !== undefined && item.binding === 'bound' && entry.renownPrice === null && item.origin !== 'renown' && item.quantity === 1;
  });
}
/** The piece is in the current build's worn equipment. */
export const isWorn = (owner: OwnerState, item: ItemInstance): boolean => Object.values(owner.currentBuild.equipment).includes(item.id);
/** A bound tile's hint, after a bold "Account-bound:". */
export const boundHint = (worn: boolean): string => `can't be listed.${worn ? ' Worn.' : ''}`;
/** A bound tile's accessible name: as a listable tile's, then why it can't be listed. */
export const boundTileLabel = (item: ItemInstance, worn: boolean, owned: number): string =>
  `${itemName(item)}, level ${item.tier}, ${item.rarity}, account-bound, can't be listed${worn ? ', worn' : ''}${owned > 1 ? `, ${owned} owned` : ''}`;
/** A bound piece's grade line in the Sell card (the listable one ends "Tradable"). */
export const boundGrade = (item: ItemInstance, worn: boolean): string => `Level ${item.tier} · ${item.rarity} · Account-bound${worn ? ' · Worn' : ''}`;
export const BOUND_HEADING = "Can't be listed";
export const BOUND_TEXT = "Account-bound gear from dungeons, raids and The Deep stays on your account. It can't be listed or sold to NPCs.";
/** Where a bound piece can go instead: worn gear can't be salvaged, so it is told to take it off first. */
export function boundAction(item: ItemInstance, worn: boolean): string {
  if (worn) return 'You are wearing it. Take it off before you salvage it.';
  const salvage = salvageYield(item);
  return salvage === null ? 'Wear it, or salvage it, in Inventory.' : `Wear it, or salvage it for ${salvage} salvage, in Inventory.`;
}
/** The Sell tab's count line: with bound tiles shown, how many of them can be listed; without, the line it always had. */
export const sellTilesLine = (tiles: number, listable: number, bound: number): string =>
  `${tiles} tile${tiles === 1 ? '' : 's'} · ${bound > 0 ? `${listable} can be listed` : 'free, tradable equipment only'}`;

/** The seller's active listings, as their inventory holds them: items reserved by a listing. */
export const activeListings = (owner: OwnerState): number => owner.inventory.filter(item => item.reservation?.kind === 'listing').length;

/** Refusals that mean the page was stale: the listing is closed, so the panel refreshes it (Review Focus 4). */
export const STALE_CODES: readonly ApiErrorCode[] = ['sold', 'expired', 'not-found'];
/**
 * Refusals that leave the same request worth sending again, with the same operation id (the Task 18.2 review's item
 * carried to 18.3: keep the same operationId on `processing`).
 */
export const RETRY_CODES: readonly ApiErrorCode[] = ['processing', 'unavailable', 'rate-limited'];

/** What a refused market command means, in a sentence or two (plan Decision 9). */
export function marketErrorText(code: ApiErrorCode, kind: MarketKind): string {
  switch (code) {
    case 'processing': return 'The world is processing previous results. Retry shortly.';
    // 2.0 (SQL34 A1): the account's 1,000 receipted commands of the game day are sent; nothing was written.
    case 'action-limit': return ACTION_LIMIT_TEXT;
    // Patch 1.9: `daily-limit` is feedback's refusal; a market command never answers it, so it reads as unconfirmed.
    case 'unavailable': case 'daily-limit': case 'owned': case 'redeemed': case 'paused': case 'coupon-wrong-code-limit':
    case 'player-unavailable': case 'friends-full': case 'requests-full': case 'replay-expired':
    case 'already-in-party': case 'afternoon-started': case 'trophy-unavailable': case 'invite-limit':
    case 'invite-pair-limit': case 'invite-open-limit': case 'disabled':
    // 2.0.7 (SQL74): the pet, report, fox and coat refusals; a market command never answers them.
    case 'not-owned': case 'pet-needed': case 'own-pet': case 'nothing-to-report': case 'already-reported': case 'already-found':
    case 'tournament-conflict': case 'raid-cleared': case 'raid-attempts-used': return 'This request could not be confirmed. Retry the same request.';
    case 'rate-limited': return 'Too many requests right now. Wait a moment, then retry the same request.';
    case 'unauthenticated': return 'Your session has ended. Sign in again to trade.';
    case 'insufficient-funds': return 'Not enough available gold for this purchase. Held fees cannot be spent.';
    // S-04: a page whose owner read is older than the server (the panel disables Buy below level 3 itself).
    case 'level-required': return `${BUYING_LOCKED}.`;
    case 'inventory-full': return 'Your inventory is full. Clear a slot, then try again.';
    case 'sold': return 'This listing was already sold. The listings have been refreshed.';
    case 'expired': return 'This listing has expired. The listings have been refreshed.';
    // A create's `not-found` is its item, gone from the seller's inventory; a cancel's or a buy's is the listing.
    case 'not-found': return kind === 'create-listing'
      ? 'That item is no longer in your inventory. Your inventory has been refreshed.'
      : 'This listing is no longer open. The listings have been refreshed.';
    case 'conflict': return 'Your inventory changed while this was sent. Review the refreshed state, then try again.';
    case 'invalid': return kind === 'create-listing'
      ? `This item cannot be listed at that price. Only free, tradable equipment can be listed, at a whole price of at least ${money(MINIMUM_PRICE)}, with at most ${MAXIMUM_LISTINGS} active listings.`
      : kind === 'buy-listing' ? 'You cannot buy this listing.' : 'This listing cannot be cancelled.';
  }
}
