import type { OwnerLooks, PaidLooks } from '@contracts/reads';
import { isSku } from '@contracts/payments';
import { isSkinId, SKINS } from '@domain/skins';
import { isSeasonBanner, isSeasonReward } from './season-pass';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** Absent on older SQL. A present but unknown choice displays None, without reviving a legacy banner. */
export function publicLooksOf(raw: unknown): PaidLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  return { banner: value.banner === 'supporter' || value.banner === 'arena' || isSeasonBanner(value.banner) ? value.banner : null,
    pet: value.pet === 'camp-dog' || value.pet === 'ember-hound' ? value.pet : null,
    ...(Object.hasOwn(value, 'skin') ? { skin: isSkinId(value.skin) ? value.skin : null } : {}) };
}
export function ownerLooksOf(raw: unknown): OwnerLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  // The contract's pet may name a reward this client cannot show yet (2.0.2's deer, until Task 5); compare in the contract's type.
  const owned: OwnerLooks['owned'] = Array.isArray(value.owned) ? [...new Set(value.owned.filter(item => isSku(item) || isSeasonReward(item)))] : [];
  const displayed = publicLooksOf(value)!;
  const banner = displayed.banner === 'arena' || (displayed.banner === 'supporter' && owned.includes('supporter-banner'))
    || (isSeasonBanner(displayed.banner) && owned.includes(displayed.banner));
  return { banner: value.banner === null ? null : banner ? displayed.banner : 'none',
    pet: displayed.pet && owned.includes(displayed.pet) ? displayed.pet : null, owned,
    ...(Object.hasOwn(displayed, 'skin') ? { skin: displayed.skin && owned.includes(SKINS[displayed.skin].sku) ? displayed.skin : null } : {}),
    ...(Object.hasOwn(value, 'refundedSkin') ? { refundedSkin: isSkinId(value.refundedSkin) ? value.refundedSkin : null } : {}),
    bagSlotsBought: Number.isSafeInteger(value.bagSlotsBought) && Number(value.bagSlotsBought) >= 0 && Number(value.bagSlotsBought) <= 3 ? Number(value.bagSlotsBought) : 0 };
}
