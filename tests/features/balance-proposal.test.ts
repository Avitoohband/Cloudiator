import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { CATALOG_V1 } from '../../supabase/functions/_shared/domain/catalog-v1.ts';
import { criticalProbability, makeFighter, simulateBattle } from '../../supabase/functions/_shared/domain/combat.ts';
import { hiredFighter, planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { deriveStats } from '../../supabase/functions/_shared/domain/stats.ts';
import { simulateSkirmish, type SkirmishUnit } from '../../supabase/functions/_shared/domain/party-combat.ts';
import { RULES_V2 } from '../../supabase/functions/_shared/domain/rules-v2.ts';
import type { ActivitySnapshot, Dungeon } from '../../supabase/functions/_shared/domain/types.ts';
import { estimateArenaStrength } from '../../supabase/functions/_shared/domain/arena.ts';
import { balancedPoints, pointsAt, runScenario, wilson } from '../../scripts/balance/sims.ts';
import { bossForHumans, classMatrix, expeditionChange, inspectLeagueSql, leaguePopulation, LEAGUE_OPTIONS, LEAGUE_PRIZES,
  matrixSummary, maximumLeagueScores, measureExpedition, optionLeague, parseProposalOptions, weaponSweep, withWeapon } from '../../scripts/balance/round-two.ts';
import { attackProfile, criticalMultiplier, prepareDuel, prepareParty, type AttackTotals } from '../../scripts/balance/proposal-combat.ts';
import { BOSS_OVERRIDES, CRITICAL, DEMOTION, EVENING, PARTY_CLASSES, PROPOSED, TODAY, boutRenown, demotionSimulation, demotions, dungeonEnemies, dungeonParty,
  eveningSimulation, simulationStrength,
  eveningArithmetic, leagueIndex, leagueProfiles, measureDuel, measureDungeon, policyFor, precisionSweep, proposedLeague,
  simItem, simulationBuild, simulationFighter, weaponMatchup, type SeasonRecord } from '../../scripts/balance/proposal.ts';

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

  it('applies the weapon component and Arena-only renown bonus once', () => {
    const common = simulationFighter(10, PROPOSED, { weapon: 'spear' });
    const renown = simulationFighter(10, PROPOSED, { weapon: 'spear', renown: true });
    expect(common.weaponDamage).toBe(PROPOSED.arenaWeapons.spear![10].damage);
    expect(common.armor).toBe(8 + PROPOSED.arenaWeapons.spear![10].armor!);
    expect(renown.weaponDamage).toBe(common.weaponDamage * PROPOSED.renownWeaponMultiplier);
    expect(renown.attributes.precision).toBe(common.attributes.precision);
    expect(renown.arenaHitBonus).toBe(PROPOSED.renownHitBonus);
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
      for (let n = 0; n < 12; n++) {
        const plan = planDungeonRun({ kind: 'dungeon', runId: 'test', slotIndex: 1, rulesVersion: 'v2', dungeonId: dungeon.id,
          startsAtMs: RULES_V2.clock.slotMs, seats: PARTY_CLASSES.map((classId, seat) => ({ seat: seat as 0 | 1 | 2,
            kind: 'human', gladiatorId: `party-${seat}`, activityId: `activity-${seat}`, name: classId,
            level: dungeon.requiredLevel, build: simulationBuild(dungeon.requiredLevel, 'sword', false, classId) })) },
        `sim-run-parity-${dungeon.id}-${n}`, RULES_V2);
        outcomes += plan.fights[3]?.won ? '1' : '0';
        for (let ordinal = 0; ordinal < 3; ordinal++) if (plan.fights[ordinal]?.won) roomWins[ordinal]++;
      }
      expect(row.outcomes).toBe(outcomes);
      expect(row.roomWins).toEqual(roomWins);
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
    expect(changed.arenaWeapons.spear![5]).toEqual({ damage: 17, intervalMs: 1450, armor: 4.5 });
    expect(JSON.stringify(PROPOSED)).toBe(before);
    expect(() => withWeapon(PROPOSED, 'spear', 5, 17.5, 1450)).toThrow(RangeError);
    expect(() => withWeapon(PROPOSED, 'spear', 5, 17, 1451)).toThrow(RangeError);
    for (const weapon of ['axe', 'spear', 'bow'] as const) for (const level of [1, 5, 10] as const) {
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

  it('interpolates frozen human-count boss health and keeps boss damage explicit', () => {
    expect(bossForHumans('wolf-den', 1)).toEqual({ maxHp: 860, damage: 20 });
    expect(bossForHumans('wolf-den', 2)).toEqual({ maxHp: 900, damage: 20 });
    expect(bossForHumans('wolf-den', 3)).toEqual(BOSS_OVERRIDES['wolf-den']);
    expect(() => bossForHumans('wolf-den', 0)).toThrow(RangeError);
    expect(() => bossForHumans('wolf-den', 2.5)).toThrow(RangeError);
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
    const sources = Object.fromEntries(readdirSync(directory).filter(file => file.endsWith('.sql')).map(file =>
      [`supabase/sql/${file}`, readFileSync(resolve(directory, file), 'utf8')]));
    const inspection = inspectLeagueSql(sources);
    expect(inspection.constraints).toHaveLength(9);
    expect(inspection.constraints.map(item => item.object)).toContain('public.gladiators.league CHECK');
    expect(inspection.workItems.some(item => item.object === 'public.gladiators guard_league trigger')).toBe(true);
    expect(inspection.workItems.some(item => item.file === 'supabase/sql/24-dungeons.sql' && item.line === 469)).toBe(true);
  });
});
