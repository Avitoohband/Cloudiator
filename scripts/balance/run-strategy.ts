// Offline strategy gate. Run with node scripts/balance/run-strategy.ts <fresh-evidence-directory>.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { finished } from 'node:stream/promises';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { isNewDungeonId } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { makeFighter, roundedDamage } from '../../supabase/functions/_shared/domain/combat.ts';
import { hiredRolesFor, monsterFighter, planDungeonRun, type DungeonRunInput, type DungeonRunPlan, type DungeonSeat } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { buildAt, loadTargets, sourceHashes, verifyDuel, verifyExpedition, type DungeonTarget } from './verify-v3.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const baseline = '4f49d5b';
const shared = 'supabase/functions/_shared';
const proposal = 'docs/balance/2026-11-16-2.0-proposal.json';
const report = 'docs/balance/2026-11-26-strategy-sim';
const spec = 'docs/superpowers/specs/2026-11-26-strategy-design.md';
const plan = 'docs/superpowers/plans/2026-11-26-strategy.md';
const samples = 2000;
const priorities = ['lowest-health', 'hardest-hitter', 'fastest-attacker'] as const;
type Priority = typeof priorities[number];
type Mode = Priority | 'mixed';
type Prep = { threshold: 0 | 25 | 40 | 60; doses: number; upgrade: 0 | 3; overLevel: boolean };
const unstocked: Prep = { threshold: 0, doses: 0, upgrade: 0, overLevel: false };
type Cell = { row: DungeonTarget; prep: Prep; tag: string; holdout: boolean; modes: readonly Mode[]; mandatory: boolean };
const sha = (bytes: string | Buffer | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const json = (path: string, value: unknown) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');

function git(args: string[]) {
  return execFileSync('git', ['-c', `safe.directory=${root.replaceAll('\\', '/').replace(/\/$/, '')}`, ...args],
    { cwd: root, windowsHide: true });
}

function pin(out: string) {
  const commit = git(['rev-parse', baseline]).toString().trim();
  const current = git(['rev-parse', 'HEAD']).toString().trim();
  if (current !== commit) throw new Error(`Run on ${baseline}; current HEAD is ${current}`);
  const files = git(['ls-tree', '-r', '--name-only', commit, `${shared}/domain`, `${shared}/contracts`])
    .toString().trim().split(/\r?\n/).filter(file => file.endsWith('.ts'));
  const baselineDirectory = resolve(out, 'baseline');
  const baselineHashes = Object.fromEntries(files.map(file => {
    const bytes = git(['show', `${commit}:${file}`]);
    const copy = resolve(baselineDirectory, file);
    mkdirSync(dirname(copy), { recursive: true });
    writeFileSync(copy, bytes);
    return [file, sha(bytes)];
  }));
  const candidateHashes = { ...sourceHashes(), [spec]: sha(readFileSync(resolve(root, spec))), [plan]: sha(readFileSync(resolve(root, plan))) };
  const manifest = { commit, node: process.version, baselineHashes, candidateHashes };
  json(resolve(out, 'source-manifest.json'), manifest);
  return { ...manifest, baselineDirectory };
}

function makeInput(row: DungeonTarget, prep: Prep): DungeonRunInput {
  const dungeon = CATALOG_V1.dungeons[row.id as keyof typeof CATALOG_V1.dungeons];
  const humans: DungeonSeat[] = row.classes.map((classId, seat) => {
    const level = prep.overLevel ? (dungeon.fullRewardsMaxLevel ?? dungeon.requiredLevel) + 1 : row.level;
    const build = buildAt(level, classId, 'sword', row.armor[seat]);
    const weapon = build.equipment.weapon!;
    return { seat: seat as 0 | 1 | 2, kind: 'human', gladiatorId: `party-${seat}`, activityId: `activity-${seat}`,
      name: classId, level, build: { ...build, stance: row.stances[seat], equipment: {
        ...build.equipment, weapon: prep.upgrade ? { ...weapon, upgrade: prep.upgrade } : weapon,
      } }, ...(prep.threshold && prep.doses ? { healthPotion: { belowPercent: prep.threshold, count: prep.doses } } : {}) };
  });
  const helpers: DungeonSeat[] = hiredRolesFor(row.stances).map((role, index) => ({
    seat: (humans.length + index) as 0 | 1 | 2, kind: 'hireling', role,
  }));
  return { kind: 'dungeon', runId: 'verify-dungeon', slotIndex: 1, startsAtMs: RULES_V3.clock.slotMs,
    rulesVersion: 'v3', dungeonId: dungeon.id, seats: [...humans, ...helpers] };
}

function withTargeting(input: DungeonRunInput, mode: Mode): DungeonRunInput {
  return { ...input, dungeonTargetingVersion: 1, seats: input.seats.map(seat => seat.kind === 'human'
    ? { ...seat, targetPriority: mode === 'mixed' ? priorities[(seat.seat + 1) % priorities.length] : mode }
    : seat) };
}

function metrics(result: DungeonRunPlan) {
  const roomClears = [0, 0, 0], roomEndHp = [0, 0, 0], damageBeforeFirstKill = [0, 0, 0];
  const firstKillMs: (number | null)[] = [null, null, null], firstTargets: string[][] = [[], [], []];
  let bossWon = 0, bossEntryHp = 0, durationMs = 0, attacks = 0, potions = 0, timeouts = 0;
  for (const fight of result.fights) {
    const { log, ordinal } = fight;
    const byId = new Map(log.participants.map((unit, i) => [unit.id, { unit, i }] as const));
    durationMs += log.durationMs;
    timeouts += Number(log.durationMs === RULES_V3.combat.maximumDurationMs);
    if (ordinal === 4) {
      bossWon = Number(fight.won);
      bossEntryHp = log.participants.reduce((sum, unit) => sum + (unit.side === 0 ? unit.initialHealth : 0), 0);
    } else {
      roomClears[ordinal - 1] = Number(fight.won);
      roomEndHp[ordinal - 1] = log.participants.reduce((sum, unit, i) => sum + (unit.side === 0 ? log.finalHp[i] : 0), 0);
    }
    const firstByHuman = new Set<string>();
    for (const event of log.events) {
      if (event.kind === 'potion') { potions++; continue; }
      if (event.kind !== 'attack') continue;
      attacks++;
      if (ordinal === 4) continue;
      const attacker = byId.get(event.attackerId)!.unit, defender = byId.get(event.defenderId)!.unit;
      if (attacker.role === 'gladiator' && !firstByHuman.has(attacker.id)) {
        firstTargets[ordinal - 1].push(`${attacker.id}:${defender.id}`);
        firstByHuman.add(attacker.id);
      }
      if (firstKillMs[ordinal - 1] === null) {
        if (defender.side === 0) damageBeforeFirstKill[ordinal - 1] += event.healthBefore - event.healthAfter;
        else if (event.healthBefore > 0 && event.healthAfter === 0) firstKillMs[ordinal - 1] = event.elapsedMs;
      }
    }
  }
  if (isNewDungeonId(result.dungeonId)) throw new Error('The v3 Strategy gate requires a retained dungeon');
  const reward = RULES_V3.dungeon.rewardsById[result.dungeonId];
  const seats = result.outcomes.map(outcome => ({ entered: outcome.entered, won: outcome.won, xp: outcome.rewards.xp,
    gold: outcome.rewards.money, loot: outcome.rewards.loot,
    salvage: outcome.rewards.loot.filter(item => item.catalogId === CATALOG_V1.salvage.id).reduce((sum, item) => sum + item.quantity, 0),
    gear: outcome.overLevel ? 0 : Number(outcome.success) * reward.chest.gearChance
      + outcome.won.filter(ordinal => ordinal < 4).length * reward.room.gearChance }));
  const sum = (key: 'xp' | 'gold' | 'salvage' | 'gear') => seats.reduce((total, seat) => total + seat[key], 0) / seats.length;
  return { bossWon, bossEntryHp, roomClears, roomEndHp, firstKillMs, firstTargets, damageBeforeFirstKill, durationMs, attacks, potions,
    timeouts, xp: sum('xp'), gold: sum('gold'), salvage: sum('salvage'), gear: sum('gear'), seats };
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
const quantile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.max(0, Math.ceil(values.length * p) - 1)];
function interval(values: number[]) {
  const delta = mean(values);
  const standardError = Math.sqrt(values.reduce((sum, value) => sum + (value - delta) ** 2, 0) / (values.length - 1) / values.length);
  return { delta, low95: delta - 1.959964 * standardError, high95: delta + 1.959964 * standardError };
}

type Metrics = ReturnType<typeof metrics>;
function compare(control: Metrics[], candidate: Metrics[]) {
  const pair = (read: (value: Metrics) => number) => interval(candidate.map((value, i) => read(value) - read(control[i])));
  const rewards = Object.fromEntries((['xp', 'gold', 'salvage', 'gear'] as const).map(key => {
    const before = mean(control.map(value => value[key])), after = mean(candidate.map(value => value[key]));
    return [key, { before, after, relativeDelta: before === 0 ? null : (after - before) / before, paired95: pair(value => value[key]) }];
  }));
  const before = mean(control.map(value => value.bossWon)), after = mean(candidate.map(value => value.bossWon));
  return { boss: { before, after, paired95: pair(value => value.bossWon) }, rewards,
    rooms: [...Array(3).keys()].map(i => ({
      room: i + 1, clear: pair(value => value.roomClears[i]),
      bottomDecileHp: [quantile(control.map(value => value.roomEndHp[i]), .1), quantile(candidate.map(value => value.roomEndHp[i]), .1)],
      incomingBeforeFirstKillP90: [quantile(control.map(value => value.damageBeforeFirstKill[i]), .9),
        quantile(candidate.map(value => value.damageBeforeFirstKill[i]), .9)],
      firstTargetsChanged: candidate.filter((value, n) => JSON.stringify(value.firstTargets[i]) !== JSON.stringify(control[n].firstTargets[i])).length,
      firstKillMs: [control, candidate].map(values => values.map(value => value.firstKillMs[i]).filter(value => value !== null))
        .map(values => values.length ? mean(values) : null),
    })),
    bossEntryHp: pair(value => value.bossEntryHp), durationMs: pair(value => value.durationMs), attacks: pair(value => value.attacks),
    potions: pair(value => value.potions), timeouts: [control, candidate].map(values => values.reduce((sum, value) => sum + value.timeouts, 0)),
  };
}

function openingGate(dungeons: DungeonTarget[]): Cell[] {
  const ids = ['troll-hall', 'raider-stronghold', 'wolf-den'];
  return ids.flatMap(id => ['light', 'medium', 'heavy'].flatMap(armor => [
    ['offensive', 'offensive', 'offensive'], ['balanced', 'balanced', 'balanced'],
    ['defensive', 'defensive', 'defensive'], ['balanced', 'offensive', 'defensive'],
  ].map(stances => {
    const row = dungeons.find(row => row.id === id && row.classes.length === 3
      && row.armor.every(value => value === armor) && row.stances.join() === stances.join());
    if (!row) throw new Error(`Missing reference cohort ${id}/${armor}/${stances}`);
    return { row, prep: unstocked, tag: 'reference', modes: ['hardest-hitter', 'fastest-attacker', 'mixed'], holdout: false, mandatory: true };
  })));
}

function prepGate(dungeons: DungeonTarget[]): Cell[] {
  const cells: Cell[] = [];
  for (const id of ['wolf-den', 'raider-stronghold', 'troll-hall']) for (const size of [1, 2, 3]) {
    const row = dungeons.find(row => row.id === id && row.classes.length === size
      && row.stances.every(stance => stance === 'balanced') && (size === 1 ? row.armor[0] === 'medium' : new Set(row.armor).size === size));
    if (!row) throw new Error(`Missing mixed preparation cohort ${id}/${size}`);
    for (const threshold of [0, 25, 40, 60] as const) for (const doses of [1, 4]) {
      cells.push({ row, prep: { threshold, doses, upgrade: doses === 4 ? 3 : 0, overLevel: doses === 4 }, tag: `prep-${threshold}-${doses}`,
        holdout: false, modes: ['hardest-hitter', 'fastest-attacker', 'mixed'], mandatory: false });
    }
  }
  return cells;
}

type Planner = typeof planDungeonRun;
async function runCell(cell: Cell, old: Planner, oldRules: typeof RULES_V3, out: string) {
  const input = makeInput(cell.row, cell.prep);
  const seedRoot = cell.row.firstSeed.slice(0, -1);
  const key = `${seedRoot}${cell.tag}${cell.holdout ? '-holdout' : ''}`;
  const plans = Object.fromEntries(cell.modes.map(mode => [mode, withTargeting(input, mode)])) as Partial<Record<Mode, DungeonRunInput>>;
  const defaultInput = withTargeting(input, 'lowest-health');
  const control: Metrics[] = [], effects = cell.modes.map(mode => ({ mode, values: [] as Metrics[] }));
  let parityFailures = 0, firstParityFailure: string | null = null, historicalFailures = 0;
  const raw = resolve(out, `${key}.jsonl`);
  const stream = createWriteStream(raw, { flags: 'wx' });
  for (let i = 0; i < samples; i++) {
    const seed = cell.holdout || cell.tag !== 'reference' ? `${key}-${i}` : `${seedRoot}${i}`;
    const legacy = old(input, seed, oldRules), legacyJson = JSON.stringify(legacy);
    const absent = planDungeonRun(input, seed, RULES_V3);
    const explicit = planDungeonRun(defaultInput, seed, RULES_V3);
    if (JSON.stringify(absent) !== legacyJson || JSON.stringify(explicit) !== legacyJson) {
      parityFailures++;
      firstParityFailure ??= seed;
    }
    const run = metrics(legacy);
    control.push(run);
    if (!cell.holdout && cell.tag === 'reference' && String(run.bossWon) !== cell.row.outcomes[i]) historicalFailures++;
    const rawEffects = effects.map(effect => {
      const result = metrics(planDungeonRun(plans[effect.mode]!, seed, RULES_V3));
      effect.values.push(result);
      return { mode: effect.mode, result };
    });
    if (!stream.write(JSON.stringify({ seed, logHash: sha(legacyJson), control: run, candidates: rawEffects }) + '\n')) {
      await new Promise<void>(done => stream.once('drain', done));
    }
  }
  stream.end();
  await finished(stream);
  const summarize = effects.map(effect => ({ mode: effect.mode, ...compare(control, effect.values),
    bossOutcomes: effect.values.map(value => value.bossWon).join('') }));
  const failures = summarize.flatMap(effect => {
    const issues: string[] = [];
    if (cell.mandatory && effect.mode !== 'mixed') {
      if (Math.abs(effect.boss.after - effect.boss.before) > .03 + 1e-12) issues.push(`${effect.mode}: boss clear drift exceeds 3 percentage points`);
      for (const [reward, delta] of Object.entries(effect.rewards)) {
        if (delta.relativeDelta === null ? delta.after !== 0 : Math.abs(delta.relativeDelta) > .05 + 1e-12) {
          issues.push(`${effect.mode}: ${reward} drift exceeds 5% relative`);
        }
      }
    }
    if (effect.timeouts[1]) issues.push(`${effect.mode}: ${effect.timeouts[1]} candidate duration limits`);
    return issues;
  });
  if (parityFailures) failures.push(`default byte parity: ${parityFailures} mismatches`);
  if (historicalFailures) failures.push(`historical v3 boss outcomes: ${historicalFailures} mismatches`);
  return { key, raw: relative(root, raw).replaceAll('\\', '/'), rawSha256: sha(readFileSync(raw)), samples, dungeon: input.dungeonId,
    classes: cell.row.classes, armor: cell.row.armor, stances: cell.row.stances, prep: cell.prep, holdout: cell.holdout,
    parityFailures, firstParityFailure, historicalFailures, defaultBossOutcomes: control.map(value => value.bossWon).join(''), candidates: summarize, failures };
}

type Result = Awaited<ReturnType<typeof runCell>>;
const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
function markdown(status: string, results: Result[], failures: string[], evidence: string, remaining: string[]) {
  return [
    '# Cloudiator 2.0 strategy balance gate', '', `**${status}**`, '',
    `V3 baseline \`${baseline}\`. Each row uses ${samples.toLocaleString('en-US')} fixed seeds, paired against an independently loaded copy of the checked-in v3 dungeon planner. Both the unstamped recipe and explicit Lowest health compared byte for byte against that copy, including replay events and settled loot in the plan.`, '',
    `Source and seed manifests and raw samples are in \`${evidence}\`. The JSON report records paired 95% intervals, exact win strings, room survival, bottom-decile remaining HP, upper-tail incoming damage before the first kill, and results for each measured cohort.`, '',
    '| Dungeon and cohort | Phase | Target priority | V3 boss clears | Candidate boss clears | Boss delta (pp) | XP | Gold | Salvage | Expected gear |', '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...results.flatMap(row => row.candidates.map(candidate => {
      const values = ['xp', 'gold', 'salvage', 'gear'].map(key => candidate.rewards[key].relativeDelta === null ? '—' : percent(candidate.rewards[key].relativeDelta!));
      return `| ${row.dungeon}, ${row.stances.join('/')}, ${row.armor.join('/')} | ${row.holdout ? 'Holdout' : 'Primary'} | ${candidate.mode} | ${percent(candidate.boss.before)} | ${percent(candidate.boss.after)} | ${((candidate.boss.after - candidate.boss.before) * 100).toFixed(2)} | ${values.join(' | ')} |`;
    })), '', `Exact default and historical parity mismatches recorded across ${results.length * samples} seed pairs: ${results.reduce((sum, row) => sum + row.parityFailures + row.historicalFailures, 0)}.`,
    '', '## Gate findings', '', ...failures.map(failure => `- ${failure}`), '', '## Remaining scope', '', ...remaining.map(note => `- ${note}`), '',
  ].join('\n');
}

async function main() {
  const out = resolve(root, process.argv[2] ?? '.superpowers/strategy-sim-evidence');
  const evidence = relative(root, out).replaceAll('\\', '/');
  if (!evidence || evidence.startsWith('..') || existsSync(out)) throw new Error('Supply a new evidence directory inside the worktree');
  mkdirSync(out, { recursive: true });
  const manifest = pin(out);
  const targets = loadTargets(JSON.parse(readFileSync(resolve(root, proposal), 'utf8')));
  const early = openingGate(targets.dungeons);
  const following: Cell[] = targets.dungeons.filter(row => !early.some(cell => cell.row === row))
    .map(row => ({ row, prep: unstocked, tag: 'reference', holdout: false, modes: ['hardest-hitter', 'fastest-attacker', 'mixed'], mandatory: true }));
  const sensitivity = prepGate(targets.dungeons);
  const registered = [...early, ...following, ...sensitivity];
  const bossShapes = Object.values(CATALOG_V1.dungeons).map(dungeon => {
    const recipe = RULES_V3.dungeon.bosses[dungeon.id];
    const boss = monsterFighter({ ...dungeon.major, damage: recipe.damage, intervalMs: recipe.intervalMs }, RULES_V3);
    const fractions = (['berserker', 'guardian', 'duelist'] as const).flatMap(classId => (['balanced', 'offensive', 'defensive'] as const).map(stance => {
      const fighter = makeFighter({ ...buildAt(dungeon.requiredLevel, classId), stance }, 'expedition', RULES_V3);
      return roundedDamage(boss, { ...fighter, armor: 0 }, RULES_V3, true) / fighter.maxHealth;
    }));
    return { dungeon: dungeon.id, maximumRawHitFraction: Math.max(...fractions) };
  });
  const register = { samples, main: 'Reference firstSeed with the final zero replaced by the index; prep variants append a prep tag.',
    holdout: 'Append reference-holdout- or prep-<threshold>-<doses>-holdout- before the zero-based index.',
    earlyStop: 'Stop after the first mandatory primary failure and its independent 2,000 seed confirmation. Do not change the approved selector or bands.',
    cells: registered.map(({ row, ...cell }) => ({ ...cell, dungeon: row.id, firstSeed: row.firstSeed, stances: row.stances, armor: row.armor, classes: row.classes })),
    tactical: ['Troll Hall room 2', 'Raider Stronghold room 2', 'Wolf Den room 3'],
    duelRows: targets.duels.length, expeditionRows: targets.expeditions.length };
  json(resolve(out, 'seed-manifest.json'), register);
  const oldRoot = resolve(manifest.baselineDirectory, shared, 'domain');
  const { planDungeonRun: old } = await import(pathToFileURL(resolve(oldRoot, 'dungeon.ts')).href) as { planDungeonRun: Planner };
  const { RULES_V3: oldRules } = await import(pathToFileURL(resolve(oldRoot, 'rules-v3.ts')).href) as { RULES_V3: typeof RULES_V3 };
  const results: Result[] = [];
  const unexecuted: string[] = [];
  const failures: string[] = [];
  for (const cell of registered) {
    const result = await runCell(cell, old, oldRules, out);
    results.push(result);
    console.log(result.key, JSON.stringify(result.failures));
    if (result.failures.length) {
      failures.push(...result.failures.map(failure => `${result.key}: ${failure}`));
      const holdout = await runCell({ ...cell, holdout: true }, old, oldRules, out);
      results.push(holdout);
      failures.push(...holdout.failures.map(failure => `${holdout.key}: ${failure}`));
      break;
    }
  }
  let duelChecks = 0, expeditionChecks = 0;
  if (failures.length) {
    unexecuted.push(`${registered.length - (results.length - 1)} remaining primary dungeon cells, tactical/preparation checks and the full original v3 arena/expedition verifier were stopped at the first failed hard gate.`);
    unexecuted.push('The battle-plan SQL, Edge wiring, editor, database and browser integration require a revised balance decision.');
  } else {
    for (const row of targets.duels) {
      const check = verifyDuel(row);
      duelChecks++;
      if (check.outcomes !== row.outcomes || check.timeouts) failures.push(`${row.firstSeed}: historical duel control`);
    }
    for (const row of targets.expeditions) {
      const check = verifyExpedition(row);
      expeditionChecks++;
      if (check.outcomes !== row.outcomes || check.timeouts) failures.push(`${row.firstSeed}: historical expedition control`);
    }
    for (const priority of priorities.slice(1)) {
      const improved = results.some(row => row.candidates.some(candidate => candidate.mode === priority && candidate.rooms.some(room => room.clear.low95 > 0)));
      if (!improved) failures.push(`${priority}: no confirmed room survival improvement in the coordinated fixed policy cells`);
    }
  }
  for (const { dungeon, maximumRawHitFraction } of bossShapes) {
    if (maximumRawHitFraction > .3 + 1e-12) failures.push(`${dungeon}: v3 boss raw hit exceeds 30% of entry HP`);
  }
  for (const [file, hash] of Object.entries(manifest.candidateHashes)) {
    if (sha(readFileSync(resolve(root, file))) !== hash) throw new Error(`Simulation code or input changed during run: ${file}`);
  }
  const status = failures.length ? 'BALANCE GATE BLOCKED' : 'PASS';
  const payload = { status, rulesVersion: RULES_V3.version, baseCommit: manifest.commit, evidence, sourceHashes: manifest.candidateHashes,
    register, completed: { dungeonCells: results.length, duelChecks, expeditionChecks }, bossShapes, results, failures, unexecuted };
  json(resolve(root, `${report}.json`), payload);
  writeFileSync(resolve(root, `${report}.md`), markdown(status, results, failures, evidence, unexecuted));
  console.log(status);
  process.exitCode = failures.length ? 1 : 0;
}

await main();
