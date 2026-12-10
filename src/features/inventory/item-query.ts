/**
 * Search and sort for the Inventory and the Shops (Patch 1.9, the approved search mockup): one pure helper both panels use.
 * A query is a case-insensitive part of the name (trimmed; empty matches everything). A sort is stable, so ties keep the
 * panel's default order. Each sort starts in its usual direction (Newest first; Level, Price and Name ascend; Damage, Armor, Weight and
 * Sell value descend), and the arrow beside Sort turns it around (Avi, 9 Dec 2026; approved mockup "Sort up or down", 2.0.3).
 */
export type SortKey = 'newest' | 'level' | 'price' | 'name' | 'damage' | 'armor' | 'weight' | 'sell';
/** A sort's order: `asc` low to high (A to Z, oldest first), `desc` high to low (newest first). */
export type SortDirection = 'asc' | 'desc';

/** What a cell offers the query: its name and the numbers a sort reads (null where a cell has none, as the Arena banner has no stats). */
export type Queryable = {
  name: string; level?: number | null; price?: number | null; damage?: number | null; armor?: number | null; weight?: number | null; sell?: number | null;
};

export const SHOP_SORTS: readonly [SortKey, string][] = [['level', 'Level'], ['price', 'Price'], ['name', 'Name'], ['damage', 'Damage'], ['armor', 'Armor'], ['weight', 'Weight']];
export const INVENTORY_SORTS: readonly [SortKey, string][] = [['newest', 'Newest'], ['level', 'Level'], ['name', 'Name'], ['damage', 'Damage'], ['armor', 'Armor'], ['weight', 'Weight'], ['sell', 'Sell value']];

/** Each sort's usual direction, and the words for it and for the order the arrow turns it to. */
const SORTS: Record<SortKey, { direction: SortDirection; words: [usual: string, turned: string] }> = {
  newest: { direction: 'desc', words: ['Newest first', 'Oldest first'] }, level: { direction: 'asc', words: ['Lowest first', 'Highest first'] },
  price: { direction: 'asc', words: ['Cheapest first', 'Dearest first'] }, name: { direction: 'asc', words: ['A to Z', 'Z to A'] },
  damage: { direction: 'desc', words: ['Highest first', 'Lowest first'] }, armor: { direction: 'desc', words: ['Highest first', 'Lowest first'] },
  weight: { direction: 'desc', words: ['Heaviest first', 'Lightest first'] }, sell: { direction: 'desc', words: ['Highest first', 'Lowest first'] },
};

/** The direction a sort starts in. */
export const naturalDirection = (sort: SortKey): SortDirection => SORTS[sort].direction;

/** The order in words, as the arrow's name says it: "Newest first", "A to Z", "Dearest first". */
export const sortOrderLabel = (sort: SortKey, direction: SortDirection): string => SORTS[sort].words[direction === SORTS[sort].direction ? 0 : 1];

export const matchesQuery = (name: string, query: string) => {
  const needle = query.trim().toLowerCase();
  return needle === '' || name.toLowerCase().includes(needle);
};

/**
 * The cells whose name matches, in the sort's order and direction (its usual one when none is given). Newest is the list's own order, and
 * turned it is that order reversed. A cell with no value for the sorted field goes after every cell that has one, in either direction.
 */
export function queryItems<T>(list: readonly T[], view: (cell: T) => Queryable, query: string, sort: SortKey,
  order: SortDirection = naturalDirection(sort)): T[] {
  const matches = list.filter(cell => matchesQuery(view(cell).name, query));
  if (sort === 'newest') return order === 'desc' ? matches : matches.reverse();
  const field: keyof Queryable = sort, direction = order === 'asc' ? 1 : -1;
  const value = (cell: T) => view(cell)[field] ?? null;
  return matches.map((cell, index) => ({ cell, index, key: value(cell) })).sort((a, b) => {
    if (a.key === null || b.key === null) return a.key === b.key ? a.index - b.index : a.key === null ? 1 : -1;
    const order = typeof a.key === 'string' || typeof b.key === 'string' ? String(a.key).localeCompare(String(b.key), 'en') : a.key - b.key;
    return order * direction || a.index - b.index;
  }).map(entry => entry.cell);
}
