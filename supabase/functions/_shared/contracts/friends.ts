import type { Appearance } from '../domain/appearance.ts';
import type { ApiErrorCode, GladiatorId, OperationId } from './commands.ts';
import type { BattleLog } from './events.ts';

const targetKinds = ['send-friend-request', 'remove-friend', 'block-player', 'unblock-player', 'send-spar-invite'] as const;
export const FRIEND_COMMAND_KINDS = [...targetKinds, 'respond-to-friend-request', 'cancel-friend-request', 'respond-to-spar-invite', 'cancel-spar-invite'] as const;
export type FriendCommandKind = typeof FRIEND_COMMAND_KINDS[number];
type Decision = 'accept' | 'decline';
type TargetCommand = { [Kind in typeof targetKinds[number]]: { kind: Kind; targetGladiatorId: GladiatorId } }[typeof targetKinds[number]];

export type FriendCommand = { operationId: OperationId } & (
  | TargetCommand
  | { kind: 'respond-to-friend-request'; requestId: string; decision: Decision }
  | { kind: 'cancel-friend-request'; requestId: string }
  | { kind: 'respond-to-spar-invite'; sparId: string; decision: Decision }
  | { kind: 'cancel-spar-invite'; sparId: string }
);
export type FriendCommandValue = { id: string; status: 'pending' | 'accepted' | 'closed' | 'blocked' | 'unblocked' };

export const FRIENDS_PANES = ['friends', 'requests', 'spars', 'blocked', 'notifications'] as const;
export type FriendsPane = typeof FRIENDS_PANES[number];
export type FriendsPageOptions = { cursor?: string; targetId?: never } | { cursor?: never; targetId?: string };
export type FriendsRead =
  | ({ kind: 'read-friends'; pane: FriendsPane } & FriendsPageOptions)
  | { kind: 'read-friends'; pane: 'profile'; targetId: GladiatorId; cursor?: never }
  | { kind: 'read-spar-replay'; sparId: string };

export type FriendPlayer = { gladiatorId: GladiatorId; name: string };
export type FriendRow = { id: string; player: FriendPlayer; createdAtMs: number;
  openSpar?: { id: string; direction: 'incoming' | 'outgoing' };
  status: 'friend' | 'blocked' | 'incoming-request' | 'outgoing-request' | 'incoming-spar' | 'outgoing-spar' | 'preparing' | 'replay-ready' | 'replay-failed' };
export type FriendsPage = { rows: FriendRow[]; nextCursor: string | null;
  /** The complete unread total and its latest timestamp, returned on the first Notifications page. */
  notificationUnread?: { count: number; newestAtMs: number | null } };
export type FriendProfile = { status: 'available' | 'unavailable' | 'friend' | 'blocked' | 'incoming-request' | 'outgoing-request'; requestId: string | null };
export type FriendSparReplay = { id: string; log: BattleLog; looks: Record<GladiatorId, Appearance | null> };
export type FriendsReadResult = { ok: true; value: FriendsPage | FriendProfile | FriendSparReplay }
  | { ok: false; code: ApiErrorCode; retryAfterMs?: number };

export function isFriendCommandKind(kind: string): kind is FriendCommandKind {
  return (FRIEND_COMMAND_KINDS as readonly string[]).includes(kind);
}
