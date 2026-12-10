import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ownerFixture } from '../fixtures/domain';
import { SeasonPassDialog } from '../../src/features/season-pass/SeasonPassCard';
import type { SeasonClaim, SeasonPassView } from '../../src/features/season-pass/useSeasonPass';
import { SEASON_REWARDS, type SeasonPass, type SeasonRewardSku, type SeasonSku } from '../../src/lib/api/season-pass';

type Owner = typeof ownerFixture;
const owner = (owned: string[], banner = 'none'): Owner => ({ ...ownerFixture, looks: { banner, pet: null, skin: null, owned, bagSlotsBought: 0 } } as Owner);
const rewards = (Object.keys(SEASON_REWARDS) as SeasonRewardSku[]).map(sku =>
  ({ track: SEASON_REWARDS[sku].track, milestoneId: sku, requiredDays: SEASON_REWARDS[sku].requiredDays, sku }));
const pass: SeasonPass = { phase: 'active', utcDay: '2026-12-10', remainingDays: 50, checkoutOpen: true,
  season: { id: '00000000-0000-4000-8000-000000000001', title: 'Winter pass', sku: 'season-pass-winter-2026' as SeasonSku,
    startsAt: '2026-12-01T00:00:00Z', salesEndAt: '2027-01-20T00:00:00Z', endsAt: '2027-01-31T00:00:00Z', claimsEndAt: '2027-02-07T00:00:00Z',
    amountMinor: 499, currency: 'USD', rewards },
  progress: { claimedDays: 7, dayClaimable: false, claimedToday: true, access: 'active',
    rewards: rewards.map(reward => ({ ...reward, claimed: reward.sku === 'oak-banner' || reward.sku === 'winter-supporter', claimable: false })) } };
const view = { pass, failed: false, refresh: async () => pass } as unknown as SeasonPassView;
const claim = { pending: null, outcome: null, claim: async () => {} } as unknown as SeasonClaim;
const send = async () => ({ ok: true as const, value: null });
const render = (track: 'free' | 'cosmetic', who: Owner) => renderToStaticMarkup(createElement(SeasonPassDialog, {
  id: 'pass', view, track, selectTrack() {}, claim, onClose() {}, onLooks() {}, wear: { owner: who, send } })).replace(/<!--.*?-->/g, '');

const text = (html: string) => html.replace(/<[^>]+>/g, '');

describe('Wear in the gift menu after a claim', () => {
  it('offers Wear on a claimed banner the player is not wearing', () => {
    const html = render('free', owner(['oak-banner']));
    expect(text(html)).toContain('✓ Claimed');
    expect(html).toMatch(/<button[^>]*aria-label="Wear, Oak banner"[^>]*>Wear<\/button>/);
    expect(html).not.toContain('In Looks');
  });
  it('shows Wearing and Take off once it is on', () => {
    const html = render('free', owner(['oak-banner'], 'oak-banner'));
    expect(text(html)).toContain('✓ Wearing');
    expect(html).toMatch(/<button[^>]*aria-label="Take off, Oak banner"[^>]*>Take off<\/button>/);
    expect(html).not.toContain('Wear, Oak banner');
  });
  it('keeps a title at Claimed, with nothing to wear', () => {
    const html = render('cosmetic', owner(['oak-banner']));
    expect(text(html)).toContain('✓ Claimed');
    expect(html).not.toContain('Wear, Winter Supporter');
  });
  it('leads to every look under the rewards', () => {
    expect(text(render('free', owner([])))).toContain('All your banners, pets and skins: My gladiator › Cosmetics ›');
  });
});
