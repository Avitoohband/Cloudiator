import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { TransactionSql } from 'postgres';
import { account, admin, creation, sql } from '../fixtures/db.ts';
import { SLOT } from '../fixtures/boundary.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import type { PaymentOutcome } from '../../supabase/functions/_shared/contracts/payments.ts';
import { CHRISTMAS_SKIN_IDS, EVENT_SKIN_SKUS, SKINS, isEventSkinSku } from '../../supabase/functions/_shared/domain/skins.ts';

const EVENT = 'lantern-vigil';
const SKU = 'skin:copper-lantern';
const DAY = 86_400_000;
/** 2.0.4 (SQL70): every look also carries the weapon skin and the two eyes; none are worn here (dyes appear only while they run). */
const NO_EXTRAS = { weaponSkin: null, showWeapon: false, showShield: false };
const ROLLBACK = new Error('crossovers fixture rollback');
const owners = new Set<string>();

async function fixture(run: (q: TransactionSql) => Promise<void>) {
  await sql.begin(async q => { await run(q); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
}

async function person(q: TransactionSql, at: number) {
  const owner = await account();
  owners.add(owner.id);
  const gid = randomUUID();
  const created = at - 2 * SLOT;
  await q`insert into public.gladiators(id,owner_id,name,stamina_current,stamina_maximum,processed_slot_index,created_at_ms,orientation_end_ms)
    values(${gid},${owner.id},${'Vigil ' + gid.slice(0, 8)},100,100,${Math.floor(created / SLOT)},${created},${(Math.floor(created / SLOT) + 1) * SLOT})`;
  return { id: owner.id, gid };
}

async function read(q: TransactionSql, id: string | null = null, message: number | null = null, order: string | null = null) {
  await q`set local role service_role`;
  const [{ result }] = await q`select public.crossovers_read(${id}::uuid,${message}::bigint,null,${order}::uuid) as result`;
  await q`reset role`;
  return result;
}

/** Publishes `event` (Lantern Vigil unless named) directly, with a linked announcement carrying the event's own title and preview. */
async function published(q: TransactionSql, start: number, end = start + 14 * DAY, event: string = EVENT) {
  const [announcement] = await q`insert into public.game_messages(kind,title,preview,body,action,published_at_ms)
    select 'admin',e.title,e.preview,jsonb_build_array(jsonb_build_object('p',e.title)),'open-event',${start - 1}::bigint
    from private.cosmetic_events e where e.id=${event} returning id::int as id`;
  if (!announcement) throw Error(`no cosmetic event ${event}`);
  const { id } = announcement;
  await q`update private.cosmetic_events set status='published',starts_at=to_timestamp(${start}::float8/1000),
    ends_at=to_timestamp(${end}::float8/1000),published_at=to_timestamp(${start - 1}::float8/1000),
    message_id=${id},approval_ref='local fixture',checkout_paused=false where id=${event}`;
  return id as number;
}

/** Install the durable checkpoint and frozen snapshot before exercising the normal completed transition as the worker role. */
async function finish(q: TransactionSql, gid: string, slot: number, options: { kind?: 'expedition' | 'deep' | 'rest'; version?: 'v3' | 'v4'; success?: boolean; depth?: 25 | 30; bot?: boolean; proven?: boolean } = {}) {
  const {kind = 'expedition', version = 'v4', depth = 30, success = true, bot = false, proven = true} = options;
  const id = randomUUID(), receipt = randomUUID(), start = slot * SLOT, end = start + SLOT;
  const requested = kind === 'deep' ? { kind, depth } : kind === 'expedition' ? { kind, expeditionId: 'woodland' } : { kind };
  await q`insert into private.rules_versions(version,active) values(${version},false) on conflict do nothing`;
  await q`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,debited,stamina_debit)
    values(${id},${gid},${slot},${start},${end},${q.json(requested)},${kind},'active',true,30)`;
  await q`insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version)
    values(${id},${q.json(bot ? { botDirective: 'loop' } : {})},'crossovers-fixture',${version})`;
  const summary = { activityId: id, resolvedKind: kind, receiptId: receipt, success, ...(kind === 'deep' ? { deep: { depth } } : {}) };
  if (proven) await q`insert into private.settled_slots(gladiator_id,slot_index,activity_id,receipt_id,resolved_kind,settled_at_ms)
    values(${gid},${slot},${id},${receipt},${kind},${end + DAY})`;
  await q`set local role service_role`;
  await q`update public.activities set status='completed',summary=${q.json(summary)},receipt_id=${receipt},settled_at_ms=${end + DAY} where id=${id}`;
  await q`reset role`;
  return id;
}

async function holdings(q: TransactionSql, gid: string) {
  return q`select title_id,source,activity_id from public.gladiator_titles
    where gladiator_id=${gid} and title_id in ('maximus','vigil-keeper') order by title_id`;
}

afterAll(async () => {
  try { if (owners.size > 0) await sql`delete from auth.users where id in ${sql([...owners])}`; }
  finally { await sql.end(); }
});

describe('SQL49 cosmetic events and Maximus', () => {
  it('ships Lantern Vigil dormant without a public offer or usable PayPal SKU', async () => {
    await fixture(async q => {
      expect(await read(q)).toMatchObject({ event: null, orders: [], returnOrder: null });
      expect(await q`select status,message_id,checkout_paused from private.cosmetic_events where id=${EVENT}`)
        .toEqual([{ status: 'draft', message_id: null, checkout_paused: true }]);
      expect(await q`select amount_minor,currency,max_per_account from public.paid_catalog where sku=${SKU}`)
        .toEqual([{ amount_minor: 299, currency: 'USD', max_per_account: 1 }]);
      const owner = await person(q, Date.now());
      await q`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
      expect(await eventReserve(q, owner.id)).toEqual({ ok: false, code: 'invalid' });
    });
  });

  it('publishes one linked future announcement and makes cancellation terminal', async () => {
    await fixture(async q => {
      const start = Date.now() + DAY;
      await q`select private.stage_cosmetic_event(${EVENT},to_timestamp(${start}::float8/1000),to_timestamp(${start + 14 * DAY}::float8/1000),'QA approval')`;
      const [{ message }] = await q`select private.publish_cosmetic_event(${EVENT})::int as message`;
      expect(await q`select private.publish_cosmetic_event(${EVENT})::int as message`).toEqual([{ message }]);
      expect(await read(q, null, message)).toMatchObject({ event: { phase: 'announced', messageId: message, checkoutOpen: false } });
      expect(await q`select kind,action from public.game_messages where id=${message}`).toEqual([{ kind: 'admin', action: 'open-event' }]);
      await q`select private.cancel_cosmetic_event(${EVENT})`;
      expect(await read(q, null, message)).toMatchObject({ event: null });
      expect(await q`select status from private.cosmetic_events where id=${EVENT}`).toEqual([{ status: 'cancelled' }]);
      await q`select private.replace_cancelled_cosmetic_event(${EVENT},'lantern-vigil-corrected',
        to_timestamp(${start}::float8/1000),to_timestamp(${start + 14 * DAY}::float8/1000),'QA correction')`;
      const [{ corrected }] = await q`select private.publish_cosmetic_event('lantern-vigil-corrected')::int as corrected`;
      expect(corrected).not.toBe(message);
      expect(await read(q, null, corrected)).toMatchObject({ event: { id: 'lantern-vigil-corrected', offers: [{ sku: SKU }] } });
      await expect(q`select private.publish_cosmetic_event(${EVENT})`).rejects.toMatchObject({ code: '55000' });
    });
  });

  it('refuses to move a published cutoff', async () => {
    await fixture(async q => {
      await published(q, Date.now() + DAY);
      await expect(q`update private.cosmetic_events set ends_at=ends_at+interval '1 day' where id=${EVENT}`)
        .rejects.toMatchObject({ code: '55000' });
    });
  });

  it('uses scheduled finish, the departure game day and durable proof, even when settlement arrives after close', async () => {
    await fixture(async q => {
      const slot = 300, start = (slot + 1) * SLOT, end = start + 14 * DAY;
      const message = await published(q, start, end);
      const winner = await person(q, slot * SLOT), other = await person(q, slot * SLOT);
      const worn = await q`select worn_title from public.gladiators where id=${winner.gid}`;
      expect((await read(q, winner.id)).event).toBeNull();
      expect((await read(q, winner.id, message)).event).toMatchObject({ phase: 'ended', days: 0, earned: false });
      expect((await read(q, null, message)).event).toMatchObject({ days: null, earned: false });

      await finish(q, winner.gid, slot - 1); // finishes before start
      await finish(q, winner.gid, slot);     // scheduled finish equals start and counts
      await finish(q, winner.gid, slot + 2); // last phase ends at next game day, still the same day
      await finish(q, winner.gid, slot + 3, { success: false });
      await finish(q, winner.gid, slot + 4, { bot: true });
      await finish(q, winner.gid, slot + 5, { proven: false });
      await finish(q, winner.gid, Math.floor(end / SLOT) - 1); // scheduled finish equals end
      expect((await read(q, winner.id, message)).event).toMatchObject({ days: 1, earned: false });
      expect((await read(q, other.id, message)).event).toMatchObject({ days: 0, earned: false });
      await finish(q, winner.gid, slot + 9);
      const third = await finish(q, winner.gid, slot + 6); // out of order, third distinct game day to settle
      await finish(q, winner.gid, slot + 10);
      expect(await holdings(q, winner.gid)).toEqual([{ title_id: 'vigil-keeper', source: 'result', activity_id: third }]);
      expect((await read(q, winner.id, message)).event).toMatchObject({ days: 3, earned: true });
      expect(await q`select worn_title from public.gladiators where id=${winner.gid}`).toEqual(worn);
    });
  });

  it('awards Maximus once on completed v4 depth 30 only, regardless of event phase', async () => {
    await fixture(async q => {
      const owner = await person(q, 301 * SLOT);
      await finish(q, owner.gid, 301, { kind: 'deep', version: 'v3' });
      await finish(q, owner.gid, 304, { kind: 'deep', depth: 25 });
      await finish(q, owner.gid, 307, { kind: 'deep', success: false });
      await finish(q, owner.gid, 310, { kind: 'deep', proven: false });
      await finish(q, owner.gid, 313, { kind: 'deep', bot: true });
      expect(await holdings(q, owner.gid)).toEqual([]);
      const clear = await finish(q, owner.gid, 316, { kind: 'deep' });
      await finish(q, owner.gid, 319, { kind: 'deep' });
      expect(await holdings(q, owner.gid)).toEqual([{ title_id: 'maximus', source: 'result', activity_id: clear }]);
    });
  });
});

async function eventPaymentAsService<T>(q: TransactionSql, run: () => Promise<T>): Promise<T> {
  await q`set local role service_role`;
  const result = await run();
  await q`reset role`;
  return result;
}

async function eventPaymentClock(q: TransactionSql, at: number) {
  await q`select set_config('cloudiator.test.cosmetic_clock_ms',${String(at)},true)`;
  await q.unsafe(`create or replace function private.cosmetic_event_now() returns timestamptz
    language sql volatile security invoker set search_path='' as $$
      select to_timestamp(current_setting('cloudiator.test.cosmetic_clock_ms')::double precision / 1000)
    $$;`);
}

async function eventPaymentFixture(q: TransactionSql) {
  const start = Date.now() - DAY, end = start + 14 * DAY;
  const messageId = await published(q, start, end);
  const owner = await person(q, start), other = await person(q, start);
  await q`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
  await eventPaymentClock(q, start);
  return { start, end, messageId, owner, other };
}

const eventReserve = (q: TransactionSql, actor: string, sku: string = SKU) => eventPaymentAsService(q, async () => {
  const [{ result }] = await q`select public.reserve_payment_order(${actor}::uuid,${sku}) as result`;
  return result;
});
const eventAttach = (q: TransactionSql, id: string, provider: string) => eventPaymentAsService(q, async () => {
  const url = `http://127.0.0.1:54399/checkoutnow?token=${provider}`;
  const [{ result }] = await q`select public.attach_payment_order(${id}::uuid,${provider},${url}) as result`;
  return result;
});
const eventCapture = (q: TransactionSql, id: string, actor: string | null) => eventPaymentAsService(q, async () => {
  const [{ result }] = await q`select public.begin_payment_capture(${id}::uuid,${actor}::uuid) as result`;
  return result;
});
const eventOutcome = (q: TransactionSql, id: string, provider: string, kind: PaymentOutcome['kind'], captureId: string | null, eventId: string | null = null) => eventPaymentAsService(q, async () => {
  const result: PaymentOutcome = { environment: 'fake', orderId: id, providerOrderId: provider, captureId, eventId,
    eventType: eventId === null ? null : 'EVENT', kind, amountMinor: captureId === null ? null : 299, currency: captureId === null ? null : 'USD' };
  const [reply] = await q`select public.apply_payment_outcome(${q.json(result)}) as value`;
  return reply.value;
});

describe('SQL49 event skin checkout and retained ownership', () => {
  it('checks the offer, exact start, pause and legacy read boundaries', async () => {
    await fixture(async q => {
      const { owner, start } = await eventPaymentFixture(q);
      await eventPaymentClock(q, start - 1);
      expect(await eventReserve(q, owner.id)).toEqual({ ok: false, code: 'invalid' });
      await eventPaymentClock(q, start);
      await q`select private.set_cosmetic_event_checkout_paused(${EVENT},true)`;
      expect(await eventReserve(q, owner.id)).toEqual({ ok: false, code: 'paused' });
      await q`select private.set_cosmetic_event_checkout_paused(${EVENT},false)`;
      const reserved = await eventReserve(q, owner.id);
      expect(reserved).toMatchObject({ ok: true, order: { sku: SKU, amountMinor: 299, currency: 'USD', status: 'created' } });
      expect(await eventReserve(q, owner.id)).toEqual(reserved);
      await eventPaymentAsService(q, async () => {
        const [{ result }] = await q`select public.supporter_shop_v2(${owner.id}::uuid) as result`;
        expect(result.catalog.some((row: { sku: string }) => row.sku === SKU)).toBe(false);
        expect(result.orders.some((row: { sku: string }) => row.sku === SKU)).toBe(false);
      });
    });
  });

  it('persists a late provider identity for recovery without exposing approval', async () => {
    await fixture(async q => {
      const { owner, other, end, messageId } = await eventPaymentFixture(q);
      const { order } = await eventReserve(q, owner.id);
      await eventPaymentClock(q, end);
      expect(await eventAttach(q, order.id, 'EVENTATTACH')).toEqual({ ok: false, code: 'expired' });
      expect(await eventReserve(q, owner.id)).toEqual({ ok: false, code: 'expired' });
      expect(await q`select o.status,p.provider_order_id,p.approval_url,p.event_expired,p.event_capture_authorized_at_ms
        from public.payment_orders o join private.payment_provider_orders p on p.order_id=o.id where o.id=${order.id}`)
        .toEqual([{ status: 'cancelled', provider_order_id: 'EVENTATTACH', approval_url: null, event_expired: true, event_capture_authorized_at_ms: null }]);
      expect((await read(q, owner.id, messageId, order.id)).returnOrder).toMatchObject({ id: order.id, status: 'expired' });
      expect((await read(q, other.id, messageId, order.id)).returnOrder).toBeNull();
      await q`update private.payment_provider_orders set checked_at_ms=${Date.now() - 2 * DAY} where order_id=${order.id}`;
      const due = await eventPaymentAsService(q, async () => (await q`select public.payment_orders_due(20) as result`)[0].result);
      expect(due).toEqual(expect.arrayContaining([expect.objectContaining({ orderId: order.id, providerOrderId: 'EVENTATTACH', status: 'cancelled' })]));
    });
  });

  it('rejects new capture at the exact end but settles an authorized in-flight capture late', async () => {
    await fixture(async q => {
      const { owner, other, end } = await eventPaymentFixture(q);
      const { order: timely } = await eventReserve(q, owner.id);
      const { order: late } = await eventReserve(q, other.id);
      expect(await eventAttach(q, timely.id, 'EVENTTIMELY')).toEqual({ ok: true });
      expect(await eventAttach(q, late.id, 'EVENTLATE')).toEqual({ ok: true });
      await eventPaymentClock(q, end - 1);
      expect(await eventCapture(q, timely.id, other.id)).toEqual({ ok: false, code: 'not-found' });
      expect(await eventCapture(q, timely.id, owner.id)).toMatchObject({ providerOrderId: 'EVENTTIMELY', captureKey: expect.any(String) });
      await eventPaymentClock(q, end);
      expect(await eventCapture(q, timely.id, null)).toEqual({ status: 'capturing' });
      expect(await eventCapture(q, late.id, other.id)).toEqual({ status: 'cancelled' });
      expect(await eventOutcome(q, late.id, 'EVENTLATE', 'completed', 'EVENTLATECAP')).toMatchObject({ status: 'review' });
      expect(await eventOutcome(q, timely.id, 'EVENTTIMELY', 'completed', 'EVENTTIMELYCAP', 'EVENTDELIVERY')).toMatchObject({ status: 'paid' });
      expect(await eventOutcome(q, timely.id, 'EVENTTIMELY', 'completed', 'EVENTTIMELYCAP', 'EVENTDELIVERY')).toMatchObject({ status: 'paid' });
      expect(await q`select owner_id,sku,slot,status from public.entitlements where sku=${SKU}`)
        .toEqual([{ owner_id: owner.id, sku: SKU, slot: 1, status: 'active' }]);

      const operationId = randomUUID();
      const equip = await eventPaymentAsService(q, async () => (await q`select public.set_looks(${owner.id}::uuid,${operationId}::uuid,
        ${q.json({ command: { kind: 'set-looks', operationId, skin: 'copper-lantern' } })}) as result`)[0].result);
      expect(equip).toMatchObject({ ok: true, value: { skin: 'copper-lantern' } });
      expect(await eventOutcome(q, timely.id, 'EVENTTIMELY', 'full-refund', 'EVENTTIMELYCAP', 'EVENTREFUND')).toMatchObject({ status: 'refunded' });
      expect(await q`select look_skin,look_skin_refund from public.gladiators where id=${owner.gid}`)
        .toEqual([{ look_skin: null, look_skin_refund: 'copper-lantern' }]);
      expect(await q`select status,revoke_reason from public.entitlements where order_id=${timely.id}`)
        .toEqual([{ status: 'revoked', revoke_reason: 'refund' }]);
    });
  });
});

// Patch 2.0.2 (design A, Avi 2026-12-03): three Christmas skins sold each December through a yearly christmas-<year> event.
const CHRISTMAS_IDS = ['saturnalia-reveler', 'frostbell-legionary', 'yule-night-watch'] as const;
const CHRISTMAS_SKUS = CHRISTMAS_IDS.map(id => `skin:${id}`);
const CHRISTMAS = 'christmas-2026';
const NEXT_CHRISTMAS = 'christmas-2027';
const CHRISTMAS_PREVIEW = 'Three Christmas skins, on sale until 31 December. They come back next December, and you keep the ones you buy.';
const database = createDatabase(admin);

/** Christmas 2026 published and on sale for 31 days from yesterday, live checkout on, the event clock at its start. */
async function christmasSale(q: TransactionSql) {
  const start = Date.now() - DAY, end = start + 31 * DAY;
  const messageId = await published(q, start, end, CHRISTMAS);
  await q`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
  await eventPaymentClock(q, start);
  return { start, end, messageId };
}

/** Next December's draft as the payments runbook makes it: the event, then the previous year's three offers copied. */
async function nextChristmasDraft(q: TransactionSql) {
  await q`insert into private.cosmetic_events(id,title,preview) values(${NEXT_CHRISTMAS},'Christmas',${CHRISTMAS_PREVIEW})`;
  await q`insert into private.cosmetic_event_offers(event_id,sku)
    select ${NEXT_CHRISTMAS},o.sku from private.cosmetic_event_offers o where o.event_id=${CHRISTMAS} order by o.sku`;
}

const boundEvent = async (q: TransactionSql, orderId: string) =>
  (await q`select cosmetic_event_id from private.payment_provider_orders where order_id=${orderId}`)[0]?.cosmetic_event_id;

const offerFor = (q: TransactionSql, sku: string, at: number) => eventPaymentAsService(q, async () =>
  (await q`select private.event_offer_for(${sku},to_timestamp(${at}::float8/1000)) as id`)[0].id);

/** Reserve, attach and authorize the capture of an event skin on the event its order binds. */
async function authorized(q: TransactionSql, owner: { id: string }, sku: string, provider: string) {
  const reserved = await eventReserve(q, owner.id, sku);
  expect(reserved).toMatchObject({ ok: true, order: { sku, amountMinor: 299, currency: 'USD', status: 'created' } });
  expect(await eventAttach(q, reserved.order.id, provider)).toEqual({ ok: true });
  expect(await eventCapture(q, reserved.order.id, owner.id)).toMatchObject({ providerOrderId: provider, captureKey: expect.any(String) });
  return reserved.order.id as string;
}

async function bought(q: TransactionSql, owner: { id: string }, sku: string, provider: string) {
  const orderId = await authorized(q, owner, sku, provider);
  expect(await eventOutcome(q, orderId, provider, 'completed', `${provider}CAP`)).toMatchObject({ status: 'paid' });
  return orderId;
}

const wear = (q: TransactionSql, owner: { id: string }, skin: string | null) => eventPaymentAsService(q, async () => {
  const operationId = randomUUID();
  const [{ result }] = await q`select public.set_looks(${owner.id}::uuid,${operationId}::uuid,
    ${q.json({ command: { kind: 'set-looks', operationId, skin } })}) as result`;
  return result;
});

/** A gladiator made through the normal creation command, so the owner read and the public projections exist. The creation commits,
 * so this account is not in `owners` (its gladiator would block the cleanup); like tests/db/coupons.test.ts, it stays. */
async function fighter() {
  const user = await account();
  const created = await database.createGladiator({ userId: user.id }, creation('Yule ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error(`creation refused: ${created.code}`);
  return { id: user.id, gid: created.value.gladiatorId };
}

describe('SQL57 Christmas skins (M49)', () => {
  it('christmas_skins_ship_dormant: three $2.99 event skins and a paused christmas-2026 draft, nothing on sale', async () => {
    await fixture(async q => {
      expect(await q`select sku,amount_minor,currency,renown_price,max_per_account,sort from public.paid_catalog
        where sku in ${q(CHRISTMAS_SKUS)} order by sort`).toEqual(CHRISTMAS_SKUS.map((sku, i) =>
        ({ sku, amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1, sort: 24 + i })));
      expect(await q`select sku,product_type from private.entitlement_products where sku in ${q(CHRISTMAS_SKUS)} order by sku`)
        .toEqual([...CHRISTMAS_SKUS].sort().map(sku => ({ sku, product_type: 'event-skin' })));
      expect(CHRISTMAS_PREVIEW).toHaveLength(110);
      expect(await q`select id,title,preview,title_id,objective,required_days,status,starts_at,ends_at,published_at,message_id,
        approval_ref,checkout_paused,promotion_hidden from private.cosmetic_events where id like 'christmas-%'`).toEqual([{
        id: CHRISTMAS, title: 'Christmas', preview: CHRISTMAS_PREVIEW, title_id: null, objective: null, required_days: null,
        status: 'draft', starts_at: null, ends_at: null, published_at: null, message_id: null, approval_ref: null,
        checkout_paused: true, promotion_hidden: false }]);
      expect(await q`select event_id,sku from private.cosmetic_event_offers order by event_id,sku`).toEqual([
        ...[...CHRISTMAS_SKUS].sort().map(sku => ({ event_id: CHRISTMAS, sku })), { event_id: EVENT, sku: SKU }]);

      const owner = await person(q, Date.now());
      await q`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
      await eventPaymentAsService(q, async () => {
        const [{ result }] = await q`select public.supporter_shop_v2(${owner.id}::uuid) as result`;
        expect(result.catalog.filter((row: { sku: string }) => CHRISTMAS_SKUS.includes(row.sku))).toEqual([]);
      });
      expect(await read(q, owner.id)).toMatchObject({ event: null });
      for (const sku of CHRISTMAS_SKUS) expect(await eventReserve(q, owner.id, sku), sku).toEqual({ ok: false, code: 'invalid' });
    });
  });

  it('event_window_allows_31_days: 1 December to 1 January stages; a second longer is refused; Lantern Vigil keeps 14 days', async () => {
    await fixture(async q => {
      const start = Date.UTC(2099, 11, 1);
      const stage = (sp: TransactionSql, event: string, from: number, to: number) => sp`select private.stage_cosmetic_event(${event},
        to_timestamp(${from}::float8/1000),to_timestamp(${to}::float8/1000),'QA approval')`;
      await stage(q, CHRISTMAS, start, Date.UTC(2100, 0, 1));
      expect(await q`select extract(epoch from ends_at-starts_at)::int as seconds from private.cosmetic_events where id=${CHRISTMAS}`)
        .toEqual([{ seconds: 2_678_400 }]);
      await expect(q.savepoint(sp => stage(sp, CHRISTMAS, start, Date.UTC(2100, 0, 1) + 1000))).rejects.toMatchObject({ code: '23514' });
      await stage(q, EVENT, start, start + 14 * DAY);
      expect(await q`select id,extract(epoch from ends_at-starts_at)::int as seconds from private.cosmetic_events
        where id in (${CHRISTMAS},${EVENT}) order by id`).toEqual([{ id: CHRISTMAS, seconds: 2_678_400 }, { id: EVENT, seconds: 1_209_600 }]);
      await expect(q.savepoint(sp => stage(sp, EVENT, start, start + DAY - 1000))).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('christmas_sale_follows_its_event: each skin reserves on christmas-2026 while it is on sale, then pauses and expires with it', async () => {
    await fixture(async q => {
      const { end, messageId } = await christmasSale(q);
      const owner = await person(q, Date.now()), other = await person(q, Date.now());
      for (const sku of CHRISTMAS_SKUS) {
        const reserved = await eventReserve(q, owner.id, sku);
        expect(reserved, sku).toMatchObject({ ok: true, order: { sku, amountMinor: 299, currency: 'USD', status: 'created' } });
        expect(await boundEvent(q, reserved.order.id), sku).toBe(CHRISTMAS);
      }
      const { event } = await read(q, owner.id);
      expect(event).toMatchObject({ id: CHRISTMAS, messageId, title: 'Christmas', preview: CHRISTMAS_PREVIEW, phase: 'active',
        checkoutOpen: true, titleId: null, days: null, earned: false });
      expect(event.offers).toEqual(CHRISTMAS_SKUS.map(sku => ({ sku, amountMinor: 299, currency: 'USD', owned: false })));
      await q`select private.set_cosmetic_event_checkout_paused(${CHRISTMAS},true)`;
      expect(await eventReserve(q, other.id, CHRISTMAS_SKUS[0])).toEqual({ ok: false, code: 'paused' });
      expect((await read(q, other.id)).event).toMatchObject({ id: CHRISTMAS, checkoutOpen: false });
      await q`select private.set_cosmetic_event_checkout_paused(${CHRISTMAS},false)`;
      await eventPaymentClock(q, end - 1);
      expect(await eventReserve(q, other.id, CHRISTMAS_SKUS[2])).toMatchObject({ ok: true, order: { sku: CHRISTMAS_SKUS[2] } });
      await eventPaymentClock(q, end);
      expect(await eventReserve(q, other.id, CHRISTMAS_SKUS[1])).toEqual({ ok: false, code: 'expired' });
      expect((await read(q, other.id, messageId)).event).toMatchObject({ id: CHRISTMAS, phase: 'ended', checkoutOpen: false });
    });
  });

  it('event_offer_for_picks_this_years_event: a published, started event wins, the latest start first; otherwise by id', async () => {
    await fixture(async q => {
      const now = Date.now(), [sku] = CHRISTMAS_SKUS;
      expect(await offerFor(q, sku, now)).toBe(CHRISTMAS);
      expect(await offerFor(q, SKU, now)).toBe(EVENT);
      expect(await offerFor(q, 'skin:ashroad-ronin', now)).toBeNull();
      await nextChristmasDraft(q);
      expect(await offerFor(q, sku, now)).toBe(CHRISTMAS); // two unstaged drafts: by id
      const start2026 = now - 40 * DAY, start2027 = now + DAY;
      await published(q, start2026, start2026 + 31 * DAY, CHRISTMAS);
      await published(q, start2027, start2027 + 31 * DAY, NEXT_CHRISTMAS);
      // 2026 has ended and 2027 is announced but not started: still 2026's offer, whose sale answers expired.
      for (const each of CHRISTMAS_SKUS) expect(await offerFor(q, each, now), each).toBe(CHRISTMAS);
      expect(await offerFor(q, sku, start2027 - 1)).toBe(CHRISTMAS);
      for (const each of CHRISTMAS_SKUS) expect(await offerFor(q, each, start2027), each).toBe(NEXT_CHRISTMAS);
      expect(await offerFor(q, sku, start2027 + 40 * DAY)).toBe(NEXT_CHRISTMAS);
      expect(await offerFor(q, SKU, start2027)).toBe(EVENT);
    });
  });

  it('next_december_reuses_the_skus: christmas-2027 takes the same three offers, a 31-day window and publishes; 2026 buyers own theirs', async () => {
    await fixture(async q => {
      const start2026 = Date.now() - 40 * DAY, end2026 = start2026 + 31 * DAY;
      await published(q, start2026, end2026, CHRISTMAS);
      await q`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
      const veteran = await person(q, start2026), newcomer = await person(q, start2026);
      const sku = CHRISTMAS_SKUS[1];
      await eventPaymentClock(q, start2026 + DAY);
      const first = await bought(q, veteran, sku, 'XMAS2026VETERAN');
      expect(await boundEvent(q, first)).toBe(CHRISTMAS);

      const decided = end2026 + 2 * DAY, start2027 = decided + DAY, end2027 = start2027 + 31 * DAY;
      await eventPaymentClock(q, decided);
      expect(await eventReserve(q, newcomer.id, sku)).toEqual({ ok: false, code: 'expired' });
      await nextChristmasDraft(q);
      expect(await q`select sku from private.cosmetic_event_offers where event_id=${NEXT_CHRISTMAS} order by sku`)
        .toEqual([...CHRISTMAS_SKUS].sort().map(each => ({ sku: each })));
      await q`select private.stage_cosmetic_event(${NEXT_CHRISTMAS},to_timestamp(${start2027}::float8/1000),
        to_timestamp(${end2027}::float8/1000),'QA approval')`;
      const [{ message }] = await q`select private.publish_cosmetic_event(${NEXT_CHRISTMAS})::int as message`;
      await q`select private.set_cosmetic_event_checkout_paused(${NEXT_CHRISTMAS},false)`;
      expect((await read(q, newcomer.id)).event).toMatchObject({ id: NEXT_CHRISTMAS, messageId: message, phase: 'announced', checkoutOpen: false });

      await eventPaymentClock(q, start2027);
      const reserved = await eventReserve(q, newcomer.id, sku);
      expect(reserved).toMatchObject({ ok: true, order: { sku, status: 'created' } });
      expect(await boundEvent(q, reserved.order.id)).toBe(NEXT_CHRISTMAS);
      expect(await eventReserve(q, veteran.id, sku)).toEqual({ ok: false, code: 'owned' });
      const { event } = await read(q, veteran.id);
      expect(event).toMatchObject({ id: NEXT_CHRISTMAS, phase: 'active', checkoutOpen: true });
      expect(event.offers).toEqual(CHRISTMAS_SKUS.map(each => ({ sku: each, amountMinor: 299, currency: 'USD', owned: each === sku })));
      expect(await q`select count(*)::int as offers from private.cosmetic_event_offers where event_id=${CHRISTMAS}`).toEqual([{ offers: 3 }]);
    });
  });

  it('old_year_order_settles_against_its_own_event: authorized in 2026 it pays after 2027 opens; authorized after 2026 ended, review', async () => {
    await fixture(async q => {
      const start2026 = Date.now() - 40 * DAY, end2026 = start2026 + 31 * DAY;
      await published(q, start2026, end2026, CHRISTMAS);
      await q`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
      const timely = await person(q, start2026), late = await person(q, start2026), recorded = await person(q, start2026);
      const sku = CHRISTMAS_SKUS[0];
      await eventPaymentClock(q, end2026 - DAY);
      const timelyOrder = await authorized(q, timely, sku, 'XMAS2026TIMELY');
      const lateOrder = (await eventReserve(q, late.id, sku)).order.id as string;
      expect(await eventAttach(q, lateOrder, 'XMAS2026LATE')).toEqual({ ok: true });
      const recordedOrder = (await eventReserve(q, recorded.id, sku)).order.id as string;
      expect(await eventAttach(q, recordedOrder, 'XMAS2026RECORDED')).toEqual({ ok: true });

      const start2027 = end2026 + 3 * DAY;
      await eventPaymentClock(q, end2026 + DAY);
      await nextChristmasDraft(q);
      await q`select private.stage_cosmetic_event(${NEXT_CHRISTMAS},to_timestamp(${start2027}::float8/1000),
        to_timestamp(${start2027 + 31 * DAY}::float8/1000),'QA approval')`;
      await q`select private.publish_cosmetic_event(${NEXT_CHRISTMAS})`;
      await q`select private.set_cosmetic_event_checkout_paused(${NEXT_CHRISTMAS},false)`;
      await eventPaymentClock(q, start2027 + DAY);
      expect(await offerFor(q, sku, start2027 + DAY)).toBe(NEXT_CHRISTMAS);

      // Authorized before 2026 ended: settles as paid against christmas-2026, although christmas-2027 now sells the SKU.
      expect(await eventOutcome(q, timelyOrder, 'XMAS2026TIMELY', 'completed', 'XMAS2026TIMELYCAP')).toMatchObject({ status: 'paid' });
      // A capture attempted after 2026 ended is refused; PayPal completing it anyway goes to review.
      expect(await eventCapture(q, lateOrder, late.id)).toEqual({ status: 'cancelled' });
      expect(await eventOutcome(q, lateOrder, 'XMAS2026LATE', 'completed', 'XMAS2026LATECAP')).toMatchObject({ status: 'review' });
      // An authorization recorded after 2026 ended (inside christmas-2027's sale) is outside its own event's window: review.
      await q`update private.payment_provider_orders set event_capture_authorized_at_ms=${start2027 + DAY}::bigint where order_id=${recordedOrder}`;
      expect(await eventOutcome(q, recordedOrder, 'XMAS2026RECORDED', 'completed', 'XMAS2026RECORDEDCAP')).toMatchObject({ status: 'review' });
      expect(await q`select o.owner_id,p.cosmetic_event_id from public.entitlements e join public.payment_orders o on o.id=e.order_id
        join private.payment_provider_orders p on p.order_id=o.id where e.sku=${sku} and e.status='active'`)
        .toEqual([{ owner_id: timely.id, cosmetic_event_id: CHRISTMAS }]);
    });
  });

  it('wears_christmas_skins_only_when_owned: refused until bought, then worn and shown to the owner, the camp and the profile', async () => {
    await fixture(async q => {
      await christmasSale(q);
      const owner = await fighter(), other = await fighter();
      const [skin] = CHRISTMAS_IDS, sku = `skin:${skin}`;
      expect(await wear(q, owner, skin)).toEqual({ ok: false, code: 'not-found' });
      expect(await wear(q, owner, 'christmas-elf')).toEqual({ ok: false, code: 'invalid' });
      await bought(q, owner, sku, 'XMASWEAR');
      expect(await wear(q, owner, skin)).toEqual({ ok: true, receiptId: expect.any(String), value: { banner: 'none', pet: 'none', skin, ...NO_EXTRAS } });
      expect(await wear(q, other, skin)).toEqual({ ok: false, code: 'not-found' });
      expect(await q`select look_skin,look_skin_refund from public.gladiators where id=${owner.gid}`)
        .toEqual([{ look_skin: skin, look_skin_refund: null }]);
      expect((await q`select state->'looks' as looks from public.owner_state where owner_id=${owner.id}::uuid`)[0].looks)
        .toMatchObject({ skin, owned: [sku], refundedSkin: null });
      await q`set constraints all immediate`;
      expect((await q`select actor->'looks' as looks from public.world_actor_reads where gladiator_id=${owner.gid}`)[0].looks)
        .toEqual({ banner: null, pet: null, skin, ...NO_EXTRAS });
      expect((await q`select profile->'actor'->'looks' as looks from public.public_profile_reads where gladiator_id=${owner.gid}`)[0].looks)
        .toEqual({ banner: null, pet: null, skin, ...NO_EXTRAS });
    });
  });

  it('refund_clears_a_worn_christmas_skin: a full refund takes off the worn skin and remembers it', async () => {
    await fixture(async q => {
      await christmasSale(q);
      const owner = await person(q, Date.now());
      const orderId = await bought(q, owner, 'skin:yule-night-watch', 'XMASREFUND');
      expect(await wear(q, owner, 'yule-night-watch')).toMatchObject({ ok: true, value: { skin: 'yule-night-watch' } });
      expect(await eventOutcome(q, orderId, 'XMASREFUND', 'full-refund', 'XMASREFUNDCAP', 'XMASREFUNDEVENT')).toMatchObject({ status: 'refunded' });
      expect(await q`select look_skin,look_skin_refund from public.gladiators where id=${owner.gid}`)
        .toEqual([{ look_skin: null, look_skin_refund: 'yule-night-watch' }]);
      expect(await q`select status,revoke_reason from public.entitlements where order_id=${orderId}`)
        .toEqual([{ status: 'revoked', revoke_reason: 'refund' }]);
    });
  });

  it('no_installed_skin_list_misses_christmas: every definition that lists the Copper Lantern also lists the three Christmas skins', async () => {
    // Would catch: a function, CHECK or view that admits the Copper Lantern but not a Christmas skin (a new category's live lists).
    const definitions = await sql<{ name: string; definition: string }[]>`
      select 'function '||n.nspname||'.'||p.proname as name, pg_get_functiondef(p.oid) as definition
        from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ('public','private') and p.prokind in ('f','p')
      union all
      select 'constraint '||n.nspname||'.'||t.relname||'.'||c.conname, pg_get_constraintdef(c.oid)
        from pg_constraint c join pg_class t on t.oid=c.conrelid join pg_namespace n on n.oid=t.relnamespace
        where n.nspname in ('public','private') and c.contype='c'
      union all
      select 'view '||n.nspname||'.'||v.relname, pg_get_viewdef(v.oid)
        from pg_class v join pg_namespace n on n.oid=v.relnamespace where n.nspname in ('public','private') and v.relkind in ('v','m')`;
    const lantern = definitions.filter(row => row.definition.includes('copper-lantern'));
    expect(lantern.map(row => row.name).sort()).toEqual([
      'constraint private.entitlement_products.entitlement_products_check',
      'constraint public.gladiators.gladiators_look_skin_check',
      'constraint public.gladiators.gladiators_look_skin_refund_check',
      'constraint public.paid_catalog.paid_catalog_event_skin_price_check',
      'function private.is_event_skin_sku',
      'function public.set_looks',
    ]);
    for (const id of CHRISTMAS_IDS) {
      expect(lantern.filter(row => !row.definition.includes(id)).map(row => row.name), id).toEqual([]);
    }
  });

  it('event_skin_lists_agree: the database and the shared skins domain name the same event skins', async () => {
    expect([...CHRISTMAS_SKIN_IDS]).toEqual([...CHRISTMAS_IDS]);
    expect([...EVENT_SKIN_SKUS].sort()).toEqual([SKU, ...CHRISTMAS_SKUS].sort());
    const skus = [...Object.values(SKINS).map(skin => skin.sku), 'camp-dog', 'season-pass-winter', 'christmas-deer', 'skin:', 'saturnalia-reveler'];
    const rows = await sql<{ sku: string; event: boolean }[]>`select sku, private.is_event_skin_sku(sku) as event
      from unnest(${sql.array(skus)}::text[]) with ordinality listed(sku,n) order by n`;
    expect(rows.map(({ sku, event }) => [sku, event])).toEqual(skus.map(sku => [sku, isEventSkinSku(sku)]));
    expect(rows.filter(row => row.event).map(row => row.sku).sort()).toEqual([...EVENT_SKIN_SKUS].sort());
  });

  it('ships M49 completed from 57-christmas-skins.sql: sections 1-5 verbatim, the restated functions with their ACLs, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, deparses a CHECK, loses the offer key, the indexes or the data,
    // loses or misplaces an ACL statement, or adds any other statement.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_christmas_skins.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_christmas_skins\.sql$/);
    // The 49th migration, after M48 (the Christmas deer).
    expect(all[47]).toBe('20261203150959_christmas_deer.sql');
    expect(all[48]).toBe(files[0]);
    const m49 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m49).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/57-christmas-skins.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m49.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull christmas_skins --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/57-christmas-skins.sql', 'M01-M48']) expect(header, token).toContain(token);

    // SET LOCAL, then the source's sections 1-5 verbatim: the CHECKs as the source writes them, the offer key and its indexes, the
    // two functions outside replay with their ACLs, and the four inserts (data, which the generator does not emit).
    const sections = source.match(/\nbegin;\n\n([^]*?)\n-- BEGIN SQL57 RESTATEMENTS\n/)![1];
    expect(sections.match(/^alter table [^;]*;/gm)).toHaveLength(5);
    expect(sections.match(/^insert into [^;]*;/gm)).toHaveLength(4);
    expect(sections.match(/^(?:drop|create) index [^;]*;/gm)).toEqual(['drop index if exists private.cosmetic_event_offers_event_idx;',
      'create index if not exists cosmetic_event_offers_sku_idx on private.cosmetic_event_offers(sku);']);
    expect(sections.match(/^create or replace function (\w+\.\w+)/gm)).toEqual(['create or replace function private.is_event_skin_sku',
      'create or replace function private.event_offer_for']);
    for (const token of ["when 'event-skin' then sku in ('skin:copper-lantern','skin:saturnalia-reveler','skin:frostbell-legionary','skin:yule-night-watch')",
      'add constraint paid_catalog_event_skin_price_check', 'between 86400 and 2678400', 'primary key (event_id,sku)',
      "('skin:yule-night-watch',299,'USD',null,1,26)", `'christmas-2026','Christmas','${CHRISTMAS_PREVIEW}'`]) {
      expect(sections, token).toContain(token);
    }
    const set = 'SET local check_function_bodies = off;\n\n';
    const prefix = header + '\n' + set + "-- Completion 2: the source's sections 1-5, verbatim.\n" + sections + '\n';
    expect(m49.startsWith(prefix)).toBe(true);
    const rest = m49.slice(prefix.length);
    const blank = (text: string) => text.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));
    const code = blank(rest);
    // The schema reload, last.
    const reload = "notify pgrst, 'reload schema';";
    expect(code.trimEnd().endsWith(reload)).toBe(true);
    expect(code.split(reload)).toHaveLength(2);
    const functionsPart = code.slice(0, code.lastIndexOf(reload));
    // Before it only functions and their ACL statements start a line: no other statement, transaction or data.
    const topLevel = functionsPart.replace(/(\$\w*\$)[^]*?\1/g, '$body$');
    for (const line of topLevel.match(/^[A-Za-z].*$/gm)!) {
      expect(line).toMatch(/^(?:CREATE OR REPLACE FUNCTION |revoke all on function |grant execute on function )/);
    }

    // The source's restated functions, each body character for character, in the generated order, and no other.
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], start: match.index!, end: match.index! + match[0].length }));
    const block = source.match(/\n-- BEGIN SQL57 RESTATEMENTS\n([^]*?)-- END SQL57 RESTATEMENTS\n/)![1];
    const expected = Object.fromEntries(definitions(block).map(({ name, body }) => [name, body]));
    const order = ['public.reserve_payment_order', 'public.set_looks'];
    expect(Object.keys(expected).sort()).toEqual(order);
    const shipped = definitions(rest);
    expect(shipped.map(({ name }) => name)).toEqual(order);
    for (const { name, body } of shipped) expect(body, name).toBe(expected[name]);
    expect(code.match(/^create (?:or replace )?function /gim)).toHaveLength(2);

    // Each restated function's ACL statements from the source, right after it, revoke first; four in all and no other.
    const acls = block.match(/^(?:revoke|grant) [^;]*;/gm)!;
    expect(acls).toHaveLength(4);
    expect(code.match(/^(?:revoke|grant)\b/gim)).toHaveLength(4);
    shipped.forEach(({ name, end }, i) => {
      const own = acls.filter(statement => statement.includes(` ${name}(`));
      expect(own.length, name).toBeGreaterThan(0);
      expect(code.slice(end, shipped[i + 1]?.start ?? code.length).match(/^(?:revoke|grant) [^;]*;/gm), name).toEqual(own);
    });
  });
});
