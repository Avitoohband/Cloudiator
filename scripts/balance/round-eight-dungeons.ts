// Offline recipes only. The boss curve and seed labels are retained from round 7.
import type { Dungeon, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { comparableProgressions, type DungeonScenario } from './round-four-dungeons.ts';
import { ARMOR_DUNGEONS, PROPOSED, measureArmorDungeonScenario } from './round-seven-dungeons.ts';
import { wilson } from './sims.ts';
export type HelperRecipe = { kit: 'light' | 'medium' | 'heavy'; stance: Stance | 'role'; damageFactor: number; healthFactor: number };
export type HelperTrial = { recipe: HelperRecipe; soloMedian: number; pairMedian: number; fullMedian: number; requiredMedian: number;
  worstReplacement: number; replacementComparisons: number; bossTimeouts: number };
// Only confirmed passing recipes. Null deliberately prevents downstream v3 from consuming a failed candidate.
// The prescribed search failed in Raider/Troll: Task2 and release adoption are blocked.
export const ROUND8_HELPERS: Record<Dungeon['id'], HelperRecipe | null> = {
  'wolf-den': { kit: 'medium', stance: 'offensive', damageFactor: 1.12, healthFactor: .99 },
  'raider-stronghold': null,
  'troll-hall': null,
};
export function measureRound8Scenario(dungeon: Dungeon, scenario: DungeonScenario, fights: number,
  helpers: HelperRecipe | null = ROUND8_HELPERS[dungeon.id]): ReturnType<typeof measureArmorDungeonScenario> {
  if (helpers === null) throw new Error(`No accepted round 8 helper recipe for ${dungeon.id}; use an explicit trial recipe for analysis`);
  return measureArmorDungeonScenario(dungeon, PROPOSED, scenario, fights, 'tuned', { ...ARMOR_DUNGEONS[dungeon.id],
    helperArmor: helpers.kit, helperStance: helpers.stance === 'role' ? undefined : helpers.stance,
    helperBuild: 'entry-balanced', helperMultiplier: helpers.damageFactor, helperHealthMultiplier: helpers.healthFactor });
}
export function selectHelperSetting(rows: readonly HelperTrial[]): HelperTrial | null {
  return rows.filter(row => [row.soloMedian, row.pairMedian, row.fullMedian, row.requiredMedian, row.worstReplacement].every(Number.isFinite)
    && row.soloMedian >= .08 && row.soloMedian <= .12 && row.fullMedian >= .2 && row.fullMedian <= .3
    && row.requiredMedian >= .2 && row.requiredMedian <= .3 && row.worstReplacement >= -.03 - 1e-12
    && row.replacementComparisons === 486 && row.bossTimeouts === 0)
    .sort((a, b) => Math.abs(a.soloMedian - .1) - Math.abs(b.soloMedian - .1)
      || a.recipe.damageFactor - b.recipe.damageFactor || a.recipe.healthFactor - b.recipe.healthFactor)[0] ?? null;
}

type SummaryCell = DungeonScenario & { wins: number; fights: number; winRate: number; bossTimeouts: number; freshBossTimeouts: number };
export function summarizeHelperCells(cells: readonly SummaryCell[], recipe: HelperRecipe) {
  const median = (values: number[]) => {
    if (!values.length) throw new RangeError('Cannot take an empty median');
    const sorted = [...values].sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  const uniform = cells.filter(row => row.kit !== 'mixed');
  // z=4 component Wilson bounds, as in round 7: Bonferroni covers up to729 cells at >95%.
  const group = (name: string, rows: readonly SummaryCell[]) => ({ name, count: rows.length,
    median: median(rows.map(row => row.winRate)), low95: median(rows.map(row => wilson(row.wins, row.fights, 4)[0])),
    high95: median(rows.map(row => wilson(row.wins, row.fights, 4)[1])),
    minimum: Math.min(...rows.map(row => row.winRate)), maximum: Math.max(...rows.map(row => row.winRate)) });
  const groups = [group('solo', uniform.filter(row => row.classes.length === 1)), group('pair', uniform.filter(row => row.classes.length === 2)),
    group('full-expanded', uniform.filter(row => row.classes.length === 3)),
    group('full-required', uniform.filter(row => row.classes.length === 3 && (new Set(row.stances).size === 1 || row.stances.join() === 'balanced,offensive,defensive')))];
  const replacements = comparableProgressions(cells).map(({ before, after }) => ({ before: { classes: before.classes, stances: before.stances, armor: before.armor, rate: before.winRate },
    after: { classes: after.classes, stances: after.stances, armor: after.armor, rate: after.winRate }, delta: after.winRate - before.winRate }));
  const sorted = [...replacements].sort((a, b) => a.delta - b.delta);
  return { recipe, soloMedian: groups[0].median, pairMedian: groups[1].median, fullMedian: groups[2].median, requiredMedian: groups[3].median,
    groups, replacementComparisons: replacements.length, worstReplacement: sorted[0]?.delta ?? NaN,
    failedReplacements: replacements.filter(row => row.delta < -.03 - 1e-12).length, worstExamples: sorted.slice(0, 5),
    bossTimeouts: cells.reduce((sum, row) => sum + row.bossTimeouts + row.freshBossTimeouts, 0) };
}
