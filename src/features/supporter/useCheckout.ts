'use client';

import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { isSeasonPassSku, type CheckoutRequest, type CheckoutResult, type Sku } from '@contracts/payments';
import { isDyePackSku, isDyeSku } from '@domain/dyes';
import { isEventSkinSku, isSkinSku } from '@domain/skins';
import { isWeaponSkinSku } from '@domain/weapon-skins';
import type { GameGateway } from '@/lib/api/gateway';
import type { SupporterShopRead } from '@/lib/api/payments';
import type { OwnerLooks } from '@contracts/reads';
import { openApproval, type readPayPalReturn } from './paypal-return';

export type CardState = 'idle' | 'confirm' | 'opening' | 'confirming' | 'owned' | 'cancelled' | 'pending' | 'failed' | 'revoked' | 'error';
type Snapshot = { state: CardState; code?: string; paymentConfirmed?: true };
export type PayPalReturn = NonNullable<ReturnType<typeof readPayPalReturn>>;
type ShopOrder = SupporterShopRead['orders'][number];
/** A look that is owned once (a skin, a weapon skin); a dye or pack is a stock item that may be bought again, never owned. */
const isOwnedLook = (sku: Sku) => isSkinSku(sku) || isWeaponSkinSku(sku);
const isDye = (sku: Sku) => isDyeSku(sku) || isDyePackSku(sku);
type LooksOwner = { looks?: { owned: Readonly<OwnerLooks['owned']>; bagSlotsBought: number }; inventoryCapacity: number };
export function cardState(sku: Sku, owner: LooksOwner, orders: readonly ShopOrder[]): CardState {
  const latest = orders.filter(order => order.sku === sku).sort((a, b) => b.createdAtMs - a.createdAtMs || b.id.localeCompare(a.id))[0];
  if (isDye(sku)) {
    if (latest?.status === 'review') return 'error';
    if (latest?.status === 'pending') return 'pending';
    return latest?.status === 'capturing' ? 'confirming' : 'idle';
  }
  if (isOwnedLook(sku) && owner.looks?.owned.includes(sku)) return 'owned';
  if (latest?.status === 'review') return 'error';
  const verified = isSeasonPassSku(sku) || isEventSkinSku(sku);
  if (verified && (latest?.status === 'refunded' || latest?.status === 'reversed')) return 'revoked';
  if (sku !== 'bag-slots' && owner.looks?.owned.includes(sku)) return 'owned';
  if (latest?.status === 'pending') return 'pending';
  if (latest?.status === 'capturing') return 'confirming';
  if (verified && (latest?.status === 'cancelled' || latest?.status === 'failed')) return latest.status;
  if (latest?.status === 'paid' && !owner.looks && sku !== 'bag-slots' && !isOwnedLook(sku)) return 'owned';
  return 'idle';
}
type FlowDeps = { checkout(request: CheckoutRequest): Promise<CheckoutResult>; read(): Promise<SupporterShopRead>;
  refresh(): Promise<void>; navigate(url: string): boolean };
/** Testable async lifecycle. No amounts, provider references, tokens or card data enter a checkout request. */
export function createCheckoutFlow(sku: Sku, deps: FlowDeps, initial?: { state: CardState; orderId?: string }) {
  const verified = isSeasonPassSku(sku) || isEventSkinSku(sku);
  const skin = isOwnedLook(sku), dye = isDye(sku);
  let value: Snapshot = { state: initial?.state ?? 'idle', ...(initial?.state === 'error' ? { code: 'review' } : {}) }, alive = true, revision = 0, busy = false;
  let timer: ReturnType<typeof setTimeout> | undefined, until = 0, tracking: string | null = initial?.orderId ?? null, polling = false;
  let paidOrder: string | null = null;
  let revokedOrder = initial?.state === 'revoked' ? tracking : null;
  let checking = false;
  let checkRead: { state: CardState; orderId?: string } | null = null;
  const returned = new Set<string>(), listeners = new Set<() => void>();
  const put = (next: Snapshot) => { if (alive) { value = next; for (const listener of listeners) listener(); } };
  const stop = () => { if (timer !== undefined) clearTimeout(timer); timer = undefined; polling = false; };
  const refresh = async () => { try { await deps.refresh(); } catch { /* Keep the accepted provider status; the next owner read catches up. */ } };
  function status(status: ShopOrder['status'], fromReturn = true): boolean {
    if (status === 'paid') {
      if (verified) paidOrder = tracking;
      // A dye order is complete, not owned: the card returns to idle so it can be bought again.
      stop(); put({ state: dye ? 'idle' : 'owned', paymentConfirmed: true }); void refresh(); return true;
    }
    if (status === 'pending') { stop(); put({ state: 'pending' }); return true; }
    if (status === 'cancelled' || status === 'failed') { stop(); put({ state: fromReturn ? status : 'idle' }); return true; }
    if (status === 'refunded' || status === 'reversed') {
      if (verified) revokedOrder = tracking;
      stop(); put({ state: verified ? 'revoked' : 'idle' }); void refresh(); return true;
    }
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
  function replacement(state: CardState, orderId?: string): boolean {
    return verified && !!orderId && orderId !== tracking && orderId !== revokedOrder && (state === 'pending' || state === 'confirming');
  }
  function sync(state: CardState, orderId?: string) {
    if (busy) {
      if (checking) checkRead = { state, orderId };
      return;
    }
    const differentOrder = replacement(state, orderId);
    if (!(skin && state === 'owned')) {
      if (['confirm', 'opening'].includes(value.state)) return;
      if (['cancelled', 'failed'].includes(value.state) && !differentOrder && state !== 'revoked') return;
      if (value.state === 'confirming' && polling && Date.now() < until && !differentOrder && state !== 'revoked') return;
      if (value.state === 'error' && value.code !== 'review' && state !== 'error' && !differentOrder && state !== 'revoked') return;
    }
    if (verified && orderId && orderId === revokedOrder && state !== 'revoked') return;
    if (verified && orderId && orderId === paidOrder && ['idle', 'pending', 'confirming', 'cancelled', 'failed'].includes(state)) return;
    // The current return/poll owns its confirmation; a new mount derives only the bag's count from a paid read.
    if (sku === 'bag-slots' && value.state === 'owned' && state === 'idle' && tracking === orderId) return;
    if (state === value.state && !differentOrder && (state !== 'error' || value.code === 'review')) return;
    if (verified && state === 'revoked' && orderId) revokedOrder = orderId;
    if (orderId && (verified || state === 'confirming')) tracking = orderId;
    stop(); revision++; put({ state, ...(state === 'error' ? { code: 'review' } : {}) });
    if (state === 'confirming' && orderId) startPolling(revision);
  }
  return {
    snapshot: () => value,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    activate() { alive = true; if (tracking && value.state === 'confirming' && !polling) { if (!until) until = Date.now() + 60_000; polling = true; poll(revision); } },
    sync,
    pageshow(persisted: boolean) {
      if (!persisted || !alive || value.state !== 'opening') return;
      revision++; busy = false; stop(); put({ state: 'idle' }); void refresh();
    },
    confirm() { if (!busy && !(skin && value.state === 'owned')) put({ state: 'confirm' }); },
    dismiss() { if (!busy) put({ state: 'idle' }); },
    async create() {
      if (busy || !alive || (skin && value.state === 'owned')) return;
      busy = true; const ticket = ++revision; stop(); put({ state: 'opening' });
      try {
        const result = await deps.checkout({ action: 'create', sku });
        if (!alive || ticket !== revision) return;
        if (!result.ok) {
          put({ state: 'error', code: result.code });
          if (result.code === 'owned' && skin) void refresh();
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
      checking = false; checkRead = null;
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
    async check() {
      if (!alive || busy || !tracking || !verified || (value.state !== 'pending' && value.state !== 'confirming')) return;
      busy = true; checking = true;
      const ticket = ++revision;
      stop(); put({ state: 'confirming' });
      let result: CheckoutResult | null = null;
      try { result = await deps.checkout({ action: 'check', orderId: tracking }); } catch { /* Leave an uncertain check pending for retry. */ }
      if (!alive || ticket !== revision) return;
      const read = checkRead;
      busy = false; checking = false; checkRead = null;
      // An owner read can replace the order or see a final refund while its earlier check is still in flight.
      if (read && (read.state === 'revoked' || replacement(read.state, read.orderId))) {
        sync(read.state, read.orderId);
        return;
      }
      if (result?.ok && status(result.status)) return;
      put({ state: 'pending' });
    },
    dispose() { alive = false; busy = false; checking = false; checkRead = null; revision++; stop(); },
  };
}
export function useCheckout(sku: Sku, options: { gateway: GameGateway; owner: LooksOwner; shop: SupporterShopRead;
  refresh(): Promise<void>; read?(): Promise<SupporterShopRead>; reference?: PayPalReturn | null; onReturnHandled?(orderId: string): void }) {
  const latest = useRef(options); latest.current = options;
  const flow = useMemo(() => createCheckoutFlow(sku, { checkout: input => latest.current.gateway.checkout(input),
    read: () => latest.current.read?.() ?? latest.current.gateway.supporterShop(), refresh: () => latest.current.refresh(), navigate: openApproval },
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
  return { ...snapshot, confirm: flow.confirm, dismiss: flow.dismiss, create: flow.create, check: flow.check };
}

/** Coalesce overlapping effects (including Strict Mode remounts); a later call still performs a fresh read. */
export function coalescedRead<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => pending ??= load().finally(() => { pending = null; });
}
