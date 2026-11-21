import { expect, it } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import { FORGE, SALVAGE_YIELD, forgeDamage, forgedDamage, isWeapon, salvageYield, upgradeCost, upgradeRefund, upgradeOf, upgradeSuffix } from '@domain/forge.ts';
import { RULES_V1 } from '@domain/rules-v1.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { itemFixture } from '../fixtures/domain.ts';

it('yields 1, 2 or 3 salvage by level, +1 uncommon, +2 rare, renown gear by level (salvage)', () => {
  expect(SALVAGE_YIELD).toEqual({ byTier: { 1: 1, 5: 2, 10: 3 }, byRarity: { common: 0, uncommon: 1, rare: 2 } });
  for (const [id, yieldUnits] of [
    ['sword:1:common', 1], ['bow:5:renown', 2], ['spear:1:rare', 3],
    ['axe:10:uncommon', 4], ['heavy-armor:10:rare', 5],
  ] as const) expect(salvageYield(itemFixture(CATALOG_V1.items[id]))).toBe(yieldUnits);
  for (const id of ['salvage', 'stamina-potion', 'health-potion', 'missing', 'toString']) {
    expect(salvageYield({ catalogId: id, tier: 1, rarity: 'common' })).toBeNull();
    expect(isWeapon({ catalogId: id })).toBe(false);
  }
  for (const id of ['sword:1:common', 'axe:5:uncommon', 'spear:10:rare', 'bow:5:renown']) expect(isWeapon({ catalogId: id })).toBe(true);
  expect(isWeapon({ catalogId: 'heavy-armor:10:rare' })).toBe(false);
});

it('costs 2, 4 and 6 salvage and stops at +3 (forge)', () => {
  expect(FORGE).toEqual({ maxUpgrade: 3, salvageCosts: [2, 4, 6] });
  expect([0, 1, 2, 3].map(upgradeCost)).toEqual([2, 4, 6, null]);
  expect(upgradeOf({})).toBe(0);
  for (const n of [1, 2, 3]) expect(upgradeOf({ upgrade: n })).toBe(n);
  for (const n of [0, -1, 1.5, 4, Number.NaN, Infinity]) expect(() => upgradeOf({ upgrade: n })).toThrow(RangeError);
  expect(upgradeSuffix({})).toBe('');
  expect(upgradeSuffix({ upgrade: 2 })).toBe(' +2');
});

it('adds damage only when the rules carry forge data, by weapon level (forge)', () => {
  const rules = { ...RULES_V2, forge: { damagePerUpgrade: { 1: 1, 5: 2, 10: 3 } } };
  const sword = { ...itemFixture(CATALOG_V1.items['sword:1:uncommon']), upgrade: 1 };
  expect(sword.stats.damage).toBe(6.9);
  expect(forgeDamage(sword, RULES_V2)).toBe(0);
  expect(forgeDamage(sword, rules)).toBe(1);
  expect(forgedDamage(sword, rules)).toBe(7.9);
  const sword5 = { ...itemFixture(CATALOG_V1.items['sword:5:common']), upgrade: 3 };
  expect(sword5.stats.damage).toBe(9);
  expect(forgeDamage(sword5, rules)).toBe(6);
  expect(forgedDamage(sword5, rules)).toBe(15);
  const axe10 = { ...itemFixture(CATALOG_V1.items['axe:10:common']), upgrade: 2 };
  expect(forgeDamage(axe10, rules)).toBe(6);
  const armor = { ...itemFixture(CATALOG_V1.items['heavy-armor:10:rare']), upgrade: 3 };
  expect(forgeDamage(armor, rules)).toBe(0);
  expect(forgedDamage(armor, rules)).toBe(0);
  expect(forgeDamage({ catalogId: 'missing', tier: 1, upgrade: 1 }, rules)).toBe(0);
  expect(forgeDamage({ catalogId: 'stamina-potion', tier: 1 }, rules)).toBe(0);

  // R13: a no-op must preserve the exact original number, including sub-cent precision and negative zero.
  for (const baseDamage of [1.005, -0]) {
    const rolled = { ...sword, stats: { ...sword.stats, damage: baseDamage } };
    for (const oldRules of [RULES_V1, RULES_V2]) expect(forgedDamage(rolled, oldRules)).toBe(baseDamage);
    expect(forgedDamage({ ...rolled, upgrade: undefined }, rules)).toBe(baseDamage);
  }
});

it('refunds the salvage an upgraded weapon cost: +1 2, +2 6, +3 12 (salvage refund)', () => {
  expect([undefined, 1, 2, 3].map(upgrade => upgradeRefund({ upgrade }))).toEqual([0, 2, 6, 12]);
  expect(() => upgradeRefund({ upgrade: 4 })).toThrow(RangeError);
  const uncommon = CATALOG_V1.items['sword:1:uncommon'], common = CATALOG_V1.items['sword:5:common'];
  expect(salvageYield({ ...itemFixture(uncommon), upgrade: 2 })).toBe(1 + 1 + 6);
  expect(salvageYield({ ...itemFixture(common), upgrade: 3 })).toBe(2 + 12);
  expect(salvageYield(itemFixture(uncommon))).toBe(2);
  expect(salvageYield({ catalogId: 'missing', tier: 1, rarity: 'common', upgrade: 2 })).toBeNull();
});
