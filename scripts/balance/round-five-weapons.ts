import { ROUND4_WEAPONS } from './round-four-weapons.ts';
import type { Tier, Weapon, WeaponStats } from './proposal.ts';

// Only the middle-tier Axe changes to give pacing a confidence margin.
export const ROUND5_WEAPONS: Record<Weapon, Record<Tier, WeaponStats>> = {
  ...ROUND4_WEAPONS,
  axe: { ...ROUND4_WEAPONS.axe, 5: { damage: 16, intervalMs: 1450, armor: 5, hitBonus: .02 } },
};
