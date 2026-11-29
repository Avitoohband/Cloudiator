import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { assess, loadEngine, measure } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = resolve(root, '.superpowers/class-normal-evidence');
const original = resolve(root, '.superpowers/class-coverage-retune/legacy-mirror/.superpowers/roles-matrix-class-retune-v4-legacy-1');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const json = value => `${JSON.stringify(value, null, 2)}\n`;

async function runTrials(label, count, referenceCount, seedPrefix, cases) {
  const source = resolve(directory, label);
  const baseline = await loadEngine(original, 'baseline', 'v4');
  const worktree = await loadEngine(source, 'source', 'v4');
  return cases.map(cell => {
    const { legacy, enabled } = cell;
    const choice = legacy.choice;
    const key = choice.kind === 'deep' ? `deep-${choice.depth}` : choice.expeditionId;
    const rows = Array.from({ length: cell.band ? referenceCount : count }, (_, index) => {
      const seed = `${seedPrefix}:${key}:${index}`;
      const old = baseline.expedition(legacy, seed, baseline.rules);
      const unchanged = worktree.expedition(legacy, seed, worktree.rules);
      const explicit = worktree.expedition({ ...legacy, build: { ...legacy.build, targetPriority: 'lowest-health' } }, seed, worktree.rules);
      const parity = JSON.stringify(old) === JSON.stringify(unchanged) && JSON.stringify(unchanged) === JSON.stringify(explicit);
      const result = worktree.expedition(enabled, seed, worktree.rules);
      return { seed, label: cell.label, parity, baseline: measure(old, legacy, baseline),
        candidate: measure(result, enabled, worktree), cpuMs: 0, elapsedMs: 0 };
    });
    return [cell.label, rows];
  });
}

async function main() {
  const [label, workerArg] = process.argv.slice(2);
  assert(['fresh-1', 'fresh-2', 'starter-fresh-1', 'starter-fresh-2'].includes(label),
    'Usage: normal-solo-gates.mjs <fresh-1|fresh-2|starter-fresh-1|starter-fresh-2> [workers]');
  const workers = Number(workerArg ?? 4);
  assert(Number.isInteger(workers) && workers > 0 && workers <= 8);
  const source = resolve(directory, label);
  const inputFile = resolve(source, 'registration.json');
  const { sources, count, seedPrefix } = read(inputFile);
  const referenceCount = label === 'fresh-1' ? count : 10_000;
  const out = resolve(directory, `solo-gates-${label}`);
  mkdirSync(out);
  for (const [path, sha] of Object.entries(sources)) assert.equal(digest(readFileSync(resolve(source, 'source', path))), sha);
  const beforeManifest = read(resolve(original, 'source-manifest.json'));
  for (const [path, sha] of Object.entries(beforeManifest.baseline)) assert.equal(digest(readFileSync(resolve(original, 'baseline', path))), sha);
  const from = path => import(pathToFileURL(resolve(source, 'source', path)).href);
  const { upperExpeditions, deepCases } = await from('scripts/balance/roles-merge-cases.ts');
  const { PVE_ORIGINAL_WEAPON_DAMAGE } = await from('supabase/functions/_shared/domain/catalog-v2.ts');
  const originalRoll = snapshot => {
    const { build } = snapshot, weapon = build.equipment.weapon;
    const damage = PVE_ORIGINAL_WEAPON_DAMAGE[weapon?.catalogId];
    if (!damage) return snapshot;
    return { ...snapshot, build: { ...build, equipment: { ...build.equipment,
      weapon: { ...weapon, stats: { ...weapon.stats, damage } } } } };
  };
  const cases = [...upperExpeditions(), ...deepCases()].map(cell => cell.band
    ? { ...cell, legacy: originalRoll(cell.legacy), enabled: originalRoll(cell.enabled) } : cell);
  const registration = { label, count, referenceCount, seedPrefix, cases, coverageRegistration: digest(readFileSync(inputFile)),
    baselineManifest: digest(readFileSync(resolve(original, 'source-manifest.json'))), runner: digest(readFileSync(fileURLToPath(import.meta.url))) };
  writeFileSync(resolve(out, 'registration.json'), json(registration), { flag: 'wx' });
  const raw = await Promise.all(Array.from({ length: workers }, (_, shard) => new Promise((ok, fail) => {
    const own = cases.filter((_, i) => i % workers === shard);
    const worker = new Worker(new URL(import.meta.url), { workerData: { label, count, referenceCount, seedPrefix, cases: own } });
    worker.once('message', ok);
    worker.once('error', fail);
    worker.once('exit', code => { if (code) fail(new Error(`Worker ${shard} exited with code ${code}`)); });
  })));
  const rows = new Map(raw.flat());
  const assessments = cases.map(cell => assess(cell, rows));
  const parityMismatches = [...rows.values()].reduce((n, list) => n + list.filter(row => !row.parity).length, 0);
  const failures = assessments.filter(x => x.failures.length).map(x => [x.label, x.failures]);
  writeFileSync(resolve(out, 'results.json'), json({ count, referenceCount, parityMismatches, assessments, failures }), { flag: 'wx' });
  console.log(JSON.stringify({ count, referenceCount, cells: cases.length, parityMismatches, failures }));
}

if (isMainThread) await main();
else {
  const { label, count, referenceCount, seedPrefix, cases } = workerData;
  parentPort.postMessage(await runTrials(label, count, referenceCount, seedPrefix, cases));
}
