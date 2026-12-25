'use client';

// 2.0.6 Task 22: The Deep's booking for the booked afternoon's card. Read once when the Schedule opens and again after any booking or
// leaving (`reload`). While a later read is pending the last answer stands (the card must not unlock for a moment between two reads);
// while the first read is pending, or after a failed one, there is no booking: the card stays as it was and never locks on a guess.
import { useEffect, useRef, useState } from 'react';
import type { DeepRead } from '@contracts/reads';
import { useDeepWeek } from './use-deep-week';

export function useBookedDeep(read: (() => Promise<DeepRead>) | undefined, active: boolean): { booking: DeepRead['booking']; settled: boolean; reload(): Promise<void> } {
  const { state, retry } = useDeepWeek(read, active);
  const [kept, setKept] = useState<DeepRead | null>(null);
  const answer = state !== null && state !== 'pending' && state !== 'failed' ? state : null;
  if (answer && answer !== kept) setKept(answer);
  else if ((state === 'failed' || state === null) && kept) setKept(null);
  const shown = answer ?? (state === 'pending' ? kept : null);
  // `reload` answers when that read is in: answered, failed, replaced by a later one, or the page unmounted. A caller that awaits it sees the
  // card in its new state (a failed read drops the kept booking, so it never locks the card on an answer that is out of date).
  const waiters = useRef<(() => void)[]>([]);
  const release = () => { const list = waiters.current; waiters.current = []; for (const resolve of list) resolve(); };
  useEffect(() => { if (state !== 'pending') release(); }, [state]);
  useEffect(() => release, []);
  const reload = () => {
    if (!read || !active) return Promise.resolve();
    const done = new Promise<void>(resolve => { waiters.current.push(resolve); });
    retry();
    return done;
  };
  // Whether there is nothing left to wait for: no read to make, or one that has answered or failed.
  const settled = !active || !read || (state !== null && state !== 'pending') || !!kept;
  return { booking: shown?.booking ?? null, settled, reload };
}
