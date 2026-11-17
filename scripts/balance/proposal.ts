// Patch 2.0 candidates are private to the offline harness. No retained rules or catalog entry is mutated.
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { criticalProbability, decimal, fractionValue, hitProbability, makeFighter, multiply } from '../../supabase/functions/_shared/domain/combat.ts';
import { hiredFighter, hiredRolesFor, monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { historicalGearScore } from '../../supabase/functions/_shared/domain/inventory.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { ratingDelta } from '../../supabase/functions/_shared/domain/arena.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import type { SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import type { BuildSnapshot, ClassId, Dungeon, FighterSnapshot, ItemInstance, Rules, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { balancedPoints, gearLevelAt, kit, pointsAt, precisionPoints, wilson, type Attrs } from './sims.ts';
import { criticalMultiplier, prepareDuel, prepareParty, type AttackControl, type AttackTotals, type CombatPolicy, type SimulationFighter } from './proposal-combat.ts';
import { ROUND4_ARENA_RESOURCES, ROUND4_RENOWN_HIT_BONUS } from './round-four-weapons.ts';
import { ROUND5_WEAPONS } from './round-five-weapons.ts';

export type Tier = 1 | 5 | 10;
export type Weapon = 'sword' | 'axe' | 'spear' | 'bow';
export type WeaponRarity = 'common' | 'uncommon' | 'rare';
export type ArmorKit = 'light' | 'medium' | 'heavy';
export type WeaponStats = { damage: number; intervalMs: number; armor?: number; hitBonus?: number };
export type Candidate = {
  id: string;
  combat: Partial<Record<keyof typeof RULES_V2.combat, number>>;
  criticalDamagePerPrecision: number;
  maximumCriticalDamage: number;
  arenaWeapons: Partial<Record<Weapon, Record<Tier, WeaponStats>>>;
  renownWeaponMultiplier: number;
  renownHitBonus: number;
  arenaResources?: Partial<Rules['resources']>;
  arenaStrengthDamage?: Partial<Record<Weapon, number>>;
};

export const TODAY: Candidate = {
  id: 'today', combat: {}, criticalDamagePerPrecision: 0, maximumCriticalDamage: 1.5,
  arenaWeapons: {},
  renownWeaponMultiplier: RULES_V2.shops.renownArenaMultiplier, renownHitBonus: 0,
};
export const CRITICAL: Candidate = {
  ...TODAY, id: 'critical',
  combat: { criticalBase: 0.02, criticalPrecision: 0.0015, minimumCritical: 0.02, maximumCritical: 0.2 },
  criticalDamagePerPrecision: 0.01, maximumCriticalDamage: 2,
};
export const PROPOSED: Candidate = {
  ...CRITICAL, id: 'proposed',
  arenaWeapons: ROUND5_WEAPONS, arenaResources: ROUND4_ARENA_RESOURCES,
  renownWeaponMultiplier: 1, renownHitBonus: ROUND4_RENOWN_HIT_BONUS,
};
export const BOSS_OVERRIDES = {
  'wolf-den': { maxHp: 925, damage: 20 },
  'raider-stronghold': { maxHp: 1230, damage: 28 },
  'troll-hall': { maxHp: 1785, damage: 32 },
};
export const LEAGUE_THRESHOLDS = { bronze: 0, silver: 13, gold: 21, platinum: 26, diamond: 32, champion: 39 };
export type ProposalLeague = keyof typeof LEAGUE_THRESHOLDS;
export const EVENING = { bouts: 3, money: 0, humanWinRenown: 5, humanLossRenown: 1,
  npcWinRenown: 1.5, npcLossRenown: 0, botWinRenown: 1, botLossRenown: 0, k: 12 };
export const DEMOTION = { bottomShare: 0.1, minimumBouts: 60, safeFullSeasons: 1, minimumPool: 10, minimumLeagueSize: 20, returnWinRate: 0.5 };

export function policyFor(candidate: Candidate): CombatPolicy {
  return { rules: { ...RULES_V2, combat: { ...RULES_V2.combat, ...candidate.combat } } as Rules,
    criticalDamagePerPrecision: candidate.criticalDamagePerPrecision, maximumCriticalDamage: candidate.maximumCriticalDamage };
}

export function simItem(id: string, index = id): ItemInstance {
  const item = CATALOG_V1.items[id];
  if (!item) throw new RangeError(`Unknown simulation item ${id}`);
  return { id: index, ownerId: 'sim', catalogId: id, catalogVersion: CATALOG_V1.version, tier: item.tier,
    rarity: item.rarity, stats: structuredClone(item.stats), quantity: 1,
    origin: item.renownPrice === null ? 'shop' : 'renown', binding: item.binding, reservation: null };
}

export function simulationBuild(level: number, weapon: Weapon = 'sword', renown = false, classId: ClassId = 'duelist',
  allocations = balancedPoints(level), rarity: WeaponRarity = 'common', armor: ArmorKit = 'light'): BuildSnapshot {
  if (renown && rarity !== 'common') throw new RangeError('Renown catalog weapons have common rarity');
  if (!['light', 'medium', 'heavy'].includes(armor)) throw new RangeError('Unknown shop armor kit');
  const tier = gearLevelAt(level);
  const gear = kit(`${weapon}:${tier}:${renown ? 'renown' : rarity}`, tier);
  if (armor !== 'light') gear.head = `iron-helmet:${tier}:common`;
  if (armor === 'heavy') {
    gear.body = `heavy-armor:${tier}:common`;
    gear.feet = `heavy-boots:${tier}:common`;
  }
  const equipment = Object.fromEntries(Object.entries(gear).map(([slot, id]) => [slot,
    id === null || (slot === 'offHand' && CATALOG_V1.items[gear.weapon].hands === 2) ? null : simItem(id, `sim-${slot}`)])) as BuildSnapshot['equipment'];
  return { rulesVersion: 'v2', classId, stance: 'balanced', allocations, equipment };
}

/** Arena bases preserve catalog rarity and any instance damage/interval roll relative to its catalog row. */
export function arenaWeaponProfile(item: ItemInstance, candidate: Candidate) {
  const catalog = CATALOG_V1.items[item.catalogId];
  if (!catalog || catalog.slot !== 'weapon') throw new RangeError('Expected a catalog weapon');
  const base = candidate.arenaWeapons[catalog.templateId as Weapon]?.[catalog.tier as Tier];
  if (!base) return { damage: item.stats.damage, intervalMs: item.stats.intervalMs, armor: 0 };
  const rarity = RULES_V2.rarities[item.rarity].stats;
  return {
    damage: Math.round(base.damage * rarity * item.stats.damage / catalog.stats.damage * 100) / 100,
    intervalMs: 25 * Math.round(base.intervalMs * item.stats.intervalMs / catalog.stats.intervalMs / 25),
    // This built-in guard is flat for common and renown; actual renown armor items still receive x1.10.
    armor: Math.round((base.armor ?? 0) * rarity * 100) / 100,
    ...(base.hitBonus ? { hitBonus: base.hitBonus } : {}),
  };
}

export function simulationFighter(level: number, candidate: Candidate, options: {
  weapon?: Weapon; renown?: boolean; rarity?: WeaponRarity; context?: 'arena' | 'expedition'; allocations?: Attrs; classId?: ClassId; stance?: Stance; armor?: ArmorKit;
} = {}): SimulationFighter {
  const { weapon = 'sword', renown = false, rarity = 'common', context = 'arena', allocations = balancedPoints(level), classId, stance = 'balanced', armor = 'light' } = options;
  const build = { ...simulationBuild(level, weapon, renown, classId, allocations, rarity, armor), stance };
  // Neutral class matches the 1.9 method. An explicit class keeps the normal class multipliers.
  const rules = policyFor(candidate).rules;
  const contextRules = context === 'arena' && candidate.arenaResources ? { ...rules, resources: { ...rules.resources, ...candidate.arenaResources } } as Rules : rules;
  const fighterRules = classId ? contextRules : { ...contextRules, classes: { ...contextRules.classes,
    neutral: { strength: 1, agility: 1, vitality: 1, endurance: 1, precision: 1 } } } as unknown as Rules;
  const snapshot = makeFighter(classId ? build : { ...build, classId: 'neutral' } as unknown as BuildSnapshot, context, fighterRules);
  const item = build.equipment.weapon!;
  const override = context === 'arena' ? arenaWeaponProfile(item, candidate) : undefined;
  const arenaMultiplier = context === 'arena' && renown ? candidate.renownWeaponMultiplier : 1;
  const weaponDamage = fractionValue([override?.damage ?? item.stats.damage, arenaMultiplier].map(decimal).reduce(multiply));
  const weaponFraction = decimal(weaponDamage);
  const strengthDamage = context === 'arena' ? candidate.arenaStrengthDamage?.[weapon] ?? rules.combat.strengthDamage : rules.combat.strengthDamage;
  const strengthFraction = multiply(decimal(snapshot.attributes.strength), decimal(strengthDamage));
  const baseDamage = fractionValue({ numerator: weaponFraction.numerator * strengthFraction.denominator
    + strengthFraction.numerator * weaponFraction.denominator, denominator: weaponFraction.denominator * strengthFraction.denominator });
  const arenaHitBonus = context === 'arena' ? (override?.hitBonus ?? 0) + (renown ? candidate.renownHitBonus : 0) : 0;
  const interval = override?.intervalMs ?? item.stats.intervalMs;
  const attackIntervalMs = Math.round(Math.max(rules.combat.minimumIntervalMs,
    interval / ((1 + rules.combat.agilityRate * snapshot.attributes.agility) * snapshot.efficiency)));
  return { ...snapshot, classId: classId ?? null, weaponDamage, baseDamage, attackIntervalMs, armor: snapshot.armor + (override?.armor ?? 0),
    ...(arenaHitBonus > 0 ? { arenaHitBonus } : {}) };
}

export type Measurement = {
  id: string; candidate: string; level: number; wins: number; fights: number; winRate: number; low95: number; high95: number;
  meanDurationMs: number; subjectFirst: number; firstSeed: string; lastSeed: string; outcomes: string;
  hitRate: number; criticalRate: number; criticalDamageShare: number; criticalChance: number; criticalMultiplier: number;
  subject: FighterSnapshot; opponent: FighterSnapshot; control: AttackControl; timeouts: number;
  attackTotals: AttackTotals; opponentAttackTotals: AttackTotals; attackCountSquares: [number, number]; totalDurationMs: number;
};

export function measureDuel(id: string, level: number, candidate: Candidate, subject: FighterSnapshot, opponent: FighterSnapshot,
  fights = 2000, scenario = 'proposal', control: AttackControl = {}): Measurement {
  if (!Number.isSafeInteger(fights) || fights < 2 || fights % 2 !== 0) throw new RangeError('Use a positive even fight count');
  const policy = policyFor(candidate);
  const run = prepareDuel([subject, opponent], policy, [control, {}]);
  let wins = 0, duration = 0, attacks = 0, hits = 0, criticals = 0, damage = 0, criticalDamage = 0, timeouts = 0;
  let outcomes = '';
  const opponentAttackTotals: AttackTotals = { attacks: 0, hits: 0, criticals: 0, damage: 0, criticalDamage: 0 };
  const attackCountSquares: [number, number] = [0, 0];
  for (let n = 0; n < fights; n++) {
    const result = run(`sim-${scenario}-${id}-${n}`, n % 2 === 1);
    const won = result.winner === 0;
    outcomes += won ? '1' : '0';
    if (won) wins++;
    duration += result.durationMs;
    if (result.durationMs === policy.rules.combat.maximumDurationMs) timeouts++;
    const totals = result.totals[0];
    attacks += totals.attacks; hits += totals.hits; criticals += totals.criticals;
    damage += totals.damage; criticalDamage += totals.criticalDamage;
    const other = result.totals[1];
    for (const key of ['attacks', 'hits', 'criticals', 'damage', 'criticalDamage'] as const) opponentAttackTotals[key] += other[key];
    attackCountSquares[0] += totals.attacks ** 2;
    attackCountSquares[1] += other.attacks ** 2;
  }
  const [low95, high95] = wilson(wins, fights);
  const precision = control.criticalPrecision ?? subject.attributes.precision;
  const combat = policy.rules.combat;
  return { id, candidate: candidate.id, level, wins, fights, winRate: wins / fights, low95, high95,
    meanDurationMs: duration / fights, subjectFirst: fights / 2,
    firstSeed: `sim-${scenario}-${id}-0`, lastSeed: `sim-${scenario}-${id}-${fights - 1}`, outcomes,
    hitRate: hits / attacks, criticalRate: hits ? criticals / hits : 0, criticalDamageShare: damage ? criticalDamage / damage : 0,
    criticalChance: Math.max(combat.minimumCritical, Math.min(combat.maximumCritical, combat.criticalBase + combat.criticalPrecision * precision)),
    criticalMultiplier: criticalMultiplier(subject.attributes.precision, policy), subject, opponent, control, timeouts,
    attackTotals: { attacks, hits, criticals, damage, criticalDamage }, opponentAttackTotals, attackCountSquares, totalDurationMs: duration };
}

export type PrecisionRow = Measurement & { mode: 'fixed-budget' | 'extra-precision' | 'chance-only'; allocationPrecision: number; extra: number };
export function precisionSweep(fights = 2000): PrecisionRow[] {
  const rows: PrecisionRow[] = [];
  for (const level of [1, 5, 10]) for (const candidate of [TODAY, CRITICAL]) {
    const balanced = balancedPoints(level);
    const opponent = simulationFighter(level, candidate);
    const fixed = [...new Set([0, balanced.precision, ...[0.4, 0.6, 0.8, 1].map(share => Math.floor(pointsAt(level) * share))])];
    for (const allocationPrecision of fixed) {
      const subject = simulationFighter(level, candidate, { allocations: precisionPoints(pointsAt(level), allocationPrecision) });
      rows.push({ ...measureDuel(`fixed-L${level}-P${allocationPrecision}`, level, candidate, subject, opponent, fights, 'precision'),
        mode: 'fixed-budget', allocationPrecision, extra: 0 });
    }
    for (const extra of [0, 10, 20, 40]) {
      const subject = simulationFighter(level, candidate, { allocations: { ...balanced, precision: balanced.precision + extra } });
      rows.push({ ...measureDuel(`extra-L${level}-P${extra}`, level, candidate, subject, opponent, fights, 'precision'),
        mode: 'extra-precision', allocationPrecision: balanced.precision + extra, extra });
      rows.push({ ...measureDuel(`chance-L${level}-P${extra}`, level, candidate, opponent, opponent, fights, 'precision',
        { criticalPrecision: opponent.attributes.precision + extra }),
      mode: 'chance-only', allocationPrecision: balanced.precision, extra });
    }
  }
  return rows;
}

export function weaponMatchup(level: number, weapon: Weapon, candidate: Candidate, fights = 2000, renown = false, scenario = 'weapons') {
  return measureDuel(`${renown ? 'renown' : 'two-handed'}-${weapon}-L${level}`, level, candidate,
    simulationFighter(level, candidate, { weapon, renown }), simulationFighter(level, candidate, { weapon: renown ? weapon : 'sword' }), fights, scenario);
}

export const PARTY_CLASSES: readonly ClassId[] = ['berserker', 'guardian', 'duelist'];
export type DungeonSetup = { level?: number; humans?: number; filler?: 'hireling' | 'bot'; stances?: readonly Stance[];
  armor?: ArmorKit | readonly ArmorKit[]; helperMultiplier?: number; helperHealthMultiplier?: number; helperArmor?: ArmorKit;
  helperStance?: Stance; helperBuild?: 'stock' | 'entry-balanced'; allocations?: readonly Attrs[] };

/** Dungeon-only post-snapshot setting. The retained 0.9 hired factor is already present in stock. */
export function dungeonHelper(stock: FighterSnapshot, factor = 1, healthFactor = factor): FighterSnapshot {
  if (![factor, healthFactor].every(value => Number.isFinite(value) && value > 0)) throw new RangeError('Use positive finite dungeon helper multipliers');
  if (factor === 1 && healthFactor === 1) return stock;
  const health = multiply(decimal(stock.maxHealth), decimal(healthFactor));
  return { ...stock, maxHealth: Math.max(1, Number(health.numerator / health.denominator)),
    baseDamage: fractionValue(multiply(decimal(stock.baseDamage), decimal(factor))) };
}
export function dungeonParty(dungeon: Dungeon, candidate: Candidate, classes = PARTY_CLASSES, weapon: Weapon = 'sword', setup: DungeonSetup = {}): SkirmishUnit[] {
  const humans = setup.humans ?? classes.length;
  if (!Number.isInteger(humans) || humans < 1 || humans > 3 || classes.length < humans) throw new RangeError('Expected one to three human classes');
  if (setup.stances && setup.stances.length !== humans) throw new RangeError('Supply one stance per human');
  if (setup.allocations && setup.allocations.length !== humans) throw new RangeError('Supply one allocation per human');
  if (typeof setup.armor !== 'string' && setup.armor && setup.armor.length !== humans) throw new RangeError('Supply one armor kit per human');
  const party: SkirmishUnit[] = classes.slice(0, humans).map((classId, seat) => ({ id: `party-${seat}`, gladiatorId: `party-${seat}`, name: classId,
    side: 0, role: 'gladiator', seat, snapshot: simulationFighter(setup.level ?? dungeon.requiredLevel, candidate, { context: 'expedition', classId, weapon,
      stance: setup.stances?.[seat] ?? 'balanced', armor: typeof setup.armor === 'string' ? setup.armor : setup.armor?.[seat] ?? 'light',
      allocations: setup.allocations?.[seat] }) }));
  const roles = hiredRolesFor(party.map(unit => unit.snapshot.stance));
  for (const [index, role] of roles.entries()) {
    const seat = humans + index, filler = setup.filler ?? 'hireling';
    const template = dungeon.hired[role];
    const stock = setup.helperBuild === 'entry-balanced'
      ? dungeonHelper(simulationFighter(dungeon.requiredLevel, candidate, { weapon: 'sword', classId: template.classId,
        stance: setup.helperStance ?? template.stance, armor: setup.helperArmor, context: 'expedition' }), RULES_V2.dungeon.hiredMultiplier)
      : hiredFighter(dungeon, role, RULES_V2);
    party.push({ id: `party-${seat}`, gladiatorId: filler === 'bot' ? `party-${seat}` : null,
      name: role, side: 0, role: filler, seat, snapshot: dungeonHelper(stock, setup.helperMultiplier, setup.helperHealthMultiplier) });
  }
  return party;
}

export function dungeonEnemies(dungeon: Dungeon, ordinal: number, candidate: Candidate, override?: { maxHp: number; damage: number }): SkirmishUnit[] {
  const monsters = ordinal === 4 ? [{ ...dungeon.major, ...override }] : dungeon.rooms[ordinal - 1];
  return monsters.map((monster, index) => ({ id: `creature:${monster.creature}:${ordinal}:${index + 1}`,
    gladiatorId: null, name: monster.name, side: 1, role: ordinal === 4 ? 'major' : 'monster', seat: null,
    snapshot: monsterFighter(monster, policyFor(candidate).rules) }));
}

export type DungeonMeasurement = {
  id: string; candidate: string; level: number; boss: { maxHp: number; damage: number }; fights: number;
  wins: number; winRate: number; low95: number; high95: number; outcomes: string;
  roomsCleared: number; bossReached: number; reachedWithThree: number; bossWinRateGivenReached: number;
  meanBossStartingHealth: number; meanBossDurationMs: number; freshBossWins: number; freshBossRate: number;
  freshLow95: number; freshHigh95: number; freshOutcomes: string; roomWins: number[];
  bossTimeouts: number; freshBossTimeouts: number;
  party: SkirmishUnit[];
  stageFights: number[]; totalBossStartingHealth: number; totalBossDurationMs: number;
  totalBossTurns: number; totalBossAttacks: number; totalPartyAttacks: number; meanBossTurns: number; meanCombinedAttackAttempts: number;
  humans: number; filler: string;
  memberWins: { seat: number; entered: number[]; won: number[] }[];
  firstSeed: string; lastSeed: string;
};

export function measureDungeon(dungeon: Dungeon, candidate: Candidate, override?: { maxHp: number; damage: number },
  fights = 2000, scenario = 'dungeons', classes = PARTY_CLASSES, weapon: Weapon = 'sword', setup: DungeonSetup = {}): DungeonMeasurement {
  const policy = policyFor(candidate);
  const party = dungeonParty(dungeon, candidate, classes, weapon, setup);
  const cache = new Map<string, ReturnType<typeof prepareParty>>();
  const prepared = (ordinal: number, survivors: SkirmishUnit[]) => {
    const key = `${ordinal}:${survivors.map(unit => unit.id).join(',')}`;
    if (!cache.has(key)) cache.set(key, prepareParty([...survivors, ...dungeonEnemies(dungeon, ordinal, candidate, override)], policy));
    return cache.get(key)!;
  };
  let wins = 0, bossReached = 0, reachedWithThree = 0, roomsCleared = 0, startHealth = 0, duration = 0, freshBossWins = 0;
  let bossTimeouts = 0, freshBossTimeouts = 0;
  let totalBossTurns = 0, totalBossAttacks = 0, totalPartyAttacks = 0;
  let outcomes = '', freshOutcomes = '';
  const roomWins = [0, 0, 0];
  const stageFights = [0, 0, 0, 0];
  const memberWins = party.filter(unit => unit.role === 'gladiator').map(unit => ({ seat: unit.seat!, entered: [0, 0, 0, 0], won: [0, 0, 0, 0] }));
  for (let n = 0; n < fights; n++) {
    const seed = `sim-${scenario}-${dungeon.id}-${n}`;
    let survivors = party.slice();
    let hp = party.map(unit => unit.snapshot.maxHealth);
    let wonBoss = false;
    for (let ordinal = 1; ordinal <= 4; ordinal++) {
      stageFights[ordinal - 1]++;
      if (ordinal === 4) {
        bossReached++;
        if (survivors.length === 3) reachedWithThree++;
        startHealth += hp.reduce((sum, value) => sum + value, 0);
      }
      const enemies = dungeonEnemies(dungeon, ordinal, candidate, override);
      const result = prepared(ordinal, survivors)(`${seed}:fight:${ordinal}`,
        [...hp, ...enemies.map(unit => unit.snapshot.maxHealth)]);
      // The planner rewards every human who entered a won fight, including one who died in it.
      for (const unit of survivors) if (unit.role === 'gladiator') {
        const member = memberWins.find(row => row.seat === unit.seat)!;
        member.entered[ordinal - 1]++;
        if (result.winner === 0) member.won[ordinal - 1]++;
      }
      if (ordinal === 4) {
        wonBoss = result.winner === 0; duration += result.durationMs;
        totalBossTurns += Math.floor(result.durationMs / dungeon.major.intervalMs);
        totalBossAttacks += result.totals[survivors.length].attacks;
        totalPartyAttacks += result.totals.slice(0, survivors.length).reduce((sum, total) => sum + total.attacks, 0);
        if (result.durationMs === policy.rules.combat.maximumDurationMs) bossTimeouts++;
        break;
      }
      if (result.winner !== 0) break;
      roomWins[ordinal - 1]++;
      if (ordinal === 3) roomsCleared++;
      const standing = survivors.flatMap((unit, index) => result.finalHp[index] === 0 ? [] : [{ unit,
        hp: Math.min(unit.snapshot.maxHealth, result.finalHp[index] + Math.floor(RULES_V2.dungeon.recovery * unit.snapshot.maxHealth)) }]);
      survivors = standing.map(member => member.unit);
      hp = standing.map(member => member.hp);
      if (survivors.length === 0) break;
    }
    if (wonBoss) wins++;
    outcomes += wonBoss ? '1' : '0';
    const fresh = prepared(4, party)(`${seed}:fresh-boss`);
    if (fresh.durationMs === policy.rules.combat.maximumDurationMs) freshBossTimeouts++;
    if (fresh.winner === 0) freshBossWins++;
    freshOutcomes += fresh.winner === 0 ? '1' : '0';
  }
  const [low95, high95] = wilson(wins, fights), [freshLow95, freshHigh95] = wilson(freshBossWins, fights);
  return { id: dungeon.id, candidate: candidate.id, level: setup.level ?? dungeon.requiredLevel,
    humans: setup.humans ?? classes.length, filler: setup.filler ?? 'hireling', boss: { maxHp: dungeon.major.maxHp, damage: dungeon.major.damage, ...override },
    fights, wins, winRate: wins / fights, low95, high95, outcomes, roomsCleared, bossReached, reachedWithThree,
    bossWinRateGivenReached: bossReached ? wins / bossReached : 0, meanBossStartingHealth: bossReached ? startHealth / bossReached : 0,
    meanBossDurationMs: bossReached ? duration / bossReached : 0, freshBossWins, freshBossRate: freshBossWins / fights,
    freshLow95, freshHigh95, freshOutcomes, roomWins, bossTimeouts, freshBossTimeouts, party, memberWins,
    stageFights, totalBossStartingHealth: startHealth, totalBossDurationMs: duration,
    totalBossTurns, totalBossAttacks, totalPartyAttacks, meanBossTurns: bossReached ? totalBossTurns / bossReached : 0,
    meanCombinedAttackAttempts: bossReached ? (totalBossAttacks + totalPartyAttacks) / bossReached : 0,
    firstSeed: `sim-${scenario}-${dungeon.id}-0`, lastSeed: `sim-${scenario}-${dungeon.id}-${fights - 1}` };
}

export function leagueIndex(level: number, earnedPoints: number, gearHistory: number): number {
  return RULES_V2.leagues.levelWeight * level + Math.floor(earnedPoints / RULES_V2.leagues.earnedPointsDivisor)
    + Math.floor(gearHistory / RULES_V2.leagues.historicalGearDivisor);
}
export function proposedLeague(index: number): ProposalLeague {
  return (Object.keys(LEAGUE_THRESHOLDS) as ProposalLeague[]).reverse().find(league => index >= LEAGUE_THRESHOLDS[league])!;
}
/** The matchmaking estimate includes attack speed, hit chance and critical damage. League placement uses leagueIndex. */
export function simulationStrength(fighter: FighterSnapshot, candidate: Candidate): number {
  const policy = policyFor(candidate), rules = policy.rules;
  const accuracy = (fighter as SimulationFighter).arenaHitBonus ?? 0;
  const hit = Number(hitProbability(fighter.attributes.precision + accuracy / rules.combat.hitPrecision,
    rules.leagues.referenceAgility, rules).toPrecision(12));
  const critical = Number(criticalProbability(fighter.attributes.precision, rules).toPrecision(12));
  const expectedCritical = 1 + (criticalMultiplier(fighter.attributes.precision, policy) - 1) * critical;
  const product = [fighter.maxHealth, fighter.baseDamage, fighter.efficiency, rules.stances[fighter.stance].outgoing, hit,
    Number(expectedCritical.toPrecision(12))].map(decimal).reduce(multiply);
  const perSecond = multiply(product, { numerator: 1000n, denominator: BigInt(fighter.attackIntervalMs) });
  return Number((200n * perSecond.numerator + perSecond.denominator) / (2n * perSecond.denominator)) / 100;
}
export function leagueProfiles() {
  return Array.from({ length: 12 }, (_, index) => {
    const level = index + 1, tier = gearLevelAt(level);
    const build = simulationBuild(level);
    const commonHistory = historicalGearScore(Object.values(build.equipment).filter(item => item !== null), 0);
    const renownBuild = simulationBuild(level, 'sword', true);
    const renownHistory = historicalGearScore(Object.values(renownBuild.equipment).filter(item => item !== null), 0);
    const allRenown = Object.values(build.equipment).filter(item => item !== null).map(item => simItem(item.catalogId.replace(':common', ':renown')));
    const shopItems = Object.values(CATALOG_V1.items).filter(item => item.tier <= tier && item.moneyPrice !== null).map(item => simItem(item.id));
    const shopHistory = historicalGearScore(shopItems, 0);
    const common = leagueIndex(level, pointsAt(level), commonHistory), renown = leagueIndex(level, pointsAt(level), renownHistory);
    const fullRenown = leagueIndex(level, pointsAt(level), historicalGearScore(allRenown, 0));
    return { level, tier, points: pointsAt(level), commonHistory, renownHistory, shopHistory, common, renown, fullRenown,
      bestShop: leagueIndex(level, pointsAt(level), shopHistory), commonLeague: proposedLeague(common), renownLeague: proposedLeague(renown),
      todayMatchStrength: simulationStrength(simulationFighter(level, TODAY), TODAY),
      proposedMatchStrength: simulationStrength(simulationFighter(level, PROPOSED), PROPOSED),
      proposedRenownMatchStrength: simulationStrength(simulationFighter(level, PROPOSED, { renown: true }), PROPOSED) };
  });
}

export type SeasonRecord = { id: string; league: ProposalLeague; humanWins: number; humanBouts: number; promotedInSeason: number | null };
export function demotions(records: readonly SeasonRecord[], season: number, minimumBouts = DEMOTION.minimumBouts): string[] {
  const dropped: string[] = [];
  for (const league of Object.keys(LEAGUE_THRESHOLDS) as ProposalLeague[]) {
    if (league === 'bronze') continue;
    if (records.filter(record => record.league === league && record.humanBouts > 0).length < DEMOTION.minimumLeagueSize) continue;
    const eligible = records.filter(record => record.league === league && record.humanBouts >= minimumBouts
      && (record.promotedInSeason === null || season > record.promotedInSeason + DEMOTION.safeFullSeasons));
    if (eligible.length < DEMOTION.minimumPool) continue;
    const ordered = eligible.sort((a, b) => a.humanWins * b.humanBouts - b.humanWins * a.humanBouts || (a.id < b.id ? -1 : 1));
    const count = Math.floor(eligible.length * DEMOTION.bottomShare);
    const boundary = ordered[count - 1];
    // Keep every member of a tie that straddles the quota. Earlier, strictly lower win rates still demote.
    const tiedCutoff = ordered[count].humanWins * boundary.humanBouts === boundary.humanWins * ordered[count].humanBouts;
    dropped.push(...ordered.slice(0, count).filter(record => !tiedCutoff
      || record.humanWins * boundary.humanBouts < boundary.humanWins * record.humanBouts).map(record => record.id));
  }
  return dropped;
}

export function boutRenown(kind: 'human' | 'npc' | 'bot', won: boolean, seed: string): number {
  const expected = kind === 'human' ? (won ? EVENING.humanWinRenown : EVENING.humanLossRenown)
    : kind === 'npc' ? (won ? EVENING.npcWinRenown : EVENING.npcLossRenown) : (won ? EVENING.botWinRenown : EVENING.botLossRenown);
  // A separate frozen reward seed gives the NPC's half-renown an integer credit, unbiased across bouts.
  return Math.floor(expected) + Number(seededRandom(`${seed}:renown-rounding`)() < expected % 1);
}

export function eveningSimulation(level: number, fights = 2000) {
  const today = measureDuel(`evening-L${level}`, level, TODAY, simulationFighter(level, TODAY), simulationFighter(level, TODAY), fights, 'evenings');
  const bouts = [1, 2, 3].map(bout => measureDuel(`evening-L${level}-opponent-${bout}`, level, PROPOSED,
    simulationFighter(level, PROPOSED), simulationFighter(level, PROPOSED), fights, 'evenings'));
  let todayRenown = 0, eveningRenown = 0, todayAbsoluteRating = 0, eveningAbsoluteRating = 0;
  const ratingRules = { ...RULES_V2, rating: { ...RULES_V2.rating, k: EVENING.k } } as Rules;
  const samples: { wins: number; renown: number; ratingDelta: number }[] = [];
  for (let n = 0; n < fights; n++) {
    const oldWin = today.outcomes[n] === '1';
    todayRenown += oldWin ? RULES_V2.arena.humanWinRenown : RULES_V2.arena.humanLossRenown;
    todayAbsoluteRating += Math.abs(ratingDelta(1000, 1000, RULES_V2)[oldWin ? 'winner' : 'loser']);
    let rating = 1000, renown = 0, wins = 0;
    for (const bout of bouts) {
      const won = bout.outcomes[n] === '1';
      if (won) wins++;
      renown += boutRenown('human', won, `${bout.id}-${n}`);
      rating += won ? ratingDelta(rating, 1000, ratingRules).winner : ratingDelta(1000, rating, ratingRules).loser;
    }
    eveningRenown += renown;
    eveningAbsoluteRating += Math.abs(rating - 1000);
    samples.push({ wins, renown, ratingDelta: rating - 1000 });
  }
  return { level, evenings: fights, today, bouts, meanTodayRenown: todayRenown / fights, meanEveningRenown: eveningRenown / fights,
    meanTodayAbsoluteRating: todayAbsoluteRating / fights, meanEveningAbsoluteRating: eveningAbsoluteRating / fights, samples };
}

export function demotionSimulation(humanBouts: number, seasons = 2000, minimumBouts = DEMOTION.minimumBouts) {
  // A declared synthetic population, independent of combat calibration. Ten struggling players face 90 equal peers.
  let weakDemoted = 0, peerDemoted = 0, totalDemoted = 0, protectedDemoted = 0;
  let weakOutcomes = '', peerOutcomes = '';
  for (let n = 0; n < seasons; n++) {
    const records: SeasonRecord[] = Array.from({ length: 101 }, (_, player) => {
      const random = seededRandom(`sim-demotion-B${humanBouts}-season-${n}-player-${player}`);
      const probability = player < 10 ? 0.3 : 0.5;
      let humanWins = 0;
      for (let bout = 0; bout < humanBouts; bout++) if (random() < probability) humanWins++;
      return { id: `player-${player}`, league: 'gold', humanWins, humanBouts, promotedInSeason: player === 100 ? 4 : null };
    });
    const dropped = new Set(demotions(records, 5, minimumBouts));
    const weak = dropped.has('player-0'), peer = dropped.has('player-10');
    if (weak) weakDemoted++;
    if (peer) peerDemoted++;
    if (dropped.has('player-100')) protectedDemoted++;
    totalDemoted += dropped.size;
    weakOutcomes += weak ? '1' : '0'; peerOutcomes += peer ? '1' : '0';
  }
  return { humanBouts, minimumBouts, seasons, weakDemoted, peerDemoted, protectedDemoted, meanDemoted: totalDemoted / seasons,
    weakRate: weakDemoted / seasons, weak95: wilson(weakDemoted, seasons), peerRate: peerDemoted / seasons,
    peer95: wilson(peerDemoted, seasons), weakOutcomes, peerOutcomes,
    firstSeed: `sim-demotion-B${humanBouts}-season-0-player-0`, lastSeed: `sim-demotion-B${humanBouts}-season-${seasons - 1}-player-100` };
}

export function eveningArithmetic() {
  const rules = { ...RULES_V2, rating: { ...RULES_V2.rating, k: EVENING.k } } as Rules;
  return {
    today: { bouts: 1, money: 0, humanWinRenown: RULES_V2.arena.humanWinRenown, humanLossRenown: RULES_V2.arena.humanLossRenown,
      npcWinRenown: RULES_V2.arena.npcWinRenown, npcLossRenown: RULES_V2.arena.npcLossRenown,
      botWinRenown: Math.floor(RULES_V2.arena.humanWinRenown / 5), botLossRenown: Math.floor(RULES_V2.arena.humanLossRenown / 5),
      k: RULES_V2.rating.k, equalRating: ratingDelta(1000, 1000, RULES_V2) },
    proposed: { ...EVENING, equalRating: ratingDelta(1000, 1000, rules) },
    humanEvenings: [0, 1, 2, 3].map(wins => ({ wins, losses: 3 - wins,
      renown: wins * EVENING.humanWinRenown + (3 - wins) * EVENING.humanLossRenown,
      expectedOneBoutToday: wins / 3 * RULES_V2.arena.humanWinRenown + (1 - wins / 3) * RULES_V2.arena.humanLossRenown })),
  };
}
