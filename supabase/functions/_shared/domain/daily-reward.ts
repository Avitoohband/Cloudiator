import { freezeDomain, type DeepReadonly } from './types.ts';

/** Daily rewards use real UTC days, independent of the game's four-hour days. */
export const DAY_MS = 86_400_000;
export type DailyReward = { gold: number; salvage: number; renown: number };
export const DAILY_REWARDS: DeepReadonly<DailyReward[]> = freezeDomain([
  { gold: 10, salvage: 0, renown: 0 },
  { gold: 10, salvage: 0, renown: 0 },
  { gold: 15, salvage: 0, renown: 0 },
  { gold: 15, salvage: 0, renown: 0 },
  { gold: 20, salvage: 0, renown: 0 },
  { gold: 20, salvage: 0, renown: 0 },
  { gold: 0, salvage: 1, renown: 2 },
]);

export function dailyRewardOf(day: number): DeepReadonly<DailyReward> {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new RangeError('daily-reward-day');
  return DAILY_REWARDS[day - 1];
}

export function nextStreakDay(day: number): number {
  dailyRewardOf(day);
  return day === 7 ? 1 : day + 1;
}
