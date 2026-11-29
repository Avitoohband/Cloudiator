import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gzipSync, gunzipSync } from 'node:zlib';
import { assess, loadEngine, measure } from './roles-matrix.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const archive = resolve(root, '.superpowers/class-coverage-retune/legacy-mirror/.superpowers/roles-matrix-class-retune-v4-legacy-1');
const prior = resolve(root, '.superpowers/class-coverage-normal/troll-held');
const output = resolve(root, '.superpowers/class-coverage-normal/troll-duo-held');
const options = [[874, 10_225], [875, 10_230], [876, 10_250]];
const profile = 'supabase/functions/_shared/domain/pve-profile.ts';
const needle = 'helperIntervalBasisPoints: 10_250';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const hash = path => sha(readFileSync(path));
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (file, value) => writeFileSync(resolve(output, file), JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
const original = read(resolve(archive, 'registration.json'));
const duo = original.cells.find(row => row.label === 'troll-hall-humans-2');
const trio = original.cells.find(row => row.label === 'troll-hall-humans-3');
const priorDuoRaw = read(resolve(archive, 'report.json')).raw.filter(batch => batch.label === duo.label)
  .sort((a, b) => a.first - b.first);
const trioSetup = read(resolve(prior, 'registration.json'));

function source(interval, basisPoints) {
  return Object.fromEntries(Object.entries(trioSetup.variants['10']).map(([file, digest]) => {
    let bytes = readFileSync(resolve(prior, 'trio-10', file));
    assert.equal(sha(bytes), digest);
    if (file === profile) {
      const value = bytes.toString('utf8');
      assert.equal(value.split(needle).length, 2);
      bytes = Buffer.from(value.replace(needle, 'helperIntervalBasisPoints: ' + basisPoints));
    }
    const to = resolve(output, String(interval), file);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, bytes, { flag: 'wx' });
    return [file, sha(bytes)];
  }));
}

async function sample(interval) {
  const engine = await loadEngine(output, String(interval), 'v4');
  const oldRows = priorDuoRaw.flatMap(batch => {
    const blob = readFileSync(resolve(archive, batch.file));
    assert.equal(sha(blob), batch.digest);
    return blob.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  });
  assert.equal(oldRows.length, 10_000);
  const defaultInput = { ...duo.legacy, dungeonTargetingVersion: 1, seats: duo.legacy.seats.map(seat =>
    seat.kind === 'human' ? { ...seat, targetPriority: 'lowest-health' } : seat) };
  const rows = oldRows.map((row, i) => {
    assert.equal(row.seed, original.seedPrefix + i);
    const plan = engine.dungeon(duo.enabled, row.seed, engine.rules);
    assert.equal(plan.fights[0].log.participants.find(unit => unit.role === 'hireling').attackIntervalMs, interval);
    if (i % 32 === 0) assert.equal(JSON.stringify(engine.dungeon(duo.legacy, row.seed, engine.rules)),
      JSON.stringify(engine.dungeon(defaultInput, row.seed, engine.rules)));
    const digest = sha(JSON.stringify(plan));
    if (interval === 876) assert.equal(digest, row.digest);
    return { ...row, digest, candidate: measure(plan, duo.enabled, engine) };
  });
  const file = resolve(output, String(interval) + '.json.gz');
  writeFileSync(file, gzipSync(Buffer.from(JSON.stringify(rows))), { flag: 'wx' });
  return { interval, file, digest: hash(file) };
}

async function main() {
  mkdirSync(output);
  const variants = Object.fromEntries(options.map(([interval, basisPoints]) => [interval, source(interval, basisPoints)]));
  const priorTrio = resolve(prior, 'trio-10.json.gz');
  const expected = read(resolve(prior, 'report.json')).files.find(row => row.label === 'trio-10').digest;
  assert.equal(hash(priorTrio), expected);
  save('registration.json', { options, variants, heldPrefix: original.seedPrefix, count: 10_000, trioReduction: 10, trioRawSha256: expected,
    duoRaw: priorDuoRaw, cells: [duo, trio], archivedInputs: hash(resolve(archive, 'registration.json')),
    runnerSha256: hash(fileURLToPath(import.meta.url)), gateReaderSha256: hash(resolve(root, 'scripts/balance/roles-matrix.ts')),
    selector: 'Require every approved point gate, then maximize the smaller margin of the duo Salvage floor or comparable replacement floor. Favor the smaller interval change in a tie.' });
  const files = await Promise.all(options.map(([interval]) => new Promise((ok, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: interval });
    worker.once('message', ok);
    worker.once('error', fail);
    worker.once('exit', code => { if (code !== 0) fail(new Error('Troll held worker exit ' + code)); });
  })));
  for (const [interval, sources] of Object.entries(variants)) {
    for (const [file, digest] of Object.entries(sources)) assert.equal(hash(resolve(output, interval, file)), digest);
  }
  const trioRows = JSON.parse(gunzipSync(readFileSync(priorTrio)));
  const results = files.map(({ interval, file, digest }) => {
    assert.equal(hash(file), digest);
    const rows = new Map([[duo.label, JSON.parse(gunzipSync(readFileSync(file)))], [trio.label, trioRows]]);
    const duoRead = assess(duo, rows, original.trollHallReplacementPolicy);
    const trioRead = assess(trio, rows, original.trollHallReplacementPolicy);
    return { interval, margin: Math.min(.10 + duoRead.payoutDrift.salvage, .035 + trioRead.candidatePaired.mean),
      passes: [duoRead, trioRead].every(row => row.failures.length === 0), duo: duoRead, trio: trioRead };
  });
  const selected = results.filter(row => row.passes).sort((a, b) => b.margin - a.margin || b.interval - a.interval)[0]?.interval;
  save('report.json', { selected, results, files });
  console.log(JSON.stringify({ selected, tested: results.map(row => ({ interval: row.interval, pass: row.passes, margin: row.margin,
    duoClear: row.duo.current.clear, salvage: row.duo.payoutDrift.salvage, replacement: row.trio.candidatePaired })) }));
}

if (isMainThread) await main();
else parentPort.postMessage(await sample(workerData));
