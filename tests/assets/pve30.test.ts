import { describe, expect, it } from 'vitest';
import { loadAssetManifest, validateAnimations, validateMaps } from '@/game/assets';
import { journeyMap, legPath } from '@/game/expedition-path';
import { expeditionRevealMarks, renderExpeditionStage } from '@/game/expedition-stage';
import { EXPEDITION_FIXTURE_TIMELINES } from '../fixtures/expeditions';

describe('level-30 PvE assets', () => {
  it('bundles connected maps and marked encounters for every new destination', () => {
    const manifest = loadAssetManifest();
    const destinations = ['slatewater-ford', 'cinderstep-pass', 'stormglass-ridge', 'sunbreak-summit',
      'siltgate-cistern', 'ashvault-foundry', 'skychain-bastion', 'deep'];
    for (const [position, id] of destinations.entries()) {
      const map = manifest.maps.find(map => map.id === id);
      expect(map, id).toBeDefined();
      expect(map?.expedition?.encounters, id).toHaveLength(position < 4 ? 3 : 4);
      expect(manifest.atlases.closeups.frames[id], id).toBeDefined();
      for (const encounter of map?.expedition?.encounters ?? []) {
        expect(manifest.actors.creatures.some(actor => actor.id === encounter.creature), encounter.creature).toBe(true);
      }
    }
    expect(validateMaps(manifest)).toEqual([]);
    expect(validateAnimations(manifest)).toEqual([]);
    const deepBosses = Object.values(manifest.actors.deepCreatures).map(encounters => encounters[3]);
    expect(deepBosses).toEqual(['the-undertow', 'the-coal-crown', 'the-hollow-gale', 'the-last-lantern']);
    for (const encounters of Object.values(manifest.actors.deepCreatures)) {
      expect(encounters.every(id => manifest.actors.creatures.some(actor => actor.id === id))).toBe(true);
    }
  });

  it('ships distinct icons for the drop-only templates and resolves equipped layers', () => {
    const manifest = loadAssetManifest();
    const samples = ['slatewater-axe', 'siltgate-blade', 'embercord-bow', 'ashvault-plate', 'ridgewire-bow',
      'skychain-spear', 'summit-plate'];
    expect(new Set(samples.map(id => manifest.icons[id])).size).toBe(samples.length);
    for (const id of samples) {
      expect(manifest.atlases.icons.frames[manifest.icons[id]], id).toBeDefined();
      expect(manifest.equipmentLayers[id], id).toBeTruthy();
    }
  });

  it('walks the Deep’s fourth marked encounter and polls its 16-minute cadence', () => {
    const departure = EXPEDITION_FIXTURE_TIMELINES.woodland.stages[0];
    const start = departure.startedAtMs;
    const minute = 60_000;
    const timeline = { ...EXPEDITION_FIXTURE_TIMELINES.woodland,
      stages: [{ ...departure, endsAtMs: start + 16 * minute }] };
    const state = renderExpeditionStage(timeline, start, 4);
    expect(expeditionRevealMarks(state)).toEqual([16, 32, 48, 64, 80].map(offset => start + offset * minute));
    const cave = loadAssetManifest().maps.find(map => map.id === 'deep')!;
    const frames = cave.props.map(prop => prop.frame);
    expect(frames).toEqual(expect.arrayContaining(['deep-grate', 'deep-ward', 'deep-bridge', 'deep-lantern']));
    expect(frames.some(frame => /pine|tree/.test(frame))).toBe(false);
    const route = journeyMap(cave);
    expect(legPath(route, 'search-4', 'encounter-4')).not.toBeNull();
    expect(legPath(route, 'encounter-4', 'search-5')).not.toBeNull();
  });
});
