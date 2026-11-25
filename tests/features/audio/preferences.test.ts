import { describe, expect, it, vi } from 'vitest';
import { AUDIO_PREFS_KEY, createAudioPreferencesStore, DEFAULT_AUDIO_PREFERENCES, parseAudioPreferences } from '../../../src/features/audio/preferences';

describe('device sound preferences', () => {
  it('defaults to off with independent 30% and 60% volumes', () => {
    expect(parseAudioPreferences(null)).toEqual({ soundOn: false, musicVolume: 30, musicMuted: false, effectsVolume: 60, effectsMuted: false });
    for (const input of ['', '{', 'null', '[]', '42']) {
      expect(parseAudioPreferences(input)).toEqual(DEFAULT_AUDIO_PREFERENCES);
    }
  });

  it('validates stored fields independently and preserves zero and mute', () => {
    expect(parseAudioPreferences('{"soundOn":true,"musicVolume":0,"musicMuted":true,"effectsVolume":61.5,"effectsMuted":"true","extra":1}'))
      .toEqual({ ...DEFAULT_AUDIO_PREFERENCES, soundOn: true, musicVolume: 0, musicMuted: true });
    for (const musicVolume of [-1, 101, '50', null]) {
      expect(parseAudioPreferences(JSON.stringify({ musicVolume })).musicVolume).toBe(30);
    }
  });

  it('saves the mix on this device and keeps volume through mute and master changes', () => {
    const data = new Map<string, string>();
    const local = () => ({ getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); } });
    const store = createAudioPreferencesStore(local);
    const changed = vi.fn();
    const unsubscribe = store.subscribe(changed);
    store.update({ musicVolume: 43, musicMuted: true });
    store.update({ soundOn: true, effectsVolume: 0 });
    store.update({ musicMuted: false });
    expect(createAudioPreferencesStore(local).read()).toEqual({ ...DEFAULT_AUDIO_PREFERENCES, soundOn: true, musicVolume: 43, effectsVolume: 0 });
    expect([...data.keys()]).toEqual([AUDIO_PREFS_KEY]);
    expect(changed).toHaveBeenCalledTimes(3);
    unsubscribe();
    store.update({ soundOn: false });
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('retains changes even when accessing storage or persisting fails', () => {
    const store = createAudioPreferencesStore(() => { throw new Error('storage denied'); });
    store.update({ effectsMuted: true });
    store.update({ soundOn: true });
    expect(store.read()).toEqual({ ...DEFAULT_AUDIO_PREFERENCES, effectsMuted: true, soundOn: true });
    expect(store.read()).toBe(store.read());
  });

  it('applies cross-tab preferences and clearing without writing them back', () => {
    const setItem = vi.fn();
    const store = createAudioPreferencesStore(() => ({ getItem: () => null, setItem }));
    store.read();
    const changes = vi.fn();
    store.subscribe(changes);
    store.receive('{"soundOn":true,"effectsVolume":15}');
    expect(store.read()).toEqual({ ...DEFAULT_AUDIO_PREFERENCES, soundOn: true, effectsVolume: 15 });
    store.receive(null);
    expect(store.read()).toEqual(DEFAULT_AUDIO_PREFERENCES);
    store.receive(null);
    expect(changes).toHaveBeenCalledTimes(2);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('writes the normalized mix even if a caller supplies an invalid percentage', () => {
    const setItem = vi.fn();
    const store = createAudioPreferencesStore(() => ({ getItem: () => null, setItem }));
    store.update({ musicVolume: NaN, effectsVolume: 42 });
    expect(JSON.parse(setItem.mock.calls[0][1])).toEqual({ ...DEFAULT_AUDIO_PREFERENCES, effectsVolume: 42 });
  });
});
