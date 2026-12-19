'use client';

// 2.0.4 part 3 (design Decision 8): the Deep card's weekly state in the afternoon's picker. The picker reads `gateway.deep()` once
// when it opens on the next afternoon (`active` turns true), and again on the card's Try again (`retry`). Only the latest request's
// answer counts: a late answer from an earlier read never replaces it.
import { useCallback, useEffect, useState } from 'react';
import type { DeepRead } from '@contracts/reads';

export type DeepWeekState = 'pending' | 'failed' | DeepRead | null;

export function useDeepWeek(read: (() => Promise<DeepRead>) | undefined, active: boolean): { state: DeepWeekState; retry(): void } {
  /** The request counter: each activation and each retry is a new request (0 before the first). */
  const [request, setRequest] = useState(0);
  const [answer, setAnswer] = useState<{ request: number; value: DeepRead | 'failed' } | null>(null);
  /** Whether the last render was active: becoming active starts a new request in this render. */
  const [wasActive, setWasActive] = useState(false);
  let current = request;
  if (active !== wasActive) {
    setWasActive(active);
    if (active) { current = request + 1; setRequest(current); }
  }
  useEffect(() => {
    if (!active || !read || current === 0) return;
    let live = true;
    read().then(value => { if (live) setAnswer({ request: current, value }); }, () => { if (live) setAnswer({ request: current, value: 'failed' }); });
    return () => { live = false; };
  }, [active, current, read]);
  const retry = useCallback(() => setRequest(value => value + 1), []);
  const state: DeepWeekState = !active || !read ? null : answer?.request === current ? answer.value : 'pending';
  return { state, retry };
}
