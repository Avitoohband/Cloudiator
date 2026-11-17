import type { Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { PROPOSED, dungeonParty, measureDungeon, type ArmorKit } from './proposal.ts';
import type { DungeonScenario } from './round-four-dungeons.ts';
import { selectHelperSetting, type HelperTrial, type HelperRecipe } from './round-eight-dungeons.ts';
import { ARMOR_DUNGEONS, armorBoss, armorDungeonSetup, entryArmor } from './round-seven-dungeons.ts';
export type ArmorVariant = 'M1' | 'M2' | 'M1+M2';
export type Round9Trial = { variant: ArmorVariant; dungeon: Dungeon['id']; summary: HelperTrial; shapePass: boolean; lengthPass: boolean; unchangedFullCells: number };
// Fixed before sampling: round8's confirmed closest settings. Rejected recipes are inputs, not release defaults.
export const ROUND9_BASE_HELPERS: Record<Dungeon['id'], HelperRecipe> = {
  'wolf-den': { kit: 'medium', stance: 'offensive', damageFactor: 1.12, healthFactor: .99 },
  'raider-stronghold': { kit: 'light', stance: 'offensive', damageFactor: 1.12, healthFactor: .96 },
  'troll-hall': { kit: 'medium', stance: 'role', damageFactor: 1.12, healthFactor: 1.05 },
};
export const VARIANT_SIMPLICITY: readonly ArmorVariant[] = ['M2', 'M1', 'M1+M2'];
const KITS: readonly ArmorKit[] = ['light', 'medium', 'heavy'];

export function medianHumanKit(kits: readonly ArmorKit[]): ArmorKit {
  if (kits.length < 1 || kits.length > 3 || kits.some(kit => !KITS.includes(kit))) throw new RangeError('Supply one to three human armor kits');
  const ranks = kits.map(kit => KITS.indexOf(kit)).sort((a, b) => a - b), middle = Math.floor(ranks.length / 2);
  return KITS[Math.round(ranks.length % 2 ? ranks[middle] : (ranks[middle - 1] + ranks[middle]) / 2)];
}

export function humanEntryArmor(party: readonly { role: string; snapshot: { armor: number } }[]): number {
  const humans = party.filter(unit => unit.role === 'gladiator');
  if (party.length !== 3 || !humans.length || humans.some(unit => !Number.isFinite(unit.snapshot.armor) || unit.snapshot.armor < 0))
    throw new RangeError('Require three entry seats with one to three finite nonnegative human armors');
  return humans.reduce((sum, unit) => sum + Math.min(35, unit.snapshot.armor), 0) / humans.length;
}

export function measureRound9Scenario(dungeon: Dungeon, scenario: DungeonScenario, variant: ArmorVariant, fights: number,
  helpers: HelperRecipe = ROUND9_BASE_HELPERS[dungeon.id]) {
  if (!VARIANT_SIMPLICITY.includes(variant)) throw new RangeError('Use M1, M2 or M1+M2');
  const helperKit = variant === 'M2' ? helpers.kit : medianHumanKit(scenario.armor);
  const recipe = { ...ARMOR_DUNGEONS[dungeon.id], helperArmor: helperKit, helperBuild: 'entry-balanced' as const,
    helperStance: helpers.stance === 'role' ? undefined : helpers.stance, helperMultiplier: helpers.damageFactor, helperHealthMultiplier: helpers.healthFactor };
  const setup = armorDungeonSetup(dungeon, scenario, recipe);
  const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
  const averageEntryArmor = entryArmor(party), averageBossArmor = variant === 'M1' ? averageEntryArmor : humanEntryArmor(party);
  // Boss/kit are chosen once from entry equipment. Health loss/deaths and stance never recalculate either.
  const boss = armorBoss(dungeon, averageBossArmor, recipe);
  const label = `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`;
  return { ...scenario, variant, helpers, helperKit, averageEntryArmor, averageBossArmor,
    bossArmorSource: variant === 'M1' ? 'all-entry-seats' : 'human-entry-seats', entryArmorValues: party.map(unit => unit.snapshot.armor),
    ...measureDungeon(dungeon, PROPOSED, boss, fights, label, scenario.classes, 'sword', setup) };
}

function passing(trial: Round9Trial) {
  return trial.shapePass && trial.lengthPass && trial.unchangedFullCells === 108 && selectHelperSetting([trial.summary]) !== null;
}
export function chooseRound9Variant(trials: readonly Round9Trial[]): ArmorVariant | null {
  return VARIANT_SIMPLICITY.find(variant => {
    const rows = trials.filter(row => row.variant === variant);
    return rows.length === 3 && ['wolf-den', 'raider-stronghold', 'troll-hall'].every(id => rows.filter(row => row.dungeon === id && passing(row)).length === 1);
  }) ?? null;
}
export function closestRound9ForDungeon(trials: readonly Round9Trial[]): Round9Trial | null {
  const score = (trial: Round9Trial) => {
    const row = trial.summary;
    const miss = (value: number, low: number, high: number) => Number.isFinite(value) ? Math.max(0, low - value, value - high) : Infinity;
    const misses = [miss(row.soloMedian, .08, .12), miss(row.fullMedian, .2, .3), miss(row.requiredMedian, .2, .3), miss(row.worstReplacement, -.03, 1)];
    return [Number(!trial.shapePass) + Number(!trial.lengthPass) + Number(row.bossTimeouts !== 0) + Number(trial.unchangedFullCells !== 108)
      + Number(row.replacementComparisons !== 486), Math.max(...misses), misses.reduce((a, b) => a + b, 0), VARIANT_SIMPLICITY.indexOf(trial.variant)];
  };
  return [...trials].sort((a, b) => {
    const x = score(a), y = score(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return x[i] - y[i];
    return 0;
  })[0] ?? null;
}
