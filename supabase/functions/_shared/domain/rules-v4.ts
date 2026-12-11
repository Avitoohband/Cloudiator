import { RULES_V3 } from './rules-v3.ts';
import { freezeDomain, type ClassId } from './types.ts';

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
  // Patch 2.0.3 Arena class balance (idea 198; docs/superpowers/specs/2026-12-11-arena-class-balance-design.md): in the Arena
  // only, health is 175 + 5.25 per Vitality, armor counts half and the Duelist deals 40% more damage
  // (30% until the weapon change; Avi chose 40% on 2026-12-11). makeFighter applies them
  // to v4 Arena fighters, which freeze them when prepared: a fighter frozen before 2.0.3 keeps its own numbers. PvE is unchanged.
  arenaResources: { healthBase: 175, healthPerVitality: 5.25 },
  arenaArmorFactor: 0.5,
  arenaClassDamage: { duelist: 1.4 } as Readonly<Partial<Record<ClassId, number>>>,
  // Patch 2.0.3 Arena weapons (Avi, 2026-12-11, "Strength per second"): makeFighter adds Strength's damage for each second
  // of the weapon's own swing in the v4 Arena, and the tier-10 axe and spear were retuned with it, so a class's weapons win
  // 37-59% against each other (logs/arena-balance-20261211/weapons*.txt). Every v2 piece fights as its tier-10 counterpart
  // in the v4 Arena; the bow and sword keep v3's numbers (Avi: leave the bow), and so do the old v1 tiers 1 and 5.
  arenaWeapons: {
    ...RULES_V3.arenaWeapons,
    axe: { ...RULES_V3.arenaWeapons.axe, 10: { damage: 19, intervalMs: 1450, armor: 7.5, hitBonus: 0 } },
    spear: { ...RULES_V3.arenaWeapons.spear, 10: { damage: 21, intervalMs: 1475, armor: 10, hitBonus: 0.0005 } },
  },
});
