// Offline Task 18. Combat is always the shipped engine; never the proposal adapters.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, writeFileSync, appendFileSync, existsSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V3 } from '../../supabase/functions/_shared/domain/rules-v3.ts';
import { makeFighter, simulateBattle, roundedDamage, criticalProbability } from '../../supabase/functions/_shared/domain/combat.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { planDungeonRun, hiredRolesFor, hiredFighter, monsterFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { simulateSkirmish, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { arenaOutcomes, estimateArenaStrength, leagueFor, type ArenaAssignment } from '../../supabase/functions/_shared/domain/arena.ts';
import { seasonDemotions, type SeasonRecord } from '../../supabase/functions/_shared/domain/league-demotion.ts';
import { historicalGearScore } from '../../supabase/functions/_shared/domain/inventory.ts';
import { seededRandom } from '../../supabase/functions/_shared/domain/random.ts';
import { participantPotion } from '../../supabase/functions/_shared/domain/potions.ts';
import type { ActivitySnapshot, Attributes, BuildSnapshot, ClassId, Dungeon, FighterSnapshot, ItemInstance, Rules, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import type { BattleLog } from '../../supabase/functions/_shared/contracts/events.ts';

const ROOT = resolve(fileURLToPath(new URL('../../', import.meta.url)));
const PROPOSAL = 'docs/balance/2026-11-16-2.0-proposal.json';
const ROUND8 = 'docs/balance/2026-11-17-round-8.json';
export const BASE_COMMIT = 'b77eeaa09d757c8c46014056011217738d8f84df';
type Armor = 'light' | 'medium' | 'heavy';
type Weapon = 'sword' | 'axe' | 'spear' | 'bow';
type Classification = 'shipped-rule' | 'diagnostic (proposal construction)';
const DIAGNOSTIC: Classification = 'diagnostic (proposal construction)';
type DiagnosticFighter = FighterSnapshot & { readonly criticalChance: number };
type Counts = { attacks: number; hits: number; criticals: number; damage: number; criticalDamage: number };
type Seeded = { id: string; fights: number; outcomes: string; firstSeed: string; lastSeed: string };
export type DuelTarget = Seeded & { section: string; round: string; level: number; subject: FighterSnapshot; opponent: FighterSnapshot;
  context: 'arena' | 'expedition'; control: { criticalPrecision?: number }; attackTotals: Counts; opponentAttackTotals: Counts;
  attackCountSquares: [number, number]; totalDurationMs: number; candidate: string };
export type ExpeditionTarget = Seeded & { section: string; round: string; level: number; weapon: Weapon; classId: ClassId | null;
  encountersReached: number[]; encounterWins: number[] };
export type DungeonTarget = Seeded & { section: string; round: string; level: number; classes: ClassId[]; stances: Stance[]; armor: Armor[];
  freshOutcomes: string; boss: { maxHp: number; damage: number }; entryArmorValues: number[]; averageBossArmor: number;
  memberWins: { seat: number; entered: number[]; won: number[] }[]; totalBossDurationMs: number; totalBossTurns: number;
  totalBossAttacks: number; totalPartyAttacks: number; stageFights: number[]; roomWins: number[] };
type DemotionTarget = { humanBouts: number; minimumBouts: number; seasons: number; weakOutcomes: string; peerOutcomes: string;
  weakDemoted: number; peerDemoted: number; protectedDemoted: number; meanDemoted: number };
type EveningTarget = { level: number; evenings: number; bouts: DuelTarget[]; meanEveningRenown: number; meanEveningAbsoluteRating: number };
type LeagueProfile = { level: number; points: number; commonHistory: number; renownHistory: number; shopHistory: number;
  common: number; renown: number; fullRenown: number; bestShop: number; proposedMatchStrength: number; proposedRenownMatchStrength: number };
type Pay = { xp: number; money: number; salvage: number; gear: number };
type Proposal = { arenaMatrix: DuelTarget[]; precision: DuelTarget[]; rarity: DuelTarget[]; renown: DuelTarget[]; renownClasses: DuelTarget[];
  attributes: { proposed: DuelTarget }[]; expeditions: { proposed: ExpeditionTarget }[]; evenings: EveningTarget[]; demotion: DemotionTarget[];
  leagueProfiles: LeagueProfile[]; swingRows: { matchup: string; side: number; ratio: number; low95: number; high95: number }[];
  candidates: { prizes: Record<string, unknown> };
  round10: { results: { dungeon: Dungeon['id']; proposed: DungeonTarget[]; shape: { maximumFraction: number }; baseline: DungeonTarget[] }[];
    copyNumbers: { dungeons: Record<string, unknown>; rewards: Record<string, { major: { xp: number; money: number }; chest: { salvageQuantity: number; gearChance: number } }> } };
  round11: { copyNumbers: { roomGearChance: Record<string, number> }; results: { dungeon: Dungeon['id']; fit: { after: Pay } }[] } };

export function loadTargets(proposal: Proposal) {
  const duels: DuelTarget[] = [];
  const add = (section: string, rows: DuelTarget[], context: DuelTarget['context'] = 'arena', round = 'Round 7') => {
    for (const row of rows.filter(row => row.candidate !== 'today')) duels.push({ ...row, section, context, round });
  };
  add('arenaMatrix', proposal.arenaMatrix);
  add('attributes', proposal.attributes.map(row => row.proposed));
  add('rarity', proposal.rarity);
  add('renown', proposal.renown);
  add('renownClasses', proposal.renownClasses);
  // The critical-only experiment predates the Arena rebalance. Its common shop sword uses the unchanged PvE bases.
  add('precision', proposal.precision, 'expedition', 'Round 1 (critical-only diagnostic)');
  add('evenings', proposal.evenings.flatMap(row => row.bouts));
  return { duels, expeditions: proposal.expeditions.map(({ proposed }) => ({ ...proposed, section: 'expeditions', round: 'Round 7 (retained Round 2 seeds)' })),
    dungeons: proposal.round10.results.flatMap(result => result.proposed.map(row => ({ ...row, section: 'dungeons', round: 'Round 10' }))) };
}

const KEYS = ['strength', 'agility', 'vitality', 'endurance', 'precision'] as const;
export function balancedPoints(level: number): Attributes {
  const points = 10 + 4 * level;
  return Object.fromEntries(KEYS.map((key, n) => [key, Math.floor(points / 5) + Number(n < points % 5)])) as Attributes;
}
function item(id: string, slot: string): ItemInstance {
  const entry = CATALOG_V1.items[id];
  if (!entry) throw new RangeError(`Unknown proposal gear ${id}`);
  return { id: `sim-${slot}`, ownerId: 'sim', catalogId: id, catalogVersion: CATALOG_V1.version, tier: entry.tier, rarity: entry.rarity,
    stats: structuredClone(entry.stats), quantity: 1, origin: entry.renownPrice === null ? 'shop' : 'renown', binding: entry.binding, reservation: null };
}
export function buildAt(level: number, classId: ClassId = 'duelist', weapon: Weapon = 'sword', armor: Armor = 'light'): BuildSnapshot {
  const tier = level >= 10 ? 10 : level >= 5 ? 5 : 1;
  const ids = { weapon: `${weapon}:${tier}:common`, offHand: CATALOG_V1.items[`${weapon}:${tier}:common`].hands === 2 ? null : `round-shield:${tier}:common`,
    head: `${armor === 'light' ? 'leather-hood' : 'iron-helmet'}:${tier}:common`, body: `${armor === 'heavy' ? 'heavy-armor' : 'light-armor'}:${tier}:common`,
    feet: `${armor === 'heavy' ? 'heavy-boots' : 'light-boots'}:${tier}:common` };
  return { rulesVersion: 'v3', classId, stance: 'balanced', allocations: balancedPoints(level),
    equipment: Object.fromEntries(Object.entries(ids).map(([slot, id]) => [slot, id === null ? null : item(id, slot)])) as BuildSnapshot['equipment'] };
}
// Neutral is a construction-only class. The combat engine receives a normal null-class v3 snapshot.
const NEUTRAL_RULES = { ...RULES_V3, classes: { ...RULES_V3.classes, neutral: { strength: 1, agility: 1, vitality: 1, endurance: 1, precision: 1 } } } as unknown as Rules;
function rebuildBuild(snapshot: FighterSnapshot): BuildSnapshot {
  const equipment: Record<string, ItemInstance | null> = { weapon: null, offHand: null, head: null, body: null, feet: null };
  for (const id of snapshot.equipmentSilhouettes) {
    const slot = CATALOG_V1.items[id].slot;
    equipment[slot] = item(id, slot);
  }
  const allocations = Object.fromEntries(KEYS.map(key => {
    const bonuses = Object.values(equipment).reduce((sum, item) => sum + (item?.stats.attributes[key] ?? 0), 0);
    const factor = snapshot.classId === null ? 1 : RULES_V3.classes[snapshot.classId][key];
    return [key, Math.round(snapshot.attributes[key] / factor - RULES_V3.attributes.base - bonuses)];
  })) as Attributes;
  return { rulesVersion: 'v3', classId: snapshot.classId ?? 'neutral' as ClassId, stance: snapshot.stance, allocations,
    equipment: equipment as BuildSnapshot['equipment'] };
}
export function rebuildFighter(snapshot: FighterSnapshot, context: 'arena' | 'expedition'): FighterSnapshot {
  const result = makeFighter(rebuildBuild(snapshot), context, snapshot.classId === null ? NEUTRAL_RULES : RULES_V3);
  return snapshot.classId === null ? { ...result, classId: null } : result;
}
/** Offline input adapter, not another combat engine. The shipped engine has no probability-override field:
 * it reads the attacker's Precision immediately before criticalProbability. Select that fighter's explicit
 * criticalChance when Precision is read, returning the original numeric Precision unchanged. The copied
 * critical-chance rule then returns the selected probability with zero additional Precision contribution.
 * Accuracy, critical damage, validation and public snapshots still see the Balanced numeric attributes.
 * No retained object, source file, random draw, scheduling or damage calculation is changed.
 */
export function proposalChanceControl(subject: FighterSnapshot, opponent: FighterSnapshot, precision: number) {
  let selectedChance = 0;
  const track = (snapshot: FighterSnapshot, chance: number): DiagnosticFighter => {
    const fighter: DiagnosticFighter = { ...snapshot, criticalChance: chance, attributes: { ...snapshot.attributes,
      get precision() { selectedChance = fighter.criticalChance; return snapshot.attributes.precision; } } };
    return fighter;
  };
  return { subject: track(subject, criticalProbability(precision, RULES_V3)),
    opponent: track(opponent, criticalProbability(opponent.attributes.precision, RULES_V3)),
    rules: { ...RULES_V3, combat: { ...RULES_V3.combat, criticalPrecision: 0, get criticalBase() { return selectedChance; } } } };
}
export function duelClassification(row: DuelTarget): Classification {
  return row.control.criticalPrecision === undefined ? 'shipped-rule' : DIAGNOSTIC;
}
const emptyCounts = (): Counts => ({ attacks: 0, hits: 0, criticals: 0, damage: 0, criticalDamage: 0 });
function seedAt(row: Seeded, n: number): string {
  if (!row.firstSeed.endsWith('-0')) throw new Error(`Unexpected first seed ${row.firstSeed}`);
  return `${row.firstSeed.slice(0, -1)}${n}`;
}
export function verifyDuel(row: DuelTarget) {
  const balancedSubject = rebuildFighter(row.subject, row.context), balancedOpponent = rebuildFighter(row.opponent, row.context);
  const { subject, opponent, rules } = row.control.criticalPrecision === undefined
    ? { subject: balancedSubject, opponent: balancedOpponent, rules: RULES_V3 }
    : proposalChanceControl(balancedSubject, balancedOpponent, row.control.criticalPrecision);
  const participants = [{ id: 'subject', gladiatorId: 'subject', name: 'Subject', snapshot: subject },
    { id: 'opponent', gladiatorId: 'opponent', name: 'Opponent', snapshot: opponent }] as const;
  let outcomes = '', timeouts = 0, totalDurationMs = 0;
  const settlements: { renown: number; ratingDelta: number }[] = [];
  const side = (participant: typeof participants[number]) => ({ gladiatorId: participant.id, activityId: `activity-${participant.id}`,
    rating: 1000, strength: estimateArenaStrength(participant.snapshot), fighter: participant.snapshot });
  const assignment: ArenaAssignment = { kind: 'human', battleId: row.id, seasonId: 'verify', league: 'bronze', slotIndex: 1,
    round: Number(row.id.at(-1)) as 1 | 2 | 3, sides: [side(participants[0]), side(participants[1])] };
  const attackTotals = emptyCounts(), opponentAttackTotals = emptyCounts(), attackCountSquares: [number, number] = [0, 0];
  for (let n = 0; n < row.fights; n++) {
    const fighters = n % 2 ? [participants[1], participants[0]] as const : participants;
    const log = simulateBattle({ battleId: row.id, rulesVersion: 'v3', rules, fighters }, seedAt(row, n));
    outcomes += log.winnerId === 'subject' ? '1' : '0';
    totalDurationMs += log.durationMs;
    if (row.section === 'evenings') {
      const outcome = arenaOutcomes(assignment, log).find(outcome => outcome.gladiatorId === 'subject')!;
      settlements.push({ renown: outcome.rewards.renown, ratingDelta: outcome.ratingDelta });
    }
    timeouts += Number(log.durationMs === RULES_V3.combat.maximumDurationMs);
    const attacks = [0, 0];
    for (const event of log.events) if (event.kind === 'attack') {
      const side = event.attackerId === 'subject' ? 0 : 1, total = side === 0 ? attackTotals : opponentAttackTotals;
      attacks[side]++; total.attacks++; total.hits += Number(event.hit); total.criticals += Number(event.critical);
      total.damage += event.damage; if (event.critical) total.criticalDamage += event.damage;
    }
    attackCountSquares[0] += attacks[0] ** 2; attackCountSquares[1] += attacks[1] ** 2;
  }
  return { outcomes, timeouts, totalDurationMs, attackTotals, opponentAttackTotals, attackCountSquares, subject, opponent, settlements,
    classification: duelClassification(row) };
}

function expeditionSnapshot(row: ExpeditionTarget, build: BuildSnapshot): ActivitySnapshot {
  return { activityId: `verify-${row.id}`, gladiatorId: 'subject', slotIndex: 1, cutoffMs: RULES_V3.clock.slotMs, rulesVersion: 'v3',
    choice: { kind: 'expedition', expeditionId: row.id as keyof typeof CATALOG_V1.expeditions }, scheduleVersion: 1, build,
    derived: deriveStats(build, RULES_V3), costs: { training: 0, arena: 0, expedition: 0, tournament: 0, rest: 0 }, trainingPoints: 0, trainingAllowed: true,
    starting: { stamina: { current: 100, maximum: 100 }, level: row.level, xp: 0, earnedPoints: 10 + 4 * row.level, unspentPoints: 0,
      league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false } };
}
export function verifyExpedition(row: ExpeditionTarget, potion = false) {
  const build = buildAt(row.level, row.classId ?? 'duelist', row.weapon);
  const snapshot = { ...expeditionSnapshot(row, build), ...(potion ? { healthPotion: { belowPercent: 40 as const, count: 1 } } : {}) };
  let outcomes = '', timeouts = 0, potionsUsed = 0;
  const encountersReached = [0, 0, 0], encounterWins = [0, 0, 0];
  // Classless proposal rows are a diagnostic, not legal player builds. Use the real engine with the real planner's
  // encounter snapshots and recovery; never substitute a live class or proposal combat implementation.
  const neutral = row.classId === null ? { ...makeFighter({ ...build, classId: 'neutral' as ClassId }, 'expedition', NEUTRAL_RULES), classId: null } : null;
  for (let n = 0; n < row.fights; n++) {
    const seed = seedAt(row, n), plan = planExpedition(snapshot, seed, RULES_V3);
    const logs: BattleLog[] = [];
    if (neutral) {
      const template = monsterFighter({ ...CATALOG_V1.expeditions[row.id as keyof typeof CATALOG_V1.expeditions].enemy, creature: 'dire-wolf' } as Parameters<typeof monsterFighter>[0], RULES_V3);
      let hp = neutral.maxHealth;
      for (let i = 0; i < 3; i++) {
        const log = simulateBattle({ battleId: `${row.id}:${i + 1}`, rulesVersion: 'v3', rules: RULES_V3,
          fighters: [{ id: 'subject', gladiatorId: 'subject', name: 'Subject', snapshot: neutral, startingHealth: hp },
            { id: 'enemy', gladiatorId: null, name: 'Enemy', snapshot: template }] }, `${seed}:encounter:${i + 1}`);
        logs.push(log);
        if (log.winnerId !== 'subject') break;
        hp = Math.min(neutral.maxHealth, log.finalHp[0] + Math.floor(.2 * neutral.maxHealth));
      }
    } else logs.push(...plan.encounters.map(encounter => encounter.battleLog));
    const success = neutral ? logs.length === 3 && logs.every(log => log.winnerId === 'subject') : plan.success;
    outcomes += success ? '1' : '0';
    for (const [i, log] of logs.entries()) {
      encountersReached[i]++; encounterWins[i] += Number(log.winnerId === 'subject');
      timeouts += Number(log.durationMs === RULES_V3.combat.maximumDurationMs);
      potionsUsed += log.events.filter(event => event.kind === 'potion').length;
    }
  }
  return { outcomes, timeouts, encountersReached, encounterWins, potionsUsed, planner: neutral ? 'shipped engine; neutral diagnostic orchestration' : 'planExpedition' };
}

function dungeonInput(row: DungeonTarget) {
  const humans = row.classes.map((classId, seat) => ({ seat: seat as 0 | 1 | 2, kind: 'human' as const, gladiatorId: `party-${seat}`,
    activityId: `activity-${seat}`, name: classId, level: row.level, build: { ...buildAt(row.level, classId, 'sword', row.armor[seat]), stance: row.stances[seat] } }));
  const helpers = hiredRolesFor(row.stances).map((role, index) => ({ seat: (humans.length + index) as 0 | 1 | 2, kind: 'hireling' as const, role }));
  return { kind: 'dungeon' as const, runId: 'verify-dungeon', slotIndex: 1, startsAtMs: RULES_V3.clock.slotMs,
    rulesVersion: 'v3', dungeonId: row.id as Dungeon['id'], seats: [...humans, ...helpers] };
}
export function verifyDungeon(row: DungeonTarget) {
  const input = dungeonInput(row), dungeon = CATALOG_V1.dungeons[input.dungeonId];
  let outcomes = '', freshOutcomes = '', timeouts = 0, freshTimeouts = 0, totalBossDurationMs = 0, totalBossTurns = 0, totalBossAttacks = 0, totalPartyAttacks = 0;
  let xp = 0, money = 0, salvage = 0, gear = 0;
  const memberWins = row.classes.map((_, seat) => ({ seat, entered: [0, 0, 0, 0], won: [0, 0, 0, 0] }));
  const stageFights = [0, 0, 0, 0], roomWins = [0, 0, 0];
  let boss: ReturnType<typeof planDungeonRun>['boss'];
  let freshUnits: SkirmishUnit[] = [];
  for (let n = 0; n < row.fights; n++) {
    const seed = seedAt(row, n), plan = planDungeonRun(input, seed, RULES_V3);
    boss = plan.boss;
    if (n === 0) {
      freshUnits = input.seats.map(seat => seat.kind === 'human'
        ? { id: seat.gladiatorId, gladiatorId: seat.gladiatorId, name: seat.name, side: 0 as const, role: 'gladiator' as const, seat: seat.seat, snapshot: makeFighter(seat.build, 'expedition', RULES_V3) }
        : { id: `hired:${seat.seat}`, gladiatorId: null, name: 'Helper', side: 0 as const, role: 'hireling' as const, seat: seat.seat,
          snapshot: hiredFighter(dungeon, seat.role, RULES_V3, input.seats.filter(seat => seat.kind === 'human').map(seat => seat.build)) });
      freshUnits.push({ id: 'boss', gladiatorId: null, name: dungeon.major.name, side: 1, role: 'major', seat: null,
        snapshot: monsterFighter({ ...dungeon.major, maxHp: boss!.maxHp, damage: boss!.damage, intervalMs: RULES_V3.dungeon.bosses[dungeon.id].intervalMs }, RULES_V3) });
    }
    const major = plan.fights.find(fight => fight.kind === 'major');
    outcomes += major?.won ? '1' : '0';
    for (const fight of plan.fights) {
      stageFights[fight.ordinal - 1]++;
      if (fight.kind === 'room' && fight.won) roomWins[fight.ordinal - 1]++;
      timeouts += Number(fight.log.durationMs === RULES_V3.combat.maximumDurationMs);
    }
    if (major) {
      totalBossDurationMs += major.log.durationMs; totalBossTurns += Math.floor(major.log.durationMs / RULES_V3.dungeon.bosses[dungeon.id].intervalMs);
      for (const event of major.log.events) if (event.kind === 'attack') {
        if (event.attackerId.startsWith('creature:')) totalBossAttacks++; else totalPartyAttacks++;
      }
    }
    for (const [seat, outcome] of plan.outcomes.entries()) {
      for (const ordinal of outcome.entered) memberWins[seat].entered[ordinal - 1]++;
      for (const ordinal of outcome.won) memberWins[seat].won[ordinal - 1]++;
      xp += outcome.rewards.xp; money += outcome.rewards.money;
      // Analytical item expectation on actual paid participation. Do not compare sampled loot to a point expectation.
      const rewards = RULES_V3.dungeon.rewardsById[dungeon.id];
      salvage += Number(outcome.success) * rewards.chest.salvageQuantity;
      gear += Number(outcome.success) * rewards.chest.gearChance + outcome.won.filter(ordinal => ordinal < 4).length * rewards.room.gearChance;
    }
    const fresh = simulateSkirmish({ battleId: 'fresh-boss', rulesVersion: 'v3', rules: RULES_V3, units: freshUnits }, `${seed}:fresh-boss`);
    freshOutcomes += fresh.winnerSide === 0 ? '1' : '0'; freshTimeouts += Number(fresh.durationMs === RULES_V3.combat.maximumDurationMs);
  }
  return { outcomes, freshOutcomes, timeouts, freshTimeouts, memberWins, stageFights, roomWins, boss, totalBossDurationMs, totalBossTurns,
    totalBossAttacks, totalPartyAttacks, payTotals: { xp, money, salvage, gear }, humanRuns: row.fights * row.classes.length };
}

export function sourceHashes(): Record<string, string> {
  const paths = [PROPOSAL, ROUND8, PROPOSAL.replace('.json', '.md'), ROUND8.replace('.json', '.md'), 'AGENTS.md', 'package.json', 'package-lock.json', 'tsconfig.json', 'vitest.config.ts', 'tests/features/balance-verify-v3.test.ts'];
  for (const directory of ['scripts/balance', 'supabase/functions/_shared/domain', 'supabase/functions/_shared/contracts']) {
    for (const entry of readdirSync(resolve(ROOT, directory))) if (entry.endsWith('.ts')) paths.push(`${directory}/${entry}`);
  }
  return Object.fromEntries(paths.sort().map(path => [path, createHash('sha256').update(readFileSync(resolve(ROOT, path))).digest('hex')]));
}

export function verifyDemotion(row: DemotionTarget) {
  const rules = row.minimumBouts === RULES_V3.leagueDemotion.minimumBouts ? RULES_V3
    : { ...RULES_V3, leagueDemotion: { ...RULES_V3.leagueDemotion, minimumBouts: row.minimumBouts } };
  let weakOutcomes = '', peerOutcomes = '', protectedDemoted = 0, totalDemoted = 0;
  for (let n = 0; n < row.seasons; n++) {
    const records: SeasonRecord[] = Array.from({ length: 101 }, (_, player) => {
      const random = seededRandom(`sim-demotion-B${row.humanBouts}-season-${n}-player-${player}`);
      let humanWins = 0;
      for (let bout = 0; bout < row.humanBouts; bout++) humanWins += Number(random() < (player < 10 ? .3 : .5));
      return { id: `player-${player}`, league: 'gold', humanWins, humanBouts: row.humanBouts, promotedInSeason: player === 100 ? 4 : null };
    });
    const dropped = new Set(seasonDemotions(records, 5, rules));
    weakOutcomes += dropped.has('player-0') ? '1' : '0'; peerOutcomes += dropped.has('player-10') ? '1' : '0';
    protectedDemoted += Number(dropped.has('player-100')); totalDemoted += dropped.size;
  }
  return { weakOutcomes, peerOutcomes, protectedDemoted, meanDemoted: totalDemoted / row.seasons,
    minimumBouts: rules.leagueDemotion.minimumBouts,
    classification: row.minimumBouts === RULES_V3.leagueDemotion.minimumBouts ? 'shipped-rule' as const : DIAGNOSTIC };
}

export function informationalRows(row: DuelTarget, fights = row.fights) {
  const base = rebuildBuild(row.subject), opponent = rebuildFighter(row.opponent, row.context);
  return (['baseline', 'one-health-potion', 'forge-plus-3'] as const).map(kind => {
    const weapon = base.equipment.weapon!;
    const build = kind === 'forge-plus-3' ? { ...base, equipment: { ...base.equipment, weapon: { ...weapon, upgrade: 3 as const } } } : base;
    const built = makeFighter(build, row.context, row.subject.classId === null ? NEUTRAL_RULES : RULES_V3);
    const fighter = { ...built, classId: row.subject.classId };
    const potion = kind === 'one-health-potion' ? participantPotion(fighter, { count: 1, belowPercent: 40 }, 1, RULES_V3) : undefined;
    let outcomes = '', potionsUsed = 0, timeouts = 0;
    for (let n = 0; n < fights; n++) {
      const subject = { id: 'subject', gladiatorId: 'subject', name: 'Subject', snapshot: fighter, ...(potion ? { potion } : {}) };
      const other = { id: 'opponent', gladiatorId: 'opponent', name: 'Opponent', snapshot: opponent };
      const log = simulateBattle({ battleId: `information-${kind}`, rulesVersion: 'v3', rules: RULES_V3,
        fighters: n % 2 ? [other, subject] : [subject, other] }, seedAt(row, n));
      outcomes += log.winnerId === 'subject' ? '1' : '0'; potionsUsed += log.events.filter(event => event.kind === 'potion').length;
      timeouts += Number(log.durationMs === RULES_V3.combat.maximumDurationMs);
    }
    return { kind, referenceRow: row.id, context: row.context, level: row.level, fights, wins: wins(outcomes), winRate: wins(outcomes) / fights,
      outcomes, firstSeed: row.firstSeed, lastSeed: seedAt(row, fights - 1), potionsCarried: kind === 'one-health-potion' ? 1 : 0,
      belowPercent: potion?.belowPercent ?? null, heal: potion?.heal ?? 0, potionsUsed, upgrade: kind === 'forge-plus-3' ? 3 : 0,
      catalogId: weapon.catalogId, weaponDamage: fighter.weaponDamage, baseDamage: fighter.baseDamage, maxHealth: fighter.maxHealth, timeouts,
      interpretation: 'Informational only; no acceptance band' };
  });
}

type Failure = { name: string; row: string; metric: string; expected: unknown; actual: unknown; cause: string };
type Check = { row: string; section: string; metric: string; matched: boolean };
const wins = (outcomes: string) => [...outcomes].filter(value => value === '1').length;
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
export function outcomeDifference(expected: string, actual: string) {
  const indices = Array.from({ length: Math.max(expected.length, actual.length) }, (_, n) => n).filter(n => expected[n] !== actual[n]);
  return { expected: { wins: wins(expected), samples: expected.length, sha256: sha(expected) },
    actual: { wins: wins(actual), samples: actual.length, sha256: sha(actual) }, differentSamples: indices.length, firstDifferentSample: indices[0] ?? null };
}
type Task = { kind: 'duel'; index: number; row: DuelTarget } | { kind: 'expedition'; index: number; row: ExpeditionTarget }
  | { kind: 'dungeon'; index: number; row: DungeonTarget } | { kind: 'demotion'; index: number; row: DemotionTarget };
type Actual = ReturnType<typeof verifyDuel> | ReturnType<typeof verifyExpedition> | ReturnType<typeof verifyDungeon> | ReturnType<typeof verifyDemotion>;
type Sample = { task: Task; actual?: Actual; error?: string };
function runTask(task: Task): Sample {
  try {
    const actual = task.kind === 'duel' ? verifyDuel(task.row) : task.kind === 'expedition' ? verifyExpedition(task.row)
      : task.kind === 'dungeon' ? verifyDungeon(task.row) : verifyDemotion(task.row);
    return { task, actual };
  } catch (error) { return { task, error: error instanceof Error ? error.stack : String(error) }; }
}

function analyze(proposal: Proposal, samples: Sample[], hashes: Record<string, string>, info: ReturnType<typeof informationalRows>) {
  const failures: Failure[] = [], checks: Check[] = [];
  const rowClassifications = new Map<string, Classification>();
  const check = (row: string, section: string, metric: string, expected: unknown, actual: unknown, cause: string, tolerance = 0) => {
    const matched = tolerance && typeof expected === 'number' && typeof actual === 'number'
      ? Math.abs(expected - actual) <= tolerance : isDeepStrictEqual(expected, actual);
    checks.push({ row, section, metric, matched: Boolean(matched) });
    if (!matched) failures.push({ name: `${row}/${metric}`, row, metric, expected, actual, cause });
  };
  const compareOutcomes = (row: string, section: string, metric: string, expected: string, actual: string, cause: string) => {
    const difference = outcomeDifference(expected, actual);
    check(row, section, metric, expected, actual, cause);
    if (difference.differentSamples) Object.assign(failures.at(-1)!, { expected: difference.expected, actual: { ...difference.actual,
      differentSamples: difference.differentSamples, firstDifferentSample: difference.firstDifferentSample } });
  };
  const duelResults = new Map<string, ReturnType<typeof verifyDuel>>();
  let outcomeRows = 0, matchedOutcomeRows = 0, totalTimeouts = 0;
  const rows = samples.map(({ task, actual, error }) => {
    const id = task.kind === 'demotion' ? `demotion/B${task.row.humanBouts}` : `${task.row.section}/${task.row.firstSeed.slice(0, -2)}`;
    const section = task.kind === 'demotion' ? 'demotion' : task.row.section;
    const classification = task.kind === 'duel' ? duelClassification(task.row)
      : task.kind === 'demotion' && task.row.minimumBouts !== RULES_V3.leagueDemotion.minimumBouts ? DIAGNOSTIC : 'shipped-rule';
    rowClassifications.set(id, classification);
    if (error || !actual) { check(id, section, 'execution', 'completed', error, 'Shipped planner rejected the reconstructed input; inspect retained error.'); return { id, section, classification, error }; }
    if (task.kind !== 'demotion' && 'outcomes' in actual) {
      outcomeRows++; matchedOutcomeRows += Number(actual.outcomes === task.row.outcomes);
      const cause = task.kind === 'duel' && task.row.control.criticalPrecision !== undefined
        && task.row.control.criticalPrecision !== task.row.subject.attributes.precision
        ? 'Proposal chance-only construction differs: the fighter criticalChance must change while Balanced accuracy, health, timing and critical damage remain unchanged.'
        : 'Shipped snapshot, RNG order, combat, recovery or planner differs from the target; inspect first differing seed and stored snapshots.';
      compareOutcomes(id, section, 'outcomes', task.row.outcomes, actual.outcomes, cause);
      totalTimeouts += 'timeouts' in actual ? actual.timeouts : 0;
      check(id, section, 'timeouts', 0, 'timeouts' in actual ? actual.timeouts : null, 'Fight hit the shipped maximum duration.');
      if (task.kind === 'duel' && 'attackTotals' in actual) {
        duelResults.set(`${task.row.section}/${task.row.id}`, actual);
        for (const metric of ['attackTotals', 'opponentAttackTotals', 'attackCountSquares', 'totalDurationMs'] as const)
          check(id, section, metric, task.row[metric], actual[metric], cause);
        for (const metric of ['subject', 'opponent'] as const) {
          // Retained version and the newly mandatory zero hit bonus are intentional snapshot-shape changes.
          const { rulesVersion: _version, arenaHitBonus = 0, ...target } = task.row[metric];
          const { rulesVersion: _actualVersion, arenaHitBonus: actualBonus, criticalChance: _diagnosticChance, ...rebuilt } = actual[metric] as FighterSnapshot & { criticalChance?: number };
          check(id, section, `${metric}Snapshot`, { ...target, arenaHitBonus }, { ...rebuilt, arenaHitBonus: actualBonus }, 'Build reconstruction or shipped v3 stat derivation differs.');
        }
        if (classification === DIAGNOSTIC) {
          check(id, section, 'criticalChance', criticalProbability(task.row.control.criticalPrecision!, RULES_V3),
            (actual.subject as DiagnosticFighter).criticalChance, 'The proposal critical-chance input was not applied.');
          check(id, section, 'opponentCriticalChance', criticalProbability(task.row.opponent.attributes.precision, RULES_V3),
            (actual.opponent as DiagnosticFighter).criticalChance, 'The chance-only control leaked into the opponent.');
        }
      }
      if (task.kind === 'expedition' && 'encountersReached' in actual) {
        for (const metric of ['encountersReached', 'encounterWins'] as const) check(id, section, metric, task.row[metric], actual[metric], cause);
      }
      if (task.kind === 'dungeon' && 'freshOutcomes' in actual) {
        compareOutcomes(id, section, 'freshOutcomes', task.row.freshOutcomes, actual.freshOutcomes, cause);
        totalTimeouts += actual.freshTimeouts;
        check(id, section, 'freshTimeouts', 0, actual.freshTimeouts, 'Fresh boss fight timed out.');
        for (const metric of ['memberWins', 'stageFights', 'roomWins', 'totalBossDurationMs', 'totalBossTurns', 'totalBossAttacks', 'totalPartyAttacks'] as const)
          check(id, section, metric, task.row[metric], actual[metric], cause);
        check(id, section, 'boss', { ...task.row.boss, entryArmor: task.row.entryArmorValues, averageArmor: task.row.averageBossArmor }, actual.boss,
          'Frozen entry armor, helper recipe or shipped boss curve differs from Round 10.');
      }
    } else if (task.kind === 'demotion' && 'weakOutcomes' in actual) {
      const cause = 'The proposal minimum-bouts rule copy or shipped eligibility, protection, exact rate ordering or cutoff ties differ.';
      for (const metric of ['weakOutcomes', 'peerOutcomes'] as const) compareOutcomes(id, section, metric, task.row[metric], actual[metric], cause);
      for (const metric of ['protectedDemoted', 'meanDemoted'] as const) check(id, section, metric, task.row[metric], actual[metric], cause);
    }
    return { id, section, classification, targetRound: task.kind === 'demotion' ? 'Round 1 (minimum-bouts sensitivity)' : task.row.round,
      firstSeed: task.kind === 'demotion' ? `sim-demotion-B${task.row.humanBouts}-season-0-player-0` : task.row.firstSeed,
      lastSeed: task.kind === 'demotion' ? `sim-demotion-B${task.row.humanBouts}-season-${task.row.seasons - 1}-player-100` : task.row.lastSeed,
      samples: task.kind === 'demotion' ? task.row.seasons : task.row.fights,
      expectedOutcomes: task.kind === 'demotion' ? { weak: task.row.weakOutcomes, peer: task.row.peerOutcomes } : task.row.outcomes,
      ...(task.kind === 'dungeon' ? { expectedFreshOutcomes: task.row.freshOutcomes } : {}), ...actual };
  });
  const d3 = proposal.evenings.map(evening => {
    const results = evening.bouts.map(bout => duelResults.get(`evenings/${bout.id}`)!);
    let renown = 0, absoluteRating = 0;
    for (let n = 0; n < evening.evenings; n++) {
      renown += results.reduce((sum, row) => sum + row.settlements[n].renown, 0);
      absoluteRating += Math.abs(results.reduce((sum, row) => sum + row.settlements[n].ratingDelta, 0));
    }
    const actualRenown = renown / evening.evenings, actualRating = absoluteRating / evening.evenings;
    check(`evening/L${evening.level}`, 'evening-renown', 'meanRenown', evening.meanEveningRenown, actualRenown, 'Renown or combat outcomes differ.');
    return { level: evening.level, evenings: evening.evenings, proposalRenown: evening.meanEveningRenown, v3Renown: actualRenown,
      proposalMeanAbsoluteRating: evening.meanEveningAbsoluteRating, v3MeanAbsoluteRating: actualRating,
      difference: actualRating - evening.meanEveningAbsoluteRating, interpretation: 'D3: report only. Frozen pre-evening ratings, K 12, sum changes then clamp.' };
  });
  const swing = proposal.swingRows.map(target => {
    const actual = duelResults.get(`arenaMatrix/${target.matchup}`)!;
    const old = proposal.arenaMatrix.find(row => row.candidate === 'today' && row.id === target.matchup)!;
    const current = target.side === 0 ? actual.attackTotals : actual.opponentAttackTotals, previous = target.side === 0 ? old.attackTotals : old.opponentAttackTotals;
    const n = old.fights, oldMean = previous.attacks / n, newMean = current.attacks / n;
    const oldSe = Math.sqrt(Math.max(0, old.attackCountSquares[target.side] - n * oldMean ** 2) / (n - 1) / n);
    const newSe = Math.sqrt(Math.max(0, actual.attackCountSquares[target.side] - n * newMean ** 2) / (n - 1) / n);
    const ratio = newMean / oldMean, low95 = Math.max(0, newMean - 2.25 * newSe) / (oldMean + 2.25 * oldSe), high95 = (newMean + 2.25 * newSe) / (oldMean - 2.25 * oldSe);
    const id = `swing/${target.matchup}/side-${target.side}`;
    for (const metric of ['ratio', 'low95', 'high95'] as const) check(id, 'swing', metric, target[metric], { ratio, low95, high95 }[metric], 'Shipped attack counts differ from the proposal; baseline counts are the recorded v2 control.');
    return { id, ratio, low95, high95 };
  });
  const leagueProfiles = proposal.leagueProfiles.map(profile => {
    const build = buildAt(profile.level), commonItems = Object.values(build.equipment).filter(item => item !== null);
    const renown = { ...build, equipment: { ...build.equipment, weapon: item(`sword:${profile.level >= 10 ? 10 : profile.level >= 5 ? 5 : 1}:renown`, 'weapon') } };
    const tier = profile.level >= 10 ? 10 : profile.level >= 5 ? 5 : 1;
    const commonHistory = historicalGearScore(commonItems, 0), renownHistory = historicalGearScore(Object.values(renown.equipment).filter(item => item !== null), 0);
    const shopHistory = historicalGearScore(Object.values(CATALOG_V1.items).filter(item => item.tier <= tier && item.moneyPrice !== null).map(entry => item(entry.id, entry.slot)), 0);
    const index = (history: number) => RULES_V3.leagues.levelWeight * profile.level + Math.floor(profile.points / RULES_V3.leagues.earnedPointsDivisor) + Math.floor(history / RULES_V3.leagues.historicalGearDivisor);
    const common = index(commonHistory), renownIndex = index(renownHistory), fullRenown = index(historicalGearScore(commonItems.map(piece => item(piece.catalogId.replace(':common', ':renown'), CATALOG_V1.items[piece.catalogId].slot)), 0));
    const neutralFighter = (b: BuildSnapshot) => ({ ...makeFighter({ ...b, classId: 'neutral' as ClassId }, 'arena', NEUTRAL_RULES), classId: null });
    const actual = { commonHistory, renownHistory, shopHistory, common, renown: renownIndex, fullRenown, bestShop: index(shopHistory),
      proposedMatchStrength: estimateArenaStrength(neutralFighter(build)), proposedRenownMatchStrength: estimateArenaStrength(neutralFighter(renown)) };
    for (const key of Object.keys(actual) as (keyof typeof actual)[]) check(`league/L${profile.level}`, 'leagues', key, profile[key], actual[key], 'Historical scoring or v3 strength estimate differs.');
    // Option A is selected; commonLeague/renownLeague in the old profile describe rejected Option B.
    const population = (proposal as unknown as { population: { options: { option: string; transitions: { level: number; proposed: string }[] }[] } }).population;
    const targetLeague = population.options.find(option => option.option === 'A')!.transitions.find(row => row.level === profile.level)!.proposed;
    const league = leagueFor(profile.level, profile.points, commonHistory, RULES_V3);
    check(`league/L${profile.level}`, 'leagues', 'OptionA', targetLeague, league, 'League threshold differs from approved Option A.');
    return { level: profile.level, ...actual, league };
  });
  const bossShapes = proposal.round10.results.map(result => {
    const dungeon = CATALOG_V1.dungeons[result.dungeon], recipe = RULES_V3.dungeon.bosses[result.dungeon];
    const boss = monsterFighter({ ...dungeon.major, damage: recipe.damage, intervalMs: recipe.intervalMs }, RULES_V3);
    const shapeRows = (['berserker', 'guardian', 'duelist'] as const).flatMap(classId => (['balanced', 'offensive', 'defensive'] as const).map(stance => {
      const fighter = makeFighter({ ...buildAt(dungeon.requiredLevel, classId), stance }, 'expedition', RULES_V3);
      const critical = roundedDamage(boss, { ...fighter, armor: 0 }, RULES_V3, true);
      return { classId, stance, health: fighter.maxHealth, critical, fraction: critical / fighter.maxHealth };
    }));
    const maximumFraction = Math.max(...shapeRows.map(row => row.fraction));
    check(`boss-shape/${dungeon.id}`, 'boss-shape', 'maximumFraction', result.shape.maximumFraction, maximumFraction, 'Boss pre-armor critical or entry HP differs from Round 10.');
    check(`boss-shape/${dungeon.id}`, 'boss-shape', 'atMost30Percent', true, maximumFraction <= .3, 'Boss pre-armor hit exceeds 30% of entry health.');
    check(`boss-shape/${dungeon.id}`, 'boss-shape', 'recipe', (proposal.round10.copyNumbers.dungeons[dungeon.id] as { boss: unknown }).boss, recipe, 'Shipped boss recipe differs from approved Round 10.');
    return { dungeon: dungeon.id, maximumFraction, rows: shapeRows };
  });
  for (const [league, expected] of Object.entries(proposal.candidates.prizes)) {
    const key = league as keyof typeof RULES_V3.seasons.placementsByLeague;
    check(`prizes/${league}`, 'prizes', 'placements', expected,
      { season: RULES_V3.seasons.placementsByLeague[key], tournament: RULES_V3.tournament.placementsByLeague[key] },
      'Shipped placement prizes differ from the proposal; Platinum and Diamond must inherit Gold.');
  }
  const optionA = (proposal as unknown as { population: { options: { option: string; thresholds: Record<string, number> }[] } }).population.options.find(option => option.option === 'A')!;
  for (const [league, expected] of Object.entries(optionA.thresholds)) {
    check(`league-threshold/${league}`, 'leagues', 'threshold', expected,
      league === 'bronze' ? 0 : RULES_V3.leagues[league as 'silver' | 'gold' | 'platinum' | 'diamond' | 'champion'], 'Shipped threshold differs from selected Option A.');
  }
  const rewards = proposal.round10.results.map(result => {
    const dungeonSamples = samples.filter(sample => sample.task.kind === 'dungeon' && sample.task.row.id === result.dungeon);
    const totals = { xp: 0, money: 0, salvage: 0, gear: 0 }; let humanRuns = 0, roomWins = 0, bossWins = 0;
    for (const sample of dungeonSamples) if (sample.actual && 'payTotals' in sample.actual) {
      const actual = sample.actual;
      humanRuns += actual.humanRuns;
      for (const member of actual.memberWins) { roomWins += member.won.slice(0, 3).reduce((a, b) => a + b, 0); bossWins += member.won[3]; }
      for (const key of ['xp', 'money', 'salvage'] as const) totals[key] += actual.payTotals[key];
    }
    const rule = RULES_V3.dungeon.rewardsById[result.dungeon];
    const pay = { xp: totals.xp / humanRuns, money: totals.money / humanRuns, salvage: totals.salvage / humanRuns,
      gear: bossWins / humanRuns * rule.chest.gearChance + roomWins / humanRuns * rule.room.gearChance };
    const expected = proposal.round11.results.find(row => row.dungeon === result.dungeon)!.fit.after;
    for (const key of ['xp', 'money', 'salvage', 'gear'] as const) check(`reward/${result.dungeon}`, 'rewards', key, expected[key], pay[key], 'Actual human participation or shipped payout differs from Round 10/11.', 1e-12);
    check(`reward/${result.dungeon}`, 'rewards', 'fixedBossReward', proposal.round10.copyNumbers.rewards[result.dungeon],
      { major: rule.major, chest: { salvageQuantity: rule.chest.salvageQuantity, gearChance: rule.chest.gearChance } }, 'Shipped boss rewards differ from legacy ROUND8_REWARDS (final Round 10 values).');
    check(`reward/${result.dungeon}`, 'rewards', 'roomGearChance', proposal.round11.copyNumbers.roomGearChance[result.dungeon], rule.room.gearChance, 'Shipped chance differs from Round 11.');
    return { dungeon: result.dungeon, humanRuns, roomWins, bossWins, expected, actual: pay, roomGearChance: rule.room.gearChance };
  });
  const uniqueRows = [...new Set(checks.map(check => check.row))], mismatchedRows = new Set(failures.map(failure => failure.row));
  const sectionCounts = [...new Set(checks.map(check => check.section))].map(section => {
    const rows = [...new Set(checks.filter(check => check.section === section).map(check => check.row))];
    return { section, rows: rows.length, matched: rows.filter(row => !mismatchedRows.has(row)).length, mismatched: rows.filter(row => mismatchedRows.has(row)).length };
  });
  const classificationCounts = (['shipped-rule', DIAGNOSTIC] as const).map(classification => {
    const sampled = rows.filter(row => row.classification === classification);
    const checked = uniqueRows.filter(row => (rowClassifications.get(row) ?? 'shipped-rule') === classification);
    return { classification, sampledRows: sampled.length, matchedSampledRows: sampled.filter(row => !mismatchedRows.has(row.id)).length,
      mismatchedSampledRows: sampled.filter(row => mismatchedRows.has(row.id)).length, checkedRows: checked.length,
      matchedRows: checked.filter(row => !mismatchedRows.has(row)).length, mismatchedRows: checked.filter(row => mismatchedRows.has(row)).length };
  });
  return { title: 'Cloudiator 2.0: shipped v3 balance verification', baseCommit: BASE_COMMIT, rulesVersion: 'v3', sourceHashes: hashes,
    method: { mainRows: 'No potions; upgrade absent (zero). Proposal labels, seeds and alternating duel order; humans first in expeditions; frozen entry dungeon builds.',
      roundSelection: 'Round 7 final non-dungeon proposal; Round 10 fights/helpers/boss shape; legacy ROUND8_REWARDS final fixed boss pay; Round 11 room gear.',
      historicalControls: 'Today/v2 rows are recorded comparison controls, not v3 targets. Matrix aliases (twoHanded/axe/axeSword/spearBow) share sampled arenaMatrix rows. Earlier rejected dungeon recipes are superseded by all 729 Round 10 cells.',
      earlierSections: 'Critical-only Round 1 uses unchanged PvE sword bases. Diagnostic proposal constructions are reproduced on the shipped engine, not compared to the unmodified policy.',
      diagnostics: '12 chance-only controls (including three zero-extra anchors) plus the B30/B90 minimum-bouts alternatives: 14 diagnostic rows. B60 uses the shipped rules. All other sampled and derived rows are classified shipped-rule.',
      criticalChanceAdapter: 'Real v3 Balanced snapshots carry an offline criticalChance field computed by criticalProbability(control Precision, RULES_V3). A per-fighter Precision read selects that field without changing numeric Precision; a copied critical-chance rule projects the selected probability with zero extra Precision contribution. simulateBattle, hit chance, critical damage, health, timing, draw order and damage rounding are unchanged. No game source or retained constant is modified.',
      demotionAlternatives: 'seasonDemotions receives RULES_V3 with only leagueDemotion.minimumBouts copied to the proposal alternative (30 or 90). The shipped retained value remains 60.',
      classlessExpeditions: '36 live-class rows use planExpedition. 12 classless diagnostics use neutral makeFighter + shipped simulateBattle, with the planner recovery/order. requireRetained and deriveStats reject a neutral class in planExpedition; no domain files changed.',
      rewardExpectation: 'Actual planner XP/gold and paid human participation; exact expected gear count, not sampled loot. Equality tolerance 1e-12 for reward means only.',
      d3: 'Real arenaOutcomes on every sampled evening log; rating frozen at 1000 for both sides, summed changes. Rating is informational.' },
    counts: { sampledRows: samples.length, outcomeRows, matchedOutcomeRows, mismatchedOutcomeRows: outcomeRows - matchedOutcomeRows,
      checkedRows: uniqueRows.length, matchedRows: uniqueRows.length - mismatchedRows.size, mismatchedRows: mismatchedRows.size,
      checks: checks.length, matchedChecks: checks.filter(check => check.matched).length, failedChecks: failures.length, totalTimeouts },
    classificationCounts, sectionCounts, failures, d3, informational: info, bossShapes, rewards, leagueProfiles, swing, rows };
}

function markdown(report: ReturnType<typeof analyze>) {
  const c = report.counts;
  const lines = ['# Cloudiator 2.0 — shipped v3 balance verification', '', `Base commit: \`${BASE_COMMIT}\`. Client-only, offline. No shipped game code changed.`, '',
    `Status: **${report.failures.length ? 'NAMED FAILURES — review required' : 'PASS'}**. ${c.sampledRows} sampled rows; ${c.outcomeRows} combat outcome rows: ${c.matchedOutcomeRows} matched, ${c.mismatchedOutcomeRows} mismatched.`,
    `${c.checkedRows} distinct checked rows: ${c.matchedRows} matched, ${c.mismatchedRows} mismatched; ${c.matchedChecks}/${c.checks} checks matched. Zero-duration-limit requirement: ${c.totalTimeouts} timeouts.`, '',
    '| Classification | Sampled rows | Matched | Mismatched | All checked rows | Matched | Mismatched |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.classificationCounts.map(row => `| ${row.classification} | ${row.sampledRows} | ${row.matchedSampledRows} | ${row.mismatchedSampledRows} | ${row.checkedRows} | ${row.matchedRows} | ${row.mismatchedRows} |`), '',
    '| Section | Rows | Matched | Mismatched |', '| --- | ---: | ---: | ---: |', ...report.sectionCounts.map(row => `| ${row.section} | ${row.rows} | ${row.matched} | ${row.mismatched} |`), '',
    '## Targets and method', '', ...Object.entries(report.method).map(([key, value]) => `- **${key}:** ${value}`), '',
    'The 729 Round 10 cells also compare every fresh-boss outcome string, per-human entered/won counters, frozen boss/armor, room wins, durations, turns and attack totals. Swing retention is rebuilt from v3 attack counts against the recorded v2 controls. League checks use Option A; rejected Option B labels are not release targets.', '',
    '## Named failures', '',
    ...(report.failures.length ? report.failures.map(failure => `- **${failure.name}** — expected \`${JSON.stringify(failure.expected)}\`; actual \`${JSON.stringify(failure.actual)}\`. Cause: ${failure.cause}`) : ['None.']), '',
    'Full expected/actual outcome strings and first differing sample indices are in the JSON. For sample n, replace the last 0 in the row’s firstSeed with n.', '',
    '## D3 — evening renown and rating', '',
    '| Level | Evenings | Proposal renown | v3 renown | Proposal mean absolute rating move | v3 frozen rating move | Difference |',
    '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.d3.map(row => `| ${row.level} | ${row.evenings} | ${row.proposalRenown} | ${row.v3Renown} | ${row.proposalMeanAbsoluteRating} | ${row.v3MeanAbsoluteRating} | ${row.difference} |`), '',
    'Ratings are reported, without an acceptance band, under Global Constraints D3. Renown equality is required.', '',
    '## Potion and forge information', '',
    'Same L10 neutral Sword mirror, seeds and side order. One health potion carried for the bout, threshold 40%, heal 40% of maximum HP rounded by the shipped potion helper. Forge upgrades the catalog instance to +3 through the shipped forge/weapon builder. No acceptance band.', '',
    '| Row | Wins / fights | Win rate | Weapon damage | Base damage | Potions used | Heal |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.informational.map(row => `| ${row.kind} | ${row.wins}/${row.fights} | ${(100 * row.winRate).toFixed(2)}% | ${row.weaponDamage} | ${row.baseDamage} | ${row.potionsUsed} | ${row.heal} |`), '',
    '## Boss shape and rewards', '', '| Dungeon | Maximum pre-armor hit / entry HP | Limit |', '| --- | ---: | ---: |',
    ...report.bossShapes.map(row => `| ${row.dungeon} | ${(100 * row.maximumFraction).toFixed(6)}% | 30% |`), '',
    '| Dungeon | Human-runs | XP | Gold | Salvage | Expected gear | Room gear chance |', '| --- | ---: | ---: | ---: | ---: | ---: | ---: |',
    ...report.rewards.map(row => `| ${row.dungeon} | ${row.humanRuns} | ${row.actual.xp} | ${row.actual.money} | ${row.actual.salvage} | ${row.actual.gear} | ${row.roomGearChance} |`), '',
    '## Provenance and limits', '',
    'The verifier writes source-manifest.json before dispatching the first sample and checks the hashes again before reporting. Evidence includes the saved verifier/test sources, row checkpoints, logs and all sampled outcomes. Baseline rows are the recorded proposal controls, not a new v2 run. No population forecast or new IID confidence claim is made.', '',
    'The classless expedition orchestration is an explicit limitation: the shipped retained planner cannot consume neutral builds. These rows exercise the real fighter and battle engine under the shipped combat rules; live-class rows exercise the full planner. The separately labelled chance-only and demotion constructions reproduce the proposal diagnostics and do not change the rules the game ships.', '',
    'Validation results are recorded in codex-evidence/balance-t18/checks.json and the accompanying logs. Evidence is local and must not be committed. The controller reruns sandbox-denied fixtures natively. No commit, install, network, Docker, database, Supabase CLI or production action was performed.', '',
    '## SHA-256 before sampling', '', '| Source | SHA-256 |', '| --- | --- |', ...Object.entries(report.sourceHashes).map(([path, hash]) => `| ${path} | \`${hash}\` |`), ''];
  return lines.join('\n');
}

async function main() {
  const args = process.argv.slice(2), outAt = args.indexOf('--out');
  if (outAt < 0 || !args[outAt + 1]) throw new Error('Usage: node scripts/balance/verify-v3.ts --out <workspace evidence directory> [--workers 4]');
  const out = resolve(ROOT, args[outAt + 1]), within = relative(ROOT, out);
  if (!within || within.startsWith('..') || resolve(out) === ROOT) throw new Error('Evidence must be inside this worktree');
  mkdirSync(out, { recursive: true });
  const checkpoint = resolve(out, 'samples.jsonl');
  if (existsSync(checkpoint) || existsSync(resolve(out, 'source-manifest.json'))) throw new Error('Use a fresh --out directory; preserve prior evidence.');
  const hashes = sourceHashes();
  const head = execFileSync('git', ['-c', `safe.directory=${ROOT.replaceAll('\\', '/')}`, 'rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8', windowsHide: true }).trim();
  if (head !== BASE_COMMIT) throw new Error(`Expected base ${BASE_COMMIT}; got ${head}`);
  writeFileSync(resolve(out, 'source-manifest.json'), JSON.stringify({ baseCommit: head, node: process.version, capturedAt: new Date().toISOString(), sourceHashes: hashes }, null, 2) + '\n');
  for (const [path] of Object.entries(hashes)) {
    const target = resolve(out, 'sampled-source', `${path}.source`); mkdirSync(resolve(target, '..'), { recursive: true }); writeFileSync(target, readFileSync(resolve(ROOT, path)));
  }
  const proposal = JSON.parse(readFileSync(resolve(ROOT, PROPOSAL), 'utf8')) as Proposal;
  // Read and retain the separate Round 8 record, even though its superseded helper cells are not release targets.
  JSON.parse(readFileSync(resolve(ROOT, ROUND8), 'utf8'));
  const targets = loadTargets(proposal);
  const tasks: Task[] = [
    ...targets.duels.map((row, index) => ({ kind: 'duel' as const, row, index })),
    ...targets.expeditions.map((row, index) => ({ kind: 'expedition' as const, row, index })),
    ...targets.dungeons.map((row, index) => ({ kind: 'dungeon' as const, row, index })),
    ...proposal.demotion.map((row, index) => ({ kind: 'demotion' as const, row, index })),
  ];
  const workersAt = args.indexOf('--workers'), count = workersAt < 0 ? 4 : Number(args[workersAt + 1]);
  if (!Number.isSafeInteger(count) || count < 1 || count > 8) throw new Error('Use 1–8 workers');
  const samples: Sample[] = []; let next = 0;
  console.log(`Source manifest saved before sampling. ${tasks.length} rows, ${count} workers.`);
  await Promise.all(Array.from({ length: count }, () => new Promise<void>((done, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { verifyV3: true } });
    const dispatch = () => {
      if (next === tasks.length) { void worker.terminate().then(() => done(), reject); return; }
      worker.postMessage(tasks[next++]);
    };
    worker.on('error', reject);
    worker.on('message', (sample: Sample) => {
      samples.push(sample); appendFileSync(checkpoint, JSON.stringify(sample) + '\n');
      if (samples.length % 10 === 0 || samples.length === tasks.length) console.log(`${samples.length}/${tasks.length} rows completed (${sample.task.kind}).`);
      dispatch();
    });
    dispatch();
  })));
  samples.sort((a, b) => tasks.findIndex(task => task.kind === a.task.kind && task.index === a.task.index) - tasks.findIndex(task => task.kind === b.task.kind && task.index === b.task.index));
  const info = informationalRows(targets.duels.find(row => row.section === 'evenings' && row.level === 10)!);
  if (!isDeepStrictEqual(hashes, sourceHashes())) throw new Error('Source changed while sampling; retain this evidence and rerun a frozen revision.');
  const report = analyze(proposal, samples, hashes, info);
  const json = JSON.stringify(report, null, 2) + '\n', md = markdown(report);
  for (const directory of [out, resolve(ROOT, 'docs/balance')]) {
    writeFileSync(resolve(directory, '2026-11-17-v3-verification.json'), json);
    writeFileSync(resolve(directory, '2026-11-17-v3-verification.md'), md);
  }
  console.log(JSON.stringify({ counts: report.counts, d3: report.d3, informational: info.map(({ outcomes: _outcomes, ...row }) => row), failureNames: report.failures.map(failure => failure.name) }, null, 2));
  process.exitCode = report.failures.length ? 1 : 0;
}

if (!isMainThread && workerData?.verifyV3) parentPort!.on('message', (task: Task) => parentPort!.postMessage(runTask(task)));
else if (isMainThread && process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
