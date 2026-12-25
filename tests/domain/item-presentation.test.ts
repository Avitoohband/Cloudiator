import { describe, expect, test } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { RULES_V2 } from '@domain/rules-v2';
import { itemHeading, itemIconFrame, itemName, itemStatLines } from '../../src/features/inventory/item-presentation';
import { itemFixture } from '../fixtures/domain';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { RULES_V4 } from '@domain/rules-v4';
import { arenaWeaponLines } from '../../src/features/inventory/item-presentation';
import { ItemStats } from '../../src/features/inventory/ItemPresentation';
import { itemTips } from '../../src/features/character/stat-breakdown';
import { tipFigure } from '../../src/features/character/stat-tip';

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

describe('the item card’s help', () => {
  const sword = { ...itemFixture(CATALOG_V2.items['sword:10:rare']), upgrade: 2 };
  const buttons = (html: string) => [...html.matchAll(/<button type="button"[^>]*>([^<]*)<\/button>/g)].map(match => match[1]);

  test('a weapon’s Damage tip shows base, rarity and forge upgrade', () => {
    const tip = itemTips(sword, RULES_V4).Damage!;
    expect(tip.groups[0].rows.map(row => row.label)).toEqual(['Sword, level 10 (common)', 'Rare', 'Forge upgrades +2']);
    expect(tip.groups[0].total!.value).toBe(Object.fromEntries(itemStatLines(sword, RULES_V4)).Damage);
  });

  test('the Arena box’s tips use the Arena profile', () => {
    const tips = itemTips(sword, RULES_V4), arena = Object.fromEntries(arenaWeaponLines(sword, RULES_V4)!);
    expect(tips.Damage!.groups[1].title).toBe('Arena and tournaments');
    expect(tips.Damage!.groups[1].total!.value).toBe(arena.Damage);
    expect(tips.Guard!.groups[0].total!.value).toBe(arena.Guard);
    expect(tips.Aim!.groups[0].total!.value).toBe(arena.Aim);
  });

  test('every stat label on the card and in its Arena box is a help button', () => {
    const html = renderToStaticMarkup(createElement(ItemStats, { item: sword, rules: RULES_V4 }));
    expect(buttons(html)).toEqual(['Damage', 'Attack interval', 'Weight', 'Damage', 'Attack interval', 'Guard', 'Aim']);
  });

  test('an attribute bonus name is the button, and its figure is the bonus', () => {
    const item = { ...sword, stats: { ...sword.stats, attributes: { ...sword.stats.attributes, strength: 3, agility: -1 } } };
    const html = renderToStaticMarkup(createElement(ItemStats, { item, rules: RULES_V4 }));
    expect(html.replace(/<[^>]*>/g, '')).toContain('+3 Strength · -1 Agility');
    expect(buttons(html)).toEqual(expect.arrayContaining(['Strength', 'Agility']));
    expect(tipFigure(itemTips(item, RULES_V4).Strength!)).toBe('+3');
  });

  test('without rules the card has no help buttons', () => {
    expect(buttons(renderToStaticMarkup(createElement(ItemStats, { item: sword })))).toEqual([]);
  });
});
