import { RULES_V3 } from './rules-v3.ts';
import { freezeDomain } from './types.ts';

/** Retain v3 combat for PvE. Freeze the level policy and new economy with newly planned activity. */
export const RULES_V4 = freezeDomain({
  ...RULES_V3,
  version: 'v4',
  progressionPolicy: { levelCap: 30, basePointsCap: 140, arenaFullAllocation: 130 },
  leagues: { ...RULES_V3.leagues, silver: 25, gold: 60, platinum: 80, diamond: 100, champion: 108 },
  activityStamina: { ...RULES_V3.activityStamina, deep: 45 },
  forge: {
    damagePerUpgrade: { ...RULES_V3.forge.damagePerUpgrade, 15: 3, 17: 3, 20: 4, 22: 4, 25: 5, 27: 5, 30: 6 },
    twoHandedPveDamagePerUpgrade: { 15: 4, 17: 4, 20: 5, 22: 5, 25: 6, 27: 6, 30: 7 },
  },
});
