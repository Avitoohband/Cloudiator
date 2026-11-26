import type { ActivitySummary } from '@contracts/events';
import type { PveRoleXp } from '@contracts/roles';
import { PVE_ROLE_NAMES } from './role-text';

export const PVE_GEAR_FALLBACK = 'Some PvE gear is unavailable. Using worn gear.';

export function roleXpLines(xp: PveRoleXp | undefined, tooEasy?: true): string[] {
  if (tooEasy) return ['This activity is too easy for role XP.'];
  if (!xp || xp.amount <= 0) return [];
  const name = PVE_ROLE_NAMES[xp.roleId];
  return [`+${xp.amount} ${name} XP`, ...(xp.leveledUp ? [`${name} reached level ${xp.level}.`] : [])];
}

export function roleResultLines(summary: ActivitySummary): string[] {
  return [...(summary.pveGearFallback ? [PVE_GEAR_FALLBACK] : []), ...roleXpLines(summary.roleXp, summary.roleXpTooEasy)];
}
