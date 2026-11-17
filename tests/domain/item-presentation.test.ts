import { describe, expect, test } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { itemHeading, itemIconFrame, itemName, itemStatLines } from '../../src/features/inventory/item-presentation';
import { itemFixture } from '../fixtures/domain';

describe('inventory item presentation', () => {
  test.each([
    ['sword:10:common', { rarity: 'Common', name: 'Sword', level: 'L10', binding: null }],
    ['sword:10:uncommon', { rarity: 'Uncommon', name: 'Sword', level: 'L10', binding: null }],
    ['sword:10:rare', { rarity: 'Rare', name: 'Sword', level: 'L10', binding: null }],
    ['sword:10:renown', { rarity: 'Common', name: 'Sword', level: 'L10', binding: 'Account-bound' }],
  ])('identifies %s by its inventory name, real rarity, tier and binding', (catalogId, expected) => {
    expect(itemHeading(itemFixture(CATALOG_V1.items[catalogId]))).toEqual(expected);
  });

  test('keeps the instance rarity and tier and an unavailable catalog name readable', () => {
    const item = { ...itemFixture(CATALOG_V1.items['sword:1:common']), catalogId: 'legacy-blade', tier: 5 as const, rarity: 'rare' as const };
    expect(itemHeading(item)).toEqual({ rarity: 'Rare', name: 'legacy-blade', level: 'L5', binding: null });
  });

  test('the picker heading names a forged weapon with its upgrade (merge of My gladiator and the Forge)', () => {
    const item = { ...itemFixture(CATALOG_V1.items['sword:1:uncommon']), upgrade: 2 };
    expect(itemHeading(item)).toEqual({ rarity: 'Uncommon', name: 'Sword +2', level: 'L1', binding: null });
  });

  test('names Sword +2 and displays forged damage with the active rules (forge)', () => {
    const entry = CATALOG_V1.items['sword:1:uncommon'];
    const item = { catalogId: entry.id, tier: entry.tier, stats: { ...entry.stats, damage: 6.9 }, upgrade: 2 };
    expect(itemName(item)).toBe('Sword +2');
    const rules = { ...RULES_V2, forge: { damagePerUpgrade: { 1: 1, 5: 2, 10: 3 } } };
    expect(itemStatLines(item, rules)).toContainEqual(['Damage', '8.9']);
    expect(itemStatLines(item, RULES_V2)).toContainEqual(['Damage', '6.9']);
  });

  test('finds shipped art for every catalog item, including tier and renown variants', () => {
    expect(Object.keys(CATALOG_V1.items).every(id => itemIconFrame(id) !== null)).toBe(true);
    expect(itemIconFrame('spear:5:uncommon')).toMatchObject({ name: 'spear', x: 144, y: 16, w: 16, h: 16 });
    expect(itemIconFrame('round-shield:1:renown')).toMatchObject({ name: 'shield' });
    expect(itemIconFrame('salvage')).toMatchObject({ name: 'salvage' });
    expect(itemIconFrame('unknown-legacy-item')).toBeNull();
  });

  test('shows actual instance stats and bonuses instead of reading the template values', () => {
    const item = CATALOG_V1.items['spear:5:uncommon'];
    const stats = { ...item.stats, damage: 17, weight: 8, intervalMs: 1201, attributes: { ...item.stats.attributes, strength: 3, agility: -1 } };
    expect(Object.fromEntries(itemStatLines({ catalogId: item.id, stats }))).toEqual({
      Damage: '17', 'Attack interval': '1.201 s', Hands: '2', Weight: '8', 'Attribute bonuses': '+3 Strength · -1 Agility',
    });
  });

  test('shows armor and weight for armor and keeps unknown item stats available', () => {
    const armor = CATALOG_V1.items['heavy-armor:5:common'];
    expect(Object.fromEntries(itemStatLines({ catalogId: armor.id, stats: armor.stats }))).toEqual({
      Armor: '9', Weight: '10', 'Attribute bonuses': 'None',
    });
    expect(itemStatLines({ catalogId: 'unknown-legacy-item', stats: armor.stats })).toContainEqual(['Weight', '10']);
  });
});
