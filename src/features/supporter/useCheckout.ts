'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { CheckoutRequest, CheckoutResult, Sku } from '@contracts/payments';
import type { GameGateway } from '@/lib/api/gateway';
import type { SupporterShopRead } from '@/lib/api/payments';
import { openApproval, type readPayPalReturn } from './paypal-return';

export type CardState = 'idle' | 'confirm' | 'opening' | 'confirming' | 'owned' | 'cancelled' | 'pending' | 'failed' | 'error';
type Snapshot = { state: CardState; code?: string };
export type PayPalReturn = NonNullable<ReturnType<typeof readPayPalReturn>>;
type ShopOrder = SupporterShopRead['orders'][number];
type LooksOwner = { looks?: { owned: readonly Sku[]; bagSlotsBought: number }; inventoryCapacity: number };
export function cardState(sku: Sku, owner: LooksOwner, orders: readonly ShopOrder[]): CardState {
  if (sku !== 'bag-slots' && owner.looks?.owned.includes(sku)) return 'owned';
  const latest = orders.filter(order => order.sku === sku).sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))[0];
  if (latest?.status === 'pending') return 'pending';
  if (latest?.status === 'capturing') return 'confirming';
  if (latest?.status === 'paid' && (!owner.looks || sku === 'bag-slots')) return 'owned';
  return 'idle';
}
type FlowDeps = { checkout(request: CheckoutRequest): Promise<CheckoutResult>; read(): Promise<SupporterShopRead>;
  refresh(): Promise<void>; navigate(url: string): boolean };
/** Testable async lifecycle. No amounts, provider references, tokens or card data enter a checkout request. */
export function createCheckoutFlow(sku: Sku, deps: FlowDeps) {
  let value: Snapshot = { state: 'idle' }, alive = true, revision = 0, busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined, until = 0, tracking: string | null = null;
  const returned = new Set<string>(), listeners = new Set<() => void>();
  const put = (next: Snapshot) => { if (alive) { value = next; for (const listener of listeners) listener(); } };
  const stop = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; };
  const refresh = async () => { try { await deps.refresh(); } catch { /* Keep the accepted provider status; the next owner read catches up. */ } };
  function status(status: ShopOrder['status'], fromReturn = true): boolean {
    if (status === 'paid') { stop(); put({ state: 'owned' }); void refresh(); return true; }
    if (status === 'pending') { stop(); put({ state: 'pending' }); return true; }
    if (status === 'cancelled' || status === 'failed') { stop(); put({ state: fromReturn ? status : 'idle' }); return true; }
    if (['refunded', 'reversed'].includes(status)) { stop(); put({ state: 'idle' }); void refresh(); return true; }
    if (status === 'review') { stop(); put({ state: 'error', code: 'review' }); return true; }
    return false;
  }
  function poll(ticket: number) {
    if (!alive || ticket !== revision || Date.now() >= until) return;
    timer = setTimeout(async () => {
      timer = undefined;
      try {
        const data = await deps.read();
        if (!alive || ticket !== revision) return;
        const order = data.orders.find(order => order.id === tracking && order.sku === sku);
        if (order && status(order.status)) return;
      } catch { /* An uncertain provider outcome stays confirming; never say nothing was charged. */ }
      poll(ticket);
    }, Math.min(3000, until - Date.now()));
  }
  return {
    snapshot: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate() { alive = true; if (tracking && value.state === 'confirming') { until = Date.now() + 60_000; poll(revision); } },
    sync(state: CardState, orderId?: string) {
      if (!busy && !['confirm', 'opening', 'confirming', 'cancelled', 'failed', 'error'].includes(value.state) && state !== value.state) {
        put({ state });
        if (state === 'confirming' && orderId) { tracking = orderId; until = Date.now() + 60_000; poll(++revision); }
      }
    },
    confirm() { if (!busy) put({ state: 'confirm' }); },
    dismiss() { if (!busy) put({ state: 'idle' }); },
    async create() {
      if (busy || !alive) return;
      busy = true; const ticket = ++revision; stop(); put({ state: 'opening' });
      try {
        const result = await deps.checkout({ action: 'create', sku });
        if (!alive || ticket !== revision) return;
        if (!result.ok) { put({ state: 'error', code: result.code }); return; }
        tracking = result.orderId;
        if (result.approvalUrl && result.status === 'open') {
          if (!deps.navigate(result.approvalUrl)) put({ state: 'error', code: 'unavailable' });
        } else if (!status(result.status, false)) { put({ state: 'confirming' }); until = Date.now() + 60_000; poll(ticket); }
      } catch { if (alive && ticket === revision) put({ state: 'error', code: 'unavailable' }); }
      finally { if (ticket === revision) busy = false; }
    },
    async returned(reference: PayPalReturn) {
      if (!alive || returned.has(reference.orderId)) return;
      returned.add(reference.orderId); busy = true; const ticket = ++revision; tracking = reference.orderId; stop(); put({ state: 'confirming' });
      try {
        const result = await deps.checkout({ action: reference.kind === 'cancel' ? 'cancel' : 'capture', orderId: reference.orderId });
        if (!alive || ticket !== revision) return;
        if (result.ok && status(result.status)) return;
        if (result.ok && result.status === 'open') { put({ state: reference.kind === 'cancel' ? 'cancelled' : 'failed' }); return; }
        if (!result.ok && ['not-found', 'unauthenticated'].includes(result.code)) { put({ state: 'error', code: result.code }); return; }
      } catch { /* Capture can have succeeded: confirm against the server instead of retrying a charge. */ }
      finally { if (ticket === revision) busy = false; }
      if (alive && ticket === revision) { until = Date.now() + 60_000; poll(ticket); }
    },
    dispose() { alive = false; busy = false; revision++; stop(); },
  };
}
export function useCheckout(sku: Sku, options: { gateway: GameGateway; owner: LooksOwner; shop: SupporterShopRead;
  refresh(): Promise<void>; reference?: PayPalReturn | null }) {
  const latest = useRef(options); latest.current = options;
  const flow = useMemo(() => createCheckoutFlow(sku, { checkout: input => latest.current.gateway.checkout(input),
    read: () => latest.current.gateway.supporterShop(), refresh: () => latest.current.refresh(), navigate: openApproval }), [sku, options.gateway]);
  const snapshot = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  useEffect(() => { flow.activate(); return () => flow.dispose(); }, [flow]);
  useEffect(() => {
    const latestOrder = options.shop.orders.filter(order => order.sku === sku).sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))[0];
    flow.sync(cardState(sku, options.owner, options.shop.orders), latestOrder?.id);
  }, [flow, sku, options.owner, options.shop]);
  useEffect(() => { if (options.reference) void flow.returned(options.reference); }, [flow, options.reference]);
  return { ...snapshot, confirm: flow.confirm, dismiss: flow.dismiss, create: flow.create };
}
