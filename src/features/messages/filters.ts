import type { FriendRow } from '@contracts/friends';
import type { DungeonPartyInvite } from '@contracts/parties';
import type { HomeNotice } from '@contracts/homes';
import type { GameNotification, Inbox } from '@contracts/reads';
import type { RestedActivity } from '../../lib/api/reads';
import { requestText, inviteText, friendNotice } from '../friends/friend-text';
import { partyInviteText } from '../dungeon/party-text';
import { raidSite } from '../raids/raid-state';
import type { NotificationEntry } from '../titles/title-notices';
import { isUnread } from './messages';
import type { MessageRow } from './receipts';

// 2.0.4 part 2: the pure rules behind the filter chips of the Messages and Notifications tabs and the Invitations filter. Counts cover only
// the rows loaded so far. 2.0.9: invitations count in Messages only, against their own seen mark; Notifications › Social lists them
// uncounted.
export const MESSAGE_FILTERS = ['all', 'admin', 'patch-notes', 'receipts', 'invitations'] as const;
export type MessageFilter = typeof MESSAGE_FILTERS[number];
export const NOTIFICATION_FILTERS = ['all', 'training', 'adventures', 'arena', 'titles', 'social'] as const;
export type NotificationFilter = typeof NOTIFICATION_FILTERS[number];

export const FILTER_LABEL: Record<MessageFilter | NotificationFilter, string> = {
  all: 'All', admin: 'Admin', 'patch-notes': 'Patch notes', receipts: 'Receipts', invitations: 'Invitations',
  training: 'Training', adventures: 'Adventures', arena: 'Arena', titles: 'Titles', social: 'Social',
};
export const FILTER_EMPTY: Record<Exclude<MessageFilter | NotificationFilter, 'all'>, string> = {
  admin: 'No Admin messages yet.', 'patch-notes': 'No patch notes yet.', receipts: 'No receipts yet.', invitations: 'No open invitations.',
  training: 'No Training results yet.', adventures: 'No adventure results yet.',
  arena: 'No Arena results yet.', titles: 'No title notices yet.', social: 'No social notices yet.',
};

export const shownMessageFilters = (): MessageFilter[] => [...MESSAGE_FILTERS];

export type InvitationKind = 'friend' | 'spar' | 'party' | 'raid';
export type InvitationRow = { id: string; kind: 'invitation'; invite: InvitationKind; name: string; text: string; context: string; publishedAtMs: number;
  friend?: FriendRow; party?: DungeonPartyInvite };
export type ListedRow = MessageRow | InvitationRow;

const byTime = (a: { publishedAtMs: number; id: string | number }, b: { publishedAtMs: number; id: string | number }) =>
  b.publishedAtMs - a.publishedAtMs || String(a.id).localeCompare(String(b.id));

/** The open invitations (friend requests, spar invites, party and raid invites), newest first. Anything else in a friend row is not an invitation. */
export function invitationRows(friends: readonly FriendRow[], parties: readonly DungeonPartyInvite[]): InvitationRow[] {
  const rows: InvitationRow[] = [];
  for (const friend of friends) {
    const name = friend.player.name;
    if (friend.status === 'incoming-request') rows.push({ id: `friend:${friend.id}`, kind: 'invitation', invite: 'friend', name, text: requestText(name),
      context: `Add ${name} to your friends list.`, publishedAtMs: friend.createdAtMs, friend });
    else if (friend.status === 'incoming-spar') rows.push({ id: `spar:${friend.id}`, kind: 'invitation', invite: 'spar', name, text: inviteText(name),
      context: 'Friendly spar. No stamina, schedule slot, rewards or rating changes.', publishedAtMs: friend.createdAtMs, friend });
  }
  for (const party of parties) rows.push({ id: `party:${party.id}`, kind: 'invitation', invite: raidSite(party.dungeonId) ? 'raid' : 'party', name: party.inviterName,
    text: partyInviteText(party.inviterName, party.dungeonId), context: 'Opens the invite to check the time, stamina and difficulty.', publishedAtMs: party.createdAtMs, party });
  return rows.sort(byTime);
}

/** How many of these invitations are newer than the invitations mark. */
export const newInvitationCount = (rows: readonly InvitationRow[], invitationsSeenMs: number): number =>
  rows.filter(row => row.publishedAtMs > invitationsSeenMs).length;

/** The time showing these invitations marks them seen up to: the newest listed one, on the server's clock; null with none. */
export const invitationsMark = (rows: readonly InvitationRow[]): number | null =>
  rows.length ? Math.max(...rows.map(row => row.publishedAtMs)) : null;

/** A friend row that is an open invitation (a friend request or a spar invite), not a notice such as a ready replay. */
export const isFriendInvitation = (row: FriendRow): boolean => row.status === 'incoming-request' || row.status === 'incoming-spar';

/** The times of the friend and home notices the notifications mark covers. An invitation is left out: it is seen in Messages. */
export const noticeTimes = (socials: readonly FriendRow[], homes: readonly HomeNotice[]): number[] =>
  [...socials.filter(row => !isFriendInvitation(row)).map(row => row.createdAtMs), ...homes.map(row => row.sentAtMs)];

export const messageListRows = (rows: readonly MessageRow[], invitations: readonly InvitationRow[]): ListedRow[] => [...rows, ...invitations].sort(byTime);

export function messageGroup(row: ListedRow): Exclude<MessageFilter, 'all'> {
  if (row.kind === 'invitation') return 'invitations';
  if (row.kind === 'receipt') return 'receipts';
  return row.kind === 'patch-notes' ? 'patch-notes' : 'admin';
}

/** A settled rest that replaced a planned activity, as a row of the Notifications list. */
export type RestedRow = RestedActivity & { settledAtMs: number; rested: true };
export type PanelEntry = NotificationEntry<GameNotification | RestedRow>
  | { kind: 'social'; row: FriendRow; copy: { text: string; action: string } }
  | { kind: 'dungeon-invite'; row: DungeonPartyInvite }
  | { kind: 'home-invite'; row: HomeNotice };

export const entryAtMs = (entry: PanelEntry): number => entry.kind === 'home-invite' ? entry.row.sentAtMs
  : entry.kind === 'social' || entry.kind === 'dungeon-invite' ? entry.row.createdAtMs
  : entry.kind === 'notice' ? entry.notice.atMs : entry.result.settledAtMs;

/** The panel's merge: the results and notices, the friend notices, the party invites and the home invites, newest first. */
export function combineNotificationEntries(results: readonly PanelEntry[], socials: readonly FriendRow[], parties: readonly DungeonPartyInvite[], homes: readonly HomeNotice[]): PanelEntry[] {
  const socialEntries = socials.flatMap(row => {
    const copy = friendNotice(row);
    return copy ? [{ kind: 'social' as const, row, copy }] : [];
  });
  const combined: PanelEntry[] = [...results, ...socialEntries, ...parties.map(row => ({ kind: 'dungeon-invite' as const, row })), ...homes.map(row => ({ kind: 'home-invite' as const, row }))];
  return combined.sort((a, b) => entryAtMs(b) - entryAtMs(a));
}

export function notificationGroup(entry: PanelEntry): Exclude<NotificationFilter, 'all'> {
  if (entry.kind === 'notice') return 'titles';
  if (entry.kind !== 'result') return 'social';
  if ('rested' in entry.result) return 'training';
  switch (entry.result.kind) {
    case 'training': return 'training';
    case 'arena': case 'tournament': return 'arena';
    default: return 'adventures';
  }
}

export function messageFilterCounts(rows: readonly ListedRow[], inbox: Inbox, invitationsSeenMs: number): Record<MessageFilter, number> {
  const counts: Record<MessageFilter, number> = { all: 0, admin: 0, 'patch-notes': 0, receipts: 0, invitations: 0 };
  for (const row of rows) {
    const fresh = row.kind === 'invitation' ? row.publishedAtMs > invitationsSeenMs : row.kind === 'receipt' ? false : isUnread(row, inbox);
    if (!fresh) continue;
    counts[messageGroup(row)] += 1;
    counts.all += 1;
  }
  return counts;
}

export function notificationFilterCounts(entries: readonly PanelEntry[], seenMs: number): Record<NotificationFilter, number> {
  const counts: Record<NotificationFilter, number> = { all: 0, training: 0, adventures: 0, arena: 0, titles: 0, social: 0 };
  for (const entry of entries) {
    const invitation = entry.kind === 'dungeon-invite' || (entry.kind === 'social' && isFriendInvitation(entry.row));
    if (invitation || entryAtMs(entry) <= seenMs) continue;
    counts[notificationGroup(entry)] += 1;
    counts.all += 1;
  }
  return counts;
}

const counted = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "Admin · 3 items · 1 new". Receipts have no read state, so nothing follows their count. */
export function filterSummary(filter: Exclude<MessageFilter | NotificationFilter, 'all'>, tab: 'messages' | 'notifications', count: number, fresh: number): string {
  const head = `${FILTER_LABEL[filter]} · ${counted(count, 'item')}`;
  if (fresh > 0) return `${head} · ${fresh} new`;
  if (filter === 'receipts') return head;
  return `${head} · ${tab === 'messages' && filter !== 'invitations' ? 'all read' : 'nothing new'}`;
}

/** The All tab's line: today's "3 messages · 2 new" while no invitation is listed. */
export function allMessagesSummary(messageCount: number, invitationCount: number, fresh: number): string {
  const listed = invitationCount > 0 ? `${counted(messageCount, 'message')} · ${counted(invitationCount, 'invitation')}` : counted(messageCount, 'message');
  return `${listed} · ${fresh > 0 ? `${fresh} new` : 'all read'}`;
}

export const inviteLabel = (row: DungeonPartyInvite): 'Raid invite' | 'Dungeon invite' => (raidSite(row.dungeonId) ? 'Raid invite' : 'Dungeon invite');
