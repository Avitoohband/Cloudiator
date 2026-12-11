import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import type { Sql, TransactionSql } from 'postgres';
import { sql, resetIdentity } from '../fixtures/db.ts';
import { advance, completePreparations, coordinatorLease, fighter, resetWorld, rpc, runBoundary, TRAINING, type Choices } from '../fixtures/boundary.ts';
import { prepareActivity } from '../../supabase/functions/_shared/backend/jobs.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import type { PreparationInput } from '../../supabase/functions/_shared/domain/types.ts';
import type { ItemInstance } from '../../supabase/functions/_shared/contracts/reads.ts';

// Patch 2.0.3, the Potions place (supabase/sql/68-potions-place.sql, M59). With gladiators.auto_stamina_potions on, the cutoff
// (private.boundary_snapshot) drinks the fewest stamina potions (1, else 2) that let an activity run that would otherwise rest for
// stamina, within the game day's 2 and the unreserved units, before the frozen snapshot; phase 6 then finds the stamina enough.
// Rest reasons other than stamina come from the helper phase 6 uses, so they drink nothing. v1 costs: Training 20, Arena 25.
const ROLLBACK = new Error('rollback-only');
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await expect(sql.begin(async tx => { await run(tx); throw ROLLBACK; })).rejects.toBe(ROLLBACK);
}
const orderedIds = (n: number) => Array.from({ length: n }, () => randomUUID()).sort();
async function addStamina(q: Sql, gid: string, quantity: number, id: string = randomUUID(), reservation: ItemInstance['reservation'] = null) {
  const entry = CATALOG_V1.potions['stamina-potion'];
  const value = { id, ownerId: gid, catalogId: 'stamina-potion', catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats,
    quantity, origin: 'shop', binding: entry.binding, reservation };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
  return id;
}
const units = async (gid: string, q: Sql = sql) => (await q`select id::text, (item->>'quantity')::int as quantity from public.item_instances
  where gladiator_id=${gid} and item->>'catalogId'='stamina-potion' order by id`).map(row => ({ id: row.id as string, quantity: row.quantity as number }));
const dayRow = async (gid: string, q: Sql = sql) => (await q`select game_day::int as day, drunk::int as drunk from public.stamina_potion_days
  where gladiator_id=${gid}`).map(row => ({ ...row }));
const activityAt = async (gid: string, slot: number, q: Sql = sql) => (await q`select a.resolved_kind as kind, a.fallback, a.stamina_potions_drunk::int as drunk,
  (s.snapshot->'starting'->'stamina'->>'current')::int as frozen from public.activities a join private.activity_snapshots s on s.activity_id=a.id
  where a.gladiator_id=${gid} and a.slot_index=${slot}`)[0];
const staminaOf = async (gid: string, q: Sql = sql) => (await q`select stamina_current::int as s from public.gladiators where id=${gid}`)[0].s as number;
const setAuto = (gid: string, on = true) => sql`update public.gladiators set auto_stamina_potions=${on} where id=${gid}`;
const drinkFn = async (q: Sql, gid: string, target: number, cost: number, stamina: number, maximum = 100) =>
  (await q`select private.boundary_stamina_drink(${gid}::uuid,${target}::bigint,${cost}::bigint,${stamina}::bigint,${maximum}::bigint) as n`)[0].n as number;

async function runSlot(slot: number) {
  const token = await coordinatorLease();
  expect(await advance(slot, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
  await completePreparations();
  return token;
}

beforeEach(() => resetWorld(299));
afterAll(async () => {
  await resetWorld(null);
  await resetIdentity();
});

describe('the switch at the cutoff', () => {
  it('drinks one stamina potion when the activity would rest for stamina, and the activity runs', async () => {
    const owner = await fighter({ firstSlot: 300, stamina: 5, schedule: TRAINING });
    await addStamina(sql, owner.gid, 3);
    await setAuto(owner.gid);
    const token = await runSlot(300);
    expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete' });
    expect(await activityAt(owner.gid, 300)).toEqual({ kind: 'training', fallback: false, drunk: 1, frozen: 35 });
    // The debit reads the stamina after the drink: 5 + 30 − 20.
    expect(await staminaOf(owner.gid)).toBe(15);
    expect((await units(owner.gid)).map(row => row.quantity)).toEqual([2]);
    expect(await dayRow(owner.gid)).toEqual([{ day: 100, drunk: 1 }]);
    expect((await owner.state()).staminaPotions).toMatchObject({ drunkToday: expect.any(Number) });
  });

  it('rests as today with the switch off, and drinks nothing when the stamina is enough', async () => {
    const off = await fighter({ firstSlot: 300, stamina: 5, schedule: TRAINING });
    const fit = await fighter({ firstSlot: 300, stamina: 50, schedule: TRAINING });
    for (const owner of [off, fit]) await addStamina(sql, owner.gid, 3);
    await setAuto(fit.gid);
    const token = await runSlot(300);
    expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete' });
    expect(await activityAt(off.gid, 300)).toEqual({ kind: 'rest', fallback: true, drunk: 0, frozen: 5 });
    expect(await activityAt(fit.gid, 300)).toEqual({ kind: 'training', fallback: false, drunk: 0, frozen: 50 });
    for (const owner of [off, fit]) {
      expect((await units(owner.gid)).map(row => row.quantity)).toEqual([3]);
      expect(await dayRow(owner.gid)).toEqual([]);
    }
  });

  it('drinks nothing for a Training past its daily limit (v3), which rests for that reason', async () => {
    // Slot 302 is an evening: its two earlier Trainings that game day make the third one a Rest under v3's limit.
    await resetWorld(301);
    const owner = await fighter({ firstSlot: 302, stamina: 5, schedule: TRAINING });
    await addStamina(sql, owner.gid, 3);
    await setAuto(owner.gid);
    await runSlot(302);
    await rollback(async tx => {
      await tx`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
      await tx`update private.boundaries set rules_version='v3' where slot_index=302`;
      await tx`alter table private.jobs disable trigger guard_job`;
      for (const job of await tx`select id,input from private.jobs where kind='prepare' and slot_index=302 and status='completed'`) {
        const input = { ...(job.input as PreparationInput), rulesVersion: 'v3', trainingActivitiesEarlierInDay: 2 };
        await tx`update private.jobs set rules_version='v3',input=${tx.json(input as never)},
          result=${tx.json(prepareActivity(input, RULES_V3) as never)} where id=${job.id}`;
      }
      await tx`alter table private.jobs enable trigger guard_job`;
      await tx`select private.boundary_snapshot(302)`;
      await tx`select private.boundary_check_stamina(302)`;
      expect(await activityAt(owner.gid, 302, tx)).toEqual({ kind: 'rest', fallback: false, drunk: 0, frozen: 5 });
      expect((await units(owner.gid, tx)).map(row => row.quantity)).toEqual([3]);
      expect(await staminaOf(owner.gid, tx)).toBe(5);
    });
  });

  it('freezes the stamina after the drink for an Arena evening, so its checks and pairing see it', async () => {
    const ARENA: Choices = { morning: { kind: 'rest' }, afternoon: { kind: 'rest' }, evening: { kind: 'arena' } };
    await resetWorld(301);
    const owner = await fighter({ firstSlot: 302, stamina: 0, schedule: ARENA });
    await addStamina(sql, owner.gid, 1);
    await setAuto(owner.gid);
    const token = await coordinatorLease();
    expect(await advance(302, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    await rollback(async tx => {
      await tx`select private.boundary_snapshot(302)`;
      await tx`select private.boundary_check_stamina(302)`;
      expect(await activityAt(owner.gid, 302, tx)).toEqual({ kind: 'arena', fallback: false, drunk: 1, frozen: 30 });
      expect(await units(owner.gid, tx)).toEqual([]);
    });
  });
});

describe('private.boundary_stamina_drink', () => {
  it('drinks the fewest potions within the allowance and the free units', async () => {
    const owner = await fighter({ firstSlot: 300 });
    const [first, second, listed] = orderedIds(3);
    await addStamina(sql, owner.gid, 1, first);
    await addStamina(sql, owner.gid, 1, second);
    await addStamina(sql, owner.gid, 5, listed, { kind: 'listing', referenceId: randomUUID() });
    await rollback(async tx => {
      // Needs 2 (5 + 30 < 50 <= 5 + 60): both single stacks go, the listed stack stays.
      expect(await drinkFn(tx, owner.gid, 300, 50, 5)).toBe(2);
      expect(await units(owner.gid, tx)).toEqual([{ id: listed, quantity: 5 }]);
      expect(await staminaOf(owner.gid, tx)).toBe(65);
      expect(await dayRow(owner.gid, tx)).toEqual([{ day: 100, drunk: 2 }]);
      // The day's two are drunk: nothing more that day, whatever is held.
      await addStamina(tx, owner.gid, 4);
      expect(await drinkFn(tx, owner.gid, 301, 40, 10)).toBe(0);
      // The next game day starts its own count.
      expect(await drinkFn(tx, owner.gid, 303, 40, 10)).toBe(1);
      expect(await dayRow(owner.gid, tx)).toEqual([{ day: 101, drunk: 1 }]);
    });
    await rollback(async tx => {
      // Never above the maximum, never for a cost the stamina covers, never for one no drink can reach.
      expect(await drinkFn(tx, owner.gid, 300, 20, 20)).toBe(0);
      expect(await drinkFn(tx, owner.gid, 300, 120, 10)).toBe(0);
      expect(await drinkFn(tx, owner.gid, 300, 100, 10)).toBe(0);
      expect(await dayRow(owner.gid, tx)).toEqual([]);
      // One drunk today by hand leaves one: a cost needing two drinks none, a cost needing one drinks it.
      await tx`insert into public.stamina_potion_days(gladiator_id,game_day,drunk) values(${owner.gid},100,1)`;
      expect(await drinkFn(tx, owner.gid, 300, 50, 5)).toBe(0);
      expect(await drinkFn(tx, owner.gid, 300, 30, 5)).toBe(1);
      expect(await dayRow(owner.gid, tx)).toEqual([{ day: 100, drunk: 2 }]);
    });
    await rollback(async tx => {
      // A row dated after the slot's game day (catch-up) counts as that day's, and keeps its later day.
      await tx`insert into public.stamina_potion_days(gladiator_id,game_day,drunk) values(${owner.gid},101,1)`;
      expect(await drinkFn(tx, owner.gid, 300, 30, 5)).toBe(1);
      expect(await dayRow(owner.gid, tx)).toEqual([{ day: 101, drunk: 2 }]);
      // Only reserved units left: none drunk.
      await tx`delete from public.stamina_potion_days where gladiator_id=${owner.gid}`;
      await tx`delete from public.item_instances where id=${second}`;
      expect(await drinkFn(tx, owner.gid, 300, 30, 5)).toBe(0);
    });
  });
});

describe('the setting', () => {
  it('is set by set_auto_stamina_potions as the tournament opt-in is, and read as autoStaminaPotions', async () => {
    const owner = await fighter({ firstSlot: 300 });
    await sql`update public.gladiators set processed_slot_index=(floor(extract(epoch from statement_timestamp())*1000)::bigint/4800000) where id=${owner.gid}`;
    const command = (enabled: unknown, operationId = randomUUID()) => ({ kind: 'set-auto-stamina-potions', operationId, enabled });
    const send = (body: Record<string, unknown>) => rpc('set_auto_stamina_potions', { actor_id: owner.id, operation_id: body.operationId, input: { command: body } });
    expect((await owner.state()).autoStaminaPotions).toBe(false);
    const on = command(true);
    const first = await send(on);
    expect(first).toMatchObject({ ok: true, receiptId: expect.any(String), value: { enabled: true } });
    expect((await owner.state()).autoStaminaPotions).toBe(true);
    // The same operation replays its stored result; the same value again changes nothing and writes no receipt.
    expect(await send(on)).toEqual(first);
    const again = await send(command(true));
    expect(again).toMatchObject({ ok: true, value: { enabled: true } });
    expect(again).not.toHaveProperty('receiptId');
    expect(await send(command('yes'))).toEqual({ ok: false, code: 'invalid' });
    expect(await send({ ...command(false), extra: 1 })).toEqual({ ok: false, code: 'invalid' });
    expect(await send(command(false))).toMatchObject({ ok: true, value: { enabled: false } });
    expect((await owner.state()).autoStaminaPotions).toBe(false);
    // While the world is behind, a change waits for catch-up.
    await sql`update public.gladiators set processed_slot_index=0 where id=${owner.gid}`;
    expect(await send(command(true))).toMatchObject({ ok: false, code: 'processing' });
  });
});

// Final review (plan Task 1 Step 1's remaining cases): what the drink never takes, the bot guard, the Arena debit after a drink, and
// the rest reasons the drink follows through the shared helper.
describe('what the drink never takes', () => {
  it('leaves units held by a pending build and drinks from a free stack instead', async () => {
    const owner = await fighter({ firstSlot: 300 });
    const [held, free] = orderedIds(2);
    await addStamina(sql, owner.gid, 2, held);
    await rollback(async tx => {
      await tx`insert into public.pending_build_items(item_id,gladiator_id,operation_id) values(${held},${owner.gid},${randomUUID()})`;
      expect(await drinkFn(tx, owner.gid, 300, 30, 5)).toBe(0);
      expect(await units(owner.gid, tx)).toEqual([{ id: held, quantity: 2 }]);
      await addStamina(tx, owner.gid, 1, free);
      expect(await drinkFn(tx, owner.gid, 300, 30, 5)).toBe(1);
      expect(await units(owner.gid, tx)).toEqual([{ id: held, quantity: 2 }]);
    });
  });

  it('drinks nothing for a gladiator on bot duty, even with the switch on', async () => {
    const owner = await fighter({ firstSlot: 300, stamina: 5, schedule: TRAINING });
    await addStamina(sql, owner.gid, 3);
    await setAuto(owner.gid);
    await runSlot(300);
    await rollback(async tx => {
      const [bot] = await tx`select e.key, e.value->>'role' as role from jsonb_each(private.bot_catalog()) e
        where not exists(select 1 from private.bots b where b.member_key=e.key) order by e.key limit 1`;
      await tx`insert into private.bots(member_key,team,gladiator_id,role,active) values(${bot.key},'ludus-nimbus',${owner.gid},${bot.role},true)`;
      await tx`insert into private.bot_slot_duty(slot_index,gladiator_id,directive,role) values(300,${owner.gid},'training',${bot.role})`;
      await tx`select private.boundary_snapshot(300)`;
      expect(await activityAt(owner.gid, 300, tx)).toMatchObject({ drunk: 0, frozen: 5 });
      expect((await units(owner.gid, tx)).map(row => row.quantity)).toEqual([3]);
      expect(await dayRow(owner.gid, tx)).toEqual([]);
    });
  });
});

describe('the Arena after a drink', () => {
  it('runs the Arena and debits its cost from the stamina after the drink, as for a gladiator who had it', async () => {
    const ARENA_MORNING: Choices = { morning: { kind: 'arena' }, afternoon: { kind: 'rest' }, evening: { kind: 'rest' } };
    const tired = await fighter({ firstSlot: 300, stamina: 10, schedule: ARENA_MORNING });
    const rested = await fighter({ firstSlot: 300, stamina: 40, schedule: ARENA_MORNING });
    await addStamina(sql, tired.gid, 1);
    await setAuto(tired.gid);
    expect(await runBoundary(300)).toMatchObject({ phase: 9, status: 'complete' });
    const arena = async (gid: string) => ({ ...(await sql`select resolved_kind as kind, fallback, stamina_debit::int as debit,
      stamina_potions_drunk::int as drunk from public.activities where gladiator_id=${gid} and slot_index=300`)[0] });
    expect(await arena(tired.gid)).toEqual({ kind: 'arena', fallback: false, debit: 25, drunk: 1 });
    expect(await arena(rested.gid)).toEqual({ kind: 'arena', fallback: false, debit: 25, drunk: 0 });
    // 10 + 30 − 25, the same as 40 − 25.
    expect(await staminaOf(tired.gid)).toBe(await staminaOf(rested.gid));
    expect(await units(tired.gid)).toEqual([]);
  });
});

describe('the rest reasons the drink follows', () => {
  it('names no cost for a locked hard mode, an unready raid or an under-level dungeon, so the cutoff drinks nothing for them', async () => {
    // The cutoff drinks only for a row with no rest reason, not Rest, and a cost above the stamina (boundary_snapshot, SQL68).
    const owner = await fighter({ firstSlot: 300 });
    const helper = async (req: object, snap: object) => (await sql`select kind, rest_reason as reason, cost::int as cost
      from private.boundary_rest_and_cost(${sql.json(req as never)},${sql.json(snap as never)},'v4',false,${owner.gid}::uuid,300)`)
      .map(row => ({ ...row }));
    const snap = { starting: { level: 30 }, costs: { dungeon: 40, raid: 50 }, hardModeEligible: false };
    expect(await helper({ kind: 'dungeon', dungeonId: 'wolf-den', difficulty: 'hard' }, snap))
      .toEqual([{ kind: 'dungeon', reason: 'hard-locked', cost: null }]);
    expect(await helper({ kind: 'raid', segment: 1, content: 'cinder-aerie', mode: 'standard' }, snap))
      .toEqual([{ kind: 'raid', reason: null, cost: null }]);
    expect(await helper({ kind: 'dungeon', dungeonId: 'troll-hall' }, { ...snap, starting: { level: 11 } }))
      .toEqual([{ kind: 'dungeon', reason: null, cost: null }]);
    // With what they lacked, they cost: that is when the cutoff drinks.
    expect(await helper({ kind: 'dungeon', dungeonId: 'troll-hall' }, { ...snap, starting: { level: 12 } }))
      .toEqual([{ kind: 'dungeon', reason: null, cost: 40 }]);
    expect(await helper({ kind: 'dungeon', dungeonId: 'wolf-den', difficulty: 'hard' }, { ...snap, hardModeEligible: true }))
      .toEqual([{ kind: 'dungeon', reason: null, cost: 40 }]);
  });
});

describe('the M59 migration', () => {
  it('ships M59 generated by db pull and completed verbatim from 68-potions-place.sql, then the reload', () => {
    // Would catch: a migration that drifts from the tested source, drops and re-creates owner_state (its grants), loses an ACL, adds
    // any other statement, or loses its place after M58.
    const dir = new URL('../../supabase/migrations/', import.meta.url);
    const all = readdirSync(dir).filter(name => name.endsWith('.sql')).sort();
    const files = all.filter(name => name.endsWith('_potions_place.sql'));
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{14}_potions_place\.sql$/);
    expect(all[57]).toBe('20261211122512_bug_notices.sql');
    expect(all[58]).toBe(files[0]);
    const m59 = readFileSync(new URL(files[0], dir), 'utf8');
    expect(m59).not.toContain('\r');
    const header = m59.match(/^(?:--[^\n]*\n)+/)?.[0] ?? '';
    for (const token of ['Supabase CLI 2.120.0', 'db pull potions_place --local --schema public,private --diff-engine pg-delta --yes',
      'supabase/sql/68-potions-place.sql', 'M01-M58']) expect(header, token).toContain(token);
    const source = readFileSync(new URL('../../supabase/sql/68-potions-place.sql', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    const sections = source.match(/\nbegin;\n\n(alter table public\.gladiators add column [^]*?\n-- END SQL68 RESTATEMENTS\n)\nnotify pgrst, 'reload schema';\ncommit;\n$/)![1];
    for (const token of ['create or replace view public.owner_state with (security_invoker=true) as',
      'grant execute on function public.set_auto_stamina_potions(uuid,uuid,jsonb) to service_role;',
      'grant execute on function private.boundary_stamina_drink(uuid,bigint,bigint,bigint,bigint) to service_role;']) expect(sections, token).toContain(token);
    expect(m59).not.toMatch(/drop view/i);
    expect(m59.slice(header.length)).toBe("\nSET local check_function_bodies = off;\n\n"
      + "-- Completion 2: 68-potions-place.sql's sections 1-7, verbatim.\n" + sections
      + "\n-- Completion 3.\nnotify pgrst, 'reload schema';\n");
  });
});
