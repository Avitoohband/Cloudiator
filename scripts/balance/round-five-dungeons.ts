// Round five uses exactly one boss per dungeon. No party inputs enter boss selection.
import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { measureDungeon, type Candidate } from './proposal.ts';
import type { DungeonScenario } from './round-four-dungeons.ts';

export type FixedDungeonRecipe = { maxHp: number; damage: number; helperMultiplier: number; helperBuild?: 'stock' | 'entry-balanced' };
export const FIXED_DUNGEONS: Record<Dungeon['id'], FixedDungeonRecipe> = {
  'wolf-den': { maxHp: 95, damage: 400, helperMultiplier: .82, helperBuild: 'entry-balanced' },
  'raider-stronghold': { maxHp: 125, damage: 500, helperMultiplier: .82, helperBuild: 'entry-balanced' },
  'troll-hall': { maxHp: 175, damage: 800, helperMultiplier: .82, helperBuild: 'entry-balanced' },
};
export function fixedBoss(dungeon: Pick<Dungeon, 'id'>) {
  const { maxHp, damage } = FIXED_DUNGEONS[dungeon.id];
  return { maxHp, damage };
}
export function measureFixedDungeonScenario(dungeon: Dungeon, candidate: Candidate, scenario: DungeonScenario, fights = 2000,
  mode: 'current' | 'tuned' = 'tuned', recipe = FIXED_DUNGEONS[dungeon.id]) {
  const helperMultiplier = mode === 'current' ? 1 : recipe.helperMultiplier;
  const helperBuild = mode === 'current' ? 'stock' : recipe.helperBuild ?? 'stock';
  const setup = { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling' as const,
    stances: scenario.stances, armor: scenario.armor, helperMultiplier, helperBuild };
  const boss = mode === 'current' ? undefined : { maxHp: recipe.maxHp, damage: recipe.damage };
  // Keep round-4 seeds so current/changed rows remain directly comparable.
  const label = `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`;
  return { ...scenario, helperMultiplier, helperBuild, ...measureDungeon(dungeon, candidate, boss, fights, label, scenario.classes, 'sword', setup) };
}
