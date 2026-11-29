import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { account, resetIdentity, sql } from '../fixtures/db.ts';

const restoreSql = readFileSync(new URL('../../scripts/restore-invariants.sql', import.meta.url), 'utf8');
const refused = { code: 'P0001', message: 'live payments require remediation of test-backed grants and unresolved test orders' };
const rollback = Error('discard provenance fixture');
const audit = async (q: TransactionSql) => {
  const [{ restore_check }] = await q.unsafe(restoreSql);
  return JSON.parse(restore_check).invariants.livePaymentProvenance;
};

async function withFixture(run: (q: TransactionSql, owner: string) => Promise<void>) {
  const { id } = await account();
  await expect(sql.begin(async q => {
    await q`update public.payment_settings set checkout_enabled=false, environment='fake' where singleton`;
    await run(q, id);
    throw rollback;
  })).rejects.toBe(rollback);
}

async function order(q: TransactionSql, owner: string, sku: string, environment: string, status: string) {
  const id = randomUUID();
  await q`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
    select ${id},${owner},sku,amount_minor,currency,${environment},'created',0,0 from public.paid_catalog where sku=${sku}`;
  if (status !== 'created') {
    await q`update public.payment_orders set status=${status},paid_at_ms=case when ${status}='paid' then 1::bigint end,
      updated_at_ms=1 where id=${id}`;
  }
  return id;
}

async function grant(q: TransactionSql, owner: string, sku: string, orderId: string) {
  await q`insert into public.entitlements(owner_id,sku,slot,source,order_id,granted_at_ms)
    values(${owner},${sku},1,'paypal',${orderId},1)`;
}

describe('live payment provenance (S-2.0-04)', () => {
  beforeEach(resetIdentity);
  afterAll(() => sql.end());

  it.each(['fake', 'sandbox'])('blocks a switch to live with an active %s grant while checkout is paused', environment =>
    withFixture(async (q, owner) => {
      const orderId = await order(q, owner, 'camp-dog', environment, 'paid');
      await grant(q, owner, 'camp-dog', orderId);
      await expect(q.savepoint(nested => nested`update public.payment_settings set environment='live' where singleton`))
        .rejects.toMatchObject(refused);
      expect(await q`select environment, checkout_enabled from public.payment_settings`).toEqual([
        { environment: 'fake', checkout_enabled: false },
      ]);
    }));

  it.each(['created', 'pending', 'review'])('blocks a switch to live with a %s sandbox order and no grant', status =>
    withFixture(async (q, owner) => {
      await order(q, owner, 'camp-dog', 'sandbox', status);
      await expect(q.savepoint(nested => nested`update public.payment_settings set environment='live', checkout_enabled=true where singleton`))
        .rejects.toMatchObject(refused);
    }));

  it('rejects a contaminated live restore and still lets the operator pause checkout', () =>
    withFixture(async (q, owner) => {
      for (const [environment, sku] of [['fake', 'supporter-banner'], ['sandbox', 'camp-dog']]) {
        await grant(q, owner, sku, await order(q, owner, sku, environment, 'paid'));
      }
      await order(q, owner, 'bag-slots', 'sandbox', 'pending');
      // The restore data loader bypasses triggers; re-enable normal checks before auditing the loaded rows.
      await q`set local session_replication_role = replica`;
      await q`update public.payment_settings set environment='live', checkout_enabled=true where singleton`;
      await q`set local session_replication_role = origin`;
      expect(await audit(q)).toEqual({ ok: false, violations: 3 });
      await q`update public.payment_settings set checkout_enabled=false where singleton`;
      await expect(q.savepoint(nested => nested`update public.payment_settings set checkout_enabled=true where singleton`))
        .rejects.toMatchObject(refused);
    }));

  it('opens live checkout with live, renown and coupon grants plus revoked sandbox history', () =>
    withFixture(async (q, owner) => {
      await grant(q, owner, 'camp-dog', await order(q, owner, 'camp-dog', 'live', 'paid'));
      const historical = await order(q, owner, 'supporter-banner', 'sandbox', 'paid');
      await grant(q, owner, 'supporter-banner', historical);
      await q`update public.entitlements set status='revoked', revoked_at_ms=2, revoke_reason='operator' where order_id=${historical}`;
      await q`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms) values
        (${owner},'bag-slots',1,'renown',null,1),(${owner},'bag-slots',2,'coupon',${randomUUID()},1)`;
      expect(await q`update public.payment_settings set environment='live', checkout_enabled=true where singleton
        returning environment, checkout_enabled`).toEqual([{ environment: 'live', checkout_enabled: true }]);
      expect(await audit(q)).toEqual({ ok: true, violations: 0 });
    }));

  it('keeps the provenance audit and trigger functions owner-only', async () => {
    expect(await sql`select role,
      has_function_privilege(role,'private.live_payment_provenance_violations()','EXECUTE') as audit,
      has_function_privilege(role,'private.guard_live_payment_settings()','EXECUTE') as guard
      from unnest(array['anon','authenticated','service_role']) as roles(role)`).toEqual([
      { role: 'anon', audit: false, guard: false },
      { role: 'authenticated', audit: false, guard: false },
      { role: 'service_role', audit: false, guard: false },
    ]);
  });
});
