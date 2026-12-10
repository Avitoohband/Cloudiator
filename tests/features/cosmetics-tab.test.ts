import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ownerFixture } from '../fixtures/domain';
import { passFixture } from '../fixtures/season-pass';
import { CosmeticsTab } from '../../src/features/character/CosmeticsTab';
import { WornEquipment } from '../../src/features/character/WornEquipment';
import { createDisplayClock } from '../../src/game/display-clock';
import type { GameGateway } from '../../src/lib/api/gateway';

type Owner = typeof ownerFixture;
const owner = (owned: string[], worn: Partial<{ banner: string; pet: string; skin: string | null }> = {}): Owner =>
  ({ ...ownerFixture, ownedCosmetics: [], looks: { banner: 'none', pet: null, skin: null, owned, bagSlotsBought: 0, ...worn } } as Owner);
const send = async () => ({ ok: true as const, value: null });
const render = (props: Partial<Parameters<typeof CosmeticsTab>[0]> & { owner: Owner }) =>
  renderToStaticMarkup(createElement(CosmeticsTab, { send, openShop() {}, ...props })).replace(/<!--.*?-->/g, '');
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const button = (html: string, label: string) => html.match(new RegExp(`<button[^>]*aria-label="${label}"[^>]*>([^<]*)</button>`))?.[1];

describe('My gladiator › Cosmetics', () => {
  it('shows what is worn in the Skin, Banner and Pet slots', () => {
    const page = text(render({ owner: owner(['oak-banner', 'camp-dog'], { banner: 'oak-banner' }) }));
    expect(page).toContain('Skin Normal look');
    expect(page).toContain('Banner Oak banner');
    expect(page).toContain('Pet None');
  });
  it('offers Wear on owned looks and Take off on worn ones, never on the Normal look', () => {
    const html = render({ owner: owner(['oak-banner', 'camp-dog', 'skin:ashroad-ronin'], { banner: 'oak-banner' }) });
    expect(button(html, 'Wear, Camp dog')).toBe('Wear');
    expect(button(html, 'Wear, Ashroad Ronin')).toBe('Wear');
    expect(button(html, 'Take off, Oak banner')).toBe('Take off');
    expect(button(html, 'Take off, Normal look')).toBeUndefined();
    expect(text(html)).toContain('✓ Wearing');
  });
  it('sends the player to get what they do not own', () => {
    const html = render({ owner: owner([]), pass: passFixture({ claimable: ['oak-banner'] }), openPass() {} });
    expect(button(html, 'Claim it, Oak banner')).toBe('Claim it ›');
    expect(text(html)).toContain('Opens on day 21');
    expect(button(html, 'Ember banner: in the Winter pass')).toBe('In the Winter pass ›');
    expect(button(html, 'Supporter Banner: see it in the Supporter shop')).toBe('In the shop ›');
    expect(button(html, 'Wear, Supporter Banner')).toBeUndefined();
    expect(text(html)).toContain('Winter pass · day 7');
  });
  it('groups every banner, pet and skin under All · Banners · Pets · Skins', () => {
    const html = render({ owner: owner([]) });
    expect(html).toMatch(/role="group" aria-label="Show"/);
    for (const chip of ['All', 'Banners', 'Pets', 'Skins']) expect(html).toMatch(new RegExp(`<button[^>]*aria-pressed="(true|false)"[^>]*>${chip}</button>`));
    expect(html).toMatch(/<h5[^>]*>Banners<\/h5>[^]*<h5[^>]*>Pets<\/h5>[^]*<h5[^>]*>Skins<\/h5>/);
  });
  it('marks a fresh look New and keeps the foot and the Showoff card', () => {
    const html = render({ owner: owner(['camp-dog']), fresh: new Set(['camp-dog']), openShowoff() {} });
    expect(html.match(/>New</g)).toHaveLength(1);
    expect(text(html)).toContain('Looks give no combat bonus.');
    expect(text(html)).toContain('✦ Open my Showoff card');
    expect(text(render({ owner: owner([]) }))).not.toContain('Open my Showoff card');
  });
});

describe('Worn equipment: Gear and Cosmetics tabs', () => {
  it('opens on Gear, with the looks one tab away', () => {
    const html = renderToStaticMarkup(createElement(WornEquipment, { owner: ownerFixture, gateway: {} as GameGateway, refresh: async () => {},
      clock: createDisplayClock(), openShop: () => {} }));
    expect(html).toMatch(/role="tablist" aria-label="Worn equipment"/);
    expect(html).toMatch(/<button[^>]*role="tab"[^>]*aria-selected="true"[^>]*>Gear<\/button>/);
    expect(text(html)).toContain('Banners, pets and skins are in Cosmetics ›');
    expect(html).not.toContain('Choose None to take one off.');
  });
});
