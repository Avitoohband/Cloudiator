import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous, resetIdentity, creation } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { CheckoutResult, OutcomeKind, PaymentOutcome } from '../../supabase/functions/_shared/contracts/payments.ts';
import { readSupporterShop } from '../../src/lib/api/payments';

// 2.0 payments, SQL36 section 1 (supabase/sql/36-payments.sql, plan Task 1): the server-owned price list (public.paid_catalog), the
// checkout switch and environment (public.payment_settings), one order per purchase (public.payment_orders, its price frozen at
// reservation) with its PayPal record (private.payment_provider_orders: provider order and capture ids, the stable create and capture
// keys), the verified events and early refunds (private.payment_events, private.payment_reversals), and the entitlement ledger
// (public.entitlements). The order functions are the merged payment Edge functions' store (backend/payments.ts createPaymentStore),
// called here through that adapter over the service-role Data API, exactly as the Edge calls them.
// SQL36 section 2 (plan Task 2): the one settlement transition public.apply_payment_outcome (the store's apply), with the plan's
// transition table, the early-refund ruling (review Medium 2), the merged Edge's mismatch and conflict kinds, and the order guards
// and checks carried from the Task 1 review.
const commands = createDatabase(admin);
const store = createPaymentStore(admin);
const HOUR = 3_600_000;
const approval = (providerOrderId: string) => `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`;
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::bigint as now`)[0].now);
const rpc = async (name: string, args: Record<string, unknown>) => {
  const { data, error } = await admin.rpc(name, args);
  return { data, error };
};
type Reserved = Extract<Awaited<ReturnType<typeof store.reserve>>, { ok: true }>['order'];
async function reserved(actorId: string, sku: 'supporter-banner' | 'camp-dog' | 'bag-slots'): Promise<Reserved> {
  const result = await store.reserve(actorId, sku);
  if (!result.ok) throw Error(`reservation refused: ${result.code}`);
  return result.order;
}
/** An order reserved and attached to a PayPal order (open), as the checkout's create step leaves it. */
async function opened(actorId: string, sku: 'supporter-banner' | 'camp-dog' | 'bag-slots', providerOrderId = `ORDER${randomUUID().slice(0, 8)}`) {
  const order = await reserved(actorId, sku);
  expect(await store.attach(order.id, providerOrderId, approval(providerOrderId))).toEqual({ ok: true });
  return { ...order, status: 'open' as const, providerOrderId, approvalUrl: approval(providerOrderId) };
}
async function fighter() {
  const owner = await account();
  const created = await commands.createGladiator({ userId: owner.id }, creation('Pay ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error('creation failed');
  return { ...owner, gid: created.value.gladiatorId };
}
/** Operator SQL: the order created (and last updated) `ms` ago by database time. */
async function age(orderId: string, ms: number) {
  const now = await dbNow();
  await sql`update public.payment_orders set created_at_ms=${now - ms},updated_at_ms=${now - ms} where id=${orderId}`;
}
/** Every payment row and every gladiator's looks, for "writes nothing". */
async function paymentRows() {
  const [row] = await sql`select
    (select coalesce(jsonb_agg(to_jsonb(o) order by o.id), '[]') from public.payment_orders o) as orders,
    (select coalesce(jsonb_agg(to_jsonb(p) order by p.order_id), '[]') from private.payment_provider_orders p) as providers,
    (select coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]') from public.entitlements e) as entitlements,
    (select coalesce(jsonb_agg(to_jsonb(v) order by v.environment, v.event_id), '[]') from private.payment_events v) as events,
    (select coalesce(jsonb_agg(to_jsonb(r) order by r.environment, r.capture_id), '[]') from private.payment_reversals r) as reversals,
    (select coalesce(jsonb_agg(jsonb_build_object('id',g.id,'look_banner',g.look_banner,'look_pet',g.look_pet) order by g.id), '[]')
      from public.gladiators g) as looks`;
  return row;
}
type Payable = { id: string; providerOrderId: string | null; amountMinor: number };
/** An outcome exactly as the payment Edge functions send it (contracts/payments.ts PaymentOutcome, from backend/payments.ts transition
 * and paypal.ts outcomeOf): the order's environment and PayPal order; no capture, event, amount or currency unless given. */
const outcome = (order: Payable, kind: OutcomeKind, more: Partial<PaymentOutcome> = {}): PaymentOutcome => ({ environment: 'fake',
  orderId: order.id, providerOrderId: order.providerOrderId, captureId: null, eventId: null, eventType: null, kind, amountMinor: null,
  currency: null, ...more });
/** PayPal's own facts about the order's capture (outcomeOf): the capture id and the order's frozen amount and currency. */
const fact = (order: Payable, kind: OutcomeKind, captureId: string, more: Partial<PaymentOutcome> = {}) =>
  outcome(order, kind, { captureId, amountMinor: order.amountMinor, currency: 'USD', ...more });
const event = (eventId: string, eventType: string) => ({ eventId, eventType });
const answer = (order: { id: string }, status: string): CheckoutResult => ({ ok: true, orderId: order.id, status } as CheckoutResult);
/** An order the checkout's capture step moved to capturing (reserved, attached, begun). */
async function capturing(actorId: string, sku: 'supporter-banner' | 'camp-dog' | 'bag-slots', providerOrderId?: string) {
  const order = await opened(actorId, sku, providerOrderId);
  expect(await store.beginCapture(order.id, actorId)).toMatchObject({ status: 'capturing' });
  return { ...order, status: 'capturing' as const };
}
/** A paid order: its capture completed and the item granted. */
async function paid(actorId: string, sku: 'supporter-banner' | 'camp-dog' | 'bag-slots', captureId: string) {
  const order = await capturing(actorId, sku);
  expect(await store.apply(fact(order, 'completed', captureId))).toEqual(answer(order, 'paid'));
  return order;
}
const grants = (ownerId: string) => sql`select sku, slot, source, order_id, status, revoke_reason from public.entitlements
  where owner_id=${ownerId} order by sku, slot, granted_at_ms, status`;
const orderRow = async (orderId: string) => (await sql`select o.status, o.paid_at_ms is not null as paid_at, o.closed_at_ms is not null as closed_at,
  p.capture_id from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id where o.id=${orderId}`)[0];
const looks = async (gid: string) => (await sql`select look_banner, look_pet from public.gladiators where id=${gid}`)[0];
const events = () => sql`select environment, event_id, event_type, order_id from private.payment_events order by environment, event_id`;
const reversals = () => sql`select environment, capture_id, kind from private.payment_reversals order by environment, capture_id`;
const status = async (orderId: string) => (await sql`select status from public.payment_orders where id=${orderId}`)[0]?.status as string;
/** Resolves once `count` sessions wait on an advisory (account) lock. */
async function lockWaiters(count: number) {
  for (let i = 0; i < 400; i++) {
    const [{ waiting }] = await sql`select count(*)::int as waiting from pg_locks where locktype='advisory' and not granted`;
    if (waiting >= count) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw Error(`fewer than ${count} sessions waited on the account lock`);
}

describe('paid catalog, orders and entitlements, and their one settlement transition (2.0 payments, SQL36 sections 1-2)', () => {
  let settings: { checkout_enabled: boolean; environment: string };
  beforeAll(async () => {
    [settings] = await sql`select checkout_enabled, environment from public.payment_settings where singleton` as unknown as typeof settings[];
  });
  beforeEach(async () => {
    await resetIdentity();
    // Operator setup: checkout on (it starts off) in the local fake environment.
    await sql`update public.payment_settings set checkout_enabled=true, environment='fake' where singleton`;
  });
  afterAll(async () => {
    if (settings) await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled}, environment=${settings.environment} where singleton`;
    await sql.end();
  });

  it('seeds the price list and one checkout switch, off, in the fake environment', async () => {
    expect(await sql`select sku, amount_minor, currency, renown_price, max_per_account, sort from public.paid_catalog
      where sku in ('supporter-banner','camp-dog','bag-slots','season-pass-winter') order by sort`).toEqual([
      { sku: 'supporter-banner', amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1, sort: 1 },
      { sku: 'camp-dog', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1, sort: 2 },
      { sku: 'bag-slots', amount_minor: 199, currency: 'USD', renown_price: 300, max_per_account: 3, sort: 3 },
      { sku: 'season-pass-winter', amount_minor: 499, currency: 'USD', renown_price: null, max_per_account: 1, sort: 4 }]);
    expect(settings).toEqual({ checkout_enabled: false, environment: 'fake' });
    expect(await sql`select count(*)::int as rows from public.payment_settings`).toEqual([{ rows: 1 }]);
    // The Edge reads the switch and the environment as the backend (service_role).
    expect(await store.settings()).toEqual({ checkoutEnabled: true, environment: 'fake' });
    await expect(sql`insert into public.payment_settings(singleton) values(false)`).rejects.toMatchObject({ code: '23514' });
    await expect(sql`update public.payment_settings set environment='staging'`).rejects.toMatchObject({ code: '23514' });
  });

  it('reserves one open order per account and SKU and keeps its price snapshot when the catalog price changes', async () => {
    const f = await fighter();
    const first = await store.reserve(f.id, 'supporter-banner');
    expect(first).toEqual({ ok: true, order: { id: expect.any(String), sku: 'supporter-banner', amountMinor: 299, currency: 'USD', environment: 'fake',
      status: 'created', providerOrderId: null, approvalUrl: null, createKey: expect.any(String) } });
    const order = (first as Extract<typeof first, { ok: true }>).order;
    // The order freezes the price, currency and environment; its PayPal record holds two distinct stable keys and nothing else yet.
    const [row] = await sql`select o.owner_id, o.sku, o.amount_minor, o.currency, o.environment, o.status, o.created_at_ms=o.updated_at_ms as same_time,
      o.paid_at_ms, o.closed_at_ms, p.environment as provider_environment, p.create_key, p.capture_key<>p.create_key as distinct_keys,
      p.provider_order_id, p.capture_id, p.approval_url, p.checked_at_ms
      from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id where o.id=${order.id}`;
    expect(row).toEqual({ owner_id: f.id, sku: 'supporter-banner', amount_minor: 299, currency: 'USD', environment: 'fake', status: 'created',
      same_time: true, paid_at_ms: null, closed_at_ms: null, provider_environment: 'fake', create_key: order.createKey, distinct_keys: true,
      provider_order_id: null, capture_id: null, approval_url: null, checked_at_ms: null });
    try {
      // Operator SQL raises the price after the reservation.
      await sql`update public.paid_catalog set amount_minor=349 where sku='supporter-banner'`;
      // The same SKU again: the order in flight, as it is, at its frozen price, with the same create key (PayPal-Request-Id).
      expect(await store.reserve(f.id, 'supporter-banner')).toEqual(first);
      expect(await store.attach(order.id, 'ORDERT1', approval('ORDERT1'))).toEqual({ ok: true });
      expect(await store.reserve(f.id, 'supporter-banner')).toEqual({ ok: true, order: { ...order, status: 'open', providerOrderId: 'ORDERT1',
        approvalUrl: approval('ORDERT1') } });
      // Another SKU has its own order at its own price.
      const dog = await reserved(f.id, 'camp-dog');
      expect(dog).toMatchObject({ sku: 'camp-dog', amountMinor: 399, status: 'created' });
      expect(dog.id).not.toBe(order.id);
      // Once the order is closed (operator SQL here), the next reservation is a new order at the new price, with fresh keys.
      await sql`update public.payment_orders set status='cancelled', closed_at_ms=updated_at_ms where id=${order.id}`;
      const second = await reserved(f.id, 'supporter-banner');
      expect(second).toEqual({ id: expect.any(String), sku: 'supporter-banner', amountMinor: 349, currency: 'USD', environment: 'fake',
        status: 'created', providerOrderId: null, approvalUrl: null, createKey: expect.any(String) });
      expect([second.id === order.id, second.createKey === order.createKey]).toEqual([false, false]);
      // The first order still says 299.
      expect(await store.facts(order.id)).toEqual({ orderId: order.id, ownerId: f.id, sku: 'supporter-banner', status: 'cancelled', amountMinor: 299,
        currency: 'USD', environment: 'fake', providerOrderId: 'ORDERT1', captureId: null, createdAtMs: expect.any(Number) });
      expect(await sql`select count(*)::int as orders from public.payment_orders where owner_id=${f.id}`).toEqual([{ orders: 3 }]);
    } finally {
      await sql`update public.paid_catalog set amount_minor=299 where sku='supporter-banner'`;
    }
  });

  it('refuses no gladiator, an unknown SKU, a paused checkout, a coat without its pet, an owned cosmetic, a fourth bag-slot purchase and the eleventh order in 24 hours, writing nothing', async () => {
    const f = await fighter(), nobody = await account();
    const before = await paymentRows();
    expect(await store.reserve(nobody.id, 'camp-dog')).toEqual({ ok: false, code: 'not-found' });
    expect((await rpc('reserve_payment_order', { actor_id: f.id, sku: 'golden-cape' })).data).toEqual({ ok: false, code: 'invalid' });
    expect((await rpc('reserve_payment_order', { actor_id: f.id, sku: null })).data).toEqual({ ok: false, code: 'invalid' });
    expect((await rpc('reserve_payment_order', { actor_id: null, sku: 'camp-dog' })).data).toEqual({ ok: false, code: 'not-found' });
    await sql`update public.payment_settings set checkout_enabled=false where singleton`;
    expect(await store.reserve(f.id, 'camp-dog')).toEqual({ ok: false, code: 'paused' });
    await sql`update public.payment_settings set checkout_enabled=true where singleton`;
    // 2.0.7 (SQL74 B): a coat without its pet, before any order or provider order.
    expect(await store.reserve(f.id, 'coat:camp-dog:honey')).toEqual({ ok: false, code: 'pet-needed' });
    expect(await store.reserve(f.id, 'coat:owl:barn')).toEqual({ ok: false, code: 'pet-needed' });
    expect(await paymentRows()).toEqual(before);

    // Owned (operator grants): the camp dog by a coupon, three bag-slot entitlements by renown.
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms) values(${f.id},'camp-dog',1,'coupon',gen_random_uuid(),0)`;
    await sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms) select ${f.id},'bag-slots',s,'renown',0 from generate_series(1,3) s`;
    const owned = await paymentRows();
    expect(await store.reserve(f.id, 'camp-dog')).toEqual({ ok: false, code: 'owned' });
    expect(await store.reserve(f.id, 'bag-slots')).toEqual({ ok: false, code: 'owned' });
    expect(await paymentRows()).toEqual(owned);
    // A revoked entitlement no longer counts: with two active bag-slot entitlements a third can be bought.
    await sql`update public.entitlements set status='revoked', revoked_at_ms=1, revoke_reason='operator' where owner_id=${f.id} and sku='bag-slots' and slot=3`;
    expect(await reserved(f.id, 'bag-slots')).toMatchObject({ sku: 'bag-slots', amountMinor: 199, status: 'created' });

    // Ten orders a rolling 24 hours: nine in the window and one just outside it (operator SQL), so the reservation is the tenth.
    const g = await fighter(), now = await dbNow();
    for (const [k, createdAt] of [...Array.from({ length: 9 }, (_, k) => now - (k + 1) * HOUR), now - 24 * HOUR - 60_000].entries()) {
      const orderId = randomUUID();
      await sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
        values(${orderId},${g.id},${k % 2 ? 'camp-dog' : 'supporter-banner'},299,'USD','fake','created',${createdAt},${createdAt})`;
      await sql`update public.payment_orders set status='cancelled', closed_at_ms=updated_at_ms where id=${orderId}`;
    }
    const tenth = await reserved(g.id, 'supporter-banner');
    await sql`update public.payment_orders set status='cancelled', closed_at_ms=updated_at_ms where id=${tenth.id}`;
    const full = await paymentRows();
    expect(await store.reserve(g.id, 'camp-dog')).toEqual({ ok: false, code: 'daily-limit' });
    expect(await store.reserve(g.id, 'supporter-banner')).toEqual({ ok: false, code: 'daily-limit' });
    expect(await paymentRows()).toEqual(full);
  });

  it('converges two concurrent reservations on one order', async () => {
    const f = await fighter();
    // Natural race: two requests at once.
    const pair = await Promise.all([store.reserve(f.id, 'camp-dog'), store.reserve(f.id, 'camp-dog')]);
    expect(pair[0]).toEqual(pair[1]);
    // Forced overlap: four requests queue on the account lock (held here as an outcome transition would hold it), then all run.
    let queued: Promise<Awaited<ReturnType<typeof store.reserve>>[]> | undefined;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${f.id}::text,0))`;
      queued = Promise.all(Array.from({ length: 4 }, () => store.reserve(f.id, 'supporter-banner')));
      await lockWaiters(4);
    });
    const four = await queued!;
    expect(four.every(result => result.ok)).toBe(true);
    expect(new Set(four.map(result => JSON.stringify(result))).size).toBe(1);
    expect(await sql`select sku, count(*)::int as orders from public.payment_orders where owner_id=${f.id} group by sku order by sku`)
      .toEqual([{ sku: 'camp-dog', orders: 1 }, { sku: 'supporter-banner', orders: 1 }]);
    expect(await sql`select count(*)::int as records from private.payment_provider_orders p join public.payment_orders o on o.id=p.order_id
      where o.owner_id=${f.id}`).toEqual([{ records: 2 }]);
    // The database holds at most one order in flight per account and SKU, whatever writes it.
    await expect(sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
      values(${randomUUID()},${f.id},'camp-dog',399,'USD','fake','created',0,0)`).rejects.toMatchObject({ code: '23505' });
  });

  it('cancels a stale open order on the next reservation, never a capturing one', async () => {
    const f = await fighter();
    // Open for 2 h 59 min: returned as it is.
    const banner = await opened(f.id, 'supporter-banner');
    await age(banner.id, 3 * HOUR - 60_000);
    expect(await store.reserve(f.id, 'supporter-banner')).toEqual({ ok: true, order: banner });
    // Open for 3 h 1 min: cancelled (closed now), and the reservation is a new order.
    await age(banner.id, 3 * HOUR + 60_000);
    const next = await reserved(f.id, 'supporter-banner');
    expect(next.id).not.toBe(banner.id);
    expect(next.status).toBe('created');
    const [closed] = await sql`select status, closed_at_ms is not null and closed_at_ms=updated_at_ms and updated_at_ms>created_at_ms as closed_now
      from public.payment_orders where id=${banner.id}`;
    expect(closed).toEqual({ status: 'cancelled', closed_now: true });
    // A created order (PayPal never reached) older than 3 h too.
    await age(next.id, 3 * HOUR + 60_000);
    const third = await reserved(f.id, 'supporter-banner');
    expect([third.id !== next.id, await status(next.id)]).toEqual([true, 'cancelled']);
    // Capturing for 4 h, then pending for 5 h: returned as it is, never cancelled, and no new order.
    const dog = await opened(f.id, 'camp-dog');
    expect(await store.beginCapture(dog.id, f.id)).toMatchObject({ status: 'capturing' });
    await age(dog.id, 4 * HOUR);
    expect(await store.reserve(f.id, 'camp-dog')).toEqual({ ok: true, order: { ...dog, status: 'capturing' } });
    await sql`update public.payment_orders set status='pending' where id=${dog.id}`;
    await age(dog.id, 5 * HOUR);
    expect(await store.reserve(f.id, 'camp-dog')).toEqual({ ok: true, order: { ...dog, status: 'pending' } });
    expect(await sql`select count(*)::int as orders from public.payment_orders where owner_id=${f.id} and sku='camp-dog'`).toEqual([{ orders: 1 }]);
    // An open order of another environment (left from before an environment switch) can never be captured here: cancelled like a
    // stale one. (An order keeps its environment, section 2's guard, so the operator switches the setting instead.)
    const bag = await opened(f.id, 'bag-slots');
    await sql`update public.payment_settings set environment='sandbox' where singleton`;
    const fresh = await reserved(f.id, 'bag-slots');
    expect([fresh.id !== bag.id, fresh.environment, await status(bag.id)]).toEqual([true, 'sandbox', 'cancelled']);
  });

  it('answers an order held for review of the same SKU instead of a new payable one, also when the review lands while it waits', async () => {
    const f = await fighter();
    const banner = await opened(f.id, 'supporter-banner');
    expect(await store.beginCapture(banner.id, f.id)).toMatchObject({ status: 'capturing' });
    // An outcome transition holds the account lock and moves the capturing order to review; the reservation waits on that lock and
    // then sees the review (it never reads the order before the lock and creates a second, payable one).
    let pending: ReturnType<typeof store.reserve> | undefined;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${f.id}::text,0))`;
      pending = store.reserve(f.id, 'supporter-banner');
      await lockWaiters(1);
      await tx`update public.payment_orders set status='review', updated_at_ms=updated_at_ms+1 where id=${banner.id}`;
    });
    expect(await pending!).toEqual({ ok: true, order: { ...banner, status: 'review' } });
    expect(await sql`select count(*)::int as orders from public.payment_orders where owner_id=${f.id}`).toEqual([{ orders: 1 }]);
    // Still so later, even after a day; another SKU is not held back.
    await age(banner.id, 25 * HOUR);
    expect(await store.reserve(f.id, 'supporter-banner')).toEqual({ ok: true, order: { ...banner, status: 'review' } });
    expect(await reserved(f.id, 'camp-dog')).toMatchObject({ sku: 'camp-dog', status: 'created' });
    // A review order of another environment (the fake's money, after the switch to the sandbox) does not hold back this environment's
    // purchase. (An order keeps its environment, section 2's guard, so the operator switches the setting instead.)
    await sql`update public.payment_settings set environment='sandbox' where singleton`;
    expect(await reserved(f.id, 'supporter-banner')).toMatchObject({ sku: 'supporter-banner', status: 'created', environment: 'sandbox' });
  });

  it('moves an open order to capturing once and answers not-found for another account\'s order', async () => {
    const f = await fighter(), other = await fighter();
    const order = await reserved(f.id, 'camp-dog');
    // Before PayPal has the order: its status only.
    expect((await rpc('begin_payment_capture', { order_id: order.id, actor_id: f.id })).data).toEqual({ status: 'created' });
    // Attach: created to open; the same values again answer ok; other values, or another order's PayPal id, raise and change nothing.
    expect(await store.attach(order.id, 'ORDERT5', approval('ORDERT5'))).toEqual({ ok: true });
    expect(await store.attach(order.id, 'ORDERT5', approval('ORDERT5'))).toEqual({ ok: true });
    for (const [providerOrderId, url] of [['ORDERT6', approval('ORDERT5')], ['ORDERT5', approval('ORDERT6')], ['bad id!', approval('bad')],
      ['ORDERT5', 'x'.repeat(513)]]) {
      expect((await rpc('attach_payment_order', { order_id: order.id, provider_order_id: providerOrderId, approval_url: url })).error, providerOrderId).not.toBeNull();
    }
    const banner = await reserved(f.id, 'supporter-banner');
    expect((await rpc('attach_payment_order', { order_id: banner.id, provider_order_id: 'ORDERT5', approval_url: approval('ORDERT5') })).error).not.toBeNull();
    expect((await rpc('attach_payment_order', { order_id: randomUUID(), provider_order_id: 'ORDERT9', approval_url: approval('ORDERT9') })).error).not.toBeNull();
    expect(await sql`select o.status, p.provider_order_id, p.approval_url from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id
      where o.owner_id=${f.id} order by o.sku`).toEqual([{ status: 'open', provider_order_id: 'ORDERT5', approval_url: approval('ORDERT5') },
      { status: 'created', provider_order_id: null, approval_url: null }]);
    // Another account, or no order at all: not-found, and nothing changes.
    expect(await store.beginCapture(order.id, other.id)).toEqual({ ok: false, code: 'not-found' });
    expect(await store.beginCapture(randomUUID(), f.id)).toEqual({ ok: false, code: 'not-found' });
    expect(await store.beginCapture(randomUUID(), null)).toEqual({ ok: false, code: 'not-found' });
    expect(await status(order.id)).toBe('open');
    // The owner: open to capturing, answering the stored provider order and capture key and the frozen price (no status).
    const [{ key, updated }] = await sql`select p.capture_key as key, o.updated_at_ms as updated from private.payment_provider_orders p
      join public.payment_orders o on o.id=p.order_id where p.order_id=${order.id}`;
    expect((await rpc('begin_payment_capture', { order_id: order.id, actor_id: f.id })).data)
      .toEqual({ providerOrderId: 'ORDERT5', captureKey: key, amountMinor: 399, currency: 'USD' });
    const [after] = await sql`select status, updated_at_ms>=${updated} as moved from public.payment_orders where id=${order.id}`;
    expect(after).toEqual({ status: 'capturing', moved: true });
    // Once: a second start, the owner's or the server's (no actor), answers the status only, so no second capture key goes out.
    expect(await store.beginCapture(order.id, f.id)).toEqual({ status: 'capturing' });
    expect(await store.beginCapture(order.id, null)).toEqual({ status: 'capturing' });
    expect((await rpc('attach_payment_order', { order_id: order.id, provider_order_id: 'ORDERT5', approval_url: approval('ORDERT5') })).error).not.toBeNull();
    // The adapter reads the first answer as a capturing start (the server's own start, no actor, here).
    const dog = await opened(other.id, 'camp-dog', 'ORDERT7');
    const [{ otherKey }] = await sql`select capture_key as "otherKey" from private.payment_provider_orders where order_id=${dog.id}`;
    expect(await store.beginCapture(dog.id, null)).toEqual({ status: 'capturing', providerOrderId: 'ORDERT7', captureKey: otherKey, amountMinor: 399, currency: 'USD' });
    // The facts: exactly OrderFacts (no key, no time), or null for an unknown order.
    expect((await rpc('payment_order_facts', { order_id: order.id })).data).toEqual({ orderId: order.id, ownerId: f.id, sku: 'camp-dog',
      status: 'capturing', amountMinor: 399, currency: 'USD', environment: 'fake', providerOrderId: 'ORDERT5', captureId: null });
    expect((await rpc('payment_order_facts', { order_id: randomUUID() })).data).toBeNull();
    expect(await store.facts(randomUUID())).toBeNull();
    // PayPal order ids are unique per environment.
    const third = await reserved(other.id, 'supporter-banner');
    expect((await rpc('attach_payment_order', { order_id: third.id, provider_order_id: 'ORDERT7', approval_url: approval('ORDERT7') })).error).not.toBeNull();
  });

  it('starts an open PayPal bag-slot order with two active slots and returns its stored capture details', async () => {
    const f = await fighter();
    await sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
      values(${f.id},'bag-slots',1,'renown',0),(${f.id},'bag-slots',2,'renown',0)`;
    const order = await opened(f.id, 'bag-slots');
    const [{ capture_key: captureKey }] = await sql`select capture_key from private.payment_provider_orders where order_id=${order.id}`;
    expect(await rpc('begin_payment_capture', { order_id: order.id, actor_id: f.id })).toEqual({ error: null,
      data: { providerOrderId: order.providerOrderId, captureKey, amountMinor: 199, currency: 'USD' } });
    expect(await orderRow(order.id)).toEqual({ status: 'capturing', paid_at: false, closed_at: false, capture_id: null });
  });

  it('lets a player read only its own orders and entitlements and no provider record, event or reversal', async () => {
    const f = await fighter(), other = await fighter();
    const order = await opened(f.id, 'supporter-banner', 'ORDERT8');
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms) values(${f.id},'camp-dog',1,'coupon',gen_random_uuid(),5)`;
    await sql`insert into private.payment_events(environment,event_id,event_type,order_id,received_at_ms) values('fake','EVENT1','PAYMENT.CAPTURE.COMPLETED',${order.id},1)`;
    await sql`insert into private.payment_reversals(environment,capture_id,kind,recorded_at_ms) values('fake','CAPTURE1','full-refund',1)`;
    // The owner, through the Supporter shop's own read: the price list, the switch and its own order, without provider data.
    const [{ created }] = await sql`select created_at_ms as created from public.payment_orders where id=${order.id}`;
    const catalog = [{ sku: 'supporter-banner', amountMinor: 299, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'camp-dog', amountMinor: 399, currency: 'USD', renownPrice: null, maxPerAccount: 1 },
      { sku: 'bag-slots', amountMinor: 199, currency: 'USD', renownPrice: 300, maxPerAccount: 3 }];
    expect(await readSupporterShop(f.client)).toEqual({ checkoutOpen: true, catalog, orders: [{ id: order.id, sku: 'supporter-banner',
      amountMinor: 299, currency: 'USD', status: 'open', createdAtMs: Number(created), paidAtMs: null, closedAtMs: null }] });
    expect((await f.client.from('entitlements').select('owner_id,sku,slot,source,status')).data).toEqual([{ owner_id: f.id, sku: 'camp-dog', slot: 1,
      source: 'coupon', status: 'active' }]);
    // A second account: the same price list, no order and no entitlement.
    expect(await readSupporterShop(other.client)).toEqual({ checkoutOpen: true, catalog, orders: [] });
    expect((await other.client.from('entitlements').select('*')).data).toEqual([]);
    expect((await other.client.from('payment_orders').select('id')).data).toEqual([]);
    // Columns outside the shop's read are refused: an order's account, environment and update time; the settings' environment.
    for (const [relation, column] of [['payment_orders', 'owner_id'], ['payment_orders', 'environment'], ['payment_orders', 'updated_at_ms'],
      ['payment_settings', 'environment'], ['payment_settings', 'singleton']]) {
      expect((await f.client.from(relation).select(column)).error?.code, `${relation}.${column}`).toBe('42501');
    }
    // Provider records, events and reversals: not served at all, and refused to a signed-in role in SQL.
    for (const table of ['payment_provider_orders', 'payment_events', 'payment_reversals']) {
      expect((await f.client.schema('private').from(table).select('*')).error?.code, table).toBe('PGRST106');
      await expect(sql.begin(async tx => { await tx`set local role authenticated`; await tx.unsafe(`select * from private.${table}`); }), table)
        .rejects.toMatchObject({ code: '42501' });
    }
    // Visitors read nothing.
    for (const relation of ['paid_catalog', 'payment_settings', 'payment_orders', 'entitlements']) {
      expect((await anonymous.from(relation).select('*')).error?.code, relation).toBe('42501');
    }
  });

  it('refuses deleting an entitlement or reviving a revoked one', async () => {
    const f = await fighter();
    const [{ id }] = await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
      values(${f.id},'supporter-banner',1,'coupon',gen_random_uuid(),10) returning id`;
    const row = async () => (await sql`select to_jsonb(e) as row from public.entitlements e where id=${id}`)[0].row;
    const original = await row();
    // Even the database owner cannot delete an entitlement or change it in place other than revoking it.
    await expect(sql`delete from public.entitlements where id=${id}`).rejects.toThrow(/entitlement/);
    for (const change of ['granted_at_ms=11', `owner_id='${randomUUID()}'`, "sku='camp-dog'", "source='renown',redemption_id=null",
      "status='revoked'", "status='revoked',revoked_at_ms=20", "revoked_at_ms=20,revoke_reason='refund'"]) {
      await expect(sql.unsafe(`update public.entitlements set ${change} where id='${id}'`), change).rejects.toBeTruthy();
    }
    expect(await row()).toEqual(original);
    // The one change: active to revoked, with its time and reason.
    await sql`update public.entitlements set status='revoked', revoked_at_ms=20, revoke_reason='refund' where id=${id}`;
    const revoked = await row();
    expect(revoked).toEqual({ ...original, status: 'revoked', revoked_at_ms: 20, revoke_reason: 'refund' });
    // A revoked entitlement stays as it is: never active again, never revoked again, never deleted.
    for (const change of ["status='active',revoked_at_ms=null,revoke_reason=null", "revoke_reason='operator'", 'revoked_at_ms=21']) {
      await expect(sql.unsafe(`update public.entitlements set ${change} where id='${id}'`), change).rejects.toThrow(/entitlement/);
    }
    await expect(sql`delete from public.entitlements where id=${id}`).rejects.toThrow(/entitlement/);
    expect(await row()).toEqual(revoked);
    // The backend holds no DELETE at all.
    await expect(sql.begin(async tx => { await tx`set local role service_role`; await tx`delete from public.entitlements where id=${id}`; }))
      .rejects.toMatchObject({ code: '42501' });
    // One active entitlement per account, item and slot; a new grant after a revocation is a new row.
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms) values(${f.id},'supporter-banner',1,'coupon',gen_random_uuid(),30)`;
    await expect(sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms) values(${f.id},'supporter-banner',1,'renown',31)`)
      .rejects.toMatchObject({ code: '23505' });
    // The ledger's row rules: a PayPal grant names its order and a coupon grant its redemption (and nothing else does); a cosmetic has
    // slot 1 only; a bag-slot grant slots 1 to 3; a revoked row has its time.
    const order = await reserved(f.id, 'bag-slots');
    for (const values of [
      `'${f.id}','bag-slots',1,'paypal',null,null,'active',1,null`, `'${f.id}','bag-slots',1,'renown','${order.id}',null,'active',1,null`,
      `'${f.id}','bag-slots',1,'coupon',null,null,'active',1,null`, `'${f.id}','bag-slots',1,'renown',null,'${randomUUID()}','active',1,null`,
      `'${f.id}','camp-dog',2,'renown',null,null,'active',1,null`, `'${f.id}','bag-slots',4,'renown',null,null,'active',1,null`,
      `'${f.id}','bag-slots',1,'renown',null,null,'revoked',1,null`, `'${f.id}','bag-slots',1,'renown',null,null,'active',1,2`,
      `'${f.id}','golden-cape',1,'renown',null,null,'active',1,null`, `'${f.id}','bag-slots',1,'gift',null,null,'active',1,null`]) {
      await expect(sql.unsafe(`insert into public.entitlements(owner_id,sku,slot,source,order_id,redemption_id,status,granted_at_ms,revoked_at_ms)
        values(${values})`), values).rejects.toMatchObject({ code: expect.stringMatching(/^23(514|503)$/) });
    }
    // One entitlement per order.
    await sql`insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms) values(${f.id},'bag-slots',1,'paypal',${order.id},40)`;
    await expect(sql`insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms) values(${f.id},'bag-slots',2,'paypal',${order.id},41)`)
      .rejects.toMatchObject({ code: '23505' });
  });

  it('adds the gladiator\'s looks columns, unset until chosen, accepting only the known banner and pet', async () => {
    const f = await fighter();
    expect(await sql`select look_banner, look_pet from public.gladiators where id=${f.gid}`).toEqual([{ look_banner: null, look_pet: null }]);
    await sql`update public.gladiators set look_banner='supporter', look_pet='camp-dog' where id=${f.gid}`;
    await sql`update public.gladiators set look_banner='none', look_pet=null where id=${f.gid}`;
    await sql`update public.gladiators set look_banner='arena' where id=${f.gid}`;
    for (const change of ["look_banner='gold'", "look_pet='none'", "look_pet='cat'"]) {
      await expect(sql.unsafe(`update public.gladiators set ${change} where id='${f.gid}'`), change).rejects.toMatchObject({ code: '23514' });
    }
  });

  // SQL36 section 2: public.apply_payment_outcome, through the store's apply exactly as the payment Edge functions call it.

  it('grants once for a repeated event, a repeated capture and two parallel completions', async () => {
    const f = await fighter();
    // A verified completion of the banner's capture: paid, the capture bound to its order, one PayPal grant in slot 1, the event kept.
    const banner = await capturing(f.id, 'supporter-banner');
    const completed = fact(banner, 'completed', 'CAPA1', event('EVENTA1', 'PAYMENT.CAPTURE.COMPLETED'));
    expect(await store.apply(completed)).toEqual(answer(banner, 'paid'));
    expect(await orderRow(banner.id)).toEqual({ status: 'paid', paid_at: true, closed_at: false, capture_id: 'CAPA1' });
    expect(await grants(f.id)).toEqual([{ sku: 'supporter-banner', slot: 1, source: 'paypal', order_id: banner.id, status: 'active', revoke_reason: null }]);
    expect(await events()).toEqual([{ environment: 'fake', event_id: 'EVENTA1', event_type: 'PAYMENT.CAPTURE.COMPLETED', order_id: banner.id }]);
    const settled = await paymentRows();
    // PayPal delivers the event again: its current status and nothing written. A known event is never applied twice, whatever it says.
    expect(await store.apply(completed)).toEqual(answer(banner, 'paid'));
    expect(await store.apply({ ...completed, kind: 'full-refund' })).toEqual(answer(banner, 'paid'));
    // The same capture again without an event (the return sent twice, the reconciler's check): unchanged, nothing written.
    expect(await store.apply({ ...completed, eventId: null, eventType: null })).toEqual(answer(banner, 'paid'));
    expect(await paymentRows()).toEqual(settled);
    // A further event about the same capture: unchanged; only that event is kept.
    expect(await store.apply({ ...completed, eventId: 'EVENTA2' })).toEqual(answer(banner, 'paid'));
    expect(await paymentRows()).toEqual({ ...settled, events: [...settled.events, expect.objectContaining({ event_id: 'EVENTA2', order_id: banner.id })] });
    // Two completions of the dog's capture at once, forced to overlap: both wait on the account lock; one grants, one finds it paid.
    const dog = await capturing(f.id, 'camp-dog');
    let pair: Promise<CheckoutResult[]> | undefined;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${f.id}::text,0))`;
      pair = Promise.all([store.apply(fact(dog, 'completed', 'CAPA3', event('EVENTA3', 'PAYMENT.CAPTURE.COMPLETED'))),
        store.apply(fact(dog, 'completed', 'CAPA3'))]);
      await lockWaiters(2);
    });
    expect(await pair!).toEqual([answer(dog, 'paid'), answer(dog, 'paid')]);
    // Three at once with no held lock (the return, the webhook and the reconciler) for bag slots: one slot.
    const bag = await capturing(f.id, 'bag-slots');
    expect(await Promise.all([event('EVENTA4', 'PAYMENT.CAPTURE.COMPLETED'), {}, {}].map(more => store.apply(fact(bag, 'completed', 'CAPA4', more)))))
      .toEqual([answer(bag, 'paid'), answer(bag, 'paid'), answer(bag, 'paid')]);
    expect(await grants(f.id)).toEqual([
      { sku: 'bag-slots', slot: 1, source: 'paypal', order_id: bag.id, status: 'active', revoke_reason: null },
      { sku: 'camp-dog', slot: 1, source: 'paypal', order_id: dog.id, status: 'active', revoke_reason: null },
      { sku: 'supporter-banner', slot: 1, source: 'paypal', order_id: banner.id, status: 'active', revoke_reason: null }]);
    expect((await events()).map(e => e.event_id)).toEqual(['EVENTA1', 'EVENTA2', 'EVENTA3', 'EVENTA4']);
  });

  it('grants nothing when the refund arrives before its capture', async () => {
    const f = await fighter(), g = await fighter();
    // A full refund of a capturing order's capture (review Medium 2, ruled 2026-11-24): refunded at once, the capture bound to the order
    // and recorded, nothing granted, the order never paid.
    const banner = await capturing(f.id, 'supporter-banner');
    expect(await store.apply(fact(banner, 'full-refund', 'CAPB1', event('EVENTB1', 'PAYMENT.CAPTURE.REFUNDED')))).toEqual(answer(banner, 'refunded'));
    expect(await orderRow(banner.id)).toEqual({ status: 'refunded', paid_at: false, closed_at: true, capture_id: 'CAPB1' });
    // Its completion arriving afterwards (the webhook, then the checkout's return): still refunded, nothing granted.
    expect(await store.apply(fact(banner, 'completed', 'CAPB1', event('EVENTB2', 'PAYMENT.CAPTURE.COMPLETED')))).toEqual(answer(banner, 'refunded'));
    expect(await store.apply(fact(banner, 'completed', 'CAPB1'))).toEqual(answer(banner, 'refunded'));
    // A reversal of a pending capture: reversed; its completion afterwards: still reversed.
    const dog = await capturing(f.id, 'camp-dog');
    expect(await store.apply(fact(dog, 'pending', 'CAPB2'))).toEqual(answer(dog, 'pending'));
    expect(await store.apply(fact(dog, 'reversal', 'CAPB2', event('EVENTB3', 'PAYMENT.CAPTURE.REVERSED')))).toEqual(answer(dog, 'reversed'));
    expect(await store.apply(fact(dog, 'completed', 'CAPB2'))).toEqual(answer(dog, 'reversed'));
    // A partial refund of an open order's capture, and a dispute of a capturing one's: review (the operator acts); their completions
    // afterwards leave them in review, never paid.
    const bag = await opened(f.id, 'bag-slots');
    expect(await store.apply(fact(bag, 'partial-refund', 'CAPB3'))).toEqual(answer(bag, 'review'));
    expect(await store.apply(fact(bag, 'completed', 'CAPB3'))).toEqual(answer(bag, 'review'));
    const disputed = await capturing(g.id, 'camp-dog');
    expect(await store.apply(fact(disputed, 'dispute', 'CAPB4', event('EVENTB4', 'CUSTOMER.DISPUTE.CREATED')))).toEqual(answer(disputed, 'review'));
    expect(await store.apply(fact(disputed, 'completed', 'CAPB4'))).toEqual(answer(disputed, 'review'));
    expect(await orderRow(disputed.id)).toEqual({ status: 'review', paid_at: false, closed_at: false, capture_id: 'CAPB4' });
    // A refund already recorded for a capture (here by operator SQL) turns its completion into the refund, not a grant (plan row 14).
    const late = await capturing(g.id, 'supporter-banner');
    await sql`insert into private.payment_reversals(environment,capture_id,kind,recorded_at_ms) values('fake','CAPB5','full-refund',1)`;
    expect(await store.apply(fact(late, 'completed', 'CAPB5'))).toEqual(answer(late, 'refunded'));
    // A cancelled order whose capture is refunded keeps its status; its completion afterwards closes it as refunded, not review.
    const closed = await opened(g.id, 'bag-slots');
    expect(await store.apply(outcome(closed, 'cancelled'))).toEqual(answer(closed, 'cancelled'));
    expect(await store.apply(fact(closed, 'full-refund', 'CAPB6'))).toEqual(answer(closed, 'cancelled'));
    expect(await store.apply(fact(closed, 'completed', 'CAPB6'))).toEqual(answer(closed, 'refunded'));
    // Nothing was granted to either account; full refunds and reversals are recorded by capture (partial refunds and disputes are not).
    expect(await sql`select count(*)::int as grants from public.entitlements`).toEqual([{ grants: 0 }]);
    expect(await reversals()).toEqual([{ environment: 'fake', capture_id: 'CAPB1', kind: 'full-refund' },
      { environment: 'fake', capture_id: 'CAPB2', kind: 'reversal' }, { environment: 'fake', capture_id: 'CAPB5', kind: 'full-refund' },
      { environment: 'fake', capture_id: 'CAPB6', kind: 'full-refund' }]);
    expect(await sql`select status, count(*)::int as orders from public.payment_orders where paid_at_ms is not null group by status`).toEqual([]);
  });

  it('revokes on a full refund or a reversal and takes an equipped banner and pet off', async () => {
    const f = await fighter();
    const banner = await paid(f.id, 'supporter-banner', 'CAPC1'), dog = await paid(f.id, 'camp-dog', 'CAPC2'), bag = await paid(f.id, 'bag-slots', 'CAPC3');
    // Looks (Task 4) wears the Supporter Banner and the camp dog: operator SQL here.
    await sql`update public.gladiators set look_banner='supporter', look_pet='camp-dog' where id=${f.gid}`;
    // A verified full refund of the banner: refunded (closed now, its payment time kept), its grant revoked for the refund, and the
    // banner taken off (None); the dog stays on.
    expect(await store.apply(fact(banner, 'full-refund', 'CAPC1', event('EVENTC1', 'PAYMENT.CAPTURE.REFUNDED')))).toEqual(answer(banner, 'refunded'));
    expect(await orderRow(banner.id)).toEqual({ status: 'refunded', paid_at: true, closed_at: true, capture_id: 'CAPC1' });
    expect(await looks(f.gid)).toEqual({ look_banner: 'none', look_pet: 'camp-dog' });
    // A reversal (chargeback) of the dog: reversed, its grant revoked for the reversal, the pet taken off.
    expect(await store.apply(fact(dog, 'reversal', 'CAPC2', event('EVENTC2', 'PAYMENT.CAPTURE.REVERSED')))).toEqual(answer(dog, 'reversed'));
    expect(await looks(f.gid)).toEqual({ look_banner: 'none', look_pet: null });
    // A bag-slot refund revokes its slot and changes no look: an Arena banner chosen meanwhile stays on.
    await sql`update public.gladiators set look_banner='arena' where id=${f.gid}`;
    expect(await store.apply(fact(bag, 'full-refund', 'CAPC3'))).toEqual(answer(bag, 'refunded'));
    expect(await looks(f.gid)).toEqual({ look_banner: 'arena', look_pet: null });
    expect(await grants(f.id)).toEqual([
      { sku: 'bag-slots', slot: 1, source: 'paypal', order_id: bag.id, status: 'revoked', revoke_reason: 'refund' },
      { sku: 'camp-dog', slot: 1, source: 'paypal', order_id: dog.id, status: 'revoked', revoke_reason: 'reversal' },
      { sku: 'supporter-banner', slot: 1, source: 'paypal', order_id: banner.id, status: 'revoked', revoke_reason: 'refund' }]);
    expect(await sql`select count(*)::int as bad from public.entitlements where owner_id=${f.id} and revoked_at_ms<granted_at_ms`).toEqual([{ bad: 0 }]);
    // Once revoked, nothing more: the refund again (with or without its event), a reversal after the refund, a completion.
    const after = await paymentRows();
    expect(await store.apply(fact(banner, 'full-refund', 'CAPC1', event('EVENTC1', 'PAYMENT.CAPTURE.REFUNDED')))).toEqual(answer(banner, 'refunded'));
    expect(await store.apply(fact(banner, 'full-refund', 'CAPC1'))).toEqual(answer(banner, 'refunded'));
    expect(await store.apply(fact(banner, 'reversal', 'CAPC1'))).toEqual(answer(banner, 'refunded'));
    expect(await store.apply(fact(dog, 'completed', 'CAPC2'))).toEqual(answer(dog, 'reversed'));
    expect(await paymentRows()).toEqual(after);
  });

  it('sends a partial refund, a dispute and a second charge for an owned item to review, keeping the valid grant', async () => {
    const f = await fighter(), g = await fighter();
    // A partial refund of a paid banner: review; its grant stays active and on.
    const banner = await paid(f.id, 'supporter-banner', 'CAPD1');
    await sql`update public.gladiators set look_banner='supporter' where id=${f.gid}`;
    expect(await store.apply(fact(banner, 'partial-refund', 'CAPD1', event('EVENTD1', 'PAYMENT.CAPTURE.REFUNDED')))).toEqual(answer(banner, 'review'));
    // A dispute of a paid dog: review; its grant stays.
    const dog = await paid(f.id, 'camp-dog', 'CAPD2');
    expect(await store.apply(fact(dog, 'dispute', 'CAPD2', event('EVENTD2', 'CUSTOMER.DISPUTE.CREATED')))).toEqual(answer(dog, 'review'));
    expect(await grants(f.id)).toEqual([
      { sku: 'camp-dog', slot: 1, source: 'paypal', order_id: dog.id, status: 'active', revoke_reason: null },
      { sku: 'supporter-banner', slot: 1, source: 'paypal', order_id: banner.id, status: 'active', revoke_reason: null }]);
    expect(await looks(f.gid)).toEqual({ look_banner: 'supporter', look_pet: null });
    // A completion or a second partial refund of a review order changes nothing.
    expect(await store.apply(fact(banner, 'completed', 'CAPD1'))).toEqual(answer(banner, 'review'));
    expect(await store.apply(fact(banner, 'partial-refund', 'CAPD1'))).toEqual(answer(banner, 'review'));
    // The review order's grant is rechecked, not inferred from its status: its full refund afterwards revokes the grant it kept.
    expect(await store.apply(fact(banner, 'full-refund', 'CAPD1'))).toEqual(answer(banner, 'refunded'));
    expect(await looks(f.gid)).toEqual({ look_banner: 'none', look_pet: null });
    // A second charge for an owned item: the dog became owned by a coupon while g's PayPal order was being captured. Review; the
    // coupon's grant is the valid one and stays; nothing new is granted.
    const owned = await capturing(g.id, 'camp-dog');
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms) values(${g.id},'camp-dog',1,'coupon',gen_random_uuid(),1)`;
    expect(await store.apply(fact(owned, 'completed', 'CAPD3', event('EVENTD3', 'PAYMENT.CAPTURE.COMPLETED')))).toEqual(answer(owned, 'review'));
    expect(await orderRow(owned.id)).toEqual({ status: 'review', paid_at: false, closed_at: false, capture_id: 'CAPD3' });
    // Bag slots at 3 (renown) while a PayPal bag-slot order was being captured: review, no fourth slot.
    const bag = await capturing(g.id, 'bag-slots');
    await sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms) select ${g.id},'bag-slots',s,'renown',1 from generate_series(1,3) s`;
    expect(await store.apply(fact(bag, 'completed', 'CAPD4'))).toEqual(answer(bag, 'review'));
    // The operator refunds the second charge: refunded, and the valid coupon grant is untouched.
    expect(await store.apply(fact(owned, 'full-refund', 'CAPD3'))).toEqual(answer(owned, 'refunded'));
    expect(await grants(g.id)).toEqual([
      ...[1, 2, 3].map(slot => ({ sku: 'bag-slots', slot, source: 'renown', order_id: null, status: 'active', revoke_reason: null })),
      { sku: 'camp-dog', slot: 1, source: 'coupon', order_id: null, status: 'active', revoke_reason: null }]);
  });

  it('never moves a closed order back to paid', async () => {
    const f = await fighter(), g = await fighter();
    // A cancelled order whose payment completes anyway: review (money without a grant), never paid.
    const banner = await opened(f.id, 'supporter-banner');
    expect(await store.apply(outcome(banner, 'cancelled'))).toEqual(answer(banner, 'cancelled'));
    expect(await store.apply(fact(banner, 'completed', 'CAPE1', event('EVENTE1', 'PAYMENT.CAPTURE.COMPLETED')))).toEqual(answer(banner, 'review'));
    // A failed (declined) order whose payment completes anyway: review.
    const dog = await capturing(f.id, 'camp-dog');
    expect(await store.apply(outcome(dog, 'declined'))).toEqual(answer(dog, 'failed'));
    expect(await store.apply(fact(dog, 'completed', 'CAPE2'))).toEqual(answer(dog, 'review'));
    // Refunded and reversed orders, and an order in review, stay so.
    const bag = await paid(f.id, 'bag-slots', 'CAPE3');
    expect(await store.apply(fact(bag, 'full-refund', 'CAPE3'))).toEqual(answer(bag, 'refunded'));
    expect(await store.apply(fact(bag, 'completed', 'CAPE3'))).toEqual(answer(bag, 'refunded'));
    const reversed = await paid(g.id, 'camp-dog', 'CAPE4');
    expect(await store.apply(fact(reversed, 'reversal', 'CAPE4'))).toEqual(answer(reversed, 'reversed'));
    expect(await store.apply(fact(reversed, 'completed', 'CAPE4'))).toEqual(answer(reversed, 'reversed'));
    expect(await store.apply(fact(banner, 'completed', 'CAPE1'))).toEqual(answer(banner, 'review'));
    expect(await grants(f.id)).toEqual([{ sku: 'bag-slots', slot: 1, source: 'paypal', order_id: bag.id, status: 'revoked', revoke_reason: 'refund' }]);
    // Not even operator SQL moves a closed or review order to paid (section 2's order guard), nor a refunded order anywhere else.
    const cancelled = await reserved(g.id, 'supporter-banner');
    await sql`update public.payment_orders set status='cancelled', closed_at_ms=updated_at_ms where id=${cancelled.id}`;
    const failed = await capturing(g.id, 'bag-slots');
    expect(await store.apply(outcome(failed, 'declined'))).toEqual(answer(failed, 'failed'));
    const before = await paymentRows();
    for (const id of [cancelled.id, failed.id, bag.id, reversed.id, banner.id]) {
      await expect(sql`update public.payment_orders set status='paid' where id=${id}`, id).rejects.toThrow(/payment order/);
    }
    for (const next of ['created', 'open', 'capturing', 'pending', 'review', 'reversed', 'cancelled', 'failed']) {
      await expect(sql`update public.payment_orders set status=${next} where id=${bag.id}`, next).rejects.toThrow(/payment order/);
    }
    expect(await paymentRows()).toEqual(before);
  });

  it('refuses a wrong environment, provider order, amount or currency with no write', async () => {
    const f = await fighter();
    const banner = await capturing(f.id, 'supporter-banner');
    const good = fact(banner, 'completed', 'CAPF1', event('EVENTF1', 'PAYMENT.CAPTURE.COMPLETED'));
    const before = await paymentRows();
    for (const wrong of [{ environment: 'sandbox' }, { environment: 'live' }, { providerOrderId: 'ORDEROTHER' }, { providerOrderId: null },
      { amountMinor: 298 }, { amountMinor: 2990 }, { amountMinor: null }, { currency: 'EUR' }, { currency: null }, { captureId: null }] as Partial<PaymentOutcome>[]) {
      expect(await store.apply({ ...good, ...wrong }), JSON.stringify(wrong)).toEqual({ ok: false, code: 'conflict' });
    }
    // A refund or a pending of another amount or currency, too.
    expect(await store.apply({ ...good, kind: 'full-refund', amountMinor: 1 })).toEqual({ ok: false, code: 'conflict' });
    expect(await store.apply({ ...good, kind: 'pending', currency: 'EUR' })).toEqual({ ok: false, code: 'conflict' });
    expect(await paymentRows()).toEqual(before);
    // A capture already bound to another order is never claimed; a capture other than the one bound to the order is refused too, so a
    // paid order is never revoked by another capture's refund.
    const dog = await paid(f.id, 'camp-dog', 'CAPF2');
    const bound = await paymentRows();
    expect(await store.apply(fact(banner, 'completed', 'CAPF2'))).toEqual({ ok: false, code: 'conflict' });
    expect(await store.apply(fact(dog, 'completed', 'CAPF3'))).toEqual({ ok: false, code: 'conflict' });
    expect(await store.apply(fact(dog, 'full-refund', 'CAPF3', event('EVENTF3', 'PAYMENT.CAPTURE.REFUNDED')))).toEqual({ ok: false, code: 'conflict' });
    // An unknown order: not-found, nothing written.
    expect(await store.apply(fact({ id: randomUUID(), providerOrderId: 'ORDERNONE', amountMinor: 299 }, 'completed', 'CAPF4')))
      .toEqual({ ok: false, code: 'not-found' });
    // A malformed outcome raises (the Edge answers unavailable): a missing or an extra key, an unknown kind, a bad id, capture or event.
    const { kind: _kind, ...missing } = good;
    for (const bad of [missing, { ...good, ownerId: f.id }, { ...good, kind: 'refund' }, { ...good, orderId: 'not-a-uuid' },
      { ...good, captureId: 'bad id!' }, { ...good, eventId: 'bad id!' }, { ...good, eventType: null }, { ...good, amountMinor: '299' }]) {
      expect((await rpc('apply_payment_outcome', { outcome: bad })).error, JSON.stringify(bad)).not.toBeNull();
    }
    await expect(store.apply({ ...good, kind: 'refund' as OutcomeKind })).rejects.toThrow('payment-store-unavailable');
    expect(await paymentRows()).toEqual(bound);
    // The right facts then apply.
    expect(await store.apply(good)).toEqual(answer(banner, 'paid'));
  });

  it('changes no gold, renown, item, title, Founder or Arena banner row', async () => {
    const f = await fighter();
    // The gladiator owns the Arena banner and the Founder title (operator SQL).
    await sql`insert into public.owned_cosmetics(gladiator_id,catalog_id,catalog_version,binding) values(${f.gid},'banner','v1','bound')`;
    await sql`insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source) values(${f.gid},'founder',0,'joined')`;
    const holdings = async () => (await sql`select
      (select coalesce(jsonb_agg(to_jsonb(w)), '[]') from public.wallets w where w.gladiator_id=${f.gid}) as wallets,
      (select coalesce(jsonb_agg(to_jsonb(l) order by l.id), '[]') from public.wallet_ledger l where l.gladiator_id=${f.gid}) as ledger,
      (select coalesce(jsonb_agg(to_jsonb(i) order by i.id), '[]') from public.item_instances i where i.gladiator_id=${f.gid}) as items,
      (select coalesce(jsonb_agg(to_jsonb(t) order by t.title_id), '[]') from public.gladiator_titles t where t.gladiator_id=${f.gid}) as titles,
      (select coalesce(jsonb_agg(to_jsonb(c) order by c.counter), '[]') from public.title_counters c where c.gladiator_id=${f.gid}) as counters,
      (select coalesce(jsonb_agg(to_jsonb(x) order by x.catalog_id), '[]') from public.item_firsts x where x.gladiator_id=${f.gid}) as firsts,
      (select coalesce(jsonb_agg(to_jsonb(o) order by o.catalog_id), '[]') from public.owned_cosmetics o where o.gladiator_id=${f.gid}) as cosmetics,
      (select to_jsonb(g) - array['look_banner','look_pet'] from public.gladiators g where g.id=${f.gid}) as gladiator`)[0];
    const before = await holdings();
    expect(before.cosmetics).toEqual([{ gladiator_id: f.gid, catalog_id: 'banner', catalog_version: 'v1', binding: 'bound' }]);
    expect(before.titles).toEqual(expect.arrayContaining([expect.objectContaining({ title_id: 'founder' })]));
    // A grant of each item, the looks worn, then a refund and a reversal of each.
    const banner = await paid(f.id, 'supporter-banner', 'CAPG1'), dog = await paid(f.id, 'camp-dog', 'CAPG2'), bag = await paid(f.id, 'bag-slots', 'CAPG3');
    expect(await holdings()).toEqual(before);
    await sql`update public.gladiators set look_banner='supporter', look_pet='camp-dog' where id=${f.gid}`;
    expect(await store.apply(fact(banner, 'full-refund', 'CAPG1'))).toEqual(answer(banner, 'refunded'));
    expect(await store.apply(fact(dog, 'reversal', 'CAPG2'))).toEqual(answer(dog, 'reversed'));
    expect(await store.apply(fact(bag, 'full-refund', 'CAPG3'))).toEqual(answer(bag, 'refunded'));
    expect(await looks(f.gid)).toEqual({ look_banner: 'none', look_pet: null });
    expect(await holdings()).toEqual(before);
  });

  it('follows the transition table for pending, declined, not-approved and cancelled outcomes', async () => {
    const f = await fighter(), g = await fighter();
    // Created (PayPal not reached yet): cancelled closes it; declined and not-approved change nothing.
    const created = await reserved(f.id, 'supporter-banner');
    const banner = { id: created.id, providerOrderId: null, amountMinor: 299 };
    expect(await store.apply(outcome(banner, 'declined'))).toEqual(answer(banner, 'created'));
    expect(await store.apply(outcome(banner, 'not-approved'))).toEqual(answer(banner, 'created'));
    expect(await store.apply(outcome(banner, 'cancelled'))).toEqual(answer(banner, 'cancelled'));
    expect(await orderRow(banner.id)).toEqual({ status: 'cancelled', paid_at: false, closed_at: true, capture_id: null });
    // Capturing: not-approved reopens it (the buyer did not approve yet); cancelled then closes the open order.
    const dog = await capturing(f.id, 'camp-dog');
    expect(await store.apply(outcome(dog, 'cancelled'))).toEqual(answer(dog, 'capturing'));
    expect(await store.apply(outcome(dog, 'not-approved'))).toEqual(answer(dog, 'open'));
    expect(await store.apply(outcome(dog, 'not-approved'))).toEqual(answer(dog, 'open'));
    expect(await store.apply(outcome(dog, 'cancelled'))).toEqual(answer(dog, 'cancelled'));
    // Capturing to pending with its capture; pending again, not-approved and cancelled change nothing; declined fails it.
    const bag = await capturing(f.id, 'bag-slots');
    expect(await store.apply(fact(bag, 'pending', 'CAPK1', event('EVENTK1', 'PAYMENT.CAPTURE.PENDING')))).toEqual(answer(bag, 'pending'));
    expect(await orderRow(bag.id)).toEqual({ status: 'pending', paid_at: false, closed_at: false, capture_id: 'CAPK1' });
    expect(await store.apply(fact(bag, 'pending', 'CAPK1'))).toEqual(answer(bag, 'pending'));
    for (const kind of ['not-approved', 'cancelled'] as const) expect(await store.apply(outcome(bag, kind, { captureId: 'CAPK1' }))).toEqual(answer(bag, 'pending'));
    expect(await store.apply(fact(bag, 'declined', 'CAPK1', event('EVENTK2', 'PAYMENT.CAPTURE.DENIED')))).toEqual(answer(bag, 'failed'));
    expect(await orderRow(bag.id)).toEqual({ status: 'failed', paid_at: false, closed_at: true, capture_id: 'CAPK1' });
    // An open order declined at capture (the checkout's 'declined' answer, no capture id): failed.
    const declined = await opened(g.id, 'supporter-banner');
    expect(await store.apply(outcome(declined, 'declined'))).toEqual(answer(declined, 'failed'));
    // A paid order, and a cancelled one, stay as they are for each of the four.
    const owned = await paid(g.id, 'camp-dog', 'CAPK3');
    for (const kind of ['pending', 'declined', 'not-approved', 'cancelled'] as const) {
      expect(await store.apply(outcome(owned, kind, { captureId: 'CAPK3' })), kind).toEqual(answer(owned, 'paid'));
      expect(await store.apply(outcome(dog, kind)), kind).toEqual(answer(dog, 'cancelled'));
    }
    expect(await grants(g.id)).toEqual([{ sku: 'camp-dog', slot: 1, source: 'paypal', order_id: owned.id, status: 'active', revoke_reason: null }]);
    expect((await events()).map(e => e.event_id)).toEqual(['EVENTK1', 'EVENTK2']);
  });

  it('grants a bag-slot purchase the lowest free slot, three at most across renown, coupons and PayPal', async () => {
    const f = await fighter();
    // Renown in slot 1 and a coupon in slot 3 (operator SQL): a PayPal purchase takes slot 2.
    await sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms) values(${f.id},'bag-slots',1,'renown',1)`;
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms) values(${f.id},'bag-slots',3,'coupon',gen_random_uuid(),1)`;
    const first = await paid(f.id, 'bag-slots', 'CAPL1');
    // Its refund frees slot 2, and the next purchase takes slot 2 again.
    expect(await store.apply(fact(first, 'full-refund', 'CAPL1'))).toEqual(answer(first, 'refunded'));
    const second = await paid(f.id, 'bag-slots', 'CAPL2');
    expect(await grants(f.id)).toEqual([
      { sku: 'bag-slots', slot: 1, source: 'renown', order_id: null, status: 'active', revoke_reason: null },
      { sku: 'bag-slots', slot: 2, source: 'paypal', order_id: first.id, status: 'revoked', revoke_reason: 'refund' },
      { sku: 'bag-slots', slot: 2, source: 'paypal', order_id: second.id, status: 'active', revoke_reason: null },
      { sku: 'bag-slots', slot: 3, source: 'coupon', order_id: null, status: 'active', revoke_reason: null }]);
    expect(await store.reserve(f.id, 'bag-slots')).toEqual({ ok: false, code: 'owned' });
  });

  it('sends an ungranted mismatch to review and keeps a conflict an audit, never touching a grant (security review Round 2)', async () => {
    const f = await fighter();
    // A capturing order whose capture mismatches (another amount): review, no grant, the capture bound to it, the event kept.
    const banner = await capturing(f.id, 'supporter-banner');
    expect(await store.apply(fact(banner, 'mismatch', 'CAPH1', { amountMinor: 1, ...event('EVENTH1', 'PAYMENT.CAPTURE.COMPLETED') })))
      .toEqual(answer(banner, 'review'));
    expect(await orderRow(banner.id)).toEqual({ status: 'review', paid_at: false, closed_at: false, capture_id: 'CAPH1' });
    // A mismatch without a capture id (the Edge's foreign or missing capture): review, no capture bound.
    const open = await opened(f.id, 'bag-slots');
    expect(await store.apply(outcome(open, 'mismatch', { amountMinor: 199, currency: 'EUR' }))).toEqual(answer(open, 'review'));
    expect(await orderRow(open.id)).toEqual({ status: 'review', paid_at: false, closed_at: false, capture_id: null });
    // A conflict about a paid order: an audit only. The event is kept; the order, its grant and the worn pet are unchanged; the
    // answer is the unchanged state. Eventless conflicts also leave one durable observation time per order.
    const dog = await paid(f.id, 'camp-dog', 'CAPH2');
    await sql`update public.gladiators set look_pet='camp-dog' where id=${f.gid}`;
    const before = await paymentRows();
    const conflict = fact(dog, 'conflict', 'CAPH2', { amountMinor: 1, currency: 'EUR', ...event('EVENTH2', 'PAYMENT.CAPTURE.REFUNDED') });
    expect(await store.apply(conflict)).toEqual(answer(dog, 'paid'));
    const audited = await paymentRows();
    expect(audited).toEqual({ ...before, events: [...before.events, expect.objectContaining({ event_id: 'EVENTH2',
      event_type: 'PAYMENT.CAPTURE.REFUNDED', order_id: dog.id, outcome_kind: 'conflict', audit_at_ms: expect.any(Number) })] });
    expect(await store.apply(conflict)).toEqual(answer(dog, 'paid'));
    expect(await paymentRows()).toEqual(audited);
    expect(await store.apply({ ...conflict, eventId: null, eventType: null })).toEqual(answer(dog, 'paid'));
    expect(await paymentRows()).toEqual({ ...audited, providers: audited.providers.map((provider: { order_id: string }) =>
      provider.order_id === dog.id ? { ...provider, first_conflict_at_ms: expect.any(Number) } : provider) });
    // A mismatch about a granted order (paid, or review with its grant kept) is an audit too: never review, never a revoke.
    expect(await store.apply(fact(dog, 'mismatch', 'CAPH2', { amountMinor: 1 }))).toEqual(answer(dog, 'paid'));
    expect(await store.apply(fact(dog, 'partial-refund', 'CAPH2'))).toEqual(answer(dog, 'review'));
    const kept = await paymentRows();
    expect(await store.apply(fact(dog, 'mismatch', 'CAPH2', { amountMinor: 1 }))).toEqual(answer(dog, 'review'));
    expect(await store.apply(outcome(dog, 'conflict', { captureId: 'CAPH2' }))).toEqual(answer(dog, 'review'));
    expect(await paymentRows()).toEqual(kept);
    // A mismatch that lost the race to its completion: the account lock is held, the mismatch waits on it, the completion grants first
    // (in the holder's transaction); the mismatch then finds the grant under the lock and only audits: the order stays paid with it.
    const g = await fighter();
    const bag = await capturing(g.id, 'bag-slots');
    let raced: Promise<CheckoutResult> | undefined;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${g.id}::text,0))`;
      raced = store.apply(fact(bag, 'mismatch', 'CAPH3', { amountMinor: 1, ...event('EVENTH3', 'PAYMENT.CAPTURE.COMPLETED') }));
      await lockWaiters(1);
      await tx`select public.apply_payment_outcome(${sql.json(fact(bag, 'completed', 'CAPH3'))})`;
    });
    expect(await raced!).toEqual(answer(bag, 'paid'));
    expect(await grants(g.id)).toEqual([{ sku: 'bag-slots', slot: 1, source: 'paypal', order_id: bag.id, status: 'active', revoke_reason: null }]);
    expect((await events()).filter(e => e.order_id === bag.id)).toEqual([{ environment: 'fake', event_id: 'EVENTH3', event_type: 'PAYMENT.CAPTURE.COMPLETED', order_id: bag.id }]);
    // A conflict about an order still in flight: nothing but the audit.
    const inFlight = await capturing(g.id, 'camp-dog');
    const flying = await paymentRows();
    expect(await store.apply(outcome(inFlight, 'conflict', event('EVENTH4', 'PAYMENT.CAPTURE.COMPLETED')))).toEqual(answer(inFlight, 'capturing'));
    expect(await paymentRows()).toEqual({ ...flying, events: [...flying.events, expect.objectContaining({ event_id: 'EVENTH4', order_id: inFlight.id })] });
  });

  it('keeps an order\'s account, item, price and environment, and its PayPal record\'s keys, ids and environment (Task 1 review)', async () => {
    const f = await fighter(), other = await fighter();
    const order = await paid(f.id, 'camp-dog', 'CAPM1');
    const otherOrder = await reserved(other.id, 'camp-dog'), fresh = await reserved(f.id, 'supporter-banner');
    const before = await paymentRows();
    // Minor 1: the order's account, item, frozen price and environment never change.
    for (const change of [`owner_id='${other.id}'`, "sku='supporter-banner'", 'amount_minor=1', "currency='EUR'", "environment='sandbox'"]) {
      await expect(sql.unsafe(`update public.payment_orders set ${change} where id='${order.id}'`), change).rejects.toThrow(/payment order/);
    }
    // Nor do its PayPal record's order, environment, stable keys, or its PayPal order id, capture id and approval link once set.
    for (const change of [`order_id='${otherOrder.id}'`, "environment='sandbox'", `create_key='${randomUUID()}'`, `capture_key='${randomUUID()}'`,
      "provider_order_id='ORDERM2'", 'provider_order_id=null', "capture_id='CAPM2'", 'capture_id=null', "approval_url='http://127.0.0.1:54399/x'", 'approval_url=null']) {
      await expect(sql.unsafe(`update private.payment_provider_orders set ${change} where order_id='${order.id}'`), change).rejects.toThrow(/PayPal record/);
    }
    // The order's status moves only as the transition table allows.
    for (const [id, next] of [[fresh.id, 'capturing'], [fresh.id, 'failed'], [order.id, 'open'], [order.id, 'cancelled']]) {
      await expect(sql`update public.payment_orders set status=${next} where id=${id}`, next).rejects.toThrow(/payment order/);
    }
    expect(await paymentRows()).toEqual(before);
    // A PayPal record always has its order's environment (an operator insert of another environment is refused).
    const direct = randomUUID();
    await sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
      values(${direct},${other.id},'bag-slots',199,'USD','fake','created',1,1)`;
    await expect(sql`insert into private.payment_provider_orders(order_id,environment,create_key,capture_key)
      values(${direct},'sandbox',gen_random_uuid(),gen_random_uuid())`).rejects.toThrow(/PayPal record/);
    await sql`insert into private.payment_provider_orders(order_id,environment,create_key,capture_key) values(${direct},'fake',gen_random_uuid(),gen_random_uuid())`;
    // Minor 3, the checks: an order's positive USD amount, known environment and update time after its creation; the known environment
    // of the PayPal records, events and reversals; an entitlement's revocation reason exactly when revoked, and never before its grant.
    for (const [amount, currency, environment, created, updated] of [[0, 'USD', 'fake', 1, 1], [199, 'EUR', 'fake', 1, 1],
      [199, 'USD', 'staging', 1, 1], [199, 'USD', 'fake', 2, 1]] as const) {
      await expect(sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
        values(${randomUUID()},${other.id},'supporter-banner',${amount},${currency},${environment},'created',${created},${updated})`,
        `${amount} ${currency} ${environment} ${created}/${updated}`).rejects.toMatchObject({ code: '23514' });
    }
    await expect(sql`update public.payment_orders set updated_at_ms=created_at_ms-1 where id=${direct}`).rejects.toMatchObject({ code: '23514' });
    await expect(sql`insert into private.payment_events(environment,event_id,event_type,received_at_ms) values('staging','EVENTM1','X',1)`).rejects.toMatchObject({ code: '23514' });
    await expect(sql`insert into private.payment_reversals(environment,capture_id,kind,recorded_at_ms) values('staging','CAPM3','reversal',1)`).rejects.toMatchObject({ code: '23514' });
    expect(await sql`select pg_get_constraintdef(oid) as def from pg_constraint where conrelid='private.payment_provider_orders'::regclass and contype='c'
      and conname='payment_provider_orders_environment_check'`).toEqual([{ def: "CHECK ((environment = ANY (ARRAY['fake'::text, 'sandbox'::text, 'live'::text])))" }]);
    for (const [state, revokedAt, reason] of [['revoked', 5, null], ['active', null, 'refund'], ['revoked', 4, 'refund']] as const) {
      await expect(sql`insert into public.entitlements(owner_id,sku,slot,source,status,granted_at_ms,revoked_at_ms,revoke_reason)
        values(${other.id},'bag-slots',1,'renown',${state},5,${revokedAt},${reason})`, `${state} ${revokedAt} ${reason}`)
        .rejects.toMatchObject({ code: '23514' });
    }
    // An entitlement may be revoked at its grant time, with its reason.
    await sql`insert into public.entitlements(owner_id,sku,slot,source,status,granted_at_ms,revoked_at_ms,revoke_reason)
      values(${other.id},'bag-slots',1,'renown','revoked',5,5,'operator')`;
  });

  it('never starts a capture of an order of another environment (Task 1 review, Minor 4)', async () => {
    const f = await fighter();
    const order = await opened(f.id, 'camp-dog');
    // After a switch to the sandbox, this fake order answers its status only, stays open and gives no capture key.
    await sql`update public.payment_settings set environment='sandbox' where singleton`;
    expect(await store.beginCapture(order.id, f.id)).toEqual({ status: 'open' });
    expect(await store.beginCapture(order.id, null)).toEqual({ status: 'open' });
    expect(await status(order.id)).toBe('open');
    // Back in its own environment it starts once, as before.
    await sql`update public.payment_settings set environment='fake' where singleton`;
    expect(await store.beginCapture(order.id, f.id)).toMatchObject({ status: 'capturing', providerOrderId: order.providerOrderId });
  });
});
