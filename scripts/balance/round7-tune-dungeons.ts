// Offline armor-only calibration. Small screens are labeled; acceptance uses 2,000 seeded fights.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED, TODAY } from './proposal.ts';
import { dungeonScenarios, comparableProgressions } from './round-four-dungeons.ts';
import { ARMOR_DUNGEONS, armorBoss, measureArmorDungeonScenario, type ArmorBossRecipe, type ArmorKnot } from './round-seven-dungeons.ts';
import { bossHitShape, summarizeBossLength } from './round-six-dungeons.ts';

const mode = process.argv[2] ?? 'knots', fights = Number(process.argv[3] ?? 100);
if (!Number.isSafeInteger(fights) || fights < 2 || fights % 2) throw new RangeError('Use an even fight count');
const inputPath = process.argv[4];
const paths = ['scripts/balance/round7-tune-dungeons.ts', 'scripts/balance/round-seven-dungeons.ts',
  'scripts/balance/round-six-dungeons.ts', 'scripts/balance/proposal.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/round-four-dungeons.ts', 'scripts/balance/sims.ts',
  ...readdirSync('supabase/functions/_shared/domain').filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/domain/${file}`),
  ...(inputPath ? [inputPath] : [])];
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(paths.map(path => [path, hash(path)]));
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b), m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2; };
const distance = (x: number, lo: number, hi: number) => Math.max(0, lo - x, x - hi);
const compact = (row: ReturnType<typeof measureArmorDungeonScenario>) => ({ classes: row.classes, stances: row.stances, armor: row.armor, kit: row.kit,
  averageEntryArmor: row.averageEntryArmor, entryArmorValues: row.entryArmorValues,
  wins: row.wins, fights: row.fights, winRate: row.winRate, low95: row.low95, high95: row.high95, firstSeed: row.firstSeed, lastSeed: row.lastSeed,
  outcomes: row.outcomes, freshOutcomes: row.freshOutcomes, boss: row.boss, bossReached: row.bossReached, bossTimeouts: row.bossTimeouts,
  meanBossDurationMs: row.meanBossDurationMs, meanBossTurns: row.meanBossTurns,
  totalBossDurationMs: row.totalBossDurationMs, totalBossTurns: row.totalBossTurns, totalBossAttacks: row.totalBossAttacks, totalPartyAttacks: row.totalPartyAttacks });
type Cell = ReturnType<typeof compact>;
const summary = (cells: Cell[]) => {
  const minimum = Math.min(...cells.map(row => row.winRate)), maximum = Math.max(...cells.map(row => row.winRate));
  const mid = median(cells.map(row => row.winRate)), spread = maximum - minimum;
  const score = (distance(minimum, .10, .60) + distance(maximum, .10, .60)) * 100
    + distance(mid, .2, .3) * 10 + spread + Math.abs(mid - .25) * .1;
  return { minimum, maximum, median: mid, spread, score };
};
type KnotTrial = { dungeon: string; kit: 'light' | 'medium' | 'heavy' | 'mixed'; at: number; health: number; cells: Cell[] } & ReturnType<typeof summary>;
const finish = (data: unknown) => {
  for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
  writeFileSync(`.superpowers/balance-round7-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, ...data as object }, null, 2));
};
const scenarios = dungeonScenarios();
if (mode === 'heavy-grid') {
  const data = JSON.parse(readFileSync(inputPath, 'utf8')) as { fights: number; results: { recipe: ArmorBossRecipe; cells: Cell[]; baseline: Cell[] }[] };
  if (data.fights !== fights) throw new Error('Cache must have the same fight count');
  const old = data.results[0], dungeon = CATALOG_V1.dungeons['troll-hall'], results = [];
  for (const health of [2930, 2935, 2940, 2945, 2950]) {
    const recipe = { ...old.recipe, armorHealth: old.recipe.armorHealth.map(([armor, hp]) => [armor, armor === 28 ? health : hp] as ArmorKnot) };
    const cells = old.cells.map(row => {
      const scenario = scenarios.find(s => s.classes.join() === row.classes.join() && s.stances.join() === row.stances.join() && s.armor.join() === row.armor.join())!;
      if (row.classes.length === 3 && row.kit === 'heavy') return compact(measureArmorDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe));
      if (JSON.stringify(armorBoss(dungeon, row.averageEntryArmor, recipe)) !== JSON.stringify(row.boss)) throw new Error('A cached non-heavy boss changed');
      return row;
    });
    const uniform = cells.filter(row => row.classes.length === 3 && row.kit !== 'mixed');
    const core = uniform.filter(row => new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive');
    const deltas = comparableProgressions(cells).map(({ before, after }) => after.winRate - before.winRate);
    const stats = { dungeon: dungeon.id, recipe, full: summary(cells.filter(row => row.classes.length === 3)), uniformMedian: median(uniform.map(row => row.winRate)),
      coreMedian: median(core.map(row => row.winRate)), worst: Math.min(...deltas), failed: deltas.filter(x => x < -.03 - 1e-12).length };
    results.push({ ...stats, cells, baseline: old.baseline }); console.log(JSON.stringify(stats));
  }
  finish({ results });
} else if (mode === 'same-armor') {
  const dungeon = CATALOG_V1.dungeons['troll-hall'], recipe = ARMOR_DUNGEONS[dungeon.id];
  const group = scenarios.filter(row => row.kit === 'light');
  const results = [];
  for (const damage of [20, 25, 30, 35]) for (const factor of [.9, 1, 1.1, 1.2]) {
    const health = 5 * Math.round(1745 * 35 / damage * factor / 5);
    const trial = { ...recipe, damage, armorHealth: [[0, health], [35, health]] as ArmorKnot[] };
    const cells = group.map(scenario => compact(measureArmorDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', trial)));
    const changes = comparableProgressions(cells).map(({ before, after }) => after.winRate - before.winRate);
    const stats = { damage, health, full: summary(cells.filter(row => row.classes.length === 3)), worst: Math.min(...changes),
      failed: changes.filter(x => x < -.03 - 1e-12).length };
    results.push({ ...stats, cells }); console.log(JSON.stringify(stats));
  }
  finish({ results });
} else if (mode === 'knots' || mode === 'refine') {
  const previous = inputPath ? JSON.parse(readFileSync(inputPath, 'utf8')) as { selected: Record<string, ArmorBossRecipe> } : undefined;
  const trials: KnotTrial[] = [], selected: Record<string, ArmorBossRecipe> = {};
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const base = previous?.selected[dungeon.id] ?? ARMOR_DUNGEONS[dungeon.id], knots: ArmorKnot[] = [];
    for (const kit of ['light', 'medium', 'mixed', 'heavy'] as const) {
      const group = scenarios.filter(row => row.classes.length === 3 && row.kit === kit);
      const at = measureArmorDungeonScenario(dungeon, PROPOSED, group[0], 2, 'tuned', base).averageEntryArmor;
      const seen = new Set<number>(), candidates: KnotTrial[] = [];
      let low = Math.ceil(dungeon.major.maxHp / 5) * 5, high = 12000;
      const evaluate = (health: number) => {
        const recipe = { ...base, armorHealth: [[0, health], [35, health]] as ArmorKnot[] };
        const cells = group.map(scenario => compact(measureArmorDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
        const row = { dungeon: dungeon.id, kit, at, health, cells, ...summary(cells) };
        trials.push(row); candidates.push(row); return row;
      };
      if (mode === 'refine') {
        const health = base.armorHealth.find(([armor]) => Math.abs(armor - at) < 1e-8)![1];
        for (const delta of [-60, -30, -15, 0, 15, 30, 60]) evaluate(Math.max(low, health + delta));
      } else for (let n = 0; n < 11; n++) {
        const health = 5 * Math.round((low + high) / 10);
        if (seen.has(health)) break; seen.add(health);
        const row = evaluate(health);
        if (row.median > .25) low = health + 5; else high = health - 5;
      }
      const choice = candidates.sort((a, b) => a.score - b.score)[0];
      knots.push([at, choice.health]);
      console.log(JSON.stringify({ dungeon: dungeon.id, kit, at, health: choice.health, ...summary(choice.cells) }));
    }
    selected[dungeon.id] = { ...base, armorHealth: knots.sort((a, b) => a[0] - b[0]) };
  }
  finish({ trials, selected });
} else if (mode.startsWith('confirm')) {
  const input = JSON.parse(readFileSync(inputPath, 'utf8')) as { selected: Record<string, ArmorBossRecipe> };
  const results = [];
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const recipe = input.selected[dungeon.id];
    if (!recipe) continue;
    const cells = scenarios.map(scenario => compact(measureArmorDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
    const baseline = scenarios.map(scenario => compact(measureArmorDungeonScenario(dungeon, TODAY, scenario, fights, 'current', recipe)));
    const full = cells.filter(row => row.classes.length === 3), uniform = full.filter(row => row.kit !== 'mixed');
    const core = uniform.filter(row => new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive');
    const transitions = comparableProgressions(cells).map(({ before, after }) => ({ before, after, delta: after.winRate - before.winRate }));
    const worst = [...transitions].sort((a, b) => a.delta - b.delta)[0];
    const length = [1, 2, 3].map(humans => ({ humans, today: summarizeBossLength(baseline.filter(row => row.classes.length === humans && row.kit !== 'mixed')),
      proposed: summarizeBossLength(cells.filter(row => row.classes.length === humans && row.kit !== 'mixed')) }));
    const result = { dungeon: dungeon.id, recipe, full: summary(full), uniformMedian: median(uniform.map(row => row.winRate)), coreMedian: median(core.map(row => row.winRate)),
      solo: median(cells.filter(row => row.classes.length === 1).map(row => row.winRate)),
      worst: worst.delta, failed: transitions.filter(row => row.delta < -.03 - 1e-12).length, length,
      shape: bossHitShape(dungeon, full[0].boss), cells, baseline,
      worstExamples: [...transitions].sort((a, b) => a.delta - b.delta).slice(0, 3).map(({ before, after, delta }) => ({ before: { classes: before.classes, stances: before.stances, armor: before.armor, rate: before.winRate },
        after: { classes: after.classes, stances: after.stances, armor: after.armor, rate: after.winRate }, delta })) };
    results.push(result);
    const { cells: omit, baseline: old, ...stats } = result;
    console.log(JSON.stringify(stats));
  }
  finish({ results, selected: input.selected });
} else throw new Error('Use knots, refine or confirm mode');
