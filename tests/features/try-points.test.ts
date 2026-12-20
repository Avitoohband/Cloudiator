import { describe, expect, it } from 'vitest';
import type { Attributes } from '@contracts/commands';
import { ALL_PLACED_NOTE, TRY_NOTE, tryPoints } from '@/features/build/try-points';

// 2.0.4 part 3 Task 12 (Avi, 2026-12-19): Plan a build says when every point is placed, and Try other points lets a player try another
// spread of the points earned (nothing saved): floor 0, never more than the points earned in all.
const BUILD: Attributes = { strength: 40, agility: 20, vitality: 40, endurance: 20, precision: 20 };
const sum = (points: Attributes) => Object.values(points).reduce((total, value) => total + value, 0);

describe('tryPoints', () => {
  it('floors_at_zero', () => {
    expect(tryPoints(BUILD, 'agility', -3, 140)).toEqual({ ...BUILD, agility: 0 });
    expect(tryPoints(BUILD, 'agility', 0, 140)).toEqual({ ...BUILD, agility: 0 });
    expect(tryPoints({ ...BUILD, precision: 1 }, 'precision', 0, 140).precision).toBe(0);
  });
  it('caps_the_sum_at_earned: asking +5 with 3 left adds 3', () => {
    const lower = { ...BUILD, strength: 37 };
    const after = tryPoints(lower, 'agility', lower.agility + 5, 140);
    expect(after).toEqual({ ...lower, agility: 23 });
    expect(sum(after)).toBe(140);
    // Nothing left: a raise stays where it is; a typed number far above lands on the most it can take.
    expect(tryPoints(BUILD, 'vitality', 99, 140)).toEqual(BUILD);
    expect(tryPoints({ ...BUILD, vitality: 0 }, 'vitality', 999, 140)).toEqual(BUILD);
  });
  it('keeps_the_other_attributes and the allocation passed in', () => {
    const before = structuredClone(BUILD);
    const after = tryPoints(BUILD, 'strength', 30, 140);
    expect(after).toEqual({ ...BUILD, strength: 30 });
    expect(BUILD).toEqual(before);
    expect(after).not.toBe(BUILD);
  });
  it('takes a whole number: a fraction is floored', () => {
    expect(tryPoints({ ...BUILD, strength: 30 }, 'strength', 32.7, 140).strength).toBe(32);
  });
});

describe('the planner words', () => {
  it('all_placed_and_try_notes_verbatim', () => {
    expect(ALL_PLACED_NOTE).toBe('Every point is placed, and placed points stay. New points come from Training and new levels; Respec comes later as a paid option.');
    expect(TRY_NOTE).toBe('Trying other points: nothing is saved, and your build stays as it is.');
  });
});
