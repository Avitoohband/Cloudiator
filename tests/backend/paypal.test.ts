import { afterEach, describe, expect, it, vi } from 'vitest';
import { makePayPalClient, outcomeOf, paypalConfig, toMinor } from '../../supabase/functions/_shared/backend/paypal.ts';
import type { CaptureFacts, OrderFacts } from '../../supabase/functions/_shared/contracts/payments.ts';

const origin = 'https://cloudiator.example';
const orderId = '11111111-1111-4111-8111-111111111111';
const order: OrderFacts = { orderId, ownerId: orderId, sku: 'supporter-banner', status: 'capturing', amountMinor: 299,
  currency: 'USD', environment: 'sandbox', providerOrderId: 'ORDER1', captureId: null };
function configuration(overrides: Record<string, string | undefined> = {}) {
  const values: Record<string, string | undefined> = { PAYPAL_ENV: 'sandbox', PAYPAL_CLIENT_ID: crypto.randomUUID(),
    PAYPAL_CLIENT_SECRET: crypto.randomUUID(), PAYPAL_WEBHOOK_ID: crypto.randomUUID(), PAYPAL_MERCHANT_ID: crypto.randomUUID(),
    PAYMENT_RETURN_ORIGIN: origin, SUPABASE_URL: 'http://127.0.0.1:54321', ...overrides };
  return paypalConfig(name => values[name], [origin]);
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('PayPal configuration and money', () => {
  it('combines the run signal with a fresh 15-second timeout on OAuth and provider requests (Round 2 L3)', async () => {
    const deadline = new AbortController(), combined = vi.spyOn(AbortSignal, 'any'), timeout = vi.spyOn(AbortSignal, 'timeout');
    const signals: (AbortSignal | null | undefined)[] = [];
    const paypal = makePayPalClient(configuration(), async (input, init) => {
      signals.push(init?.signal);
      return String(input).endsWith('/token') ? json({ access_token: crypto.randomUUID(), expires_in: 3600 }) : json({ id: 'ORDER1', status: 'APPROVED', purchase_units: [] });
    });
    expect((await paypal.getOrder('ORDER1', deadline.signal)).status).toBe('APPROVED');
    expect(timeout.mock.calls).toEqual([[15_000], [15_000]]); expect(combined.mock.calls).toHaveLength(2);
    expect(combined.mock.calls.every(([signals]) => signals.includes(deadline.signal))).toBe(true);
    deadline.abort(); expect(signals.every(signal => signal?.aborted)).toBe(true);
  });
  it('accepts only the exact local Kong gateway for the fake-mode backend, without broadening PayPal endpoints (Round 2 F1)', () => {
    const fake = { PAYPAL_ENV: 'fake', PAYPAL_API_BASE: 'http://localhost:54399', PAYPAL_CHECKOUT_ORIGIN: 'http://localhost:54399' };
    expect(configuration({ ...fake, SUPABASE_URL: 'http://kong:8000' }).env).toBe('fake');
    for (const backend of ['http://kong:8001', 'http://kong', 'https://kong:8000', 'http://kong.evil.example:8000', 'http://user@kong:8000', 'http://kong:8000/path']) {
      expect(() => configuration({ ...fake, SUPABASE_URL: backend })).toThrow();
    }
    expect(() => configuration({ ...fake, SUPABASE_URL: 'http://kong:8000', PAYPAL_API_BASE: 'http://kong:8000' })).toThrow();
  });
  it('pins API and checkout hosts and an exact configured return origin', () => {
    expect(configuration().apiBase).toBe('https://api-m.sandbox.paypal.com');
    expect(configuration({ PAYPAL_ENV: 'live' }).checkoutOrigin).toBe('https://www.paypal.com');
    for (const host of ['127.0.0.1', 'localhost', 'host.docker.internal']) {
      expect(configuration({ PAYPAL_ENV: 'fake', PAYPAL_API_BASE: `http://${host}:54399`, PAYPAL_CHECKOUT_ORIGIN: `http://${host}:54399` }).env).toBe('fake');
    }
    for (const url of ['https://localhost:54399', 'http://evil.example', 'http://localhost.evil.example', 'http://user@localhost:54399', 'http://localhost:54399/path']) {
      expect(() => configuration({ PAYPAL_ENV: 'fake', PAYPAL_API_BASE: url, PAYPAL_CHECKOUT_ORIGIN: url })).toThrow();
    }
    for (const override of [{ PAYPAL_ENV: 'other' }, { PAYMENT_RETURN_ORIGIN: origin + '/' }, { PAYMENT_RETURN_ORIGIN: 'https://evil.example' },
      { PAYPAL_ENV: 'live', PAYPAL_API_BASE: 'https://evil.example' }, { PAYPAL_CLIENT_SECRET: '' }]) expect(() => configuration(override)).toThrow();
  });
  it.each([['2.99', 299], ['0.01', 1], ['9999999.99', 999999999], ['2.9', null], ['2', null], ['-2.99', null],
    ['1e2', null], [' 2.99', null], ['10000000.00', null], ['2.999', null], ['NaN', null]])('parses decimal %s without floating point rounding', (value, expected) => {
    expect(toMinor(value as string)).toBe(expected);
  });
});

describe('PayPal security review regressions', () => {
  it.each([{ payee: { merchant_id: 'OTHER' } }, { amount: { value: '0.01', currency_code: 'USD' } },
    { amount: { value: '2.99', currency_code: 'EUR' } }, { payee: null }])('refuses a mismatched create representation before returning an approval URL %j (4)', async mismatch => {
    const config = configuration();
    const paypal = makePayPalClient(config, async input => String(input).endsWith('/token') ? json({ access_token: crypto.randomUUID(), expires_in: 3600 })
      : json({ id: 'ORDER1', purchase_units: [{ custom_id: orderId, invoice_id: orderId, amount: { value: '2.99', currency_code: 'USD' },
        payee: { merchant_id: config.merchantId }, ...mismatch }], links: [{ rel: 'payer-action', href: config.checkoutOrigin + '/checkoutnow' }] }));
    await expect(paypal.createOrder({ id: orderId, sku: 'supporter-banner', amountMinor: 299, currency: 'USD', createKey: crypto.randomUUID() })).rejects.toThrow('paypal-unavailable');
  });
  it('splices raw webhook JSON into the verification body without normalizing signed bytes (L1)', async () => {
    const raw = ' { "id": "EVENT1", "resource": { "note": "caf\\u00e9 \\/ ok", "value": 1.10 } }\n';
    const headers = new Headers({ 'paypal-transmission-id': crypto.randomUUID(), 'paypal-transmission-time': new Date().toISOString(),
      'paypal-transmission-sig': crypto.randomUUID(), 'paypal-cert-url': 'https://api.sandbox.paypal.com/cert/test', 'paypal-auth-algo': 'SHA256withRSA' });
    const paypal = makePayPalClient(configuration(), async (input, init) => {
      if (String(input).endsWith('/token')) return json({ access_token: crypto.randomUUID(), expires_in: 3600 });
      expect(String(init?.body).endsWith(',"webhook_event":' + raw + '}')).toBe(true);
      expect(JSON.parse(String(init?.body)).webhook_event).toEqual(JSON.parse(raw));
      return json({ verification_status: 'SUCCESS' });
    });
    expect(await paypal.verifyWebhook(headers, raw)).toBe(true);
  });
  it('rejects raw JSON fragments that could escape the event slot before contacting PayPal (L1)', async () => {
    const fetchFn = vi.fn(); const paypal = makePayPalClient(configuration(), fetchFn);
    for (const raw of ['{},"injected":true', 'null', '[]']) await expect(paypal.verifyWebhook(new Headers(), raw)).rejects.toThrow('paypal-unavailable');
    expect(fetchFn).not.toHaveBeenCalled();
  });
  it.each(['https://project.supabase.co', 'http://localhost.evil.example:54321', 'http://user@localhost:54321', 'https://127.0.0.1:54321', undefined])('refuses fake mode with a non-local Supabase URL %s at boot (L3)', supabase => {
    expect(() => configuration({ PAYPAL_ENV: 'fake', PAYPAL_API_BASE: 'http://localhost:54399', PAYPAL_CHECKOUT_ORIGIN: 'http://localhost:54399', SUPABASE_URL: supabase })).toThrow();
  });
  it.each(['127.0.0.1', 'localhost', 'host.docker.internal'])('allows fake mode only on the configured local-stack host %s (L3)', host => {
    expect(configuration({ PAYPAL_ENV: 'fake', PAYPAL_API_BASE: 'http://localhost:54399', PAYPAL_CHECKOUT_ORIGIN: 'http://localhost:54399', SUPABASE_URL: `http://${host}:54321` }).env).toBe('fake');
  });
  it('invalidates a rejected cached OAuth token and retries exactly once with unchanged request identity (L4)', async () => {
    const config = configuration(), keys: (string | null)[] = []; let tokens = 0, attempts = 0;
    const paypal = makePayPalClient(config, async (input, init) => {
      if (String(input).endsWith('/token')) { tokens++; return json({ access_token: crypto.randomUUID(), expires_in: 3600 }); }
      attempts++; keys.push(new Headers(init?.headers).get('PayPal-Request-Id'));
      return attempts === 1 ? new Response(null, { status: 401 }) : json({ id: 'ORDER1', status: 'COMPLETED', purchase_units: [{
        custom_id: orderId, invoice_id: orderId, payee: { merchant_id: config.merchantId }, payments: { captures: [{ id: 'CAPTURE1', status: 'COMPLETED', amount: { value: '2.99', currency_code: 'USD' } }] },
      }] });
    });
    const key = crypto.randomUUID(); const result = await paypal.captureOrder('ORDER1', key);
    expect(typeof result === 'object' && result.captureId === 'CAPTURE1').toBe(true);
    expect(tokens).toBe(2); expect(attempts).toBe(2); expect(keys).toEqual([key, key]);
  });
  it('stops after the second provider 401 and leaves no rejected token cached (L4)', async () => {
    let tokens = 0, attempts = 0;
    const paypal = makePayPalClient(configuration(), async input => {
      if (String(input).endsWith('/token')) { tokens++; return json({ access_token: crypto.randomUUID(), expires_in: 3600 }); }
      attempts++; return json({}, 401);
    });
    await expect(paypal.getOrder('ORDER1')).rejects.toThrow('paypal-unavailable'); expect(attempts).toBe(2); expect(tokens).toBe(2);
    await expect(paypal.getOrder('ORDER1')).rejects.toThrow('paypal-unavailable'); expect(attempts).toBe(4); expect(tokens).toBe(4);
  });
});

describe('fetch-only PayPal client', () => {
  it('creates the approved skin line item using the reserved price snapshot', async () => {
    const config = configuration();
    let providerBody: { purchase_units?: unknown[] } | undefined;
    const paypal = makePayPalClient(config, async (input, init) => {
      if (String(input).endsWith('/token')) return json({ access_token: crypto.randomUUID(), expires_in: 3600 });
      providerBody = JSON.parse(String(init?.body));
      return json({ id: 'ORDER1', purchase_units: [{ custom_id: orderId, invoice_id: orderId, amount: { value: '2.99', currency_code: 'USD' },
        payee: { merchant_id: config.merchantId } }], links: [{ rel: 'payer-action', href: config.checkoutOrigin + '/checkoutnow' }] });
    });
    await paypal.createOrder({ id: orderId, sku: 'skin:bellgrove-guardian', amountMinor: 299, currency: 'USD', createKey: crypto.randomUUID() });
    expect(providerBody?.purchase_units?.[0]).toMatchObject({ items: [{ name: 'Bellgrove Guardian', sku: 'skin:bellgrove-guardian',
      unit_amount: { value: '2.99', currency_code: 'USD' }, quantity: '1' }] });
  });
  it('creates the exact server-owned order, reuses OAuth and request ids, and rejects a foreign approval link', async () => {
    const config = configuration();
    const token = crypto.randomUUID();
    const calls: { url: string; init: RequestInit }[] = [];
    let foreign = false;
    const fetchFn = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input); calls.push({ url, init: init! });
      if (url.endsWith('/v1/oauth2/token')) {
        expect(new Headers(init?.headers).get('Authorization') === `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`).toBe(true);
        expect(init?.body).toBe('grant_type=client_credentials');
        return json({ access_token: token, expires_in: 3600, token_type: 'Bearer' });
      }
      expect(new Headers(init?.headers).get('Authorization') === `Bearer ${token}`).toBe(true);
      expect(init?.redirect).toBe('error');
      return json({ id: 'ORDER1', purchase_units: [{ custom_id: orderId, invoice_id: orderId, payee: { merchant_id: config.merchantId },
        amount: { value: '2.99', currency_code: 'USD' } }], links: [{ rel: 'payer-action', href: foreign ? 'https://www.sandbox.paypal.com.evil.example/checkout' : config.checkoutOrigin + '/checkoutnow?token=ORDER1' }] });
    });
    const paypal = makePayPalClient(config, fetchFn);
    const local = { id: orderId, sku: 'supporter-banner' as const, amountMinor: 299, currency: 'USD' as const, createKey: crypto.randomUUID() };
    for (let i = 0; i < 2; i++) expect(await paypal.createOrder(local)).toEqual({ providerOrderId: 'ORDER1', approvalUrl: config.checkoutOrigin + '/checkoutnow?token=ORDER1' });
    expect(calls.filter(call => call.url.endsWith('/v1/oauth2/token'))).toHaveLength(1);
    const create = calls[1];
    expect(new Headers(create.init.headers).get('PayPal-Request-Id')).toBe(local.createKey);
    expect(JSON.parse(String(create.init.body))).toEqual({ intent: 'CAPTURE', purchase_units: [{ custom_id: orderId, invoice_id: orderId,
      amount: { currency_code: 'USD', value: '2.99', breakdown: { item_total: { currency_code: 'USD', value: '2.99' } } },
      items: [{ name: 'Supporter Banner', sku: 'supporter-banner', quantity: '1', category: 'DIGITAL_GOODS', unit_amount: { currency_code: 'USD', value: '2.99' } }] }],
      payment_source: { paypal: { experience_context: { brand_name: 'Cloudiator', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW',
        landing_page: 'NO_PREFERENCE', return_url: `${origin}/game/?supporter=return&order=${orderId}`, cancel_url: `${origin}/game/?supporter=cancel&order=${orderId}` } } } });
    foreign = true;
    await expect(paypal.createOrder(local)).rejects.toThrow('paypal-unavailable');
  });
  it('refreshes the cached token 60 seconds before expiry', async () => {
    vi.useFakeTimers();
    const config = configuration(); let tokens = 0;
    const paypal = makePayPalClient(config, async input => String(input).endsWith('/token')
      ? (tokens++, json({ access_token: crypto.randomUUID(), expires_in: 120 }))
      : json({ id: 'ORDER1', status: 'CREATED', purchase_units: [] }));
    await paypal.getOrder('ORDER1'); vi.advanceTimersByTime(59_000); await paypal.getOrder('ORDER1');
    expect(tokens).toBe(1); vi.advanceTimersByTime(1_000); await paypal.getOrder('ORDER1'); expect(tokens).toBe(2);
  });
  it.each([['ORDER_NOT_APPROVED', 'not-approved'], ['INSTRUMENT_DECLINED', 'declined']])('maps the documented 422 issue %s', async (issue, expected) => {
    const paypal = makePayPalClient(configuration(), async input => String(input).endsWith('/token')
      ? json({ access_token: crypto.randomUUID(), expires_in: 3600 }) : json({ details: [{ issue }] }, 422));
    expect(await paypal.captureOrder('ORDER1', crypto.randomUUID())).toBe(expected);
  });
  it('posts all five transmission fields, the configured webhook id and the unchanged event only to the verification API', async () => {
    const config = configuration(); const calls: string[] = [];
    const headers = new Headers({ 'paypal-transmission-id': crypto.randomUUID(), 'paypal-transmission-time': new Date().toISOString(),
      'paypal-transmission-sig': crypto.randomUUID(), 'paypal-cert-url': 'https://api.sandbox.paypal.com/cert/test', 'paypal-auth-algo': 'SHA256withRSA' });
    const event = { id: 'EVENT1', event_type: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: 'CAPTURE1' } };
    const paypal = makePayPalClient(config, async (input, init) => {
      calls.push(String(input));
      if (String(input).endsWith('/token')) return json({ access_token: crypto.randomUUID(), expires_in: 3600 });
      const body = JSON.parse(String(init?.body));
      expect(JSON.stringify(body) === JSON.stringify({ transmission_id: headers.get('paypal-transmission-id'), transmission_time: headers.get('paypal-transmission-time'),
        cert_url: headers.get('paypal-cert-url'), auth_algo: headers.get('paypal-auth-algo'), transmission_sig: headers.get('paypal-transmission-sig'),
        webhook_id: config.webhookId, webhook_event: event })).toBe(true);
      return json({ verification_status: 'SUCCESS' });
    });
    expect(await paypal.verifyWebhook(headers, JSON.stringify(event))).toBe(true);
    expect(calls).toEqual([config.apiBase + '/v1/oauth2/token', config.apiBase + '/v1/notifications/verify-webhook-signature']);
  });
  it('sanitizes provider, fetch and parsing failures and emits no logs', async () => {
    const spies = ['log', 'error', 'warn', 'info', 'debug'].map(name => vi.spyOn(console, name as 'log').mockImplementation(() => {}));
    const sensitive = crypto.randomUUID();
    for (const fetchFn of [async () => { throw Error(sensitive); }, async () => json({ message: sensitive }, 500), async () => new Response(sensitive)]) {
      await expect(makePayPalClient(configuration(), fetchFn).getCapture('CAPTURE1')).rejects.toThrow(/^paypal-unavailable$/);
    }
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

describe('verified capture outcomes', () => {
  const config = configuration();
  const facts: CaptureFacts = { captureId: 'CAPTURE1', providerOrderId: 'ORDER1', status: 'COMPLETED', customId: orderId,
    invoiceId: orderId, amountMinor: 299, currency: 'USD', payeeMerchantId: config.merchantId };
  it('maps completion, pending, decline, full and partial refund, reversal and dispute', () => {
    for (const [status, event, kind] of [['COMPLETED', undefined, 'completed'], ['PENDING', undefined, 'pending'], ['DECLINED', undefined, 'declined'],
      ['FAILED', undefined, 'declined'], ['REFUNDED', 'PAYMENT.CAPTURE.REFUNDED', 'full-refund'], ['PARTIALLY_REFUNDED', 'PAYMENT.CAPTURE.REFUNDED', 'partial-refund'],
      ['COMPLETED', 'PAYMENT.CAPTURE.REVERSED', 'reversal'], ['COMPLETED', 'CUSTOMER.DISPUTE.CREATED', 'dispute']]) {
      expect(outcomeOf({ ...facts, status: status! }, order, config, event)?.kind).toBe(kind);
    }
    expect(outcomeOf(facts, order, config, 'PAYMENT.CAPTURE.REFUNDED')).toBeNull();
    expect(outcomeOf({ ...facts, status: 'UNKNOWN' }, order, config)).toBeNull();
  });
  it('refuses every identity, price, merchant and environment mismatch', () => {
    for (const change of [{ providerOrderId: 'OTHER' }, { customId: crypto.randomUUID() }, { invoiceId: 'OTHER' }, { payeeMerchantId: 'OTHER' },
      { amountMinor: 300 }, { currency: 'EUR' }, { captureId: '' }]) expect(outcomeOf({ ...facts, ...change }, order, config)).toBeNull();
    expect(outcomeOf(facts, { ...order, environment: 'live' }, config)).toBeNull();
    expect(outcomeOf(facts, { ...order, captureId: 'OTHER' }, config)).toBeNull();
    expect(outcomeOf(facts, order, config)).toEqual({ environment: 'sandbox', orderId, providerOrderId: 'ORDER1', captureId: 'CAPTURE1',
      eventId: null, eventType: null, kind: 'completed', amountMinor: 299, currency: 'USD' });
  });
});
