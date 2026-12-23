import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { TransactionSql } from 'postgres';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { account, admin, anonymous, creation, resetIdentity, sql } from '../fixtures/db.ts';
import { command, equip, settle } from '../fixtures/season-pass-db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { STORED_COUNTERS } from '../../supabase/functions/_shared/domain/titles.ts';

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

/** Buys the pass and settles the payment as completed. */
async function buyPass(q: TransactionSql, actorId: string) {
  const order = await openOrder(q, actorId);
  expect(await startCapture(q, order.orderId, actorId)).toMatchObject({ captureKey: expect.any(String) });
  expect(await settle(q, order, 'completed')).toMatchObject({ status: 'paid' });
  return order;
}

/** 2.0.4 (SQL70): every look also carries the weapon skin and the two eyes, and the owner's the dye stock; none are worn or held here.
 * 2.0.7 (SQL74 A): the owner's also carry the choice to leave the pet in camp and each pet's words (none written here). */
const NO_EXTRAS = { weaponSkin: null, showWeapon: false, showShield: false };
const NO_OWNER_EXTRAS = { ...NO_EXTRAS, dyes: { unused: {}, running: {} }, petStays: false, pets: {} };
const looks = async (q: TransactionSql, actorId: string) =>
  (await q`select state->'looks' as looks from public.owner_state where owner_id=${actorId}::uuid`)[0].looks;

async function visibleLooks(q: TransactionSql, gladiatorId: string) {
  await q`set constraints all immediate`;
  return (await q`select actor->'looks' as looks from public.world_actor_reads where gladiator_id=${gladiatorId}::uuid`)[0].looks;
}

beforeEach(resetIdentity);
afterAll(async () => { await sql.end(); });

describe('Season pass (SQL40)', () => {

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
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'ember-banner', pet: null, skin, ...NO_EXTRAS });
      const [revokedSkin] = await q`select public.apply_payment_outcome(${q.json({ ...purchase, kind: 'full-refund' })}) as result`;
      expect(revokedSkin.result).toMatchObject({ status: 'refunded' });
      expect(await looks(q, owner.id)).toMatchObject({ banner: 'ember-banner', skin: null, owned: ['ember-banner'], refundedSkin: skin });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'ember-banner', pet: null, skin: null, ...NO_EXTRAS });
      await buySkin();
      await wearSkin();
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await looks(q, owner.id)).toMatchObject({ banner: 'none', skin, owned: [skinSku], refundedSkin: null });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin, ...NO_EXTRAS });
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
        season: { id: seasonId, amountMinor: 499, rewards: [{ sku: 'oak-banner' }, { sku: 'pine-banner' }, { sku: 'winter-supporter' },
          { sku: 'ember-banner' }, { sku: 'skin:frostbell-legionary' }, { sku: 'ember-hound' }, { sku: 'christmas-deer' }] } });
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
      expect(await looks(q, owner.id)).toEqual({ banner: null, pet: null, skin: null, refundedSkin: null, bagSlotsBought: 0, owned: ['oak-banner'], ...NO_OWNER_EXTRAS });
      expect(await equip(q, owner, 'pine-banner', 'none')).toEqual(invalid);
      expect(await equip(q, owner, 'oak-banner', 'none')).toMatchObject({ ok: true });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'oak-banner', pet: null, skin: null, ...NO_EXTRAS });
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
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'ember-banner', pet: 'ember-hound', skin: null, ...NO_EXTRAS });
      expect(await settle(q, order, 'partial-refund')).toMatchObject({ status: 'review' });
      expect(await state(q, owner.id)).toMatchObject({ progress: { access: 'active' } });
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await command(q, owner.id, paidClaim)).toEqual(result);
      expect(await state(q, owner.id)).toMatchObject({ progress: { access: 'revoked' } });
      expect(await looks(q, owner.id)).toEqual({ banner: 'none', pet: null, skin: null, refundedSkin: null, bagSlotsBought: 0, owned: ['pine-banner'], ...NO_OWNER_EXTRAS });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
      expect(await equip(q, owner, 'ember-banner', 'ember-hound')).toEqual(invalid);
      const repurchase = await openOrder(q, owner.id);
      expect(await settle(q, repurchase, 'completed')).toMatchObject({ status: 'paid' });
      expect(await looks(q, owner.id)).toEqual({ banner: 'none', pet: null, skin: null, refundedSkin: null,
        bagSlotsBought: 0, owned: ['ember-banner', 'ember-hound', 'pine-banner'], ...NO_OWNER_EXTRAS });
      expect(await equip(q, owner, 'pine-banner', 'ember-hound')).toMatchObject({ ok: true });
      expect(await settle(q, repurchase, 'reversal')).toMatchObject({ status: 'reversed' });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: 'pine-banner', pet: null, skin: null, ...NO_EXTRAS });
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

  it('keeps published dates and rewards immutable and reserves access for verified payment or a code', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await expect(q.savepoint(nested => nested`update private.season_passes set version=2 where id=${seasonId}::uuid`))
        .rejects.toMatchObject({ code: 'P0001' });
      await expect(q.savepoint(nested => nested`update private.season_pass_milestones set required_days=8
        where season_id=${seasonId}::uuid and milestone_id='oak-banner'`)).rejects.toMatchObject({ code: 'P0001' });
      await expect(q.savepoint(nested => nested`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
        values(${owner.id}::uuid,${sku},1,'renown',0)`)).rejects.toMatchObject({ code: '23514' });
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

  // Patch 2.0.2 (SQL56, M48): the Christmas deer joins the cosmetic track at 25 claimed days, and the sale may end early.
  it('deer_claims_at_25_days_once: 24 claimed days are refused, the 25th grants the deer once and a second claim replays', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 24);
      await buyPass(q, owner.id);
      const early = request(owner, seasonId, 'christmas-deer');
      expect(await command(q, owner.id, early)).toEqual(invalid);
      expect(await q`select operation_id from public.operation_receipts where operation_id=${early.operationId}::uuid`).toHaveLength(0);
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-hound'))).toMatchObject(receipt(seasonId, 'ember-hound'));
      const deerRow = (claimed: boolean, claimable: boolean) => expect.objectContaining({ track: 'cosmetic', milestoneId: 'christmas-deer',
        requiredDays: 25, sku: 'christmas-deer', claimed, claimable });
      expect(await state(q, owner.id)).toMatchObject({ progress: { claimedDays: 24, rewards: expect.arrayContaining([deerRow(false, false)]) } });
      await clock(q, 24);
      expect(await command(q, owner.id, request(owner, seasonId))).toMatchObject(receipt(seasonId));
      expect(await state(q, owner.id)).toMatchObject({ progress: { claimedDays: 25, rewards: expect.arrayContaining([deerRow(false, true)]) } });
      const claim = request(owner, seasonId, 'christmas-deer');
      const granted = await command(q, owner.id, claim);
      expect(granted).toMatchObject(receipt(seasonId, 'christmas-deer'));
      expect(await command(q, owner.id, claim)).toEqual(granted);
      expect(await command(q, owner.id, request(owner, seasonId, 'christmas-deer'))).toEqual(granted);
      expect(await q`select sku,slot,source,status,requires_access_sku from public.entitlements
        where owner_id=${owner.id}::uuid and sku='christmas-deer'`).toEqual([
        { sku: 'christmas-deer', slot: 1, source: 'season-pass', status: 'active', requires_access_sku: sku },
      ]);
      expect(await q`select track_id,milestone_id from private.season_pass_reward_claims
        where owner_id=${owner.id}::uuid and reward_sku='christmas-deer'`).toEqual([{ track_id: 'cosmetic', milestone_id: 'christmas-deer' }]);
      expect(await state(q, owner.id)).toMatchObject({ progress: { rewards: expect.arrayContaining([deerRow(true, false)]) } });
      expect(await looks(q, owner.id)).toMatchObject({ pet: null, owned: ['christmas-deer', 'ember-hound'] });
    });
  });

  it('pass_sale_end_bounds: the sale may end before the pass does, never before its start or within 2 days of its end', async () => {
    const owner = await fighter(), late = await fighter();
    const startsAt = '2026-12-10T00:00:00Z', endsAt = '2027-01-07T00:00:00Z', claimsEndAt = '2027-01-14T00:00:00Z';
    const publish = (q: TransactionSql, salesEndAt: string) => q`update private.season_passes set starts_at=${startsAt}::timestamptz,
      sales_end_at=${salesEndAt}::timestamptz, ends_at=${endsAt}::timestamptz, claims_end_at=${claimsEndAt}::timestamptz,
      status='published' where access_sku=${sku} and status='draft' returning id`;
    const at = (q: TransactionSql, time: string) => q`select set_config('cloudiator.test_season_pass_now',${time},true)`;
    try {
      await sql.begin(async q => {
        await q`create or replace function private.season_pass_now() returns timestamptz
          language sql volatile security invoker set search_path='' as
          $$ select current_setting('cloudiator.test_season_pass_now')::timestamptz $$`;
        await at(q, startsAt);
        await q`update public.payment_settings set checkout_enabled=true, environment='fake' where singleton`;
        // Before the start, at the start, and later than 2 days before the end (just after, and at the end itself).
        for (const salesEndAt of ['2026-12-09T23:59:59Z', startsAt, '2027-01-05T00:00:01Z', endsAt]) {
          await expect(q.savepoint(nested => publish(nested, salesEndAt)), salesEndAt).rejects.toMatchObject({ code: '23514' });
        }
        const [published] = await publish(q, '2027-01-01T00:00:00Z');
        expect(published?.id).toEqual(expect.any(String));
        await at(q, '2026-12-31T23:59:59.999Z');
        expect(await state(q)).toMatchObject({ phase: 'sale', checkoutOpen: true, season: { startsAt: '2026-12-10T00:00:00Z',
          salesEndAt: '2027-01-01T00:00:00Z', endsAt, claimsEndAt } });
        await at(q, '2027-01-01T00:00:00Z');
        expect(await reserve(q, late.id)).toEqual(invalid);
        expect(await q`select id from public.payment_orders where owner_id=${late.id}::uuid`).toHaveLength(0);
        expect(await state(q)).toMatchObject({ phase: 'active', checkoutOpen: false, remainingDays: 6 });
        expect(await command(q, owner.id, request(owner, published.id as string))).toMatchObject(receipt(published.id as string));
        await at(q, '2026-12-31T23:59:59.999Z');
        expect(await reserve(q, owner.id)).toMatchObject({ ok: true, order: { sku, status: 'created' } });
        throw rollbackOnly;
      });
    } catch (error) {
      if (error !== rollbackOnly) throw error;
    }
  });

  // Patch 2.0.2, 8 December (SQL61, M53): a code may hold the Winter pass, and a running pass can be extended.
  it('code_grants_pass: a Winter pass code opens the cosmetic track like a purchase, once per account', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 7);
      const [coupon] = await q`select code from private.create_coupon(null,${sku},2,
        floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Pass code test')`;
      const redeem = async () => {
        const operationId = randomUUID();
        const [row] = await q`select public.redeem_coupon(${owner.id}::uuid,${operationId}::uuid,
          ${q.json({ command: { kind: 'redeem-coupon', operationId, code: coupon.code } })}::jsonb) as result`;
        return row.result;
      };
      expect(await redeem()).toMatchObject({ ok: true, value: { sku } });
      expect(await q`select source,status from public.entitlements where owner_id=${owner.id}::uuid and sku=${sku}`)
        .toEqual([{ source: 'coupon', status: 'active' }]);
      expect(await state(q, owner.id)).toMatchObject({ progress: { access: 'active', claimedDays: 7 } });
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-banner'))).toMatchObject(receipt(seasonId, 'ember-banner'));
      expect(await redeem()).toEqual({ ok: false, code: 'redeemed' });
    });
  });

  it('pass_extension: a published pass runs 28 to 92 days and can only be extended, while its sale runs', async () => {
    const owner = await fighter();
    const utc = (offset: number) => date(offset).replace('.000Z', 'Z');
    await scenario(async (q, seasonId) => {
      const extend = (n: TransactionSql, salesEnd: number, ends: number, extraMs = 0) => n`update private.season_passes
        set sales_end_at=${date(salesEnd)}::timestamptz, ends_at=${date(ends, extraMs)}::timestamptz,
        claims_end_at=${date(ends + 7, extraMs)}::timestamptz where id=${seasonId}::uuid returning id`;
      await expect(q.savepoint(n => extend(n, 27, 93)), '93 days').rejects.toMatchObject({ code: '23514' });
      await expect(q.savepoint(n => extend(n, 27, 56, 3_600_000)), 'not a midnight').rejects.toMatchObject({ code: '23514' });
      await expect(q.savepoint(n => extend(n, 56, 57)), 'sale within 2 days of the end').rejects.toMatchObject({ code: '23514' });
      await expect(q.savepoint(n => extend(n, 25, 57)), 'earlier sale end').rejects.toMatchObject({ code: 'P0001' });
      await expect(q.savepoint(n => n`update private.season_passes set starts_at=${date(1)}::timestamptz,
        sales_end_at=${date(27)}::timestamptz, ends_at=${date(57)}::timestamptz, claims_end_at=${date(64)}::timestamptz
        where id=${seasonId}::uuid`), 'start moved').rejects.toMatchObject({ code: 'P0001' });
      await clock(q, 25, dayMs - 1);
      expect(await extend(q, 27, 57)).toHaveLength(1);
      expect(await state(q)).toMatchObject({ phase: 'sale', season: { startsAt: utc(0), salesEndAt: utc(27), endsAt: utc(57),
        claimsEndAt: utc(64) } });
      await expect(q.savepoint(n => extend(n, 27, 52)), 'shorter end').rejects.toMatchObject({ code: 'P0001' });
      await clock(q, 27);
      await expect(q.savepoint(n => extend(n, 28, 60)), 'after the sale').rejects.toMatchObject({ code: 'P0001' });
      await clock(q, 40);
      expect(await state(q)).toMatchObject({ phase: 'active', remainingDays: 17 });
      expect(await command(q, owner.id, request(owner, seasonId))).toMatchObject(receipt(seasonId));
      await clock(q, 57);
      expect(await state(q)).toMatchObject({ phase: 'grace' });
    });
  });

  it('refund_revokes_deer_and_clears_worn_pet: a pass refund takes the Ember hound and the deer and clears a worn deer', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 25);
      const order = await buyPass(q, owner.id);
      for (const milestoneId of ['ember-hound', 'christmas-deer']) {
        expect(await command(q, owner.id, request(owner, seasonId, milestoneId))).toMatchObject(receipt(seasonId, milestoneId));
      }
      expect(await equip(q, owner, 'none', 'christmas-deer')).toMatchObject({ ok: true, value: { banner: 'none', pet: 'christmas-deer' } });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: 'christmas-deer', skin: null, ...NO_EXTRAS });
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await looks(q, owner.id)).toEqual({ banner: 'none', pet: null, skin: null, refundedSkin: null, bagSlotsBought: 0, owned: [], ...NO_OWNER_EXTRAS });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
      expect(await equip(q, owner, 'none', 'christmas-deer')).toEqual(invalid);
      expect(await equip(q, owner, 'none', 'ember-hound')).toEqual(invalid);
      // A confirmed repurchase restores both. Revoking the deer itself clears it from the gladiator and keeps the hound.
      await buyPass(q, owner.id);
      expect(await looks(q, owner.id)).toMatchObject({ pet: null, owned: ['christmas-deer', 'ember-hound'] });
      expect(await equip(q, owner, 'none', 'christmas-deer')).toMatchObject({ ok: true, value: { pet: 'christmas-deer' } });
      const [deer] = await q`select id from public.entitlements where owner_id=${owner.id}::uuid and sku='christmas-deer'`;
      await q`select private.revoke_entitlement(${deer.id}::uuid)`;
      expect(await q`select status from public.entitlements where id=${deer.id}::uuid`).toEqual([{ status: 'revoked' }]);
      expect(await looks(q, owner.id)).toMatchObject({ pet: null, owned: ['ember-hound'] });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
      expect(await equip(q, owner, 'none', 'ember-hound')).toMatchObject({ ok: true, value: { pet: 'ember-hound' } });
    });
  });

  it('coat_needs_season_pet: a coat for the Ember hound needs the claimed hound; a pass refund takes the hound off and leaves its coat owned (2.0.7, SQL74 B)', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      const reserveCoat = async (coat: string) =>
        (await q`select public.reserve_payment_order(${owner.id}::uuid,${'coat:ember-hound:' + coat}) as result`)[0].result;
      await earnDays(q, owner, seasonId, 21);
      expect(await reserveCoat('moss')).toEqual({ ok: false, code: 'pet-needed' });
      const pass = await buyPass(q, owner.id);
      // The pass alone is not the hound: the hound is owned once claimed.
      expect(await reserveCoat('moss')).toEqual({ ok: false, code: 'pet-needed' });
      expect(await command(q, owner.id, request(owner, seasonId, 'ember-hound'))).toMatchObject(receipt(seasonId, 'ember-hound'));
      const reserved = await reserveCoat('moss');
      expect(reserved).toMatchObject({ ok: true, order: { sku: 'coat:ember-hound:moss', amountMinor: 199, currency: 'USD', status: 'created' } });
      // Paid as the payment Edge functions settle a payment (the fixture's settle is the pass's 4.99).
      const order = { orderId: reserved.order.id as string, providerOrderId: `ORDER-${randomUUID()}`, captureId: `CAPTURE-${randomUUID()}` };
      expect(await attachOrder(q, order.orderId, order.providerOrderId)).toEqual({ ok: true });
      expect(await startCapture(q, order.orderId, owner.id)).toMatchObject({ captureKey: expect.any(String) });
      const [{ paid }] = await q`select public.apply_payment_outcome(${q.json({ ...order, environment: 'fake', kind: 'completed',
        eventId: null, eventType: null, amountMinor: 199, currency: 'USD' })}) as paid`;
      expect(paid).toMatchObject({ status: 'paid' });
      expect(await equip(q, owner, 'none', 'ember-hound')).toMatchObject({ ok: true, value: { pet: 'ember-hound' } });
      const operationId = randomUUID();
      const setPet = { kind: 'set-pet', operationId, pet: 'ember-hound', name: 'Ember', lines: [], coat: 'moss', stays: false };
      const [{ saved }] = await q`select public.set_pet(${owner.id}::uuid,${operationId}::uuid,${q.json({ command: setPet })}) as saved`;
      expect(saved).toMatchObject({ ok: true });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: 'ember-hound', petCoat: 'moss', skin: null, ...NO_EXTRAS });
      // The pass refunded: the hound comes off as before; its coat stays owned and unused, and another coat needs the hound again.
      expect(await settle(q, pass, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
      expect(await looks(q, owner.id)).toMatchObject({ pet: null, owned: ['coat:ember-hound:moss'] });
      expect(await q`select sku, status from public.entitlements where owner_id=${owner.id}::uuid and starts_with(sku,'coat:')`)
        .toEqual([{ sku: 'coat:ember-hound:moss', status: 'active' }]);
      expect(await q`select pet, coat from public.pet_words where gladiator_id=${owner.gladiatorId}::uuid`)
        .toEqual([{ pet: 'ember-hound', coat: 'moss' }]);
      expect(await reserveCoat('ink')).toEqual({ ok: false, code: 'pet-needed' });
      expect(await equip(q, owner, 'none', 'ember-hound')).toEqual(invalid);
    });
  });

  it('ships M48 completed from 56-christmas-deer.sql: its CHECKs and inserts verbatim, the five functions with their ACLs, the view, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, deparses a CHECK, drops the view or its data, loses or misplaces
    // an ACL statement, or adds any other statement.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_christmas_deer.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_christmas_deer\.sql$/);
    // The 48th migration, after M47 (2.0.1's level-30 switch with work in progress).
    expect(all[46]).toBe('20261202165635_pve30_in_flight.sql');
    expect(all[47]).toBe(files[0]);
    const m48 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m48).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/56-christmas-deer.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m48.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull christmas_deer --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/56-christmas-deer.sql', 'M01-M47']) expect(header, token).toContain(token);

    // SET LOCAL, then the source's sections 1-4 verbatim: five CHECKs as the source writes them and the two inserts.
    const sections = source.match(/\nbegin;\n\n([^]*?)\n-- BEGIN SQL56 RESTATEMENTS\n/)![1];
    expect(sections.match(/^alter table [^;]*;/gm)).toHaveLength(5);
    expect(sections.match(/^insert into [^;]*;/gm)).toHaveLength(2);
    for (const token of ["'christmas-deer','season-reward'", "sales_end_at>starts_at and sales_end_at<=ends_at-interval '48 hours'",
      "('cosmetic',25,'christmas-deer')", "'cosmetic','christmas-deer',25,'christmas-deer'"]) expect(sections, token).toContain(token);
    const set = 'SET local check_function_bodies = off;\n\n';
    const prefix = header + '\n' + set + "-- Completion 2: the source's sections 1-4, verbatim.\n" + sections + '\n';
    expect(m48.startsWith(prefix)).toBe(true);
    const rest = m48.slice(prefix.length);
    // The view as the source states it (create or replace keeps its grants), after the functions; then the schema reload, last.
    const view = source.match(/^create or replace view public\.owner_state [^]*?\n {2}\) entitled;\n/m)![0];
    expect(view).toContain("'ember-hound','christmas-deer') or starts_with(e.sku,'skin:')");
    expect(rest.split(view)).toHaveLength(2);
    const viewAt = rest.indexOf(view);
    const blank = (text: string) => text.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));
    expect(blank(rest.slice(viewAt + view.length)).trim()).toBe("notify pgrst, 'reload schema';");
    const functionsPart = rest.slice(0, viewAt);
    const code = blank(functionsPart);
    // Before the view only functions and their ACL statements start a line: no other statement, view, transaction or data.
    const topLevel = code.replace(/(\$\w*\$)[^]*?\1/g, '$body$');
    for (const line of topLevel.match(/^[A-Za-z].*$/gm)!) {
      expect(line).toMatch(/^(?:CREATE OR REPLACE FUNCTION |revoke all on function |grant execute on function )/);
    }

    // The source's five functions, each body character for character, in the generated order, and no other.
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], start: match.index!, end: match.index! + match[0].length }));
    const expected = Object.fromEntries(definitions(source).map(({ name, body }) => [name, body]));
    const order = ['private.clear_unowned_season_looks', 'private.guard_season_pass', 'private.project_character', 'private.revoke_entitlement',
      'public.set_looks'];
    expect(Object.keys(expected).sort()).toEqual(order);
    const shipped = definitions(functionsPart);
    expect(shipped.map(({ name }) => name)).toEqual(order);
    for (const { name, body } of shipped) expect(body, name).toBe(expected[name]);
    expect(code.match(/^create (?:or replace )?function /gim)).toHaveLength(5);

    // Each function's ACL statements from the source, right after it, revoke first; eight in all and no other.
    const acls = source.match(/^(?:revoke|grant) [^;]*;/gm)!;
    expect(acls).toHaveLength(8);
    expect(code.match(/^(?:revoke|grant)\b/gim)).toHaveLength(8);
    shipped.forEach(({ name, end }, i) => {
      const own = acls.filter(statement => statement.includes(` ${name}(`));
      expect(own.length, name).toBeGreaterThan(0);
      expect(code.slice(end, shipped[i + 1]?.start ?? code.length).match(/^(?:revoke|grant) [^;]*;/gm), name).toEqual(own);
    });
  });

  it('ships M53 completed from 61-codes-any-item.sql: its constraints verbatim, the pass guard with its ACL, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, deparses a CHECK, loses the guard's ACL, or adds any other statement.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_codes_any_item.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_codes_any_item\.sql$/);
    // The 53rd migration, after M52 (potion stacks).
    expect(all[51]).toBe('20261206090558_potion_stack.sql');
    expect(all[52]).toBe(files[0]);
    const m53 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m53).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/61-codes-any-item.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m53.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull codes_any_item --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/61-codes-any-item.sql', 'M01-M52']) expect(header, token).toContain(token);

    // SET LOCAL, then the source's sections 1-3 verbatim: the five constraint statements as the source writes them.
    const sections = source.match(/\n(-- 1\. Codes for any catalog item\.\nalter table [^]*?\n)\n-- 4\. Extending a running pass\./)![1];
    expect(sections.match(/^alter table [^;]*;/gm)).toHaveLength(5);
    for (const token of ['drop constraint if exists coupons_legacy_sku_check', "(left(sku,12)<>'season-pass-' or source in ('paypal','coupon'))",
      "or source in ('paypal','coupon') or (source='season-pass' and sku='skin:frostbell-legionary')",
      "ends_at>=starts_at+interval '672 hours' and ends_at<=starts_at+interval '2208 hours'"]) expect(sections, token).toContain(token);
    const set = 'SET local check_function_bodies = off;\n\n';
    const prefix = header + '\n' + set + "-- Completion 2: the source's sections 1-3, verbatim.\n" + sections + '\n';
    expect(m53.startsWith(prefix)).toBe(true);
    const rest = m53.slice(prefix.length);
    const blank = (text: string) => text.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));

    // The guard, its body character for character the source block's, then the block's one ACL statement, then the reload, last.
    const block = source.match(/\n-- BEGIN SQL61 RESTATEMENTS\n([^]*?)-- END SQL61 RESTATEMENTS\n/)![1];
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], end: match.index! + match[0].length }));
    const [expected] = definitions(block), shipped = definitions(rest);
    expect(definitions(block)).toHaveLength(1);
    expect(expected.name).toBe('private.guard_season_pass');
    expect(shipped.map(({ name }) => name)).toEqual(['private.guard_season_pass']);
    expect(blank(rest).match(/^create (?:or replace )?function /gim)).toHaveLength(1);
    expect(shipped[0].body).toBe(expected.body);
    expect(shipped[0].body).toContain("raise exception 'a published Season pass can only be extended, while its sale runs';");
    const acl = block.match(/^(?:revoke|grant) [^;]*;/gm)!;
    expect(acl).toEqual(['revoke all on function private.guard_season_pass() from public,anon,authenticated,service_role;']);
    const after = blank(rest.slice(shipped[0].end));
    expect(after.match(/^(?:revoke|grant) [^;]*;/gm)).toEqual(acl);
    expect(after.replace(acl[0], '').trim()).toBe("notify pgrst, 'reload schema';");
    expect(after.indexOf(acl[0])).toBeLessThan(after.indexOf('notify pgrst'));
    expect(blank(rest.slice(0, rest.search(/^CREATE OR REPLACE FUNCTION /m))).trim()).toBe('');
  });
});

// Patch 2.0.2 (SQL58 part 1): a Winter pass worth buying. Winter Supporter, a title, at 1 claimed day and the Frostbell Legionary, the
// $2.99 Christmas skin, at 14 join the cosmetic track. Both follow the pass: a refund or a revoked pass takes them off, a repurchase
// gives them back, and a skin bought with PayPal stays the player's.
const TITLE = 'winter-supporter';
const FROSTBELL = 'skin:frostbell-legionary';
type Fighter = Awaited<ReturnType<typeof fighter>>;

/** Christmas 2026 on sale from yesterday (its announcement published, the event clock at its start), then the Frostbell Legionary
 * bought with PayPal and paid, as tests/db/crossovers.test.ts buys an event skin. */
async function buyFrostbell(q: TransactionSql, actorId: string) {
  const at = Date.now() - dayMs;
  const [announcement] = await q`insert into public.game_messages(kind,title,preview,body,action,published_at_ms)
    select 'admin',e.title,e.preview,jsonb_build_array(jsonb_build_object('p',e.title)),'open-event',${at - 1}::bigint
    from private.cosmetic_events e where e.id='christmas-2026' returning id::int as id`;
  await q`update private.cosmetic_events set status='published',starts_at=to_timestamp(${at}::float8/1000),
    ends_at=to_timestamp(${at + 31 * dayMs}::float8/1000),published_at=to_timestamp(${at - 1}::float8/1000),
    message_id=${announcement.id},approval_ref='local fixture',checkout_paused=false where id='christmas-2026'`;
  await q`select set_config('cloudiator.test.cosmetic_clock_ms',${String(at)},true)`;
  await q.unsafe(`create or replace function private.cosmetic_event_now() returns timestamptz
    language sql volatile security invoker set search_path='' as $$
      select to_timestamp(current_setting('cloudiator.test.cosmetic_clock_ms')::double precision / 1000)
    $$;`);
  const [{ result }] = await q`select public.reserve_payment_order(${actorId}::uuid,${FROSTBELL}) as result`;
  expect(result).toMatchObject({ ok: true, order: { sku: FROSTBELL, amountMinor: 299 } });
  const orderId = result.order.id as string, providerOrderId = `ORDER-${randomUUID()}`;
  expect(await attachOrder(q, orderId, providerOrderId)).toEqual({ ok: true });
  expect(await startCapture(q, orderId, actorId)).toMatchObject({ captureKey: expect.any(String) });
  const fact = { orderId, providerOrderId, captureId: `CAPTURE-${randomUUID()}`, environment: 'fake', kind: 'completed',
    eventId: null, eventType: null, amountMinor: 299, currency: 'USD' };
  const [settled] = await q`select public.apply_payment_outcome(${q.json(fact)}) as result`;
  expect(settled.result).toMatchObject({ status: 'paid' });
}

async function wearTitle(q: TransactionSql, actorId: string, titleId: string | null) {
  const operationId = randomUUID();
  const [row] = await q`select public.wear_title(${actorId}::uuid,${operationId}::uuid,
    ${q.json({ command: { kind: 'wear-title', operationId, titleId } })}) as result`;
  return row.result;
}

async function wearSkin(q: TransactionSql, actorId: string, skin: string | null) {
  const operationId = randomUUID();
  const [row] = await q`select public.set_looks(${actorId}::uuid,${operationId}::uuid,
    ${q.json({ command: { kind: 'set-looks', operationId, skin } })}) as result`;
  return row.result;
}

/** The gladiator's Winter Supporter rows (kept for ever, like every title row), its worn title and its worn skin. */
async function held(q: TransactionSql, owner: Fighter) {
  const titles = await q`select title_id,source,activity_id,detail,earned_at_ms::float8 as earned_at_ms from public.gladiator_titles
    where gladiator_id=${owner.gladiatorId}::uuid and title_id=${TITLE}`;
  const [gladiator] = await q`select worn_title,look_skin from public.gladiators where id=${owner.gladiatorId}::uuid`;
  return { titles, worn: gladiator.worn_title, skin: gladiator.look_skin };
}

/** The owner read: the held title ids, the worn title and the owned looks. */
async function ownerRead(q: TransactionSql, actorId: string) {
  const [row] = await q`select state->'titles' as titles,state->'wornTitle' as worn,state->'looks'->'owned' as owned
    from public.owner_state where owner_id=${actorId}::uuid`;
  return { titles: (row.titles as { id: string }[]).map(title => title.id), worn: row.worn, owned: row.owned };
}

/** The public world actor's title, after the deferred projectors run. */
async function visibleTitle(q: TransactionSql, gladiatorId: string) {
  await q`set constraints all immediate`;
  return (await q`select actor->'title' as title from public.world_actor_reads where gladiator_id=${gladiatorId}::uuid`)[0].title;
}

const milestoneRow = (milestoneId: string, claimed: boolean, claimable: boolean) =>
  expect.objectContaining({ track: 'cosmetic', milestoneId, sku: milestoneId, claimed, claimable });
const grants = (q: TransactionSql, actorId: string, reward: string) => q`select source,status,requires_access_sku
  from public.entitlements where owner_id=${actorId}::uuid and sku=${reward} order by granted_at_ms,id`;

describe('SQL65 season rewards by code (idea 190)', () => {
  beforeEach(resetIdentity);

  async function codeFor(q: TransactionSql, reward: string) {
    const code = 'TEST' + randomUUID().replaceAll('-', '').slice(0, 20).toUpperCase();
    await q`select private.create_coupon(${code},${reward},1,floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Pass coupon fixture')`;
    return code;
  }
  async function redeemIn(q: TransactionSql, actorId: string, code: string) {
    const operationId = randomUUID();
    const [row] = await q`select public.redeem_coupon(${actorId}::uuid,${operationId}::uuid,
      ${q.json({ command: { kind: 'redeem-coupon', operationId, code } })}) as result`;
    return row.result;
  }

  it('claims a reward the player has by code without a second grant, and a pass refund leaves the coded reward', async () => {
    await scenario(async (q, seasonId) => {
      const owner = await fighter();
      for (const reward of ['ember-banner', 'winter-supporter', 'oak-banner']) {
        expect(await redeemIn(q, owner.id, await codeFor(q, reward))).toMatchObject({ ok: true, value: { sku: reward } });
      }
      const order = await buyPass(q, owner.id);
      await earnDays(q, owner, seasonId, 7);
      for (const reward of ['winter-supporter', 'ember-banner', 'oak-banner']) {
        expect(await command(q, owner.id, request(owner, seasonId, reward))).toEqual(receipt(seasonId, reward));
      }
      const held = () => q`select sku, source from public.entitlements where owner_id=${owner.id}::uuid and status='active'
        and sku in ('ember-banner','winter-supporter','oak-banner') order by sku`;
      const coded = [{ sku: 'ember-banner', source: 'coupon' }, { sku: 'oak-banner', source: 'coupon' }, { sku: 'winter-supporter', source: 'coupon' }];
      expect(await held()).toEqual(coded);
      expect(await q`select count(*)::int as n from public.gladiator_titles where gladiator_id=${owner.gladiatorId}::uuid
        and title_id='winter-supporter'`).toEqual([{ n: 1 }]);
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await held()).toEqual(coded);
    });
  });
});

describe('SQL58 Winter pass title and skin', () => {
  it('cosmetic_track_has_five_rewards: Winter Supporter at 1, the Ember banner at 7, the Frostbell Legionary at 14, the Ember hound at 21 and the Christmas deer at 25 claimed days', async () => {
    await scenario(async (q, seasonId) => {
      const cosmetic = [
        { track: 'cosmetic', milestoneId: TITLE, requiredDays: 1, sku: TITLE },
        { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
        { track: 'cosmetic', milestoneId: FROSTBELL, requiredDays: 14, sku: FROSTBELL },
        { track: 'cosmetic', milestoneId: 'ember-hound', requiredDays: 21, sku: 'ember-hound' },
        { track: 'cosmetic', milestoneId: 'christmas-deer', requiredDays: 25, sku: 'christmas-deer' },
      ];
      expect((await state(q)).season.rewards).toEqual([
        { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
        { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' }, ...cosmetic]);
      expect(await q`select milestone_id,required_days::int,reward_sku from private.season_pass_milestones
        where season_id=${seasonId}::uuid and track_id='cosmetic' order by required_days`).toEqual(cosmetic.map(reward =>
        ({ milestone_id: reward.milestoneId, required_days: reward.requiredDays, reward_sku: reward.sku })));
      expect(await q`select sku,product_type from private.entitlement_products where sku in (${TITLE},${FROSTBELL}) order by sku collate "C"`)
        .toEqual([{ sku: FROSTBELL, product_type: 'event-skin' }, { sku: TITLE, product_type: 'season-reward' }]);
    });
  });

  it('publishes only a complete Winter pass: seven milestones', async () => {
    try {
      await sql.begin(async q => {
        await q`delete from private.season_pass_milestones milestone using private.season_passes season
          where milestone.season_id=season.id and season.access_sku=${sku} and milestone.milestone_id=${FROSTBELL}`;
        expect(await q`select count(*)::int as count from private.season_pass_milestones milestone
          join private.season_passes season on season.id=milestone.season_id where season.access_sku=${sku}`).toEqual([{ count: 6 }]);
        await expect(q.savepoint(nested => nested`update private.season_passes set starts_at=${date(0)}::timestamptz,
          sales_end_at=${date(26)}::timestamptz, ends_at=${date(28)}::timestamptz, claims_end_at=${date(35)}::timestamptz,
          status='published' where access_sku=${sku} and status='draft'`)).rejects.toMatchObject({ code: 'P0001',
          message: 'publish a complete Season pass' });
        throw rollbackOnly;
      });
    } catch (error) {
      if (error !== rollbackOnly) throw error;
    }
  });

  it('title_claims_at_1_day: no claimed day is refused, 1 grants the title once without wearing it, and it can be worn', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await buyPass(q, owner.id);
      const before = await held(q, owner);
      expect(before).toEqual({ titles: [], worn: before.worn, skin: null });
      const early = request(owner, seasonId, TITLE);
      expect(await command(q, owner.id, early)).toEqual(invalid);
      expect(await q`select operation_id from public.operation_receipts where operation_id=${early.operationId}::uuid`).toHaveLength(0);
      await earnDays(q, owner, seasonId, 1);
      const claim = request(owner, seasonId, TITLE);
      const granted = await command(q, owner.id, claim);
      expect(granted).toMatchObject(receipt(seasonId, TITLE));
      expect(await command(q, owner.id, claim)).toEqual(granted);
      expect(await command(q, owner.id, request(owner, seasonId, TITLE))).toEqual(granted);
      expect(await grants(q, owner.id, TITLE)).toEqual([{ source: 'season-pass', status: 'active', requires_access_sku: sku }]);
      // One title row, with the columns private.give_title fills, at the claim's time; the worn title is unchanged.
      expect(await held(q, owner)).toEqual({ titles: [{ title_id: TITLE, source: 'season-pass', activity_id: null, detail: null,
        earned_at_ms: start }], worn: before.worn, skin: null });
      expect(await state(q, owner.id)).toMatchObject({ progress: { rewards: expect.arrayContaining([milestoneRow(TITLE, true, false)]) } });
      expect(await ownerRead(q, owner.id)).toMatchObject({ worn: before.worn, owned: [TITLE] });
      expect((await ownerRead(q, owner.id)).titles).toContain(TITLE);
      expect(await wearTitle(q, owner.id, TITLE)).toMatchObject({ ok: true, value: { titleId: TITLE } });
      expect(await visibleTitle(q, owner.gladiatorId)).toBe(TITLE);
    });
  });

  it('skin_claims_at_14_days_and_can_be_worn: 13 claimed days are refused, the 14th grants the skin and Looks can wear it', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 13);
      await buyPass(q, owner.id);
      const early = request(owner, seasonId, FROSTBELL);
      expect(await command(q, owner.id, early)).toEqual(invalid);
      expect(await q`select operation_id from public.operation_receipts where operation_id=${early.operationId}::uuid`).toHaveLength(0);
      expect(await state(q, owner.id)).toMatchObject({ progress: { rewards: expect.arrayContaining([milestoneRow(FROSTBELL, false, false)]) } });
      await clock(q, 13);
      expect(await command(q, owner.id, request(owner, seasonId))).toMatchObject(receipt(seasonId));
      expect(await state(q, owner.id)).toMatchObject({ progress: { rewards: expect.arrayContaining([milestoneRow(FROSTBELL, false, true)]) } });
      const claim = request(owner, seasonId, FROSTBELL);
      const granted = await command(q, owner.id, claim);
      expect(granted).toMatchObject(receipt(seasonId, FROSTBELL));
      expect(await command(q, owner.id, claim)).toEqual(granted);
      expect(await grants(q, owner.id, FROSTBELL)).toEqual([{ source: 'season-pass', status: 'active', requires_access_sku: sku }]);
      expect(await state(q, owner.id)).toMatchObject({ progress: { rewards: expect.arrayContaining([milestoneRow(FROSTBELL, true, false)]) } });
      expect(await wearSkin(q, owner.id, 'frostbell-legionary')).toMatchObject({ ok: true, value: { skin: 'frostbell-legionary' } });
      expect(await looks(q, owner.id)).toMatchObject({ skin: 'frostbell-legionary', owned: [FROSTBELL] });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: 'frostbell-legionary', ...NO_EXTRAS });
    });
  });

  it('owned_skin_claim_is_recorded_without_duplicate: a player who bought the skin claims it, and keeps one active grant', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await buyFrostbell(q, owner.id);
      await earnDays(q, owner, seasonId, 14);
      await buyPass(q, owner.id);
      const claim = request(owner, seasonId, FROSTBELL);
      const granted = await command(q, owner.id, claim);
      expect(granted).toMatchObject(receipt(seasonId, FROSTBELL));
      expect(await command(q, owner.id, claim)).toEqual(granted);
      expect(await command(q, owner.id, request(owner, seasonId, FROSTBELL))).toEqual(granted);
      expect(await q`select track_id,milestone_id from private.season_pass_reward_claims
        where owner_id=${owner.id}::uuid and reward_sku=${FROSTBELL}`).toEqual([{ track_id: 'cosmetic', milestone_id: FROSTBELL }]);
      expect(await grants(q, owner.id, FROSTBELL)).toEqual([{ source: 'paypal', status: 'active', requires_access_sku: null }]);
      expect(await state(q, owner.id)).toMatchObject({ progress: { rewards: expect.arrayContaining([milestoneRow(FROSTBELL, true, false)]) } });
      expect(await looks(q, owner.id)).toMatchObject({ owned: [FROSTBELL] });
    });
  });

  it('pass_refund_takes_back_pass_skin_and_title: a full pass refund takes off both, and a confirmed repurchase gives them back', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 14);
      const order = await buyPass(q, owner.id);
      for (const milestoneId of [TITLE, FROSTBELL]) {
        expect(await command(q, owner.id, request(owner, seasonId, milestoneId))).toMatchObject(receipt(seasonId, milestoneId));
      }
      expect(await wearTitle(q, owner.id, TITLE)).toMatchObject({ ok: true, value: { titleId: TITLE } });
      expect(await wearSkin(q, owner.id, 'frostbell-legionary')).toMatchObject({ ok: true, value: { skin: 'frostbell-legionary' } });
      expect(await held(q, owner)).toMatchObject({ worn: TITLE, skin: 'frostbell-legionary' });
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await held(q, owner)).toMatchObject({ titles: [expect.objectContaining({ title_id: TITLE })], worn: null, skin: null });
      expect(await wearSkin(q, owner.id, 'frostbell-legionary')).toEqual(notFound);
      expect(await wearTitle(q, owner.id, TITLE)).toEqual(notFound);
      const refunded = await ownerRead(q, owner.id);
      expect(refunded).toMatchObject({ worn: null, owned: [] });
      expect(refunded.titles).not.toContain(TITLE);
      expect(await state(q, owner.id)).toMatchObject({ progress: { access: 'revoked', rewards: expect.arrayContaining([
        milestoneRow(TITLE, false, false), milestoneRow(FROSTBELL, false, false)]) } });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: null, ...NO_EXTRAS });
      expect(await visibleTitle(q, owner.gladiatorId)).toBeNull();
      // A confirmed repurchase restores both, to wear again.
      await buyPass(q, owner.id);
      const restored = await ownerRead(q, owner.id);
      expect(restored).toMatchObject({ worn: null, owned: [FROSTBELL, TITLE] });
      expect(restored.titles).toContain(TITLE);
      expect(await wearTitle(q, owner.id, TITLE)).toMatchObject({ ok: true, value: { titleId: TITLE } });
      expect(await wearSkin(q, owner.id, 'frostbell-legionary')).toMatchObject({ ok: true, value: { skin: 'frostbell-legionary' } });
    });
  });

  it('pass_refund_keeps_a_bought_skin: a skin bought with PayPal stays worn and owned after a pass refund', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await buyFrostbell(q, owner.id);
      await earnDays(q, owner, seasonId, 14);
      const order = await buyPass(q, owner.id);
      expect(await command(q, owner.id, request(owner, seasonId, FROSTBELL))).toMatchObject(receipt(seasonId, FROSTBELL));
      expect(await wearSkin(q, owner.id, 'frostbell-legionary')).toMatchObject({ ok: true, value: { skin: 'frostbell-legionary' } });
      expect(await settle(q, order, 'full-refund')).toMatchObject({ status: 'refunded' });
      expect(await held(q, owner)).toMatchObject({ skin: 'frostbell-legionary' });
      expect(await looks(q, owner.id)).toMatchObject({ skin: 'frostbell-legionary', owned: [FROSTBELL] });
      expect(await visibleLooks(q, owner.gladiatorId)).toEqual({ banner: null, pet: null, skin: 'frostbell-legionary', ...NO_EXTRAS });
    });
  });

  it('winter_supporter_follows_pass_access: revoking the pass, or the title alone, takes the worn title off and refuses it', async () => {
    const owner = await fighter();
    await scenario(async (q, seasonId) => {
      await earnDays(q, owner, seasonId, 1);
      await buyPass(q, owner.id);
      expect(await command(q, owner.id, request(owner, seasonId, TITLE))).toMatchObject(receipt(seasonId, TITLE));
      expect(await wearTitle(q, owner.id, TITLE)).toMatchObject({ ok: true, value: { titleId: TITLE } });
      const [pass] = await q`select id from public.entitlements where owner_id=${owner.id}::uuid and sku=${sku} and status='active'`;
      await q`select private.revoke_entitlement(${pass.id}::uuid)`;
      expect(await held(q, owner)).toMatchObject({ titles: [expect.objectContaining({ title_id: TITLE })], worn: null });
      expect(await wearTitle(q, owner.id, TITLE)).toEqual(notFound);
      expect((await ownerRead(q, owner.id)).titles).not.toContain(TITLE);
      expect(await visibleTitle(q, owner.gladiatorId)).toBeNull();
      // With the pass bought again, revoking the title's own grant takes it off too.
      await buyPass(q, owner.id);
      expect(await wearTitle(q, owner.id, TITLE)).toMatchObject({ ok: true, value: { titleId: TITLE } });
      const [title] = await q`select id from public.entitlements where owner_id=${owner.id}::uuid and sku=${TITLE} and status='active'`;
      await q`select private.revoke_entitlement(${title.id}::uuid)`;
      expect(await held(q, owner)).toMatchObject({ worn: null });
      expect(await wearTitle(q, owner.id, TITLE)).toEqual(notFound);
      expect(await ownerRead(q, owner.id)).toMatchObject({ worn: null, owned: [] });
      // Another held title is still worn as before.
      await q`insert into public.gladiator_titles(gladiator_id,title_id,earned_at_ms,source) values(${owner.gladiatorId}::uuid,'tiro',${start},'result')`;
      expect(await wearTitle(q, owner.id, 'tiro')).toMatchObject({ ok: true, value: { titleId: 'tiro' } });
    });
  });

  it('award_titles_never_grants_winter_supporter: every measure past every threshold, a season-pass counter too, earns no Winter Supporter', async () => {
    const owner = await fighter();
    await scenario(async q => {
      expect(await q`select rule from jsonb_array_elements(private.title_rules()) rule where rule->>'id'=${TITLE}`)
        .toEqual([{ rule: { id: TITLE, measure: 'season-pass', threshold: 1, tier: null } }]);
      for (const counter of [...STORED_COUNTERS, 'season-pass']) {
        await q`select private.set_title_count(${owner.gladiatorId}::uuid,${counter},1000000)`;
      }
      const [{ created }] = await q`select created_at_ms::float8 as created from public.gladiators where id=${owner.gladiatorId}::uuid`;
      const [{ granted }] = await q`select private.award_titles(${owner.gladiatorId}::uuid,${created + 400 * dayMs}::bigint,null,'result',null)
        as granted`;
      expect(granted).toBeGreaterThan(30);
      expect(await held(q, owner)).toMatchObject({ titles: [] });
    });
  });

  it('no_season_list_misses_the_title: each installed list of season rewards names Winter Supporter', async () => {
    const checks = await sql`select conname,pg_get_constraintdef(oid) as definition from pg_constraint
      where conname in ('entitlement_products_check','season_pass_milestones_check','entitlements_season_origin_check') order by conname`;
    expect(checks.map(row => row.conname)).toEqual(['entitlement_products_check', 'entitlements_season_origin_check', 'season_pass_milestones_check']);
    for (const { conname, definition } of checks) expect(definition, conname).toContain(`'${TITLE}'`);
    for (const name of ['private.revoke_entitlement(uuid)', 'private.clear_unowned_season_looks(uuid)']) {
      const [{ source }] = await sql`select prosrc as source from pg_proc where oid=${name}::regprocedure`;
      expect(source, name).toContain(`'${TITLE}'`);
    }
    const [{ view }] = await sql`select pg_get_viewdef('public.owner_state'::regclass) as view`;
    expect(view).toContain(`'${TITLE}'`);
  });
});
