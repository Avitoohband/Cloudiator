import type { FreeChangeResult, SetLooksCommand } from '@contracts/commands';
import type { OwnerState, PaidLooks, WorldSnapshot } from '@contracts/reads';
import { isSeasonBanner } from '@/lib/api/season-pass';

export function looksFor(owner: OwnerState) {
  const arena = owner.ownedCosmetics.some(item => item.catalogId === 'banner');
  const owned = owner.looks?.owned ?? [];
  const supporter = owned.includes('supporter-banner'), dog = owned.includes('camp-dog'), hound = owned.includes('ember-hound');
  const seasonBanners = owned.filter(isSeasonBanner);
  const chosen = owner.looks?.banner, chosenPet = owner.looks?.pet;
  const banner: SetLooksCommand['banner'] = chosen === undefined || chosen === null ? arena ? 'arena' : 'none'
    : (chosen === 'arena' && arena) || (chosen === 'supporter' && supporter) || (isSeasonBanner(chosen) && seasonBanners.includes(chosen)) ? chosen : 'none';
  const pet: SetLooksCommand['pet'] = (chosenPet === 'camp-dog' && dog) || (chosenPet === 'ember-hound' && hound) ? chosenPet : 'none';
  return { arena, supporter, dog, hound, seasonBanners, banner, pet };
}
/** A no-op or unowned choice never spends a command. SQL still enforces ownership and the action cap. */
export function looksCommand(owner: OwnerState, choice: Partial<Pick<SetLooksCommand, 'banner' | 'pet'>>, operationId: string): SetLooksCommand | null {
  const current = looksFor(owner), banner = choice.banner ?? current.banner, pet = choice.pet ?? current.pet;
  if ((banner === current.banner && pet === current.pet) || (banner === 'arena' && !current.arena) || (banner === 'supporter' && !current.supporter)
    || (isSeasonBanner(banner) && !current.seasonBanners.includes(banner)) || (pet === 'camp-dog' && !current.dog) || (pet === 'ember-hound' && !current.hound)) return null;
  return { kind: 'set-looks', operationId, banner, pet };
}
export const profileBanner = (looks: PaidLooks | undefined, legacy: boolean): PaidLooks['banner'] => looks === undefined ? legacy ? 'arena' : null : looks.banner;

/** The next owner read can revoke a look before the public world catches up. Only the two equipped public fields cross. */
export function withOwnerLooks(world: WorldSnapshot | null, owner: OwnerState | null): WorldSnapshot | null {
  if (!world || !owner?.looks) return world;
  const equipped = looksFor(owner);
  const banner = equipped.banner === 'none' ? null : equipped.banner, pet = equipped.pet === 'none' ? null : equipped.pet;
  const own = world.actors.find(actor => actor.gladiatorId === owner.gladiatorId);
  if (!own || (own.looks?.banner === banner && own.looks?.pet === pet)) return world;
  return { ...world, actors: world.actors.map(actor => actor.gladiatorId !== owner.gladiatorId ? actor : { ...actor,
    looks: { banner, pet } }) };
}

/** A confirmed save remains confirmed if its follow-up read is temporarily unavailable. */
export async function saveLooks<T>(command: SetLooksCommand, send: (command: SetLooksCommand) => Promise<FreeChangeResult<T>>, refresh: () => Promise<void>): Promise<FreeChangeResult<T>> {
  const result = await send(command);
  if (result.ok) { try { await refresh(); } catch { /* A later owner read catches up; never report a saved choice as unsaved. */ } }
  return result;
}
