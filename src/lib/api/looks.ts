import type { OwnerLooks, PaidLooks } from '@contracts/reads';
import { isSku } from '@contracts/payments';
import { isSkinId, SKINS } from '@domain/skins';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** Absent on older SQL. A present but unknown choice displays None, without reviving a legacy banner. */
export function publicLooksOf(raw: unknown): PaidLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  return { banner: record(raw) && (raw.banner === 'supporter' || raw.banner === 'arena') ? raw.banner : null,
    pet: record(raw) && raw.pet === 'camp-dog' ? raw.pet : null,
    ...(record(raw) && Object.hasOwn(raw, 'skin') ? { skin: isSkinId(raw.skin) ? raw.skin : null } : {}) };
}
export function ownerLooksOf(raw: unknown): OwnerLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  const owned = Array.isArray(value.owned) ? [...new Set(value.owned.filter(isSku))] : [];
  return { banner: value.banner === null ? null : value.banner === 'arena' ? 'arena' : value.banner === 'supporter' && owned.includes('supporter-banner') ? 'supporter' : 'none',
    pet: value.pet === 'camp-dog' && owned.includes('camp-dog') ? 'camp-dog' : null, owned,
    ...(Object.hasOwn(value, 'skin') ? { skin: isSkinId(value.skin) && owned.includes(SKINS[value.skin].sku) ? value.skin : null } : {}),
    ...(Object.hasOwn(value, 'refundedSkin') ? { refundedSkin: isSkinId(value.refundedSkin) ? value.refundedSkin : null } : {}),
    bagSlotsBought: Number.isSafeInteger(value.bagSlotsBought) && Number(value.bagSlotsBought) >= 0 && Number(value.bagSlotsBought) <= 3 ? Number(value.bagSlotsBought) : 0 };
}
