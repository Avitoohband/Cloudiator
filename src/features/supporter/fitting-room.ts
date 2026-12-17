// 2.0.4 "Try this look": the fitting room's state. It only decides what the preview draws; it never sends a command, never saves
// looks and never changes what the gladiator wears. Every skin and color can be tried, owned or not.
import type { OwnerState } from '@contracts/reads';
import { WEAPON_SKINS, type WeaponKind, type WeaponSkinId } from '@domain/weapon-skins';
import type { DyeId } from '@domain/dyes';
import { equippedWeapon } from '../../game/actors';
import { NO_EXTRAS, type ActiveExtras } from '../../game/dye-looks';

export type FittingBackdrop = 'hall' | 'camp' | 'expedition';
export type FittingState = { weaponKind: WeaponKind; weaponSkin: WeaponSkinId | null; armorDye: DyeId | null; weaponDye: DyeId | null;
  backdrop: FittingBackdrop; original: boolean };
export type FittingTarget = { weaponSkin?: WeaponSkinId; dye?: DyeId };
export type FittingAction = { type: 'kind'; kind: WeaponKind } | { type: 'skin'; id: WeaponSkinId | null } | { type: 'armor-dye'; color: DyeId | null }
  | { type: 'weapon-dye'; color: DyeId | null } | { type: 'backdrop'; backdrop: FittingBackdrop } | { type: 'original'; on: boolean }
  /** `kind` is the worn weapon's kind, which the look goes back to (the reducer does not know the owner). */
  | { type: 'reset'; kind?: WeaponKind };

/** The catalog ids of the gear worn in each slot; `skipWeapon` leaves the weapon out. */
function worn(owner: OwnerState, skipWeapon: boolean): string[] {
  const equipment = owner.currentBuild.equipment;
  return (Object.keys(equipment) as (keyof typeof equipment)[]).filter(slot => !(skipWeapon && slot === 'weapon')).flatMap(slot => {
    const id = equipment[slot];
    const item = id ? owner.inventory.find(entry => entry.id === id) : undefined;
    return item ? [item.catalogId] : [];
  });
}

/** The kind of the worn weapon, or null with none. */
export function wornWeaponKind(owner: OwnerState): WeaponKind | null {
  const id = owner.currentBuild.equipment.weapon;
  const item = id ? owner.inventory.find(entry => entry.id === id) : undefined;
  return (item && equippedWeapon([item.catalogId])) as WeaponKind | null ?? null;
}

/** The weapon kind: the target skin's, else the worn weapon's, else a sword. A target dye fills both dye slots. */
export function initialFitting(owner: OwnerState, target: FittingTarget = {}): FittingState {
  return { weaponKind: target.weaponSkin ? WEAPON_SKINS[target.weaponSkin].kind : wornWeaponKind(owner) ?? 'sword',
    weaponSkin: target.weaponSkin ?? null, armorDye: target.dye ?? null, weaponDye: target.dye ?? null, backdrop: 'hall', original: false };
}

export function fittingReducer(state: FittingState, action: FittingAction): FittingState {
  switch (action.type) {
    case 'kind': return { ...state, weaponKind: action.kind, weaponSkin: state.weaponSkin && WEAPON_SKINS[state.weaponSkin].kind === action.kind ? state.weaponSkin : null };
    case 'skin': return action.id === null ? { ...state, weaponSkin: null } : { ...state, weaponKind: WEAPON_SKINS[action.id].kind, weaponSkin: action.id };
    case 'armor-dye': return { ...state, armorDye: action.color };
    case 'weapon-dye': return { ...state, weaponDye: action.color };
    case 'backdrop': return { ...state, backdrop: action.backdrop };
    case 'original': return { ...state, original: action.on };
    case 'reset': return { ...state, weaponKind: action.kind ?? state.weaponKind, weaponSkin: null, armorDye: null, weaponDye: null, original: false };
  }
}

/**
 * What the preview draws: the worn gear with only the weapon swapped to the chosen kind (the worn weapon itself when the kind is
 * its own), no full-body skin, and the chosen skin and dyes. Show original draws the worn gear with no extras at all.
 */
export function fittingLook(owner: OwnerState, state: FittingState): { silhouettes: string[]; skin: null; extras: ActiveExtras } {
  if (state.original) return { silhouettes: worn(owner, false), skin: null, extras: NO_EXTRAS };
  const silhouettes = wornWeaponKind(owner) === state.weaponKind ? worn(owner, false) : [...worn(owner, true), `weapon-${state.weaponKind}`];
  return { silhouettes, skin: null, extras: { weaponSkin: state.weaponSkin, armorDye: state.armorDye, weaponDye: state.weaponDye, showWeapon: false, showShield: false } };
}

/** The expedition backdrop: the highest level key at or below `level`, else the lowest key. */
export function expeditionBackdrop(level: number, byLevel: Record<string, string>): string {
  const keys = Object.keys(byLevel).map(Number).sort((a, b) => a - b);
  const key = [...keys].reverse().find(entry => entry <= level) ?? keys[0];
  return byLevel[String(key)];
}
