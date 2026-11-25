import type { FriendRow } from '@contracts/friends';

export const SPAR_COST = 'Free: no stamina, no schedule slot, no rewards.';
export const FRIENDLY_SPAR = 'Friendly spar';
export const SPAR_NO_REWARDS = 'No rewards or rating changes.';
export const REQUEST_CLOSED = 'This request is no longer open.';
export const INVITE_CLOSED = 'This spar invite is no longer open.';
export const REPLAY_CLOSED = 'Replay no longer kept.';
export const REPLAY_ERROR = 'Could not load the replay. Try again.';
export const SAVE_ERROR = 'Could not save. Try again.';

export function socialError(code: string, kind: string): string {
  switch (code) {
    case 'expired':
    case 'not-found':
      return kind.includes('spar') ? INVITE_CLOSED : REQUEST_CLOSED;
    case 'player-unavailable': return 'This player is unavailable.';
    case 'friends-full': return 'Friends list is full.';
    case 'requests-full': return 'Too many open requests.';
    case 'daily-limit':
    case 'action-limit':
    case 'rate-limited': return 'Try again later.';
    default: return SAVE_ERROR;
  }
}

export const requestText = (name: string) => `${name} sent you a friend request.`;
export const inviteText = (name: string) => `${name} invited you to spar.`;
export const sparText = (name: string) => `Spar with ${name}`;
export const blockText = (name: string) => `Block ${name}?`;
export const BLOCK_DESCRIPTION = 'You won’t get friend requests or spar invites from this player.';

export function friendNotice(row: FriendRow): { text: string; action: string } | null {
  switch (row.status) {
    case 'incoming-request': return { text: requestText(row.player.name), action: 'See request' };
    case 'incoming-spar': return { text: inviteText(row.player.name), action: 'See invite' };
    case 'replay-ready': return { text: sparText(row.player.name), action: 'Watch replay' };
    default: return null;
  }
}
