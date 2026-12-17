// 2.0.4 weapon skins and dyes: the part of a worn look that draws right now. A dye draws only while its color runs
// (`endsAtMs > nowMs`), so every screen stops drawing it at its end, without a reload or a world update; a screen re-plans at
// `dyeWait(nextDyeEndMs(...))`. Pure: the caller passes the time. Layer resolution is in actors.ts (`layersFor`, `lookFor`).
import type { WornExtras } from '@contracts/reads';
import { isDyeId, type DyeId } from '@domain/dyes';
import { isWeaponSkinId, type WeaponSkinId } from '@domain/weapon-skins';

/** The extras a look draws at one moment: the worn weapon skin, each running dye's color, and the two eyes (weapon, shield). */
export type ActiveExtras = { weaponSkin: WeaponSkinId | null; armorDye: DyeId | null; weaponDye: DyeId | null; showWeapon: boolean; showShield: boolean };

/** Today's look: no weapon skin, no dye, both eyes off. */
export const NO_EXTRAS: ActiveExtras = Object.freeze({ weaponSkin: null, armorDye: null, weaponDye: null, showWeapon: false, showShield: false });

/** The longest a screen waits before it re-checks dye ends, so a 30-day timeout never overflows `setTimeout` (about 24.8 days). */
export const DYE_RECHECK_MS = 3_600_000;

type Dye = WornExtras['armorDye'];
/** A known color's end time; null for no dye, an unknown color or a bad end. */
const endOf = (dye: Dye): number | null => dye && isDyeId(dye.color) && Number.isFinite(dye.endsAtMs) ? dye.endsAtMs : null;
const running = (dye: Dye, nowMs: number): DyeId | null => {
  const end = endOf(dye);
  return dye && end !== null && end > nowMs ? dye.color : null;
};

/**
 * What a public or owner look draws at `nowMs`. A dye whose `endsAtMs <= nowMs` has ended and is dropped (Review Focus 5: equal
 * to now is ended). An unknown weapon skin or color draws nothing, and an eye is on only when it is `true`.
 */
export function activeExtras(looks: WornExtras | undefined, nowMs: number): ActiveExtras {
  if (!looks) return NO_EXTRAS;
  return {
    weaponSkin: isWeaponSkinId(looks.weaponSkin) ? looks.weaponSkin : null,
    armorDye: running(looks.armorDye, nowMs),
    weaponDye: running(looks.weaponDye, nowMs),
    showWeapon: looks.showWeapon === true,
    showShield: looks.showShield === true,
  };
}

/** The earliest end after `nowMs` of any dye the given looks wear, or null when none is still running. */
export function nextDyeEndMs(looks: readonly (WornExtras | undefined)[], nowMs: number): number | null {
  let next: number | null = null;
  for (const look of looks) for (const dye of [look?.armorDye, look?.weaponDye]) {
    const end = endOf(dye);
    if (end !== null && end > nowMs && (next === null || end < next)) next = end;
  }
  return next;
}

/**
 * How long a screen waits before it re-plans its looks: until the next dye end, at most `DYE_RECHECK_MS`, never negative. Null
 * when no dye is running (nothing to wait for).
 */
export function dyeWait(nextEndMs: number | null, nowMs: number): number | null {
  return nextEndMs === null ? null : Math.max(0, Math.min(nextEndMs - nowMs, DYE_RECHECK_MS));
}
