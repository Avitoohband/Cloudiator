import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TransactionSql } from 'postgres';
import { account, admin, creation, resetIdentity, sql } from '../fixtures/db.ts';
import { createDatabase, prepareGrant, type PreparedGrant } from '../../supabase/functions/_shared/backend/database.ts';
import { prepareActivityV1 } from '../../supabase/functions/_shared/backend/jobs.ts';
import { createPaymentStore } from '../../supabase/functions/_shared/backend/payments.ts';
import type { PaymentOutcome } from '../../supabase/functions/_shared/contracts/payments.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { DAY_MS } from '../../supabase/functions/_shared/domain/daily-reward.ts';
import { planExpedition, type ExpeditionRewards } from '../../supabase/functions/_shared/domain/expedition.ts';
import { applyXp } from '../../supabase/functions/_shared/domain/inventory.ts';
import { retainedRules } from '../../supabase/functions/_shared/domain/rules.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import type { ActivitySnapshot, JobKind, JobLease } from '../../supabase/functions/_shared/domain/types.ts';

const database = createDatabase(admin);
const paymentStore = createPaymentStore(admin);
const SLOT = 4_800_000;
const sword = CATALOG_V1.items['sword:1:common'];
const loot = [{ catalogId: 'sword:1:common', catalogVersion: 'v1', quantity: 1, origin: 'expedition' }] as const;
const full = { ok: false, code: 'inventory-full' };
const dbNow = async () => Number((await sql`select private.planning_now_ms() as ms`)[0].ms);

async function fighter(level = 1) {
  const user = await account();
  const actor = { userId: user.id };
  const result = await database.createGladiator(actor, creation('Bag ' + randomUUID().slice(0, 8)));
  if (!result.ok) throw Error(`creation refused: ${result.code}`);
  const gid = result.value.gladiatorId;
  await sql`update public.wallets set money=1000 where gladiator_id=${gid}`;
  if (level !== 1) await sql`update public.gladiators set level=${level} where id=${gid}`;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await user.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  return { id: user.id, actor, gid, state };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

async function insertSwords(owner: Fighter, count: number) {
  const item = { catalogId: sword.id, catalogVersion: 'v1', tier: sword.tier, rarity: sword.rarity, stats: sword.stats,
    quantity: 1, origin: 'shop', binding: sword.binding, reservation: null };
  return sql<{ id: string }[]>`insert into public.item_instances(id,gladiator_id,item)
    select ids.id,${owner.gid},${sql.json(item as never)}::jsonb||jsonb_build_object('id',ids.id,'ownerId',${owner.gid}::text)
    from (select gen_random_uuid() as id from generate_series(1,${count})) ids returning id`;
}

async function fillTo(owner: Fighter, size: number) {
  const remaining = size - (await owner.state()).inventory.length;
  expect(remaining).toBeGreaterThanOrEqual(0);
  await insertSwords(owner, remaining);
  expect((await owner.state()).inventory).toHaveLength(size);
}

async function grantSlots(owner: Fighter, count: number) {
  await sql`insert into public.entitlements(owner_id,sku,slot,source,granted_at_ms)
    select ${owner.id},'bag-slots',s,'renown',0 from generate_series(1,${count}) s`;
}

const buyFromShop = (owner: Fighter, catalogId = sword.id, quantity = 1) => database.inventory(owner.actor,
  { kind: 'buy-shop', operationId: randomUUID(), catalogId, catalogVersion: 'v1', quantity });
const buyListing = (owner: Fighter, listingId: string) => database.market(owner.actor,
  { kind: 'buy-listing', operationId: randomUUID(), listingId });
const buyBack = (owner: Fighter, saleId: number) => database.buyBack(owner.actor,
  { kind: 'buy-back', operationId: randomUUID(), saleId });
const salvageGear = (owner: Fighter, itemId: string) => database.salvageItem(owner.actor,
  { kind: 'salvage-item', operationId: randomUUID(), itemId });

async function listSword(seller: Fighter) {
  const [{ id }] = await insertSwords(seller, 1);
  const result = await database.market(seller.actor, { kind: 'create-listing', operationId: randomUUID(), itemId: id, price: 25 });
  if (!result.ok || !('expiresAtMs' in result.value)) throw Error('listing setup failed');
  return result.value.listingId;
}

async function sellSword(owner: Fighter) {
  const [{ id }] = await insertSwords(owner, 1);
  expect(await database.inventory(owner.actor, { kind: 'sell-item', operationId: randomUUID(), itemId: id, quantity: 1 }))
    .toMatchObject({ ok: true });
  const sale = (await owner.state()).buyBack.find(entry => entry.item.id === id);
  if (!sale) throw Error('missing buy-back sale');
  return sale.saleId;
}

async function applyPlan(owner: Fighter, prepared: PreparedGrant) {
  const [{ applied }] = await sql`select private.apply_inventory_plan(${owner.gid},${sql.json(prepared as never)}) as applied`;
  return applied;
}

async function claimDay7(owner: Fighter) {
  const day = Math.floor((await dbNow()) / DAY_MS);
  const receipt = randomUUID();
  // Seed yesterday's sixth claim, then let the real command decide today's reward.
  await sql`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(${owner.id},${randomUUID()},${receipt},${owner.gid},'{"kind":"claim-daily-reward"}',${Buffer.from('daily')},'{"ok":true}')`;
  await sql`insert into public.daily_rewards(gladiator_id,claim_day,streak_day,receipt_id) values(${owner.gid},${day - 1},6,${receipt})
    on conflict (gladiator_id) do update set claim_day=excluded.claim_day,streak_day=excluded.streak_day,receipt_id=excluded.receipt_id`;
  return database.claimDailyReward(owner.actor, { kind: 'claim-daily-reward', operationId: randomUUID() });
}

async function setStackQuantity(owner: Fighter, id: string, quantity: number) {
  await sql`update public.item_instances set item=jsonb_set(item,'{quantity}',to_jsonb(${quantity}::int))
    where gladiator_id=${owner.gid} and id=${id}`;
}

/**
 * 2.0.2 (SQL58 part 2): Day 7's supply chest of 2 stamina potions, 1 health potion and 3 salvage. Checks the units `placed`, that
 * the rest sold at their sell values (stamina 8, health 6, salvage the active rules' value) and the gold that credited.
 */
async function expectDay7(owner: Fighter, placed: { staminaPotions: number; healthPotions: number; salvage: number }, label = 'Day 7') {
  const before = await owner.state();
  const [{ version }] = await sql`select private.active_rules_version() as version`;
  const potionsSoldFor = (2 - placed.staminaPotions) * CATALOG_V1.potions['stamina-potion'].npcSellValue
    + (1 - placed.healthPotions) * CATALOG_V1.potions['health-potion'].npcSellValue;
  const salvageSoldFor = (3 - placed.salvage) * retainedRules(version).inventory.salvageSellValue;
  expect(await claimDay7(owner), label).toMatchObject({ ok: true, value: { day: 7, gold: 0, renown: 10, ...placed, potionsSoldFor, salvageSoldFor } });
  const after = await owner.state();
  expect(after.wallets.money - before.wallets.money, label).toBe(potionsSoldFor + salvageSoldFor);
  return { before, after };
}

async function expectSoldDay7(owner: Fighter) {
  const { before, after } = await expectDay7(owner, { staminaPotions: 0, healthPotions: 0, salvage: 0 }, 'Day 7, all sold');
  expect(after.inventory).toEqual(before.inventory);
}

/** Leave one slot available for the following acquisition path of the same capacity. */
async function freeNewSlot(owner: Fighter, before: OwnerState, capacity: number) {
  const { inventory } = await owner.state();
  expect(inventory).toHaveLength(capacity);
  const old = new Set(before.inventory.map(item => item.id));
  const added = inventory.filter(item => !old.has(item.id));
  expect(added).toHaveLength(1);
  await sql`delete from public.item_instances where gladiator_id=${owner.gid} and id=${added[0].id}`;
}

async function paidBag(owner: Fighter): Promise<PaymentOutcome> {
  const [settings] = await sql`select checkout_enabled,environment from public.payment_settings where singleton`;
  await sql`update public.payment_settings set checkout_enabled=true,environment='fake' where singleton`;
  try {
    const reservation = await paymentStore.reserve(owner.id, 'bag-slots');
    if (!reservation.ok) throw Error(`reservation refused: ${reservation.code}`);
    const { id, amountMinor, currency } = reservation.order;
    const providerOrderId = randomUUID();
    expect(await paymentStore.attach(id, providerOrderId, `http://127.0.0.1:54399/checkoutnow?token=${providerOrderId}`)).toEqual({ ok: true });
    expect(await paymentStore.beginCapture(id, owner.id)).toMatchObject({ status: 'capturing' });
    const completed: PaymentOutcome = { environment: 'fake', orderId: id, providerOrderId, captureId: randomUUID(),
      eventId: null, eventType: null, kind: 'completed', amountMinor, currency };
    expect(await paymentStore.apply(completed)).toEqual({ ok: true, orderId: id, status: 'paid' });
    return completed;
  } finally {
    await sql`update public.payment_settings set checkout_enabled=${settings.checkout_enabled},environment=${settings.environment} where singleton`;
  }
}

async function claimJobs(tx: TransactionSql, kind: JobKind): Promise<JobLease[]> {
  return (await tx`select public.claim_jobs(${randomUUID()},${kind},20) as jobs`)[0].jobs;
}

async function settleRefundedExpedition(owner: Fighter) {
  const initial = await owner.state();
  const activityId = randomUUID(), slotIndex = Math.floor((await dbNow()) / SLOT) - 1;
  const starts = slotIndex * SLOT, ends = starts + SLOT;
  const { level, xp } = initial.progression;
  const build = { ...initial.currentBuild, allocations: { strength: 150, agility: 5, vitality: 30, endurance: 5, precision: 5 } };
  const prepared = prepareActivityV1({ gladiatorId: owner.gid, slotIndex, rulesVersion: 'v1', level, earnedPoints: 300, build, items: initial.inventory });
  const snapshot: ActivitySnapshot = { activityId, gladiatorId: owner.gid, slotIndex, cutoffMs: starts,
    choice: { kind: 'expedition', expeditionId: 'woodland' }, scheduleVersion: 1, ...prepared,
    build: prepared.snapshot, starting: { stamina: initial.stamina, level, xp, earnedPoints: 300, unspentPoints: 105,
      league: 'bronze', rating: 1000, peakStrength: initial.progression.peakStrength, tournamentOptIn: false } };
  // Keep the fabricated finished slot, coordinator adjustment and all job state inside this transaction.
  const rollback = new Error('rollback expedition fixture');
  await expect(sql.begin(async tx => {
    await tx`update private.coordinator set published_slot=greatest(published_slot,${slotIndex}) where singleton`;
    await tx`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,debited)
      values(${activityId},${owner.gid},${slotIndex},${starts},${ends},${tx.json(snapshot.choice)},'expedition','active',true)`;
    await tx`insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version)
      values(${activityId},${tx.json(snapshot as never)},'success','v1')`;
    await tx`select private.prepare_activity_jobs(${activityId})`;
    const [simulation] = await claimJobs(tx, 'simulation');
    expect(simulation?.activityId).toBe(activityId);
    const proposal = planExpedition(snapshot, simulation.seed, RULES_V1);
    expect(proposal.success).toBe(true);
    const [{ committed }] = await tx`select public.commit_expedition_plan(${simulation.id},${simulation.token},${tx.json(proposal as never)}) as committed`;
    expect(committed).toMatchObject({ ok: true });
    for (let wave = 0; wave < 10; wave++) {
      const reveals = await claimJobs(tx, 'reveal');
      if (!reveals.length) break;
      for (const reveal of reveals) {
        const [{ result }] = await tx`select public.complete_job(${reveal.id},${reveal.token},'{}'::jsonb) as result`;
        expect(result).toMatchObject({ ok: true });
      }
    }
    const [job] = await claimJobs(tx, 'settlement');
    expect(job?.activityId).toBe(activityId);
    const [{ input }] = await tx<{ input: { state: OwnerState; rewards: ExpeditionRewards } }[]>`
      select public.expedition_settlement_input(${activityId},${job.token}) as input`;
    expect(input.state.inventoryCapacity).toBe(60);
    const grant = prepareGrant(input.state, input.rewards.loot, RULES_V1);
    expect(grant.plan.retained).toEqual([]);
    expect(grant.plan.overflowMoney).toBeGreaterThan(0);
    const progressionBaseline = { level: input.state.progression.level, xp: input.state.progression.xp };
    const settlement = { rewards: input.rewards, grant, progressionBaseline,
      progression: applyXp(progressionBaseline.level, progressionBaseline.xp, input.rewards.xp) };
    // Call the actual settlement RPC once, so a stale result cannot be hidden by the worker's retry.
    const [{ result }] = await tx`select public.settle_expedition(${activityId},${job.token},${tx.json(settlement as never)}) as result`;
    expect(result).toMatchObject({ ok: true, newGrants: 1,
      summary: { success: true, rewards: { items: [], overflowMoney: grant.plan.overflowMoney } } });
    expect(await tx`select status from public.activities where id=${activityId}`).toEqual([{ status: 'completed' }]);
    expect(await tx`select money::int as money from public.wallets where gladiator_id=${owner.gid}`)
      .toEqual([{ money: initial.wallets.money + input.rewards.money + grant.plan.overflowMoney }]);
    expect((await tx`select item from public.item_instances where gladiator_id=${owner.gid} order by id`).map(row => row.item))
      .toEqual(initial.inventory);
    throw rollback;
  })).rejects.toBe(rollback);
}

beforeAll(async () => {
  // Shops, listings and buy-back require the gladiator to have caught up to the current slot.
  const remaining = SLOT - (await dbNow()) % SLOT;
  if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
}, 151_000);
beforeEach(resetIdentity);
afterAll(() => sql.end());

describe('bag capacity from active bag-slot entitlements', () => {
  it('lets a full bag hold ten more items immediately after a renown purchase', async () => {
    const owner = await fighter();
    await sql`update public.wallets set renown=300 where gladiator_id=${owner.gid}`;
    await fillTo(owner, 60);
    await expect(insertSwords(owner, 1)).rejects.toThrow('inventory full');
    expect(await database.buyBagSlots(owner.actor, { kind: 'buy-bag-slots', operationId: randomUUID() }))
      .toMatchObject({ ok: true, value: { bagSlotsBought: 1, capacity: 70 } });
    await fillTo(owner, 70);
    await expect(insertSwords(owner, 1)).rejects.toThrow('inventory full');
  });

  it('holds 60, 70, 80 and 90 items with 0 to 3 bag-slot entitlements on every path', async () => {
    const seller = await fighter();
    const refusedListing = await listSword(seller);
    for (const [slots, capacity] of [[0, 60], [1, 70], [2, 80], [3, 90]]) {
      const owner = await fighter(3);
      await grantSlots(owner, slots);
      const sale = await sellSword(owner), refusedSale = await sellSword(owner);
      const listing = await listSword(seller);
      await fillTo(owner, capacity - 1);
      const before = await owner.state();

      await insertSwords(owner, 1);
      await expect(insertSwords(owner, 1), `direct insert at ${capacity}`).rejects.toThrow('inventory full');
      await freeNewSlot(owner, before, capacity);

      expect(await buyFromShop(owner), `shop at ${capacity - 1}`).toMatchObject({ ok: true });
      expect(await buyFromShop(owner), `shop at ${capacity}`).toEqual(full);
      await freeNewSlot(owner, before, capacity);

      expect(await buyFromShop(owner, 'stamina-potion', 9), `potion purchase at ${capacity - 1}`).toMatchObject({ ok: true });
      // SQL60: a potion stack holds 999, so 10 more top it up to 19 in the full bag; at 999 one more needs a new row.
      expect(await buyFromShop(owner, 'stamina-potion', 10), `potion top-up at ${capacity}`).toMatchObject({ ok: true, value: { itemIds: [] } });
      const potionStack = (await owner.state()).inventory.find(item => item.catalogId === 'stamina-potion');
      expect(potionStack?.quantity, `potion top-up at ${capacity}`).toBe(19);
      await setStackQuantity(owner, potionStack!.id, 999);
      expect(await buyFromShop(owner, 'stamina-potion'), `new potion stack at ${capacity}`).toEqual(full);
      await freeNewSlot(owner, before, capacity);

      const prepared = prepareGrant(await owner.state(), loot, RULES_V1);
      expect(prepared.plan.retained, `loot at ${capacity - 1}`).toHaveLength(1);
      expect(await applyPlan(owner, prepared)).toMatchObject({ itemIds: [expect.any(String)], overflowMoney: 0 });
      const filled = await owner.state();
      const tooLarge = prepareGrant({ ...filled, inventoryCapacity: capacity + 1 }, loot, RULES_V1);
      expect(tooLarge.plan.retained).toHaveLength(1);
      expect(await applyPlan(owner, tooLarge), `loot at ${capacity}`).toBeNull();
      await freeNewSlot(owner, before, capacity);

      expect(await buyListing(owner, listing), `Marketplace at ${capacity - 1}`).toMatchObject({ ok: true });
      expect(await buyListing(owner, refusedListing), `Marketplace at ${capacity}`).toEqual(full);
      await freeNewSlot(owner, before, capacity);

      expect(await buyBack(owner, sale), `buy-back at ${capacity - 1}`).toMatchObject({ ok: true });
      expect(await buyBack(owner, refusedSale), `buy-back at ${capacity}`).toEqual(full);
      await freeNewSlot(owner, before, capacity);

      // Day 7 with one free slot: the two stamina potions take it, the health potion and the salvage are sold.
      const { after: chest } = await expectDay7(owner, { staminaPotions: 2, healthPotions: 0, salvage: 0 }, `Day 7 at ${capacity - 1}`);
      const stack = chest.inventory.find(item => item.catalogId === 'stamina-potion');
      expect(stack?.quantity).toBe(2);
      expect(chest.inventory.filter(item => item.catalogId === 'health-potion' || item.catalogId === 'salvage')).toEqual([]);
      await setStackQuantity(owner, stack!.id, 999);
      await expectSoldDay7(owner);
      await freeNewSlot(owner, before, capacity);

      const [{ id }] = await insertSwords(owner, 1);
      expect(await salvageGear(owner, id), `gear salvage at ${capacity}`).toMatchObject({ ok: true, value: { salvage: 1 } });
      const bag = (await owner.state()).inventory;
      expect(bag).toHaveLength(capacity);
      expect(bag.some(item => item.id === id)).toBe(false);
      expect(bag.find(item => item.catalogId === 'salvage')?.quantity).toBe(1);
    }
  }, 60_000);

  it('keeps every item when a refund leaves 65 items in 60 slots, lets nothing new in until below 60, and sells loot and Day 7 supplies that do not fit', async () => {
    const owner = await fighter(3), seller = await fighter();
    const sale = await sellSword(owner), listing = await listSword(seller);
    const order = await paidBag(owner);
    expect(await buyFromShop(owner, 'stamina-potion', 7)).toMatchObject({ ok: true });
    const id = randomUUID();
    const stack: ItemInstance = { id, ownerId: owner.gid, catalogId: 'salvage', catalogVersion: 'v1', tier: 1, rarity: 'common',
      stats: CATALOG_V1.salvage.stats, quantity: 999, origin: 'expedition', binding: 'tradable', reservation: null };
    await sql`insert into public.item_instances(id,gladiator_id,item) values(${id},${owner.gid},${sql.json(stack)})`;
    await fillTo(owner, 65);
    const before = await owner.state();
    expect(before.inventoryCapacity).toBe(70);
    const preparedBeforeRefund = prepareGrant(before, loot, RULES_V1);
    expect(preparedBeforeRefund.plan.retained).toHaveLength(1);
    expect(await paymentStore.apply({ ...order, kind: 'full-refund' })).toEqual({ ok: true, orderId: order.orderId, status: 'refunded' });
    const refunded = await owner.state();
    expect(refunded).toMatchObject({ inventoryCapacity: 60, looks: { bagSlotsBought: 0 } });
    expect(refunded.inventory).toEqual(before.inventory);
    expect(refunded.wallets).toEqual(before.wallets);

    await expect(insertSwords(owner, 1)).rejects.toThrow('inventory full');
    expect(await buyFromShop(owner)).toEqual(full);
    expect(await buyListing(owner, listing)).toEqual(full);
    expect(await buyBack(owner, sale)).toEqual(full);
    expect(await applyPlan(owner, preparedBeforeRefund)).toBeNull();
    const removable = refunded.inventory.filter(item => item.catalogId === sword.id && item.reservation === null && item.origin === 'shop').slice(0, 6);
    expect(removable).toHaveLength(6);
    expect(await salvageGear(owner, removable[0].id)).toEqual(full);
    expect((await owner.state()).inventory).toEqual(refunded.inventory);

    await settleRefundedExpedition(owner);
    // Day 7 over capacity: the two stamina potions join the open stack of 7; the health potion and the salvage (999) are sold.
    const potions = refunded.inventory.find(item => item.catalogId === 'stamina-potion');
    expect(potions?.quantity).toBe(7);
    const { after: joined } = await expectDay7(owner, { staminaPotions: 2, healthPotions: 0, salvage: 0 }, 'Day 7 at 65 of 60');
    expect(joined.inventory).toEqual(refunded.inventory.map(item => item.id === potions!.id ? { ...item, quantity: 9 } : item));
    await setStackQuantity(owner, id, 5);
    await setStackQuantity(owner, potions!.id, 998);
    // Then the salvage joins its stack of 5 and one stamina potion the stack of 998 (999 is full since SQL60); the other and the health
    // potion are sold.
    const { after: stacked } = await expectDay7(owner, { staminaPotions: 1, healthPotions: 0, salvage: 3 }, 'Day 7 on open stacks');
    expect(stacked.inventory).toEqual(refunded.inventory.map(item => item.id === id ? { ...item, quantity: 8 }
      : item.id === potions!.id ? { ...item, quantity: 999 } : item));
    await setStackQuantity(owner, potions!.id, 996);
    expect(await buyFromShop(owner, 'stamina-potion', 3)).toMatchObject({ ok: true, value: { itemIds: [] } });
    expect(await buyFromShop(owner, 'stamina-potion')).toEqual(full);
    expect((await owner.state()).inventory).toEqual(stacked.inventory);

    for (const [index, item] of removable.entries()) {
      expect(await database.inventory(owner.actor, { kind: 'discard-item', operationId: randomUUID(), itemId: item.id, quantity: 1 }))
        .toMatchObject({ ok: true });
      if (index < 5) expect(await buyFromShop(owner), `shop with ${64 - index} items`).toEqual(full);
    }
    expect((await owner.state()).inventory).toHaveLength(59);
    expect(await buyFromShop(owner)).toMatchObject({ ok: true });
    expect((await owner.state()).inventory).toHaveLength(60);
  });

  it('reports the same capacity in owner_state as private.bag_capacity', async () => {
    const owner = await fighter(), other = await fighter();
    await grantSlots(other, 3);
    expect(await owner.state()).toMatchObject({ inventoryCapacity: 60, looks: { banner: null, pet: null, owned: [], bagSlotsBought: 0 } });
    await grantSlots(owner, 2);
    await sql`insert into public.entitlements(owner_id,sku,slot,source,redemption_id,granted_at_ms)
      values(${owner.id},'supporter-banner',1,'coupon',gen_random_uuid(),0),(${owner.id},'camp-dog',1,'coupon',gen_random_uuid(),0)`;
    await sql`update public.gladiators set look_banner='supporter',look_pet='camp-dog' where id=${owner.gid}`;
    expect(await owner.state()).toMatchObject({ inventoryCapacity: 80,
      looks: { banner: 'supporter', pet: 'camp-dog', owned: ['camp-dog', 'supporter-banner'], bagSlotsBought: 2 } });
    await sql`update public.entitlements set status='revoked',revoked_at_ms=1,revoke_reason='operator'
      where owner_id=${owner.id} and sku in ('bag-slots','supporter-banner') and slot=1`;
    await sql`update public.gladiators set look_banner='arena' where id=${owner.gid}`;
    const [{ capacity }] = await sql.begin(async tx => {
      await tx`set local role service_role`;
      return tx`select private.bag_capacity(${owner.gid}) as capacity`;
    });
    expect(capacity).toBe(70);
    expect(await owner.state()).toMatchObject({ inventoryCapacity: capacity,
      looks: { banner: 'arena', pet: 'camp-dog', owned: ['camp-dog'], bagSlotsBought: 1 } });
    expect(await other.state()).toMatchObject({ inventoryCapacity: 90, looks: { owned: [], bagSlotsBought: 3 } });
  });

  it('leaves no 60-slot literal in a function that counts item_instances', async () => {
    const bagLiteral = String.raw`(>=|>)\s*60\M`;
    expect(await sql`select n.nspname,p.proname from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('public','private') and p.prosrc ilike '%item_instances%'
        and p.prosrc ~ ${bagLiteral} order by 1,2`).toEqual([]);
  });
});
