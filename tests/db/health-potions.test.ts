import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { Sql, TransactionSql } from 'postgres';
import { sql, account, admin, anonymous, creation, request, resetIdentity } from '../fixtures/db.ts';
import { advance, claim, completePreparations, coordinatorLease, fighter as boundaryFighter, historicalPort, resetWorld, rpc, SLOT, TTR,
  type Choices } from '../fixtures/boundary.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { createDatabase, createWorkerDatabase, prepareBuild } from '../../supabase/functions/_shared/backend/database.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { DEFAULT_EXECUTORS, prepareActivity, prepareActivityV1, runWorker } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { PairingInput, PairingResult } from '../../supabase/functions/_shared/backend/jobs.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { planDungeonRun, type DungeonRunInput } from '../../supabase/functions/_shared/domain/dungeon.ts';
import type { DungeonGroupingResult } from '../../supabase/functions/_shared/domain/dungeon-grouping.ts';
import { simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { simulateSkirmish } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { potionFor } from '../../supabase/functions/_shared/domain/potions.ts';
import { RULES_V1 } from '../../supabase/functions/_shared/domain/rules-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import type { ActivitySnapshot, BattleParticipant, FighterSnapshot, JobLease, PreparationInput, Rules } from '../../supabase/functions/_shared/domain/types.ts';
import type { GameCommand } from '../../supabase/functions/_shared/contracts/commands.ts';
import type { ItemInstance, OwnerState } from '../../supabase/functions/_shared/contracts/reads.ts';
import type { BattleLog, PartyBattleLog } from '../../supabase/functions/_shared/contracts/events.ts';

// Patch 2.0 health potions, the server path (supabase/sql/34-items.sql B3, M40). The build carries the share (healthPotionBelow: 0 never,
// 25, 40, 60; absent is 40), saved by queue-build like the stance. At each activity's cutoff private.boundary_snapshot freezes the share
// and the unreserved, not-pending health-potion units held (private.frozen_health_potion, v3 only) as snapshot.healthPotion, and phase 8
// carries it into the Arena bout input's human sides, the dungeon run input's human seats and the tournament graph's entrants; absent,
// never null, when there is none. Both fight-log validators accept the potion event (at most one a drinker, below its share, healing up
// to its maximum). At settlement the activity's drinks in its stored logs (private.activity_potions_drunk) are taken from the potions
// still held, never from a listed stack and never more than are held (private.consume_health_potions), and the settlement succeeds
// either way. The SQL is called directly: no v3 executor runs here (the end-to-end check is the plan's Task 17).
type Outcome = { ok: boolean; code?: string; receiptId?: string; value?: Record<string, unknown> };
type Mutable<T> = { -readonly [K in keyof T]: Mutable<T[K]> };
type Side = { gladiatorId: string; activityId: string; healthPotion?: unknown; [key: string]: unknown };
type Seat = { kind: string; seat: number; gladiatorId?: string; activityId?: string; healthPotion?: unknown; [key: string]: unknown };

const database = createDatabase(admin);
const worker = createWorkerDatabase(admin);
const deps = { database, verifyActor: makeVerifier(anonymous), allowedOrigins: ['http://127.0.0.1:3000'] };
const send = async (token: string, body: unknown): Promise<Outcome> => (await handleCommand(request(token, body), deps)).json();
const complete = (job: JobLease, result: unknown) => rpc('complete_job', { job_id: job.id, lease_token: job.token, result });
const ROLLBACK = new Error('rollback-only');
/** Operator state that must not survive: the transaction always rolls back. */
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await expect(sql.begin(async tx => { await run(tx); throw ROLLBACK; })).rejects.toBe(ROLLBACK);
}
/** `n` fresh item ids in the database's uuid order (lowercase hex text sorts as uuid bytes do). */
const orderedIds = (n: number) => Array.from({ length: n }, () => randomUUID()).sort();
const SHARE = { belowPercent: 60, count: 3 } as const;
const has = (value: object, key: string) => Object.hasOwn(value, key);

/** Operator setup: a health-potion stack of `quantity` as the Healer sells it (an optional reservation, e.g. a listing). */
async function addPotion(q: Sql, gid: string, quantity: number, id: string = randomUUID(), reservation: ItemInstance['reservation'] = null) {
  const entry = CATALOG_V1.potions['health-potion'];
  const value = { id, ownerId: gid, catalogId: 'health-potion', catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats,
    quantity, origin: 'shop', binding: entry.binding, reservation };
  await q`insert into public.item_instances values(${id},${gid},${q.json(value as never)})`;
  return id;
}
const healthPotions = async (gid: string) => (await sql`select id, (item->>'quantity')::int as quantity, item->'reservation'->>'kind' as reserved
  from public.item_instances where gladiator_id=${gid} and item->>'catalogId'='health-potion' order by id`).map(row => ({ ...row }));
const setShare = (q: Sql, gid: string, share: number | null) => share === null
  ? q`update public.builds set current_build=current_build-'healthPotionBelow' where gladiator_id=${gid}`
  : q`update public.builds set current_build=current_build||jsonb_build_object('healthPotionBelow',${share}::int) where gladiator_id=${gid}`;
/** Operator SQL after the freeze: the activity snapshot of `gid` at `slot` gains `healthPotion` (the frozen guard is lifted for it only). */
async function freezePotion(gid: string, slot: number, potion: unknown = SHARE) {
  await sql.begin(async tx => {
    await tx`alter table private.activity_snapshots disable trigger guard_frozen`;
    const rows = await tx`update private.activity_snapshots s set snapshot=s.snapshot||jsonb_build_object('healthPotion',${tx.json(potion as never)}::jsonb)
      from public.activities a where a.id=s.activity_id and a.gladiator_id=${gid} and a.slot_index=${slot} returning s.activity_id`;
    expect(rows).toHaveLength(1);
    await tx`alter table private.activity_snapshots enable trigger guard_frozen`;
  });
}
const snapshotsAt = async (slot: number, q: Sql = sql) => (await q`select a.gladiator_id::text as gid, s.snapshot from private.activity_snapshots s
  join public.activities a on a.id=s.activity_id where a.slot_index=${slot}`) as unknown as { gid: string; snapshot: Record<string, unknown> }[];
const WOODLAND = { kind: 'expedition', expeditionId: 'woodland' } as const;
/** An Expedition every morning and afternoon (slot 300 is a morning), Rest in the evening. */
const EXPEDITIONS: Choices = { morning: WOODLAND, afternoon: WOODLAND, evening: { kind: 'rest' } };

/** Real creation through the handler; the trusted local operator then funds the wallet. */
async function planner() {
  const owner = await account();
  const created = await send(owner.token, creation('Potion ' + randomUUID().slice(0, 8)));
  expect(created.ok).toBe(true);
  const gid = created.value!.gladiatorId as string;
  await sql`update public.wallets set money=300 where gladiator_id=${gid}`;
  const state = async (): Promise<OwnerState> => {
    const { data, error } = await owner.client.from('owner_state').select('state').single();
    expect(error).toBeNull();
    return data!.state;
  };
  return { ...owner, gid, state };
}
/** A build change the server allows: the current class, points and gear with another stance (and optionally a share). */
function queue(state: OwnerState, change: { stance: 'balanced' | 'offensive' | 'defensive'; healthPotionBelow?: unknown }) {
  return { kind: 'queue-build' as const, operationId: randomUUID(), expectedVersion: state.buildVersion, classId: state.currentBuild.classId,
    allocation: state.currentBuild.allocations, equipment: state.currentBuild.equipment, ...change };
}

beforeEach(() => resetWorld(299));
afterAll(async () => {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    await tx`update private.rules_versions set active=true where version='v1'`;
  });
  await resetIdentity();
  await sql.end();
});

describe('the share in the build and its freeze', () => {
  it('saves the health-potion share with a queued build, applies it from the next slot, and keeps it for a body without one (battle plan)', async () => {
    const owner = await planner();
    const initial = await owner.state();
    expect(has(initial.currentBuild, 'healthPotionBelow')).toBe(false);
    const queued = await send(owner.token, queue(initial, { stance: 'offensive', healthPotionBelow: 60 }));
    expect(queued).toMatchObject({ ok: true, value: { build: { stance: 'offensive', healthPotionBelow: 60 } } });
    const effective = queued.value!.effectiveSlotIndex as number;
    const pending = await owner.state();
    expect(pending.pendingBuild!.build).toMatchObject({ stance: 'offensive', healthPotionBelow: 60 });
    expect(has(pending.currentBuild, 'healthPotionBelow')).toBe(false);
    // Applied as a pending build is: not before its slot (the next one), then as the current build.
    expect(effective).toBeGreaterThan(Math.floor(Date.now() / SLOT) - 1);
    expect((await sql`select private.apply_pending_build(${owner.gid},${effective - 1}) as applied`)[0].applied).toBe(false);
    expect((await sql`select private.apply_pending_build(${owner.gid},${effective}) as applied`)[0].applied).toBe(true);
    const applied = await owner.state();
    expect(applied.currentBuild).toMatchObject({ stance: 'offensive', healthPotionBelow: 60 });
    expect(applied.pendingBuild).toBeNull();
    // A body without the key keeps the current build's share; 0 (never) is saved like any other share.
    expect(await send(owner.token, queue(applied, { stance: 'defensive' })))
      .toMatchObject({ ok: true, value: { build: { stance: 'defensive', healthPotionBelow: 60 } } });
    expect(await send(owner.token, queue(await owner.state(), { stance: 'balanced', healthPotionBelow: 0 })))
      .toMatchObject({ ok: true, value: { build: { stance: 'balanced', healthPotionBelow: 0 } } });
    expect((await owner.state()).pendingBuild!.build.healthPotionBelow).toBe(0);
    // A gladiator whose builds never had a share queues 40.
    const fresh = await planner();
    expect(await send(fresh.token, queue(await fresh.state(), { stance: 'offensive' })))
      .toMatchObject({ ok: true, value: { build: { stance: 'offensive', healthPotionBelow: 40 } } });
    // SQL alone refuses any other share (the Edge parser refuses these first), and the build stays as it was.
    const before = await fresh.state();
    for (const share of [50, -1, 25.5, 100, '40', null, true, { below: 40 }]) {
      const command = queue(before, { stance: 'defensive', healthPotionBelow: share });
      const prepared = prepareBuild(command as Extract<GameCommand, { kind: 'queue-build' }>, before);
      expect(prepared, JSON.stringify(share)).not.toBeNull();
      expect(await rpc('queue_build', { actor_id: fresh.id, operation_id: command.operationId, input: { command, prepared } }), JSON.stringify(share))
        .toEqual({ ok: false, code: 'invalid' });
    }
    const after = await fresh.state();
    expect({ version: after.buildVersion, pending: after.pendingBuild }).toEqual({ version: before.buildVersion, pending: before.pendingBuild });
  });

  it('freezes the share and the potions held only under v3, never for never, none held or a listed stack (health potion)', async () => {
    const owner = await planner();
    const [low, high, listed] = orderedIds(3);
    await setShare(sql, owner.gid, 60);
    await addPotion(sql, owner.gid, 2, low);
    await addPotion(sql, owner.gid, 1, high);
    await addPotion(sql, owner.gid, 5, listed, { kind: 'listing', referenceId: randomUUID() });
    const frozen = async (q: Sql, gid: string, version: string | null) =>
      (await q`select private.frozen_health_potion(${gid}::uuid,${version}::text) as frozen`)[0].frozen as unknown;
    await rollback(async tx => {
      await tx`insert into private.rules_versions(version,active) values('v3',false)`;
      // The units of the unreserved stacks outside a pending build; the listed stack is reserved.
      expect(await frozen(tx, owner.gid, 'v3')).toEqual({ belowPercent: 60, count: 3 });
      for (const version of ['v1', 'v2', null]) expect(await frozen(tx, owner.gid, version), String(version)).toBeNull();
      for (const share of [25, 40]) {
        await setShare(tx, owner.gid, share);
        expect(await frozen(tx, owner.gid, 'v3')).toEqual({ belowPercent: share, count: 3 });
      }
      await setShare(tx, owner.gid, null);
      expect(await frozen(tx, owner.gid, 'v3')).toEqual({ belowPercent: 40, count: 3 });
      await setShare(tx, owner.gid, 0);
      expect(await frozen(tx, owner.gid, 'v3')).toBeNull();
      await setShare(tx, owner.gid, 60);
      await tx`delete from public.item_instances where id in (${low},${high})`;
      expect(await frozen(tx, owner.gid, 'v3')).toBeNull();
    });
    // A gladiator holding none at all.
    const empty = await planner();
    await setShare(sql, empty.gid, 60);
    await rollback(async tx => {
      await tx`insert into private.rules_versions(version,active) values('v3',false)`;
      expect(await frozen(tx, empty.gid, 'v3')).toBeNull();
    });
  });

  it('freezes it into the activity snapshot at the cutoff under v3 and leaves the key out otherwise (health potion)', async () => {
    // Task 9b: an activity whose fights can drink (here an Expedition, 3 at most) freezes them; Training and Rest freeze none.
    const owner = await boundaryFighter({ firstSlot: 300, schedule: EXPEDITIONS });
    await setShare(sql, owner.gid, 60);
    const [low, high, listed] = orderedIds(3);
    await addPotion(sql, owner.gid, 2, low);
    await addPotion(sql, owner.gid, 1, high);
    await addPotion(sql, owner.gid, 5, listed, { kind: 'listing', referenceId: randomUUID() });
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    await rollback(async tx => {
      await asV3(tx, 300);
      await tx`select private.boundary_snapshot(300)`;
      const [{ snapshot }] = await tx`select s.snapshot from private.activity_snapshots s join public.activities a on a.id=s.activity_id
        where a.gladiator_id=${owner.gid} and a.slot_index=300`;
      expect(snapshot).toMatchObject({ rulesVersion: 'v3', healthPotion: { belowPercent: 60, count: 3 } });
    });
    expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete' });
    const [frozen] = await snapshotsAt(300);
    expect(frozen.snapshot.rulesVersion).toBe('v1');
    expect(has(frozen.snapshot, 'healthPotion')).toBe(false);
  });
});

/** Slot 302 starts on Saturday 1970-01-17 at 18:40 UTC: an evening and a v1 tournament slot (tests/db/tournaments.test.ts). */
const T = 302;
const ARENA: Choices = { morning: { kind: 'arena' }, afternoon: { kind: 'arena' }, evening: { kind: 'arena' } };
/** A Bronze Arena entrant at T (tournaments.test.ts's placement: 10 earned points at level 1), opted in or out of the tournament. */
async function eveningEntrant(optIn: boolean) {
  const owner = await boundaryFighter({ firstSlot: T, schedule: ARENA });
  await sql`update public.gladiators set earned_points=10,unspent_points=0,level=1,tournament_opt_in=${optIn} where id=${owner.gid}`;
  return owner;
}
const wolfDen = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
async function selectRules(version: 'v1' | 'v2') {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    expect(await tx`update private.rules_versions set active=true where version=${version} returning version`).toHaveLength(1);
  });
}

describe('the frozen potion in the fight inputs', () => {
  it('carries a frozen potion into the Arena bout, dungeon run and tournament inputs, and adds nothing without one (health potion)', async () => {
    await resetWorld(T - 1);
    const [arenaHolder, arenaOther] = [await eveningEntrant(false), await eveningEntrant(false)];
    const [bracketHolder, bracketOther] = [await eveningEntrant(true), await eveningEntrant(true)];
    const token = await coordinatorLease();
    expect(await advance(T, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    expect(await advance(T, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
    // The v1 freeze leaves the key out of every snapshot; operator SQL then sets it on two of them after the freeze.
    expect((await snapshotsAt(T)).filter(row => has(row.snapshot, 'healthPotion'))).toEqual([]);
    await freezePotion(arenaHolder.gid, T);
    await freezePotion(bracketHolder.gid, T);
    // The pairing input (and so the bracket it builds) never carries the potion: private.valid_bracket takes five entry keys.
    const pairings = await claim('pair');
    expect(pairings).toHaveLength(1);
    for (const job of pairings) {
      expect(JSON.stringify(job.snapshot)).not.toContain('healthPotion');
      expect(await complete(job, DEFAULT_EXECUTORS.v1.pair!(job) as PairingResult)).toMatchObject({ ok: true });
    }
    expect(await advance(T, token)).toMatchObject({ phase: 9, status: 'complete' });

    // The Arena bout input: the holder's side gains the potion, the other side has no key at all; nothing else differs from the
    // frozen assignment.
    const [arena] = await sql`select j.input, x.assignment from private.jobs j join private.arena_assignments x on j.dedupe_key='arena:'||x.battle_id
      where j.slot_index=${T}` as unknown as { input: { assignment: { sides: Side[] } }; assignment: { sides: Side[] } }[];
    const sides = arena.input.assignment.sides;
    expect(sides.map(side => side.gladiatorId).sort()).toEqual([arenaHolder.gid, arenaOther.gid].sort());
    expect(sides.find(side => side.gladiatorId === arenaHolder.gid)!.healthPotion).toEqual(SHARE);
    expect(has(sides.find(side => side.gladiatorId === arenaOther.gid)!, 'healthPotion')).toBe(false);
    expect({ ...arena.input.assignment, sides: sides.map(({ healthPotion: _potion, ...side }) => side) }).toEqual(arena.assignment);
    expect(JSON.stringify(arena.assignment)).not.toContain('healthPotion');
    // The tournament graph: the holder's entrant carries it, the other entrant has no key.
    const [{ graph }] = await sql`select private.tournament_graph(${`tournament:${T}:bronze`}) as graph`;
    const entries = (graph as { entries: Side[] }).entries;
    expect(entries.map(entry => entry.gladiatorId).sort()).toEqual([bracketHolder.gid, bracketOther.gid].sort());
    expect(entries.find(entry => entry.gladiatorId === bracketHolder.gid)!.healthPotion).toEqual(SHARE);
    expect(has(entries.find(entry => entry.gladiatorId === bracketOther.gid)!, 'healthPotion')).toBe(false);
    for (const entry of entries) expect(Object.keys(entry).sort()).toEqual(['activityId', 'fighter', 'gladiatorId', 'rank', 'rating',
      ...(entry.gladiatorId === bracketHolder.gid ? ['healthPotion'] : [])].sort());
    // The v1 executors ignore the key: the whole slot simulates, reveals and settles as before.
    for (let round = 0; round < 8; round++) {
      const report = await runWorker({ database: historicalPort(T, token), workerId: randomUUID() });
      expect(report.failed).toBe(0);
      const open = await sql`select 1 from public.activities where slot_index=${T} and status<>'completed'`;
      if (open.length === 0) break;
    }
    expect(await sql`select gladiator_id::text as gid from public.activities where slot_index=${T} and status<>'completed'`).toEqual([]);
  }, 120_000);

  it('keeps a v3 bracket valid when an entrant holds a frozen potion: the potion never enters the pairing input (health potion)', async () => {
    await resetWorld(T - 1);
    const holder = await eveningEntrant(true), other = await eveningEntrant(true);
    const token = await coordinatorLease();
    expect(await advance(T, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    expect(await advance(T, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
    await freezePotion(holder.gid, T);
    const [job] = await claim('pair');
    const input = job.snapshot as PairingInput;
    const bracket = (DEFAULT_EXECUTORS.v1.pair!(job) as PairingResult).tournament!.bracket!;
    expect(bracket.entries.map(entry => entry.gladiatorId).sort()).toEqual([holder.gid, other.gid].sort());
    const entrants = Object.fromEntries(input.entrants.map(e => [e.gladiatorId, { activityId: e.activityId, rating: e.rating, fighter: e.fighter }]));
    await rollback(async tx => {
      await tx`insert into private.rules_versions(version,active) values('v3',false)`;
      // The SQL pairing input under v3 rules: no entrant, rested entrant or candidate carries the frozen potion.
      const [{ v3input }] = await tx`select private.pairing_input(${T},'bronze',0,'v3') as v3input`;
      expect(JSON.stringify(v3input)).not.toContain('healthPotion');
      // The bronze job relabelled v3, with its bracket relabelled the same: the five-key entries validate; an entry carrying the
      // potion would not.
      await tx`alter table private.jobs disable trigger guard_job`;
      await tx`update private.jobs set rules_version='v3' where id=${job.id}`;
      await tx`alter table private.jobs enable trigger guard_job`;
      const v3 = { ...bracket, rulesVersion: 'v3' };
      expect((await tx`select private.valid_bracket(${job.id},${tx.json(v3 as never)},${tx.json(entrants as never)}) as valid`)[0].valid).toBe(true);
      const carried = { ...v3, entries: v3.entries.map(entry => entry.gladiatorId === holder.gid ? { ...entry, healthPotion: SHARE } : entry) };
      expect((await tx`select private.valid_bracket(${job.id},${tx.json(carried as never)},${tx.json(entrants as never)}) as valid`)[0].valid).toBe(false);
    });
    expect(await complete(job, DEFAULT_EXECUTORS.v1.pair!(job) as PairingResult)).toMatchObject({ ok: true });
    expect(await advance(T, token)).toMatchObject({ phase: 9, status: 'complete' });
    const [{ graph }] = await sql`select private.tournament_graph(${`tournament:${T}:bronze`}) as graph`;
    expect((graph as { entries: Side[] }).entries.find(entry => entry.gladiatorId === holder.gid)!.healthPotion).toEqual(SHARE);
  }, 60_000);

  it('carries it into the dungeon run input\'s human seats only, and the run still completes against that input (health potion)', async () => {
    const TARGET = 301;
    await resetWorld(TARGET - 1);
    const dungeonFighter = async () => {
      const owner = await boundaryFighter({ firstSlot: TARGET, stamina: 100, schedule: { ...TTR, afternoon: wolfDen } });
      await sql`update public.gladiators set level=3 where id=${owner.gid}`;
      return owner;
    };
    const holder = await dungeonFighter(), other = await dungeonFighter();
    await selectRules('v2');
    try {
      const token = await coordinatorLease();
      expect(await advance(TARGET, token)).toMatchObject({ phase: 4, wait: 'preparation' });
      await completePreparations();
      expect(await advance(TARGET, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
      expect((await snapshotsAt(TARGET)).filter(row => has(row.snapshot, 'healthPotion'))).toEqual([]);
      await freezePotion(holder.gid, TARGET);
      const [grouping] = await claim('pair');
      const grouped = await DEFAULT_EXECUTORS.v2.pair!(grouping) as DungeonGroupingResult;
      expect(grouped.runs).toHaveLength(1);
      expect(await complete(grouping, grouped)).toMatchObject({ ok: true });
      expect(await advance(TARGET, token)).toMatchObject({ phase: 9, status: 'complete' });
      const [{ assignment }] = await sql`select assignment from private.dungeon_runs where slot_index=${TARGET}`;
      expect(JSON.stringify(assignment)).not.toContain('healthPotion');
      const sims = await claim('simulation');
      expect(sims).toHaveLength(1);
      const input = sims[0].snapshot as unknown as { seats: Seat[] };
      const seats = input.seats;
      expect(seats.find(seat => seat.gladiatorId === holder.gid)!.healthPotion).toEqual(SHARE);
      for (const seat of seats.filter(seat => seat.gladiatorId !== holder.gid)) expect(has(seat, 'healthPotion'), seat.kind).toBe(false);
      expect(seats.map(({ healthPotion: _potion, ...seat }) => seat)).toEqual((assignment as { seats: Seat[] }).seats);
      expect(seats.filter(seat => seat.kind === 'human').map(seat => seat.gladiatorId).sort()).toEqual([holder.gid, other.gid].sort());
      // The run's result is accepted against the input the job carries (private.accept_dungeon_result compares them).
      const plan = planDungeonRun(sims[0].snapshot as DungeonRunInput, sims[0].seed, RULES_V2);
      expect(await complete(sims[0], plan)).toMatchObject({ ok: true });
    } finally {
      await selectRules('v1');
    }
  }, 60_000);
});

// Real fight logs with one drink each, from the Task 7 engines (tests/domain/health-potion-combat.test.ts's scenario): a hit takes the
// drinker from 134 to 80, below its 60% share (80.4), and it drinks 54 back to 134.
const certain = (rules: Rules): Rules => ({ ...rules, combat: { ...rules.combat,
  minimumHit: 1, maximumHit: 1, minimumCritical: 0, maximumCritical: 0, maximumDurationMs: 4000 } });
function unit(rules: Rules, id: string, patch: Partial<FighterSnapshot> = {}, extra: Partial<BattleParticipant> = {}): BattleParticipant {
  return { id, gladiatorId: null, name: id, snapshot: { rulesVersion: rules.version, classId: null, stance: 'balanced',
    attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 }, maxHealth: 134, armor: 0, weaponDamage: 1, baseDamage: 1,
    attackIntervalMs: 1000, efficiency: 1, equipmentSilhouettes: [], ...patch }, ...extra };
}
function duelLog(): Mutable<BattleLog> {
  const rules = certain(RULES_V1);
  return structuredClone(simulateBattle({ battleId: 'potion-duel', rulesVersion: rules.version, rules, fighters: [
    unit(rules, 'attacker', { maxHealth: 1000, baseDamage: 54 }), unit(rules, 'drinker', { attackIntervalMs: 6000 }, { potion: potionFor(134, 60, 0.4) })] },
  'health-potion')) as Mutable<BattleLog>;
}
function partyLog(drinker: Partial<BattleParticipant> = { potion: potionFor(134, 60, 0.4) }, attacker: Partial<FighterSnapshot> = { maxHealth: 1000, baseDamage: 54 }) {
  const rules = certain(RULES_V2);
  const units = [unit(rules, 'attacker', attacker), unit(rules, 'drinker', { attackIntervalMs: 6000 }, drinker)];
  return structuredClone(simulateSkirmish({ battleId: 'potion-party', rulesVersion: rules.version, rules,
    units: units.map((u, i) => ({ ...u, side: (1 - i) as 0 | 1, role: i === 0 ? 'monster' as const : 'gladiator' as const, seat: i === 0 ? null : 0 })) },
  'health-potion')) as Mutable<PartyBattleLog>;
}
type AnyEvent = Record<string, unknown> & { kind: string };
const resequence = (events: readonly AnyEvent[]) => events.map((event, sequence) => ({ ...event, sequence }));
/** The log with its (first) potion event patched or replaced, the events renumbered. */
function withPotion<L extends { events: readonly unknown[] }>(log: L, patch: (potion: AnyEvent) => AnyEvent | AnyEvent[]): L {
  const events = log.events as AnyEvent[];
  const at = events.findIndex(event => event.kind === 'potion');
  return { ...log, events: resequence([...events.slice(0, at), ...[patch(events[at])].flat(), ...events.slice(at + 1)]) };
}

describe('the potion event in stored fight logs', () => {
  it('accepts a valid potion event and refuses malformed ones in both log validators (health potion)', async () => {
    const duel = duelLog(), party = partyLog();
    for (const log of [duel, party]) {
      expect((log.events as AnyEvent[]).filter(event => event.kind === 'potion')).toEqual([{ kind: 'potion', sequence: 1, elapsedMs: 1000,
        drinkerId: 'drinker', belowPercent: 60, healthBefore: 80, healthAfter: 134 }]);
    }
    const battle = async (value: unknown) => (await sql`select private.safe_battle_log(${sql.json(value as never)}::jsonb) as log`)[0].log;
    const sanitized = async (value: unknown) => (await sql`select private.safe_party_log(${sql.json(value as never)}::jsonb) as log`)[0].log;
    expect((await battle(duel)).events).toEqual(duel.events);
    expect((await sanitized(party)).events).toEqual(party.events);
    const second = (potion: AnyEvent) => [potion, { ...potion, healthBefore: 70, healthAfter: 124 }];
    const malformed: [string, (potion: AnyEvent) => AnyEvent | AnyEvent[]][] = [
      ['an extra key', potion => ({ ...potion, heal: 54 })],
      ['a missing key', ({ belowPercent: _below, ...potion }) => potion as AnyEvent],
      ['a second drink', second],
      ['healthAfter above the maximum', potion => ({ ...potion, healthAfter: 135 })],
      ['healthAfter not above healthBefore', potion => ({ ...potion, healthAfter: 80 })],
      ['a drinker that is not a participant', potion => ({ ...potion, drinkerId: 'nobody' })],
      ['the share not crossed', potion => ({ ...potion, healthBefore: 81 })],
      ['belowPercent 50', potion => ({ ...potion, belowPercent: 50 })],
      ['belowPercent as text', potion => ({ ...potion, belowPercent: '60' })],
      ['healthBefore 0', potion => ({ ...potion, healthBefore: 0 })],
      ['a fractional health', potion => ({ ...potion, healthAfter: 133.5 })],
    ];
    for (const [label, patch] of malformed) {
      await expect(battle(withPotion(duel, patch)), 'duel: ' + label).rejects.toThrow('invalid battle log');
      await expect(sanitized(withPotion(party, patch)), 'party: ' + label).rejects.toThrow('invalid party log');
    }
    // A party drinker is one of the party (side 0): never a monster, even one below its own share.
    await expect(sanitized(withPotion(party, potion => ({ ...potion, drinkerId: 'attacker', healthBefore: 50, healthAfter: 104 }))))
      .rejects.toThrow('invalid party log');
    // A party drinker may end above a lower starting health, up to its maximum; nobody else may.
    const recovered = partyLog({ startingHealth: 50, potion: { belowPercent: 60, heal: 134 } }, { maxHealth: 1000, baseDamage: 1 });
    expect(recovered.participants[1].initialHealth).toBe(50);
    expect(recovered.finalHp[1]).toBeGreaterThan(50);
    expect((await sanitized(recovered)).finalHp).toEqual(recovered.finalHp);
    const undrunk = { ...recovered, events: resequence((recovered.events as AnyEvent[]).filter(event => event.kind !== 'potion')) };
    await expect(sanitized(undrunk)).rejects.toThrow('invalid party log');
    await expect(sanitized({ ...recovered, finalHp: [recovered.finalHp[0], 135] })).rejects.toThrow('invalid party log');
    // The event cap: 9,361 events besides the drinks (the v2 maximum), plus one per drinker.
    const events = party.events as AnyEvent[];
    const attack = events.find(event => event.kind === 'attack')!, potion = events.find(event => event.kind === 'potion')!, victory = events.at(-1)!;
    const padded = (others: number, drinks: number) => ({ ...party, events: resequence([
      ...Array.from({ length: others - 1 }, () => ({ ...attack, elapsedMs: potion.elapsedMs })), ...(drinks ? [potion] : []), victory]) });
    expect((await sanitized(padded(9361, 1))).events).toHaveLength(9362);
    await expect(sanitized(padded(9362, 1))).rejects.toThrow('invalid party log');
    await expect(sanitized(padded(9362, 0))).rejects.toThrow('invalid party log');
  }, 60_000);

  it('counts each kind\'s drinks from its stored logs (health potion)', async () => {
    const gid = randomUUID(), rival = randomUUID();
    const drink = (drinkerId: string) => ({ kind: 'potion', sequence: 1, elapsedMs: 1000, drinkerId, belowPercent: 60, healthBefore: 80, healthAfter: 134 });
    const log = (...drinks: object[]) => ({ events: [{ kind: 'attack', sequence: 0, elapsedMs: 1000, attackerId: rival, defenderId: gid }, ...drinks,
      { kind: 'victory', sequence: drinks.length + 1, elapsedMs: 2000 }] });
    await rollback(async tx => {
      // Fixture rows only: the replica role skips the foreign keys and guards, never the checks.
      await tx`set local session_replication_role = replica`;
      const activity = async (owner: string, slot: number, kind: string) => {
        const id = randomUUID();
        await tx`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status)
          values(${id},${owner},${slot},${slot * SLOT},${(slot + 1) * SLOT},${tx.json({ kind })},${kind},'active')`;
        return id;
      };
      const expedition = await activity(gid, 300, 'expedition'), dungeon = await activity(gid, 301, 'dungeon'),
        arena = await activity(gid, 302, 'arena'), training = await activity(gid, 303, 'training'), tournament = await activity(gid, 305, 'tournament');
      const rivalArena = await activity(rival, 302, 'arena');
      // Expedition: the encounters' logs (the stages repeat them for the reveals and are not counted again).
      await tx`insert into private.expedition_plans(activity_id,plan) values(${expedition},${tx.json({
        encounters: [{ battleLog: log(drink(gid)) }, { battleLog: log(drink(rival)) }, { battleLog: log(drink(gid)) }],
        stages: [{ battleLog: log(drink(gid)) }, { battleLog: log(drink(gid)) }] } as never)})`;
      // Arena: the bout of each side's activity (every side row of the activity, R16).
      await tx`insert into private.arena_assignments(battle_id,pairing_job_id,slot_index,league,season_index,kind,seed,assignment,created_at_ms)
        values('arena:302:fixture',${randomUUID()},302,'bronze',0,'human','seed','{}',0)`;
      await tx`insert into private.arena_assignment_sides(activity_id,battle_id,side) values(${arena},'arena:302:fixture',0),(${rivalArena},'arena:302:fixture',1)`;
      await tx`insert into private.arena_results(battle_id,simulation_job_id,log,outcomes,created_at_ms)
        values('arena:302:fixture',${randomUUID()},${tx.json(log(drink(rival), drink(gid)) as never)},'[]',0)`;
      // Tournament: every stored bout log of its entry's tournament (another pair's drinks are not its own; a bye has no log).
      const tid = 'tournament:305:bronze';
      await tx`insert into private.tournaments(id,pairing_job_id,slot_index,league,season_index,rules_version,starts_at_ms,settles_at_ms,size,rounds,reveal_at_ms,created_at_ms)
        values(${tid},${randomUUID()},305,'bronze',0,'v1',0,0,4,2,'[0,0]',0)`;
      await tx`insert into private.tournament_entries(tournament_id,gladiator_id,activity_id,rank,rating,fighter,name)
        values(${tid},${gid},${tournament},1,1000,'{}','Holder')`;
      const bout = (round: number, position: number, result: unknown, bye = false) => tx`insert into private.tournament_bouts(id,tournament_id,round,position,
        parent_bout_ids,placed,bye,reveal_at_ms,seed,result) values(${`${tid}:${round}:${position}`},${tid},${round},${position},'[]',
        ${round === 1 ? tx.json([gid, rival]) : null},${bye},0,${bye ? null : 'seed'},${result === null ? null : tx.json(result as never)})`;
      await bout(1, 0, { winnerId: gid, loserId: rival, log: log(drink(gid)) });
      await bout(1, 1, { winnerId: rival, loserId: null, log: null }, true);
      await bout(2, 0, { winnerId: gid, loserId: rival, log: log(drink(rival), drink(gid)) });
      // Dungeon: each fight log of its run.
      const run = 'dungeon:301:wolf-den:1';
      await tx`insert into private.dungeon_runs(run_id,grouping_job_id,slot_index,dungeon_id,seed,assignment,created_at_ms)
        values(${run},${randomUUID()},301,'wolf-den','seed','{}',0)`;
      await tx`insert into private.dungeon_run_members(activity_id,run_id,seat) values(${dungeon},${run},0)`;
      await tx`insert into private.dungeon_results(run_id,simulation_job_id,plan,created_at_ms) values(${run},${randomUUID()},${tx.json({
        fights: [{ log: log(drink(gid)) }, { log: log(drink(rival)) }, { log: log() }, { log: log(drink(gid)) }] } as never)},0)`;
      const drunk = async (id: string) => (await tx`select private.activity_potions_drunk(${id}::uuid) as n`)[0].n;
      expect({ expedition: await drunk(expedition), arena: await drunk(arena), rival: await drunk(rivalArena), tournament: await drunk(tournament),
        dungeon: await drunk(dungeon), training: await drunk(training), unknown: await drunk(randomUUID()) })
        .toEqual({ expedition: 2, arena: 1, rival: 1, tournament: 2, dungeon: 2, training: 0, unknown: 0 });
    });
  });
});

// The settlement path of tests/db/expeditions.test.ts: an operator-placed v1 expedition at slot 300, planned and revealed through the
// real RPCs and settled through the real worker adapter.
async function expedition() {
  const owner = await account();
  const created = await database.createGladiator({ userId: owner.id }, creation('Trip ' + randomUUID().slice(0, 8)));
  if (!created.ok) throw new Error('create failed');
  const gid = created.value.gladiatorId, aid = randomUUID(), slot = 300;
  const state = async (): Promise<OwnerState> => (await owner.client.from('owner_state').select('state').single()).data!.state;
  const initial = await state();
  const prepared = prepareActivityV1({ gladiatorId: gid, slotIndex: slot, rulesVersion: 'v1', level: initial.progression.level, earnedPoints: 300,
    build: { ...initial.currentBuild, allocations: { strength: 150, agility: 5, vitality: 30, endurance: 5, precision: 5 } }, items: initial.inventory });
  const snapshot: ActivitySnapshot = { activityId: aid, gladiatorId: gid, slotIndex: slot, cutoffMs: slot * SLOT,
    choice: { kind: 'expedition', expeditionId: 'woodland' }, scheduleVersion: 1, ...prepared, build: prepared.snapshot,
    starting: { stamina: initial.stamina, level: initial.progression.level, xp: 0, earnedPoints: 300, unspentPoints: 105, league: 'bronze',
      rating: 1000, peakStrength: 28, tournamentOptIn: false } };
  await sql`insert into public.activities(id,gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,debited)
    values(${aid},${gid},${slot},${slot * SLOT},${(slot + 1) * SLOT},${sql.json(snapshot.choice)},'expedition','active',true)`;
  await sql`insert into private.activity_snapshots(activity_id,snapshot,seed,rules_version) values(${aid},${sql.json(snapshot as never)},'success','v1')`;
  await sql`select private.prepare_activity_jobs(${aid})`;
  const [job] = await claim('simulation');
  const plan = planExpedition(snapshot, job.seed, RULES_V1);
  expect(plan.success).toBe(true);
  expect(await rpc('commit_expedition_plan', { job_id: job.id, lease_token: job.token, plan })).toMatchObject({ ok: true });
  return { ...owner, gid, aid, plan, state };
}
/** Operator SQL: the stored plan's encounters gain a potion event by the gladiator (after the attack that opens each listed fight). */
async function addDrinks(aid: string, gid: string, encounters: number[]) {
  await sql.begin(async tx => {
    const [{ plan }] = await tx`select plan from private.expedition_plans where activity_id=${aid}`;
    for (const index of encounters) {
      const log = plan.encounters[index].battleLog as { events: AnyEvent[] };
      const at = log.events.findIndex(event => event.kind === 'attack');
      const opening = log.events[at] as AnyEvent & { elapsedMs: number };
      log.events = resequence([...log.events.slice(0, at + 1), { kind: 'potion', sequence: 0, elapsedMs: opening.elapsedMs, drinkerId: gid,
        belowPercent: 60, healthBefore: 1, healthAfter: 2 }, ...log.events.slice(at + 1)]);
    }
    await tx`alter table private.expedition_plans disable trigger guard_frozen`;
    await tx`update private.expedition_plans set plan=${tx.json(plan)} where activity_id=${aid}`;
    await tx`alter table private.expedition_plans enable trigger guard_frozen`;
  });
  expect((await sql`select private.activity_potions_drunk(${aid}::uuid) as n`)[0].n).toBe(encounters.length);
}
async function settle(aid: string) {
  for (let i = 0; i < 10; i++) {
    const jobs = await claim('reveal');
    if (!jobs.length) break;
    for (const job of jobs) expect(await complete(job, {})).toMatchObject({ ok: true });
  }
  const [job] = (await claim('settlement')).filter(lease => lease.activityId === aid);
  return worker.settle(aid, job.token);
}

describe('settlement spends the drunk potions', () => {
  beforeEach(() => resetWorld(300));
  it('removes the drunk potions at settlement, never more than are held, never from a listed stack, and settles either way (health potion)', async () => {
    // One drink: one unit off the first stack by item id; the later stack and the listed stack untouched.
    const one = await expedition();
    const [low, high, listed] = orderedIds(3);
    await addPotion(sql, one.gid, 2, low);
    await addPotion(sql, one.gid, 3, high);
    await addPotion(sql, one.gid, 4, listed, { kind: 'listing', referenceId: randomUUID() });
    await addDrinks(one.aid, one.gid, [0]);
    const before = await one.state();
    expect(await settle(one.aid)).toMatchObject({ ok: true, newGrants: 1, summary: { success: true } });
    expect(await healthPotions(one.gid)).toEqual([{ id: low, quantity: 1, reserved: null }, { id: high, quantity: 3, reserved: null },
      { id: listed, quantity: 4, reserved: 'listing' }]);
    expect((await one.state()).wallets.money).toBe(before.wallets.money + one.plan.rewards.money);
    // A retried settlement replays its receipt and takes nothing more.
    const [{ token }] = await sql`select lease_token as token from private.jobs where dedupe_key=${'settlement:' + one.aid}`;
    expect(await worker.settle(one.aid, token)).toMatchObject({ ok: true, newGrants: 0, replayed: true });
    expect((await healthPotions(one.gid))[0]).toEqual({ id: low, quantity: 1, reserved: null });

    // Two drinks but one unit left unlisted: that unit goes (its row deleted), the listed stack stays, nothing below 0.
    const two = await expedition();
    const [single, kept] = orderedIds(2);
    await addPotion(sql, two.gid, 1, single);
    await addPotion(sql, two.gid, 3, kept, { kind: 'listing', referenceId: randomUUID() });
    await addDrinks(two.aid, two.gid, [0, 1]);
    expect(await settle(two.aid)).toMatchObject({ ok: true, newGrants: 1 });
    expect(await healthPotions(two.gid)).toEqual([{ id: kept, quantity: 3, reserved: 'listing' }]);

    // Frozen, then sold before settlement (the real sell-item command): nothing is taken back, the settlement succeeds.
    const sold = await expedition();
    const [stack, held] = orderedIds(2);
    await addPotion(sql, sold.gid, 2, stack);
    await addPotion(sql, sold.gid, 5, held, { kind: 'listing', referenceId: randomUUID() });
    await addDrinks(sold.aid, sold.gid, [0]);
    expect(await send(sold.token, { kind: 'sell-item', operationId: randomUUID(), itemId: stack, quantity: 2 })).toMatchObject({ ok: true });
    const unsold = await sold.state();
    expect(await settle(sold.aid)).toMatchObject({ ok: true, newGrants: 1, summary: { success: true } });
    expect(await healthPotions(sold.gid)).toEqual([{ id: held, quantity: 5, reserved: 'listing' }]);
    expect((await sold.state()).wallets.money).toBe(unsold.wallets.money + sold.plan.rewards.money);
    expect(await sql`select activity_id from private.settled_slots where activity_id in (${one.aid},${two.aid},${sold.aid})`).toHaveLength(3);
  }, 60_000);
});

// Task 9b (Avi, 2026-11-21, "Set aside at cutoff"; closes the Task 9 review's list-and-cancel loophole): at the freeze an activity sets
// aside min(held, the most its fights can drink) health potions in public.potion_set_asides (an Expedition 3, a dungeon run 4, an Arena
// evening 3, one a bout since SQL35 section 3, a bracket's rounds, 30 at most before the bracket is known; Training and Rest none), and the frozen count is that same number.
// When the slot starts (phase 8) the activity keeps only what its fights may drink, none after a fallback to Rest. Until its settlement
// takes the drinks and releases it, listing, selling or discarding below the set-aside total answers conflict. A v3 slot cannot run in
// SQL34, so the freeze runs in rollback-only transactions relabelled v3 (as above), and operator SQL stands in for it where a command
// needs a committed set-aside.
type SetAside = { gid: string; units: number };
const setAsides = async (q: Sql = sql): Promise<SetAside[]> => (await q`select p.gladiator_id::text as gid, p.units
  from public.potion_set_asides p join public.activities a on a.id=p.activity_id and a.gladiator_id=p.gladiator_id
  order by p.gladiator_id`).map(row => ({ gid: row.gid as string, units: row.units as number }));
const sortedBy = <R extends { gid: string }>(rows: R[]) => [...rows].sort((a, b) => a.gid.localeCompare(b.gid));
/**
 * In a rollback-only transaction: the boundary of `slot` relabelled v3 (inactive), as if its rules were v3 from the cutoff. SQL35
 * (balance, section 1) fences a v3 boundary's preparations as v2's (same version, a valid v2-or-later result), so each completed
 * preparation of the slot becomes the v3 executor's own for its input relabelled v3, with no Training earlier in the day (these
 * gladiators start at the slot). The v3 row is SQL35's (on conflict do nothing, ruling R11).
 */
async function asV3(tx: TransactionSql, slot: number) {
  await tx`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
  await tx`update private.boundaries set rules_version='v3' where slot_index=${slot}`;
  await tx`alter table private.jobs disable trigger guard_job`;
  for (const job of await tx`select id,input from private.jobs where kind='prepare' and slot_index=${slot} and status='completed'`) {
    const input = { ...(job.input as PreparationInput), rulesVersion: 'v3', trainingActivitiesEarlierInDay: 0 };
    await tx`update private.jobs set rules_version='v3',input=${tx.json(input as never)},
      result=${tx.json(prepareActivity(input, RULES_V3) as never)} where id=${job.id}`;
  }
  await tx`alter table private.jobs enable trigger guard_job`;
}
function potionOf(rows: { gid: string; snapshot: Record<string, unknown> }[], gid: string): unknown {
  const row = rows.find(entry => entry.gid === gid)!;
  return has(row.snapshot, 'healthPotion') ? row.snapshot.healthPotion : 'absent';
}
/** Operator SQL standing in for a v3 freeze: the activity of `gid` at `slot` sets aside `units`. */
async function setAsideAt(gid: string, slot: number, units: number) {
  const rows = await sql`insert into public.potion_set_asides(activity_id,gladiator_id,units) select a.id,a.gladiator_id,${units}::int
    from public.activities a where a.gladiator_id=${gid} and a.slot_index=${slot} returning activity_id`;
  expect(rows).toHaveLength(1);
}
/** The same for a gladiator of today (its commands are not processing): an active Expedition in its current slot sets aside `units`. */
async function setAsideNow(gid: string, units: number) {
  const [{ slot }] = await sql`select processed_slot_index::int as slot from public.gladiators where id=${gid}`;
  await sql`insert into public.activities(gladiator_id,slot_index,starts_at_ms,ends_at_ms,requested,resolved_kind,status,debited)
    values(${gid},${slot},${slot * SLOT},${(slot + 1) * SLOT},${sql.json(WOODLAND)},'expedition','active',true)`;
  await setAsideAt(gid, slot, units);
}

describe('potions set aside for a fight', () => {
  it('sets aside the units an activity may drink at its cutoff, never more than held or than its fights (health potion)', async () => {
    await selectRules('v2');
    try {
      const many = await boundaryFighter({ firstSlot: 300, schedule: EXPEDITIONS }), few = await boundaryFighter({ firstSlot: 300, schedule: EXPEDITIONS });
      const resting = await boundaryFighter({ firstSlot: 300 });
      await addPotion(sql, many.gid, 10);
      await addPotion(sql, few.gid, 2);
      await addPotion(sql, resting.gid, 5);
      const token = await coordinatorLease();
      expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
      await completePreparations();
      await rollback(async tx => {
        await asV3(tx, 300);
        await tx`select private.boundary_snapshot(300)`;
        // 10 held: an Expedition's fights drink 3 at most, so 3 are frozen and set aside; 2 held: both. Training drinks none: nothing.
        const rows = await snapshotsAt(300, tx);
        expect(potionOf(rows, many.gid)).toEqual({ belowPercent: 40, count: 3 });
        expect(potionOf(rows, few.gid)).toEqual({ belowPercent: 40, count: 2 });
        expect(potionOf(rows, resting.gid)).toBe('absent');
        expect(await setAsides(tx)).toEqual(sortedBy([{ gid: many.gid, units: 3 }, { gid: few.gid, units: 2 }]));
        // Nothing leaves the bag at the cutoff.
        expect([...await tx`select (item->>'quantity')::int as quantity from public.item_instances where gladiator_id=${many.gid}
          and item->>'catalogId'='health-potion'`]).toEqual([{ quantity: 10 }]);
      });
      // The real v2 cutoff freezes and sets aside nothing.
      expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete' });
      expect((await snapshotsAt(300)).filter(row => has(row.snapshot, 'healthPotion'))).toEqual([]);
      expect(await setAsides()).toEqual([]);
      expect((await many.state()).healthPotionsSetAside).toBe(0);
    } finally {
      await selectRules('v1');
    }
  }, 60_000);

  it('sets aside for an Arena evening its three bouts or a bracket\'s most rounds, and keeps only the started bracket\'s rounds (health potion)', async () => {
    await resetWorld(T - 1);
    const big = await eveningEntrant(true), small = await eveningEntrant(true), third = await eveningEntrant(true);
    const out = await eveningEntrant(false), rival = await eveningEntrant(false);
    for (let stack = 0; stack < 4; stack++) await addPotion(sql, big.gid, 10);
    await addPotion(sql, small.gid, 2);
    await addPotion(sql, out.gid, 5);
    const token = await coordinatorLease();
    expect(await advance(T, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    await rollback(async tx => {
      await asV3(tx, T);
      await tx`select private.boundary_snapshot(${T})`;
      // T is a tournament evening: an opted-in Arena choice may enter a bracket, so until the bracket is known its most is the most rounds
      // a bracket can have (30); an opted-out one fights an Arena evening of three bouts, one potion a bout (SQL35 section 3, balance
      // Task 12). Holding none freezes nothing.
      const rows = await snapshotsAt(T, tx);
      expect([potionOf(rows, big.gid), potionOf(rows, small.gid), potionOf(rows, out.gid), potionOf(rows, third.gid)])
        .toEqual([{ belowPercent: 40, count: 30 }, { belowPercent: 40, count: 2 }, { belowPercent: 40, count: 3 }, 'absent']);
      expect(await setAsides(tx)).toEqual(sortedBy([{ gid: big.gid, units: 30 }, { gid: small.gid, units: 2 }, { gid: out.gid, units: 3 }]));
    });
    // The real v1 slot, with operator SQL writing what that v3 freeze wrote, after its phase 5. Phase 8 then keeps only what each started
    // activity may drink: the three-entrant bracket's 2 rounds, the opted-out entrant's three bouts.
    expect(await advance(T, token)).toMatchObject({ phase: 7, status: 'waiting', wait: 'pairing' });
    for (const [owner, count] of [[big, 30], [small, 2], [out, 3]] as const) {
      await freezePotion(owner.gid, T, { belowPercent: 40, count });
      await setAsideAt(owner.gid, T, count);
    }
    for (const job of await claim('pair')) expect(await complete(job, DEFAULT_EXECUTORS.v1.pair!(job) as PairingResult)).toMatchObject({ ok: true });
    expect(await advance(T, token)).toMatchObject({ phase: 9, status: 'complete' });
    expect(await sql`select rounds from private.tournaments where slot_index=${T}`).toEqual([{ rounds: 2 }]);
    expect(sortedBy([...await sql`select gladiator_id::text as gid, resolved_kind as kind from public.activities
      where gladiator_id in (${out.gid},${rival.gid})`] as unknown as { gid: string; kind: string }[]))
      .toEqual(sortedBy([{ gid: out.gid, kind: 'arena' }, { gid: rival.gid, kind: 'arena' }]));
    expect(await setAsides()).toEqual(sortedBy([{ gid: big.gid, units: 2 }, { gid: small.gid, units: 2 }, { gid: out.gid, units: 3 }]));
    // The frozen counts stay as frozen: the fights never drink more than their rounds or bouts allow.
    expect(potionOf(await snapshotsAt(T), big.gid)).toEqual({ belowPercent: 40, count: 30 });
  }, 120_000);

  it('releases the set-aside when an activity ends without settlement (health potion)', async () => {
    // public.activities moves only preparing -> active -> completed, and only private.settle_activity_core completes one (there is no
    // cancel or refund). The one way an activity's fights end unfought is a fallback to Rest at the cutoff (too little stamina): released
    // when the slot starts, before its player can act again.
    const tired = await boundaryFighter({ firstSlot: 300, stamina: 0, schedule: EXPEDITIONS });
    const fit = await boundaryFighter({ firstSlot: 300, schedule: EXPEDITIONS });
    for (const owner of [tired, fit]) await addPotion(sql, owner.gid, 5);
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    await rollback(async tx => {
      await asV3(tx, 300);
      await tx`select private.boundary_snapshot(300)`;
      expect(await setAsides(tx)).toEqual(sortedBy([{ gid: tired.gid, units: 3 }, { gid: fit.gid, units: 3 }]));
      await tx`select private.boundary_check_stamina(300)`;
      expect([...await tx`select gladiator_id::text as gid, resolved_kind as kind, fallback from public.activities where slot_index=300 order by gladiator_id`])
        .toEqual(sortedBy([{ gid: tired.gid, kind: 'rest', fallback: true }, { gid: fit.gid, kind: 'expedition', fallback: false }]));
      expect([...await tx`select private.boundary_pair(300) as wait`]).toEqual([{ wait: null }]);
      await tx`select private.boundary_start(300)`;
      expect(await setAsides(tx)).toEqual([{ gid: fit.gid, units: 3 }]);
    });

    // A settlement that finds its checkpoint already written grants nothing, and releases too.
    await resetWorld(300);
    const trip = await expedition();
    await addPotion(sql, trip.gid, 4);
    await sql`insert into public.potion_set_asides(activity_id,gladiator_id,units) values(${trip.aid},${trip.gid},3)`;
    await sql`insert into private.settled_slots(gladiator_id,slot_index,activity_id,receipt_id,resolved_kind,settled_at_ms)
      values(${trip.gid},300,${trip.aid},${randomUUID()},'expedition',0)`;
    expect(await settle(trip.aid)).toMatchObject({ ok: true, newGrants: 0, replayed: true });
    expect(await setAsides()).toEqual([]);
    expect((await trip.state()).healthPotionsSetAside).toBe(0);
  }, 60_000);

  it('sets aside once on a replayed boundary (health potion)', async () => {
    const owner = await boundaryFighter({ firstSlot: 300, schedule: EXPEDITIONS });
    await addPotion(sql, owner.gid, 10);
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, status: 'waiting', wait: 'preparation' });
    await completePreparations();
    await rollback(async tx => {
      await asV3(tx, 300);
      // Phase 5 again finds the activity written and skips it; phase 8 again keeps the same units.
      for (let run = 0; run < 2; run++) await tx`select private.boundary_snapshot(300)`;
      expect(await setAsides(tx)).toEqual([{ gid: owner.gid, units: 3 }]);
      await tx`select private.boundary_check_stamina(300)`;
      await tx`select private.boundary_pair(300)`;
      await tx`select private.boundary_start(300)`;
      const [{ id }] = await tx`select id from public.activities where gladiator_id=${owner.gid} and slot_index=300`;
      await tx`select private.prepare_activity_jobs(${id})`;
      expect(await setAsides(tx)).toEqual([{ gid: owner.gid, units: 3 }]);
      // One row per activity: a second is refused by its key.
      await expect(tx.savepoint(sp => sp`insert into public.potion_set_asides(activity_id,gladiator_id,units) values(${id},${owner.gid},1)`))
        .rejects.toThrow(/duplicate key/);
      expect(await setAsides(tx)).toEqual([{ gid: owner.gid, units: 3 }]);
    });
    expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete' });
    expect(await advance(300, token)).toMatchObject({ phase: 9, status: 'complete', replayed: true });
    expect(await setAsides()).toEqual([]);
  }, 60_000);

  it('refuses to list, sell or discard set-aside potions and allows the rest (health potion)', async () => {
    // The Marketplace lists a whole stack. Stacks of 3 and 2 held, 3 set aside: listing the 3 would leave 2 (conflict); the 2 leaves 3.
    const lister = await planner();
    const [three, two] = orderedIds(2);
    await addPotion(sql, lister.gid, 3, three);
    await addPotion(sql, lister.gid, 2, two);
    await setAsideNow(lister.gid, 3);
    expect((await lister.state()).healthPotionsSetAside).toBe(3);
    const list = (itemId: string) => send(lister.token, { kind: 'create-listing', operationId: randomUUID(), itemId, price: 20 });
    expect(await list(three)).toEqual({ ok: false, code: 'conflict' });
    expect(await list(two)).toMatchObject({ ok: true });
    expect(await healthPotions(lister.gid)).toEqual([{ id: three, quantity: 3, reserved: null }, { id: two, quantity: 2, reserved: 'listing' }]);
    // Now none is spare: not one unit of the 3 goes to the merchant or the bin.
    expect(await send(lister.token, { kind: 'sell-item', operationId: randomUUID(), itemId: three, quantity: 1 })).toEqual({ ok: false, code: 'conflict' });
    expect(await send(lister.token, { kind: 'discard-item', operationId: randomUUID(), itemId: three, quantity: 1 })).toEqual({ ok: false, code: 'conflict' });

    // The merchant: 5 held, 3 set aside: selling 3 is refused, 2 allowed (6 gold each), then none.
    const seller = await planner();
    const stack = await addPotion(sql, seller.gid, 5);
    await setAsideNow(seller.gid, 3);
    const sell = (quantity: number) => send(seller.token, { kind: 'sell-item', operationId: randomUUID(), itemId: stack, quantity });
    const before = (await seller.state()).wallets.money;
    expect(await sell(3)).toEqual({ ok: false, code: 'conflict' });
    expect(await sell(2)).toMatchObject({ ok: true, value: { quantity: 2, remainingQuantity: 3, moneyCredit: 12 } });
    expect(await sell(1)).toEqual({ ok: false, code: 'conflict' });
    expect((await seller.state()).wallets.money).toBe(before + 12);
    // Stamina potions are not set aside: they sell and drink as before. A potion is never salvaged (invalid, as before).
    const stamina = randomUUID(), entry = CATALOG_V1.potions['stamina-potion'];
    await sql`insert into public.item_instances values(${stamina},${seller.gid},${sql.json({ id: stamina, ownerId: seller.gid, catalogId: 'stamina-potion',
      catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity, stats: entry.stats, quantity: 3, origin: 'shop', binding: entry.binding, reservation: null } as never)})`;
    expect(await send(seller.token, { kind: 'sell-item', operationId: randomUUID(), itemId: stamina, quantity: 1 })).toMatchObject({ ok: true });
    await sql`update public.gladiators set stamina_current=50 where id=${seller.gid}`;
    expect(await send(seller.token, { kind: 'drink-stamina-potion', operationId: randomUUID() })).toMatchObject({ ok: true });
    expect(await send(seller.token, { kind: 'salvage-item', operationId: randomUUID(), itemId: stack })).toEqual({ ok: false, code: 'invalid' });
    expect(await healthPotions(seller.gid)).toEqual([{ id: stack, quantity: 3, reserved: null }]);

    // Discard likewise: 5 held, 3 set aside.
    const binner = await planner();
    const pile = await addPotion(sql, binner.gid, 5);
    await setAsideNow(binner.gid, 3);
    const discard = (quantity: number) => send(binner.token, { kind: 'discard-item', operationId: randomUUID(), itemId: pile, quantity });
    expect(await discard(3)).toEqual({ ok: false, code: 'conflict' });
    expect(await discard(2)).toMatchObject({ ok: true, value: { quantity: 2, remainingQuantity: 3 } });
    expect(await discard(1)).toEqual({ ok: false, code: 'conflict' });
    expect(await healthPotions(binner.gid)).toEqual([{ id: pile, quantity: 3, reserved: null }]);
  }, 60_000);
});

describe('the set-aside at settlement', () => {
  beforeEach(() => resetWorld(300));
  it('closes the list-and-cancel loophole (health potion)', async () => {
    const trip = await expedition();
    const stack = await addPotion(sql, trip.gid, 4);
    // Operator SQL stands in for the v3 freeze (run for real above): 4 held, the Expedition sets aside 3.
    await sql`insert into public.potion_set_asides(activity_id,gladiator_id,units) values(${trip.aid},${trip.gid},3)`;
    expect((await trip.state()).healthPotionsSetAside).toBe(3);
    const list = () => send(trip.token, { kind: 'create-listing', operationId: randomUUID(), itemId: stack, price: 20 });
    // The loophole began by listing the stack after the cutoff, so that settlement found nothing to take. Refused now.
    expect(await list()).toEqual({ ok: false, code: 'conflict' });
    expect(await healthPotions(trip.gid)).toEqual([{ id: stack, quantity: 4, reserved: null }]);
    // The fights drank 2: settlement takes them from the stack and releases the set-aside in the same transaction.
    await addDrinks(trip.aid, trip.gid, [0, 1]);
    expect(await settle(trip.aid)).toMatchObject({ ok: true, newGrants: 1, summary: { success: true } });
    expect(await healthPotions(trip.gid)).toEqual([{ id: stack, quantity: 2, reserved: null }]);
    expect(await setAsides()).toEqual([]);
    expect((await trip.state()).healthPotionsSetAside).toBe(0);
    // Afterwards the whole remainder can be listed, and a cancel gives it back.
    const listed = await list();
    expect(listed).toMatchObject({ ok: true });
    expect(await healthPotions(trip.gid)).toEqual([{ id: stack, quantity: 2, reserved: 'listing' }]);
    expect(await send(trip.token, { kind: 'cancel-listing', operationId: randomUUID(), listingId: listed.value!.listingId })).toMatchObject({ ok: true });
    expect(await healthPotions(trip.gid)).toEqual([{ id: stack, quantity: 2, reserved: null }]);
  }, 60_000);
});
