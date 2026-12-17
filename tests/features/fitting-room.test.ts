import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { OwnerState } from '../../supabase/functions/_shared/contracts/reads';
import { ownerFixture } from '../fixtures/domain';
import { NO_EXTRAS } from '../../src/game/dye-looks';
import { expeditionBackdrop, fittingLook, fittingReducer, initialFitting, type FittingState } from '../../src/features/supporter/fitting-room';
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
    expect(fittingReducer(state, { type: 'reset', kind: start.weaponKind })).toEqual({ ...start, backdrop: 'camp' });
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
    for (const action of [{ type: 'skin', id: 'wildthorn-spear' }, { type: 'armor-dye', color: 'black' }, { type: 'original', on: true }, { type: 'reset' }] as const) {
      state = fittingReducer(state, action);
      fittingLook(owner, state);
      expect(JSON.stringify(owner)).toBe(before);
    }
    const html = renderToStaticMarkup(createElement(FittingRoom, { owner, target: { dye: 'gold' }, onClose() {} })).replace(/<!--.*?-->/g, '');
    expect(html).toContain('Try this look');
    expect(html).toContain('Nothing is worn or bought');
    expect(Object.keys(gateway).every(key => (gateway as any)[key].mock.calls.length === 0)).toBe(true);
    const source = readFileSync('src/features/supporter/FittingRoom.tsx', 'utf8') + readFileSync('src/features/supporter/fitting-room.ts', 'utf8');
    expect(source).not.toMatch(/gateway|saveLooks|setLooks|\.send\(/i);
  });
});
