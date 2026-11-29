import { describe, expect, it } from 'vitest';
import { bossAction, encounterSeed, gateFailures, soloKeeperStats, stageMinutes } from '../../scripts/balance/raids-sim-recipe.ts';

describe('raid balance protocol', () => {
  it('keeps the continuation stages and seed addresses independent of segmentation', () => {
    expect(stageMinutes.ironwake).toEqual([16, 40, 64, 104, 144]);
    expect(stageMinutes.aerie).toEqual([16, 32, 48, 64]);
    expect(encounterSeed('raids:held:31', 4)).toBe('raids:held:31:fight:4');
  });

  it('uses Veyr warning actions and separates the breath and guard boundaries', () => {
    expect([1, 2, 3, 4, 5, 6].map(turn => bossAction('aerie', turn, false))).toEqual([
      { kind: 'strike' }, { kind: 'strike' }, { kind: 'warning' },
      { kind: 'sweep', factor: .6, emberBasisPoints: 3500, opensGuard: true },
      { kind: 'strike' }, { kind: 'strike', closesGuard: true },
    ]);
    expect([7, 8].map(turn => bossAction('aerie', turn, true))).toEqual([
      { kind: 'warning' }, { kind: 'sweep', factor: .55 },
    ]);
    expect(bossAction('ironwake', 4, true)).toEqual({ kind: 'sweep', factor: .6 });
  });

  it('blocks a clear-rate miss, timeout or over-cap final-boss hit', () => {
    expect(gateFailures({ clearRate: .25, timeouts: 0, maxBossHit: .3 }, [.25, .40])).toEqual([]);
    expect(gateFailures({ clearRate: .2495, timeouts: 1, maxBossHit: .301 }, [.25, .40])).toEqual([
      'clear-rate', 'timeout', 'boss-hit',
    ]);
  });

  it('changes only Keeper health and the ordinary strike on a calibrated solo recipe', () => {
    const baseline = { maxHp: 695, damage: 44, armor: 4.5, intervalMs: 1150 };
    expect(soloKeeperStats(baseline, { maxHp: 815, normalStrike: 56 })).toEqual({
      monster: { maxHp: 815, damage: 44, armor: 4.5, intervalMs: 1150 }, normalStrike: 56,
    });
    expect(soloKeeperStats(baseline)).toEqual({ monster: baseline });
  });
});
