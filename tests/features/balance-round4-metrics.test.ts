import { describe, expect, it } from 'vitest';
import { medianEnvelope, swingComparison } from '../../scripts/balance/round-four-metrics.ts';

const totals = (attacks: number) => ({ attacks, hits: 0, criticals: 0, damage: 0, criticalDamage: 0 });
const fixture = (left: number, right: number) => ({ id: 'same-matchup', fights: 100,
  attackTotals: totals(left * 100), opponentAttackTotals: totals(right * 100),
  attackCountSquares: [left * left * 100, right * right * 100] as [number, number] });

describe('round-four evidence summaries', () => {
  it('checks both fighters individually against the 75-percent attack requirement', () => {
    const rows = swingComparison(fixture(20, 10), fixture(16, 7));
    expect(rows.map(row => row.ratio)).toEqual([0.8, 0.7]);
    expect(rows.map(row => row.inside)).toEqual([true, false]);
    expect(rows[0]).toMatchObject({ todayMean: 20, proposedMean: 16, low95: 0.8, high95: 0.8 });
    expect(swingComparison(fixture(20, 20), fixture(15, 15)).every(row => row.inside)).toBe(true);
  });
  it('retains count uncertainty and rejects unrelated or zero-baseline comparisons', () => {
    const today = fixture(20, 10), after = fixture(16, 8);
    after.attackCountSquares[0] += 1000;
    const row = swingComparison(today, after)[0];
    expect(row.low95).toBeLessThan(0.8);
    expect(row.high95).toBeGreaterThan(0.8);
    expect(() => swingComparison(today, { ...after, id: 'other' })).toThrow(RangeError);
    expect(() => swingComparison(fixture(0, 10), after)).toThrow(RangeError);
  });
  it('uses a family-adjusted Wilson envelope for an 81-cell boss median', () => {
    const rows = Array.from({ length: 81 }, () => ({ wins: 500, fights: 2000, winRate: 0.25 }));
    const result = medianEnvelope(rows);
    expect(result.median).toBe(0.25);
    expect(result.minimum).toBe(0.25);
    expect(result.maximum).toBe(0.25);
    expect(result.low95).toBeLessThan(0.23);
    expect(result.high95).toBeGreaterThan(0.27);
    expect(() => medianEnvelope([])).toThrow(RangeError);
  });
});
