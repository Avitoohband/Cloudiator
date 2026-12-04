import { describe, expect, it, vi } from 'vitest';
import type { FriendRow } from '@contracts/friends';
import type { EffectId } from '../../src/features/audio/sound-manifest';
import { createFriendRequestAlert, newIncomingRequests } from '../../src/features/friends/friend-request-alert';

// Patch 2.0.2 (easier friends): a new incoming friend request plays a sound and shows a short note naming the sender, once per
// request, never for the requests already there on the first read, nor while the tab is hidden.
const AT = 1_791_592_800_000;
const player = (n: number) => ({ gladiatorId: `30000000-0000-4000-8000-00000000000${n}`, name: `Player ${n}` });
const row = (id: string, status: FriendRow['status'], createdAtMs = AT, n = 1): FriendRow => ({ id, player: player(n), status, createdAtMs });
const OLD = row('request-old', 'incoming-request', AT - 60_000, 1);
const NEW = row('request-new', 'incoming-request', AT, 2);
const NEWER = row('request-newer', 'incoming-request', AT + 5_000, 3);

function alert() {
  const play = vi.fn<(effect: EffectId) => void>();
  return { play, alert: createFriendRequestAlert(play) };
}

describe('friend request alert', () => {
  it('first_read_is_silent', () => {
    const { play, alert: watch } = alert();
    expect(watch.observe([OLD, NEW], false)).toBeNull();
    expect(play).not.toHaveBeenCalled();
    expect(watch.observe([OLD, NEW], false)).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it('first_read_warms_the_sound', () => {
    // The sound is loaded ahead of time, so the first request of a session is heard (the engine drops a cue it has not loaded).
    const play = vi.fn<(effect: EffectId) => void>();
    const preload = vi.fn<(effect: EffectId) => void>();
    const watch = createFriendRequestAlert(play, preload);
    watch.observe([OLD], false);
    expect(preload.mock.calls).toEqual([['friend-request']]);
    expect(play).not.toHaveBeenCalled();
    expect(watch.observe([NEW, OLD], false)).toEqual(NEW);
    expect(preload).toHaveBeenCalledTimes(1);
    expect(play.mock.calls).toEqual([['friend-request']]);
  });

  it('alerts_once_per_new_request', () => {
    const { play, alert: watch } = alert();
    watch.observe([OLD], false);
    expect(watch.observe([NEW, OLD], false)).toEqual(NEW);
    expect(play.mock.calls).toEqual([['friend-request']]);
    expect(watch.observe([NEW, OLD], false)).toBeNull();
    expect(play).toHaveBeenCalledTimes(1);
    // Two new rows at once: one sound, and the newest is the note's.
    const other = row('request-other', 'incoming-request', AT + 1_000, 4);
    expect(watch.observe([other, NEWER, NEW, OLD], false)).toEqual(NEWER);
    expect(play).toHaveBeenCalledTimes(2);
  });

  it('hidden_tab_records_silently', () => {
    const { play, alert: watch } = alert();
    watch.observe([OLD], false);
    expect(watch.observe([NEW, OLD], true)).toBeNull();
    expect(play).not.toHaveBeenCalled();
    expect(watch.observe([NEW, OLD], false)).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it('only_incoming_requests_count', () => {
    const { play, alert: watch } = alert();
    watch.observe([], false);
    const others: FriendRow[] = [row('outgoing', 'outgoing-request'), row('friend', 'friend'), row('spar', 'incoming-spar'),
      row('sent-spar', 'outgoing-spar'), row('replay', 'replay-ready')];
    expect(watch.observe(others, false)).toBeNull();
    expect(play).not.toHaveBeenCalled();
  });

  it('older_requests_read_later_stay_silent', () => {
    // A later page of Notifications, or an older row moving up into the first page, holds requests that were there before.
    const { play, alert: watch } = alert();
    watch.observe([NEW], false);
    expect(watch.observe([NEW, OLD], false)).toBeNull();
    expect(play).not.toHaveBeenCalled();
    expect(watch.observe([NEWER, NEW, OLD], false)).toEqual(NEWER);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('newer_rows_of_other_kinds_hide_no_request', () => {
    // Only requests set the bar: a newer sent request, friend, spar invite or replay does not hide a request read after it.
    const { play, alert: watch } = alert();
    watch.observe([OLD], false);
    const others: FriendRow[] = [row('outgoing', 'outgoing-request', AT + 9_000), row('friend', 'friend', AT + 9_000),
      row('spar', 'incoming-spar', AT + 9_000), row('replay', 'replay-ready', AT + 9_000)];
    expect(watch.observe([...others, OLD], false)).toBeNull();
    expect(watch.observe([...others, NEW, OLD], false)).toEqual(NEW);
    expect(play).toHaveBeenCalledTimes(1);
  });

  it('lists the unseen incoming requests, newest first', () => {
    const rows = [NEW, row('friend', 'friend', AT + 9_000), OLD, NEWER];
    expect(newIncomingRequests(new Set([OLD.id]), rows)).toEqual([NEWER, NEW]);
    expect(newIncomingRequests(new Set([OLD.id, NEW.id, NEWER.id]), rows)).toEqual([]);
  });
});
