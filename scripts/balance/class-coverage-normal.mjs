import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const root = fileURLToPath(new URL('../../', import.meta.url));
const evidence = resolve(root, '.superpowers/class-normal-evidence');
const shared = 'supabase/functions/_shared';
const domain = `${shared}/domain`;
const coverage = 'scripts/balance/class-coverage.ts';
const tuning = `${domain}/pve-solo-tuning.ts`;
const runner = 'scripts/balance/class-coverage-normal.mjs';
const protocol = 'docs/balance/2026-11-27-class-coverage-normal.md';
const starterProtocol = 'docs/balance/2026-11-27-slatewater-starter.md';
const starterBuilds = 'scripts/balance/class-coverage-builds.ts';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = x => `${JSON.stringify(x, null, 2)}\n`;
const heldSeed = 'class-normal:2026-11-27:slate-held';
const currentSlate = [
  { maxHp: 194, armor: 4, damage: 31, intervalMs: 1200 },
  { maxHp: 224, armor: 2, damage: 34, intervalMs: 1200 },
  { maxHp: 243, armor: 2.8, damage: 37, intervalMs: 1200 },
];

function slateGrid(armorGrid) {
  const shapes = [
    { label: 'even', hp: [1, 1, 1], damage: [1, 1, 1] },
    { label: 'front-attack', hp: [1, 1, 1], damage: [1.25, 1, .75] },
    { label: 'middle-attack', hp: [1, 1, 1], damage: [.8, 1.35, .85] },
    { label: 'lighter-finale', hp: [1.1, 1.15, .75], damage: [1.1, 1.1, .8] },
    { label: 'later-health', hp: [.65, 1, 1.35], damage: [1, 1, 1] },
    { label: 'last-health', hp: [1, .65, 1.35], damage: [1, 1, 1] },
  ];
  const armorIncrements = armorGrid ? [8, 16, 24, 32] : [0];
  const healthScales = armorGrid ? [85, 100, 115] : [65, 80, 95, 110, 125, 140];
  const damageScales = armorGrid ? [65, 80, 95, 110, 125, 140] : [70, 85, 100, 115, 130];
  const intervals = armorGrid ? [850, 1200, 1600] : [950, 1200, 1500];
  const candidates = [{ id: 'stock', enemies: currentSlate }];
  for (const shape of shapes) for (const armorGain of armorIncrements) {
    for (const health of healthScales) for (const damage of damageScales) for (const intervalMs of intervals) {
      const enemies = currentSlate.map((stats, index) => {
        const armor = Math.min(35, stats.armor + armorGain);
        const physicalRatio = (1 - .02 * armor) / (1 - .02 * stats.armor);
        return { armor, maxHp: Math.round(stats.maxHp * health / 100 * shape.hp[index] * physicalRatio),
          damage: Math.round(stats.damage * damage / 100 * shape.damage[index]), intervalMs };
      });
      candidates.push({ id: `${shape.label}-${armorGain}-${health}-${damage}-${intervalMs}`, enemies });
    }
  }
  return candidates;
}

function slateLocalGrid() {
  const readFinalists = (label, count) => JSON.parse(readFileSync(resolve(evidence, label, 'results.json'), 'utf8')).extended
    .slice(0, count).map(({ id, enemies }) => ({ id, enemies }));
  const parents = [...readFinalists('slate-held', 4), ...readFinalists('slate-armor-held', 10)];
  const candidates = new Map();
  const keep = (id, enemies) => {
    const key = JSON.stringify(enemies);
    if (!candidates.has(key)) candidates.set(key, { id, enemies });
  };
  const changes = { maxHp: [-8, -4, 4, 8], damage: [-4, -2, 2, 4],
    intervalMs: [-200, -100, 100, 200], armor: [-4, 4] };
  for (const [parentIndex, parent] of parents.entries()) {
    keep(`parent-${parentIndex}-${parent.id}`, parent.enemies);
    for (const [index, enemy] of parent.enemies.entries()) {
      for (const [field, values] of Object.entries(changes)) for (const value of values) {
        const changed = { ...enemy, [field]: enemy[field] + value };
        if (field === 'armor') {
          changed.armor = Math.max(0, Math.min(35, changed.armor));
          changed.maxHp = Math.round(changed.maxHp * (1 - .02 * changed.armor) / (1 - .02 * enemy.armor));
        }
        keep(`local-${parentIndex}-${index}-${field}-${value}`, parent.enemies.with(index, changed));
      }
      for (const [other, donor] of parents.entries()) {
        keep(`mix-${parentIndex}-${index}-${other}`, parent.enemies.with(index, donor.enemies[index]));
      }
    }
  }
  return [...candidates.values()];
}

function slateEvasionGrid() {
  const parents = ['slate-armor-held', 'slate-local-held'].flatMap((label, index) =>
    JSON.parse(readFileSync(resolve(evidence, label, 'results.json'), 'utf8')).extended.slice(0, index ? 4 : 3));
  const candidates = [];
  const chance = agility => .7 + .005 * 19 - .003 * agility;
  for (const [parentIndex, parent] of parents.entries()) {
    for (const agility of [44, 74, 104, 134]) for (const fight of [-1, 0, 1, 2]) {
      for (const health of [.9, 1, 1.1]) for (const damage of [.9, 1, 1.1]) {
        const enemies = parent.enemies.map((enemy, i) => fight !== -1 && fight !== i ? enemy : ({
          ...enemy, maxHp: Math.round(enemy.maxHp * health * chance(agility) / chance(14)),
          damage: Math.round(enemy.damage * damage),
          attributes: { strength: 14, agility, vitality: 14, endurance: 14, precision: 14 },
        }));
        candidates.push({ id: `evasion-${parentIndex}-${agility}-${fight}-${health}-${damage}`, enemies });
      }
    }
  }
  return candidates;
}

function slateRecoveryGrid() {
  const parents = [['slate-armor-held', 3], ['slate-local-held', 2], ['slate-evasion-held', 2]]
    .flatMap(([label, count]) => JSON.parse(readFileSync(resolve(evidence, label, 'results.json'), 'utf8')).extended.slice(0, count));
  const candidates = [];
  for (const [index, parent] of parents.entries()) {
    for (const recovery of [.05, .10, .15, .20]) for (const damage of [.7, .8, .9, 1]) {
      for (const armorShift of [-8, -4, 0, 4]) {
        const enemies = parent.enemies.map(enemy => {
          const armor = Math.max(0, Math.min(35, enemy.armor + armorShift));
          return { ...enemy, armor, damage: Math.round(enemy.damage * damage),
            maxHp: Math.round(enemy.maxHp * (1 - .02 * armor) / (1 - .02 * enemy.armor)) };
        });
        candidates.push({ id: `recovery-${index}-${recovery}-${damage}-${armorShift}`, enemies, recovery });
      }
    }
  }
  return candidates;
}

function seal(out, inject) {
  const files = [
    runner, protocol, starterProtocol, coverage, starterBuilds, 'scripts/balance/class-coverage-party.ts',
    'scripts/balance/roles-merge-cases.ts', 'scripts/balance/verify-v3.ts', 'scripts/balance/sims.ts',
    ...[domain, `${shared}/contracts`].flatMap(folder => readdirSync(resolve(root, folder))
      .filter(file => file.endsWith('.ts')).sort().map(file => `${folder}/${file}`)),
  ];
  return Object.fromEntries(files.map(file => {
    let bytes = readFileSync(resolve(root, file));
    if (inject && file === tuning) {
      const source = bytes.toString('utf8');
      assert.equal(source.split('export const PVE_SOLO_TUNING').length, 2);
      bytes = Buffer.from(source.replace('export const PVE_SOLO_TUNING', 'export let PVE_SOLO_TUNING') +
        "\nexport let heldSlateRecovery = .2;\n" +
        "export function overrideSlatewater(enemies: readonly EncounterNumbers[], recovery = .2) {\n" +
        "  heldSlateRecovery = recovery;\n" +
        "  PVE_SOLO_TUNING = { ...PVE_SOLO_TUNING, 'slatewater-ford': enemies };\n}\n");
    }
    if (inject && file === `${domain}/expedition.ts`) {
      const source = bytes.toString('utf8');
      const needle = 'hp = Math.min(player.maxHealth, log.finalHp[0] + Math.floor(player.maxHealth * trip.recovery));';
      assert.equal(source.split(needle).length, 2);
      bytes = Buffer.from(source.replace(needle, needle.replace('trip.recovery', "(options && trip.id === 'slatewater-ford' ? heldSlateRecovery : trip.recovery)"))
        .replace('import { PVE_SOLO_TUNING }', 'import { PVE_SOLO_TUNING, heldSlateRecovery }'));
    }
    const target = resolve(out, 'source', file);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
    return [file, hash(bytes)];
  }));
}

async function buildCells(source) {
  const from = name => import(pathToFileURL(resolve(source, name)).href);
  const { makeCases, describeCase, seedAt } = await from(coverage);
  const { CATALOG_V2, PVE_ORIGINAL_WEAPON_DAMAGE } = await from(`${domain}/catalog-v2.ts`);
  const { deriveStats } = await from(`${domain}/stats.ts`);
  const { RULES_V4 } = await from(`${domain}/rules-v4.ts`);
  const original = cell => Boolean(cell.reference || cell.cohort === 'reference') && cell.band;
  const adjustBuild = (build, changed) => {
    const weapon = build.equipment.weapon;
    const base = weapon?.catalogVersion === 'v2' && PVE_ORIGINAL_WEAPON_DAMAGE[weapon.catalogId];
    if (!base) return build;
    const damage = changed ? CATALOG_V2.items[weapon.catalogId].stats.damage : base;
    return { ...build, equipment: { ...build.equipment, weapon: { ...weapon, stats: { ...weapon.stats, damage } } } };
  };
  const adjustInput = (cell, changed) => {
    const input = cell.input;
    const overlay = pve => pve?.build ? { ...pve, build: adjustBuild(pve.build, changed) } : pve;
    if (cell.kind === 'dungeon') return { ...input, seats: input.seats.map(seat => seat.kind === 'human'
      ? { ...seat, build: adjustBuild(seat.build, changed), ...(seat.pve ? { pve: overlay(seat.pve) } : {}) } : seat) };
    const build = adjustBuild(input.build, changed);
    return { ...input, build, derived: deriveStats(build, RULES_V4), pve: overlay(input.pve) };
  };
  const primaryAndReference = makeCases()
    .filter(cell => !cell.comparison && (cell.cohort !== 'reference' || cell.band))
    .map(cell => original(cell)
      ? { ...cell, input: adjustInput(cell, false), role: 'reference' }
      : { ...cell, band: null, role: 'coverage' });
  const prep = primaryAndReference.filter(cell => cell.kind === 'expedition' && cell.cohort === 'entry').map(cell => ({
    ...cell, id: `${cell.id}-two-potion-prep`, role: 'entry-prep', band: [.65, 1],
    input: { ...cell.input, healthPotion: { count: 2, belowPercent: 40 } },
  }));
  const refreshed = primaryAndReference.filter(original).flatMap(cell => {
    const input = adjustInput(cell, true);
    if (JSON.stringify(input) === JSON.stringify(cell.input)) return [];
    return [{ ...cell, id: `${cell.id}-refreshed-roll`, role: 'gear-sensitivity', band: null, input }];
  });
  assert.equal(primaryAndReference.filter(cell => cell.role === 'coverage').length, 465);
  assert.equal(primaryAndReference.filter(cell => cell.role === 'reference').length, 31);
  assert.equal(prep.length, 60);
  return { cells: [...primaryAndReference, ...prep, ...refreshed], describeCase, seedAt };
}

function slateRank(result, anchors = []) {
  const refGap = result.rows.slice(0, 2).reduce((n, row) => n + Math.abs(row.bandGapPp), 0);
  const prepGap = result.rows.slice(2).reduce((n, row) => n + Math.abs(row.bandGapPp), 0);
  const adjustment = result.enemies.reduce((n, enemy, index) => n + Math.abs(enemy.maxHp - currentSlate[index].maxHp)
    + Math.abs(enemy.armor - currentSlate[index].armor) * 4
    + Math.abs(enemy.damage - currentSlate[index].damage) * 6 + Math.abs(enemy.intervalMs - currentSlate[index].intervalMs) / 8, 0);
  const driftGap = anchors.reduce((n, rate, index) => n + Math.max(0, Math.abs(result.rows[index].rate - rate) - .05) * 100, 0);
  return [Number(refGap > 0 || prepGap > 0 || driftGap > 0), refGap + prepGap + driftGap, refGap + driftGap, adjustment];
}

function orderSlate(a, b, anchors) {
  const next = slateRank(b, anchors);
  return slateRank(a, anchors).reduce((result, value, i) => result || value - next[i], 0) || a.id.localeCompare(b.id);
}

function runWorkers(tasks, data, workerCount) {
  return Promise.all(Array.from({ length: workerCount }, (_, shard) => new Promise((ok, fail) => {
    const own = tasks.filter((_, i) => i % workerCount === shard);
    const worker = new Worker(new URL(import.meta.url), { workerData: { ...data, own } });
    worker.once('message', ok);
    worker.once('error', fail);
    worker.once('exit', code => { if (code) fail(new Error(`Worker ${shard} exited with code ${code}`)); });
  }))).then(values => values.flat());
}

async function main() {
  const [label, workerArg] = process.argv.slice(2);
  assert(['slate-held', 'slate-armor-held', 'slate-local-held', 'slate-evasion-held', 'slate-recovery-held', 'slate-recovery-retry',
    'fresh-1', 'fresh-2', 'starter-held', 'starter-fresh-1', 'starter-fresh-2'].includes(label),
  'Usage: class-coverage-normal.mjs <held-label|fresh-1|fresh-2|starter-held|starter-fresh-1|starter-fresh-2> [workers]');
  const workerCount = Number(workerArg ?? 8);
  assert(Number.isInteger(workerCount) && workerCount > 0 && workerCount <= 16);
  const held = label.startsWith('slate-');
  const out = resolve(evidence, label);
  mkdirSync(evidence, { recursive: true });
  mkdirSync(out);
  const sources = seal(out, held);
  const source = resolve(out, 'source');
  const { cells, describeCase, seedAt } = await buildCells(source);
  const starter = label.startsWith('starter-');
  const heldStarter = label === 'starter-held';
  const seedPrefix = held ? heldSeed : starter
    ? `slatewater-starter:2026-11-27:${label.slice('starter-'.length)}`
    : `class-normal:2026-11-27:${label}`;
  const count = held ? 64 : heldStarter ? 512 : 2000;
  const slateCells = cells.filter(cell => cell.key === 'slatewater-ford' && (
    cell.role === 'reference' || cell.role === 'entry-prep' && cell.classId === 'duelist'
      && ['none', 'summoner', 'ranger'].includes(cell.roleId)));
  assert.equal(slateCells.length, 5);
  const selectedStarterCases = slateCells.filter(cell => cell.role === 'entry-prep');
  let starterArmors;
  let selectedStarter;
  if (starter) {
    const { slatewaterStarterCandidates, withSlatewaterStarterArmor } = await import(pathToFileURL(resolve(source, starterBuilds)).href);
    if (heldStarter) {
      starterArmors = slatewaterStarterCandidates();
      assert.equal(starterArmors.length, 27);
      for (const armor of starterArmors) for (const cell of selectedStarterCases) {
        cells.push({ ...cell, id: `${cell.id}-armor-${armor.id}`, input: withSlatewaterStarterArmor(cell.input, armor.armor) });
      }
    } else {
      const result = JSON.parse(readFileSync(resolve(evidence, 'starter-held', 'results.json'), 'utf8'));
      selectedStarter = result.selected;
      for (const cell of selectedStarterCases) cell.input = withSlatewaterStarterArmor(cell.input, selectedStarter.armor);
    }
  }
  const selection = held ? slateCells : heldStarter ? cells.slice(-81) : cells;
  const recovery = label.startsWith('slate-recovery-');
  const candidates = recovery ? slateRecoveryGrid() : label === 'slate-evasion-held' ? slateEvasionGrid() : label === 'slate-local-held' ? slateLocalGrid()
    : held ? slateGrid(label === 'slate-armor-held') : undefined;
  const anchors = recovery ? slateCells.slice(0, 2).map(cell => ({ ...cell, input: { ...cell.input, pve: undefined } })) : [];
  const registration = {
    label, seedPrefix, count, sources, candidates, starterArmors, selectedStarter,
    finalistCount: held ? 24 : undefined, finalistAttempts: held ? 512 : undefined,
    anchors: anchors.map(describeCase),
    cells: selection.map(cell => ({ ...describeCase(cell), seedFirst: seedAt(cell, 0, seedPrefix), seedLast: seedAt(cell, count - 1, seedPrefix) })),
  };
  writeFileSync(resolve(out, 'registration.json'), json(registration), { flag: 'wx' });
  if (held) {
    const anchorRates = async attempts => anchors.length
      ? (await runWorkers(anchors, { source, seedPrefix, count: attempts, held: false }, 1)).map(row => row.rate) : [];
    const initialAnchors = await anchorRates(count);
    const first = (await runWorkers(candidates, { source, cells: slateCells, seedPrefix, count, held }, workerCount))
      .sort((a, b) => orderSlate(a, b, initialAnchors));
    const finalists = first.slice(0, 24).map(({ id, enemies, recovery: rate }) => ({ id, enemies, recovery: rate }));
    const allSlate = cells.filter(cell => cell.key === 'slatewater-ford' && ['reference', 'entry-prep'].includes(cell.role));
    writeFileSync(resolve(out, 'finalist-registration.json'), json({ finalists, seedPrefix, count: 512, cells: allSlate.map(describeCase) }), { flag: 'wx' });
    const finalistAnchors = await anchorRates(512);
    const extended = (await runWorkers(finalists, { source, cells: allSlate, seedPrefix, count: 512, held }, workerCount))
      .sort((a, b) => orderSlate(a, b, finalistAnchors));
    writeFileSync(resolve(out, 'results.json'), json({ first, extended, initialAnchors, finalistAnchors }), { flag: 'wx' });
    console.log(JSON.stringify(extended.slice(0, 3).map(row => ({ id: row.id, enemies: row.enemies, recovery: row.recovery,
      rank: slateRank(row, finalistAnchors),
      clears: row.rows.map(cell => [cell.id, cell.rate]) }))));
  } else if (heldStarter) {
    const result = await runWorkers(selection, { source, seedPrefix, count, held }, workerCount);
    const byId = new Map(result.map(row => [row.id, row]));
    const scored = starterArmors.map(armor => {
      const rows = selectedStarterCases.map(cell => byId.get(`${cell.id}-armor-${armor.id}`));
      return { ...armor, rows, minimum: Math.min(...rows.map(row => row.rate)),
        lower: Math.min(...rows.map(row => row.ci[0])) };
    });
    const costOrder = (a, b) => a.gold - b.gold || b.minimum - a.minimum;
    const selected = scored.filter(armor => armor.lower >= .65).sort(costOrder)[0]
      ?? scored.filter(armor => armor.minimum >= .65).sort(costOrder)[0]
      ?? scored.sort((a, b) => b.minimum - a.minimum || a.gold - b.gold)[0];
    writeFileSync(resolve(out, 'results.json'), json({ selected, scored }), { flag: 'wx' });
    console.log(JSON.stringify({ id: selected.id, items: selected.items, gold: selected.gold, minimum: selected.minimum,
      lower: selected.lower, rates: selected.rows.map(row => [row.id, row.rate]) }));
  } else {
    const result = await runWorkers(selection, { source, seedPrefix, count, held }, workerCount);
    const byId = new Map(result.map(row => [row.id, row]));
    assert.equal(byId.size, cells.length);
    const rows = cells.map(cell => byId.get(cell.id));
    const summary = {
      label, count, trials: count * rows.length, cells: rows.length,
      referencePointMisses: cells.filter(cell => cell.role === 'reference' && byId.get(cell.id).bandGapPp).length,
      referenceIntervalCrossings: cells.filter(cell => cell.role === 'reference' &&
        (byId.get(cell.id).ci[0] < cell.band[0] || byId.get(cell.id).ci[1] > cell.band[1])).length,
      preparationMisses: cells.filter(cell => cell.role === 'entry-prep' && byId.get(cell.id).rate < .65).length,
      timeouts: rows.reduce((n, row) => n + row.timeouts, 0),
      hash: hash(JSON.stringify(rows)),
    };
    writeFileSync(resolve(out, 'results.json'), json({ summary, rows }), { flag: 'wx' });
    console.log(JSON.stringify(summary));
  }
  for (const [file, before] of Object.entries(sources)) assert.equal(hash(readFileSync(resolve(source, file))), before);
}

if (isMainThread) await main();
else {
  const { own, source, cells, seedPrefix, count, held } = workerData;
  const { measureCell } = await import(pathToFileURL(resolve(source, coverage)).href);
  if (held) {
    const { overrideSlatewater } = await import(pathToFileURL(resolve(source, tuning)).href);
    parentPort.postMessage(own.map(candidate => {
      overrideSlatewater(candidate.enemies, candidate.recovery);
      return { ...candidate, rows: cells.map(cell => measureCell(cell, count, seedPrefix)) };
    }));
  } else {
    parentPort.postMessage(own.map(cell => measureCell(cell, count, seedPrefix)));
  }
}
