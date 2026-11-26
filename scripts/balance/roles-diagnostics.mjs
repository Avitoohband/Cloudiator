// Offline factorial probe on the frozen Troll Hall candidate. The game sources are copied verbatim
// except for the registered attack-share transformation in each experimental engine.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const root = fileURLToPath(new URL('../../', import.meta.url));
const script = fileURLToPath(import.meta.url);
const held = resolve(root, '.superpowers/roles-replacement-evidence');
const sharedDomain = 'supabase/functions/_shared/domain';
const profile = `${sharedDomain}/pve-profile.ts`;
const dungeon = `${sharedDomain}/dungeon.ts`;
const sourceNeedle = '  return dungeonElements[`${id}:${fight}:${enemy}`];';
const helperNeedle = '      party.push({ id: `hired:${seat.seat}`, gladiatorId: null, name: `Hired ${HIRED_NAME[seat.role]}`, side: 0,\n        role: \'hireling\', seat: seat.seat, snapshot: hiredFighter(dungeon, seat.role, retained, humans.map(h => h.build)) });';
const bossNeedle = '    return { entryArmor: entry, averageArmor, ...armorBoss(dungeon, averageArmor, retained) };';
const full = { shares: [2500, 2500], name: 'original' };
const defaults = [full, { shares: [2500, 0], name: 'rooms-only' }, { shares: [0, 2500], name: 'boss-only' },
  { shares: [0, 0], name: 'neither' }];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const fromRoot = path => relative(root, path).replaceAll('\\', '/');
const read = path => readFileSync(path, 'utf8');
const json = path => JSON.parse(read(path));
const save = (path, bytes) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes, { flag: 'wx' });
  return hash(bytes);
};
const saveJson = (path, data) => save(path, `${JSON.stringify(data, null, 2)}\n`);

function candidateSource(path, bytes, { shares, helper = 10000, interval = 10000, trioHpReduction = 0 }) {
  if (path === dungeon && (helper !== 10000 || interval !== 10000 || trioHpReduction)) {
    let text = bytes.toString().replaceAll('\r\n', '\n');
    if (helper !== 10000 || interval !== 10000) {
      assert.equal(text.split(helperNeedle).length, 2, 'frozen hireling assignment changed');
      const change = [
        '      const hired = hiredFighter(dungeon, seat.role, retained, humans.map(h => h.build));',
        '      const snapshot = pveVersion && dungeonId === \'troll-hall\' && humans.length === 2',
        `        ? { ...hired, baseDamage: fractionValue(multiply(decimal(hired.baseDamage), decimal(${helper / 10000}))),`,
        `          attackIntervalMs: Math.floor((hired.attackIntervalMs * ${interval} + 5000) / 10000) } : hired;`,
        '      party.push({ id: `hired:${seat.seat}`, gladiatorId: null, name: `Hired ${HIRED_NAME[seat.role]}`, side: 0,',
        '        role: \'hireling\', seat: seat.seat, snapshot });',
      ].join('\n');
      text = text.replace(helperNeedle, () => change);
    }
    if (trioHpReduction) {
      assert.equal(text.split(bossNeedle).length, 2, 'frozen boss scaling changed');
      const change = [
        '    const scaled = armorBoss(dungeon, averageArmor, retained);',
        '    const maxHp = pveVersion && dungeonId === \'troll-hall\' && humans.length === 3',
        `      ? Math.max(retained.dungeon.bosses[dungeonId].minimumHealth, scaled.maxHp - ${trioHpReduction}) : scaled.maxHp;`,
        '    return { entryArmor: entry, averageArmor, ...scaled, maxHp };',
      ].join('\n');
      text = text.replace(bossNeedle, () => change);
    }
    return text;
  }
  if (path !== profile || shares.every(share => share === 2500)) return bytes;
  const text = bytes.toString();
  assert.equal(text.split(sourceNeedle).length, 2, 'frozen profile lookup changed');
  const change = [
    '  const profile = dungeonElements[`${id}:${fight}:${enemy}`];',
    `  const attackShare = fight === 4 ? ${shares[1]} : ${shares[0]};`,
    '  if (id !== \'troll-hall\' || !profile?.attack) return profile;',
    '  if (attackShare) return { ...profile, attack: { ...profile.attack, basisPoints: attackShare } };',
    '  return profile.resistances ? { resistances: profile.resistances } : undefined;',
  ].join('\n');
  return text.replace(sourceNeedle, () => change);
}

async function engine(directory) {
  const module = name => import(pathToFileURL(resolve(directory, sharedDomain, name)).href);
  const [{ planDungeonRun }, { RULES_V3 }, { CATALOG_V1 }] = await Promise.all([
    module('dungeon.ts'), module('rules-v3.ts'), module('catalog-v1.ts'),
  ]);
  return { plan: planDungeonRun, rules: RULES_V3, salvageId: CATALOG_V1.salvage.id };
}

function measure(engine, input, seed) {
  const plan = engine.plan(input, seed, engine.rules);
  const major = plan.fights.find(fight => fight.ordinal === 4);
  const bossHealth = major?.log.participants.filter(unit => unit.side === 0)
    .map(unit => ({ health: unit.initialHealth, max: unit.maxHealth })) ?? [];
  const maximumHit = major?.log.events.reduce((largest, action) => {
    if (action.kind !== 'attack') return largest;
    const attacker = major.log.participants.find(unit => unit.id === action.attackerId);
    const target = major.log.participants.find(unit => unit.id === action.defenderId);
    return attacker?.role === 'major' && target ? Math.max(largest, action.damage / target.maxHealth) : largest;
  }, 0) ?? 0;
  const earned = plan.outcomes.map(member => ({
    xp: member.rewards.xp, gold: member.rewards.money,
    salvage: member.rewards.loot.filter(item => item.catalogId === engine.salvageId)
      .reduce((total, item) => total + item.quantity, 0),
    gear: member.rewards.loot.filter(item => item.catalogId !== engine.salvageId).length,
  }));
  return { won: Boolean(major?.won), bossHealth, maximumHit, durationMs: major?.log.durationMs ?? null, earned,
    planHash: hash(JSON.stringify(plan)) };
}

async function sample({ out, seedPrefix, first, limit, variants, inputs, legacyInputs }) {
  const engines = await Promise.all(variants.map(variant => engine(resolve(out, variant.name))));
  const legacyEngine = legacyInputs ? await engine(resolve(out, 'baseline')) : null;
  const rows = Array.from({ length: limit - first }, (_, index) => {
    const seed = `${seedPrefix}${first + index}`;
    return { seed, results: Object.fromEntries(variants.map((variant, ordinal) => [variant.name,
      inputs.map(input => measure(engines[ordinal], input, seed))])),
    ...(legacyEngine ? { baseline: legacyInputs.map(input => measure(legacyEngine, input, seed)) } : {}) };
  });
  const path = resolve(out, `samples-${first}-${limit - 1}.jsonl`);
  const sha256 = save(path, `${rows.map(row => JSON.stringify(row)).join('\n')}\n`);
  return { first, limit, path, sha256 };
}

function shard(data) {
  return new Promise((done, fail) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: data });
    worker.once('message', done);
    worker.once('error', fail);
    worker.once('exit', code => { if (code) fail(new Error(`Shard ${data.first} exited ${code}`)); });
  });
}

const average = values => values.reduce((total, value) => total + value, 0) / values.length;
const count = (rows, select) => rows.reduce((n, row) => n + Number(select(row)), 0);
const quantile = (values, percentile) => values.sort((a, b) => a - b)[Math.ceil(values.length * percentile) - 1] ?? null;
const percent = value => `${(100 * value).toFixed(2)}%`;
const payoutKeys = ['xp', 'gold', 'salvage', 'gear'];

function paired(values) {
  const mean = average(values);
  const margin = 1.959964 * Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / (values.length * (values.length - 1)));
  return { mean, paired95: [mean - margin, mean + margin] };
}

function wilson(wins, count) {
  const p = wins / count, z = 1.959964, z2 = z * z, total = 1 + z2 / count;
  const center = (p + z2 / (2 * count)) / total;
  const bound = z * Math.sqrt((p * (1 - p) + z2 / (4 * count)) / count) / total;
  return [center - bound, center + bound];
}

function stat(runs) {
  const wins = count(runs, run => run.won);
  const timed = runs.filter(run => run.durationMs !== null);
  const reached = runs.filter(run => run.bossHealth.length);
  return {
    wins, clear: wins / runs.length, wilson95: wilson(wins, runs.length),
    reached: timed.length, meanSurvivors: average(reached.map(run => run.bossHealth.length)),
    meanBossEntryHpShare: average(reached.map(run => average(run.bossHealth.map(unit => unit.health / unit.max)))),
    medianBossDurationMs: quantile(timed.map(run => run.durationMs), .5),
    maxBossHit: Math.max(...runs.map(run => run.maximumHit)),
    rewards: Object.fromEntries(payoutKeys.map(key => [key, average(runs.flatMap(run => run.earned.map(member => member[key])))])),
  };
}

function summary(rows, old, variants) {
  const related = old?.slice(0, rows.length);
  if (related) assert.deepEqual(rows.map(row => row.seed), related.map(row => row.seed));
  const controls = !related || rows.every((row, index) => variants.some(v => v.name === 'original')
    ? row.results.original.every((run, seat) => run.planHash === related[index].pveHashes[seat]) : true);
  assert(controls, 'candidate control failed to reproduce registered plan bytes');
  const baselineRuns = [0, 1].map(cohort => related ? related.map(row => {
    const run = row.v3[cohort];
    // The old raw input stored boss arrival count rather than individual HP. Omit that HP comparison in its summary.
    return { won: run.bossCleared, bossHealth: [], durationMs: run.bossDurationMs, maximumHit: run.maxBossHit, earned: run.memberOutcomes };
  }) : rows.map(row => row.baseline[cohort]));
  const baseline = baselineRuns.map(stat);
  const values = Object.fromEntries(variants.map(variant => {
    const runs = [0, 1].map(cohort => rows.map(row => row.results[variant.name][cohort]));
    const cohorts = runs.map(stat);
    const rewardDrifts = [0, 1].map(cohort => Object.fromEntries(payoutKeys.map(key => {
      const earned = run => average(run.earned.map(member => member[key]));
      const expected = baseline[cohort].rewards[key], actual = cohorts[cohort].rewards[key];
      const ratio = actual / expected;
      const influence = runs[cohort].map((run, index) => (earned(run) - ratio * earned(baselineRuns[cohort][index])) / expected);
      return [key, { drift: ratio - 1, paired95: paired(influence).paired95.map(value => value + ratio - 1) }];
    })));
    const replacement = paired(runs[1].map((run, index) => Number(run.won) - Number(runs[0][index].won)));
    return [variant.name, { shares: variant.shares, helper: variant.helper ?? 10000, interval: variant.interval ?? 10000,
      trioHpReduction: variant.trioHpReduction ?? 0, duo: cohorts[0], trio: cohorts[1],
      replacement, trioRewardDrift: Object.fromEntries(payoutKeys.map(key => [key, rewardDrifts[1][key].drift])),
      duoRewardDrift: Object.fromEntries(payoutKeys.map(key => [key, rewardDrifts[0][key].drift])), rewardDriftIntervals: rewardDrifts }];
  }));
  const pairedToBaseline = Object.fromEntries(variants.map(variant => {
    const deltas = rows.map((row, index) => Number(row.results[variant.name][1].won) - Number(baselineRuns[1][index].won));
    return [variant.name, paired(deltas)];
  }));
  return { samples: rows.length, controls, baseline, values, pairedToBaseline };
}

function settings() {
  const [label = 'held-factorial', limitText = '10000', ...args] = process.argv.slice(2);
  const limit = Number(limitText);
  const fresh = args[0] === '--fresh';
  const extra = fresh ? args.slice(1) : args;
  assert(/^[a-z0-9-]+$/.test(label) && Number.isSafeInteger(limit) && limit >= 2000 && limit <= 10000);
  const variants = extra.length ? extra.map(text => {
    const match = /^([a-z0-9-]+)=(\d+):(\d+)(?::(\d+))?(?::(\d+))?(?::(\d+))?$/.exec(text);
    assert(match, `Invalid variant ${text}`);
    const [, name, first, second, helperText = '10000', intervalText = '10000', hpText = '0'] = match;
    const shares = [Number(first), Number(second)];
    const helper = Number(helperText);
    const interval = Number(intervalText);
    const trioHpReduction = Number(hpText);
    assert(shares.every(n => n >= 0 && n <= 2500));
    assert(helper >= 8500 && helper <= 10000 && interval >= 10000 && interval <= 12500);
    assert(trioHpReduction >= 0 && trioHpReduction <= 100 && trioHpReduction % 5 === 0);
    return { name, shares, helper, interval, trioHpReduction };
  }) : defaults;
  assert.equal(new Set(variants.map(variant => variant.name)).size, variants.length);
  assert(variants.every(variant => variant.name !== 'baseline' && (variant.name !== 'original'
    || variant.shares.every(share => share === 2500) && (variant.helper ?? 10000) === 10000
      && (variant.interval ?? 10000) === 10000 && !variant.trioHpReduction)));
  return { label, limit, variants, fresh };
}

async function main() {
  const { label, limit, variants, fresh } = settings();
  const out = resolve(root, `.superpowers/roles-diagnostics-${label}`);
  assert(!existsSync(out), `Use a fresh run directory: ${out}`);
  mkdirSync(out, { recursive: true });
  const oldRegistration = resolve(held, 'seed-manifest.json');
  const oldSources = resolve(held, 'source-manifest.json');
  const oldReport = json(resolve(held, 'first-replacement.json'));
  assert.deepEqual(oldReport.registration, json(oldRegistration));
  const original = fresh ? null : oldReport.raw.flatMap(record => {
    const bytes = readFileSync(resolve(root, record.path));
    assert.equal(hash(bytes), record.sha256);
    return bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
  });
  const { seedPrefix: oldPrefix, pveInputs: inputs, inputs: oldInputs, sourceManifestSha256 } = json(oldRegistration);
  const seedPrefix = fresh ? `cloudiator-roles-2026-11-26-${label}-fresh-v1-` : oldPrefix;
  const legacyInputs = fresh ? oldInputs : null;
  assert.equal(hash(readFileSync(oldSources)), sourceManifestSha256);
  const { candidate, baseline } = json(oldSources);
  const variantHashes = Object.fromEntries(variants.map(variant => [variant.name,
    Object.fromEntries(Object.entries(candidate).map(([file, originalHash]) => {
      const bytes = readFileSync(resolve(held, 'candidate', file));
      assert.equal(hash(bytes), originalHash, file);
      return [file, save(resolve(out, variant.name, file), candidateSource(file, bytes, variant))];
    }))]));
  if (fresh) {
    variantHashes.baseline = Object.fromEntries(Object.entries(baseline).map(([file, originalHash]) => {
      const bytes = readFileSync(resolve(held, 'baseline', file));
      assert.equal(hash(bytes), originalHash, file);
      return [file, save(resolve(out, 'baseline', file), bytes)];
    }));
  }
  const registration = { registeredAt: new Date().toISOString(), script: fromRoot(script),
    runnerSha256: save(resolve(out, 'runner.mjs'), readFileSync(script)), parentSourceManifestSha256: sourceManifestSha256,
    parentSeedManifestSha256: hash(readFileSync(oldRegistration)), parentRawShards: oldReport.raw,
    variants, variantHashes, inputs, legacyInputs, seedPrefix, seeds: { fresh, first: 0, limit, interim: Math.min(limit, 2000) },
    node: process.version, experiment: 'Troll Hall enemy attack share varies independently by room/boss. The two-human PvE hireling may vary in damage or interval, and the three-human PvE boss in starting HP. Resistances, boss hit cap, other gear and seeds stay fixed.' };
  saveJson(resolve(out, 'registration.json'), registration);
  console.log(`Registered ${limit} ${fresh ? 'fresh' : 'held'} seeds with ${variants.length} variants at ${fromRoot(out)}`);
  const rows = [], raw = [];
  while (rows.length < limit) {
    const from = rows.length, to = from === 0 ? Math.min(2000, limit) : limit;
    const step = Math.ceil((to - from) / 4), work = [];
    for (let first = from; first < to; first += step) {
      work.push(shard({ out, seedPrefix, first, limit: Math.min(first + step, to), variants, inputs, legacyInputs }));
    }
    for (const record of await Promise.all(work)) {
      assert.equal(rows.length, record.first);
      const bytes = readFileSync(record.path);
      assert.equal(hash(bytes), record.sha256);
      const batch = bytes.toString().trimEnd().split('\n').map(line => JSON.parse(line));
      assert.equal(batch.length, record.limit - record.first);
      for (const [index, row] of batch.entries()) assert.equal(row.seed, `${seedPrefix}${record.first + index}`);
      rows.push(...batch);
      raw.push({ ...record, path: fromRoot(record.path) });
    }
    const result = summary(rows, original, variants);
    console.log(JSON.stringify({ samples: result.samples, baseline: result.baseline.map(run => percent(run.clear)),
      variants: Object.fromEntries(Object.entries(result.values).map(([name, record]) => [name, { duo: percent(record.duo.clear),
        trio: percent(record.trio.clear), replacement: percent(record.replacement.mean), bossHpShare: percent(record.trio.meanBossEntryHpShare),
        trioPayoutDrift: Object.fromEntries(Object.entries(record.trioRewardDrift).map(([key, drift]) => [key, percent(drift)])),
        duoPayoutDrift: Object.fromEntries(Object.entries(record.duoRewardDrift).map(([key, drift]) => [key, percent(drift)])) }])) }));
    const file = rows.length === limit ? 'result.json' : 'interim.json';
    saveJson(resolve(out, file), { registration, raw, ...result });
  }
  assert.equal(hash(readFileSync(script)), registration.runnerSha256);
  for (const [variant, digests] of Object.entries(variantHashes)) for (const [file, digest] of Object.entries(digests)) {
    assert.equal(hash(readFileSync(resolve(out, variant, file))), digest, `${variant}:${file}`);
  }
  saveJson(resolve(out, 'audit.json'), { manifestSha256: hash(readFileSync(resolve(out, 'registration.json'))),
    resultSha256: hash(readFileSync(resolve(out, 'result.json'))), sourceVariantsChecked: variants.length });
}

if (!isMainThread) parentPort.postMessage(await sample(workerData));
else await main();
