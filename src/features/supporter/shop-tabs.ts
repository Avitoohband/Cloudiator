// Patch 2.0.2: the Supporter shop's pages. It opens on Featured every time (the Supporter Banner, then what is on sale for a
// limited time); a shortcut or a PayPal return opens the page that holds its item.
import { isSeasonPassSku, type Sku } from '@contracts/payments';
import { isDyePackSku, isDyeSku } from '@domain/dyes';
import { isPetCoatSku, isShopPetSku } from '@domain/pets';
import { isEventSkinSku } from '@domain/skins';
import { isWeaponSkinSku } from '@domain/weapon-skins';
import type { CrossoverEvent } from '@/lib/api/crossovers';
import type { SeasonPass } from '@/lib/api/season-pass';

export type ShopTab = 'featured' | 'skins' | 'weapon-skins' | 'dyes' | 'pets' | 'cosmetics' | 'bag-slots' | 'redeem';

export const SHOP_TABS: readonly { id: ShopTab; label: string }[] = [
  { id: 'featured', label: 'Featured' },
  { id: 'skins', label: 'Skins' },
  { id: 'weapon-skins', label: 'Weapon skins' },
  { id: 'dyes', label: 'Dyes' },
  { id: 'pets', label: 'Pets' },
  { id: 'cosmetics', label: 'Cosmetics' },
  { id: 'bag-slots', label: 'Bag slots' },
  { id: 'redeem', label: 'Redeem a code' },
];

/** The page that holds an item: the Supporter Banner, a season pass and an event's skins are on Featured. */
export function tabForSku(sku: Sku): ShopTab {
  if (sku === 'supporter-banner' || isSeasonPassSku(sku) || isEventSkinSku(sku)) return 'featured';
  if (isWeaponSkinSku(sku)) return 'weapon-skins';
  if (isDyeSku(sku) || isDyePackSku(sku)) return 'dyes';
  if (sku === 'camp-dog' || isShopPetSku(sku) || isPetCoatSku(sku)) return 'pets';
  if (sku === 'bag-slots') return 'bag-slots';
  return 'skins';
}

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;

/**
 * "13 days left" from a whole day on (whole days, rounded down), then "5 hours left" (rounded up, at least 1); null once it has ended.
 * `roundUp` (the dye stock, 2.0.4) rounds the days up while more than a day is left, so a dye used just now reads its full 30 days and
 * a row never shows less time than is left; the last day reads in hours ("24 hours left"). The shop's sale countdown keeps the default.
 */
export function daysLeftText(endMs: number, nowMs: number, { roundUp = false }: { roundUp?: boolean } = {}): string | null {
  const left = endMs - nowMs;
  if (!(left > 0)) return null;
  if (roundUp ? left > DAY_MS : left >= DAY_MS) {
    const days = roundUp ? Math.ceil(left / DAY_MS) : Math.floor(left / DAY_MS);
    return days === 1 ? '1 day left' : `${days} days left`;
  }
  const hours = Math.max(1, Math.ceil(left / HOUR_MS));
  return hours === 1 ? '1 hour left' : `${hours} hours left`;
}

/** The last UTC day of a sale that ends at `endMs` (an end at midnight belongs to the day before). */
function lastDay(endMs: number, month: 'short' | 'long'): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month }).format(new Date(endMs - 1));
}

/** "31 Dec": the last day of a sale (the Season pass offer's tag says "Season pass · until 31 Dec"). */
export const untilDay = (endMs: number) => lastDay(endMs, 'short');
/** "Until 31 Dec". */
export const untilText = (endMs: number) => `Until ${untilDay(endMs)}`;
/** "On sale until 31 December." */
export const saleUntilText = (endMs: number) => `On sale until ${lastDay(endMs, 'long')}.`;

/**
 * What Featured shows under "Limited time": the season pass while it is on sale, and an event that has not ended. Only what is on
 * sale now (the pass in its sale, an active event: `eventOnSale`) gives an end: the earliest is the sale line's and the days-left
 * count's. An announced event shows its own block ("Starts …") and adds no end (fix round 1, review).
 */
export function limitedOffers(pass: SeasonPass | null, event: CrossoverEvent | null): {
  pass: boolean; event: CrossoverEvent | null; eventOnSale: boolean; endMs: number | null;
} {
  const onSale = pass?.phase === 'sale' && !!pass.season;
  const shown = event && event.phase !== 'ended' ? event : null;
  const eventOnSale = shown?.phase === 'active';
  const ends = [...(onSale && pass?.season ? [Date.parse(pass.season.salesEndAt)] : []), ...(shown && eventOnSale ? [shown.endMs] : [])];
  return { pass: onSale, event: shown, eventOnSale, endMs: ends.length ? Math.min(...ends) : null };
}
