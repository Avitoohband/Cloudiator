import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { account, admin, anonymous, creation, resetIdentity, sql } from '../fixtures/db.ts';
import { command, equip, settle } from '../fixtures/season-pass-db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';

const sku = 'season-pass-winter';
const invalid = { ok: false, code: 'invalid' };
const notFound = { ok: false, code: 'not-found' };
const start = Date.UTC(2040, 0, 1);
const dayMs = 86_400_000;
const date = (offset: number, milliseconds = 0) => new Date(start + offset * dayMs + milliseconds).toISOString();
const database = createDatabase(admin);
const rollbackOnly = new Error('roll back the local season and test clock');

async function fighter() {
  const owner = await account();
  const result = await database.createGladiator({ userId: owner.id }, creation('Pass ' + randomUUID().slice(0, 8)));
  if (!result.ok) throw Error(`character creation: ${result.code}`);
  return { ...owner, gladiatorId: result.value.gladiatorId };
}

async function scenario(run: (q: TransactionSql, seasonId: string) => Promise<void>) {
  try {
    await sql.begin(async q => {
      // The stand-in is installed only inside this rollback transaction. No other database session observes it.
      await q`create or replace function private.season_pass_now() returns timestamptz
        language sql volatile security invoker set search_path='' as
        $$ select current_setting('cloudiator.test_season_pass_now')::timestamptz $$`;
      await clock(q, 0);
      const [season] = await q`update private.season_passes set starts_at=${date(0)}::timestamptz,
        sales_end_at=${date(26)}::timestamptz, ends_at=${date(28)}::timestamptz, claims_end_at=${date(35)}::timestamptz,
        status='published' where access_sku=${sku} and status='draft' returning id`;
      await q`update public.payment_settings set checkout_enabled=true, environment='fake' where singleton`;
      await run(q, season.id as string);
      throw rollbackOnly;
    });
  } catch (error) {
    if (error !== rollbackOnly) throw error;
  }
}

async function clock(q: TransactionSql, offset: number, milliseconds = 0) {
  await q`select set_config('cloudiator.test_season_pass_now',${date(offset, milliseconds)},true)`;
}

const request = (owner: Awaited<ReturnType<typeof fighter>>, seasonId: string, milestoneId?: string, operationId = randomUUID()) => ({
  kind: milestoneId ? 'claim-season-reward' : 'claim-season-day', operationId, seasonId, gladiatorId: owner.gladiatorId,
  ...(milestoneId ? { milestoneId } : {}),
});

async function state(q: TransactionSql, actorId: string | null = null) {
  const [row] = await q`select public.season_pass_state(${actorId}::uuid) as state`;
  return row.state;
}

async function earnDays(q: TransactionSql, owner: Awaited<ReturnType<typeof fighter>>, seasonId: string, count: number) {
  for (let offset = 0; offset < count; offset++) {
    await clock(q, offset);
    expect(await command(q, owner.id, request(owner, seasonId))).toMatchObject({ ok: true });
  }
}

const receipt = (seasonId: string, milestoneId?: string) => ({ ok: true, receiptId: expect.any(String),
  value: { seasonId, ...(milestoneId ? { milestoneId } : {}) } });

async function reserve(q: TransactionSql, actorId: string) {
  const [row] = await q`select public.reserve_payment_order(${actorId}::uuid,${sku}) as result`;
  return row.result;
}

async function startCapture(q: TransactionSql, orderId: string, actorId: string | null) {
  const [row] = await q`select public.begin_payment_capture(${orderId}::uuid,${actorId}::uuid) as result`;
  return row.result;
}

async function attachOrder(q: TransactionSql, orderId: string, providerOrderId: string) {
  const [row] = await q`select public.attach_payment_order(${orderId}::uuid,${providerOrderId},'http://127.0.0.1/checkoutnow') as result`;
  return row.result;
}

async function openOrder(q: TransactionSql, actorId: string) {
  const reserved = await reserve(q, actorId);
  expect(reserved).toMatchObject({ ok: true, order: { sku, amountMinor: 499, currency: 'USD', status: 'created' } });
  const orderId = reserved.order.id as string;
  const providerOrderId = `ORDER-${randomUUID()}`;
  const captureId = `CAPTURE-${randomUUID()}`;
  expect(await attachOrder(q, orderId, providerOrderId)).toEqual({ ok: true });
  return { orderId, providerOrderId, captureId };
}

const looks = async (q: TransactionSql, actorId: string) =>
  (await q`select state->'looks' as looks from public.owner_state where owner_id=${actorId}::uuid`)[0].looks;

async function visibleLooks(q: TransactionSql, gladiatorId: string) {
  await q`set constraints all immediate`;
  return (await q`select actor->'looks' as looks from public.world_actor_reads where gladiator_id=${gladiatorId}::uuid`)[0].looks;
}

describe('Season pass (SQL40)', () => {
  beforeEach(resetIdentity);
  afterAll(async () => { await sql.end(); });

  it('ships dormant and keeps the preview and command RPCs backend-only', async () => {
    expect((await admin.rpc('season_pass_state', { actor_id: null })).data).toMatchObject({ season: null, progress: null, phase: 'empty', checkoutOpen: false });
    const owner = await fighter();
    for (const client of [anonymous, owner.client]) {
      expect((await client.rpc('season_pass_state', { actor_id: owner.id })).error?.code).toBe('42501');
      expect((await client.rpc('season_pass_command', { actor_id: owner.id, operation_id: randomUUID(), input: {} })).error?.code).toBe('42501');
      expect((await client.from('entitlements').insert({ owner_id: owner.id, sku: 'oak-banner' })).error?.code).toBe('42501');
    }
    expect((await owner.client.from('paid_catalog').select('sku').eq('sku', sku)).data).toEqual([]);
  });

  it('uses the service role grants for claims, payment settlement in grace, and effective Looks', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await q`set local role service_role`;
      await earnDays(q, owner, seasonId, 7);
      const order = await openOrder(q, owner.id);
      await clock(q, 28);
      expect(await startCapture(q, order.orderId, owner.id)).toMatchObject({ captureKey: expect.any(String) });
      expect(await settle(q, order, 'completed')).toMatchObject({ status: 'paid' });
      expect(await state(q, owner.id)).toMatchObject({ phase: 'grace', progress: { access: 'active' } });
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-banner'))).toMatchObject(receipt(seasonId, 'ember-banner'));
      expect(await equip(q, owner, 'ember-banner', 'none')).toMatchObject({ ok: true });
      const skin = 'ashroad-ronin';
      const skinSku = 'skin:ashroad-ronin';
      const buySkin = async () => {
        const [{ result }] = await q`select public.reserve_payment_order(${owner.id},${skinSku}) as result`;
        expect(result).toMatchObject({ ok: true, order: { sku: skinSku, amountMinor: 299 } });
        const orderId = result.order.id as string;
        const providerOrderId = `ORDER-${randomUUID()}`;
        expect(await attachOrder(q, orderId, providerOrderId)).toEqual({ ok: true });
        expect(await startCapture(q, orderId, owner.id)).toMatchObject({ captureKey: expect.any(String) });
        const fact = { orderId, providerOrderId, captureId: `CAPTURE-${randomUUID()}`, environment: 'fake',
          kind: 'completed', eventId: null, eventType: null, amountMinor: 299, currency: 'USD' };
        const [settled] = await q`select public.apply_payment_outcome(${q.json(fact)}) as result`;
        expect(settled.result).toMatchObject({ status: 'paid' });
        return fact;
      };
      const wearSkin = async () => {
        const operationId = randomUUID();
        const [worn] = await q`select public.set_looks(${owner.id},${operationId},
          ${q.json({ command: { kind: 'set-looks', operationId, skin } })}) as result`;
        expect(worn.result).toMatchObject({ ok: true, value: { banner: 'ember-banner', pet: 'none', skin } });
      };
      const purchase = await buySkin();
      await wearSkin();
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'ember-banner', pet: null, skin });
      const [revokedSkin] = await q`select public.apply_payment_outcome(${q.json({ ...purchase, kind: 'full-refund' })}) as result`;
      expect(revokedSkin.result).toMatchObject({ status: 'refunded' });
      expect(await looks(q, owner.id)).toMatchObject({ banner: 'ember-banner', skin: null, owned: ['ember-banner'], refundedSkin: skin });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'ember-banner', pet: null, skin: null });
      await buySkin();
      await wearSkin();
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await looks(q, owner.id)).toMatchObject({ banner: 'none', skin, owned: [skinSku], refundedSkin: null });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin });
    });
  });

  it('uses half-open UTC windows and preserves only the latest visible archived preview', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await clock(q, 0, -1);
      expect(await state(q)).toMatchObject({ phase: 'empty', season: null });
      expect(await reserve(q, owner.id)).toEqual(invalid);
      expect(await q`select id from public.payment_orders where owner_id=${owner.id}::uuid`).toHaveLength(0);
      expect(await command(q, owner.id, request(owner, seasonId))).toEqual(invalid);
      await clock(q, 0);
      const preview = await state(q);
      expect(preview).toMatchObject({ phase: 'sale', progress: null, remainingDays: 28, utcDay: '2040-01-01',
        season: { id: seasonId, amountMinor: 499, rewards: [{ sku: 'oak-banner' }, { sku: 'pine-banner' }, { sku: 'ember-banner' }, { sku: 'ember-hound' }] } });
      expect(await state(q, owner.id)).toMatchObject({ progress: { claimedDays: 0, dayClaimable: true } });
      await clock(q, 26, -1);
      expect(await state(q)).toMatchObject({ phase: 'sale', checkoutOpen: true, remainingDays: 3 });
      await clock(q, 26);
      expect(await reserve(q, owner.id)).toEqual(invalid);
      expect(await state(q)).toMatchObject({ phase: 'active', checkoutOpen: false, remainingDays: 2 });
      await clock(q, 28, -1);
      expect(await command(q, owner.id, request(owner, seasonId))).toMatchObject(receipt(seasonId));
      await clock(q, 28);
      expect(await command(q, owner.id, request(owner, seasonId))).toEqual(invalid);
      expect(await state(q, owner.id)).toMatchObject({ phase: 'grace', remainingDays: 0, progress: { dayClaimable: false } });
      await clock(q, 35, -1);
      expect(await state(q)).toMatchObject({ phase: 'grace' });
      await clock(q, 35);
      expect(await state(q)).toMatchObject({ phase: 'archived' });
      await q`update private.season_passes set status='hidden' where id=${seasonId}::uuid`;
      expect(await state(q)).toMatchObject({ phase: 'empty', season: null });
    });
  });

  it('claims once per owner and UTC date, across gaps, with independent Daily reward and no gameplay ledger writes', async () => {
    const owner = await fighter(), outsider = await fighter();
    await scenario(async (q, seasonId) => {
      const first = request(owner, seasonId);
      const claimed = await command(q, owner.id, first);
      expect(claimed).toMatchObject(receipt(seasonId));
      expect(await command(q, owner.id, first)).toEqual(claimed);
      expect(await command(q, owner.id, request(owner, seasonId))).toEqual(claimed);
      expect(await command(q, owner.id, { ...first, seasonId: randomUUID() })).toEqual({ ok: false, code: 'conflict' });
      expect(await command(q, owner.id, request(owner, randomUUID()))).toEqual(notFound);
      expect(await command(q, outsider.id, request(owner, seasonId))).toEqual(notFound);
      expect(await command(q, owner.id, { ...request(owner, seasonId), utcDay: '2040-01-01' } as ReturnType<typeof request>)).toEqual(invalid);
      await clock(q, 2);
      expect(await command(q, owner.id, first)).toEqual(claimed);
      expect(await command(q, owner.id, request(owner, seasonId))).toMatchObject(receipt(seasonId));
      expect(await state(q, owner.id)).toMatchObject({ progress: { claimedDays: 2, claimedToday: true, dayClaimable: false, access: 'none' } });
      expect(await state(q, outsider.id)).toMatchObject({ progress: { claimedDays: 0, dayClaimable: true } });
      expect((await q`select gladiator_id from public.operation_receipts where operation_id=${first.operationId}::uuid`)[0].gladiator_id).toBeNull();
      const [before] = await q`select (select count(*)::int from public.daily_rewards) as daily,
        (select count(*)::int from public.wallet_ledger where gladiator_id=${owner.gladiatorId}::uuid) as ledger,
        (select count(*)::int from public.operation_receipts where owner_id=${owner.id}::uuid and request->>'kind'='claim-season-day') as receipts`;
      expect(before).toEqual({ daily: 0, ledger: 1, receipts: 2 }); // The existing character-creation credit is the only ledger row.
    });
  });

  it('grants only the earned free reward, once, through grace without auto-equipping it', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 7);
      expect(await command(q, owner.id, request(owner, seasonId, 'pine-banner'))).toEqual(invalid);
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-banner'))).toEqual(invalid);
      expect(await command(q, owner.id, request(owner, seasonId, sku))).toEqual(notFound);
      await clock(q, 35, -1);
      const claim = request(owner, seasonId, 'oak-banner');
      const result = await command(q, owner.id, claim);
      expect(result).toMatchObject(receipt(seasonId, 'oak-banner'));
      expect(await looks(q, owner.id)).toEqual({ banner: null, pet: null, skin: null, refundedSkin: null, bagSlotsBought: 0, owned: ['oak-banner'] });
      expect(await equip(q, owner, 'pine-banner', 'none')).toEqual(invalid);
      expect(await equip(q, owner, 'oak-banner', 'none')).toMatchObject({ ok: true });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'oak-banner', pet: null, skin: null });
      await clock(q, 35);
      expect(await command(q, owner.id, claim)).toEqual(result);
      expect(await command(q, owner.id, request(owner, seasonId, 'oak-banner'))).toEqual(result);
      expect((await q`select sku,slot,source,status from public.entitlements where owner_id=${owner.id}::uuid`)).toEqual([
        { sku: 'oak-banner', slot: 1, source: 'season-pass', status: 'active' },
      ]);
    });
  });

  it('refuses a fresh earned reward after grace without consuming a receipt or grant', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 21);
      await clock(q, 35, -1);
      expect(await state(q, owner.id)).toMatchObject({ phase: 'grace', progress: { claimedDays: 21, rewards: expect.arrayContaining([
        expect.objectContaining({ milestoneId: 'pine-banner', claimed: false, claimable: true }),
      ]) } });
      const fresh = request(owner, seasonId, 'pine-banner');
      await clock(q, 35);
      expect(await command(q, owner.id, fresh)).toEqual(invalid);
      expect(await q`select id from private.season_pass_reward_claims where owner_id=${owner.id}::uuid`).toHaveLength(0);
      expect(await q`select id from public.entitlements where owner_id=${owner.id}::uuid`).toHaveLength(0);
      expect(await q`select operation_id from public.operation_receipts where operation_id=${fresh.operationId}::uuid`).toHaveLength(0);
    });
  });

  it('supersedes an old higher-priced open order and prevents a second capture while a late completion is reviewed', async () => {
    const owner = await fighter();
    await scenario(async q => {
      const old = await openOrder(q, owner.id);
      await q`update public.paid_catalog set amount_minor=399 where sku=${sku}`;
      const replacement = await reserve(q, owner.id);
      expect(replacement).toMatchObject({ ok: true, order: { sku, status: 'created', amountMinor: 399, approvalUrl: null } });
      expect(replacement.order.id).not.toBe(old.orderId);
      const replacementId = replacement.order.id as string;
      expect(await attachOrder(q, replacementId, `ORDER-${randomUUID()}`)).toEqual({ ok: true });
      expect(await startCapture(q, old.orderId, owner.id)).toEqual({ status: 'cancelled' });
      expect(await settle(q, old, 'completed')).toMatchObject({ status: 'review' });
      expect(await reserve(q, owner.id)).toMatchObject({ ok: true, order: { id: old.orderId, status: 'review', approvalUrl: null } });
      expect(await startCapture(q, replacementId, owner.id)).toEqual({ status: 'cancelled' });
      expect(await q`select id from public.entitlements where owner_id=${owner.id}::uuid`).toHaveLength(0);
      expect(await settle(q, old, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await reserve(q, owner.id)).toMatchObject({ ok: true, order: { status: 'created', amountMinor: 399 } });
    });
  });

  it('rejects a delayed provider attach and a direct capture when their unpaid prices are stale', async () => {
    const owner = await fighter(), other = await fighter();
    await scenario(async q => {
      const oldOpen = await openOrder(q, owner.id);
      const oldCreated = await reserve(q, other.id);
      expect(oldCreated).toMatchObject({ ok: true, order: { amountMinor: 499, status: 'created' } });
      await q`update public.paid_catalog set amount_minor=599 where sku=${sku}`;
      expect(await attachOrder(q, oldCreated.order.id, `ORDER-${randomUUID()}`)).toEqual({ ok: false, code: 'conflict' });
      expect(await startCapture(q, oldOpen.orderId, owner.id)).toEqual({ status: 'cancelled' });
      expect(await q`select distinct status from public.payment_orders where sku=${sku}`).toEqual([{ status: 'cancelled' }]);
      const beforeAttach = await reserve(q, other.id);
      expect(beforeAttach).toMatchObject({ ok: true, order: { amountMinor: 599, status: 'created' } });
      await q`update public.paid_catalog set amount_minor=399 where sku=${sku}`;
      const replacement = await reserve(q, other.id);
      expect(replacement).toMatchObject({ ok: true, order: { amountMinor: 399, status: 'created' } });
      expect(replacement.order.id).not.toBe(beforeAttach.order.id);
      const providerOrderId = `ORDER-${randomUUID()}`;
      expect(await attachOrder(q, beforeAttach.order.id, providerOrderId)).toEqual({ ok: false, code: 'conflict' });
      expect(await q`select provider_order_id,approval_url from private.payment_provider_orders where order_id=${beforeAttach.order.id}::uuid`)
        .toEqual([{ provider_order_id: providerOrderId, approval_url: null }]);
    });
  });

  it('keeps the frozen price and its single order while a seasonal capture is being verified', async () => {
    const owner = await fighter();
    await scenario(async q => {
      const order = await openOrder(q, owner.id);
      expect(await startCapture(q, order.orderId, owner.id)).toMatchObject({ captureKey: expect.any(String), amountMinor: 499 });
      await q`update public.paid_catalog set amount_minor=399 where sku=${sku}`;
      expect(await reserve(q, owner.id)).toMatchObject({ ok: true, order: { id: order.orderId, status: 'capturing', amountMinor: 499, approvalUrl: null } });
      expect(await settle(q, order, 'pending')).toMatchObject({ status: 'pending' });
      expect(await reserve(q, owner.id)).toMatchObject({ ok: true, order: { id: order.orderId, status: 'pending', amountMinor: 499, approvalUrl: null } });
      expect(await q`select id from public.payment_orders where owner_id=${owner.id}::uuid`).toEqual([{ id: order.orderId }]);
      expect(await settle(q, order, 'completed')).toMatchObject({ status: 'paid' });
      expect(await reserve(q, owner.id)).toEqual({ ok: false, code: 'owned' });
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
    });
  });

  it('unlocks earned paid milestones only on settlement, revokes their use and restores them on a confirmed repurchase', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 21);
      const order = await openOrder(q, owner.id);
      expect(await startCapture(q, order.orderId, owner.id)).toMatchObject({ providerOrderId: order.providerOrderId, captureKey: expect.any(String) });
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-hound'))).toEqual(invalid);
      expect(await settle(q, order, 'completed')).toMatchObject({ ok: true, status: 'paid' });
      expect(await reserve(q, owner.id)).toEqual({ ok: false, code: 'owned' });
      expect(await command(q, owner.id, request(owner, seasonId, 'pine-banner'))).toMatchObject(receipt(seasonId, 'pine-banner'));
      const paidClaim = request(owner, seasonId, 'ember-banner');
      const result = await command(q, owner.id, paidClaim);
      expect(result).toMatchObject(receipt(seasonId, 'ember-banner'));
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-hound'))).toMatchObject(receipt(seasonId, 'ember-hound'));
      expect(await equip(q, owner, 'ember-banner', 'ember-hound')).toMatchObject({ ok: true });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'ember-banner', pet: 'ember-hound', skin: null });
      expect(await settle(q, order, 'partial-refund')).toMatchObject({ status: 'review' });
      expect(await state(q, owner.id)).toMatchObject({ progress: { access: 'active' } });
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await command(q, owner.id, paidClaim)).toEqual(result);
      expect(await state(q, owner.id)).toMatchObject({ progress: { access: 'revoked' } });
      expect(await looks(q, owner.id)).toEqual({ banner: 'none', pet: null, skin: null, refundedSkin: null, bagSlotsBought: 0, owned: ['pine-banner'] });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: null });
      expect(await equip(q, owner, 'ember-banner', 'ember-hound')).toEqual(invalid);
      const repurchase = await openOrder(q, owner.id);
      expect(await settle(q, repurchase, 'completed')).toMatchObject({ status: 'paid' });
      expect(await looks(q, owner.id)).toEqual({ banner: 'none', pet: null, skin: null, refundedSkin: null,
        bagSlotsBought: 0, owned: ['ember-banner', 'ember-hound', 'pine-banner'] });
      expect(await equip(q, owner, 'pine-banner', 'ember-hound')).toMatchObject({ ok: true });
      expect(await settle(q, repurchase, 'reversal')).toMatchObject({ status: 'reversed' });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'pine-banner', pet: null, skin: null });
    });
  });

  it('rolls back the milestone claim and command receipt when its entitlement grant fails', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 7);
      const claim = request(owner, seasonId, 'oak-banner');
      await q`alter table public.entitlements add constraint test_reject_oak_banner check (sku<>'oak-banner')`;
      await expect(q.savepoint(nested => command(nested, owner.id, claim))).rejects.toMatchObject({ code: '23514' });
      expect(await q`select id from private.season_pass_reward_claims where owner_id=${owner.id}::uuid`).toHaveLength(0);
      expect(await q`select operation_id from public.operation_receipts where operation_id=${claim.operationId}::uuid`).toHaveLength(0);
      await q`alter table public.entitlements drop constraint test_reject_oak_banner`;
      expect(await command(q, owner.id, claim)).toMatchObject(receipt(seasonId, 'oak-banner'));
    });
  });

  it('keeps published dates and rewards immutable and reserves access for verified payment', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await expect(q.savepoint(nested => nested`update private.season_passes set version=2 where id=${seasonId}::uuid`))
        .rejects.toMatchObject({ code: 'P0001' });
      await expect(q.savepoint(nested => nested`update private.season_pass_milestones set required_days=8
        where season_id=${seasonId}::uuid and milestone_id='oak-banner'`)).rejects.toMatchObject({ code: 'P0001' });
      await expect(q.savepoint(nested => nested`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
        values(${owner.id}::uuid,${sku},1,'renown',0)`)).rejects.toMatchObject({ code: '23514' });
      await expect(q.savepoint(nested => nested`select * from private.create_coupon('CAMP-ZZ99-YYYY-ZZZZ-YYYY',${sku},1,${start},'test')`))
        .rejects.toMatchObject({ code: '23514' });
      await expect(q.savepoint(nested => nested`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
        values(${owner.id}::uuid,'oak-banner',1,'renown',0)`)).rejects.toMatchObject({ code: '23514' });
    });
  });

  it('checks the UTC cutoff again when the claim waited for the account lock', async () => {
    const owner = await fighter();
    let unlock!: () => void;
    let announceLock!: () => void;
    const hold = new Promise<void>(resolve => { unlock = resolve; });
    const lockReady = new Promise<void>(resolve => { announceLock = resolve; });
    const blocker = sql.begin(async connection => {
      await connection`select pg_advisory_xact_lock(hashtextextended(${owner.id},0))`;
      announceLock();
      await hold;
    });
    await lockReady;
    try {
      await scenario(async (q, seasonId) => {
        await q`create or replace function private.season_pass_now() returns timestamptz
          language sql volatile security invoker set search_path='' as $$
          select current_setting('cloudiator.test_season_pass_now')::timestamptz
            + (clock_timestamp()-current_setting('cloudiator.test_season_pass_wall')::timestamptz)
          $$`;
        const [{ pid }] = await q`select pg_backend_pid() as pid`;
        await clock(q, 28, -1500);
        await q`select set_config('cloudiator.test_season_pass_wall',clock_timestamp()::text,true)`;
        const claim = request(owner, seasonId);
        const pending = command(q, owner.id, claim);
        // Confirm that a real connection reached the account lock before moving past the simulated cutoff.
        let waiting = false;
        for (let attempt = 0; attempt < 50; attempt++) {
          [{ waiting }] = await sql`select cardinality(pg_blocking_pids(${pid}))>0 as waiting` as unknown as { waiting: boolean }[];
          if (waiting) break;
          await new Promise(resolve => setTimeout(resolve, 20));
        }
        await new Promise(resolve => setTimeout(resolve, 1550));
        unlock();
        expect(await pending).toEqual(invalid);
        expect(waiting).toBe(true);
        expect(await q`select receipt_id from private.season_pass_days where owner_id=${owner.id}::uuid`).toHaveLength(0);
      });
    } finally {
      unlock();
      await blocker;
    }
  }, 12_000);

  it('rechecks during grace while paused and routes a new capture discovered at the deadline to review', async () => {
    const owner = await fighter(), outsider = await fighter();
    await scenario(async (q, seasonId) => {
      await clock(q, 26, -1);
      const order = await openOrder(q, owner.id);
      const late = await openOrder(q, outsider.id);
      await q`update public.payment_settings set checkout_enabled=false where singleton`;
      expect(await reserve(q, owner.id)).toEqual({ ok: false, code: 'paused' });
      await clock(q, 35, -1);
      const started = await startCapture(q, order.orderId, owner.id);
      expect(started).toMatchObject({ captureKey: expect.any(String) });
      expect(await startCapture(q, order.orderId, null)).toMatchObject({ captureKey: started.captureKey });
      expect(await startCapture(q, order.orderId, outsider.id)).toEqual(notFound);
      await clock(q, 35);
      expect(await startCapture(q, order.orderId, null)).toEqual({ status: 'capturing' });
      expect(await startCapture(q, late.orderId, outsider.id)).toEqual({ status: 'cancelled' });
      await q`update private.payment_provider_orders set checked_at_ms=floor(extract(epoch from clock_timestamp())*1000)::bigint-700000
        where order_id=${order.orderId}::uuid`;
      expect((await q`select public.payment_orders_due(20) as orders`)[0].orders).toEqual([]);
      await q`update private.payment_provider_orders set checked_at_ms=checked_at_ms-86400000 where order_id=${order.orderId}::uuid`;
      expect((await q`select public.payment_orders_due(20) as orders`)[0].orders).toMatchObject([{ orderId: order.orderId, status: 'capturing' }]);
      expect(await settle(q, order, 'completed')).toMatchObject({ status: 'review' });
      expect(await settle(q, late, 'completed')).toMatchObject({ status: 'review' });
      expect(await state(q, owner.id)).toMatchObject({ phase: 'archived', progress: { access: 'none' } });
      expect(await q`select id from public.entitlements where sku=${sku}`).toHaveLength(0);
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await command(q, owner.id, request(owner, seasonId, 'oak-banner'))).toEqual(invalid);
    });
  });
});
