import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, resetIdentity, admin, creation, directEdge } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import type { Appearance } from '../../supabase/functions/_shared/domain/appearance.ts';

// S-01 (docs/security/2026-11-15-static-review.md; plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Tasks 1-2): the
// free changes (wear-title, change-appearance, set-tournament-opt-in) wrote a permanent receipt even when nothing changed, and
// had no budget beyond the per-minute command limit. Avi's decision of 2026-11-16: a change that changes nothing answers
// success without a receipt (and is not counted), and the three share one per-account budget of 200 changes per game day
// (floor(private.planning_now_ms() / 14400000), private.free_changes); over it `daily-limit` and nothing written. A replay of an
// existing receipt still answers from the receipt. supabase/sql/32-security-fixes.sql, section S-01.
const database = createDatabase(admin);
const SLOT = 4_800_000, GAME_DAY = 14_400_000;
const LOOK_A: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
const LOOK_B: Appearance = { body: 'male', hair: 'bald', skin: 4, hairColor: 0, cloth: 7 };
const receipts = async (ownerId: string) => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${ownerId}`)[0].n as number;
const receiptOf = async (ownerId: string, operationId: string) =>
  (await sql`select result from public.operation_receipts where owner_id=${ownerId} and operation_id=${operationId}`).map(r => r.result as unknown);
const stored = async (gid: string) => (await sql`select appearance, worn_title, tournament_opt_in from public.gladiators where id=${gid}`)[0] as
  { appearance: Appearance; worn_title: string | null; tournament_opt_in: boolean };
const dbNow = async () => Number((await sql`select private.planning_now_ms() as now`)[0].now);
const gameDay = async () => Math.floor((await dbNow()) / GAME_DAY);
/** The account's budget row: the game day it counts and how many changes it has used, or null without one. */
const budget = async (ownerId: string) => (await sql`select game_day::float8 as day, used from private.free_changes where owner_id=${ownerId}`)
  .map(r => ({ day: r.day as number, used: r.used as number }))[0] ?? null;
/** Operator placement, as tests/db/arena.test.ts places a character: processed up to the current slot (the opt-in is not `processing`). */
const caughtUp = (gid: string) => sql`update public.gladiators set processed_slot_index=floor(private.planning_now_ms() / 4800000)::bigint where id=${gid}`;
/** A signed-in account whose gladiator has LOOK_A, wears no title and is caught up with the current slot. */
async function owner() {
  const signed = await account();
  const created = await database.createGladiator({ userId: signed.id }, { ...creation('Free ' + randomUUID().slice(0, 8)), appearance: LOOK_A });
  if (!created.ok) throw new Error('creation failed');
  const gid = created.value.gladiatorId as string;
  await caughtUp(gid);
  return { ...signed, gid };
}
/** Operator setup, as tests/db/titles.test.ts gives one: the gladiator earns Tiro (10 trainings; the award puts it on), then wears none. */
async function earnTiro(gid: string) {
  const [{ at }] = await sql`select created_at_ms::float8 as at from public.gladiators where id=${gid}`;
  await sql`select private.set_title_count(${gid}, 'trainings', 10)`;
  await sql`select private.award_titles(${gid}, ${(at as number) + 1000}, null, 'result', null)`;
  await sql`update public.gladiators set worn_title=null where id=${gid}`;
}
const look = (appearance: unknown, operationId: string = randomUUID()) => ({ kind: 'change-appearance', operationId, appearance });
const wear = (titleId: unknown, operationId: string = randomUUID()) => ({ kind: 'wear-title', operationId, titleId });
const optIn = (enabled: unknown, operationId: string = randomUUID()) => ({ kind: 'set-tournament-opt-in', operationId, enabled });
const FUNCTIONS: Record<string, string> = { 'change-appearance': 'change_appearance', 'wear-title': 'wear_title', 'set-tournament-opt-in': 'set_tournament_opt_in' };
/** The backend's call (service_role), as the Edge function makes it. */
async function send(actorId: string, command: { kind: string; operationId: string }) {
  const { data, error } = await admin.rpc(FUNCTIONS[command.kind], { actor_id: actorId, operation_id: command.operationId, input: { command } });
  expect(error).toBeNull();
  return data as Record<string, unknown>;
}

describe('free changes (S-01)', () => {
  beforeAll(resetIdentity);
  afterAll(() => sql.end());
  beforeEach(async () => {
    // A case must not straddle a game-day boundary (it starts a new budget) or a slot boundary (the opt-in would answer processing): wait
    // out the last two minutes of the 80-minute slot by the database's clock (a game day is three slots, so it ends with one).
    const remaining = SLOT - (await dbNow()) % SLOT;
    if (remaining < 120_000) await new Promise(resolve => setTimeout(resolve, remaining + 1_000));
  }, 121_000 + 30_000);

  it('writes no receipt for a free change that changes nothing, through the real Edge path (S-01)', async () => {
    const me = await owner();
    const before = await stored(me.gid);
    expect(before).toEqual({ appearance: LOOK_A, worn_title: null, tournament_opt_in: false });
    const baseline = await receipts(me.id);
    const noOps = [wear(null), wear(null), look(before.appearance), optIn(before.tournament_opt_in)];
    for (const command of noOps) {
      const answer = directEdge(me.token, command);
      expect(answer, JSON.stringify(command)).toMatchObject({ status: 200, body: { ok: true } });
      // Today's value, with no receipt id: there is no receipt.
      expect(answer.body, JSON.stringify(command)).not.toHaveProperty('receiptId');
    }
    expect(await stored(me.gid)).toEqual(before);
    expect(await receipts(me.id)).toBe(baseline);
    // Not counted either: the account has no budget row.
    expect(await budget(me.id)).toBeNull();
  });

  it('accepts at most 200 free changes in a game day, then daily-limit with nothing written (S-01)', async () => {
    const me = await owner();
    const baseline = await receipts(me.id), day = await gameDay();
    // The 1st change is to LOOK_B, the 200th back to LOOK_A: each of the 200 changes the look.
    for (let index = 1; index <= 200; index++) {
      const answer = await send(me.id, look(index % 2 === 1 ? LOOK_B : LOOK_A));
      expect(answer, `change ${index}`).toMatchObject({ ok: true, receiptId: expect.any(String) });
    }
    const over = look(LOOK_B), refused = await send(me.id, over);
    // A run that crosses a game-day boundary proves nothing about the budget (the hook above makes one unlikely).
    expect(await gameDay(), 'the run crossed a game day').toBe(day);
    expect(refused, 'change 201').toEqual({ ok: false, code: 'daily-limit' });
    expect((await stored(me.gid)).appearance).toEqual(LOOK_A);
    expect(await receipts(me.id)).toBe(baseline + 200);
    expect(await receiptOf(me.id, over.operationId)).toEqual([]);
    expect(await budget(me.id)).toEqual({ day, used: 200 });
  }, 60_000);

  it('counts only real changes: the 200th passes, the 201st is daily-limit, a replay and a no-op still answer, and the next game day starts again (S-01)', async () => {
    const me = await owner();
    await earnTiro(me.gid);
    const day = await gameDay();
    // Operator setup: 198 changes already used today.
    await sql`insert into private.free_changes(owner_id,game_day,used) values(${me.id},${day},198)`;
    const baseline = await receipts(me.id);
    expect(await send(me.id, look(LOOK_B))).toMatchObject({ ok: true, value: { appearance: LOOK_B } });
    expect(await budget(me.id)).toEqual({ day, used: 199 });
    const last = look(LOOK_A), lastAnswer = await send(me.id, last);
    expect(lastAnswer).toEqual({ ok: true, receiptId: expect.any(String), value: { appearance: LOOK_A, receivedAtMs: expect.any(Number) } });
    expect(await budget(me.id)).toEqual({ day, used: 200 });
    // The 201st change of any of the three kinds (one shared budget) is daily-limit: nothing changes and nothing is written.
    const refusals = [look(LOOK_B), wear('tiro'), optIn(true)];
    for (const command of refusals) expect(await send(me.id, command), command.kind).toEqual({ ok: false, code: 'daily-limit' });
    expect(await stored(me.gid)).toEqual({ appearance: LOOK_A, worn_title: null, tournament_opt_in: false });
    expect(await budget(me.id)).toEqual({ day, used: 200 });
    expect(await receipts(me.id)).toBe(baseline + 2);
    // The replay of the 200th (same operation and body) answers its stored result.
    expect(await send(me.id, last)).toEqual(lastAnswer);
    // A choice of what the gladiator already has still answers ok, with today's value and no receipt.
    const noOps = [look(LOOK_A), wear(null), optIn(false)];
    const answers = [];
    for (const command of noOps) answers.push(await send(me.id, command));
    expect(answers).toEqual([{ ok: true, value: { appearance: LOOK_A, receivedAtMs: expect.any(Number) } },
      { ok: true, value: { titleId: null, receivedAtMs: expect.any(Number) } }, { ok: true, value: { enabled: false, receivedAtMs: expect.any(Number) } }]);
    expect(await receipts(me.id)).toBe(baseline + 2);
    expect(await budget(me.id)).toEqual({ day, used: 200 });
    // The next game day (operator setup: the row moves back one day) starts again at 1. A refused operation wrote no receipt, so it
    // applies now.
    await sql`update private.free_changes set game_day=game_day-1 where owner_id=${me.id}`;
    const retried = await send(me.id, refusals[1]);
    expect(retried).toEqual({ ok: true, receiptId: expect.any(String), value: { titleId: 'tiro', receivedAtMs: expect.any(Number) } });
    expect((await stored(me.gid)).worn_title).toBe('tiro');
    expect(await budget(me.id)).toEqual({ day, used: 1 });
    expect(await receiptOf(me.id, refusals[1].operationId)).toEqual([retried]);
    expect(await gameDay(), 'the run crossed a game day').toBe(day);
  });

  it('re-evaluates a retried no-op operation: no conflict, and it applies when another change came between (S-01, accepted)', async () => {
    const me = await owner();
    await earnTiro(me.gid);
    // X: no title while none is worn changes nothing, so it answers ok and keeps no receipt.
    const x = wear(null);
    expect(await send(me.id, x)).toEqual({ ok: true, value: { titleId: null, receivedAtMs: expect.any(Number) } });
    expect(await receiptOf(me.id, x.operationId)).toEqual([]);
    // Y wears the earned title.
    expect(await send(me.id, wear('tiro'))).toMatchObject({ ok: true, receiptId: expect.any(String), value: { titleId: 'tiro' } });
    expect((await stored(me.gid)).worn_title).toBe('tiro');
    // X again: it holds no receipt, so it is a new decision (never conflict) and now takes the title off, with a receipt.
    const applied = await send(me.id, x);
    expect(applied).toEqual({ ok: true, receiptId: expect.any(String), value: { titleId: null, receivedAtMs: expect.any(Number) } });
    expect((await stored(me.gid)).worn_title).toBeNull();
    expect(await receiptOf(me.id, x.operationId)).toEqual([applied]);
    // Z wears the title again; X once more replays its receipt and puts nothing back.
    expect(await send(me.id, wear('tiro'))).toMatchObject({ ok: true, value: { titleId: 'tiro' } });
    expect(await send(me.id, x)).toEqual(applied);
    expect((await stored(me.gid)).worn_title).toBe('tiro');
    expect(await budget(me.id)).toMatchObject({ used: 3 });
  });

  it('charges nothing for a refusal (S-01)', async () => {
    const me = await owner(), stranger = await account();
    expect(await send(me.id, look(LOOK_B))).toMatchObject({ ok: true });
    const counted = await budget(me.id), baseline = await receipts(me.id);
    expect(counted).toMatchObject({ used: 1 });
    // An unheld title, an invalid look, an account without a gladiator and an opt-in while the world is behind.
    expect(await send(me.id, wear('croesus'))).toEqual({ ok: false, code: 'invalid' });
    expect(await send(me.id, look({ ...LOOK_A, skin: 5 }))).toEqual({ ok: false, code: 'invalid' });
    expect(await send(stranger.id, look(LOOK_A))).toEqual({ ok: false, code: 'not-found' });
    await sql`update public.gladiators set processed_slot_index=floor(private.planning_now_ms() / 4800000)::bigint - 1 where id=${me.gid}`;
    expect(await send(me.id, optIn(true))).toEqual({ ok: false, code: 'processing', retryAfterMs: 1000 });
    expect(await budget(me.id)).toEqual(counted);
    expect(await budget(stranger.id)).toBeNull();
    expect(await receipts(me.id)).toBe(baseline);
    expect(await receipts(stranger.id)).toBe(0);
    expect(await stored(me.gid)).toEqual({ appearance: LOOK_B, worn_title: null, tournament_opt_in: false });
  });
});
