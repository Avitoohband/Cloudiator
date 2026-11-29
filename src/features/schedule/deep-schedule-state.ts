import type { DeepBookingReceipt, DeepRead } from '@contracts/reads';

export const DEEP_RESET_NOTICE = '1 attempt each week. Resets Monday at 00:00 UTC.';
export const DEEP_NEXT_ATTEMPT = 'Next attempt Monday at 00:00 UTC.';

const MONDAY = Date.UTC(1970, 0, 5);
const WEEK_MS = 7 * 24 * 60 * 60_000;
const weekOf = (timeMs: number) => Math.floor((timeMs - MONDAY) / WEEK_MS);
export const utcWeekStartMs = (timeMs: number) => MONDAY + weekOf(timeMs) * WEEK_MS;

export function deepAttemptStillUsed(departureMs: number | null, nowMs: number | null): boolean {
  return departureMs !== null && nowMs !== null && weekOf(departureMs) === weekOf(nowMs);
}

/** When the fresh read fails, reflect the receipt only in the available snapshot of its own dated slot. */
export function applyDeepBookingReceipt(current: DeepRead, receipt: DeepBookingReceipt): DeepRead {
  if (current.slotIndex !== receipt.slotIndex || current.attemptUsed
    || current.booking && (current.booking.version >= receipt.version || current.booking.status === 'started')) return current;
  if (receipt.status === 'cancelled') return { ...current, booking: null };
  const booking: DeepRead['booking'] = { ...receipt, status: 'planned' };
  return { ...current, booking };
}
