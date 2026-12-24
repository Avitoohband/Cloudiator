import type { AudioEngine } from './engine';
import { audioLevels, type AudioPreferences, type createAudioPreferencesStore } from './preferences';
import type { EffectId, SoundScene } from './sound-manifest';

const RESUME_TIMEOUT_MS = 1200;

type PlaybackServices = {
  createContext(): AudioContext | null;
  loadEngine(context: AudioContext): Promise<AudioEngine>;
};

export function createSoundController(store: ReturnType<typeof createAudioPreferencesStore>, services: PlaybackServices) {
  let snapshot: { preferences: AudioPreferences; blocked: boolean } | undefined;
  let foreground = false;
  let scene: SoundScene | null = null;
  let painted = false;
  let context: AudioContext | null = null;
  let engine: AudioEngine | null = null;
  let engineRequested = false;
  let unlocked = false;
  /** A player's gesture has asked for sound: only then does a running context count as unlocked. */
  let gestured = false;
  let denied = false;
  let unavailable = false;
  let resumeTimer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<() => void>();
  /** Effects asked to be ready before their first play; handed to the engine once it exists (never a reason to create one). */
  const preloads = new Set<EffectId>();

  function audible() {
    const { music, effects } = audioLevels(store.read());
    return music > 0 || effects > 0;
  }

  function running() {
    return foreground && unlocked && context?.state === 'running';
  }

  function eligible() {
    return scene !== null && running() && audible();
  }

  /** Running, or a gesture's resume is on its way: a source started now is heard as soon as the context runs. */
  function live() {
    return running() || (foreground && resumeTimer !== null);
  }

  function effectsOn() {
    return audioLevels(store.read()).effects > 0;
  }

  /** The one context, created here or in the first gesture; false when the browser has none. */
  function ensureContext() {
    if (!context) {
      context = services.createContext();
      if (!context) { unavailable = true; return false; }
      context.addEventListener('statechange', stateChanged);
    }
    return true;
  }

  function read() {
    const preferences = store.read();
    const interrupted = foreground && unlocked && context?.state !== 'running';
    const blocked = audible() && (denied || interrupted);
    if (snapshot?.preferences !== preferences || snapshot.blocked !== blocked) snapshot = { preferences, blocked };
    return snapshot;
  }

  function refresh() {
    const previous = snapshot;
    const next = read();
    if (engine) {
      engine.sync(next.preferences, scene, live());
    } else if (context && !engineRequested && painted && (eligible() || (!gestured && effectsOn()))) {
      engineRequested = true;
      void services.loadEngine(context).then(loaded => {
        engine = loaded;
        for (const effect of preloads) loaded.preload(effect);
        refresh();
      }).catch(() => { /* A failed module or browser audio implementation leaves the game silent. */ });
    }
    if (previous !== next) listeners.forEach(listener => listener());
  }

  function stateChanged() {
    if (context?.state === 'running') {
      if (resumeTimer !== null) {
        clearTimeout(resumeTimer);
        resumeTimer = null;
      }
      unlocked = gestured;
      denied = false;
    }
    refresh();
  }

  function unlock(retry: boolean) {
    if (!foreground || !audible() || unavailable || resumeTimer !== null || (!retry && read().blocked)) return;
    try {
      if (!ensureContext() || !context) return;
      gestured = true;
      if (context.state === 'running') {
        stateChanged();
        return;
      }
      // Resume within the user's event. Some browsers keep a refused resume promise pending.
      const timer = setTimeout(() => settled(), RESUME_TIMEOUT_MS);
      resumeTimer = timer;
      function settled() {
        if (resumeTimer !== timer) return;
        clearTimeout(timer);
        resumeTimer = null;
        denied = context?.state !== 'running';
        stateChanged();
      }
      try { void context.resume().then(settled, settled); }
      catch { settled(); }
      // The press that unlocks is heard too: the engine is made audible while the resume is on its way.
      refresh();
    } catch (error) {
      denied = error instanceof DOMException && error.name === 'NotAllowedError';
      unavailable = !denied;
      refresh();
    }
  }

  store.subscribe(refresh);
  return {
    read,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setForeground(value: boolean) { foreground = value; refresh(); },
    setScene(value: SoundScene | null) { scene = value; refresh(); },
    painted() {
      painted = true;
      // With sound effects on, the context is made now (suspended; nothing is resumed) so the menu sounds are ready for the first press.
      if (!unavailable && effectsOn()) {
        try { ensureContext(); } catch { /* The first gesture tries again. */ }
      }
      refresh();
    },
    activate() { unlock(false); },
    retry(trusted = false) { if (trusted) unlock(true); },
    toggle(trusted = false) {
      const soundOn = !store.read().soundOn;
      if (!soundOn) denied = false;
      store.update({ soundOn });
      if (soundOn && trusted) unlock(true);
    },
    update(change: Partial<AudioPreferences>, trusted = false) {
      const wasAudible = audible();
      store.update(change);
      if (trusted && !wasAudible) unlock(false);
    },
    play(effect: EffectId) { if (scene !== null && live() && audible()) engine?.play(effect); },
    /** Has `effect` loaded ahead of its first play; it creates and resumes nothing (the engine waits for the player's gesture). */
    preload(effect: EffectId) {
      preloads.add(effect);
      engine?.preload(effect);
    },
  };
}
