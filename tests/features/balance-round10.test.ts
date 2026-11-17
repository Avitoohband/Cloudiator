import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as rewardModule from '../../scripts/balance/round8-boss-rewards.ts';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { balancedPoints } from '../../scripts/balance/sims.ts';
import { PARTY_CLASSES, TODAY, measureDungeon, simulationBuild, type ArmorKit } from '../../scripts/balance/proposal.ts';
import { dungeonScenarios } from '../../scripts/balance/round-four-dungeons.ts';
import { measureRound9Scenario } from '../../scripts/balance/round-nine-dungeons.ts';
import { ROUND10_DUNGEONS, measureFinalDungeonScenario } from '../../scripts/balance/round-ten-dungeons.ts';
import { memberPay, chooseBossReward, type BossReward, type PayRow } from '../../scripts/balance/round8-boss-rewards.ts';

const reward: BossReward = { major: { xp: 40, money: 10 }, chest: { salvageQuantity: 3, gearChance: .6 } };
const fixture: PayRow = { id: 'wolf-den', fights: 2, memberWins: [{ seat: 0, entered: [2, 2, 1, 1], won: [2, 1, 1, 1] }] };
const uniform = (bossWins: number): PayRow[] => [{ id: 'wolf-den', fights: 100,
  memberWins: [{ seat: 0, entered: [100, 100, 100, 100], won: [100, 100, 100, bossWins] }] }];

describe('Round10 final helpers and boss pay', () => {
  it('uses the approved per-dungeon mix without changing any fight', () => {
    expect(Object.values(ROUND10_DUNGEONS).map(row => row.variant)).toEqual(['M1', 'M1', 'M2']);
    expect(ROUND10_DUNGEONS['wolf-den'].boss).not.toHaveProperty('helperHealthMultiplier');
    expect(ROUND10_DUNGEONS['wolf-den'].helper.healthFactor).toBe(.99);
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const scenario of dungeonScenarios().filter(row => row.classes.length === 1)) {
      const expected = measureRound9Scenario(dungeon, scenario, dungeon.id === 'troll-hall' ? 'M2' : 'M1', 2);
      const actual = measureFinalDungeonScenario(dungeon, scenario, 2);
      expect(actual.party).toEqual(expected.party);
      expect(actual.boss).toEqual(expected.boss);
      expect(actual.outcomes).toBe(expected.outcomes);
    }
  });

  it('prices a run linearly in the boss reward', () => {
    expect(memberPay([fixture], reward)).toEqual({ xp: 32, money: 7, salvage: 1.5, gear: .3 });
    const changed = memberPay([fixture], { major: { xp: 80, money: 20 }, chest: { salvageQuantity: 6, gearChance: .8 } });
    expect(changed).toEqual({ xp: 52, money: 12, salvage: 3, gear: .4 });
  });

  it('weights human seats and run counts equally rather than averaging scenario rates', () => {
    const three: PayRow = { id: 'wolf-den', fights: 1, memberWins: [0, 1, 2].map(seat => ({ seat, entered: [1, 1, 1, 1], won: [1, 1, 1, 0] })) };
    const pay = memberPay([fixture, three], reward);
    expect(pay.xp).toBeCloseTo(23.6);
    expect(pay.money).toBeCloseTo(4.6);
    expect(pay.salvage).toBeCloseTo(.6);
    expect(pay.gear).toBeCloseTo(.12);
  });

  it('chooses integer xp, money and salvage and a two-decimal gear chance of at most1', () => {
    const fit = chooseBossReward(uniform(100), uniform(20));
    expect(fit.rewards).toEqual({ major: { xp: 126, money: 21 }, chest: { salvageQuantity: 5, gearChance: 1 } });
    expect(fit.today).toEqual({ xp: 48, money: 8, salvage: 1, gear: .3 });
    expect(fit.after.xp).toBeCloseTo(43.2);
    expect(fit.after.money).toBeCloseTo(7.2);
    expect(fit.checks.xp.inside && fit.checks.money.inside && fit.checks.salvage.inside).toBe(true);
    expect(fit.checks.gear.inside).toBe(false);
    expect(fit.uncappedGearChance).toBe(1.35);
    expect(fit.gearCapped).toBe(true);
    expect(fit.gearShortfall.toToday).toBeCloseTo(.1);
    expect(fit.gearShortfall.toLowerBound).toBeCloseTo(.07);
    for (const key of ['xp', 'money'] as const) {
      const smaller = { ...fit.rewards, major: { ...fit.rewards.major, [key]: fit.rewards.major[key] - 1 } };
      expect(memberPay(uniform(20), smaller)[key]).toBeLessThan(.9 * fit.today[key]);
    }
  });

  it('rounds chance upward by a cent and reports integer salvage overshoot instead of faking acceptance', () => {
    const fit = chooseBossReward(uniform(100), uniform(40));
    expect(fit.rewards.chest.gearChance).toBe(.68);
    expect(fit.gearCapped).toBe(false);
    expect(fit.checks.gear.inside).toBe(true);
    expect(memberPay(uniform(40), { ...fit.rewards, chest: { ...fit.rewards.chest, gearChance: .67 } }).gear).toBeLessThan(.27);
    expect(fit.rewards.chest.salvageQuantity).toBe(3);
    expect(fit.checks.salvage.inside).toBe(false);
  });

  it('rejects mixed dungeons, invalid counters and a zero-boss-win pricing problem', () => {
    expect(() => memberPay([], reward)).toThrow(RangeError);
    expect(() => memberPay([fixture, { ...fixture, id: 'troll-hall' }], reward)).toThrow(RangeError);
    expect(() => memberPay([{ ...fixture, memberWins: [{ seat: 0, entered: [2, 1, 1, 1], won: [3, 1, 1, 1] }] }], reward)).toThrow(RangeError);
    expect(() => chooseBossReward(uniform(100), uniform(0))).toThrow(RangeError);
  });

  it('matches actual planner XP and gold for20 seeded runs of3 builds, including earlier casualties', () => {
    let earlierCasualties = 0;
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const allocations = [{ strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 }, balancedPoints(dungeon.requiredLevel), balancedPoints(dungeon.requiredLevel)];
      const stances = ['defensive', 'defensive', 'offensive'] as const, armor: ArmorKit[] = ['light', 'heavy', 'medium'];
      let xp = 0, money = 0, successes = 0;
      for (let n = 0; n < 20; n++) {
        const plan = planDungeonRun({ kind: 'dungeon', runId: 'round10-pay', slotIndex: 1, startsAtMs: RULES_V2.clock.slotMs, rulesVersion: 'v2', dungeonId: dungeon.id,
          seats: PARTY_CLASSES.map((classId, seat) => ({ seat: seat as 0 | 1 | 2, kind: 'human', gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classId,
            level: dungeon.requiredLevel, build: { ...simulationBuild(dungeon.requiredLevel, 'sword', false, classId, allocations[seat], 'common', armor[seat]), stance: stances[seat] } })) },
          `sim-round10-pay-${dungeon.id}-${n}`, RULES_V2);
        for (const outcome of plan.outcomes) {
          xp += outcome.rewards.xp; money += outcome.rewards.money; successes += Number(outcome.success);
          earlierCasualties += Number(outcome.entered.length < plan.fights.length);
        }
      }
      const row = measureDungeon(dungeon, TODAY, undefined, 20, 'round10-pay', PARTY_CLASSES, 'sword', { stances, armor, allocations });
      const pay = memberPay([row], RULES_V2.dungeon.rewardsById[dungeon.id]);
      expect(pay.xp).toBeCloseTo(xp / 60, 10); expect(pay.money).toBeCloseTo(money / 60, 10);
      expect(pay.salvage).toBeCloseTo(successes / 60 * RULES_V2.dungeon.rewardsById[dungeon.id].chest.salvageQuantity, 10);
    }
    expect(earlierCasualties).toBeGreaterThan(0);
  });

  it('publishes the measured minimum rewards and reports replacement drops without a gate', () => {
    expect(rewardModule).toHaveProperty('ROUND8_REWARDS');
    const report = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8')).round10;
    expect(report).toBeDefined();
    expect(report.policy.replacement).toBe('informational');
    expect(report.results).toHaveLength(3);
    expect(report.copyNumbers.dungeons).toEqual(ROUND10_DUNGEONS);
    expect(report.copyNumbers.rewards).toEqual(rewardModule.ROUND8_REWARDS);
    for (const result of report.results) {
      expect(result.finalHelperPass).toBe(true);
      expect(result.baseline).toHaveLength(243); expect(result.proposed).toHaveLength(243);
      expect(result.fit.rates.today.humanRuns).toBe(1_134_000);
      expect(result.fit.rates.proposed.humanRuns).toBe(1_134_000);
      expect(result.fit.rewards).toEqual(rewardModule.ROUND8_REWARDS[result.dungeon as keyof typeof rewardModule.ROUND8_REWARDS]);
      for (const key of ['xp', 'money', 'salvage'] as const) expect(result.fit.checks[key].inside).toBe(true);
      expect(result.fit.gearCapped).toBe(true); expect(result.fit.checks.gear.inside).toBe(false);
      expect(result.summary).not.toHaveProperty('failedReplacements');
      expect(result.replacements.every((row: object) => !('pass' in row))).toBe(true);
      const fit = chooseBossReward(result.baseline, result.proposed);
      expect(fit).toEqual(result.fit);
    }
  });
});
