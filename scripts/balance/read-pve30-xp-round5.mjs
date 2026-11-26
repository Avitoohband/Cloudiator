import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';

const directory = '.superpowers/pve30/xp-round5';
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const digest = path => readFileSync(path, 'utf8').trim().toLowerCase();
const protocol = read(`${directory}/protocol.json`);
const protocolHash = hash(`${directory}/protocol.json`);
assert.equal(protocolHash, digest(`${directory}/protocol.sha256`));
assert.equal(hash('scripts/balance/read-pve30-xp-round5.mjs'), digest(`${directory}/readback.sha256`));
for (const [path, saved] of Object.entries(protocol.sourceHashes)) {
  if (path.endsWith('2026-11-26-pve30-design.md') && hash(path) !== saved) {
    assert.equal(hash(`${directory}/sampled-spec.md`), saved);
  } else {
    assert.equal(hash(path), saved, path);
  }
}

function load(name, prefix, source) {
  const path = `${directory}/${prefix}`;
  const setup = read(`${path}.setup.json`);
  const setupHash = hash(`${path}.setup.json`);
  const raw = read(`${path}.json`);
  assert.deepEqual(raw.setup, setup);
  if (name !== 'siltgate') assert.equal(setupHash, digest(`${path}.setup.sha256`));
  assert.equal(hash(`${path}.runner.ts.txt`), (setup.sources ?? setup.hash)[source]);
  assert.equal(hash(`${path}.runner.ts.txt`), protocol.sourceHashes[source]);
  assert.equal(setup.first ?? setup.seedStart, protocol.windows[name].first);
  assert.equal(setup.samples, protocol.windows[name].count);
  assert.equal(raw.results.length, setup.cells.length);
  assert(statSync(`${path}.setup.json`).mtimeMs >= Date.parse(protocol.registeredAt));
  assert(statSync(`${path}.json`).mtimeMs >= statSync(`${path}.setup.json`).mtimeMs);
  for (const [index, cell] of setup.cells.entries()) {
    assert.deepEqual(raw.results[index].cell, cell);
    assert.equal(raw.results[index].raw.length, setup.samples);
  }
  return { ...raw, setupHash, rawHash: hash(`${path}.json`), path };
}

const upper = load('upper', 'upper', 'scripts/balance/pve30-upper-dungeons.ts');
const sensitivity = load('sensitivity', 'sensitivity', 'scripts/balance/pve30-upper-dungeons.ts');
const siltgate = load('siltgate', 'siltgate', 'scripts/balance/pve30-dungeons.ts');
const control = load('control', 'control/troll-control', 'scripts/balance/pve30-reward-control.ts');
const holdoutR4 = read('.superpowers/pve30/upper-round4/holdout.setup.json');
const sensitivityR4 = read('.superpowers/pve30/upper-round4/sensitivity.setup.json');
const siltgateR4 = read('.superpowers/pve30/regression-round4/siltgate.setup.json');
for (const [run, archived] of [[upper, holdoutR4], [sensitivity, sensitivityR4]]) {
  for (const key of ['gear', 'cases', 'profiles', 'cells']) assert.deepEqual(run.setup[key], archived[key]);
  assert.deepEqual(run.setup.tuning.candidates, archived.tuning.candidates);
  assert.equal(hash(`${run.path}.engine.ts`), Object.entries(run.setup.sources).find(([path]) => /\.engine\.ts$/.test(path))[1]);
  assert.equal(run.setup.seedRanges[0].dungeon, 'ashvault-foundry');
  for (const { dungeon, first, last, rounds } of run.setup.seedRanges) {
    assert.equal(first, `pve30-upper-dungeons-20261126:${dungeon}:${run.setup.seedStart}`);
    assert.equal(last, `pve30-upper-dungeons-20261126:${dungeon}:${run.setup.seedStart + run.setup.samples - 1}`);
    assert.deepEqual(rounds, [1, 4]);
  }
}
for (const key of ['equipment', 'profiles', 'candidates', 'runner', 'guard', 'caster', 'knots']) assert.deepEqual(siltgate.setup[key], siltgateR4[key]);
assert.equal(siltgate.setup.firstSeed, 'pve30-dungeons:2026-11-26:siltgate-cistern:136000');
assert.equal(siltgate.setup.lastSeed, 'pve30-dungeons:2026-11-26:siltgate-cistern:143999');
assert.equal(control.parity, 32);
assert.equal(control.setup.first, 332000);
assert.equal(control.setup.namespace, 'pve30-reward-control-20261126-r5-holdout');
for (const [index, site] of [17, 22, 27].entries()) assert.deepEqual(control.setup.seedRanges.control[index],
  [`${control.setup.namespace}:troll-hall:${site}:332000`, `${control.setup.namespace}:troll-hall:${site}:339999`]);

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;
const floorTolerance = 1e-9;
const sample = values => {
  const average = mean(values);
  return { average, varianceOfMean: mean(values.map(value => (value - average) ** 2)) / (values.length - 1) };
};
const popCount = mask => (mask & 1) + Number((mask & 2) !== 0) + Number((mask & 4) !== 0);
const combatGate = {
  'standard': { 1: [.08, .18], 2: [.18, .35], 3: [.25, .45] },
  'challenge': { 2: [.10, .25], 3: [.10, .25] },
};
const prices = protocol.prices;
const priceFor = (site, mode) => {
  const price = prices[site];
  return [price.roomXp, mode === 'challenge' ? price.challengeBossXp : price.standardBossXp];
};
function wilson(count, samples) {
  const p = count / samples;
  const z = 1.96;
  const denominator = 1 + z ** 2 / samples;
  const center = (p + z ** 2 / (2 * samples)) / denominator;
  const radius = z * Math.sqrt(p * (1 - p) / samples + z ** 2 / (4 * samples ** 2)) / denominator;
  return [center - radius, center + radius];
}
function stageXps(seatWins, roomXp, bossXp, count) {
  return seatWins.map(wins => (wins.slice(0, 3).reduce((a, b) => a + b, 0) * roomXp + wins[3] * bossXp) / count);
}
function upperRows(run, sensitivityRun) {
  const representatives = [];
  const xpRows = [];
  const timed = [];
  let parity = 0, timeouts = 0, peak = 0;
  for (const row of run.results) {
    const { cell } = row;
    const expected = run.setup.cases[cell.dungeon];
    const isRepresentative = !cell.variant && !cell.potionCount && cell.tier === expected.prior;
    const mixed = !sensitivityRun && cell.variant === 'mixed' && cell.humans > 1;
    const [roomXp, bossXp] = priceFor(cell.dungeon, cell.mode);
    const sampledXp = [], bossTimes = [], winCounts = [0, 0, 0, 0];
    const seatWins = Array.from({ length: cell.humans }, () => [0, 0, 0, 0]);
    let rowTimeouts = 0;
    for (const [index, trip] of row.raw.entries()) {
      const masks = row.rawHumanRewardMasks[index];
      assert.equal(masks.length, trip.length);
      let eligible = (1 << cell.humans) - 1, xp = 0;
      for (const [stage, duration] of trip.entries()) {
        const current = masks[stage];
        rowTimeouts += Number(Math.abs(duration) === 120000);
        if (duration < 0) {
          assert.equal(current, 0);
          assert.equal(stage, trip.length - 1);
          break;
        }
        assert.equal(current & ~eligible, 0);
        eligible = current;
        winCounts[stage]++;
        if (stage === 3) bossTimes.push(duration / 1000);
        for (let seat = 0; seat < cell.humans; seat++) seatWins[seat][stage] += Number((current & 1 << seat) !== 0);
        xp += (stage === 3 ? bossXp : roomXp) * popCount(current);
      }
      if (mixed) sampledXp.push(xp / cell.humans);
    }
    assert.deepEqual(winCounts, row.roundWins);
    assert.deepEqual(seatWins, row.humanRoundWins);
    assert.equal(rowTimeouts, row.timeouts);
    timeouts += rowTimeouts;
    peak = Math.max(peak, row.maxBossHit);
    parity += row.parityChecks;
    bossTimes.sort((a, b) => a - b);
    const n = bossTimes.length;
    const center = (n - 1) / 2;
    const radius = .98 * Math.sqrt(n);
    const median = n ? (bossTimes[Math.floor(center)] + bossTimes[Math.ceil(center)]) / 2 : null;
    const medianInterval = n ? [bossTimes[Math.max(0, Math.floor(center - radius))],
      bossTimes[Math.min(n - 1, Math.ceil(center + radius))]] : null;
    assert.equal(row.bossMedianSeconds, median);
    if (median !== null) timed.push(median);
    if (mixed) {
      const xp = sample(sampledXp);
      const perSeatXp = stageXps(seatWins, roomXp, bossXp, row.raw.length);
      assert(Math.abs(xp.average - mean(perSeatXp)) < floorTolerance);
      xpRows.push({ dungeon: cell.dungeon, site: expected.level, humans: cell.humans, potions: cell.potionCount,
        mode: cell.mode, xp, perSeatXp, samples: row.raw.length });
    }
    if (isRepresentative && !sensitivityRun) {
      const rateBand = combatGate[cell.mode][cell.humans];
      const rate = n / row.raw.length;
      const rateInterval = wilson(n, row.raw.length);
      representatives.push({ cell, rate, rateInterval, rateBand, median, medianInterval,
        pass: rateInterval[0] >= rateBand[0] && rateInterval[1] <= rateBand[1]
          && medianInterval !== null && medianInterval[0] >= 25 && medianInterval[1] <= 65 });
    }
  }
  assert.equal(representatives.length, sensitivityRun ? 0 : 10);
  assert.equal(xpRows.length, sensitivityRun ? 0 : 16);
  const byCell = new Map(run.results.map(row => [JSON.stringify(row.cell), row.raw]));
  for (const row of run.replacement) {
    const from = byCell.get(JSON.stringify(row.from)), to = byCell.get(JSON.stringify(row.to));
    let gain = 0, loss = 0;
    for (const [index, trip] of from.entries()) {
      const before = trip[3] > 0, afterward = to[index][3] > 0;
      gain += Number(!before && afterward);
      loss += Number(before && !afterward);
    }
    assert.deepEqual([gain, loss, (gain - loss) / from.length], [row.gain, row.loss, row.shift]);
  }
  const lowestReplacement = Math.min(...run.replacement.map(row => row.shift));
  const longestMedian = Math.max(...timed);
  return { xpRows, regressions: { runs: run.results.length * run.setup.samples, timeouts, peak, parity,
    lowestReplacement, longestMedian, representatives, pass: timeouts === 0 && peak <= .3
      && lowestReplacement >= -.03 && longestMedian <= 65 && representatives.every(row => row.pass) } };
}

function cisternRows() {
  return siltgate.results.map(row => {
    const { cell, rewardedWins, raw } = row;
    const dungeon = 'siltgate-cistern';
    const [roomXp, bossXp] = priceFor(dungeon, cell.mode);
    const perSeatXp = stageXps(rewardedWins, roomXp, bossXp, raw.length);
    const average = mean(perSeatXp);
    const stageWins = row.winsByRoom;
    for (const [stage, count] of stageWins.entries()) assert.equal(raw.filter(trip => trip[stage] > 0).length, count);
    assert.equal(raw.flat().filter(duration => Math.abs(duration) === 120000).length, row.timeouts);
    assert(row.timeouts === 0 && row.maxBossHit <= .3);
    const exact = rewardedWins.every(wins => wins.every((count, stage) => count === stageWins[stage]));
    const xp = exact ? sample(raw.map(trip => trip.reduce((total, value, stage) => total + (value > 0 ? stage === 3 ? bossXp : roomXp : 0), 0)))
      : { average, varianceOfMean: average * (3 * roomXp + bossXp - average) / (raw.length - 1) };
    assert(Math.abs(xp.average - average) < floorTolerance);
    return { dungeon, site: 17, humans: cell.humans, potions: cell.potions, mode: cell.mode, xp, perSeatXp, samples: raw.length };
  });
}

const upperAudit = upperRows(upper, false);
const sensitivityAudit = upperRows(sensitivity, true);
const nativeRows = control.results.map(row => {
  const expected = sample(row.raw.map(trip => mean(trip.map(seat => seat.xp))));
  assert(row.raw.every(trip => trip.length === row.cell.humans && trip.every(seat => seat.xp >= 0 && seat.xp <= 1070)));
  assert(Math.abs(expected.average - row.payout.xp) < floorTolerance);
  assert.equal(row.timeouts, 0);
  return { ...row.cell, xp: expected };
});
const z = 2.2414027276;
const inBand = interval => interval[0] >= protocol.gate.uplift[0] && interval[1] <= protocol.gate.uplift[1];
const modeRows = [...cisternRows(), ...upperAudit.xpRows].map(row => {
  const troll = nativeRows.find(prior => prior.site === row.site && prior.humans === row.humans && prior.potions === row.potions);
  const relativeXp = row.xp.average / troll.xp.average - 1;
  const radius = z * Math.sqrt(row.xp.varianceOfMean + (1 + relativeXp) ** 2 * troll.xp.varianceOfMean) / troll.xp.average;
  const interval = [relativeXp - radius, relativeXp + radius];
  return { ...row, troll, relativeXp, interval, pass: inBand(interval) };
});
assert.equal(modeRows.length, 24);
const best = modeRows.filter(row => row.mode === 'standard').map(standard => {
  const challenge = modeRows.find(row => row.mode === 'challenge' && row.site === standard.site
    && row.humans === standard.humans && row.potions === standard.potions);
  assert(challenge);
  const chosen = challenge.relativeXp > standard.relativeXp ? challenge : standard;
  const interval = [Math.max(standard.interval[0], challenge.interval[0]), Math.max(standard.interval[1], challenge.interval[1])];
  return { ...chosen, interval, pass: inBand(interval) };
});
const xpPass = best.length === 12 && best.every(row => row.pass);
const combatPass = upperAudit.regressions.pass && sensitivityAudit.regressions.pass;
const report = { protocolHash, prices, xpPass, combatPass, modeRows, best,
  upper: upperAudit.regressions, sensitivity: sensitivityAudit.regressions,
  control: { runs: control.results.length * control.setup.samples, parity: control.parity },
  evidence: Object.fromEntries([['upper', upper], ['sensitivity', sensitivity], ['siltgate', siltgate], ['control', control]]
    .map(([name, run]) => [name, { path: run.path, setupHash: run.setupHash, rawHash: run.rawHash }])) };
writeFileSync(`${directory}/summary.json`, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ protocolHash, prices, xpPass, combatPass,
  best: best.map(row => ({ dungeon: row.dungeon, humans: row.humans, potions: row.potions, mode: row.mode, xp: row.xp.average,
    troll: row.troll.xp.average, uplift: row.relativeXp, interval: row.interval, pass: row.pass })),
  potentialModeMisses: modeRows.filter(row => !row.pass).map(row => [row.dungeon, row.humans, row.potions, row.mode, row.relativeXp, row.interval]),
  upper: upperAudit.regressions, sensitivity: sensitivityAudit.regressions }, null, 2));
if (!xpPass || !combatPass) process.exitCode = 2;
