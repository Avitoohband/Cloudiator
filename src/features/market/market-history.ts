// The words and rows of the Marketplace's History tab (2.0.9, approved mockup 2026-12-25): the seller's own listings that closed in the
// last 90 days, sold, cancelled or expired, as `public.market_history` serves them. No buyer is stored, so none is shown. Every figure
// comes from the rules or the row.
import type { MarketHistoryRow } from '@contracts/reads';
import { RULES_V1 } from '@domain/rules-v1';
import type { ClockMode } from '../../lib/clock-setting';
import { feedbackDate } from '../messages/feedback';
import { messageDate } from '../messages/messages';
import { amount, money, offerName, sellerReceives } from './market-text';

const DAY_MS = 86_400_000;
/** How long a closed listing stays in the history: as long as a result's summary is kept. */
export const HISTORY_DAYS = RULES_V1.retention.summaryMs / DAY_MS;
/** How long a listing stays open before it expires unsold. */
const LISTING_DAYS = RULES_V1.marketplace.expiryMs / DAY_MS;
/** A page of the read (`readMarketHistory`); a shorter one is the last. */
const HISTORY_PAGE = 50;
/** The most rows the tab loads; with that many the total says it covers the newest ones only. */
export const HISTORY_LOAD_MAX = 200;

export type HistoryReader = (before?: { closedAtMs: number; listingId: string }) => Promise<MarketHistoryRow[]>;

/** The history newest first, a page at a time, to the last page or `HISTORY_LOAD_MAX` rows. */
export async function readHistory(read: HistoryReader): Promise<MarketHistoryRow[]> {
  const rows: MarketHistoryRow[] = [];
  for (;;) {
    const last = rows.at(-1);
    const page = await read(last && { closedAtMs: last.closedAtMs, listingId: last.listingId });
    rows.push(...page);
    if (page.length < HISTORY_PAGE || rows.length >= HISTORY_LOAD_MAX) return rows.slice(0, HISTORY_LOAD_MAX);
  }
}

/** When the item was listed: "Listed 23 Dec". */
export const listedOn = (row: Pick<MarketHistoryRow, 'listedAtMs'>): string => `Listed ${messageDate(row.listedAtMs)}`;

/** What happened to the listing and when: "You got 428 gold after the fee · Today 1:15 PM". */
export function historyLine(row: MarketHistoryRow, nowMs: number, clock: ClockMode): string {
  const when = feedbackDate(row.closedAtMs, nowMs, clock);
  if (row.status === 'sold') return `You got ${money(row.received ?? sellerReceives(row.price))} after the fee · ${when}`;
  return row.status === 'cancelled' ? `You took it back · ${when}` : `${LISTING_DAYS} days, no buyer · back in your bag · ${when}`;
}

/** The line over the list: what the sales among the loaded rows came to, before and after the fee; null when none of them sold. */
export function historyTotal(rows: readonly MarketHistoryRow[], capped: boolean): string | null {
  const sold = rows.filter(row => row.status === 'sold');
  if (!sold.length) return null;
  const price = sold.reduce((sum, row) => sum + row.price, 0);
  const received = sold.reduce((sum, row) => sum + (row.received ?? sellerReceives(row.price)), 0);
  const total = `Sold ${amount(sold.length)} for ${money(price)} · you got ${amount(received)} after the fee`;
  return capped ? `In your newest ${amount(HISTORY_LOAD_MAX)} listings: ${total}` : total;
}

/** A row's item in words: its name with the upgrade it was listed with and a stack's quantity; "An item" when it is gone. */
export function historyItem({ item }: Pick<MarketHistoryRow, 'item'>) {
  if (!item) return { name: 'An item', catalogId: '', level: null, rarity: null, grade: null, quantity: 1 };
  const quantity = item.quantity ?? 1;
  return {
    name: offerName({ ...item, quantity, upgrade: item.upgrade ?? undefined }),
    catalogId: item.catalogId, level: item.tier, rarity: item.rarity, grade: `Level ${item.tier} · ${item.rarity}`, quantity,
  };
}
