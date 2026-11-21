import type { LeagueId } from '../contracts/commands.ts';
import { leaguesFor } from './leagues.ts';
import { decimal } from './combat-math.ts';
import type { RulesV3 } from './types.ts';

/** Human season counters, supplied separately for each current league by the closing season. */
export type SeasonRecord = { id: string; league: LeagueId; humanWins: number; humanBouts: number; promotedInSeason: number | null };

const count = (n: number) => Number.isSafeInteger(n) && n >= 0;
function validate(record: SeasonRecord, rules: RulesV3): void {
  if (!record || typeof record.id !== 'string' || !record.id || !leaguesFor(rules).includes(record.league)
    || !count(record.humanWins) || !count(record.humanBouts) || record.humanWins > record.humanBouts
    || record.promotedInSeason !== null && !count(record.promotedInSeason)) throw new RangeError('Invalid season record');
}
/** Exact rational comparison also works when the counters' products exceed Number's safe integer range. */
function rateOrder(a: SeasonRecord, b: SeasonRecord): number {
  const difference = BigInt(a.humanWins) * BigInt(b.humanBouts) - BigInt(b.humanWins) * BigInt(a.humanBouts);
  return difference < 0n ? -1 : difference > 0n ? 1 : 0;
}

/** Reference for SQL's v3 season close. A cutoff tie stays; earlier strictly lower rates can still demote. */
export function seasonDemotions(records: readonly SeasonRecord[], season: number, rules: RulesV3): string[] {
  if (!Array.isArray(records) || !count(season)) throw new RangeError('Invalid season demotion input');
  const ids = new Set<string>();
  for (const record of records) {
    validate(record, rules);
    if (ids.has(record.id)) throw new RangeError('Duplicate season record');
    ids.add(record.id);
  }
  const c = rules.leagueDemotion, dropped: string[] = [];
  for (const league of leaguesFor(rules)) {
    if (league === 'bronze') continue;
    const members = records.filter(r => r.league === league);
    if (members.filter(r => r.humanBouts > 0).length < c.minimumLeagueSize) continue;
    const eligible = members.filter(r => r.humanBouts >= c.minimumBouts && (r.promotedInSeason === null
      || BigInt(season) > BigInt(r.promotedInSeason) + BigInt(c.safeFullSeasons)));
    if (eligible.length < c.minimumPool) continue;
    eligible.sort((a, b) => rateOrder(a, b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const quota = Math.floor(eligible.length * c.bottomShare);
    if (quota === 0) continue;
    const boundary = eligible[quota - 1], next = eligible[quota];
    const tied = next !== undefined && rateOrder(boundary, next) === 0;
    dropped.push(...eligible.slice(0, quota).filter(r => !tied || rateOrder(r, boundary) < 0).map(r => r.id));
  }
  return dropped;
}

/** A demoted player may pass the cap again only after the required fresh human results. */
export function repromotionAllowed(record: SeasonRecord, indexLeague: LeagueId, cappedLeague: LeagueId, rules: RulesV3): boolean {
  validate(record, rules);
  const leagues = leaguesFor(rules), index = leagues.indexOf(indexLeague), cap = leagues.indexOf(cappedLeague);
  if (index < 0 || cap < 0) throw new RangeError('Unknown repromotion league');
  const rate = decimal(rules.leagueDemotion.returnWinRate);
  return index > cap && record.humanBouts >= rules.leagueDemotion.minimumBouts
    && BigInt(record.humanWins) * rate.denominator >= BigInt(record.humanBouts) * rate.numerator;
}
