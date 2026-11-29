import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gzipSync, gunzipSync } from 'node:zlib';
import { assess, loadEngine, measure } from './roles-matrix.ts';
import { upperDungeons } from './roles-merge-cases.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const results = resolve(root, '.superpowers/class-coverage-normal');
const archived = resolve(root, '.superpowers/class-coverage-retune/legacy-mirror/.superpowers/roles-matrix-class-retune-v4-legacy-1');
const archivedUpper = resolve(root, '.superpowers/class-coverage-retune/upper-gates-fresh-2/registration.json');
const shared = 'supabase/functions/_shared';
const keyFiles = [fileURLToPath(import.meta.url), resolve(root, 'scripts/balance/roles-matrix.ts'),
  resolve(root, 'scripts/balance/roles-merge-cases.ts')];
const profile = shared + '/domain/pve-profile.ts';
const staleReduction = '3: { bossHealthReduction: 6 }';
const reductions = [6, 7, 8, 9, 10];
const sha = value => createHash('sha256').update(value).digest('hex');
const hash = path => sha(readFileSync(path));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });

function snapshot(dir, reduction) {
  const files = ['domain', 'contracts'].flatMap(folder => readdirSync(resolve(root, shared, folder))
    .filter(path => path.endsWith('.ts')).map(path => [shared, folder, path].join('/')));
  return Object.fromEntries(files.map(file => {
    let bytes = readFileSync(resolve(root, file));
    if (file === profile && reduction !== undefined) {
      const source = bytes.toString('utf8');
      assert.equal(source.split(staleReduction).length, 2, 'Missing held trio health coefficient');
      bytes = Buffer.from(source.replace(staleReduction, `3: { bossHealthReduction: ${reduction} }`));
    }
    const target = resolve(dir, file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
    return [file, sha(bytes)];
  }));
}

function checkSources(path, source) {
  for (const [file, digest] of Object.entries(source)) assert.equal(hash(resolve(path, file)), digest, file);
}

function storeRows(dir, label, rows, first = 0) {
  const file = label + (first ? `-${first}` : '') + '.json.gz';
  const raw = gzipSync(Buffer.from(JSON.stringify(rows)));
  writeFileSync(resolve(dir, file), raw, { flag: 'wx' });
  return { label, first, file, digest: sha(raw) };
}

function collectRows(dir, files) {
  const stored = new Map();
  for (const batch of files) {
    const bytes = readFileSync(resolve(dir, batch.file));
    assert.equal(sha(bytes), batch.digest, batch.file);
    const prior = stored.get(batch.label) ?? [];
    assert.equal(prior.length, batch.first);
    stored.set(batch.label, prior.concat(JSON.parse(gunzipSync(bytes))));
  }
  return stored;
}

async function parallel(tasks) {
  return (await Promise.all(tasks.map(task => new Promise((ok, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: task });
    worker.once('message', ok);
    worker.once('error', fail);
    worker.once('exit', code => { if (code !== 0) fail(new Error(`Gate worker exited ${code}`)); });
  })))).flat();
}

function legacyRows(proof) {
  const byLabel = new Map();
  for (const batch of proof.raw.filter(batch => batch.label.startsWith('troll-hall-'))) {
    const bytes = readFileSync(resolve(archived, batch.file));
    assert.equal(sha(bytes), batch.digest, batch.file);
    const rows = byLabel.get(batch.label) ?? [];
    assert.equal(rows.length, batch.first);
    rows.push(...bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line)));
    byLabel.set(batch.label, rows);
  }
  for (const rows of byLabel.values()) assert.equal(rows.length, 10_000);
  return byLabel;
}

async function trollTrial({ output, reduction, cell }) {
  const after = await loadEngine(output, `trio-${reduction}`, 'v4');
  const rows = legacyRows(read(resolve(archived, 'report.json'))).get(cell.label);
  const defaultInput = { ...cell.legacy, dungeonTargetingVersion: 1, seats: cell.legacy.seats.map(seat =>
    seat.kind === 'human' ? { ...seat, targetPriority: 'lowest-health' } : seat) };
  const sampled = rows.map(row => {
    const before = after.dungeon(cell.legacy, row.seed, after.rules);
    const defaulted = after.dungeon(defaultInput, row.seed, after.rules);
    const plan = after.dungeon(cell.enabled, row.seed, after.rules);
    if (reduction === 6) assert.equal(sha(JSON.stringify(plan)), row.digest);
    return { ...row, parity: row.parity && JSON.stringify(before) === JSON.stringify(defaulted),
      candidate: measure(plan, cell.enabled, after), digest: sha(JSON.stringify(plan)) };
  });
  return [storeRows(output, `trio-${reduction}`, sampled)];
}

function appraise(options, files) {
  const cases = options.cells;
  const original = legacyRows(read(resolve(archived, 'report.json')));
  const changed = collectRows(options.output, files);
  return reductions.map(reduction => {
    const rows = new Map(original);
    rows.set(cases[2].label, changed.get(`trio-${reduction}`));
    const gate = cases.map(cell => assess(cell, rows, options.policy));
    return { reduction, gate, passes: gate.every(row => row.failures.length === 0) };
  });
}

async function runTroll() {
  const output = resolve(results, 'troll-held');
  mkdirSync(output);
  const prior = read(resolve(archived, 'registration.json'));
  const cells = prior.cells.filter(cell => cell.label.startsWith('troll-hall-'));
  const options = { output, cells, policy: prior.trollHallReplacementPolicy };
  assert.deepEqual(options.policy, { lossLimitPoints: 3.5, decimalPlaces: 1 });
  const variants = Object.fromEntries(reductions.map(reduction => [reduction, snapshot(resolve(output, `trio-${reduction}`), reduction)]));
  save(resolve(output, 'registration.json'), { ...options, reductions, variants, prefix: prior.seedPrefix, range: [0, 9999],
    archivedReport: hash(resolve(archived, 'report.json')), archivedRegistration: hash(resolve(archived, 'registration.json')),
    runnerSources: keyFiles.map(hash),
    selection: 'Require every original point gate, then minimize distance to a passing paired replacement interval. If no interval fits, prioritize the largest replacement point margin among payout-safe options. Keep the v3 implementation outside this v4-only screen.' });
  const files = await parallel(reductions.map(reduction => ({ kind: 'troll', reduction, cell: cells[2], output })));
  for (const reduction of reductions) checkSources(resolve(output, `trio-${reduction}`), variants[reduction]);
  const assessed = appraise(options, files);
  save(resolve(output, 'report.json'), { files, assessed });
  for (const { reduction, gate, passes } of assessed) {
    const trio = gate[2];
    console.log(JSON.stringify({ reduction, passes, clear: trio.current.clear, replacement: trio.candidatePaired,
      payoutDrift: trio.payoutDrift, failures: trio.failures, crossings: trio.crossings }));
  }
}

async function upperTrial({ output, cases, prefix, first, end }) {
  const before = await loadEngine(archived, 'baseline', 'v4');
  const after = await loadEngine(output, 'candidate', 'v4');
  return cases.flatMap(({ cohort, noRole, mixed }) => {
    const oldInput = noRole.legacy;
    const defaultInput = { ...oldInput, dungeonTargetingVersion: 1, seats: oldInput.seats.map(seat =>
      seat.kind === 'human' ? { ...seat, targetPriority: 'lowest-health' } : seat) };
    const batches = [{ cell: noRole, rows: [] }];
    if (mixed) batches.push({ cell: mixed, rows: [] });
    for (let i = first; i < end; i++) {
      const seed = [prefix, oldInput.dungeonId, oldInput.dungeonMode, i].join(':');
      const original = before.dungeon(oldInput, seed, before.rules);
      const unprofiled = after.dungeon(oldInput, seed, after.rules);
      const explicit = after.dungeon(defaultInput, seed, after.rules);
      const baseline = measure(original, oldInput, before);
      const parity = JSON.stringify(original) === JSON.stringify(unprofiled) && JSON.stringify(unprofiled) === JSON.stringify(explicit);
      for (const { cell, rows } of batches) {
        const plan = after.dungeon(cell.enabled, seed, after.rules);
        rows.push({ seed, label: cell.label, parity, baseline, candidate: measure(plan, cell.enabled, after),
          digest: sha(JSON.stringify(plan)), cpuMs: 0, elapsedMs: 0 });
      }
    }
    return batches.map(({ cell, rows }) => storeRows(output, cohort + '-' + cell.label, rows, first));
  });
}

function upperCases() {
  return ['historical', 'refreshed'].flatMap(cohort => {
    const fixtures = upperDungeons(cohort);
    return fixtures.filter(cell => cell.reference && (cohort === 'historical' ||
      cell.enabled.seats.filter(seat => seat.kind === 'human').length === 3)).map(noRole => ({
      cohort, noRole, mixed: fixtures.find(cell => cell.compareRoleWith === noRole.label),
    }));
  });
}

async function runUpper(label, registrationPath, payoutExtension) {
  assert.match(label, /^[a-z0-9-]+$/);
  const output = resolve(results, 'upper-' + label);
  const source = registrationPath ? read(resolve(root, registrationPath)) : read(archivedUpper);
  const prefix = source.seedPrefix;
  const { count } = source;
  assert(typeof prefix === 'string' && Number.isSafeInteger(count) && count > 0);
  const expectedPrefix = label.startsWith('starter-') ? 'slatewater-starter:2026-11-27:' + label.slice('starter-'.length)
    : 'class-normal:2026-11-27:' + label;
  assert(!payoutExtension || (registrationPath && count === 2_000 && prefix === expectedPrefix),
    'The reserved extension requires the integrated fresh prefix and 2,000 registered attempts.');
  const cap = payoutExtension ? 10_000 : count;
  mkdirSync(output);
  const before = read(resolve(archived, 'source-manifest.json')).baseline;
  checkSources(resolve(archived, 'baseline'), before);
  const after = snapshot(resolve(output, 'candidate'));
  const cases = upperCases();
  save(resolve(output, 'registration.json'), { label, count, prefix, range: [0, count - 1], cases,
    reservedPayoutExtension: payoutExtension ? [count, cap - 1] : null,
    extensionPolicy: payoutExtension ? 'Extend historical No-role rows whose payout interval crosses a gate. Apply point payout gates at the 10,000 cap.' : null,
    before, after, seedRegistrationSha256: hash(registrationPath ? resolve(root, registrationPath) : archivedUpper),
    runnerSources: keyFiles.map(hash) });
  const workers = 6;
  const files = await parallel(Array.from({ length: workers }, (_, i) => ({
    kind: 'upper', output, first: 0, end: count, prefix, cases: cases.filter((_, index) => index % workers === i),
  })));
  checkSources(resolve(output, 'candidate'), after);
  checkSources(resolve(archived, 'baseline'), before);
  const stored = collectRows(output, files);
  const assessed = ['historical', 'refreshed'].flatMap(cohort => {
    const pool = cases.filter(row => row.cohort === cohort);
    const rows = new Map([...stored].filter(([key]) => key.startsWith(cohort + '-'))
      .map(([key, batch]) => [key.slice(cohort.length + 1), batch]));
    // A refreshed trio has the same matched duo as the historical cohort.
    if (cohort === 'refreshed') for (const { noRole } of pool) {
      rows.set(noRole.replacementOf, stored.get('historical-' + noRole.replacementOf));
    }
    return pool.flatMap(row => [row.noRole, row.mixed].map(cell => ({ cohort, ...assess(cell, rows) })));
  });
  const payout = /^(xp|gold|salvage|gear) per stamina change/;
  const crossed = new Set(assessed.filter(row => row.cohort === 'historical' && row.crossings.some(value => payout.test(value)))
    .map(row => row.label));
  const extendedCases = payoutExtension ? cases.filter(row => row.cohort === 'historical' && crossed.has(row.noRole.label)) : [];
  const extensionJobs = Math.min(workers, extendedCases.length);
  const extensionFiles = await parallel(Array.from({ length: extensionJobs }, (_, i) => ({
    kind: 'upper', output, first: count, end: cap, prefix,
    cases: extendedCases.filter((_, index) => index % extensionJobs === i).map(({ mixed, ...rest }) => rest),
  })));
  const extendedRows = extensionFiles.length ? collectRows(output, [...files, ...extensionFiles]) : stored;
  const extendedPayouts = extendedCases.map(({ noRole }) => {
    const rows = extendedRows.get('historical-' + noRole.label);
    assert.equal(rows.length, cap);
    const result = assess({ ...noRole, replacementOf: undefined }, new Map([[noRole.label, rows]]));
    return { label: result.label, samples: result.samples, payoutDrift: result.payoutDrift,
      failures: result.failures.filter(value => payout.test(value)), crossings: result.crossings.filter(value => payout.test(value)) };
  });
  checkSources(resolve(output, 'candidate'), after);
  checkSources(resolve(archived, 'baseline'), before);
  save(resolve(output, 'report.json'), { label, count, files, assessed, extensionFiles, extendedPayouts });
  for (const cohort of ['historical', 'refreshed']) {
    const group = assessed.filter(row => row.cohort === cohort);
    console.log(JSON.stringify({ cohort, count, cells: group.length,
      failures: group.filter(row => row.failures.length).map(row => [row.label, row.failures]),
      crossings: group.filter(row => row.crossings.length).map(row => [row.label, row.crossings]) }));
  }
  if (extendedPayouts.length) console.log(JSON.stringify({ extendedPayouts }));
}

if (isMainThread) {
  mkdirSync(results, { recursive: true });
  const [kind, label, registrationPath, extension] = process.argv.slice(2);
  assert(extension === undefined || extension === '--payout-extension');
  if (kind === 'troll-held') await runTroll();
  else if (kind === 'upper') await runUpper(label, registrationPath, extension === '--payout-extension');
  else throw new Error('Use troll-held or upper <label> [fresh registration path] [--payout-extension]');
} else {
  const result = workerData.kind === 'troll' ? await trollTrial(workerData) : await upperTrial(workerData);
  parentPort.postMessage(result);
}
