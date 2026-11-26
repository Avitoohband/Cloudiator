import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { acceptRaw, assess, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (directory, path) => readFileSync(resolve(directory, path));
const json = (directory, path) => JSON.parse(read(directory, path));
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const reserialized = value => JSON.parse(JSON.stringify(value));
const [label, ...extra] = process.argv.slice(2);
assert.match(label ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
assert.equal(extra.length, 0);

const directory = resolve(root, `.superpowers/roles-mountain-held-${label}`);
const source = resolve(root, '.superpowers/roles-matrix-troll-approved-expedition-v1');
const report = json(directory, 'report.json');
const registration = json(directory, 'registration.json');
const seedPrefix = registration.held.seedPrefix;
assert.equal(hash(read(directory, 'registration.json')), report.registrationSha256);
assert.equal(hash(read(source, 'report.json')), registration.held.reportHash);
assert.equal(hash(read(source, 'registration.json')), registration.held.registrationHash);
assert.equal(hash(read(source, 'source-manifest.json')), registration.held.sourceManifestHash);
for (const [file, digest] of Object.entries(registration.scripts)) {
  assert.equal(hash(read(directory, `setup/${file}.source`)), digest);
}
for (const [name, parts] of Object.entries(registration.sources)) for (const [part, files] of Object.entries(parts)) {
  for (const [file, digest] of Object.entries(files)) assert.equal(hash(read(directory, `${name}/${part}/${file}`)), digest);
}

const archived = new Map();
acceptRaw(source, seedPrefix, registration.held.raw, archived);
const rowsByName = new Map();
let rawShards = 0, rawPairs = 0;
const registeredVariants = registration.variants ?? [...registration.factors,
  ...registration.attackGrid.map(attack => ({ name: `frost-${attack}`, attack, gear: true }))];
for (const variant of registeredVariants) {
  const recorded = report.variants[variant.name];
  if (!recorded) continue;
  const rows = new Map();
  acceptRaw(resolve(directory, variant.name), seedPrefix, recorded.raw, rows);
  assert.deepEqual(json(directory, `${variant.name}/summary.json`), recorded);
  assert.deepEqual(registration.cases.map(cell => reserialized(assess(cell, rows))), recorded.cells);
  rawShards += recorded.raw.length;
  for (const [cell, series] of rows) {
    assert.equal(series.length, 2000);
    rawPairs += series.length;
    for (const [index, row] of series.entries()) {
      const earlier = archived.get(cell)[index];
      assert.equal(row.seed, earlier.seed);
      assert.equal(row.parity, true);
      assert.deepEqual(row.baseline, earlier.baseline);
      if (variant.name === 'control') assert.equal(row.digest, earlier.digest);
    }
  }
  rowsByName.set(variant.name, rows);
}

if (report.factorial) {
  for (const cell of registration.cases) {
    const indicator = row => Number(row.candidate.clear);
    const [both, gearOnly, frostOnly, neither] = registration.factors.map(variant => rowsByName.get(variant.name).get(cell.label));
    const effects = {
      frostEffectGearOn: both.map((row, index) => indicator(row) - indicator(gearOnly[index])),
      frostEffectGearOff: frostOnly.map((row, index) => indicator(row) - indicator(neither[index])),
      gearEffectFrostOn: both.map((row, index) => indicator(row) - indicator(frostOnly[index])),
      gearEffectFrostOff: gearOnly.map((row, index) => indicator(row) - indicator(neither[index])),
      interaction: both.map((row, index) => indicator(row) - indicator(gearOnly[index]) - indicator(frostOnly[index]) + indicator(neither[index])),
    };
    for (const [name, values] of Object.entries(effects)) {
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      const variance = (values.reduce((sum, value) => sum + value ** 2, 0) - values.length * mean ** 2) / (values.length - 1);
      const halfWidth = 1.959964 * Math.sqrt(variance / values.length);
      assert.equal(report.factorial[cell.label][name].mean, mean);
      assert.ok(Math.abs(report.factorial[cell.label][name].interval95[0] - (mean - halfWidth)) < 1e-12);
      assert.ok(Math.abs(report.factorial[cell.label][name].interval95[1] - (mean + halfWidth)) < 1e-12);
    }
  }
}

const actualOffers = registeredVariants.filter(variant => variant.attack > 0 && variant.gear && variant.name !== 'control');
const sampledOffers = actualOffers.slice(0, actualOffers.length - report.unsampledOffers.length);
assert.deepEqual(actualOffers.slice(sampledOffers.length).map(variant => variant.name), report.unsampledOffers);
const preferred = sampledOffers.find(variant => report.variants[variant.name].cells.every(cell => !cell.failures.length && !cell.crossings.length));
assert.deepEqual(report.selected, preferred ?? null);
const reader = fileURLToPath(import.meta.url);
const readerHash = hash(readFileSync(reader));
assert.equal(hash(read(directory, 'audit-reader.mjs')), readerHash);
assert.equal(read(directory, 'audit-reader.sha256').toString().trim(), readerHash);
const result = { readerHash, registrationSha256: report.registrationSha256, reportHash: hash(read(directory, 'report.json')),
  measuredVariants: rowsByName.size, rawShards, rawPairs, selected: report.selected };
snapshot(directory, 'audit.json', encode(result));
console.log(JSON.stringify(result));
