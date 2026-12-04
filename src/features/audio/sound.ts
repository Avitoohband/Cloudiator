'use client';

import { useEffect, useId, useSyncExternalStore } from 'react';
import { AUDIO_PREFS_KEY, createAudioPreferencesStore, DEFAULT_AUDIO_PREFERENCES } from './preferences';
import { createSoundController } from './sound-controller';
import type { EffectId, SoundScene } from './sound-manifest';

const store = createAudioPreferencesStore(() => window.localStorage);
const audio = createSoundController(store, {
  createContext() {
    const Audio = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Audio ? new Audio() : null;
  },
  async loadEngine(context) {
    const { createAudioEngine } = await import('./engine');
    return createAudioEngine(context);
  },
});

const serverSound = { preferences: DEFAULT_AUDIO_PREFERENCES, blocked: false };
const getServerSound = () => serverSound;

export function useSound() {
  const snapshot = useSyncExternalStore(audio.subscribe, audio.read, getServerSound);
  return { ...snapshot, update: audio.update, toggle: audio.toggle, retry: audio.retry };
}

export function playSound(effect: EffectId) { audio.play(effect); }

/** Loads `effect` ahead of its first play, once sound is on (an unloaded cue is dropped, not queued). Never plays or unlocks audio. */
export function preloadSound(effect: EffectId) { audio.preload(effect); }

const scenes = new Map<string, SoundScene | null>();
let sceneUpdateQueued = false;
let stopListening: (() => void) | undefined;
let storageListening = false;

function scheduleScene() {
  if (sceneUpdateQueued) return;
  sceneUpdateQueued = true;
  queueMicrotask(() => {
    sceneUpdateQueued = false;
    let active: SoundScene | null = null;
    for (const scene of scenes.values()) {
      if (scene && (active === null || scene !== 'camp')) active = scene;
    }
    audio.setScene(active);
  });
}

function listenInBrowser() {
  let repeating = false;
  function visibility() {
    repeating = false;
    audio.setForeground(document.visibilityState === 'visible' && document.hasFocus());
  }
  function pause() {
    repeating = false;
    audio.setForeground(false);
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' || event.key === ' ') repeating = event.repeat;
  }
  function keyup() { repeating = false; }
  function activate(event: MouseEvent) {
    if (!event.isTrusted || (event.detail === 0 && repeating) || !(event.target instanceof Element)) return;
    if (event.target.closest('[data-sound-control]')) return;
    const control = event.target.closest('button, a[href], [role="button"], [data-sound-click]');
    if (!control) return;
    audio.activate();
    if (control.closest('[data-sound-click]')) playSound('ui-click');
  }
  if (!storageListening) {
    storageListening = true;
    window.addEventListener('storage', event => {
      if (event.key !== AUDIO_PREFS_KEY && event.key !== null) return;
      try { if (event.storageArea === window.localStorage) store.receive(event.newValue); }
      catch { /* Privacy settings may deny localStorage access. */ }
    });
  }
  visibility();
  let paint = requestAnimationFrame(() => { paint = requestAnimationFrame(audio.painted); });
  document.addEventListener('visibilitychange', visibility);
  document.addEventListener('click', activate, true);
  document.addEventListener('keydown', keydown, true);
  document.addEventListener('keyup', keyup, true);
  window.addEventListener('focus', visibility);
  window.addEventListener('blur', pause);
  window.addEventListener('pagehide', pause);
  window.addEventListener('pageshow', visibility);
  return () => {
    pause();
    cancelAnimationFrame(paint);
    document.removeEventListener('visibilitychange', visibility);
    document.removeEventListener('click', activate, true);
    document.removeEventListener('keydown', keydown, true);
    document.removeEventListener('keyup', keyup, true);
    window.removeEventListener('focus', visibility);
    window.removeEventListener('blur', pause);
    window.removeEventListener('pagehide', pause);
    window.removeEventListener('pageshow', visibility);
  };
}

/** Camp is the fallback under an active scene. A null scene claims no track. */
export function useSoundScene(scene: SoundScene | null) {
  const lease = useId();
  useEffect(() => {
    stopListening ??= listenInBrowser();
    return () => {
      scenes.delete(lease);
      scheduleScene();
      if (scenes.size === 0) {
        stopListening?.();
        stopListening = undefined;
      }
    };
  }, [lease]);
  useEffect(() => {
    scenes.set(lease, scene);
    scheduleScene();
  }, [lease, scene]);
}
