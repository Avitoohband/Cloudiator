import { expect, it } from 'vitest';
import { DAILY_REWARDS, DAY_MS, dailyRewardOf, nextStreakDay } from '@domain/daily-reward';

it('pays 10, 10, 15, 15, 20, 20 gold on days 1 to 6 and 1 salvage and 2 renown on day 7, then starts again (daily reward)', () => {
  const rewards = [10, 10, 15, 15, 20, 20].map(gold => ({ gold, salvage: 0, renown: 0 }));
  rewards.push({ gold: 0, salvage: 1, renown: 2 });
  expect(DAY_MS).toBe(86_400_000);
  expect(DAILY_REWARDS).toEqual(rewards);
  for (let day = 1; day <= 7; day++) {
    expect(dailyRewardOf(day)).toEqual(rewards[day - 1]);
    expect(nextStreakDay(day)).toBe(day === 7 ? 1 : day + 1);
    expect(Object.isFrozen(dailyRewardOf(day))).toBe(true);
  }
  expect(Object.isFrozen(DAILY_REWARDS)).toBe(true);
  for (const day of [0, 1.5, 8, -1, NaN, Infinity]) expect(() => dailyRewardOf(day)).toThrow(RangeError);
});
