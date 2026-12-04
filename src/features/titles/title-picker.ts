// The rows of "Choose your title" (patch 1.7, spec "The picker" and "Progress"; the approved mockup, section 4): the titles by family in
// the catalog's order, Earned (the titles held) or All (the titles shown, with progress for locked titles), the counts on the two buttons,
// and the status line after a wear. Held ids this client does not know are shown nowhere (Review Focus 1); a counter the owner read
// leaves out counts 0 (`progressText`).
import type { OwnerState } from '@contracts/reads';
import { TITLE_CATALOG, TITLE_FAMILIES, titleById } from '@domain/titles';
import { progressShare, progressText, titleName } from './title-text';

export type PickerRow = { id: string; name: string; rule: string; earned: boolean; progress: string | null; share: number };
export type PickerGroup = { family: string; rows: PickerRow[] };

/** The "Wear nothing" choice's line. */
export const NO_TITLE_LINE = 'Show your name only.';
/** All's last line: the titles of the later patches. */
export const LATER_TITLES = '4 more arrive later: 2 in the Deep, Outfitter with the new gear, and Legend-Bearer if a Legendary rarity ever comes.';

export type CrossoverTitleState = { phase: 'announced' | 'active' | 'ended'; titleId: string | null; days: number | null };

/** Limited titles without a holding appear only while their event is active. */
const shownTo = (held: ReadonlySet<string>, rulesVersion?: string, event?: CrossoverTitleState | null) => TITLE_CATALOG.filter(title => {
  if (held.has(title.id)) return true;
  switch (title.measure) {
    case 'award': case 'pioneer-release': case 'season-pass': return false;
    case 'event-expedition-days': return event?.phase === 'active' && event.titleId === title.id;
    case 'deep-depth-30': return rulesVersion === 'v4';
    default: return true;
  }
});

/** The known title ids the owner holds. */
const heldIds = (owner: Pick<OwnerState, 'titles'>): Set<string> => new Set(owner.titles.map(title => title.id).filter(id => titleById(id) !== null));

/**
 * The families in the picker's order (empty ones left out), each with its titles in the catalog's order: in `'earned'` the titles held, in
 * `'all'` every title visible to this owner. An earned row has no progress and a full bar; a locked one its progress line and bar.
 */
export function pickerGroups(owner: Pick<OwnerState, 'titles' | 'titleProgress' | 'progression' | 'rulesVersion'>,
  view: 'earned' | 'all', event?: CrossoverTitleState | null): PickerGroup[] {
  const held = heldIds(owner);
  const progress = { ...owner.titleProgress, 'event-expedition-days': event?.days ?? 0 };
  return TITLE_FAMILIES.map(family => ({
    family: family.name,
    rows: shownTo(held, owner.rulesVersion, event).filter(title => title.family === family.id && (view === 'all' || held.has(title.id))).map(title => {
      const earned = held.has(title.id);
      return { id: title.id, name: title.name, rule: title.rule, earned, progress: earned ? null : progressText(title, progress, owner.progression.level),
        share: earned ? 1 : progressShare(title, progress) };
    }),
  })).filter(group => group.rows.length > 0);
}

/** The numbers on Earned and All are the titles held and the titles shown. */
export function pickerCounts(owner: Pick<OwnerState, 'titles' | 'rulesVersion'>, event?: CrossoverTitleState | null): { earned: number; all: number } {
  const held = heldIds(owner);
  return { earned: held.size, all: shownTo(held, owner.rulesVersion, event).length };
}

/** The status line after a wear: "You now wear {name}." or "You now wear no title." (an id this client does not know is none). */
export function wornStatus(id: string | null): string {
  const name = titleName(id);
  return name === null ? 'You now wear no title.' : `You now wear ${name}.`;
}
