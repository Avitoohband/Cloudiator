// 2.0.6 final wave, item 6: which pictures the raid scene asks for first is judged at the server's time, as every other dye check is.
import { afterEach, describe, expect, it } from 'vitest';
import type { RaidLiveFight } from '@contracts/raids';
import type { WorldSnapshot } from '@contracts/reads';
import { loadAssetManifest } from '@/game/assets';
import { createSceneBridge } from '@/game/bridge';
import { createDisplayClock } from '@/game/display-clock';
import { DYE_DETAILS } from '@/game/party-painter';
import { createRaidScene } from '@/game/raid-scene';
import { registerServerClock } from '@/game/server-clock';
import { ownerFixture, worldFixture } from '../fixtures/domain';

const HOUR = 3_600_000;
let off = () => {};
afterEach(() => off());

/** The loads a raid scene queues, with a stand-in Phaser: only `preload` runs. */
function firstLoads(world: WorldSnapshot) {
  const manifest = loadAssetManifest(), atlases: string[] = [], json: string[] = [];
  class Scene { load = { atlas: (key: string) => atlases.push(key), json: (key: string) => json.push(key), on: () => {} }; }
  const phaser = { Scene, Scenes: { Events: {} }, Loader: { Events: {} } } as unknown as Parameters<typeof createRaidScene>[0];
  const { scene } = createRaidScene(phaser, { manifest, atlasData: {}, assetBase: '/assets/', content: 'ironwake-redoubt', bridge: createSceneBridge(), onReady: () => {}, onError: () => {},
    input: () => ({ stages: [] as RaidLiveFight[], ownId: ownerFixture.gladiatorId, ownName: ownerFixture.name, replay: false, reduced: false, paused: false, time: () => 0,
      startMs: 0, jump: 0, world, snapshot: null }) });
  (scene as unknown as { preload(): void }).preload();
  return { atlases, json };
}

describe('the raid scene’s first art', () => {
  it('asks for the dye pictures by the server’s time, not the device’s', () => {
    const now = Date.now();
    const dyed = (endsAtMs: number): WorldSnapshot => ({ ...worldFixture, actors: worldFixture.actors.map(actor => actor.gladiatorId === ownerFixture.gladiatorId
      ? { ...actor, looks: { banner: null, pet: null, skin: null, weaponSkin: null, armorDye: { color: 'crimson', endsAtMs }, weaponDye: null, showWeapon: false, showShield: false } } : actor) });
    // The device's clock is two hours ahead of the server's: a dye that ends in an hour still runs.
    const clock = createDisplayClock();
    clock.sync(now - 2 * HOUR);
    off = registerServerClock(clock);
    expect(firstLoads(dyed(now - HOUR)).json).toEqual([DYE_DETAILS]);
    // And one that ended at the server is not loaded for.
    expect(firstLoads(dyed(now - 3 * HOUR)).json).toEqual([]);
  });
});
