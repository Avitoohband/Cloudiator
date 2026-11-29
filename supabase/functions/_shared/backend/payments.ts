import type { SupabaseClient } from '@supabase/supabase-js';
import type { Actor } from './auth.ts';
import { createAuthAdmission } from './auth-admission.ts';
import type { ApiErrorCode } from '../contracts/commands.ts';
import type { CaptureFacts, CheckoutResult, LocalOrder, OrderFacts, OrderStatus, PayEnv, PaymentOutcome, Sku } from '../contracts/payments.ts';
import { isPaymentUuid, isSeasonPassSku, parseCheckoutRequest, ORDER_STATUSES } from '../contracts/payments.ts';
import { isEventSkinSku } from '../domain/skins.ts';
import type { PayPalClient } from './paypal.ts';
import { approvedPayPalUrl, captureMatchesOrder, outcomeOf } from './paypal.ts';
import { bearerMatches, jsonResponse, preflightResponse, readJsonBody, readTextBody, statusFor } from './http.ts';

type Refusal = { ok: false; code: ApiErrorCode; retryAfterMs?: number };
export type ReservedPayment = LocalOrder & { status: OrderStatus; environment: PayEnv; providerOrderId: string | null; approvalUrl: string | null };
/** Backend-only scheduling metadata. The service RPCs must return the persisted key, never a regenerated key. */
export type PaymentRecord = OrderFacts & { createdAtMs?: number; captureKey?: string };
export type CaptureStart = Refusal | { status: OrderStatus; providerOrderId?: string; captureKey?: string };
export type PaymentStore = {
  settings(): Promise<{ checkoutEnabled: boolean; environment: PayEnv }>;
  reserve(actorId: string, sku: Sku): Promise<{ ok: true; order: ReservedPayment } | Refusal>;
  attach(orderId: string, providerOrderId: string, approvalUrl: string): Promise<{ ok: true } | Refusal>;
  beginCapture(orderId: string, actorId: string | null): Promise<CaptureStart>;
  facts(orderId: string): Promise<PaymentRecord | null>;
  apply(outcome: PaymentOutcome): Promise<CheckoutResult>;
  due(batch: number): Promise<PaymentRecord[]>;
  /** Acknowledge a completed sweep or rotate an unfinished order after its check attempt. */
  checked(orderId: string): Promise<void>;
  checkFailed(orderId: string): Promise<void>;
  cleanup(): Promise<unknown>;
  /** Only successfully verified deliveries may reach the database budget. Junk never touches SQL. */
  consumeWebhookRate(lane: 'verified'): Promise<number | null>;
};
type Dependencies = { paypal: PayPalClient; store: PaymentStore; env: PayEnv };
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
const refused = (code: ApiErrorCode): Refusal => ({ ok: false, code });
const success = (order: OrderFacts): CheckoutResult => ({ ok: true, orderId: order.orderId, status: order.status });
const reply = (result: CheckoutResult, origin: string | null = null) => jsonResponse(result, result.ok ? 200 : statusFor(result.code), origin);
const unavailable = (origin: string | null = null) => reply(refused('unavailable'), origin);
const ignored = () => jsonResponse({ ok: true, ignored: true }, 200, null);
const eventFields = (event?: { id: string; event_type: string }) => ({ eventId: event?.id ?? null, eventType: event?.event_type ?? null });
const isTimedCheckout = (sku: Sku): boolean => isSeasonPassSku(sku) || isEventSkinSku(sku);
async function ready(deps: Dependencies) {
  const settings = await deps.store.settings();
  if (settings.environment !== deps.env || deps.paypal.config.env !== deps.env) throw Error('payment-environment');
  return settings;
}
function transition(order: OrderFacts, kind: PaymentOutcome['kind'], event?: { id: string; event_type: string }): PaymentOutcome {
  return { environment: order.environment, orderId: order.orderId, providerOrderId: order.providerOrderId, captureId: order.captureId,
    ...eventFields(event), kind, amountMinor: null, currency: null };
}
/** A captured payment with bad merchant/price/references needs operator review, never an entitlement grant.
 * Bind the review to the stored provider order; do not assign another order's capture identity to it. */
function mismatchOutcome(order: OrderFacts, facts: CaptureFacts, event?: { id: string; event_type: string }): PaymentOutcome {
  // Review can itself retain a grant, so only known pre-grant statuses may request the mismatch transition.
  const kind = ['created', 'open', 'capturing', 'pending'].includes(order.status) ? 'mismatch' : 'conflict';
  return { ...transition(order, kind, event), amountMinor: facts.amountMinor, currency: facts.currency,
    captureId: facts.providerOrderId === order.providerOrderId && (order.captureId === null || order.captureId === facts.captureId) ? facts.captureId : null };
}
async function recordMismatch(deps: Dependencies, order: PaymentRecord, facts: CaptureFacts, event?: { id: string; event_type: string }): Promise<CheckoutResult> {
  const outcome = mismatchOutcome(order, facts, event);
  const recorded = await deps.store.apply(outcome);
  // An audit acknowledgement can return the unchanged paid state; it does not turn the mismatch into a successful check.
  return outcome.kind === 'conflict' ? refused('conflict') : recorded;
}
async function settleCapture(deps: Dependencies, order: PaymentRecord, facts: CaptureFacts, event?: { id: string; event_type: string }): Promise<CheckoutResult> {
  const outcome = outcomeOf(facts, order, deps.paypal.config, event?.event_type);
  if (outcome) return deps.store.apply({ ...outcome, ...eventFields(event) });
  return captureMatchesOrder(facts, order, deps.paypal.config) ? refused('conflict') : recordMismatch(deps, order, facts, event);
}
/** Only the provider call is caught as an uncertain capture. A failed database transition must be retried. */
async function capture(deps: Dependencies, order: PaymentRecord, actorId: string | null, event?: { id: string; event_type: string }, signal?: AbortSignal): Promise<CheckoutResult> {
  signal?.throwIfAborted();
  const started = await deps.store.beginCapture(order.orderId, actorId);
  signal?.throwIfAborted();
  if ('ok' in started) return started;
  if (started.status !== 'capturing') return { ok: true, orderId: order.orderId, status: started.status };
  // Timed retries need fresh SQL authorization even when reconciliation has a stored key.
  if (isTimedCheckout(order.sku) && !started.captureKey) return { ok: true, orderId: order.orderId, status: 'capturing' };
  const providerOrderId = started.providerOrderId ?? order.providerOrderId, key = started.captureKey ?? order.captureKey;
  if (!providerOrderId || providerOrderId !== order.providerOrderId || order.environment !== deps.env) throw Error('payment-capture-state');
  // A status-only answer means another request already started capture. The buyer can safely wait; only the
  // server reconciler may resume using the persisted key supplied by its due source.
  if (actorId !== null && !started.captureKey) return { ok: true, orderId: order.orderId, status: 'capturing' };
  if (!key) throw Error('payment-capture-state');
  let facts;
  try { facts = await (signal ? deps.paypal.captureOrder(providerOrderId, key, signal) : deps.paypal.captureOrder(providerOrderId, key)); }
  catch { return { ok: true, orderId: order.orderId, status: 'capturing' }; }
  signal?.throwIfAborted();
  if (typeof facts === 'string') return deps.store.apply(transition(order, facts, event));
  return settleCapture(deps, order, facts, event);
}
export function createCheckoutHandler(deps: Dependencies & {
  allowedOrigins: readonly string[]; verifyActor(request: Request): Promise<Actor>; consumeRate(actorId: string): Promise<number | null>;
}): (request: Request) => Promise<Response> {
  const admitAuth = createAuthAdmission(deps.verifyActor);
  return async request => {
    const origin = request.headers.get('Origin');
    if (origin && !deps.allowedOrigins.includes(origin)) return jsonResponse(refused('invalid'), 403, null);
    if (request.method === 'OPTIONS') return preflightResponse(origin);
    if (request.method !== 'POST') return jsonResponse(refused('invalid'), 405, origin);
    const admission = await admitAuth(request);
    if ('code' in admission) return reply({ ok: false, ...admission }, origin);
    const { actor } = admission;
    try {
      const retry = await deps.consumeRate(actor.userId);
      if (retry === -1) return reply(refused('unauthenticated'), origin);
      if (retry !== null) return reply({ ok: false, code: 'rate-limited', retryAfterMs: retry }, origin);
      let body;
      try {
        if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return jsonResponse(refused('invalid'), 415, origin);
        body = parseCheckoutRequest(await readJsonBody(request, 2048));
      } catch (error) { return jsonResponse(refused('invalid'), error instanceof RangeError ? 413 : 400, origin); }
      if (!body) return reply(refused('invalid'), origin);
      const settings = await ready(deps);
      if (body.action === 'create') {
        if (!settings.checkoutEnabled) return reply(refused('paused'), origin);
        const reserved = await deps.store.reserve(actor.userId, body.sku);
        if (!reserved.ok) return reply(reserved, origin);
        const order = reserved.order;
        if (order.environment !== deps.env) return unavailable(origin);
        if (isTimedCheckout(order.sku) && order.status !== 'open' && order.status !== 'created') {
          return reply({ ok: true, orderId: order.id, status: order.status }, origin);
        }
        if (order.approvalUrl) {
          if (!approvedPayPalUrl(order.approvalUrl, deps.paypal.config)) return unavailable(origin);
          return reply({ ok: true, orderId: order.id, status: order.status, approvalUrl: order.approvalUrl }, origin);
        }
        if (order.status !== 'created') return reply({ ok: true, orderId: order.id, status: order.status }, origin);
        const created = await deps.paypal.createOrder(order);
        const attached = await deps.store.attach(order.id, created.providerOrderId, created.approvalUrl);
        return reply(attached.ok ? { ok: true, orderId: order.id, status: 'open', approvalUrl: created.approvalUrl } : attached, origin);
      }
      const order = await deps.store.facts(body.orderId);
      if (!order || order.ownerId !== actor.userId) return reply(refused('not-found'), origin);
      if (order.environment !== deps.env) return unavailable(origin);
      if (isTimedCheckout(order.sku)) return reply(await recheckOrder(deps, order, AbortSignal.timeout(20_000),
        { actorId: actor.userId, action: body.action }), origin);
      if (body.action === 'check') return reply(refused('invalid'), origin);
      if (body.action === 'capture') return reply(await capture(deps, order, actor.userId), origin);
      if (!order.providerOrderId) return reply(await deps.store.apply(transition(order, 'cancelled')), origin);
      const remote = await deps.paypal.getOrder(order.providerOrderId);
      return reply(['APPROVED', 'COMPLETED'].includes(remote.status) ? await capture(deps, order, actor.userId)
        : await deps.store.apply(transition(order, 'cancelled')), origin);
    } catch { return unavailable(origin); }
  };
}

const EVENTS = new Set(['CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.COMPLETED', 'PAYMENT.CAPTURE.PENDING', 'PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.DECLINED', 'PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED', 'CUSTOMER.DISPUTE.CREATED']);
function validWebhookHeaders(headers: Headers, deps: Dependencies): boolean {
  const id = headers.get('paypal-transmission-id'), time = headers.get('paypal-transmission-time'), sig = headers.get('paypal-transmission-sig');
  if (!id || id.length > 256 || !time || !sig || sig.length > 8192 || headers.get('paypal-auth-algo') !== 'SHA256withRSA') return false;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(time)) return false;
  const stamp = Date.parse(time), now = Date.now();
  if (!Number.isFinite(stamp) || stamp > now + 300_000 || stamp < now - 4 * 86_400_000) return false;
  try {
    const cert = new URL(headers.get('paypal-cert-url') ?? '');
    if (cert.username || cert.password || cert.hash || cert.href.length > 2048) return false;
    if (deps.env === 'fake') return [deps.paypal.config.apiBase, deps.paypal.config.checkoutOrigin].includes(cert.origin) && cert.protocol === 'http:';
    return cert.protocol === 'https:' && !cert.port && cert.hostname === (deps.env === 'live' ? 'api.paypal.com' : 'api.sandbox.paypal.com');
  } catch { return false; }
}
/** A link supplies a bounded identifier only. It is never a fetch target. */
function linkedCapture(resource: Record<string, unknown>): string | null {
  if (!Array.isArray(resource.links)) return null;
  const up = resource.links.filter(link => record(link) && link.rel === 'up');
  if (up.length !== 1 || !record(up[0]) || typeof up[0].href !== 'string') return null;
  try {
    const url = new URL(up[0].href), match = /^\/v2\/payments\/captures\/([A-Za-z0-9_-]{1,128})$/.exec(url.pathname);
    return match?.[1] ?? null;
  } catch { return null; }
}
/** Thirty verification admissions per minute, continuously refilled; no database or per-sender map. */
export function createVerificationBudget(now: () => number = () => performance.now()): () => number | null {
  let tokens = 30, sampledAt = now();
  return () => {
    const sample = now();
    tokens = Math.min(30, tokens + Math.max(0, sample - sampledAt) / 2000);
    sampledAt = Math.max(sampledAt, sample);
    if (tokens < 1) return Math.ceil((1 - tokens) * 2000);
    tokens -= 1;
    return null;
  };
}
// Shared even if more than one handler is constructed in an isolate. Tests can inject an isolated clock/budget.
const verificationBudget = createVerificationBudget();
export function createWebhookHandler(deps: Dependencies & {
  callbackSecret?: string; nextCallbackSecret?: string; consumeVerification?: () => number | null;
}): (request: Request) => Promise<Response> {
  const consumeVerification = deps.consumeVerification ?? verificationBudget;
  const callbackSecrets = deps.env === 'fake' ? [] : [deps.callbackSecret ?? '', ...(deps.nextCallbackSecret === undefined ? [] : [deps.nextCallbackSecret])];
  if (callbackSecrets.some(secret => !/^[a-f0-9]{64}$/.test(secret))) throw Error('payment-webhook-configuration');
  return async request => {
    if (request.method !== 'POST') return jsonResponse(refused('invalid'), 405, null);
    if (callbackSecrets.length) {
      const callback = /^\?callback=([a-f0-9]{64})$/.exec(new URL(request.url).search);
      if (!callback) return reply(refused('unauthenticated'));
      const matches = await Promise.all(callbackSecrets.map(secret => bearerMatches(secret, `Bearer ${callback[1]}`)));
      if (!matches.some(Boolean)) return reply(refused('unauthenticated'));
    }
    let event: { id: string; event_type: string; resource: Record<string, unknown> };
    let rawEvent: string;
    try {
      rawEvent = await readTextBody(request, 65_536, { preserveBOM: true });
      const value: unknown = JSON.parse(rawEvent);
      if (!record(value) || !identifier(value.id) || typeof value.event_type !== 'string' || !value.event_type || value.event_type.length > 128 || !record(value.resource)) throw Error('event');
      event = value as typeof event;
    } catch { return reply(refused('invalid')); }
    if (!validWebhookHeaders(request.headers, deps)) return reply(refused('invalid'));
    if (!EVENTS.has(event.event_type)) return ignored();
    try {
      if (deps.paypal.config.env !== deps.env) return unavailable();
      const wait = consumeVerification();
      if (wait !== null) return jsonResponse({ ...refused('unavailable'), retryAfterMs: wait }, 503, null);
      // The callback credential admits verification. Only the PayPal signature admits settlement and the SQL budget.
      if (!await deps.paypal.verifyWebhook(request.headers, rawEvent)) return reply(refused('unauthenticated'));
      const retry = await deps.store.consumeWebhookRate('verified');
      if (retry !== null) return reply({ ok: false, code: 'rate-limited', retryAfterMs: retry });
      await ready(deps);
      if (event.event_type === 'CHECKOUT.ORDER.APPROVED') {
        const units = event.resource.purchase_units;
        const id = Array.isArray(units) && units.length === 1 && record(units[0]) ? units[0].custom_id : null;
        if (!isPaymentUuid(id)) return ignored();
        const order = await deps.store.facts(id);
        if (!order || order.environment !== deps.env || order.providerOrderId !== event.resource.id) return ignored();
        const result = isEventSkinSku(order.sku)
          ? await recheckOrder(deps, order, AbortSignal.timeout(20_000), undefined, event)
          : await capture(deps, order, null, event);
        // A provider timeout must invite redelivery as well as the reconciler; don't acknowledge an unrecorded event.
        return result.ok && result.status !== 'capturing' ? jsonResponse({ ok: true }, 200, null) : unavailable();
      }
      let captureId: unknown;
      if (['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'].includes(event.event_type)) captureId = linkedCapture(event.resource);
      else if (event.event_type === 'CUSTOMER.DISPUTE.CREATED') {
        const transactions = event.resource.disputed_transactions;
        captureId = Array.isArray(transactions) && record(transactions[0]) ? transactions[0].seller_transaction_id : null;
      } else captureId = event.resource.id;
      const revocation = ['PAYMENT.CAPTURE.REFUNDED', 'PAYMENT.CAPTURE.REVERSED'].includes(event.event_type);
      if (!identifier(captureId)) return revocation ? unavailable() : ignored();
      const facts = await deps.paypal.getCapture(captureId);
      if (facts.captureId !== captureId) return revocation ? unavailable() : ignored();
      if (!isPaymentUuid(facts.customId)) return ignored();
      const order = await deps.store.facts(facts.customId);
      if (!order) return ignored();
      if (!captureMatchesOrder(facts, order, deps.paypal.config)) {
        if (order.environment !== deps.env || facts.providerOrderId !== order.providerOrderId || (order.captureId !== null && facts.captureId !== order.captureId)) return ignored();
        const result = await recordMismatch(deps, order, facts, event);
        return result.ok ? jsonResponse({ ok: true }, 200, null) : unavailable();
      }
      const outcome = outcomeOf(facts, order, deps.paypal.config, event.event_type);
      // A signed refund is not processed while GET still reports COMPLETED. Invite prompt PayPal redelivery;
      // the independent paid-capture sweep is a fallback, not a reason to acknowledge an unsettled event.
      if (!outcome) return unavailable();
      const result = await deps.store.apply({ ...outcome, ...eventFields(event) });
      return result.ok ? jsonResponse({ ok: true }, 200, null) : unavailable();
    } catch { return unavailable(); }
  };
}

async function recheckOrder(deps: Dependencies, order: PaymentRecord, signal: AbortSignal,
  ownerAction?: { actorId: string; action: 'capture' | 'cancel' | 'check' }, event?: { id: string; event_type: string }): Promise<CheckoutResult> {
  signal.throwIfAborted();
  if (order.environment !== deps.env) throw Error('payment-environment');
  const age = order.createdAtMs === undefined ? null : Date.now() - order.createdAtMs;
  if (order.captureId) {
    const facts = await deps.paypal.getCapture(order.captureId, signal);
    signal.throwIfAborted();
    // A matching paid capture that remains completed needs only the check acknowledgement, not another outcome.
    if (order.status === 'paid' && facts.status === 'COMPLETED' && captureMatchesOrder(facts, order, deps.paypal.config)) return success(order);
    return settleCapture(deps, order, facts, event);
  }
  if (order.status === 'created') {
    if (ownerAction?.action === 'cancel') return deps.store.apply(transition(order, 'cancelled'));
    if (age === null) throw Error('payment-order-age');
    return age > 3600_000 ? deps.store.apply(transition(order, 'cancelled')) : success(order);
  }
  if (!order.providerOrderId) return success(order);
  const remote = await deps.paypal.getOrder(order.providerOrderId, signal);
  signal.throwIfAborted();
  // Re-read the capture from Payments v2 when Orders v2 gives its id; no return URL or event payload supplies facts.
  if (remote.captures.length === 1) {
    const facts = await deps.paypal.getCapture(remote.captures[0].captureId, signal);
    signal.throwIfAborted();
    return settleCapture(deps, order, facts, event);
  }
  if (remote.captures.length > 1) return refused('conflict');
  if (remote.status === 'COMPLETED') return refused('unavailable');
  if (order.status === 'capturing' && ['CREATED', 'PAYER_ACTION_REQUIRED', 'VOIDED'].includes(remote.status)) {
    // The original timed authorization can still settle after close. A status
    // read while that call is in flight must not reopen the payment.
    if (isEventSkinSku(order.sku) && remote.status !== 'VOIDED') return success(order);
    // The original not-approved response may have been lost after SQL marked capturing. Restore through the locked
    // transition, then close an expired/voided unpaid order. A concurrent paid outcome is authoritative at either step.
    const restored = await deps.store.apply(transition(order, 'not-approved'));
    if (!restored.ok || restored.status !== 'open') return restored;
    signal.throwIfAborted();
    return ownerAction?.action === 'cancel' || remote.status === 'VOIDED' || (age !== null && age > 3 * 3600_000)
      ? deps.store.apply(transition(order, 'cancelled')) : restored;
  }
  if (remote.status === 'APPROVED') return capture(deps, order, ownerAction?.actorId ?? null, event, signal);
  if (order.status === 'open') {
    if (ownerAction?.action === 'cancel' || remote.status === 'VOIDED' || (age !== null && age > 3 * 3600_000)) return deps.store.apply(transition(order, 'cancelled'));
    if (age === null) throw Error('payment-order-age');
  }
  return success(order);
}
export function createReconcileHandler(deps: Dependencies & { secret: string; nextSecret?: string }): (request: Request) => Promise<Response> {
  return async request => {
    const [current, next] = await Promise.all([bearerMatches(deps.secret, request.headers.get('Authorization')),
      bearerMatches(deps.nextSecret ?? '', request.headers.get('Authorization'))]);
    if (!current && !next) return reply(refused('unauthenticated'));
    if (request.method !== 'POST') return jsonResponse(refused('invalid'), 405, null);
    let orderId: string | undefined;
    try {
      const body = await readJsonBody(request, 2048);
      if (!record(body) || (Object.keys(body).length !== 0 && (Object.keys(body).length !== 1 || !isPaymentUuid(body.orderId)))) throw Error('body');
      orderId = body.orderId as string | undefined;
    } catch { return reply(refused('invalid')); }
    const deadline = performance.now() + 60_000;
    const run = new AbortController(), timer = setTimeout(() => run.abort(), 60_000);
    try {
      await ready(deps);
      const counts = { checked: 0, changed: 0, failed: 0 };
      let cleanupOk = true;
      try {
        const order = orderId ? await deps.store.facts(orderId) : null;
        // due includes the independent, slowly rotated paid-capture sweep as well as unfinished orders.
        const orders = orderId ? (order ? [order] : []) : (await deps.store.due(20)).slice(0, 20);
        const sweep = (order: PaymentRecord) => order.status === 'paid' || order.status === 'review';
        const unfinished = (order: PaymentRecord) => ['created', 'open', 'capturing', 'pending'].includes(order.status);
        const priority = (order: PaymentRecord) => unfinished(order) ? 0 : sweep(order) ? 2 : 1;
        let swept = 0;
        for (const current of orders.sort((a, b) => priority(a) - priority(b))) {
          if (run.signal.aborted || performance.now() >= deadline) break;
          if (sweep(current) && swept >= 10) continue;
          if (sweep(current)) swept++;
          counts.checked++;
          let failed = false;
          try {
            const result = await recheckOrder(deps, current, run.signal);
            if (!result.ok || result.status === 'capturing') failed = true;
            else if (result.status !== current.status) counts.changed++;
          } catch { failed = true; }
          if (current.environment === deps.env) {
            try {
              // A started sweep may fail at the deadline. Preserve its retry without acknowledging success.
              if (failed && sweep(current)) await deps.store.checkFailed(current.orderId);
              else if (!run.signal.aborted && performance.now() < deadline) await deps.store.checked(current.orderId);
            } catch { failed = true; }
          }
          if (failed) counts.failed++;
        }
      } finally {
        try { await deps.store.cleanup(); } catch { cleanupOk = false; }
      }
      return jsonResponse({ ...counts, cleanupOk }, 200, null);
    } catch { return unavailable(); }
    finally { clearTimeout(timer); }
  };
}

/** Server-only adapter. RPC exceptions are never exposed, and private provider records are never queried over the Data API. */
export function createPaymentStore(client: SupabaseClient): PaymentStore {
  async function rpc<T>(name: string, args?: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    const query = client.rpc(name, args);
    const { data, error } = await (signal ? query.abortSignal(signal) : query);
    if (error) throw Error('payment-store-unavailable');
    return data as T;
  }
  return {
    async settings() {
      const { data, error } = await client.from('payment_settings').select('checkout_enabled,environment').eq('singleton', true).single();
      if (error || !data || typeof data.checkout_enabled !== 'boolean' || !['fake', 'sandbox', 'live'].includes(data.environment)) throw Error('payment-store-unavailable');
      return { checkoutEnabled: data.checkout_enabled, environment: data.environment as PayEnv };
    },
    reserve: (actorId, sku) => rpc('reserve_payment_order', { actor_id: actorId, sku }),
    attach: (orderId, providerOrderId, approvalUrl) => rpc('attach_payment_order', { order_id: orderId, provider_order_id: providerOrderId, approval_url: approvalUrl }),
    async beginCapture(orderId, actorId) {
      const result = await rpc<CaptureStart | { providerOrderId: string; captureKey: string }>('begin_payment_capture', { order_id: orderId, actor_id: actorId });
      // Task 1's successful open -> capturing answer has no status; all subsequent status-only answers are left alone.
      return 'captureKey' in result && !('status' in result) ? { ...result, status: 'capturing' } : result as CaptureStart;
    },
    async facts(orderId) {
      const facts = await rpc<PaymentRecord | null>('payment_order_facts', { order_id: orderId });
      if (!facts) return null;
      // Task 1's OrderFacts intentionally has no timestamps. Read the public order's age server-side for targeted reconciliation.
      const { data, error } = await client.from('payment_orders').select('created_at_ms').eq('id', orderId).single();
      if (error || !data || !Number.isSafeInteger(Number(data.created_at_ms))) throw Error('payment-store-unavailable');
      return { ...facts, createdAtMs: Number(data.created_at_ms) };
    },
    async apply(outcome) {
      const result = await rpc<CheckoutResult>('apply_payment_outcome', { outcome });
      if (!record(result) || typeof result.ok !== 'boolean' || (result.ok && (!ORDER_STATUSES.includes(result.status) || result.orderId !== outcome.orderId))) throw Error('payment-store-unavailable');
      return result;
    },
    due: batch => rpc('payment_orders_due', { batch: Math.min(20, Math.max(1, batch)) }),
    checked: async orderId => { await rpc('mark_payment_checked', { order_id: orderId }); },
    checkFailed: async orderId => { await rpc('mark_payment_check_failed', { order_id: orderId }, AbortSignal.timeout(2_000)); },
    cleanup: () => rpc('cleanup_payment_records'),
    consumeWebhookRate: () => rpc('consume_webhook_rate', { verified: true }),
  };
}
