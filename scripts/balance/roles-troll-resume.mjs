import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { acceptRaw, assess, checkSources, queueShard, registerSources, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const original = resolve(root, '.superpowers/roles-matrix-retune-v1-reference');
const originalRegistrationSha = '32e7e945b898da8970722aa54db3f356de905423483ff222cbb52646249890d2';
const originalReportSha = '44c5199ef2529d7ca5bcf0295e6382ada9d2e11815700199433784047c4558e7';
const profile = 'supabase/functions/_shared/domain/pve-profile.ts';
const runner = 'scripts/balance/roles-matrix.ts';
const wrapper = 'scripts/balance/roles-troll-resume.mjs';
const reader = '.superpowers/roles-evidence/verify-troll-reservation.mjs';
const labels = [1, 2, 3].map(humans => `troll-hall-humans-${humans}`);
const workerCount = 4;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (directory, file) => readFileSync(resolve(directory, file));
const json = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const local = file => relative(root, file).replaceAll('\\', '/');

function readSealed(directory, file, digest) {
  const bytes = read(directory, file);
  assert.equal(hash(bytes), digest, `Sealed source changed: ${file}`);
  return bytes;
}

export function auditTrollReservation() {
  const registration = JSON.parse(readSealed(original, 'registration.json', originalRegistrationSha));
  const report = JSON.parse(readSealed(original, 'report.json', originalReportSha));
  const sources = JSON.parse(readSealed(original, 'source-manifest.json', registration.sourceManifestSha256));
  for (const variant of ['baseline', 'candidate', 'setup']) {
    for (const [file, digest] of Object.entries(sources[variant])) {
      const name = variant === 'setup' ? `${file}.source` : file;
      readSealed(original, `${variant}/${name}`, digest);
    }
  }

  assert.equal(report.registrationSha256, originalRegistrationSha);
  assert.equal(registration.seedPrefix, 'cloudiator-roles-matrix-retune-v1-reference-reference-');
  assert.deepEqual(registration.firstRange, [0, 1999]);
  assert.deepEqual(registration.reservedExtension, [2000, 9999]);
  const cells = registration.cells.filter(cell => labels.includes(cell.label));
  assert.deepEqual(cells.map(cell => cell.label), labels);
  const raw = report.raw.filter(batch => labels.includes(batch.label));
  const rows = new Map();
  acceptRaw(original, registration.seedPrefix, raw, rows);
  for (const label of labels) {
    assert.equal(rows.get(label)?.length, registration.reservedExtension[0]);
    assert.ok(rows.get(label).every(row => row.parity), `v3 parity failed in retained ${label}`);
  }
  return { registration, sources, cells, raw, rows };
}

export function proveRaiderOnly(held, current) {
  const share = /^const raiderStronghold(?:Room|Boss)Share = [\d_]+;$/;
  const roomProfile = /^const raiderStrongholdRoom(?:Archer|Profile)? = \{ (?:\.\.\.archer, )?attack: attack\('ember', raiderStrongholdRoomShare\) \};$/;
  const raiderEntry = /^  'raider-stronghold:[234]:[13]': (?:archer|raiderStrongholdRoom(?:Archer|Profile)?|\{ attack: attack\('ember'(?:, (?:raiderStronghold(?:Room|Boss)Share|[\d_]+))?\)(?:, resistances: \{ ember: 2500, storm: WEAKNESS \})? \})(?:, 'raider-stronghold:3:3': (?:archer|raiderStrongholdRoom(?:Archer|Profile)?))?,$/;
  const raiderTuning = /^  'raider-stronghold': \{ (?:[123]: \{ (?:bossHealthReduction|helperIntervalBasisPoints): [\d_]+ \}(?:, )?)+ \},$/;
  const unaffected = source => source.split(/\r?\n/)
    .filter(line => !share.test(line) && !roomProfile.test(line) && !raiderEntry.test(line) && !raiderTuning.test(line));
  assert.deepEqual(unaffected(current), unaffected(held), 'A non-Raider combat source changed');
}

function readRaiderPass(directory) {
  const reportBytes = read(directory, 'report.json');
  const report = JSON.parse(reportBytes);
  assert.equal(report.status, 'MATRIX GROUP PASSED', 'Raider must pass before taking the Troll Hall extension');
  assert.equal(report.group, 'raider-stronghold');
  assert.deepEqual(report.failures, []);
  assert.deepEqual(report.assessments.map(cell => cell.label), [1, 2, 3].map(humans => `raider-stronghold-humans-${humans}`));
  const registration = JSON.parse(readSealed(directory, 'registration.json', report.registrationSha256));
  const raiderSources = JSON.parse(readSealed(directory, 'source-manifest.json', registration.sourceManifestSha256));
  const raw = new Map();
  acceptRaw(directory, registration.seedPrefix, report.raw, raw);
  const audited = registration.cells.map(cell => assess(cell, raw));
  assert.deepEqual(JSON.parse(JSON.stringify(audited)), report.assessments);
  assert.ok(audited.every(cell => cell.failures.length === 0));
  return { sources: raiderSources, dependency: { evidence: local(directory),
    registrationSha256: report.registrationSha256, reportSha256: hash(reportBytes) } };
}

function compareSources(out, sources, held) {
  assert.deepEqual(sources.baseline, held.baseline);
  const shared = source => Object.fromEntries(Object.entries(source).filter(([file]) => file !== profile));
  assert.deepEqual(shared(sources.candidate), shared(held.candidate));
  proveRaiderOnly(read(original, `candidate/${profile}`).toString(), read(out, `candidate/${profile}`).toString());
  const matrixAmendment = '\nexport { acceptRaw, assess, checkSources, queueShard, registerSources, snapshot };\n';
  const archivedMatrix = read(original, `setup/${runner}.source`);
  assert.deepEqual(read(out, `setup/${runner}.source`), Buffer.concat([archivedMatrix, Buffer.from(matrixAmendment)]));
}

async function run(raider) {
  const held = auditTrollReservation();
  const { registration: prior, cells, rows } = held;
  const out = resolve(root, '.superpowers/roles-matrix-troll-hall-reserved');
  const raiderDirectory = resolve(root, raider);
  // Read the pass before creating the receipt directory. Measure only after dependency and source digests are pinned.
  const raiderPass = readRaiderPass(raiderDirectory);
  mkdirSync(out);
  const sources = registerSources(out);
  const { dependency } = raiderPass;
  assert.deepEqual(raiderPass.sources.candidate, sources.candidate);
  assert.deepEqual(raiderPass.sources.baseline, sources.baseline);
  compareSources(out, sources, held.sources);
  const wrapperSha256 = snapshot(out, `setup/${wrapper}.source`, read(root, wrapper));
  const readerSha256 = snapshot(out, `setup/${reader}.source`, read(root, reader));
  const sourceManifestSha256 = snapshot(out, 'source-manifest.json', json(sources));
  for (const batch of held.raw) snapshot(out, batch.file, readSealed(original, batch.file, batch.digest));
  const registration = { registeredAt: sources.registeredAt, sourceManifestSha256, wrapperSha256,
    reader: { file: reader, sha256: readerSha256 },
    prerequisite: dependency, inherited: { evidence: local(original), registrationSha256: originalRegistrationSha,
      reportSha256: originalReportSha, raw: held.raw },
    seedPrefix: prior.seedPrefix, firstRange: prior.firstRange, reservedExtension: prior.reservedExtension,
    thresholds: prior.thresholds, cells, workers: workerCount,
    sourceComparison: 'Baseline and shared candidate are byte-identical. Candidate profile differences are confined to Raider Stronghold. The matrix runner adds exports only.',
    policy: 'Resume only this reservation. Take every reserved seed once and retain each original sample. Apply the original point gates and report interval crossings at the cap.' };
  const registrationSha256 = snapshot(out, 'registration.json', json(registration));
  console.log(JSON.stringify({ evidence: local(out), registrationSha256, wrapperSha256,
    matrixSha256: sources.setup[runner], inherited: prior.firstRange, extension: prior.reservedExtension }));

  const [first, last] = prior.reservedExtension;
  const end = last + 1;
  const size = Math.ceil((end - first) / workerCount);
  const shards = [];
  for (let index = first; index < end; index += size) {
    shards.push({ out, prefix: prior.seedPrefix, cells, first: index, end: Math.min(index + size, end) });
  }
  const batches = (await Promise.all(shards.map(queueShard))).flat();
  acceptRaw(out, prior.seedPrefix, batches, rows);
  checkSources(out, sources);
  assert.equal(hash(read(root, wrapper)), wrapperSha256);
  readSealed(out, `setup/${wrapper}.source`, wrapperSha256);
  readSealed(out, `setup/${reader}.source`, readerSha256);
  readSealed(out, 'registration.json', registrationSha256);
  readSealed(out, 'source-manifest.json', sourceManifestSha256);
  readSealed(raiderDirectory, 'report.json', dependency.reportSha256);

  for (const label of labels) assert.equal(rows.get(label)?.length, end);
  const assessments = cells.map(cell => assess(cell, rows));
  const failures = assessments.flatMap(cell => cell.failures.map(failure => `${cell.label}: ${failure}`));
  const unresolved = assessments.flatMap(cell => cell.crossings.map(crossing => `${cell.label}: ${crossing}`));
  const status = failures.length ? 'BALANCE GATE BLOCKED' : 'MATRIX GROUP PASSED';
  const report = { status, group: 'troll-hall', evidence: local(out), registrationSha256,
    raw: [...held.raw, ...batches], assessments, failures, unresolved };
  snapshot(out, 'report.json', json(report));
  console.log(JSON.stringify({ status, evidence: local(out), failures, unresolved }));
  process.exitCode = status === 'MATRIX GROUP PASSED' ? 0 : 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const raider = process.argv[2];
  if (raider === '--audit') {
    const { registration, cells, raw } = auditTrollReservation();
    proveRaiderOnly(read(original, `candidate/${profile}`).toString(), read(root, profile).toString());
    console.log(JSON.stringify({ audited: true, retained: registration.firstRange, extension: registration.reservedExtension,
      seedPrefix: registration.seedPrefix, cells: cells.map(cell => cell.label), rawShards: raw.length }));
  } else {
    assert.match(raider ?? '', /^\.superpowers\/roles-matrix-[a-z0-9-]+$/, 'Supply a sealed Raider matrix pass directory');
    await run(raider);
  }
}
