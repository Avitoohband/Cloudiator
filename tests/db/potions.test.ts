import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous, resetIdentity, creation, request, directEdge } from '../fixtures/db.ts';
import { readOwner } from '../../src/lib/api/reads';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase, prepareShopPurchase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { DrinkStaminaValue, GameCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { POTION_BUY_LIMIT, STAMINA_POTION, type PotionId } from '../../supabase/functions/_shared/domain/potions.ts';

// Patch 2.0 potions (supabase/sql/34-items.sql B1-B2, M40). The Healer sells the stamina potion for 20 gold and the health potion for
// 15 (both tier 1, common, tradable, origin shop), 999 to a bag slot since SQL60 (M52; 10 before), 1 to 10 a purchase: a purchase
// tops up the open stack of its potion first (item-id order), then opens a row, and the 60-slot bag counts the new rows, not the units. An NPC buys them back for 8 and 6
// gold each (no buy back, as salvage). A stamina potion gives +30 stamina up to the maximum, at most 2 a game day (4 hours,
// floor(planning ms / 14,400,000)), decided wholly in SQL (public.drink_stamina_potion); the owner read carries staminaPotions.
// Purchases go through the real handler and Edge database call, so the TypeScript plan is the one SQL checks.
type Outcome = { ok: boolean; code?: string; receiptId?: string; retryAfterMs?: number; value?: Record<string, unknown> };
declare module 'vitest' {
  interface Matchers<R extends void | Promise<void> = void | Promise<void>, T = unknown> { toHaveCode(code: string): R }
}
expect.extend({
  toHaveCode(received: Outcome, code: string) {
    return { pass: received?.ok === false && received.code === code,
      message: () => `expected a failed result with code ${code}, received ${JSON.stringify(received)}` };
  },
});

const SLOT = 4_800_000;
const GAME_DAY = STAMINA_POTION.gameDayMs;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const buy = (catalogId: string, quantity = 1): Extract<GameCommand, { kind: 'buy-shop' }> => ({ kind: 'buy-shop', operationId: randomUUID(), catalogId, catalogVersion: 'v1', quantity });
const sell = (itemId: string, quantity = 1): GameCommand => ({ kind: 'sell-item', operationId: randomUUID(), itemId, quantity });
const discard = (itemId: string, quantity = 1): GameCommand => ({ kind: 'discard-item', operationId: randomUUID(), itemId, quantity });
const drink = (operationId: string = randomUUID()) => ({ kind: 'drink-stamina-potion' as const, operationId });

/** Real creation through the handler; the trusted local operator then funds the wallet (as shops.test.ts's fighter). */
async function fighter(options: { money?: number; level?: number } = {}) {
  const owner = await account();
  const created = await send(owner.token, creation('Potion ' + randomUUID().slice(0, 8)));
  expect(created.ok).toBe(true);
  const gid = created.value!.gladiatorId as string;
  await sql`update public.wallets set money=${String(options.money ?? 1000)} where gladiator_id=${gid}`;
  if (options.level) await sql`update public.gladiators set level=${options.level} where id=${gid}`;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await owner.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  const wallet = async () => {
    const row = (await sql`select money::text, renown::text from public.wallets where gladiator_id=${gid}`)[0];
    return { money: Number(row.money), renown: Number(row.renown) };
  };
  const items = async () => (await sql`select item from public.item_instances where gladiator_id=${gid} order by id`).map(row => row.item as ItemInstance);
  const potions = async (id: PotionId) => (await items()).filter(item => item.catalogId === id);
  const ledger = async () => (await sql`select money_delta::float8 as money, renown_delta::float8 as renown, reason, receipt_id::text as receipt
    from public.wallet_ledger where gladiator_id=${gid} and reason<>'creation' order by created_at`).map(row => ({ ...row }));
  async function fill(count: number) {
    const entry = CATALOG_V1.items['sword:1:common'];
    const template = { catalogId: entry.id, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: entry.stats, quantity: 1, origin: 'shop', binding: 'tradable', reservation: null };
    await sql`insert into public.item_instances(id,gladiator_id,item) select x.id,${gid},${sql.json(template as never)}::jsonb||jsonb_build_object('id',x.id,'ownerId',${gid}::text)
      from (select gen_random_uuid() as id from generate_series(1,${count})) x`;
  }
  return { ...owner, gid, state, wallet, items, potions, ledger, fill };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

/** Operator setup: a potion stack of `quantity` as the Healer sells it (with `id` and an optional reservation). */
async function addPotion(q: Sql, gid: string, catalogId: PotionId, quantity: number, id: string = randomUUID(), reservation: ItemInstance['reservation'] = null) {
  const entry = CATALOG_V1.potions[catalogId];
  const value = { id, ownerId: gid, catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity,
    origin: 'shop', binding: entry.binding, reservation };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
  return value as ItemInstance;
}
/** In the rollback-only transaction: the planning clock at `ms` and the gladiator caught up to that slot (or `slot`). */
async function setClock(tx: TransactionSql, ms: number, gid: string, slot = Math.floor(ms / SLOT)) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  await tx`update public.gladiators set processed_slot_index=${slot} where id=${gid}`;
}
/** The backend's call (as the operator, in the same transaction), with the command the Edge would send unless another is given. */
async function call(tx: TransactionSql, owner: string | null, operationId: string | null, command: unknown = drink(operationId ?? undefined)) {
  const [{ result }] = await tx`select public.drink_stamina_potion(${owner},${operationId},${tx.json({ command } as never)}) as result`;
  return result as Outcome & { value?: DrinkStaminaValue };
}
async function drinkAt(tx: TransactionSql, ms: number, f: Fighter, operationId: string = randomUUID(), command?: unknown) {
  await setClock(tx, ms, f.gid);
  return call(tx, f.id, operationId, command ?? drink(operationId));
}
/** What a drink may change: the account's receipts, the stamina, the items, the ledger and the day row. */
async function written(q: Sql, f: Fighter) {
  const [row] = await q`select (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select stamina_current::int from public.gladiators where id=${f.gid}) as stamina,
    (select count(*) from public.wallet_ledger where gladiator_id=${f.gid})::int as ledger,
    (select money::float8 from public.wallets where gladiator_id=${f.gid}) as money,
    (select coalesce(jsonb_agg(item order by id),'[]'::jsonb) from public.item_instances where gladiator_id=${f.gid}) as items,
    (select to_jsonb(d) from public.stamina_potion_days d where d.gladiator_id=${f.gid}) as day`;
  return { ...row };
}

const ROLLBACK = new Error('rollback-only');
/** Runs `run` in a transaction that is always rolled back, then checks the planning clock is the real one again. */
async function rolledBack<T>(run: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let value: T | undefined;
  try {
    await sql.begin(async tx => { value = await run(tx); throw ROLLBACK; });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
  const [{ now }] = await sql`select private.planning_now_ms()::float8 as now`;
  expect(Math.abs(now - Date.now())).toBeLessThan(5000);
  return value as T;
}
/** The database's own clock (the container's may differ from this host's). */
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::float8 as ms`)[0].ms);
/**
 * Waits out the last `margin` ms before the next slot boundary by database time. Every game-day boundary is one (3 slots a game day),
 * so a real-time case neither changes game day nor answers processing (a new gladiator is caught up to its slot only).
 */
async function awayFromBoundary(margin = 30_000) {
  const left = SLOT - ((await dbNow()) % SLOT);
  if (left < margin) await new Promise(resolve => setTimeout(resolve, left + 1_000));
}

beforeEach(resetIdentity);
afterAll(() => sql.end());
beforeAll(async () => {
  // The scheduler catches gladiators up after a slot boundary; until it does, real-time commands answer processing.
  await awayFromBoundary(60_000);
}, 61_000 + 30_000);

describe('potions', () => {
  it('sells potions at the Healer for 20 and 15 gold, 999 to a slot, topping up the open stack first (potions, SQL60)', { timeout: 60_000 }, async () => {
    const owner = await fighter({ money: 1000 });
    const first = await send(owner.token, buy('stamina-potion', 3));
    expect(first).toMatchObject({ ok: true, value: { catalogId: 'stamina-potion', catalogVersion: 'v1', quantity: 3, currency: 'money',
      moneyDebit: 60, renownDebit: 0, bound: false } });
    const [stack] = first.value!.itemIds as string[];
    expect(first.value!.itemIds).toHaveLength(1);
    const entry = CATALOG_V1.potions['stamina-potion'];
    expect(await owner.potions('stamina-potion')).toEqual([{ id: stack, ownerId: owner.gid, catalogId: 'stamina-potion', catalogVersion: 'v1',
      tier: 1, rarity: 'common', stats: entry.stats, quantity: 3, origin: 'shop', binding: 'tradable', reservation: null }]);
    expect(await owner.wallet()).toEqual({ money: 940, renown: 0 });
    expect(await owner.ledger()).toEqual([{ money: -60, renown: 0, reason: 'shop-purchase', receipt: first.receiptId }]);

    // 7 more fill the stack to 10, and 6 more join it too (Avi's stamina 10 and 6, 2026-12-06): one row of 16, no new row.
    expect(await send(owner.token, buy('stamina-potion', 7))).toMatchObject({ ok: true, value: { itemIds: [], quantity: 7, moneyDebit: 140 } });
    const second = await send(owner.token, buy('stamina-potion', 6));
    expect(second).toMatchObject({ ok: true, value: { itemIds: [], quantity: 6, moneyDebit: 120 } });
    expect((await owner.potions('stamina-potion')).map(item => [item.id, item.quantity])).toEqual([[stack, 16]]);
    expect(await owner.wallet()).toEqual({ money: 680, renown: 0 });

    // 58 items held. 12 health potions are more than one purchase may hold (10, the parser's and SQL's limit; a purchase of 1 to 10
    // opens at most one row), so nothing is written.
    await owner.fill(55);
    expect((await owner.state()).inventory).toHaveLength(58);
    const snapshot = async () => ({ wallet: await owner.wallet(), items: await owner.items(), ledger: await owner.ledger() });
    let before = await snapshot();
    expect(await send(owner.token, buy('health-potion', 12))).toHaveCode('invalid');
    expect(await snapshot()).toEqual(before);
    // 10 open a row; one more sword fills the bag.
    const health = await send(owner.token, buy('health-potion', 10));
    expect(health).toMatchObject({ ok: true, value: { quantity: 10, moneyDebit: 150 } });
    const [healthStack] = health.value!.itemIds as string[];
    await owner.fill(1);
    expect(await owner.items()).toHaveLength(60);
    // The bag counts rows, not units: in the full bag both stacks take more (an 11th health potion, 9 stamina potions to 25).
    expect(await send(owner.token, buy('health-potion'))).toMatchObject({ ok: true, value: { itemIds: [], quantity: 1, moneyDebit: 15 } });
    expect(await send(owner.token, buy('stamina-potion', 9))).toMatchObject({ ok: true, value: { itemIds: [], quantity: 9, moneyDebit: 180 } });
    expect(Object.fromEntries((await owner.items()).filter(item => item.catalogId.endsWith('-potion')).map(item => [item.id, item.quantity])))
      .toEqual({ [stack]: 25, [healthStack]: 11 });
    // A full stack of 999 needs a 61st row for one more unit, and a stack of 995 one for 5: inventory-full, nothing written. 4 top it up.
    await sql`update public.item_instances set item=jsonb_set(item,'{quantity}','999') where id=${stack}`;
    await sql`update public.item_instances set item=jsonb_set(item,'{quantity}','995') where id=${healthStack}`;
    before = await snapshot();
    expect(await send(owner.token, buy('stamina-potion'))).toHaveCode('inventory-full');
    expect(await send(owner.token, buy('health-potion', 5))).toHaveCode('inventory-full');
    expect(await snapshot()).toEqual(before);
    expect(await send(owner.token, buy('health-potion', 4))).toMatchObject({ ok: true, value: { itemIds: [], quantity: 4, moneyDebit: 60 } });
    expect(Object.fromEntries((await owner.potions('health-potion')).map(item => [item.id, item.quantity]))).toEqual({ [healthStack]: 999 });
    expect(await owner.items()).toHaveLength(60);
    expect(await owner.wallet()).toEqual({ money: 275, renown: 0 });
    expect((await owner.ledger()).map(row => [row.money, row.reason])).toEqual([[-60, 'shop-purchase'], [-140, 'shop-purchase'],
      [-120, 'shop-purchase'], [-150, 'shop-purchase'], [-15, 'shop-purchase'], [-180, 'shop-purchase'], [-60, 'shop-purchase']]);
    // A potion row holds a whole 1 to 999, even for the operator. (Each value goes as text, cast in SQL: a parameter typed jsonb would
    // be sent JSON-encoded, so every one would arrive as a string.)
    for (const quantity of ['1000', '0', '2.5', '"3"']) {
      await expect(sql`update public.item_instances set item=jsonb_set(item,'{quantity}',${quantity}::text::jsonb) where id=${stack}`, quantity)
        .rejects.toMatchObject({ message: 'immutable item' });
    }
    for (const quantity of ['11', '998', '999']) await sql`update public.item_instances set item=jsonb_set(item,'{quantity}',${quantity}::text::jsonb) where id=${stack}`;
    expect((await owner.potions('stamina-potion')).find(item => item.id === stack)).toMatchObject({ quantity: 999 });

    // At most 10 in one purchase (POTION_BUY_LIMIT), though a stack holds 999: the Edge parser answers 400, and SQL refuses a prepared
    // 11 too, which would be one row.
    expect(POTION_BUY_LIMIT).toBe(10);
    expect(directEdge(owner.token, buy('stamina-potion', POTION_BUY_LIMIT + 1))).toMatchObject({ status: 400, body: { ok: false, code: 'invalid' } });
    const other = await fighter({ money: 1000 });
    const eleven = buy('health-potion', POTION_BUY_LIMIT + 1);
    const prepared = prepareShopPurchase(eleven, await other.state());
    expect(prepared && 'plan' in prepared ? prepared.plan.retained.map(row => row.quantity) : null).toEqual([11]);
    const [{ result }] = await sql`select public.buy_shop(${other.id},${eleven.operationId},${sql.json({ command: eleven, prepared } as never)}) as result`;
    expect(result).toEqual({ ok: false, code: 'invalid' });
    expect(await other.potions('health-potion')).toEqual([]);
    expect(await other.wallet()).toEqual({ money: 1000, renown: 0 });
  });

  it('sells part of a potion stack for 8 and 6 gold each, with no buy back, and discards part of one (potions)', async () => {
    const owner = await fighter({ money: 200 });
    const stamina = ((await send(owner.token, buy('stamina-potion', 5))).value!.itemIds as string[])[0];
    const health = ((await send(owner.token, buy('health-potion', 4))).value!.itemIds as string[])[0];
    expect(await owner.wallet()).toEqual({ money: 40, renown: 0 });
    expect(await send(owner.token, sell(stamina, 2))).toEqual({ ok: true, receiptId: expect.any(String),
      value: { itemId: stamina, quantity: 2, remainingQuantity: 3, moneyCredit: 16 } });
    expect(await send(owner.token, sell(health))).toMatchObject({ ok: true, value: { itemId: health, quantity: 1, remainingQuantity: 3, moneyCredit: 6 } });
    expect(await send(owner.token, discard(health, 2))).toEqual({ ok: true, receiptId: expect.any(String),
      value: { itemId: health, quantity: 2, remainingQuantity: 1 } });
    // More than the stack holds is invalid and changes nothing.
    expect(await send(owner.token, sell(stamina, 4))).toHaveCode('invalid');
    expect(Object.fromEntries((await owner.items()).filter(item => item.catalogId.endsWith('-potion')).map(item => [item.catalogId, item.quantity])))
      .toEqual({ 'stamina-potion': 3, 'health-potion': 1 });
    // The last units: the row goes.
    expect(await send(owner.token, sell(stamina, 3))).toMatchObject({ ok: true, value: { remainingQuantity: 0, moneyCredit: 24 } });
    expect(await owner.potions('stamina-potion')).toEqual([]);
    expect(await owner.wallet()).toEqual({ money: 86, renown: 0 });
    expect((await owner.ledger()).map(row => [row.money, row.reason])).toEqual([[-100, 'shop-purchase'], [-60, 'shop-purchase'],
      [16, 'npc-sale'], [6, 'npc-sale'], [24, 'npc-sale']]);
    // No buy back: no sale snapshot, and nothing in the owner's buy-back list.
    expect(await sql`select count(*)::int as n from public.npc_sales where gladiator_id=${owner.gid}`).toEqual([{ n: 0 }]);
    expect((await owner.state()).buyBack).toEqual([]);
    // A preparation with another unit value (a constant out of step with SQL's 8 and 6) is unavailable, with no receipt.
    const command = sell(health) as Extract<GameCommand, { kind: 'sell-item' }>;
    for (const unitValue of [7, 8]) {
      const [{ result }] = await sql`select public.sell_item(${owner.id},${command.operationId},${sql.json({ command,
        prepared: { catalogId: 'health-potion', catalogVersion: 'v1', unitValue } } as never)}) as result`;
      expect(result, String(unitValue)).toEqual({ ok: false, code: 'unavailable' });
    }
    expect(await sql`select count(*)::int as n from public.operation_receipts where operation_id=${command.operationId}`).toEqual([{ n: 0 }]);
    expect(await owner.wallet()).toEqual({ money: 86, renown: 0 });
    expect(await send(owner.token, command)).toMatchObject({ ok: true, value: { moneyCredit: 6, remainingQuantity: 0 } });
  });

  it('awards no item title and no item first for a potion (potions)', { timeout: 60_000 }, async () => {
    const owner = await fighter({ money: 1000 });
    const firsts = async (f: Fighter) => (await sql`select catalog_id from public.item_firsts where gladiator_id=${f.gid} order by catalog_id`).map(row => row.catalog_id);
    const titles = async (f: Fighter) => (await sql`select title_id from public.gladiator_titles where gladiator_id=${f.gid} order by title_id`).map(row => row.title_id);
    const counters = async (f: Fighter) => (await sql`select counter, value::float8 as value from public.title_counters where gladiator_id=${f.gid}
      and counter not in ('gold-v1','gold-v2') order by counter`).map(row => ({ ...row }));
    const before = { firsts: await firsts(owner), titles: await titles(owner), counters: await counters(owner) };
    expect(before.firsts).toEqual(['light-armor:1:common', 'sword:1:common']);
    const bought = await send(owner.token, buy('health-potion', 4));
    expect(bought.ok).toBe(true);
    expect((await send(owner.token, buy('stamina-potion', 2))).ok).toBe(true);
    expect({ firsts: await firsts(owner), titles: await titles(owner), counters: await counters(owner) }).toEqual(before);
    // Gear bought in the same bag still counts.
    expect((await send(owner.token, buy('axe:1:common'))).ok).toBe(true);
    expect(await firsts(owner)).toEqual(['axe:1:common', 'light-armor:1:common', 'sword:1:common']);
    // A potion stack moved by a Marketplace purchase earns its buyer nothing either.
    const buyer = await fighter({ money: 1000, level: 3 });
    const buyerBefore = { firsts: await firsts(buyer), titles: await titles(buyer), counters: await counters(buyer) };
    const listed = await send(owner.token, { kind: 'create-listing', operationId: randomUUID(), itemId: (bought.value!.itemIds as string[])[0], price: 40 });
    expect(listed.ok).toBe(true);
    expect(await send(buyer.token, { kind: 'buy-listing', operationId: randomUUID(), listingId: listed.value!.listingId })).toMatchObject({ ok: true });
    expect(await buyer.potions('health-potion')).toMatchObject([{ quantity: 4, ownerId: buyer.gid, reservation: null }]);
    expect({ firsts: await firsts(buyer), titles: await titles(buyer), counters: await counters(buyer) }).toEqual(buyerBefore);
  });

  it('drinks a stamina potion: +30 up to the maximum, one unit gone, counted in the owner read (potions)', { timeout: 150_000 }, async () => {
    await awayFromBoundary(90_000);
    const today = Math.floor((await dbNow()) / GAME_DAY), next = (today + 1) * GAME_DAY;
    const owner = await fighter({ money: 1000 });
    const stack = ((await send(owner.token, buy('stamina-potion', 3))).value!.itemIds as string[])[0];
    expect((await owner.state()).staminaPotions).toEqual({ drunkToday: 0, nextGameDayAtMs: next });
    await sql`update public.gladiators set stamina_current=64 where id=${owner.gid}`;
    expect((await owner.state()).stamina).toEqual({ current: 64, maximum: 104 });
    const one = await send(owner.token, drink());
    expect(one).toEqual({ ok: true, receiptId: expect.any(String), value: { staminaBefore: 64, staminaAfter: 94, drunkToday: 1, nextGameDayAtMs: next } });
    expect((await owner.potions('stamina-potion')).map(item => [item.id, item.quantity])).toEqual([[stack, 2]]);
    expect(await owner.state()).toMatchObject({ stamina: { current: 94, maximum: 104 }, staminaPotions: { drunkToday: 1, nextGameDayAtMs: next } });
    // Again: only 10 to the maximum.
    const two = await send(owner.token, drink());
    expect(two).toEqual({ ok: true, receiptId: expect.any(String), value: { staminaBefore: 94, staminaAfter: 104, drunkToday: 2, nextGameDayAtMs: next } });
    expect((await owner.potions('stamina-potion')).map(item => item.quantity)).toEqual([1]);
    expect(await owner.state()).toMatchObject({ stamina: { current: 104, maximum: 104 }, staminaPotions: { drunkToday: 2, nextGameDayAtMs: next } });
    // The client's own read keeps it (src/lib/api/reads.ts withStaminaPotions).
    expect((await readOwner(owner.client)).staminaPotions).toEqual({ drunkToday: 2, nextGameDayAtMs: next });
    // Each drink wrote its receipt (the command as sent and its digest) and no ledger row.
    expect(await sql`select request, request_digest=sha256(convert_to(request::text,'UTF8')) as digest, result from public.operation_receipts
      where receipt_id=${two.receiptId!}`).toEqual([{ request: { kind: 'drink-stamina-potion', operationId: expect.any(String) }, digest: true, result: two }]);
    expect((await owner.ledger()).map(row => row.reason)).toEqual(['shop-purchase']);

    // A third today: exactly daily-limit, even below the maximum, and nothing is written.
    await sql`update public.gladiators set stamina_current=50 where id=${owner.gid}`;
    const settled = await written(sql, owner);
    expect(await send(owner.token, drink())).toEqual({ ok: false, code: 'daily-limit' });
    expect(await written(sql, owner)).toEqual(settled);

    // A new game day (the operator moves the day row back one): at full stamina, conflict.
    await sql`update public.stamina_potion_days set game_day=game_day-1 where gladiator_id=${owner.gid}`;
    expect((await owner.state()).staminaPotions).toEqual({ drunkToday: 0, nextGameDayAtMs: next });
    await sql`update public.gladiators set stamina_current=stamina_maximum where id=${owner.gid}`;
    const full = await written(sql, owner);
    expect(await send(owner.token, drink())).toEqual({ ok: false, code: 'conflict' });
    expect(await written(sql, owner)).toEqual(full);

    // Below the maximum, a stack listed on the Marketplace is not drunk from: with no other stack, not-found.
    await sql`update public.gladiators set stamina_current=50 where id=${owner.gid}`;
    const listed = await send(owner.token, { kind: 'create-listing', operationId: randomUUID(), itemId: stack, price: 30 });
    expect(listed.ok).toBe(true);
    const listing = await written(sql, owner);
    expect(await send(owner.token, drink())).toEqual({ ok: false, code: 'not-found' });
    expect(await written(sql, owner)).toEqual(listing);
    // Without any potion: not-found.
    expect((await send(owner.token, { kind: 'cancel-listing', operationId: randomUUID(), listingId: listed.value!.listingId })).ok).toBe(true);
    expect(await send(owner.token, sell(stack))).toMatchObject({ ok: true, value: { remainingQuantity: 0 } });
    expect(await send(owner.token, drink())).toEqual({ ok: false, code: 'not-found' });
    expect(await owner.state()).toMatchObject({ stamina: { current: 50 }, staminaPotions: { drunkToday: 0, nextGameDayAtMs: next } });
  });

  it('starts a new game day of drinks exactly at a 4-hour boundary (potions)', async () => {
    const me = await fighter();
    const boundary = Date.UTC(2027, 0, 4, 16);
    expect(boundary % GAME_DAY).toBe(0);
    await rolledBack(async tx => {
      // Two stacks: the first by item id goes first, and is deleted at 0.
      const [low, high] = [randomUUID(), randomUUID()].sort();
      await addPotion(tx, me.gid, 'stamina-potion', 1, low);
      await addPotion(tx, me.gid, 'stamina-potion', 5, high);
      await tx`update public.gladiators set stamina_current=10 where id=${me.gid}`;
      expect(await drinkAt(tx, boundary - 1, me)).toEqual({ ok: true, receiptId: expect.any(String),
        value: { staminaBefore: 10, staminaAfter: 40, drunkToday: 1, nextGameDayAtMs: boundary } });
      expect((await written(tx, me)).items.filter((item: ItemInstance) => item.catalogId === 'stamina-potion').map((item: ItemInstance) => [item.id, item.quantity]))
        .toEqual([[high, 5]]);
      expect(await drinkAt(tx, boundary - 1, me)).toMatchObject({ ok: true, value: { staminaBefore: 40, staminaAfter: 70, drunkToday: 2, nextGameDayAtMs: boundary } });
      expect((await written(tx, me)).day).toEqual({ gladiator_id: me.gid, game_day: boundary / GAME_DAY - 1, drunk: 2 });
      const before = await written(tx, me);
      expect(await drinkAt(tx, boundary - 1, me)).toEqual({ ok: false, code: 'daily-limit' });
      expect(await written(tx, me)).toEqual(before);
      expect(await drinkAt(tx, boundary, me)).toEqual({ ok: true, receiptId: expect.any(String),
        value: { staminaBefore: 70, staminaAfter: 100, drunkToday: 1, nextGameDayAtMs: boundary + GAME_DAY } });
      const after = await written(tx, me);
      expect(after.day).toEqual({ gladiator_id: me.gid, game_day: boundary / GAME_DAY, drunk: 1 });
      expect(after.items.filter((item: ItemInstance) => item.catalogId === 'stamina-potion').map((item: ItemInstance) => [item.id, item.quantity])).toEqual([[high, 3]]);
      expect(after).toMatchObject({ receipts: before.receipts + 1, ledger: before.ledger, money: before.money });
    });
  });

  it('counts a day row dated after today as today, so a clock step backwards gives no extra drink (potions)', { timeout: 60_000 }, async () => {
    const me = await fighter();
    const boundary = Date.UTC(2027, 0, 4, 16), day = boundary / GAME_DAY;
    const dayRow = (tx: TransactionSql, gameDay: number, drunk: number) => tx`insert into public.stamina_potion_days(gladiator_id,game_day,drunk)
      values(${me.gid},${gameDay},${drunk}) on conflict (gladiator_id) do update set game_day=excluded.game_day,drunk=excluded.drunk`;
    await rolledBack(async tx => {
      await addPotion(tx, me.gid, 'stamina-potion', 5);
      await tx`update public.gladiators set stamina_current=10 where id=${me.gid}`;
      // Two drinks recorded on the next game day (the clock then stepped back): today allows none.
      await dayRow(tx, day, 2);
      await setClock(tx, boundary - 1, me.gid);
      const before = await written(tx, me);
      expect(await drinkAt(tx, boundary - 1, me)).toEqual({ ok: false, code: 'daily-limit' });
      expect(await written(tx, me)).toEqual(before);
      // One recorded on the next game day: one more, and the row keeps the later day, so that day allows no third.
      await dayRow(tx, day, 1);
      expect(await drinkAt(tx, boundary - 1, me)).toMatchObject({ ok: true, value: { staminaBefore: 10, staminaAfter: 40, drunkToday: 2 } });
      expect((await written(tx, me)).day).toEqual({ gladiator_id: me.gid, game_day: day, drunk: 2 });
      expect(await drinkAt(tx, boundary - 1, me)).toEqual({ ok: false, code: 'daily-limit' });
      expect(await drinkAt(tx, boundary, me)).toEqual({ ok: false, code: 'daily-limit' });
      // The game day after it starts again at 1.
      expect(await drinkAt(tx, boundary + GAME_DAY, me)).toMatchObject({ ok: true, value: { drunkToday: 1, nextGameDayAtMs: boundary + 2 * GAME_DAY } });
      expect((await written(tx, me)).day).toEqual({ gladiator_id: me.gid, game_day: day + 1, drunk: 1 });
    });
    // The owner read agrees: a row dated after the read's game day counts as today's.
    await awayFromBoundary(30_000);
    const today = Math.floor((await dbNow()) / GAME_DAY);
    await sql`insert into public.stamina_potion_days(gladiator_id,game_day,drunk) values(${me.gid},${today + 1},2)`;
    expect((await me.state()).staminaPotions).toEqual({ drunkToday: 2, nextGameDayAtMs: (today + 1) * GAME_DAY });
    await sql`update public.stamina_potion_days set game_day=${today - 1} where gladiator_id=${me.gid}`;
    expect((await me.state()).staminaPotions).toEqual({ drunkToday: 0, nextGameDayAtMs: (today + 1) * GAME_DAY });
  });

  it('lets at most two of three concurrent drinks through and refuses the third with daily-limit (potions)', { timeout: 60_000 }, async () => {
    await awayFromBoundary(30_000);
    const owner = await fighter({ money: 1000 });
    const stack = ((await send(owner.token, buy('stamina-potion', 3))).value!.itemIds as string[])[0];
    await sql`update public.gladiators set stamina_current=10 where id=${owner.gid}`;
    const results = await Promise.all([send(owner.token, drink()), send(owner.token, drink()), send(owner.token, drink())]);
    expect(results.filter(r => r.ok)).toHaveLength(2);
    expect(results.filter(r => !r.ok)).toEqual([{ ok: false, code: 'daily-limit' }]);
    expect(results.filter(r => r.ok).map(r => r.value!.drunkToday).sort()).toEqual([1, 2]);
    expect((await owner.state()).stamina.current).toBe(70);
    expect((await owner.potions('stamina-potion')).map(item => [item.id, item.quantity])).toEqual([[stack, 1]]);
    expect(await sql`select drunk from public.stamina_potion_days where gladiator_id=${owner.gid}`).toEqual([{ drunk: 2 }]);
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${owner.id} and request->>'kind'='drink-stamina-potion'`)
      .toEqual([{ n: 2 }]);
  });

  it('replays a drink, refuses another body under it, and answers processing while the world is behind (potions)', async () => {
    const me = await fighter();
    const at = Date.UTC(2027, 0, 4, 10) + 1_000;
    await rolledBack(async tx => {
      await addPotion(tx, me.gid, 'stamina-potion', 3);
      await tx`update public.gladiators set stamina_current=10 where id=${me.gid}`;
      // The gladiator has not reached the current slot: processing (retry in a second), not recorded.
      await setClock(tx, at, me.gid, Math.floor(at / SLOT) - 1);
      const before = await written(tx, me);
      const id = randomUUID();
      expect(await call(tx, me.id, id)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
      expect(await written(tx, me)).toEqual(before);
      // Caught up, the same operation drinks.
      const first = await drinkAt(tx, at, me, id);
      expect(first).toMatchObject({ ok: true, value: { staminaBefore: 10, staminaAfter: 40, drunkToday: 1 } });
      const settled = await written(tx, me);
      // The same operation and body answers its stored result, even later that day, and writes nothing more.
      expect(await drinkAt(tx, at + 1_000, me, id)).toEqual(first);
      // Another body under the operation is a conflict (the Edge parser refuses an extra key first; SQL refuses it too).
      expect(await drinkAt(tx, at + 2_000, me, id, { ...drink(id), extra: 1 })).toEqual({ ok: false, code: 'conflict' });
      expect(await written(tx, me)).toEqual(settled);
      // A new operation of any other shape is invalid and writes nothing: an extra key, another kind, another operation id, no
      // operation id, the operation id in capitals, a command that is not an object.
      const fresh = randomUUID();
      for (const body of [{ ...drink(fresh), itemId: randomUUID() }, { ...drink(fresh), kind: 'claim-daily-reward' }, drink(randomUUID()),
        { kind: 'drink-stamina-potion' }, drink(fresh.toUpperCase()), 'drink-stamina-potion', null]) {
        expect(await call(tx, me.id, fresh, body), JSON.stringify(body)).toEqual({ ok: false, code: 'invalid' });
      }
      expect(await call(tx, me.id, null, drink())).toEqual({ ok: false, code: 'invalid' });
      expect(await call(tx, null, randomUUID(), drink())).toEqual({ ok: false, code: 'unauthenticated' });
      expect(await written(tx, me)).toEqual(settled);
    });
    // An account without a gladiator: not-found, in SQL and through the handler, and no receipt.
    const stranger = await account();
    await rolledBack(async tx => {
      await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${at}::bigint'`);
      expect(await call(tx, stranger.id, randomUUID())).toEqual({ ok: false, code: 'not-found' });
    });
    expect(await send(stranger.token, drink())).toEqual({ ok: false, code: 'not-found' });
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${stranger.id}`).toEqual([{ n: 0 }]);
  });
});

/** SQL60 (M52), read when a case needs it, and the one-time merge between its markers (outside the historical replay block). */
const source60 = () => readFileSync(new URL('../../supabase/sql/60-potion-stack.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const mergeOf = (text: string) => text.match(/\n-- BEGIN SQL60 MERGE\n([^]*?)-- END SQL60 MERGE\n/)?.[1];
const migrations = new URL('../../supabase/migrations/', import.meta.url);

describe('potions in one bag slot (SQL60, M52)', () => {
  it("merges each gladiator's split v1 potion stacks into one row per kind at the lowest item id, leaves held stacks apart, loses no unit and is idempotent (potions)", { timeout: 60_000 }, async () => {
    const avi = await fighter(), apart = await fighter(), big = await fighter(), single = await fighter();
    const merge = mergeOf(source60());
    expect(merge).toBeDefined();
    const sorted = (count: number) => Array.from({ length: count }, () => randomUUID()).sort();
    const bag = async (q: Sql, f: Fighter) => (await q`select item from public.item_instances where gladiator_id=${f.gid} order by id`)
      .map(row => row.item as ItemInstance);
    const stacks = (items: ItemInstance[]) => items.filter(item => ['stamina-potion', 'health-potion', 'salvage'].includes(item.catalogId))
      .map(item => [item.id, item.catalogId, item.quantity]);
    const units = async (q: Sql) => (await q`select gladiator_id::text as gid, item->>'catalogId' as kind, sum((item->>'quantity')::int)::int as units
      from public.item_instances group by 1, 2 order by 1, 2`).map(row => ({ ...row }));
    const bags = async (q: Sql) => ({ units: await units(q), avi: await bag(q, avi), apart: await bag(q, apart), big: await bag(q, big),
      single: await bag(q, single) });
    const withoutQuantity = (items: ItemInstance[], id: string) => { const { quantity: _, ...rest } = items.find(item => item.id === id)!; return rest; };
    await rolledBack(async tx => {
      // Avi's bag (2026-12-06), in this item-id order: stamina 6, health 10, stamina 10, health 10.
      const [a1, a2, a3, a4] = sorted(4);
      await addPotion(tx, avi.gid, 'stamina-potion', 6, a1);
      await addPotion(tx, avi.gid, 'health-potion', 10, a2);
      await addPotion(tx, avi.gid, 'stamina-potion', 10, a3);
      await addPotion(tx, avi.gid, 'health-potion', 10, a4);
      // Held apart: a listed health stack of 5 and a health stack of 4 in a pending build, between free health stacks of 3 and 7; a
      // stamina row of another catalog version (none exists today) before a v1 stamina row of 1; and salvage, which is no potion.
      const [listed, low, pending, high, other, stamina, s1, s2] = sorted(8);
      await addPotion(tx, apart.gid, 'health-potion', 5, listed, { kind: 'listing', referenceId: randomUUID() });
      await addPotion(tx, apart.gid, 'health-potion', 3, low);
      await addPotion(tx, apart.gid, 'health-potion', 4, pending, { kind: 'pending-build', referenceId: randomUUID() });
      await tx`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${pending},${apart.gid},${randomUUID()})`;
      await addPotion(tx, apart.gid, 'health-potion', 7, high);
      const entry = CATALOG_V1.potions['stamina-potion'];
      await tx`insert into public.item_instances values(${other},${apart.gid},${tx.json({ id: other, ownerId: apart.gid, catalogId: 'stamina-potion',
        catalogVersion: 'v0', tier: 1, rarity: 'common', stats: entry.stats, quantity: 2, origin: 'shop', binding: 'tradable', reservation: null } as never)})`;
      await addPotion(tx, apart.gid, 'stamina-potion', 1, stamina);
      for (const [id, quantity] of [[s1, 5], [s2, 7]] as const) {
        await tx`insert into public.item_instances values(${id},${apart.gid},${tx.json({ id, ownerId: apart.gid, catalogId: 'salvage', catalogVersion: 'v1',
          tier: 1, rarity: 'common', stats: CATALOG_V1.salvage.stats, quantity, origin: 'expedition', binding: 'tradable', reservation: null } as never)})`;
      }
      // Over 999 in all: stamina 600, 700 and 800 (2,100), and health 1 then 999 (1,000).
      const [b1, b2, b3, h1, h2] = sorted(5);
      for (const [id, kind, quantity] of [[b1, 'stamina-potion', 600], [b2, 'stamina-potion', 700], [b3, 'stamina-potion', 800],
        [h1, 'health-potion', 1], [h2, 'health-potion', 999]] as const) await addPotion(tx, big.gid, kind, quantity, id);
      // One stack alone: nothing to merge.
      await addPotion(tx, single.gid, 'stamina-potion', 5);
      const before = await bags(tx);

      await tx.unsafe(merge!);
      const after = await bags(tx);
      // No unit is lost or made: every gladiator holds the same units of each item.
      expect(after.units).toEqual(before.units);
      // Avi: one stamina row of 16 and one health row of 20, each at the lower id; a survivor changes only in quantity.
      expect(stacks(after.avi)).toEqual([[a1, 'stamina-potion', 16], [a2, 'health-potion', 20]]);
      for (const id of [a1, a2]) expect(withoutQuantity(after.avi, id)).toEqual(withoutQuantity(before.avi, id));
      expect(after.avi).toHaveLength(before.avi.length - 2);
      // The listed 5 and the pending 4 stay as they were; the free 3 and 7 join at the lower id (10); the other version, the v1 stamina
      // row and the salvage stay.
      expect(stacks(after.apart)).toEqual([[listed, 'health-potion', 5], [low, 'health-potion', 10], [pending, 'health-potion', 4],
        [other, 'stamina-potion', 2], [stamina, 'stamina-potion', 1], [s1, 'salvage', 5], [s2, 'salvage', 7]]);
      for (const id of [listed, pending]) expect(after.apart.find(item => item.id === id)).toEqual(before.apart.find(item => item.id === id));
      // Over 999: the survivor fills to 999 and the rest stays in the next row, in item-id order.
      expect(stacks(after.big)).toEqual([[b1, 'stamina-potion', 999], [b2, 'stamina-potion', 999], [b3, 'stamina-potion', 102],
        [h1, 'health-potion', 999], [h2, 'health-potion', 1]]);
      expect(after.single).toEqual(before.single);

      // Idempotent: a second run changes nothing.
      await tx.unsafe(merge!);
      expect(await bags(tx)).toEqual(after);
    });
  });

  it('ships M52 completed from 60-potion-stack.sql: the four functions with their ACLs, the merge, then the reload (potions)', () => {
    // Would catch: a migration that drifts from the tested source (another number or rule changed), loses or misplaces an ACL, drops or
    // alters the merge (which the generator does not emit), or adds any other statement.
    const all = readdirSync(migrations).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_potion_stack.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_potion_stack\.sql$/);
    // The 52nd migration, after M51 (the Game Info limit).
    expect(all[50]).toMatch(/^\d{14}_game_info_limit\.sql$/);
    expect(all[51]).toBe(files[0]);
    const m52 = readFileSync(new URL(files[0], migrations), 'utf8');
    expect(m52).not.toContain('\r');
    const source = source60();
    const header = m52.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull potion_stack --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/60-potion-stack.sql', 'M01-M51']) expect(header, token).toContain(token);
    const set = 'SET local check_function_bodies = off;\n\n';
    expect(m52.startsWith(header + '\n' + set)).toBe(true);
    const rest = m52.slice((header + '\n' + set).length);
    const blank = (text: string) => text.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));
    const block = source.match(/\n-- BEGIN SQL60 RESTATEMENTS\n([^]*?)-- END SQL60 RESTATEMENTS\n/)![1];

    // Exactly the four functions, each body character for character the source's.
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], start: match.index!, end: match.index! + match[0].length }));
    const expected = definitions(block), shipped = definitions(rest);
    const names = ['private.apply_inventory_plan', 'private.guard_inventory_item', 'private.inventory_command', 'private.place_daily_units'];
    expect(expected.map(({ name }) => name).sort()).toEqual(names);
    expect(shipped.map(({ name }) => name).sort()).toEqual(names);
    expect(blank(rest).match(/^create (?:or replace )?function /gim)).toHaveLength(4);
    const body = (name: string) => shipped.find(fn => fn.name === name)!.body;
    for (const name of names) expect(body(name), name).toBe(expected.find(fn => fn.name === name)!.body);
    // A potion stack holds 999; one purchase still at most 10.
    expect(body('private.guard_inventory_item')).toContain("(new.item->>'quantity')::numeric not between 1 and 999");
    expect(body('private.apply_inventory_plan')).toContain("stack_limit:=case row_item->>'catalogId' when 'salvage' then 999 else 999 end;");
    expect(body('private.apply_inventory_plan')).toContain("(entry->>'quantity')::numeric not between 1 and 999");
    expect(body('private.inventory_command')).toContain('select coalesce(sum(999-(i.item->>\'quantity\')::integer),0) into room');
    expect(body('private.inventory_command')).toContain('new_rows:=(greatest(0,quantity-room)+998)/999;');
    expect(body('private.inventory_command')).toContain('(potion and quantity>10)');
    expect(body('private.place_daily_units')).toContain("stack_limit:=case place_daily_units.catalog_id when 'salvage' then 999 else 999 end;");
    for (const name of names) expect(body(name), name).not.toMatch(/between 1 and 10\b|else 10 end|\b10-\(|<10\b|\+9\)\/10/);

    // Each function is followed by the source's ACL for it (revoke first), and nothing else, up to the next function or the merge.
    const acls = (text: string) => text.match(/^(?:revoke|grant) [^;]*;/gm) ?? [];
    expect(acls(block)).toHaveLength(8);
    const ordered = [...shipped].sort((a, b) => a.start - b.start);
    const mergeAt = rest.indexOf('\n-- BEGIN SQL60 MERGE\n');
    expect(mergeAt).toBeGreaterThan(ordered[3].end);
    ordered.forEach((fn, i) => {
      const between = blank(rest.slice(fn.end, i < 3 ? ordered[i + 1].start : mergeAt));
      const signature = fn.name.replace(/^(\w+)\.(\w+)$/, '$1.$2(');
      const own = acls(block).filter(acl => acl.includes(` ${signature}`));
      expect(own, fn.name).toHaveLength(2);
      expect(own[0], fn.name).toMatch(/^revoke all on function /);
      expect(acls(between), fn.name).toEqual(own);
      expect(between.replace(/^(?:revoke|grant) [^;]*;/gm, '').trim(), fn.name).toBe('');
    });

    // The merge, verbatim between its markers, outside the source's replay block; then only the schema reload, last.
    expect(block).not.toContain('SQL60 MERGE');
    expect(mergeOf(source)).toBeDefined();
    // One DO block: CLI 2.120.0 applies a migration's statements in an implicit transaction, where a top-level LOCK TABLE is refused
    // ("LOCK TABLE can only be used in transaction blocks", the first M52 replay, 2026-12-06); inside the block the locks hold.
    const statements = blank(mergeOf(source)!).trim();
    expect(statements.startsWith('do $$\nbegin\n') && statements.endsWith('\nend $$;')).toBe(true);
    expect(statements.match(/\$\$/g)).toHaveLength(2);
    expect(mergeOf(m52)).toBe(mergeOf(source));
    const tail = blank(rest.slice(rest.indexOf('-- END SQL60 MERGE\n') + '-- END SQL60 MERGE\n'.length));
    expect(tail.trim()).toBe("notify pgrst, 'reload schema';");
  });
});
