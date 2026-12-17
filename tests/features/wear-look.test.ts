import { describe, expect, it } from 'vitest';
import type { SetLooksCommand } from '../../supabase/functions/_shared/contracts/commands';
import { looksRefusal, wearAttempt } from '../../src/features/character/useWearLook';
import { freshLooks, markLooksSeen, readSeenLooks } from '../../src/features/character/new-looks';

const command = (banner: SetLooksCommand['banner'], operationId: string): SetLooksCommand => ({ kind: 'set-looks', operationId, banner });

describe('Wear and Take off share one save attempt', () => {
  it('retries the same choice with its operation and gives another choice a new one', () => {
    const previous = command('oak-banner', '11111111-1111-4111-8111-111111111111');
    expect(wearAttempt(previous, command('oak-banner', previous.operationId))).toBe(previous);
    const other = wearAttempt(previous, command('none', previous.operationId));
    expect(other).toMatchObject({ banner: 'none' });
    expect(other.operationId).not.toBe(previous.operationId);
    const first = command('pine-banner', '22222222-2222-4222-8222-222222222222');
    expect(wearAttempt(null, first)).toBe(first);
  });
  it('wearing the same extras again sends nothing, and another extra is a new operation', () => {
    const previous: SetLooksCommand = { kind: 'set-looks', operationId: '11111111-1111-4111-8111-111111111111', weaponSkin: 'firebird-sword', armorDye: 'gold', showWeapon: true };
    expect(wearAttempt(previous, { ...previous })).toBe(previous);
    for (const change of [{ weaponSkin: null }, { armorDye: 'jade' }, { weaponDye: 'gold' }, { showWeapon: false }, { showShield: true }] as const) {
      const other = wearAttempt(previous, { ...previous, ...change });
      expect(other.operationId).not.toBe(previous.operationId);
    }
  });
  it('keeps the refusal texts players already know', () => {
    expect(looksRefusal('daily-limit')).toBe('Too many changes today. Try again tomorrow.');
    expect(looksRefusal('action-limit')).toBe('Too many actions today. Try again tomorrow.');
    expect(looksRefusal('not-found')).toBe('This look is no longer yours. Choose another look.');
    expect(looksRefusal('unavailable')).toBe('Your Looks could not be saved. Try again.');
  });
});

describe('New marks on looks gained since Cosmetics was last opened', () => {
  const storage = () => { const data = new Map<string, string>(); return { data, getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) }; };
  it('treats everything owned at the first read as seen', () => {
    const store = storage();
    expect(freshLooks(readSeenLooks(store, 'g1', ['camp-dog', 'oak-banner']), ['camp-dog', 'oak-banner'])).toEqual([]);
    expect(store.data.get('cloudiator.looks-seen.g1')).toBe('["camp-dog","oak-banner"]');
  });
  it('marks a later look New until Cosmetics is opened, per gladiator', () => {
    const store = storage();
    readSeenLooks(store, 'g1', ['camp-dog']);
    expect(freshLooks(readSeenLooks(store, 'g1', ['camp-dog', 'pine-banner']), ['camp-dog', 'pine-banner'])).toEqual(['pine-banner']);
    expect(freshLooks(readSeenLooks(store, 'g2', ['pine-banner']), ['pine-banner'])).toEqual([]);
    markLooksSeen(store, 'g1', ['camp-dog', 'pine-banner']);
    expect(freshLooks(readSeenLooks(store, 'g1', ['camp-dog', 'pine-banner']), ['camp-dog', 'pine-banner'])).toEqual([]);
  });
  it('shows nothing New when the browser keeps no storage', () => {
    const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(freshLooks(readSeenLooks(broken, 'g1', ['camp-dog']), ['camp-dog'])).toEqual([]);
    expect(() => markLooksSeen(broken, 'g1', ['camp-dog'])).not.toThrow();
  });
});
