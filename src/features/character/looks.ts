import type { FreeChangeResult, SetLooksCommand } from '@contracts/commands';
import type { OwnerState, PaidLooks, WorldSnapshot } from '@contracts/reads';
import { isPetId, PET_IDS, type PetId } from '@domain/pets';
import { isSkinId, SKINS, type SkinId } from '@domain/skins';
import { isWeaponSkinId, isWeaponSkinSku, weaponSkinOf, type WeaponSkinId } from '@domain/weapon-skins';
import { locationKind } from '@/game/actors';
import { isSeasonBanner } from '@/lib/api/season-pass';

type LooksChoice = Pick<SetLooksCommand, 'banner' | 'pet' | 'skin' | 'weaponSkin' | 'armorDye' | 'weaponDye' | 'showWeapon' | 'showShield'>;
const skinIds = Object.keys(SKINS).filter(isSkinId);

export function looksFor(owner: OwnerState) {
  const arena = owner.ownedCosmetics.some(item => item.catalogId === 'banner');
  const owned = owner.looks?.owned ?? [];
  const supporter = owned.includes('supporter-banner'), dog = owned.includes('camp-dog');
  // 2.0.7: the six pets the account owns, in the game's order (a pet's own sku is its id).
  const pets: PetId[] = PET_IDS.filter(pet => (owned as readonly string[]).includes(pet));
  const seasonBanners = owned.filter(isSeasonBanner);
  const chosen = owner.looks?.banner, chosenPet = owner.looks?.pet;
  const banner: NonNullable<SetLooksCommand['banner']> = chosen === undefined || chosen === null ? arena ? 'arena' : 'none'
    : (chosen === 'arena' && arena) || (chosen === 'supporter' && supporter) || (isSeasonBanner(chosen) && seasonBanners.includes(chosen)) ? chosen : 'none';
  const pet: NonNullable<SetLooksCommand['pet']> = isPetId(chosenPet) && pets.includes(chosenPet) ? chosenPet : 'none';
  const skins = skinIds.filter(id => owned.includes(SKINS[id].sku));
  const skin = owner.looks?.skin;
  // 2.0.4: owned weapon skins, the worn one if still owned, the dye colors worn (an ended one still names its color until cleared) and the eyes.
  const weaponSkins: WeaponSkinId[] = owned.filter(isWeaponSkinSku).map(weaponSkinOf);
  const worn = owner.looks?.weaponSkin, weaponSkin = isWeaponSkinId(worn) && weaponSkins.includes(worn) ? worn : null;
  return { arena, supporter, dog, pets, seasonBanners, banner, pet, skins, skin: isSkinId(skin) && skins.includes(skin) ? skin : null,
    weaponSkins, weaponSkin, armorDye: owner.looks?.armorDye?.color ?? null, weaponDye: owner.looks?.weaponDye?.color ?? null,
    showWeapon: owner.looks?.showWeapon === true, showShield: owner.looks?.showShield === true };
}
/** A no-op or unowned choice never spends a command. SQL still enforces ownership and the action cap. */
export function looksCommand(owner: OwnerState, choice: LooksChoice, operationId: string): SetLooksCommand | null {
  const current = looksFor(owner);
  const { banner, pet, skin, weaponSkin, armorDye, weaponDye, showWeapon, showShield } = choice;
  if ((banner === undefined || banner === current.banner) && (pet === undefined || pet === current.pet) && (skin === undefined || skin === current.skin)
    && (weaponSkin === undefined || weaponSkin === current.weaponSkin) && (armorDye === undefined || armorDye === current.armorDye)
    && (weaponDye === undefined || weaponDye === current.weaponDye) && (showWeapon === undefined || showWeapon === current.showWeapon)
    && (showShield === undefined || showShield === current.showShield)) return null;
  if ((banner === 'arena' && !current.arena) || (banner === 'supporter' && !current.supporter)
    || (isSeasonBanner(banner) && !current.seasonBanners.includes(banner)) || (isPetId(pet) && !current.pets.includes(pet))
    || (skin != null && !current.skins.includes(skin)) || (weaponSkin != null && !current.weaponSkins.includes(weaponSkin))) return null;
  // An older server requires both legacy fields and has no skin selection.
  if (owner.looks?.skin === undefined && skin === undefined && weaponSkin === undefined && armorDye === undefined && weaponDye === undefined
    && showWeapon === undefined && showShield === undefined) {
    return { kind: 'set-looks', operationId, banner: banner ?? current.banner, pet: pet ?? current.pet };
  }
  return { kind: 'set-looks', operationId, ...choice };
}
export const profileBanner = (looks: PaidLooks | undefined, legacy: boolean): PaidLooks['banner'] => looks === undefined ? legacy ? 'arena' : null : looks.banner;

/**
 * The next owner read can revoke a look before the public world catches up. Only the banner, the pet, its coat and place in camp and the
 * skin cross; the rest of the world's looks (the weapon look, the shown weapon and shield, the dyes) stay as the world has them. 2.0.7: the worn pet keeps
 * its coat (the owner's saved coat for that pet, else the public one while it is the same pet) and, while it is the same pet, its place in camp.
 * While the owner is away on a trip, the camp shows the pet, its coat and whether it stayed as the trip started (SQL74's projection, the same
 * for every viewer): the owner's own camp keeps the world's, dropping only a pet or coat the account no longer owns. Everyone's world drops
 * it too: a refund or revocation updates the entitlement, whose trigger re-projects the actor (SQL40 project_changed_character), and the
 * projection shows a trip's pet and coat only while private.owns_payment_look holds; the owned list applies the same active-entitlement test.
 */
export function withOwnerLooks(world: WorldSnapshot | null, owner: OwnerState | null): WorldSnapshot | null {
  if (!world || !owner?.looks) return world;
  const equipped = looksFor(owner);
  const own = world.actors.find(actor => actor.gladiatorId === owner.gladiatorId);
  if (!own) return world;
  const onTrip = !own.resting && locationKind(own.location) === 'away';
  const tripPet = own.looks?.pet ?? null;
  const banner = equipped.banner === 'none' ? null : equipped.banner;
  const pet = onTrip ? tripPet !== null && equipped.pets.includes(tripPet) ? tripPet : null : equipped.pet === 'none' ? null : equipped.pet;
  const skin = owner.looks.skin === undefined ? own.looks?.skin : equipped.skin;
  const samePet = pet !== null && own.looks?.pet === pet;
  const tripCoat = samePet && own.looks?.petCoat && (owner.looks.owned as readonly string[]).includes(`coat:${pet}:${own.looks.petCoat}`) ? own.looks.petCoat : undefined;
  const petCoat = pet === null ? undefined : onTrip ? tripCoat : owner.looks.pets ? owner.looks.pets[pet]?.coat ?? undefined : samePet ? own.looks?.petCoat : undefined;
  const petInCamp = samePet && own.looks?.petInCamp === true ? true : undefined;
  if (own.looks?.banner === banner && own.looks?.pet === pet && own.looks?.skin === skin && (own.looks?.petCoat ?? undefined) === petCoat
    && (own.looks?.petInCamp === true) === (petInCamp === true)) return world;
  // 2.0.7 final review: start from the world's own looks, so the weapon look, the shown weapon and shield and the dyes stay until the
  // world read catches up (a coat Save no longer hides them for a moment); only the fields above are the owner state's.
  const { petCoat: _coat, petInCamp: _inCamp, ...rest } = own.looks ?? {};
  return { ...world, actors: world.actors.map(actor => actor.gladiatorId !== owner.gladiatorId ? actor : { ...actor,
    looks: { ...rest, banner, pet, ...(petCoat ? { petCoat } : {}), ...(petInCamp ? { petInCamp } : {}), ...(skin === undefined ? {} : { skin }) } }) };
}

export function skinRefundTransition(previous: { gladiatorId: string; skin: SkinId | null } | null, owner: OwnerState | null): boolean {
  if (!previous?.skin || previous.gladiatorId !== owner?.gladiatorId || !owner.looks) return false;
  return owner.looks.skin === null && owner.looks.refundedSkin === previous.skin && !owner.looks.owned.includes(SKINS[previous.skin].sku);
}

/** A confirmed save remains confirmed if its follow-up read is temporarily unavailable. */
export async function saveLooks<T>(command: SetLooksCommand, send: (command: SetLooksCommand) => Promise<FreeChangeResult<T>>, refresh: () => Promise<void>): Promise<FreeChangeResult<T>> {
  const result = await send(command);
  // A saved choice, or a look the server says is no longer the player's (refunded): read the owner again so every surface agrees.
  if (result.ok || result.code === 'not-found') { try { await refresh(); } catch { /* A later owner read catches up; never report a saved choice as unsaved. */ } }
  return result;
}
