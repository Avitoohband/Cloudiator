import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { balancedPoints } from '../../scripts/balance/sims.ts';
import { PARTY_CLASSES, PROPOSED, TODAY, measureDungeon, simulationBuild, type ArmorKit } from '../../scripts/balance/proposal.ts';
import { armorBoss, ARMOR_DUNGEONS, measureArmorDungeonScenario } from '../../scripts/balance/round-seven-dungeons.ts';
import { dungeonScenarios } from '../../scripts/balance/round-four-dungeons.ts';
import { ROUND8_HELPERS, measureRound8Scenario, selectHelperSetting, summarizeHelperCells, type HelperRecipe, type HelperTrial } from '../../scripts/balance/round-eight-dungeons.ts';

const recipe: HelperRecipe = { kit: 'heavy', stance: 'balanced', damageFactor: 1.24, healthFactor: 1.05 };
const valid: HelperTrial = { recipe, soloMedian: .1, pairMedian: .18, fullMedian: .25, requiredMedian: .25,
  worstReplacement: -.02, replacementComparisons: 486, bossTimeouts: 0 };

describe('round-eight helper and per-seat reward evidence', () => {
  it('cannot silently use a rejected helper recipe as a release default', () => {
    expect(ROUND8_HELPERS['wolf-den']).toEqual({ kit: 'medium', stance: 'offensive', damageFactor: 1.12, healthFactor: .99 });
    for (const id of ['raider-stronghold', 'troll-hall'] as const) {
      expect(ROUND8_HELPERS[id]).toBeNull();
      expect(() => measureRound8Scenario(CATALOG_V1.dungeons[id], dungeonScenarios()[0], 2)).toThrow('No accepted round 8 helper recipe');
    }
  });
  it('builds a round 8 helper with the recipe kit, stance and both factors', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const scenario = dungeonScenarios().find(row => row.classes.length === 1 && row.stances[0] === 'balanced' && row.kit === 'light')!;
      const row = measureRound8Scenario(dungeon, scenario, 4, recipe);
      const helper = row.party.find(unit => unit.name === 'guard')!.snapshot;
      // Raw health is independent of stance/kit: Guardian at entry has144/186/228 HP.
      const health = { 'wolf-den': 135, 'raider-stronghold': 175, 'troll-hall': 215 }[dungeon.id];
      expect(helper.maxHealth).toBe(health);
      expect(helper.stance).toBe('balanced');
      expect(helper.armor).toBe({ 'wolf-den': 14, 'raider-stronghold': 21, 'troll-hall': 28 }[dungeon.id]);
      // Independently inspect the raw legal build; this catches omitted or applied-twice factors.
      const raw = measureArmorDungeonScenario(dungeon, PROPOSED, { ...scenario, classes: ['guardian'], stances: ['balanced'], armor: ['heavy'] }, 2).party[0].snapshot;
      expect(helper.baseDamage).toBeCloseTo(raw.baseDamage * .9 * 1.24, 10);
    }
  });

  it('counts helper armor in the boss input', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const scenario = dungeonScenarios()[0];
    const row = measureRound8Scenario(dungeon, scenario, 4, recipe);
    expect(row.entryArmorValues).toEqual([7, 14, 14]);
    expect(row.averageEntryArmor).toBe(35 / 3);
    expect(row.boss).toEqual(armorBoss(dungeon, 35 / 3, ARMOR_DUNGEONS[dungeon.id]));
    expect(row.boss.maxHp).toBeGreaterThan(1190); // A human-only armor input would produce1190.
  });

  // Measures every three-human dungeon scenario twice: about 3.9 s under the full suite's CPU contention, near the 5 s default.
  it('leaves every three-human cell unchanged', { timeout: 20_000 }, () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const scenario of dungeonScenarios().filter(row => row.classes.length === 3)) {
      const old = measureArmorDungeonScenario(dungeon, PROPOSED, scenario, 2);
      const next = measureRound8Scenario(dungeon, scenario, 2, recipe);
      expect(next.outcomes).toBe(old.outcomes);
      expect(next.freshOutcomes).toBe(old.freshOutcomes);
      expect(next.boss).toEqual(old.boss);
      expect(next.party).toEqual(old.party);
    }
  });

  it('selects the passing setting nearest 10% solo, ties to the weakest', () => {
    const near = { ...valid, soloMedian: .099, recipe: { ...recipe, damageFactor: 1.2 } };
    const weaker = { ...near, recipe: { ...near.recipe, healthFactor: 1.02 } };
    const invalid = [
      { ...valid, soloMedian: .0799 }, { ...valid, soloMedian: .1201 },
      { ...valid, worstReplacement: -.03001 }, { ...valid, fullMedian: .1999 },
      { ...valid, requiredMedian: .3001 }, { ...valid, bossTimeouts: 1 },
      { ...valid, replacementComparisons: 485 },
    ];
    expect(selectHelperSetting(invalid)).toBeNull();
    expect(selectHelperSetting([{ ...valid, soloMedian: .11 }, near, weaker])).toBe(weaker);
    expect(selectHelperSetting([near, valid])).toBe(valid);
    expect(selectHelperSetting([{ ...valid, soloMedian: .08, worstReplacement: -.03 }])).not.toBeNull();
    expect(selectHelperSetting([{ ...valid, soloMedian: .12 }])).not.toBeNull();
    expect(selectHelperSetting([])).toBeNull();
  });

  it('uses the 27/81/81 uniform cells and the 12 required cells for the four medians', () => {
    const cells = dungeonScenarios().map(scenario => ({ ...scenario, wins: scenario.classes.length * 10, fights: 100,
      winRate: scenario.classes.length / 10, bossTimeouts: 0, freshBossTimeouts: 0 }));
    const result = summarizeHelperCells(cells, recipe);
    expect(result.soloMedian).toBe(.1);
    expect(result.pairMedian).toBe(.2);
    expect(result.fullMedian).toBe(.3);
    expect(result.requiredMedian).toBe(.3);
    expect(result.groups.map(group => group.count)).toEqual([27, 81, 81, 12]);
    expect(result.replacementComparisons).toBe(486);
    expect(result.worstReplacement).toBeCloseTo(.1);
    expect(result.groups.every(group => group.low95 < group.median && group.high95 > group.median)).toBe(true);
  });

  it('counts won fights per human seat exactly as the real planner', () => {
    let missingLaterRooms = 0, rewardedDeadBossParticipants = 0;
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const allocations = [ { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 }, balancedPoints(dungeon.requiredLevel), balancedPoints(dungeon.requiredLevel) ];
      const stances = ['defensive', 'defensive', 'offensive'] as const;
      const armor: ArmorKit[] = ['light', 'heavy', 'medium'];
      const expected = PARTY_CLASSES.map((_, seat) => ({ seat, entered: [0, 0, 0, 0], won: [0, 0, 0, 0] }));
      for (let n = 0; n < 20; n++) {
        const plan = planDungeonRun({ kind: 'dungeon', runId: 'round8-pay', slotIndex: 1, startsAtMs: RULES_V2.clock.slotMs, rulesVersion: 'v2', dungeonId: dungeon.id,
          seats: PARTY_CLASSES.map((classId, seat) => ({ seat: seat as 0 | 1 | 2, kind: 'human', gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classId,
            level: dungeon.requiredLevel, build: { ...simulationBuild(dungeon.requiredLevel, 'sword', false, classId, allocations[seat], 'common', armor[seat]), stance: stances[seat] } })) },
          `sim-round8-seat-parity-${dungeon.id}-${n}`, RULES_V2);
        for (const [seat, outcome] of plan.outcomes.entries()) {
          for (const ordinal of outcome.entered) expected[seat].entered[ordinal - 1]++;
          for (const ordinal of outcome.won) expected[seat].won[ordinal - 1]++;
          if (outcome.entered.length < plan.fights.length) missingLaterRooms++;
          const boss = plan.fights.find(fight => fight.ordinal === 4);
          if (boss?.won && outcome.success && boss.log.participants.some((unit, i) => unit.gladiatorId === outcome.gladiatorId && boss.log.finalHp[i] === 0)) rewardedDeadBossParticipants++;
        }
      }
      const row = measureDungeon(dungeon, TODAY, undefined, 20, 'round8-seat-parity', PARTY_CLASSES, 'sword', { stances, armor, allocations });
      expect(row.memberWins).toEqual(expected);
    }
    expect(missingLaterRooms).toBeGreaterThan(0);
    expect(rewardedDeadBossParticipants).toBeGreaterThan(0);
  });

  it('retains the failed gate and all three-human outcomes without publishing reward numbers', () => {
    const report = JSON.parse(readFileSync('docs/balance/2026-11-17-round-8.json', 'utf8'));
    const previous = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
    expect(report.baseCommit).toBe('9973b5c3d748205f78216f31fe9ac3d05835fce7');
    expect(report.helperAcceptancePass).toBe(false);
    expect(report.rewards.status).toBe('blocked');
    expect(report.rewards.recommended).toBeNull();
    expect(report.rewards.expectedPay).toBeNull();
    expect(report.results).toHaveLength(3);
    let comparisons = 0;
    for (const result of report.results) {
      expect(result.cells).toHaveLength(243);
      expect(result.cells.every((row: { fights: number }) => row.fights === 2000)).toBe(true);
      expect(result.accepted).toBe(selectHelperSetting([result.summary]) !== null);
      expect(result.summary.replacementComparisons).toBe(486);
      comparisons += result.summary.replacementComparisons;
      for (const cell of result.cells.filter((row: { humans: number }) => row.humans === 3)) {
        const old = previous.bossMatrix.find((row: { candidate: string; id: string; classes: string[]; stances: string[]; kit: string }) => row.candidate === 'proposed'
          && row.id === cell.id && row.classes.join() === cell.classes.join() && row.stances.join() === cell.stances.join() && row.kit === cell.kit);
        expect(old).toBeDefined();
        expect(cell.outcomes).toBe(old.outcomes);
        expect(cell.freshOutcomes).toBe(old.freshOutcomes);
        expect(cell.boss).toEqual(old.boss);
      }
    }
    expect(comparisons).toBe(1458);
    expect(previous.round8.helperAcceptancePass).toBe(false);
    expect(previous.round8.rewards.status).toBe('blocked');
  });
});
