import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { hiredFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { PROPOSED, dungeonHelper, dungeonParty } from '../../scripts/balance/proposal.ts';
import { bossHitShape, summarizeBossLength, fixedBoss, measureSustainedDungeonScenario } from '../../scripts/balance/round-six-dungeons.ts';
import { dungeonScenarios } from '../../scripts/balance/round-four-dungeons.ts';

describe('round-six sustained dungeon fights', () => {
  it('separates dungeon-helper health and damage without changing attributes or Arena rules', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const stock = hiredFighter(dungeon, 'guard', RULES_V2);
    const result = dungeonHelper(stock, .8, 1.1);
    expect(result.maxHealth).toBe(Math.floor(stock.maxHealth * 1.1));
    expect(result.baseDamage).toBeCloseTo(stock.baseDamage * .8);
    expect(result.attributes).toEqual(stock.attributes);
    expect(() => dungeonHelper(stock, 1, Number.NaN)).toThrow(RangeError);
    const party = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperMultiplier: .8, helperHealthMultiplier: 1.1 });
    expect(party[1].snapshot).toEqual(result);
    expect(party[0].snapshot).toEqual(dungeonParty(dungeon, PROPOSED, ['duelist'])[0].snapshot);
    const armored = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperBuild: 'entry-balanced', helperArmor: 'heavy' });
    const light = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperBuild: 'entry-balanced', helperArmor: 'light' });
    expect(armored[1].snapshot.armor).toBeGreaterThan(light[1].snapshot.armor);
    expect(armored[0]).toEqual(light[0]);
    const offensive = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperBuild: 'entry-balanced', helperStance: 'offensive' });
    expect(offensive.slice(1).every(unit => unit.snapshot.stance === 'offensive')).toBe(true);
    expect(offensive[0]).toEqual(light[0]);
  });

  it('checks the largest critical before armor across all live classes and stances', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const safe = bossHitShape(dungeon, { maxHp: 1000, damage: 16 }, PROPOSED);
    expect(safe.minimumEntryHealth).toBe(140);
    expect(safe.maximumUnarmoredHit).toBe(28);
    expect(safe.maximumFraction).toBe(.2);
    expect(safe.minimumHitsToKillUnarmored).toBe(5);
    expect(safe.minimumHitsToKillLight).toBeGreaterThanOrEqual(5);
    expect(safe.noOneShotPass).toBe(true);
    expect(safe.healthFloorPass).toBe(true);
    expect(safe.intervalMs).toBe(1300);
    expect(bossHitShape(dungeon, { maxHp: 1000, damage: 40 }, PROPOSED).noOneShotPass).toBe(false);
    expect(bossHitShape(dungeon, { maxHp: 100, damage: 16 }, PROPOSED).healthFloorPass).toBe(false);
  });

  it('pools reached boss fights when comparing length rather than averaging cell means', () => {
    const result = summarizeBossLength([
      { bossReached: 2, totalBossDurationMs: 20000, totalBossTurns: 14, totalBossAttacks: 18, totalPartyAttacks: 40 },
      { bossReached: 1, totalBossDurationMs: 40000, totalBossTurns: 30, totalBossAttacks: 40, totalPartyAttacks: 80 },
    ]);
    expect(result).toEqual({ reached: 3, meanDurationMs: 20000, meanBossTurns: 44 / 3, meanAttackAttempts: 178 / 3 });
    expect(() => summarizeBossLength([])).toThrow(RangeError);
    expect(() => summarizeBossLength([{ bossReached: 0, totalBossDurationMs: 0, totalBossTurns: 0, totalBossAttacks: 0, totalPartyAttacks: 0 }])).toThrow(RangeError);
  });

  it('keeps one fixed boss and records each helper factor separately in the scenario', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'], recipe = { maxHp: 1000, damage: 16, helperMultiplier: .8,
      helperHealthMultiplier: 1.1, helperBuild: 'entry-balanced' as const };
    const scenario = dungeonScenarios()[0];
    const row = measureSustainedDungeonScenario(dungeon, PROPOSED, scenario, 4, 'tuned', recipe);
    expect(row.boss).toEqual({ maxHp: 1000, damage: 16 });
    expect(row.helperMultiplier).toBe(.8);
    expect(row.helperHealthMultiplier).toBe(1.1);
    const before = fixedBoss(dungeon);
    expect(fixedBoss({ id: dungeon.id })).toEqual(before);
    expect(before.maxHp).toBeGreaterThanOrEqual(dungeon.major.maxHp);
  });
});
