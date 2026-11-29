import type { ActivityId, ApiErrorCode, DungeonMode, HardDifficulty, DungeonSiteId, GladiatorId, OperationId } from './commands.ts';
import type { PveRoleSummary } from './roles.ts';
import type { RaidContent } from './raids.ts';

export type DatedPartyDestination = DungeonSiteId | RaidContent;
export type DatedPartyChoice = { dungeonMode?: DungeonMode } & (
  | { dungeonId: DungeonSiteId; difficulty?: HardDifficulty }
  | { dungeonId: RaidContent; difficulty?: never }
);

export const DUNGEON_PARTY_COMMAND_KINDS = [
  'create-dungeon-party', 'invite-to-dungeon-party', 'answer-dungeon-party-invite',
  'cancel-dungeon-party-invite', 'leave-dungeon-party', 'cancel-dungeon-party',
] as const;
type DungeonPartyCommandKind = typeof DUNGEON_PARTY_COMMAND_KINDS[number];
type PartyRevision = { partyId: string; expectedVersion: number };

export type DungeonPartyCommand = { operationId: OperationId } & (
  | ({ kind: 'create-dungeon-party'; slotIndex: number; targetGladiatorId: GladiatorId } & DatedPartyChoice)
  | ({ kind: 'invite-to-dungeon-party'; targetGladiatorId: GladiatorId } & PartyRevision)
  | { kind: 'answer-dungeon-party-invite'; inviteId: string; expectedVersion: number; decision: 'accept' | 'decline' }
  | ({ kind: 'cancel-dungeon-party-invite'; inviteId: string } & PartyRevision)
  | ({ kind: 'leave-dungeon-party' } & PartyRevision)
  | ({ kind: 'cancel-dungeon-party' } & PartyRevision)
);
export type DungeonPartyCommandValue = { id: string; status: 'pending' | 'accepted' | 'closed' | 'cancelled' };

export type DungeonPartiesReadRequest = { kind: 'read-dungeon-parties'; targetId?: string };
export type DungeonPartyFriend = { gladiatorId: GladiatorId; name: string; level: number };
export type DungeonPartyMember = { inviteId: string; gladiatorId: GladiatorId; name: string;
  status: 'leader' | 'pending' | 'accepted'; pveRole?: PveRoleSummary | null };
export type DungeonParty = DatedPartyChoice & {
  id: string; slotIndex: number; version: number; members: DungeonPartyMember[];
};
export type DungeonPartyInvite = DatedPartyChoice & {
  id: string; partyId: string; slotIndex: number; version: number; inviterName: string; createdAtMs: number;
};
export type DungeonPartyDeparture = DatedPartyChoice & {
  challengeFallback?: boolean; restReason?: 'hard-locked'; slotIndex: number; activityId: ActivityId | null;
  status: 'preparing' | 'entering' | 'regrouped' | 'rest' | 'cancelled';
  members?: { gladiatorId: GladiatorId; name: string; pveRole: PveRoleSummary | null }[];
};
export type DungeonPartiesRead = {
  slotIndex: number; party: DungeonParty | null; invites: DungeonPartyInvite[];
  friends: DungeonPartyFriend[]; departure: DungeonPartyDeparture | null;
  ownPveRole?: PveRoleSummary | null;
};
export type DungeonPartiesReadResult = { ok: true; value: DungeonPartiesRead }
  | { ok: false; code: ApiErrorCode; retryAfterMs?: number };

export function isDungeonPartyCommandKind(kind: string): kind is DungeonPartyCommandKind {
  return (DUNGEON_PARTY_COMMAND_KINDS as readonly string[]).includes(kind);
}
