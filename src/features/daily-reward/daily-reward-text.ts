import type { DailyRewardValue } from '@contracts/commands';
import type { DailyRewardState } from '@contracts/reads';
import { dailyRewardOf, nextStreakDay } from '@domain/daily-reward';
import type { ClockMode } from '../../lib/clock-setting';
import { timeOfDay } from '../../lib/time-format';
import { ACTION_LIMIT_TEXT } from '../../lib/api/command-attempt';

export const PREVIEW_TEXT = 'Claiming is unavailable in this preview.';

export function dailyButtonName(state: DailyRewardState): string {
  return state.claimed ? 'Daily reward' : 'Daily reward, ready to claim';
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Days 1 to 6: the gold at the gladiator's level; Day 7: the supply chest. */
export function rewardWords(day: number, level: number): string {
  const reward = dailyRewardOf(day, level);
  return reward.gold ? `${reward.gold} gold`
    : `${plural(reward.staminaPotions, 'stamina potion', 'stamina potions')}, ${plural(reward.healthPotions, 'health potion', 'health potions')}, `
      + `${reward.salvage} salvage and ${reward.renown} renown`;
}

/** As the approved mockup draws it, today's tile reads Today in its gold frame before and after the claim (then dimmed with the ✓). */
export function tileOf(n: number, day: number, claimed: boolean, level: number): { label: string; done: boolean; today: boolean; next: boolean; name: string } {
  const done = n < day || (claimed && n === day);
  const today = n === day;
  const next = claimed && day < 7 && n === day + 1;
  return { label: today ? 'Today' : next ? 'Next' : `Day ${n}`, done, today, next,
    name: `Day ${n}: ${rewardWords(n, level)}${done ? ', claimed' : today ? ', today' : next ? ', next' : ''}` };
}

/** What reached the gladiator: the gold with what was sold, then each supply placed; zeros left out (a receipt before M50 has no potions). */
export function claimedWords(value: DailyRewardValue): string {
  const gold = value.gold + value.salvageSoldFor + (value.potionsSoldFor ?? 0);
  const stamina = value.staminaPotions ?? 0, health = value.healthPotions ?? 0;
  return [gold ? `+${gold} gold` : '', stamina ? `+${plural(stamina, 'stamina potion', 'stamina potions')}` : '',
    health ? `+${plural(health, 'health potion', 'health potions')}` : '', value.salvage ? `+${value.salvage} salvage` : '',
    value.renown ? `+${value.renown} renown` : ''].filter(Boolean).join(', ');
}

export function readyNote(state: DailyRewardState): string {
  return state.missed ? 'Claim once a day to keep the streak.'
    : state.day === 7 ? 'The supplies go to your inventory. After Day 7 the streak starts again at Day 1.'
      : 'Claim once a day. Miss a day and the streak starts again at Day 1.';
}

export function untilText(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function claimedNote(value: DailyRewardValue, level: number, nowMs: number, clock: ClockMode, timeZone?: string): { lead: string; next: string; when: string } {
  const day = nextStreakDay(value.day);
  const sold = value.salvageSoldFor + (value.potionsSoldFor ?? 0);
  return {
    lead: value.day !== 7 ? '' : sold > 0 ? `Bag full: supplies that did not fit were sold for ${sold} gold. ` : 'The supplies are in your inventory. ',
    next: `Day ${day}${value.day === 7 ? ' of a new streak' : ''}, ${rewardWords(day, level)}`,
    when: `at ${timeOfDay(value.nextDayAtMs, clock, timeZone)} (in ${untilText(value.nextDayAtMs - nowMs)}).`,
  };
}

export function claimRefusalText(code: string): string | null {
  if (code === 'daily-limit') return null;
  // 2.0 (SQL34 A1): the account's 1,000 receipted commands of the game day are sent; no claim was made.
  if (code === 'action-limit') return ACTION_LIMIT_TEXT;
  if (code === 'processing') return 'The world is processing the latest results. Retry shortly.';
  if (code === 'unavailable' || code === 'rate-limited') return 'The claim could not be confirmed. Retry to confirm the same claim.';
  if (code === 'unauthenticated') return 'Sign in again to claim your reward.';
  return `Claim rejected: ${code}.`;
}

/** A receipt from yesterday must not turn today's unclaimed owner read into a claimed card. */
export function shownClaim(state: DailyRewardState, claimedNow: DailyRewardValue | null): DailyRewardValue | null {
  return state.claimed ?? (claimedNow?.nextDayAtMs === state.nextDayAtMs ? claimedNow : null);
}
