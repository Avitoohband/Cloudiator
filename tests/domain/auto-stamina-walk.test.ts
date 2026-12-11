import { describe, expect, it } from 'vitest';
import type { Schedule } from '@contracts/commands';
import type { OwnerState } from '@contracts/reads';
import { autoPotionsOf, partVerdicts, type ActivityCosts } from '../../src/features/schedule/rest-stamina';
import { nextSlotNotice, slotMark } from '../../src/features/schedule/stamina-text';
import { RULES_V2 } from '@domain/rules-v2';

// 2.0.3 Potions place: with the switch on, the cutoff drinks the fewest stamina potions (1, else 2) that let a part run that would rest
// for stamina, within the game day's 2 and the potions held (SQL68). The Schedule's walk says so. Written apart from the code: a slot is
// 80 minutes, slot n is phase n mod 3 (0 morning); slot 373248 is a morning, and a game day is a morning, afternoon and evening.
const SLOT = 4_800_000;
const MORNING_SLOT = 373_248, EVENING_SLOT = MORNING_SLOT + 2;
const morning = MORNING_SLOT * SLOT + 25 * 60_000;
const evening = EVENING_SLOT * SLOT + 25 * 60_000;
const BASE: ActivityCosts = { training: 20, expedition: 30, arena: 25, tournament: 25, rest: 0 };
const day: Schedule = { morning: { kind: 'training' }, afternoon: { kind: 'expedition', expeditionId: 'woodland' }, evening: { kind: 'rest' } };

type Owner = Pick<OwnerState, 'stamina' | 'currentActivity' | 'pendingBuild' | 'processedSlotIndex'>;
function owner(stamina: number, slot = MORNING_SLOT): Owner {
  return { stamina: { current: stamina, maximum: 104 }, pendingBuild: null, processedSlotIndex: slot,
    currentActivity: { id: '9fce3cd5-e831-4a66-8ca1-16b4576b1499', kind: 'training', status: 'active', startsAtMs: slot * SLOT, endsAtMs: (slot + 1) * SLOT, label: 'Running' } };
}
const potions = (units: number, drunkToday = 0) => ({ auto: true, units, drunkToday });

describe('the walk with the switch on', () => {
  it('drinks one potion for a part that would rest for stamina, and says what it will have after', () => {
    expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: BASE, potions: potions(3) })).toEqual({
      afternoon: { kind: 'potion', needs: 30, has: 12, potions: 1, after: 12 }, evening: { kind: 'runs', after: 104 }, morning: { kind: 'runs', after: 84 } });
  });

  it('drinks two when one is not enough, and never for a part whose cost is above the maximum', () => {
    const costly = { ...BASE, expedition: 50 };
    expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: costly, potions: potions(3) }).afternoon)
      .toEqual({ kind: 'potion', needs: 50, has: 12, potions: 2, after: 22 });
    expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: { ...BASE, expedition: 105 }, potions: potions(3) }).afternoon)
      .toEqual({ kind: 'stamina', needs: 105, has: 12 });
  });

  it('says why none is drunk: no potion held, or the game day\'s two already drunk', () => {
    expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: BASE, potions: potions(0) }).afternoon)
      .toEqual({ kind: 'stamina', needs: 30, has: 12, reason: 'no-potion' });
    expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: BASE, potions: potions(5, 2) }).afternoon)
      .toEqual({ kind: 'stamina', needs: 30, has: 12, reason: 'daily-limit' });
    // One left today but two needed: none is drunk, and neither reason is true.
    expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: { ...BASE, expedition: 50 }, potions: potions(5, 1) }).afternoon)
      .toEqual({ kind: 'stamina', needs: 50, has: 12 });
  });

  it('spends the potions it drinks, and a new game day starts its count again', () => {
    const arenaEvening: Schedule = { ...day, evening: { kind: 'arena' } };
    // The afternoon drinks the only potion (0 → 30 → 0); the evening's Arena then has none to drink.
    expect(partVerdicts({ nowMs: morning, owner: owner(0), day: arenaEvening, costs: BASE, potions: potions(1) })).toMatchObject({
      afternoon: { kind: 'potion', potions: 1, after: 0 }, evening: { kind: 'stamina', needs: 25, has: 0, reason: 'no-potion' } });
    // Two drunk this evening's game day; the next morning is a new game day, so it may drink again.
    const expeditionMorning: Schedule = { morning: { kind: 'expedition', expeditionId: 'woodland' }, afternoon: { kind: 'rest' }, evening: { kind: 'rest' } };
    expect(partVerdicts({ nowMs: evening, owner: owner(12, EVENING_SLOT), day: expeditionMorning, costs: BASE, potions: potions(1, 2) }).morning)
      .toEqual({ kind: 'potion', needs: 30, has: 12, potions: 1, after: 12 });
  });

  it('is the walk of today with the switch off or unknown: no drink and no reason', () => {
    for (const off of [undefined, { auto: false, units: 3, drunkToday: 0 }]) {
      expect(partVerdicts({ nowMs: morning, owner: owner(12), day, costs: BASE, potions: off }).afternoon).toEqual({ kind: 'stamina', needs: 30, has: 12 });
    }
  });
});

describe('the switch as the owner read gives it', () => {
  const stack = (id: string, quantity: number, reservation: unknown = null) => ({ id, catalogId: 'stamina-potion', quantity, reservation });
  const base = { autoStaminaPotions: true, staminaPotions: { drunkToday: 1, nextGameDayAtMs: 14_400_000 }, pendingBuild: null,
    inventory: [stack('a', 3), stack('b', 2), stack('c', 4, { kind: 'listing', referenceId: 'x' }), { id: 'd', catalogId: 'health-potion', quantity: 5, reservation: null }] };
  it('counts the stamina potions free to drink (not listed, not in a pending build) and the day\'s drunk', () => {
    expect(autoPotionsOf(base as never)).toEqual({ auto: true, units: 5, drunkToday: 1 });
    const pending = { ...base, pendingBuild: { reservedItemIds: ['b'] } };
    expect(autoPotionsOf(pending as never)).toEqual({ auto: true, units: 3, drunkToday: 1 });
  });
  it('is off with the switch off, or without the day\'s count (an older server)', () => {
    expect(autoPotionsOf({ ...base, autoStaminaPotions: false } as never)).toBeUndefined();
    expect(autoPotionsOf({ ...base, staminaPotions: undefined } as never)).toBeUndefined();
  });
});

describe('the words', () => {
  const expedition = day.afternoon;
  it('marks a part that will drink quietly, with the stamina after it', () => {
    expect(slotMark({ kind: 'potion', needs: 30, has: 12, potions: 1, after: 12 }, expedition, RULES_V2)).toEqual({ tone: 'quiet',
      text: '🧪 A stamina potion will be drunk first: needs 30, will have 12 (42 after it).', hint: 'Stamina after: 12' });
    expect(slotMark({ kind: 'potion', needs: 50, has: 12, potions: 2, after: 22 }, expedition, RULES_V2)).toEqual({ tone: 'quiet',
      text: '🧪 2 stamina potions will be drunk first: needs 50, will have 12 (72 after them).', hint: 'Stamina after: 22' });
  });

  it('starts the warning\'s hint with the reason none can be drunk', () => {
    expect(slotMark({ kind: 'stamina', needs: 30, has: 12, reason: 'no-potion' }, expedition, RULES_V2)?.hint)
      .toBe('You have no stamina potion to drink. Needs 30, will have 12. Add a Rest before it or pick a cheaper activity.');
    expect(slotMark({ kind: 'stamina', needs: 30, has: 12, reason: 'daily-limit' }, expedition, RULES_V2)?.hint)
      .toBe('2 of 2 stamina potions drunk this game day. Needs 30, will have 12. Add a Rest before it or pick a cheaper activity.');
  });

  it('shows no corner notice for a part that will drink, and still does for one that cannot', () => {
    const verdicts = { morning: null, afternoon: { kind: 'potion', needs: 30, has: 12, potions: 1, after: 12 } as const, evening: null };
    expect(nextSlotNotice({ verdicts, day, nowMs: morning, dismissed: new Set() })).toBeNull();
    const cannot = { ...verdicts, afternoon: { kind: 'stamina', needs: 30, has: 12, reason: 'no-potion' } as const };
    expect(nextSlotNotice({ verdicts: cannot, day, nowMs: morning, dismissed: new Set() })?.text).toMatch(/^Not enough stamina for your next Expedition/);
  });
});
