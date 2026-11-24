import { isPaymentUuid } from '@contracts/payments';
import { isApprovalUrl } from '@/lib/api/payments';

/** Same tab, no window.open, form or provider script. */
export function openApproval(url: string): boolean {
  if (typeof window === 'undefined' || !isApprovalUrl(url, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '')) return false;
  try { window.location.assign(url); return true; } catch { return false; }
}
/** Provider query fields never authorize capture; only the game's own order reference is returned. */
export function readPayPalReturn(search: URLSearchParams): { kind: 'return' | 'cancel'; orderId: string } | null {
  if (search.getAll('supporter').length !== 1 || search.getAll('order').length !== 1) return null;
  const kind = search.get('supporter'), orderId = search.get('order');
  return (kind === 'return' || kind === 'cancel') && isPaymentUuid(orderId) ? { kind, orderId } : null;
}
export function clearPayPalReturn(): void {
  if (typeof window !== 'undefined') window.history.replaceState(null, '', '/game/');
}
