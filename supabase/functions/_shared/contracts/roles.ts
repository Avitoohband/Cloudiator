import type { PveAbilityId, PveRoleId, PveRoleLevel } from '../domain/pve-profile.ts';
import type { ApiErrorCode, Equipment, OperationId, Stance } from './commands.ts';

type RoleGearInput = { gearMode: 'worn' } | { gearMode: 'custom'; stance: Stance; equipment: Equipment };
export type PveRolePreset = { abilityId: PveAbilityId } & (
  { gearMode: 'worn'; stance?: Stance; equipment?: Equipment } | Extract<RoleGearInput, { gearMode: 'custom' }>
);

export type SavePveRoleCommand = { kind: 'save-pve-role'; operationId: OperationId; expectedRevision: number } & (
  { roleId: null } | ({ roleId: PveRoleId; abilityId: PveAbilityId } & RoleGearInput)
);

export type PveRoleSummary = { id: PveRoleId; level: PveRoleLevel };
export type PveRoleXp = { roleId: PveRoleId; amount: number; level: PveRoleLevel; leveledUp: boolean };
export type PveRolesState = {
  revision: number;
  level: number;
  roleId: PveRoleId | null;
  effectiveSlotIndex: number | null;
  presets: Partial<Record<PveRoleId, PveRolePreset>>;
  progress: Record<PveRoleId, { xp: number; level: PveRoleLevel }>;
};

export type PveRolesReadRequest = { kind: 'read-pve-roles' };
export type PveRolesReadResult = { ok: true; value: PveRolesState } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
