import { describe, expect, it } from 'vitest';
import { CATALOG_V2 } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { v4CapacityPlan } from './capacity-workload.ts';

describe('v4 capacity workload', () => {
  it('seeds 200 players with eligible expeditions, full dungeon duos, Deep bookings and one raid', () => {
    const { characters, parties, raid, deep, tournament } = v4CapacityPlan(200);
    expect(characters).toHaveLength(200);
    expect(parties).toHaveLength(20);
    expect(new Set(parties.flat()).size).toBe(40);
    expect(deep).toHaveLength(20);
    expect(tournament).toHaveLength(20);
    expect(tournament.every(index => characters[index].level === 1 && characters[index].schedule.evening.kind === 'arena')).toBe(true);
    expect(raid).toBe(0);
    expect(characters[raid].level).toBeGreaterThanOrEqual(27);
    expect(characters[raid].schedule.morning.kind).toBe('rest');
    for (const member of parties.flat()) {
      expect(characters[member].schedule.afternoon).toEqual({ kind: 'dungeon', dungeonId: 'wolf-den' });
      expect(characters[member].level).toBeGreaterThanOrEqual(3);
    }
    for (const index of deep) {
      expect(characters[index].level).toBeGreaterThanOrEqual(15);
      expect(parties.flat()).not.toContain(index);
    }
    const expeditions = new Set<string>();
    for (const { level, schedule } of characters) {
      if (schedule.morning.kind !== 'expedition') continue;
      expeditions.add(schedule.morning.expeditionId);
      expect(level).toBeGreaterThanOrEqual(CATALOG_V2.expeditions[schedule.morning.expeditionId].requiredLevel);
    }
    expect([...expeditions].sort()).toEqual(['cinderstep-pass', 'mountain', 'outpost', 'slatewater-ford', 'stormglass-ridge', 'woodland']);
    expect(characters.filter(p => p.schedule.evening.kind === 'arena')).toHaveLength(140);
  });

  it('keeps raid, dungeon, Deep and Arena represented even with three characters', () => {
    const { characters, parties, raid, deep } = v4CapacityPlan(3);
    expect(raid).toBe(0);
    expect(parties).toEqual([]);
    expect(deep).toEqual([2]);
    expect(characters[1].schedule.afternoon.kind).toBe('dungeon');
    expect(characters[1].schedule.evening.kind).toBe('arena');
    expect(characters[2].schedule.morning.kind).toBe('expedition');
  });
});
