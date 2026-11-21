// Round 3 additions. These are proposal objects and inspection helpers, never live rules.
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import type { ClassId, Dungeon, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import type { SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { wilson } from './sims.ts';
import { BOSS_OVERRIDES, PARTY_CLASSES, dungeonParty, measureDuel, simulationFighter, simulationStrength,
  type Candidate, type DungeonMeasurement, type Weapon, type WeaponRarity } from './proposal.ts';

export const BOSS_STRENGTH_SCALING = {
  'wolf-den': { referenceStrength: 3887.08, defensive: 0.12, offensive: 0.045 },
  'raider-stronghold': { referenceStrength: 7418.15, defensive: 0.125, offensive: 0.055 },
  'troll-hall': { referenceStrength: 12836.44, defensive: 0.14, offensive: 0.085 },
};

/** Freeze the complete entry party, including fillers. No human-count term is used. */
export function bossForParty(dungeon: Dungeon, party: readonly SkirmishUnit[], candidate: Candidate) {
  if (party.length !== 3 || party.some(unit => unit.side !== 0)) throw new RangeError('Expected three entry-party fighters');
  const coefficients = BOSS_STRENGTH_SCALING[dungeon.id], base = BOSS_OVERRIDES[dungeon.id];
  const strengths = party.map(unit => simulationStrength(unit.snapshot, candidate));
  const combinedStrength = Math.round(strengths.reduce((sum, value) => sum + value, 0) * 100) / 100;
  if (!(combinedStrength > 0) || !Number.isFinite(combinedStrength)) throw new RangeError('Expected positive finite party strength');
  const defensive = party.filter(unit => unit.snapshot.stance === 'defensive').length;
  const offensive = party.filter(unit => unit.snapshot.stance === 'offensive').length;
  // Matchmaking strength excludes armor and party target weights. Correct that formation effect explicitly.
  const formationMultiplier = 1 + coefficients.defensive * defensive - coefficients.offensive * offensive;
  const maxHp = Math.max(5, 5 * Math.round(base.maxHp * combinedStrength / coefficients.referenceStrength * formationMultiplier / 5));
  return { boss: { maxHp, damage: base.damage }, combinedStrength, strengths, referenceStrength: coefficients.referenceStrength,
    defensive, offensive, formationMultiplier };
}

export function scaledDungeonParty(dungeon: Dungeon, candidate: Candidate, classes: readonly ClassId[] = PARTY_CLASSES,
  level: number = dungeon.requiredLevel, filler: 'hireling' | 'bot' = 'hireling') {
  const setup = { level, humans: classes.length, filler };
  const party = dungeonParty(dungeon, candidate, classes, 'sword', setup);
  return { ...bossForParty(dungeon, party, candidate), setup };
}

/** Compare only nested class sets: each additional human replaces a filler at the same dungeon level. */
export function partyProgression(rows: readonly (Pick<DungeonMeasurement, 'id' | 'level' | 'humans' | 'wins' | 'fights' | 'winRate'>
  & { classes: readonly ClassId[] })[]) {
  return rows.flatMap(before => rows.filter(after => after.id === before.id && after.level === before.level
    && after.humans === before.humans + 1 && before.classes.every(classId => after.classes.includes(classId))).map(after => {
      const oldBounds = wilson(before.wins, before.fights, 2.25), newBounds = wilson(after.wins, after.fights, 2.25);
      return { dungeon: before.id, from: before.classes, to: after.classes, before: before.winRate, after: after.winRate,
        delta: after.winRate - before.winRate, low95: newBounds[0] - oldBounds[1], high95: newBounds[1] - oldBounds[0],
        nondecreasing: after.winRate >= before.winRate };
    }));
}

export const LIVE_WEAPONS = [...new Set(Object.values(CATALOG_V1.items).filter(item => item.slot === 'weapon').map(item => item.templateId))] as Weapon[];

export function weaponIdentity(candidate: Candidate) {
  return ([1, 5, 10] as const).flatMap(level => PARTY_CLASSES.flatMap(classId => (['balanced', 'offensive'] as const).flatMap(stance =>
    (['common', 'uncommon', 'rare', 'renown'] as const).map(kind => {
      const profiles = LIVE_WEAPONS.map(weapon => {
        const fighter = simulationFighter(level, candidate, { weapon, classId, stance,
          renown: kind === 'renown', rarity: kind === 'renown' ? 'common' : kind });
        // Do not use weapon IDs, names, silhouettes or weight alone to establish combat identity.
        const stats = { maxHealth: fighter.maxHealth, armor: fighter.armor, weaponDamage: fighter.weaponDamage,
          baseDamage: fighter.baseDamage, attackIntervalMs: fighter.attackIntervalMs, efficiency: fighter.efficiency,
          attributes: fighter.attributes, accuracy: fighter.arenaHitBonus ?? 0 };
        return { weapon, stats };
      });
      const duplicates = profiles.flatMap((profile, index) => profiles.slice(index + 1)
        .filter(other => JSON.stringify(profile.stats) === JSON.stringify(other.stats)).map(other => [profile.weapon, other.weapon]));
      return { level, classId, stance, kind, profiles, duplicates };
    }))));
}

export function rarityMatchup(level: number, weapon: Weapon, subjectRarity: WeaponRarity, opponentRarity: WeaponRarity,
  candidate: Candidate, fights = 2000, classId: ClassId = 'duelist', stance: Stance = 'balanced') {
  return { ...measureDuel(`rarity-${weapon}-${subjectRarity}-vs-${opponentRarity}-L${level}-${classId}-${stance}`, level, candidate,
    simulationFighter(level, candidate, { weapon, rarity: subjectRarity, classId, stance }),
    simulationFighter(level, candidate, { weapon, rarity: opponentRarity, classId, stance }), fights, 'r3-rarity'),
    weapon, subjectRarity, opponentRarity, classId, stance };
}
