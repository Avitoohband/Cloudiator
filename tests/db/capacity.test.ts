import { afterAll, describe, expect, it } from 'vitest';
import { sql, resetIdentity } from '../fixtures/db.ts';
import { CAPACITY, logSection, measureCadence, measureDungeonCapacity, measureSeasonClose, measureStandings, measureV4Capacity, measureWorld, writeSection } from '../fixtures/capacity.ts';
import { v4CapacityPlan } from '../performance/capacity-workload.ts';
import { BUDGETS, RETENTION, TABLE_CLASSES, projectDatabase, projectDungeonDatabase, projectDungeonPayload, projectEgress,
  projectInvocations, share, type DatabaseMeasure } from '../performance/capacity-model.ts';

// Task 23.3 (Review Focus 3): the target load against the free-tier budgets, measured on the local stack.
// 1. A measurement world of CAPACITY.players characters runs CAPACITY.slots accelerated boundaries (after one warm-up slot)
//    through pg_cron's tick function and the real private Edge worker reached through pg_net, ticked once a minute of
//    database time, a tournament slot among them. It records dispatches, revision changes, rows and bytes per slot, and
//    then the real Data API response sizes of every read kind as a visitor and as a player. The projections are in
//    tests/performance/capacity-model.ts; scripts/resource-report.mjs prints them as JSON.
// 2. The synchronous season close of boundary phase 2 (C14) at four 50-player leagues, and at 500 rows a league.
// 3. The standings page and the one-row standing read (C13) at 1,000 rows of one league and season, with their plans.
// 4. Boundary latency after a slot of expeditions (the Task 23.3 latency fix, M19), beside the Arena-only case of Task 23.2.
// Every case resets the world first; the file resets it again at the end, so no measurement row outlives the file.
//
// CAPACITY_GATE=1 enforces the budgets of case 1 (the database at 90 days, invocations and raw egress), each checked
// softly so one run names every one that fails. Without it (the default, as in a plain `npm run test:db`) case 1 still
// measures and records every number and checks the run itself, but not the budgets (docs/operations/release-evidence.md,
// "Lane A: capacity"); Task 23.6's release gate runs this file with the flag. The database figure after one year is recorded
// and reported as a named risk, not enforced (Task 23.7, Avi's decision 2026-10-19: the structural compactions of the
// database budget design wait until after launch, when the health report's 400 MB warning appears).
// The measured sections are printed on the console only in a scripts/resource-report.mjs run or with CLOUDIATOR_MEASUREMENTS=1
// (logSection; the release gate's CAPACITY_GATE=1 run prints none, Task 23.6); they are always written for
// scripts/resource-report.mjs when it asks (writeSection).
const GATE = process.env.CAPACITY_GATE === '1';
/**
 * Spec §10.4's latency target holds at 50 characters (the Global Constraints). The cadence case always runs at exactly that
 * load, whatever CAPACITY.players (`--players`) is, and case 1 checks its boundaries only up to it: at 50 all-expedition
 * characters the cutoff tick is exactly full (5 invocations × 20 simple jobs = 100 jobs, the 50 final reveals and the 50
 * settlements they release), so a larger world's boundary after an all-expedition slot may take a third tick. Case 1 still
 * records those windows, and the report's boundary line gives their verdict.
 */
const TARGET_CHARACTERS = 50;
let retained: { mixed: DatabaseMeasure; default: DatabaseMeasure } | undefined;

afterAll(async () => { if (CAPACITY.rules === 'v1') await resetIdentity(); await sql.end(); });

if (CAPACITY.rules === 'v4') it('publishes the active v4 workload with the real worker', async () => {
  const { measured, flagged } = await measureV4Capacity(CAPACITY);
  logSection('v4 capacity', measured);
  writeSection('capacityV4', measured);
  expect(measured.windows.map(w => w.slot)).toEqual(Array.from({ length: CAPACITY.slots }, (_, index) => 300 + index));
  expect(flagged).toEqual([]);
  for (const w of measured.windows) {
    expect(w.rulesVersion, `slot ${w.slot}`).toBe('v4');
    expect(w.statusesOk, `slot ${w.slot}`).toBe(true);
    // A busy coordinator can exhaust its retries under load. The publication and settlement checks below still have to pass.
    // A claimed job left unprocessed is different because it holds a lease and blocks other workers until expiry.
    expect(w.deferralTicks.filter(tick => tick.unprocessedJobs > 0), `slot ${w.slot} unprocessed job leases`).toEqual([]);
    expect(w.deferralTicks.reduce((total, tick) => total + tick.coordinatorBusy, 0), `slot ${w.slot} deferred work accounted for by coordinator contention`)
      .toBe(w.deferred);
    expect(w.dispatched, `slot ${w.slot}`).toBeGreaterThan(0);
    expect(Object.values(w.activities).reduce((total, count) => total + count, 0), `slot ${w.slot}`).toBe(CAPACITY.players);
    expect(w.settledByPublication, `slot ${w.slot} predecessor settlements`).toBe(CAPACITY.players);
    expect(w.publishedMs, `slot ${w.slot}`).not.toBeNull();
    expect(w.publishedMs, `slot ${w.slot}`).toBeLessThan(120_000);
  }
  const [morning, afternoon, evening] = measured.windows;
  const plan = v4CapacityPlan(CAPACITY.players);
  const expeditions: Record<string, number> = {};
  for (const { schedule } of plan.characters) {
    const choice = schedule.morning;
    if (choice.kind === 'expedition') expeditions[choice.expeditionId] = (expeditions[choice.expeditionId] ?? 0) + 1;
  }
  expect(morning.expeditions).toEqual(expeditions);
  if (plan.characters.some(({ schedule }) => schedule.afternoon.kind === 'dungeon' && schedule.afternoon.dungeonId === 'skychain-bastion')) {
    expect(afternoon.dungeons['skychain-bastion']).toBeGreaterThan(0);
  }
  expect(afternoon.deepAttempts).toEqual({ 15: plan.deep.length });
  expect(afternoon.raidAfternoon).toBe(1);
  expect(evening.raidEvening).toBe(1);
  expect(evening.tournamentEntrants).toBe(plan.tournament.length >= 2 ? plan.tournament.length : 0);
  for (const w of measured.windows.filter(w => w.slot % 3 === 1)) {
    expect(w.dungeonParties, `slot ${w.slot} dungeon parties`).toBe(plan.parties.length);
    expect(w.dungeons['wolf-den'], `slot ${w.slot} Wolf Den runs`).toBeGreaterThanOrEqual(Math.max(1, plan.parties.length));
    expect(w.hiredFighters, `slot ${w.slot} hired fighters`).toBeGreaterThanOrEqual(Math.max(1, plan.parties.length));
  }
  for (const w of measured.windows.filter(w => w.slot % 3 === 2)) {
    const entrants = w.activities.arena;
    expect(entrants, `slot ${w.slot} Arena entrants`).toBeGreaterThan(0);
    expect(w.arenaRounds, `slot ${w.slot} completed Arena seats by round`).toEqual({ 1: entrants, 2: entrants, 3: entrants });
  }
}, 1_800_000);

if (CAPACITY.rules === 'v1') describe('Task 23.3: capacity against the free-tier budgets', () => {
  it('measures database growth, invocations and egress over accelerated boundaries with the real worker', async () => {
    const world = await measureWorld(CAPACITY);
    retained = { mixed: world.database, default: world.plainDatabase };
    // Everything is projected and written first, so a failed check below still leaves the whole measurement.
    const database = projectDatabase(world.database);
    const invocations = projectInvocations(world.invocations, { players: CAPACITY.players, commandsPerPlayerPerDay: CAPACITY.commandsPerPlayerPerDay,
      preflightPerCommand: 1 });
    const egress = projectEgress(world.egress, { players: CAPACITY.players, viewers: CAPACITY.viewers, visibleMinutesPerDay: 30,
      commandsPerPlayerPerDay: CAPACITY.commandsPerPlayerPerDay, standingsOpenShare: 1 });
    // Scenario 2 (the new-character schedule) and the command-rate sensitivity of the permanent receipts.
    const databaseDefault = projectDatabase(world.plainDatabase);
    const invocationsDefault = projectInvocations(world.plainInvocations, { players: CAPACITY.players,
      commandsPerPlayerPerDay: CAPACITY.commandsPerPlayerPerDay, preflightPerCommand: 1 });
    const withCommands = (m: typeof world.database, n: number) => ({ ...m, commandReceipts: { ...m.commandReceipts, perPlayerPerDay: n } });
    const sensitivity = [0, 5, 10, 20].map(n => ({ commandsPerPlayerPerDay: n,
      database90Days: projectDatabase(withCommands(world.database, n)).at90Days.bytes, databaseOneYear: projectDatabase(withCommands(world.database, n)).atOneYear.bytes,
      defaultDatabase90Days: projectDatabase(withCommands(world.plainDatabase, n)).at90Days.bytes,
      defaultDatabaseOneYear: projectDatabase(withCommands(world.plainDatabase, n)).atOneYear.bytes,
      invocations31Days: projectInvocations(world.invocations, { players: CAPACITY.players, commandsPerPlayerPerDay: n, preflightPerCommand: 1 }).months[1].total }));
    const section = { measured: world.summary, tables: world.database.tables, database, databaseDefault, invocations, invocationsDefault, egress,
      sensitivity, budgets: BUDGETS };
    logSection('capacity', section);
    writeSection('capacity', section);
    // Every table of the two game schemas has a retention class, so no new table escapes the projection.
    expect(world.tables.filter(name => !Object.hasOwn(TABLE_CLASSES, name))).toEqual([]);
    // 2.0.9 (SQL76): the market history and the feedback follow-ups are measured, each kept with the player.
    for (const name of ['public.market_history', 'public.feedback_follow_ups']) {
      expect(Object.hasOwn(world.database.tables, name), name).toBe(true);
      expect(TABLE_CLASSES[name], name).toEqual({ retention: 'player' });
    }
    expect(world.windows.map(w => w.slot)).toEqual(Array.from({ length: CAPACITY.slots }, (_, i) => world.firstSlot + i));
    expect(world.windows.filter(w => w.tournament).map(w => w.tournamentEntrants)).toEqual([CAPACITY.players]);
    // Every dispatched invocation was the real worker and answered without a failure, conflict or unrecorded failure.
    expect(world.flagged).toEqual([]);
    for (const w of [...world.windows, ...world.plainWindows]) {
      expect(w.statuses.every(status => status === 200)).toBe(true);
      expect(w.dispatched).toBeGreaterThan(0);
    }
    // Spec §10.4 at the target load, always checked since the latency fix (M19): up to TARGET_CHARACTERS, every boundary of
    // both scenarios publishes within 120 s of its cutoff.
    const late = [...world.windows, ...world.plainWindows].filter(w => w.publishedMs === null || w.publishedMs >= 120_000).map(w => [w.slot, w.publishedMs]);
    if (CAPACITY.players <= TARGET_CHARACTERS) expect(late, 'boundaries published at or after 120 s').toEqual([]);
    // Task 23.7: cleanup's trim compacted every settled slot of the run and left the unsettled last slot's payloads. After a
    // VACUUM FULL (in this test only) the table's file growth per row is close to the model's live size of the same rows.
    const trim = world.summary.jobTrim;
    expect(trim.unsettledRows).toBeGreaterThan(0);
    expect(trim.compactedRows).toBe(trim.rows - trim.unsettledRows);
    expect(Math.abs(trim.compactBytesPerRow - trim.modeledLiveBytesPerRow) / trim.modeledLiveBytesPerRow, JSON.stringify(trim)).toBeLessThan(0.25);
    // The budgets (CAPACITY_GATE=1 only, see the header). Any over 100 % is a blocker for Avi; over 80 % is a named risk. The
    // one-year database figures are recorded above (database.atOneYear) as a named risk.
    if (!GATE) return;
    for (const [name, d] of [['mixed schedules', database], ['new-character schedule', databaseDefault]] as const) {
      expect.soft(share(d.at90Days.bytes, BUDGETS.databaseBytes), `database at 90 days, ${name}`).toBeLessThan(1);
    }
    for (const month of invocations.months) expect.soft(share(month.total, BUDGETS.invocations), `invocations, ${month.days} days`).toBeLessThan(1);
    for (const month of egress.combined.months) expect.soft(share(month.raw, BUDGETS.egressBytes), `raw egress, ${month.days} days`).toBeLessThan(1);
  }, 1_800_000);

  it('closes a season of four 50-player leagues within one boundary budget', async () => {
    const close = await measureSeasonClose();
    expect(close.ms50.rows).toBe(200);
    expect(close.ms50.awards).toBe(12);
    expect(close.ms500.rows).toBe(2_000);
    expect(close.ms500.awards).toBe(12);
    // The close runs inside boundary phase 2: it must fit in what the 120 s boundary target leaves after a steady-state
    // publication at 50 characters (Task 23.2: about 61.4 s), with a 25 % margin.
    expect(close.ms50.ms).toBeLessThan(BUDGETS.seasonCloseMs);
    expect(close.ms500.ms).toBeLessThan(BUDGETS.seasonCloseMs);
    logSection('season close', close);
    writeSection('seasonClose', close);
  }, 600_000);

  it('reads a standings page and one standing row within their budgets at 1,000 rows', async () => {
    const standings = await measureStandings(1_000);
    expect(standings.rows).toBe(1_000);
    expect(standings.page.rows).toBe(50);
    expect(standings.oneRow.rank).toBe(1_000);
    expect(standings.pageMs).toBeLessThan(BUDGETS.standingsReadMs);
    expect(standings.oneRowMs).toBeLessThan(BUDGETS.standingsReadMs);
    expect(standings.plans.page.executionMs).toBeLessThan(BUDGETS.standingsPlanMs);
    expect(standings.plans.oneRow.executionMs).toBeLessThan(BUDGETS.standingsPlanMs);
    logSection('standings', standings);
    writeSection('standings', standings);
  }, 600_000);

  it('publishes within 120 s after a slot of expeditions, by the tick after the cutoff as an Arena-only boundary does', async () => {
    // An expedition's settlement waits on its "Arrive at camp" reveal, due exactly at the next cutoff. Before M19 the cutoff
    // tick dispatched for the reveals only; the settlements they released waited for minute 1 and preparation for minute 2,
    // so the boundary published at about 121.6 s. Now the cutoff tick dispatches and claims each such settlement with its
    // reveal, settles the whole slot, and the boundary publishes in the next tick, as an Arena-only boundary always did.
    // Always TARGET_CHARACTERS (50), independent of CAPACITY.players, so a report run with --players 60 still passes here.
    const cadence = await measureCadence(TARGET_CHARACTERS);
    logSection('cadence', cadence);
    writeSection('cadence', cadence);
    expect(cadence.flagged).toBe(0);
    const afterExpeditions = cadence.expeditions[2];
    expect([afterExpeditions.slot, afterExpeditions.activities]).toEqual([302, { rest: TARGET_CHARACTERS }]);
    // The cutoff tick: the slot's final reveals and the settlements they release, all of them settled before minute 1. At 50
    // characters it is exactly full: five invocations (the per-minute ceiling) of 20 simple jobs each take all 100. A 51st
    // character would leave one pair for minute 1 and preparation for minute 2, about 121.6 s (derived, not measured; the
    // named risk in docs/operations/release-evidence.md, "Lane A: capacity").
    expect(afterExpeditions.firstTicks[0]).toMatchObject({ claimableSimple: 100, dispatched: 5 });
    expect(afterExpeditions.settledInCutoffTick).toBe(afterExpeditions.previousSettlements);
    for (const w of [...cadence.expeditions, ...cadence.arena]) {
      expect(w.statusesOk).toBe(true);
      // Published by the tick after the cutoff (Task 23.2: about 61.4 s), never in a third tick, and within spec §10.4's 120 s.
      expect(w.publishedMs, `slot ${w.slot}`).toBeLessThan(90_000);
    }
  }, 600_000);

  it('publishes an afternoon with 25 of 50 characters in dungeons within 120 s, by the tick after the cutoff', async () => {
    const entrants = 25;
    // The capacity gate's legacy measures already ran above. A focused run or a report at another population still
    // measures a 50-player base before the dungeon sample, so the projected afternoon always replaces the same load.
    if (retained?.mixed.players !== TARGET_CHARACTERS) {
      const base = await measureWorld({ ...CAPACITY, players: TARGET_CHARACTERS });
      retained = { mixed: base.database, default: base.plainDatabase };
    }
    const { afternoon, following, flagged, runs, members, fights, bytes, settlements, physical, physicalRowCounts } =
      await measureDungeonCapacity(TARGET_CHARACTERS, entrants);
    // Task 2's 50-run Troll Hall benchmark p95 in compact UTF-8. Include this case for each of the two raw plan copies.
    const benchmarkPlanBytes = 85_292;
    const measured = projectDungeonPayload(bytes, runs, members, RETENTION.summarySlots);
    const benchmark = projectDungeonPayload({ ...bytes, frozenPlan: Math.max(bytes.frozenPlan, benchmarkPlanBytes),
      simulationResult: Math.max(bytes.simulationResult, benchmarkPlanBytes) }, runs, members, RETENTION.summarySlots);
    const integrated = {
      mixed: projectDungeonDatabase(retained.mixed, physical, benchmarkPlanBytes),
      default: projectDungeonDatabase(retained.default, physical, benchmarkPlanBytes),
    };
    const reportWindow = (window: typeof following) => ({ firstTicks: window.firstTicks, previousSettlements: window.previousSettlements,
      settledInCutoffTick: window.settledInCutoffTick, publishedMs: window.publishedMs, statuses: window.statuses });
    const report = { players: TARGET_CHARACTERS, runs, members, fights, bytes, benchmarkPlanBytes, measured, benchmark, physical, physicalRowCounts,
      integrated, settlements,
      afternoon: reportWindow(afternoon), following: reportWindow(following) };
    logSection('dungeons', report);
    writeSection('dungeons', report);
    expect(flagged).toBe(0);
    expect(afternoon.activities).toEqual({ dungeon: entrants, rest: TARGET_CHARACTERS - entrants });
    expect(runs).toBe(Math.ceil(entrants / 3));
    expect(members).toBe(entrants);
    expect(fights).toBeGreaterThanOrEqual(runs);
    expect(fights).toBeLessThanOrEqual(runs * 4);
    expect(following.activities).toEqual({ rest: TARGET_CHARACTERS });
    expect(following.previousSettlements).toBe(TARGET_CHARACTERS);
    expect(following.firstTicks[0].claimableSimple).toBe(runs + TARGET_CHARACTERS);
    expect(settlements).toMatchObject({ settledByPublication: TARGET_CHARACTERS, dungeonsByPublication: entrants });
    for (const window of [afternoon, following]) {
      expect(window.statuses.every(status => status === 200)).toBe(true);
      expect(window.publishedMs).not.toBeNull();
      expect(window.publishedMs).toBeLessThan(120_000);
    }
    for (const size of Object.values(bytes)) expect(size).toBeGreaterThan(0);
    expect(bytes.simulationResult).toBe(bytes.frozenPlan);
    expect(physical.bots.routineCells).toBe(630);
    expect(physicalRowCounts).toEqual({ roster: 5, duty: 630, arenaHistory: 250 });
    expect(physical.afternoon['private.dungeon_results'].full.toast).toBeGreaterThan(0);
    expect(physical.afternoon['private.jobs'].full.toast).toBeGreaterThan(0);
    if (GATE) {
      for (const [name, projection] of Object.entries(integrated)) {
        expect.soft(projection.benchmarkBytes, `90-day physical dungeon projection at plan p95, ${name}`).toBeLessThanOrEqual(BUDGETS.databaseBytes);
      }
    }
  }, 1_800_000);
});
