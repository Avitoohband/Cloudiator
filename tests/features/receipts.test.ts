import { describe, expect, it } from 'vitest';
import { mergeReceiptRows, receiptRows } from '../../src/features/messages/receipts';
import type { SupporterShopRead } from '../../src/lib/api/payments';
import type { ShownMessage } from '../../src/features/messages/messages';

const paidAtMs = new Date(2026, 10, 17, 12).getTime(), closedAtMs = new Date(2026, 10, 18, 12).getTime();
const clock = { now: () => new Date(2026, 10, 20, 12).getTime() };
const order: SupporterShopRead['orders'][number] = { id: 'abcdef12-3456-4789-8123-123456789abc', sku: 'camp-dog', amountMinor: 399, currency: 'USD', status: 'paid',
  createdAtMs: paidAtMs - 1000, paidAtMs, closedAtMs: null };

describe('owner-only payment receipts as ordinary text', () => {
  it('uses the order snapshot price, date and short local reference, never a provider reference', () => {
    const rows = receiptRows([order], clock);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ id: `receipt:${order.id}`, kind: 'receipt', title: 'Receipt: Camp dog', publishedAtMs: paidAtMs, patch: null, action: null });
    expect(rows[0].body).toEqual([{ p: 'You paid $3.99 through PayPal on 17 Nov for the Camp dog. Order CL-ABCDEF12. PayPal also emails its own receipt. For help with a payment, use Send feedback in Messages.' }]);
    expect(rows[0]).not.toHaveProperty('unread'); expect(rows[0]).not.toHaveProperty('providerOrderId');
    expect(receiptRows([{ ...order, amountMinor: 425 }], clock)[0].body[0]).toEqual({ p: expect.stringContaining('$4.25') });
  });
  it('keeps the purchase receipt and adds a later refund receipt', () => {
    const rows = receiptRows([{ ...order, status: 'refunded', closedAtMs }], clock);
    expect(rows.map(row => row.title)).toEqual(['Refund: Camp dog', 'Receipt: Camp dog']);
    expect(rows[0].body).toEqual([{ p: '$3.99 for the Camp dog was refunded on 18 Nov, so it is no longer yours. Order CL-ABCDEF12.' }]);
  });
  it.each([
    { sku: 'bag-slots', amountMinor: 199, status: 'refunded', text: '$1.99 for the +10 bag slots was refunded on 18 Nov, so they are no longer yours. Order CL-ABCDEF12.' },
    { sku: 'bag-slots', amountMinor: 199, status: 'reversed', text: '$1.99 for the +10 bag slots was reversed on 18 Nov, so they are no longer yours. Order CL-ABCDEF12.' },
    { sku: 'camp-dog', amountMinor: 399, status: 'refunded', text: '$3.99 for the Camp dog was refunded on 18 Nov, so it is no longer yours. Order CL-ABCDEF12.' },
    { sku: 'camp-dog', amountMinor: 399, status: 'reversed', text: '$3.99 for the Camp dog was reversed on 18 Nov, so it is no longer yours. Order CL-ABCDEF12.' },
    { sku: 'supporter-banner', amountMinor: 299, status: 'refunded', text: '$2.99 for the Supporter Banner was refunded on 18 Nov, so it is no longer yours. Order CL-ABCDEF12.' },
    { sku: 'supporter-banner', amountMinor: 299, status: 'reversed', text: '$2.99 for the Supporter Banner was reversed on 18 Nov, so it is no longer yours. Order CL-ABCDEF12.' },
  ] as const)('uses the approved $sku $status wording', ({ sku, amountMinor, status, text }) => {
    const rows = receiptRows([{ ...order, sku, amountMinor, status, closedAtMs }], clock);
    expect(rows[0].body).toEqual([{ p: text }]);
    expect(rows[0].preview).toBe(text);
  });
  it('describes a reversal honestly and skips invented payment or refund dates', () => {
    expect(receiptRows([{ ...order, status: 'reversed', closedAtMs }], clock)[0].body).toEqual([{ p: '$3.99 for the Camp dog was reversed on 18 Nov, so it is no longer yours. Order CL-ABCDEF12.' }]);
    expect(receiptRows([{ ...order, paidAtMs: null }], clock)).toEqual([]);
    expect(receiptRows([{ ...order, status: 'refunded' }], clock)).toHaveLength(1);
    for (const status of ['open', 'capturing', 'pending', 'failed', 'cancelled', 'review'] as const) expect(receiptRows([{ ...order, status }], clock)).toEqual([]);
  });
  it('deduplicates order rows and merges receipts and announcements by time with stable IDs', () => {
    const receipts = receiptRows([order, order], clock); expect(receipts).toHaveLength(1);
    const message: ShownMessage = { id: 8, kind: 'admin', title: 'Hello', preview: 'Hello', body: [{ p: 'Hello' }], action: null, patch: null, publishedAtMs: paidAtMs + 500 };
    expect(mergeReceiptRows([message], receipts).map(row => row.id)).toEqual([8, `receipt:${order.id}`]);
    expect(mergeReceiptRows([], receipts)[0].kind).toBe('receipt');
  });
});
