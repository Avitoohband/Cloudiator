import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const base = '.superpowers/pve30/';
const path = 'docs/balance/2026-11-26-pve30-sim.json';
const evidence = {};
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function read(name, relative, expectedHash) {
  const path = base + relative;
  const bytes = readFileSync(path);
  const sha256 = digest(bytes);
  if (expectedHash) assert.equal(sha256, expectedHash, path);
  evidence[name] = { path, sha256 };
  return relative.endsWith('.json') ? JSON.parse(bytes) : bytes.toString('utf8');
}
function sealed(name, relative) {
  return read(name, relative + '.json', read(name + 'Seal', relative + '.sha256').trim());
}

const report = JSON.parse(readFileSync(path, 'utf8'));
assert(report.round4 && !report.round5);

const regression = sealed('regressionRegistration', 'regression-round5/registration');
const expedition = read('expeditionAudit', 'regression-round5/expeditions-summary.json');
const siltgate = read('siltgateAudit', 'regression-round5/siltgate-summary.json');
const deep = read('deepAudit', 'regression-round5/deep-summary.json');
const arena = read('arenaAudit', 'arena-recheck-r5/summary.json');
sealed('arenaRegistration', 'arena-recheck-r5/registration');
assert.equal(arena.registrationHash, evidence.arenaRegistration.sha256);
assert.equal(deep.registrationHash, evidence.regressionRegistration.sha256);
assert.equal(expedition.setup.seedStart, regression.plans.expedition[0]);
assert.equal(siltgate.samples, 2000);
assert.equal(deep.attempts, 64000);
assert.equal(expedition.routes.length, 4);

const calendarSetup = sealed('fixedCalendarSetup', 'regression-round5/solo-calendar.setup');
const calendar = read('fixedCalendarSamples', 'regression-round5/solo-calendar.json');
assert.deepEqual(calendar.setup, calendarSetup);
assert.equal(calendarSetup.hashes[evidence.expeditionAudit.path], evidence.expeditionAudit.sha256);
const calendarRows = calendar.rows.map(({ raw, ...row }) => {
  const finishSlots = raw.map(run => run.levelSlot).sort((left, right) => left - right);
  assert.equal(raw.length, calendarSetup.replicas);
  assert.equal(finishSlots[Math.ceil(raw.length * .5) - 1] / calendarSetup.slotsPerDay, row.level30Days.p50);
  return row;
});

const xp = read('dungeonAudit', 'xp-round5/summary.json');
const prices = sealed('dungeonRegistration', 'xp-round5/protocol').prices;
assert.deepEqual(prices, xp.prices);
assert.equal(xp.protocolHash, evidence.dungeonRegistration.sha256);
assert.equal(xp.best.length, 12);
for (const [id, amount] of Object.entries(prices)) {
  assert.equal(amount.challengeBossXp, Math.floor(amount.standardBossXp * 1.25), id);
}
assert.deepEqual(prices['skychain-bastion'], { roomXp: 315, standardBossXp: 310, challengeBossXp: 387 });

const gear = read('gearAudit', 'gear-round5/holdout.audit.json');
const drops = sealed('gearCandidate', 'gear-round5/candidate');
sealed('gearRegistration', 'gear-round5/holdout.setup');
assert.equal(gear.setupSha256, evidence.gearRegistration.sha256);
assert.equal(gear.candidateSha256, evidence.gearCandidate.sha256);
assert.equal(gear.routes.length, 4);
for (const route of Object.values(drops.routes)) {
  assert.equal(Object.values(route.templateWeights).reduce((sum, weight) => sum + weight, 0), 100);
}
assert.deepEqual(drops.rarityShares, { common: .70, uncommon: .25, rare: .05 });

const [progressionAudit, unitAudit, typecheckAudit] = process.argv.slice(2);
assert(progressionAudit && unitAudit && typecheckAudit);
const progression = read('progressionAudit', progressionAudit);
assert(['PASS', 'FAIL'].includes(progression.status));
const unit = read('verifiedUnit', unitAudit);
const skipped = unit.testResults.flatMap(file => file.assertionResults.filter(row => row.status === 'skipped')
  .map(row => file.name.replaceAll('\\', '/').split('/design-e/')[1] + ' ' + row.fullName));
assert.deepEqual(skipped.sort(), report.localVerification.units.excluded.map(row => row.file + ' ' + row.test).sort());
const retries = unit.testResults.flatMap(file => file.assertionResults.filter(row => row.status === 'failed'));
if (retries.length) {
  assert.equal(retries.length, 1);
  assert.match(retries[0].fullName, /keeps a transparent border and never clips art/);
  assert.match(retries[0].failureMessages[0], /Test timed out/);
  assert.match(read('unitAssetRetry', 'unit-round5/asset-case.log'), /1 passed \| 37 skipped/);
}
const typecheck = read('verifiedTypecheck', typecheckAudit);
assert.match(typecheck, /6 passed \| 0 failed/);
assert.doesNotMatch(typecheck, /Download|error TS[0-9]+/);

const gates = {
  expeditionCombat: !expedition.timeouts && expedition.routes.every(route => route.gate.passed),
  siltgateCombat: siltgate.status === 'PASS' && siltgate.trioStandardIdentical && !siltgate.needsExtension,
  upperCombat: xp.combatPass,
  deepCombat: deep.passed,
  arena: arena.passed && arena.cliff.exactParity,
  repeatableXp: xp.xpPass,
  expeditionGear: gear.passed,
  fixedKitPacing: calendarRows.every(row => row.pass !== false),
  crossSourceProgression: progression.status === 'PASS',
};
assert(Object.values(gates).every(result => typeof result === 'boolean'));
const status = Object.values(gates).every(Boolean) ? 'BALANCE PASS' : 'BALANCE GATE BLOCKED';
report.status = status;
report.round5 = {
  status, gates, prices, drops,
  xp,
  gear,
  controls: {
    expedition: { trips: expedition.tripCount, cells: expedition.cellCount,
      timeouts: expedition.timeouts, routes: expedition.routes.map(({ route, gate }) => ({ route, gate })) },
    siltgate, deep, arena, calendar: { setup: calendarSetup, rows: calendarRows },
  },
  progression,
  prebuildVerification: { unit: { passedInSuite: unit.numPassedTests, passedInIsolatedRetry: retries.length, exclusions: skipped.length },
    typecheck: 'PASS', edge: 6, assetFiles: 34 },
  evidence,
};
writeFileSync(path, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ status, gates, registrations: Object.fromEntries(
  Object.entries(evidence).filter(([name]) => /Registration$/.test(name))) }, null, 2));
