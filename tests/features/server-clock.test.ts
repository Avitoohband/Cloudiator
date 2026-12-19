import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { createDisplayClock } from '../../src/game/display-clock';
import { registerServerClock, serverNowMs } from '../../src/game/server-clock';
import { initialFitting } from '../../src/features/supporter/fitting-room';
import { dungeonLeaderLook } from '../../src/game/dungeon-scene';
import { loadAssetManifest } from '../../src/game/assets';
import { useGameState } from '../../src/features/character/useGameState';
import { dyeClockAfterSync, dyeClockNow, useDyeClock } from '../../src/features/character/useDyeClock';
import { ownerFixture, worldFixture } from '../fixtures/domain';

const END = 2_000_000_000_000;
let off: (() => void) | null = null;
/** A synced display clock whose server time is `serverMs` while the device (Date.now) reads `deviceMs`. */
function serverAt(serverMs: number, deviceMs: number) {
  vi.setSystemTime(deviceMs);
  const clock = createDisplayClock();
  clock.sync(serverMs);
  off = registerServerClock(clock);
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { off?.(); off = null; vi.useRealTimers(); });

describe('dyes are judged by the server clock', () => {
  const dyed = { ...ownerFixture, looks: { banner: 'none' as const, pet: null, owned: [], bagSlotsBought: 0, armorDye: { color: 'gold' as const, endsAtMs: END } } };

  it('serverNowMs follows the synced display clock, and the device clock before it is synced or with none', () => {
    vi.setSystemTime(END + 5_000);
    expect(serverNowMs()).toBe(END + 5_000);
    const clock = createDisplayClock();
    off = registerServerClock(clock);
    expect(serverNowMs()).toBe(END + 5_000);
    clock.sync(END - 60_000);
    expect(serverNowMs()).toBe(END - 60_000);
  });
  it('a device clock ahead of the end does not drop a dye the server says still runs', () => {
    serverAt(END - 60_000, END + 3_600_000);
    expect(initialFitting(dyed).armorDye).toBe('gold');
  });
  it('a device clock behind the end does not keep a dye the server says has ended', () => {
    serverAt(END + 60_000, END - 3_600_000);
    expect(initialFitting(dyed).armorDye).toBeNull();
  });
  it('the dungeon leader look judges by the server clock too', () => {
    const wolf = CATALOG_V1.dungeons['wolf-den'];
    const actor = { ...worldFixture.actors[0], name: 'Aster', looks: { banner: null, pet: null, armorDye: { color: 'gold' as const, endsAtMs: END } } };
    const world = { ...worldFixture, actors: [actor] };
    const manifest = loadAssetManifest();
    const dyes = () => dungeonLeaderLook(wolf, 'Enter Wolf Den with Aster', world, null, undefined, manifest).dyes ?? {};
    serverAt(END - 60_000, END + 3_600_000);
    expect(Object.values(dyes())).toContain('gold');
    off?.();
    serverAt(END + 60_000, END - 3_600_000);
    expect(Object.keys(dyes())).toHaveLength(0);
  });
});

describe('useDyeClock and the page wiring', () => {
  const looks = { armorDye: { color: 'gold' as const, endsAtMs: END } };
  /** A page: its game state registers the clock (synced to `serverMs` here, as a world read would), and a portrait reads the hook. */
  function Probe({ serverMs }: { serverMs: number }) {
    const game = useGameState(null, { fixture: false });
    game.clock.sync(serverMs);
    return createElement(Portrait);
  }
  function Portrait() {
    const nowMs = useDyeClock([looks]);
    return createElement('p', null, nowMs < END ? 'dyed' : 'plain');
  }
  const page = (serverMs: number) => renderToStaticMarkup(createElement(Probe, { serverMs }));

  it('a device clock ahead of the end keeps a dye the server says still runs', () => {
    vi.setSystemTime(END + 3_600_000);
    expect(page(END - 60_000)).toContain('dyed');
  });
  it('a device clock behind the end drops a dye the server says has ended', () => {
    vi.setSystemTime(END - 3_600_000);
    expect(page(END + 60_000)).toContain('plain');
  });
  it('a sync that lands after the first render (before its effect) is judged again once, on server time', () => {
    vi.setSystemTime(END + 3_600_000);
    const clock = createDisplayClock();
    off = registerServerClock(clock);
    const first = dyeClockNow('x');
    expect(first).toMatchObject({ nowMs: END + 3_600_000, synced: false });
    expect(dyeClockAfterSync(first)).toBe(first);
    clock.sync(END - 60_000);
    const again = dyeClockAfterSync(first);
    expect(again).toEqual({ ends: 'x', nowMs: END - 60_000, synced: true });
    expect(dyeClockAfterSync(again)).toBe(again);
  });
});
