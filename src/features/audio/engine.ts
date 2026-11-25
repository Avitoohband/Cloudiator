import { audioLevels, DEFAULT_AUDIO_PREFERENCES, type AudioPreferences } from './preferences';
import { SCENE_MUSIC, SOUND_MANIFEST, type EffectId, type MusicId, type SoundId, type SoundManifest, type SoundScene } from './sound-manifest';

const FADE_TIME_CONSTANT = 0.025;
const FADE_SECONDS = 0.12;
const MAX_EFFECT_VOICES = 4;
const CLICK_INTERVAL_SECONDS = 0.08;

type MusicLoad = { id: MusicId; controller: AbortController };
type MusicVoice = { id: MusicId; source: AudioBufferSourceNode; gain: GainNode; fading: boolean };

export function createAudioEngine(context: AudioContext, manifest: SoundManifest = SOUND_MANIFEST, request = fetch) {
  const musicBus = context.createGain();
  const effectsBus = context.createGain();
  for (const bus of [musicBus, effectsBus]) {
    bus.gain.value = 0;
    bus.connect(context.destination);
  }

  let levels = audioLevels(DEFAULT_AUDIO_PREFERENCES);
  let active = false;
  let currentScene: SoundScene | null = null;
  let desiredMusic: MusicId | null = null;
  let musicLoad: MusicLoad | null = null;
  let readyMusic: { id: MusicId; buffer: AudioBuffer } | null = null;
  let music: MusicVoice | null = null;
  let lastClick = -Infinity;
  const failed = new Set<SoundId>();
  const effects = new Map<EffectId, AudioBuffer>();
  const effectLoads = new Map<EffectId, AbortController>();
  const voices = new Set<AudioBufferSourceNode>();

  async function load(id: SoundId, controller: AbortController): Promise<AudioBuffer | null> {
    const file = manifest[id].file;
    if (!file || failed.has(id)) return null;
    try {
      const response = await request(file, { signal: controller.signal });
      if (!response.ok) throw new Error(`Audio response ${response.status}`);
      const bytes = await response.arrayBuffer();
      if (controller.signal.aborted) return null;
      const buffer = await context.decodeAudioData(bytes);
      return controller.signal.aborted ? null : buffer;
    } catch {
      if (!controller.signal.aborted) failed.add(id);
      return null;
    }
  }

  function releaseMusic(voice: MusicVoice) {
    voice.source.onended = null;
    voice.source.disconnect();
    voice.gain.disconnect();
    if (music === voice) music = null;
  }

  function startMusic(id: MusicId, buffer: AudioBuffer) {
    const source = context.createBufferSource();
    const gain = context.createGain();
    const voice = { id, source, gain, fading: false };
    source.buffer = buffer;
    source.loop = manifest[id].loop;
    gain.gain.value = 0;
    source.connect(gain);
    gain.connect(musicBus);
    source.onended = () => {
      releaseMusic(voice);
      reconcileMusic();
    };
    try {
      source.start();
      music = voice;
      gain.gain.setTargetAtTime(1, context.currentTime, FADE_TIME_CONSTANT);
    } catch {
      releaseMusic(voice);
      failed.add(id);
    }
  }

  function reconcileMusic() {
    if (musicLoad && musicLoad.id !== desiredMusic) {
      musicLoad.controller.abort();
      musicLoad = null;
    }
    if (readyMusic?.id !== desiredMusic) readyMusic = null;
    if (music && !active) {
      const voice = music;
      releaseMusic(voice);
      voice.source.stop();
    } else if (music && music.id !== desiredMusic && !music.fading) {
      music.fading = true;
      music.gain.gain.setTargetAtTime(0, context.currentTime, FADE_TIME_CONSTANT);
      music.source.stop(context.currentTime + FADE_SECONDS);
    }

    const id = desiredMusic;
    if (!id || !manifest[id].file || failed.has(id) || (music?.id === id && !music.fading)) return;
    if (readyMusic) {
      if (!music) {
        const { buffer } = readyMusic;
        readyMusic = null;
        startMusic(id, buffer);
      }
      return;
    }
    if (!musicLoad) {
      const pending = { id, controller: new AbortController() };
      musicLoad = pending;
      void load(id, pending.controller).then(buffer => {
        if (musicLoad !== pending) return;
        musicLoad = null;
        if (buffer) readyMusic = { id, buffer };
        reconcileMusic();
      });
    }
  }

  function cancelEffectLoads() {
    for (const controller of effectLoads.values()) controller.abort();
    effectLoads.clear();
  }

  function stopEffects() {
    cancelEffectLoads();
    for (const voice of voices) {
      voice.onended = null;
      voice.disconnect();
      voice.stop();
    }
    voices.clear();
  }

  return {
    sync(preferences: AudioPreferences, scene: SoundScene | null, foreground: boolean) {
      active = foreground;
      if (scene !== currentScene) {
        cancelEffectLoads();
        currentScene = scene;
      }
      const next = active ? audioLevels(preferences) : { music: 0, effects: 0 };
      if (levels.music !== next.music) musicBus.gain.setTargetAtTime(next.music, context.currentTime, FADE_TIME_CONSTANT);
      if (levels.effects !== next.effects) effectsBus.gain.setTargetAtTime(next.effects, context.currentTime, FADE_TIME_CONSTANT);
      levels = next;
      desiredMusic = scene && levels.music > 0 ? SCENE_MUSIC[scene] : null;
      reconcileMusic();
      if (levels.effects === 0) stopEffects();
    },
    play(id: EffectId) {
      if (levels.effects === 0 || !manifest[id].file || failed.has(id)) return;
      const buffer = effects.get(id);
      if (!buffer) {
        if (!effectLoads.has(id)) {
          const controller = new AbortController();
          effectLoads.set(id, controller);
          void load(id, controller).then(decoded => {
            if (effectLoads.get(id) !== controller) return;
            effectLoads.delete(id);
            if (decoded) effects.set(id, decoded);
          });
        }
        return;
      }
      if (voices.size >= MAX_EFFECT_VOICES) return;
      if (id === 'ui-click' && context.currentTime - lastClick < CLICK_INTERVAL_SECONDS) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(effectsBus);
      source.onended = () => {
        voices.delete(source);
        source.disconnect();
      };
      try {
        source.start();
        voices.add(source);
        if (id === 'ui-click') lastClick = context.currentTime;
      } catch {
        source.disconnect();
        failed.add(id);
      }
    },
  };
}

export type AudioEngine = ReturnType<typeof createAudioEngine>;
