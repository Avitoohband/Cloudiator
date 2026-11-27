import { useEffect, useRef, useState } from 'react';
import { skuName, type CheckoutRequest } from '@contracts/payments';
import type { CrossoverOrder, CrossoverRead } from '../../lib/api/crossovers';
import type { GameGateway } from '../../lib/api/gateway';
import { formatPrice } from '../../lib/api/payments';
import { SUPPORTER_TEXT } from '../supporter/supporter-text';
import type { PayPalReturn } from '../supporter/useCheckout';
import { CROSSOVER_TEXT as TEXT } from './crossover-text';
import styles from '../supporter/supporter.module.css';

const CHECKABLE = new Set<CrossoverOrder['status']>(['created', 'open', 'capturing', 'pending', 'review']);
const FINAL = new Set<CrossoverOrder['status']>(['paid', 'refunded', 'reversed', 'expired', 'cancelled', 'failed']);
const REVOKED = new Set<CrossoverOrder['status']>(['refunded', 'reversed']);
const ORDER_TEXT = {
  created: TEXT.pending, open: TEXT.pending, capturing: TEXT.pending, pending: TEXT.pending,
  paid: SUPPORTER_TEXT.confirmed, review: SUPPORTER_TEXT.review, expired: TEXT.expired,
  cancelled: SUPPORTER_TEXT.cancelled, failed: SUPPORTER_TEXT.failed,
  refunded: 'Refund', reversed: 'Reversal',
} satisfies Record<CrossoverOrder['status'], string>;

export type CrossoverOrderReturn = { reference: PayPalReturn; read: CrossoverRead; order: CrossoverOrder };

/** Keep a provider-verified terminal state when a slower read returns an older state of the same order. */
export function eventOrderStatus(current: CrossoverOrder['status'], verified?: CrossoverOrder['status']) {
  if (REVOKED.has(current) || verified === undefined) return current;
  if (REVOKED.has(verified)) return verified;
  if (current === 'paid' || current === 'review' || current === 'expired') return current;
  return FINAL.has(verified) ? verified : current;
}

export function CrossoverOrders({ read, returning, gateway, refresh, onReturnHandled, fallbackId }: {
  read: CrossoverRead | null; returning: CrossoverOrderReturn | null; gateway: GameGateway;
  refresh(): Promise<void>; onReturnHandled?(id: string): void; fallbackId: string;
}) {
  const [page, setPage] = useState<CrossoverRead | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [verified, setVerified] = useState<CrossoverOrder | null>(null);
  const handled = useRef<string | null>(null), pending = useRef(false), alive = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function check(order: CrossoverOrder, action: Exclude<CheckoutRequest['action'], 'create'>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(order.id);
    try {
      const answer = await gateway.checkout({ action, orderId: order.id });
      if (answer.ok && answer.orderId === order.id && alive.current) {
        if (answer.status !== 'cancelled' || action === 'cancel') setVerified({ ...order, status: answer.status });
      }
      await refresh();
      if (gateway.crossovers) {
        const confirmed = await gateway.crossovers({ orderId: order.id });
        const current = confirmed.returnOrder;
        if (current && alive.current) {
          if (FINAL.has(current.status)) setVerified(current);
          setPage(previous => previous && ({ ...previous, orders: previous.orders.map(row => row.id === order.id ? current : row) }));
        }
      }
    } catch { /* The displayed order is still the last verified result. */ }
    finally {
      pending.current = false;
      if (alive.current) setBusy(null);
    }
  }

  useEffect(() => {
    if (!returning || returning.order.id === handled.current) return;
    const { order, reference, read: result } = returning;
    handled.current = order.id;
    const event = result.event;
    const canCapture = event?.phase === 'active' && event.checkoutOpen && event.offers.some(offer => offer.sku === order.sku);
    const action = canCapture && order.status === 'open' ? (reference.kind === 'cancel' ? 'cancel' : 'capture') : 'check';
    // Only a fresh, matching sale permits a capture. A return alone is never a payment confirmation.
    const done = FINAL.has(order.status) ? Promise.resolve() : check(order, action);
    void done.finally(() => { if (alive.current) onReturnHandled?.(order.id); });
  }, [returning, onReturnHandled]);

  async function next() {
    const cursor = (page ?? read)?.nextOrderCursor;
    if (!cursor || !gateway.crossovers || moving) return;
    setMoving(true); setFailed(false);
    try {
      const value = await gateway.crossovers({ beforeOrder: cursor });
      if (alive.current) setPage(value);
    } catch { if (alive.current) setFailed(true); }
    finally { if (alive.current) setMoving(false); }
  }

  const orders = [...((page ?? read)?.orders ?? [])];
  if (!page && returning && !orders.some(order => order.id === returning.order.id)) orders.unshift(returning.order);
  if (!orders.length && !page) return null;
  return <section className={styles.eventOrders} aria-label={TEXT.orders}>
    <h2>{TEXT.orders}</h2>
    {orders.map(order => {
      const status = eventOrderStatus(order.status, verified?.id === order.id ? verified.status : undefined);
      return <article className={styles.eventOrder} key={order.id}>
        <h3>{skuName(order.sku)}</h3>
        <p>{formatPrice(order.amountMinor, order.currency)} USD</p>
        <p tabIndex={-1} id={`event-order-${order.id}`} role="status">{ORDER_TEXT[status]}</p>
        {CHECKABLE.has(status) && <button type="button" aria-disabled={busy !== null || undefined} aria-busy={busy === order.id || undefined}
          data-focus-fallback={`event-order-${order.id}`} onClick={() => void check(order, 'check')}>Check status</button>}
      </article>;
    })}
    <div className={styles.eventActions}>
      {page && <button type="button" disabled={moving} data-focus-fallback={fallbackId} onClick={() => { setPage(null); setFailed(false); }}>‹ Back</button>}
      {(page ?? read)?.nextOrderCursor && <button type="button" aria-disabled={moving || undefined} onClick={() => void next()}>Next ›</button>}
      {failed && <button type="button" onClick={() => void next()}>Try again</button>}
    </div>
  </section>;
}
