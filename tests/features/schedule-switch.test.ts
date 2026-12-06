import { describe, expect, it } from 'vitest';
import type { Schedule } from '../../supabase/functions/_shared/contracts/commands';
import type { RotationDays, ScheduleRotationsRead } from '../../supabase/functions/_shared/contracts/rotations';
import { aboutText, backOnBase, keepAfterSave, planOfDay, planState, sourceText, templateOf, undoIntent, clearLabel, switchIntent }
  from '../../src/features/schedule/schedule-switch';

// The schedule switch (approved 2026-12-06): which plan runs, the switch waiting for the next game morning, and the words of Day plans.
const DAY: Schedule = { morning: { kind: 'rest' }, afternoon: { kind: 'training' }, evening: { kind: 'arena' } };
const OLD: RotationDays = [DAY, DAY, DAY];
const EDIT: RotationDays = [{ ...DAY, morning: { kind: 'training' } }, DAY, DAY];
const TODAY = 1000;
const NEXT = (TODAY + 1) * 3;

function read(plan: Pick<ScheduleRotationsRead, 'active' | 'pending' | 'saved'>, todayRotationDay: number | null = null): ScheduleRotationsRead {
  return { available: true, unlocked: true, version: 4, dayIndex: TODAY, nextMorningSlot: NEXT, ...plan,
    days: [0, 1, 2, 3].map(offset => ({ dayIndex: TODAY + offset, rotationDay: offset === 0 ? todayRotationDay : null, slots: [] })) };
}

const regular = read({ active: null, pending: null, saved: null });
const regularWithRotation = read({ active: null, pending: null, saved: OLD });
const rotation = read({ active: OLD, pending: null, saved: OLD }, 2);
const rotationEdit = read({ active: OLD, pending: { effectiveSlot: NEXT, days: EDIT }, saved: EDIT }, 2);
const toRegular = read({ active: OLD, pending: { effectiveSlot: NEXT, days: null }, saved: OLD }, 2);
const toRotation = read({ active: null, pending: { effectiveSlot: NEXT, days: OLD }, saved: OLD });

describe('planState', () => {
  it('says which plan runs today and which one takes over the next game morning', () => {
    expect(planState(regular)).toEqual({ inUse: 'regular', next: null, today: null, saved: false });
    expect(planState(regularWithRotation)).toEqual({ inUse: 'regular', next: null, today: null, saved: true });
    expect(planState(rotation)).toEqual({ inUse: 'rotation', next: null, today: 2, saved: true });
    expect(planState(toRegular)).toEqual({ inUse: 'rotation', next: 'regular', today: 2, saved: true });
    expect(planState(toRotation)).toEqual({ inUse: 'regular', next: 'rotation', today: null, saved: true });
  });
  it('treats a rotation edit waiting for the next morning as no switch', () => {
    expect(planState(rotationEdit)).toEqual({ inUse: 'rotation', next: null, today: 2, saved: true });
  });
});

describe('the switch and its undo on the existing commands', () => {
  it('uses the other plan: Use Regular schedule pauses the rotation, Use rotation restarts it at Day 1', () => {
    expect(switchIntent(planState(rotation))).toBe('pause');
    expect(switchIntent(planState(rotationEdit))).toBe('pause');
    expect(switchIntent(planState(regularWithRotation))).toBe('restart');
  });
  it('offers no switch without a saved rotation or while one waits', () => {
    expect(switchIntent(planState(regular))).toBeNull();
    expect(switchIntent(planState(toRegular))).toBeNull();
    expect(switchIntent(planState(toRotation))).toBeNull();
  });
  it('takes a waiting switch back: Keep rotation keeps it, Keep Regular schedule cancels the start', () => {
    expect(undoIntent(planState(toRegular))).toBe('keep');
    expect(undoIntent(planState(toRotation))).toBe('cancel-start');
    expect(undoIntent(planState(rotation))).toBeNull();
    expect(undoIntent(planState(rotationEdit))).toBeNull();
    expect(undoIntent(planState(regularWithRotation))).toBeNull();
  });
  it('puts the plan in use back after saving a rotation that is not in use', () => {
    // A saved rotation not in use stays not in use; a waiting switch to the Regular schedule still waits.
    expect(keepAfterSave(planState(regularWithRotation))).toBe('cancel-start');
    expect(keepAfterSave(planState(toRegular))).toBe('pause');
  });
  it('lets a brand-new rotation start by itself and leaves the other saves alone', () => {
    expect(keepAfterSave(planState(regular))).toBeNull();
    expect(keepAfterSave(planState(rotation))).toBeNull();
    expect(keepAfterSave(planState(rotationEdit))).toBeNull();
    expect(keepAfterSave(planState(toRotation))).toBeNull();
  });
});

describe('templateOf', () => {
  it('shows the waiting edit, the running rotation, or the one kept for later', () => {
    expect(templateOf(rotationEdit)).toBe(EDIT);
    expect(templateOf(rotation)).toBe(OLD);
    expect(templateOf(toRotation)).toBe(OLD);
    expect(templateOf(regularWithRotation)).toBe(OLD);
    expect(templateOf(regular)).toBeNull();
  });
  it('shows the kept rotation, with a waiting edit, while a switch to the Regular schedule waits', () => {
    expect(templateOf(read({ active: OLD, pending: { effectiveSlot: NEXT, days: null }, saved: EDIT }, 2))).toBe(EDIT);
  });
});

describe('Day plans words', () => {
  it('names where each slot comes from', () => {
    expect(sourceText('daily', null)).toBe('Regular schedule');
    expect(sourceText('rotation', 2)).toBe('Rotation · Day 2');
    expect(sourceText('override', 2)).toBe('Changed for this slot');
    expect(sourceText('party', null)).toBe('Booked: dungeon party');
    expect(sourceText('deep', 3)).toBe('Booked: The Deep');
    expect(sourceText('raid', 1)).toBe('Booked: raid');
  });
  it('names the plan a change or a booking replaces, never the old Repeating plan', () => {
    expect(planOfDay(null)).toBe('Regular schedule');
    expect(planOfDay(2)).toBe('Rotation day 2');
    expect(clearLabel(null)).toBe('Use Regular schedule');
    expect(clearLabel(3)).toBe('Use Rotation day 3');
    expect(backOnBase(null)).toBe('This slot is back on the Regular schedule.');
    expect(backOnBase(1)).toBe('This slot is back on Rotation day 1.');
  });
});

describe('aboutText', () => {
  const MINUTE = 60_000;
  it('says roughly how long until the next game morning', () => {
    expect(aboutText(4 * 60 * MINUTE)).toBe('in about 4 hours');
    expect(aboutText(150 * MINUTE)).toBe('in about 3 hours');
    expect(aboutText(70 * MINUTE)).toBe('in about 1 hour');
    expect(aboutText(45 * MINUTE)).toBe('in about 45 minutes');
    expect(aboutText(20_000)).toBe('in about 1 minute');
  });
  it('says nothing for a time that cannot be told', () => {
    expect(aboutText(Number.NaN)).toBe('');
  });
});
