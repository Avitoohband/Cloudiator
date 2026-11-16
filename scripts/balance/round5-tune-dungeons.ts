// Offline fixed-boss calibration. Small screens are labeled; final evidence uses 2,000 fights.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED } from './proposal.ts';
import { dungeonScenarios, comparableProgressions } from './round-four-dungeons.ts';
import { measureFixedDungeonScenario, type FixedDungeonRecipe } from './round-five-dungeons.ts';

const mode = process.argv[2] ?? 'boss';
const fights = Number(process.argv[3] ?? 100);
if (!Number.isSafeInteger(fights) || fights < 2 || fights % 2) throw new RangeError('Use an even fight count');
const paths = ['scripts/balance/round5-tune-dungeons.ts', 'scripts/balance/proposal.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/sims.ts', 'scripts/balance/round-four-weapons.ts', 'scripts/balance/round-four-dungeons.ts', 'scripts/balance/round-five-dungeons.ts',
  'scripts/balance/round-five-weapons.ts',
  ...readdirSync('supabase/functions/_shared/domain').filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/domain/${file}`)];
if (process.argv[4]) paths.push(process.argv[4]);
if (process.argv[5]) paths.push(process.argv[5]);
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(paths.map(path => [path, hash(path)]));
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b), m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2; };
const distance = (value: number, low: number, high: number) => Math.max(0, low - value, value - high);
const summarize = (rows: { winRate: number }[]) => {
  const med = median(rows.map(row => row.winRate)), min = Math.min(...rows.map(row => row.winRate)), max = Math.max(...rows.map(row => row.winRate));
  const misses = [distance(med, .2, .3), distance(min, .05, .6), distance(max, .05, .6)];
  return { median: med, minimum: min, maximum: max, score: Math.max(...misses) * 10 + misses.reduce((a, b) => a + b, 0) + Math.abs(med - .25) * .01 };
};
const compact = (row: ReturnType<typeof measureFixedDungeonScenario>) => ({ classes: row.classes, stances: row.stances, armor: row.armor,
  kit: row.kit, wins: row.wins, fights: row.fights, winRate: row.winRate, low95: row.low95, high95: row.high95, firstSeed: row.firstSeed,
  lastSeed: row.lastSeed, outcomes: row.outcomes, freshOutcomes: row.freshOutcomes, bossReached: row.bossReached,
  meanBossStartingHealth: row.meanBossStartingHealth, boss: row.boss });
const core = dungeonScenarios().filter(row => row.classes.length === 3 && row.kit !== 'mixed'
  && (new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive'));
type BossTrial = { dungeon: string; recipe: FixedDungeonRecipe; median: number; minimum: number; maximum: number; score: number;
  cells: ReturnType<typeof compact>[] };
const trials: BossTrial[] = [];
if (mode === 'boss' || mode === 'burst') {
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    for (const damage of (mode === 'burst' ? [350, 400, 450, 500, 550, 600, 650, 700, 800, 1000] : [8, 12, 16, 20, 25, 32, 40, 50, 65, 80, 110, 150, 220, 320])) {
      let low = 5, high = 8000;
      const seen = new Set<number>();
      for (let iteration = 0; iteration < 10; iteration++) {
        const maxHp = 5 * Math.round((low + high) / 10);
        if (seen.has(maxHp)) break;
        seen.add(maxHp);
        const recipe = { maxHp, damage, helperMultiplier: 1 };
        const cells = core.map(scenario => compact(measureFixedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
        const summary = summarize(cells);
        trials.push({ dungeon: dungeon.id, recipe, ...summary, cells });
        if (summary.median > .25) low = maxHp + 5; else high = maxHp - 5;
      }
    }
    console.log(dungeon.id, JSON.stringify(trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).slice(0, 6).map(({ cells, ...row }) => row)));
  }
} else if (mode === 'refine') {
  const input = JSON.parse(readFileSync(process.argv[4], 'utf8')) as { trials: BossTrial[] };
  if (process.argv[5]) input.trials.push(...(JSON.parse(readFileSync(process.argv[5], 'utf8')) as { trials: BossTrial[] }).trials);
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const damages = new Set<number>();
    const selected = input.trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).filter(row => {
      if (damages.has(row.recipe.damage)) return false; damages.add(row.recipe.damage); return true;
    }).slice(0, 6);
    const seen = new Set<string>();
    for (const selection of selected) for (const delta of (selection.recipe.maxHp < 300 ? [-10, 0, 10] : [-25, 0, 25])) {
      const recipe = { ...selection.recipe, maxHp: Math.max(5, selection.recipe.maxHp + delta) };
      const key = `${recipe.maxHp}/${recipe.damage}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const cells = dungeonScenarios().filter(row => row.classes.length === 3).map(scenario =>
        compact(measureFixedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
      const summary = summarize(cells.filter(row => row.kit !== 'mixed'));
      const rangePenalty = Math.max(0, .05 - Math.min(...cells.map(row => row.winRate)), Math.max(...cells.map(row => row.winRate)) - .6);
      trials.push({ dungeon: dungeon.id, recipe, ...summary, score: summary.score + rangePenalty * 11, cells });
    }
    console.log(dungeon.id, JSON.stringify(trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).slice(0, 6).map(({ cells, ...row }) => row)));
  }
} else if (mode === 'helpers') {
  const input = JSON.parse(readFileSync(process.argv[4], 'utf8')) as { trials: BossTrial[] };
  const results = [];
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const safety = (row: BossTrial) => row.score + Math.max(0, .08 - row.minimum, row.maximum - .55) * .1 + row.recipe.damage * .0000001;
    const damages = new Set<number>();
    const selected = input.trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => safety(a) - safety(b)).filter(row => {
      if (damages.has(row.recipe.damage)) return false; damages.add(row.recipe.damage); return true;
    }).slice(0, 2);
    for (const selection of selected) {
      for (const helperBuild of ['stock', 'entry-balanced'] as const) for (const helperMultiplier of [.7, .8, .9, 1, 1.1, 1.2, 1.3]) {
        const recipe = { ...selection.recipe, helperBuild, helperMultiplier };
        const rows = dungeonScenarios().map(scenario => scenario.classes.length === 3
          ? selection.cells.find(cell => cell.classes.join() === scenario.classes.join() && cell.stances.join() === scenario.stances.join() && cell.armor.join() === scenario.armor.join())!
          : compact(measureFixedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
        const solo = median(rows.filter(row => row.classes.length === 1).map(row => row.winRate));
        const progressions = comparableProgressions(rows).map(({ before, after }) => after.winRate - before.winRate);
        const worst = Math.min(...progressions), failed = progressions.filter(delta => delta < -.03 - 1e-12).length;
        const misses = [distance(solo, .1, .2), Math.max(0, -.03 - worst)];
        results.push({ dungeon: dungeon.id, recipe, full: summarize(rows.filter(row => row.classes.length === 3 && row.kit !== 'mixed')),
          solo, worst, failed, score: Math.max(...misses) * 10 + misses.reduce((a, b) => a + b, 0), cells: rows });
      }
    }
    console.log(dungeon.id, JSON.stringify(results.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).slice(0, 5).map(({ cells, ...row }) => row)));
  }
  for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
  writeFileSync(`.superpowers/balance-round5-dungeon-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, results }, null, 2));
  process.exit(0);
} else if (mode.startsWith('confirm')) {
  const input = JSON.parse(readFileSync(process.argv[4], 'utf8')) as Record<string, FixedDungeonRecipe[]>;
  const results = [];
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const recipe of input[dungeon.id]) {
    const cells = dungeonScenarios().map(scenario => compact(measureFixedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
    const groups = [1, 2, 3].map(humans => ({ humans, ...summarize(cells.filter(row => row.classes.length === humans && row.kit !== 'mixed')) }));
    const transitions = comparableProgressions(cells).map(({ before, after }) => ({
      before: { classes: before.classes, stances: before.stances, armor: before.armor, winRate: before.winRate },
      after: { classes: after.classes, stances: after.stances, armor: after.armor, winRate: after.winRate },
      delta: after.winRate - before.winRate }));
    const result = { dungeon: dungeon.id, recipe, groups, coreMedian: median(cells.filter(row => row.classes.length === 3 && row.kit !== 'mixed'
      && (new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive')).map(row => row.winRate)),
      allThreeMinimum: Math.min(...cells.filter(row => row.classes.length === 3).map(row => row.winRate)),
      allThreeMaximum: Math.max(...cells.filter(row => row.classes.length === 3).map(row => row.winRate)),
      worst: Math.min(...transitions.map(row => row.delta)), failed: transitions.filter(row => row.delta < -.03 - 1e-12).length, cells, transitions };
    results.push(result);
    const { cells: omitted, transitions: edges, ...summary } = result;
    console.log(JSON.stringify({ ...summary, worstExamples: [...transitions].sort((a, b) => a.delta - b.delta).slice(0, 3) }));
  }
  for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
  writeFileSync(`.superpowers/balance-round5-dungeon-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, results }, null, 2));
  process.exit(0);
} else throw new RangeError('Use boss, burst, refine, helpers or confirm mode');
for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
writeFileSync(`.superpowers/balance-round5-dungeon-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, trials }, null, 2));
