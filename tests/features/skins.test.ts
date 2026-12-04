import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { PublicActor } from '@contracts/reads';
import { parseCommand } from '../../supabase/functions/_shared/backend/commands';
import { CHRISTMAS_SKIN_IDS, EVENT_SKIN_SKUS, SKINS, isEventSkinSku, isSkinId, isSkinSku } from '../../supabase/functions/_shared/domain/skins';
import { SKU_NAMES } from '../../supabase/functions/_shared/contracts/payments';
import { ownerFixture, worldFixture } from '../fixtures/domain';
import { LooksBlock } from '../../src/features/character/LooksBlock';
import { looksCommand, looksFor, skinRefundTransition, withOwnerLooks } from '../../src/features/character/looks';
import { showoffLooksOf } from '../../src/features/showoff/ShowoffCard';
import { planActorRoutine } from '../../src/game/actors';
import { ownerLooksOf, publicLooksOf } from '../../src/lib/api/looks';

const operationId = '11111111-1111-4111-8111-111111111111';
const ashroad = 'ashroad-ronin' as const;
const command = { kind: 'set-looks', operationId };
const owned = [`skin:${ashroad}` as const, 'camp-dog' as const];
const wearing = { ...ownerFixture, looks: { banner: 'none' as const, pet: 'camp-dog' as const, owned, bagSlotsBought: 0, skin: ashroad } };
const previousWear = { gladiatorId: wearing.gladiatorId, skin: ashroad };

describe('account-owned skins', () => {
  it('recognizes the three launch originals and the event skins by their exact paid SKUs', () => {
    expect(Object.values(SKINS).map(skin => skin.sku)).toEqual(['skin:ashroad-ronin', 'skin:threadstep-ninja', 'skin:bellgrove-guardian', 'skin:copper-lantern',
      'skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch']);
    expect(isSkinId(ashroad)).toBe(true);
    expect(isSkinId('constructor')).toBe(false);
    expect(isSkinSku('skin:threadstep-ninja')).toBe(true);
    expect(isSkinSku('skin:yule-night-watch')).toBe(true);
    expect(isSkinSku('skin:yule-nightwatch')).toBe(false);
    expect(isSkinSku('skin:season-pass')).toBe(false);
  });

  it('christmas_skins_are_event_skins', () => {
    expect(CHRISTMAS_SKIN_IDS).toEqual(['saturnalia-reveler', 'frostbell-legionary', 'yule-night-watch']);
    expect(EVENT_SKIN_SKUS).toEqual(['skin:copper-lantern', 'skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch']);
    for (const sku of ['skin:copper-lantern', 'skin:saturnalia-reveler', 'skin:frostbell-legionary', 'skin:yule-night-watch']) {
      expect(isEventSkinSku(sku), sku).toBe(true);
    }
    for (const sku of ['skin:ashroad-ronin', 'skin:threadstep-ninja', 'skin:bellgrove-guardian', 'saturnalia-reveler', 'skin:yule-nightwatch', null]) {
      expect(isEventSkinSku(sku), String(sku)).toBe(false);
    }
    expect(Object.fromEntries(CHRISTMAS_SKIN_IDS.map(id => [id, SKINS[id]]))).toEqual({
      'saturnalia-reveler': { sku: 'skin:saturnalia-reveler', name: 'Saturnalia Reveler',
        description: 'A white festival tunic with red stripes, a red cloak and a laurel wreath with berries.', artKey: 'skin-saturnalia-reveler' },
      'frostbell-legionary': { sku: 'skin:frostbell-legionary', name: 'Frostbell Legionary',
        description: 'Red festival armor trimmed with white fur and a belt of gold bells.', artKey: 'skin-frostbell-legionary' },
      'yule-night-watch': { sku: 'skin:yule-night-watch', name: 'Yule Night Watch',
        description: 'A pine-green hooded cloak dusted with snow, a holly pin and a small lantern.', artKey: 'skin-yule-night-watch' },
    });
    expect(SKU_NAMES['skin:yule-night-watch']).toBe('Yule Night Watch');
    expect(SKU_NAMES['skin:saturnalia-reveler']).toBe('Saturnalia Reveler');
    expect(SKU_NAMES['skin:frostbell-legionary']).toBe('Frostbell Legionary');
  });

  it('accepts partial and legacy Looks commands but refuses empty, unknown or malformed slots', () => {
    for (const slot of [{ skin: ashroad }, { skin: null }, { banner: 'arena' }, { pet: 'none' }, { banner: 'none', pet: 'camp-dog', skin: null }]) {
      expect(parseCommand({ ...command, ...slot })).toEqual({ ...command, ...slot });
    }
    for (const slot of [{}, { skin: 'normal' }, { skin: 1 }, { skin: undefined }, { skin: ashroad, price: 299 }, { skin: null, banner: 'skin' }]) {
      expect(parseCommand({ ...command, ...slot })).toBeNull();
    }
  });

  it('offers only owned skins and writes only the choice being changed', () => {
    expect(looksFor(wearing)).toMatchObject({ skin: ashroad, skins: [ashroad], pet: 'camp-dog' });
    expect(looksCommand(wearing, { skin: 'threadstep-ninja' }, operationId)).toBeNull();
    expect(looksCommand(wearing, { skin: ashroad }, operationId)).toBeNull();
    expect(looksCommand(wearing, { skin: null }, operationId)).toEqual({ ...command, skin: null });
    expect(looksCommand(wearing, { pet: 'none' }, operationId)).toEqual({ ...command, pet: 'none' });
    const html = renderToStaticMarkup(createElement(LooksBlock, { owner: wearing, send: async () => ({ ok: true as const, value: null }), openShop() {} }));
    expect(html).toContain('aria-label="Skin"');
    expect(html).toContain('Normal look');
    const normalId = html.match(/<button[^>]* id="([^"]+)"[^>]*>Normal look<\/button>/)?.[1];
    const wornButton = html.match(/<button[^>]*>Ashroad Ronin<\/button>/)?.[0];
    expect(normalId).toBeTruthy();
    expect(wornButton).toContain(`data-focus-fallback="${normalId}"`);
    expect(wornButton).toContain('aria-pressed="true"');
    expect(html).not.toContain('Threadstep Ninja');
  });

  it('normalizes unknown selections and keeps private fields out of public Looks', () => {
    expect(publicLooksOf({ skin: 'missing', refundedSkin: ashroad, owned })).toEqual({ banner: null, pet: null, skin: null });
    expect(publicLooksOf({ skin: ashroad, refundedSkin: ashroad, owned })).toEqual({ banner: null, pet: null, skin: ashroad });
    expect(ownerLooksOf({ skin: ashroad, owned: [], refundedSkin: ashroad })).toMatchObject({ skin: null, refundedSkin: ashroad });
    expect(ownerLooksOf({ skin: ashroad, owned })).toMatchObject({ skin: ashroad, owned });
  });

  it('keeps the normal gear and companion Looks on camp and visitor cards when the skin is null or omitted', () => {
    const prior = { banner: 'supporter', pet: 'camp-dog' } as const;
    for (const source of [prior, { ...prior, skin: null }]) {
      const looks = publicLooksOf(source);
      const actor: PublicActor = { ...worldFixture.actors[0], looks, equipmentSilhouettes: ['armor-light', 'weapon-sword'] };
      const routine = planActorRoutine(actor, worldFixture.slotIndex);
      expect(routine.layers).toEqual(expect.arrayContaining(['armor-light', 'weapon-sword']));
      expect(routine.layers.some(layer => layer.startsWith('skin-'))).toBe(false);
      expect(showoffLooksOf(looks, false)).toEqual({ banner: 'supporter-banner', pet: 'camp-dog' });
    }
  });

  it('preserves season reward Looks while equipping or removing a skin', () => {
    const selection = { banner: 'ember-banner', pet: 'ember-hound', skin: ashroad } as const;
    const source = { ...selection, owned: [`skin:${ashroad}`, selection.banner, selection.pet], bagSlotsBought: 0 };
    expect(parseCommand({ ...command, ...selection })).toEqual({ ...command, ...selection });
    expect(parseCommand({ ...command, pet: 'season-pass', skin: ashroad })).toBeNull();
    expect(publicLooksOf(source)).toEqual(selection);
    const looks = ownerLooksOf(source)!;
    expect(looks).toEqual(source);
    const owner = { ...wearing, looks };
    expect(looksFor(owner)).toMatchObject(selection);
    expect(looksCommand(owner, { skin: null }, operationId)).toEqual({ ...command, skin: null });
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], looks: selection }] };
    expect(withOwnerLooks(world, { ...owner, looks: { ...looks, skin: null } })?.actors[0].looks)
      .toEqual({ ...selection, skin: null });
  });

  it('uses explicit normal look over a stale own public projection and announces a verified worn-skin refund once', () => {
    const world = { ...worldFixture, actors: [{ ...worldFixture.actors[0], gladiatorId: wearing.gladiatorId, looks: { banner: null, pet: 'camp-dog' as const, skin: ashroad } }] };
    const after = { ...wearing, looks: { ...wearing.looks, owned: ['camp-dog' as const], skin: null, refundedSkin: ashroad } };
    expect(withOwnerLooks(world, after)?.actors[0].looks).toEqual({ banner: null, pet: 'camp-dog', skin: null });
    expect(skinRefundTransition(previousWear, after)).toBe(true);
    expect(skinRefundTransition({ ...previousWear, skin: null }, after)).toBe(false);
    expect(skinRefundTransition(previousWear, { ...after, gladiatorId: 'different' })).toBe(false);
    expect(skinRefundTransition(previousWear, { ...after, looks: { ...after.looks, refundedSkin: null } })).toBe(false);
    expect(skinRefundTransition(previousWear, { ...after, looks: { ...after.looks, owned } })).toBe(false);
  });
});
