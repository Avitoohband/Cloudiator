import { describe, expect, it } from 'vitest';
import { drankBeforeText, drankFirstLine } from '../../src/features/schedule/stamina-text';

// 2.0.3 Potions place (spec 2026-12-11, "Results"): the owner's line for an activity before which the switch drank stamina potions.
describe('the drink before an activity', () => {
  it('names the gladiator, how many, the activity and the stamina, in Results', () => {
    expect(drankBeforeText('Aster', 'expedition', 1)).toBe('Aster drank a stamina potion before the Expedition: +30 stamina.');
    expect(drankBeforeText('Aster', 'arena', 2)).toBe('Aster drank 2 stamina potions before the Arena: +60 stamina.');
    expect(drankBeforeText('Aster', 'training', 1)).toBe('Aster drank a stamina potion before Training: +30 stamina.');
    expect(drankBeforeText('Aster', 'dungeon', 1)).toBe('Aster drank a stamina potion before the Dungeon: +30 stamina.');
    expect(drankBeforeText('Aster', 'deep', 1)).toBe('Aster drank a stamina potion before the Deep: +30 stamina.');
    expect(drankBeforeText('Aster', 'tournament', 1)).toBe('Aster drank a stamina potion before the tournament: +30 stamina.');
  });

  it('is a line of its own among the rewards in Notifications', () => {
    expect(drankFirstLine(1)).toBe('Drank a stamina potion first: +30 stamina');
    expect(drankFirstLine(2)).toBe('Drank 2 stamina potions first: +60 stamina');
  });
});
