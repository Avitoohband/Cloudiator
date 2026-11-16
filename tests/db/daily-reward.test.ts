import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous, resetIdentity, creation, request, directEdge } from '../fixtures/db.ts';
import { readOwner } from '../../src/lib/api/reads';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { DailyRewardValue } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { DAILY_REWARDS, DAY_MS } from '../../supabase/functions/_shared/domain/daily-reward.ts';
import { planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';

// Patch 2.0 daily reward (supabase/sql/33-daily-reward.sql, M39). One claim per account and real UTC day, decided wholly in SQL
// (public.claim_daily_reward) by database time: the UTC day is floor(private.planning_now_ms() / 86,400,000), so a new day starts at
// 00:00 UTC. Days 1 to 6 pay 10, 10, 15, 15, 20 and 20 gold; Day 7 pays 1 salvage and 2 renown; then Day 1 again; a missed day
// restarts at Day 1. Each success writes one receipt, one wallet_ledger row (reason daily-reward) and the gladiator's streak row
// (public.daily_rewards, owner-read); a refusal writes nothing. Day 7's salvage behaves like loot: the first open salvage stack by item
// id, else a free slot (a new expedition salvage item), else it is sold for the active rules' salvage value. The owner read
// (public.owner_state) carries dailyReward by the read's database time.
type Outcome = { ok: boolean; code?: string; receiptId?: string; retryAfterMs?: number; value?: DailyRewardValue };
const SLOT = 4_800_000;
const D0 = Date.UTC(2027, 0, 4) / DAY_MS;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const claim = (operationId: string = randomUUID()) => ({ kind: 'claim-daily-reward' as const, operationId });
const rewardOf = (day: number) => DAILY_REWARDS[day - 1];

/** Real creation through the handler, as market's fighter (player paths go through the handler; the operator only sets up). */
async function fighter() {
  const owner = await account();
  const created = await send(owner.token, creation('Daily ' + randomUUID().slice(0, 8)));
  expect(created.ok).toBe(true);
  const gid = (created.value as unknown as { gladiatorId: string }).gladiatorId;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await owner.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  return { ...owner, gid, state };
}
type Fighter = Awaited<ReturnType<typeof fighter>>;
type Q = Sql;

/** In the rollback-only transaction: the planning clock at `ms` and the gladiator caught up to that slot (or `slot`). */
async function setClock(tx: TransactionSql, ms: number, gid: string, slot = Math.floor(ms / SLOT)) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  await tx`update public.gladiators set processed_slot_index=${slot} where id=${gid}`;
}
/** The backend's call (as the operator, in the same transaction), with the command the Edge would send unless another is given. */
async function call(tx: TransactionSql, owner: string | null, operationId: string | null, command: unknown = claim(operationId ?? undefined)) {
  const [{ result }] = await tx`select public.claim_daily_reward(${owner},${operationId},${tx.json({ command } as never)}) as result`;
  return result as Outcome;
}
/** Sets the clock and the processed slot at `ms`, claims as `f`'s owner and answers the result. */
async function claimAt(tx: TransactionSql, ms: number, f: Fighter, operationId: string = randomUUID(), command?: unknown) {
  await setClock(tx, ms, f.gid);
  return call(tx, f.id, operationId, command ?? claim(operationId));
}

/** What a claim may change: the gladiator's receipts, wallet, ledger, items and streak row. */
async function written(q: Q, f: Fighter) {
  const [counts] = await q`select (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select money::float8 from public.wallets where gladiator_id=${f.gid}) as money, (select renown::float8 from public.wallets where gladiator_id=${f.gid}) as renown,
    (select count(*) from public.wallet_ledger where gladiator_id=${f.gid})::int as ledger,
    (select coalesce(jsonb_agg(item order by id),'[]'::jsonb) from public.item_instances where gladiator_id=${f.gid}) as items,
    (select to_jsonb(d) from public.daily_rewards d where d.gladiator_id=${f.gid}) as streak`;
  return { ...counts };
}
const ledger = async (q: Q, gid: string) => (await q`select money_delta::int as money, renown_delta::int as renown, receipt_id::text as receipt
  from public.wallet_ledger where gladiator_id=${gid} and reason='daily-reward' order by created_at`).map(row => ({ ...row }));
const streak = async (q: Q, gid: string) => (await q`select claim_day::float8 as day, streak_day::int as streak, receipt_id::text as receipt
  from public.daily_rewards where gladiator_id=${gid}`).map(row => ({ ...row }));
const salvageOf = async (q: Q, gid: string) => (await q`select item from public.item_instances where gladiator_id=${gid} and item->>'catalogId'='salvage'
  order by id`).map(row => row.item as ItemInstance);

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
 * Waits out the last 30 s before the next slot boundary by database time. Every 00:00 UTC is one (18 slots a day), so a case that
 * reads or claims at the real time neither changes UTC day nor answers processing (a new gladiator is caught up to its slot only).
 */
async function awayFromMidnight() {
  const left = SLOT - ((await dbNow()) % SLOT);
  if (left < 30_000) await new Promise(resolve => setTimeout(resolve, left + 1_000));
}
/** Operator setup: a salvage stack of `quantity` (with `id` and an optional reservation), as loot leaves one. */
async function addSalvage(q: Q, gid: string, id: string, quantity: number, reservation: ItemInstance['reservation'] = null) {
  const value = { id, ownerId: gid, catalogId: 'salvage', catalogVersion: 'v1', tier: 1, rarity: 'common',
    stats: CATALOG_V1.salvage.stats, quantity, origin: 'expedition', binding: 'tradable', reservation };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
  return value;
}
/** Operator setup: `count` plain swords, so the bag holds that many more items. */
async function fill(q: Q, gid: string, count: number) {
  const entry = CATALOG_V1.items['sword:1:common'];
  const template = { catalogId: entry.id, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: entry.stats, quantity: 1, origin: 'shop', binding: 'tradable', reservation: null };
  await q`insert into public.item_instances(id,gladiator_id,item) select x.id,${gid},${q.json(template as never)}::jsonb||jsonb_build_object('id',x.id,'ownerId',${gid}::text)
    from (select gen_random_uuid() as id from generate_series(1,${count})) x`;
}
/** Operator setup: the streak row as a claim of `streakDay` on UTC day `day` leaves it (with its own receipt). */
async function streakRow(q: Q, f: Fighter, day: number, streakDay: number) {
  const receipt = randomUUID();
  await q`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
    values(${f.id},${randomUUID()},${receipt},${f.gid},'{"kind":"claim-daily-reward"}',${Buffer.from('daily')},'{"ok":true}')`;
  await q`insert into public.daily_rewards(gladiator_id,claim_day,streak_day,receipt_id) values(${f.gid},${day},${streakDay},${receipt})
    on conflict (gladiator_id) do update set claim_day=excluded.claim_day,streak_day=excluded.streak_day,receipt_id=excluded.receipt_id`;
}

beforeEach(resetIdentity);
afterAll(() => sql.end());
beforeAll(async () => {
  // Real-time cases answer processing across a slot boundary; do not start in a slot's last two minutes.
  const remaining = SLOT - ((await dbNow()) % SLOT);
  if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
}, 121_000 + 30_000);

describe('daily reward', () => {
  it('pays Day 1 to Day 7 on seven UTC days in a row, then Day 1 again, each with one receipt and one daily-reward ledger row (daily reward)', async () => {
    const me = await fighter();
    const gold = async (q: Q) => (await q`select coalesce(sum(value),0)::int as gold from public.title_counters
      where gladiator_id=${me.gid} and counter in ('gold-v1','gold-v2')`)[0].gold as number;
    await rolledBack(async tx => {
      const before = await written(tx, me), earned = await gold(tx);
      const receipts: string[] = [];
      for (let k = 0; k <= 7; k++) {
        const operationId = randomUUID();
        const result = await claimAt(tx, (D0 + k) * DAY_MS + 3_600_000, me, operationId);
        const day = (k % 7) + 1, reward = rewardOf(day);
        expect(result, `claim ${k}`).toEqual({ ok: true, receiptId: expect.any(String), value: { day, gold: reward.gold, renown: reward.renown,
          salvage: reward.salvage, salvageSoldFor: 0, nextDayAtMs: (D0 + k + 1) * DAY_MS } });
        receipts.push(result.receiptId!);
        // The receipt keeps the command as sent and its digest; the streak row names the day, the streak day and this receipt.
        expect(await tx`select request, request_digest=sha256(convert_to(request::text,'UTF8')) as digest, result from public.operation_receipts
          where owner_id=${me.id} and operation_id=${operationId}`).toEqual([{ request: claim(operationId), digest: true, result }]);
        expect(await streak(tx, me.gid)).toEqual([{ day: D0 + k, streak: day, receipt: result.receiptId }]);
      }
      // One ledger row a claim, reason daily-reward, with its own receipt: 10+10+15+15+20+20 gold, then 2 renown, then 10 gold again.
      expect(await ledger(tx, me.gid)).toEqual([[10, 0], [10, 0], [15, 0], [15, 0], [20, 0], [20, 0], [0, 2], [10, 0]]
        .map(([money, renown], k) => ({ money, renown, receipt: receipts[k] })));
      const after = await written(tx, me);
      expect(after.money).toBe(before.money + 90 + 10);
      expect(after.renown).toBe(before.renown + 2);
      expect(after.receipts).toBe(before.receipts + 8);
      expect(after.ledger).toBe(before.ledger + 8);
      // Day 7's salvage took a free slot (a new gladiator has none): one new item, a salvage unit.
      expect((after.items as ItemInstance[]).length).toBe((before.items as ItemInstance[]).length + 1);
      expect((await salvageOf(tx, me.gid)).map(item => item.quantity)).toEqual([1]);
      // Daily gold counts toward no gold-earned title (titles_on_ledger's WHEN does not list daily-reward).
      expect(await gold(tx)).toBe(earned);
    });
  });

  it('starts a new day exactly at 00:00 UTC (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      expect(await claimAt(tx, D0 * DAY_MS, me)).toMatchObject({ ok: true, value: { day: 1, gold: 10, nextDayAtMs: (D0 + 1) * DAY_MS } });
      const before = await written(tx, me);
      // 23:59:59.999 is still the same UTC day: refused, and nothing is written.
      expect(await claimAt(tx, (D0 + 1) * DAY_MS - 1, me)).toEqual({ ok: false, code: 'daily-limit' });
      expect(await written(tx, me)).toEqual(before);
      // 00:00:00.000 is the next one.
      expect(await claimAt(tx, (D0 + 1) * DAY_MS, me)).toMatchObject({ ok: true, value: { day: 2, gold: 10, nextDayAtMs: (D0 + 2) * DAY_MS } });
      expect(await streak(tx, me.gid)).toMatchObject([{ day: D0 + 1, streak: 2 }]);
    });
  });

  it('restarts at Day 1 after a missed day (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      expect(await claimAt(tx, D0 * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 1, gold: 10 } });
      expect(await claimAt(tx, (D0 + 1) * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 2, gold: 10 } });
      // No claim on D0+2; on D0+3 the streak starts again.
      const restarted = await claimAt(tx, (D0 + 3) * DAY_MS + 60_000, me);
      expect(restarted).toEqual({ ok: true, receiptId: expect.any(String), value: { day: 1, gold: 10, renown: 0, salvage: 0, salvageSoldFor: 0,
        nextDayAtMs: (D0 + 4) * DAY_MS } });
      expect(await streak(tx, me.gid)).toEqual([{ day: D0 + 3, streak: 1, receipt: restarted.receiptId }]);
      expect((await ledger(tx, me.gid)).map(row => row.money)).toEqual([10, 10, 10]);
    });
  });

  it('replays the same operation, refuses another body under it, and lets a daily-limit operation claim on the next day (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const id = randomUUID();
      const first = await claimAt(tx, D0 * DAY_MS + 1_000, me, id);
      expect(first).toMatchObject({ ok: true, value: { day: 1 } });
      const settled = await written(tx, me);
      // The same operation and body answers its stored result, even later that day, and writes nothing more.
      expect(await claimAt(tx, D0 * DAY_MS + 2_000, me, id)).toEqual(first);
      // Another body under the operation is a conflict (the Edge parser refuses an extra key first; SQL refuses it too).
      expect(await claimAt(tx, D0 * DAY_MS + 3_000, me, id, { ...claim(id), extra: 1 })).toEqual({ ok: false, code: 'conflict' });
      expect(await written(tx, me)).toEqual(settled);
      expect(await ledger(tx, me.gid)).toHaveLength(1);
      // A new operation of any other shape is invalid and writes nothing: an extra key, another kind, another operation id, no
      // operation id, the operation id in capitals, a command that is not an object.
      const fresh = randomUUID();
      for (const body of [{ ...claim(fresh), day: 7 }, { ...claim(fresh), kind: 'buy-back' }, claim(randomUUID()), { kind: 'claim-daily-reward' },
        claim(fresh.toUpperCase()), 'claim-daily-reward', null]) {
        expect(await call(tx, me.id, fresh, body), JSON.stringify(body)).toEqual({ ok: false, code: 'invalid' });
      }
      expect(await call(tx, me.id, null, claim())).toEqual({ ok: false, code: 'invalid' });
      expect(await call(tx, null, randomUUID(), claim())).toEqual({ ok: false, code: 'unauthenticated' });
      expect(await written(tx, me)).toEqual(settled);
      // X is refused on the same day and writes nothing, so the same X claims on the next day.
      const x = randomUUID();
      expect(await claimAt(tx, D0 * DAY_MS + 4_000, me, x)).toEqual({ ok: false, code: 'daily-limit' });
      expect(await written(tx, me)).toEqual(settled);
      expect(await claimAt(tx, (D0 + 1) * DAY_MS + 4_000, me, x)).toMatchObject({ ok: true, value: { day: 2, gold: 10 } });
      expect(await ledger(tx, me.gid)).toHaveLength(2);
    });
  });

  it('answers processing while the world is behind and not-found without a gladiator, writing nothing (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const at = D0 * DAY_MS + 3 * SLOT + 1;
      const before = await written(tx, me);
      // The gladiator has not reached the current slot: processing (retry in a second), not recorded.
      await setClock(tx, at, me.gid, Math.floor(at / SLOT) - 1);
      const id = randomUUID();
      expect(await call(tx, me.id, id)).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
      expect(await written(tx, me)).toEqual(before);
      // Caught up, the same operation claims.
      expect(await claimAt(tx, at, me, id)).toMatchObject({ ok: true, value: { day: 1 } });
      // A wallet that the reward would carry past the largest safe whole number is invalid, and nothing is written.
      await tx`update public.wallets set money=${String(Number.MAX_SAFE_INTEGER - 5)} where gladiator_id=${me.gid}`;
      const full = await written(tx, me);
      expect(await claimAt(tx, (D0 + 1) * DAY_MS, me)).toEqual({ ok: false, code: 'invalid' });
      expect(await written(tx, me)).toEqual(full);
    });
    // An account without a gladiator: not-found, in SQL and through the handler, and no receipt.
    const stranger = await account();
    await rolledBack(async tx => {
      await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${D0 * DAY_MS}::bigint'`);
      expect(await call(tx, stranger.id, randomUUID())).toEqual({ ok: false, code: 'not-found' });
    });
    expect(await send(stranger.token, claim())).toEqual({ ok: false, code: 'not-found' });
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${stranger.id}`).toEqual([{ n: 0 }]);
  });

  it('lets one of two concurrent claims through and refuses the other with daily-limit (daily reward)', { timeout: 60_000 }, async () => {
    await awayFromMidnight();
    const me = await fighter();
    const results = await Promise.all([send(me.token, claim()), send(me.token, claim())]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.filter(r => !r.ok)).toEqual([{ ok: false, code: 'daily-limit' }]);
    expect(results.find(r => r.ok)).toMatchObject({ value: { day: 1, gold: 10, renown: 0, salvage: 0, salvageSoldFor: 0 } });
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${me.id} and request->>'kind'='claim-daily-reward'`).toEqual([{ n: 1 }]);
    expect(await ledger(sql, me.gid)).toHaveLength(1);
  });

  it('puts Day 7’s salvage on the first open stack, else in a free slot, else sells it for 4 gold under v2 (daily reward)', async () => {
    const me = await fighter();
    const day7 = D0 * DAY_MS + 7_200_000;
    // Stacks of 999, 3 (listed) and 5 in item-id order: the full and the reserved stacks are passed over; the 5 becomes 6.
    await rolledBack(async tx => {
      await streakRow(tx, me, D0 - 1, 6);
      const [full, listed, open] = [randomUUID(), randomUUID(), randomUUID()].sort();
      await addSalvage(tx, me.gid, full, 999);
      await addSalvage(tx, me.gid, listed, 3, { kind: 'listing', referenceId: randomUUID() });
      await addSalvage(tx, me.gid, open, 5);
      const before = await written(tx, me);
      const result = await claimAt(tx, day7, me);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: { day: 7, gold: 0, renown: 2, salvage: 1, salvageSoldFor: 0,
        nextDayAtMs: (D0 + 1) * DAY_MS } });
      expect((await salvageOf(tx, me.gid)).map(item => [item.id, item.quantity])).toEqual([[full, 999], [listed, 3], [open, 6]]);
      const after = await written(tx, me);
      expect((after.items as ItemInstance[]).length).toBe((before.items as ItemInstance[]).length);
      expect([after.money - before.money, after.renown - before.renown]).toEqual([0, 2]);
      expect(await ledger(tx, me.gid)).toEqual([{ money: 0, renown: 2, receipt: result.receiptId }]);
    });
    // No salvage and 59 items: a new item in the free slot, equal to an expedition's salvage loot but for its ids.
    await rolledBack(async tx => {
      await streakRow(tx, me, D0 - 1, 6);
      await fill(tx, me.gid, 59 - Number((await tx`select count(*)::int as n from public.item_instances where gladiator_id=${me.gid}`)[0].n));
      expect(await claimAt(tx, day7, me)).toMatchObject({ ok: true, value: { day: 7, gold: 0, renown: 2, salvage: 1, salvageSoldFor: 0 } });
      const [item] = await salvageOf(tx, me.gid);
      const loot = planInventoryGrant([], [{ catalogId: 'salvage', catalogVersion: 'v1', quantity: 1, origin: 'expedition' }], CATALOG_V1).retained[0];
      expect(item).toEqual({ ...loot, id: item.id, ownerId: me.gid, reservation: null });
      expect(item).toMatchObject({ origin: 'expedition', quantity: 1 });
      expect(await tx`select count(*)::int as n from public.item_instances where gladiator_id=${me.gid}`).toEqual([{ n: 60 }]);
    });
    // 60 items with a full (999) stack: sold for the active rules' salvage value, 4 gold under v2 (10 under v1, the local default).
    for (const [version, value] of [['v2', 4], ['v1', 10]] as const) {
      await rolledBack(async tx => {
        if (version === 'v2') {
          await tx`update private.rules_versions set active=false where version='v1'`;
          expect(await tx`update private.rules_versions set active=true where version='v2' returning version`).toHaveLength(1);
        }
        expect(await tx`select private.active_rules_version() as version`).toEqual([{ version }]);
        await streakRow(tx, me, D0 - 1, 6);
        await addSalvage(tx, me.gid, randomUUID(), 999);
        await fill(tx, me.gid, 60 - Number((await tx`select count(*)::int as n from public.item_instances where gladiator_id=${me.gid}`)[0].n));
        const before = await written(tx, me);
        const result = await claimAt(tx, day7, me);
        expect(result, version).toEqual({ ok: true, receiptId: expect.any(String), value: { day: 7, gold: 0, renown: 2, salvage: 0, salvageSoldFor: value,
          nextDayAtMs: (D0 + 1) * DAY_MS } });
        const after = await written(tx, me);
        expect(after.items, version).toEqual(before.items);
        expect([after.money - before.money, after.renown - before.renown], version).toEqual([value, 2]);
        expect(await ledger(tx, me.gid), version).toEqual([{ money: value, renown: 2, receipt: result.receiptId }]);
      });
    }
  });

  it('shows the day, a claim and a missed day in the owner read by database time (daily reward)', { timeout: 60_000 }, async () => {
    await awayFromMidnight();
    const today = Math.floor((await dbNow()) / DAY_MS);
    const me = await fighter();
    const read = async () => (await me.state()).dailyReward;
    expect(await read()).toEqual({ day: 1, missed: false, nextDayAtMs: (today + 1) * DAY_MS, claimed: null });
    const claimed = await send(me.token, claim());
    expect(claimed).toMatchObject({ ok: true, value: { day: 1, gold: 10, nextDayAtMs: (today + 1) * DAY_MS } });
    expect(await read()).toEqual({ day: 1, missed: false, nextDayAtMs: (today + 1) * DAY_MS, claimed: claimed.value });
    // The client's own read keeps it (src/lib/api/reads.ts withDailyReward).
    expect((await readOwner(me.client)).dailyReward).toEqual({ day: 1, missed: false, nextDayAtMs: (today + 1) * DAY_MS, claimed: claimed.value });
    // Operator rows: a claim yesterday continues the streak; after Day 7 it is Day 1; two days back is a missed day.
    for (const [day, streakDay, expected] of [[today - 1, 3, { day: 4, missed: false }], [today - 1, 7, { day: 1, missed: false }],
      [today - 2, 4, { day: 1, missed: true }]] as const) {
      await sql`update public.daily_rewards set claim_day=${day},streak_day=${streakDay} where gladiator_id=${me.gid}`;
      expect(await read(), `${day - today} ${streakDay}`).toEqual({ ...expected, nextDayAtMs: (today + 1) * DAY_MS, claimed: null });
    }
  });

  it('claims through the real Edge path: 200 with a receipt, the gold in the owner read, then 409 daily-limit (daily reward)', { timeout: 60_000 }, async () => {
    await awayFromMidnight();
    const today = Math.floor((await dbNow()) / DAY_MS);
    const me = await fighter();
    const money = (await me.state()).wallets.money;
    const command = claim();
    const first = directEdge(me.token, command);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, receiptId: expect.any(String), value: { day: 1, gold: 10, renown: 0, salvage: 0, salvageSoldFor: 0,
      nextDayAtMs: (today + 1) * DAY_MS } });
    const state = await me.state();
    expect(state.wallets.money).toBe(money + 10);
    expect(state.dailyReward).toEqual({ day: 1, missed: false, nextDayAtMs: first.body.value.nextDayAtMs, claimed: first.body.value });
    // The same operation replays its receipt; a fresh one the same day is daily-limit (409) and writes nothing.
    expect(directEdge(me.token, command)).toMatchObject({ status: 200, body: first.body });
    expect(directEdge(me.token, claim())).toMatchObject({ status: 409, body: { ok: false, code: 'daily-limit' } });
    expect((await me.state()).wallets.money).toBe(money + 10);
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${me.id} and request->>'kind'='claim-daily-reward'`).toEqual([{ n: 1 }]);
  });

  it('keeps each row its owner’s: another player and a visitor read nothing, and no client writes (daily reward)', { timeout: 60_000 }, async () => {
    await awayFromMidnight();
    const me = await fighter(), other = await fighter();
    const mine = await send(me.token, claim());
    expect(mine.ok).toBe(true);
    expect((await me.client.from('daily_rewards').select('gladiator_id,streak_day,receipt_id')).data)
      .toEqual([{ gladiator_id: me.gid, streak_day: 1, receipt_id: mine.receiptId }]);
    // Another player (with a gladiator, before and after its own claim) reads none of mine; its owner read is its own.
    expect((await other.client.from('daily_rewards').select('*')).data).toEqual([]);
    const theirs = await send(other.token, claim());
    expect(theirs.ok).toBe(true);
    expect((await other.client.from('daily_rewards').select('gladiator_id')).data).toEqual([{ gladiator_id: other.gid }]);
    expect((await other.client.from('daily_rewards').select('*').eq('gladiator_id', me.gid)).data).toEqual([]);
    expect((await other.client.from('owner_state').select('owner_id')).data).toEqual([{ owner_id: other.id }]);
    // A visitor has no read at all.
    expect((await anonymous.from('daily_rewards').select('*')).error?.code).toBe('42501');
    // No client writes the row or calls the claim directly (the Edge function is the only way in).
    const rows = async () => (await sql`select * from public.daily_rewards order by gladiator_id`).map(row => ({ ...row }));
    const before = await rows();
    for (const [who, client] of [['owner', me.client], ['other', other.client], ['visitor', anonymous]] as const) {
      expect((await client.from('daily_rewards').insert({ gladiator_id: me.gid, claim_day: 0, streak_day: 7, receipt_id: mine.receiptId })).error?.code, who).toBe('42501');
      expect((await client.from('daily_rewards').update({ streak_day: 6 }).eq('gladiator_id', me.gid)).error?.code, who).toBe('42501');
      expect((await client.from('daily_rewards').delete().eq('gladiator_id', me.gid)).error?.code, who).toBe('42501');
      expect((await client.rpc('claim_daily_reward', { actor_id: me.id, operation_id: randomUUID(), input: { command: claim() } })).error?.code, who).toBe('42501');
    }
    expect(await rows()).toEqual(before);
  });
});
