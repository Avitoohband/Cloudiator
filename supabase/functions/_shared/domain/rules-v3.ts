import { RULES_V2 } from './rules-v2.ts';
import { freezeDomain } from './types.ts';

/** Final 2.0 proposal: round 7 combat/Arena, round 10 helpers/boss pay, round 11 room gear.
 * Balance owns every new section except `potions` and `forge` (items plan, R13).
 * Keep those two sections literal: importing potions here would create a rules/combat cycle.
 */
export const RULES_V3 = freezeDomain({
  ...RULES_V2,
  version: 'v3',
  combat: { ...RULES_V2.combat, criticalBase: 0.02, criticalPrecision: 0.0015, minimumCritical: 0.02,
    maximumCritical: 0.2, criticalDamage: 1.5, criticalDamagePerPrecision: 0.01, maximumCriticalDamage: 2,
    maximumArenaHitBonus: 0.05 },
  arenaResources: { healthBase: 123, healthPerVitality: 3.25 },
  arenaWeapons: {
    sword: { 1: { damage: 6, intervalMs: 1025, armor: 5, hitBonus: 0 },
      5: { damage: 9, intervalMs: 950, armor: 5, hitBonus: 0 }, 10: { damage: 13, intervalMs: 1000, armor: 7.5, hitBonus: 0 } },
    axe: { 1: { damage: 12, intervalMs: 1550, armor: 5, hitBonus: 0 },
      5: { damage: 16, intervalMs: 1450, armor: 5, hitBonus: 0.02 }, 10: { damage: 20, intervalMs: 1450, armor: 9.5, hitBonus: 0 } },
    spear: { 1: { damage: 8, intervalMs: 1300, armor: 12, hitBonus: 0.0005 },
      5: { damage: 16, intervalMs: 1250, armor: 6, hitBonus: 0.0005 }, 10: { damage: 24, intervalMs: 1475, armor: 13.5, hitBonus: 0.0005 } },
    bow: { 1: { damage: 6, intervalMs: 1000, armor: 8, hitBonus: 0.004 },
      5: { damage: 13, intervalMs: 1075, armor: 6, hitBonus: 0.004 }, 10: { damage: 13, intervalMs: 975, armor: 13.5, hitBonus: 0.004 } },
  },
  shops: { ...RULES_V2.shops, renownWeaponArenaMultiplier: 1, renownHitBonus: 0.0125 },
  // Tournament fight renown and Elo remain `arena` and `rating`, inherited unchanged from v2.
  arenaEvening: { bouts: 3, money: 0, humanWinRenown: 5, humanLossRenown: 1, npcWinRenown: 1.5,
    npcLossRenown: 0, botWinRenown: 1, botLossRenown: 0, ratingK: 12 },
  matchmaking: { maximumStrengthRatio: 2, recentPairingSlots: 54 },
  leagues: { ...RULES_V2.leagues, platinum: 80, diamond: 100 },
  leagueDemotion: { bottomShare: 0.1, minimumBouts: 60, safeFullSeasons: 1, minimumPool: 10,
    minimumLeagueSize: 20, returnWinRate: 0.5 },
  tournament: { ...RULES_V2.tournament, placementsByLeague: { ...RULES_V2.tournament.placementsByLeague,
    platinum: RULES_V2.tournament.placementsByLeague.gold, diamond: RULES_V2.tournament.placementsByLeague.gold } },
  seasons: { ...RULES_V2.seasons, placementsByLeague: { ...RULES_V2.seasons.placementsByLeague,
    platinum: RULES_V2.seasons.placementsByLeague.gold, diamond: RULES_V2.seasons.placementsByLeague.gold } },
  dungeon: { ...RULES_V2.dungeon, armorCap: 35,
    bosses: {
      'wolf-den': { armorSource: 'all-entry-seats', armorHealth: [[7, 1190], [9, 1270], [10, 1295], [14, 1400]],
        damage: 16, intervalMs: 1300, armorCapPerSeat: 35, healthStep: 5, minimumHealth: 755 },
      'raider-stronghold': { armorSource: 'all-entry-seats', armorHealth: [[10.5, 1800], [13.5, 1910], [15, 2000], [21, 2415]],
        damage: 20, intervalMs: 1300, armorCapPerSeat: 35, healthStep: 5, minimumHealth: 880 },
      'troll-hall': { armorSource: 'human-entry-seats', armorHealth: [[14, 1975], [18, 1975], [56 / 3, 2350], [20, 2350], [70 / 3, 2800], [28, 2945]],
        damage: 35, intervalMs: 1300, armorCapPerSeat: 35, healthStep: 5, minimumHealth: 1230 },
    },
    helpers: {
      'wolf-den': { kit: 'human-median', stance: 'offensive', damageFactor: 1.12, healthFactor: 0.99 },
      'raider-stronghold': { kit: 'human-median', stance: 'offensive', damageFactor: 1.12, healthFactor: 0.96 },
      'troll-hall': { kit: 'medium', stance: 'role', damageFactor: 1.12, healthFactor: 1.05 },
    },
    rewardsById: {
      'wolf-den': { room: { xp: 6, money: 1, gearChance: 0.03 }, major: { xp: 124, money: 21 },
        chest: { ...RULES_V2.dungeon.rewardsById['wolf-den'].chest, salvageQuantity: 5, gearChance: 1 } },
      'raider-stronghold': { room: { xp: 15, money: 2, gearChance: 0.03 }, major: { xp: 291, money: 39 },
        chest: { ...RULES_V2.dungeon.rewardsById['raider-stronghold'].chest, salvageQuantity: 9, gearChance: 1 } },
      'troll-hall': { room: { xp: 30, money: 4, gearChance: 0.06 }, major: { xp: 980, money: 117 },
        chest: { ...RULES_V2.dungeon.rewardsById['troll-hall'].chest, salvageQuantity: 22, gearChance: 1 } },
    },
  },
  potions: { healthHealShare: 0.4 },
  forge: { damagePerUpgrade: { 1: 1, 5: 2, 10: 3 } },
});
