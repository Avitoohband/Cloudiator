import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { OwnerState } from '@contracts/reads';
import { inventoryLooks, LookCard, LookTile, ShopLooksTile } from '../../src/features/inventory/InventoryLooks';
import { InventoryPanel } from '../../src/features/inventory/InventoryPanel';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';
import { ownerFixture } from '../fixtures/domain';
import { passFixture } from '../fixtures/season-pass';

// 2.0.3 (idea 189, approved mockup 2026-12-10): Inventory › Cosmetics shows the owned banners, pets and skins as tiles.
const owner = (owned: string[], worn: { banner?: string; pet?: string | null; skin?: string | null } = {}): OwnerState => ({
  ...structuredClone(ownerFixture),
  looks: { banner: worn.banner ?? 'none', pet: worn.pet ?? null, skin: worn.skin ?? null, owned, bagSlotsBought: 0 },
} as unknown as OwnerState);
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

describe('Inventory Cosmetics chip (2.0.3)', () => {
  it('lists owned looks only, without the Normal look: fresh first, then banners, pets and skins', () => {
    const state = owner(['skin:ashroad-ronin', 'camp-dog', 'supporter-banner', 'oak-banner'], { pet: 'camp-dog' });
    expect(inventoryLooks(state, new Set()).map(look => look.key)).toEqual(['supporter-banner', 'oak-banner', 'camp-dog', 'ashroad-ronin']);
    expect(inventoryLooks(state, new Set(['ashroad-ronin', 'camp-dog'])).map(look => look.key)).toEqual(['camp-dog', 'ashroad-ronin', 'supporter-banner', 'oak-banner']);
    expect(inventoryLooks(owner([]), new Set())).toEqual([]);
  });

  it('filters by the typed name, ignoring case and spaces around it', () => {
    const state = owner(['skin:ashroad-ronin', 'camp-dog', 'supporter-banner', 'oak-banner']);
    expect(inventoryLooks(state, new Set(), '  BANNER ').map(look => look.key)).toEqual(['supporter-banner', 'oak-banner']);
    expect(inventoryLooks(state, new Set(), 'ronin').map(look => look.key)).toEqual(['ashroad-ronin']);
    expect(inventoryLooks(state, new Set(), 'dragon')).toEqual([]);
  });

  it('marks the worn tile Worn and a fresh one New, in its name too', () => {
    const state = owner(['camp-dog', 'oak-banner'], { pet: 'camp-dog' });
    const [dog] = inventoryLooks(state, new Set()).filter(look => look.key === 'camp-dog');
    const html = renderToStaticMarkup(createElement(LookTile, { look: dog, owner: state, fresh: true, chosen: true, onChoose() {} }));
    expect(html).toContain('aria-label="Camp dog, worn, new"'); expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('data-mark="worn"'); expect(html).toContain('>New<');
    expect(renderToStaticMarkup(createElement(ShopLooksTile, { onOpen() {} }))).toContain('More looks in the shop ›');
  });

  it('gives a worn look Take off and an owned one Wear, with where it shows, no bag slot and the way to all looks', () => {
    const state = owner(['camp-dog', 'oak-banner'], { pet: 'camp-dog' });
    const [oak, dog] = ['oak-banner', 'camp-dog'].map(key => inventoryLooks(state, new Set()).find(look => look.key === key)!);
    const props = { owner: state, busy: false, notice: '', error: '', onWear() {}, onTakeOff() {}, openLooks() {} };
    const worn = text(renderToStaticMarkup(createElement(LookCard, { ...props, look: dog })));
    expect(worn).toContain('Camp dog'); expect(worn).toContain('Pet · From the Supporter shop'); expect(worn).toContain('✓ Wearing');
    expect(worn).toContain('Follows your gladiator in the camp.'); expect(worn).toContain('No combat bonus · uses no bag slot');
    expect(worn).toContain('All looks: My gladiator › Cosmetics ›');
    const wornHtml = renderToStaticMarkup(createElement(LookCard, { ...props, look: dog }));
    expect(wornHtml).toContain('aria-label="Take off, Camp dog"'); expect(wornHtml).not.toContain('Wear, Camp dog');
    const owned = renderToStaticMarkup(createElement(LookCard, { ...props, look: oak, notice: 'Oak banner is on.' }));
    expect(owned).toContain('aria-label="Wear, Oak banner"'); expect(text(owned)).toContain('Banner · Season pass · day 7');
    expect(text(owned)).toContain('Shows on your gladiator card and Showoff card.'); expect(owned).toContain('role="status"');
    expect(text(owned)).toContain('Oak banner is on.'); expect(text(owned)).not.toContain('Wearing');
    expect(text(renderToStaticMarkup(createElement(LookCard, { ...props, look: oak, pass: passFixture() })))).toContain('Banner · Winter pass · day 7');
    const refused = renderToStaticMarkup(createElement(LookCard, { ...props, look: oak, error: 'You changed your looks too often today.' }));
    expect(refused).toContain('role="alert"');
  });

  it('adds a Cosmetics chip after Potions; looks never show under All', () => {
    const state = owner(['camp-dog', 'oak-banner'], { pet: 'camp-dog' });
    const html = renderToStaticMarkup(createElement(InventoryPanel, { owner: state, gateway: {} as GameGateway, refresh: async () => {}, clock: createDisplayClock() }));
    const chips = [...html.matchAll(/aria-label="Inventory filters">(.*?)<\/div>/g)][0][1];
    expect([...chips.matchAll(/<button[^>]*>([^<]*)/g)].map(match => match[1])).toEqual(['All', 'Weapons', 'Armor', 'Materials', 'Potions', 'Cosmetics']);
    expect(html).not.toContain('data-look-tile'); expect(html).not.toContain('More looks in the shop');
  });
  it('says where an owned Frostbell Legionary comes from as the Cosmetics tab does (small fixes)', () => {
    const pass = passFixture();
    const [look] = inventoryLooks(owner(['skin:frostbell-legionary']), new Set(), '', pass);
    const html = renderToStaticMarkup(createElement(LookCard, { look, owner: owner(['skin:frostbell-legionary']), pass, busy: false, notice: '', error: '',
      onWear: () => {}, onTakeOff: () => {}, openLooks: () => {} }));
    expect(html).toContain('Skin · Winter pass · day 14');
  });
  it('keeps the tiles in one order whichever look is worn (small fixes)', () => {
    const keys = (banner: string) => inventoryLooks(owner(['supporter-banner', 'oak-banner', 'pine-banner'], { banner }), new Set()).map(look => look.key);
    expect(keys('pine-banner')).toEqual(keys('none'));
    expect(keys('supporter')).toEqual(keys('none'));
  });
});
