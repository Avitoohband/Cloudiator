import { describe, expect, it } from 'vitest';
import { campBar, nextActivityLabel } from '../../src/features/shell/camp-bar';
import { ON_THE_WAY_BACK, RESTING_AT_HOME, type FindTarget } from '../../src/features/character/find-gladiator';

// 2.0.6 Task 16: the bar at the bottom of the camp while the gladiator is in the camp or resting at home.
const FIND: FindTarget = { kind: 'find' };
const base = { name: 'Aster', target: FIND, current: 'Training', next: 'Arena', restingText: 'Resting at home: back on your schedule at 3:40 PM', compact: false };

describe('campBar', () => {
  it('says it is in camp with what it does now and what is next', () => {
    expect(campBar(base)).toEqual({ name: 'Aster', title: ' is in camp', sub: 'Training · next: Arena', action: 'find' });
  });
  it('leaves out a part that is not known, never writing unknown', () => {
    expect(campBar({ ...base, next: null })?.sub).toBe('Training');
    expect(campBar({ ...base, current: null })?.sub).toBe('next: Arena');
    expect(campBar({ ...base, current: null, next: null })?.sub).toBe('');
  });
  it('is the same in an Arena bout, which is fought in the camp', () => {
    expect(campBar({ ...base, current: 'Arena', next: 'Rest' })).toEqual({ name: 'Aster', title: ' is in camp', sub: 'Arena · next: Rest', action: 'find' });
  });
  it('offers Open home while resting at home, in the owner own words', () => {
    expect(campBar({ ...base, target: { kind: 'none', reason: RESTING_AT_HOME } }))
      .toEqual({ name: 'Aster', title: ' is resting at home', sub: base.restingText, action: 'home' });
  });
  it('on the way back has no action', () => {
    expect(campBar({ ...base, target: { kind: 'none', reason: ON_THE_WAY_BACK } }))
      .toEqual({ name: 'Aster', title: ' is on the way back', sub: '', action: null });
  });
  it('shows nothing while the camp view loads or cannot show', () => {
    expect(campBar({ ...base, target: { kind: 'none', reason: 'The camp is still loading.' } })).toBeNull();
  });
  it('shows nothing away, or without an own gladiator', () => {
    expect(campBar({ ...base, target: { kind: 'watch', label: 'Watch: Siltgate', view: { kind: 'raid', activityId: 'r' } } })).toBeNull();
    expect(campBar({ ...base, name: null })).toBeNull();
  });
  it('uses the phone wording', () => {
    expect(campBar({ ...base, compact: true })?.title).toBe(' · in camp');
    expect(campBar({ ...base, compact: true, target: { kind: 'none', reason: RESTING_AT_HOME } })?.title).toBe(' · at home');
    expect(campBar({ ...base, compact: true, target: { kind: 'none', reason: ON_THE_WAY_BACK } })?.title).toBe(' · on the way back');
  });
});

describe('nextActivityLabel', () => {
  const SLOT = 4_800_000;
  const day = { morning: { kind: 'training' }, afternoon: { kind: 'arena' }, evening: { kind: 'expedition', expeditionId: 'woodland' } } as never;
  it('reads the saved day for the next slot', () => {
    expect(nextActivityLabel({ schedule: day, nowMs: 3 * SLOT + 5, rotations: null })).toBe('Arena');
    expect(nextActivityLabel({ schedule: day, nowMs: 4 * SLOT + 5, rotations: null })).toBe('Expedition: Woodland Path');
    expect(nextActivityLabel({ schedule: day, nowMs: 5 * SLOT + 5, rotations: null })).toBe('Training');
  });
  it('prefers the rotation calendar when it is on, and names a raid', () => {
    const rotations = { available: true, unlocked: true, days: [{ slots: [
      { slotIndex: 4, status: 'future', choice: { kind: 'rest' } }, { slotIndex: 5, status: 'future', choice: { kind: 'raid', content: 'ironwake-redoubt', mode: 'solo', segment: 1 } },
    ] }] } as never;
    expect(nextActivityLabel({ schedule: day, nowMs: 3 * SLOT, rotations })).toBe('Rest');
    expect(nextActivityLabel({ schedule: day, nowMs: 4 * SLOT, rotations })).toBe('Raid');
  });
  it('reads the calendar below level 5 too, where a party can already book the afternoon', () => {
    // Levels 3 and 4: Day plans and the rotation are locked, the calendar still holds the party's dungeon.
    const rotations = { available: true, unlocked: false, days: [{ slots: [
      { slotIndex: 4, status: 'future', source: 'party', choice: { kind: 'dungeon', dungeonId: 'troll-hall' } }] }] } as never;
    expect(nextActivityLabel({ schedule: day, nowMs: 3 * SLOT + 5, rotations })).toBe('Dungeon: Troll Hall');
    // A calendar that is off (before rules v4) still leaves the saved day.
    const off = { available: false, unlocked: false, days: [] } as never;
    expect(nextActivityLabel({ schedule: day, nowMs: 3 * SLOT + 5, rotations: off })).toBe('Arena');
  });
  it('is unknown without a schedule or a calendar entry', () => {
    expect(nextActivityLabel({ schedule: null, nowMs: 3 * SLOT, rotations: null })).toBeNull();
    const rotations = { available: true, unlocked: true, days: [{ slots: [] }] } as never;
    expect(nextActivityLabel({ schedule: day, nowMs: 3 * SLOT, rotations })).toBeNull();
  });
});
