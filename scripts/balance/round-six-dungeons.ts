// Sustained fixed bosses. No party inputs enter boss selection.
import type { Dungeon, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { PROPOSED, PARTY_CLASSES, dungeonEnemies, measureDungeon, policyFor, simulationFighter, type ArmorKit, type Candidate, type DungeonMeasurement } from './proposal.ts';
import { attackProfile } from './proposal-combat.ts';
import type { FixedDungeonRecipe } from './round-five-dungeons.ts';
import type { DungeonScenario } from './round-four-dungeons.ts';

export type SustainedDungeonRecipe = FixedDungeonRecipe & { helperHealthMultiplier?: number; helperArmor?: ArmorKit; helperStance?: Stance };
// Selected fixed settings. The relaxed solo floor remains missed in Raider and Troll; report it explicitly.
export const SUSTAINED_DUNGEONS: Record<Dungeon['id'], SustainedDungeonRecipe> = {
  'wolf-den': { maxHp: 1260, damage: 16, helperMultiplier: 1.12, helperHealthMultiplier: .93, helperBuild: 'entry-balanced', helperArmor: 'medium', helperStance: 'offensive' },
  'raider-stronghold': { maxHp: 1910, damage: 20, helperMultiplier: 1.12, helperHealthMultiplier: .93, helperBuild: 'entry-balanced', helperArmor: 'medium', helperStance: 'offensive' },
  'troll-hall': { maxHp: 1975, damage: 35, helperMultiplier: 1.2, helperHealthMultiplier: .93, helperBuild: 'entry-balanced', helperArmor: 'light' },
};
export function fixedBoss(dungeon: Pick<Dungeon, 'id'>) {
  const { maxHp, damage } = SUSTAINED_DUNGEONS[dungeon.id];
  return { maxHp, damage };
}
export function measureSustainedDungeonScenario(dungeon: Dungeon, candidate: Candidate, scenario: DungeonScenario, fights = 2000,
  mode: 'current' | 'tuned' = 'tuned', recipe = SUSTAINED_DUNGEONS[dungeon.id]) {
  const helperMultiplier = mode === 'current' ? 1 : recipe.helperMultiplier;
  const helperHealthMultiplier = mode === 'current' ? 1 : recipe.helperHealthMultiplier ?? recipe.helperMultiplier;
  const helperBuild = mode === 'current' ? 'stock' : recipe.helperBuild ?? 'stock';
  const helperArmor = mode === 'current' ? 'light' : recipe.helperArmor ?? 'light';
  const setup = { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling' as const,
    stances: scenario.stances, armor: scenario.armor, helperMultiplier, helperHealthMultiplier, helperArmor, helperBuild,
    helperStance: mode === 'current' ? undefined : recipe.helperStance };
  const boss = mode === 'current' ? undefined : { maxHp: recipe.maxHp, damage: recipe.damage };
  const label = `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`;
  return { ...scenario, helperMultiplier, helperHealthMultiplier, helperArmor: mode === 'current' ? 'catalog' : helperArmor,
    helperStance: mode === 'current' ? 'catalog' : recipe.helperStance ?? 'role-default', helperBuild,
    ...measureDungeon(dungeon, candidate, boss, fights, label, scenario.classes, 'sword', setup) };
}

/** Stronger than a normal-hit cap: include criticals, every live class and every incoming stance, before armor. */
export function bossHitShape(dungeon: Dungeon, boss: { maxHp: number; damage: number }, candidate: Candidate = PROPOSED) {
  const attacker = dungeonEnemies(dungeon, 4, candidate, boss)[0].snapshot, policy = policyFor(candidate);
  const rows = PARTY_CLASSES.flatMap(classId => (['balanced', 'offensive', 'defensive'] as const).map(stance => {
    const defender = simulationFighter(dungeon.requiredLevel, candidate, { classId, stance, context: 'expedition', armor: 'light' });
    const raw = attackProfile(attacker, { ...defender, armor: 0 }, policy), armored = attackProfile(attacker, defender, policy);
    return { classId, stance, health: defender.maxHealth, normal: raw.normalDamage, critical: raw.criticalDamage,
      fraction: raw.criticalDamage / defender.maxHealth, lightCritical: armored.criticalDamage };
  }));
  return { minimumEntryHealth: Math.min(...rows.map(row => row.health)),
    normalBalancedUnarmored: rows.find(row => row.stance === 'balanced')!.normal,
    criticalBalancedUnarmored: rows.find(row => row.stance === 'balanced')!.critical,
    maximumUnarmoredHit: Math.max(...rows.map(row => row.critical)), maximumFraction: Math.max(...rows.map(row => row.fraction)),
    minimumHitsToKillUnarmored: Math.min(...rows.map(row => Math.ceil(row.health / row.critical))),
    minimumHitsToKillLight: Math.min(...rows.map(row => Math.ceil(row.health / row.lightCritical))),
    noOneShotPass: rows.every(row => row.fraction <= .30), healthFloorPass: boss.maxHp >= dungeon.major.maxHp,
    intervalMs: attacker.attackIntervalMs, intervalPass: attacker.attackIntervalMs === dungeon.major.intervalMs, rows };
}

type LengthRow = Pick<DungeonMeasurement, 'bossReached' | 'totalBossDurationMs' | 'totalBossTurns' | 'totalBossAttacks' | 'totalPartyAttacks'>;
export function summarizeBossLength(rows: readonly LengthRow[]) {
  const reached = rows.reduce((sum, row) => sum + row.bossReached, 0);
  if (reached <= 0) throw new RangeError('Require at least one reached boss fight');
  return { reached, meanDurationMs: rows.reduce((sum, row) => sum + row.totalBossDurationMs, 0) / reached,
    meanBossTurns: rows.reduce((sum, row) => sum + row.totalBossTurns, 0) / reached,
    meanAttackAttempts: rows.reduce((sum, row) => sum + row.totalBossAttacks + row.totalPartyAttacks, 0) / reached };
}
