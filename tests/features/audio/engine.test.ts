import { describe, expect, it, vi } from 'vitest';
import type { FriendRow } from '@contracts/friends';
import { createAudioEngine } from '../../../src/features/audio/engine';
import { createFriendRequestAlert } from '../../../src/features/friends/friend-request-alert';
import { DEFAULT_AUDIO_PREFERENCES } from '../../../src/features/audio/preferences';
import { SOUND_MANIFEST } from '../../../src/features/audio/sound-manifest';

const mix = { ...DEFAULT_AUDIO_PREFERENCES, soundOn: true };
/** The shipped catalog with the menu sounds (loaded as soon as effects are on) left without a file, for the other sounds' tests. */
const withoutMenus = Object.fromEntries(Object.entries(SOUND_MANIFEST).map(([id, entry]) =>
  [id, id.startsWith('ui-') ? { ...entry, file: null } : entry])) as typeof SOUND_MANIFEST;
const configured = {
  ...withoutMenus,
  'camp-music': { ...SOUND_MANIFEST['camp-music'], file: '/audio/camp.1.ogg' },
  'arena-music': { ...SOUND_MANIFEST['arena-music'], file: '/audio/arena.1.ogg' },
  'dungeon-music': { ...SOUND_MANIFEST['dungeon-music'], file: '/audio/dungeon.1.ogg' },
  hit: { ...SOUND_MANIFEST.hit, file: '/audio/hit.1.ogg' },
};

function gain() {
  return { gain: { value: 1, setTargetAtTime: vi.fn() }, connect: vi.fn(), disconnect: vi.fn() };
}

function source() {
  return { loop: false, buffer: null, connect: vi.fn(), disconnect: vi.fn(), start: vi.fn(), stop: vi.fn(), onended: null as (() => void) | null };
}

function fakeAudio() {
  const gains: ReturnType<typeof gain>[] = [];
  const sources: ReturnType<typeof source>[] = [];
  const rawContext = {
    destination: {}, currentTime: 0,
    createGain: () => { const node = gain(); gains.push(node); return node; },
    createBufferSource: () => { const node = source(); sources.push(node); return node; },
    decodeAudioData: vi.fn(async () => ({ duration: 1 }) as AudioBuffer),
  };
  const request = vi.fn<typeof fetch>(async () => new Response(new ArrayBuffer(1)));
  return { context: rawContext as unknown as AudioContext, rawContext, gains, sources, request };
}

const MENU_FILES = Object.entries(SOUND_MANIFEST).filter(([id]) => id.startsWith('ui-')).map(([, entry]) => entry.file!);

async function flushLoads() {
  for (let step = 0; step < 14; step++) await Promise.resolve();
}

describe('audio engine', () => {
  it('keeps the shipped catalog silent until opt-in and loads each sound on demand', async () => {
    const { context, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, withoutMenus, request);
    engine.sync(DEFAULT_AUDIO_PREFERENCES, 'camp', true);
    engine.play('potion');
    await flushLoads();
    expect(request).not.toHaveBeenCalled();
    expect(sources).toHaveLength(0);

    engine.sync(mix, 'camp', true);
    await flushLoads();
    expect(request.mock.calls.map(([path]) => path)).toEqual([SOUND_MANIFEST['camp-music'].file]);
    expect(sources.map(sound => sound.loop)).toEqual([true]);

    engine.play('potion');
    await flushLoads();
    engine.play('potion');
    expect(request.mock.calls.map(([path]) => path)).toEqual([SOUND_MANIFEST['camp-music'].file, SOUND_MANIFEST.potion.file]);
    expect(sources.map(sound => sound.loop)).toEqual([true, false]);
  });

  it('loads only audible channels and keeps the gains independent', async () => {
    const { context, request, gains, sources } = fakeAudio();
    const engine = createAudioEngine(context, configured, request);
    engine.sync({ ...mix, musicMuted: true, effectsVolume: 0 }, 'camp', true);
    engine.play('hit');
    expect(request).not.toHaveBeenCalled();
    engine.sync(mix, 'camp', true);
    await flushLoads();
    expect(request).toHaveBeenCalledTimes(1);
    expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.3, 0, expect.any(Number));
    expect(gains[1].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.6, 0, expect.any(Number));
    expect(sources[0].loop).toBe(true);
    engine.sync({ ...mix, effectsMuted: true }, 'camp', true);
    expect(gains[0].gain.setTargetAtTime).toHaveBeenLastCalledWith(0.3, 0, expect.any(Number));
    expect(gains[1].gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 0, expect.any(Number));
    expect(sources[0].stop).not.toHaveBeenCalled();
  });

  it('aborts obsolete loads and waits for the outgoing loop before playing the latest scene', async () => {
    const { context, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, configured, request);
    engine.sync(mix, 'camp', true);
    const oldRequest = request.mock.calls[0][1]?.signal;
    engine.sync(mix, 'arena', true);
    expect(oldRequest?.aborted).toBe(true);
    await flushLoads();
    expect(sources).toHaveLength(1);
    engine.sync(mix, 'camp', true);
    engine.sync(mix, 'dungeon', true);
    await flushLoads();
    expect(sources[0].stop).toHaveBeenCalledTimes(1);
    expect(sources).toHaveLength(1);
    sources[0].onended?.();
    await flushLoads();
    expect(request.mock.calls.map(([file]) => file)).toEqual(['/audio/camp.1.ogg', '/audio/arena.1.ogg', '/audio/camp.1.ogg', '/audio/dungeon.1.ogg']);
    expect(sources).toHaveLength(2);
    expect(sources[1].loop).toBe(true);
  });

  it('drops uncached cues and caps effects at four active voices without replaying a backlog', async () => {
    const { context, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, configured, request);
    engine.sync(mix, 'expedition', true);
    engine.play('hit');
    engine.play('hit');
    await flushLoads();
    expect(request).toHaveBeenCalledTimes(1);
    expect(sources).toHaveLength(0);
    for (let count = 0; count < 6; count++) engine.play('hit');
    expect(sources).toHaveLength(4);
    engine.sync(mix, 'expedition', false);
    expect(sources.every(voice => voice.stop.mock.calls.length === 1)).toBe(true);
    engine.play('hit');
    engine.sync(mix, 'expedition', true);
    expect(sources).toHaveLength(4);
    engine.play('hit');
    expect(sources).toHaveLength(5);
  });

  it('handles unavailable media and failed decoding once per cue', async () => {
    const { context, request, rawContext, sources } = fakeAudio();
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    rawContext.decodeAudioData.mockRejectedValueOnce(new Error('codec'));
    const engine = createAudioEngine(context, configured, request);
    engine.sync(mix, 'camp', true);
    engine.play('hit');
    await flushLoads();
    engine.sync(mix, 'camp', true);
    engine.play('hit');
    await flushLoads();
    expect(request).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(0);
  });

  it('warms a preloaded cue only while effects are audible, and never plays it by itself', async () => {
    const { context, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, withoutMenus, request);
    engine.preload('friend-request');
    engine.sync({ ...mix, musicMuted: true, effectsMuted: true }, 'camp', true);
    engine.sync({ ...mix, musicMuted: true }, 'camp', false);
    await flushLoads();
    expect(request).not.toHaveBeenCalled();
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    await flushLoads();
    expect(request.mock.calls.map(([path]) => path)).toEqual([SOUND_MANIFEST['friend-request'].file]);
    expect(sources).toHaveLength(0);
    engine.play('friend-request');
    expect(sources).toHaveLength(1);
  });

  it('hears the first friend request of a session: the alert\'s silent first read warms its sound', async () => {
    const { context, sources } = fakeAudio();
    const engine = createAudioEngine(context, SOUND_MANIFEST, fakeAudio().request);
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    const alert = createFriendRequestAlert(engine.play, engine.preload);
    const old: FriendRow = { id: 'old', player: { gladiatorId: '30000000-0000-4000-8000-000000000003', name: 'Galen' },
      status: 'incoming-request', createdAtMs: 1 };
    const fresh: FriendRow = { id: 'new', player: { gladiatorId: '30000000-0000-4000-8000-000000000002', name: 'Lucilla' },
      status: 'incoming-request', createdAtMs: 2 };
    expect(alert.observe([old], false)).toBeNull();
    await flushLoads();
    expect(sources).toHaveLength(0);
    expect(alert.observe([fresh, old], false)).toEqual(fresh);
    expect(sources).toHaveLength(1);
  });

  it('has every menu sound decoded before the first press, so a kind\'s first play is heard without a fetch', async () => {
    const { context, rawContext, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, SOUND_MANIFEST, request);
    // The page before its first press: effects on, nothing audible yet.
    engine.sync({ ...mix, musicMuted: true }, 'camp', false);
    await flushLoads();
    expect(MENU_FILES).toHaveLength(11);
    expect(request.mock.calls.map(([path]) => path)).toEqual(MENU_FILES);
    expect(rawContext.decodeAudioData).toHaveBeenCalledTimes(11);
    expect(sources).toHaveLength(0);
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    engine.play('ui-refused');
    expect(sources).toHaveLength(1);
    expect(request).toHaveBeenCalledTimes(11);
  });

  it('loads the menu sounds only once effects are on, and once a visit: a failed one stays silent', async () => {
    const { context, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, SOUND_MANIFEST, request);
    engine.sync({ ...mix, effectsMuted: true }, 'camp', true);
    engine.sync({ ...mix, musicMuted: true, effectsVolume: 0 }, 'camp', true);
    expect(request.mock.calls.map(([path]) => path)).toEqual([SOUND_MANIFEST['camp-music'].file]);
    // The first menu sound's file (the click) is missing.
    request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    // A change of scene while they load does not start them again.
    engine.sync({ ...mix, musicMuted: true }, 'arena', true);
    await flushLoads();
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    engine.play('ui-click');
    await flushLoads();
    expect(request).toHaveBeenCalledTimes(1 + 11);
    expect(sources.filter(voice => !voice.loop)).toHaveLength(0);
  });

  /** An engine with a menu sound, a game cue and a hit decoded, ready to play. */
  async function loadedEngine() {
    const audio = fakeAudio();
    const engine = createAudioEngine(audio.context, SOUND_MANIFEST, audio.request);
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    for (const id of ['reward', 'hit'] as const) engine.preload(id);
    await flushLoads();
    return { ...audio, engine };
  }

  it('a game cue cuts a menu sound that is still sounding', async () => {
    const { engine, rawContext, sources, gains } = await loadedEngine();
    engine.play('ui-open');
    rawContext.currentTime = 0.03;
    engine.play('reward');
    expect(sources).toHaveLength(2);
    const [menu, reward] = sources;
    // A very short fade, then the stop, so it does not click.
    expect(gains[2].gain.setTargetAtTime).toHaveBeenCalledWith(0, 0.03, expect.any(Number));
    expect(menu.stop).toHaveBeenCalledTimes(1);
    expect((menu.stop.mock.calls[0] as unknown[])[0]).toBeCloseTo(0.04, 5);
    expect(reward.start).toHaveBeenCalledTimes(1);
    expect(reward.stop).not.toHaveBeenCalled();
    // Cut once: a second cue finds nothing left to cut, and a menu sound never cuts a cue.
    engine.play('hit');
    rawContext.currentTime = 0.2;
    engine.play('ui-click');
    expect(menu.stop).toHaveBeenCalledTimes(1);
    expect(reward.stop).not.toHaveBeenCalled();
  });

  it('a game cue after the menu sound ended cuts nothing', async () => {
    const { engine, rawContext, sources } = await loadedEngine();
    engine.play('ui-open');
    sources[0].onended?.();
    rawContext.currentTime = 0.4;
    engine.play('reward');
    expect(sources[0].stop).not.toHaveBeenCalled();
    expect(sources[1].start).toHaveBeenCalledTimes(1);
  });

  it('fast menu sounds are spaced like the click', async () => {
    const { context, rawContext, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, SOUND_MANIFEST, request);
    engine.sync({ ...mix, musicMuted: true }, 'camp', true);
    for (const id of ['ui-tab', 'ui-open', 'ui-click', 'ui-step-up', 'potion'] as const) engine.preload(id);
    await flushLoads();
    engine.play('ui-tab');
    rawContext.currentTime = 0.05;
    engine.play('ui-open');
    engine.play('ui-click');
    engine.play('ui-step-up');
    expect(sources).toHaveLength(1);
    // Effects that are not menu sounds keep their own time.
    engine.play('potion');
    expect(sources).toHaveLength(2);
    rawContext.currentTime = 0.09;
    engine.play('ui-open');
    expect(sources).toHaveLength(3);
  });

  it('cancels in-flight effect loads when leaving a scene', async () => {
    const { context, request, sources } = fakeAudio();
    const engine = createAudioEngine(context, { ...configured, 'dungeon-music': { ...configured['dungeon-music'], file: null } }, request);
    engine.sync(mix, 'expedition', true);
    engine.play('hit');
    const previous = request.mock.calls[0][1]?.signal;
    engine.sync(mix, 'dungeon', true);
    expect(previous?.aborted).toBe(true);
    engine.play('hit');
    await flushLoads();
    expect(request).toHaveBeenCalledTimes(2);
    expect(sources).toHaveLength(0);
    engine.play('hit');
    expect(sources).toHaveLength(1);
  });
});
