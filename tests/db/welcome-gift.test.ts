import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

// Patch 2.0.3 welcome gift (supabase/sql/64-welcome-gift.sql, M56; Avi, 2026-12-09: "release ASAP the starter bundle, which
// includes potions and things to start with the game for new players"). Every gladiator created at or after 2026-12-09 00:00 UTC
// (created_at_ms >= 1,796,774,400,000) claims once: 3 health potions, 3 stamina potions and 100 gold. public.claim_welcome_gift is
// the command claim-welcome-gift, {kind, operationId}; the potions are placed as the daily reward's supplies are
// (private.place_daily_units: open stacks by item id, then new rows), but a claim that would leave any unit unplaced is refused as
// inventory-full before anything is written. A refusal writes nothing. public.welcome_gift_state answers the caller's own gladiator:
// ready, claimed or none.
type Outcome = { ok: boolean; code?: string; receiptId?: string; retryAfterMs?: number; value?: unknown };
type Potion = 'stamina-potion' | 'health-potion';
const START_MS = 1_796_774_400_000;
const SLOT = 4_800_000;
/** A fixed planning time inside a slot, after the start: the claim's clock in the rolled-back cases. */
const AT = Date.UTC(2027, 0, 4) + 7_200_000;
const GIFT = { healthPotions: 3, staminaPotions: 3, gold: 100 };
const database = createDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const gift = (operationId: string = randomUUID()) => ({ kind: 'claim-welcome-gift' as const, operationId });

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

/** In the rollback-only transaction: the planning clock at `ms` and the gladiator caught up to that slot (or `slot`). */
async function setClock(tx: TransactionSql, ms: number, gid: string, slot = Math.floor(ms / SLOT)) {
  await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker set search_path='' as 'select ${ms}::bigint'`);
  await tx`update public.gladiators set processed_slot_index=${slot} where id=${gid}`;
}
/** The backend's call (as the operator, in the same transaction or connection). */
async function call(q: Q, owner: string | null, operationId: string | null, command: unknown = gift(operationId ?? undefined)) {
  const [{ result }] = await q`select public.claim_welcome_gift(${owner},${operationId},${q.json({ command } as never)}) as result`;
  return result as Outcome;
}
/** Sets the clock at AT and claims as `f`'s owner. */
async function claimAt(tx: TransactionSql, f: Fighter, operationId: string = randomUUID(), command?: unknown) {
  await setClock(tx, AT, f.gid);
  return call(tx, f.id, operationId, command ?? gift(operationId));
}
/** What a claim may change: the gladiator's receipts, wallet, ledger, items and gift row. */
async function written(q: Q, f: Fighter) {
  const [row] = await q`select (select count(*) from public.operation_receipts where owner_id=${f.id})::int as receipts,
    (select money::text from public.wallets where gladiator_id=${f.gid}) as money,
    (select count(*) from public.wallet_ledger where gladiator_id=${f.gid})::int as ledger,
    (select coalesce(jsonb_agg(item order by id),'[]'::jsonb) from public.item_instances where gladiator_id=${f.gid}) as items,
    (select to_jsonb(w) from public.welcome_gifts w where w.gladiator_id=${f.gid}) as gift`;
  return { receipts: row.receipts as number, money: Number(row.money), ledger: row.ledger as number, items: row.items, gift: row.gift };
}
const itemsOf = async (q: Q, gid: string, catalogId: Potion) => (await q`select item from public.item_instances where gladiator_id=${gid}
  and item->>'catalogId'=${catalogId} order by id`).map(r => r.item as ItemInstance);
const itemCount = async (q: Q, gid: string) => Number((await q`select count(*)::int as n from public.item_instances where gladiator_id=${gid}`)[0].n);
const capacity = async (q: Q, gid: string) => Number((await q`select private.bag_capacity(${gid}::uuid)::int as n`)[0].n);
const grantRow = (catalogId: Potion, quantity: number) => planInventoryGrant([], [{ catalogId, catalogVersion: 'v1', quantity, origin: 'shop' }],
  CATALOG_V1).retained[0];
/** Operator setup: a potion stack of `quantity` with `id` (and an optional reservation), as the shop leaves one. */
async function addStack(q: Q, gid: string, id: string, catalogId: Potion, quantity: number, reservation: ItemInstance['reservation'] = null) {
  await q`insert into public.item_instances values(${id},${gid},${q.json({ ...grantRow(catalogId, quantity), id, ownerId: gid, reservation } as never)})`;
}
/** Operator setup: `count` plain swords. */
async function fill(q: Q, gid: string, count: number) {
  const entry = CATALOG_V1.items['sword:1:common'];
  const template = { catalogId: entry.id, catalogVersion: 'v1', tier: 1, rarity: 'common', stats: entry.stats, quantity: 1, origin: 'shop', binding: 'tradable', reservation: null };
  await q`insert into public.item_instances(id,gladiator_id,item) select x.id,${gid},${q.json(template as never)}::jsonb||jsonb_build_object('id',x.id,'ownerId',${gid}::text)
    from (select gen_random_uuid() as id from generate_series(1,${count})) x`;
}
const units = async (q: Q, gid: string, catalogId: Potion) => (await itemsOf(q, gid, catalogId)).reduce((sum, item) => sum + item.quantity, 0);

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

beforeEach(resetIdentity);
afterAll(() => sql.end());
beforeAll(async () => {
  // The real-time cases (concurrency, the handler) answer processing across a slot boundary; do not start in a slot's last two minutes.
  const remaining = SLOT - ((await dbNow()) % SLOT);
  if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
}, 121_000 + 30_000);

describe('welcome gift', () => {
  it('claims once: 3 health and 3 stamina potions, +100 gold, one receipt, one welcome-gift ledger row and one gift row (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const before = await written(tx, me);
      const healthBefore = await units(tx, me.gid, 'health-potion'), staminaBefore = await units(tx, me.gid, 'stamina-potion');
      const result = await claimAt(tx, me);
      expect(result).toEqual({ ok: true, receiptId: expect.any(String), value: GIFT });
      const after = await written(tx, me);
      expect(after.receipts).toBe(before.receipts + 1);
      expect(after.money).toBe(before.money + 100);
      expect(after.ledger).toBe(before.ledger + 1);
      expect(await units(tx, me.gid, 'health-potion')).toBe(healthBefore + 3);
      expect(await units(tx, me.gid, 'stamina-potion')).toBe(staminaBefore + 3);
      expect((await tx`select money_delta::int as money, renown_delta::int as renown, receipt_id::text as receipt from public.wallet_ledger
        where gladiator_id=${me.gid} and reason='welcome-gift'`).map(r => ({ ...r }))).toEqual([{ money: 100, renown: 0, receipt: result.receiptId }]);
      expect(after.gift).toEqual({ gladiator_id: me.gid, claimed_at_ms: AT, receipt_id: result.receiptId });
      // New potion rows have the shape a shop purchase leaves.
      for (const catalogId of ['health-potion', 'stamina-potion'] as const) {
        for (const row of await itemsOf(tx, me.gid, catalogId)) {
          expect(row).toEqual({ ...grantRow(catalogId, row.quantity), id: row.id, ownerId: me.gid, reservation: null });
        }
      }
    });
  });

  it('refuses a second claim as redeemed and writes nothing (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      expect((await claimAt(tx, me)).ok).toBe(true);
      const before = await written(tx, me);
      expect(await claimAt(tx, me)).toEqual({ ok: false, code: 'redeemed' });
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('replays the same operation and refuses another body under it as conflict (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      const operationId = randomUUID();
      const first = await claimAt(tx, me, operationId);
      expect(first.ok).toBe(true);
      const before = await written(tx, me);
      expect(await claimAt(tx, me, operationId)).toEqual(first);
      expect(await claimAt(tx, me, operationId, { ...gift(operationId), extra: 1 })).toEqual({ ok: false, code: 'conflict' });
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('refuses a gladiator created before 2026-12-09 as disabled and accepts one created exactly at the start (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`update public.gladiators set created_at_ms=${START_MS - 1} where id=${me.gid}`;
      const before = await written(tx, me);
      expect(await claimAt(tx, me)).toEqual({ ok: false, code: 'disabled' });
      expect(await written(tx, me)).toEqual(before);
      await tx`update public.gladiators set created_at_ms=${START_MS} where id=${me.gid}`;
      expect((await claimAt(tx, me)).ok).toBe(true);
    });
  });

  it('tops up open potion stacks first, passing over listed and pending stacks (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`delete from public.item_instances where gladiator_id=${me.gid} and item->>'catalogId' in ('health-potion','stamina-potion')`;
      const [listed, pending, open] = Array.from({ length: 3 }, () => randomUUID()).sort();
      await addStack(tx, me.gid, listed, 'health-potion', 4, { kind: 'listing', referenceId: randomUUID() });
      await addStack(tx, me.gid, pending, 'health-potion', 5);
      await tx`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${pending},${me.gid},${randomUUID()})`;
      await addStack(tx, me.gid, open, 'health-potion', 10);
      expect((await claimAt(tx, me)).ok).toBe(true);
      expect((await itemsOf(tx, me.gid, 'health-potion')).map(i => [i.id, i.quantity])).toEqual([[listed, 4], [pending, 5], [open, 13]]);
      // No open stamina stack: one new row of 3.
      expect((await itemsOf(tx, me.gid, 'stamina-potion')).map(i => i.quantity)).toEqual([3]);
    });
  });

  it('opens a new row beside a listed or pending stack instead of topping it up (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`delete from public.item_instances where gladiator_id=${me.gid} and item->>'catalogId' in ('health-potion','stamina-potion')`;
      const listed = randomUUID(), pending = randomUUID();
      await addStack(tx, me.gid, listed, 'stamina-potion', 2, { kind: 'listing', referenceId: randomUUID() });
      await addStack(tx, me.gid, pending, 'health-potion', 2);
      await tx`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${pending},${me.gid},${randomUUID()})`;
      expect((await claimAt(tx, me)).ok).toBe(true);
      for (const [catalogId, kept] of [['stamina-potion', listed], ['health-potion', pending]] as const) {
        const rows = await itemsOf(tx, me.gid, catalogId);
        expect(rows.find(r => r.id === kept)?.quantity, catalogId).toBe(2);
        expect(rows.filter(r => r.id !== kept).map(r => r.quantity), catalogId).toEqual([3]);
      }
    });
  });

  it('refuses inventory-full when two new rows are needed and one slot is free, writing nothing (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`delete from public.item_instances where gladiator_id=${me.gid} and item->>'catalogId' in ('health-potion','stamina-potion')`;
      await fill(tx, me.gid, (await capacity(tx, me.gid)) - 1 - await itemCount(tx, me.gid));
      const before = await written(tx, me);
      expect(await claimAt(tx, me)).toEqual({ ok: false, code: 'inventory-full' });
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('refuses inventory-full when an open stack has room for only 2 and the bag is full (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`delete from public.item_instances where gladiator_id=${me.gid} and item->>'catalogId' in ('health-potion','stamina-potion')`;
      await addStack(tx, me.gid, randomUUID(), 'health-potion', 997);
      await addStack(tx, me.gid, randomUUID(), 'stamina-potion', 10);
      await fill(tx, me.gid, (await capacity(tx, me.gid)) - await itemCount(tx, me.gid));
      const before = await written(tx, me);
      expect(await claimAt(tx, me)).toEqual({ ok: false, code: 'inventory-full' });
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('claims with a full bag when both kinds have open stacks (welcome gift)', async () => {
    const me = await fighter();
    await rolledBack(async tx => {
      await tx`delete from public.item_instances where gladiator_id=${me.gid} and item->>'catalogId' in ('health-potion','stamina-potion')`;
      await addStack(tx, me.gid, randomUUID(), 'health-potion', 996);
      await addStack(tx, me.gid, randomUUID(), 'stamina-potion', 1);
      await fill(tx, me.gid, (await capacity(tx, me.gid)) - await itemCount(tx, me.gid));
      expect((await claimAt(tx, me)).ok).toBe(true);
      expect((await itemsOf(tx, me.gid, 'health-potion')).map(i => i.quantity)).toEqual([999]);
      expect((await itemsOf(tx, me.gid, 'stamina-potion')).map(i => i.quantity)).toEqual([4]);
    });
  });

  it('two concurrent claims for one account: one succeeds, the other answers redeemed (welcome gift)', async () => {
    const me = await fighter();
    const claimOnce = () => sql.begin(async tx => call(tx, me.id, randomUUID()));
    const results = await Promise.all([claimOnce(), claimOnce()]);
    expect(results.map(r => r.ok ? 'ok' : r.code).sort()).toEqual(['ok', 'redeemed']);
    expect(Number((await sql`select count(*)::int as n from public.welcome_gifts where gladiator_id=${me.gid}`)[0].n)).toBe(1);
    expect(Number((await sql`select count(*)::int as n from public.wallet_ledger where gladiator_id=${me.gid} and reason='welcome-gift'`)[0].n)).toBe(1);
  });

  it('answers processing while the world is behind, not-found without a gladiator, invalid for another shape and unauthenticated without an actor (welcome gift)', async () => {
    const me = await fighter();
    const stranger = await account();
    await rolledBack(async tx => {
      await setClock(tx, AT, me.gid, Math.floor(AT / SLOT) - 1);
      const before = await written(tx, me);
      expect(await call(tx, me.id, randomUUID())).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
      expect(await written(tx, me)).toEqual(before);
      await setClock(tx, AT, me.gid);
      expect(await call(tx, stranger.id, randomUUID())).toEqual({ ok: false, code: 'not-found' });
      expect(await call(tx, null, randomUUID())).toEqual({ ok: false, code: 'unauthenticated' });
      expect(await call(tx, me.id, null)).toEqual({ ok: false, code: 'invalid' });
      const op = randomUUID();
      for (const command of [{ ...gift(op), extra: true }, { kind: 'claim-daily-reward', operationId: op }, { kind: 'claim-welcome-gift', operationId: randomUUID() }, 'gift']) {
        expect(await call(tx, me.id, op, command), JSON.stringify(command)).toEqual({ ok: false, code: 'invalid' });
      }
      expect(await written(tx, me)).toEqual(before);
    });
  });

  it('claims through the game-command handler and answers redeemed the second time (welcome gift)', async () => {
    const me = await fighter();
    expect(await send(me.token, gift())).toEqual({ ok: true, receiptId: expect.any(String), value: GIFT });
    expect(await send(me.token, gift())).toEqual({ ok: false, code: 'redeemed' });
  });

  it('welcome_gift_state: ready for a new gladiator, claimed after a claim, none before the start; another account and visitors read no row (welcome gift)', async () => {
    const me = await fighter();
    const other = await fighter();
    const state = async (client = me.client) => {
      const { data, error } = await client.from('welcome_gift_state').select('gladiator_id,status');
      expect(error).toBeNull();
      return data;
    };
    expect(await state()).toEqual([{ gladiator_id: me.gid, status: 'ready' }]);
    expect(await state(other.client)).toEqual([{ gladiator_id: other.gid, status: 'ready' }]);
    const visitor = await anonymous.from('welcome_gift_state').select('gladiator_id');
    expect(visitor.data ?? []).toEqual([]);
    // At the real time: a new gladiator is caught up to its creation slot (beforeAll keeps clear of a slot's end).
    expect((await call(sql, me.id, randomUUID())).ok).toBe(true);
    expect(await state()).toEqual([{ gladiator_id: me.gid, status: 'claimed' }]);
    expect(await state(other.client)).toEqual([{ gladiator_id: other.gid, status: 'ready' }]);
    await sql`update public.gladiators set created_at_ms=${START_MS - 1} where id=${other.gid}`;
    expect(await state(other.client)).toEqual([{ gladiator_id: other.gid, status: 'none' }]);
    await sql`update public.gladiators set created_at_ms=${START_MS} where id=${other.gid}`;
    expect(await state(other.client)).toEqual([{ gladiator_id: other.gid, status: 'ready' }]);
  });
});

describe('M56 (the welcome gift and two ad codes)', () => {
  it('ships M56 generated by db pull and completed verbatim from 64-welcome-gift.sql, the ad codes included, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, loses an ACL or the ad codes (data the diff cannot see), adds any
    // other statement, or loses its place after M55.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_welcome_gift.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_welcome_gift\.sql$/);
    expect(all[54]).toBe('20261209100203_ad_links.sql');
    expect(all[55]).toBe(files[0]);
    const m56 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m56).not.toContain('\r');
    const header = m56.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull welcome_gift --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/64-welcome-gift.sql', 'M01-M55', 'meta-ad-01', 'google-games-01']) expect(header, token).toContain(token);
    const source = readFileSync(new URL('../../supabase/sql/64-welcome-gift.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const sections = source.match(/\nbegin;\n\n(-- 1\. Who has claimed\.\n[^]*?\n)\n-- The Data API learns[^\n]*\nnotify pgrst, 'reload schema';\n\ncommit;\n$/)![1];
    expect(sections).toContain("insert into private.signup_source_codes(code) values\n  ('meta-ad-01'),('google-games-01')\non conflict (code) do nothing;");
    expect(m56.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n-- Completion 2: the source's sections 1-5, verbatim.\n"
      + sections + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
  });
});

