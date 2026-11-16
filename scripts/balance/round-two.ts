// Round 2 scenario helpers. All candidates and population models stay inside the offline harness.
import { resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { leagueFor } from '../../supabase/functions/_shared/domain/arena.ts';
import { historicalGearScore } from '../../supabase/functions/_shared/domain/inventory.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import type { ClassId, Stance } from '../../supabase/functions/_shared/domain/types.ts';
import { pointsAt, wilson } from './sims.ts';
import { prepareDuel } from './proposal-combat.ts';
import { BOSS_OVERRIDES, LEAGUE_THRESHOLDS, PARTY_CLASSES, leagueIndex, leagueProfiles, measureDuel, policyFor,
  simItem, simulationFighter, type Candidate, type Measurement, type ProposalLeague, type Tier, type Weapon } from './proposal.ts';

export function parseProposalOptions(args: readonly string[], root: string) {
  let outputDirectory = resolve(root, 'docs', 'balance'), help = false;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--help' || arg === '-h') help = true;
    else if (arg === '--out') {
      const value = args[++index];
      if (!value || value.startsWith('--')) throw new RangeError('--out requires a directory');
      outputDirectory = resolve(root, value);
    } else throw new RangeError(`Unknown argument ${arg}`);
  }
  return { outputDirectory, help };
}

export type ClassMatchup = Measurement & { weapon: Weapon; opponentWeapon: Weapon; subjectClass: ClassId; opponentClass: ClassId; stance: Stance };
export function classMatrix(level: number, weapon: Weapon, opponentWeapon: Weapon, candidate: Candidate, fights = 2000,
  stance: Stance = 'balanced', scenario = 'r2-weapons'): ClassMatchup[] {
  return PARTY_CLASSES.flatMap(subjectClass => PARTY_CLASSES.map(opponentClass => ({
    ...measureDuel(`${weapon}-${subjectClass}-vs-${opponentWeapon}-${opponentClass}-L${level}-${stance}`, level, candidate,
      simulationFighter(level, candidate, { weapon, classId: subjectClass, stance }),
      simulationFighter(level, candidate, { weapon: opponentWeapon, classId: opponentClass, stance }), fights, scenario),
    weapon, opponentWeapon, subjectClass, opponentClass, stance,
  })));
}

export function matrixSummary(rows: readonly ClassMatchup[]) {
  if (rows.length !== 9 && rows.length !== 18) throw new RangeError('Use nine pairs per weapon, up to two weapons');
  const ordered = [...rows].sort((a, b) => a.wins - b.wins || a.id.localeCompare(b.id));
  const middle = Math.floor(rows.length / 2);
  const median = (values: number[]) => {
    const sorted = values.sort((a, b) => a - b);
    return rows.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  // z=3 gives 99.73% component intervals. Bonferroni over at most 18 pairs gives a conservative 95% median envelope.
  const bounds = rows.map(row => wilson(row.wins, row.fights, 3));
  return { level: rows[0].level, weapon: [...new Set(rows.map(row => row.weapon))].join('+'),
    opponentWeapon: [...new Set(rows.map(row => row.opponentWeapon))].join('+'), stance: rows[0].stance,
    minimum: ordered[0].winRate, median: median(rows.map(row => row.winRate)), maximum: ordered.at(-1)!.winRate,
    medianLow95: median(bounds.map(bound => bound[0])), medianHigh95: median(bounds.map(bound => bound[1])),
    outsidePairBand: rows.filter(row => row.winRate < 0.45 || row.winRate > 0.68).map(row => row.id),
    outsideAxeBand: rows.filter(row => row.winRate < 0.4 || row.winRate > 0.6).map(row => row.id) };
}

export function withWeapon(candidate: Candidate, weapon: Weapon, tier: Tier, damage: number, intervalMs: number): Candidate {
  if (!Number.isSafeInteger(damage) || damage < 1 || !Number.isSafeInteger(intervalMs) || intervalMs < 250 || intervalMs % 25 !== 0) {
    throw new RangeError('Use whole damage and 25 ms base intervals');
  }
  const original = candidate.arenaWeapons[weapon] ?? Object.fromEntries(([1, 5, 10] as const).map(level => {
    const item = CATALOG_V1.items[`${weapon}:${level}:common`];
    return [level, { damage: item.stats.damage, intervalMs: item.stats.intervalMs }];
  })) as NonNullable<Candidate['arenaWeapons'][Weapon]>;
  return { ...candidate, arenaWeapons: { ...candidate.arenaWeapons, [weapon]: { ...original, [tier]: { ...original[tier], damage, intervalMs } } } };
}

export type ExpeditionMeasurement = { id: string; level: number; weapon: Weapon; classId: ClassId | null; candidate: string;
  fights: number; wins: number; winRate: number; low95: number; high95: number; outcomes: string;
  encountersReached: number[]; encounterWins: number[]; firstSeed: string; lastSeed: string };
export function measureExpedition(id: keyof typeof CATALOG_V1.expeditions, weapon: Weapon, candidate: Candidate,
  classId?: ClassId, fights = 2000, scenario = 'r2-expeditions'): ExpeditionMeasurement {
  const expedition = CATALOG_V1.expeditions[id], level = expedition.requiredLevel;
  const subject = simulationFighter(level, candidate, { weapon, classId, context: 'expedition' });
  const enemy = expedition.enemy;
  const opponent = { rulesVersion: 'v2', classId: null, stance: enemy.stance, attributes: enemy.attributes,
    maxHealth: enemy.maxHp, armor: enemy.armor, weaponDamage: enemy.damage, baseDamage: enemy.damage,
    attackIntervalMs: enemy.intervalMs, efficiency: 1, equipmentSilhouettes: [] };
  const run = prepareDuel([subject, opponent], policyFor(candidate));
  const matchup = `${id}-${weapon}-${classId ?? 'neutral'}`;
  let wins = 0, outcomes = '';
  const encountersReached = [0, 0, 0], encounterWins = [0, 0, 0];
  for (let n = 0; n < fights; n++) {
    let hp = subject.maxHealth, cleared = false;
    for (let encounter = 1; encounter <= 3; encounter++) {
      encountersReached[encounter - 1]++;
      // The expedition planner always lists the human first. Preserve its encounter seed and recovery exactly.
      const result = run(`sim-${scenario}-${matchup}-${n}:encounter:${encounter}`, false, [hp, opponent.maxHealth]);
      if (result.winner !== 0) break;
      encounterWins[encounter - 1]++;
      cleared = encounter === 3;
      hp = Math.min(subject.maxHealth, result.finalHp[0] + Math.floor(0.2 * subject.maxHealth));
    }
    if (cleared) wins++;
    outcomes += cleared ? '1' : '0';
  }
  const [low95, high95] = wilson(wins, fights);
  return { id, level, weapon, classId: classId ?? null, candidate: candidate.id, fights, wins, winRate: wins / fights,
    low95, high95, outcomes, encountersReached, encounterWins,
    firstSeed: `sim-${scenario}-${matchup}-0`, lastSeed: `sim-${scenario}-${matchup}-${fights - 1}` };
}

export const LEAGUE_OPTIONS = {
  A: { bronze: 0, silver: 25, gold: 60, platinum: 80, diamond: 100, champion: 120 },
  B: LEAGUE_THRESHOLDS,
};
export function optionLeague(index: number, thresholds: typeof LEAGUE_THRESHOLDS): ProposalLeague {
  return (Object.keys(thresholds) as ProposalLeague[]).reverse().find(league => index >= thresholds[league])!;
}

// Existing league payouts retain their v2 values. New leagues inherit today's Gold placement table.
export const LEAGUE_PRIZES = Object.fromEntries((Object.keys(LEAGUE_THRESHOLDS) as ProposalLeague[]).map(league => {
  const old = league === 'platinum' || league === 'diamond' ? 'gold' : league;
  return [league, { season: RULES_V2.seasons.placementsByLeague[old], tournament: RULES_V2.tournament.placementsByLeague[old] }];
})) as Record<ProposalLeague, { season: typeof RULES_V2.seasons.placementsByLeague.gold; tournament: typeof RULES_V2.tournament.placementsByLeague.gold }>;

export function leaguePopulation(playersPerLevel = 10) {
  if (!Number.isSafeInteger(playersPerLevel) || playersPerLevel < 1) throw new RangeError('Use at least one player per level');
  const profiles = leagueProfiles();
  const options = Object.entries(LEAGUE_OPTIONS).map(([option, thresholds]) => {
    let changed = 0;
    const counts = Object.fromEntries(Object.keys(thresholds).map(league => [league, 0])) as Record<ProposalLeague, number>;
    const transitions = profiles.map(profile => {
      const today = leagueFor(profile.level, profile.points, profile.commonHistory, RULES_V2);
      const proposed = optionLeague(profile.common, thresholds);
      counts[proposed] += playersPerLevel;
      if (today !== proposed) changed += playersPerLevel;
      return { level: profile.level, count: playersPerLevel, index: profile.common, today, proposed };
    });
    let seasonGold = 0, tournamentGold = 0;
    for (const league of Object.keys(counts) as ProposalLeague[]) {
      const count = counts[league], prizes = LEAGUE_PRIZES[league];
      seasonGold += prizes.season.slice(0, count).reduce((sum, prize) => sum + prize.money, 0);
      if (count >= RULES_V2.tournament.minimumEntrants) {
        tournamentGold += prizes.tournament.winner.money + prizes.tournament.runnerUp.money;
        if (count >= 4) tournamentGold += 2 * prizes.tournament.semifinal.money;
      }
    }
    return { option, thresholds, changed, counts, transitions, seasonGold, tournamentGold,
      seasonGoldChange: seasonGold - 1000, tournamentGoldChange: tournamentGold - 220 };
  });
  return { players: profiles.length * playersPerLevel, playersPerLevel,
    assumption: 'One gladiator per player, uniform levels 1-12, capped Balanced points, current and historical gear exactly the reference common kit, all qualify and enter each tournament', options };
}

export function maximumLeagueScores() {
  const gold = Object.values(CATALOG_V1.items).filter(item => item.moneyPrice !== null).map(item => simItem(item.id));
  const renown = Object.values(CATALOG_V1.items).filter(item => item.renownPrice !== null).map(item => simItem(item.id));
  const all = Object.values(CATALOG_V1.items).map(item => simItem(item.id));
  const histories = { gold: historicalGearScore(gold, 0), renown: historicalGearScore(renown, 0), allCatalog: historicalGearScore(all, 0) };
  const firstReachable = Object.fromEntries(Object.entries(LEAGUE_OPTIONS).map(([option, thresholds]) => [option,
    Object.fromEntries(Object.entries(thresholds).map(([league, threshold]) => {
      const level = Array.from({ length: 100 }, (_, index) => index + 1).find(current => {
        const available = all.filter(item => item.tier <= current);
        return leagueIndex(current, pointsAt(current), historicalGearScore(available, 0)) >= threshold;
      });
      return [league, level];
    }))]));
  return { histories, firstReachable, atLevel12: Object.fromEntries(Object.entries(histories).map(([kind, history]) => [kind, leagueIndex(12, pointsAt(12), history)])),
    atLevel20: { points: pointsAt(20), index: leagueIndex(20, pointsAt(20), histories.allCatalog) },
    literalRuleCaps: { level: RULES_V2.attributes.maximumLevel, points: RULES_V2.attributes.maximumPoints,
      index: leagueIndex(RULES_V2.attributes.maximumLevel, RULES_V2.attributes.maximumPoints, histories.allCatalog) } };
}

export function expeditionChange(today: ExpeditionMeasurement, proposed: ExpeditionMeasurement) {
  if (today.fights !== proposed.fights || today.id !== proposed.id || today.weapon !== proposed.weapon || today.classId !== proposed.classId) {
    throw new RangeError('Compare the same expedition matchup and sample count');
  }
  // 97.5% component Wilson intervals give a conservative 95% envelope for the difference by Bonferroni.
  const oldBounds = wilson(today.wins, today.fights, 2.25), newBounds = wilson(proposed.wins, proposed.fights, 2.25);
  return { id: today.id, level: today.level, weapon: today.weapon, classId: today.classId,
    today, proposed, delta: proposed.winRate - today.winRate,
    low95: newBounds[0] - oldBounds[1], high95: newBounds[1] - oldBounds[0] };
}

export function weaponSweep(level: Tier, weapon: Weapon, candidate: Candidate, damages: readonly number[], intervals: readonly number[],
  opponents: readonly Weapon[], fights = 2000, scenario = 'r2-tune-weapons') {
  return damages.flatMap(damage => intervals.map(intervalMs => {
    const modified = withWeapon(candidate, weapon, level, damage, intervalMs);
    const groups = (['balanced', 'offensive'] as const).flatMap(stance => opponents.map(opponent => {
      const rows = classMatrix(level, weapon, opponent, modified, fights, stance, scenario);
      return { ...matrixSummary(rows), wins: rows.map(row => ({ id: row.id, wins: row.wins })), fightsPerPair: fights };
    }));
    return { level, weapon, damage, intervalMs, groups };
  }));
}

export const ONE_HUMAN_BOSS_HEALTH = { 'wolf-den': 860, 'raider-stronghold': 1115, 'troll-hall': 1570 };
export function bossForHumans(dungeonId: keyof typeof BOSS_OVERRIDES, humans: number) {
  if (!Number.isInteger(humans) || humans < 1 || humans > 3) throw new RangeError('Boss scaling needs one to three human players');
  const full = BOSS_OVERRIDES[dungeonId], solo = ONE_HUMAN_BOSS_HEALTH[dungeonId];
  // H is frozen on entry. Losing a player during the run never changes the boss snapshot.
  return { maxHp: 5 * Math.round((solo + (humans - 1) * (full.maxHp - solo) / 2) / 5), damage: full.damage };
}

export function inspectLeagueSql(sources: Record<string, string>) {
  const constraints: { file: string; line: number; object: string; text: string }[] = [];
  const workItems: { file: string; line: number; object: string; work: string; text: string }[] = [];
  for (const [file, source] of Object.entries(sources)) {
    let table = '', object = '';
    for (const [index, line] of source.split(/\r?\n/).entries()) {
      const tableMatch = line.match(/create table (?:if not exists )?([\w.]+)/i);
      if (tableMatch) table = tableMatch[1];
      const objectMatch = line.match(/create (?:or replace )?(?:function|view) ([\w.]+)/i);
      if (objectMatch) object = objectMatch[1];
      const item = { file, line: index + 1, object, text: line.trim() };
      if (/league.*check.*league in/i.test(line)) constraints.push({ ...item, object: `${table}.league CHECK` });
      if (/create.*function private\.league_rank/.test(line)) workItems.push({ ...item, work: 'Extend ordered league ranks to all six leagues' });
      if (/create.*function private\.guard_league/.test(line)) workItems.push({ ...item, work: 'Authorize fenced season-close demotion while protecting other writes' });
      if (/create trigger guard_league/.test(line)) workItems.push({ ...item, object: 'public.gladiators guard_league trigger', work: 'Install the updated demotion-aware guard' });
      if (/result->'league'.*not in/.test(line)) workItems.push({ ...item, work: 'Accept six leagues in every prepare-result validator source' });
      if (/placed:=case when private\.league_rank/.test(line)) workItems.push({ ...item, work: 'Use persisted demotion and promotion state in every recompute source' });
      if (/array_position\(array\['bronze'/.test(line) && !/select array_position/.test(line)) workItems.push({ ...item, work: 'Expand public projection ordering and promotion predicates' });
      if (/create.*function private\.season_prizes/.test(line)) workItems.push({ ...item, work: 'Add v3 prize rows for Platinum and Diamond, retaining v1/v2 payouts' });
      if (/create.*function private\.close_season/.test(line)) workItems.push({ ...item, work: 'Close awards and apply protected, population-gated demotions atomically' });
    }
  }
  return { constraints, workItems };
}
