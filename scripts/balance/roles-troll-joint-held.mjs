import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acceptRaw, assess, queueShard, snapshot } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const matrix = 'scripts/balance/roles-matrix.ts';
const profile = 'supabase/functions/_shared/domain/pve-profile.ts';
const sourceRanges = [
  { key: 'hp10', hp: 10, folder: '.superpowers/roles-matrix-troll-hall-reserved',
    reportHash: '585c3a547c195149da89c256705b27f30a8c71e098462ce1165e48e9f3f5f302' },
  { key: 'hp18', hp: 18, folder: '.superpowers/roles-matrix-troll-fresh-hp18-v1',
    reportHash: '00097f04faa87350499948286e5bfa6935c3f875d08e285742b753a9424f914f' },
  { key: 'hp15', hp: 15, folder: '.superpowers/roles-matrix-troll-two-range-confirm-v1',
    reportHash: '43dcf6e659a47ce6448974fa1f374417fc2651a665d926eeaaa28052db788259' },
];
const archive = { folder: '.superpowers/roles-troll-held-v1', duo: [10275, 10300, 10325, 10350], trio: [12],
  reportHash: '69f258108ae76ec8ffb89dfd633f831efc01a553f036361ac384e5238383ba6b' };
const hpValues = [0, 1, 2, 3, 4, 6, 8, 10, 12];
const intervalValues = [10225, 10250, 10265, 10275, 10290, 10300, 10310, 10325, 10350];
const targets = { trioClearCeiling: 0.285, replacementFloor: -0.025 };
const sampleCount = 10_000;
const shardSize = 1250;
const baseDuoIntervalMs = 855;
const controlInterval = 10225;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const read = (folder, file) => readFileSync(resolve(root, folder, file));
const encode = value => Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
const mean = values => values.reduce((total, value) => total + value, 0) / values.length;

function sealed(folder, file, expected) {
  const bytes = read(folder, file);
  assert.equal(hash(bytes), expected, `${folder}/${file}`);
  return bytes;
}

function tunedProfile(bytes, previousHp, hp, interval) {
  const line = (reduction, basisPoints) => `  'troll-hall': { 2: { helperIntervalBasisPoints: ${Math.floor(basisPoints / 1000)}_${String(basisPoints % 1000).padStart(3, '0')} }, 3: { bossHealthReduction: ${reduction} } },`;
  const source = bytes.toString(), expected = line(previousHp, controlInterval);
  assert.equal(source.split(expected).length, 2, 'Unexpected Troll Hall balance source');
  return Buffer.from(source.replace(expected, line(hp, interval)));
}

function sourceRows(directory, prefix, raw) {
  const rows = new Map();
  acceptRaw(resolve(root, directory), prefix, raw, rows);
  for (const series of rows.values()) {
    assert.equal(series.length, sampleCount);
    assert.ok(series.every(row => row.parity));
  }
  return rows;
}

function loadRange(range, matrixBytes) {
  const report = JSON.parse(sealed(range.folder, 'report.json', range.reportHash));
  const registration = JSON.parse(sealed(range.folder, 'registration.json', report.registrationSha256));
  const manifest = JSON.parse(sealed(range.folder, 'source-manifest.json', registration.sourceManifestSha256));
  assert.deepEqual(registration.cells.map(cell => cell.label), [1, 2, 3].map(count => `troll-hall-humans-${count}`));
  assert.equal(registration.firstRange[0], 0);
  assert.equal(registration.reservedExtension?.[1] ?? registration.firstRange[1], sampleCount - 1);
  const rows = sourceRows(range.folder, registration.seedPrefix, report.raw);
  assert.deepEqual([...rows.keys()], registration.cells.map(cell => cell.label));
  for (const part of ['baseline', 'candidate']) for (const [file, digest] of Object.entries(manifest[part])) {
    sealed(range.folder, `${part}/${file}`, digest);
  }
  const frozenWorker = sealed(range.folder, `setup/${matrix}.source`, manifest.setup[matrix]);
  const workerLogic = bytes => bytes.toString().split(/async function main\(\)|if \(!isMainThread\) parentPort/).filter((_, index) => index !== 1);
  assert.deepEqual(workerLogic(frozenWorker), workerLogic(matrixBytes), 'Frozen measurement or assessment changed');
  return { ...range, report, registration, manifest, rows, prefix: registration.seedPrefix };
}

const assessComponent = (cell, rows) => {
  const { replacementOf, ...withoutReplacement } = cell;
  return assess(withoutReplacement, new Map([[cell.label, rows]]));
};

function componentMargin(cell, assessment, thresholds) {
  const bandDistance = cell.band ? Math.min(assessment.current.clear - cell.band[0], cell.band[1] - assessment.current.clear) : Infinity;
  const payoutDistance = Object.values(assessment.payoutDrift).map(change => change === null ? -Infinity : thresholds.payoutDrift - Math.abs(change));
  return Math.min(bandDistance, ...payoutDistance);
}

function replacementFor(trio, duo) {
  assert.equal(trio.length, duo.length);
  const changes = trio.map((row, index) => {
    assert.equal(row.seed, duo[index].seed);
    return Number(row.clear) - Number(duo[index].clear);
  });
  const difference = mean(changes);
  const error = Math.sqrt(changes.reduce((sum, value) => sum + (value - difference) ** 2, 0) / (changes.length * (changes.length - 1)));
  return { mean: difference, interval: [difference - 1.959964 * error, difference + 1.959964 * error] };
}

function combine(trio, duo, solo, thresholds) {
  const replacement = replacementFor(trio.points, duo.points);
  const failures = [...solo.pooled.failures, ...duo.pooled.failures, ...trio.pooled.failures];
  if (replacement.mean < thresholds.replacementFloor) failures.push('Comparable replacement outside approved floor');
  const targetMisses = [];
  if (trio.pooled.current.clear > targets.trioClearCeiling) targetMisses.push('Trio clear above held target');
  if (replacement.mean < targets.replacementFloor) targetMisses.push('Comparable replacement below held target');
  const selectionMargin = Math.min(solo.margin, duo.margin, trio.margin, replacement.mean - thresholds.replacementFloor);
  return { hp: trio.value, interval: duo.value, trioClear: trio.pooled.current.clear, duoClear: duo.pooled.current.clear, replacement,
    soloPayout: solo.pooled.payoutDrift, duoPayout: duo.pooled.payoutDrift, trioPayout: trio.pooled.payoutDrift,
    failures, targetMisses, eligible: failures.length === 0 && targetMisses.length === 0, selectionMargin };
}

async function main() {
  const [id, workerLimit, ...extra] = process.argv.slice(2);
  assert.match(id ?? '', /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  assert.equal(extra.length, 0);
  const workers = Number(workerLimit ?? 8);
  assert.ok(Number.isInteger(workers) && workers >= 1 && workers <= 8);
  const matrixBytes = read('', matrix);
  const ranges = sourceRanges.map(range => loadRange(range, matrixBytes));
  const first = ranges[0], { cells, thresholds } = first.registration;
  const firstProfile = read(first.folder, `candidate/${profile}`);
  const withoutProfile = sources => Object.fromEntries(Object.entries(sources).filter(([file]) => file !== profile));
  for (const range of ranges.slice(1)) {
    assert.deepEqual(range.registration.cells, cells);
    assert.deepEqual(range.registration.thresholds, thresholds);
    assert.deepEqual(range.manifest.baseline, first.manifest.baseline);
    assert.deepEqual(withoutProfile(range.manifest.candidate), withoutProfile(first.manifest.candidate));
    assert.deepEqual(read(range.folder, `candidate/${profile}`), tunedProfile(firstProfile, first.hp, range.hp, controlInterval));
  }
  assert.equal(new Set(ranges.map(range => range.prefix)).size, ranges.length);
  assert.deepEqual(cells.map(cell => cell.enabled.seats.filter(seat => seat.kind === 'human').length), [1, 2, 3]);
  assert.equal(cells[1].enabled.seats.filter(seat => seat.kind === 'hireling').length, 1);
  assert.ok(cells[2].enabled.seats.every(seat => seat.kind === 'human'));

  const archiveReport = JSON.parse(sealed(archive.folder, 'report.json', archive.reportHash));
  const archiveRegistration = JSON.parse(sealed(archive.folder, 'registration.json', archiveReport.registrationSha256));
  assert.equal(archiveRegistration.held.reportSha256, first.reportHash);
  assert.equal(archiveRegistration.seedPrefix, first.prefix);
  assert.deepEqual(archiveRegistration.cells, cells);
  assert.deepEqual(archiveRegistration.thresholds, thresholds);
  assert.deepEqual(archiveRegistration.sampleRange, [0, sampleCount - 1]);
  const out = resolve(root, `.superpowers/roles-troll-joint-held-${id}`);
  mkdirSync(out);
  const scripts = [relative(root, fileURLToPath(import.meta.url)).replaceAll('\\', '/'), matrix, 'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts'];
  const scriptHashes = Object.fromEntries(scripts.map(file => [file, snapshot(out, `setup/${file}.source`, read('', file))]));

  const components = [];
  // A helper exists only for the duo. The boss adjustment applies only to the trio.
  const measuredValues = { duo: [10275, 10290, 10300, 10310, 10265, 10325, 10250, 10350, 10225], trio: [3, 2, 4, 1, 0, 6, 8, 10, 12] };
  for (const [roster, values] of Object.entries(measuredValues)) for (const value of values) {
    const index = roster === 'duo' ? 1 : 2;
    const name = `${roster}-${value}`;
    const candidate = tunedProfile(firstProfile, first.hp, roster === 'trio' ? value : first.hp, roster === 'duo' ? value : controlInterval);
    const hashes = { baseline: first.manifest.baseline, candidate: { ...first.manifest.candidate, [profile]: hash(candidate) } };
    const paths = ranges.map(range => {
      const reusesControl = roster === 'duo' ? value === controlInterval : value === range.hp;
      if (reusesControl) return { range: range.key, type: 'control', folder: range.folder, raw: range.report.raw.filter(batch => batch.label === cells[index].label) };
      if (range === first && archive[roster].includes(value)) {
        const folder = `${archive.folder}/${name}`;
        const raw = archiveReport.summaries[name].raw;
        assert.deepEqual(archiveRegistration.sourceHashes[name], hashes);
        for (const [part, files] of Object.entries(hashes)) for (const [file, digest] of Object.entries(files)) sealed(folder, `${part}/${file}`, digest);
        for (const shard of raw) sealed(folder, shard.file, shard.digest);
        return { range: range.key, type: 'archive', folder, raw };
      }
      const directory = `${name}/${range.key}`;
      for (const [part, files] of Object.entries(hashes)) for (const [file, digest] of Object.entries(files)) {
        const bytes = part === 'candidate' && file === profile ? candidate : read(first.folder, `${part}/${file}`);
        assert.equal(snapshot(out, `${directory}/${part}/${file}`, bytes), digest);
      }
      return { range: range.key, type: 'sample', directory };
    });
    components.push({ name, roster, value, index, hashes, paths });
  }
  const priority = ['duo-10275', 'duo-10290', 'duo-10300', 'duo-10310', 'trio-3', 'trio-2', 'trio-4', 'trio-1', 'trio-0'];
  const priorityRank = name => priority.includes(name) ? priority.indexOf(name) : priority.length;
  components.sort((left, right) => priorityRank(left.name) - priorityRank(right.name));
  const pairs = hpValues.flatMap(hp => intervalValues.map(interval => ({ hp, interval,
    profileSha256: hash(tunedProfile(firstProfile, first.hp, hp, interval)) })));
  const quantizedIntervals = Object.fromEntries(intervalValues.map(value => [value, Math.round(baseDuoIntervalMs * value / 10_000)]));
  assert.equal(new Set(Object.values(quantizedIntervals)).size, intervalValues.length);
  const registration = {
    registeredAt: new Date().toISOString(), scripts: scriptHashes, workers, cells, thresholds, targets, pairs,
    quantizedIntervals, baseDuoIntervalMs, components, sampleCount, shardSize,
    archived: { ...archive, registrationHash: archiveReport.registrationSha256 },
    held: ranges.map(range => ({ key: range.key, hp: range.hp, folder: range.folder, reportHash: range.reportHash,
      registrationHash: range.report.registrationSha256, sourceManifestHash: range.registration.sourceManifestSha256,
      prefix: range.prefix, indices: [0, sampleCount - 1], raw: range.report.raw })),
    selection: 'Require pooled approved point gates, trio clears at most 28.5% and trio minus duo at least -2.5 points. Maximize the smallest absolute percentage-point margin to the approved clear, replacement and payout gates. Break ties by lower HP reduction, then lower interval factor.',
    separation: 'The duo hireling factor cannot affect a trio without a hireling. The trio boss health adjustment cannot affect the duo. The solo reuses the frozen original results. Pair by exact seed within each range and concatenate all three ranges with equal weight.',
  };
  const registered = snapshot(out, 'registration.json', encode(registration));
  console.log(JSON.stringify({ registrationSha256: registered, pairs: pairs.length, scripts: scriptHashes, pairsPerRoster: ranges.length * sampleCount }));

  const results = new Map();
  const soloRows = ranges.flatMap(range => range.rows.get(cells[0].label));
  const pooledSolo = assessComponent(cells[0], soloRows);
  const solo = { value: null, pooled: pooledSolo, margin: componentMargin(cells[0], pooledSolo, thresholds),
    individual: Object.fromEntries(ranges.map(range => [range.key, assessComponent(cells[0], range.rows.get(cells[0].label))])) };
  for (const component of components) {
    const cell = cells[component.index];
    const rowsByRange = [], individual = {}, raw = {};
    for (const [index, path] of component.paths.entries()) {
      const range = ranges[index];
      const source = range.rows.get(cell.label);
      let rows;
      if (path.type !== 'sample') {
        rows = path.type === 'control' ? source : sourceRows(path.folder, range.prefix, path.raw).get(cell.label);
        raw[range.key] = { type: path.type, folder: path.folder, raw: path.raw };
      } else {
        const directory = resolve(out, path.directory);
        const jobs = Array.from({ length: sampleCount / shardSize }, (_, shard) => ({ out: directory, prefix: range.prefix,
          cells: [cell], first: shard * shardSize, end: (shard + 1) * shardSize }));
        const batches = [];
        for (let index = 0; index < jobs.length; index += workers) batches.push(...(await Promise.all(jobs.slice(index, index + workers).map(queueShard))).flat());
        rows = sourceRows(directory, range.prefix, batches).get(cell.label);
        raw[range.key] = { type: path.type, folder: relative(root, directory).replaceAll('\\', '/'), raw: batches };
      }
      for (const [index, row] of rows.entries()) {
        assert.equal(row.seed, source[index].seed);
        assert.deepEqual(row.baseline, source[index].baseline);
      }
      individual[range.key] = assessComponent(cell, rows);
      rowsByRange.push(rows);
    }
    const all = rowsByRange.flat(), pooled = assessComponent(cell, all);
    const result = { name: component.name, value: component.value, pooled, individual, raw,
      margin: componentMargin(cell, pooled, thresholds) };
    snapshot(out, `${component.name}/result.json`, encode(result));
    results.set(component.name, { ...result, points: all.map(row => ({ seed: row.seed, clear: row.candidate.clear })) });
    console.log(JSON.stringify({ name: component.name, clear: pooled.current.clear, payoutDrift: pooled.payoutDrift, failures: pooled.failures }));
  }

  for (const [file, digest] of Object.entries(scriptHashes)) {
    sealed('', file, digest);
    sealed(out, `setup/${file}.source`, digest);
  }
  for (const component of components) for (const path of component.paths) if (path.type === 'sample') {
    for (const [part, files] of Object.entries(component.hashes)) for (const [file, digest] of Object.entries(files)) {
      sealed(out, `${path.directory}/${part}/${file}`, digest);
    }
  }
  sealed(out, 'registration.json', registered);
  const rankings = pairs.map(({ hp, interval, profileSha256 }) => ({
    ...combine(results.get(`trio-${hp}`), results.get(`duo-${interval}`), solo, thresholds), profileSha256,
  })).sort((left, right) => Number(right.eligible) - Number(left.eligible) || right.selectionMargin - left.selectionMargin
    || left.hp - right.hp || left.interval - right.interval);
  const selected = rankings.find(pair => pair.eligible) ?? null;
  const report = { registrationSha256: registered, selected, rankings, solo,
    components: [...results.values()].map(({ points, ...result }) => result) };
  const reportSha256 = snapshot(out, 'report.json', encode(report));
  console.log(JSON.stringify({ registrationSha256: registered, reportSha256, selected, eligible: rankings.filter(pair => pair.eligible).length }));
}

await main();
