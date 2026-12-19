import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture } from '../fixtures/domain';
import { NO_EXTRAS } from '../../src/game/dye-looks';
import { expeditionBackdrop, fittingLook, fittingReducer, fittingShown, initialFitting, type FittingState } from '../../src/features/supporter/fitting-room';
import { FittingRoom } from '../../src/features/supporter/FittingRoom';
import rawManifest from '../../public/assets/manifest.json';

const piece = (id: string, catalogId: string) => ({ id, ownerId: ownerFixture.gladiatorId, catalogId, catalogVersion: 'v1', tier: 1, rarity: 'common',
  stats: {}, quantity: 1, origin: 'shop', binding: 'bound', reservation: null }) as unknown as OwnerState['inventory'][number];
const wearing = (weapon: string | null, extra: Partial<OwnerState['currentBuild']['equipment']> = {}): OwnerState => {
  const inventory = [...(weapon ? [piece('w1', weapon)] : []), piece('a1', 'armor-light:1:common')];
  return { ...ownerFixture, inventory, progression: { ...ownerFixture.progression, level: 22 },
    currentBuild: { ...ownerFixture.currentBuild, equipment: { weapon: weapon ? 'w1' : null, offHand: null, head: null, body: 'a1', feet: null, ...extra } } };
};
const byLevel = rawManifest.fittingRoom.expedition.byLevel as Record<string, string>;

describe('fitting room', () => {
  it('opens on the skin it was asked to try, on that skin\'s weapon kind', () => {
    const state = initialFitting(wearing('sword:1:common'), { weaponSkin: 'frostglass-bow' });
    expect(state).toMatchObject({ weaponKind: 'bow', weaponSkin: 'frostglass-bow', armorDye: null, weaponDye: null, backdrop: 'hall', original: false });
    expect(initialFitting(wearing('axe:1:common')).weaponKind).toBe('axe');
    expect(initialFitting(wearing(null)).weaponKind).toBe('sword');
    expect(initialFitting(wearing('axe:1:common'), { dye: 'jade' })).toMatchObject({ weaponKind: 'axe', armorDye: 'jade', weaponDye: 'jade' });
    const look = fittingLook(wearing('sword:1:common'), state);
    expect(look.skin).toBeNull();
    expect(look.silhouettes).toContain('weapon-bow');
    expect(look.silhouettes).toContain('armor-light:1:common');
    expect(look.silhouettes.some(s => s.startsWith('sword'))).toBe(false);
    expect(look.extras).toMatchObject({ weaponSkin: 'frostglass-bow', showWeapon: false, showShield: false });
  });
  it('Reset returns to the worn look and Show original drops every preview', () => {
    const owner = wearing('spear:1:common');
    const start = initialFitting(owner);
    let state: FittingState = initialFitting(owner, { weaponSkin: 'firebird-sword' });
    for (const action of [{ type: 'armor-dye', color: 'gold' }, { type: 'weapon-dye', color: 'jade' }, { type: 'backdrop', backdrop: 'camp' }, { type: 'kind', kind: 'axe' }] as const) state = fittingReducer(state, action);
    expect(state).toMatchObject({ weaponKind: 'axe', armorDye: 'gold', weaponDye: 'jade', backdrop: 'camp' });
    expect(fittingReducer(state, { type: 'skin', id: 'wildthorn-bow' })).toMatchObject({ weaponKind: 'bow', weaponSkin: 'wildthorn-bow' });
    const kept = fittingReducer(state, { type: 'original', on: true });
    expect(fittingLook(owner, kept)).toEqual({ silhouettes: ['spear:1:common', 'armor-light:1:common'], skin: null, extras: NO_EXTRAS });
    expect(fittingReducer(kept, { type: 'original', on: false }).armorDye).toBe('gold');
    expect(fittingReducer(state, { type: 'reset', to: start })).toEqual({ ...start, backdrop: 'camp' });
  });
  it('Show original: the buttons show the worn look that is drawn, and any choice turns it off and applies just that choice', () => {
    const owner = withLooksOf(wearing('axe:1:common'), { armorDye: RUN0, weaponDye: RUN0 });
    let state: FittingState = initialFitting(owner, { weaponSkin: 'firebird-sword' });
    state = fittingReducer(fittingReducer(state, { type: 'armor-dye', color: 'jade' }), { type: 'original', on: true });
    expect(state).toMatchObject({ weaponKind: 'sword', weaponSkin: 'firebird-sword', original: true });
    expect(fittingShown(owner, state)).toMatchObject({ weaponKind: 'axe', weaponSkin: null, armorDye: 'gold', weaponDye: 'gold' });
    expect(fittingShown(owner, { ...state, original: false })).toMatchObject({ weaponKind: 'sword', weaponSkin: 'firebird-sword', armorDye: 'jade' });
    const choices = [{ type: 'kind', kind: 'spear' }, { type: 'skin', id: 'wildthorn-spear' }, { type: 'skin', id: null }, { type: 'armor-dye', color: 'black' },
      { type: 'weapon-dye', color: null }] as const;
    for (const choice of choices) {
      const next = fittingReducer(state, choice);
      expect(next.original).toBe(false);
      expect(next).toEqual(fittingReducer({ ...state, original: false }, choice));
    }
    expect(fittingReducer(state, { type: 'kind', kind: 'spear' })).toMatchObject({ weaponKind: 'spear', armorDye: 'jade', original: false });
    expect(fittingReducer(state, { type: 'backdrop', backdrop: 'camp' }).original).toBe(true);
  });
  it('picks the expedition backdrop for the gladiator level', () => {
    expect(expeditionBackdrop(14, byLevel)).toBe('slatewater-ford');
    expect(expeditionBackdrop(22, byLevel)).toBe('ashvault-foundry');
    expect(expeditionBackdrop(30, byLevel)).toBe('sunbreak-summit');
    expect(expeditionBackdrop(26, byLevel)).toBe('stormglass-ridge');
  });
  it('trying a look sends no command and changes nothing worn', () => {
    const gateway = { send: vi.fn(), saveLooks: vi.fn(), read: vi.fn() };
    const owner = wearing('sword:1:common');
    const before = JSON.stringify(owner);
    Object.freeze(owner.looks); Object.freeze(owner.currentBuild.equipment);
    let state = initialFitting(owner, { weaponSkin: 'firebird-sword' });
    for (const action of [{ type: 'skin', id: 'wildthorn-spear' }, { type: 'armor-dye', color: 'black' }, { type: 'original', on: true }, { type: 'reset', to: initialFitting(owner) }] as const) {
      state = fittingReducer(state, action);
      fittingLook(owner, state);
      expect(JSON.stringify(owner)).toBe(before);
    }
    const html = renderToStaticMarkup(createElement(FittingRoom, { owner, target: { dye: 'gold' }, open: true, onClose() {} })).replace(/<!--.*?-->/g, '');
    expect(html).toContain('Try this look');
    expect(html).toContain('<dialog');
    expect(html).toContain('Nothing is worn or bought');
    expect(Object.keys(gateway).every(key => (gateway as any)[key].mock.calls.length === 0)).toBe(true);
    const source = readFileSync('src/features/supporter/FittingRoom.tsx', 'utf8') + readFileSync('src/features/supporter/fitting-room.ts', 'utf8');
    expect(source).not.toMatch(/gateway|saveLooks|setLooks|\.send\(/i);
  });
});

const NOW = 1_800_000_000_000;
const RUN0 = { color: 'gold' as const, endsAtMs: Date.now() + 86_400_000 };
const withLooksOf = (owner: OwnerState, looks: object): OwnerState => ({ ...owner, looks: { ...owner.looks!, ...looks } });
const withLooks = (owner: OwnerState, looks: object): OwnerState => ({ ...owner, looks: { ...owner.looks!, ...looks } });
const RUN = { color: 'gold', endsAtMs: NOW + 86_400_000 };

describe('fitting room: the worn look', () => {
  it('Reset gives a weaponless player back the no-weapon look', () => {
    const owner = wearing(null);
    const start = initialFitting(owner, undefined, NOW);
    expect(fittingLook(owner, start, NOW).silhouettes).toEqual(['armor-light:1:common']);
    let state = fittingReducer(start, { type: 'kind', kind: 'axe' });
    expect(fittingLook(owner, state, NOW).silhouettes).toContain('weapon-axe');
    state = fittingReducer(state, { type: 'reset', to: start });
    expect(state).toEqual(start);
    expect(fittingLook(owner, state, NOW).silhouettes).toEqual(['armor-light:1:common']);
  });
  it('starts from, resets to and shows the worn skin and running dye, and a target overrides only what it names', () => {
    const owner = withLooks(wearing('axe:1:common'), { weaponSkin: 'firebird-axe', armorDye: RUN, weaponDye: { color: 'jade', endsAtMs: NOW - 1 } });
    const start = initialFitting(owner, undefined, NOW);
    expect(start).toMatchObject({ weaponKind: 'axe', weaponSkin: 'firebird-axe', armorDye: 'gold', weaponDye: null });
    const worn = { weaponSkin: 'firebird-axe', armorDye: 'gold', weaponDye: null };
    expect(fittingLook(owner, start, NOW).extras).toMatchObject(worn);
    const tried = fittingReducer(fittingReducer(start, { type: 'skin', id: 'frostglass-bow' }), { type: 'armor-dye', color: 'black' });
    const reset = fittingReducer(tried, { type: 'reset', to: start });
    expect(reset).toEqual(start);
    const original = fittingLook(owner, fittingReducer(tried, { type: 'original', on: true }), NOW);
    expect(original.extras).toMatchObject(worn);
    expect(original.silhouettes).toEqual(['axe:1:common', 'armor-light:1:common']);
    expect(initialFitting(owner, { weaponSkin: 'wildthorn-axe' }, NOW)).toMatchObject({ weaponSkin: 'wildthorn-axe', armorDye: 'gold' });
    expect(initialFitting(owner, { dye: 'violet' }, NOW)).toMatchObject({ weaponSkin: 'firebird-axe', armorDye: 'violet', weaponDye: 'violet' });
    expect(initialFitting(wearing('sword:1:common'), undefined, NOW).weaponSkin).toBeNull();
    expect(initialFitting(withLooks(wearing('sword:1:common'), { weaponSkin: 'firebird-axe' }), undefined, NOW).weaponSkin).toBeNull();
  });
  it('stays mounted when closed and hands focus back to the shop', () => {
    const owner = wearing('sword:1:common');
    const html = renderToStaticMarkup(createElement(FittingRoom, { owner, target: {}, open: false, focusFallbackId: 'shop', onClose() {} }));
    expect(html).toContain('<dialog');
    const shop = readFileSync('src/features/supporter/SupporterShop.tsx', 'utf8');
    expect(shop).toMatch(/<FittingRoom[^>]*open=\{tryOpen\}[^>]*focusFallbackId=\{shopHeading\}/);
    expect(shop).not.toMatch(/\{tryOpen && <FittingRoom/);
  });
});
