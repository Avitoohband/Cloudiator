import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous, resetIdentity, creation, request, directEdge } from '../fixtures/db.ts';
import { readOwner } from '../../src/lib/api/reads';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import type { DailyRewardValue } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { DAILY_REWARDS, DAY_MS, dailyGold } from '../../supabase/functions/_shared/domain/daily-reward.ts';
import { planInventoryGrant } from '../../supabase/functions/_shared/domain/inventory.ts';

// Patch 2.0 daily reward (supabase/sql/33-daily-reward.sql, M39), made bigger in 2.0.2 (supabase/sql/58-winter-pass-daily-reward.sql
// part 2, M50). One claim per account and real UTC day, decided wholly in SQL (public.claim_daily_reward) by database time: the UTC
// day is floor(private.planning_now_ms() / 86,400,000), so a new day starts at 00:00 UTC. Days 1 to 6 pay 10, 10, 15, 15, 20 and 20
// gold × (1 + level / 10), rounded half up, at the gladiator's level when claiming (the integer (base × (10 + level) + 5) / 10, as the
// domain's dailyGold), so 11, 11, 17, 17, 22, 22 at level 1; Day 7 is a supply chest of 2 stamina potions, 1 health potion, 3 salvage
// and 10 renown; then Day 1 again; a missed day restarts at Day 1. Each success writes one receipt, one wallet_ledger row (reason
// daily-reward) and the gladiator's streak row (public.daily_rewards, owner-read); a refusal writes nothing. Day 7's supplies behave
// like loot (private.place_daily_units): each unit joins an open stack of its item by item id (a stack holds 999, potions too since
// SQL60, M52), else takes a free slot (a new row of the shape a shop potion or expedition salvage has), else is sold at its sell value (stamina 8, health 6, salvage the active rules'
// value) in the same daily-reward ledger row. The owner read (public.owner_state) carries dailyReward by the read's database time.
type Outcome = { ok: boolean; code?: string; receiptId?: string; retryAfterMs?: number; value?: DailyRewardValue };
type Supply = 'stamina-potion' | 'health-potion' | 'salvage';
const SLOT = 4_800_000;
const D0 = Date.UTC(2027, 0, 4) / DAY_MS;
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const claim = (operationId: string = randomUUID()) => ({ kind: 'claim-daily-reward' as const, operationId });
/** Level 1's gold on Days 1 to 7 (Global Constraints), and the claim's value on the days that pay no supplies and on Day 7. */
const GOLD_AT_LEVEL_1 = [11, 11, 17, 17, 22, 22, 0];
const NOTHING = { renown: 0, salvage: 0, salvageSoldFor: 0, staminaPotions: 0, healthPotions: 0, potionsSoldFor: 0 };
const CHEST = { gold: 0, renown: 10, salvage: 3, salvageSoldFor: 0, staminaPotions: 2, healthPotions: 1, potionsSoldFor: 0 };
const valueOf = (day: number, nextDayAtMs: number, gold = GOLD_AT_LEVEL_1[day - 1]) =>
  ({ day, ...(day === 7 ? CHEST : { gold, ...NOTHING }), nextDayAtMs });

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
/** Operator setup: the gladiator's level. */
const setLevel = (q: Q, f: Fighter, level: number) => q`update public.gladiators set level=${level} where id=${f.gid}`;

/**
 * What a claim may change: the gladiator's receipts, wallet, ledger, items and streak row. The wallet is read as text: this database
 * prints float8 with 15 significant digits (extra_float_digits 0), which would read 9007199254740991 as 9007199254740990.
 */
async function written(q: Q, f: Fighter): Promise<{ receipts: number; money: number; renown: number; ledger: number; items: unknown; streak: unknown }> {
  const [counts] = await q`select (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select money::text from public.wallets where gladiator_id=${f.gid}) as money, (select renown::text from public.wallets where gladiator_id=${f.gid}) as renown,
    (select count(*) from public.wallet_ledger where gladiator_id=${f.gid})::int as ledger,
    (select coalesce(jsonb_agg(item order by id),'[]'::jsonb) from public.item_instances where gladiator_id=${f.gid}) as items,
    (select to_jsonb(d) from public.daily_rewards d where d.gladiator_id=${f.gid}) as streak`;
  return { receipts: counts.receipts, money: Number(counts.money), renown: Number(counts.renown), ledger: counts.ledger,
    items: counts.items, streak: counts.streak };
}
const ledger = async (q: Q, gid: string) => (await q`select money_delta::int as money, renown_delta::int as renown, receipt_id::text as receipt
  from public.wallet_ledger where gladiator_id=${gid} and reason='daily-reward' order by created_at`).map(row => ({ ...row }));
const streak = async (q: Q, gid: string) => (await q`select claim_day::float8 as day, streak_day::int as streak, receipt_id::text as receipt
  from public.daily_rewards where gladiator_id=${gid}`).map(row => ({ ...row }));
const itemsOf = async (q: Q, gid: string, catalogId: Supply) => (await q`select item from public.item_instances where gladiator_id=${gid}
  and item->>'catalogId'=${catalogId} order by id`).map(row => row.item as ItemInstance);
const itemCount = async (q: Q, gid: string) => Number((await q`select count(*)::int as n from public.item_instances where gladiator_id=${gid}`)[0].n);
/** A new row as the game's own paths leave one: a shop potion purchase's, or an expedition's salvage loot, but for its ids. */
const grantRow = (catalogId: Supply, quantity: number) => planInventoryGrant([], [{ catalogId, catalogVersion: 'v1', quantity,
  origin: catalogId === 'salvage' ? 'expedition' : 'shop' }], CATALOG_V1).retained[0];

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
/** Operator setup: a stack of salvage or a potion of `quantity` (with `id` and an optional reservation), as loot or the shop leaves one. */
async function addStack(q: Q, gid: string, id: string, catalogId: Supply, quantity: number, reservation: ItemInstance['reservation'] = null) {
  const value = { ...grantRow(catalogId, quantity), id, ownerId: gid, reservation };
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
/** Operator setup: rules v2 active instead of v1 (the local default), in the rollback-only transaction. */
async function activateV2(tx: TransactionSql) {
  await tx`update private.rules_versions set active=false where version='v1'`;
  expect(await tx`update private.rules_versions set active=true where version='v2' returning version`).toHaveLength(1);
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
        const day = (k % 7) + 1;
        // Level 1: 11, 11, 17, 17, 22, 22 gold, then the supply chest, then 11 gold again.
        expect(result, `claim ${k}`).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(day, (D0 + k + 1) * DAY_MS) });
        receipts.push(result.receiptId!);
        // The receipt keeps the command as sent and its digest; the streak row names the day, the streak day and this receipt.
        expect(await tx`select request, request_digest=sha256(convert_to(request::text,'UTF8')) as digest, result from public.operation_receipts
          where owner_id=${me.id} and operation_id=${operationId}`).toEqual([{ request: claim(operationId), digest: true, result }]);
        expect(await streak(tx, me.gid)).toEqual([{ day: D0 + k, streak: day, receipt: result.receiptId }]);
      }
      // One ledger row a claim, reason daily-reward, with its own receipt: 11+11+17+17+22+22 gold, then 10 renown, then 11 gold again.
      expect(await ledger(tx, me.gid)).toEqual([[11, 0], [11, 0], [17, 0], [17, 0], [22, 0], [22, 0], [0, 10], [11, 0]]
        .map(([money, renown], k) => ({ money, renown, receipt: receipts[k] })));
      const after = await written(tx, me);
      expect(after.money).toBe(before.money + 100 + 11);
      expect(after.renown).toBe(before.renown + 10);
      expect(after.receipts).toBe(before.receipts + 8);
      expect(after.ledger).toBe(before.ledger + 8);
      // Day 7's supplies took free slots (a new gladiator has none of them): three new items.
      expect((after.items as ItemInstance[]).length).toBe((before.items as ItemInstance[]).length + 3);
      for (const [catalogId, quantity] of [['stamina-potion', 2], ['health-potion', 1], ['salvage', 3]] as const) {
        const [row, ...others] = await itemsOf(tx, me.gid, catalogId);
        expect(others, catalogId).toEqual([]);
        expect(row, catalogId).toEqual({ ...grantRow(catalogId, quantity), id: row.id, ownerId: me.gid, reservation: null });
      }
      // Daily gold counts toward no gold-earned title (titles_on_ledger's WHEN does not list daily-reward).
      expect(await gold(tx)).toBe(earned);
    });
  });

  it('daily_gold_by_level_at_claim: levels 10 and 30 pay their amounts, and a level raised between two claims pays the new level (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      // Level 10: 20, 20, 30, 30, 40, 40; level 30: 40, 40, 60, 60, 80, 80. A missed day between the runs restarts at Day 1.
      for (const [level, gold, start] of [[10, [20, 20, 30, 30, 40, 40], D0], [30, [40, 40, 60, 60, 80, 80], D0 + 10]] as const) {
        await setLevel(tx, me, level);
        for (let k = 0; k < 6; k++) {
          expect(await claimAt(tx, (start + k) * DAY_MS + 60_000, me), `level ${level}, Day ${k + 1}`)
            .toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(k + 1, (start + k + 1) * DAY_MS, gold[k]) });
        }
      }
      // Day 1 at level 1 pays 11; the gladiator reaches level 7, so Day 2 pays 17 (10 × 1.7) and Day 3 26 (15 × 1.7 = 25.5, up).
      await setLevel(tx, me, 1);
      expect(await claimAt(tx, (D0 + 20) * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 1, gold: 11 } });
      await setLevel(tx, me, 7);
      expect(await claimAt(tx, (D0 + 21) * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 2, gold: 17 } });
      expect(await claimAt(tx, (D0 + 22) * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 3, gold: 26 } });
      expect((await ledger(tx, me.gid)).map(row => row.money)).toEqual([20, 20, 30, 30, 40, 40, 40, 40, 60, 60, 80, 80, 11, 17, 26]);
    });
  });

  it('daily_gold_matches_the_domain_for_every_level: the claim pays the domain’s dailyGold at every level 1 to 30 for each base 10, 15 and 20 (daily reward)', { timeout: 120_000 }, async () => {
    // Worker and database parity (AGENTS.md): the client shows dailyGold, the claim pays the SQL formula. Exercises the function the
    // database runs, one claim per level and base, with the streak row set so the claim is Day 1, 3 or 5.
    const me = await fighter();
    await rolledBack(async tx => {
      const paid: [number, number, number][] = [], expected: [number, number, number][] = [];
      let day = D0;
      for (let level = 1; level <= 30; level++) {
        await setLevel(tx, me, level);
        for (const streakDay of [1, 3, 5]) {
          // Day 1 follows a missed day; Days 3 and 5 follow yesterday's Day 2 and Day 4.
          await streakRow(tx, me, streakDay === 1 ? day - 2 : day - 1, streakDay === 1 ? 6 : streakDay - 1);
          const result = await claimAt(tx, day * DAY_MS + 3_600_000, me);
          expect(result.value?.day, `level ${level}, Day ${streakDay}`).toBe(streakDay);
          const base = DAILY_REWARDS[streakDay - 1].gold;
          paid.push([level, base, result.value!.gold]);
          expected.push([level, base, dailyGold(base, level)]);
          day += 1;
        }
      }
      expect(paid).toHaveLength(90);
      expect(paid).toEqual(expected);
    });
  });

  it('starts a new day exactly at 00:00 UTC (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      expect(await claimAt(tx, D0 * DAY_MS, me)).toMatchObject({ ok: true, value: { day: 1, gold: 11, nextDayAtMs: (D0 + 1) * DAY_MS } });
      const before = await written(tx, me);
      // 23:59:59.999 is still the same UTC day: refused, and nothing is written.
      expect(await claimAt(tx, (D0 + 1) * DAY_MS - 1, me)).toEqual({ ok: false, code: 'daily-limit' });
      expect(await written(tx, me)).toEqual(before);
      // 00:00:00.000 is the next one.
      expect(await claimAt(tx, (D0 + 1) * DAY_MS, me)).toMatchObject({ ok: true, value: { day: 2, gold: 11, nextDayAtMs: (D0 + 2) * DAY_MS } });
      expect(await streak(tx, me.gid)).toMatchObject([{ day: D0 + 1, streak: 2 }]);
    });
  });

  it('restarts at Day 1 after a missed day (daily reward)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      expect(await claimAt(tx, D0 * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 1, gold: 11 } });
      expect(await claimAt(tx, (D0 + 1) * DAY_MS + 60_000, me)).toMatchObject({ ok: true, value: { day: 2, gold: 11 } });
      // No claim on D0+2; on D0+3 the streak starts again.
      const restarted = await claimAt(tx, (D0 + 3) * DAY_MS + 60_000, me);
      expect(restarted).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(1, (D0 + 4) * DAY_MS) });
      expect(await streak(tx, me.gid)).toEqual([{ day: D0 + 3, streak: 1, receipt: restarted.receiptId }]);
      expect((await ledger(tx, me.gid)).map(row => row.money)).toEqual([11, 11, 11]);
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
      expect(await claimAt(tx, (D0 + 1) * DAY_MS + 4_000, me, x)).toMatchObject({ ok: true, value: { day: 2, gold: 11 } });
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
    expect(results.find(r => r.ok)).toMatchObject({ value: { day: 1, gold: 11, ...NOTHING } });
    expect(await sql`select count(*)::int as n from public.operation_receipts where owner_id=${me.id} and request->>'kind'='claim-daily-reward'`).toEqual([{ n: 1 }]);
    expect(await ledger(sql, me.gid)).toHaveLength(1);
  });

  it('day_7_supplies_join_stacks_then_free_slots: stamina 998 fills to 999 and opens a row of 1, a full health stack (999) leaves a new row of 1, salvage 998 fills to 999 and opens a row of 2 (daily reward, SQL60)', async () => {
    const me = await fighter();
    const day7 = D0 * DAY_MS + 7_200_000;
    await rolledBack(async tx => {
      await streakRow(tx, me, D0 - 1, 6);
      // In item-id order: a listed stamina stack of 3 and a health stack of 4 in a pending build (both passed over), then the
      // stamina 998, the full health 999, a listed salvage 5 (passed over) and the salvage 998.
      const [listedStamina, pendingHealth, stamina, health, listedSalvage, salvage] = Array.from({ length: 6 }, () => randomUUID()).sort();
      const listing = () => ({ kind: 'listing' as const, referenceId: randomUUID() });
      await addStack(tx, me.gid, listedStamina, 'stamina-potion', 3, listing());
      await addStack(tx, me.gid, pendingHealth, 'health-potion', 4);
      await tx`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${pendingHealth},${me.gid},${randomUUID()})`;
      await addStack(tx, me.gid, stamina, 'stamina-potion', 998);
      await addStack(tx, me.gid, health, 'health-potion', 999);
      await addStack(tx, me.gid, listedSalvage, 'salvage', 5, listing());
      await addStack(tx, me.gid, salvage, 'salvage', 998);
      const before = await written(tx, me);
      const result = await claimAt(tx, day7, me);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(7, (D0 + 1) * DAY_MS) });
      // Each item's old stacks as they were or topped up, then one new row (its id is new, so it may sort anywhere).
      for (const [catalogId, stacks, added] of [['stamina-potion', [[listedStamina, 3], [stamina, 999]], 1],
        ['health-potion', [[pendingHealth, 4], [health, 999]], 1], ['salvage', [[listedSalvage, 5], [salvage, 999]], 2]] as const) {
        const rows = await itemsOf(tx, me.gid, catalogId);
        const old = new Map<string, number>(stacks.map(([id, quantity]) => [id, quantity]));
        expect(rows.filter(row => old.has(row.id)).map(row => [row.id, row.quantity]), catalogId).toEqual(stacks);
        const fresh = rows.filter(row => !old.has(row.id));
        expect(fresh, catalogId).toEqual([{ ...grantRow(catalogId, added), id: fresh[0]?.id, ownerId: me.gid, reservation: null }]);
      }
      const after = await written(tx, me);
      expect((after.items as ItemInstance[]).length).toBe((before.items as ItemInstance[]).length + 3);
      expect([after.money - before.money, after.renown - before.renown]).toEqual([0, 10]);
      expect(await ledger(tx, me.gid)).toEqual([{ money: 0, renown: 10, receipt: result.receiptId }]);
    });
  });

  it('day_7_joins_stacks_past_10: a stamina stack of 10 takes both stamina potions (12) and a health stack of 10 the health potion (11), with no new potion row (daily reward, SQL60)', async () => {
    const me = await fighter();
    const day7 = D0 * DAY_MS + 7_200_000;
    await rolledBack(async tx => {
      await streakRow(tx, me, D0 - 1, 6);
      const [stamina, health] = [randomUUID(), randomUUID()];
      await addStack(tx, me.gid, stamina, 'stamina-potion', 10);
      await addStack(tx, me.gid, health, 'health-potion', 10);
      const before = await written(tx, me);
      const result = await claimAt(tx, day7, me);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(7, (D0 + 1) * DAY_MS) });
      expect((await itemsOf(tx, me.gid, 'stamina-potion')).map(row => [row.id, row.quantity])).toEqual([[stamina, 12]]);
      expect((await itemsOf(tx, me.gid, 'health-potion')).map(row => [row.id, row.quantity])).toEqual([[health, 11]]);
      // Only the salvage opens a row.
      expect(((await written(tx, me)).items as ItemInstance[]).length).toBe((before.items as ItemInstance[]).length + 1);
    });
  });

  it('day_7_full_bag_sells_what_does_not_fit: a full bag sells all for 34 gold under v2 and 52 under v1; one free slot takes the stamina potions (daily reward)', async () => {
    const me = await fighter();
    const day7 = D0 * DAY_MS + 7_200_000;
    // 60 items with full stacks of each (passed over): everything sold, in the one daily-reward ledger row.
    for (const [version, salvageValue, sold] of [['v2', 4, 34], ['v1', 10, 52]] as const) {
      await rolledBack(async tx => {
        if (version === 'v2') await activateV2(tx);
        expect(await tx`select private.active_rules_version() as version`).toEqual([{ version }]);
        await streakRow(tx, me, D0 - 1, 6);
        await addStack(tx, me.gid, randomUUID(), 'stamina-potion', 999);
        await addStack(tx, me.gid, randomUUID(), 'health-potion', 999);
        await addStack(tx, me.gid, randomUUID(), 'salvage', 999);
        await fill(tx, me.gid, 60 - await itemCount(tx, me.gid));
        const before = await written(tx, me);
        const result = await claimAt(tx, day7, me);
        expect(result, version).toEqual({ ok: true, receiptId: expect.any(String), value: { ...valueOf(7, (D0 + 1) * DAY_MS),
          staminaPotions: 0, healthPotions: 0, salvage: 0, potionsSoldFor: 2 * 8 + 6, salvageSoldFor: 3 * salvageValue } });
        const after = await written(tx, me);
        expect(after.items, version).toEqual(before.items);
        expect([after.money - before.money, after.renown - before.renown], version).toEqual([sold, 10]);
        expect(await ledger(tx, me.gid), version).toEqual([{ money: sold, renown: 10, receipt: result.receiptId }]);
      });
    }
    // 59 items and none of the supplies under v2: the two stamina potions take the free slot; the health potion (6) and the three
    // salvage (3 × 4) are sold for 18.
    await rolledBack(async tx => {
      await activateV2(tx);
      await streakRow(tx, me, D0 - 1, 6);
      await fill(tx, me.gid, 59 - await itemCount(tx, me.gid));
      const before = await written(tx, me);
      const result = await claimAt(tx, day7, me);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: { ...valueOf(7, (D0 + 1) * DAY_MS),
        staminaPotions: 2, healthPotions: 0, salvage: 0, potionsSoldFor: 6, salvageSoldFor: 12 } });
      const [row] = await itemsOf(tx, me.gid, 'stamina-potion');
      expect(row).toEqual({ ...grantRow('stamina-potion', 2), id: row.id, ownerId: me.gid, reservation: null });
      expect(await itemsOf(tx, me.gid, 'health-potion')).toEqual([]);
      expect(await itemsOf(tx, me.gid, 'salvage')).toEqual([]);
      expect(await itemCount(tx, me.gid)).toBe(60);
      const after = await written(tx, me);
      expect([after.money - before.money, after.renown - before.renown]).toEqual([18, 10]);
      expect(await ledger(tx, me.gid)).toEqual([{ money: 18, renown: 10, receipt: result.receiptId }]);
    });
    // The overflow check counts the largest possible sale (34 under v2) before anything is written, whether or not the bag has room.
    for (const room of [false, true]) {
      await rolledBack(async tx => {
        await activateV2(tx);
        await streakRow(tx, me, D0 - 1, 6);
        if (!room) await fill(tx, me.gid, 60 - await itemCount(tx, me.gid));
        await tx`update public.wallets set money=${String(Number.MAX_SAFE_INTEGER - 33)} where gladiator_id=${me.gid}`;
        const before = await written(tx, me);
        expect(await claimAt(tx, day7, me), `room ${room}`).toEqual({ ok: false, code: 'invalid' });
        expect(await written(tx, me), `room ${room}`).toEqual(before);
        await tx`update public.wallets set money=${String(Number.MAX_SAFE_INTEGER - 34)} where gladiator_id=${me.gid}`;
        expect(await claimAt(tx, day7, me), `room ${room}`).toMatchObject({ ok: true, value: { day: 7, potionsSoldFor: room ? 0 : 22 } });
        expect((await written(tx, me)).money, `room ${room}`).toBe(room ? Number.MAX_SAFE_INTEGER - 34 : Number.MAX_SAFE_INTEGER);
      });
    }
  });

  it('daily_gold_counts_toward_no_title: a level-30 claim leaves the gold-earned measure and the gold counters unchanged (daily reward)', async () => {
    const me = await fighter();
    const at = D0 * DAY_MS + 60_000;
    const measure = async (q: Q) => (await q`select (private.title_measures(${me.gid}::uuid,${at}::bigint)->>'gold-earned')::int as gold`)[0].gold as number;
    const counters = async (q: Q) => (await q`select counter,value::float8 as value from public.title_counters where gladiator_id=${me.gid}
      order by counter`).map(row => ({ ...row }));
    await rolledBack(async tx => {
      await setLevel(tx, me, 30);
      await streakRow(tx, me, D0 - 1, 4);
      const before = { measure: await measure(tx), counters: await counters(tx) };
      const result = await claimAt(tx, at, me);
      expect(result).toMatchObject({ ok: true, value: { day: 5, gold: 80 } });
      expect(await ledger(tx, me.gid)).toEqual([{ money: 80, renown: 0, receipt: result.receiptId }]);
      expect({ measure: await measure(tx), counters: await counters(tx) }).toEqual(before);
      // private.titles_on_ledger's WHEN lists the reasons that count, and daily-reward is not one of them.
      const [{ definition }] = await tx`select pg_get_triggerdef(t.oid) as definition from pg_trigger t
        where t.tgrelid='public.wallet_ledger'::regclass and t.tgname='titles_on_ledger'`;
      expect(definition).toContain('money_delta > 0');
      expect(definition).not.toContain('daily-reward');
    });
  });

  it('place_daily_units places only the three supplies, each unit on an open stack, else a new row up to a full stack while the bag has room (daily reward)', async () => {
    const me = await fighter();
    const place = (q: Q, catalogId: string | null, units: number | null) =>
      q`select private.place_daily_units(${me.gid}::uuid,${catalogId}::text,${units}::integer) as unplaced`.then(rows => rows[0].unplaced as number);
    await rolledBack(async tx => {
      const before = await written(tx, me);
      // Nothing to place writes nothing.
      expect(await place(tx, 'stamina-potion', 0)).toBe(0);
      expect(await written(tx, me)).toEqual(before);
      // Another item, no item, a negative or a missing count: 22023, and nothing is written.
      for (const [catalogId, units] of [['sword:1:common', 1], ['banner', 1], ['Salvage', 1], [null, 1], ['salvage', -1], ['salvage', null]] as const) {
        await expect(tx.savepoint(sp => place(sp as unknown as Q, catalogId, units)), `${catalogId} ${units}`).rejects.toMatchObject({ code: '22023' });
      }
      expect(await written(tx, me)).toEqual(before);
      // A stamina stack of 10 takes all of 6 units (16; a potion stack holds 999 since SQL60), and no row opens.
      const stack = randomUUID();
      await addStack(tx, me.gid, stack, 'stamina-potion', 10);
      expect(await place(tx, 'stamina-potion', 6)).toBe(0);
      expect((await itemsOf(tx, me.gid, 'stamina-potion')).map(row => [row.id, row.quantity])).toEqual([[stack, 16]]);
      // At 997 it takes 2 of 5 units and a new row the other 3.
      await tx`update public.item_instances set item=jsonb_set(item,'{quantity}','997') where id=${stack}`;
      expect(await place(tx, 'stamina-potion', 5)).toBe(0);
      const rows = await itemsOf(tx, me.gid, 'stamina-potion');
      expect(rows.map(row => [row.id === stack, row.quantity]).sort()).toEqual([[false, 3], [true, 999]]);
      // Two free slots and 2,000 salvage: two full stacks of 999, and the 2 left over are answered.
      await fill(tx, me.gid, 58 - await itemCount(tx, me.gid));
      expect(await place(tx, 'salvage', 2000)).toBe(2);
      expect((await itemsOf(tx, me.gid, 'salvage')).map(row => row.quantity)).toEqual([999, 999]);
      expect(await itemCount(tx, me.gid)).toBe(60);
      // A full bag with no open stack places none.
      expect(await place(tx, 'health-potion', 1)).toBe(1);
      expect(await itemsOf(tx, me.gid, 'health-potion')).toEqual([]);
    });
    // Only the service role runs it.
    const fn = 'private.place_daily_units(uuid,text,integer)';
    expect(await sql`select has_function_privilege('anon',${fn},'EXECUTE') as anon, has_function_privilege('authenticated',${fn},'EXECUTE') as authenticated,
      has_function_privilege('service_role',${fn},'EXECUTE') as service`).toEqual([{ anon: false, authenticated: false, service: true }]);
  });

  it('shows the day, a claim and a missed day in the owner read by database time (daily reward)', { timeout: 60_000 }, async () => {
    await awayFromMidnight();
    const today = Math.floor((await dbNow()) / DAY_MS);
    const me = await fighter();
    const read = async () => (await me.state()).dailyReward;
    expect(await read()).toEqual({ day: 1, missed: false, nextDayAtMs: (today + 1) * DAY_MS, claimed: null });
    const claimed = await send(me.token, claim());
    expect(claimed).toMatchObject({ ok: true, value: { day: 1, gold: 11, nextDayAtMs: (today + 1) * DAY_MS } });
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
    expect(first.body).toEqual({ ok: true, receiptId: expect.any(String), value: valueOf(1, (today + 1) * DAY_MS) });
    const state = await me.state();
    expect(state.wallets.money).toBe(money + 11);
    expect(state.dailyReward).toEqual({ day: 1, missed: false, nextDayAtMs: first.body.value.nextDayAtMs, claimed: first.body.value });
    // The same operation replays its receipt; a fresh one the same day is daily-limit (409) and writes nothing.
    expect(directEdge(me.token, command)).toMatchObject({ status: 200, body: first.body });
    expect(directEdge(me.token, claim())).toMatchObject({ status: 409, body: { ok: false, code: 'daily-limit' } });
    expect((await me.state()).wallets.money).toBe(money + 11);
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
    // No client writes the row or calls the claim (or the placement helper) directly (the Edge function is the only way in).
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

  it('ships M50 completed from 58-winter-pass-daily-reward.sql: sections 1-5 verbatim, the CHECK, the restated functions with their ACLs, the view, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, deparses a CHECK, loses the product row or a milestone, loses or
    // misplaces an ACL statement, drops the view, or adds any other statement.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_winter_pass_daily_reward.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_winter_pass_daily_reward\.sql$/);
    // The 50th migration, after M49 (the Christmas skins).
    expect(all[48]).toBe('20261204080601_christmas_skins.sql');
    expect(all[49]).toBe(files[0]);
    const m50 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m50).not.toContain('\r');
    const source = readFileSync(new URL('../../supabase/sql/58-winter-pass-daily-reward.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const header = m50.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull winter_pass_daily_reward --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/58-winter-pass-daily-reward.sql', 'M01-M49']) expect(header, token).toContain(token);

    // SET LOCAL, then the source's sections 1-5 verbatim: the CHECKs as the source writes them, the product row and the two
    // milestones (data, which the generator does not emit), and the three functions outside replay with their ACLs.
    const sections = source.match(/\nbegin;\n\n([^]*?)\n-- BEGIN SQL58 RESTATEMENTS\n/)![1];
    expect(sections.match(/^alter table [^;]*;/gm)).toHaveLength(5);
    expect(sections.match(/^insert into [^;]*;/gm)).toHaveLength(3);
    expect(sections.match(/^create or replace function (\w+\.\w+)/gm)).toEqual(['create or replace function public.season_pass_state',
      'create or replace function public.season_pass_command', 'create or replace function private.place_daily_units']);
    for (const token of ["values('winter-supporter','season-reward')", "'cosmetic',1,'winter-supporter'", "'cosmetic',14,'skin:frostbell-legionary'",
      'revoke all on function private.place_daily_units(uuid,text,integer) from public,anon,authenticated;',
      'grant execute on function private.place_daily_units(uuid,text,integer) to service_role;']) {
      expect(sections, token).toContain(token);
    }
    const set = 'SET local check_function_bodies = off;\n\n';
    const prefix = header + '\n' + set + "-- Completion 2: the source's sections 1-5, verbatim.\n" + sections + '\n';
    expect(m50.startsWith(prefix)).toBe(true);
    const rest = m50.slice(prefix.length);
    const blank = (text: string) => text.replace(/--[^\n]*/g, comment => ' '.repeat(comment.length));
    const block = source.match(/\n-- BEGIN SQL58 RESTATEMENTS\n([^]*?)-- END SQL58 RESTATEMENTS\n/)![1];

    // The block's CHECK as the source writes it, first (only comments before it).
    const check = block.match(/^alter table public\.gladiator_titles drop constraint [^;]*;\nalter table public\.gladiator_titles add constraint [^;]*;\n/m)![0];
    expect(check).toContain("'release','season-pass'))");
    expect(rest.split(check)).toHaveLength(2);
    expect(blank(rest.slice(0, rest.indexOf(check))).trim()).toBe('');
    const afterCheck = rest.slice(rest.indexOf(check) + check.length);
    // The view as the source states it (create or replace keeps its grants), after the functions; then the schema reload, last.
    const view = block.match(/^create or replace view public\.owner_state [^]*?\n {2}\) entitled;\n/m)![0];
    expect(afterCheck.split(view)).toHaveLength(2);
    const viewAt = afterCheck.indexOf(view);
    expect(blank(afterCheck.slice(viewAt + view.length)).trim()).toBe("notify pgrst, 'reload schema';");
    const functionsPart = afterCheck.slice(0, viewAt);
    const code = blank(functionsPart);
    // Between them only functions and their ACL statements start a line: no other statement, view, transaction or data.
    const topLevel = code.replace(/(\$\w*\$)[^]*?\1/g, '$body$');
    for (const line of topLevel.match(/^[A-Za-z].*$/gm)!) {
      expect(line).toMatch(/^(?:CREATE OR REPLACE FUNCTION |revoke all on function |grant execute on function )/);
    }

    // The block's seven functions, each body character for character, in the generated order, and no other.
    const definitions = (text: string) => [...text.matchAll(/^create (?:or replace )?function "?(\w+)"?\."?(\w+)"?\s*\([^]*?\bas\s+(\$\w*\$)([^]*?)\3\s*;/gim)]
      .map(match => ({ name: `${match[1]}.${match[2]}`, body: match[4], start: match.index!, end: match.index! + match[0].length }));
    const expected = Object.fromEntries(definitions(block).map(({ name, body }) => [name, body]));
    const order = ['private.award_titles', 'private.clear_unowned_season_looks', 'private.guard_season_pass', 'private.revoke_entitlement',
      'private.title_rules', 'public.claim_daily_reward', 'public.wear_title'];
    expect(Object.keys(expected).sort()).toEqual([...order].sort());
    const shipped = definitions(functionsPart);
    expect(shipped.map(({ name }) => name)).toEqual(order);
    for (const { name, body } of shipped) expect(body, name).toBe(expected[name]);
    expect(blank(rest).match(/^create (?:or replace )?function /gim)).toHaveLength(7);

    // Each restated function's ACL statements from the source, right after it, revoke first; twelve in all and no other.
    const acls = block.match(/^(?:revoke|grant) [^;]*;/gm)!;
    expect(acls).toHaveLength(12);
    expect(blank(rest).match(/^(?:revoke|grant)\b/gim)).toHaveLength(12);
    shipped.forEach(({ name, end }, i) => {
      const own = acls.filter(statement => statement.includes(` ${name}(`));
      expect(own.length, name).toBeGreaterThan(0);
      expect(code.slice(end, shipped[i + 1]?.start ?? code.length).match(/^(?:revoke|grant) [^;]*;/gm), name).toEqual(own);
    });
  });
});
