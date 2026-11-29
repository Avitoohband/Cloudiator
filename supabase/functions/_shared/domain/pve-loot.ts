import type { ItemRarity } from '../contracts/events.ts';
import { PVE_TEMPLATES } from './catalog-v2.ts';
import type { LootGrant } from './inventory.ts';
import { bossGearRarity } from './hard-mode.ts';

export function pveGearLoot(tier: keyof typeof PVE_TEMPLATES, chance: number, rarity: Readonly<Record<ItemRarity, number>>,
  random: () => number, weights: readonly number[] = [1, 1, 1, 1, 1, 1], rarityLift = 0): LootGrant[] {
  if (random() >= chance) return [];
  const grade = bossGearRarity(random(), rarity, rarityLift);
  let selection = random() * weights.reduce((total, weight) => total + weight, 0);
  const index = weights.findIndex(weight => (selection -= weight) < 0);
  const item = PVE_TEMPLATES[tier]?.[index];
  if (!item) throw new RangeError('Invalid PvE gear roll');
  return [{ catalogId: `${item}:${tier}:${grade}`, catalogVersion: 'v2', quantity: 1, origin: 'expedition' }];
}

export function salvageLoot(quantity: number): LootGrant {
  return { catalogId: 'salvage', catalogVersion: 'v1', quantity, origin: 'expedition' };
}
