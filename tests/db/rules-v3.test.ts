import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import { account, admin, anonymous, creation, request, sql } from '../fixtures/db.ts';
import { advance, claim, coordinatorLease, fighter, resetWorld, rpc, runBoundary, settleDue, SLOT, type Choices } from '../fixtures/boundary.ts';
import { createDatabase, createWorkerDatabase } from '../../supabase/functions/_shared/backend/database.ts';
import { DEFAULT_EXECUTORS } from '../../supabase/functions/_shared/backend/jobs.ts';
import { handleCommand } from '../../supabase/functions/_shared/backend/commands.ts';
import { makeVerifier } from '../../supabase/functions/_shared/backend/auth.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { arenaOutcomes, eveningRating, type ArenaAssignment } from '../../supabase/functions/_shared/domain/arena.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { ItemInstance } from '../../supabase/functions/_shared/contracts/reads.ts';

// 2.0 balance Task 10 (plan docs/superpowers/plans/2026-11-17-2.0-balance.md, SQL35 section 1): the retained v3 row, the
// v2-or-later capability helper the database tests v2 capabilities with (economy, dungeons, bots, free tournaments), and the
// fenced, owner-only switch from v2 to v3. A boundary, snapshot, job or tournament keeps the version it was frozen with, so v2
// work left open across the switch completes with the v2 executors and the next boundary opens under v3 (Review Focus 1).

type SwitchResult = { ok: true; version: 'v3'; switchedAtMs: number; replayed: boolean };
const switchNow = async (q: TransactionSql | typeof sql = sql): Promise<SwitchResult> =>
  (await q`select private.switch_to_rules_v3() as r`)[0].r;
/** The source's own statement (SQL35 section 1): the inactive v3 row. The shared resetWorld fixture deletes it. */
const retainV3 = () => sql`insert into private.rules_versions(version,active) values('v3',false) on conflict do nothing`;
async function activate(version: 'v1' | 'v2' | 'v3') {
  await sql.begin(async tx => {
    await tx`update private.rules_versions set active=false where active`;
    expect(await tx`update private.rules_versions set active=true where version=${version} returning version`).toHaveLength(1);
  });
}
const databaseNow = async () => Number((await sql`select floor(extract(epoch from clock_timestamp())*1000)::text as ms`)[0].ms);
const revision = async () => Number((await sql`select revision::text as r from public.world_revision_state where singleton`)[0].r);
/** The switch's whole durable footprint; refusals must leave every part unchanged. */
async function footprint() {
  const [{ present }] = await sql`select to_regclass('private.rules_switches') is not null as present`;
  return {
    rules: (await sql`select version,active from private.rules_versions order by version`).map(r => ({ ...r })),
    mirror: (await sql`select revision::text,rules_version from public.world_revision_state`).map(r => ({ ...r })),
    switches: present ? (await sql`select * from private.rules_switches order by version`).map(r => ({ ...r })) : [],
  };
}
const ROLLBACK = new Error('rollback-only');
async function rollback(run: (tx: TransactionSql) => Promise<void>) {
  await sql.begin(async tx => { await run(tx); throw ROLLBACK; }).catch(error => { if (error !== ROLLBACK) throw error; });
}

beforeEach(() => resetWorld(null));
afterEach(async () => {
  // The stored switch references the v3 row, which the next resetWorld deletes: clear it first (missing schema stays a RED).
  if ((await sql`select to_regclass('private.rules_switches') is not null as present`)[0].present) await sql`truncate private.rules_switches`;
  await activate('v1');
});
// Leave the source's state: the shared reset deletes every version but v1 and v2, so the inactive v3 row is restored.
afterAll(async () => { await resetWorld(null); await retainV3(); await sql.end(); });

describe('the rules switch (2.0)', () => {
  it('refuses the switch with an open boundary, another active version or no v3 row (55000)', async () => {
    await resetWorld(299);
    await fighter();
    // v1 active (the shared reset), v3 retained: only v2 may be switched from.
    await retainV3();
    let before = await footprint();
    await expect(switchNow()).rejects.toMatchObject({ code: '55000', message: 'unexpected rules version' });
    expect(await footprint()).toEqual(before);
    // v2 active, the v3 row missing.
    await sql`delete from private.rules_versions where version='v3'`;
    await activate('v2');
    before = await footprint();
    await expect(switchNow()).rejects.toMatchObject({ code: '55000', message: 'missing v3' });
    expect(await footprint()).toEqual(before);
    // Every condition but the isolation level holds.
    await retainV3();
    before = await footprint();
    for (const isolation of ['repeatable read', 'serializable'] as const) {
      await expect(sql.begin(`isolation level ${isolation}`, tx => switchNow(tx)))
        .rejects.toMatchObject({ code: '55000', message: 'unsupported transaction isolation' });
    }
    expect(await footprint()).toEqual(before);
    // An open boundary: slot 300 waits for its preparation.
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    before = await footprint();
    await expect(switchNow()).rejects.toMatchObject({ code: '55000', message: 'open boundary' });
    expect(await footprint()).toEqual(before);
    expect(await sql`select rules_version from private.boundaries where slot_index=300`).toEqual([{ rules_version: 'v2' }]);
  });

  it('switches once and replays', async () => {
    await resetWorld(299);
    await fighter();
    await retainV3();
    await activate('v2');
    const before = await revision(), earliest = await databaseNow();
    const result = await switchNow();
    const latest = await databaseNow();
    expect(result).toEqual({ ok: true, version: 'v3', switchedAtMs: expect.any(Number), replayed: false });
    expect(result.switchedAtMs).toBeGreaterThanOrEqual(earliest);
    expect(result.switchedAtMs).toBeLessThanOrEqual(latest);
    expect(await sql`select version,active from private.rules_versions order by version`).toEqual([
      { version: 'v1', active: false }, { version: 'v2', active: false }, { version: 'v3', active: true }]);
    expect(await sql`select private.active_rules_version() as version`).toEqual([{ version: 'v3' }]);
    // The deferred mirror publishes the version at commit. The switch and the changed Pioneer profile may both advance the revision.
    const published = await anonymous.from('world_revision').select('*').single();
    expect(published.error).toBeNull();
    expect(published.data!.rules_version).toBe('v3');
    expect(await revision()).toBeGreaterThan(before);
    expect(await sql`select version,switched_at_ms::float8 as at,result from private.rules_switches`)
      .toEqual([{ version: 'v3', at: result.switchedAtMs, result }]);
    const stored = await footprint();
    // A second call answers the stored result, with no second bump or record.
    expect(await switchNow()).toEqual({ ...result, replayed: true });
    expect(await footprint()).toEqual(stored);
    // The stored result answers before any refusal: here an open boundary, which now opens under v3.
    const token = await coordinatorLease();
    expect(await advance(300, token)).toMatchObject({ phase: 4, wait: 'preparation' });
    expect(await sql`select rules_version from private.boundaries where slot_index=300`).toEqual([{ rules_version: 'v3' }]);
    expect(await switchNow()).toEqual({ ...result, replayed: true });
    expect((await footprint()).switches).toEqual(stored.switches);
  });

  it('counts v3 as v2 or later in the season prizes and the salvage sale', async () => {
    expect(await sql`select v as version,private.rules_at_least_v2(v) as later from unnest(array['v1','v2','v3','v9',null]::text[]) with ordinality u(v,n) order by n`)
      .toEqual([{ version: 'v1', later: false }, { version: 'v2', later: true }, { version: 'v3', later: true },
        { version: 'v9', later: false }, { version: null, later: false }]);
    // A season opened under v3 pays v2's table in the four leagues (section 5 adds Platinum and Diamond); an unknown version, none.
    for (const league of ['bronze', 'silver', 'gold', 'champion']) {
      const [{ v2, v3 }] = await sql`select private.season_prizes('v2',${league}) as v2,private.season_prizes('v3',${league}) as v3`;
      expect(v2, league).not.toBeNull();
      expect(v3, league).toEqual(v2);
    }
    expect(await sql`select private.season_prizes('v9','gold') as prizes`).toEqual([{ prizes: null }]);

    // Salvage sells at 4 under v3 as under v2; a sale prepared for the other version is stale (retryable), not invalid.
    const database = createDatabase(admin), owner = await account();
    const created = await database.createGladiator({ userId: owner.id }, creation('Seller ' + randomUUID().slice(0, 8)));
    if (!created.ok) throw new Error('creation failed');
    const gid = created.value.gladiatorId, id = randomUUID(), entry = CATALOG_V1.salvage;
    const stack: ItemInstance = { id, ownerId: gid, catalogId: entry.id, catalogVersion: CATALOG_V1.version, tier: entry.tier,
      rarity: entry.rarity, stats: entry.stats, quantity: 6, origin: 'expedition', binding: entry.binding, reservation: null };
    await sql`insert into public.item_instances(id,gladiator_id,item) values(${id},${gid},${sql.json(stack as never)})`;
    const sell = () => ({ kind: 'sell-item' as const, operationId: randomUUID(), itemId: id, quantity: 3 });
    const raw = async (preparation: unknown) => { const command = sell();
      return (await sql`select public.sell_item(${owner.id},${command.operationId},${sql.json({ command, prepared: preparation } as never)}) as r`)[0].r; };
    const salvage = (rulesVersion: string) => ({ catalogId: entry.id, catalogVersion: CATALOG_V1.version, unitValue: 4, rulesVersion });
    const send = async () => (await handleCommand(request(owner.token, sell()), { database, verifyActor: makeVerifier(anonymous),
      allowedOrigins: ['http://127.0.0.1:3000'] })).json();
    const receipts = async () => (await sql`select count(*)::int as n from public.operation_receipts where owner_id=${owner.id}`)[0].n;
    await retainV3();
    await activate('v2');
    let written = await receipts();
    expect(await raw(salvage('v3'))).toEqual({ ok: false, code: 'unavailable' });
    expect(await receipts()).toBe(written);
    expect(await switchNow()).toMatchObject({ ok: true, version: 'v3' });
    written = await receipts();
    expect(await raw(salvage('v2'))).toEqual({ ok: false, code: 'unavailable' });
    expect(await receipts()).toBe(written);
    // The real command, prepared by the Edge code with the active rules (v3).
    expect(await send()).toMatchObject({ ok: true, value: { itemId: id, quantity: 3, remainingQuantity: 3, moneyCredit: 12 } });
    expect(await raw(salvage('v3'))).toMatchObject({ ok: true, value: { quantity: 3, remainingQuantity: 0, moneyCredit: 12 } });
    expect(await sql`select money::int from public.wallets where gladiator_id=${gid}`).toEqual([{ money: 100 + 24 }]);
  });
});

/** Slot 300 is a morning; 302 the Saturday 18:40 UTC evening, a tournament slot in every version (spec §8.2). */
const DAY = [300, 301, 302] as const;
const REST = { kind: 'rest' } as const;
const wolfDen = { kind: 'dungeon', dungeonId: 'wolf-den' } as const;
const woodland = { kind: 'expedition', expeditionId: 'woodland' } as const;
const day = (morning: unknown, afternoon: unknown, evening: unknown): Choices => ({ morning, afternoon, evening });

/** Runs the worker for `slot` until every activity of the slot is completed (all its jobs are historical, so due). */
async function drain(slot: number, token: string) {
  for (let round = 0; round < 40; round++) {
    const report = await settleDue(slot, token);
    expect(report.failed, `slot ${slot} round ${round}`).toBe(0);
    const [{ open }] = await sql`select count(*)::int as open from public.activities where slot_index=${slot} and status<>'completed'`;
    if (open === 0) return;
  }
  throw new Error(`slot ${slot} did not settle`);
}
type Participant = Record<string, unknown>;
/** Every participant of every battle or party log inside a job result (expedition stages, dungeon fights, Arena and tournament bouts). */
function participantsOf(value: unknown): Participant[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(participantsOf);
  const record = value as Record<string, unknown>;
  const own = Array.isArray(record.participants) && typeof record.rulesVersion === 'string' ? record.participants as Participant[] : [];
  return [...own, ...Object.values(record).flatMap(participantsOf)];
}
function logVersions(value: unknown): string[] {
  if (!value || typeof value !== 'object') return [];
  if (Array.isArray(value)) return value.flatMap(logVersions);
  const record = value as Record<string, unknown>;
  const own = Array.isArray(record.participants) && typeof record.rulesVersion === 'string' ? [record.rulesVersion] : [];
  return [...own, ...Object.values(record).flatMap(logVersions)];
}
const slotJobs = (slots: readonly number[]) => sql`select kind,rules_version as version,status,input,result from private.jobs
  where slot_index in ${sql(slots)} order by slot_index,kind,dedupe_key`;
const activitiesOf = (gid: string) => sql`select a.slot_index::int as slot,a.resolved_kind as resolved,a.status,s.rules_version as version,
  s.snapshot->>'rulesVersion' as "snapshotVersion",a.summary from public.activities a join private.activity_snapshots s on s.activity_id=a.id
  where a.gladiator_id=${gid} order by a.slot_index`;

describe('rules v3 at work', () => {
  it('runs a whole v3 game day', async () => {
    await resetWorld(299);
    const trainee = await fighter({ schedule: day({ kind: 'training' }, { kind: 'training' }, REST) });
    const rester = await fighter({ schedule: day(REST, REST, REST) });
    const traveler = await fighter({ schedule: day(woodland, REST, REST) });
    const party: Awaited<ReturnType<typeof fighter>>[] = [];
    for (let seat = 0; seat < 3; seat++) party.push(await fighter({ schedule: day(REST, wolfDen, REST) }));
    await sql`update public.gladiators set level=3 where id in ${sql(party.map(member => member.gid))}`;
    await retainV3();
    await activate('v2');
    expect(await switchNow()).toMatchObject({ ok: true, version: 'v3', replayed: false });

    // Dungeon commands are accepted in the afternoon (only) under v3: edit-schedule and edit-day-schedule, rolled back.
    await rollback(async tx => {
      await tx.unsafe(`create or replace function private.planning_now_ms() returns bigint language sql volatile security invoker
        set search_path='' as 'select ${299 * SLOT + 1}::bigint'`);
      const [member] = party;
      await tx`update public.gladiators set level=7 where id=${member.gid}`;
      const save = async (fn: 'edit_schedule' | 'edit_day_schedule', command: Record<string, unknown>) => {
        const operationId = randomUUID(), input = tx.json({ command: { ...command, operationId }, prepared: null } as never);
        return fn === 'edit_schedule' ? (await tx`select public.edit_schedule(${member.id},${operationId},${input}) as r`)[0].r
          : (await tx`select public.edit_day_schedule(${member.id},${operationId},${input}) as r`)[0].r;
      };
      expect(await save('edit_schedule', { kind: 'edit-schedule', expectedVersion: 1, phase: 'morning', choice: wolfDen }))
        .toMatchObject({ ok: false, code: 'invalid' });
      expect(await save('edit_day_schedule', { kind: 'edit-day-schedule', expectedVersion: 1, day: day(wolfDen, REST, REST) }))
        .toMatchObject({ ok: false, code: 'invalid' });
      expect(await save('edit_schedule', { kind: 'edit-schedule', expectedVersion: 1, phase: 'afternoon', choice: { ...wolfDen, dungeonId: 'raider-stronghold' } }))
        .toMatchObject({ ok: true, value: { version: 2 } });
      expect(await save('edit_day_schedule', { kind: 'edit-day-schedule', expectedVersion: 2, day: day({ kind: 'training' }, wolfDen, REST) }))
        .toMatchObject({ ok: true, value: { version: 3 } });
    });

    const token = await coordinatorLease();
    for (const slot of DAY) {
      expect(await runBoundary(slot, token), `slot ${slot}`).toMatchObject({ status: 'complete' });
      await drain(slot, token);
    }
    expect(await sql`select slot_index::int as slot,rules_version as version from private.boundaries order by slot_index`)
      .toEqual(DAY.map(slot => ({ slot, version: 'v3' })));
    const jobs = await slotJobs(DAY);
    expect(new Set(jobs.map(job => `${job.version}:${job.status}`))).toEqual(new Set(['v3:completed']));
    expect(new Set(jobs.map(job => job.kind))).toEqual(new Set(['prepare', 'pair', 'simulation', 'reveal', 'settlement']));
    // The fights ran with the v3 executors: every log is v3 and every fighter carries its Arena aim (PvE fighters 0).
    const logged = jobs.flatMap(job => participantsOf(job.result));
    expect(logged.length).toBeGreaterThan(0);
    expect(new Set(jobs.flatMap(job => logVersions(job.result)))).toEqual(new Set(['v3']));
    for (const participant of logged) expect(participant).toHaveProperty('arenaHitBonus');

    const kinds = async (gid: string) => (await activitiesOf(gid)).map(row => ({ slot: row.slot, resolved: row.resolved, status: row.status,
      version: row.version, snapshotVersion: row.snapshotVersion }));
    const settled = (resolved: [string, string, string]) => DAY.map((slot, index) => ({ slot, resolved: resolved[index], status: 'completed',
      version: 'v3', snapshotVersion: 'v3' }));
    expect(await kinds(trainee.gid)).toEqual(settled(['training', 'training', 'rest']));
    expect(await kinds(rester.gid)).toEqual(settled(['rest', 'rest', 'rest']));
    expect(await kinds(traveler.gid)).toEqual(settled(['expedition', 'rest', 'rest']));
    for (const member of party) expect(await kinds(member.gid)).toEqual(settled(['rest', 'dungeon', 'rest']));
    expect((await trainee.row()).earned).toBeGreaterThan(10);
    expect((await activitiesOf(traveler.gid))[0].summary).toMatchObject({ resolvedKind: 'expedition', rewards: { xp: expect.any(Number) } });

    // One three-human run, its plan frozen under v3 with the entry boss.
    const runs = await sql`select r.run_id,(select count(*)::int from private.dungeon_run_members m where m.run_id=r.run_id) as members,
      p.plan from private.dungeon_runs r join private.dungeon_results p using(run_id)`;
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ members: 3, plan: { rulesVersion: 'v3', dungeonId: 'wolf-den', boss: expect.any(Object) } });
    expect(await sql`select activity_id from private.dungeon_run_members where run_id=${runs[0].run_id} and activity_id is not null`).toHaveLength(3);
    expect(await sql`select count(*)::int as n from private.settled_slots where slot_index in ${sql(DAY)}`)
      .toEqual([{ n: 3 * (3 + party.length) }]);
  }, 180_000);

  // The v3 evening of that day (slot 302, a tournament slot), end to end: the pairing job sends the 54-slot history window (the v3
  // worker refuses v2's 18-slot input as invalid-input, Task 10 evidence green-db-third-evening-diag.log), the real worker pairs two
  // regular entrants into a three-bout evening beside a two-entrant bracket (SQL35 section 3, Task 12), and every bout's v3 simulation
  // is accepted; each entrant's three bouts are revealed at minute 60 and settled together at minute 80, and its history lists them
  // one row a bout (section 4, Task 13).
  it('pairs, simulates, reveals and settles the v3 evening of that day: Arena with two entrants and a tournament slot', async () => {
    await resetWorld(301);
    const evening = (choice: unknown) => fighter({ firstSlot: 302, schedule: day(REST, REST, choice) });
    const regular = [await evening({ kind: 'arena' }), await evening({ kind: 'arena' })];
    const bracket = [await evening({ kind: 'arena' }), await evening({ kind: 'arena' })];
    await sql`update public.gladiators set tournament_opt_in=true where id in ${sql(bracket.map(entrant => entrant.gid))}`;
    await retainV3();
    await activate('v2');
    expect(await switchNow()).toMatchObject({ ok: true, version: 'v3', replayed: false });
    const token = await coordinatorLease();
    expect(await runBoundary(302, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select rules_version as version,status,input->'historyFromSlot' as "from" from private.jobs where kind='pair' and slot_index=302`)
      .toEqual([{ version: 'v3', status: 'completed', from: 302 - 54 }]);
    expect(await sql`select rules_version as version,size from private.tournaments where slot_index=302`).toEqual([{ version: 'v3', size: 2 }]);
    // The regular evening: the two humans meet in round 1, then each fights a sentinel in rounds 2 and 3 (never the same human twice).
    expect(await sql`select round::int,kind,count(*)::int as n from private.arena_assignments where slot_index=302 group by round,kind order by round,kind`)
      .toEqual([{ round: 1, kind: 'human', n: 1 }, { round: 2, kind: 'npc', n: 2 }, { round: 3, kind: 'npc', n: 2 }]);
    for (const entrant of regular) {
      expect(await sql`select x.round::int from private.arena_assignment_sides s join private.arena_assignments x on x.battle_id=s.battle_id
        join public.activities a on a.id=s.activity_id where a.gladiator_id=${entrant.gid} order by x.round`).toEqual([{ round: 1 }, { round: 2 }, { round: 3 }]);
    }
    for (const entrant of bracket) {
      expect((await activitiesOf(entrant.gid)).map(row => row.resolved)).toEqual(['tournament']);
    }
    // Every bout's simulation (the five evening bouts and the bracket's final), each Arena bout with its round, runs with the v3 executors
    // and is accepted (the worker of runBoundary may already have run some of them).
    const worker = createWorkerDatabase(admin);
    for (let jobs = await claim('simulation'); jobs.length; jobs = await claim('simulation')) {
      for (const job of jobs) {
        expect(job.rulesVersion).toBe('v3');
        if ((job.snapshot as { kind?: string }).kind === 'arena') expect(job.snapshot).toMatchObject({ round: expect.any(Number) });
        const result = await DEFAULT_EXECUTORS.v3.simulation!(job, { database: worker });
        expect(await rpc('complete_job', { job_id: job.id, lease_token: job.token, result })).toMatchObject({ ok: true });
      }
    }
    expect(await sql`select status,count(*)::int as n from private.jobs where kind='simulation' and slot_index=302 group by status`)
      .toEqual([{ status: 'completed', n: 6 }]);
    const logs = await sql`select r.log from private.arena_results r join private.arena_assignments x on x.battle_id=r.battle_id where x.slot_index=302`;
    expect(logs).toHaveLength(5);
    for (const { log } of logs) {
      expect(log.rulesVersion).toBe('v3');
      for (const participant of log.participants) expect(participant).toHaveProperty('arenaHitBonus');
    }

    // Revealed at minute 60 and settled at minute 80 (Task 13): each regular entrant's three bouts are its stages 1-3, each with its own
    // log, before its results (stage 4); its accepted outcomes and its summary are the domain's (arena.ts arenaOutcomes per bout under
    // its frozen seed, eveningRating once); its history lists one row a bout.
    await drain(302, token);
    for (const entrant of regular) {
      const [activity] = await sql`select id::text,summary,starts_at_ms::float8 as starts,ends_at_ms::float8 as ends from public.activities
        where gladiator_id=${entrant.gid} and slot_index=302`;
      const bouts = await sql`select x.round::int as round,x.kind,x.seed,x.assignment,s.side::int as side,r.log,r.outcomes->(s.side::integer) as outcome
        from private.arena_assignment_sides s join private.arena_assignments x on x.battle_id=s.battle_id join private.arena_results r on r.battle_id=x.battle_id
        where s.activity_id=${activity.id} order by x.round`;
      expect(bouts.map(bout => bout.round)).toEqual([1, 2, 3]);
      const stages = await sql`select ordinal::int,stage->>'kind' as kind,reveal_at_ms::float8 as reveal,stage->'battleLog' as log from public.activity_stages
        where activity_id=${activity.id} order by ordinal`;
      const minute60 = activity.starts + 3_600_000;
      expect(stages.map(stage => [stage.ordinal, stage.kind, stage.reveal])).toEqual([[0, 'staging', activity.starts], [1, 'bout', minute60],
        [2, 'bout', minute60], [3, 'bout', minute60], [4, 'return', activity.ends]]);
      expect(stages.slice(1, 4).map(stage => stage.log)).toEqual(bouts.map(bout => bout.log));
      const outcomes = bouts.map(bout => arenaOutcomes(bout.assignment as ArenaAssignment, bout.log, bout.seed)[bout.side]);
      expect(bouts.map(bout => bout.outcome)).toEqual(JSON.parse(JSON.stringify(outcomes)));
      const before = bouts[0].assignment.sides[bouts[0].side].rating as number;
      const after = eveningRating(before, outcomes.map(outcome => outcome.ratingDelta), RULES_V3);
      const won = outcomes.filter(outcome => outcome.success).length;
      expect(activity.summary).toMatchObject({ resolvedKind: 'arena', result: won >= 2 ? 'victory' : 'defeat', success: won >= 2, ratingDelta: after - before,
        rewards: { money: 0, xp: 0, renown: outcomes.reduce((sum, outcome) => sum + outcome.rewards.renown, 0) },
        bouts: outcomes.map((outcome, i) => ({ round: i + 1, kind: bouts[i].kind, result: outcome.result, renown: outcome.rewards.renown, ratingDelta: outcome.ratingDelta })) });
      expect((await sql`select rating::int from private.arena_ratings where gladiator_id=${entrant.gid} and season_index=${bouts[0].assignment.seasonId}`)
        .map(row => row.rating)).toEqual([after]);
      expect((await sql`select entry_id,result from public.gladiator_history_page(${entrant.gid}::uuid,'arena')`).map(row => ({ ...row })))
        .toEqual(outcomes.map((outcome, i) => ({ entry_id: `${activity.id}:${i + 1}`, result: outcome.result })));
    }
  }, 180_000);

  it('settles v2 work left open across the switch with v2', async () => {
    await resetWorld(301);
    const evening = (choice: unknown) => fighter({ firstSlot: 302, schedule: day(REST, REST, choice) });
    const traveler = await evening(woodland);
    const regular = [await evening({ kind: 'arena' }), await evening({ kind: 'arena' })];
    const bracket = [await evening({ kind: 'arena' }), await evening({ kind: 'arena' })];
    await sql`update public.gladiators set tournament_opt_in=true where id in ${sql(bracket.map(entrant => entrant.gid))}`;
    const morning = await fighter({ firstSlot: 302, schedule: day({ kind: 'training' }, REST, REST) });
    await retainV3();
    await activate('v2');
    const token = await coordinatorLease();
    expect(await runBoundary(302, token)).toMatchObject({ status: 'complete' });
    // Published, nothing settled: its simulations, reveals and settlements stay open across the switch.
    const open = await sql`select kind,count(*)::int as n from private.jobs where slot_index=302 and status<>'completed' group by kind order by kind`;
    expect(open.map(row => row.kind)).toEqual(expect.arrayContaining(['settlement', 'simulation']));
    expect(await sql`select * from private.settled_slots where slot_index=302`).toEqual([]);

    expect(await switchNow()).toMatchObject({ ok: true, version: 'v3', replayed: false });
    await drain(302, token);
    const jobs = await slotJobs([302]);
    expect(new Set(jobs.map(job => `${job.version}:${job.status}`))).toEqual(new Set(['v2:completed']));
    expect(new Set(jobs.flatMap(job => logVersions(job.result)))).toEqual(new Set(['v2']));
    const logged = jobs.flatMap(job => participantsOf(job.result));
    expect(logged.length).toBeGreaterThan(0);
    for (const participant of logged) expect(participant).not.toHaveProperty('arenaHitBonus');
    const kinds = async (gid: string) => (await activitiesOf(gid)).map(row => ({ resolved: row.resolved, status: row.status,
      version: row.version, snapshotVersion: row.snapshotVersion }));
    expect(await kinds(traveler.gid)).toEqual([{ resolved: 'expedition', status: 'completed', version: 'v2', snapshotVersion: 'v2' }]);
    for (const entrant of regular) expect(await kinds(entrant.gid)).toEqual([{ resolved: 'arena', status: 'completed', version: 'v2', snapshotVersion: 'v2' }]);
    for (const entrant of bracket) expect(await kinds(entrant.gid)).toEqual([{ resolved: 'tournament', status: 'completed', version: 'v2', snapshotVersion: 'v2' }]);
    // The v2 regular evening: one human bout and the v2 tournament bracket.
    expect(await sql`select kind,count(*)::int as n from private.arena_assignments where slot_index=302 group by kind`).toEqual([{ kind: 'human', n: 1 }]);
    expect(await sql`select rules_version as version,size from private.tournaments where slot_index=302`).toEqual([{ version: 'v2', size: 2 }]);
    for (const entrant of regular) {
      const [{ summary }] = await sql`select summary from public.activities where gladiator_id=${entrant.gid} and slot_index=302`;
      expect(summary).toMatchObject({ resolvedKind: 'arena', success: expect.any(Boolean) });
    }
    // The next boundary opens under v3.
    expect(await runBoundary(303, token)).toMatchObject({ status: 'complete' });
    expect(await sql`select rules_version as version from private.boundaries where slot_index=303`).toEqual([{ version: 'v3' }]);
    expect(await sql`select distinct rules_version as version from private.jobs where slot_index=303`).toEqual([{ version: 'v3' }]);
    await drain(303, token);
    expect(await kinds(morning.gid)).toEqual([
      { resolved: 'rest', status: 'completed', version: 'v2', snapshotVersion: 'v2' },
      { resolved: 'training', status: 'completed', version: 'v3', snapshotVersion: 'v3' }]);
  }, 180_000);
});
