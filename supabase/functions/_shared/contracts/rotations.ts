import type { ActivityChoice, ApiErrorCode, OperationId, Phase, Schedule } from './commands.ts';
import { DEEP_DEPTHS } from '../domain/catalog-v2.ts';
import { RULES_V4 } from '../domain/rules-v4.ts';
import { choiceAllowedInPhase, scheduledChoiceShape } from '../domain/schedule-choice.ts';

const phases = RULES_V4.clock.phases;
const maximumSlot = Math.floor(Number.MAX_SAFE_INTEGER / RULES_V4.clock.slotMs) - 1;
export const ROTATION_INTENTS = ['pause', 'keep', 'restart', 'cancel-start'] as const;
export const ROTATION_COMMANDS = ['save-rotation', 'set-rotation-enabled', 'set-day-override'] as const;
export type RotationDays = [Schedule, Schedule, Schedule];
export type RotationCommand = { operationId: OperationId; expectedVersion: number } & (
  | { kind: 'save-rotation'; effectiveSlot: number; days: RotationDays }
  | { kind: 'set-rotation-enabled'; effectiveSlot: number; intent: typeof ROTATION_INTENTS[number] }
  | { kind: 'set-day-override'; slotIndex: number; choice: ActivityChoice | null }
);
export type RotationMutationValue = { version: number; effectiveSlot: number };
export type RotationReadRequest = { kind: 'read-rotations' };
export type RotationRestReason = 'level' | 'disabled' | 'lockout' | 'hard-locked';
export type RotationPlanSource = 'daily' | 'rotation' | 'override' | 'party' | 'deep' | 'raid';
export type RaidCalendarChoice = { kind: 'raid' } & (
  | { content: 'ironwake-redoubt'; mode: 'solo' | 'party'; segment: 1 | 2 }
  | { content: 'cinder-aerie'; mode: 'standard' | 'challenge'; segment: 1 }
);
export type RotationSlotChoice = ActivityChoice | RaidCalendarChoice;
export type RotationSlot = {
  slotIndex: number;
  phase: Phase;
  choice: RotationSlotChoice | null;
  baseChoice: ActivityChoice | null;
  dayChoice: ActivityChoice | null;
  source: RotationPlanSource;
  status: 'future' | 'running' | 'ended' | 'processing';
  /** A future slot can predate the rollout morning even while a new rotation can be scheduled. */
  editable?: boolean;
  restReason?: RotationRestReason | null;
  resolvedKind?: RotationSlotChoice['kind'] | 'tournament' | null;
};
export type RotationCalendarDay = { dayIndex: number; rotationDay: number | null; slots: RotationSlot[] };
export type ScheduleRotationsRead = {
  available: boolean;
  unlocked: boolean;
  version: number;
  dayIndex: number;
  nextMorningSlot: number;
  active: RotationDays | null;
  pending: { effectiveSlot: number; days: RotationDays | null } | null;
  saved: RotationDays | null;
  days: RotationCalendarDay[];
};
export type ScheduleRotationsReadResult = { ok: true; value: ScheduleRotationsRead } | { ok: false; code: ApiErrorCode; retryAfterMs?: number };

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
export const rotationSlotIndex = (value: unknown): value is number => whole(value) && value <= maximumSlot;
export const rotationMorning = (value: unknown): value is number => rotationSlotIndex(value) && value % phases.length === 0;
export const rotationPhase = (slot: number): Phase => phases[slot % phases.length];
export const isRotationCommandKind = (kind: string): kind is RotationCommand['kind'] => ROTATION_COMMANDS.some(value => value === kind);
export const rotationRestReason = (value: unknown): value is RotationRestReason =>
  value === 'level' || value === 'disabled' || value === 'lockout' || value === 'hard-locked';

export function scheduleDayShape(value: unknown): value is Schedule {
  return record(value) && Object.keys(value).length === phases.length && phases.every(phase => {
    const choice = value[phase];
    return Object.hasOwn(value, phase) && scheduledChoiceShape(choice) && choiceAllowedInPhase(phase, choice, RULES_V4);
  });
}

export function rotationDaysShape(value: unknown): value is RotationDays {
  return Array.isArray(value) && value.length === 3 && [...value].every(scheduleDayShape);
}

export function isRotationMutationValue(value: unknown): value is RotationMutationValue {
  return record(value) && Object.keys(value).length === 2 && whole(value.version) && rotationSlotIndex(value.effectiveSlot);
}

/** Dated bookings belong only to owner reads. Rotation and pin commands cannot write them. */
function rotationReadChoice(value: unknown, phase: Phase, source?: RotationPlanSource): boolean {
  if (source === 'raid') {
    if (!record(value) || value.kind !== 'raid' || Object.keys(value).length !== 4) return false;
    const initial = phase === 'afternoon' && value.segment === 1;
    if (value.content === 'ironwake-redoubt') {
      return (value.mode === 'solo' || value.mode === 'party') && (initial || phase === 'evening' && value.segment === 2);
    }
    return value.content === 'cinder-aerie' && initial && (value.mode === 'standard' || value.mode === 'challenge');
  }
  if (source === 'deep' && phase === 'afternoon' && record(value) && value.kind === 'deep') {
    const hasDifficulty = 'difficulty' in value;
    return Object.keys(value).length === 2 + Number(hasDifficulty)
      && Object.hasOwn(value, 'depth') && typeof value.depth === 'number' && Object.hasOwn(DEEP_DEPTHS, value.depth)
      && (!hasDifficulty || Object.hasOwn(value, 'difficulty') && value.difficulty === 'hard');
  }
  return scheduledChoiceShape(value) && choiceAllowedInPhase(phase, value, RULES_V4);
}

function readSlot(value: unknown, slot: number): boolean {
  const phase = rotationPhase(slot);
  const sources = ['daily', 'rotation', 'override', 'party', 'deep', 'raid'] as const;
  const source = record(value) ? sources.find(source => source === value.source) : undefined;
  return record(value) && value.slotIndex === slot && value.phase === phase
    && source !== undefined
    && ['future', 'running', 'ended', 'processing'].some(status => status === value.status)
    && (value.choice === null ? value.status !== 'future' : rotationReadChoice(value.choice, phase, source))
    && (value.baseChoice === null || rotationReadChoice(value.baseChoice, phase))
    && (value.dayChoice === null || rotationReadChoice(value.dayChoice, phase))
    && (value.editable === undefined || typeof value.editable === 'boolean')
    && (value.restReason === undefined || value.restReason === null || rotationRestReason(value.restReason))
    && (value.resolvedKind === undefined || value.resolvedKind === null
      || source === 'raid' && value.resolvedKind === 'raid'
      || ['rest', 'training', 'expedition', 'arena', 'dungeon', 'deep', 'tournament'].some(kind => kind === value.resolvedKind));
}

function readDay(value: unknown, day: number): boolean {
  return record(value) && value.dayIndex === day
    && (value.rotationDay === null || value.rotationDay === 1 || value.rotationDay === 2 || value.rotationDay === 3)
    && Array.isArray(value.slots) && value.slots.length === phases.length
    && [...value.slots].every((slot, index) => readSlot(slot, day * phases.length + index));
}

/** Refuse malformed, sparse, shifted or unbounded calendar data at the owner client boundary. */
export function parseScheduleRotationsRead(value: unknown): ScheduleRotationsRead | null {
  if (!record(value) || typeof value.available !== 'boolean' || typeof value.unlocked !== 'boolean' || !whole(value.version)
    || !whole(value.dayIndex) || !rotationMorning(value.nextMorningSlot) || value.nextMorningSlot !== (value.dayIndex + 1) * phases.length
    || !rotationSlotIndex((value.dayIndex + 4) * phases.length - 1)
    || !(value.active === null || rotationDaysShape(value.active)) || !(value.saved === null || rotationDaysShape(value.saved))
    || !(value.pending === null || record(value.pending) && value.pending.effectiveSlot === value.nextMorningSlot
      && (value.pending.days === null || rotationDaysShape(value.pending.days))) || !Array.isArray(value.days)) return null;
  const firstDay = value.dayIndex;
  if (value.days.length === 0 && (!value.available || !value.unlocked)) return value as ScheduleRotationsRead;
  return value.days.length === 4 && [...value.days].every((day, index) => readDay(day, firstDay + index)) ? value as ScheduleRotationsRead : null;
}
