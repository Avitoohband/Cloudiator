import { describe, expect, it } from 'vitest';
import { planDungeonRun } from '../../supabase/functions/_shared/domain/dungeon.ts';
import { PVE_DUNGEONS } from '../../supabase/functions/_shared/domain/catalog-v2.ts';
import { RULES_V4 } from '../../supabase/functions/_shared/domain/rules-v4.ts';
import { upperDungeons } from '../../scripts/balance/roles-merge-cases.ts';
import { upperDungeonReferences } from '../../scripts/balance/class-coverage-party.ts';

describe('upper dungeon boss pressure', () => {
  const fixtures = upperDungeons().filter(cell => cell.reference && cell.label.startsWith('siltgate-cistern-'));
  const caseFor = (mode: 'standard' | 'challenge', humans: number) =>
    fixtures.find(cell => cell.label === `siltgate-cistern-${mode}-${humans}-none`)!;
  const seed = 'upper-boss-pressure-proof';

  it('reuses the original immutable bow roll for reference replay and keeps refreshed gear separately measurable', () => {
    const source = (rolls: 'historical' | 'refreshed') => upperDungeonReferences(rolls)
      .find(cell => cell.id === 'dungeon-reference-siltgate-cistern-standard-3-none')!.input.seats
      .flatMap(seat => seat.kind === 'human' && seat.level === 17 ? [seat.build.equipment.weapon?.stats.damage] : []);
    expect(source('historical')).toEqual([20, 20, 15]);
    expect(source('refreshed')).toEqual([20, 20, 20]);
  });

  it.each(upperDungeons().filter(cell => cell.reference).map(cell => [cell.label, cell] as const))(
    'retains the normal boss damage, timing and room recovery for %s', (_label, cell) => {
      const dungeon = PVE_DUNGEONS[cell.enabled.dungeonId as keyof typeof PVE_DUNGEONS];
      const challenge = cell.enabled.dungeonMode === 'challenge';
      const plan = planDungeonRun(cell.enabled, seed, RULES_V4);
      expect(plan.boss?.damage).toBe(challenge ? dungeon.challengeDamage : dungeon.major.damage);
      const boss = plan.fights.find(fight => fight.kind === 'major');
      expect(boss?.log.participants.find(unit => unit.role === 'major')?.attackIntervalMs).toBe(dungeon.major.intervalMs);
      const recovery = challenge ? .175 : RULES_V4.dungeon.recovery;
      let injuredSurvivors = 0;
      for (let i = 1; i < plan.fights.length; i++) {
        const current = plan.fights[i].log;
        const prior = plan.fights[i - 1].log;
        for (const unit of current.participants.filter(participant => participant.side === 0)) {
          const priorHp = prior.finalHp[prior.participants.findIndex(participant => participant.id === unit.id)];
          if (priorHp < unit.maxHealth) injuredSurvivors++;
          expect(unit.initialHealth).toBe(Math.min(unit.maxHealth, priorHp + Math.floor(recovery * unit.maxHealth)));
        }
      }
      expect(injuredSurvivors).toBeGreaterThan(0);
    },
  );

  it('preserves unstamped standard and challenge damage and default targeting bytes', () => {
    for (const fixture of [caseFor('standard', 2), caseFor('challenge', 2)]) {
      const input = fixture.legacy;
      const defaultTarget = {
        ...input, dungeonTargetingVersion: 1 as const,
        seats: input.seats.map(seat => seat.kind === 'human' ? { ...seat, targetPriority: 'lowest-health' as const } : seat),
      };
      const legacy = planDungeonRun(input, seed, RULES_V4);

      expect(legacy.boss?.damage).toBe(35);
      expect(JSON.stringify(planDungeonRun(defaultTarget, seed, RULES_V4))).toBe(JSON.stringify(legacy));
    }
  });
});
