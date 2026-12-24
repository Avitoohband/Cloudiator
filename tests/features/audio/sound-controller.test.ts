import { describe, expect, it, vi } from 'vitest';
import { createAudioPreferencesStore } from '../../../src/features/audio/preferences';
import { createSoundController } from '../../../src/features/audio/sound-controller';

function mockController(saved: string | null = null) {
  const preferences = createAudioPreferencesStore(() => ({ getItem: () => saved, setItem: vi.fn() }));
  const context = new EventTarget() as EventTarget & { state: AudioContextState; resume: () => Promise<void> };
  context.state = 'suspended';
  context.resume = vi.fn(async () => { context.state = 'running'; });
  const engine = { sync: vi.fn(), play: vi.fn(), preload: vi.fn() };
  const createContext = vi.fn(() => context as unknown as AudioContext);
  const loadEngine = vi.fn(async () => engine);
  const controller = createSoundController(preferences, { createContext, loadEngine });
  controller.setForeground(true);
  controller.setScene('camp');
  return { preferences, context, engine, createContext, loadEngine, controller };
}

describe('sound gesture and paint boundary', () => {
  it('uses the trusted enabling gesture synchronously and defers the engine until paint', async () => {
    const { controller, createContext, context, loadEngine, engine } = mockController();
    controller.activate();
    expect(createContext).not.toHaveBeenCalled();
    controller.toggle(true);
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(loadEngine).not.toHaveBeenCalled();
    controller.setScene('dungeon');
    controller.painted();
    await vi.waitFor(() => expect(engine.sync).toHaveBeenLastCalledWith(expect.objectContaining({ soundOn: true }), 'dungeon', true));
  });

  it('does not unlock from saved-on state, synthetic toggles, or storage updates', async () => {
    const { controller, preferences, createContext, context, engine } = mockController('{"soundOn":true}');
    controller.painted();
    controller.toggle();
    controller.toggle();
    preferences.receive('{"soundOn":true,"effectsVolume":40}');
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(context.resume).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(engine.sync).toHaveBeenCalled());
    // A context the browser starts by itself is no unlock either.
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    expect(engine.sync.mock.calls.every(([, , audible]) => audible === false)).toBe(true);
    controller.play('ui-click');
    expect(engine.play).not.toHaveBeenCalled();
    controller.activate();
    expect(engine.sync).toHaveBeenLastCalledWith(expect.objectContaining({ soundOn: true }), 'camp', true);
  });

  it('loads the engine before the first press when sound effects are on, and that press is heard at once', async () => {
    const { controller, context, engine, loadEngine } = mockController('{"soundOn":true}');
    vi.mocked(context.resume).mockReturnValueOnce(new Promise(() => {}));
    controller.painted();
    await vi.waitFor(() => expect(engine.sync).toHaveBeenCalled());
    expect(loadEngine).toHaveBeenCalledTimes(1);
    expect(context.resume).not.toHaveBeenCalled();
    // The press: the context is still suspended when its sound is asked for.
    controller.activate();
    controller.play('ui-open');
    expect(context.state).toBe('suspended');
    expect(engine.sync).toHaveBeenLastCalledWith(expect.objectContaining({ soundOn: true }), 'camp', true);
    expect(engine.play).toHaveBeenCalledWith('ui-open');
  });

  it('makes no context before the first press while sound effects are off', () => {
    for (const saved of [null, '{"soundOn":true,"effectsMuted":true}', '{"soundOn":true,"effectsVolume":0}']) {
      const { controller, createContext } = mockController(saved);
      controller.painted();
      expect(createContext).not.toHaveBeenCalled();
    }
  });

  it('reports blocking, retries only from the recovery action, and shares current settings', async () => {
    const { controller, context, loadEngine, engine } = mockController();
    const blocked = new DOMException('Autoplay', 'NotAllowedError');
    vi.mocked(context.resume).mockRejectedValueOnce(blocked).mockRejectedValueOnce(blocked);
    controller.painted();
    controller.toggle(true);
    await vi.waitFor(() => expect(controller.read().blocked).toBe(true));
    expect(loadEngine).not.toHaveBeenCalled();
    controller.activate();
    controller.retry();
    expect(context.resume).toHaveBeenCalledTimes(1);
    controller.retry(true);
    await Promise.resolve();
    expect(context.resume).toHaveBeenCalledTimes(2);
    expect(controller.read().blocked).toBe(true);
    expect(loadEngine).not.toHaveBeenCalled();
    controller.retry(true);
    await vi.waitFor(() => expect(engine.sync).toHaveBeenCalled());
    expect(controller.read().blocked).toBe(false);
    controller.play('crit');
    expect(engine.play).toHaveBeenCalledWith('crit');
    controller.setForeground(false);
    expect(engine.sync).toHaveBeenLastCalledWith(expect.any(Object), 'camp', false);
    controller.play('hit');
    expect(engine.play).toHaveBeenCalledTimes(1);
  });

  it('surfaces an interrupted context on return and discards deferred work from an off toggle', async () => {
    const { controller, context, engine, loadEngine } = mockController();
    let finish = () => {};
    const deferred = new Promise<typeof engine>(resolve => { finish = () => resolve(engine); });
    loadEngine.mockReturnValueOnce(deferred);
    controller.painted();
    controller.toggle(true);
    await vi.waitFor(() => expect(loadEngine).toHaveBeenCalled());
    controller.toggle(true);
    finish();
    await Promise.resolve();
    expect(engine.sync).toHaveBeenLastCalledWith(expect.objectContaining({ soundOn: false }), 'camp', true);
    controller.play('hit');
    expect(engine.play).not.toHaveBeenCalled();
    controller.toggle(true);
    controller.setForeground(false);
    context.state = 'suspended';
    context.dispatchEvent(new Event('statechange'));
    controller.setForeground(true);
    expect(controller.read().blocked).toBe(true);
    controller.retry(true);
    await vi.waitFor(() => expect(controller.read().blocked).toBe(false));
  });

  it('unlocks from a loading scene header and waits for the scene before importing', async () => {
    const { controller, loadEngine, context } = mockController();
    controller.setScene(null);
    controller.painted();
    controller.toggle(true);
    expect(context.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(loadEngine).not.toHaveBeenCalled();
    controller.setScene('arena');
    await vi.waitFor(() => expect(loadEngine).toHaveBeenCalledTimes(1));
  });

  it('lets a fresh gesture recover from a resume promise the browser leaves pending', async () => {
    vi.useFakeTimers();
    try {
      const { controller, context } = mockController();
      vi.mocked(context.resume).mockReturnValueOnce(new Promise(() => {}));
      controller.toggle(true);
      expect(controller.read().blocked).toBe(false);
      await vi.advanceTimersByTimeAsync(1200);
      expect(controller.read().blocked).toBe(true);
      controller.retry(true);
      await Promise.resolve();
      expect(context.resume).toHaveBeenCalledTimes(2);
      expect(controller.read().blocked).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows another retry after a running state change without waiting for the old resume promise', async () => {
    const { controller, context } = mockController();
    vi.mocked(context.resume).mockReturnValueOnce(new Promise(() => {}));
    controller.toggle(true);
    context.state = 'running';
    context.dispatchEvent(new Event('statechange'));
    context.state = 'suspended';
    context.dispatchEvent(new Event('statechange'));
    expect(controller.read().blocked).toBe(true);
    controller.retry(true);
    await Promise.resolve();
    expect(context.resume).toHaveBeenCalledTimes(2);
    expect(controller.read().blocked).toBe(false);
  });

  it('keeps a preload for the engine without creating or resuming a context', async () => {
    const { controller, createContext, context, engine } = mockController();
    controller.preload('friend-request');
    controller.painted();
    expect(createContext).not.toHaveBeenCalled();
    controller.toggle(true);
    expect(context.resume).toHaveBeenCalledTimes(1);
    await vi.waitFor(() => expect(engine.sync).toHaveBeenCalled());
    expect(engine.preload.mock.calls).toEqual([['friend-request']]);
    controller.preload('reward');
    expect(engine.preload).toHaveBeenLastCalledWith('reward');
    expect(context.resume).toHaveBeenCalledTimes(1);
  });

  it('allows a foreground fade while the next scene is loading', async () => {
    const { controller, engine } = mockController();
    controller.painted();
    controller.toggle(true);
    await vi.waitFor(() => expect(engine.sync).toHaveBeenCalled());
    controller.setScene(null);
    expect(engine.sync).toHaveBeenLastCalledWith(expect.objectContaining({ soundOn: true }), null, true);
    controller.play('hit');
    expect(engine.play).not.toHaveBeenCalled();
  });
});
