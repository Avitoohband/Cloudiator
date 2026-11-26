import type { PveRoleSummary } from '@contracts/roles';
import type { ElementProfile, PveAbilityId, PveElementId, PveRoleId } from '@domain/pve-profile';
import { PVE_ELEMENTS } from '@domain/pve-profile';

export const PVE_ROLE_NAMES: Record<PveRoleId, string> = {
  tank: 'Tank', summoner: 'Summoner', buffer: 'Buffer', ranger: 'Ranger',
};
export const PVE_ABILITY_NAMES: Record<PveAbilityId, string> = {
  'stand-firm': 'Stand Firm', 'shield-line': 'Shield Line', 'call-ember-spirit': 'Call Ember Spirit',
  'call-frost-spirit': 'Call Frost Spirit', rally: 'Rally', ward: 'Ward', longshot: 'Longshot', 'split-shot': 'Split Shot',
};
export const PVE_ELEMENT_NAMES: Record<PveElementId, string> = { ember: 'Ember', frost: 'Frost', storm: 'Storm' };

export function pveRoleLabel(role: PveRoleSummary | null): string {
  return role ? `${PVE_ROLE_NAMES[role.id]} · Level ${role.level}` : 'No role';
}

export function elementLines(profile?: ElementProfile): { element: PveElementId; label: string }[] {
  const lines: { element: PveElementId; label: string }[] = [];
  const attack = profile?.attack;
  if (attack) lines.push({ element: attack.element, label: `${attack.basisPoints / 100}% ${PVE_ELEMENT_NAMES[attack.element]} damage` });
  for (const element of PVE_ELEMENTS) {
    const resistance = profile?.resistances?.[element] ?? 0;
    if (resistance !== 0) lines.push({ element, label: resistance < 0 ? `Weak to ${PVE_ELEMENT_NAMES[element]}`
      : `${resistance / 100}% ${PVE_ELEMENT_NAMES[element]} resistance` });
  }
  return lines;
}
