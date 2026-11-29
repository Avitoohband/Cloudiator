import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const root = fileURLToPath(new URL('../../', import.meta.url));
const shared = 'supabase/functions/_shared';
const domain = `${shared}/domain`;
const evidence = resolve(root, '.superpowers/class-retune-evidence');
const prefix = 'class-retune:2026-11-27';
const gearB = [
  ['Reedstring Bow', 'bow', 20, 24], ['Canal Pike', 'spear', 27, 30],
  ['Embercord Bow', 'bow', 31, 34], ['Ashvault Spear', 'spear', 33, 38],
  ['Ridgewire Bow', 'bow', 36, 40], ['Skychain Spear', 'spear', 40, 46], ['Horizon Bow', 'bow', 41, 45],
];
const forgeA = 'twoHandedPveDamagePerUpgrade: { 15: 4, 17: 4, 20: 5, 22: 5, 25: 6, 27: 6, 30: 7 }';
const forgeB = 'twoHandedPveDamagePerUpgrade: { 15: 5, 17: 5, 20: 6, 22: 6, 25: 7, 27: 7, 30: 8 }';
const deep = {
  original: [28, 35, 42, 49], a: [29, 36, 43, 53], b: [31, 37, 45, 57], c: [34, 39, 47, 61], d: [37, 41, 49, 65],
  e: [38, 40, 48, 76], f: [39, 42, 50, 82], g: [36, 41, 49, 78],
};
const standardBands = [[.20, .85], [.45, .95], [.55, .97]];
const challengeBands = [[.25, .75], [.35, .85]];
const coverage = 'scripts/balance/class-coverage.ts';
const runner = 'scripts/balance/class-coverage-retune.mjs';
const protocol = 'docs/balance/2026-11-27-class-coverage-retune.md';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const pretty = value => `${JSON.stringify(value, null, 2)}\n`;

function replaceOnce(text, needle, replacement) {
  assert.equal(text.split(needle).length, 2, `Unexpected source for ${needle}`);
  return text.replace(needle, replacement);
}

function variantSource(file, bytes, gear, depthPolicy) {
  if (gear === 'b' && file === `${domain}/catalog-v2.ts`) {
    let text = bytes.toString('utf8');
    for (const [name, family, old, next] of gearB) {
      text = replaceOnce(text, `['${name}', '${family}', ${old},`, `['${name}', '${family}', ${next},`);
    }
    return Buffer.from(text);
  }
  if (gear === 'b' && file === `${domain}/rules-v4.ts`) return Buffer.from(replaceOnce(bytes.toString('utf8'), forgeA, forgeB));
  if (depthPolicy && file === `${domain}/pve-solo-tuning.ts`) {
    let text = bytes.toString('utf8');
    for (const [index, depth] of [15, 20, 25, 30].entries()) {
      const pattern = new RegExp(`('deep-${depth}': .* damage: )\\d+( }\\],)`);
      assert(pattern.test(text), `Missing registered final fight at Depth ${depth}`);
      text = text.replace(pattern, (_match, left, right) => left + deep[depthPolicy][index] + right);
    }
    return Buffer.from(text);
  }
  return bytes;
}

function seal(out, gear, depthPolicy) {
  const files = [
    coverage, runner, protocol, 'scripts/balance/class-coverage-builds.ts', 'scripts/balance/class-coverage-party.ts',
    'scripts/balance/roles-merge-cases.ts', 'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts',
    ...[domain, `${shared}/contracts`].flatMap(folder => readdirSync(resolve(root, folder))
      .filter(file => file.endsWith('.ts')).sort().map(file => `${folder}/${file}`)),
  ];
  return Object.fromEntries(files.map(file => {
    const bytes = variantSource(file, readFileSync(resolve(root, file)), gear, depthPolicy);
    const destination = resolve(out, 'source', file);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: 'wx' });
    return [file, sha(bytes)];
  }));
}

function applyTargets(cell) {
  if (cell.reference || cell.cohort === 'reference' || cell.comparison || cell.cohort === 'entry-potions') return cell;
  if (cell.kind === 'dungeon') return { ...cell, band: cell.mode === 'standard' ? standardBands[cell.humans - 1] : challengeBands[cell.humans - 2] };
  if (cell.kind === 'deep') return { ...cell, band: cell.cohort === 'common' ? [.50, .95] : [.70, .98] };
  return { ...cell, band: cell.cohort === 'entry' || cell.key === 'sunbreak-summit' ? [.65, 1] : null };
}

function withPotionDiagnostics(cases) {
  const diagnostics = cases.filter(cell => cell.kind === 'expedition' && cell.cohort === 'entry').map(cell => ({
    ...cell, id: `${cell.id}-two-potion-prep`, cohort: 'entry-potions', band: null, comparison: cell.id,
    input: { ...cell.input, healthPotion: { count: 2, belowPercent: 40 } },
  }));
  return [...cases, ...diagnostics];
}

function assess(cell, result) {
  const reference = cell.reference || cell.cohort === 'reference';
  const checks = [];
  if (result.bandGapPp !== 0) checks.push('clear rate');
  if (reference && cell.band && (result.ci[0] < cell.band[0] || result.ci[1] > cell.band[1])) checks.push('clear interval');
  if (result.timeouts) checks.push('duration limit');
  if (cell.kind !== 'expedition' && result.maxFinalHit > .30) checks.push('boss hit cap');
  if (reference && cell.kind === 'dungeon' && result.winningFinalMedianMs
    && (result.winningFinalMedianMs < 25_000 || result.winningFinalMedianMs > 65_000)) checks.push('boss median');
  return checks;
}

async function main() {
  const [label, group, gear = 'worktree', depthPolicy = '-', workerCount] = process.argv.slice(2);
  assert(/^(held-[a-z0-9-]+|fresh-[12])$/.test(label) && ['all', 'expedition', 'deep', 'dungeon'].includes(group)
    && ['worktree', 'b'].includes(gear) && (depthPolicy === '-' || Object.hasOwn(deep, depthPolicy)),
  'Usage: class-coverage-retune.mjs <held-label|fresh-1|fresh-2> <all|expedition|deep|dungeon> [worktree|b] [deep-policy|-] [workers]');
  const fresh = label.startsWith('fresh-');
  assert(!fresh || group === 'all' && gear === 'worktree' && depthPolicy === '-', 'Fresh runs require all worktree recipes');
  const out = resolve(evidence, label);
  const count = fresh ? 2_000 : group === 'dungeon' ? 96 : 256;
  const seedPrefix = `${prefix}:${fresh ? label : group === 'dungeon' ? 'dungeon-held' : 'held'}`;
  const workers = workerCount ? Number(workerCount) : Math.min(8, availableParallelism());
  assert(Number.isInteger(workers) && workers > 0 && workers <= 16, 'Use 1–16 workers');
  mkdirSync(evidence, { recursive: true });
  mkdirSync(out);
  const sources = seal(out, gear, depthPolicy === '-' ? undefined : depthPolicy);
  const module = pathToFileURL(resolve(out, 'source', coverage)).href;
  const { makeCases, describeCase, seedAt } = await import(module);
  const cases = withPotionDiagnostics(makeCases()).filter(cell => group === 'all' || group === cell.kind).map(applyTargets);
  const registration = {
    label, group, gear, depthPolicy, node: process.version, count, seedPrefix, sources,
    cells: cases.map(cell => ({ ...describeCase(cell), seedFirst: seedAt(cell, 0, seedPrefix), seedLast: seedAt(cell, count - 1, seedPrefix) })),
  };
  writeFileSync(resolve(out, 'registration.json'), pretty(registration), { flag: 'wx' });
  const result = await Promise.all(Array.from({ length: workers }, (_, shard) => new Promise((ok, fail) => {
    const cells = cases.filter((_, i) => i % workers === shard);
    const worker = new Worker(new URL(import.meta.url), { workerData: { module, cells, count, seedPrefix } });
    worker.on('message', ok);
    worker.on('error', fail);
    worker.on('exit', code => { if (code !== 0) fail(new Error(`Worker ${shard} exited with code ${code}`)); });
  })));
  const byId = new Map(result.flat().map(row => [row.id, row]));
  assert.equal(byId.size, cases.length);
  for (const [path, digest] of Object.entries(sources)) assert.equal(sha(readFileSync(resolve(out, 'source', path))), digest, path);
  const rows = cases.map(cell => {
    const stats = byId.get(cell.id);
    return { ...stats, failures: assess(cell, stats) };
  });
  const reference = rows.filter((row, i) => cases[i].reference || cases[i].cohort === 'reference');
  const prepared = rows.filter((row, i) => row.band && !(cases[i].comparison || cases[i].reference || cases[i].cohort === 'reference'));
  const summary = {
    label, trials: rows.length * count, cells: rows.length,
    referenceClearFailures: reference.filter(row => row.bandGapPp !== 0).length,
    referenceFailures: reference.filter(row => row.failures.length).length,
    preparedClearFailures: prepared.filter(row => row.bandGapPp !== 0).length,
    timeouts: rows.reduce((total, row) => total + row.timeouts, 0),
    resultSha256: sha(JSON.stringify(rows)),
  };
  writeFileSync(resolve(out, 'results.json'), pretty({ summary, rows }), { flag: 'wx' });
  console.log(JSON.stringify(summary));
}

if (isMainThread) await main();
else {
  const { module, cells, count, seedPrefix } = workerData;
  const { measureCell } = await import(module);
  parentPort.postMessage(cells.map(cell => measureCell(cell, count, seedPrefix)));
}
