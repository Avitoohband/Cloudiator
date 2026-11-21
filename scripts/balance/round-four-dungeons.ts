// Round-four offline analysis. Scaling reads all three frozen physical snapshots, never stance.
import type { ClassId, Dungeon, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import type { SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { PARTY_CLASSES, PROPOSED, dungeonParty, measureDungeon, type Candidate } from './proposal.ts';

export type ArmorKit = 'light' | 'medium' | 'heavy';
export type DungeonScenario = { classes: readonly ClassId[]; stances: readonly Stance[]; kit: ArmorKit | 'mixed'; armor: readonly ArmorKit[] };
const STANCES: readonly Stance[] = ['balanced', 'offensive', 'defensive'];
const KITS: readonly ArmorKit[] = ['light', 'medium', 'heavy'];
const CLASS_SETS: readonly (readonly ClassId[])[] = [
  ...PARTY_CLASSES.map(c => [c]),
  ...PARTY_CLASSES.flatMap((c, i) => PARTY_CLASSES.slice(i + 1).map(d => [c, d])),
  PARTY_CLASSES,
];
function assignments<T>(items: readonly T[], n: number): T[][] {
  return n === 0 ? [[]] : assignments(items, n - 1).flatMap(prefix => items.map(item => [...prefix, item]));
}
export function dungeonScenarios(): DungeonScenario[] {
  return CLASS_SETS.flatMap(classes => assignments(STANCES, classes.length).flatMap(stances => [
    ...KITS.map(kit => ({ classes, stances, kit, armor: classes.map(() => kit) })),
    ...(classes.length > 1 ? [{ classes, stances, kit: 'mixed' as const,
      armor: classes.length === 2 ? (['light', 'heavy'] as ArmorKit[]) : (['light', 'medium', 'heavy'] as ArmorKit[]) }] : []),
  ]));
}
export function comparableProgressions<T extends DungeonScenario>(rows: readonly T[]) {
  return rows.flatMap(before => rows.filter(after => after.classes.length === before.classes.length + 1
    && before.classes.every((c, i) => { const j = after.classes.indexOf(c); return j >= 0 && before.stances[i] === after.stances[j] && before.armor[i] === after.armor[j]; }))
    .map(after => ({ before, after })));
}

// Physical snapshots include actual hirelings, but never stance or its combat multipliers.
export const BOSS_SCALING = {
  'wolf-den': { hp: [700, 760, 960], damage: [28, 28, 20] },
  'raider-stronghold': { hp: [885, 1010, 1290], damage: [39, 39, 28] },
  'troll-hall': { hp: [1110, 1310, 1905], damage: [45, 45, 32] },
} as const;
export function physicalPartyStrength(party: readonly SkirmishUnit[]) {
  return party.reduce((sum, unit) => {
    const f = unit.snapshot;
    const armorFactor = 1 - Math.min(0.7, 0.02 * f.armor);
    return sum + f.maxHealth / armorFactor * f.baseDamage * f.efficiency * 1000 / f.attackIntervalMs;
  }, 0);
}
export function bossForPhysicalParty(dungeon: Dungeon, party: readonly SkirmishUnit[]) {
  const humans = party.filter(unit => unit.role === 'gladiator').length;
  if (humans < 1 || humans > 3 || party.length !== 3) throw new RangeError('Expected three fighters with one to three humans');
  const config = BOSS_SCALING[dungeon.id];
  const reference = dungeonParty(dungeon, PROPOSED, PARTY_CLASSES, 'sword', { level: dungeon.requiredLevel });
  const ratio = physicalPartyStrength(party) / physicalPartyStrength(reference);
  return { maxHp: Math.max(5, 5 * Math.round(config.hp[humans - 1] * ratio / 5)), damage: config.damage[humans - 1] };
}
export function measureDungeonScenario(dungeon: Dungeon, candidate: Candidate, scenario: DungeonScenario, fights = 2000,
  mode: 'current' | 'tuned' = 'tuned') {
  const setup = { level: dungeon.requiredLevel, humans: scenario.classes.length, filler: 'hireling' as const,
    stances: scenario.stances, armor: scenario.armor };
  const party = dungeonParty(dungeon, candidate, scenario.classes, 'sword', setup);
  const boss = mode === 'current' ? undefined : bossForPhysicalParty(dungeon, party);
  const label = `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`;
  return { ...scenario, ...measureDungeon(dungeon, candidate, boss, fights, label, scenario.classes, 'sword', setup) };
}




/** One dungeon at a time; uniform kits determine target medians, mixed kits are diagnostic. */
export function summarizeDungeon<T extends DungeonScenario & { wins: number; fights: number; winRate: number }>(rows: readonly T[]) {
  const byHumans = Object.fromEntries([1, 2, 3].map(humans => {
    const rates = rows.filter(row => row.classes.length === humans && row.kit !== 'mixed').map(row => row.winRate).sort((a, b) => a - b);
    const middle = Math.floor(rates.length / 2);
    return [humans, { count: rates.length, median: rates.length ? (rates.length % 2 ? rates[middle] : (rates[middle - 1] + rates[middle]) / 2) : null,
      min: rates.length ? rates[0] : null, max: rates.length ? rates[rates.length - 1] : null }];
  })) as Record<number, { count: number; median: number | null; min: number | null; max: number | null }>;
  const progressions = comparableProgressions(rows).map(({ before, after }) => ({ before, after,
    delta: after.winRate - before.winRate, withinTolerance: after.winRate - before.winRate >= -0.03 - 1e-12 }));
  return { byHumans, progressions };
}





