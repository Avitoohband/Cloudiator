import { describe, expect, it } from 'vitest';
import { ownerFixture } from '../fixtures/domain';
import { autoStateLine, healthHelp, healthShareCommand, healthShareToTurnOn, switchRefusal } from '../../src/features/character/potions-section';
import { COSMETICS_SECTION, GLADIATOR_SECTIONS, PLAN_SECTION } from '../../src/features/character/CharacterPanel';

// 2.0.3 Potions place (approved mockup 2026-12-11): My gladiator's own Potions section, after Level and stamina.
describe('the section', () => {
  it('is the third of eight, and Plan a build and Cosmetics are found by their ids (2.0.4 part 3)', () => {
    expect(GLADIATOR_SECTIONS.map(section => section.name)).toEqual(['Overview', 'Level and stamina', 'Potions', 'Attributes and stats', 'Worn equipment', 'Cosmetics',
      'Plan a build', 'History']);
    expect(GLADIATOR_SECTIONS[PLAN_SECTION].id).toBe('build');
    expect(GLADIATOR_SECTIONS[COSMETICS_SECTION].id).toBe('cosmetics');
  });
});

describe('the switch\'s state line', () => {
  const next = { phase: 'afternoon' as const, kind: 'expedition' as const };
  it('says the next activity drinks first, or that the switch watches for one', () => {
    expect(autoStateLine({ units: 4, drunkToday: 0, next: { ...next, verdict: { kind: 'potion', needs: 30, has: 12, potions: 1, after: 12 } }, nextGameDay: '10:00 PM' }))
      .toEqual({ tone: 'ok', text: 'On. Your next Expedition (afternoon) needs 30 and your gladiator will have 12: it drinks one first.' });
    expect(autoStateLine({ units: 4, drunkToday: 0, next: { ...next, verdict: { kind: 'potion', needs: 50, has: 12, potions: 2, after: 22 } }, nextGameDay: '10:00 PM' }).text)
      .toBe('On. Your next Expedition (afternoon) needs 50 and your gladiator will have 12: it drinks two first.');
    expect(autoStateLine({ units: 4, drunkToday: 1, next: { ...next, verdict: { kind: 'runs', after: 40 } }, nextGameDay: '10:00 PM' }))
      .toEqual({ tone: 'ok', text: 'On. When an activity needs more stamina than your gladiator has, it drinks one first.' });
    expect(autoStateLine({ units: 4, drunkToday: 0, next: null, nextGameDay: '' }).tone).toBe('ok');
  });
  it('says why none can be drunk: none held, or the game day\'s two drunk', () => {
    expect(autoStateLine({ units: 0, drunkToday: 0, next: null, nextGameDay: '10:00 PM' }))
      .toEqual({ tone: 'warn', text: 'You have no stamina potion, so your gladiator rests instead. Buy them from the Healer.' });
    expect(autoStateLine({ units: 3, drunkToday: 2, next: null, nextGameDay: '10:00 PM' }))
      .toEqual({ tone: 'warn', text: '2 of 2 drunk this game day: your gladiator rests instead until the next game day, at 10:00 PM.' });
    expect(autoStateLine({ units: 3, drunkToday: 2, next: null, nextGameDay: '' }).text)
      .toBe('2 of 2 drunk this game day: your gladiator rests instead until the next game day.');
  });
});

describe('the switch\'s refusals', () => {
  it('keeps the setting and says why, as the tournament opt-in does', () => {
    expect(switchRefusal('daily-limit')).toBe('Too many changes today. Try again tomorrow.');
    expect(switchRefusal('processing')).toBe('The world is processing the latest results. Your setting is unchanged; retry shortly.');
    expect(switchRefusal('unavailable')).toBe('This change could not be confirmed. Your setting is unchanged; retry to confirm the same request.');
  });
});

describe('the health potion setting', () => {
  it('explains the share and where else it is set', () => {
    expect(healthHelp(40)).toBe('Your gladiator drinks one by itself when its health falls below 40%. The same setting as the battle plan in Worn equipment › Plan a build; a change there shows here too.');
    expect(healthHelp(0)).toBe('Your gladiator never drinks one in a fight. The same setting as the battle plan in Worn equipment › Plan a build; a change there shows here too.');
  });

  it('queues the battle plan it starts from (the pending one, else the current one) with only the share changed', () => {
    const current = ownerFixture.currentBuild;
    const command = healthShareCommand(ownerFixture, 60, 'op-1');
    expect(command).toEqual({ kind: 'queue-build', operationId: 'op-1', expectedVersion: ownerFixture.buildVersion, classId: current.classId,
      stance: current.stance, allocation: current.allocations, equipment: current.equipment, healthPotionBelow: 60 });
    const pending = { ...current, stance: 'offensive' as const, healthPotionBelow: 25 as const };
    const owner = { ...ownerFixture, pendingBuild: { build: pending, effectiveSlotIndex: 9, reservedMoney: 0, reservedItemIds: [], operationId: 'p' } };
    expect(healthShareCommand(owner, 0, 'op-2')).toMatchObject({ stance: 'offensive', healthPotionBelow: 0, expectedVersion: ownerFixture.buildVersion });
    // With dungeon targeting, the plan's target priority goes with it unchanged.
    const targeting = { ...ownerFixture, dungeonTargetingAvailable: true as const, currentBuild: { ...current, targetPriority: 'hardest-hitter' as const } };
    expect(healthShareCommand(targeting, 25, 'op-3')).toMatchObject({ targetPriority: 'hardest-hitter', healthPotionBelow: 25 });
  });
});

describe('the share the health switch sends when it is turned on', () => {
  it('is the plan\'s own share when it is not zero, else the last one chosen here, else 40', () => {
    expect(healthShareToTurnOn(25, 60)).toBe(25);
    expect(healthShareToTurnOn(0, 60)).toBe(60);
    expect(healthShareToTurnOn(0, 0)).toBe(40);
    expect(healthShareToTurnOn(0, null)).toBe(40);
  });
});
