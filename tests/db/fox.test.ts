import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous } from '../fixtures/db.ts';
import { resetWorld, fighter, SLOT } from '../fixtures/boundary.ts';
import type { FindFoxValue } from '../../supabase/functions/_shared/contracts/commands.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { DAY_MS } from '../../supabase/functions/_shared/domain/daily-reward.ts';
import { planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';
import { foxGold } from '../../supabase/functions/_shared/domain/pets.ts';

// Patch 2.0.7, SQL74 section C (supabase/sql/74-pets-fox.sql; plan docs/superpowers/plans/2026-12-22-2-0-7-pets.md, Task 5): the
// secret fox. public.find_fox(actor_id, operation_id, input), the command find-fox ({kind, operationId}, nothing else), gives each
// gladiator one prize a UTC day (the day is floor(private.planning_now_ms() / 86,400,000), read after the command's locks, so it turns
// at 00:00 UTC): gold, a stamina potion or a health potion, picked evenly among the kinds the gladiator's last find was not (the first
// find ever among all three), so never the same kind twice in a row. Gold is the daily reward's fifth day, 20 x (1 + level / 10)
// rounded half up (22 at level 1, 80 at level 30), wallets.money that counts toward no title. A potion joins an open stack or takes a
// free slot (private.place_daily_units), else is sold at its sale price (stamina 8, health 6), as the daily reward's supplies. One
// receipt and one private.fox_finds row per find, and one wallet_ledger row (reason fox) when gold comes in; a refusal writes nothing.
// The finds and the command are the backend's alone: no client reads a find or calls the command. Every call here runs as the backend
// (service_role), as the game-command Edge function makes it.
beforeEach(async () => { await resetWorld(299); });
afterAll(() => sql.end());

type Outcome = { ok: boolean; code?: string; receiptId?: string; retryAfterMs?: number; value?: FindFoxValue };
type Fighter = Awaited<ReturnType<typeof fighter>>;
type Q = Sql | TransactionSql;
type Prize = FindFoxValue['prize'];
type Supply = 'stamina-potion' | 'health-potion';
const PRIZES: Prize[] = ['gold', 'stamina-potion', 'health-potion'];
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
/** A UTC day number (a Monday), far from the real clock. */
const D0 = Date.UTC(2027, 0, 4) / DAY_MS;
const invalid = { ok: false, code: 'invalid' }, alreadyFound = { ok: false, code: 'already-found' }, conflict = { ok: false, code: 'conflict' };
const find = (operationId: string = randomUUID()) => ({ kind: 'find-fox', operationId });

const ROLLBACK = new Error('rollback-only');
/** The database's own clock (the container's may differ from this host's). */
const dbNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::float8 as ms`)[0].ms);
/** Runs `run` in a transaction that is always rolled back, then checks the planning clock is the real one again. */
async function rolledBack(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
  const [{ now }] = await sql`select private.planning_now_ms()::float8 as now`;
  expect(Math.abs(now - await dbNow())).toBeLessThan(5000);
}
const UNDO = new Error('undo-savepoint');
/** Runs `run` in a savepoint of `tx` that is always rolled back, and answers its value. */
async function trial<T>(tx: TransactionSql, run: (sp: TransactionSql) => Promise<T>): Promise<T> {
  let value!: T;
  await tx.savepoint(async sp => { value = await run(sp); throw UNDO; }).catch(error => { if (error !== UNDO) throw error; });
  return value;
}
/** In the rollback-only transaction: the planning clock at `ms`, and the gladiator caught up to that slot. */
async function setClock(tx: TransactionSql, ms: number, gid: string) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  await tx`update public.gladiators set processed_slot_index=${Math.floor(ms / SLOT)} where id=${gid}`;
}
/** The backend's call (as service_role, in the same transaction), with the command the Edge would send unless another is given. */
async function call(tx: TransactionSql, owner: string | null, operationId: string | null, command: unknown = find(operationId ?? undefined)) {
  await tx.unsafe('set local role service_role');
  const [{ result }] = await tx`select public.find_fox(${owner},${operationId},${tx.json({ command } as never)}) as result`;
  await tx.unsafe('reset role');
  return result as Outcome;
}
async function findAt(tx: TransactionSql, ms: number, f: Fighter, operationId: string = randomUUID()) {
  await setClock(tx, ms, f.gid);
  return call(tx, f.id, operationId);
}
/**
 * What a find may change: the receipts, the wallet (read as text: float8 prints 15 digits), the ledger, the potions (units and rows)
 * and the gold counted toward titles.
 */
async function written(q: Q, f: Fighter) {
  const [row] = await q`select (select money::text from public.wallets where gladiator_id=${f.gid}) as money,
    (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select coalesce(jsonb_agg(jsonb_build_object('money',l.money_delta::text,'renown',l.renown_delta::text,'reason',l.reason,
      'receipt',l.receipt_id::text) order by l.receipt_id::text),'[]'::jsonb) from public.wallet_ledger l where l.gladiator_id=${f.gid}) as ledger,
    (select coalesce(sum((i.item->>'quantity')::int),0)::int from public.item_instances i where i.gladiator_id=${f.gid}
      and i.item->>'catalogId'='stamina-potion') as stamina,
    (select coalesce(sum((i.item->>'quantity')::int),0)::int from public.item_instances i where i.gladiator_id=${f.gid}
      and i.item->>'catalogId'='health-potion') as health,
    (select count(*) from public.item_instances i where i.gladiator_id=${f.gid})::int as rows,
    (select coalesce(sum(value),0)::int from public.title_counters where gladiator_id=${f.gid} and counter in ('gold-v1','gold-v2')) as title_gold`;
  return { ...row } as { money: string; receipts: number; ledger: { money: string; renown: string; reason: string; receipt: string }[];
    stamina: number; health: number; rows: number; title_gold: number };
}
type LedgerRow = { money: string; renown: string; reason: string; receipt: string };
/** The ledger rows in the order written() reads them (by receipt: rows of one transaction share their time). */
const withRow = (ledger: LedgerRow[], row: LedgerRow) => [...ledger, row].sort((a, b) => a.receipt < b.receipt ? -1 : a.receipt > b.receipt ? 1 : 0);
const finds = async (q: Q, f: Fighter) => (await q`select game_day::float8 as day, prize, gold::int as gold, receipt_id::text as receipt
  from private.fox_finds where gladiator_id=${f.gid} order by game_day`).map(row => ({ ...row }));
/** Operator setup: a find of `prize` on UTC day `day`, with its own receipt. */
async function foundRow(q: Q, f: Fighter, day: number, prize: Prize) {
  const receipt = randomUUID();
  await q`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(${f.id},${randomUUID()},${receipt},${f.gid},'{"kind":"find-fox"}',${Buffer.from('fox')},'{"ok":true}')`;
  await q`insert into private.fox_finds(gladiator_id,game_day,prize,gold,receipt_id) values(${f.gid},${day},${prize},0,${receipt})`;
}
/** A new row as the game's own paths leave one: a shop potion purchase's, but for its ids. */
const grantRow = (catalogId: Supply, quantity: number) => planInventoryGrant([], [{ catalogId, catalogVersion: 'v1', quantity,
  origin: 'shop' }], CATALOG_V1).retained[0];
/** Operator setup: a stack of a potion of `quantity`, as the shop leaves one. */
async function addStack(q: Q, gid: string, id: string, catalogId: Supply, quantity: number) {
  const value = { ...grantRow(catalogId, quantity), id, ownerId: gid, reservation: null };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
}
/** Operator setup: `count` plain swords, so the bag holds that many more items. */
async function fill(q: Q, gid: string, count: number) {
  const entry = CATALOG_V1.items['sword:1:common'];
  const template = { catalogId: entry.id, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: entry.stats, quantity: 1, origin: 'shop', binding: 'tradable', reservation: null };
  await q`insert into public.item_instances(id,gladiator_id,item) select x.id,${gid},${q.json(template as never)}::jsonb||jsonb_build_object('id',x.id,'ownerId',${gid}::text)
    from (select gen_random_uuid() as id from generate_series(1,${count})) x`;
}
const itemCount = async (q: Q, gid: string) => Number((await q`select count(*)::int as n from public.item_instances where gladiator_id=${gid}`)[0].n);
const definitionOf = async (signature: string): Promise<string> =>
  (await sql`select pg_get_functiondef(${signature}::regprocedure) as definition`)[0].definition;
/**
 * Test-only stand-in for the database clock, committed so another connection's command reads it: a session may move its own time by
 * `cloudiator.test_offset_ms`; every other session keeps real time. Restored from the definition captured before it was installed and
 * verified byte for byte (AGENTS.md stand-in rule).
 */
async function withOffsetClock(run: () => Promise<void>) {
  const definition = await definitionOf('private.planning_now_ms()');
  try {
    await sql.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path=''
      as $clock$ select floor(extract(epoch from clock_timestamp())*1000)::bigint + coalesce(nullif(current_setting('cloudiator.test_offset_ms', true),'')::bigint, 0) $clock$`);
    await run();
  } finally {
    await sql.unsafe(definition);
    expect(await definitionOf('private.planning_now_ms()')).toBe(definition);
  }
}
/** Polls until session `pid` waits on a lock held by `holder`. */
async function waitsOn(pid: number, holder: number) {
  for (let n = 0; n < 300; n++) {
    if ((await sql`select ${holder}::int = any(pg_blocking_pids(${pid})) as waiting`)[0].waiting) return true;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  return false;
}
/** Holds `lock` in its own transaction until released; answers the holder's pid and its release. */
async function holding(lock: (tx: TransactionSql) => Promise<unknown>) {
  let locked!: (pid: number) => void, release!: () => void;
  const ready = new Promise<number>(resolve => { locked = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const done = sql.begin(async tx => {
    await lock(tx);
    const [{ pid }] = await tx`select pg_backend_pid() as pid`;
    locked(pid);
    await held;
  });
  done.catch(() => undefined);
  return { pid: await ready, release, done };
}
/** The backend's call on its own connection, with this session's clock moved by `offsetMs`; answers its pid and its result. */
async function contend(f: Fighter, offsetMs: number | null, operationId: string = randomUUID()) {
  let started!: (pid: number) => void;
  const ready = new Promise<number>(resolve => { started = resolve; });
  const result = sql.begin(async tx => {
    if (offsetMs !== null) await tx.unsafe(`set local cloudiator.test_offset_ms = '${offsetMs}'`);
    await tx.unsafe('set local role service_role');
    const [{ pid }] = await tx`select pg_backend_pid() as pid`;
    started(pid);
    return (await tx`select public.find_fox(${f.id},${operationId},${tx.json({ command: find(operationId) } as never)}) as result`)[0].result as Outcome;
  });
  result.catch(() => undefined);
  return { pid: await ready, result };
}

describe('the secret fox (SQL74 C)', () => {
  it('gives one prize a UTC day: gold at the daily reward\'s fifth-day amount or a potion in the bag, each with one receipt', async () => {
    expect([foxGold(1), foxGold(30)]).toEqual([22, 80]);
    const me = await fighter();
    await rolledBack(async tx => {
      const seen = new Set<Prize>();
      let last: Prize | undefined;
      let goldAt30 = false;
      for (let k = 0; k < 60 && !(seen.size === 3 && goldAt30); k++) {
        if (k === 40) await tx`update public.gladiators set level=30 where id=${me.gid}`;
        const level = k < 40 ? 1 : 30, gold = level === 1 ? 22 : 80;
        const before = await written(tx, me);
        const operationId = randomUUID();
        const result = await findAt(tx, (D0 + k) * DAY_MS + 3_600_000, me, operationId);
        expect(result, `day ${k}`).toMatchObject({ ok: true, receiptId: expect.any(String) });
        const prize = result.value!.prize;
        expect(PRIZES, `day ${k}`).toContain(prize);
        // Never the same kind twice in a row.
        if (last) expect(prize, `day ${k} repeats the day before`).not.toBe(last);
        last = prize;
        seen.add(prize);
        if (prize === 'gold' && level === 30) goldAt30 = true;
        const after = await written(tx, me);
        if (prize === 'gold') {
          expect(result.value, `day ${k}`).toEqual({ prize, gold, soldFor: 0 });
          expect(Number(after.money) - Number(before.money)).toBe(gold);
          expect(after.ledger).toEqual(withRow(before.ledger, { money: String(gold), renown: '0', reason: 'fox', receipt: result.receiptId! }));
          expect([after.stamina, after.health]).toEqual([before.stamina, before.health]);
        } else {
          // The bag has room: the potion joins its stack (or starts one); no gold moves, so no ledger row.
          expect(result.value, `day ${k}`).toEqual({ prize, gold: 0, soldFor: 0 });
          expect(after.money).toBe(before.money);
          expect(after.ledger).toEqual(before.ledger);
          expect([after.stamina - before.stamina, after.health - before.health]).toEqual(prize === 'stamina-potion' ? [1, 0] : [0, 1]);
        }
        // Fox gold counts toward no title.
        expect(after.title_gold).toBe(before.title_gold);
        expect(after.receipts).toBe(before.receipts + 1);
        // The receipt keeps the command as sent and its digest; the find names its UTC day, prize, the gold it credited and the receipt.
        expect(await tx`select request, request_digest=sha256(convert_to(request::text,'UTF8')) as digest, result from public.operation_receipts
          where owner_id=${me.id} and operation_id=${operationId}`).toEqual([{ request: find(operationId), digest: true, result }]);
        expect((await finds(tx, me)).at(-1)).toEqual({ day: D0 + k, prize, gold: prize === 'gold' ? gold : 0, receipt: result.receiptId });
        // Another find that day, up to its last millisecond: already-found, and nothing written.
        expect(await findAt(tx, (D0 + k + 1) * DAY_MS - 1, me)).toEqual(alreadyFound);
        expect(await written(tx, me)).toEqual(after);
      }
      expect([...seen].sort()).toEqual([...PRIZES].sort());
      expect(goldAt30).toBe(true);
    });
  }, 60_000);

  it('picks the first prize ever evenly among all three, and each later one evenly between the two kinds the last find was not', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await setClock(tx, D0 * DAY_MS + 3_600_000, me.gid);
      const draw = async (draws: number) => {
        const counts: Record<string, number> = {};
        for (let n = 0; n < draws; n++) {
          const result = await trial(tx, sp => call(sp, me.id, randomUUID()));
          expect(result).toMatchObject({ ok: true });
          counts[result.value!.prize] = (counts[result.value!.prize] ?? 0) + 1;
        }
        return counts;
      };
      // No find yet: any of the three, about 30 each of 90 (at least 12 each is 4 standard deviations below).
      const first = await draw(90);
      for (const prize of PRIZES) expect(first[prize] ?? 0, prize).toBeGreaterThanOrEqual(12);
      // The latest find by UTC day decides, not the order the rows were written in: a stamina potion yesterday, gold five days ago.
      await foundRow(tx, me, D0 - 1, 'stamina-potion');
      await foundRow(tx, me, D0 - 5, 'gold');
      const later = await draw(80);
      expect(later['stamina-potion'] ?? 0).toBe(0);
      // About 40 each of 80 (at least 20 each is 4.5 standard deviations below).
      for (const prize of ['gold', 'health-potion']) expect(later[prize] ?? 0, prize).toBeGreaterThanOrEqual(20);
    });
  }, 60_000);

  it('turns the day at 00:00 UTC, and a replay answers its first result on any day', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const midnight = (D0 + 1) * DAY_MS;
      expect(await findAt(tx, midnight - 1, me)).toMatchObject({ ok: true });
      expect(await findAt(tx, midnight - 1, me)).toEqual(alreadyFound);
      const operationId = randomUUID();
      const second = await findAt(tx, midnight, me, operationId);
      expect(second).toMatchObject({ ok: true });
      expect((await finds(tx, me)).map(f => f.day)).toEqual([D0, D0 + 1]);
      expect(await findAt(tx, midnight + DAY_MS - 1, me)).toEqual(alreadyFound);
      expect(await findAt(tx, midnight + DAY_MS + 5, me, operationId)).toEqual(second);
      expect(await finds(tx, me)).toHaveLength(2);
    });
  });

  it('reads the UTC day after its locks: a find that waited across midnight counts for the new day (Postgres concurrency)', async () => {
    const me = await fighter();
    // Each wait: the account's lock, then the gladiator's row; a separate pair of days for each, found on the first day already.
    const locks: ((tx: TransactionSql) => Promise<unknown>)[] = [
      tx => tx`select pg_advisory_xact_lock(hashtextextended(${me.id}::text,0))`,
      tx => tx`select 1 from public.gladiators where id=${me.gid} for update`,
    ];
    await withOffsetClock(async () => {
      for (const [i, lock] of locks.entries()) {
        const day = D0 + 2 * i, midnight = (day + 1) * DAY_MS;
        await sql`update public.gladiators set processed_slot_index=${midnight / SLOT} where id=${me.gid}`;
        await foundRow(sql, me, day, 'gold');
        const holder = await holding(lock);
        let contender: Awaited<ReturnType<typeof contend>> | undefined;
        try {
          // This session's clock reads 1.5 s before midnight; it waits for the lock while the day turns.
          const offset = midnight - 1_500 - await dbNow();
          contender = await contend(me, offset);
          expect(await waitsOn(contender.pid, holder.pid), `lock ${i}`).toBe(true);
          expect(await dbNow() + offset, `lock ${i}: waiting before midnight`).toBeLessThan(midnight);
          while (await dbNow() + offset <= midnight + 200) await new Promise(resolve => setTimeout(resolve, 50));
          holder.release();
          await holder.done;
          const result = await contender.result;
          // Read before the lock, the clock would say the old day, already found.
          expect(result, `lock ${i}`).toMatchObject({ ok: true });
          expect((await finds(sql, me)).at(-1), `lock ${i}`).toMatchObject({ day: day + 1, receipt: result.receiptId });
        } finally {
          holder.release();
          await holder.done.catch(() => undefined);
          await contender?.result.catch(() => undefined);
        }
      }
    });
  }, 30_000);

  it('gives one prize and one already-found to two connections finding at once', async () => {
    const me = await fighter();
    // The UTC day must not turn during the case.
    const left = DAY_MS - (await dbNow()) % DAY_MS;
    if (left < 60_000) await new Promise(resolve => setTimeout(resolve, left + 1_000));
    await sql`update public.gladiators set processed_slot_index=${Math.floor(await dbNow() / SLOT) + 1} where id=${me.gid}`;
    const before = await written(sql, me);
    const holder = await holding(tx => tx`select pg_advisory_xact_lock(hashtextextended(${me.id}::text,0))`);
    const contenders: Awaited<ReturnType<typeof contend>>[] = [];
    try {
      contenders.push(await contend(me, null), await contend(me, null));
      for (const c of contenders) expect(await waitsOn(c.pid, holder.pid)).toBe(true);
      holder.release();
      await holder.done;
      const results = await Promise.all(contenders.map(c => c.result));
      expect(results.map(r => r.ok ? 'ok' : r.code).sort()).toEqual(['already-found', 'ok']);
      const found = results.find(r => r.ok)!;
      expect(await finds(sql, me)).toEqual([expect.objectContaining({ prize: found.value!.prize, receipt: found.receiptId })]);
      const after = await written(sql, me);
      expect(after.receipts).toBe(before.receipts + 1);
      expect(after.ledger.length - before.ledger.length).toBe(found.value!.prize === 'gold' ? 1 : 0);
    } finally {
      holder.release();
      await holder.done.catch(() => undefined);
      for (const c of contenders) await c.result.catch(() => undefined);
    }
    // Up to 61 s waiting for the UTC day to turn, then the case itself (final review: a run near 00:00 UTC timed out at 30 s).
  }, 90_000);

  it('sells a potion that does not fit the bag at its sale price, in one fox ledger row; an open stack still takes one', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const [{ capacity }] = await tx`select private.bag_capacity(${me.gid})::int as capacity`;
      // Operator setup: no potion but one open stamina stack, then swords up to the bag's capacity.
      await tx`delete from public.item_instances where gladiator_id=${me.gid} and item->>'catalogId' in ('stamina-potion','health-potion')`;
      const stack = randomUUID();
      await addStack(tx, me.gid, stack, 'stamina-potion', 5);
      await fill(tx, me.gid, capacity - await itemCount(tx, me.gid));
      expect(await itemCount(tx, me.gid)).toBe(capacity);
      const stackSize = async () => Number((await tx`select (item->>'quantity')::int as n from public.item_instances where id=${stack}`)[0].n);
      let k = 0;
      // First an open stamina stack: a stamina potion joins it; a health potion has no stack and no slot, so it is sold for 6.
      // Then the stack is full: a stamina potion is sold for 8.
      for (const phase of ['open', 'full'] as const) {
        if (phase === 'full') await tx`update public.item_instances set item=jsonb_set(item,'{quantity}','999') where id=${stack}`;
        const seen = new Set<Prize>();
        for (; seen.size < 3 && k < 80; k++) {
          const before = await written(tx, me), stackBefore = await stackSize();
          const result = await findAt(tx, (D0 + k) * DAY_MS + 7_200_000, me);
          expect(result).toMatchObject({ ok: true });
          const prize = result.value!.prize;
          seen.add(prize);
          const after = await written(tx, me);
          expect(after.rows, `day ${k}`).toBe(capacity);
          const soldFor = prize === 'health-potion' || (prize === 'stamina-potion' && phase === 'full') ? (prize === 'health-potion' ? 6 : 8) : 0;
          const gold = prize === 'gold' ? 22 : 0;
          expect(result.value, `day ${k} (${phase})`).toEqual({ prize, gold, soldFor });
          expect(Number(after.money) - Number(before.money)).toBe(gold + soldFor);
          expect(after.ledger).toEqual(gold + soldFor > 0
            ? withRow(before.ledger, { money: String(gold + soldFor), renown: '0', reason: 'fox', receipt: result.receiptId! }) : before.ledger);
          expect(after.health).toBe(before.health);
          expect(await stackSize()).toBe(prize === 'stamina-potion' && phase === 'open' ? stackBefore + 1 : stackBefore);
          expect((await finds(tx, me)).at(-1)).toMatchObject({ prize, gold: gold + soldFor });
        }
        expect(seen.size, phase).toBe(3);
      }
    });
  }, 60_000);

  it('refuses a visitor, a malformed command, an account without a gladiator, a world behind and an overfull wallet, writing nothing', async () => {
    const me = await fighter(), stranger = await account();
    await rolledBack(async tx => {
      const at = D0 * DAY_MS + 3_600_000;
      await setClock(tx, at, me.gid);
      const before = await written(tx, me);
      // The account's action-cap row (its game day and the receipted commands it used that day).
      const charged = async () => (await tx`select game_day::float8 as day, used from private.command_days where owner_id=${me.id}`).map(row => ({ ...row }));
      const cap = await charged();
      const operationId = randomUUID();
      // A visitor (no account) finds nothing.
      expect(await call(tx, null, operationId)).toEqual({ ok: false, code: 'unauthenticated' });
      expect(await call(tx, me.id, null, find(operationId))).toEqual(invalid);
      for (const command of [{ ...find(operationId), extra: 1 }, { kind: 'find-fox' }, { kind: 'claim-daily-reward', operationId },
        find(randomUUID()), { kind: 'find-fox', operationId, gladiatorId: me.gid }, 'find-fox', null, []]) {
        expect(await call(tx, me.id, operationId, command), JSON.stringify(command)).toEqual(invalid);
      }
      await tx.unsafe('set local role service_role');
      expect((await tx`select public.find_fox(${me.id},${operationId},'[]'::jsonb) as result`)[0].result).toEqual(invalid);
      await tx.unsafe('reset role');
      expect(await call(tx, stranger.id, operationId)).toEqual({ ok: false, code: 'not-found' });
      // The world has not reached this slot for the gladiator yet.
      await tx`update public.gladiators set processed_slot_index=${Math.floor(at / SLOT) - 1} where id=${me.gid}`;
      expect(await call(tx, me.id, operationId)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
      await setClock(tx, at, me.gid);
      // The most a find can add (22 gold at level 1) must fit under the largest safe integer.
      await tx`update public.wallets set money=${String(MAX_SAFE - 21)} where gladiator_id=${me.gid}`;
      expect(await call(tx, me.id, operationId)).toEqual(invalid);
      expect({ ...await written(tx, me), money: before.money }).toEqual(before);
      expect(await finds(tx, me)).toEqual([]);
      expect(await charged()).toEqual(cap);
      await tx`update public.wallets set money=${String(MAX_SAFE - 22)} where gladiator_id=${me.gid}`;
      const found = await call(tx, me.id, operationId);
      expect(found).toMatchObject({ ok: true });
      // One receipted command toward the daily action cap (the first of this game day).
      const counted = [{ day: Math.floor(at / 14_400_000), used: 1 }];
      expect(await charged()).toEqual(counted);
      // A replay answers the first result; another request under the same operation is a conflict.
      expect(await call(tx, me.id, operationId)).toEqual(found);
      expect(await call(tx, me.id, operationId, { ...find(operationId), extra: 1 })).toEqual(conflict);
      expect(await finds(tx, me)).toHaveLength(1);
      expect(await charged()).toEqual(counted);
    });
  });

  it('keeps the finds and the command from every client: no read, no write, no call', async () => {
    const me = await fighter();
    const left = DAY_MS - (await dbNow()) % DAY_MS;
    if (left < 60_000) await new Promise(resolve => setTimeout(resolve, left + 1_000));
    await sql`update public.gladiators set processed_slot_index=${Math.floor(await dbNow() / SLOT) + 1} where id=${me.gid}`;
    // The backend's call through the Data API, as the Edge function makes it.
    const operationId = randomUUID();
    const { data, error } = await admin.rpc('find_fox', { actor_id: me.id, operation_id: operationId, input: { command: find(operationId) } });
    expect(error).toBeNull();
    expect(data).toMatchObject({ ok: true });
    expect(await finds(sql, me)).toHaveLength(1);
    for (const role of ['anon', 'authenticated']) {
      for (const statement of ['select * from private.fox_finds', `select public.find_fox('${me.id}','${randomUUID()}','{}'::jsonb)`,
        `insert into private.fox_finds(gladiator_id,game_day,prize,gold,receipt_id) values('${me.gid}',1,'gold',1,'${randomUUID()}')`]) {
        await expect(sql.begin(async tx => {
          await tx`select set_config('request.jwt.claim.sub',${me.id},true)`;
          await tx.unsafe(`set local role ${role}`);
          await tx.unsafe(statement);
        }), `${role}: ${statement}`).rejects.toMatchObject({ code: '42501' });
      }
    }
    // Not even its own player reads a find through the Data API (the private schema is not exposed), or calls the command.
    for (const client of [anonymous, me.client]) {
      expect((await client.schema('private').from('fox_finds').select('*')).error?.code).toBe('PGRST106');
      expect((await client.rpc('find_fox', { actor_id: me.id, operation_id: randomUUID(), input: {} })).error).not.toBeNull();
    }
    expect(await finds(sql, me)).toHaveLength(1);
    // Up to 61 s waiting for the UTC day to turn, then the case itself (final review).
  }, 90_000);
});
