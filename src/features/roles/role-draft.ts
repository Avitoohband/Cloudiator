import type { Equipment, EquipmentSlot, Stance } from '@contracts/commands';
import type { ItemInstance, OwnerState } from '@contracts/reads';
import type { PveRolePreset, PveRolesState, SavePveRoleCommand } from '@contracts/roles';
import { catalogItem } from '@domain/catalog';
import { PVE_ABILITIES, type PveRoleId } from '@domain/pve-profile';
import type { BuildSnapshot, Rules } from '@domain/types';
import { isTwoHanded } from '../character/equip-picker';
import { GEAR_SLOTS } from '../inventory/gear';

const XP_THRESHOLDS = [0, 10, 30, 60, 100];

export function roleProgress(progress: PveRolesState['progress'][PveRoleId]): { xp: number; next: number } | null {
  if (progress.level === 5) return null;
  const start = XP_THRESHOLDS[progress.level - 1];
  return { xp: progress.xp - start, next: XP_THRESHOLDS[progress.level] - start };
}

export function presetFor(roleId: PveRoleId, drafts: PveRolesState['presets']): PveRolePreset {
  return drafts[roleId] ?? { abilityId: PVE_ABILITIES[roleId][0], gearMode: 'worn' };
}

export function roleGear(owner: OwnerState, slot: EquipmentSlot): ItemInstance[] {
  return owner.inventory.filter(item => item.ownerId === owner.gladiatorId && catalogItem(item.catalogVersion, item.catalogId)?.slot === slot
    && item.tier <= owner.progression.level && (!item.reservation || item.reservation.kind === 'equipment'));
}

export function usesBothHands(owner: OwnerState, weapon: Equipment['weapon']): boolean {
  return isTwoHanded(owner.inventory.find(item => item.id === weapon));
}

export function replaceRoleGear(owner: OwnerState, equipment: Equipment, slot: EquipmentSlot, itemId: string | null): Equipment {
  const next = { ...equipment, [slot]: itemId };
  if (slot === 'weapon' && usesBothHands(owner, itemId)) next.offHand = null;
  return next;
}

export function roleBuild(owner: OwnerState, rules: Rules, loadout: { equipment: Equipment; stance: Stance }): BuildSnapshot {
  const equipment = Object.fromEntries(GEAR_SLOTS.map(slot => [slot,
    owner.inventory.find(item => item.id === loadout.equipment[slot]) ?? null])) as BuildSnapshot['equipment'];
  return { rulesVersion: rules.version, classId: owner.currentBuild.classId, allocations: owner.currentBuild.allocations,
    stance: loadout.stance, equipment };
}

export function saveRoleCommand(roleId: PveRoleId | null, drafts: PveRolesState['presets'], expectedRevision: number,
  operationId: string): SavePveRoleCommand {
  const common = { kind: 'save-pve-role' as const, expectedRevision, operationId };
  if (roleId === null) return { ...common, roleId };
  const preset = presetFor(roleId, drafts);
  return preset.gearMode === 'custom' ? { ...common, roleId, ...preset }
    : { ...common, roleId, abilityId: preset.abilityId, gearMode: 'worn' };
}
