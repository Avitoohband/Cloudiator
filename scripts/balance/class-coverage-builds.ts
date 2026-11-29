import { validateBuild } from '../../supabase/functions/_shared/domain/build.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { CATALOG_V2, PVE_TEMPLATES } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { forgedDamage } from '../../supabase/functions/_shared/domain/forge.ts';
import { buildElementProfile, hasPveBow, type PveRole } from '../../supabase/functions/_shared/domain/pve-profile.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { ActivitySnapshot, Attributes, BuildSnapshot, CatalogItem, ClassId, EquipmentSlot, ItemInstance, Stance } from '../../supabase/functions/_shared/domain/types.ts';

export const coverageClasses = ['guardian', 'berserker', 'duelist'] as const satisfies readonly ClassId[];
export const coverageRoles = ['none', 'tank', 'summoner', 'buffer', 'ranger'] as const;
export type CoverageRole = typeof coverageRoles[number];

// Mirrors CLASS_SUGGESTIONS in src/features/character/creation-points.ts, as in pve30-runs.ts.
const keys = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
export const publishedClassShares = {
  guardian: [2, 0, 5, 2, 1], berserker: [5, 1, 2, 1, 1], duelist: [2, 4, 0, 0, 4],
} as const satisfies Record<ClassId, readonly number[]>;
// The Duelist creation tip gives no Vitality or Endurance. The PvE progression build puts
// two points into Vitality and one into Endurance per ten, while still putting the most into Agility.
export const coverageShares = { ...publishedClassShares, duelist: [2, 3, 2, 1, 2] } as const;

export const coverageSoloRoles: Record<CoverageRole, PveRole | null> = {
  none: null,
  tank: { id: 'tank', level: 3, ability: 'stand-firm' },
  summoner: { id: 'summoner', level: 3, ability: 'call-frost-spirit' },
  buffer: { id: 'buffer', level: 3, ability: 'ward' },
  ranger: { id: 'ranger', level: 3, ability: 'longshot' },
};

type GearTier = 1 | 5 | 10 | 15 | 17 | 20 | 22 | 25 | 27 | 30;
type DropWeapon = 'sword' | 'bow';
export type CoverageKit = {
  maxTier: GearTier;
  uncommonSlots?: readonly EquipmentSlot[];
  weaponUpgrade?: 1;
  goldShop?: true;
  deepReferenceWeapon?: DropWeapon;
};
const sources: Record<GearTier, string> = {
  1: 'Gold shop', 5: 'Gold shop', 10: 'Gold shop', 15: 'Slatewater Ford', 17: 'Siltgate Cistern', 20: 'Cinderstep Pass',
  22: 'Ashvault Foundry', 25: 'Stormglass Ridge', 27: 'Skychain Bastion', 30: 'Sunbreak Summit',
};

const slots = ['weapon', 'offHand', 'head', 'body', 'feet'] as const;
const lightArmor = [['leather-hood'], ['light-armor'], ['light-boots']] as const;
const mediumArmor = [['leather-hood', 'iron-helmet'], ['light-armor'], ['light-boots']] as const;
const allArmor = [['leather-hood', 'iron-helmet'], ['light-armor', 'heavy-armor'], ['light-boots', 'heavy-boots']] as const;
const lightWeapon = ['sword'] as const;
const oneHandWeapons = ['sword', 'axe'] as const;
const twoHandWeapons = ['bow', 'spear'] as const;

type BuildPreference = {
  stance: Stance;
  weapons: readonly string[];
  armor: readonly [readonly string[], readonly string[], readonly string[]];
};
function buildPreference(classId: ClassId, roleId: CoverageRole): BuildPreference {
  switch (roleId) {
    case 'tank': return { stance: 'defensive', weapons: lightWeapon, armor: allArmor };
    case 'ranger': return { stance: 'balanced', weapons: ['bow'], armor: lightArmor };
    case 'buffer': return { stance: 'balanced', weapons: lightWeapon, armor: classId === 'duelist' ? lightArmor : mediumArmor };
    case 'summoner': return { stance: 'balanced', weapons: classId === 'duelist' ? twoHandWeapons : oneHandWeapons,
      armor: classId === 'duelist' ? lightArmor : mediumArmor };
    case 'none': {
      if (classId === 'guardian') return { stance: 'defensive', weapons: oneHandWeapons, armor: allArmor };
      if (classId === 'berserker') return { stance: 'offensive', weapons: oneHandWeapons, armor: mediumArmor };
      return { stance: 'balanced', weapons: twoHandWeapons, armor: lightArmor };
    }
  }
}

function classAllocations(classId: ClassId, points: number): Attributes {
  const parts = coverageShares[classId].map((share, index) => ({ index, share,
    value: Math.floor(points * share / 10), remainder: points * share % 10 }));
  const remaining = points - parts.reduce((sum, part) => sum + part.value, 0);
  for (const part of [...parts].sort((a, b) => b.remainder - a.remainder || b.share - a.share || a.index - b.index).slice(0, remaining)) {
    part.value++;
  }
  return Object.fromEntries(keys.map((key, index) => [key, parts[index].value])) as Attributes;
}

const pool = Object.values(CATALOG_V2.items).filter(entry => entry.renownPrice === null && entry.rarity !== 'rare');
const familyOf = (entry: CatalogItem) => entry.arenaTemplate ?? entry.templateId;
function piece(entry: CatalogItem, ownerId: string, upgrade?: 1): ItemInstance {
  const legacy = Object.hasOwn(CATALOG_V1.items, entry.id);
  return { id: `${ownerId}-${entry.slot}-${entry.id}`, ownerId, catalogId: entry.id, catalogVersion: legacy ? 'v1' : 'v2',
    tier: entry.tier, rarity: entry.rarity, origin: legacy && entry.rarity === 'common' ? 'shop' : 'expedition',
    binding: entry.binding, stats: structuredClone(entry.stats), quantity: 1, reservation: null,
    ...(upgrade !== undefined ? { upgrade } : {}) };
}

function validatedKit(level: number, classId: ClassId, roleId: CoverageRole, kit: CoverageKit, ownerId: string): BuildSnapshot {
  const { stance, weapons, armor: preferredArmor } = buildPreference(classId, roleId);
  const armor = kit.goldShop || kit.deepReferenceWeapon ? allArmor : preferredArmor;
  // At 30 the 140-point cap includes 10 additional Training points over this prior-report anchor.
  const points = 10 + 4 * level;
  const allocations = classAllocations(classId, points);
  const empty = { weapon: null, offHand: null, head: null, body: null, feet: null };
  const base = { rulesVersion: 'v4', classId, stance, allocations };
  const { loadCapacity, attributes: { strength } } = deriveStats({ ...base, equipment: empty }, RULES_V4);
  const entries = (slot: EquipmentSlot, families: readonly string[]) => {
    const upgradeRarity = kit.uncommonSlots?.includes(slot);
    return pool.filter(entry => entry.slot === slot && entry.tier >= Math.min(10, kit.maxTier)
      && entry.tier <= kit.maxTier && families.includes(familyOf(entry))
      && (!kit.goldShop || (entry.tier === kit.maxTier && entry.moneyPrice !== null))
      && (!kit.deepReferenceWeapon || entry.tier === 10
        || (entry.tier !== 1 && entry.tier !== 5 && PVE_TEMPLATES[entry.tier].includes(entry.templateId)))
      && (entry.rarity === 'common' || (upgradeRarity && entry.rarity === 'uncommon')));
  };
  const weaponDps = (entry: CatalogItem) => {
    const item = piece(entry, ownerId, kit.weaponUpgrade);
    return (forgedDamage(item, RULES_V4) + strength * RULES_V4.combat.strengthDamage) / item.stats.intervalMs;
  };
  const weapon = entries('weapon', kit.deepReferenceWeapon ? [kit.deepReferenceWeapon] : weapons)
    .sort((a, b) => weaponDps(b) - weaponDps(a) || b.tier - a.tier)[0];
  if (!weapon) throw new Error(`No weapon for ${classId}/${roleId} at level ${level}`);

  const armorPieces = (slot: EquipmentSlot, families: readonly string[]) => families.map(family =>
    entries(slot, [family]).sort((a, b) => b.stats.armor - a.stats.armor || a.stats.weight - b.stats.weight || b.tier - a.tier)[0]);
  const shields = weapon.hands === 1 ? armorPieces('offHand', ['round-shield']) : [];
  const offHands = roleId === 'tank' ? shields : [...shields, null];
  const [heads, bodies, feet] = armor.map((families, index) => armorPieces(slots[index + 2], families));
  const options = offHands.flatMap(offHand => heads.flatMap(head => bodies.flatMap(body => feet.map(feet => {
    const pieces = [weapon, offHand, head, body, feet].filter(entry => entry !== null);
    const load = pieces.reduce((sum, entry) => sum + entry.stats.weight, 0);
    const rawArmor = pieces.reduce((sum, entry) => sum + entry.stats.armor, 0);
    return { offHand, head, body, feet, load, rawArmor };
  }))));
  const maxArmor = RULES_V4.combat.maximumArmorReduction / RULES_V4.combat.armorReductionPerPoint;
  const usable = options.filter(option => option.load <= loadCapacity);
  if (usable.length === 0) throw new Error(`No efficient armor for ${classId}/${roleId} at level ${level}`);
  // Raw armor above the mitigation cap has no benefit in solo play and can scale up upper dungeon bosses.
  const selected = usable.sort((a, b) => Math.min(b.rawArmor, maxArmor) - Math.min(a.rawArmor, maxArmor) || a.load - b.load)[0];
  const gear = { weapon, offHand: selected.offHand, head: selected.head, body: selected.body, feet: selected.feet };
  const owned = slots.flatMap(slot => {
    const entry = gear[slot];
    if (!entry) return [];
    const item = piece(entry, ownerId, slot === 'weapon' ? kit.weaponUpgrade : undefined);
    return [kit.deepReferenceWeapon ? { ...item, origin: 'expedition' as const } : item];
  });
  const ids = Object.fromEntries(slots.map(slot => [slot, owned.find(item => item.id.startsWith(`${ownerId}-${slot}-`))?.id ?? null])) as Record<EquipmentSlot, string | null>;
  const validation = validateBuild({ classId, stance, allocation: allocations, equipment: ids }, owned, points, level, RULES_V4);
  if (!validation.ok) throw new Error(`Invalid ${classId}/${roleId} level ${level} kit: ${validation.reason}`);
  return validation.snapshot;
}

export function coverageBuild(level: number, classId: ClassId, roleId: CoverageRole, kit: CoverageKit, ownerId = `${classId}-coverage`) {
  if (kit.maxTier > level) throw new Error(`Level ${level} cannot hold tier ${kit.maxTier}`);
  const worn = validatedKit(level, classId, 'none', kit, ownerId);
  const build = roleId === 'none' ? worn : validatedKit(level, classId, roleId, kit, ownerId);
  const role = coverageSoloRoles[roleId];
  if (roleId === 'ranger' && !hasPveBow(build)) throw new Error('Ranger needs a bow');
  const gear = Object.fromEntries(slots.map(slot => {
    const item = build.equipment[slot];
    return [slot, item && { catalogId: item.catalogId, family: familyOf(CATALOG_V2.items[item.catalogId]),
      tier: item.tier, rarity: item.rarity, upgrade: item.upgrade ?? 0,
      source: kit.deepReferenceWeapon
        ? ({ 10: 'Troll Hall', 17: 'Siltgate Cistern', 22: 'Ashvault Foundry', 27: 'Skychain Bastion' } as Record<number, string>)[item.tier] ?? `The Deep ${item.tier}`
        : item.tier === 10 && item.origin !== 'shop' ? 'Mountain Pass / Troll Hall' : sources[item.tier as GearTier],
      channel: item.origin === 'shop' ? 'shop' : (kit.deepReferenceWeapon ? [10, 17, 22, 27] : [17, 22, 27]).includes(item.tier) ? 'dungeon' : 'expedition' }];
  }));
  return { build, worn, role, gear, derived: deriveStats(build, RULES_V4), elements: buildElementProfile(build) };
}

type StarterTier = 0 | 5 | 10;
type StarterArmor = Record<'head' | 'body' | 'feet', StarterTier>;
const starterArmorSlots = ['head', 'body', 'feet'] as const;
const starterArmorFamilies = { head: 'iron-helmet', body: 'heavy-armor', feet: 'heavy-boots' } as const;
const starterArmorEntry = (slot: typeof starterArmorSlots[number], tier: 5 | 10) =>
  CATALOG_V1.items[`${starterArmorFamilies[slot]}:${tier}:common`];

export function slatewaterStarterCandidates() {
  const tiers = [0, 5, 10] as const;
  return tiers.flatMap(head => tiers.flatMap(body => tiers.map(feet => {
    const armor: StarterArmor = { head, body, feet };
    const items = starterArmorSlots.flatMap(slot => {
      const tier = armor[slot];
      if (tier === 0) return [];
      const entry = starterArmorEntry(slot, tier);
      if (entry.moneyPrice === null) throw new Error(`${entry.id} has no Gold shop price`);
      return [{ id: entry.id, name: entry.name, price: entry.moneyPrice }];
    });
    return { id: `${head}-${body}-${feet}`, armor, items, gold: items.reduce((sum, item) => sum + item.price, 0) };
  })));
}

export function withSlatewaterStarterArmor(input: ActivitySnapshot, armor: StarterArmor): ActivitySnapshot {
  if (input.choice.kind !== 'expedition' || input.choice.expeditionId !== 'slatewater-ford' ||
      input.build.classId !== 'duelist' || input.starting.level !== 15) throw new Error('Expected the level-15 Slatewater Duelist fixture');
  const replace = (base: BuildSnapshot) => {
    const equipment = { ...base.equipment };
    for (const slot of starterArmorSlots) {
      const tier = armor[slot];
      if (tier !== 0) equipment[slot] = piece(starterArmorEntry(slot, tier), base.equipment.weapon!.ownerId);
    }
    const owned = Object.values(equipment).filter(item => item !== null);
    const ids = Object.fromEntries(slots.map(slot => [slot, equipment[slot]?.id ?? null])) as Record<EquipmentSlot, string | null>;
    const result = validateBuild({ classId: base.classId, stance: base.stance, allocation: base.allocations, equipment: ids },
      owned, input.starting.earnedPoints, input.starting.level, RULES_V4);
    if (!result.ok) throw new Error(`Invalid Slatewater starter gear: ${result.reason}`);
    if (deriveStats(result.snapshot, RULES_V4).overload !== 0) throw new Error('Slatewater starter gear exceeds load capacity');
    return result.snapshot;
  };
  const build = replace(input.build);
  const pve = input.pve?.build ? { ...input.pve, build: replace(input.pve.build) } : input.pve;
  return { ...input, build, derived: deriveStats(build, RULES_V4), pve };
}
