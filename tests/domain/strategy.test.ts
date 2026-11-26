import { describe, expect, it } from 'vitest';
import { simulateSkirmish, type SkirmishInput, type SkirmishUnit } from '@domain/party-combat.ts';
import { RULES_V3 } from '@domain/rules-v3.ts';
import type { FighterSnapshot } from '@domain/types.ts';

const attributes = { strength: 0, agility: 0, vitality: 0, endurance: 0, precision: 20 };
const unit = (id: string, side: 0 | 1, stats: Partial<FighterSnapshot> = {}, extra: Partial<SkirmishUnit> = {}): SkirmishUnit => ({
  id, name: id, gladiatorId: side === 0 ? id : null, side, role: side === 0 ? 'gladiator' : 'monster', seat: side === 0 ? 0 : null,
  snapshot: { rulesVersion: 'v3', classId: null, stance: 'balanced', attributes, maxHealth: 120, armor: 0, weaponDamage: 12,
    baseDamage: 12, attackIntervalMs: 1000, efficiency: 1, equipmentSilhouettes: [], arenaHitBonus: 0, ...stats }, ...extra,
});
const battle = (units: readonly SkirmishUnit[]): SkirmishInput => ({ battleId: 'strategy:fight', rulesVersion: 'v3', rules: RULES_V3, units });
const attacker = unit('Aster', 0);
const enemies = [unit('Raider', 1, { attackIntervalMs: 1250 }, { startingHealth: 40 }),
  unit('Raider brute', 1, { baseDamage: 20, attackIntervalMs: 1500 }),
  unit('Raider archer', 1, { attackIntervalMs: 1100 })];

const attacks = (input: SkirmishInput, seed = 'strategy:target') => simulateSkirmish(input, seed).events.filter(event => event.kind === 'attack');

describe('v3 dungeon strategy', () => {
  it.each([
    ['lowest-health', 'Raider', undefined],
    ['hardest-hitter', 'Raider brute', 'hardest-hitter'],
    ['fastest-attacker', 'Raider archer', 'fastest-attacker'],
  ] as const)('uses %s and marks at most the first unique lead', (targetPriority, defenderId, reason) => {
    const input: SkirmishInput = { ...battle([{ ...attacker, targetPriority }, ...enemies]), dungeonTargetingVersion: 1 };
    const log = attacks(input).filter(event => event.attackerId === attacker.id);
    expect(log[0].defenderId).toBe(defenderId);
    expect(log[0].targetReason).toBe(reason);
    expect(log.filter(event => Object.hasOwn(event, 'targetReason'))).toHaveLength(reason ? 1 : 0);
  });

  it('breaks threat ties by pre-group lowest health then encounter order', () => {
    const first = unit('first', 1, { baseDamage: 100, maxHealth: 150 }, { startingHealth: 10 });
    const second = unit('second', 1, { baseDamage: 100, maxHealth: 150 }, { startingHealth: 5 });
    const third = unit('third', 1, { baseDamage: 100, maxHealth: 150 }, { startingHealth: 5 });
    const fighter = { ...attacker, snapshot: { ...attacker.snapshot, baseDamage: 100 }, targetPriority: 'hardest-hitter' } as const;
    const other = { ...fighter, id: 'Varro', gladiatorId: 'Varro', seat: 1 };
    const legacy = battle([fighter, other, first, second, third]);
    const log = attacks({ ...legacy, dungeonTargetingVersion: 1 }).filter(event => event.elapsedMs === 1000);
    expect(log.slice(0, 2).map(event => event.defenderId)).toEqual(['second', 'second']);
    expect(log.slice(0, 2).every(event => !Object.hasOwn(event, 'targetReason'))).toBe(true);
  });

  it('does not emit a reason in a one-enemy fight or leak the plan onto a participant', () => {
    const input: SkirmishInput = { ...battle([{ ...attacker, targetPriority: 'hardest-hitter' }, enemies[0]]), dungeonTargetingVersion: 1 };
    const log = simulateSkirmish(input, 'single');
    expect(JSON.stringify(log)).not.toMatch(/targetPriority|dungeonTargetingVersion|targetReason/);
  });

  it('rejects unknown versions and priorities or plan fields outside the shared recipe', () => {
    const input = battle([attacker, ...enemies]);
    const forged = { ...attacker, targetPriority: 'player:id' } as unknown as SkirmishUnit;
    expect(() => simulateSkirmish({ ...input, dungeonTargetingVersion: 2 } as unknown as SkirmishInput, 'forged')).toThrow(RangeError);
    expect(() => simulateSkirmish({ ...battle([forged, ...enemies]), dungeonTargetingVersion: 1 }, 'forged')).toThrow(RangeError);
    expect(() => simulateSkirmish({ ...input, dungeonTargetingVersion: 1 }, 'missing')).toThrow(RangeError);
    expect(() => simulateSkirmish(battle([{ ...attacker, targetPriority: 'hardest-hitter' }, ...enemies]), 'unstamped')).toThrow(RangeError);
  });

  it('reproduces default v3 log bytes including potions for every seed', () => {
    for (const stance of ['balanced', 'offensive', 'defensive'] as const) {
      for (const threshold of [0, 25, 40, 60] as const) {
        const fighter = { ...attacker, snapshot: { ...attacker.snapshot, stance },
          ...(threshold ? { potion: { belowPercent: threshold, heal: 48 } } : {}) };
        const prior = battle([fighter, ...enemies]);
        const current: SkirmishInput = { ...battle([{ ...fighter, targetPriority: 'lowest-health' }, ...enemies]), dungeonTargetingVersion: 1 };
        for (let n = 0; n < 16; n++) {
          const seed = `strategy:parity:${n}`;
          expect(JSON.stringify(simulateSkirmish(current, seed))).toBe(JSON.stringify(simulateSkirmish(prior, seed)));
        }
      }
    }
  });
});
