import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NOTICES_DISMISSED_KEY, dismissNotice, noticeToShow, parseLiveNotices, readDismissedNotices, resetNoticeMemory, type LiveNotice }
  from '../../src/features/shell/notices';

// Patch 2.0.3 (SQL66, idea 145): the bug and fix notices the 30-second revision read carries (`world_revision.notices`), as the camp
// parses, picks and dismisses them. The server sends at most 3 live ones, newest first, as {id, kind, text, endsAtMs}; the client trusts
// none of it: a malformed column or entry is dropped, never fails the read. × keeps the notice's id on this device (the 20 newest).

const bug: LiveNotice = { id: '33333333-3333-4333-8333-333333333333', kind: 'bug', text: 'A Deep trip is holding changes.', endsAtMs: 2_000 };
const fixed: LiveNotice = { id: '44444444-4444-4444-8444-444444444444', kind: 'fixed', text: 'Aerie parties start on Party challenge.', endsAtMs: 3_000 };
const third: LiveNotice = { id: '55555555-5555-4555-8555-555555555555', kind: 'fixed', text: 'Level 30 armor is stronger.', endsAtMs: 4_000 };

describe('parseLiveNotices', () => {
  it('keeps valid notices in their order, with exactly their keys', () => {
    expect(parseLiveNotices([{ ...bug, createdBy: 'x' }, fixed])).toEqual([bug, fixed]);
  });

  it('drops a bad kind, an empty or over-long text, a non-string id and a non-number end', () => {
    const bad = [{ ...bug, kind: 'info' }, { ...bug, text: '' }, { ...bug, text: '   ' }, { ...bug, text: 'x'.repeat(141) }, { ...bug, id: 7 },
      { ...bug, id: '' }, { ...bug, endsAtMs: '2000' }, { ...bug, endsAtMs: Number.NaN }, { ...bug, endsAtMs: 1.5 }, null, 'notice', [bug]];
    expect(parseLiveNotices([...bad, fixed])).toEqual([fixed]);
    expect(parseLiveNotices([{ ...bug, text: 'x'.repeat(140) }])).toHaveLength(1);
  });

  it('keeps at most 3, and answers [] for anything that is not an array', () => {
    const many = Array.from({ length: 5 }, (_, i) => ({ ...bug, id: `${i}${bug.id.slice(1)}` }));
    expect(parseLiveNotices(many).map(notice => notice.id)).toEqual(many.slice(0, 3).map(notice => notice.id));
    for (const raw of [null, undefined, {}, { 0: bug }, 'notices', 3]) expect(parseLiveNotices(raw), String(raw)).toEqual([]);
  });
});

describe('noticeToShow', () => {
  it('shows the first notice not dismissed and not ended', () => {
    expect(noticeToShow([bug, fixed], [], 1_000)).toEqual(bug);
    expect(noticeToShow([bug, fixed], [bug.id], 1_000)).toEqual(fixed);
    expect(noticeToShow([bug, fixed], [bug.id, fixed.id], 1_000)).toBeNull();
    expect(noticeToShow([], [], 1_000)).toBeNull();
  });

  it('skips a notice whose end has passed on the server clock, without a new read', () => {
    expect(noticeToShow([bug, fixed], [], 1_999)).toEqual(bug);
    expect(noticeToShow([bug, fixed], [], 2_000)).toEqual(fixed);
    expect(noticeToShow([bug, fixed], [], 3_000)).toBeNull();
  });
});

describe('dismissed notices on this device', () => {
  let store: Map<string, string>;
  beforeEach(() => {
    resetNoticeMemory();
    store = new Map();
    vi.stubGlobal('localStorage', { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => { store.set(key, value); } });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps each dismissed id once, the 20 newest, under cloudiator.notices.dismissed', () => {
    expect(NOTICES_DISMISSED_KEY).toBe('cloudiator.notices.dismissed');
    expect(dismissNotice(bug.id)).toEqual([bug.id]);
    expect(dismissNotice(bug.id)).toEqual([bug.id]);
    const ids = Array.from({ length: 21 }, (_, i) => `id-${i}`);
    for (const id of ids) dismissNotice(id);
    expect(readDismissedNotices()).toEqual(ids.slice(1));
    expect(JSON.parse(store.get(NOTICES_DISMISSED_KEY)!)).toEqual(ids.slice(1));
  });

  it('survives a broken stored value and a blocked storage, remembering for the page', () => {
    store.set(NOTICES_DISMISSED_KEY, '{"not":"a list"');
    expect(readDismissedNotices()).toEqual([]);
    expect(dismissNotice(bug.id)).toEqual([bug.id]);
    store.set(NOTICES_DISMISSED_KEY, JSON.stringify([7, null, fixed.id]));
    expect(readDismissedNotices()).toEqual([fixed.id, bug.id]);
    resetNoticeMemory();
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } });
    expect(readDismissedNotices()).toEqual([]);
    expect(dismissNotice(third.id)).toEqual([third.id]);
    expect(readDismissedNotices()).toEqual([third.id]);
  });
});
