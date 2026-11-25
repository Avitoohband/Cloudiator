import type { OwnerLooks, PaidLooks } from '@contracts/reads';
import { isSku } from '@contracts/payments';
import { isSeasonBanner, isSeasonReward } from './season-pass';

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
/** Absent on older SQL. A present but unknown choice displays None, without reviving a legacy banner. */
export function publicLooksOf(raw: unknown): PaidLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  return { banner: record(raw) && (raw.banner === 'supporter' || raw.banner === 'arena' || isSeasonBanner(raw.banner)) ? raw.banner : null,
    pet: record(raw) && (raw.pet === 'camp-dog' || raw.pet === 'ember-hound') ? raw.pet : null };
}
export function ownerLooksOf(raw: unknown): OwnerLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  const owned = Array.isArray(value.owned) ? [...new Set(value.owned.filter(item => isSku(item) || isSeasonReward(item)))] : [];
  const displayed = publicLooksOf(value)!;
  const banner = displayed.banner === 'arena' || (displayed.banner === 'supporter' && owned.includes('supporter-banner'))
    || (isSeasonBanner(displayed.banner) && owned.includes(displayed.banner));
  return { banner: value.banner === null ? null : banner ? displayed.banner : 'none',
    pet: displayed.pet && owned.includes(displayed.pet) ? displayed.pet : null, owned,
    bagSlotsBought: Number.isSafeInteger(value.bagSlotsBought) && Number(value.bagSlotsBought) >= 0 && Number(value.bagSlotsBought) <= 3 ? Number(value.bagSlotsBought) : 0 };
}
