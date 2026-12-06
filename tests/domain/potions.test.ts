import { expect, it } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import {
  DEFAULT_HEALTH_POTION_BELOW, HEALTH_POTION_HEAL_SHARE, HEALTH_POTION_SHARES,
  POTION_BUY_LIMIT, POTION_IDS, POTION_STACK, STAMINA_POTION, healthPotionBelowOf, isPotion, staminaGain,
} from '@domain/potions.ts';

it('pins the potion numbers, the shares and the default (potions)', () => {
  expect(POTION_IDS).toEqual(['stamina-potion', 'health-potion']);
  // SQL60 (Avi, 2026-12-06: "999, like salvage"): a stack holds 999, so one kind takes one bag slot; one purchase stays 1 to 10.
  expect(POTION_STACK).toBe(999);
  expect(POTION_BUY_LIMIT).toBe(10);
  expect(STAMINA_POTION).toEqual({ restore: 30, perGameDay: 2, gameDayMs: 14_400_000 });
  expect(HEALTH_POTION_SHARES).toEqual([0, 25, 40, 60]);
  expect(DEFAULT_HEALTH_POTION_BELOW).toBe(40);
  expect(HEALTH_POTION_HEAL_SHARE).toBe(0.4);
  for (const id of ['stamina-potion', 'health-potion']) expect(isPotion(id)).toBe(true);
  for (const id of ['salvage', 'sword:1:common', 'toString', '', null, undefined, 1, {}]) expect(isPotion(id)).toBe(false);
  for (const build of [null, undefined, {}, { healthPotionBelow: 50 }, { healthPotionBelow: '40' }, { healthPotionBelow: null }]) {
    expect(healthPotionBelowOf(build)).toBe(40);
  }
  for (const below of [0, 25, 40, 60] as const) expect(healthPotionBelowOf({ healthPotionBelow: below })).toBe(below);
  expect(staminaGain(64, 104)).toBe(30);
  expect(staminaGain(94, 104)).toBe(10);
  expect(staminaGain(104, 104)).toBe(0);
  expect(staminaGain(110, 104)).toBe(0);

  const zeroStats = { damage: 0, armor: 0, weight: 0, intervalMs: 0,
    attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } };
  expect(CATALOG_V1.potions).toEqual({
    'stamina-potion': { id: 'stamina-potion', name: 'Stamina potion', tier: 1, rarity: 'common', binding: 'tradable',
      stats: zeroStats, stackLimit: 999, moneyPrice: 20, npcSellValue: 8 },
    'health-potion': { id: 'health-potion', name: 'Health potion', tier: 1, rarity: 'common', binding: 'tradable',
      stats: zeroStats, stackLimit: 999, moneyPrice: 15, npcSellValue: 6 },
  });
});
