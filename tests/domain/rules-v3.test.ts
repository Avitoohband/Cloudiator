import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RULES_V1 } from '@domain/rules-v1.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { hasV2Economy, isRulesV3, requireRetained, retainedRules } from '@domain/rules.ts';
import { dungeonReward, trainingCap, trainingDailyLimit } from '@domain/economy.ts';
import { HEALTH_POTION_HEAL_SHARE } from '@domain/potions.ts';
import { forgeDamage } from '@domain/forge.ts';

const fixture = JSON.parse(readFileSync('tests/fixtures/rules-retained.json', 'utf8'));
const proposal = JSON.parse(readFileSync('docs/balance/2026-11-16-2.0-proposal.json', 'utf8'));
const ids = ['wolf-den', 'raider-stronghold', 'troll-hall'] as const;

describe('RULES_V3', () => {
  it('keeps v1 and v2 byte-identical to the retained fixture', () => {
    expect(JSON.stringify(RULES_V1)).toBe(JSON.stringify(fixture.v1));
    expect(JSON.stringify(RULES_V2)).toBe(JSON.stringify(fixture.v2));
  });

  it('registers v3 and refuses a copy', () => {
    expect(retainedRules('v3')).toBe(RULES_V3);
    expect(requireRetained(RULES_V3)).toBe(RULES_V3);
    expect(() => requireRetained({ ...RULES_V3 })).toThrow('never a copy');
    expect(isRulesV3(RULES_V3)).toBe(true);
    expect(isRulesV3(RULES_V2)).toBe(false);
    const frozen = (v: unknown): boolean => !v || typeof v !== 'object' || Object.isFrozen(v) && Object.values(v).every(frozen);
    expect(frozen(RULES_V3)).toBe(true);
  });

  it('holds the combat, evening, league and prize numbers', () => {
    expect(RULES_V3.combat).toEqual({ ...RULES_V2.combat, criticalBase: .02, criticalPrecision: .0015,
      minimumCritical: .02, maximumCritical: .2, criticalDamage: 1.5, criticalDamagePerPrecision: .01,
      maximumCriticalDamage: 2, maximumArenaHitBonus: .05 });
    expect(RULES_V3.arenaResources).toEqual({ healthBase: 123, healthPerVitality: 3.25 });
    expect(RULES_V3.shops).toEqual({ ...RULES_V2.shops, renownWeaponArenaMultiplier: 1, renownHitBonus: .0125 });
    expect(RULES_V3.arenaEvening).toEqual({ bouts: 3, money: 0, humanWinRenown: 5, humanLossRenown: 1,
      npcWinRenown: 1.5, npcLossRenown: 0, botWinRenown: 1, botLossRenown: 0, ratingK: 12 });
    expect(RULES_V3.arena).toEqual(RULES_V2.arena);
    expect(RULES_V3.rating).toEqual(RULES_V2.rating);
    expect(RULES_V3.matchmaking).toEqual({ maximumStrengthRatio: 2, recentPairingSlots: 54 });
    expect(RULES_V3.leagues).toEqual({ ...RULES_V2.leagues, platinum: 80, diamond: 100 });
    expect(RULES_V3.leagueDemotion).toEqual({ bottomShare: .1, minimumBouts: 60, safeFullSeasons: 1,
      minimumPool: 10, minimumLeagueSize: 20, returnWinRate: .5 });
    for (const league of ['platinum', 'diamond'] as const) {
      expect(RULES_V3.tournament.placementsByLeague[league]).toEqual(RULES_V2.tournament.placementsByLeague.gold);
      expect(RULES_V3.seasons.placementsByLeague[league]).toEqual(RULES_V2.seasons.placementsByLeague.gold);
    }
  });

  it('holds every Arena weapon number', () => {
    const rows = {
      sword: [[6, 1025, 5, 0], [9, 950, 5, 0], [13, 1000, 7.5, 0]],
      axe: [[12, 1550, 5, 0], [16, 1450, 5, .02], [20, 1450, 9.5, 0]],
      spear: [[8, 1300, 12, .0005], [16, 1250, 6, .0005], [24, 1475, 13.5, .0005]],
      bow: [[6, 1000, 8, .004], [13, 1075, 6, .004], [13, 975, 13.5, .004]],
    };
    for (const weapon of ['sword', 'axe', 'spear', 'bow'] as const) {
      [1, 5, 10].forEach((tier, i) => {
        expect(Object.values(RULES_V3.arenaWeapons[weapon][tier as 1 | 5 | 10])).toEqual(rows[weapon][i]);
      });
    }
  });

  it('copies final round 10 helpers/bosses and round 11 rewards, without retuning', () => {
    expect(RULES_V3.dungeon.armorCap).toBe(35);
    expect(RULES_V3.dungeon.hiredMultiplier).toBe(.9);
    for (const id of ids) {
      const final = proposal.round10.copyNumbers.dungeons[id];
      expect(RULES_V3.dungeon.helpers[id]).toEqual(final.helper);
      expect(RULES_V3.dungeon.bosses[id]).toEqual(final.boss);
      const reward = dungeonReward(RULES_V3, id);
      expect(reward.room).toEqual({ ...RULES_V2.dungeon.rewardsById[id].room,
        gearChance: proposal.round11.copyNumbers.roomGearChance[id] });
      expect(reward.major).toEqual(proposal.round11.copyNumbers.bossRewards[id].major);
      expect(reward.chest).toEqual({ ...RULES_V2.dungeon.rewardsById[id].chest,
        ...proposal.round11.copyNumbers.bossRewards[id].chest });
    }
  });

  it('pins literal potion and forge numbers to item behavior (R13)', () => {
    expect(RULES_V3.potions).toEqual({ healthHealShare: HEALTH_POTION_HEAL_SHARE });
    expect(RULES_V3.forge.damagePerUpgrade).toEqual({ 1: 1, 5: 2, 10: 3 });
    for (const tier of [1, 5, 10] as const) {
      expect(forgeDamage({ catalogId: `sword:${tier}:common`, tier, upgrade: 1 }, RULES_V3))
        .toBe(RULES_V3.forge.damagePerUpgrade[tier]);
    }
    const source = readFileSync('supabase/functions/_shared/domain/rules-v3.ts', 'utf8');
    expect(source).not.toMatch(/from ['"].*(potions|forge)\.ts/);
  });

  it('treats v3 as having the v2 economy', () => {
    expect(hasV2Economy(RULES_V1)).toBe(false);
    for (const rules of [RULES_V2, RULES_V3]) {
      expect(hasV2Economy(rules)).toBe(true);
      expect(trainingCap(rules, 5)).toBe(30);
      expect(trainingDailyLimit(rules)).toBe(2);
      expect(rules.activityStamina.tournament).toBe(0);
      expect(rules.schedule.dungeonPhases).toEqual(['afternoon']);
    }
  });
});
