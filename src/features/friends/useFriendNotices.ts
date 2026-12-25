'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FriendRow, FriendsPage } from '@contracts/friends';
import type { Inbox } from '@contracts/reads';
import { invitationRows, newInvitationCount } from '../messages/filters';

type Load = (cursor?: string) => Promise<FriendsPage>;
type Kept = { owner: string; first: FriendsPage; tail: FriendsPage | null };
const nextOf = (kept: Kept) => kept.tail ? kept.tail.nextCursor : kept.first.nextCursor;
const EMPTY: FriendRow[] = [];
/** The two seen marks of the owner's inbox: friend requests and spar invites count against one, every other notice against the other. */
export type FriendNoticeMarks = Pick<Inbox, 'notificationsSeenMs' | 'invitationsSeenMs'>;

export type FriendNoticeFeed = {
  rows: FriendRow[];
  /** New friend notices for Notifications (invitations left out). */
  unreadCount: number;
  /** New friend requests and spar invites, for Messages. */
  invitationCount: number;
  ready: boolean;
  failed: boolean;
  cursor: string | null;
  refresh(): void;
  more(): Promise<void>;
};

/**
 * The friend notices split in two (`first.rows`: the rows loaded). The server counts every new row against the notifications mark, so
 * the invitations among the loaded ones newer than that mark are taken off its total; invitations count against their own mark.
 */
export function friendNoticeUnreadCount(first: FriendsPage | undefined, marks: FriendNoticeMarks): { invitations: number; others: number } {
  const invitations = invitationRows(first?.rows ?? [], []);
  const unread = first?.notificationUnread;
  // An owner read confirming a mark can arrive before the next social read.
  const total = unread && unread.newestAtMs !== null && unread.newestAtMs > marks.notificationsSeenMs ? unread.count : 0;
  return { invitations: newInvitationCount(invitations, marks.invitationsSeenMs),
    others: Math.max(0, total - newInvitationCount(invitations, marks.notificationsSeenMs)) };
}

export function useFriendNotices(owner: string | null, load: Load | undefined, marks: FriendNoticeMarks): FriendNoticeFeed {
  const seenThroughMs = marks.notificationsSeenMs;
  const [state, setState] = useState<Kept | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef<{ ticket: symbol; owner: string } | null>(null);
  const identity = useRef(owner);
  identity.current = owner;

  const refresh = useCallback(() => {
    if (!owner || !load || document.hidden || latest.current?.owner === owner) return;
    const ticket = Symbol();
    latest.current = { ticket, owner };
    void load().then(first => {
      if (latest.current?.ticket !== ticket || identity.current !== owner) return;
      setState(kept => ({ owner, first, tail: kept?.owner === owner && kept.first.nextCursor === first.nextCursor ? kept.tail : null }));
      setError(null);
    }, () => {
      if (latest.current?.ticket === ticket && identity.current === owner) setError(owner);
    }).finally(() => { if (latest.current?.ticket === ticket) latest.current = null; });
  }, [owner, load]);

  useEffect(() => {
    if (!owner || !load) return;
    let checkedAt = 0;
    const check = () => {
      if (document.hidden || Date.now() - checkedAt < 30_000) return;
      checkedAt = Date.now();
      refresh();
    };
    check();
    const timer = window.setInterval(check, 30_000);
    document.addEventListener('visibilitychange', check);
    return () => {
      latest.current = null;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', check);
    };
    // Re-read the server total immediately when the owner read advances the shared mark.
  }, [owner, load, refresh, seenThroughMs]);

  const kept = state?.owner === owner ? state : null;
  const cursor = kept ? nextOf(kept) : null;
  const more = useCallback(async () => {
    if (!owner || !cursor || !load) return;
    const page = await load(cursor);
    if (identity.current !== owner) return;
    setState(previous => {
      if (previous?.owner !== owner || nextOf(previous) !== cursor) return previous;
      const ids = new Set([...previous.first.rows, ...(previous.tail?.rows ?? [])].map(row => row.id));
      return { ...previous, tail: { rows: [...(previous.tail?.rows ?? []), ...page.rows.filter(row => !ids.has(row.id))], nextCursor: page.nextCursor } };
    });
  }, [owner, cursor, load]);

  const rows = kept ? kept.tail ? [...kept.first.rows, ...kept.tail.rows] : kept.first.rows : EMPTY;
  const fresh = friendNoticeUnreadCount(kept ? { ...kept.first, rows } : undefined, marks);
  return { rows, unreadCount: fresh.others, invitationCount: fresh.invitations,
    ready: !!kept, failed: error !== null && error === owner, cursor, refresh, more };
}
