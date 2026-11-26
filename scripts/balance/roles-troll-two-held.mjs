import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptRaw, assess, queueShard, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const profile = 'supabase/functions/_shared/domain/pve-profile.ts';
const matrix = 'scripts/balance/roles-matrix.ts';
const registeredSources = [
  { key: 'hp10', folder: '.superpowers/roles-matrix-troll-hall-reserved', hp: 10,
    reportHash: '585c3a547c195149da89c256705b27f30a8c71e098462ce1165e48e9f3f5f302' },
  { key: 'hp18', folder: '.superpowers/roles-matrix-troll-fresh-hp18-v1', hp: 18,
    reportHash: '00097f04faa87350499948286e5bfa6935c3f875d08e285742b753a9424f914f' },
];
const archived = { folder: '.superpowers/roles-troll-held-v1', reused: [12, 14, 16],
  reportHash: '69f258108ae76ec8ffb89dfd633f831efc01a553f036361ac384e5238383ba6b' };
const sampleCount = 10_000;
const shardSize = 1_250;
const keys = ['xp', 'gold', 'salvage', 'gear'];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (folder, file) => readFileSync(resolve(root, folder, file));
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const standardError = values => {
  const average = mean(values);
  return Math.sqrt(mean(values.map(value => (value - average) ** 2)) / (values.length - 1));
};

function sealed(folder, file, expected) {
  const bytes = read(folder, file);
  assert.equal(hash(bytes), expected, file);
  return bytes;
}

function replaceHealth(bytes, previous, next) {
  const line = hp => `  'troll-hall': { 2: { helperIntervalBasisPoints: 10_225 }, 3: { bossHealthReduction: ${hp} } },`;
  const source = bytes.toString();
  assert.equal(source.split(line(previous)).length, 2);
  return Buffer.from(source.replace(line(previous), line(next)));
}

function loadSource(range) {
  const report = JSON.parse(sealed(range.folder, 'report.json', range.reportHash));
  const registration = JSON.parse(sealed(range.folder, 'registration.json', report.registrationSha256));
  const manifests = JSON.parse(sealed(range.folder, 'source-manifest.json', registration.sourceManifestSha256));
  const rows = new Map();
  acceptRaw(resolve(root, range.folder), registration.seedPrefix, report.raw, rows);
  assert.deepEqual(registration.cells.map(cell => cell.label), [1, 2, 3].map(count => `troll-hall-humans-${count}`));
  assert.deepEqual([...rows.keys()], registration.cells.map(cell => cell.label));
  assert.equal(registration.firstRange[0], 0);
  assert.equal(registration.reservedExtension?.[1] ?? registration.firstRange[1], sampleCount - 1);
  for (const series of rows.values()) {
    assert.equal(series.length, sampleCount);
    assert.ok(series.every(sample => sample.parity));
  }
  for (const part of ['baseline', 'candidate']) for (const [file, digest] of Object.entries(manifests[part])) {
    sealed(range.folder, `${part}/${file}`, digest);
  }
  const archivedWorker = sealed(range.folder, `setup/${matrix}.source`, manifests.setup[matrix]);
  const logic = bytes => bytes.toString().split(/async function main\(\)|if \(!isMainThread\) parentPort/).filter((_, index) => index !== 1);
  assert.deepEqual(logic(archivedWorker), logic(read('', matrix)), 'Measurement or assessment changed');
  return { ...range, report, registration, manifests, rows };
}

function score(cells, rows, findings, thresholds) {
  const margins = [];
  const add = (name, value, error, low, high) => {
    const distance = Math.min(value - low, high - value);
    if (error > 0) margins.push({ name, value, distance, standardError: error, standardizedMargin: distance / error });
  };
  for (const [index, cell] of cells.entries()) {
    const series = rows.get(cell.label), finding = findings[index];
    if (cell.band) {
      const clear = finding.current.clear;
      add(`${cell.label} clear`, clear, Math.sqrt(clear * (1 - clear) / series.length), ...cell.band);
    }
    if (cell.replacementOf) {
      const prior = rows.get(cell.replacementOf);
      const changes = series.map((row, i) => Number(row.candidate.clear) - Number(prior[i].candidate.clear));
      assert.equal(mean(changes), finding.candidatePaired.mean);
      add(`${cell.label} replacement`, finding.candidatePaired.mean, standardError(changes), thresholds.replacementFloor, 1);
    }
    if (cell.reference) for (const key of keys) {
      const rate = attempts => mean(attempts.map(attempt => attempt[key] / attempt.stamina));
      const anchor = finding.old.payoutPerStamina[key], change = finding.payoutDrift[key];
      if (change === null || anchor === 0) continue;
      const effects = series.map(row => (rate(row.candidate.attempts) - (1 + change) * rate(row.baseline.attempts)) / anchor);
      add(`${cell.label} ${key} / stamina`, change, standardError(effects), -thresholds.payoutDrift, thresholds.payoutDrift);
    }
  }
  margins.sort((a, b) => a.standardizedMargin - b.standardizedMargin);
  return { nearest: margins[0], margins };
}

async function main() {
  const [id, workerLimit, ...extra] = process.argv.slice(2);
  assert.match(id ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(extra.length, 0);
  const workers = Number(workerLimit ?? 8);
  assert.ok(Number.isInteger(workers) && workers >= 1 && workers <= 8);
  const ranges = registeredSources.map(loadSource);
  const [first, second] = ranges;
  assert.deepEqual(first.registration.cells, second.registration.cells);
  assert.deepEqual(first.registration.thresholds, second.registration.thresholds);
  assert.notEqual(first.registration.seedPrefix, second.registration.seedPrefix);
  assert.deepEqual(first.manifests.baseline, second.manifests.baseline);
  const withoutProfile = sources => Object.fromEntries(Object.entries(sources).filter(([file]) => file !== profile));
  assert.deepEqual(withoutProfile(first.manifests.candidate), withoutProfile(second.manifests.candidate));
  const firstProfile = read(first.folder, `candidate/${profile}`);
  assert.deepEqual(replaceHealth(firstProfile, first.hp, second.hp), read(second.folder, `candidate/${profile}`));

  const archivedReport = JSON.parse(sealed(archived.folder, 'report.json', archived.reportHash));
  const archivedRegistration = JSON.parse(sealed(archived.folder, 'registration.json', archivedReport.registrationSha256));
  assert.equal(archivedRegistration.held.reportSha256, first.reportHash);
  assert.equal(archivedRegistration.seedPrefix, first.registration.seedPrefix);
  assert.deepEqual(archivedRegistration.cells, first.registration.cells);
  assert.deepEqual(archivedRegistration.thresholds, first.registration.thresholds);
  assert.deepEqual(archivedRegistration.sampleRange, [0, sampleCount - 1]);
  const variants = [11, 12, 13, 14, 15, 16, 17];
  const cells = first.registration.cells;
  const thresholds = first.registration.thresholds;
  const out = resolve(root, `.superpowers/roles-troll-two-held-${id}`);
  mkdirSync(out);
  const scripts = Object.fromEntries([fileURLToPath(import.meta.url), resolve(root, matrix), resolve(root, 'scripts/balance/verify-v3.ts'),
    resolve(root, 'scripts/balance/sims.ts')].map(file => {
    const base = file.split(/[\\/]/).at(-1);
    return [file, snapshot(out, `setup/${base}.source`, readFileSync(file))];
  }));
  const archivedShards = {}, variantSources = {};
  for (const hp of variants) {
    const target = replaceHealth(firstProfile, first.hp, hp);
    const sourceHashes = { baseline: first.manifests.baseline, candidate: { ...first.manifests.candidate, [profile]: hash(target) } };
    for (const range of ranges) {
      if (range === first && archived.reused.includes(hp)) {
        const name = `trio-${hp}`;
        const archivedFolder = `${archived.folder}/${name}`;
        assert.deepEqual(archivedRegistration.sourceHashes[name], sourceHashes);
        for (const [part, files] of Object.entries(sourceHashes)) for (const [file, digest] of Object.entries(files)) {
          sealed(archivedFolder, `${part}/${file}`, digest);
        }
        const raw = archivedReport.summaries[name].raw;
        for (const shard of raw) sealed(archivedFolder, shard.file, shard.digest);
        archivedShards[hp] = { folder: archivedFolder, raw };
        continue;
      }
      for (const [part, files] of Object.entries(sourceHashes)) for (const [file, digest] of Object.entries(files)) {
        const stored = part === 'candidate' && file === profile ? target : read(first.folder, `${part}/${file}`);
        assert.equal(snapshot(out, `${hp}/${range.key}/${part}/${file}`, stored), digest);
      }
    }
    variantSources[hp] = sourceHashes;
  }
  const registration = { registeredAt: new Date().toISOString(), scripts, cells, thresholds, workers, shardSize,
    variants, variantSources, archived: { ...archived, registrationHash: archivedReport.registrationSha256, shards: archivedShards },
    held: ranges.map(range => ({ key: range.key, folder: range.folder, previousHp: range.hp, reportHash: range.reportHash,
      registrationHash: range.report.registrationSha256, sourceManifestHash: range.registration.sourceManifestSha256,
      prefix: range.registration.seedPrefix, indices: [0, sampleCount - 1], raw: range.report.raw })),
    scoring: 'Check all existing matrix gates on 20,000 pooled pairs. Rank pooled point-pass candidates by the largest minimum pooled standardized distance from a clear, replacement or payout limit. Report the two ranges separately for context. Use the lower HP reduction if scores tie.' };
  const registrationSha256 = snapshot(out, 'registration.json', encode(registration));
  console.log(JSON.stringify({ registrationSha256, variants, workers, exactPairsPerRoster: 2 * sampleCount }));

  const rankings = [];
  // Warm the likely interior first. The final ranking always includes all registered values.
  for (const hp of [14, 15, 13, 16, 12, 17, 11]) {
    const raw = {}, samples = {};
    const jobs = ranges.flatMap(range => {
      if (range === first && archivedShards[hp]) return [];
      return Array.from({ length: sampleCount / shardSize }, (_, index) => ({ range, out: resolve(out, `${hp}/${range.key}`),
        prefix: range.registration.seedPrefix, cells: [cells[2]], first: index * shardSize, end: (index + 1) * shardSize }));
    });
    for (let index = 0; index < jobs.length; index += workers) {
      await Promise.all(jobs.slice(index, index + workers).map(async job => {
        (raw[job.range.key] ??= []).push(...await queueShard(job));
      }));
    }
    for (const range of ranges) {
      const reuse = range === first ? archivedShards[hp] : undefined;
      const measurements = new Map();
      const shards = reuse?.raw ?? raw[range.key].sort((left, right) => left.first - right.first);
      acceptRaw(reuse ? resolve(root, reuse.folder) : resolve(out, `${hp}/${range.key}`), range.registration.seedPrefix, shards, measurements);
      const trio = measurements.get(cells[2].label), prior = range.rows.get(cells[2].label);
      assert.deepEqual([...measurements.keys()], [cells[2].label]);
      assert.equal(trio.length, sampleCount);
      for (const [index, row] of trio.entries()) {
        const control = prior[index];
        assert.equal(row.seed, control.seed);
        assert.equal(row.parity, true);
        assert.deepEqual(row.baseline, control.baseline);
      }
      samples[range.key] = new Map([...range.rows, ...measurements]);
      raw[range.key] = { reused: Boolean(reuse), shards };
    }
    const individual = Object.fromEntries(ranges.map(range => [range.key, cells.map(cell => assess(cell, samples[range.key]))]));
    const pooledRows = new Map(cells.map(cell => [cell.label, ranges.flatMap(range => samples[range.key].get(cell.label))]));
    const pooled = cells.map(cell => assess(cell, pooledRows));
    const hardFails = estimates => estimates.flatMap(cell => cell.failures);
    const scoreResult = score(cells, pooledRows, pooled, thresholds);
    const bothPass = Object.values(individual).every(estimates => hardFails(estimates).length === 0);
    const entry = { hp, bothPass, pooledPass: hardFails(pooled).length === 0, individual, pooled, ...scoreResult, raw };
    snapshot(out, `${hp}/summary.json`, encode(entry));
    rankings.push(entry);
    console.log(JSON.stringify({ hp, bothPass, trio: Object.fromEntries(Object.entries(individual).map(([range, findings]) =>
      [range, [findings[2].current.clear, findings[2].candidatePaired.mean, findings[2].payoutDrift.salvage, ...hardFails(findings)]])),
      pooled: [pooled[2].current.clear, pooled[2].candidatePaired.mean, pooled[2].payoutDrift.salvage], nearest: scoreResult.nearest }));
  }

  for (const [file, digest] of Object.entries(scripts)) assert.equal(hash(readFileSync(file)), digest);
  for (const [hp, parts] of Object.entries(variantSources)) for (const range of ranges) {
    if (range === first && archivedShards[hp]) continue;
    for (const [part, files] of Object.entries(parts)) for (const [file, digest] of Object.entries(files)) {
      sealed(out, `${hp}/${range.key}/${part}/${file}`, digest);
    }
  }
  sealed(out, 'registration.json', registrationSha256);
  rankings.sort((a, b) => Number(b.pooledPass) - Number(a.pooledPass)
    || b.nearest.standardizedMargin - a.nearest.standardizedMargin || a.hp - b.hp);
  const selected = rankings[0].pooledPass ? rankings[0].hp : null;
  const reportSha256 = snapshot(out, 'report.json', encode({ registrationSha256, selected, rankings }));
  console.log(JSON.stringify({ selected, registrationSha256, reportSha256 }));
}

await main();
