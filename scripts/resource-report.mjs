import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describeFailure, Failure, isLoopback, parseDatabaseUrl } from './operator-db.mjs';

// Task 23.3 capacity report (plan 2026-10-19-task-23-release-readiness, Task 23.3; docs/operations/release-evidence.md,
// "Lane A: capacity"):
//   node scripts/resource-report.mjs [--players 50] [--viewers 50] [--slots K] [--rules v1|v4]
// Local only. It discovers this checkout's Supabase stack in memory, as scripts/test-db.mjs and scripts/health.mjs do: the
// status output, keys and connection strings are never printed, the database URL is parsed by scripts/operator-db.mjs, and
// anything that is not loopback is refused. It then runs the two measurement suites with these parameters and prints one
// JSON report on stdout:
//   - tests/performance/simulation.test.ts (pure code): the worker's heaviest jobs against cpuMs less 25 %;
//   - tests/db/capacity.test.ts (the local database, as `npm run test:db` runs it): a measurement world of --players
//     characters through a warm-up and K (--slots, 4 to 12: the tournament is the third measured slot and settles in the fourth)
//     measured accelerated boundaries with pg_cron's tick and the real Edge
//     worker, a second world on the new-character schedule, the read sizes, the season close and the standings reads.
//     That suite resets the world before each case and at its end, so no measurement row outlives the run.
// --viewers sets the visitor count of the egress model only. The suites' own output goes to stderr. The capacity suite checks
// its budgets only with CAPACITY_GATE=1 in the environment (Task 23.6's release gate sets it); the verdicts and the exit code
// of this report do not depend on it.
// --rules v4 runs the release workload and scores its boundary latency with a 96 s headroom target.
// Exit codes: 0 every budget below 100 %, 1 a budget at or over 100 %, a missing measurement or a failed suite (the report
// still prints what was measured), 2 a usage or discovery failure ({"ok":false,"code":…} on stdout). A measurement the suites
// did not produce (a section a failed suite never wrote, an absent number, a boundary window that never published) is
// reported as "missing", never as ok. The v4 run also exits 1 if the worst boundary exceeds 96 s.
// Follow docs/operations/verification-gates.md: nothing else may build, browse or edit in the worktree that serves Edge while
// this runs, and the Edge container's start time must be the same before and after.
const root = fileURLToPath(new URL('..', import.meta.url));
const LIMITS = { players: [3, 200], viewers: [0, 10_000], slots: [4, 12] };

export function parseArgs(argv) {
  /** @type {{ players: number, viewers: number, slots: number, rules?: 'v4' }} */
  const options = { players: 50, viewers: 50, slots: 4 };
  for (let i = 0; i < argv.length; i += 2) {
    const raw = argv[i + 1] ?? '';
    if (argv[i] === '--rules') {
      if (raw === 'v4') options.rules = raw;
      else if (raw === 'v1') delete options.rules;
      else throw new Failure('usage');
      continue;
    }
    const name = /^--(players|viewers|slots)$/.exec(argv[i] ?? '')?.[1];
    const value = Number(raw);
    if (!name || !/^\d{1,6}$/.test(raw) || value < LIMITS[name][0] || value > LIMITS[name][1]) throw new Failure('usage');
    options[name] = value;
  }
  return options;
}

/** The local stack's test environment, in memory. Only loopback hosts are accepted; nothing here is printed. */
function localEnvironment() {
  let status;
  try {
    const cli = join(root, 'node_modules/supabase/dist/supabase.js');
    status = JSON.parse(execFileSync(process.execPath, [cli, 'status', '-o', 'json'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  } catch {
    throw new Failure('discovery-failed');
  }
  let database, api;
  try {
    database = parseDatabaseUrl(status.DB_URL);
    api = new URL(status.API_URL);
  } catch {
    throw new Failure('discovery-failed');
  }
  if (!isLoopback(database.host) || !isLoopback(api.hostname.replace(/^\[(.*)\]$/, '$1')) || api.protocol !== 'http:') throw new Failure('discovery-not-local');
  for (const key of ['ANON_KEY', 'SERVICE_ROLE_KEY', 'JWT_SECRET']) if (typeof status[key] !== 'string' || !status[key]) throw new Failure('discovery-failed');
  // The local Edge runtime reads its private worker secret from this ignored file (scripts/test-db.mjs).
  const edge = join(root, '.env.edge.local');
  const workerSecret = existsSync(edge) ? (/^GAME_WORKER_SECRET=(.*)$/m.exec(readFileSync(edge, 'utf8'))?.[1].trim() ?? '') : '';
  if (workerSecret.length < 32) throw new Failure('worker-secret-missing');
  return { LOCAL_DB_TEST: 'Cloudiator', LOCAL_API_URL: status.API_URL, LOCAL_DB_URL: status.DB_URL, LOCAL_ANON_KEY: status.ANON_KEY,
    LOCAL_SERVICE_KEY: status.SERVICE_ROLE_KEY, LOCAL_JWT_SECRET: status.JWT_SECRET, LOCAL_WORKER_SECRET: workerSecret };
}

/** Runs one vitest suite with its output on stderr; true when it passed. */
function suite(config, file, env) {
  const result = spawnSync(process.execPath, [join(root, 'node_modules/vitest/vitest.mjs'), 'run', '--config', config, file], {
    cwd: root, env, stdio: ['ignore', 2, 2], windowsHide: true });
  return result.status === 0;
}
const section = (dir, name) => {
  const path = join(dir, `${name}.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
};
const percent = share => Math.round(share * 1_000) / 10;
/** A measured number, or NaN for a missing one (null, undefined, NaN, an infinity or not a number at all). */
const measured = value => (typeof value === 'number' && Number.isFinite(value) ? value : NaN);
/** A share's verdict: ok, risk above 80 %, blocker at 100 %, and missing when the share is not a measured number. */
export const verdict = share => (Number.isNaN(measured(share)) ? 'missing' : share >= 1 ? 'blocker' : share > 0.8 ? 'risk' : 'ok');
/** The worst of several measurements: missing (NaN) when there is none or any one of them is missing. */
const worst = values => (values.length > 0 && values.every(value => !Number.isNaN(measured(value))) ? Math.max(...values) : NaN);
const months = list => Object.fromEntries(list.map(m => [`${m.days}d`, { raw: Math.round(m.raw), gzip: Math.round(m.gzip), brotli: Math.round(m.brotli) }]));

/**
 * The report: the sections the suites wrote, and every budget's use with its verdict (ok, risk above 80 %, blocker at 100 %,
 * missing when the measurement is not there). Any missing or blocker line fails it. The one-year database figures are a
 * named risk at any share, never a blocker (Task 23.7, Avi's decision 2026-10-19: the 90-day figures must stay under the
 * 500 MB budget; the year's growth waits for the after-launch compactions of the database budget design).
 * @param {{ players: number, viewers: number, slots: number, rules?: 'v4' }} options
 * @param {{ worker?: any, capacity?: any, capacityV4?: any, seasonClose?: any, standings?: any }} sections the parsed sections; absent ones are null
 * @param {boolean} passed whether both suites passed
 */
export function report(options, { worker = null, capacity = null, capacityV4 = null, seasonClose = null, standings = null }, passed) {
  const budgets = [];
  const add = (name, used, budget, { riskOnly = false } = {}) => {
    const share = measured(used) / measured(budget), measuredVerdict = verdict(share);
    const status = riskOnly && measuredVerdict === 'blocker' ? 'risk' : measuredVerdict;
    budgets.push(status === 'missing' ? { name, used: null, budget: Number.isNaN(measured(budget)) ? null : budget, percent: null, status }
      : { name, used: Math.round(used * 10) / 10, budget, percent: percent(share), status });
  };
  /** A section the suites never wrote: its budgets are missing. */
  const absent = name => budgets.push({ name, used: null, budget: null, percent: null, status: 'missing' });
  let database = null, invocations = null, egress = null, boundary = null;
  if (options.rules === 'v4') {
    const windows = capacityV4?.rules === 'v4' && Array.isArray(capacityV4.windows) ? capacityV4.windows : [];
    const targetMs = 120_000;
    add(`boundary publication at ${options.players} characters (v4 worst window)`, worst(windows.map(w => w.publishedMs)), targetMs);
    boundary = { targetMs, publishedMs: { mixed: windows.map(w => [w.slot, w.publishedMs]) } };
    return { ok: passed && budgets[0].status === 'ok', target: 'local', options, database, invocations, egress, boundary,
      worker: null, seasonClose: null, standings: null, budgets, measured: capacityV4 };
  }
  if (capacity) {
    const db = d => ({ bytesPerSlot: Math.round(d.bytesPerSlot), steadyStateBytes: Math.round(d.steadyStateBytes), atOneYearBytes: Math.round(d.atOneYear.bytes),
      permanentBytesPerMonth: d.permanentBytesPerMonth, seasonBytesPerMonth: d.seasonBytesPerMonth, monthsToBudget: d.monthsToBudget,
      byClassAt90Days: d.at90Days.byClass, byClassAtOneYear: d.atOneYear.byClass, budgetBytes: d.budgetBytes });
    database = { ...db(capacity.database), defaultSchedule: db(capacity.databaseDefault), commandSensitivity: capacity.sensitivity };
    for (const [label, d] of [['mixed schedules', capacity.database], ['new-character schedule', capacity.databaseDefault]]) {
      add(`database at 90 days, ${label}`, d.steadyStateBytes, d.budgetBytes);
      add(`database after one year, ${label}`, d.atOneYear.bytes, d.budgetBytes, { riskOnly: true });
    }
    const inv = i => ({ perSlot: i.perSlot, perMonth: Object.fromEntries(i.months.map(m => [`${m.days}d`, { worker: m.worker, commands: m.commands, total: m.total,
      ceiling: m.ceiling }])), budget: i.budget });
    invocations = { ...inv(capacity.invocations), defaultSchedule: inv(capacity.invocationsDefault) };
    for (const m of capacity.invocations.months) add(`invocations, ${m.days}-day month`, m.total, capacity.invocations.budget);
    for (const m of capacity.invocations.months) add(`invocations at the dispatch ceiling, ${m.days}-day month`, m.ceiling, capacity.invocations.budget);
    const e = capacity.egress;
    egress = { perRead: e.perRead, inputs: e.inputs, perMonthPlayers: months(e.players.months), perMonthViewers: months(e.viewers.months),
      perMonthViewersAlwaysOn: months(e.viewersAlwaysOn.months), perMonthBackend: e.worker ? months(e.worker) : null,
      alwaysOnViewersWithinBudget: e.alwaysOnViewersWithinBudget, budget: e.budget };
    for (const m of e.combined.months) add(`egress raw, players and viewers, ${m.days}-day month`, m.raw, e.budget);
    for (const m of e.combined.months) add(`egress gzip, players and viewers, ${m.days}-day month`, m.gzip, e.budget);
    if (e.combinedWithWorker) for (const m of e.combinedWithWorker.months) add(`egress raw with backend traffic, ${m.days}-day month`, m.raw, e.budget);
    // A window that never published is missing, not the other windows' worst (Math.max treats null as 0).
    const published = [...capacity.measured.windows, ...capacity.measured.defaultSchedule.windows].map(w => w.publishedMs);
    boundary = { targetMs: 120_000, publishedMs: { mixed: capacity.measured.windows.map(w => [w.slot, w.publishedMs]),
      defaultSchedule: capacity.measured.defaultSchedule.windows.map(w => [w.slot, w.publishedMs]) } };
    add(`boundary publication at ${options.players} characters (worst window)`, worst(published), 120_000);
  } else absent('capacity measurement (database, invocations, egress, boundary)');
  if (worker) {
    for (const [name, ms] of [['worker worst 120 s fight', worker.worstCombatMs], ['worker batch of 5', worker.batch5Ms],
      ['worker 50-entrant bracket', worker.bracket50Ms], ['worker tournament bout batch', worker.tournamentBatch5Ms]]) add(name, ms, worker.cpuMs);
  } else absent('worker CPU measurement');
  if (seasonClose && capacity) {
    add('season close, 4 leagues x 50', seasonClose.ms50?.ms, capacity.budgets?.seasonCloseMs);
    add('season close, 4 leagues x 500', seasonClose.ms500?.ms, capacity.budgets?.seasonCloseMs);
  } else absent('season close measurement');
  if (standings && capacity) {
    add('standings page at 1,000 rows (Data API)', standings.pageMs, capacity.budgets?.standingsReadMs);
    add('one standing row at 1,000 rows (Data API)', standings.oneRowMs, capacity.budgets?.standingsReadMs);
  } else absent('standings measurement');
  return { ok: passed && budgets.every(b => b.status !== 'blocker' && b.status !== 'missing'), target: 'local', options, database, invocations, egress, boundary,
    worker: worker && { worstCombatMs: worker.worstCombatMs, batch5Ms: worker.batch5Ms, bracket50Ms: worker.bracket50Ms, tournamentBatch5Ms: worker.tournamentBatch5Ms,
      expeditionBatch5Ms: worker.expeditionBatch5Ms, budgetMs: worker.budgetMs, machine: worker.machine },
    seasonClose: seasonClose && { ms50: seasonClose.ms50?.ms ?? null, ms500: seasonClose.ms500?.ms ?? null },
    standings: standings && { pageMs: standings.pageMs, oneRowMs: standings.oneRowMs, plans: standings.plans },
    budgets, measured: capacity?.measured ?? null };
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const local = localEnvironment();
  const dir = mkdtempSync(join(tmpdir(), 'cloudiator-capacity-'));
  try {
    // Never an operator connection string: the suites reach only the discovered local stack.
    const base = { ...process.env, CAPACITY_REPORT_DIR: dir, CAPACITY_PLAYERS: String(options.players), CAPACITY_VIEWERS: String(options.viewers),
      CAPACITY_SLOTS: String(options.slots), CAPACITY_RULES: options.rules ?? 'v1' };
    delete base.CLOUDIATOR_DB_URL;
    const unit = options.rules === 'v4' || suite('vitest.config.ts', 'tests/performance/simulation.test.ts', base);
    const db = suite('vitest.db.config.ts', 'tests/db/capacity.test.ts', { ...base, ...local });
    const sections = Object.fromEntries(['worker', 'capacity', 'capacityV4', 'seasonClose', 'standings'].map(name => [name, section(dir, name)]));
    const result = report(options, sections, unit && db);
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    return result.ok ? 0 : 1;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Importing the module (tests/scripts/resource-report.test.ts) runs nothing; only `node scripts/resource-report.mjs` does.
const invokedDirectly = () => {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
};
if (invokedDirectly()) {
  try {
    process.exitCode = main();
  } catch (error) {
    process.stdout.write(JSON.stringify(describeFailure(error)) + '\n');
    process.exitCode = 2;
  }
}
