import { freezeDomain, type DeepReadonly } from './types.ts';

/** Daily rewards use real UTC days, independent of the game's four-hour days. */
export const DAY_MS = 86_400_000;
export type DailyReward = { gold: number; salvage: number; renown: number; staminaPotions: number; healthPotions: number };
/**
 * Patch 2.0.2 (option A; SQL58 part 2, M50): Days 1 to 6 hold the base gold, which the claim scales by the gladiator's level
 * (dailyGold); Day 7 is a supply chest and pays no gold.
 */
export const DAILY_REWARDS: DeepReadonly<DailyReward[]> = freezeDomain([
  { gold: 10, salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 },
  { gold: 10, salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 },
  { gold: 15, salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 },
  { gold: 15, salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 },
  { gold: 20, salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 },
  { gold: 20, salvage: 0, renown: 0, staminaPotions: 0, healthPotions: 0 },
  { gold: 0, salvage: 3, renown: 10, staminaPotions: 2, healthPotions: 1 },
]);

/**
 * The base gold × (1 + level / 10), rounded half up, at the gladiator's level when claiming. Integer arithmetic only, exactly as
 * public.claim_daily_reward computes it (`(base * (10 + level) + 5) / 10` with integer division): the client must show what the
 * database pays (AGENTS.md, worker and database parity).
 */
export function dailyGold(base: number, level: number): number {
  if (!Number.isSafeInteger(level) || level < 1) throw new RangeError('daily-reward-level');
  return Math.floor((base * (10 + level) + 5) / 10);
}

/** The day's reward with its gold at `level` (Day 7 has none to scale). */
export function dailyRewardOf(day: number, level: number): DeepReadonly<DailyReward> {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new RangeError('daily-reward-day');
  const reward = DAILY_REWARDS[day - 1];
  const gold = dailyGold(reward.gold, level);
  return gold === reward.gold ? reward : freezeDomain({ ...reward, gold });
}

export function nextStreakDay(day: number): number {
  if (!Number.isInteger(day) || day < 1 || day > 7) throw new RangeError('daily-reward-day');
  return day === 7 ? 1 : day + 1;
}
