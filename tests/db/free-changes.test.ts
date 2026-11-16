import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { sql, account, resetIdentity, admin, creation, directEdge } from '../fixtures/db.ts';
import { createDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import type { Appearance } from '../../supabase/functions/_shared/domain/appearance.ts';

// S-01 (docs/security/2026-11-15-static-review.md; plan docs/superpowers/plans/2026-11-16-security-fixes-2.0.md, Tasks 1-2): the
// free changes (wear-title, change-appearance, set-tournament-opt-in) write a permanent receipt even when nothing changes, and
// have no budget beyond the per-minute command limit. Avi's decision of 2026-11-16: a change that changes nothing answers
// success without a receipt, and the three share one per-account budget of 200 changes per game day
// (floor(private.planning_now_ms() / 14400000)); over it `daily-limit` and nothing written.
const database = createDatabase(admin);
const LOOK_A: Appearance = { body: 'female', hair: 'ponytail', skin: 3, hairColor: 5, cloth: 11 };
const LOOK_B: Appearance = { body: 'male', hair: 'bald', skin: 4, hairColor: 0, cloth: 7 };
const receipts = async (ownerId: string) => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${ownerId}`)[0].n as number;
const stored = async (gid: string) => (await sql`select appearance, worn_title, tournament_opt_in from public.gladiators where id=${gid}`)[0] as
  { appearance: Appearance; worn_title: string | null; tournament_opt_in: boolean };
const gameDay = async () => Number((await sql`select floor(private.planning_now_ms() / 14400000)::bigint as day`)[0].day);
/** A signed-in account whose gladiator has LOOK_A and is caught up with the current slot (so the opt-in is not `processing`). */
async function owner() {
  const signed = await account();
  const created = await database.createGladiator({ userId: signed.id }, { ...creation('Free ' + randomUUID().slice(0, 8)), appearance: LOOK_A });
  if (!created.ok) throw new Error('creation failed');
  const gid = created.value.gladiatorId as string;
  // Operator placement, as tests/db/arena.test.ts places a character: processed up to the current slot.
  await sql`update public.gladiators set processed_slot_index=floor(private.planning_now_ms() / 4800000)::bigint where id=${gid}`;
  return { ...signed, gid };
}

describe('free changes (S-01)', () => {
  beforeAll(resetIdentity);
  afterAll(() => sql.end());

  // S-01 RED (runtime check 2026-11-16): becomes it in Task 2.
  it.fails('writes no receipt for a free change that changes nothing, through the real Edge path (S-01)', async () => {
    const me = await owner();
    const before = await stored(me.gid);
    expect(before).toEqual({ appearance: LOOK_A, worn_title: null, tournament_opt_in: false });
    const baseline = await receipts(me.id);
    const noOps = [
      { kind: 'wear-title', operationId: randomUUID(), titleId: null },
      { kind: 'wear-title', operationId: randomUUID(), titleId: null },
      { kind: 'change-appearance', operationId: randomUUID(), appearance: before.appearance },
      { kind: 'set-tournament-opt-in', operationId: randomUUID(), enabled: before.tournament_opt_in },
    ];
    for (const command of noOps) {
      const answer = directEdge(me.token, command);
      expect(answer, JSON.stringify(command)).toMatchObject({ status: 200, body: { ok: true } });
    }
    expect(await stored(me.gid)).toEqual(before);
    expect(await receipts(me.id)).toBe(baseline);
  });

  // S-01 RED (runtime check 2026-11-16): becomes it in Task 2.
  it.fails('accepts at most 200 free changes in a game day, then daily-limit with nothing written (S-01)', async () => {
    const me = await owner();
    const baseline = await receipts(me.id), day = await gameDay();
    const change = (index: number) => {
      const operationId = randomUUID();
      return admin.rpc('change_appearance', { actor_id: me.id, operation_id: operationId,
        input: { command: { kind: 'change-appearance', operationId, appearance: index % 2 === 1 ? LOOK_B : LOOK_A } } });
    };
    // The 1st change is to LOOK_B, the 200th back to LOOK_A: each of the 200 changes the look.
    for (let index = 1; index <= 200; index++) {
      const { data, error } = await change(index);
      expect(error).toBeNull();
      expect(data, `change ${index}`).toMatchObject({ ok: true });
    }
    const { data: over, error } = await change(201);
    // A run that crosses a game-day boundary proves nothing about the budget.
    expect(await gameDay(), 'the run crossed a game day').toBe(day);
    expect(error).toBeNull();
    expect(over, 'change 201').toEqual({ ok: false, code: 'daily-limit' });
    expect((await stored(me.gid)).appearance).toEqual(LOOK_A);
    expect(await receipts(me.id)).toBe(baseline + 200);
  }, 60_000);
});
