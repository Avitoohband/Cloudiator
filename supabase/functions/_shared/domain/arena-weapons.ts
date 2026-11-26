import { CATALOG_V1 } from './catalog-v1.ts';
import { forgeDamage } from './forge.ts';
import { catalogItem } from './catalog.ts';
import type { ItemInstance, RulesV3 } from './types.ts';

export type ArenaWeaponProfile = { damage: number; intervalMs: number; armor: number; hitBonus: number };

/** New pieces use the complete tier-10 equivalent for combat, preserving only rarity and paid upgrade. */
export function arenaTier10Item(item: ItemInstance): ItemInstance {
  if (item.catalogVersion !== 'v2') return item;
  const counterpart = catalogItem(item.catalogVersion, item.catalogId)?.arenaTemplate;
  const legacy = counterpart && CATALOG_V1.items[`${counterpart}:10:${item.rarity}`];
  if (!legacy) throw new RangeError('Unsupported Arena equipment');
  return { ...item, catalogId: legacy.id, catalogVersion: 'v1', tier: 10, stats: legacy.stats };
}

/** Preserve rarity and the instance's original rolls relative to its catalog row. */
export function arenaWeaponProfile(item: ItemInstance, rules: RulesV3): ArenaWeaponProfile {
  if (rules.version === 'v4') item = arenaTier10Item(item);
  const catalog = CATALOG_V1.items[item.catalogId];
  const base = catalog?.slot === 'weapon' && (catalog.tier === 1 || catalog.tier === 5 || catalog.tier === 10)
    ? rules.arenaWeapons[catalog.templateId as keyof typeof rules.arenaWeapons]?.[catalog.tier] : undefined;
  if (!base) return { damage: item.stats.damage, intervalMs: item.stats.intervalMs, armor: 0, hitBonus: 0 };
  const rarity = rules.rarities[item.rarity].stats;
  const damage = Math.round(base.damage * rarity * item.stats.damage / catalog.stats.damage * 100) / 100;
  // R3: add the fixed forge increment after rounding the original roll's Arena profile.
  const extra = forgeDamage(item, rules);
  return { damage: extra === 0 ? damage : (Math.round(damage * 100) + Math.round(extra * 100)) / 100,
    intervalMs: 25 * Math.round(base.intervalMs * item.stats.intervalMs / catalog.stats.intervalMs / 25),
    armor: Math.round(base.armor * rarity * 100) / 100, hitBonus: base.hitBonus };
}
