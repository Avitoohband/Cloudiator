// 2.0.4 "Try this look": the fitting room's state. It only decides what the preview draws; it never sends a command, never saves
// looks and never changes what the gladiator wears. Every skin and color can be tried, owned or not.
import type { OwnerState } from '@contracts/reads';
import { WEAPON_SKINS, type WeaponKind, type WeaponSkinId } from '@domain/weapon-skins';
import type { DyeId } from '@domain/dyes';
import { equippedWeapon } from '../../game/actors';
import { activeExtras, type ActiveExtras } from '../../game/dye-looks';
import { serverNowMs } from '../../game/server-clock';

export type FittingBackdrop = 'hall' | 'camp' | 'expedition';
export type FittingState = { weaponKind: WeaponKind; weaponSkin: WeaponSkinId | null; armorDye: DyeId | null; weaponDye: DyeId | null;
  backdrop: FittingBackdrop; original: boolean;
  /** Whether the preview draws a weapon: a worn one, or one the player chose (a weaponless player starts without). */
  armed: boolean };
export type FittingTarget = { weaponSkin?: WeaponSkinId; dye?: DyeId };
export type FittingAction = { type: 'kind'; kind: WeaponKind } | { type: 'skin'; id: WeaponSkinId | null } | { type: 'armor-dye'; color: DyeId | null }
  | { type: 'weapon-dye'; color: DyeId | null } | { type: 'backdrop'; backdrop: FittingBackdrop } | { type: 'original'; on: boolean }
  /** `to` is the worn starting state (`initialFitting(owner)`), which the look goes back to; the scene stays. */
  | { type: 'reset'; to: FittingState };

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

/**
 * The worn look: the worn gear, the worn weapon skin (when its kind is the worn weapon's) and the dyes still running at `nowMs`.
 * A target overrides only what it names (a target dye fills both slots); the kind is the target skin's, else the worn weapon's,
 * else a sword.
 */
export function initialFitting(owner: OwnerState, target: FittingTarget = {}, nowMs: number = serverNowMs()): FittingState {
  const kind = wornWeaponKind(owner), extras = activeExtras(owner.looks, nowMs);
  const wornSkin = extras.weaponSkin && kind && WEAPON_SKINS[extras.weaponSkin].kind === kind ? extras.weaponSkin : null;
  const weaponSkin = target.weaponSkin ?? wornSkin;
  return { weaponKind: weaponSkin ? WEAPON_SKINS[weaponSkin].kind : kind ?? 'sword', weaponSkin,
    armorDye: target.dye ?? extras.armorDye, weaponDye: target.dye ?? extras.weaponDye, backdrop: 'hall', original: false,
    armed: kind !== null || target.weaponSkin !== undefined };
}

/** Choosing a weapon, skin or dye while Show original is on turns it off and applies that one choice to the tried look. */
export function fittingReducer(state: FittingState, action: FittingAction): FittingState {
  switch (action.type) {
    case 'kind': return { ...state, original: false, armed: true, weaponKind: action.kind, weaponSkin: state.weaponSkin && WEAPON_SKINS[state.weaponSkin].kind === action.kind ? state.weaponSkin : null };
    case 'skin': return action.id === null ? { ...state, original: false, weaponSkin: null } : { ...state, original: false, armed: true, weaponKind: WEAPON_SKINS[action.id].kind, weaponSkin: action.id };
    case 'armor-dye': return { ...state, original: false, armorDye: action.color };
    case 'weapon-dye': return { ...state, original: false, weaponDye: action.color };
    case 'backdrop': return { ...state, backdrop: action.backdrop };
    case 'original': return { ...state, original: action.on };
    case 'reset': return { ...action.to, backdrop: state.backdrop };
  }
}

/** What the weapon, skin and dye buttons show: the tried choices, or the worn look while Show original draws it. */
export function fittingShown(owner: OwnerState, state: FittingState, nowMs: number = serverNowMs()): FittingState {
  return state.original ? { ...initialFitting(owner, {}, nowMs), backdrop: state.backdrop, original: true } : state;
}

/**
 * What the preview draws: the worn gear with only the weapon swapped to the chosen kind (the worn weapon itself when the kind is
 * its own; none for a weaponless player who has not chosen one), no full-body skin, and the chosen skin and dyes. Show original
 * draws the worn look: the worn gear with the worn skin and running dyes.
 */
export function fittingLook(owner: OwnerState, state: FittingState, nowMs: number = serverNowMs()): { silhouettes: string[]; skin: null; extras: ActiveExtras } {
  if (state.original) return { silhouettes: worn(owner, false), skin: null, extras: { ...activeExtras(owner.looks, nowMs), showWeapon: false, showShield: false } };
  const kind = wornWeaponKind(owner);
  const silhouettes = !state.armed || kind === state.weaponKind ? worn(owner, false) : [...worn(owner, true), `weapon-${state.weaponKind}`];
  return { silhouettes, skin: null, extras: { weaponSkin: state.weaponSkin, armorDye: state.armorDye, weaponDye: state.weaponDye, showWeapon: false, showShield: false } };
}

/** The expedition backdrop: the highest level key at or below `level`, else the lowest key. */
export function expeditionBackdrop(level: number, byLevel: Record<string, string>): string {
  const keys = Object.keys(byLevel).map(Number).sort((a, b) => a - b);
  const key = [...keys].reverse().find(entry => entry <= level) ?? keys[0];
  return byLevel[String(key)];
}
