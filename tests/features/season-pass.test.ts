import { describe, expect, it, vi } from 'vitest';
import { parseSeasonPass, SEASON_REWARDS } from '../../src/lib/api/season-pass';
import { PASS_TEXT, reachableMilestones, seasonReady, seasonUtcBoundary } from '../../src/features/season-pass/season-pass-text';
import { looksCommand, looksFor } from '../../src/features/character/looks';
import { ownerLooksOf, publicLooksOf } from '../../src/lib/api/looks';
import { looksText } from '../../src/features/showoff/showoff-text';
import { createCheckoutFlow } from '../../src/features/supporter/useCheckout';
import type { CheckoutRequest, CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';
import { ownerFixture } from '../fixtures/domain';

const milestones = [
  { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
  { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' },
  { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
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
    expect(reachableMilestones(pass)).toEqual({ earned: true, upcoming: [21] });
    expect(reachableMilestones(parseSeasonPass({ ...wire, remainingDays: 7 })).upcoming).toEqual([]);
    expect(seasonUtcBoundary(pass.season!.endsAt, pass.utcDay)).toBe('29 December, 00:00 UTC');
    expect(seasonUtcBoundary(pass.season!.claimsEndAt, pass.utcDay)).toBe('5 January 2027, 00:00 UTC');
    expect(PASS_TEXT.dayClaimed).toBe('Day claimed. Come back after 00:00 UTC.');
  });

  it('keeps visitor previews public and refuses mismatched reward identities', () => {
    const visitor = parseSeasonPass({ ...wire, progress: null });
    expect(visitor.season?.rewards.map(reward => reward.sku)).toEqual(['oak-banner', 'pine-banner', 'ember-banner', 'ember-hound', 'christmas-deer']);
    expect(seasonReady(visitor)).toBe(false);
    const tampered = structuredClone(wire);
    tampered.progress.rewards[0].sku = 'ember-hound';
    expect(() => parseSeasonPass(tampered)).toThrow();
  });

  it('accepts exactly the five published milestones and refuses an unknown sixth', () => {
    expect(parseSeasonPass(wire).season?.rewards).toHaveLength(5);
    const sixth = { track: 'cosmetic', milestoneId: 'gold-hound', requiredDays: 25, sku: 'gold-hound' };
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: [...milestones, sixth] } })).toThrow();
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: milestones.slice(0, 4) } })).toThrow();
    const wrongDay = milestones.map(row => row.sku === 'christmas-deer' ? { ...row, requiredDays: 21 } : row);
    expect(() => parseSeasonPass({ ...wire, season: { ...wire.season, rewards: wrongDay } })).toThrow();
  });

  it('pass_shows_deer_at_25_days: the cosmetic track lists Ember banner 7, Ember hound 21, Christmas deer 25', () => {
    const cosmetic = parseSeasonPass(wire).season!.rewards.filter(reward => reward.track === 'cosmetic')
      .sort((a, b) => a.requiredDays - b.requiredDays).map(reward => [reward.sku, reward.requiredDays]);
    expect(cosmetic).toEqual([['ember-banner', 7], ['ember-hound', 21], ['christmas-deer', 25]]);
    expect(SEASON_REWARDS['christmas-deer'].name).toBe('Christmas deer');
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
