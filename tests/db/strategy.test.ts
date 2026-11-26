import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { advance, claim, completePreparations, coordinatorLease, fighter, resetWorld, rpc, SLOT } from '../fixtures/boundary.ts';
import { anonymous, sql } from '../fixtures/db.ts';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { PartyAttack, PartyBattleLog } from '../../supabase/functions/_shared/contracts/events.ts';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import { prepareBuild } from '../../supabase/functions/_shared/backend/database.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import type { DungeonGroupingInput, DungeonGroupingResult } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import type { DungeonRunInput, DungeonRunPlan } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { JobLease, PreparationResult } from '../../supabase/functions/_shared/domain/types.ts';

const TARGET = 301;
const REST = { kind: 'rest' } as const;
const DUNGEON = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const invalid = { ok: false, code: 'invalid' };
const conflict = { ok: false, code: 'conflict' };
type Owner = Awaited<ReturnType<typeof fighter>>;
type QueueBuild = Extract<GameCommand, { kind: 'queue-build' }>;
type QueueReply = { ok: true; receiptId: string; value: { build: OwnerState['currentBuild']; effectiveSlotIndex: number } }
  | { ok: false; code: string };

const retainV3 = () => sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
const complete = (job: JobLease, result: unknown) => rpc('complete_job', { job_id: job.id, lease_token: job.token, result });
const setRollout = (slot: number | null) => sql`update private.coordinator set dungeon_targeting_from_slot=${slot} where singleton`;
const stateIn = async (q: TransactionSql, owner: Owner): Promise<OwnerState> =>
  (await q`select state from public.owner_state where owner_id=${owner.id}`)[0].state;

/** Freeze time within a rollback-only transaction, as in the schedule cutoff tests. */
async function useClock(q: TransactionSql, nowMs: number) {
  await q.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker
    set search_path='' as 'select ${nowMs}::bigint'`);
}

const rollbackOnly = new Error('strategy test fixture rollback');
async function rollback(run: (q: TransactionSql) => Promise<void>) {
  await sql.begin(async q => { await run(q); throw rollbackOnly; })
    .catch(error => { if (error !== rollbackOnly) throw error; });
}

function queue(state: OwnerState, change: Record<string, unknown> = {}) {
  return { kind: 'queue-build' as const, operationId: randomUUID(), expectedVersion: state.buildVersion,
    classId: state.currentBuild.classId, stance: state.currentBuild.stance, allocation: state.currentBuild.allocations,
    equipment: state.currentBuild.equipment, ...change };
}

async function save(q: TransactionSql, owner: Owner, state: OwnerState, command: ReturnType<typeof queue> & Record<string, unknown>): Promise<QueueReply> {
  const prepared = prepareBuild(command as QueueBuild, state);
  expect(prepared).not.toBeNull();
  return (await q`select public.queue_build(${owner.id},${command.operationId},${q.json({ command, prepared } as never)}) as reply`)[0].reply;
}

beforeEach(async () => {
  await resetWorld(TARGET - 1);
  await retainV3();
  await sql.begin(async q => {
    await q`update private.rules_versions set active=false where active`;
    await q`update private.rules_versions set active=true where version='v3'`;
  });
});
afterEach(async () => {
  // The same cases also run RED against the pre-strategy schema.
  const [{ installed }] = await sql`select to_jsonb(c) ? 'dungeon_targeting_from_slot' as installed from private.coordinator c where singleton`;
  if (installed) await setRollout(null);
});
afterAll(async () => { await resetWorld(null); await retainV3(); await sql.end(); });

describe('strategy queue and cutoffs', () => {
  it('keeps the pending or current preference when older gear clients omit it, and accepts an explicit reset', async () => {
    const owner = await fighter({ firstSlot: TARGET });
    await rollback(async q => {
      await useClock(q, TARGET * SLOT - 1);
      await q`update private.coordinator set dungeon_targeting_from_slot=${TARGET} where singleton`;
      const initial = await stateIn(q, owner);
      expect(initial.currentBuild).not.toHaveProperty('targetPriority');
      expect(await save(q, owner, initial, queue(initial, { targetPriority: 'hardest-hitter' })))
        .toMatchObject({ ok: true, value: { build: { targetPriority: 'hardest-hitter' }, effectiveSlotIndex: TARGET } });
      const pending = await stateIn(q, owner);
      expect(pending.pendingBuild?.build).toMatchObject({ targetPriority: 'hardest-hitter' });
      expect(await save(q, owner, pending, queue(pending, { stance: 'offensive' })))
        .toMatchObject({ ok: true, value: { build: { targetPriority: 'hardest-hitter', stance: 'offensive' } } });
      expect((await q`select private.apply_pending_build(${owner.gid},${TARGET - 1}) as applied`)[0].applied).toBe(false);
      expect((await q`select private.apply_pending_build(${owner.gid},${TARGET}) as applied`)[0].applied).toBe(true);
      const applied = await stateIn(q, owner);
      expect(applied).toMatchObject({ currentBuild: { targetPriority: 'hardest-hitter' }, pendingBuild: null });
      expect(await save(q, owner, applied, queue(applied, { stance: 'defensive' })))
        .toMatchObject({ ok: true, value: { build: { targetPriority: 'hardest-hitter', stance: 'defensive' } } });
      const revised = await stateIn(q, owner);
      expect(await save(q, owner, revised, queue(revised, { targetPriority: 'lowest-health' })))
        .toMatchObject({ ok: true, value: { build: { targetPriority: 'lowest-health' } } });
      expect((await stateIn(q, owner)).pendingBuild?.build).toMatchObject({ targetPriority: 'lowest-health' });
    });
  });

  it('replays the original receipt and refuses another preference under its id or a stale build version', async () => {
    const owner = await fighter({ firstSlot: TARGET });
    await rollback(async q => {
      await useClock(q, TARGET * SLOT - 1);
      await q`update private.coordinator set dungeon_targeting_from_slot=${TARGET} where singleton`;
      const before = await stateIn(q, owner);
      const command = queue(before, { targetPriority: 'fastest-attacker' });
      const first = await save(q, owner, before, command);
      expect(first).toMatchObject({ ok: true, receiptId: expect.any(String), value: { build: { targetPriority: 'fastest-attacker' } } });
      const after = await stateIn(q, owner);
      expect(await save(q, owner, before, command)).toEqual(first);
      expect(await save(q, owner, after, { ...command, targetPriority: 'hardest-hitter' })).toEqual(conflict);
      expect(await save(q, owner, before, queue(before, { targetPriority: 'hardest-hitter' }))).toEqual(conflict);
      expect(await q`select count(*)::int as n from public.operation_receipts where operation_id=${command.operationId}`).toEqual([{ n: 1 }]);
      expect((await stateIn(q, owner)).pendingBuild).toEqual(after.pendingBuild);
    });
  });

  it('validates explicit choices, hides the feature before rollout, and keeps legacy saves working', async () => {
    const owner = await fighter({ firstSlot: TARGET });
    expect(await owner.state()).not.toHaveProperty('dungeonTargetingAvailable');
    await rollback(async q => {
      await useClock(q, TARGET * SLOT - 1);
      const before = await stateIn(q, owner);
      expect(await save(q, owner, before, queue(before, { targetPriority: 'hardest-hitter' })))
        .toEqual({ ok: false, code: 'unavailable' });
      const legacy = await save(q, owner, before, queue(before, { stance: 'offensive' }));
      expect(legacy).toMatchObject({ ok: true, value: { build: { stance: 'offensive' } } });
      if (!legacy.ok) throw Error(legacy.code);
      expect(legacy.value.build).not.toHaveProperty('targetPriority');
      await q`update private.coordinator set dungeon_targeting_from_slot=${TARGET} where singleton`;
      const after = await stateIn(q, owner);
      expect(after).toMatchObject({ dungeonTargetingAvailable: true });
      for (const targetPriority of ['unknown', null, true, 1, ['lowest-health'], { priority: 'fastest-attacker' }]) {
        expect(await save(q, owner, after, queue(after, { targetPriority })), JSON.stringify(targetPriority)).toEqual(invalid);
      }
      expect((await stateIn(q, owner)).pendingBuild).toEqual(after.pendingBuild);
    });
  });

  it('projects availability through the signed-in owner view for the next eligible slot', async () => {
    const owner = await fighter({ firstSlot: TARGET });
    const revision = async () => (await sql`select revision::float8 from public.world_revision_state where singleton`)[0].revision as number;
    const before = await revision();
    expect(await owner.state()).not.toHaveProperty('dungeonTargetingAvailable');
    await setRollout(TARGET + 1);
    expect(await revision()).toBe(before + 1);
    expect(await owner.state()).not.toHaveProperty('dungeonTargetingAvailable');
    await setRollout(TARGET + 1);
    expect(await revision()).toBe(before + 1);
    await setRollout(TARGET);
    expect(await revision()).toBe(before + 2);
    expect(await owner.state()).toMatchObject({ dungeonTargetingAvailable: true });
    await setRollout(null);
    expect(await revision()).toBe(before + 3);
    expect(await owner.state()).not.toHaveProperty('dungeonTargetingAvailable');
  });

  it.each([-1, 0, 1])('queues only for the boundary strictly after the received time (%i ms from cutoff)', async offset => {
    const owner = await fighter({ firstSlot: TARGET });
    await rollback(async q => {
      await useClock(q, TARGET * SLOT + offset);
      await q`update private.coordinator set dungeon_targeting_from_slot=${TARGET} where singleton`;
      if (offset >= 0) await q`update public.gladiators set processed_slot_index=${TARGET} where id=${owner.gid}`;
      const state = await stateIn(q, owner);
      expect(await save(q, owner, state, queue(state, { targetPriority: 'hardest-hitter' })))
        .toMatchObject({ ok: true, value: { build: { targetPriority: 'hardest-hitter' }, effectiveSlotIndex: offset < 0 ? TARGET : TARGET + 1 } });
    });
  });
});

/** The tier-10 weapon reliably reaches the Stalker, which uniquely leads on both alternate priorities. */
async function dungeonEntrant(targetPriority?: 'hardest-hitter') {
  const owner = await fighter({ firstSlot: TARGET, stamina: 100, schedule: { morning: REST, afternoon: DUNGEON, evening: REST } });
  await sql.begin(async q => {
    const entry = CATALOG_V1.items['sword:10:common'], id = randomUUID();
    const item = { id, ownerId: owner.gid, catalogId: entry.id, catalogVersion: CATALOG_V1.version, tier: entry.tier,
      rarity: entry.rarity, stats: entry.stats, quantity: 1, origin: 'shop', binding: entry.binding,
      reservation: { kind: 'equipment', referenceId: owner.gid } };
    const allocations = { strength: 10, agility: 10, vitality: 10, endurance: 10, precision: 10 };
    await q`insert into public.item_instances(id,gladiator_id,item) values(${id},${owner.gid},${q.json(item as never)})`;
    await q`update public.gladiators set level=10,earned_points=50,unspent_points=0 where id=${owner.gid}`;
    await q`update public.builds set current_build=jsonb_set(current_build,'{equipment,weapon}',to_jsonb(${id}::text))
        || ${q.json({ allocations, ...(targetPriority ? { targetPriority } : {}) })}
      where gladiator_id=${owner.gid}`;
  });
  return owner;
}

async function claimGrouping(token: string) {
  await completePreparations();
  expect(await advance(TARGET, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
  const [grouping] = await claim('pair');
  expect(grouping).toMatchObject({ kind: 'pair', rulesVersion: 'v3', snapshot: { kind: 'dungeon-grouping', dungeonId: DUNGEON.dungeonId } });
  const grouped = await DEFAULT_EXECUTORS.v3.pair!(grouping) as DungeonGroupingResult;
  expect(grouped.runs).toHaveLength(1);
  return { grouping, grouped };
}

async function startRun(grouping: JobLease, grouped: DungeonGroupingResult, token: string) {
  expect(await complete(grouping, grouped)).toMatchObject({ ok: true });
  expect(await advance(TARGET, token)).toMatchObject({ phase: 9, status: 'complete' });
  const [job] = await claim('simulation');
  expect(job).toMatchObject({ kind: 'simulation', rulesVersion: 'v3', snapshot: { kind: 'dungeon', dungeonId: DUNGEON.dungeonId } });
  return job;
}

async function revealDue() {
  for (let stage = 0; stage < 12; stage++) {
    const jobs = (await claim('reveal')).filter(job => job.kind === 'reveal');
    if (!jobs.length) return;
    for (const job of jobs) expect(await complete(job, {})).toMatchObject({ ok: true });
  }
  throw Error('Dungeon reveal stages exceeded their bound');
}

function replaceFightLog(plan: DungeonRunPlan, fight: number, log: PartyBattleLog): DungeonRunPlan {
  return { ...plan, fights: plan.fights.map((entry, index) => index === fight ? { ...entry, log } : entry) };
}

function replaceAttackReason(log: PartyBattleLog, sequence: number, reason: unknown): PartyBattleLog {
  return { ...log, events: log.events.map(event => event.sequence === sequence ? { ...event, targetReason: reason } as PartyAttack : event) };
}

function omitPreparedPriority(result: PreparationResult): PreparationResult {
  const { targetPriority: _priority, ...snapshot } = result.snapshot;
  return { ...result, snapshot };
}

const sanitize = async (log: PartyBattleLog): Promise<PartyBattleLog> =>
  (await sql`select private.safe_party_log(${sql.json(log as never)}) as log`)[0].log;

describe('strategy dungeon freeze and public replay', () => {
  it('keeps an already-opened v3 boundary on the old recipe after rollout and rejects a forged reason', async () => {
    const owner = await dungeonEntrant('hardest-hitter');
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await setRollout(TARGET);
    const [preparation] = await claim('prepare');
    const result = await DEFAULT_EXECUTORS.v3.prepare!(preparation) as PreparationResult;
    expect(result.snapshot).toMatchObject({ targetPriority: 'hardest-hitter' });
    expect(await complete(preparation, { ...result, snapshot: { ...result.snapshot, targetPriority: 'fastest-attacker' } }))
      .toMatchObject(invalid);
    // An older worker knows the stock build fields and can't echo strategy metadata for a legacy boundary.
    expect(await complete(preparation, omitPreparedPriority(result))).toMatchObject({ ok: true });
    const { grouping, grouped } = await claimGrouping(token);
    const [boundary] = await sql`select dungeon_targeting_version from private.boundaries where slot_index=${TARGET}`;
    expect(boundary.dungeon_targeting_version).toBeNull();
    const input = grouping.snapshot as DungeonGroupingInput;
    expect(input).not.toHaveProperty('dungeonTargetingVersion');
    expect(input.entrants[0]).toMatchObject({ gladiatorId: owner.gid });
    expect(input.entrants[0]).not.toHaveProperty('targetPriority');
    expect(input.entrants[0].build).not.toHaveProperty('targetPriority');
    expect(grouped.runs[0]).not.toHaveProperty('dungeonTargetingVersion');
    const job = await startRun(grouping, grouped, token);
    const simulation = job.snapshot as DungeonRunInput;
    expect(simulation).not.toHaveProperty('dungeonTargetingVersion');
    expect(simulation.seats[0]).not.toHaveProperty('targetPriority');
    const plan = await DEFAULT_EXECUTORS.v3.simulation!(job) as DungeonRunPlan;
    const fightIndex = 2;
    const log = plan.fights[fightIndex].log;
    const attack = log.events.find(event => event.kind === 'attack' && event.attackerId === owner.gid
      && event.defenderId === 'creature:timber-wolf:3:3')!;
    expect(attack).toBeDefined();
    expect(log.events.some(event => Object.hasOwn(event, 'targetReason'))).toBe(false);
    const forged = replaceAttackReason(log, attack.sequence, 'hardest-hitter');
    expect(await sanitize(forged)).toEqual(forged);
    expect(await complete(job, replaceFightLog(plan, fightIndex, forged))).toMatchObject(invalid);
    expect(await complete(job, plan)).toMatchObject({ ok: true });
  }, 120_000);

  it('freezes both human preferences and only reveals the reason authorized by the stamped seat', async () => {
    const first = await dungeonEntrant('hardest-hitter'), second = await dungeonEntrant();
    await setRollout(TARGET);
    const token = await coordinatorLease();
    expect(await advance(TARGET, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    for (const preparation of await claim('prepare')) {
      const result = await DEFAULT_EXECUTORS.v3.prepare!(preparation) as PreparationResult;
      if (preparation.gladiatorId === first.gid) {
        expect(result.snapshot).toMatchObject({ targetPriority: 'hardest-hitter' });
        expect(await complete(preparation, omitPreparedPriority(result))).toMatchObject(invalid);
      }
      expect(await complete(preparation, result)).toMatchObject({ ok: true });
    }
    const { grouping, grouped } = await claimGrouping(token);
    const [boundary] = await sql`select dungeon_targeting_version from private.boundaries where slot_index=${TARGET}`;
    expect(Number(boundary.dungeon_targeting_version)).toBe(1);
    const inputs = [
      { gladiatorId: first.gid, targetPriority: 'hardest-hitter' }, { gladiatorId: second.gid, targetPriority: 'lowest-health' },
    ];
    expect(grouping.snapshot).toMatchObject({ dungeonTargetingVersion: 1, entrants: expect.arrayContaining(inputs.map(value => expect.objectContaining(value))) });
    expect(grouped.runs[0]).toMatchObject({ dungeonTargetingVersion: 1, seats: expect.arrayContaining(inputs.map(value => expect.objectContaining(value))) });
    const stamps = await sql`select a.gladiator_id, s.snapshot from private.activity_snapshots s
      join public.activities a on a.id=s.activity_id where a.slot_index=${TARGET}`;
    expect(stamps).toHaveLength(2);
    for (const input of inputs) {
      const frozen = stamps.find(row => row.gladiator_id === input.gladiatorId)!.snapshot;
      expect(frozen).toMatchObject({ dungeonTargetingVersion: 1, targetPriority: input.targetPriority });
      expect(frozen.build).not.toHaveProperty('targetPriority');
    }
    // Neither an edit after the freeze nor turning off future stamps can replace this run's recipe.
    await sql`update public.builds set current_build=current_build || ${sql.json({ targetPriority: 'fastest-attacker' })}
      where gladiator_id=${first.gid}`;
    await setRollout(null);
    const wrongVersion = { runs: grouped.runs.map(run => ({ ...run, dungeonTargetingVersion: 2 })) };
    expect(await complete(grouping, wrongVersion)).toMatchObject(invalid);
    const wrongSeat = { runs: grouped.runs.map(run => ({ ...run, seats: run.seats.map(seat =>
      seat.kind === 'human' && seat.gladiatorId === first.gid ? { ...seat, targetPriority: 'fastest-attacker' } : seat) })) };
    expect(await complete(grouping, wrongSeat)).toMatchObject(invalid);
    expect(await sql`select count(*)::int as n from private.dungeon_runs`).toEqual([{ n: 0 }]);
    const job = await startRun(grouping, grouped, token);
    expect(job.snapshot).toMatchObject({ dungeonTargetingVersion: 1,
      seats: expect.arrayContaining(inputs.map(value => expect.objectContaining(value))) });
    const plan = await DEFAULT_EXECUTORS.v3.simulation!(job) as DungeonRunPlan;
    const fightIndex = 2;
    const log = plan.fights[fightIndex].log;
    const marked = log.events.find(event => event.kind === 'attack' && event.targetReason === 'hardest-hitter') as PartyAttack;
    expect(marked).toMatchObject({ attackerId: first.gid, defenderId: 'creature:timber-wolf:3:3' });
    expect(await sanitize(log)).toEqual(log);
    await expect(sanitize(replaceAttackReason(log, marked.sequence, 'lowest-health'))).rejects.toMatchObject({ code: '22023' });
    const repeated = log.events.find(event => event.kind === 'attack' && event.attackerId === first.gid && event.sequence !== marked.sequence)!;
    expect(repeated).toBeDefined();
    await expect(sanitize(replaceAttackReason(log, repeated.sequence, 'hardest-hitter'))).rejects.toMatchObject({ code: '22023' });
    const enemy = log.events.find(event => event.kind === 'attack' && event.attackerId.startsWith('creature:'))!;
    await expect(sanitize(replaceAttackReason(log, enemy.sequence, 'hardest-hitter'))).rejects.toMatchObject({ code: '22023' });
    const wrongReason = replaceAttackReason(log, marked.sequence, 'fastest-attacker');
    expect(await sanitize(wrongReason)).toEqual(wrongReason);
    expect(await complete(job, replaceFightLog(plan, fightIndex, wrongReason))).toMatchObject(invalid);
    expect(await complete(job, plan)).toMatchObject({ ok: true });
    await revealDue();
    const { data, error } = await anonymous.from('dungeon_fights').select('log').eq('run_id', plan.runId).eq('ordinal', fightIndex + 1).single();
    expect(error).toBeNull();
    expect(data!.log).toEqual(log);
    expect(JSON.stringify(data!.log)).not.toMatch(/dungeonTargetingVersion|targetPriority/);
  }, 120_000);
});
