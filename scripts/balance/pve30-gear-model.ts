import { readFileSync } from 'node:fs';
import { helperAllocations } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { Attributes, BuildSnapshot, EquipmentSlot, ItemInstance } from '../../supabase/functions/_shared/domain/types.ts';
import { buildAt } from './verify-v3.ts';

export const evidenceRoot = '.superpowers/pve30';
export const upperSetup = `${evidenceRoot}/upper-round4/holdout.setup.json`;
export const siltSetup = `${evidenceRoot}/regression-round4/siltgate.setup.json`;
export const expeditionSetup = `${evidenceRoot}/regression-round4/expeditions.setup.json`;
const read = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8'));

type Gear = { weapons: [number, number, number][]; armor: [number, number][] };
export type ExpeditionTier = 15 | 20 | 25 | 30;
export type GearTier = 15 | 17 | 20 | 22 | 25 | 27 | 30;
export type Hands = 1 | 2;
export const gearTiers = [15, 17, 20, 22, 25, 27, 30] as const satisfies readonly GearTier[];
export const templates = ['weapon1', 'weapon2', 'offHand', 'head', 'body', 'feet'] as const;
export type Template = typeof templates[number];
export const rarities = ['common', 'uncommon', 'rare'] as const;
export type Rarity = typeof rarities[number];
export const rarityShares = [.70, .25, .05] as const;
export const slots: Record<Template, EquipmentSlot> = {
  weapon1: 'weapon', weapon2: 'weapon', offHand: 'offHand', head: 'head', body: 'body', feet: 'feet',
};
const gear = {
  ...(read(upperSetup) as { gear: Record<20 | 22 | 25 | 27, Gear> }).gear,
  ...(read(siltSetup) as { equipment: Record<15 | 17, Gear> }).equipment,
  30: { weapons: [[30, 1000, 4], [29, 1100, 3]], armor: [[9, 5], [8, 4], [14, 11], [5, 4]] } satisfies Gear,
};
const zero: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };

export const expeditionRoutes = (read(expeditionSetup) as { registeredRoutes: Array<{
  route: { id: string; level: ExpeditionTier; priorTier: GearTier | 10; chance: number; salvage: number; money: number; xp: number };
}> }).registeredRoutes.map(({ route }) => route);

export function gearItem(tier: GearTier, template: Template, rarity: Rarity): ItemInstance {
  const index = templates.indexOf(template);
  const weapon = index < 2;
  const [damage, intervalMs, weight] = weapon ? gear[tier].weapons[index] : [0, 0, gear[tier].armor[index - 2][1]];
  const armor = weapon ? 0 : gear[tier].armor[index - 2][0];
  const stat = (value: number) => Math.round(value * Math.round(RULES_V3.rarities[rarity].stats * 100)) / 100;
  const id = `${template}:${tier}:${rarity}`;
  return { id, ownerId: 'balance-fixture', catalogId: id, catalogVersion: 'pve30-balance', tier: tier as ItemInstance['tier'],
    rarity, stats: { damage: stat(damage), intervalMs, weight, armor: stat(armor), attributes: zero },
    origin: 'expedition', binding: 'bound', quantity: 1, reservation: null };
}

export function baselineKit(level: number, priorTier: GearTier | 10, hands: Hands): BuildSnapshot {
  const classId = hands === 1 ? 'guardian' : 'duelist';
  if (priorTier === 10) return buildAt(level, classId, hands === 1 ? 'sword' : 'bow', hands === 1 ? 'heavy' : 'light');
  return { rulesVersion: 'v3', classId, stance: hands === 1 ? 'defensive' : 'balanced', allocations: helperAllocations(level),
    equipment: { weapon: gearItem(priorTier, hands === 1 ? 'weapon1' : 'weapon2', 'common'),
      offHand: hands === 1 ? gearItem(priorTier, 'offHand', 'common') : null, head: gearItem(priorTier, 'head', 'common'),
      body: gearItem(priorTier, 'body', 'common'), feet: gearItem(priorTier, 'feet', 'common') } };
}

export function compatible(template: Template, hands: Hands): boolean {
  if (template === 'weapon1' || template === 'offHand') return hands === 1;
  if (template === 'weapon2') return hands === 2;
  return true;
}

export function usefulGear(build: BuildSnapshot, hands: Hands, template: Template, item: ItemInstance, cost: number): boolean {
  if (!compatible(template, hands)) return false;
  const rules = RULES_V3;
  const slot = slots[template];
  const before = deriveStats(build, rules);
  const after = deriveStats({ ...build, equipment: { ...build.equipment, [slot]: item } }, rules);
  if (activityCost(cost, after.overload) > activityCost(cost, before.overload)) return false;
  if (slot === 'weapon') {
    const dps = (stats: typeof before) => (stats.weaponDamage + stats.attributes.strength * rules.combat.strengthDamage) / stats.weaponIntervalMs;
    return dps(after) > dps(before);
  }
  const mitigation = (value: number) => Math.min(rules.combat.maximumArmorReduction, value * rules.combat.armorReductionPerPoint);
  return mitigation(after.armor) > mitigation(before.armor);
}
