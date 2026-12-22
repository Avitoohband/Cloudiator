import type { ItemInstance } from '@contracts/reads';
import { catalogItem } from '@domain/catalog';
import type { EffectId } from './sound-manifest';

/** The weapon kinds that ring wood when worn; every other weapon (and the sword) rings metal. */
const WOODEN_WEAPONS: ReadonlySet<string> = new Set(['axe', 'spear', 'bow']);

/**
 * The sound of wearing a piece (2.0.6 Task 18): a sword and any weapon the list does not name ring metal, an axe, spear or bow ring wood,
 * and every other piece (a body, head, feet or off-hand piece) rattles plate. The group comes from the catalog's template and slot, never from
 * the name on screen: the 2.0 pool's weapons carry their own names, so their arena template says what kind they are. A piece the catalog
 * no longer knows plays metal rather than nothing.
 */
export function wearSound(item: Pick<ItemInstance, 'catalogId' | 'catalogVersion'>): EffectId {
  const entry = catalogItem(item.catalogVersion, item.catalogId);
  if (entry && entry.slot !== 'weapon') return 'wear-plate';
  return entry && WOODEN_WEAPONS.has(entry.arenaTemplate ?? entry.templateId) ? 'wear-wood' : 'wear-metal';
}

/** The sound a trade command makes once the server accepts it; none for a command that has no sound of its own (Buy back is silent). */
export function tradeSound(kind: string): EffectId | null {
  return kind === 'sell-item' ? 'sell' : kind === 'salvage-item' ? 'salvage' : kind === 'discard-item' ? 'discard' : null;
}
