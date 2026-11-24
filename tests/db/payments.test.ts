import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, admin, anonymous, resetIdentity, creation } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import { readSupporterShop } from '../../src/lib/api/payments';

// 2.0 payments, SQL36 section 1 (supabase/sql/36-payments.sql, plan Task 1): the server-owned price list (public.paid_catalog), the
// checkout switch and environment (public.payment_settings), one order per purchase (public.payment_orders, its price frozen at
// reservation) with its PayPal record (private.payment_provider_orders: provider order and capture ids, the stable create and capture
// keys), the verified events and early refunds (private.payment_events, private.payment_reversals), and the entitlement ledger
// (public.entitlements). The order functions are the merged payment Edge functions' store (backend/payments.ts createPaymentStore),
// called here through that adapter over the service-role Data API, exactly as the Edge calls them.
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
/** Every payment row, for "writes nothing". */
async function paymentRows() {
  const [row] = await sql`select
    (select coalesce(jsonb_agg(to_jsonb(o) order by o.id), '[]') from public.payment_orders o) as orders,
    (select coalesce(jsonb_agg(to_jsonb(p) order by p.order_id), '[]') from private.payment_provider_orders p) as providers,
    (select coalesce(jsonb_agg(to_jsonb(e) order by e.id), '[]') from public.entitlements e) as entitlements`;
  return row;
}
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

describe('paid catalog, orders and entitlements (2.0 payments, SQL36 section 1)', () => {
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
    expect(await sql`select sku, amount_minor, currency, renown_price, max_per_account, sort from public.paid_catalog order by sort`).toEqual([
      { sku: 'supporter-banner', amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1, sort: 1 },
      { sku: 'camp-dog', amount_minor: 399, currency: 'USD', renown_price: null, max_per_account: 1, sort: 2 },
      { sku: 'bag-slots', amount_minor: 199, currency: 'USD', renown_price: 300, max_per_account: 3, sort: 3 }]);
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

  it('refuses no gladiator, an unknown SKU, a paused checkout, an owned cosmetic, a fourth bag-slot purchase and the eleventh order in 24 hours, writing nothing', async () => {
    const f = await fighter(), nobody = await account();
    const before = await paymentRows();
    expect(await store.reserve(nobody.id, 'camp-dog')).toEqual({ ok: false, code: 'not-found' });
    expect((await rpc('reserve_payment_order', { actor_id: f.id, sku: 'golden-cape' })).data).toEqual({ ok: false, code: 'invalid' });
    expect((await rpc('reserve_payment_order', { actor_id: f.id, sku: null })).data).toEqual({ ok: false, code: 'invalid' });
    expect((await rpc('reserve_payment_order', { actor_id: null, sku: 'camp-dog' })).data).toEqual({ ok: false, code: 'not-found' });
    await sql`update public.payment_settings set checkout_enabled=false where singleton`;
    expect(await store.reserve(f.id, 'camp-dog')).toEqual({ ok: false, code: 'paused' });
    await sql`update public.payment_settings set checkout_enabled=true where singleton`;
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
      await sql`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms,closed_at_ms)
        values(${randomUUID()},${g.id},${k % 2 ? 'camp-dog' : 'supporter-banner'},299,'USD','fake','cancelled',${createdAt},${createdAt},${createdAt})`;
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
      values(${randomUUID()},${f.id},'camp-dog',399,'USD','fake','pending',0,0)`).rejects.toMatchObject({ code: '23505' });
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
    // An open order of another environment (left from the sandbox at the switch) can never be captured here: cancelled like a stale one.
    const bag = await opened(f.id, 'bag-slots');
    await sql`update public.payment_orders set environment='sandbox' where id=${bag.id}`;
    await sql`update private.payment_provider_orders set environment='sandbox' where order_id=${bag.id}`;
    const fresh = await reserved(f.id, 'bag-slots');
    expect([fresh.id !== bag.id, fresh.environment, await status(bag.id)]).toEqual([true, 'fake', 'cancelled']);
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
    // A review order of another environment (sandbox money) does not hold back this environment's purchase.
    await sql`update public.payment_orders set environment='sandbox' where id=${banner.id}`;
    expect(await reserved(f.id, 'supporter-banner')).toMatchObject({ sku: 'supporter-banner', status: 'created', environment: 'fake' });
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
});
