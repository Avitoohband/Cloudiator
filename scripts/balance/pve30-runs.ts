import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { makeFighter, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { activityCost, deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import type { Attributes, BuildSnapshot, ClassId, ItemInstance, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { wilson } from './sims.ts';
import { balancedPoints, buildAt } from './verify-v3.ts';

const approvedDesign = 'docs/superpowers/specs/2026-11-26-pve30-design.md';
const rules = RULES_V3;
const keys = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
export const expeditionRoutes = [
  { id: 'slatewater-ford', level: 15, priorTier: 10, hp: 245, damage: 25, intervalMs: 1200, armor: 4, xp: 300, money: 20, salvage: 3, chance: .2 },
  { id: 'cinderstep-pass', level: 20, priorTier: 17, hp: 325, damage: 32, intervalMs: 1150, armor: 6, xp: 500, money: 25, salvage: 4, chance: .22 },
  { id: 'stormglass-ridge', level: 25, priorTier: 22, hp: 415, damage: 39, intervalMs: 1125, armor: 8, xp: 750, money: 30, salvage: 5, chance: .24 },
  { id: 'sunbreak-summit', level: 30, priorTier: 27, hp: 500, damage: 46, intervalMs: 1100, armor: 10, xp: 950, money: 35, salvage: 6, chance: .26 },
] as const;
export type ExpeditionFixture = Readonly<{ id: string; level: number; priorTier: number; hp: number; damage: number;
  intervalMs: number; armor: number; xp: number; money: number; salvage: number; chance: number }>;
type Weapon = 'sword' | 'axe' | 'spear' | 'bow';
type Armor = 'light' | 'medium' | 'heavy';
type Rarity = ItemInstance['rarity'];
type Gear = Readonly<{ name: string; attack: number; intervalMs: number; weight: number; hands: 1 | 2; family: Weapon }>;
type Protection = Readonly<{ name: string; armor: number; weight: number }>;
type Kit = Readonly<{ weapons: readonly [Gear, Gear]; protection: readonly [Protection, Protection, Protection, Protection] }>;
const weapon = (name: string, family: Weapon, attack: number, intervalMs: number, weight: number, hands: 1 | 2): Gear =>
  ({ name, family, attack, intervalMs, weight, hands });
const armor = (name: string, value: number, weight: number): Protection => ({ name, armor: value, weight });
const kits: Record<number, Kit> = {
  15: { weapons: [weapon('Slatewater Axe', 'axe', 20, 1400, 6, 1), weapon('Reedstring Bow', 'bow', 15, 1100, 3, 2)],
    protection: [armor('Ford Buckler', 6.5, 5), armor('Silt Hood', 4, 1), armor('Ford Coat', 8, 5), armor('Reedwalk Boots', 3, 2)] },
  17: { weapons: [weapon('Siltgate Blade', 'sword', 18, 1000, 4, 1), weapon('Canal Pike', 'spear', 21, 1200, 6, 2)],
    protection: [armor('Sluice Shield', 7, 5), armor('Cistern Helm', 6.5, 4), armor('Sluiceplate', 12, 11), armor('Mooring Boots', 4, 4)] },
  20: { weapons: [weapon('Cinderstep Axe', 'axe', 24, 1400, 6, 1), weapon('Embercord Bow', 'bow', 20, 1100, 3, 2)],
    protection: [armor('Ashwood Shield', 7.5, 5), armor('Kiln Hood', 5, 1), armor('Cinderweave Coat', 9, 5), armor('Cinderstep Boots', 3.5, 2)] },
  22: { weapons: [weapon('Bellows Blade', 'sword', 23, 1000, 4, 1), weapon('Ashvault Spear', 'spear', 27, 1200, 6, 2)],
    protection: [armor('Clinker Shield', 8, 5), armor('Bellows Helm', 7, 4), armor('Ashvault Plate', 13, 11), armor('Rivet Boots', 4.5, 4)] },
  25: { weapons: [weapon('Stormglass Axe', 'axe', 29, 1400, 6, 1), weapon('Ridgewire Bow', 'bow', 24, 1100, 3, 2)],
    protection: [armor('Stormglass Shield', 8.5, 5), armor('Ridge Hood', 5.5, 1), armor('Windbreak Coat', 10, 5), armor('Ridgewalk Boots', 4, 2)] },
  27: { weapons: [weapon('Chainward Blade', 'sword', 27, 1000, 4, 1), weapon('Skychain Spear', 'spear', 31, 1200, 6, 2)],
    protection: [armor('Bastion Shield', 9, 5), armor('Skychain Helm', 7.5, 4), armor('Chainward Plate', 14, 11), armor('Chainstep Boots', 5, 4)] },
  30: { weapons: [weapon('Sunbreak Blade', 'sword', 30, 1000, 4, 1), weapon('Horizon Bow', 'bow', 29, 1100, 3, 2)],
    protection: [armor('Summit Shield', 9, 5), armor('Sunbreak Helm', 8, 4), armor('Summit Plate', 14, 11), armor('Crest Boots', 5, 4)] },
};

type Recipe = Readonly<{ classId: ClassId; stance: Stance; armor: Armor; hands: 1 | 2; profile: 'balanced' | 'suggested' }>;
const classSuggestedShares: Record<ClassId, readonly number[]> = {
  berserker: [5, 1, 2, 1, 1], guardian: [2, 0, 5, 2, 1], duelist: [2, 4, 0, 0, 4],
};
export const expeditionRecipes = [
  { classId: 'guardian', stance: 'defensive', armor: 'heavy', hands: 1, profile: 'balanced' },
  { classId: 'berserker', stance: 'offensive', armor: 'medium', hands: 1, profile: 'balanced' },
  { classId: 'duelist', stance: 'balanced', armor: 'light', hands: 2, profile: 'balanced' },
  { classId: 'guardian', stance: 'balanced', armor: 'heavy', hands: 1, profile: 'suggested' },
  { classId: 'berserker', stance: 'balanced', armor: 'heavy', hands: 1, profile: 'suggested' },
  { classId: 'duelist', stance: 'balanced', armor: 'medium', hands: 2, profile: 'suggested' },
] as const satisfies readonly Recipe[];

export type ExpeditionGearTuning = Readonly<{ headArmor?: number; bodyArmor?: number; feetArmor?: number;
  oneHandIntervalMs?: number; twoHandDamage?: number; carryLegacyArmor?: boolean }>;

function attributes(level: number, recipe: Recipe, pointCap: boolean): Attributes {
  const base = level === 30 && pointCap ? 140 : 10 + 4 * level;
  const shares = recipe.profile === 'balanced' ? keys.map(() => 2) : classSuggestedShares[recipe.classId];
  const parts = shares.map((share, index) => ({ index, share, units: Math.floor(base * share / 10), remainder: base * share % 10 }));
  const leftover = base - parts.reduce((sum, part) => sum + part.units, 0);
  for (const part of parts.slice().sort((a, b) => b.remainder - a.remainder || b.share - a.share || a.index - b.index).slice(0, leftover)) part.units++;
  return Object.fromEntries(keys.map((key, index) => [key, parts[index].units])) as Attributes;
}

function previewItem(gear: Gear | Protection, tier: number, rarity: Rarity): ItemInstance {
  const catalogId = `${gear.name.toLowerCase().replaceAll(' ', '-')}:${tier}:${rarity}`;
  const stat = (value: number) => Math.round(value * rules.rarities[rarity].stats * 100) / 100;
  const stats = { attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 }, weight: gear.weight,
    damage: 'attack' in gear ? stat(gear.attack) : 0, intervalMs: 'attack' in gear ? gear.intervalMs : 0,
    armor: 'armor' in gear ? stat(gear.armor) : 0 };
  // This fixture feeds frozen stats to v3. The actual v2 catalog and its tier union do not exist yet.
  return { id: catalogId, ownerId: 'subject', catalogId, catalogVersion: 'pve30-sim', tier: tier as ItemInstance['tier'], rarity, stats,
    quantity: 1, origin: 'expedition', binding: 'bound', reservation: null };
}

function legacyGear(build: BuildSnapshot, rarity: Rarity): BuildSnapshot['equipment'] {
  if (rarity === 'common') return build.equipment;
  return Object.fromEntries(Object.entries(build.equipment).map(([slot, old]) => {
    if (!old) return [slot, null];
    const row = CATALOG_V1.items[old.catalogId.replace(':common', `:${rarity}`)];
    return [slot, { ...old, catalogId: row.id, rarity, stats: row.stats, origin: 'expedition' }];
  })) as BuildSnapshot['equipment'];
}

function makeBuild(level: number, tier: number, recipe: Recipe, rarity: Rarity, pointCap: boolean, tuning: ExpeditionGearTuning): BuildSnapshot {
  const base = buildAt(level, recipe.classId, recipe.hands === 1 ? (recipe.classId === 'berserker' ? 'axe' : 'sword') : 'bow', recipe.armor);
  const v3 = { ...base, allocations: attributes(level, recipe, pointCap), stance: recipe.stance };
  if (tier === 10) return { ...v3, equipment: legacyGear(base, rarity) };
  const { weapons, protection: [shield, head, body, feet] } = kits[tier];
  const selectedWeapon = recipe.hands === 1
    ? { ...weapons[0], intervalMs: tuning.oneHandIntervalMs ?? weapons[0].intervalMs }
    : { ...weapons[1], attack: tuning.twoHandDamage ?? weapons[1].attack };
  const protection = tuning.carryLegacyArmor ? legacyGear(base, rarity) : {
    offHand: recipe.hands === 1 ? previewItem(shield, tier, rarity) : null,
    head: previewItem({ ...head, armor: tuning.headArmor ?? head.armor }, tier, rarity),
    body: previewItem({ ...body, armor: tuning.bodyArmor ?? body.armor }, tier, rarity),
    feet: previewItem({ ...feet, armor: tuning.feetArmor ?? feet.armor }, tier, rarity),
  };
  return { ...v3, equipment: { ...protection, weapon: previewItem(selectedWeapon, tier, rarity) } };
}

export function sampleExpedition(route: ExpeditionFixture, recipe: Recipe, tier: number, rarity: Rarity, potionCount: number, pointCap: boolean,
  samples: number, seedStart: number, tuning: ExpeditionGearTuning = {}) {
  const build = makeBuild(route.level, tier, recipe, rarity, pointCap, tuning);
  const player = makeFighter(build, 'expedition', rules);
  const derived = deriveStats(build, rules);
  const cost = activityCost(rules.activityStamina.expedition, derived.overload);
  const enemies = [.9, 1, 1.1].map(scale => monsterFighter({ name: 'Expedition foe', creature: 'dire-wolf',
    attributes: balancedPoints(route.level), maxHp: Math.round(scale * route.hp), damage: Math.round(scale * route.damage),
    intervalMs: route.intervalMs, armor: route.armor, stance: 'balanced' }, rules));
  const potion = potionCount > 0 ? { belowPercent: 40 as const, count: potionCount } : undefined;
  const raw: { wins: number; timeouts: number; used: number; durationMs: number; drop: string | null }[] = [];
  const rarityCounts = { common: 0, uncommon: 0, rare: 0 };
  for (let i = 0; i < samples; i++) {
    const seed = `pve30-expedition:${route.id}:${seedStart + i}`;
    let hp = player.maxHealth, won = 0, timeout = 0, left = potionCount, duration = 0;
    for (const [stage, enemy] of enemies.entries()) {
      const allowance = participantPotion(player, potion, left, rules);
      const log = simulateBattle({ battleId: `${route.id}:${stage + 1}`, rulesVersion: rules.version, rules,
        fighters: [{ id: 'subject', name: 'Subject', gladiatorId: 'subject', snapshot: player, startingHealth: hp, ...(allowance ? { potion: allowance } : {}) },
          { id: 'enemy', name: 'Expedition foe', gladiatorId: null, snapshot: enemy }] }, `${seed}:encounter:${stage + 1}`);
      duration += log.durationMs;
      timeout += Number(log.durationMs === rules.combat.maximumDurationMs);
      left -= log.events.filter(event => event.kind === 'potion' && event.drinkerId === 'subject').length;
      if (log.winnerId !== 'subject') break;
      won++;
      hp = Math.min(player.maxHealth, log.finalHp[0] + Math.floor(player.maxHealth * .2));
    }
    let drop: string | null = null;
    const draw = seededRandom(`${seed}:loot`);
    if (won === enemies.length && draw() < route.chance) {
      const rarityDraw = draw();
      const rarity = rarityDraw < .70 ? 'common' : rarityDraw < .95 ? 'uncommon' : 'rare';
      const pool = [...kits[route.level].weapons, ...kits[route.level].protection].map(item => item.name).sort();
      drop = `${pool[Math.floor(draw() * pool.length)]}:${rarity}`;
      rarityCounts[rarity]++;
    }
    raw.push({ wins: won, timeouts: timeout, used: potionCount - left, durationMs: duration, drop });
  }
  const wins = raw.filter(row => row.wins === enemies.length).length;
  const winRate = wins / samples;
  return { recipe, tier, rarity, potionCount, pointCap, allocation: build.allocations, player, cost, staminaMaximum: derived.maxStamina, wins, winRate,
    wilson95: wilson(wins, samples), timeouts: raw.reduce((count, row) => count + row.timeouts, 0), rarityCounts,
    payoutPerSlot: { xp: route.xp * winRate, money: route.money * winRate, salvage: route.salvage * winRate,
      xpPerStamina: route.xp * winRate / cost, gear: Object.values(rarityCounts).reduce((a, b) => a + b, 0) / samples },
    firstSeed: `pve30-expedition:${route.id}:${seedStart}`, lastSeed: `pve30-expedition:${route.id}:${seedStart + samples - 1}`, raw };
}

function runExpeditions(samples: number, seedStart: number, mode: 'full' | 'cinderstep-potions') {
  const routes = mode === 'full' ? expeditionRoutes : expeditionRoutes.filter(route => route.id === 'cinderstep-pass');
  const potionCounts = mode === 'full' ? [0, 3] : [1, 2];
  return routes.map(route => {
    const runs = expeditionRecipes.flatMap(recipe => [route.priorTier, route.level].flatMap(tier => potionCounts.map(count =>
      sampleExpedition(route, recipe, tier, 'common', count, true, samples, seedStart))));
    const endgameControls = route.level === 30 ? expeditionRecipes.slice(0, 3).map(recipe =>
      sampleExpedition(route, recipe, route.priorTier, 'common', 0, false, samples, seedStart)) : [];
    const summarize = ({ recipe, tier, potionCount, winRate, wilson95, timeouts, player }: typeof runs[number]) =>
      ({ ...recipe, tier, potionCount, winRate, wilson95, timeouts, health: player.maxHealth, armor: player.armor });
    console.log(JSON.stringify({ route: route.id, runs: runs.map(summarize), endgameControls: endgameControls.map(summarize) }));
    return { route, runs, endgameControls };
  });
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const hash = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex');
  const output = process.argv[2];
  const samples = Number(process.argv[3] ?? 2000);
  const seedStart = Number(process.argv[4] ?? 0);
  const mode = process.argv[5] ?? 'full';
  if (!output || !Number.isSafeInteger(samples) || samples < 1 || !Number.isSafeInteger(seedStart) || seedStart < 0
    || (mode !== 'full' && mode !== 'cinderstep-potions')) {
    throw new RangeError('Usage: node scripts/balance/pve30-runs.ts <evidence-prefix> [samples=2000] [seedStart=0] [full|cinderstep-potions]');
  }
  const prefix = resolve(output);
  const sourceFiles = ['scripts/balance/pve30-runs.ts', approvedDesign, 'scripts/balance/verify-v3.ts',
    'scripts/balance/sims.ts', 'src/features/character/creation-points.ts',
    ...['catalog-v1.ts', 'combat.ts', 'combat-math.ts', 'dungeon.ts', 'potions.ts', 'random.ts', 'rules-v1.ts', 'rules-v2.ts', 'rules-v3.ts', 'stats.ts']
      .map(file => `supabase/functions/_shared/domain/${file}`)];
  const setup = { sampler: 'pve30-expedition/2', node: process.version, samples, seedStart, mode,
    sourceHashes: Object.fromEntries(sourceFiles.map(path => [path, hash(path)])),
    approvedDesign, routes: expeditionRoutes, kits, recipes: expeditionRecipes, classSuggestedShares,
    startingHealth: 'Full at first encounter, exact v3 order and potion rules, 20% carry-over recovery after each nonterminal win.',
    gear: 'Prior-tier and matching-tier Common equipment, unupgraded. The higher-tier kit uses compatible slots from the six-item pool.',
    comparison: 'Every cell for the same route uses matched encounter seeds. Extra cap-30 controls use baseline 130 points with identical gear.',
    scope: 'First balance slice. Partial progression, pacing, high gear/forging, legacy expedition parity, dungeon and Deep are separate gates.' };
  writeFileSync(`${prefix}.setup.json`, `${JSON.stringify(setup, null, 2)}\n`, { flag: 'wx' });
  const result = runExpeditions(samples, seedStart, mode);
  writeFileSync(`${prefix}.json`, `${JSON.stringify({ setup, result })}\n`, { flag: 'wx' });
}
