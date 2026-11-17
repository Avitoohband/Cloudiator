import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { PROPOSED, dungeonParty, measureDungeon } from '../../scripts/balance/proposal.ts';
import { dungeonScenarios } from '../../scripts/balance/round-four-dungeons.ts';
import { SUSTAINED_DUNGEONS } from '../../scripts/balance/round-six-dungeons.ts';
import { ARMOR_DUNGEONS, armorBoss, entryArmor, armorDungeonSetup, measureArmorDungeonScenario } from '../../scripts/balance/round-seven-dungeons.ts';

describe('round-seven frozen entry armor', () => {
  it('keeps every round-six helper setting and removes fixed-health metadata from the candidate', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const { maxHp: _oldHealth, ...old } = SUSTAINED_DUNGEONS[dungeon.id];
      const { armorHealth: _knots, ...current } = ARMOR_DUNGEONS[dungeon.id];
      expect(current).toEqual(old);
      expect(current).not.toHaveProperty('maxHp');
    }
  });
  it('counts all three equipped armor values including both helpers, independent of stance and identity', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const scenario = dungeonScenarios()[0], setup = armorDungeonSetup(dungeon, scenario);
    const party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
    expect(entryArmor(party)).toBe((7 + 9 + 9) / 3);
    const changed = party.map(unit => ({ ...unit, role: 'bot' as const, snapshot: { ...unit.snapshot, stance: 'defensive' as const,
      maxHealth: 1, baseDamage: 100, attributes: { ...unit.snapshot.attributes, strength: 100 } } }));
    expect(entryArmor(changed)).toBe(entryArmor(party));
    expect(entryArmor([...party].reverse())).toBe(entryArmor(party));
    expect(() => entryArmor(party.slice(0, 2))).toThrow(RangeError);
    expect(() => entryArmor(party.map(unit => ({ ...unit, snapshot: { ...unit.snapshot, armor: Number.NaN } })))).toThrow(RangeError);
  });

  it('interpolates rounded boss health, extrapolates with an armor cap, and preserves live health floors', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const recipe = { ...ARMOR_DUNGEONS[dungeon.id], armorHealth: [[7, 1000], [9, 1200], [14, 1500]] as const };
    expect(armorBoss(dungeon, 8, recipe)).toEqual({ maxHp: 1100, damage: recipe.damage });
    expect(armorBoss(dungeon, 9.1, recipe).maxHp).toBe(1205);
    expect(armorBoss(dungeon, 0, recipe).maxHp).toBe(755);
    expect(armorBoss(dungeon, 100, recipe)).toEqual(armorBoss(dungeon, 35, recipe));
    expect(() => armorBoss(dungeon, -1, recipe)).toThrow(RangeError);
    expect(() => armorBoss(dungeon, 8, { ...recipe, armorHealth: [[7, 1000], [7, 1200]] })).toThrow(RangeError);
    expect(() => armorBoss(dungeon, 8, { ...recipe, armorHealth: [[7, 1200], [9, 1000]] })).toThrow(RangeError);
  });

  it('freezes the armor-selected boss before the first room and matches the existing seeded full-run adapter', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const humans of [1, 2, 3]) {
      const scenario = dungeonScenarios().find(row => row.classes.length === humans && row.kit === 'heavy')!;
      const setup = armorDungeonSetup(dungeon, scenario), party = dungeonParty(dungeon, PROPOSED, scenario.classes, 'sword', setup);
      const boss = armorBoss(dungeon, entryArmor(party), ARMOR_DUNGEONS[dungeon.id]);
      const actual = measureArmorDungeonScenario(dungeon, PROPOSED, scenario, 8);
      const expected = measureDungeon(dungeon, PROPOSED, boss, 8,
        `r4-${scenario.classes.join('-')}-${scenario.stances.join('-')}-${scenario.kit}`, scenario.classes, 'sword', setup);
      expect(actual.boss).toEqual(boss);
      expect(actual.outcomes).toBe(expected.outcomes);
      expect(actual.freshOutcomes).toBe(expected.freshOutcomes);
      expect(actual.totalBossDurationMs).toBe(expected.totalBossDurationMs);
      expect(actual.entryArmorValues).toHaveLength(3);
    }
  });

  it('does not change the armor input or boss health when helpers die in rooms', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const scenario = dungeonScenarios().find(row => row.classes.join() === 'guardian' && row.stances[0] === 'defensive' && row.kit === 'heavy')!;
    const recipe = { ...ARMOR_DUNGEONS[dungeon.id], helperHealthMultiplier: .1 };
    const row = measureArmorDungeonScenario(dungeon, PROPOSED, scenario, 32, 'tuned', recipe);
    expect(row.bossReached).toBeGreaterThan(0);
    expect(row.reachedWithThree).toBeLessThan(row.bossReached);
    expect(row.averageEntryArmor).toBe((14 + 9 + 9) / 3);
    expect(row.boss).toEqual(armorBoss(dungeon, row.averageEntryArmor, recipe));
    expect(row.boss.maxHp).toBeLessThan(armorBoss(dungeon, 14, recipe).maxHp);
  });
});
