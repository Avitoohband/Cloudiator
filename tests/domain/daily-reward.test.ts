import { expect, it } from 'vitest';
import { DAILY_REWARDS, DAY_MS, dailyGold, dailyRewardOf, nextStreakDay } from '@domain/daily-reward';

// Patch 2.0.2 (option A): Days 1 to 6 pay their base gold × (1 + level / 10), rounded half up, at the level when claiming; Day 7 is a
// supply chest. The integer form (base × (10 + level) + 5) / 10, rounded down, is the one SQL58's claim_daily_reward runs.
const NONE = { salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 };
const CHEST = { gold: 0, salvage: 3, renown: 10, staminaPotions: 2, healthPotions: 1 };

it('holds the base gold 10, 10, 15, 15, 20, 20 on days 1 to 6 and the supply chest on day 7, then starts again (daily reward)', () => {
  const rewards = [10, 10, 15, 15, 20, 20].map(gold => ({ gold, ...NONE }));
  rewards.push(CHEST);
  expect(DAY_MS).toBe(86_400_000);
  expect(DAILY_REWARDS).toEqual(rewards);
  for (let day = 1; day <= 7; day++) {
    expect(nextStreakDay(day)).toBe(day === 7 ? 1 : day + 1);
    expect(Object.isFrozen(dailyRewardOf(day, 1))).toBe(true);
  }
  expect(Object.isFrozen(DAILY_REWARDS)).toBe(true);
  for (const day of [0, 1.5, 8, -1, NaN, Infinity]) {
    expect(() => dailyRewardOf(day, 1)).toThrow(RangeError);
    expect(() => nextStreakDay(day)).toThrow(RangeError);
  }
});

it('daily_gold_by_level: levels 1, 10 and 30 pay the agreed amounts, half rounds up, and the level is a whole number from 1 (daily reward)', () => {
  const bases = DAILY_REWARDS.slice(0, 6).map(reward => reward.gold);
  for (const [level, gold] of [[1, [11, 11, 17, 17, 22, 22]], [10, [20, 20, 30, 30, 40, 40]], [30, [40, 40, 60, 60, 80, 80]]] as const) {
    expect(bases.map(base => dailyGold(base, level)), `level ${level}`).toEqual(gold);
    expect([1, 2, 3, 4, 5, 6].map(day => dailyRewardOf(day, level)), `level ${level}`).toEqual(gold.map(amount => ({ gold: amount, ...NONE })));
  }
  // Level 7, Day 3: 15 × 1.7 = 25.5, rounded up.
  expect(dailyGold(15, 7)).toBe(26);
  expect(dailyRewardOf(3, 7).gold).toBe(26);
  for (const level of [0, 1.5, -1, NaN, Infinity, 2 ** 53, '3' as unknown as number]) {
    expect(() => dailyGold(10, level), String(level)).toThrow(new RangeError('daily-reward-level'));
    expect(() => dailyRewardOf(1, level), String(level)).toThrow(new RangeError('daily-reward-level'));
  }
});

it('day_7_is_a_supply_chest: 2 stamina potions, 1 health potion, 3 salvage and 10 renown, and no gold at any level (daily reward)', () => {
  for (const level of [1, 7, 10, 30]) expect(dailyRewardOf(7, level), `level ${level}`).toEqual(CHEST);
});
