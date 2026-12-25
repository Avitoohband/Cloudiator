import { expect, it } from 'vitest';
import type { FriendRow } from '@contracts/friends';
import type { DungeonPartyInvite } from '@contracts/parties';
import type { HomeNotice } from '@contracts/homes';
import type { GameMessage, GameNotification, Inbox } from '@contracts/reads';
import {
  allMessagesSummary, combineNotificationEntries, entryAtMs, filterSummary, inviteLabel, invitationRows, messageFilterCounts, messageGroup, messageListRows,
  FILTER_EMPTY, FILTER_LABEL, newInvitationCount, notificationFilterCounts, notificationGroup, shownMessageFilters, type PanelEntry, type RestedRow,
} from '../../src/features/messages/filters';
import type { ReceiptRow } from '../../src/features/messages/receipts';
import type { TitleNotice } from '../../src/features/titles/title-notices';
import { inviteText, requestText } from '../../src/features/friends/friend-text';
import { partyInviteText } from '../../src/features/dungeon/party-text';

const message = (id: number, publishedAtMs: number, over: Partial<GameMessage> = {}) =>
  ({ id, kind: 'patch-notes', title: `Message ${id}`, preview: 'Preview', body: [{ p: 'Text' }], action: null, publishedAtMs, patch: null, ...over }) as GameMessage & { patch: string | null };
const inbox = (over: Partial<Inbox> = {}): Inbox => ({ unread: 0, readIds: [], sinceMs: 1_000, newNotifications: 0, notificationsSeenMs: 0,
  invitationsSeenMs: 0, ...over });
const result = (n: number, settledAtMs: number, kind: GameNotification['kind'] = 'training'): GameNotification => ({
  activityId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, kind, settledAtMs, destination: null, levelAfter: null,
  summary: { activityId: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`, resolvedKind: 'training', result: 'completed', success: true,
    rewards: { money: 0, renown: 0, xp: 0, attributePoints: 1, items: [], overflowMoney: 0 }, receiptId: `00000000-0000-4000-9000-${String(n).padStart(12, '0')}`,
    settledAtMs, replayExpiry: { state: 'expired' } },
});
const friend = (id: string, name: string, status: FriendRow['status'], createdAtMs: number): FriendRow =>
  ({ id, player: { gladiatorId: `g-${id}` as FriendRow['player']['gladiatorId'], name }, createdAtMs, status });
const invite = (id: string, inviterName: string, dungeonId: string, createdAtMs: number) =>
  ({ id, partyId: `p-${id}`, slotIndex: 0, version: 1, inviterName, createdAtMs, dungeonId }) as DungeonPartyInvite;
const receipt: ReceiptRow = { id: 'receipt:1', kind: 'receipt', title: 'Receipt', preview: 'p', body: [{ p: 'p' }], publishedAtMs: 5, patch: null, action: null };
const notice: TitleNotice = { key: 'n', kind: 'earned', atMs: 60, heading: 'h', rows: [] };
const home: HomeNotice = { id: 'h1', hostName: 'Aster', sentAtMs: 70, expiresAtMs: 999 };
const rested: RestedRow = { activityId: 'r', settledAtMs: 15, planned: 'training', destination: null, reason: 'stamina', name: null, rested: true };

const friends = [friend('galen', 'Galen', 'incoming-request', 30), friend('cassia-ready', 'Cassia', 'replay-ready', 40), friend('cassia', 'Cassia', 'incoming-spar', 20)];
const parties = [invite('varro', 'Varro', 'troll-hall', 50), invite('severus', 'Severus', 'ironwake-redoubt', 10), invite('livia', 'Livia', 'cinder-aerie', 25)];

it('the message filters are All, Admin, Patch notes, Receipts and Invitations', () => {
  expect(shownMessageFilters()).toEqual(['all', 'admin', 'patch-notes', 'receipts', 'invitations']);
  expect(shownMessageFilters().map(filter => FILTER_LABEL[filter])).toEqual(['All', 'Admin', 'Patch notes', 'Receipts', 'Invitations']);
});

it('no player-messages count exists', () => {
  expect(Object.keys(messageFilterCounts([], inbox(), 0))).toEqual(['all', 'admin', 'patch-notes', 'receipts', 'invitations']);
  expect(Object.keys(FILTER_EMPTY)).not.toContain('player-messages');
});

it('Social counts no invitation', () => {
  const entries = combineNotificationEntries([], friends, parties, [home]);
  // The replay that is ready and the home invite stay; the friend request, the spar invite and the party and raid invites do not count.
  expect(notificationFilterCounts(entries, 0)).toEqual({ all: 2, training: 0, adventures: 0, arena: 0, titles: 0, social: 2 });
  expect(entries.filter(entry => notificationGroup(entry) === 'social')).toHaveLength(entries.length);
});

it('invitations count against the invitations mark', () => {
  const rows = invitationRows(friends, parties);
  const marks = inbox({ notificationsSeenMs: 9_999, invitationsSeenMs: 25 });
  expect(messageFilterCounts(rows, marks, marks.invitationsSeenMs).invitations).toBe(2);
  expect(newInvitationCount(rows, marks.invitationsSeenMs)).toBe(2);
  expect(newInvitationCount(rows, 0)).toBe(5);
  expect(newInvitationCount(rows, 50)).toBe(0);
});

it('team_replies_group_under_admin', () => {
  const [row] = invitationRows(friends, parties);
  expect(messageGroup(message(1, 1, { kind: 'admin' }))).toBe('admin');
  expect(messageGroup(message(2, 1, { kind: 'team-reply' }))).toBe('admin');
  expect(messageGroup(message(3, 1))).toBe('patch-notes');
  expect(messageGroup(receipt)).toBe('receipts');
  expect(messageGroup(row)).toBe('invitations');
});

it('invitations_keep_pending_rows_only_newest_first', () => {
  const rows = invitationRows(friends, parties);
  expect(rows.map(row => row.id)).toEqual(['party:varro', 'friend:galen', 'party:livia', 'spar:cassia', 'party:severus']);
  expect(rows.map(row => row.invite)).toEqual(['party', 'friend', 'raid', 'spar', 'raid']);
  expect(rows[0].text).toBe(partyInviteText('Varro', 'troll-hall'));
  expect(rows[1].text).toBe(requestText('Galen'));
  expect(rows[3].text).toBe(inviteText('Cassia'));
  expect(rows[1].context).toBe('Add Galen to your friends list.');
  expect(rows[3].context).toBe('Friendly spar. No stamina, schedule slot, rewards or rating changes.');
  expect(rows[0].context).toBe('Opens the invite to check the time, stamina and difficulty.');
  expect(messageListRows([message(1, 35)], rows).map(row => row.id)).toEqual(['party:varro', '1', 'friend:galen', 'party:livia', 'spar:cassia', 'party:severus'].map(id => id === '1' ? 1 : id));
});

it('the_cinder_aerie_is_a_raid_invite', () => {
  expect(inviteLabel(invite('a', 'A', 'cinder-aerie', 1))).toBe('Raid invite');
  expect(inviteLabel(invite('b', 'B', 'troll-hall', 1))).toBe('Dungeon invite');
});

it('notification_groups_follow_the_handoff', () => {
  const r = (kind: GameNotification['kind']): PanelEntry => ({ kind: 'result', result: result(1, 1, kind) });
  expect(notificationGroup(r('training'))).toBe('training');
  expect(notificationGroup({ kind: 'result', result: rested })).toBe('training');
  for (const kind of ['expedition', 'dungeon', 'deep'] as const) expect(notificationGroup(r(kind))).toBe('adventures');
  for (const kind of ['arena', 'tournament'] as const) expect(notificationGroup(r(kind))).toBe('arena');
  expect(notificationGroup({ kind: 'notice', notice })).toBe('titles');
  expect(notificationGroup({ kind: 'social', row: friends[0], copy: { text: 't', action: 'a' } })).toBe('social');
  expect(notificationGroup({ kind: 'dungeon-invite', row: parties[0] })).toBe('social');
  expect(notificationGroup({ kind: 'home-invite', row: home })).toBe('social');
});

it('combine_keeps_todays_order', () => {
  const results: PanelEntry[] = [{ kind: 'result', result: result(1, 10) }, { kind: 'notice', notice }];
  const merged = combineNotificationEntries(results, [friends[0]], [parties[0]], [home]);
  expect(merged.map(entryAtMs)).toEqual([70, 60, 50, 30, 10]);
  expect(merged.map(entry => entry.kind)).toEqual(['home-invite', 'notice', 'dungeon-invite', 'social', 'result']);
});

it('counts_are_new_rows_over_loaded_rows', () => {
  const rows = messageListRows([message(1, 2_000, { kind: 'admin' }), message(2, 2_100, { kind: 'admin' }), message(3, 2_200, { id: 3 }), receipt], [])
   
    .concat(invitationRows([friend('x', 'X', 'incoming-request', 100)], [invite('y', 'Y', 'troll-hall', 5_000)]));
  expect(messageFilterCounts(rows, inbox({ readIds: [3] }), 1_000)).toEqual({ all: 3, admin: 2, 'patch-notes': 0, receipts: 0, invitations: 1 });
  const entries = combineNotificationEntries([{ kind: 'result', result: result(1, 100) }, { kind: 'result', result: result(2, 10, 'arena') }, { kind: 'notice', notice }], [friends[0]], [], [home]);
  expect(notificationFilterCounts(entries, 25)).toEqual({ all: 3, training: 1, adventures: 0, arena: 0, titles: 1, social: 1 });
  expect(notificationFilterCounts(entries, 0).arena).toBe(1);
});

it('summaries_name_the_filter', () => {
  expect(filterSummary('admin', 'messages', 3, 1)).toBe('Admin · 3 items · 1 new');
  expect(filterSummary('receipts', 'messages', 2, 0)).toBe('Receipts · 2 items');
  expect(filterSummary('arena', 'notifications', 1, 0)).toBe('Arena · 1 item · nothing new');
  expect(filterSummary('patch-notes', 'messages', 4, 0)).toBe('Patch notes · 4 items · all read');
});

it('all_summary_is_todays_without_invitations', () => {
  expect(allMessagesSummary(3, 0, 2)).toBe('3 messages · 2 new');
  expect(allMessagesSummary(1, 0, 0)).toBe('1 message · all read');
  expect(allMessagesSummary(12, 2, 3)).toBe('12 messages · 2 invitations · 3 new');
});
