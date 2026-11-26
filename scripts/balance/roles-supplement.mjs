// Offline supplemental fixtures. Combat, source sealing and registered thresholds are shared with roles-matrix.ts.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { acceptRaw, assess, checkSources, queueShard, registerSources, snapshot } from './roles-matrix.ts';
import { buildAt } from './verify-v3.ts';

const [group, ...extra] = process.argv.slice(2);
assert.ok((group === 'progressed' || group === 'troll-exceptions') && !extra.length);
const output = resolve(`.superpowers/roles-matrix-mountain-retune-${group}-v1`);
const relativeOutput = `.superpowers/roles-matrix-mountain-retune-${group}-v1`;
const confirmation = '.superpowers/roles-matrix-mountain-retune-confirm-v1';
const acceptedTroll = '.superpowers/roles-matrix-troll-joint-confirm-v1';
const archived = '.superpowers/balance-round10/troll-hall-results.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => readFileSync(path);
const json = path => JSON.parse(read(path));
const bytes = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

const expeditionRegistration = json(`${confirmation}/registration.json`);
const trollRegistration = json(`${acceptedTroll}/registration.json`);
assert.equal(sha256(read(`${confirmation}/registration.json`)), json(`${confirmation}/report.json`).registrationSha256);
assert.equal(sha256(read(`${acceptedTroll}/registration.json`)), json(`${acceptedTroll}/report.json`).registrationSha256);

function progressedCells() {
  const picked = expeditionRegistration.cells.filter(cell => cell.enabled.pve.role !== null);
  const cells = picked.flatMap(cell => {
    const { ability } = cell.enabled.pve.role;
    const match = cell.label.slice(0, -(ability.length + 1));
    return [{ ...cell, label: `${match}-none`, enabled: { ...cell.enabled, pve: { ...cell.enabled.pve, role: null } } }, cell];
  });
  assert.equal(new Set(cells.map(cell => cell.label)).size, 48);
  return cells;
}

function historicalTrollCells() {
  const archive = json(archived);
  const template = trollRegistration.cells.find(cell => cell.label === 'troll-hall-humans-3');
  const fixtures = archive.proposed.filter(row => row.humans === 3 && ['light', 'mixed'].includes(row.kit) && row.winRate < .10);
  assert.equal(fixtures.length, 48);
  return fixtures.map(fixture => {
    const label = `troll-hall-archived-${fixture.kit}-${fixture.stances.join('-')}`;
    const seats = template.legacy.seats.map((seat, index) => {
      assert.equal(seat.kind, 'human');
      assert.equal(seat.build.classId, fixture.classes[index]);
      return { ...seat, build: { ...buildAt(seat.level, seat.build.classId, 'sword', fixture.armor[index]), stance: fixture.stances[index] } };
    });
    return { label, kind: 'dungeon', filler: template.filler, archivedClear: fixture.winRate,
      legacy: { ...template.legacy, seats }, enabled: { ...template.enabled,
        seats: template.enabled.seats.map((seat, index) => ({ ...seat, build: seats[index].build })) } };
  });
}

const cells = group === 'progressed' ? progressedCells() : historicalTrollCells();
const workers = 6;
const seedPrefix = `cloudiator-roles-supplement-mountain-retune-${group}-v1-`;
mkdirSync(output);
const sources = registerSources(output);
const frozen = json(`${confirmation}/source-manifest.json`);
assert.deepEqual(sources.baseline, frozen.baseline);
assert.deepEqual(sources.candidate, frozen.candidate);
const setup = Object.fromEntries(['scripts/balance/roles-supplement.mjs', `${confirmation}/registration.json`,
  `${confirmation}/report.json`, `${acceptedTroll}/registration.json`, `${acceptedTroll}/report.json`, ...(group === 'troll-exceptions' ? [archived] : [])]
  .map(file => [file, snapshot(output, `supplement/${file}.source`, read(file))]));
const sourceManifestSha256 = snapshot(output, 'source-manifest.json', bytes(sources));
const registration = { group, seedPrefix, sourceManifestSha256, setup, workers, cells,
  initialRange: [0, 1999], reservedExtension: [2000, 9999], thresholds: expeditionRegistration.thresholds,
  policy: 'Apply course clear and payout drift to matched progressed No role fixtures. Historical low-clear cohorts are review-only on absolute clears and payouts. Apply native boss hit, timeouts, CPU and parity gates to all applicable cells. Expand registered crossings only if there is no distinct hard failure.' };
const registrationSha256 = snapshot(output, 'registration.json', bytes(registration));
console.log(JSON.stringify({ group, registrationSha256, cells: cells.length, initialRange: registration.initialRange }));

let first = 0, end = 2000;
const rows = new Map(), raw = [];
let assessments;
do {
  const width = Math.ceil((end - first) / workers);
  const shards = [];
  for (let start = first; start < end; start += width) shards.push({ out: output, prefix: seedPrefix, cells, first: start, end: Math.min(end, start + width) });
  const batches = (await Promise.all(shards.map(queueShard))).flat();
  acceptRaw(output, seedPrefix, batches, rows);
  raw.push(...batches);
  assessments = cells.map(cell => assess(cell, rows));
  const definitive = assessments.some(cell => cell.failures.some(failure => !cell.crossings.some(crossing => failure.startsWith(crossing))));
  if (end === 10000 || definitive || !assessments.some(cell => cell.crossings.length)) break;
  first = end;
  end = 10000;
} while (first < end);
checkSources(output, sources);
for (const [file, digest] of Object.entries(setup)) {
  assert.equal(sha256(read(file)), digest, file);
  assert.equal(sha256(read(resolve(output, `supplement/${file}.source`))), digest, file);
}

const matchedRoles = cells.flatMap(cell => {
  const ability = cell.enabled.pve?.role?.ability;
  if (!ability) return [];
  const control = `${cell.label.slice(0, -(ability.length + 1))}-none`;
  const controls = rows.get(control);
  const selected = rows.get(cell.label);
  const sums = selected.reduce((result, row, index) => {
    const compare = controls[index];
    assert.equal(row.seed, compare.seed);
    return { addedWins: result.addedWins + +row.candidate.clear - +compare.candidate.clear,
      casts: result.casts + (row.candidate.abilityCasts[ability] ?? 0) };
  }, { addedWins: 0, casts: 0 });
  return [{ label: cell.label, control, level: cell.enabled.pve.role.level, clearDrift: sums.addedWins / selected.length,
    totalCasts: sums.casts, roleXp: assessments.find(row => row.label === cell.label).current.roleXp }];
});
const failures = assessments.flatMap(cell => cell.failures.map(failure => `${cell.label}: ${failure}`));
const report = { group, status: failures.length ? 'BALANCE GATE BLOCKED' : 'MATRIX GROUP PASSED', registrationSha256,
  evidence: relativeOutput, failures, raw, assessments, matchedRoles };
snapshot(output, 'report.json', bytes(report));
console.log(JSON.stringify({ group, status: report.status, failures, evidence: report.evidence }));
process.exitCode = Number(failures.length > 0);
