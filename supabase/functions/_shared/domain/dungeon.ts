import type { DungeonId, DungeonMode, HardDifficulty, DungeonSiteId, NewDungeonId } from '../contracts/commands.ts';
import type { PartyBattleLog, RevealedStage } from '../contracts/events.ts';
import { validateBuild } from './build.ts';
import { CATALOG_V1 } from './catalog-v1.ts';
import { CATALOG_V2, hiredHealthDamageFactor, isNewDungeonId, PVE_DUNGEONS, PVE_ORIGINAL_WEAPON_DAMAGE } from './catalog-v2.ts';
import { catalogItem as resolveCatalogItem } from './catalog.ts';
import { decimal, fractionValue, makeFighter, multiply } from './combat.ts';
import { dungeonReward, maximumBasePoints, maximumProgressionLevel, type DungeonReward } from './economy.ts';
import type { LootGrant } from './inventory.ts';
import { simulateSkirmish, type SkirmishUnit } from './party-combat.ts';
import { participantPotion } from './potions.ts';
import { buildElementProfile, dungeonElementProfile, effectivePveBuild, hasPveBow, isPveVersion, pveDungeonTuning,
  type PveSnapshot, type PVE_VERSION } from './pve-profile.ts';
import { seededRandom } from './random.ts';
import { hasV2Economy, isRulesV3, isRulesV4, requireRetained } from './rules.ts';
import { bossGearRarity, HARD_RARITY_LIFT, hardDungeonAction, hardDungeonPressure, type HardBossPressure } from './hard-mode.ts';
import { pveGearLoot, salvageLoot } from './pve-loot.ts';
import { isTargetPriority, type TargetPriority } from './strategy.ts';
import { freezeDomain, type BuildSnapshot, type Catalog, type DeepReadonly, type Dungeon, type DungeonMonster,
  type Attributes, type EquipmentSlot, type FighterSnapshot, type HiredRole, type ItemInstance, type Rules,
  type FrozenHealthPotion, type RulesV3, type Seed, type Stance } from './types.ts';
import { upperDungeonEncounterStats } from './upper-dungeon-tuning.ts';

type Seat = 0 | 1 | 2;
type Ordinal = 1 | 2 | 3 | 4;
export type DungeonBot = Readonly<{ gladiatorId: string; activityId: string; name: string; level: number; role: HiredRole }>;
export type DungeonSeat = DeepReadonly<
  { seat: Seat; kind: 'human'; gladiatorId: string; activityId: string; name: string; level: number; build: BuildSnapshot;
    healthPotion?: FrozenHealthPotion; targetPriority?: TargetPriority; pve?: PveSnapshot }
  | (DungeonBot & { seat: Seat; kind: 'bot' })
  | { seat: Seat; kind: 'hireling'; role: HiredRole }
>;
type HumanSeat = Extract<DungeonSeat, { kind: 'human' }>;
export type DungeonRunInput = DeepReadonly<{ kind: 'dungeon'; runId: string; slotIndex: number; rulesVersion: string;
  dungeonId: DungeonSiteId; dungeonMode?: DungeonMode; difficulty?: HardDifficulty; challengeFallback?: true; startsAtMs: number; seats: DungeonSeat[];
  dungeonTargetingVersion?: 1; pveVersion?: typeof PVE_VERSION }>;
export type DungeonFight = DeepReadonly<{ ordinal: Ordinal; kind: 'room' | 'major'; offsetMs: number; log: PartyBattleLog; won: boolean }>;
export type DungeonMemberOutcome = DeepReadonly<{ gladiatorId: string; activityId: string; result: 'victory' | 'defeat';
  success: boolean; entered: number[]; won: number[]; overLevel: boolean; hardLoot?: LootGrant[]; rewards: { xp: number; money: number; loot: LootGrant[] } }>;
export type DungeonRunPlan = DeepReadonly<{ runId: string; rulesVersion: string; catalogVersion: string; dungeonId: DungeonSiteId;
  dungeonMode?: DungeonMode; difficulty?: HardDifficulty; challengeFallback?: true;
  fights: DungeonFight[]; stages: RevealedStage[]; outcomes: DungeonMemberOutcome[];
  /** Entry snapshots, frozen before room one in v3 and v4 runs. */
  boss?: { entryArmor: number[]; averageArmor: number; maxHp: number; damage: number } }>;

const HIRED_ROLES = ['guard', 'striker', 'skirmisher'] as const;
const HIRED_STANCE: Readonly<Record<HiredRole, Stance>> = { guard: 'defensive', striker: 'offensive', skirmisher: 'balanced' };
const HIRED_NAME: Readonly<Record<HiredRole, string>> = { guard: 'Guard', striker: 'Striker', skirmisher: 'Skirmisher' };

function dungeonRules(rules: Rules) {
  const retained = requireRetained(rules);
  if (!hasV2Economy(retained)) throw new RangeError('Dungeons require retained v2 rules');
  return retained;
}

function catalogItem(id: string, version = 'v1'): ItemInstance {
  const item = resolveCatalogItem(version, id);
  if (!item) throw new RangeError('Unknown hired fighter equipment');
  return { id, ownerId: 'hireling', catalogId: id, catalogVersion: version, tier: item.tier,
    rarity: item.rarity, stats: item.stats, quantity: 1, origin: version === 'v2' ? 'expedition' : 'shop', binding: item.binding, reservation: null };
}

type ArmorKit = 'light' | 'medium' | 'heavy';

/** Entry-level Balanced allocations, including the creation points. */
export function helperAllocations(level: number): Attributes {
  const total = 10 + 4 * level;
  if (!Number.isSafeInteger(level) || level < 1 || !Number.isSafeInteger(total)) throw new RangeError('Invalid helper level');
  return Object.fromEntries(['strength', 'agility', 'vitality', 'endurance', 'precision']
    .map((key, index) => [key, Math.floor(total / 5) + Number(index < total % 5)])) as Attributes;
}

/** The heaviest equipped armor family determines weight; weapons and shields do not. */
function humanArmorKit(build: BuildSnapshot): ArmorKit {
  const templates = [build.equipment.head, build.equipment.body, build.equipment.feet]
    .map(item => {
      const entry = item && resolveCatalogItem(item.catalogVersion, item.catalogId);
      return entry && (entry.arenaTemplate ?? entry.templateId);
    });
  if (templates.includes('heavy-armor') || templates.includes('heavy-boots')) return 'heavy';
  return templates.includes('iron-helmet') ? 'medium' : 'light';
}

function medianHumanKit(builds: readonly BuildSnapshot[]): ArmorKit {
  // Standalone previews without a party use a light human; the run planner always supplies its entry humans.
  const kits: readonly ArmorKit[] = ['light', 'medium', 'heavy'];
  const ranks = builds.length ? builds.map(build => kits.indexOf(humanArmorKit(build))).sort((a, b) => a - b) : [0];
  const middle = Math.floor(ranks.length / 2);
  return kits[Math.round(ranks.length % 2 ? ranks[middle] : (ranks[middle - 1] + ranks[middle]) / 2)];
}

/** v3 may use the human entry builds to adapt M1 armor. Bot seats use the same dungeon-only helper recipe. */
export function hiredFighter(dungeon: Dungeon<DungeonSiteId>, role: HiredRole, rules: Rules, humans: readonly BuildSnapshot[] = [],
  mode: DungeonMode = 'standard', pveVersion?: typeof PVE_VERSION): FighterSnapshot {
  const retained = dungeonRules(rules);
  if (!Object.hasOwn(dungeon.hired, role)) throw new RangeError('Unknown hired fighter role');
  let { classId, stance, allocations, equipment } = dungeon.hired[role];
  if (isNewDungeonId(dungeon.id)) {
    if (!isRulesV4(retained)) throw new RangeError('Unsupported dungeon version');
    const kit = Object.fromEntries(Object.entries(equipment).map(([slot, id]) => [slot, id && catalogItem(id, 'v2')])) as
      Record<EquipmentSlot, ItemInstance | null>;
    const weapon = kit.weapon;
    const originalDamage = weapon ? PVE_ORIGINAL_WEAPON_DAMAGE[weapon.catalogId] : undefined;
    if (weapon && originalDamage !== undefined) kit.weapon = { ...weapon, stats: { ...weapon.stats, damage: originalDamage } };
    const fighter = makeFighter({ rulesVersion: retained.version, classId, stance, allocations, equipment: kit }, 'expedition', retained);
    const factor = decimal(hiredHealthDamageFactor(dungeon.id, mode, humans.length));
    const hp = multiply(decimal(fighter.maxHealth), factor);
    return freezeDomain({ ...fighter, maxHealth: Number(hp.numerator / hp.denominator),
      baseDamage: fractionValue(multiply(decimal(fighter.baseDamage), factor)) });
  }
  if (isRulesV3(retained)) {
    const recipe = retained.dungeon.helpers[dungeon.id];
    const armor = recipe.kit === 'human-median' ? medianHumanKit(humans) : recipe.kit;
    const tier = retained.dungeon.rewardsById[dungeon.id].chest.gearTier;
    stance = recipe.stance === 'role' ? stance : recipe.stance as Stance;
    allocations = helperAllocations(dungeon.requiredLevel);
    equipment = { weapon: `sword:${tier}:common`, offHand: `round-shield:${tier}:common`,
      head: `${armor === 'light' ? 'leather-hood' : 'iron-helmet'}:${tier}:common`,
      body: `${armor === 'heavy' ? 'heavy-armor' : 'light-armor'}:${tier}:common`,
      feet: `${armor === 'heavy' ? 'heavy-boots' : 'light-boots'}:${tier}:common` };
  }
  const kit = Object.fromEntries(Object.entries(equipment).map(([slot, id]) => [slot, id === null ? null : catalogItem(id)])) as
    Record<EquipmentSlot, ItemInstance | null>;
  const fighter = makeFighter({ rulesVersion: retained.version, classId, stance, allocations, equipment: kit }, 'expedition', retained);
  const factor = decimal(retained.dungeon.hiredMultiplier);
  const health = multiply(decimal(fighter.maxHealth), factor);
  const stockHealth = Math.max(1, Number(health.numerator / health.denominator));
  const stockDamage = fractionValue(multiply(decimal(fighter.baseDamage), factor));
  if (!isRulesV3(retained)) return freezeDomain({ ...fighter, maxHealth: stockHealth, baseDamage: stockDamage });
  const recipe = retained.dungeon.helpers[dungeon.id];
  const adjustedHealth = multiply(decimal(stockHealth), decimal(recipe.healthFactor));
  const intervalBasisPoints = pveVersion === undefined ? undefined : pveDungeonTuning(dungeon.id, humans.length, retained.version)?.helperIntervalBasisPoints;
  const attackIntervalMs = intervalBasisPoints === undefined ? fighter.attackIntervalMs
    : Math.floor((fighter.attackIntervalMs * intervalBasisPoints + 5000) / 10_000);
  return freezeDomain({ ...fighter, maxHealth: Math.max(1, Number(adjustedHealth.numerator / adjustedHealth.denominator)),
    baseDamage: fractionValue(multiply(decimal(stockDamage), decimal(recipe.damageFactor))), attackIntervalMs });
}

/** One to three counted entry seats: all seats for M1, humans only for M2. */
export function entryArmor(armors: readonly number[], rules: RulesV3): number {
  if (armors.length < 1 || armors.length > rules.dungeon.seats || armors.some(a => !Number.isFinite(a) || a < 0)) {
    throw new RangeError('Invalid entry armor');
  }
  return armors.reduce((sum, armor) => sum + Math.min(rules.dungeon.armorCap, armor), 0) / armors.length;
}

/** Piecewise-linear armor health with extended end segments and the retained boss-health floor. */
export function armorBoss(dungeon: Dungeon, averageArmor: number, rules: RulesV3): { maxHp: number; damage: number } {
  if (!Number.isFinite(averageArmor) || averageArmor < 0) throw new RangeError('Invalid boss entry armor');
  const recipe = rules.dungeon.bosses[dungeon.id], knots = recipe.armorHealth;
  const armor = Math.min(rules.dungeon.armorCap, averageArmor);
  let upper = knots.findIndex(([at]) => armor <= at);
  if (upper < 0) upper = knots.length - 1;
  if (upper === 0) upper = 1;
  const [a0, h0] = knots[upper - 1], [a1, h1] = knots[upper];
  const raw = h0 + (h1 - h0) * (armor - a0) / (a1 - a0), step = recipe.healthStep;
  return { maxHp: Math.max(Math.ceil(dungeon.major.maxHp / step) * step,
    step * Math.round(raw / step + 1e-9)), damage: recipe.damage };
}

export function hiredRolesFor(humanStances: readonly Stance[]): HiredRole[] {
  const empty = HIRED_ROLES.length - humanStances.length;
  const available: HiredRole[] = HIRED_ROLES.filter(role => !humanStances.includes(HIRED_STANCE[role]));
  while (available.length < empty) available.push('skirmisher');
  return available.slice(0, Math.max(0, empty));
}

export function monsterFighter(monster: DungeonMonster, rules: Rules): FighterSnapshot {
  return freezeDomain({ rulesVersion: rules.version, classId: null, stance: monster.stance, attributes: { ...monster.attributes },
    maxHealth: monster.maxHp, armor: monster.armor, weaponDamage: monster.damage, baseDamage: monster.damage,
    attackIntervalMs: monster.intervalMs, efficiency: 1, equipmentSilhouettes: [],
    ...(isRulesV3(rules) ? { arenaHitBonus: 0 } : {}) });
}

export function dungeonChestLoot(reward: DungeonReward, catalog: Catalog, random: () => number, salvageOnly: boolean, rarityLift = 0): LootGrant[] {
  const chest = reward.chest;
  const loot: LootGrant[] = [{ catalogId: catalog.salvage.id, catalogVersion: catalog.version,
    quantity: chest.salvageQuantity, origin: 'expedition' }];
  if (salvageOnly || random() >= chest.gearChance) return loot;
  const rarity = bossGearRarity(random(), chest.rarity, rarityLift);
  const candidates = Object.values(catalog.items).filter(item => item.tier === chest.gearTier && item.rarity === rarity && item.renownPrice === null)
    .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const gear = candidates[Math.floor(random() * candidates.length)];
  if (!gear) throw new RangeError('Invalid dungeon loot roll');
  loot.push({ catalogId: gear.id, catalogVersion: catalog.version, quantity: 1, origin: 'expedition' });
  return loot;
}

/** Current rooms have no separate gear pool: use the dungeon chest's existing level/rarity pool, without salvage. */
export function dungeonRoomLoot(reward: DungeonReward, catalog: Catalog, random: () => number, salvageOnly: boolean): LootGrant[] {
  return dungeonChestLoot({ ...reward, chest: { ...reward.chest, gearChance: reward.room.gearChance ?? 0 } }, catalog, random, salvageOnly)
    .filter(item => item.catalogId !== catalog.salvage.id);
}

export function dungeonPartyLabel(dungeon: Dungeon<DungeonSiteId>, seats: readonly DungeonSeat[]): string {
  const names = seats.map(seat => seat.kind === 'hireling' ? `a hired ${HIRED_NAME[seat.role]}` : seat.name);
  return `Enter ${dungeon.name} with ${names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`}`;
}

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.length > 0;
const nonnegativeInt = (value: number) => Number.isSafeInteger(value) && value >= 0;
const ITEM_ORIGINS = ['starter', 'shop', 'expedition', 'renown'] as const;

export function validDungeonBot(bot: DungeonBot, requiredLevel: number, maximumLevel: number): boolean {
  return !!bot && typeof bot === 'object' && !Array.isArray(bot)
    && nonempty(bot.gladiatorId) && nonempty(bot.activityId) && nonempty(bot.name)
    && Number.isSafeInteger(bot.level) && bot.level >= requiredLevel && bot.level <= maximumLevel
    && typeof bot.role === 'string' && Object.hasOwn(HIRED_NAME, bot.role);
}

/** Validate frozen equipment and rolls through the normal build validator. Training caps limit new points, not existing builds. */
export function frozenDungeonHumanFighter(build: BuildSnapshot, level: number, rules: Rules): FighterSnapshot {
  if (!build || build.rulesVersion !== rules.version || !build.equipment || typeof build.equipment !== 'object') {
    throw new RangeError('Invalid frozen dungeon build');
  }
  const owned: ItemInstance[] = [];
  const equipment = Object.fromEntries(Object.entries(build.equipment).map(([slot, item]) => {
    if (item === null) return [slot, null];
    if (!item || typeof item !== 'object' || !nonempty(item.id) || !nonempty(item.ownerId) || !ITEM_ORIGINS.includes(item.origin)
      || (item.binding !== 'bound' && item.binding !== 'tradable')
      || (item.reservation !== null && (item.reservation?.kind !== 'equipment' || !nonempty(item.reservation.referenceId)))) {
      throw new RangeError('Invalid frozen dungeon equipment');
    }
    owned.push(item);
    return [slot, item.id];
  })) as Record<EquipmentSlot, string | null>;
  const validated = validateBuild({ classId: build.classId, stance: build.stance, allocation: build.allocations, equipment },
    owned, maximumBasePoints(rules), level, rules);
  if (!validated.ok) throw new RangeError('Invalid frozen dungeon build');
  return makeFighter(build, 'expedition', rules);
}

/** Pure private run authority. Only due stages and their whitelisted fight logs can be revealed. */
export function planDungeonRun(input: DungeonRunInput, seed: Seed, rules: Rules, hardPressure?: HardBossPressure): DungeonRunPlan {
  const retained = dungeonRules(rules);
  const { seats, fightIntervalMs, overLevelFactor } = retained.dungeon;
  const slotMs = retained.clock.slotMs;
  if (!input || input.kind !== 'dungeon' || input.rulesVersion !== retained.version || !nonempty(seed)
    || !nonempty(input.runId) || !nonnegativeInt(input.slotIndex) || !nonnegativeInt(input.startsAtMs)
    || !Number.isSafeInteger(input.startsAtMs + slotMs) || !nonempty(input.dungeonId)
    || !Array.isArray(input.seats) || input.seats.length !== seats
    || (input.dungeonTargetingVersion !== undefined && (!isRulesV3(retained) || input.dungeonTargetingVersion !== 1))
    || (input.pveVersion !== undefined && !isPveVersion(input.pveVersion, retained.version))) {
    throw new RangeError('Invalid dungeon run input');
  }
  const { runId, dungeonId, startsAtMs, dungeonTargetingVersion, pveVersion } = input;
  const mode = input.dungeonMode ?? 'standard';
  const { difficulty } = input;
  if (difficulty !== undefined && (difficulty !== 'hard' || !isRulesV4(retained))) throw new RangeError('Invalid dungeon difficulty');
  const newSite = isNewDungeonId(dungeonId) && isRulesV4(retained) ? PVE_DUNGEONS[dungeonId] : undefined;
  const legacy = Object.hasOwn(CATALOG_V1.dungeons, dungeonId) ? CATALOG_V1.dungeons[dungeonId as DungeonId] : undefined;
  const dungeon = newSite ?? legacy;
  if (!dungeon || (mode !== 'standard' && (!newSite || mode !== 'challenge')) || (input.challengeFallback && (!newSite || mode !== 'standard'))) {
    throw new RangeError('Invalid dungeon mode');
  }
  const previewLevel = maximumProgressionLevel(retained);
  const recovery = newSite && mode === 'challenge' ? .175 : retained.dungeon.recovery;
  const reward = dungeonReward(retained, dungeonId, mode);
  const humans: HumanSeat[] = [];
  const ids = new Set<string>(), activities = new Set<string>();
  let party: SkirmishUnit[] = [];
  for (const [index, seat] of (input.seats as readonly DungeonSeat[]).entries()) {
    if (!seat || seat.seat !== index) throw new RangeError('Invalid dungeon seat order');
    if (seat.kind !== 'human' && ('targetPriority' in seat || 'pve' in seat)) throw new RangeError('Invalid dungeon helper options');
    if (seat.kind === 'human') {
      if (index !== humans.length || !nonempty(seat.gladiatorId) || !nonempty(seat.activityId) || !nonempty(seat.name)
        || ids.has(seat.gladiatorId) || activities.has(seat.activityId) || !Number.isSafeInteger(seat.level)
        || seat.level < dungeon.requiredLevel || seat.level > previewLevel
        || (dungeonTargetingVersion === 1 ? !isTargetPriority(seat.targetPriority) : seat.targetPriority !== undefined)
        || (pveVersion === undefined ? seat.pve !== undefined : seat.pve?.version !== pveVersion)) {
        throw new RangeError('Invalid dungeon member');
      }
      humans.push(seat);
      ids.add(seat.gladiatorId);
      activities.add(seat.activityId);
      const build = seat.pve ? effectivePveBuild(seat.pve, seat.build, seat.level) : seat.build;
      party.push({ id: seat.gladiatorId, gladiatorId: seat.gladiatorId, name: seat.name, side: 0, role: 'gladiator',
        seat: seat.seat, snapshot: frozenDungeonHumanFighter(build, seat.level, retained), targetPriority: seat.targetPriority,
        ...(seat.pve ? { pveRole: seat.pve.role ?? undefined, elements: buildElementProfile(build), hasBow: hasPveBow(build) } : {}) });
    } else if (seat.kind === 'bot') {
      if (mode === 'challenge' || humans.length === 0 || party.some(unit => unit.role === 'hireling')
        || !validDungeonBot(seat, dungeon.requiredLevel, previewLevel)
        || ids.has(seat.gladiatorId) || activities.has(seat.activityId)) throw new RangeError('Invalid dungeon bot');
      ids.add(seat.gladiatorId);
      activities.add(seat.activityId);
      party.push({ id: seat.gladiatorId, gladiatorId: seat.gladiatorId, name: seat.name, side: 0, role: 'bot',
        seat: seat.seat, snapshot: hiredFighter(dungeon, seat.role, retained, humans.map(h => h.build), mode, pveVersion) });
    } else if (seat.kind === 'hireling' && typeof seat.role === 'string' && Object.hasOwn(HIRED_NAME, seat.role)) {
      party.push({ id: `hired:${seat.seat}`, gladiatorId: null, name: `Hired ${HIRED_NAME[seat.role]}`, side: 0,
        role: 'hireling', seat: seat.seat, snapshot: hiredFighter(dungeon, seat.role, retained, humans.map(h => h.build), mode, pveVersion) });
    } else throw new RangeError('Invalid dungeon seat');
  }
  if (humans.length === 0) throw new RangeError('A dungeon party requires a human member');
  if (mode === 'challenge' && humans.length < 2) throw new RangeError('A Party challenge requires two human members');
  const potionsLeft = new Map(humans.map(human => [human.gladiatorId, human.healthPotion?.count ?? 0]));

  const entryBoss = isRulesV3(retained) ? (() => {
    const entry = party.map(unit => unit.snapshot.armor);
    const source = (newSite || retained.dungeon.bosses[legacy!.id].armorSource === 'human-entry-seats')
      ? party.filter(unit => unit.role === 'gladiator').map(unit => unit.snapshot.armor) : entry;
    const averageArmor = entryArmor(source, retained);
    if (!newSite) {
      const scaled = armorBoss(legacy!, averageArmor, retained);
      const healthReduction = pveVersion === undefined ? undefined : pveDungeonTuning(dungeonId, humans.length, retained.version)?.bossHealthReduction;
      const maxHp = healthReduction === undefined ? scaled.maxHp
        : Math.max(retained.dungeon.bosses[legacy!.id].minimumHealth, scaled.maxHp - healthReduction);
      return { entryArmor: entry, averageArmor, ...scaled, maxHp };
    }
    const armor = Math.max(10, Math.min(35, averageArmor));
    const [first, middle, last] = newSite.majorKnots;
    const hp = armor <= 20 ? first + (armor - 10) * (middle - first) / 10 : middle + (armor - 20) * (last - middle) / 15;
    return { entryArmor: entry, averageArmor, maxHp: Math.round(hp * (mode === 'challenge' ? 1.02 : 1)),
      damage: mode === 'challenge' ? newSite.challengeDamage : newSite.major.damage };
  })() : undefined;
  const profiledUpperSite = pveVersion === undefined ? undefined : newSite;
  const tunedMajor = profiledUpperSite && entryBoss
    ? upperDungeonEncounterStats(profiledUpperSite.id, 4, profiledUpperSite.major.armor, entryBoss.maxHp, retained)
    : undefined;
  const baseBoss = entryBoss && tunedMajor ? { ...entryBoss, maxHp: tunedMajor.maxHp } : entryBoss;
  const pressure = difficulty === 'hard' ? hardPressure ?? hardDungeonPressure(dungeonId, mode, humans.length) : undefined;
  const boss = baseBoss && pressure ? { ...baseBoss, maxHp: Math.round(baseBoss.maxHp * pressure.health),
    damage: Math.round(baseBoss.damage * (pressure.damage ?? 1)) } : baseBoss;

  const fights: DungeonFight[] = [], stages: RevealedStage[] = [];
  const stage = (kind: RevealedStage['kind'], offset: number, end: number, label: string, ordinal?: Ordinal) => {
    stages.push({ id: `${runId}:${stages.length}`, kind, revealedAtMs: startsAtMs + offset, startedAtMs: startsAtMs + offset,
      endsAtMs: startsAtMs + end, label, ...(ordinal === undefined ? {} : { fight: { runId, ordinal } }) });
  };
  stage('depart', 0, fightIntervalMs, dungeonPartyLabel(dungeon, input.seats));
  for (const ordinal of [1, 2, 3, 4] as const) {
    const kind = ordinal === 4 ? 'major' : 'room';
    const offsetMs = ordinal * fightIntervalMs;
    const major = boss && isRulesV3(retained)
      ? { ...dungeon.major, maxHp: boss.maxHp, damage: boss.damage, armor: tunedMajor?.armor ?? dungeon.major.armor,
        intervalMs: Math.round((newSite ? newSite.major.intervalMs : retained.dungeon.bosses[legacy!.id].intervalMs) * (pressure?.interval ?? 1)) } : dungeon.major;
    const monsters = ordinal === 4 ? [major] : dungeon.rooms[ordinal - 1];
    const enemies = monsters.map((monster, index): SkirmishUnit => {
      const tuned = profiledUpperSite && ordinal !== 4
        ? { ...monster, ...upperDungeonEncounterStats(profiledUpperSite.id, ordinal, monster.armor, monster.maxHp, retained) }
        : monster;
      return { id: `creature:${monster.creature}:${ordinal}:${index + 1}`, gladiatorId: null, name: monster.name, side: 1,
        role: kind === 'major' ? 'major' : 'monster', seat: null, snapshot: monsterFighter(tuned, retained),
        ...(pveVersion === undefined ? {} : { elements: dungeonElementProfile(dungeonId, ordinal, index + 1) }) };
    });
    const log = simulateSkirmish({ battleId: `${runId}:fight:${ordinal}`, rulesVersion: retained.version, rules: retained, dungeonTargetingVersion, pveVersion,
      units: [...party.map(unit => {
        const human = humans.find(seat => seat.gladiatorId === unit.id);
        if (!human) return unit;
        const potion = participantPotion(unit.snapshot, human.healthPotion, potionsLeft.get(unit.id)!, retained);
        return potion ? { ...unit, potion } : unit;
      }), ...enemies] }, `${seed}:fight:${ordinal}`, newSite?.id as NewDungeonId | undefined, ordinal === 4 && pressure ? hardDungeonAction(dungeonId) : undefined);
    for (const event of log.events) if (event.kind === 'potion' && potionsLeft.has(event.drinkerId)) {
      potionsLeft.set(event.drinkerId, potionsLeft.get(event.drinkerId)! - 1);
    }
    const won = log.winnerSide === 0;
    const end = offsetMs + log.durationMs;
    fights.push({ ordinal, kind, offsetMs, log, won });
    const label = kind === 'major' ? dungeon.major.name : newSite?.roomNames[ordinal - 1] ?? `Room ${ordinal}`;
    stage(kind, offsetMs, end, newSite ? label : `${label}: ${won ? 'victory' : 'defeat'}`, ordinal);
    if (won && kind === 'major') {
      stage('travel', end, slotMs, 'Return to camp');
      break;
    }
    if (won) party = party.flatMap((unit, index) => {
      const hp = log.finalHp[index];
      const maximum = unit.snapshot.maxHealth;
      return hp === 0 ? [] : [{ ...unit, startingHealth: Math.min(maximum, hp + Math.floor(recovery * maximum)) }];
    });
    if (!won || party.length === 0) {
      stage('return', end, slotMs, 'Rest at the safe return point');
      break;
    }
    stage('exploration', end, offsetMs + fightIntervalMs, 'Recover and go deeper');
  }
  stage('return', slotMs, slotMs, 'Arrive at camp');

  const outcomes = humans.map((member): DungeonMemberOutcome => {
    const entered = fights.filter(fight => fight.log.participants.some(unit => unit.gladiatorId === member.gladiatorId));
    const won = entered.filter(fight => fight.won);
    const success = won.some(fight => fight.ordinal === 4);
    const overLevel = dungeon.fullRewardsMaxLevel !== null && member.level > dungeon.fullRewardsMaxLevel;
    let xp = 0, money = 0;
    for (const fight of won) {
      xp += reward[fight.kind].xp;
      money += reward[fight.kind].money;
    }
    const lootSeed = `${seed}:loot:${member.gladiatorId}`;
    const factor = overLevel ? overLevelFactor : 1;
    const chestLoot = (rarityLift = 0) => newSite
      ? [salvageLoot(reward.chest.salvageQuantity), ...pveGearLoot(newSite.requiredLevel,
        factor * reward.chest.gearChance, reward.chest.rarity, seededRandom(lootSeed), undefined, rarityLift)]
      : dungeonChestLoot(reward, CATALOG_V1, seededRandom(lootSeed), overLevel, rarityLift);
    const roomLoot: LootGrant[] = [];
    if (isRulesV3(retained)) for (const fight of won.filter(fight => fight.kind === 'room')) {
      const random = seededRandom(`${lootSeed}:room:${fight.ordinal}`);
      roomLoot.push(...(newSite ? pveGearLoot(newSite.requiredLevel, factor * (reward.room.gearChance ?? 0),
        { common: .40, uncommon: .45, rare: .15 }, random) : dungeonRoomLoot(reward, CATALOG_V1, random, overLevel)));
    }
    const loot = [...(success ? chestLoot() : []), ...roomLoot];
    const hardLoot = difficulty === 'hard' && success && !overLevel ? [...chestLoot(HARD_RARITY_LIFT), ...roomLoot] : undefined;
    return { ...(hardLoot ? { hardLoot } : {}), gladiatorId: member.gladiatorId, activityId: member.activityId, entered: entered.map(fight => fight.ordinal),
      won: won.map(fight => fight.ordinal), overLevel, result: success ? 'victory' : 'defeat', success,
      rewards: { xp: overLevel ? Math.floor(overLevelFactor * xp) : xp, money: overLevel ? Math.floor(overLevelFactor * money) : money, loot } };
  });
  return freezeDomain({ runId, dungeonId, rulesVersion: retained.version, catalogVersion: newSite ? CATALOG_V2.version : CATALOG_V1.version, fights, stages, outcomes,
    ...(newSite ? { dungeonMode: mode, ...(input.challengeFallback ? { challengeFallback: true as const } : {}) } : {}),
    ...(difficulty ? { difficulty } : {}), ...(boss ? { boss } : {}) });
}
