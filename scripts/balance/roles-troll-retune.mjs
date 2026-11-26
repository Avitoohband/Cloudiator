import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptRaw, assess, queueShard, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const held = resolve(root, '.superpowers/roles-matrix-troll-hall-reserved');
const profile = 'supabase/functions/_shared/domain/pve-profile.ts';
const runner = 'scripts/balance/roles-troll-retune.mjs';
const matrix = 'scripts/balance/roles-matrix.ts';
const knownReport = '585c3a547c195149da89c256705b27f30a8c71e098462ce1165e48e9f3f5f302';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (directory, file) => readFileSync(resolve(directory, file));
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);

function sealed(directory, file, digest) {
  const bytes = read(directory, file);
  assert.equal(hash(bytes), digest, file);
  return bytes;
}

function tune(bytes, choice) {
  const old = choice.kind === 'duo' ? 'helperIntervalBasisPoints: 10_225' : 'bossHealthReduction: 10';
  const value = choice.kind === 'duo' ? `10_${choice.value - 10_000}` : `${choice.value}`;
  const replacement = `${old.split(':')[0]}: ${value}`;
  const line = "  'troll-hall': { 2: { helperIntervalBasisPoints: 10_225 }, 3: { bossHealthReduction: 10 } },";
  const source = bytes.toString();
  assert.equal(source.split(line).length, 2);
  return Buffer.from(source.replace(line, line.replace(old, replacement)));
}

function prepare(out, variants, sourceManifest) {
  return Object.fromEntries(variants.map(variant => {
    const variantDir = resolve(out, variant.name);
    const hashes = Object.fromEntries(['baseline', 'candidate'].map(which => [which, Object.fromEntries(
      Object.entries(sourceManifest[which]).map(([file, digest]) => {
        const bytes = sealed(held, `${which}/${file}`, digest);
        const captured = which === 'candidate' && file === profile && variant.kind !== 'control' ? tune(bytes, variant) : bytes;
        return [file, snapshot(variantDir, `${which}/${file}`, captured)];
      }))]));
    return [variant.name, hashes];
  }));
}

function checkReplayedRows(old, measured, variant) {
  assert.equal(measured.size, variant.kind === 'control' ? 3 : 1);
  for (const [label, rows] of measured) {
    const heldRows = old.get(label);
    assert.equal(rows.length, heldRows.length);
    for (const [index, current] of rows.entries()) {
      const held = heldRows[index];
      assert.equal(current.seed, held.seed);
      assert.equal(current.parity, true);
      assert.deepEqual(current.baseline, held.baseline);
      if (variant.kind === 'control') {
        assert.equal(current.digest, held.digest);
        assert.deepEqual(current.candidate, held.candidate);
      }
    }
  }
}

async function main() {
  const [label, ...inputs] = process.argv.slice(2);
  assert.match(label ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.ok(inputs.length > 0);
  const variants = [{ name: 'control', kind: 'control' }, ...inputs.map(text => {
    const capture = /^(duo|trio)-(\d+)$/.exec(text);
    assert.ok(capture, `Invalid variant ${text}`);
    const [, kind, raw] = capture;
    const value = Number(raw);
    assert.ok(kind === 'duo' ? value > 10225 && value < 11000 : value > 10 && value < 100);
    return { name: text, kind, value };
  })];
  assert.equal(new Set(variants.map(variant => variant.name)).size, variants.length, 'Duplicate variants');

  const report = JSON.parse(sealed(held, 'report.json', knownReport));
  const heldRegistration = JSON.parse(sealed(held, 'registration.json', report.registrationSha256));
  const sourceManifest = JSON.parse(sealed(held, 'source-manifest.json', heldRegistration.sourceManifestSha256));
  assert.equal(report.status, 'BALANCE GATE BLOCKED');
  assert.deepEqual(heldRegistration.firstRange, [0, 1999]);
  assert.deepEqual(heldRegistration.reservedExtension, [2000, 9999]);
  assert.equal(heldRegistration.thresholds.replacementFloor, -.03);
  const { cells, seedPrefix } = heldRegistration;
  assert.deepEqual(cells.map(cell => cell.label), [1, 2, 3].map(count => `troll-hall-humans-${count}`));
  const old = new Map();
  acceptRaw(held, seedPrefix, report.raw, old);
  assert.ok(cells.every(cell => old.get(cell.label).length === 10000 && old.get(cell.label).every(row => row.parity)));

  const out = resolve(root, `.superpowers/roles-troll-held-${label}`);
  mkdirSync(out);
  const sourceHashes = prepare(out, variants, sourceManifest);
  const scripts = Object.fromEntries([runner, matrix, 'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts'].map(file =>
    [file, snapshot(out, `${file}.source`, read(root, file))]));
  const workerLogic = bytes => bytes.toString().split(/async function main\(\)|if \(!isMainThread\) parentPort/).filter((_, index) => index !== 1);
  const oldRunner = sealed(held, `setup/${matrix}.source`, sourceManifest.setup[matrix]);
  assert.deepEqual(workerLogic(read(root, matrix)), workerLogic(oldRunner), 'Matrix worker or assessment changed');
  const sampleRange = [0, 9999];
  const registration = { registeredAt: new Date().toISOString(), sourceHashes, scripts, variants, cells, seedPrefix, sampleRange, workers: 8,
    thresholds: heldRegistration.thresholds, held: { reportSha256: knownReport, registrationSha256: report.registrationSha256,
      sourceManifestSha256: heldRegistration.sourceManifestSha256, raw: report.raw },
    policy: 'Tune one Troll Hall coefficient per variant. Recompute every affected held seed, preserving unaffected sealed rows. Recompute all control seeds.' };
  const registrationSha256 = snapshot(out, 'registration.json', encode(registration));
  console.log(JSON.stringify({ registrationSha256, sampleRange, seedPrefix, label, variants }));

  const summaries = {};
  for (const variant of variants) {
    const selected = variant.kind === 'control' ? cells : [cells[variant.kind === 'duo' ? 1 : 2]];
    const variantDir = resolve(out, variant.name);
    const step = Math.ceil((sampleRange[1] + 1) / registration.workers);
    const jobs = [];
    for (let first = sampleRange[0]; first <= sampleRange[1]; first += step) {
      jobs.push(queueShard({ out: variantDir, prefix: seedPrefix, cells: selected, first, end: Math.min(first + step, sampleRange[1] + 1) }));
    }
    const raw = (await Promise.all(jobs)).flat();
    const measured = new Map();
    acceptRaw(variantDir, seedPrefix, raw, measured);
    checkReplayedRows(old, measured, variant);
    const rows = new Map([...old, ...measured]);
    const assessments = cells.map(cell => assess(cell, rows));
    const summary = { variant, raw, measuredLabels: [...measured.keys()], parityRows: raw.reduce((count, shard) => count + shard.end - shard.first, 0), assessments };
    summaries[variant.name] = summary;
    snapshot(variantDir, 'summary.json', encode(summary));
    console.log(JSON.stringify({ variant: variant.name, assessments: assessments.map(cell => ({ label: cell.label, clear: cell.current.clear,
      wilson95: cell.current.wilson95, replacement: cell.candidatePaired, payouts: cell.payoutDrift, failures: cell.failures, crossings: cell.crossings })) }));
  }
  for (const [file, digest] of Object.entries(scripts)) {
    sealed(root, file, digest);
    sealed(out, `${file}.source`, digest);
  }
  for (const [variant, parts] of Object.entries(sourceHashes)) for (const [part, files] of Object.entries(parts)) {
    for (const [file, digest] of Object.entries(files)) sealed(out, `${variant}/${part}/${file}`, digest);
  }
  sealed(out, 'registration.json', registrationSha256);
  snapshot(out, 'report.json', encode({ registrationSha256, sampleRange, summaries }));
}

await main();
