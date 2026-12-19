import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CATALOG_V1 } from '@domain/catalog-v1';
import { createDisplayClock } from '../../src/game/display-clock';
import { registerServerClock, serverNowMs } from '../../src/game/server-clock';
import { initialFitting } from '../../src/features/supporter/fitting-room';
import { dungeonLeaderLook } from '../../src/game/dungeon-scene';
import { loadAssetManifest } from '../../src/game/assets';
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
