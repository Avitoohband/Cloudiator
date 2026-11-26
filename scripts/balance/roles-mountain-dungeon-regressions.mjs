import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { acceptRaw, assess, checkSources, queueShard, registerSources, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const here = fileURLToPath(import.meta.url);
const domain = 'supabase/functions/_shared/domain';
const profile = `${domain}/pve-profile.ts`;
const archives = [
  { dungeon: 'troll-hall', id: 'troll-joint-confirm-v1', samples: 10_000,
    reportSha256: '2ae8c5414fa70fa68b2912f1dbe2bb9c7ff1857fb781e1de0d8526cdfd5f9b7d' },
  { dungeon: 'raider-stronghold', id: 'raider-retune-confirm-v1', samples: 2_000,
    reportSha256: 'bfde9030ad9f8237ea4ab1c4ad40d1fd7698cc346386627d26c23eb9b535daf3' },
  { dungeon: 'wolf-den', id: 'retune-v1-reference', samples: 2_000,
    reportSha256: '44c5199ef2529d7ca5bcf0295e6382ada9d2e11815700199433784047c4558e7' },
];
const trollHallReplacementPolicy = { lossLimitPoints: 3.5, decimalPlaces: 1 };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (directory, file) => readFileSync(resolve(directory, file));
const json = (directory, file) => JSON.parse(read(directory, file));
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const matrixPath = id => resolve(root, `.superpowers/roles-matrix-${id}`);
const workspacePath = path => relative(root, path).replaceAll('\\', '/');

function loadEvidence(directory) {
  const reportBytes = read(directory, 'report.json');
  const registrationBytes = read(directory, 'registration.json');
  const manifestBytes = read(directory, 'source-manifest.json');
  const report = JSON.parse(reportBytes), registration = JSON.parse(registrationBytes);
  assert.equal(sha(registrationBytes), report.registrationSha256, `${directory} registration`);
  assert.equal(sha(manifestBytes), registration.sourceManifestSha256, `${directory} source manifest`);
  return { directory, report, reportSha256: sha(reportBytes), registration, manifest: JSON.parse(manifestBytes) };
}

function loadArchive(archive) {
  const evidence = loadEvidence(matrixPath(archive.id));
  assert.equal(evidence.reportSha256, archive.reportSha256, `${archive.id} sealed report`);
  const { directory, report, registration } = evidence;
  const cells = registration.cells.filter(cell => cell.kind === 'dungeon' && cell.legacy.dungeonId === archive.dungeon);
  assert.deepEqual(cells.map(cell => cell.label), [1, 2, 3].map(humans => `${archive.dungeon}-humans-${humans}`));
  const raw = report.raw.filter(shard => cells.some(cell => cell.label === shard.label));
  const rows = new Map();
  acceptRaw(directory, registration.seedPrefix, raw, rows);
  for (const cell of cells) {
    const samples = rows.get(cell.label);
    assert.equal(samples.length, archive.samples, cell.label);
    assert.ok(samples.every(sample => sample.parity && /^[0-9a-f]{64}$/.test(sample.digest)), cell.label);
  }
  const assessments = cells.map(cell => assess(cell, rows));
  assert.deepEqual(JSON.parse(JSON.stringify(assessments)), report.assessments.filter(cell => rows.has(cell.label)));
  return { ...evidence, ...archive, cells, raw, rows };
}

function proveSources(sources, prior, expedition) {
  assert.deepEqual(sources.baseline, expedition.manifest.baseline);
  assert.deepEqual(sources.candidate, expedition.manifest.candidate);
  const withoutProfile = files => Object.fromEntries(Object.entries(files).filter(([file]) => file !== profile));
  for (const archive of prior) {
    assert.deepEqual(sources.baseline, archive.manifest.baseline, `${archive.dungeon} retained baseline`);
    assert.deepEqual(withoutProfile(sources.candidate), withoutProfile(archive.manifest.candidate), `${archive.dungeon} shared files`);
  }
}

async function proveProfileScope(out, archived) {
  assert.equal(sha(read(archived.directory, `candidate/${profile}`)), archived.manifest.candidate[profile]);
  const load = directory => import(pathToFileURL(resolve(directory, 'candidate', profile)).href);
  const sourceOutsideTuning = directory => {
    const bytes = read(directory, `candidate/${profile}`).toString();
    const first = bytes.indexOf('const archer =');
    const last = bytes.indexOf('\ntype DungeonTuning ', first);
    assert.ok(first !== -1 && last > first, 'Missing encounter profile definitions');
    return bytes.slice(0, first) + bytes.slice(last);
  };
  assert.equal(sourceOutsideTuning(out), sourceOutsideTuning(archived.directory), 'Non-encounter profile source changed');
  const [previous, current] = await Promise.all([load(archived.directory), load(out)]);
  assert.notDeepEqual(current.expeditionElementProfile('mountain', 2), previous.expeditionElementProfile('mountain', 2));
  for (const expedition of ['woodland', 'outpost', 'mountain']) {
    for (const fight of [1, 2, 3]) {
      if (expedition === 'mountain' && fight === 2) continue;
      assert.deepEqual(current.expeditionElementProfile(expedition, fight), previous.expeditionElementProfile(expedition, fight));
    }
  }
  for (const { dungeon } of archives) {
    for (const fight of [1, 2, 3, 4]) {
      for (const enemy of [1, 2, 3, 4]) {
        assert.deepEqual(current.dungeonElementProfile(dungeon, fight, enemy), previous.dungeonElementProfile(dungeon, fight, enemy));
      }
    }
  }
}

const deterministicBytes = ({ cpuMs, elapsedMs, ...row }) => JSON.stringify(row);

async function rerunArchive(archive, out, workers) {
  const { cells, raw, registration, rows: original } = archive;
  const ranges = raw.filter(shard => shard.label === cells[0].label).map(({ first, end }) => ({ first, end }));
  for (const cell of cells) {
    assert.deepEqual(raw.filter(shard => shard.label === cell.label).map(({ first, end }) => ({ first, end })), ranges);
  }
  const jobs = ranges.map(range => ({ ...range, out, prefix: registration.seedPrefix, cells }));
  const batches = [];
  for (let index = 0; index < jobs.length; index += workers) {
    batches.push(...(await Promise.all(jobs.slice(index, index + workers).map(queueShard))).flat());
  }
  const rows = new Map();
  acceptRaw(out, registration.seedPrefix, batches, rows);
  const mismatches = [];
  const assessments = cells.map(cell => {
    const before = original.get(cell.label), after = rows.get(cell.label);
    assert.equal(after.length, before.length);
    let count = 0, firstSeed = null;
    for (const [index, row] of after.entries()) {
      if (deterministicBytes(row) === deterministicBytes(before[index])) continue;
      count++;
      firstSeed ??= row.seed;
    }
    if (count) mismatches.push({ label: cell.label, count, firstSeed });
    return assess(cell, rows, trollHallReplacementPolicy);
  });
  return { dungeon: archive.dungeon, reportSha256: archive.reportSha256, seedPrefix: registration.seedPrefix,
    pairs: archive.samples * cells.length, raw: batches, mismatches, assessments };
}

async function main() {
  const [id, expeditionId, workerLimit, ...extra] = process.argv.slice(2);
  if (id === '--preflight') {
    assert.equal(expeditionId, undefined);
    console.log(JSON.stringify(archives.map(loadArchive).map(({ dungeon, reportSha256, samples }) => ({ dungeon, reportSha256, samples }))));
    return;
  }
  assert.match(id ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Supply a new regression run ID');
  assert.match(expeditionId ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Supply the passed expedition run ID');
  assert.equal(extra.length, 0);
  const workers = Number(workerLimit ?? 8);
  assert.ok(Number.isInteger(workers) && workers >= 1 && workers <= 8);
  const prior = archives.map(loadArchive);
  const expedition = loadEvidence(matrixPath(expeditionId));
  assert.equal(expedition.report.group, 'expedition');
  assert.equal(expedition.report.status, 'MATRIX GROUP PASSED');
  assert.deepEqual(expedition.report.failures, []);

  const out = resolve(root, `.superpowers/roles-mountain-dungeon-regressions-${id}`);
  mkdirSync(out);
  const sources = registerSources(out);
  proveSources(sources, prior, expedition);
  await proveProfileScope(out, prior[0]);
  const runnerSha256 = snapshot(out, 'runner.mjs', readFileSync(here));
  const sourceManifestSha256 = snapshot(out, 'source-manifest.json', encode(sources));
  const registration = { registeredAt: new Date().toISOString(), runnerSha256, sourceManifestSha256, workers,
    expedition: { id: expeditionId, reportSha256: expedition.reportSha256, registrationSha256: expedition.report.registrationSha256 },
    trollHallReplacementPolicy, retainArchiveSeeds: true,
    archives: prior.map(({ id, dungeon, reportSha256, report, registration, samples, cells, raw }) => ({
      id, dungeon, reportSha256, registrationSha256: report.registrationSha256, sourceManifestSha256: registration.sourceManifestSha256,
      seedPrefix: registration.seedPrefix, seedIndices: [0, samples - 1], cells, raw,
    })) };
  const registrationSha256 = snapshot(out, 'registration.json', encode(registration));
  console.log(JSON.stringify({ registrationSha256, evidence: workspacePath(out) }));

  const results = [];
  for (const archive of prior) {
    const result = await rerunArchive(archive, out, workers);
    results.push(result);
    if (result.mismatches.length || result.assessments.some(cell => cell.failures.length)) break;
  }
  checkSources(out, sources);
  assert.equal(sha(readFileSync(here)), runnerSha256);
  assert.equal(sha(read(out, 'runner.mjs')), runnerSha256);
  const failures = results.flatMap(result => result.assessments.flatMap(cell => cell.failures.map(failure => `${cell.label}: ${failure}`)));
  const mismatches = results.flatMap(result => result.mismatches);
  const pairs = results.reduce((sum, result) => sum + result.pairs, 0);
  const status = failures.length || mismatches.length ? 'BALANCE GATE BLOCKED' : 'DUNGEON REFERENCES MATCH';
  const outcome = { status, registrationSha256, pairs, results, mismatches, failures };
  const reportSha256 = snapshot(out, 'report.json', encode(outcome));
  console.log(JSON.stringify({ status, reportSha256, pairs, mismatches, failures, evidence: workspacePath(out) }));
  process.exitCode = status === 'DUNGEON REFERENCES MATCH' ? 0 : 1;
}

await main();
