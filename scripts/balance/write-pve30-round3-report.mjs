// Audit and append the third balance round while preserving both earlier rounds.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = '.superpowers/pve30/';
const path = 'docs/balance/2026-11-26-pve30-sim.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const decode = bytes => JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
const report = decode(readFileSync(path));
const evidence = {};
function read(name, suffix, digest) {
  const input = root + suffix;
  const bytes = readFileSync(input);
  const hash = sha256(bytes);
  if (digest) assert.equal(hash, digest, input);
  evidence[name] = { path: input, sha256: hash };
  return decode(bytes);
}

const expedition = read('expeditionSummary', 'expedition-ford-round3-summary.json');
const expeditionSetup = read('expeditionSetup', 'expedition-ford-round3-holdout.setup.json', expedition.setupHash);
const expeditionRaw = read('expeditionRaw', 'expedition-ford-round3-holdout.json', expedition.rawHash);
assert.deepEqual(expeditionRaw.setup, expeditionSetup);
assert.deepEqual(expeditionSetup.gearTuning, report.retune.expeditionSetup.gearTuning);
assert.equal(expeditionRaw.result.length, 4);
let trips = 0;
for (const { route, gate, runs } of expeditionRaw.result) {
  assert(gate.passed && gate.noPotionFamilies.length >= 2 && gate.timeouts === 0, route.id);
  if (route.id !== 'slatewater-ford') assert.deepEqual(route, report.retune.expeditions.find(item => item.route.id === route.id).route);
  for (const row of runs) {
    assert.equal(row.raw.length, row.count);
    assert.equal(row.raw.filter(trip => trip.wins === 3).length, row.wins);
    trips += row.count;
  }
}
assert.equal(trips, 426_000);

const siltgate = read('siltgateSummary', 'siltgate-round2/holdout-summary.json');
const extension = read('siltgateExtensionSummary', 'siltgate-round2/holdout-extension-summary.json');
for (const [name, prefix, summary] of [['siltgate', 'holdout', siltgate], ['siltgateExtension', 'holdout-extension', extension]]) {
  const setup = read(`${name}Setup`, `siltgate-round2/${prefix}.setup.json`, summary.setupSha256);
  const raw = read(`${name}Raw`, `siltgate-round2/${prefix}.json`, summary.rawSha256);
  assert.deepEqual(raw.setup, setup);
  assert.deepEqual(setup.equipment['15'], report.retune.dungeon.setup.equipment['15']);
  const trio = raw.results.filter(({ cell }) => cell.mode === 'standard' && cell.humans === 3 && cell.tier === 15
    && cell.potions === 0 && cell.rotation === 0 && !cell.mixedArmor);
  assert.equal(trio.length, 2);
  assert.deepEqual(trio[0].raw, trio[1].raw);
  assert(summary.rows.every(row => row.passed));
  assert.equal(summary.totalTimeouts, 0);
  assert(summary.maxBossHit <= .30 && summary.minPairedChange >= -.03);
}
assert.equal(extension.needsExtension, false);

const arena = read('arenaSummary', 'arena-recheck-r3/summary.json');
read('arenaSetup', 'arena-recheck-r3/registration.json', arena.registrationHash);
assert.equal(arena.passed, true);

const upper = read('upperSummary', 'arena-recheck-r3/upper-first.summary.json');
const upperSetup = read('upperSetup', 'arena-recheck-r3/upper-first.setup.json', upper.setupHash);
const upperRaw = read('upperRaw', 'arena-recheck-r3/upper-first.json');
assert.deepEqual(upperRaw.setup, upperSetup);
const upperRows = upperRaw.results.map(({ raw, ...row }) => {
  assert.equal(raw.length, upperSetup.samples);
  assert.equal(raw.filter(trip => trip[3] > 0).length, row.roundWins[3]);
  const band = row.cell.mode === 'challenge' ? [.10, .25] : [[.08, .18], [.18, .35], [.25, .45]][row.cell.humans - 1];
  return { ...row, band, passedClearRate: row.clearRate >= band[0] && row.clearRate <= band[1],
    passedBossDuration: row.bossMedianSeconds >= 25 && row.bossMedianSeconds <= 65 };
});
assert.equal(upperRows.length, 10);
assert(upperRows.some(row => !row.passedClearRate || !row.passedBossDuration), 'No measured balance blocker');

const deepSetup = read('deepSetup', 'deep-round3/all-depths.setup.json');
const deepRaw = read('deepRaw', 'deep-round3/all-depths.json');
assert.deepEqual(deepRaw.setup, deepSetup);
const deepRows = deepRaw.results.map(({ raw, ...row }) => {
  assert.equal(raw.length, deepSetup.samples);
  assert.equal(raw.filter(trip => trip[3] > 0).length, row.winsByStage[3]);
  return row;
});
const deepByDepth = deepSetup.depths.map(({ level }) => {
  const rows = deepRows.filter(row => row.depth === level);
  return { level, rows: rows.length,
    entryInBand: rows.filter(row => row.rarity === 'common' && row.clearRate >= .25 && row.clearRate <= .45).length,
    fullUncommonInBand: rows.filter(row => row.rarity === 'uncommon' && row.clearRate >= .5 && row.clearRate <= .75).length };
});

const units = read('units', 'unit-rescue/unit.json');
const excluded = units.testResults.flatMap(suite => suite.assertionResults.filter(row => row.status === 'skipped').map(row => row.fullName));
assert.deepEqual(excluded.slice().sort(), report.localVerification.units.excluded.map(row => row.test).sort());
assert.equal(units.numFailedTests, 0);
const typecheck = readFileSync(root + 'unit-rescue/typecheck-final.log');
const typecheckLog = typecheck[0] === 255 && typecheck[1] === 254 ? typecheck.toString('utf16le') : typecheck.toString('utf8');
assert.match(typecheckLog, /6 passed/i);
assert.doesNotMatch(typecheckLog, /\berror TS\d|^\s*Download\b/im);

report.status = 'BALANCE GATE BLOCKED';
report.round3 = { status: report.status,
  ruling: 'Use the targeted Slatewater and Siltgate retune with fixed tier-15 gear and identical trio Standard control. Keep previous gates passing.',
  expedition, siltgate: { main: siltgate, extension }, arena,
  upperDungeons: { setup: upperSetup, rows: upperRows, sampled: upper.sampled, replacement: upperRaw.replacement },
  deep: { setup: deepSetup, bandsInTestedKits: deepByDepth, rows: deepRows },
  localVerification: { passedUnits: units.numPassedTests, excludedUnits: excluded.length, typecheck: 'passed', edgeTests: 6, assetFiles: 34 },
  pending: ['Economy and calendar pacing', 'Production integration', 'SQL42 and owning database and browser suites'], evidence };
writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
