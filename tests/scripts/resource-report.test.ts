import { describe, expect, it } from 'vitest';
import { parseArgs, report, verdict } from '../../scripts/resource-report.mjs';

// Task 23.3 fix round 1 (review Minor 3): scripts/resource-report.mjs must never print "ok" for a measurement it does not
// have. A missing number (a boundary window that never published, a section field that is absent) and a section a failed
// suite never wrote are reported as missing, and the report fails. Pure functions on synthetic sections: no database.

const OPTIONS = { players: 50, viewers: 50, slots: 4 };
const MONTHS = [30, 31];
const database = (at90Days = 100 * 2 ** 20, atOneYear = 150 * 2 ** 20) => ({ bytesPerSlot: 1_000, steadyStateBytes: at90Days,
  atOneYear: { bytes: atOneYear, byClass: {} }, at90Days: { byClass: {} }, permanentBytesPerMonth: 1, seasonBytesPerMonth: 1, monthsToBudget: 12,
  budgetBytes: 500 * 2 ** 20 });
const invocations = () => ({ perSlot: 20, months: MONTHS.map(days => ({ days, worker: 10_000, commands: 1_000, total: 11_000, ceiling: 200_000 })),
  budget: 300_000 });
const egressMonths = () => MONTHS.map(days => ({ days, raw: 1e9, gzip: 2e8, brotli: 1.5e8 }));
/** A complete measurement, every budget under 80 %, whose windows published at the given times. */
function sections(published: (number | null)[] = [61_500, 61_600]) {
  const windows = published.map((publishedMs, i) => ({ slot: 300 + i, publishedMs }));
  return {
    worker: { worstCombatMs: 7, batch5Ms: 18, bracket50Ms: 3, tournamentBatch5Ms: 186, expeditionBatch5Ms: 20, cpuMs: 2_000, budgetMs: 1_500, machine: {} },
    capacity: { database: database(), databaseDefault: database(), sensitivity: [], invocations: invocations(), invocationsDefault: invocations(),
      egress: { perRead: {}, inputs: {}, players: { months: egressMonths() }, viewers: { months: egressMonths() }, viewersAlwaysOn: { months: egressMonths() },
        worker: null, alwaysOnViewersWithinBudget: 3, budget: 3e9, combined: { months: egressMonths() }, combinedWithWorker: null },
      measured: { windows, defaultSchedule: { windows } }, budgets: { seasonCloseMs: 43_950, standingsReadMs: 750 } },
    seasonClose: { ms50: { ms: 11 }, ms500: { ms: 26 } },
    standings: { pageMs: 4.5, oneRowMs: 4.5, plans: {} },
  };
}
const line = (result: ReturnType<typeof report>, prefix: string) => result.budgets.filter((b: { name: string }) => b.name.startsWith(prefix));

it('opts into v4 without changing the legacy default options', () => {
  expect(parseArgs([])).toEqual(OPTIONS);
  expect(parseArgs(['--rules', 'v1'])).toEqual(OPTIONS);
  expect(parseArgs(['--rules', 'v4', '--players', '200', '--slots', '6'])).toEqual({ ...OPTIONS, rules: 'v4', players: 200, slots: 6 });
  expect(() => parseArgs(['--rules', 'v3'])).toThrow();
  expect(() => parseArgs(['--rules'])).toThrow();
});

it('scores v4 publication from all mixed windows using the same latency budget', () => {
  const capacityV4 = { rules: 'v4', windows: [{ slot: 300, publishedMs: 62_800 }, { slot: 301, publishedMs: 95_000 }] };
  const result = report({ ...OPTIONS, rules: 'v4' }, { capacityV4 }, true);
  expect(result).toMatchObject({ ok: true, measured: capacityV4,
    boundary: { targetMs: 120_000, publishedMs: { mixed: [[300, 62_800], [301, 95_000]] } } });
  expect(line(result, 'boundary publication')).toEqual([expect.objectContaining({ used: 95_000, budget: 120_000, status: 'ok' })]);
  const late = report({ ...OPTIONS, rules: 'v4' }, { capacityV4: { ...capacityV4, windows: [{ slot: 300, publishedMs: 96_001 }] } }, true);
  expect(late.ok).toBe(false);
  expect(line(late, 'boundary publication')).toEqual([expect.objectContaining({ status: 'risk' })]);
  const missing = report({ ...OPTIONS, rules: 'v4' }, { capacityV4: { ...capacityV4, windows: [{ slot: 300, publishedMs: null }] } }, true);
  expect(missing.ok).toBe(false);
  expect(line(missing, 'boundary publication')).toEqual([expect.objectContaining({ status: 'missing' })]);
});

describe('resource-report.mjs verdicts', () => {
  it('calls only a measured share ok, risk or blocker', () => {
    expect([0, 0.5, 0.8, 0.81, 1, 2].map(verdict)).toEqual(['ok', 'ok', 'ok', 'risk', 'blocker', 'blocker']);
    for (const missing of [NaN, Infinity, null, undefined]) expect(verdict(missing), String(missing)).toBe('missing');
  });

  it('passes a complete measurement under every budget', () => {
    const result = report(OPTIONS, sections(), true);
    expect(result.budgets.map((b: { status: string }) => b.status)).not.toContain('missing');
    expect(line(result, 'boundary publication')).toEqual([expect.objectContaining({ used: 61_600, percent: 51.3, status: 'ok' })]);
    expect(result.ok).toBe(true);
  });

  it('reports the one-year database figure as a risk, never a blocker, and holds the 90-day figure to the budget', () => {
    // Task 23.7 (Avi's decision, 2026-10-19): both scenarios must stay under 100 % of the 500 MB budget at 90 days; the year is
    // a named risk with the after-launch compaction plan (docs/superpowers/specs/2026-10-19-database-budget-design.md).
    const input = sections();
    input.capacity.database = database(400 * 2 ** 20, 600 * 2 ** 20);
    const risk = report(OPTIONS, input, true);
    expect(line(risk, 'database at 90 days, mixed')).toEqual([expect.objectContaining({ percent: 80, status: 'ok' })]);
    expect(line(risk, 'database after one year, mixed')).toEqual([expect.objectContaining({ percent: 120, status: 'risk' })]);
    expect(risk.ok).toBe(true);
    input.capacity.database = database(500 * 2 ** 20, 600 * 2 ** 20);
    const blocked = report(OPTIONS, input, true);
    expect(line(blocked, 'database at 90 days, mixed')).toEqual([expect.objectContaining({ percent: 100, status: 'blocker' })]);
    expect(blocked.ok).toBe(false);
  });

  it('reports a boundary window that never published as missing, never as the other windows\' worst, and fails', () => {
    const result = report(OPTIONS, sections([61_500, null]), true);
    expect(line(result, 'boundary publication')).toEqual([expect.objectContaining({ used: null, percent: null, status: 'missing' })]);
    expect(result.ok).toBe(false);
  });

  it('reports an absent number in a section as missing and fails', () => {
    const input = sections();
    delete (input.worker as Partial<typeof input.worker>).batch5Ms;
    const result = report(OPTIONS, input, true);
    expect(line(result, 'worker batch of 5')).toEqual([expect.objectContaining({ used: null, percent: null, status: 'missing' })]);
    expect(result.ok).toBe(false);
  });

  it('reports every section a failed suite never wrote as missing', () => {
    const result = report(OPTIONS, { worker: sections().worker }, false);
    const missing = result.budgets.filter((b: { status: string }) => b.status === 'missing').map((b: { name: string }) => b.name);
    expect(missing).toEqual(expect.arrayContaining([expect.stringContaining('capacity'), expect.stringContaining('season close'),
      expect.stringContaining('standings')]));
    expect(result.budgets.filter((b: { status: string }) => b.status === 'ok').every((b: { name: string }) => b.name.startsWith('worker'))).toBe(true);
    expect(result.ok).toBe(false);
  });
});
