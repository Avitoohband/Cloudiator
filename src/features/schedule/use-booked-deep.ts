'use client';

// 2.0.6 Task 22: The Deep's booking for the booked afternoon's card. Read once when the Schedule opens and again after any booking or
// leaving (`reload`). While a later read is pending the last answer stands (the card must not unlock for a moment between two reads);
// while the first read is pending, or after a failed one, there is no booking: the card stays as it was and never locks on a guess.
import { useState } from 'react';
import type { DeepRead } from '@contracts/reads';
import { useDeepWeek } from './use-deep-week';

export function useBookedDeep(read: (() => Promise<DeepRead>) | undefined, active: boolean): { booking: DeepRead['booking']; reload(): void } {
  const { state, retry } = useDeepWeek(read, active);
  const [kept, setKept] = useState<DeepRead | null>(null);
  const answer = state !== null && state !== 'pending' && state !== 'failed' ? state : null;
  if (answer && answer !== kept) setKept(answer);
  else if ((state === 'failed' || state === null) && kept) setKept(null);
  const shown = answer ?? (state === 'pending' ? kept : null);
  return { booking: shown?.booking ?? null, reload: retry };
}
