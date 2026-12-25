// 2.0.9: the camp's map is drawn twice, by the camp (src/game/camp-scene.ts) and by the camp chapters of a trip replay
// (src/game/trip-camp-scene.ts, through src/game/map-layer.ts). The replay keeps the gated prop's gate too: before it, or before
// the server's clock has synced, it builds nothing of the prop.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadAssetManifest } from '@/game/assets';
import { CRATER_FROM_MS } from '@/game/crater-gate';
import { createDisplayClock } from '@/game/display-clock';
import { createMapLayer } from '@/game/map-layer';
import { registerServerClock } from '@/game/server-clock';

const manifest = loadAssetManifest();
const camp = manifest.maps.find(m => m.id === 'camp')!;
const ID = 'crater-closed-0@34,37';

/** A stand-in that answers every read and call with itself: enough scene and canvas for the layer to build in. */
function anything(): any {
  const self: any = new Proxy(function () {}, {
    get: (_target, name) => (name === Symbol.toPrimitive ? () => 0 : name === 'then' ? undefined : self),
    apply: () => self,
    construct: () => self,
    set: () => true,
  });
  return self;
}

/** The props the layer builds for the camp, and the frames of the images it adds to the scene. */
function built() {
  const frames: string[] = [];
  const stub = anything();
  const add = new Proxy({}, { get: (_target, kind) => (...args: unknown[]) => { if (kind === 'image') frames.push(String(args[3])); return stub; } });
  const scene = new Proxy({}, { get: (_target, name) => (name === 'add' ? add : stub) });
  const layer = createMapLayer(anything(), scene as never, manifest, camp);
  return { ids: layer.props().map(p => p.id), frames };
}

let off = () => {};
beforeEach(() => {
  vi.stubGlobal('document', { createElement: () => anything() });
  // The device's clock is well past the gate throughout: it must never decide.
  vi.useFakeTimers({ now: CRATER_FROM_MS + 86_400_000, toFake: ['Date'] });
});
afterEach(() => { off(); vi.useRealTimers(); vi.unstubAllGlobals(); });

/** The page's shared clock, anchored at `serverMs` (null: never synced). */
function serverAt(serverMs: number | null) {
  const clock = createDisplayClock();
  off = registerServerClock(clock);
  if (serverMs !== null) clock.sync(serverMs);
}

describe("the replay's camp map and the gated prop", () => {
  it.each([['before the clock syncs', null], ['before the gate', CRATER_FROM_MS - 60_000]])('leaves it out %s', (_when, serverMs) => {
    serverAt(serverMs);
    const { ids, frames } = built();
    expect(ids).not.toContain(ID);
    expect(ids).toHaveLength(camp.props.length - 1);
    expect(frames.filter(f => f.startsWith('crater'))).toEqual([]);
  });

  it('draws it from the gate', () => {
    serverAt(CRATER_FROM_MS);
    const { ids, frames } = built();
    expect(ids).toContain(ID);
    expect(ids).toHaveLength(camp.props.length);
    expect(frames.filter(f => f.startsWith('crater')).length).toBeGreaterThan(0);
  });
});
