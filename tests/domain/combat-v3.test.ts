import { describe, expect, it } from 'vitest';
import { attackHitProbability, criticalMultiplier, criticalProbability, makeFighter, roundedDamage,
  simulateBattle, validFighter } from '@domain/combat.ts';
import { copyFighter, makeFallback } from '@domain/arena.ts';
import { simulateSkirmish, type SkirmishUnit } from '@domain/party-combat.ts';
import { seededRandom } from '@domain/random.ts';
import { RULES_V2 } from '@domain/rules-v2.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import { hiredFighter, monsterFighter } from '@domain/dungeon.ts';
import { CATALOG_V1 } from '@domain/catalog-v1.ts';
import type { BattleParticipant, FighterSnapshot, Rules } from '@domain/types.ts';
import { baseFiveBuild } from '../fixtures/domain.ts';

function fighter(rules: Rules = RULES_V3, patch: Partial<FighterSnapshot> = {}): FighterSnapshot {
  return { rulesVersion: rules.version, classId: null, stance: 'balanced',
    attributes: { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 0 },
    maxHealth: 100, armor: 0, weaponDamage: 10, baseDamage: 10, attackIntervalMs: 1000, efficiency: 1,
    equipmentSilhouettes: [], ...(rules.version === 'v3' ? { arenaHitBonus: 0 } : {}), ...patch };
}
const participant = (id: string, snapshot: FighterSnapshot): BattleParticipant => ({ id, name: id, gladiatorId: null, snapshot });
const units = (a: FighterSnapshot, b: FighterSnapshot): SkirmishUnit[] => [
  { ...participant('a', a), side: 0, seat: 0, role: 'gladiator' },
  { ...participant('b', b), side: 1, seat: null, role: 'monster' },
];

describe('v3 combat', () => {
  it('v3 critical chance and damage follow Precision', () => {
    for (const [precision, chance, multiplier] of [[0, .02, 1.5], [7, .0305, 1.57], [11, .0365, 1.61],
      [15, .0425, 1.65], [50, .095, 2], [60, .11, 2], [200, .2, 2]]) {
      expect(criticalProbability(precision, RULES_V3)).toBeCloseTo(chance, 14);
      expect(criticalMultiplier(precision, RULES_V3)).toBe(multiplier);
    }
    const attacker = fighter(RULES_V3, { baseDamage: 10.3, efficiency: .85,
      attributes: { ...fighter().attributes, precision: 11 } });
    expect(roundedDamage(attacker, fighter(RULES_V3, { armor: 7.5 }), RULES_V3, true)).toBe(12);
  });

  it('v2 keeps 1.5x and its chance', () => {
    for (const precision of [0, 7, 11, 15, 50, 200]) {
      expect(criticalProbability(precision, RULES_V2)).toBe(Math.min(.4, .05 + .003 * precision));
      expect(criticalMultiplier(precision, RULES_V2)).toBe(1.5);
    }
  });

  it('adds the accuracy bonus before the clamp', () => {
    const a = fighter(), b = fighter();
    expect(attackHitProbability({ ...a, arenaHitBonus: .0125 }, b, RULES_V3))
      .toBeCloseTo(attackHitProbability(a, b, RULES_V3) + .0125, 14);
    expect(attackHitProbability({ ...a, attributes: { ...a.attributes, precision: 100 }, arenaHitBonus: .05 }, b, RULES_V3)).toBe(.95);
  });

  it('uses the accuracy field in both engines', () => {
    const seed = Array.from({ length: 1000 }, (_, i) => `accuracy-${i}`)
      .find(seed => { const n = seededRandom(seed)(); return n >= .7 && n < .75; })!;
    expect(seed).toBeDefined();
    for (const bonus of [0, .05]) {
      const a = fighter(RULES_V3, { arenaHitBonus: bonus }), b = fighter();
      const duel = simulateBattle({ battleId: 'accuracy', rulesVersion: 'v3', rules: RULES_V3,
        fighters: [participant('a', a), participant('b', b)] }, seed);
      const party = simulateSkirmish({ battleId: 'accuracy', rulesVersion: 'v3', rules: RULES_V3, units: units(a, b) }, seed);
      for (const log of [duel, party]) {
        const first = log.events.find(e => e.kind === 'attack')!;
        expect(first.hit).toBe(bonus > 0);
      }
    }
  });

  it('validates arenaHitBonus by version in both engines', () => {
    const { arenaHitBonus: _bonus, ...missing } = fighter();
    const invalid = [missing, ...[-.01, .06, NaN, Infinity, undefined].map(arenaHitBonus => ({ ...fighter(), arenaHitBonus })),
      { ...fighter(RULES_V2), arenaHitBonus: 0 }, { ...fighter(RULES_V2), arenaHitBonus: undefined }];
    for (const a of invalid) {
      const rules = a.rulesVersion === 'v3' ? RULES_V3 : RULES_V2;
      expect(validFighter(a, rules)).toBe(false);
      expect(() => simulateBattle({ battleId: 'bad', rulesVersion: rules.version, rules,
        fighters: [participant('a', a), participant('b', fighter(rules))] }, 'bad')).toThrow('snapshot');
      expect(() => simulateSkirmish({ battleId: 'bad', rulesVersion: rules.version, rules,
        units: units(a, fighter(rules)) }, 'bad')).toThrow('snapshot');
    }
    for (const arenaHitBonus of [0, .05]) expect(validFighter(fighter(RULES_V3, { arenaHitBonus }), RULES_V3)).toBe(true);
    expect(validFighter(fighter(RULES_V2), RULES_V2)).toBe(true);
  });

  it('reveals arenaHitBonus only in v3 logs and preserves it in copies/fallbacks', () => {
    for (const rules of [RULES_V2, RULES_V3]) {
      const a = fighter(rules), b = fighter(rules);
      const duel = simulateBattle({ battleId: 'shape', rulesVersion: rules.version, rules,
        fighters: [participant('a', a), participant('b', b)] }, 'shape');
      const party = simulateSkirmish({ battleId: 'shape', rulesVersion: rules.version, rules, units: units(a, b) }, 'shape');
      for (const p of [...duel.participants, ...party.participants, copyFighter(a), makeFallback(a)]) {
        expect(Object.hasOwn(p, 'arenaHitBonus')).toBe(rules.version === 'v3');
      }
    }
    const a = fighter(RULES_V3, { arenaHitBonus: .0125 });
    expect(copyFighter(a).arenaHitBonus).toBe(.0125);
    expect(makeFallback(a).arenaHitBonus).toBe(.0125);
  });

  it('sets zero accuracy on v3 PvE builders', () => {
    expect(makeFighter({ ...baseFiveBuild, rulesVersion: 'v3' }, 'expedition', RULES_V3).arenaHitBonus).toBe(0);
    for (const dungeon of Object.values(CATALOG_V1.dungeons)) {
      expect(monsterFighter(dungeon.major, RULES_V3).arenaHitBonus).toBe(0);
      expect(hiredFighter(dungeon, 'guard', RULES_V3).arenaHitBonus).toBe(0);
    }
  });
});
