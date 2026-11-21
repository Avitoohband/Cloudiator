import { describe, expect, it } from 'vitest';
import { focusedPoints, attributeSweep } from '../../scripts/balance/round-four-attributes.ts';
import { PROPOSED, TODAY } from '../../scripts/balance/proposal.ts';

describe('round-four fixed-budget attribute evidence', () => {
  it('keeps the full budget while moving 40 or 60 percent into the named attribute', () => {
    expect(focusedPoints(30, 'strength', 0.4)).toEqual({ strength: 12, agility: 5, vitality: 5, endurance: 4, precision: 4 });
    expect(focusedPoints(30, 'agility', 0.6)).toEqual({ strength: 3, agility: 18, vitality: 3, endurance: 3, precision: 3 });
    expect(focusedPoints(50, 'vitality', 0.6)).toEqual({ strength: 5, agility: 5, vitality: 30, endurance: 5, precision: 5 });
    expect(() => focusedPoints(30, 'strength', 1.1)).toThrow(RangeError);
    expect(() => focusedPoints(-1, 'strength', 0.4)).toThrow(RangeError);
  });

  it('pairs each live class and weapon with the equal Balanced reference using shared before/after seeds', () => {
    const rows = attributeSweep(PROPOSED, 4);
    expect(rows).toHaveLength(216);
    expect(attributeSweep(PROPOSED, 4)).toEqual(rows);
    const row = rows.find(item => item.level === 5 && item.attribute === 'strength' && item.share === 0.4
      && item.weapon === 'sword' && item.classId === 'duelist')!;
    expect(row.allocations).toEqual({ strength: 12, agility: 5, vitality: 5, endurance: 4, precision: 4 });
    expect(row.today.firstSeed).toBe(row.proposed.firstSeed);
    expect(row.today.subject.attributes.strength).toBe(17);
    expect(row.today.opponent.attributes.strength).toBe(11);
    expect(row.today.subject.classId).toBe('duelist');
    expect(row.delta).toBe(row.proposed.winRate - row.today.winRate);
    expect(row.low95).toBeLessThanOrEqual(row.delta);
    expect(row.high95).toBeGreaterThanOrEqual(row.delta);
  });

  it('has exactly zero changes when the candidate is today', () => {
    const rows = attributeSweep(TODAY, 2);
    expect(rows.every(row => row.delta === 0 && row.today.outcomes === row.proposed.outcomes)).toBe(true);
  });
});
