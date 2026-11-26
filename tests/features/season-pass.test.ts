import { describe, expect, it, vi } from 'vitest';
import { parseSeasonPass } from '../../src/lib/api/season-pass';
import { PASS_TEXT, reachableMilestones, seasonReady, seasonUtcBoundary } from '../../src/features/season-pass/season-pass-text';
import { looksCommand } from '../../src/features/character/looks';
import { ownerLooksOf, publicLooksOf } from '../../src/lib/api/looks';
import { createCheckoutFlow } from '../../src/features/supporter/useCheckout';
import type { CheckoutRequest, CheckoutResult } from '../../supabase/functions/_shared/contracts/payments';
import { ownerFixture } from '../fixtures/domain';

const milestones = [
  { track: 'free', milestoneId: 'oak-banner', requiredDays: 7, sku: 'oak-banner' },
  { track: 'free', milestoneId: 'pine-banner', requiredDays: 21, sku: 'pine-banner' },
  { track: 'cosmetic', milestoneId: 'ember-banner', requiredDays: 7, sku: 'ember-banner' },
  { track: 'cosmetic', milestoneId: 'ember-hound', requiredDays: 21, sku: 'ember-hound' },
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
    expect(visitor.season?.rewards.map(reward => reward.sku)).toEqual(['oak-banner', 'pine-banner', 'ember-banner', 'ember-hound']);
    expect(seasonReady(visitor)).toBe(false);
    const tampered = structuredClone(wire);
    tampered.progress.rewards[0].sku = 'ember-hound';
    expect(() => parseSeasonPass(tampered)).toThrow();
  });
});

describe('Season pass Looks', () => {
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
