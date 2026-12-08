import { describe, expect, it, vi } from 'vitest';
import { isSeasonBanner, isSeasonPet, parseSeasonPass, seasonDays, SEASON_REWARDS } from '../../src/lib/api/season-pass';
import { PASS_TEXT, outOfReachLine, reachableMilestones, seasonReady, seasonUtcBoundary } from '../../src/features/season-pass/season-pass-text';
import { looksCommand, looksFor } from '../../src/features/character/looks';
import { ownerLooksOf, publicLooksOf } from '../../src/lib/api/looks';
import { looksText } from '../../src/features/showoff/showoff-text';
import { createCheckoutFlow } from '../../src/features/supporter/useCheckout';
import type { CheckoutRequest, CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';
import { ownerFixture } from '../fixtures/domain';

const milestones = [
  { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
  { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' },
  { track: 'cosmetic', milestoneId: 'winter-supporter', requiredDays: 1, sku: 'winter-supporter' },
  { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
  { track: 'cosmetic', milestoneId: 'skin:frostbell-legionary', requiredDays: 14, sku: 'skin:frostbell-legionary' },
  { track: 'cosmetic', milestoneId: 'ember-hound', requiredDays: 21, sku: 'ember-hound' },
  { track: 'cosmetic', milestoneId: 'christmas-deer', requiredDays: 25, sku: 'christmas-deer' },
];
const wire = {
  phase: 'sale', remainingDays: 8, utcDay: '2026-12-19', checkoutOpen: true,
  season: { id: '89ed6bad-a956-4db3-b38e-e618d8b4dcb2', title: 'Winter pass', sku: 'season-pass-winter-2026',
    startsAt: '2026-12-01T00:00:00+00:00', salesEndAt: '2026-12-27T00:00:00+00:00',
    endsAt: '2026-12-29T00:00:00+00:00', claimsEndAt: '2027-01-05T00:00:00+00:00',
    amountMinor: 499, currency: 'USD', rewards: milestones },
  progress: { claimedDays: 13, dayClaimable: true, claimedToday: false, access: 'none',
    rewards: milestones.map(row => ({ ...row, claimed: false, claimable: row.sku === 'oak-banner' })) },
};

describe('Season pass client reads', () => {
  it('uses authoritative current UTC progress and reachability', () => {
    const pass = parseSeasonPass(wire);
    expect(seasonReady(pass)).toBe(true);
    expect(reachableMilestones(pass)).toMatchObject({ earned: true, upcoming: [14, 21] });
    expect(reachableMilestones(parseSeasonPass({ ...wire, remainingDays: 7 })).upcoming).toEqual([14]);
    expect(reachableMilestones(parseSeasonPass({ ...wire, remainingDays: 0 })).upcoming).toEqual([]);
    expect(seasonUtcBoundary(pass.season!.endsAt, pass.utcDay)).toBe('29 December, 00:00 UTC');
    expect(seasonUtcBoundary(pass.season!.claimsEndAt, pass.utcDay)).toBe('5 January 2027, 00:00 UTC');
    expect(PASS_TEXT.dayClaimed).toBe('Day claimed. Come back after 00:00 UTC.');
  });

  it('late_buyer_sees_out_of_reach_rewards', () => {
    // Claimed 13, 8 days left: day 21 is reachable (13 + 8), day 25 is not.
    expect(outOfReachLine(parseSeasonPass(wire))).toBe('Out of reach now: Christmas deer (day 25).');
    // Claimed 10, 4 days left: day 14 is reachable; days 21 and 25 are not.
    const late = parseSeasonPass({ ...wire, remainingDays: 4, progress: { ...wire.progress, claimedDays: 10 } });
    expect(outOfReachLine(late)).toBe('Out of reach now: Ember hound (day 21), Christmas deer (day 25).');
    // Early enough that everything is within reach: no line.
    const early = parseSeasonPass({ ...wire, remainingDays: 28, progress: { ...wire.progress, claimedDays: 0 } });
    expect(outOfReachLine(early)).toBeNull();
    // Earned rewards are not out of reach.
    expect(outOfReachLine(parseSeasonPass({ ...wire, remainingDays: 0, progress: { ...wire.progress, claimedDays: 25 } }))).toBeNull();
  });

  it('keeps visitor previews public and refuses mismatched reward identities', () => {
    const visitor = parseSeasonPass({ ...wire, progress: null });
    expect(visitor.season?.rewards.map(reward => reward.sku)).toEqual(['oak-banner', 'pine-banner', 'winter-supporter', 'ember-banner',
      'skin:frostbell-legionary', 'ember-hound', 'christmas-deer']);
    expect(seasonReady(visitor)).toBe(false);
    const tampered = structuredClone(wire);
    tampered.progress.rewards[0].sku = 'ember-hound';
    expect(() => parseSeasonPass(tampered)).toThrow();
  });

  // Patch 2.0.2 (SQL58): the Winter pass has seven rewards. The old five (an older server's pass) and an unknown eighth are refused.
  it('parser_accepts_seven_rewards: accepts exactly the seven published milestones', () => {
    expect(parseSeasonPass(wire).season?.rewards).toHaveLength(7);
    const eighth = { track: 'cosmetic', milestoneId: 'gold-hound', requiredDays: 25, sku: 'gold-hound' };
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: [...milestones, eighth] } })).toThrow();
    const oldFive = milestones.filter(row => row.sku !== 'winter-supporter' && row.sku !== 'skin:frostbell-legionary');
    expect(oldFive).toHaveLength(5);
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: oldFive }, progress: null })).toThrow();
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: milestones.slice(0, 6) } })).toThrow();
    for (const [reward, day] of [['christmas-deer', 21], ['winter-supporter', 7], ['skin:frostbell-legionary', 21]] as const) {
      const wrongDay = milestones.map(row => row.sku === reward ? { ...row, requiredDays: day } : row);
      expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: wrongDay } }), reward).toThrow();
    }
    const freeTitle = milestones.map(row => row.sku === 'winter-supporter' ? { ...row, track: 'free' } : row);
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: freeTitle } })).toThrow();
  });

  it('pass_lists_title_and_skin: the cosmetic track lists Winter Supporter 1, Ember banner 7, Frostbell Legionary 14, Ember hound 21, Christmas deer 25', () => {
    const cosmetic = parseSeasonPass(wire).season!.rewards.filter(reward => reward.track === 'cosmetic')
      .sort((a, b) => a.requiredDays - b.requiredDays).map(reward => [SEASON_REWARDS[reward.sku].name, reward.requiredDays]);
    expect(cosmetic).toEqual([['Winter Supporter', 1], ['Ember banner', 7], ['Frostbell Legionary', 14], ['Ember hound', 21],
      ['Christmas deer', 25]]);
  });

  it('reward_kinds: each reward names its kind and icon; only the three banners are banners and the two pets pets', () => {
    expect(Object.entries(SEASON_REWARDS).map(([sku, reward]) => [sku, reward.kind, reward.icon])).toEqual([
      ['oak-banner', 'banner', 'oak-banner'], ['pine-banner', 'banner', 'pine-banner'], ['winter-supporter', 'title', 'winter-supporter'],
      ['ember-banner', 'banner', 'ember-banner'], ['skin:frostbell-legionary', 'skin', 'frostbell-legionary'],
      ['ember-hound', 'pet', 'ember-hound'], ['christmas-deer', 'pet', 'christmas-deer']]);
    expect(Object.keys(SEASON_REWARDS).filter(isSeasonBanner)).toEqual(['oak-banner', 'pine-banner', 'ember-banner']);
    expect(Object.keys(SEASON_REWARDS).filter(isSeasonPet)).toEqual(['ember-hound', 'christmas-deer']);
    for (const reward of ['winter-supporter', 'skin:frostbell-legionary']) {
      expect(isSeasonBanner(reward), reward).toBe(false);
      expect(isSeasonPet(reward), reward).toBe(false);
    }
    // Owned, the title and the skin are never a banner or a pet in Looks or in public.
    const owned = ownerLooksOf({ banner: 'winter-supporter', pet: 'skin:frostbell-legionary',
      owned: ['winter-supporter', 'skin:frostbell-legionary'], bagSlotsBought: 0 });
    expect(owned).toMatchObject({ banner: 'none', pet: null, owned: ['winter-supporter', 'skin:frostbell-legionary'] });
    expect(publicLooksOf({ banner: 'winter-supporter', pet: 'skin:frostbell-legionary' })).toEqual({ banner: null, pet: null });
    expect(looksFor({ ...ownerFixture, looks: owned })).toMatchObject({ seasonBanners: [], pets: [] });
  });

  it('accepts an early sale end (at least two days before the pass ends) and refuses a late or backwards one', () => {
    const early = { ...wire.season, startsAt: '2026-12-10T00:00:00+00:00', salesEndAt: '2027-01-01T00:00:00+00:00',
      endsAt: '2027-01-07T00:00:00+00:00', claimsEndAt: '2027-01-14T00:00:00+00:00' };
    expect(parseSeasonPass({ ...wire, season: early, progress: null }).season?.salesEndAt).toBe('2027-01-01T00:00:00+00:00');
    const late = { ...early, salesEndAt: '2027-01-06T00:00:00+00:00' };
    expect(() => parseSeasonPass({ ...wire, season: late, progress: null })).toThrow();
    const backwards = { ...early, salesEndAt: '2026-12-10T00:00:00+00:00' };
    expect(() => parseSeasonPass({ ...wire, season: backwards, progress: null })).toThrow();
    const offBoundary = { ...early, salesEndAt: '2027-01-01T06:00:00+00:00' };
    expect(() => parseSeasonPass({ ...wire, season: offBoundary, progress: null })).toThrow();
  });

  // Patch 2.0.2, 8 December (SQL61): a pass may run 28 to 92 whole days, so the Winter pass can run to 31 January.
  it('accepts a pass of 28 to 92 whole days, counts its days, and refuses a shorter, longer or part-day one', () => {
    const season = (endsAt: string, claimsEndAt: string) => ({ ...wire.season, startsAt: '2026-12-06T00:00:00+00:00',
      salesEndAt: '2027-01-02T00:00:00+00:00', endsAt, claimsEndAt });
    const winter = parseSeasonPass({ ...wire, season: season('2027-02-01T00:00:00+00:00', '2027-02-08T00:00:00+00:00') });
    expect(winter.season?.endsAt).toBe('2027-02-01T00:00:00+00:00');
    expect(seasonDays(winter.season!)).toBe(57);
    expect(PASS_TEXT.dayCount(26, 57)).toBe('26 of 57 days claimed');
    expect(seasonDays(parseSeasonPass(wire).season!)).toBe(28);
    for (const [endsAt, claimsEndAt] of [['2027-01-03T00:00:00+00:00', '2027-01-10T00:00:00+00:00'],
      ['2027-03-09T00:00:00+00:00', '2027-03-16T00:00:00+00:00'], ['2027-02-01T12:00:00+00:00', '2027-02-08T12:00:00+00:00']]) {
      expect(() => parseSeasonPass({ ...wire, season: season(endsAt, claimsEndAt) }), endsAt).toThrow();
    }
    expect(parseSeasonPass({ ...wire, season: season('2027-03-08T00:00:00+00:00', '2027-03-15T00:00:00+00:00') }).season)
      .toMatchObject({ endsAt: '2027-03-08T00:00:00+00:00' });
  });

  it('reads the extended Winter pass on 8 December: 55 days left and up to 92 claimed, as the live server sends them', () => {
    // Would catch: day counts still capped at 28, which made the live game call the extended pass unavailable (8 Dec 2026, 13:13 UTC).
    const season = { ...wire.season, startsAt: '2026-12-06T00:00:00+00:00', salesEndAt: '2027-01-02T00:00:00+00:00',
      endsAt: '2027-02-01T00:00:00+00:00', claimsEndAt: '2027-02-08T00:00:00+00:00' };
    const live = parseSeasonPass({ ...wire, season, phase: 'sale', remainingDays: 55, progress: wire.progress && { ...wire.progress, claimedDays: 3 } });
    expect(live).toMatchObject({ phase: 'sale', remainingDays: 55 });
    if (wire.progress) expect(live.progress?.claimedDays).toBe(3);
    expect(parseSeasonPass({ ...wire, season, remainingDays: 92 }).remainingDays).toBe(92);
    if (wire.progress) expect(parseSeasonPass({ ...wire, season, progress: { ...wire.progress, claimedDays: 57 } }).progress?.claimedDays).toBe(57);
    expect(() => parseSeasonPass({ ...wire, season, remainingDays: 93 })).toThrow();
    if (wire.progress) expect(() => parseSeasonPass({ ...wire, season, progress: { ...wire.progress, claimedDays: 93 } })).toThrow();
  });
});

describe('Season pass Looks', () => {
  it('owned_deer_can_be_worn_and_follows: Looks offers the deer only when owned and projects it publicly', () => {
    const owned = ownerLooksOf({ banner: 'none', pet: 'christmas-deer', owned: ['christmas-deer'], bagSlotsBought: 0 });
    expect(owned).toMatchObject({ pet: 'christmas-deer', owned: ['christmas-deer'] });
    expect(ownerLooksOf({ banner: 'none', pet: 'christmas-deer', owned: [], bagSlotsBought: 0 })?.pet).toBeNull();
    expect(publicLooksOf({ banner: 'none', pet: 'christmas-deer' })).toEqual({ banner: null, pet: 'christmas-deer' });
    expect(looksFor({ ...ownerFixture, looks: owned })).toMatchObject({ pet: 'christmas-deer', pets: ['christmas-deer'] });
    expect(looksCommand({ ...ownerFixture, looks: ownerLooksOf({ banner: 'none', pet: null, owned: ['christmas-deer'], bagSlotsBought: 0 }) }, { pet: 'christmas-deer' }, wire.season.id))
      .toEqual({ kind: 'set-looks', operationId: wire.season.id, banner: 'none', pet: 'christmas-deer' });
    const unowned = { ...ownerFixture, looks: ownerLooksOf({ banner: 'none', pet: null, owned: [], bagSlotsBought: 0 }) };
    expect(looksCommand(unowned, { pet: 'christmas-deer' }, wire.season.id)).toBeNull();
    expect(looksText({ banner: null, pet: 'christmas-deer' })).toBe('Looks: Christmas deer.');
  });

  it('allows owned looks explicitly, projects only equipped variants, and refuses a revoked hound', () => {
    const looks = ownerLooksOf({ banner: 'oak-banner', pet: 'ember-hound', owned: ['oak-banner', 'pine-banner', 'invalid'], bagSlotsBought: 0 });
    expect(looks).toEqual({ banner: 'oak-banner', pet: null, owned: ['oak-banner', 'pine-banner'], bagSlotsBought: 0 });
    expect(publicLooksOf({ banner: 'ember-banner', pet: 'ember-hound', owned: ['oak-banner'] })).toEqual({ banner: 'ember-banner', pet: 'ember-hound' });
    const owner = { ...ownerFixture, looks };
    expect(looksCommand(owner, { pet: 'ember-hound' }, wire.season.id)).toBeNull();
    expect(looksCommand(owner, { banner: 'pine-banner' }, wire.season.id)).toEqual({
      kind: 'set-looks', operationId: wire.season.id, banner: 'pine-banner', pet: 'none',
    });
  });
});

it('checks a pending season order by its own order ID without starting another checkout', async () => {
  const orderId = 'c20a10ee-d860-40ae-8684-476ebaa74d4e';
  let release!: (value: CheckoutResult) => void;
  const checkout = vi.fn((_request: CheckoutRequest) => new Promise<CheckoutResult>(resolve => { release = resolve; }));
  const refresh = vi.fn(async () => {});
  const flow = createCheckoutFlow('season-pass-winter', {
    checkout, read: async () => ({ catalog: [], orders: [], checkoutOpen: false }), refresh, navigate: () => false,
  }, { state: 'pending', orderId });
  const check = flow.check();
  await flow.check();
  expect(flow.snapshot().state).toBe('confirming');
  expect(checkout).toHaveBeenCalledExactlyOnceWith({ action: 'check', orderId });
  release({ ok: true, orderId, status: 'paid' });
  await check;
  expect(refresh).toHaveBeenCalledTimes(1);
});
