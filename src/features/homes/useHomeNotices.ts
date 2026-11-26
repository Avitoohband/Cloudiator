'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { HomeNotice, HomeNotices } from '@contracts/homes';

type Load = (cursor?: string) => Promise<HomeNotices>;
type Page = Pick<HomeNotices, 'rows' | 'nextCursor'>;
type Feed = { owner: string; first: HomeNotices; tail: Page | null };
const REFRESH_MS = 30_000;
const EMPTY: HomeNotice[] = [];
const cursorOf = (feed: Feed) => feed.tail ? feed.tail.nextCursor : feed.first.nextCursor;

export type HomeNoticeFeed = {
  rows: HomeNotice[];
  unreadCount: number;
  ready: boolean;
  failed: boolean;
  cursor: string | null;
  refresh(): void;
  more(): Promise<void>;
};

export function homeNoticeUnreadCount(first: HomeNotices | undefined, seenThroughMs: number): number {
  const unread = first?.unread;
  return unread && unread.latestAtMs !== null && unread.latestAtMs > seenThroughMs ? unread.count : 0;
}

export function mergeHomeNoticePage(first: Page, tail: Page | null, incoming: Page): Page {
  const ids = new Set([...first.rows, ...(tail?.rows ?? [])].map(row => row.id));
  return { rows: [...(tail?.rows ?? []), ...incoming.rows.filter(row => !ids.has(row.id))], nextCursor: incoming.nextCursor };
}

export function useHomeNotices(owner: string | null, load: Load | undefined, seenThroughMs: number): HomeNoticeFeed {
  const [feed, setFeed] = useState<Feed | null>(null);
  const [failedFor, setFailedFor] = useState<string | null>(null);
  const activeRead = useRef<symbol | null>(null);
  const generation = useRef(0);
  const identity = useRef(owner);
  identity.current = owner;

  const refresh = useCallback(() => {
    if (!owner || !load || document.hidden || activeRead.current) return;
    const ticket = Symbol();
    activeRead.current = ticket;
    const isCurrent = () => activeRead.current === ticket && identity.current === owner;
    void load().then(first => {
      if (!isCurrent()) return;
      setFeed(kept => ({ owner, first, tail: kept?.owner === owner && kept.first.nextCursor === first.nextCursor ? kept.tail : null }));
      setFailedFor(null);
    }, () => {
      if (!isCurrent()) return;
      setFeed(null);
      setFailedFor(owner);
    }).finally(() => {
      if (activeRead.current === ticket) activeRead.current = null;
    });
  }, [owner, load]);

  useEffect(() => {
    if (!owner || !load) return;
    refresh();
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      activeRead.current = null;
      generation.current++;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [owner, load, refresh]);

  useEffect(() => { refresh(); }, [refresh, seenThroughMs]);

  const kept = feed?.owner === owner ? feed : null;
  const cursor = kept ? cursorOf(kept) : null;
  const more = useCallback(async () => {
    if (!owner || !cursor || !load) return;
    const started = generation.current;
    const page = await load(cursor);
    if (started !== generation.current || identity.current !== owner) return;
    setFeed(previous => previous?.owner === owner && cursorOf(previous) === cursor
      ? { ...previous, tail: mergeHomeNoticePage(previous.first, previous.tail, page) }
      : previous);
  }, [owner, cursor, load]);

  return { rows: kept ? kept.tail ? [...kept.first.rows, ...kept.tail.rows] : kept.first.rows : EMPTY,
    unreadCount: homeNoticeUnreadCount(kept?.first, seenThroughMs), ready: !!kept,
    failed: failedFor !== null && failedFor === owner, cursor, refresh, more };
}

