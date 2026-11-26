// Preserve the original result and append the preregistered retune receipts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = '.superpowers/pve30/';
const reportPath = 'docs/balance/2026-11-26-pve30-sim.json';
const decode = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const evidence = {};
function read(name, path) {
  const file = root + path;
  const bytes = readFileSync(file);
  evidence[name] = { path: file, sha256: createHash('sha256').update(bytes).digest('hex') };
  return decode(bytes);
}

const arena = read('arena', 'arena-retune-summary.json');
const league = read('league', 'leagues-retune/summary.json');
const expedition = read('expedition', 'expedition-retune-holdout.json');
const expeditionSetup = read('expeditionSetup', 'expedition-retune-holdout.setup.json');
assert.deepEqual(expedition.setup, expeditionSetup);
const sampledDesign = readFileSync(root + 'retune-design.sampled.md');
assert.equal(createHash('sha256').update(sampledDesign).digest('hex'), expeditionSetup.designHash);
const dungeon = read('dungeon', 'retune-secondary/siltgate-final.json');
const dungeonSetup = read('dungeonSetup', 'retune-secondary/siltgate-final.setup.json');
assert.deepEqual(dungeon.setup, dungeonSetup);
assert.deepEqual(Object.keys(expeditionSetup.gearTuning), ['20', '25'], 'Siltgate assumes tier 15 remains unchanged');

const summarise = ({ raw, ...row }) => {
  assert.equal(raw.length, row.count ?? expeditionSetup.samples);
  assert.equal(raw.filter(trip => trip.wins === 3).length, row.wins);
  return row;
};
const expeditions = expedition.result.map(({ route, runs, endgameControls, ...other }) => ({ route,
  runs: runs.map(summarise), endgameControls: (endgameControls ?? []).map(summarise), ...other }));
assert.equal(expeditions.length, 4);
assert.deepEqual(expeditions.filter(row => !row.gate.passed).map(row => row.route.id), ['slatewater-ford']);
const siltgate = dungeon.results.map(({ raw, ...row }) => {
  assert.equal(raw.length, dungeonSetup.samples);
  assert.equal(raw.filter(trip => trip[3] > 0).length, row.winsByRoom[3]);
  return row;
});
const representative = siltgate.filter(({ cell }) => cell.rotation === 0 && !cell.mixedArmor && cell.potions === 0);
const bandFor = ({ humans, mode }) => mode === 'challenge' ? [.10, .25] : [[.08, .18], [.18, .35], [.25, .45]][humans - 1];
const dungeonGate = representative.map(row => {
  const band = bandFor(row.cell);
  return { cell: row.cell, band, clears: row.winsByRoom[3], rate: row.clearRate, interval: row.interval,
    passed: row.clearRate >= band[0] && row.clearRate <= band[1] };
});
assert(dungeonGate.some(row => !row.passed), 'Report requires a confirmed blocking row');

const retained = read('control', 'control-retune/2026-11-17-v3-verification.json');
const control = { counts: retained.counts, failures: retained.failures, seedRule: 'Repeat the archival seed IDs for exact legacy parity' };
assert.equal(control.counts.sampledRows, 1671);
assert.equal(control.failures.length, 0);
const deep = read('deep', 'retune-secondary/deep15.json');
const deepSetup = read('deepSetup', 'retune-secondary/deep15.setup.json');
assert.deepEqual(deep.setup, deepSetup);
const deepRows = deep.results.map(({ raw, ...row }) => {
  assert.equal(raw.length, deepSetup.samples);
  return row;
});
const unit = read('units', 'unit-retune/unit.json');
const excluded = unit.testResults.flatMap(suite => suite.assertionResults.filter(row => row.status === 'skipped').map(row => row.fullName));
const report = decode(readFileSync(reportPath));
assert.deepEqual(excluded.slice().sort(), report.localVerification.units.excluded.map(row => row.test).sort());
assert.equal(unit.numFailedTests, 0);
const typecheck = readFileSync(root + 'unit-retune/typecheck.log');
const typecheckLog = (typecheck[0] === 255 && typecheck[1] === 254 ? typecheck.toString('utf16le') : typecheck.toString('utf8'));
assert.match(typecheckLog, /6 passed/i);
assert.doesNotMatch(typecheckLog, /\berror TS\d|^\s*Download\b/im);

report.status = 'BALANCE GATE BLOCKED';
report.retune = {
  status: report.status, ruling: 'Keep the approved numerical gates. Retune expeditions and the heavy-to-light gear transition. Repair the Arena floor cliff and rerun on fresh seeds.',
  arena, league, control, expeditionSetup, expeditions,
  dungeon: { setup: dungeonSetup, gate: dungeonGate, rows: siltgate, replacement: dungeon.replacement },
  deep: { status: 'Depth 15 diagnostic only', setup: deepSetup, rows: deepRows },
  localVerification: { passedUnits: unit.numPassedTests, excludedUnits: excluded.length, typecheck: 'passed', edgeTests: 6 },
  pending: ['SQL42 and production integration', 'owning database and browser suites', 'remaining dungeon, Deep and economy gates'],
  evidence,
};
writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
