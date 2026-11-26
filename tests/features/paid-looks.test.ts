import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ownerFixture } from '../fixtures/domain';
import { LooksBlock } from '../../src/features/character/LooksBlock';
import { looksFor, looksCommand, profileBanner, withOwnerLooks } from '../../src/features/character/looks';
import { publicLooksOf, ownerLooksOf } from '../../src/lib/api/looks';
import { worldFixture } from '../fixtures/domain';
import { WornEquipment } from '../../src/features/character/WornEquipment';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
import { CharacterPanel } from '../../src/features/character/CharacterPanel';

const operationId = '11111111-1111-4111-8111-111111111111';
describe('equipped paid Looks and legacy Arena ownership', () => {
  const arenaOwner = { ...ownerFixture, ownedCosmetics: [{ catalogId: 'banner', catalogVersion: 'v1', binding: 'bound' as const }] };
  it('keeps an old Arena banner until an explicit choice, including None', () => {
    expect(looksFor(arenaOwner)).toMatchObject({ banner: 'arena', pet: 'none', arena: true });
    expect(looksFor({ ...arenaOwner, looks: { banner: 'none', pet: null, owned: [], bagSlotsBought: 0 } }).banner).toBe('none');
  });
  it('offers equipped paid looks only while their entitlement is active', () => {
    expect(looksFor({ ...arenaOwner, looks: { banner: 'supporter', pet: 'camp-dog', owned: [], bagSlotsBought: 0 } })).toMatchObject({ banner: 'none', pet: 'none' });
    expect(looksFor({ ...arenaOwner, looks: { banner: 'supporter', pet: 'camp-dog', owned: ['supporter-banner', 'camp-dog'], bagSlotsBought: 0 } })).toMatchObject({ banner: 'supporter', pet: 'camp-dog' });
  });
  it.each([
    ['Banner', 'None · you own the Supporter Banner'],
    ['Pet', 'None · you own the camp dog'],
  ])('describes an owned %s row as None when the look is taken off', (row, text) => {
    const owner: typeof ownerFixture = { ...ownerFixture, looks: { banner: 'none', pet: null, owned: ['supporter-banner', 'camp-dog'], bagSlotsBought: 0 } };
    const html = renderToStaticMarkup(createElement(LooksBlock, { owner, send: async () => ({ ok: true as const, value: null }), openShop: () => {} }));
    expect(html).toContain(`<h5>${row}</h5><p>${text}</p>`);
  });
  it('sends no no-op or unowned selection and preserves the other row in a command', () => {
    expect(looksCommand(arenaOwner, { banner: 'arena' }, operationId)).toBeNull();
    expect(looksCommand(arenaOwner, { pet: 'camp-dog' }, operationId)).toBeNull();
    expect(looksCommand(arenaOwner, { banner: 'none' }, operationId)).toEqual({ kind: 'set-looks', banner: 'none', pet: 'none', operationId });
  });
  it('shows pre-purchase links, owned chips only, the exact foot and an optional Showoff action', () => {
    const props = { owner: { ...ownerFixture, ownedCosmetics: [] }, send: async () => ({ ok: true as const, value: null }), openShop: () => {} };
    const html = renderToStaticMarkup(createElement(LooksBlock, props)).replace(/<!--.*?-->/g, '');
    expect(html).toContain('Looks'); expect(html).toContain('No combat bonus'); expect(html).toContain('No pet yet');
    expect(html).toContain('Supporter Banner: in the Supporter shop ›'); expect(html).toContain('Camp dog: in the Supporter shop ›');
    expect(html).toContain('Choose None to take one off.'); expect(html).not.toContain('Open my Showoff card');
    expect(html).not.toContain('Skins and dyes will join them here.');
    expect(html).not.toContain('>Arena banner</button>');
    const owned = { ...arenaOwner, looks: { banner: 'supporter' as const, pet: 'camp-dog' as const, owned: ['supporter-banner', 'camp-dog'] as ('supporter-banner' | 'camp-dog')[], bagSlotsBought: 0 } };
    const worn = renderToStaticMarkup(createElement(LooksBlock, { ...props, owner: owned, openShowoff: () => {} })).replace(/<!--.*?-->/g, '');
    expect(worn).toContain('Supporter Banner · on your gladiator card and Showoff card'); expect(worn).toContain('Camp dog · follows your gladiator in the camp');
    expect(worn).toContain('>Arena banner</button>'); expect(worn).toContain('✦ Open my Showoff card'); expect(worn).toContain('aria-pressed="true"');
  });
  it('uses equipped public Looks on every profile and the old boolean only when Looks is absent', () => {
    expect(profileBanner({ banner: 'supporter', pet: null }, true)).toBe('supporter');
    expect(profileBanner({ banner: null, pet: null }, true)).toBeNull();
    expect(profileBanner(undefined, true)).toBe('arena'); expect(profileBanner(undefined, false)).toBeNull();
  });
  it('places Looks under the gear slots, without a sixth My gladiator section', () => {
    const html = renderToStaticMarkup(createElement(WornEquipment, { owner: ownerFixture, gateway: {} as GameGateway, refresh: async () => {}, clock: createDisplayClock(), openShop: () => {} }));
    expect(html.indexOf('>Looks</h4>')).toBeGreaterThan(html.indexOf('data-slot-row'));
    expect(html).toContain('Supporter Banner: in the Supporter shop');
  });
  it('threads the owner Showoff opener through My gladiator and Worn equipment into Looks', () => {
    const props = { viewer: 'player' as const, session: { status: 'loading' as const, userId: null, expiresAtMs: null }, owner: ownerFixture, ownerError: null, slotIndex: 0,
      clock: createDisplayClock(), gateway: {} as GameGateway, fixture: true, section: 3, previewFailed: false, refreshOwner: async () => {}, onCreate() {}, openShop() {}, openShowoff() {} };
    const html = renderToStaticMarkup(createElement(CharacterPanel, props));
    expect(html).toContain('✦ Open my Showoff card');
  });
  it('removes an owned pet on the next owner read even before a public world read catches up', () => {
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], looks: { banner: null, pet: 'camp-dog' as const } }] };
    const owner = { ...ownerFixture, looks: { banner: 'none' as const, pet: null, owned: [], bagSlotsBought: 0 } };
    const shown = withOwnerLooks(world, owner)!;
    expect(shown.actors[0].looks).toEqual({ banner: null, pet: null }); expect(Object.keys(shown.actors[0].looks!)).toEqual(['banner', 'pet']);
    expect(world.actors[0].looks.pet).toBe('camp-dog'); expect(withOwnerLooks(world, null)).toBe(world);
  });
  it('reads a small known Looks DTO and never promotes unknown or unowned choices', () => {
    expect(publicLooksOf({ banner: 'supporter', pet: 'camp-dog', ownerId: 'private' })).toEqual({ banner: 'supporter', pet: 'camp-dog' });
    expect(publicLooksOf({ banner: 'unknown', pet: 'unknown' })).toEqual({ banner: null, pet: null });
    expect(publicLooksOf(undefined)).toBeUndefined();
    expect(ownerLooksOf({ banner: 'supporter', pet: 'camp-dog', owned: ['unknown', 'camp-dog', 'camp-dog'], bagSlotsBought: 99 })).toEqual({ banner: 'none', pet: 'camp-dog', owned: ['camp-dog'], bagSlotsBought: 0 });
  });
  it('keeps an equipped season banner and hound when changing or refunding a skin', () => {
    const raw = { banner: 'oak-banner', pet: 'ember-hound', skin: 'ashroad-ronin',
      owned: ['oak-banner', 'ember-hound', 'skin:ashroad-ronin'], bagSlotsBought: 0 };
    const owner = { ...ownerFixture, looks: ownerLooksOf(raw) };
    expect(looksFor(owner)).toMatchObject({ banner: 'oak-banner', pet: 'ember-hound', skin: 'ashroad-ronin', seasonBanners: ['oak-banner'] });
    expect(looksCommand(owner, { skin: null }, operationId)).toEqual({ kind: 'set-looks', operationId, skin: null });
    expect(looksCommand(owner, { banner: 'pine-banner' }, operationId)).toBeNull();
    expect(looksCommand(owner, { pet: 'none' }, operationId)).toEqual({ kind: 'set-looks', operationId, pet: 'none' });
    const shown = { banner: 'oak-banner', pet: 'ember-hound', skin: 'ashroad-ronin' } as const;
    expect(publicLooksOf(raw)).toEqual(shown);
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], gladiatorId: owner.gladiatorId, looks: shown }] };
    const refunded = { ...owner, looks: ownerLooksOf({ ...raw, skin: null, owned: ['oak-banner', 'ember-hound'], refundedSkin: 'ashroad-ronin' }) };
    expect(withOwnerLooks(world, refunded)?.actors[0].looks).toEqual({ ...shown, skin: null });
  });
});
