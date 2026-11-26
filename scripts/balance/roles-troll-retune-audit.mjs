import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [, , run] = process.argv;
assert.match(run ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const evidence = resolve(root, `.superpowers/roles-troll-held-${run}`);
const held = resolve(root, '.superpowers/roles-matrix-troll-hall-reserved');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (dir, file) => readFileSync(resolve(dir, file));
function seal(dir, file, digest) {
  const bytes = read(dir, file);
  assert.equal(hash(bytes), digest, file);
  return bytes;
}
function rows(dir, prefix, shards) {
  const records = new Map();
  for (const shard of shards) {
    const retained = records.get(shard.label) ?? [];
    assert.equal(retained.length, shard.first);
    const series = seal(dir, shard.file, shard.digest).toString().trimEnd().split('\n').map(JSON.parse);
    assert.equal(series.length, shard.end - shard.first);
    for (const [index, row] of series.entries()) {
      assert.equal(row.label, shard.label);
      assert.equal(row.seed, `${prefix}${shard.first + index}`);
      assert.equal(row.parity, true);
    }
    records.set(shard.label, retained.concat(series));
  }
  return records;
}
const avg = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const standardError = (values, mean = avg(values)) => Math.sqrt(avg(values.map(value => (value - mean) ** 2)) / (values.length - 1));
const interval = (mean, error) => [mean - 1.959964 * error, mean + 1.959964 * error];
function margin(name, estimate, error, low, high) {
  const distance = Math.min(estimate - low, high - estimate);
  return { name, estimate, error, distance, standardizedMargin: error ? distance / error : null, interval: interval(estimate, error) };
}

const report = JSON.parse(read(evidence, 'report.json'));
const registration = JSON.parse(seal(evidence, 'registration.json', report.registrationSha256));
seal(held, 'report.json', registration.held.reportSha256);
seal(held, 'registration.json', registration.held.registrationSha256);
const previous = rows(held, registration.seedPrefix, registration.held.raw);
const output = [];
for (const [name, entry] of Object.entries(report.summaries)) {
  const byCell = new Map([...previous, ...rows(resolve(evidence, name), registration.seedPrefix, entry.raw)]);
  const margins = [];
  for (const [index, cell] of registration.cells.entries()) {
    const assessment = entry.assessments[index];
    const series = byCell.get(cell.label);
    assert.equal(series.length, 10000);
    const clear = avg(series.map(row => Number(row.candidate.clear)));
    assert.equal(clear, assessment.current.clear);
    if (cell.band) margins.push(margin(`${cell.label} clear`, clear, Math.sqrt(clear * (1 - clear) / series.length), ...cell.band));
    if (cell.replacementOf) {
      const prior = byCell.get(cell.replacementOf);
      const change = series.map((row, seed) => Number(row.candidate.clear) - Number(prior[seed].candidate.clear));
      const mean = avg(change);
      assert.equal(mean, assessment.candidatePaired.mean);
      margins.push(margin(`${cell.label} replacement`, mean, standardError(change, mean), registration.thresholds.replacementFloor, 1));
    }
    for (const key of ['xp', 'gold', 'salvage', 'gear']) {
      const perStamina = attempts => avg(attempts.map(attempt => attempt[key] / attempt.stamina));
      const anchor = avg(series.map(row => perStamina(row.baseline.attempts)));
      const change = avg(series.map(row => perStamina(row.candidate.attempts))) / anchor - 1;
      assert.ok(Math.abs(change - assessment.payoutDrift[key]) < 1e-9);
      const effects = series.map(row => (perStamina(row.candidate.attempts) - (1 + change) * perStamina(row.baseline.attempts)) / anchor);
      margins.push(margin(`${cell.label} ${key} / stamina`, change, standardError(effects), -registration.thresholds.payoutDrift, registration.thresholds.payoutDrift));
    }
  }
  const finite = margins.filter(v => v.standardizedMargin !== null).sort((a, b) => a.standardizedMargin - b.standardizedMargin);
  output.push({ name, failures: entry.assessments.flatMap(cell => cell.failures), nearest: finite[0], margins: finite });
}
output.sort((a, b) => b.nearest.standardizedMargin - a.nearest.standardizedMargin);
const ownBytes = readFileSync(fileURLToPath(import.meta.url));
const saved = 'audit-reader.mjs';
assert.ok(ownBytes.equals(read(evidence, saved)));
writeFileSync(resolve(evidence, 'audit.json'), `${JSON.stringify({ readerSha256: hash(ownBytes), reportSha256: hash(read(evidence, 'report.json')), rankings: output }, null, 2)}\n`, { flag: 'wx' });
console.log(JSON.stringify(output.map(({name, failures, nearest}) => ({name, failures, nearest}))));
