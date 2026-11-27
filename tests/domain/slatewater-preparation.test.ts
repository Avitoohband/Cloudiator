import { expect, it } from 'vitest';
import { makeCases, measureCell } from '../../scripts/balance/class-coverage.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';

const cases = makeCases().filter(cell => cell.kind !== 'dungeon')
  .filter(cell => cell.key === 'slatewater-ford' && cell.cohort === 'entry');

it.each(['none', 'summoner', 'ranger'] as const)('supports a prepared level-15 Slatewater Duelist as %s', role => {
  const cell = cases.find(candidate => candidate.classId === 'duelist' && candidate.roleId === role)!;
  const input = { ...cell.input, healthPotion: { count: 2, belowPercent: 40 } } as const;
  const result = measureCell({ ...cell, input }, 512, 'class-normal:2026-11-27:slate-held');
  expect(result.rate).toBeGreaterThanOrEqual(.65);
  expect(result.timeouts).toBe(0);
});

it('keeps the unstamped first fight on the original Slatewater recipe', () => {
  const cell = cases.find(candidate => candidate.classId === 'guardian' && candidate.roleId === 'tank')!;
  const seed = 'slatewater-normal-recipe';
  const original = planExpedition({ ...cell.input, pve: undefined }, seed, RULES_V4);
  const tuned = planExpedition(cell.input, seed, RULES_V4);
  const first = (plan: typeof original) => {
    const { maxHealth, armor, weaponDamage, attackIntervalMs } = plan.encounters[0].battleLog.participants[1];
    return { maxHealth, armor, weaponDamage, attackIntervalMs };
  };
  expect(first(original)).toEqual({ maxHealth: 194, armor: 4, weaponDamage: 31, attackIntervalMs: 1200 });
  expect(first(tuned)).toEqual({ maxHealth: 79, armor: 28, weaponDamage: 31, attackIntervalMs: 1200 });
  expect(original.encounters[1].battleLog.participants[1].attributes.agility).toBe(14);
  expect(tuned.encounters[1].battleLog.participants[1].attributes.agility).toBe(134);
});
