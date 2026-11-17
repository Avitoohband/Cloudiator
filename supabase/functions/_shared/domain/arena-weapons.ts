import { CATALOG_V1 } from './catalog-v1.ts';
import type { ItemInstance, RulesV3 } from './types.ts';

export type ArenaWeaponProfile = { damage: number; intervalMs: number; armor: number; hitBonus: number };

/** Preserve rarity and the instance's original rolls relative to its catalog row. */
export function arenaWeaponProfile(item: ItemInstance, rules: RulesV3): ArenaWeaponProfile {
  const catalog = CATALOG_V1.items[item.catalogId];
  const base = catalog?.slot === 'weapon'
    ? rules.arenaWeapons[catalog.templateId as keyof typeof rules.arenaWeapons]?.[catalog.tier] : undefined;
  if (!base) return { damage: item.stats.damage, intervalMs: item.stats.intervalMs, armor: 0, hitBonus: 0 };
  const rarity = rules.rarities[item.rarity].stats;
  const damage = Math.round(base.damage * rarity * item.stats.damage / catalog.stats.damage * 100) / 100;
  // R3 / items Task 8 hook: add forgeDamage(item, rules) to this UNFORGED profile damage, after rounding.
  // Keep item.stats.damage as the original roll in the ratio above; never feed forgedDamage into that ratio.
  return { damage,
    intervalMs: 25 * Math.round(base.intervalMs * item.stats.intervalMs / catalog.stats.intervalMs / 25),
    armor: Math.round(base.armor * rarity * 100) / 100, hitBonus: base.hitBonus };
}
