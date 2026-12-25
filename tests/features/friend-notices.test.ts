import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { FriendRow, FriendsPage } from '@contracts/friends';
import type { DungeonPartyInvite } from '@contracts/parties';
import { friendNoticeUnreadCount, type FriendNoticeFeed } from '../../src/features/friends/useFriendNotices';
import { invitationRows, invitationsMark, newInvitationCount } from '../../src/features/messages/filters';
import { MessagesButton } from '../../src/features/messages/MessagesButton';

// 2.0.9: the friend notices split into invitations (against the invitations mark) and the rest (against the notifications mark).
const row = (id: string, status: FriendRow['status'], createdAtMs: number): FriendRow =>
  ({ id, player: { gladiatorId: `g-${id}` as FriendRow['player']['gladiatorId'], name: id }, createdAtMs, status });
const party = (id: string, createdAtMs: number) =>
  ({ id, partyId: `p-${id}`, slotIndex: 0, version: 1, inviterName: 'Varro', createdAtMs, dungeonId: 'troll-hall' }) as DungeonPartyInvite;
const page = (rows: FriendRow[], count: number): FriendsPage =>
  ({ rows, nextCursor: null, notificationUnread: { count, newestAtMs: rows[0]?.createdAtMs ?? null } });
const marks = (notificationsSeenMs: number, invitationsSeenMs: number) => ({ notificationsSeenMs, invitationsSeenMs });

it('the split never goes below 0 and counts each row once', () => {
  const rows = [row('both', 'incoming-request', 300), row('between', 'incoming-spar', 200), row('replay', 'replay-ready', 100)];
  // Newer than both marks, and between them.
  expect(friendNoticeUnreadCount(page(rows, 3), marks(50, 250))).toEqual({ invitations: 1, others: 1 });
  expect(friendNoticeUnreadCount(page(rows, 1), marks(250, 50))).toEqual({ invitations: 2, others: 0 });
  // The server's count is lower than the loaded rows.
  expect(friendNoticeUnreadCount(page(rows, 1), marks(0, 0))).toEqual({ invitations: 2, others: 0 });
  expect(friendNoticeUnreadCount(undefined, marks(0, 0))).toEqual({ invitations: 0, others: 0 });
});

it('the corner counts each invitation once', () => {
  const split = friendNoticeUnreadCount(page([row('request', 'incoming-request', 300)], 1), marks(0, 0));
  const feed: FriendNoticeFeed = { rows: [], unreadCount: split.others, invitationCount: split.invitations, ready: true, failed: false, cursor: null,
    refresh() {}, more: async () => {} };
  const never = async () => { throw new Error('not read'); };
  const html = renderToStaticMarkup(createElement(MessagesButton, {
    inbox: { unread: 0, readIds: [], sinceMs: 0, newNotifications: 1, notificationsSeenMs: 0, invitationsSeenMs: 0 },
    load: never, loadNotifications: never, loadPatches: never, read: never, seeNotifications: never, seeInvitations: never,
    changeLook() {}, open: false, panelId: 'panel', onToggle() {}, onClose() {}, friendNotices: feed,
    dungeonInvites: { items: [party('a', 200)], open() {} },
  }));
  expect(html).toContain('aria-label="Messages, 3 new"');
});

it('an invitation newer than the listed ones stays new after the mark', () => {
  const listed = invitationRows([row('request', 'incoming-request', 300)], [party('a', 200)]);
  const mark = invitationsMark(listed)!;
  expect(mark).toBe(300);
  expect(invitationsMark([])).toBeNull();
  const later = invitationRows([row('request', 'incoming-request', 300), row('late', 'incoming-spar', 301)], [party('a', 200)]);
  expect(newInvitationCount(later, mark)).toBe(1);
});
