import { SEASON_REWARDS, type SeasonPass, type SeasonRewardSku, type SeasonSku } from '../../src/lib/api/season-pass';

const rewards = (Object.keys(SEASON_REWARDS) as SeasonRewardSku[]).map(sku =>
  ({ track: SEASON_REWARDS[sku].track, milestoneId: sku, requiredDays: SEASON_REWARDS[sku].requiredDays, sku }));

/** A parsed Winter pass on 10 December: its phase, the claimable and claimed milestones, the claimed days and the cosmetic track's access. */
export function passFixture({ phase = 'active', claimable = [], claimed = [], claimedDays = 7, access = 'none' }: {
  phase?: SeasonPass['phase']; claimable?: SeasonRewardSku[]; claimed?: SeasonRewardSku[]; claimedDays?: number; access?: 'none' | 'active' | 'revoked';
} = {}): SeasonPass {
  return { phase, utcDay: '2026-12-10', remainingDays: 50, checkoutOpen: true,
    season: { id: '00000000-0000-4000-8000-000000000001', title: 'Winter pass', sku: 'season-pass-winter-2026' as SeasonSku,
      startsAt: '2026-12-01T00:00:00Z', salesEndAt: '2027-01-20T00:00:00Z', endsAt: '2027-01-31T00:00:00Z', claimsEndAt: '2027-02-07T00:00:00Z',
      amountMinor: 499, currency: 'USD', rewards },
    progress: { claimedDays, dayClaimable: false, claimedToday: true, access,
      rewards: rewards.map(reward => ({ ...reward, claimed: claimed.includes(reward.sku), claimable: claimable.includes(reward.sku) })) } };
}
