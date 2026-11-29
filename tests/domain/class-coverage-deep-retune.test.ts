import { expect, it } from 'vitest';
import { coverageBuild } from '../../scripts/balance/class-coverage-builds.ts';
import { planExpedition } from '../../supabase/functions/_shared/domain/expedition.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import type { ActivitySnapshot } from '../../supabase/functions/_shared/domain/types.ts';

const { build, derived } = coverageBuild(30, 'guardian', 'tank', {
  maxTier: 30, weaponUpgrade: 1, uncommonSlots: ['weapon', 'body'],
}, 'deep-tank');

it.each([
  [15, 28], [20, 35], [25, 42], [30, 49],
] as const)('keeps normal boss damage at depth %i with and without a PvE profile', (depth, originalDamage) => {
  const input = {
    activityId: 'deep-pressure', gladiatorId: 'deep-tank', slotIndex: 1, cutoffMs: 0, rulesVersion: 'v4',
    choice: { kind: 'deep', depth }, scheduleVersion: 1, build, derived, trainingPoints: 0, trainingAllowed: true,
    costs: { training: 0, arena: 0, tournament: 0, rest: 0, expedition: 30, deep: 45 },
    starting: { stamina: { current: derived.maxStamina, maximum: derived.maxStamina }, level: 30, xp: 0, earnedPoints: 130,
      unspentPoints: 0, league: 'bronze', rating: 1000, peakStrength: 0, tournamentOptIn: false },
    healthPotion: { count: 2, belowPercent: 40 },
  } satisfies ActivitySnapshot;
  const seed = `deep-pressure-depth-${depth}`;
  const original = planExpedition(input, seed, RULES_V4);
  const retuned = planExpedition({ ...input, pve: { version: 'pve-v1', role: null } }, seed, RULES_V4);
  const weaponDamage = (plan: typeof original) => plan.encounters.map(fight => fight.battleLog.participants[1].weaponDamage);
  expect(weaponDamage(original)[3]).toBe(originalDamage);
  expect(weaponDamage(retuned)).toEqual(weaponDamage(original));
  const final = retuned.encounters[3].battleLog;
  for (const event of final.events) {
    if (event.kind === 'attack' && event.defenderId === input.gladiatorId) {
      expect(event.damage).toBeLessThanOrEqual(Math.floor(final.participants[0].maxHealth * .30));
    }
  }
});
