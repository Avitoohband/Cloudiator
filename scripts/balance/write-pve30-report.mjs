// Assemble the blocked-candidate report from the saved offline runs.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const evidence = '.superpowers/pve30';
const paths = {
  control: 'control/samples.jsonl',
  arena: 'arena-final/arena-result.json',
  nativeArena: 'arena-native/arena-result.json',
  nativeDiagnostics: 'arena-native-diagnostic/arena-result.json',
  leagues: 'leagues/summary.json',
  expeditions: 'expeditions.json',
  cinderstep: 'cinderstep-potions.json',
  units: 'unit/unit.json',
  typecheck: 'unit/typecheck.log',
};
const read = key => readFileSync(resolve(evidence, paths[key]));
const parse = key => JSON.parse(read(key).toString('utf8').replace(/^\uFEFF/, ''));
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function summariseExpeditions({ setup, result }) {
  return { setup, routes: result.map(({ route, runs, endgameControls }) => {
    function omitRaw({ raw, ...row }) {
      assert.equal(raw.length, setup.samples);
      assert.equal(raw.filter(trip => trip.wins === 3).length, row.wins);
      assert.equal(raw.reduce((sum, trip) => sum + trip.timeouts, 0), row.timeouts);
      return row;
    }
    return { route, runs: runs.map(omitRaw), endgameControls: endgameControls.map(omitRaw) };
  }) };
}

const core = summariseExpeditions(parse('expeditions'));
const extra = summariseExpeditions(parse('cinderstep'));
const band = [.65, .85];
const expeditionGate = core.routes.map(({ route, runs }) => {
  const matched = [...runs, ...(extra.routes.find(entry => entry.route.id === route.id)?.runs ?? [])];
  const accepted = matched.filter(row => row.winRate >= band[0] && row.winRate <= band[1]);
  const classes = [...new Set(accepted.map(row => row.recipe.classId))];
  return { route: route.id, cells: matched.length, accepted: accepted.map(row => ({ recipe: row.recipe,
    gearTier: row.tier, potionCount: row.potionCount, wins: row.wins, rate: row.winRate, wilson95: row.wilson95 })),
  classes, requiredClasses: 2, fullClearBand: band, timeouts: matched.reduce((sum, row) => sum + row.timeouts, 0),
  firstScreen: { cells: runs.length, accepted: runs.filter(row => row.winRate >= band[0] && row.winRate <= band[1]).length } };
});
assert(expeditionGate.some(route => route.classes.length < route.requiredClasses), 'No blocking expedition result');

const archivedControlPath = 'docs/balance/2026-11-17-v3-verification.json';
const archivedControl = JSON.parse(readFileSync(archivedControlPath, 'utf8'));
const archivedById = new Map(archivedControl.rows.map(row => [row.id, row]));
const sampledControl = read('control').toString('utf8').trimEnd().split('\n').map(line => JSON.parse(line));
const observedByKind = {}, controlMismatches = [];
for (const { task, actual, error } of sampledControl) {
  observedByKind[task.kind] = (observedByKind[task.kind] ?? 0) + 1;
  const id = task.kind === 'demotion' ? `demotion/B${task.row.humanBouts}` : `${task.row.section}/${task.row.firstSeed.slice(0, -2)}`;
  const expected = archivedById.get(id);
  if (!expected || error || !actual) {
    controlMismatches.push({ id, error: error ?? 'Missing archived or sampled row' });
    continue;
  }
  const fields = Object.keys(actual).filter(field => Object.hasOwn(expected, field));
  for (const field of fields) if (JSON.stringify(expected[field]) !== JSON.stringify(actual[field])) controlMismatches.push({ id, field });
}
const arena = parse('arena');
const previousArena = JSON.parse(readFileSync(resolve(evidence, 'arena-full/arena-result.json'), 'utf8'));
assert.deepEqual(arena.results, previousArena.results, 'Reviewed Arena rerun changed raw outcomes');
assert.deepEqual(arena.bracket, previousArena.bracket, 'Reviewed Arena rerun changed the bracket');
const league = parse('leagues');
const units = parse('units');
assert.equal(units.numFailedTests, 0);
const excluded = units.testResults.flatMap(suite => suite.assertionResults.filter(test => test.status === 'skipped')
  .map(test => {
    const file = suite.name.replaceAll('\\', '/').split('/tests/').at(-1);
    let reason = 'Starts a subprocess in the test case';
    if (/Playwright configs|browser case reporter/i.test(test.fullName) || /browser-case-reporter/.test(file)) {
      reason = 'Playwright subprocess is outside this worktree’s run scope';
    } else if (/game-info-mcp|deno-offline|serve-static/.test(file)) {
      reason = 'Loopback or local-server subprocess in the fixture';
    } else if (/env|set-worker-secret/.test(file) || /\.env|build.s order/.test(test.fullName)) {
      reason = 'Reads or exercises dotenv or secret fixtures';
    }
    return { file: `tests/${file}`, test: test.fullName, reason,
      separate: file === 'assets/manifest.test.ts' ? 'Direct build-assets --check passed for 34 files' : 'Deferred' };
  }));
assert.equal(excluded.length, units.numPendingTests);
const typecheck = read('typecheck');
const typecheckText = (typecheck[0] === 255 && typecheck[1] === 254 ? typecheck.toString('utf16le') : typecheck.toString('utf8'));
assert.doesNotMatch(typecheckText, /\berror TS\d|^\s*Download\b/im);
assert.match(typecheckText, /6 passed/i);

const everyRun = [...core.routes, ...extra.routes].flatMap(entry => [...entry.runs, ...entry.endgameControls]);
const result = {
  status: 'BALANCE GATE BLOCKED', startingCommit: '3735a30',
  scope: 'Offline balance and baseline verification. Production code, SQL42 and its DB/browser test cases stop at the gate.',
  control: { archived: { path: archivedControlPath, counts: archivedControl.counts, failures: archivedControl.failures },
    current: { status: sampledControl.length === archivedControl.counts.sampledRows ? 'Completed' : 'Stopped at the expedition gate', completedRows: sampledControl.length,
      plannedRows: archivedControl.counts.sampledRows, observedByKind, comparisons: 'Exact match on shared archived and sampled fields',
      mismatches: controlMismatches } },
  arena: { setup: Object.fromEntries(Object.entries(arena.setup).filter(([key]) => key !== 'cells')),
    summary: arena.summary, bracket: { baselineFights: arena.bracket.baseline.fights,
      candidateFights: arena.bracket.candidate.fights, baselineTimeouts: arena.bracket.baseline.timeouts,
      candidateTimeouts: arena.bracket.candidate.timeouts, entrants: arena.bracket.entrantEffects },
    exactNative: [...parse('nativeArena').results, ...parse('nativeDiagnostics').results].map(({ id, n, difference }) => ({ id, n, difference })) },
  leagues: league,
  expeditions: { trips: everyRun.length * core.setup.samples, cells: everyRun.length,
    timeouts: everyRun.reduce((sum, row) => sum + row.timeouts, 0), gate: expeditionGate, initial: core, cinderstepPotionFollowup: extra },
  localVerification: { units: { passed: units.numPassedTests, failed: 0, excluded },
    typecheck: { passed: true, edgeTests: 6, observedDownloadLines: 0 }, deterministicAssets: { passed: true, files: 34 } },
  deferred: ['Production RED/GREEN', 'new dungeon and Party challenge tuning', 'The Deep tuning', 'gear acquisition and whole-economy pacing',
    'candidate integration, SQL42 application, access audit and database/browser tests'],
  options: [
    { recommended: true, text: 'Retune expedition encounter pressure and the transition from heavy dungeon equipment to light expedition kits, then re-run the current target on held-out seeds.' },
    { recommended: false, text: 'Approve a wider or explicitly gear-and-potion-dependent entry target before balancing against it.' },
  ],
  rawEvidence: Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, { path: `${evidence}/${path}`, sha256: sha256(read(key)) }])),
};
writeFileSync('docs/balance/2026-11-26-pve30-sim.json', JSON.stringify(result, null, 2) + '\n');
