import type { MessageBlock } from '@contracts/reads';
import { isPaymentUuid, SKU_NAMES } from '@contracts/payments';
import type { DisplayClock } from '@/game/display-clock';
import { formatPrice, type SupporterShopRead } from '@/lib/api/payments';
import { dateText } from '@/lib/time-format';
import type { ShownMessage } from './messages';

export type ReceiptRow = { id: string; kind: 'receipt'; title: string; preview: string; body: MessageBlock[]; publishedAtMs: number; patch: null; action: null };
export type MessageRow = ShownMessage | ReceiptRow;
// new: show Avi
export const RECEIPT_TAG = 'Receipt';
/** Derived only from the authenticated owner's order projection. No extra inbox rows, read marks or badge count. */
export function receiptRows(orders: SupporterShopRead['orders'], clock: Pick<DisplayClock, 'now'>): ReceiptRow[] {
  const seen = new Set<string>(), rows: ReceiptRow[] = [], now = clock.now();
  const add = (id: string, title: string, text: string, at: number) => rows.push({ id, kind: 'receipt', title, preview: text, body: [{ p: text }], publishedAtMs: at, patch: null, action: null });
  for (const order of orders) {
    if (seen.has(order.id) || !isPaymentUuid(order.id) || !['paid', 'refunded', 'reversed'].includes(order.status) || order.currency !== 'USD') continue;
    seen.add(order.id);
    const name = SKU_NAMES[order.sku], price = formatPrice(order.amountMinor, 'USD'), reference = `CL-${order.id.replaceAll('-', '').slice(0, 8).toUpperCase()}`;
    const paid = order.paidAtMs === null ? '' : dateText(order.paidAtMs, now);
    // new: show Avi — receipt heading and body.
    if (paid) add(`receipt:${order.id}`, `Receipt: ${name}`, `You paid ${price} through PayPal on ${paid} for the ${name}. Order ${reference}. PayPal also emails its own receipt. For help with a payment, use Send feedback in Messages.`, order.paidAtMs!);
    const closed = order.closedAtMs === null ? '' : dateText(order.closedAtMs, now);
    // new: show Avi — refund and reversal headings/bodies. A reversal is not described as a refund.
    if (closed && (order.status === 'refunded' || order.status === 'reversed')) add(`${order.status}:${order.id}`, `${order.status === 'refunded' ? 'Refund' : 'Reversal'}: ${name}`,
      `${price} for the ${name} was ${order.status === 'refunded' ? 'refunded' : 'reversed'} on ${closed}, so it is no longer yours. Order ${reference}.`, order.closedAtMs!);
  }
  return rows.sort(byTime);
}
const byTime = (a: { publishedAtMs: number; id: string | number }, b: { publishedAtMs: number; id: string | number }) => b.publishedAtMs - a.publishedAtMs || String(a.id).localeCompare(String(b.id));
export const mergeReceiptRows = (messages: readonly ShownMessage[], receipts: readonly ReceiptRow[]): MessageRow[] => [...messages, ...receipts].sort(byTime);
