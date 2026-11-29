import { describe, expect, it } from 'vitest';
import { cells } from '../../scripts/balance/raids-sim.ts';
import { PVE_ORIGINAL_WEAPON_DAMAGE } from '@domain/catalog-v2.ts';
import { planRaidSegment, type RaidSegmentInput } from '@domain/raids.ts';
import { RULES_V4 } from '@domain/rules-v4.ts';

const soloSeed = 'raids-v4-keeper-calibration:30000';
const dragonSeed = 'raids-party-v4:aerie-confirm-2:50000';
const roster = (code: string) => cells.find(cell => cell.code === code)!.seats;
const startSlotIndex = 301;
const first = (content: RaidSegmentInput['content'] = 'ironwake-redoubt', mode: RaidSegmentInput['mode'] = 'solo', seed = soloSeed): RaidSegmentInput => ({
  kind: 'raid-segment', recipeVersion: 1, rulesVersion: 'v4', runId: 'raid-run', startSlotIndex, slotIndex: startSlotIndex,
  segment: 1, content, mode, seed, seats: roster(mode === 'solo' ? 'ironwake-solo-entry' : 'aerie-standard-entry'),
});

describe('raid segment planning', () => {
  it('checkpoints afternoon without a payout and consumes the same health, seed and potion snapshot in the evening', () => {
    const input = first();
    const afternoon = planRaidSegment(input, soloSeed, RULES_V4);
    expect(afternoon.stages.map(stage => [stage.ordinal, stage.offsetMs / 60_000])).toEqual([[1, 16], [2, 40], [3, 64]]);
    expect(afternoon.outcomes).toBeUndefined();
    expect(afternoon.carry.defeated).toBe(false);
    const request = { ...input, segment: 2 as const, slotIndex: startSlotIndex + 1, carry: afternoon.carry };
    const evening = planRaidSegment(request, soloSeed, RULES_V4);
    expect(evening.stages.map(stage => [stage.ordinal, stage.offsetMs / 60_000])).toEqual([[4, 104], [5, 144]]);
    expect(evening.stages[0].log.participants[0].initialHealth).toBe(afternoon.carry.units[0].hp);
    expect(evening.outcomes?.[0]).toMatchObject({ entered: [1, 2, 3, 4, 5], won: [1, 2, 3, 4, 5], bossEntered: true,
      result: 'victory', rewards: { xp: 1250, money: 75 } });
    expect(evening.outcomes?.[0].potionsUsed).toBeLessThanOrEqual(2);
    expect(JSON.stringify(planRaidSegment(request, soloSeed, RULES_V4))).toBe(JSON.stringify(evening));
  });

  it('finishes an early loss as a terminal no-combat evening without a chest', () => {
    const seed = 'raids-v4-keeper-calibration:30001';
    const original = roster('ironwake-solo-no-role')[0];
    const weapon = original.build.equipment.weapon!;
    const damage = PVE_ORIGINAL_WEAPON_DAMAGE[weapon.catalogId];
    if (damage === undefined) throw new Error('Expected a retained Ridgewire roll');
    // Existing drops retain their rolls. Pin the pre-retune Ridgewire for this seeded room-three loss.
    const member = { ...original, healthPotion: undefined, build: { ...original.build,
      equipment: { ...original.build.equipment, weapon: { ...weapon, stats: { ...weapon.stats, damage } } } } };
    const input = { ...first('ironwake-redoubt', 'solo', seed), seats: [member] };
    const afternoon = planRaidSegment(input, seed, RULES_V4);
    expect(afternoon.carry.defeated).toBe(true);
    const evening = planRaidSegment({ ...input, segment: 2, slotIndex: startSlotIndex + 1, carry: afternoon.carry }, seed, RULES_V4);
    expect(evening.stages).toEqual([]);
    expect(evening.outcomes?.[0]).toMatchObject({ entered: [1, 2, 3], won: [1, 2], bossEntered: false, result: 'defeat', rewards: { xp: 0, money: 0, loot: [] } });
  });

  it('rejects a lone Aerie member and party or segment data from another slot', () => {
    const valid = first('cinder-aerie', 'standard', dragonSeed);
    expect(() => planRaidSegment({ ...valid, seats: valid.seats.slice(0, 1) }, dragonSeed, RULES_V4)).toThrow(RangeError);
    expect(() => planRaidSegment({ ...valid, startSlotIndex: 302, slotIndex: 302 }, dragonSeed, RULES_V4)).toThrow(RangeError);
    expect(() => planRaidSegment({ ...valid, segment: 2, slotIndex: startSlotIndex + 1 }, dragonSeed, RULES_V4)).toThrow(RangeError);
  });

  it('reveals Veyr cues just before the corresponding effects and pays only humans in the boss fight', () => {
    const valid = first('cinder-aerie', 'standard', dragonSeed);
    const result = planRaidSegment(valid, dragonSeed, RULES_V4);
    expect(result.stages.map(item => item.offsetMs / 60_000)).toEqual([16, 32, 48, 64]);
    expect(result.stages[0].log.participants.filter(member => member.role === 'hireling')).toHaveLength(1);
    expect(result.outcomes).toHaveLength(2);
    const boss = result.stages[3];
    expect(boss.cues.map(item => item.cue).slice(0, 4)).toEqual(['breath-warning', 'breath', 'guard-open', 'guard-close']);
    const breath = boss.cues.find(item => item.cue === 'breath')!;
    expect(boss.log.events.some(event => event.kind === 'attack' && event.elapsedMs === breath.elapsedMs && event.sweep)).toBe(true);
    expect(result.outcomes?.some(outcome => outcome.bossEntered && outcome.rewards.money === 60)).toBe(true);
  });
});
