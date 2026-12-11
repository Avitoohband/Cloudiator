import { SEASON_REWARDS, type SeasonPass } from '@/lib/api/season-pass';
import { formatPrice } from '@/lib/api/payments';
import { utcClockText } from '@/lib/time-format';

export const PASS_TEXT = {
  pass: 'Season pass',
  free: 'Free track',
  cosmetic: 'Cosmetic track',
  tracks: 'Season pass tracks',
  ready: 'Season pass ready to claim',
  empty: 'No season pass right now.',
  loading: 'Loading season pass…',
  loadError: 'Couldn’t load the season pass. Try again.',
  prompt: 'Sign in to claim rewards.',
  claimDay: 'Claim today',
  claiming: 'Claiming…',
  dayClaimed: `Day claimed. Come back after ${utcClockText(0, 0, '24')}.`,
  claimError: 'We couldn’t confirm your claim. Try again.',
  dayNote: 'Claim one day at a time. Missed days don’t reset your progress.',
  dayCount: (days: number, total: number) => `${days} of ${total} days claimed`,
  trackNote: 'Days you’ve already claimed count for both tracks.',
  claimReward: 'Claim reward',
  claimed: 'Claimed',
  wear: 'Wear',
  takeOff: 'Take off',
  wearTitle: 'Wear title',
  wearing: 'Wearing',
  allLooks: 'All your banners, pets and skins: My gladiator › Cosmetics ›',
  locked: 'Locked',
  unclaimed: 'Unclaimed',
  trackNeeded: 'Track needed',
  getTrack: 'Get cosmetic track',
  accountBound: 'Account-bound cosmetics.',
  back: 'Back to Season pass',
  /** Patch 2.0.2: the link on the pass offer in the Supporter shop (Featured, Limited time). */
  open: 'Open the Season pass',
  unlocked: 'Cosmetic track unlocked.',
  closed: 'Cosmetic track sales have closed.',
  pending: 'Payment pending. Check again in a moment.',
  check: 'Check payment',
  cancelled: 'Payment cancelled.',
  failed: 'Payment didn’t go through.',
  paused: 'Checkout is paused.',
  revoked: 'Cosmetic track access removed after a refund or reversal.',
  earned: 'You can still claim rewards you’ve earned.',
  noReach: 'No cosmetic milestones within reach.',
  reach: (day: number) => `You can still reach day ${day}.`,
  archived: 'Season ended. Claims are closed.',
};

export function seasonUtcBoundary(date: string, utcDay: string) {
  const time = new Date(date);
  const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'long',
    ...(date.slice(0, 4) === utcDay.slice(0, 4) ? {} : { year: 'numeric' }) }).format(time);
  return `${day}, ${utcClockText(time.getUTCHours(), time.getUTCMinutes(), '24')}`;
}

export function passPrice(season: NonNullable<SeasonPass['season']>) {
  return `${formatPrice(season.amountMinor, season.currency)} USD · One-time purchase`;
}

export function seasonReady(pass?: SeasonPass | null) {
  return !!pass?.progress && (pass.progress.dayClaimable || pass.progress.rewards.some(row => row.claimable));
}

export function reachableMilestones(pass: SeasonPass) {
  const claimed = pass.progress?.claimedDays ?? 0;
  const milestones = pass.season?.rewards.filter(reward => reward.track === 'cosmetic') ?? [];
  const earned = milestones.some(reward => reward.requiredDays <= claimed);
  const upcoming = milestones.filter(reward => claimed < reward.requiredDays && reward.requiredDays <= claimed + pass.remainingDays)
    .map(reward => reward.requiredDays).sort((a, b) => a - b);
  // Not yet earned and no longer reachable: the same arithmetic as `upcoming`, on the other side of the bound.
  const outOfReach = milestones.filter(reward => claimed < reward.requiredDays && reward.requiredDays > claimed + pass.remainingDays)
    .sort((a, b) => a.requiredDays - b.requiredDays);
  return { earned, upcoming, outOfReach };
}

/** Patch 2.0.2 final review: the offer's Buy dialog names the cosmetic rewards a late buyer can no longer reach, or nothing. */
export function outOfReachLine(pass: SeasonPass) {
  const { outOfReach } = reachableMilestones(pass);
  return outOfReach.length === 0 ? null
    : `Out of reach now: ${outOfReach.map(reward => `${SEASON_REWARDS[reward.sku].name} (day ${reward.requiredDays})`).join(', ')}.`;
}
