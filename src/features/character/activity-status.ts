import type { OwnerState } from '@contracts/reads';
import { RULES_V1 } from '@domain/rules-v1';
import type { ClockMode } from '../../lib/clock-setting';
import { slotTimeText } from '../schedule/slot-time';

export type ActivityStatus = 'scheduled' | 'in-progress' | 'processing' | 'preparing' | 'completed' | 'resting';

/** The existing camp live viewer, only while this owner's expedition or dungeon is active. End is exclusive. */
export function liveActivityScene(activity: OwnerState['currentActivity'], nowMs: number): { kind: 'expedition' | 'dungeon' | 'deep'; activityId: string } | null {
  if (!activity || activity.status !== 'active' || (activity.kind !== 'expedition' && activity.kind !== 'dungeon' && activity.kind !== 'deep')
    || !(activity.startsAtMs <= nowMs && nowMs < activity.endsAtMs)) return null;
  return { kind: activity.kind, activityId: activity.id };
}

/**
 * The owner's own words for its gladiator resting at home (Task 23.9 and its fix round 1): the slot whose boundary returns
 * it (`OwnerState.restingUntilSlot`), its start in the viewer's local time as every slot time is shown (`slotTimeText` against
 * the display time `nowMs`, Task 23.10, in the form `clock` asks for: the device's clock setting, Patch A item 7); or, before
 * that is known (the presence not yet answered), only that it rests, which needs no time. My gladiator, the owner's own
 * Gladiators row and its own profile card all say this, never the public "back when {name}'s owner returns." A time that
 * cannot be shown (`slotTimeText` gives '') also leaves "Resting at home.".
 */
export function ownRestingText(restingUntilSlot: null): string;
export function ownRestingText(restingUntilSlot: number | null, nowMs: number, clock: ClockMode): string;
export function ownRestingText(restingUntilSlot: number | null, nowMs = 0, clock?: ClockMode): string {
  const time = restingUntilSlot === null || !clock ? '' : slotTimeText(restingUntilSlot * SLOT_MS, nowMs, clock);
  return time ? `Resting at home: back on your schedule at ${time}` : 'Resting at home.';
}

/**
 * Patch 1.9 Task 29 (A3, the boundary window): the owner's current activity once the server has processed its slot, else null. For a minute
 * or two after a boundary the owner read already holds the next slot's row (`queued`: the server prepares it, and may already have resolved
 * it to a Rest) while the published world still shows the previous slot. The boundary makes the row active in the same transaction that
 * moves `processedSlotIndex` and publishes the world, so `queued` is exactly "not processed yet": the screens that name what the gladiator
 * does use this and keep the settled state until then, never contradicting the world.
 */
export function settledActivity(owner: Pick<OwnerState, 'currentActivity'>): OwnerState['currentActivity'] {
  const activity = owner.currentActivity;
  return activity && activity.status !== 'queued' ? activity : null;
}

const PROCESSING = { status: 'processing', label: 'Processing results', endsAtMs: null } as const;
const PREPARING = { status: 'preparing', label: 'Preparing your next activity', endsAtMs: null } as const;
const SLOT_MS = RULES_V1.clock.slotMs;

/**
 * The owner's activity line at display time `nowMs`, in the server's current slot. The server settles a slot's results
 * and publishes the next activity a little after each boundary, and `processedSlotIndex` reaches the current slot only
 * then. Until it does, a delay reads as one, never as a result: an ended activity that is not completed is "Processing
 * results", and a completed one is followed by "Preparing your next activity" (also shown while no activity has been
 * published). Otherwise the label follows the activity's times: Scheduled, In progress, then Completed. `endsAtMs` is the
 * activity's end while it is scheduled or in progress, and null otherwise.
 *
 * The current slot is the later of `slotIndex` (the last revision read's, up to 30 s old) and the slot of `nowMs`, so a
 * slot index read before the boundary never shows an ended activity as Completed.
 *
 * A gladiator resting at home (Task 23.9; Task 23.8's `restingUntilSlot`, set once its owner has signalled) reads
 * `ownRestingText` until the current slot reaches that slot: "Resting at home: back on your schedule at {time}". From then
 * its schedule applies again. With `resting` (its own public actor rests at home; fix round 1), before that slot is known
 * and while the current slot is still its resting slot, it reads "Resting at home." rather than a preparation.
 */
export function activityStatus(owner: Pick<OwnerState, 'currentActivity' | 'processedSlotIndex'> & Partial<Pick<OwnerState, 'restingUntilSlot'>>, slotIndex: number,
  nowMs: number, options: { resting?: boolean; clock: ClockMode }): { status: ActivityStatus; label: string; endsAtMs: number | null } {
  const activity = owner.currentActivity;
  const current = Math.max(slotIndex, Math.floor(nowMs / SLOT_MS));
  const back = owner.restingUntilSlot ?? null;
  if (back !== null && current < back) return { status: 'resting', label: ownRestingText(back, nowMs, options.clock), endsAtMs: null };
  const behind = owner.processedSlotIndex < current;
  if (options.resting && !activity && back === null && !behind) return { status: 'resting', label: ownRestingText(null), endsAtMs: null };
  if (!activity) return { ...PREPARING };
  // Patch 1.9 Task 29 (A3): the next slot's row while the server still prepares it (`queued`, its slot not processed) is not running yet.
  if (behind && activity.status === 'queued') return { ...PREPARING };
  const ended = nowMs >= activity.endsAtMs;
  if (behind && ended && activity.status !== 'completed') return { ...PROCESSING };
  if (behind && activity.status === 'completed') return { ...PREPARING };
  if (nowMs < activity.startsAtMs) return { status: 'scheduled', label: 'Scheduled', endsAtMs: activity.endsAtMs };
  if (!ended) return { status: 'in-progress', label: 'In progress', endsAtMs: activity.endsAtMs };
  return { status: 'completed', label: 'Completed', endsAtMs: null };
}
