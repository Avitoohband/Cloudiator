import type { ItemInstance } from '../contracts/reads.ts';
import type { BoundDropConversion, ItemStats } from '../contracts/events.ts';
import type { Catalog, CatalogItem, PotionEntry, Rules, SalvageEntry } from './types.ts';
import { RULES_V1 } from './rules-v1.ts';
import { CATALOG_V1 } from './catalog-v1.ts';
import { PVE_ORIGINAL_WEAPON_DAMAGE } from './catalog-v2.ts';
import { maximumProgressionLevel, salvageSellValue } from './economy.ts';
import { isPotion } from './potions.ts';
import { isRulesV4 } from './rules.ts';
import { catalogItem, retainedCatalog } from './catalog.ts';
import { salvageYield } from './forge.ts';

/** Where a granted item comes from. Starter items are created only by character creation. */
export type GrantOrigin = 'shop' | 'expedition' | 'renown';
/** One reward or purchase: equipment (one slot per unit), salvage or potion units. */
export type LootGrant = { catalogId: string; catalogVersion: string; quantity: number; origin: GrantOrigin };
/** A new inventory slot. The database assigns its ID and owner; stats are copied immutable catalog rolls. */
export type PlannedItem = Omit<ItemInstance, 'id' | 'ownerId' | 'reservation'>;
/** Units added to an existing, owned salvage or potion stack. */
export type SalvageStackAddition = { itemId: string; quantity: number };
/** Expedition units that did not fit, converted at NPC sell value and reported. */
export type OverflowConversion = { catalogId: string; quantity: number; unitValue: number; money: number };
/**
 * Retained slots, stacked units and overflow money are distinct. `rejected` holds shop and renown units that do not fit:
 * they never convert to money, so a purchase with any rejected unit must be refused as a whole.
 */
export type InventoryGrantPlan = {
  retained: PlannedItem[]; stacked: SalvageStackAddition[]; overflow: OverflowConversion[];
  overflowMoney: number; rejected: LootGrant[]; slotsUsed: number;
  overflowSalvage?: number; boundOverflow?: BoundDropConversion[];
};
export type Progression = { level: number; xp: number };
export type Merchant = 'weaponsmith' | 'armorer' | 'healer';
export type ShopOffer = { catalogId: string; catalogVersion: string; currency: 'money' | 'renown'; unitPrice: number; requiredLevel: 1 | 5 | 10; merchant: Merchant };
/** The immutable fields the historical score reads; any ItemInstance satisfies it. */
export type ScoredItem = Pick<ItemInstance, 'catalogId' | 'catalogVersion' | 'stats' | 'origin'>;

const ORIGINS: readonly GrantOrigin[] = ['shop', 'expedition', 'renown'];
const safeProduct = (a: number, b: number) => {
  const value = a * b;
  if (!Number.isSafeInteger(value)) throw new RangeError('Inventory value exceeds the safe integer range');
  return value;
};
const entryFor = (catalog: Catalog, catalogId: string): CatalogItem | null =>
  typeof catalogId === 'string' && Object.hasOwn(catalog.items, catalogId) ? catalog.items[catalogId] : null;

function validGrant(grant: LootGrant, catalog: Catalog): CatalogItem | SalvageEntry | PotionEntry {
  if (!grant || typeof grant !== 'object' || grant.catalogVersion !== catalog.version || !ORIGINS.includes(grant.origin)
    || !Number.isSafeInteger(grant.quantity) || grant.quantity < 1) throw new RangeError('Invalid inventory grant');
  if (grant.catalogId === catalog.salvage.id) {
    if (grant.origin !== 'expedition') throw new RangeError('Salvage comes only from expeditions');
    return catalog.salvage;
  }
  if (isPotion(grant.catalogId)) {
    if (grant.origin !== 'shop') throw new RangeError('Potions come only from the shop');
    return catalog.potions[grant.catalogId];
  }
  const entry = catalogItem(catalog.version, grant.catalogId);
  if (!entry) throw new RangeError('Unknown catalog item');
  const consistent = grant.origin === 'renown' ? entry.renownPrice !== null
    : grant.origin === 'shop' ? entry.moneyPrice !== null : entry.renownPrice === null;
  if (!consistent) throw new RangeError('Grant origin does not match the catalog variant');
  return entry;
}

/**
 * Plans placing rewards or purchases into an inventory of `capacity` slots, every owned item (equipped, reserved, listed,
 * stack) occupying one. Stackable units first top up unreserved same-ID partial stacks in item-ID order, then open slots of at most the
 * stack limit. Expedition units that do not fit convert to money at NPC sell value; shop and renown units are rejected.
 * `capacity` defaults to the rules' base capacity. `rules` give the value of an overflowing salvage unit
 * (`salvageSellValue`: the rules version of the trip that earned it). Gear overflow converts at the catalog's value.
 */
export function planInventoryGrant(inventory: readonly ItemInstance[], rewards: readonly LootGrant[], catalog: Catalog,
  rules: Rules = RULES_V1, capacity = rules.inventory.capacity): InventoryGrantPlan {
  if (!Array.isArray(inventory) || !Array.isArray(rewards)) throw new RangeError('Invalid inventory grant input');
  const stackLimitFor = (id: string) => id === catalog.salvage.id ? catalog.salvage.stackLimit : isPotion(id) ? catalog.potions[id].stackLimit : 1;
  for (const item of inventory) {
    if (!Number.isSafeInteger(item.quantity) || item.quantity < 1
      || item.quantity > stackLimitFor(item.catalogId)) throw new RangeError('Invalid inventory quantity');
  }
  let free = Math.max(0, capacity - inventory.length);
  const partial = inventory.filter(item => item.catalogVersion === 'v1' && item.quantity < stackLimitFor(item.catalogId) && item.reservation === null)
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(item => ({ itemId: item.id, catalogId: item.catalogId, room: stackLimitFor(item.catalogId) - item.quantity }));
  const added = new Map<string, number>();
  const plan: InventoryGrantPlan = { retained: [], stacked: [], overflow: [], overflowMoney: 0, rejected: [], slotsUsed: 0 };
  const convert = (catalogId: string, quantity: number, unitValue: number) => {
    const money = safeProduct(quantity, unitValue);
    plan.overflow.push({ catalogId, quantity, unitValue, money });
    plan.overflowMoney += money;
    if (!Number.isSafeInteger(plan.overflowMoney)) throw new RangeError('Overflow money exceeds the safe integer range');
  };
  function placeStack(grant: LootGrant, entry: SalvageEntry | PotionEntry) {
      let remaining = grant.quantity;
      for (const stack of partial) {
        if (stack.catalogId !== entry.id) continue;
        const take = Math.min(stack.room, remaining);
        if (take === 0) continue;
        stack.room -= take; remaining -= take;
        added.set(stack.itemId, (added.get(stack.itemId) ?? 0) + take);
      }
      for (const stack of plan.retained) {
        if (stack.catalogId !== entry.id || remaining === 0) continue;
        const take = Math.min(entry.stackLimit - stack.quantity, remaining);
        stack.quantity += take; remaining -= take;
      }
      while (remaining > 0 && free > 0) {
        const quantity = Math.min(entry.stackLimit, remaining);
        plan.retained.push({ catalogId: entry.id, catalogVersion: 'v1', tier: entry.tier, rarity: entry.rarity,
          stats: structuredClone(entry.stats) as ItemStats, quantity, origin: grant.origin, binding: entry.binding });
        free -= 1; remaining -= quantity;
      }
      if (remaining > 0) {
        if (grant.origin === 'expedition') convert(entry.id, remaining, salvageSellValue(rules));
        else plan.rejected.push({ ...grant, quantity: remaining });
      }
  }
  for (const grant of rewards) {
    const grantCatalog = isRulesV4(rules) ? retainedCatalog(grant.catalogVersion) : catalog;
    const entry = validGrant(grant, grantCatalog);
    if ('stackLimit' in entry) {
      if (grant.catalogVersion !== 'v1') throw new RangeError('Stackable items use the retained catalog');
      placeStack(grant, entry);
      continue;
    }
    const fit = Math.min(free, grant.quantity);
    for (let i = 0; i < fit; i++) {
      plan.retained.push({ catalogId: entry.id, catalogVersion: grantCatalog.version, tier: entry.tier, rarity: entry.rarity,
        stats: structuredClone(entry.stats) as ItemStats, quantity: 1, origin: grant.origin, binding: entry.binding });
    }
    free -= fit;
    const rest = grant.quantity - fit;
    if (rest === 0) continue;
    if (grant.origin === 'expedition' && grantCatalog.version === 'v2') {
      const unitYield = salvageYield({ catalogVersion: 'v2', catalogId: entry.id, tier: entry.tier, rarity: entry.rarity })!;
      const quantity = safeProduct(rest, unitYield);
      plan.overflowSalvage = (plan.overflowSalvage ?? 0) + quantity;
      if (!Number.isSafeInteger(plan.overflowSalvage)) throw new RangeError('Overflow Salvage exceeds the safe integer range');
      (plan.boundOverflow ??= []).push({ catalogId: entry.id, catalogVersion: 'v2', salvage: quantity });
      placeStack({ catalogId: CATALOG_V1.salvage.id, catalogVersion: 'v1', origin: 'expedition', quantity }, CATALOG_V1.salvage);
    } else if (grant.origin === 'expedition') convert(entry.id, rest, entry.npcSellValue!);
    else plan.rejected.push({ ...grant, quantity: rest });
  }
  plan.stacked = [...added].map(([itemId, quantity]) => ({ itemId, quantity }));
  plan.slotsUsed = inventory.length + plan.retained.length;
  return plan;
}

/** Spends `100 × current level` XP per level-up, repeatedly. Levels grant no attribute points and no stamina. */
export function applyXp(level: number, xp: number, award: number, rules: Rules = RULES_V1): Progression {
  const maximum = maximumProgressionLevel(rules);
  if (!Number.isSafeInteger(level) || level < 1 || level > maximum || !Number.isSafeInteger(xp) || xp < 0
    || !Number.isSafeInteger(award) || award < 0) throw new RangeError('Invalid progression input');
  let remaining = xp + award;
  if (!Number.isSafeInteger(remaining)) throw new RangeError('XP exceeds the safe integer range');
  let next = level;
  while (next < maximum) {
    const cost = rules.progression.xpPerCurrentLevel * next;
    if (remaining < cost) break;
    remaining -= cost; next += 1;
  }
  return { level: next, xp: isRulesV4(rules) && next === maximum ? 0 : remaining };
}

/**
 * Highest legal-loadout score of `items`, retained against `previousMax` so it never decreases. The spec's score is
 * `4 × weapon damage × (1000 / interval) + 2 × total armor` from immutable item stats, one item per slot, with a
 * two-handed weapon excluding the off-hand. The PvE weapon retune keeps the original league contribution.
 * Renown gear counts its arena modifier (weapon damage and armor × 1.1).
 * Salvage and unknown entries do not score. The result is kept to two decimals, rounded down.
 */
export function historicalGearScore(items: readonly ScoredItem[], previousMax: number): number {
  if (!Array.isArray(items) || !Number.isFinite(previousMax) || previousMax < 0) throw new RangeError('Invalid historical gear input');
  const best = { oneHand: 0, twoHand: 0, offHand: 0, head: 0, body: 0, feet: 0 };
  const { gearDamageWeight, gearArmorWeight } = RULES_V1.leagues;
  for (const item of items) {
    const entry = catalogItem(item.catalogVersion, item.catalogId);
    if (!entry) continue;
    const { damage, armor, intervalMs } = item.stats;
    if (![damage, armor, intervalMs].every(value => Number.isFinite(value) && value >= 0)) throw new RangeError('Invalid item stats');
    const arena = item.origin === 'renown' ? RULES_V1.shops.renownArenaMultiplier : 1;
    if (entry.slot === 'weapon') {
      if (intervalMs <= 0) continue;
      const originalDamage = item.catalogVersion === 'v2' && damage === entry.stats.damage
        ? PVE_ORIGINAL_WEAPON_DAMAGE[item.catalogId] : undefined;
      const term = gearDamageWeight * (originalDamage ?? damage) * arena * 1000 / intervalMs;
      const hand = entry.hands === 2 ? 'twoHand' : 'oneHand';
      best[hand] = Math.max(best[hand], term);
    } else {
      best[entry.slot] = Math.max(best[entry.slot], gearArmorWeight * armor * arena);
    }
  }
  const score = Math.max(best.oneHand + best.offHand, best.twoHand) + best.head + best.body + best.feet;
  // The epsilon absorbs binary representation error (24.000000000000004) without turning 22.857 into 22.86.
  return Math.max(previousMax, Math.floor(score * 100 + 1e-7) / 100);
}

/** NPC offers: Common gear and potions for money, renown variants for renown, else none. */
export function shopOffer(catalogId: string, catalog: Catalog): ShopOffer | null {
  if (isPotion(catalogId)) {
    const entry = catalog.potions[catalogId];
    return { catalogId: entry.id, catalogVersion: catalog.version, requiredLevel: entry.tier, merchant: 'healer', currency: 'money', unitPrice: entry.moneyPrice };
  }
  const entry = entryFor(catalog, catalogId);
  if (!entry || (entry.tier !== 1 && entry.tier !== 5 && entry.tier !== 10)) return null;
  const merchant: Merchant = entry.slot === 'weapon' ? 'weaponsmith' : 'armorer';
  const base = { catalogId: entry.id, catalogVersion: catalog.version, requiredLevel: entry.tier, merchant };
  if (entry.moneyPrice !== null) return { ...base, currency: 'money', unitPrice: entry.moneyPrice };
  if (entry.renownPrice !== null) return { ...base, currency: 'renown', unitPrice: entry.renownPrice };
  return null;
}

/** Every merchant offer in catalog order. */
export function shopOffers(catalog: Catalog): ShopOffer[] {
  return [...Object.keys(catalog.items), ...Object.keys(catalog.potions)].map(id => shopOffer(id, catalog)).filter((offer): offer is ShopOffer => offer !== null);
}

/**
 * Money an NPC pays per unit, or null: NPCs never buy bound or renown-origin gear, or anything outside this catalog. Salvage
 * sells at `rules`' value (default RULES_V1; the active version for a sale at command time); gear and potions at the catalog's.
 */
export function npcSaleValue(item: Pick<ItemInstance, 'catalogId' | 'catalogVersion' | 'tier' | 'rarity' | 'origin' | 'binding'>, catalog: Catalog, rules: Rules = RULES_V1): number | null {
  if (item.catalogVersion !== catalog.version || item.binding !== 'tradable' || item.origin === 'renown') return null;
  if (item.catalogId === catalog.salvage.id) return salvageSellValue(rules);
  const entry = isPotion(item.catalogId) ? catalog.potions[item.catalogId] : entryFor(catalog, item.catalogId);
  if (!entry || entry.tier !== item.tier || entry.rarity !== item.rarity) return null;
  return entry.npcSellValue;
}
