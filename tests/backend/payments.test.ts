import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCheckoutHandler, createWebhookHandler, createReconcileHandler, createPaymentStore, createVerificationBudget } from '../../supabase/functions/_shared/backend/payments.ts';
import type { CaptureStart, PaymentStore, PaymentRecord } from '../../supabase/functions/_shared/backend/payments.ts';
import type { CaptureFacts, CheckoutResult, PaymentOutcome } from '../../supabase/functions/_shared/contracts/payments.ts';
import { makePayPalClient, paypalConfig } from '../../supabase/functions/_shared/backend/paypal.ts';
import { createFakePayPal } from '../fixtures/fake-paypal.mjs';
import { bearerMatches, readCommandBody, readJsonBody, readTextBody } from '../../supabase/functions/_shared/backend/http.ts';
import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { marketErrorText } from '../../src/features/market/market-text';

const origin = 'https://cloudiator.example', actorId = '11111111-1111-4111-8111-111111111111';
const checkoutHeaders = { Authorization: 'Bearer member', 'Content-Type': 'application/json' };
const orderId = '22222222-2222-4222-8222-222222222222';
function setup() {
  const values: Record<string, string> = { PAYPAL_ENV: 'sandbox', PAYPAL_CLIENT_ID: crypto.randomUUID(), PAYPAL_CLIENT_SECRET: crypto.randomUUID(),
    PAYPAL_WEBHOOK_ID: crypto.randomUUID(), PAYPAL_MERCHANT_ID: crypto.randomUUID(), PAYMENT_RETURN_ORIGIN: origin };
  const config = paypalConfig(name => values[name], [origin]);
  const captureKey = crypto.randomUUID(), createKey = crypto.randomUUID();
  const order: PaymentRecord = { orderId, ownerId: actorId, sku: 'supporter-banner', amountMinor: 299, currency: 'USD', environment: 'sandbox',
    providerOrderId: 'ORDER1', captureId: null, status: 'open', createdAtMs: Date.now(), captureKey };
  const capture: CaptureFacts = { captureId: 'CAPTURE1', providerOrderId: 'ORDER1', status: 'COMPLETED', customId: orderId,
    invoiceId: orderId, amountMinor: 299, currency: 'USD', payeeMerchantId: config.merchantId };
  const reserved = { id: orderId, sku: 'supporter-banner' as const, amountMinor: 299, currency: 'USD' as const, environment: 'sandbox' as const,
    status: 'created' as const, createKey, providerOrderId: null as string | null, approvalUrl: null as string | null };
  const store = {
    settings: vi.fn(async () => ({ checkoutEnabled: true, environment: 'sandbox' as const })),
    reserve: vi.fn<PaymentStore['reserve']>(async () => ({ ok: true, order: { ...reserved } })),
    attach: vi.fn(async () => ({ ok: true as const, orderId, status: 'open' as const })),
    beginCapture: vi.fn(async (): Promise<CaptureStart> => ({ status: 'capturing', providerOrderId: 'ORDER1', captureKey })),
    facts: vi.fn(async (_id: string): Promise<PaymentRecord | null> => ({ ...order })),
    apply: vi.fn(async (outcome: PaymentOutcome): Promise<CheckoutResult> => ({ ok: true, orderId: outcome.orderId,
      status: outcome.kind === 'completed' ? 'paid' : outcome.kind === 'full-refund' ? 'refunded' : outcome.kind === 'not-approved' ? 'open'
        : outcome.kind === 'declined' ? 'failed' : outcome.kind === 'cancelled' ? 'cancelled' : outcome.kind === 'pending' ? 'pending' : 'review' })),
    due: vi.fn(async (_batch: number): Promise<PaymentRecord[]> => []), checked: vi.fn(async (_orderId: string) => undefined),
    checkFailed: vi.fn(async (_orderId: string) => undefined),
    cleanup: vi.fn(async () => undefined), consumeWebhookRate: vi.fn(async (_lane?: 'invalid' | 'verified'): Promise<number | null> => null),
  } satisfies PaymentStore;
  const paypal = { config, createOrder: vi.fn(async () => ({ providerOrderId: 'ORDER1', approvalUrl: config.checkoutOrigin + '/checkoutnow?token=ORDER1' })),
    getOrder: vi.fn(async (_id: string, _signal?: AbortSignal) => ({ status: 'APPROVED', captures: [] as CaptureFacts[] })),
    captureOrder: vi.fn(async (_id: string, _key: string, _signal?: AbortSignal): Promise<CaptureFacts | 'not-approved' | 'declined'> => ({ ...capture })),
    getCapture: vi.fn(async (_id: string, _signal?: AbortSignal) => ({ ...capture })), verifyWebhook: vi.fn(async (_headers: Headers, _rawBody: string) => true) };
  const consumeRate = vi.fn(async (): Promise<number | null> => null);
  const verifyActor = vi.fn(async () => ({ userId: actorId }));
  // Existing database-lane tests inject admission; Round 2 separately exercises the real per-isolate verification bucket.
  const callbackSecret = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
  const webhookUrl = `https://api.example/webhook?callback=${callbackSecret}`;
  const deps = { allowedOrigins: [origin], verifyActor, consumeRate, paypal, store, env: 'sandbox' as const, callbackSecret, consumeVerification: vi.fn((): number | null => null) };
  const checkout = createCheckoutHandler(deps), webhook = createWebhookHandler(deps);
  const secret = crypto.randomUUID() + crypto.randomUUID();
  const reconcile = createReconcileHandler({ ...deps, secret });
  const send = (body: unknown, from = origin) => checkout(new Request('https://api.example/checkout?token=FORGED', {
    method: 'POST', headers: { ...checkoutHeaders, Origin: from }, body: JSON.stringify(body) }));
  const event = (type = 'PAYMENT.CAPTURE.COMPLETED', resource: unknown = { id: 'CAPTURE1' }) => ({ id: 'EVENT1', event_type: type, resource });
  const headers = () => new Headers({ 'Content-Type': 'application/json', 'paypal-transmission-id': crypto.randomUUID(), 'paypal-transmission-time': new Date().toISOString(),
    'paypal-transmission-sig': crypto.randomUUID(), 'paypal-cert-url': 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT1', 'paypal-auth-algo': 'SHA256withRSA' });
  const deliver = (body = event(), extra = headers()) => webhook(new Request(webhookUrl, { method: 'POST', headers: extra, body: JSON.stringify(body) }));
  const recheck = (body: unknown = {}) => reconcile(new Request('https://api.example/reconcile', { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
  return { ...deps, order, capture, reserved, checkout, webhook, webhookUrl, reconcile, secret, send, deliver, event, headers, recheck, captureKey };
}
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const bodyOf = async (response: Response) => ({ status: response.status, body: await response.json() });

describe('Season pass checkout', () => {
  const sku = 'season-pass-winter';

  it('uses the seasonal order snapshot and rejects grant-only SKUs and client prices', async () => {
    const s = setup();
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku, amountMinor: 499 } });
    expect((await s.send({ action: 'create', sku: 'oak-banner' })).status).toBe(400);
    expect((await s.send({ action: 'create', sku, amountMinor: 1 })).status).toBe(400);
    expect((await s.send({ action: 'create', sku: 'season-pass-' })).status).toBe(400);
    expect(s.store.reserve).not.toHaveBeenCalled();
    expect((await s.send({ action: 'create', sku })).status).toBe(200);
    expect(s.store.reserve).toHaveBeenCalledExactlyOnceWith(actorId, sku);
    expect(s.paypal.createOrder).toHaveBeenCalledWith(expect.objectContaining({ sku, amountMinor: 499, currency: 'USD' }));
  });

  it.each(['capturing', 'pending', 'review'] as const)('does not reopen PayPal for a seasonal %s order', async status => {
    const s = setup();
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku, status,
      approvalUrl: s.paypal.config.checkoutOrigin + '/checkoutnow?token=ORDER1' } });
    expect(await bodyOf(await s.send({ action: 'create', sku }))).toEqual({ status: 200, body: { ok: true, orderId, status } });
    expect(s.paypal.createOrder).not.toHaveBeenCalled();
  });

  it('checks a verified seasonal capture while checkout is paused and guards the order owner', async () => {
    const s = setup();
    const order = { ...s.order, sku, amountMinor: 499, status: 'pending', captureId: 'CAPTURE1' } as const;
    s.store.settings.mockResolvedValue({ checkoutEnabled: false, environment: 'sandbox' });
    s.store.facts.mockResolvedValueOnce({ ...order, ownerId: crypto.randomUUID() });
    expect((await s.send({ action: 'check', orderId })).status).toBe(404);
    expect(s.paypal.getCapture).not.toHaveBeenCalled();
    s.store.facts.mockResolvedValue(order);
    s.paypal.getCapture.mockResolvedValue({ ...s.capture, amountMinor: 499 });
    expect(await bodyOf(await s.send({ action: 'check', orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'paid' } });
    expect(s.store.apply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'completed', orderId, amountMinor: 499 }));
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
  });

  it('does not reuse a cached capture key after SQL stops authorizing seasonal capture', async () => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, sku, status: 'capturing' });
    s.store.beginCapture.mockResolvedValue({ status: 'capturing' });
    await s.recheck({ orderId });
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
    s.store.beginCapture.mockResolvedValue({ status: 'capturing', providerOrderId: 'ORDER1', captureKey: s.captureKey });
    await s.recheck({ orderId });
    expect(s.paypal.captureOrder).toHaveBeenCalledWith('ORDER1', s.captureKey, expect.any(AbortSignal));
  });

  it.each(['capture', 'cancel'])('re-reads a reported provider capture before handling the seasonal %s return', async action => {
    const s = setup();
    const capture = { ...s.capture, amountMinor: 499 };
    s.store.facts.mockResolvedValue({ ...s.order, sku, amountMinor: 499 });
    s.paypal.getOrder.mockResolvedValue({ status: 'COMPLETED', captures: [capture] });
    s.paypal.getCapture.mockResolvedValue(capture);
    s.store.apply.mockResolvedValue({ ok: true, orderId, status: 'review' });
    expect(await bodyOf(await s.send({ action, orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'review' } });
    expect(s.paypal.getOrder).toHaveBeenCalledTimes(1);
    expect(s.paypal.getCapture).toHaveBeenCalledWith('CAPTURE1', expect.any(AbortSignal));
    expect(s.store.apply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'completed', orderId, amountMinor: 499 }));
    expect(s.store.beginCapture).not.toHaveBeenCalled();
  });
});

describe('Event skin checkout', () => {
  const sku = 'skin:copper-lantern' as PaymentRecord['sku'];

  it('passes only the event SKU to reservation and uses its frozen price for PayPal', async () => {
    const s = setup();
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku, amountMinor: 299 } });
    expect((await s.send({ action: 'create', sku, amountMinor: 1 })).status).toBe(400);
    expect((await s.send({ action: 'create', sku: 'skin:unknown-event-skin' })).status).toBe(400);
    expect(s.store.reserve).not.toHaveBeenCalled();
    expect((await s.send({ action: 'create', sku })).status).toBe(200);
    expect(s.store.reserve).toHaveBeenCalledExactlyOnceWith(actorId, sku);
    expect(s.paypal.createOrder).toHaveBeenCalledWith(expect.objectContaining({ sku, amountMinor: 299, currency: 'USD' }));
  });

  it('does not expose a provider approval if the event closes while PayPal creates it', async () => {
    const s = setup();
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku } });
    const attach = vi.fn<PaymentStore['attach']>(async () => ({ ok: false, code: 'expired' }));
    const checkout = createCheckoutHandler({ ...s, store: { ...s.store, attach } });
    const response = await checkout(new Request('https://api.example/checkout', {
      method: 'POST', headers: { ...checkoutHeaders, Origin: origin },
      body: JSON.stringify({ action: 'create', sku }),
    }));
    expect(await response.json()).toEqual({ ok: false, code: 'expired' });
    expect(attach).toHaveBeenCalledOnce();
  });

  it.each(['capturing', 'pending', 'review'] as const)('never returns the stale approval URL of a %s event order', async status => {
    const s = setup();
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku, status,
      approvalUrl: s.paypal.config.checkoutOrigin + '/checkoutnow?token=ORDER1' } });
    expect(await bodyOf(await s.send({ action: 'create', sku }))).toEqual({ status: 200, body: { ok: true, orderId, status } });
    expect(s.paypal.createOrder).not.toHaveBeenCalled();
  });

  it('lets only the owner check a pending event capture while checkout is paused', async () => {
    const s = setup();
    const pending = { ...s.order, sku, status: 'pending', captureId: 'CAPTURE1' } as const;
    s.store.settings.mockResolvedValue({ checkoutEnabled: false, environment: 'sandbox' });
    s.store.facts.mockResolvedValueOnce({ ...pending, ownerId: crypto.randomUUID() }).mockResolvedValue(pending);
    expect((await s.send({ action: 'check', orderId })).status).toBe(404);
    expect(s.paypal.getCapture).not.toHaveBeenCalled();
    expect(await bodyOf(await s.send({ action: 'check', orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'paid' } });
    expect(s.store.apply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'completed', orderId }));
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
  });

  it.each(['check', 'capture', 'cancel'])('reconciles a reported event capture before handling an owner %s', async action => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, sku, status: 'cancelled' });
    s.paypal.getOrder.mockResolvedValue({ status: 'COMPLETED', captures: [s.capture] });
    s.store.apply.mockResolvedValue({ ok: true, orderId, status: 'review' });
    expect(await bodyOf(await s.send({ action, orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'review' } });
    expect(s.paypal.getCapture).toHaveBeenCalledWith('CAPTURE1', expect.any(AbortSignal));
    expect(s.store.apply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'completed', orderId }));
    expect(s.store.beginCapture).not.toHaveBeenCalled();
  });

  it('requires a fresh SQL capture authorization for events on reconciliation and verified approval webhooks', async () => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, sku, status: 'capturing' });
    s.store.beginCapture.mockResolvedValue({ status: 'capturing' });
    await s.recheck({ orderId });
    const approval = s.event('CHECKOUT.ORDER.APPROVED', { id: 'ORDER1', purchase_units: [{ custom_id: orderId }] });
    expect((await s.deliver(approval)).status).toBe(503);
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
    s.store.beginCapture.mockResolvedValue({ status: 'capturing', providerOrderId: 'ORDER1', captureKey: s.captureKey });
    await s.recheck({ orderId });
    expect(s.paypal.captureOrder).toHaveBeenCalledExactlyOnceWith('ORDER1', s.captureKey, expect.any(AbortSignal));
  });

  it('finds an already completed event capture on a verified approval webhook retry', async () => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, sku, status: 'capturing' });
    s.store.beginCapture.mockResolvedValue({ status: 'capturing' });
    s.paypal.getOrder.mockResolvedValue({ status: 'COMPLETED', captures: [s.capture] });
    const approval = s.event('CHECKOUT.ORDER.APPROVED', { id: 'ORDER1', purchase_units: [{ custom_id: orderId }] });
    expect((await s.deliver(approval)).status).toBe(200);
    expect(s.paypal.getCapture).toHaveBeenCalledWith('CAPTURE1', expect.any(AbortSignal));
    expect(s.store.apply).toHaveBeenCalledWith(expect.objectContaining({ kind: 'completed', orderId, eventId: 'EVENT1' }));
    expect(s.store.beginCapture).not.toHaveBeenCalled();
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
  });

  it('keeps an authorized event capture pending when a status read still awaits payer action', async () => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, sku, status: 'capturing' });
    s.paypal.getOrder.mockResolvedValue({ status: 'PAYER_ACTION_REQUIRED', captures: [] });
    expect(await bodyOf(await s.send({ action: 'capture', orderId })))
      .toEqual({ status: 200, body: { ok: true, orderId, status: 'capturing' } });
    expect(s.paypal.getOrder).toHaveBeenCalledWith('ORDER1', expect.any(AbortSignal));
    expect(s.store.apply).not.toHaveBeenCalled();
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
  });
});

describe('Pet and coat checkout', () => {
  it.each(['winged-cat', 'tabby-cat', 'owl', 'coat:winged-cat:rose', 'coat:owl:snowy'] as const)('reserves %s by its SKU alone', async sku => {
    const s = setup();
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku, amountMinor: 199 } });
    expect((await s.send({ action: 'create', sku })).status).toBe(200);
    expect(s.store.reserve).toHaveBeenCalledExactlyOnceWith(actorId, sku);
    expect(s.paypal.createOrder).toHaveBeenCalledWith(expect.objectContaining({ sku, amountMinor: 199, currency: 'USD' }));
  });

  it('refuses a coat of another pet, and a season pet, before reserving', async () => {
    const s = setup();
    for (const sku of ['coat:camp-dog:rose', 'coat:owl:ink', 'ember-hound']) expect((await s.send({ action: 'create', sku })).status, sku).toBe(400);
    expect(s.store.reserve).not.toHaveBeenCalled();
  });
});

describe('hosted PayPal webhook admission', () => {
  it('keeps verification capacity for valid completions and reversals during rejected traffic', async () => {
    const s = setup();
    const handler = createWebhookHandler({ ...s, consumeVerification: createVerificationBudget(() => 0) });
    const send = (url: string, event = s.event(), signed = true) => {
      const headers = s.headers();
      headers.set('paypal-transmission-sig', signed ? 'valid-signature' : 'invalid-signature');
      return handler(new Request(url, { method: 'POST', headers, body: JSON.stringify(event) }));
    };
    s.paypal.verifyWebhook.mockImplementation(async headers => headers.get('paypal-transmission-sig') === 'valid-signature');
    const unauthenticated = await Promise.all(Array.from({ length: 32 }, () => send('https://api.example/webhook', s.event(), false)));
    const completion = await send(s.webhookUrl);
    const reversal = await send(s.webhookUrl, s.event('PAYMENT.CAPTURE.REVERSED', {
      links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE1' }],
    }));
    expect([completion.status, reversal.status]).toEqual([200, 200]);
    expect(unauthenticated.every(response => response.status === 401)).toBe(true);
    expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(2);
    expect(s.store.consumeWebhookRate).toHaveBeenCalledTimes(2);
    expect(s.store.apply.mock.calls.map(([outcome]) => outcome.kind)).toEqual(['completed', 'reversal']);
  });

  it('refuses a missing, wrong, duplicate or extra callback parameter before reading the body', async () => {
    const s = setup();
    for (const url of ['https://api.example/webhook', `https://api.example/webhook?callback=${'a'.repeat(64)}`,
      `${s.webhookUrl}&callback=${s.callbackSecret}`, `${s.webhookUrl}&extra=1`]) {
      const request = new Request(url, { method: 'POST', headers: s.headers(), body: '{' });
      expect(await bodyOf(await s.webhook(request))).toEqual({ status: 401, body: { ok: false, code: 'unauthenticated' } });
      expect(request.bodyUsed).toBe(false);
    }
    expect(s.consumeVerification).not.toHaveBeenCalled();
    expect(s.paypal.verifyWebhook).not.toHaveBeenCalled();
    expect(s.store.consumeWebhookRate).not.toHaveBeenCalled();
  });

  it.each(['sandbox', 'live'] as const)('requires callback configuration to start in %s', env => {
    const s = setup();
    expect(() => createWebhookHandler({ ...s, env, callbackSecret: undefined })).toThrow('payment-webhook-configuration');
    expect(() => createWebhookHandler({ ...s, env, callbackSecret: 'short' })).toThrow('payment-webhook-configuration');
    expect(() => createWebhookHandler({ ...s, env, nextCallbackSecret: 'short' })).toThrow('payment-webhook-configuration');
  });

  it('accepts staged rotation credentials and still requires the PayPal signature', async () => {
    const s = setup(), nextCallbackSecret = (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
    const rotating = createWebhookHandler({ ...s, nextCallbackSecret });
    const rotated = createWebhookHandler({ ...s, callbackSecret: nextCallbackSecret });
    const nextUrl = `https://api.example/webhook?callback=${nextCallbackSecret}`;
    const send = (handler: typeof rotating, url: string) => handler(new Request(url, { method: 'POST', headers: s.headers(), body: JSON.stringify(s.event()) }));
    expect((await send(rotating, s.webhookUrl)).status).toBe(200);
    expect((await send(rotating, nextUrl)).status).toBe(200);
    expect((await send(rotated, s.webhookUrl)).status).toBe(401);
    s.paypal.verifyWebhook.mockResolvedValueOnce(false);
    expect((await send(rotated, nextUrl)).status).toBe(401);
    expect(s.store.apply).toHaveBeenCalledTimes(2);
  });

  it('keeps the private callback out of replies and application logs', async () => {
    const s = setup();
    const loggers = (['debug', 'info', 'log', 'warn', 'error'] as const).map(method => vi.spyOn(console, method).mockImplementation(() => {}));
    const accepted = await s.deliver();
    s.paypal.verifyWebhook.mockRejectedValueOnce(new Error('provider unavailable'));
    const failed = await s.deliver();
    expect([accepted.headers.get('Location'), failed.headers.get('Location')]).toEqual([null, null]);
    expect(await bodyOf(accepted)).toEqual({ status: 200, body: { ok: true } });
    expect(await bodyOf(failed)).toEqual({ status: 503, body: { ok: false, code: 'unavailable' } });
    expect(loggers.every(logger => logger.mock.calls.length === 0)).toBe(true);
  });
});

describe('payments security Round 2', () => {
  it.each(['json', 'headers', 'shape', 'unknown-without-headers', 'oversize'])('rejects structural %s with 400 invalid and zero database-client calls (M1)', async kind => {
    const s = setup(), databaseFetch = vi.fn(async () => new Response('null', { headers: { 'Content-Type': 'application/json' } }));
    const client = createClient('http://127.0.0.1:54321', crypto.randomUUID(), { auth: { persistSession: false }, global: { fetch: databaseFetch } });
    const handler = createWebhookHandler({ ...s, store: createPaymentStore(client) }), headers = s.headers();
    if (kind === 'headers' || kind === 'unknown-without-headers') headers.delete('paypal-transmission-id');
    const body = kind === 'json' ? '{' : kind === 'shape' ? JSON.stringify({ ...s.event(), resource: [] })
      : kind === 'unknown-without-headers' ? JSON.stringify(s.event('UNKNOWN')) : kind === 'oversize' ? 'x'.repeat(65_537) : JSON.stringify(s.event());
    expect(await bodyOf(await handler(new Request(s.webhookUrl, { method: 'POST', headers, body })))).toEqual({ status: 400, body: { ok: false, code: 'invalid' } });
    expect(databaseFetch).not.toHaveBeenCalled(); expect(s.paypal.verifyWebhook).not.toHaveBeenCalled(); expect(s.consumeVerification).not.toHaveBeenCalled();
  });

  it('admits 30 verifications, refuses the next before any database call, and continuously refills with the injected clock (M2)', async () => {
    const s = setup(); let now = 0; const consumeVerification = createVerificationBudget(() => now);
    const handler = createWebhookHandler({ ...s, consumeVerification }); s.paypal.verifyWebhook.mockResolvedValue(false);
    const send = () => handler(new Request(s.webhookUrl, { method: 'POST', headers: s.headers(), body: JSON.stringify(s.event()) }));
    for (let n = 0; n < 30; n++) expect((await send()).status).toBe(401);
    expect(await bodyOf(await send())).toEqual({ status: 503, body: { ok: false, code: 'unavailable', retryAfterMs: 2000 } });
    now = 1999; expect((await send()).status).toBe(503); expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(30);
    now = 2000; expect((await send()).status).toBe(401); expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(31);
    now = 62_000;
    const responses = await Promise.all(Array.from({ length: 31 }, send));
    expect(responses.filter(response => response.status === 401)).toHaveLength(30); expect(responses.filter(response => response.status === 503)).toHaveLength(1);
    expect(s.store.consumeWebhookRate).not.toHaveBeenCalled(); expect(s.store.settings).not.toHaveBeenCalled(); expect(s.store.apply).not.toHaveBeenCalled();
  });
  it('shares the default verification budget across handler instances in the isolate (M2)', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const s = setup(); s.paypal.verifyWebhook.mockResolvedValue(false);
    const handlers = [createWebhookHandler({ ...s, consumeVerification: undefined }), createWebhookHandler({ ...s, consumeVerification: undefined })];
    const statuses: number[] = [];
    for (let n = 0; n < 31; n++) statuses.push((await handlers[n % 2](new Request(s.webhookUrl, { method: 'POST', headers: s.headers(), body: JSON.stringify(s.event()) }))).status);
    expect(statuses.slice(0, 30)).toEqual(Array(30).fill(401)); expect(statuses[30]).toBe(503); expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(30);
  });

  it.each(['paid', 'review'] as const)('logs a %s capture mismatch as conflict and keeps its granted state (L1)', async status => {
    const s = setup(); let heldStatus = status;
    s.store.facts.mockResolvedValue({ ...s.order, status, captureId: 'CAPTURE1' });
    s.paypal.getCapture.mockResolvedValue({ ...s.capture, amountMinor: 1 });
    s.store.apply.mockImplementation(async outcome => {
      if (outcome.kind === 'conflict') return { ok: false, code: 'conflict' };
      heldStatus = 'review'; return { ok: true, orderId, status: heldStatus };
    });
    expect((await s.deliver()).status).toBe(503);
    expect(heldStatus).toBe(status); expect(s.store.apply.mock.lastCall?.[0]).toMatchObject({ kind: 'conflict', eventId: 'EVENT1', orderId, captureId: 'CAPTURE1' });
    s.store.due.mockResolvedValueOnce([{ ...s.order, status, captureId: 'CAPTURE1' }]);
    expect(await (await s.recheck()).json()).toMatchObject({ checked: 1, changed: 0, failed: 1 }); expect(heldStatus).toBe(status);
    expect(s.store.apply.mock.calls.every(([outcome]) => outcome.kind === 'conflict')).toBe(true);
  });
  it('keeps a granted mismatch a conflict even when its audit acknowledgement returns the paid state (L1)', async () => {
    const s = setup(); s.store.facts.mockResolvedValue({ ...s.order, status: 'paid', captureId: 'CAPTURE1' });
    s.paypal.getCapture.mockResolvedValue({ ...s.capture, currency: 'EUR' });
    s.store.apply.mockResolvedValue({ ok: true, orderId, status: 'paid' });
    expect((await s.deliver()).status).toBe(503);
    s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'paid', captureId: 'CAPTURE1' }]);
    expect(await (await s.recheck()).json()).toMatchObject({ checked: 1, changed: 0, failed: 1 });
    expect(s.store.apply.mock.calls.every(([outcome]) => outcome.kind === 'conflict')).toBe(true);
  });
  it('acknowledges an unchanged COMPLETED paid capture without applying an outcome (L2)', async () => {
    const s = setup(); s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'paid', captureId: 'CAPTURE1' }]);
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 0, failed: 0, cleanupOk: true });
    expect(s.store.apply).not.toHaveBeenCalled(); expect(s.store.checked).toHaveBeenCalledExactlyOnceWith(orderId);
  });

  it.each(['oauth', 'capture', 'enrichment', 'capture-write', 'reauthorization'] as const)('aborts an in-flight %s request at the overall deadline and still cleans up (L3)', async stage => {
    vi.useFakeTimers(); const s = setup();
    s.store.due.mockImplementationOnce(async () => { vi.advanceTimersByTime(55_000); return [
      { ...s.order, status: stage === 'capture-write' ? 'open' : 'pending', captureId: stage === 'capture-write' ? null : 'CAPTURE1' }, { ...s.order, orderId: crypto.randomUUID() },
    ]; });
    let resolveStarted!: () => void, release!: () => void; const started = new Promise<void>(resolve => { resolveStarted = resolve; });
    let activeSignal: AbortSignal | null | undefined;
    const capture = { id: 'CAPTURE1', status: 'COMPLETED', amount: { value: '2.99', currency_code: 'USD' }, supplementary_data: { related_ids: { order_id: 'ORDER1' } } };
    const responseFor = (url: string) => new Response(JSON.stringify(url.endsWith('/token') ? { access_token: crypto.randomUUID(), expires_in: 3600 }
      : url.includes('/captures/') ? { ...capture, custom_id: orderId, invoice_id: orderId, payee: { merchant_id: s.paypal.config.merchantId } }
        : { id: 'ORDER1', status: 'COMPLETED', purchase_units: [{ custom_id: orderId, invoice_id: orderId, payee: { merchant_id: s.paypal.config.merchantId }, payments: { captures: [capture] } }] }));
    let exchanges = 0;
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input); if (url.endsWith('/token')) exchanges++;
      const pause = stage === 'oauth' ? url.endsWith('/token') : stage === 'capture' ? url.includes('/captures/')
        : stage === 'capture-write' ? url.endsWith('/capture') : stage === 'reauthorization' ? exchanges === 2 && url.endsWith('/token') : url.includes('/checkout/orders/');
      if (pause) return new Promise((resolve, reject) => {
        activeSignal = init?.signal; release = () => resolve(responseFor(url));
        activeSignal?.addEventListener('abort', () => reject(Error('aborted')), { once: true }); resolveStarted();
      });
      if (stage === 'enrichment' && url.includes('/captures/')) return new Response(JSON.stringify(capture));
      if (stage === 'capture-write' && url.includes('/checkout/orders/')) return new Response(JSON.stringify({ id: 'ORDER1', status: 'APPROVED', purchase_units: [] }));
      if (stage === 'reauthorization' && url.includes('/captures/')) return new Response(null, { status: 401 });
      return responseFor(url);
    });
    const handler = createReconcileHandler({ ...s, paypal: makePayPalClient(s.paypal.config, fetchFn) });
    const running = handler(new Request('https://api.example', { method: 'POST', headers: { Authorization: `Bearer ${s.secret}` }, body: '{}' }));
    await started; await vi.advanceTimersByTimeAsync(5000);
    const aborted = (activeSignal as AbortSignal | null | undefined)?.aborted; release();
    const response = await running;
    expect(aborted).toBe(true); expect(await response.json()).toEqual({ checked: 1, changed: 0, failed: 1, cleanupOk: true });
    expect(s.store.apply).not.toHaveBeenCalled(); expect(s.store.checked).not.toHaveBeenCalled(); expect(s.store.cleanup).toHaveBeenCalledTimes(1);
  });
  it('clears the run timer and preserves a completed transition when its check acknowledgement fails (L4)', async () => {
    vi.useFakeTimers(); const s = setup();
    s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'pending', captureId: 'CAPTURE1' }]);
    s.store.checked.mockRejectedValueOnce(Error('unavailable'));
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 1, failed: 1, cleanupOk: true });
    expect(s.store.cleanup).toHaveBeenCalledTimes(1); expect(vi.getTimerCount()).toBe(0);
  });

  it('handles unfinished orders first and caps paid sweep rows at ten without acknowledging the rest (L4)', async () => {
    const s = setup(), calls: string[] = [];
    const paid = Array.from({ length: 12 }, (_, i): PaymentRecord => ({ ...s.order, orderId: crypto.randomUUID(), status: 'paid', providerOrderId: `PAID${i}`, captureId: `CAPTURE${i}` }));
    const unfinished = Array.from({ length: 3 }, (_, i): PaymentRecord => ({ ...s.order, orderId: crypto.randomUUID(), providerOrderId: `UNFINISHED${i}` }));
    s.store.due.mockResolvedValueOnce([...paid, ...unfinished]);
    s.paypal.getOrder.mockImplementation(async id => { calls.push(id); return { status: 'CREATED', captures: [] }; });
    s.paypal.getCapture.mockImplementation(async id => { calls.push(id); const order = paid.find(order => order.captureId === id)!;
      return { ...s.capture, captureId: id, providerOrderId: order.providerOrderId!, customId: order.orderId, invoiceId: order.orderId }; });
    expect(await (await s.recheck()).json()).toEqual({ checked: 13, changed: 0, failed: 0, cleanupOk: true });
    expect(calls.slice(0, 3)).toEqual(unfinished.map(order => order.providerOrderId));
    expect(s.store.checked.mock.calls.map(([id]) => id)).toEqual([...unfinished, ...paid.slice(0, 10)].map(order => order.orderId));
    s.store.due.mockResolvedValueOnce(paid.slice(10)); expect(await (await s.recheck()).json()).toMatchObject({ checked: 2, failed: 0 });
    expect(s.store.checked.mock.calls.slice(-2).map(([id]) => id)).toEqual(paid.slice(10).map(order => order.orderId));
  });
  it('does not acknowledge rows interrupted or skipped by the deadline, and leaves their later turn to due (L4)', async () => {
    vi.useFakeTimers(); const s = setup();
    const paid: PaymentRecord = { ...s.order, status: 'paid', captureId: 'PAID' };
    const unfinished = Array.from({ length: 3 }, (_, i): PaymentRecord => ({ ...s.order, orderId: crypto.randomUUID(), status: 'pending', providerOrderId: `ORDER${i}`, captureId: `PENDING${i}` }));
    s.store.due.mockResolvedValueOnce([paid, ...unfinished]);
    s.paypal.getCapture.mockImplementation(async id => { const order = [paid, ...unfinished].find(order => order.captureId === id)!;
      vi.advanceTimersByTime(31_000); return { ...s.capture, captureId: id, providerOrderId: order.providerOrderId!, customId: order.orderId, invoiceId: order.orderId }; });
    expect(await (await s.recheck()).json()).toEqual({ checked: 2, changed: 1, failed: 1, cleanupOk: true });
    expect(s.store.checked.mock.calls.map(([id]) => id)).toEqual([unfinished[0].orderId]);
    expect(s.paypal.getCapture.mock.calls.map(([id]) => id)).toEqual(unfinished.slice(0, 2).map(order => order.captureId));
  });
  it('keeps BOM preservation opt-in for the raw webhook reader while ordinary JSON keeps its previous behavior (Info)', async () => {
    const body = '{"ok":true}', request = () => new Request('https://api.example', { method: 'POST', body: '\uFEFF' + body });
    expect(await readTextBody(request(), 100)).toBe(body);
    expect(await readTextBody(request(), 100, { preserveBOM: true })).toBe('\uFEFF' + body);
    expect(await readCommandBody(request())).toEqual({ ok: true });
  });
});

describe('checkout boundary', () => {
  it('accepts all three configured skin SKUs and stops an owned refusal before creating a provider order', async () => {
    for (const sku of ['skin:ashroad-ronin', 'skin:threadstep-ninja', 'skin:bellgrove-guardian']) {
      const fixture = setup();
      fixture.store.reserve.mockResolvedValueOnce({ ok: false, code: 'owned' });
      expect(await bodyOf(await fixture.send({ action: 'create', sku }))).toEqual({ status: 409, body: { ok: false, code: 'owned' } });
      expect(fixture.paypal.createOrder).not.toHaveBeenCalled();
      expect(fixture.store.reserve).toHaveBeenCalledWith(actorId, sku);
    }
  });

  it('rejects an unknown skin SKU or a browser-supplied price before reserving', async () => {
    const fixture = setup();
    for (const body of [{ action: 'create', sku: 'skin:unreleased' }, { action: 'create', sku: 'skin:ashroad-ronin', amountMinor: 1 }]) {
      expect(await bodyOf(await fixture.send(body))).toEqual({ status: 400, body: { ok: false, code: 'invalid' } });
    }
    expect(fixture.store.reserve).not.toHaveBeenCalled();
  });
  it('rejects foreign origins, absent identity and rate limits before store or provider access', async () => {
    const s = setup();
    expect((await s.send({ action: 'create', sku: 'camp-dog' }, 'https://foreign.example')).status).toBe(403);
    expect(s.verifyActor).not.toHaveBeenCalled();
    s.verifyActor.mockRejectedValueOnce(Error('unauthenticated'));
    expect((await s.send({ action: 'create', sku: 'camp-dog' })).status).toBe(401);
    s.consumeRate.mockResolvedValueOnce(1234);
    expect(await bodyOf(await s.send({ action: 'create', sku: 'camp-dog' }))).toEqual({ status: 429, body: { ok: false, code: 'rate-limited', retryAfterMs: 1234 } });
    expect(s.store.settings).not.toHaveBeenCalled(); expect(s.paypal.createOrder).not.toHaveBeenCalled();
  });
  it('preserves exact-origin preflights and rejects non-POST methods', async () => {
    const s = setup(); const response = await s.checkout(new Request('https://api.example', { method: 'OPTIONS', headers: { Origin: origin } }));
    expect(response.status).toBe(204); expect(response.headers.get('Access-Control-Allow-Origin')).toBe(origin); expect(response.headers.get('Access-Control-Max-Age')).toBe('7200');
    expect((await s.checkout(new Request('https://api.example'))).status).toBe(405); expect(s.verifyActor).not.toHaveBeenCalled();
  });
  it('limits checkout admission before verifying additional rejected credentials', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(0);
    const s = setup();
    s.verifyActor.mockRejectedValue(Error('unauthenticated'));
    const statuses: number[] = [];
    for (let i = 0; i < 121; i++) {
      const response = await s.checkout(new Request('https://api.example/checkout', {
        method: 'POST',
        headers: { Authorization: `Bearer fixture-${i}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', sku: 'camp-dog' }),
      }));
      statuses.push(response.status);
    }
    expect(statuses[0]).toBe(401);
    expect(statuses.at(-1)).toBe(429);
    expect(s.verifyActor.mock.calls.length).toBeLessThan(121);
    expect(s.consumeRate).not.toHaveBeenCalled();
  });
  it.each(['price', 'amountMinor', 'currency', 'ownerId', 'providerOrderId', 'token'])('rejects extra %s authority before store or PayPal access', async key => {
    const s = setup(); expect((await s.send({ action: 'create', sku: 'camp-dog', [key]: 'forged' })).status).toBe(400);
    expect(s.store.settings).not.toHaveBeenCalled(); expect(s.paypal.createOrder).not.toHaveBeenCalled();
  });
  it('bounds streamed bytes and refuses malformed JSON, invalid UUIDs and unknown actions', async () => {
    const s = setup();
    for (const value of [{ action: 'create', sku: 'unknown' }, { action: 'capture', orderId: 'unknown' }, { action: 'approve', orderId }, [], null]) expect((await s.send(value)).status).toBe(400);
    expect((await s.send({ action: 'create', sku: 'camp-dog', extra: 'x'.repeat(2048) })).status).toBe(413);
    expect((await s.checkout(new Request('https://api.example', { method: 'POST', headers: checkoutHeaders, body: '{' }))).status).toBe(400);
    expect(s.store.settings).not.toHaveBeenCalled();
  });
  it('reuses the stored approval URL and the same create key after an uncertain provider response', async () => {
    const s = setup(); s.paypal.createOrder.mockRejectedValueOnce(Error('provider failure'));
    expect((await s.send({ action: 'create', sku: 'supporter-banner' })).status).toBe(503);
    expect(s.store.attach).not.toHaveBeenCalled();
    expect((await s.send({ action: 'create', sku: 'supporter-banner' })).status).toBe(200);
    expect(s.paypal.createOrder.mock.calls.map(call => (call as unknown as [{ createKey: string }])[0].createKey)).toEqual([s.reserved.createKey, s.reserved.createKey]);
    s.store.reserve.mockResolvedValueOnce({ ok: true, order: { ...s.reserved, status: 'open' as 'created', providerOrderId: 'ORDER1', approvalUrl: s.paypal.config.checkoutOrigin + '/checkoutnow?token=ORDER1' } });
    expect((await s.send({ action: 'create', sku: 'supporter-banner' })).status).toBe(200); expect(s.paypal.createOrder).toHaveBeenCalledTimes(2);
  });
  it('pauses only creation and refuses every handler when runtime and database environments differ', async () => {
    const s = setup(); s.store.settings.mockResolvedValue({ checkoutEnabled: false, environment: 'sandbox' });
    expect(await bodyOf(await s.send({ action: 'create', sku: 'camp-dog' }))).toEqual({ status: 409, body: { ok: false, code: 'paused' } });
    expect(s.store.reserve).not.toHaveBeenCalled();
    expect((await s.send({ action: 'capture', orderId })).status).toBe(200);
    expect((await s.send({ action: 'cancel', orderId })).status).toBe(200);
    expect((await s.deliver()).status).toBe(200); expect((await s.recheck()).status).toBe(200);
    s.store.settings.mockResolvedValue({ checkoutEnabled: true, environment: 'live' as 'sandbox' });
    s.paypal.captureOrder.mockClear(); s.paypal.verifyWebhook.mockClear(); s.store.due.mockClear();
    expect((await s.send({ action: 'capture', orderId })).status).toBe(503); expect((await s.deliver()).status).toBe(503); expect((await s.recheck()).status).toBe(503);
    expect(s.paypal.captureOrder).not.toHaveBeenCalled(); expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(1); expect(s.store.due).not.toHaveBeenCalled();
  });
  it('returns its own public order fields when attach answers only ok, as the SQL contract permits', async () => {
    const s = setup(); s.store.attach.mockResolvedValueOnce({ ok: true } as Awaited<ReturnType<typeof s.store.attach>>);
    expect(await bodyOf(await s.send({ action: 'create', sku: 'supporter-banner' }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'open',
      approvalUrl: s.paypal.config.checkoutOrigin + '/checkoutnow?token=ORDER1' } });
  });
  it('uses the stored provider order and actor, returns terminal state on replay, and keeps an uncertain capture recoverable', async () => {
    const s = setup(); expect((await s.send({ action: 'capture', orderId })).status).toBe(200);
    expect(s.store.beginCapture).toHaveBeenCalledWith(orderId, actorId);
    expect(s.paypal.captureOrder).toHaveBeenCalledWith('ORDER1', s.captureKey);
    expect(s.store.apply.mock.calls[0][0]).toMatchObject({ orderId, providerOrderId: 'ORDER1', captureId: 'CAPTURE1', kind: 'completed' });
    s.store.beginCapture.mockResolvedValueOnce({ status: 'paid' as 'capturing' } as Awaited<ReturnType<typeof s.store.beginCapture>>);
    expect((await s.send({ action: 'capture', orderId })).status).toBe(200); expect(s.paypal.captureOrder).toHaveBeenCalledTimes(1);
    s.paypal.captureOrder.mockRejectedValueOnce(Error('timeout'));
    expect(await bodyOf(await s.send({ action: 'capture', orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'capturing' } });
  });
  it('maps not-approved and declined through the single transition', async () => {
    const s = setup();
    for (const kind of ['not-approved', 'declined'] as const) {
      s.paypal.captureOrder.mockResolvedValueOnce(kind); await s.send({ action: 'capture', orderId }); expect(s.store.apply.mock.lastCall?.[0].kind).toBe(kind);
    }
  });
  it('does not turn a store failure after capture into a successful response', async () => {
    const s = setup(); s.store.apply.mockRejectedValueOnce(Error('store failure'));
    expect((await s.send({ action: 'capture', orderId })).status).toBe(503);
  });
  it('hides another owner on capture and cancel before any provider call', async () => {
    const s = setup(); s.store.facts.mockResolvedValue({ ...s.order, ownerId: crypto.randomUUID() });
    for (const action of ['capture', 'cancel']) expect(await bodyOf(await s.send({ action, orderId }))).toEqual({ status: 404, body: { ok: false, code: 'not-found' } });
    expect(s.paypal.getOrder).not.toHaveBeenCalled(); expect(s.paypal.captureOrder).not.toHaveBeenCalled(); expect(s.store.apply).not.toHaveBeenCalled();
  });
  it.each([{ amountMinor: 1 }, { currency: 'EUR' }, { payeeMerchantId: 'foreign' }, { customId: 'foreign' }, { invoiceId: 'foreign' }, { providerOrderId: 'OTHER' }])('reviews captured mismatching facts without a grant %j', async mismatch => {
    const s = setup(); s.paypal.captureOrder.mockResolvedValueOnce({ ...s.capture, ...mismatch });
    expect(await (await s.send({ action: 'capture', orderId })).json()).toEqual({ ok: true, orderId, status: 'review' });
    expect(s.store.apply.mock.lastCall?.[0].kind).toBe('mismatch');
    expect(s.store.apply.mock.lastCall?.[0].captureId).toBe(mismatch.providerOrderId ? null : 'CAPTURE1');
  });
  it('checks approval before cancellation and never cancels an approved payment', async () => {
    const s = setup(); await s.send({ action: 'cancel', orderId }); expect(s.paypal.captureOrder).toHaveBeenCalledTimes(1);
    s.paypal.getOrder.mockResolvedValueOnce({ status: 'CREATED', captures: [] });
    await s.send({ action: 'cancel', orderId }); expect(s.store.apply.mock.lastCall?.[0].kind).toBe('cancelled');
  });
});

describe('payment security review regressions', () => {
  it('answers 200 capturing for a browser return that races a status-only capture lease, without another provider call (1)', async () => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, status: 'capturing', captureKey: undefined });
    s.store.beginCapture.mockResolvedValue({ status: 'capturing' });
    expect(await bodyOf(await s.send({ action: 'capture', orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'capturing' } });
    expect(s.paypal.captureOrder).not.toHaveBeenCalled(); expect(s.store.apply).not.toHaveBeenCalled();
    expect((await s.deliver(s.event('CHECKOUT.ORDER.APPROVED', { id: 'ORDER1', purchase_units: [{ custom_id: orderId }] }))).status).toBe(503);
    s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'capturing' }]);
    expect((await s.recheck()).status).toBe(200); expect(s.paypal.captureOrder).toHaveBeenCalledWith('ORDER1', s.captureKey, expect.any(AbortSignal));
  });

  it('stops starting orders at 60 seconds and still cleans up the run (2)', async () => {
    vi.useFakeTimers();
    const s = setup();
    const orders = Array.from({ length: 20 }, (_, index) => ({ ...s.order, orderId: crypto.randomUUID(), status: 'pending' as const,
      providerOrderId: `ORDER${index}`, captureId: `CAPTURE${index}` }));
    s.store.due.mockResolvedValueOnce(orders);
    s.paypal.getCapture.mockImplementation(async id => {
      const order = orders.find(order => order.captureId === id)!;
      vi.advanceTimersByTime(20_000);
      return { ...s.capture, captureId: id, providerOrderId: order.providerOrderId, customId: order.orderId, invoiceId: order.orderId };
    });
    const response = await s.recheck();
    expect(await response.json()).toMatchObject({ checked: 3, changed: 2, failed: 1, cleanupOk: true });
    expect(s.paypal.getCapture).toHaveBeenCalledTimes(3); expect(s.store.cleanup).toHaveBeenCalledTimes(1);
  });
  it('preserves reconcile counts when cleanup fails and exposes only a cleanup flag (2)', async () => {
    const s = setup(); s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'pending', captureId: 'CAPTURE1' }]);
    s.store.cleanup.mockRejectedValueOnce(Error('private database exception'));
    expect(await bodyOf(await s.recheck())).toEqual({ status: 200, body: { checked: 1, changed: 1, failed: 0, cleanupOk: false } });
  });
  it('includes settings and due-source time in the run deadline and does not start a late order (2)', async () => {
    vi.useFakeTimers(); const s = setup();
    s.store.settings.mockImplementation(async () => { vi.advanceTimersByTime(30_000); return { checkoutEnabled: true, environment: 'sandbox' }; });
    s.store.due.mockImplementationOnce(async () => { vi.advanceTimersByTime(30_000); return [{ ...s.order, status: 'pending', captureId: 'CAPTURE1' }]; });
    expect(await (await s.recheck()).json()).toEqual({ checked: 0, changed: 0, failed: 0, cleanupOk: true });
    expect(s.paypal.getCapture).not.toHaveBeenCalled(); expect(s.store.cleanup).toHaveBeenCalledTimes(1);
  });
  it('attempts cleanup when the due source fails after environment validation (2)', async () => {
    const s = setup(); s.store.due.mockRejectedValueOnce(Error('source unavailable'));
    expect((await s.recheck()).status).toBe(503); expect(s.store.cleanup).toHaveBeenCalledTimes(1);
  });

  it('keeps junk and failed signatures outside the verified-delivery database budget (3)', async () => {
    const s = setup(); let invalid = 0, verified = 0;
    s.store.consumeWebhookRate.mockImplementation(async lane => lane === 'verified' ? (++verified > 120 ? 60_000 : null) : (++invalid > 120 ? 60_000 : null));
    const badHeaders = s.headers(); badHeaders.delete('paypal-transmission-id');
    for (let index = 0; index < 125; index++) await s.deliver(s.event(), badHeaders);
    s.paypal.verifyWebhook.mockResolvedValue(false);
    for (let index = 0; index < 125; index++) expect((await s.deliver()).status).toBe(401);
    s.paypal.verifyWebhook.mockResolvedValue(true);
    s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, status: 'REFUNDED' });
    for (const type of ['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED']) {
      const response = await s.deliver(s.event(type, { links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE1' }] }));
      expect(response.status).toBe(200);
    }
    expect(invalid).toBe(0); expect(verified).toBe(2); expect(s.store.apply.mock.calls.map(call => call[0].kind)).toEqual(['full-refund', 'reversal']);
  });
  it('sweeps paid orders supplied by due independently of webhook delivery (3)', async () => {
    const s = setup(); const secondId = crypto.randomUUID();
    s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'paid', captureId: 'CAPTURE1' },
      { ...s.order, orderId: secondId, status: 'paid', providerOrderId: 'ORDER2', captureId: 'CAPTURE2' }]);
    s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, status: 'REFUNDED' })
      .mockResolvedValueOnce({ ...s.capture, status: 'REVERSED', captureId: 'CAPTURE2', providerOrderId: 'ORDER2', customId: secondId, invoiceId: secondId });
    expect(await (await s.recheck()).json()).toMatchObject({ checked: 2, changed: 2, failed: 0, cleanupOk: true });
    expect(s.paypal.verifyWebhook).not.toHaveBeenCalled();
    expect(s.store.apply.mock.calls.map(call => call[0].kind)).toEqual(['full-refund', 'reversal']);
  });

  it.each([{ payeeMerchantId: 'OTHER' }, { amountMinor: 1 }, { currency: 'EUR' }])('puts a captured mismatch into review with no completion outcome %j (4)', async mismatch => {
    const s = setup(); s.paypal.captureOrder.mockResolvedValueOnce({ ...s.capture, ...mismatch });
    expect(await bodyOf(await s.send({ action: 'capture', orderId }))).toEqual({ status: 200, body: { ok: true, orderId, status: 'review' } });
    expect(s.store.apply.mock.lastCall?.[0]).toMatchObject({ kind: 'mismatch', orderId, providerOrderId: 'ORDER1', captureId: 'CAPTURE1' });
    expect(s.store.apply.mock.calls.some(call => call[0].kind === 'completed')).toBe(false);
  });
  it('checks a completed capture mismatch in the independent sweep without granting it (4)', async () => {
    const s = setup(); s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'pending', captureId: 'CAPTURE1' }]);
    s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, amountMinor: 1 });
    await s.recheck(); expect(s.store.apply.mock.lastCall?.[0].kind).toBe('mismatch');
  });

  it('passes the exact raw event text to verification, retaining whitespace, escapes and numeric spelling (L1)', async () => {
    const s = setup();
    const raw = ' { "id": "EVENT1", "event_type": "PAYMENT.CAPTURE.COMPLETED", "resource": { "id": "CAPTURE1", "note": "caf\\u00e9 \\/ ok", "value": 1.10 } }\n';
    expect((await s.webhook(new Request(s.webhookUrl, { method: 'POST', headers: s.headers(), body: raw }))).status).toBe(200);
    expect(s.paypal.verifyWebhook.mock.lastCall?.[1] === raw).toBe(true);
  });
  it('charges the verified budget before ready and does no settings read when that lane is exhausted (L2)', async () => {
    const s = setup(); const calls: string[] = [];
    s.paypal.verifyWebhook.mockImplementation(async () => { calls.push('verify'); return true; });
    s.store.consumeWebhookRate.mockImplementation(async lane => { calls.push(String(lane)); return 1000; });
    s.store.settings.mockImplementation(async () => { calls.push('ready'); return { checkoutEnabled: true, environment: 'sandbox' }; });
    expect((await s.deliver()).status).toBe(429);
    expect(calls).toEqual(['verify', 'verified']); expect(s.store.settings).not.toHaveBeenCalled();
  });
  it.each(['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'])('returns retryable 503 when a verified %s has no usable capture link (L6)', async type => {
    const s = setup();
    for (const resource of [{ id: 'REFUND1' }, { links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/invalid' }] }]) {
      expect(await bodyOf(await s.deliver(s.event(type, resource)))).toEqual({ status: 503, body: { ok: false, code: 'unavailable' } });
    }
    expect(s.paypal.getCapture).not.toHaveBeenCalled(); expect(s.store.apply).not.toHaveBeenCalled();
  });

  it('answers 413 for both declared and streamed oversize checkout JSON (6)', async () => {
    const s = setup(), body = JSON.stringify({ action: 'create', sku: 'camp-dog', padding: 'x'.repeat(2048) });
    for (const declared of [false, true]) {
      const response = await s.checkout(new Request('https://api.example', { method: 'POST', headers: { ...checkoutHeaders,
        ...(declared ? { 'Content-Length': String(body.length) } : {}) }, body }));
      expect(response.status).toBe(413);
    }
    expect(s.store.settings).not.toHaveBeenCalled();
  });
  it('accepts current and next reconcile credentials during rotation and rejects the retired one afterward (6)', async () => {
    const s = setup(), nextSecret = crypto.randomUUID() + crypto.randomUUID();
    const reconcile = createReconcileHandler({ ...s, nextSecret });
    const send = (handler: typeof reconcile, secret: string) => handler(new Request('https://api.example', { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: '{}' }));
    expect((await send(reconcile, s.secret)).status).toBe(200); expect((await send(reconcile, nextSecret)).status).toBe(200);
    expect((await send(reconcile, crypto.randomUUID())).status).toBe(401);
    expect((await send(createReconcileHandler({ ...s, secret: nextSecret }), s.secret)).status).toBe(401);
  });
});

describe('signature-verified webhook', () => {
  it.each([['supporter-banner', 299], ['season-pass-winter', 499]] as const)(
    'runs %s checkout, approval, capture, verified refund and tamper refusal through the real REST client and in-process fake', async (sku, amountMinor) => {
    const s = setup(), fake = createFakePayPal({ get: name => name === 'PAYMENT_RETURN_ORIGIN' ? origin : undefined });
    const paypal = makePayPalClient(fake.config, fake.fetch);
    s.store.settings.mockResolvedValue({ checkoutEnabled: true, environment: 'fake' as 'sandbox' });
    s.store.reserve.mockResolvedValue({ ok: true, order: { ...s.reserved, sku, amountMinor, environment: 'fake' } });
    s.store.facts.mockResolvedValue({ ...s.order, sku, amountMinor, environment: 'fake' });
    const deps = { ...s, env: 'fake' as const, paypal };
    const checkout = createCheckoutHandler(deps), webhook = createWebhookHandler(deps);
    const send = (body: unknown) => checkout(new Request('https://api.example', { method: 'POST', headers: { ...checkoutHeaders, Origin: origin }, body: JSON.stringify(body) }));
    const created = await (await send({ action: 'create', sku })).json();
    await fake.fetch(created.approvalUrl + '&action=approve');
    expect((await send({ action: 'capture', orderId })).status).toBe(200); expect(s.store.apply.mock.lastCall?.[0].kind).toBe('completed');
    const refund = await fake.refund('CAPTURE1');
    expect((await webhook(new Request('https://api.example', { method: 'POST', headers: refund.headers, body: JSON.stringify(refund.event) }))).status).toBe(200);
    expect(s.store.apply.mock.lastCall?.[0].kind).toBe('full-refund');
    const writes = s.store.apply.mock.calls.length;
    expect((await webhook(new Request('https://api.example', { method: 'POST', headers: refund.headers,
      body: JSON.stringify({ ...refund.event, resource: { ...refund.event.resource, id: 'CHANGED' } }) }))).status).toBe(401);
    expect(s.store.apply.mock.calls).toHaveLength(writes);
  });
  it('ignores unknown event types without verification, rate consumption or store writes', async () => {
    const s = setup(); expect(await bodyOf(await s.deliver(s.event('UNKNOWN')))).toEqual({ status: 200, body: { ok: true, ignored: true } });
    expect(s.store.consumeWebhookRate).not.toHaveBeenCalled(); expect(s.paypal.verifyWebhook).not.toHaveBeenCalled(); expect(s.store.apply).not.toHaveBeenCalled();
  });
  it('rejects missing fields, stale and future times, wrong algorithms, credentials and foreign certificate hosts before API calls', async () => {
    for (const change of [ { remove: 'paypal-transmission-id' }, { remove: 'paypal-transmission-sig' }, { remove: 'paypal-cert-url' },
      { key: 'paypal-transmission-time', value: new Date(Date.now() - 4 * 86400_000 - 1000).toISOString() },
      { key: 'paypal-transmission-time', value: new Date(Date.now() + 301_000).toISOString() }, { key: 'paypal-transmission-time', value: 'invalid' },
      { key: 'paypal-auth-algo', value: 'none' }, { key: 'paypal-cert-url', value: 'https://api.sandbox.paypal.com.evil.example/cert' },
      { key: 'paypal-cert-url', value: 'http://api.sandbox.paypal.com/cert' }, { key: 'paypal-cert-url', value: 'https://user@api.sandbox.paypal.com/cert' },
      { key: 'paypal-cert-url', value: 'https://api.sandbox.paypal.com:444/cert' }, { key: 'paypal-cert-url', value: 'https://api.paypal.com/cert' }]) {
      const s = setup(), headers = s.headers(); if (change.remove) headers.delete(change.remove); else headers.set(change.key!, change.value!);
      expect((await s.deliver(s.event(), headers)).status).toBe(400); expect(s.paypal.verifyWebhook).not.toHaveBeenCalled();
      expect(s.store.consumeWebhookRate).not.toHaveBeenCalled(); expect(s.store.settings).not.toHaveBeenCalled();
    }
  });
  it('refuses bad signatures before reading an order or applying an event, and limits verified deliveries', async () => {
    const s = setup(); s.paypal.verifyWebhook.mockResolvedValueOnce(false);
    expect((await s.deliver()).status).toBe(401); expect(s.store.facts).not.toHaveBeenCalled(); expect(s.store.apply).not.toHaveBeenCalled();
    s.store.consumeWebhookRate.mockResolvedValueOnce(1000);
    expect((await s.deliver()).status).toBe(429); expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(2);
    expect(s.store.consumeWebhookRate).toHaveBeenCalledTimes(1); expect(s.store.consumeWebhookRate).toHaveBeenCalledWith('verified');
  });
  it('accepts the configured fake checkout certificate origin when Edge reaches the API through host.docker.internal', async () => {
    const s = setup();
    s.paypal.config = { ...s.paypal.config, env: 'fake', apiBase: 'http://host.docker.internal:54399', checkoutOrigin: 'http://127.0.0.1:54399' };
    s.store.settings.mockResolvedValueOnce({ checkoutEnabled: true, environment: 'fake' as 'sandbox' });
    s.store.facts.mockResolvedValueOnce({ ...s.order, environment: 'fake' });
    const webhook = createWebhookHandler({ ...s, env: 'fake' });
    const headers = s.headers(); headers.set('paypal-cert-url', 'http://127.0.0.1:54399/cert/fake');
    expect((await webhook(new Request('https://api.example', { method: 'POST', headers, body: JSON.stringify(s.event()) }))).status).toBe(200);
    expect(s.paypal.verifyWebhook).toHaveBeenCalledTimes(1);
  });
  it('bounds webhook bodies and validates their envelope', async () => {
    const s = setup();
    for (const event of [{ id: 1, event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: {} }, { id: 'EVENT', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: [] },
      s.event('PAYMENT.CAPTURE.COMPLETED', { id: 'CAPTURE1', extra: 'x'.repeat(65_536) })]) expect((await s.deliver(event as ReturnType<typeof s.event>)).status).toBe(400);
    expect(s.paypal.verifyWebhook).not.toHaveBeenCalled();
  });
  it('fetches authoritative capture facts then applies the provider event identity without buyer metadata', async () => {
    const s = setup(); const delivered = s.event('PAYMENT.CAPTURE.COMPLETED', { id: 'CAPTURE1', amount: { value: '0.01' }, custom_id: 'forged' });
    const response = await s.deliver(delivered); expect(response.status).toBe(200); expect(response.headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect(s.paypal.getCapture).toHaveBeenCalledWith('CAPTURE1'); expect(s.store.facts).toHaveBeenCalledWith(orderId);
    expect(s.store.apply.mock.lastCall?.[0]).toEqual({ environment: 'sandbox', orderId, providerOrderId: 'ORDER1', captureId: 'CAPTURE1',
      eventId: 'EVENT1', eventType: 'PAYMENT.CAPTURE.COMPLETED', kind: 'completed', amountMinor: 299, currency: 'USD' });
  });
  it('parses a refund up link but fetches only the known capture API', async () => {
    const s = setup(); s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, status: 'REFUNDED' });
    const response = await s.deliver(s.event('PAYMENT.CAPTURE.REFUNDED', { id: 'REFUND1', links: [{ rel: 'up', href: 'https://never-fetch.example/v2/payments/captures/CAPTURE1' }] }));
    expect(response.status).toBe(200);
    expect(s.paypal.getCapture).toHaveBeenCalledWith('CAPTURE1'); expect(s.store.apply.mock.lastCall?.[0].kind).toBe('full-refund');
  });
  it('resolves reversals and disputes to their capture, and approved events to their stored provider order', async () => {
    const s = setup();
    await s.deliver(s.event('PAYMENT.CAPTURE.REVERSED', { links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE1' }] }));
    expect(s.store.apply.mock.lastCall?.[0].kind).toBe('reversal');
    await s.deliver(s.event('CUSTOMER.DISPUTE.CREATED', { disputed_transactions: [{ seller_transaction_id: 'CAPTURE1' }] }));
    expect(s.store.apply.mock.lastCall?.[0].kind).toBe('dispute');
    await s.deliver(s.event('CHECKOUT.ORDER.APPROVED', { id: 'ORDER1', purchase_units: [{ custom_id: orderId }] }));
    expect(s.store.beginCapture).toHaveBeenCalledWith(orderId, null); expect(s.store.apply.mock.lastCall?.[0].eventId).toBe('EVENT1');
    s.store.beginCapture.mockClear(); await s.deliver(s.event('CHECKOUT.ORDER.APPROVED', { id: 'OTHER', purchase_units: [{ custom_id: orderId }] }));
    expect(s.store.beginCapture).not.toHaveBeenCalled();
  });
  it('ignores other provider orders and unowned captures, but returns 503 for a failed transition so PayPal retries', async () => {
    const s = setup(); s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, providerOrderId: 'OTHER' });
    expect((await s.deliver()).status).toBe(200); expect(s.store.apply).not.toHaveBeenCalled();
    s.store.facts.mockResolvedValueOnce(null); expect((await s.deliver()).status).toBe(200); expect(s.store.apply).not.toHaveBeenCalled();
    s.store.apply.mockRejectedValueOnce(Error('store failure')); expect((await s.deliver()).status).toBe(503);
  });
  it('retries a verified refund while capture state is inconclusive, then records the confirmed refund event', async () => {
    const s = setup();
    s.store.facts.mockResolvedValue({ ...s.order, status: 'paid', captureId: 'CAPTURE1' });
    const event = s.event('PAYMENT.CAPTURE.REFUNDED', { id: 'REFUND1', links: [{ rel: 'up', href: 'https://api.sandbox.paypal.com/v2/payments/captures/CAPTURE1' }] });
    expect((await s.deliver(event)).status).toBe(503);
    expect(s.store.apply).not.toHaveBeenCalled();
    s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, status: 'REFUNDED' });
    expect((await s.deliver(event)).status).toBe(200);
    expect(s.store.apply.mock.lastCall?.[0]).toMatchObject({ eventId: 'EVENT1', kind: 'full-refund', captureId: 'CAPTURE1' });
    expect(s.store.apply).toHaveBeenCalledTimes(1);
  });
});

describe('bounded secret-authenticated reconciler', () => {
  it('authenticates before store access and rejects extra input authority', async () => {
    const s = setup();
    expect((await s.reconcile(new Request('https://api.example', { method: 'POST', body: '{}' }))).status).toBe(401);
    expect(s.store.settings).not.toHaveBeenCalled();
    for (const body of [{ orderId: 'invalid' }, { orderId, providerOrderId: 'OTHER' }, [], null]) expect((await s.recheck(body)).status).toBe(400);
    expect(s.store.due).not.toHaveBeenCalled();
    expect(await bearerMatches(s.secret, `Bearer ${s.secret}`)).toBe(true); expect(await bearerMatches(s.secret, `Bearer ${s.secret}x`)).toBe(false);
    expect(await bearerMatches('', 'Bearer ')).toBe(false);
  });
  it('reconciles created, open, capturing and pending states and returns counts only', async () => {
    const s = setup();
    const orders: PaymentRecord[] = [
      { ...s.order, orderId: 'created', status: 'created', providerOrderId: null, createdAtMs: Date.now() - 3600_001 },
      { ...s.order, orderId: 'fresh', status: 'created' },
      { ...s.order, status: 'open' },
      { ...s.order, orderId: 'stale', status: 'open', createdAtMs: Date.now() - 3 * 3600_000 - 1 },
      { ...s.order, status: 'capturing' }, { ...s.order, status: 'pending', captureId: 'CAPTURE1' },
    ];
    s.store.due.mockResolvedValueOnce(orders);
    s.store.facts.mockImplementation(async id => orders.find(order => order.orderId === id) ?? null);
    s.paypal.getOrder.mockResolvedValueOnce({ status: 'APPROVED', captures: [] }).mockResolvedValueOnce({ status: 'CREATED', captures: [] })
      .mockResolvedValueOnce({ status: 'COMPLETED', captures: [s.capture] });
    const response = await s.recheck(); expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ checked: 6, changed: 5, failed: 0, cleanupOk: true });
    expect(s.store.due).toHaveBeenCalledWith(20); expect(s.store.cleanup).toHaveBeenCalledTimes(1);
  });
  it('recaptures an approved capturing order with its persisted capture key', async () => {
    const s = setup(); s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'capturing' }]);
    await s.recheck(); expect(s.paypal.captureOrder).toHaveBeenCalledWith('ORDER1', s.captureKey, expect.any(AbortSignal));
  });
  it('does not cancel a completed provider order whose capture facts are temporarily unavailable', async () => {
    const s = setup(); s.store.due.mockResolvedValueOnce([{ ...s.order, createdAtMs: Date.now() - 4 * 3600_000 }]);
    s.paypal.getOrder.mockResolvedValueOnce({ status: 'COMPLETED', captures: [] });
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 0, failed: 1, cleanupOk: true });
    expect(s.store.apply).not.toHaveBeenCalled();
  });
  it('rechecks a paid order for a refund and counts failures independently', async () => {
    const s = setup(); s.store.facts.mockResolvedValueOnce({ ...s.order, status: 'paid', captureId: 'CAPTURE1' });
    s.paypal.getCapture.mockResolvedValueOnce({ ...s.capture, status: 'REFUNDED' });
    expect(await (await s.recheck({ orderId })).json()).toEqual({ checked: 1, changed: 1, failed: 0, cleanupOk: true });
    expect(s.store.due).not.toHaveBeenCalled(); expect(s.store.apply.mock.lastCall?.[0].kind).toBe('full-refund');
    s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'pending', captureId: 'CAPTURE1' }]); s.paypal.getCapture.mockRejectedValueOnce(Error('timeout'));
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 0, failed: 1, cleanupOk: true }); expect(s.store.cleanup).toHaveBeenCalledTimes(2);
  });
  it('schedules a failed paid capture sweep separately and acknowledges the successful refund retry', async () => {
    const s = setup();
    const paid: PaymentRecord = { ...s.order, status: 'paid', captureId: 'CAPTURE1' };
    s.store.due.mockResolvedValue([paid]);
    s.paypal.getCapture.mockRejectedValueOnce(Error('transient provider timeout'))
      .mockResolvedValueOnce({ ...s.capture, status: 'REFUNDED' });
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 0, failed: 1, cleanupOk: true });
    expect(s.store.checked).not.toHaveBeenCalled();
    expect(s.store.checkFailed).toHaveBeenCalledExactlyOnceWith(orderId);
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 1, failed: 0, cleanupOk: true });
    expect(s.store.apply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: 'full-refund', orderId }));
    expect(s.store.checked).toHaveBeenCalledExactlyOnceWith(orderId);
  });
  it('schedules a started paid sweep for retry when the run deadline interrupts it', async () => {
    vi.useFakeTimers();
    const s = setup();
    const paid: PaymentRecord = { ...s.order, status: 'paid', captureId: 'CAPTURE1' };
    s.store.due.mockResolvedValue([paid, { ...paid, orderId: crypto.randomUUID() }]);
    s.paypal.getCapture.mockImplementationOnce(async (_id, signal) => {
      vi.advanceTimersByTime(60_000);
      signal?.throwIfAborted();
      return s.capture;
    });
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 0, failed: 1, cleanupOk: true });
    expect(s.store.checked).not.toHaveBeenCalled();
    expect(s.store.checkFailed).toHaveBeenCalledExactlyOnceWith(orderId);
    expect(s.paypal.getCapture).toHaveBeenCalledOnce();
  });
  it.each(['CREATED', 'PAYER_ACTION_REQUIRED', 'VOIDED'])('recovers a lost not-approved response with provider state %s and eventually closes the unpaid order', async status => {
    const s = setup();
    s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'capturing', createdAtMs: Date.now() - 4 * 3600_000 }]);
    s.paypal.getOrder.mockResolvedValueOnce({ status, captures: [] });
    const response = await s.recheck();
    expect(await response.json()).toEqual({ checked: 1, changed: 1, failed: 0, cleanupOk: true });
    expect(s.store.apply.mock.calls.map(call => call[0].kind)).toEqual(['not-approved', 'cancelled']);
    expect(s.paypal.captureOrder).not.toHaveBeenCalled();
    expect(s.paypal.getCapture).not.toHaveBeenCalled();
  });
  it('preserves a concurrently paid order while recovering an unapproved capture', async () => {
    const s = setup(); s.store.due.mockResolvedValueOnce([{ ...s.order, status: 'capturing' }]);
    s.paypal.getOrder.mockResolvedValueOnce({ status: 'CREATED', captures: [] });
    s.store.apply.mockResolvedValueOnce({ ok: true, orderId, status: 'paid' });
    expect(await (await s.recheck()).json()).toEqual({ checked: 1, changed: 1, failed: 0, cleanupOk: true });
    expect(s.store.apply.mock.calls.map(call => call[0].kind)).toEqual(['not-approved']);
  });
});

describe('shared body reader and payment RPC adapter', () => {
  it('keeps payment-only refusals on the existing generic fallback in the exhaustive Marketplace formatter', () => {
    for (const code of ['owned', 'redeemed', 'paused', 'coupon-wrong-code-limit'] as const) {
      expect(marketErrorText(code, 'buy-listing')).toBe(marketErrorText('unavailable', 'buy-listing'));
    }
  });
  it('preserves readCommandBody(request, maximum) for larger Game Info saves', async () => {
    const body = JSON.stringify({ text: 'x'.repeat(25_000) });
    const request = () => new Request('https://api.example', { method: 'POST', body });
    await expect(readJsonBody(request(), 32_768)).resolves.toEqual(JSON.parse(body));
    await expect(readCommandBody(request(), 32_768)).resolves.toEqual(JSON.parse(body));
    await expect(readCommandBody(request())).rejects.toThrow('body-size');
  });
  it('uses only the defined service-role RPCs and sanitizes database exceptions', async () => {
    const calls: { path: string; body: unknown }[] = [];
    const client = createClient('http://127.0.0.1:54321', crypto.randomUUID(), { auth: { persistSession: false }, global: { fetch: async (input, init) => {
      const path = new URL(String(input)).pathname; calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null });
      return new Response(JSON.stringify(path.endsWith('/payment_settings') ? { checkout_enabled: false, environment: 'sandbox' }
        : path.endsWith('/consume_webhook_rate') ? null : { ok: true }), { headers: { 'Content-Type': 'application/json' } });
    } } });
    const store = createPaymentStore(client);
    expect(await store.settings()).toEqual({ checkoutEnabled: false, environment: 'sandbox' });
    await store.reserve(actorId, 'camp-dog'); await store.attach(orderId, 'ORDER1', 'https://www.sandbox.paypal.com/checkoutnow');
    await store.cleanup(); await store.checked(orderId); await store.consumeWebhookRate('verified');
    expect(calls.map(call => call.path.split('/').at(-1))).toEqual(['payment_settings', 'reserve_payment_order', 'attach_payment_order', 'cleanup_payment_records', 'mark_payment_checked', 'consume_webhook_rate']);
    expect(calls[1].body).toEqual({ actor_id: actorId, sku: 'camp-dog' });
    expect(calls[2].body).toEqual({ order_id: orderId, provider_order_id: 'ORDER1', approval_url: 'https://www.sandbox.paypal.com/checkoutnow' });
    expect(calls.at(-2)?.body).toEqual({ order_id: orderId });
    expect(calls.at(-1)?.body).toEqual({ verified: true });
  });

  it('wires all three entry points with explicit handler authorization and offline Deno checks', () => {
    const config = readFileSync('supabase/config.toml', 'utf8');
    const script = JSON.parse(readFileSync('package.json', 'utf8')).scripts.typecheck;
    for (const name of ['payment-checkout', 'payment-webhook', 'payment-reconcile']) {
      const path = `supabase/functions/${name}/index.ts`;
      expect(readFileSync(path, 'utf8')).toContain('Deno.serve(');
      expect(readFileSync(path, 'utf8')).toContain('paypalConfig(name => Deno.env.get(name), allowedOrigins)');
      expect(config).toContain(`[functions.${name}]\nverify_jwt = false`);
      expect(script).toContain(path);
    }
  });
});
