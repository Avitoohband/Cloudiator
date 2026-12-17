import type { DyeOn, DyeStock, OwnerLooks, PaidLooks, WornExtras } from '@contracts/reads';
import { isSku } from '@contracts/payments';
import { DYE_IDS, isDyeId, type DyeId } from '@domain/dyes';
import { isWeaponSkinId } from '@domain/weapon-skins';
import { isSkinId, SKINS } from '@domain/skins';
import { isSeasonBanner, isSeasonPet, isSeasonReward } from './season-pass';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const wholeMs = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const dyeOn = (value: unknown): DyeOn | undefined => record(value) && isDyeId(value.color) && wholeMs(value.endsAtMs) ? { color: value.color, endsAtMs: value.endsAtMs } : undefined;
/** 2.0.4: tolerant. A key stays absent when the payload lacks it; an unknown skin id reads null; an unknown dye or a bad end time drops that dye. */
export function wornExtrasOf(raw: unknown): WornExtras {
  const value = record(raw) ? raw : {};
  const armorDye = dyeOn(value.armorDye), weaponDye = dyeOn(value.weaponDye);
  return { ...(Object.hasOwn(value, 'weaponSkin') ? { weaponSkin: isWeaponSkinId(value.weaponSkin) ? value.weaponSkin : null } : {}),
    ...(armorDye ? { armorDye } : {}), ...(weaponDye ? { weaponDye } : {}),
    ...(typeof value.showWeapon === 'boolean' ? { showWeapon: value.showWeapon } : {}),
    ...(typeof value.showShield === 'boolean' ? { showShield: value.showShield } : {}) };
}
/** 2.0.4: unused counts and running end times by color; an unknown color or a bad number is dropped. Absent stays undefined. */
export function dyeStockOf(raw: unknown): DyeStock | undefined {
  if (!record(raw)) return undefined;
  const unused: Partial<Record<DyeId, number>> = {}, running: Partial<Record<DyeId, number>> = {};
  const from = (source: unknown, into: Partial<Record<DyeId, number>>, keep: (n: number) => boolean) => {
    if (!record(source)) return;
    for (const color of DYE_IDS) { const n = source[color]; if (wholeMs(n) && keep(n)) into[color] = n; }
  };
  from(raw.unused, unused, n => n > 0); from(raw.running, running, () => true);
  return { unused, running };
}
/** Absent on older SQL. A present but unknown choice displays None, without reviving a legacy banner. */
export function publicLooksOf(raw: unknown): PaidLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  return { banner: value.banner === 'supporter' || value.banner === 'arena' || isSeasonBanner(value.banner) ? value.banner : null,
    pet: value.pet === 'camp-dog' || isSeasonPet(value.pet) ? value.pet : null,
    ...(Object.hasOwn(value, 'skin') ? { skin: isSkinId(value.skin) ? value.skin : null } : {}), ...wornExtrasOf(value) };
}
export function ownerLooksOf(raw: unknown): OwnerLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  const owned: OwnerLooks['owned'] = Array.isArray(value.owned) ? [...new Set(value.owned.filter(item => isSku(item) || isSeasonReward(item)))] : [];
  const displayed = publicLooksOf(value)!;
  const banner = displayed.banner === 'arena' || (displayed.banner === 'supporter' && owned.includes('supporter-banner'))
    || (isSeasonBanner(displayed.banner) && owned.includes(displayed.banner));
  const { weaponSkin, armorDye, weaponDye, showWeapon, showShield } = displayed;
  const dyes = dyeStockOf(value.dyes);
  return { banner: value.banner === null ? null : banner ? displayed.banner : 'none',
    pet: displayed.pet && owned.includes(displayed.pet) ? displayed.pet : null, owned,
    ...(Object.hasOwn(displayed, 'skin') ? { skin: displayed.skin && owned.includes(SKINS[displayed.skin].sku) ? displayed.skin : null } : {}),
    ...(Object.hasOwn(value, 'refundedSkin') ? { refundedSkin: isSkinId(value.refundedSkin) ? value.refundedSkin : null } : {}),
    ...(weaponSkin !== undefined ? { weaponSkin: weaponSkin && owned.includes(`weapon-skin:${weaponSkin}` as OwnerLooks['owned'][number]) ? weaponSkin : null } : {}),
    ...(armorDye ? { armorDye } : {}), ...(weaponDye ? { weaponDye } : {}),
    ...(showWeapon !== undefined ? { showWeapon } : {}), ...(showShield !== undefined ? { showShield } : {}), ...(dyes ? { dyes } : {}),
    bagSlotsBought: Number.isSafeInteger(value.bagSlotsBought) && Number(value.bagSlotsBought) >= 0 && Number(value.bagSlotsBought) <= 3 ? Number(value.bagSlotsBought) : 0 };
}
