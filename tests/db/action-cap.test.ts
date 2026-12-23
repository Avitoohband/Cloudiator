import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, resetIdentity, admin, creation, directEdge } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { RECEIPTED_KINDS } from '../../supabase/functions/_shared/backend/commands.ts';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import type { Appearance } from '../../supabase/functions/_shared/domain/appearance.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';

// The S-01 residual (docs/security/2026-11-16-security-fixes.md, "Open item, durable-write budget"; Avi, 2026-11-17: "Yes, generous
// cap"): at most 1,000 receipted commands per account per game day (floor(private.planning_now_ms() / 14400000)). One BEFORE INSERT
// trigger on public.operation_receipts charges private.command_days for the receipt of a player command (a kind of
// private.receipted_command_kinds(), equal to the Edge function's RECEIPTED_KINDS) and raises SQLSTATE CLCAP over it: the whole
// command rolls back and the Edge function answers 409 `action-limit`. A replay of a stored receipt, a receipt-less command and a
// system receipt are never charged. supabase/sql/34-items.sql, section A1 (plan docs/superpowers/plans/2026-11-17-2.0-items.md, Task 4).
const database = createDatabase(admin);
const SLOT = 4_800_000, GAME_DAY = 14_400_000, CAP = 1000;
const LOOK_A: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
const LOOK_B: Appearance = { body: 'male', hair: 'bald', skin: 4, hairColor: 0, cloth: 7 };
const dbNow = async () => Number((await sql`select private.planning_now_ms() as now`)[0].now);
const gameDay = async () => Math.floor((await dbNow()) / GAME_DAY);
/** The account's action budget row: the game day it counts and how many receipted commands it has used, or null without one. */
const budget = async (ownerId: string) => (await sql`select game_day::float8 as day, used from private.command_days where owner_id=${ownerId}`)
  .map(r => ({ day: r.day as number, used: r.used as number }))[0] ?? null;
/** Operator setup: the account has used `used` receipted commands in game day `day`. */
const spend = (ownerId: string, day: number, used: number) => sql`insert into private.command_days(owner_id,game_day,used) values(${ownerId},${day},${used})
  on conflict (owner_id) do update set game_day=excluded.game_day, used=excluded.used`;
const receiptCount = async (ownerId: string) => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${ownerId}`)[0].n as number;
const receiptOf = async (ownerId: string, operationId: string) =>
  (await sql`select result from public.operation_receipts where owner_id=${ownerId} and operation_id=${operationId}`).map(r => r.result as unknown);
/** Everything a refused command must leave as it was: the wallet, the items, the receipts, the ledger and the free-change budget. */
async function written(ownerId: string, gid: string) {
  const [wallet] = await sql`select money::text, renown::text from public.wallets where gladiator_id=${gid}`;
  const items = (await sql`select id::text, item from public.item_instances where gladiator_id=${gid} order by id`).map(r => ({ ...r }));
  const ledger = (await sql`select receipt_id::text as receipt, money_delta::text as money, reason from public.wallet_ledger where gladiator_id=${gid}
    order by receipt_id`).map(r => ({ ...r }));
  const free = (await sql`select game_day::float8 as day, used from private.free_changes where owner_id=${ownerId}`).map(r => ({ ...r }));
  const [gladiator] = await sql`select appearance from public.gladiators where id=${gid}`;
  return { wallet: { ...wallet }, items, receipts: await receiptCount(ownerId), ledger, free, appearance: gladiator.appearance };
}
/** Operator placement, as tests/db/free-changes.test.ts places a character: processed up to the current slot (no `processing`). */
const caughtUp = (gid: string) => sql`update public.gladiators set processed_slot_index=floor(private.planning_now_ms() / 4800000)::bigint where id=${gid}`;
/** A signed-in account whose gladiator has LOOK_A, 1,000 gold, level 3 (it may buy on the Marketplace) and is caught up. */
async function owner() {
  const signed = await account();
  const created = await database.createGladiator({ userId: signed.id }, { ...creation('Cap ' + randomUUID().slice(0, 8)), appearance: LOOK_A });
  if (!created.ok) throw new Error('creation failed');
  const gid = created.value.gladiatorId as string;
  await sql`update public.wallets set money=1000 where gladiator_id=${gid}`;
  await sql`update public.gladiators set level=3 where id=${gid}`;
  await caughtUp(gid);
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await signed.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state as OwnerState;
  };
  return { ...signed, gid, state };
}
const look = (appearance: Appearance, operationId: string = randomUUID()) => ({ kind: 'change-appearance' as const, operationId, appearance });
const buySword = (): GameCommand => ({ kind: 'buy-shop', operationId: randomUUID(), catalogId: 'sword:1:common', catalogVersion: CATALOG_V1.version, quantity: 1 });

describe('the daily action cap (S-01 residual, SQL34 A1)', () => {
  beforeAll(resetIdentity);
  afterAll(() => sql.end());
  beforeEach(async () => {
    // A case must not straddle a game-day boundary (it starts a new count) or a slot boundary (the world would be behind, so the
    // commands answer processing without a receipt): wait out the last two minutes of the 80-minute slot by the database's clock (a
    // game day is three slots, so it ends with one), as tests/db/free-changes.test.ts does.
    const remaining = SLOT - (await dbNow()) % SLOT;
    if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
  }, 121_000 + 30_000);

  it('lists exactly the receipted command kinds the Edge function serves (action cap)', async () => {
    const [{ kinds }] = await sql`select private.receipted_command_kinds() as kinds`;
    expect(kinds).toEqual([...RECEIPTED_KINDS].sort());
    // 2.0.7 (SQL74): set-pet, report-pet and find-fox are charged like every receipted command.
    for (const kind of ['set-pet', 'report-pet', 'find-fox']) expect(kinds, kind).toContain(kind);
    // The three receipt-less commands are never charged; every other served kind is.
    for (const kind of ['presence', 'read-message', 'see-notifications']) expect(kinds, kind).not.toContain(kind);
  });

  it('accepts the 1,000th receipted command of a game day and refuses the 1,001st with action-limit, writing nothing, through the real Edge path (action cap)', async () => {
    const me = await owner();
    const day = await gameDay();
    // Operator setup: 998 receipted commands already used today (the creation was one of them).
    expect(await budget(me.id)).toEqual({ day, used: 1 });
    await spend(me.id, day, CAP - 2);
    const first = directEdge(me.token, look(LOOK_B));
    expect(first).toMatchObject({ status: 200, body: { ok: true, receiptId: expect.any(String) } });
    expect(await budget(me.id)).toEqual({ day, used: CAP - 1 });
    const thousandth = directEdge(me.token, look(LOOK_A));
    expect(thousandth).toMatchObject({ status: 200, body: { ok: true, receiptId: expect.any(String), value: { appearance: LOOK_A } } });
    expect(await budget(me.id)).toEqual({ day, used: CAP });
    const before = await written(me.id, me.gid);
    expect(before.free).toEqual([{ day, used: 2 }]);
    // The 1,001st: a purchase the shop would sell (gold, level and a free slot are all there) is refused, and nothing is written.
    const purchase = buySword();
    expect(directEdge(me.token, purchase)).toEqual({ status: 409, origin: expect.any(String), body: { ok: false, code: 'action-limit' } });
    expect(await receiptOf(me.id, purchase.operationId)).toEqual([]);
    // A free change at the cap: its free-change charge rolls back with the receipt (the look and both budgets stay).
    const change = look(LOOK_B);
    expect(directEdge(me.token, change)).toEqual({ status: 409, origin: expect.any(String), body: { ok: false, code: 'action-limit' } });
    expect(await receiptOf(me.id, change.operationId)).toEqual([]);
    expect(await written(me.id, me.gid)).toEqual(before);
    expect(await budget(me.id)).toEqual({ day, used: CAP });
    expect(await gameDay(), 'the run crossed a game day').toBe(day);
  });

  it('still answers a replay, presence and read marks, and still writes system receipts, for an account at the cap (action cap)', async () => {
    const seller = await owner(), buyer = await owner();
    const day = await gameDay();
    // Before the cap: the seller lists an axe (operator inventory setup) and changes its look once.
    const axe = randomUUID(), entry = CATALOG_V1.items['axe:1:common'];
    await sql`insert into public.item_instances values(${axe},${seller.gid},${sql.json({ id: axe, ownerId: seller.gid, catalogId: entry.id, catalogVersion: 'v1',
      tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity: 1, origin: 'shop', binding: entry.binding, reservation: null } as never)})`;
    const listed = await database.market({ userId: seller.id }, { kind: 'create-listing', operationId: randomUUID(), itemId: axe, price: 50 });
    expect(listed).toMatchObject({ ok: true });
    const listingId = (listed as { value: { listingId: string } }).value.listingId;
    const earlier = look(LOOK_B), stored = directEdge(seller.token, earlier);
    expect(stored).toMatchObject({ status: 200, body: { ok: true, receiptId: expect.any(String) } });
    await spend(seller.id, day, CAP);
    const atCap = await written(seller.id, seller.gid);
    // A new receipted command is refused...
    expect(directEdge(seller.token, look(LOOK_A))).toMatchObject({ status: 409, body: { ok: false, code: 'action-limit' } });
    // ...but the replay of a stored operation answers its stored result, and the receipt-less commands answer as always.
    expect(directEdge(seller.token, earlier)).toEqual(stored);
    expect(directEdge(seller.token, { kind: 'presence', operationId: randomUUID() })).toMatchObject({ status: 200, body: { ok: true } });
    const [{ id }] = await sql`select private.post_message('patch-notes', 'Cap note', 'A short preview.', '[{"p":"Read at the cap."}]'::jsonb, null) as id`;
    expect(directEdge(seller.token, { kind: 'read-message', operationId: randomUUID(), messageId: Number(id) }))
      .toMatchObject({ status: 200, body: { ok: true, value: { messageId: Number(id) } } });
    expect(directEdge(seller.token, { kind: 'see-notifications', operationId: randomUUID(), upToMs: await dbNow() }))
      .toMatchObject({ status: 200, body: { ok: true, value: { seenMs: expect.any(Number) } } });
    expect(await written(seller.id, seller.gid)).toEqual(atCap);
    // Another account buys the capped account's listing: the buyer's purchase is charged to the buyer, the seller's market-sale receipt
    // (a system receipt) is written and charges nothing.
    const buyerBefore = await budget(buyer.id);
    const bought = await database.market({ userId: buyer.id }, { kind: 'buy-listing', operationId: randomUUID(), listingId });
    expect(bought).toMatchObject({ ok: true, value: { listingId, itemId: axe, price: 50 } });
    expect((await sql`select count(*)::int as n from public.operation_receipts where owner_id=${seller.id} and request->>'kind'='market-sale'
      and request->>'listingId'=${listingId}`)[0].n).toBe(1);
    expect(await budget(buyer.id)).toEqual({ day, used: buyerBefore!.used + 1 });
    // A settlement's receipt (another system receipt, written here by the operator as the settlement writes it) is written too.
    const activityId = randomUUID();
    await sql`insert into public.operation_receipts(owner_id,operation_id,receipt_id,gladiator_id,request,request_digest,result)
      values(${seller.id},${randomUUID()},${randomUUID()},${seller.gid},${sql.json({ kind: 'activity-settlement', activityId } as never)},
        sha256(convert_to(${activityId},'UTF8')),'{"ok":true}')`;
    expect((await sql`select count(*)::int as n from public.operation_receipts where owner_id=${seller.id} and request->>'activityId'=${activityId}`)[0].n).toBe(1);
    expect(await budget(seller.id)).toEqual({ day, used: CAP });
    expect(await gameDay(), 'the run crossed a game day').toBe(day);
  });

  it('counts receipted refusals and starts again at 1 on the next game day (action cap)', async () => {
    const me = await owner();
    const day = await gameDay();
    expect(await budget(me.id)).toEqual({ day, used: 1 });
    // An edit-schedule with a stale version is a receipted refusal (conflict): it counts.
    const stale = { kind: 'edit-schedule' as const, operationId: randomUUID(), expectedVersion: 99, phase: 'morning' as const, choice: { kind: 'rest' as const } };
    expect(await database.plan({ userId: me.id }, stale)).toEqual({ ok: false, code: 'conflict' });
    expect(await receiptOf(me.id, stale.operationId)).toEqual([{ ok: false, code: 'conflict' }]);
    expect(await budget(me.id)).toEqual({ day, used: 2 });
    // A refusal that writes no receipt does not (the world behind: processing).
    await sql`update public.gladiators set processed_slot_index=floor(private.planning_now_ms() / 4800000)::bigint - 1 where id=${me.gid}`;
    expect(await database.plan({ userId: me.id }, { ...stale, operationId: randomUUID() })).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    expect(await budget(me.id)).toEqual({ day, used: 2 });
    await caughtUp(me.gid);
    // At the cap, then the next game day (operator setup: the row moves back one day): the next command passes and counts 1.
    await spend(me.id, day, CAP);
    const refused = look(LOOK_B);
    expect(await database.changeAppearance({ userId: me.id }, refused)).toEqual({ ok: false, code: 'action-limit' });
    await sql`update private.command_days set game_day=game_day-1 where owner_id=${me.id}`;
    // The refused operation wrote nothing, so the same operation applies now.
    const applied = await database.changeAppearance({ userId: me.id }, refused);
    expect(applied).toEqual({ ok: true, receiptId: expect.any(String), value: { appearance: LOOK_B, receivedAtMs: expect.any(Number) } });
    expect(await receiptOf(me.id, refused.operationId)).toEqual([applied]);
    expect(await budget(me.id)).toEqual({ day, used: 1 });
    expect(await gameDay(), 'the run crossed a game day').toBe(day);
  });
});
