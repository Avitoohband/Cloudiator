import { describe, expect, it, vi } from 'vitest';
import type { MarketHistoryRow } from '@contracts/reads';
import { RULES_V1 } from '@domain/rules-v1';
import { HISTORY_LOAD_MAX, historyItem, historyLine, historyTotal, listedOn, readHistory } from '@/features/market/market-history';

/** Local times, so the day words are the same in every time zone. */
const at = (month: number, day: number, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
const NOW = at(12, 25, 15, 0);
const spear = { catalogId: 'spear:10:rare', catalogVersion: 'v1', tier: 10, rarity: 'rare' as const, quantity: 1, upgrade: null };
const row = (extra: Partial<MarketHistoryRow> = {}): MarketHistoryRow => ({
  listingId: 'listing-1', item: spear, price: 450, received: 428, status: 'sold', listedAtMs: at(12, 23), closedAtMs: at(12, 25, 13, 15), ...extra,
});

describe('a history row’s words (2.0.9)', () => {
  it('each status has its line', () => {
    expect(listedOn(row())).toBe('Listed 23 Dec');
    expect(historyLine(row(), NOW, '12')).toBe('You got 428 gold after the fee · Today 1:15\u00a0PM');
    expect(historyLine(row({ status: 'cancelled', received: null, closedAtMs: at(12, 24, 9) }), NOW, '12')).toBe('You took it back · Yesterday');
    expect(historyLine(row({ status: 'expired', received: null, closedAtMs: at(12, 21) }), NOW, '12'))
      .toBe('7 days, no buyer · back in your bag · 21 Dec');
    expect(historyLine(row(), NOW, '24')).toBe('You got 428 gold after the fee · Today 13:15');
  });

  it('the 7 days come from the rules', async () => {
    vi.resetModules();
    vi.doMock('@domain/rules-v1', async importOriginal => {
      const actual = await importOriginal<typeof import('@domain/rules-v1')>();
      return { RULES_V1: { ...actual.RULES_V1, marketplace: { ...actual.RULES_V1.marketplace, expiryMs: 3 * 86_400_000 },
        retention: { ...actual.RULES_V1.retention, summaryMs: 30 * 86_400_000 } } };
    });
    try {
      const ruled = await import('@/features/market/market-history');
      expect(ruled.historyLine(row({ status: 'expired', received: null, closedAtMs: at(12, 21) }), NOW, '12'))
        .toBe('3 days, no buyer · back in your bag · 21 Dec');
      expect(ruled.HISTORY_DAYS).toBe(30);
    } finally {
      vi.doUnmock('@domain/rules-v1');
      vi.resetModules();
    }
    expect(RULES_V1.marketplace.expiryMs).toBe(7 * 86_400_000);
  });
});

describe('the history total (2.0.9)', () => {
  // Four sales for 982 gold in all, and 933 after each one's fee (22 + 9 + 3 + 15 = 49).
  const sales = [[450, 428], [180, 171], [62, 59], [290, 275]].map(([price, received], n) => row({ listingId: `sold-${n}`, price, received }));
  const others = [row({ listingId: 'c', status: 'cancelled', received: null }), row({ listingId: 'e', status: 'expired', received: null })];

  it('the total covers the rows loaded', () => {
    expect(historyTotal([...sales, ...others], false)).toBe('Sold 4 for 982 gold · you got 933 after the fee');
  });

  it('there is no total when no loaded row sold', () => {
    expect(historyTotal(others, false)).toBeNull();
    expect(historyTotal(others, true)).toBeNull();
    expect(historyTotal([], false)).toBeNull();
  });

  it('at 200 rows the total names the newest 200', () => {
    expect(HISTORY_LOAD_MAX).toBe(200);
    expect(historyTotal(sales, true)).toBe('In your newest 200 listings: Sold 4 for 982 gold · you got 933 after the fee');
  });
});

describe('a history row’s item (2.0.9)', () => {
  it('a gone item reads An item', () => {
    expect(historyItem(row({ item: null }))).toEqual({ name: 'An item', catalogId: '', level: null, rarity: null, grade: null, quantity: 1 });
  });

  it('a weapon shows its listed upgrade and a stack its quantity', () => {
    expect(historyItem(row({ item: { ...spear, upgrade: 3 } }))).toMatchObject({ name: 'Spear +3', level: 10, rarity: 'rare', grade: 'Level 10 · rare', quantity: 1 });
    const stack = historyItem(row({ item: { catalogId: 'salvage', catalogVersion: 'v1', tier: 1, rarity: 'common', quantity: 12, upgrade: null } }));
    expect(stack).toMatchObject({ name: '12 × Salvage', quantity: 12 });
    expect(historyItem(row({ item: { ...spear, quantity: null } })).quantity).toBe(1);
  });
});

describe('loading the history (2.0.9)', () => {
  const page = (from: number, size: number) => Array.from({ length: size }, (_, i) => row({ listingId: `l-${from + i}`, closedAtMs: NOW - from - i }));
  const reader = (total: number) => vi.fn(async (before?: { closedAtMs: number; listingId: string }) => {
    const from = before ? Number(before.listingId.slice(2)) + 1 : 0;
    return page(from, Math.min(50, total - from));
  });

  it('reads pages of 50 after the last row, until a short page or 200 rows', async () => {
    const short = reader(70);
    expect(await readHistory(short)).toHaveLength(70);
    expect(short.mock.calls.map(c => c[0])).toEqual([undefined, { closedAtMs: NOW - 49, listingId: 'l-49' }]);
    const long = reader(230);
    expect(await readHistory(long)).toHaveLength(HISTORY_LOAD_MAX);
    expect(long).toHaveBeenCalledTimes(4);
  });
});
