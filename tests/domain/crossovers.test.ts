import { describe, expect, it } from 'vitest';
import { parseCommand } from '../../supabase/functions/_shared/backend/commands';
import { isSkinSku, SKINS } from '@domain/skins';
import { titleById } from '@domain/titles';
import { loadAssetManifest } from '@/game/assets';
import { pickerGroups } from '@/features/titles/title-picker';
import { publicTitlesOf } from '@/lib/api/reads';
import { ownerFixture } from '../fixtures/domain';

const operationId = '11111111-1111-4111-8111-111111111111';

describe('crossover cosmetic compatibility', () => {
  it('recognizes Copper Lantern as a skin that can be sent to Looks', () => {
    expect(isSkinSku('skin:copper-lantern')).toBe(true);
    expect(Object.values(SKINS).find(skin => skin.sku === 'skin:copper-lantern')).toMatchObject({ name: 'Copper Lantern' });
    const request = { kind: 'set-looks', operationId, skin: 'copper-lantern' };
    expect(parseCommand(request)).toEqual(request);
  });

  it('sends each Christmas skin to Looks through the existing command', () => {
    for (const skin of ['saturnalia-reveler', 'frostbell-legionary', 'yule-night-watch']) {
      const request = { kind: 'set-looks', operationId, skin };
      expect(parseCommand(request), skin).toEqual(request);
    }
    expect(parseCommand({ kind: 'set-looks', operationId, skin: 'yule-nightwatch' })).toBeNull();
  });

  it('ships the two fits of Copper Lantern against the ordinary pose frames', () => {
    const gladiator = loadAssetManifest().actors.gladiator;
    expect(gladiator.skinLayers?.['copper-lantern']).toEqual({ male: 'skin-copper-lantern', female: 'skin-copper-lantern-female' });
  });

  it('wears the earned titles through the existing title command', () => {
    const choices = ['vigil-keeper', 'maximus'];
    expect(choices.map(id => titleById(id)?.name)).toEqual(['Vigil Keeper', 'Maximus']);
    for (const titleId of choices) {
      const request = { kind: 'wear-title', operationId, titleId };
      expect(parseCommand(request)).toEqual(request);
    }
  });

  it('keeps known public titles in a mixed-version result', () => {
    expect(publicTitlesOf(['founder', 'future-title', 'maximus', 'founder'])).toEqual(['founder', 'maximus']);
  });

  it('shows the permanent Maximus rule at the existing level gate', () => {
    const owner = { ...ownerFixture, rulesVersion: 'v4' };
    const locked = pickerGroups(owner, 'all').flatMap(group => group.rows).find(row => row.id === 'maximus');
    expect(locked).toMatchObject({ rule: 'Clear The Deep at depth 30.', earned: false, progress: 'Opens at level 30' });
    expect(pickerGroups({ ...owner, rulesVersion: 'v3' }, 'all').flatMap(group => group.rows).some(row => row.id === 'maximus')).toBe(false);
  });

  it('shows Vigil Keeper progress during the event and preserves an earned title after it closes', () => {
    const staged = { phase: 'active', titleId: 'vigil-keeper', days: 2 } as const;
    const active = pickerGroups(ownerFixture, 'all', staged);
    expect(active.flatMap(group => group.rows).find(row => row.id === 'vigil-keeper')).toMatchObject({ earned: false, progress: '2 of 3 game days' });
    expect(pickerGroups(ownerFixture, 'all').flatMap(group => group.rows).some(row => row.id === 'vigil-keeper')).toBe(false);
    const holder = { ...ownerFixture, titles: [{ id: 'vigil-keeper', source: 'result' as const, earnedAtMs: 100, activityId: operationId, detail: null }] };
    expect(pickerGroups(holder, 'earned').flatMap(group => group.rows).find(row => row.id === 'vigil-keeper')).toMatchObject({ earned: true });
  });
});
