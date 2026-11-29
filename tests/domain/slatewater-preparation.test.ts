import { expect, it } from 'vitest';
import { makeCases, measureCell } from '../../scripts/balance/class-coverage.ts';
import { slatewaterStarterCandidates, withSlatewaterStarterArmor } from '../../scripts/balance/class-coverage-builds.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';

const cases = makeCases().filter(cell => cell.kind !== 'dungeon')
  .filter(cell => cell.key === 'slatewater-ford' && cell.cohort === 'entry');
const starter = { head: 10, body: 5, feet: 0 } as const;

it.each(['none', 'summoner', 'ranger'] as const)('supports a prepared level-15 Slatewater Duelist as %s', role => {
  const cell = cases.find(candidate => candidate.classId === 'duelist' && candidate.roleId === role)!;
  const input = { ...withSlatewaterStarterArmor(cell.input, starter), healthPotion: { count: 2, belowPercent: 40 } } as const;
  const build = input.pve?.build ?? input.build;
  expect(build.equipment.weapon?.catalogId).toBe(role === 'ranger' ? 'bow:10:common' : 'spear:10:common');
  expect(build.equipment.head?.catalogId).toBe('iron-helmet:10:common');
  expect(build.equipment.body?.catalogId).toBe('heavy-armor:5:common');
  expect(build.equipment.feet?.catalogId).toBe('light-boots:10:common');
  expect(input.derived.overload).toBe(0);
  const result = measureCell({ ...cell, input }, 512, 'slatewater-starter:2026-11-27:held');
  expect(result.rate).toBeGreaterThanOrEqual(.65);
  expect(result.timeouts).toBe(0);
});

it('uses two Gold shop pieces for 480 Gold', () => {
  expect(slatewaterStarterCandidates().find(candidate => candidate.id === '10-5-0')?.items).toEqual([
    { id: 'iron-helmet:10:common', name: 'Iron helmet', price: 240 },
    { id: 'heavy-armor:5:common', name: 'Heavy armor', price: 240 },
  ]);
});

it('uses the original profiled Slatewater recipe and keeps the unstamped recipe', () => {
  const cell = cases.find(candidate => candidate.classId === 'guardian' && candidate.roleId === 'tank')!;
  const seed = 'slatewater-normal-recipe';
  const original = planExpedition({ ...cell.input, pve: undefined }, seed, RULES_V4);
  const tuned = planExpedition(cell.input, seed, RULES_V4);
  const enemyStats = (plan: typeof original) => plan.encounters.map(encounter => {
    const { maxHealth, armor, weaponDamage, attackIntervalMs } = encounter.battleLog.participants[1];
    return { maxHealth, armor, weaponDamage, attackIntervalMs };
  });
  expect(enemyStats(original)).toEqual([
    { maxHealth: 194, armor: 4, weaponDamage: 31, attackIntervalMs: 1200 },
    { maxHealth: 215, armor: 4, weaponDamage: 34, attackIntervalMs: 1200 },
    { maxHealth: 237, armor: 4, weaponDamage: 37, attackIntervalMs: 1200 },
  ]);
  expect(enemyStats(tuned)).toEqual([
    { maxHealth: 194, armor: 4, weaponDamage: 31, attackIntervalMs: 1200 },
    { maxHealth: 224, armor: 2, weaponDamage: 34, attackIntervalMs: 1200 },
    { maxHealth: 243, armor: 2.8, weaponDamage: 37, attackIntervalMs: 1200 },
  ]);
  expect(original.encounters[1].battleLog.participants[1].attributes.agility).toBe(14);
  expect(tuned.encounters[1].battleLog.participants[1].attributes.agility).toBe(14);
});
