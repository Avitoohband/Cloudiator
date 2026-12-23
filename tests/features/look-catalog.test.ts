import { describe, expect, it } from 'vitest';
import { ownerFixture } from '../fixtures/domain';
import { looksCommand } from '../../src/features/character/looks';
import { lookByKey, lookCatalog, lookForReward, takeOffChoice } from '../../src/features/character/look-catalog';
import { SEASON_REWARDS, type SeasonPass, type SeasonRewardSku, type SeasonSku } from '../../src/lib/api/season-pass';

type Owner = typeof ownerFixture;
const withLooks = (owned: string[], worn: Partial<{ banner: string; pet: string; skin: string | null }> = {}): Owner =>
  ({ ...ownerFixture, looks: { banner: 'none', pet: null, skin: null, owned, bagSlotsBought: 0, ...worn } } as Owner);

const rewards = (Object.keys(SEASON_REWARDS) as SeasonRewardSku[]).map(sku =>
  ({ track: SEASON_REWARDS[sku].track, milestoneId: sku, requiredDays: SEASON_REWARDS[sku].requiredDays, sku }));
function pass(phase: SeasonPass['phase'], claimable: SeasonRewardSku[] = ['oak-banner'], claimedDays = 7): SeasonPass {
  return { phase, utcDay: '2026-12-10', remainingDays: 50, checkoutOpen: true,
    season: { id: '00000000-0000-4000-8000-000000000001', title: 'Winter pass', sku: 'season-pass-winter-2026' as SeasonSku,
      startsAt: '2026-12-01T00:00:00Z', salesEndAt: '2027-01-20T00:00:00Z', endsAt: '2027-01-31T00:00:00Z', claimsEndAt: '2027-02-07T00:00:00Z',
      amountMinor: 499, currency: 'USD', rewards },
    progress: { claimedDays, dayClaimable: false, claimedToday: true, access: 'none',
      rewards: rewards.map(reward => ({ ...reward, claimed: false, claimable: claimable.includes(reward.sku) })) } };
}

describe('the look catalog behind Wear, Cosmetics and the Inventory chip', () => {
  it('marks an owned, worn pass banner and wears it by its own id', () => {
    const oak = lookByKey(lookCatalog(withLooks(['oak-banner'], { banner: 'oak-banner' }), null), 'oak-banner');
    expect(oak).toMatchObject({ kind: 'banner', name: 'Oak banner', owned: true, worn: true, choice: { banner: 'oak-banner' } });
  });
  it('shows unowned pass rewards only while a pass is on sale or active', () => {
    const owner = withLooks([]);
    expect(lookByKey(lookCatalog(owner, null), 'pine-banner')).toBeUndefined();
    expect(lookByKey(lookCatalog(owner, pass('grace')), 'pine-banner')).toBeUndefined();
    expect(lookByKey(lookCatalog(owner, pass('archived')), 'christmas-deer')).toBeUndefined();
    expect(lookByKey(lookCatalog(owner, pass('active')), 'pine-banner')).toBeDefined();
    expect(lookByKey(lookCatalog(withLooks(['ember-hound']), null), 'ember-hound')).toMatchObject({ owned: true });
  });
  it('says whether a pass reward can be claimed, opens later or needs the cosmetic track', () => {
    const looks = lookCatalog(withLooks([]), pass('active'));
    expect(lookByKey(looks, 'oak-banner')?.source).toEqual({ from: 'pass', day: 7, state: 'claim' });
    expect(lookByKey(looks, 'pine-banner')?.source).toEqual({ from: 'pass', day: 21, state: 'later' });
    expect(lookByKey(looks, 'ember-banner')?.source).toEqual({ from: 'pass', day: 7, state: 'track' });
  });
  it('lists the Arena banner only for its owners', () => {
    expect(lookByKey(lookCatalog(withLooks([]), null), 'arena-banner')).toBeUndefined();
    const arena = { ...withLooks([]), ownedCosmetics: [{ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' as const }] };
    expect(lookByKey(lookCatalog(arena, null), 'arena-banner')).toMatchObject({ owned: true, choice: { banner: 'arena' }, source: { from: 'arena' } });
  });
  it('lists an unowned event skin only while its event sells it (final review Important 2)', () => {
    expect(lookByKey(lookCatalog(withLooks([]), pass('active')), 'frostbell-legionary')?.source).toMatchObject({ from: 'pass', day: 14 });
    for (const key of ['frostbell-legionary', 'saturnalia-reveler', 'yule-night-watch', 'copper-lantern']) expect(lookByKey(lookCatalog(withLooks([]), null), key)).toBeUndefined();
    const sale = new Set(['skin:yule-night-watch', 'skin:frostbell-legionary']);
    expect(lookByKey(lookCatalog(withLooks([]), null, sale), 'yule-night-watch')?.source).toEqual({ from: 'shop', tab: 'featured' });
    expect(lookByKey(lookCatalog(withLooks([]), null, sale), 'frostbell-legionary')?.source).toEqual({ from: 'shop', tab: 'featured' });
    expect(lookByKey(lookCatalog(withLooks([]), null, sale), 'copper-lantern')).toBeUndefined();
    expect(lookByKey(lookCatalog(withLooks(['skin:copper-lantern']), null), 'copper-lantern')).toMatchObject({ owned: true });
    expect(lookByKey(lookCatalog(withLooks([]), null), 'ashroad-ronin')?.source).toEqual({ from: 'shop', tab: 'skins' });
    expect(lookByKey(lookCatalog(withLooks([]), null), 'camp-dog')?.source).toEqual({ from: 'shop', tab: 'pets' });
    expect(lookByKey(lookCatalog(withLooks([]), null), 'supporter-banner')).toMatchObject({ choice: { banner: 'supporter' }, source: { from: 'shop', tab: 'featured' } });
  });
  it('orders each kind: worn, owned, to claim, later, then the shop', () => {
    const owner = withLooks(['camp-dog', 'skin:saturnalia-reveler', 'skin:ashroad-ronin'], { pet: 'camp-dog', skin: 'saturnalia-reveler' });
    const looks = lookCatalog(owner, pass('active', ['oak-banner']));
    expect(looks.filter(look => look.kind === 'banner').map(look => look.key)).toEqual(['oak-banner', 'pine-banner', 'ember-banner', 'supporter-banner']);
    // 2.0.7: the cats and the owl follow, from the shop.
    expect(looks.filter(look => look.kind === 'pet').map(look => look.key)).toEqual(['camp-dog', 'ember-hound', 'christmas-deer', 'winged-cat', 'tabby-cat', 'owl']);
    expect(looks.filter(look => look.kind === 'skin').map(look => look.key).slice(0, 3)).toEqual(['saturnalia-reveler', 'ashroad-ronin', 'frostbell-legionary']);
  });
  it('maps a pass reward to its look and takes a kind off', () => {
    expect(lookForReward('skin:frostbell-legionary')).toBe('frostbell-legionary');
    expect(lookForReward('oak-banner')).toBe('oak-banner');
    expect(lookForReward('winter-supporter')).toBeNull();
    expect(takeOffChoice('banner')).toEqual({ banner: 'none' });
    expect(takeOffChoice('pet')).toEqual({ pet: 'none' });
    expect(takeOffChoice('skin')).toEqual({ skin: null });
  });
});

describe('LooksChoice carries the 2.0.4 extras', () => {
  const op = '11111111-1111-4111-8111-111111111111';
  const owner = (looks: object): Owner => ({ ...ownerFixture, looks: { banner: 'none', pet: null, skin: null, owned: ['weapon-skin:firebird-sword'], bagSlotsBought: 0, ...looks } } as Owner);
  it('sends a changed extra, and nothing for the same one or a weapon skin the player does not own', () => {
    expect(looksCommand(owner({}), { weaponSkin: 'firebird-sword' }, op)).toEqual({ kind: 'set-looks', operationId: op, weaponSkin: 'firebird-sword' });
    expect(looksCommand(owner({ weaponSkin: 'firebird-sword' }), { weaponSkin: 'firebird-sword' }, op)).toBeNull();
    expect(looksCommand(owner({}), { weaponSkin: 'frostglass-axe' }, op)).toBeNull();
    expect(looksCommand(owner({ showWeapon: true }), { showWeapon: true }, op)).toBeNull();
    expect(looksCommand(owner({}), { showShield: true, armorDye: 'gold' }, op)).toMatchObject({ showShield: true, armorDye: 'gold' });
    expect(looksCommand(owner({ armorDye: { color: 'gold', endsAtMs: 5 } }), { armorDye: null }, op)).toMatchObject({ armorDye: null });
  });
});

describe('2.0.7: the cats and the owl in the look catalog', () => {
  it('lists the winged cat, the tabby cat and the owl as shop pets, worn and owned as the account has them', () => {
    const looks = lookCatalog(withLooks(['owl'], { pet: 'owl' }), null);
    expect(looks.filter(look => look.kind === 'pet').map(look => look.key)).toEqual(['owl', 'camp-dog', 'winged-cat', 'tabby-cat']);
    expect(lookByKey(looks, 'owl')).toMatchObject({ name: 'Owl', owned: true, worn: true, choice: { pet: 'owl' }, source: { from: 'shop', tab: 'pets' } });
    expect(lookByKey(looks, 'winged-cat')).toMatchObject({ name: 'Winged cat', owned: false, worn: false, source: { from: 'shop', tab: 'pets' } });
    expect(looksCommand(withLooks(['owl']), lookByKey(looks, 'owl')!.choice, '11111111-1111-4111-8111-111111111111')).toMatchObject({ pet: 'owl' });
  });
});
