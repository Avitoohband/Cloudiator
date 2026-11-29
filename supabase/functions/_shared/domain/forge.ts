import type { ItemInstance } from '../contracts/reads.ts';
import { catalogItem } from './catalog.ts';
import { isRulesV4 } from './rules.ts';
import { freezeDomain, type Rules } from './types.ts';

export const SALVAGE_YIELD = freezeDomain({ byTier: { 1: 1, 5: 2, 10: 3 }, byRarity: { common: 0, uncommon: 1, rare: 2 } });
export const FORGE = freezeDomain({ maxUpgrade: 3, salvageCosts: [2, 4, 6] });

export function isWeapon(item: Pick<ItemInstance, 'catalogId'> & Partial<Pick<ItemInstance, 'catalogVersion'>>): boolean {
  return catalogItem(item.catalogVersion ?? 'v1', item.catalogId)?.slot === 'weapon';
}

/** Salvage the forge took for a weapon's upgrades (+1 2, +2 6, +3 12); salvaging the weapon returns it. */
export function upgradeRefund(item: Pick<ItemInstance, 'upgrade'>): number {
  let refund = 0;
  for (let step = 0; step < upgradeOf(item); step++) refund += FORGE.salvageCosts[step];
  return refund;
}

/** Level and rarity yield (SALVAGE_YIELD) plus the salvage its upgrades cost (upgradeRefund). */
export function salvageYield(item: Pick<ItemInstance, 'catalogId' | 'tier' | 'rarity' | 'upgrade'> & Partial<Pick<ItemInstance, 'catalogVersion'>>): number | null {
  const entry = catalogItem(item.catalogVersion ?? 'v1', item.catalogId);
  if (!entry) return null;
  return SALVAGE_YIELD.byTier[item.tier >= 10 ? 10 : item.tier as 1 | 5]
    + (entry.renownPrice !== null ? 0 : SALVAGE_YIELD.byRarity[item.rarity]) + upgradeRefund(item);
}

export function upgradeOf(item: Pick<ItemInstance, 'upgrade'>): 0 | 1 | 2 | 3 {
  if (item.upgrade === undefined) return 0;
  if (!Number.isInteger(item.upgrade) || item.upgrade < 1 || item.upgrade > FORGE.maxUpgrade) throw new RangeError('Invalid weapon upgrade');
  return item.upgrade as 1 | 2 | 3;
}

/** Cost of the next upgrade; +3 is the final upgrade. */
export function upgradeCost(upgrade: number): number | null {
  return FORGE.salvageCosts[upgrade] ?? null;
}

export function forgeDamage(item: Pick<ItemInstance, 'catalogId' | 'tier' | 'upgrade'> & Partial<Pick<ItemInstance, 'catalogVersion'>>, rules: Rules): number {
  const perUpgrade = (rules as { forge?: { damagePerUpgrade: Partial<Record<ItemInstance['tier'], number>> } }).forge?.damagePerUpgrade[item.tier] ?? 0;
  if (perUpgrade === 0) return 0;
  const weapon = catalogItem(item.catalogVersion ?? 'v1', item.catalogId);
  if (weapon?.slot !== 'weapon') return 0;
  if (item.catalogVersion === 'v2' && weapon.hands === 2 && isRulesV4(rules)) {
    const progression: Partial<Record<ItemInstance['tier'], number>> = rules.forge.twoHandedPveDamagePerUpgrade;
    return (progression[item.tier] ?? perUpgrade) * upgradeOf(item);
  }
  return perUpgrade * upgradeOf(item);
}

export function forgedDamage(item: Pick<ItemInstance, 'catalogId' | 'tier' | 'upgrade' | 'stats'> & Partial<Pick<ItemInstance, 'catalogVersion'>>, rules: Rules): number {
  const extra = forgeDamage(item, rules);
  if (extra === 0) return item.stats.damage;
  return (Math.round(item.stats.damage * 100) + Math.round(extra * 100)) / 100;
}

export function upgradeSuffix(item: Pick<ItemInstance, 'upgrade'>): string {
  const upgrade = upgradeOf(item);
  return upgrade === 0 ? '' : ` +${upgrade}`;
}
