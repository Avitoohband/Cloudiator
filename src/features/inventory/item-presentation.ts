import type { ItemInstance } from '@contracts/reads';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { CATALOG_V2 } from '@domain/catalog-v2';
import { catalogItem } from '@domain/catalog';
import { HEALTH_POTION_HEAL_SHARE, isPotion, STAMINA_POTION } from '@domain/potions';
import { forgedDamage, upgradeSuffix } from '@domain/forge';
import { arenaWeaponProfile } from '@domain/arena-weapons';
import { isRulesV3, isRulesV4 } from '@domain/rules';
import { RULES_V3 } from '@domain/rules-v3';
import type { Rules } from '@domain/types';
import atlas from '../../../public/assets/ui/icons.json' with { type: 'json' };

/** One name on every item surface, including a weapon's permanent forge upgrade. */
export const itemName = (item: Pick<ItemInstance, 'catalogId' | 'upgrade'> & Partial<Pick<ItemInstance, 'catalogVersion'>>) => (item.catalogId === 'salvage' ? CATALOG_V1.salvage.name
  : isPotion(item.catalogId) ? CATALOG_V1.potions[item.catalogId].name : catalogItem(item.catalogVersion ?? 'v1', item.catalogId)?.name ?? item.catalogId)
  + upgradeSuffix(item);

export const itemDetail = (item: Pick<ItemInstance, 'tier' | 'rarity'>) => `Level ${item.tier} · ${item.rarity}`;

/** A compact identity above Worn/New. Renown gear keeps its real rarity and the inventory's Account-bound wording. */
export function itemHeading(item: Pick<ItemInstance, 'catalogId' | 'upgrade' | 'rarity' | 'tier' | 'binding'>) {
  return { name: itemName(item), rarity: item.rarity[0].toUpperCase() + item.rarity.slice(1), level: `L${item.tier}`,
    binding: item.binding === 'bound' ? 'Account-bound' : null };
}

const itemFrames: Readonly<Record<string, keyof typeof atlas.frames>> = {
  sword: 'sword',
  axe: 'axe',
  spear: 'spear',
  bow: 'bow',
  'round-shield': 'shield',
  'leather-hood': 'hood',
  'iron-helmet': 'helmet',
  'light-armor': 'armor-light',
  'heavy-armor': 'armor-heavy',
  'light-boots': 'boots-light',
  'heavy-boots': 'boots-heavy',
};

export const itemAtlas = {
  url: `/assets/ui/${atlas.meta.image}`,
  width: atlas.meta.size.w,
  height: atlas.meta.size.h,
};

export function itemIconFrame(catalogId: string) {
  const template = CATALOG_V2.items[catalogId]?.templateId;
  const cosmetic = catalogId === 'supporter-banner' || catalogId === 'camp-dog' ? catalogId : catalogId === 'bag-slots' ? 'inventory' : undefined;
  const name = cosmetic ?? (catalogId === 'salvage' ? 'salvage' : template ? itemFrames[template] ?? template : undefined);
  const frame = name && atlas.frames[name as keyof typeof atlas.frames];
  return frame && name ? { name, ...frame.frame } : null;
}

const attributeNames = {
  strength: 'Strength', agility: 'Agility', vitality: 'Vitality', endurance: 'Endurance', precision: 'Precision',
} as const;
const attributes = Object.keys(attributeNames) as (keyof typeof attributeNames)[];

export type PresentedItem = Pick<ItemInstance, 'catalogId' | 'stats'> & Partial<Pick<ItemInstance, 'tier' | 'upgrade' | 'catalogVersion'>>;
const dropSources: Readonly<Record<number, string>> = {
  15: 'Slatewater Ford or The Deep', 17: 'Siltgate Cistern', 20: 'Cinderstep Pass or The Deep',
  22: 'Ashvault Foundry', 25: 'Stormglass Ridge or The Deep', 27: 'Skychain Bastion', 30: 'Sunbreak Summit or The Deep',
};
export function dropOnlyItem(item: Pick<PresentedItem, 'catalogId' | 'catalogVersion' | 'tier'>) {
  if (item.catalogVersion !== 'v2' || !item.tier || !dropSources[item.tier]) return null;
  const entry = catalogItem(item.catalogVersion, item.catalogId);
  return entry && entry.tier === item.tier ? { tier: item.tier, source: dropSources[item.tier] } : null;
}
export function itemStatLines(item: PresentedItem, rules?: Rules): [string, string][] {
  const { catalogId, stats } = item;
  if (catalogId === 'stamina-potion') return [['Restores', `+${STAMINA_POTION.restore} stamina`], ['Limit', `${STAMINA_POTION.perGameDay} a game day`]];
  if (isPotion(catalogId)) return [['Restores', `${Math.round(((rules as { potions?: { healthHealShare: number } })?.potions?.healthHealShare ?? HEALTH_POTION_HEAL_SHARE) * 100)}% of health`], ['Drunk', 'By itself in a fight']];
  const entry = catalogItem(item.catalogVersion ?? 'v1', catalogId);
  const lines: [string, string][] = [];
  if (entry?.slot === 'weapon' || stats.damage !== 0) lines.push(['Damage', String(rules ? forgedDamage({ ...item, tier: item.tier ?? entry?.tier ?? 1 }, rules) : stats.damage)]);
  if ((entry && entry.slot !== 'weapon') || stats.armor !== 0) lines.push(['Armor', String(stats.armor)]);
  if (stats.intervalMs > 0) lines.push(['Attack interval', `${(stats.intervalMs / 1000).toFixed(3).replace(/0$/, '')} s`]);
  if (entry?.hands) lines.push(['Hands', String(entry.hands)]);
  const bonuses = attributes.filter(key => stats.attributes[key] !== 0).map(key => {
    const value = stats.attributes[key];
    return `${value > 0 ? '+' : ''}${value} ${attributeNames[key]}`;
  });
  lines.push(['Weight', String(stats.weight)], ['Attribute bonuses', bonuses.join(' · ') || 'None']);
  return lines;
}

/** The "In the Arena" box's note (the approved 2.0 mockup), its aim from RULES_V3 (fix round 1, review Minor 3). */
export const ARENA_WEAPON_NOTE = `Used in the Arena and tournaments. A renown weapon aims ${Math.round(RULES_V3.shops.renownHitBonus * 10_000) / 100}% better.`;
/**
 * A weapon's numbers in the Arena and tournaments under rules v3 (2.0, the approved mockup's "In the Arena" box): its own Arena damage
 * (rarity, rolls and forge upgrade kept), attack interval, guard and aim (plus 1.25 points for a renown weapon): "Damage 10.4", "Attack
 * interval 1.30 s", "Guard +15.6 armor", "Aim +0.05% to hit". Null before v3, and for anything that is not a known weapon.
 */
export function arenaWeaponLines(item: PresentedItem & Partial<Pick<ItemInstance, 'rarity'>>, rules?: Rules): [string, string][] | null {
  const entry = catalogItem(item.catalogVersion ?? 'v1', item.catalogId);
  if (!rules || !isRulesV3(rules) || entry?.slot !== 'weapon') return null;
  const instance = { ...item, id: 'arena-card', ownerId: 'arena-card', tier: item.tier ?? entry.tier, rarity: item.rarity ?? entry.rarity,
    catalogVersion: item.catalogVersion ?? CATALOG_V1.version, quantity: 1, origin: item.catalogId.endsWith(':renown') ? 'renown' : 'shop', binding: entry.binding, reservation: null } as ItemInstance;
  const profile = arenaWeaponProfile(instance, rules);
  const renown = instance.origin === 'renown';
  const aim = profile.hitBonus + (renown ? rules.shops.renownHitBonus : 0);
  return [
    // A renown weapon's own Arena multiplier, as makeFighter applies it (x1 under v3).
    ['Damage', String(Math.round(profile.damage * (renown ? rules.shops.renownWeaponArenaMultiplier : 1) * 100) / 100)],
    ['Attack interval', `${(profile.intervalMs / 1000).toFixed(3).replace(/0$/, '')} s`],
    // Patch 2.0.3: the v4 Arena counts armor half, so the Guard line shows what counts there.
    ['Guard', isRulesV4(rules) ? `+${Math.round(profile.armor * rules.arenaArmorFactor * 100) / 100} armor (half of ${profile.armor})` : `+${profile.armor} armor`],
    ['Aim', `+${Math.round(aim * 10_000) / 100}% to hit`],
  ];
}
