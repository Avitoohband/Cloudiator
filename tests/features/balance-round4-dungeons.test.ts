import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED, TODAY, dungeonParty } from '../../scripts/balance/proposal.ts';
import { dungeonScenarios, bossForPhysicalParty, measureDungeonScenario, comparableProgressions, summarizeDungeon } from '../../scripts/balance/round-four-dungeons.ts';

describe('round four dungeon matrix', () => {
  it('keeps the live boss as the before control and applies tuning explicitly', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const scenario = dungeonScenarios()[0];
    const today = measureDungeonScenario(dungeon, TODAY, scenario, 4, 'current');
    const tuned = measureDungeonScenario(dungeon, PROPOSED, scenario, 4, 'tuned');
    expect(today.boss).toEqual({ maxHp: 754, damage: 16 });
    expect(tuned.boss).toEqual(bossForPhysicalParty(dungeon, tuned.party));
    expect(today.firstSeed).toBe(tuned.firstSeed);
    expect(today.outcomes).toHaveLength(4);
    expect(tuned.freshOutcomes).toHaveLength(4);
  });
  it('covers every class set, stance assignment, and uniform kit', () => {
    const rows = dungeonScenarios();
    expect(rows.filter(row => row.kit !== 'mixed')).toHaveLength(189);
    expect([1, 2, 3].map(n => rows.filter(row => row.kit !== 'mixed' && row.classes.length === n).length)).toEqual([27, 81, 81]);
    expect(rows.some(row => row.kit === 'mixed' && row.classes.length === 3)).toBe(true);
  });
  it('ignores stance when the physical party snapshots are held fixed', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const a = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { stances: ['offensive'], armor: 'heavy' });
    const b = a.map(unit => ({ ...unit, snapshot: { ...unit.snapshot, stance: 'defensive' as const } }));
    expect(bossForPhysicalParty(dungeon, a)).toEqual(bossForPhysicalParty(dungeon, b));
  });
  it('responds to physical strength of a hired fighter', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const party = dungeonParty(dungeon, PROPOSED, ['duelist']);
    const stronger = party.map((unit, i) => i === 1 ? { ...unit, snapshot: { ...unit.snapshot, maxHealth: unit.snapshot.maxHealth * 2 } } : unit);
    expect(bossForPhysicalParty(dungeon, stronger).maxHp).toBeGreaterThan(bossForPhysicalParty(dungeon, party).maxHp);
  });
  it('raises boss health when frozen human armor rises', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const party = dungeonParty(dungeon, PROPOSED, ['duelist']);
    const armored = party.map((unit, i) => i ? unit : { ...unit, snapshot: { ...unit.snapshot, armor: unit.snapshot.armor + 10 } });
    expect(bossForPhysicalParty(dungeon, armored).maxHp).toBeGreaterThan(bossForPhysicalParty(dungeon, party).maxHp);
  });
  it('matches nested class sets while preserving each existing stance and armor', () => {
    const rows = dungeonScenarios().filter(row => row.kit !== 'mixed');
    const edges = comparableProgressions(rows);
    const source = rows.find(row => row.classes.join() === 'duelist' && row.stances.join() === 'offensive' && row.kit === 'light')!;
    const pairs = edges.filter(edge => edge.before === source);
    expect(pairs).toHaveLength(6);
    expect(pairs.some(edge => edge.after.stances.includes('defensive'))).toBe(true);
    expect(pairs.every(edge => edge.after.kit === 'light')).toBe(true);
  });
  it('summarizes medians and reports a preserved-build progression drop', () => {
    const scenarios = dungeonScenarios();
    const solo = scenarios.find(row => row.classes.join() === 'duelist' && row.stances.join() === 'offensive' && row.kit === 'light')!;
    const pair = scenarios.find(row => row.classes.join() === 'guardian,duelist' && row.stances.join() === 'defensive,offensive' && row.kit === 'light')!;
    const result = summarizeDungeon([{ ...solo, wins: 100, fights: 200, winRate: 0.5 }, { ...pair, wins: 60, fights: 200, winRate: 0.3 }]);
    expect(result.byHumans[1].median).toBe(0.5);
    expect(result.progressions).toHaveLength(1);
    expect(result.progressions[0].delta).toBeCloseTo(-0.2);
    expect(result.progressions[0].withinTolerance).toBe(false);
  });});





