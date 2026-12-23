import type { DyeOn, DyeStock, OwnerLooks, PaidLooks, WornExtras } from '@contracts/reads';
import { isSku } from '@contracts/payments';
import { DYE_IDS, isDyeId, type DyeId } from '@domain/dyes';
import { isPetId, PET_COATS, petLineOf, petNameOf, type PetId, type PetWords } from '@domain/pets';
import { isWeaponSkinId } from '@domain/weapon-skins';
import { isSkinId, SKINS } from '@domain/skins';
import { isSeasonBanner, isSeasonReward } from './season-pass';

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
/** 2.0.7: the coat id when `pet` has a coat of that id, else null (the pet's own colors): a newer server's coat is dropped. */
export const knownPetCoat = (pet: PetId, coat: unknown): string | null => typeof coat === 'string' && Object.hasOwn(PET_COATS[pet], coat) ? coat : null;
/** The most lines a pet has (SQL74's `private.valid_pet_lines`). */
const PET_LINES = 3;
/**
 * 2.0.7: one pet's words as this client may show them, always as plain text: the name when it is already trimmed and keeps the name rule,
 * else null (its kind shows); each line that is already trimmed and safe (`petLineOf`), at most three; the coat as `knownPetCoat`. Anything
 * else, a newer server's or a malformed value, is dropped, never an error.
 */
export function petWordsOf(pet: PetId, raw: unknown): PetWords {
  const value = record(raw) ? raw : {};
  const name = typeof value.name === 'string' && petNameOf(value.name) === value.name ? value.name : null;
  const lines = Array.isArray(value.lines) ? value.lines.filter((line): line is string => typeof line === 'string' && petLineOf(line) === line).slice(0, PET_LINES) : [];
  return { name, lines, coat: knownPetCoat(pet, value.coat) };
}
/**
 * Absent on older SQL. A present but unknown choice displays None, without reviving a legacy banner. 2.0.7: any of the six pets; `petCoat`
 * (a coat that pet has) and `petInCamp` (only `true`) are kept only beside a shown pet, and stay absent otherwise, as from an older server.
 */
export function publicLooksOf(raw: unknown): PaidLooks | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = record(raw) ? raw : {};
  const pet = isPetId(value.pet) ? value.pet : null, petCoat = pet ? knownPetCoat(pet, value.petCoat) : null;
  return { banner: value.banner === 'supporter' || value.banner === 'arena' || isSeasonBanner(value.banner) ? value.banner : null,
    pet, ...(petCoat ? { petCoat } : {}), ...(pet && value.petInCamp === true ? { petInCamp: true } : {}),
    ...(Object.hasOwn(value, 'skin') ? { skin: isSkinId(value.skin) ? value.skin : null } : {}), ...wornExtrasOf(value) };
}
/** 2.0.7: the owner's pets' words by pet (a newer server's pet or a malformed entry dropped), each coat kept only while owned. */
function ownerPetsOf(raw: unknown, owned: readonly string[]): Partial<Record<PetId, PetWords>> {
  const pets: Partial<Record<PetId, PetWords>> = {};
  if (!record(raw)) return pets;
  for (const [pet, entry] of Object.entries(raw)) {
    if (!isPetId(pet) || !record(entry)) continue;
    const words = petWordsOf(pet, entry);
    pets[pet] = { ...words, coat: words.coat !== null && owned.includes(`coat:${pet}:${words.coat}`) ? words.coat : null };
  }
  return pets;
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
    // 2.0.7: absent from an older server (Comes along, no words), and when malformed.
    ...(typeof value.petStays === 'boolean' ? { petStays: value.petStays } : {}), ...(record(value.pets) ? { pets: ownerPetsOf(value.pets, owned) } : {}),
    bagSlotsBought: Number.isSafeInteger(value.bagSlotsBought) && Number(value.bagSlotsBought) >= 0 && Number(value.bagSlotsBought) <= 3 ? Number(value.bagSlotsBought) : 0 };
}
