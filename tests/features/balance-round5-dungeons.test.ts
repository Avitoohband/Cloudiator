import { describe, expect, it } from 'vitest';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { hiredFighter } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { botBuild, BOT_CATALOG, type BotKey } from '../../supabase/functions/_shared/domain/bots.ts';
import { validateBuild } from '../../supabase/functions/_shared/domain/build.ts';
import { makeFighter } from '../../supabase/functions/_shared/domain/combat.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { PROPOSED, dungeonParty, dungeonHelper, simulationFighter } from '../../scripts/balance/proposal.ts';
import { fixedBoss, measureFixedDungeonScenario } from '../../scripts/balance/round-five-dungeons.ts';
import { dungeonScenarios } from '../../scripts/balance/round-four-dungeons.ts';

describe('round-five dungeon-only helper setting', () => {
  it('retains every stock helper at factor one and leaves its frozen source untouched', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const role of ['guard', 'striker', 'skirmisher'] as const) {
      const stock = hiredFighter(dungeon, role, RULES_V2);
      const before = JSON.stringify(stock);
      expect(dungeonHelper(stock, 1)).toEqual(stock);
      const changed = dungeonHelper(stock, 1.2);
      expect(changed.maxHealth).toBe(Math.floor(stock.maxHealth * 1.2));
      expect(changed.baseDamage).toBeCloseTo(stock.baseDamage * 1.2);
      expect(changed.armor).toBe(stock.armor);
      expect(changed.attributes).toEqual(stock.attributes);
      expect(changed.attackIntervalMs).toBe(stock.attackIntervalMs);
      expect(changed.stance).toBe(stock.stance);
      expect(JSON.stringify(stock)).toBe(before);
    }
  });

  it('applies the factor to dungeon hirelings and bot fillers but never to humans or Arena bots', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const stock = dungeonParty(dungeon, PROPOSED, ['duelist']);
    const changed = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperMultiplier: 1.2 });
    const botFilled = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperMultiplier: 1.2, filler: 'bot' });
    expect(changed[0].snapshot).toEqual(stock[0].snapshot);
    expect(changed.slice(1).map(unit => unit.snapshot)).toEqual(stock.slice(1).map(unit => dungeonHelper(unit.snapshot, 1.2)));
    expect(botFilled.map(unit => unit.snapshot)).toEqual(changed.map(unit => unit.snapshot));
    for (const key of Object.keys(BOT_CATALOG) as BotKey[]) {
      const bot = BOT_CATALOG[key], kit = botBuild(key);
      const build = validateBuild(kit.draft, kit.inventory, bot.earnedPoints, bot.level, RULES_V2);
      if (!build.ok) throw new Error('Invalid unchanged Arena bot fixture');
      const arenaBefore = makeFighter(build.snapshot, 'arena', RULES_V2);
      dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperMultiplier: 2, helperBuild: 'entry-balanced' });
      expect(makeFighter(build.snapshot, 'arena', RULES_V2)).toEqual(arenaBefore);
    }
    expect(dungeonParty(dungeon, PROPOSED)).toEqual(dungeonParty(dungeon, PROPOSED, undefined, 'sword', { helperMultiplier: 2 }));
  });

  it('rejects invalid helper factors before mutating any snapshot', () => {
    const snapshot = hiredFighter(CATALOG_V1.dungeons['wolf-den'], 'guard', RULES_V2);
    for (const factor of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => dungeonHelper(snapshot, factor)).toThrow(RangeError);
  });

  it('can build a dungeon-only helper with entry-level Balanced points and legal light shop gear', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const party = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { helperBuild: 'entry-balanced' });
    const humanGuard = simulationFighter(3, PROPOSED, { weapon: 'sword', classId: 'guardian', stance: 'defensive', context: 'expedition' });
    expect(party[1].snapshot).toEqual(dungeonHelper(humanGuard, 0.9));
    expect(party[2].snapshot.attributes.strength).toBeGreaterThan(0);
    expect(party[2].snapshot.armor).toBe(7);
    expect(party[2].snapshot.stance).toBe('offensive');
  });

  it('selects a single boss per dungeon with no party or stance input', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const before = fixedBoss(dungeon);
      const changedCatalog = { ...dungeon, requiredLevel: dungeon.requiredLevel + 3, hired: {} as typeof dungeon.hired };
      expect(fixedBoss(changedCatalog)).toEqual(before);
      expect(Number.isInteger(before.maxHp)).toBe(true);
      expect(Number.isInteger(before.damage)).toBe(true);
      expect(before.maxHp).toBeGreaterThan(0);
      expect(before.damage).toBeGreaterThan(0);
      const originalHp = before.maxHp;
      before.maxHp = 1;
      expect(fixedBoss(dungeon).maxHp).toBe(originalHp);
    }
  });

  it('uses stock bosses and helpers for today and the fixed recipe for the proposal', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const scenario = dungeonScenarios()[0];
    const recipe = { maxHp: 1000, damage: 25, helperMultiplier: 1.2 };
    const today = measureFixedDungeonScenario(dungeon, PROPOSED, scenario, 4, 'current', recipe);
    const tuned = measureFixedDungeonScenario(dungeon, PROPOSED, scenario, 4, 'tuned', recipe);
    expect(today.boss).toEqual({ maxHp: 754, damage: 16 });
    expect(today.helperMultiplier).toBe(1);
    expect(tuned.boss).toEqual({ maxHp: 1000, damage: 25 });
    expect(tuned.helperMultiplier).toBe(1.2);
    expect(tuned.party[1].snapshot.maxHealth).toBe(Math.floor(today.party[1].snapshot.maxHealth * 1.2));
    expect(today.firstSeed).toBe(tuned.firstSeed);
    expect(tuned.outcomes).toHaveLength(4);
  });
});
