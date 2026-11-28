import { isPaymentUuid, ORDER_STATUSES, type OrderStatus } from '@contracts/payments';
import { isEventSkinSku, type SkinSku } from '@domain/skins';
import type { SupporterShopRead } from './payments';
import { GatewayReadError } from './reads';

export type CrossoverPhase = 'announced' | 'active' | 'ended';
export type CrossoverOffer = { sku: SkinSku; amountMinor: number; currency: 'USD'; owned: boolean };
export type CrossoverEvent = {
  id: string; messageId: number; title: string; preview: string; startMs: number; endMs: number;
  phase: CrossoverPhase; checkoutOpen: boolean; offers: CrossoverOffer[];
  titleId: 'vigil-keeper' | null; days: number | null; earned: boolean;
};
export type CrossoverOrder = {
  id: string; sku: SkinSku; status: OrderStatus | 'expired'; createdAtMs: number;
  amountMinor: number; currency: 'USD'; paidAtMs: number | null; closedAtMs: number | null;
};
export type CrossoverRead = {
  serverNowMs: number; event: CrossoverEvent | null; orders: CrossoverOrder[];
  nextOrderCursor: string | null; returnOrder: CrossoverOrder | null;
};
export type CrossoverQuery = { messageId?: number; beforeOrder?: string; orderId?: string };

const record = (input: unknown): input is Record<string, unknown> => typeof input === 'object' && input !== null && !Array.isArray(input);
const whole = (input: unknown): input is number => typeof input === 'number' && Number.isSafeInteger(input) && input >= 0;
const paid = (input: Record<string, unknown>) => whole(input.amountMinor) && input.amountMinor > 0 && input.currency === 'USD';
const timestamp = (input: unknown): input is number => whole(input) && input <= 8_640_000_000_000_000;
const text = (input: unknown, max: number): input is string => typeof input === 'string' && input.trim().length > 0 && input.length <= max;
const unavailable = () => new GatewayReadError('unavailable');

export function crossoverPhase(event: Pick<CrossoverEvent, 'startMs' | 'endMs'>, nowMs: number): CrossoverPhase {
  return nowMs < event.startMs ? 'announced' : nowMs < event.endMs ? 'active' : 'ended';
}

function offer(input: unknown): input is CrossoverOffer {
  return record(input) && isEventSkinSku(input.sku) && paid(input) && typeof input.owned === 'boolean';
}

function order(input: unknown): input is CrossoverOrder {
  return record(input) && isPaymentUuid(input.id) && isEventSkinSku(input.sku) && paid(input)
    && timestamp(input.createdAtMs) && (input.paidAtMs === null || timestamp(input.paidAtMs))
    && (input.closedAtMs === null || timestamp(input.closedAtMs))
    && (input.status === 'expired' || ORDER_STATUSES.some(status => status === input.status));
}

function event(input: unknown, nowMs: number): input is CrossoverEvent {
  return record(input) && typeof input.id === 'string' && /^[a-z][a-z0-9-]{2,39}$/.test(input.id) && whole(input.messageId) && input.messageId > 0
    && text(input.title, 80) && text(input.preview, 200) && timestamp(input.startMs) && timestamp(input.endMs) && input.startMs < input.endMs
    && input.phase === crossoverPhase({ startMs: input.startMs, endMs: input.endMs }, nowMs)
    && typeof input.checkoutOpen === 'boolean' && (!input.checkoutOpen || input.phase === 'active')
    && Array.isArray(input.offers) && input.offers.length <= 3 && input.offers.every(offer)
    && (input.titleId === null ? input.days === null && input.earned === false
      : input.titleId === 'vigil-keeper' && (input.days === null || (whole(input.days) && input.days <= 3)) && input.earned === (input.days === 3));
}

export function parseCrossovers(input: unknown): CrossoverRead {
  if (!record(input) || !timestamp(input.serverNowMs) || !(input.event === null || event(input.event, input.serverNowMs))
    || !Array.isArray(input.orders) || input.orders.length > 20 || !input.orders.every(order)
    || !(input.nextOrderCursor === null || isPaymentUuid(input.nextOrderCursor)) || !(input.returnOrder === null || order(input.returnOrder))) throw unavailable();
  return { serverNowMs: input.serverNowMs, event: input.event, orders: input.orders,
    nextOrderCursor: input.nextOrderCursor, returnOrder: input.returnOrder };
}

export function crossoverSearch({ messageId, beforeOrder, orderId }: CrossoverQuery = {}): URLSearchParams {
  const query = new URLSearchParams();
  if (messageId !== undefined) {
    if (!whole(messageId) || messageId === 0) throw unavailable();
    query.set('message_id', String(messageId));
  }
  if (beforeOrder !== undefined) {
    if (!isPaymentUuid(beforeOrder)) throw unavailable();
    query.set('before_order', beforeOrder);
  }
  if (orderId !== undefined) {
    if (!isPaymentUuid(orderId)) throw unavailable();
    query.set('order_id', orderId);
  }
  return query;
}

export function supporterOrder(order: CrossoverOrder): SupporterShopRead['orders'][number] {
  return { ...order, status: order.status === 'expired' ? 'cancelled' : order.status };
}
