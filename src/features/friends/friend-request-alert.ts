'use client';

// Patch 2.0.2 (easier friends): a new incoming friend request plays the 'friend-request' sound (the reward chime until 2.1) and
// shows a short note naming the sender, once per request. The requests already there on the first read of an account's
// gladiator, and those that arrive while the tab is hidden, are only recorded: they wait in Messages › Notifications.
import { useEffect, useRef, useState } from 'react';
import type { FriendRow } from '@contracts/friends';
import { playSound, preloadSound } from '../audio/sound';
import type { EffectId } from '../audio/sound-manifest';
import type { FriendNoticeFeed } from './useFriendNotices';

/** How long the note stays unless View or Close takes it away first. */
export const FRIEND_NOTE_MS = 8_000;

/** The incoming friend requests among `rows` whose id is not in `seen`, newest first. */
export function newIncomingRequests(seen: ReadonlySet<string>, rows: readonly FriendRow[]): FriendRow[] {
  return rows.filter(row => row.status === 'incoming-request' && !seen.has(row.id)).sort((a, b) => b.createdAtMs - a.createdAtMs);
}

/**
 * One account's alert. The first read records every id and stays silent; later, a hidden tab's read records the new ids silently,
 * and a visible one records them, plays the sound once and returns the newest new request (null when there is none). A request
 * older than the newest request already read is not new: it was there before (a later page of Notifications, or an older row
 * moving up into the first page), so it is only recorded. Only requests set that bar: a newer row of another kind hides none.
 * The first read also asks for the sound to be loaded (`preload`): the engine drops a cue it has not loaded, so without it the
 * first request of a session would be silent.
 */
export function createFriendRequestAlert(play: (effect: EffectId) => void, preload?: (effect: EffectId) => void) {
  const seen = new Set<string>();
  let first = true;
  let newest = -Infinity;
  return {
    observe(rows: readonly FriendRow[], hidden: boolean): FriendRow | null {
      const fresh = newIncomingRequests(seen, rows).filter(row => row.createdAtMs >= newest);
      for (const row of rows) {
        seen.add(row.id);
        if (row.status === 'incoming-request') newest = Math.max(newest, row.createdAtMs);
      }
      if (first) {
        first = false;
        preload?.('friend-request');
        return null;
      }
      if (hidden || fresh.length === 0) return null;
      play('friend-request');
      return fresh[0];
    },
  };
}

/**
 * The corner chip's note for a new friend request: one alert per `ownerKey` (a new key, or the same one after none, starts over
 * with a silent first read), fed the private notifications the feed has read. The note clears after 8 s, on View or on Close.
 */
export function useFriendRequestAlert(ownerKey: string | null, feed: FriendNoticeFeed): { note: FriendRow | null; dismiss(): void } {
  const alert = useRef<{ key: string; watch: ReturnType<typeof createFriendRequestAlert> } | null>(null);
  const [note, setNote] = useState<{ key: string; row: FriendRow } | null>(null);
  const { ready, rows } = feed;

  useEffect(() => {
    if (!ownerKey) { alert.current = null; return; }
    if (!ready) return;
    if (alert.current?.key !== ownerKey) alert.current = { key: ownerKey, watch: createFriendRequestAlert(playSound, preloadSound) };
    const row = alert.current.watch.observe(rows, document.hidden);
    if (row) setNote({ key: ownerKey, row });
  }, [ownerKey, ready, rows]);

  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(current => (current === note ? null : current)), FRIEND_NOTE_MS);
    return () => window.clearTimeout(timer);
  }, [note]);

  return { note: note?.key === ownerKey ? note.row : null, dismiss: () => setNote(null) };
}
