import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptRaw, assess, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const [id] = process.argv.slice(2);
assert.match(id ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const out = resolve(root, `.superpowers/roles-troll-joint-held-${id}`);
const read = (directory, file) => readFileSync(resolve(root, directory, file));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const tidy = value => JSON.parse(encode(value));

const readerBytes = readFileSync(fileURLToPath(import.meta.url));
const readerSha256 = hash(readerBytes);
assert.deepEqual(readerBytes, read(out, 'audit-reader.mjs'));
assert.equal(readerSha256, read(out, 'audit-reader.sha256').toString().trim());
const reportBytes = read(out, 'report.json'), registrationBytes = read(out, 'registration.json');
const report = JSON.parse(reportBytes), registration = JSON.parse(registrationBytes);
assert.equal(hash(registrationBytes), report.registrationSha256);
assert.deepEqual(registration.targets, { trioClearCeiling: .285, replacementFloor: -.025 });
assert.equal(registration.thresholds.replacementFloor, -.03);
assert.equal(registration.held.length, 3);
assert.equal(new Set(registration.held.map(range => range.prefix)).size, 3);
assert.deepEqual(registration.held.map(range => range.indices), Array.from({ length: 3 }, () => [0, 9999]));
for (const [file, digest] of Object.entries(registration.scripts)) {
  assert.equal(hash(read(out, `setup/${file}.source`)), digest);
  assert.equal(hash(read('', file)), digest);
}

const cells = registration.cells;
const assessOwn = (cell, rows) => {
  const { replacementOf, ...own } = cell;
  return assess(own, new Map([[cell.label, rows]]));
};
const heldSolo = [];
for (const held of registration.held) {
  assert.equal(hash(read(held.folder, 'report.json')), held.reportHash);
  assert.equal(hash(read(held.folder, 'registration.json')), held.registrationHash);
  assert.equal(hash(read(held.folder, 'source-manifest.json')), held.sourceManifestHash);
  const rows = new Map();
  acceptRaw(resolve(root, held.folder), held.prefix, held.raw.filter(shard => shard.label === cells[0].label), rows);
  const series = rows.get(cells[0].label);
  assert.equal(series.length, 10_000);
  assert.ok(series.every(row => row.parity));
  assert.deepEqual(tidy(assessOwn(cells[0], series)), report.solo.individual[held.key]);
  heldSolo.push(...series);
}
assert.deepEqual(tidy(assessOwn(cells[0], heldSolo)), report.solo.pooled);

const verified = new Map();
for (const component of registration.components) {
  const entry = report.components.find(entry => entry.name === component.name);
  assert.ok(entry);
  assert.deepEqual(entry, JSON.parse(read(out, `${component.name}/result.json`)));
  const cell = cells[component.index];
  const pooled = [];
  for (const path of component.paths) {
    const held = registration.held.find(range => range.key === path.range);
    const evidence = entry.raw[held.key];
    assert.equal(evidence.type, path.type);
    if (path.type === 'sample') {
      assert.equal(resolve(root, evidence.folder), resolve(out, path.directory));
      for (const [part, files] of Object.entries(component.hashes)) for (const [file, digest] of Object.entries(files)) {
        assert.equal(hash(read(evidence.folder, `${part}/${file}`)), digest);
      }
    } else {
      assert.equal(evidence.folder, path.folder);
      assert.deepEqual(evidence.raw, path.raw);
    }
    const rows = new Map();
    acceptRaw(resolve(root, evidence.folder), held.prefix, evidence.raw, rows);
    assert.deepEqual([...rows.keys()], [cell.label]);
    const series = rows.get(cell.label);
    assert.equal(series.length, 10_000);
    assert.ok(series.every(row => row.parity));
    assert.deepEqual(tidy(assessOwn(cell, series)), entry.individual[held.key]);
    pooled.push(...series);
  }
  assert.deepEqual(tidy(assessOwn(cell, pooled)), entry.pooled);
  verified.set(component.name, { entry, clears: pooled.map(row => Number(row.candidate.clear)), seeds: pooled.map(row => row.seed) });
}

assert.equal(report.rankings.length, registration.pairs.length);
const candidates = [];
for (const { hp, interval, profileSha256 } of registration.pairs) {
  const entry = report.rankings.find(pair => pair.hp === hp && pair.interval === interval);
  assert.equal(entry.profileSha256, profileSha256);
  const trio = verified.get(`trio-${hp}`), duo = verified.get(`duo-${interval}`);
  const count = trio.clears.length;
  assert.equal(count, 30_000);
  assert.equal(duo.clears.length, count);
  let wins = 0, difference = 0, squares = 0;
  for (const [index, clear] of trio.clears.entries()) {
    assert.equal(trio.seeds[index], duo.seeds[index]);
    wins += clear;
    const delta = clear - duo.clears[index];
    difference += delta;
    squares += delta ** 2;
  }
  const clear = wins / count, replacement = difference / count;
  assert.equal(entry.trioClear, clear);
  assert.equal(entry.duoClear, duo.entry.pooled.current.clear);
  assert.equal(entry.replacement.mean, replacement);
  const error = Math.sqrt((squares - count * replacement ** 2) / (count * (count - 1)));
  assert.ok(Math.abs(replacement - 1.959964 * error - entry.replacement.interval[0]) < 1e-12);
  assert.ok(Math.abs(replacement + 1.959964 * error - entry.replacement.interval[1]) < 1e-12);
  assert.deepEqual(entry.soloPayout, report.solo.pooled.payoutDrift);
  assert.deepEqual(entry.duoPayout, duo.entry.pooled.payoutDrift);
  assert.deepEqual(entry.trioPayout, trio.entry.pooled.payoutDrift);
  const margin = Math.min(report.solo.margin, duo.entry.margin, trio.entry.margin, replacement + .03);
  assert.equal(entry.selectionMargin, margin);
  const passes = [report.solo, duo.entry, trio.entry].every(component => !component.pooled.failures.length)
    && replacement >= -.025 && clear <= .285;
  assert.equal(entry.eligible, passes);
  if (passes) candidates.push(entry);
}
candidates.sort((left, right) => right.selectionMargin - left.selectionMargin || left.hp - right.hp || left.interval - right.interval);
assert.deepEqual(report.selected, candidates[0] ?? null);
const audit = { readerSha256, registrationSha256: report.registrationSha256, reportSha256: hash(reportBytes),
  verifiedPairs: registration.pairs.length, pairedSeedsPerRoster: 30_000, eligiblePairs: candidates.length, selected: report.selected };
snapshot(out, 'audit.json', encode(audit));
console.log(JSON.stringify(audit));
