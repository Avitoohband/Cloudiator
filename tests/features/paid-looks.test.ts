import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ownerFixture } from '../fixtures/domain';
import { CosmeticsTab } from '../../src/features/character/CosmeticsTab';
import { looksFor, looksCommand, profileBanner, withOwnerLooks } from '../../src/features/character/looks';
import { publicLooksOf, ownerLooksOf } from '../../src/lib/api/looks';
import { worldFixture } from '../fixtures/domain';
import { WornEquipment } from '../../src/features/character/WornEquipment';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
import { CharacterPanel, COSMETICS_SECTION, GLADIATOR_SECTIONS } from '../../src/features/character/CharacterPanel';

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
    ['Banner', 'Supporter Banner'],
    ['Pet', 'Camp dog'],
  ])('shows an owned %s as None with Wear when the look is taken off (2.0.3 Cosmetics)', (slot, name) => {
    const owner: typeof ownerFixture = { ...ownerFixture, looks: { banner: 'none', pet: null, owned: ['supporter-banner', 'camp-dog'], bagSlotsBought: 0 } };
    const html = renderToStaticMarkup(createElement(CosmeticsTab, { owner, send: async () => ({ ok: true as const, value: null }), openShop: () => {} }));
    expect(html).toMatch(new RegExp(`data-worn-slot="${slot.toLowerCase()}"[^]*?<b>${slot}</b><small>None</small>`));
    expect(html).toContain(`aria-label="Wear, ${name}"`);
  });
  it('sends no no-op or unowned selection and preserves the other row in a command', () => {
    expect(looksCommand(arenaOwner, { banner: 'arena' }, operationId)).toBeNull();
    expect(looksCommand(arenaOwner, { pet: 'camp-dog' }, operationId)).toBeNull();
    expect(looksCommand(arenaOwner, { banner: 'none' }, operationId)).toEqual({ kind: 'set-looks', banner: 'none', pet: 'none', operationId });
  });
  it('shows shop links for unowned looks, Wear only for owned ones, the foot and an optional Showoff action (2.0.3 Cosmetics)', () => {
    const props = { owner: { ...ownerFixture, ownedCosmetics: [] }, send: async () => ({ ok: true as const, value: null }), openShop: () => {} };
    const html = renderToStaticMarkup(createElement(CosmeticsTab, props)).replace(/<!--.*?-->/g, '');
    expect(html).toContain('Looks give no combat bonus.'); expect(html).toMatch(/<b>Pet<\/b><small>None<\/small>/);
    expect(html).toContain('aria-label="Supporter Banner: see it in the Supporter shop"'); expect(html).toContain('aria-label="Camp dog: see it in the Supporter shop"');
    expect(html).not.toContain('Wear, Supporter Banner'); expect(html).not.toContain('Open my Showoff card');
    expect(html).not.toContain('Arena banner');
    const owned = { ...arenaOwner, looks: { banner: 'supporter' as const, pet: 'camp-dog' as const, owned: ['supporter-banner', 'camp-dog'] as ('supporter-banner' | 'camp-dog')[], bagSlotsBought: 0 } };
    const worn = renderToStaticMarkup(createElement(CosmeticsTab, { ...props, owner: owned, openShowoff: () => {} })).replace(/<!--.*?-->/g, '');
    expect(worn).toMatch(/<b>Banner<\/b><small>Supporter Banner<\/small>/); expect(worn).toMatch(/<b>Pet<\/b><small>Camp dog<\/small>/);
    expect(worn).toContain('aria-label="Wear, Arena banner"'); expect(worn).toContain('✦ Open my Showoff card'); expect(worn).toContain('aria-label="Take off, Camp dog"');
  });
  it('uses equipped public Looks on every profile and the old boolean only when Looks is absent', () => {
    expect(profileBanner({ banner: 'supporter', pet: null }, true)).toBe('supporter');
    expect(profileBanner({ banner: null, pet: null }, true)).toBeNull();
    expect(profileBanner(undefined, true)).toBe('arena'); expect(profileBanner(undefined, false)).toBeNull();
  });
  it('places Looks in My gladiator’s own Cosmetics section after Worn equipment, which links to it (2.0.4 part 3; a tab beside Gear in 2.0.3)', () => {
    expect(GLADIATOR_SECTIONS.map(section => section.id).slice(4, 7)).toEqual(['worn', 'cosmetics', 'build']);
    const html = renderToStaticMarkup(createElement(WornEquipment, { owner: ownerFixture, gateway: {} as GameGateway, refresh: async () => {}, clock: createDisplayClock(), onCosmetics: () => {} }));
    expect(html).not.toContain('role="tablist"');
    expect(html).toContain('Banners, pets and skins are in');
  });
  it('threads the owner Showoff opener through My gladiator into its Cosmetics section', () => {
    const props = { viewer: 'player' as const, session: { status: 'loading' as const, userId: null, expiresAtMs: null }, owner: ownerFixture, ownerError: null, slotIndex: 0,
      clock: createDisplayClock(), gateway: {} as GameGateway, fixture: true, section: COSMETICS_SECTION, previewFailed: false, refreshOwner: async () => {}, onCreate() {}, openShop() {}, openShowoff() {}, cosmeticsRequest: 1 };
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

describe('2.0.7: the cats and the owl in Looks', () => {
  const looks = (owned: string[], pet: string | null = null) => ({ ...ownerFixture, looks: ownerLooksOf({ banner: 'none', pet, skin: null, owned, bagSlotsBought: 0 }) });
  it('wears any of the six pets the account owns, and never one it does not', () => {
    const owner = looks(['winged-cat', 'owl', 'camp-dog'], 'owl');
    expect(looksFor(owner)).toMatchObject({ pet: 'owl', pets: ['camp-dog', 'winged-cat', 'owl'], dog: true });
    expect(looksCommand(owner, { pet: 'winged-cat' }, operationId)).toEqual({ kind: 'set-looks', operationId, pet: 'winged-cat' });
    expect(looksCommand(owner, { pet: 'tabby-cat' }, operationId)).toBeNull();
    expect(looksFor(looks(['winged-cat'], 'tabby-cat')).pet).toBe('none');
  });
  it('keeps the owner\'s worn coat and the pet left in camp when an owner read changes another look', () => {
    const raw = { banner: 'supporter', pet: 'winged-cat', skin: null, owned: ['supporter-banner', 'winged-cat', 'coat:winged-cat:rose'], bagSlotsBought: 0,
      pets: { 'winged-cat': { name: 'Mochi', lines: [], coat: 'rose' } } };
    const owner = { ...ownerFixture, looks: ownerLooksOf(raw) };
    const shown = { banner: 'supporter', pet: 'winged-cat', petCoat: 'rose', petInCamp: true, skin: null } as const;
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], gladiatorId: owner.gladiatorId, looks: shown }] };
    expect(withOwnerLooks(world, owner)).toBe(world);
    // The banner is taken off before the public world catches up: the coat and the pet in camp stay.
    const off = { ...owner, looks: ownerLooksOf({ ...raw, banner: 'none' }) };
    expect(withOwnerLooks(world, off)?.actors[0].looks).toEqual({ ...shown, banner: null });
    // A coat saved at home shows on the owner's own pet at once.
    const ink = { ...owner, looks: ownerLooksOf({ ...raw, owned: [...raw.owned, 'coat:winged-cat:ink'], pets: { 'winged-cat': { name: 'Mochi', lines: [], coat: 'ink' } } }) };
    expect(withOwnerLooks({ ...world, actors: [{ ...world.actors[0], looks: { ...shown, petInCamp: undefined } }] }, ink)?.actors[0].looks)
      .toEqual({ banner: 'supporter', pet: 'winged-cat', petCoat: 'ink', skin: null });
    // Another pet: its own coat, and it is not the one left in camp.
    const owl = { ...owner, looks: ownerLooksOf({ ...raw, pet: 'owl', owned: [...raw.owned, 'owl'] }) };
    expect(withOwnerLooks(world, owl)?.actors[0].looks).toEqual({ banner: 'supporter', pet: 'owl', skin: null });
  });
  it('keeps the world\'s weapon look, shown weapon and shield and dyes through a coat change (final review)', () => {
    const raw = { banner: 'none', pet: 'winged-cat', skin: null, owned: ['winged-cat', 'coat:winged-cat:rose', 'coat:winged-cat:ink'], bagSlotsBought: 0,
      pets: { 'winged-cat': { name: 'Mochi', lines: [], coat: 'rose' } } };
    const worn = { weaponSkin: 'firebird-sword', armorDye: { color: 'crimson', endsAtMs: 9e12 }, weaponDye: { color: 'jade', endsAtMs: 9e12 }, showWeapon: true, showShield: true } as const;
    const shown = { banner: null, pet: 'winged-cat', petCoat: 'rose', skin: null, ...worn } as const;
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], location: 'training' as const, startsAtMs: null, looks: shown }] };
    const ink = { ...ownerFixture, gladiatorId: world.actors[0].gladiatorId,
      looks: ownerLooksOf({ ...raw, pets: { 'winged-cat': { name: 'Mochi', lines: [], coat: 'ink' } } }) };
    // The coat Save shows the new coat at once; nothing the owner state does not decide is dropped until the world read catches up.
    expect(withOwnerLooks(world, ink)?.actors[0].looks).toEqual({ ...shown, petCoat: 'ink' });
    // Taking the pet off drops its coat and its place in camp, and still keeps the rest.
    const none = { ...ink, looks: ownerLooksOf({ ...raw, pet: null }) };
    const inCamp = { ...world, actors: [{ ...world.actors[0], looks: { ...shown, petInCamp: true } }] };
    expect(withOwnerLooks(inCamp, none)?.actors[0].looks).toEqual({ banner: null, pet: null, skin: null, ...worn });
  });
});
