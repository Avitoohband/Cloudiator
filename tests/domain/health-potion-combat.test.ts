import { expect, it } from 'vitest';
import { simulateBattle } from '@domain/combat.ts';
import { simulateSkirmish, type SkirmishInput } from '@domain/party-combat.ts';
import * as potions from '@domain/potions.ts';
import { RULES_V1 } from '@domain/rules-v1.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import type { BattleInput, BattleParticipant, FighterSnapshot, Rules } from '@domain/types.ts';
import type { BattleLog, PartyBattleLog } from '@contracts/events.ts';
import golden from '../fixtures/combat-golden.json';

type Mode = 'duel' | 'party';
const modes: readonly Mode[] = ['duel', 'party'];
const certain = (rules: Rules): Rules => ({ ...rules, combat: { ...rules.combat,
  minimumHit: 1, maximumHit: 1, minimumCritical: 0, maximumCritical: 0, maximumDurationMs: 4000 } });
const rulesOf = (mode: Mode) => mode === 'duel' ? RULES_V1 : RULES_V2;
function participant(mode: Mode, id: string, patch: Partial<FighterSnapshot> = {}, extra: Partial<BattleParticipant> = {}): BattleParticipant {
  return { id, gladiatorId: null, name: id, snapshot: {
    rulesVersion: rulesOf(mode).version, classId: null, stance: 'balanced',
    attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
    maxHealth: 134, armor: 0, weaponDamage: 1, baseDamage: 1, attackIntervalMs: 1000,
    efficiency: 1, equipmentSilhouettes: [], ...patch,
  }, ...extra };
}
function run(mode: Mode, fighters: [BattleParticipant, BattleParticipant], rules: Rules = certain(rulesOf(mode)), seed = 'health-potion') {
  if (mode === 'duel') return simulateBattle({ battleId: 'potion-duel', rulesVersion: rules.version, rules, fighters }, seed);
  return simulateSkirmish({ battleId: 'potion-party', rulesVersion: rules.version, rules,
    units: fighters.map((fighter, i) => ({ ...fighter, side: i as 0 | 1, role: i === 0 ? 'gladiator' : 'monster', seat: i === 0 ? 0 : null })) }, seed);
}
const drinks = (log: BattleLog | PartyBattleLog) => log.events.filter(event => event.kind === 'potion');
const decisions = (log: BattleLog | PartyBattleLog) => log.events.filter(event => event.kind === 'attack').map(event => ({
  elapsedMs: event.elapsedMs, attackerId: event.attackerId, defenderId: event.defenderId,
  hit: event.hit, critical: event.critical, damage: event.damage, defend: event.defend, evade: event.evade,
}));

it('drinks once when a hit takes health below the share, healing 40% of maximum, capped at the maximum (health potion)', () => {
  expect(potions.potionFor(134, 60, 0.4)).toEqual({ belowPercent: 60, heal: 54 });
  expect(potions.potionFor(115, 25, 0.5)).toEqual({ belowPercent: 25, heal: 58 });
  expect(potions.potionFor(1, 40, 0)).toEqual({ belowPercent: 40, heal: 1 });
  expect(potions.potionFor(134, 0, 0.4)).toBeUndefined();
  for (const mode of modes) {
    const attacker = participant(mode, 'attacker', { maxHealth: 1000, baseDamage: 54 });
    const drinker = participant(mode, 'drinker', { attackIntervalMs: 6000 }, { potion: potions.potionFor(134, 60, 0.4) });
    const log = run(mode, [attacker, drinker]);
    expect(drinks(log)).toEqual([{ kind: 'potion', sequence: 1, elapsedMs: 1000, drinkerId: 'drinker',
      belowPercent: 60, healthBefore: 80, healthAfter: 134 }]);
    expect(log.events[0]).toMatchObject({ kind: 'attack', sequence: 0, elapsedMs: 1000, defenderId: 'drinker', healthAfter: 80 });
    expect(log.events[2]).toMatchObject({ kind: 'attack', healthBefore: 134, healthAfter: 80 });
    expect(log.participants.every(p => !Object.hasOwn(p, 'potion') && !Object.hasOwn(p, 'heal'))).toBe(true);
    // A valid heal as large as the maximum still cannot overfill the target.
    const capped = run(mode, [participant(mode, 'attacker', { maxHealth: 1000 }),
      participant(mode, 'drinker', { attackIntervalMs: 6000 }, { startingHealth: 50, potion: { belowPercent: 60, heal: 134 } })]);
    expect(drinks(capped)[0]).toMatchObject({ healthBefore: 49, healthAfter: 134 });
  }
});

it('never drinks at 0, exactly at the share, or twice in a fight (health potion)', () => {
  for (const mode of modes) {
    const target = participant(mode, 'drinker', { maxHealth: 100, attackIntervalMs: 6000 }, { potion: { belowPercent: 60, heal: 40 } });
    const lethal = run(mode, [participant(mode, 'attacker', { maxHealth: 1000, baseDamage: 100 }), target]);
    expect(drinks(lethal)).toEqual([]);
    expect(lethal.finalHp[1]).toBe(0);
    const rules = certain(rulesOf(mode));
    const attacker = participant(mode, 'attacker', { maxHealth: 1000, baseDamage: 40 });
    const atShare = run(mode, [attacker, target], { ...rules, combat: { ...rules.combat, maximumDurationMs: 1000 } });
    expect(atShare.finalHp[1]).toBe(60);
    expect(drinks(atShare)).toEqual([]);
    const crossedAgain = run(mode, [attacker, target]);
    expect(drinks(crossedAgain)).toEqual([{ kind: 'potion', sequence: 2, elapsedMs: 2000, drinkerId: 'drinker',
      belowPercent: 60, healthBefore: 20, healthAfter: 60 }]);
    expect(crossedAgain.events[3]).toMatchObject({ kind: 'attack', healthBefore: 60, healthAfter: 20 });
    for (const [belowPercent, damage, after] of [[25, 76, 24], [40, 61, 39], [60, 41, 59]] as const) {
      const log = run(mode, [participant(mode, 'attacker', { maxHealth: 1000, baseDamage: damage }),
        { ...target, potion: { belowPercent, heal: 40 } }], { ...rules, combat: { ...rules.combat, maximumDurationMs: 1000 } });
      expect(drinks(log)[0]).toMatchObject({ belowPercent, healthBefore: after, healthAfter: after + 40 });
    }
  }
});

it('drinks inside a simultaneous group in event order, and heals past a lower starting health but never past the maximum (health potion)', () => {
  const potion = { belowPercent: 60 as const, heal: 54 };
  const log = run('duel', [participant('duel', 'attacker', { maxHealth: 1000 }),
    participant('duel', 'drinker', {}, { startingHealth: 50, potion })]);
  expect(log.events.slice(0, 3).map(event => event.kind)).toEqual(['attack', 'potion', 'attack']);
  expect(drinks(log)[0]).toEqual({ kind: 'potion', sequence: 1, elapsedMs: 1000, drinkerId: 'drinker',
    belowPercent: 60, healthBefore: 49, healthAfter: 103 });
  const rules = certain(RULES_V2);
  const fight: SkirmishInput = { battleId: 'simultaneous-party', rulesVersion: 'v2', rules, units: [
    { ...participant('party', 'drinker', {}, { startingHealth: 50, potion }), side: 0, role: 'gladiator', seat: 0 },
    { ...participant('party', 'first', { maxHealth: 1000 }), side: 1, role: 'monster', seat: null },
    { ...participant('party', 'second', { maxHealth: 1000 }), side: 1, role: 'monster', seat: null },
  ] };
  const before = JSON.stringify(fight);
  const party = simulateSkirmish(fight, 'simultaneous');
  expect(party.events.slice(0, 4).map(event => event.kind)).toEqual(['attack', 'attack', 'potion', 'attack']);
  expect(drinks(party)).toEqual([{ kind: 'potion', sequence: 2, elapsedMs: 1000, drinkerId: 'drinker',
    belowPercent: 60, healthBefore: 49, healthAfter: 103 }]);
  expect(party.events[3]).toMatchObject({ kind: 'attack', defenderId: 'drinker', healthBefore: 103, healthAfter: 102 });
  for (const result of [log, party]) result.finalHp.forEach((hp, i) => expect(hp).toBeLessThanOrEqual(result.participants[i].maxHealth));
  expect(party.finalHp[0]).toBeGreaterThan(50);
  expect(JSON.stringify(fight)).toBe(before);
});

it('gives the same log for the same input and seed, and logs without potions equal the golden logs byte for byte (health potion)', () => {
  expect(golden.battles).toHaveLength(3);
  expect(golden.skirmishes).toHaveLength(2);
  for (const fixture of golden.battles) {
    expect(fixture.cases).toHaveLength(8);
    const input = { ...fixture.input, rules: fixture.input.rulesVersion === 'v1' ? RULES_V1 : RULES_V2 } as unknown as BattleInput;
    for (const { seed, log } of fixture.cases) expect(JSON.stringify(simulateBattle(input, seed))).toBe(JSON.stringify(log));
  }
  for (const fixture of golden.skirmishes) {
    expect(fixture.cases).toHaveLength(4);
    const input = { ...fixture.input, rules: RULES_V2 } as unknown as SkirmishInput;
    for (const { seed, log } of fixture.cases) expect(JSON.stringify(simulateSkirmish(input, seed))).toBe(JSON.stringify(log));
  }
  for (const mode of modes) {
    const rules = { ...rulesOf(mode), combat: { ...rulesOf(mode).combat, maximumDurationMs: 4000 } };
    const attacker = participant(mode, 'attacker', { maxHealth: 1000 });
    const drinker = participant(mode, 'drinker', {}, { startingHealth: 50 });
    const fighters: [BattleParticipant, BattleParticipant] = [attacker, { ...drinker, potion: { belowPercent: 60, heal: 54 } }];
    for (let i = 0; i < 8; i++) {
      const seed = `potion-random-stream-${i}`;
      const withPotion = run(mode, fighters, rules, seed);
      expect(JSON.stringify(withPotion)).toBe(JSON.stringify(run(mode, structuredClone(fighters), rules, seed)));
      expect(drinks(withPotion)).toHaveLength(1);
      // The short fight survives with or without healing: every scheduled random decision must be identical.
      expect(decisions(withPotion)).toEqual(decisions(run(mode, [attacker, drinker], rules, seed)));
    }
  }
});

it('refuses another share, a heal of 0 or above the maximum (health potion)', () => {
  const valid = { belowPercent: 40, heal: 54 };
  const invalid = [null, 'potion', [], {}, ...[0, 50, 100, 25.5, '40', undefined].map(belowPercent => ({ ...valid, belowPercent })),
    ...[0, -1, 135, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, '54', undefined].map(heal => ({ ...valid, heal }))];
  for (const mode of modes) for (const potion of invalid) {
    const target = participant(mode, 'drinker', {}, { potion: potion as never });
    expect(() => run(mode, [participant(mode, 'attacker'), target]), JSON.stringify(potion)).toThrow(RangeError);
  }
});
