import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { arenaNpcName, leagueFor, leaguesFor, matchArenaEvening, type ArenaEntrant } from '@domain/arena.ts';
import { seasonDemotions, repromotionAllowed, type SeasonRecord } from '@domain/league-demotion.ts';
import { seasonPrizes, tournamentPlacements } from '@domain/economy.ts';
import { RULES_V1 } from '@domain/rules-v1.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { seededRandom } from '@domain/random.ts';
import { makeFighter } from '@domain/combat.ts';
import { slotAt } from '@domain/clock.ts';
import { buildBracket, readyBouts, runBout, partitionTournament } from '@domain/tournament.ts';
import type { LeagueId } from '@contracts/commands.ts';
import { simulationBuild } from '../../scripts/balance/proposal.ts';

const proposal = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
const records = (n = 20, overrides: Partial<SeasonRecord> = {}): SeasonRecord[] => Array.from({ length: n }, (_, i) => ({
  id: `player-${i}`, league: 'gold', humanWins: i, humanBouts: 60, promotedInSeason: null, ...overrides }));

describe('six retained-version leagues', () => {
  it('places v3 thresholds', () => {
    const expected: [number, LeagueId][] = [[24, 'bronze'], [25, 'silver'], [59, 'silver'], [60, 'gold'],
      [79, 'gold'], [80, 'platinum'], [99, 'platinum'], [100, 'diamond'], [119, 'diamond'], [120, 'champion']];
    for (const [index, league] of expected) expect(leagueFor(1, 10, (index - 4) * 10, RULES_V3)).toBe(league);
    expect(leaguesFor(RULES_V3)).toEqual(['bronze', 'silver', 'gold', 'platinum', 'diamond', 'champion']);
    expect(arenaNpcName('platinum')).toBe('Platinum Sentinel');
    expect(arenaNpcName('diamond')).toBe('Diamond Sentinel');
  });

  it('keeps v1/v2 at four leagues and rejects new league prizes under those versions', () => {
    for (const rules of [RULES_V1, RULES_V2]) {
      expect(leaguesFor(rules)).toEqual(['bronze', 'silver', 'gold', 'champion']);
      expect(leagueFor(1, 10, 760, rules)).toBe('gold');
      for (const league of ['platinum', 'diamond'] as const) {
        expect(() => tournamentPlacements(rules, league)).toThrow(RangeError);
        expect(() => seasonPrizes(rules, league)).toThrow(RangeError);
      }
    }
    for (const league of ['platinum', 'diamond'] as const) {
      expect(tournamentPlacements(RULES_V3, league)).toEqual(tournamentPlacements(RULES_V2, 'gold'));
      expect(seasonPrizes(RULES_V3, league)).toEqual(seasonPrizes(RULES_V2, 'gold'));
    }
  });

  it('places the reference population as option A with no switch-time promotions', () => {
    const optionA = proposal.population.options.find((o: { option: string }) => o.option === 'A');
    for (const p of proposal.leagueProfiles) {
      const transition = optionA.transitions.find((r: { level: number }) => r.level === p.level);
      expect(leagueFor(p.level, p.points, p.commonHistory, RULES_V3)).toBe(transition.proposed);
      expect(transition.proposed).toBe(p.level <= 6 ? 'bronze' : 'silver');
      for (const history of [p.commonHistory, p.renownHistory, p.shopHistory]) {
        expect(leagueFor(p.level, p.points, history, RULES_V3)).toBe(leagueFor(p.level, p.points, history, RULES_V2));
      }
    }
    expect(optionA.changed).toBe(0);
  });

  it('forms evening pairings and tournament brackets for both new leagues under v3 only', () => {
    const fighter = makeFighter({ ...simulationBuild(5), rulesVersion: 'v3' }, 'arena', RULES_V3);
    const slot = slotAt(Date.parse('2026-11-18T18:40:00Z'));
    for (const league of ['platinum', 'diamond'] as const) {
      const entrants: ArenaEntrant[] = ['a', 'b'].map(gladiatorId => ({ gladiatorId, activityId: `activity-${gladiatorId}`,
        seasonId: 'season', slotIndex: slot.index, league, rating: 1000, fighter }));
      expect(matchArenaEvening(entrants, [], 'six-leagues')).toHaveLength(5);
      const partition = partitionTournament(slot, entrants.map(entrant => ({ entrant, choice: { kind: 'arena' }, stamina: 100,
        costs: { arena: 25, tournament: 0 }, optIn: [{ enabled: true, receivedAtMs: slot.startMs - 1 }] })));
      expect(partition.brackets.map(b => b.league)).toEqual([league]);
      const bracket = buildBracket(entrants, 'six-leagues');
      expect(bracket.league).toBe(league);
      expect(runBout(readyBouts(bracket)[0], 'six-leagues').rulesVersion).toBe('v3');
    }
  });
});

describe('season demotion SQL reference', () => {
  it('demotes the bottom tenth with enough bouts and preserves input order', () => {
    const population = records(), copy = structuredClone(population);
    expect(seasonDemotions(population, 5, RULES_V3)).toEqual(['player-0', 'player-1']);
    expect(seasonDemotions([...population].reverse(), 5, RULES_V3)).toEqual(['player-0', 'player-1']);
    expect(population).toEqual(copy);
  });

  it('keeps a tie that straddles the quota, comparing exact win rates', () => {
    const population = records();
    population[1] = { ...population[1], humanWins: 2, humanBouts: 120 };
    population[2] = { ...population[2], humanWins: 1, humanBouts: 60 };
    expect(seasonDemotions(population, 5, RULES_V3)).toEqual(['player-0']);
    expect(seasonDemotions(records(20, { humanWins: 30 }), 5, RULES_V3)).toEqual([]);
  });

  it('demotes nobody under 20 active members or 10 eligible peers', () => {
    expect(seasonDemotions(records(19), 5, RULES_V3)).toEqual([]);
    const thin = records().map((r, i) => ({ ...r, humanBouts: i < 9 ? 60 : 30 }));
    expect(seasonDemotions(thin, 5, RULES_V3)).toEqual([]);
    const eligible = records().map((r, i) => ({ ...r, humanBouts: i < 10 ? 60 : 30 }));
    expect(seasonDemotions(eligible, 5, RULES_V3)).toEqual(['player-0']);
  });

  it('never demotes Bronze, inactive, under-bout or protected gladiators', () => {
    expect(seasonDemotions(records(20, { league: 'bronze' }), 5, RULES_V3)).toEqual([]);
    expect(seasonDemotions(records(20, { humanBouts: 0, humanWins: 0 }), 5, RULES_V3)).toEqual([]);
    expect(seasonDemotions(records(20, { humanBouts: 59 }), 5, RULES_V3)).toEqual([]);
    for (const promotedInSeason of [4, 5]) expect(seasonDemotions(records(20, { promotedInSeason }), 5, RULES_V3)).toEqual([]);
    expect(seasonDemotions(records(20, { promotedInSeason: 3 }), 5, RULES_V3)).toEqual(['player-0', 'player-1']);
  });

  it('allows repromotion only after 60 bouts, at least 50% wins and an index league above the cap', () => {
    const row = { ...records()[0], humanWins: 30 };
    expect(repromotionAllowed(row, 'platinum', 'gold', RULES_V3)).toBe(true);
    expect(repromotionAllowed({ ...row, humanWins: 29 }, 'platinum', 'gold', RULES_V3)).toBe(false);
    expect(repromotionAllowed({ ...row, humanBouts: 59 }, 'platinum', 'gold', RULES_V3)).toBe(false);
    for (const league of ['silver', 'gold'] as const) expect(repromotionAllowed(row, league, 'gold', RULES_V3)).toBe(false);
  });

  it('refuses malformed season records rather than producing a partial demotion', () => {
    for (const patch of [{ humanWins: -1 }, { humanWins: 61 }, { humanBouts: 1.5 }, { promotedInSeason: -1 }, { id: '' }]) {
      expect(() => seasonDemotions([{ ...records()[0], ...patch }], 5, RULES_V3)).toThrow(RangeError);
    }
    expect(() => seasonDemotions([records()[0], records()[0]], 5, RULES_V3)).toThrow(RangeError);
    expect(() => seasonDemotions(records(), NaN, RULES_V3)).toThrow(RangeError);
  });

  it('reproduces the saved 30/60/90-bout sensitivity simulations exactly', () => {
    for (const row of proposal.demotion) {
      // The saved sensitivity rows use a matching minimum of 30/60/90; production remains 60.
      const rules = { ...RULES_V3, leagueDemotion: { ...RULES_V3.leagueDemotion, minimumBouts: row.minimumBouts } };
      let weak = 0, peer = 0, protectedCount = 0, weakOutcomes = '', peerOutcomes = '';
      for (let n = 0; n < 2000; n++) {
        const population: SeasonRecord[] = Array.from({ length: 101 }, (_, player) => {
          const random = seededRandom(`sim-demotion-B${row.humanBouts}-season-${n}-player-${player}`);
          let humanWins = 0;
          for (let bout = 0; bout < row.humanBouts; bout++) if (random() < (player < 10 ? .3 : .5)) humanWins++;
          return { id: `player-${player}`, league: 'gold', humanWins, humanBouts: row.humanBouts, promotedInSeason: player === 100 ? 4 : null };
        });
        const dropped = new Set(seasonDemotions(population, 5, rules));
        weak += Number(dropped.has('player-0')); peer += Number(dropped.has('player-10')); protectedCount += Number(dropped.has('player-100'));
        weakOutcomes += dropped.has('player-0') ? '1' : '0'; peerOutcomes += dropped.has('player-10') ? '1' : '0';
      }
      expect([weak, peer, protectedCount]).toEqual([row.weakDemoted, row.peerDemoted, row.protectedDemoted]);
      expect(weakOutcomes).toBe(row.weakOutcomes);
      expect(peerOutcomes).toBe(row.peerOutcomes);
    }
    expect(RULES_V3.leagueDemotion.minimumBouts).toBe(60);
  });
});
