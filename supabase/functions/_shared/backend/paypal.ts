import { SKU_NAMES } from '../contracts/payments.ts';
import type { CaptureFacts, LocalOrder, OrderFacts, PayEnv, PaymentOutcome, OutcomeKind } from '../contracts/payments.ts';

export type PayPalConfig = { env: PayEnv; apiBase: string; checkoutOrigin: string; clientId: string; clientSecret: string;
  webhookId: string; merchantId: string; returnOrigin: string };
export type PayPalClient = {
  /** Used by the handlers to check environment, merchant, certificate and checkout hosts. */
  readonly config: PayPalConfig;
  createOrder(order: LocalOrder, signal?: AbortSignal): Promise<{ providerOrderId: string; approvalUrl: string }>;
  getOrder(id: string, signal?: AbortSignal): Promise<{ status: string; captures: CaptureFacts[] }>;
  captureOrder(id: string, captureKey: string, signal?: AbortSignal): Promise<CaptureFacts | 'not-approved' | 'declined'>;
  getCapture(id: string, signal?: AbortSignal): Promise<CaptureFacts>;
  verifyWebhook(headers: Headers, rawEvent: string, signal?: AbortSignal): Promise<boolean>;
};
const loopback = ['127.0.0.1', 'localhost', 'host.docker.internal'];
function exactOrigin(value: string): URL {
  const url = new URL(value);
  if (url.origin !== value || url.username || url.password) throw Error('payment-configuration');
  return url;
}
/** Credentials are obtained only by the entry point's runtime environment reader. */
export function paypalConfig(get: (name: string) => string | undefined, allowedOrigins: readonly string[]): PayPalConfig {
  const required = (name: string) => { const value = get(name); if (!value) throw Error(`Missing backend configuration: ${name}`); return value; };
  const env = required('PAYPAL_ENV');
  if (env !== 'fake' && env !== 'sandbox' && env !== 'live') throw Error('payment-configuration');
  let apiBase: string, checkoutOrigin: string;
  if (env === 'fake') {
    const backend = new URL(required('SUPABASE_URL'));
    const localBackend = loopback.includes(backend.hostname) || backend.origin === 'http://kong:8000';
    if (backend.protocol !== 'http:' || !localBackend || backend.username || backend.password
      || backend.pathname !== '/' || backend.search || backend.hash) throw Error('payment-configuration');
    apiBase = required('PAYPAL_API_BASE'); checkoutOrigin = required('PAYPAL_CHECKOUT_ORIGIN');
    for (const value of [apiBase, checkoutOrigin]) {
      const url = exactOrigin(value);
      if (url.protocol !== 'http:' || !loopback.includes(url.hostname)) throw Error('payment-configuration');
    }
  } else {
    apiBase = env === 'sandbox' ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
    checkoutOrigin = env === 'sandbox' ? 'https://www.sandbox.paypal.com' : 'https://www.paypal.com';
    if ((get('PAYPAL_API_BASE') && get('PAYPAL_API_BASE') !== apiBase)
      || (get('PAYPAL_CHECKOUT_ORIGIN') && get('PAYPAL_CHECKOUT_ORIGIN') !== checkoutOrigin)) throw Error('payment-configuration');
  }
  const returnOrigin = required('PAYMENT_RETURN_ORIGIN');
  const returned = exactOrigin(returnOrigin);
  if (!allowedOrigins.includes(returnOrigin) || (returned.protocol !== 'https:'
    && !(env === 'fake' && returned.protocol === 'http:' && loopback.includes(returned.hostname)))) throw Error('payment-configuration');
  return { env, apiBase, checkoutOrigin, returnOrigin, clientId: required('PAYPAL_CLIENT_ID'), clientSecret: required('PAYPAL_CLIENT_SECRET'),
    webhookId: required('PAYPAL_WEBHOOK_ID'), merchantId: required('PAYPAL_MERCHANT_ID') };
}
export function toMinor(value: string): number | null {
  if (!/^\d{1,7}\.\d{2}$/.test(value)) return null;
  const [whole, fraction] = value.split('.');
  return Number(whole) * 100 + Number(fraction);
}
type Json = Record<string, unknown>;
const record = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value);
const object = (value: unknown): Json => { if (!record(value)) throw Error('paypal-unavailable'); return value; };
const text = (value: unknown): string => { if (typeof value !== 'string' || !value || value.length > 512) throw Error('paypal-unavailable'); return value; };
const providerId = (id: string) => { if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) throw Error('paypal-unavailable'); return encodeURIComponent(id); };
/** Also used before returning an already attached approval link. Never follows a provider redirect. */
export function approvedPayPalUrl(value: string, config: PayPalConfig): boolean {
  try { const url = new URL(value); return value.length <= 512 && value.startsWith(config.checkoutOrigin + '/')
    && url.origin === config.checkoutOrigin && !url.username && !url.password; } catch { return false; }
}
function captureFacts(raw: unknown, unit?: Json, orderId?: string): CaptureFacts {
  const capture = object(raw), amount = object(capture.amount);
  const related = record(capture.supplementary_data) && record(capture.supplementary_data.related_ids) ? capture.supplementary_data.related_ids : {};
  const providerOrderId = text(related.order_id ?? orderId);
  if (orderId && providerOrderId !== orderId) throw Error('paypal-unavailable');
  const minor = typeof amount.value === 'string' ? toMinor(amount.value) : null;
  if (minor === null) throw Error('paypal-unavailable');
  const payee = object(capture.payee ?? unit?.payee);
  return { captureId: text(capture.id), providerOrderId, status: text(capture.status),
    customId: text(capture.custom_id ?? unit?.custom_id), invoiceId: text(capture.invoice_id ?? unit?.invoice_id),
    amountMinor: minor, currency: text(amount.currency_code), payeeMerchantId: text(payee.merchant_id) };
}
function orderFacts(raw: unknown, id: string): { status: string; captures: CaptureFacts[] } {
  const order = object(raw);
  if (order.id !== id || !Array.isArray(order.purchase_units) || order.purchase_units.length > 1) throw Error('paypal-unavailable');
  const captures = order.purchase_units.flatMap(rawUnit => {
    const unit = object(rawUnit);
    const payments = record(unit.payments) ? unit.payments : {};
    if (payments.captures === undefined) return [];
    if (!Array.isArray(payments.captures)) throw Error('paypal-unavailable');
    return payments.captures.map(capture => captureFacts(capture, unit, id));
  });
  return { status: text(order.status), captures };
}
/** REST only. No SDK, logging, certificate fetching, dynamic hosts, or raw provider exceptions. */
export function makePayPalClient(config: PayPalConfig, fetchFn: typeof fetch): PayPalClient {
  let cached: { token: string; until: number } | undefined;
  let refreshing: Promise<string> | undefined;
  const timed = (signal?: AbortSignal) => signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000);
  async function exchangeToken(signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    const response = await fetchFn(config.apiBase + '/v1/oauth2/token', { method: 'POST', redirect: 'error', signal: timed(signal),
      headers: { Authorization: `Basic ${btoa(`${config.clientId}:${config.clientSecret}`)}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=client_credentials' });
    if (!response.ok) throw Error('paypal-unavailable');
    const body = object(await response.json());
    signal?.throwIfAborted();
    if (typeof body.expires_in !== 'number' || !Number.isFinite(body.expires_in) || body.expires_in <= 0) throw Error('paypal-unavailable');
    const value = text(body.access_token);
    cached = { token: value, until: Date.now() + Math.max(0, body.expires_in - 60) * 1000 };
    return value;
  }
  async function token(signal?: AbortSignal): Promise<string> {
    signal?.throwIfAborted();
    if (cached && cached.until > Date.now()) return cached.token;
    // A deadline-bound exchange belongs to that run. Aborting it must not cancel another caller's shared refresh.
    if (signal) return exchangeToken(signal);
    if (refreshing) return refreshing;
    refreshing = exchangeToken();
    try { return await refreshing; } finally { refreshing = undefined; }
  }
  async function api(path: string, method = 'GET', body?: unknown, key?: string, options: { rawJson?: string; signal?: AbortSignal } = {}) {
    const { rawJson, signal } = options;
    for (let attempt = 0; attempt < 2; attempt++) {
      const bearer = await token(signal);
      signal?.throwIfAborted();
      const response = await fetchFn(config.apiBase + path, { method, redirect: 'error', signal: timed(signal),
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', ...(key ? { 'PayPal-Request-Id': key, Prefer: 'return=representation' } : {}) },
        ...(rawJson !== undefined ? { body: rawJson } : body === undefined ? {} : { body: JSON.stringify(body) }) });
      if (response.status === 401) {
        // Do not invalidate a newer token installed by a concurrent request that already retried this rejection.
        if (cached?.token === bearer) cached = undefined;
        await response.body?.cancel();
        if (attempt === 0) continue;
        throw Error('paypal-unavailable');
      }
      const value = object(await response.json());
      signal?.throwIfAborted();
      return { response, body: value };
    }
    throw Error('paypal-unavailable');
  }
  const safe = <A extends unknown[], R>(run: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
    try { return await run(...args); } catch { throw Error('paypal-unavailable'); }
  };
  const getOrder = safe(async (id: string, signal?: AbortSignal) => {
    const result = await api(`/v2/checkout/orders/${providerId(id)}`, 'GET', undefined, undefined, { signal });
    if (!result.response.ok) throw Error('paypal-unavailable');
    return orderFacts(result.body, id);
  });
  return {
    config,
    createOrder: safe(async (order: LocalOrder, signal?: AbortSignal) => {
      if (!Number.isSafeInteger(order.amountMinor) || order.amountMinor < 1 || order.amountMinor > 999999999 || order.currency !== 'USD'
        || !Object.hasOwn(SKU_NAMES, order.sku)) throw Error('paypal-unavailable');
      const money = { currency_code: order.currency, value: `${Math.floor(order.amountMinor / 100)}.${String(order.amountMinor % 100).padStart(2, '0')}` };
      const result = await api('/v2/checkout/orders', 'POST', { intent: 'CAPTURE', purchase_units: [{ custom_id: order.id, invoice_id: order.id,
        amount: { ...money, breakdown: { item_total: money } }, items: [{ name: SKU_NAMES[order.sku], sku: order.sku,
          quantity: '1', category: 'DIGITAL_GOODS', unit_amount: money }] }], payment_source: { paypal: { experience_context: {
          brand_name: 'Cloudiator', shipping_preference: 'NO_SHIPPING', user_action: 'PAY_NOW', landing_page: 'NO_PREFERENCE',
          return_url: `${config.returnOrigin}/game/?supporter=return&order=${encodeURIComponent(order.id)}`,
          cancel_url: `${config.returnOrigin}/game/?supporter=cancel&order=${encodeURIComponent(order.id)}` } } } }, order.createKey, { signal });
      if (!result.response.ok) throw Error('paypal-unavailable');
      const units = result.body.purchase_units;
      const unit = Array.isArray(units) && units.length === 1 ? object(units[0]) : null;
      if (!unit || !record(unit.payee) || unit.payee.merchant_id !== config.merchantId || !record(unit.amount)
        || typeof unit.amount.value !== 'string' || toMinor(unit.amount.value) !== order.amountMinor || unit.amount.currency_code !== order.currency
        || unit.custom_id !== order.id || unit.invoice_id !== order.id) throw Error('paypal-unavailable');
      const links = result.body.links;
      const link = Array.isArray(links) ? links.find(link => record(link) && link.rel === 'payer-action') : null;
      const url = text(link?.href);
      if (!approvedPayPalUrl(url, config)) throw Error('paypal-unavailable');
      return { providerOrderId: text(result.body.id), approvalUrl: url };
    }),
    getOrder,
    captureOrder: safe(async (id: string, captureKey: string, signal?: AbortSignal) => {
      const result = await api(`/v2/checkout/orders/${providerId(id)}/capture`, 'POST', {}, captureKey, { signal });
      if (!result.response.ok) {
        const issues = Array.isArray(result.body.details) ? result.body.details.map(detail => record(detail) ? detail.issue : null) : [];
        if (result.response.status === 422 && issues.includes('ORDER_NOT_APPROVED')) return 'not-approved' as const;
        if (result.response.status === 422 && issues.includes('INSTRUMENT_DECLINED')) return 'declined' as const;
        if (result.response.status === 422 && issues.includes('ORDER_ALREADY_CAPTURED')) {
          const order = await getOrder(id, signal); if (order.captures.length === 1) return order.captures[0];
        }
        throw Error('paypal-unavailable');
      }
      const order = orderFacts(result.body, id);
      if (order.captures.length !== 1) throw Error('paypal-unavailable');
      return order.captures[0];
    }),
    getCapture: safe(async (id: string, signal?: AbortSignal) => {
      const result = await api(`/v2/payments/captures/${providerId(id)}`, 'GET', undefined, undefined, { signal });
      if (!result.response.ok || result.body.id !== id) throw Error('paypal-unavailable');
      const raw = result.body;
      // Payments v2 may omit purchase-unit references or the payee. Enrich only through the authenticated order API,
      // requiring this exact capture in that order; a webhook resource or URL never supplies these facts.
      if (!raw.custom_id || !raw.invoice_id || !record(raw.payee)) {
        const supplementary = object(raw.supplementary_data), related = object(supplementary.related_ids);
        const orderId = text(related.order_id);
        const authoritative = await getOrder(orderId, signal);
        const capture = authoritative.captures.find(capture => capture.captureId === id);
        if (!capture) throw Error('paypal-unavailable');
        const amount = object(raw.amount);
        if (capture.amountMinor !== toMinor(text(amount.value)) || capture.currency !== amount.currency_code
          || (raw.custom_id !== undefined && raw.custom_id !== capture.customId) || (raw.invoice_id !== undefined && raw.invoice_id !== capture.invoiceId)) throw Error('paypal-unavailable');
        return { ...capture, status: text(raw.status) };
      }
      return captureFacts(raw);
    }),
    verifyWebhook: safe(async (headers: Headers, rawEvent: string, signal?: AbortSignal) => {
      // PayPal Webhooks v1 verify-webhook-signature: pass every documented field to the fixed API, including the full event.
      // https://developer.paypal.com/docs/api/webhooks/v1/#verify-webhook-signature_post
      // Validate one complete object before embedding it. Its whitespace, escapes and number spelling are signed data.
      object(JSON.parse(rawEvent));
      const metadata = {
        transmission_id: headers.get('paypal-transmission-id'), transmission_time: headers.get('paypal-transmission-time'),
        cert_url: headers.get('paypal-cert-url'), auth_algo: headers.get('paypal-auth-algo'), transmission_sig: headers.get('paypal-transmission-sig'),
        webhook_id: config.webhookId,
      };
      const rawJson = JSON.stringify(metadata).slice(0, -1) + ',"webhook_event":' + rawEvent + '}';
      const result = await api('/v1/notifications/verify-webhook-signature', 'POST', undefined, undefined, { rawJson, signal });
      if (!result.response.ok) throw Error('paypal-unavailable');
      return result.body.verification_status === 'SUCCESS';
    }),
  };
}
/** Identity/price matching is separate from whether the fetched provider state can settle the signed notification yet. */
export function captureMatchesOrder(facts: CaptureFacts, order: OrderFacts, config: PayPalConfig): boolean {
  return order.environment === config.env && facts.providerOrderId === order.providerOrderId && facts.customId === order.orderId && facts.invoiceId === order.orderId
    && facts.payeeMerchantId === config.merchantId && !!facts.captureId && (order.captureId === null || facts.captureId === order.captureId)
    && facts.amountMinor === order.amountMinor && facts.currency === order.currency;
}
/** Only authoritative provider facts become an outcome; the SQL transition owns deduplication and grants. */
export function outcomeOf(facts: CaptureFacts, order: OrderFacts, config: PayPalConfig, eventType?: string): PaymentOutcome | null {
  if (!captureMatchesOrder(facts, order, config)) return null;
  let kind: OutcomeKind | undefined;
  if (eventType === 'PAYMENT.CAPTURE.REVERSED') kind = 'reversal';
  else if (eventType === 'CUSTOMER.DISPUTE.CREATED') kind = 'dispute';
  else if (facts.status === 'REFUNDED') kind = 'full-refund';
  else if (facts.status === 'PARTIALLY_REFUNDED') kind = 'partial-refund';
  else if (eventType !== 'PAYMENT.CAPTURE.REFUNDED') {
    if (facts.status === 'COMPLETED') kind = 'completed';
    else if (facts.status === 'PENDING') kind = 'pending';
    else if (['DECLINED', 'FAILED', 'DENIED'].includes(facts.status)) kind = 'declined';
    else if (facts.status === 'REVERSED') kind = 'reversal';
  }
  return kind ? { environment: config.env, orderId: order.orderId, providerOrderId: facts.providerOrderId, captureId: facts.captureId,
    eventId: null, eventType: eventType ?? null, kind, amountMinor: facts.amountMinor, currency: facts.currency } : null;
}
