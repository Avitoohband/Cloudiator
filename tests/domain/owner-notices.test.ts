import { describe, expect, it } from 'vitest';
import { noticeRefusalText, noticeTimeLeft, noticesListOf } from '../../src/features/game-info/owner-notices';

// Patch 2.0.3 (SQL66, M58, idea 145): the owner Notices tab's words and its defensive read of the list answer.
const MIN = 60_000, HOUR = 60 * MIN;
const notice = (n: number, over: Record<string, unknown> = {}) => ({ id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind: 'bug',
  text: `Notice ${n}`, createdAtMs: 1_000, endsAtMs: 2_000, endedAtMs: null, ...over });

describe('noticeRefusalText', () => {
  it('words every field and cap refusal as the plan fixes them', () => {
    expect(noticeRefusalText({ code: 'invalid', reason: 'text' })).toBe('Write 1 to 140 characters on one line.');
    expect(noticeRefusalText({ code: 'invalid', reason: 'hours' })).toBe('Choose 1 to 48 hours.');
    expect(noticeRefusalText({ code: 'invalid', reason: 'kind' })).toBe('Choose Known bug or Fixed.');
    expect(noticeRefusalText({ code: 'conflict', reason: 'live-cap' })).toBe('3 notices are live. End one first.');
    expect(noticeRefusalText({ code: 'rate-limited', reason: 'daily-cap' })).toBe('You posted 20 notices today. Try again tomorrow.');
  });
  it('says a notice that is no longer live has already ended', () => {
    expect(noticeRefusalText({ code: 'conflict' })).toBe('This notice has already ended.');
    expect(noticeRefusalText({ code: 'not-found' })).toBe('This notice has already ended.');
  });
  it('words the other refusals, and anything unknown as unavailable', () => {
    expect(noticeRefusalText({ code: 'forbidden' })).toBe('Only a Game Info editor can post notices.');
    expect(noticeRefusalText({ code: 'rate-limited' })).toBe('Too many requests. Wait a moment and try again.');
    expect(noticeRefusalText({ code: 'invalid' })).toBe('Check the fields and try again.');
    expect(noticeRefusalText({ code: 'unavailable' })).toBe('Notices are unavailable right now. Try again.');
    expect(noticeRefusalText({ code: 'teapot', reason: 'pour' })).toBe('Notices are unavailable right now. Try again.');
  });
});

describe('noticeTimeLeft', () => {
  it('counts whole minutes up, in hours and minutes', () => {
    expect(noticeTimeLeft(5 * HOUR + 40 * MIN, 0)).toBe('ends in 5 h 40 min');
    expect(noticeTimeLeft(12 * MIN, 0)).toBe('ends in 12 min');
    expect(noticeTimeLeft(6 * HOUR, 0)).toBe('ends in 6 h');
    expect(noticeTimeLeft(11 * MIN + 1, 0)).toBe('ends in 12 min');
    expect(noticeTimeLeft(30_000, 0)).toBe('ends in 1 min');
  });
  it('says ended once the end has passed', () => {
    expect(noticeTimeLeft(1_000, 1_000)).toBe('ended');
    expect(noticeTimeLeft(1_000, 5_000)).toBe('ended');
  });
});

describe('noticesListOf', () => {
  it('keeps the well-formed notices with exactly their keys, and the count', () => {
    const list = noticesListOf({ ok: true, live: [notice(2, { extra: 1 }), notice(9, { kind: 'info' })], ended: [notice(1, { endedAtMs: 1_500 })],
      postedToday: 4, extra: true });
    expect(list).toEqual({ live: [notice(2)], ended: [notice(1, { endedAtMs: 1_500 })], postedToday: 4 });
  });
  it('refuses a malformed answer', () => {
    for (const value of [null, [], { live: [], ended: [] }, { live: {}, ended: [], postedToday: 0 }, { live: [], ended: [], postedToday: -1 }]) {
      expect(noticesListOf(value), JSON.stringify(value)).toBeNull();
    }
  });
});
