import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { decodePng } from '../../assets/source/tools/png.mjs';
import { campAtlasKeys, loadAssetManifest, type AtlasDef } from '@/game/assets';
import { layoutCamp, planActorRoutine } from '@/game/actors';
import { createDemoWorld } from '@/game/demo-world';
import { npcPostTiles } from '@/game/npcs';
import { homeActorLook } from '@/features/homes/HomeRoomArt';

const assets = loadAssetManifest();
const camp = assets.maps.find(map => map.id === 'camp')!;
const trophyIds = ['wanderer', 'bloodied', 'den-breaker', 'warlords-end', 'kingslayer', 'finalist', 'victor', 'aerie-rescuer'];

function pixelsOf(atlas: AtlasDef) {
  const image = decodePng(readFileSync(join(__dirname, '..', '..', 'public', 'assets', atlas.image)));
  return (name: string) => {
    const frame = atlas.frames[name];
    expect(frame, name).toBeDefined();
    return Buffer.concat(Array.from({ length: frame.h }, (_, row) => {
      const from = ((frame.y + row) * image.width + frame.x) * 4;
      return image.rgba.subarray(from, from + frame.w * 4);
    }));
  };
}

describe('generated Homes art', () => {
  it('selects the equipped skin for visitors and sleepers, with normal looks after removal', () => {
    const base = createDemoWorld(1_791_592_800_000, 1, 0).actors[0];
    const actor = { ...base, appearance: null, looks: { banner: null, pet: null, skin: 'ashroad-ronin' as const } };
    const worn = homeActorLook(actor);
    expect(worn.layers).toContain('skin-ashroad-ronin');
    expect(worn.sleepLayers).toContain('skin-ashroad-ronin');
    const normal = homeActorLook({ ...actor, looks: { ...actor.looks, skin: null } });
    expect(normal.layers).toContain('cloth');
    expect(normal.sleepLayers).toContain('cloth');
    expect(normal.layers).not.toContain('skin-ashroad-ronin');
  });

  it('ships four distinct, opaque room backdrops and stable, nested trophy spots', () => {
    expect(assets.homes, 'the home scene metadata is bundled').toBeDefined();
    const { atlas, width, height, tiers } = assets.homes;
    expect([width, height]).toEqual([352, 192]);
    const def = assets.atlases[atlas];
    expect(campAtlasKeys(assets, camp)).not.toContain(atlas);
    expect(tiers.map(tier => tier.spots.map(spot => spot.spot))).toEqual([
      [], [1, 2], [1, 2, 3, 4], [1, 2, 3, 4, 5, 6],
    ]);
    expect(tiers[2].spots.slice(0, 2)).toEqual(tiers[1].spots);
    expect(tiers[3].spots.slice(0, 4)).toEqual(tiers[2].spots);
    const pixels = pixelsOf(def);
    const backdrops = tiers.map(tier => {
      const frame = def.frames[tier.backdrop];
      expect([frame.w, frame.h]).toEqual([width, height]);
      const image = pixels(tier.backdrop);
      expect(image.every((channel, index) => index % 4 !== 3 || channel === 255)).toBe(true);
      for (const spot of tier.spots) {
        expect(spot.x).toBeGreaterThan(0);
        expect(spot.x).toBeLessThan(width);
        expect(spot.y).toBeGreaterThan(0);
        expect(spot.y).toBeLessThan(height);
      }
      return image.toString('base64');
    });
    expect(new Set(backdrops).size).toBe(4);
  });

  it('ships distinct transparent trophy sprites and separate plinth art in the shared palette', () => {
    expect(assets.homes, 'the home scene metadata is bundled').toBeDefined();
    const { atlas, trophies, tiers } = assets.homes;
    expect(Object.keys(trophies).sort()).toEqual([...trophyIds].sort());
    const def = assets.atlases[atlas];
    const pixels = pixelsOf(def);
    const palette = new Set(Object.values(assets.palette).map(c => Number.parseInt(c.slice(1), 16)));
    const frames = [...Object.values(trophies), tiers[1].stand!, tiers[3].stand!];
    const images = frames.map(name => {
      const sprite = pixels(name);
      let opaque = 0;
      for (let i = 0; i < sprite.length; i += 4) {
        if (sprite[i + 3] === 0) continue;
        expect(sprite[i + 3]).toBe(255);
        expect(palette.has(sprite.readUIntBE(i, 3)), name).toBe(true);
        opaque++;
      }
      expect(opaque, name).toBeGreaterThan(30);
      expect(opaque, name).toBeLessThan(sprite.length / 4);
      return sprite.toString('base64');
    });
    expect(new Set(images).size).toBe(frames.length);
  });

  it('puts one interactive, passable doorway outside Resting quarters and away from reserved places', () => {
    const { atlas, prop: door } = assets.homes.entrance;
    expect(campAtlasKeys(assets, camp)).toContain(atlas);
    expect(door.interact).toBe('home');
    expect([door.x, door.y, door.w, door.d]).toEqual([29, 35, 1, 1]);
    expect(door.walkable).toBe(true);
    expect(camp.walkable[door.y][door.x]).toBe('1');
    const overlap = ({ x, y }: { x: number; y: number }) => x === door.x && y === door.y;
    expect(camp.zones.flatMap(zone => zone.stations).some(overlap)).toBe(false);
    expect(assets.campLife.routes.flatMap(route => route.points).some(overlap)).toBe(false);
    expect(assets.campSeasonal.christmas.props.some(overlap)).toBe(false);
    expect(npcPostTiles().has([door.x, door.y].join(','))).toBe(false);
    expect(camp.props.some(prop => door.x >= prop.x && door.x < prop.x + prop.w
      && door.y >= prop.y && door.y < prop.y + prop.d)).toBe(false);
    expect(assets.atlases[atlas].frames[door.frame]).toBeDefined();
  });

  it('marks owners without a sleep cot using the same allocation that draws camp', () => {
    const slot = 373_248;
    const base = createDemoWorld(1_791_592_800_000, 1, 0).actors[0];
    const actors = Array.from({ length: 100 }, (_, i) => ({
      ...base,
      gladiatorId: 'home-test-' + i,
      location: 'rest' as const,
      resting: false,
    }));
    const asleep = actors.filter(actor => planActorRoutine(actor, slot).variant === 'sleep');
    expect(asleep.length).toBeGreaterThan(12);
    const lone = layoutCamp([asleep[0]], camp, slot);
    expect(lone.placements.get(asleep[0].gladiatorId)?.stationId).toMatch(/^sleep-/);
    expect(lone.sleepOverflow, 'an assigned cot is available').toEqual([]);
    const inactive = { ...asleep[0], resting: true };
    const crowd = layoutCamp([...actors.filter(a => a !== asleep[0]), inactive], camp, slot);
    const sleepersWithoutCot = asleep.filter(a => a !== asleep[0]
      && !crowd.placements.get(a.gladiatorId)?.stationId?.startsWith('sleep-')).map(a => a.gladiatorId);
    expect(sleepersWithoutCot.length).toBeGreaterThan(0);
    expect(crowd.sleepOverflow).toEqual(sleepersWithoutCot);
  });
});
