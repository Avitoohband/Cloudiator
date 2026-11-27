import { afterAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { account, sql } from '../fixtures/db.ts';
import { SLOT } from '../fixtures/boundary.ts';
import type { PaymentOutcome } from '../../supabase/functions/_shared/contracts/payments.ts';

const EVENT = 'lantern-vigil';
const SKU = 'skin:copper-lantern';
const DAY = 86_400_000;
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

async function published(q: TransactionSql, start: number, end = start + 14 * DAY) {
  const [{ id }] = await q`insert into public.game_messages(kind,title,preview,body,action,published_at_ms)
    values('admin','Lantern Vigil','Win expeditions to earn Vigil Keeper. Copper Lantern goes on sale when the event starts.',
      ${q.json([{ p: 'Lantern Vigil' }])},'open-event',${start - 1}) returning id::int as id`;
  await q`update private.cosmetic_events set status='published',starts_at=to_timestamp(${start}::float8/1000),
    ends_at=to_timestamp(${end}::float8/1000),published_at=to_timestamp(${start - 1}::float8/1000),
    message_id=${id},approval_ref='local fixture',checkout_paused=false where id=${EVENT}`;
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

const eventReserve = (q: TransactionSql, actor: string) => eventPaymentAsService(q, async () => {
  const [{ result }] = await q`select public.reserve_payment_order(${actor}::uuid,${SKU}) as result`;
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
