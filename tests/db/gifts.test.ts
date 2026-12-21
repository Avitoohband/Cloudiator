import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous, resetIdentity, creation, request } from '../fixtures/db.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { ItemInstance } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';

// Patch 2.0.5 gifts (supabase/sql/72-gifts.sql, M63; Avi, 2026-12-21: a compensation gift for the frozen day, as a reusable gift
// card). public.gifts holds one row per gift (what it gives, its window and who may claim); public.claim_gift is the command
// claim-gift, {kind, operationId, giftId}, built from public.claim_welcome_gift: once per gladiator and gift, inside the window
// (opens inclusive, closes exclusive, on the game clock), for a gladiator created before created_before_ms when it is set. Potions
// are placed as the welcome gift's (private.place_daily_units: open stacks by item id, then new rows), refused as inventory-full
// before anything is written when they would not all fit; a refusal writes nothing. public.open_gifts lists the caller's own
// gladiator's open, eligible, unclaimed gifts. The first gift, frozen-day-2026-12, is data in the same source.
type Outcome = { ok: boolean; code?: string; receiptId?: string; retryAfterMs?: number; value?: unknown };
type Potion = 'stamina-potion' | 'health-potion';
const SLOT = 4_800_000;
const HOUR_MS = 3_600_000;
const FROZEN = { id: 'frozen-day-2026-12', title: 'Sorry for the frozen day',
  message: 'On 20 December the world stood still for a day. It is moving again, and every missed hour was played. Thank you for your patience: here is a gift.',
  gold: 200, healthPotions: 3, staminaPotions: 3, refillStamina: true,
  opensAtMs: 1_797_811_200_000, closesAtMs: 1_799_107_200_000, createdBeforeMs: 1_797_840_600_000 };
/** A fixed planning time inside a slot and inside the frozen-day window: the claim's clock in the rolled-back cases. */
const AT = Date.UTC(2027, 0, 4) + 7_200_000;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const claim = (giftId: string, operationId: string = randomUUID()) => ({ kind: 'claim-gift' as const, operationId, giftId });

type Gift = { id: string; title: string; message: string; gold: number; healthPotions: number; staminaPotions: number; refillStamina: boolean;
  opensAtMs: number; closesAtMs: number; createdBeforeMs: number | null };
/** A test gift (ids start with `test-`, which every case removes): by default open around AT for every gladiator. */
const giftOf = (over: Partial<Gift> & Pick<Gift, 'id'>): Gift => ({ title: 'A test gift', message: 'Thank you for playing.', gold: 50,
  healthPotions: 2, staminaPotions: 1, refillStamina: true, opensAtMs: AT - HOUR_MS, closesAtMs: AT + HOUR_MS, createdBeforeMs: null, ...over });
/** What a claim of `g` answers. */
const valueOf = (g: Gift) => ({ giftId: g.id, gold: g.gold, healthPotions: g.healthPotions, staminaPotions: g.staminaPotions, staminaRefilled: g.refillStamina });
/** What public.open_gifts lists for `g`. */
const listed = (g: Gift) => ({ gift_id: g.id, title: g.title, message: g.message, gold: g.gold, health_potions: g.healthPotions,
  stamina_potions: g.staminaPotions, refill_stamina: g.refillStamina, closes_at_ms: g.closesAtMs });

/** Real creation through the handler (player paths go through the handler; the operator only sets up). */
async function fighter() {
  const owner = await account();
  const created = await send(owner.token, creation('Gift ' + randomUUID().slice(0, 8)));
  expect(created.ok).toBe(true);
  const gid = (created.value as unknown as { gladiatorId: string }).gladiatorId;
  return { ...owner, gid };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;
type Q = Sql | TransactionSql;

/** Operator setup: the gift row. */
async function addGift(q: Q, g: Gift) {
  await q`insert into public.gifts(id,title,message,gold,health_potions,stamina_potions,refill_stamina,opens_at_ms,closes_at_ms,created_before_ms)
    values(${g.id},${g.title},${g.message},${g.gold},${g.healthPotions},${g.staminaPotions},${g.refillStamina},${g.opensAtMs},${g.closesAtMs},${g.createdBeforeMs})`;
  return g;
}
/** In the rollback-only transaction: the planning clock at `ms` and the gladiator caught up to that slot (or `slot`). */
async function setClock(tx: TransactionSql, ms: number, gid: string, slot = Math.floor(ms / SLOT)) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  await tx`update public.gladiators set processed_slot_index=${slot} where id=${gid}`;
}
/** The backend's call (as the operator, in the same transaction or connection). */
async function call(q: Q, owner: string | null, operationId: string | null, command: unknown) {
  const [{ result }] = await q`select public.claim_gift(${owner},${operationId},${q.json({ command } as never)}) as result`;
  return result as Outcome;
}
/** Sets the clock at `ms` (AT by default) and claims `giftId` as `f`'s owner. */
async function claimAt(tx: TransactionSql, f: Fighter, giftId: string, ms = AT, operationId: string = randomUUID()) {
  await setClock(tx, ms, f.gid);
  return call(tx, f.id, operationId, claim(giftId, operationId));
}
/** What a claim may change: the gladiator's receipts, wallet, ledger, items, stamina and gift claims. */
async function written(q: Q, f: Fighter) {
  const [row] = await q`select (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select money::text from public.wallets where gladiator_id=${f.gid}) as money,
    (select count(*) from public.wallet_ledger where gladiator_id=${f.gid})::int as ledger,
    (select coalesce(jsonb_agg(item order by id),'[]'::jsonb) from public.item_instances where gladiator_id=${f.gid}) as items,
    (select stamina_current::text from public.gladiators where id=${f.gid}) as stamina,
    (select coalesce(jsonb_agg(to_jsonb(c) order by c.gift_id),'[]'::jsonb) from public.gift_claims c where c.gladiator_id=${f.gid}) as claims`;
  return { receipts: row.receipts as number, money: Number(row.money), ledger: row.ledger as number, items: row.items,
    stamina: Number(row.stamina), claims: row.claims as unknown[] };
}
const staminaMaximum = async (q: Q, gid: string) => Number((await q`select stamina_maximum::text as n from public.gladiators where id=${gid}`)[0].n);
const createdAt = async (q: Q, gid: string) => Number((await q`select created_at_ms::text as n from public.gladiators where id=${gid}`)[0].n);
const itemsOf = async (q: Q, gid: string, catalogId: Potion) => (await q`select item from public.item_instances where gladiator_id=${gid}
  and item->>'catalogId'=${catalogId} order by id`).map(r => r.item as ItemInstance);
const itemCount = async (q: Q, gid: string) => Number((await q`select count(*)::int as n from public.item_instances where gladiator_id=${gid}`)[0].n);
const capacity = async (q: Q, gid: string) => Number((await q`select private.bag_capacity(${gid}::uuid)::int as n`)[0].n);
const grantRow = (catalogId: Potion, quantity: number) => planInventoryGrant([], [{ catalogId, catalogVersion: 'v1', quantity, origin: 'shop' }],
  CATALOG_V1).retained[0];
/** Operator setup: a potion stack of `quantity` with `id`, as the shop leaves one. */
async function addStack(q: Q, gid: string, id: string, catalogId: Potion, quantity: number) {
  await q`insert into public.item_instances values(${id},${gid},${q.json({ ...grantRow(catalogId, quantity), id, ownerId: gid, reservation: null } as never)})`;
}
/** Operator setup: `count` plain swords. */
async function fill(q: Q, gid: string, count: number) {
  const entry = CATALOG_V1.items['sword:1:common'];
  const template = { catalogId: entry.id, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: entry.stats, quantity: 1, origin: 'shop', binding: 'tradable', reservation: null };
  await q`insert into public.item_instances(id,gladiator_id,item) select x.id,${gid},${q.json(template as never)}::jsonb||jsonb_build_object('id',x.id,'ownerId',${gid}::text)
    from (select gen_random_uuid() as id from generate_series(1,${count})) x`;
}
const withoutPotions = (q: Q, gid: string) => q`delete from public.item_instances where gladiator_id=${gid}
  and item->>'catalogId' in ('health-potion','stamina-potion')`;
const giftLedger = async (q: Q, gid: string) => (await q`select money_delta::int as money, renown_delta::int as renown, receipt_id::text as receipt
  from public.wallet_ledger where gladiator_id=${gid} and reason='gift' order by id`).map(r => ({ ...r }));

const ROLLBACK = new Error('rollback-only');
async function rolledBack<T>(run: (tx: TransactionSql) => Promise<T>): Promise<T> {
  let value: T | undefined;
  try {
    await sql.begin(async tx => { value = await run(tx); throw ROLLBACK; });
  } catch (error) {
    if (error !== ROLLBACK) throw error;
  }
  return value as T;
}
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::float8 as ms`)[0].ms);
/** The test gifts and their claims (the frozen-day gift is the source's and stays; resetIdentity empties every claim). */
const removeTestGifts = async () => {
  await sql`delete from public.gift_claims where gift_id like 'test-%'`;
  await sql`delete from public.gifts where id like 'test-%'`;
};

beforeEach(async () => { await resetIdentity(); await removeTestGifts(); });
afterEach(removeTestGifts);
afterAll(() => sql.end());
beforeAll(async () => {
  // The real-time cases (concurrency, the handler, the view) answer processing across a slot boundary; do not start in a slot's
  // last two minutes.
  const remaining = SLOT - ((await dbNow()) % SLOT);
  if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
}, 121_000 + 30_000);

describe('gifts (SQL72)', () => {
  it('stores the frozen-day gift with its exact values: 200 gold, 3+3 potions and full stamina, 21 Dec-4 Jan, before 21 Dec 08:10 UTC', async () => {
    const rows = await sql`select id, title, message, gold::float8 as gold, health_potions, stamina_potions, refill_stamina,
      opens_at_ms::float8 as opens, closes_at_ms::float8 as closes, created_before_ms::float8 as before from public.gifts where id=${FROZEN.id}`;
    expect(rows.map(r => ({ ...r }))).toEqual([{ id: FROZEN.id, title: FROZEN.title, message: FROZEN.message, gold: 200, health_potions: 3,
      stamina_potions: 3, refill_stamina: true, opens: FROZEN.opensAtMs, closes: FROZEN.closesAtMs, before: FROZEN.createdBeforeMs }]);
    expect(new Date(FROZEN.opensAtMs).toISOString()).toBe('2026-12-21T00:00:00.000Z');
    expect(new Date(FROZEN.closesAtMs).toISOString()).toBe('2027-01-05T00:00:00.000Z');
    expect(new Date(FROZEN.createdBeforeMs).toISOString()).toBe('2026-12-21T08:10:00.000Z');
    // The daily action cap counts the command (tests/db/action-cap.test.ts keeps the whole list equal to the Edge function's).
    expect((await sql`select 'claim-gift' = any(private.receipted_command_kinds()) as counted`)[0].counted).toBe(true);
  });

  it('claims the frozen-day gift once: +200 gold and one gift ledger row, 3+3 potions into open stacks first, full stamina, the claim and its receipt', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      // Made before the cut, so the frozen-day gift is its to claim; tired, so the refill shows.
      await tx`update public.gladiators set created_at_ms=${FROZEN.createdBeforeMs - 1}, stamina_current=0 where id=${me.gid}`;
      await withoutPotions(tx, me.gid);
      const open = randomUUID();
      await addStack(tx, me.gid, open, 'health-potion', 10);
      const before = await written(tx, me);
      const operationId = randomUUID();
      const result = await claimAt(tx, me, FROZEN.id, AT, operationId);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: { giftId: FROZEN.id, gold: 200, healthPotions: 3, staminaPotions: 3,
        staminaRefilled: true } });
      const after = await written(tx, me);
      expect(after.receipts).toBe(before.receipts + 1);
      expect(after.money).toBe(before.money + 200);
      expect(after.ledger).toBe(before.ledger + 1);
      expect(await giftLedger(tx, me.gid)).toEqual([{ money: 200, renown: 0, receipt: result.receiptId }]);
      // The open health stack is topped up; no stamina stack, so one new row of 3 with the shape a shop purchase leaves.
      expect((await itemsOf(tx, me.gid, 'health-potion')).map(i => [i.id, i.quantity])).toEqual([[open, 13]]);
      const stamina = await itemsOf(tx, me.gid, 'stamina-potion');
      expect(stamina.map(i => i.quantity)).toEqual([3]);
      expect(stamina[0]).toEqual({ ...grantRow('stamina-potion', 3), id: stamina[0].id, ownerId: me.gid, reservation: null });
      expect(after.stamina).toBe(await staminaMaximum(tx, me.gid));
      expect(after.claims).toEqual([{ gift_id: FROZEN.id, gladiator_id: me.gid, claimed_at_ms: AT, receipt_id: result.receiptId }]);
      // The receipt keeps the command as sent and the answer.
      expect((await tx`select request, result from public.operation_receipts where receipt_id=${result.receiptId!}`).map(r => ({ ...r })))
        .toEqual([{ request: claim(FROZEN.id, operationId), result }]);
    });
  });

  it('refuses a second claim of the same gift as redeemed and writes nothing; another gift is still claimable', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const first = await addGift(tx, giftOf({ id: 'test-first' }));
      const second = await addGift(tx, giftOf({ id: 'test-second', gold: 7 }));
      expect((await claimAt(tx, me, first.id)).ok).toBe(true);
      const before = await written(tx, me);
      expect(await claimAt(tx, me, first.id)).toEqual({ ok: false, code: 'redeemed' });
      expect(await written(tx, me)).toEqual(before);
      expect(await claimAt(tx, me, second.id)).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(second) });
    });
  });

  it('replays the same operation and refuses another body under it as conflict, writing nothing', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const g = await addGift(tx, giftOf({ id: 'test-replay' }));
      await addGift(tx, giftOf({ id: 'test-other' }));
      const operationId = randomUUID();
      const first = await claimAt(tx, me, g.id, AT, operationId);
      expect(first.ok).toBe(true);
      const before = await written(tx, me);
      expect(await call(tx, me.id, operationId, claim(g.id, operationId))).toEqual(first);
      for (const command of [claim('test-other', operationId), { ...claim(g.id, operationId), extra: 1 }]) {
        expect(await call(tx, me.id, operationId, command), JSON.stringify(command)).toEqual({ ok: false, code: 'conflict' });
      }
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('answers expired one ms before the gift opens and from its close on, and claims at its open and its last ms (game clock)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const window = await addGift(tx, giftOf({ id: 'test-window', opensAtMs: AT, closesAtMs: AT + 1_000 }));
      const last = await addGift(tx, giftOf({ id: 'test-last', opensAtMs: AT - 1_000, closesAtMs: AT + 1_001 }));
      const before = await written(tx, me);
      expect(await claimAt(tx, me, window.id, AT - 1)).toEqual({ ok: false, code: 'expired' });
      expect(await claimAt(tx, me, window.id, AT + 1_000)).toEqual({ ok: false, code: 'expired' });
      expect(await written(tx, me)).toEqual(before);
      expect((await claimAt(tx, me, window.id, AT)).ok).toBe(true);
      expect((await claimAt(tx, me, last.id, AT + 1_000)).ok).toBe(true);
      expect((await written(tx, me)).claims.map(c => (c as { claimed_at_ms: number }).claimed_at_ms)).toEqual([AT + 1_000, AT]);
    });
    // The frozen-day gift's own window, for a gladiator made before its cut.
    await rolledBack(async tx => {
      await tx`update public.gladiators set created_at_ms=${FROZEN.createdBeforeMs - 1} where id=${me.gid}`;
      const before = await written(tx, me);
      expect(await claimAt(tx, me, FROZEN.id, FROZEN.opensAtMs - 1)).toEqual({ ok: false, code: 'expired' });
      expect(await claimAt(tx, me, FROZEN.id, FROZEN.closesAtMs)).toEqual({ ok: false, code: 'expired' });
      expect(await written(tx, me)).toEqual(before);
      expect((await claimAt(tx, me, FROZEN.id, FROZEN.closesAtMs - 1)).ok).toBe(true);
    });
  });

  it('answers disabled for a gladiator created at created_before_ms or after it, and claims for one created 1 ms before', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const created = await createdAt(tx, me.gid);
      const at = await addGift(tx, giftOf({ id: 'test-at-cut', createdBeforeMs: created }));
      const after = await addGift(tx, giftOf({ id: 'test-after-cut', createdBeforeMs: created - 1 }));
      const before = await addGift(tx, giftOf({ id: 'test-before-cut', createdBeforeMs: created + 1 }));
      const unchanged = await written(tx, me);
      for (const g of [at, after]) expect(await claimAt(tx, me, g.id), g.id).toEqual({ ok: false, code: 'disabled' });
      expect(await written(tx, me)).toEqual(unchanged);
      expect(await claimAt(tx, me, before.id)).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(before) });
      // The frozen-day gift: a gladiator made at its cut (21 Dec 08:10 UTC) may not claim it, one made 1 ms before may.
      await tx`update public.gladiators set created_at_ms=${FROZEN.createdBeforeMs} where id=${me.gid}`;
      expect(await claimAt(tx, me, FROZEN.id)).toEqual({ ok: false, code: 'disabled' });
      await tx`update public.gladiators set created_at_ms=${FROZEN.createdBeforeMs - 1} where id=${me.gid}`;
      expect((await claimAt(tx, me, FROZEN.id)).ok).toBe(true);
    });
  });

  it('answers not-found for an unknown gift and without a gladiator, processing while the world is behind, invalid for another shape and unauthenticated without an actor', async () => {
    const me = await fighter();
    const stranger = await account();
    await rolledBack(async tx => {
      const g = await addGift(tx, giftOf({ id: 'test-shapes' }));
      await setClock(tx, AT, me.gid, Math.floor(AT / SLOT) - 1);
      const before = await written(tx, me);
      const op = randomUUID();
      expect(await call(tx, me.id, op, claim(g.id, op))).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
      expect(await written(tx, me)).toEqual(before);
      await setClock(tx, AT, me.gid);
      const op2 = randomUUID();
      expect(await call(tx, me.id, op2, claim('test-missing', op2))).toEqual({ ok: false, code: 'not-found' });
      const op3 = randomUUID();
      expect(await call(tx, stranger.id, op3, claim(g.id, op3))).toEqual({ ok: false, code: 'not-found' });
      const op4 = randomUUID();
      expect(await call(tx, null, op4, claim(g.id, op4))).toEqual({ ok: false, code: 'unauthenticated' });
      expect(await call(tx, me.id, null, claim(g.id))).toEqual({ ok: false, code: 'invalid' });
      const op5 = randomUUID();
      for (const command of [{ ...claim(g.id, op5), extra: true }, { kind: 'claim-welcome-gift', operationId: op5, giftId: g.id },
        claim(g.id, randomUUID()), { kind: 'claim-gift', operationId: op5 }, { ...claim(g.id, op5), giftId: 7 }, { ...claim(g.id, op5), giftId: null },
        claim('Test-Shapes', op5), claim('ab', op5), claim('x'.repeat(49), op5), claim('test shapes', op5), claim('test_shapes', op5), 'gift', [claim(g.id, op5)]]) {
        expect(await call(tx, me.id, op5, command), JSON.stringify(command)).toEqual({ ok: false, code: 'invalid' });
      }
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('refuses inventory-full with a full bag and no stack room, writing nothing; a full bag still takes gold and potions with stack room', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await withoutPotions(tx, me.gid);
      await fill(tx, me.gid, (await capacity(tx, me.gid)) - await itemCount(tx, me.gid));
      const potions = await addGift(tx, giftOf({ id: 'test-potions', healthPotions: 3, staminaPotions: 3 }));
      const before = await written(tx, me);
      expect(await claimAt(tx, me, potions.id)).toEqual({ ok: false, code: 'inventory-full' });
      expect(await written(tx, me)).toEqual(before);
      // Gold and a refill need no bag room.
      const gold = await addGift(tx, giftOf({ id: 'test-gold-only', gold: 40, healthPotions: 0, staminaPotions: 0, refillStamina: true }));
      expect(await claimAt(tx, me, gold.id)).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(gold) });
    });
    await rolledBack(async tx => {
      // One kind with room in an open stack, the other given none: no new row, so a full bag takes it.
      await withoutPotions(tx, me.gid);
      const stack = randomUUID();
      await addStack(tx, me.gid, stack, 'health-potion', 990);
      await fill(tx, me.gid, (await capacity(tx, me.gid)) - await itemCount(tx, me.gid));
      // One more unit than the stack holds needs a new row: refused, with nothing written.
      const ten = await addGift(tx, giftOf({ id: 'test-health-ten', healthPotions: 10, staminaPotions: 0 }));
      const before = await written(tx, me);
      expect(await claimAt(tx, me, ten.id)).toEqual({ ok: false, code: 'inventory-full' });
      expect(await written(tx, me)).toEqual(before);
      const nine = await addGift(tx, giftOf({ id: 'test-health-nine', healthPotions: 9, staminaPotions: 0 }));
      expect((await claimAt(tx, me, nine.id)).ok).toBe(true);
      expect((await itemsOf(tx, me.gid, 'health-potion')).map(i => [i.id, i.quantity])).toEqual([[stack, 999]]);
    });
    await rolledBack(async tx => {
      // One free slot and two kinds that each need a new row: refused; one kind alone fits.
      await withoutPotions(tx, me.gid);
      await fill(tx, me.gid, (await capacity(tx, me.gid)) - 1 - await itemCount(tx, me.gid));
      const both = await addGift(tx, giftOf({ id: 'test-both', healthPotions: 1, staminaPotions: 1 }));
      const before = await written(tx, me);
      expect(await claimAt(tx, me, both.id)).toEqual({ ok: false, code: 'inventory-full' });
      expect(await written(tx, me)).toEqual(before);
      const one = await addGift(tx, giftOf({ id: 'test-one-kind', healthPotions: 0, staminaPotions: 20 }));
      expect((await claimAt(tx, me, one.id)).ok).toBe(true);
      expect((await itemsOf(tx, me.gid, 'stamina-potion')).map(i => i.quantity)).toEqual([20]);
    });
  });

  it('writes only what a gift gives: gold alone changes only the wallet and ledger; no gold writes no ledger row; no refill leaves stamina', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`update public.gladiators set stamina_current=1 where id=${me.gid}`;
      const gold = await addGift(tx, giftOf({ id: 'test-gold', gold: 75, healthPotions: 0, staminaPotions: 0, refillStamina: false }));
      const before = await written(tx, me);
      const result = await claimAt(tx, me, gold.id);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: { giftId: gold.id, gold: 75, healthPotions: 0, staminaPotions: 0,
        staminaRefilled: false } });
      const after = await written(tx, me);
      expect({ ...after, claims: after.claims.length }).toEqual({ ...before, receipts: before.receipts + 1, money: before.money + 75,
        ledger: before.ledger + 1, claims: before.claims.length + 1 });
      expect(await giftLedger(tx, me.gid)).toEqual([{ money: 75, renown: 0, receipt: result.receiptId }]);
    });
    await rolledBack(async tx => {
      await tx`update public.gladiators set stamina_current=1 where id=${me.gid}`;
      const refill = await addGift(tx, giftOf({ id: 'test-refill', gold: 0, healthPotions: 0, staminaPotions: 0, refillStamina: true }));
      const before = await written(tx, me);
      expect((await claimAt(tx, me, refill.id)).ok).toBe(true);
      const after = await written(tx, me);
      expect({ ...after, claims: after.claims.length }).toEqual({ ...before, receipts: before.receipts + 1,
        stamina: await staminaMaximum(tx, me.gid), claims: before.claims.length + 1 });
      expect(await giftLedger(tx, me.gid)).toEqual([]);
    });
    await rolledBack(async tx => {
      await tx`update public.gladiators set stamina_current=1 where id=${me.gid}`;
      await withoutPotions(tx, me.gid);
      const potions = await addGift(tx, giftOf({ id: 'test-potions-only', gold: 0, healthPotions: 2, staminaPotions: 0, refillStamina: false }));
      const before = await written(tx, me);
      expect((await claimAt(tx, me, potions.id)).ok).toBe(true);
      const after = await written(tx, me);
      expect({ money: after.money, ledger: after.ledger, stamina: after.stamina }).toEqual({ money: before.money, ledger: before.ledger, stamina: 1 });
      expect((await itemsOf(tx, me.gid, 'health-potion')).map(i => i.quantity)).toEqual([2]);
      expect(await itemsOf(tx, me.gid, 'stamina-potion')).toEqual([]);
    });
  });

  it('refuses a bad gift row: id, title, message, gold, potions, window and a gift that gives nothing', async () => {
    await rolledBack(async tx => {
      const base = giftOf({ id: 'test-valid' });
      const refusal = async (over: Partial<Gift>) => {
        try {
          await tx.savepoint(sp => addGift(sp, { ...base, ...over }));
          return 'inserted';
        } catch (error) { return (error as { code?: string }).code; }
      };
      const bad: Partial<Gift>[] = [{ id: 'ab' }, { id: 'x'.repeat(49) }, { id: 'Test-caps' }, { id: 'test gift' }, { id: 'test_gift' },
        { id: 'test.gift' }, { title: '' }, { title: '   ' }, { title: 'x'.repeat(61) }, { message: '' }, { message: ' ' },
        { message: 'x'.repeat(401) }, { gold: -1 }, { gold: 100_001 }, { healthPotions: -1 }, { healthPotions: 21 }, { staminaPotions: -1 },
        { staminaPotions: 21 }, { opensAtMs: -1, closesAtMs: 10 }, { createdBeforeMs: -1 }, { closesAtMs: AT - HOUR_MS },
        { closesAtMs: AT - HOUR_MS - 1 }, { gold: 0, healthPotions: 0, staminaPotions: 0, refillStamina: false }];
      for (const over of bad) expect(await refusal(over), JSON.stringify(over).slice(0, 60)).toBe('23514');
      // The edges are kept: a 3- and a 48-character id, 60- and 400-character text, 100,000 gold, 20 of each potion, a 1 ms window,
      // and a gift that only refills stamina or gives only one potion.
      const good: Partial<Gift>[] = [{ id: 'abc' }, { id: 'x'.repeat(48), title: 'x'.repeat(60), message: 'x'.repeat(400) },
        { id: 'test-most', gold: 100_000, healthPotions: 20, staminaPotions: 20 }, { id: 'test-ms', closesAtMs: AT - HOUR_MS + 1 },
        { id: 'test-refill-only', gold: 0, healthPotions: 0, staminaPotions: 0, refillStamina: true },
        { id: 'test-one-potion', gold: 0, healthPotions: 0, staminaPotions: 1, refillStamina: false }];
      for (const over of good) expect(await refusal(over), JSON.stringify(over).slice(0, 60)).toBe('inserted');
      // One row per id.
      expect(await refusal({ id: 'test-most' })).toBe('23505');
    });
  });

  it('two concurrent claims for one account: one succeeds, the other answers redeemed', async () => {
    const me = await fighter();
    const now = await dbNow();
    const g = await addGift(sql, giftOf({ id: 'test-race', opensAtMs: now - HOUR_MS, closesAtMs: now + HOUR_MS }));
    const claimOnce = () => sql.begin(async tx => { const op = randomUUID(); return call(tx, me.id, op, claim(g.id, op)); });
    const results = await Promise.all([claimOnce(), claimOnce()]);
    expect(results.map(r => r.ok ? 'ok' : r.code).sort()).toEqual(['ok', 'redeemed']);
    expect(Number((await sql`select count(*)::int as n from public.gift_claims where gladiator_id=${me.gid}`)[0].n)).toBe(1);
    expect((await giftLedger(sql, me.gid)).length).toBe(1);
  });

  it('claims through the game-command handler and answers redeemed the second time and not-found for an unknown gift', async () => {
    const me = await fighter();
    const now = await dbNow();
    const g = await addGift(sql, giftOf({ id: 'test-handler', opensAtMs: now - HOUR_MS, closesAtMs: now + HOUR_MS }));
    expect(await send(me.token, claim(g.id))).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(g) });
    expect(await send(me.token, claim(g.id))).toEqual({ ok: false, code: 'redeemed' });
    expect(await send(me.token, claim('test-nowhere'))).toEqual({ ok: false, code: 'not-found' });
  });

  it('open_gifts lists only the open, eligible, unclaimed gifts of the caller\'s own gladiator; the table and claims read alike; visitors read none', async () => {
    const me = await fighter();
    const other = await fighter();
    // `me` strictly before `other`, whatever the two creations' milliseconds.
    const cut = await createdAt(sql, other.gid);
    await sql`update public.gladiators set created_at_ms=least(created_at_ms,${cut - 1}) where id=${me.gid}`;
    const now = await dbNow();
    const early = await addGift(sql, giftOf({ id: 'test-early', opensAtMs: now - 3 * 60_000, closesAtMs: now + 2 * HOUR_MS, createdBeforeMs: cut,
      gold: 10, healthPotions: 0, staminaPotions: 4, refillStamina: false }));
    const open = await addGift(sql, giftOf({ id: 'test-open', opensAtMs: now - 2 * 60_000, closesAtMs: now + HOUR_MS }));
    const claimed = await addGift(sql, giftOf({ id: 'test-claimed', opensAtMs: now - 60_000, closesAtMs: now + HOUR_MS, title: 'Claimed by me' }));
    await addGift(sql, giftOf({ id: 'test-future', opensAtMs: now + HOUR_MS, closesAtMs: now + 2 * HOUR_MS }));
    await addGift(sql, giftOf({ id: 'test-closed', opensAtMs: now - 2 * HOUR_MS, closesAtMs: now - 1_000 }));
    const view = async (client: typeof me.client) => {
      const { data, error } = await client.from('open_gifts').select('*').order('gift_id');
      expect(error).toBeNull();
      return data;
    };
    expect(await view(me.client)).toEqual([claimed, early, open].map(listed));
    expect(await view(other.client)).toEqual([claimed, open].map(listed));
    const op = randomUUID();
    expect(await call(sql, me.id, op, claim(claimed.id, op))).toMatchObject({ ok: true });
    expect(await view(me.client)).toEqual([early, open].map(listed));
    expect(await view(other.client)).toEqual([claimed, open].map(listed));
    // The table shows a player exactly the rows its view lists (its player_read policy), and the claims are their owner's.
    const ids = async (client: typeof me.client, relation: string, column: string) => {
      const { data, error } = await client.from(relation).select(column).order(column);
      expect(error).toBeNull();
      return (data as unknown as Record<string, string>[]).map(row => row[column]);
    };
    expect(await ids(me.client, 'gifts', 'id')).toEqual([early.id, open.id]);
    expect(await ids(other.client, 'gifts', 'id')).toEqual([claimed.id, open.id]);
    expect(await ids(me.client, 'gift_claims', 'gift_id')).toEqual([claimed.id]);
    expect(await ids(other.client, 'gift_claims', 'gift_id')).toEqual([]);
    // No gladiator, no gift; a visitor reads none of the three.
    expect(await view((await account()).client)).toEqual([]);
    for (const relation of ['open_gifts', 'gifts', 'gift_claims']) {
      const { data } = await anonymous.from(relation).select('*');
      expect(data ?? [], relation).toEqual([]);
    }
    // The view's own order: opens_at_ms, then the id.
    expect((await sql`select pg_get_viewdef('public.open_gifts'::regclass) as def`)[0].def).toMatch(/ORDER BY x\.opens_at_ms, x\.id/);
  });

  it('keeps the gifts away from visitors, lets a signed-in player only read, and the claim backend-only', async () => {
    const relations = await sql`select c.relname as name, c.relrowsecurity as rls,
      has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as anon,
      has_table_privilege('authenticated', c.oid, 'SELECT') as player_read,
      has_table_privilege('authenticated', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') as player_write,
      has_table_privilege('service_role', c.oid, 'SELECT') as backend_read, has_table_privilege('service_role', c.oid, 'INSERT') as backend_insert,
      has_table_privilege('service_role', c.oid, 'UPDATE,DELETE,TRUNCATE') as backend_change
      from pg_class c where c.oid in ('public.gifts'::regclass,'public.gift_claims'::regclass,'public.open_gifts'::regclass) order by 1`;
    expect(relations.map(r => ({ ...r }))).toEqual([
      { name: 'gift_claims', rls: true, anon: false, player_read: true, player_write: false, backend_read: true, backend_insert: true, backend_change: false },
      { name: 'gifts', rls: true, anon: false, player_read: true, player_write: false, backend_read: true, backend_insert: false, backend_change: false },
      { name: 'open_gifts', rls: false, anon: false, player_read: true, player_write: false, backend_read: false, backend_insert: false, backend_change: false }]);
    expect((await sql`select has_function_privilege('anon','public.claim_gift(uuid,uuid,jsonb)','EXECUTE') as anon,
      has_function_privilege('authenticated','public.claim_gift(uuid,uuid,jsonb)','EXECUTE') as player,
      has_function_privilege('service_role','public.claim_gift(uuid,uuid,jsonb)','EXECUTE') as backend`).map(r => ({ ...r })))
      .toEqual([{ anon: false, player: false, backend: true }]);
    // Through the Data API: a player cannot add a gift or a claim, nor call the claim.
    const me = await fighter();
    expect((await me.client.from('gifts').insert({ id: 'test-forged', title: 'Forged', message: 'Forged', gold: 100000, health_potions: 0,
      stamina_potions: 0, refill_stamina: false, opens_at_ms: 0, closes_at_ms: 1 })).error?.code).toBe('42501');
    expect((await me.client.rpc('claim_gift', { actor_id: me.id, operation_id: randomUUID(), input: { command: claim(FROZEN.id) } })).error?.code).toBe('42501');
  });
});

describe('the game clock the gifts copy, and M63', () => {
  it('keeps open_gifts, the player_read policy and claim_gift on the clock they copy from private.planning_now_ms', async () => {
    // Would catch: private.planning_now_ms changing (a different clock source or rounding) while the view and the policy, which a
    // signed-in player can run only with the body inline, keep the old one, so what the player sees open differs from what the claim
    // accepts. The inlined text is the body SQL02 gave the function.
    const clock = 'floor(extract(epoch from clock_timestamp())*1000)::bigint';
    const fn = (await sql`select pg_get_functiondef('private.planning_now_ms()'::regprocedure) as def, p.prosrc as src, p.provolatile as volatility
      from pg_proc p where p.oid='private.planning_now_ms()'::regprocedure`)[0];
    const message = 'private.planning_now_ms changed: update public.open_gifts, the player_read policy on public.gifts and public.claim_gift (supabase/sql/72-gifts.sql sections 3-4) to the same clock in a new migration';
    expect(fn.src.trim(), message).toBe('select ' + clock);
    expect(fn.volatility, message).toBe('v');
    expect(fn.def, message).toContain('RETURNS bigint');
    expect(fn.def, message).toContain(clock);
    const sql72 = readFileSync(new URL('../../supabase/sql/72-gifts.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const sql02 = readFileSync(new URL('../../supabase/sql/02-build-schedule.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(sql02, message).toContain('select ' + clock);
    // The view and the policy carry the clock inline (twice and once, as written); the claim calls the function itself.
    expect(sql72.split('floor(extract(epoch from clock_timestamp())*1000)').length - 1, message).toBeGreaterThanOrEqual(3);
    expect(sql72, message).toContain('now_ms:=private.planning_now_ms();');
    const view = (await sql`select pg_get_viewdef('public.open_gifts'::regclass) as def`)[0].def as string;
    const policy = (await sql`select qual from pg_policies where schemaname='public' and tablename='gifts' and policyname='player_read'`)[0].qual as string;
    for (const text of [view, policy]) {
      expect(text.toLowerCase(), message).toContain('clock_timestamp()');
      expect(text.toLowerCase(), message).toContain('epoch');
      expect(text, message).toContain('1000');
    }
  });

  it('ships M63 generated by db pull and completed verbatim from 72-gifts.sql and 73-notice-messages.sql, then the reload', () => {
    // Would catch: a migration that drifts from the tested sources, loses an ACL or the first gift row (data the diff cannot see),
    // adds any other statement, or loses its place after M62.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    expect(all[61]).toBe('20261221075035_season_close.sql');
    expect(all[62]).toBe('20261221132241_gifts.sql');
    const m63 = readFileSync(new URL(all[62], dir), 'utf8');
    expect(m63).not.toContain('\r');
    const header = m63.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull gifts --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/72-gifts.sql', 'supabase/sql/73-notice-messages.sql', 'M01-M62', 'frozen-day-2026-12']) expect(header, token).toContain(token);
    const gifts = readFileSync(new URL('../../supabase/sql/72-gifts.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const notices = readFileSync(new URL('../../supabase/sql/73-notice-messages.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const giftSections = gifts.match(/\nbegin;\n\n(-- 1\. The gifts\.\n[^]*?\n)\n-- The Data API learns the new tables, view and function \(SQL62's practice\)\.\nnotify pgrst, 'reload schema';\n\ncommit;\n$/)![1];
    const noticeSections = notices.match(/\nbegin;\n\n(-- 1\. The owner Notices tab: [^]*?\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    expect(giftSections).toContain("values('frozen-day-2026-12',");
    expect(m63.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n-- Completion 2: 72-gifts.sql's sections 1-6, verbatim, its gift row included.\n"
      + giftSections + "\n-- Completion 3: 73-notice-messages.sql's sections 1-2, verbatim.\n" + noticeSections
      + "\n-- Completion 4.\nnotify pgrst, 'reload schema';\n");
  });
});
