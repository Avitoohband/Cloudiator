import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptRaw, assess, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [id] = process.argv.slice(2);
assert.match(id ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const out = resolve(root, `.superpowers/roles-troll-two-held-${id}`);
const read = (dir, file) => readFileSync(resolve(dir, file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const decode = bytes => JSON.parse(bytes);
const numbers = value => decode(encode(value));

const readerBytes = readFileSync(fileURLToPath(import.meta.url));
const readerSha256 = hash(readerBytes);
assert.deepEqual(readerBytes, read(out, 'audit-reader.mjs'));
assert.equal(readerSha256, read(out, 'audit-reader.sha256').toString().trim());
const reportBytes = read(out, 'report.json');
const report = decode(reportBytes);
const registrationBytes = read(out, 'registration.json');
assert.equal(hash(registrationBytes), report.registrationSha256);
const registration = decode(registrationBytes);
assert.deepEqual(registration.variants, [11, 12, 13, 14, 15, 16, 17]);
assert.deepEqual(report.rankings.map(entry => entry.hp).sort((a, b) => a - b), registration.variants);
for (const seedRange of registration.held) assert.deepEqual(seedRange.indices, [0, 9999]);
assert.equal(new Set(registration.held.map(range => range.prefix)).size, 2);

const verified = [];
for (const entry of report.rankings) {
  const { hp } = entry;
  const samples = [];
  for (const held of registration.held) {
    const original = new Map();
    acceptRaw(resolve(root, held.folder), held.prefix, held.raw, original);
    const newTrio = new Map();
    const raw = entry.raw[held.key];
    const reuse = registration.archived.shards[hp];
    assert.equal(raw.reused, Boolean(held.key === 'hp10' && reuse));
    const shardFolder = raw.reused ? resolve(root, reuse.folder) : resolve(out, `${hp}/${held.key}`);
    if (raw.reused) assert.deepEqual(raw.shards, reuse.raw);
    acceptRaw(shardFolder, held.prefix, raw.shards, newTrio);
    const active = new Map([...original, ...newTrio]);
    assert.deepEqual([...active.values()].map(rows => rows.length), [10000, 10000, 10000]);
    assert.ok([...active.values()].every(rows => rows.every(row => row.parity)));
    assert.deepEqual(numbers(registration.cells.map(cell => assess(cell, active))), entry.individual[held.key]);
    samples.push(active);
  }
  const pooled = new Map(registration.cells.map(cell => [cell.label, samples.flatMap(active => active.get(cell.label))]));
  assert.deepEqual(numbers(registration.cells.map(cell => assess(cell, pooled))), entry.pooled);
  const trio = pooled.get(registration.cells[2].label), duo = pooled.get(registration.cells[1].label);
  const clear = trio.filter(row => row.candidate.clear).length / trio.length;
  const difference = (trio.filter(row => row.candidate.clear).length - duo.filter(row => row.candidate.clear).length) / trio.length;
  assert.equal(clear, entry.pooled[2].current.clear);
  assert.equal(difference, entry.pooled[2].candidatePaired.mean);
  assert.equal(entry.pooledPass, entry.pooled.every(cell => cell.failures.length === 0));
  const clearMargin = entry.margins.find(margin => margin.name === 'troll-hall-humans-3 clear');
  const replacementMargin = entry.margins.find(margin => margin.name === 'troll-hall-humans-3 replacement');
  assert.equal(clearMargin.value, clear);
  assert.equal(replacementMargin.value, difference);
  assert.ok(Math.abs(clearMargin.standardizedMargin - (registration.cells[2].band[1] - clear)
    / Math.sqrt(clear * (1 - clear) / trio.length)) < 1e-12);
  const changes = trio.map((row, index) => Number(row.candidate.clear) - Number(duo[index].candidate.clear));
  const squares = changes.reduce((sum, value) => sum + value ** 2, 0);
  const error = Math.sqrt((squares - trio.length * difference ** 2) / (trio.length * (trio.length - 1)));
  assert.ok(Math.abs(replacementMargin.standardizedMargin - (difference - registration.thresholds.replacementFloor) / error) < 1e-12);
  assert.equal(entry.nearest.standardizedMargin, Math.min(...entry.margins.map(margin => margin.standardizedMargin)));
  verified.push({ hp, samples: trio.length, clear, replacement: difference, pooledPass: entry.pooledPass,
    minimumMargin: entry.nearest.standardizedMargin });
}

const best = verified.filter(entry => entry.pooledPass).sort((a, b) => b.minimumMargin - a.minimumMargin || a.hp - b.hp).at(0);
assert.equal(report.selected, best?.hp ?? null);
const proof = { readerSha256, registrationSha256: report.registrationSha256, reportSha256: hash(reportBytes),
  selected: report.selected, verified };
snapshot(out, 'audit.json', encode(proof));
console.log(JSON.stringify(proof));
