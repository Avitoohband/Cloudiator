import type { BattleLog, RevealedStage } from '../contracts/events.ts';
import type { ActivitySnapshot, BattleInput, Catalog, DeepReadonly, Expedition, FighterSnapshot, Rules, Seed } from './types.ts';
import type { LootGrant } from './inventory.ts';
import { CATALOG_V1 } from './catalog-v1.ts';
import { CATALOG_V2, DEEP_DEPTHS, isNewExpeditionId, PVE_EXPEDITIONS } from './catalog-v2.ts';
import type { DeepDepth, HardDifficulty, NewExpeditionId } from '../contracts/commands.ts';
import { expeditionReward } from './economy.ts';
import { makeFighter, simulateBattle } from './combat.ts';
import { seededRandom } from './random.ts';
import { isRulesV3, isRulesV4, RETAINED_RULES, requireRetained } from './rules.ts';
import { freezeDomain } from './types.ts';
import { participantPotion } from './potions.ts';
import { simulatePveExpeditionFight } from './party-combat.ts';
import { buildElementProfile, effectivePveBuild, expeditionElementProfile, hasPveBow } from './pve-profile.ts';
import { pveGearLoot, salvageLoot } from './pve-loot.ts';
import { HARD_DEEP_ACTION, HARD_DEEP_PRESSURE, HARD_RARITY_LIFT, type HardBossPressure } from './hard-mode.ts';
import { PVE_SOLO_TUNING } from './pve-solo-tuning.ts';
import { frozenDungeonHumanFighter, monsterFighter } from './dungeon.ts';

export type ExpeditionEncounter = { index: number; dependsOn: number | null; revealOffsetMs: number;
  playerStartingHp: number; battleLog: BattleLog; success: boolean };
export type ExpeditionRewards = { xp: number; money: number; loot: LootGrant[] };
/** Private immutable authority. Only individual due stages may enter a public read model. */
export type ExpeditionPlan = DeepReadonly<{ activityId: string; rulesVersion: string; catalogVersion: string;
  expeditionId: string; difficulty?: HardDifficulty; success: boolean; encounters: ExpeditionEncounter[]; stages: RevealedStage[]; rewards: ExpeditionRewards }>;

const CREATURES = { woodland: ['dire-wolf', 'timber-wolf', 'dire-wolf'], outpost: ['raider', 'raider-archer', 'raider'],
  mountain: ['rock-troll', 'frost-troll', 'rock-troll'] } as const;

/** Stable catalog ordering and distinct loot stream: battle draw counts never shift loot probabilities. */
export function expeditionLoot(entry: Expedition, catalog: Catalog, rules: Rules, random: () => number): LootGrant[] {
  const loot: LootGrant[] = [{ catalogId: catalog.salvage.id, catalogVersion: catalog.version,
    quantity: entry.rewards.salvageQuantity, origin: 'expedition' }];
  if (random() >= entry.rewards.gearChance) return loot;
  const rarityRoll = random();
  const rarity = rarityRoll < rules.rarities.common.lootChance ? 'common'
    : rarityRoll < rules.rarities.common.lootChance + rules.rarities.uncommon.lootChance ? 'uncommon' : 'rare';
  const candidates = Object.values(catalog.items).filter(item => item.tier === entry.rewards.gearTier && item.rarity === rarity && item.renownPrice === null)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const gear = candidates[Math.floor(random() * candidates.length)];
  if (!gear) throw new RangeError('Invalid expedition loot roll');
  loot.push({ catalogId: gear.id, catalogVersion: catalog.version, quantity: 1, origin: 'expedition' });
  return loot;
}

function pveSetup(snapshot: ActivitySnapshot) {
  const pve = snapshot.pve;
  const build = pve === undefined ? snapshot.build : effectivePveBuild(pve, snapshot.build, snapshot.starting.level);
  const options = pve === undefined ? undefined : { pveRole: pve.role ?? undefined,
    elements: buildElementProfile(build), hasBow: hasPveBow(build) };
  return { build, options };
}

/**
 * Pure planner for any retained rules version (rules.ts). `rules` must be the retained rules of both the snapshot and its
 * build, so a trip is planned under the version that froze it. Legacy routes retain catalog v1, with versioned rewards.
 * The upper expedition routes and The Deep require v4 and use their catalog v2 recipes.
 * `rules` is the retained constant itself: a copy of a retained version, even an equal one, is refused with
 * `requireRetained`'s own message. Future catalog versions require explicit retained implementations.
 */
export function planExpedition(snapshot: ActivitySnapshot, seed: Seed, rules: Rules, hardPressure?: HardBossPressure): ExpeditionPlan {
  if (!Object.hasOwn(RETAINED_RULES, rules.version)) throw new RangeError('Unsupported expedition snapshot');
  requireRetained(rules);
  if (snapshot.rulesVersion !== rules.version || snapshot.build.rulesVersion !== rules.version) throw new RangeError('Unsupported expedition snapshot');
  const choice = snapshot.choice;
  if (choice.kind === 'deep') {
    if (!isRulesV4(rules) || !Object.hasOwn(DEEP_DEPTHS, choice.depth)) throw new RangeError('Unsupported Deep snapshot');
    if (choice.difficulty !== undefined && choice.difficulty !== 'hard') throw new RangeError('Unsupported Deep difficulty');
    const pressure = choice.difficulty === 'hard' ? hardPressure ?? HARD_DEEP_PRESSURE[choice.depth] : undefined;
    return planNewSolo(snapshot, seed, rules, deepTrip(choice.depth), pressure);
  }
  if (choice.kind !== 'expedition') throw new RangeError('Unsupported expedition snapshot');
  if (isNewExpeditionId(choice.expeditionId)) {
    if (!isRulesV4(rules)) throw new RangeError('Unsupported expedition snapshot');
    return planNewSolo(snapshot, seed, rules, expeditionTrip(choice.expeditionId));
  }
  if (!Object.hasOwn(CATALOG_V1.expeditions, choice.expeditionId)) throw new RangeError('Unsupported expedition snapshot');
  const id = choice.expeditionId, catalog = CATALOG_V1, base = catalog.expeditions[id];
  const entry: Expedition = { ...base, rewards: expeditionReward(rules, id) };
  if (snapshot.starting.level < entry.requiredLevel) throw new RangeError('Locked expedition');
  const { build, options } = pveSetup(snapshot);
  const player = snapshot.pve?.build === undefined ? makeFighter(build, 'expedition', rules)
    : frozenDungeonHumanFighter(build, snapshot.starting.level, rules);
  const enemy = entry.enemy;
  const template: FighterSnapshot = { rulesVersion: rules.version, classId: null, stance: enemy.stance, attributes: enemy.attributes,
    maxHealth: enemy.maxHp, armor: enemy.armor, weaponDamage: enemy.damage, baseDamage: enemy.damage,
    attackIntervalMs: enemy.intervalMs, efficiency: 1, equipmentSilhouettes: [],
    ...(isRulesV3(rules) ? { arenaHitBonus: 0 } : {}) };
  const encounters: ExpeditionEncounter[] = [], stages: RevealedStage[] = [];
  const stage = (kind: RevealedStage['kind'], offset: number, end: number, label: string, battleLog?: BattleLog) => {
    stages.push({ id: `${snapshot.activityId}:${stages.length}`, kind, revealedAtMs: snapshot.cutoffMs + offset,
      startedAtMs: snapshot.cutoffMs + offset, endsAtMs: snapshot.cutoffMs + end, label, ...(battleLog ? { battleLog } : {}) });
  };
  stage('depart', 0, 1_200_000, `Depart for ${entry.name}`);
  let hp = player.maxHealth, success = true;
  let potionsLeft = snapshot.healthPotion?.count ?? 0;
  for (let i = 0; i < 3; i++) {
    const offset = (i + 1) * 1_200_000;
    const potion = participantPotion(player, snapshot.healthPotion, potionsLeft, rules);
    const fight: BattleInput = { battleId: `${snapshot.activityId}:encounter:${i + 1}`, rulesVersion: rules.version, rules,
      fighters: [{ id: snapshot.gladiatorId, gladiatorId: snapshot.gladiatorId, name: 'Gladiator', snapshot: player, startingHealth: hp,
        ...(potion ? { potion } : {}) },
        { id: `creature:${CREATURES[id][i]}:${i + 1}`, gladiatorId: null, name: enemy.name, snapshot: template }] };
    const fightSeed = `${seed}:encounter:${i + 1}`;
    const battleLog = options === undefined ? simulateBattle(fight, fightSeed)
      : simulatePveExpeditionFight(fight, fightSeed, options, expeditionElementProfile(id, i + 1));
    potionsLeft -= battleLog.events.filter(event => event.kind === 'potion' && event.drinkerId === snapshot.gladiatorId).length;
    // Canonical seeded tie-breaks remain wins, including simultaneous defeat at zero HP.
    success = battleLog.winnerId === snapshot.gladiatorId;
    encounters.push({ index: i + 1, dependsOn: i === 0 ? null : i, revealOffsetMs: offset, playerStartingHp: hp, battleLog, success });
    stage('encounter', offset, offset + battleLog.durationMs, `Encounter ${i + 1}: ${success ? 'victory' : 'defeat'}`, battleLog);
    if (!success) { stage('return', offset + battleLog.durationMs, rules.clock.slotMs, 'Rest at the safe return point'); break; }
    hp = battleLog.finalHp[0];
    if (i < 2) { hp = Math.min(player.maxHealth, hp + Math.floor(player.maxHealth * .2));
      stage('exploration', offset + battleLog.durationMs, offset + 1_200_000, 'Recover and continue exploring'); }
    else stage('travel', offset + battleLog.durationMs, rules.clock.slotMs, 'Return to camp');
  }
  stage('return', rules.clock.slotMs, rules.clock.slotMs, 'Arrive at camp');
  const rewards = success ? { xp: entry.rewards.xp, money: entry.rewards.money, loot: expeditionLoot(entry, catalog, rules, seededRandom(`${seed}:loot`)) }
    : { xp: 0, money: 0, loot: [] };
  return freezeDomain({ activityId: snapshot.activityId, rulesVersion: rules.version, catalogVersion: catalog.version,
    expeditionId: id, success, encounters, stages, rewards });
}

function deepTrip(depth: DeepDepth) {
  const route = DEEP_DEPTHS[depth];
  return { id: `deep-${depth}` as const, name: 'The Deep', level: depth, enemies: route.enemies, deep: true, interval: 960_000, recovery: .15,
    room: route.room, boss: route.boss, rarity: { common: .30, uncommon: .50, rare: .20 } };
}

function expeditionTrip(id: NewExpeditionId) {
  const route = PVE_EXPEDITIONS[id];
  const enemies = [.90, 1, 1.10].map((scale, index) => ({ ...route.enemy, name: route.names[index],
    creature: route.names[index].toLowerCase().replaceAll(' ', '-'), maxHp: Math.round(route.enemy.maxHp * scale),
    damage: Math.round(route.enemy.damage * scale) }));
  return { id, name: route.name, level: route.requiredLevel, enemies, deep: false, interval: 1_200_000, recovery: .20,
    room: { xp: 0, money: 0 }, boss: route.rewards, rarity: { common: .70, uncommon: .25, rare: .05 }, weights: route.weights };
}

function planNewSolo(snapshot: ActivitySnapshot, seed: Seed, rules: Rules,
  trip: ReturnType<typeof deepTrip> | ReturnType<typeof expeditionTrip>, pressure?: HardBossPressure): ExpeditionPlan {
  if (snapshot.starting.level < trip.level) throw new RangeError('Locked trip');
  const { build, options } = pveSetup(snapshot);
  const tuning = options === undefined ? undefined : PVE_SOLO_TUNING[trip.id];
  const player = frozenDungeonHumanFighter(build, snapshot.starting.level, rules);
  const encounters: ExpeditionEncounter[] = [], stages: RevealedStage[] = [];
  const { activityId, gladiatorId, cutoffMs } = snapshot;
  const stage = (kind: RevealedStage['kind'], offset: number, end: number, label: string, battleLog?: BattleLog) => {
    stages.push({ id: `${activityId}:${stages.length}`, kind, revealedAtMs: cutoffMs + offset, startedAtMs: cutoffMs + offset,
      endsAtMs: cutoffMs + end, label, ...(battleLog ? { battleLog } : {}) });
  };
  const slotMs = rules.clock.slotMs;
  stage('depart', 0, trip.interval, trip.name);
  let hp = player.maxHealth, xp = 0, money = 0, success = false;
  let left = snapshot.healthPotion?.count ?? 0;
  for (const [index, enemy] of trip.enemies.entries()) {
    const tuned = tuning?.[index];
    const last = index + 1 === trip.enemies.length;
    const offset = (index + 1) * trip.interval;
    const potion = participantPotion(player, snapshot.healthPotion, left, rules);
    const baseEnemy = tuned ? { ...enemy, ...tuned } : enemy;
    const harder = last ? pressure : undefined;
    const boss = harder ? { ...baseEnemy, maxHp: Math.round(baseEnemy.maxHp * harder.health),
      intervalMs: Math.round(baseEnemy.intervalMs * harder.interval), damage: Math.round(baseEnemy.damage * (harder.damage ?? 1)) } : baseEnemy;
    const fight: BattleInput = { battleId: `${activityId}:encounter:${index + 1}`, rulesVersion: rules.version, rules,
      fighters: [{ id: gladiatorId, gladiatorId, name: 'Gladiator', snapshot: player, startingHealth: hp, ...(potion ? { potion } : {}) },
        { id: `creature:${enemy.creature}:${index + 1}`, gladiatorId: null, name: enemy.name,
          snapshot: monsterFighter(boss, rules) }] };
    const fightSeed = `${seed}:encounter:${index + 1}`;
    const policy = trip.deep && last ? 'deep-final' : undefined;
    const hardAction = harder ? { ...HARD_DEEP_ACTION, rage: harder.rage } : undefined;
    const log = options === undefined && !harder ? simulateBattle(fight, fightSeed, policy)
      : simulatePveExpeditionFight(fight, fightSeed, options ?? {}, undefined, policy, hardAction);
    left -= log.events.filter(event => event.kind === 'potion' && event.drinkerId === gladiatorId).length;
    const won = log.winnerId === gladiatorId, end = offset + log.durationMs;
    encounters.push({ index: index + 1, dependsOn: index ? index : null, revealOffsetMs: offset,
      playerStartingHp: hp, battleLog: log, success: won });
    stage('encounter', offset, end, enemy.name, log);
    if (won) {
      const pay = last ? trip.boss : trip.room;
      xp += pay.xp;
      money += pay.money;
    }
    success = last && won;
    if (success) { stage('travel', end, slotMs, 'Return to camp'); break; }
    if (!won || (trip.deep && log.finalHp[0] === 0)) { stage('return', end, slotMs, 'Rest at the safe return point'); break; }
    hp = Math.min(player.maxHealth, log.finalHp[0] + Math.floor(player.maxHealth * trip.recovery));
    stage('exploration', end, offset + trip.interval, 'Recover and continue exploring');
  }
  stage('return', slotMs, slotMs, 'Arrive at camp');
  const loot = success ? [salvageLoot(trip.boss.salvageQuantity), ...pveGearLoot(trip.level, trip.boss.gearChance,
    trip.rarity, seededRandom(`${seed}:loot`), 'weights' in trip ? trip.weights : undefined, pressure ? HARD_RARITY_LIFT : 0)] : [];
  return freezeDomain({ activityId, rulesVersion: rules.version, catalogVersion: CATALOG_V2.version,
    expeditionId: trip.id, ...(pressure ? { difficulty: 'hard' as const } : {}), success, encounters, stages, rewards: { xp, money, loot } });
}
