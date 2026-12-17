import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { account, admin, anonymous, creation, resetIdentity, sql } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { PaymentOutcome, Sku } from '../../supabase/functions/_shared/contracts/payments.ts';
import type { SkinId, SkinSku } from '../../supabase/functions/_shared/domain/skins.ts';

const skinIds = ['ashroad-ronin', 'threadstep-ninja', 'bellgrove-guardian'] as const satisfies readonly SkinId[];
const legacySkus = ['supporter-banner', 'camp-dog', 'bag-slots'];
const database = createDatabase(admin);
const store = createPaymentStore(admin);
const invalid = { ok: false, code: 'invalid' };
const notFound = { ok: false, code: 'not-found' };
const skuOf = (skin: SkinId): SkinSku => `skin:${skin}`;

async function fighter() {
  const owner = await account();
  const created = await database.createGladiator({ userId: owner.id }, creation('Skin ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw Error(`creation refused: ${created.code}`);
  return { ...owner, gid: created.value.gladiatorId };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

async function setLooks(owner: Fighter, slots: Record<string, unknown>, operationId = randomUUID()) {
  const { data, error } = await admin.rpc('set_looks', { actor_id: owner.id, operation_id: operationId,
    input: { command: { kind: 'set-looks', operationId, ...slots } } });
  if (error) throw Error(error.message);
  return data;
}

async function capture(owner: Fighter, sku: Sku): Promise<PaymentOutcome> {
  const reservation = await store.reserve(owner.id, sku);
  if (!reservation.ok) throw Error(`reservation refused: ${reservation.code}`);
  const order = reservation.order;
  const providerOrderId = randomUUID();
  expect(await store.attach(order.id, providerOrderId, `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`))
    .toEqual({ ok: true });
  expect(await store.beginCapture(order.id, owner.id)).toMatchObject({ status: 'capturing' });
  return { orderId: order.id, environment: order.environment, providerOrderId, captureId: randomUUID(),
    amountMinor: order.amountMinor, currency: order.currency, kind: 'completed', eventId: null, eventType: null };
}

async function buy(owner: Fighter, sku: Sku) {
  const outcome = await capture(owner, sku);
  expect(await store.apply(outcome)).toEqual({ ok: true, orderId: outcome.orderId, status: 'paid' });
  return outcome;
}

async function ownerLooks(owner: Fighter) {
  const { data, error } = await owner.client.from('owner_state').select('state').single();
  expect(error).toBeNull();
  return data?.state.looks;
}

async function expectPublishedSkin(owner: Fighter, skin: string | null) {
  const [world, profile, replay] = await Promise.all([
    anonymous.from('world_actor_reads').select('actor').eq('gladiator_id', owner.gid).single(),
    anonymous.from('public_profile_reads').select('profile').eq('gladiator_id', owner.gid).single(),
    anonymous.from('world_actor_reads').select('gladiator_id,skin:actor->looks->>skin')
      .in('gladiator_id', [owner.gid]).limit(1),
  ]);
  expect([world.error, profile.error, replay.error]).toEqual([null, null, null]);
  const looks = world.data?.actor.looks;
  // 2.0.4 (SQL70): the public look also always carries the weapon skin and the two eyes (none worn here); a dye only while it runs.
  expect(Object.keys(looks).sort()).toEqual(['banner', 'pet', 'showShield', 'showWeapon', 'skin', 'weaponSkin']);
  expect([looks.weaponSkin, looks.showWeapon, looks.showShield]).toEqual([null, false, false]);
  expect(looks.skin).toBe(skin);
  expect(profile.data?.profile.actor.looks).toEqual(looks);
  expect(replay.data).toEqual([{ gladiator_id: owner.gid, skin }]);
}

const selected = (owner: Fighter) => sql`select look_banner,look_pet,look_skin,look_skin_refund
  from public.gladiators where id=${owner.gid}`;
const gameplay = (owner: Fighter) => sql`select
    to_jsonb(g)-array['look_banner','look_pet','look_skin','look_skin_refund'] as gladiator,
    (select to_jsonb(b) from public.builds b where b.gladiator_id=g.id) as build,
    (select to_jsonb(w) from public.wallets w where w.gladiator_id=g.id) as wallet,
    (select jsonb_agg(to_jsonb(i) order by i.id) from public.item_instances i where i.gladiator_id=g.id) as inventory,
    (select jsonb_agg(to_jsonb(l) order by l.id) from public.wallet_ledger l where l.gladiator_id=g.id) as ledger
  from public.gladiators g where g.id=${owner.gid}`;

describe('account-owned skins (SQL41)', () => {
  let settings: { checkout_enabled: boolean; environment: string } | undefined;
  beforeAll(async () => {
    [settings] = await sql<{ checkout_enabled: boolean; environment: string }[]>`
      select checkout_enabled,environment from public.payment_settings where singleton`;
  });
  beforeEach(async () => {
    await resetIdentity();
    await sql`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
  });
  afterAll(async () => {
    if (settings) await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled},
      environment=${settings.environment} where singleton`;
    await sql.end();
  });

  it('adds three one-time USD catalog products under the existing checkout switch and rejects unknown SKUs', async () => {
    expect(settings?.checkout_enabled).toBe(false);
    expect(await sql`select sku,amount_minor,currency,renown_price,max_per_account from public.paid_catalog
      where sku in ${sql(skinIds.map(skuOf))} order by sort`).toEqual(skinIds.map(skin => ({
        sku: skuOf(skin), amount_minor: 299, currency: 'USD', renown_price: null, max_per_account: 1,
      })));
    const owner = await fighter();
    await sql`update public.payment_settings set checkout_enabled=false where singleton`;
    expect(await store.reserve(owner.id, skuOf(skinIds[0]))).toEqual({ ok: false, code: 'paused' });
    const { data, error } = await admin.rpc('reserve_payment_order', { actor_id: owner.id, sku: 'skin:unknown' });
    expect(error).toBeNull();
    expect(data).toEqual(invalid);
    await expect(sql`insert into private.entitlement_products(sku,product_type) values('skin:unknown','skin')`)
      .rejects.toMatchObject({ code: '23514' });
    await expect(sql`insert into public.paid_catalog(sku,amount_minor,currency,max_per_account,sort)
      values('skin:unknown',299,'USD',1,23)`).rejects.toMatchObject({ code: '23503' });
    await expect(sql`update public.paid_catalog set max_per_account=2 where sku=${skuOf(skinIds[0])}`)
      .rejects.toMatchObject({ code: '23514' });
  });

  it('keeps old catalog and order reads compatible and limits the new backend read to the verified owner and safe fields', async () => {
    const owner = await fighter();
    const other = await fighter();
    const skinOrder = await buy(owner, skuOf(skinIds[0]));
    const legacyOrder = await buy(owner, 'supporter-banner');
    await buy(other, skuOf(skinIds[1]));
    const args = { actor_id: owner.id };
    const [directCatalog, directOrders, current, caller, visitor] = await Promise.all([
      owner.client.from('paid_catalog').select('sku').order('sort'),
      owner.client.from('payment_orders').select('id,sku'),
      admin.rpc('supporter_shop_v2', args),
      owner.client.rpc('supporter_shop_v2', args),
      anonymous.rpc('supporter_shop_v2', args),
    ]);
    expect([directCatalog.error, directOrders.error, current.error]).toEqual([null, null, null]);
    expect(directCatalog.data).toEqual(legacySkus.map(sku => ({ sku })));
    expect(directOrders.data).toEqual([{ id: legacyOrder.orderId, sku: 'supporter-banner' }]);
    expect(caller.error).not.toBeNull();
    expect(visitor.error).not.toBeNull();
    expect(current.data.checkout_enabled).toBe(true);
    expect(current.data.catalog.map((row: { sku: string }) => row.sku))
      .toEqual(expect.arrayContaining([...legacySkus, 'season-pass-winter', ...skinIds.map(skuOf)]));
    expect(current.data.orders).toHaveLength(2);
    expect(current.data.orders).toContainEqual({
      id: skinOrder.orderId, sku: skuOf(skinIds[0]), amount_minor: 299, currency: 'USD', status: 'paid',
      created_at_ms: expect.any(Number), paid_at_ms: expect.any(Number), closed_at_ms: null,
    });
    expect(current.data.unresolved_orders).toEqual([]);
  });

  it('keeps a displaced unresolved Season Pass order in the versioned shop read for its owner only', async () => {
    const owner = await fighter();
    const other = await fighter();
    await sql.begin(async q => {
      const addOrder = async (ownerId: string, sku: string, createdAt: number, status: 'pending' | 'cancelled') => {
        const id = randomUUID();
        await q`insert into public.payment_orders(id,owner_id,sku,amount_minor,currency,environment,status,created_at_ms,updated_at_ms)
          values(${id},${ownerId},${sku},499,'USD','fake','created',${createdAt},${createdAt})`;
        await q`update public.payment_orders set status=${status},closed_at_ms=${status === 'cancelled' ? createdAt : null} where id=${id}`;
        return id;
      };
      const sku = 'season-pass-winter';
      await addOrder(owner.id, sku, 1, 'cancelled');
      const pending = await addOrder(owner.id, sku, 2, 'pending');
      await addOrder(other.id, sku, 3, 'pending');
      for (let index = 4; index < 24; index++) await addOrder(owner.id, 'bag-slots', index, 'cancelled');
      await q`set local role service_role`;
      const [{ shop }] = await q`select public.supporter_shop_v2(${owner.id}) as shop`;
      expect(shop.orders).toHaveLength(20);
      expect(shop.orders.every((order: { sku: string }) => order.sku === 'bag-slots')).toBe(true);
      expect(shop.unresolved_orders).toEqual([{ id: pending, sku, amount_minor: 499, currency: 'USD', status: 'pending',
        created_at_ms: 2, paid_at_ms: null, closed_at_ms: null }]);
    });
  });

  it.each(skinIds)('purchases %s once, without equipping or changing gameplay', async skin => {
    const owner = await fighter();
    const before = await gameplay(owner);
    const sku = skuOf(skin);
    const reservations = await Promise.all([store.reserve(owner.id, sku), store.reserve(owner.id, sku)]);
    expect(reservations[0]).toEqual(reservations[1]);
    expect(reservations[0]).toMatchObject({ ok: true, order: { sku, amountMinor: 299 } });
    const settled = await buy(owner, sku);
    expect(await store.apply(settled)).toMatchObject({ ok: true, status: 'paid' });
    expect(await store.reserve(owner.id, sku)).toEqual({ ok: false, code: 'owned' });
    expect(await store.beginCapture(settled.orderId, owner.id)).toEqual({ status: 'paid' });
    expect(await sql`select sku,slot,source,status from public.entitlements where owner_id=${owner.id}`).toEqual([
      { sku, slot: 1, source: 'paypal', status: 'active' },
    ]);
    expect(await ownerLooks(owner)).toMatchObject({ skin: null, owned: [sku] });
    await expectPublishedSkin(owner, null);
    expect(await gameplay(owner)).toEqual(before);
  });

  it('merges owned skin changes with independently selected banner and pet and supports Normal look', async () => {
    const owner = await fighter();
    const other = await fighter();
    const before = await gameplay(owner);
    const [skin] = skinIds;
    await buy(owner, 'supporter-banner');
    await buy(owner, 'camp-dog');
    await buy(owner, skuOf(skin));
    expect(await setLooks(owner, { banner: 'supporter', pet: 'camp-dog' })).toMatchObject({
      ok: true, value: { banner: 'supporter', pet: 'camp-dog' },
    });
    const operationId = randomUUID();
    expect(await setLooks(owner, { skin }, operationId)).toMatchObject({ ok: true, receiptId: expect.any(String), value: { skin } });
    expect(await selected(owner)).toEqual([{ look_banner: 'supporter', look_pet: 'camp-dog',
      look_skin: skin, look_skin_refund: null }]);
    await expectPublishedSkin(owner, skin);
    expect((await other.client.from('owner_state').select('state').eq('owner_id', owner.id)).data).toEqual([]);
    const usedBudget = () => sql`select used from private.free_changes where owner_id=${owner.id}`;
    const beforeNoOp = await usedBudget();
    expect(await setLooks(owner, { skin })).toEqual({ ok: true, value: { banner: 'supporter', pet: 'camp-dog', skin,
      weaponSkin: null, showWeapon: false, showShield: false } });
    expect(await usedBudget()).toEqual(beforeNoOp);
    expect(await setLooks(owner, { skin: null }, operationId)).toEqual({ ok: false, code: 'conflict' });
    expect(await setLooks(owner, { skin: null, pet: 'none' })).toMatchObject({ ok: true, value: { skin: null, pet: 'none' } });
    expect(await ownerLooks(owner)).toMatchObject({ skin: null, owned: expect.arrayContaining([skuOf(skin)]) });
    await expectPublishedSkin(owner, null);
    expect(await gameplay(owner)).toEqual(before);
  });

  it('rejects unowned, malformed and extraneous choices and masks an unowned stored selection in all projections', async () => {
    const owner = await fighter();
    const [owned, unowned] = skinIds;
    await buy(owner, skuOf(owned));
    expect(await setLooks(owner, { skin: unowned })).toEqual(notFound);
    for (const slots of [{}, { skin: 'unknown' }, { skin: false }, { skin: owned, price: 0 }, { pet: null }]) {
      expect(await setLooks(owner, slots)).toEqual(invalid);
    }
    expect(await selected(owner)).toEqual([{ look_banner: null, look_pet: null, look_skin: null, look_skin_refund: null }]);
    expect(await sql`select used from private.free_changes where owner_id=${owner.id}`).toEqual([]);
    const direct = await owner.client.from('gladiators').update({ look_skin: unowned }).eq('id', owner.gid);
    expect(direct.error).not.toBeNull();
    await expect(sql`update public.gladiators set look_skin='unknown' where id=${owner.gid}`).rejects.toMatchObject({ code: '23514' });
    await sql`update public.gladiators set look_skin=${unowned} where id=${owner.gid}`;
    expect(await ownerLooks(owner)).toMatchObject({ skin: null, owned: [skuOf(owned)] });
    await expectPublishedSkin(owner, null);
  });

  it('grants a skin from a code (2.0.2, SQL61) and still blocks Renown entitlements for skin SKUs', async () => {
    const owner = await fighter();
    const sku = skuOf(skinIds[0]);
    const [coupon] = await sql`select code from private.create_coupon(null,${sku},1,
      floor(extract(epoch from clock_timestamp())*1000)::bigint+3600000,'Skin test')`;
    const redeemed = await database.redeemCoupon({ userId: owner.id }, { kind: 'redeem-coupon', operationId: randomUUID(), code: coupon.code });
    expect(redeemed).toMatchObject({ ok: true, value: { sku } });
    expect(await sql`select source,status from public.entitlements where owner_id=${owner.id} and sku=${sku}`)
      .toEqual([{ source: 'coupon', status: 'active' }]);
    expect(await setLooks(owner, { skin: skinIds[0] })).toMatchObject({ ok: true });
    await expect(sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
      values(${owner.id},${sku},1,'renown',0)`).rejects.toMatchObject({ code: '23514' });
  });

  it.each(['full-refund', 'reversal', 'operator'] as const)('%s clears only the exact worn skin and keeps old receipts immutable', async kind => {
    const owner = await fighter();
    const [skin, otherSkin] = skinIds;
    const first = await buy(owner, skuOf(skin));
    const other = await buy(owner, skuOf(otherSkin));
    const operationId = randomUUID();
    const saved = await setLooks(owner, { skin }, operationId);
    expect(saved).toMatchObject({ ok: true, receiptId: expect.any(String), value: { skin } });
    expect(await store.apply({ ...other, kind: 'full-refund' })).toMatchObject({ status: 'refunded' });
    await expectPublishedSkin(owner, skin);
    const before = await gameplay(owner);
    if (kind === 'operator') {
      await sql`select private.revoke_entitlement(e.id) from public.entitlements e where e.order_id=${first.orderId}`;
    } else {
      expect(await store.apply({ ...first, kind: 'partial-refund' })).toMatchObject({ status: 'review' });
      await expectPublishedSkin(owner, skin);
      expect(await store.apply({ ...first, kind })).toMatchObject({ status: kind === 'full-refund' ? 'refunded' : 'reversed' });
    }
    expect(await ownerLooks(owner)).toMatchObject({ skin: null, owned: [], refundedSkin: kind === 'full-refund' ? skin : null });
    expect(await selected(owner)).toMatchObject([{ look_skin: null }]);
    await expectPublishedSkin(owner, null);
    expect(await setLooks(owner, { skin }, operationId)).toEqual(saved);
    expect(await setLooks(owner, { skin })).toEqual(notFound);
    await expectPublishedSkin(owner, null);
    if (kind === 'full-refund') {
      await buy(owner, skuOf(skin));
      await expectPublishedSkin(owner, null);
      expect(await setLooks(owner, { skin })).toMatchObject({ ok: true, value: { skin } });
      expect(await ownerLooks(owner)).toMatchObject({ skin, refundedSkin: null });
    }
    expect(await gameplay(owner)).toEqual(before);
  });

  it('rechecks ownership after waiting for an in-flight verified refund under the account lock', async () => {
    const owner = await fighter();
    const [skin] = skinIds;
    const order = await buy(owner, skuOf(skin));
    let equip: ReturnType<typeof setLooks> | undefined;
    await sql.begin(async tx => {
      await tx`select pg_advisory_xact_lock(hashtextextended(${owner.id}::text,0))`;
      equip = setLooks(owner, { skin });
      let waiting = false;
      for (let attempt = 0; attempt < 80 && !waiting; attempt++) {
        const [lock] = await tx`select exists(select 1 from pg_locks where locktype='advisory' and not granted
          and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting`;
        waiting = lock.waiting === true;
        if (!waiting) await new Promise(resolve => setTimeout(resolve, 25));
      }
      expect(waiting).toBe(true);
      const [{ result }] = await tx`select public.apply_payment_outcome(${tx.json({ ...order, kind: 'full-refund' })}) as result`;
      expect(result).toMatchObject({ status: 'refunded' });
    });
    expect(await equip).toEqual(notFound);
    expect(await ownerLooks(owner)).toMatchObject({ skin: null, owned: [], refundedSkin: null });
    await expectPublishedSkin(owner, null);
  });
});
