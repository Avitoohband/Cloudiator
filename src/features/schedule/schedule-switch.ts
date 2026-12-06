// The schedule switch (approved 2026-12-06, idea 164): Schedule's three tabs, Regular schedule, Rotation and Day plans. The plan that
// runs today (the Regular schedule or the rotation) is "In use"; the other has one button that uses it from the next game morning, and
// while that switch waits, one button takes it back. Every button maps onto an existing rotation command:
// - Use Regular schedule = `pause` (the rotation stops from the next game morning; the rotation and any waiting edit stay saved);
// - Use rotation = `restart` (the saved rotation starts the next game morning at Day 1);
// - Keep rotation = `keep` (a waiting pause is taken back); Keep Regular schedule = `cancel-start` (a waiting start is taken back).
// A brand-new rotation saved on the Regular schedule starts by itself the next game morning, as before. Saving a rotation that is not in
// use keeps it not in use: the save is followed by the command that puts the plan in use back (`keepAfterSave`).
import type { RotationDays, RotationPlanSource, ScheduleRotationsRead } from '@contracts/rotations';

export type PlanName = 'regular' | 'rotation';
export type PlanState = {
  /** The plan that runs today. */
  inUse: PlanName;
  /** The plan that takes over the next game morning, while a switch waits (null when none waits). */
  next: PlanName | null;
  /** Today's rotation day (1 to 3) while the rotation runs today, else null. */
  today: number | null;
  /** Whether a rotation is saved, so there is one to use. */
  saved: boolean;
};
type PlanRead = Pick<ScheduleRotationsRead, 'active' | 'pending' | 'saved' | 'days' | 'dayIndex'>;

export function planState(read: PlanRead): PlanState {
  const inUse: PlanName = read.active ? 'rotation' : 'regular';
  // A waiting edit of the rotation in use (pending days while active) is not a switch.
  const next: PlanName | null = !read.pending ? null : read.active ? read.pending.days ? null : 'regular' : read.pending.days ? 'rotation' : null;
  const today = read.active ? read.days.find(day => day.dayIndex === read.dayIndex)?.rotationDay ?? null : null;
  return { inUse, next, today, saved: !!(read.saved ?? read.active ?? read.pending?.days) };
}

/** The command behind "Use Regular schedule" or "Use rotation": null with nothing to use or while a switch already waits. */
export function switchIntent(state: PlanState): 'pause' | 'restart' | null {
  if (state.next) return null;
  return state.inUse === 'rotation' ? 'pause' : state.saved ? 'restart' : null;
}

/** The command behind "Keep rotation" or "Keep Regular schedule", which takes a waiting switch back. */
export function undoIntent(state: PlanState): 'keep' | 'cancel-start' | null {
  return state.next === 'regular' ? 'keep' : state.next === 'rotation' ? 'cancel-start' : null;
}

/**
 * After saving a rotation, the command that keeps the plan in use: a saved rotation not in use stays not in use (the save would start it),
 * and a waiting switch to the Regular schedule keeps waiting (the save would take it back). A brand-new rotation starts by itself.
 */
export function keepAfterSave(state: PlanState): 'cancel-start' | 'pause' | null {
  if (state.inUse === 'regular' && !state.next && state.saved) return 'cancel-start';
  return state.inUse === 'rotation' && state.next === 'regular' ? 'pause' : null;
}

/**
 * The rotation the Rotation tab shows and edits: a waiting edit, the rotation that runs, or the one kept for later. While a switch to the
 * Regular schedule waits, that is the kept rotation (which keeps a waiting edit made before the switch), the one "Use rotation" brings back.
 */
export function templateOf(read: Pick<ScheduleRotationsRead, 'active' | 'pending' | 'saved'>): RotationDays | null {
  if (read.pending?.days) return read.pending.days;
  if (read.pending && read.active) return read.saved ?? read.active;
  return read.active ?? read.saved;
}

/** Day plans: where a slot comes from. */
export function sourceText(source: RotationPlanSource, rotationDay: number | null): string {
  switch (source) {
    case 'daily': return 'Regular schedule';
    case 'rotation': return rotationDay ? `Rotation · Day ${rotationDay}` : 'Rotation';
    case 'override': return 'Changed for this slot';
    case 'party': return 'Booked: dungeon party';
    case 'deep': return 'Booked: The Deep';
    case 'raid': return 'Booked: raid';
  }
}

/** The plan a day's slots come from, as a changed or booked slot names what it replaces. */
export const planOfDay = (rotationDay: number | null) => rotationDay ? `Rotation day ${rotationDay}` : 'Regular schedule';
/** "Change this slot": the button that clears a one-time change. */
export const clearLabel = (rotationDay: number | null) => `Use ${planOfDay(rotationDay)}`;
export const backOnBase = (rotationDay: number | null) => `This slot is back on ${rotationDay ? planOfDay(rotationDay) : 'the Regular schedule'}.`;

/** Roughly how long until a time `ms` away: "in about 4 hours", "in about 45 minutes"; '' when it cannot be told. */
export function aboutText(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  const minutes = Math.max(1, Math.round(ms / 60_000));
  if (minutes >= 60) {
    const hours = Math.round(minutes / 60);
    return `in about ${hours} hour${hours === 1 ? '' : 's'}`;
  }
  return `in about ${minutes} minute${minutes === 1 ? '' : 's'}`;
}
