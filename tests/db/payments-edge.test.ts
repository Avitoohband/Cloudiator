import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { account, admin, creation, directEdge, resetIdentity, sql } from '../fixtures/db.ts';
import { FAKE_PAYER_EMAIL } from '../fixtures/fake-paypal.mjs';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createCheckoutHandler, createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import { makePayPalClient } from '../../supabase/functions/_shared/backend/paypal.ts';
import type { CheckoutRequest, CheckoutResult, OrderStatus, PaymentOutcome, Sku } from '../../supabase/functions/_shared/contracts/payments.ts';

const fakeOrigin = 'http://127.0.0.1:54399';
const gameOrigin = 'http://127.0.0.1:3000';
const merchant = 'FAKEMERCHANT01';
const skus = ['supporter-banner', 'camp-dog', 'bag-slots'] as const;
const day = 86_400_000;
const commands = createDatabase(admin);
const store = createPaymentStore(admin);
const clientSecret = process.env.LOCAL_FAKE_PAYPAL_CLIENT_SECRET;
const reconcileSecret = process.env.LOCAL_PAYMENT_RECONCILE_SECRET;

type Delivery = { status: number; body: unknown };
type FakeRequest = { method: string; path: string; requestId: string | null };
type OpenOrder = { orderId: string; approvalUrl: string; providerOrderId: string };

async function fakeJson<T>(path: string, body?: object): Promise<T> {
  const result = await fetch(fakeOrigin + path, { redirect: 'error', signal: AbortSignal.timeout(15_000), ...(body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {}) });
  if (!result.ok) throw Error(`Fake PayPal ${path} returned ${result.status}`);
  return await result.json() as T;
}
const control = <T = { ok: boolean }>(input: object) => fakeJson<T>('/__test/control', input);
const requests = () => fakeJson<FakeRequest[]>('/__test/requests');
const webhook = (input: object) => control<Delivery>(input);
const fakePayPalClient = () => makePayPalClient({ env: 'fake', apiBase: fakeOrigin, checkoutOrigin: fakeOrigin, returnOrigin: gameOrigin,
  clientId: 'fake-client', clientSecret: clientSecret!, webhookId: 'fake-webhook', merchantId: merchant }, fetch);

async function fighter() {
  const owner = await account();
  const created = await commands.createGladiator({ userId: owner.id }, creation(`Pay ${randomUUID().slice(0, 8)}`));
  if (!created.ok) throw Error(`Gladiator creation refused: ${created.code}`);
  return { ...owner, gid: created.value.gladiatorId };
}

function checkout(token: string, request: CheckoutRequest): Delivery & { body: CheckoutResult } {
  return directEdge(token, request, gameOrigin, 'payment-checkout');
}
function opened(token: string, sku: Sku): OpenOrder {
  const { status, body } = checkout(token, { action: 'create', sku });
  if (status !== 200 || !body.ok || body.status !== 'open' || !body.approvalUrl) {
    throw Error(`Checkout did not open (${status}, ${body.ok ? body.status : body.code})`);
  }
  const link = new URL(body.approvalUrl);
  const providerOrderId = link.searchParams.get('token');
  if (link.origin !== fakeOrigin || !providerOrderId) throw Error('Checkout did not return a fake PayPal approval URL');
  return { orderId: body.orderId, approvalUrl: body.approvalUrl, providerOrderId };
}
async function returnFromFake(order: OpenOrder, action: 'approve' | 'cancel') {
  const link = new URL(order.approvalUrl);
  link.searchParams.set('action', action);
  const response = await fetch(link, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });
  expect(response.status).toBe(302);
  const returned = new URL(response.headers.get('Location')!);
  expect(returned.origin).toBe(gameOrigin);
  expect(returned.searchParams.get('supporter')).toBe(action === 'approve' ? 'return' : 'cancel');
  expect(returned.searchParams.get('order')).toBe(order.orderId);
  expect(returned.searchParams.get('token')).toBe(order.providerOrderId);
  return { action: action === 'approve' ? 'capture' : 'cancel', orderId: order.orderId } as const;
}
const result = (order: OpenOrder, status: OrderStatus) => ({ status: 200, body: { ok: true, orderId: order.orderId, status } });
const grants = (order: OpenOrder) => sql`select sku, source, slot, status, revoke_reason from public.entitlements where order_id=${order.orderId}`;
const activeGrant = (sku: Sku) => ({ sku, source: 'paypal', slot: 1, status: 'active', revoke_reason: null });
const orderRow = async (order: OpenOrder) => (await sql`select o.status, p.capture_id, p.capture_key, p.checked_at_ms
  from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id where o.id=${order.orderId}`)[0];
async function captureId(order: OpenOrder): Promise<string> {
  const id = (await orderRow(order)).capture_id;
  if (typeof id !== 'string') throw Error('SQL did not bind a provider capture');
  return id;
}
const state = async (order: OpenOrder) => (await sql`select
  (select to_jsonb(o) from public.payment_orders o where o.id=${order.orderId}) as order_row,
  (select to_jsonb(p) from private.payment_provider_orders p where p.order_id=${order.orderId}) as provider_row,
  (select coalesce(jsonb_agg(to_jsonb(e) order by e.event_id), '[]') from private.payment_events e where e.order_id=${order.orderId}) as events,
  (select coalesce(jsonb_agg(to_jsonb(r) order by r.capture_id), '[]') from private.payment_reversals r) as reversals,
  (select count(*)::int from private.webhook_attempts) as webhook_attempts`)[0];
const age = (order: OpenOrder, ms: number) => sql`update public.payment_orders
  set created_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint-${ms},
      updated_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint-${ms}
  where id=${order.orderId}`;
const reconcile = (body: object = {}) => directEdge(reconcileSecret!, body, gameOrigin, 'payment-reconcile');

// Opt in via the selected Edge env so a routine DB gate need not run the fake provider.
describe.skipIf(process.env.LOCAL_FAKE_PAYPAL !== 'true')('payments on the local stack with fake PayPal (SQL36 section 7)', () => {
  let settings: { checkout_enabled: boolean; environment: string } | undefined;
  const logStart = new Date().toISOString();

  beforeAll(async () => {
    if (!clientSecret || !reconcileSecret) throw Error('Task 8 requires the generated fake Edge env and both local payment test secrets');
    expect(await fakeJson('/health')).toEqual({ ok: true });
    const [{ configured }] = await sql`select exists (select 1 from vault.secrets
      where name in ('payment_reconcile_url', 'payment_reconcile_secret')) as configured`;
    if (configured) throw Error('Task 8 needs unconfigured local reconcile Vault entries');
    [settings] = await sql<{ checkout_enabled: boolean; environment: string }[]>`
      select checkout_enabled, environment from public.payment_settings where singleton`;
    await sql`update public.payment_settings set checkout_enabled=true, environment='fake' where singleton`;
  });
  beforeEach(async () => {
    await control({ action: 'scenario', value: 'completed' });
    await resetIdentity();
    await sql`update public.payment_settings set checkout_enabled=true, environment='fake' where singleton`;
  });
  afterAll(async () => {
    try {
      if (settings) await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled}, environment=${settings.environment} where singleton`;
    } finally { await sql.end(); }
  });

  it.each(skus)('buys %s: create, approve on the fake, capture, one entitlement', async sku => {
    const buyer = await fighter(), order = opened(buyer.token, sku);
    const action = await returnFromFake(order, 'approve');
    expect(checkout(buyer.token, action)).toMatchObject(result(order, 'paid'));
    expect((await orderRow(order)).status).toBe('paid');
    expect(await grants(order)).toEqual([activeGrant(sku)]);
  });

  it('captures once when the return is sent twice', async () => {
    const buyer = await fighter(), order = opened(buyer.token, 'bag-slots');
    const action = await returnFromFake(order, 'approve');
    expect(checkout(buyer.token, action)).toMatchObject(result(order, 'paid'));
    expect(checkout(buyer.token, action)).toMatchObject(result(order, 'paid'));
    expect((await requests()).filter(call => call.method === 'POST' && call.path === `/v2/checkout/orders/${order.providerOrderId}/capture`))
      .toEqual([{ method: 'POST', path: `/v2/checkout/orders/${order.providerOrderId}/capture`, requestId: (await orderRow(order)).capture_key }]);
    expect(await grants(order)).toEqual([activeGrant('bag-slots')]);
  });

  it('captures an approved order the buyer never returned from, on the next reconcile run', async () => {
    const buyer = await fighter(), open = opened(buyer.token, 'camp-dog'), interrupted = opened(buyer.token, 'bag-slots');
    await returnFromFake(open, 'approve');
    await returnFromFake(interrupted, 'approve');
    // Simulate a caller interrupted after acquiring the persistent key and before sending it to PayPal.
    expect(await store.beginCapture(interrupted.orderId, buyer.id)).toMatchObject({ status: 'capturing' });
    for (const order of [open, interrupted]) {
      await age(order, 11 * 60_000);
      expect((await orderRow(order)).checked_at_ms).toBeNull();
    }
    expect(reconcile()).toMatchObject({ status: 200, body: { checked: 2, changed: 2, failed: 0, cleanupOk: true } });
    expect(await grants(open)).toEqual([activeGrant('camp-dog')]);
    expect(await grants(interrupted)).toEqual([activeGrant('bag-slots')]);
    const providerCalls = await requests();
    for (const order of [open, interrupted]) {
      const row = await orderRow(order);
      expect(providerCalls.filter(call => call.path === `/v2/checkout/orders/${order.providerOrderId}/capture`).map(call => call.requestId))
        .toEqual([row.capture_key]);
      expect(Number(row.checked_at_ms)).toBeGreaterThan(0);
    }
  });

  it.each(['buyer return', 'reconcile'] as const)('cancels a reopened order for a coupon-owned cosmetic on %s before capture', async route => {
    const buyer = await fighter(), order = opened(buyer.token, 'camp-dog');
    const [{ code }] = await sql<{ code: string }[]>`select code from private.create_coupon(null,'camp-dog',1,
      floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Payment regression fixture')`;
    const paypal = fakePayPalClient();
    const capturePosts = async () => (await requests()).filter(call =>
      call.method === 'POST' && call.path === `/v2/checkout/orders/${order.providerOrderId}/capture`);
    const attempt = createCheckoutHandler({ env: 'fake', store, allowedOrigins: [gameOrigin],
      verifyActor: async () => ({ userId: buyer.id }), consumeRate: async () => null,
      paypal: { ...paypal, async captureOrder(providerOrderId, captureKey, signal) {
        // Let the buyer claim the cosmetic after the checkout obtains its key and before the first provider call.
        expect((await orderRow(order)).status).toBe('capturing');
        const redeemed = await commands.redeemCoupon({ userId: buyer.id }, { kind: 'redeem-coupon', operationId: randomUUID(), code });
        expect(redeemed).toMatchObject({ ok: true, value: { sku: 'camp-dog' } });
        const outcome = await paypal.captureOrder(providerOrderId, captureKey, signal);
        expect(outcome).toBe('not-approved');
        return outcome;
      } },
    });
    // The in-process verifier is stubbed, but pre-Auth admission still requires the buyer's bearer.
    const beforeApproval = await attempt(new Request(gameOrigin, { method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: gameOrigin, Authorization: `Bearer ${buyer.token}` },
      body: JSON.stringify({ action: 'capture', orderId: order.orderId }) }));
    expect({ status: beforeApproval.status, body: await beforeApproval.json() }).toEqual(result(order, 'open'));
    expect(await capturePosts()).toHaveLength(1);

    const action = await returnFromFake(order, 'approve');
    if (route === 'buyer return') expect(checkout(buyer.token, action)).toMatchObject(result(order, 'cancelled'));
    else expect(reconcile({ orderId: order.orderId })).toMatchObject({ status: 200, body: { checked: 1, changed: 1, failed: 0 } });

    expect(await orderRow(order)).toMatchObject({ status: 'cancelled', capture_id: null });
    expect(await capturePosts()).toHaveLength(1);
    expect(await grants(order)).toEqual([]);
    expect(await sql`select sku,source,status from public.entitlements where owner_id=${buyer.id}`)
      .toEqual([{ sku: 'camp-dog', source: 'coupon', status: 'active' }]);
  });

  it.each([{ active: 2, status: 'paid', captures: 1 }, { active: 3, status: 'cancelled', captures: 0 }] as const)(
    'settles an approved bag-slot order as $status with $active active slots', async ({ active, status, captures }) => {
      const buyer = await fighter(), order = opened(buyer.token, 'bag-slots');
      // Establish the active grants after reservation so the test independently exercises the capture-time check.
      await sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
        select ${buyer.id},'bag-slots',slot,'renown',floor(extract(epoch from clock_timestamp())*1000)::bigint
        from generate_series(1,${active}::int) slot`;
      const action = await returnFromFake(order, 'approve');
      expect(checkout(buyer.token, action)).toMatchObject(result(order, status));
      expect((await orderRow(order)).status).toBe(status);
      expect((await requests()).filter(call => call.path === `/v2/checkout/orders/${order.providerOrderId}/capture`)).toHaveLength(captures);
      expect(await grants(order)).toEqual(captures === 1 ? [{ ...activeGrant('bag-slots'), slot: 3 }] : []);
    },
  );

  it('still captures and grants an open order after checkout is paused; a new create is paused', async () => {
    const buyer = await fighter(), order = opened(buyer.token, 'camp-dog');
    const action = await returnFromFake(order, 'approve');
    await sql`update public.payment_settings set checkout_enabled=false where singleton`;
    const before = await requests();
    expect(checkout(buyer.token, { action: 'create', sku: 'supporter-banner' })).toMatchObject({ status: 409, body: { ok: false, code: 'paused' } });
    expect(await requests()).toEqual(before);
    expect(checkout(buyer.token, action)).toMatchObject(result(order, 'paid'));
    expect(await grants(order)).toEqual([activeGrant('camp-dog')]);
  });

  it('settles pending by webhook, declined as failed and a cancel return as cancelled', async () => {
    const buyer = await fighter(), pending = opened(buyer.token, 'bag-slots');
    const action = await returnFromFake(pending, 'approve');
    expect(await control({ action: 'scenario', value: 'pending' })).toEqual({ ok: true });
    expect(checkout(buyer.token, action)).toMatchObject(result(pending, 'pending'));
    expect(await grants(pending)).toEqual([]);
    expect(await webhook({ action: 'complete', captureId: await captureId(pending) })).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(pending)).status).toBe('paid');
    expect(await grants(pending)).toEqual([activeGrant('bag-slots')]);

    const declined = opened(buyer.token, 'camp-dog');
    const declinedAction = await returnFromFake(declined, 'approve');
    expect(await control({ action: 'scenario', value: 'declined' })).toEqual({ ok: true });
    expect(checkout(buyer.token, declinedAction)).toMatchObject(result(declined, 'failed'));
    expect((await orderRow(declined)).status).toBe('failed');
    expect(await grants(declined)).toEqual([]);

    const cancelled = opened(buyer.token, 'supporter-banner');
    expect(checkout(buyer.token, await returnFromFake(cancelled, 'cancel'))).toMatchObject(result(cancelled, 'cancelled'));
    expect((await orderRow(cancelled)).status).toBe('cancelled');
    expect(await grants(cancelled)).toEqual([]);
  });

  it('revokes after a refund webhook, also when the refund came before the capture', async () => {
    const buyer = await fighter(), banner = opened(buyer.token, 'supporter-banner');
    expect(checkout(buyer.token, await returnFromFake(banner, 'approve'))).toMatchObject(result(banner, 'paid'));
    await sql`update public.gladiators set look_banner='supporter' where id=${buyer.gid}`;
    expect(await webhook({ action: 'refund', captureId: await captureId(banner) })).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(banner)).status).toBe('refunded');
    expect(await grants(banner)).toEqual([{ ...activeGrant('supporter-banner'), status: 'revoked', revoke_reason: 'refund' }]);
    expect((await sql`select look_banner from public.gladiators where id=${buyer.gid}`)[0].look_banner).toBe('none');

    // PayPal captured, the Edge never got that answer, and the refund webhook arrives ahead of local completion.
    const dog = opened(buyer.token, 'camp-dog');
    await returnFromFake(dog, 'approve');
    const start = await store.beginCapture(dog.orderId, buyer.id);
    if ('ok' in start || !start.captureKey) throw Error('SQL did not hand out a capture key');
    const paypal = fakePayPalClient();
    const captured = await paypal.captureOrder(dog.providerOrderId, start.captureKey);
    if (typeof captured !== 'object' || captured.status !== 'COMPLETED') throw Error('Fake did not capture the approved order');
    expect(await webhook({ action: 'refund', captureId: captured.captureId })).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(dog)).status).toBe('refunded');
    expect(await webhook({ action: 'complete', captureId: captured.captureId })).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(dog)).status).toBe('refunded');
    expect(await grants(dog)).toEqual([]);
  });

  it('refuses a bad signature with 401 and no write, and wrong payee or amount with no grant', async () => {
    const buyer = await fighter(), banner = opened(buyer.token, 'supporter-banner');
    const pendingAction = await returnFromFake(banner, 'approve');
    await control({ action: 'scenario', value: 'pending' });
    expect(checkout(buyer.token, pendingAction)).toMatchObject(result(banner, 'pending'));
    const firstCapture = await captureId(banner), before = await state(banner);
    expect(await webhook({ action: 'send', eventType: 'PAYMENT.CAPTURE.COMPLETED', resource: { id: firstCapture }, badSignature: true }))
      .toEqual({ status: 401, body: { ok: false, code: 'unauthenticated' } });
    expect(await state(banner)).toEqual(before);
    expect(await grants(banner)).toEqual([]);
    await control({ action: 'patch-capture', captureId: firstCapture, merchantId: 'WRONGMERCHANT' });
    expect(await webhook({ action: 'complete', captureId: firstCapture })).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(banner)).status).toBe('review');
    expect(await grants(banner)).toEqual([]);

    const dog = opened(buyer.token, 'camp-dog'), dogAction = await returnFromFake(dog, 'approve');
    await control({ action: 'scenario', value: 'pending' });
    expect(checkout(buyer.token, dogAction)).toMatchObject(result(dog, 'pending'));
    const wrongAmount = await captureId(dog);
    await control({ action: 'patch-capture', captureId: wrongAmount, amount: '0.01' });
    expect(await webhook({ action: 'complete', captureId: wrongAmount })).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(dog)).status).toBe('review');
    expect(await grants(dog)).toEqual([]);
  });

  it("answers not-found for another account's order without calling PayPal", async () => {
    const [buyer, other] = await Promise.all([fighter(), fighter()]);
    const order = opened(buyer.token, 'camp-dog'), action = await returnFromFake(order, 'approve');
    const before = await requests();
    expect(checkout(other.token, action)).toMatchObject({ status: 404, body: { ok: false, code: 'not-found' } });
    expect(await requests()).toEqual(before);
    expect((await orderRow(order)).status).toBe('open');
    expect(await grants(order)).toEqual([]);
  });

  it('answers 429 after 120 webhook verifications in a minute', async () => {
    await sql`truncate private.webhook_attempts`;
    try {
      // Drive the shared SQL budget directly to 119: the independent per-isolate verification limiter accepts
      // 30/minute plus a 30-request burst, so a single Edge isolate cannot supply the whole shared budget.
      const seeded = await sql.begin(async tx => {
        await tx`set local role service_role`;
        const [row] = await tx`select count(*) filter (where retry is not null)::int as blocked
          from (select public.consume_webhook_rate(true) as retry from generate_series(1,119)) attempts`;
        return row.blocked;
      });
      expect(seeded).toBe(0);
      const delivery = { action: 'send', eventType: 'CHECKOUT.ORDER.APPROVED', resource: {} };
      expect(await webhook({ ...delivery, badSignature: true })).toEqual({ status: 401, body: { ok: false, code: 'unauthenticated' } });
      expect(await webhook(delivery)).toEqual({ status: 200, body: { ok: true, ignored: true } });
      expect(await webhook(delivery)).toMatchObject({ status: 429, body: { ok: false, code: 'rate-limited', retryAfterMs: expect.any(Number) } });
    } finally { await sql`truncate private.webhook_attempts`; }
  });

  it('keeps the client secret and buyer data out of the Edge logs', async () => {
    const buyer = await fighter(), order = opened(buyer.token, 'camp-dog');
    const action = await returnFromFake(order, 'approve');
    const capture = checkout(buyer.token, action);
    expect(capture).toMatchObject(result(order, 'paid'));
    expect(JSON.stringify(capture.body).includes(FAKE_PAYER_EMAIL)).toBe(false);
    const log = spawnSync('docker', ['logs', '--since', logStart, 'supabase_edge_runtime_Cloudiator'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024, timeout: 10_000 });
    if (log.status !== 0) throw Error('Could not read scoped local Edge logs');
    const output = log.stdout + log.stderr;
    const credentials = [clientSecret!, Buffer.from(`fake-client:${clientSecret}`).toString('base64'), FAKE_PAYER_EMAIL];
    // Only a boolean reaches Vitest's output. Never attach captured logs or scan strings to the assertion.
    expect(credentials.some(secret => output.includes(secret)), 'Edge logs contain a fake PayPal credential or payer email').toBe(false);
  });

  it('dispatches nothing while Vault is unconfigured', async () => {
    const [{ result: dispatch }] = await sql`select private.dispatch_payment_reconcile() as result`;
    expect(dispatch).toEqual({ ok: true, dispatched: 0, reason: 'unconfigured' });
  });

  it('settles redelivery of a refund whose same event id previously recorded a conflict', async () => {
    const buyer = await fighter(), order = opened(buyer.token, 'camp-dog');
    expect(checkout(buyer.token, await returnFromFake(order, 'approve'))).toMatchObject(result(order, 'paid'));
    const id = await captureId(order), eventId = randomUUID();
    const eventType = 'PAYMENT.CAPTURE.REFUNDED';
    const resource = { links: [{ rel: 'up', href: `${fakeOrigin}/v2/payments/captures/${id}` }] };
    const delivery = { action: 'send', eventType, resource, rawBody: JSON.stringify({ id: eventId, event_type: eventType, resource }) };
    await control({ action: 'refund', captureId: id, deliver: false });
    await control({ action: 'patch-capture', captureId: id, merchantId: 'WRONGMERCHANT' });
    expect(await webhook(delivery)).toEqual({ status: 503, body: { ok: false, code: 'unavailable' } });
    expect((await orderRow(order)).status).toBe('paid');
    expect(await grants(order)).toEqual([activeGrant('camp-dog')]);

    await control({ action: 'patch-capture', captureId: id, merchantId: merchant });
    expect(await webhook(delivery)).toEqual({ status: 200, body: { ok: true } });
    expect((await orderRow(order)).status).toBe('refunded');
    expect(await grants(order)).toEqual([{ ...activeGrant('camp-dog'), status: 'revoked', revoke_reason: 'refund' }]);
  });

  it('settles the same id after an in-flight mismatch lost its race to a grant and became audit-only', async () => {
    const buyer = await fighter(), order = opened(buyer.token, 'supporter-banner');
    expect(checkout(buyer.token, await returnFromFake(order, 'approve'))).toMatchObject(result(order, 'paid'));
    // The stale Edge observation requested mismatch. SQL's account lock now finds the paid grant.
    const outcome: PaymentOutcome = { orderId: order.orderId, providerOrderId: order.providerOrderId, captureId: await captureId(order),
      environment: 'fake', eventId: randomUUID(), eventType: 'PAYMENT.CAPTURE.REFUNDED', kind: 'mismatch', amountMinor: 1, currency: 'USD' };
    expect(await store.apply(outcome)).toEqual(result(order, 'paid').body);
    expect(await grants(order)).toEqual([activeGrant('supporter-banner')]);
    expect(await store.apply({ ...outcome, kind: 'full-refund', amountMinor: 299 })).toEqual(result(order, 'refunded').body);
    expect(await grants(order)).toEqual([{ ...activeGrant('supporter-banner'), status: 'revoked', revoke_reason: 'refund' }]);
  });

  it('bounds due rows to the active environment, returns stored keys, and rotates only acknowledged rows', async () => {
    const batchSize = 20;
    const owners = await Promise.all(Array.from({ length: 8 }, () => account()));
    const seeded = await sql<{ id: string; environment: string; created_at_ms: string }[]>`
      insert into public.payment_orders (id, owner_id, sku, amount_minor, currency, environment, status, created_at_ms, updated_at_ms)
      select gen_random_uuid(), o.owner_id, p.sku, p.amount_minor, p.currency,
        case when o.owner_number=8 then 'sandbox' else 'fake' end, 'created', t.stamp, t.stamp
      from unnest(${sql.array(owners.map(owner => owner.id))}::uuid[]) with ordinality as o(owner_id, owner_number)
      cross join public.paid_catalog p
      cross join lateral (select floor(extract(epoch from statement_timestamp())*1000)::bigint - 660000 - (10*o.owner_number + p.sort)*1000 as stamp) t
      where p.sku=any(${sql.array([...skus])}::text[]) and (o.owner_number<8 or p.sku='camp-dog')
      returning id, environment, created_at_ms`;
    const keys = await sql<{ order_id: string; capture_key: string }[]>`
      insert into private.payment_provider_orders (order_id, environment, create_key, capture_key)
      select id, environment, gen_random_uuid(), gen_random_uuid() from public.payment_orders
      where id=any(${sql.array(seeded.map(order => order.id))}::uuid[])
      returning order_id, capture_key`;
    const expected = seeded.filter(order => order.environment === 'fake').sort((a, b) => Number(a.created_at_ms) - Number(b.created_at_ms));
    expect(expected).toHaveLength(batchSize + 1);
    const [{ due }] = await sql`select public.payment_orders_due(999) as due`;
    const firstPage = expected.slice(0, batchSize);
    expect(due.map((row: { orderId: string }) => row.orderId)).toEqual(firstPage.map(row => row.id));
    for (const [index, row] of firstPage.entries()) {
      expect(due[index]).toMatchObject({ environment: 'fake', createdAtMs: Number(row.created_at_ms), captureKey: keys.find(key => key.order_id === row.id)?.capture_key });
    }
    expect(await sql`select order_id from private.payment_provider_orders where checked_at_ms is not null`).toEqual([]);
    await store.checked(firstPage[0].id);
    expect((await store.due(batchSize)).map(row => row.orderId)).toEqual(expected.slice(1, batchSize + 1).map(row => row.id));
    expect(await sql`select order_id from private.payment_provider_orders where checked_at_ms is not null`).toEqual([{ order_id: firstPage[0].id }]);

    const paidIds: string[] = [];
    await sql.begin(async tx => {
      for (let index = 0; index < 11; index++) {
        const id = randomUUID(), stamp = Date.now() - day - 60_000 + index * 1000;
        paidIds.push(id);
        await tx`insert into public.payment_orders (id, owner_id, sku, amount_minor, currency, environment, status, created_at_ms, updated_at_ms)
          values (${id}, ${owners[7].id}, 'bag-slots', 199, 'USD', 'fake', 'created', ${stamp}, ${stamp})`;
        await tx`update public.payment_orders set status='paid', paid_at_ms=${stamp} where id=${id}`;
        await tx`insert into private.payment_provider_orders (order_id, environment, create_key, capture_key, provider_order_id, capture_id)
          values (${id}, 'fake', gen_random_uuid(), gen_random_uuid(), ${'ORDER' + id}, ${'CAPTURE' + id})`;
      }
    });
    const dueWithSweep = await store.due(batchSize);
    expect(dueWithSweep.map(order => order.orderId)).toEqual([...paidIds.slice(0, 10), ...expected.slice(1, 11).map(order => order.id)]);
    await store.checked(paidIds[0]);
    expect((await store.due(batchSize)).filter(order => order.status === 'paid').map(order => order.orderId)).toEqual(paidIds.slice(1));
  });

  it('finds a recent paid order refund on the slow sweep without its webhook and leaves older orders alone', async () => {
    const buyer = await fighter(), recent = opened(buyer.token, 'bag-slots'), old = opened(buyer.token, 'camp-dog');
    expect(checkout(buyer.token, await returnFromFake(recent, 'approve'))).toMatchObject(result(recent, 'paid'));
    expect(checkout(buyer.token, await returnFromFake(old, 'approve'))).toMatchObject(result(old, 'paid'));
    await control({ action: 'refund', captureId: await captureId(recent), deliver: false });
    await control({ action: 'refund', captureId: await captureId(old), deliver: false });
    await age(recent, 2 * day);
    await age(old, 181 * day);
    expect(reconcile()).toMatchObject({ status: 200, body: { checked: 1, changed: 1, failed: 0, cleanupOk: true } });
    expect((await orderRow(recent)).status).toBe('refunded');
    expect(await grants(recent)).toEqual([{ ...activeGrant('bag-slots'), status: 'revoked', revoke_reason: 'refund' }]);
    expect((await orderRow(old)).status).toBe('paid');
    expect((await orderRow(old)).checked_at_ms).toBeNull();
  });

  it('retries a failed paid sweep across the cutoff and clears the retry after revoking the grant', async () => {
    const buyer = await fighter();
    const order = opened(buyer.token, 'camp-dog');
    expect(checkout(buyer.token, await returnFromFake(order, 'approve'))).toMatchObject(result(order, 'paid'));
    await control({ action: 'refund', captureId: await captureId(order), deliver: false });
    await age(order, 179 * day);
    expect((await store.due(20)).map(row => row.orderId)).toContain(order.orderId);
    await store.checkFailed(order.orderId);
    const [failed] = await sql`select checked_at_ms, sweep_retry_at_ms > floor(extract(epoch from clock_timestamp()) * 1000) as waiting
      from private.payment_provider_orders where order_id=${order.orderId}`;
    expect(failed).toEqual({ checked_at_ms: null, waiting: true });
    expect((await store.due(20)).map(row => row.orderId)).not.toContain(order.orderId);

    await age(order, 181 * day);
    await sql`update private.payment_provider_orders set sweep_retry_at_ms=0 where order_id=${order.orderId}`;
    expect((await store.due(20)).map(row => row.orderId)).toContain(order.orderId);
    expect(reconcile()).toMatchObject({ status: 200, body: { checked: 1, changed: 1, failed: 0, cleanupOk: true } });
    expect(await grants(order)).toEqual([{ ...activeGrant('camp-dog'), status: 'revoked', revoke_reason: 'refund' }]);
    const [retried] = await sql`select checked_at_ms is not null as checked, sweep_retry_at_ms
      from private.payment_provider_orders where order_id=${order.orderId}`;
    expect(retried).toEqual({ checked: true, sweep_retry_at_ms: null });
  });

  it('purges only bounded expired records and rejects unsafe direct order inserts and deletes', async () => {
    const buyer = await fighter(), expired = opened(buyer.token, 'camp-dog');
    expect(checkout(buyer.token, await returnFromFake(expired, 'cancel'))).toMatchObject(result(expired, 'cancelled'));
    const fresh = opened(buyer.token, 'camp-dog');
    expect(checkout(buyer.token, await returnFromFake(fresh, 'cancel'))).toMatchObject(result(fresh, 'cancelled'));
    const paid = opened(buyer.token, 'supporter-banner');
    expect(checkout(buyer.token, await returnFromFake(paid, 'approve'))).toMatchObject(result(paid, 'paid'));
    const failed = opened(buyer.token, 'bag-slots'), failedAction = await returnFromFake(failed, 'approve');
    await control({ action: 'scenario', value: 'declined' });
    expect(checkout(buyer.token, failedAction)).toMatchObject(result(failed, 'failed'));
    await age(expired, 91 * day);
    await age(failed, 91 * day);
    await age(paid, 8 * 365 * day);
    await expect(sql`delete from public.payment_orders where id=${fresh.orderId}`).rejects.toThrow();
    await expect(sql`delete from public.payment_orders where id=${paid.orderId}`).rejects.toThrow();
    await expect(sql`insert into public.payment_orders (id, owner_id, sku, amount_minor, currency, environment, status, created_at_ms, updated_at_ms, paid_at_ms)
      values (gen_random_uuid(), ${buyer.id}, 'bag-slots', 199, 'USD', 'fake', 'paid', 1, 1, 1)`).rejects.toThrow();
    const now = Date.now(), eventId = randomUUID(), reversalId = randomUUID();
    await sql`insert into private.payment_events (environment, event_id, event_type, order_id, received_at_ms)
      select 'fake', n::text, 'PAYMENT.CAPTURE.COMPLETED', ${paid.orderId}::uuid, ${now - 181 * day}::bigint + n from generate_series(1,501) n
      union all select 'fake', ${eventId}, 'PAYMENT.CAPTURE.COMPLETED', ${paid.orderId}::uuid, ${now}::bigint`;
    await sql`insert into private.payment_reversals (environment, capture_id, kind, recorded_at_ms)
      values ('fake', ${reversalId}, 'full-refund', ${now - 8 * 365 * day})`;
    expect(await store.cleanup()).toMatchObject({ eventsDeleted: 500, ordersDeleted: 2 });
    expect(await sql`select event_id from private.payment_events order by received_at_ms`).toEqual([{ event_id: '501' }, { event_id: eventId }]);
    expect(await sql`select capture_id from private.payment_reversals`).toEqual([{ capture_id: reversalId }]);
    expect(await orderRow(expired)).toBeUndefined();
    expect(await orderRow(failed)).toBeUndefined();
    expect((await orderRow(fresh)).status).toBe('cancelled');
    expect(await grants(paid)).toEqual([activeGrant('supporter-banner')]);
  });
});
