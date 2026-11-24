import { describe, expect, it } from 'vitest';
import { createFakePayPal } from '../fixtures/fake-paypal.mjs';
import { makePayPalClient } from '../../supabase/functions/_shared/backend/paypal.ts';

const orderId = '11111111-1111-4111-8111-111111111111';
const local = () => ({ id: orderId, sku: 'camp-dog' as const, amountMinor: 399, currency: 'USD' as const, createKey: crypto.randomUUID() });
function setup() {
  const fake = createFakePayPal({ publicOrigin: 'http://127.0.0.1:54399', webhookUrl: 'http://127.0.0.1/webhook' });
  const paypal = makePayPalClient(fake.config, fake.fetch);
  return { fake, paypal };
}
describe('in-process fake PayPal (no sockets)', () => {
  it('checks the CRC of raw event text rather than the equivalent re-serialized object (L1)', async () => {
    const { fake, paypal } = setup();
    const rawBody = '{ "id": "EVENTRAW", "event_type": "PAYMENT.CAPTURE.COMPLETED", "resource": { "note": "caf\\u00e9 \\/ ok", "value": 1.10 } }\n';
    const delivery = await fake.send('PAYMENT.CAPTURE.COMPLETED', {}, { rawBody });
    expect(await paypal.verifyWebhook(delivery.headers, rawBody)).toBe(true);
    expect(await paypal.verifyWebhook(delivery.headers, JSON.stringify(JSON.parse(rawBody)))).toBe(false);
  });
  it('enforces Basic and bearer authentication without retaining credentials in its request log', async () => {
    const { fake } = setup();
    expect((await fake.fetch(fake.config.apiBase + '/v1/oauth2/token', { method: 'POST' })).status).toBe(401);
    expect((await fake.fetch(fake.config.apiBase + '/v2/checkout/orders/unknown')).status).toBe(401);
    expect(fake.requests().every(request => Object.keys(request).every(key => ['method', 'path', 'requestId'].includes(key)))).toBe(true);
  });
  it('replays create and capture keys, refuses a duplicate invoice and captures only after approval', async () => {
    const { fake, paypal } = setup(); const order = local();
    const first = await paypal.createOrder(order);
    expect(await paypal.createOrder(order)).toEqual(first);
    await expect(paypal.createOrder({ ...order, createKey: crypto.randomUUID() })).rejects.toThrow('paypal-unavailable');
    expect(await paypal.captureOrder(first.providerOrderId, crypto.randomUUID())).toBe('not-approved');
    const page = await fake.fetch(first.approvalUrl); const html = await page.text();
    expect(html).toContain('Approve'); expect(html).toContain('Cancel');
    const approved = await fake.fetch(first.approvalUrl + '&action=approve');
    expect(approved.status).toBe(302);
    const returned = new URL(approved.headers.get('Location')!);
    expect(returned.searchParams.get('supporter')).toBe('return'); expect(returned.searchParams.get('order')).toBe(orderId);
    expect(returned.searchParams.get('token')).toBe(first.providerOrderId); expect(returned.searchParams.has('PayerID')).toBe(true);
    const key = crypto.randomUUID(); const captured = await paypal.captureOrder(first.providerOrderId, key);
    expect(typeof captured).toBe('object'); expect(await paypal.captureOrder(first.providerOrderId, key)).toEqual(captured);
    if (typeof captured === 'object') expect(await paypal.getCapture(captured.captureId)).toEqual(captured);
    expect(fake.requests().filter(request => request.path === '/v2/checkout/orders' && request.method === 'POST')).toHaveLength(3);
  });
  it('renders a same-tab cancel redirect and supports pending and declined scenarios', async () => {
    for (const scenario of ['completed', 'pending', 'declined'] as const) {
      const { fake, paypal } = setup(); const first = await paypal.createOrder(local());
      const cancel = await fake.fetch(first.approvalUrl + '&action=cancel');
      expect(cancel.status).toBe(302); expect(new URL(cancel.headers.get('Location')!).searchParams.get('supporter')).toBe('cancel');
      await fake.fetch(first.approvalUrl + '&action=approve'); fake.scenario(scenario);
      const capture = await paypal.captureOrder(first.providerOrderId, crypto.randomUUID());
      expect(typeof capture === 'object' ? capture.status : capture).toBe(scenario === 'declined' ? 'declined' : scenario.toUpperCase());
    }
  });
  it('verifies only its own HMAC over transmission id, time, webhook id and the body CRC32', async () => {
    const { fake, paypal } = setup();
    const delivery = await fake.send('PAYMENT.CAPTURE.COMPLETED', { id: 'CAPTURE1' });
    expect(await paypal.verifyWebhook(delivery.headers, delivery.rawBody)).toBe(true);
    expect(await paypal.verifyWebhook(delivery.headers, JSON.stringify({ ...delivery.event, resource: { id: 'CHANGED' } }))).toBe(false);
    const bad = await fake.send('PAYMENT.CAPTURE.COMPLETED', { id: 'CAPTURE1' }, { badSignature: true });
    expect(await paypal.verifyWebhook(bad.headers, bad.rawBody)).toBe(false);
  });
  it('makes full refunds, partial refunds and reversals available as authoritative capture state', async () => {
    for (const kind of ['full', 'partial', 'reverse']) {
      const { fake, paypal } = setup(); const first = await paypal.createOrder(local());
      await fake.fetch(first.approvalUrl + '&action=approve');
      const facts = await paypal.captureOrder(first.providerOrderId, crypto.randomUUID());
      if (typeof facts !== 'object') throw Error('capture missing');
      if (kind === 'reverse') await fake.reverse(facts.captureId); else await fake.refund(facts.captureId, { partial: kind === 'partial' });
      expect((await paypal.getCapture(facts.captureId)).status).toBe(kind === 'partial' ? 'PARTIALLY_REFUNDED' : kind === 'full' ? 'REFUNDED' : 'REVERSED');
    }
  });
});
