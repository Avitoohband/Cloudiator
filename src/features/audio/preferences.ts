export type AudioPreferences = {
  soundOn: boolean;
  musicVolume: number;
  musicMuted: boolean;
  effectsVolume: number;
  effectsMuted: boolean;
};

export const AUDIO_PREFS_KEY = 'cloudiator.audio.v1';
export const DEFAULT_AUDIO_PREFERENCES: AudioPreferences = {
  soundOn: false,
  musicVolume: 30,
  musicMuted: false,
  effectsVolume: 60,
  effectsMuted: false,
};

function volume(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 100 ? value : fallback;
}

function normalizeAudioPreferences(value: unknown): AudioPreferences {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_AUDIO_PREFERENCES;
  const { soundOn, musicVolume, musicMuted, effectsVolume, effectsMuted } = value as Record<string, unknown>;
  return {
    soundOn: soundOn === true,
    musicVolume: volume(musicVolume, DEFAULT_AUDIO_PREFERENCES.musicVolume),
    musicMuted: musicMuted === true,
    effectsVolume: volume(effectsVolume, DEFAULT_AUDIO_PREFERENCES.effectsVolume),
    effectsMuted: effectsMuted === true,
  };
}

export function parseAudioPreferences(raw: string | null): AudioPreferences {
  try { return normalizeAudioPreferences(raw && JSON.parse(raw)); }
  catch { return DEFAULT_AUDIO_PREFERENCES; }
}

export function audioLevels(prefs: AudioPreferences): { music: number; effects: number } {
  return {
    music: prefs.soundOn && !prefs.musicMuted ? prefs.musicVolume / 100 : 0,
    effects: prefs.soundOn && !prefs.effectsMuted ? prefs.effectsVolume / 100 : 0,
  };
}

export function createAudioPreferencesStore(storage: () => Pick<Storage, 'getItem' | 'setItem'>) {
  let current: AudioPreferences | undefined;
  const listeners = new Set<() => void>();

  function read() {
    if (!current) {
      try { current = parseAudioPreferences(storage().getItem(AUDIO_PREFS_KEY)); }
      catch { current = DEFAULT_AUDIO_PREFERENCES; }
    }
    return current;
  }

  function updateValue(next: AudioPreferences) {
    const previous = read();
    if (previous.soundOn === next.soundOn && previous.musicVolume === next.musicVolume && previous.musicMuted === next.musicMuted &&
        previous.effectsVolume === next.effectsVolume && previous.effectsMuted === next.effectsMuted) return false;
    current = next;
    return true;
  }

  return {
    read,
    update(change: Partial<AudioPreferences>) {
      const next = normalizeAudioPreferences({ ...read(), ...change });
      if (!updateValue(next)) return;
      try { storage().setItem(AUDIO_PREFS_KEY, JSON.stringify(next)); } catch { /* Keep the current page's mix. */ }
      listeners.forEach(listener => listener());
    },
    receive(raw: string | null) {
      if (updateValue(parseAudioPreferences(raw))) listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
