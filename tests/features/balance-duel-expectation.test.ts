import { describe, expect, it } from 'vitest';
import { expectedDuel } from '../../scripts/balance/round-four-duel-expectation.ts';
import { TODAY, measureDuel, policyFor, simulationFighter } from '../../scripts/balance/proposal.ts';

const original = policyFor(TODAY);
const certain = { ...original, rules: { ...original.rules, combat: { ...original.rules.combat,
  hitBase: 1, minimumHit: 1, maximumHit: 1, criticalBase: 0, minimumCritical: 0, maximumCritical: 0 } } };
const base = simulationFighter(1, TODAY);
const fighter = (damage: number, interval: number) => ({ ...base, maxHealth: 10, armor: 0, baseDamage: damage, attackIntervalMs: interval });

describe('deterministic duel-distribution screening', () => {
  it('resolves a simultaneous defeat as half a win and includes both last attacks', () => {
    const result = expectedDuel([fighter(10, 1000), fighter(5, 500)], certain);
    expect(result.winRate).toBe(0.5);
    expect(result.attacks).toEqual([1, 2]);
    expect(result.timeoutProbability).toBe(0);
  });
  it('compares actual attack times rather than the order of listed fighters', () => {
    expect(expectedDuel([fighter(10, 1000), fighter(5, 525)], certain)).toMatchObject({ winRate: 1, attacks: [1, 1] });
    expect(expectedDuel([fighter(5, 1000), fighter(5, 975)], certain)).toMatchObject({ winRate: 0, attacks: [1, 2] });
  });
  it('matches the geometric mean for equally timed one-hit fights at 50-percent hit chance', () => {
    const policy = { ...certain, rules: { ...certain.rules, combat: { ...certain.rules.combat, hitBase: 0.5, minimumHit: 0.5, maximumHit: 0.5 } } };
    const result = expectedDuel([fighter(10, 1000), fighter(10, 1000)], policy);
    expect(result.winRate).toBeCloseTo(0.5, 10);
    expect(result.attacks[0]).toBeCloseTo(4 / 3, 10);
    expect(result.attacks[1]).toBeCloseTo(4 / 3, 10);
  });
  it('retains the health-fraction timeout verdict when neither fighter can hit', () => {
    const policy = { ...certain, rules: { ...certain.rules, combat: { ...certain.rules.combat,
      maximumDurationMs: 2500, hitBase: 0, minimumHit: 0, maximumHit: 0 } } };
    const result = expectedDuel([fighter(10, 1000), fighter(10, 1000)], policy);
    expect(result).toMatchObject({ winRate: 0.5, attacks: [2, 2], timeoutProbability: 1 });
  });
  it('uses remaining-health fractions for a timeout after both fighters land damage', () => {
    const policy = { ...certain, rules: { ...certain.rules, combat: { ...certain.rules.combat, maximumDurationMs: 1000 } } };
    expect(expectedDuel([fighter(1, 1000), fighter(3, 1000)], policy))
      .toMatchObject({ winRate: 0, attacks: [1, 1], timeoutProbability: 1 });
  });
  it('agrees with the retained engine on a seeded hit-and-critical control', () => {
    const left = simulationFighter(5, TODAY), right = simulationFighter(5, TODAY, { weapon: 'axe' });
    const expected = expectedDuel([left, right], original);
    const measured = measureDuel('distribution-parity', 5, TODAY, left, right, 2000, 'r4-expectation-check');
    expect(Math.abs(expected.winRate - measured.winRate)).toBeLessThan(0.04);
    expect(Math.abs(expected.attacks[0] - measured.attackTotals.attacks / 2000)).toBeLessThan(0.3);
    expect(Math.abs(expected.attacks[1] - measured.opponentAttackTotals.attacks / 2000)).toBeLessThan(0.3);
  });
});
