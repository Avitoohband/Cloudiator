import { describe, expect, it } from 'vitest';
import { arenaOutcomes, eveningRating, matchArenaEvening, type ArenaAssignment, type ArenaEntrant,
  estimateArenaStrength, type ArenaPairingAssignment, type PairingHistory } from '@domain/arena.ts';
import { makeFighter, simulateBattle } from '@domain/combat.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { slotAt } from '@domain/clock.ts';
import { buildBracket, readyBouts, recordBout, runBout, tournamentOutcomes } from '@domain/tournament.ts';
import { pairArena, simulateArena, type ArenaSimulationInput, type PairingInput } from '../../supabase/functions/_shared/backend/jobs.ts';
import type { BattleLog } from '@contracts/events.ts';
import type { BattleParticipant, Rules } from '@domain/types.ts';
import { simulationBuild } from '../../scripts/balance/proposal.ts';

function entrant(id: string, damage?: number, rules: Rules = RULES_V3): ArenaEntrant {
  const fighter = makeFighter({ ...simulationBuild(5), rulesVersion: rules.version }, 'arena', rules);
  return { gladiatorId: id, activityId: `activity-${id}`, seasonId: 'season', league: 'bronze', slotIndex: 300,
    rating: 1000, fighter: { ...fighter, ...(damage === undefined ? {} : { baseDamage: damage }) } };
}
const population = (n: number) => Array.from({ length: n }, (_, i) => entrant(String.fromCharCode(97 + i)));
function logFor(assignment: ArenaAssignment, wantedWinner?: string): BattleLog {
  const fighters: BattleParticipant[] = assignment.sides.map(s => ({ id: s.gladiatorId, gladiatorId: s.gladiatorId, name: s.gladiatorId, snapshot: s.fighter }));
  if (assignment.kind !== 'human') fighters.push({ id: assignment.opponent.id,
    gladiatorId: assignment.kind === 'bot' ? assignment.opponent.id : null,
    name: assignment.kind === 'bot' ? assignment.opponent.name : 'Sentinel', snapshot: assignment.opponent.snapshot });
  for (let n = 0; n < 100; n++) {
    const log = simulateBattle({ battleId: assignment.battleId, rulesVersion: 'v3', rules: RULES_V3,
      fighters: [fighters[0], fighters[1]] }, `log-${n}`);
    if (!wantedWinner || log.winnerId === wantedWinner) return log;
  }
  throw new Error('No requested winner in fixed seeds');
}
function simulation(assignment: ArenaAssignment): ArenaSimulationInput {
  return { kind: 'arena', battleId: assignment.battleId, slotIndex: 300, rulesVersion: 'v3',
    startsAtMs: 300 * RULES_V3.clock.slotMs, revealAtMs: 300 * RULES_V3.clock.slotMs + RULES_V3.arena.revealAfterMs,
    assignment, names: assignment.sides.map(s => s.gladiatorId), round: assignment.round };
}

describe('v3 Arena evenings', () => {
  it('gives every entrant three bouts against three different humans when six equal entrants enter', () => {
    for (let seed = 0; seed < 12; seed++) {
      const bouts = matchArenaEvening(population(6), [], `evening-${seed}`);
      expect(bouts).toHaveLength(9);
      expect(bouts.every(b => b.kind === 'human')).toBe(true);
      for (const e of population(6)) {
        const own = bouts.filter(b => b.sides.some(s => s.gladiatorId === e.gladiatorId));
        expect(own.map(b => b.round)).toEqual([1, 2, 3]);
        expect(new Set(own.flatMap(b => b.sides.filter(s => s.gladiatorId !== e.gladiatorId).map(s => s.gladiatorId))).size).toBe(3);
      }
      expect(bouts.every(b => b.battleId.startsWith(`arena:300:r${b.round}:`))).toBe(true);
    }
  });

  it('fills with sentinels when a league is small', () => {
    expect(matchArenaEvening(population(1), [], 'one').map(b => [b.round, b.kind])).toEqual([[1, 'npc'], [2, 'npc'], [3, 'npc']]);
    expect(matchArenaEvening(population(2), [], 'two').map(b => [b.round, b.kind]))
      .toEqual([[1, 'human'], [2, 'npc'], [2, 'npc'], [3, 'npc'], [3, 'npc']]);
    for (let seed = 0; seed < 12; seed++) for (const round of [1, 2, 3]) {
      const bouts = matchArenaEvening(population(5), [], `five-${seed}`).filter(b => b.round === round);
      expect(bouts.filter(b => b.kind === 'npc')).toHaveLength(1);
      expect(bouts.filter(b => b.kind === 'human')).toHaveLength(2);
    }
  });

  it('prefers opponents not met in 54 slots, within 2x, before nearest strength', () => {
    const people = [entrant('a', 10), entrant('b', 9.9), entrant('c', 9.8), entrant('d', 9.7)];
    const against = (history: PairingHistory[]) => matchArenaEvening(people, history, 'history')
      .find(b => b.round === 1 && b.sides.some(s => s.gladiatorId === 'a'))!.sides.map(s => s.gladiatorId);
    expect(against([{ slotIndex: 270, gladiatorIds: ['a', 'b'] }])).toContain('c');
    expect(against([{ slotIndex: 246, gladiatorIds: ['a', 'b'] }])).toContain('c');
    expect(against([{ slotIndex: 240, gladiatorIds: ['a', 'b'] }])).toContain('b');
    expect(matchArenaEvening([entrant('a', 21), entrant('b', 10)], [], 'ratio').every(b => b.kind === 'npc')).toBe(true);
    // Calibrate exact strength cents: merely doubling damage can round one cent above the 2x boundary.
    const exact = (id: string, baseDamage: number): ArenaEntrant => ({ ...entrant(id), fighter: { ...entrant(id).fighter,
      attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
      arenaHitBonus: 0, maxHealth: 1000, attackIntervalMs: 1000, efficiency: 1, baseDamage } });
    const a = exact('a', 2), b = exact('b', 1);
    expect(estimateArenaStrength(a.fighter)).toBe(2 * estimateArenaStrength(b.fighter));
    expect(matchArenaEvening([a, b], [], 'ratio')[0].kind).toBe('human');
  });

  it('is deterministic and order-independent and preserves frozen inputs', () => {
    const people = population(9), copy = structuredClone(people);
    const history: PairingHistory[] = [{ slotIndex: 280, gladiatorIds: ['a', 'b'] }, { slotIndex: 290, gladiatorIds: ['c', 'd'] }];
    expect(matchArenaEvening(people, history, 'order')).toEqual(matchArenaEvening([...people].reverse(), [...history].reverse(), 'order'));
    expect(people).toEqual(copy);
    for (let n = 1; n <= 12; n++) {
      const bouts = matchArenaEvening(population(n), [], `population-${n}`);
      for (const e of population(n)) expect(bouts.filter(b => b.sides.some(s => s.gladiatorId === e.gladiatorId))).toHaveLength(3);
    }
    expect(() => matchArenaEvening([entrant('old', undefined, RULES_V2)], [], 'mixed')).toThrow(RangeError);
    expect(() => matchArenaEvening(population(2), [{ slotIndex: 300, gladiatorIds: ['a', 'b'] }], 'bad')).toThrow(RangeError);
  });

  it('pays human 5/1 with nominal K12 deltas from frozen ratings', () => {
    const bout = matchArenaEvening(population(2), [], 'human')[0];
    const log = logFor(bout), outcomes = arenaOutcomes(bout, log);
    expect(outcomes.map(o => o.rewards.renown).sort((a, b) => a - b)).toEqual([1, 5]);
    expect(outcomes.map(o => o.ratingDelta).sort((a, b) => a - b)).toEqual([-6, 6]);
    expect(outcomes.every(o => o.rewards.money === 0)).toBe(true);
    if (bout.kind !== 'human') throw new Error('Expected human pairing');
    const low: ArenaPairingAssignment = { ...bout, sides: [{ ...bout.sides[0], rating: 3 }, { ...bout.sides[1], rating: 3 }] };
    const loser = arenaOutcomes(low, log).find(o => !o.success)!;
    expect(loser.ratingDelta).toBe(-6);
    expect(loser.ratingAfter).toBe(0); // projected single-bout rating; settlement adds nominal deltas once
  });

  it('pays bot 1/0 and NPC seeded 1-or-2/0 without changing ratings', () => {
    const npc = matchArenaEvening(population(1), [], 'npc')[0];
    if (npc.kind !== 'npc') throw new Error('Expected sentinel');
    const bot: ArenaAssignment = { ...npc, kind: 'bot', battleId: `${npc.battleId}:bot:bot`,
      opponent: { id: 'bot', name: 'Bot', snapshot: npc.opponent.snapshot } };
    for (const b of [npc, bot]) for (const win of [false, true]) {
      const log = logFor(b, win ? b.sides[0].gladiatorId : b.opponent.id);
      const outcome = arenaOutcomes(b, log, 'reward')[0];
      expect(outcome.ratingDelta).toBe(0);
      expect(outcome.ratingAfter).toBe(1000);
      if (b.kind === 'bot') expect(outcome.rewards.renown).toBe(Number(win));
      else expect(win ? [1, 2] : [0]).toContain(outcome.rewards.renown);
    }
    const win = logFor(npc, npc.sides[0].gladiatorId);
    const mean = Array.from({ length: 2000 }, (_, n) => arenaOutcomes(npc, win, `reward-${n}`)[0].rewards.renown)
      .reduce((a, b) => a + b, 0) / 2000;
    expect(mean).toBeGreaterThanOrEqual(1.45);
    expect(mean).toBeLessThanOrEqual(1.55);
    expect(() => arenaOutcomes(npc, win)).toThrow(RangeError);
  });

  it('settles an evening rating by adding the bouts and clamping once', () => {
    expect(eveningRating(1000, [6, 6, 6], RULES_V3)).toBe(1018);
    expect(eveningRating(10, [-6, -6, -6], RULES_V3)).toBe(0);
    expect(eveningRating(3, [-6, -6, 6], RULES_V3)).toBe(0);
    for (const deltas of [[NaN], [.5], [Number.MAX_SAFE_INTEGER]]) expect(() => eveningRating(1000, deltas, RULES_V3)).toThrow(RangeError);
  });

  it('keeps tournament fight renown 10/2 and K24 under v3', () => {
    const slotIndex = slotAt(Date.parse('2026-11-18T18:40:00Z')).index;
    const graph = buildBracket(population(2).map(e => ({ ...e, slotIndex })), 'tournament');
    const job = readyBouts(graph)[0], finished = recordBout(graph, job.boutId, runBout(job, 'bout'));
    const outcomes = tournamentOutcomes(finished);
    expect(outcomes.flatMap(o => o.bouts.map(b => b.renown)).sort((a, b) => a - b)).toEqual([2, 10]);
    expect(outcomes.map(o => o.ratingDelta).sort((a, b) => a - b)).toEqual([-12, 12]);
    expect(outcomes.map(o => o.placement.money).sort((a, b) => a - b)).toEqual([24, 40]);
  });

  it('routes v3 worker pairing through three bouts and rejects an 18-slot history', () => {
    const input: PairingInput = { slotIndex: 300, league: 'bronze', seasonId: 'season', rulesVersion: 'v3',
      historyFromSlot: 246, entrants: population(2), recent: [] };
    expect(pairArena(input, 'worker', RULES_V3).assignments).toHaveLength(5);
    expect(() => pairArena({ ...input, historyFromSlot: 282 }, 'worker', RULES_V3)).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    expect(pairArena({ ...input, rulesVersion: 'v2', historyFromSlot: 282,
      entrants: ['a', 'b'].map(id => entrant(id, undefined, RULES_V2)) }, 'worker', RULES_V2).assignments).toHaveLength(1);
  });

  it('sets aside frozen health potions by bout number, for human sides only (R2)', () => {
    for (const count of [0, 1, 2, 3]) {
      const people = population(2).map(e => ({ ...e, healthPotion: { belowPercent: 60 as const, count } }));
      const bouts = matchArenaEvening(people, [], 'potions');
      for (const bout of bouts) {
        const result = simulateArena(simulation(bout), 'drink-seed', RULES_V3);
        for (const side of bout.sides) {
          const drinks = result.log.events.filter(e => e.kind === 'potion' && e.drinkerId === side.gladiatorId);
          expect(drinks).toHaveLength(count >= bout.round! ? 1 : 0);
        }
        if (bout.kind === 'npc') expect(result.log.events.some(e => e.kind === 'potion' && e.drinkerId === bout.opponent.id)).toBe(false);
        expect(result.outcomes).toEqual(arenaOutcomes(bout, result.log, 'drink-seed'));
      }
    }
  });

  it('preserves frozen potion counts through tournament partitioning into regular Arena', () => {
    const people = population(2).map(e => ({ ...e, healthPotion: { belowPercent: 60 as const, count: 1 } }));
    const input: PairingInput = { slotIndex: 300, league: 'bronze', seasonId: 'season', rulesVersion: 'v3',
      historyFromSlot: 246, entrants: people, recent: [], tournament: { bracketSeed: 'other-seed', rested: [],
        candidates: people.map(e => ({ gladiatorId: e.gladiatorId, choice: { kind: 'arena' }, stamina: 100,
          costs: { arena: 25, tournament: 0 }, optIn: [] })) } };
    const bouts = pairArena(input, 'partitioned', RULES_V3).assignments;
    expect(bouts).toHaveLength(5);
    for (const bout of bouts) for (const side of bout.sides) expect(side.healthPotion).toEqual({ belowPercent: 60, count: 1 });
    const log = simulateArena(simulation(bouts[0]), 'partitioned', RULES_V3).log;
    expect(log.events.filter(e => e.kind === 'potion')).toHaveLength(2);
  });

  it('refuses a missing/mismatched round and malformed frozen potion counts', () => {
    const bout = matchArenaEvening(population(2), [], 'invalid')[0];
    if (bout.kind !== 'human') throw new Error('Expected human pairing');
    for (const round of [undefined, 0, 4, 2]) expect(() => simulateArena({ ...simulation(bout), round } as ArenaSimulationInput, 'invalid', RULES_V3))
      .toThrow(expect.objectContaining({ code: 'invalid-input' }));
    for (const count of [-1, NaN, 1.5]) {
      const bad: ArenaAssignment = { ...bout, sides: [{ ...bout.sides[0], healthPotion: { belowPercent: 60, count } }, bout.sides[1]] };
      expect(() => simulateArena(simulation(bad), 'invalid', RULES_V3)).toThrow(expect.objectContaining({ code: 'invalid-input' }));
    }
  });
});
