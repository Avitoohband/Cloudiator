import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const held = resolve('.superpowers/class-coverage-retune/dungeon-held');
const output = resolve('.superpowers/class-coverage-retune/dungeon-count-held');
const registration = resolve(output, 'registration.json');
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const hash = name => digest(resolve(held, name));
const original = read(resolve(held, 'registration.json'));
const count = original.count;
const inputs = read(resolve(held, 'inputs.json'));
const site = 'siltgate-cistern';
const key = row => [row.dungeonId, row.mode, row.humans].join(':');
const grid = {
  standard: [[4, 10000, 2000], [5, 10000, 2000], [6, 10000, 2000], [7, 10000, 2000], [8, 10000, 2000]],
  challenge: [[8, 9700, 2500], [9, 9700, 2500], [10, 9700, 2500], [9, 9700, 2800], [11, 9700, 2800]],
};
const jobs = Object.entries(grid).flatMap(([mode, options]) => options.map((pressure, i) => ({
  name: mode + '-' + (i + 1), mode, pressure,
  cases: inputs.filter(row => row.dungeonId === site && row.mode === mode && row.humans === 3),
})));
const packet = () => ({
  count, grid, seedRange: [0, count - 1], inputSha256: hash('inputs.json'), priorResultsSha256: hash('readback.json'),
  priorRegistrationSha256: hash('registration.json'), runnerSha256: digest(fileURLToPath(import.meta.url)),
  selection: 'Per site, mode and human count: minimum reference point gap, 0.5 pp margin shortfall, then sum of prepared gaps and timeouts. Registration order breaks ties. Retained is eligible. Measure extra fixed values only for the two Siltgate trios missed by every initial candidate.',
});

function snapshot() {
  return Object.fromEntries(jobs.map(job => [job.name, Object.fromEntries(
    Object.entries(original.variants.retained).map(([file, expected]) => {
      const from = resolve(held, 'retained', file);
      assert.equal(digest(from), expected);
      let source = readFileSync(from, 'utf8');
      if (file.endsWith('/upper-dungeon-tuning.ts')) {
        const retained = original.candidates.retained[site];
        const previous = JSON.stringify(site) + ':' + JSON.stringify(retained);
        assert(source.includes(previous));
        source = source.replace(previous, JSON.stringify(site) + ':' + JSON.stringify({ ...retained, [job.mode]: job.pressure }));
      }
      const to = resolve(output, job.name, file);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, source, { flag: 'wx' });
      return [file, digest(to)];
    }),
  )]));
}

async function measure(job) {
  const uri = file => pathToFileURL(resolve(output, job.name, 'supabase/functions/_shared/domain', file + '.ts')).href;
  const { planDungeonRun } = await import(uri('dungeon'));
  const { RULES_V4 } = await import(uri('rules-v4'));
  const rows = job.cases.map(({ input, ...cell }) => {
    let wins = 0, timeouts = 0;
    const bits = Buffer.alloc(Math.ceil(count / 8));
    for (let i = 0; i < count; i++) {
      const plan = planDungeonRun(input, ['class-coverage:2026-11-27', cell.dungeonId, cell.mode, i].join(':'), RULES_V4);
      timeouts += plan.fights.filter(x => x.log.durationMs === RULES_V4.combat.maximumDurationMs).length;
      if (!plan.fights.find(x => x.kind === 'major')?.won) continue;
      wins++;
      bits[i >>> 3] |= 1 << (i % 8);
    }
    const rate = wins / count;
    const gap = cell.band ? Math.max(0, cell.band[0] - rate, rate - cell.band[1]) : 0;
    return { ...cell, rate, gap, timeouts, outcomes: bits.toString('base64') };
  });
  return { name: job.name, pressure: job.pressure, rows };
}

async function main() {
  if (process.argv[2] === '--register') {
    writeFileSync(registration, JSON.stringify({ ...packet(), variants: snapshot() }, null, 2) + '\n', { flag: 'wx' });
    console.log('Registered 10 fixed pressures, two Siltgate trios and the same 96 held seed offsets.');
    return;
  }
  assert.equal(process.argv[2], '--run');
  const { variants, ...sealed } = read(registration);
  assert.deepEqual(packet(), sealed);
  for (const [name, files] of Object.entries(variants)) {
    for (const [file, expected] of Object.entries(files)) assert.equal(digest(resolve(output, name, file)), expected);
  }
  const measured = [];
  for (let i = 0; i < jobs.length; i += 5) {
    measured.push(...await Promise.all(jobs.slice(i, i + 5).map(job => new Promise((ok, fail) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: job });
      worker.once('message', ok);
      worker.once('error', fail);
      worker.once('exit', code => { if (code !== 0) fail(new Error('Worker exit ' + code)); });
    }))));
  }
  const previous = read(resolve(held, 'readback.json'));
  const keys = [...new Set(inputs.filter(row => row.cohort === 'reference').map(key))].sort();
  const selected = Object.fromEntries(keys.map(id => {
    const choices = [...previous.results, ...measured].flatMap(state => {
      const rows = state.rows.filter(row => key(row) === id);
      if (!rows.length) return [];
      const ref = rows.find(row => row.cohort === 'reference');
      const prepared = rows.filter(row => row.cohort === 'prepared');
      const marginShortfall = Math.max(0, ref.band[0] + .005 - ref.rate, ref.rate - (ref.band[1] - .005));
      return [{ name: state.name, pressure: state.pressure ?? original.candidates[state.name][ref.dungeonId][ref.mode],
        reference: ref.rate, referenceGap: ref.gap, marginShortfall, preparedGap: prepared.reduce((sum, row) => sum + row.gap, 0),
        preparedMisses: prepared.filter(row => row.gap > 0).length, timeouts: rows.reduce((sum, row) => sum + row.timeouts, 0) }];
    });
    choices.sort((a, b) => a.referenceGap - b.referenceGap || a.marginShortfall - b.marginShortfall
      || a.preparedGap - b.preparedGap || a.timeouts - b.timeouts);
    return [id, choices];
  }));
  assert.deepEqual(packet(), sealed);
  writeFileSync(resolve(output, 'readback.json'), JSON.stringify({ selected, measured }, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify(Object.fromEntries(Object.entries(selected).map(([id, choices]) => [id, choices[0]])), null, 2));
}

if (isMainThread) await main();
else parentPort.postMessage(await measure(workerData));
