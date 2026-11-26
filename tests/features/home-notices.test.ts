import { expect, it } from 'vitest';
import { homeNoticeUnreadCount, mergeHomeNoticePage } from '../../src/features/homes/useHomeNotices';
import type { HomeNotice, HomeNotices } from '@contracts/homes';

const notice = (id: string): HomeNotice => ({ id, hostName: 'Galen', sentAtMs: 400, expiresAtMs: 800 });
const page = (ids: string[], nextCursor: string | null): HomeNotices => ({
  rows: ids.map(notice), nextCursor, unread: { count: 24, latestAtMs: 401 },
});

it('uses the capped feed’s server unread total and suppresses it after the inbox catches up', () => {
  expect(homeNoticeUnreadCount(page(['a'], 'next'), 400)).toBe(24);
  expect(homeNoticeUnreadCount(page(['a'], 'next'), 401)).toBe(0);
  expect(homeNoticeUnreadCount(undefined, 0)).toBe(0);
});

it('merges overlapping invite pages without reviving the exhausted cursor', () => {
  const first = page(['a', 'b'], 'page-2');
  const tail = mergeHomeNoticePage(first, null, page(['b', 'c'], 'page-3'));
  expect(tail).toEqual({ rows: [notice('c')], nextCursor: 'page-3' });
  expect(mergeHomeNoticePage(first, tail, page(['c', 'd'], null))).toEqual({
    rows: [notice('c'), notice('d')], nextCursor: null,
  });
});
