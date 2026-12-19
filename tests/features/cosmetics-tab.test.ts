import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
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

describe('Worn equipment: the gear, and a line to the Cosmetics section (2.0.4 part 3)', () => {
  it('shows the slots with no Gear | Cosmetics tabs, and links to Cosmetics only when it can show it', () => {
    const props = { owner: ownerFixture, gateway: {} as GameGateway, refresh: async () => {}, clock: createDisplayClock() };
    const html = renderToStaticMarkup(createElement(WornEquipment, { ...props, onCosmetics: () => {} }));
    expect(html).not.toContain('role="tablist"');
    expect(html).not.toContain('role="tab"');
    expect(html).toContain('data-slot-row');
    expect(text(html)).toContain('Banners, pets and skins are in Cosmetics ›');
    expect(html).not.toContain('Choose None to take one off.');
    expect(text(renderToStaticMarkup(createElement(WornEquipment, props)))).not.toContain('Banners, pets and skins are in');
  });
});

describe('Cosmetics: weapon, armor and shield lines and the dye stock (2.0.4)', () => {
  const NOW = 1_800_000_000_000, DAY = 86_400_000;
  const withExtras = (extras: object, owned: string[] = ['skin:ashroad-ronin', 'weapon-skin:firebird-sword']) => ({ ...ownerFixture, ownedCosmetics: [],
    looks: { banner: 'none', pet: null, skin: null, owned, bagSlotsBought: 0, ...extras } } as Owner);
  const sendDye = async () => ({ ok: true as const, receiptId: 'r', value: { color: 'gold' as const, endsAtMs: 1, unused: 0 } });
  const at = <T>(now: number, run: () => T): T => { vi.useFakeTimers(); vi.setSystemTime(now); try { return run(); } finally { vi.useRealTimers(); } };
  const options = (html: string, label: string) => [...(html.match(new RegExp(`<select[^>]*aria-label="${label}"[^>]*>(.*?)</select>`))?.[1] ?? '').matchAll(/<option[^>]*>([^<]*)</g)].map(m => m[1]);

  it('lists the stock with Use, and an empty stock links to the Dyes tab', () => {
    const stocked = at(NOW, () => text(render({ owner: withExtras({ dyes: { unused: { gold: 2 }, running: { gold: NOW + 13.5 * DAY } } }), sendDye })));
    expect(stocked).toContain('Gold 2 unused · 14 days left Use');
    const empty = at(NOW, () => render({ owner: withExtras({}) }));
    expect(text(empty)).toContain('No dyes yet. Buy one in the Supporter shop.');
    expect(empty).toContain('Open the Dyes tab');
  });
  it('offers only running colors on the weapon and armor lines and one color can be on both', () => {
    const owner = withExtras({ armorDye: { color: 'gold', endsAtMs: NOW + DAY }, weaponDye: { color: 'gold', endsAtMs: NOW + DAY },
      dyes: { unused: { jade: 1 }, running: { gold: NOW + DAY, blue: NOW + DAY, crimson: NOW - 1 } } });
    const html = at(NOW, () => render({ owner }));
    expect(options(html, 'Armor dye')).toEqual(['None', 'Blue', 'Gold']);
    expect(options(html, 'Weapon dye')).toEqual(['None', 'Blue', 'Gold']);
    expect(html.match(/<option value="gold" selected/g)).toHaveLength(2);
    expect(options(html, 'Weapon skin')).toEqual(['None', 'Sunflare (sword)']);
  });
  it('shows the eyes only with a full-body skin worn', () => {
    const bare = render({ owner: withExtras({}) }), costume = render({ owner: withExtras({ skin: 'ashroad-ronin' }) });
    expect(bare).not.toContain('Show weapon'); expect(bare).not.toContain('Show shield');
    expect(costume).toContain('aria-label="Show weapon"'); expect(costume).toContain('aria-label="Show shield"');
  });
  it('a dye that ends while Cosmetics is open drops from the lines at its end', () => {
    const owner = withExtras({ weaponDye: { color: 'gold', endsAtMs: NOW + 1000 }, dyes: { unused: {}, running: { gold: NOW + 1000 } } });
    const before = at(NOW, () => render({ owner })), after = at(NOW + 1000, () => render({ owner }));
    expect(options(before, 'Weapon dye')).toEqual(['None', 'Gold']);
    expect(before).toContain('<option value="gold" selected');
    expect(options(after, 'Weapon dye')).toEqual(['None']);
    expect(after).not.toContain('<option value="gold" selected');
  });
});

describe('Cosmetics fixes (2.0.4 review, round 1)', () => {
  const NOW = 1_800_000_000_000;
  const base = (extras: object, weapon: string | null = null) => ({ ...ownerFixture, ownedCosmetics: [],
    inventory: weapon ? [{ id: 'w1', catalogId: weapon }] : [],
    currentBuild: { ...ownerFixture.currentBuild, equipment: { ...ownerFixture.currentBuild.equipment, weapon: weapon ? 'w1' : null } },
    looks: { banner: 'none', pet: null, skin: null, owned: ['weapon-skin:firebird-sword', 'weapon-skin:firebird-axe'], bagSlotsBought: 0, ...extras } } as unknown as Owner);
  it('names the weapon kind in each weapon skin option', () => {
    const html = render({ owner: base({}) });
    expect([...(html.match(/<select[^>]*aria-label="Weapon skin"[^>]*>(.*?)<\/select>/)?.[1] ?? '').matchAll(/<option[^>]*>([^<]*)</g)].map(m => m[1])).toEqual(['None', 'Sunflare (sword)', 'Firewing (axe)']);
  });
  it('says when the worn weapon skin shows only on another kind of weapon', () => {
    const worn = { weaponSkin: 'firebird-sword' };
    expect(text(render({ owner: base(worn, 'axe') }))).toContain('Shows when you hold a sword.');
    expect(text(render({ owner: base({ weaponSkin: 'firebird-axe' }, 'sword') }))).toContain('Shows when you hold an axe.');
    expect(text(render({ owner: base(worn, 'sword') }))).not.toContain('Shows when you hold');
    expect(text(render({ owner: base({}, 'axe') }))).not.toContain('Shows when you hold');
  });
  it('keeps Use visible in the preview and shows the preview notice instead of sending', async () => {
    const owner = base({ dyes: { unused: { gold: 1 }, running: {} } });
    const html = render({ owner, preview: true, sendDye: async () => { throw new Error('sent'); } });
    expect(html).toContain('aria-label="Use, Gold"');
    const { dyeUseController } = await import('../../src/features/character/dye-stock');
    const states: unknown[] = []; let sent = 0;
    const controller = dyeUseController({ preview: true, send: () => async () => { sent++; throw new Error('sent'); }, refresh: async () => {}, notify: (p, e) => states.push([p, e]) });
    await controller.use('gold');
    expect(sent).toBe(0);
    expect(states.at(-1)).toEqual([null, 'Look changes are unavailable in this preview. Your look is unchanged.']);
  });
});
