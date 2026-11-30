import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { parseScheduleRotationsRead } from '@contracts/rotations';
import { RaidRewards } from '../../src/features/raids/RaidRewards';
import { RaidSchedule } from '../../src/features/raids/RaidSchedule';
import { canBook, cueAt, raidFrame, weekNotice } from '../../src/features/raids/raid-state';
import type { GameGateway } from '../../src/lib/api/gateway';

describe('raids client state', () => {
  it('shows a clear before the count and refuses either mode for a spent Ironwake week', () => {
    expect(weekNotice({ startsUsed: 1, cleared: true })).toBe('Cleared this week');
    expect(weekNotice({ startsUsed: 2, cleared: false })).toBe('No attempts left this week');
    expect(weekNotice({ startsUsed: 1, cleared: false })).toBe('1 of 2 attempts left this week');
    expect(canBook('ironwake-redoubt', 30, { startsUsed: 1, cleared: true }, null)).toBe(false);
    expect(canBook('ironwake-redoubt', 26, { startsUsed: 0, cleared: false }, null)).toBe(false);
    expect(canBook('cinder-aerie', 30, { startsUsed: 2, cleared: true }, null)).toBe(true);
    expect(canBook('cinder-aerie', 29, { startsUsed: 0, cleared: false }, null)).toBe(false);
  });

  it('keeps the whole booking view across a tab change and admits only a fresh calendar slot', () => {
    const booked = { content: 'cinder-aerie' as const, mode: 'challenge' as const, slotIndex: 100, version: 2 };
    expect(canBook('ironwake-redoubt', 30, { startsUsed: 0, cleared: false }, booked)).toBe(false);
    expect(canBook('cinder-aerie', 30, { startsUsed: 0, cleared: false }, booked)).toBe(false);
  });

  it('offers a live raid and an eligible next-week solo booking together', () => {
    const weekStartMs = Date.UTC(2026, 9, 12);
    const view = renderToStaticMarkup(createElement(RaidSchedule, {
      state: { read: { slotIndex: weekStartMs / 4_800_000 + 1, weekStartMs, resetAtMs: weekStartMs + 604_800_000,
        raid: { startsUsed: 0, cleared: false }, aerie: { chestTaken: false }, booking: null, questStep: 0,
        activeActivityId: 'prior-week-run', results: [] }, failed: false, refresh: async () => null },
      level: 30, initial: 'raids', clock: '24', now: weekStartMs - 3_600_000,
      gateway: {} as GameGateway, refreshOwner: async () => {}, onBack: () => {}, onWatch: () => {},
    }));
    expect(view).toMatch(/<button[^>]*>Watch live<\/button>/);
    expect(view).toMatch(/<button(?![^>]*disabled)[^>]*>Choose solo<\/button>/);
  });

  it('reads a raid only as a dated reservation in its own phase and retains the underlying pin', () => {
    const rest = { kind: 'rest' };
    const raid = (segment: 1 | 2) => ({ kind: 'raid', content: 'ironwake-redoubt', mode: 'solo', segment });
    const days = [100, 101, 102, 103].map(dayIndex => ({ dayIndex, rotationDay: null,
      slots: ['morning', 'afternoon', 'evening'].map((phase, part) => ({ slotIndex: dayIndex * 3 + part, phase,
        choice: rest, baseChoice: rest, dayChoice: null, source: 'daily', status: 'future' })) }));
    Object.assign(days[0].slots[1], { choice: raid(1), source: 'raid', editable: false });
    const eveningPin = { kind: 'arena' };
    Object.assign(days[0].slots[2], { choice: raid(2), source: 'raid', dayChoice: eveningPin, editable: false });
    const calendar = { available: true, unlocked: true, version: 0, dayIndex: 100, nextMorningSlot: 303, active: null, pending: null, saved: null, days };
    expect(parseScheduleRotationsRead(calendar)?.days[0].slots[2]).toMatchObject({ choice: raid(2), dayChoice: eveningPin });
    Object.assign(days[0].slots[1], { choice: raid(2) });
    expect(parseScheduleRotationsRead(calendar)).toBeNull();
    Object.assign(days[0].slots[1], { choice: raid(1), source: 'override' });
    expect(parseScheduleRotationsRead(calendar)).toBeNull();
  });

  it('reveals only reached stages and keeps the evening visible after an early loss', () => {
    const stages = [{ ordinal: 1, offsetMs: 960_000, won: true }, { ordinal: 2, offsetMs: 2_400_000, won: false },
      { ordinal: 4, offsetMs: 6_240_000, won: true }];
    const expected = [1, 2];
    expect(raidFrame('ironwake-redoubt', 2_399_999, stages).reached.map(stage => stage.ordinal)).toEqual([1]);
    const evening = raidFrame('ironwake-redoubt', 6_300_000, stages);
    expect(evening.reached.map(stage => stage.ordinal)).toEqual(expected);
    expect(evening).toMatchObject({ minute: 105, duration: 160, evening: true, stopped: true });
    expect(raidFrame('cinder-aerie', 6_300_000, []).minute).toBe(80);
  });

  it('shows that the party defeated Veyr when its downed member missed the chest', () => {
    const view = renderToStaticMarkup(createElement(RaidRewards, { now: 1, onWatch: () => {}, results: [{
      activityId: 'aerie-run', content: 'cinder-aerie', mode: 'standard', startSlotIndex: 301,
      result: 'defeat', chestStatus: 'missed-boss', rewards: { xp: 0, money: 0, loot: [] },
    }] }));
    expect(view).toContain('Boss defeated');
    expect(view).toContain('No chest earned');
  });

  it('does not reveal a queued attack cue before its clock time', () => {
    const cues = [{ elapsedMs: 4000, cue: 'breath-warning' }, { elapsedMs: 5000, cue: 'breath' }] as const;
    expect(cueAt(cues, 3999)).toBeNull();
    expect(cueAt(cues, 4000)?.cue).toBe('breath-warning');
    expect(cueAt(cues, 5000)?.cue).toBe('breath');
    expect(cueAt(cues, 4300)?.cue).toBe('breath-warning');
  });
});
