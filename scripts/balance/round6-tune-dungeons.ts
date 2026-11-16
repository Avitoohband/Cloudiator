// Offline moderate-damage calibration. Screens are labeled; final evidence uses 2,000 fights per cell.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED, TODAY } from './proposal.ts';
import { dungeonScenarios, comparableProgressions, type DungeonScenario } from './round-four-dungeons.ts';
import { bossHitShape, measureSustainedDungeonScenario, summarizeBossLength, type SustainedDungeonRecipe } from './round-six-dungeons.ts';

const mode = process.argv[2] ?? 'boss', fights = Number(process.argv[3] ?? 100);
if (!Number.isSafeInteger(fights) || fights < 2 || fights % 2) throw new RangeError('Use an even fight count');
const paths = ['scripts/balance/round6-tune-dungeons.ts', 'scripts/balance/proposal.ts', 'scripts/balance/proposal-combat.ts',
  'scripts/balance/sims.ts', 'scripts/balance/round-four-dungeons.ts', 'scripts/balance/round-four-weapons.ts',
  'scripts/balance/round-five-weapons.ts', 'scripts/balance/round-six-dungeons.ts',
  ...readdirSync('supabase/functions/_shared/domain').filter(file => file.endsWith('.ts')).map(file => `supabase/functions/_shared/domain/${file}`)];
if (process.argv[4]) paths.push(process.argv[4]);
if (process.argv[5]) paths.push(process.argv[5]);
const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
const sourceHashes = Object.fromEntries(paths.map(path => [path, hash(path)]));
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b), m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2; };
const distance = (value: number, low: number, high: number) => Math.max(0, low - value, value - high);
const key = (row: DungeonScenario) => `${row.classes.join()}/${row.stances.join()}/${row.armor.join()}`;
const compact = (row: ReturnType<typeof measureSustainedDungeonScenario>) => ({ classes: row.classes, stances: row.stances, armor: row.armor, kit: row.kit,
  wins: row.wins, fights: row.fights, winRate: row.winRate, low95: row.low95, high95: row.high95, firstSeed: row.firstSeed, lastSeed: row.lastSeed,
  outcomes: row.outcomes, freshOutcomes: row.freshOutcomes, bossReached: row.bossReached, meanBossStartingHealth: row.meanBossStartingHealth,
  meanBossDurationMs: row.meanBossDurationMs, meanBossTurns: row.meanBossTurns, meanCombinedAttackAttempts: row.meanCombinedAttackAttempts,
  totalBossDurationMs: row.totalBossDurationMs, totalBossTurns: row.totalBossTurns, totalBossAttacks: row.totalBossAttacks,
  totalPartyAttacks: row.totalPartyAttacks, bossTimeouts: row.bossTimeouts, boss: row.boss });
type Cell = ReturnType<typeof compact>;
const summary = (cells: Cell[], before: Cell[]) => {
  const uniform = cells.filter(row => row.classes.length === 3 && row.kit !== 'mixed');
  const core = uniform.filter(row => new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive');
  const fullMedian = median(uniform.map(row => row.winRate)), coreMedian = median(core.map(row => row.winRate));
  const minimum = Math.min(...cells.map(row => row.winRate)), maximum = Math.max(...cells.map(row => row.winRate));
  const ratios = cells.map(row => { const old = before.find(other => key(other) === key(row))!;
    return Math.min(row.meanBossDurationMs / old.meanBossDurationMs, row.meanBossTurns / old.meanBossTurns); });
  const minimumLengthRatio = Math.min(...ratios), timeouts = cells.reduce((sum, row) => sum + row.bossTimeouts, 0);
  const length = summarizeBossLength(cells), oldLength = summarizeBossLength(before);
  const score = Math.max(0, 1 - minimumLengthRatio) * 10000 + (distance(fullMedian, .2, .3) + distance(coreMedian, .2, .3)) * 1000
    + (distance(minimum, .05, .6) + distance(maximum, .05, .6)) + Math.abs(fullMedian - .25) * .1 + timeouts / (cells.length * fights) * .001;
  return { fullMedian, coreMedian, minimum, maximum, minimumLengthRatio, length, oldLength, timeouts, score };
};
type Trial = ReturnType<typeof summary> & { dungeon: string; recipe: SustainedDungeonRecipe; cells: Cell[]; baseline: Cell[] };
const trials: Trial[] = [];
const coreScenarios = dungeonScenarios().filter(row => row.classes.length === 3 && row.kit !== 'mixed'
  && (new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive'));
if (mode === 'boss') {
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const baseline = coreScenarios.map(scenario => compact(measureSustainedDungeonScenario(dungeon, TODAY, scenario, fights, 'current')));
    const safeMaximum = Array.from({ length: 100 }, (_, n) => n + 1).filter(damage => bossHitShape(dungeon, { maxHp: dungeon.major.maxHp, damage }).noOneShotPass).at(-1)!;
    for (const damage of new Set([Math.round(dungeon.major.damage * .75), dungeon.major.damage, Math.min(safeMaximum, Math.round(dungeon.major.damage * 1.15)), safeMaximum])) {
      let low = 5 * Math.ceil(dungeon.major.maxHp / 5), high = 15000;
      const seen = new Set<number>();
      for (let iteration = 0; iteration < 11; iteration++) {
        const maxHp = 5 * Math.round((low + high) / 10);
        if (seen.has(maxHp)) break; seen.add(maxHp);
        const recipe = { maxHp, damage, helperMultiplier: .9, helperHealthMultiplier: 1.1, helperBuild: 'entry-balanced' as const };
        const cells = coreScenarios.map(scenario => compact(measureSustainedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
        const stats = summary(cells, baseline);
        trials.push({ dungeon: dungeon.id, recipe, cells, baseline, ...stats });
        if (stats.fullMedian > .25) low = maxHp + 5; else high = maxHp - 5;
      }
    }
    console.log(dungeon.id, JSON.stringify(trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).slice(0, 6).map(({ cells, baseline, ...row }) => row)));
  }
} else if (mode.startsWith('refine')) {
  const input = JSON.parse(readFileSync(process.argv[4], 'utf8')) as { trials: Trial[] };
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const scenarios = dungeonScenarios().filter(row => row.classes.length === 3);
    const baseline = scenarios.map(scenario => compact(measureSustainedDungeonScenario(dungeon, TODAY, scenario, fights, 'current')));
    const damages = new Set<number>();
    const choices = input.trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).filter(row => {
      if (damages.has(row.recipe.damage)) return false; damages.add(row.recipe.damage); return true;
    }).slice(0, 3);
    for (const choice of choices) for (const delta of (mode === 'refine' ? [-50, 0, 50] : [-15, 0, 15])) {
      const recipe = { ...choice.recipe, maxHp: Math.max(dungeon.major.maxHp, choice.recipe.maxHp + delta) };
      const cells = scenarios.map(scenario => compact(measureSustainedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
      trials.push({ dungeon: dungeon.id, recipe, cells, baseline, ...summary(cells, baseline) });
    }
    console.log(dungeon.id, JSON.stringify(trials.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).slice(0, 5).map(({ cells, baseline, ...row }) => row)));
  }
} else if (mode.startsWith('helpers')) {
  const input = JSON.parse(readFileSync(process.argv[4], 'utf8')) as { trials: Trial[] };
  const results = [];
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
    const preferredDamage = { 'wolf-den': 16, 'raider-stronghold': 20, 'troll-hall': 35 }[dungeon.id];
    for (const choice of input.trials.filter(row => row.dungeon === dungeon.id && row.minimumLengthRatio >= 1
      && (mode === 'helpers' || row.recipe.damage === preferredDamage)
      && row.fullMedian >= .2 && row.fullMedian <= .3 && row.coreMedian >= .2 && row.coreMedian <= .3).sort((a, b) => a.score - b.score).slice(0, ['helpers-tradeoff', 'helpers-armor', 'helpers-offensive'].includes(mode) ? 1 : 2)) {
      const settings: { health: number; damage: number; armor?: 'light' | 'medium' | 'heavy' }[] = mode === 'helpers' ? [{ health: .82, damage: .82 }, ...[1, 1.1].flatMap(health => [.75, .85, .9, .95].map(damage => ({ health, damage })))]
        : mode === 'helpers-offensive' ? (['light', 'medium'] as const).flatMap(armor => [.9, 1, 1.1].flatMap(health => [.9, 1, 1.1].map(damage => ({ health, damage, armor }))))
        : mode === 'helpers-armor' ? (['medium', 'heavy'] as const).flatMap(armor => [.55, .7, .85].flatMap(health => [.8, 1, 1.2].map(damage => ({ health, damage, armor }))))
        : mode === 'helpers-tradeoff' ? [.7, .8, .9, 1].flatMap(health => [1.2, 1.4, 1.6, 1.8].map(damage => ({ health, damage })))
        : [1.15, 1.2, 1.25].flatMap(health => [.95, 1, 1.05].map(damage => ({ health, damage })));
      for (const setting of settings) {
        const recipe = { ...choice.recipe, helperMultiplier: setting.damage, helperHealthMultiplier: setting.health,
          ...('armor' in setting ? { helperArmor: setting.armor } : {}), ...(mode === 'helpers-offensive' ? { helperStance: 'offensive' as const } : {}) };
        const cells = dungeonScenarios().map(scenario => scenario.classes.length === 3 ? choice.cells.find(row => key(row) === key(scenario))!
          : compact(measureSustainedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
        const solo = median(cells.filter(row => row.classes.length === 1).map(row => row.winRate));
        const transitions = comparableProgressions(cells).map(({ before, after }) => after.winRate - before.winRate);
        const worst = Math.min(...transitions), failed = transitions.filter(delta => delta < -.03 - 1e-12).length;
        const score = Math.max(0, -.03 - worst) * 1000 + distance(solo, .05, .2) * 100 + distance(solo, .1, .2) + choice.score * .01;
        results.push({ dungeon: dungeon.id, recipe, solo, worst, failed, score, full: { median: choice.fullMedian, core: choice.coreMedian,
          min: choice.minimum, max: choice.maximum, minimumLengthRatio: choice.minimumLengthRatio }, cells });
      }
    }
    console.log(dungeon.id, JSON.stringify(results.filter(row => row.dungeon === dungeon.id).sort((a, b) => a.score - b.score).slice(0, 6).map(({ cells, ...row }) => row)));
  }
  for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
  writeFileSync(`.superpowers/balance-round6-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, results }, null, 2));
  process.exit(0);
} else if (mode.startsWith('confirm')) {
  const input = JSON.parse(readFileSync(process.argv[4], 'utf8')) as Record<string, SustainedDungeonRecipe[]>;
  const cache = process.argv[5] ? JSON.parse(readFileSync(process.argv[5], 'utf8')) as { fights: number; results: Trial[] } : undefined;
  if (cache && cache.fights !== fights) throw new Error('Cached evidence must have the requested fight count');
  const results = [];
  for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const recipe of input[dungeon.id]) {
    // Helpers cannot affect full-human rows; TODAY is independent of every candidate helper setting.
    // Reuse only exact boss/seed/count matches, and hash the complete input before sampling.
    const cached = cache?.results.find(row => row.dungeon === dungeon.id && row.recipe.maxHp === recipe.maxHp && row.recipe.damage === recipe.damage);
    if (cache && !cached) throw new Error('No exact boss cache match');
    const cells = dungeonScenarios().map(scenario => scenario.classes.length === 3 && cached ? cached.cells.find(row => key(row) === key(scenario))!
      : compact(measureSustainedDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', recipe)));
    const baseline = cached?.baseline ?? dungeonScenarios().map(scenario => compact(measureSustainedDungeonScenario(dungeon, TODAY, scenario, fights, 'current')));
    const full = summary(cells.filter(row => row.classes.length === 3), baseline.filter(row => row.classes.length === 3));
    const compositionLengths = [1, 2, 3].map(humans => ({ humans,
      today: summarizeBossLength(baseline.filter(row => row.classes.length === humans && row.kit !== 'mixed')),
      proposed: summarizeBossLength(cells.filter(row => row.classes.length === humans && row.kit !== 'mixed')) }));
    const transitions = comparableProgressions(cells).map(({ before, after }) => ({ before: { key: key(before), rate: before.winRate }, after: { key: key(after), rate: after.winRate }, delta: after.winRate - before.winRate }));
    const result = { dungeon: dungeon.id, recipe, full, solo: median(cells.filter(row => row.classes.length === 1).map(row => row.winRate)),
      worst: Math.min(...transitions.map(row => row.delta)), failed: transitions.filter(row => row.delta < -.03 - 1e-12).length,
      shape: bossHitShape(dungeon, recipe), compositionLengths, cells, baseline, transitions };
    results.push(result);
    const { cells: omitted, baseline: original, transitions: edges, ...stats } = result;
    console.log(JSON.stringify({ ...stats, worstExamples: [...transitions].sort((a, b) => a.delta - b.delta).slice(0, 3) }));
  }
  for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
  writeFileSync(`.superpowers/balance-round6-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, results }, null, 2));
  process.exit(0);
} else throw new RangeError('Use boss, refine, helpers or confirm mode');
for (const [path, before] of Object.entries(sourceHashes)) if (hash(path) !== before) throw new Error(`Changed input ${path}`);
writeFileSync(`.superpowers/balance-round6-${mode}-${fights}.json`, JSON.stringify({ mode, fights, sourceHashes, trials }, null, 2));
