// Offline preview. Adapt only the final boss attack in a private copy of v3's duel engine.
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeFighter, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { helperAllocations, monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import type { Attributes, BattleInput, BuildSnapshot, ClassId, EquipmentSlot, ItemInstance, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { wilson } from './sims.ts';
import { buildAt } from './verify-v3.ts';

const rules = RULES_V3;
const spec = 'docs/superpowers/specs/2026-11-26-pve30-design.md';
const nativePath = 'supabase/functions/_shared/domain/combat.ts';
const depths = [
  { level: 15, priorTier: 10, hp: 390, damage: 28, intervalMs: 1200, armor: 5, roomXp: 65, roomGold: 4, bossXp: 430, bossGold: 22 },
  { level: 20, priorTier: 17, hp: 485, damage: 35, intervalMs: 1175, armor: 7, roomXp: 90, roomGold: 5, bossXp: 600, bossGold: 28 },
  { level: 25, priorTier: 22, hp: 585, damage: 42, intervalMs: 1150, armor: 9, roomXp: 120, roomGold: 6, bossXp: 810, bossGold: 35 },
  { level: 30, priorTier: 27, hp: 705, damage: 49, intervalMs: 1125, armor: 11, roomXp: 150, roomGold: 7, bossXp: 1050, bossGold: 42 },
] as const;
const profiles = [
  { classId: 'guardian', stance: 'defensive', hands: 1, armor: 'heavy' },
  { classId: 'berserker', stance: 'offensive', hands: 1, armor: 'medium' },
  { classId: 'duelist', stance: 'balanced', hands: 2, armor: 'light' },
] as const satisfies readonly { classId: ClassId; stance: Stance; hands: 1 | 2; armor: 'light' | 'medium' | 'heavy' }[];
type Profile = typeof profiles[number];
type Rarity = 'common' | 'uncommon';
type Tier = 15 | 17 | 20 | 22 | 25 | 27 | 30;
type MixedCase = {
  id: string; depth: typeof depths[number]['level']; classId: ClassId; tier: 10 | Tier;
  uncommonSlots: EquipmentSlot[]; potionCount: number; characterLevel?: number; maximumTraining?: boolean;
};
type EquipmentTable = Record<Tier, { weapons: readonly [readonly [number, number, number], readonly [number, number, number]];
  armor: readonly (readonly [number, number])[] }>;
const approvedEquipment = {
  15: { weapons: [[20, 1400, 6], [15, 1100, 3]], armor: [[6.5, 5], [4, 1], [8, 5], [3, 2]] },
  17: { weapons: [[18, 1000, 4], [21, 1200, 6]], armor: [[7, 5], [6.5, 4], [12, 11], [4, 4]] },
  20: { weapons: [[24, 1400, 6], [20, 1100, 3]], armor: [[7.5, 5], [5, 1], [9, 5], [3.5, 2]] },
  22: { weapons: [[23, 1000, 4], [27, 1200, 6]], armor: [[8, 5], [7, 4], [13, 11], [4.5, 4]] },
  25: { weapons: [[29, 1400, 6], [24, 1100, 3]], armor: [[8.5, 5], [5.5, 1], [10, 5], [4, 2]] },
  27: { weapons: [[27, 1000, 4], [31, 1200, 6]], armor: [[9, 5], [7.5, 4], [14, 11], [5, 4]] },
  30: { weapons: [[30, 1000, 4], [29, 1100, 3]], armor: [[9, 5], [8, 4], [14, 11], [5, 4]] },
} as const satisfies EquipmentTable;

const [argument, seedArgument = '61000', countArgument = '2000', kitPath, depthArgument, matrix = 'original', mixedPath] = process.argv.slice(2);
const first = Number(seedArgument), samples = Number(countArgument);
const selectedDepths = depthArgument && depthArgument !== 'all' ? depths.filter(depth => depth.level === Number(depthArgument)) : depths;
if (!argument || !Number.isSafeInteger(first) || first < 0 || !Number.isSafeInteger(samples) || samples < 1 || selectedDepths.length === 0
  || !['original', 'entry', 'mixed'].includes(matrix) || (matrix === 'mixed') !== Boolean(mixedPath)) {
  throw new RangeError('Usage: node pve30-deep.ts <evidence prefix> <first seed> <samples> [gear overrides JSON or -] [depth|all] [original|entry|mixed] [mixed cases JSON]');
}
const output = resolve(argument);
const useOverrides = !!kitPath && kitPath !== '-';
const equipment: EquipmentTable = useOverrides ? { ...approvedEquipment, ...JSON.parse(readFileSync(kitPath!, 'utf8')) } : approvedEquipment;
const mixedCases: MixedCase[] | null = mixedPath ? JSON.parse(readFileSync(mixedPath, 'utf8')) : null;
const slots: EquipmentSlot[] = ['weapon', 'offHand', 'head', 'body', 'feet'];
if (mixedCases) {
  assert(mixedCases.length > 0 && new Set(mixedCases.map(row => row.id)).size === mixedCases.length, 'Unique mixed case IDs required');
  for (const row of mixedCases) {
    const profile = profiles.find(candidate => candidate.classId === row.classId);
    const characterLevel = row.characterLevel ?? row.depth;
    assert(profile && selectedDepths.some(depth => depth.level === row.depth) && Number.isInteger(characterLevel)
      && characterLevel >= row.depth && characterLevel <= 30 && row.tier <= characterLevel
      && (row.tier === 10 ? row.uncommonSlots.length === 0 : Object.hasOwn(equipment, row.tier))
      && (!row.maximumTraining || characterLevel === 30)
      && Number.isInteger(row.potionCount) && row.potionCount >= 0 && row.potionCount <= 4
      && new Set(row.uncommonSlots).size === row.uncommonSlots.length
      && row.uncommonSlots.every(slot => slots.includes(slot) && (slot !== 'offHand' || profile.hands === 1)), row.id);
  }
}
const potionCounts = matrix === 'entry' ? [0, 1, 2, 3, 4] : [0, 1, 4];
const empty: Attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 };
function item(tier: Tier, rarity: Rarity, slot: string, damage: number, intervalMs: number, weight: number, armor: number): ItemInstance {
  const id = `${slot}-${rarity}-${tier}`;
  const scaled = (amount: number) => Math.round(amount * rules.rarities[rarity].stats * 100) / 100;
  return { id, catalogId: id, ownerId: 'fixture', catalogVersion: 'pve30-balance', tier: tier as ItemInstance['tier'], rarity,
    stats: { damage: scaled(damage), intervalMs, weight, armor: scaled(armor), attributes: empty },
    origin: 'expedition', binding: 'bound', quantity: 1, reservation: null };
}

function build(level: number, gearTier: 10 | Tier, rarity: Rarity, profile: Profile, mixedCase?: MixedCase) {
  const { classId, stance, hands } = profile;
  const characterLevel = mixedCase?.characterLevel ?? level;
  const base = buildAt(characterLevel, classId, hands === 2 ? 'bow' : classId === 'guardian' ? 'sword' : 'axe', profile.armor);
  const maximumTraining = mixedCase ? mixedCase.maximumTraining : level === 30 && (matrix === 'original' || rarity === 'uncommon');
  const allocations = maximumTraining ? { strength: 28, agility: 28, vitality: 28, endurance: 28, precision: 28 } : helperAllocations(characterLevel);
  if (gearTier === 10) return makeFighter({ ...base, stance, allocations }, 'expedition', rules);
  const { weapons, armor } = equipment[gearTier];
  const slotRarity = (slot: EquipmentSlot) => mixedCase ? mixedCase.uncommonSlots.includes(slot) ? 'uncommon' : 'common' : rarity;
  const arm = (slot: EquipmentSlot, index: number) => item(gearTier, slotRarity(slot), slot, 0, 0, armor[index][1], armor[index][0]);
  const worn: BuildSnapshot['equipment'] = { weapon: item(gearTier, slotRarity('weapon'), 'weapon', ...weapons[hands - 1], 0),
    offHand: hands === 2 ? null : arm('offHand', 0), head: arm('head', 1), body: arm('body', 2), feet: arm('feet', 3) };
  return makeFighter({ ...base, stance, allocations, equipment: worn }, 'expedition', rules);
}

function replaceOnce(text: string, from: string, to: string) {
  assert.equal(text.split(from).length, 2, `Unexpected native engine source for ${from}`);
  return text.replace(from, to);
}
const nativeSource = readFileSync(nativePath, 'utf8');
const nativeBase = resolve(dirname(nativePath));
let adapter = nativeSource.replace(/from '([.][^']+)'/g, (_, relativePath: string) =>
  `from '${pathToFileURL(resolve(nativeBase, relativePath)).href}'`);
adapter = replaceOnce(adapter, 'rules: Rules, random: () => number) {', 'rules: Rules, random: () => number, factor = 1, cap = Infinity) {');
adapter = replaceOnce(adapter, 'const damage = hit ? roundedDamage(attacker, defender, rules, critical) : 0;',
  'const damage = hit ? Math.min(cap, roundedDamage(attacker, defender, rules, critical, factor)) : 0;');
adapter = replaceOnce(adapter, 'simulateBattle(input: BattleInput, seed: Seed): BattleLog',
  'simulateBattle(input: BattleInput, seed: Seed, deepBoss = false): BattleLog');
adapter = replaceOnce(adapter, 'let durationMs = limit;', 'let durationMs = limit;\n  let turnsSinceHalf = 0;');
adapter = replaceOnce(adapter,
  'const resolved = group.map(i => ({ i, result: attack(fighters[i].snapshot, fighters[1 - i].snapshot, rules, random) }));',
  `const resolved = group.map(i => {
      const special = deepBoss && i === 1;
      const atHalf = hp[1] * 2 <= fighters[1].snapshot.maxHealth;
      const boosted = special && atHalf && ++turnsSinceHalf % 4 === 0;
      const cap = special ? Math.floor(fighters[0].snapshot.maxHealth * .3) : Infinity;
      return { i, result: attack(fighters[i].snapshot, fighters[1 - i].snapshot, rules, random, boosted ? 1.15 : 1, cap) };
    });`);
const adapterPath = `${output}.engine.ts`;
mkdirSync(dirname(output), { recursive: true });
writeFileSync(adapterPath, adapter, { flag: 'wx' });

function seedAt(level: number, index: number) { return `pve30-deep:2026-11-26:${level}:${index}`; }
const source = ['scripts/balance/pve30-deep.ts', 'scripts/balance/sims.ts', 'scripts/balance/verify-v3.ts', spec,
  ...(useOverrides ? [kitPath!] : []), ...(mixedPath ? [mixedPath] : []), adapterPath,
  ...['catalog-v1', 'combat', 'combat-math', 'dungeon', 'random', 'rules', 'rules-v1', 'rules-v2', 'rules-v3', 'stats', 'potions']
    .map(name => `supabase/functions/_shared/domain/${name}.ts`)];
const setup = { purpose: 'Deep combat and reward envelope', node: process.version, first, samples, matrix,
  ...(mixedCases ? { mixedCases } : { potionCounts }),
  seedRanges: selectedDepths.map(depth => [seedAt(depth.level, first), seedAt(depth.level, first + samples - 1)]),
  engine: 'Stages 1–3 native v3. Stage 4 copies v3 and changes only the special boss attack factor and cap.',
  boss: 'Enemy acts at or below half HP using pre-group HP. Count from that first action; every fourth gets factor 1.15 before armor. Cap every boss hit at floor(30% of player maximum HP).',
  entry: mixedCases
    ? 'Cases declare the actual depth, player level, same-depth upgrade slots and number of potions. Unlisted slots are Common. Base point budget is held fixed at entry unless maximumTraining is specified.'
    : matrix === 'entry'
    ? 'Previous tier Common and matching tier Common use the entry point budget (130 at 30). Matching Uncommon uses the stronger full-training budget at 30. All builds use balanced allocations and the 40% potion threshold.'
    : 'Previous tier Common, then matching tier Common and matching tier Uncommon. Balanced allocations for comparison. No potions, one potion or all four available, at 40% threshold.',
  hash: Object.fromEntries(source.map(file => [file, createHash('sha256').update(readFileSync(file)).digest('hex')])), depths: selectedDepths, equipment, profiles };
const setupText = `${JSON.stringify(setup, null, 2)}\n`;
writeFileSync(`${output}.setup.json`, setupText, { flag: 'wx' });
writeFileSync(`${output}.setup.sha256`, `${createHash('sha256').update(setupText).digest('hex')}\n`, { flag: 'wx' });
const adapted = await import(pathToFileURL(adapterPath).href) as { simulateBattle: (input: BattleInput, seed: string, boss?: boolean) => ReturnType<typeof simulateBattle> };

const results = selectedDepths.flatMap(depth => {
  const enemies = [[.55, .8, -2], [.75, .95, 0], [.65, .9, -2], [1, 1, 0]].map(([hp, damage, armor]) =>
    monsterFighter({ name: 'Deep ward', creature: 'dire-wolf', attributes: helperAllocations(depth.level), stance: 'balanced',
      maxHp: Math.round(depth.hp * hp), damage: Math.round(depth.damage * damage), intervalMs: depth.intervalMs, armor: depth.armor + armor }, rules));
  return profiles.flatMap(profile => {
    const kits = [[depth.priorTier, 'common'], [depth.level, 'common'], [depth.level, 'uncommon']] as const;
    const trials: { tier: 10 | Tier; rarity: Rarity; potionCount: number; mixedCase?: MixedCase }[] = mixedCases
      ? mixedCases.filter(row => row.depth === depth.level && row.classId === profile.classId)
        .map(mixedCase => ({ tier: mixedCase.tier, rarity: 'common', potionCount: mixedCase.potionCount, mixedCase }))
      : kits.flatMap(([tier, rarity]) => potionCounts.map(potionCount => ({ tier, rarity, potionCount })));
    return trials.map(({ tier, rarity, potionCount, mixedCase }) => {
      const player = build(depth.level, tier, rarity, profile, mixedCase);
      const winsByStage = [0, 0, 0, 0], raw: number[][] = [];
      let maxBossHit = 0, timeouts = 0;
      for (let i = 0; i < samples; i++) {
        let hp = player.maxHealth, left = potionCount;
        const rawTrip: number[] = [];
        for (const [round, snapshot] of enemies.entries()) {
          const potion = left ? participantPotion(player, { count: potionCount, belowPercent: 40 }, left, rules) : undefined;
          const input: BattleInput = { battleId: `deep-${depth.level}:${round + 1}`, rulesVersion: rules.version, rules,
            fighters: [{ id: 'player', name: 'Player', gladiatorId: 'player', snapshot: player, startingHealth: hp, ...(potion ? { potion } : {}) },
              { id: 'enemy', name: 'Enemy', gladiatorId: null, snapshot }] };
          const seed = `${seedAt(depth.level, first + i)}:fight:${round + 1}`;
          const finalBoss = round === 3;
          if (i < 8) assert.deepEqual(adapted.simulateBattle(input, seed), simulateBattle(input, seed));
          const log = finalBoss ? adapted.simulateBattle(input, seed, true) : simulateBattle(input, seed);
          timeouts += Number(log.durationMs === rules.combat.maximumDurationMs);
          for (const event of log.events) {
            if (event.kind === 'potion') { assert(left > 0); left--; }
            if (finalBoss && event.kind === 'attack' && event.attackerId === 'enemy') {
              maxBossHit = Math.max(maxBossHit, event.damage / player.maxHealth);
            }
          }
          const won = log.winnerId === 'player';
          rawTrip.push((won ? 1 : -1) * log.durationMs);
          if (!won) break;
          winsByStage[round]++;
          if (log.finalHp[0] === 0) break;
          hp = Math.min(player.maxHealth, log.finalHp[0] + Math.floor(.15 * player.maxHealth));
        }
        raw.push(rawTrip);
      }
      const rooms = winsByStage.slice(0, 3).reduce((sum, value) => sum + value, 0), wins = winsByStage[3];
      const result = { depth: depth.level, profile, tier, ...(mixedCase ? { mixedCase } : { rarity }), potionCount, winsByStage, clearRate: wins / samples,
        interval: wilson(wins, samples), timeouts, maxBossHit,
        xp: (rooms * depth.roomXp + wins * depth.bossXp) / samples, gold: (rooms * depth.roomGold + wins * depth.bossGold) / samples };
      console.log(JSON.stringify(result));
      return { ...result, raw };
    });
  });
});
writeFileSync(`${output}.json`, `${JSON.stringify({ setup, results })}\n`, { flag: 'wx' });
