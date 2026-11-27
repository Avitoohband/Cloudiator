import type { ActivityId, ApiErrorCode, OperationId } from './commands.ts';
import type { BoundDropConversion, PartyBattleLog } from './events.ts';

export const RAID_CONTENT = ['ironwake-redoubt', 'cinder-aerie'] as const;
export type RaidContent = typeof RAID_CONTENT[number];
export type RaidMode = 'solo' | 'party' | 'standard' | 'challenge';
export type RaidQuestStep = 0 | 1 | 2 | 3 | 4;
export const RAID_QUEST_ID = 'save-prince-tavin';

export type RaidsCommand = { operationId: OperationId } & (
  | { kind: 'plan-solo-raid'; slotIndex: number }
  | { kind: 'cancel-raid'; slotIndex: number; expectedVersion: number }
  | { kind: 'accept-quest' | 'finish-quest'; questId: typeof RAID_QUEST_ID }
);
export type RaidReadRequest = { kind: 'read-raids' } | { kind: 'read-raid-run'; activityId: ActivityId };
export type RaidCueId = 'chain-warning' | 'chain-sweep' | 'breath-warning' | 'breath' | 'wing-warning' | 'wing-sweep'
  | 'guard-open' | 'guard-close';
export type RaidCue = { elapsedMs: number; cue: RaidCueId };
export type RaidFight = { ordinal: number; offsetMs: number; won: boolean; log: PartyBattleLog; cues: readonly RaidCue[] };
export type RaidLiveFight = RaidFight | (Omit<RaidFight, 'won' | 'log'> & { won: null;
  log: Omit<PartyBattleLog, 'winnerSide' | 'victoryReason' | 'tieBreakReason' | 'finalHp'> });
export type RaidBooking = { content: RaidContent; mode: RaidMode; slotIndex: number; version: number };
export type RaidRewardSummary = { xp: number; money: number; loot: readonly { catalogId: string; catalogVersion: string; quantity: number }[];
  overflowSalvage?: number; boundOverflow?: readonly BoundDropConversion[] };
export type RaidResultSummary = { activityId: ActivityId; content: RaidContent; mode: RaidMode; startSlotIndex: number;
  result: 'victory' | 'defeat'; rewards: RaidRewardSummary; replayExpiresAtMs?: number;
  chestStatus?: 'opened' | 'already-opened' | 'missed-boss' | 'lost' };
export type RaidOwnerRead = {
  slotIndex: number; weekStartMs: number; resetAtMs: number;
  raid: { startsUsed: number; cleared: boolean }; aerie: { chestTaken: boolean };
  booking: RaidBooking | null; questStep: RaidQuestStep; activeActivityId: ActivityId | null;
  results: readonly RaidResultSummary[]; rested?: 'raid' | 'aerie' | null;
};
export type RaidRunRead = {
  activityId: ActivityId; runId: string; content: RaidContent; mode: RaidMode; startSlotIndex: number; endAtMs: number;
  stage: 'active' | 'victory' | 'defeat'; stages: readonly RaidLiveFight[];
};
export type RaidReadResult<T extends RaidOwnerRead | RaidRunRead> = { ok: true; value: T }
  | { ok: false; code: ApiErrorCode; retryAfterMs?: number };
