import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { createCheckoutFlow } from '../../src/features/supporter/useCheckout';
import { parseSupporterShop, readSupporterShop } from '../../src/lib/api/payments';
import type { CheckoutRequest, CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';

const sku = 'season-pass-winter';
const previousOrder = '22222222-2222-4222-8222-222222222222';
const currentOrder = '33333333-3333-4333-8333-333333333333';
const receiptRequest = { action: 'check', orderId: currentOrder };
const dependencies = (checkout: (request: CheckoutRequest) => Promise<CheckoutResult>) => ({
  checkout, navigate: () => false, refresh: async () => {},
  read: async () => ({ catalog: [], checkoutOpen: true, orders: [] }),
});

it.each([
  { name: 'the first pending order', state: 'idle' as const, orderId: undefined },
  { name: 'a replacement pending order', state: 'pending' as const, orderId: previousOrder },
])('checks $name discovered by a mounted shop read', async initial => {
  const checkout = vi.fn(async (_request: CheckoutRequest): Promise<CheckoutResult> =>
    ({ ok: true, orderId: currentOrder, status: 'pending' }));
  const flow = createCheckoutFlow(sku, dependencies(checkout), initial);
  flow.sync('pending', currentOrder);
  await flow.check();
  expect(checkout).toHaveBeenCalledExactlyOnceWith(receiptRequest);
});

it('keeps a verified refund settled when a stale pending snapshot arrives for the same order', async () => {
  const checkout = vi.fn(async (request: CheckoutRequest): Promise<CheckoutResult> => {
    if (request.action !== 'check') throw Error('unexpected checkout action');
    return { ok: true, orderId: request.orderId, status: request.orderId === previousOrder ? 'refunded' : 'pending' };
  });
  const refresh = vi.fn(async () => {});
  const flow = createCheckoutFlow(sku, { ...dependencies(checkout), refresh }, { state: 'pending', orderId: previousOrder });
  await flow.check();
  flow.sync('pending', previousOrder);
  expect(flow.snapshot().state).not.toBe('pending');
  expect(refresh).toHaveBeenCalledTimes(1);

  flow.sync('pending', currentOrder);
  expect(flow.snapshot().state).toBe('pending');
  await flow.check();
  expect(checkout).toHaveBeenLastCalledWith(receiptRequest);
});

it('keeps a verified paid status over stale snapshots and still accepts a later refund for the same order', async () => {
  const checkout = vi.fn(async (): Promise<CheckoutResult> => ({ ok: true, orderId: previousOrder, status: 'paid' }));
  const flow = createCheckoutFlow(sku, dependencies(checkout), { state: 'pending', orderId: previousOrder });
  await flow.check();
  flow.sync('pending', previousOrder);
  flow.sync('idle', previousOrder);
  expect(flow.snapshot().state).toBe('owned');
  flow.sync('revoked', previousOrder);
  expect(flow.snapshot().state).toBe('revoked');
  flow.sync('pending', currentOrder);
  expect(flow.snapshot().state).toBe('pending');
});

it.each(['cancelled', 'failed'] as const)('keeps a replacement order read during a check that returns %s', async status => {
  let release!: (outcome: CheckoutResult) => void;
  const checkout = vi.fn(async (_request: CheckoutRequest): Promise<CheckoutResult> =>
    ({ ok: true, orderId: currentOrder, status: 'pending' }))
    .mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  const flow = createCheckoutFlow(sku, dependencies(checkout), { state: 'pending', orderId: previousOrder });
  const check = flow.check();
  flow.sync('pending', currentOrder);
  release({ ok: true, orderId: previousOrder, status });
  await check;
  expect(flow.snapshot().state).toBe('pending');
  await flow.check();
  expect(checkout).toHaveBeenLastCalledWith(receiptRequest);
});

it('keeps a newer owner refund read over an older paid check response for the same order', async () => {
  let release!: (outcome: CheckoutResult) => void;
  const checkout = vi.fn((_request: CheckoutRequest) => new Promise<CheckoutResult>(resolve => { release = resolve; }));
  const flow = createCheckoutFlow(sku, dependencies(checkout), { state: 'pending', orderId: currentOrder });
  const check = flow.check();
  flow.sync('revoked', currentOrder);
  release({ ok: true, orderId: currentOrder, status: 'paid' });
  await check;
  expect(flow.snapshot().state).toBe('revoked');
  flow.sync('pending', currentOrder);
  expect(flow.snapshot().state).toBe('revoked');
});

it('retains an older unresolved season order beside the bounded latest purchase history', async () => {
  const queries: URLSearchParams[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  const row = (id: string, sku: string, status: string, at: number) => ({
    id, sku, status, amount_minor: 499, currency: 'USD', created_at_ms: at, paid_at_ms: status === 'paid' ? at : null, closed_at_ms: null,
  });
  const recent = Array.from({ length: 20 }, (_, n) => row(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    'bag-slots', 'paid', 200 - n));
  const openSeason = row(currentOrder, sku, 'pending', 100);
  const load: typeof fetch = async input => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/paid_catalog')) return json([]);
    if (url.pathname.endsWith('/payment_settings')) return json({ checkout_enabled: false });
    if (!url.pathname.endsWith('/payment_orders')) throw Error('unexpected table');
    queries.push(url.searchParams);
    return json(url.searchParams.has('status') ? [openSeason] : recent);
  };
  const client = createClient('https://example.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: load },
  });
  const shop = await readSupporterShop(client);
  expect(shop.orders.map(order => order.id)).toEqual([...recent.map(order => order.id), currentOrder]);
  const unresolved = queries.find(query => query.has('status'));
  expect(unresolved?.get('sku')).toBe('like.season-pass-*');
  expect(unresolved?.get('status')).toBe('in.(created,open,capturing,pending,review)');
  expect(unresolved?.get('limit')).toBe('20');
});

it('keeps an older unresolved season order beside skins in the versioned shop response', () => {
  const row = (id: string, kind: string, status: string, at: number) => ({
    id, sku: kind, status, amount_minor: 499, currency: 'USD', created_at_ms: at, paid_at_ms: null, closed_at_ms: null,
  });
  const recent = Array.from({ length: 20 }, (_, n) => row(`00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    'skin:ashroad-ronin', 'paid', 200 - n));
  const season = row(currentOrder, sku, 'pending', 100);
  const returned = parseSupporterShop({ checkout_enabled: false, catalog: [
    { sku: 'skin:ashroad-ronin', amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1 },
    { sku, amount_minor: 499, currency: 'USD', renown_price: null, max_per_account: 1 },
  ], orders: recent, unresolved_orders: [season, season] });
  expect(returned.catalog.map(item => item.sku)).toEqual(['skin:ashroad-ronin', sku]);
  expect(returned.orders.map(order => order.id)).toEqual([...recent.map(order => order.id), currentOrder]);
});
