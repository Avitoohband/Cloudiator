import { describe, expect, it } from 'vitest';
import { minimumSwingRetention } from '../../scripts/balance/round-five-metrics.ts';
import { swingComparison } from '../../scripts/balance/round-four-metrics.ts';
import { ROUND5_WEAPONS } from '../../scripts/balance/round-five-weapons.ts';
import { ROUND4_WEAPONS } from '../../scripts/balance/round-four-weapons.ts';
import { PROPOSED, simulationFighter } from '../../scripts/balance/proposal.ts';

const totals = (attacks: number) => ({ attacks, hits: 0, criticals: 0, damage: 0, criticalDamage: 0 });
const fixture = (id: string, left: number, right: number, variance = 0) => ({ id, fights: 2000,
  attackTotals: totals(left * 2000), opponentAttackTotals: totals(right * 2000),
  attackCountSquares: [left * left * 2000 + variance, right * right * 2000 + variance] as [number, number] });

describe('round-five simultaneous swing minimum', () => {
  it('changes only the level-five Axe and keeps its accuracy separate from Precision', () => {
    for (const weapon of ['sword', 'spear', 'bow'] as const) expect(ROUND5_WEAPONS[weapon]).toEqual(ROUND4_WEAPONS[weapon]);
    for (const tier of [1, 10] as const) expect(ROUND5_WEAPONS.axe[tier]).toEqual(ROUND4_WEAPONS.axe[tier]);
    const common = simulationFighter(5, PROPOSED, { weapon: 'axe' });
    const renown = simulationFighter(5, PROPOSED, { weapon: 'axe', renown: true });
    expect(common.weaponDamage).toBe(16);
    expect(common.arenaHitBonus).toBe(.02);
    expect(renown.arenaHitBonus).toBeCloseTo(.0325);
    expect(common.attributes.precision).toBe(renown.attributes.precision);
  });
  it('includes both fighters and all matchups when selecting the minimum', () => {
    const rows = [
      { today: fixture('one', 20, 10), proposed: fixture('one', 18, 9) },
      { today: fixture('two', 10, 20), proposed: fixture('two', 9, 16) },
    ];
    expect(minimumSwingRetention(rows)).toMatchObject({ estimate: .8, low95: .8, high95: .8, sides: 4,
      worst: { id: 'two', side: 1 }, z: 4.25 });
  });
  it('widens component intervals for selection across the entire matrix', () => {
    const today = fixture('varied', 20, 10, 2000), proposed = fixture('varied', 17, 8, 2000);
    const ordinary = swingComparison(today, proposed)[1];
    const minimum = minimumSwingRetention([{ today, proposed }]);
    expect(minimum.low95).toBeLessThan(ordinary.low95);
    expect(minimum.high95).toBeGreaterThan(ordinary.high95);
    expect(minimum.estimate).toBe(.8);
  });
  it('rejects empty or oversized matrices and unrelated samples', () => {
    const row = { today: fixture('one', 10, 10), proposed: fixture('one', 8, 8) };
    expect(() => minimumSwingRetention([])).toThrow(RangeError);
    expect(() => minimumSwingRetention(Array.from({ length: 541 }, () => row))).toThrow(RangeError);
    expect(() => minimumSwingRetention([{ ...row, proposed: { ...row.proposed, id: 'other' } }])).toThrow(RangeError);
  });
});
