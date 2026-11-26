// Replay the sealed Raider reference and calibrate room/boss attack shares in isolated copies.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const root = fileURLToPath(new URL('../../', import.meta.url));
const held = resolve(root, '.superpowers/roles-matrix-retune-v1-reference');
const domain = 'supabase/functions/_shared/domain';
const profilePath = `${domain}/pve-profile.ts`;
const profileLookup = '  return dungeonElements[`${id}:${fight}:${enemy}`];';
const rewardKeys = ['xp', 'gold', 'salvage', 'gear'];
const factorial = { original: [2500, 2500], rooms: [2500, 0], boss: [0, 2500], neither: [0, 0] };

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
const readLines = bytes => bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
const rootPath = path => relative(root, path).replaceAll('\\', '/');

function write(path, bytes) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: 'wx' });
  return hash(bytes);
}

function checkedRead(path, digest) {
  const bytes = readFileSync(path);
  assert.equal(hash(bytes), digest, path);
  return bytes;
}

function withRaiderShares(file, bytes, [room, boss]) {
  if (file !== profilePath || room === 2500 && boss === 2500) return bytes;
  const text = bytes.toString();
  assert.equal(text.split(profileLookup).length, 2, 'Frozen dungeon profile lookup changed');
  return text.replace(profileLookup, () => [
    '  const profile = dungeonElements[`${id}:${fight}:${enemy}`];',
    '  if (id !== \'raider-stronghold\' || !profile?.attack) return profile;',
    `  const basisPoints = fight === 4 ? ${boss} : ${room};`,
    '  if (basisPoints) return { ...profile, attack: { ...profile.attack, basisPoints } };',
    '  return profile.resistances ? { resistances: profile.resistances } : undefined;',
  ].join('\n'));
}

async function loadEngine(out, name) {
  const module = file => import(pathToFileURL(resolve(out, name, domain, file)).href);
  const [dungeon, rules, catalog, stats] = await Promise.all([
    module('dungeon.ts'), module('rules-v3.ts'), module('catalog-v1.ts'), module('stats.ts'),
  ]);
  return { plan: dungeon.planDungeonRun, rules: rules.RULES_V3, salvageId: catalog.CATALOG_V1.salvage.id, stats };
}

function measure(engine, input, plan) {
  const boss = plan.fights.find(fight => fight.ordinal === 4);
  const attacks = boss?.log.events.filter(event => event.kind === 'attack') ?? [];
  const maximumHit = attacks.reduce((largest, action) => {
    const attacker = boss.log.participants.find(unit => unit.id === action.attackerId);
    const target = boss.log.participants.find(unit => unit.id === action.defenderId);
    return attacker?.role === 'major' && target ? Math.max(largest, action.damage / target.maxHealth) : largest;
  }, 0);
  const attempts = input.seats.filter(seat => seat.kind === 'human').map(seat => {
    const { xp, money, loot } = plan.outcomes.find(outcome => outcome.gladiatorId === seat.gladiatorId).rewards;
    const stamina = engine.stats.activityCost(engine.rules.activityStamina.dungeon,
      engine.stats.deriveStats(seat.build, engine.rules).overload);
    return { xp, gold: money, salvage: loot.filter(item => item.catalogId === engine.salvageId)
      .reduce((sum, item) => sum + item.quantity, 0), gear: loot.filter(item => item.catalogId !== engine.salvageId)
      .reduce((sum, item) => sum + item.quantity, 0), stamina };
  });
  return { clear: boss?.won ?? false, bossMs: boss?.log.durationMs ?? null, maxBossHit: maximumHit, attempts,
    timeouts: plan.fights.filter(({ log }) => log.durationMs === engine.rules.combat.maximumDurationMs).length,
    healthCarry: plan.fights.map(({ log }) => log.finalHp),
    bossEntryHp: boss?.log.participants.filter(unit => unit.side === 0)
      .map(unit => unit.initialHealth / unit.maxHealth) ?? [] };
}

async function sample({ out, cells, seedPrefix, first, end, variants }) {
  const variantNames = Object.keys(variants);
  const baseline = await loadEngine(out, 'baseline');
  const engines = await Promise.all(variantNames.map(name => loadEngine(out, name)));
  const rows = [];
  for (let index = first; index < end; index++) {
    const seed = `${seedPrefix}${index}`;
    for (const { label, legacy, enabled } of cells) {
      const oldPlan = baseline.plan(legacy, seed, baseline.rules);
      const oldBytes = JSON.stringify(oldPlan);
      const defaulted = { ...legacy, dungeonTargetingVersion: 1, seats: legacy.seats.map(seat => seat.kind === 'human'
        ? { ...seat, targetPriority: 'lowest-health' } : seat) };
      // Each variant changes only a profile lookup that requires an enabled PvE stamp.
      const firstEngine = engines[0];
      assert.equal(JSON.stringify(firstEngine.plan(legacy, seed, firstEngine.rules)), oldBytes, `${label}/${seed} legacy parity`);
      assert.equal(JSON.stringify(firstEngine.plan(defaulted, seed, firstEngine.rules)), oldBytes, `${label}/${seed} default parity`);
      const candidate = Object.fromEntries(variantNames.map((name, ordinal) => {
        const engine = engines[ordinal];
        const plan = engine.plan(enabled, seed, engine.rules);
        assert(plan.fights[0].log.pveVersion);
        return [name, { ...measure(engine, enabled, plan), digest: hash(JSON.stringify(plan)) }];
      }));
      rows.push({ label, seed, baseline: measure(baseline, legacy, oldPlan), candidate });
    }
  }
  const file = `samples-${first}-${end - 1}.jsonl`;
  return { file, first, end, digest: write(resolve(out, file), `${rows.map(row => JSON.stringify(row)).join('\n')}\n`) };
}

function shard(data) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: data });
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', code => { if (code !== 0) fail(new Error(`Shard ${data.first} exited ${code}`)); });
  });
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const quantile = (values, q) => values.sort((a, b) => a - b)[Math.floor((values.length - 1) * q)] ?? null;
const percentage = value => value === null ? null : Number((100 * value).toFixed(3));

function paired(values) {
  const center = mean(values);
  const margin = 1.959964 * Math.sqrt(values.reduce((sum, value) => sum + (value - center) ** 2, 0) / (values.length * (values.length - 1)));
  return { mean: center, interval: [center - margin, center + margin] };
}

function summarize(runs) {
  const wins = runs.filter(run => run.clear).length;
  const clear = wins / runs.length;
  const z = 1.959964;
  const center = (clear + z ** 2 / (2 * runs.length)) / (1 + z ** 2 / runs.length);
  const bound = z * Math.sqrt((clear * (1 - clear) + z ** 2 / (4 * runs.length)) / runs.length) / (1 + z ** 2 / runs.length);
  const reached = runs.filter(run => run.bossMs !== null);
  const attempts = runs.flatMap(run => run.attempts);
  const stamina = attempts.reduce((sum, attempt) => sum + attempt.stamina, 0);
  return { wins, clear, wilson95: [center - bound, center + bound], bossReached: reached.length,
    medianBossMs: quantile(reached.map(run => run.bossMs), .5), p95BossMs: quantile(reached.map(run => run.bossMs), .95),
    meanBossEntryHp: mean(reached.map(run => mean(run.bossEntryHp))), maxBossHit: Math.max(...runs.map(run => run.maxBossHit)),
    timeouts: runs.reduce((sum, run) => sum + run.timeouts, 0), payout: Object.fromEntries(rewardKeys.map(key => [key,
      attempts.reduce((sum, attempt) => sum + attempt[key], 0) / stamina])) };
}

function assess(old, current, priorParty, cell, limits) {
  const baseline = summarize(old), candidate = summarize(current);
  const payoutDrift = Object.fromEntries(rewardKeys.map(key => {
    const ratio = baseline.payout[key] ? candidate.payout[key] / baseline.payout[key] - 1 : candidate.payout[key] ? null : 0;
    const effects = paired(current.map((run, index) => {
      const perStamina = attempts => mean(attempts.map(attempt => attempt[key] / attempt.stamina));
      return (perStamina(run.attempts) - (1 + ratio) * perStamina(old[index].attempts)) / (baseline.payout[key] || 1);
    }));
    return [key, { mean: ratio, interval: ratio === null ? null : effects.interval.map(endpoint => endpoint - effects.mean + ratio) }];
  }));
  const replacement = priorParty ? paired(current.map((run, index) => Number(run.clear) - Number(priorParty[index].clear))) : null;
  const bossPacing = candidate.medianBossMs / baseline.medianBossMs - 1;
  const failures = [], crossings = [];
  const check = (title, value, lower, upper, interval) => {
    if (value === null || value < lower || value > upper) failures.push(title);
    if (interval && [lower, upper].some(limit => interval[0] <= limit && limit <= interval[1])) crossings.push(title);
  };
  if (cell.band) check('clear', candidate.clear, ...cell.band, candidate.wilson95);
  if (replacement) check('replacement', replacement.mean, limits.replacementFloor, 1, replacement.interval);
  if (candidate.medianBossMs && baseline.medianBossMs) check('boss-pacing', bossPacing, -limits.fightPacing, limits.fightPacing);
  for (const [key, drift] of Object.entries(payoutDrift)) check(key, drift.mean, -limits.payoutDrift, limits.payoutDrift, drift.interval);
  if (candidate.timeouts > baseline.timeouts) failures.push('new timeouts');
  if (candidate.maxBossHit > limits.maxBossHit) failures.push('max boss hit');
  return { label: cell.label, baseline, candidate, replacement, bossPacing, payoutDrift, failures, crossings,
    clearPaired: paired(current.map((run, index) => Number(run.clear) - Number(old[index].clear))) };
}

async function main() {
  const [mode, tag, countText, ...shareArgs] = process.argv.slice(2);
  const count = Number(countText);
  assert(['held', 'calibrate'].includes(mode) && /^[a-z0-9-]+$/.test(tag ?? '') && Number.isSafeInteger(count) && count >= 2000);
  const heldMode = mode === 'held';
  assert(heldMode ? shareArgs.length === 0 : shareArgs.length > 0);
  const variants = heldMode ? factorial : Object.fromEntries(shareArgs.map(arg => {
    const match = /^([a-z0-9-]+)=(\d+):(\d+)$/.exec(arg);
    assert(match, `Invalid variant ${arg}`);
    const [, name, first, second] = match;
    const shares = [Number(first), Number(second)];
    assert(name !== 'baseline' && shares.every(share => share <= 2500));
    return [name, shares];
  }));
  if (!heldMode) assert.equal(Object.keys(variants).length, shareArgs.length, 'Duplicate variants');
  const out = resolve(root, `.superpowers/roles-raider-${tag}`);
  assert(!existsSync(out), `Use a fresh run directory: ${out}`);
  const previous = readJson(resolve(held, 'report.json'));
  const parentSetup = JSON.parse(checkedRead(resolve(held, 'registration.json'), previous.registrationSha256));
  const parentSources = JSON.parse(checkedRead(resolve(held, 'source-manifest.json'), parentSetup.sourceManifestSha256));
  const cells = parentSetup.cells.filter(cell => cell.label.startsWith('raider-stronghold-humans-'));
  assert.equal(cells.length, 3);
  assert(cells.every(cell => cell.reference && cell.filler === 'hireling' && cell.kind === 'dungeon'));
  const rawHeld = previous.raw.filter(record => cells.some(cell => cell.label === record.label));
  const seedPrefix = heldMode ? parentSetup.seedPrefix : `cloudiator-roles-raider-${tag}-calibration-`;
  const first = heldMode ? parentSetup.firstRange[0] : 0;
  const end = first + count;
  if (heldMode) assert.equal(end, parentSetup.firstRange[1] + 1);
  const sources = Object.fromEntries([['baseline', null], ...Object.entries(variants)].map(([name, shares]) => {
    const parentName = shares ? 'candidate' : 'baseline';
    const manifest = Object.fromEntries(Object.entries(parentSources[parentName]).map(([file, digest]) => {
      const bytes = checkedRead(resolve(held, parentName, file), digest);
      return [file, write(resolve(out, name, file), shares ? withRaiderShares(file, bytes, shares) : bytes)];
    }));
    return [name, manifest];
  }));
  const runner = fileURLToPath(import.meta.url);
  const runnerSha256 = write(resolve(out, 'runner.mjs'), readFileSync(runner));
  const registration = { registeredAt: new Date().toISOString(), runner: rootPath(runner), runnerSha256, node: process.version,
    parentSourceManifestSha256: parentSetup.sourceManifestSha256, parentRegistrationSha256: previous.registrationSha256,
    parentEvidence: rootPath(held), rawHeld, mode, variants, cells, seedPrefix, first, end, sources, workers: 4,
    policy: 'Test Raider archer room and Warlord boss elemental attack shares independently with damage type and resistance fixed where applicable.' };
  const registrationSha256 = write(resolve(out, 'registration.json'), `${JSON.stringify(registration, null, 2)}\n`);
  console.log(`Registered ${mode} ${seedPrefix}{${first}..${end - 1}} at ${rootPath(out)}, registrar ${registrationSha256}`);
  const work = [];
  const step = Math.ceil(count / registration.workers);
  for (let start = first; start < end; start += step) {
    work.push(shard({ out, cells, seedPrefix, first: start, end: Math.min(start + step, end), variants }));
  }
  const raw = await Promise.all(work);
  const rows = raw.flatMap(record => readLines(checkedRead(resolve(out, record.file), record.digest)));
  const series = Object.fromEntries(cells.map(cell => [cell.label, rows.filter(row => row.label === cell.label)]));
  for (const [label, cohort] of Object.entries(series)) {
    assert.equal(cohort.length, count, label);
    assert(cohort.every((row, index) => row.seed === `${seedPrefix}${first + index}`), label);
  }
  const replay = {};
  if (heldMode) for (const cell of cells) {
    const label = cell.label;
    const expected = rawHeld.filter(record => record.label === label).sort((a, b) => a.first - b.first)
      .flatMap(record => readLines(checkedRead(resolve(held, record.file), record.digest)));
    assert.equal(expected.length, count, label);
    for (const [index, row] of series[label].entries()) {
      const old = expected[index];
      assert.equal(row.seed, old.seed);
      assert(old.parity);
      assert.equal(row.candidate.original.digest, old.digest, `${label}/${row.seed} original plan bytes`);
      for (const key of Object.keys(row.baseline).filter(key => key !== 'bossEntryHp')) {
        assert.deepEqual(row.baseline[key], old.baseline[key], `${label}/${row.seed} baseline ${key}`);
      }
    }
    replay[label] = { originalPlanByteHashes: count, legacyProjectedRows: count, defaultPlanByteParity: count };
  }
  const summary = Object.fromEntries(Object.keys(variants).map(name => [name, cells.map(cell => {
    const cohort = series[cell.label];
    const prior = series[cell.replacementOf];
    return assess(cohort.map(row => row.baseline), cohort.map(row => row.candidate[name]),
      prior?.map(row => row.candidate[name]), cell, parentSetup.thresholds);
  })]));
  checkedRead(runner, runnerSha256);
  checkedRead(resolve(out, 'registration.json'), registrationSha256);
  for (const [name, manifest] of Object.entries(sources)) for (const [file, digest] of Object.entries(manifest)) {
    checkedRead(resolve(out, name, file), digest);
  }
  write(resolve(out, 'report.json'), `${JSON.stringify({ registrationSha256, raw, replay, summary }, null, 2)}\n`);
  console.log(JSON.stringify(Object.fromEntries(Object.entries(summary).map(([name, cohorts]) => [name, cohorts.map(record => ({
    clear: percentage(record.candidate.clear), reach: record.candidate.bossReached,
    entry: percentage(record.candidate.meanBossEntryHp), bossHit: percentage(record.candidate.maxBossHit),
    replacement: percentage(record.replacement?.mean ?? null), pace: percentage(record.bossPacing),
    payout: rewardKeys.map(key => percentage(record.payoutDrift[key].mean)), failures: record.failures, crossings: record.crossings,
  }))]))));
}

if (isMainThread) await main();
else parentPort.postMessage(await sample(workerData));
