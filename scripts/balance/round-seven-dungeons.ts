// Offline v3 candidate: the boss reads only average equipped entry armor. Helpers count equally.
import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import type { SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { PROPOSED, TODAY, dungeonParty, measureDungeon, type Candidate, type DungeonSetup } from './proposal.ts';
import { SUSTAINED_DUNGEONS, type SustainedDungeonRecipe } from './round-six-dungeons.ts';
import type { DungeonScenario } from './round-four-dungeons.ts';

export type ArmorKnot = readonly [armor: number, health: number];
export type ArmorBossRecipe = Omit<SustainedDungeonRecipe, 'maxHp'> & { armorHealth: readonly ArmorKnot[] };
function helperRecipe(id: Dungeon['id']) {
  const { maxHp: _fixedHealth, ...recipe } = SUSTAINED_DUNGEONS[id];
  return recipe;
}
export const ARMOR_DUNGEONS: Record<Dungeon['id'], ArmorBossRecipe> = {
  'wolf-den': { ...helperRecipe('wolf-den'), armorHealth: [[7, 1190], [9, 1270], [10, 1295], [14, 1400]] },
  'raider-stronghold': { ...helperRecipe('raider-stronghold'), armorHealth: [[10.5, 1800], [13.5, 1910], [15, 2000], [21, 2415]] },
  'troll-hall': { ...helperRecipe('troll-hall'), armorHealth: [[14, 1975], [18, 1975], [56 / 3, 2350], [20, 2350], [70 / 3, 2800], [28, 2945]] },
};

/** Snapshot armor is exactly equipped item armor in PvE (stats.ts:29), independent of stance/attributes. */
export function entryArmor(party: readonly Pick<SkirmishUnit, 'snapshot'>[]): number {
  if (party.length !== 3 || party.some(unit => !Number.isFinite(unit.snapshot.armor) || unit.snapshot.armor < 0))
    throw new RangeError('Require three finite, nonnegative entry armor values');
  // Armor above 35 has no further effect under today's 70% mitigation cap.
  return party.reduce((sum, unit) => sum + Math.min(35, unit.snapshot.armor), 0) / 3;
}

/** This function cannot read a class, human count, stance, level, health or damage. */
export function armorBoss(dungeon: Pick<Dungeon, 'major'>, averageArmor: number, recipe: ArmorBossRecipe) {
  if (!Number.isFinite(averageArmor) || averageArmor < 0) throw new RangeError('Use finite nonnegative entry armor');
  const knots = recipe.armorHealth;
  if (knots.length < 2 || knots.some(([armor, health], i) => !Number.isFinite(armor) || armor < 0
    || !Number.isFinite(health) || health <= 0 || i > 0 && (armor <= knots[i - 1][0] || health < knots[i - 1][1])))
    throw new RangeError('Use increasing armor knots and nondecreasing positive health');
  const armor = Math.min(35, averageArmor);
  let upper = knots.findIndex(([at]) => armor <= at);
  if (upper < 0) upper = knots.length - 1;
  if (upper === 0) upper = 1;
  const [a0, h0] = knots[upper - 1], [a1, h1] = knots[upper];
  const health = h0 + (h1 - h0) * (armor - a0) / (a1 - a0);
  return { maxHp: Math.max(Math.ceil(dungeon.major.maxHp / 5) * 5, 5 * Math.round(health / 5 + 1e-9)), damage: recipe.damage };
}

export function armorDungeonSetup(dungeon: Dungeon, scenario: DungeonScenario, recipe = ARMOR_DUNGEONS[dungeon.id], mode: 'current' | 'tuned' = 'tuned'): DungeonSetup {
  return { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling', stances: scenario.stances, armor: scenario.armor,
    helperMultiplier: mode === 'current' ? 1 : recipe.helperMultiplier,
    helperHealthMultiplier: mode === 'current' ? 1 : recipe.helperHealthMultiplier ?? recipe.helperMultiplier,
    helperBuild: mode === 'current' ? 'stock' : recipe.helperBuild,
    helperArmor: mode === 'current' ? undefined : recipe.helperArmor,
    helperStance: mode === 'current' ? undefined : recipe.helperStance };
}

export function measureArmorDungeonScenario(dungeon: Dungeon, candidate: Candidate, scenario: DungeonScenario, fights = 2000,
  mode: 'current' | 'tuned' = 'tuned', recipe = ARMOR_DUNGEONS[dungeon.id]) {
  const setup = armorDungeonSetup(dungeon, scenario, recipe, mode);
  const party = dungeonParty(dungeon, candidate, scenario.classes, 'sword', setup);
  const averageEntryArmor = entryArmor(party);
  // Select once from all entry seats. Deaths, recovery and later phases never recalculate it.
  const boss = mode === 'current' ? undefined : armorBoss(dungeon, averageEntryArmor, recipe);
  const label = `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`;
  return { ...scenario, averageEntryArmor, entryArmorValues: party.map(unit => unit.snapshot.armor),
    helperMultiplier: setup.helperMultiplier, helperHealthMultiplier: setup.helperHealthMultiplier,
    helperBuild: setup.helperBuild, helperArmor: mode === 'current' ? 'catalog' : recipe.helperArmor ?? 'light',
    helperStance: mode === 'current' ? 'catalog' : recipe.helperStance ?? 'role-default',
    ...measureDungeon(dungeon, candidate, boss, fights, label, scenario.classes, 'sword', setup) };
}

export { PROPOSED, TODAY };
