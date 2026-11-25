'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { CheckoutRequest, CheckoutResult, Sku } from '@contracts/payments';
import { isSkinSku } from '@domain/skins';
import type { GameGateway } from '@/lib/api/gateway';
import type { SupporterShopRead } from '@/lib/api/payments';
import { openApproval, type readPayPalReturn } from './paypal-return';

export type CardState = 'idle' | 'confirm' | 'opening' | 'confirming' | 'owned' | 'cancelled' | 'pending' | 'failed' | 'error';
type Snapshot = { state: CardState; code?: string };
export type PayPalReturn = NonNullable<ReturnType<typeof readPayPalReturn>>;
type ShopOrder = SupporterShopRead['orders'][number];
type LooksOwner = { looks?: { owned: readonly Sku[]; bagSlotsBought: number }; inventoryCapacity: number };
export function cardState(sku: Sku, owner: LooksOwner, orders: readonly ShopOrder[]): CardState {
  const latest = orders.filter(order => order.sku === sku).sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))[0];
  if (isSkinSku(sku) && owner.looks?.owned.includes(sku)) return 'owned';
  if (latest?.status === 'review') return 'error';
  if (sku !== 'bag-slots' && owner.looks?.owned.includes(sku)) return 'owned';
  if (latest?.status === 'pending') return 'pending';
  if (latest?.status === 'capturing') return 'confirming';
  if (latest?.status === 'paid' && !owner.looks && sku !== 'bag-slots' && !isSkinSku(sku)) return 'owned';
  return 'idle';
}
type FlowDeps = { checkout(request: CheckoutRequest): Promise<CheckoutResult>; read(): Promise<SupporterShopRead>;
  refresh(): Promise<void>; navigate(url: string): boolean };
/** Testable async lifecycle. No amounts, provider references, tokens or card data enter a checkout request. */
export function createCheckoutFlow(sku: Sku, deps: FlowDeps, initial?: { state: CardState; orderId?: string }) {
  let value: Snapshot = { state: initial?.state ?? 'idle', ...(initial?.state === 'error' ? { code: 'review' } : {}) }, alive = true, revision = 0, busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined, until = 0, tracking: string | null = initial?.orderId ?? null, polling = false;
  const returned = new Set<string>(), listeners = new Set<() => void>();
  const put = (next: Snapshot) => { if (alive) { value = next; for (const listener of listeners) listener(); } };
  const stop = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; polling = false; };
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
    if (!alive || ticket !== revision) return;
    if (Date.now() >= until) { polling = false; return; }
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
  function startPolling(ticket: number) { until = Date.now() + 60_000; polling = true; poll(ticket); }
  return {
    snapshot: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate() { alive = true; if (tracking && value.state === 'confirming' && !polling) { if (!until) until = Date.now() + 60_000; polling = true; poll(revision); } },
    sync(state: CardState, orderId?: string) {
      if (busy) return;
      const nowOwnsSkin = isSkinSku(sku) && state === 'owned';
      if (!nowOwnsSkin) {
        if (['confirm', 'opening', 'cancelled', 'failed'].includes(value.state)) return;
        if (value.state === 'confirming' && polling && Date.now() < until) return;
        if (value.state === 'error' && value.code !== 'review' && state !== 'error') return;
      }
      // The current return/poll owns its confirmation; a new mount derives only the bag's count from a paid read.
      if (sku === 'bag-slots' && value.state === 'owned' && state === 'idle' && tracking === orderId) return;
      if (state === value.state && (state !== 'error' || value.code === 'review')) return;
      stop(); revision++; put({ state, ...(state === 'error' ? { code: 'review' } : {}) });
      if (state === 'confirming' && orderId) { tracking = orderId; startPolling(revision); }
    },
    pageshow(persisted: boolean) {
      if (!persisted || !alive || value.state !== 'opening') return;
      revision++; busy = false; stop(); put({ state: 'idle' }); void refresh();
    },
    confirm() { if (!busy && !(isSkinSku(sku) && value.state === 'owned')) put({ state: 'confirm' }); },
    dismiss() { if (!busy) put({ state: 'idle' }); },
    async create() {
      if (busy || !alive || (isSkinSku(sku) && value.state === 'owned')) return;
      busy = true; const ticket = ++revision; stop(); put({ state: 'opening' });
      try {
        const result = await deps.checkout({ action: 'create', sku });
        if (!alive || ticket !== revision) return;
        if (!result.ok) {
          put({ state: 'error', code: result.code });
          if (result.code === 'owned' && isSkinSku(sku)) void refresh();
          return;
        }
        tracking = result.orderId;
        if (result.approvalUrl && result.status === 'open') {
          if (!deps.navigate(result.approvalUrl)) put({ state: 'error', code: 'unavailable' });
        } else if (!status(result.status, false)) { put({ state: 'confirming' }); startPolling(ticket); }
      } catch { if (alive && ticket === revision) put({ state: 'error', code: 'unavailable' }); }
      finally { if (ticket === revision) busy = false; }
    },
    async returned(reference: PayPalReturn, onHandled?: (orderId: string) => void) {
      if (!alive || returned.has(reference.orderId)) return;
      returned.add(reference.orderId); busy = true; const ticket = ++revision; tracking = reference.orderId; stop(); put({ state: 'confirming' });
      onHandled?.(reference.orderId);
      try {
        const result = await deps.checkout({ action: reference.kind === 'cancel' ? 'cancel' : 'capture', orderId: reference.orderId });
        if (!alive || ticket !== revision) return;
        if (result.ok && status(result.status)) return;
        if (result.ok && result.status === 'open') { put({ state: reference.kind === 'cancel' ? 'cancelled' : 'failed' }); return; }
        if (!result.ok && ['not-found', 'unauthenticated'].includes(result.code)) { put({ state: 'error', code: result.code }); return; }
      } catch { /* Capture can have succeeded: confirm against the server instead of retrying a charge. */ }
      finally { if (ticket === revision) busy = false; }
      if (alive && ticket === revision) startPolling(ticket);
    },
    dispose() { alive = false; busy = false; revision++; stop(); },
  };
}
export function useCheckout(sku: Sku, options: { gateway: GameGateway; owner: LooksOwner; shop: SupporterShopRead;
  refresh(): Promise<void>; reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void }) {
  const latest = useRef(options); latest.current = options;
  const flow = useMemo(() => createCheckoutFlow(sku, { checkout: input => latest.current.gateway.checkout(input),
    read: () => latest.current.gateway.supporterShop(), refresh: () => latest.current.refresh(), navigate: openApproval },
    { state: cardState(sku, options.owner, options.shop.orders), orderId: options.shop.orders.filter(order => order.sku === sku).sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))[0]?.id }), [sku, options.gateway]);
  const snapshot = useSyncExternalStore(flow.subscribe, flow.snapshot, flow.snapshot);
  useEffect(() => { flow.activate(); return () => flow.dispose(); }, [flow]);
  useEffect(() => {
    const latestOrder = options.shop.orders.filter(order => order.sku === sku).sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))[0];
    flow.sync(cardState(sku, options.owner, options.shop.orders), latestOrder?.id);
  }, [flow, sku, options.owner, options.shop]);
  useEffect(() => { if (options.reference) void flow.returned(options.reference, id => latest.current.onReturnHandled?.(id)); }, [flow, options.reference]);
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => flow.pageshow(event.persisted);
    window.addEventListener('pageshow', shown); return () => window.removeEventListener('pageshow', shown);
  }, [flow]);
  return { ...snapshot, confirm: flow.confirm, dismiss: flow.dismiss, create: flow.create };
}

/** Coalesce overlapping effects (including Strict Mode remounts); a later call still performs a fresh read. */
export function coalescedRead<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => pending ??= load().finally(() => { pending = null; });
}
