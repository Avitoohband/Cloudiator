import type { BattleLog, RevealedStage } from '../contracts/events.ts';
import type { ActivitySnapshot, BattleInput, Catalog, DeepReadonly, Expedition, FighterSnapshot, Rules, Seed } from './types.ts';
import type { LootGrant } from './inventory.ts';
import { CATALOG_V1 } from './catalog-v1.ts';
import { expeditionReward } from './economy.ts';
import { makeFighter, simulateBattle } from './combat.ts';
import { seededRandom } from './random.ts';
import { isRulesV3, RETAINED_RULES, requireRetained } from './rules.ts';
import { freezeDomain } from './types.ts';
import { participantPotion } from './potions.ts';
import { simulatePveExpeditionFight } from './party-combat.ts';
import { buildElementProfile, effectivePveBuild, expeditionElementProfile, hasPveBow } from './pve-profile.ts';
import { frozenDungeonHumanFighter } from './dungeon.ts';

export type ExpeditionEncounter = { index: number; dependsOn: number | null; revealOffsetMs: number;
  playerStartingHp: number; battleLog: BattleLog; success: boolean };
export type ExpeditionRewards = { xp: number; money: number; loot: LootGrant[] };
/** Private immutable authority. Only individual due stages may enter a public read model. */
export type ExpeditionPlan = DeepReadonly<{ activityId: string; rulesVersion: string; catalogVersion: string;
  expeditionId: string; success: boolean; encounters: ExpeditionEncounter[]; stages: RevealedStage[]; rewards: ExpeditionRewards }>;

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

/**
 * Pure planner for any retained rules version (rules.ts). `rules` must be the retained rules of both the snapshot and its
 * build, so a trip is planned under the version that froze it and never a mixed one. The enemies, the fights and the catalog
 * are CATALOG_V1's in every version; the entry's rewards (XP, gold, gear chance) are the version's (`expeditionReward`).
 * `rules` is the retained constant itself: a copy of a retained version, even an equal one, is refused with
 * `requireRetained`'s own message. Future catalog versions require explicit retained implementations.
 */
export function planExpedition(snapshot: ActivitySnapshot, seed: Seed, rules: Rules): ExpeditionPlan {
  if (!Object.hasOwn(RETAINED_RULES, rules.version)) throw new RangeError('Unsupported expedition snapshot');
  requireRetained(rules);
  if (snapshot.rulesVersion !== rules.version || snapshot.build.rulesVersion !== rules.version
    || snapshot.choice.kind !== 'expedition' || !Object.hasOwn(CATALOG_V1.expeditions, snapshot.choice.expeditionId)) throw new RangeError('Unsupported expedition snapshot');
  const id = snapshot.choice.expeditionId, catalog = CATALOG_V1, base = catalog.expeditions[id];
  const entry: Expedition = { ...base, rewards: expeditionReward(rules, id) };
  if (snapshot.starting.level < entry.requiredLevel) throw new RangeError('Locked expedition');
  const pve = snapshot.pve;
  const build = pve === undefined ? snapshot.build : effectivePveBuild(pve, snapshot.build, snapshot.starting.level);
  const player = pve?.build === undefined ? makeFighter(build, 'expedition', rules) : frozenDungeonHumanFighter(build, snapshot.starting.level, rules);
  const options = pve === undefined ? undefined : { pveRole: pve.role ?? undefined,
    elements: buildElementProfile(build), hasBow: hasPveBow(build) };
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
