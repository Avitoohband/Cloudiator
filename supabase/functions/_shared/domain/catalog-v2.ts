import type { DeepDepth, DungeonMode, NewDungeonId, NewExpeditionId } from '../contracts/commands.ts';
import { CATALOG_V1 } from './catalog-v1.ts';
import { decimal } from './combat-math.ts';
import { RULES_V3 } from './rules-v3.ts';
import { freezeDomain, type Attributes, type CatalogItem, type Dungeon, type DungeonMonster, type Expedition,
  type HiredBuild, type HiredRole } from './types.ts';

function balanced(level: number): Attributes {
  const points = 10 + 4 * level;
  const each = Math.floor(points / 5), left = points % 5;
  return { strength: each + Number(left > 0), agility: each + Number(left > 1), vitality: each + Number(left > 2),
    endurance: each + Number(left > 3), precision: each };
}

const itemTiers = [15, 17, 20, 22, 25, 27, 30] as const;
// Listed order is weapon, two-handed weapon, shield, head, body and feet. Expedition weights follow this order.
// The final value on a retuned weapon is its original Common damage used for Arena eligibility and existing hire kits.
const tierGear = [
  [ ['Slatewater Axe', 'axe', 20, 1400, 6], ['Reedstring Bow', 'bow', 20, 1100, 3, 15],
    ['Ford Buckler', 'round-shield', 6.5, 5], ['Silt Hood', 'leather-hood', 4, 1], ['Ford Coat', 'light-armor', 8, 5], ['Reedwalk Boots', 'light-boots', 3, 2] ],
  [ ['Siltgate Blade', 'sword', 18, 1000, 4], ['Canal Pike', 'spear', 27, 1200, 6, 21],
    // 2.0.4 (Avi, 16 Dec 2026: "make sure level 30 is better. check for all items"): body and feet rose from 12 and 4, the level 10 pieces' armor.
    ['Sluice Shield', 'round-shield', 7, 5], ['Cistern Helm', 'iron-helmet', 6.5, 4], ['Sluiceplate', 'heavy-armor', 12.5, 11], ['Mooring Boots', 'heavy-boots', 4.25, 4] ],
  [ ['Cinderstep Axe', 'axe', 24, 1175, 6], ['Embercord Bow', 'bow', 31, 1100, 3, 28],
    ['Ashwood Shield', 'round-shield', 7.5, 5], ['Kiln Hood', 'leather-hood', 6, 1], ['Cinderweave Coat', 'light-armor', 12, 5], ['Cinderstep Boots', 'light-boots', 4, 2] ],
  [ ['Bellows Blade', 'sword', 23, 1000, 4], ['Ashvault Spear', 'spear', 33, 1200, 6, 27],
    ['Clinker Shield', 'round-shield', 8, 5], ['Bellows Helm', 'iron-helmet', 7, 4], ['Ashvault Plate', 'heavy-armor', 13, 11], ['Rivet Boots', 'heavy-boots', 4.5, 4] ],
  [ ['Stormglass Axe', 'axe', 29, 1125, 6], ['Ridgewire Bow', 'bow', 36, 1100, 3, 33],
    ['Stormglass Shield', 'round-shield', 8.5, 5], ['Ridge Hood', 'leather-hood', 7, 1], ['Windbreak Coat', 'light-armor', 12.5, 5], ['Ridgewalk Boots', 'light-boots', 4.5, 2] ],
  [ ['Chainward Blade', 'sword', 27, 1000, 4], ['Skychain Spear', 'spear', 40, 1200, 6, 31],
    ['Bastion Shield', 'round-shield', 9, 5], ['Skychain Helm', 'iron-helmet', 7.5, 4], ['Chainward Plate', 'heavy-armor', 14, 11], ['Chainstep Boots', 'heavy-boots', 5, 4] ],
  [ ['Sunbreak Blade', 'sword', 30, 1000, 4], ['Horizon Bow', 'bow', 41, 1100, 3, 29],
    // 2.0.3 (Avi, 11 Dec 2026: "the level 30 shield has the same stats as the level 27"): shield, body and feet rose from 9, 14 and 5.
    ['Summit Shield', 'round-shield', 9.5, 5], ['Sunbreak Helm', 'iron-helmet', 8, 4], ['Summit Plate', 'heavy-armor', 15, 11], ['Crest Boots', 'heavy-boots', 5.5, 4] ],
] as const;
type NewTier = typeof itemTiers[number];
const rarityNames = ['common', 'uncommon', 'rare'] as const;
const slots = ['weapon', 'weapon', 'offHand', 'head', 'body', 'feet'] as const;
const hands = [1, 2, 0, 0, 0, 0] as const;
const slug = (name: string) => name.toLowerCase().replaceAll(' ', '-');
/**
 * A rarity-scaled stat as SQL's `round(amount × factor, 2)` computes it: the exact decimal product, half away from zero.
 * Float `Math.round` gave 8.5 × 1.15 = 9.775 as 9.77 where the database expects 9.78, so settlement refused that drop
 * and the world's boundary waited behind it (hotfix 2026-12-04).
 */
function rarityStat(amount: number, factor: number): number {
  const a = decimal(amount), f = decimal(factor);
  const numerator = a.numerator * f.numerator * 100n, denominator = a.denominator * f.denominator;
  return Number((2n * numerator + denominator) / (2n * denominator)) / 100;
}
const items: Record<string, CatalogItem> = Object.create(null);
const originalWeaponDamage: Record<string, number> = Object.create(null);
const poolTemplates = {} as Record<NewTier, string[]>;
for (const [i, tier] of itemTiers.entries()) {
  poolTemplates[tier] = tierGear[i].map(([name]) => slug(name));
  for (const [n, [name, arenaTemplate, amount, intervalOrWeight, weaponWeight, originalAmount]] of tierGear[i].entries()) {
    const slot = slots[n], templateId = poolTemplates[tier][n];
    for (const rarity of rarityNames) {
      const scaled = rarityStat(amount, RULES_V3.rarities[rarity].stats);
      const id = `${templateId}:${tier}:${rarity}`;
      if (originalAmount !== undefined) {
        originalWeaponDamage[id] = rarityStat(originalAmount, RULES_V3.rarities[rarity].stats);
      }
      items[id] = { id, name, templateId, arenaTemplate, slot, hands: hands[n], tier, rarity, binding: 'bound',
        moneyPrice: null, renownPrice: null, npcSellValue: null, stats: { damage: slot === 'weapon' ? scaled : 0,
          intervalMs: slot === 'weapon' ? intervalOrWeight : 0, armor: slot === 'weapon' ? 0 : scaled,
          weight: weaponWeight ?? intervalOrWeight, attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 } } };
    }
  }
}
export const PVE_TEMPLATES = freezeDomain(poolTemplates);
export const PVE_ORIGINAL_WEAPON_DAMAGE: Readonly<Partial<Record<string, number>>> = freezeDomain(originalWeaponDamage);

function expedition(id: NewExpeditionId, name: string, level: DeepDepth, names: [string, string, string],
  hp: number, damage: number, intervalMs: number, armor: number, xp: number, money: number, salvageQuantity: number,
  gearChance: number, weights: [number, number, number, number, number, number]) {
  return { id, name, requiredLevel: level, encounters: 3, rewards: { xp, money, salvageQuantity, gearChance, gearTier: level },
    enemy: { name: names[1], maxHp: hp, damage, intervalMs, armor, stance: 'balanced' as const, attributes: balanced(level) }, names, weights } satisfies Expedition & { names: string[]; weights: number[] };
}

export const PVE_EXPEDITIONS = freezeDomain({
  'slatewater-ford': expedition('slatewater-ford', 'Slatewater Ford', 15, ['Reed crawler', 'Ford scavenger', 'Slateback'], 215, 34, 1200, 4, 300, 20, 3, .40, [15, 15, 30, 15, 15, 10]),
  'cinderstep-pass': expedition('cinderstep-pass', 'Cinderstep Pass', 20, ['Coal runner', 'Kiln prowler', 'Ashback'], 325, 38, 1150, 6, 500, 25, 4, .39, [19, 24, 15, 14, 14, 14]),
  'stormglass-ridge': expedition('stormglass-ridge', 'Stormglass Ridge', 25, ['Ridge prowler', 'Glasshorn', 'Gale stalker'], 415, 48, 1125, 8, 750, 30, 5, .39, [19, 24, 15, 14, 14, 14]),
  'sunbreak-summit': expedition('sunbreak-summit', 'Sunbreak Summit', 30, ['Crest runner', 'Sunhorn', 'Summit sentinel'], 500, 59, 1100, 10, 950, 35, 6, .45, [30, 20, 10, 15, 15, 10]),
});

function monster(name: string, level: number, maxHp: number, damage: number, intervalMs: number, armor: number): DungeonMonster {
  return { name, creature: slug(name), maxHp, damage, intervalMs, armor, attributes: balanced(level), stance: 'balanced' };
}

function hires(tier: 15 | 20 | 25, level: number): Record<HiredRole, HiredBuild> {
  const templates = PVE_TEMPLATES[tier].map(id => `${id}:${tier}:common`);
  const [weapon, twoHand, offHand, head, body, feet] = templates;
  const shared = { head, body, feet };
  return {
    guard: { classId: 'guardian', stance: 'defensive', allocations: balanced(level), equipment: { ...shared, weapon, offHand } },
    striker: { classId: 'berserker', stance: 'offensive', allocations: balanced(level), equipment: { ...shared, weapon, offHand } },
    skirmisher: { classId: 'duelist', stance: 'balanced', allocations: balanced(level), equipment: { ...shared, weapon: twoHand, offHand: null } },
  };
}

function dungeon(id: NewDungeonId, name: string, requiredLevel: 17 | 22 | 27, fullRewardsMaxLevel: 21 | 26 | 30,
  roomNames: [string, string, string], names: [string, string, string, string], starter: [number, number, number, number],
  majorKnots: [number, number, number], majorStats: [number, number, number, number], previous: 15 | 20 | 25,
  room: [number, number], boss: [number, number, number], hint: string) {
  const [hp, damage, interval, armor] = starter;
  const runner = monster(names[0], requiredLevel, hp, damage, interval, armor);
  const guard = monster(names[1], requiredLevel, Math.round(hp * 1.25), Math.round(damage * 1.10), interval + 150, armor + 2);
  const caster = monster(names[2], requiredLevel, Math.round(hp * .80), Math.round(damage * 1.15), interval - 50, armor - 2);
  const [majorDamage, challengeDamage, majorInterval, majorArmor] = majorStats;
  const major = monster(names[3], requiredLevel, majorKnots[0], majorDamage, majorInterval, majorArmor);
  return { id, name, requiredLevel, fullRewardsMaxLevel, map: id, major, roomNames, hint, challengeDamage, majorKnots,
    rooms: [[runner, runner, runner], [runner, runner, guard], [guard, caster, caster]] as Dungeon['rooms'],
    hired: hires(previous, requiredLevel), room: { xp: room[0], money: room[1], gearChance: .06 },
    boss: { xp: boss[0], money: boss[1], salvageQuantity: boss[2] } };
}

export const PVE_DUNGEONS = freezeDomain({
  'siltgate-cistern': dungeon('siltgate-cistern', 'Siltgate Cistern', 17, 21, ['Inlet stairs', 'Flood chamber', 'Sluice bridge'],
    ['Silt Runner', 'Gate Guard', 'Watercaller', 'The Sluicekeeper'], [205, 21, 1150, 4], [2050, 2450, 3050], [35, 35, 1300, 9],
    15, [255, 5], [430, 105, 18], 'The Sluicekeeper can hit the whole party.'),
  'ashvault-foundry': dungeon('ashvault-foundry', 'Ashvault Foundry', 22, 26, ['Coal walk', 'Pouring floor', 'Furnace lip'],
    ['Coal Runner', 'Kiln Guard', 'Embercaster', 'The Bellows Heart'], [260, 27, 1100, 6], [2600, 3050, 3725], [70, 71, 1275, 11],
    20, [280, 6], [380, 110, 20], 'At half health, the Bellows Heart starts hitting the whole party.'),
  'skychain-bastion': dungeon('skychain-bastion', 'Skychain Bastion', 27, 30, ['Anchor yard', 'Hanging walk', 'Crest gate'],
    ['Chain Runner', 'Anchor Guard', 'Windcaller', 'The Chain Marshal'], [330, 33, 1075, 8], [3200, 3725, 4515], [73, 74, 1250, 13],
    25, [315, 7], [310, 115, 22], 'After a sweep, the Chain Marshal goes for the weakest fighter.'),
});

export function isNewDungeonId(id: string): id is NewDungeonId { return Object.hasOwn(PVE_DUNGEONS, id); }
export function isNewExpeditionId(id: string): id is NewExpeditionId { return Object.hasOwn(PVE_EXPEDITIONS, id); }

function depth(level: DeepDepth, names: [string, string, string, string], hp: number, damage: number, intervalMs: number, armor: number,
  room: [number, number], boss: [number, number, number, number]) {
  const scales = [[.55, .80, -2], [.75, .95, 0], [.65, .90, -2], [1, 1, 0]];
  return { level, names, enemies: scales.map(([health, attack, defense], index) =>
    monster(names[index], level, Math.round(hp * health), Math.round(damage * attack), intervalMs, armor + defense)),
    room: { xp: room[0], money: room[1] }, boss: { xp: boss[0], money: boss[1], salvageQuantity: boss[2], gearChance: boss[3] } };
}

export const DEEP_DEPTHS = freezeDomain({
  15: depth(15, ['Flooded steps', 'Silt Guard', 'Stillwater gallery', 'The Undertow'], 390, 28, 1200, 5, [65, 4], [430, 22, 6, .80]),
  20: depth(20, ['Cinder landing', 'Kiln Warden', 'Ember gallery', 'The Coal Crown'], 485, 35, 1175, 7, [90, 5], [600, 28, 8, .85]),
  25: depth(25, ['Glass stair', 'Shale Warden', 'Echo span', 'The Hollow Gale'], 585, 42, 1150, 9, [120, 6], [810, 35, 10, .90]),
  30: depth(30, ['Sunless landing', 'Vault Warden', 'Stillforge bridge', 'The Last Lantern'], 705, 49, 1125, 11, [150, 7], [1050, 42, 12, 1]),
});

export function hiredHealthDamageFactor(id: NewDungeonId, mode: DungeonMode, humans: number): number {
  if (humans === 1) return id === 'siltgate-cistern' ? .95 : .96;
  if (id === 'siltgate-cistern') return mode === 'challenge' ? .99 : .96;
  return 1;
}

export const CATALOG_V2 = freezeDomain({ ...CATALOG_V1, version: 'v2', items: { ...CATALOG_V1.items, ...items },
  expeditions: { ...CATALOG_V1.expeditions, ...PVE_EXPEDITIONS }, dungeons: { ...CATALOG_V1.dungeons, ...PVE_DUNGEONS },
  deep: DEEP_DEPTHS });
