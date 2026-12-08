import { isPaymentUuid, isSeasonPassSku, type Sku } from '@contracts/payments';

/**
 * The Winter pass's seven rewards in milestone order: what each is (`kind`) and its icon frame (`icon`). Patch 2.0.2 (SQL58) adds
 * Winter Supporter, a title, and the Frostbell Legionary, a skin also sold in the Supporter shop.
 */
export const SEASON_REWARDS = {
  'oak-banner': { track: 'free', requiredDays: 7, name: 'Oak banner', kind: 'banner', icon: 'oak-banner' },
  'pine-banner': { track: 'free', requiredDays: 21, name: 'Pine banner', kind: 'banner', icon: 'pine-banner' },
  'winter-supporter': { track: 'cosmetic', requiredDays: 1, name: 'Winter Supporter', kind: 'title', icon: 'winter-supporter' },
  'ember-banner': { track: 'cosmetic', requiredDays: 7, name: 'Ember banner', kind: 'banner', icon: 'ember-banner' },
  'skin:frostbell-legionary': { track: 'cosmetic', requiredDays: 14, name: 'Frostbell Legionary', kind: 'skin', icon: 'frostbell-legionary' },
  'ember-hound': { track: 'cosmetic', requiredDays: 21, name: 'Ember hound', kind: 'pet', icon: 'ember-hound' },
  'christmas-deer': { track: 'cosmetic', requiredDays: 25, name: 'Christmas deer', kind: 'pet', icon: 'christmas-deer' },
} as const;
export type SeasonRewardSku = keyof typeof SEASON_REWARDS;
export type SeasonRewardKind = 'banner' | 'pet' | 'skin' | 'title';
type RewardOfKind<K extends SeasonRewardKind> = { [S in SeasonRewardSku]: typeof SEASON_REWARDS[S]['kind'] extends K ? S : never }[SeasonRewardSku];
/** The pass's pet rewards and its banner rewards. The title and the skin are neither. */
export type SeasonPet = RewardOfKind<'pet'>;
export type SeasonBanner = RewardOfKind<'banner'>;
export type SeasonTrack = 'free' | 'cosmetic';
export type SeasonSku = Extract<Sku, `season-pass-${string}`>;
export type SeasonReward = { track: SeasonTrack; milestoneId: SeasonRewardSku; requiredDays: 1 | 7 | 14 | 21 | 25; sku: SeasonRewardSku };
export type SeasonMilestone = SeasonReward & { claimed: boolean; claimable: boolean };
type Phase = 'empty' | 'sale' | 'active' | 'grace' | 'archived';
export type SeasonPass = {
  phase: Phase;
  utcDay: string;
  remainingDays: number;
  checkoutOpen: boolean;
  season: null | { id: string; title: string; sku: SeasonSku; startsAt: string; salesEndAt: string; endsAt: string;
    claimsEndAt: string; amountMinor: number; currency: 'USD'; rewards: SeasonReward[] };
  progress: null | { claimedDays: number; dayClaimable: boolean; claimedToday: boolean;
    access: 'none' | 'active' | 'revoked'; rewards: SeasonMilestone[] };
};

export const isSeasonReward = (value: unknown): value is SeasonRewardSku => typeof value === 'string' && Object.hasOwn(SEASON_REWARDS, value);
export const isSeasonPet = (value: unknown): value is SeasonPet => isSeasonReward(value) && SEASON_REWARDS[value].kind === 'pet';
export const isSeasonBanner = (value: unknown): value is SeasonBanner => isSeasonReward(value) && SEASON_REWARDS[value].kind === 'banner';

const phases: readonly Phase[] = ['empty', 'sale', 'active', 'grace', 'archived'];
const dayMs = 86_400_000;
/** The longest pass (SQL61's season_passes_check): its days left and claimed days are at most this. */
const MAX_PASS_DAYS = 92;
const passLength = (ms: number) => ms % dayMs === 0 && ms >= 28 * dayMs && ms <= MAX_PASS_DAYS * dayMs;
/** The number of days a parsed pass runs, from its start to its end (28 to 92). */
export const seasonDays = (season: { startsAt: string; endsAt: string }) => (Date.parse(season.endsAt) - Date.parse(season.startsAt)) / dayMs;
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const integer = (value: unknown, max: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const utcDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const boundary = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d\d-\d\dT00:00:00(?:\.0{1,6})?(?:Z|\+00:00)$/.test(value)
  && utcDate(value.slice(0, 10));
const unavailable = () => new Error('invalid-season-pass');

function parseRewards(value: unknown): SeasonReward[] {
  if (!Array.isArray(value) || value.length !== Object.keys(SEASON_REWARDS).length) throw unavailable();
  const seen = new Set<SeasonRewardSku>();
  return value.map((row: unknown) => {
    if (!record(row) || !isSeasonReward(row.sku) || row.milestoneId !== row.sku || seen.has(row.sku)) throw unavailable();
    const approved = SEASON_REWARDS[row.sku];
    if (row.track !== approved.track || row.requiredDays !== approved.requiredDays) throw unavailable();
    seen.add(row.sku);
    return { track: approved.track, milestoneId: row.sku, requiredDays: approved.requiredDays, sku: row.sku };
  });
}

/** Accept only the published seven milestones and the bounded server-calculated progress. */
export function parseSeasonPass(raw: unknown): SeasonPass {
  if (!record(raw) || !phases.includes(raw.phase as Phase) || !utcDate(raw.utcDay)
    || !integer(raw.remainingDays, MAX_PASS_DAYS) || typeof raw.checkoutOpen !== 'boolean') throw unavailable();
  const { utcDay, checkoutOpen, remainingDays } = raw, phase = raw.phase as Phase;
  if (phase === 'empty') {
    if (raw.season !== null || raw.progress !== null || remainingDays !== 0) throw unavailable();
    return { phase, utcDay, remainingDays, checkoutOpen, season: null, progress: null };
  }
  const season = raw.season;
  if (!record(season) || !isPaymentUuid(season.id) || typeof season.title !== 'string' || !/^[^\u0000-\u001f\u007f]{1,60}$/.test(season.title)
    || !isSeasonPassSku(season.sku) || !boundary(season.startsAt) || !boundary(season.salesEndAt) || !boundary(season.endsAt)
    || !boundary(season.claimsEndAt) || !integer(season.amountMinor, 1_000_000) || !season.amountMinor || season.currency !== 'USD'
    // A pass runs 28 to 92 whole days (2.0.2, 8 December, SQL61: the Winter pass was extended to 31 January).
    || !passLength(Date.parse(season.endsAt) - Date.parse(season.startsAt))
    || !(Date.parse(season.salesEndAt) > Date.parse(season.startsAt) && Date.parse(season.endsAt) - Date.parse(season.salesEndAt) >= 2 * dayMs)
    || Date.parse(season.claimsEndAt) - Date.parse(season.endsAt) !== 7 * dayMs) throw unavailable();
  const rewards = parseRewards(season.rewards);
  let progress: SeasonPass['progress'] = null;
  if (raw.progress !== null) {
    const p = raw.progress;
    if (!record(p) || !integer(p.claimedDays, MAX_PASS_DAYS) || typeof p.dayClaimable !== 'boolean' || typeof p.claimedToday !== 'boolean'
      || (p.access !== 'none' && p.access !== 'active' && p.access !== 'revoked') || !Array.isArray(p.rewards)) throw unavailable();
    const rows: unknown[] = p.rewards;
    progress = { claimedDays: p.claimedDays, dayClaimable: p.dayClaimable, claimedToday: p.claimedToday, access: p.access,
      rewards: parseRewards(rows).map((row, index) => {
        const source = rows[index];
        if (!record(source) || typeof source.claimed !== 'boolean' || typeof source.claimable !== 'boolean') throw unavailable();
        return { ...row, claimed: source.claimed, claimable: source.claimable };
      }),
    };
  }
  return { phase, utcDay, remainingDays, checkoutOpen, progress, season: {
    id: season.id, title: season.title, sku: season.sku, startsAt: season.startsAt, salesEndAt: season.salesEndAt,
    endsAt: season.endsAt, claimsEndAt: season.claimsEndAt, amountMinor: season.amountMinor, currency: season.currency, rewards,
  } };
}
