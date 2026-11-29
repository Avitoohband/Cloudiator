import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import type { CheckoutResult, Sku } from '@contracts/payments';
import { SupporterShop } from '../../src/features/supporter/SupporterShop';
import { createCheckoutFlow } from '../../src/features/supporter/useCheckout';
import * as eventOrders from '../../src/features/events/CrossoverOrders';
import type { GameGateway } from '../../src/lib/api/gateway';
import { ownerFixture } from '../fixtures/domain';

const sku = 'skin:copper-lantern' as Sku;
const orderId = '20c69536-3a90-41df-b32c-c9307aec1b9c';
const replacementId = 'ec4339b6-93d9-4480-a989-c6f370bd30d9';
const startMs = Date.UTC(2026, 11, 10);
const endMs = Date.UTC(2026, 11, 24);

function render(phase: 'announced' | 'active' | 'ended', checkoutOpen: boolean) {
  const event = { id: 'lantern-vigil', messageId: 42, title: 'Lantern Vigil', preview: 'Lantern Vigil',
    startMs, endMs, phase, checkoutOpen, offers: [{ sku: 'skin:copper-lantern' as const, amountMinor: 299, currency: 'USD' as const, owned: false }],
    titleId: 'vigil-keeper' as const, days: 2, earned: false };
  const props = {
    owner: ownerFixture, gateway: {} as GameGateway, refresh: async () => {}, openLooks: () => {},
    initialShop: { catalog: [], orders: [], checkoutOpen: true },
    crossovers: { read: { event, serverNowMs: phase === 'ended' ? endMs : phase === 'announced' ? startMs - 1 : startMs,
      orders: [], nextOrderCursor: null, returnOrder: null }, onEvent: () => {}, refresh: async () => null },
  };
  return renderToStaticMarkup(createElement(SupporterShop, props)).replace(/<!--.*?-->/g, '');
}

test('shows an announced skin preview but gates checkout until the window opens', () => {
  const html = render('announced', false);
  expect(html).toContain('Limited-time event');
  expect(html).toContain('Starts 10 Dec at 00:00 UTC.');
  expect(html).toContain('aria-label="Preview Copper Lantern"');
  expect(html).not.toContain('aria-label="Buy Copper Lantern');
});

test('keeps the approved deadline and pause text with the sale price, and removes the sale card at close', () => {
  const live = render('active', true), paused = render('active', false), ended = render('ended', false);
  expect(live).toContain('Ends 24 Dec at 00:00 UTC.');
  expect(live).toContain('You can keep wearing this skin after the event ends.');
  expect(live).toContain('aria-label="Buy Copper Lantern for $2.99 USD"');
  expect(paused).toContain('Event checkout is paused.');
  expect(paused).not.toContain('aria-label="Buy Copper Lantern');
  expect(ended).not.toContain('aria-label="Preview Copper Lantern"');
  expect(ended).not.toContain('aria-label="Buy Copper Lantern');
});

test('checks an event order without capture and keeps a newer verified refund ahead of a stale paid result', async () => {
  let answer!: (result: CheckoutResult) => void;
  const checkout = vi.fn(() => new Promise<CheckoutResult>(resolve => { answer = resolve; }));
  const flow = createCheckoutFlow(sku, {
    checkout, read: async () => ({ catalog: [], orders: [], checkoutOpen: false }), refresh: async () => {}, navigate: () => false,
  }, { state: 'pending', orderId });
  const checking = flow.check();
  expect(checkout).toHaveBeenCalledExactlyOnceWith({ action: 'check', orderId });
  flow.sync('revoked', orderId);
  answer({ ok: true, status: 'paid', orderId });
  await checking;
  expect(flow.snapshot().state).toBe('revoked');
  flow.sync('pending', orderId);
  expect(flow.snapshot().state).toBe('revoked');
  flow.sync('pending', replacementId);
  expect(flow.snapshot().state).toBe('pending');
  flow.dispose();
});

test('keeps a verified refund ahead of a stale paid snapshot in recent event orders', () => {
  expect(eventOrders.eventOrderStatus).toBeTypeOf('function');
  expect(eventOrders.eventOrderStatus('paid', 'refunded')).toBe('refunded');
  expect(eventOrders.eventOrderStatus('refunded', 'paid')).toBe('refunded');
  expect(eventOrders.eventOrderStatus('pending', 'paid')).toBe('paid');
  expect(eventOrders.eventOrderStatus('review', 'paid')).toBe('review');
});
