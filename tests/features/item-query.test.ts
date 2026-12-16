import { expect, test } from 'vitest';
import { INVENTORY_SORTS, SHOP_SORTS, matchesQuery, naturalDirection, queryItems, sortOrderLabel, type Queryable, type SortKey } from '../../src/features/inventory/item-query';

type Cell = Queryable & { id: string };
const cell = (id: string, name: string, rest: Partial<Queryable> = {}): Cell => ({ id, name, ...rest });
const cells: Cell[] = [
  cell('a', 'Sword', { level: 5, price: 120, damage: 9, armor: 0, weight: 4, sell: 30 }),
  cell('b', 'Axe', { level: 1, price: 40, damage: 8, armor: 0, weight: 6, sell: 10 }),
  cell('c', 'Heavy armor', { level: 1, price: 80, damage: 0, armor: 6, weight: 10, sell: 20 }),
  cell('d', 'Bow', { level: 5, price: 120, damage: 9, armor: 0, weight: 3, sell: null }),
  cell('e', 'Arena banner', { price: 50 }),
];
const ids = (list: Cell[]) => list.map(c => c.id).join('');
const sorted = (sort: SortKey, query = '') => ids(queryItems(cells, c => c, query, sort));

test('matching is a case-insensitive part of the name; the query is trimmed and empty matches all', () => {
  expect(matchesQuery('Heavy armor', 'ARM')).toBe(true);
  expect(matchesQuery('Heavy armor', '  vy a ')).toBe(true);
  expect(matchesQuery('Heavy armor', 'sword')).toBe(false);
  expect(matchesQuery('Sword', '')).toBe(true);
  expect(matchesQuery('Sword', '   ')).toBe(true);
  expect(ids(queryItems(cells, c => c, 'AR', 'newest'))).toBe('ce');
  expect(queryItems(cells, c => c, 'zzz', 'newest')).toEqual([]);
});

test('the default order keeps the list as it came', () => {
  expect(sorted('newest')).toBe('abcde');
});

test('Level, Price and Name ascend; ties keep the default order; a cell without the value goes last', () => {
  expect(sorted('level')).toBe('bcade'); // 1, 1, 5, 5, then the banner (no level)
  expect(sorted('price')).toBe('becad'); // 40, 50, 80, 120, 120 (a before d)
  expect(sorted('name')).toBe('ebdca'); // Arena banner, Axe, Bow, Heavy armor, Sword
});

test('Damage, Armor, Weight and Sell value descend; ties keep the default order; a cell without the value goes last', () => {
  expect(sorted('damage')).toBe('adbce'); // 9,9,8,0 then banner
  expect(sorted('armor')).toBe('cabde'); // 6 then three 0s in order, banner last
  expect(sorted('weight')).toBe('cbade'); // 10, 6, 4, 3, banner
  expect(sorted('sell')).toBe('acbde'); // 30,20,10, then null d and banner in order
});

// The sort arrow (Avi, 9 Dec 2026: "when sorting, should be ascending or decending option"; approved mockup "Sort up or down").
test('each sort starts in its usual direction', () => {
  expect(naturalDirection('newest')).toBe('desc');
  for (const key of ['level', 'price', 'name'] as const) expect(naturalDirection(key)).toBe('asc');
  for (const key of ['damage', 'armor', 'weight', 'sell'] as const) expect(naturalDirection(key)).toBe('desc');
  // Without a direction, a sort keeps its usual one.
  expect(ids(queryItems(cells, c => c, '', 'price', 'asc'))).toBe(sorted('price'));
  expect(ids(queryItems(cells, c => c, '', 'damage', 'desc'))).toBe(sorted('damage'));
});

test('the arrow turns any sort around; ties keep the default order and a cell without the value still goes last', () => {
  const turned = (sort: SortKey, direction: 'asc' | 'desc') => ids(queryItems(cells, c => c, '', sort, direction));
  expect(turned('newest', 'asc')).toBe('edcba'); // oldest first
  expect(turned('price', 'desc')).toBe('adceb'); // 120, 120 (a before d), 80, 50, 40
  expect(ids(queryItems([...cells, cell('f', 'Gift')], c => c, '', 'price', 'desc'))).toBe('adcebf');
  expect(turned('level', 'desc')).toBe('adbce'); // 5, 5, 1, 1, then the banner
  expect(turned('name', 'desc')).toBe('acdbe'); // Sword, Heavy armor, Bow, Axe, Arena banner
  expect(turned('damage', 'asc')).toBe('cbade'); // 0, 8, 9, 9, banner
  expect(turned('sell', 'asc')).toBe('bcade'); // 10, 20, 30, then null d and banner in order
});

test('the arrow says the order in words', () => {
  expect([sortOrderLabel('newest', 'desc'), sortOrderLabel('newest', 'asc')]).toEqual(['Newest first', 'Oldest first']);
  expect([sortOrderLabel('level', 'asc'), sortOrderLabel('level', 'desc')]).toEqual(['Lowest first', 'Highest first']);
  expect([sortOrderLabel('price', 'asc'), sortOrderLabel('price', 'desc')]).toEqual(['Cheapest first', 'Dearest first']);
  expect([sortOrderLabel('name', 'asc'), sortOrderLabel('name', 'desc')]).toEqual(['A to Z', 'Z to A']);
  expect([sortOrderLabel('damage', 'desc'), sortOrderLabel('damage', 'asc')]).toEqual(['Highest first', 'Lowest first']);
  expect([sortOrderLabel('armor', 'desc'), sortOrderLabel('sell', 'asc')]).toEqual(['Highest first', 'Lowest first']);
  expect([sortOrderLabel('weight', 'desc'), sortOrderLabel('weight', 'asc')]).toEqual(['Heaviest first', 'Lightest first']);
});

test('search and sort work together', () => {
  expect(sorted('price', 'r')).toBe('eca'); // Arena banner 50, Heavy armor 80, Sword 120
});

test('the sort lists: the shop defaults to Level and the inventory to Newest', () => {
  expect(SHOP_SORTS.map(([, label]) => label)).toEqual(['Level', 'Price', 'Name', 'Damage', 'Armor', 'Weight']);
  expect(INVENTORY_SORTS.map(([, label]) => label)).toEqual(['Newest', 'Level', 'Name', 'Damage', 'Armor', 'Weight', 'Sell value']);
});

test('Level sorts by level, and within one level Rare first, then Uncommon, then Common, in either direction (Avi, 2026-12-16)', () => {
  // "if someone have level 30 armor, all rarity, it shows level 30 rare, uncommon, common, than level 27 rare, uncommon, common, and so on."
  const bag: Cell[] = [
    cell('c27', 'Chainward Plate', { level: 27, rarity: 0 }), cell('r30', 'Summit Plate', { level: 30, rarity: 2 }),
    cell('c30', 'Summit Plate', { level: 30, rarity: 0 }), cell('r27', 'Chainward Plate', { level: 27, rarity: 2 }),
    cell('u30', 'Summit Plate', { level: 30, rarity: 1 }), cell('u27', 'Chainward Plate', { level: 27, rarity: 1 }),
    cell('banner', 'Arena banner', {}), cell('x27', 'Chainward Plate', { level: 27 }),
  ];
  const order = (direction: 'asc' | 'desc') => queryItems(bag, c => c, '', 'level', direction).map(c => c.id);
  expect(order('desc')).toEqual(['r30', 'u30', 'c30', 'r27', 'u27', 'c27', 'x27', 'banner']);
  expect(order('asc')).toEqual(['r27', 'u27', 'c27', 'x27', 'r30', 'u30', 'c30', 'banner']);
  // Other sorts ignore rarity: ties keep the list's own order.
  expect(queryItems(bag, c => c, '', 'name').map(c => c.id).slice(1, 5)).toEqual(['c27', 'r27', 'u27', 'x27']);
});
