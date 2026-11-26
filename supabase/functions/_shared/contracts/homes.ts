import type { ApiErrorCode, OperationId } from './commands.ts';
import type { BuiltHomeTier, HomePlacement, HomeTier, HomeTrophyEdit, HomeTrophyId } from '../domain/homes.ts';

export type { HomePlacement, HomeTier, HomeTrophyEdit, HomeTrophyId };

export const HOME_COMMAND_KINDS = ['build-home', 'upgrade-home', 'edit-home-trophy', 'set-home-invitations',
  'send-home-invite', 'decline-home-invite', 'revoke-home-invite'] as const;
export type HomeCommandKind = typeof HOME_COMMAND_KINDS[number];
export function isHomeCommandKind(kind: string): kind is HomeCommandKind {
  return (HOME_COMMAND_KINDS as readonly string[]).includes(kind);
}

export type HomeCommand = { operationId: OperationId } & (
  | { kind: 'build-home'; expectedTier: 0; quoteRevision: number }
  | { kind: 'upgrade-home'; expectedTier: 1 | 2; quoteRevision: number }
  | ({ kind: 'edit-home-trophy'; expectedRevision: number } & HomeTrophyEdit)
  | { kind: 'set-home-invitations'; enabled: boolean }
  | { kind: 'send-home-invite'; targetGladiatorId: string }
  | { kind: 'decline-home-invite' | 'revoke-home-invite'; inviteId: string }
);
export type HomeCommandInput<T = HomeCommand> = T extends HomeCommand ? Omit<T, 'operationId'> : never;
export type HomeStatus = 'built' | 'upgraded' | 'placed' | 'moved' | 'swapped' | 'stored' |
  'opened' | 'closed' | 'invited' | 'revoked' | 'declined' | 'unchanged';
export type HomeCommandValue = { status: HomeStatus; id?: string };

export type HomeQuote = { tier: BuiltHomeTier; gold: number; spots: number; quoteRevision: number };
export type HomeOutboundInvite = { id: string; targetGladiatorId: string; name: string; expiresAtMs: number };
export type HomeOwner = {
  tier: HomeTier;
  revision: number;
  invitationsEnabled: boolean;
  gold: number;
  nextUpgrade: HomeQuote | null;
  earnedTrophyIds: HomeTrophyId[];
  placements: HomePlacement[];
  openInvites: HomeOutboundInvite[];
};
export type HomeGuest = { hostName: string; tier: BuiltHomeTier; placements: HomePlacement[]; expiresAtMs: number; serverTimeMs: number };
export type HomeNotice = { id: string; hostName: string; sentAtMs: number; expiresAtMs: number };
export type HomeNotices = { rows: HomeNotice[]; nextCursor: string | null; unread: { count: number; latestAtMs: number | null } };
export type HomeRead = { kind: 'read-homes' } & (
  | { pane: 'owner' }
  | { pane: 'notifications'; cursor?: string }
  | { pane: 'visit'; targetId: string }
);
export type HomeReadResult = { ok: true; value: HomeOwner | HomeGuest | HomeNotices }
  | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
