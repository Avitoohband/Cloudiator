import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const root = '.superpowers/pve30/';
const regression = 'regression-round4/';
const upper = 'upper-round4/';
const unit = 'unit-round4/';
const path = 'docs/balance/2026-11-26-pve30-sim.json';
const evidence = {};
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const load = (name, relative, expected) => {
  const path = root + relative;
  const bytes = readFileSync(path);
  const sha256 = sha(bytes);
  if (expected) assert.equal(sha256, expected, path);
  evidence[name] = { path, sha256 };
  return /\.json$/.test(relative) ? JSON.parse(bytes) : bytes.toString('utf8');
};
const sealed = (name, relative) => load(name, relative + '.json', load(name + 'Digest', relative + '.sha256').trim());
const report = JSON.parse(readFileSync(path, 'utf8'));
assert(report.round3 && !report.round4);
const regressionSetup = sealed('regressionRegistration', regression + 'registration');
const expedition = load('expeditionAudit', regression + 'expeditions-summary.json');
const expeditionSetup = sealed('expeditionSetup', regression + 'expeditions.setup');
const expeditionRaw = load('expeditionRaw', regression + 'expeditions.json', expedition.rawHash);
assert.deepEqual(expeditionRaw.setup, expeditionSetup);
assert.equal(expeditionSetup.seedStart, 31760000);
assert.equal(expeditionSetup.designHash, regressionSetup.sha256['docs/superpowers/specs/2026-11-26-pve30-design.md']);
assert.equal(expedition.routes.length, 4);
assert.equal(expedition.timeouts, 0);
assert(expedition.routes.every(row => row.gate.passed && row.gate.noPotionFamilies.length >= 2));

const siltgate = load('siltgateAudit', regression + 'siltgate-summary.json');
const siltgateSetup = load('siltgateSetup', regression + 'siltgate.setup.json', siltgate.setupSha256);
const siltgateRaw = load('siltgateRaw', regression + 'siltgate.json', siltgate.rawSha256);
assert.deepEqual(siltgateSetup, siltgateRaw.setup);
assert.equal(siltgateSetup.firstSeed, regressionSetup.siltgateRanges[0].first);
assert.equal(siltgateSetup.lastSeed, regressionSetup.siltgateRanges[0].last);
assert(siltgate.status === 'PASS' && siltgate.trioStandardIdentical && !siltgate.needsExtension);
assert(siltgate.rows.length === 5 && siltgate.rows.every(row => row.passed));

const arena = load('arenaAudit', 'arena-recheck-r4/summary.json');
sealed('arenaRegistration', 'arena-recheck-r4/registration');
assert.equal(arena.registrationHash, evidence.arenaRegistration.sha256);
assert(arena.passed && arena.cliff.exactParity && arena.cliff.pairs === 8000 && arena.seasons.capped.maxRatio <= 2);

const deep = load('deepAudit', 'deep-round4/holdout-extension-summary.json');
sealed('deepSetup', 'deep-round4/holdout.setup');
sealed('deepExtensionSetup', 'deep-round4/extension.setup');
assert(deep.pass && deep.trips === 32000 && deep.result.length === 4);
for (const row of deep.result) {
  assert(row.entry.interval[0] >= .25 && row.entry.interval[1] <= .45 && row.entry.timeouts === 0);
  assert(row.stronger.interval[0] >= .5 && row.stronger.interval[1] <= .75 && row.stronger.timeouts === 0);
}

const upperHoldout = load('upperHoldoutAudit', upper + 'holdout.summary.json');
const sensitivity = load('upperSensitivityAudit', upper + 'sensitivity.summary.json');
for (const [name, result, relative] of [['upperHoldout', upperHoldout, 'holdout'], ['upperSensitivity', sensitivity, 'sensitivity']]) {
  const setup = sealed(name + 'Setup', upper + relative + '.setup');
  assert.equal(result.setupHash, evidence[name + 'Setup'].sha256);
  assert.equal(setup.samples, result.samples);
  const retained = load(name + 'Runner', upper + relative + '.runner.ts.txt', setup.sources['scripts/balance/pve30-upper-dungeons.ts']);
  assert(retained.length > 0);
  assert.equal(result.timeouts, 0);
  assert(result.maxBossHit <= .30 && !result.representativeNeedsExtension);
  assert(result.replacement.every(row => row.shift >= -.03));
  assert(result.rows.every(row => row.bossMedianSeconds === null || row.bossMedianSeconds >= 25 && row.bossMedianSeconds <= 65));
}
const representativeDungeons = upperHoldout.rows.filter(row => row.representative);
assert.equal(representativeDungeons.length, 10);
assert(representativeDungeons.every(row => row.ratePass && row.medianPass && !row.representativeUncertain));

const calendarSetup = sealed('calendarSetup', regression + 'solo-calendar.setup');
const calendar = load('calendarRaw', regression + 'solo-calendar.json');
assert.deepEqual(calendar.setup, calendarSetup);
assert.equal(calendarSetup.hashes[root + regression + 'expeditions-summary.json'], evidence.expeditionAudit.sha256);
const quantile = (samples, p) => samples.sort((a, b) => a - b)[Math.ceil(samples.length * p) - 1];
const calendarRows = calendar.rows.map(({ raw, ...row }) => {
  const slotDays = (key, p) => quantile(raw.map(item => item[key]), p) / calendarSetup.slotsPerDay;
  assert.equal(raw.length, calendarSetup.replicas);
  for (const [key, p] of [['p50', .5], ['p90', .9]]) {
    assert.equal(slotDays('levelSlot', p), row.level30Days[key]);
    assert.equal(slotDays('fullTrainingSlot', p), row.fullTrainingDays[key]);
  }
  assert(raw.every(item => item.wins[0] === 22 && item.wins[1] === 18 && item.trainings === 50 && item.forcedRest === 0));
  assert(row.pass !== false);
  return row;
});

const trollSetup = sealed('trollSetup', 'economy-round4/troll-control.setup');
const troll = load('trollRaw', 'economy-round4/troll-control.json');
assert.deepEqual(trollSetup, troll.setup);
const trollRows = troll.results.filter(row => row.cell.site === 27 && row.cell.humans > 1);
assert.equal(trollRows.length, 4);
assert(trollRows.every(row => !row.timeouts && row.payout.xp === 1070 && row.raw.every(attempt => attempt.every(seat => seat.xp === 1070))));
const skychain = upperHoldout.rows.filter(({ cell }) => cell.dungeon === 'skychain-bastion' && cell.humans > 1 && cell.variant === 'mixed');
assert.equal(skychain.length, 8);
const repeatable = skychain.map(({ cell, humanRoundWins, meanHumanExpectedXp }) => {
  const control = trollRows.find(row => row.cell.humans === cell.humans && row.cell.potions === cell.potionCount);
  assert(control);
  const value = (room, boss) => humanRoundWins.reduce((sum, [first, second, third, major]) =>
    sum + (first + second + third) * room + major * boss, 0) / (upperHoldout.samples * cell.humans);
  const original = value(150, cell.mode === 'challenge' ? 2250 : 1800);
  assert(Math.abs(original - meanHumanExpectedXp) < 1e-9);
  const proposed = value(315, cell.mode === 'challenge' ? 387 : 310);
  return { mode: cell.mode, humans: cell.humans, potions: cell.potionCount, xp: original, trollXp: control.payout.xp,
    shift: original / control.payout.xp - 1, proposedXp: proposed, proposedShift: proposed / control.payout.xp - 1 };
});
const bestRepeatable = repeatable.filter(row => row.mode === 'challenge' || !repeatable.some(
  other => other.humans === row.humans && other.potions === row.potions && other.xp > row.xp));
assert(bestRepeatable.every(row => row.shift > .25));
assert(bestRepeatable.every(row => row.proposedShift >= .10 && row.proposedShift <= .25));

const rewardAudit = load('rewardAudit', 'economy-round4/rewards-summary.json');
assert.equal(rewardAudit.acquisition.rows.length, 28);
assert.equal(rewardAudit.xp.pass, false);

const test = load('correctedUnits', unit + 'unit-corrected.json');
const skipped = test.testResults.flatMap(file => file.assertionResults.filter(row => row.status === 'skipped')
  .map(row => file.name.replaceAll('\\', '/').split('/design-e/')[1] + ' ' + row.fullName));
assert.deepEqual(skipped.sort(), report.localVerification.units.excluded.map(row => row.file + ' ' + row.test).sort());
assert.equal(test.numFailedTests, 0);
assert.equal(test.numPassedTests, 3912);
load('unitFilterProbe', unit + 'filter-probe.log');
load('initialUnitLog', unit + 'unit.log');
load('initialTypecheckLog', unit + 'typecheck.log');
const typecheck = load('correctedTypecheck', unit + 'typecheck-corrected.log');
assert.match(typecheck, /6 passed \| 0 failed/);
assert.doesNotMatch(typecheck, /Download|error TS[0-9]+/);

report.status = 'BALANCE GATE BLOCKED';
report.round4 = {
  status: report.status,
  blockedBy: ['Level 27–29 expected XP per repeatable slot exceeded the approved uplift over Troll Hall.'],
  decision: 'Avi approved keeping the existing bands and retuning Ashvault and Skychain on 2026-11-26.',
  expeditions: { cells: expedition.cellCount, trips: expedition.tripCount, timeouts: expedition.timeouts,
    routes: expedition.routes.map(({ route, gate }) => ({ route, gate })) },
  siltgate, arena, deep,
  upper: { holdout: upperHoldout, sensitivity: { cells: sensitivity.cells, trials: sensitivity.trials,
    timeouts: sensitivity.timeouts, maxBossHit: sensitivity.maxBossHit,
    minimumReplacement: sensitivity.replacement.reduce((left, right) => right.shift < left.shift ? right : left) } },
  calendar: { setup: calendarSetup, rows: calendarRows },
  economy: { bands: [.10, .25], repeatable, acquisition: rewardAudit.acquisition,
    recommendedRewardOnlyProjection: { eachRoomXp: 315, standardBossXp: 310, challengeBossXp: 387,
      note: 'Reprice the observed reward eligibility masks. This is a proposal, pending approval and fresh validation.' } },
  localVerification: { units: { passed: test.numPassedTests, failed: test.numFailedTests, exactlyNamedExclusions: skipped.length },
    typecheck: 'PASS', edge: 6, assetFiles: 34,
    correction: 'The first unit filter missed nested suite names. Playwright reporter and synthetic dotenv fixtures ran in the discarded invocation. The corrected matcher was tested on a synthetic nested suite and exactly matched all 107 named exclusions in Vitest JSON.' },
  evidence,
};
writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status: report.status, expeditions: expedition.tripCount, siltgate: siltgate.jobs, deep: deep.trips,
  upper: upperHoldout.trials + sensitivity.trials, calendar: calendarSetup.replicas * calendarRows.length, repeatable }, null, 2));