import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous, resetIdentity, creation, request, directEdge } from '../fixtures/db.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { ForgeValue, GameCommand, SalvageValue } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { FORGE, isWeapon, salvageYield, upgradeCost } from '../../supabase/functions/_shared/domain/forge.ts';
import { planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import type { PotionId } from '../../supabase/functions/_shared/domain/potions.ts';

// Patch 2.0 salvage and the forge (supabase/sql/34-items.sql B4-B5, M40). Salvage turns one unworn, unlisted piece of gear, account-bound
// gear too, into 1, 2 or 3 salvage for item level 1, 5 or 10, plus 1 for uncommon and 2 for rare (renown gear counts by level only):
// the units top up the first open salvage stack by item id (v1, unreserved, outside a pending build, under 999) and the rest opens one
// new stack in the freed slot. The forge upgrades a weapon (sword, axe, spear or bow; worn or pending ones too, never a listed one) to
// +1, +2 and +3 for 2, 4 and 6 salvage, spent from the spendable stacks in item-id order. Both are decided wholly in SQL
// (public.salvage_item, public.forge_upgrade) in public.drink_stamina_potion's frame: each refusal writes nothing, a success writes
// one receipt and no ledger row. The upgrade is an `upgrade` key on the weapon's item JSON that stays through wear, listing, purchase,
// NPC sale and buy back; the guards refuse any other change of it, even the operator's. Commands go through the real handler and Edge
// database call (and the running Edge function once each), so the call shape is the one SQL answers.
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
const STACK = CATALOG_V1.salvage.stackLimit;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const salvage = (itemId: string, operationId: string = randomUUID()) => ({ kind: 'salvage-item' as const, operationId, itemId });
const forge = (itemId: string, operationId: string = randomUUID()) => ({ kind: 'forge-upgrade' as const, operationId, itemId });
const list = (itemId: string, price = 30): GameCommand => ({ kind: 'create-listing', operationId: randomUUID(), itemId, price });
const sell = (itemId: string): GameCommand => ({ kind: 'sell-item', operationId: randomUUID(), itemId, quantity: 1 });
function equip(state: OwnerState, weapon: string): Extract<GameCommand, { kind: 'queue-build' }> {
  return { kind: 'queue-build', operationId: randomUUID(), expectedVersion: state.buildVersion, classId: state.currentBuild.classId,
    stance: state.currentBuild.stance, allocation: state.currentBuild.allocations, equipment: { ...state.currentBuild.equipment, weapon } };
}

/** Operator setup: a catalog gear item (origin renown for renown variants), with optional overrides. `q` is `sql` or a transaction. */
async function addGear(q: Sql, gid: string, catalogId: string, overrides: Partial<ItemInstance> = {}) {
  const entry = CATALOG_V1.items[catalogId], id = overrides.id ?? randomUUID();
  const item = { id, ownerId: gid, catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity: 1,
    origin: entry.renownPrice === null ? 'shop' : 'renown', binding: entry.binding, reservation: null, ...overrides };
  await q`insert into public.item_instances values(${id},${gid},${q.json(item as never)})`;
  return item as ItemInstance;
}
/** Operator setup: a salvage stack as an expedition grants it (with `id` and an optional reservation). */
async function addSalvage(q: Sql, gid: string, quantity: number, id: string = randomUUID(), reservation: ItemInstance['reservation'] = null) {
  const value = { id, ownerId: gid, catalogId: 'salvage', catalogVersion: 'v1', tier: 1, rarity: 'common', stats: CATALOG_V1.salvage.stats,
    quantity, origin: 'expedition', binding: 'tradable', reservation };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
  return value as ItemInstance;
}
async function addPotion(q: Sql, gid: string, catalogId: PotionId, quantity: number) {
  const entry = CATALOG_V1.potions[catalogId], id = randomUUID();
  const value = { id, ownerId: gid, catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity,
    origin: 'shop', binding: entry.binding, reservation: null };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
  return value as ItemInstance;
}
/** Operator setup: `count` plain swords, so the bag holds that many more items. */
async function fill(q: Sql, gid: string, count: number) {
  const entry = CATALOG_V1.items['sword:1:common'];
  const template = { catalogId: entry.id, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: entry.stats, quantity: 1, origin: 'shop', binding: 'tradable', reservation: null };
  await q`insert into public.item_instances(id,gladiator_id,item) select x.id,${gid},${q.json(template as never)}::jsonb||jsonb_build_object('id',x.id,'ownerId',${gid}::text)
    from (select gen_random_uuid() as id from generate_series(1,${count})) x`;
}

/** Real creation through the handler; the trusted local operator then funds the wallet (as shops.test.ts's fighter). */
async function fighter(options: { money?: number; level?: number } = {}) {
  const owner = await account();
  const created = await send(owner.token, creation('Forge ' + randomUUID().slice(0, 8)));
  expect(created.ok).toBe(true);
  const gid = created.value!.gladiatorId as string;
  await sql`update public.wallets set money=${String(options.money ?? 1000)} where gladiator_id=${gid}`;
  if (options.level) await sql`update public.gladiators set level=${options.level} where id=${gid}`;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await owner.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  const items = async (q: Sql = sql) => (await q`select item from public.item_instances where gladiator_id=${gid} order by id`).map(row => row.item as ItemInstance);
  const item = async (id: string, q: Sql = sql) => (await items(q)).find(row => row.id === id);
  const stacks = async (q: Sql = sql) => (await items(q)).filter(row => row.catalogId === 'salvage').map(row => [row.id, row.quantity]);
  return { ...owner, gid, state, items, item, stacks };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;

/** What salvage and the forge may change: the account's receipts, the ledger, the wallet, the items, the sales and the listings. */
async function written(q: Sql, f: Fighter) {
  const [row] = await q`select (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select count(*) from public.wallet_ledger where gladiator_id=${f.gid})::int as ledger,
    (select money::float8 from public.wallets where gladiator_id=${f.gid}) as money,
    (select renown::float8 from public.wallets where gladiator_id=${f.gid}) as renown,
    (select coalesce(jsonb_agg(item order by id),'[]'::jsonb) from public.item_instances where gladiator_id=${f.gid}) as items,
    (select count(*) from public.npc_sales where gladiator_id=${f.gid})::int as sales,
    (select count(*) from private.market_listings where seller_gladiator_id=${f.gid})::int as listings`;
  return { ...row };
}
/** The backend's call (as the operator), with the command the Edge would send unless another is given. */
async function call(q: Sql, fn: 'salvage_item' | 'forge_upgrade', owner: string | null, operationId: string | null, command: unknown) {
  const input = q.json({ command } as never);
  const [{ result }] = fn === 'salvage_item'
    ? await q`select public.salvage_item(${owner},${operationId},${input}) as result`
    : await q`select public.forge_upgrade(${owner},${operationId},${input}) as result`;
  return result as Outcome;
}
/** The backend's call under the command's own operation id. */
const exec = (q: Sql, fn: 'salvage_item' | 'forge_upgrade', owner: string | null, command: { operationId: string }) =>
  call(q, fn, owner, command.operationId, command);
/** In the rollback-only transaction: the planning clock at `ms` and the gladiator caught up to that slot (or `slot`). */
async function setClock(tx: TransactionSql, ms: number, gid: string, slot = Math.floor(ms / SLOT)) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  await tx`update public.gladiators set processed_slot_index=${slot} where id=${gid}`;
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
/** Waits out the last `margin` ms before the next slot boundary by database time, so a real-time case never answers processing. */
async function awayFromBoundary(margin = 30_000) {
  const left = SLOT - ((await dbNow()) % SLOT);
  if (left < margin) await new Promise(resolve => setTimeout(resolve, left + 1_000));
}

beforeEach(resetIdentity, 60_000);
beforeEach(() => awayFromBoundary(20_000), 60_000);
afterAll(() => sql.end());
beforeAll(async () => {
  // The scheduler catches gladiators up after a slot boundary; until it does, real-time commands answer processing.
  await awayFromBoundary(60_000);
}, 61_000 + 30_000);

describe('salvage', () => {
  it('salvages gear for 1, 2 or 3 by level plus 1 uncommon and 2 rare, account-bound gear too (salvage)', { timeout: 60_000 }, async () => {
    const owner = await fighter();
    const gear = [['sword:1:common', 1], ['bow:5:renown', 2], ['spear:1:rare', 3], ['axe:10:uncommon', 4]] as const;
    let owned = 0;
    let stack: string | undefined;
    for (const [catalogId, units] of gear) {
      const item = await addGear(sql, owner.gid, catalogId);
      if (catalogId === 'bow:5:renown') expect(item).toMatchObject({ binding: 'bound', origin: 'renown' });
      expect(salvageYield(item), catalogId).toBe(units);
      const before = await written(sql, owner);
      const command = salvage(item.id);
      // The last one through the running Edge function, the others through the handler with the same database call.
      const result = catalogId === 'axe:10:uncommon' ? directEdge(owner.token, command).body as Outcome : await send(owner.token, command);
      owned += units;
      expect(result, catalogId).toEqual({ ok: true, receiptId: expect.any(String), value: { itemId: item.id, salvage: units, salvageOwned: owned } });
      expect(await owner.item(item.id), catalogId).toBeUndefined();
      // The first opened one stack in the freed slot, as an expedition's salvage loot but for its ids; each later one topped it up.
      const salvageRows = (await owner.items()).filter(row => row.catalogId === 'salvage');
      expect(salvageRows, catalogId).toHaveLength(1);
      if (stack === undefined) {
        stack = salvageRows[0].id;
        const loot = planInventoryGrant([], [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: units, origin: 'expedition' }], CATALOG_V1).retained[0];
        expect(salvageRows[0]).toEqual({ ...loot, id: stack, ownerId: owner.gid, reservation: null });
      }
      expect(await owner.stacks(), catalogId).toEqual([[stack, owned]]);
      // One receipt (the command as sent and its digest), no ledger row, the wallet unchanged.
      const after = await written(sql, owner);
      expect(after, catalogId).toMatchObject({ receipts: before.receipts + 1, ledger: before.ledger, money: before.money, renown: before.renown });
      expect(await sql`select request, request_digest=sha256(convert_to(request::text,'UTF8')) as digest, result from public.operation_receipts
        where receipt_id=${result.receiptId!}`).toEqual([{ request: command, digest: true, result }]);
    }
    expect(owned).toBe(10);
    expect((await owner.state()).inventory.filter(row => row.catalogId === 'salvage')).toMatchObject([{ id: stack, quantity: 10 }]);
  });

  it('returns the salvage an upgraded weapon cost (+2 sword: level/rarity yield + 6)', { timeout: 60_000 }, async () => {
    const owner = await fighter();
    await addSalvage(sql, owner.gid, 40);
    let owned = 40;
    // An uncommon sword:1 forged to +2 (2 + 4 spent) salvages for 1 + 1 + 6; a common sword:5 forged to +3 (2 + 4 + 6) for 2 + 12.
    for (const [catalogId, upgrades, units] of [['sword:1:uncommon', 2, 8], ['sword:5:common', 3, 14]] as const) {
      const sword = await addGear(sql, owner.gid, catalogId);
      for (let step = 1; step <= upgrades; step++) {
        expect(await send(owner.token, forge(sword.id)), `${catalogId} +${step}`).toMatchObject({ ok: true, value: { upgrade: step } });
      }
      owned -= (upgrades === 2 ? 6 : 12);
      const forged = await owner.item(sword.id) as ItemInstance;
      expect(forged.upgrade).toBe(upgrades);
      expect(salvageYield(forged), catalogId).toBe(units);
      const result = await send(owner.token, salvage(sword.id));
      owned += units;
      expect(result, catalogId).toEqual({ ok: true, receiptId: expect.any(String), value: { itemId: sword.id, salvage: units, salvageOwned: owned } });
      expect(await owner.item(sword.id), catalogId).toBeUndefined();
    }
  });

  it("refuses worn, listed and pending gear, salvage, potions and another gladiator's item, writing nothing (salvage)", { timeout: 60_000 }, async () => {
    const owner = await fighter();
    const state = await owner.state();
    const worn = [state.currentBuild.equipment.weapon!, state.currentBuild.equipment.body!];
    const listed = await addGear(sql, owner.gid, 'bow:1:common');
    expect(await send(owner.token, list(listed.id))).toMatchObject({ ok: true });
    const pending = await addGear(sql, owner.gid, 'axe:1:common');
    expect(await send(owner.token, equip(state, pending.id))).toMatchObject({ ok: true });
    expect((await owner.item(pending.id))!.reservation).toMatchObject({ kind: 'pending-build' });
    const stack = await addSalvage(sql, owner.gid, 4);
    const stamina = await addPotion(sql, owner.gid, 'stamina-potion', 2);
    const health = await addPotion(sql, owner.gid, 'health-potion', 1);
    const other = await fighter();
    const theirs = await addGear(sql, other.gid, 'sword:1:common');
    const before = await written(sql, owner);
    const theirsBefore = await written(sql, other);
    for (const id of [...worn, listed.id, pending.id]) expect(await send(owner.token, salvage(id)), id).toHaveCode('conflict');
    for (const id of [stack.id, stamina.id, health.id]) expect(await send(owner.token, salvage(id)), id).toHaveCode('invalid');
    for (const id of [theirs.id, randomUUID()]) expect(await send(owner.token, salvage(id)), id).toHaveCode('not-found');
    expect(await written(sql, owner)).toEqual(before);
    expect(await written(sql, other)).toEqual(theirsBefore);
  });

  it('tops up the open stack and opens a new one in the freed slot of a full bag, leaving full and listed stacks alone (salvage)', { timeout: 60_000 }, async () => {
    const owner = await fighter();
    // In item-id order: a full stack, a listed one and an open one; the full and the listed are passed over.
    const [full, listed, open]: string[] = [randomUUID(), randomUUID(), randomUUID()].sort();
    await addSalvage(sql, owner.gid, STACK, full);
    await addSalvage(sql, owner.gid, 5, listed, { kind: 'listing', referenceId: randomUUID() });
    await addSalvage(sql, owner.gid, STACK - 1, open);
    const axe = await addGear(sql, owner.gid, 'axe:10:rare');
    expect(salvageYield(axe)).toBe(5);
    await fill(sql, owner.gid, 60 - (await owner.items()).length);
    expect(await owner.items()).toHaveLength(60);
    const result = await send(owner.token, salvage(axe.id));
    expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: { itemId: axe.id, salvage: 5, salvageOwned: STACK + 5 + STACK + 4 } });
    // The open stack takes 1 (to 999), the other 4 open a stack in the slot the axe freed.
    expect((await owner.stacks()).filter(([id]) => [full, listed, open].includes(String(id)))).toEqual([[full, STACK], [listed, 5], [open, STACK]]);
    const fresh = (await owner.items()).filter(row => row.catalogId === 'salvage' && ![full, listed, open].includes(row.id));
    expect(fresh).toMatchObject([{ quantity: 4, origin: 'expedition', binding: 'tradable', reservation: null }]);
    expect(await owner.items()).toHaveLength(60);
    expect((await owner.item(listed))!.reservation).toMatchObject({ kind: 'listing' });

    // A full bag with no open stack: the units take the freed slot.
    const sword = (await owner.items()).find(row => row.catalogId === 'sword:1:common' && row.reservation === null)!;
    await sql`delete from public.item_instances where gladiator_id=${owner.gid} and id=${open}`;
    await sql`delete from public.item_instances where gladiator_id=${owner.gid} and id=${fresh[0].id}`;
    await fill(sql, owner.gid, 2);
    expect(await owner.items()).toHaveLength(60);
    expect(await send(owner.token, salvage(sword.id))).toMatchObject({ ok: true, value: { salvage: 1, salvageOwned: STACK + 5 + 1 } });
    expect(await owner.items()).toHaveLength(60);
    expect((await owner.stacks()).map(([, quantity]) => quantity).sort((a, b) => Number(a) - Number(b))).toEqual([1, 5, STACK]);
  });

  it('answers inventory-full, writing nothing, when the units need a row and the bag is over its 60 slots (salvage, ruling R10)', async () => {
    const owner = await fighter();
    const at = Date.UTC(2027, 0, 4, 10) + 1_000;
    await rolledBack(async tx => {
      // Deferred projection triggers fire at once here, so no trigger event is pending when the guard is switched off and on.
      await tx`set constraints all immediate`;
      await setClock(tx, at, owner.gid);
      const axe = await addGear(tx, owner.gid, 'axe:1:common');
      // An over-full bag (61 items, as a later bag size may leave after a refund): only the operator can place it, with the guard off.
      await tx`alter table public.item_instances disable trigger guard_inventory_item`;
      await fill(tx, owner.gid, 61 - (await owner.items(tx)).length);
      await tx`alter table public.item_instances enable trigger guard_inventory_item`;
      expect(await owner.items(tx)).toHaveLength(61);
      const before = await written(tx, owner);
      expect(await exec(tx, 'salvage_item', owner.id, salvage(axe.id))).toEqual({ ok: false, code: 'inventory-full' });
      expect(await written(tx, owner)).toEqual(before);
      // An open stack that takes every unit adds no row, so the salvage goes through (the operator places the stack as the bag above).
      await tx`alter table public.item_instances disable trigger guard_inventory_item`;
      const stack = await addSalvage(tx, owner.gid, 7);
      await tx`alter table public.item_instances enable trigger guard_inventory_item`;
      expect(await owner.items(tx)).toHaveLength(62);
      expect(await exec(tx, 'salvage_item', owner.id, salvage(axe.id))).toMatchObject({ ok: true, value: { salvage: 1, salvageOwned: 8 } });
      expect(await owner.stacks(tx)).toEqual([[stack.id, 8]]);
      expect(await owner.items(tx)).toHaveLength(61);
    });
  });
});

describe('forge', () => {
  it('upgrades a weapon to +1, +2 and +3 for 2, 4 and 6 salvage spent across stacks in id order, then refuses +4 (forge)', { timeout: 60_000 }, async () => {
    const owner = await fighter();
    const sword = await addGear(sql, owner.gid, 'sword:5:uncommon');
    // In item-id order: 1, a listed 50 (never spent), 3 and 20: 24 spendable.
    const [a, listed, b, c] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()].sort();
    await addSalvage(sql, owner.gid, 1, a);
    await addSalvage(sql, owner.gid, 50, listed, { kind: 'listing', referenceId: randomUUID() });
    await addSalvage(sql, owner.gid, 3, b);
    await addSalvage(sql, owner.gid, 20, c);
    const steps = [
      { upgrade: 1, spent: 2, left: 22, stacks: [[listed, 50], [b, 2], [c, 20]] },
      { upgrade: 2, spent: 4, left: 18, stacks: [[listed, 50], [c, 18]] },
      { upgrade: 3, spent: 6, left: 12, stacks: [[listed, 50], [c, 12]] },
    ];
    for (const step of steps) {
      expect(upgradeCost(step.upgrade - 1)).toBe(step.spent);
      const before = await written(sql, owner);
      const command = forge(sword.id);
      const result = step.upgrade === 3 ? directEdge(owner.token, command).body as Outcome : await send(owner.token, command);
      expect(result, String(step.upgrade)).toEqual({ ok: true, receiptId: expect.any(String),
        value: { itemId: sword.id, upgrade: step.upgrade, salvageSpent: step.spent, salvageLeft: step.left } });
      expect(await owner.stacks(), String(step.upgrade)).toEqual(step.stacks);
      // Only the upgrade key changes: the rolled stats stay.
      expect(await owner.item(sword.id)).toEqual({ ...sword, upgrade: step.upgrade });
      const after = await written(sql, owner);
      expect(after).toMatchObject({ receipts: before.receipts + 1, ledger: before.ledger, money: before.money, renown: before.renown });
      expect(await sql`select request, request_digest=sha256(convert_to(request::text,'UTF8')) as digest, result from public.operation_receipts
        where receipt_id=${result.receiptId!}`).toEqual([{ request: command, digest: true, result }]);
    }
    expect(FORGE.maxUpgrade).toBe(3);
    const full = await written(sql, owner);
    expect(await send(owner.token, forge(sword.id))).toHaveCode('invalid');
    expect(await written(sql, owner)).toEqual(full);
    expect((await owner.state()).inventory.find(row => row.id === sword.id)).toMatchObject({ upgrade: 3 });
  });

  it('upgrades a worn weapon and refuses a listed weapon and armor (forge)', { timeout: 60_000 }, async () => {
    const owner = await fighter();
    const state = await owner.state();
    const worn = state.currentBuild.equipment.weapon!, body = state.currentBuild.equipment.body!;
    await addSalvage(sql, owner.gid, 30);
    const wornBefore = (await owner.item(worn))!;
    expect(wornBefore.reservation).toMatchObject({ kind: 'equipment' });
    expect(await send(owner.token, forge(worn))).toMatchObject({ ok: true, value: { itemId: worn, upgrade: 1, salvageSpent: 2, salvageLeft: 28 } });
    expect(await owner.item(worn)).toEqual({ ...wornBefore, upgrade: 1 });
    expect((await owner.state()).currentBuild.equipment.weapon).toBe(worn);
    // A weapon in a pending build may be upgraded too (only a listing freezes an item).
    const axe = await addGear(sql, owner.gid, 'axe:1:common');
    expect(await send(owner.token, equip(await owner.state(), axe.id))).toMatchObject({ ok: true });
    expect(await send(owner.token, forge(axe.id))).toMatchObject({ ok: true, value: { itemId: axe.id, upgrade: 1, salvageLeft: 26 } });
    expect(await owner.item(axe.id)).toMatchObject({ upgrade: 1, reservation: { kind: 'pending-build' } });
    // A listed weapon: conflict. Armor, a shield, salvage and a potion: invalid. Another gladiator's weapon or an unknown id: not-found.
    const bow = await addGear(sql, owner.gid, 'bow:1:common');
    expect(await send(owner.token, list(bow.id))).toMatchObject({ ok: true });
    const shield = await addGear(sql, owner.gid, 'round-shield:5:rare');
    const stack = (await owner.items()).find(row => row.catalogId === 'salvage')!;
    const potion = await addPotion(sql, owner.gid, 'health-potion', 3);
    const other = await fighter();
    const theirs = await addGear(sql, other.gid, 'sword:1:common');
    await addSalvage(sql, other.gid, 10);
    const before = await written(sql, owner);
    const theirsBefore = await written(sql, other);
    expect(await send(owner.token, forge(bow.id))).toHaveCode('conflict');
    for (const id of [body, shield.id, stack.id, potion.id]) expect(await send(owner.token, forge(id)), id).toHaveCode('invalid');
    for (const id of [theirs.id, randomUUID()]) expect(await send(owner.token, forge(id)), id).toHaveCode('not-found');
    expect(await written(sql, owner)).toEqual(before);
    expect(await written(sql, other)).toEqual(theirsBefore);
  });

  it('answers insufficient-funds when spendable salvage is short, writing nothing (forge)', { timeout: 60_000 }, async () => {
    const owner = await fighter();
    const spear = await addGear(sql, owner.gid, 'spear:10:common');
    // No salvage at all.
    let before = await written(sql, owner);
    expect(await send(owner.token, forge(spear.id))).toHaveCode('insufficient-funds');
    expect(await written(sql, owner)).toEqual(before);
    // 1 spendable and a listed 10: still short of 2.
    await addSalvage(sql, owner.gid, 1);
    await addSalvage(sql, owner.gid, 10, randomUUID(), { kind: 'listing', referenceId: randomUUID() });
    before = await written(sql, owner);
    expect(await send(owner.token, forge(spear.id))).toHaveCode('insufficient-funds');
    expect(await written(sql, owner)).toEqual(before);
    // 3 spendable: +1 for 2, then 1 left is short of +2's 4.
    await addSalvage(sql, owner.gid, 2);
    expect(await send(owner.token, forge(spear.id))).toMatchObject({ ok: true, value: { upgrade: 1, salvageSpent: 2, salvageLeft: 1 } });
    before = await written(sql, owner);
    expect(await send(owner.token, forge(spear.id))).toHaveCode('insufficient-funds');
    expect(await written(sql, owner)).toEqual(before);
  });

  it('keeps the upgrade through a listing and a purchase, and through an NPC sale and buy back (forge)', { timeout: 90_000 }, async () => {
    const seller = await fighter();
    const sword = await addGear(sql, seller.gid, 'sword:1:common');
    const plain = await addGear(sql, seller.gid, 'axe:1:common');
    await addSalvage(sql, seller.gid, 6);
    expect(await send(seller.token, forge(sword.id))).toMatchObject({ ok: true, value: { upgrade: 1 } });
    expect(await send(seller.token, forge(sword.id))).toMatchObject({ ok: true, value: { upgrade: 2, salvageLeft: 0 } });
    // Listed: the public offer's item carries the upgrade; an unupgraded one carries no upgrade key.
    const listing = await send(seller.token, list(sword.id, 40));
    expect(listing.ok).toBe(true);
    const listingId = listing.value!.listingId as string;
    const plainListing = await send(seller.token, list(plain.id, 40));
    expect(plainListing.ok).toBe(true);
    const offerItem = (entry: ItemInstance) => ({ catalogId: entry.catalogId, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity,
      stats: entry.stats, quantity: 1 });
    expect(await sql`select item from public.market_offers where id=${listingId}`).toEqual([{ item: { ...offerItem(sword), upgrade: 2 } }]);
    expect(await sql`select item from public.market_offers where id=${plainListing.value!.listingId as string}`).toEqual([{ item: offerItem(plain) }]);
    expect((await anonymous.from('market_offer_reads').select('item').eq('id', listingId)).data).toEqual([{ item: { ...offerItem(sword), upgrade: 2 } }]);
    // A listed weapon cannot be upgraded, and its upgrade cannot change.
    await expect(sql`update public.item_instances set item=jsonb_set(item,'{upgrade}','3') where id=${sword.id}`).rejects.toMatchObject({ message: 'reserved item' });

    // A level-3 buyer's row has it.
    const buyer = await fighter({ level: 3 });
    expect(await send(buyer.token, { kind: 'buy-listing', operationId: randomUUID(), listingId })).toMatchObject({ ok: true });
    expect(await buyer.item(sword.id)).toEqual({ ...sword, ownerId: buyer.gid, upgrade: 2 });

    // Sold to the NPC for the plain sword's value, then bought back: still +2.
    const sold = await send(buyer.token, sell(sword.id));
    expect(sold).toMatchObject({ ok: true, value: { itemId: sword.id, moneyCredit: CATALOG_V1.items['sword:1:common'].npcSellValue } });
    expect(await buyer.item(sword.id)).toBeUndefined();
    const [entry] = (await buyer.state()).buyBack;
    expect(entry).toMatchObject({ item: { id: sword.id, upgrade: 2 }, price: CATALOG_V1.items['sword:1:common'].npcSellValue });
    expect(await send(buyer.token, { kind: 'buy-back', operationId: randomUUID(), saleId: entry.saleId })).toMatchObject({ ok: true, value: { itemId: sword.id } });
    expect(await buyer.item(sword.id)).toEqual({ ...sword, ownerId: buyer.gid, upgrade: 2 });
    // And it upgrades on from there.
    await addSalvage(sql, buyer.gid, 6);
    expect(await send(buyer.token, forge(sword.id))).toMatchObject({ ok: true, value: { upgrade: 3, salvageSpent: 6, salvageLeft: 0 } });
    // And it is worn as any weapon: the build queues it and keeps it +3.
    expect(await send(buyer.token, equip(await buyer.state(), sword.id))).toMatchObject({ ok: true });
    expect(await buyer.item(sword.id)).toMatchObject({ upgrade: 3, reservation: { kind: 'pending-build' } });
  });

  it('refuses any other change of upgrade: down, by two, on armor or on a listed item, even as the operator (forge)', async () => {
    const owner = await fighter();
    const state = await owner.state();
    const worn = state.currentBuild.equipment.weapon!;
    const sword = await addGear(sql, owner.gid, 'sword:1:common');
    const armor = await addGear(sql, owner.gid, 'heavy-armor:5:common');
    // The value goes as text and is cast in SQL (a parameter typed jsonb would be sent JSON-encoded, as a string).
    const set = (id: string, value: string) => sql`update public.item_instances set item=jsonb_set(item,'{upgrade}',${value}::text::jsonb) where id=${id}`;
    const immutable = { message: 'immutable item' };
    // No upgrade yet: only +1 may appear.
    for (const value of ['0', '2', '3', '-1', '1.5', '"1"', 'null', 'true']) await expect(set(sword.id, value), value).rejects.toMatchObject(immutable);
    await set(sword.id, '1');
    // At +1: never down, never gone, never by two; only +2.
    for (const value of ['0', '1.5', '3', '4']) await expect(set(sword.id, value), value).rejects.toMatchObject(immutable);
    await expect(sql`update public.item_instances set item=item-'upgrade' where id=${sword.id}`).rejects.toMatchObject(immutable);
    // Not with another change at the same time.
    await expect(sql`update public.item_instances set item=jsonb_set(jsonb_set(item,'{upgrade}','2'),'{stats,damage}','99') where id=${sword.id}`)
      .rejects.toMatchObject(immutable);
    await set(sword.id, '2');
    await set(sword.id, '3');
    // Never past +3.
    await expect(set(sword.id, '4')).rejects.toMatchObject(immutable);
    expect(await owner.item(sword.id)).toMatchObject({ upgrade: 3 });
    // Armor never carries one, by update or insert; a new row may carry a whole 1 to 3 on a weapon only (a buy back restores one).
    await expect(set(armor.id, '1')).rejects.toMatchObject(immutable);
    await expect(addGear(sql, owner.gid, 'light-boots:1:common', { upgrade: 1 })).rejects.toMatchObject(immutable);
    for (const upgrade of [0, 4, 2.5]) await expect(addGear(sql, owner.gid, 'bow:1:common', { upgrade }), String(upgrade)).rejects.toMatchObject(immutable);
    expect(await addGear(sql, owner.gid, 'bow:1:common', { upgrade: 2 })).toMatchObject({ upgrade: 2 });
    // A worn weapon may change its upgrade alone (by one), never with another key; a listed item changes nothing but its reservation.
    await set(worn, '1');
    await expect(sql`update public.item_instances set item=jsonb_set(jsonb_set(item,'{upgrade}','2'),'{origin}','"renown"') where id=${worn}`)
      .rejects.toMatchObject(immutable);
    await expect(sql`delete from public.item_instances where id=${worn}`).rejects.toMatchObject({ message: 'reserved item' });
    const listed = await addGear(sql, owner.gid, 'spear:1:common', { reservation: { kind: 'listing', referenceId: randomUUID() } });
    await expect(set(listed.id, '1')).rejects.toMatchObject({ message: 'reserved item' });
    expect(await owner.item(listed.id)).toEqual(listed);
    expect(await owner.item(worn)).toMatchObject({ upgrade: 1, reservation: { kind: 'equipment' } });
  });

  it('replays both commands and refuses another body under the same operation (salvage, forge)', async () => {
    const me = await fighter();
    const at = Date.UTC(2027, 0, 4, 10) + 1_000;
    for (const fn of ['salvage_item', 'forge_upgrade'] as const) {
      const make = fn === 'salvage_item' ? salvage : forge;
      const kind = fn === 'salvage_item' ? 'salvage-item' : 'forge-upgrade';
      await rolledBack(async tx => {
        const sword = await addGear(tx, me.gid, 'sword:5:rare');
        await addSalvage(tx, me.gid, 9);
        // The gladiator has not reached the current slot: processing (retry in a second), not recorded.
        await setClock(tx, at, me.gid, Math.floor(at / SLOT) - 1);
        const before = await written(tx, me);
        const id = randomUUID();
        expect(await call(tx, fn, me.id, id, make(sword.id, id)), fn).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
        expect(await written(tx, me)).toEqual(before);
        // Caught up, the same operation succeeds.
        await setClock(tx, at, me.gid);
        const first = await call(tx, fn, me.id, id, make(sword.id, id));
        expect(first, fn).toMatchObject({ ok: true, value: { itemId: sword.id } });
        const settled = await written(tx, me);
        // The same operation and body answers its stored result, later too, and writes nothing more.
        await setClock(tx, at + SLOT, me.gid);
        expect(await call(tx, fn, me.id, id, make(sword.id, id)), fn).toEqual(first);
        // Another body under the operation is a conflict: another item, an extra key.
        const spare = await addGear(tx, me.gid, 'axe:1:common');
        const withSpare = await written(tx, me);
        expect(await call(tx, fn, me.id, id, make(spare.id, id)), fn).toEqual({ ok: false, code: 'conflict' });
        expect(await call(tx, fn, me.id, id, { ...make(sword.id, id), extra: 1 }), fn).toEqual({ ok: false, code: 'conflict' });
        expect(await written(tx, me)).toEqual(withSpare);
        // A new operation of any other shape is invalid and writes nothing: an extra key, another kind, another operation id, no item,
        // the item id in capitals or not a uuid, the operation id in capitals, a command that is not an object.
        const fresh = randomUUID();
        for (const body of [{ ...make(spare.id, fresh), quantity: 1 }, { ...make(spare.id, fresh), kind: kind === 'salvage-item' ? 'forge-upgrade' : 'salvage-item' },
          make(spare.id, randomUUID()), { kind, operationId: fresh }, make(spare.id.toUpperCase(), fresh), make('not-a-uuid', fresh),
          { kind, operationId: fresh, itemId: 7 }, make(spare.id, fresh.toUpperCase()), kind, null]) {
          expect(await call(tx, fn, me.id, fresh, body), `${fn} ${JSON.stringify(body)}`).toEqual({ ok: false, code: 'invalid' });
        }
        expect(await call(tx, fn, me.id, null, make(spare.id))).toEqual({ ok: false, code: 'invalid' });
        expect(await call(tx, fn, null, fresh, make(spare.id, fresh))).toEqual({ ok: false, code: 'unauthenticated' });
        expect(await written(tx, me)).toEqual(withSpare);
      });
    }
    // An account without a gladiator: not-found, in SQL and through the handler, and no receipt.
    const stranger = await account();
    await rolledBack(async tx => {
      await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${at}::bigint'`);
      expect(await exec(tx, 'salvage_item', stranger.id, salvage(randomUUID()))).toEqual({ ok: false, code: 'not-found' });
      expect(await exec(tx, 'forge_upgrade', stranger.id, forge(randomUUID()))).toEqual({ ok: false, code: 'not-found' });
    });
    expect(await send(stranger.token, salvage(randomUUID()))).toEqual({ ok: false, code: 'not-found' });
    expect(await send(stranger.token, forge(randomUUID()))).toEqual({ ok: false, code: 'not-found' });
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${stranger.id}`).toEqual([{ n: 0 }]);
  });

  it("keeps SQL's salvage yields, weapons and forge costs equal to domain/forge.ts for every catalog item (salvage, forge)", { timeout: 60_000 }, async () => {
    const me = await fighter();
    const at = Date.UTC(2027, 0, 4, 10) + 1_000;
    const ids = Object.keys(CATALOG_V1.items).sort();
    expect(ids).toHaveLength(132);
    await rolledBack(async tx => {
      await setClock(tx, at, me.gid);
      await addSalvage(tx, me.gid, 900);
      const forgedIds: string[] = [];
      for (const catalogId of ids) {
        // Salvage: SQL's units are salvageYield's.
        const piece = await addGear(tx, me.gid, catalogId);
        const salvaged = await exec(tx, 'salvage_item', me.id, salvage(piece.id)) as Outcome & { value: SalvageValue };
        expect(salvaged.ok, catalogId).toBe(true);
        expect(salvaged.value.salvage, catalogId).toBe(salvageYield(piece));
        // The forge: weapons only (isWeapon), the first upgrade at upgradeCost(0).
        const weapon = await addGear(tx, me.gid, catalogId);
        const forged = await exec(tx, 'forge_upgrade', me.id, forge(weapon.id)) as Outcome & { value: ForgeValue };
        if (isWeapon(weapon)) expect(forged, catalogId).toMatchObject({ ok: true, value: { upgrade: 1, salvageSpent: upgradeCost(0) } });
        else expect(forged, catalogId).toEqual({ ok: false, code: 'invalid' });
        if (forged.ok) forgedIds.push(catalogId);
        await tx`delete from public.item_instances where id=${weapon.id}`;
      }
      // The four weapon templates at three levels and four variants: 48.
      expect(forgedIds).toHaveLength(48);
      expect(new Set(forgedIds.map(id => id.split(':')[0]))).toEqual(new Set(['axe', 'bow', 'spear', 'sword']));
      // Every step's cost to FORGE.maxUpgrade, then no more.
      const bow = await addGear(tx, me.gid, 'bow:10:rare');
      for (let upgrade = 0; upgrade < FORGE.maxUpgrade; upgrade++) {
        expect(await exec(tx, 'forge_upgrade', me.id, forge(bow.id)), String(upgrade))
          .toMatchObject({ ok: true, value: { upgrade: upgrade + 1, salvageSpent: FORGE.salvageCosts[upgrade] } });
      }
      expect(upgradeCost(FORGE.maxUpgrade)).toBeNull();
      expect(await exec(tx, 'forge_upgrade', me.id, forge(bow.id))).toEqual({ ok: false, code: 'invalid' });
    });
  });
});
