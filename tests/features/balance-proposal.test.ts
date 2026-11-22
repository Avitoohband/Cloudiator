import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { criticalProbability, makeFighter, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { hiredFighter, hiredRolesFor, planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { simulateSkirmish, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import type { ActivitySnapshot, Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { estimateArenaStrength } from '../../supabase/functions/_shared/domain/arena.ts';
import { balancedPoints, pointsAt, runScenario, wilson } from '../../scripts/balance/sims.ts';
import { classMatrix, expeditionChange, inspectLeagueSql, leaguePopulation, LEAGUE_OPTIONS, LEAGUE_PRIZES,
  matrixSummary, maximumLeagueScores, measureExpedition, optionLeague, parseProposalOptions, weaponSweep, withWeapon } from '../../scripts/balance/round-two.ts';
import { attackProfile, criticalMultiplier, prepareDuel, prepareParty, type AttackTotals } from '../../scripts/balance/proposal-combat.ts';
import { bossForParty, LIVE_WEAPONS, partyProgression, rarityMatchup, scaledDungeonParty, weaponIdentity } from '../../scripts/balance/round-three.ts';
import { ARMOR_DUNGEONS, armorBoss, entryArmor } from '../../scripts/balance/round-seven-dungeons.ts';
import { BOSS_OVERRIDES, CRITICAL, DEMOTION, EVENING, PARTY_CLASSES, PROPOSED, TODAY, boutRenown, demotionSimulation, demotions, dungeonEnemies, dungeonParty,
  eveningSimulation, simulationStrength,
  eveningArithmetic, leagueIndex, leagueProfiles, measureDuel, measureDungeon, policyFor, precisionSweep, proposedLeague,
  arenaWeaponProfile, simItem, simulationBuild, simulationFighter, weaponMatchup, type SeasonRecord } from '../../scripts/balance/proposal.ts';

function eventTotals(events: readonly { kind: string; attackerId?: string; hit?: boolean; critical?: boolean; damage?: number }[], id: string): AttackTotals {
  const attacks = events.filter(event => event.kind === 'attack' && event.attackerId === id);
  return { attacks: attacks.length, hits: attacks.filter(event => event.hit).length, criticals: attacks.filter(event => event.critical).length,
    damage: attacks.reduce((sum, event) => sum + event.damage!, 0),
    criticalDamage: attacks.filter(event => event.critical).reduce((sum, event) => sum + event.damage!, 0) };
}

describe('offline rules v3 proposal helpers', () => {
  it('copies catalog rolls and preserves the live constants', () => {
    const before = JSON.stringify([RULES_V2, CATALOG_V1]);
    const item = simItem('sword:1:common');
    expect(item.stats).toEqual(CATALOG_V1.items[item.catalogId].stats);
    expect(item.stats).not.toBe(CATALOG_V1.items[item.catalogId].stats);
    expect(() => simItem('unknown')).toThrow(RangeError);
    expect(simulationBuild(10, 'spear').equipment.offHand).toBeNull();
    simulationFighter(10, PROPOSED, { weapon: 'spear', renown: true });
    expect(JSON.stringify([RULES_V2, CATALOG_V1])).toBe(before);
  });

  it('makes the normal classed fighter before applying candidates', () => {
    for (const level of [1, 5, 10, 12]) for (const classId of PARTY_CLASSES) {
      const build = simulationBuild(level, 'sword', true, classId);
      expect(simulationFighter(level, TODAY, { classId, renown: true })).toEqual(makeFighter(build, 'arena', RULES_V2));
    }
  });

  it('uses actual light, medium and heavy shop armor in snapshots', () => {
    const light = simulationFighter(3, TODAY, { classId: 'duelist', context: 'expedition', armor: 'light' });
    const medium = simulationFighter(3, TODAY, { classId: 'duelist', context: 'expedition', armor: 'medium' });
    const heavy = simulationFighter(3, TODAY, { classId: 'duelist', context: 'expedition', armor: 'heavy' });
    expect(light.armor).toBe(7);
    expect(medium.armor).toBe(9);
    expect(heavy.armor).toBe(14);
    expect(heavy.efficiency).toBe(1);
    expect(simulationBuild(3, 'sword', false, 'duelist', balancedPoints(3), 'common', 'heavy').equipment.body?.catalogId)
      .toBe('heavy-armor:1:common');
  });

  it('keeps an experimental Arena health formula out of PvE and attribute values', () => {
    const candidate = { ...TODAY, arenaResources: { healthBase: 125, healthPerVitality: 3 } };
    const arena = simulationFighter(5, candidate, { classId: 'duelist' });
    expect(arena.maxHealth).toBe(158);
    expect(arena.attributes.vitality).toBe(11);
    const guardian = simulationFighter(5, candidate, { classId: 'guardian' });
    expect(guardian.maxHealth).toBe(159);
    expect(simulationFighter(5, candidate, { classId: 'duelist', context: 'expedition' }))
      .toEqual(simulationFighter(5, TODAY, { classId: 'duelist', context: 'expedition' }));
  });

  it('applies a weapon Strength coefficient only to its Arena damage component', () => {
    const candidate = { ...TODAY, arenaStrengthDamage: { spear: 0.6 } };
    const spear = simulationFighter(5, candidate, { classId: 'duelist', weapon: 'spear' });
    expect(spear.weaponDamage).toBe(10.5);
    expect(spear.baseDamage).toBe(17.1);
    expect(simulationFighter(5, candidate, { classId: 'duelist', weapon: 'bow' }))
      .toEqual(simulationFighter(5, TODAY, { classId: 'duelist', weapon: 'bow' }));
    expect(simulationFighter(5, candidate, { classId: 'duelist', weapon: 'spear', context: 'expedition' }))
      .toEqual(simulationFighter(5, TODAY, { classId: 'duelist', weapon: 'spear', context: 'expedition' }));
  });

  it('adds a common weapon hit bonus to renown accuracy without changing criticals', () => {
    const candidate = { ...PROPOSED, arenaWeapons: { ...PROPOSED.arenaWeapons, spear: { ...PROPOSED.arenaWeapons.spear!,
      5: { ...PROPOSED.arenaWeapons.spear![5], hitBonus: 0.01 } } } };
    const common = simulationFighter(5, candidate, { weapon: 'spear' });
    const renown = simulationFighter(5, candidate, { weapon: 'spear', renown: true });
    const ordinary = simulationFighter(5, { ...candidate, arenaWeapons: { ...candidate.arenaWeapons,
      spear: { ...candidate.arenaWeapons.spear!, 5: { ...candidate.arenaWeapons.spear![5], hitBonus: 0 } } } }, { weapon: 'spear' });
    expect(common.arenaHitBonus).toBe(0.01);
    expect(renown.arenaHitBonus).toBeCloseTo(0.01 + PROPOSED.renownHitBonus);
    expect(common.attributes).toEqual(ordinary.attributes);
    const before = attackProfile(ordinary, ordinary, policyFor(PROPOSED));
    const after = attackProfile(common, ordinary, policyFor(candidate));
    expect(after.hit - before.hit).toBeCloseTo(0.01);
    expect(after.critical).toBe(before.critical);
    expect(after.criticalDamage).toBe(before.criticalDamage);
    expect(simulationFighter(5, candidate, { weapon: 'spear', context: 'expedition' }).arenaHitBonus).toBeUndefined();
  });

  it('selects real helper roles after applying each human stance and armor kit', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const party = dungeonParty(dungeon, PROPOSED, ['berserker', 'guardian'], 'sword',
      { stances: ['offensive', 'defensive'], armor: ['light', 'heavy'] });
    expect(party.map(unit => unit.snapshot.stance)).toEqual(['offensive', 'defensive', 'balanced']);
    expect(party[0].snapshot.armor).toBe(7);
    expect(party[1].snapshot.armor).toBe(14);
    expect(party[2].snapshot).toEqual(hiredFighter(dungeon, 'skirmisher', RULES_V2));
    expect(() => dungeonParty(dungeon, PROPOSED, ['berserker', 'guardian'], 'sword', { stances: ['offensive'] })).toThrow(RangeError);
    expect(() => dungeonParty(dungeon, PROPOSED, ['berserker', 'guardian'], 'sword', { armor: ['heavy'] })).toThrow(RangeError);
  });

  it('records both fighters attack totals without changing the seeded result', () => {
    const left = simulationFighter(5, TODAY), right = simulationFighter(5, TODAY, { weapon: 'axe' });
    const row = measureDuel('both-swings', 5, TODAY, left, right, 2, 'r4-check');
    const results = [0, 1].map(n => prepareDuel([left, right], policyFor(TODAY))(`sim-r4-check-both-swings-${n}`, n === 1));
    expect(row.attackTotals.attacks).toBe(results.reduce((sum, result) => sum + result.totals[0].attacks, 0));
    expect(row.opponentAttackTotals).toBeDefined();
    expect(row.opponentAttackTotals.attacks).toBe(results.reduce((sum, result) => sum + result.totals[1].attacks, 0));
    expect(row.opponentAttackTotals.hits).toBe(results.reduce((sum, result) => sum + result.totals[1].hits, 0));
    expect(row.attackCountSquares).toEqual([results.reduce((sum, result) => sum + result.totals[0].attacks ** 2, 0),
      results.reduce((sum, result) => sum + result.totals[1].attacks ** 2, 0)]);
  });

  it('applies the weapon component and Arena-only renown bonus once', () => {
    const common = simulationFighter(10, PROPOSED, { weapon: 'spear' });
    const renown = simulationFighter(10, PROPOSED, { weapon: 'spear', renown: true });
    expect(common.weaponDamage).toBe(PROPOSED.arenaWeapons.spear![10].damage);
    expect(common.armor).toBe(8 + PROPOSED.arenaWeapons.spear![10].armor!);
    expect(renown.weaponDamage).toBe(common.weaponDamage * PROPOSED.renownWeaponMultiplier);
    expect(renown.attributes.precision).toBe(common.attributes.precision);
    expect(renown.arenaHitBonus).toBe((PROPOSED.arenaWeapons.spear![10].hitBonus ?? 0) + PROPOSED.renownHitBonus);
    const commonProfile = attackProfile(common, common, policyFor(PROPOSED));
    const renownProfile = attackProfile(renown, common, policyFor(PROPOSED));
    expect(renownProfile.hit - commonProfile.hit).toBeCloseTo(PROPOSED.renownHitBonus);
    expect(renownProfile.criticalDamage).toBe(commonProfile.criticalDamage);
    expect(common.baseDamage - common.weaponDamage).toBe(common.attributes.strength * RULES_V2.combat.strengthDamage);
    const goldPve = simulationFighter(10, PROPOSED, { context: 'expedition' });
    const renownPve = simulationFighter(10, PROPOSED, { renown: true, context: 'expedition' });
    expect(renownPve).toEqual({ ...goldPve, equipmentSilhouettes: renownPve.equipmentSilhouettes });
  });

  it('implements a lower critical chance and a bounded per-attacker Precision multiplier', () => {
    const policy = policyFor(CRITICAL);
    expect(criticalProbability(15, policy.rules)).toBeCloseTo(0.0425);
    expect(criticalMultiplier(15, policy)).toBe(1.65);
    expect(criticalMultiplier(500, policy)).toBe(2);
    expect(criticalProbability(500, policy.rules)).toBe(0.2);
    const low = simulationFighter(10, CRITICAL);
    const high = { ...low, attributes: { ...low.attributes, precision: 45 } };
    expect(attackProfile(high, low, policy).criticalDamage).toBeGreaterThan(attackProfile(low, high, policy).criticalDamage);
  });

  it('isolates chance without changing accuracy or damage', () => {
    const subject = simulationFighter(10, CRITICAL), policy = policyFor(CRITICAL);
    const ordinary = attackProfile(subject, subject, policy);
    const chance = attackProfile(subject, subject, policy, { criticalPrecision: 55 });
    expect(chance.hit).toBe(ordinary.hit);
    expect(chance.normalDamage).toBe(ordinary.normalDamage);
    expect(chance.criticalDamage).toBe(ordinary.criticalDamage);
    expect(chance.critical - ordinary.critical).toBeCloseTo(0.06);
  });

  it('matches the retained duel engine including RNG draws, totals and both participant orders', () => {
    const left = simulationFighter(5, TODAY), right = simulationFighter(5, TODAY, { weapon: 'bow', renown: true });
    const fixtures = [
      [left, right], [left, left],
      [{ ...left, maxHealth: 1 }, { ...left, maxHealth: 1 }],
      [{ ...left, maxHealth: 100000, baseDamage: 1, efficiency: 0.5, stance: 'defensive' as const },
        { ...right, maxHealth: 200000, baseDamage: 1, efficiency: 0.5, stance: 'offensive' as const }],
    ] as const;
    for (const fighters of fixtures) for (let n = 0; n < 12; n++) {
      const swap = n % 2 === 1, seed = `parity-duel-${n}`;
      const participants = fighters.map((snapshot, index) => ({ id: String(index), gladiatorId: null, name: String(index), snapshot }));
      const log = simulateBattle({ battleId: 'test', rulesVersion: 'v2', rules: RULES_V2,
        fighters: swap ? [participants[1], participants[0]] : [participants[0], participants[1]] }, seed);
      const result = prepareDuel(fighters, policyFor(TODAY))(seed, swap);
      expect(result).toEqual({ winner: Number(log.winnerId), durationMs: log.durationMs,
        victoryReason: log.victoryReason, tieBreakReason: log.tieBreakReason,
        finalHp: swap ? [log.finalHp[1], log.finalHp[0]] : [...log.finalHp],
        totals: participants.map(participant => eventTotals(log.events, participant.id)) });
    }
  });

  it('matches retained party targeting, sweeps, health carry and tie handling', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const party = dungeonParty(dungeon, TODAY);
    const fixtures: SkirmishUnit[][] = [
      [...party, ...dungeonEnemies(dungeon, 4, TODAY)],
      [...party.map((unit, seat) => ({ ...unit, startingHealth: 15 + seat,
        snapshot: { ...unit.snapshot, stance: (['defensive', 'balanced', 'offensive'] as const)[seat] } })), ...dungeonEnemies(dungeon, 3, TODAY)],
      [{ ...party[0], snapshot: { ...party[0].snapshot, maxHealth: 1 } },
        { ...dungeonEnemies(dungeon, 4, TODAY)[0], snapshot: { ...party[0].snapshot, maxHealth: 1 } }],
    ];
    for (const units of fixtures) for (let n = 0; n < 12; n++) {
      const seed = `parity-party-${n}`;
      const log = simulateSkirmish({ battleId: 'test', rulesVersion: 'v2', rules: RULES_V2, units }, seed);
      const result = prepareParty(units, policyFor(TODAY))(seed);
      expect(result).toEqual({ winner: log.winnerSide, finalHp: [...log.finalHp], durationMs: log.durationMs,
        victoryReason: log.victoryReason, tieBreakReason: log.tieBreakReason,
        totals: units.map(unit => eventTotals(log.events, unit.id)) });
    }
  });

  it('reproduces the existing 1.9 concentration measurement with the same seeds', () => {
    const subject = simulationFighter(10, TODAY, { allocations: { strength: 13, agility: 13, vitality: 12, endurance: 12, precision: 0 } });
    const row = measureDuel('precision-0', 10, TODAY, subject, simulationFighter(10, TODAY), 40, 'critical');
    const baseline = runScenario('critical', 40).matchups[0];
    expect(row.wins).toBe(baseline.wins);
    expect(row.meanDurationMs).toBe(baseline.meanDurationMs);
    expect(row.hitRate).toBe(baseline.meanHit);
    expect(row.criticalRate).toBe(baseline.criticalRate);
    expect(row.criticalDamageShare).toBe(baseline.criticalDamageShare);
  });

  it('reproduces the full normal dungeon run, with deaths and recovery after each room', () => {
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      const row = measureDungeon(dungeon, TODAY, undefined, 12, 'run-parity');
      let outcomes = '';
      const roomWins = [0, 0, 0];
      let bossReached = 0, bossTurns = 0, bossAttacks = 0, partyAttacks = 0;
      for (let n = 0; n < 12; n++) {
        const plan = planDungeonRun({ kind: 'dungeon', runId: 'test', slotIndex: 1, rulesVersion: 'v2', dungeonId: dungeon.id,
          startsAtMs: RULES_V2.clock.slotMs, seats: PARTY_CLASSES.map((classId, seat) => ({ seat: seat as 0 | 1 | 2,
            kind: 'human', gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classId,
            level: dungeon.requiredLevel, build: simulationBuild(dungeon.requiredLevel, 'sword', false, classId) })) },
        `sim-run-parity-${dungeon.id}-${n}`, RULES_V2);
        outcomes += plan.fights[3]?.won ? '1' : '0';
        const boss = plan.fights[3];
        if (boss) {
          bossReached++;
          bossTurns += Math.floor(boss.log.durationMs / dungeon.major.intervalMs);
          const attacks = boss.log.events.filter(event => event.kind === 'attack');
          bossAttacks += attacks.filter(event => !event.attackerId.startsWith('party-')).length;
          partyAttacks += attacks.filter(event => event.attackerId.startsWith('party-')).length;
        }
        for (let ordinal = 0; ordinal < 3; ordinal++) if (plan.fights[ordinal]?.won) roomWins[ordinal]++;
      }
      expect(row.outcomes).toBe(outcomes);
      expect(row.roomWins).toEqual(roomWins);
      expect(row.totalBossTurns).toBe(bossTurns);
      expect(row.totalBossAttacks).toBe(bossAttacks);
      expect(row.totalPartyAttacks).toBe(partyAttacks);
      expect(row.meanBossTurns).toBe(bossReached ? bossTurns / bossReached : 0);
      expect(row.meanCombinedAttackAttempts).toBe(bossReached ? (bossAttacks + partyAttacks) / bossReached : 0);
    }
  });

  it('keeps rooms identical when only boss numbers change', () => {
    const dungeon = CATALOG_V1.dungeons['troll-hall'];
    const before = measureDungeon(dungeon, PROPOSED, undefined, 10);
    const after = measureDungeon(dungeon, PROPOSED, BOSS_OVERRIDES[dungeon.id], 10);
    expect(after.roomWins).toEqual(before.roomWins);
    expect(after.meanBossStartingHealth).toBe(before.meanBossStartingHealth);
    expect(after.boss).toEqual(BOSS_OVERRIDES[dungeon.id]);
  });

  it('matches retained room progression when party members fall before the boss', () => {
    const original = CATALOG_V1.dungeons['wolf-den'];
    const dungeon: Dungeon = { ...original, rooms: [original.rooms[0].map(monster => ({ ...monster, damage: 40 })),
      original.rooms[1], original.rooms[2]] };
    const row = measureDungeon(dungeon, TODAY, undefined, 100, 'recovery-test');
    expect(row.reachedWithThree).toBeLessThan(row.bossReached);
    expect(row.bossReached).toBeLessThan(row.fights);
    const roomWins = [0, 0, 0];
    let outcomes = '';
    for (let n = 0; n < 100; n++) {
      let party = dungeonParty(dungeon, TODAY);
      let wonBoss = false;
      for (let ordinal = 1; ordinal <= 4; ordinal++) {
        const units = [...party, ...dungeonEnemies(dungeon, ordinal, TODAY)];
        const log = simulateSkirmish({ battleId: 'test', rulesVersion: 'v2', rules: RULES_V2, units },
          `sim-recovery-test-${dungeon.id}-${n}:fight:${ordinal}`);
        if (ordinal === 4) { wonBoss = log.winnerSide === 0; break; }
        if (log.winnerSide !== 0) break;
        roomWins[ordinal - 1]++;
        party = party.flatMap((unit, index) => log.finalHp[index] === 0 ? [] : [{ ...unit,
          startingHealth: Math.min(unit.snapshot.maxHealth, log.finalHp[index] + Math.floor(0.2 * unit.snapshot.maxHealth)) }]);
        if (party.length === 0) break;
      }
      outcomes += wonBoss ? '1' : '0';
    }
    expect(row.outcomes).toBe(outcomes);
    expect(row.roomWins).toEqual(roomWins);
  });

  it('clamps the renown accuracy bonus with the ordinary hit formula', () => {
    const fighter = simulationFighter(10, PROPOSED, { renown: true });
    const accurate = { ...fighter, attributes: { ...fighter.attributes, precision: 100 } };
    expect(attackProfile(accurate, fighter, policyFor(PROPOSED)).hit).toBe(0.95);
    const evasive = { ...fighter, attributes: { ...fighter.attributes, agility: 1000 } };
    expect(attackProfile(fighter, evasive, policyFor(PROPOSED)).hit).toBe(0.1);
  });

  it('keeps raw outcomes, seed ranges, intervals and side counts consistent', () => {
    const row = weaponMatchup(10, 'spear', PROPOSED, 20);
    expect(weaponMatchup(10, 'spear', PROPOSED, 20)).toEqual(row);
    expect(row.outcomes).toHaveLength(row.fights);
    expect([...row.outcomes].filter(outcome => outcome === '1')).toHaveLength(row.wins);
    expect(row.winRate).toBeGreaterThanOrEqual(row.low95);
    expect(row.winRate).toBeLessThanOrEqual(row.high95);
    expect(row.subjectFirst).toBe(10);
    expect(row.firstSeed).toBe('sim-weapons-two-handed-spear-L10-0');
    expect(row.lastSeed).toBe('sim-weapons-two-handed-spear-L10-19');
    expect(() => weaponMatchup(1, 'spear', PROPOSED, 3)).toThrow(RangeError);
  });

  it('has both sweeps and a chance-only control at levels 1, 5 and 10', () => {
    const rows = precisionSweep(2);
    for (const level of [1, 5, 10]) for (const candidate of [TODAY, CRITICAL]) {
      const own = rows.filter(row => row.level === level && row.candidate === candidate.id);
      expect(own.filter(row => row.mode === 'fixed-budget')).toHaveLength(6);
      expect(own.filter(row => row.mode === 'extra-precision')).toHaveLength(4);
      expect(own.filter(row => row.mode === 'chance-only')).toHaveLength(4);
      expect(own.find(row => row.mode === 'extra-precision' && row.extra === 0)?.allocationPrecision).toBe(balancedPoints(level).precision);
    }
  });

  it('uses the league progression index and legal historical gear score', () => {
    expect(leagueIndex(10, 50, 76)).toBe(37);
    const rows = leagueProfiles();
    expect(rows).toHaveLength(12);
    expect(rows[0].common).toBe(7);
    expect(rows[11].common).toBe(42);
    expect(rows[0].commonHistory).toBe(38);
    for (const row of rows) {
      expect(row.bestShop).toBeGreaterThanOrEqual(row.common);
      expect(row.renown).toBeGreaterThanOrEqual(row.common);
      expect(proposedLeague(row.common)).toBe(row.commonLeague);
    }
  });

  it('halves per-bout human rewards and K, so three bouts yield 1.5 times expected renown', () => {
    const arithmetic = eveningArithmetic();
    expect(arithmetic.today.money).toBe(0);
    expect(EVENING.money).toBe(0);
    expect(arithmetic.today.equalRating).toEqual({ winner: 12, loser: -12 });
    expect(arithmetic.proposed.equalRating).toEqual({ winner: 6, loser: -6 });
    for (const row of arithmetic.humanEvenings) expect(row.renown).toBeCloseTo(1.5 * row.expectedOneBoutToday);
  });

  const seasonRecords = (count: number): SeasonRecord[] => Array.from({ length: count }, (_, index) => ({ id: `p-${index}`,
    league: 'gold', humanWins: index, humanBouts: 80, promotedInSeason: null }));

  it('demotes at most the bottom 10% of active eligible peers by human win rate', () => {
    expect(demotions(seasonRecords(20), 5)).toEqual(['p-0', 'p-1']);
    expect(demotions(seasonRecords(9), 5)).toEqual([]);
    expect(DEMOTION.minimumBouts).toBe(60);
    const records = seasonRecords(20);
    records[0] = { ...records[0], humanWins: 20, humanBouts: 100 };
    expect(demotions(records, 5)).toEqual(['p-1', 'p-2']);
  });

  it('protects Bronze, low-bout entrants and the promotion season plus one full season', () => {
    const records = seasonRecords(21);
    records[0] = { ...records[0], promotedInSeason: 4 };
    records[1] = { ...records[1], humanBouts: 59 };
    records[2] = { ...records[2], league: 'bronze' };
    expect(demotions(records, 4)).not.toContain('p-0');
    expect(demotions(records, 5)).not.toContain('p-0');
    expect(demotions(records, 6)).toContain('p-0');
    expect(demotions(records, 6)).not.toContain('p-1');
    expect(demotions(records, 6)).not.toContain('p-2');
  });

  it('defers an equal-win-rate cutoff', () => {
    const records = seasonRecords(20);
    records[2] = { ...records[2], humanWins: 1 };
    expect(demotions(records, 5)).toEqual(['p-0']);
  });

  it('matches the retained strength estimate for today and responds to the candidate', () => {
    for (const level of [1, 5, 10, 12]) {
      const fighter = simulationFighter(level, TODAY);
      expect(simulationStrength(fighter, TODAY)).toBe(estimateArenaStrength(fighter));
      expect(simulationStrength(simulationFighter(level, PROPOSED, { renown: true }), PROPOSED))
        .toBeGreaterThan(simulationStrength(simulationFighter(level, PROPOSED), PROPOSED));
    }
  });

  it('credits integer renown with reproducible unbiased NPC half-unit rounding', () => {
    const rewards = Array.from({ length: 2000 }, (_, n) => boutRenown('npc', true, `test-${n}`));
    expect(new Set(rewards)).toEqual(new Set([1, 2]));
    expect(rewards.reduce((sum, value) => sum + value, 0) / rewards.length).toBeCloseTo(1.5, 1);
    expect(boutRenown('human', true, 'seed')).toBe(5);
    expect(boutRenown('human', false, 'seed')).toBe(1);
    expect(boutRenown('bot', true, 'seed')).toBe(1);
    expect(boutRenown('npc', false, 'seed')).toBe(0);
    expect(boutRenown('npc', true, 'seed')).toBe(boutRenown('npc', true, 'seed'));
  });

  it('models three distinct, full-health bouts and keeps its evening accounting consistent', () => {
    const evening = eveningSimulation(5, 20);
    expect(eveningSimulation(5, 20)).toEqual(evening);
    expect(evening.bouts).toHaveLength(3);
    expect(new Set(evening.bouts.map(bout => bout.id)).size).toBe(3);
    expect(evening.samples).toHaveLength(20);
    expect(evening.samples.reduce((sum, sample) => sum + sample.renown, 0) / 20).toBe(evening.meanEveningRenown);
    evening.samples.forEach(sample => expect(sample.renown).toBe(sample.wins * 5 + (3 - sample.wins)));
  });

  it('keeps synthetic demotion seasons deterministic and low-bout entrants safe', () => {
    const result = demotionSimulation(30, 20);
    expect(demotionSimulation(30, 20)).toEqual(result);
    expect(result.protectedDemoted).toBe(0);
    expect(result.meanDemoted).toBeLessThanOrEqual(10);
    expect(demotionSimulation(29, 20).meanDemoted).toBe(0);
    expect([...result.weakOutcomes].filter(value => value === '1')).toHaveLength(result.weakDemoted);
  });

  it('parses default output, alternate output, help and malformed options', () => {
    const root = process.cwd();
    expect(parseProposalOptions([], root)).toEqual({ outputDirectory: resolve(root, 'docs/balance'), help: false });
    expect(parseProposalOptions(['--out', 'tmp/report', '--help'], root)).toEqual({ outputDirectory: resolve(root, 'tmp/report'), help: true });
    expect(parseProposalOptions(['--out', resolve(root, 'tmp')], root).outputDirectory).toBe(resolve(root, 'tmp'));
    expect(() => parseProposalOptions(['--out'], root)).toThrow(RangeError);
    expect(() => parseProposalOptions(['--out', '--help'], root)).toThrow(RangeError);
    expect(() => parseProposalOptions(['--unknown'], root)).toThrow(RangeError);
  });

  it('uses whole Arena damage and 25 ms base steps, with separate PvE catalog stats', () => {
    const before = JSON.stringify(PROPOSED);
    const changed = withWeapon(PROPOSED, 'spear', 5, 17, 1450);
    expect(changed.arenaWeapons.spear![5]).toEqual({ ...PROPOSED.arenaWeapons.spear![5], damage: 17, intervalMs: 1450 });
    expect(JSON.stringify(PROPOSED)).toBe(before);
    expect(() => withWeapon(PROPOSED, 'spear', 5, 17.5, 1450)).toThrow(RangeError);
    expect(() => withWeapon(PROPOSED, 'spear', 5, 17, 1451)).toThrow(RangeError);
    for (const weapon of LIVE_WEAPONS) for (const level of [1, 5, 10] as const) {
      const stats = PROPOSED.arenaWeapons[weapon]![level];
      expect(Number.isInteger(stats.damage)).toBe(true);
      expect(stats.intervalMs % 25).toBe(0);
      const pve = simulationFighter(level, PROPOSED, { weapon, classId: 'guardian', context: 'expedition' });
      expect(pve).toEqual(simulationFighter(level, TODAY, { weapon, classId: 'guardian', context: 'expedition' }));
    }
  });

  it('covers all nine live class pairs and both stances with deterministic weapon matrices', () => {
    const balanced = classMatrix(5, 'spear', 'sword', PROPOSED, 4);
    expect(classMatrix(5, 'spear', 'sword', PROPOSED, 4)).toEqual(balanced);
    expect(balanced).toHaveLength(9);
    expect(new Set(balanced.map(row => `${row.subjectClass}/${row.opponentClass}`)).size).toBe(9);
    balanced.forEach(row => expect(row.subject.classId).toBe(row.subjectClass));
    const offensive = classMatrix(5, 'spear', 'sword', PROPOSED, 4, 'offensive');
    offensive.forEach(row => {
      expect(row.subject.stance).toBe('offensive');
      expect(row.opponent.stance).toBe('offensive');
    });
    const summary = matrixSummary(balanced);
    expect(summary.medianLow95).toBeLessThanOrEqual(summary.median);
    expect(summary.medianHigh95).toBeGreaterThanOrEqual(summary.median);
    const combined = matrixSummary([...balanced, ...classMatrix(5, 'bow', 'sword', PROPOSED, 4)]);
    expect(combined.median).toBeGreaterThanOrEqual(0);
    expect(combined.weapon).toBe('spear+bow');
    expect(() => matrixSummary([])).toThrow(RangeError);
    expect(wilson(50, 100, 3)[0]).toBeCloseTo(0.3563, 3);
    expect(weaponSweep(1, 'axe', PROPOSED, [13], [1575], ['spear'], 2)[0].groups).toHaveLength(2);
  });

  it('uses the real Guard and Striker templates, including their 0.9 factor, for fillers', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const hired = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { humans: 1 });
    const bots = dungeonParty(dungeon, PROPOSED, ['duelist'], 'sword', { humans: 1, filler: 'bot' });
    expect(hired.map(unit => unit.role)).toEqual(['gladiator', 'hireling', 'hireling']);
    expect(hired[1].snapshot).toEqual(hiredFighter(dungeon, 'guard', RULES_V2));
    expect(hired[2].snapshot).toEqual(hiredFighter(dungeon, 'striker', RULES_V2));
    expect(bots.map(unit => unit.snapshot)).toEqual(hired.map(unit => unit.snapshot));
    expect(bots[1].gladiatorId).toBe(bots[1].id);
    expect(() => dungeonParty(dungeon, TODAY, [], 'sword', { humans: 0 })).toThrow(RangeError);
    expect(dungeonParty(dungeon, TODAY, PARTY_CLASSES, 'sword', { level: 4 })[0].snapshot)
      .toEqual(simulationFighter(4, TODAY, { classId: 'berserker', context: 'expedition' }));
  });

  it('matches the normal full dungeon planner for one and two humans with hired helpers', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    for (const humans of [1, 2]) {
      const classes = PARTY_CLASSES.slice(0, humans);
      const measured = measureDungeon(dungeon, TODAY, undefined, 8, `hired-parity-${humans}`, classes, 'sword', { humans });
      let outcomes = '';
      for (let n = 0; n < 8; n++) {
        const seats = [0, 1, 2].map(seat => seat < humans ? { seat: seat as 0 | 1 | 2, kind: 'human' as const,
          gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classes[seat], level: dungeon.requiredLevel,
          build: simulationBuild(dungeon.requiredLevel, 'sword', false, classes[seat]) }
          : { seat: seat as 0 | 1 | 2, kind: 'hireling' as const, role: seat === humans ? 'guard' as const : 'striker' as const });
        const plan = planDungeonRun({ kind: 'dungeon', runId: 'test', slotIndex: 1, rulesVersion: 'v2', dungeonId: dungeon.id,
          startsAtMs: RULES_V2.clock.slotMs, seats }, `sim-hired-parity-${humans}-${dungeon.id}-${n}`, RULES_V2);
        outcomes += plan.fights[3]?.won ? '1' : '0';
      }
      expect(measured.outcomes).toBe(outcomes);
    }
  });

  it('matches the normal planner with heavy armor, mixed armor and mixed human stances', () => {
    const cases = [
      { stances: ['offensive'], armor: ['heavy'] },
      { stances: ['offensive', 'defensive'], armor: ['light', 'heavy'] },
      { stances: ['defensive', 'defensive', 'defensive'], armor: ['heavy', 'heavy', 'heavy'] },
      { stances: ['balanced', 'offensive', 'defensive'], armor: ['light', 'medium', 'heavy'] },
    ] as const;
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) for (const setup of cases) {
      const classes = PARTY_CLASSES.slice(0, setup.stances.length);
      const label = `planner-${setup.stances.join('-')}-${setup.armor.join('-')}`;
      const row = measureDungeon(dungeon, TODAY, undefined, 4, label, classes, 'sword', setup);
      const roles = hiredRolesFor(setup.stances);
      let outcomes = '';
      const roomWins = [0, 0, 0];
      for (let n = 0; n < 4; n++) {
        const seats = [0, 1, 2].map(seat => seat < classes.length ? {
          seat: seat as 0 | 1 | 2, kind: 'human' as const, gladiatorId: `party-${seat}`, activityId: `activity-${seat}`,
          name: classes[seat], level: dungeon.requiredLevel,
          build: { ...simulationBuild(dungeon.requiredLevel, 'sword', false, classes[seat], balancedPoints(dungeon.requiredLevel),
            'common', setup.armor[seat]!), stance: setup.stances[seat]! },
        } : { seat: seat as 0 | 1 | 2, kind: 'hireling' as const, role: roles[seat - classes.length] });
        const plan = planDungeonRun({ kind: 'dungeon', runId: 'test', slotIndex: 1, rulesVersion: 'v2', dungeonId: dungeon.id,
          startsAtMs: RULES_V2.clock.slotMs, seats }, `sim-${label}-${dungeon.id}-${n}`, RULES_V2);
        outcomes += plan.fights[3]?.won ? '1' : '0';
        for (let ordinal = 0; ordinal < 3; ordinal++) if (plan.fights[ordinal]?.won) roomWins[ordinal]++;
      }
      expect(row.outcomes).toBe(outcomes);
      expect(row.roomWins).toEqual(roomWins);
    }
  });

  it('scales from all three entry fighters, including helpers and their actual stances', () => {
    const dungeon = CATALOG_V1.dungeons['wolf-den'];
    const party = dungeonParty(dungeon, PROPOSED, ['duelist']);
    const scaled = bossForParty(dungeon, party, PROPOSED);
    expect(scaled.combinedStrength).toBe(3314.3);
    expect(scaled.strengths).toEqual(party.map(unit => simulationStrength(unit.snapshot, PROPOSED)));
    expect(scaled.boss).toEqual({ maxHp: 850, damage: 20 });
    expect(scaled.defensive).toBe(1);
    expect(scaled.offensive).toBe(1);
    expect(scaled.formationMultiplier).toBeCloseTo(1.075);
    expect(bossForParty(dungeon, party.map(unit => ({ ...unit, role: 'gladiator', gladiatorId: unit.id })), PROPOSED)).toEqual(scaled);
    expect(scaledDungeonParty(dungeon, PROPOSED).boss).toEqual(BOSS_OVERRIDES['wolf-den']);
    expect(scaledDungeonParty(dungeon, PROPOSED, ['berserker', 'guardian']).boss).toEqual({ maxHp: 970, damage: 20 });
    expect(scaledDungeonParty(dungeon, PROPOSED, ['duelist'], 3, 'bot').boss).toEqual(scaled.boss);
  });

  it('responds to combined strength and freezes rounded boss values without mutating entry fighters', () => {
    const dungeon = CATALOG_V1.dungeons['troll-hall'];
    const party = dungeonParty(dungeon, PROPOSED);
    const before = JSON.stringify(party);
    const entry = bossForParty(dungeon, party, PROPOSED);
    expect(entry.boss.maxHp).toBe(1785);
    expect(entry.boss.damage).toBe(32);
    const stronger = party.map(unit => ({ ...unit, snapshot: { ...unit.snapshot, maxHealth: unit.snapshot.maxHealth * 2 } }));
    expect(bossForParty(dungeon, stronger, PROPOSED).boss.maxHp).toBe(3570);
    expect(entry.boss.maxHp).toBe(1785);
    expect(JSON.stringify(party)).toBe(before);
    expect(scaledDungeonParty(dungeon, PROPOSED, PARTY_CLASSES, 13).combinedStrength).toBeGreaterThan(entry.combinedStrength);
    expect(() => bossForParty(dungeon, party.slice(0, 2), PROPOSED)).toThrow(RangeError);
    expect(() => bossForParty(dungeon, party.map(unit => ({ ...unit, side: 1 })), PROPOSED)).toThrow(RangeError);
    expect(() => bossForParty(dungeon, party.map(unit => ({ ...unit, snapshot: { ...unit.snapshot, maxHealth: 0 } })), PROPOSED)).toThrow(RangeError);
  });

  it('finds nested human replacements, their win-rate regressions and uncertainty', () => {
    const base = { id: 'wolf-den', level: 3, fights: 2000 };
    const one = { ...base, humans: 1, classes: ['guardian'] as const, wins: 300, winRate: 0.15 };
    const two = { ...base, humans: 2, classes: ['guardian', 'duelist'] as const, wins: 400, winRate: 0.2 };
    const three = { ...base, humans: 3, classes: PARTY_CLASSES, wins: 500, winRate: 0.25 };
    const rows = partyProgression([one, two, three, { ...one, classes: ['berserker'] as const }]);
    expect(rows).toHaveLength(2);
    expect(rows.every(row => row.nondecreasing)).toBe(true);
    expect(rows[0].delta).toBeCloseTo(0.05);
    expect(rows[0].low95).toBeLessThan(rows[0].delta);
    expect(rows[0].high95).toBeGreaterThan(rows[0].delta);
    expect(partyProgression([one, { ...two, wins: 200, winRate: 0.1 }])[0].nondecreasing).toBe(false);
    expect(partyProgression([one, { ...two, id: 'troll-hall' }])).toEqual([]);
    expect(partyProgression([one, { ...two, level: 4 }])).toEqual([]);
  });

  it('keeps every live weapon combat profile distinct across tiers, classes, stances and rarities', () => {
    expect(new Set(LIVE_WEAPONS)).toEqual(new Set(['sword', 'axe', 'spear', 'bow']));
    const rows = weaponIdentity(PROPOSED);
    expect(rows).toHaveLength(72);
    expect(rows.every(row => row.duplicates.length === 0 && row.profiles.length === LIVE_WEAPONS.length)).toBe(true);
    const merged = { ...PROPOSED, arenaWeapons: { ...PROPOSED.arenaWeapons, bow: PROPOSED.arenaWeapons.spear } };
    expect(weaponIdentity(merged).every(row => row.duplicates.some(pair => pair.includes('spear') && pair.includes('bow')))).toBe(true);
  });

  it('applies rarity and instance rolls on the Arena base instead of erasing them', () => {
    const candidate = { ...PROPOSED, arenaWeapons: { ...PROPOSED.arenaWeapons,
      spear: { ...PROPOSED.arenaWeapons.spear!, 1: { damage: 10, intervalMs: 1000, armor: 5, hitBonus: 0.01 } } } };
    expect(arenaWeaponProfile(simItem('spear:1:common'), candidate)).toEqual({ damage: 10, intervalMs: 1000, armor: 5, hitBonus: 0.01 });
    expect(arenaWeaponProfile(simItem('spear:1:uncommon'), candidate)).toEqual({ damage: 11.5, intervalMs: 1000, armor: 5.75, hitBonus: 0.01 });
    expect(arenaWeaponProfile(simItem('spear:1:rare'), candidate)).toEqual({ damage: 13, intervalMs: 1000, armor: 6.5, hitBonus: 0.01 });
    const rolled = simItem('spear:1:rare');
    rolled.stats.damage *= 1.1;
    rolled.stats.intervalMs *= 0.9;
    expect(arenaWeaponProfile(rolled, candidate)).toEqual({ damage: 14.3, intervalMs: 900, armor: 6.5, hitBonus: 0.01 });
    expect(arenaWeaponProfile(rolled, TODAY)).toEqual({ damage: rolled.stats.damage, intervalMs: 1080, armor: 0 });
    expect(() => arenaWeaponProfile(simItem('round-shield:1:common'), PROPOSED)).toThrow(RangeError);
    expect(() => simulationBuild(1, 'spear', true, 'duelist', balancedPoints(1), 'rare')).toThrow(RangeError);
  });

  it('retains catalog rarity in PvE and makes rarity controls deterministic and class-aware', () => {
    for (const rarity of ['common', 'uncommon', 'rare'] as const) for (const weapon of LIVE_WEAPONS) {
      const build = simulationBuild(5, weapon, false, 'duelist', balancedPoints(5), rarity);
      expect(simulationFighter(5, PROPOSED, { weapon, rarity, classId: 'duelist', context: 'expedition' }))
        .toEqual(makeFighter(build, 'expedition', RULES_V2));
    }
    const candidate = { ...PROPOSED, arenaWeapons: { ...PROPOSED.arenaWeapons,
      spear: { ...PROPOSED.arenaWeapons.spear!, 1: { damage: 10, intervalMs: 1000, armor: 5 } } } };
    const row = rarityMatchup(1, 'spear', 'rare', 'uncommon', candidate, 8);
    expect(rarityMatchup(1, 'spear', 'rare', 'uncommon', candidate, 8)).toEqual(row);
    expect(row.subject.classId).toBe('duelist');
    expect(row.subject.weaponDamage).toBe(13);
    expect(row.opponent.weaponDamage).toBe(11.5);
    expect(row.subject.attackIntervalMs).toBe(row.opponent.attackIntervalMs);
    expect(row.subject.armor).toBeGreaterThan(row.opponent.armor);
    expect(row.subjectFirst).toBe(4);
    expect(row.outcomes).toHaveLength(8);
  });

  it('keeps renown item armor x1.10 and the built-in two-handed bonus flat', () => {
    expect(arenaWeaponProfile(simItem('spear:5:renown'), PROPOSED)).toEqual(arenaWeaponProfile(simItem('spear:5:common'), PROPOSED));
    const build = simulationBuild(5, 'sword', false, 'duelist');
    const ordinary = makeFighter(build, 'arena', RULES_V2);
    const renownBuild = { ...build, equipment: { ...build.equipment, offHand: simItem('round-shield:5:renown') } };
    expect(makeFighter(renownBuild, 'arena', RULES_V2).armor - ordinary.armor).toBeCloseTo(0.45);
    expect(simulationFighter(5, PROPOSED, { weapon: 'spear', renown: true }).armor)
      .toBe(simulationFighter(5, PROPOSED, { weapon: 'spear' }).armor);
  });

  it('reproduces expedition entry, carried health, recovery and stopping through the normal planner', () => {
    for (const id of ['woodland', 'outpost', 'mountain'] as const) for (const weapon of ['sword', 'axe', 'spear', 'bow'] as const) {
      const level = CATALOG_V1.expeditions[id].requiredLevel;
      const build = simulationBuild(level, weapon, false, 'guardian');
      const snapshot: ActivitySnapshot = { activityId: 'expedition', gladiatorId: 'human', slotIndex: 0, rulesVersion: 'v2',
        cutoffMs: 0, choice: { kind: 'expedition', expeditionId: id }, scheduleVersion: 1, build, derived: deriveStats(build, RULES_V2),
        costs: RULES_V2.activityStamina, trainingPoints: 1, starting: { level, xp: 0, earnedPoints: pointsAt(level), unspentPoints: 0,
          league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false, stamina: { current: 100, maximum: 100 } } };
      const result = measureExpedition(id, weapon, TODAY, 'guardian', 8, 'expedition-parity');
      let outcomes = '';
      const encountersReached = [0, 0, 0], encounterWins = [0, 0, 0];
      for (let n = 0; n < 8; n++) {
        const plan = planExpedition(snapshot, `sim-expedition-parity-${id}-${weapon}-guardian-${n}`, RULES_V2);
        outcomes += plan.success ? '1' : '0';
        plan.encounters.forEach(encounter => { encountersReached[encounter.index - 1]++; if (encounter.success) encounterWins[encounter.index - 1]++; });
      }
      expect(result.outcomes).toBe(outcomes);
      expect(result.encountersReached).toEqual(encountersReached);
      expect(result.encounterWins).toEqual(encounterWins);
      const changed = expeditionChange(result, measureExpedition(id, weapon, PROPOSED, 'guardian', 8, 'expedition-parity'));
      expect(changed.low95).toBeLessThanOrEqual(changed.delta);
      expect(changed.high95).toBeGreaterThanOrEqual(changed.delta);
      expect(() => expeditionChange(result, { ...result, fights: 10 })).toThrow(RangeError);
    }
  });

  it('keeps tournament renown, rating and existing league prizes at their live values', () => {
    const rules = policyFor(PROPOSED).rules;
    expect(rules.arena.humanWinRenown).toBe(10);
    expect(rules.arena.humanLossRenown).toBe(2);
    expect(rules.rating.k).toBe(24);
    expect(EVENING).toMatchObject({ humanWinRenown: 5, humanLossRenown: 1, k: 12 });
    for (const league of ['bronze', 'silver', 'gold', 'champion'] as const) {
      expect(LEAGUE_PRIZES[league].tournament).toEqual(RULES_V2.tournament.placementsByLeague[league]);
      expect(LEAGUE_PRIZES[league].season).toEqual(RULES_V2.seasons.placementsByLeague[league]);
    }
    expect(LEAGUE_PRIZES.platinum).toEqual(LEAGUE_PRIZES.gold);
    expect(LEAGUE_PRIZES.diamond).toEqual(LEAGUE_PRIZES.gold);
  });

  it('calculates both league options and prize gold under an explicit equal-level population', () => {
    expect(optionLeague(80, LEAGUE_OPTIONS.A)).toBe('platinum');
    expect(optionLeague(100, LEAGUE_OPTIONS.A)).toBe('diamond');
    const population = leaguePopulation();
    expect(population.players).toBe(120);
    expect(population.options[0]).toMatchObject({ changed: 0, seasonGold: 1000, tournamentGold: 220 });
    expect(population.options[1]).toMatchObject({ changed: 100, seasonGold: 4400, tournamentGold: 968 });
    expect(Object.values(population.options[1].counts)).toEqual([20, 20, 20, 20, 20, 20]);
    expect(() => leaguePopulation(0)).toThrow(RangeError);
    const maximum = maximumLeagueScores();
    expect(maximum.histories).toEqual({ gold: 104, renown: 114.4, allCatalog: 135.2 });
    expect(maximum.atLevel12).toEqual({ gold: 45, renown: 46, allCatalog: 48 });
    expect(maximum.literalRuleCaps.index).toBe(2_200_000_013);
  });

  it('requires twenty active league members in addition to ten eligible demotion peers', () => {
    expect(DEMOTION.minimumLeagueSize).toBe(20);
    expect(demotions(seasonRecords(19), 5)).toEqual([]);
    expect(demotions(seasonRecords(20), 5)).toEqual(['p-0', 'p-1']);
    const records = seasonRecords(20).map((record, index) => index < 11 ? { ...record, humanBouts: 1, humanWins: 0 } : record);
    expect(demotions(records, 5)).toEqual([]);
  });

  it('finds all nine SQL league constraints and the demotion-blocking trigger from current sources', () => {
    const directory = resolve(process.cwd(), 'supabase/sql');
    // The proposal located the work items in the sources before their implementation: SQL35 section 5 (2.0 balance Task 14)
    // restates every one of them for six leagues, so it is not inspected here (tests/db/leagues-v3.test.ts checks the result).
    const sources = Object.fromEntries(readdirSync(directory).filter(file => file.endsWith('.sql') && file !== '35-balance.sql').map(file =>
      [`supabase/sql/${file}`, readFileSync(resolve(directory, file), 'utf8')]));
    const inspection = inspectLeagueSql(sources);
    expect(inspection.constraints).toHaveLength(9);
    expect(inspection.constraints.map(item => item.object)).toContain('public.gladiators.league CHECK');
    expect(inspection.workItems.some(item => item.object === 'public.gladiators guard_league trigger')).toBe(true);
    expect(inspection.workItems.some(item => item.file === 'supabase/sql/24-dungeons.sql' && item.line === 469)).toBe(true);
    expect(inspection.workItems.filter(item => item.object === 'private.guard_arena_rating')).toMatchObject([
      { file: 'supabase/sql/07-arena.sql', line: 104 },
      { file: 'supabase/sql/13-seasons.sql', line: 143 },
    ]);
    expect(inspection.workItems.filter(item => item.object === 'private.guard_league')).toMatchObject([
      { file: 'supabase/sql/07-arena.sql', line: 98 },
    ]);
    expect(inspection.workItems.find(item => item.object === 'public.gladiators guard_league trigger')?.line).toBe(112);
    expect(inspection.workItems.find(item => item.file === 'supabase/sql/25-bot-label.sql' && item.line === 2))
      .toMatchObject({ object: 'private.bot_catalog', option: 'B' });
    expect(new Set(inspection.workItems.map(item => `${item.file}:${item.line}`)).size).toBe(inspection.workItems.length);
  });

  it('retains round-7 armor-only evidence, informational solo rates and the stronger swing confidence requirement', () => {
    const report = JSON.parse(readFileSync(resolve(process.cwd(), 'docs/balance/2026-11-16-2.0-proposal.json'), 'utf8'));
    expect(report.round).toBe(7);
    // A later reviewer commit must not invalidate otherwise identical saved evidence.
    expect(report.provenance.baseCommit).toMatch(/^[a-f0-9]{40}$/);
    expect(report.provenance.roundThreeBaseCommit).toBe('ad26b2f');
    expect(report.provenance.roundFourBaseCommit).toBe('3d61293');
    expect(report.provenance.roundTwoBaseCommit).toBe('b3f2483');
    expect(report.provenance.roundFiveBaseCommit).toBe('aafadee584a37d8e7d3ca51ccb378e5216d4ee0d');
    expect(report.provenance.roundSixBaseCommit).toBe('ea247ba426865cd5850744a21af670cb88a130e1');
    expect(report.candidates.proposed).toEqual(PROPOSED);
    const failed = report.targetChecks.filter((check: { inside: boolean }) => !check.inside);
    expect(failed.every((row: { category: string }) => row.category === 'boss three-human cell')).toBe(true);
    expect(report.cellFailures).toEqual(failed);
    expect(report.numericalChecks.failedPointChecks).toBe(failed.length);
    expect(report.numericalChecks.nonBossCombatTargetsInside).toBe(true);
    expect(report.numericalChecks.allEffectiveTargetsInside).toBe(failed.length === 0);
    expect(report.numericalChecks.passed).toBe(failed.length === 0);
    expect(report.numericalChecks.hardChecksPassed).toBe(true);
    expect(report.targetChecks.some((row: { category: string }) => /solo|one-human/.test(row.category))).toBe(false);
    expect(report.numericalChecks.soloInformational).toBe(true);
    expect(report.numericalChecks.hardBossShapePass).toBe(true);
    expect(report.axeSword.filter((row: { candidate: string }) => row.candidate === 'proposed')).toHaveLength(54);
    for (const row of report.axeSword.filter((row: { candidate: string }) => row.candidate === 'proposed')) {
      expect(row.fights).toBe(2000);
      expect(row.winRate).toBeGreaterThanOrEqual(0.45);
      expect(row.winRate).toBeLessThanOrEqual(0.55);
    }
    const spearBow = report.spearBow.filter((row: { candidate: string }) => row.candidate === 'proposed');
    expect(spearBow).toHaveLength(54);
    expect(spearBow.every((row: { winRate: number }) => row.winRate >= 0.45 && row.winRate <= 0.55)).toBe(true);
    for (const row of report.perWeaponSummaries.filter((row: { weapon: string; stance: string }) => row.weapon === 'bow' && row.stance === 'balanced')) {
      expect(row.median).toBeGreaterThanOrEqual(0.52);
      expect(row.median).toBeLessThanOrEqual(0.62);
    }
    expect(report.arenaMatrix).toHaveLength(1080);
    for (const row of report.arenaMatrix) {
      expect(row.fights).toBe(2000);
      expect(row.outcomes).toHaveLength(2000);
      expect(row.opponentAttackTotals.attacks).toBeGreaterThan(0);
    }
    expect(report.swingRows).toHaveLength(1080);
    expect(report.swingRows.every((row: { ratio: number; low95: number }) => row.ratio >= 0.78 && row.low95 >= 0.75)).toBe(true);
    expect(report.minimumSwing).toMatchObject({ pointAtLeast78: true, confidenceAtLeast75: true, z: 4.25, sides: 1080 });
    expect(report.minimumSwing.low95).toBeGreaterThanOrEqual(.75);
    expect(report.renownClasses.every((row: { winRate: number }) => row.winRate >= .50 && row.winRate <= .56)).toBe(true);
    expect(report.attributes).toHaveLength(216);
    expect(report.attributes.every((row: { today: { fights: number }; proposed: { fights: number } }) =>
      row.today.fights === 2000 && row.proposed.fights === 2000)).toBe(true);
    expect(report.bossMatrix).toHaveLength(1458);
    for (const row of report.bossMatrix) {
      expect(row.fights).toBe(2000);
      expect(row.stances).toHaveLength(row.humans);
      expect(row.armor).toHaveLength(row.humans);
      expect(row.outcomes).toHaveLength(2000);
      if (row.candidate === 'proposed') {
        const recipe = ARMOR_DUNGEONS[row.id as keyof typeof ARMOR_DUNGEONS];
        expect(row.averageEntryArmor).toBe(entryArmor(row.party));
        expect(row.entryArmorValues).toEqual(row.party.map((unit: SkirmishUnit) => unit.snapshot.armor));
        expect(row.boss).toEqual(armorBoss(CATALOG_V1.dungeons[row.id as keyof typeof CATALOG_V1.dungeons], row.averageEntryArmor, recipe));
        expect(row.helperMultiplier).toBe(recipe.helperMultiplier);
        expect(row.helperHealthMultiplier).toBe(recipe.helperHealthMultiplier ?? recipe.helperMultiplier);
        expect(row.helperArmor).toBe(recipe.helperArmor ?? 'light');
        expect(row.helperStance).toBe(recipe.helperStance ?? 'role-default');
        expect(row.helperBuild).toBe(recipe.helperBuild);
      }
    }
    expect(report.candidates.bosses.scaling).toBe('equipped entry armor only');
    expect(report.candidates.bosses.armor).toEqual(ARMOR_DUNGEONS);
    expect(report.candidates.bosses.soloStatus).toBe('informational only');
    expect(report.bossAcceptance).toHaveLength(3);
    expect(report.bossAcceptance.every((row: { fullMedianPass: boolean; replacementPass: boolean }) =>
      row.fullMedianPass && row.replacementPass)).toBe(true);
    for (const row of report.bossAcceptance) {
      expect(row.soloInformational).toBe(true);
      expect(row).not.toHaveProperty('soloMedianPass');
      expect(row.cellLimitsPass).toBe(row.cellMinimum >= .10 && row.cellMaximum <= .60);
      expect(row.cellLowerMissPoints).toBeCloseTo(100 * Math.max(0, .10 - row.cellMinimum));
      expect(row.cellUpperMissPoints).toBeCloseTo(100 * Math.max(0, row.cellMaximum - .60));
      expect(row.cellSpreadPoints).toBeCloseTo(100 * (row.cellMaximum - row.cellMinimum));
    }
    expect(report.bossFightShapes).toHaveLength(3);
    for (const shape of report.bossFightShapes) {
      expect(shape.boss.minHp).toBeGreaterThanOrEqual(shape.todayBoss.maxHp);
      expect(shape.boss.maxHp).toBeGreaterThanOrEqual(shape.boss.minHp);
      expect(shape.hit).toMatchObject({ noOneShotPass: true, healthFloorPass: true, intervalPass: true, intervalMs: 1300 });
      expect(shape.hit.maximumFraction).toBeLessThanOrEqual(.30);
      expect(shape.hit.minimumHitsToKillUnarmored).toBeGreaterThanOrEqual(4);
      expect(shape.cellLengths).toHaveLength(108);
      expect(shape.cellLengths.every((row: { timePass: boolean; turnsPass: boolean }) => row.timePass && row.turnsPass)).toBe(true);
      expect(shape.noShorterCells).toBe(true);
      expect(shape.noShorterCompositions).toBe(true);
      for (const group of shape.byHumans) {
        expect(group.proposed.meanDurationMs).toBeGreaterThanOrEqual(group.today.meanDurationMs);
        expect(group.proposed.meanBossTurns).toBeGreaterThanOrEqual(group.today.meanBossTurns);
      }
    }
    expect(report.helperProfiles).toHaveLength(9);
    expect(report.botHelperIsolation).toHaveLength(5);
    expect(report.botHelperIsolation.every((row: { unchanged: boolean }) => row.unchanged)).toBe(true);
    expect(report.progression).toHaveLength(1458);
    expect(report.numericalChecks.humanPartyWithinThreePoints).toBe(report.progression.every((row: { withinTolerance: boolean }) => row.withinTolerance));
    expect(report.progression.every((row: { withinTolerance: boolean }) => row.withinTolerance)).toBe(true);
    expect(report.numericalChecks.closestBossCandidate).toBe(failed.some((check: { category: string }) => check.category.startsWith('boss ')));
    expect(report.identities).toHaveLength(72);
    expect(report.identities.every((row: { duplicates: unknown[] }) => row.duplicates.length === 0)).toBe(true);
    expect(report.rarity).toHaveLength(36);
    for (const row of report.rarity) {
      expect(row.fights).toBe(2000);
      expect(row.subject.weaponDamage).toBeGreaterThan(row.opponent.weaponDamage);
      expect(row.subject.attackIntervalMs).toBe(row.opponent.attackIntervalMs);
    }
    expect(report.botLeagueChanges.map((bot: { B: string }) => bot.B)).toEqual(['champion', 'gold', 'gold', 'silver', 'bronze']);
  });
});
