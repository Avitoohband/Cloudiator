import { audioLevels, DEFAULT_AUDIO_PREFERENCES, type AudioPreferences } from './preferences';
import { SCENE_MUSIC, SOUND_MANIFEST, type EffectId, type MusicId, type SoundId, type SoundManifest, type SoundScene } from './sound-manifest';

const FADE_TIME_CONSTANT = 0.025;
const FADE_SECONDS = 0.12;
const MAX_EFFECT_VOICES = 4;
/** The least time between two menu sounds: every `ui-*` cue shares one timer, so fast presses of different controls never pile up. */
const CLICK_INTERVAL_SECONDS = 0.08;
/** A menu sound a game cue cuts fades this fast (the time constant, then the stop), so it does not click. */
const CUT_TIME_CONSTANT = 0.003;
const CUT_SECONDS = 0.01;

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
  let lastMenuSound = -Infinity;
  const failed = new Set<SoundId>();
  const effects = new Map<EffectId, AudioBuffer>();
  const effectLoads = new Map<EffectId, AbortController>();
  /** Cues to have ready before their first play (a rare cue such as a friend request would otherwise drop its only play). */
  const warm = new Set<EffectId>();
  const voices = new Set<AudioBufferSourceNode>();
  /** The menu sounds still sounding, each through a gain of its own so a game cue can cut it. */
  const menuVoices = new Map<AudioBufferSourceNode, GainNode>();
  /** The menu sounds: fetched and decoded once, as soon as effects are on, so the first press of each kind is heard. */
  const menuSounds = new Set((Object.keys(manifest) as SoundId[]).filter((id): id is EffectId => id.startsWith('ui-')));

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

  /** Fetches and decodes an effect into the cache (nothing plays); a cached, loading, failed or file-less cue is left alone. */
  function loadEffect(id: EffectId) {
    if (!manifest[id].file || failed.has(id) || effects.has(id) || effectLoads.has(id)) return;
    const controller = new AbortController();
    effectLoads.set(id, controller);
    void load(id, controller).then(decoded => {
      if (effectLoads.get(id) !== controller) return;
      effectLoads.delete(id);
      if (decoded) effects.set(id, decoded);
    });
  }

  /** `keepMenu` leaves the menu sounds loading: they belong to no scene and are wanted while effects are on. */
  function cancelEffectLoads(keepMenu: boolean) {
    for (const [id, controller] of effectLoads) {
      if (keepMenu && menuSounds.has(id)) continue;
      controller.abort();
      effectLoads.delete(id);
    }
  }

  function stopEffects(keepMenu: boolean) {
    cancelEffectLoads(keepMenu);
    for (const voice of voices) {
      voice.onended = null;
      voice.disconnect();
      voice.stop();
    }
    voices.clear();
    menuVoices.clear();
  }

  /** The game cue wins: a press that also brings a reward or a level (its menu just opened) is not two sounds at once. */
  function cutMenuVoices() {
    for (const [source, gain] of menuVoices) {
      gain.gain.setTargetAtTime(0, context.currentTime, CUT_TIME_CONSTANT);
      source.stop(context.currentTime + CUT_SECONDS);
      voices.delete(source);
    }
    menuVoices.clear();
  }

  return {
    sync(preferences: AudioPreferences, scene: SoundScene | null, foreground: boolean) {
      active = foreground;
      const effectsOn = audioLevels(preferences).effects > 0;
      if (scene !== currentScene) {
        cancelEffectLoads(effectsOn);
        currentScene = scene;
      }
      const next = active ? audioLevels(preferences) : { music: 0, effects: 0 };
      if (levels.music !== next.music) musicBus.gain.setTargetAtTime(next.music, context.currentTime, FADE_TIME_CONSTANT);
      if (levels.effects !== next.effects) {
        // Not yet resumed (the press that resumes it is being heard): no fade, or the first short click would be swallowed by it.
        if (context.state === 'suspended') effectsBus.gain.setValueAtTime(next.effects, context.currentTime);
        else effectsBus.gain.setTargetAtTime(next.effects, context.currentTime, FADE_TIME_CONSTANT);
      }
      levels = next;
      desiredMusic = scene && levels.music > 0 ? SCENE_MUSIC[scene] : null;
      reconcileMusic();
      if (levels.effects === 0) stopEffects(effectsOn);
      else for (const id of warm) loadEffect(id);
      // Also while the page waits for its first press (decoding needs no running context).
      if (effectsOn) for (const id of menuSounds) loadEffect(id);
    },
    /** Has `id` ready before its first play: it loads while effects are audible (now or after a later sync) and never plays by itself. */
    preload(id: EffectId) {
      warm.add(id);
      if (levels.effects > 0) loadEffect(id);
    },
    play(id: EffectId) {
      if (levels.effects === 0 || !manifest[id].file || failed.has(id)) return;
      const buffer = effects.get(id);
      if (!buffer) {
        loadEffect(id);
        return;
      }
      const menu = id.startsWith('ui-');
      if (!menu) cutMenuVoices();
      if (voices.size >= MAX_EFFECT_VOICES) return;
      if (menu && context.currentTime - lastMenuSound < CLICK_INTERVAL_SECONDS) return;
      const source = context.createBufferSource();
      source.buffer = buffer;
      const own = menu ? context.createGain() : null;
      if (own) {
        source.connect(own);
        own.connect(effectsBus);
      } else source.connect(effectsBus);
      source.onended = () => {
        voices.delete(source);
        menuVoices.delete(source);
        source.disconnect();
        own?.disconnect();
      };
      try {
        source.start();
        voices.add(source);
        if (own) {
          menuVoices.set(source, own);
          lastMenuSound = context.currentTime;
        }
      } catch {
        source.disconnect();
        failed.add(id);
      }
    },
  };
}

export type AudioEngine = ReturnType<typeof createAudioEngine>;
