import { describe, expect, it, vi } from 'vitest';
import type { CreditedRewards } from '@contracts/events';
import { createProgressSound, creditedLevel, hasActivityReward, type PresentedActivity } from '../../src/features/audio/progress-sound';

const noReward: CreditedRewards = { money: 0, renown: 0, xp: 0, attributePoints: 0, items: [], overflowMoney: 0 };
const result = (activityId: string, changes: Partial<PresentedActivity> = {}): PresentedActivity => ({
  activityId, settledAtMs: 110, levelAfter: null, earnedReward: true, ...changes,
});

describe('progress sound', () => {
  it('recognizes credited rewards, including overflow gold and training points', () => {
    expect(hasActivityReward(noReward)).toBe(false);
    for (const credited of [{ overflowMoney: 1 }, { attributePoints: 1 }, { xp: 1 }, { money: 1 }, { renown: 1 }]) {
      expect(hasActivityReward({ ...noReward, ...credited })).toBe(true);
    }
  });

  it('baselines the first owner level and announces each authoritative increase only once', () => {
    const emit = vi.fn();
    const sound = createProgressSound(emit);
    sound.setOwner('one', 20, 100);
    sound.presentLevel('one', 20);
    sound.presentLevel('one', 19);
    expect(emit).not.toHaveBeenCalled();
    sound.presentLevel('one', 21);
    sound.presentLevel('one', 20);
    sound.presentLevel('one', 21);
    expect(emit.mock.calls).toEqual([['level-up']]);
    sound.setOwner('two', 90, 120);
    sound.presentLevel('one', 22);
    sound.presentLevel('two', 90);
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('derives a level increase from the followed activity’s pre-settlement owner progression and credited XP', () => {
    expect(creditedLevel({ level: 2, xp: 195 }, 5)).toBe(3);
    expect(creditedLevel({ level: 2, xp: 195 }, 4)).toBeNull();
    expect(creditedLevel(null, 400)).toBeNull();
    expect(creditedLevel({ level: 2, xp: 195 }, Number.NaN)).toBeNull();
  });

  it('drops old, already seen, rewardless and mismatched owner results', () => {
    const emit = vi.fn();
    const sound = createProgressSound(emit);
    sound.setOwner('one', 2, 100);
    sound.presentActivities('one', [result('old', { settledAtMs: 100 }), result('seen'), result('nothing', { settledAtMs: 120, earnedReward: false })], 110);
    sound.presentActivities('two', [result('different-owner')], 0);
    expect(emit).not.toHaveBeenCalled();
    sound.presentActivities('one', [result('new')], 0);
    sound.presentActivities('one', [result('new')], 0);
    expect(emit.mock.calls).toEqual([['reward']]);
  });

  it('prefers the level cue for the same activity even if the owner HUD presented it first', () => {
    const emit = vi.fn();
    const sound = createProgressSound(emit);
    sound.setOwner('one', 2, 100);
    const leveled = result('new', { levelAfter: 3 });
    sound.presentActivities('one', [leveled], 0);
    sound.presentLevel('one', 3);
    sound.presentLevel('one', 4);
    sound.presentActivities('one', [result('later', { levelAfter: 4 })], 0);
    expect(emit.mock.calls).toEqual([['level-up'], ['level-up']]);
  });

  it('announces new results inside the away window and gives a proven level increase priority', () => {
    const emit = vi.fn();
    const sound = createProgressSound(emit);
    sound.setOwner('one', 3, 100);
    const awayResults = [result('away', { settledAtMs: 93 }), result('old', { settledAtMs: 90 })];
    sound.presentActivities('one', awayResults, 90, { levelBefore: 2, level: 3 });
    sound.presentActivities('one', awayResults, 90, { levelBefore: 2, level: 3 });
    expect(emit.mock.calls).toEqual([['level-up']]);
  });

  it('drops an already presented away level increase and its reward', () => {
    const emit = vi.fn();
    const sound = createProgressSound(emit);
    sound.setOwner('one', 2, 100);
    sound.presentLevel('one', 3);
    sound.presentActivities('one', [result('away')], 0, { levelBefore: 2, level: 3 });
    expect(emit.mock.calls).toEqual([['level-up']]);
  });

  it('deduplicates successful operations and daily game days by owner and keeps a bounded history', () => {
    const emit = vi.fn();
    const sound = createProgressSound(emit, 2);
    sound.setOwner('one', 1, 100);
    sound.confirmPotion('one', 'operation');
    sound.confirmPotion('one', 'operation');
    sound.confirmDaily('one', 124);
    sound.confirmDaily('one', 124);
    sound.confirmDaily('two', 124);
    expect(emit.mock.calls).toEqual([['potion'], ['reward']]);
    sound.setOwner('two', 1, 100);
    sound.confirmPotion('two', 'operation');
    sound.setOwner('one', 1, 100);
    sound.confirmPotion('one', 'operation');
    expect(emit.mock.calls).toEqual([['potion'], ['reward'], ['potion'], ['potion']]);
  });
});
